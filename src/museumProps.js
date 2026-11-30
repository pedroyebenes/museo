import * as THREE from 'three';
import { getSoftShadowTexture } from './materials.js';

/**
 * Classic museum gallery bench (walnut frame, tufted cognac leather seat, baked contact shadow).
 * Returns { group, colliderSegments }.
 */
export function createMuseumBench({
  length = 2.3,
  depth = 0.72,
  height = 0.46,
  materials,
  x = 0,
  z = 0,
  rotationY = 0,
} = {}) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotationY;

  const walnutMat = materials.walnutMat;
  const leatherMat = materials.leatherMat;
  const brassMat = materials.brassMat || materials.trimMat;

  const legH = height - 0.11;
  const legW = 0.065;
  const legGeo = new THREE.BoxGeometry(legW, legH, legW);
  const footGeo = new THREE.BoxGeometry(legW + 0.012, 0.04, legW + 0.012);

  const legX = length / 2 - 0.16;
  const legZ = depth / 2 - 0.1;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, walnutMat);
      leg.position.set(sx * legX, legH / 2, sz * legZ);
      leg.castShadow = true;
      leg.receiveShadow = true;
      group.add(leg);

      const foot = new THREE.Mesh(footGeo, brassMat);
      foot.position.set(sx * legX, 0.02, sz * legZ);
      group.add(foot);
    }
  }

  // Apron frame + cross stretchers
  const longRailGeo = new THREE.BoxGeometry(length - 0.24, 0.06, 0.045);
  for (const sz of [-1, 1]) {
    const rail = new THREE.Mesh(longRailGeo, walnutMat);
    rail.position.set(0, legH - 0.03, sz * legZ);
    rail.castShadow = true;
    group.add(rail);
  }
  const shortRailGeo = new THREE.BoxGeometry(0.045, 0.06, depth - 0.16);
  for (const sx of [-1, 1]) {
    const sRail = new THREE.Mesh(shortRailGeo, walnutMat);
    sRail.position.set(sx * legX, legH - 0.03, 0);
    sRail.castShadow = true;
    group.add(sRail);
  }

  // Base wooden seat plinth
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(length, 0.04, depth),
    walnutMat,
  );
  plinth.position.y = legH + 0.02;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // Segmented leather cushions
  const pads = 3;
  const padGap = 0.018;
  const padW = (length - 0.04 - padGap * (pads - 1)) / pads;
  const padGeo = new THREE.BoxGeometry(padW, 0.075, depth - 0.04);
  for (let i = 0; i < pads; i++) {
    const px = -length / 2 + 0.02 + padW / 2 + i * (padW + padGap);
    const pad = new THREE.Mesh(padGeo, leatherMat);
    pad.position.set(px, legH + 0.075, 0);
    pad.castShadow = true;
    pad.receiveShadow = true;
    group.add(pad);
  }

  // Soft baked floor contact shadow
  const shadowMat = new THREE.MeshBasicMaterial({
    map: getSoftShadowTexture(),
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(length + 0.55, depth + 0.5),
    shadowMat,
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.006;
  group.add(shadow);

  const colliderSegments = makeBoxColliderSegments(
    x,
    z,
    length / 2 + 0.06,
    depth / 2 + 0.06,
    rotationY,
  );

  return { group, colliderSegments };
}

/**
 * Monumental travertine plinth + brushed brass armillary sphere + 4 perimeter benches
 * for the Gran Atrio centerpiece.
 */
export function createArmillaryCenterpiece({ materials }) {
  const group = new THREE.Group();
  group.name = 'hall:armillary-centerpiece';

  const travMat = materials.limestoneMat;
  const columnMat = materials.columnMat;
  const brassMat = materials.brassMat || materials.trimMat;
  const bronzeMat = materials.darkBronzeMat;

  // Stepped circular travertine & marble pedestal
  const step1 = new THREE.Mesh(new THREE.CylinderGeometry(1.58, 1.66, 0.14, 48), travMat);
  step1.position.y = 0.07;
  step1.receiveShadow = true;
  step1.castShadow = true;
  group.add(step1);

  const step2 = new THREE.Mesh(new THREE.CylinderGeometry(1.16, 1.24, 0.16, 48), columnMat);
  step2.position.y = 0.22;
  step2.receiveShadow = true;
  step2.castShadow = true;
  group.add(step2);

  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.66, 0.82, 40), columnMat);
  drum.position.y = 0.71;
  drum.castShadow = true;
  drum.receiveShadow = true;
  group.add(drum);

  const capRing = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.62, 0.12, 40), travMat);
  capRing.position.y = 1.18;
  capRing.castShadow = true;
  group.add(capRing);

  const brassCollar = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.022, 10, 48), brassMat);
  brassCollar.rotation.x = Math.PI / 2;
  brassCollar.position.y = 1.24;
  group.add(brassCollar);

  // Brass armillary sphere
  const sphereGroup = new THREE.Group();
  sphereGroup.position.set(0, 2.26, 0);

  const cradle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 0.34, 16), bronzeMat);
  cradle.position.y = -0.9;
  sphereGroup.add(cradle);

  const outerMeridian = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.026, 12, 72), brassMat);
  outerMeridian.castShadow = true;
  sphereGroup.add(outerMeridian);

  const horizon = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.022, 10, 72), bronzeMat);
  horizon.rotation.x = Math.PI / 2;
  horizon.castShadow = true;
  sphereGroup.add(horizon);

  const tilted = new THREE.Group();
  tilted.rotation.z = -0.41;

  const equator = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.016, 10, 64), brassMat);
  equator.rotation.x = Math.PI / 2;
  tilted.add(equator);

  const colure = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.015, 10, 64), brassMat);
  colure.rotation.y = Math.PI / 2;
  tilted.add(colure);

  for (const yOff of [-0.39, 0.39]) {
    const r = Math.sqrt(0.78 * 0.78 - yOff * yOff);
    const tropic = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012, 8, 56), brassMat);
    tropic.rotation.x = Math.PI / 2;
    tropic.position.y = yOff;
    tilted.add(tropic);
  }

  const ecliptic = new THREE.Mesh(new THREE.CylinderGeometry(0.79, 0.79, 0.09, 56, 1, true), brassMat);
  ecliptic.rotation.x = 0.41;
  ecliptic.material = brassMat;
  tilted.add(ecliptic);

  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.76, 12), bronzeMat);
  tilted.add(spindle);

  const sunOrb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 18), brassMat);
  sunOrb.castShadow = true;
  tilted.add(sunOrb);

  sphereGroup.add(tilted);
  group.add(sphereGroup);

  // Soft floor contact shadow under central pedestal
  const shadowMat = new THREE.MeshBasicMaterial({
    map: getSoftShadowTexture(),
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const baseShadow = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4), shadowMat);
  baseShadow.rotation.x = -Math.PI / 2;
  baseShadow.position.y = 0.006;
  group.add(baseShadow);

  const colliderSegments = makeOctagonColliderSegments(0, 0, 1.72);

  // 4 benches arranged diagonally around the centerpiece so pathways to portals remain wide open
  const benchRadius = 3.25;
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4;
    const bx = Math.sin(angle) * benchRadius;
    const bz = -Math.cos(angle) * benchRadius;
    const bench = createMuseumBench({
      length: 1.9,
      depth: 0.66,
      materials,
      x: bx,
      z: bz,
      rotationY: -angle,
    });
    group.add(bench.group);
    colliderSegments.push(...bench.colliderSegments);
  }

  return { group, colliderSegments };
}

/**
 * Suspended dark bronze track lighting rail with cylindrical spotlights aimed at each painting slot.
 */
export function createWallTrackLighting(
  group,
  { axis, fixed, normalIn, length, height, slots, materials },
) {
  if (!slots || slots.length === 0) return;
  const bronzeMat = materials.darkBronzeMat;
  const brassMat = materials.brassMat || materials.trimMat;

  const railOffset = 1.15;
  const railY = height - 0.38;
  const railLen = Math.max(1.2, length - 1.4);

  const railGeo =
    axis === 'x'
      ? new THREE.BoxGeometry(railLen, 0.045, 0.045)
      : new THREE.BoxGeometry(0.045, 0.045, railLen);
  const rail = new THREE.Mesh(railGeo, bronzeMat);
  if (axis === 'x') {
    rail.position.set(0, railY, fixed + normalIn.z * railOffset);
  } else {
    rail.position.set(fixed + normalIn.x * railOffset, railY, 0);
  }
  group.add(rail);

  // Suspension stems from ceiling to rail
  const stemCount = railLen > 6 ? 3 : 2;
  for (let i = 0; i < stemCount; i++) {
    const t = stemCount === 1 ? 0 : -railLen * 0.42 + (i / (stemCount - 1)) * (railLen * 0.84);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.38, 8), bronzeMat);
    if (axis === 'x') {
      stem.position.set(t, railY + 0.19, fixed + normalIn.z * railOffset);
    } else {
      stem.position.set(fixed + normalIn.x * railOffset, railY + 0.19, t);
    }
    group.add(stem);
  }

  // One fixture aimed at each painting slot on this wall
  const bodyGeo = new THREE.CylinderGeometry(0.048, 0.055, 0.18, 12);
  const lensGeo = new THREE.CircleGeometry(0.042, 12);
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff4d6 });
  lensMat.userData.shared = false;

  for (const slot of slots) {
    const along = axis === 'x' ? slot.position.x : slot.position.z;
    const fxPos =
      axis === 'x'
        ? new THREE.Vector3(along, railY - 0.06, fixed + normalIn.z * railOffset)
        : new THREE.Vector3(fixed + normalIn.x * railOffset, railY - 0.06, along);

    const fixture = new THREE.Group();
    fixture.position.copy(fxPos);
    fixture.lookAt(slot.position);

    const can = new THREE.Mesh(bodyGeo, bronzeMat);
    can.rotation.x = Math.PI / 2;
    fixture.add(can);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.006, 6, 14), brassMat);
    ring.position.z = 0.088;
    fixture.add(ring);

    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.position.z = 0.091;
    fixture.add(lens);

    group.add(fixture);
  }
}

function makeBoxColliderSegments(cx, cz, halfW, halfD, rotY) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const local = [
    [-halfW, -halfD],
    [halfW, -halfD],
    [halfW, halfD],
    [-halfW, halfD],
  ];
  const world = local.map(([lx, lz]) => ({
    x: cx + lx * cos + lz * sin,
    z: cz - lx * sin + lz * cos,
  }));
  return [0, 1, 2, 3].map((i) => {
    const a = world[i];
    const b = world[(i + 1) % 4];
    return { ax: a.x, az: a.z, bx: b.x, bz: b.z };
  });
}

function makeOctagonColliderSegments(cx, cz, radius) {
  const segs = [];
  const sides = 8;
  for (let i = 0; i < sides; i++) {
    const a1 = (i / sides) * Math.PI * 2;
    const a2 = ((i + 1) / sides) * Math.PI * 2;
    segs.push({
      ax: cx + Math.sin(a1) * radius,
      az: cz - Math.cos(a1) * radius,
      bx: cx + Math.sin(a2) * radius,
      bz: cz - Math.cos(a2) * radius,
    });
  }
  return segs;
}
