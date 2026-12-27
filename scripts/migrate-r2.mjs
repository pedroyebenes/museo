#!/usr/bin/env node
/**
 * migrate-r2.mjs — Migrate strictly public-domain artworks (author death <= 1945,
 * Wikimedia Commons only) to Cloudflare R2 as WebP (`room` + `inspect`).
 *
 * Usage:
 *   node scripts/migrate-r2.mjs --dry-run
 *   node scripts/migrate-r2.mjs --author johannes-vermeer
 *   node scripts/migrate-r2.mjs --author a,b --skip-upload
 *   node scripts/migrate-r2.mjs
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const authorsDir = path.join(root, 'public', 'catalog', 'authors');

const BUCKET = 'museo-media';
const R2_BASE_URL = 'https://museo-media.py-labs.cc';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const COMMONS_URL_PREFIX = 'https://upload.wikimedia.org/wikipedia/commons/';
const USER_AGENT = 'MuseoVirtual/1.0 (https://github.com/pedroyebenes/museo)';
const WRANGLER_DIRECT =
  '/home/pedro/.npm/_npx/32026684e21afda6/node_modules/.bin/wrangler';
const CACHE_CONTROL = 'public, max-age=2592000';
const MAX_DEATH_YEAR = 1945;
const MAX_ROOM_BYTES = 5 * 1024 * 1024;
const MAX_INSPECT_BYTES = 25 * 1024 * 1024;
const MAX_ASPECT_LOG_DIFF = 0.22;
const INSPECT_MAX_LONG = 2560;
const INSPECT_MIN_GAIN_PX = 120;
const DOWNLOAD_CONCURRENCY = 2;
const DOWNLOAD_GAP_MS = 250;
const CONVERT_CONCURRENCY = 4;
const UPLOAD_CONCURRENCY = 6;
const UPLOAD_RETRY_DELAYS_MS = [1500, 4000, 8000, 15000];

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const SKIP_UPLOAD = args.includes('--skip-upload');
const FORCE = args.includes('--force');

const authorFilters = new Set();
let cacheDir = '/home/pedro/.cache/museo-r2-migration';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--author' && args[i + 1]) {
    for (const part of args[++i].split(',')) {
      const slug = part.trim();
      if (slug) authorFilters.add(slug);
    }
  } else if (args[i] === '--cache-dir' && args[i + 1]) {
    cacheDir = path.resolve(args[++i]);
  }
}

const srcCacheDir = path.join(cacheDir, 'src');
const webpRoomDir = path.join(cacheDir, 'webp', 'room');
const webpInspectDir = path.join(cacheDir, 'webp', 'inspect');
const uploadedLogPath = path.join(cacheDir, 'uploaded.ndjson');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getWranglerCmd(extraArgs) {
  if (existsSync(WRANGLER_DIRECT)) {
    return { bin: WRANGLER_DIRECT, args: extraArgs };
  }
  return { bin: 'npx', args: ['--no-install', 'wrangler', ...extraArgs] };
}

function parseDeathYear(yearsStr) {
  const m = String(yearsStr || '').match(/(\d{4})\D+(\d{4})/);
  return m ? Number(m[2]) : null;
}

function parseCommonsFile(rawUrl) {
  if (!rawUrl || !rawUrl.startsWith(COMMONS_URL_PREFIX)) return null;
  try {
    const u = new URL(rawUrl);
    const m = u.pathname.match(
      /^\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/]+)(?:\/([^/]+))?$/,
    );
    if (!m) return null;
    let file;
    try {
      file = decodeURIComponent(m[1]);
    } catch {
      file = m[1];
    }
    const isThumb = u.pathname.includes('/thumb/');
    const thumbMatch = isThumb && m[2] ? m[2].match(/^(\d+)px-/) : null;
    return { file, isThumb, thumbWidth: thumbMatch ? Number(thumbMatch[1]) : null };
  } catch {
    return null;
  }
}

function hasValidImageMagic(buf) {
  if (!buf || buf.length < 12) return false;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return true;
  }
  // WebP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return true;
  }
  return false;
}

function normalizeLicense(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^public\s+domain$/i.test(s)) return 'Dominio público';
  return s;
}

async function fetchJsonWithRetry(url) {
  const delays = [0, 2000, 5000, 12000, 25000];
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt]) await sleep(delays[attempt]);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(25000),
      });
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after') || '0');
        await sleep(Math.min(60000, Math.max(4000, (ra + 1) * 1000)));
        continue;
      }
      if (res.status >= 500) continue;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === delays.length - 1) throw err;
    }
  }
  throw new Error('Wikimedia API rate-limited');
}

async function fetchLicenseMap(files) {
  const map = new Map();
  const unique = [...new Set(files)];
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    const params = new URLSearchParams({
      action: 'query',
      titles: batch.map((f) => `File:${f}`).join('|'),
      prop: 'imageinfo',
      iiprop: 'extmetadata',
      redirects: '1',
      format: 'json',
      formatversion: '2',
    });
    const json = await fetchJsonWithRetry(`${COMMONS_API}?${params}`);
    const normMap = new Map((json.query?.normalized || []).map((n) => [n.from, n.to]));
    const redirMap = new Map((json.query?.redirects || []).map((r) => [r.from, r.to]));
    const pages = new Map((json.query?.pages || []).map((pg) => [pg.title, pg]));
    for (const f of batch) {
      let title = `File:${f}`;
      if (normMap.has(title)) title = normMap.get(title);
      if (redirMap.has(title)) title = redirMap.get(title);
      const em = pages.get(title)?.imageinfo?.[0]?.extmetadata || {};
      const lic = normalizeLicense(em.LicenseShortName?.value);
      if (lic) map.set(f, lic);
    }
    if (i + 50 < unique.length) await sleep(200);
  }
  return map;
}

async function runPool(items, concurrency, workerFn, gapMs = 0) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await workerFn(items[current], current);
      if (gapMs > 0 && idx < items.length) await sleep(gapMs);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, worker),
  );
  return results;
}

async function downloadSingleUrl(url) {
  const delays = [0, 2000, 5000, 12000, 25000];
  let lastErr = null;
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt]) await sleep(delays[attempt]);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
        signal: AbortSignal.timeout(30000),
      });
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after') || '0');
        const waitMs = ra > 0 ? Math.min(60000, (ra + 1) * 1000) : Math.min(60000, 5000 * (attempt + 1));
        lastErr = new Error(`HTTP 429 (retry-after=${ra})`);
        if (attempt < delays.length - 1) await sleep(waitMs);
        continue;
      }
      if (res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) {
        throw Object.assign(new Error(`HTTP ${res.status}`), { fatal: res.status >= 400 && res.status < 500 });
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) {
        throw new Error(`Invalid content-type: ${ct || '(empty)'}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (!hasValidImageMagic(buf)) {
        throw new Error('Downloaded buffer failed image magic-byte check');
      }
      return buf;
    } catch (err) {
      lastErr = err;
      if (err.fatal) break;
    }
  }
  throw lastErr || new Error('Download failed');
}

async function ensureDownloaded(item) {
  const dst = path.join(srcCacheDir, `${item.painting.id}.img`);
  if (!FORCE && existsSync(dst)) {
    try {
      const buf = await readFile(dst);
      if (hasValidImageMagic(buf)) return { ok: true, path: dst, cached: true };
    } catch {
      // re-download
    }
  }
  const urls = [];
  if (item.painting.inspectUrl && item.painting.inspectUrl.startsWith(COMMONS_URL_PREFIX)) {
    urls.push(item.painting.inspectUrl);
  }
  if (item.painting.url && item.painting.url.startsWith(COMMONS_URL_PREFIX) && !urls.includes(item.painting.url)) {
    urls.push(item.painting.url);
  }
  let lastErr = null;
  for (const url of urls) {
    try {
      const buf = await downloadSingleUrl(url);
      const part = `${dst}.part`;
      await writeFile(part, buf);
      await rename(part, dst);
      return { ok: true, path: dst, cached: false, sourceUrlUsed: url };
    } catch (err) {
      lastErr = err;
    }
  }
  return { ok: false, error: lastErr?.message || 'download failed' };
}

async function probeDimensions(filePath) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height',
    '-of',
    'json',
    filePath,
  ]);
  const data = JSON.parse(stdout);
  const stream = data.streams?.[0];
  const width = Number(stream?.width || 0);
  const height = Number(stream?.height || 0);
  if (!(width > 0 && height > 0)) {
    throw new Error(`Invalid ffprobe dimensions for ${filePath}`);
  }
  return { width, height };
}

function checkAspect(painting, imgW, imgH, label) {
  const dimW = Number(painting.dimensions?.width || 0);
  const dimH = Number(painting.dimensions?.height || 0);
  if (!(dimW > 0 && dimH > 0)) {
    throw new Error(`${label}: missing painting dimensions`);
  }
  const imgRatio = imgW / imgH;
  const dimRatio = dimW / dimH;
  const logDiff = Math.abs(Math.log(imgRatio / dimRatio));
  if (logDiff > MAX_ASPECT_LOG_DIFF) {
    throw new Error(
      `${label}: aspect mismatch (${imgW}x${imgH} [r=${imgRatio.toFixed(2)}] vs ${dimW}x${dimH} cm [r=${dimRatio.toFixed(2)}], logDiff=${logDiff.toFixed(3)})`,
    );
  }
}

async function encodeWebp(srcPath, outPath, maxLong, quality) {
  await mkdir(path.dirname(outPath), { recursive: true });
  const part = `${outPath}.part.webp`;
  const vf = `scale='if(gte(iw,ih),min(${maxLong},iw),-1)':'if(gte(iw,ih),-1,min(${maxLong},ih))':flags=lanczos`;
  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-i',
      srcPath,
      '-frames:v',
      '1',
      '-vf',
      vf,
      '-c:v',
      'libwebp',
      '-quality',
      String(quality),
      '-preset',
      'picture',
      '-compression_level',
      '5',
      part,
    ]);
    await rename(part, outPath);
  } catch (err) {
    await unlink(part).catch(() => {});
    throw err;
  }
}

async function sha256File(filePath) {
  const buf = await readFile(filePath);
  return { hash: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length };
}

async function convertItem(item, srcPath) {
  const { authorId, painting, roomMax } = item;
  const roomPath = path.join(webpRoomDir, authorId, `${painting.id}.webp`);
  const inspectPath = path.join(webpInspectDir, authorId, `${painting.id}.webp`);

  const srcDims = await probeDimensions(srcPath);
  const srcStat = await stat(srcPath);

  let reuseRoom = false;
  if (!FORCE && existsSync(roomPath)) {
    const rs = await stat(roomPath);
    if (rs.mtimeMs >= srcStat.mtimeMs && rs.size > 1024 && rs.size <= MAX_ROOM_BYTES) {
      try {
        const rd = await probeDimensions(roomPath);
        checkAspect(painting, rd.width, rd.height, `${painting.id}:room`);
        reuseRoom = true;
      } catch {
        reuseRoom = false;
      }
    }
  }
  if (!reuseRoom) {
    await encodeWebp(srcPath, roomPath, roomMax, 82);
  }

  const roomStat = await stat(roomPath);
  if (roomStat.size <= 1024 || roomStat.size > MAX_ROOM_BYTES) {
    throw new Error(`${painting.id}: room WebP size out of range (${roomStat.size} B)`);
  }
  const roomDims = await probeDimensions(roomPath);
  checkAspect(painting, roomDims.width, roomDims.height, `${painting.id}:room`);

  const needsInspect = Math.max(srcDims.width, srcDims.height) > Math.max(roomDims.width, roomDims.height) + INSPECT_MIN_GAIN_PX;
  let inspectBytes = 0;
  let inspectHash = null;

  if (needsInspect) {
    let reuseInspect = false;
    if (!FORCE && existsSync(inspectPath)) {
      const is = await stat(inspectPath);
      if (is.mtimeMs >= srcStat.mtimeMs && is.size > 1024 && is.size <= MAX_INSPECT_BYTES) {
        try {
          const id = await probeDimensions(inspectPath);
          checkAspect(painting, id.width, id.height, `${painting.id}:inspect`);
          reuseInspect = true;
        } catch {
          reuseInspect = false;
        }
      }
    }
    if (!reuseInspect) {
      await encodeWebp(srcPath, inspectPath, INSPECT_MAX_LONG, 86);
    }
    const iStat = await stat(inspectPath);
    if (iStat.size <= 1024 || iStat.size > MAX_INSPECT_BYTES) {
      throw new Error(`${painting.id}: inspect WebP size out of range (${iStat.size} B)`);
    }
    const iDims = await probeDimensions(inspectPath);
    checkAspect(painting, iDims.width, iDims.height, `${painting.id}:inspect`);
    const iInfo = await sha256File(inspectPath);
    inspectBytes = iInfo.bytes;
    inspectHash = iInfo.hash;
  }

  const rInfo = await sha256File(roomPath);
  return {
    ok: true,
    roomPath,
    roomBytes: rInfo.bytes,
    roomHash: rInfo.hash,
    hasInspect: needsInspect,
    inspectPath: needsInspect ? inspectPath : null,
    inspectBytes,
    inspectHash,
    srcDims,
    roomDims,
  };
}

async function loadUploadedLog() {
  const map = new Map();
  if (!existsSync(uploadedLogPath)) return map;
  const text = await readFile(uploadedLogPath, 'utf8');
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (rec.key && rec.sha256) map.set(rec.key, rec.sha256);
    } catch {
      // ignore truncated line
    }
  }
  return map;
}

async function uploadToR2(key, localPath, sha256, bytes, uploadedMap) {
  if (!FORCE && uploadedMap.get(key) === sha256) {
    return { ok: true, skipped: true };
  }
  const cmd = getWranglerCmd([
    'r2',
    'object',
    'put',
    `${BUCKET}/${key}`,
    '--file',
    localPath,
    '--remote',
    '--content-type',
    'image/webp',
    '--cache-control',
    CACHE_CONTROL,
  ]);
  let lastErr = null;
  for (let attempt = 0; attempt <= UPLOAD_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      const base = UPLOAD_RETRY_DELAYS_MS[attempt - 1];
      const jitter = Math.floor(Math.random() * 600);
      await sleep(base + jitter);
    }
    try {
      await execFileAsync(cmd.bin, cmd.args, {
        env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
        timeout: 60000,
        maxBuffer: 1024 * 1024,
      });
      uploadedMap.set(key, sha256);
      await appendFile(
        uploadedLogPath,
        `${JSON.stringify({ key, sha256, bytes, ts: new Date().toISOString() })}\n`,
      );
      return { ok: true, skipped: false };
    } catch (err) {
      lastErr = err;
    }
  }
  return {
    ok: false,
    error: lastErr?.stderr?.trim() || lastErr?.message || 'upload failed',
  };
}

async function main() {
  const files = (await readdir(authorsDir)).filter((f) => f.endsWith('.json')).sort();
  const authors = [];
  const eligibleItems = [];
  const skippedAuthors = [];
  let alreadyMigrated = 0;
  let skippedNonCommons = 0;

  for (const file of files) {
    const authorId = file.replace(/\.json$/, '');
    if (authorFilters.size > 0 && !authorFilters.has(authorId)) continue;
    const fullPath = path.join(authorsDir, file);
    const data = JSON.parse(await readFile(fullPath, 'utf8'));
    const deathYear = parseDeathYear(data.years);

    if (deathYear === null || deathYear > MAX_DEATH_YEAR) {
      skippedAuthors.push({
        authorId,
        name: data.name,
        years: data.years,
        deathYear,
        count: data.paintings?.length || 0,
      });
      continue;
    }

    const authorEntry = { authorId, fullPath, data, items: [] };
    for (const painting of data.paintings || []) {
      if (painting.url?.startsWith(`${R2_BASE_URL}/`)) {
        alreadyMigrated += 1;
        continue;
      }
      const parsed = parseCommonsFile(painting.url);
      if (!parsed) {
        skippedNonCommons += 1;
        console.warn(`SKIP non-Commons painting on PD author: ${authorId}/${painting.id} (${painting.url})`);
        continue;
      }
      const roomMax = parsed.isThumb && parsed.thumbWidth === 1920 ? 1920 : 1280;
      const item = { authorId, painting, commonsFile: parsed.file, roomMax };
      authorEntry.items.push(item);
      eligibleItems.push(item);
    }
    if (authorEntry.items.length > 0) authors.push(authorEntry);
  }

  console.log(
    `Eligible: ${authors.length} authors, ${eligibleItems.length} paintings | Already on R2: ${alreadyMigrated} | Skipped non-PD authors: ${skippedAuthors.length} (${skippedAuthors.reduce((s, a) => s + a.count, 0)} paintings) | Skipped non-Commons: ${skippedNonCommons}`,
  );

  if (eligibleItems.length === 0) {
    console.log('Nothing to migrate.');
    return;
  }

  console.log('Querying Wikimedia Commons license metadata…');
  const licenseMap = await fetchLicenseMap(eligibleItems.map((it) => it.commonsFile));
  const licenseCounts = {};
  for (const it of eligibleItems) {
    it.license = licenseMap.get(it.commonsFile) || null;
    const key = it.license || '(none)';
    licenseCounts[key] = (licenseCounts[key] || 0) + 1;
  }
  console.log('License breakdown:', licenseCounts);

  if (DRY_RUN) {
    console.log('[DRY RUN] No downloads, conversions, uploads, or JSON changes performed.');
    return;
  }

  await mkdir(srcCacheDir, { recursive: true });
  await mkdir(webpRoomDir, { recursive: true });
  await mkdir(webpInspectDir, { recursive: true });

  // Phase 1: Download
  console.log(`\n[1/4] Downloading ${eligibleItems.length} source images (concurrency=${DOWNLOAD_CONCURRENCY}, gap=${DOWNLOAD_GAP_MS}ms)…`);
  let dlDone = 0;
  let dlCached = 0;
  let dlFailed = 0;
  await runPool(
    eligibleItems,
    DOWNLOAD_CONCURRENCY,
    async (item) => {
      const res = await ensureDownloaded(item);
      dlDone += 1;
      if (res.ok) {
        item.srcPath = res.path;
        if (res.cached) dlCached += 1;
      } else {
        item.error = `download: ${res.error}`;
        dlFailed += 1;
        console.error(`  FAIL DL ${item.authorId}/${item.painting.id}: ${res.error}`);
      }
      if (dlDone % 25 === 0 || dlDone === eligibleItems.length) {
        console.log(`  Downloads: ${dlDone}/${eligibleItems.length} (cached=${dlCached}, failed=${dlFailed})`);
      }
    },
    DOWNLOAD_GAP_MS,
  );

  // Phase 2: Convert to WebP
  const toConvert = eligibleItems.filter((it) => it.srcPath && !it.error);
  console.log(`\n[2/4] Converting ${toConvert.length} images to WebP (concurrency=${CONVERT_CONCURRENCY})…`);
  let cvDone = 0;
  let cvFailed = 0;
  let totalRoomBytes = 0;
  let totalInspectBytes = 0;
  let inspectCount = 0;
  await runPool(toConvert, CONVERT_CONCURRENCY, async (item) => {
    try {
      const res = await convertItem(item, item.srcPath);
      item.converted = res;
      totalRoomBytes += res.roomBytes;
      if (res.hasInspect) {
        totalInspectBytes += res.inspectBytes;
        inspectCount += 1;
      }
    } catch (err) {
      item.error = `convert: ${err.message}`;
      cvFailed += 1;
      console.error(`  FAIL CV ${item.authorId}/${item.painting.id}: ${err.message}`);
    }
    cvDone += 1;
    if (cvDone % 25 === 0 || cvDone === toConvert.length) {
      console.log(
        `  Converted: ${cvDone}/${toConvert.length} (inspect=${inspectCount}, failed=${cvFailed}, size=${((totalRoomBytes + totalInspectBytes) / 1048576).toFixed(1)} MB)`,
      );
    }
  });

  if (SKIP_UPLOAD) {
    console.log(
      `\n[--skip-upload] Done converting. Room=${toConvert.length - cvFailed} (${(totalRoomBytes / 1048576).toFixed(1)} MB), Inspect=${inspectCount} (${(totalInspectBytes / 1048576).toFixed(1)} MB), Failures=${dlFailed + cvFailed}.`,
    );
    if (dlFailed + cvFailed > 0) process.exit(1);
    return;
  }

  // Phase 3: Upload to R2
  const toUploadItems = eligibleItems.filter((it) => it.converted && !it.error);
  const uploadTasks = [];
  for (const item of toUploadItems) {
    const roomKey = `artworks/room/${item.authorId}/${item.painting.id}.webp`;
    uploadTasks.push({
      item,
      kind: 'room',
      key: roomKey,
      localPath: item.converted.roomPath,
      sha256: item.converted.roomHash,
      bytes: item.converted.roomBytes,
    });
    if (item.converted.hasInspect) {
      const inspectKey = `artworks/inspect/${item.authorId}/${item.painting.id}.webp`;
      uploadTasks.push({
        item,
        kind: 'inspect',
        key: inspectKey,
        localPath: item.converted.inspectPath,
        sha256: item.converted.inspectHash,
        bytes: item.converted.inspectBytes,
      });
    }
  }

  console.log(`\n[3/4] Warming up wrangler OAuth & uploading ${uploadTasks.length} WebP objects (concurrency=${UPLOAD_CONCURRENCY})…`);
  const warmupCmd = getWranglerCmd(['r2', 'bucket', 'info', BUCKET]);
  await execFileAsync(warmupCmd.bin, warmupCmd.args, {
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
    timeout: 30000,
  });

  const uploadedMap = await loadUploadedLog();
  let upDone = 0;
  let upSkipped = 0;
  let upFailed = 0;
  await runPool(uploadTasks, UPLOAD_CONCURRENCY, async (task) => {
    const res = await uploadToR2(task.key, task.localPath, task.sha256, task.bytes, uploadedMap);
    upDone += 1;
    if (res.ok) {
      if (res.skipped) upSkipped += 1;
    } else {
      task.item.error = `upload(${task.kind}): ${res.error}`;
      upFailed += 1;
      console.error(`  FAIL UP ${task.key}: ${res.error}`);
    }
    if (upDone % 50 === 0 || upDone === uploadTasks.length) {
      console.log(`  Uploads: ${upDone}/${uploadTasks.length} (skipped=${upSkipped}, failed=${upFailed})`);
    }
  });

  // Phase 4: Update author JSON files atomically (only if ALL eligible items for that author succeeded)
  console.log('\n[4/4] Updating author catalog JSON files…');
  let updatedAuthors = 0;
  let updatedPaintings = 0;
  const failedAuthors = [];
  for (const authorEntry of authors) {
    const bad = authorEntry.items.filter((it) => it.error || !it.converted);
    if (bad.length > 0) {
      failedAuthors.push({
        authorId: authorEntry.authorId,
        errors: bad.map((b) => `${b.painting.id}: ${b.error}`),
      });
      continue;
    }
    for (const item of authorEntry.items) {
      item.painting.url = `${R2_BASE_URL}/artworks/room/${item.authorId}/${item.painting.id}.webp`;
      if (item.converted.hasInspect) {
        item.painting.inspectUrl = `${R2_BASE_URL}/artworks/inspect/${item.authorId}/${item.painting.id}.webp`;
      } else {
        delete item.painting.inspectUrl;
      }
      if (item.license) {
        item.painting.imageLicense = item.license;
      }
      updatedPaintings += 1;
    }
    await writeFile(authorEntry.fullPath, `${JSON.stringify(authorEntry.data, null, 2)}\n`);
    updatedAuthors += 1;
  }

  console.log(
    `\nMigration complete: ${updatedAuthors}/${authors.length} authors updated, ${updatedPaintings} paintings migrated.`,
  );
  console.log(
    `Objects: ${toUploadItems.length} room (${(totalRoomBytes / 1048576).toFixed(1)} MB) + ${inspectCount} inspect (${(totalInspectBytes / 1048576).toFixed(1)} MB) = ${((totalRoomBytes + totalInspectBytes) / 1048576).toFixed(1)} MB total.`,
  );
  if (failedAuthors.length > 0) {
    console.error(`\nFailed authors (${failedAuthors.length}):`);
    for (const fa of failedAuthors) {
      console.error(`  ${fa.authorId}: ${fa.errors.join('; ')}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
