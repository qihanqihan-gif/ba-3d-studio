const stage = document.getElementById('stage');
const toggle = document.getElementById('studio-camera-toggle');
const pad = document.getElementById('studio-camera-stick');
if (stage && toggle && pad) {
  const knob = pad.querySelector('span');
  const coarse = matchMedia('(pointer: coarse)');
  let pointer = null, side = 0, forward = 0, raf = 0, previous = 0, aim = null;
  let speed = 2.4;
  let manual = null;
  const readTarget = () => stage.getCameraTarget?.() || {x:0,y:0,z:0};
  const readTheta = () => Number(stage.getCameraOrbit?.().theta) || 0;
  const writeTarget = ({x,y,z}) => { stage.cameraTarget = `${x}m ${y}m ${z}m`; };
  const resetKnob = () => { knob.style.transform = 'translate(-50%,-50%)'; };
  const stop = () => {
    if (pointer !== null) {
      const id = pointer; pointer = null;
      if (pad.hasPointerCapture?.(id)) pad.releasePointerCapture(id);
      writeTarget(readTarget());
      stage.jumpCameraToGoal?.();
    }
    side = forward = 0;
    aim = null;
    if (raf) cancelAnimationFrame(raf);
    raf = 0; resetKnob();
  };
  const frame = now => {
    raf = 0;
    if (pointer === null) return;
    const seconds = Math.min(.05, Math.max(0, (now - previous) / 1000));
    previous = now;
    if (side || forward) {
      const theta = readTheta();
      const step = speed * seconds;
      aim.x += step * (Math.cos(theta) * side - Math.sin(theta) * forward);
      aim.z -= step * (Math.sin(theta) * side + Math.cos(theta) * forward);
      writeTarget(aim);
    }
    raf = requestAnimationFrame(frame);
  };
  const update = event => {
    if (event.pointerId !== pointer) return;
    event.preventDefault();
    const box = pad.getBoundingClientRect(), reach = box.width * .33;
    const dx = event.clientX - box.left - box.width / 2;
    const dy = event.clientY - box.top - box.height / 2;
    const length = Math.hypot(dx, dy), amount = Math.min(1, length / reach);
    const input = Math.max(0, (amount - .12) / .88) / (length || 1);
    side = dx * input; forward = -dy * input;
    const offset = reach * amount / (length || 1);
    knob.style.transform = `translate(calc(-50% + ${dx * offset}px),calc(-50% + ${dy * offset}px))`;
  };
  const show = () => {
    const visible = manual ?? coarse.matches;
    if (!visible) stop();
    pad.hidden = !visible;
    toggle.setAttribute('aria-expanded', String(visible));
    toggle.setAttribute('aria-pressed', String(visible));
  };
  toggle.addEventListener('click', () => { manual = pad.hidden; show(); });
  pad.addEventListener('pointerdown', event => {
    if (pointer !== null || event.button !== 0) return;
    const {x,y,z}=readTarget();
    aim={x,y,z};
    pointer = event.pointerId; pad.setPointerCapture?.(pointer); update(event);
    previous = performance.now(); raf = requestAnimationFrame(frame);
  });
  pad.addEventListener('pointermove', update);
  for (const type of ['pointerup','pointercancel','lostpointercapture']) pad.addEventListener(type, stop);
  coarse.addEventListener?.('change', show);
  window.addEventListener('blur', stop);
  window.addEventListener('pagehide', stop);
  window.addEventListener('ani002:global-applied',event=>{
    const value=Number(event.detail?.cameraSpeed);
    if(Number.isFinite(value) && value>0) speed=value;
  });
  window.addEventListener('message',event=>{
    if(event.source===window.parent && event.data?.type==='ba-hub-visibility' && event.data.visible===false)stop();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  show();
}
