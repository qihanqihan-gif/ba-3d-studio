import { bindCameraInput, panOffset, viewerCameraPan } from '/shared/camera-input.js';

const radians = degrees => degrees * Math.PI / 180;
const overviewFov = 30;
const minFov = 18;
const maxFov = 55;

function readFov(stage) {
  const value = stage.fieldOfView;
  const match = String(value ?? '').match(/-?\d+(?:\.\d+)?/);
  const parsed = match ? Number(match[0]) : overviewFov;
  return Number.isFinite(parsed) ? Math.max(minFov, Math.min(maxFov, parsed)) : overviewFov;
}

function setFovRange(stage, fov=overviewFov) {
  stage.minFieldOfView = minFov + 'deg';
  stage.maxFieldOfView = maxFov + 'deg';
  const value = Number.isFinite(Number(fov)) ? Math.max(minFov, Math.min(maxFov, Number(fov))) : overviewFov;
  stage.fieldOfView = value + 'deg';
}

export function overviewPose(config, aspect) {
  const {minX,maxX,minZ,maxZ}=config.floor;
  const base=config.floorY ?? 0, height=config.height ?? base+2;
  const theta=radians(config.viewYaw ?? -37), phi=radians(49);
  const x=(minX+maxX)/2, y=base+.40*(height-base), z=(minZ+maxZ)/2;
  const tanV=Math.tan(radians(overviewFov)/2)*.92;
  const tanH=tanV*aspect;
  const sinTheta=Math.sin(theta), cosTheta=Math.cos(theta);
  const sinPhi=Math.sin(phi), cosPhi=Math.cos(phi);
  // The walls extend half a tile beyond the walkable floor, on +X and -Z.
  const edge=config.step/2;
  const silhouette=[
    [minX,base-edge,minZ-edge], [minX,base-edge,maxZ],
    [maxX+edge,base-edge,maxZ], [maxX+edge,base-edge,minZ-edge],
    [minX,height,minZ-edge], [maxX+edge,height,minZ-edge], [maxX+edge,height,maxZ],
  ];
  let radius=0;
  for (const [px,py,pz] of silhouette) {
    const dx=px-x, dy=py-y, dz=pz-z;
    const lateral=dx*cosTheta-dz*sinTheta;
    const along=dx*sinTheta+dz*cosTheta;
    const vertical=dy*sinPhi-along*cosPhi;
    const towardCamera=dy*cosPhi+along*sinPhi;
    // At distance r, perspective scales by 1 / (r - towardCamera).
    radius=Math.max(radius,towardCamera+Math.max(Math.abs(lateral)/tanH,Math.abs(vertical)/tanV));
  }
  return {x,y,z,theta,phi,radius};
}

export function frameRoom(stage, config) {
  const aspect=Math.max(1,stage.clientWidth)/Math.max(1,stage.clientHeight);
  const pose=overviewPose(config,aspect);
  setFovRange(stage, overviewFov);
  stage.minCameraOrbit='auto auto 0.6m';
  setRoomCameraLimit(stage,config,pose.radius);
  restoreCamera(stage,pose);
}

export function setRoomCameraLimit(stage,config,knownRadius) {
  const aspect=Math.max(1,stage.clientWidth)/Math.max(1,stage.clientHeight);
  const radius=knownRadius??overviewPose(config,aspect).radius;
  // Keep the player inside a slightly wider-than-fit full-room view.
  const currentRadius=knownRadius===undefined?stage.getCameraOrbit().radius:0;
  stage.maxCameraOrbit='auto auto '+Math.max(radius*1.12,Number.isFinite(currentRadius)?currentRadius:0)+'m';
}

export function cameraPose(stage) {
  const {x,y,z}=stage.getCameraTarget(),{theta,phi,radius}=stage.getCameraOrbit();
  return {x,y,z,theta,phi,radius,fov:readFov(stage)};
}

// These are limits for the orbit target, not collisions with visible geometry.
export function cameraBounds(config,limited) {
  const {minX,maxX,minZ,maxZ}=config.floor;
  const m=config.step*.75, y=config.floorY??0;
  return {mode:limited?'room':'open',minX:minX-m,maxX:maxX+m,
    minY:y-m,maxY:(config.height??y+2)+m,minZ:minZ-m,maxZ:maxZ+m};
}

export function constrainCameraTarget(pose,config,limited=true) {
  if(!limited)return pose;
  const b=cameraBounds(config,true);
  return {...pose,x:Math.max(b.minX,Math.min(b.maxX,pose.x)),
    y:Math.max(b.minY,Math.min(b.maxY,pose.y)),
    z:Math.max(b.minZ,Math.min(b.maxZ,pose.z))};
}

// Only nudge the goal on a boundary hit. Resetting the full orbit on every
// camera-change interrupted the user's rotation and zoom at the edge.
export function bindCameraPanBounds(stage,config,limited) {
  const change=event=>{
    if(event.detail?.source!=='user-interaction'||!limited())return;
    const goal=stage.getCameraTarget(),bounded=constrainCameraTarget(goal,config);
    if(Math.hypot(bounded.x-goal.x,bounded.y-goal.y,bounded.z-goal.z)<.0001)return;
    stage.cameraTarget=bounded.x+'m '+bounded.y+'m '+bounded.z+'m';
  };
  stage.addEventListener('camera-change',change);
  return ()=>stage.removeEventListener('camera-change',change);
}

export function panSpeedForView(stage,speed,precision) {
  if(!precision)return speed;
  const radius=stage.getCameraOrbit().radius;
  const fov=typeof stage.getFieldOfView==='function'?stage.getFieldOfView():readFov(stage);
  // Vertical span at the orbit target, relative to a 3 m, 30 degree shot.
  const ratio=radius*Math.tan(radians(fov)/2)/(3*Math.tan(radians(30)/2));
  return speed*(Number.isFinite(ratio)?Math.max(.18,Math.min(1,ratio)):1);
}

export function restoreCamera(stage, {x,y,z,theta,phi,radius,fov=overviewFov}) {
  setFovRange(stage, fov);
  stage.cameraTarget=x+'m '+y+'m '+z+'m';
  stage.cameraOrbit=theta+'rad '+phi+'rad '+radius+'m';
  stage.jumpCameraToGoal();
}

export function panCamera(stage, step, side, forward=0, config, limited=true) {
  const pose=cameraPose(stage);
  const shift=panOffset(pose.theta,side,forward,step);
  pose.x+=shift.x;
  pose.z+=shift.z;
  restoreCamera(stage,constrainCameraTarget(pose,config,limited));
}

export function bindRoomCameraInput(viewport, {readSpeed,limited,roomConfig,scene,toggle,pad,knob}) {
  const pan = viewerCameraPan(viewport,{scene,constrain:target=>constrainCameraTarget(target,roomConfig,limited())});
  return bindCameraInput({viewport,pan,readSpeed,toggle,pad,knob});
}
