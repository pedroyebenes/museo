function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeSearch(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function plural(count, singular, pluralText) {
  return `${count} ${count === 1 ? singular : pluralText}`;
}

const ERA_FILTERS = [
  { id: 'all', label: 'Todas', test: () => true },
  { id: '1300-1599', label: 's. XIV–XVI', test: (y) => y < 1600 },
  { id: '1600-1699', label: 's. XVII', test: (y) => y >= 1600 && y < 1700 },
  { id: '1700-1899', label: 's. XVIII–XIX', test: (y) => y >= 1700 && y < 1900 },
  { id: '1900+', label: 's. XX', test: (y) => y >= 1900 },
];

export function createCatalog({
  catalog,
  favorites,
  onGoToCategory,
  onGoToRoom,
  onGoToPainting,
  onStartTour,
  onOpen,
  onClose,
}) {
  const panel = document.getElementById('catalog-panel');
  const searchInput = document.getElementById('catalog-search');
  const favoritesFilterBtn = document.getElementById('catalog-favorites-filter');
  const toursFilterBtn = document.getElementById('catalog-tours-filter');
  const eraBar = document.getElementById('catalog-era-bar');
  const listEl = document.getElementById('catalog-list');
  const detailEl = document.getElementById('catalog-detail');
  const closeBtn = document.getElementById('catalog-close');
  const statusEl = document.getElementById('catalog-status');

  const {
    categories,
    categoriesById,
    authorsById,
    authorsByCategory,
    paintingsByAuthor,
    paintingsById,
    tours = [],
  } = catalog;

  let open = false;
  let view = 'categories';
  let selectedCategoryId = null;
  let selectedAuthorId = null;
  let query = '';
  let favoriteOnly = false;
  let toursOnly = false;
  let activeEra = 'all';
  let handlingFavoriteClick = false;

  const unsubscribeFavorites = favorites?.subscribe(() => {
    updateFavoritesFilterButton();
    if (handlingFavoriteClick) return;
    if (open) syncFavoriteButtonsInDom();
  });

  function authorPaintings(authorId) {
    return paintingsByAuthor[authorId] || [];
  }

  function categoryCoverUrl(categoryId) {
    const authors = authorsByCategory[categoryId] || [];
    for (const a of authors) {
      const p = authorPaintings(a.id)[0];
      if (p?.url) return p.url;
    }
    return '';
  }

  function authorCoverUrl(authorId) {
    return authorPaintings(authorId)[0]?.url || '';
  }

  function matchesEra(painting) {
    if (activeEra === 'all') return true;
    const def = ERA_FILTERS.find((f) => f.id === activeEra);
    if (!def) return true;
    return def.test(Number(painting?.year) || 0);
  }

  function authorMatchesEra(authorId) {
    if (activeEra === 'all') return true;
    return authorPaintings(authorId).some(matchesEra);
  }

  function announce(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function renderEraBar() {
    if (!eraBar) return;
    eraBar.innerHTML = ERA_FILTERS.map((f) => {
      const active = f.id === activeEra;
      return `<button type="button" class="catalog-era-chip${active ? ' active' : ''}" data-era-id="${escapeHtml(f.id)}" aria-pressed="${active ? 'true' : 'false'}">${escapeHtml(f.label)}</button>`;
    }).join('');
    eraBar.querySelectorAll('[data-era-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeEra = btn.dataset.eraId;
        toursOnly = false;
        updateFilterButtons();
        renderEraBar();
        renderCurrentView();
      });
    });
  }

  function updateFilterButtons() {
    updateFavoritesFilterButton();
    if (toursFilterBtn) {
      toursFilterBtn.classList.toggle('active', toursOnly);
      toursFilterBtn.setAttribute('aria-pressed', toursOnly ? 'true' : 'false');
      toursFilterBtn.classList.toggle('hidden', tours.length === 0);
    }
  }

  function syncFavoriteButtonsInDom() {
    panel?.querySelectorAll('[data-favorite-painting-id]').forEach((btn) => {
      const active = favorites?.has(btn.dataset.favoritePaintingId) ?? false;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.setAttribute('aria-label', active ? 'Quitar de favoritos' : 'Añadir a favoritos');
      btn.textContent = active ? '★' : '☆';
    });
  }

  function renderCategories() {
    view = 'categories';
    selectedCategoryId = null;
    selectedAuthorId = null;
    detailEl.classList.add('hidden');
    listEl.classList.remove('hidden');

    if (activeEra !== 'all') {
      const filtered = Object.values(paintingsByAuthor).flat().filter(matchesEra);
      listEl.innerHTML = filtered.length
        ? renderSearchSection(
            `Obras · ${ERA_FILTERS.find((f) => f.id === activeEra)?.label || ''}`,
            filtered.map((p) => renderPaintingRow(authorsById[p.authorId], p, { showAuthor: true })),
          )
        : '<p class="catalog-empty">No hay obras en esta época.</p>';
      bindPaintingRows(listEl);
      bindFavoriteButtons(listEl);
      announce(`${plural(filtered.length, 'obra', 'obras')}`);
      return;
    }

    listEl.innerHTML = categories
      .map((category) => {
        const count = (authorsByCategory[category.id] || []).length;
        const thumb = categoryCoverUrl(category.id);
        return `
          <button type="button" class="catalog-row catalog-row-visual" data-category-id="${escapeHtml(category.id)}">
            ${thumb ? `<img class="catalog-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" />` : ''}
            <span class="catalog-row-body">
              <span class="catalog-row-title">${escapeHtml(category.label)}</span>
              <span class="catalog-row-meta">${escapeHtml(plural(count, 'autor', 'autores'))}</span>
            </span>
          </button>
        `;
      })
      .join('');

    bindCategoryRows(listEl);
    announce(`Catálogo: ${plural(categories.length, 'categoría', 'categorías')}`);
  }

  function renderTours() {
    view = 'tours';
    selectedCategoryId = null;
    selectedAuthorId = null;
    detailEl.classList.add('hidden');
    listEl.classList.remove('hidden');

    if (!tours.length) {
      listEl.innerHTML = '<p class="catalog-empty">No hay visitas guiadas disponibles.</p>';
      return;
    }

    listEl.innerHTML = tours
      .map((tour) => {
        const firstStop = tour.stops?.[0];
        const cover = firstStop ? paintingsById?.[firstStop.paintingId]?.url || '' : '';
        return `
          <button type="button" class="catalog-row catalog-row-visual catalog-tour-row" data-tour-id="${escapeHtml(tour.id)}">
            ${cover ? `<img class="catalog-thumb" src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" />` : ''}
            <span class="catalog-row-body">
              <span class="catalog-row-title">${escapeHtml(tour.title)}</span>
              <span class="catalog-row-meta">${escapeHtml([plural(tour.stops.length, 'parada', 'paradas'), tour.durationLabel].filter(Boolean).join(' · '))}</span>
              ${tour.description ? `<span class="catalog-row-desc">${escapeHtml(tour.description)}</span>` : ''}
            </span>
          </button>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-tour-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.tourId;
        close({ navigated: true });
        onStartTour?.(id);
      });
    });
    announce(`Visitas guiadas: ${plural(tours.length, 'recorrido', 'recorridos')}`);
  }

  function renderCategoryDetail(categoryId) {
    const category = categoriesById[categoryId];
    if (!category) return;

    view = 'category-detail';
    selectedCategoryId = categoryId;
    selectedAuthorId = null;
    listEl.classList.add('hidden');
    detailEl.classList.remove('hidden');

    const authors = (authorsByCategory[categoryId] || []).filter((a) => authorMatchesEra(a.id));
    const description = category.description
      ? `<p class="catalog-detail-description">${escapeHtml(category.description)}</p>`
      : '';
    const authorsHtml = authors
      .map((author) => renderAuthorRow(author, { showCategory: false }))
      .join('');

    detailEl.innerHTML = `
      <button type="button" class="catalog-back" id="catalog-back">← Categorías</button>
      <header class="catalog-detail-header">
        <h2>${escapeHtml(category.label)}</h2>
        ${description}
      </header>
      <button type="button" class="catalog-go-room" id="catalog-go-category">Entrar en la sala</button>
      <h3 class="catalog-paintings-heading">Autores</h3>
      <div class="catalog-section">${authorsHtml || '<p class="catalog-empty">Sin autores en este filtro.</p>'}</div>
    `;

    detailEl.querySelector('#catalog-back').addEventListener('click', () => {
      clearQuery();
      renderCategories();
    });
    detailEl.querySelector('#catalog-go-category').addEventListener('click', () => {
      goToCategory(categoryId);
    });
    bindAuthorRows(detailEl);
    bindFavoriteButtons(detailEl);
    announce(`${category.label}: ${plural(authors.length, 'autor', 'autores')}`);
  }

  function renderAuthorDetail(authorId) {
    const author = authorsById[authorId];
    if (!author) return;

    const category = categoriesById[author.category];
    view = 'author-detail';
    selectedCategoryId = author.category;
    selectedAuthorId = authorId;
    listEl.classList.add('hidden');
    detailEl.classList.remove('hidden');

    const paintings = authorPaintings(authorId).filter(matchesEra);
    const originLine = author.origin
      ? `<p class="catalog-detail-origin">${escapeHtml(author.origin)}</p>`
      : '';
    const bio = author.bio
      ? `<p class="catalog-detail-bio">${escapeHtml(author.bio)}</p>`
      : '';
    const paintingsHtml = paintings
      .map((painting) => renderPaintingRow(author, painting))
      .join('');

    const relatedAuthors = (authorsByCategory[author.category] || [])
      .filter((a) => a.id !== authorId)
      .slice(0, 4);
    const relatedHtml = relatedAuthors.length
      ? `
        <h3 class="catalog-paintings-heading">Autores relacionados</h3>
        <div class="catalog-related-authors">
          ${relatedAuthors
            .map((rel) => {
              const cover = authorCoverUrl(rel.id);
              return `
                <button type="button" class="catalog-related-chip" data-author-id="${escapeHtml(rel.id)}">
                  ${cover ? `<img src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" />` : ''}
                  <span>${escapeHtml(rel.name)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      `
      : '';

    detailEl.innerHTML = `
      <button type="button" class="catalog-back" id="catalog-back">← ${escapeHtml(category?.label || 'Categoría')}</button>
      <header class="catalog-detail-header">
        <h2>${escapeHtml(author.name)}</h2>
        ${author.years ? `<p class="catalog-detail-years">${escapeHtml(author.years)}</p>` : ''}
        ${originLine}
        ${bio}
      </header>
      <button type="button" class="catalog-go-room" id="catalog-go-room">Entrar en la sala</button>
      <h3 class="catalog-paintings-heading">Cuadros</h3>
      <div class="catalog-paintings">${paintingsHtml || '<p class="catalog-empty">Sin obras en esta época.</p>'}</div>
      ${relatedHtml}
    `;

    detailEl.querySelector('#catalog-back').addEventListener('click', () => {
      clearQuery();
      renderCategoryDetail(author.category);
    });
    detailEl.querySelector('#catalog-go-room').addEventListener('click', () => {
      goToRoom(authorId);
    });
    bindAuthorRows(detailEl);
    bindPaintingRows(detailEl);
    bindFavoriteButtons(detailEl);
    announce(`Sala de ${author.name}: ${plural(paintings.length, 'obra', 'obras')}`);
  }

  function renderSearchResults() {
    view = 'search';
    selectedCategoryId = null;
    selectedAuthorId = null;
    detailEl.classList.add('hidden');
    listEl.classList.remove('hidden');

    const matchedCategories =
      favoriteOnly || activeEra !== 'all' ? [] : categories.filter(matchesCategory);
    const matchedAuthors = favoriteOnly
      ? []
      : Object.values(authorsById).filter((a) => authorMatchesEra(a.id) && matchesAuthor(a));
    const matchedPaintings = Object.values(paintingsByAuthor)
      .flat()
      .filter((painting) => !favoriteOnly || favorites?.has(painting.id))
      .filter(matchesEra)
      .filter(matchesPainting);

    const sections = [
      renderSearchSection('Categorías', matchedCategories.map(renderCategorySearchRow)),
      renderSearchSection('Autores', matchedAuthors.map((author) => renderAuthorRow(author))),
      renderSearchSection(
        'Cuadros',
        matchedPaintings.map((painting) =>
          renderPaintingRow(authorsById[painting.authorId], painting, { showAuthor: true }),
        ),
      ),
    ].filter(Boolean);

    listEl.innerHTML =
      sections.join('') || '<p class="catalog-empty">No hay resultados para la búsqueda.</p>';

    bindCategoryRows(listEl);
    bindAuthorRows(listEl);
    bindPaintingRows(listEl);
    bindFavoriteButtons(listEl);

    const totalMatches =
      matchedCategories.length + matchedAuthors.length + matchedPaintings.length;
    announce(`Resultados de búsqueda: ${totalMatches}`);
  }

  function renderFavorites() {
    view = 'favorites';
    selectedCategoryId = null;
    selectedAuthorId = null;
    detailEl.classList.add('hidden');
    listEl.classList.remove('hidden');

    const favoritePaintings = Object.values(paintingsByAuthor)
      .flat()
      .filter((painting) => favorites?.has(painting.id))
      .filter(matchesEra)
      .filter((painting) => !query || matchesPainting(painting));

    listEl.innerHTML = favoritePaintings.length
      ? renderSearchSection(
          'Cuadros favoritos',
          favoritePaintings.map((painting) =>
            renderPaintingRow(authorsById[painting.authorId], painting, { showAuthor: true }),
          ),
        )
      : '<p class="catalog-empty">No hay cuadros favoritos.</p>';

    bindPaintingRows(listEl);
    bindFavoriteButtons(listEl);
    announce(`${plural(favoritePaintings.length, 'cuadro favorito', 'cuadros favoritos')}`);
  }

  function renderSearchSection(title, rows) {
    if (!rows.length) return '';
    return `
      <h3 class="catalog-section-heading">${escapeHtml(title)}</h3>
      <div class="catalog-section">${rows.join('')}</div>
    `;
  }

  function renderCategorySearchRow(category) {
    const count = (authorsByCategory[category.id] || []).length;
    const meta = [plural(count, 'autor', 'autores'), category.description]
      .filter(Boolean)
      .join(' · ');
    const thumb = categoryCoverUrl(category.id);
    return `
      <button type="button" class="catalog-row catalog-row-visual" data-category-id="${escapeHtml(category.id)}">
        ${thumb ? `<img class="catalog-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" />` : ''}
        <span class="catalog-row-body">
          <span class="catalog-row-title">${escapeHtml(category.label)}</span>
          <span class="catalog-row-meta">${escapeHtml(meta)}</span>
        </span>
      </button>
    `;
  }

  function renderAuthorRow(author, { showCategory = true } = {}) {
    const paintings = authorPaintings(author.id);
    const category = categoriesById[author.category];
    const meta = [
      showCategory ? category?.label : '',
      author.years,
      plural(paintings.length, 'obra', 'obras'),
    ]
      .filter(Boolean)
      .join(' · ');
    const thumb = authorCoverUrl(author.id);
    return `
      <button type="button" class="catalog-row catalog-row-visual" data-author-id="${escapeHtml(author.id)}">
        ${thumb ? `<img class="catalog-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" />` : ''}
        <span class="catalog-row-body">
          <span class="catalog-row-title">${escapeHtml(author.name)}</span>
          <span class="catalog-row-meta">${escapeHtml(meta)}</span>
        </span>
      </button>
    `;
  }

  function renderPaintingRow(author, painting, { showAuthor = false } = {}) {
    const meta = showAuthor
      ? `${author?.name || painting.author} · ${painting.year}`
      : String(painting.year);
    const favorite = favorites?.has(painting.id) ?? false;
    return `
      <div class="catalog-painting-entry">
        <button type="button" class="catalog-painting-row" data-author-id="${escapeHtml(painting.authorId)}" data-painting-id="${escapeHtml(painting.id)}">
          <img class="catalog-thumb catalog-thumb-sm" src="${escapeHtml(painting.url)}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" />
          <span class="catalog-painting-body">
            <span class="catalog-painting-title">${escapeHtml(painting.title)}</span>
            <span class="catalog-painting-year">${escapeHtml(meta)}</span>
          </span>
        </button>
        <button type="button" class="catalog-favorite-btn${favorite ? ' active' : ''}" data-favorite-painting-id="${escapeHtml(painting.id)}" aria-pressed="${favorite ? 'true' : 'false'}" aria-label="${favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}">
          ${favorite ? '★' : '☆'}
        </button>
      </div>
    `;
  }

  function matchesCategory(category) {
    return searchable([category.id, category.label, category.description]).includes(query);
  }

  function matchesAuthor(author) {
    const category = categoriesById[author.category];
    return searchable([
      author.name,
      author.fullName,
      author.origin,
      author.years,
      author.bio,
      category?.label,
    ]).includes(query);
  }

  function matchesPainting(painting) {
    const author = authorsById[painting.authorId];
    const category = categoriesById[painting.categoryId];
    return searchable([
      painting.title,
      painting.year,
      painting.description,
      painting.collection,
      painting.medium,
      author?.name,
      category?.label,
    ]).includes(query);
  }

  function searchable(parts) {
    return normalizeSearch(parts.filter(Boolean).join(' '));
  }

  function bindCategoryRows(root) {
    root.querySelectorAll('[data-category-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        clearQuery();
        renderCategoryDetail(btn.dataset.categoryId);
      });
    });
  }

  function bindAuthorRows(root) {
    root.querySelectorAll('[data-author-id]:not([data-painting-id])').forEach((btn) => {
      btn.addEventListener('click', () => {
        clearQuery();
        renderAuthorDetail(btn.dataset.authorId);
      });
    });
  }

  function bindPaintingRows(root) {
    root.querySelectorAll('[data-painting-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        goToPainting(btn.dataset.authorId, btn.dataset.paintingId);
      });
    });
  }

  function bindFavoriteButtons(root) {
    root.querySelectorAll('[data-favorite-painting-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const paintingId = btn.dataset.favoritePaintingId;
        handlingFavoriteClick = true;
        let active = false;
        try {
          active = favorites?.toggle(paintingId) ?? false;
        } finally {
          handlingFavoriteClick = false;
        }

        if (favoriteOnly && !active) {
          const entry = btn.closest('.catalog-painting-entry');
          const allFavBtns = [...root.querySelectorAll('[data-favorite-painting-id]')];
          const curIdx = allFavBtns.indexOf(btn);
          const nextFocus = allFavBtns[curIdx + 1] || allFavBtns[curIdx - 1] || favoritesFilterBtn;
          entry?.remove();
          updateFavoritesFilterButton();
          if (root.querySelectorAll('.catalog-painting-entry').length === 0) {
            listEl.innerHTML = '<p class="catalog-empty">No hay cuadros favoritos.</p>';
          }
          nextFocus?.focus?.();
          announce('Quitado de favoritos');
          return;
        }

        // Update in place to preserve keyboard focus and avoid double DOM rebuilds
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.setAttribute('aria-label', active ? 'Quitar de favoritos' : 'Añadir a favoritos');
        btn.textContent = active ? '★' : '☆';
        updateFavoritesFilterButton();
        announce(active ? 'Añadido a favoritos' : 'Quitado de favoritos');
      });
    });
  }

  function renderCurrentView() {
    updateFilterButtons();
    if (toursOnly) {
      renderTours();
      return;
    }
    if (favoriteOnly) {
      renderFavorites();
      return;
    }
    if (query) {
      renderSearchResults();
    } else if (view === 'category-detail' && selectedCategoryId) {
      renderCategoryDetail(selectedCategoryId);
    } else if (view === 'author-detail' && selectedAuthorId) {
      renderAuthorDetail(selectedAuthorId);
    } else {
      renderCategories();
    }
  }

  function updateFavoritesFilterButton() {
    if (!favoritesFilterBtn) return;
    favoritesFilterBtn.classList.toggle('active', favoriteOnly);
    favoritesFilterBtn.setAttribute('aria-pressed', favoriteOnly ? 'true' : 'false');
    const count = [...(favorites?.all() || [])].filter((id) =>
      paintingsById ? Boolean(paintingsById[id]) : !String(id).startsWith('door:'),
    ).length;
    const labelEl = favoritesFilterBtn.querySelector('.catalog-favorites-label');
    if (labelEl) labelEl.textContent = count ? `Favoritos (${count})` : 'Favoritos';
  }

  function clearQuery() {
    query = '';
    searchInput.value = '';
  }

  function goToCategory(categoryId) {
    if (!categoriesById[categoryId]) return;
    close({ navigated: true });
    onGoToCategory(categoryId);
  }

  function goToRoom(authorId) {
    if (!authorsById[authorId]) return;
    close({ navigated: true });
    onGoToRoom(authorId);
  }

  function goToPainting(authorId, paintingId) {
    if (!authorsById[authorId]) return;
    close({ navigated: true });
    onGoToPainting(authorId, paintingId);
  }

  function openCatalog() {
    if (open) return;
    open = true;
    clearQuery();
    favoriteOnly = false;
    toursOnly = false;
    activeEra = 'all';
    updateFilterButtons();
    renderEraBar();
    panel.classList.remove('hidden');
    document.body.classList.add('catalog-open');
    onOpen?.();
    renderCategories();
    if (!document.body.classList.contains('is-touch')) {
      searchInput.focus();
    }
  }

  function close({ navigated = false, viaEscape = false } = {}) {
    if (!open) return;
    open = false;
    searchInput.blur();
    panel.classList.add('hidden');
    document.body.classList.remove('catalog-open');
    view = 'categories';
    selectedCategoryId = null;
    selectedAuthorId = null;
    onClose?.({ navigated, viaEscape });
  }

  function toggle() {
    if (open) close();
    else openCatalog();
  }

  function isOpen() {
    return open;
  }

  searchInput.addEventListener('input', () => {
    query = normalizeSearch(searchInput.value.trim());
    toursOnly = false;
    renderCurrentView();
  });

  favoritesFilterBtn?.addEventListener('click', () => {
    favoriteOnly = !favoriteOnly;
    if (favoriteOnly) toursOnly = false;
    renderCurrentView();
  });

  toursFilterBtn?.addEventListener('click', () => {
    toursOnly = !toursOnly;
    if (toursOnly) {
      favoriteOnly = false;
      activeEra = 'all';
      renderEraBar();
    }
    renderCurrentView();
  });

  closeBtn.addEventListener('click', () => close());

  panel.addEventListener('click', (e) => {
    if (e.target === panel) close();
  });

  return { open: openCatalog, close, toggle, isOpen, dispose: unsubscribeFavorites };
}
