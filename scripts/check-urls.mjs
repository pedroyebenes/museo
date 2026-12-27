#!/usr/bin/env node
/**
 * check-urls.mjs — Verify catalog image URLs, Wikimedia MD5/redirects/thumbs, CORS, file size, and aspect ratio.
 *
 * Usage:
 *   node scripts/check-urls.mjs                        # API batch check all + HEAD sample (15)
 *   node scripts/check-urls.mjs van-gogh               # check one author (with HEAD on all its URLs)
 *   node scripts/check-urls.mjs --head-all             # HEAD check every URL in catalog
 *   node scripts/check-urls.mjs --json [path]          # write machine-readable report
 *   node scripts/check-urls.mjs --authors-from r.json  # re-check only authors broken in r.json
 *
 * Exits 0 if all URLs pass, 1 if any fail.
 */
import crypto from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const authorsDir = path.join(root, 'public', 'catalog', 'authors');

const USER_AGENT = 'MuseoVirtual/1.0 (https://github.com/pedroyebenes/museo)';
const R2_MEDIA_HOST = 'https://museo-media.py-labs.cc/';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_INSPECT_FILE_BYTES = 25 * 1024 * 1024;
const MAX_ASPECT_LOG_DIFF = 0.22;
const STANDARD_THUMB_MAX_W = 1920;
const INSPECT_THUMB_MAX_W = 3840;
const RETRY_DELAYS_MS = [0, 2000, 5000, 12000];
const HEAD_CONCURRENCY = 2;
const HEAD_GAP_MS = 250;
const R2_HEAD_CONCURRENCY = 8;
const R2_HEAD_GAP_MS = 20;

const WIKI_API_BASES = {
  commons: 'https://commons.wikimedia.org/w/api.php',
  en: 'https://en.wikipedia.org/w/api.php',
  ru: 'https://ru.wikipedia.org/w/api.php',
  es: 'https://es.wikipedia.org/w/api.php',
  fr: 'https://fr.wikipedia.org/w/api.php',
  de: 'https://de.wikipedia.org/w/api.php',
  it: 'https://it.wikipedia.org/w/api.php',
};

const args = process.argv.slice(2);
const consumed = new Set();

function readFlag(name) {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  consumed.add(i);
  const value = args[i + 1];
  if (value && !value.startsWith('--')) {
    consumed.add(i + 1);
    return value;
  }
  return '';
}

const headAllFlag = args.includes('--head-all');
const jsonValue = readFlag('--json');
const JSON_PATH =
  jsonValue === undefined
    ? null
    : path.resolve(root, jsonValue || 'scripts/data/url-report.json');

const authorsFromValue = readFlag('--authors-from');
readFlag('--concurrency');

const authorFilter = args.filter(
  (a, i) => !consumed.has(i) && !a.startsWith('--') && !/^\d+$/.test(a),
);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJsonWithRetry(url) {
  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt++) {
    if (RETRY_DELAYS_MS[attempt]) await sleep(RETRY_DELAYS_MS[attempt]);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after') || '0');
        if (ra > 0) await sleep(Math.min(20000, (ra + 1) * 1000));
        continue;
      }
      if (res.status >= 500) continue;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === RETRY_DELAYS_MS.length - 1) throw err;
    }
  }
  throw new Error('Wikimedia API rate-limited');
}

async function headCheck(url) {
  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt++) {
    if (RETRY_DELAYS_MS[attempt]) await sleep(RETRY_DELAYS_MS[attempt]);
    try {
      const res = await fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
        headers: {
          'User-Agent': USER_AGENT,
          Origin: 'https://example.com',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after') || '12');
        await sleep(Math.min(20000, (ra + 1) * 1000));
        continue;
      }
      if (res.status >= 500) continue;
      const type = res.headers.get('content-type') || '';
      const acao = res.headers.get('access-control-allow-origin') || '';
      const contentLength = Number(res.headers.get('content-length') || '0');
      return {
        ok: res.ok && type.startsWith('image/'),
        status: res.status,
        type,
        acao,
        contentLength: Number.isFinite(contentLength) ? contentLength : 0,
      };
    } catch (err) {
      if (attempt === RETRY_DELAYS_MS.length - 1) {
        return { ok: false, status: 0, type: err.message, acao: '', contentLength: 0 };
      }
    }
  }
  return { ok: false, status: 429, type: 'rate-limited', acao: '', contentLength: 0 };
}

function normalizeWikiThumbUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'thumb.wikimedia.org') {
      u.hostname = 'upload.wikimedia.org';
    }
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

function parseR2Url(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'museo-media.py-labs.cc') {
    return null;
  }
  const m = u.pathname.match(/^\/artworks\/(room|inspect)\/([a-z0-9-]+)\/([a-z0-9-]+)\.webp$/);
  if (!m) return null;
  const [, variant, authorId, paintingId] = m;
  return { variant, authorId, paintingId };
}

function parseWikimediaUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'upload.wikimedia.org') {
    return null;
  }
  const m = u.pathname.match(
    /^\/wikipedia\/([^/]+)\/(?:thumb\/)?([0-9a-f])\/([0-9a-f]{2})\/([^/]+)(?:\/([^/]+))?$/,
  );
  if (!m) return null;
  const [, wiki, h1, h2, encName, thumbFile] = m;
  let file;
  try {
    file = decodeURIComponent(encName);
  } catch {
    file = encName;
  }
  const isThumb = u.pathname.includes('/thumb/');
  let thumbWidth = null;
  if (isThumb && thumbFile) {
    const wm = thumbFile.match(/^(\d+)px-/);
    if (wm) thumbWidth = Number(wm[1]);
  }
  const md5 = crypto.createHash('md5').update(file).digest('hex');
  const md5Ok = md5[0] === h1 && md5.slice(0, 2) === h2;
  return {
    wiki,
    h1,
    h2,
    file,
    isThumb,
    thumbWidth,
    md5Ok,
    expectedHash: `${md5[0]}/${md5.slice(0, 2)}`,
  };
}

async function queryWikiBatch(wiki, files, iiurlwidth = null) {
  const apiBase = WIKI_API_BASES[wiki];
  const map = new Map();
  if (!apiBase || !files.length) return map;

  const uniqueFiles = [...new Set(files)];
  for (let i = 0; i < uniqueFiles.length; i += 50) {
    const batch = uniqueFiles.slice(i, i + 50);
    const params = new URLSearchParams({
      action: 'query',
      titles: batch.map((f) => `File:${f}`).join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime',
      redirects: '1',
      format: 'json',
      formatversion: '2',
    });
    if (iiurlwidth) params.set('iiurlwidth', String(iiurlwidth));
    const json = await fetchJsonWithRetry(`${apiBase}?${params}`);
    const normMap = new Map(
      (json.query?.normalized || []).map((n) => [n.from, n.to]),
    );
    const redirMap = new Map(
      (json.query?.redirects || []).map((r) => [r.from, r.to]),
    );
    const pagesByTitle = new Map(
      (json.query?.pages || []).map((pg) => [pg.title, pg]),
    );

    for (const f of batch) {
      let title = `File:${f}`;
      if (normMap.has(title)) title = normMap.get(title);
      let redirected = false;
      if (redirMap.has(title)) {
        title = redirMap.get(title);
        redirected = true;
      }
      const page = pagesByTitle.get(title);
      map.set(f, { page, redirected });
    }
  }
  return map;
}

async function authorsFromReport(reportPath) {
  const report = JSON.parse(await readFile(path.resolve(root, reportPath), 'utf8'));
  return new Set((report.broken || []).map((b) => b.authorId));
}

async function loadPaintings() {
  const files = (await readdir(authorsDir)).filter((f) => f.endsWith('.json')).sort();
  const fromReport = authorsFromValue ? await authorsFromReport(authorsFromValue) : null;
  const paintings = [];
  for (const file of files) {
    const authorId = file.replace(/\.json$/, '');
    if (authorFilter.length && !authorFilter.includes(authorId)) continue;
    if (fromReport && !fromReport.has(authorId)) continue;
    const author = JSON.parse(await readFile(path.join(authorsDir, file), 'utf8'));
    for (const painting of author.paintings || []) {
      paintings.push({ authorId, authorName: author.name, ...painting });
    }
  }
  return paintings;
}

async function runPoolPaced(tasks, concurrency, gapMs) {
  const results = new Array(tasks.length);
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const current = idx++;
      results[current] = await tasks[current]();
      if (gapMs > 0 && idx < tasks.length) await sleep(gapMs);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, worker),
  );
  return results;
}

async function writeReport(reportPath, totalChecked, broken) {
  await mkdir(path.dirname(reportPath), { recursive: true });
  const report = {
    generated: new Date().toISOString(),
    totalChecked,
    brokenCount: broken.length,
    broken,
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nReport written to ${path.relative(root, reportPath)}`);
}

function checkAspectRatio(painting, imgWidth, imgHeight) {
  const w = painting.dimensions?.width;
  const h = painting.dimensions?.height;
  if (!(w > 0 && h > 0 && imgWidth > 0 && imgHeight > 0)) {
    return 'Dimensiones faltantes o inválidas';
  }
  const imgRatio = imgWidth / imgHeight;
  const dimRatio = w / h;
  const swappedRatio = h / w;
  const logDiff = Math.abs(Math.log(imgRatio / dimRatio));
  const swappedDiff = Math.abs(Math.log(imgRatio / swappedRatio));
  const orientOpposite =
    (imgRatio > 1.06 && dimRatio < 0.94) ||
    (imgRatio < 0.94 && dimRatio > 1.06);

  if (orientOpposite && swappedDiff < logDiff * 0.6) {
    return `Dimensiones invertidas (${w}×${h} cm vs imagen ${imgWidth}×${imgHeight} px)`;
  }
  if (logDiff > MAX_ASPECT_LOG_DIFF) {
    return `Proporción distorsionada (${w}×${h} cm [r=${dimRatio.toFixed(2)}] vs imagen ${imgWidth}×${imgHeight} px [r=${imgRatio.toFixed(2)}])`;
  }
  return null;
}

function pickHeadSample(validEntries, maxSamples = 15) {
  const buckets = new Map();
  for (const e of validEntries) {
    const key = e.parsed.isThumb
      ? `${e.parsed.wiki}:thumb:${e.parsed.thumbWidth || 'other'}`
      : `${e.parsed.wiki}:orig`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(e);
  }
  const selected = [];
  const used = new Set();
  while (selected.length < maxSamples && used.size < validEntries.length) {
    let added = false;
    for (const list of buckets.values()) {
      if (selected.length >= maxSamples) break;
      const idx = Math.floor((list.length * (selected.length % 5)) / 5);
      const item = list.find((it) => !used.has(it)) || list[idx];
      if (item && !used.has(item)) {
        used.add(item);
        selected.push(item);
        added = true;
      }
    }
    if (!added) break;
  }
  return selected;
}

async function main() {
  const paintings = await loadPaintings();
  if (!paintings.length) {
    console.error('No paintings found (check author filter or catalog path).');
    process.exit(1);
  }

  // Group Wikimedia queries by (wiki, thumbWidth || 0) so we can verify official thumburls in batches of 50
  const batchGroups = new Map();
  let r2PaintingsCount = 0;
  let wikiPaintingsCount = 0;
  const parsedList = paintings.map((p) => {
    const r2Parsed = p.url?.startsWith(R2_MEDIA_HOST) ? parseR2Url(p.url) : null;
    const isR2 = Boolean(p.url?.startsWith(R2_MEDIA_HOST));
    const parsed = isR2 ? null : parseWikimediaUrl(p.url);
    if (isR2) r2PaintingsCount += 1;
    else wikiPaintingsCount += 1;
    if (parsed && WIKI_API_BASES[parsed.wiki]) {
      const widthKey = parsed.isThumb && parsed.thumbWidth ? parsed.thumbWidth : 0;
      const gKey = `${parsed.wiki}|${widthKey}`;
      if (!batchGroups.has(gKey)) {
        batchGroups.set(gKey, { wiki: parsed.wiki, width: widthKey, files: [] });
      }
      batchGroups.get(gKey).files.push(parsed.file);
    }
    const inspectIsR2 = Boolean(p.inspectUrl?.startsWith(R2_MEDIA_HOST));
    const inspectR2Parsed = inspectIsR2 ? parseR2Url(p.inspectUrl) : null;
    const inspectParsed = p.inspectUrl && !inspectIsR2 ? parseWikimediaUrl(p.inspectUrl) : null;
    if (inspectParsed && WIKI_API_BASES[inspectParsed.wiki]) {
      const iWidthKey = inspectParsed.isThumb && inspectParsed.thumbWidth ? inspectParsed.thumbWidth : 0;
      const igKey = `${inspectParsed.wiki}|${iWidthKey}`;
      if (!batchGroups.has(igKey)) {
        batchGroups.set(igKey, { wiki: inspectParsed.wiki, width: iWidthKey, files: [] });
      }
      batchGroups.get(igKey).files.push(inspectParsed.file);
    }
    return { painting: p, isR2, r2Parsed, parsed, inspectIsR2, inspectR2Parsed, inspectParsed };
  });

  console.log(
    `Checking ${paintings.length} paintings (${r2PaintingsCount} R2, ${wikiPaintingsCount} Wikimedia)…\n`,
  );

  const groupResults = new Map();
  for (const [gKey, grp] of batchGroups) {
    groupResults.set(
      gKey,
      await queryWikiBatch(grp.wiki, grp.files, grp.width || null),
    );
  }

  const broken = [];
  const validEntries = [];
  const validR2Entries = [];
  const urlSeen = new Map();
  const inspectUrlSeen = new Map();

  for (const entry of parsedList) {
    const { painting: p, isR2, r2Parsed, parsed, inspectIsR2, inspectR2Parsed, inspectParsed } = entry;

    if (urlSeen.has(p.url)) {
      broken.push({
        authorId: p.authorId,
        paintingId: p.id,
        title: p.title,
        url: p.url,
        status: 'DUP',
        reason: `URL duplicada con ${urlSeen.get(p.url)}`,
      });
      continue;
    }
    urlSeen.set(p.url, p.id);

    if (isR2) {
      if (!r2Parsed || r2Parsed.variant !== 'room') {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.url,
          status: 'R2_PATH',
          reason: 'URL de R2 no coincide con /artworks/room/<autor>/<obra>.webp',
        });
        continue;
      }
      if (p.inspectUrl) {
        if (inspectUrlSeen.has(p.inspectUrl)) {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: p.inspectUrl,
            status: 'DUP_INSPECT',
            reason: `inspectUrl duplicada con ${inspectUrlSeen.get(p.inspectUrl)}`,
          });
          continue;
        }
        inspectUrlSeen.set(p.inspectUrl, p.id);
        if (!inspectIsR2 || !inspectR2Parsed || inspectR2Parsed.variant !== 'inspect') {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: p.inspectUrl,
            status: 'INSPECT_R2_PATH',
            reason: 'inspectUrl de R2 no coincide con /artworks/inspect/<autor>/<obra>.webp',
          });
          continue;
        }
      }
      validR2Entries.push({ p, roomUrl: p.url, inspectUrl: p.inspectUrl || null });
      continue;
    }

    if (!parsed) {
      broken.push({
        authorId: p.authorId,
        paintingId: p.id,
        title: p.title,
        url: p.url,
        status: 'HOST',
        reason: 'URL no pertenece a upload.wikimedia.org/wikipedia/<wiki>/... ni a museo-media.py-labs.cc',
      });
      continue;
    }

    if (!parsed.md5Ok) {
      broken.push({
        authorId: p.authorId,
        paintingId: p.id,
        title: p.title,
        url: p.url,
        status: 'MD5',
        reason: `Hash MD5 incorrecto (${parsed.h1}/${parsed.h2}, esperado ${parsed.expectedHash})`,
      });
      continue;
    }

    const widthKey = parsed.isThumb && parsed.thumbWidth ? parsed.thumbWidth : 0;
    const gKey = `${parsed.wiki}|${widthKey}`;
    const infoObj = groupResults.get(gKey)?.get(parsed.file);
    const pg = infoObj?.page;
    const ii = pg?.imageinfo?.[0];

    if (!pg || pg.missing || !ii) {
      broken.push({
        authorId: p.authorId,
        paintingId: p.id,
        title: p.title,
        url: p.url,
        status: 404,
        reason: 'Archivo inexistente en Wikimedia',
      });
      continue;
    }

    if (infoObj.redirected) {
      broken.push({
        authorId: p.authorId,
        paintingId: p.id,
        title: p.title,
        url: p.url,
        status: 404,
        reason: `Nombre de archivo redirigido en Wikimedia (${pg.title})`,
      });
      continue;
    }

    if (ii.mime !== 'image/jpeg' && ii.mime !== 'image/png') {
      broken.push({
        authorId: p.authorId,
        paintingId: p.id,
        title: p.title,
        url: p.url,
        status: 'MIME',
        reason: `MIME inválido: ${ii.mime}`,
      });
      continue;
    }

    if (parsed.isThumb) {
      if (!parsed.thumbWidth || parsed.thumbWidth > STANDARD_THUMB_MAX_W) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.url,
          status: 'THUMB',
          reason: `Ancho de thumbnail inválido o > ${STANDARD_THUMB_MAX_W} px`,
        });
        continue;
      }
      const expectedThumb = normalizeWikiThumbUrl(ii.thumburl);
      if (!expectedThumb || expectedThumb !== p.url) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.url,
          status: 'THUMB',
          reason: `URL de thumbnail no coincide con thumburl oficial (${expectedThumb || 'null'})`,
        });
        continue;
      }
    } else if (ii.size > MAX_FILE_BYTES) {
      broken.push({
        authorId: p.authorId,
        paintingId: p.id,
        title: p.title,
        url: p.url,
        status: 'SIZE',
        reason: `Archivo original demasiado grande (${(ii.size / 1048576).toFixed(1)} MB > 5 MB)`,
      });
      continue;
    }

    const aspectIssue = checkAspectRatio(p, ii.width, ii.height);
    if (aspectIssue) {
      broken.push({
        authorId: p.authorId,
        paintingId: p.id,
        title: p.title,
        url: p.url,
        status: 'DIMS',
        reason: aspectIssue,
      });
      continue;
    }

    if (p.inspectUrl) {
      if (inspectUrlSeen.has(p.inspectUrl)) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.inspectUrl,
          status: 'DUP_INSPECT',
          reason: `inspectUrl duplicada con ${inspectUrlSeen.get(p.inspectUrl)}`,
        });
        continue;
      }
      inspectUrlSeen.set(p.inspectUrl, p.id);

      if (!inspectParsed || !inspectParsed.md5Ok) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.inspectUrl,
          status: 'INSPECT_MD5',
          reason: 'inspectUrl inválida o con hash MD5 incorrecto',
        });
        continue;
      }
      const iwKey = inspectParsed.isThumb && inspectParsed.thumbWidth ? inspectParsed.thumbWidth : 0;
      const igKey = `${inspectParsed.wiki}|${iwKey}`;
      const iInfo = groupResults.get(igKey)?.get(inspectParsed.file);
      const ipg = iInfo?.page;
      const iii = ipg?.imageinfo?.[0];
      if (!ipg || ipg.missing || !iii || iInfo.redirected) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.inspectUrl,
          status: 'INSPECT_404',
          reason: 'Archivo inspectUrl inexistente o redirigido en Wikimedia',
        });
        continue;
      }
      if (inspectParsed.isThumb) {
        const expectedThumb = normalizeWikiThumbUrl(iii.thumburl);
        if (!inspectParsed.thumbWidth || inspectParsed.thumbWidth > INSPECT_THUMB_MAX_W || expectedThumb !== p.inspectUrl) {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: p.inspectUrl,
            status: 'INSPECT_THUMB',
            reason: `inspectUrl thumb inválido (${expectedThumb || 'null'})`,
          });
          continue;
        }
      } else if (iii.size > MAX_INSPECT_FILE_BYTES) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.inspectUrl,
          status: 'INSPECT_SIZE',
          reason: `inspectUrl original excede 10 MB (${(iii.size / 1048576).toFixed(1)} MB)`,
        });
        continue;
      }
    }

    validEntries.push({ p, parsed, ii });
  }

  const headTargets =
    authorFilter.length > 0 || headAllFlag
      ? validEntries
      : pickHeadSample(validEntries, 15);

  if (headTargets.length > 0) {
    const modeLabel =
      authorFilter.length > 0 || headAllFlag ? 'all filtered URLs' : '15-URL representative sample';
    console.log(
      `Running HEAD + CORS checks on ${headTargets.length} URLs (${modeLabel}, concurrency: ${HEAD_CONCURRENCY}, gap: ${HEAD_GAP_MS}ms)…`,
    );
    const tasks = headTargets.map(({ p }) => async () => {
      const head = await headCheck(p.url);
      if (!head.ok) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.url,
          status: head.status,
          reason: `HEAD falló (${head.status} ${head.type})`,
        });
      } else if (!head.acao) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.url,
          status: 'CORS',
          reason: 'Falta cabecera Access-Control-Allow-Origin',
        });
      } else if (head.contentLength > MAX_FILE_BYTES) {
        broken.push({
          authorId: p.authorId,
          paintingId: p.id,
          title: p.title,
          url: p.url,
          status: 'SIZE',
          reason: `Archivo excede 5 MB (${(head.contentLength / 1048576).toFixed(1)} MB)`,
        });
      }
    });
    await runPoolPaced(tasks, HEAD_CONCURRENCY, HEAD_GAP_MS);
  }

  const fullR2Check = authorFilter.length > 0 || headAllFlag;
  const r2RoomTargets = fullR2Check
    ? validR2Entries
    : validR2Entries.filter((_, i) => i % Math.max(1, Math.floor(validR2Entries.length / 15)) === 0).slice(0, 15);
  const r2InspectSampleSet = new Set(
    fullR2Check
      ? validR2Entries.filter((e) => e.inspectUrl).map((e) => e.p.id)
      : validR2Entries.filter((e) => e.inspectUrl).slice(0, 10).map((e) => e.p.id),
  );
  const r2Targets = fullR2Check
    ? validR2Entries
    : [...new Map([...r2RoomTargets, ...validR2Entries.filter((e) => r2InspectSampleSet.has(e.p.id))].map((e) => [e.p.id, e])).values()];
  const r2RoomCheckSet = new Set(r2RoomTargets.map((e) => e.p.id));

  if (r2Targets.length > 0) {
    const modeLabel = fullR2Check ? 'all filtered R2 URLs' : `${r2RoomTargets.length} room + ${r2InspectSampleSet.size} inspect sample`;
    console.log(
      `Running R2 HEAD + CORS checks (${modeLabel}, concurrency: ${R2_HEAD_CONCURRENCY}, gap: ${R2_HEAD_GAP_MS}ms)…`,
    );
    const checkOneR2 = async ({ p, roomUrl, inspectUrl }) => {
      if (r2RoomCheckSet.has(p.id)) {
        const head = await headCheck(roomUrl);
        if (!head.ok || !head.type.toLowerCase().startsWith('image/webp')) {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: roomUrl,
            status: head.status || 'R2_MIME',
            reason: `R2 room HEAD falló (${head.status} ${head.type})`,
          });
          return;
        }
        if (!head.acao) {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: roomUrl,
            status: 'CORS',
            reason: 'Falta cabecera Access-Control-Allow-Origin en R2 room',
          });
          return;
        }
        if (head.contentLength <= 0 || head.contentLength > MAX_FILE_BYTES) {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: roomUrl,
            status: 'SIZE',
            reason: `R2 room content-length inválido (${head.contentLength} B)`,
          });
          return;
        }
      }
      if (inspectUrl && r2InspectSampleSet.has(p.id)) {
        const head = await headCheck(inspectUrl);
        if (!head.ok || !head.type.toLowerCase().startsWith('image/webp')) {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: inspectUrl,
            status: head.status || 'INSPECT_R2_MIME',
            reason: `R2 inspect HEAD falló (${head.status} ${head.type})`,
          });
          return;
        }
        if (!head.acao) {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: inspectUrl,
            status: 'INSPECT_CORS',
            reason: 'Falta cabecera Access-Control-Allow-Origin en R2 inspect',
          });
          return;
        }
        if (head.contentLength <= 0 || head.contentLength > MAX_INSPECT_FILE_BYTES) {
          broken.push({
            authorId: p.authorId,
            paintingId: p.id,
            title: p.title,
            url: inspectUrl,
            status: 'INSPECT_SIZE',
            reason: `R2 inspect content-length inválido (${head.contentLength} B)`,
          });
        }
      }
    };
    await runPoolPaced(r2Targets.map((entry) => () => checkOneR2(entry)), R2_HEAD_CONCURRENCY, R2_HEAD_GAP_MS);
  }

  const okCount = paintings.length - broken.length;
  console.log(`\nDone. ${okCount}/${paintings.length} OK, ${broken.length} issues.`);

  if (JSON_PATH) await writeReport(JSON_PATH, paintings.length, broken);

  if (broken.length > 0) {
    console.log('\nIssues found (first 50):');
    for (const b of broken.slice(0, 50)) {
      console.log(`  [${b.status}] ${b.authorId} / ${b.paintingId} — ${b.reason}`);
    }
    if (broken.length > 50) {
      console.log(`  … and ${broken.length - 50} more.`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
