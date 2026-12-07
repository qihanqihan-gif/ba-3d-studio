import * as THREE from 'three';
import {GLTFLoader} from '/interaction/racing/vendor/loaders/GLTFLoader.js';
import {OrbitControls} from '/interaction/racing/vendor/OrbitControls.js';

const element = id => document.getElementById(id);
const viewport = element('viewport');
const title = element('title');
const status = element('status');
const groupSelect = element('group');
const seek = element('seek');
const timeLabel = element('timestamp');
const play = element('play');
const restart = element('restart');
const cameraHome = element('camera-home');
const loader = new GLTFLoader();
const scene = new THREE.Scene();
const stage = new THREE.Group();
const verticalFov = 34;
const camera = new THREE.PerspectiveCamera(verticalFov, 1, .05, 45);
let renderer;
let controls;
let group;
let actors = [];
let startDuration = 0;
let loopDuration = 0;
let position = 0;
let phase = 'start';
let loop = 0;
let playing = false;
let startedAt = 0;
let request = 0;
let stageVisible = true;
let dirty = true;
const parentOrigin = document.referrer ? new URL(document.referrer).origin : location.origin;
function invalidate() { dirty = true; }
function suspend() { if (playing) setPlaying(false); }
document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else invalidate(); });
window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== parentOrigin || event.data?.type !== 'r12-scene-visibility') return;
  stageVisible = Boolean(event.data.visible);
  if (stageVisible) invalidate(); else suspend();
});

function createViewport() {
  renderer = new THREE.WebGLRenderer({antialias: true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  viewport.append(renderer.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.addEventListener('change', invalidate);
  controls.minDistance = 1.1;
  controls.maxDistance = 14;
  controls.maxPolarAngle = Math.PI / 2 - .015;
  scene.background = new THREE.Color('#d7e3f2');
  scene.fog = new THREE.Fog('#d7e3f2', 5, 18);
  scene.add(stage, new THREE.HemisphereLight('#f5f9ff', '#a1aabe', 2));
  const sun = new THREE.DirectionalLight('#fff5e8', 1.9);
  sun.position.set(-3, 6, 4);
  scene.add(sun);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(100, 100),
    new THREE.MeshStandardMaterial({color: '#b1c1d6', roughness: 1}),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -.018;
  scene.add(floor);
  const grid = new THREE.GridHelper(16, 32, '#acbfd8', '#becce0');
  grid.position.y = -.015;
  scene.add(grid);
  new ResizeObserver(() => {
    const {clientWidth: width, clientHeight: height} = viewport;
    if (!width || !height) return;
    camera.aspect = width / height;
    const halfFov = THREE.MathUtils.degToRad(verticalFov / 2);
    const fitWidth = Math.max(1, .92 / camera.aspect);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfFov) * fitWidth));
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    invalidate();
  }).observe(viewport);
  renderer.setAnimationLoop(() => {
    if (!stageVisible || document.hidden || (!playing && !dirty)) return;
    dirty = false;
    if (playing) showTime((performance.now() - startedAt) / 1000);
    controls.update();
    renderer.render(scene, camera);
  });
}

function frameCamera() {
  const {target, distance} = group.camera;
  const direction = new THREE.Vector3(...(group.camera.direction ?? [.12, .21, 1])).normalize();
  controls.target.fromArray(target);
  camera.position.copy(controls.target).addScaledVector(direction, distance);
  controls.update();
}

function makeActor(row, {scene: object, animations}) {
  const mixer = new THREE.AnimationMixer(object);
  const actions = {};
  for (const phase of ['start', 'loop']) {
    const {index, name} = row[phase];
    const clip = animations[index];
    if (clip?.name !== name || !(clip.duration > 0)) {
      throw new Error(`${row.label}的动作索引 #${index} 与 ${name} 不一致。`);
    }
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    actions[phase] = action;
  }
  object.name = row.character;
  if (row.offset) object.position.fromArray(row.offset);
  if (row.yawDegrees !== undefined) object.rotation.y = THREE.MathUtils.degToRad(row.yawDegrees);
  object.traverse(node => {
    if (node.isSkinnedMesh) node.frustumCulled = false;
  });
  return {row, object, mixer, actions, active: null};
}

function showTime(elapsed, scrubbing = false) {
  const terminal = startDuration + loopDuration;
  const clock = Math.max(0, elapsed);
  phase = clock < startDuration ? 'start' : 'loop';
  loop = phase === 'loop' ? Math.floor((clock - startDuration) / loopDuration) + 1 : 0;
  let local = clock;
  if (phase === 'loop') {
    local = scrubbing && clock >= terminal ? loopDuration : (clock - startDuration) % loopDuration;
    if (scrubbing && clock >= terminal) loop = 1;
  }
  position = phase === 'start' ? local : startDuration + local;
  for (const actor of actors) {
    const action = actor.actions[phase];
    if (actor.active !== action) {
      actor.active?.stop();
      action.reset().play();
      action.paused = true;
      actor.active = action;
    }
    action.time = Math.min(local, action.getClip().duration);
    actor.mixer.update(0);
  }
  stage.updateMatrixWorld(true);
  invalidate();
  seek.value = String(position);
  const label = `${phase === 'start' ? '开始' : '循环'} · ${position.toFixed(2)} / ${terminal.toFixed(2)} 秒`;
  timeLabel.textContent = label;
  seek.setAttribute('aria-valuetext', label);
}

function setPlaying(enabled) {
  playing = enabled;
  if (enabled) {
    const previousLoops = Math.max(0, loop - 1) * loopDuration;
    startedAt = performance.now() - (position + previousLoops) * 1000;
  }
  play.textContent = enabled ? '暂停' : '播放';
}

function enableTimeline(enabled) {
  for (const control of [play, restart, seek, cameraHome]) control.disabled = !enabled;
}

function disposeActor(actor) {
  actor.mixer?.stopAllAction();
  actor.mixer?.uncacheRoot(actor.object);
  const resources = new Set();
  actor.object.traverse(node => {
    if (node.geometry) resources.add(node.geometry);
    if (node.skeleton) resources.add(node.skeleton);
    for (const material of [].concat(node.material || [])) {
      resources.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
    }
  });
  for (const resource of resources) resource.dispose();
}

async function loadGroup(id, config, initialPhase = 'start') {
  const token = ++request;
  setPlaying(false);
  enableTimeline(false);
  delete document.body.dataset.ready;
  delete document.body.dataset.error;
  group = config;
  title.textContent = `胜利演出 · ${config.label}`;
  status.textContent = '正在读取角色与动作';
  for (const actor of actors) disposeActor(actor);
  actors = [];
  stage.clear();
  try {
    const results = await Promise.allSettled(config.actors.map(async row => {
      let model;
      try {
        model = await loader.loadAsync(row.performanceModel ?? row.model);
      } catch (error) {
        throw new Error(`${row.label}读取失败。请确认已安装对应造型。`, {cause: error});
      }
      try { return makeActor(row, model); }
      catch (error) { disposeActor({object: model.scene}); throw error; }
    }));
    const loaded = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    const failed = results.find(r => r.status === 'rejected');
    if (token !== request || failed) {
      for (const actor of loaded) disposeActor(actor);
      if (failed && token === request) throw failed.reason;
      return;
    }
    stage.position.fromArray(config.origin.position);
    stage.rotation.y = THREE.MathUtils.degToRad(config.origin.yawDegrees);
    for (const actor of loaded) stage.add(actor.object);
    actors = loaded;
    startDuration = Math.max(...actors.map(({actions}) => actions.start.getClip().duration));
    loopDuration = Math.max(...actors.map(({actions}) => actions.loop.getClip().duration));
    seek.max = String(startDuration + loopDuration);
    showTime(initialPhase === 'end' ? startDuration : 0);
    frameCamera();
    enableTimeline(true);
    status.textContent = '';
    document.body.dataset.ready = id;
  } catch (error) {
    if (token === request) showError(error);
  }
}

function showError(error) {
  status.textContent = error.message;
  document.body.dataset.error = error.message;
  console.error(error);
}

async function initialize() {
  if (window.parent !== window) {
    const back = document.querySelector('a[href="/"]');
    back.textContent = '返回动作室';
    const close = () => parent.postMessage({type: 'ba-preview-close'}, parentOrigin);
    back.addEventListener('click', event => { event.preventDefault(); close(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); close(); } });
  }
  const response = await fetch('./groups.json');
  if (!response.ok) throw new Error('无法读取胜利演出目录。');
  const {groups} = await response.json();
  const ids = Object.keys(groups);
  if (!ids.length) throw new Error('暂无可播放的胜利演出。');
  createViewport();
  for (const id of ids) groupSelect.add(new Option(groups[id].label, id));
  element('group-label').hidden = ids.length === 1;
  const requested = new URLSearchParams(location.search).get('group');
  const alias = requested?.replace(/^community-/, 'victory__');
  const initial = ids.includes(requested) ? requested : ids.find(key => groups[key].communityKey === alias && alias) ?? ids[0];
  groupSelect.value = initial;
  groupSelect.addEventListener('change', () => loadGroup(groupSelect.value, groups[groupSelect.value]));
  play.addEventListener('click', () => setPlaying(!playing));
  restart.addEventListener('click', () => {
    const resume = playing;
    showTime(0);
    setPlaying(resume);
  });
  cameraHome.addEventListener('click', frameCamera);
  seek.addEventListener('input', () => {
    setPlaying(false);
    showTime(Number(seek.value), true);
  });
  await loadGroup(initial, groups[initial], new URLSearchParams(location.search).get('phase'));
}

window.victoryPreview = {
  inspect() {
    return {
      group: document.body.dataset.ready,
      position, phase, loop, playing, startDuration, loopDuration,
      origin: stage.position.toArray(),
      camera: camera.position.toArray(),
      render: {calls: renderer?.info.render.calls, triangles: renderer?.info.render.triangles},
      actors: actors.map(({row, object, active}) => {
        const pelvis = object.getObjectByName('Bip001_Pelvis') ?? object.getObjectByName('Bone_Pelvis');
        return {
          character: row.character,
          index: row[phase].index,
          clip: active.getClip().name,
          time: active.time,
          pelvis: pelvis?.getWorldPosition(new THREE.Vector3()).toArray(),
        };
      }),
    };
  },
};
initialize().catch(showError);
