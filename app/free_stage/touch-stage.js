import { readGlobal, isGlobalStorage } from '/global-settings.js';
import { bindCameraInput, cameraPanSpeed, panOffset } from '/shared/camera-input.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function installStageTouch({ THREE, camera, orbit, canvas, refresh, isBlocked }) {
  if (!THREE || !camera || !orbit || !canvas) {
    throw new Error('自由舞台触控需要 THREE、camera、orbit 和 canvas。');
  }
  const body = document.body;
  const roamButton = document.getElementById('roam');
  const editButton = document.getElementById('edit');
  const stick = document.getElementById('stick');
  const knob = document.getElementById('knob');
  const touchMove = document.getElementById('touchMove');
  const walkSpeed = document.getElementById('walkSpeed');
  const forward = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const nextTarget = new THREE.Vector3();
  const lookDirection = new THREE.Vector3();
  const look = { pointerId: null, x: 0, y: 0 };
  let lookSpeed=.006, zoomSpeed=1, speed=cameraPanSpeed;
  const configure=({cameraSpeed,orbitSpeed,zoomSpeed:zoom})=>{
    if(Number.isFinite(cameraSpeed)&&cameraSpeed>0)speed=cameraSpeed;
    if(Number.isFinite(orbitSpeed)&&orbitSpeed>0){
      lookSpeed=.006*orbitSpeed;
      orbit.rotateSpeed=orbitSpeed;
    }
    if(Number.isFinite(zoom)&&zoom>0)orbit.zoomSpeed=zoomSpeed=zoom;
  };
  configure(readGlobal());
  window.addEventListener('storage',e=>{if(isGlobalStorage(e.key))configure(readGlobal());});
  window.addEventListener('message',e=>{
    if(e.source===parent&&e.origin===location.origin&&e.data?.channel==='ani002:stage-appearance:v1'
        &&e.data.kind==='global-state'&&e.data.values)configure(e.data.values);
  });
  const pitchMin = -1.18;
  const pitchMax = 1.18;
  let mode = 'edit';
  const navigation = bindCameraInput({
    viewport:canvas, toggle:document.getElementById('cameraStickToggle'), pad:stick, knob,
    readSpeed:()=>speed*(Number(walkSpeed?.value)||1),
    isBlocked, autoShow:()=>mode==='roam' || body.dataset.touchInput==='true',
    pan:{
      move(side,forward,distance) {
        const heading = getHorizontalForward();
        const delta = panOffset(Math.atan2(-heading.x,-heading.z),side,forward,distance);
        camera.position.x += delta.x;
        camera.position.z += delta.z;
        orbit.target.x += delta.x;
        orbit.target.z += delta.z;
        refresh?.();
        return true;
      },
    },
  });

  function setPressed(button, pressed) {
    if (button) button.setAttribute('aria-pressed', String(pressed));
  }
  function clearPointers() {
    navigation.stop();
    const id = look.pointerId;
    look.pointerId = null;
    if (id!==null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  function setMode(next) {
    mode = next === 'roam' ? 'roam' : 'edit';
    body.dataset.mode = mode;
    setPressed(roamButton, mode === 'roam');
    setPressed(editButton, mode === 'edit');
    orbit.enabled = mode === 'edit';
    if (mode === 'edit') orbit.update();
    clearPointers();
    navigation.updateVisibility();
    if (canvas) canvas.dataset.touchMode = mode;
    refresh?.();
  }
  function applyDeviceState(event) {
    const detail = event?.detail || {};
    const root = document.documentElement;
    body.dataset.touchInput = root.dataset.aniTouch === 'true'
      ? 'true'
      : String(detail.touch ?? false);
    body.dataset.orientation = root.dataset.aniOrientation || detail.orientation || 'landscape';
    navigation.updateVisibility();
  }
  function getHorizontalForward() {
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-8) forward.set(0, 0, -1);
    return forward.normalize();
  }
  function getPitch() {
    camera.getWorldDirection(lookDirection);
    return clamp(Math.asin(clamp(lookDirection.y, -1, 1)), pitchMin, pitchMax);
  }
  function setHeading(yaw, pitch) {
    direction.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    nextTarget.copy(camera.position).add(direction);
    orbit.target.copy(nextTarget);
    camera.lookAt(nextTarget);
  }
  function beginLook(event) {
    if (mode !== 'roam' || event.button !== 0 || look.pointerId !== null) return;
    look.pointerId = event.pointerId;
    look.x = event.clientX;
    look.y = event.clientY;
    canvas.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }
  function moveLook(event) {
    if (event.pointerId !== look.pointerId) return;
    const dx = event.clientX - look.x;
    const dy = event.clientY - look.y;
    look.x = event.clientX;
    look.y = event.clientY;
    const fwd = getHorizontalForward();
    setHeading(Math.atan2(fwd.x, fwd.z) - dx * lookSpeed, getPitch() - dy * lookSpeed);
    refresh?.();
    event.preventDefault();
    event.stopPropagation();
  }
  function endLook(event) {
    if (event.pointerId !== look.pointerId) return;
    look.pointerId = null;
    event.preventDefault();
    event.stopPropagation();
  }
  function zoomRoam(event) {
    if (mode !== 'roam' || !event.deltaY) return;
    const clicks=event.deltaY * (event.deltaMode===1 ? 16 : event.deltaMode===2 ? 480 : 1);
    camera.fov=clamp(camera.fov*Math.exp(clamp(clicks,-320,320)*.0015*zoomSpeed),22,70);
    camera.updateProjectionMatrix();
    refresh?.();
    event.preventDefault();
  }
  function wantsMove(event) {
    if (mode === 'roam' || !touchMove?.checked) return false;
    return event?.pointerType === 'touch' || event?.button === 0;
  }
  function reset() {
    clearPointers();
    setMode('edit');
  }

  if (touchMove) touchMove.checked = false;
  roamButton?.addEventListener('click', () => setMode('roam'));
  editButton?.addEventListener('click', () => setMode('edit'));
  canvas.addEventListener('pointerdown', beginLook, true);
  canvas.addEventListener('pointermove', moveLook, true);
  canvas.addEventListener('pointerup', endLook, true);
  canvas.addEventListener('pointercancel', endLook, true);
  canvas.addEventListener('wheel', zoomRoam, {passive:false});
  canvas.addEventListener('lostpointercapture', event => {
    if (event.pointerId === look.pointerId) look.pointerId = null;
  });
  window.addEventListener('blur', clearPointers);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearPointers();
  });
  window.addEventListener('ani002-devicechange', applyDeviceState);
  applyDeviceState();
  setMode('edit');
  return { stop:clearPointers, isRoaming: () => mode === 'roam', wantsMove, reset };
}
