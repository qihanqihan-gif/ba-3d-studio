import {readGlobal} from '/global-settings.js';
import { bindCameraInput, cameraPanSpeed, viewerCameraPan } from '/shared/camera-input.js';

const viewport = document.getElementById('stage');
const toggle = document.getElementById('studio-camera-toggle');
const pad = document.getElementById('studio-camera-stick');
if (viewport && toggle && pad) {
  let speed=cameraPanSpeed;
  const configure=values=>{
    if(Number.isFinite(values.cameraSpeed))speed=values.cameraSpeed;
    if(Number.isFinite(values.orbitSpeed))viewport.orbitSensitivity=values.orbitSpeed;
    if(Number.isFinite(values.zoomSpeed))viewport.zoomSensitivity=values.zoomSpeed;
  };
  await customElements.whenDefined('model-viewer');
  configure(readGlobal());
  window.addEventListener('ani002:global-applied',event=>configure(event.detail));
  window.dispatchEvent(new Event('ani002:global-ready'));
  bindCameraInput({
    viewport, toggle, pad, knob:pad.querySelector('span'),
    pan:viewerCameraPan(viewport), readSpeed:()=>speed,
  });
}
