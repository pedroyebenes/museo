const CATALOG_BASE_URL = `${import.meta.env?.BASE_URL ?? '/'}catalog`;
const DEFAULT_INDEX_URL = `${CATALOG_BASE_URL}/index.json`;

function getBundleUrlFromMeta() {
  if (typeof document === 'undefined') return null;
  const content = document
    .querySelector('meta[name="catalog-bundle"]')
    ?.getAttribute('content');
  return content && content.trim() ? content.trim() : null;
}

export async function loadCatalogData(indexUrl = DEFAULT_INDEX_URL) {
  let index = null;
  let bundledAuthors = null;
  let bundledTours = null;

  if (indexUrl === DEFAULT_INDEX_URL) {
    const bundleUrl = getBundleUrlFromMeta() || `${CATALOG_BASE_URL}/bundle.json`;
    try {
      const bundle = await fetchJson(bundleUrl);
      if (bundle?.index?.categories && bundle?.authors) {
        index = bundle.index;
        bundledAuthors = bundle.authors;
        if (Array.isArray(bundle.tours)) bundledTours = bundle.tours;
      }
    } catch {
      // Fallback to individual index.json + authors/*.json requests below.
    }
  }

  if (!index) {
    index = await fetchJson(indexUrl);
  }
  const categories = normalizeCategories(index.categories);
  const categoryIds = new Set(categories.map((category) => category.id));
  const orderedAuthorIds = categories.flatMap((category) => category.authorIds);

  const rawAuthors =
    bundledAuthors && orderedAuthorIds.every((authorId) => bundledAuthors[authorId])
      ? orderedAuthorIds.map((authorId) => bundledAuthors[authorId])
      : await Promise.all(
          orderedAuthorIds.map((authorId) =>
            fetchJson(`${CATALOG_BASE_URL}/authors/${authorId}.json`),
          ),
        );
  const authors = [];

  const categoriesById = Object.fromEntries(
    categories.map((category) => [category.id, category]),
  );
  const authorsById = {};
  const authorsByCategory = Object.fromEntries(
    categories.map((category) => [category.id, []]),
  );
  const paintingsByAuthor = {};
  const paintingsById = {};

  rawAuthors.forEach((rawAuthor, idx) => {
    const expectedId = orderedAuthorIds[idx];
    if (rawAuthor.id !== expectedId) {
      throw new Error(
        `El autor ${expectedId} declara id "${rawAuthor.id}" en su JSON.`,
      );
    }
    if (!categoryIds.has(rawAuthor.category)) {
      throw new Error(
        `El autor ${rawAuthor.id} usa una categoría desconocida: ${rawAuthor.category}.`,
      );
    }

    const paintings = normalizePaintings(rawAuthor);
    const author = {
      ...rawAuthor,
      categoryId: rawAuthor.category,
      paintings,
    };
    authors.push(author);
    authorsById[author.id] = author;
    authorsByCategory[author.category].push(author);
    paintingsByAuthor[author.id] = paintings;

    for (const painting of paintings) {
      paintingsById[painting.id] = painting;
    }
  });

  let tours = bundledTours;
  if (!tours && indexUrl === DEFAULT_INDEX_URL) {
    try {
      const rawTours = await fetchJson(`${CATALOG_BASE_URL}/tours.json`);
      tours = Array.isArray(rawTours?.tours) ? rawTours.tours : Array.isArray(rawTours) ? rawTours : [];
    } catch {
      tours = [];
    }
  }
  const normalizedTours = Array.isArray(tours)
    ? tours.filter((t) => t && t.id && t.title && Array.isArray(t.stops))
    : [];
  const toursById = Object.fromEntries(normalizedTours.map((t) => [t.id, t]));

  return {
    categories,
    categoriesById,
    authors,
    authorsById,
    authorsByCategory,
    paintingsByAuthor,
    paintingsById,
    tours: normalizedTours,
    toursById,
  };
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No pude cargar ${url}: ${res.status}`);
  return await res.json();
}

function normalizeCategories(rawCategories) {
  if (!Array.isArray(rawCategories)) {
    throw new Error('catalog/index.json debe contener un array "categories".');
  }

  const seenCategories = new Set();
  const seenAuthors = new Set();
  return rawCategories.map((category) => {
    if (!category.id || !category.label) {
      throw new Error('Cada categoría necesita "id" y "label".');
    }
    if (seenCategories.has(category.id)) {
      throw new Error(`Categoría duplicada: ${category.id}`);
    }
    seenCategories.add(category.id);

    const authorIds = Array.isArray(category.authors) ? category.authors : [];
    for (const authorId of authorIds) {
      if (seenAuthors.has(authorId)) {
        throw new Error(`Autor duplicado en catalog/index.json: ${authorId}`);
      }
      seenAuthors.add(authorId);
    }

    return {
      id: category.id,
      label: category.label,
      description: category.description || '',
      authorIds,
    };
  });
}

function normalizePaintings(author) {
  if (!Array.isArray(author.paintings)) {
    throw new Error(`El autor ${author.id} debe tener un array "paintings".`);
  }

  return author.paintings.map((painting) => ({
    ...painting,
    author: author.name,
    authorId: author.id,
    categoryId: author.category,
  }));
}
