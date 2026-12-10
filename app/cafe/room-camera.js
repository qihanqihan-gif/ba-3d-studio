import { bindCameraInput, panOffset, viewerCameraPan } from '/shared/camera-input.js';

const radians = degrees => degrees * Math.PI / 180;
const overviewFov = 30;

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
  stage.fieldOfView=overviewFov+'deg';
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
  return {x,y,z,theta,phi,radius};
}

export function constrainCameraTarget(pose,config) {
  const {minX,maxX,minZ,maxZ}=config.floor;
  const margin=config.step*.75;
  const floorY=config.floorY??0,height=config.height??floorY+2;
  return {...pose,x:Math.max(minX-margin,Math.min(maxX+margin,pose.x)),
    y:Math.max(floorY-margin,Math.min(height+margin,pose.y)),
    z:Math.max(minZ-margin,Math.min(maxZ+margin,pose.z))};
}

export function bindCameraPanBounds(stage,config) {
  let correcting=false;
  const change=event=>{
    if(correcting || event.detail?.source!=='user-interaction')return;
    const pose=cameraPose(stage),bounded=constrainCameraTarget(pose,config);
    if(bounded.x===pose.x && bounded.z===pose.z)return;
    correcting=true;restoreCamera(stage,bounded);
    requestAnimationFrame(()=>{correcting=false;});
  };
  stage.addEventListener('camera-change',change);
  return ()=>stage.removeEventListener('camera-change',change);
}

export function restoreCamera(stage, {x,y,z,theta,phi,radius}) {
  stage.cameraTarget=x+'m '+y+'m '+z+'m';
  stage.cameraOrbit=theta+'rad '+phi+'rad '+radius+'m';
  stage.jumpCameraToGoal();
}

export function panCamera(stage, step, side, forward=0, config) {
  const pose=cameraPose(stage);
  const shift=panOffset(pose.theta,side,forward,step);
  pose.x+=shift.x;
  pose.z+=shift.z;
  restoreCamera(stage,constrainCameraTarget(pose,config));
}

export function bindRoomCameraInput(viewport, {readSpeed,roomConfig,scene,toggle,pad,knob}) {
  const pan = viewerCameraPan(viewport,{scene,constrain:target=>constrainCameraTarget(target,roomConfig)});
  return bindCameraInput({viewport,pan,readSpeed,toggle,pad,knob});
}
