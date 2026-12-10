
import * as THREE from 'three';
import {GLTFLoader} from '/interaction/racing/vendor/loaders/GLTFLoader.js';
import {OrbitControls} from '/interaction/racing/vendor/OrbitControls.js';

const choose = document.querySelector('#scene');
const viewport = document.querySelector('#viewport');
const status = document.querySelector('#status');
const timeLabel = document.querySelector('#timestamp');
const seek = document.querySelector('#seek');
const play = document.querySelector('#play');
const reset = document.querySelector('#reset');
const angle = document.querySelector('#angle');
const params = new URLSearchParams(location.search);
const nativePreview = location.pathname === '/interaction/furniture-group/';
const group = params.get('group');
const manifest = await fetch(nativePreview ? 'scene.json?group='+encodeURIComponent(group) : '/interaction/racing/manifest.json')
  .then(async response => {
    const data = await response.json();
    if (!response.ok) {
      const message = data.error ?? '家具场景或造型未安装。';
      status.textContent = message;
      throw Error(message);
    }
    return data;
  });

const scene = new THREE.Scene();
scene.background = new THREE.Color('#b7c8df');
scene.add(new THREE.HemisphereLight('#fcfaff', '#9ba6bd', 2.1));
const sun = new THREE.DirectionalLight('#fff5e6', 2.45);
sun.position.set(-4, 7, 6);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 90);
const renderer = new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(1.5, devicePixelRatio));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
viewport.append(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshStandardMaterial({color:'#94a5bd',roughness:.92}));
floor.rotation.x = -Math.PI / 2;
floor.position.y = -.022;
floor.visible = !nativePreview;
scene.add(floor);
const grid = new THREE.GridHelper(28, 56, '#7489a8','#899bb6');
grid.position.y = -.017;
scene.add(grid);
const stage = new THREE.Group();
scene.add(stage);
const loader = new GLTFLoader();
const modelPromises = new Map();
for (const [id, details] of Object.entries(manifest.scenes ?? {})) choose.add(new Option(details.label,id));
let active = [];
let current = null;
let nativeGroup = null;
let position = 0;
let playing = false;
let startedAt = 0;
let cameraSide = 0;
let selection = 0;
const bounds = new THREE.Box3();
const point = new THREE.Vector3();

function format(x) {return parseFloat(x.toFixed(5));}
function clock(t) {
  if (!current) return;
  position = THREE.MathUtils.clamp(t, 0, current.seconds);
  nativeGroup?.sample(Math.min(position, current.seconds-1e-7));
  for (const row of active) {
    if (!row.action) continue;
    const local = (position - row.track.start) * row.track.timeScale + row.track.clipIn;
    row.action.time = THREE.MathUtils.clamp(local, 0, row.action.getClip().duration);
    row.mixer.update(0);
  }
  stage.updateMatrixWorld(true);
  seek.value = String(position);
  timeLabel.textContent = position.toFixed(3)+' / '+current.seconds.toFixed(3)+' s';
}
function setPlaying(enabled) {
  playing = enabled && current?.seconds > 0;
  if (playing && position >= current.seconds) clock(0);
  startedAt = performance.now() - position*1000;
  play.textContent = playing ? '暂停' : '播放';
}
function frameCamera() {
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const defaultVector = new THREE.Vector3(...current.camera.vector);
  const alternate = new THREE.Vector3(...(current.camera.alternate ?? [-4, 2.15, -3]));
  const forward = (cameraSide ? alternate : defaultVector).normalize();
  controls.target.copy(center);
  const distance = Math.max(size.x, size.y*1.13, size.z, .65)*2.05;
  camera.position.copy(center).addScaledVector(forward,distance);
  controls.update();
}
function itemProbes(object) {
  const probes = new Map();
  object.traverse(node => {
    if (/^(?:Bone_(?:Pelvis|Hips|Waist|Head|Hand_[LR]|Spine(?:0?[12])?)|bone_(?:racing_chair|racing_handle0[12]|racing_stick|bazooka_handle))$/i.test(node.name))
      probes.set(node.name,node);
  });
  return probes;
}
function load(key) {
  if (!modelPromises.has(key)) modelPromises.set(key, loader.loadAsync(manifest.assets[key].url));
  return modelPromises.get(key);
}
async function show(key) {
  const ticket = ++selection;
  setPlaying(false);
  status.textContent = '读取模型与原片';
  const config = manifest.scenes[key];
  const entries = await Promise.all(config.tracks.map(async track => ({track,gltf:await load(track.asset)})));
  if (ticket !== selection) return;
  for (const row of active) row.mixer.stopAllAction();
  stage.clear();
  active = [];
  current = config;
  cameraSide = 0;
  for (const {track,gltf} of entries) {
    const object = gltf.scene;
    object.name = track.asset;
    stage.add(object);
    if (track.placement) {
      object.position.set(...track.placement.position);
      object.quaternion.set(...track.placement.quaternion);
    }
    const mixer = new THREE.AnimationMixer(object);
    const clip = Number.isInteger(track.index) ? gltf.animations[track.index] : null;
    if (clip && clip.name !== track.clip) throw new Error('clip index mismatch '+track.asset);
    if (Number.isInteger(track.index) && !clip) throw new Error('missing clip '+track.asset);
    const action = clip ? mixer.clipAction(clip).setLoop(THREE.LoopOnce,1).play() : null;
    if (action) {action.paused=true;action.clampWhenFinished=true;}
    active.push({track,object,mixer,action,probes:itemProbes(object)});
  }
  seek.max = String(current.seconds);
  seek.disabled = play.disabled = reset.disabled = !current.seconds;
  clock(0);
  bounds.makeEmpty();
  for (const row of active) bounds.expandByObject(row.object,true);
  frameCamera();
  status.textContent = active.map(row => row.track.name || manifest.assets[row.track.asset].url.split('/').at(-1).slice(0,-4)).join(' · ');
  document.body.dataset.ready = key;
}
async function showNative() {
  const {createPairedFurniture} = await import('/room-paired-furniture.js');
  document.title = manifest.name + ' · 原班互动预览';
  choose.add(new Option(manifest.name,manifest.id));
  choose.disabled = true;
  const selectedRole = manifest.pairedRoles[params.get('seat')];
  document.querySelector('#preview-note').textContent = selectedRole ? '动作来源席位 · ' + selectedRole.label : '原班互动 · 家具与角色共用时间轴';
  const seats = Object.fromEntries(Object.entries(manifest.pairedRoles).map(([role,actor])=>[role,actor.model]));
  nativeGroup = await createPairedFurniture({world:stage,definition:manifest,seats,async loadModel(url){
    const {scene:model,animations} = await loader.loadAsync(url);
    return {model,animations,animationsByName:new Map(animations.map(clip=>[clip.name,clip])),
      mixer:new THREE.AnimationMixer(model),releaseLoader(){}};
  }});
  current = {seconds:manifest.duration,camera:{vector:[-4,2.15,-3],alternate:[4,2.15,-4]}};
  seek.max = String(current.seconds);
  clock(Number(params.get('time')) || 0);
  bounds.setFromObject(stage,true);
  grid.position.y = Math.min(-.017, bounds.min.y-.025);
  frameCamera();
  status.textContent = Object.values(manifest.pairedRoles).map(role=>role.label).join(' · ');
  document.body.dataset.ready = manifest.id;
}
function problem(error) {
  status.textContent = String(error);
  document.body.dataset.error = String(error);
  console.error(error);
}
function available(key) {
  show(key).catch(problem);
}
choose.addEventListener('change', () => available(choose.value));
play.addEventListener('click', () => setPlaying(!playing));
reset.addEventListener('click', () => {setPlaying(false);clock(0);});
angle.addEventListener('click', () => {cameraSide ^= 1;frameCamera();});
seek.addEventListener('input', () => {setPlaying(false);clock(+seek.value);});
new ResizeObserver(() => {
  const {clientWidth:w, clientHeight:h}=viewport;
  camera.aspect = w/Math.max(h,1);
  camera.updateProjectionMatrix();
  renderer.setSize(w,h,false);
}).observe(viewport);
renderer.setAnimationLoop(() => {
  if (playing) {
    const now = performance.now(), time = (now-startedAt)*.001;
    if (nativeGroup && manifest.loop && time >= current.seconds) {
      const next = time % current.seconds;
      clock(next);
      startedAt = now-next*1000;
    } else {
      clock(time);
      if (position >= current.seconds) setPlaying(false);
    }
  }
  renderer.render(scene,camera);
});
window.furnitureSample = {
  seek(t) {setPlaying(false);clock(t);},
  inspect() {
    if (nativeGroup) return {...nativeGroup.inspect(),position:format(position),playing};
    return {scene: document.body.dataset.ready, position: format(position), playing,
      rendered: {triangles:renderer.info.render.triangles,calls:renderer.info.render.calls},
      tracks:active.map(({track,object,action,probes}) => {
        const box = new THREE.Box3().setFromObject(object,true);
        let meshes=0;
        object.traverse(o => {if (o.isMesh) meshes++;});
        return {asset:track.asset,index:track.index,name:action?.getClip().name,time:action && format(action.time),
          meshes,bounds:[box.min.toArray().map(format),box.max.toArray().map(format)],
          anchors:[...probes].map(([name,node]) => ({name,pos:node.getWorldPosition(point).toArray().map(format),
            orientation:node.getWorldQuaternion(new THREE.Quaternion()).toArray().map(format)}))};
      })};
  }
};
if (nativePreview) showNative().catch(problem);
else {
  const initial = params.get('scene');
  choose.value = manifest.scenes[initial] ? initial : 'race';
  available(choose.value);
}


