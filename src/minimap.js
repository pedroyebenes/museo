import { getRoomYaw, roomToWorld, worldToRoom } from './continuous.js';

/**
 * Interactive floor-plan minimap modal (Tab).
 * Renders the current room (circular hub, longitudinal gallery, or author room),
 * portals/paintings, and live player position + direction cone.
 */
export function createMinimap({
  camera,
  roomManager,
  catalogData,
  onWalkToPoint,
  onEnterDestination,
  onGlideToPainting,
  onClose,
}) {
  const modal = document.getElementById('minimap-modal');
  const titleEl = document.getElementById('minimap-title');
  const subtitleEl = document.getElementById('minimap-subtitle');
  const closeBtn = document.getElementById('minimap-close');
  const canvas = document.getElementById('minimap-canvas');
  const legendEl = document.getElementById('minimap-hover-label');

  let open = false;
  let hitTargets = [];
  let transform = null;
  let rafId = null;

  function computeTransform(room, width, height) {
    const pad = 42;
    const roomW = room.dimensions?.width || 12;
    const roomD = room.dimensions?.depth || 12;
    const scale = Math.min((width - pad * 2) / roomW, (height - pad * 2) / roomD);
    return {
      scale,
      cx: width / 2,
      cy: height / 2,
      toScreen(wx, wz) {
        return { x: width / 2 + wx * scale, y: height / 2 + wz * scale };
      },
      toWorld(sx, sy) {
        return { x: (sx - width / 2) / scale, z: (sy - height / 2) / scale };
      },
    };
  }

  function shorten(text, max = 18) {
    const s = String(text ?? '');
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  }

  function draw() {
    if (!open || !canvas) return;
    const room = roomManager.getCurrentRoom();
    if (!room) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(240, Math.round(rect.width || 520));
    const cssH = Math.max(220, Math.round(rect.height || 380));
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    transform = computeTransform(room, cssW, cssH);
    hitTargets = [];

    const roomW = room.dimensions?.width || 12;
    const roomD = room.dimensions?.depth || 12;

    // Room outline
    ctx.fillStyle = '#1b1611';
    ctx.strokeStyle = '#c7a060';
    ctx.lineWidth = 2;

    if (room.kind === 'hub') {
      const r = (roomW / 2) * transform.scale;
      ctx.beginPath();
      ctx.arc(transform.cx, transform.cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Center armillary mark
      ctx.fillStyle = 'rgba(199, 160, 96, 0.35)';
      ctx.beginPath();
      ctx.arc(transform.cx, transform.cy, Math.max(4, 1.4 * transform.scale), 0, Math.PI * 2);
      ctx.fill();
    } else {
      const tl = transform.toScreen(-roomW / 2, -roomD / 2);
      ctx.fillRect(tl.x, tl.y, roomW * transform.scale, roomD * transform.scale);
      ctx.strokeRect(tl.x, tl.y, roomW * transform.scale, roomD * transform.scale);
    }

    // Doors
    const doors = room.doorInteractables || [];
    for (const d of doors) {
      const dest = d.userData?.destination;
      const info = d.userData?.door;
      if (!dest) continue;
      const p = transform.toScreen(d.position.x, d.position.z);
      ctx.fillStyle = '#d4ad69';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0c0907';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (info?.title) {
        const dx = p.x - transform.cx;
        const dy = p.y - transform.cy;
        const len = Math.hypot(dx, dy) || 1;
        const lx = p.x + (dx / len) * 14;
        const ly = p.y + (dy / len) * 14;
        ctx.fillStyle = '#e8dfd0';
        ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = Math.abs(dx) < 20 ? 'center' : dx > 0 ? 'left' : 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(shorten(info.title, room.kind === 'hub' ? 16 : 20), lx, ly);
      }

      hitTargets.push({
        kind: 'door',
        x: p.x,
        y: p.y,
        r: 14,
        label: info?.title || 'Puerta',
        destination: dest,
      });
    }

    // Paintings (author rooms)
    if (room.kind === 'author' && Array.isArray(room.paintings)) {
      room.paintings.forEach((painting, idx) => {
        const slot = room.slots?.[idx];
        if (!slot) return;
        const p = transform.toScreen(slot.position.x, slot.position.z);
        const isHoriz = slot.side === 'N';
        const rw = isHoriz ? 16 : 7;
        const rh = isHoriz ? 7 : 16;

        ctx.fillStyle = '#f0e2c0';
        ctx.fillRect(p.x - rw / 2, p.y - rh / 2, rw, rh);
        ctx.strokeStyle = '#c7a060';
        ctx.lineWidth = 1;
        ctx.strokeRect(p.x - rw / 2, p.y - rh / 2, rw, rh);

        hitTargets.push({
          kind: 'painting',
          x: p.x,
          y: p.y,
          r: 14,
          label: `${painting.title} (${painting.year})`,
          painting,
        });
      });
    }

    // Player dot & direction cone
    const local = worldToRoom(room, camera.position.x, camera.position.z);
    const localYaw = camera.rotation.y - getRoomYaw(room);
    const pos = transform.toScreen(local.x, local.z);
    const dirX = -Math.sin(localYaw);
    const dirZ = -Math.cos(localYaw);
    const yawAngle = Math.atan2(dirZ, dirX);

    ctx.fillStyle = 'rgba(216, 180, 114, 0.28)';
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.arc(pos.x, pos.y, 26, yawAngle - 0.5, yawAngle + 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#fff5dd';
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0c0907';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Update header metadata
    if (titleEl) {
      if (room.kind === 'hub') titleEl.textContent = 'Plano · Gran Atrio';
      else if (room.kind === 'category') {
        const cat = catalogData.categoriesById[roomManager.getRoomState().categoryId];
        titleEl.textContent = `Plano · ${cat?.label || 'Galería'}`;
      } else {
        titleEl.textContent = `Plano · ${room.author || 'Sala de autor'}`;
      }
    }
    if (subtitleEl) {
      subtitleEl.textContent =
        room.kind === 'author'
          ? 'Haz clic en un cuadro para acercarte, en una puerta para salir o en el suelo para caminar.'
          : 'Haz clic en una puerta para entrar o en el suelo para caminar hasta ese punto.';
    }
  }

  function findHit(clientX, clientY) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = null;
    let bestDist = Infinity;
    for (const t of hitTargets) {
      const dist = Math.hypot(x - t.x, y - t.y);
      if (dist <= t.r && dist < bestDist) {
        best = t;
        bestDist = dist;
      }
    }
    return { hit: best, x, y };
  }

  function startLoop() {
    if (rafId !== null) return;
    const tick = () => {
      if (!open) {
        rafId = null;
        return;
      }
      draw();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function openModal() {
    if (open || !modal) return;
    open = true;
    if (legendEl) legendEl.textContent = 'Pasa el ratón por una puerta u obra para ver su nombre.';
    modal.classList.remove('hidden');
    document.body.classList.add('minimap-open');
    closeBtn?.focus();
    draw();
    startLoop();
  }

  function close({ viaEscape = false } = {}) {
    if (!open || !modal) return;
    open = false;
    stopLoop();
    modal.classList.add('hidden');
    document.body.classList.remove('minimap-open');
    onClose?.({ viaEscape });
  }

  function isOpen() {
    return open;
  }

  canvas?.addEventListener('pointermove', (e) => {
    if (!open) return;
    const { hit } = findHit(e.clientX, e.clientY) || {};
    canvas.style.cursor = hit ? 'pointer' : 'crosshair';
    if (legendEl) {
      legendEl.textContent = hit
        ? `${hit.kind === 'door' ? 'Puerta' : 'Obra'}: ${hit.label}`
        : 'Clic en el suelo para caminar allí.';
    }
  });

  canvas?.addEventListener('click', (e) => {
    if (!open || !transform) return;
    const res = findHit(e.clientX, e.clientY);
    if (!res) return;
    if (res.hit?.kind === 'door') {
      close();
      onEnterDestination?.(res.hit.destination);
      return;
    }
    if (res.hit?.kind === 'painting') {
      close();
      onGlideToPainting?.(res.hit.painting);
      return;
    }
    const local = transform.toWorld(res.x, res.y);
    close();
    onWalkToPoint?.(roomToWorld(roomManager.getCurrentRoom(), local.x, local.z));
  });

  closeBtn?.addEventListener('click', () => close());
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  return {
    open: openModal,
    close,
    isOpen,
    redraw: draw,
  };
}
