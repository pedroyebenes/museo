/**
 * Unified modal manager: centralizes active modal tracking, aria-modal focus trapping,
 * Escape dismissal, focus restoration, and pointer-lock/control suspension hooks.
 */
export function createModalManager({ onBeforeOpen, onAfterClose } = {}) {
  const registry = new Map();
  let activeId = null;
  let lastFocused = null;
  let attachedEl = null;

  function trapFocus(e) {
    if (e.key !== 'Tab' || !attachedEl) return;
    const focusables = [
      ...attachedEl.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((el) => !el.disabled && el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function detachTrap() {
    if (attachedEl) {
      attachedEl.removeEventListener('keydown', trapFocus);
      attachedEl = null;
    }
  }

  function attachTrap(el) {
    detachTrap();
    if (!el) return;
    attachedEl = el;
    attachedEl.addEventListener('keydown', trapFocus);
  }

  function register(id, { element, isOpen, close }) {
    registry.set(id, { element, isOpen, close });
  }

  function open(id) {
    if (activeId === id) return;
    const entry = registry.get(id);
    if (!entry) return;
    if (!activeId) {
      lastFocused =
        document.activeElement && document.activeElement !== document.body
          ? document.activeElement
          : null;
      onBeforeOpen?.(id);
    }
    activeId = id;
    attachTrap(entry.element);
  }

  function close(id, details = {}) {
    if (activeId !== id) return;
    detachTrap();
    activeId = null;
    const prevFocus = lastFocused;
    lastFocused = null;
    if (!details.skipRestoreFocus && prevFocus?.isConnected && prevFocus.offsetParent !== null) {
      try {
        prevFocus.focus();
      } catch {
        // Ignore focus restoration errors.
      }
    }
    onAfterClose?.(id, details);
  }

  function getActiveId() {
    if (activeId) {
      const entry = registry.get(activeId);
      if (entry && (!entry.isOpen || entry.isOpen())) return activeId;
    }
    for (const [id, entry] of registry) {
      if (entry.isOpen?.()) return id;
    }
    return null;
  }

  function anyOpen() {
    return getActiveId() !== null;
  }

  function handleEscape() {
    const id = getActiveId();
    if (!id) return false;
    const entry = registry.get(id);
    if (!entry?.close) return false;
    entry.close({ viaEscape: true });
    return true;
  }

  return {
    register,
    open,
    close,
    anyOpen,
    getActiveId,
    handleEscape,
  };
}
