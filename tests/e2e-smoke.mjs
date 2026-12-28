// Run from repository root with: npm run test:e2e
import fs from 'node:fs';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
  logLevel: 'error',
});

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(buf) {
  if (!buf || buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Downloaded file is not a valid PNG');
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

let browser;
try {
  await server.listen();
  const baseUrl = server.resolvedUrls.local[0];
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

  // Test 1: WebGL blocked -> graceful fallback to 2D Catalog & Inspect (no infinite "Cargando…")
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (String(type).toLowerCase().includes('webgl')) return null;
        return orig.call(this, type, ...args);
      };
    });
    // Intercept external image requests so E2E is fast & offline-safe
    await page.route(/^https:\/\/(upload\.wikimedia\.org|museo-media\.py-labs\.cc)\//, (route) =>
      route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#865"/></svg>' }),
    );
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#webgl-error:not(.hidden)', { timeout: 10000 });
    const loadingHidden = await page.$eval('#loading', (el) => el.classList.contains('hidden'));
    if (!loadingHidden) throw new Error('Expected #loading to hide on WebGL error');

    await page.click('#webgl-error-catalog-btn');
    await page.waitForSelector('#catalog-panel:not(.hidden)', { timeout: 5000 });
    await page.click('#catalog-era-bar [data-era-id="1600-1699"]');
    await page.waitForSelector('#catalog-list [data-painting-id]', { timeout: 5000 });
    await page.click('#catalog-list [data-painting-id]');
    await page.waitForSelector('#inspect-modal:not(.hidden)', { timeout: 5000 });
    console.log('E2E Test 1 OK: WebGL fallback -> 2D Catalog -> 2D Inspect');
    await ctx.close();
  }

  // Test 2: Full interactive desktop flow with WebGL
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const text = m.text();
        if (!text.includes('webglcontext') && !text.includes('favicon')) {
          errors.push(`console.error: ${text}`);
        }
      }
    });

    await page.route(/^https:\/\/(upload\.wikimedia\.org|museo-media\.py-labs\.cc)\//, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="#7a6244"/></svg>',
      }),
    );

    // Disable clipboard API and execCommand to confirm copy button never lies
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      document.execCommand = () => false;
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#welcome:not(.hidden)', { timeout: 25000 });
    await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 25000 });

    // Regression: opening <details> "Controles y atajos" must NOT enter the museum
    await page.click('.welcome-controls-details summary');
    await page.waitForTimeout(100);
    const detailsOpen = await page.$eval('.welcome-controls-details', (el) => el.open);
    const enteredEarly = await page.$eval('body', (el) => el.classList.contains('playing'));
    if (!detailsOpen || enteredEarly) {
      throw new Error(`Expected <details> to open without entering museum (open=${detailsOpen}, playing=${enteredEarly})`);
    }

    await page.click('#enter-btn');
    await page.waitForSelector('body.playing', { timeout: 5000 });

    // Open catalog with M, filter by era, verify favorite preserves focus
    await page.keyboard.press('m');
    await page.waitForSelector('#catalog-panel:not(.hidden)', { timeout: 5000 });
    await page.click('#catalog-era-bar [data-era-id="1600-1699"]');
    await page.waitForSelector('.catalog-favorite-btn', { timeout: 5000 });
    const favBtn = page.locator('.catalog-favorite-btn').first();
    await favBtn.focus();
    const targetFavId = await favBtn.getAttribute('data-favorite-painting-id');
    await favBtn.click();
    const activeFavId = await page.evaluate(
      () => document.activeElement?.getAttribute?.('data-favorite-painting-id') || null,
    );
    if (activeFavId !== targetFavId) {
      throw new Error(`Favorite toggle lost focus: expected ${targetFavId}, got ${activeFavId}`);
    }

    // Start guided tour from Catalog
    await page.click('#catalog-tours-filter');
    await page.waitForSelector('[data-tour-id="imprescindibles"]', { timeout: 5000 });
    await page.click('[data-tour-id="imprescindibles"]');
    await page.waitForSelector('#tour-bar:not(.hidden)', { timeout: 10000 });
    await page.click('#tour-next');
    const tourProgress = await page.textContent('#tour-progress');
    if (!tourProgress?.startsWith('2 /')) {
      throw new Error(`Expected tour progress 2 / N, got ${tourProgress}`);
    }

    // Open 2D inspect from tour bar, verify crossOrigin and honest copy failure
    await page.click('#tour-inspect');
    await page.waitForSelector('#inspect-modal:not(.hidden)', { timeout: 5000 });
    const imgCrossOrigin = await page.$eval('#inspect-img', (el) => el.crossOrigin);
    if (imgCrossOrigin !== 'anonymous') {
      throw new Error(`Expected #inspect-img crossOrigin="anonymous", got ${imgCrossOrigin}`);
    }
    await page.click('#inspect-copy-link');
    await page.waitForTimeout(100);
    const copyLabel = await page.textContent('#inspect-copy-link span');
    if (copyLabel?.includes('¡Copiado!')) {
      throw new Error('Copy button falsely claimed "¡Copiado!" when clipboard & execCommand failed');
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('#inspect-modal.hidden', { state: 'attached', timeout: 5000 });

    // Open minimap via Tab and close via Escape
    await page.keyboard.press('Tab');
    await page.waitForSelector('#minimap-modal:not(.hidden)', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#minimap-modal.hidden', { state: 'attached', timeout: 5000 });

    // Toggle 3D scale guide via G
    await page.keyboard.press('g');
    await page.waitForTimeout(100);

    // Open Help modal via '?' and verify Tab stays trapped inside #help-modal
    await page.keyboard.press('?');
    await page.waitForSelector('#help-modal:not(.hidden)', { timeout: 5000 });
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
    }
    const trapped = await page.evaluate(() => Boolean(document.activeElement?.closest('#help-modal')));
    if (!trapped) throw new Error('Focus escaped #help-modal on Tab');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#help-modal.hidden', { state: 'attached', timeout: 5000 });

    // Verify Ctrl+F does not toggle favorite
    await page.keyboard.press('Control+f');
    const favHud = await page.textContent('#room-hud-text');
    if (favHud?.includes('favorito')) {
      throw new Error('Ctrl+F erroneously triggered museum favorite shortcut');
    }

    // Verify hide-UI toggle button & U shortcut on desktop
    const checkHudHiddenState = async (expectHidden) => {
      const hiddenIds = ['#room-hud', '#catalog-btn', '#atmosphere-btn', '#photo-btn', '#map-btn', '#help-btn'];
      const res = await page.evaluate(({ ids, wantHidden }) => {
        const bodyHas = document.body.classList.contains('hud-hidden');
        const toggleVisible = document.getElementById('hud-toggle-btn')?.checkVisibility();
        const others = ids.map((sel) => ({ sel, vis: Boolean(document.querySelector(sel)?.checkVisibility()) }));
        const wrong = others.filter((o) => o.vis === wantHidden);
        return { bodyHas, toggleVisible, wrong };
      }, { ids: hiddenIds, wantHidden: expectHidden });
      if (res.bodyHas !== expectHidden || !res.toggleVisible || res.wrong.length) {
        throw new Error(`Desktop HUD hidden=${expectHidden} mismatch: ${JSON.stringify(res)}`);
      }
    };
    await page.click('#hud-toggle-btn');
    await checkHudHiddenState(true);
    await page.click('#hud-toggle-btn');
    await checkHudHiddenState(false);
    await page.keyboard.press('u');
    await checkHudHiddenState(true);
    await page.keyboard.press('u');
    await checkHudHiddenState(false);

    // Cycle atmosphere via T and verify API & HUD label sync
    const atmBefore = await page.evaluate(() => window.__museoAtmosphere.getMode());
    await page.keyboard.press('t');
    await page.waitForTimeout(80);
    const atmAfter = await page.evaluate(() => window.__museoAtmosphere.getMode());
    if (atmAfter === atmBefore || atmAfter !== 'sunset') {
      throw new Error(`Expected T to cycle atmosphere from day to sunset, got ${atmBefore} -> ${atmAfter}`);
    }
    const atmLabel = await page.textContent('#atmosphere-btn-label');
    if (atmLabel?.trim() !== 'Atardecer') {
      throw new Error(`Expected #atmosphere-btn-label to be "Atardecer", got "${atmLabel}"`);
    }
    await page.evaluate(() => window.__museoAtmosphere.setMode('night'));
    await page.waitForTimeout(60);
    await page.evaluate(() => window.__museoAtmosphere.setMode('day'));

    // Regression: Photo Mode FOV persists (does not snap back to 68), O closes while slider focused, downloads valid PNGs
    await page.keyboard.press('o');
    await page.waitForSelector('#photo-toolbar:not(.hidden)', { timeout: 5000 });
    await page.locator('#photo-fov-slider').focus();
    await page.evaluate(() => {
      const slider = document.getElementById('photo-fov-slider');
      slider.value = '35';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(1050);
    const heldFov = await page.evaluate(() => window.__museoCamera.getPose().fov);
    if (Math.abs(heldFov - 35) > 0.5) {
      throw new Error(`Photo Mode FOV reverted: expected ~35, got ${heldFov}`);
    }

    const [postcardDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.click('#photo-capture-postcard'),
    ]);
    const canvasDimsPostcard = await page.evaluate(() => {
      const c = document.querySelector('body > canvas');
      return { width: c.width, height: c.height };
    });
    const postcardBuf = fs.readFileSync(await postcardDl.path());
    const postcardDims = readPngDimensions(postcardBuf);
    if (
      postcardDims.width <= canvasDimsPostcard.width ||
      postcardDims.height <= canvasDimsPostcard.height
    ) {
      throw new Error(`Unexpected postcard PNG dimensions: ${JSON.stringify(postcardDims)} vs canvas ${JSON.stringify(canvasDimsPostcard)}`);
    }

    const [rawDl] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.click('#photo-capture-raw'),
    ]);
    const canvasDimsRaw = await page.evaluate(() => {
      const c = document.querySelector('body > canvas');
      return { width: c.width, height: c.height };
    });
    const rawBuf = fs.readFileSync(await rawDl.path());
    const rawDims = readPngDimensions(rawBuf);
    if (rawDims.width !== canvasDimsRaw.width || rawDims.height !== canvasDimsRaw.height) {
      throw new Error(`Unexpected raw PNG dimensions: ${JSON.stringify(rawDims)} vs canvas ${JSON.stringify(canvasDimsRaw)}`);
    }

    await page.locator('#photo-fov-slider').focus();
    await page.keyboard.press('o');
    await page.waitForSelector('#photo-toolbar.hidden', { state: 'attached', timeout: 5000 });
    const restoredFov = await page.evaluate(() => window.__museoCamera.getPose().fov);
    if (Math.abs(restoredFov - 68) > 0.5) {
      throw new Error(`Photo Mode failed to restore FOV: expected ~68, got ${restoredFov}`);
    }

    // Regression: quality cycle high -> medium -> low -> high + auto step-up
    for (const mode of ['high', 'medium', 'low', 'high', 'auto']) {
      await page.evaluate((m) => window.__museoQuality.setMode(m), mode);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    }

    // Regression: simulated WebGL context loss & restore
    await page.evaluate(() => {
      const canvas = document.querySelector('body > canvas');
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      canvas.dispatchEvent(new Event('webglcontextrestored'));
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    if (errors.length) throw new Error(errors.join('\n'));
    console.log('E2E Test 2 OK: full desktop flow + details guard + photo FOV/PNG/shortcut + quality cycle + context restore');
    await ctx.close();
  }

  // Test 3: Deep link ?sala=...&cuadro=... preserves exact painting pose after attract mode (reducedMotion no-preference & reduce)
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion });
    const page = await ctx.newPage();
    await page.route(/^https:\/\/(upload\.wikimedia\.org|museo-media\.py-labs\.cc)\//, (route) =>
      route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="160"><rect width="200" height="160" fill="#7a6244"/></svg>' }),
    );
    await page.goto(
      `${baseUrl}?sala=vincent-van-gogh&cuadro=van-gogh-noche-estrellada`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.waitForSelector('#welcome:not(.hidden)', { timeout: 25000 });
    await page.waitForTimeout(350);
    await page.click('#enter-btn');
    await page.waitForSelector('body.playing', { timeout: 5000 });
    await page.waitForTimeout(100);
    const pose = await page.evaluate(() => window.__museoCamera.getPose());
    // van-gogh-noche-estrellada sits on North wall (x=0, facing +Z). Spawn 'initial' is near +Z door;
    // painting view pose is much closer to the North wall (z < 0).
    if (pose.roomPosition[2] >= 0 || Math.abs(pose.roomPosition[0]) > 0.5) {
      throw new Error(`Deep link (${reducedMotion}) lost painting pose: ${JSON.stringify(pose)}`);
    }
    console.log(`E2E Test 3 OK (${reducedMotion}): deep link pose preserved (${pose.roomPosition.map((n) => n.toFixed(2)).join(', ')})`);
    await ctx.close();
  }

  // Test 4: continuous wing -> walk out of an author room and click its door to walk back in
  {
    const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, reducedMotion: 'no-preference' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/^https:\/\/(upload\.wikimedia\.org|museo-media\.py-labs\.cc)\//, (route) =>
      // Unlike SVG, it can be decoded as an ImageBitmap.
      route.fulfill({
        path: 'public/textures/marble_color.webp',
        contentType: 'image/webp',
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
    await page.goto(`${baseUrl}?sala=claude-monet&calidad=low`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 25000 });
    await page.click('#enter-btn');
    await page.waitForSelector('body.playing', { timeout: 5000 });
    await page.evaluate(() => {
      window.__walk = { jump: 0, last: window.__museoCamera.getPose().position };
      requestAnimationFrame(function track() {
        const { position } = window.__museoCamera.getPose();
        const { last } = window.__walk;
        window.__walk.jump = Math.max(
          window.__walk.jump,
          Math.hypot(position[0] - last[0], position[2] - last[2]),
        );
        window.__walk.last = position;
        requestAnimationFrame(track);
      });
    });
    const inRoom = (name) =>
      page.waitForFunction((n) => window.__museoCamera.getPose().room === n, name, { timeout: 15000 });
    // The visitor arrives with the exit behind.
    await page.keyboard.down('s');
    await inRoom('room:category:impresionismo-postimpresionismo');
    if (!page.url().includes('sala=claude-monet')) throw new Error('URL changed while walking');
    await page.waitForTimeout(500);
    await page.keyboard.up('s');
    // The URL follows once the visitor stands still.
    await page.waitForURL(/categoria=impresionismo-postimpresionismo/, { timeout: 3000 });
    await page.mouse.click(320, 180);
    await inRoom('room:author:claude-monet');
    await page.waitForFunction(() => {
      const { roomPosition } = window.__museoCamera.getPose();
      return Math.abs(roomPosition[0]) < 0.3;
    }, null, { timeout: 5000 });
    await page.waitForURL(/sala=claude-monet/, { timeout: 3000 });
    const { jump } = await page.evaluate(() => window.__walk);
    // 6.5 m/s with the 50 ms cap on slow frames.
    if (jump > 0.5) throw new Error(`Teleported ${jump.toFixed(2)} m in a continuous wing`);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(`E2E Test 4 OK: continuous wing walk (longest step ${jump.toFixed(2)} m)`);
    await ctx.close();
  }

  // Test 5: atrium -> click the door behind the armillary sphere, walk round it and into the wing
  {
    const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, reducedMotion: 'no-preference' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${baseUrl}?calidad=low`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 25000 });
    await page.click('#enter-btn');
    await page.waitForSelector('body.playing', { timeout: 5000 });
    await page.evaluate(() => {
      window.__walk = { jump: 0, nearest: Infinity, last: window.__museoCamera.getPose().position };
      requestAnimationFrame(function track() {
        const { position, room } = window.__museoCamera.getPose();
        const walk = window.__walk;
        walk.jump = Math.max(walk.jump, Math.hypot(position[0] - walk.last[0], position[2] - walk.last[2]));
        if (room === 'room:hub') walk.nearest = Math.min(walk.nearest, Math.hypot(position[0], position[2]));
        walk.last = position;
        requestAnimationFrame(track);
      });
    });
    await page.mouse.click(320, 180);
    await page.waitForFunction(
      () => window.__museoCamera.getPose().room === 'room:category:renacimiento-manierismo',
      null,
      { timeout: 25000 },
    );
    await page.waitForURL(/categoria=renacimiento-manierismo/, { timeout: 5000 });
    await page.keyboard.down('s');
    await page.waitForFunction(() => window.__museoCamera.getPose().room === 'room:hub', null, { timeout: 15000 });
    await page.keyboard.up('s');
    await page.waitForFunction(() => !location.search.includes('categoria='), null, { timeout: 5000 });
    const { jump, nearest } = await page.evaluate(() => window.__walk);
    if (jump > 0.5) throw new Error(`Teleported ${jump.toFixed(2)} m out of the atrium`);
    if (nearest < 2) throw new Error(`Walked through the armillary sphere (${nearest.toFixed(2)} m)`);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log(`E2E Test 5 OK: atrium to wing and back on foot (longest step ${jump.toFixed(2)} m)`);
    await ctx.close();
  }

  // Test 6: change of room while a change of quality waits for a model -> the URL follows
  {
    const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/^https:\/\/(upload\.wikimedia\.org|museo-media\.py-labs\.cc)\//, (route) =>
      route.fulfill({
        path: 'public/textures/marble_color.webp',
        contentType: 'image/webp',
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route('**/column_rotonda.glb', async (route) => {
      await held;
      await route.continue();
    });
    const url = `${baseUrl}?sala=claude-monet&calidad=low`;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 25000 });
    await page.click('#enter-btn');
    await page.waitForSelector('body.playing', { timeout: 5000 });
    const entries = await page.evaluate(() => history.length);
    await page.evaluate(() => document.querySelector('[data-quality-option="medium"]').click());
    await page.keyboard.press('n');
    await page.waitForTimeout(300);
    const waiting = await page.evaluate(() => window.__museoCamera.getPose().room);
    if (waiting !== 'room:author:claude-monet') throw new Error('The change of quality did not wait for the model');
    release();
    await page.waitForFunction(
      () => window.__museoCamera.getPose().room !== 'room:author:claude-monet', null, { timeout: 25000 },
    );
    const room = await page.evaluate(() => window.__museoCamera.getPose().room.replace('room:author:', ''));
    await page.waitForURL(new RegExp(`sala=${room}`), { timeout: 3000 });
    // Back while quality changes again: neither the URL nor the history change by themselves.
    await page.evaluate(() => document.querySelector('[data-quality-option="low"]').click());
    await page.goBack();
    await page.waitForFunction(
      () => window.__museoCamera.getPose().room === 'room:author:claude-monet', null, { timeout: 25000 },
    );
    await page.waitForTimeout(400);
    if (!page.url().includes('sala=claude-monet')) throw new Error(`Wrong URL after going back: ${page.url()}`);
    const added = (await page.evaluate(() => history.length)) - entries;
    if (added !== 1) throw new Error(`${added} history entries for one change of room`);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('E2E Test 6 OK: URL and history during a change of quality');
    await ctx.close();
  }

  // Test 7: buttons and title of the 3D view never overlap, whatever the screen
  for (const touch of [false, true]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, isMobile: touch, hasTouch: touch });
    const page = await ctx.newPage();
    await page.route(/^https:\/\/(upload\.wikimedia\.org|museo-media\.py-labs\.cc)\//, (route) => route.abort());
    // The longest name of an author.
    await page.goto(`${baseUrl}?sala=jean-auguste-dominique-ingres&calidad=low`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 25000 });
    await page.click('#enter-btn');
    await page.waitForSelector('body.playing', { timeout: 5000 });
    const sizes = touch
      ? [[320, 640], [360, 740], [412, 800], [667, 375], [720, 400], [721, 400], [844, 390], [820, 1180], [1180, 820]]
      : [[480, 640], [560, 700], [561, 700], [800, 600], [1023, 768], [1024, 768], [1280, 720], [1920, 1080]];
    for (const mode of touch ? ['mobile-mode-tap', 'mobile-mode-fps'] : ['', 'pointer-locked']) {
      if (mode === 'mobile-mode-fps') await page.tap('#touch-mode-btn');
      if (touch) await page.waitForSelector(`body.${mode}`, { timeout: 3000 });
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const problems = await page.evaluate(({ locked }) => {
          document.body.classList.toggle('pointer-locked', locked);
          document.getElementById('atmosphere-btn-label').textContent = 'Atardecer';
          const indicator = document.getElementById('stream-indicator');
          indicator.textContent = 'Cargando obras 10/17…';
          indicator.classList.remove('hidden');
          const boxes = [...document.querySelectorAll(
            '#catalog-btn, .hud-quick-bar button, .hud-actions button, #room-hud, #stream-indicator, #touch-controls button',
          )]
            .filter((el) => el.checkVisibility())
            .map((el) => ({ id: el.id, rect: el.getBoundingClientRect() }));
          if (boxes.length < 6) return ['controls not shown'];
          const found = [];
          boxes.forEach(({ id, rect: a }, i) => {
            if (a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight) found.push(`${id} off screen`);
            for (const { id: other, rect: b } of boxes.slice(0, i)) {
              if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) found.push(`${other} over ${id}`);
            }
          });
          if (document.getElementById('room-hud-text').clientWidth < 100) found.push('no room for the title');
          return found;
        }, { locked: mode === 'pointer-locked' });
        if (problems.length) throw new Error(`${width}x${height} ${mode}: ${problems.join(', ')}`);
        if (process.env.HUD_SHOTS) await page.screenshot({ path: `${process.env.HUD_SHOTS}/${width}${mode}.png` });
      }
      if (touch) {
        await page.setViewportSize({ width: 360, height: 740 });
        await page.tap('#hud-toggle-btn');
        const touchRes = await page.evaluate(({ modeName }) => {
          const bodyHas = document.body.classList.contains('hud-hidden');
          const toggle = document.getElementById('hud-toggle-btn');
          const rect = toggle?.getBoundingClientRect();
          const toggleOk = Boolean(toggle?.checkVisibility()) && rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
          const hiddenSelectors = ['#room-hud', '#touch-dock', '#touch-mode-btn', '#atmosphere-btn', '#photo-btn', '#map-btn'];
          const leaked = hiddenSelectors.filter((sel) => document.querySelector(sel)?.checkVisibility());
          const zoneSel = modeName === 'mobile-mode-fps' ? '#touch-move-zone' : '#touch-tap-zone';
          const zoneVisible = Boolean(document.querySelector(zoneSel)?.checkVisibility());
          return { bodyHas, toggleOk, leaked, zoneSel, zoneVisible };
        }, { modeName: mode });
        if (!touchRes.bodyHas || !touchRes.toggleOk || touchRes.leaked.length || !touchRes.zoneVisible) {
          throw new Error(`Touch HUD hide failed (${mode}): ${JSON.stringify(touchRes)}`);
        }
        await page.tap('#hud-toggle-btn');
        const restored = await page.evaluate(() => ({
          bodyHas: document.body.classList.contains('hud-hidden'),
          hudVis: Boolean(document.getElementById('room-hud')?.checkVisibility()),
          modeBtnVis: Boolean(document.getElementById('touch-mode-btn')?.checkVisibility()),
        }));
        if (restored.bodyHas || !restored.hudVis || !restored.modeBtnVis) {
          throw new Error(`Touch HUD restore failed (${mode}): ${JSON.stringify(restored)}`);
        }
      }
    }
    console.log(`E2E Test 7 OK (${touch ? 'touch' : 'desktop'}): nothing overlaps at ${sizes.length} screen sizes`);
    await ctx.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
