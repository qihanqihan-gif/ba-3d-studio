// Playback profiles are independent of the catalog category and human retargeting.
const profiles = {
  Perorozilla_Original: {
    idle: 'Perorozilla_Original_Normal_Idle',
    rootNodes: ['bone_root_Perorozilla'],
    wander: {speed: .4, gait: {
      body: 'bone_Perorozilla_body', feet: ['bone_Perorozilla_leg_l','bone_Perorozilla_leg_r'],
    }},
  },
  Perorozilla_Peroro_MiddleSize: {
    idle: 'Perorozilla_Peroro_MiddleSize_Normal_Idle',
    rootNodes: ['bone_root'],
    wander: {speed: .5, radius: 2.5},
  },
  Perorozilla_Peroro_SmallSize01: {
    idle: 'Perorozilla_Peroro_SmallSize01_Normal_Idle',
    rootNodes: ['Peroro_SmallSize_bone_01'],
  },
};

const idlePattern = /(?:^|[^a-z])idle(?:$|[^a-z])/i;
const loopPattern = /(?:^|[^a-z])(?:idle|loop|walk|run|move_ing)(?:$|[^a-z])/i;
const oneShotPattern = /(?:^|[^a-z])(?:appear|spawn|death|groggy|reload|start|end|attack|exs\d+|panic)(?:$|[^a-z])/i;

function bindingNames(root, extra) {
  const skins = new Set();
  const nodes = new Map();
  root.traverse(node => {
    if (node.isSkinnedMesh && node.skeleton) skins.add(node.skeleton);
    nodes.set(node.uuid, node);
    if (node.name && !nodes.has(node.name)) nodes.set(node.name, node);
  });
  const roots = new Set([root]);
  if (root.children.length === 1) roots.add(root.children[0]);
  if (!extra.some(name=>nodes.has(name))) {
    for (const skin of skins) {
      const bones = new Set(skin.bones);
      for (const bone of bones) {
        if (bones.has(bone.parent)) continue;
        for (let node = bone; node && node !== root; node = node.parent) roots.add(node);
      }
    }
  }
  for (const name of extra) {
    if (nodes.has(name)) roots.add(nodes.get(name));
  }
  return {nodes, roots};
}

function movingRoot(clip, {nodes, roots}, walking = false) {
  for (const track of clip.tracks) {
    if (!track.name.endsWith('.position') || track.getValueSize() !== 3) continue;
    const node = nodes.get(track.name.slice(0, -'.position'.length));
    if (!roots.has(node)) continue;
    const [x, y, z] = track.values;
    // A closed step can bob in place. Limit both its excursion and its
    // end-to-start jump, in model units. Never add a stride to navigation.
    const limit = walking ? .12 : .04;
    for (let i = 3; i < track.values.length; i += 3) {
      const delta = Math.hypot(track.values[i] - x, track.values[i + 1] - y, track.values[i + 2] - z);
      if (!Number.isFinite(delta) || delta > limit || (walking && i + 3 === track.values.length && delta > .01)) {
        return node;
      }
    }
  }
  return null;
}

function roomGaitRank(clip) {
  const name = clip.name || '';
  if (!(clip.duration > 0) || !Number.isFinite(clip.duration) || !clip.tracks?.length ||
      oneShotPattern.test(name) || /(?:^|[_. -])(?:begin|enter|exit|finish|stop|jump|cutin|turn)(?:[_. -]|$)/i.test(name)) return -1;
  if (name === 'Cafe_Walk') return 0;
  if (/(?:^|[_. -])walk_ing$/i.test(name)) return 1;
  return /(?:^|[_. -])walk(?:ing)?$/i.test(name) ? 2 : -1;
}

// Navigation owns floor displacement. Native-only actors may walk with their
// own clips even when borrowing student animations is intentionally disabled.
export function roomGait(root, animations, nativeRig) {
  const candidates = [];
  let bindings;
  for (const [index, clip] of animations.entries()) {
    const rank = roomGaitRank(clip);
    if (rank < 0) continue;
    // Do not put a frozen one-frame pose on a moving path.
    if (rank && !clip.tracks.some(track => {
      const size = track.getValueSize(), values = track.values;
      for (let i = size; i < values.length; ++i) {
        if (Math.abs(values[i] - values[i % size]) > 1e-5) return true;
      }
      return false;
    })) continue;
    const rule = nativeRig?.rule(index);
    if (rule && (!rule.loop || rule.positionOwner !== 'stage')) continue;
    // Keep the established student path. For new aliases inspect the loaded
    // root tracks just once, using the same displacement policy as native rigs.
    if (rank && !rule && movingRoot(clip, bindings ??= bindingNames(root, []), true)) continue;
    candidates.push({rank,index});
  }
  return candidates.sort((a,b)=>a.rank-b.rank || a.index-b.index)[0]?.index ?? null;
}

// A loaded GLB can opt into the same native player without knowing any BA IDs.
// Auto detection only chooses native playback; it cannot authorize borrowing.
export function createSpecialRigPlayback(root, animations, {
  sourceName = root.name, nativeOnly = false, auto = false, wanderIdleClip, room = false,
} = {}) {
  const name = Object.hasOwn(profiles, sourceName) ? sourceName
    : root.children.find(child=>Object.hasOwn(profiles, child.name))?.name;
  const profile = profiles[name] ?? {};
  const bindings = bindingNames(root, profile.rootNodes ?? []);
  const humanAnchor = [...bindings.nodes.keys()].some(name => /^bip001[ _]pelvis$/i.test(name));
  if (!nativeOnly && (!auto || humanAnchor || animations.length===0)) return null;

  const rules = animations.map(clip => {
    const rootNode = movingRoot(clip, bindings, room && roomGaitRank(clip) >= 0);
    const loop = !rootNode && (loopPattern.test(clip.name) || !oneShotPattern.test(clip.name));
    return {loop, rootNode, positionOwner: rootNode ? 'clip' : 'stage'};
  });
  const idleName = profile.idle ?? wanderIdleClip;
  const idleIndex = animations.findIndex((clip, index) =>
    (idleName ? clip.name === idleName : idlePattern.test(clip.name)) && rules[index].loop);
  const wander = idleName && idleIndex >= 0 && (profile.wander ?? (wanderIdleClip && {speed: .65}));
  const gait=wander?.gait;
  const body=gait && bindings.nodes.get(gait.body);
  const feet=gait?.feet.map(name=>bindings.nodes.get(name));
  const wanderPose=body && feet.every(node=>node?.parent===body.parent) ? createWanderPose(body,feet) : null;
  return {
    idleIndex,
    wanderPose,
    wander: wander ? {...wander, index: idleIndex} : null,
    rule(index) { return rules[index] ?? null; },
    inspect(index) {
      const rule = rules[index];
      return rule ? {loop: rule.loop, positionOwner: rule.positionOwner, experimentalBorrow: false,
        rootNode: rule.rootNode?.name ?? null, rootPosition: rule.rootNode?.position.toArray() ?? null} : null;
    },
  };
}

function createWanderPose(body, feet) {
  // These bones share a parent with local +Z up and -Y forward.
  const offsets=[body,...feet].map(node=>({node,x:0,y:0,z:0}));
  let applied=false;
  return {
    clear(){
      if(!applied)return;
      for(const {node,x,y,z} of offsets){node.position.x-=x;node.position.y-=y;node.position.z-=z;}
      applied=false;
    },
    apply({distance,strength}, scale){
      const cycle=Math.PI*2*distance/Math.max(.18,2.45*scale);
      const swing=Math.sin(cycle);
      offsets[0].x=-.18*swing*strength;
      offsets[0].z=.14*Math.abs(swing)*strength;
      offsets[1].y=.62*Math.cos(cycle)*strength;
      offsets[2].y=-offsets[1].y;
      offsets[1].z=.48*Math.max(0,swing)*strength;
      offsets[2].z=.48*Math.max(0,-swing)*strength;
      for(const {node,x,y,z} of offsets){node.position.x+=x;node.position.y+=y;node.position.z+=z;}
      applied=true;
    },
  };
}

export function specialClipTime(time, duration, rule) {
  if (!(duration > 0)) return 0;
  return rule?.loop === false ? Math.min(time, duration) : time % duration;
}
