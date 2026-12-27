import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalogDir = path.join(root, 'public', 'catalog');
const authorsDir = path.join(catalogDir, 'authors');
const toursPath = path.join(catalogDir, 'tours.json');

const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WIKIMEDIA_HOST = 'https://upload.wikimedia.org/';
const R2_MEDIA_HOST = 'https://museo-media.py-labs.cc/';
const ALLOWED_IMAGE_HOSTS = [WIKIMEDIA_HOST, R2_MEDIA_HOST];
const isAllowedImageUrl = (u) => isNonEmptyString(u) && ALLOWED_IMAGE_HOSTS.some((h) => u.startsWith(h));

const errors = [];
const warnings = [];
const categoryIds = new Set();
const indexedAuthors = new Set();
const paintingIds = new Set();
let enWikiCount = 0;
let r2Count = 0;
let placeholder8065Count = 0;

const index = await readJson(path.join(catalogDir, 'index.json'));
const categories = Array.isArray(index.categories) ? index.categories : null;

if (!categories) {
  fail('public/catalog/index.json debe contener un array "categories".');
} else {
  for (const category of categories) {
    validateCategory(category);
  }
}

if (categories) {
  for (const category of categories) {
    if (!Array.isArray(category.authors)) continue;
    for (const authorId of category.authors) {
      await validateAuthorFile(authorId, category.id);
    }
  }
}

await validateNoOrphanAuthorFiles();

let tourCount = 0;
if (existsSync(toursPath)) {
  tourCount = await validateTours();
}

if (placeholder8065Count > 3) {
  warn(
    `Hay ${placeholder8065Count} obras con dimensiones exactas 80×65 o 65×80 cm; revisa que no sean placeholders.`,
  );
}

for (const w of warnings) console.warn(`WARN: ${w}`);

if (errors.length > 0) {
  for (const error of errors) console.error(`ERROR: ${error}`);
  process.exit(1);
}

console.log(
  `catalog OK: ${categoryIds.size} categorías, ${indexedAuthors.size} autores, ${paintingIds.size} obras, ${tourCount} visitas guiadas (${r2Count} en R2, ${enWikiCount} imágenes de en.wikipedia.org)`,
);

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    fail(`${relative(file)} no es JSON válido o no existe: ${err.message}`);
    return {};
  }
}

function parseAuthorLifespan(yearsStr) {
  const s = String(yearsStr || '');
  const activeMatch = s.match(/activo\s+(\d{4})(?:\D+(\d{4}))?/i);
  if (activeMatch) {
    return {
      isActive: true,
      birth: Number(activeMatch[1]) - 15,
      death: activeMatch[2] ? Number(activeMatch[2]) : Number(activeMatch[1]),
    };
  }
  const m = s.match(/(\d{4})\D+(\d{4})/);
  if (!m) return null;
  return { isActive: false, birth: Number(m[1]), death: Number(m[2]) };
}

function validateCategory(category) {
  if (!isNonEmptyString(category.id)) {
    fail('Cada categoría necesita un "id" no vacío.');
    return;
  }
  if (!KEBAB_RE.test(category.id)) {
    fail(`Categoría con id no kebab-case: ${category.id}`);
  }
  if (!isNonEmptyString(category.label)) {
    fail(`La categoría ${category.id} necesita un "label" no vacío.`);
  }
  if (categoryIds.has(category.id)) {
    fail(`Categoría duplicada en index.json: ${category.id}`);
  }
  categoryIds.add(category.id);
  if (!Array.isArray(category.authors)) {
    fail(`La categoría ${category.id} debe tener un array "authors".`);
    return;
  }
  for (const authorId of category.authors) {
    if (!isNonEmptyString(authorId)) {
      fail(`La categoría ${category.id} contiene un id de autor inválido.`);
      continue;
    }
    if (!KEBAB_RE.test(authorId)) {
      fail(`Autor con slug no kebab-case en index.json: ${authorId}`);
    }
    if (indexedAuthors.has(authorId)) {
      fail(`Autor duplicado en index.json: ${authorId}`);
    }
    indexedAuthors.add(authorId);
  }
}

async function validateAuthorFile(authorId, categoryId) {
  const file = path.join(authorsDir, `${authorId}.json`);
  const author = await readJson(file);

  if (author.id !== authorId) {
    fail(`${relative(file)} declara id "${author.id}" pero se esperaba "${authorId}".`);
  }
  if (!isNonEmptyString(author.name)) {
    fail(`${relative(file)} necesita "name".`);
  }
  if (!isNonEmptyString(author.fullName)) {
    fail(`${relative(file)} necesita "fullName".`);
  }
  if (!isNonEmptyString(author.years)) {
    fail(`${relative(file)} necesita "years".`);
  }
  if (!isNonEmptyString(author.origin)) {
    fail(`${relative(file)} necesita "origin".`);
  }
  if (!isNonEmptyString(author.bio)) {
    fail(`${relative(file)} necesita "bio".`);
  }
  if (!categoryIds.has(author.category)) {
    fail(`${relative(file)} usa una categoría desconocida: ${author.category}.`);
  }
  if (author.category !== categoryId) {
    fail(
      `${relative(file)} pertenece a "${author.category}" pero está listado en "${categoryId}".`,
    );
  }
  if (!Array.isArray(author.paintings) || author.paintings.length === 0) {
    fail(`${relative(file)} necesita un array "paintings" con al menos una obra.`);
    return;
  }

  const lifespan = parseAuthorLifespan(author.years);
  const dimCounts = new Map();

  for (const painting of author.paintings) {
    validatePainting(painting, file, lifespan, dimCounts);
  }

  for (const [dimKey, count] of dimCounts) {
    if (count >= 4) {
      warn(
        `${relative(file)} tiene ${count} obras con dimensiones idénticas (${dimKey} cm); revisa posibles placeholders.`,
      );
    }
  }
}

function validatePainting(painting, file, lifespan, dimCounts) {
  const label = `${relative(file)}:${painting.id || '(sin id)'}`;
  if (!isNonEmptyString(painting.id)) {
    fail(`${label} necesita "id".`);
  } else if (!KEBAB_RE.test(painting.id)) {
    fail(`${label} tiene un "id" que no es kebab-case ASCII.`);
  } else if (paintingIds.has(painting.id)) {
    fail(`Obra duplicada: ${painting.id}`);
  } else {
    paintingIds.add(painting.id);
  }
  if ('author' in painting) {
    fail(`${label} no debe declarar "author"; lo inyecta el cargador desde el archivo del autor.`);
  }
  if (!isAllowedImageUrl(painting.url)) {
    fail(`${label} necesita una "url" HTTPS en ${WIKIMEDIA_HOST} o ${R2_MEDIA_HOST}.`);
  } else if (painting.url.startsWith(R2_MEDIA_HOST)) {
    r2Count += 1;
  } else if (painting.url.includes('/wikipedia/en/')) {
    enWikiCount += 1;
  }
  if (painting.inspectUrl !== undefined) {
    if (!isAllowedImageUrl(painting.inspectUrl)) {
      fail(`${label} declara un "inspectUrl" inválido (debe ser ${WIKIMEDIA_HOST} o ${R2_MEDIA_HOST}).`);
    }
  }
  if (!isNonEmptyString(painting.title)) {
    fail(`${label} necesita "title".`);
  }
  if (!Number.isFinite(painting.year)) {
    fail(`${label} necesita "year" numérico.`);
  } else if (lifespan) {
    if (painting.year > lifespan.death + 2) {
      fail(`${label} tiene year=${painting.year}, posterior a la muerte/actividad del autor (${lifespan.death}).`);
    }
    if (!lifespan.isActive && painting.year < lifespan.birth + 8) {
      fail(`${label} tiene year=${painting.year}, demasiado temprano para el nacimiento del autor (${lifespan.birth}).`);
    }
  }
  if (!isNonEmptyString(painting.description)) {
    fail(`${label} necesita "description".`);
  }
  if (
    !painting.dimensions ||
    !Number.isFinite(painting.dimensions.width) ||
    !Number.isFinite(painting.dimensions.height) ||
    painting.dimensions.width <= 0 ||
    painting.dimensions.height <= 0
  ) {
    fail(`${label} necesita dimensions.width y dimensions.height en centímetros.`);
  } else {
    const { width: w, height: h } = painting.dimensions;
    const key = `${w}x${h}`;
    dimCounts.set(key, (dimCounts.get(key) || 0) + 1);
    if ((w === 80 && h === 65) || (w === 65 && h === 80)) {
      placeholder8065Count += 1;
    }
  }
}

async function validateTours() {
  const data = await readJson(toursPath);
  const tours = Array.isArray(data.tours) ? data.tours : null;
  if (!tours) {
    fail('public/catalog/tours.json debe contener un array "tours".');
    return 0;
  }
  const seenTourIds = new Set();
  for (const tour of tours) {
    if (!isNonEmptyString(tour.id) || !KEBAB_RE.test(tour.id)) {
      fail(`Tour con id inválido en tours.json: ${tour.id}`);
      continue;
    }
    if (seenTourIds.has(tour.id)) {
      fail(`Tour duplicado en tours.json: ${tour.id}`);
    }
    seenTourIds.add(tour.id);
    if (!isNonEmptyString(tour.title)) fail(`El tour ${tour.id} necesita "title".`);
    if (!isNonEmptyString(tour.description)) fail(`El tour ${tour.id} necesita "description".`);
    if (!Array.isArray(tour.stops) || tour.stops.length === 0) {
      fail(`El tour ${tour.id} necesita al menos una parada.`);
      continue;
    }
    for (const stop of tour.stops) {
      if (!isNonEmptyString(stop.paintingId) || !paintingIds.has(stop.paintingId)) {
        fail(`El tour ${tour.id} referencia una obra inexistente: ${stop.paintingId}`);
      }
    }
  }
  return seenTourIds.size;
}

async function validateNoOrphanAuthorFiles() {
  let files = [];
  try {
    files = await readdir(authorsDir);
  } catch (err) {
    fail(`No se puede leer ${relative(authorsDir)}: ${err.message}`);
    return;
  }

  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const authorId = file.replace(/\.json$/, '');
    if (!indexedAuthors.has(authorId)) {
      fail(`Archivo de autor no referenciado en index.json: ${file}`);
    }
  }
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function relative(file) {
  return path.relative(root, file);
}

function fail(message) {
  errors.push(message);
}

function warn(message) {
  warnings.push(message);
}
