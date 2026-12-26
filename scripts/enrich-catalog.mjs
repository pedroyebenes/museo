#!/usr/bin/env node
/**
 * enrich-catalog.mjs — Batch-enrich catalog paintings with official high-res
 * `inspectUrl` (up to 2560 px via MediaWiki API) and clean `sourceUrl`, `collection`,
 * and `medium` provenance fields from Wikimedia Commons/Wikipedia extmetadata.
 *
 * Usage:
 *   node scripts/enrich-catalog.mjs --dry-run
 *   node scripts/enrich-catalog.mjs
 *   node scripts/enrich-catalog.mjs --author vincent-van-gogh
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const authorsDir = path.join(root, 'public', 'catalog', 'authors');

const DRY_RUN = process.argv.includes('--dry-run');
const authorFlagIdx = process.argv.indexOf('--author');
const ONLY_AUTHOR = authorFlagIdx !== -1 ? process.argv[authorFlagIdx + 1] : null;

const USER_AGENT = 'MuseoVirtual/1.0 (https://github.com/pedroyebenes/museo)';
const INSPECT_WIDTH = 2560;
const MAX_DIRECT_INSPECT_BYTES = 8 * 1024 * 1024;
const RETRY_DELAYS_MS = [0, 2000, 5000, 12000];

const WIKI_API_BASES = {
  commons: 'https://commons.wikimedia.org/w/api.php',
  en: 'https://en.wikipedia.org/w/api.php',
  ru: 'https://ru.wikipedia.org/w/api.php',
  es: 'https://es.wikipedia.org/w/api.php',
  fr: 'https://fr.wikipedia.org/w/api.php',
  de: 'https://de.wikipedia.org/w/api.php',
  it: 'https://it.wikipedia.org/w/api.php',
};

const WIKI_PAGE_BASES = {
  commons: 'https://commons.wikimedia.org/wiki/',
  en: 'https://en.wikipedia.org/wiki/',
  ru: 'https://ru.wikipedia.org/wiki/',
  es: 'https://es.wikipedia.org/wiki/',
  fr: 'https://fr.wikipedia.org/wiki/',
  de: 'https://de.wikipedia.org/wiki/',
  it: 'https://it.wikipedia.org/wiki/',
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeThumbUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'thumb.wikimedia.org') u.hostname = 'upload.wikimedia.org';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

function parseWikimediaUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'upload.wikimedia.org') return null;
  const m = u.pathname.match(
    /^\/wikipedia\/([^/]+)\/(?:thumb\/)?([0-9a-f])\/([0-9a-f]{2})\/([^/]+)(?:\/([^/]+))?$/,
  );
  if (!m) return null;
  const [, wiki, , , encName, thumbFile] = m;
  let file;
  try {
    file = decodeURIComponent(encName);
  } catch {
    file = encName;
  }
  const isThumb = u.pathname.includes('/thumb/');
  const wm = isThumb && thumbFile ? thumbFile.match(/^(\d+)px-/) : null;
  return { wiki, file, isThumb, thumbWidth: wm ? Number(wm[1]) : null };
}

function cleanMetaText(raw) {
  if (!raw) return null;
  let text = String(raw)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/\bdate QS:[^\n]+/gi, '')
    .replace(/\blabel QS:[^\n]+/gi, '')
    .replace(/\btitle QS:[^\n]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || text.length < 3) return null;
  if (text.length > 140) return null;
  if (/^(unknown|n\/a|none|unspecified|null|undefined)$/i.test(text)) return null;
  return text;
}

async function fetchJsonWithRetry(url) {
  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt++) {
    if (RETRY_DELAYS_MS[attempt]) await sleep(RETRY_DELAYS_MS[attempt]);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(25000),
      });
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after') || '0');
        await sleep(Math.min(20000, Math.max(4000, (ra + 1) * 1000)));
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

async function queryWikiBatch(wiki, files) {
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
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: String(INSPECT_WIDTH),
      redirects: '1',
      format: 'json',
      formatversion: '2',
    });
    const json = await fetchJsonWithRetry(`${apiBase}?${params}`);
    const normMap = new Map((json.query?.normalized || []).map((n) => [n.from, n.to]));
    const redirMap = new Map((json.query?.redirects || []).map((r) => [r.from, r.to]));
    const pagesByTitle = new Map((json.query?.pages || []).map((pg) => [pg.title, pg]));
    for (const f of batch) {
      let title = `File:${f}`;
      if (normMap.has(title)) title = normMap.get(title);
      if (redirMap.has(title)) title = redirMap.get(title);
      const pg = pagesByTitle.get(title);
      if (pg && !pg.missing) map.set(f, pg);
    }
    if (i + 50 < uniqueFiles.length) await sleep(250);
  }
  return map;
}

async function main() {
  const files = (await readdir(authorsDir))
    .filter((f) => f.endsWith('.json'))
    .filter((f) => !ONLY_AUTHOR || f === `${ONLY_AUTHOR}.json`)
    .sort();

  const authors = [];
  const filesByWiki = new Map();

  for (const file of files) {
    const fullPath = path.join(authorsDir, file);
    const data = JSON.parse(await readFile(fullPath, 'utf8'));
    authors.push({ file, fullPath, data });
    for (const p of data.paintings || []) {
      const parsed = parseWikimediaUrl(p.url);
      if (!parsed || !WIKI_API_BASES[parsed.wiki]) continue;
      if (!filesByWiki.has(parsed.wiki)) filesByWiki.set(parsed.wiki, []);
      filesByWiki.get(parsed.wiki).push(parsed.file);
    }
  }

  console.log(`Querying Wikimedia API across ${filesByWiki.size} wikis for ${authors.length} authors…`);
  const resultsByWiki = new Map();
  for (const [wiki, list] of filesByWiki) {
    resultsByWiki.set(wiki, await queryWikiBatch(wiki, list));
  }

  let updatedAuthors = 0;
  let addedInspect = 0;
  let addedSource = 0;
  let addedCollection = 0;
  let addedMedium = 0;

  for (const entry of authors) {
    let changed = false;
    for (const p of entry.data.paintings || []) {
      const parsed = parseWikimediaUrl(p.url);
      if (!parsed) continue;
      const pg = resultsByWiki.get(parsed.wiki)?.get(parsed.file);
      const ii = pg?.imageinfo?.[0];
      if (!ii || (ii.mime !== 'image/jpeg' && ii.mime !== 'image/png')) continue;

      // Official high-res inspectUrl (only when genuinely larger than the room URL)
      const currentWidth = parsed.isThumb && parsed.thumbWidth ? parsed.thumbWidth : ii.width;
      if (!p.inspectUrl && ii.width > 1400 && ii.width > currentWidth + 120) {
        let candidate = null;
        if (ii.width <= INSPECT_WIDTH && ii.size <= MAX_DIRECT_INSPECT_BYTES) {
          candidate = normalizeThumbUrl(ii.url);
        } else if (ii.thumburl) {
          candidate = normalizeThumbUrl(ii.thumburl);
        }
        if (candidate && candidate !== p.url) {
          p.inspectUrl = candidate;
          addedInspect += 1;
          changed = true;
        }
      }

      // Source Wikimedia file page URL
      if (!p.sourceUrl && pg?.title) {
        const pageBase = WIKI_PAGE_BASES[parsed.wiki];
        if (pageBase) {
          const encTitle = encodeURIComponent(pg.title.replace(/ /g, '_')).replace(/%3A/g, ':');
          p.sourceUrl = `${pageBase}${encTitle}`;
          addedSource += 1;
          changed = true;
        }
      }

      const em = ii.extmetadata || {};
      if (!p.collection) {
        const inst = cleanMetaText(em.Institution?.value);
        if (inst && !/^https?:/i.test(inst)) {
          p.collection = inst;
          addedCollection += 1;
          changed = true;
        }
      }
      if (!p.medium) {
        const med = cleanMetaText(em.Medium?.value);
        if (med) {
          p.medium = med;
          addedMedium += 1;
          changed = true;
        }
      }
    }

    if (changed) {
      updatedAuthors += 1;
      if (!DRY_RUN) {
        await writeFile(entry.fullPath, `${JSON.stringify(entry.data, null, 2)}\n`);
      }
    }
  }

  console.log(
    `${DRY_RUN ? '[DRY RUN] ' : ''}Updated ${updatedAuthors} authors: +${addedInspect} inspectUrl, +${addedSource} sourceUrl, +${addedCollection} collection, +${addedMedium} medium.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
