const STORAGE_KEY = 'museo:favorites:v1';

export function createFavoritesStore(
  storage = window.localStorage,
  { validIds = null } = {},
) {
  let ids = readIds(storage, validIds);
  const listeners = new Set();

  function isAllowedId(id) {
    if (typeof id !== 'string' || !id || id.startsWith('door:')) return false;
    if (validIds && !validIds.has(id)) return false;
    return true;
  }

  function has(id) {
    return ids.has(id);
  }

  function all() {
    return new Set(ids);
  }

  function toggle(id) {
    if (!isAllowedId(id)) return false;
    const next = new Set(ids);
    const active = !next.has(id);
    if (active) next.add(id);
    else next.delete(id);
    ids = next;
    writeIds(storage, ids);
    notify();
    return active;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function notify() {
    const snapshot = all();
    for (const listener of listeners) listener(snapshot);
  }

  return { has, all, toggle, subscribe };
}

function readIds(storage, validIds) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return new Set();
    const cleaned = new Set();
    let changed = false;
    for (const id of parsed) {
      if (
        typeof id !== 'string' ||
        !id ||
        id.startsWith('door:') ||
        (validIds && !validIds.has(id))
      ) {
        changed = true;
        continue;
      }
      if (cleaned.has(id)) changed = true;
      cleaned.add(id);
    }
    if (changed) writeIds(storage, cleaned);
    return cleaned;
  } catch {
    return new Set();
  }
}

function writeIds(storage, ids) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Favorites are a convenience feature; the app should keep working if storage is unavailable.
  }
}
