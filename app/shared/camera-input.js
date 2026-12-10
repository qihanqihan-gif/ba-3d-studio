export const cameraPanSpeed = 2.4;
const directions = {KeyA:[-1,0], KeyD:[1,0], KeyW:[0,1], KeyS:[0,-1]};
const editable = 'input, textarea, select, button, [contenteditable]:not([contenteditable="false"])';
const clampTime = seconds => Math.min(.05, Math.max(0, seconds));

// The heading follows the camera orbit: forward is level with the XZ floor.
export function panOffset(theta, side, forward, distance) {
  return {
    x: distance * (Math.cos(theta)*side - Math.sin(theta)*forward),
    z: -distance * (Math.sin(theta)*side + Math.cos(theta)*forward),
  };
}

export function viewerCameraPan(viewer, {scene, constrain=target=>target}={}) {
  const symbol = Object.getOwnPropertySymbols(viewer).find(key=>key.description==='scene');
  const viewerScene = scene ?? viewer[symbol];
  function writeTarget({x,y,z}) {
    viewer.cameraTarget = `${x}m ${y}m ${z}m`;
  }
  return {
    move(side, forward, distance) {
      const orbit = viewer.getCameraOrbit?.();
      if (!viewerScene || !orbit) return false;
      const {x,y,z} = viewerScene.getTarget();
      const delta = panOffset(orbit.theta, side, forward, distance);
      const target = constrain({x:x+delta.x, y, z:z+delta.z});
      viewerScene.setTarget(target.x,target.y,target.z);
      return true;
    },
    finish({quickTap}) {
      if (!viewerScene) return;
      // Freeze the displayed, damped target on release, as in the room.
      const target = quickTap ? viewerScene.getTarget() : viewer.getCameraTarget();
      viewerScene.setTarget(target.x,target.y,target.z);
      writeTarget(target);
    },
  };
}

export function bindCameraInput({viewport, pan, readSpeed=()=>cameraPanSpeed,
  toggle, pad, knob, autoShow=()=>false, isBlocked=()=>false}) {
  const events = new AbortController();
  const listen = (node,type,fn,options={})=>node?.addEventListener(type,fn,{...options,signal:events.signal});
  const held = new Set();
  const coarse = matchMedia('(pointer: coarse)');
  const portrait = matchMedia('(max-width:759px) and (orientation:portrait)');
  const parentOrigin = document.referrer ? new URL(document.referrer).origin : location.origin;
  let pointer = null, stickSide = 0, stickForward = 0;
  let frameId = 0, lastTime = 0, moved = false, manual = null;

  function blocked() {
    return document.hidden || isBlocked() || Boolean(document.querySelector('dialog[open], [aria-modal="true"]:not([hidden]):not(dialog)'));
  }
  function move(seconds) {
    let side = stickSide, forward = stickForward;
    if (pointer === null) {
      side = forward = 0;
      for (const key of held) {
        const [x,z] = directions[key];
        side += x;
        forward += z;
      }
      const length = Math.max(1, Math.hypot(side,forward));
      side /= length;
      forward /= length;
    }
    if (seconds > 0 && (side || forward)) {
      const speed = Number(readSpeed());
      moved = pan.move(side,forward,(Number.isFinite(speed) && speed > 0 ? speed : cameraPanSpeed)*seconds) || moved;
    }
  }
  function stop(quickTap=false) {
    const captured = pointer;
    pointer = null;
    if (captured !== null && pad.hasPointerCapture(captured)) pad.releasePointerCapture(captured);
    if (knob) knob.style.transform = 'translate(-50%,-50%)';
    stickSide = stickForward = 0;
    held.clear();
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    if (moved) pan.finish?.({quickTap});
    moved = false;
  }
  function frame(now) {
    if (blocked()) {stop(); return;}
    move(clampTime((now-lastTime)/1000));
    lastTime = Math.max(lastTime,now);
    frameId = requestAnimationFrame(frame);
  }
  function begin() {
    if (frameId) return;
    lastTime = performance.now();
    frameId = requestAnimationFrame(frame);
  }
  function keydown(event) {
    if (!directions[event.code] || event.defaultPrevented || event.ctrlKey || event.altKey ||
        event.metaKey || event.target.closest?.(editable) || blocked()) return;
    event.preventDefault();
    // Ignore an OS repeat after blur or switching panes without a fresh press.
    if (event.repeat && !held.has(event.code)) return;
    held.add(event.code);
    begin();
  }
  function keyup(event) {
    if (!held.has(event.code)) return;
    if (pointer === null && held.size === 1) {
      const tap = !moved;
      if (tap && !blocked()) move(clampTime((performance.now()-lastTime)/1000));
      stop(tap);
      return;
    }
    held.delete(event.code);
  }
  function updateStick(event) {
    if (event.pointerId !== pointer) return;
    event.preventDefault();
    const box = pad.getBoundingClientRect();
    const reach = Math.max(1, Math.min(box.width,box.height)*.33);
    const dx = event.clientX-box.left-box.width/2, dy = event.clientY-box.top-box.height/2;
    const length = Math.hypot(dx,dy), amount = Math.min(1,length/reach);
    const input = Math.max(0,(amount-.13)/.87)/(length || 1);
    const offset = reach*amount/(length || 1);
    stickSide = dx*input;
    stickForward = -dy*input;
    knob.style.transform = `translate(calc(-50% + ${dx*offset}px),calc(-50% + ${dy*offset}px))`;
  }
  function endStick(event) {
    if (event.pointerId === pointer) stop();
  }
  function updateVisibility() {
    if (!pad || !toggle) return;
    const visible = manual ?? (autoShow() || coarse.matches || (portrait.matches && navigator.maxTouchPoints>0));
    if (!visible && pointer !== null) stop();
    pad.hidden = !visible;
    toggle.setAttribute('aria-pressed', String(visible));
  }

  viewport.tabIndex = 0;
  listen(viewport,'pointerdown',event=>{
    if (event.isPrimary && event.button===0) viewport.focus({preventScroll:true});
  }, {capture:true});
  listen(viewport,'keydown',keydown);
  listen(window,'keyup',keyup,{capture:true});
  listen(viewport,'blur',()=>stop());
  listen(window,'blur',()=>stop());
  listen(window,'pagehide',()=>stop());
  listen(document,'visibilitychange',()=>stop());
  listen(window,'message',event=>{
    if (event.source===window.parent && event.origin===parentOrigin &&
        event.data?.type==='ba-hub-visibility' && event.data.visible===false) stop();
  });
  if (pad && knob && toggle) {
    listen(toggle,'click',()=>{manual = pad.hidden; updateVisibility();});
    listen(pad,'pointerdown',event=>{
      if (event.button!==0 || pointer!==null || blocked()) return;
      viewport.focus({preventScroll:true});
      pointer = event.pointerId;
      pad.setPointerCapture(pointer);
      updateStick(event);
      begin();
    });
    listen(pad,'pointermove',updateStick);
    for (const type of ['pointerup','pointercancel','lostpointercapture']) listen(pad,type,endStick);
    listen(coarse,'change',updateVisibility);
    listen(portrait,'change',updateVisibility);
    updateVisibility();
  }
  return {stop:()=>stop(), updateVisibility, dispose(){stop(); events.abort();}};
}
