#!/usr/bin/env node
/**
 * repair-catalog.mjs — Audit, repair, and optimize the entire museum catalog.
 *
 * - Deduplicates identical paintings within an author (by title, extracted English title, or Wikidata QID)
 * - Converts oversized (>2MB / >1920px) Wikimedia originals to official Wikimedia thumbnails (1280/1920px)
 * - Fixes wrong MD5 hash paths and redirects
 * - Resolves broken/missing/external URLs via Wikidata, English Wikipedia (prioritized for 20th-century art), and Wikimedia Commons
 * - Enforces strict anti-noise filtering so street photos, sculptures, murals, or wrong artists never slip in
 * - Repairs swapped (H×W vs W×H) and severely distorted painting dimensions
 * - Removes paintings with no verifiable upload.wikimedia.org image (never leaving 404s)
 *
 * Usage:
 *   node scripts/repair-catalog.mjs --dry-run
 *   node scripts/repair-catalog.mjs
 */
import crypto from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalogDir = path.join(root, 'public', 'catalog');
const indexPath = path.join(catalogDir, 'index.json');
const authorsDir = path.join(catalogDir, 'authors');

const DRY_RUN = process.argv.includes('--dry-run');
const USER_AGENT = 'MuseoVirtual/1.0 (https://github.com/pedroyebenes/museo)';
const MAX_DIRECT_BYTES = 2 * 1024 * 1024;
const MAX_ALLOWED_BYTES = 5 * 1024 * 1024;
const RETRY_DELAYS = [0, 1500, 4000, 9000];

const WIKI_API_BASES = {
  commons: 'https://commons.wikimedia.org/w/api.php',
  en: 'https://en.wikipedia.org/w/api.php',
  ru: 'https://ru.wikipedia.org/w/api.php',
  es: 'https://es.wikipedia.org/w/api.php',
  fr: 'https://fr.wikipedia.org/w/api.php',
  de: 'https://de.wikipedia.org/w/api.php',
  it: 'https://it.wikipedia.org/w/api.php',
};

const AUTHOR_ALIASES = {
  'el-bosco': ['bosco', 'bosch', 'hieronymus'],
  'el-greco': ['greco', 'theotokopoulos', 'domenikos'],
  'miguel-angel': ['michelangelo', 'buonarroti', 'miguel angel'],
  rafael: ['raphael', 'raffaello', 'sanzio', 'rafael'],
  tiziano: ['titian', 'tiziano', 'vecellio'],
  'alberto-durero': ['durer', 'duerer', 'durero', 'albrecht'],
  'jusepe-de-ribera': ['ribera', 'spagnoletto'],
  'pieter-bruegel-el-viejo': ['bruegel', 'brueghel'],
  'hans-holbein-el-joven': ['holbein'],
  'lucas-cranach-el-viejo': ['cranach'],
  'rogier-van-der-weyden': ['weyden', 'rogier'],
  'jan-van-eyck': ['eyck'],
  'anthony-van-dyck': ['dyck'],
  'vincent-van-gogh': ['gogh'],
  'henri-de-toulouse-lautrec': ['lautrec', 'toulouse'],
  'georgia-o-keeffe': ['okeeffe', 'keeffe'],
  'claude-lorrain': ['lorrain', 'gellee'],
  'caspar-david-friedrich': ['friedrich'],
  'j-m-w-turner': ['turner'],
  'diego-velazquez': ['velazquez'],
  'francisco-de-goya': ['goya'],
  'francisco-de-zurbaran': ['zurbaran'],
  'georges-de-la-tour': ['la tour', 'latour', 'tour'],
  'katsushika-hokusai': ['hokusai'],
  'utagawa-hiroshige': ['hiroshige'],
  'melozzo-da-forli': ['melozzo', 'forli'],
  'andrea-del-sarto': ['sarto'],
  'fra-angelico': ['angelico'],
  'paolo-veronese': ['veronese', 'caliari'],
  'pietro-perugino': ['perugino', 'vannucci'],
  'leonardo-da-vinci': ['leonardo', 'vinci'],
  'salvador-dali': ['dali'],
  'joan-miro': ['miro'],
  'rene-magritte': ['magritte'],
  'paul-cezanne': ['cezanne'],
  'frida-kahlo': ['kahlo'],
  'pablo-picasso': ['picasso'],
  'henri-matisse': ['matisse'],
  'georges-braque': ['braque'],
  'marc-chagall': ['chagall'],
  'wassily-kandinsky': ['kandinsky'],
  'piet-mondrian': ['mondrian'],
  'amedeo-modigliani': ['modigliani'],
  'edward-hopper': ['hopper'],
  'kasimir-malevich': ['malevich'],
  'andrew-wyeth': ['wyeth'],
  'grant-wood': ['wood'],
  'ferdinand-hodler': ['hodler'],
  'gustave-moreau': ['moreau'],
  'gustav-klimt': ['klimt'],
  'aubrey-beardsley': ['beardsley'],
  'henri-rousseau': ['rousseau'],
  'edvard-munch': ['munch'],
  'odilon-redon': ['redon'],
  'alphonse-mucha': ['mucha'],
  'pierre-auguste-renoir': ['renoir'],
  'mary-cassatt': ['cassatt'],
  'camille-pissarro': ['pissarro'],
  'john-singer-sargent': ['sargent'],
  'pierre-bonnard': ['bonnard'],
  'edouard-vuillard': ['vuillard'],
  'paul-signac': ['signac'],
  'paul-gauguin': ['gauguin'],
  'georges-seurat': ['seurat'],
  'berthe-morisot': ['morisot'],
  'alfred-sisley': ['sisley'],
  'winslow-homer': ['homer'],
  'edouard-manet': ['manet'],
  'claude-monet': ['monet'],
  'edgar-degas': ['degas'],
  'joaquin-sorolla': ['sorolla'],
};

const OTHER_FAMOUS_PAINTERS = [
  'lichtenstein', 'warhol', 'banksy', 'basquiat', 'pollock', 'rothko', 'kooning',
  'titian', 'tiziano', 'velazquez', 'rembrandt', 'rubens', 'caravaggio', 'botticelli',
  'michelangelo', 'raphael', 'leonardo', 'goya', 'monet', 'manet', 'renoir', 'degas',
  'cezanne', 'van gogh', 'gauguin', 'picasso', 'matisse', 'dali', 'magritte', 'miro',
];

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'by', 'for', 'and', 'with', 'from', 'as', 'into',
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'en', 'con', 'por', 'para', 'y', 'o', 'al', 'su', 'sus',
  'le', 'les', 'du', 'des', 'au', 'aux', 'et', 'dans', 'sur', 'avec', 'par',
  'der', 'die', 'das', 'ein', 'eine', 'und', 'mit', 'von', 'zu', 'im', 'am',
  'il', 'lo', 'gli', 'di', 'da', 'nel', 'nella', 'con', 'per', 'e', 'san', 'saint', 'sainte', 'santa', 'santo',
  'portrait', 'retrato', 'painting', 'cuadro', 'oil', 'canvas', 'study', 'estudio',
]);

const NOISE_WORDS = [
  'detail', 'detalle', 'crop', 'cropped', 'frame', 'marco', 'plaque', 'signature', 'firma',
  'museum', 'gallery', 'exhibition', 'grave', 'gravestone', 'tomb', 'statue', 'bust',
  'stamp', 'sello', 'coin', 'moneda', 'book', 'cover', 'poster', 'cartel',
  'replica', 'copy', 'postcard', 'installation', 'visitor', 'auction',
  'logo', 'icon', 'flag', 'map', 'diagram', 'autograph', 'x-ray', 'infrared',
  'workshop', 'circle', 'follower', 'school of', 'manner of',
  'photograph', 'photo', 'panoramio', 'high school', 'school', 'mural in',
  'station', 'at night', 'vista obra', 'elogio', 'tate modern', 'flickr',
  'sculpture', 'escultura', 'monument', 'park', 'bronze', 'ceramic',
];

const PRINTMAKER_AUTHORS = new Set([
  'alberto-durero',
  'aubrey-beardsley',
  'katsushika-hokusai',
  'utagawa-hiroshige',
  'william-blake',
  'honore-daumier',
]);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, worker),
  );
  return results;
}

function normText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getTokens(str) {
  return normText(str)
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function getAuthorAliases(author) {
  const aliases = new Set(AUTHOR_ALIASES[author.id] || []);
  const parts = normText(author.name).split(/\s+/).filter(Boolean);
  if (parts.length > 0) aliases.add(parts[parts.length - 1]);
  if (parts.length > 1 && parts[parts.length - 1].length <= 3) {
    aliases.add(parts.slice(-2).join(' '));
  }
  const fullParts = normText(author.fullName).split(/\s+/).filter(Boolean);
  if (fullParts.length > 0) aliases.add(fullParts[fullParts.length - 1]);
  return [...aliases].filter((a) => a.length >= 3);
}

function textMatchesAuthor(text, aliases) {
  const n = normText(text);
  return aliases.some((alias) => {
    const re = new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    return re.test(n);
  });
}

function mentionsOtherPainter(text, aliases) {
  const n = normText(text);
  for (const painter of OTHER_FAMOUS_PAINTERS) {
    if (aliases.some((a) => a.includes(painter) || painter.includes(a))) continue;
    const re = new RegExp(`\\b${painter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (re.test(n)) return true;
  }
  return false;
}

function extractTitleFromUrl(url, aliases) {
  try {
    const u = new URL(url);
    const seg = decodeURIComponent(u.pathname.split('/').pop() || '');
    let name = seg.replace(/\.[a-z0-9]{2,5}$/i, '');
    name = name
      .replace(/^(\d+px-)/i, '')
      .replace(/(_-_Google_Art_Project.*|-Google_Art_Project.*|_WGA\d+.*|_MET_[A-Z0-9_]+.*|_Louvre.*|_retouched.*|_FXD.*)$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b(1[0-9]{3}|20[0-2][0-9])\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    for (const alias of aliases) {
      const idx = normText(name).indexOf(alias);
      if (idx >= 0 && idx < 35) {
        const after = name.slice(idx + alias.length).replace(/^[\s,-]+/, '').trim();
        if (after.length >= 3) {
          name = after;
          break;
        }
      }
    }
    return name;
  } catch {
    return '';
  }
}

async function fetchJson(url) {
  for (let attempt = 0; attempt < RETRY_DELAYS.length; attempt++) {
    if (RETRY_DELAYS[attempt]) await sleep(RETRY_DELAYS[attempt]);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after') || '0');
        if (ra > 0) await sleep(Math.min(20000, ra * 1000));
        continue;
      }
      if (res.status >= 500) continue;
      if (!res.ok) return null;
      return await res.json();
    } catch {
      if (attempt === RETRY_DELAYS.length - 1) return null;
    }
  }
  return null;
}

async function headUrl(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
        headers: {
          'User-Agent': USER_AGENT,
          Origin: 'https://example.com',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after') || '12');
        await sleep(Math.min(20000, (ra + 1) * 1000));
        continue;
      }
      if (res.status >= 500) {
        await sleep(2000);
        continue;
      }
      const type = res.headers.get('content-type') || '';
      const acao = res.headers.get('access-control-allow-origin') || '';
      const len = Number(res.headers.get('content-length') || '0');
      return {
        ok: res.ok && type.startsWith('image/') && Boolean(acao),
        status: res.status,
        type,
        acao,
        len: Number.isFinite(len) ? len : 0,
      };
    } catch {
      if (attempt === 2) return { ok: false, status: 0, len: 0 };
      await sleep(1500);
    }
  }
  return { ok: false, status: 429, len: 0 };
}

function parseWikimediaUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' || u.hostname !== 'upload.wikimedia.org') return null;
    const m = u.pathname.match(
      /^\/wikipedia\/([^/]+)\/(?:thumb\/)?([0-9a-f])\/([0-9a-f]{2})\/([^/]+)(?:\/([^/]+))?$/,
    );
    if (!m) return null;
    const [, wiki, h1, h2, encName] = m;
    let file;
    try {
      file = decodeURIComponent(encName);
    } catch {
      file = encName;
    }
    const md5 = crypto.createHash('md5').update(file).digest('hex');
    return {
      wiki,
      file,
      isThumb: u.pathname.includes('/thumb/'),
      md5Ok: md5[0] === h1 && md5.slice(0, 2) === h2,
    };
  } catch {
    return null;
  }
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

async function queryWikiBatch(wiki, files, iiurlwidth = null) {
  const apiBase = WIKI_API_BASES[wiki];
  const map = new Map();
  if (!apiBase || !files.length) return map;

  const unique = [...new Set(files)];
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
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
    const json = await fetchJson(`${apiBase}?${params}`);
    if (!json?.query) continue;

    const norm = new Map((json.query.normalized || []).map((n) => [n.from, n.to]));
    const redir = new Map((json.query.redirects || []).map((r) => [r.from, r.to]));
    const pages = new Map((json.query.pages || []).map((pg) => [pg.title, pg]));

    for (const f of batch) {
      let t = `File:${f}`;
      if (norm.has(t)) t = norm.get(t);
      let redirected = false;
      if (redir.has(t)) {
        t = redir.get(t);
        redirected = true;
      }
      map.set(f, { page: pages.get(t), redirected });
    }
  }
  return map;
}

function pickUrlFromImageInfo(ii, targetWidth) {
  if (!ii) return null;
  if (ii.width <= targetWidth && ii.height <= 1920 && ii.size > 0 && ii.size <= MAX_DIRECT_BYTES) {
    return normalizeWikiThumbUrl(ii.url);
  }
  return normalizeWikiThumbUrl(ii.thumburl || ii.url);
}

async function resolveSizedUrl(wiki, fileName, targetWidth, ii) {
  const direct = pickUrlFromImageInfo(ii, targetWidth);
  if (!direct) return null;
  if (ii.mime === 'image/png' && direct.includes('/thumb/') && (ii.width > 1280 || ii.size > MAX_ALLOWED_BYTES)) {
    const head = await headUrl(direct);
    if (head.ok && head.len <= MAX_ALLOWED_BYTES) return direct;
    for (const w of [1280, 960, 800]) {
      if (w >= targetWidth && head.len > MAX_ALLOWED_BYTES) continue;
      const resMap = await queryWikiBatch(wiki, [fileName], w);
      const wii = resMap.get(fileName)?.page?.imageinfo?.[0];
      const cand = normalizeWikiThumbUrl(wii?.thumburl || wii?.url);
      if (!cand) continue;
      const h = await headUrl(cand);
      if (h.ok && h.len <= MAX_ALLOWED_BYTES) return cand;
    }
    return null;
  }
  return direct;
}

const wdEntityCache = new Map();

async function getWdEntities(qids) {
  const missing = qids.filter((q) => q && !wdEntityCache.has(q));
  for (let i = 0; i < missing.length; i += 40) {
    const batch = missing.slice(i, i + 40);
    const params = new URLSearchParams({
      action: 'wbgetentities',
      ids: batch.join('|'),
      props: 'labels|claims|descriptions|sitelinks',
      languages: 'en|es|fr|de|it|nl',
      format: 'json',
    });
    const json = await fetchJson(`https://www.wikidata.org/w/api.php?${params}`);
    for (const [qid, ent] of Object.entries(json?.entities || {})) {
      wdEntityCache.set(qid, ent);
    }
  }
  return qids.map((q) => wdEntityCache.get(q)).filter(Boolean);
}

function extractWdQuantityCm(claims, propId) {
  const list = claims?.[propId];
  if (!Array.isArray(list) || !list.length) return null;
  for (const claim of list) {
    const dv = claim?.mainsnak?.datavalue;
    if (dv?.type !== 'quantity') continue;
    const val = Number(dv.value?.amount);
    if (!Number.isFinite(val) || val <= 0) continue;
    const unit = dv.value?.unit || '';
    if (unit.endsWith('/Q174728') || unit === '1') return val;
    if (unit.endsWith('/Q11573')) return val * 100;
    if (unit.endsWith('/Q174789')) return val / 10;
    if (unit.endsWith('/Q218593')) return val * 2.54;
  }
  return null;
}

const BAD_WD_DESC = /\b(film|movie|novel|book|album|song|opera|zarzuela|newspaper|periodico|magazine|band|episode|video game|disambiguation|wikimedia)\b/i;

async function searchWikidata(painting, aliases, englishTitle) {
  const queries = [];
  if (englishTitle && englishTitle.length >= 3) {
    queries.push({ q: englishTitle, lang: 'en' });
    const altSpell = englishTitle.replace(/judgement/gi, 'judgment').replace(/colour/gi, 'color');
    if (altSpell !== englishTitle) queries.push({ q: altSpell, lang: 'en' });
  }
  queries.push({ q: painting.title, lang: 'es' });

  const candidateQids = [];
  const seen = new Set();

  for (const { q, lang } of queries) {
    const params = new URLSearchParams({
      action: 'wbsearchentities',
      search: q,
      language: lang,
      uselang: lang,
      type: 'item',
      limit: '12',
      format: 'json',
    });
    const json = await fetchJson(`https://www.wikidata.org/w/api.php?${params}`);
    for (const item of json?.search || []) {
      if (BAD_WD_DESC.test(normText(item.description))) continue;
      if (!seen.has(item.id)) {
        seen.add(item.id);
        candidateQids.push(item.id);
      }
    }
  }

  if (!candidateQids.length) return null;
  const entities = await getWdEntities(candidateQids);

  const creatorQids = [];
  for (const ent of entities) {
    for (const c of ent.claims?.P170 || []) {
      const id = c?.mainsnak?.datavalue?.value?.id;
      if (id) creatorQids.push(id);
    }
  }
  if (creatorQids.length) await getWdEntities([...new Set(creatorQids)]);

  for (const ent of entities) {
    const descAll = Object.values(ent.descriptions || {})
      .map((d) => d.value)
      .join(' ');
    if (BAD_WD_DESC.test(normText(descAll))) continue;

    let authorMatch = textMatchesAuthor(descAll, aliases);
    if (!authorMatch) {
      for (const c of ent.claims?.P170 || []) {
        const cid = c?.mainsnak?.datavalue?.value?.id;
        const cent = cid ? wdEntityCache.get(cid) : null;
        if (cent) {
          const cLabels = Object.values(cent.labels || {})
            .map((l) => l.value)
            .join(' ');
          if (textMatchesAuthor(cLabels, aliases)) {
            authorMatch = true;
            break;
          }
        }
      }
    }
    if (!authorMatch) continue;

    const labels = Object.values(ent.labels || {}).map((l) => l.value);
    const p18 = ent.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
    const wdH = extractWdQuantityCm(ent.claims, 'P2048');
    const wdW = extractWdQuantityCm(ent.claims, 'P2049');
    const enwikiTitle = ent.sitelinks?.enwiki?.title || null;

    return {
      qid: ent.id,
      labels,
      p18: p18 ? p18.replace(/ /g, '_') : null,
      wdW,
      wdH,
      enwikiTitle,
    };
  }
  return null;
}

function isNoiseFilename(rawFileName, painting, authorId) {
  const lowRaw = rawFileName.toLowerCase();
  if (/thumbnail\.jpg$/i.test(lowRaw)) return true;
  if (/^btv1b/i.test(lowRaw)) return true;
  if (/\(\d{9,11}\)/.test(rawFileName)) return true; // Flickr photo IDs
  if (/\b(?:img|dsc|p10)\d{2,}\b/i.test(rawFileName)) return true;
  if ((painting.year || 0) < 2000 && /(?:^|[^0-9])20(?:0[0-9]|1[0-9]|2[0-9])(?:[^0-9]|$)/.test(rawFileName)) {
    return true;
  }

  const low = normText(rawFileName);
  const titleNorm = normText(`${painting.title} ${painting.description || ''}`);
  if (/\bafter\b/.test(low) && !titleNorm.includes('after')) return true;

  for (const word of NOISE_WORDS) {
    const nw = word.replace(/_/g, ' ');
    const re = new RegExp(`\\b${nw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (re.test(low) && !titleNorm.includes(nw)) return true;
  }

  if (
    !PRINTMAKER_AUTHORS.has(authorId) &&
    !titleNorm.includes('grabado') &&
    !titleNorm.includes('estudio') &&
    !titleNorm.includes('dibujo')
  ) {
    if (/\b(engraving|etching|lithograph|woodcut|copy after)\b/.test(low)) return true;
  }
  return false;
}

function stripExtMetaHtml(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function scoreTitleMatch(candidateText, titleVariants) {
  const candNorm = normText(candidateText);
  let bestScore = 0;
  for (const variant of titleVariants) {
    const vTokens = getTokens(variant);
    if (!vTokens.length) continue;
    let hits = 0;
    for (const tok of vTokens) {
      if (candNorm.includes(tok)) hits += 1;
    }
    const ratio = hits / vTokens.length;
    if (vTokens.length === 1 && hits === 1) {
      bestScore = Math.max(bestScore, 1);
    } else if (vTokens.length >= 2 && (hits >= 2 || ratio >= 0.6)) {
      bestScore = Math.max(bestScore, ratio + hits * 0.05);
    }
  }
  return bestScore;
}

async function searchCommonsForPainting(painting, author, aliases, titleVariants, usedUrls) {
  const mainAlias = aliases[0];
  const queries = [];
  for (const tv of titleVariants) {
    if (tv && tv.length >= 3) {
      queries.push(`${mainAlias} ${tv}`);
    }
  }

  const seenFiles = new Set();
  const candidates = [];

  for (const q of [...new Set(queries)].slice(0, 3)) {
    const targetW =
      painting.dimensions?.width >= 250 ||
      ((painting.dimensions?.width || 0) > 0 &&
        (painting.dimensions?.height || 0) > 0 &&
        painting.dimensions.width / painting.dimensions.height > 1.8)
        ? 1920
        : 1280;
    const params = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: q,
      gsrnamespace: '6',
      gsrlimit: '8',
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: String(targetW),
      format: 'json',
      formatversion: '2',
    });
    const json = await fetchJson(`https://commons.wikimedia.org/w/api.php?${params}`);
    for (const pg of json?.query?.pages || []) {
      if (seenFiles.has(pg.title)) continue;
      seenFiles.add(pg.title);

      const ii = pg.imageinfo?.[0];
      if (!ii) continue;
      if (ii.mime !== 'image/jpeg' && ii.mime !== 'image/png') continue;
      if (Math.max(ii.width || 0, ii.height || 0) < 400) continue;

      const fileName = pg.title.replace(/^File:/, '').replace(/ /g, '_');
      if (isNoiseFilename(fileName, painting, author.id)) continue;

      // Reject semicolon multi-subject titles for individual works
      if (fileName.includes(';') && !/[,;&]|\by\b|\band\b/i.test(painting.title)) continue;

      const meta = ii.extmetadata || {};
      const artistText = stripExtMetaHtml(meta.Artist?.value);
      const objName = stripExtMetaHtml(meta.ObjectName?.value);

      // STRICT: author must appear in fileName or extmetadata.Artist (not merely ImageDescription)
      if (!textMatchesAuthor(`${fileName} ${artistText}`, aliases)) continue;

      // STRICT: another famous painter must not appear in fileName or Artist
      if (mentionsOtherPainter(`${fileName} ${artistText}`, aliases)) continue;

      // STRICT: title tokens must match fileName or extmetadata.ObjectName (not merely ImageDescription)
      const titleScore = scoreTitleMatch(`${fileName} ${objName}`, titleVariants);
      if (titleScore < 0.5) continue;

      let aspectBonus = 0;
      if (painting.dimensions?.width > 0 && painting.dimensions?.height > 0) {
        const imgR = ii.width / ii.height;
        const dimR = painting.dimensions.width / painting.dimensions.height;
        const swapR = painting.dimensions.height / painting.dimensions.width;
        const bestErr = Math.min(Math.abs(Math.log(imgR / dimR)), Math.abs(Math.log(imgR / swapR)));
        aspectBonus = -bestErr * 0.8;
      }
      const resBonus = Math.min(1, Math.max(ii.width, ii.height) / 2000) * 0.35;

      candidates.push({
        fileName,
        targetW,
        ii,
        score: titleScore * 2 + resBonus + aspectBonus,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  for (const cand of candidates.slice(0, 3)) {
    const finalUrl = await resolveSizedUrl('commons', cand.fileName, cand.targetW, cand.ii);
    if (finalUrl && !usedUrls.has(finalUrl)) {
      return { url: finalUrl, imgW: cand.ii.width, imgH: cand.ii.height, source: 'commons' };
    }
  }
  return null;
}

async function resolveEnWikiPage(title, painting, author, aliases, usedUrls, requireExactTitle = false, titleVariants = []) {
  const params = new URLSearchParams({
    action: 'query',
    titles: title,
    redirects: '1',
    prop: 'pageimages|extracts',
    exintro: '1',
    explaintext: '1',
    exchars: '500',
    piprop: 'original|name',
    pilicense: 'any',
    format: 'json',
    formatversion: '2',
  });
  const json = await fetchJson(`https://en.wikipedia.org/w/api.php?${params}`);
  for (const pg of json?.query?.pages || []) {
    if (pg.missing || !pg.original?.source || !pg.pageimage) continue;
    if (BAD_WD_DESC.test(normText(pg.title))) continue;

    if (!requireExactTitle) {
      const ok = scoreTitleMatch(pg.title, titleVariants) >= 0.5;
      if (!ok) continue;
    }

    const extractOk = textMatchesAuthor(`${pg.title} ${pg.extract || ''}`, aliases);
    if (!extractOk) continue;

    const src = normalizeWikiThumbUrl(pg.original.source);
    if (!src || usedUrls.has(src)) continue;

    const parsed = parseWikimediaUrl(src);
    if (!parsed) continue;
    const w = pg.original.width || 0;
    const h = pg.original.height || 0;
    const minSide = parsed.wiki === 'en' ? 250 : 400;
    if (Math.max(w, h) < minSide) continue;
    if (isNoiseFilename(parsed.file, painting, author.id)) continue;
    if (mentionsOtherPainter(parsed.file, aliases)) continue;

    const targetW = painting.dimensions?.width >= 250 || w / h > 1.8 ? 1920 : 1280;
    const infoMap = await queryWikiBatch(parsed.wiki, [parsed.file], targetW);
    const ii = infoMap.get(parsed.file)?.page?.imageinfo?.[0];
    if (!ii || (ii.mime !== 'image/jpeg' && ii.mime !== 'image/png')) continue;

    const finalUrl = await resolveSizedUrl(parsed.wiki, parsed.file, targetW, ii);
    if (finalUrl && !usedUrls.has(finalUrl)) {
      return { url: finalUrl, imgW: ii.width, imgH: ii.height, source: 'enwiki' };
    }
  }
  return null;
}

async function searchEnWikiForPainting(painting, author, aliases, titleVariants, exactEnTitle, usedUrls) {
  if (exactEnTitle) {
    const direct = await resolveEnWikiPage(exactEnTitle, painting, author, aliases, usedUrls, true, titleVariants);
    if (direct) return direct;
  }

  const queries = [];
  for (const tv of titleVariants) {
    if (tv && tv.length >= 3) queries.push(`${tv} ${aliases[0]}`);
  }

  for (const q of [...new Set(queries)].slice(0, 2)) {
    const params = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: q,
      gsrnamespace: '0',
      gsrlimit: '4',
      prop: 'pageimages|extracts',
      exintro: '1',
      explaintext: '1',
      exchars: '500',
      piprop: 'original|name',
      pilicense: 'any',
      format: 'json',
      formatversion: '2',
    });
    const json = await fetchJson(`https://en.wikipedia.org/w/api.php?${params}`);
    for (const pg of json?.query?.pages || []) {
      if (!pg.original?.source || !pg.pageimage) continue;
      if (BAD_WD_DESC.test(normText(pg.title))) continue;
      if (normText(pg.title) === normText(author.name) || normText(pg.title) === normText(author.fullName)) continue;

      const pageTitleOk =
        (exactEnTitle && normText(pg.title) === normText(exactEnTitle)) ||
        scoreTitleMatch(pg.title, titleVariants) >= 0.5;
      if (!pageTitleOk) continue;

      const extractOk = textMatchesAuthor(`${pg.title} ${pg.extract || ''}`, aliases);
      if (!extractOk) continue;

      const src = normalizeWikiThumbUrl(pg.original.source);
      if (!src || usedUrls.has(src)) continue;

      const parsed = parseWikimediaUrl(src);
      if (!parsed) continue;
      const w = pg.original.width || 0;
      const h = pg.original.height || 0;
      const minSide = parsed.wiki === 'en' ? 250 : 400;
      if (Math.max(w, h) < minSide) continue;
      if (isNoiseFilename(parsed.file, painting, author.id)) continue;
      if (mentionsOtherPainter(parsed.file, aliases)) continue;

      const targetW = painting.dimensions?.width >= 250 || w / h > 1.8 ? 1920 : 1280;
      const infoMap = await queryWikiBatch(parsed.wiki, [parsed.file], targetW);
      const ii = infoMap.get(parsed.file)?.page?.imageinfo?.[0];
      if (!ii || (ii.mime !== 'image/jpeg' && ii.mime !== 'image/png')) continue;

      const finalUrl = await resolveSizedUrl(parsed.wiki, parsed.file, targetW, ii);
      if (finalUrl && !usedUrls.has(finalUrl)) {
        return { url: finalUrl, imgW: ii.width, imgH: ii.height, source: 'enwiki' };
      }
    }
  }
  return null;
}

function repairDimensions(painting, imgW, imgH, wdDims) {
  if (!(imgW > 0 && imgH > 0)) return false;
  const dims = painting.dimensions;
  const imgRatio = imgW / imgH;

  let w = Number(dims?.width) || 0;
  let h = Number(dims?.height) || 0;
  let changed = false;

  if (wdDims?.wdW > 0 && wdDims?.wdH > 0) {
    const wdRatio = wdDims.wdW / wdDims.wdH;
    const curRatio = w > 0 && h > 0 ? w / h : 0;
    const wdErr = Math.abs(Math.log(imgRatio / wdRatio));
    const curErr = curRatio > 0 ? Math.abs(Math.log(imgRatio / curRatio)) : 99;
    if (wdErr <= 0.16 && (curErr > 0.18 || (w === 80 && h === 65) || (w === 65 && h === 54))) {
      w = Math.round(wdDims.wdW * 10) / 10;
      h = Math.round(wdDims.wdH * 10) / 10;
      changed = true;
    }
  }

  const dimRatio = w / h;
  const swappedRatio = h / w;
  const logDiff = Math.abs(Math.log(imgRatio / dimRatio));
  const swappedDiff = Math.abs(Math.log(imgRatio / swappedRatio));
  const orientOpposite =
    (imgRatio > 1.06 && dimRatio < 0.94) ||
    (imgRatio < 0.94 && dimRatio > 1.06);

  if (orientOpposite && swappedDiff < logDiff * 0.6) {
    [w, h] = [h, w];
    changed = true;
  }

  const newDiff = Math.abs(Math.log(imgRatio / (w / h)));
  if (newDiff > 0.18) {
    const longSide = Math.max(w, h, 40);
    if (imgRatio >= 1) {
      w = Math.round(longSide * 10) / 10;
      h = Math.round((longSide / imgRatio) * 10) / 10;
    } else {
      h = Math.round(longSide * 10) / 10;
      w = Math.round(longSide * imgRatio * 10) / 10;
    }
    changed = true;
  }

  if (changed) {
    painting.dimensions = { width: w, height: h };
  }
  return changed;
}

function sameTokenSet(aTokens, bTokens) {
  if (!aTokens.length || !bTokens.length) return false;
  const bSet = new Set(bTokens);
  const overlap = aTokens.filter((t) => bSet.has(t)).length;
  return overlap === aTokens.length && overlap === bTokens.length;
}

async function main() {
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  const authors = [];

  for (const cat of index.categories) {
    for (const authorId of cat.authors) {
      const filePath = path.join(authorsDir, `${authorId}.json`);
      const data = JSON.parse(await readFile(filePath, 'utf8'));
      authors.push({ catId: cat.id, filePath, data });
    }
  }

  const stats = {
    totalBefore: 0,
    dedupRemoved: 0,
    thumbsOptimized: 0,
    pathsFixed: 0,
    brokenResolved: 0,
    brokenRemoved: 0,
    dimsRepaired: 0,
    authorsRemoved: [],
    fixedPaintings: [],
    removedPaintings: [],
  };

  // 1. Deduplicate identical entries within each author (same title, same URL, or same extracted English title)
  for (const a of authors) {
    stats.totalBefore += a.data.paintings.length;
    const aliases = getAuthorAliases(a.data);
    const seenTitleNorm = new Set();
    const seenEnTokens = [];
    const filtered = [];

    for (const p of a.data.paintings) {
      const tNorm = normText(p.title);
      const enTitle = extractTitleFromUrl(p.url, aliases);
      const enToks = getTokens(enTitle);

      if (seenTitleNorm.has(tNorm)) {
        stats.dedupRemoved += 1;
        continue;
      }
      if (enToks.length >= 2 && seenEnTokens.some((prev) => sameTokenSet(prev, enToks))) {
        stats.dedupRemoved += 1;
        continue;
      }
      seenTitleNorm.add(tNorm);
      if (enToks.length >= 2) seenEnTokens.push(enToks);
      filtered.push(p);
    }
    a.data.paintings = filtered;
  }

  // Also ensure no duplicate URLs across remaining paintings
  const seenUrlFirst = new Set();
  for (const a of authors) {
    for (const p of a.data.paintings) {
      if (seenUrlFirst.has(p.url)) {
        p._forceResolve = true;
      } else {
        seenUrlFirst.add(p.url);
      }
    }
  }

  // 2. Batch-audit all existing upload.wikimedia.org URLs WITH thumbnail widths (1280 and 1920)
  const files1280 = new Map();
  const files1920 = new Map();

  for (const a of authors) {
    for (const p of a.data.paintings) {
      if (p._forceResolve) continue;
      const parsed = parseWikimediaUrl(p.url);
      if (parsed && WIKI_API_BASES[parsed.wiki]) {
        const want1920 =
          (p.dimensions?.width || 0) >= 250 ||
          ((p.dimensions?.width || 0) > 0 &&
            (p.dimensions?.height || 0) > 0 &&
            Math.max(p.dimensions.width / p.dimensions.height, p.dimensions.height / p.dimensions.width) > 1.8);
        const targetMap = want1920 ? files1920 : files1280;
        if (!targetMap.has(parsed.wiki)) targetMap.set(parsed.wiki, []);
        targetMap.get(parsed.wiki).push(parsed.file);
      }
    }
  }

  const batch1280 = new Map();
  const batch1920 = new Map();
  for (const [wiki, files] of files1280) {
    console.log(`Batch querying ${files.length} ${wiki} files (iiurlwidth=1280)…`);
    batch1280.set(wiki, await queryWikiBatch(wiki, files, 1280));
  }
  for (const [wiki, files] of files1920) {
    console.log(`Batch querying ${files.length} wide ${wiki} files (iiurlwidth=1920)…`);
    batch1920.set(wiki, await queryWikiBatch(wiki, files, 1920));
  }

  // 3. Apply existing valid URLs & collect broken paintings
  const usedUrls = new Set();
  const brokenTasks = [];
  const validSet = new Set();

  for (const a of authors) {
    for (const p of a.data.paintings) {
      const forceResolve = Boolean(p._forceResolve);
      delete p._forceResolve;

      const parsed = forceResolve ? null : parseWikimediaUrl(p.url);
      const infoObj =
        parsed &&
        (batch1920.get(parsed.wiki)?.get(parsed.file) ||
          batch1280.get(parsed.wiki)?.get(parsed.file));
      const pg = infoObj?.page;
      const ii = pg?.imageinfo?.[0];

      const existsOnWiki =
        parsed &&
        pg &&
        !pg.missing &&
        ii &&
        (ii.mime === 'image/jpeg' || ii.mime === 'image/png');

      if (existsOnWiki) {
        const want1920 =
          (p.dimensions?.width || 0) >= 250 || ii.width / ii.height > 1.8;
        const targetW = want1920 ? 1920 : 1280;
        const canonFile = pg.title.replace(/^File:/, '').replace(/ /g, '_');
        const resolvedUrl = await resolveSizedUrl(parsed.wiki, canonFile, targetW, ii);

        if (resolvedUrl && !usedUrls.has(resolvedUrl)) {
          if (resolvedUrl !== p.url) {
            if (!parsed.md5Ok || infoObj.redirected) stats.pathsFixed += 1;
            else stats.thumbsOptimized += 1;
          }
          p.url = resolvedUrl;
          usedUrls.add(resolvedUrl);
          validSet.add(p);
          if (repairDimensions(p, ii.width, ii.height, null)) {
            stats.dimsRepaired += 1;
          }
          continue;
        }
      }

      brokenTasks.push({ a, p });
    }
  }

  console.log(
    `\nKept/optimized ${validSet.size} existing paintings. Resolving ${brokenTasks.length} broken paintings (concurrency 3)…`,
  );

  // 4. Resolve broken paintings with concurrency 3
  let resolvedDone = 0;
  const qidByAuthor = new Map();
  for (const a of authors) qidByAuthor.set(a.data.id, new Set());

  await runPool(brokenTasks, 3, async ({ a, p }) => {
    const aliases = getAuthorAliases(a.data);
    const englishTitle = extractTitleFromUrl(p.url, aliases);
    const wdMatch = await searchWikidata(p, aliases, englishTitle);

    if (wdMatch?.qid) {
      const authorQids = qidByAuthor.get(a.data.id);
      if (authorQids.has(wdMatch.qid)) {
        resolvedDone += 1;
        stats.dedupRemoved += 1;
        console.log(`  [${resolvedDone}/${brokenTasks.length}] DEDUP-WD [${a.data.id}] ${p.id} ("${p.title}")`);
        return;
      }
      authorQids.add(wdMatch.qid);
    }

    const isModern = a.catId === 'arte-moderno-siglo-xx' || (p.year || 0) >= 1925;
    let resolved = null;

    // Step 1: Wikidata P18
    if (wdMatch?.p18) {
      const targetW =
        p.dimensions?.width >= 250 ||
        ((p.dimensions?.width || 0) > 0 &&
          (p.dimensions?.height || 0) > 0 &&
          p.dimensions.width / p.dimensions.height > 1.8)
          ? 1920
          : 1280;
      const resMap = await queryWikiBatch('commons', [wdMatch.p18], targetW);
      const wdPage = resMap.get(wdMatch.p18)?.page;
      const wii = wdPage?.imageinfo?.[0];
      if (
        wii &&
        (wii.mime === 'image/jpeg' || wii.mime === 'image/png') &&
        Math.max(wii.width, wii.height) >= 400 &&
        !isNoiseFilename(wdMatch.p18, p, a.data.id)
      ) {
        const canonFile = wdPage.title.replace(/^File:/, '').replace(/ /g, '_');
        const finalUrl = await resolveSizedUrl('commons', canonFile, targetW, wii);
        if (finalUrl && !usedUrls.has(finalUrl)) {
          resolved = { url: finalUrl, imgW: wii.width, imgH: wii.height, source: 'wikidata-p18' };
        }
      }
    }

    const titleVariants = [
      ...(wdMatch?.labels || []),
      englishTitle,
      p.title,
    ].filter((v, i, arr) => v && arr.indexOf(v) === i);

    if (isModern) {
      // Modern 20th-century art: prioritize official en.wikipedia.org artwork article over noisy Commons photos
      if (!resolved) {
        resolved = await searchEnWikiForPainting(
          p,
          a.data,
          aliases,
          titleVariants,
          wdMatch?.enwikiTitle || null,
          usedUrls,
        );
      }
      if (!resolved) {
        resolved = await searchCommonsForPainting(
          p,
          a.data,
          aliases,
          titleVariants,
          usedUrls,
        );
      }
    } else {
      if (!resolved) {
        resolved = await searchCommonsForPainting(
          p,
          a.data,
          aliases,
          titleVariants,
          usedUrls,
        );
      }
      if (!resolved) {
        resolved = await searchEnWikiForPainting(
          p,
          a.data,
          aliases,
          titleVariants,
          wdMatch?.enwikiTitle || null,
          usedUrls,
        );
      }
    }

    resolvedDone += 1;
    if (resolved && !usedUrls.has(resolved.url)) {
      p.url = resolved.url;
      usedUrls.add(resolved.url);
      validSet.add(p);
      stats.brokenResolved += 1;
      if (repairDimensions(p, resolved.imgW, resolved.imgH, wdMatch)) {
        stats.dimsRepaired += 1;
      }
      stats.fixedPaintings.push({
        authorId: a.data.id,
        id: p.id,
        title: p.title,
        url: resolved.url,
        source: resolved.source,
      });
      console.log(`  [${resolvedDone}/${brokenTasks.length}] FIXED (${resolved.source}) [${a.data.id}] ${p.id} -> ${resolved.url.slice(-52)}`);
    } else {
      stats.brokenRemoved += 1;
      stats.removedPaintings.push({
        authorId: a.data.id,
        id: p.id,
        title: p.title,
        oldUrl: p.url,
      });
      console.log(`  [${resolvedDone}/${brokenTasks.length}] REMOVED [${a.data.id}] ${p.id} ("${p.title}")`);
    }
  });

  for (const a of authors) {
    a.data.paintings = a.data.paintings.filter((p) => validSet.has(p));
  }

  const emptyAuthorIds = new Set(
    authors.filter((a) => a.data.paintings.length === 0).map((a) => a.data.id),
  );

  if (!DRY_RUN) {
    for (const a of authors) {
      if (emptyAuthorIds.has(a.data.id)) {
        await unlink(a.filePath);
        stats.authorsRemoved.push(a.data.id);
      } else {
        await writeFile(a.filePath, `${JSON.stringify(a.data, null, 2)}\n`);
      }
    }

    if (emptyAuthorIds.size > 0) {
      for (const cat of index.categories) {
        cat.authors = cat.authors.filter((id) => !emptyAuthorIds.has(id));
      }
      await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`);
    }

    await mkdir(path.join(root, 'scripts', 'data'), { recursive: true });
    await writeFile(
      path.join(root, 'scripts', 'data', 'repair-summary.json'),
      `${JSON.stringify(stats, null, 2)}\n`,
    );
  } else {
    stats.authorsRemoved = [...emptyAuthorIds];
  }

  console.log('\n=== REPAIR SUMMARY ===');
  console.log({
    dryRun: DRY_RUN,
    totalBefore: stats.totalBefore,
    totalAfter: authors.reduce((s, a) => s + a.data.paintings.length, 0),
    dedupRemoved: stats.dedupRemoved,
    thumbsOptimized: stats.thumbsOptimized,
    pathsFixed: stats.pathsFixed,
    brokenResolved: stats.brokenResolved,
    brokenRemoved: stats.brokenRemoved,
    dimsRepaired: stats.dimsRepaired,
    authorsRemoved: stats.authorsRemoved,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
