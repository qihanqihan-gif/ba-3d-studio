// Discover paired vehicle grips from the donor's skinned mesh. Work in bind
// space once, then resample only the selected sleeve vertices at each pose.
const cache = new WeakMap();
const vehicle = /(?:^|[^a-z0-9])(?:bike|motorbike|motorcycle|bicycle)(?:$|[^a-z0-9])/i;
const sideHandle = /(?:^|[^a-z0-9])(?:handles?|handlebars?|grips?)[^a-z0-9]+(left|right|l|r)$/i;

function findAnchors(records) {
  const pairs = new Map();
  for (const {node} of records) {
    const match = node.isBone && node.name.match(sideHandle);
    if (!match || !node.parent?.isBone || !vehicle.test(node.name + ' ' + node.parent.name)) continue;
    const side = /^l/i.test(match[1]) ? 'L' : 'R';
    if (!pairs.has(node.parent)) pairs.set(node.parent, {L: [], R: []});
    pairs.get(node.parent)[side].push(node);
  }
  if (pairs.size !== 1) return null;
  const [[parent, {L, R}]] = pairs;
  return L.length === 1 && R.length === 1 ? {parent, L:L[0], R:R[0]} : null;
}

function drawRanges(mesh) {
  const g = mesh.geometry;
  const start = g.drawRange.start;
  const stop = Math.min(g.index?.count ?? g.attributes.position.count, start + g.drawRange.count);
  if (!Array.isArray(mesh.material)) return [{start, stop, materialIndex:0}];
  return g.groups.map(group => ({
    start:Math.max(start, group.start), stop:Math.min(stop, group.start + group.count),
    materialIndex:group.materialIndex,
  }));
}

function sleeveFaces(mesh, sideBone, parentBone, faces, weld, frame, span) {
  const skeleton = mesh.skeleton;
  const sideIndex = skeleton.bones.indexOf(sideBone), parentIndex = skeleton.bones.indexOf(parentBone);
  const geometry = mesh.geometry;
  const {position, skinIndex, skinWeight} = geometry.attributes;
  if (sideIndex < 0 || parentIndex < 0 || !position || !skinIndex || !skinWeight) return;
  const toParent = skeleton.boneInverses[parentIndex].clone().multiply(mesh.bindMatrix);
  const sideBind = skeleton.boneInverses[sideIndex].clone().invert();
  const anchor = mesh.position.clone().setFromMatrixPosition(sideBind).applyMatrix4(skeleton.boneInverses[parentIndex]);
  if (anchor.distanceTo(frame) > span * .015) return;

  const points = new Array(position.count);
  const stride = Math.min(skinIndex.itemSize, skinWeight.itemSize);
  const weldCell = span / 300000;
  function point(index) {
    if (points[index] !== undefined) return points[index];
    let weight = 0;
    for (let k = 0; k < stride; k++) {
      if (skinIndex.getComponent(index,k) === sideIndex) weight += skinWeight.getComponent(index,k);
    }
    if (weight < .999) return points[index] = null;
    const p = mesh.position.clone().fromBufferAttribute(position,index).applyMatrix4(toParent);
    const id = [p.x,p.y,p.z].map(value => Math.round(value/weldCell)).join(',');
    return points[index] = {mesh, index, id, p};
  }

  const index = geometry.index;
  const edge = mesh.position.clone(), other = edge.clone();
  for (const {start,stop,materialIndex} of drawRanges(mesh)) {
    for (let i = start; i+2 < stop; i += 3) {
      const a = point(index ? index.getX(i) : i);
      const b = point(index ? index.getX(i+1) : i+1);
      const c = point(index ? index.getX(i+2) : i+2);
      if (!a || !b || !c || a.id === b.id || b.id === c.id || a.id === c.id) continue;
      if (edge.subVectors(b.p,a.p).cross(other.subVectors(c.p,a.p)).lengthSq() <= weldCell**4) continue;
      const face = faces.length;
      faces.push({mesh, geometry, materialIndex, index:i/3, points:[a,b,c]});
      for (const p of [a,b,c]) {
        if (!weld.has(p.id)) weld.set(p.id,[]);
        weld.get(p.id).push(face);
      }
    }
  }
}

function connectedComponents(faces, weld) {
  const visited = new Uint8Array(faces.length), components = [];
  for (let i = 0; i < faces.length; i++) {
    if (visited[i]) continue;
    const frontier = [i], points = new Map(), component = [];
    visited[i] = 1;
    while (frontier.length) {
      const face = faces[frontier.pop()];
      component.push(face);
      for (const p of face.points) {
        if (points.has(p.id)) continue;
        points.set(p.id,p);
        for (const id of weld.get(p.id)) {
          if (visited[id]) continue;
          visited[id] = 1;
          frontier.push(id);
        }
      }
    }
    if (points.size >= 8) components.push({points:[...points.values()], faces:component});
  }
  return components;
}

function fitAxis(points, seed) {
  const center = seed.clone().set(0,0,0);
  for (const p of points) center.add(p);
  center.multiplyScalar(1 / points.length);
  let xx=0, xy=0, xz=0, yy=0, yz=0, zz=0;
  for (const p of points) {
    const x=p.x-center.x, y=p.y-center.y, z=p.z-center.z;
    xx+=x*x; xy+=x*y; xz+=x*z; yy+=y*y; yz+=y*z; zz+=z*z;
  }
  const axis = seed.clone();
  // The lateral seed resolves the sign and favors the lengthwise axis.
  for (let i=0; i<12; i++) {
    const {x,y,z} = axis;
    axis.set(xx*x+xy*y+xz*z, xy*x+yy*y+yz*z, xz*x+yz*y+zz*z).normalize();
  }
  if (!axis.dot(seed)) return null;
  const radial = [], offset = center.clone();
  let min=Infinity, max=-Infinity, first=0, last=0;
  for (let i=0; i<points.length; i++) {
    offset.subVectors(points[i],center);
    const projection = offset.dot(axis);
    if (projection < min) {min=projection; first=i;}
    if (projection > max) {max=projection; last=i;}
    radial.push(offset.addScaledVector(axis,-projection).length());
  }
  const radii = radial.sort((a,b)=>a-b);
  const radius = radii[Math.floor(radii.length/2)];
  return {axis, center, min, max, first, last, radius,
    r10:radii[Math.floor(radii.length*.10)], r90:radii[Math.floor(radii.length*.90)]};
}

function coversCylinder(points, fit) {
  const {axis, center, radius} = fit;
  const v = center.clone();
  const marked = [], angles = [];
  for (const p of points) {
    v.subVectors(p,center);
    v.addScaledVector(axis,-axis.dot(v));
    if (v.length() >= radius*.75) marked.push(v.clone());
  }
  if (marked.length < 6) return false;
  const x = marked[0].clone().normalize(), y = x.clone().crossVectors(axis,x);
  for (const p of marked) angles.push(Math.atan2(p.dot(y),p.dot(x)));
  angles.sort((a,b)=>a-b);
  // Require points around the entire circumference, with room for a hexagonal sleeve.
  const wrapGap = angles[0] + 2*Math.PI - angles.at(-1);
  return wrapGap <= Math.PI*.46 && angles.every((angle,i) => !i || angle-angles[i-1] <= Math.PI*.46);
}

function candidates(meshes, sideBone, parentBone, anchor, lateral, span) {
  const faces = [], weld = new Map();
  for (const mesh of meshes) sleeveFaces(mesh,sideBone,parentBone,faces,weld,anchor,span);
  const result = [];
  for (const component of connectedComponents(faces,weld)) {
    const points = component.points.map(point => point.p);
    const fit = fitAxis(points,lateral);
    if (!fit || fit.axis.dot(lateral) < .80) continue;
    const {axis, center, radius, min, max, r10, r90} = fit;
    const length = max-min, ratio = length/(2*radius);
    if (length < span*.09 || length > span*.55 || radius < span*.018 || radius > span*.095) continue;
    if (ratio < 2.2 || ratio > 7.5 || r90 > 1.55*r10) continue;
    const radialOffset = center.clone().sub(anchor);
    const reach = radialOffset.dot(lateral);
    if (radialOffset.addScaledVector(lateral,-reach).length() > 1.5*radius) continue;
    if (reach + min*axis.dot(lateral) < -1.35*radius) continue;
    if (!coversCylinder(points,fit)) continue;
    result.push({...component, fit, length, reach});
  }
  return result;
}

function currentSurface(component, target) {
  const {points, faces, fit} = component;
  const sampled = points.map(() => target.position.clone());
  const seed = target.position.clone(), targetInverse = target.matrixWorld.clone();
  const matrices = new Map();
  for (const face of faces) {
    const {mesh} = face;
    if (!matrices.has(mesh)) matrices.set(mesh,{matrix:targetInverse.clone(), faces:[]});
    matrices.get(mesh).faces.push(face);
  }
  const parts = [...matrices].map(([mesh, part]) => ({name:mesh.name,
    faceIds:part.faces.map(face => face.index).sort((a,b)=>a-b)}));
  return {parts, sample(inner,outer) {
    targetInverse.copy(target.matrixWorld).invert();
    for (const [mesh, part] of matrices) {
      for (let n=mesh; n && n!==target; n=n.parent) if (!n.visible) return null;
      const {geometry} = part.faces[0];
      if (mesh.geometry !== geometry) return null;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (part.faces.some(face => !materials[face.materialIndex]?.visible ||
          face.index*3 < geometry.drawRange.start ||
          face.index*3+2 >= geometry.drawRange.start + geometry.drawRange.count)) return null;
      part.matrix.multiplyMatrices(targetInverse,mesh.matrixWorld);
    }
    for (let i=0; i<points.length; i++) {
      const {mesh,index} = points[i];
      mesh.getVertexPosition(index,sampled[i]).applyMatrix4(matrices.get(mesh).matrix);
    }
    seed.subVectors(sampled[fit.last],sampled[fit.first]).normalize();
    const pose = fitAxis(sampled,seed);
    if (!pose || !Number.isFinite(pose.radius) || pose.radius < fit.radius*.18 ||
        pose.max-pose.min < (fit.max-fit.min)*.18) return null;
    inner.copy(pose.center).addScaledVector(pose.axis,pose.min);
    outer.copy(pose.center).addScaledVector(pose.axis,pose.max);
    return pose.radius;
  }};
}

function prepare(snapshot, anchors, meshes) {
  const {L,R,parent} = anchors;
  const target = snapshot.scene.target;
  // The inverse-bind matrices share an export basis even when the active clip
  // has already moved the bike, its mesh, or one side of the steering assembly.
  const carrier = meshes.find(mesh => [L,R,parent].every(b => mesh.skeleton.bones.includes(b)));
  if (!carrier) return null;
  const {bones,boneInverses} = carrier.skeleton;
  const parentBind = boneInverses[bones.indexOf(parent)];
  const anchor = bone => target.position.clone()
    .setFromMatrixPosition(boneInverses[bones.indexOf(bone)].clone().invert()).applyMatrix4(parentBind);
  const left = anchor(L), right = anchor(R);
  const lateral = left.clone().sub(right), span = lateral.length();
  if (!Number.isFinite(span) || span < 1e-5) return null;
  lateral.normalize();
  const leftFits = candidates(meshes,L,parent,left,lateral,span);
  const rightFits = candidates(meshes,R,parent,right,lateral.clone().negate(),span);
  const paired = [];
  const similar = (a,b) => Math.min(a,b) >= .70*Math.max(a,b);
  for (const l of leftFits) for (const r of rightFits) {
    if (similar(l.length,r.length) && similar(l.fit.radius,r.fit.radius) &&
        l.fit.axis.dot(r.fit.axis) < -.65 && Math.abs(l.reach-r.reach) <= span*.10) {
      paired.push({L:l,R:r});
    }
  }
  if (paired.length !== 1) return null;
  return {L:currentSurface(paired[0].L,target), R:currentSurface(paired[0].R,target)};
}

// Call sample after the current donor pose's world matrices have been updated.
// On success inner/outer are in the donor scene.target model coordinates and
// the return value is the radius in the same units. Unavailable poses return null.
export function createGripSurfaces(sourceSnapshot) {
  let state = cache.get(sourceSnapshot);
  if (!state) {
    state = {anchors:findAnchors(sourceSnapshot.records), entries:null, result:null};
    cache.set(sourceSnapshot,state);
  }
  if (!state.anchors) return null;
  const {L,R,parent} = state.anchors;
  // The prop controller can replace a mixed mesh's geometry and mount a new
  // donor primitive. Read the mounted meshes and invalidate only on replacement.
  const meshes = [];
  sourceSnapshot.scene.model.traverse(mesh => {
    if (!mesh.isSkinnedMesh || mesh.name === 'viewer-outline') return;
    const bones = mesh.skeleton.bones;
    if (bones.includes(parent) && (bones.includes(L) || bones.includes(R))) meshes.push(mesh);
  });
  if (state.entries?.length === meshes.length &&
      state.entries.every(([mesh, geometry],i) => mesh === meshes[i] && mesh.geometry === geometry)) {
    return state.result;
  }
  state.entries = meshes.map(mesh => [mesh, mesh.geometry]);
  state.result = prepare(sourceSnapshot,state.anchors,meshes);
  return state.result;
}

