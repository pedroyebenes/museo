// Repeatable real-GPU WebGL2 benchmark using Windows msedge.exe from WSL2 (ANGLE D3D11 on RTX 5060).
// Usage: node scripts/3d/bench-fps.mjs [--dpr 1|2] [--out <path.json>] [--warmup 25] [--frames 120]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'vite';

const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return args[idx + 1];
}

const dpr = Number(getArg('--dpr', '1')) || 1;
const outPath = getArg('--out', null);
const warmupFrames = Number(getArg('--warmup', '25')) || 25;
const measureFrames = Number(getArg('--frames', '120')) || 120;
const winW = 1920;
const winH = 1080;

const runId = Math.random().toString(36).slice(2, 10);
const BENCH_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Museo FPS Bench</title>
<style>html,body{margin:0;padding:0;overflow:hidden;background:#000}canvas{display:block;width:100vw;height:100vh}</style>
</head>
<body>
<script type="module">
const params = new URLSearchParams(location.search);
const WARMUP = Number(params.get('warmup') || '25');
const FRAMES = Number(params.get('frames') || '120');
const FORCED_DPR = Number(params.get('dpr') || '1');

async function post(url, payload) {
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {}
}

let finished = false;
function fail(err) {
  if (finished) return;
  finished = true;
  post('/__bench_result', { error: String(err?.stack || err) });
}
window.addEventListener('error', (e) => fail(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => fail(e.reason));

function stats(arr) {
  if (!arr.length) return { avg: 0, p50: 0, p95: 0, p99: 0, min: 0, max: 0 };
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
  return {
    avg: sum / sorted.length,
    p50: pick(0.5),
    p95: pick(0.95),
    p99: pick(0.99),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function waitFrames(n) {
  return new Promise((resolve) => {
    let left = n;
    function step() {
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });
}

(async () => {
  const THREE = await import('three');
  const { loadCatalogData } = await import('/src/catalogData.js');
  const { roomPoseToWorld } = await import('/src/continuous.js');
  const { createScene, createMuseumEnvironment, updateRoomShadowBounds, applyRoomLighting } = await import('/src/scene.js');
  const { initMaterialRenderer } = await import('/src/proceduralTextureUtils.js');
  const { getCategoryTheme } = await import('/src/materials.js');
  const { createRoomManager } = await import('/src/roomManager.js');
  const { MODEL_PATHS, loadModelTemplate } = await import('/src/modelLoader.js');

  const { scene, camera, renderer } = createScene();
  renderer.setPixelRatio(FORCED_DPR);
  renderer.setSize(window.innerWidth, window.innerHeight);
  initMaterialRenderer(renderer);

  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const glRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
  const glVendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : 'unknown';
  const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');

  if (!/RTX\\s*5060/i.test(glRenderer)) {
    throw new Error('Physical RTX 5060 GPU not active! Got renderer: ' + glRenderer);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = createMuseumEnvironment();
  scene.environment = pmrem.fromScene(envScene, 0.045).texture;
  envScene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
  pmrem.dispose();

  const catalog = await loadCatalogData();
  const localTexPool = [
    './textures/marble_color.webp',
    './textures/limestone_color.webp',
    './textures/leather_color.webp',
  ];
  Object.values(catalog.paintingsById).forEach((p, i) => {
    p.url = localTexPool[i % localTexPool.length];
  });

  await Promise.all(Object.keys(MODEL_PATHS).map((key) => loadModelTemplate(key)));

  let currentRoom = null;
  let streamState = { loaded: 0, total: 0 };
  let activeRoomDims = null;

  const setPose = ({ position, yaw, pitch = 0 }) => {
    if (position) camera.position.copy(position);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  };

  const roomManager = createRoomManager({
    scene,
    camera,
    renderer,
    catalog,
    controls: { setSegments() {}, setPose },
    onShadowBounds: updateRoomShadowBounds,
    onRoomSwapped(room) {
      currentRoom = room;
      activeRoomDims = room.dimensions;
    },
    onRoomChanged(info) {
      const themeKey =
        info.kind === 'hub'
          ? 'hub'
          : info.kind === 'category'
            ? info.category.id
            : info.author.category;
      applyRoomLighting(getCategoryTheme(themeKey).lighting);
    },
    onStreamProgress(s) {
      streamState = s;
    },
  });

  async function waitPaintingsSettled() {
    const t0 = performance.now();
    while (streamState.total > 0 && streamState.loaded < streamState.total && performance.now() - t0 < 20000) {
      roomManager.update(1 / 60);
      renderer.render(scene, camera);
      await nextFrame();
    }
    await waitFrames(4);
  }

  const scenarios = [
    {
      name: 'hub',
      async load() { await roomManager.loadHub('initial'); },
      pose(t) {
        const a = t * Math.PI * 2;
        const r = 8.4;
        return {
          position: new THREE.Vector3(Math.sin(a) * r, 1.68, Math.cos(a) * r),
          yaw: a,
          pitch: 0.04 * Math.sin(a * 2),
        };
      },
    },
    {
      name: 'renacimiento',
      async load() { await roomManager.loadCategory('renacimiento-manierismo', 'initial'); },
      pose(t) {
        const d = activeRoomDims?.depth || 60;
        const z = (d * 0.42) - t * (d * 0.55);
        return {
          position: new THREE.Vector3(Math.sin(t * Math.PI * 2) * 1.1, 1.68, z),
          yaw: Math.sin(t * Math.PI * 2) * 0.16,
          pitch: 0.02,
        };
      },
    },
    {
      name: 'barroco-doors',
      worldPose: true,
      async load() { await roomManager.loadCategory('barroco', 'initial'); },
      pose(t) {
        const doors = currentRoom?.doorControllers || [];
        const door = doors[Math.min(2, Math.max(0, doors.length - 2))];
        if (!door) {
          return { position: new THREE.Vector3(0, 1.6, 12 - t * 14), yaw: 0, pitch: 0 };
        }
        // Approach doorway directly to trigger proximity door swing animation and back out
        const p = Math.sin(t * Math.PI);
        const dist = 4.2 - p * 3.15;
        const pos = new THREE.Vector3(
          door.position.x + door.normalX * dist,
          1.6,
          door.position.z + door.normalZ * dist,
        );
        const yaw = Math.atan2(door.normalX, door.normalZ);
        return { position: pos, yaw, pitch: 0 };
      },
    },
    {
      name: 'neoclasicismo',
      async load() { await roomManager.loadCategory('neoclasicismo-romanticismo', 'initial'); },
      pose(t) {
        const d = activeRoomDims?.depth || 56;
        const z = (d * 0.40) - t * (d * 0.50);
        return {
          position: new THREE.Vector3(Math.cos(t * Math.PI * 2) * 0.9, 1.68, z),
          yaw: Math.sin(t * Math.PI * 2) * 0.2,
          pitch: 0.03,
        };
      },
    },
    {
      name: 'monet',
      async load() {
        await roomManager.loadAuthor('claude-monet');
        await waitPaintingsSettled();
      },
      pose(t) {
        const yaw = (t - 0.5) * Math.PI * 1.15;
        const z = 1.6 + Math.sin(t * Math.PI) * 1.2;
        return { position: new THREE.Vector3(Math.sin(yaw) * 0.8, 1.65, z), yaw, pitch: 0.0 };
      },
    },
    {
      name: 'velazquez',
      async load() {
        await roomManager.loadAuthor('diego-velazquez');
        await waitPaintingsSettled();
      },
      pose(t) {
        const yaw = (t - 0.5) * Math.PI * 1.05;
        return { position: new THREE.Vector3(0, 1.65, 2.2), yaw, pitch: 0.0 };
      },
    },
  ];

  const results = [];
  for (const sc of scenarios) {
    await post('/__bench_log', { msg: 'Running ' + sc.name + ' (dpr=' + FORCED_DPR + ')' });
    const tBuild0 = performance.now();
    await sc.load();
    const buildMs = performance.now() - tBuild0;

    // Reset disjoint state and query queue per scenario
    const pendingQueries = [];
    const gpuSamplesMs = [];
    const rafSamplesMs = [];
    const renderCpuSamplesMs = [];
    const callSamples = [];
    const triSamples = [];

    if (timerExt) gl.getParameter(timerExt.GPU_DISJOINT_EXT);

    function drainQueries(force = false) {
      if (!timerExt) return;
      if (gl.getParameter(timerExt.GPU_DISJOINT_EXT)) {
        while (pendingQueries.length) gl.deleteQuery(pendingQueries.shift());
        return;
      }
      while (pendingQueries.length) {
        const q = pendingQueries[0];
        const ready = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
        if (!ready && !force) break;
        if (ready) {
          const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
          if (typeof ns === 'number' && ns > 0) gpuSamplesMs.push(ns / 1e6);
        }
        gl.deleteQuery(q);
        pendingQueries.shift();
      }
    }

    const totalFrames = WARMUP + FRAMES;
    let lastNow = performance.now();
    let maxCalls = 0;
    let maxTris = 0;
    let shadowAutoUpdate = renderer.shadowMap.autoUpdate;
    let maxDoorProgress = 0;

    for (let f = 0; f < totalFrames; f++) {
      const now = await nextFrame();
      const frameMs = now - lastNow;
      lastNow = now;

      const t = (f % FRAMES) / FRAMES;
      const pose = sc.pose(t);
      setPose(sc.worldPose ? pose : roomPoseToWorld(currentRoom, pose));
      roomManager.update(1 / 60);

      for (const d of currentRoom?.doorControllers || []) {
        if (d.openProgress > maxDoorProgress) maxDoorProgress = d.openProgress;
      }

      const measure = f >= WARMUP;
      let q = null;
      if (measure && timerExt) {
        q = gl.createQuery();
        gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q);
      }

      const cpu0 = performance.now();
      renderer.render(scene, camera);
      const cpuMs = performance.now() - cpu0;

      if (q && timerExt) {
        gl.endQuery(timerExt.TIME_ELAPSED_EXT);
        pendingQueries.push(q);
      }
      drainQueries(false);

      if (measure) {
        rafSamplesMs.push(frameMs);
        renderCpuSamplesMs.push(cpuMs);
        callSamples.push(renderer.info.render.calls);
        triSamples.push(renderer.info.render.triangles);
        if (renderer.info.render.calls > maxCalls) maxCalls = renderer.info.render.calls;
        if (renderer.info.render.triangles > maxTris) maxTris = renderer.info.render.triangles;
      }
    }

    // Give GPU a couple of frames to finalize remaining timer queries
    gl.finish();
    await waitFrames(3);
    drainQueries(true);

    const raf = stats(rafSamplesMs);
    const gpu = stats(gpuSamplesMs);
    const cpu = stats(renderCpuSamplesMs);
    const calls = stats(callSamples);
    const tris = stats(triSamples);

    const lightCount = (() => {
      let c = 0;
      scene.traverse((o) => { if (o.isPointLight || o.isSpotLight) c++; });
      return c;
    })();

    results.push({
      scenario: sc.name,
      roomName: currentRoom?.group?.name || '',
      buildMs: Number(buildMs.toFixed(2)),
      frames: rafSamplesMs.length,
      avgFps: Number((1000 / Math.max(0.01, raf.avg)).toFixed(1)),
      low1PctFps: Number((1000 / Math.max(0.01, raf.p99)).toFixed(1)),
      frameAvgMs: Number(raf.avg.toFixed(3)),
      frameP50Ms: Number(raf.p50.toFixed(3)),
      frameP95Ms: Number(raf.p95.toFixed(3)),
      frameP99Ms: Number(raf.p99.toFixed(3)),
      gpuSamples: gpuSamplesMs.length,
      gpuAvgMs: Number(gpu.avg.toFixed(3)),
      gpuP95Ms: Number(gpu.p95.toFixed(3)),
      cpuRenderAvgMs: Number(cpu.avg.toFixed(3)),
      callsAvg: Math.round(calls.avg),
      callsMax: maxCalls,
      trisAvg: Math.round(tris.avg),
      trisMax: maxTris,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length || 0,
      shadowAutoUpdate,
      dynamicPointSpotLights: lightCount,
      maxDoorProgress: Number(maxDoorProgress.toFixed(3)),
    });
  }

  finished = true;
  await post('/__bench_result', {
    runId: params.get('runId'),
    meta: {
      timestamp: new Date().toISOString(),
      dpr: FORCED_DPR,
      devicePixelRatio: window.devicePixelRatio,
      viewport: [window.innerWidth, window.innerHeight],
      canvas: [renderer.domElement.width, renderer.domElement.height],
      glRenderer,
      glVendor,
      hasTimerQuery: Boolean(timerExt),
      warmupFrames: WARMUP,
      measureFrames: FRAMES,
    },
    scenarios: results,
  });
  setTimeout(() => window.close(), 100);
})();
</script>
</body>
</html>`;

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => resolve(data));
  });
}

let resolveResult;
const resultPromise = new Promise((resolve) => { resolveResult = resolve; });

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
  logLevel: 'error',
  plugins: [{
    name: 'museo-fps-bench',
    configureServer(srv) {
      srv.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url || '').split('?')[0];
        if (urlPath === '/bench.html') {
          const transformed = await srv.transformIndexHtml(urlPath, BENCH_HTML);
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(transformed);
          return;
        }
        if (urlPath === '/__bench_log' && req.method === 'POST') {
          const body = JSON.parse(await readBody(req));
          console.log('[bench]', body.msg);
          res.end('ok');
          return;
        }
        if (urlPath === '/__bench_result' && req.method === 'POST') {
          const body = JSON.parse(await readBody(req));
          if (body.runId !== runId) {
            res.end('ignored');
            return;
          }
          res.end('ok');
          resolveResult(body);
          return;
        }
        next();
      });
    },
  }],
});

const edgePath = '/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const winTmp = fs.mkdtempSync(path.join('/mnt/c/Users/pedro/AppData/Local/Temp', 'museo-fps-'));
let edgeProc = null;

try {
  await server.listen();
  const baseUrl = server.resolvedUrls.local[0];
  const winProf = execFileSync('wslpath', ['-w', path.join(winTmp, 'profile')], { encoding: 'utf8' }).trim();
  const benchUrl = `${baseUrl}bench.html?dpr=${encodeURIComponent(dpr)}&warmup=${warmupFrames}&frames=${measureFrames}&runId=${runId}`;

  edgeProc = spawn(edgePath, [
    `--user-data-dir=${winProf}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--headless=new',
    `--window-size=${winW},${winH}`,
    `--force-device-scale-factor=${dpr}`,
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--use-angle=d3d11',
    '--force_high_performance_gpu',
    '--disable-gpu-vsync',
    '--disable-frame-rate-limit',
    benchUrl,
  ], { stdio: 'ignore' });

  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Benchmark timed out after 150s')), 150000),
  );
  const result = await Promise.race([resultPromise, timeout]);

  if (result.error) {
    console.error('BENCHMARK ERROR:', result.error);
    process.exitCode = 1;
  } else {
    console.log('\n=== RTX 5060 Benchmark Results ===');
    console.log(`GPU: ${result.meta.glRenderer}`);
    console.log(`Canvas: ${result.meta.canvas[0]}x${result.meta.canvas[1]} (DPR=${result.meta.dpr}, timerQuery=${result.meta.hasTimerQuery})`);
    console.log(
      'Scenario'.padEnd(16),
      'AvgFPS'.padStart(7),
      '1%Low'.padStart(7),
      'FrmMs'.padStart(7),
      'GPUMs'.padStart(7),
      'CPUMs'.padStart(7),
      'Calls'.padStart(6),
      'Tris'.padStart(8),
      'Build'.padStart(8),
      'Door'.padStart(6),
    );
    for (const s of result.scenarios) {
      console.log(
        s.scenario.padEnd(16),
        String(s.avgFps).padStart(7),
        String(s.low1PctFps).padStart(7),
        s.frameAvgMs.toFixed(2).padStart(7),
        s.gpuAvgMs.toFixed(2).padStart(7),
        s.cpuRenderAvgMs.toFixed(2).padStart(7),
        String(s.callsAvg).padStart(6),
        String(s.trisAvg).padStart(8),
        `${s.buildMs.toFixed(0)}ms`.padStart(8),
        s.maxDoorProgress.toFixed(2).padStart(6),
      );
    }
    if (outPath) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
      console.log(`\nSaved JSON: ${outPath}`);
    }
  }
} finally {
  if (edgeProc) {
    edgeProc.kill();
    await new Promise((r) => setTimeout(r, 400));
  }
  try { server.httpServer?.closeAllConnections?.(); } catch {}
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 1500))]);
  try { fs.rmSync(winTmp, { recursive: true, force: true }); } catch {}
  process.exit(process.exitCode || 0);
}
