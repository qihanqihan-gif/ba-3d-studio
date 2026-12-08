import {createLimbConstraint} from "./seat-actor.js";
import {protectDepartureStep} from "./seat-exit-contact.js";

const sides = ["left", "right"];
const clamp01 = value => Math.max(0, Math.min(1, value));
const clean = name => String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const shoeSide = /^(?:bip001|mixamorigrig|mixamorig|armature|skeleton|bone)?(left|right|l|r)(?:foot|ankle|toe|shoe|sandal)/;

function smooth(value) {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

// Times are in the furniture timeline. At the loop boundary the opening
// correction eases out, using its own measured contact windows.
export function seatGroundingWeights(plan, time) {
  const weights = {left: 0, right: 0};
  if (!plan || !Number.isFinite(time) || time < 0 || time > plan.duration) return weights;
  const ramp = plan.ramp > 0 ? plan.ramp : .075;
  let scope = 1;
  if (plan.seatRelease == null || time < plan.seatRelease) {
    scope = plan.loopFade > 0 ? 1 - smooth(time / plan.loopFade) : 0;
  }
  if (!scope) return weights;
  for (const side of sides) {
    const run = plan.runs?.[side]?.find(run => run.start <= time && (run.atEnd || time <= run.end));
    if (!run) continue;
    const enter = run.atStart ? 1 : smooth((time - run.start) / ramp);
    const leave = run.atEnd ? 1 : smooth((run.end - time) / ramp);
    weights[side] = scope * Math.min(enter, leave);
  }
  return protectDepartureStep(weights, plan.departureWalk, time, ramp);
}

function compileVertices(mesh) {
  const geometry = mesh.geometry;
  const {position, skinIndex, skinWeight} = geometry.attributes;
  if (!position || !skinIndex || !skinWeight) return [];
  const boneSides = mesh.skeleton.bones.map(bone => {
    const side = shoeSide.exec(clean(bone?.name))?.[1]?.[0];
    return side === "l" ? 1 : side === "r" ? 2 : 0;
  });
  const {index, drawRange} = geometry;
  const start = Math.max(0, drawRange.start);
  const end = Math.min(index?.count ?? position.count, start + drawRange.count);
  const groups = Array.isArray(mesh.material) ? geometry.groups : [{start, count: end - start, materialIndex: 0}];
  return groups.map(group => {
    const vertices = {left: [], right: []};
    const seen = new Set();
    const last = Math.min(end, group.start + group.count);
    for (let draw = Math.max(start, group.start); draw < last; draw++) {
      const id = index ? index.getX(draw) : draw;
      if (seen.has(id)) continue;
      seen.add(id);
      let left = 0, right = 0;
      for (let slot = 0; slot < skinWeight.itemSize; slot++) {
        const side = boneSides[skinIndex.getComponent(id, slot)];
        if (side === 1) left += skinWeight.getComponent(id, slot);
        if (side === 2) right += skinWeight.getComponent(id, slot);
      }
      if (left > .85 && left >= right) vertices.left.push(id);
      if (right > .85 && right > left) vertices.right.push(id);
    }
    return {group, vertices};
  });
}

function visibleInScene(mesh) {
  for (let node = mesh; node; node = node.parent) if (!node.visible) return false;
  return true;
}

// Call restore() before sampling and retargeting a new pose, then apply() before
// rendering. Use one instance per active actor and furniture contact plan.
// frame is the furniture coordinate system (Y up), and floorY is its local Y.
// sampleSoles() measures the current pose, including any applied correction.
export function createSeatGrounding({root, frame, plan}) {
  const joints = new Map(), meshes = [];
  const boneRoot = root.getObjectByName("bone_root") ?? root;
  boneRoot.traverse(node => {
    const key = clean(node.name);
    if (node.isBone && !joints.has(key)) joints.set(key, node);
  });
  root.traverse(node => {
    if (node.isSkinnedMesh) meshes.push({mesh: node, visited: {left: new Set(), right: new Set()}});
  });
  const pelvis = joints.get("bip001pelvis");
  const local = root.position.clone();
  const frameInverse = frame.matrixWorld.clone(), meshToFrame = frameInverse.clone();
  const chains = [];
  for (const side of sides) {
    const prefix = side === "left" ? "bip001l" : "bip001r";
    const [hip, knee, foot] = ["thigh", "calf", "foot"].map(name => joints.get(prefix + name));
    const goal = local.clone();
    const ik = createLimbConstraint(hip, knee, foot, out => out.copy(goal));
    if (!ik) continue;
    chains.push({
      side, hip, knee, foot, goal, ik,
      hipPoint: local.clone(), kneePoint: local.clone(), ankle: local.clone(),
      baseline: [hip, knee, foot].map(bone => ({bone, rotation: bone.quaternion.clone()})),
      weight: 0, drop: 0, deficit: 0, shortLink: 0,
    });
  }
  const pelvisBaseline = local.clone();
  const savedChains = [];
  let pelvisSaved = false;

  function updatePose() {
    frame.updateWorldMatrix(true, false);
    root.updateWorldMatrix(true, false);
    // SkinnedMesh updates its bind matrix inverse in updateMatrixWorld.
    root.updateMatrixWorld(true);
    frameInverse.copy(frame.matrixWorld).invert();
  }

  const pointInFrame = (node, out) => out.setFromMatrixPosition(node.matrixWorld).applyMatrix4(frameInverse);

  function sampleSoles() {
    updatePose();
    const result = {
      left: {ready: false, y: null, count: 0},
      right: {ready: false, y: null, count: 0},
    };
    for (const entry of meshes) {
      const {mesh} = entry;
      if (!visibleInScene(mesh)) continue;
      const geometry = mesh.geometry;
      const {index, drawRange} = geometry;
      const materialArray = Array.isArray(mesh.material);
      if (entry.geometry !== geometry || entry.index !== index || entry.indexVersion !== index?.version ||
          entry.start !== drawRange.start || entry.count !== drawRange.count ||
          entry.materialArray !== materialArray || entry.groups !== geometry.groups) {
        Object.assign(entry, {
          geometry, index, indexVersion: index?.version, start: drawRange.start, count: drawRange.count,
          materialArray, groups: geometry.groups, samples: compileVertices(mesh),
        });
      }
      meshToFrame.multiplyMatrices(frameInverse, mesh.matrixWorld);
      const visited = entry.samples.length > 1 ? entry.visited : null;
      if (visited) for (const side of sides) visited[side].clear();
      for (const {group, vertices} of entry.samples) {
        const material = materialArray ? mesh.material[group.materialIndex] : mesh.material;
        if (!material?.visible) continue;
        for (const side of sides) {
          const sole = result[side];
          for (const id of vertices[side]) {
            if (visited?.[side].has(id)) continue;
            visited?.[side].add(id);
            const y = mesh.getVertexPosition(id, local).applyMatrix4(meshToFrame).y;
            if (!Number.isFinite(y)) continue;
            sole.y = sole.ready ? Math.min(sole.y, y) : y;
            sole.ready = true;
            sole.count++;
          }
        }
      }
    }
    return result;
  }

  function restore() {
    if (pelvisSaved) pelvis.position.copy(pelvisBaseline);
    for (const chain of savedChains) {
      for (const {bone, rotation} of chain.baseline) bone.quaternion.copy(rotation);
    }
    if (pelvisSaved || savedChains.length) updatePose();
    pelvisSaved = false;
    savedChains.length = 0;
  }

  function apply(time, floorY) {
    const weights = seatGroundingWeights(plan, time);
    const status = {weights, pelvisSettlement: 0, legs: {}};
    if (!Number.isFinite(floorY) || !sides.some(side => weights[side] > 0)) return status;
    const soles = sampleSoles(), goals = [], active = [];
    for (const chain of chains) {
      const {side, hip, knee, foot, hipPoint, kneePoint, ankle, goal} = chain;
      const sole = soles[side];
      if (!sole.ready) continue;
      pointInFrame(hip, hipPoint);
      pointInFrame(knee, kneePoint);
      pointInFrame(foot, ankle);
      const a = hipPoint.distanceTo(kneePoint), b = kneePoint.distanceTo(ankle);
      // A large discrepancy usually means a mismatched floor or unsupported rig.
      chain.weight = Math.abs(sole.y - floorY) <= .16 ? weights[side] : 0;
      chain.drop = (sole.y - floorY) * chain.weight;
      ankle.y -= chain.drop;
      const horizontal = Math.hypot(hipPoint.x - ankle.x, hipPoint.z - ankle.z);
      const reachY = Math.sqrt(Math.max(0, (a + b) ** 2 - horizontal ** 2));
      chain.deficit = Math.max(0, hipPoint.y - ankle.y - reachY);
      chain.shortLink = Math.min(a, b);
      goal.copy(ankle).applyMatrix4(frame.matrixWorld);
      goals.push(chain);
      if (chain.weight > 0) active.push(chain);
    }

    if (goals.length === 2 && active.length && pelvis?.parent) {
      // A shared height error can be absorbed at the hips while keeping
      // knee angles. Any reach shortfall may also require a small hip shift.
      const [left, right] = goals;
      const weight = Math.min(left.weight, right.weight);
      const common = (left.drop + right.drop) * .5 * smooth(weight);
      const maxShift = Math.min(.045, left.shortLink * .25, right.shortLink * .25);
      const shift = Math.min(maxShift, Math.max(common, ...active.map(chain => chain.deficit)));
      if (shift > 1e-8) {
        pelvisBaseline.copy(pelvis.position);
        pelvisSaved = true;
        pointInFrame(pelvis, local);
        local.y -= shift;
        pelvis.position.copy(pelvis.parent.worldToLocal(local.applyMatrix4(frame.matrixWorld)));
        pelvis.updateWorldMatrix(true, true);
        status.pelvisSettlement = shift;
      }
    }

    for (const chain of goals) {
      // A hip shift must preserve the swing ankle's original world goal.
      if (!chain.weight && !status.pelvisSettlement) continue;
      for (const {bone, rotation} of chain.baseline) rotation.copy(bone.quaternion);
      savedChains.push(chain);
      chain.ik.solve();
      status.legs[chain.side] = {
        weight: chain.weight, goalError: chain.ik.error(), holdSwing: !chain.weight,
      };
    }
    return status;
  }

  return {apply, restore, sampleSoles};
}
