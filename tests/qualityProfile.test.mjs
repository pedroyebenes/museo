import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAdaptiveQualityMonitor,
  getQualityProfile,
  normalizeQualityMode,
  setQualityMode,
  stepDownAutoQuality,
  stepUpAutoQuality,
} from '../src/qualityProfile.js';

test('normalizeQualityMode handles Spanish and English names', () => {
  assert.equal(normalizeQualityMode('alta'), 'high');
  assert.equal(normalizeQualityMode('MEDIA'), 'medium');
  assert.equal(normalizeQualityMode('baja'), 'low');
  assert.equal(normalizeQualityMode('auto'), 'auto');
  assert.equal(normalizeQualityMode('ultra'), null);
});

test('stepDownAutoQuality and stepUpAutoQuality round-trip when autoAdjusted', () => {
  setQualityMode('auto', { persist: false });
  const initialTier = getQualityProfile().tier;
  assert.equal(getQualityProfile().autoAdjusted, false);

  // If environment classifies as medium or high, stepping down lowers tier or dprScale
  const down = stepDownAutoQuality();
  assert.equal(down.stepped, true);
  assert.equal(getQualityProfile().autoAdjusted, true);

  const up = stepUpAutoQuality();
  assert.equal(up.stepped, true);
  assert.equal(getQualityProfile().tier, initialTier);
  assert.equal(getQualityProfile().autoAdjusted, false);
});

test('adaptive monitor triggers on ultra-low FPS (>250ms frames) and recovers with hysteresis', () => {
  const downs = [];
  const ups = [];
  const monitor = createAdaptiveQualityMonitor({
    onStepDown: (e) => downs.push(e),
    onStepUp: (e) => ups.push(e),
    bootGraceMs: 0,
    roomGraceMs: 0,
    stepCooldownMs: 0,
    stepUpCooldownMs: 0,
    windowMs: 500,
    consecutiveHighWindows: 2,
  });

  // Severe ultra-low FPS (~2 FPS, 500 ms per frame — previously dropped!)
  monitor.sample(500, { active: true, isAuto: true, currentTier: 'high', now: 1000 });
  monitor.sample(500, { active: true, isAuto: true, currentTier: 'high', now: 1500 });
  monitor.sample(500, { active: true, isAuto: true, currentTier: 'high', now: 2000 });
  assert.equal(downs.length, 1);
  assert.equal(downs[0].severe, true);

  // Sustained high FPS triggers step-up recovery when autoAdjusted is true
  let t = 3000;
  for (let i = 0; i < 80; i++) {
    t += 16;
    monitor.sample(16, {
      active: true,
      isAuto: true,
      autoAdjusted: true,
      currentTier: 'medium',
      now: t,
    });
  }
  assert.equal(ups.length, 1);
});
