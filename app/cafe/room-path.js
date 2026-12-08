/**
 * Plan a collision-free ground path through an axis-aligned room.
 * Obstacles may carry a local footprint and its room origin/yaw. Test the
 * path in that footprint's frame so a diagonally turned desk keeps its entrance.
 */
export function planWalk({ start, goal, floor, obstacles = [], step = 0.6, radius = 0.2 }) {
  const EPS = 1e-9;
  const finite = Number.isFinite;
  if (!start || !goal || !floor || ![start.x, start.z, goal.x, goal.z,
      floor.minX, floor.maxX, floor.minZ, floor.maxZ, step, radius].every(finite) ||
      step <= 0 || radius < 0 || floor.minX > floor.maxX || floor.minZ > floor.maxZ) return null;

  const bounds = {
    minX: floor.minX + radius, maxX: floor.maxX - radius,
    minZ: floor.minZ + radius, maxZ: floor.maxZ - radius,
  };
  if (bounds.minX > bounds.maxX || bounds.minZ > bounds.maxZ) return null;
  const blocked = [];
  for (const box of obstacles) {
    if (!box || ![box.minX, box.maxX, box.minZ, box.maxZ].every(finite) ||
        box.minX > box.maxX || box.minZ > box.maxZ) return null;
    const angle=(box.yaw??0)*Math.PI/180;
    blocked.push({minX:box.minX-radius,maxX:box.maxX+radius,minZ:box.minZ-radius,maxZ:box.maxZ+radius,
      x:box.originX??0,z:box.originZ??0,cos:Math.cos(angle),sin:Math.sin(angle)});
  }

  const inside = p => p.x >= bounds.minX - EPS && p.x <= bounds.maxX + EPS &&
    p.z >= bounds.minZ - EPS && p.z <= bounds.maxZ + EPS;
  function inObstacleFrame(p,r){
    const x=p.x-r.x,z=p.z-r.z;
    return {x:r.cos*x-r.sin*z,z:r.sin*x+r.cos*z};
  }
  const pointClear = p => inside(p) && blocked.every(r=>{
    const q=inObstacleFrame(p,r);
    return q.x<r.minX-EPS || q.x>r.maxX+EPS || q.z<r.minZ-EPS || q.z>r.maxZ+EPS;
  });
  // Slab intersection. Contact with an expanded obstacle counts as blocked.
  function segmentClear(a, b) {
    if (!inside(a) || !inside(b)) return false;
    for (const r of blocked) {
      let lo = 0, hi = 1;
      const start=inObstacleFrame(a,r),end=inObstacleFrame(b,r);
      for (const [origin, delta, min, max] of [[start.x,end.x-start.x,r.minX,r.maxX],
        [start.z,end.z-start.z,r.minZ,r.maxZ]]) {
        if (Math.abs(delta) <= EPS) {
          if (origin < min - EPS || origin > max + EPS) { lo = 1; hi = 0; break; }
        } else {
          let t0 = (min - origin) / delta, t1 = (max - origin) / delta;
          if (t0 > t1) [t0, t1] = [t1, t0];
          lo = Math.max(lo, t0); hi = Math.min(hi, t1);
          if (lo <= hi + EPS) continue;
          break;
        }
      }
      if (lo <= hi + EPS && hi >= -EPS && lo <= 1 + EPS) return false;
    }
    return true;
  }
  if (!pointClear(start) || !pointClear(goal)) return null;
  if (segmentClear(start, goal)) return [{ x: start.x, z: start.z }, { x: goal.x, z: goal.z }];

  // Grid is anchored to the floor origin. Exact endpoints remain graph nodes,
  // each connected to every visible grid node so off-grid positions work.
  const nodes = [{ x: start.x, z: start.z }, { x: goal.x, z: goal.z }];
  const ix0 = Math.ceil((bounds.minX - floor.minX) / step - EPS);
  const ix1 = Math.floor((bounds.maxX - floor.minX) / step + EPS);
  const iz0 = Math.ceil((bounds.minZ - floor.minZ) / step - EPS);
  const iz1 = Math.floor((bounds.maxZ - floor.minZ) / step + EPS);
  const grid = new Map();
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const p = { x: floor.minX + ix * step, z: floor.minZ + iz * step };
    if (pointClear(p)) {
      grid.set(ix+','+iz,nodes.length);
      nodes.push(p);
    }
  }
  if (nodes.length === 2) return null;

  const adj = nodes.map(() => []);
  const link = (i, j) => {
    if (i === j || !segmentClear(nodes[i], nodes[j])) return;
    const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].z - nodes[j].z);
    adj[i].push([j, d]); adj[j].push([i, d]);
  };
  // Neighboring grid links only; exact endpoints are visibility-connected.
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const i=grid.get(ix+','+iz);
    if(i===undefined)continue;
    for (const [dx, dz] of [[1,0], [0,1], [1,1], [1,-1]]) {
      const j = grid.get((ix+dx)+','+(iz+dz));
      if (j !== undefined) link(i, j);
    }
    link(0, i); link(1, i);
  }

  // A* with deterministic tie-breaking by f, then h, then node index.
  const g = Array(nodes.length).fill(Infinity), parent = Array(nodes.length).fill(-1);
  const open = new Set([0]), closed = new Set(); g[0] = 0;
  const h = i => Math.hypot(nodes[i].x - goal.x, nodes[i].z - goal.z);
  while (open.size) {
    let cur = -1, bestF = Infinity, bestH = Infinity;
    for (const i of open) {
      const hi = h(i), fi = g[i] + hi;
      if (fi < bestF - EPS || (Math.abs(fi - bestF) <= EPS &&
          (hi < bestH - EPS || (Math.abs(hi - bestH) <= EPS && i < cur)))) {
        cur = i; bestF = fi; bestH = hi;
      }
    }
    if (cur === 1) break;
    open.delete(cur); closed.add(cur);
    for (const [next, cost] of adj[cur]) {
      if (closed.has(next)) continue;
      const alt = g[cur] + cost;
      if (alt < g[next] - EPS) { g[next] = alt; parent[next] = cur; open.add(next); }
    }
  }
  if (!Number.isFinite(g[1])) return null;
  const route = [];
  for (let at = 1; at !== -1; at = parent[at]) route.push(nodes[at]);
  route.reverse();

  // Greedy visibility smoothing: keep the farthest reachable waypoint.
  const smooth = [route[0]];
  let from = 0;
  while (from < route.length - 1) {
    let to = route.length - 1;
    while (to > from + 1 && !segmentClear(route[from], route[to])) to--;
    smooth.push(route[to]); from = to;
  }
  // Return fresh, minimal {x,z} records with exact requested endpoints.
  smooth[0] = { x: start.x, z: start.z };
  smooth[smooth.length - 1] = { x: goal.x, z: goal.z };
  return smooth;
}
