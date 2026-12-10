import * as THREE from 'three';
import { OrbitControls } from '/vendor/OrbitControls.js';
import { GLTFLoader } from '/vendor/GLTFLoader.js';
import { installStageTouch } from './touch-stage.js';
import { bindStageTransform, normalizeStagePose, patchStagePose, readStagePose,
  stageTransformFields, writeStagePose } from '/shared/stage-transform.js';
import { bindDeviceInput, createLocalId } from '/shared/device-input.js';
import { createSpecialRigPlayback } from '/special-rig.js';
import { createGalleryPicker } from '/gallery.js';
import { bindPickerButton, createOptionPicker, hidePickerSelect } from '/shared/asset-picker.js';

bindDeviceInput();
if (window.parent !== window) document.body.classList.add('embedded');

const element = id => document.getElementById(id);
const viewport = element('view');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x344450);
const camera = new THREE.PerspectiveCamera(43, 1, 0.01, 5000);
let renderer;
try {
  renderer = new THREE.WebGLRenderer({antialias:true, alpha:false});
} catch (cause) {
  const error = new Error('WebGL 2 context unavailable', {cause});
  error.name = 'StageGraphicsUnavailable';
  throw error;
}
const canvas = renderer.domElement;
const screenTouch = matchMedia('(pointer: coarse)');
const renderSettingsKey = 'ani002.stageAppearance.v1';
function readRenderPreferences() {
  try {return JSON.parse(localStorage.getItem(renderSettingsKey));}
  catch {return null;}
}
const initialRenderPreferences=readRenderPreferences();
let lowRender=initialRenderPreferences?.lowRenderQuality===true;
let compatibleSampling=initialRenderPreferences?.compatibleMaterialSampling===true;
const originalMinFilters=new WeakMap();
const mipmapMinFilters=new Set([
  THREE.NearestMipmapNearestFilter,THREE.NearestMipmapLinearFilter,
  THREE.LinearMipmapNearestFilter,THREE.LinearMipmapLinearFilter,
]);
const renderDpr = () => Math.min(devicePixelRatio, screenTouch.matches || lowRender ? 1.5 : 2);
renderer.setPixelRatio(renderDpr());
viewport.append(renderer.domElement);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.screenSpacePanning = true;
const grid = new THREE.GridHelper(30, 30, 0x70b4ac, 0x586973);
scene.add(grid, new THREE.HemisphereLight(0xfffaf2, 0xc6ccd8, 2.4));
const sun = new THREE.DirectionalLight(0xfff6e7, 1.8);
sun.position.set(3, 6, 4);
scene.add(sun);
const rows = new Map();
const localAssetBuffers = new Map();
let localRelinkRequest = null;
const picker = element('objects');
let serial = 0, frameRequest = 0, lastFrame = 0;
let nextMotionAt = 0, pendingMotionTime = 0;
const LOW_POWER_INTERVAL = 1000 / 30;
let graphicsLost = false, stageVisible = true;
function refresh() {
  if (!frameRequest && stageVisible && !document.hidden && !graphicsLost) frameRequest=requestAnimationFrame(renderFrame);
}
const touch = installStageTouch({THREE,camera,orbit,canvas,refresh,isBlocked:()=>Boolean(drag || gizmo.dragging)});
const poseHistory = [];
function toggleTools(open) {
  document.body.dataset.tools = open ? 'open' : 'closed';
  element('toolsToggle').setAttribute('aria-expanded',String(open));
}
element('toolsToggle').onclick = ()=>toggleTools(document.body.dataset.tools!=='open');
element('roam').addEventListener('click',()=>toggleTools(false));
orbit.addEventListener('change', refresh);
function resizeViewport() {
  const {width,height} = viewport.getBoundingClientRect();
  if (!width || !height) return;
  const ratio=renderDpr();
  if (renderer.getPixelRatio()!==ratio) renderer.setPixelRatio(ratio);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  refresh();
}
new ResizeObserver(resizeViewport).observe(viewport);
screenTouch.addEventListener('change',resizeViewport);
function applyRenderPreferences(preferences) {
  const nextQuality=preferences?.lowRenderQuality===true;
  const nextSampling=preferences?.compatibleMaterialSampling===true;
  if(compatibleSampling!==nextSampling) {
    compatibleSampling=nextSampling;
    for(const row of rows.values()) applyMaterialSampling(row.root);
    refresh();
  }
  if(lowRender!==nextQuality) {
    lowRender=nextQuality;
    resizeViewport();
  }
}
window.addEventListener('storage',event=>{
  if(event.key===renderSettingsKey || event.key===null)applyRenderPreferences(readRenderPreferences());
});

function current() {return rows.get(picker.value);}
function report(message) {element('status').textContent = message;}
const SCHEMA = 'ani002-free-stage';
const SCENE_VERSION = 1;
const stageParentOrigin = (()=>{try{return document.referrer ? new URL(document.referrer).origin : '';}catch{return '';}})();
function finiteArray(value, length, label) {
  if (!Array.isArray(value) || value.length !== length || !value.every(Number.isFinite)) throw Error(label+' 数据无效');
  return value;
}
function viewAll(box) {
  const sphere = box && !box.isEmpty() ? box.getBoundingSphere(new THREE.Sphere()) : null;
  const center = sphere?.center ?? new THREE.Vector3();
  const radius = Math.max(0.1, sphere?.radius ?? 3);
  const direction = camera.position.clone().sub(orbit.target);
  if (!direction.lengthSq()) direction.set(1,0.8,1.25);
  const halfAngle = THREE.MathUtils.degToRad(camera.fov/2);
  const angle = Math.min(halfAngle, Math.atan(Math.tan(halfAngle) * camera.aspect));
  camera.position.copy(center).addScaledVector(direction.normalize(), radius * 1.15 / Math.sin(angle));
  camera.far = Math.max(5000, radius * 100);
  camera.updateProjectionMatrix();
  orbit.target.copy(center);
  orbit.update();
  refresh();
}
function bounds(row) {return new THREE.Box3().setFromObject(row.root);}
const transforms = stageTransformFields;
function readPose(row) {
  return readStagePose(row.root);
}
function displayPose(row) {
  const pose = readPose(row);
  for (const id of transforms) element(id).value = Number(pose[id].toFixed(6));
}
function updateInspector() {
  const row = current();
  refresh();
  element('touchMove').disabled = !row;
  if(!row) element('touchMove').checked = false;
  document.body.dataset.draggingTool=element('touchMove').checked?'on':'off';
  for (const id of ['focus','remove','transform']) element(id).disabled = !row;
  const clips = element('clip');
  clips.replaceChildren();
  clips.disabled = !row?.clips.length;
  if (!row) {clipTrigger.refresh();return;}
  displayPose(row);
  if(row.clips.length) clips.add(new Option('静止','-1'));
  row.clips.forEach((c,i)=>{
    const option=new Option(c.name || '片段 '+(i+1),String(i));
    option.dataset.index='#'+i;
    option.dataset.duration=Number.isFinite(c.duration)?c.duration.toFixed(2)+' s':'';
    clips.add(option);
  });
  clips.value = String(row.clip);
  clipTrigger.refresh();
}
function byId(id) {
  const row = rows.get(id);
  if (!row) throw Error('找不到该场上实例');
  return row;
}
function applyTransform(id, patch) {
  const row = byId(id);
  const pose = patchStagePose(readPose(row),patch);
  writeStagePose(row.root,pose);
  if (row === current()) displayPose(row);
  refresh();
  return readPose(row);
}
function rememberPose(row, before) {
  const after = readPose(row);
  if (!transforms.some(key=>Math.abs(before[key]-after[key])>1e-7)) return;
  poseHistory.push({id:row.id,before});
  if (poseHistory.length>32) poseHistory.shift();
  element('undoPose').disabled = false;
}
function setTransform(id, patch) {
  const row = byId(id);
  const before = readPose(row);
  const after = applyTransform(id,patch);
  rememberPose(row,before);
  return after;
}
const gizmo = bindStageTransform({
  THREE,camera,canvas,selection:current,apply:applyTransform,record:rememberPose,stopCamera:touch.stop,
});
element('undoPose').onclick = ()=>{
  const entry = poseHistory.pop();
  if (entry && rows.has(entry.id)) {
    applyTransform(entry.id,entry.before);
    report('已撤销 '+byId(entry.id).name+' 的上次摆位');
  }
  element('undoPose').disabled = !poseHistory.length;
};
function startClip(row, index) {
  row.mixer.stopAllAction();
  row.clip = index;
  row.nativeAction = null;
  if (index < 0) return;
  const action = row.mixer.clipAction(row.clips[index]).reset();
  if (row.nativeRig?.rule(index)?.loop===false) {
    action.setLoop(THREE.LoopOnce,1);
    action.clampWhenFinished=true;
  }
  if (row.nativeRig) row.nativeAction=action;
  action.play();
}
function clipPosition(row) {
  return row.nativeAction?.time ?? row.mixer.time;
}
function play(id, index) {
  const row = byId(id);
  if (!Number.isInteger(index) || index < -1 || index >= row.clips.length) throw Error('动作编号无效');
  startClip(row,index);
  if (row === current()) {
    element('clip').value = String(index);
    clipTrigger.refresh();
  }
  refresh();
}
function dispose(row) {
  row.root.removeFromParent();
  row.mixer.stopAllAction();
  row.mixer.uncacheRoot(row.gltf.scene);
  const resources = new Set(), images = new Set();
  // A GLB may contain extra named scenes referring to the same materials.
  for (const gltfScene of row.gltf.scenes) gltfScene.traverse(node=>{
    if (node.geometry) resources.add(node.geometry);
    if (node.skeleton) resources.add(node.skeleton);
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) {
        if (!value?.isTexture) continue;
        resources.add(value);
        if (value.source?.data?.close) images.add(value.source.data);
      }
      resources.add(material);
    }
  });
  for (const resource of resources) resource.dispose();
  for (const image of images) image.close();
}
function readHeader(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength<20 || view.getUint32(0,true)!==0x46546c67 ||
      view.getUint32(4,true)!==2 || view.getUint32(8,true)!==buffer.byteLength ||
      view.getUint32(16,true)!==0x4e4f534a) throw Error('请选择完整的 GLB 2.0 文件');
  const length = view.getUint32(12,true);
  if (length>buffer.byteLength-20) throw Error('GLB 数据不完整');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));
  for (const entry of [...(json.buffers??[]),...(json.images??[])]) {
    if (entry.uri && !entry.uri.startsWith('data:')) throw Error('请导出内嵌贴图及缓冲的自包含 GLB');
  }
}
async function buildRow(buffer, name, assetRef = null, id = createLocalId()) {
  readHeader(buffer);
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url=>{
    if (/^(blob:|data:)/.test(url)) return url;
    throw Error('自包含模型无法读取外部资源');
  });
  const gltf = await new GLTFLoader(manager).parseAsync(buffer,'');
  const root = new THREE.Group();
  root.add(gltf.scene);
  root.userData.freeStageId = id;
  const row = {id, name, root, gltf, clips:gltf.animations, clip:-1, mixer:new THREE.AnimationMixer(gltf.scene), assetRef};
  row.nativeRig = createSpecialRigPlayback(gltf.scene,row.clips,{auto:true});
  const box = bounds(row);
  if (box.isEmpty() || ![...box.min.toArray(),...box.max.toArray()].every(Number.isFinite)) {
    dispose(row);
    throw Error('文件中没有可见几何体');
  }
  return row;
}
function applyMaterialSampling(root) {
  root.traverse(node=>{
    if(!node.isMesh || !node.material)return;
    const materials=Array.isArray(node.material)?node.material:[node.material];
    for(const material of materials) {
      const map=material?.map;
      if(!map)continue;
      if(compatibleSampling && mipmapMinFilters.has(map.minFilter)) {
        originalMinFilters.set(map,map.minFilter);
        map.minFilter=THREE.LinearFilter;
        map.needsUpdate=true;
      }else if(!compatibleSampling && originalMinFilters.has(map)) {
        map.minFilter=originalMinFilters.get(map);
        originalMinFilters.delete(map);
        map.needsUpdate=true;
      }
    }
  });
}
function commitRows(nextRows, fitView = false) {
  nextRows.forEach(row=>{
    if(compatibleSampling)applyMaterialSampling(row.root);
    scene.add(row.root);
    rows.set(row.id,row);
    picker.add(new Option(row.name+' · '+(++serial),row.id));
  });
  if (nextRows.length) { picker.value=nextRows[nextRows.length-1].id; updateInspector(); }
  if (fitView && nextRows.length) { const box=new THREE.Box3(); nextRows.forEach(row=>box.union(bounds(row))); viewAll(box); }
  refresh();
}
async function place(buffer, name, assetRef = null) {
  const row=await buildRow(buffer,name,assetRef);
  commitRows([row],rows.size===0);
  return row.id;
}
// Serialize user imports so duplicate names and repeated clicks retain the order of selection.
let queue = Promise.resolve();
function enqueue(name, bytes, assetRef = null) {
  queue = queue.then(async()=>{
    report('正在读取 '+name);
    await place(await bytes(),name,assetRef);
    report('已放入 '+name);
  }).catch(error=>report('导入失败 · '+error.message));
}
const galleryAssetSelect = element('assetChoices');
hidePickerSelect(galleryAssetSelect);
const gallery = createGalleryPicker({id:'libraryPicker',inputId:'assetSearch'});
const nativeClipPicker = createOptionPicker({id:'nativeClipPicker'});
const clipTrigger = bindPickerButton(element('clip'),element('clipPicker'),{
  fallback:'选择模型自带动作',
  available:()=>Boolean(current()),
  open:trigger=>{
    const row=current();
    if(!row)return;
    nativeClipPicker.open(element('clip'),trigger,{title:'选择'+row.name+'的自带动作',
      empty:'这个 GLB 没有内置动作，可以静态摆放。'});
  },
});
const libraryPicker = element('libraryPicker');
let catalog = [], catalogRequest = 0, assetCatalogRevision = 0;
async function readActorCatalog() {
  const request=++catalogRequest;
  try {
    const response=await fetch('/api/r12-actors',{cache:'no-store'});
    if (!response.ok) throw Error('角色库暂时不可用');
    const result=await response.json();
    if (request!==catalogRequest) return;
    catalog=result.actors.map(actor=>({...actor,
      id:String(actor.id).replace(/^r11:/,''),
      label:actor.name||actor.sourceName||actor.id,
    }));
    galleryAssetSelect.replaceChildren(...catalog.map(actor=>{
      const option=new Option(actor.label,actor.id);
      option.dataset.label=actor.label;
      if(actor.icon) option.dataset.icon=actor.icon;
      if(actor.primaryClass) option.dataset.actorClass=actor.primaryClass;
      if(actor.aliases?.length) option.dataset.aliases=actor.aliases.join(' ');
      option.title=actor.sourceName||'';
      return option;
    }));
    gallery.refresh();
  } catch(error) {
    if (request===catalogRequest) report(error.message);
  }
}
element('openLibrary').onclick=()=>{
  gallery.open(galleryAssetSelect,{title:'角色图鉴 · 添加到自由舞台',trigger:element('openLibrary'),onChoose:id=>{
    const entry=catalog.find(actor=>actor.id===id);
    if(!entry)return;
    enqueue(entry.label,async()=>{
      const response=await fetch('/stage-models/'+encodeURIComponent(entry.id));
      if(!response.ok)throw Error('无法读取该造型，请重新打开角色图鉴');
      return response.arrayBuffer();
    },{kind:'catalog',id:String(entry.id),label:entry.label,sourceName:entry.sourceName||''});
  }});
  void readActorCatalog();
};
element('openLibrary').disabled=false;
element('files').onchange = async event=>{
  const files=[...event.target.files]; event.target.value='';
  if (localRelinkRequest) {
    const request=localRelinkRequest; localRelinkRequest=null;
    try {
      const supplied=new Map();
      for (const file of files) { const bytes=await file.arrayBuffer(); const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join(''); supplied.set(hash,{bytes,name:file.name}); }
      const resolved=request.refs.map(ref=>{const hit=supplied.get(ref.sha256); if(!hit || hit.bytes.byteLength!==ref.size) throw Error('未找到匹配文件 '+ref.name+'（需 SHA-256 '+ref.sha256+'）'); return {...ref,buffer:hit.bytes,name:hit.name};});
      resolved.forEach(({buffer,...ref})=>localAssetBuffers.set(ref.sha256,{buffer,name:ref.name,ref}));
      request.resolve(resolved);
    } catch(error) { request.reject(error); }
    return;
  }
  for (const file of files) {
    const ref={kind:'local',name:file.name,size:file.size,lastModified:file.lastModified};
    enqueue(file.name,async()=>{const bytes=await file.arrayBuffer(); ref.sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join(''); localAssetBuffers.set(ref.sha256,{buffer:bytes,name:file.name,ref}); return bytes;},ref);
  }
};
function scenePayload() {
  return {schema:SCHEMA,version:SCENE_VERSION,createdAt:new Date().toISOString(),
    grid:!!element('grid').checked,selected:picker.value||null,
    camera:{position:camera.position.toArray(),target:orbit.target.toArray(),fov:camera.fov},
    objects:[...rows.values()].map(row=>({id:row.id,name:row.name,asset:row.assetRef||{kind:'unknown',name:row.name},pose:readPose(row),clip:row.clip,time:clipPosition(row)}))};
}
function validateScene(data) {
  if (!data || data.schema!==SCHEMA || data.version!==SCENE_VERSION) throw Error('仅支持 ani002-free-stage v1 场景');
  if (!Array.isArray(data.objects) || data.objects.length>100) throw Error('场景对象数量无效');
  finiteArray(data.camera?.position,3,'相机位置'); finiteArray(data.camera?.target,3,'相机目标');
  if (!Number.isFinite(data.camera.fov) || data.camera.fov<10 || data.camera.fov>120) throw Error('相机视角无效');
  const ids=new Set();
  data.objects.forEach((item,index)=>{
    if (!item || typeof item.name!=='string' || !item.asset || !['catalog','local'].includes(item.asset.kind)) throw Error('第 '+(index+1)+' 个对象资源无效');
    if (typeof item.id!=='string' || !/^[\w-]{1,80}$/.test(item.id) || ids.has(item.id))
      throw Error('第 '+(index+1)+' 个对象编号缺失或重复');
    ids.add(item.id);
    try {normalizeStagePose(item.pose);}
    catch {throw Error('第 '+(index+1)+' 个对象摆位无效');}
    if (!Number.isInteger(item.clip) || item.clip < -1 || !Number.isFinite(item.time) || item.time<0) throw Error('第 '+(index+1)+' 个对象动作时间无效');
    if (item.asset.kind==='catalog' && !String(item.asset.id||'')) throw Error('第 '+(index+1)+' 个角色缺少稳定 ID');
    if (item.asset.kind==='local' && (!String(item.asset.sha256||'').match(/^[a-f0-9]{64}$/i) || !Number.isFinite(item.asset.size))) throw Error('第 '+(index+1)+' 个本机 GLB 缺少稳定哈希');
  });
  return data;
}
function downloadScene() {
  const blob=new Blob([JSON.stringify(scenePayload(),null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob), link=document.createElement('a');
  link.href=url; link.download='ani002-free-stage-'+new Date().toISOString().slice(0,10)+'.json';
  link.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); report('场景 JSON 已下载');
}
const sceneSavesDialog = element('sceneSavesDialog');
const sceneSavesList = element('sceneSavesList');
const sceneSaveName = element('sceneSaveName');
const currentSceneSave = element('currentSceneSave');
const sceneSavesStatus = element('sceneSavesStatus');
const updateNamedSceneButton = element('updateNamedScene');
let currentNamedScene = null;
let savedSceneKey = null;
function sceneShape(data) {
  return {schema:data.schema,version:data.version,grid:!!data.grid,selected:data.selected||null,
    camera:data.camera,objects:(data.objects||[]).map(item=>({id:item.id,name:item.name,asset:item.asset,
      pose:normalizeStagePose(item.pose),clip:item.clip})).sort((a,b)=>a.id.localeCompare(b.id))};
}
function stableSceneKey(data) { return JSON.stringify(sceneShape(data)); }
function sceneDirty() { return savedSceneKey !== null && stableSceneKey(scenePayload()) !== savedSceneKey; }
function setNamedScene(name, etag, data=scenePayload()) {
  currentNamedScene=name ? {name,etag:etag||''} : null;
  savedSceneKey=stableSceneKey(data);
  currentSceneSave.textContent='当前 · '+(name||'未命名舞台');
  updateNamedSceneButton.disabled=!currentNamedScene;
}
function setSceneSaveStatus(message, error=false) {
  sceneSavesStatus.textContent=message||'';
  sceneSavesStatus.style.color=error?'#a33b35':'';
}
function validatedSceneName(value) {
  const original=String(value ?? '');
  const name=original.trim();
  if(!name) throw Error('请先填写存档名称。');
  if(name!==original) throw Error('存档名称不能带首尾空格，请修改后再保存。');
  if(name.length>60) throw Error('存档名称不能超过 60 个字符。');
  return name;
}
async function readNamedScenes() {
  const response = await fetch('/api/free-stage-scenes', {cache:'no-store'});
  if (!response.ok) throw Error('无法读取自由舞台存档。');
  return (await response.json()).layouts || [];
}
function drawNamedScenes(rows) {
  sceneSavesList.replaceChildren();
  if (!rows.length) { const empty=document.createElement('span'); empty.className='hint'; empty.textContent='还没有命名存档。'; sceneSavesList.append(empty); return; }
  for (const row of rows) {
    const line=document.createElement('div'); line.className='save-row'; line.setAttribute('role','listitem');
    const label=document.createElement('span'); label.textContent=row.name;
    const button=document.createElement('button'); button.type='button'; button.textContent='打开';
    button.setAttribute('aria-label','打开存档 · '+row.name);
    if(currentNamedScene?.name===row.name) {
      line.setAttribute('aria-current','true');
      label.textContent+=' · 当前';
    }
    button.onclick=async()=>{
      if(sceneDirty() && !window.confirm('当前自由舞台有未保存改动。确定要切换存档吗？')) return;
      button.disabled=true;
      setSceneSaveStatus('正在打开「'+row.name+'」…');
      try {
        const response=await fetch('/api/free-stage-scenes/'+encodeURIComponent(row.name),{cache:'no-store'});
        if(!response.ok) throw Error('存档读取失败。');
        const data=await response.json(); await loadScene(data);
        setNamedScene(row.name,response.headers.get('ETag'),data); sceneSavesDialog.close(); report('已打开自由舞台存档：'+row.name);
      } catch(error) { setSceneSaveStatus(error.message,true); report(error.message); button.disabled=false; }
    };
    line.append(label,button); sceneSavesList.append(line);
  }
}
async function openNamedScenes() {
  sceneSavesDialog.showModal();
  setSceneSaveStatus('正在读取存档…'); sceneSavesList.replaceChildren();
  try { drawNamedScenes(await readNamedScenes()); setSceneSaveStatus(''); }
  catch(error) { setSceneSaveStatus(error.message,true); sceneSavesList.textContent='读取失败，请稍后重试。'; report(error.message); }
}
async function saveNamedScene() {
  const name=validatedSceneName(sceneSaveName.value);
  setSceneSaveStatus('正在另存为「'+name+'」…');
  const response=await fetch('/api/free-stage-scenes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,layout:scenePayload()})});
  const result=await response.json().catch(()=>({}));
  if(response.status===409) throw Error('这个存档名称已经存在，请换一个名称。');
  if(!response.ok) throw Error(result.error||'存档保存失败。');
  sceneSaveName.value=''; setNamedScene(name,response.headers.get('ETag'));
  try {
    drawNamedScenes(await readNamedScenes());
    setSceneSaveStatus('已另存为「'+name+'」。');
    report('已保存自由舞台存档：'+name);
  } catch(error) {
    setSceneSaveStatus('已另存为「'+name+'」，但存档列表刷新失败，请稍后重试。');
    report('已保存自由舞台存档：'+name+'；列表刷新失败 · '+error.message);
  }
}
async function updateNamedScene() {
  if(!currentNamedScene) { setSceneSaveStatus('请先打开一个命名存档。',true); return; }
  setSceneSaveStatus('正在更新「'+currentNamedScene.name+'」…'); updateNamedSceneButton.disabled=true;
  try {
    const headers={'Content-Type':'application/json'};
    if(currentNamedScene.etag) headers['If-Match']=currentNamedScene.etag;
    const response=await fetch('/api/free-stage-scenes/'+encodeURIComponent(currentNamedScene.name),{method:'PUT',headers,body:JSON.stringify(scenePayload())});
    const result=await response.json().catch(()=>({}));
    if(response.status===412) throw Error('存档已在其他窗口更新，请重新打开后再保存。');
    if(!response.ok) throw Error(result.error||'存档更新失败。');
    currentNamedScene.etag=response.headers.get('ETag')||currentNamedScene.etag;
    savedSceneKey=stableSceneKey(scenePayload()); setSceneSaveStatus('已更新当前存档。'); report('已更新自由舞台存档：'+currentNamedScene.name);
  } catch(error) { setSceneSaveStatus(error.message,true); report(error.message); }
  finally { updateNamedSceneButton.disabled=!currentNamedScene; }
}
element('sceneSaves').onclick=openNamedScenes;
 element('sceneSaves').disabled=false;
element('closeSceneSaves').onclick=()=>sceneSavesDialog.close();
element('saveNamedScene').onclick=()=>saveNamedScene().catch(error=>{setSceneSaveStatus(error.message,true);report(error.message);});
updateNamedSceneButton.onclick=()=>updateNamedScene();
function clearScene() {
  cancelDrag();
  [...rows.values()].forEach(dispose); rows.clear(); picker.replaceChildren(); poseHistory.length=0; serial=0; updateInspector();
}
function requestLocalFiles(refs) {
  return new Promise((resolve,reject)=>{ localRelinkRequest={refs,resolve,reject}; report('请选择 '+refs.length+' 个本机 GLB 以重新关联场景'); element('files').click(); });
}
async function loadScene(data) {
  validateScene(data);
  const localRefs=data.objects.filter(item=>item.asset.kind==='local').map(item=>item.asset);
  const missing=[...new Map(localRefs.filter(ref=>!localAssetBuffers.has(ref.sha256))
    .map(ref=>[ref.sha256,ref])).values()];
  if (missing.length) await requestLocalFiles(missing);
  const candidates=[];
  try {
    for (const item of data.objects) {
      let buffer;
      if (item.asset.kind==='local') {
        buffer=localAssetBuffers.get(item.asset.sha256)?.buffer;
        if (!buffer || buffer.byteLength!==item.asset.size) throw Error('缺少匹配的本机 GLB '+item.asset.name);
      } else {
        const response=await fetch('/stage-models/'+encodeURIComponent(item.asset.id));
        if (!response.ok) throw Error('无法读取角色 '+item.asset.id);
        buffer=await response.arrayBuffer();
      }
      const row=await buildRow(buffer,item.name,item.asset,item.id);
      candidates.push(row);
      if (item.clip>=row.clips.length) throw Error('角色 '+item.name+' 的动作编号不存在');
      writeStagePose(row.root,normalizeStagePose(item.pose));
      startClip(row,item.clip);
      row.mixer.setTime(item.time);
    }
  } catch(error) { candidates.forEach(dispose); throw error; }
  clearScene(); commitRows(candidates,false);
  if(rows.has(data.selected)){picker.value=data.selected;updateInspector();}
  element('grid').checked=!!data.grid; grid.visible=!!data.grid;
  camera.position.fromArray(data.camera.position); orbit.target.fromArray(data.camera.target); camera.fov=data.camera.fov; camera.updateProjectionMatrix(); orbit.update(); refresh();
  report('已打开场景：'+data.objects.length+' 个对象');
}
element('files').addEventListener('cancel',()=>{
  if(!localRelinkRequest)return;
  const request=localRelinkRequest;
  localRelinkRequest=null;
  request.reject(Error('已取消重新关联'));
});
element('saveScene').onclick=downloadScene;
element('sceneFile').onchange=async event=>{
  const file=event.target.files[0]; event.target.value=''; if(!file)return;
  try { const data=JSON.parse(await file.text()); await loadScene(data); setNamedScene(null,'',data); } catch(error) { report('打开失败 · '+error.message); }
};
picker.onchange = ()=>{cancelDrag(); updateInspector();};
const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pressed, drag;
const activeTouches = new Set();
let multipleTouches = false;
function finishPointer(event) {
  activeTouches.delete(event.pointerId);
  if (!activeTouches.size) multipleTouches = false;
}
function cancelDrag() {
  gizmo.cancel();
  if (drag && rows.has(drag.row.id)) applyTransform(drag.row.id,drag.before);
  const pointerId=drag?.pointer;
  drag=null;
  if (pointerId!==undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  pressed=null;
}
for (const id of ['edit','roam']) element(id).addEventListener('click',cancelDrag);
window.addEventListener('blur',()=>{cancelDrag();activeTouches.clear();multipleTouches=false;});
function aim(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.set(2*(event.clientX-rect.left)/rect.width-1, 1-2*(event.clientY-rect.top)/rect.height);
  ray.setFromCamera(pointer,camera);
}
function pick(event) {
  aim(event);
  const roots = [...rows.values()].map(row=>row.root);
  const hit = ray.intersectObjects(roots,true)[0];
  let node = hit?.object;
  while (node && !rows.has(node.userData.freeStageId)) node=node.parent;
  if (!node) return null;
  picker.value=node.userData.freeStageId;
  updateInspector();
  return {row:current(),point:hit.point};
}
element('touchMove').onchange=event=>{document.body.dataset.draggingTool=event.target.checked?'on':'off';};
canvas.addEventListener('pointerdown',event=>{
  if (gizmo.dragging) {event.stopImmediatePropagation(); return;}
  if(touch.isRoaming()) return;
  if(event.pointerType==='touch') {
    activeTouches.add(event.pointerId);
    if(activeTouches.size>1) {
      multipleTouches=true;
      pressed=null;
      if (drag) event.stopImmediatePropagation();
      return;
    }
  }
  if (event.button!==0 || !event.isPrimary) return;
  pressed = [event.clientX,event.clientY];
  const moveSelected=touch.wantsMove(event) && current();
  if(!event.shiftKey && !moveSelected) return;
  let hit;
  if (moveSelected) {
    // Give the touch tool the whole viewport as a target, including empty floor.
    aim(event);
    const plane=new THREE.Plane(new THREE.Vector3(0,1,0),-moveSelected.root.position.y);
    const point=ray.ray.intersectPlane(plane,new THREE.Vector3());
    if(point) hit={row:moveSelected,point};
  } else hit=pick(event);
  if(!hit) return;
  touch.stop();
  drag={row:hit.row, before:readPose(hit.row), offset:hit.row.root.position.clone().sub(hit.point),
    plane:new THREE.Plane(new THREE.Vector3(0,1,0),-hit.point.y), pointer:event.pointerId};
  canvas.setPointerCapture(event.pointerId);
  event.stopImmediatePropagation();
},true);
canvas.addEventListener('pointermove',event=>{
  if(drag?.pointer!==event.pointerId) return;
  aim(event);
  const point=ray.ray.intersectPlane(drag.plane,new THREE.Vector3());
  if(point) {
    point.add(drag.offset);
    applyTransform(drag.row.id,{tx:point.x,tz:point.z});
  }
  event.stopImmediatePropagation();
},true);
canvas.addEventListener('pointerup',event=>{
  if(touch.isRoaming()) {finishPointer(event);return;}
  if(drag?.pointer===event.pointerId) {
    rememberPose(drag.row,drag.before);
    drag=null;
    event.stopImmediatePropagation();
  } else if (!multipleTouches && pressed && event.button===0 && Math.hypot(event.clientX-pressed[0],event.clientY-pressed[1])<4) {
    pick(event);
  }
  pressed=null;
  finishPointer(event);
},true);
canvas.addEventListener('pointercancel',event=>{if(drag?.pointer===event.pointerId) cancelDrag();finishPointer(event);});
canvas.addEventListener('lostpointercapture',event=>{if(drag?.pointer===event.pointerId) cancelDrag();finishPointer(event);});
for (const id of transforms) element(id).onchange = event=>{
  if (!current()) return;
  try {setTransform(picker.value,{[id]:event.target.valueAsNumber});}
  catch(error){updateInspector();report(error.message);}
};
element('clip').onchange = e=>play(picker.value,Number(e.target.value));
element('remove').onclick = ()=>{
  const row=current();
  if (!row) return;
  cancelDrag();
  dispose(row);
  rows.delete(row.id);
  for (let i=poseHistory.length-1; i>=0; i--) if(poseHistory[i].id===row.id) poseHistory.splice(i,1);
  element('undoPose').disabled=!poseHistory.length;
  picker.remove(picker.selectedIndex);
  if (picker.options.length) picker.selectedIndex = picker.options.length-1;
  updateInspector();
  report(rows.size?'已移出 '+row.name:'空场就绪');
  refresh();
};
element('focus').onclick = ()=>{if(current()) viewAll(bounds(current()));};
element('home').onclick = ()=>{
  const box=new THREE.Box3();
  for(const row of rows.values()) box.union(bounds(row));
  viewAll(box);
};
element('grid').onchange=e=>{grid.visible=e.target.checked;refresh();};
window.addEventListener('keydown',event=>{
  if(event.code==='KeyF' && !event.ctrlKey && !event.metaKey && !event.target.closest('input,select,textarea,button')) element('focus').click();
});
// UI and future adapters can address exactly the same loaded instances; no network listener.
window.aniFreeStage = Object.freeze({
  inspect:()=>({objects:[...rows.values()].map(r=>({id:r.id,name:r.name,...readPose(r),clip:r.clip,time:clipPosition(r)})),
    camera:camera.position.toArray(),target:orbit.target.toArray(),fov:camera.fov}),
  setTransform, play,
});
camera.position.set(4,3.2,5);
viewAll();
updateInspector();
report('空场就绪');
setNamedScene(null,'',scenePayload());
function renderFrame(now) {
  frameRequest=0;
  if(!stageVisible || document.hidden || graphicsLost) return;
  const dt=lastFrame ? Math.min(0.1,Math.max(0,(now-lastFrame)/1000)) : 0;
  lastFrame=now;
  gizmo.update(!touch.isRoaming());
  const animated = [...rows.values()].filter(row => row.clip >= 0 && (!row.nativeAction || row.nativeAction.isRunning()));
  if (animated.length) {
    pendingMotionTime += dt;
    const due = nextMotionAt || now;
    if (!lowRender || now + 1 >= due) {
      for (const row of animated) row.mixer.update(pendingMotionTime);
      pendingMotionTime = 0;
      nextMotionAt = lowRender ? (now >= due + LOW_POWER_INTERVAL ? now : due) + LOW_POWER_INTERVAL : 0;
    }
  } else {
    pendingMotionTime = 0;
    nextMotionAt = 0;
  }
  renderer.render(scene,camera);
  if(animated.length) refresh();
  if(!frameRequest) lastFrame=0;
}
function stopDrawing() {
  touch.stop();
  cancelDrag();
  cancelAnimationFrame(frameRequest);
  frameRequest=0;
  lastFrame=0;
  nextMotionAt=0;
  pendingMotionTime=0;
}
canvas.addEventListener('webglcontextlost',event=>{
  event.preventDefault();
  graphicsLost=true;
  stopDrawing();
  const notice=element('stageGraphics');
  notice.textContent='正在恢复 3D 画面，场景已保留。';
  notice.hidden=false;
});
canvas.addEventListener('webglcontextrestored',()=>{
  graphicsLost=false;
  element('stageGraphics').hidden=true;
  refresh();
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden) stopDrawing();
  else refresh();
});
window.addEventListener('message',event=>{
  if (event.source!==window.parent || !stageParentOrigin || event.origin!==stageParentOrigin) return;
  if (event.data?.channel==='ani002:stage-appearance:v1' && event.data.kind==='preferences') {
    applyRenderPreferences(event.data.preferences);
    return;
  }
  if (event.data?.type==='ba-asset-catalog-changed') {
    const revision=event.data.revision;
    if (Number.isSafeInteger(revision) && revision>assetCatalogRevision) {
      assetCatalogRevision=revision;
      if (libraryPicker.open) void readActorCatalog();
    }
    return;
  }
  if (event.data?.type==='ba-hub-visibility') {
    stageVisible=event.data.visible===true;
    if(stageVisible)refresh();else stopDrawing();
    return;
  }
  if (event.data?.type==='ba-import-free-stage') {
    loadScene(event.data.scene).then(()=>setNamedScene(null,'',event.data.scene)).catch(error=>report('导入失败 · '+error.message));
  }
});
if (window.parent!==window && stageParentOrigin) {
  window.parent.postMessage({type:'ba-free-stage-ready'},stageParentOrigin);
}
