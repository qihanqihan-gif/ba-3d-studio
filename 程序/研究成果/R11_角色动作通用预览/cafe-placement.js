// The editable floor of R11's window set leaves space for the rear counter.
// These metre coordinates describe our set and the existing v1 layout format.
export const FLOOR = {minX:-2.75, maxX:2.75, minZ:-1.5, maxZ:1.5, step:0.25};
export const ANCHOR_LIMITS = {x:2, z:1.25, yaw:180};

export function snap(value) {
  return Math.round(value / FLOOR.step) * FLOOR.step;
}

// Measure once, before attaching a donor, particle effects or a visiting actor.
// Store the offset from the furniture's pivot, which need not be its centre.
export function measureFootprint(furniture, world) {
  world.updateWorldMatrix(true, true);
  furniture.updateMatrixWorld(true);
  const toRoom = world.matrixWorld.clone().invert();
  const point = world.position.clone();
  const bounds = {minX:Infinity, maxX:-Infinity, minY:Infinity, maxY:-Infinity, minZ:Infinity, maxZ:-Infinity};
  furniture.traverseVisible(mesh => {
    if (!mesh.isMesh || !mesh.geometry.attributes.position) return;
    const transform = toRoom.clone().multiply(mesh.matrixWorld);
    const geometry = mesh.geometry;
    const count = geometry.index?.count ?? geometry.attributes.position.count;
    const start = geometry.drawRange.start;
    const end = Math.min(count, start + geometry.drawRange.count);
    const visited = new Set();
    for (let i = start; i < end; i++) {
      const vertex = geometry.index ? geometry.index.getX(i) : i;
      if (visited.has(vertex)) continue;
      visited.add(vertex);
      mesh.getVertexPosition(vertex, point).applyMatrix4(transform);
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) continue;
      bounds.minX = Math.min(bounds.minX, point.x);
      bounds.maxX = Math.max(bounds.maxX, point.x);
      bounds.minY = Math.min(bounds.minY, point.y);
      bounds.maxY = Math.max(bounds.maxY, point.y);
      bounds.minZ = Math.min(bounds.minZ, point.z);
      bounds.maxZ = Math.max(bounds.maxZ, point.z);
    }
  });
  return bounds.maxX > bounds.minX && bounds.maxZ > bounds.minZ ? bounds : null;
}

export function corners(row, bounds) {
  const yaw = row.yaw * Math.PI / 180;
  const scale = row.scale ?? 1;
  const cos = Math.cos(yaw) * scale, sin = Math.sin(yaw) * scale;
  return [[bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ],
          [bounds.maxX, bounds.maxZ], [bounds.minX, bounds.maxZ]].map(([x,z]) => ({
    x:row.x + cos*x*(row.sx??1) + sin*z*(row.sz??1), z:row.z - sin*x*(row.sx??1) + cos*z*(row.sz??1)
  }));
}

const radians = Math.PI / 180;
export function centerOf(bounds) {
  return {x:(bounds.minX+bounds.maxX)/2,y:(bounds.minY+bounds.maxY)/2,z:(bounds.minZ+bounds.maxZ)/2};
}

// Room space is Y-up. Apply scale, then Z, X, Y rotations, like THREE.Euler('YXZ').
export function placedPoint(row,x,y,z) {
  const uniform=row.scale??1;
  x*=uniform*(row.sx??1); y*=uniform*(row.sy??1); z*=uniform*(row.sz??1);
  const pitch=(row.pitch??0)*radians, yaw=row.yaw*radians, roll=(row.roll??0)*radians;
  const rx=x*Math.cos(roll)-y*Math.sin(roll), ry=x*Math.sin(roll)+y*Math.cos(roll);
  const pz=ry*Math.sin(pitch)+z*Math.cos(pitch);
  return {x:row.x+rx*Math.cos(yaw)+pz*Math.sin(yaw),
    y:(row.y??0)+ry*Math.cos(pitch)-z*Math.sin(pitch),z:row.z-rx*Math.sin(yaw)+pz*Math.cos(yaw)};
}

export function levelOnFloor(row) {
  const upright=n=>Math.abs(Math.sin((n??0)*radians/2))<1e-6;
  return Math.abs(row.y??0)<.002 && upright(row.pitch) && upright(row.roll);
}
export function horizontalSize(row) {
  return (row?.scale??1)*Math.max(row?.sx??1,row?.sz??1);
}
export function verticalSize(row) {
  return (row?.scale??1)*(row?.sy??1);
}
export function placeOnFloor(world, pose, floorY) {
  const scale=pose.scale??1;
  world.position.set(pose.x, floorY+(pose.y??0), pose.z);
  world.rotation.set((pose.pitch??0)*radians,pose.yaw*radians,(pose.roll??0)*radians,'YXZ');
  world.scale.set(scale*(pose.sx??1),scale*(pose.sy??1),scale*(pose.sz??1));
  world.updateWorldMatrix(true, true);
}

const EPSILON = 1e-7;
function overlaps(first, second) {
  // Oriented rectangles separate along at least one of their four edge normals.
  for (const box of [first, second]) {
    for (let i = 0; i < 2; i++) {
      const dx = box[i+1].x - box[i].x, dz = box[i+1].z - box[i].z;
      const length = Math.hypot(dx, dz);
      const project = p => (p.x*dz - p.z*dx) / length;
      const a = first.map(project), b = second.map(project);
      if (Math.min(...a) >= Math.max(...b) - EPSILON ||
          Math.min(...b) >= Math.max(...a) - EPSILON) return false;
    }
  }
  return true;
}

export function checkPlacement(candidate, rows, footprints) {
  if (![candidate.x,candidate.z,candidate.yaw].every(Number.isFinite) ||
      Math.abs(candidate.x) > ANCHOR_LIMITS.x || Math.abs(candidate.z) > ANCHOR_LIMITS.z ||
      Math.abs(candidate.yaw) > ANCHOR_LIMITS.yaw)
    return {ok:false, reason:"bounds", anchor:true};
  const bounds = footprints.get(candidate.scene);
  if (!bounds) return {ok:false, reason:"unknown", scene:candidate.scene};
  const box = corners(candidate, bounds);
  if (box.some(p => p.x < FLOOR.minX - EPSILON || p.x > FLOOR.maxX + EPSILON ||
                    p.z < FLOOR.minZ - EPSILON || p.z > FLOOR.maxZ + EPSILON))
    return {ok:false, reason:"bounds"};
  for (const row of rows) {
    if (row.scene === candidate.scene) continue;
    const other = footprints.get(row.scene);
    if (!other) return {ok:false, reason:"unknown", scene:row.scene};
    if (overlaps(box, corners(row, other))) return {ok:false, reason:"overlap", scene:row.scene};
  }
  return {ok:true};
}

export function findFreePlacement(row, rows, footprints) {
  if (checkPlacement(row, rows, footprints).ok) return row;
  const anchors = [];
  for (let z = -ANCHOR_LIMITS.z; z <= ANCHOR_LIMITS.z; z += FLOOR.step) {
    for (let x = -ANCHOR_LIMITS.x; x <= ANCHOR_LIMITS.x; x += FLOOR.step) {
      anchors.push({x, z, distance:(x-row.x)**2 + (z-row.z)**2});
    }
  }
  anchors.sort((a,b) => a.distance - b.distance);
  // Keep the requested orientation whenever it fits anywhere in the room.
  for (const yaw of [row.yaw, (row.yaw + 270) % 360 - 180]) {
    for (const {x,z} of anchors) {
      const candidate = {...row, x, z, yaw};
      if (checkPlacement(candidate, rows, footprints).ok) return candidate;
    }
  }
  return null;
}
