/**
 * Guided thematic tours controller and bottom HUD bar.
 */
export function createTourController({ catalogData, onGoToStop, onInspectPainting }) {
  const bar = document.getElementById('tour-bar');
  const titleEl = document.getElementById('tour-title');
  const progressEl = document.getElementById('tour-progress');
  const noteEl = document.getElementById('tour-note');
  const prevBtn = document.getElementById('tour-prev');
  const nextBtn = document.getElementById('tour-next');
  const inspectBtn = document.getElementById('tour-inspect');
  const exitBtn = document.getElementById('tour-exit');

  let activeTour = null;
  let stopIndex = 0;

  function resolveStop(tour, index) {
    const stop = tour?.stops?.[index];
    if (!stop) return null;
    const painting = catalogData.paintingsById[stop.paintingId];
    if (!painting) return null;
    return { stop, painting };
  }

  function render() {
    if (!bar) return;
    if (!activeTour) {
      bar.classList.add('hidden');
      document.body.classList.remove('tour-active');
      return;
    }
    const resolved = resolveStop(activeTour, stopIndex);
    if (!resolved) {
      stop();
      return;
    }
    if (titleEl) titleEl.textContent = activeTour.title;
    if (progressEl) {
      progressEl.textContent = `${stopIndex + 1} / ${activeTour.stops.length}`;
    }
    if (noteEl) {
      noteEl.textContent =
        resolved.stop.note || `${resolved.painting.title} — ${resolved.painting.author}`;
    }
    if (prevBtn) prevBtn.disabled = stopIndex <= 0;
    if (nextBtn) {
      nextBtn.textContent =
        stopIndex >= activeTour.stops.length - 1 ? 'Finalizar' : 'Siguiente ›';
    }
    bar.classList.remove('hidden');
    document.body.classList.add('tour-active');
  }

  async function goToIndex(nextIdx) {
    if (!activeTour) return;
    if (nextIdx >= activeTour.stops.length) {
      stop();
      return;
    }
    stopIndex = Math.max(0, Math.min(activeTour.stops.length - 1, nextIdx));
    const resolved = resolveStop(activeTour, stopIndex);
    if (!resolved) {
      stop();
      return;
    }
    render();
    await onGoToStop?.(resolved.painting, resolved.stop, activeTour, stopIndex);
  }

  async function start(tourId) {
    const tour = catalogData.toursById?.[tourId];
    if (!tour || !tour.stops?.length) return false;
    activeTour = tour;
    stopIndex = 0;
    await goToIndex(0);
    return true;
  }

  function stop() {
    activeTour = null;
    stopIndex = 0;
    render();
  }

  function isActive() {
    return Boolean(activeTour);
  }

  function getCurrentPainting() {
    return activeTour ? resolveStop(activeTour, stopIndex)?.painting ?? null : null;
  }

  function stopEv(btn, handler) {
    btn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      handler?.();
    });
  }

  stopEv(prevBtn, () => goToIndex(stopIndex - 1));
  stopEv(nextBtn, () => goToIndex(stopIndex + 1));
  stopEv(inspectBtn, () => {
    const painting = getCurrentPainting();
    if (painting) onInspectPainting?.(painting);
  });
  stopEv(exitBtn, () => stop());

  return {
    start,
    stop,
    next: () => goToIndex(stopIndex + 1),
    prev: () => goToIndex(stopIndex - 1),
    isActive,
    getCurrentPainting,
  };
}
