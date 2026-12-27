import { ATMOSPHERE_LABELS } from './atmosphere.js';

function triggerDownload(dataUrl, filename) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function slugifyFilename(text) {
  return (
    String(text ?? 'museo-virtual')
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'museo-virtual'
  );
}

function ellipsizeText(ctx, text, maxWidth) {
  const raw = String(text ?? '').trim();
  if (!raw || maxWidth <= 0) return '';
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  const ell = '…';
  if (ctx.measureText(ell).width > maxWidth) return '';
  let lo = 0;
  let hi = raw.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(raw.slice(0, mid) + ell).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return raw.slice(0, lo).trimEnd() + ell;
}

function wrapLines(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length || maxWidth <= 0) return [''];
  const lines = [];
  let line = '';
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }
    if (!line) {
      lines.push(ellipsizeText(ctx, word, maxWidth));
      if (lines.length >= maxLines) return lines;
      continue;
    }
    lines.push(line);
    if (lines.length >= maxLines - 1) {
      const rest = words.slice(i).join(' ');
      lines.push(ellipsizeText(ctx, rest, maxWidth));
      return lines;
    }
    line = word;
  }
  if (line) lines.push(ellipsizeText(ctx, line, maxWidth));
  return lines.slice(0, maxLines);
}

export function createPhotoMode({
  camera,
  renderer,
  roomManager,
  overlay,
  getFov,
  setFov,
  getAtmosphereMode,
  onCycleAtmosphere,
  onRenderNow,
  onOpen,
  onClose,
  onFlash,
}) {
  const toolbar = document.getElementById('photo-toolbar');
  const capturePostcardBtn = document.getElementById('photo-capture-postcard');
  const captureRawBtn = document.getElementById('photo-capture-raw');
  const fovSlider = document.getElementById('photo-fov-slider');
  const fovValue = document.getElementById('photo-fov-value');
  const lightBtn = document.getElementById('photo-light-btn');
  const exitBtn = document.getElementById('photo-exit-btn');

  let open = false;
  let savedFov = 68;
  let previousFocus = null;

  function syncLightLabel() {
    const mode = getAtmosphereMode?.() || 'day';
    const label = ATMOSPHERE_LABELS[mode] || 'Día';
    if (lightBtn) {
      const span = lightBtn.querySelector('span');
      if (span) span.textContent = label;
    }
  }

  function resolveCaption() {
    const painting = overlay?.getCurrentPainting?.();
    if (painting?.title) {
      const meta = [painting.author, painting.year, painting.collection]
        .filter(Boolean)
        .join(' · ');
      return {
        title: painting.title,
        subtitle: meta || 'Colección del Museo Virtual',
        slug: painting.id || painting.title,
      };
    }

    const room = roomManager?.getCurrentRoom?.();
    if (room?.kind === 'author' && room.author) {
      return {
        title: `Sala de ${room.author}`,
        subtitle: 'Museo Virtual · Recorrido arquitectónico',
        slug: room.authorId || room.author,
      };
    }
    if (room?.kind === 'category') {
      const state = roomManager?.getRoomState?.();
      return {
        title: state?.categoryId
          ? `Galería · ${document.title.split('—')[0].trim()}`
          : 'Galería del Museo',
        subtitle: 'Museo Virtual · Arquitectura a escala real',
        slug: state?.categoryId || 'galeria',
      };
    }
    return {
      title: 'Gran Atrio',
      subtitle: 'Museo Virtual · Arquitectura neoclásica',
      slug: 'gran-atrio',
    };
  }

  function captureRaw() {
    onRenderNow?.();
    const src = renderer?.domElement;
    if (!src) return false;
    try {
      const dataUrl = src.toDataURL('image/png');
      const caption = resolveCaption();
      triggerDownload(dataUrl, `museo-${slugifyFilename(caption.slug)}.png`);
      onFlash?.('Captura PNG descargada');
      return true;
    } catch {
      onFlash?.('No se pudo exportar la captura');
      return false;
    }
  }

  function capturePostcard() {
    onRenderNow?.();
    const src = renderer?.domElement;
    if (!src || !src.width || !src.height) return false;
    try {
      const minDim = Math.min(src.width, src.height);
      const borderX = Math.max(12, Math.round(src.width * 0.045));
      const borderTop = Math.max(12, Math.round(src.height * 0.045));
      const innerW = src.width;
      const outW = innerW + borderX * 2;
      const stackBrand = outW < 520;

      const caption = resolveCaption();
      const titleFontPx = Math.max(14, Math.min(44, Math.round(minDim * 0.042)));
      const subFontPx = Math.max(11, Math.min(24, Math.round(minDim * 0.024)));
      const brandFontPx = Math.max(10, Math.min(20, Math.round(minDim * 0.02)));

      const measureCanvas = document.createElement('canvas');
      const mctx = measureCanvas.getContext('2d');
      mctx.font = `500 ${brandFontPx}px Georgia, "Times New Roman", serif`;
      const brandText = 'MUSEO VIRTUAL';
      const brandW = Math.ceil(mctx.measureText(brandText).width);
      const colGap = Math.max(16, Math.round(borderX * 0.65));
      const maxTextW = stackBrand ? innerW - 8 : Math.max(120, innerW - 8 - brandW - colGap);

      mctx.font = `400 ${titleFontPx}px Georgia, "Times New Roman", serif`;
      const titleLines = wrapLines(mctx, caption.title, maxTextW, 2);

      mctx.font = `400 ${subFontPx}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const subtitleLine = ellipsizeText(mctx, caption.subtitle, maxTextW);

      const titleLineH = Math.round(titleFontPx * 1.24);
      const subLineH = Math.round(subFontPx * 1.32);
      const padY = Math.max(18, Math.round(minDim * 0.032));
      const gapAfterTitle = Math.max(6, Math.round(subFontPx * 0.35));
      const brandStackH = stackBrand ? Math.round(brandFontPx * 1.65) : 0;
      const contentH =
        titleLines.length * titleLineH + gapAfterTitle + subLineH + brandStackH;
      const footerH = Math.max(padY * 2 + contentH, Math.round(minDim * 0.14));

      const out = document.createElement('canvas');
      out.width = outW;
      out.height = src.height + borderTop + footerH;
      const ctx = out.getContext('2d');

      ctx.fillStyle = '#f5efe2';
      ctx.fillRect(0, 0, out.width, out.height);

      const inset = Math.max(6, Math.round(borderX * 0.35));
      ctx.strokeStyle = 'rgba(176, 138, 72, 0.72)';
      ctx.lineWidth = Math.max(1.5, Math.round(minDim * 0.0025));
      ctx.strokeRect(inset, inset, out.width - inset * 2, out.height - inset * 2);

      ctx.drawImage(src, borderX, borderTop, src.width, src.height);

      ctx.strokeStyle = 'rgba(90, 72, 46, 0.35)';
      ctx.lineWidth = Math.max(1, Math.round(minDim * 0.0018));
      ctx.strokeRect(borderX, borderTop, src.width, src.height);

      const footerTop = borderTop + src.height;
      const textStartY = footerTop + Math.round((footerH - contentH) / 2);

      ctx.fillStyle = '#1f1914';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = `400 ${titleFontPx}px Georgia, "Times New Roman", serif`;
      titleLines.forEach((line, idx) => {
        ctx.fillText(line, borderX + 4, textStartY + idx * titleLineH);
      });

      const subY = textStartY + titleLines.length * titleLineH + gapAfterTitle;
      ctx.fillStyle = '#5c4e3e';
      ctx.font = `400 ${subFontPx}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillText(subtitleLine, borderX + 4, subY);

      ctx.fillStyle = '#9a7638';
      ctx.font = `500 ${brandFontPx}px Georgia, "Times New Roman", serif`;
      if (stackBrand) {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(brandText, borderX + 4, subY + subLineH + Math.round(brandFontPx * 0.3));
      } else {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          brandText,
          out.width - borderX - 4,
          footerTop + Math.round(footerH / 2),
        );
      }

      const dataUrl = out.toDataURL('image/png');
      triggerDownload(dataUrl, `postal-${slugifyFilename(caption.slug)}.png`);
      onFlash?.('Postal PNG descargada');
      return true;
    } catch {
      onFlash?.('No se pudo exportar la postal');
      return false;
    }
  }

  function applyFov(nextFov) {
    const clamped = setFov
      ? setFov(nextFov, { immediate: true })
      : Math.max(22, Math.min(80, Math.round(Number(nextFov) || 68)));
    if (!setFov && camera) {
      camera.fov = clamped;
      camera.updateProjectionMatrix();
    }
    const rounded = Math.round(clamped);
    if (fovSlider) fovSlider.value = String(rounded);
    if (fovValue) fovValue.textContent = `${rounded}°`;
    onRenderNow?.();
  }

  function openMode() {
    if (open) return;
    open = true;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    savedFov = getFov ? getFov() : camera?.fov || 68;
    document.body.classList.add('photo-mode');
    toolbar?.classList.remove('hidden');
    applyFov(savedFov);
    syncLightLabel();
    onOpen?.();
    capturePostcardBtn?.focus?.();
  }

  function closeMode({ fromUser = true } = {}) {
    if (!open) return;
    open = false;
    document.body.classList.remove('photo-mode');
    toolbar?.classList.add('hidden');
    if (setFov) {
      setFov(savedFov, { immediate: true });
    } else if (camera) {
      camera.fov = savedFov;
      camera.updateProjectionMatrix();
    }
    onClose?.({ fromUser });
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
    previousFocus = null;
  }

  function toggleMode() {
    if (open) closeMode({ fromUser: true });
    else openMode();
  }

  function bindStop(btn, fn) {
    btn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      fn();
    });
  }

  bindStop(capturePostcardBtn, capturePostcard);
  bindStop(captureRawBtn, captureRaw);
  bindStop(lightBtn, () => {
    onCycleAtmosphere?.();
    syncLightLabel();
  });
  bindStop(exitBtn, () => closeMode({ fromUser: true }));

  fovSlider?.addEventListener('pointerdown', (e) => e.stopPropagation());
  fovSlider?.addEventListener('click', (e) => e.stopPropagation());
  fovSlider?.addEventListener('input', (e) => {
    e.stopPropagation();
    applyFov(e.target.value);
  });

  return {
    open: openMode,
    close: closeMode,
    toggle: toggleMode,
    isOpen: () => open,
    syncLightLabel,
  };
}
