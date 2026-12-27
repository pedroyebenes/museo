import * as THREE from 'three';

// The museum is walked without teleports. The atrium sets the coordinates of the world, each
// wing hangs behind its portal, and each author room behind a portal of its wing. Rooms
// overlap on plan, so the room manager only mounts the current one and one neighbour.

// Distance between the nave wall and the south wall of the author room.
export const PASSAGE_LENGTH = 2.2;
// Between the atrium and a wing. Both ends have leaves, which swing into the passage.
export const LOBBY_LENGTH = 3.2;

/** World placement of a room whose exit (+Z local) must face a door. */
export function computePlacement(door, roomDepth) {
  const back = door.passageLength + roomDepth / 2;
  return {
    x: door.position.x - door.normalX * back,
    z: door.position.z - door.normalZ * back,
    yaw: Math.atan2(door.normalX, door.normalZ),
  };
}

function placementOf(room) {
  const group = room?.group;
  return { x: group?.position.x ?? 0, z: group?.position.z ?? 0, yaw: group?.rotation.y ?? 0 };
}

export function localToWorld(placement, x, z) {
  const c = Math.cos(placement.yaw);
  const s = Math.sin(placement.yaw);
  return { x: placement.x + x * c + z * s, z: placement.z - x * s + z * c };
}

export function worldToLocal(placement, x, z) {
  const c = Math.cos(placement.yaw);
  const s = Math.sin(placement.yaw);
  const dx = x - placement.x;
  const dz = z - placement.z;
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

export function roomToWorld(room, x, z) {
  return localToWorld(placementOf(room), x, z);
}

export function worldToRoom(room, x, z) {
  return worldToLocal(placementOf(room), x, z);
}

export function getRoomYaw(room) {
  return placementOf(room).yaw;
}

export function roomPoseToWorld(room, pose) {
  if (!pose) return pose;
  const placement = placementOf(room);
  const p = localToWorld(placement, pose.position.x, pose.position.z);
  return {
    ...pose,
    position: new THREE.Vector3(p.x, pose.position.y, p.z),
    yaw: typeof pose.yaw === 'number' ? pose.yaw + placement.yaw : pose.yaw,
  };
}

export function segmentsToWorld(placement, segments) {
  return segments.map((s) => {
    const a = localToWorld(placement, s.ax, s.az);
    const b = localToWorld(placement, s.bx, s.bz);
    return { ax: a.x, az: a.z, bx: b.x, bz: b.z };
  });
}

/** Doors are built in the coordinates of their room. */
export function moveDoorToWorld(door, placement) {
  const p = localToWorld(placement, door.position.x, door.position.z);
  door.position.x = p.x;
  door.position.z = p.z;
  const turn = { x: 0, z: 0, yaw: placement.yaw };
  const normal = localToWorld(turn, door.normalX, door.normalZ);
  const tangent = localToWorld(turn, door.tangentX, door.tangentZ);
  door.normalX = normal.x;
  door.normalZ = normal.z;
  door.tangentX = tangent.x;
  door.tangentZ = tangent.z;
}

/** Point to go round a circular obstacle at the origin, or null when the way is clear. */
export function detourAround(radius, from, to) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length2 = dx * dx + dz * dz;
  if (length2 < 1e-6) return null;
  const s = Math.max(0, Math.min(1, -(from.x * dx + from.z * dz) / length2));
  const x = from.x + dx * s;
  const z = from.z + dz * s;
  const distance = Math.hypot(x, z);
  if (distance >= radius) return null;
  // Straight through the middle either side will do.
  const length = Math.sqrt(length2);
  const [ux, uz] = distance > 1e-3 ? [x / distance, z / distance] : [-dz / length, dx / length];
  return { x: ux * radius * 1.25, z: uz * radius * 1.25 };
}

/** `n`: metres in front of the door (negative once inside the passage). `t`: sideways. */
export function doorCoordinates(door, position) {
  const dx = position.x - door.position.x;
  const dz = position.z - door.position.z;
  return {
    n: dx * door.normalX + dz * door.normalZ,
    t: dx * door.tangentX + dz * door.tangentZ,
  };
}

export function doorPoint(door, n, t = 0) {
  return {
    x: door.position.x + door.normalX * n + door.tangentX * t,
    z: door.position.z + door.normalZ * n + door.tangentZ * t,
  };
}

export function doorwaySegment(door, n) {
  const a = doorPoint(door, n, -door.width / 2);
  const b = doorPoint(door, n, door.width / 2);
  return { ax: a.x, az: a.z, bx: b.x, bz: b.z };
}

export function passageSegments(door) {
  return [-1, 1].map((dir) => {
    const a = doorPoint(door, 0, (dir * door.width) / 2);
    const b = doorPoint(door, -door.passageLength, (dir * door.width) / 2);
    return { ax: a.x, az: a.z, bx: b.x, bz: b.z };
  });
}
