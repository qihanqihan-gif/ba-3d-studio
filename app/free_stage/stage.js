import {easeFocus101,stopFocus101} from '/shared/object100.js';
import {clipDisplayLabel} from '/motion-labels.js';
import {fieldPlayback} from '/shared/field-walk.js';
import {desk58} from '/shared/desk58.js';
let desk=null;
import {hash48,title48,master48,keys48,ref48,assert48,apply48,change48} from '/shared/combo48.js';
import {bindFieldSkin} from '/shared/local-binding.js';
import {previewParts,groundPreview,previewText} from '/shared/preview43.js';
import {modelBytes,stageTransfer} from '/shared/load-progress.js';
import {fieldFace58,performanceLayers} from '/shared/face58.js';
import * as THREE from 'three';
import { OrbitControls } from '/vendor/OrbitControls.js';
import { GLTFLoader } from '/vendor/GLTFLoader.js';
import { repairHaloMaterials } from '/shared/halo-material.js';
import { installStageTouch } from './touch-stage.js';
import { bindStageTransform, normalizeStagePose, patchStagePose, readStagePose,
  stageTransformFields, writeStagePose } from '/shared/stage-transform.js';
import { bindDeviceInput, createLocalId } from '/shared/device-input.js';
import { createSpecialRigPlayback } from '/special-rig.js';
import {stageIslands91} from '/studio/props.js';
import { maskUnheldWeapon91 } from '/free-stage/stageprops91.js';
import { createGalleryPicker, describeForm } from '/gallery.js';
import { bindPickerButton, createOptionPicker, hidePickerSelect } from '/shared/asset-picker.js';
// Optional in-scene appearance trial. The stage remains usable if the shared
// experiment module is unavailable in an older mounted workbench.
let createFittingPanel84 = null;
let fittingPanel84 = null;
import('/shared/fitting-stage.js').then(module => {
  createFittingPanel84 = module.createFittingPanel;
  updateInspector?.();
}).catch(() => {});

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
const objectPreviewIcons=new Map();
const objectIconKey=(kind,id)=>kind+':'+String(id??'').replace(/^r11:/,'');
function refreshObjectPreviewOptions(){
  for(const option of picker.options){
    if(!option.value)continue;
    const row=rows.get(option.value);
    if(!row)continue;
    const kind=row.assetRef?.kind==='furniture'?'furniture':'actor';
    option.dataset.objectType=kind;
    option.dataset.objectLabel=row.name||option.textContent;
    const assetId=row.assetRef?.kind==='local'?'local:'+String(row.assetRef.sha256||''):String(row.assetRef?.id||'');
    if(assetId)option.dataset.objectAssetId=assetId;else delete option.dataset.objectAssetId;
    const icon=objectPreviewIcons.get(objectIconKey(kind,row.assetRef?.id));
    if(icon)option.dataset.objectIcon=icon;else delete option.dataset.objectIcon;
  }
  picker.objectPreview100?.refresh();
}
let serial = 0, frameRequest = 0, lastFrame = 0;
let nextMotionAt = 0, pendingMotionTime = 0;
const LOW_POWER_INTERVAL = 1000 / 30;
const timelineState = {active:false,playing:false,time:0,duration:0};
let graphicsLost = false, stageVisible = true;
function refresh() {
  if (!frameRequest && stageVisible && !document.hidden && !graphicsLost) frameRequest=requestAnimationFrame(renderFrame);
}
const touch = installStageTouch({THREE,camera,orbit,canvas,refresh,isBlocked:()=>Boolean(drag || gizmo.dragging)});
const poseHistory = [];
function labelTools(){
  element('toolsToggle').textContent=document.body.dataset.tools==='open'?'收起':document.body.dataset.stageEmpty==='yes'?'添加对象':'工具';
}
function toggleTools(open) {
  document.body.dataset.tools = open ? 'open' : 'closed';
  element('toolsToggle').setAttribute('aria-expanded',String(open));labelTools();
  fittingPanel84?.refresh();
}
element('toolsToggle').onclick = ()=>toggleTools(document.body.dataset.tools!=='open');
element('roam').addEventListener('click',()=>toggleTools(false));
orbit.addEventListener('change', refresh);
let demoFit43=null;
let sampleCamera59=null;
function samplePosition59(cam) {
  const ratio = camera.aspect > 0 ? Math.max(1, 1.57 / camera.aspect) : 1;
  return cam.position.map((v,i)=>cam.target[i]+(v-cam.target[i])*ratio);
}
function resizeViewport() {
  const {width,height} = viewport.getBoundingClientRect();
  if (!width || !height) return;
  const ratio=renderDpr();
  if (renderer.getPixelRatio()!==ratio) renderer.setPixelRatio(ratio);
  renderer.setSize(width, height, false);
  const aspectChanged=Math.abs(camera.aspect-width/height)>.001;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  // Only reframe an untouched, unsaved demo. A player's camera and restored scenes take priority.
  if(aspectChanged && demoFit43 && lastDemo && !currentNamedScene && stableSceneKey(scenePayload())===lastDemo) {
    const clean=savedSceneKey===lastDemo;
    fitDemo(demoFit43);
    lastDemo=stableSceneKey(scenePayload());
    if(clean)savedSceneKey=lastDemo;
  }
  // Closing the tools panel can double viewport height. Only adjust a pristine preset.
  if(aspectChanged && sampleCamera59 && !currentNamedScene) {
    if(stableSceneKey(scenePayload())===sampleCamera59.key){
      camera.position.fromArray(samplePosition59(sampleCamera59));
      orbit.update();
      savedSceneKey=sampleCamera59.key=stableSceneKey(scenePayload());
    }else sampleCamera59=null;
  }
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
function fittingCurrent84() {
  const row=current();
  if(!row || !row.root || row.assetRef?.kind==='furniture') return null;
  const assetId=String(row.assetRef?.id || '').replace(/^r11:/,'');
  if(!assetId) return null;
  return {key:row.id,id:assetId,ordinal:Number(picker.selectedOptions[0]?.dataset.baseLabel?.split(' · ')[0])||[...rows.keys()].indexOf(row.id)+1,label:row.name||assetId,root:row.gltf?.scene||row.root,
    clip:row.clip>=0 ? (row.clips[row.clip]?.name || '') : ''};
}
function outfitLabel(row) {
  return row ? fittingPanel84?.suffix(row.id,String(row.assetRef?.id||'').replace(/^r11:/,''))||'' : '';
}
function updateOutfitLabels(){
  for(const option of picker.options){
    if(option.dataset.baseLabel)option.text=option.dataset.baseLabel+outfitLabel(rows.get(option.value));
  }
  refreshQuickStage();
  refresh();
}
function refreshFittingPanel84() {
  const host=element('fittingStage');
  if(!host) return;
  if(!createFittingPanel84) return;
  try {
    if(!fittingPanel84) fittingPanel84=createFittingPanel84({host,shortcut:element('quickFitting'),quickDetail:element('quickDetail'),scene:'自由舞台',current:fittingCurrent84,changed:updateOutfitLabels});
    fittingPanel84.refresh?.();
    host.toggleAttribute('data-assembled',!!current()?.gltf?.parser.json.asset?.extras?.assembly46);
  } catch(error) { /* keep the scene usable if an optional panel fails */ }
}
function report(message) {
  element('status').textContent=message;
  const problem=message?.includes('去素材库检查');
  if(problem){
    element('packMessage').textContent=message;
    element('statusCheckPack').hidden=false;
    element('packAlert').hidden=false;
  }else if(message?.includes('已打开')||message?.includes('已载入'))element('packAlert').hidden=true;
}
element('closePackAlert').onclick=()=>{element('packAlert').hidden=true;};
for(const id of ['statusCheckPack','sceneSavesStatusCheckPack'])element(id).onclick=()=>{
  if(element('sceneSavesDialog').open)element('sceneSavesDialog').close();
  element('packAlert').hidden=true;
  if(window.parent===window)window.open('/stages#assets','_blank','noopener');
  else window.parent.postMessage({type:'ba-check-field-module'},location.origin);
};
const timelineRange = element('timelineRange');
const timelineTime = element('timelineTime');
const timelineFieldset = element('timeline');
const timelineDelay = element('timelineDelay');
const currentObjectLabel = element('currentObject');
const timelineDelayLabel = element('timelineDelayLabel');
function rowDelay(row) { return Math.max(0, Number(row.startDelay) || 0); }
function playableDuration(row) {
  const seconds = row.clips[row.clip]?.duration;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}
function rowDuration(row) {
  const seconds = playableDuration(row);
  return seconds ? rowDelay(row) + seconds : 0;
}
function updateTimelineBounds() {
  const row=current();
  const count=rows.size;
  document.body.dataset.stageEmpty = count ? 'no' : 'yes';labelTools();
  picker.disabled=!count;
  currentObjectLabel.textContent=count ? '当前对象 '+(picker.selectedIndex+1)+' / '+count : '当前对象';
  timelineDelayLabel.textContent=row ? row.name+' · 起播延迟（秒）' : '当前对象起播延迟（秒）';
  timelineState.duration = Math.max(0, ...[...rows.values()].map(rowDuration));
  timelineState.time = Math.min(timelineState.time, timelineState.duration);
  timelineRange.max = String(timelineState.duration);
  timelineRange.value = String(timelineState.time);
  timelineFieldset.disabled = timelineState.duration <= 0;
  // Delay belongs to the selected time-based clip, play controls belong to the scene.
  const canDelay = Boolean(row && playableDuration(row));
  timelineDelay.disabled = !canDelay;
  timelineDelay.closest('label').hidden = !canDelay;
  const hint = timelineFieldset.querySelector('.hint');
  hint.hidden = !canDelay && timelineState.duration > 0;
  if (!hint.hidden) {
    hint.textContent = canDelay ? '等待时显示首帧，动作结束后保持尾帧。'
      : [...rows.values()].some(r=>r.clips.some(c=>c.duration>0))
        ? '给对象选择有时长的动作后，就能播放全场。' : '添加带动作的角色或模型后，就能排演。';
  }
  timelineDelay.value = row ? String(rowDelay(row)) : '0';
  timelineTime.value = `${timelineState.time.toFixed(2)} / ${timelineState.duration.toFixed(2)} s`;
  timelineTime.textContent = timelineTime.value;
}
function applyTimelineTime(time, schedule=true) {
  timelineState.time = Math.max(0, Math.min(Number(time) || 0, timelineState.duration));
  for (const row of rows.values()) {
    const clipDuration = playableDuration(row);
    if (row.clip >= 0 && clipDuration > 0) {
      const localTime = timelineState.time - rowDelay(row);
      const action=row.nativeAction || row.mixer.clipAction(row.clips[row.clip]);
      // Unified rehearsal samples every selected clip once. This preserves
      // R19's tail-pose convention; ordinary single-object playback keeps
      // the native LoopRepeat/LoopOnce rule configured by startClip().
      action.setLoop(THREE.LoopOnce,1);
      action.clampWhenFinished=true;
      if (localTime <= 0) {
        action.enabled=true;
        action.reset();
        action.paused=true;
        row.mixer.setTime(0);
        continue;
      }
      // A backward seek must wake a clamped action.
      action.enabled=true;
      action.paused=false;
      row.mixer.setTime(Math.min(localTime,clipDuration));
    }
  }
  timelineRange.value = String(timelineState.time);
  timelineTime.value = `${timelineState.time.toFixed(2)} / ${timelineState.duration.toFixed(2)} s`;
  timelineTime.textContent = timelineTime.value;
  if (schedule) refresh();
}
function setDelay(id,seconds) {
  const row=byId(id);
  if(!Number.isFinite(seconds)||seconds<0||seconds>3600)throw Error('动作延迟需在 0 到 3600 秒之间');
  row.startDelay=seconds;
  updateTimelineBounds();
  // Editing a start point while in independent playback enters paused
  // rehearsal so every object shows its correct pose at the playhead.
  if(!timelineState.active){
    timelineState.active=true;
    timelineState.playing=false;
  }
  applyTimelineTime(timelineState.time);
  return rowDelay(row);
}
function beginTimeline({restart=false}={}) {
  updateTimelineBounds();
  if(timelineState.duration<=0)return;
  if (restart || timelineState.time >= timelineState.duration) applyTimelineTime(0);
  timelineState.active = true;
  timelineState.playing = true;
  for (const row of rows.values()) if (playableDuration(row)) row.mixer.clipAction(row.clips[row.clip]).play();
  refresh();
}
function pauseTimeline() {
  if(!timelineState.active){
    const row=current();
    const seconds=row&&row.clip>=0?rowDelay(row)+row.mixer.clipAction(row.clips[row.clip]).time:0;
    applyTimelineTime(seconds);
  }
  timelineState.active=true;timelineState.playing=false;refresh();
}
function restartTimeline() { applyTimelineTime(0); beginTimeline(); }
const SCHEMA = 'ani002-free-stage';
const SCENE_VERSION = 1;
const stageParentOrigin = (()=>{try{return document.referrer ? new URL(document.referrer).origin : '';}catch{return '';}})();
function finiteArray(value, length, label) {
  if (!Array.isArray(value) || value.length !== length || !value.every(Number.isFinite)) throw Error(label+' 数据无效');
  return value;
}
function viewAll(box,focusRow=null) {
  stopFocus101();
  const sphere = box && !box.isEmpty() ? box.getBoundingSphere(new THREE.Sphere()) : null;
  const center = sphere?.center ?? new THREE.Vector3();
  const radius = Math.max(0.1, sphere?.radius ?? 3);
  const direction = camera.position.clone().sub(orbit.target);
  if (!direction.lengthSq()) direction.set(1,0.8,1.25);
  const halfAngle = THREE.MathUtils.degToRad(camera.fov/2);
  const angle = Math.min(halfAngle, Math.atan(Math.tan(halfAngle) * camera.aspect));
  const dest=center.clone().addScaledVector(direction.normalize(), radius * 1.15 / Math.sin(angle));
  camera.far = Math.max(5000, radius * 100);
  camera.updateProjectionMatrix();
  const eye=camera.position.clone(),origin=orbit.target.clone();
  const move=t=>{
    camera.position.lerpVectors(eye,dest,t);
    orbit.target.lerpVectors(origin,center,t);
    orbit.update();refresh();
  };
  if(focusRow)easeFocus101(move,()=>current()===focusRow);
  else move(1);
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
// Shared by the inspector and the optional local rehearsal adapter. No
// permanent scene changes, network access, mesh vertices or file paths.
const bonePanel=element('bonePanel'), bonePicker=element('bonePicker');
const rigCache=new WeakMap();
function rigOf(row){
  if(rigCache.has(row))return rigCache.get(row);
  const entries=[];
  row.root.traverse(node=>{if(node.isBone)entries.push(node)});
  rigCache.set(row,entries);
  return entries;
}
function listBones(id){
  return rigOf(byId(id)).map((n,index)=>({index,name:n.name}));
}
const keyOfBone=s=>s.toLowerCase().replace(/[\s_.:-]/g,'');
const majorBones=new Map([['head','头部'],['neck','颈部'],['pelvis','骨盆'],['lhand','左手'],['rhand','右手'],['lfoot','左脚'],['rfoot','右脚'],['lthigh','左大腿'],['rthigh','右大腿']]);
const shortBone=n=>keyOfBone(n.name).replace(/^bip001/,'');
function inspectBones(id, requests=null){
  const row=byId(id),nodes=rigOf(row);
  const keys=requests??nodes.flatMap((n,i)=>majorBones.has(shortBone(n))?[i]:[]).slice(0,32);
  if(!Array.isArray(keys)||keys.length>32)throw Error('一次最多读取 32 个骨骼');
  row.root.updateWorldMatrix(true,false);
  const inverse=row.root.matrixWorld.clone().invert();
  const point=new THREE.Vector3();
  const bones=keys.map(key=>{
    if(typeof key!=='string'&&!Number.isInteger(key))throw Error('需要骨骼索引或名称');
    let index=key;
    if(typeof key==='string'){
      if(!key.trim()||key.length>256)throw Error('骨骼名为空或过长');
      const matches=[];
      nodes.forEach((n,i)=>{if(keyOfBone(n.name)===keyOfBone(key))matches.push(i)});
      if(matches.length>1)return {key,error:'ambiguous',indices:matches.slice(0,32)};
      index=matches[0];
    }
    const n=nodes[index];
    if(!n)return {key,error:'missing'};
    n.getWorldPosition(point);
    const world=point.toArray(), local=point.applyMatrix4(inverse).toArray();
    if(!world.concat(local).every(Number.isFinite))return {key,error:'invalid'};
    return {index,name:n.name,world,local};
  });
  const action=row.clip<0?null:row.nativeAction||row.mixer.existingAction(row.clips[row.clip]);
  return {id,clip:row.clip,clipTime:action?.time??0,timelineTime:timelineState.active?timelineState.time:null,
    unit:'m',localFrame:'object root',boneCount:nodes.length,bones};
}
function focusBone(id,index){
  const b=inspectBones(id,[index]).bones[0];
  if(!b?.world)throw Error('所选骨骼位置不可用');
  const offset=camera.position.clone().sub(orbit.target);
  orbit.target.fromArray(b.world);
  camera.position.copy(orbit.target).add(offset);
  orbit.update();
  refresh();
  return b.world;
}
function syncBoneList(row){
  if(!bonePanel.open)return;
  const nodes=row?rigOf(row):[];
  const preferred=bonePicker.selectedOptions[0]?.dataset.name;
  const options=nodes.map((n,index)=>{
    const label=majorBones.get(shortBone(n));
    const option=new Option((label?label+' · ':'')+(n.name||'未命名')+'  #'+index,String(index));
    option.dataset.name=n.name;
    return option;
  });
  bonePicker.replaceChildren(...options);
  bonePicker.disabled=element('boneFocus').disabled=!nodes.length;
  let chosen=preferred?nodes.findIndex(n=>n.name===preferred):-1;
  if(chosen<0)chosen=nodes.findIndex(n=>shortBone(n)==='head');
  if(nodes.length)bonePicker.value=String(Math.max(0,chosen));
  readBonePanel();
}
function readBonePanel(){
  if(!bonePanel.open)return;
  const row=current(),out=element('boneCoords');
  if(!row||bonePicker.disabled){out.textContent=row?'此对象没有可读骨骼。':'请先放入带骨骼的对象。';return;}
  const data=inspectBones(row.id,[Number(bonePicker.value)]),b=data.bones[0];
  out.textContent=b.world?'X '+b.world[0].toFixed(3)+'   Y '+b.world[1].toFixed(3)+'   Z '+b.world[2].toFixed(3)+' m':'当前骨骼位置不可用';
}
bonePicker.onchange=readBonePanel;
bonePanel.ontoggle=()=>syncBoneList(current());
element('boneFocus').onclick=()=>{
  try{focusBone(current().id,Number(bonePicker.value));}
  catch(e){report(e.message);}
};

function previewNotes43(){
  const towers=[...rows.values()].filter(row=>row.assetRef?.jp42?.group==='G10');
  element('tower43-option').hidden=!towers.length;
  const note=element('material43'), currentMeta=jp42Index.get(current()?.assetRef?.id)??current()?.assetRef?.jp42;
  note.textContent=previewText(currentMeta,element('tower43').checked,current()?.clip);
  note.hidden=!note.textContent;
}
element('tower43').onchange=()=>{
  const check=element('tower43').checked;
  for(const row of rows.values())if(row.assetRef?.jp42?.group==='G10')groundPreview(row.root,check);
  previewNotes43();
  refresh();
};

function refreshQuickStage(){
  const row=current(),text=element('quickActor');
  element('quickStage').hidden=!rows.size;
  const pos=row?[...rows.values()].indexOf(row)+1:0;
  const actor=row?.name?.replace(/ · 关卡原件/,'')||'选择对象';
  const action=row?.clips.length?element('clip').selectedOptions[0]?.text:'';
  text.textContent=(row?'当前对象 ':'未选择对象 · ')+pos+' / '+rows.size+' · '+actor+outfitLabel(row)+(action?' · '+action:'')+' ▾';
  text.title='打开当前对象详情';
}
element('quickActor').onclick=()=>{
  toggleTools(true);
  if(picker.objectPreview100)picker.objectPreview100.focus();
  else picker.focus({preventScroll:true});
  element('tools').scrollTop=0;
};
element('quickHome').onclick=()=>element('home').click();
let capture, captureFailed=false;
function refreshCapture() {
  element('stageCapture').hidden=(!capture && !captureFailed) || !rows.size;
  capture?.refresh();
}
import('/stage-export.js').then(({installCanvasCapture})=>{
  capture=installCanvasCapture(canvas,element('captureActions'),{
    ready:()=>rows.size>0 && !graphicsLost,
    draw:()=>renderer.render(scene,camera),refresh
  });
  refreshCapture();
}).catch(error=>{
  console.warn('舞台录制工具未载入',error);
  captureFailed=true;
  element('stageCapture').textContent='录制工具未载入，请刷新或检查程序文件。';
  refreshCapture();
});

let lastInspectedRow;
function updateInspector() {
  desk?.refresh();
  if(!rows.size)capture?.stop();
  refreshCapture();
  for(const id of ['fieldShow','weaponShow','localShow','originalShow'])element(id).hidden=rows.size!==0 || !element(id).dataset.ready;
  previewNotes43();
  const row = current();
  if(row!==lastInspectedRow){
    lastInspectedRow=row;
    const group=row?.assetRef?.jp42?.group, select=element('jp42Group');
    if(group && [...select.options].some(o=>o.value===group))select.value=group;
  }
  syncBoneList(row);
  updateTimelineBounds();
  refresh();
  element('touchMove').disabled = !row;
  if(!row) element('touchMove').checked = false;
  document.body.dataset.draggingTool=element('touchMove').checked?'on':'off';
  for (const id of ['focus','remove','transform']) element(id).disabled = !row;
  const clips = element('clip');
  clips.replaceChildren();
  clips.disabled = !row?.clips.length;
  if (!row) {clipTrigger.refresh();refreshQuickStage();refreshFittingPanel84();return;}
  displayPose(row);
  if(row.clips.length) clips.add(new Option('静止','-1'));
  row.clips.forEach((c,i)=>{
    const option=new Option((jp42Index.get(row.assetRef?.id)?.clips[i]?.label || clipDisplayLabel(c) || '片段 '+(i+1)) + (c.duration === 0 ? '（单帧姿势）' : ''),String(i));
    option.dataset.index='#'+i;option.dataset.search=c.name||'';
    option.dataset.duration=Number.isFinite(c.duration)?c.duration.toFixed(2)+' s':'';
    clips.add(option);
  });
  clips.value = String(row.clip);
  clipTrigger.refresh();refreshQuickStage();
  refreshFittingPanel84();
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
  row.localSkin?.restore();row.localSkin=null;
  const code=row.assetRef?.id,meta=row.assetRef?.jp42 && jp42Index.get(code);
  if(meta?.batch56 && meta.clips[index]?.local56)
    row.localSkin=bindFieldSkin(row.gltf.scene,code,row.clips[index].name);
  row.clip = index;
  row.islands91?.choose(index);
  row.held104?.choose(index>=0 && index<row.gltf.animations.length?row.clips[index]?.name:null);
  previewParts(row.root,meta,index);
  row.layers?.(row.clips[index]?.name);
  if(row.hiddenParts48)apply48(row.gltf.scene,row.hiddenParts48);
  if(row.assetRef?.jp42)row.assetRef.jp42.clipId=jp42Index.get(row.assetRef.id).clips[index]?.id??null;
  row.nativeAction = null;
  if (index < 0) { updateTimelineBounds(); return; }
  const action = row.mixer.clipAction(row.clips[index]).reset();
  // A GLB may encode a held pose as a single key at t=0. LoopRepeat
  // would divide by zero on the first tick and corrupt saved clip times.
  if (!playableDuration(row)) {
    action.setLoop(THREE.LoopOnce,1);
    action.clampWhenFinished=true;
    action.paused=true;
    row.nativeAction=action;
    action.play();
    row.mixer.setTime(0);
    updateTimelineBounds();
    return;
  }
  action.setLoop(THREE.LoopRepeat,Infinity);
  action.clampWhenFinished=false;
  if (row.nativeRig?.rule(index)?.loop===false) {
    action.setLoop(THREE.LoopOnce,1);
    action.clampWhenFinished=true;
  }
  if (row.nativeRig) row.nativeAction=action;
  action.play();
  updateTimelineBounds();
}
function clipPosition(row) {
  if(row.assetRef?.jp42)return row.clip<0?0:row.mixer.clipAction(row.clips[row.clip]).time;
  return row.nativeAction?.time ?? row.mixer.time;
}
function play(id, index) {
  const row = byId(id);
  if (!Number.isInteger(index) || index < -1 || index >= row.clips.length) throw Error('动作编号无效');
  desk?.manual(row);
  const wasActive=timelineState.active, wasPlaying=timelineState.playing, oldTime=timelineState.time;
  startClip(row,index);
  if (wasActive) {
    timelineState.active=true;
    timelineState.playing=wasPlaying;
    updateTimelineBounds();
    applyTimelineTime(oldTime);
  } else {
    timelineState.active = false;
    timelineState.playing = false;
    timelineState.time=0;updateTimelineBounds();
  }
  if (row === current()) {
    element('clip').value = String(index);
    desk?.refresh();
    previewNotes43();
    clipTrigger.refresh();refreshQuickStage();
  }
  refresh();
}
function dispose(row) {
  row.tone104?.dispose();
  row.held104?.dispose();
  row.islands91?.dispose();
  row.stageProps91?.dispose?.();
  row.face58?.restore();
  row.localSkin?.restore();row.localSkin=null;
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
  const chunk=20+length;
  if (!json.buffers?.[0]?.uri && chunk+8<=buffer.byteLength && view.getUint32(chunk+4,true)===0x004e4942) {
    return new Uint8Array(buffer,chunk+8,view.getUint32(chunk,true));
  }
}
async function buildRow(buffer, name, assetRef = null, id = createLocalId()) {
  const bin=readHeader(buffer);
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url=>{
    if (/^(blob:|data:)/.test(url)) return url;
    throw Error('自包含模型无法读取外部资源');
  });
  const loader = new GLTFLoader(manager);
  // Register before the loader resolves extensions and caches materials.
  if (bin) loader.register(parser=>{
    repairHaloMaterials(parser.json,bin);
    return {name:'StudioHaloCompatibility'};
  });
  const gltf = await loader.parseAsync(buffer,'');
  const root = new THREE.Group();
  root.add(gltf.scene);
  root.userData.freeStageId = id;
  const row = {id, name, root, gltf, clips:gltf.animations.map(clip=>fieldPlayback(clip,assetRef?.jp42&&jp42Index.get(assetRef.id))), clip:-1, mixer:new THREE.AnimationMixer(gltf.scene), assetRef};
  row.stageProps91 = await maskUnheldWeapon91(row);
  if(assetRef?.kind==='local'&&gltf.parser?.json?.asset?.extras?.assembly46){
    try{
      const {known}=await import('/shared/actors58.js')
      const item=known(assetRef.sha256)
      if(item?.body && item.sha256===assetRef.sha256){
        const {carry104}=await import('/carry104.js')
        row.held104=await carry104(gltf.scene,gltf.parser.json,{id:item.body,parser:gltf.parser})
      }
    }catch{console.warn('未读取到舞台组合的独立持物，保留原动作')}
  }
  if(assetRef?.kind==='local'&&gltf.parser?.json?.asset?.extras?.assembly46){
    try{
      const {attachSavedTone104}=await import('/tone103.js')
      row.tone104=attachSavedTone104({assetRef,root:gltf.scene,parser:gltf.parser})
      // Finish the local colour decision before the first visible frame and the entry receipt.
      await row.tone104?.ready
    }catch{console.warn('无法读取保存的肤色，保留模型原色。')}
  }
  row.islands91=stageIslands91(row);
  if(assetRef?.jp42)previewParts(root,jp42Index.get(assetRef.id),-1);
  if(assetRef?.jp42)row.face58=fieldFace58(gltf.scene,jp42Index.get(assetRef.id));
  row.layers=performanceLayers(gltf.scene,row.clips);
  row.layers?.(null);
  row.nativeRig = createSpecialRigPlayback(gltf.scene,row.clips,{auto:true});
  if(assetRef?.jp42?.group==='G10')groundPreview(root,element('tower43').checked);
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
    // Put the instance number first so two copies remain distinguishable in a narrow inspector.
    const meta = jp42Index.get(row.assetRef?.id);
    const display = meta?.group?.startsWith('D')
      ? meta.form+' · '+meta.family.replace(/机器人$/, '') : row.name;
    const choice = new Option((++serial)+' · '+display,row.id);
    choice.title = row.name;
    choice.dataset.baseLabel=choice.text;
    picker.add(choice);
  });
  refreshObjectPreviewOptions();
  if (nextRows.length) { picker.value=nextRows[nextRows.length-1].id; updateInspector(); }
  if (fitView && nextRows.length) { const box=new THREE.Box3(); nextRows.forEach(row=>box.union(bounds(row))); viewAll(box); }
  updateTimelineBounds();
  refresh();
}
async function place(buffer, name, assetRef = null) {
  if (rows.size >= 100) throw Error('舞台最多可保存 100 个对象');
  const row=await buildRow(buffer,name,assetRef);
  const decor = assetRef?.kind === 'furniture';
  if(assetRef?.jp42){
    // A single pick is always additive. Do not invoke the comparison preset.
    const meta=jp42Index.get(assetRef.id);
    const idle=meta?.batch69 ? meta.clips.findIndex(c=>/(?:^|_)Idle(?:_?\d+)?$/i.test(c.name))
      : meta?.overlay51 ? meta.clips.findIndex(c=>c.extra51 && /_Idle$/.test(c.name)) : row.clips.findIndex(c=>/_Idle$/.test(c.name));
    if(idle>=0 || (meta?.batch69 && row.clips.length)){
      startClip(row,Math.max(0,idle));
      row.mixer.update(0);
    }
  }
  // A gallery actor may be the second object in a scene with no furniture.
  // Move only the new object. Saved layouts are restored via commitRows.
  if (element('autoArrange').checked && (decor || rows.size > 0)) {
    const box=bounds(row), anchor=current();
    if (decor) row.root.position.y-=box.min.y;
    if (anchor) {
      const occupied=new THREE.Box3();
      for (const item of rows.values()) occupied.union(bounds(item));
      row.root.position.x+=occupied.max.x+0.12-box.min.x;
      row.root.position.z+=bounds(anchor).getCenter(new THREE.Vector3()).z-box.getCenter(new THREE.Vector3()).z;
    }
  }
  commitRows([row],rows.size===0);
  if(assetRef?.jp42){
    if(timelineState.active)applyTimelineTime(timelineState.time);
    if(element('autoArrange').checked){
      const box=new THREE.Box3();
      for(const item of rows.values())box.union(actorBox(item));
      viewAll(box);
    }
    if([...jp42Group.options].some(o=>o.value===assetRef.jp42.group)) jp42Group.value=assetRef.jp42.group;
    setJp42Status('');
  }
  return row.id;
}
// Serialize user imports so duplicate names and repeated clicks retain the order of selection.
let queue = Promise.resolve();
function enqueue(name, bytes, assetRef = null) {
  queue = queue.then(async()=>{
    report('正在读取 '+name);
    const transfer=stageTransfer(viewport,name);
    try { await place(await bytes(transfer.update),name,assetRef); }
    finally { transfer.close(); }
    report('已放入 '+name+(rows.size>1?'。点「全景」查看所有对象。':''));
  }).catch(error=>report('导入失败 · '+error.message));
}
function arrangeImported(rowsToArrange) {
  if (!element('autoArrange').checked || rowsToArrange.length < 2) return;
  const columns = Math.max(1, Math.ceil(Math.sqrt(rowsToArrange.length)));
  const spacing = Math.max(1.5, ...rowsToArrange.map(row=>{const size=bounds(row).getSize(new THREE.Vector3()); return Math.max(size.x,size.z)*1.35;}));
  rowsToArrange.forEach((row,index)=>{
    const col = index % columns, line = Math.floor(index / columns);
    writeStagePose(row.root, normalizeStagePose({...readStagePose(row.root), tx:(col-(columns-1)/2)*spacing, tz:line*spacing}));
  });
}
function enqueueBatch(items) {
  queue = queue.then(async()=>{
    const added=[];
    const transfer=stageTransfer(viewport,'批量导入');
    try{
      if(rows.size+items.length>100)throw Error('本次导入将超过可保存的 100 个对象');
      for (const item of items) {
        report('正在读取 '+item.name);
        transfer.begin(item.name,added.length,items.length);
        added.push(await buildRow(await item.bytes(transfer.update),item.name,item.assetRef));
      }
      arrangeImported(added);
    }catch(error){added.forEach(dispose);throw error;}
    finally {transfer.close();}
    commitRows(added,rows.size===0);
    const local=items.some(item=>item.assetRef?.kind==='local');
    report('已放入 '+added.length+' 个对象'+(local?'。GLB 仅在本页可用，刷新后读档请重选原文件。':''));
  }).catch(error=>report('导入失败 · '+error.message));
}
const galleryAssetSelect = element('assetChoices');
hidePickerSelect(galleryAssetSelect);
const furnitureAssetSelect = element('furnitureChoices');
hidePickerSelect(furnitureAssetSelect);
const gallery = createGalleryPicker({id:'libraryPicker',inputId:'assetSearch'});
const nativeClipPicker = createOptionPicker({id:'nativeClipPicker'});
const clipTrigger = bindPickerButton(element('clip'),element('clipPicker'),{
  fallback:'选择模型自带动作',
  available:()=>Boolean(current()?.clips.length),
  getLabel:()=>!current() ? '请先添加角色或模型'
    : current().clips.length ? undefined : '无内置动作，可移动、旋转和缩放',
  open:trigger=>{
    const row=current();
    if(!row)return;
    nativeClipPicker.open(element('clip'),trigger,{title:'选择'+row.name+'的自带动作',
      empty:'这个 GLB 没有内置动作，可以静态摆放。'});
  },
});
const libraryPicker = element('libraryPicker');
const jp42Index=new Map();
let catalog = [], furnitureCatalog = [], catalogRequest = 0, furnitureRequest = 0, assetCatalogRevision = 0;
async function readActorCatalog() {
  const request=++catalogRequest;
  gallery.loadState(galleryAssetSelect,'正在读取角色图鉴…');
  try {
    const response=await fetch('/api/r12-actors',{cache:'no-store'});
    if (!response.ok) throw Error('角色库暂时不可用');
    const result=await response.json();
    if (request!==catalogRequest) return;
    catalog=result.actors.map(actor=>({...actor,
      id:String(actor.id).replace(/^r11:/,''),
      label:actor.name||actor.sourceName||actor.id,
    }));
    for(const actor of catalog)if(actor.icon)objectPreviewIcons.set(objectIconKey('actor',actor.id),actor.icon);
    galleryAssetSelect.replaceChildren(...catalog.map(actor=>{
      const option=new Option(actor.label,actor.id);
      describeForm(option,actor);
      option.dataset.label=actor.label;
      if(actor.icon) option.dataset.icon=actor.icon;
      if(actor.primaryClass) option.dataset.actorClass=actor.primaryClass;
      if(actor.aliases?.length) option.dataset.aliases=actor.aliases.join(' ');
      option.title=actor.sourceName||'';
      return option;
    }));
    refreshObjectPreviewOptions();
    gallery.loadState(galleryAssetSelect);
  } catch(error) {
    if (request===catalogRequest) {
      gallery.loadState(galleryAssetSelect,'角色图鉴读取失败，请重试。',readActorCatalog);
      report(error.message);
    }
  }
}
let choosingFurniture = false;
element('openLibrary').onclick=()=>{
  choosingFurniture = false;
  void readActorCatalog();
  gallery.open(galleryAssetSelect,{casting:true,title:'角色图鉴 · 添加到自由舞台',trigger:element('openLibrary'),onChoose:id=>{
    const entry=catalog.find(actor=>actor.id===id);
    if(!entry)return;
    enqueue(entry.label,async notify=>{
      const response=await fetch('/stage-models/'+encodeURIComponent(entry.id));
      if(!response.ok)throw Error('无法读取该造型，请重新打开角色图鉴');
      return modelBytes(response,notify);
    },entry.jp42 ? jp42Ref(entry) : {kind:'catalog',id:String(entry.id),label:entry.label,sourceName:entry.sourceName||''});
  }});
};
element('openLibrary').disabled=false;
async function readFurnitureCatalog() {
  const request=++furnitureRequest;
  gallery.loadState(furnitureAssetSelect,'正在读取家具图鉴…');
  try {
    const response=await fetch('/api/stage-furniture',{cache:'no-store'});
    if (!response.ok) throw Error('家具库暂时不可用');
    const result=await response.json();
    if (request!==furnitureRequest) return;
    furnitureCatalog=(Array.isArray(result.furniture)?result.furniture:[]).map(item=>({
      ...item,id:String(item.id),label:String(item.label||item.sourceName||item.id),
    }));
    for(const item of furnitureCatalog)if(item.icon)objectPreviewIcons.set(objectIconKey('furniture',item.id),item.icon);
    furnitureAssetSelect.replaceChildren(...furnitureCatalog.map(item=>{
      const option=new Option(item.label,item.id);
      option.dataset.label=item.label;
      if(item.icon) option.dataset.icon=item.icon;
      option.title=item.sourceName||'';
      return option;
    }));
    refreshObjectPreviewOptions();
    gallery.loadState(furnitureAssetSelect);
  } catch(error) {
    if (request===furnitureRequest) {
      gallery.loadState(furnitureAssetSelect,'家具图鉴读取失败，请重试。',readFurnitureCatalog);
      report(error.message);
    }
  }
}
async function warmObjectPreviewIcons(){
  const requests=[['actor','/api/r12-actors','actors'],['furniture','/api/stage-furniture','furniture']];
  await Promise.allSettled(requests.map(async([kind,url,key])=>{
    const response=await fetch(url,{cache:'no-store'});
    if(!response.ok)return;
    const payload=await response.json();
    for(const item of Array.isArray(payload?.[key])?payload[key]:[]){
      if(item?.icon)objectPreviewIcons.set(objectIconKey(kind,item.id),item.icon);
    }
  }));
  refreshObjectPreviewOptions();
}
element('openFurniture').onclick=()=>{
  choosingFurniture = true;
  void readFurnitureCatalog();
  gallery.open(furnitureAssetSelect,{kind:'furniture',title:'家具图鉴 · 添加布景',trigger:element('openFurniture'),onChoose:id=>{
    const entry=furnitureCatalog.find(item=>item.id===id);
    if(!entry)return;
    enqueue(entry.label,async notify=>{
      const response=await fetch('/furnish/'+encodeURIComponent(entry.id)+'.glb');
      if(!response.ok)throw Error('无法读取该家具，请重新打开家具图鉴');
      return modelBytes(response,notify);
    },{kind:'furniture',id:entry.id,label:entry.label,sourceName:entry.sourceName||''});
  }});
};
element('openFurniture').disabled=false;
// Both the picker and scene loader work with stable, prefix-free catalog IDs.
const jp42Status=element('jp42Status'), jp42Group=element('jp42Group'), demo=element('jp42Demo');
let lastDemo=null;
function setJp42Status(text,error=false){
  jp42Status.hidden=!text; jp42Status.textContent=text; jp42Status.style.color=error?'#9f372a':'';
}
function jp42Ref(item){
  const {key,group,revision}=item.jp42;
  jp42Index.set(item.id,item.jp42);
  return {kind:'catalog',id:item.id,label:item.label,sourceName:item.sourceName,jp42:{key,group,revision,packId:item.jp42.packId,clipId:null}};
}
async function fetchJp42(){
  const response=await fetch('/api/r12-actors',{cache:'no-store'});
  if(!response.ok)throw Error('无法读取试装目录');
  const {actors}=await response.json();
  return actors.filter(x=>x.jp42).map(x=>({...x,id:x.id.replace(/^r11:/,''),label:x.name||x.label}));
}
async function checkJp42(items){
  const list=items.filter(o=>o.asset.jp42 || o.asset.kind==='catalog');
  if(!list.length)return;
  const [installed,packs]=await Promise.all([fetchJp42(),
    fetch('/api/packs').then(r=>r.ok?r.json():null).catch(()=>null)]);
  for(const item of list){
    const {kind,id,jp42}=item.asset, meta=installed.find(x=>x.id===id)?.jp42;
    const owner=Object.hasOwn(packs?.owners||{},id)?packs.owners[id]:null;
    if(!jp42 && (!owner || meta?.overlay51 || String(id).startsWith('local-'))){
      if(!meta?.overlay51)continue;
      // Pre-51 saves can only address the original prefix. Upgrade a copy in memory.
      if(item.clip>=meta.baseCount)throw Error('补充动作缺少片段编号，已保留当前场景');
      item.asset={...item.asset,jp42:{key:meta.key,group:meta.group,revision:meta.revision,packId:meta.packId,
        clipId:meta.clips[item.clip]?.id??null}};
      continue;
    }
    if(!meta){
      const role=String(item.asset.label||item.name||'所需造型').split(' · 关卡原件')[0].slice(0,45);
      const pack=packs?.packs.find(row=>row.packId===(owner||jp42?.packId));
      const prefix=pack?'「'+pack.displayName+'」中的':'';
      throw Error('缺少'+prefix+'「'+role+'」。已保留当前场景和原存档。请去素材库检查，装回同版扩展并重启后再打开。');
    }
    if(kind!=='catalog'||!jp42||(jp42.packId && jp42.packId!==meta.packId)||['key','group','revision'].some(k=>meta[k]!==jp42[k]))
      throw Error('造型版本不匹配，已保留当前场景。请去素材库检查扩展版本。');
    if(item.clip===-1 ? jp42.clipId!==null : !jp42.clipId || meta.clips[item.clip]?.id!==jp42.clipId)
      throw Error('动作版本不匹配，已保留当前场景。请去素材库检查扩展版本。');
  }
  for(const x of installed)jp42Index.set(x.id,x.jp42);
}
function actorBox(row){
  row.root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(row.root,true);
}
function fitDemo(box) {
  const size=box.getSize(new THREE.Vector3()), center=box.getCenter(new THREE.Vector3());
  const half=Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
  const d=Math.max((size.y+.17*size.z),size.x/Math.max(.1,camera.aspect))*0.63/half+size.z*.5;
  orbit.target.copy(center);
  camera.position.copy(center).addScaledVector(new THREE.Vector3(.04,.18,1).normalize(),d);
  camera.updateProjectionMatrix();orbit.update();refresh();
}
async function loadJp42Demo(group){
  if(!group || ![...jp42Group.options].some(o=>o.value===group))throw Error('请选择可对照的造型');
  const variants=(await fetchJp42()).filter(x=>x.jp42?.group===group);
  if(variants.length<2)throw Error('可用造型不足两个，保留当前场景');
  const before=stableSceneKey(scenePayload());
  if(rows.size && !confirm('并排对照将替换舞台上的 '+rows.size+' 个对象。要保留当前摆位，请先取消并存档。继续吗？'))return;
  const transfer=stageTransfer(viewport,'并排对照'),pending=[];
  try{
    const boxes=[];
    for(const item of variants){
      transfer.begin(item.label,pending.length,variants.length);
      const r=await fetch('/stage-models/'+encodeURIComponent(item.id));
      if(!r.ok)throw Error('无法读取 '+item.label);
      const row=await buildRow(await modelBytes(r,transfer.update),item.label,jp42Ref(item));
      pending.push(row);
      const pattern=group==='G10'?/_Appear$/:/^(H|F)/.test(group)?/_Walk_Ing$/:/_Move_Ing$/;
      const index=row.clips.findIndex(c=>group==='H07'?c.name.endsWith('NonWeapon_Walk_Ing'):pattern.test(c.name));
      if(index<0)throw Error('未找到试演动作');
      startClip(row,index);
      const box=new THREE.Box3();
      for(const f of [0,.25,.5,.75,.96]){
        row.mixer.setTime(f*row.clips[index].duration);
        box.union(actorBox(row));
      }
      row.mixer.setTime(0);boxes.push(box);
    }
    if(stableSceneKey(scenePayload())!==before)throw Error('舞台已变更，请重新点试演');
    const total=new THREE.Box3(),gap=Math.max(...boxes.map(b=>b.getSize(new THREE.Vector3()).x))*.12;
    const width=boxes.reduce((sum,box)=>sum+box.max.x-box.min.x,2*gap*(boxes.length-1));
    let edge=-width/2;
    pending.forEach((row,i)=>{
      const box=boxes[i],center=box.getCenter(new THREE.Vector3());
      row.root.position.set(edge-box.min.x,group==='G10'?0:-box.min.y,-center.z);
      edge+=box.max.x-box.min.x+2*gap;
      total.union(box.translate(row.root.position));
    });
    // Keep the full column in frame for cross-section comparisons at identical zoom.
    clearScene();commitRows(pending);fitDemo(total);
    demoFit43=total.clone();
    element('jp42Loop').checked=true;
    beginTimeline({restart:true});
    lastDemo=stableSceneKey(scenePayload());
    setNamedScene(null,'',scenePayload());
    setJp42Status('从左到右为'+variants.map(item=>item.jp42.form).join('、')+'。');
    report(variants[0].jp42.family+' · 并排对照');
  }catch(e){
    pending.filter(row=>!rows.has(row.id)).forEach(dispose);
    throw e;
  }finally{transfer.close();}
}
function queueDemo(group){
  jp42Group.value=group;demo.disabled=true;
  setJp42Status('读取同组造型中…');
  queue=queue.then(()=>loadJp42Demo(group)).catch(error=>{
    setJp42Status(error.message,true);report(error.message);
  }).finally(()=>{demo.disabled=false;if(jp42Status.textContent==='读取同组造型中…')setJp42Status('');});
}
let suggestedGroup=new URLSearchParams(location.search).get('jp42');
async function prepareComparisons(){
  const choices=new Map();
  for(const {jp42} of await fetchJp42()){
    const row=choices.get(jp42.group)||{family:jp42.family,count:0};
    row.count++;
    choices.set(jp42.group,row);
  }
  jp42Group.replaceChildren(...[...choices].filter(([,x])=>x.count>1).map(([id,row])=>new Option(row.family,id)));
  const group=current()?.assetRef?.jp42?.group??suggestedGroup;
  if([...jp42Group.options].some(o=>o.value===group))jp42Group.value=group;
  demo.disabled=!jp42Group.options.length;
  element('compareVariants').hidden=demo.disabled;
  const show=element('fieldShow');
  if(['P08','P25','P21'].every(key=>choices.has(key))){
    const original=element('originalShow');
    original.dataset.ready='yes';
    original.hidden=!!rows.size;
  }
  if(choices.has('L01') && choices.has('L03')){
    const local=element('localShow');
    local.dataset.ready='yes';
    local.hidden=!!rows.size;
  }
  if(choices.has('A04') && choices.has('A05')){
    const weapon=element('weaponShow');
    weapon.dataset.ready='yes';
    weapon.hidden=!!rows.size;
  }
  if(choices.get('H07')?.count===2 && ['A01','A02','A03'].every(k=>choices.has(k))){
    show.dataset.ready='yes';
    show.hidden=!!rows.size;
  }
}
function trySample(id,url,description){
  const button=element(id);
  if(rows.size || button.disabled)return;
  const label=button.textContent;
  button.disabled=true;
  button.textContent='正在载入…';
  queue=queue.then(async()=>{
    if(rows.size)return;
    const res=await fetch(url,{cache:'no-store'});
    if(!res.ok)throw Error('合演示例与试装版本不一致，请用图鉴逐个添加。');
    const data=await res.json();
    // Let the walkers loop independently of the long animal idle.
    if(id!=='originalShow')delete data.timeline;
    // Preserve the horizontal framing when the stage panel is narrow.
    const preset=['weaponShow','localShow','originalShow'].includes(id)?{...data.camera}:null;
    if(preset)data.camera.position=samplePosition59(preset);
    await loadScene(data,true);
    setNamedScene(null,'',scenePayload());
    if(preset)sampleCamera59={...preset,key:savedSceneKey};
    report(description);
  }).catch(e=>report(e.message)).finally(()=>{
    button.disabled=false;
    button.textContent=label;
  });
}
element('originalShow').onclick=()=>trySample('originalShow','/api/field-show59','拖到 7.35 秒，两位胡桃的动作和嘴型各自独立。');
element('localShow').onclick=()=>trySample('localShow','/api/field-show56','左侧明日奈对照原动作和关卡走路，右侧部员对照关卡待机和走路。');
element('fieldShow').onclick=()=>trySample('fieldShow','/api/field-show51','五个造型各自循环。可换动作，或播放全场统一排演。');
element('weaponShow').onclick=()=>trySample('weaponShow','/api/field-show52','每组左边持枪，右边收枪。可单独切换动作。');
demo.onclick=()=>queueDemo(jp42Group.value);
window.addEventListener('message',event=>{
  if(event.source!==window.parent || event.origin!==location.origin || event.data?.type!=='ani002-42-pair')return;
  if(rows.size)return;
  suggestedGroup=event.data.group;
  if([...jp42Group.options].some(o=>o.value===suggestedGroup))jp42Group.value=suggestedGroup;
});
// A suggestion from the studio must never insert or replace objects.
if(new URLSearchParams(location.search).get('examples')==='1')void prepareComparisons().catch(()=>setJp42Status('暂时无法读取对照列表，仍可用「＋ 角色」。',true));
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
  const items=files.map(file=>{
    const ref={kind:'local',name:file.name,size:file.size,lastModified:file.lastModified};
    return {name:file.name,assetRef:ref,bytes:async notify=>{const bytes=await modelBytes(file,notify); ref.sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join(''); localAssetBuffers.set(ref.sha256,{buffer:bytes,name:file.name,ref}); return bytes;}};
  });
  if (items.length) enqueueBatch(items);
};
function scenePayload() {
  return {schema:SCHEMA,version:SCENE_VERSION,createdAt:new Date().toISOString(),
    ...(timelineState.active?{timeline:{time:timelineState.time}}:{}),
    grid:!!element('grid').checked,selected:picker.value||null,
    camera:{position:camera.position.toArray(),target:orbit.target.toArray(),fov:camera.fov},
    objects:[...rows.values()].map(row=>({id:row.id,name:row.name,asset:row.assetRef||{kind:'unknown',name:row.name},pose:readPose(row),clip:row.clip,time:clipPosition(row),...(row.take58&&row.clip===row.gltf.animations.length?{borrow58:row.take58.desc}:{}),...(row.hiddenParts48?.length?{hiddenParts48:[...row.hiddenParts48]}:{}),...(rowDelay(row)>0?{startDelay:rowDelay(row)}:{})}))};
}
function validateScene(data) {
  if (!data || data.schema!==SCHEMA || data.version!==SCENE_VERSION) throw Error('仅支持 ani002-free-stage v1 场景');
  if (!Array.isArray(data.objects) || data.objects.length>100) throw Error('场景对象数量无效');
  if(data.timeline!=null&&(!Number.isFinite(data.timeline.time)||data.timeline.time<0))throw Error('排演时间无效');
  finiteArray(data.camera?.position,3,'相机位置'); finiteArray(data.camera?.target,3,'相机目标');
  if (!Number.isFinite(data.camera.fov) || data.camera.fov<10 || data.camera.fov>120) throw Error('相机视角无效');
  const ids=new Set();
  data.objects.forEach((item,index)=>{
    if (!item || typeof item.name!=='string' || !item.asset || !['catalog','furniture','local'].includes(item.asset.kind)) throw Error('第 '+(index+1)+' 个对象资源无效');
    if (typeof item.id!=='string' || !/^[\w-]{1,80}$/.test(item.id) || ids.has(item.id))
      throw Error('第 '+(index+1)+' 个对象编号缺失或重复');
    ids.add(item.id);
    if('hiddenParts48' in item){
      if(!isCombo48(item.asset))throw Error('场景中的配件与底模不匹配。');
      keys48(item.hiddenParts48);
    }
    try {normalizeStagePose(item.pose);}
    catch {throw Error('第 '+(index+1)+' 个对象摆位无效');}
    if (!Number.isInteger(item.clip) || item.clip < -1 || !Number.isFinite(item.time) || item.time<0) throw Error('第 '+(index+1)+' 个对象动作时间无效');
    if (Object.hasOwn(item,'startDelay') && (!Number.isFinite(item.startDelay) || item.startDelay<0 || item.startDelay>3600)) throw Error('第 '+(index+1)+' 个对象动作延迟无效');
    if (item.asset.kind==='catalog' && !String(item.asset.id||'')) throw Error('第 '+(index+1)+' 个角色缺少稳定 ID');
    if (item.asset.kind==='furniture' && !/^preview-[0-9a-f]{13}$/.test(String(item.asset.id||''))) throw Error('第 '+(index+1)+' 个家具缺少稳定 ID');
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
    pose:normalizeStagePose(item.pose),clip:item.clip,borrow58:item.borrow58||null,hiddenParts48:keys48(item.hiddenParts48??[]),startDelay:rowDelay(item)})).sort((a,b)=>a.id.localeCompare(b.id))};
}
function stableSceneKey(data) { return JSON.stringify(sceneShape(data)); }
function sceneDirty() { return savedSceneKey !== null && stableSceneKey(scenePayload()) !== savedSceneKey; }
function setNamedScene(name, etag, data=scenePayload()) {
  sampleCamera59=null;
  currentNamedScene=name ? {name,etag:etag||''} : null;
  savedSceneKey=stableSceneKey(data);
  currentSceneSave.textContent='当前 · '+(name||'未命名舞台');
  updateNamedSceneButton.disabled=!currentNamedScene;
}
function setSceneSaveStatus(message, error=false) {
  sceneSavesStatus.textContent=message||'';
  element('sceneSavesStatusCheckPack').hidden=!message?.includes('去素材库检查');
  sceneSavesStatus.style.color=error?'#873914':'';
  if(error && sceneSavesDialog.open)sceneSavesStatus.scrollIntoView({block:'nearest'});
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
  element('sceneSaveAppearance').hidden=!fittingPanel84?.hasChanges();
  setSceneSaveStatus('正在读取存档…'); sceneSavesList.replaceChildren();
  try { drawNamedScenes(await readNamedScenes()); setSceneSaveStatus(''); }
  catch(error) { setSceneSaveStatus(error.message,true); sceneSavesList.textContent='读取失败，请稍后重试。'; report(error.message); }
}
async function saveNamedScene() {
  const name=validatedSceneName(sceneSaveName.value);
  setSceneSaveStatus('正在另存为「'+name+'」…'+(fittingPanel84?.hasChanges?.()?' 试穿外观不会写入存档。':''));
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
  setSceneSaveStatus('正在更新「'+currentNamedScene.name+'」…'+(fittingPanel84?.hasChanges?.()?' 试穿外观不会写入存档。':'')); updateNamedSceneButton.disabled=true;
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
  sampleCamera59=null;
  lastDemo=null;demoFit43=null;setJp42Status('');element('jp42Loop').checked=false;
  cancelDrag();
  [...rows.values()].forEach(row=>{fittingPanel84?.drop?.(row.id);dispose(row);}); rows.clear(); picker.replaceChildren(); poseHistory.length=0; serial=0; updateInspector();
  timelineState.active=false; timelineState.playing=false; timelineState.time=0; timelineState.duration=0;
  updateTimelineBounds();
}
function requestLocalFiles(refs) {
  return new Promise((resolve,reject)=>{ localRelinkRequest={refs,resolve,reject}; report('请选择 '+refs.length+' 个本机 GLB 以重新关联场景'); element('files').click(); });
}
let restoring48=false;
async function loadScene(data,emptyOnly=false) {
  if(restoring48||entering48)throw Error('舞台正在准备角色，请稍后再试。');
  restoring48=true;
  try{return await restoreScene48(data,emptyOnly);}finally{restoring48=false;}
}
async function restoreScene48(data,emptyOnly) {
  validateScene(data);
  await checkJp42(data.objects);
  const localRefs=data.objects.filter(item=>item.asset.kind==='local').map(item=>item.asset);
  // desk.relink checks the personal shelf by content hash before manual relinking.
  for(const ref of localRefs)await desk.relink(ref);
  if(localRefs.some(isCombo48) && !localAssetBuffers.has(hash48))await resolve48();
  const missing=[...new Map(localRefs.filter(ref=>!localAssetBuffers.has(ref.sha256))
    .map(ref=>[ref.sha256,ref])).values()];
  if (missing.length) await requestLocalFiles(missing);
  const candidates=[];
  const transfer=stageTransfer(viewport,'恢复场景');
  const buffers=new Map();
  const remaining=new Map();
  const resourceFor=asset=>asset.kind==='furniture'
    ? '/furnish/'+encodeURIComponent(asset.id)+'.glb'
    : '/stage-models/'+encodeURIComponent(asset.id);
  for(const {asset} of data.objects)if(asset.kind!=='local'){
    const url=resourceFor(asset);
    remaining.set(url,(remaining.get(url)||0)+1);
  }
  try {
    for (const item of data.objects) {
      transfer.begin(item.name,candidates.length,data.objects.length);
      let buffer;
      if (item.asset.kind==='local') {
        buffer=localAssetBuffers.get(item.asset.sha256)?.buffer;
        if (!buffer || buffer.byteLength!==item.asset.size) throw Error('缺少匹配的本机 GLB '+item.asset.name);
      } else {
        const resource=resourceFor(item.asset);
        const left=remaining.get(resource)-1;
        remaining.set(resource,left);
        buffer=buffers.get(resource);
        if(!buffer){
          const response=await fetch(resource);
          if (!response.ok) throw Error((item.asset.kind==='furniture'?'无法读取家具 ':'无法读取角色 ')+item.asset.id);
          buffer=await modelBytes(response,transfer.update);
          if(left)buffers.set(resource,buffer);
        }
        if(!left)buffers.delete(resource);
      }
      const row=await buildRow(buffer,item.name,item.asset,item.id);
      row.startDelay=Math.max(0,Number(item.startDelay)||0);
      candidates.push(row);
      await desk.restore(row,buffer,item);
      if(item.hiddenParts48?.length)change48(row,row.gltf.scene,item.hiddenParts48);
      if (item.clip>=row.clips.length) throw Error('角色 '+item.name+' 的动作编号不存在');
      writeStagePose(row.root,normalizeStagePose(item.pose));
      startClip(row,item.clip);
      row.mixer.setTime(item.time);
    }
    if(emptyOnly && rows.size)throw Error('舞台已添加对象，保留已有摆位。');
  } catch(error) { candidates.forEach(dispose); throw error; }
  finally {transfer.close();}
  clearScene(); commitRows(candidates,false);
  if(data.timeline!=null&&timelineState.duration>0){
    timelineState.active=true;
    applyTimelineTime(data.timeline.time);
  }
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
element('timelinePlay').onclick=()=>beginTimeline();
element('timelinePause').onclick=pauseTimeline;
element('timelineRestart').onclick=restartTimeline;
timelineRange.oninput=()=>{timelineState.active=true;timelineState.playing=false;applyTimelineTime(timelineRange.value);};
timelineDelay.onchange=()=>{
  const row=current();if(!row)return;
  const delay=timelineDelay.valueAsNumber;
  try {setDelay(row.id,delay);}
  catch(error){timelineDelay.value=String(rowDelay(row));report(error.message);}
};
element('remove').onclick = ()=>{
  const row=current();
  if (!row) return;
  cancelDrag();
  fittingPanel84?.drop?.(row.id);
  dispose(row);
  rows.delete(row.id);
  for (let i=poseHistory.length-1; i>=0; i--) if(poseHistory[i].id===row.id) poseHistory.splice(i,1);
  element('undoPose').disabled=!poseHistory.length;
  picker.remove(picker.selectedIndex);
  if (picker.options.length) picker.selectedIndex = picker.options.length-1;
  updateInspector();
  updateTimelineBounds();
  report(rows.size?'已移出 '+row.name+' · 还剩 '+rows.size+' 个对象':'空场就绪');
  refresh();
};
element('focus').onclick = ()=>{if(current()) viewAll(bounds(current()),current());};
element('home').onclick = ()=>{
  const box=new THREE.Box3();
  for(const row of rows.values()) box.union(bounds(row));
  viewAll(box);
};
element('grid').onchange=e=>{grid.visible=e.target.checked;refresh();};
window.addEventListener('keydown',event=>{
  if(event.code==='KeyF' && !event.ctrlKey && !event.metaKey && !event.target.closest('input,select,textarea,button')) element('focus').click();
});
function isCombo48(ref){return ref?.kind==='local'&&ref.sha256===hash48;}
async function resolve48(){
  const buffer=await master48(),name=title48+'.glb';
  const ref={kind:'local',sha256:hash48,name,size:buffer.byteLength,lastModified:0};
  localAssetBuffers.set(hash48,{buffer,name,ref});
  return {ref,buffer};
}
function fixture48(ref,active=true){
  if(restoring48||entering48)throw Error('舞台还在准备角色。');
  const row=rows.get(ref?.id);
  assert48(isCombo48(row?.assetRef)?row:null,ref,row?.id);
  if(active && current()!==row)throw Error('选中演员已改变。');
  return row;
}
let entering48=false;
window.comboScene48=Object.freeze({
  inspect:()=>({scene:'free',busy:entering48||restoring48,actors:[...rows.values()].flatMap((r,i)=>!isCombo48(r.assetRef)?[]:
    [ref48(r,r.id,Number(picker.querySelector('option[value="'+CSS.escape(r.id)+'"]')?.text.split(' · ')[0]||i+1)-1,
      r.gltf.scene,r.hiddenParts48,current()===r,r.clips[r.clip]?.name||'静止')])}),
  async add(){
    if(entering48||restoring48)throw Error('上一个角色还在入场。');
    entering48=true;
    const task=queue.then(async()=>{
      const {ref,buffer}=await resolve48();
      const id=await place(buffer,title48,ref);
      play(id,0);
      const box=new THREE.Box3();
      for(const item of rows.values())box.union(actorBox(item));
      if(rows.size===1)fitDemo(box);else viewAll(box);
      report('已加入独立组合角色，可用「组合」调整当前演员。');
      return id;
    });
    queue=task.catch(()=>{});
    try{return await task;}finally{entering48=false;}
  },
  select:ref=>{picker.value=fixture48(ref,false).id;picker.onchange();},
  set:(ref,keys)=>{const row=fixture48(ref);change48(row,row.gltf.scene,keys);refresh();},
  own:(ref,name)=>{
    const row=fixture48(ref),index=row.clips.findIndex(c=>c.name===name);
    if(index<0)throw Error('没有这个本人片段。');
    play(row.id,index);
  },
  focus:ref=>fitDemo(actorBox(fixture48(ref)))
});
// UI and future adapters can address exactly the same loaded instances; no network listener.
function layers104(r){
  const held=[],tone=[]
  r.gltf?.scene?.traverse(m=>{
    if(!m.isMesh)return
    if(m.userData.bodyCarry104&&m.visible)held.push(m.material?.name)
    if(m.geometry?.attributes?.tone65Mask)tone.push(m.material?.name)
  })
  return {held,tone}
}
window.aniFreeStage = Object.freeze({
  inspect:()=>({objects:[...rows.values()].map(r=>({id:r.id,name:r.name,...readPose(r),layers104:layers104(r),clip:r.clip,time:clipPosition(r),startDelay:rowDelay(r),...(r.localSkin?{binding:r.localSkin.stats}:{})})),
    camera:camera.position.toArray(),target:orbit.target.toArray(),fov:camera.fov,
    timeline:{time:timelineState.time,duration:timelineState.duration,playing:timelineState.playing}}),
  setTransform, play, listBones, inspectBones, focusBone,
  listMotions:id=>byId(id).clips.map((clip,index)=>({index,name:clip.name,duration:clip.duration})),
  timeline:{play:()=>beginTimeline(),pause:()=>pauseTimeline(),restart:()=>restartTimeline(),seek:time=>{timelineState.active=true;timelineState.playing=false;applyTimelineTime(time);},setDelay},
});
camera.position.set(4,3.2,5);
desk=desk58({current,assets:localAssetBuffers,
  pausedTimeline:()=>timelineState.active&&!timelineState.playing,
  resumeTimeline:()=>beginTimeline(),
  commit(row,index){
    play(row.id,index);
    updateInspector();
  },
  async add(b,buffer){
    if(restoring48||entering48)throw Error('人物正在进场，请稍后再试。');
    entering48=true;
    const task=queue.then(async()=>{
      const name=b.name,ref={kind:'local',name:name+'.glb',size:buffer.byteLength,sha256:b.sha256,lastModified:0};
      localAssetBuffers.set(ref.sha256,{buffer,name,ref});
      const id=await place(buffer,name,ref);
      const row=byId(id);
      if(row.clips.length)play(id,0);
      const box=new THREE.Box3();
      for(const actor of rows.values())box.union(actorBox(actor));
      if(rows.size===1)fitDemo(box);else viewAll(box);
      updateInspector();
      report(rows.size?'就绪 · '+rows.size+' 个对象':'空场就绪');
    });
    queue=task.catch(()=>{});
    try{await task}finally{entering48=false}
  }});
void warmObjectPreviewIcons();
viewAll();
updateInspector();
report('空场就绪');
setNamedScene(null,'',scenePayload());
if(new URL(location.href).searchParams.get('demo')==='twins48'){
  const objects=[-0.47,0.47].map((tx,i)=>({
    id:i?'right48':'left48',name:title48,asset:{kind:'local',name:title48+'.glb',size:1681836,sha256:hash48,lastModified:0},
    pose:{tx,ty:0,tz:0,yaw:0,pitch:0,roll:0,scale:1},clip:4,time:0,...(i?{hiddenParts48:['mask','halo']}:{})
  }));
  const data={schema:SCHEMA,version:SCENE_VERSION,objects,selected:'right48',grid:true,
     camera:{position:[0,.81,2.6],target:[0,.62,0],fov:40}};
  loadScene(data,true).then(()=>{
    if(camera.aspect<1.1)fitDemo(new THREE.Box3().setFromObject(rows.get('left48').root).union(actorBox(rows.get('right48'))));
    setNamedScene(null,'',scenePayload());report('同一段提起动作 · 右侧隐藏狐面和光环。');
  }).catch(e=>report(e.message));
}
function renderFrame(now) {
  frameRequest=0;
  if(!stageVisible || document.hidden || graphicsLost) return;
  const dt=lastFrame ? Math.min(0.1,Math.max(0,(now-lastFrame)/1000)) : 0;
  lastFrame=now;
  gizmo.update(!touch.isRoaming());
  let animated = [...rows.values()].filter(row => playableDuration(row) && (!row.nativeAction || row.nativeAction.isRunning()));
  if (timelineState.active) {
    if (timelineState.playing) {
      timelineState.time=Math.min(timelineState.duration,timelineState.time+dt);
      if(timelineState.time>=timelineState.duration){
        if(element('jp42Loop').checked && timelineState.duration>0)timelineState.time=0;
        else timelineState.playing=false;
      }
      applyTimelineTime(timelineState.time,false);
    }
    animated=[];
  } else if (animated.length) {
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
  for(const row of rows.values())row.face58?.sample(row.clip,clipPosition(row));
  fittingPanel84?.tick?.();
  renderer.render(scene,camera);
  if(bonePanel.open)readBonePanel();
  if(animated.length || (timelineState.active && timelineState.playing)) refresh();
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
  capture?.stop();refreshCapture();
  stopDrawing();
  const notice=element('stageGraphics');
  notice.textContent='正在恢复 3D 画面，场景已保留。';
  notice.hidden=false;
});
canvas.addEventListener('webglcontextrestored',()=>{
  graphicsLost=false;refreshCapture();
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
      if (libraryPicker.open) void (choosingFurniture ? readFurnitureCatalog() : readActorCatalog());
    }
    return;
  }
  if (event.data?.type==='ba-hub-visibility') {
    stageVisible=event.data.visible===true;
    if(stageVisible)refresh();else {capture?.stop();stopDrawing();}
    return;
  }
  if (event.data?.type==='ba-import-free-stage') {
    loadScene(event.data.scene).then(()=>setNamedScene(null,'',event.data.scene)).catch(error=>report('导入失败 · '+error.message));
  }
});
if (window.parent!==window && stageParentOrigin) {
  window.parent.postMessage({type:'ba-free-stage-ready'},stageParentOrigin);
}
