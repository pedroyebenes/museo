import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OrthographicCamera, Vector3 } from 'three';
import { getCategoryTheme } from '../src/materials.js';
import { computeShadowBox } from '../src/scene.js';
import {
  ATMOSPHERE_MODES,
  computeAtmosphereLighting,
  cycleAtmosphereMode,
  getAtmosphereMode,
  getAtmosphereVisualParams,
  mixLighting,
  normalizeAtmosphereMode,
  setAtmosphereMode,
} from '../src/atmosphere.js';

test('normalizeAtmosphereMode handles Spanish, English, accents, and invalid values', () => {
  assert.equal(normalizeAtmosphereMode('Día'), 'day');
  assert.equal(normalizeAtmosphereMode('dia'), 'day');
  assert.equal(normalizeAtmosphereMode('DAY'), 'day');
  assert.equal(normalizeAtmosphereMode('atardecer'), 'sunset');
  assert.equal(normalizeAtmosphereMode('dusk'), 'sunset');
  assert.equal(normalizeAtmosphereMode('Sunset'), 'sunset');
  assert.equal(normalizeAtmosphereMode('noche'), 'night');
  assert.equal(normalizeAtmosphereMode('NIGHT'), 'night');
  assert.equal(normalizeAtmosphereMode('midnight'), null);
  assert.equal(normalizeAtmosphereMode(''), null);
});

test('setAtmosphereMode and cycleAtmosphereMode rotate cleanly through all modes', () => {
  setAtmosphereMode('day', { persist: false });
  assert.equal(getAtmosphereMode(), 'day');
  assert.equal(cycleAtmosphereMode(), 'sunset');
  assert.equal(cycleAtmosphereMode(), 'night');
  assert.equal(cycleAtmosphereMode(), 'day');
  assert.deepEqual(ATMOSPHERE_MODES, ['day', 'sunset', 'night']);
});

test('computeAtmosphereLighting modulates day, sunset, and night without mutating input', () => {
  const base = {
    bg: '#ece6da',
    fog: '#ece6da',
    fogDensity: 0.0072,
    hemiSky: '#fffbf4',
    hemiGround: '#b8a690',
    hemiIntensity: 0.92,
    keyColor: '#fff6e6',
    keyIntensity: 0.85,
    fillColor: '#eef3fa',
    fillIntensity: 0.25,
    exposure: 1.06,
  };
  const snapshot = JSON.stringify(base);

  const day = computeAtmosphereLighting(base, 'day');
  const sunset = computeAtmosphereLighting(base, 'sunset');
  const night = computeAtmosphereLighting(base, 'night');

  assert.equal(JSON.stringify(base), snapshot);
  assert.equal(day.bg, base.bg);
  assert.equal(day.keyPos.length, 3);
  assert.ok(sunset.keyPos[1] < day.keyPos[1], 'sunset key light should be lower/raking');
  assert.ok(sunset.keyIntensity > day.keyIntensity, 'sunset key light should intensify');
  assert.ok(night.hemiIntensity < day.hemiIntensity, 'night ambient should drop sharply');
  assert.ok(night.keyIntensity < day.keyIntensity, 'night key light should dim');
  for (const preset of [day, sunset, night]) {
    assert.match(preset.bg, /^#[0-9a-f]{6}$/i);
    assert.match(preset.fog, /^#[0-9a-f]{6}$/i);
    assert.ok(Number.isFinite(preset.fogDensity) && preset.fogDensity > 0);
    assert.ok(Number.isFinite(preset.exposure) && preset.exposure > 0);
  }
});

test('getAtmosphereVisualParams returns stronger washes and sconces at night', () => {
  const day = getAtmosphereVisualParams('day');
  const sunset = getAtmosphereVisualParams('sunset');
  const night = getAtmosphereVisualParams('night');

  assert.ok(sunset.washOpacity > day.washOpacity);
  assert.ok(night.washOpacity > sunset.washOpacity);
  assert.ok(night.sconceOpacity > sunset.sconceOpacity);
  assert.ok(night.paintingEmissive > day.paintingEmissive);
  assert.ok(night.bloomStrength > day.bloomStrength);
  assert.ok(night.skylightOverride !== null);
  assert.equal(day.skylightOverride, null);
});

test('mixLighting goes from one wing to the other through every field', () => {
  const from = { bg: '#000000', exposure: 1 };
  const to = { bg: '#ffffff', exposure: 2 };
  assert.equal(mixLighting(from, to, 0), from);
  assert.equal(mixLighting(from, to, 1), to);
  const half = mixLighting(from, to, 0.5);
  assert.equal(half.exposure, 1.5);
  assert.match(half.bg, /^#(..)\1\1$/);
});

test('every wing has the same lighting fields as the atrium', () => {
  const fields = Object.keys(getCategoryTheme('hub').lighting).sort();
  const { categories } = JSON.parse(readFileSync('public/catalog/index.json', 'utf8'));
  for (const { id } of categories) {
    assert.notEqual(getCategoryTheme(id), getCategoryTheme('hub'), id);
    assert.deepEqual(Object.keys(getCategoryTheme(id).lighting).sort(), fields, id);
  }
});

test('the shadow box holds every corner of a turned room', () => {
  const box = { width: 40, depth: 63, height: 8.2 };
  for (const offset of [new Vector3(10, 22, 12), new Vector3(22, 11.5, 16), new Vector3(4, 24, 6)]) {
    for (let yaw = 0; yaw < 6.3; yaw += 0.4) {
      const camera = new OrthographicCamera();
      Object.assign(camera, computeShadowBox(offset, { ...box, yaw }));
      camera.updateProjectionMatrix();
      camera.position.copy(offset);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      for (const [x, y, z] of [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1, i & 2, i & 4])) {
        const corner = new Vector3(
          (x ? 0.5 : -0.5) * box.width, y ? box.height : 0, (z ? 0.5 : -0.5) * box.depth,
        ).applyAxisAngle(new Vector3(0, 1, 0), yaw).project(camera);
        for (const value of corner.toArray()) assert.ok(Math.abs(value) <= 1 + 1e-9, `${value}`);
      }
    }
  }
});
