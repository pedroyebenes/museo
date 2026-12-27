// Run from the repository root with node scripts/3d/check-rooms.mjs.
// Use one local texture for this traversal. Wikimedia is checked by check:urls.
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
  logLevel: 'error',
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/test-rooms', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Room checks</title>',
  }));
  await page.goto(new URL('/test-rooms', server.resolvedUrls.local[0]).href);
  const summary = await page.evaluate(async () => {
    const { loadCatalogData } = await import('/src/catalogData.js');
    const { createRoomManager } = await import('/src/roomManager.js');
    const { createScene } = await import('/src/scene.js');
    const { MODEL_PATHS, loadModelTemplate } = await import('/src/modelLoader.js');
    const catalog = await loadCatalogData();
    for (const p of Object.values(catalog.paintingsById)) p.url = '/textures/marble_color.webp';
    const { scene, camera, renderer } = createScene();
    await Promise.all(Object.keys(MODEL_PATHS).map(key => loadModelTemplate(key)));
    const geometries = new WeakSet();
    let room;
    let walks = 0;
    let poses = 0;
    let segments = [];
    let shadowMoves = 0;
    let shadowBounds = null;
    const manager = createRoomManager({
      scene, camera, renderer, catalog,
      onShadowBounds(bounds) { shadowMoves++; shadowBounds = bounds; },
      controls: {
        setSegments(next) { segments = next; },
        setPose({ position, yaw, pitch = 0 }) {
          poses++;
          camera.position.copy(position);
          camera.rotation.set(pitch, yaw, 0, 'YXZ');
        },
      },
    });
    let inspected = 0;
    function inspect(next) {
      next.group.traverse(obj => {
        if (obj.isLight) throw Error(`Room light in ${next.group.name}`);
        if (!obj.geometry || geometries.has(obj.geometry)) return;
        geometries.add(obj.geometry);
        for (const attr of Object.values(obj.geometry.attributes)) {
          if (!attr.array.every(Number.isFinite)) throw Error(`Invalid mesh in ${next.group.name}`);
        }
      });
      inspected++;
    }

    function clearance() {
      const { x, z } = camera.position;
      return Math.min(...segments.map(s => {
        const dx = s.bx - s.ax, dz = s.bz - s.az;
        const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz)));
        return Math.hypot(x - s.ax - t * dx, z - s.az - t * dz);
      }));
    }

    // Walk through the door at normal speed, never teleported or blocked.
    function walk(door, target) {
      const start = manager.getCurrentRoom();
      const mounted = () => scene.children.filter(o => o.name.startsWith('room:'));
      const at = n => camera.position.set(
        door.position.x + door.normalX * n, 1.6, door.position.z + door.normalZ * n);
      const look = sign => camera.lookAt(
        camera.position.x - door.normalX * sign, 1.6, camera.position.z - door.normalZ * sign);
      const step = (from, to) => {
        const sign = Math.sign(from - to);
        for (let n = from; (n - to) * sign > 0; n -= sign * .08) {
          at(n);
          look(sign);
          manager.update(1 / 60);
          if (mounted().length > 2) throw Error(`Overlapping rooms at ${target}`);
          if (clearance() < .32) throw Error(`Blocked passage to ${target} at ${n.toFixed(2)} m`);
        }
      };
      const posesBefore = poses;
      const inside = -door.passageLength - 2.4;
      // Leave time for the previous door to shut, as walking between doors does.
      at(5);
      look(1);
      for (let i = 0; i < 60; i++) manager.update(1 / 60);
      if (mounted().length !== 1) throw Error(`A room stayed mounted before ${target}`);
      step(5, -door.passageLength / 2 + .1);
      const movesBefore = shadowMoves;
      step(-door.passageLength / 2 + .1, -door.passageLength / 2 - .4);
      if (shadowMoves !== movesBefore) throw Error(`Shadows moved while crossing to ${target}`);
      step(-door.passageLength / 2 - .4, inside);
      room = manager.getCurrentRoom();
      if (room.group.name !== target) throw Error(`Walked to ${room.group.name}, not ${target}`);
      inspect(room);
      if (door.leftHinge.rotation.y < 1 || door.rightHinge.rotation.y > -1 || !door.interior.visible) {
        throw Error(`Door to ${target} not open`);
      }
      if (start.group.visible) throw Error(`Room drawn while facing away from it in ${target}`);
      look(-1);
      manager.update(1 / 60);
      if (!start.group.visible) throw Error(`Nothing behind the door of ${target}`);
      return () => {
        step(inside, 5);
        room = manager.getCurrentRoom();
        if (room !== start) throw Error(`Walked back to ${room.group.name}`);
        if (poses !== posesBefore) throw Error(`Teleported at ${target}`);
        walks++;
      };
    }

    await manager.loadHub();
    renderer.render(scene, camera);
    const hub = manager.getCurrentRoom();
    inspect(hub);
    for (const [i, category] of catalog.categories.entries()) {
      const backToHub = walk(hub.doorControllers[i], 'room:category:' + category.id);
      renderer.render(scene, camera);
      const nave = room;
      for (const id of category.authorIds) {
        const back = walk(nave.authorDoors.get(id), 'room:author:' + id);
        const paintings = catalog.paintingsByAuthor[id];
        if (room.slots.length !== paintings.length) throw Error(`Missing paintings in ${id}`);
        for (const p of paintings) {
          const pose = manager.getPaintingViewPose(p.id);
          if (!pose || ![...pose.position.toArray(), pose.yaw, pose.pitch].every(Number.isFinite)) {
            throw Error(`Invalid camera pose for ${p.id}`);
          }
        }
        back();
      }
      backToHub();
    }
    const settle = (frames) => {
      for (let i = 0; i < frames; i++) manager.update(1 / 60);
    };
    const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
    const stand = (door, n) => {
      camera.position.set(door.position.x + door.normalX * n, 1.6, door.position.z + door.normalZ * n);
      camera.lookAt(door.position.x - door.normalX * 9, 1.6, door.position.z - door.normalZ * 9);
    };

    // Jumping: the walls of the new room count from the first frame.
    const [first, second] = catalog.categories;
    await manager.loadAuthor(catalog.authors[0].id);
    segments = [];
    await manager.loadHub();
    if (!segments.length || clearance() < .32) throw Error('Old walls after a jump');

    // Everything in a wing casts shadows, also its tallest author room.
    for (const { id } of catalog.categories) {
      await manager.loadCategory(id);
      const { height } = shadowBounds;
      for (const author of catalog.authorsByCategory[id]) {
        await manager.loadAuthor(author.id);
        const own = manager.getCurrentRoom().dimensions.height;
        if (height < own) throw Error(`Shadows cut at ${height} m in ${author.id} (${own} m)`);
      }
    }
    await manager.loadHub();

    // Making rooms ready must not cost a whole frame, nor leave the viewport changed.
    const getViewport = () => renderer.getViewport({ copy: v => v.clone() });
    const viewport = getViewport().toArray();
    const getScissor = () => String([...renderer.getScissor({ copy: v => v.clone() }), renderer.getScissorTest()]);
    const scissor = getScissor();
    const { render } = renderer;
    let hidden = 0;
    renderer.render = function (s, c) {
      hidden++;
      if (getViewport().z > 64) throw Error('Hidden draw at full size');
      return render.call(this, s, c);
    };
    const drawHidden = async () => {
      hidden = 0;
      for (let i = 0; i < 200 && !hidden; i++) { settle(4); await wait(5); }
      return hidden;
    };
    manager.handleContextRestored();
    if (!await drawHidden()) throw Error('Nothing made ready again after losing the context');
    renderer.render = render;
    if (String(getViewport().toArray()) !== String(viewport)) {
      throw Error('Viewport not restored');
    }
    if (getScissor() !== scissor) throw Error('Scissor not restored');

    // Changing quality inside a passage keeps it open around the visitor.
    stand(manager.getCurrentRoom().doorControllers[0], 3);
    settle(60);
    stand(manager.getCurrentRoom().doorControllers[0], -1);
    settle(5);
    const before = camera.position.clone();
    await manager.rebuildForQuality();
    const [entrance] = manager.getCurrentRoom().doorControllers;
    if (camera.position.distanceTo(before) > .01) throw Error('Moved by a change of quality');
    if (entrance.openProgress < 1 || !scene.getObjectByName('room:category:' + first.id)) {
      throw Error('Shut in the passage by a change of quality');
    }
    // So does the doorway itself, where a shut door would push the visitor back.
    stand(entrance, .15);
    await manager.rebuildForQuality();
    if (clearance() < .32) throw Error('Door shut on the visitor by a change of quality');
    // A jump asked for meanwhile waits and wins.
    const rebuilt = manager.rebuildForQuality();
    if (!manager.isTransitioning() || !manager.getCurrentRoom()) throw Error('Empty while changing quality');
    manager.loadCategory(second.id);
    await rebuilt;
    if (manager.getRoomState().categoryId !== second.id) throw Error('Jump lost while changing quality');

    // Raising quality frees the smaller versions of the paintings, but not while shown.
    const { getQualityProfile, setQualityMode } = await import('/src/qualityProfile.js');
    const { loadPaintingTexture, showTexture, hideTexture } = await import('/src/textureUtils.js');
    const canvas = Object.assign(document.createElement('canvas'), { width: 1600, height: 1200 });
    canvas.getContext('2d').fillRect(0, 0, 1600, 1200);
    const url = URL.createObjectURL(await new Promise(resolve => canvas.toBlob(resolve)));
    const [painter] = catalog.authors;
    const [sample] = catalog.paintingsByAuthor[painter.id];
    const oldUrl = sample.url;
    sample.url = url;
    const shownNow = () => {
      let map = null;
      scene.traverse(o => {
        if (o.userData.painting?.id === sample.id && o.userData.canvasMesh) {
          map = o.userData.canvasMesh.material.map;
        }
      });
      return map;
    };
    const shownAt = async (size) => {
      for (let i = 0; i < 400; i++) {
        const map = shownNow();
        if (map?.userData.maxTextureSize === size) return map;
        settle(1);
        await wait(10);
      }
      throw Error(`Painting not shown at ${size} px`);
    };
    const { mode } = getQualityProfile();
    setQualityMode('low', { persist: false });
    await manager.rebuildForQuality();
    await manager.loadAuthor(painter.id);
    const small = await shownAt(1024);
    let freed = 0;
    small.addEventListener('dispose', () => { freed++; });
    setQualityMode('medium', { persist: false });
    await manager.rebuildForQuality();
    const large = await shownAt(1536);
    if (freed !== 1 || small.image.width) throw Error('Smaller painting not freed');
    let largeFreed = 0;
    large.addEventListener('dispose', () => { largeFreed++; });
    showTexture(large); // A second canvas with the same painting.
    setQualityMode('high', { persist: false });
    await loadPaintingTexture(url, renderer);
    manager.applyLiveQuality(getQualityProfile());
    await shownAt(4096);
    if (largeFreed) throw Error('Painting freed while another canvas shows it');
    hideTexture(large);
    if (largeFreed !== 1) throw Error('Painting not freed by its last canvas');
    sample.url = oldUrl;
    setQualityMode(mode, { persist: false });
    await manager.rebuildForQuality();
    await manager.loadCategory(second.id);

    // Lowering quality drops the room made ready, which has to be made ready again.
    stand(manager.getCurrentRoom().doorControllers[0], 5);
    settle(20);
    const compile = renderer.compile;
    let compiled = 0;
    renderer.compile = function (...args) { compiled++; return compile.apply(this, args); };
    manager.applyLiveQuality(getQualityProfile(), { dropInactiveRooms: true });
    for (let i = 0; i < 100 && !compiled; i++) { settle(4); await wait(5); }
    renderer.compile = compile;
    if (!compiled) throw Error('Room not made ready again after lowering quality');

    await manager.loadAuthor(catalog.authors[0].id);
    renderer.render(scene, camera);
    return { walks, inspected, authors: catalog.authors.length, models: Object.keys(MODEL_PATHS).length };
  });
  if (errors.length) throw Error(errors.join('\n'));
  console.log('Rooms OK', summary);
} finally {
  await browser?.close();
  await server.close();
}
