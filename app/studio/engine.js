import {fieldPlayback} from '/shared/field-walk.js';
import {recoverSkirt77} from './skirt-reference77.js';
import {fieldFace58,performanceLayers} from '/shared/face58.js';
import {previewParts,groundPreview} from '/shared/preview43.js';
import {createMotionEventTrack} from '/shared/motion-events.js';
import {observeModelBytes} from '/shared/load-progress.js';
/*
 * R11 reusable GLB motion player for the pinned model-viewer vendor.
 *
 * The player deliberately uses the viewer's already-loaded Three.js scene. It
 * keeps one visible model-viewer as the target and creates at most one hidden
 * model-viewer for the current donor. No Three.js bundle is imported here, so
 * the module remains compatible with the local model-viewer vendor.
 */

import {createAttachments, isWaistSkirtBone} from './attachments.js';
import {bindFieldSkin} from '/shared/local-binding.js';
import {createPropController,rescanProps104} from './props.js';
import {carry104} from '/carry104.js';
import {createToon} from './toon.js';
import {applyBoneBorrow, normalizeBoneBorrowMode, normalizeBoneBorrowStrength} from '/bone-borrow.js';
import {createFace} from './face.js';
import {carriedSeatSkirt,createLimbConstraint,hasAuthoredFrontSkirt} from './seat-actor.js';
import {createCarriedSeatContact,needsSeatedLegBasis} from './seat-contact.js';
import {createGripContact} from './grip-contact.js';
import {prepareWalkSkirt} from './seat-cloth.js';
import {createMotionEffects} from '/motion-effects.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const EPSILON = 1e-6;
const LOW_POWER_INTERVAL = 1000 / 30;
const requestFrame = callback => typeof globalThis.requestAnimationFrame === 'function'
  ? globalThis.requestAnimationFrame(callback)
  : globalThis.setTimeout(() => callback(globalThis.performance?.now?.() ?? Date.now()), 16);
const cancelFrame = handle => typeof globalThis.cancelAnimationFrame === 'function'
  ? globalThis.cancelAnimationFrame(handle)
  : globalThis.clearTimeout(handle);

function normalizedName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function canonicalBoneName(name) {
  let value = normalizedName(name);
  value = value.replace(/^mixamorig/, '').replace(/^armature/, '').replace(/^bip001/, '');
  value = value.replace(/^bone/, '');

  const side = value.match(/^(left|right|l|r)(.+)$/);
  const sideCode = side ? (side[1] === 'left' || side[1] === 'l' ? 'l' : 'r') : '';
  const part = side ? side[2] : value;
  if (/^(hips|hip|pelvis)$/.test(part)) return 'pelvis';
  if (/^spine\d*$/.test(part)) return part === 'spine' ? 'spine' : part;
  if (/^head$/.test(part)) return 'head';
  if (/^neck$/.test(part)) return 'neck';
  if (/^(hand|wrist)$/.test(part)) return sideCode + 'hand';
  if (/^(forearm|lowerarm|elbow)$/.test(part)) return sideCode + 'forearm';
  if (/^(upperarm|arm|shoulder)$/.test(part)) return sideCode + 'upperarm';
  if (/^(clavicle|collar)$/.test(part)) return sideCode + 'clavicle';
  if (/^(thigh|upperleg)$/.test(part)) return sideCode + 'thigh';
  if (/^(calf|lowerleg|shin|knee)$/.test(part)) return sideCode + 'calf';
  if (/^(foot|ankle)$/.test(part)) return sideCode + 'foot';
  if (/^(toe|toe0)$/.test(part)) return sideCode + 'toe';
  return sideCode + part;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function vectorArray(vector) {
  const values = [vector.x, vector.y, vector.z];
  return values.every(Number.isFinite) ? values : null;
}

function descriptorUrl(descriptor) {
  return descriptor?.url || descriptor?.src || descriptor?.file || descriptor?.modelUrl || '';
}

function descriptorKey(descriptor) {
  return descriptor?.id || descriptorUrl(descriptor) || '';
}

function sameDescriptor(left, right) {
  if (!left || !right) return false;
  const leftUrl = descriptorUrl(left);
  const rightUrl = descriptorUrl(right);
  // URL is authoritative when both descriptors carry one. This prevents a
  // refreshed same-id GLB (for example ?v=2) from reusing the old donor.
  if (leftUrl && rightUrl) return resolvedUrl(leftUrl) === resolvedUrl(rightUrl);
  const leftKey = descriptorKey(left);
  const rightKey = descriptorKey(right);
  return Boolean(leftKey && leftKey === rightKey);
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error || '未知错误');
}

function sceneOf(viewer) {
  const symbol = Object.getOwnPropertySymbols(viewer).find(key => key.description === 'scene');
  const scene = symbol ? viewer[symbol] : null;
  if (!scene?.model || !scene?.target || !scene?.mixer || typeof scene.queueRender !== 'function') {
    throw new Error('model-viewer 版本或内部场景接口不匹配');
  }
  return scene;
}

// model-viewer caches GLB source materials. Three allocates a separate skinning
// texture per live Skeleton, lazily on the first render of each clone.
const viewerSkeletons=new WeakMap();
function skeletonsOf(viewer) {
  const result=new Set();
  const key=Object.getOwnPropertySymbols(viewer).find(k=>k.description==='scene');
  viewer[key]?.model?.traverse(node=>{if(node.skeleton)result.add(node.skeleton);});
  return result;
}
function rememberSkinnedViewer(viewer) {
  if(viewerSkeletons.has(viewer))return;
  viewerSkeletons.set(viewer,skeletonsOf(viewer));
  viewer.addEventListener('load',refreshSkeletons);
}
function refreshSkeletons(event) {
  const viewer=event.currentTarget,next=skeletonsOf(viewer);
  for(const previous of viewerSkeletons.get(viewer) || []) {
    if(!next.has(previous))previous.dispose();
  }
  viewerSkeletons.set(viewer,next);
}
function releaseSkinnedViewer(viewer) {
  viewer.removeEventListener('load',refreshSkeletons);
  const remaining=new Set([...(viewerSkeletons.get(viewer)||[]),...skeletonsOf(viewer)]);
  for(const skeleton of remaining)skeleton.dispose();
  viewerSkeletons.delete(viewer);
}

function updateScene(scene) {
  scene.model.updateWorldMatrix?.(true, true);
  scene.updateMatrixWorld?.(true);
}

export function characterBounds(scene, meshes, surfaces) {
  const inverse = scene.target.matrixWorld.clone().invert();
  const matrix = inverse.clone();
  const point = scene.target.position.clone();
  const min = point.clone().setScalar(Infinity);
  const max = point.clone().setScalar(-Infinity);
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    const position = geometry.getAttribute('position');
    if (!position) continue;
    const indices = geometry.index;
    const {start, count} = geometry.drawRange;
    const end = Math.min(indices?.count ?? position.count, start + count);
    const groups = Array.isArray(mesh.material)
      ? geometry.groups.filter(group => mesh.material[group.materialIndex]?.visible)
      : mesh.material?.visible ? [{start, count:end - start}] : [];
    const visited = new Set();
    const vertices = surfaces && new Float32Array(position.count * 3);
    const triangles = surfaces && [];
    matrix.multiplyMatrices(inverse, mesh.matrixWorld);
    for (const group of groups) {
      for (let i = Math.max(start,group.start); i < Math.min(end,group.start+group.count); i++) {
        const index = indices ? indices.getX(i) : i;
        if (triangles) triangles.push(index);
        if (visited.has(index)) continue;
        visited.add(index);
        mesh.getVertexPosition(index,point).applyMatrix4(matrix);
        if (vertices) point.toArray(vertices,index*3);
        if (!Number.isFinite(point.lengthSq())) continue;
        min.min(point);
        max.max(point);
      }
    }
    if (triangles?.length) surfaces.push({vertices,triangles});
  }
  return Number.isFinite(min.x) ? {min,max} : null;
}

// Test the sight line against the posed, visible prop triangles. An empty
// cockpit and the solid wall around it can have identical bounding boxes.
function propBlocks(point, direction, surfaces) {
  const a=point.clone(),b=a.clone(),edge=a.clone(),offset=a.clone(),p=a.clone(),q=a.clone();
  for (const {vertices,triangles} of surfaces) {
    for (let i=0;i+2<triangles.length;i+=3) {
      a.fromArray(vertices,3*triangles[i]);
      b.fromArray(vertices,3*triangles[i+1]).sub(a);
      edge.fromArray(vertices,3*triangles[i+2]).sub(a);
      p.crossVectors(direction,edge);
      const det=b.dot(p);
      if (Math.abs(det)<1e-9) continue;
      offset.subVectors(point,a);
      const u=offset.dot(p)/det;
      if (u<0 || u>1) continue;
      q.crossVectors(offset,b);
      const v=direction.dot(q)/det;
      if (v>=0 && u+v<=1 && edge.dot(q)/det>0.002) return true;
    }
  }
  return false;
}

function actorView(destination, surfaces) {
  const {scene,snapshot}=destination;
  const positionOf=record=>record && scene.target.worldToLocal(record.node.getWorldPosition(record.node.position.clone()));
  const bone=key=>positionOf(snapshot.byCanonical.get(key)?.[0]);
  const head=positionOf(snapshot.head), neck=bone('neck');
  if (!head || !neck) return {theta:0,phi:Math.PI*0.4};
  const eye=side=>positionOf(snapshot.byExact.get('bip001xtraeye'+side)?.[0]);
  const leftEye=eye('l'),rightEye=eye('r');
  const hasEyes=leftEye && rightEye && leftEye.distanceTo(rightEye)>0.01;
  const left=hasEyes ? leftEye : bone('lupperarm'),right=hasEyes ? rightEye : bone('rupperarm');
  // In a frontal pose the actor's left eye projects to screen right.
  const front=left && right ? Math.atan2(right.z-left.z,left.x-right.x) : 0;
  const eyeHeight=Math.max(head.distanceTo(neck),0.03);
  const face=head.clone();
  face.y+=eyeHeight;
  const chest=bone('spine2') ?? bone('spine');
  const probes=hasEyes ? [[leftEye,8],[rightEye,8],[head,2]]
    : [[face,8],[head,3]];
  probes.push([neck,1],[chest,0.6],[bone('lhand'),0.2],[bone('rhand'),0.2]);
  let best=null;
  for (const pitch of [22,32,40,48]) {
    for (const offset of [12,-12,0,28,-28,55,-55]) {
      const theta=front+offset*Math.PI/180,phi=(90-pitch)*Math.PI/180;
      // Prefer a front three-quarter shot when several directions expose the face.
      let cost=0.032*Math.abs(Math.abs(offset)-12)+0.022*(pitch-22);
      if (best && cost>=best.cost) continue;
      const direction=head.clone().set(Math.sin(theta)*Math.sin(phi),Math.cos(phi),Math.cos(theta)*Math.sin(phi));
      for (const [point,weight] of probes) {
        if (point && propBlocks(point,direction,surfaces)) cost+=weight;
        if (best && cost>=best.cost) break;
      }
      if (!best || cost<best.cost) best={theta,phi,cost};
      if (cost===0) return best;
    }
  }
  return best;
}

function fitCharacterOrbit(min, max, theta, phi, aspect, padding) {
  const center = min.clone().add(max).multiplyScalar(0.5);
  const half = max.clone().sub(center);
  const right = min.clone().set(Math.cos(theta),0,-Math.sin(theta));
  const forward = min.clone().set(
    Math.sin(phi)*Math.sin(theta),Math.cos(phi),Math.sin(phi)*Math.cos(theta),
  );
  const up = forward.clone().cross(right);
  const corner = min.clone();
  const tangent = Math.tan(Math.PI / 12); // Half of the 30° vertical field of view.
  let radius = 0.1;
  for (const x of [-half.x,half.x]) {
    for (const y of [-half.y,half.y]) {
      for (const z of [-half.z,half.z]) {
        corner.set(x,y,z);
        const depth = corner.dot(forward);
        const vertical = Math.abs(corner.dot(up)) / tangent;
        const horizontal = Math.abs(corner.dot(right)) / (tangent * aspect);
        radius = Math.max(radius,depth+padding*Math.max(vertical,horizontal));
      }
    }
  }
  return {center,radius};
}

function resolvedUrl(url) {
  if (!url) return '';
  try { return new URL(url, document.baseURI).href; } catch { return String(url); }
}

function currentViewerUrl(viewer) {
  return resolvedUrl(viewer.src || viewer.getAttribute?.('src') || '');
}

const viewerProgress = new WeakMap();
const failedViewerSource = new WeakMap();

function progressFor(viewer) {
  let state = viewerProgress.get(viewer);
  if (!state) {
    state = {busy: false};
    viewerProgress.set(viewer, state);
    viewer.addEventListener('progress', event => {
      const total = event.detail?.totalProgress;
      if (Number.isFinite(total)) state.busy = total < 1;
    });
  }
  return state;
}

function waitForViewer(viewer, timeoutMs, expectedUrl, signal, onProgress) {
  if (signal.aborted) return Promise.reject(signal.reason);
  // A progress event has no source URL. If the visible viewer was already
  // loading, its aggregate can include the previous source.
  const reportProgress = onProgress && !progressFor(viewer).busy;
  return new Promise((resolve, reject) => {
    let timer = 0, hasBytes = false;
    const unsubscribe = observeModelBytes(viewer,expectedUrl,onProgress && (reading=>{
      if (currentViewerUrl(viewer) !== expectedUrl || signal.aborted) return;
      hasBytes = true;
      onProgress(reading.fraction,reading);
    }));
    const clean = () => {
      unsubscribe();
      clearTimeout(timer);
      viewer.removeEventListener('load', onLoad);
      viewer.removeEventListener('error', onError);
      if (reportProgress) viewer.removeEventListener('progress', onViewerProgress);
      signal.removeEventListener('abort', onAbort);
    };
    const onLoad = event => {
      const eventUrl = resolvedUrl(event?.detail?.url || '');
      if (eventUrl && eventUrl !== expectedUrl) return;
      if (currentViewerUrl(viewer) !== expectedUrl) return;
      clean();
      try {
        const scene = sceneOf(viewer);
        if (resolvedUrl(scene.url) !== expectedUrl) {
          reject(new Error('viewer 未切换到请求的 GLB'));
          return;
        }
        resolve(scene);
      } catch (error) { reject(error); }
    };
    const onViewerProgress = event => {
      const {reason, totalProgress} = event.detail || {};
      if (hasBytes || reason !== 'model-load' || currentViewerUrl(viewer) !== expectedUrl) return;
      if (Number.isFinite(totalProgress) && totalProgress > 0 && totalProgress < 1) {
        onProgress(totalProgress);
      }
    };
    const onError = event => {
      const eventUrl = resolvedUrl(event.detail?.url || event.detail?.sourceError?.response?.url || '');
      if (eventUrl && eventUrl !== expectedUrl) return;
      if (currentViewerUrl(viewer) !== expectedUrl) return;
      clean();
      failedViewerSource.set(viewer, expectedUrl);
      // The pinned vendor caches failed GLTF loads too. Evict this source so
      // retry can actually request it again instead of reusing the failure.
      for (let owner = viewer; owner; owner = Object.getPrototypeOf(owner)) {
        const renderer = Object.getOwnPropertySymbols(owner).find(key => key.description === 'renderer');
        if (!renderer) continue;
        viewer[renderer]?.loader?.constructor.delete?.(viewer.src).catch(() => {});
        break;
      }
      reject(Object.assign(new Error('GLB 加载失败'), {modelUrl:expectedUrl}));
    };
    const onAbort = () => {
      clean();
      reject(signal.reason);
    };
    timer = setTimeout(() => {
      clean();
      failedViewerSource.set(viewer, expectedUrl);
      reject(Object.assign(new Error('GLB 加载超时'), {modelUrl:expectedUrl}));
    }, timeoutMs);
    // Do not use `{once:true}` here: a stale load event from the previous src
    // must be ignored while the listener remains armed for the requested URL.
    viewer.addEventListener('load', onLoad);
    viewer.addEventListener('error', onError);
    if (reportProgress) viewer.addEventListener('progress', onViewerProgress);
    signal.addEventListener('abort', onAbort, {once:true});
  });
}

const restSnapshotCache = new WeakMap();
const pairCache = new WeakMap();
const animationTables = new WeakMap();

const BODY_CONTROL = /^(?:bip001(?:pelvis|spine\d*|head|neck|[lr](?:hand|foot|thigh|calf|upperarm|forearm|clavicle|finger\d*))|hips|head|spine\d*)$/;
const HEADWEAR = /(?:^|[_. -])(?:hat|cap|helmet|headwear)(?=$|[_. 0-9-])/i;
const EXCLUDED_HEAD_BRANCH = /(?:^|[_. -])(?:hair|face|eye|mouth|brow|halo|cape|weapon|prop|skirt|cloth)(?=$|[_. 0-9-])/i;

function worldRotation(node, out) {
  node.getWorldQuaternion(out);
  if ([out.x, out.y, out.z, out.w].every(Number.isFinite)) return out;
  const chain = [];
  for (let parent = node; parent; parent = parent.parent) chain.push(parent);
  out.identity();
  for (let i = chain.length - 1; i >= 0; --i) out.multiply(chain[i].quaternion);
  return out.normalize();
}

function renderedBranchNodes(model) {
  const nodes = new Set();
  const mark = node => {
    while (node && !nodes.has(node)) { nodes.add(node); node = node.parent; }
  };
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (!mesh.isSkinnedMesh) { mark(mesh.parent); return; }
    const index = mesh.geometry.getAttribute('skinIndex'), weight = mesh.geometry.getAttribute('skinWeight');
    if (!index || !weight) return;
    const used = new Set();
    for (let i = 0; i < index.count; i++) {
      for (let j = 0; j < Math.min(index.itemSize, weight.itemSize); j++) {
        if (weight.getComponent(i,j) > EPSILON) used.add(index.getComponent(i,j));
      }
    }
    for (const id of used) mark(mesh.skeleton.bones[id]);
  });
  return nodes;
}

function isWeightedHeadwear(record, head, snapshot) {
  if (!head || !record.node.isBone || !snapshot.weighted.has(record.node)) return false;
  let found = false;
  for (let n = record.node; n; n = n.parent) {
    if (n === head.node) return found;
    if (EXCLUDED_HEAD_BRANCH.test(n.name)) return false;
    found ||= HEADWEAR.test(n.name);
  }
  return false;
}

// Imported equipment may have its own Bone_Head above the entire humanoid.
function anatomicalHead(byCanonical) {
  const heads = byCanonical.get('head') || [];
  const onNeck = heads.filter(head => head.parentCanonical === 'neck');
  if (onNeck.length === 1) return onNeck[0];
  const candidates = onNeck.length ? onNeck : heads;
  for (const name of ['bip001head', 'mixamorighead', 'head']) {
    const exact = candidates.filter(record => record.exact === name);
    if (exact.length === 1) return exact[0];
  }
  return candidates.length === 1 ? candidates[0] : null;
}

// Some rigs animate a wrist or ankle Transform at the end of a skinned
// limb without listing that endpoint as a skin joint. It is valid pose
// data when borrowed, but it cannot establish contact with visible skin.
function animatedLimbEndpoint(node, clips) {
  if (!node.parent?.isBone || !node.parent.parent?.isBone) return false;
  const match = /^([lr])(hand|foot)$/.exec(canonicalBoneName(node.name));
  if (!match) return false;
  const [, side, part] = match;
  const arm = part === 'hand';
  if (canonicalBoneName(node.parent.name) !== side + (arm ? 'forearm' : 'calf') ||
      canonicalBoneName(node.parent.parent.name) !== side + (arm ? 'upperarm' : 'thigh')) return false;
  const rotation = node.name + '.quaternion';
  return clips?.some(clip => clip.tracks.some(track => track.name === rotation)) ?? false;
}

function snapshotScene(scene) {
  const cached = restSnapshotCache.get(scene.model);
  if (cached?.scene === scene) {
    scene.mixer.stopAllAction();
    restoreRest(cached);
    return cached;
  }
  scene.mixer.stopAllAction();
  updateScene(scene);
  const frameInverse = scene.target
    .getWorldQuaternion(scene.model.quaternion.clone()).invert();
  const records = [];
  const meshes = [];
  const byCanonical = new Map();
  const byExact = new Map();
  const walkTraitNames = new Map();
  const parentsOfBones = new Set();
  scene.model.traverse(bone => {
    if (!bone.isBone) return;
    for (let n = bone.parent; n && n !== scene.model && !parentsOfBones.has(n); n = n.parent) parentsOfBones.add(n);
  });
  scene.model.traverse(node => {
    if (node.isMesh) {
      const haloRest = [].concat(node.material||[]).some(m=>/halo/i.test(m?.name||''))
        ? scene.target.matrixWorld.clone().invert().multiply(node.matrixWorld) : null;
      meshes.push({node, visible:node.visible, haloRest});
    }
    const exact = normalizedName(node.name);
    // A donor can key a Transform that never appears in its skin's joint list.
    if (HAIR_SEGMENT.test(exact) || TORSO_AUX.test(exact)) {
      walkTraitNames.set(exact,(walkTraitNames.get(exact) ?? 0) + 1);
    }
    let poseEndpoint = false;
    if (!node.isBone) {
      if (node.isMesh) return;
      if (!parentsOfBones.has(node) || !BODY_CONTROL.test(exact)) {
        poseEndpoint = animatedLimbEndpoint(node, scene.animations);
        if (!poseEndpoint) return;
      }
    }
    const canonical = canonicalBoneName(node.name);
    const record = {
      node,
      poseEndpoint,
      name: node.name,
      exact,
      canonical,
      parentCanonical: canonicalBoneName(node.parent?.name),
      q: frameInverse.clone().multiply(worldRotation(node,node.quaternion.clone())),
      p: scene.target.worldToLocal(node.getWorldPosition(node.position.clone())),
      localQ: node.quaternion.clone(),
      localP: node.position.clone(),
      localS: node.scale.clone(),
      worldMatrix:node.matrixWorld.clone(),
      parentMatrix:node.parent ? node.parent.matrixWorld.clone() : node.matrixWorld.clone().identity(),
      order:records.length,
    };
    records.push(record);
    if (!byExact.has(exact)) byExact.set(exact, []);
    if (!byCanonical.has(canonical)) byCanonical.set(canonical, []);
    byExact.get(exact).push(record);
    byCanonical.get(canonical).push(record);
  });
  const snapshot = {scene, frameInverse, records, meshes, byExact, byCanonical, walkTraitNames,
    head:anatomicalHead(byCanonical), weighted:renderedBranchNodes(scene.model)};
  if (snapshot.head) snapshot.head.stageRest=scene.target.matrixWorld.clone().invert().multiply(snapshot.head.worldMatrix);
  restSnapshotCache.set(scene.model, snapshot);
  return snapshot;
}

// Full field-interaction GLBs key their own facial meshes. Reuse the ordinary
// motion room's face mapping for these donors in either furniture stage.
export function embeddedSeatFace(target, donor, group) {
  const snapshot = (root, mixer) => snapshotScene({model:root, target:group, mixer});
  return createFace({destination:{snapshot:snapshot(target.root,target.scene.mixer)},
    source:{snapshot:snapshot(donor.root,donor.child.mixer)}});
}

function restoreRest(snapshot, restoreMeshes = true) {
  for (const record of snapshot.records) {
    record.node.position.copy(record.localP);
    record.node.quaternion.copy(record.localQ);
    record.node.scale.copy(record.localS);
  }
  if (restoreMeshes) for (const entry of snapshot.meshes) entry.node.visible = entry.visible;
  updateScene(snapshot.scene);
}

function pickCandidate(source, candidates, used, ambiguous) {
  const available = candidates.filter(candidate => !used.has(candidate.node));
  if (!available.length) return null;
  if (available.length === 1) return available[0];
  const scored = available.map(candidate => {
    let score = 0;
    if (candidate.parentCanonical === source.parentCanonical) score += 4;
    if (canonicalBoneName(candidate.node.parent?.parent?.name) ===
        canonicalBoneName(source.node.parent?.parent?.name)) score += 2;
    if (normalizedName(candidate.node.name) === source.exact) score += 1;
    return {candidate, score};
  }).sort((a, b) => b.score - a.score);
  if (scored.length > 1 && scored[0].score === scored[1].score) {
    ambiguous.push({
      source: source.name,
      candidates: scored.map(item => item.candidate.name),
      chosen: null,
    });
    return null;
  }
  return scored[0].candidate;
}

// A leg may have both a main calf and a small, independently keyed knee
// below it. Only collapse a two-way alias claim when the thigh, foot and
// direct auxiliary child all confirm which bone controls the limb.
function principalCalf(sources, to, source, destination) {
  if (sources.length !== 2 || !/^[lr]calf$/.test(to.canonical)) return null;
  const side = to.canonical[0], thigh = side + 'thigh', foot = side + 'foot';
  const leg = sources.find(r => r.parentCanonical === thigh);
  const knee = sources.find(r => r !== leg);
  if (!leg || leg.canonical !== to.canonical || knee.canonical !== to.canonical ||
      !/knee$/.test(knee.exact) || !/(calf|lowerleg|shin)$/.test(leg.exact) ||
      knee.node.parent !== leg.node || knee.node.children.length ||
      !leg.node.children.some(n => n.isBone && canonicalBoneName(n.name) === foot) ||
      to.parentCanonical !== thigh || !source.weighted.has(leg.node) ||
      !destination.weighted.has(to.node) || !to.node.isBone ||
      destination.byCanonical.get(to.canonical)?.length !== 1) return null;
  return leg;
}

function makePairs(source, destination) {
  const pairs = [];
  const missing = [];
  const ambiguous = [];
  const used = new Set();
  const matched = new Map();
  const sourceHead = source.head, targetHead = destination.head;
  function compatibleHead(from, to) {
    return from.canonical !== 'head' || (from === sourceHead) === (to === targetHead);
  }
  function matchPass(candidatesFor) {
    const claims = new Map();
    for (const from of source.records) {
      if (matched.has(from)) continue;
      const to = pickCandidate(from, candidatesFor(from), used, ambiguous);
      if (!to) continue;
      if (!claims.has(to)) claims.set(to, []);
      claims.get(to).push(from);
    }
    for (const [to, sources] of claims) {
      const owner = sources.length === 1 ? sources[0] : principalCalf(sources, to, source, destination);
      if (owner) {
        matched.set(owner, to);
        used.add(to.node);
      } else {
        for (const from of sources) ambiguous.push({source:from.name, candidates:[to.name], chosen:null});
      }
    }
  }
  // Reserve exact identities across the entire rig before using aliases.
  matchPass(from => (destination.byExact.get(from.exact) || []).filter(to => compatibleHead(from, to)));
  matchPass(from => {
    if (from.canonical === 'head' && from !== sourceHead) return [];
    return (destination.byCanonical.get(from.canonical) || [])
      .filter(to => to.exact !== from.exact && compatibleHead(from, to));
  });
  const ratio = measureHeight(destination).value / measureHeight(source).value;
  for (const sourceRecord of source.records) {
    const targetRecord = matched.get(sourceRecord);
    if (!targetRecord) {
      missing.push({source: sourceRecord.name, canonical: sourceRecord.canonical});
      continue;
    }
    // ev() keys local translations to *weighted headwear on both rigs*. Giving
    // the same treatment to ordinary limb translations stretches the target.
    let positionBasis = null;
    if (isWeightedHeadwear(sourceRecord,sourceHead,source) && isWeightedHeadwear(targetRecord,targetHead,destination)
        && Math.abs(targetRecord.parentMatrix.determinant()) > 1e-12 && Math.abs(sourceHead.worldMatrix.determinant()) > 1e-12) {
      const basis = targetRecord.parentMatrix.clone().invert().multiply(targetHead.worldMatrix)
        .multiply(targetHead.worldMatrix.clone().makeScale(ratio,ratio,ratio))
        .multiply(sourceHead.worldMatrix.clone().invert()).multiply(sourceRecord.parentMatrix);
      positionBasis = targetRecord.node.normalMatrix.clone().setFromMatrix4(basis);
    }
    pairs.push(rotationPair(sourceRecord, targetRecord, positionBasis));
  }
  pairs.sort((a,b) => a.target.order-b.target.order);
  return {pairs, missing, ambiguous};
}

function rotationPair(source, target, positionBasis = null) {
  return {
    source, target, positionBasis,
    adjustment: source.q.clone().invert().multiply(target.q),
    scratchQ: target.q.clone(),
    parentQ: target.q.clone(),
    scratchP: target.p.clone(),
  };
}

function cachedMakePairs(source, destination) {
  let destinations = pairCache.get(source);
  if (!destinations) {
    destinations = new WeakMap();
    pairCache.set(source, destinations);
  }
  let mapping = destinations.get(destination);
  if (!mapping) {
    mapping = makePairs(source, destination);
    destinations.set(destination, mapping);
  }
  return mapping;
}

// Some rigs drive all limb deformation through twist bones. Their anatomical
// parents are ordinary Transforms, even though they move the whole limb.
// Opt in only for two complete, unique articulated chains. Never claim a
// limb based solely on an alias, a prop bone or a partial humanoid.
const primaryBody = ['pelvis','spine','spine1','neck','head',
  ...['l','r'].flatMap(side=>['clavicle','upperarm','forearm','hand','thigh','calf','foot'].map(x=>side+x))];
function completeControlChain(snapshot) {
  const get = name => snapshot.byCanonical.get(name)?.[0];
  if (!primaryBody.every(k=>snapshot.byCanonical.get(k)?.length===1 &&
      snapshot.weighted.has(get(k).node) && !get(k).poseEndpoint)) return false;
  function chain(...names) {
    return names.slice(1).every((name,i)=>{
      const child=get(name), parent=get(names[i]);
      const span=child.p.distanceTo(parent.p);
      if (!Number.isFinite(span) || span<1e-6) return false;
      for(let node=child.node.parent; node; node=node.parent) {
        if (node===parent.node) return true;
        if (primaryBody.includes(canonicalBoneName(node.name))) return false;
      }
      return false;
    });
  }
  return snapshot.head===get('head') && chain('pelvis','spine','spine1','neck','head') &&
    ['l','r'].every(d=>chain('spine1',d+'clavicle',d+'upperarm',d+'forearm',d+'hand') &&
                       chain('pelvis',d+'thigh',d+'calf',d+'foot'));
}
function borrowedControls(mapping, source, destination, clip) {
  if (!completeControlChain(source) || !completeControlChain(destination)) return null;
  const core=mapping.pairs.filter(p=>primaryBody.includes(p.source.canonical) &&
      p.target.canonical===p.source.canonical);
  if (core.length!==primaryBody.length ||
      !core.some(p=>!p.target.node.isBone || !p.source.node.isBone)) return null;
  // GLTFLoader keeps in/value/out on a CUBICSPLINE rotation, i.e. 12
  // floats per key. The mixer evaluates it. Never send tangents as rotations.
  const rotations=new Set(clip.tracks.filter(t=>t.name.endsWith('.quaternion') &&
      (t.getValueSize()===4 || (t.getValueSize()===12 && t.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline)))
    .map(t=>t.name.slice(0,-11)));
  const active=core.filter(p=>rotations.has(p.source.node.name)||rotations.has(p.source.node.uuid));
  if (!active.some(p=>['pelvis','spine','spine1'].includes(p.source.canonical)) ||
      !active.some(p=>/upperarm|thigh/.test(p.source.canonical))) return null;
  // Include passive parents/endpoints so inherited world rotations are
  // resolved through the target hierarchy. Keep its lengths, scale and root.
  return {...mapping,pairs:core.map(p=>({...p,positionBasis:null})), articulated:true};
}
function experimentalPairs(mapping, source, destination, clip) {
  const articulated=borrowedControls(mapping, source, destination, clip);
  if (articulated) return articulated;
  const rotations = new Map(clip.tracks.filter(track =>
    track.name.endsWith('.quaternion') && track.getValueSize() === 4
  ).map(track => [track.name, track.values]));
  const isRootOrEffect = /(?:^|[_. -])(?:root|dummy|fx)(?:$|[_. -])/i;
  const pairs = mapping.pairs.filter(({source:from,target:to}) => {
    if (!from.node.isBone || !to.node.isBone || isRootOrEffect.test(from.name) || isRootOrEffect.test(to.name)) return false;
    if (!source.weighted.has(from.node) || !destination.weighted.has(to.node)) return false;
    const name = from.node.name + '.quaternion';
    const values = rotations.get(name) ?? rotations.get(from.node.uuid + '.quaternion');
    if (!values?.length) return false;
    const rest = from.localQ;
    for (let i=0;i<values.length;i+=4) {
      const dot = rest.x*values[i] + rest.y*values[i+1] + rest.z*values[i+2] + rest.w*values[i+3];
      if (Number.isFinite(dot) && Math.abs(dot) < 1 - EPSILON) return true;
    }
    return false;
  }).map(pair => ({...pair,positionBasis:null}));
  return {...mapping,pairs};
}

const JOINT_EFFECT = /(?:^|[_. -])(?:root\d*|dummy\d*|fx\d*)(?=$|[_. -])|^(?:armature|bip001)$/i;
const JOINT_ACCESSORY = /(?:^|[_. -])(?:weapon\d*|railgun\w*|dron(?:e)?|bag\d*|prop\d*|halo\d*|emotion\d*|eye[a-z]*\d*|face\d*|mouth\d*|tongue\d*)(?=$|[_. -])/i;
const BODY_MESH = /(?:^|[_. -])(?:body|torso)(?=$|[_. 0-9-])/i;

function primarySkin({scene, records}) {
  const graph = scene.currentGLTF?.correlatedSceneGraph;
  const json = scene.currentGLTF?.parser?.json;
  const associations = graph?.threeObjectMap;
  const groups = new Map();
  let unidentified = false;

  // Room motion starts under a hidden staging frame. Visibility within the
  // model is relevant, and the staging frame above the GLB is intentional.
  scene.model.traverseVisible(mesh => {
    if (!mesh.isSkinnedMesh || JOINT_EFFECT.test(mesh.name) || JOINT_ACCESSORY.test(mesh.name)) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!materials.some(material => material && material.visible !== false)) return;
    const indices = mesh.geometry.getAttribute('skinIndex');
    const weights = mesh.geometry.getAttribute('skinWeight');
    if (!indices || !weights) return;

    let skin, body = false;
    for (let n = mesh; n && n !== scene.model; n = n.parent) {
      if (JOINT_EFFECT.test(n.name) || JOINT_ACCESSORY.test(n.name)) return;
      const def = json?.nodes?.[associations?.get(n)?.nodes];
      body ||= BODY_MESH.test(n.name) || BODY_MESH.test(def?.name ?? '');
      if (def?.skin !== undefined) {
        skin = json.skins?.[def.skin];
        break;
      }
    }
    if (!skin?.joints?.length || !mesh.skeleton) {
      unidentified = true;
      return;
    }

    const bones = mesh.skeleton.bones;
    if (bones.length !== skin.joints.length ||
        !skin.joints.every((node, slot) => associations.get(bones[slot])?.nodes === node)) {
      unidentified = true;
      return;
    }

    const used = new Set();
    for (let i = 0; i < Math.min(indices.count, weights.count); i++) {
      for (let j = 0; j < Math.min(indices.itemSize, weights.itemSize); j++) {
        const index = indices.getComponent(i,j), weight = weights.getComponent(i,j);
        if (Number.isInteger(index) && index >= 0 && index < bones.length &&
            Number.isFinite(weight) && weight > EPSILON) used.add(index);
      }
    }
    if (!used.size) return;

    const key = skin.joints.join(',');
    let group = groups.get(key);
    if (!group) groups.set(key, group = {skin, bones, used:new Set(), body:false, roots:new Set()});
    if (body && !group.body) group.used.clear();
    if (body || !group.body) for (const index of used) group.used.add(index);
    group.body ||= body;
    group.roots.add(skin.skeleton);
  });

  if (unidentified) return {reason:'可见蒙皮无法核对 GLB 关节顺序'};
  const bodies = [...groups.values()].filter(group => group.body);
  const candidates = bodies.length ? bodies : [...groups.values()];
  if (!candidates.length) return {reason:'没有可见的加权蒙皮'};
  if (candidates.length !== 1) return {reason:'多套可见蒙皮，无法确定主体'};
  const {skin, bones, used, roots} = candidates[0];
  const recordsByNode = new Map(records.map(record => [record.node,record]));
  return {slots:skin.joints.map((index,slot)=>{
    const bone=bones[slot], record=recordsByNode.get(bone);
    if (!record || !validRotation(record.localQ) || !validRotation(record.q)) return null;
    let mimic=used.has(slot) && !roots.has(index) && !JOINT_EFFECT.test(bone.name);
    for (let node=bone; mimic && node && node!==scene.model; node=node.parent) {
      mimic=!JOINT_ACCESSORY.test(node.name);
    }
    return {index, record, mimic};
  })};
}

function validRotation(q) {
  const magnitude = Math.hypot(q.x,q.y,q.z,q.w);
  return Number.isFinite(magnitude) && magnitude > EPSILON;
}

function hasRotationDelta(track, rest) {
  if (!track?.times.length || !track.values.every(Number.isFinite)) return false;
  const {times, values} = track;
  if (!times.every((time,i) => Number.isFinite(time) && (i === 0 || time > times[i-1]))) return false;
  const cubic = track.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline === true;
  const stride = cubic ? 12 : 4;
  if (values.length !== times.length * stride) return false;
  const restLength = Math.hypot(rest.x,rest.y,rest.z,rest.w);
  const differs = (x,y,z,w) => {
    const length = Math.hypot(x,y,z,w);
    if (!Number.isFinite(length) || length <= EPSILON) return false;
    const dot = (x*rest.x + y*rest.y + z*rest.z + w*rest.w) / (length*restLength);
    return Math.abs(dot) < 1 - EPSILON;
  };
  let changed = false;
  for (let i = cubic ? 4 : 0; i < values.length; i += stride) {
    const [x,y,z,w] = values.subarray(i,i+4);
    if (Math.hypot(x,y,z,w) <= EPSILON) return false;
    changed ||= differs(x,y,z,w);
  }
  if (changed || !cubic) return changed;
  const sampler = track.createInterpolant();
  return times.some((time,i) => i > 0 && [.25,.5,.75].some(fraction => {
    const sample = sampler.evaluate(times[i-1] + (time-times[i-1])*fraction);
    return differs(...sample);
  }));
}

function matchJointOrder(source, destination, info) {
  const from=primarySkin(source), to=from.slots?primarySkin(destination):null;
  const jointOptions={mimic:[], 'raw-rotation':[], 'raw-trs':[]};
  const reason=!from.slots?'供体：'+from.reason:!to.slots?'出镜角色：'+to.reason:null;
  if (reason) return {jointOptions,reason};
  const channels = source.scene.currentGLTF.parser.json.animations[info.index]?.channels ?? [];
  const authored = new Map();
  for (const channel of channels) {
    const set = authored.get(channel.target.node) || new Set();
    set.add(channel.target.path);
    authored.set(channel.target.node, set);
  }
  const tracks = new Map(info.clip.tracks.map(track => [track.name,track]));
  for (let slot=0; slot<Math.min(from.slots.length,to.slots.length); slot++) {
    const a=from.slots[slot], b=to.slots[slot];
    const paths=a && authored.get(a.index);
    if (!b || !paths) continue;
    const {node,localQ}=a.record;
    const track=property=>tracks.get(node.name+'.'+property) ?? tracks.get(node.uuid+'.'+property);
    const rotation=paths.has('rotation') && track('quaternion');
    const position=paths.has('translation') && track('position');
    const scale=paths.has('scale') && track('scale');
    if (!rotation && !position && !scale) continue;
    const pair={...rotationPair(a.record,b.record),jointSlot:slot,authored:{rotation:Boolean(rotation),position:Boolean(position),scale:Boolean(scale)}};
    jointOptions['raw-trs'].push(pair);
    if (rotation) {
      jointOptions['raw-rotation'].push(pair);
      if (a.mimic && b.mimic && hasRotationDelta(rotation,localQ)) jointOptions.mimic.push(pair);
    }
  }
  for (const pairs of Object.values(jointOptions)) pairs.sort((a,b)=>a.target.order-b.target.order);
  return {jointOptions,reason:null};
}

function findRecord(snapshot, names) {
  for (const name of names) {
    const canonical = canonicalBoneName(name);
    const found = snapshot.byCanonical.get(canonical);
    if (found?.length) return found[0];
  }
  return null;
}

function measureHeight(snapshot) {
  const head = snapshot.head;
  const feet = [findRecord(snapshot, ['left foot', 'Bip001 L Foot']),
    findRecord(snapshot, ['right foot', 'Bip001 R Foot'])].filter(f => f && !f.poseEndpoint);
  const hips = findRecord(snapshot, ['pelvis', 'hips', 'Bip001 Pelvis']);
  const lowest = feet.length ? Math.min(...feet.map(f => f.p.y)) : 0;
  const hipHeight = feet.length && hips ? hips.p.y-lowest : NaN;
  return {value:head ? Math.max(.01,head.p.y-lowest) : 1,
    source:head ? (feet.length ? 'head-to-lowest-foot' : 'head-to-origin') : 'unit-fallback',
    hipHeightAboveFeet: Number.isFinite(hipHeight) && hipHeight>0 ? hipHeight : null};
}

function animationTable(scene) {
  const cached = animationTables.get(scene.model);
  if (cached) return cached;
  // GLTFLoader resolves JSON animations[] in order. The pinned vendor assigns
  // that array to ModelScene.animations; its separate name map loses duplicates.
  const gltf = scene.currentGLTF;
  const definitions = gltf?.parser?.json?.animations ?? [];
  if (!Array.isArray(scene.animations) || scene.animations !== gltf?.animations ||
      scene.animations.length !== definitions.length) {
    throw new Error('model-viewer 无法核对 GLB 动作顺序');
  }
  const entries = Object.freeze(scene.animations.map((clip, index) => {
    const sourceName = definitions[index].name || null;
    if (clip?.name !== (sourceName ?? `animation_${index}`)) {
      throw new Error(`model-viewer 动作顺序与 GLB 不一致：索引 ${index}`);
    }
    return Object.freeze({clip, index, name: clip.name, sourceName});
  }));
  animationTables.set(scene.model, entries);
  return entries;
}

function clipInfo(scene, descriptor) {
  const entries = animationTable(scene);
  // A complete source GLB has its own zero-based table, independent of its menu rows.
  const playbackIndex = descriptor.playbackIndex ?? descriptor.index;
  const name = descriptor.playbackName ?? descriptor.name;
  let entry;
  if (playbackIndex != null) {
    const index = playbackIndex;
    if (!Number.isInteger(index) || index < 0 || index >= entries.length) {
      throw new Error(`动作索引超出 GLB 范围：${index}`);
    }
    entry = entries[index];
    if (name != null && name !== entry.name && !(name === '' && entry.sourceName === null)) {
      throw new Error(`动作索引 ${index} 对应 ${entry.name}，请求名称为 ${name}`);
    }
  } else {
    if (typeof name !== 'string' || !name) throw new Error('动作缺少有效 name 或 index');
    const matches = entries.filter(item => item.name === name);
    if (!matches.length) throw new Error(`供体没有动作：${name}`);
    if (matches.length !== 1) throw new Error(`供体有多个同名动作：${name}。请选择片段索引`);
    [entry] = matches;
  }
  const {duration, tracks} = entry.clip;
  if (!(duration > 0) || !Number.isFinite(duration) || !tracks.length) {
    throw new Error(`动作没有可播放的轨道或时长：${entry.name}（${entry.index}）`);
  }
  // An independently indexed supplement can carry the same motion as an
  // embedded clip. Use the verified original name only for target clothing.
  const base = descriptor.kind === 'supplemental' && Number.isInteger(descriptor.equivalentMainIndex)
    && descriptor.equivalentMainIndex >= 0 && descriptor.equivalentMainIndex < entry.index
    ? entries[descriptor.equivalentMainIndex] : null;
  return {...entry, duration, wearableMatchName:base?.sourceName ?? entry.sourceName, sourceKey:descriptor.sourceKey ?? null,
    sourceIndex:descriptor.sourceIndex ?? entry.index};
}

// A shoulder bag belongs to the actor when its chain reaches a body bone.
// Equipment carried by a separate prop/weapon root uses the performance's tracks.
function wearableAnchor(bone) {
  if (!/(?:^|[_. -])(?:bag|strap)(?=$|[_. 0-9-])/i.test(bone.name)) return false;
  for (let ancestor = bone.parent; ancestor; ancestor = ancestor.parent) {
    if (/(?:^|[_. -])(?:weapon|prop)(?=$|[_. 0-9-])/i.test(ancestor.name)) return false;
    if (/^(?:pelvis|spine\d*|[lr](?:clavicle|upperarm|forearm|hand|thigh))$/.test(canonicalBoneName(ancestor.name))) return true;
  }
  return false;
}

const UPPER_GARMENT_JOINT = /^(?:bone[_. -])?(?:scarf|cape|coat|jacket(?:arm|wing)?)(?=$|[_. 0-9-])/i;
const CHEST_JOINT = /^(?:spine\d*|chest|upperchest)$/;
const SHOULDER_JOINT = /^(?:[lr](?:clavicle|upperarm)|(?:bip001)?b?[lr]upperarmtwist\d*)$/;

// The seam stays on the borrowed shoulder. Express the actor's authored drape
// relative to the live chest so a different arm swing cannot roll the whole hem.
function upperGarmentWalk(destination, source, driven, clip) {
  if (clip.name !== 'Cafe_Walk') return null;
  const snapshot = destination.snapshot;
  const eligible = new Map(snapshot.records
    .filter(r => r.node.isBone && snapshot.weighted.has(r.node) && UPPER_GARMENT_JOINT.test(r.name))
    .map(r => [r.node, r]));
  if (!eligible.size) return null;

  const byNode = new Map(snapshot.records.map(r => [r.node,r]));
  const rotations = new Map();
  const unsupported = new Set();
  for (const track of clip.tracks) {
    const match = /^(.+)\.(quaternion|scale)$/.exec(track.name);
    if (!match) continue;
    const matches = snapshot.byExact.get(normalizedName(match[1]));
    if (matches?.length !== 1) continue;
    const {node} = matches[0];
    if (match[2] === 'scale' || rotations.has(node)) unsupported.add(node);
    else rotations.set(node, track);
  }
  const rigid = record => {
    const {x,y,z} = record.localS;
    return !unsupported.has(record.node) && x > 0 && Math.abs(x-y) < EPSILON && Math.abs(x-z) < EPSILON;
  };
  const channel = record => ({
    node:record.node, rest:record.localQ, sampler:rotations.get(record.node)?.createInterpolant(),
  });
  const panels = [];
  for (const root of eligible.keys()) {
    if (eligible.has(root.parent)) continue;
    const shoulder = [];
    let anchor = byNode.get(root.parent);
    while (anchor && rigid(anchor) && SHOULDER_JOINT.test(anchor.canonical)) {
      shoulder.unshift(channel(anchor));
      anchor = byNode.get(anchor.node.parent);
    }
    if (!anchor || !CHEST_JOINT.test(anchor.canonical)) continue;

    const joints = [];
    let shared = false;
    root.traverse(node => {
      if (!node.isBone || !snapshot.weighted.has(node)) return;
      const record = eligible.get(node);
      // A shared/ambiguous branch or an attached prop retains its original owner.
      if (!record || !rigid(record) || snapshot.byExact.get(record.exact)?.length !== 1 ||
          driven.has(node) || source.snapshot.byExact.has(record.exact)) shared = true;
      else if (rotations.has(node) || node === root) joints.push(channel(record));
    });
    if (shared || !joints.some(j => j.sampler)) continue;
    // A forked shoulder panel wraps the arm on multiple sides. Full correction
    // can swing the back panel through the arm when the borrowed elbow rises.
    const forks = shoulder.length ? joints.map(j => j.node.children.filter(child => eligible.has(child)))
      .filter(children => children.length > 1) : [];
    // A zipper and an unanimated patch can look like two panels in the hierarchy.
    // Both sides need authored drape to establish that this fork wraps the arm.
    if (forks.some(children => children.some(child => !rotations.has(child)))) continue;
    const wrapsShoulder = forks.length > 0;
    panels.push({root, anchor:anchor.name, shoulder, joints, weight:wrapsShoulder ? 0.5 : 1});
  }
  if (!panels.length) return null;

  const q = panels[0].root.quaternion;
  const live = q.clone(), authored = q.clone(), sample = q.clone();
  const at = (channel,time) => channel.sampler
    ? sample.fromArray(channel.sampler.evaluate(time)).normalize() : channel.rest;
  return {
    panels,
    apply(time) {
      for (const panel of panels) {
        live.identity();
        authored.identity();
        for (const joint of panel.shoulder) {
          live.multiply(joint.node.quaternion);
          authored.multiply(at(joint,time));
        }
        const correction = live.invert().multiply(authored);
        for (const joint of panel.joints) {
          const desired = joint.node.quaternion.copy(at(joint,time));
          if (joint.node === panel.root) desired.premultiply(correction).normalize();
          if (panel.weight < 1) desired.slerp(joint.rest, 1-panel.weight);
        }
      }
    },
  };
}

const HAIR_SEGMENT = /^(?:bone)?hair(?:[fblrmtdus0-9]+|(?:front|back|side)[fblrm0-9]*)$/;
const TORSO_AUX = /^(?:bone)?breast[lr]\d*$/;

// A joint listed in a skin (or an ancestor of a weighted joint) can still be
// unused by the drawn triangles. Cache direct influences once per walking actor.
function walkingTraitRig(snapshot) {
  if (snapshot.walkingTraits) return snapshot.walkingTraits;
  const kinds = new Map();
  const head = snapshot.head?.node;
  const headAncestors = new Set();
  for (let node = head; node; node = node.parent) headAncestors.add(node);
  for (const {node, exact, parentCanonical, localS} of snapshot.records) {
    if (!node.isBone || !snapshot.weighted.has(node)) continue;
    if (localS.x <= 0 || Math.abs(localS.x-localS.y) > 1e-5 || Math.abs(localS.x-localS.z) > 1e-5) continue;
    if (HAIR_SEGMENT.test(exact) && (node.parent === head || kinds.get(node.parent) === 'hair')) {
      kinds.set(node, 'hair');
    } else if (TORSO_AUX.test(exact) && headAncestors.has(node.parent) && CHEST_JOINT.test(parentCanonical)) {
      kinds.set(node, 'torso');
    }
  }
  const direct = new Set();
  for (const {node:mesh} of snapshot.meshes) {
    if (!mesh.isSkinnedMesh || !mesh.skeleton.bones.some(bone => kinds.has(bone) && !direct.has(bone))) continue;
    const geometry = mesh.geometry, ids = geometry.attributes.skinIndex, weights = geometry.attributes.skinWeight;
    if (!ids || !weights) continue;
    const first = geometry.drawRange.start;
    const end = Math.min(geometry.index?.count ?? ids.count, first + geometry.drawRange.count);
    for (let i = first; i < end; i++) {
      const vertex = geometry.index ? geometry.index.getX(i) : i;
      for (let j = 0; j < Math.min(ids.itemSize,weights.itemSize); j++) {
        if (weights.getComponent(vertex,j) <= 0.05) continue;
        const bone = mesh.skeleton.bones[ids.getComponent(vertex,j)];
        if (kinds.has(bone)) direct.add(bone);
      }
    }
  }
  return snapshot.walkingTraits = {kinds, direct};
}

// A GLB may use a terminal Transform solely to mark the end of a hair strand.
// Inspect the chosen clip by original node index, including constant TRS keys.
const donorTipCache = new WeakMap();
function unkeyedDonorHairTips(source, info) {
  if (info.name !== 'Cafe_Walk') return new Map();
  const cached = donorTipCache.get(info.clip);
  if (cached) return cached;
  const tips = new Map();
  const gltf = source.scene.currentGLTF?.parser?.json;
  const nodes = gltf?.nodes ?? [];
  const channels = gltf?.animations?.[info.index]?.channels;
  if (!channels || channels.some(({target}) => !Number.isInteger(target?.node))) return tips;
  const keyed = new Set(channels.map(({target}) => target.node));
  const rotated = new Set(channels.filter(({target}) => target.path === 'rotation').map(({target}) => target.node));
  const joints = new Set((gltf.skins ?? []).flatMap(skin => (skin.joints ?? []).concat(skin.skeleton ?? [])));
  const parents = new Map(), nameCounts = new Map();
  for (const [index,node] of nodes.entries()) {
    for (const child of node.children ?? []) parents.set(child,index);
    const name = canonicalBoneName(node.name);
    nameCounts.set(name,(nameCounts.get(name) ?? 0) + 1);
  }
  for (const [index,node] of nodes.entries()) {
    const exact = normalizedName(node.name), parent = parents.get(index);
    if (!HAIR_SEGMENT.test(exact) || keyed.has(index) || joints.has(index) || node.children?.length ||
        node.mesh != null || node.skin != null || node.camera != null || node.extensions || node.extras ||
        nameCounts.get(canonicalBoneName(node.name)) !== 1 || !joints.has(parent) || !rotated.has(parent)) continue;
    const parentName = nodes[parent].name;
    if (HAIR_SEGMENT.test(normalizedName(parentName)) && nameCounts.get(canonicalBoneName(parentName)) === 1) {
      tips.set(exact,normalizedName(parentName));
    }
  }
  donorTipCache.set(info.clip,tips);
  return tips;
}

// Express a terminal strand's authored orientation in the actor's head frame,
// then take out the parent rotation actually supplied by the borrowed walk.
function sharedTipFrame(node, track, snapshot, kinds, keyed) {
  const rest = snapshot.byExact.get(normalizedName(node.name))[0].localQ;
  const sample = track.createInterpolant();
  const scratch = rest.clone();
  const first = rest.clone().fromArray(sample.evaluate(0)).normalize();
  let travel = 0, radius = 0;
  for (const t of track.times) {
    scratch.fromArray(sample.evaluate(t)).normalize();
    travel = Math.max(travel,first.angleTo(scratch));
    radius = Math.max(radius,rest.angleTo(scratch));
  }
  if (!Number.isFinite(radius) || !(travel > Math.PI/360)) return null;
  const chain = [];
  for (let n=node.parent; n !== snapshot.head?.node; n=n.parent) {
    if (!n || kinds.get(n) !== 'hair') return null;
    const records = snapshot.byExact.get(normalizedName(n.name));
    const props = keyed.get(n);
    if (records?.length !== 1 || (props?.size && (props.size !== 1 || !props.has('quaternion')))) return null;
    chain.unshift({node:n, rest:records[0].localQ, sampler:props?.get('quaternion')?.createInterpolant()});
  }
  const live = rest.clone(), own = rest.clone();
  return time => {
    live.identity();
    own.identity();
    for (const ancestor of chain) {
      live.multiply(ancestor.node.quaternion);
      own.multiply(ancestor.sampler ? scratch.fromArray(ancestor.sampler.evaluate(time)).normalize() : ancestor.rest);
    }
    scratch.fromArray(sample.evaluate(time)).normalize();
    // Preserve the actor's native angular envelope around its bind pose.
    const maxAngle = Math.max(radius,rest.angleTo(scratch));
    own.multiply(scratch);
    node.quaternion.copy(live.invert().multiply(own)).normalize();
    const angle = rest.angleTo(node.quaternion);
    if (angle > maxAngle) node.quaternion.slerp(rest,1-maxAngle/angle);
  };
}

function actorWalkTracks(destination, source, driven, clip, donorTips = new Map(), matchedParents = new Map()) {
  if (clip.name !== 'Cafe_Walk') return [];
  const snapshot = destination.snapshot;
  const {kinds, direct} = walkingTraitRig(snapshot);
  if (!direct.size) return [];
  const keyed = new Map(), blocked = new Set(), sharedTips = new Set(), ambiguousTracks = new Set();
  for (const [node] of kinds) {
    const exact = normalizedName(node.name);
    if (driven.has(node) || snapshot.walkTraitNames.get(exact) !== 1 ||
        source.snapshot.byCanonical.has(canonicalBoneName(node.name)) || snapshot.byExact.get(exact)?.length !== 1) {
      blocked.add(node);
    } else if (source.snapshot.walkTraitNames.has(exact)) {
      // Only this weighted leaf may borrow its own rotation. Its ancestors still
      // treat it as a shared node when checking whether they own their subtree.
      const parentName = donorTips.get(exact);
      if (parentName && source.snapshot.walkTraitNames.get(exact) === 1 && kinds.get(node) === 'hair' &&
          !node.children.length && normalizedName(node.parent.name) === parentName &&
          matchedParents.get(node.parent) === parentName) sharedTips.add(node);
      else blocked.add(node);
    }
  }
  for (const track of clip.tracks) {
    const match = /^(.+)\.(quaternion|position|scale)$/.exec(track.name);
    if (!match) continue;
    const node = snapshot.byExact.get(normalizedName(match[1]))?.[0]?.node;
    if (!kinds.has(node)) continue;
    if (!keyed.has(node)) keyed.set(node,new Map());
    const properties = keyed.get(node);
    if (properties.has(match[2])) ambiguousTracks.add(node);
    if (match[2] === 'scale' || (kinds.get(node) === 'hair' && match[2] === 'position') ||
        properties.has(match[2])) blocked.add(node);
    properties.set(match[2],track);
  }
  // An actor-only parent must not rotate a donor-owned child or attached prop
  // after the donor's pose has already been evaluated.
  function ownsSubtree(node, kind) {
    if (node.isMesh || blocked.has(node) || /prop|weapon|headband|hairpin|accessory|halo/i.test(node.name)) return false;
    if (node.isBone && snapshot.weighted.has(node) && kinds.get(node) !== kind) return false;
    return node.children.every(child => !sharedTips.has(child) && ownsSubtree(child,kind));
  }
  const tracks = [];
  for (const [node,properties] of keyed) {
    const kind = kinds.get(node);
    if (!direct.has(node) || !ownsSubtree(node,kind)) continue;
    if (sharedTips.has(node)) {
      let ambiguous = false;
      for (let n=node; n && n !== snapshot.head.node; n=n.parent) if (ambiguousTracks.has(n)) ambiguous = true;
      const rotation = properties.get('quaternion');
      const apply = !ambiguous && rotation && sharedTipFrame(node,rotation,snapshot,kinds,keyed);
      if (apply) tracks.push({kind,bone:node,apply});
      continue;
    }
    for (const [property,track] of properties) {
      if (property === 'quaternion' || (kind === 'torso' && property === 'position')) {
        tracks.push({kind, bone:node, property, sampler:track.createInterpolant()});
      }
    }
  }
  return tracks;
}

function wearableTracks(destination, source, pairs, info) {
  // The destination uses its own wearable motion. A GLB index only identifies
  // a clip within that one file, so require a unique authored name on both sides.
  const name = info.wearableMatchName;
  if (!name || animationTable(source.scene).filter(entry => entry.sourceName === name).length !== 1) {
    return null;
  }
  const matches = animationTable(destination.scene).filter(entry => entry.sourceName === name);
  if (matches.length !== 1) return null;
  const {clip} = matches[0];
  if (!clip?.duration) return null;
  const driven = new Set(pairs.map(pair => pair.target.node));
  const tracks = [];
  for (const track of clip.tracks) {
    const match = /^(.+)\.(position|quaternion|scale)$/.exec(track.name);
    if (!match) continue;
    const records = destination.snapshot.byExact.get(normalizedName(match[1]));
    if (records?.length !== 1) continue;
    const bone = records[0].node;
    if (driven.has(bone)) continue;
    const kind = wearableAnchor(bone) ? 'wearable' :
      destination.snapshot.weighted.has(bone) && isWaistSkirtBone(bone) ? 'skirt' : null;
    if (kind) tracks.push({kind, bone, property:match[2], sampler:track.createInterpolant()});
  }
  const upper = upperGarmentWalk(destination, source, driven, clip);
  if (clip.name === 'Cafe_Walk') {
    const tips = unkeyedDonorHairTips(source,info);
    const matchedParents = new Map(pairs.map(pair => [pair.target.node,pair.source.exact]));
    tracks.push(...actorWalkTracks(destination, source, driven, clip, tips, matchedParents));
  }
  if (!tracks.length && !upper) return null;
  const names = kind => [...new Set(tracks.filter(t => t.kind === kind).map(t => t.bone.name))];
  return {name:clip.name, duration:clip.duration, tracks:tracks.filter(t=>!t.apply), tipFrames:tracks.filter(t=>t.apply),
    upper, wearableBones:names('wearable'), skirtBones:names('skirt'),
    hairBones:names('hair'), torsoBones:names('torso')};
}

function sampleClip(scene, action, time) {
  action.time = time;
  scene.mixer.update(0);
  updateScene(scene);
}

function playClip(scene, info, time, meta) {
  // ModelScene.playAnimation resolves through the lossy name map first, even
  // when given a numeric string. Pass the selected object directly to Three.
  const playback = fieldPlayback(info.clip,meta);
  const action = scene.mixer.clipAction(playback, scene);
  if (!action || action.getClip() !== playback) {
    throw new Error(`model-viewer 无法绑定动作：${info.name}（${info.index}）`);
  }
  scene.currentAnimationAction = action.reset().play();
  sampleClip(scene, action, time);
  return action;
}

function clockTime(value) {
  const time = Number(value);
  return Number.isFinite(time) ? time : 0;
}

function wrapTime(time, duration) {
  if (!duration) return 0;
  const offset = time % duration || 0;
  return offset < 0 ? offset + duration : offset;
}

// A seated bind pose and a standing bind pose express the same performance
// with different rotation deltas. Use the donor's stage-space leg rotations
// only for homologous chains on a borrowed, deployed seat.
function createSeatedLegTransfer(session) {
  const {source,destination,pairs}=session;
  const pelvis=pairs.find(p=>p.target.canonical==='pelvis');
  if (!pelvis || Math.abs(pelvis.source.q.dot(pelvis.target.q))<.99) return null;
  const legs=new Set(), ankles=[];
  for (const side of ['l','r']) {
    const [thigh,calf,foot]=['thigh','calf','foot'].map(part=>pairs.find(p=>p.target.canonical===side+part));
    if (!thigh || !calf || !foot || foot.source.poseEndpoint || foot.target.poseEndpoint) return null;
    for (const [parent,child] of [[thigh,calf],[calf,foot]]) {
      if (parent.source.exact!==parent.target.exact || child.source.exact!==child.target.exact ||
          child.source.node.parent!==parent.source.node || child.target.node.parent!==parent.target.node) return null;
      const srcAxis=child.source.localP.clone().normalize(), dstAxis=child.target.localP.clone().normalize();
      if (srcAxis.dot(dstAxis)<.99) return null;
    }
    const src=calf.source.p.clone().sub(thigh.source.p).normalize();
    const dst=calf.target.p.clone().sub(thigh.target.p).normalize();
    // A horizontal donor thigh, a downward receiver thigh, and a substantial
    // difference between the two. Similar reference stances keep normal retargeting.
    if (!needsSeatedLegBasis(src,dst)) return null;
    legs.add(thigh); legs.add(calf); legs.add(foot);
    ankles.push(createLimbConstraint(thigh.target.node,calf.target.node,foot.target.node,out=>{
      source.scene.target.worldToLocal(foot.source.node.getWorldPosition(out));
      return destination.scene.target.localToWorld(out);
    }));
  }
  return {legs,ankles};
}

// This single-renderer robot and Shiroko's authored cafe walk have verified
// shoe surfaces. The ankle heights alone miss their changing floor clearance.
function shieldWalkGrounding(session) {
  const {target, donor, info, source, destination} = session;
  if (session.mode !== 'retarget' || session.rootPosition !== 'anatomical' ||
      info?.index !== 2 || info.name !== 'Cafe_Walk' ||
      !['Aj5e1umXFG0vrkh1', 'r11:Aj5e1umXFG0vrkh1'].includes(donor.id) ||
      !['local-35154156ab60c0a2d5d8bac5',
        'local:27fa301e9a7d585f873fa8c8634dbe9d0107730c268e05d20b41197ca8b1f8ce'].includes(target.id?.replace(/^r11:/, ''))) return null;

  const pelvis = session.pairs.find(pair => pair.target.canonical === 'pelvis')?.target.node;
  if (!pelvis?.parent) return null;
  const from = shoeSurface(source.scene, 'Shiroko_Original_Body', 2929);
  // The prop controller has already separated the 1,742 shield/gun faces.
  const to = shoeSurface(destination.scene, 'Droid_Yoheki_Shield', 7004);
  if (!from || !to) return null;

  const frame = destination.scene.target;
  const position = pelvis.position.clone();
  return {
    offset: null,
    apply() {
      const delta = from() - to();
      this.offset = Number.isFinite(delta) ? delta : null;
      if (this.offset === null) return;
      frame.worldToLocal(pelvis.getWorldPosition(position));
      position.y += delta;
      pelvis.position.copy(pelvis.parent.worldToLocal(frame.localToWorld(position)));
      pelvis.updateWorldMatrix(false, true);
    },
  };
}

function shoeSurface(scene, material, triangles) {
  const matches = [];
  scene.model.traverse(mesh => {
    if (mesh.isSkinnedMesh && mesh.material?.name === material &&
        mesh.geometry.index?.count === 3 * triangles) matches.push(mesh);
  });
  if (matches.length !== 1) return null;
  const [mesh] = matches;
  const {index, attributes:{position, skinIndex, skinWeight}} = mesh.geometry;
  if (!skinIndex || !skinWeight) return null;
  const sides = mesh.skeleton.bones.map(bone =>
    /^bip001([lr])(?:foot|toe\d*)$/.exec(normalizedName(bone.name))?.[1]);
  const used = new Set(index.array);
  const vertices = [];
  const covered = new Set();
  for (const vertex of used) {
    if (vertex >= position.count) return null;
    for (let slot = 0; slot < skinIndex.itemSize; slot++) {
      const side = sides[skinIndex.getComponent(vertex, slot)];
      if (!side || skinWeight.getComponent(vertex, slot) < .5) continue;
      covered.add(side);
      vertices.push(vertex);
      break;
    }
  }
  if (covered.size !== 2) return null;

  const matrix = mesh.matrixWorld.clone();
  const point = mesh.position.clone();
  return () => {
    matrix.copy(scene.target.matrixWorld).invert().multiply(mesh.matrixWorld);
    let lowest = Infinity;
    for (const vertex of vertices) {
      mesh.getVertexPosition(vertex, point).applyMatrix4(matrix);
      lowest = Math.min(lowest, point.y);
    }
    return lowest;
  };
}

// A wide-hipped short rig may move a shoe inwards by nearly half its
// hip span. Copying that angle to a much longer leg can cross both knees.
// For experimental walking only, transfer lateral travel in hip widths,
// keeping the longitudinal swing, segment lengths and axial twist.
function prepareWalkAxes({pairs,articulated,clip}) {
  if (!articulated || !/^(?:Cafe_Walk|Field_NPC_.+_Walk_Ing)$/i.test(clip)) return null;
  const pair = name => pairs.find(p=>p.target.canonical===name);
  const pelvis=pair('pelvis'), left=pair('lthigh'), right=pair('rthigh');
  if (!left || !right || !pelvis) return null;
  const span = rig=>left[rig].p.clone().sub(right[rig].p);
  const src=span('source'), dst=span('target');
  const ratio=dst.length()/src.length();
  if (!(ratio>0 && Number.isFinite(ratio)) || src.normalize().dot(dst.normalize())<.98) return null;
  const segments=new Map();
  for (const side of ['l','r']) {
    const chain=['thigh','calf','foot'].map(k=>pair(side+k));
    if (chain.some(x=>!x)) return null;
    for (let i=0;i<2;i++) {
      const parent=chain[i], child=chain[i+1];
      const bone = rig=>child[rig].p.clone().sub(parent[rig].p);
      const from=bone('source'), to=bone('target');
      const gain=ratio*from.length()/to.length();
      if (!(gain>0 && gain<.8) || from.normalize().dot(to.normalize())<.92) return null;
      segments.set(parent,{gain,local:to.applyQuaternion(parent.target.q.clone().invert())});
    }
  }
  const axis=dst.clone(), direction=dst.clone(), swing=dst.clone(), twist=pelvis.target.q.clone();
  // Use the actor's local left/right axis. Pelvis yaw during a stride
  // would otherwise swing a long leg across the centre of the path.
  return (pair,rotation)=>{
    const segment=segments.get(pair);
    if (!segment) return;
    direction.copy(segment.local).applyQuaternion(rotation).normalize();
    const lateral=direction.dot(axis);
    swing.copy(direction).addScaledVector(axis,-lateral);
    if (swing.lengthSq()<1e-8) return;
    // Long legs also magnify the inward step of a narrow walk. Reserve
    // part of the hip span so the shoes can pass, even as the pelvis turns.
    const corrected=lateral*segment.gain*segment.gain;
    swing.setLength(Math.sqrt(1-corrected*corrected)).addScaledVector(axis,corrected);
    rotation.premultiply(twist.setFromUnitVectors(direction,swing)).normalize();
  };
}

function applyRetarget(session) {
  const source = session.source;
  const destination = session.destination;
  session.walkSkirt?.restore();
  restoreRest(destination.snapshot, false);
  source.scene.updateMatrixWorld?.(true);
  destination.scene.updateMatrixWorld?.(true);
  if(session.contact) session.props.refreshDonorVisibility();
  const contact=session.contact?.sample();
  session.seatWeight=contact?.weight ?? 0;
  session.seatContactReason=contact?.reason ?? "no-carried-seat";
  session.seatedLegs=session.seatWeight>0 ? session.seatBasis : null;

  const sourceFrameInverse = source.scene.target
    .getWorldQuaternion(source.scene.model.quaternion.clone()).invert();
  const targetFrame = destination.scene.target
    .getWorldQuaternion(destination.scene.model.quaternion.clone());
  const pelvisPair = session.experimental ? null : session.pairs.find(pair => pair.target.canonical === 'pelvis');

  for (const pair of session.pairs) {
    const {source: from, target: to} = pair;
    const parent = to.node.parent;
    if (!parent) continue;
    if (pair.jointSlot !== undefined) {
      applyBoneBorrow(pair,session.jointOrderBorrowMode,session.jointOrderBorrowStrength);
      continue;
    }
    parent.updateWorldMatrix?.(true, false);
    const desired = worldRotation(from.node,pair.scratchQ).premultiply(sourceFrameInverse);
    if (!session.seatedLegs?.legs.has(pair)) desired.multiply(pair.adjustment);
    else if(session.seatWeight<1) {
      pair.parentQ.copy(desired).multiply(pair.adjustment);
      desired.slerp(pair.parentQ,1-session.seatWeight);
    }
    session.walkAxes?.(pair,desired);
    desired.premultiply(targetFrame);
    const parentWorld = worldRotation(parent,pair.parentQ).invert();
    parentWorld.multiply(desired).normalize();
    if (session.experimental && ![parentWorld.x,parentWorld.y,parentWorld.z,parentWorld.w].every(Number.isFinite)) continue;
    to.node.quaternion.copy(parentWorld);
    if (pair.positionBasis) {
      to.node.position.copy(pair.scratchP.copy(from.node.position).sub(from.localP)
        .applyMatrix3(pair.positionBasis).add(to.localP));
      for (const axis of ['x','y','z']) {
        const rest=from.localS[axis];
        to.node.scale[axis]=to.localS[axis]*(Math.abs(rest)>EPSILON ? from.node.scale[axis]/rest : 1);
      }
    }
    if (pair === pelvisPair) {
      const position = source.scene.target.worldToLocal(from.node.getWorldPosition(pair.scratchP));
      if (session.rootPosition === 'anatomical' && (!session.seatedLegs || session.seatWeight<1)) {
        const seated=session.seatedLegs ? session.seatWeight : 0;
        const offset = session.hipOffset;
        if (offset !== null) position.y += offset*(1-seated);
        else {
          const reference=from.node.position.clone().copy(position);
          position.sub(from.p).multiplyScalar(session.heightRatio).add(to.p).lerp(reference,seated);
        }
      }
      destination.scene.target.localToWorld(position);
      to.node.position.copy(parent.worldToLocal(position));
    }
    to.node.updateWorldMatrix?.(false, false);
  }
  if (session.seatedLegs) for (const ankle of session.seatedLegs.ankles) ankle.solve(session.seatWeight);

  if (session.wearable) {
    const phase = session.duration ? session.time / session.duration : 0;
    session.wearable.upper?.apply(phase * session.wearable.duration);
    for (const {bone, property, sampler} of session.wearable.tracks) {
      bone[property].fromArray(sampler.evaluate(phase * session.wearable.duration));
      if (property === 'quaternion') bone.quaternion.normalize();
    }
    for (const tip of session.wearable.tipFrames) tip.apply(phase * session.wearable.duration);
  }
  updateScene(destination.scene);
  session.walkGrounding?.apply();
  session.attachments?.apply(session.auxiliaryTime);
  updateScene(destination.scene);
  if (session.walkSkirt) {
    session.walkSkirt.apply(session.time);
    updateScene(destination.scene);
  }
  if(session.seatWeight>0 && session.seatSkirt && session.seatSkirtEnabled){
    session.seatSkirt.apply(session.seatWeight);
    updateScene(destination.scene);
  }
}

function advanceLandmarks(session) {
  const landmarks = {};
  const names = ['pelvis', 'head', 'lhand', 'rhand', 'lfoot', 'rfoot'];
  for (const canonical of names) {
    const pair = session.pairs.find(item => item.target.canonical === canonical &&
      (canonical !== 'head' || item.target === session.destination.snapshot.head));
    if (!pair) continue;
    const point = session.destination.scene.target
      .worldToLocal(pair.target.node.getWorldPosition(pair.scratchP));
    landmarks[canonical] = vectorArray(point);
  }
  return landmarks;
}

function applyVisiblePose(session) {
  // The current draw masks decide whether the donor's vehicle and either
  // actor's hands exist at this time, including the first frame after a seek.
  session.props.apply(session.time);
  session.gripContact?.apply();
  session.face?.apply();
  // An unrelated donor can have the same slot number. Only own clips carry these events.
  session.layers?.(session.mode==='native' ? session.clip : null);
  session.face58?.sample(session.mode === 'native' ? session.info.index : -1, session.time);
}

export class MotionPlayer {
  constructor(visibleModelViewer, options = {}) {
    if (!visibleModelViewer) throw new Error('MotionPlayer 需要一个可见 model-viewer');
    this.viewer = visibleModelViewer;
    this.timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    this.session = null;
    this.donorViewer = null;
    this.generation = 0;
    this.raf = 0;
    this.lastError = null;
    this.useDonorHalo = false;
    this.motionBagsHidden = false;
    this.toonEnabled = false;
    this.toonStyle = 'legacy';
    this.lightDirection = undefined;
    // Extension players own their cloth pass (including the archived A/B
    // players). They may explicitly request the built-in pass as a base.
    this.carriedSkirtAvailable=options.carriedSeatSkirt ?? (new.target===MotionPlayer);
    this.carriedSkirtEnabled=true;
    this._targetUrl = '';
    this._donorDescriptor = null;
    this._loading = null;
    this._onFrame = now => this._frame(now);
  }

  async _loadTarget(target, signal, onProgress) {
    rememberSkinnedViewer(this.viewer);
    const url = descriptorUrl(target);
    const expectedUrl = resolvedUrl(url);
    if (this.viewer.loaded) {
      const scene = sceneOf(this.viewer);
      if (!url || resolvedUrl(scene.url) === expectedUrl) {
        // A superseded request can update the src property before model-viewer
        // acts on it. Returning to the loaded GLB will not fire a load event.
        if (scene.url && currentViewerUrl(this.viewer) !== resolvedUrl(scene.url)) {
          this.viewer.src = scene.url;
        }
        this._targetUrl = resolvedUrl(scene.url);
        return scene;
      }
    }
    if (!url) throw new Error('目标角色缺少 url，且可见 viewer 尚未加载');
    this.viewer.orientation = target.viewerOrientation || target.orientation || '0deg 0deg 0deg';
    if (failedViewerSource.get(this.viewer) === expectedUrl && currentViewerUrl(this.viewer) === expectedUrl) {
      this.viewer.src = null;
      await this.viewer.updateComplete;
      signal.throwIfAborted();
    }
    failedViewerSource.delete(this.viewer);
    const ready = waitForViewer(this.viewer, this.timeoutMs, expectedUrl, signal, onProgress);
    this.viewer.src = url;
    const scene = await ready;
    signal.throwIfAborted();
    this._targetUrl = expectedUrl;
    return scene;
  }

  async _loadDonor(donor, signal, onProgress) {
    const url = descriptorUrl(donor);
    if (!url) throw new Error('供体角色缺少 url');
    if (this.donorViewer && sameDescriptor(this._donorDescriptor, donor)) {
      try {
        const scene = sceneOf(this.donorViewer);
        return {viewer: this.donorViewer, scene, reused: true};
      } catch {
        this._releaseDonor();
      }
    }
    if (globalThis.customElements?.whenDefined) {
      await globalThis.customElements.whenDefined('model-viewer');
    }
    signal.throwIfAborted();
    const viewer = document.createElement('model-viewer');
    rememberSkinnedViewer(viewer);
    viewer.setAttribute('aria-hidden', 'true');
    viewer.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    viewer.loading = 'eager';
    viewer.orientation = donor.viewerOrientation || donor.orientation || '0deg 0deg 0deg';
    document.body.append(viewer);
    try {
      const ready = waitForViewer(viewer, this.timeoutMs, resolvedUrl(url), signal, onProgress);
      viewer.src = url;
      const scene = await ready;
      signal.throwIfAborted();
      return {viewer, scene};
    } catch (error) {
      this._releaseDonor(viewer);
      throw error;
    }
  }

  _releaseDonor(viewer = this.donorViewer) {
    if (!viewer) return;
    try { viewer.pause?.(); } catch {}
    releaseSkinnedViewer(viewer);
    try { viewer.src = ''; } catch {}
    viewer.remove();
    if (viewer === this.donorViewer) {
      this.donorViewer = null;
      this._donorDescriptor = null;
    }
  }

  // Fit the complete machine, including children that a human-oriented classifier
  // would otherwise treat as removable props. Sample only at clip selection/reset.
  setGround43(enabled) {
    this.useGround43=enabled;
    const s=this.session;
    if(s?.target?.jp42?.group!=='G10')return;
    groundPreview(s.destination.scene.model,enabled);
    this._render();
  }

  trialFrame() {
    const session=this.session;
    if(!session?.target?.jp42 || session.mode!=='native')return this.framingAtPose();
    const {scene}=session.destination;
    const {time,auxiliaryTime,loops,playing}=session;
    let box=null;
    try{
      session.playing=false;
      for(const t of [0,.22,.5,.78,.98]){
        this._pose(t*session.duration);
        updateScene(scene);
        const meshes=[];
        scene.model.traverseVisible(obj=>{if(obj.isMesh)meshes.push(obj);});
        const bounds=characterBounds(scene,meshes);
        if(!bounds)continue;
        if(!box)box=bounds;
        else {box.min.min(bounds.min);box.max.max(bounds.max);}
      }
    } finally {
      this._pose(time,auxiliaryTime);
      session.loops=loops;
      session.playing=playing;
      updateScene(scene);
    }
    if(box && session.target.jp42.group==='G10' && this.useGround43!==false && box.max.y>0)box.min.y=Math.max(0,box.min.y);
    return box?{actor:box,whole:box,large:false,surfaces:[],offsetActor:false}:this.framingAtPose();
  }

  framingAtPose() {
    const session = this.session;
    if (!session) return null;
    const {scene}=session.destination;
    updateScene(scene);
    const actorMeshes=session.props.framingMeshes();
    if(session.props.calibratedHalo)
      actorMeshes.push(...session.props.stagePropMeshes().filter(m=>m.name.startsWith('borrowed-halo-')));
    const actor=characterBounds(scene,actorMeshes);
    const surfaces=[];
    const props=characterBounds(scene,session.props.stagePropMeshes(),surfaces);
    // During a scripted exit the previous character framing can be retained,
    // but a hidden actor must not enlarge the visible stage.
    const visibleActor=session.props.actorHidden ? null : actor;
    const whole=visibleActor && props ? {min:visibleActor.min.clone().min(props.min),max:visibleActor.max.clone().max(props.max)} : visibleActor || props;
    if (!whole && !actor) return null;
    const large=Boolean(visibleActor && props && props.min.distanceTo(props.max)>1.45*visibleActor.min.distanceTo(visibleActor.max));
    // A seat or stage mark can place a performer well outside their usual
    // standing space. Leave room for their legs and lean during this take.
    const hips=findRecord(session.destination.snapshot,['pelvis']);
    const offsetActor=Boolean(hips && session.action && !session.props.actorHidden &&
      scene.target.worldToLocal(hips.node.getWorldPosition(hips.p.clone())).distanceTo(hips.p) > 0.5*session.targetHeight.value);
    return {actor,whole:whole || actor,large,surfaces,offsetActor};
  }

  actorFitsView(bounds) {
    if (!bounds || this.session?.props.actorHidden) return true;
    const scene = this.session.destination.scene;
    const camera = scene.getCamera();
    const point = bounds.min.clone();
    camera.updateMatrixWorld(true);
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
          point.set(x,y,z).applyMatrix4(scene.target.matrixWorld).project(camera);
          if (point.z < -1 || point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) return false;
        }
      }
    }
    return true;
  }

  frameCharacter({resetDirection = false,view='actor',geometry=this.framingAtPose()} = {}) {
    const viewer = this.viewer;
    if (!geometry || !viewer.clientWidth || !viewer.clientHeight) return false;
    const bounds=view==='wide' ? geometry.whole : geometry.actor || geometry.whole;
    if (!bounds) return false;
    let {theta,phi}=viewer.getCameraOrbit();
    if (resetDirection) {
      if (view==='wide') {theta=30*Math.PI/180;phi=62*Math.PI/180;}
      else if (geometry.large || geometry.offsetActor) ({theta,phi}=actorView(this.session.destination,geometry.surfaces));
      else {theta=0;phi=83*Math.PI/180;}
    }
    const {center,radius} = fitCharacterOrbit(
      bounds.min,bounds.max,theta,phi,viewer.clientWidth/viewer.clientHeight,
      view==='actor' && geometry.offsetActor && !geometry.large ? 1.35 : 1.16,
    );
    viewer.cameraTarget = center.toArray().map(value=>value+'m').join(' ');
    viewer.minCameraOrbit = `auto auto ${radius * 0.2}m`;
    viewer.maxCameraOrbit = `auto auto ${radius * 4}m`;
    viewer.cameraOrbit = `${theta}rad ${phi}rad ${radius}m`;
    viewer.fieldOfView = '30deg';
    viewer.jumpCameraToGoal();
    return true;
  }

  async set(target, donor, clip, {handoff65 = null, playing = true, time = 0, onStage, onModelProgress, extremeBorrow = false, jointOrderBorrow = false, jointOrderBorrowMode = 'mimic', jointOrderBorrowStrength = 1, rootPosition = clip?.rootPosition ??
    (['cafe','jointVictory'].includes(clip?.kind) ? 'source' : 'anatomical')} = {}) {
    if (!target) throw new Error('set() 缺少 target');
    const specialPair = Boolean(clip && donor && !sameDescriptor(donor,target) &&
      [target,donor].some(actor => actor?.motionPolicy === 'native-only'));
    if (specialPair && !extremeBorrow) throw new Error('此造型建议用本人动作。可在设置中开启「极限兼容」试播，表情和持物可能不匹配。');
    if (!['anatomical','source'].includes(rootPosition)) throw new Error('根定位需要 anatomical 或 source');
    const token = ++this.generation;
    this._loading?.abort(new Error('已被更新的换人请求取代'));
    const loading = this._loading = new AbortController();
    this.pause();
    const wantsHiddenDonor = Boolean(clip && donor && !sameDescriptor(donor, target));
    const reuseHiddenDonor = Boolean(
      wantsHiddenDonor && this.donorViewer && this.session?.mode === 'retarget' &&
      sameDescriptor(this.session.donor, donor),
    );
    this.clearMotionEvents();
    this.session?.effects?.dispose();
    this.session?.toon?.dispose(this.toonEnabled && sameDescriptor(this.session.target, target));
    this.session?.face?.dispose();
    this.session?.props?.dispose();
    this.session?.carry104?.dispose();
    this.session?.attachments?.dispose();
    this.session?.localSkin?.restore();
    this.session?.face58?.restore();
    this.session?.walkSkirt?.restore();
    if (this.session?.destination?.scene) {
      this.session.destination.scene.stopAnimation();
      restoreRest(this.session.destination.snapshot);
      this.session.destination.scene.queueRender?.();
    }
    if (this.session?.mode === 'retarget' && this.session.source?.scene) {
      this.session.source.scene.stopAnimation();
      restoreRest(this.session.source.snapshot);
      this.session.source.scene.queueRender?.();
    }
    // A new request owns the donor lifecycle. Release the previous hidden
    // viewer immediately so a failed or superseded request cannot accumulate
    // detached GLB scenes in the document.
    if (!reuseHiddenDonor) this._releaseDonor();
    this.session = null;
    this.lastError = null;
    let pendingDonor = null, candidateSession = null, destination = null, source = null;
    try {
      const destinationScene = await this._loadTarget(target, loading.signal, onModelProgress);
      loading.signal.throwIfAborted();
      if (!wantsHiddenDonor) onStage?.('preparing');
      this.viewer.pause();
      destinationScene.stopAnimation();
      destination = {scene: destinationScene, snapshot: snapshotScene(destinationScene)};
      restoreRest(destination.snapshot);
      source = destination;
      let mode = 'static';
      let info = null, action = null;
      const initialTime = Math.max(0, clockTime(time));
      const sameModel = !donor || sameDescriptor(donor, target);
      if (clip) {
        if (sameModel) {
          info = clipInfo(destinationScene, clip);
          action = playClip(destinationScene, info, wrapTime(initialTime, info.duration),target.jp42);
          mode = 'native';
        } else {
          onStage?.('donor');
          const staged=handoff65?.native
          if(staged && !staged.reused && sameDescriptor(handoff65.descriptor, donor) &&
             staged.viewer.isConnected && !handoff65.control.signal.aborted){
            pendingDonor=staged;handoff65.native=null
          }else pendingDonor = await this._loadDonor(donor, loading.signal, onModelProgress);
          loading.signal.throwIfAborted();
          onStage?.('binding');
          const sourceScene = pendingDonor.scene;
          pendingDonor.viewer.pause();
          sourceScene.stopAnimation();
          source = {scene: sourceScene, snapshot: snapshotScene(sourceScene)};
          restoreRest(source.snapshot);
          info = clipInfo(sourceScene, clip);
          action = playClip(sourceScene, info, wrapTime(initialTime, info.duration),donor.jp42);
          mode = 'retarget';
        }
      }
      let mapping = mode === 'retarget' ? cachedMakePairs(source.snapshot, destination.snapshot) : {
        pairs: [], missing: [], ambiguous: [],
      };
      let experimental = mode === 'retarget' && specialPair;
      if (mode === 'retarget' && !experimental) {
        if (mapping.pairs.some(pair => pair.source.poseEndpoint)) {
          const tracks = new Set(info.clip.tracks.map(track => track.name));
          const usable = pair => !pair.source.poseEndpoint || tracks.has(pair.source.node.name + '.quaternion');
          const unkeyed = mapping.pairs.filter(pair => !usable(pair));
          if (unkeyed.length) mapping = {...mapping, pairs:mapping.pairs.filter(usable),
            missing:mapping.missing.concat(unkeyed.map(({source}) => ({
              source:source.name, canonical:source.canonical, reason:'unkeyed-pose-endpoint',
            })))};
        }
        const hasPelvis = mapping.pairs.some(pair => pair.target.canonical === 'pelvis');
        const rigPairCount = mapping.pairs.filter(pair => !pair.source.poseEndpoint && !pair.target.poseEndpoint).length;
        if (!hasPelvis || rigPairCount < 3) {
          if (!extremeBorrow)
            throw Object.assign(new Error(`骨架可用匹配不足：${rigPairCount} 个，缺少骨盆或主体骨。可在设置开启「极限兼容」试播。`), {code:'RIG_INCOMPATIBLE'});
          experimental = true;
        }
      }
      if (experimental) mapping = experimentalPairs(mapping,source.snapshot,destination.snapshot,info.clip);
      const mapped = mapping.pairs.length;
      const ordinal=experimental && mapped===0 && extremeBorrow && jointOrderBorrow
        ? matchJointOrder(source.snapshot,destination.snapshot,info) : null;
      jointOrderBorrowMode=normalizeBoneBorrowMode(jointOrderBorrowMode);
      jointOrderBorrowStrength=normalizeBoneBorrowStrength(jointOrderBorrowStrength);
      if (ordinal) mapping={...mapping,pairs:ordinal.jointOptions[jointOrderBorrowMode]};
      const standard = mode === 'retarget' && !experimental;
      const sourceHeight = measureHeight(source.snapshot);
      const targetHeight = measureHeight(destination.snapshot);
      if (experimental && !mapping.pairs.length && !ordinal?.jointOptions['raw-trs'].length) {
        source.scene.stopAnimation();
        this._releaseDonor(pendingDonor.viewer);
        pendingDonor = null;
        source = destination;
        action = null;
      }
      const session = candidateSession = {
        target, donor: donor || target, info, action, clip: info?.name || null, duration: info?.duration || 0,
        mode, experimental, mapped, ordinal, jointOrderBorrowMode, jointOrderBorrowStrength, playing: false, time: wrapTime(initialTime, info?.duration), loops: 0, previous: 0,
        source, destination, pairs: mapping.pairs, missing: mapping.missing,
        ambiguous: mapping.ambiguous, sourceHeight, targetHeight,
        heightRatio: targetHeight.value / Math.max(sourceHeight.value, EPSILON),
        rootPosition, auxiliaryTime:initialTime, hipOffset:sourceHeight.hipHeightAboveFeet !== null && targetHeight.hipHeightAboveFeet !== null
          ? targetHeight.hipHeightAboveFeet-sourceHeight.hipHeightAboveFeet : null,
      };
      const headPair = mapping.pairs.find(pair => pair.target === destination.snapshot.head && pair.source === source.snapshot.head);
      session.headBinding = headPair ? {source:headPair.source.name, target:headPair.target.name,
        sourceParent:headPair.source.node.parent?.name, targetParent:headPair.target.node.parent?.name} : null;
      session.wearable = standard ? wearableTracks(destination, source, mapping.pairs, info) : null;
      if(standard&&!session.wearable&&info?.wearableMatchName&&destinationScene.currentGLTF?.parser?.json?.asset?.extras?.ani002?.skirt77){
        const name=info.wearableMatchName;
        if(!animationTable(destinationScene).some(a=>a.sourceName===name)&&
            animationTable(source.scene).filter(a=>a.sourceName===name).length===1){
          try{session.wearable=await recoverSkirt77(destination,mapping.pairs,name);}
          catch{session.wearable=null;}
          loading.signal.throwIfAborted();
        }
      }
      session.attachments = standard ? createAttachments(session) : null;
      if(mode==='native' && target.jp42?.batch56 && target.jp42.clips[info.index]?.local56)
        session.localSkin=bindFieldSkin(destination.scene.model,target.id,info.name);
      previewParts(destination.scene.model,target.jp42,mode==='native'?info.index:-1);
      if(target.jp42?.source58) session.face58=fieldFace58(destination.scene.model,target.jp42);
      // Only the actor's own embedded clip needs the original separate prop skin.
      // A borrowed clip already owns its donor, so do not mount a second set.
      if(mode==='native' && target.assemblyB91 && target.contentSha256 &&
         (target.id==='preview-'+target.contentSha256||target.id==='saved-'+target.contentSha256)){
        const root=destinationScene.model
        const restored=await carry104(root,destinationScene.currentGLTF?.parser?.json,
          {id:target.assemblyB91,studio:true,signal:loading.signal,clip:info.name,parser:destinationScene.currentGLTF.parser})
        if(restored){
          rescanProps104(root)
          session.carry104={meshes:restored.meshes,dispose(){restored.dispose();rescanProps104(root)}}
        }
        loading.signal.throwIfAborted()
      }
      session.props = createPropController({
        actors:standard&&!ordinal?{target,donor}:null,
        headPair:standard ? headPair : null, restMeshes:source.snapshot.meshes,
        target:destination.scene, donor:source.scene, mode:experimental ? 'static' : mode,
        clip:ordinal ? null : info?.clip, pairs:mapping.pairs,
      });
      if(handoff65)session.props.hold65(true)
      session.walkGrounding = standard ? shieldWalkGrounding(session) : null;
      if (standard && session.clip === 'Cafe_Walk') {
        session.walkSkirt = await prepareWalkSkirt(session, loading.signal);
        loading.signal.throwIfAborted();
      }
      if(standard){
        const {snapshot,scene}=source;
        const legs=['l','r'].map(side=>['thigh','calf'].map(part=>mapping.pairs.find(p=>p.target.canonical===side+part)?.source));
        if(legs.flat().every(Boolean)){
          const [a,b]=legs[0];
          session.contact=createCarriedSeatContact({meshes:session.props.borrowedPropMeshes(),frame:scene.target,
            legs:legs.map(side=>side.map(r=>r.node)),thighLength:a.p.distanceTo(b.p),
            restScale:n=>snapshot.byExact.get(normalizedName(n.name))?.find(r=>r.node===n)?.localS});
        }
        if(session.contact){
          session.props.apply(session.time);
          session.seatBasis=createSeatedLegTransfer(session);
          session.authoredSeatSkirt=hasAuthoredFrontSkirt(mapping.pairs,info.clip);
          session.seatSkirt=this.carriedSkirtAvailable && !session.authoredSeatSkirt ? carriedSeatSkirt(session) : null;
          session.seatSkirtEnabled=this.carriedSkirtEnabled;
        }
      }
      session.gripContact = standard ? createGripContact(session,time => {
        sampleClip(source.scene, action, time);
        session.props.refreshDonorVisibility();
      }) : null;
      session.props.setDonorHalo(this.useDonorHalo);
      session.props.setMotionBagsHidden(this.motionBagsHidden);
      session.face = standard ? createFace(session) : null;
      session.layers=performanceLayers(destination.scene.model,destination.scene.animations);
      session.articulated=!!mapping.articulated;
      session.walkAxes=prepareWalkAxes(session);
      if (mode === 'retarget' && mapping.pairs.length) applyRetarget(session);
      else updateScene(destination.scene);
      applyVisiblePose(session);
      if(this.toonEnabled)session.toon=createToon(destination.scene,this.lightDirection,this.toonStyle,this.tone);
      if(session.target?.jp42?.group==='G10')groundPreview(destination.scene.model,this.useGround43!==false);
      session.effects=createMotionEffects({
        model:destination.scene.model,sourceId:session.donor?.id,targetId:session.target?.id,
        clips:[session.clip],redraw:()=>destination.scene.queueRender?.(),
      });
      if (pendingDonor?.viewer !== this.donorViewer) this._releaseDonor();
      this.donorViewer = pendingDonor?.viewer || null;
      this._donorDescriptor = pendingDonor ? donor : null;
      pendingDonor = null;
      this.session = session;
      if (playing && mode !== 'static') this.play();
      else this._render();
      return this.inspect();
    } catch (error) {
      candidateSession?.effects?.dispose();
      candidateSession?.toon?.dispose();
      candidateSession?.face?.dispose();
      candidateSession?.props?.dispose();
      candidateSession?.carry104?.dispose();
      candidateSession?.attachments?.dispose();
      candidateSession?.localSkin?.restore();
      candidateSession?.face58?.restore();
      candidateSession?.walkSkirt?.restore();
      // A late timeout/error from an older request must not clear or overwrite
      // the session that a newer request already owns.
      if (token !== this.generation) {
        if (pendingDonor?.viewer && pendingDonor.viewer !== this.donorViewer) {
          this._releaseDonor(pendingDonor.viewer);
        }
        return this.inspect();
      }
      this.lastError = describeError(error);
      for (const body of new Set([destination, source])) {
        if (!body) continue;
        body.scene.stopAnimation();
        restoreRest(body.snapshot);
        body.scene.queueRender?.();
      }
      if (pendingDonor?.viewer) this._releaseDonor(pendingDonor.viewer);
      this.session = null;
      this._releaseDonor();
      throw error;
    } finally {
      if (this._loading === loading) this._loading = null;
    }
  }

  setToonEnabled(value,style='legacy') {
    this.toonEnabled = Boolean(value);
    this.toonStyle = style;
    const session = this.session;
    if(!session || (this.toonEnabled ? session.toon?.style===style : !session.toon))return;
    session.effects?.restore();
    session.toon?.dispose();
    session.toon=null;
    if(this.toonEnabled)session.toon=createToon(session.destination.scene,this.lightDirection,style,this.tone);
    if(session.target?.jp42?.group==='G10')groundPreview(session.destination.scene.model,this.useGround43!==false);
    this._render();
  }

  setLightDirection(direction,tone) {
    this.lightDirection = direction;
    this.tone=tone;
    const session = this.session;
    if (!session?.toon) return false;
    session.toon.setLightDirection?.(this.lightDirection,tone);
    this._render();
    return true;
  }

  setJointOrderBorrowOptions(mode, strength, time = this.session?.auxiliaryTime) {
    const session=this.session;
    if (!session?.ordinal) return false;
    mode=normalizeBoneBorrowMode(mode);
    strength=normalizeBoneBorrowStrength(strength);
    if (session.jointOrderBorrowMode===mode && session.jointOrderBorrowStrength===strength) return false;
    session.jointOrderBorrowMode=mode;
    session.jointOrderBorrowStrength=strength;
    session.pairs=session.ordinal.jointOptions[mode];
    if (session.pairs.length) this._pose(time);
    else {
      restoreRest(session.destination.snapshot,false);
      applyVisiblePose(session);
      this._render();
    }
    return true;
  }

  jointOrderState() {
    const session=this.session;
    if (!session?.ordinal) return {jointOrderMapped:0,jointOrderReason:null,jointOrderPairs:[]};
    const {pairs,ordinal,jointOrderBorrowMode,jointOrderBorrowStrength}=session;
    return {
      jointOrderBorrowMode,jointOrderBorrowStrength,
      jointOrderMapped:pairs.length,
      jointOrderReason:ordinal.reason??(pairs.length?null:'当前片段没有可用的同序号骨骼轨道'),
      jointOrderPairs:pairs.map(pair=>({slot:pair.jointSlot,source:pair.source.name,target:pair.target.name})),
    };
  }

  setCarriedSeatSkirt(value) {
    this.carriedSkirtEnabled=Boolean(value);
    if(!this.session?.seatSkirt)return;
    this.session.seatSkirtEnabled=this.carriedSkirtEnabled;
    this._pose(this.session.time,this.session.auxiliaryTime);
  }

  setDonorHalo(value) {
    this.useDonorHalo = Boolean(value);
    const session = this.session;
    if (!session) return;
    session.props.setDonorHalo(this.useDonorHalo);
    session.props.apply(session.time);
    session.face?.apply();
    this._render();
  }

  setMotionBagsHidden(value) {
    this.motionBagsHidden = Boolean(value);
    const session = this.session;
    if (!session) return;
    session.props.setMotionBagsHidden(this.motionBagsHidden);
    session.props.apply(session.time);
    session.face?.apply();
    this._render();
  }

  setWristFollow(value) {
    const session=this.session;
    if(!session?.props)return;
    session.props.setWristFollow(value);
    session.props.apply(session.time);
    this._render();
  }

  setMotionPropsHidden(value, id=null) {
    const session = this.session;
    if (!session) return;
    session.props.setMotionPropsHidden(value, id);
    session.props.apply(session.time);
    session.face?.apply();
    this._render();
  }

  setAlternateOutfit(value) {
    const session = this.session;
    if (!session?.props.setAlternateOutfit(value)) return;
    applyVisiblePose(session);
    this._render();
  }

  showUnusedEquipment(value) {
    const session = this.session;
    if (!session) return;
    session.props.showUnusedEquipment(value);
    session.props.apply(session.time);
    this._render();
  }

  _render() {
    const session = this.session;
    if (!session) return;
    session.effects?.sample(session.clip,session.time);
    this.onAfterPose?.();
    session.destination.scene.queueShadowRender?.();
    session.destination.scene.queueRender?.();
  }

  _pose(time, auxiliaryTime=time) {
    const session = this.session;
    if (!session) return;
    session.auxiliaryTime=auxiliaryTime;
    if (session.duration > 0) {
      const wrapped = wrapTime(time, session.duration);
      if (session.time > wrapped && session.playing) session.loops += 1;
      session.time = wrapped;
    } else session.time = 0;
    if (session.experimental && !session.pairs.length) return;
    if (session.action) sampleClip(session.source.scene, session.action, session.time);
    else restoreRest(session.destination.snapshot);
    if (session.mode === 'retarget' && session.pairs.length) applyRetarget(session);
    if (session.mode === 'retarget' && !session.experimental && session.pairs.length) {
      if (session.localMotion70 === undefined) session.localMotion70 = createLocalMotionLayer70(session);
      session.localMotion70?.apply(session.time);
    }
    applyVisiblePose(session);
    this._render();
  }

  // Optional, clip-local signals. Offline exports and pose probes must never
  // emit voice cues. Only the real playback clock advances this track.
  clearMotionEvents() {
    const track = this.session?.events;
    if (!track) return;
    this.session.events = null;
    track.clear().dispose();
  }

  setMotionEvents(events) {
    const s = this.session;
    if (!s?.clip || !(s.duration > 0)) throw Error('请先选择可播放的动作');
    if (!Array.isArray(events)) throw TypeError('motion events must be an array');
    if (!events.length) { this.clearMotionEvents(); return null; }
    const signal = (type, detail) => this.viewer.dispatchEvent(new CustomEvent(type, {detail, bubbles:true}));
    const track = createMotionEventTrack({
      loop:true, duration:s.duration, events,
      onEvent:(event, meta)=>signal('studio:motion-event', {...meta, event}),
      onStateChange:(active, meta)=>signal('studio:motion-state', {...meta, active}),
    });
    if (track.inspect().events.some(e=>e.start >= s.duration || e.end > s.duration))
      throw RangeError('event outside current clip');
    this.clearMotionEvents();
    s.events = track;
    track.setContext({actorId:s.target.id, donorId:s.donor.id, clip:s.clip, clipIndex:s.info?.index});
    track.setEvents(events, {time:s.time});
    if (s.playing) track.play();
    return track.inspect();
  }

  _frame(now) {
    const session = this.session;
    if (!session?.playing) return;
    const lowPower = globalThis.document?.documentElement.hasAttribute('data-stage-low-render');
    if (lowPower) {
      const due = session.nextPoseAt || now;
      if (now + 1 < due) {
        this.raf = requestFrame(this._onFrame);
        return;
      }
      session.nextPoseAt = (now >= due + LOW_POWER_INTERVAL ? now : due) + LOW_POWER_INTERVAL;
    } else session.nextPoseAt = 0;
    const delta = session.previous ? (now - session.previous) / 1000 : 0;
    session.previous = now;
    const time = session.time + Math.max(0,delta);
    if(this.ended62?.(session,time))return;
    this._pose(time, session.auxiliaryTime + Math.max(0,delta));
    // A suspended tab can skip many loops. Don't replay a backlog of cues.
    if (session.events) {
      if (delta >= session.duration) session.events.seek(session.time);
      else session.events.update(session.time, {wrapped:time >= session.duration});
      if (!session.playing || session !== this.session) return;
    }
    this.raf = requestFrame(this._onFrame);
  }

  play() {
    if (!this.session || this.session.mode === 'static' || this.session.playing) return this.inspect();
    this.session.playing = true;
    this.session.events?.play();
    this.session.previous = performance.now();
    this.session.nextPoseAt = 0;
    cancelFrame(this.raf);
    this.raf = requestFrame(this._onFrame);
    return this.inspect();
  }

  pause() {
    cancelFrame(this.raf);
    this.raf = 0;
    if (this.session) this.session.playing = false;
    this.session?.events?.pause();
    return this.inspect();
  }

  seek(time) {
    if (!this.session) return this.inspect();
    this.session.playing = false;
    cancelFrame(this.raf);
    this._pose(clockTime(time));
    this.session.events?.pause().seek(this.session.time);
    return this.inspect();
  }

  inspect() {
    const session = this.session;
    if (!session) return {
      ready: false, playing: false, time: 0, duration: 0, mapped: 0, mode: this.lastError ? 'error' : 'empty',
      loops: 0, visibility: {hidden: [], unsupported: [], kept: []},
      landmarks: {}, error: this.lastError,
    };
    const props = session.props.inspect();
    return {
      ready: true,
      playing: session.playing,
      time: session.time,
      duration: session.duration,
      mapped: session.mapped,
      ...this.jointOrderState(),
      mode: session.mode,
      experimental: session.experimental, articulated:!!session.articulated, walkAxes:!!session.walkAxes,
      loops: session.loops,
      target: {id: session.target.id, label: session.target.label || session.target.name || null},
      donor: {id: session.donor.id, label: session.donor.label || session.donor.name || null},
      loadedModel: {
        url: this._targetUrl || currentViewerUrl(this.viewer),
        name: session.destination.scene.model.name || null,
        uuid: session.destination.scene.model.uuid || null,
      },
      clip: session.clip,
      clipIndex: session.info?.index ?? null,
      sourceKey: session.info?.sourceKey ?? null,
      sourceIndex: session.info?.sourceIndex ?? null,
      clipUuid: session.action?.getClip().uuid ?? null,
      root: session.experimental ? 'stage' : session.mode === 'retarget' ? (session.seatedLegs ? 'source' : session.rootPosition) : session.mode,
      seatedLegTransfer: Boolean(session.seatedLegs),
      seatContact:session.seatWeight ?? 0,
      seatContactReason:session.seatContactReason ?? session.mode,
      carriedSeatSkirt:{available:!!session.seatSkirt,authored:!!session.authoredSeatSkirt,enabled:this.carriedSkirtEnabled,active:!!(session.seatSkirt && session.seatSkirtEnabled && session.seatWeight>0)},
      gripContact: session.gripContact?.inspect() ?? null,
      hipOffset:session.hipOffset, hipHeightAboveFeet:{source:session.sourceHeight.hipHeightAboveFeet,
        target:session.targetHeight.hipHeightAboveFeet},
      walkGroundOffset: session.walkGrounding?.offset ?? null,
      positionBasisBones:session.pairs.filter(p=>p.positionBasis).map(p=>p.target.name),
      heightRatio: session.heightRatio,
      heightBasis: {source: session.sourceHeight.source, target: session.targetHeight.source},
      missingBones: session.missing,
      ambiguousBones: session.ambiguous,
      headBinding: session.headBinding,
      localSkin:session.localSkin?.stats??null,
      fieldMouth:session.face58?.current??null,
      carried104:session.carry104?.meshes||[], props, face:session.face?.inspect() ?? null, toon:session.toon?.inspect() ?? null, attachments: session.attachments?.inspect() ?? null,
      visibility:{hidden:props.hidden.map(name=>({name})),unsupported:[],kept:[]},
      wearable: session.wearable?.wearableBones.length ? {clip:session.wearable.name, bones:session.wearable.wearableBones} : null,
      upperGarment: session.wearable?.upper?.panels.map(p => ({root:p.root.name, anchor:p.anchor, weight:p.weight, bones:p.joints.map(j=>j.node.name)})) ?? [],
      actorWalkTraits: {hair:session.wearable?.hairBones ?? [], torso:session.wearable?.torsoBones ?? []},
      attachedSkirt: session.wearable?.skirtBones.length ? {clip:session.wearable.name, bones:session.wearable.skirtBones} : null,
      borrowedWalkSkirt: session.walkSkirt?.method ?? null,
      landmarks: advanceLandmarks(session),
      error: this.lastError,
    };
  }

  dispose() {
    ++this.generation;
    this._loading?.abort(new Error('播放器已关闭'));
    this.pause();
    this.clearMotionEvents();
    this.session?.effects?.dispose();
    this.session?.toon?.dispose();
    this.session?.face?.dispose();
    this.session?.props?.dispose();
    this.session?.carry104?.dispose();
    this.session?.attachments?.dispose();
    this.session?.localSkin?.restore();
    this.session?.face58?.restore();
    this.session?.walkSkirt?.restore();
    if (this.session) {
      this.session.destination.scene.stopAnimation();
      restoreRest(this.session.destination.snapshot);
      if (this.session.source !== this.session.destination) {
        this.session.source.scene.stopAnimation();
        restoreRest(this.session.source.snapshot);
      }
    }
    this._releaseDonor();
    this.session = null;
  }
}

export default MotionPlayer;
import {createLocalMotionLayer70} from './wardrobe/local-motion70.mjs';
