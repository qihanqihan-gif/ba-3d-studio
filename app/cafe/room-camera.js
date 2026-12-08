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
  pose.x+=step*(Math.cos(pose.theta)*side-Math.sin(pose.theta)*forward);
  pose.z-=step*(Math.sin(pose.theta)*side+Math.cos(pose.theta)*forward);
  restoreCamera(stage,constrainCameraTarget(pose,config));
}

// Keep keyboard panning independent from the room animation clock.  The old
// caller moved once per keydown (and therefore depended on OS key repeat),
// which made WASD feel jumpy and left no reliable release/blur cleanup.
export function bindPanKeys(stage, step, {speed=2.4,readSpeed=()=>speed,roomConfig,scene}={}) {
  const held=new Set();
  const directions={KeyA:[-1,0],KeyD:[1,0],KeyW:[0,1],KeyS:[0,-1]};
  let raf=0, previous=0, advanced=false;
  const writeTarget=({x,y,z})=>{stage.cameraTarget=x+'m '+y+'m '+z+'m';};
  const move=(seconds)=>{
    let side=0,forward=0;
    for(const code of held){const [x,z]=directions[code];side+=x;forward+=z;}
    const length=Math.hypot(side,forward);
    if(!length || seconds<=0)return;
    // Accumulate the destination, not the partially damped position on screen.
    // The viewer interpolates it in the same tick that it processes mouse orbit and zoom.
    const target=scene.getTarget(), {theta}=stage.getCameraOrbit();
    const distance=readSpeed()*seconds/length;
    target.x+=distance*(Math.cos(theta)*side-Math.sin(theta)*forward);
    target.z-=distance*(Math.sin(theta)*side+Math.cos(theta)*forward);
    const {x,y,z}=constrainCameraTarget(target,roomConfig);
    scene.setTarget(x,y,z);
    advanced=true;
  };
  const finish=(target)=>{
    held.clear();
    if(raf)cancelAnimationFrame(raf);
    raf=0;
    scene.setTarget(target.x,target.y,target.z);
    // Keep the public camera property in sync for the next saved view or full-room reset.
    writeTarget(target);
  };
  const clear=()=>{if(held.size)finish(stage.getCameraTarget());};
  const frame=now=>{
    raf=0;
    if(!held.size)return;
    move(Math.min(.05,Math.max(0,(now-previous)/1000)));
    previous=Math.max(previous,now);
    raf=requestAnimationFrame(frame);
  };
  const down=event=>{
    if(event.ctrlKey||event.altKey||event.metaKey)return;
    if(!directions[event.code])return;
    // A future embedded control should be allowed to consume its own keys.
    const target=event.target;
    if(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable)return;
    event.preventDefault();
    if(!held.size){previous=performance.now();advanced=false;raf=requestAnimationFrame(frame);}
    held.add(event.code);
  };
  const up=event=>{
    if(!held.has(event.code))return;
    if(held.size>1){held.delete(event.code);return;}
    if(!advanced){
      // A quick tap may begin and end between two render frames.
      move(Math.min(.05,(performance.now()-previous)/1000));
      finish(scene.getTarget());
    }else{
      finish(stage.getCameraTarget());
    }
  };
  stage.addEventListener('keydown',down);
  stage.addEventListener('keyup',up);
  stage.addEventListener('blur',clear);
  window.addEventListener('blur',clear);
  document.addEventListener('visibilitychange',clear);
  return ()=>{
    stage.removeEventListener('keydown',down);stage.removeEventListener('keyup',up);stage.removeEventListener('blur',clear);
    window.removeEventListener('blur',clear);document.removeEventListener('visibilitychange',clear);
    clear();if(raf)cancelAnimationFrame(raf);
  };
}

// The joystick shares WASD's camera coordinates and room limits. Its overlay
// is a sibling of the viewport, so pointer capture cannot trigger a pick.
export function bindCameraJoystick(stage, {readSpeed=()=>2.4,roomConfig,scene,toggle,pad,knob}) {
  if(!toggle || !pad || !knob || !scene)return;
  const coarse=matchMedia('(pointer: coarse)');
  const portrait=matchMedia('(max-width:759px) and (orientation:portrait)');
  let manual=null, raf=0, previous=0, pointer=null, side=0, forward=0;
  const reset=()=>{knob.style.transform='translate(-50%,-50%)';};
  function stop(){
    if(pointer===null)return;
    const id=pointer;
    pointer=null;
    if(pad.hasPointerCapture(id))pad.releasePointerCapture(id);
    cancelAnimationFrame(raf);
    raf=0;
    side=forward=0;
    reset();
    const {x,y,z}=stage.getCameraTarget();
    scene.setTarget(x,y,z);
    stage.cameraTarget=`${x}m ${y}m ${z}m`;
    stage.jumpCameraToGoal();
  }
  function frame(now){
    if(pointer===null)return;
    const seconds=Math.min(.05,Math.max(0,(now-previous)/1000));
    previous=now;
    if(side || forward){
      const {x,y,z}=scene.getTarget(),{theta}=stage.getCameraOrbit(),distance=readSpeed()*seconds;
      const target=constrainCameraTarget({
        x:x+distance*(Math.cos(theta)*side-Math.sin(theta)*forward),y,
        z:z-distance*(Math.sin(theta)*side+Math.cos(theta)*forward),
      },roomConfig);
      scene.setTarget(target.x,target.y,target.z);
    }
    raf=requestAnimationFrame(frame);
  }
  function update(event){
    if(event.pointerId!==pointer)return;
    event.preventDefault();
    const box=pad.getBoundingClientRect(), reach=box.width*.33;
    const dx=event.clientX-box.left-box.width/2,dy=event.clientY-box.top-box.height/2;
    const length=Math.hypot(dx,dy), amount=Math.min(1,length/reach);
    const input=Math.max(0,(amount-.13)/.87)/(length || 1);
    side=dx*input;forward=-dy*input;
    const offset=reach*amount/(length || 1),x=dx*offset,y=dy*offset;
    knob.style.transform=`translate(calc(-50% + ${x}px),calc(-50% + ${y}px))`;
  }
  function show(){
    const visible=manual ?? (coarse.matches || (portrait.matches && navigator.maxTouchPoints>0));
    if(!visible)stop();
    pad.hidden=!visible;
    toggle.setAttribute('aria-pressed',String(visible));
  }
  function onUp(event){if(event.pointerId===pointer)stop();}
  toggle.addEventListener('click',()=>{manual=pad.hidden;show();});
  pad.addEventListener('pointerdown',event=>{
    if(pointer!==null || event.button!==0)return;
    pointer=event.pointerId;
    pad.setPointerCapture(pointer);
    update(event);
    previous=performance.now();
    raf=requestAnimationFrame(frame);
  });
  pad.addEventListener('pointermove',update);
  pad.addEventListener('pointerup',onUp);
  pad.addEventListener('pointercancel',onUp);
  pad.addEventListener('lostpointercapture',onUp);
  coarse.addEventListener('change',show);
  portrait.addEventListener('change',show);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  window.addEventListener('blur',stop);
  window.addEventListener('pagehide',stop);
  window.addEventListener('message',event=>{
    if(event.source===window.parent && event.origin===location.origin &&
       event.data?.type==='ba-hub-visibility' && event.data.visible===false)stop();
  });
  show();
}
