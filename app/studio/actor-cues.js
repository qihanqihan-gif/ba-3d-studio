// The archived GLBs animate entire render groups with collapse morphs. Only
// translate actor presence when the clip switches a complete, identifiable body.
const identityMaterial = /(?:^|[_ .-])(?:body|face|hair|eyemouth|eyebrow)(?:$|[_ .0-9-])/i;
const mouthMesh = /^mouth\d*[_-]\d/i;
const boneKey = bone => bone.name.toLowerCase().replace(/[^a-z0-9]/g, '');
const materialName = entry => entry.m.material?.name ?? '';

function switchGroup(mesh) {
  for (let node = mesh; node; node = node.parent) {
    if (Object.keys(node.userData).some(k => /^switch\d+$/.test(k) && node.userData[k] === true)) return node;
  }
  return null;
}

function isWholeActor(parts) {
  if (!parts.some(r => /(?:^|_)face(?:$|[_0-9])/i.test(materialName(r)))) return false;
  return parts.some(r => {
    if (!/(?:^|_)body(?:$|[_0-9])/i.test(materialName(r))) return false;
    const bones = r.joints.map(boneKey);
    return bones.some(b => /(?:pelvis|spine\d*)$/.test(b))
      && ['l','r'].every(side => bones.includes('bip001'+side+'foot') && bones.includes('bip001'+side+'hand'));
  });
}

function changingSwitch(track) {
  if (!track || track.getValueSize() !== 1 || track.times.length < 2) return false;
  const sample = track.createInterpolant();
  let open = false, closed = false;
  for (const t of track.times) {
    const weight = sample.evaluate(t)[0];
    open ||= weight <= .001;
    closed ||= weight >= .999999;
  }
  return open && closed;
}

function complementary(first, second) {
  if (!changingSwitch(second)) return false;
  const times = [...new Set([...first.times, ...second.times])].sort((a,b) => a-b);
  const samples = [times[0], times.at(-1)];
  // Some exported STEP boundaries differ by a single float rounding step.
  for (let i=1; i<times.length; i++) if (times[i]-times[i-1] > 1e-5) samples.push((times[i]+times[i-1])/2);
  const a = first.createInterpolant(), b = second.createInterpolant();
  return samples.every(t => Math.abs(a.evaluate(t)[0]+b.evaluate(t)[0]-1) < .001);
}

function switchGroups(items) {
  const groups = new Map();
  for (const item of items) {
    if (item.m.userData.viewerDerivedNode) continue;
    const group = switchGroup(item.m);
    if (!group) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  return groups;
}

// A switch tag can also mark a hand, face, chair or second performer. Only
// expose outfits when both whole-body groups use the same actual limb joints
// and a native clip explicitly exchanges all their collapse weights.
export function findAlternateOutfit(target, clips) {
  const groups = [...switchGroups(target.items).values()];
  const anchors = ['bip001pelvis','bip001lhand','bip001rhand','bip001lfoot','bip001rfoot'];
  const bodies = [];
  for (const parts of groups) {
    if (!parts.every(r => r.collapse && !r.prop && !r.halo)) continue;
    const joints = parts.flatMap(r => r.joints);
    const core = anchors.map(name => joints.find(joint => boneKey(joint) === name));
    if (core.every(Boolean)) bodies.push({parts, core});
  }
  if (bodies.length !== 2 || bodies[0].core.some((j,i) => j !== bodies[1].core[i])) return null;
  const open = bodies.find(b => b.parts.every(r => r.m.morphTargetInfluences[0] === 0));
  const closed = bodies.find(b => b.parts.every(r => r.m.morphTargetInfluences[0] === 1));
  if (!open || !closed) return null;
  const parts = [...open.parts, ...closed.parts];
  const reference = clips.find(clip => {
    const toggled = new Set();
    for (const track of clip.tracks) {
      if (!track.name.endsWith('.morphTargetInfluences') || track.getValueSize() !== 1) continue;
      const mesh = target.data.forTrack(track);
      if (!mesh || !parts.some(r => r.m === mesh)) continue;
      const opposite = 1 - mesh.morphTargetInfluences[0];
      if (track.values.length && track.values.every(v => v === opposite)) toggled.add(mesh);
    }
    return toggled.size === parts.length;
  });
  if (!reference) return null;
  return {reference:reference.name, set(alternate) {
    for (const r of open.parts) r.m.morphTargetInfluences[0] = alternate ? 1 : 0;
    for (const r of closed.parts) r.m.morphTargetInfluences[0] = alternate ? 0 : 1;
  }};
}

export function findActorCue(source, clip) {
  if (!clip) return null;
  const tracks = new Map();
  for (const t of clip.tracks) {
    if (t.name.endsWith('.morphTargetInfluences')) tracks.set(source.data.forTrack(t), t);
  }
  const groups = switchGroups(source.items);
  const candidates = [...groups.values()].filter(parts => parts.every(r => r.collapse && tracks.has(r.m))
    && isWholeActor(parts) && changingSwitch(tracks.get(parts[0].m)));
  if (candidates.length !== 1) return null;
  const body = candidates[0], bodyTrack = tracks.get(body[0].m);
  const shells = new Map();
  const bodyMaterials = new Set(body.map(materialName));
  let hasReplacement = false;
  for (const parts of groups.values()) {
    if (parts === body || !parts.some(r => /(?:^|_)hair(?:$|[_0-9])/i.test(materialName(r)))
        || !parts.some(r => /(?:^|_)face(?:$|[_0-9])/i.test(materialName(r)))) continue;
    if (!parts.every(r => r.collapse && complementary(bodyTrack, tracks.get(r.m)))) continue;
    hasReplacement = true;
    for (const item of parts) {
      const name = materialName(item);
      if (!name || bodyMaterials.has(name) || identityMaterial.test(name)) continue;
      const indices = shellTriangles(item.m, name, body);
      if (indices.length) shells.set(item.m, indices);
    }
  }
  // A separate live face, full alternate body or unknown assumed wearable
  // blocks total disappearance. Never manufacture a head-only replacement.
  const other = source.items.filter(r => !body.includes(r) && !r.prop && !r.halo && !mouthMesh.test(r.m.name));
  return {body, shells, shouldHide() {
    return !hasReplacement && body.every(r => r.collapsed) && !other.some(r => {
      for (let node=r.m; node; node=node.parent) if (!node.visible) return false;
      return true;
    });
  }};
}

function pointKey(position, i) {
  return [position.getX(i), position.getY(i), position.getZ(i)].map(x => Math.round(x * 1e6)).join('/');
}

// Partition triangles by shared edges. Keying corners by position alone welds
// UV seams; including UVs keeps atlas patches separate even across a sewn edge.
function surfaceIslands(indices, corners) {
  const parents = Array.from({length: indices.length / 3}, (_, i) => i);
  const root = i => {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  };
  const edges = new Map();
  for (let face = 0; face < parents.length; face++) {
    for (let k = 0; k < 3; k++) {
      const a = corners[indices[face * 3 + k]], b = corners[indices[face * 3 + (k + 1) % 3]];
      if (a === b) continue;
      const edge = a < b ? a + ':' + b : b + ':' + a;
      const previous = edges.get(edge);
      if (previous === undefined) edges.set(edge, face);
      else parents[root(face)] = root(previous);
    }
  }
  const parts = new Map();
  for (let face = 0; face < parents.length; face++) {
    const id = root(face);
    if (!parts.has(id)) parts.set(id, {indices: [], vertices: new Set()});
    const part = parts.get(id);
    for (let k = 0; k < 3; k++) {
      const v = indices[face * 3 + k];
      part.indices.push(v);
      part.vertices.add(v);
    }
  }
  return [...parts.values()];
}

function cornerIds(keys) {
  const seen = new Map();
  return keys.map(key => {
    if (!seen.has(key)) seen.set(key, seen.size);
    return seen.get(key);
  });
}

function extent(points, vertices, axis) {
  let lo = Infinity, hi = -Infinity;
  for (const v of vertices) {
    const x = points.getX(v) * axis.x + points.getY(v) * axis.y + points.getZ(v) * axis.z;
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  return {lo, hi, width: hi - lo};
}

function crownIndices(mesh, body, patches) {
  if (!patches.length) return [];
  const rig = mesh.skeleton;
  const inverseBind = mesh.bindMatrix.clone().invert();
  function restJoint(name) {
    const i = rig.bones.findIndex(b => boneKey(b) === name);
    if (i < 0) return null;
    const boneBind = rig.boneInverses[i].clone().invert();
    return mesh.position.clone().setFromMatrixPosition(boneBind).applyMatrix4(inverseBind);
  }
  const head = restJoint('bip001head'), neck = restJoint('bip001neck');
  const left = restJoint('bip001lclavicle'), right = restJoint('bip001rclavicle');
  if (!head || !neck || !left || !right) return [];
  const up = head.sub(neck).normalize(), across = left.sub(right);
  across.addScaledVector(up, -across.dot(up)).normalize();
  if (!up.lengthSq() || !across.lengthSq()) return [];
  const face = body.find(r => /(?:^|_)face(?:$|[_0-9])/i.test(materialName(r)));
  const hair = body.find(r => /(?:^|_)hair(?:$|[_0-9])/i.test(materialName(r)));
  if (!face || !hair) return [];
  const allIndices = item => item.m.geometry.index?.array ?? [];
  const facePoints = face.m.geometry.getAttribute('position'), hairPoints = hair.m.geometry.getAttribute('position');
  const faceWidth = extent(facePoints, allIndices(face), across).width;
  const faceTop = extent(facePoints, allIndices(face), up).hi;
  const hairTop = extent(hairPoints, allIndices(hair), up).hi;
  if (!(faceWidth > 0) || !Number.isFinite(hairTop)) return [];
  const p = mesh.geometry.getAttribute('position');
  const wide = patches.filter(part => {
    const height = extent(p, part.vertices, up);
    return extent(p, part.vertices, across).width > faceWidth && (height.lo + height.hi) / 2 > faceTop && height.hi > hairTop;
  });
  return wide.length === 1 ? wide[0].indices : [];
}

// Alternate outfits sometimes bake the original limbs into the same material
// as the costume. Compare against ordinary body vertices before borrowing any
// patch. A limb sharing a welded edge with the costume isn't itself a costume.
function shellTriangles(mesh, material, body) {
  const g = mesh.geometry, ix = g.index, p = g.getAttribute('position'), uv = g.getAttribute('uv');
  const joints = g.getAttribute('skinIndex'), weights = g.getAttribute('skinWeight');
  if (!ix || !uv || !joints || !weights || !mesh.skeleton) return [];
  const ordinaryBones = new Set(body.flatMap(part => part.joints));
  const tokens = material.toLowerCase().split(/[^a-z0-9]+/).filter(w => /^[a-z]{3,}$/.test(w));
  const garment = mesh.skeleton.bones.map(bone => {
    const words = bone.name.toLowerCase().split(/[^a-z0-9]+/);
    return !ordinaryBones.has(bone) && /^(?:bone|point|joint)$/.test(words[0]) && tokens.some(w => words.includes(w));
  });
  if (!garment.includes(true)) return [];
  const identity = new Set();
  for (const item of body) {
    if (!mesh.matrixWorld.equals(item.m.matrixWorld)) return [];
    const pos = item.m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) identity.add(pointKey(pos, i));
  }
  const positions = Array.from({length:p.count}, (_, i) => pointKey(p, i));
  const weld = cornerIds(positions);
  const textured = cornerIds(positions.map((k, i) => k+'/'+Math.round(uv.getX(i)*1e6)+'/'+Math.round(uv.getY(i)*1e6)));
  const start = g.drawRange.start, end = Math.min(ix.count, start + g.drawRange.count);
  const faces = Array.from(ix.array.subarray(start, end));
  const headIndex = mesh.skeleton.bones.findIndex(b => boneKey(b) === 'bip001head');
  const shells = [], rigidHead = [];
  for (const region of surfaceIslands(faces, weld)) {
    const sharesBody = [...region.vertices].some(v => identity.has(positions[v]));
    for (const patch of surfaceIslands(region.indices, textured)) {
      let total = 0, strongest = 0, rigid = true, shared = false;
      for (const v of patch.vertices) {
        if (identity.has(positions[v])) { shared = true; break; }
        let grip = 0, headWeight = 0;
        for (let j = 0; j < weights.itemSize; j++) {
          const index = joints.getComponent(v, j), w = weights.getComponent(v, j);
          if (garment[index]) grip += w;
          if (index === headIndex) headWeight += w;
        }
        total += grip;
        strongest = Math.max(strongest, grip);
        rigid &&= headWeight >= .999;
      }
      if (shared) continue;
      if (sharesBody && strongest >= .999 && total / patch.vertices.size >= .55) shells.push(patch);
      else if (rigid) rigidHead.push(patch);
    }
  }
  if (!shells.length) return [];
  const headParts = surfaceIslands(rigidHead.flatMap(part => part.indices), weld);
  return shells.flatMap(part => part.indices).concat(crownIndices(mesh, body, headParts));
}

