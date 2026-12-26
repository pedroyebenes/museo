// Run from repository root with: npm run test:e2e
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
  logLevel: 'error',
});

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
    // Intercept external Wikimedia image requests so E2E is fast & offline-safe
    await page.route('https://upload.wikimedia.org/**', (route) =>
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
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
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

    await page.route('https://upload.wikimedia.org/**', (route) =>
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

    if (errors.length) throw new Error(errors.join('\n'));
    console.log('E2E Test 2 OK: Catalog, favorites focus, tour, inspect, minimap, scale guide, help trap, Ctrl+F guard');
    await ctx.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
