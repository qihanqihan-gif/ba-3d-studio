import { bindPlacementHandles } from '/room-gizmo.js';

const poseFields = ['tx','ty','tz','pitch','yaw','roll'];
const scaleFields = ['scaleX','scaleY','scaleZ'];
export const stageTransformFields = [...poseFields,'scale',...scaleFields];

export function readStagePose(root) {
  const {x,y,z} = root.position;
  const degrees = 180/Math.PI;
  return {
    tx:x, ty:y, tz:z,
    pitch:root.rotation.x*degrees, yaw:root.rotation.y*degrees, roll:root.rotation.z*degrees,
    scale:root.scale.x, scaleX:root.scale.x, scaleY:root.scale.y, scaleZ:root.scale.z,
  };
}

export function normalizeStagePose(pose) {
  if (!pose || !poseFields.every(key=>Number.isFinite(pose[key])) ||
      !Number.isFinite(pose.scale) || pose.scale<=0) throw Error('摆位需使用有限数值，缩放必须为正。');
  const hasAxes = scaleFields.some(key=>Object.hasOwn(pose,key));
  const scale = hasAxes ? scaleFields.map(key=>pose[key]) : [pose.scale,pose.scale,pose.scale];
  if (!scale.every(value=>Number.isFinite(value) && value>0)) throw Error('各轴缩放必须为正。');
  const [scaleX,scaleY,scaleZ] = scale;
  return {...Object.fromEntries(poseFields.map(key=>[key,pose[key]])),scale:scaleX,scaleX,scaleY,scaleZ};
}

export function patchStagePose(pose, patch) {
  if (Object.keys(patch).some(key=>!stageTransformFields.includes(key))) throw Error('未知摆位字段。');
  const next = {...pose,...patch};
  if (Object.hasOwn(patch,'scale')) {
    const ratio = patch.scale/pose.scale;
    for (const axis of scaleFields) {
      if (!Object.hasOwn(patch,axis)) next[axis]=pose[axis]*ratio;
    }
  }
  return normalizeStagePose(next);
}

export function writeStagePose(root, pose) {
  root.position.set(pose.tx,pose.ty,pose.tz);
  const radians = Math.PI/180;
  root.rotation.set(pose.pitch*radians,pose.yaw*radians,pose.roll*radians);
  root.scale.set(pose.scaleX,pose.scaleY,pose.scaleZ);
}

const translateFields = {x:'tx',y:'ty',z:'tz'};
const axisScaleFields = {sx:'scaleX',sy:'scaleY',sz:'scaleZ'};

export function bindStageTransform({THREE,camera,canvas,selection,apply,record,stopCamera}) {
  // Stage instances sit directly in world space. The room adapter instead uses
  // its model as the basis for the same screen-space controls.
  const scene = {model:new THREE.Object3D(),camera};
  let active = null, lastView = '';
  function gizmoRow() {
    const row = selection();
    if (!row) return null;
    const {tx,ty,tz,pitch,yaw,roll,scaleX,scaleY,scaleZ} = readStagePose(row.root);
    return {id:row.id,x:tx,y:ty,z:tz,pitch,yaw,roll,scale:scaleX,sx:1,sy:scaleY/scaleX,sz:scaleZ/scaleX};
  }
  function move(patch) {
    const row = selection();
    if (!row) return;
    const before = active?.before ?? readStagePose(row.root);
    const next = Object.fromEntries(Object.entries(patch).map(([key,value])=>[
      translateFields[key] ?? axisScaleFields[key] ?? key,
      axisScaleFields[key] ? value*before.scale : value,
    ]));
    apply(row.id,next);
    if (!active) record(row,before);
  }
  const draw = bindPlacementHandles(canvas,gizmoRow,move,.1,{rotationOrder:'XYZ',minScale:.001,maxScale:1e30});
  const overlay = canvas.nextElementSibling;
  overlay.addEventListener('placement-drag-start',()=>{
    const row = selection();
    if (!row) return;
    stopCamera();
    canvas.focus({preventScroll:true});
    active = {row,before:readStagePose(row.root)};
  });
  overlay.addEventListener('placement-drag-end',event=>{
    if (!active) return;
    const {row,before} = active;
    active = null;
    if (event.detail.cancelled) apply(row.id,before);
    else record(row,before);
  });
  return {
    update(visible) {
      const row = visible && gizmoRow();
      if (!row) {
        if (lastView) {draw.cancel(); draw(null,scene,0,false); lastView='';}
        return;
      }
      const signature = [Object.values(row),canvas.clientWidth,canvas.clientHeight,camera.position.toArray(),
        camera.quaternion.toArray(),camera.projectionMatrix.elements].join('|');
      if (signature===lastView) return;
      lastView = signature;
      camera.updateMatrixWorld();
      draw(row,scene,row.y,true,true,row);
    },
    get dragging() { return active!==null; },
    cancel:draw.cancel,
  };
}
