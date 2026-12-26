const CATEGORY_PARAM = 'categoria';
const AUTHOR_PARAM = 'sala';
const PAINTING_PARAM = 'cuadro';

export function resolveRoomRoute(catalog, locationLike = window.location) {
  const params = collectRouteParams(locationLike);
  const paintingId =
    params.get(PAINTING_PARAM) || params.get('obra') || params.get('painting');
  const authorId =
    params.get(AUTHOR_PARAM) || params.get('room') || params.get('author');
  const categoryId = params.get(CATEGORY_PARAM) || params.get('category');

  if (paintingId && catalog.paintingsById?.[paintingId]) {
    return {
      kind: 'author',
      authorId: catalog.paintingsById[paintingId].authorId,
      paintingId,
    };
  }

  if (authorId && catalog.authorsById[authorId]) {
    return { kind: 'author', authorId };
  }

  if (categoryId && catalog.categoriesById[categoryId]) {
    return { kind: 'category', categoryId };
  }

  return { kind: 'hub' };
}

export function routeFromRoomInfo(info) {
  if (info.kind === 'author' && info.author?.id) {
    return {
      kind: 'author',
      authorId: info.author.id,
      paintingId: info.paintingId || null,
    };
  }

  if (info.kind === 'category' && info.category?.id) {
    return { kind: 'category', categoryId: info.category.id };
  }

  return { kind: 'hub' };
}

export function buildRoomUrl(route, locationLike = window.location) {
  const url = new URL(locationLike.href);
  const prevParams = new URLSearchParams(locationLike.search);
  const calidad = prevParams.get('calidad');
  const quality = prevParams.get('quality');
  url.search = '';
  url.hash = '';

  if (calidad) {
    url.searchParams.set('calidad', calidad);
  } else if (quality) {
    url.searchParams.set('quality', quality);
  }

  if (route.kind === 'author') {
    url.searchParams.set(AUTHOR_PARAM, route.authorId);
    if (route.paintingId) {
      url.searchParams.set(PAINTING_PARAM, route.paintingId);
    }
  } else if (route.kind === 'category') {
    url.searchParams.set(CATEGORY_PARAM, route.categoryId);
  }

  return `${url.pathname}${url.search}${url.hash}`;
}

function collectRouteParams(locationLike) {
  const params = new URLSearchParams(locationLike.search);
  const hashParams = parseHashParams(locationLike.hash);

  for (const [key, value] of hashParams) {
    if (!params.has(key)) params.set(key, value);
  }

  return params;
}

function parseHashParams(hash) {
  const cleanHash = String(hash || '').replace(/^#\/?/, '').replace(/^\?/, '');
  if (!cleanHash.includes('=')) return new URLSearchParams();
  return new URLSearchParams(cleanHash);
}
