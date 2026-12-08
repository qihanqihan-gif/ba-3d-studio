const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function installStageTouch({ THREE, camera, orbit, canvas, refresh }) {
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
  const up = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const nextTarget = new THREE.Vector3();
  const lookDirection = new THREE.Vector3();
  const delta = new THREE.Vector3();
  const joystick = { pointerId: null, x: 0, y: 0, amount: 0 };
  const look = { pointerId: null, x: 0, y: 0 };
  const deadzone = .14;
  const baseSpeed = 3.2;
  const lookSpeed = .006;
  const pitchMin = -1.18;
  const pitchMax = 1.18;
  let mode = 'edit';

  function setPressed(button, pressed) {
    if (button) button.setAttribute('aria-pressed', String(pressed));
  }
  function clearStick() {
    joystick.pointerId = null;
    joystick.x = joystick.y = joystick.amount = 0;
    if (knob) knob.style.transform = 'translate(-50%, -50%)';
  }
  function clearPointers() {
    clearStick();
    look.pointerId = null;
  }
  function setMode(next) {
    mode = next === 'roam' ? 'roam' : 'edit';
    body.dataset.mode = mode;
    setPressed(roamButton, mode === 'roam');
    setPressed(editButton, mode === 'edit');
    orbit.enabled = mode === 'edit';
    if (mode === 'edit') orbit.update();
    clearPointers();
    if (stick) stick.dataset.active = String(mode === 'roam');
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
  }
  function readStick(event) {
    if (!stick) return;
    const box = stick.getBoundingClientRect();
    const radius = Math.max(1, (Math.min(box.width, box.height) - knob.offsetWidth) / 2);
    const dx = event.clientX - (box.left + box.width / 2);
    const dy = event.clientY - (box.top + box.height / 2);
    const length = Math.hypot(dx, dy);
    const limited = Math.min(radius, length);
    const scale = length ? limited / length : 0;
    const rawX = dx * scale / radius;
    const rawY = dy * scale / radius;
    const rawAmount = Math.min(1, Math.hypot(rawX, rawY));
    if (rawAmount <= deadzone) {
      joystick.x = joystick.y = joystick.amount = 0;
    } else {
      joystick.amount = (rawAmount - deadzone) / (1 - deadzone);
      const factor = joystick.amount / rawAmount;
      joystick.x = rawX * factor;
      joystick.y = rawY * factor;
    }
    if (knob) {
      knob.style.transform = 'translate(calc(-50% + ' + rawX * radius + 'px), calc(-50% + ' + rawY * radius + 'px))';
    }
    refresh?.();
  }
  function beginStick(event) {
    const touchNavigation = body.dataset.touchInput === 'true';
    if ((!touchNavigation && mode !== 'roam') || event.button !== 0 || joystick.pointerId !== null) return;
    joystick.pointerId = event.pointerId;
    stick.setPointerCapture?.(event.pointerId);
    readStick(event);
    event.preventDefault();
    event.stopPropagation();
  }
  function moveStick(event) {
    if (event.pointerId !== joystick.pointerId) return;
    readStick(event);
    event.preventDefault();
    event.stopPropagation();
  }
  function endStick(event) {
    if (event.pointerId !== joystick.pointerId) return;
    clearStick();
    event.preventDefault();
    event.stopPropagation();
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
    camera.fov=clamp(camera.fov*Math.exp(clamp(clicks,-320,320)*.0015),22,70);
    camera.updateProjectionMatrix();
    refresh?.();
    event.preventDefault();
  }
  function tick(dt) {
    if ((mode !== 'roam' && body.dataset.touchInput !== 'true') || joystick.amount === 0) return;
    const seconds = clamp(Number(dt) || 0, 0, .1);
    const fwd = getHorizontalForward();
    right.crossVectors(fwd, up).normalize();
    const scale = baseSpeed * (Number(walkSpeed?.value) || 1) * seconds;
    delta.copy(fwd).multiplyScalar(-joystick.y * scale);
    delta.addScaledVector(right, joystick.x * scale);
    camera.position.add(delta);
    orbit.target.add(delta);
    refresh?.();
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
  stick?.addEventListener('pointerdown', beginStick);
  stick?.addEventListener('pointermove', moveStick);
  stick?.addEventListener('pointerup', endStick);
  stick?.addEventListener('pointercancel', endStick);
  stick?.addEventListener('lostpointercapture', clearStick);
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
  return { tick, isRoaming: () => mode === 'roam', wantsMove, reset };
}
