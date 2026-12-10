// The destination pose is restored before sampling. Only authored, valid tracks
// may overwrite local transforms in the two raw modes.
const modes = new Set(['mimic','raw-rotation','raw-trs']);
export const normalizeBoneBorrowMode = value => modes.has(value)?value:'mimic';
export const normalizeBoneBorrowStrength = value => Number.isFinite(value)?Math.min(3,Math.max(.5,value)):1;

function validRotation({x,y,z,w}) {
  const magnitude=Math.hypot(x,y,z,w);
  return Number.isFinite(magnitude) && magnitude>1e-8;
}
function finiteVector({x,y,z}) {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
}

export function applyBoneBorrow(pair,mode,strength) {
  const {source,target,authored,adjustment,scratchQ,parentQ}=pair;
  const from=source.node,to=target.node;
  if (mode==='raw-trs') {
    if (authored.position && finiteVector(from.position)) to.position.copy(from.position);
    if (authored.scale && finiteVector(from.scale)) to.scale.copy(from.scale);
  }
  if (!authored.rotation || !validRotation(from.quaternion)) return;
  if (mode!=='mimic') {
    to.quaternion.copy(from.quaternion).normalize();
    return;
  }
  const delta=scratchQ.copy(source.localQ).invert().multiply(from.quaternion);
  if (strength!==1) delta.slerp(parentQ.identity(),1-strength).normalize();
  const desired=parentQ.copy(adjustment).invert().multiply(delta).multiply(adjustment);
  if (validRotation(desired)) to.quaternion.copy(desired.premultiply(target.localQ).normalize());
}
