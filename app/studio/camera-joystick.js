import { bindCameraInput, cameraPanSpeed, viewerCameraPan } from '/shared/camera-input.js';

const viewport = document.getElementById('stage');
const toggle = document.getElementById('studio-camera-toggle');
const pad = document.getElementById('studio-camera-stick');
if (viewport && toggle && pad) {
  let speed = cameraPanSpeed;
  try { speed = Number(localStorage.getItem('r13.cafe.camera.panSpeed')) || speed; }
  catch {}
  window.addEventListener('ani002:global-applied',event=>{
    const value = Number(event.detail?.cameraSpeed);
    if (Number.isFinite(value) && value > 0) speed = value;
  });
  await customElements.whenDefined('model-viewer');
  bindCameraInput({
    viewport, toggle, pad, knob:pad.querySelector('span'),
    pan:viewerCameraPan(viewport), readSpeed:()=>speed,
  });
}
