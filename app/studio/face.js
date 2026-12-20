/*
 * Face transfer for the local model-viewer Three scene.
 *
 * This is intentionally a small, dependency-free port of the archived
 * eA/ex/eB path in 197_pretty.js.  It uses only objects already present in
 * the loaded scenes; no Three.js bundle is imported and no face texture is
 * fetched here.
 *
 * createFace(session) expects the normal R11 session shape:
 *   session.destination.snapshot  - visible target snapshot
 *   session.source.snapshot       - donor snapshot
 *   session.target / session.donor - optional descriptors with mouthAtlas
 *
 * The returned object is {apply, dispose, inspect}.  When a face cannot be
 * mapped safely, it is a no-op and leaves the target face untouched.
 */

const EPSILON = 1e-6;
const EYE_NAME = /^(?:bip001)?(?:eye[lr][12]?|boneeyed[lr](?:01|02)?)$/;
const MOUTH_NAME = /(?:^|_)mouth_(\d+)([_-]flipped)?(?:$|_\d+$)/i;

const normalized = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function traverse(root, callback) {
  root?.traverse?.(callback);
}

function materialArray(mesh) {
  return Array.isArray(mesh?.material) ? mesh.material : [mesh?.material];
}

function mouthKey(mesh) {
  for (const name of [mesh?.name, mesh?.parent?.name, ...materialArray(mesh).map(m => m?.name)]) {
    const match = String(name || '').match(MOUTH_NAME);
    if (match) return match[1] + (match[2] ? '_Flipped' : '');
  }
  return null;
}

function mouthLayers(root) {
  const mouths = [], secondary = [];
  const seen = new Set();
  traverse(root, node => {
    if (!node?.isMesh || node.name === 'viewer-outline') return;
    const second = /^Mouth2_(\d+(?:_Flipped)?)$/.exec(node.name);
    if (second) secondary.push({mesh: node, key: second[1]});
    const key = mouthKey(node);
    // The archived ex() keeps the first mesh for each mouth key.
    if (key && !seen.has(key)) {
      seen.add(key);
      mouths.push({mesh: node, key});
    }
  });
  return {mouths, alternates: pairAlternateMouths(mouths, secondary)};
}

// Only trust a complete second layer with the same per-key materials.
// Keep the original template and mapping for incomplete or ambiguous rigs.
function pairAlternateMouths(mouths, secondary) {
  if (!secondary.length || secondary.length !== mouths.length) return null;
  const primary = new Map(mouths.map(entry => [entry.key, entry.mesh]));
  const pairs = new Map();
  for (const {mesh, key} of secondary) {
    const first = primary.get(key);
    if (!first || first === mesh || !first.material || first.material !== mesh.material ||
        first.morphTargetInfluences?.length !== 1 || mesh.morphTargetInfluences?.length !== 1 ||
        pairs.has(first)) return null;
    pairs.set(first, mesh);
  }
  return pairs;
}

// A weight of 1 closes a plate. Accept one open alternate only when
// every primary is closed. Fractional or overlapping poses keep the old path.
function activeAlternate(pairs) {
  if (!pairs) return null;
  let current = null;
  for (const [first, second] of pairs) {
    if (first.morphTargetInfluences[0] !== 1) return null;
    const weight = second.morphTargetInfluences[0];
    if (weight === 1) continue;
    if (current || weight !== 0 || !second.visible) return null;
    current = second;
  }
  return current;
}

function eyeRecords(snapshot) {
  return (snapshot?.records || []).filter(record => EYE_NAME.test(normalized(record.name)));
}

function uniqueExact(snapshot, name) {
  const list = snapshot?.byExact?.get?.(normalized(name)) || [];
  return list.length === 1 ? list[0] : null;
}

function eyeSide(name) {
  const value = normalized(name);
  return /(?:eyel|eyedl)/.test(value) ? 'l' : /(?:eyer|eyedr)/.test(value) ? 'r' : null;
}

function restWorldPosition(record) {
  const point = record.node.position.clone();
  const elements = record.worldMatrix?.elements;
  if (elements?.length >= 15) point.set(elements[12], elements[13], elements[14]);
  else record.node.getWorldPosition(point);
  return point;
}

function eyeBox(head, records) {
  const inverse = head.worldMatrix.clone().invert();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const record of records) {
    const point = restWorldPosition(record).applyMatrix4(inverse);
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], point.getComponent(axis));
      max[axis] = Math.max(max[axis], point.getComponent(axis));
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return null;
  return max.map((value, axis) => Math.max(0, value - min[axis]));
}

function scaleVector(targetSize, sourceSize) {
  const out = {x: 1, y: 1, z: 1};
  for (const axis of ['x', 'y', 'z']) {
    const index = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    out[axis] = sourceSize[index] > 1e-5
      ? Math.min(4, Math.max(.25, targetSize[index] / sourceSize[index])) : 1;
  }
  return out;
}

function atlasValue(descriptor, snapshot) {
  if (typeof descriptor?.mouthAtlas === 'string' && descriptor.mouthAtlas) return descriptor.mouthAtlas;
  // A local exporter can record the SHA of its original, full mouth atlas
  // before baking individual tiles. A tile name alone cannot identify it.
  const digest = snapshot?.scene?.currentGLTF?.parser?.json?.asset?.extras?.mouthAtlasSha256;
  return typeof digest === 'string' && /^[a-f0-9]{64}$/i.test(digest) ? digest.toLowerCase() : null;
}

function cloneMaterial(targetMaterial, sourceMaterial) {
  if (!targetMaterial) return {material: sourceMaterial || targetMaterial, owned: false};
  const material = typeof targetMaterial.clone === 'function' ? targetMaterial.clone() : targetMaterial;
  if (!sourceMaterial || material === targetMaterial) return {material, owned: material !== targetMaterial};
  // Preserve every target material property except the atlas map.  The
  // archived eB path only substitutes map; alpha/normal/roughness remain the
  // target material's settings.
  material.map = sourceMaterial.map || null;
  if (typeof targetMaterial.onBeforeCompile === 'function') material.onBeforeCompile = targetMaterial.onBeforeCompile;
  if (typeof targetMaterial.customProgramCacheKey === 'function') {
    material.customProgramCacheKey = targetMaterial.customProgramCacheKey;
  }
  material.needsUpdate = true;
  return {material, owned: material !== targetMaterial};
}

function cloneMouth(template, mapSource, key, ownedMaterials) {
  const clone = template.clone(false);
  clone.name = `viewer-mouth-${key}`;
  clone.frustumCulled = false;
  clone.renderOrder = template.renderOrder;
  clone.castShadow = template.castShadow;
  clone.receiveShadow = template.receiveShadow;

  const targetMaterials = materialArray(template);
  const sourceMaterials = materialArray(mapSource);
  const clonedMaterials = targetMaterials.map((targetMaterial, index) => {
    const sourceMaterial = sourceMaterials[index] || sourceMaterials[0];
    const result = cloneMaterial(targetMaterial, sourceMaterial);
    if (result.owned) ownedMaterials.push(result.material);
    return result.material;
  });
  clone.material = Array.isArray(template.material) ? clonedMaterials : clonedMaterials[0];

  if (template.isSkinnedMesh) {
    clone.skeleton = template.skeleton;
    clone.bindMatrix.copy(template.bindMatrix);
    clone.bindMatrixInverse.copy(template.bindMatrixInverse);
    clone.bindMode = template.bindMode;
  }
  clone.morphTargetDictionary = template.morphTargetDictionary;
  clone.morphTargetInfluences = template.morphTargetInfluences?.slice?.();
  template.parent?.add(clone);
  return clone;
}

function copyMouthVisible(target, source) {
  const influence = source.morphTargetInfluences?.[0] ?? 0;
  target.visible = Boolean(source.visible) && influence < .99999;
  if (target.morphTargetInfluences && source.morphTargetInfluences) {
    const count = Math.min(target.morphTargetInfluences.length, source.morphTargetInfluences.length);
    for (let index = 0; index < count; index++) {
      const value = source.morphTargetInfluences[index];
      if (Number.isFinite(value)) target.morphTargetInfluences[index] = value;
    }
  }
}

function buildEyePairs(targetSnapshot, sourceSnapshot) {
  const targetHead = targetSnapshot.head;
  const sourceHead = sourceSnapshot.head;
  if (!targetHead || !sourceHead) return {pairs: [], targetHead, sourceHead, reason: 'missing head'};
  const targetEyes = eyeRecords(targetSnapshot);
  const sourceEyes = eyeRecords(sourceSnapshot);
  if (!targetEyes.length || !sourceEyes.length) {
    return {pairs: [], targetHead, sourceHead, reason: 'missing eye bones'};
  }

  const bySide = side => sourceEyes.filter(record => eyeSide(record.name) === side);
  const sourceSize = {l: eyeBox(sourceHead, bySide('l')), r: eyeBox(sourceHead, bySide('r'))};
  const targetSize = {l: eyeBox(targetHead, targetEyes.filter(record => eyeSide(record.name) === 'l')),
    r: eyeBox(targetHead, targetEyes.filter(record => eyeSide(record.name) === 'r'))};
  const sideScale = {l: targetSize.l && sourceSize.l ? scaleVector(targetSize.l, sourceSize.l) : {x: 1, y: 1, z: 1},
    r: targetSize.r && sourceSize.r ? scaleVector(targetSize.r, sourceSize.r) : {x: 1, y: 1, z: 1}};
  const pairs = [];
  for (const source of sourceEyes) {
    const target = uniqueExact(targetSnapshot, source.name);
    const side = eyeSide(source.name);
    if (!target || !side || !target.node.parent || !source.node.parent) continue;
    const targetParent = target.parentMatrix.clone().invert();
    const sourceParent = source.parentMatrix.clone();
    const scale = sideScale[side];
    const basis = targetParent.multiply(targetHead.worldMatrix.clone())
      .multiply(targetHead.worldMatrix.clone().makeScale(scale.x, scale.y, scale.z))
      .multiply(sourceHead.worldMatrix.clone().invert()).multiply(sourceParent);
    const displacementBasis = basis.clone().setPosition(0, 0, 0);
    pairs.push({target, source, targetPosition:target.localP.clone(), sourcePosition:source.localP.clone(),
      targetScale:target.localS.clone(), sourceScale:source.localS.clone(), displacementBasis});
  }
  return {pairs, targetHead, sourceHead, reason: pairs.length ? null : 'no unique eye matches'};
}

// Same eye basis as the normal face transfer. Measure both rest poses on
// private GLBs before animation, then take only live local deltas from the actor.
export function fittingEyes(target, reference, live) {
  function recordsFor(root) {
    root.updateMatrixWorld(true);
    const records=[], byExact=new Map();
    root.traverse(node=>{
      const key=normalized(node.name);
      if (!node.parent || (!EYE_NAME.test(key) && key!=='bip001head')) return;
      const record={node,name:node.name,worldMatrix:node.matrixWorld.clone(),parentMatrix:node.parent.matrixWorld.clone(),
        localP:node.position.clone(),localS:node.scale.clone()};
      records.push(record);
      if (!byExact.has(key)) byExact.set(key,[]);
      byExact.get(key).push(record);
    });
    return {records,byExact,head:byExact.get('bip001head')?.[0]};
  }
  const {pairs}=buildEyePairs(recordsFor(target),recordsFor(reference));
  return pairs.filter(p=>live.has(p.source.name) && live.get(p.source.name)).map(pair=>({
    from:live.get(pair.source.name),to:pair.target.node,eye:pair
  }));
}

function noop(reason) {
  return {apply(){}, dispose(){}, inspect(){return {mode: 'noop', reason, eyelidCount: 0, mouthCount: 0, sharedAtlas: false};}};
}

export function createFace(session) {
  const targetSnapshot = session?.destination?.snapshot;
  const sourceSnapshot = session?.source?.snapshot;
  if (!targetSnapshot?.scene?.model || !sourceSnapshot?.scene?.model) return noop('missing snapshots');
  if (targetSnapshot === sourceSnapshot || targetSnapshot.scene.model === sourceSnapshot.scene.model) return noop('native face');

  const targetRoot = targetSnapshot.scene.model;
  const sourceRoot = sourceSnapshot.scene.model;
  const {mouths: targetMouths, alternates: targetAlternates} = mouthLayers(targetRoot);
  const {mouths: sourceMouths, alternates} = mouthLayers(sourceRoot);
  const eye = buildEyePairs(targetSnapshot, sourceSnapshot);
  const targetAtlas = atlasValue(session?.target, targetSnapshot);
  const sourceAtlas = atlasValue(session?.donor || session?.sourceDescriptor, sourceSnapshot);
  const sharedAtlas = Boolean(targetAtlas && sourceAtlas && targetAtlas === sourceAtlas);
  const targetByKey = new Map(targetMouths.map(entry => [entry.key, entry.mesh]));
  const template = targetMouths[0]?.mesh || null;
  const ownedMaterials = [];
  const clones = [];
  const originalVisibility = new Map(targetMouths.map(entry => [entry.mesh, entry.mesh.visible]));
  // An actor borrowing a clip must also hide its own alternate layer.
  if (targetAlternates) {
    for (const mesh of targetAlternates.values()) originalVisibility.set(mesh, mesh.visible);
  }
  const mapping = [];

  // Only hide the target mouth after a usable source and target template have
  // been found.  A failed face match must leave the target face untouched.
  if (sourceMouths.length && template) {
    try {
      for (const mesh of originalVisibility.keys()) mesh.visible = false;
      for (const source of sourceMouths) {
        // eB always uses the first target mouth geometry.  When the atlas is
        // known to be shared, only the map source may come from target's
        // same-key mouth; geometry is never swapped per key.
        const mapSource = sharedAtlas ? (targetByKey.get(source.key) || source.mesh) : source.mesh;
        const clone = cloneMouth(template, mapSource, source.key, ownedMaterials);
        clones.push({clone, source:source.mesh, key:source.key});
        mapping.push({source:source.key, target:'template', mapSource:mapSource === source.mesh ? 'source' : source.key});
      }
    } catch (error) {
      for (const entry of clones) entry.clone.removeFromParent?.();
      for (const material of ownedMaterials) material.dispose?.();
      for (const [mesh, visible] of originalVisibility) mesh.visible = visible;
      return noop(`mouth setup failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  let disposed = false;
  const scratch = targetRoot.position.clone();
  return {
    apply() {
      if (disposed) return;
      const displacement = scratch;
      for (const pair of eye.pairs) {
        displacement.copy(pair.source.node.position).sub(pair.sourcePosition).applyMatrix4(pair.displacementBasis);
        pair.target.node.position.copy(pair.targetPosition).add(displacement);
        for (const axis of ['x', 'y', 'z']) {
          const rest = pair.sourceScale[axis];
          pair.target.node.scale[axis] = pair.targetScale[axis] *
            (Math.abs(rest) > EPSILON ? pair.source.node.scale[axis] / rest : 1);
        }
        pair.target.node.updateWorldMatrix?.(true, false);
      }
      // props.restoreRest() can re-show the original target mouth between
      // frames.  Re-hide only when face takeover actually succeeded.
      if (clones.length) for (const mesh of originalVisibility.keys()) mesh.visible = false;
      const active = activeAlternate(alternates);
      for (const entry of clones) {
        if (session.props?.actorHidden) entry.clone.visible = false;
        else {
          const useSecond = active && alternates.get(entry.source) === active;
          copyMouthVisible(entry.clone, useSecond ? active : entry.source);
        }
      }
      targetRoot.updateWorldMatrix?.(true, true);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of clones) entry.clone.removeFromParent?.();
      for (const [mesh, visible] of originalVisibility) mesh.visible = visible;
      for (const material of ownedMaterials) material.dispose?.();
      clones.length = 0;
      ownedMaterials.length = 0;
    },
    inspect() {
      return {
        mode: 'retarget',
        eyelidCount: eye.pairs.length,
        mouthCount: clones.length,
        targetMouths: targetMouths.map(entry => entry.key),
        sourceMouths: sourceMouths.map(entry => entry.key),
        mapping,
        sharedAtlas,
        atlasKnown: Boolean(targetAtlas && sourceAtlas),
        targetAtlas: targetAtlas || null,
        sourceAtlas: sourceAtlas || null,
        sourceVisible: clones.map(entry => ({key:entry.key, visible:Boolean(entry.source.visible)})),
        eyeReason: eye.reason,
        disposed,
      };
    },
  };
}
