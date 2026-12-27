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
    let crossings = 0;
    let walks = 0;
    let poses = 0;
    let segments = [];
    const { PASSAGE_LENGTH } = await import('/src/continuous.js');
    const manager = createRoomManager({
      scene, camera, renderer, catalog,
      controls: {
        setSegments(next) { segments = next; },
        setPose({ position, yaw, pitch = 0 }) {
          poses++;
          camera.position.copy(position);
          camera.rotation.set(pitch, yaw, 0, 'YXZ');
        },
      },
      onRoomSwapped(next) {
        room = next;
        room.group.traverse(obj => {
          if (obj.isLight) throw Error(`Room light in ${room.group.name}`);
          if (!obj.geometry || geometries.has(obj.geometry)) return;
          geometries.add(obj.geometry);
          for (const attr of Object.values(obj.geometry.attributes)) {
            if (!attr.array.every(Number.isFinite)) throw Error(`Invalid mesh in ${room.group.name}`);
          }
        });
      },
    });
    function cross(index, target) {
      const door = room.doorControllers[index];
      if (!door || door.openProgress !== 0) throw Error(`Missing or open door to ${target}`);
      const { x, z } = door.position;
      camera.position.set(x + door.normalX, 1.6, z + door.normalZ);
      camera.lookAt(x, 1.6, z);
      for (let i = 0; i < 20; i++) manager.update(.05);
      if (door.leftHinge.rotation.y < 1 || door.rightHinge.rotation.y > -1 || !door.interior.visible) {
        throw Error(`Blocked door to ${target}`);
      }
      camera.position.set(x, 1.6, z);
      manager.update(.05);
      if (room.group.name !== target) throw Error(`Expected ${target}, reached ${room.group.name}`);
      crossings++;
    }

    function clearance() {
      const { x, z } = camera.position;
      return Math.min(...segments.map(s => {
        const dx = s.bx - s.ax, dz = s.bz - s.az;
        const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz)));
        return Math.hypot(x - s.ax - t * dx, z - s.az - t * dz);
      }));
    }

    // Inside a wing: walk through the door at normal speed, never teleported or blocked.
    function walk(id, gallery) {
      const nave = manager.getCurrentRoom();
      const target = 'room:author:' + id;
      const door = nave.authorDoors.get(id);
      const mounted = () => scene.children.filter(o => o.name.startsWith('room:author:'));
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
          if (mounted().length > 1) throw Error(`Overlapping rooms at ${id}`);
          if (clearance() < .32) throw Error(`Blocked passage to ${id} at ${n.toFixed(2)} m`);
        }
      };
      const posesBefore = poses;
      const inside = -PASSAGE_LENGTH - 2.4;
      // Leave time for the previous door to shut, as walking between doors does.
      at(5);
      look(1);
      for (let i = 0; i < 60; i++) manager.update(1 / 60);
      if (mounted().length) throw Error(`A room stayed mounted before ${id}`);
      step(5, inside);
      room = manager.getCurrentRoom();
      if (room.group.name !== target) throw Error(`Walked to ${room.group.name}, not ${target}`);
      if (nave.group.visible) throw Error(`Nave drawn while facing away from it in ${id}`);
      look(-1);
      manager.update(1 / 60);
      if (!nave.group.visible) throw Error(`Nave missing through the door of ${id}`);
      return () => {
        step(inside, 5);
        room = manager.getCurrentRoom();
        if (room.group.name !== gallery) throw Error(`Walked back to ${room.group.name}`);
        if (poses !== posesBefore) throw Error(`Teleported at ${id}`);
        walks++;
      };
    }

    await manager.loadHub();
    renderer.render(scene, camera);
    for (const [i, category] of catalog.categories.entries()) {
      const gallery = 'room:category:' + category.id;
      cross(i, gallery);
      renderer.render(scene, camera);
      for (const id of category.authorIds) {
        const back = walk(id, gallery);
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
      cross(room.doorControllers.length - 1, 'room:hub');
    }
    await manager.loadAuthor(catalog.authors[0].id);
    renderer.render(scene, camera);
    return { crossings, walks, authors: catalog.authors.length, models: Object.keys(MODEL_PATHS).length };
  });
  if (errors.length) throw Error(errors.join('\n'));
  console.log('Rooms OK', summary);
} finally {
  await browser?.close();
  await server.close();
}
