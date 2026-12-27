// Walks from a nave into author rooms and back in the real app, or from the atrium into wings
// with --wings, on the real GPU (Windows msedge.exe from WSL2), and reports frame times
// around each doorway.
// Usage: node scripts/3d/bench-walk.mjs [--wing <category-id>] [--authors 0,1] [--wings 0,3] [--quality high] [--atmosphere day|sunset|night] [--shots <dir>] [--uncapped]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i === -1 ? fallback : args[i + 1];
};
const wing = getArg('--wing', 'impresionismo-postimpresionismo');
const authors = getArg('--authors', '0,1').split(',').map(Number);
const wings = getArg('--wings', null)?.split(',').map(Number) ?? null;
const quality = getArg('--quality', 'high');
const atmosphere = getArg('--atmosphere', 'day');
const shots = getArg('--shots', null);
// Without vsync the median frame shows the cost of each view; with it, the dropped frames.
const uncapped = args.includes('--uncapped');
const runId = Math.random().toString(36).slice(2, 10);

// Runs inside the page, after the app's own module.
async function drive({ wing, authors, wings, runId, shots, atmosphere }) {
  const post = (url, body) =>
    fetch(url, { method: 'POST', body: JSON.stringify({ runId, ...body }) }).catch(() => {});
  const errors = [];
  addEventListener('error', (e) => errors.push(String(e.message)));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (test, what, ms = 25000) => {
    const t0 = performance.now();
    while (!test()) {
      if (performance.now() - t0 > ms) throw new Error('Timeout: ' + what);
      await new Promise((r) => requestAnimationFrame(r));
    }
  };
  try {
    await until(
      () => window.__museoCamera && document.querySelector('#loading.hidden'),
      'boot',
      40000,
    );
    window.__museoAtmosphere.setMode(atmosphere);
    document.getElementById('enter-btn').click();
    await until(() => document.body.classList.contains('playing'), 'enter');
    await sleep(2500);

    const canvas = document.querySelector('body > canvas');
    // Script time of each frame, to tell our own work from waiting for the GPU.
    let script = 0;
    const nextFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) =>
      nextFrame((now) => {
        const t = performance.now();
        fn(now);
        script += performance.now() - t;
      });
    const slow = [];
    const pose = () => window.__museoCamera.getPose();
    const frames = [];
    let shotName = null;
    let phase = 'idle';
    let last = performance.now();
    requestAnimationFrame(function tick(now) {
      const p = pose();
      const before = frames.at(-1);
      const still = before?.x === p.position[0] && before?.z === p.position[2];
      frames.push({ ms: now - last, phase, room: p.room, x: p.position[0], z: p.position[2] });
      if (now - last > 30 && phase !== 'shot' && phase !== 'idle') {
        slow.push(`${phase} ${p.room.split(':')[2] ?? ''} x=${p.roomPosition[0].toFixed(1)} z=${p.roomPosition[2].toFixed(1)}: ${(now - last).toFixed(0)} ms (script ${script.toFixed(0)}${still ? ', standing still' : ''})`);
      }
      script = 0;
      last = now;
      if (shotName) {
        // Same task as the app's render, so the drawing buffer is still there.
        const name = shotName;
        shotName = null;
        post('/__walk_shot', { name, data: canvas.toDataURL('image/jpeg', 0.85) });
      }
      requestAnimationFrame(tick);
    });
    const shot = async (name) => {
      if (!shots) return;
      const before = phase;
      phase = 'shot';
      shotName = name;
      await until(() => !shotName, 'shot');
      await sleep(250);
      phase = before;
    };
    const click = (x, y) => {
      const o = {
        clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse',
        isPrimary: true, bubbles: true, cancelable: true,
      };
      canvas.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', o));
      canvas.dispatchEvent(new MouseEvent('click', o));
    };
    const key = (code, down) =>
      document.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true }));
    const turnTo = async (yaw) => {
      const delta = () => Math.atan2(Math.sin(yaw - pose().roomYaw), Math.cos(yaw - pose().roomYaw));
      let code = null;
      await until(() => {
        const d = delta();
        const next = Math.abs(d) < 0.04 ? null : d > 0 ? 'KeyJ' : 'KeyK';
        if (next !== code) {
          if (code) key(code, false);
          if (next) key(next, true);
          code = next;
        }
        return !code;
      }, 'turn');
    };
    const hold = async (code, test, what, ms = 8000) => {
      key(code, true);
      try {
        await until(test, what, ms);
      } finally {
        key(code, false);
      }
    };

    const bundle = await (await fetch('/catalog/bundle.json')).json();
    const { categories } = bundle.index;
    const local = () => {
      const [x, , z] = pose().roomPosition;
      return { x, z };
    };
    const walkTo = async (x, z) => {
      const from = local();
      const [dx, dz] = [x - from.x, z - from.z];
      const length = Math.hypot(dx, dz);
      if (length < 0.2) return;
      await turnTo(Math.atan2(-dx, -dz));
      await hold('KeyW', () => {
        const at = local();
        return ((x - at.x) * dx + (z - at.z) * dz) / length <= 0.1;
      }, 'way');
    };
    // Each stop: how to get in front of a door, and how far it is.
    const stops = wings
      ? wings.map((index) => {
        const angle = (index / categories.length) * Math.PI * 2;
        return {
          index,
          id: categories[index].id,
          home: 'room:hub',
          target: 'room:category:' + categories[index].id,
          yaw: -angle,
          ahead: () => 13.45 - (local().x * Math.sin(angle) - local().z * Math.cos(angle)),
          approach: async () => {
            // Round the armillary sphere.
            const { x, z } = local();
            let a = Math.atan2(x, -z);
            const turn = Math.atan2(Math.sin(angle - a), Math.cos(angle - a));
            const steps = Math.ceil(Math.abs(turn) / 0.8);
            for (let i = 1; i <= steps; i++) {
              const b = a + (turn * i) / steps;
              await walkTo(8 * Math.sin(b), -8 * Math.cos(b));
            }
          },
        };
      })
      : authors.map((index) => {
        const ids = categories.find((c) => c.id === wing).authors;
        const depth = Math.ceil(ids.length / 2) * 4.8 + 8.4;
        const doorZ = depth / 2 - 4.2 - (Math.floor(index / 2) + 0.5) * 4.8;
        return {
          index,
          id: ids[index],
          home: 'room:category:' + wing,
          target: 'room:author:' + ids[index],
          yaw: index % 2 === 0 ? Math.PI / 2 : -Math.PI / 2,
          ahead: () => 5.6 - Math.abs(local().x),
          approach: () => walkTo(local().x, doorZ),
        };
      });
    const results = [];
    for (const { index, id, home, target, yaw, ahead, approach } of stops) {
      const label = String(index).padStart(2, '0') + '-' + id;
      phase = 'nave';
      await approach();
      await turnTo(yaw);
      await shot(label + '-1-nave');
      phase = 'nave-still';
      await sleep(400);
      const start = frames.length;
      phase = 'enter';
      await hold('KeyW', () => ahead() < 1 || pose().room === target, 'door');
      await shot(label + '-2-threshold');
      phase = 'doorway';
      await sleep(400);
      phase = 'enter';
      await hold('KeyW', () => pose().room === target, 'enter ' + target);
      await shot(label + '-3-crossing');
      const streamed = () =>
        document.getElementById('stream-indicator')?.classList.contains('hidden') ?? true;
      const pendingOnEntry = !streamed();
      const insideAt = performance.now();
      await hold('KeyW', () => performance.now() - insideAt > 450, 'inside');
      await until(streamed, 'paintings', 20000);
      await sleep(400);
      await shot(label + '-4-inside');
      phase = 'inside';
      await sleep(400);
      phase = 'turn';
      await turnTo(Math.PI);
      await sleep(300);
      await shot(label + '-5-lookback');
      phase = 'lookback';
      await sleep(400);
      phase = 'leave';
      await hold('KeyW', () => pose().room === home, 'leave');
      await hold('KeyW', () => ahead() > 4.1, 'back');
      phase = 'nave';
      const used = frames.slice(start).filter((f) => f.phase !== 'shot');
      // Largest jump between frames, to tell a walk from a teleport.
      let jump = 0;
      for (let i = 1; i < used.length; i++) {
        jump = Math.max(jump, Math.hypot(used[i].x - used[i - 1].x, used[i].z - used[i - 1].z));
      }
      const median = (name) => {
        const v = frames.slice(start - 200 > 0 ? start - 200 : 0)
          .filter((f) => f.phase === name).map((f) => f.ms).sort((a, b) => a - b);
        return v[Math.floor(v.length / 2)] ?? 0;
      };
      const ms = used.map((f) => f.ms).sort((a, b) => a - b);
      const worst = (name) => Math.max(0, ...used.filter((f) => f.phase === name).map((f) => f.ms));
      results.push({
        room: id,
        p50: ms[Math.floor(ms.length * 0.5)],
        worstEnter: worst('enter'),
        worstTurn: worst('turn'),
        worstLeave: worst('leave'),
        over33: ms.filter((v) => v > 33).length,
        jump,
        nave: median('nave-still'),
        doorway: median('doorway'),
        inside: median('inside'),
        lookback: median('lookback'),
        pendingOnEntry,
      });
    }
    const naveFrames = frames.filter((f) => f.phase === 'nave').map((f) => f.ms);
    post('/__walk_result', {
      results,
      errors,
      slow,
      naveWorst: Math.max(...naveFrames),
      quality: window.__museoQuality.getProfile().tier,
    });
  } catch (err) {
    post('/__walk_result', { error: String(err?.stack || err), errors });
  }
}

let finish;
const done = new Promise((resolve) => { finish = resolve; });
// Being interrupted must not leave Edge and its profile behind.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => finish({ error: signal }));
const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, open: false, hmr: false, watch: null },
  logLevel: 'error',
  plugins: [{
    name: 'museo-walk-bench',
    configureServer(srv) {
      srv.middlewares.use(async (req, res, next) => {
        const url = (req.url || '').split('?')[0];
        if (url === '/walk.html') {
          const html = fs.readFileSync('index.html', 'utf8').replace(
            '</body>',
            `<script type="module">(${drive.toString()})(${JSON.stringify({ wing, authors, wings, runId, atmosphere, shots: Boolean(shots) })})</script></body>`,
          );
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(await srv.transformIndexHtml('/index.html', html));
        } else if (url === '/__walk_shot' || url === '/__walk_result') {
          const body = JSON.parse(await readBody(req));
          res.end('ok');
          if (body.runId !== runId) return;
          if (url === '/__walk_result') finish(body);
          else fs.writeFileSync(path.join(shots, `${body.name}.jpg`), Buffer.from(body.data.split(',')[1], 'base64'));
        } else next();
      });
    },
  }],
});

const edge = '/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const tmp = fs.mkdtempSync('/mnt/c/Users/pedro/AppData/Local/Temp/museo-walk-');
let proc = null;
try {
  if (shots) fs.mkdirSync(shots, { recursive: true });
  await server.listen();
  const profile = execFileSync('wslpath', ['-w', path.join(tmp, 'profile')], { encoding: 'utf8' }).trim();
  proc = spawn(edge, [
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--headless=new',
    '--window-size=1600,900', '--force-device-scale-factor=1', '--enable-gpu', '--ignore-gpu-blocklist',
    '--use-angle=d3d11', '--force_high_performance_gpu',
    ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
    `${server.resolvedUrls.local[0]}walk.html?calidad=${quality}${wings ? '' : `&categoria=${wing}`}`,
  ], { stdio: 'ignore' });
  const result = await Promise.race([
    done,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out after 120 s')), 120000)),
  ]);
  if (result.errors?.length) console.error('Page errors:', result.errors);
  if (result.error) throw new Error(result.error);
  console.log(`${wings ? 'atrium' : wing} · ${result.quality} · worst frame between doors ${result.naveWorst.toFixed(0)} ms`);
  console.table(result.results.map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? Number(v.toFixed(2)) : v]))));
  if (result.slow.length && !uncapped) console.log(`Frames over 30 ms:\n  ${result.slow.join('\n  ')}`);
  if (result.errors?.length) process.exitCode = 1;
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  // Killing the WSL stub leaves Edge running: stop the processes that use this profile.
  if (proc) {
    try {
      execFileSync('/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', [
        '-NoProfile', '-Command',
        `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(tmp)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
      ], { cwd: '/mnt/c', stdio: 'ignore', timeout: 10000, killSignal: 'SIGKILL' });
    } catch {}
    await new Promise((r) => setTimeout(r, 600));
  }
  server.httpServer?.closeAllConnections?.();
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 1500))]);
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (err) {
    console.warn(`Could not remove ${tmp}: ${err.code}`);
  }
  process.exit();
}
