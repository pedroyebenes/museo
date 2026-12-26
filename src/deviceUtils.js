export function isTouchPrimary() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  const primaryCoarse = window.matchMedia('(pointer: coarse)')?.matches ?? false;
  const noHover = window.matchMedia('(hover: none)')?.matches ?? false;
  const hasFineHover =
    window.matchMedia('(any-pointer: fine) and (any-hover: hover)')?.matches ?? false;
  return (primaryCoarse && noHover) || (primaryCoarse && !hasFineHover);
}

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
}
