// A steering rim must be a closed tube, mounted on a vehicle's center control.
const cache = new WeakMap();
const controlName = /^(?:bone )?(?:(?:car|truck|bus|vehicle|cart|boat|ship|bike|bicycle|cockpit) )?(?:handle|steer(?:ing)?(?: wheel)?)(?: \d+)?$/;
const rollingGear = /(?:^| )(?:wheels?|tires?|tyres?)(?: |$)/;
const vehicleName = /(?:^| )(?:car|truck|bus|vehicle|boat|ship|cockpit|hull|chassis)(?: |$)/;
const handProp = /(?:^| )(?:bip|weapon|bag|case|basket|umbrella|shield)(?: |$)/;
const tau = 2*Math.PI;

function words(name) {
  return name.replace(/([a-z])([A-Z]|\d)/g,'$1 $2').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}

function mountedControl(mesh, control) {
  const {bones} = mesh.skeleton;
  const controlIndex = bones.indexOf(control);
  if (controlIndex < 0) return null;
  const ancestors = new Set();
  for (let node=control.parent; node?.isBone; node=node.parent) {
    if (handProp.test(words(node.name))) return null;
    ancestors.add(node);
  }
  const chassis = bones.flatMap((bone,index) => ancestors.has(bone) && !rollingGear.test(words(bone.name)) ? [index] : []);
  const wheels = bones.flatMap((bone,index) => rollingGear.test(words(bone.name)) ? [index] : []);
  // Named steering controls on a hull can qualify without road wheels.
  const explicit = /\bsteer(?:ing)?\b/.test(words(control.name)) &&
    (vehicleName.test(words(mesh.name)) || [...ancestors].some(bone => vehicleName.test(words(bone.name))));
  return chassis.length && (wheels.length >= 2 || explicit) ? {controlIndex, chassis, wheels, explicit} : null;
}

function drawRanges(mesh) {
  const g = mesh.geometry;
  const stop = g.index?.count ?? g.attributes.position.count;
  if (!Array.isArray(mesh.material)) return [{start:0, stop, materialIndex:0}];
  return g.groups.map(group => ({
    start:group.start, stop:Math.min(stop, group.start+group.count), materialIndex:group.materialIndex,
  }));
}

function controlledFaces(mesh, mount, faces, welded) {
  const geometry = mesh.geometry;
  const {position, skinIndex, skinWeight} = geometry.attributes;
  if (!position || !skinIndex || !skinWeight) return;
  const {controlIndex, chassis, wheels, explicit} = mount;
  const stride = Math.min(skinIndex.itemSize,skinWeight.itemSize);
  const toControl = mesh.skeleton.boneInverses[controlIndex].clone().multiply(mesh.bindMatrix);
  const eligible = new Array(position.count), used = new Set(), ownFaces = [];
  const cell = 1e-6;
  function vertex(index) {
    if (eligible[index] !== undefined) return eligible[index];
    let weight = 0;
    for (let k=0; k<stride; k++) {
      const joint = skinIndex.getComponent(index,k), value = skinWeight.getComponent(index,k);
      if (value >= .20) used.add(joint);
      if (joint === controlIndex) weight += value;
    }
    if (weight < .97) return eligible[index] = null;
    const p = mesh.position.clone().fromBufferAttribute(position,index).applyMatrix4(toControl);
    const key = [p.x,p.y,p.z].map(x => Math.round(x/cell)).join(',');
    return eligible[index] = {mesh,index,p,key};
  }
  const index = geometry.index, ab = mesh.position.clone(), ac = ab.clone();
  for (const {start,stop,materialIndex} of drawRanges(mesh)) {
    for (let i=start; i+2<stop; i+=3) {
      const a = vertex(index ? index.getX(i) : i);
      const b = vertex(index ? index.getX(i+1) : i+1);
      const c = vertex(index ? index.getX(i+2) : i+2);
      if (!a || !b || !c || a.key === b.key || a.key === c.key || b.key === c.key) continue;
      if (ab.subVectors(b.p,a.p).cross(ac.subVectors(c.p,a.p)).lengthSq() <= cell**4) continue;
      ownFaces.push({mesh,geometry,materialIndex,offset:i,points:[a,b,c]});
    }
  }
  if (!chassis.some(index => used.has(index)) || (!explicit && wheels.filter(index => used.has(index)).length < 2)) return;

  // Weld duplicate vertex indices at UV/normal seams within this mesh.
  for (const face of ownFaces) {
    const id = faces.length;
    faces.push(face);
    for (const point of face.points) {
      if (!welded.has(point.key)) welded.set(point.key,[]);
      welded.get(point.key).push(id);
    }
  }
}

function rings(faces, welded) {
  const visited = new Uint8Array(faces.length), result = [];
  for (let i=0; i<faces.length; i++) {
    if (visited[i]) continue;
    const frontier = [i], points = new Map(), edges = new Map(), component = [];
    visited[i] = 1;
    while (frontier.length) {
      const face = faces[frontier.pop()];
      component.push(face);
      for (let j=0; j<3; j++) {
        const p = face.points[j], q = face.points[(j+1)%3];
        const edge = p.key < q.key ? p.key+'|'+q.key : q.key+'|'+p.key;
        edges.set(edge,(edges.get(edge) ?? 0)+1);
        if (points.has(p.key)) continue;
        points.set(p.key,p);
        for (const neighbor of welded.get(p.key)) {
          if (visited[neighbor]) continue;
          visited[neighbor] = 1;
          frontier.push(neighbor);
        }
      }
    }
    // A circled rim is a closed genus-one component. A hub or capped spoke
    // forms a genus-zero surface, and a partial arc has boundary edges.
    if (points.size >= 18 && points.size-edges.size+component.length === 0 &&
        [...edges.values()].every(count => count === 2)) {
      result.push({points:[...points.values()],faces:component});
    }
  }
  return result;
}

function planeNormal(points,center) {
  let xx=0, xy=0, xz=0, yy=0, yz=0, zz=0;
  for (const p of points) {
    const x=p.x-center.x, y=p.y-center.y, z=p.z-center.z;
    xx+=x*x; xy+=x*y; xz+=x*z; yy+=y*y; yz+=y*z; zz+=z*z;
  }
  const m = [[xx,xy,xz],[xy,yy,yz],[xz,yz,zz]];
  const axes = [[1,0,0],[0,1,0],[0,0,1]];
  // Jacobi rotations diagonalize the symmetric covariance matrix.
  for (let pass=0; pass<6; pass++) for (const [a,b] of [[0,1],[0,2],[1,2]]) {
    if (Math.abs(m[a][b]) <= (xx+yy+zz)*1e-12) continue;
    const angle = .5*Math.atan2(2*m[a][b],m[b][b]-m[a][a]);
    const c=Math.cos(angle), s=Math.sin(angle);
    const aa=m[a][a], bb=m[b][b], ab=m[a][b];
    m[a][a]=c*c*aa+s*s*bb-2*c*s*ab;
    m[b][b]=s*s*aa+c*c*bb+2*c*s*ab;
    m[a][b]=m[b][a]=0;
    const other = 3-a-b, u=m[other][a], v=m[other][b];
    m[other][a]=m[a][other]=c*u-s*v;
    m[other][b]=m[b][other]=s*u+c*v;
    for (let k=0; k<3; k++) {
      const x=axes[a][k], y=axes[b][k];
      axes[a][k]=c*x-s*y;
      axes[b][k]=s*x+c*y;
    }
  }
  const order = [0,1,2].sort((a,b) => m[a][a]-m[b][b]);
  const [thin, short, long] = order.map(i => m[i][i]);
  if (!(thin >= 0 && short > 0 && thin < short*.25 && short > long*.68)) return null;
  return center.clone().fromArray(axes[order[0]]);
}

function fitRim(points) {
  const center = points[0].clone().set(0,0,0);
  for (const p of points) center.add(p);
  center.multiplyScalar(1/points.length);
  const normal = planeNormal(points,center);
  if (!normal) return null;
  const x = points[0].clone().sub(center);
  x.addScaledVector(normal,-x.dot(normal)).normalize();
  const y = normal.clone().cross(x);
  const delta = center.clone(), profile = [];
  let inside=Infinity, outside=0, down=Infinity, up=-Infinity;
  for (let i=0; i<points.length; i++) {
    delta.subVectors(points[i],center);
    const px = delta.dot(x), py = delta.dot(y), z = delta.dot(normal);
    const radial = Math.hypot(px,py);
    inside=Math.min(inside,radial); outside=Math.max(outside,radial);
    down=Math.min(down,z); up=Math.max(up,z);
    profile.push({i, angle:Math.atan2(py,px), radial,z});
  }
  const radius = (inside+outside)/2;
  const radialHalf = (outside-inside)/2, depthHalf = (up-down)/2;
  if (radius < 1e-4 || radialHalf < radius*.025 || radialHalf > radius*.35 ||
      depthHalf < radialHalf*.25 || depthHalf > radialHalf*2.25) return null;
  profile.sort((a,b)=>a.angle-b.angle);
  const wrap = profile[0].angle+tau-profile.at(-1).angle;
  if (wrap > 1.22 || profile.some((entry,i) => i && entry.angle-profile[i-1].angle > 1.22)) return null;
  const axialMidpoint = (down+up)/2;
  const tubeRadius = (radialHalf+depthHalf)/2;
  // Reject surfaces bridging the empty middle of the tube's cross section.
  if (profile.some(({radial,z}) => Math.hypot(radial-radius,z-axialMidpoint) < tubeRadius*.32)) return null;
  return {center:center.addScaledVector(normal,axialMidpoint),normal,radius,tubeRadius,profile};
}

function crossSections(profile, tubeRadius) {
  const parts = [[profile[0]]], separation = .06;
  for (let i=1; i<profile.length; i++) {
    if (profile[i].angle-profile[i-1].angle > separation) parts.push([]);
    parts.at(-1).push(profile[i]);
  }
  if (profile[0].angle+tau-profile.at(-1).angle <= separation && parts.length > 1) {
    parts[0] = parts.pop().concat(parts[0]);
  }
  if (parts.length < 6 || !parts.every(part => part.length >= 3 &&
      Math.max(...part.map(p=>p.radial))-Math.min(...part.map(p=>p.radial)) >= tubeRadius*.6 &&
      Math.max(...part.map(p=>p.z))-Math.min(...part.map(p=>p.z)) >= tubeRadius*.6)) return null;
  return parts.map(part => part.map(point => point.i));
}

function currentSurface(component, fit, control, target) {
  const {points, faces} = component;
  const mesh = faces[0].mesh, geometry = mesh.geometry;
  const inverse = target.matrixWorld.clone(), matrix = inverse.clone(), controlToModel = inverse.clone();
  const sampled = points.map(() => target.position.clone());
  const sampledByKey = new Map(points.map((point,i)=>[point.key,sampled[i]]));
  const triangles = faces.map(face=>face.points.map(point=>sampledByKey.get(point.key)));
  const sections = crossSections(fit.profile,fit.tubeRadius);
  const rimSegments = sections?.map(() => target.position.clone());
  const orientation = fit.normal.clone(), direction = orientation.clone();
  const temp = target.position.clone(), side = temp.clone(), offset = temp.clone();
  function controlMatrix() {
    controlToModel.copy(matrix).multiply(mesh.bindMatrixInverse).multiply(control.matrixWorld);
    return controlToModel;
  }
  matrix.multiplyMatrices(inverse.invert(),mesh.matrixWorld);
  if (direction.copy(orientation).transformDirection(controlMatrix()).z < 0) orientation.negate();
  return {parts:[{name:mesh.name, faceIds:faces.map(face => face.offset/3).sort((a,b)=>a-b)}], sample(center,normal) {
    for (let node=mesh; node && node!==target; node=node.parent) if (!node.visible) return null;
    if (mesh.geometry !== geometry) return null;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const {start,count} = geometry.drawRange;
    if (faces.some(face => !materials[face.materialIndex]?.visible ||
        face.offset < start || face.offset+2 >= start+count)) return null;

    inverse.copy(target.matrixWorld).invert();
    matrix.multiplyMatrices(inverse,mesh.matrixWorld);
    for (let i=0; i<points.length; i++) mesh.getVertexPosition(points[i].index,sampled[i]).applyMatrix4(matrix);
    const pose = fitRim(sampled);
    if (!pose || pose.radius < fit.radius*.18 || pose.tubeRadius < fit.tubeRadius*.18) return null;
    center.copy(pose.center);
    normal.copy(pose.normal);
    if (normal.dot(direction.copy(orientation).transformDirection(controlMatrix())) < 0) normal.negate();
    if (sections) for (let i=0; i<sections.length; i++) {
      temp.set(0,0,0);
      let inner=Infinity, outer=0, bottom=Infinity, top=-Infinity;
      for (const j of sections[i]) {
        offset.subVectors(sampled[j],center);
        const h=offset.dot(normal);
        offset.addScaledVector(normal,-h);
        inner=Math.min(inner,offset.length()); outer=Math.max(outer,offset.length());
        bottom=Math.min(bottom,h); top=Math.max(top,h);
        temp.add(side.copy(offset).normalize());
      }
      rimSegments[i].copy(center).addScaledVector(temp.normalize(),(inner+outer)/2).addScaledVector(normal,(top+bottom)/2);
    }
    return {radius:pose.radius, tubeRadius:pose.tubeRadius, rimSegments, triangles};
  }};
}

function prepare(entries, target) {
  const result = [];
  for (const {mesh,control,mount} of entries) {
    const faces = [], welded = new Map();
    controlledFaces(mesh,mount,faces,welded);
    for (const component of rings(faces,welded)) {
      const fit = fitRim(component.points.map(point => point.p));
      // The steering pivot should be near the open center, rather than on
      // one edge of a loop attached to a differently positioned handle.
      if (!fit || fit.center.length() > fit.radius*.55) continue;
      result.push(currentSurface(component,fit,control,target));
      if (result.length > 1) return null;
    }
  }
  return result[0] ?? null;
}

// Sample after updating donor world matrices. Center, normal and optional
// rimSegments are in source.scene.target's model space. The reused arrays
// contain the currently drawn rim triangles and ordered cross-section centers.
export function createWheelSurface(snapshot) {
  let state = cache.get(snapshot);
  if (!state) {
    const controls = snapshot.records.map(record=>record.node).filter(node=>node.isBone && controlName.test(words(node.name)));
    state = {controls,entries:null,result:null};
    cache.set(snapshot,state);
  }
  if (!state.controls.length) return null;
  const entries = [];
  snapshot.scene.model.traverse(mesh => {
    if (!mesh.isSkinnedMesh || mesh.name === 'viewer-outline') return;
    for (const control of state.controls) {
      const mount = mountedControl(mesh,control);
      if (mount) entries.push({mesh,control,mount,geometry:mesh.geometry});
    }
  });
  if (state.entries?.length === entries.length && state.entries.every(({mesh,geometry,control},i) =>
    mesh === entries[i].mesh && geometry === entries[i].geometry && control === entries[i].control)) return state.result;
  state.entries = entries;
  state.result = prepare(entries,snapshot.scene.target);
  return state.result;
}
