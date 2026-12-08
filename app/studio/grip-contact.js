import {createLimbConstraint} from './seat-actor.js';
import {createGripSurfaces} from './grip-surfaces.js';
import {createWheelSurface} from './wheel-surface.js';
import {wheelHandContact} from './wheel-contact.js';

// A straight grip supplies one meaningful sliding axis. Keep the authored
// finger pose and wrist orientation; move the arm only while that hand grips.
function fingertipReader(snapshot, side, wrist) {
  const distal = new RegExp('^bip001' + side.toLowerCase() + 'finger[1-4]1$');
  const parts = [];
  for (const {node: mesh} of snapshot.meshes) {
    if (!mesh.isSkinnedMesh || !/(?:^|[_ .-])(?:body|hand|glove)(?:$|[_ .0-9-])/i.test(mesh.material?.name ?? '')) continue;
    const finger = mesh.skeleton.bones.map(b => {
      if (!distal.test(b.name.toLowerCase().replace(/[^a-z0-9]/g, ''))) return false;
      for (let n = b.parent; n; n = n.parent) if (n === wrist) return true;
      return false;
    });
    if (!finger.includes(true)) continue;
    const g = mesh.geometry, ids = g.getAttribute('skinIndex'), weights = g.getAttribute('skinWeight');
    const p = g.getAttribute('position');
    if (!ids || !weights || !p) continue;
    const vertices = new Set(), positions = new Set(), samples = [];
    const end = Math.min(g.index?.count ?? p.count, g.drawRange.start + g.drawRange.count);
    for (let i = g.drawRange.start; i < end; i++) {
      const v = g.index ? g.index.getX(i) : i;
      if (vertices.has(v)) continue;
      vertices.add(v);
      let sum = 0;
      for (let j = 0; j < weights.itemSize; j++) {
        if (finger[ids.getComponent(v,j)]) sum += weights.getComponent(v,j);
      }
      if (sum < .5) continue;
      const key = [p.getX(v),p.getY(v),p.getZ(v)].map(x => Math.round(x * 1e6)).join('/');
      if (!positions.has(key)) { positions.add(key); samples.push(v); }
    }
    if (samples.length >= 4) parts.push({mesh, samples, matrix:mesh.matrixWorld.clone()});
  }
  if (!parts.length) return null;
  const frame = snapshot.scene.target, inverse = frame.matrixWorld.clone();
  const tmp = frame.position.clone();
  return visit => {
    inverse.copy(frame.matrixWorld).invert();
    for (const {mesh, samples, matrix} of parts) {
      let visible = mesh.material.visible;
      for (let n = mesh; visible && n; n = n.parent) visible = n.visible;
      if (!visible) continue;
      matrix.multiplyMatrices(inverse, mesh.matrixWorld);
      for (const id of samples) visit(mesh.getVertexPosition(id,tmp).applyMatrix4(matrix));
    }
  };
}

function straightGripProbe(read, tmp) {
  const radial = [], axial = [], distances = [], signed = [];
  const radialSum = tmp.clone();
  function quantile(sorted, q) {
    const index = (sorted.length - 1) * q, lower = Math.floor(index);
    return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
  }
  function depths(shift, offset, length, radius) {
    for (let i = 0; i < axial.length; i++) {
      const along = axial[i] + shift;
      const end = Math.max(-along, along - length);
      const wall = tmp.copy(radial[i]).addScaledVector(radialSum, offset).length() - radius;
      const d = Math.min(Math.max(end, wall), 0) + Math.hypot(Math.max(end,0), Math.max(wall,0));
      signed[i] = d;
      distances[i] = Math.abs(d);
    }
    signed.sort((a,b) => a-b);
    return quantile(signed,.1);
  }
  return {radialSum, depths, measure(inner, axis, length, radius) {
    radialSum.set(0,0,0);
    let count = 0;
    read(point => {
      tmp.copy(point).sub(inner);
      const along = tmp.dot(axis);
      const v = radial[count] ?? (radial[count] = tmp.clone());
      v.copy(tmp).addScaledVector(axis,-along);
      radialSum.add(v);
      axial[count++] = along;
    });
    if (count < 4) return null;
    axial.length = distances.length = signed.length = count;
    radialSum.normalize();
    const depth = depths(0,0,length,radius);
    distances.sort((a,b) => a-b);
    // Keep the axial order paired with radial vectors for displaced samples.
    const along = quantile(axial.slice().sort((a,b) => a-b), .5);
    return {along, near:quantile(distances,.25), depth};
  }};
}

function fade(low, high, x) {
  const t = Math.min(1,Math.max(0,(x-low)/(high-low)));
  return t*t*(3-2*t);
}

function handContact(session, side, surface, wheel) {
  const target = session.destination.snapshot, source = session.source.snapshot;
  const wristPairs = session.pairs.filter(p => p.target.canonical === side.toLowerCase()+'hand' &&
    [p.source,p.target].every(rec => !rec.poseEndpoint && rec.exact === 'bip001'+side.toLowerCase()+'hand'));
  if (wristPairs.length !== 1) return null;
  const wrist = wristPairs[0].target.node, forearm = wrist.parent, upper = forearm?.parent;
  const matched = (node, part) => session.pairs.some(p => p.target.node === node && p.target.canonical === side.toLowerCase()+part);
  if (!matched(forearm,'forearm') || !matched(upper,'upperarm')) return null;
  const goal = wrist.position.clone();
  const solve = createLimbConstraint(upper,forearm,wrist,out => out.copy(goal));
  if (!solve) return null;
  const sourcePoints = fingertipReader(source,side,wristPairs[0].source.node);
  const targetPoints = fingertipReader(target,side,wrist);
  if (!sourcePoints || !targetPoints) return null;
  const frame = target.scene.target;
  if (wheel) return wheelHandContact({wheel,sourcePoints,targetPoints,wrist,frame,goal,solve,fade});
  const donor = straightGripProbe(sourcePoints,goal.clone()), actor = straightGripProbe(targetPoints,goal.clone());
  const inner = goal.clone(), outer = goal.clone(), axis = goal.clone();
  const state = {weight:0, along:0, outward:0};
  function sourceGrip() {
    const radius = surface.sample(inner,outer);
    const length = axis.subVectors(outer,inner).length();
    if (!(radius > 1e-5 && length > 2*radius)) return null;
    axis.divideScalar(length);
    const from = donor.measure(inner,axis,length,radius);
    if (!from) return null;
    return {length, radius, from, contact:1-fade(.65*radius,1.65*radius,from.near)};
  }
  return {state, sampleWeight:() => sourceGrip()?.contact ?? 0, apply(limit) {
    state.weight = state.along = state.outward = 0;
    if (!limit) return;
    const grip = sourceGrip();
    if (!grip || !grip.contact) return;
    const {length,radius,from} = grip;
    const to = actor.measure(inner,axis,length,radius);
    if (!to) return;
    const difference = from.along - to.along, miss = Math.abs(difference);
    const weight = Math.min(grip.contact,limit) * (1-fade(.65*length,1.25*length,to.near)) * fade(.45*radius,1.3*radius,miss);
    if (!weight) return;
    const shift = weight * Math.max(-.5*length,Math.min(.5*length,difference));
    // Test the target hand against the finite cylinder before moving it. If
    // sliding it along the tube buries its fingers, use a small outward offset.
    const minDepth = Math.max(from.depth, Math.min(-.25*radius,to.depth));
    const depth = actor.depths(shift,0,length,radius);
    let outward = 0;
    if (depth < minDepth) {
      const cap = .75*radius*weight;
      const atCap = actor.depths(shift,cap,length,radius);
      if (atCap > depth) outward = cap*Math.min(1,(minDepth-depth)/(atCap-depth));
    }
    frame.worldToLocal(wrist.getWorldPosition(goal));
    goal.addScaledVector(axis,shift).addScaledVector(actor.radialSum,outward);
    frame.localToWorld(goal);
    solve.solve();
    Object.assign(state,{weight,along:shift,outward});
  }};
}

// Look slightly ahead and behind in the authored loop. A brief release caps
// assistance on its approach and return, including when the user seeks there
// directly. Cache clip-local probes so ordinary playback only advances the edge.
function contactEnvelope(session, left, right, sampleDonor) {
  const window = .16, count = Math.max(1,Math.ceil(session.duration*40));
  const step = session.duration/count, cache = new Map();
  return time => {
    const limits = [1,1];
    let moved = false;
    const wholeLoop = session.duration <= 2*window;
    const first = wholeLoop ? 0 : Math.ceil((time-window)/step);
    const last = wholeLoop ? count-1 : Math.floor((time+window)/step);
    try {
      for (let i = first; i <= last; i++) {
        const key = (i%count+count)%count;
        let pair = cache.get(key);
        if (!pair) {
          moved = true;
          sampleDonor(key*step);
          pair = [left?.sampleWeight() ?? 0, right?.sampleWeight() ?? 0];
          cache.set(key,pair);
        }
        const distance = Math.abs(key*step-time);
        const rise = Math.min(distance,session.duration-distance)/window;
        limits[0] = Math.min(limits[0],pair[0]+rise);
        limits[1] = Math.min(limits[1],pair[1]+rise);
      }
    } finally {
      if (moved) sampleDonor(time);
    }
    return limits.map(w => fade(0,1,w));
  };
}

export function createGripContact(session, sampleDonor) {
  if (!(session.duration > 0) || !session.action) return null;
  const surfaces = createGripSurfaces(session.source.snapshot);
  const wheel = surfaces ? null : createWheelSurface(session.source.snapshot);
  if (!surfaces && !wheel) return null;
  const left = handContact(session,'L',surfaces?.L,wheel), right = handContact(session,'R',surfaces?.R,wheel);
  if (!left && !right) return null;
  const envelope = contactEnvelope(session,left,right,sampleDonor);
  return {apply() {
    const [l,r] = envelope(session.time);
    left?.apply(l);
    right?.apply(r);
  },
    inspect:() => ({kind:wheel ? 'wheel' : 'handlebar',left:left ? {...left.state} : null,right:right ? {...right.state} : null})};
}
