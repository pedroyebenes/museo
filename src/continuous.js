import * as THREE from 'three';

// Wings are walked without teleports: each author room hangs behind its own portal, in the
// coordinate system of the nave. Neighbouring rooms overlap on plan (they are wider than
// the bays), so the room manager only ever mounts one of them at a time.

// Distance between the nave wall and the south wall of the author room.
export const PASSAGE_LENGTH = 2.2;

/** World placement of an author room whose exit (+Z local) must face the nave. */
export function computeAuthorPlacement(door, roomDepth, passageLength = PASSAGE_LENGTH) {
  const back = passageLength + roomDepth / 2;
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

export function passageSegments(door, passageLength = PASSAGE_LENGTH) {
  return [-1, 1].map((dir) => {
    const a = doorPoint(door, 0, (dir * door.width) / 2);
    const b = doorPoint(door, -passageLength, (dir * door.width) / 2);
    return { ax: a.x, az: a.z, bx: b.x, bz: b.z };
  });
}
