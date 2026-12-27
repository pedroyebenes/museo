import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Extrudes a closed 2D profile [u, z] around a rectangular opening (innerW x innerH)
 * with exact 45-degree mitered corners and crisp face-step normals.
 */
export function createMiteredFrameGeometry(innerW, innerH, profilePts) {
  const hw = innerW * 0.5;
  const hh = innerH * 0.5;
  const nPts = profilePts.length;

  const corners = [
    [-hw, -hh, -1, -1], // bottom-left
    [hw, -hh, 1, -1],   // bottom-right
    [hw, hh, 1, 1],     // top-right
    [-hw, hh, -1, 1],   // top-left
  ];

  const positions = [];
  const uvs = [];
  const indices = [];
  let vertOffset = 0;

  // Perimeter arc distance per profile step for continuous molding UVs
  const profV = [0];
  for (let p = 0; p < nPts; p++) {
    const a = profilePts[p];
    const b = profilePts[(p + 1) % nPts];
    profV.push(profV[p] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const totalV = Math.max(1e-4, profV[nPts]);

  for (let side = 0; side < 4; side++) {
    const c0 = corners[side];
    const c1 = corners[(side + 1) % 4];
    const sideLen = side % 2 === 0 ? innerW : innerH;

    for (let p = 0; p < nPts; p++) {
      const p0 = profilePts[p];
      const p1 = profilePts[(p + 1) % nPts];

      const v00 = [c0[0] + c0[2] * p0[0], c0[1] + c0[3] * p0[0], p0[1]];
      const v01 = [c1[0] + c1[2] * p0[0], c1[1] + c1[3] * p0[0], p0[1]];
      const v11 = [c1[0] + c1[2] * p1[0], c1[1] + c1[3] * p1[0], p1[1]];
      const v10 = [c0[0] + c0[2] * p1[0], c0[1] + c0[3] * p1[0], p1[1]];

      positions.push(...v00, ...v01, ...v11, ...v10);
      const uScale = Math.max(1, sideLen);
      const vp0 = profV[p] / totalV;
      const vp1 = profV[p + 1] / totalV;
      uvs.push(0, vp0, uScale, vp0, uScale, vp1, 0, vp1);
      indices.push(
        vertOffset,
        vertOffset + 1,
        vertOffset + 2,
        vertOffset,
        vertOffset + 2,
        vertOffset + 3,
      );
      vertOffset += 4;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Coordinates are local to the wall (+Z into the room). Profiles run from
// the back of the opening outwards, then return along the visible face.
export function moulding(width, height, breadth, depth, simple = false) {
  const section = simple
    ? [[0, 0], [1, 0], [1, .75], [.75, 1], [.2, 1], [0, .7]]
    : [[0, 0], [1, 0], [1, .52], [.84, .91], [.68, 1], [.5, .82],
        [.39, .51], [.22, .39], [.14, .61], [0, .61]];
  return createMiteredFrameGeometry(width, height,
    section.map(([u, z]) => [u * breadth, z * depth]));
}

// Combine static details by finish. Hinges, signs, hitboxes and streamed
// assets stay independent. All source geometries here belong to this batch.
export class TrimBatch {
  parts = new Map();

  add(material, geometry, x = 0, y = 0, z = 0) {
    if (!this.parts.has(material)) this.parts.set(material, []);
    this.parts.get(material).push(geometry.translate(x, y, z));
  }

  box(material, w, h, d, x, y, z, angle = 0) {
    this.add(material, new THREE.BoxGeometry(w, h, d).rotateZ(angle), x, y, z);
  }

  frame(material, w, h, breadth, depth, x, y, z, simple = false) {
    this.add(material, moulding(w, h, breadth, depth, simple), x, y, z);
  }

  finish(parent, name, position, yaw = 0) {
    const group = new THREE.Group();
    group.name = name;
    if (position) group.position.copy(position);
    group.rotation.y = yaw;
    for (const [material, parts] of this.parts) {
      let geo;
      if (parts.length === 1) {
        geo = parts[0];
      } else {
        geo = mergeGeometries(parts, false);
        for (const geometry of parts) geometry.dispose();
      }
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.parts.clear();
    parent.add(group);
    return group;
  }
}

// Vertical section swept the length of a wall. UVs follow metres instead
// of stretching one tile of limestone over the entire length of a gallery.
function rail(length, section) {
  const p = [], uv = [], indices = [];
  let distance = 0;
  for (let i = 1; i < section.length; i++) {
    const [y0, z0] = section[i - 1];
    const [y1, z1] = section[i];
    const next = distance + Math.hypot(y1 - y0, z1 - z0);
    const k = p.length / 3;
    const r = length / 2;
    p.push(-r, y0, z0, r, y0, z0, r, y1, z1, -r, y1, z1);
    uv.push(0, distance, length, distance, length, next, 0, next);
    indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
    distance = next;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function addCornice(parent, mats, origin, yaw, length, height) {
  const batch = new TrimBatch();
  const simple = mats.categoryPalette?.joinery;
  batch.add(mats.limestoneMat, rail(length, simple
    ? [[-.23, 0], [-.23, .065], [-.09, .065], [-.09, .135], [0, .135]]
    : [[-.3, 0], [-.3, .054], [-.274, .068], [-.241, .068], [-.223, .044],
        [-.197, .044], [-.175, .077], [-.14, .091], [-.106, .119],
        [-.082, .176], [-.034, .176], [-.034, .205], [0, .205]]), 0, height);
  batch.box(mats.trimMat, length, .021, .088, 0, height - (simple ? .12 : .244), .044);
  batch.finish(parent, 'cornice', origin, yaw);
}

// Vertex shading softens the transition below the cornice and above the dado.
// The same vertical coordinates are used on lintels, even across a doorway.
export function plaster(width, bottom, top, dado, offsetU, tile = 1.6) {
  const rows = [[dado, .56], [dado + .12, .83], [dado + .38, 1],
    [top - .84, 1], [top - .38, .79], [top - .21, .5], [top, .45]];
  const levels = rows.filter(([y]) => y > bottom);
  const i = rows.length - levels.length;
  const [a, ca] = rows[i - 1];
  const [b, cb] = rows[i];
  levels.unshift([bottom, THREE.MathUtils.lerp(ca, cb, (bottom - a) / (b - a))]);
  const geo = new THREE.PlaneGeometry(width, top - bottom, 1, levels.length - 1);
  const { position, uv } = geo.attributes;
  const colors = [];
  for (const [row, [y, shade]] of levels.reverse().entries()) {
    for (const side of [0, 1]) {
      const k = row * 2 + side;
      position.setY(k, y - (top + bottom) / 2);
      uv.setXY(k, offsetU + side * width / tile, (y - dado) / tile);
      colors.push(shade, shade, shade);
    }
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

export function addWallBay(parent, mats, origin, yaw, width, height, dado, offsetU, margin = .1) {
  const batch = new TrimBatch();
  const stone = mats.wainscotMat;
  const simple = mats.categoryPalette?.joinery;
  const lower = new THREE.PlaneGeometry(width, dado);
  const uv = lower.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, offsetU + uv.getX(i) * width / 1.6);
  batch.add(stone, lower, 0, dado / 2);
  batch.add(mats.plasterMat || mats.wallMat, plaster(width, dado, height, dado, offsetU),
    0, (height + dado) / 2);
  batch.add(mats.baseboardMat, rail(width,
    [[0, .046], [.125, .046], [.14, .054], [.158, .054], [.18, .029], [.18, 0]]));
  batch.add(stone, rail(width,
    [[-.062, 0], [-.062, .022], [-.036, .035], [-.026, .046],
      [.012, .046], [.034, .036], [.045, .036], [.045, 0]]), 0, dado);
  batch.box(mats.trimMat, width, .018, .008, 0, dado, .047);
  const span = width - 2 * margin;
  const count = Math.max(1, Math.round(span / 1.25));
  const pitch = span / count;
  if (pitch > .45) {
    for (let i = 0; i < count; i++) {
      const x = (i + .5 - count / 2) * pitch;
      const y = (dado + .12) / 2;
      batch.frame(stone, pitch - .19, dado - .44, .047, .025, x, y, -.001, simple);
      if (!simple) batch.frame(stone, pitch - .255, dado - .505, .012, .012, x, y, -.001, true);
    }
  }
  return batch.finish(parent, 'wall-bay', origin, yaw);
}

// Shallow coffers around a laylight, clear of the suspended lighting rails.
export function addLaylightSurround(parent, mats, width, depth, wellW, wellD, height) {
  const b = new TrimBatch();
  const simple = mats.categoryPalette?.joinery;
  const stone = mats.limestoneMat;
  b.frame(stone, wellW, wellD, .165, .125, 0, 0, -.002, simple);
  b.frame(mats.trimMat, wellW + .34, wellD + .34, .024, .027, 0, 0, -.002, true);
  const mx = (width - wellW) / 2;
  const mz = (depth - wellD) / 2;
  function row(span, margin, center, transverse) {
    const n = Math.max(1, Math.round(span / 1.65));
    const pitch = span / n;
    for (let i = 0; i < n; i++) {
      const along = (i + .5 - n / 2) * pitch;
      const w = transverse ? pitch - .26 : margin - .72;
      const h = transverse ? margin - .72 : pitch - .26;
      const x = transverse ? along : center;
      const y = transverse ? center : along;
      b.frame(stone, w, h, .086, .071, x, y, -.002, simple);
      if (!simple) {
        b.frame(mats.columnMat, w - .12, h - .12, .036, .032, x, y, -.002, true);
      }
    }
  }
  for (const dir of [-1, 1]) {
    row(width - .52, mz, dir * (wellD + mz) / 2, true);
    row(wellD + .36, mx, dir * (wellW + mx) / 2, false);
  }
  b.finish(parent, 'laylight-surround', new THREE.Vector3(0, height, 0)).rotation.x = Math.PI / 2;
}

// Leaded border panes with small brass intersections. The center stays open.
export function addGlazing(parent, mats, w, d, y, nx, nz) {
  const b = new TrimBatch();
  const metal = mats.darkBronzeMat;
  const border = .23;
  b.frame(metal, w - 2 * border, d - 2 * border, .023, .035, 0, 0, 0, true);
  for (let i = 1; i < nx; i++) {
    const x = w * (i / nx - .5);
    b.box(metal, .04, d, .056, x, 0, .026);
    for (let j = 1; j < nz; j++) {
      b.box(mats.trimMat, .11, .11, .032, x, d * (j / nz - .5), .064, Math.PI / 4);
    }
  }
  for (let j = 1; j < nz; j++) {
    b.box(metal, w, .04, .048, 0, d * (j / nz - .5), .025);
  }
  b.finish(parent, 'glazing', new THREE.Vector3(0, y - .005, 0)).rotation.x = Math.PI / 2;
}

// Sample the actual roof profile at each corner of each stepped recess.
// Adjacent cells share the same boundary curve and UV coordinates.
export function cofferedSurface(uStops, vStops, project, compact = false) {
  const edge = compact ? [0, .068, .11, .16] : [0, .052, .073, .098, .12, .15, .175];
  const depths = compact ? [0, 0, .09, .12] : [0, 0, .065, .065, .043, .115, .135];
  const shades = compact ? [1, 1, .52, .87] : [1, 1, .62, .83, 1, .54, .87];
  const grid = [...edge, .5, ...edge.map(t => 1 - t).reverse()];
  const positions = [], uv = [], colors = [], indices = [];
  const n = grid.length;
  for (let row = 1; row < vStops.length; row++) {
    for (let col = 1; col < uStops.length; col++) {
      const first = positions.length / 3;
      for (let j = 0; j < n; j++) {
        const v = THREE.MathUtils.lerp(vStops[row - 1], vStops[row], grid[j]);
        for (let i = 0; i < n; i++) {
          const u = THREE.MathUtils.lerp(uStops[col - 1], uStops[col], grid[i]);
          const step = Math.min(i, j, n - 1 - i, n - 1 - j, edge.length - 1);
          positions.push(...project(u, v, depths[step]));
          uv.push(col - 1 + grid[i], row - 1 + grid[j]);
          const shade = shades[step];
          colors.push(shade, shade, shade);
          if (!i || !j) continue;
          const k = first + j * n + i;
          indices.push(k - n - 1, k - n, k, k - n - 1, k, k - 1);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Only batch fixed architecture. Keep moving leaves, interactive surfaces,
// signs, and asynchronously mounted models in their own local coordinate systems.
export function batchArchitecture(root) {
  const fixed = new Set([
    'wall-bay',
    'cornice',
    'pilaster',
    'portal-surround',
    'wall-relief',
    'clerestory',
    'niche',
    'entablature',
    'oculus',
    'glazing',
    'laylight-surround',
    'lunette',
    'floor-inlay',
    'marble-inlays',
    'static-arch',
    'track-rails',
  ]);
  const batch = new TrimBatch();
  const matReceivesShadow = new Map();
  const sources = [];
  const candidateContainers = new Set();
  const seenGeos = new Set();
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const transform = new THREE.Matrix4();
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.parent || !fixed.has(obj.parent.name)) return;
    transform.multiplyMatrices(inverse, obj.matrixWorld);
    let geo = obj.geometry;
    if (geo.userData?.shared || seenGeos.has(geo)) {
      geo = geo.clone();
      geo.userData = {};
    } else {
      seenGeos.add(geo);
    }
    geo.applyMatrix4(transform);
    batch.add(obj.material, geo);
    if (obj.receiveShadow) matReceivesShadow.set(obj.material, true);
    else if (!matReceivesShadow.has(obj.material)) matReceivesShadow.set(obj.material, false);
    sources.push(obj);
    candidateContainers.add(obj.parent);
  });
  for (const mesh of sources) mesh.removeFromParent();

  // Prune now-empty fixed batch containers so scene traversal stays lean
  let pruned = true;
  while (pruned) {
    pruned = false;
    for (const grp of candidateContainers) {
      if (grp.parent && grp.children.length === 0 && fixed.has(grp.name)) {
        const parent = grp.parent;
        grp.removeFromParent();
        candidateContainers.delete(grp);
        if (fixed.has(parent.name)) candidateContainers.add(parent);
        pruned = true;
      }
    }
  }

  const arch = batch.finish(root, 'architecture');
  // Luminous skylights and overhead ceilings never receive downward directional shadows
  arch.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if (
      matReceivesShadow.get(obj.material) === false ||
      (obj.material.emissiveIntensity && obj.material.emissiveIntensity > 0.5)
    ) {
      obj.receiveShadow = false;
    }
  });
  freezeStaticObject(arch);
  return arch;
}

let hiddenHitboxMat = null;

export function getHiddenHitboxMaterial() {
  if (!hiddenHitboxMat) {
    hiddenHitboxMat = new THREE.MeshBasicMaterial({ visible: false });
    hiddenHitboxMat.userData.shared = true;
  }
  return hiddenHitboxMat;
}

export function freezeStaticObject(root) {
  if (!root) return;
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
  });
}

export function freezeStaticRoom(root, doorControllers = []) {
  if (!root) return;
  const dynamic = new Set();
  for (const c of doorControllers || []) {
    if (c.leftHinge) dynamic.add(c.leftHinge);
    if (c.rightHinge) dynamic.add(c.rightHinge);
    if (c.interior) dynamic.add(c.interior);
  }
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (obj === root || dynamic.has(obj) || obj.userData?.dynamicAnim) return;
    // Keep animated hinge and kinetic prop subtrees unfrozen
    let p = obj.parent;
    while (p && p !== root) {
      if (dynamic.has(p) || p.userData?.dynamicAnim) return;
      p = p.parent;
    }
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
  });
}

// Edge shading is stored on the floor vertices. Extra subdivisions are
// concentrated by the skirting boards, irrespective of the room length.
export function addRectangularFloor(parent, mats, width, depth, tile, gallery = false) {
  const geo = new THREE.PlaneGeometry(width, depth, 5, 5);
  const { position, uv } = geo.attributes;
  const shades = [.32, .75, 1, 1, .75, .32];
  const colors = [];
  const stops = r => [-r, -r + .16, -r + .78, r - .78, r - .16, r];
  const xs = stops(width / 2);
  const ys = stops(depth / 2).reverse();
  for (let i = 0; i < position.count; i++) {
    const ix = i % 6, iy = Math.floor(i / 6);
    position.setXY(i, xs[ix], ys[iy]);
    uv.setXY(i, (xs[ix] + width / 2) / tile, (ys[iy] + depth / 2) / tile);
    const shade = shades[ix] * shades[iy];
    colors.push(shade, shade, shade);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mat = mats.floorMat.clone();
  mat.vertexColors = true;
  mat.userData = { shared: false };
  const floor = new THREE.Mesh(geo, mat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  parent.add(floor);

  const border = new TrimBatch();
  const w = gallery ? width * .7 : width - .99;
  const d = depth - (gallery ? 4.65 : .99);
  const band = gallery ? .145 : .072;
  const edge = gallery ? .026 : .013;
  const inlay = gallery ? mats.baseboardMat : mats.walnutDarkMat;
  for (const [offset, thickness, finish] of [
    [0, edge, mats.trimMat], [edge, band, inlay], [edge + band, edge, mats.trimMat],
  ]) {
    border.add(finish, createMiteredFrameGeometry(w + offset * 2, d + offset * 2,
      [[0, 0], [thickness, 0], [thickness, .004], [0, .004]]));
  }
  if (gallery) {
    for (const sign of [-1, 1]) {
      const x = sign * (w + band + 2 * edge) / 2;
      for (let i = 0; i < Math.round(d / 2.4); i++) {
        const y = (i - (Math.round(d / 2.4) - 1) / 2) * 2.4;
        border.box(mats.trimMat, .088, .088, .002, x, y, .005, Math.PI / 4);
      }
    }
  }
  border.finish(parent, 'floor-inlay').rotation.x = -Math.PI / 2;
  return floor;
}
