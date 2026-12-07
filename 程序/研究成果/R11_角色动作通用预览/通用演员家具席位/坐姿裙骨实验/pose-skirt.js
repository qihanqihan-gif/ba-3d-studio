// The input is the actor after ankle IK and after sampling its own skirt tracks.
// Only local joint rotations are written. The next ordinary R11 pose restores them.
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const radians = degrees => Math.PI * degrees / 180;
const chainName = name => /^(?:bone)?skirt(f[lr]?|[lr]f?|f)(\d+)$/i.exec(
  name.replace(/[^a-z0-9]/ig, ''));
const point = node => node.getWorldPosition(node.position.clone());

function panelChain(root, snapshot, thighLength) {
  const match = chainName(root.name);
  if (!match || !snapshot.weighted.has(root)) return null;
  const label = match[1].toLowerCase();
  const chain = [root];
  let parent = root;
  while (true) {
    const next = parent.children.filter(n => chainName(n.name)?.[1].toLowerCase() === label);
    if (next.length !== 1) break;
    parent = next[0];
    if (!parent.isBone) break;
    chain.push(parent);
  }
  if (chain.length < 3) return null;
  const points = chain.map(n => snapshot.scene.target.worldToLocal(point(n)));
  const length = points.slice(1).reduce((sum, v, i) => sum + v.distanceTo(points[i]), 0);
  if (length < .35 * thighLength || length > 1.25 * thighLength) return null;
  // The top joint and its first segment anchor the waistband. Each lower,
  // non-terminal joint can turn its own outgoing segment towards the seated pose.
  return {label, chain: chain.slice(1)};
}

function swingToward(bone, child, up, outward, desiredAngle, limit) {
  const origin = point(bone);
  const segment = point(child).sub(origin);
  const current = Math.atan2(segment.dot(outward), -segment.dot(up));
  const angle = clamp(desiredAngle - current, 0, limit);
  if (angle < .0001) return 0;
  const axis = outward.clone().cross(up).normalize();
  const rotated = segment.clone().applyAxisAngle(axis, angle);
  // Transform endpoints through the complete parent matrix, including any
  // reflected or scaled export roots, before composing the local swing.
  const parent = bone.parent;
  const a = parent.worldToLocal(origin.clone().add(segment)).sub(bone.position).normalize();
  const b = parent.worldToLocal(origin.clone().add(rotated)).sub(bone.position).normalize();
  bone.quaternion.premultiply(bone.quaternion.clone().setFromUnitVectors(a, b)).normalize();
  bone.updateWorldMatrix(false, true);
  return angle;
}

export function createPoseSkirt(session) {
  const {scene, snapshot} = session.destination;
  const find = key => session.pairs.find(pair => pair.target.canonical === key)?.target;
  const pelvis = find('pelvis');
  const legs = ['l','r'].map(side => [find(side+'thigh'), find(side+'calf')]);
  if (!pelvis || legs.flat().some(r => !r)) return null;
  const thighLength = legs.reduce((sum, [hip,knee]) => sum + hip.p.distanceTo(knee.p), 0) / 2;
  const panels = pelvis.node.children.map(n => panelChain(n, snapshot, thighLength)).filter(Boolean);
  if (!panels.some(p => p.label.includes('f'))) return null;
  const state = {bones: [], pitchDegrees: [], active: false};
  return {
    inspect: () => ({...state, panels: panels.map(p => p.label)}),
    apply() {
      const up = pelvis.p.clone().set(0,1,0).transformDirection(scene.target.matrixWorld);
      const hipPoints = legs.map(([hip]) => point(hip.node));
      const across = hipPoints[0].clone().sub(hipPoints[1]);
      across.addScaledVector(up, -across.dot(up)).normalize();
      const forward = across.clone().cross(up).normalize();
      const pitch = legs.map(([,knee], i) => {
        const axis = point(knee.node).sub(hipPoints[i]);
        return clamp(Math.atan2(axis.dot(forward), -axis.dot(up)), 0, radians(100));
      });
      state.pitchDegrees = pitch.map(a => a * 180 / Math.PI);
      state.bones = [];
      for (const {label, chain} of panels) {
        const side = label.includes('l') ? 1 : label.includes('r') ? -1 : 0;
        const front = label.includes('f');
        const lift = side ? pitch[side === 1 ? 0 : 1] : (pitch[0] + pitch[1]) / 2;
        const outward = forward.clone().multiplyScalar(front ? 1 : .18)
          .addScaledVector(across, side * (front ? .48 : 1)).normalize();
        for (let i = 0; i < chain.length - 1; i++) {
          const distal = (i + 1) / (chain.length - 1);
          const fraction = front ? (side ? .77 : .90) : .46;
          const target = lift * fraction * (.70 + .36 * distal);
          const turn = swingToward(chain[i], chain[i+1], up, outward, target,
            radians(28 + 22 * distal));
          if (turn) state.bones.push(chain[i].name);
        }
      }
      state.active = state.bones.length > 0;
      if (state.active) scene.queueRender?.();
    },
  };
}
