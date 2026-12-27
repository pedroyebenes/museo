import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSAGE_LENGTH,
  computePlacement,
  detourAround,
  doorCoordinates,
  doorPoint,
  localToWorld,
  moveDoorToWorld,
  segmentsToWorld,
  worldToLocal,
} from '../src/continuous.js';

function makeDoor(x, z, yaw) {
  return {
    position: { x, z },
    normalX: Math.sin(yaw),
    normalZ: Math.cos(yaw),
    tangentX: Math.cos(yaw),
    tangentZ: -Math.sin(yaw),
    width: 2,
    passageLength: PASSAGE_LENGTH,
  };
}

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

for (const [side, door] of [
  ['oeste', makeDoor(-5.6, 7.2, Math.PI / 2)],
  ['este', makeDoor(5.6, -3, -Math.PI / 2)],
]) {
  test(`la salida de la sala queda tras su puerta (${side})`, () => {
    const depth = 9.4;
    const placement = computePlacement(door, depth);
    const exit = localToWorld(placement, 0, depth / 2);
    const coords = doorCoordinates(door, exit);
    near(coords.n, -PASSAGE_LENGTH);
    near(coords.t, 0);
    // El fondo de la sala se aleja de la nave.
    near(doorCoordinates(door, localToWorld(placement, 0, -depth / 2)).n, -PASSAGE_LENGTH - depth);
  });

  test(`local y mundo son inversos (${side})`, () => {
    const placement = computePlacement(door, 7);
    const world = localToWorld(placement, 1.3, -2.1);
    const local = worldToLocal(placement, world.x, world.z);
    near(local.x, 1.3);
    near(local.z, -2.1);
  });

  test(`doorPoint invierte doorCoordinates (${side})`, () => {
    const coords = doorCoordinates(door, doorPoint(door, 1.7, -0.4));
    near(coords.n, 1.7);
    near(coords.t, -0.4);
  });
}

test('los segmentos conservan su longitud', () => {
  const placement = { x: 3, z: -8, yaw: Math.PI / 2 };
  const [s] = segmentsToWorld(placement, [{ ax: -2, az: 1, bx: 4, bz: 1 }]);
  near(Math.hypot(s.bx - s.ax, s.bz - s.az), 6);
});

test('una puerta movida al mundo conserva sus coordenadas', () => {
  const placement = { x: 11, z: -7, yaw: 0.9 };
  const door = makeDoor(-5.6, 7.2, Math.PI / 2);
  const local = doorPoint(door, 1.7, -0.4);
  moveDoorToWorld(door, placement);
  const coords = doorCoordinates(door, localToWorld(placement, local.x, local.z));
  near(coords.n, 1.7);
  near(coords.t, -0.4);
});

test('el paseo rodea la esfera solo si le corta el paso', () => {
  assert.equal(detourAround(2.4, { x: 5, z: 9 }, { x: 5, z: -9 }), null);
  for (const from of [{ x: 0, z: 9.9 }, { x: 1, z: 9.9 }, { x: -1, z: 9.9 }]) {
    const to = { x: 0, z: -11.7 };
    const via = detourAround(2.4, from, to);
    assert.equal(detourAround(2.4, from, via), null);
    assert.equal(detourAround(2.4, via, to), null);
  }
});
