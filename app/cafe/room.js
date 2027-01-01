import {easeFocus101} from '/shared/object100.js';
import {observeModelBytes,showCatalogWait,slowLoadMs} from '/shared/load-progress.js';
import { createLocalId } from '/shared/device-input.js';
import { local48, title48 } from '/shared/combo48.js';
import {measureFootprint,corners,placeOnFloor,centerOf,placedPoint,levelOnFloor,horizontalSize,verticalSize} from './cafe-placement.js';
import {createGalleryPicker,describeForm} from './gallery.js';
import {bindPickerButton, createPickerShell, hidePickerSelect, normalizePickerText, renderPickerCategories} from '/shared/asset-picker.js';
import {setTargetsVisible} from './room-visibility.js';
import {createRoomWallOpenings} from './room-wall-openings.js';
import {createRacingRoomGroup,installRacingRoomPanel,racingRoles} from './room-racing.js';
import {createPairedFurniture,installPairedFurniturePanel} from './room-paired-furniture.js';
import {createCandidatePlacement} from './candidate-placement.js';
import {createCandidateWander} from './candidate-wander.js';
import {readGlobal,writeGlobal,jointOrderModeLabel} from './global-settings.js';
import {applyMaterialFixes} from './material-fixes.js';
const victoryKind = id => 'victory--'+id;
let victoryGroups;
async function loadVictoryGroups(){
  if(!victoryGroups)victoryGroups=getJSON('/interaction/victory/groups.json').then(payload=>Object.entries(payload.groups??{})).catch(error=>{
    victoryGroups=null;throw error;
  });
  const groups=await victoryGroups;
  for(const [id,definition] of groups)kinds.set(victoryKind(id),{id:victoryKind(id),name:definition.label??id,victory:definition});
  return Object.fromEntries(groups);
}
let placeHandles, candidatePlacement, candidateWander, placeCatalogFurniture, presetPicker;
let placementConflict=null, wanderRequested=false, layoutWalkers=null;
const wanderOverrides=new Map();
let readCamera, frameRoom, panStage, applyCamera, bindRoomCameraInput, setCameraLimit, constrainCameraTarget, bindCameraPanBounds;

const el = id => document.getElementById(id);
// Keep the shared transform strip out of the empty/loading state; controls() reveals it only after a selection.
el('selection-transform-actions')?.setAttribute('hidden','');
if (parent !== window && document.referrer && new URL(document.referrer).origin === location.origin) {
  document.documentElement.toggleAttribute('data-workbench-embedded',true);
}
const stage=el('stage'), map=el('map'), items=new Map();
let scene, config, catalog, actors, kinds, selected, cast, busy=false, clock=0, playing=true, previous=0;
let previousCamera=null;
let assetCatalogRefresh=null, assetRefreshPromise=null, pendingAssetRevision=0, assetRevision=0;
function scheduleAssetRefresh(revision){
  if(!assetCatalogRefresh){pendingAssetRevision=Math.max(pendingAssetRevision,revision);return;}
  if(assetRefreshPromise){pendingAssetRevision=Math.max(pendingAssetRevision,revision);return;}
  assetRefreshPromise=Promise.resolve().then(()=>assetCatalogRefresh(revision)).catch(error=>message('素材清单更新失败：'+error.message,true)).finally(()=>{
    assetRefreshPromise=null;
    if(pendingAssetRevision){const next=pendingAssetRevision;pendingAssetRevision=0;scheduleAssetRefresh(next);}
  });
}
window.addEventListener('message',event=>{
  if(event.source!==window.parent || event.origin!==location.origin)return;
  const revision=Number(event.data?.revision);
  if(event.data?.type!=='ba-asset-catalog-changed' || !Number.isInteger(revision) || revision<=0 || revision<=assetRevision)return;
  assetRevision=revision;
  scheduleAssetRefresh(revision);
});
let roomSpec, moveTarget=null, markerPoint, nextReadout=0, stageActive=true;
let handleTarget=null, canScaleInstances=false;
let placementDrag=null;
const undoPlacements=new Map();
const transformFields=['x','y','z','pitch','yaw','roll','scale','sx','sy','sz'];
// Scene-instance scale is intentionally wider than the old 50–200% test range.
// It changes only the outer placement group.  The effective per-axis value
// remains bounded so a saved layout cannot create an unbounded render object.
const instanceScaleMin=.05, instanceScaleMax=5;
// Standing points in furniture-local metres; yaw faces into the entrance.
// The bench set includes a table in front of the seat. Approach from its open side.
const entrances={
  desk:  {x:0,   z:.60, yaw:180},
  bench: {x:.12, z:.63, yaw:180}
};
const visitorRadius=.18, walkSpeed=.75;
const standingRadius=row=>visitorRadius*horizontalSize(row);
let planWalk, walk=null;
let trialWalk=null;
const trialLineDistance=1.0;
let autoSeat=null;
const visitors=new Set(), manualActors=new Set();
let visitDirty=false,autoWork=null,manualQueued=false,motionBusy=false,performances;
let racingPanel,pairedPanel,victoryPanel,roomSurfaces,wallOpenings;
let layoutRevision=0,savedLayoutRevision=0,transferringLayout=false;
let objectOptions;

function confirmUnsavedLayout(event){
  if(transferringLayout){transferringLayout=false;return;}
  event.preventDefault();
  event.returnValue=true;
}
function markLayoutEdited(){
  if(layoutRevision===savedLayoutRevision)window.addEventListener('beforeunload',confirmUnsavedLayout);
  layoutRevision++;
}
function cue(type,actorId,itemId,reason,motion){
  if((type==='seat-enter' || type==='cafe-reaction' || type==='actor-action') && !playing)return;
  stage.dispatchEvent(new CustomEvent('r12:cue',{detail:{type,actorId,itemId,roomTime:clock,reason,motion}}));
}
const getJSON=async url=>{
  const res=await fetch(url);
  if (!res.ok) throw Error('无法读取 '+url+'（'+res.status+'）');
  return res.json();
};
function setupCafeTabs(){
  const tabs=[['cafe-tab-object','object-body'],['cafe-tab-surfaces','room-surfaces'],['cafe-tab-advanced','room-tools']];
  const activate=id=>{
    for(const [button,panel] of tabs){
      const b=el(button), target=el(panel);
      if(!b)continue;
      const active=b.id===id;
      b.setAttribute('aria-selected',String(active));
      b.tabIndex=active?0:-1;
      if(target)target.hidden=panel==='room-tools' ? id==='cafe-tab-object' : !active;
      if(target && panel==='room-surfaces' && active)target.open=true;
      if(panel==='room-tools' && target)target.dataset.cafeTab=id==='cafe-tab-advanced'?'advanced':'surfaces';
    }
    const placement=el('placement');
    if(placement)placement.hidden=id!=='cafe-tab-surfaces';
    document.querySelector('.room-selection').hidden=id!=='cafe-tab-object';
  };
  for(const [button] of tabs){
    const b=el(button);if(!b)continue;
    b.disabled=false;
    b.onclick=()=>activate(button);
    b.onkeydown=e=>{
      if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
      e.preventDefault();
      const i=tabs.findIndex(x=>x[0]===button),next=tabs[(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length][0];
      activate(next);el(next)?.focus();
    };
  }
  activate('cafe-tab-object');
  return activate;
}
const modelLoads=new Set();
let roomStatus={text:'正在打开咖啡厅…',error:false,loading:true};
let startupFailed=false;
function renderStatus(){
  const loading=startupFailed?null:[...modelLoads].at(-1);
  const current=loading??roomStatus;
  const status=el('status');
  const label=el('status-text');
  const meter=el('model-progress');
  if(label.textContent!==current.text)label.textContent=current.text;
  status.dataset.error=String(current.error);
  status.dataset.loading=String(current.loading);
  const inPicker = el('picker-load');
  if (inPicker) {
    inPicker.hidden = !loading || !inPicker.closest('dialog')?.open;
    if (!inPicker.hidden) inPicker.lastElementChild.textContent = current.text;
  }
  meter.hidden=!loading;
  for (const bar of [meter,inPicker?.firstElementChild]) {
    if (!bar) continue;
    if (current.value==null) bar.removeAttribute('value');
    else bar.value=current.value;
  }
}
function message(text,error=false,loading=false){
  roomStatus={text,error,loading};
  renderStatus();
}
// 一条常驻、可关闭的空房提示条（不是弹窗）。状态 A：连素材库都没有，房间只能
// 是空的；状态 B：素材库有内容，但这间房还没有任何家具和演员。两者互斥，
// 判定只读已经拿到的 catalog 结果，不再发网络请求。
const emptyRoomBannerKey='ba-cafe-empty-room-banner';
let emptyRoomBannerState=null, emptyRoomBannerWatch=0;
function emptyRoomBannerDismissed(){
  try{return sessionStorage.getItem(emptyRoomBannerKey)!==null;}catch{return false;}
}
function roomIsEmpty(){
  if(items.size)return false;
  // cast 上并没有 inspect()，只有 choices()；用错会让"有演员"也判成空房。
  try{return !cast?.choices?.().length;}catch{return true;}
}
function hideEmptyRoomBanner(){
  const banner=el('empty-room-banner');
  if(banner)banner.hidden=true;
  emptyRoomBannerState=null;
  if(emptyRoomBannerWatch){clearInterval(emptyRoomBannerWatch);emptyRoomBannerWatch=0;}
}
function showEmptyRoomBanner(state){
  const banner=el('empty-room-banner');
  if(!banner || emptyRoomBannerState===state)return;
  emptyRoomBannerState=state;
  const text=document.createElement('p');
  text.className='empty-room-banner-text';
  const title=document.createElement('strong');
  const detail=document.createElement('span');
  if(state==='roles'){
    title.textContent='角色图鉴已就绪。';
    detail.textContent='点「＋ 添加角色」放入一个造型。此试装未加载家具演出库。';
  }else if(state==='A'){
    title.textContent='没有检测到素材库，所以这间房是空的。';
    const variable=document.createElement('code');
    variable.textContent='BA_ASSET_ROOT';
    detail.append('先去素材库页面挂载或下载素材包；也可以设置环境变量 ',variable,
      ' 指向已解压的素材包，然后刷新此页。');
  }else{
    title.textContent='素材库已就绪，这间房还没有摆东西。';
    detail.textContent='可以先选角色，也可以先摆家具。';
  }
  text.append(title,detail);
  const actions=document.createElement('div');
  actions.className='empty-room-banner-actions';
  const primary=document.createElement('button');
  primary.type='button';
  primary.className='primary';
  if(state==='roles'){
    primary.textContent='打开角色图鉴';
    primary.addEventListener('click',()=>el('open-actors').click());
  }else if(state==='A'){
    primary.id='empty-room-banner-open';
    primary.textContent='打开素材库';
    // 素材页的真实路由是 /resources/（cafe_server 的 FILES 里 assets.html 挂在它下面），
    // 写 /assets.html 会 404。
    primary.addEventListener('click',()=>{location.href='/resources/';});
  }else{
    primary.id='empty-room-banner-furniture';
    primary.textContent='打开家具与演出';
    primary.addEventListener('click',()=>{
      const trigger=el('open-furniture');
      if(trigger && !trigger.disabled)trigger.click();
    });
  }
  const dismiss=document.createElement('button');
  dismiss.type='button';
  dismiss.id='empty-room-banner-dismiss';
  dismiss.textContent='知道了';
  dismiss.addEventListener('click',()=>{
    try{sessionStorage.setItem(emptyRoomBannerKey,state);}catch{}
    hideEmptyRoomBanner();
  });
  if(primary.id==='empty-room-banner-furniture'){
    const add=document.createElement('button');
    add.type='button';add.textContent='＋ 添加角色';add.id='empty-add-actor';
    add.onclick=()=>el('open-actors').click();
    primary.textContent='家具与演出';
    actions.append(add);
  }
  actions.append(primary,dismiss);
  banner.replaceChildren(text,actions);
  banner.hidden=false;
  // 状态 B 在用户摆入第一件家具或第一位演员后自动收起；只读内存计数。
  if(state!=='A' && !emptyRoomBannerWatch){
    emptyRoomBannerWatch=setInterval(()=>{
      if(emptyRoomBannerState!=='A' && !roomIsEmpty())hideEmptyRoomBanner();
    },800);
  }
}
function evaluateEmptyRoomBanner({layoutMissing=false}={}){
  if(emptyRoomBannerDismissed())return;
  const scenes=Array.isArray(catalog?.scenes)?catalog.scenes.length:0;
  const models=Array.isArray(catalog?.actors)?catalog.actors.length:0;
  if(!scenes && !models && !actors.length){showEmptyRoomBanner('A');return;}
  hideEmptyRoomBanner();
  // 存档读不出来时页面已有「已打开空房」的提示，这里不再重复解释空房。
  if(!layoutMissing && roomIsEmpty())showEmptyRoomBanner(!models && !scenes?'roles':'B');
}
function trackModelProgress(viewer,source,name){
  const prefix='正在载入'+name+'… ';
  const current={text:prefix+'等待模型数据',error:false,loading:true};
  const timer=setTimeout(()=>{modelLoads.add(current);renderStatus();},slowLoadMs);
  let measured=false;
  const unsubscribe=observeModelBytes(viewer,source,reading=>{
    measured=true;
    current.text=prefix+reading.text;
    current.value=reading.fraction;
    if (modelLoads.has(current)) renderStatus();
  });
  let preparing=false;
  let hasData=false;
  const start=performance.now();
  const resourceURL=new URL(source);
  resourceURL.hash='';
  const completedRead=entry=>entry.startTime>=start && entry.responseEnd>0;
  function prepare(){
    if (measured) return;
    preparing=true;
    current.text=prefix+'正在准备模型';
    current.value=undefined;
    renderStatus();
  }
  // model-viewer 4.1.0 reports a combined value including the environment.
  // A transfer with no known size can report one model update on its first
  // chunk. Require another model update while the resource is still arriving.
  function progress({detail}){
    const value=detail?.totalProgress;
    if(measured || preparing || detail?.reason!=='model-load' || !(value>0 && value<1))return;
    if(performance.getEntriesByName(resourceURL.href,'resource').some(completedRead)){prepare();return;}
    if(hasData){
      const phase=/^https?:$/.test(resourceURL.protocol)?'正在下载模型':'正在读取模型';
      current.text=prefix+phase+' · 综合加载进度';
      current.value=value;
    }else{
      hasData=true;
      current.text=prefix+'正在读取模型数据';
    }
    renderStatus();
  }
  // A completed resource read also identifies preparation when total size
  // is unknown or before the loader reports its next preparation milestone.
  let observer;
  if(window.PerformanceObserver?.supportedEntryTypes?.includes('resource')){
    observer=new PerformanceObserver(list=>{
      if(list.getEntriesByName(resourceURL.href).some(completedRead))prepare();
    });
    observer.observe({type:'resource'});
  }
  viewer.addEventListener('before-render',prepare,{once:true});
  viewer.addEventListener('progress',progress);
  return ()=>{
    viewer.removeEventListener('before-render',prepare);
    viewer.removeEventListener('progress',progress);
    observer?.disconnect();
    clearTimeout(timer);
    unsubscribe();
    modelLoads.delete(current);
    renderStatus();
  };
}
const failedLoads=new Map();
async function open(viewer,url,name){
  const attempt=failedLoads.get(url)??0;
  // model-viewer remembers rejected loads by full URL. A fragment retries the
  // loader while preserving the HTTP resource URL and its version validator.
  const source=new URL(url,document.baseURI);
  if(attempt)source.hash+='r12-retry-'+attempt;
  const stopProgress=name?trackModelProgress(viewer,source,name):null;
  try{
    await new Promise((resolve,reject)=>{
      function loaded(){viewer.removeEventListener('error',failed);resolve();}
      function failed(){
        viewer.removeEventListener('load',loaded);
        if((failedLoads.get(url)??0)===attempt)failedLoads.set(url,attempt+1);
        reject(Error('无法加载 '+url));
      }
      viewer.addEventListener('load',loaded,{once:true});
      viewer.addEventListener('error',failed,{once:true});
      viewer.src=source.href;
    });
  }finally{stopProgress?.();}
  const symbol=Object.getOwnPropertySymbols(viewer).find(s=>s.description==='scene');
  if (!viewer[symbol]?.model) throw Error('查看器没有返回房间模型');
  return viewer[symbol];
}
async function loadModel(url,name){
  const viewer=document.createElement('model-viewer');
  viewer.className='loader';viewer.loading='eager';viewer.setAttribute('aria-hidden','true');
  document.body.append(viewer);
  try{
    const modelScene=await open(viewer,url,name);
    // 材质纠正表在模型进入场景之前应用，规则只认「GLB 名 + 材质名」双键。
    await applyMaterialFixes(modelScene.model,url);
    return {model:modelScene.model,parser104:modelScene.currentGLTF?.parser,mixer:modelScene.mixer,animations:modelScene.animations,animationsByName:modelScene.animationsByName,releaseLoader:()=>viewer.remove()};
  }catch(error){viewer.remove();throw error;}
}
const frame=()=>{
  if(cast&&readCamera)previousCamera=readCamera(stage);
  frameRoom(stage,config);
  // The camera component applies the programmatic overview on its next
  // render. Refresh the selected object's screen handles after that render.
  if(placeHandles)requestAnimationFrame(()=>requestAnimationFrame(updateMarker));
};
const cameraPose=()=>readCamera(stage);
const restoreCamera=pose=>applyCamera(stage,constrainCameraTarget(pose,config,limited()));
const cameraPrefs=readGlobal();
const limited=()=>cameraPrefs.cameraBounds;
const panCamera=(side,forward)=>panStage(stage,config.step,side,forward,config,limited());
function applyCameraPreferences(values){
  const wasLimited=limited();
  for(const k of ['cameraBounds','nearPrecision','cameraSpeed','orbitSpeed','zoomSpeed']){
    if(typeof values[k]===typeof cameraPrefs[k])cameraPrefs[k]=values[k];
  }
  stage.orbitSensitivity=cameraPrefs.orbitSpeed;
  stage.zoomSensitivity=cameraPrefs.zoomSpeed;
  if(!wasLimited&&limited()&&config&&constrainCameraTarget){
    const {x,y,z}=constrainCameraTarget(stage.getCameraTarget(),config);
    stage.cameraTarget=x+'m '+y+'m '+z+'m';
  }
}
window.addEventListener('ani002:global-applied',e=>applyCameraPreferences(e.detail));
function bounds(row, footprint) {
  let pts;
  const low=footprint.minY, high=footprint.maxY;
  if(!(row.pitch || row.roll)){
    pts=corners(row,footprint);
    const sy=verticalSize(row), y=row.y??0;
    return {minX:Math.min(...pts.map(p=>p.x)),maxX:Math.max(...pts.map(p=>p.x)),
      minZ:Math.min(...pts.map(p=>p.z)),maxZ:Math.max(...pts.map(p=>p.z)),minY:y+low*sy,maxY:y+high*sy};
  }
  pts=[];
  for(const x of [footprint.minX,footprint.maxX])for(const y of [low,high])for(const z of [footprint.minZ,footprint.maxZ])
    pts.push(placedPoint(row,x,y,z));
  return {minX:Math.min(...pts.map(p=>p.x)),maxX:Math.max(...pts.map(p=>p.x)),
          minY:Math.min(...pts.map(p=>p.y)),maxY:Math.max(...pts.map(p=>p.y)),
          minZ:Math.min(...pts.map(p=>p.z)),maxZ:Math.max(...pts.map(p=>p.z))};
}
function isWallItem(row){
  return row && kinds?.get(row.kind)?.placementLayer==='wall';
}
function wallSide(row){return row.yaw===90?'left':'right';}
function onWall(row,side){
  const f=config.floor, inset=kinds.get(row.kind)?.wallMount?0:.008;
  return side==='left'
    ? {...row,z:f.minZ+inset,yaw:90,pitch:0,roll:0}
    : {...row,x:f.maxX-inset,yaw:0,pitch:0,roll:0};
}
function findWallSpace(row,footprint){
  const f=config.floor,step=config.step;
  const heights=[3.5,2.5,4.5,1.5,5.5,.5,6.5].map(n=>n*step);
  for(const side of ['right','left']){
    const axis=side==='left'?'x':'z';
    const min=side==='left'?f.minX:f.minZ;
    const max=side==='left'?f.maxX:f.maxZ;
    const center=(min+max)/2;
    const positions=Array.from({length:Math.ceil((max-min)/step)},(_,i)=>min+(i+.5)*step)
      .sort((a,b)=>Math.abs(a-center)-Math.abs(b-center));
    for(const y of heights)for(const along of positions){
      const candidate=onWall({...row,y,[axis]:along},side);
      if(!fit(candidate,footprint))return candidate;
    }
  }
  throw Error('当前墙面没有放得下这件墙饰的位置。');
}
function isFloorRug(row){
  return kinds.get(row.kind)?.placementLayer==='rug' && levelOnFloor(row);
}
function fit(row, footprint) {
  const a=bounds(row,footprint), f=config.floor, eps=1e-6;
  if(isWallItem(row)){
    const left=wallSide(row)==='left';
    const edge=left ? a.minX<f.minX-eps||a.maxX>f.maxX+eps : a.minZ<f.minZ-eps||a.maxZ>f.maxZ+eps;
    if(edge || a.minY < -eps || a.maxY > 7*config.step+eps)return '墙饰超出墙面。';
    const mounted=onWall(row,wallSide(row));
    if(Math.abs(row.x-mounted.x)>eps || Math.abs(row.z-mounted.z)>eps ||
       row.yaw!==mounted.yaw || row.pitch || row.roll)return '墙饰需沿墙面摆放。';
  }else if (a.minX<f.minX-eps||a.maxX>f.maxX+eps||a.minZ<f.minZ-eps||a.maxZ>f.maxZ+eps) return '家具超出地板。';
  for (const it of items.values()){
    if(it.row.id===row.id || isFloorRug(row)!==isFloorRug(it.row))continue;
    const b=bounds(it.row,it.footprint);
    if(a.maxY>b.minY+eps&&b.maxY>a.minY+eps&&a.maxX>b.minX+eps&&b.maxX>a.minX+eps&&a.maxZ>b.minZ+eps&&b.maxZ>a.minZ+eps)
      return '与「'+kinds.get(it.row.kind).name+'」重叠。';
  }
  return '';
}
function findSpace(row,footprint){
  if(isWallItem(row))return findWallSpace(row,footprint);
  const f=config.floor,step=config.step,points=[];
  for(let ix=Math.ceil(f.minX/step);ix<=Math.floor(f.maxX/step);ix++){
    for(let iz=Math.ceil(f.minZ/step);iz<=Math.floor(f.maxZ/step);iz++)
      points.push({x:ix*step,z:iz*step});
  }
  points.sort((a,b)=>Math.hypot(a.x-row.x,a.z-row.z)-Math.hypot(b.x-row.x,b.z-row.z));
  for(const yaw of [row.yaw,(row.yaw+90)%360])for(const p of points){
    const next={...row,...p,yaw};
      if(!fit(next,footprint)){
        const area=bounds(next,footprint);
        if(isFloorRug(next) || !(cast?.rows()??[]).some(a=>standingInArea(a,area)))return next;
      }
  }
  throw Error('当前房间没有放得下这件家具的空位。');
}
function actorArea(actor){
  const customSize=['sx','sy','sz'].some(k=>Math.abs((actor.scale??1)*(actor[k]??1)-1)>1e-6);
  if(actor.id && (customSize || actor.pitch || actor.roll)){
    const footprint=cast?.actorFootprint(actor.id);
    if(footprint)return bounds(actor,footprint);
  }
  const r=standingRadius(actor),y=actor.y??0;
  return {minX:actor.x-r,maxX:actor.x+r,minZ:actor.z-r,maxZ:actor.z+r,minY:y,maxY:y+verticalSize(actor)};
}
function overlapVolume(a,b){
  const dx=Math.min(a.maxX,b.maxX)-Math.max(a.minX,b.minX);
  const dy=Math.min(a.maxY,b.maxY)-Math.max(a.minY,b.minY);
  const dz=Math.min(a.maxZ,b.maxZ)-Math.max(a.minZ,b.minZ);
  return dx>1e-6 && dy>1e-6 && dz>1e-6 ? dx*dy*dz : 0;
}
function standingInArea(actor,area){
  return overlapVolume(actorArea(actor),area)>0;
}
function actorPlacementError(row,previous){
  const next=actorArea(row), old=actorArea(previous), floor=config.floor;
  // An older layout can already protrude. Moving away in small drags must work.
  for(const side of ['minX','maxX','minZ','maxZ']){
    const sign=side.startsWith('min')?-1:1;
    if(sign*(next[side]-floor[side])>Math.max(0,sign*(old[side]-floor[side]))+1e-6)
      return '演员已到达地板边缘。';
  }
  for(const it of items.values()){
    if(isFloorRug(it.row))continue;
    const area=bounds(it.row,it.footprint);
    if(overlapVolume(next,area)>overlapVolume(old,area)+1e-9)
      return '这里已有家具，请选一块空地。';
  }
  return '';
}
async function prepare(row, instanceModel){
  const world=new scene.model.constructor();
  world.name='R12_'+row.id;world.visible=false;scene.model.add(world);
  let group, child;
  try{
    const cfg=kinds.get(row.kind);
    if(cfg.victory){
      const {createRoomVictory}=await import('./room-victory.js');
      const seatModels=Object.fromEntries(Object.entries(row.victoryCast??{}).map(([seat,id])=>{
        const model=actors.find(actor=>actor.id===id && actor.library);
        if(!model)throw Error('没有安装联合胜利席位使用的造型。');
        return [seat,model];
      }));
      group=await createRoomVictory({world,definition:cfg.victory,loadModel,seatModels,redraw:()=>scene.queueRender()});
    }else if(cfg.racing && cast && row.racingSeats){
      group=await createRacingRoomGroup({world,seats:row.racingSeats,loadModel,getJSON});
    }else if(cfg.pairedRoles && cast && row.groupSeats){
      const seatModels=cfg.allowRetarget ? Object.fromEntries(Object.entries(row.groupSeats)
        .map(([role,id])=>[role,cast.seatCandidate(id)])) : {};
      group=await createPairedFurniture({world,definition:cfg,seats:row.groupSeats,loadModel,seatModels});
    }else if(instanceModel || row.actor){
      const {createCafeGroup}=await import('./cafe-group.js');
      group=await createCafeGroup({world,stageScene:scene,sceneId:row.kind,actorId:instanceModel?.id??row.actor,
        catalog,library:instanceModel?[instanceModel]:actors,loadModel,getJSON});
      if(cfg.idleTimeline)group.setMode('interaction');
      if(instanceModel){
        try { group.inspect(); }
        catch { throw Error(instanceModel.name+' 的席位姿势无法读取。请核对骨盆、头与左右手的 BA 骨架映射。'); }
      }
    }else{
      child=await loadModel(cfg.furniture,cfg.name);child.mixer.stopAllAction();world.add(child.model);
      if(cfg.deviceIdle){
        const {index,clip,clipIn=0}=cfg.deviceIdle;
        const idle=child.animations[index];
        if(idle?.name!==clip)throw Error('家具空闲原片索引不匹配 '+clip);
        const idlePose=child.mixer.clipAction(idle,child.model);
        idlePose.reset().play();
        idlePose.paused=true;
        idlePose.time=clipIn;
        child.mixer.update(0);
      }
      if(cfg.placementLayer==='rug')child.model.traverse(node=>{
        if(!node.isMesh || !node.material)return;
        // The source rug is almost coplanar with the tiled floor. Bias its
        // raster depth only, keeping measured bounds and instance pose exact.
        for(const material of [node.material].flat()){
          material.polygonOffset=true;
          material.polygonOffsetFactor=-1;
          material.polygonOffsetUnits=-4;
        }
      });
    }
    const footprint=cfg.wallMount?.footprint ?? (group ? group.footprint : measureFootprint(child.model,world));
    if(!footprint)throw Error('该家具没有可用的地面轮廓');
    const wallOpening=cfg.wallMount?wallOpenings.attach(world):null;
    return {world,group,row,footprint,wallOpening,seatStart:clock-(row.seatTime??0),
      dispose(){
        if(group?.victory)group.fittingKeys.forEach(key=>cast?.fitting?.drop(key));
        wallOpening?.dispose();group?.dispose();child?.releaseLoader();world.removeFromParent();}};
  }catch(error){group?.dispose();child?.releaseLoader();world.removeFromParent();throw error;}
}
function setFurnitureVisibility(it,visible){
  if(it.group && !it.group.victory){
    // cafe-group marks only the furniture meshes, leaving the seated actor
    // and its interaction effects alive while the furniture is hidden.
    const targets=[];
    it.world.traverse(node=>{if(node.isMesh && node.userData.cafeFurnitureGeometry)targets.push(node);});
    setTargetsVisible(targets,visible);
    return;
  }
  it.world.visible=visible;
}
function position(it){
  placeOnFloor(it.world,it.row,config.floorY??0);
  it.group?.sample(seatTime(it));
  // Hidden furniture remains in the layout and selectable from the object
  // list; only its rendered instance is suppressed.
  it.world.visible=true;
  setFurnitureVisibility(it,!it.row.hidden);
  scene.queueRender();
}
function seatTime(it){
  if(!it.group || it.row.seatPaused)return it.row.seatTime??0;
  return Math.max(0,clock-it.seatStart);
}
function setSeatPlaying(it,on,elapsed=seatTime(it)){
  if(on && it.group.victory)delete it.row.victoryStopped;
  it.group.sample(elapsed);
  cast?.syncAppearance();
  it.row.seatTime=elapsed;it.row.seatPaused=!on;it.seatStart=clock-elapsed;
  if(!on)for(const id of occupiedActors(it.row))cue('seat-pause',id,it.row.id);
  controls();scene.queueRender();requestTick();
}
async function install(row, search=false, instanceModel=null,focus=true,beforeCommit=null){
  const it=await prepare(row,instanceModel);
  try{
    if(search)it.row=findSpace(row,it.footprint);
    const conflict=fit(it.row,it.footprint);
    if(conflict)throw Error(conflict);
    if(beforeCommit)await beforeCommit();
    position(it);
  }catch(error){it.dispose();throw error;}
  items.get(row.id)?.dispose();items.set(row.id,it);
  if(it.wallOpening)wallOpenings.refresh(items.values());
  if(focus){cast?.deselect();selected=row.id;}
  navigationChanged();requestTick();
}
async function installEdited(...args){
  await install(...args);
  markLayoutEdited();
}
const explicitSeats=row=>row.racingSeats??row.groupSeats;
function seatRoot(seatId,id){
  const it=items.get(seatId);
  if(!it?.group)return null;
  // Use only the current room instance, never a preset, a prop or a hidden donor.
  if(explicitSeats(it.row))return it.group.actorRoots?.[id]??null;
  return it.row.occupant===id?it.group.actorRoot:null;
}
const occupiedActors=row=>explicitSeats(row)?Object.values(explicitSeats(row)):row.occupant?[row.occupant]:[];
async function occupy(it,id,assertActive){
  const model=cast.seatCandidate(id);
  if(!model || !kinds.get(it.row.kind)?.donor || it.row.actor
    || [...items.values()].some(other=>occupiedActors(other.row).includes(id) && other!==it)
    || (it.row.occupant && (it.row.occupant!==id || it.group)))throw Error('演员或席位已被占用，无法入席。');
  await install({...it.row,occupant:id,seatTime:it.row.seatTime??0},false,model,autoSeat?.phase!=='walking',assertActive);
  cast.setSeat(id,it.row.id);
}
const seatRoles=definition=>definition?.racing?racingRoles:definition?.pairedRoles;
async function assignGroupSeats(it,selection,restore=false,beforeCommit=null){
  const definition=it && kinds.get(it.row.kind);
  const roles=seatRoles(definition);
  if(!roles)throw Error('请选择房内多人互动家具。');
  const field=definition.racing?'racingSeats':'groupSeats';
  const seats=Object.fromEntries(Object.entries(selection).filter(([,id])=>id));
  const previous=occupiedActors(it.row);
  const next=Object.values(seats);
  if(definition.pairedRoles && next.length && next.length!==Object.keys(roles).length)
    throw Error('请选齐原班演员，再应用席位。');
  for(const [role,id] of Object.entries(seats)){
    const actor=cast.row(id);
    const replaceable=definition.allowRetarget && cast.seatCandidate(id)?.url;
    if(!actor || !roles[role] || (!replaceable && actor.model!==roles[role].model) || (actor.seatId && actor.seatId!==it.row.id)
      || [...items.values()].some(other=>other!==it && occupiedActors(other.row).includes(id)))
      throw Error(definition.allowRetarget?'请选择一位能入席且空闲的演员。':'席位只接受对应造型的空闲演员。');
  }
  if(new Set(next).size!==next.length)throw Error('同一演员只能占一个席位。');
  if(!restore && next.length===previous.length &&
    Object.entries(seats).every(([role,id])=>explicitSeats(it.row)?.[role]===id))return;
  if(!restore)for(const id of next)if(!previous.includes(id))await manualActor(id);
  const keptTime=restore ? it.row.seatTime??0 : definition.pairedRoles && it.group ? seatTime(it) : 0;
  const {racingSeats,groupSeats,seatTime:oldTime,seatPaused,...row}=it.row;
  await install(next.length?{...row,[field]:seats,seatTime:keptTime,seatPaused:seatPaused??false}:row,
    false,null,!restore,beforeCommit);
  for(const id of previous)if(!next.includes(id)){
    cast.setSeat(id,null);manualActors.delete(id);cue('seat-leave',id,row.id);
  }
  for(const id of next){
    cast.setSeat(id,row.id);
    if(!restore && !previous.includes(id))cue('seat-enter',id,row.id);
  }
  if(!restore)markLayoutEdited();
}
async function restoreSeats(){
  const failures=[];
  for(const it of items.values()){
    if(explicitSeats(it.row) && !it.group){
      try{await assignGroupSeats(it,explicitSeats(it.row),true);}
      catch(error){
        const actors=occupiedActors(it.row);
        delete it.row.racingSeats;delete it.row.groupSeats;delete it.row.seatTime;delete it.row.seatPaused;
        for(const id of actors)cast.setSeat(id,null);
        failures.push(kinds.get(it.row.kind).name+'席位暂无法恢复。'+error.message);
      }
      continue;
    }
    const id=it.row.occupant;
    if(!id || it.group || !cast.seatCandidate(id))continue;
    try{await occupy(it,id);}
    catch(error){
      // Keep the actor available when its rig cannot bind; the old on-disk layout is untouched.
      delete it.row.occupant;delete it.row.seatTime;
      cast.setSeat(id,null);
      failures.push(kinds.get(it.row.kind).name+'恢复入席失败，演员已回到原位。'+error.message);
    }
  }
  return failures;
}
function walkGoal(row,radius=visitorRadius){
  const entry=entrances[row.kind];
  const scale=row.scale??1, yaw=(entry.yaw+row.yaw)%360;
  const clearance=Math.max(0,radius-visitorRadius*scale*(row.sz??1));
  const goal=placedPoint(row,entry.x,0,entry.z);
  return {x:goal.x-clearance*Math.sin(yaw*Math.PI/180),z:goal.z-clearance*Math.cos(yaw*Math.PI/180),yaw};
}
function walkTick(delta){
  if(!walk || walk.done)return;
  // Only advance by time we can visibly animate after a rendering stall.
  const dt=Math.min(delta,.1);
  walk.elapsed+=dt;
  const next=walk.points[walk.next],dx=next?next.x-walk.x:0,dz=next?next.z-walk.z:0;
  const distance=Math.hypot(dx,dz);
  const heading=distance>1e-7?Math.atan2(dx,dz)*180/Math.PI:walk.goal.yaw;
  const turn=((heading-walk.yaw+540)%360)-180;
  walk.yaw=(walk.yaw+Math.sign(turn)*Math.min(Math.abs(turn),dt*420)+360)%360;
  if(next){
    const alignment=Math.max(0,Math.cos((heading-walk.yaw)*Math.PI/180));
    const travel=walkSpeed*dt*alignment;
    if(distance<=travel+1e-7){walk.x=next.x;walk.z=next.z;walk.next++;}
    else {walk.x+=dx*travel/distance;walk.z+=dz*travel/distance;}
  }
  cast.walkPose(walk.actorId,walk,walk.elapsed);
  if(!next && Math.abs(turn)<=dt*420){
    walk.done=true;
    walk.resolve(true);
  }
}
function openEntrance(it){
  return it && entrances[it.row.kind] && levelOnFloor(it.row) && !it.row.occupant && !it.row.actor;
}
function walkContext(id){
  const free=cast.rows(),start=free.find(a=>a.id===id),height=verticalSize(start);
  const obstacles=[];
  for(const {row,footprint} of items.values()){
    if(isFloorRug(row))continue;
    const area=bounds(row,footprint);
    if(area.maxY<0 || area.minY>height)continue;
    if(row.pitch || row.roll){obstacles.push(area);continue;}
    const sx=(row.scale??1)*(row.sx??1),sz=(row.scale??1)*(row.sz??1);
    obstacles.push({originX:row.x,originZ:row.z,yaw:row.yaw,minX:footprint.minX*sx,maxX:footprint.maxX*sx,
      minZ:footprint.minZ*sz,maxZ:footprint.maxZ*sz});
  }
  for(const a of free){
    const r=standingRadius(a);
    if(a.id!==id && (a.y??0)<=height && (a.y??0)+verticalSize(a)>=0)
      obstacles.push({minX:a.x-r,maxX:a.x+r,minZ:a.z-r,maxZ:a.z+r});
  }
  return {start,floor:config.floor,obstacles,step:config.step/2,radius:standingRadius(start)};
}
function seatRoute(it,context){
  const goal=walkGoal(it.row,context.radius), points=planWalk({...context,goal});
  return points ? {start:context.start,goal,points} : null;
}
async function walkToSeat(it,id,planned){
  if(!openEntrance(it))throw Error('请选择空席与一位自由演员。');
  const name=kinds.get(it.row.kind).name;
  const route=planned??seatRoute(it,walkContext(id));
  if(!route)throw Error('走不到「'+name+'」。请在俯视图的橙色圆环处留出入口，检查沿途和演员脚下是否有空地。');
  const {start,goal,points}=route;
  cast.startWalk(id);
  let seated=false,stopSent=false;
  try{
    const arrival=new Promise((resolve,reject)=>{
      walk={actorId:id,itemId:it.row.id,goal,points,next:1,x:start.x,z:start.z,yaw:start.yaw,
        elapsed:0,done:false,resolve,reject};
    });
    controls();message('正走向「'+name+'」。');requestTick();cue('walk-start',id,it.row.id);
    const arrived=await arrival;
    cue('walk-stop',id,it.row.id,arrived?'arrived':'cancelled');stopSent=true;
    if(!arrived){message('行走已取消，演员已回到起点。');return;}
    controls();
    await occupy(it,id);seated=true;cue('seat-enter',id,it.row.id);
    message('已到达「'+name+'」并入席。');
    return true;
  }finally{
    if(!stopSent)cue('walk-stop',id,it.row.id,'interrupted');
    walk=null;
    cast.finishWalk(id,seated?goal:null);
    scene.queueRender();
  }
}
function cancelWalk(){
  if(walk && !walk.done){walk.done=true;walk.resolve(false);}
}
// H58 trial walk is a reversible preview. The row and save payload never receive its pose.
function trialSync(){if(trialWalk&&cast&&!cast.trialWalkActive(trialWalk.actorId))trialWalk=null;}
function trialLineGoal(actor){
  if(!actor||actor.seatId!==null)return null;
  const yaw=(actor.yaw??0)*Math.PI/180,goal={x:actor.x+Math.sin(yaw)*trialLineDistance,z:actor.z+Math.cos(yaw)*trialLineDistance};
  const context=walkContext(actor.id);if(!context||!context.start)return null;
  const points=planWalk({...context,goal});if(!points||points.length!==2)return null;
  const last=points[points.length-1];if(Math.abs(last.x-goal.x)>1e-6||Math.abs(last.z-goal.z)>1e-6)return null;
  return {x:goal.x,z:goal.z,yaw:actor.yaw??0,distance:trialLineDistance,points};
}
function trialLineStillClear(actor,goal){
  if(Math.hypot(actor.x-goal.x,actor.z-goal.z)<=1e-6)return true;
  const context=walkContext(actor.id);if(!context||!context.start)return false;
  const points=planWalk({...context,goal:{x:goal.x,z:goal.z,yaw:goal.yaw}});
  if(!points||points.length!==2)return false;
  const first=points[0],last=points[1];
  return Math.hypot(first.x-actor.x,first.z-actor.z)<=1e-3&&Math.hypot(last.x-goal.x,last.z-goal.z)<=1e-6;
}
function handleTrialStopped(id,reason){
  if(trialWalk&&trialWalk.actorId===id){trialWalk=null;controls();scene.queueRender();requestTick();
    if(reason==='obstacle')message('前方路线出现阻碍，试走已停止并恢复原位；没有绕行。');
    else if(['mutation','source-change','clip-change','placement','selection','seat','walk'].includes(reason))message('试走已停止，已恢复原位与借演选择。');}
}
function stopTrialWalk(reason='stopped',quiet=false){
  trialSync();if(!trialWalk)return false;const id=trialWalk.actorId;trialWalk=null;let stopped=false;
  try{stopped=cast?.trialWalkStop?.(id,reason)??false;}catch(error){message(error.message,true);}
  controls();scene.queueRender();requestTick();
  if(!quiet&&stopped)message(reason==='obstacle'?'前方路线出现阻碍，试走已停止并恢复原位；没有绕行.':reason==='line-done'?'已到终点，停止回原位。':'试走已停止，已恢复原位与借演选择。');
  return stopped;
}
function startTrialWalk(mode='inplace'){
  if(!cast)return false;const actor=cast.current();if(!actor)return false;
  const info=cast.trialWalkInfo(actor.id);if(!info.available){message(info.reason||'当前不能试走。',true);controls();return false;}
  if(trialWalk)stopTrialWalk('restart',true);
  const lineMode=mode==='line';let goal=null;
  if(lineMode){goal=trialLineGoal(actor);if(!goal){message('前方 1 米内没有安全直线路径，已保留原地预览；不会绕开障碍或自动寻路。',true);controls();return false;}}
  try{cast.trialWalkStart(actor.id);cast.trialWalkSetMode?.(actor.id,lineMode?'line':'inplace');}
  catch(error){message(error.message,true);controls();return false;}
  trialWalk={actorId:actor.id,mode:lineMode?'line':'inplace',start:{x:actor.x,z:actor.z,yaw:actor.yaw??0},goal,elapsed:0,distance:0,reachedEnd:false};
  cast.walkPose(actor.id,{x:actor.x,z:actor.z,yaw:actor.yaw??0},0);controls();scene.queueRender();requestTick();
  message(lineMode?'开始直线试走（最多 1 米）：只预览借来的走路片段，可随时停止并回原位。':'开始原地试走：只播放借来的走路片段，场上位置不变，可随时停止。');
  return true;
}
function advanceTrial(delta){
  trialSync();if(!trialWalk||!cast)return;
  const actor=cast.current();if(!actor||actor.id!==trialWalk.actorId){stopTrialWalk('selection',true);return;}
  if(trialWalk.mode==='line'&&trialWalk.goal&&!trialLineStillClear(actor,trialWalk.goal)){stopTrialWalk('obstacle',true);return;}
  if(trialWalk.reachedEnd)return;
  const dt=Math.min(Number(delta)||0,0.1);if(dt<=0)return;
  let x=trialWalk.start.x,z=trialWalk.start.z,yaw=trialWalk.start.yaw,phaseDt=dt;
  if(trialWalk.mode==='line'&&trialWalk.goal){
    const max=trialWalk.goal.distance,remaining=Math.max(0,max-trialWalk.distance),travel=Math.min(remaining,walkSpeed*dt);
    phaseDt=walkSpeed>0?Math.min(dt,travel/walkSpeed):0;
    trialWalk.distance=Math.min(max,trialWalk.distance+travel);
    const t=max>0?trialWalk.distance/max:1;
    x=trialWalk.start.x+(trialWalk.goal.x-trialWalk.start.x)*t;z=trialWalk.start.z+(trialWalk.goal.z-trialWalk.start.z)*t;yaw=trialWalk.goal.yaw;
    if(trialWalk.distance>=max-1e-6){trialWalk.distance=max;trialWalk.reachedEnd=true;}
  }
  trialWalk.elapsed+=phaseDt;
  cast.walkPose(trialWalk.actorId,{x,z,yaw},trialWalk.elapsed);
  if(trialWalk.reachedEnd){controls();message('已到终点，点「停止试走」回到原位。');}
}
function updateTrialWalkUi(actor,locked=false){
  const panel=el('trial-walk-panel');if(!panel)return;trialSync();
  const info=actor&&cast?cast.trialWalkInfo(actor.id):null,eligible=Boolean(info&&info.available);
  const special=Boolean(info?.special94);
  panel.hidden=!(eligible||special);
  const settings=el('trial-walk-settings');
  if(!eligible){
    if(settings)settings.hidden=true;
    if(!special)return;
    for(const id of ['trial-walk-inplace','trial-walk-line','trial-walk-stop']){const button=el(id);if(button)button.hidden=true;}
    if(settings){settings.hidden=info.enabled94;settings.onclick=()=>{
      if(window.parent===window)window.ANI002Settings?.open?.('extremeBorrow');
      else if(document.referrer)parent.postMessage({channel:'ani002:stage-appearance:v1',kind:'open-room-settings',field:'extremeBorrow'},new URL(document.referrer).origin);
    };}
    const hint=el('trial-walk-hint');
    const help=info.enabled94?'已开启实验。选动作来源后可借用待机或走路。':'开启「极限兼容（实验）」后可以借演，可能滑步或穿模。';
    const msg=info.enabled94&&info.blocked94?info.reason:help;
    if(hint&&hint.textContent!==msg)hint.textContent=msg;
    return;
  }
  if(settings)settings.hidden=true;
  const active=Boolean(trialWalk&&trialWalk.actorId===actor.id),lineAvailable=active?Boolean(trialWalk.mode==='line'&&trialWalk.goal):Boolean(trialLineGoal(actor));
  const inBtn=el('trial-walk-inplace'),lineBtn=el('trial-walk-line'),stopBtn=el('trial-walk-stop'),hint=el('trial-walk-hint');
  if(inBtn){inBtn.hidden=active;inBtn.disabled=Boolean(locked);}
  if(lineBtn){lineBtn.hidden=active;lineBtn.disabled=Boolean(locked)||!lineAvailable;lineBtn.textContent=lineAvailable?'直线试走 1 米':'无安全直线（仅原地）';
    lineBtn.title=lineAvailable?'沿当前朝向直线预览最多 1 米；停止后恢复原位。':'前方 1 米内没有安全直线路径；保持原地预览，不会绕开障碍或自动寻路。';}
  if(stopBtn){stopBtn.hidden=!active;stopBtn.disabled=Boolean(locked);}
  let text='';
  if(active&&trialWalk.reachedEnd)text='已到终点，停止回原位。';
  else if(active&&trialWalk.mode==='line'&&trialWalk.goal)text='直线试走中：已前进 '+trialWalk.distance.toFixed(2)+' 米（上限 1.0 米）。停止后恢复原位与借演选择。';
  else if(active)text='原地预览中：只播放借来的走路片段，场上位置不变。停止后恢复原位与借演选择。';
  else text='仅预览，停止后回原位，位移不保存。暂不支持自动巡游。'+(lineAvailable?'':' 前方有障碍，只能原地试走。');
  if(hint&&hint.textContent!==text)hint.textContent=text;
}
function actorWantsToWander(id){
  const mode=wanderOverrides.get(id);
  if(mode)return mode==='wander';
  return wanderRequested && (!layoutWalkers || layoutWalkers.has(id));
}
function syncWandering(){
  const enabled=wanderRequested || [...wanderOverrides.values()].includes('wander');
  candidateWander?.setEnabled(enabled && !visitors.size && !autoWork);
}
function finishSeatChoice(id){
  cast.endSeatWait(id);
  visitors.delete(id);
  if(autoSeat?.actorId===id)autoSeat=null;
  syncWandering();
}
async function manualActor(id){
  candidateWander?.interrupt(id);
  const previous={manual:manualActors.has(id),visiting:visitors.has(id)};
  manualActors.add(id);
  if(autoWork && walk?.actorId===id){
    cancelWalk();await autoWork;
  }
  finishSeatChoice(id);
  return previous;
}
function rollbackActor(id,previous){
  if(previous.manual)return;
  manualActors.delete(id);
  if(previous.visiting && cast.canWalk(id)){
    cast.startSeatWait(id);visitors.add(id);navigationChanged();
  }
}
// Furniture and standing actors can change a route. Coalesce edits while the
// room is busy and evaluate again after it unlocks; idle animation changes no routes.
function navigationChanged(){
  candidateWander?.invalidate();
  if(performances)queueMicrotask(()=>performances.update(motionBusy || (busy && !canInterruptWalk())));
  if(!visitors.size)return;
  visitDirty=true;
  if(!busy && !manualQueued)queueMicrotask(checkAutoSeat);
}
function checkAutoSeat(){
  if(!playing || busy || motionBusy || autoWork || manualQueued || document.hidden || !visitDirty || !visitors.size)return;
  visitDirty=false;
  const entrancesInRoom=[...items.values()].filter(it=>entrances[it.row.kind] && levelOnFloor(it.row)),empty=entrancesInRoom.filter(openEntrance);
  let best=null, shortest=Infinity;
  for(const id of visitors){
    const context=walkContext(id);
    if(!context.start || manualActors.has(id)){finishSeatChoice(id);continue;}
    for(const it of empty){
      const route=seatRoute(it,context);
      if(!route)continue;
      let length=0;
      for(let i=1;i<route.points.length;i++){
        const a=route.points[i-1], b=route.points[i];
        length+=Math.hypot(b.x-a.x,b.z-a.z);
      }
      if(length<shortest-1e-6){shortest=length;best={it,route,id};}
    }
  }
  if(!best){
    const id=visitors.values().next().value;
    autoSeat=id?{actorId:id,phase:'waiting',name:cast.actorName(id),
      reason:empty.length?'有 '+empty.length+' 个空席，通往入口的路被挡住了。':entrancesInRoom.length?'可步行入席的位置都有人。':'请先摆入白子课桌或晴奈长椅。'}:null;
    autoSeatControls();return;
  }
  const {id,it,route}=best;
  autoSeat={actorId:id,name:cast.actorName(id),phase:'walking',destination:kinds.get(it.row.kind).name};
  autoWork=action(async()=>{
    try{
      await walkToSeat(it,id,route);
      if(cast.row(id)?.seatId || manualActors.has(id) || !visitors.has(id))finishSeatChoice(id);
      else cast.startSeatWait(id);
    }catch(error){finishSeatChoice(id);throw error;}
  }).finally(()=>{
    autoWork=null;autoSeat=null;syncWandering();autoSeatControls();navigationChanged();
  });
}
function canInterruptWalk(){return autoSeat?.phase==='walking' && walk && !walk.done;}
function startVisitors(){
  if(busy || visitors.size)return;
  for(const a of cast.choices()){
    if(a.seatId || manualActors.has(a.id) || cast.performance(a.id) || !cast.canWalk(a.id) || !cast.playback(a.id)?.walkReady)continue;
    try{cast.startSeatWait(a.id);visitors.add(a.id);}catch(error){message(error.message,true);}
  }
  if(!visitors.size){message('暂无可找座的自由访客。请让可入座的演员回到本人待机，再找空席。');return;}
  autoSeatControls();navigationChanged();requestTick();
}
function autoSeatControls(){
  const noActors=cast?.choices().length===0;
  el('visit').disabled=!cast || busy || visitors.size>0 || noActors;
  el('visit').title=noActors?'先添加至少一名演员，再使用找空席。':'让未入席且可走动的演员自动寻找空席。';
  el('visit').setAttribute('aria-pressed',String(visitors.size>0));
  el('visiting').hidden=!visitors.size;
  el('auto-seat-state').textContent=autoSeat?autoSeat.name+(autoSeat.phase==='waiting'?'正在等座。'+autoSeat.reason:'正在走向「'+autoSeat.destination+'」。'):'正在检查可达空席。';
}
function seatControls(it){
  const panel=el('seat-controls'),list=el('seat-instance'),prior=list.value;
  panel.hidden=!it || !kinds.get(it.row.kind)?.donor;
  if(panel.hidden)return;
  const id=it.row.occupant, choices=cast?.choices()??[];
  const available=choices.filter(a=>!a.seatId || a.id===id);
  list.replaceChildren(...available.map(a=>new Option(a.name,a.id)));
  if(id && !available.length)list.add(new Option('等待关联原模型',id));
  if(available.some(a=>a.id===prior))list.value=prior;
  const blocked=Boolean(id || it.row.actor);
  list.disabled=(busy&&!canInterruptWalk())||!available.length;
  el('seat-enter').disabled=list.disabled||blocked;
  el('seat-walk').hidden=!entrances[it.row.kind];
  updateWalkButton(it);
  el('walk-cancel').hidden=!walk || walk.done || autoSeat?.phase==='walking';
  el('seat-leave').disabled=busy||!id;
  el('seat-state').textContent=walk?.itemId===it.row.id?'访客正在前往这处席位。':id&&!it.group?'已为待找回的演员保留席位。':'';
}
function updateWalkButton(it){
  const list=el('seat-instance'),button=el('seat-walk');
  button.disabled=list.disabled||Boolean(it.row.actor||it.row.occupant)||!levelOnFloor(it.row)||!cast?.canWalk(list.value);
  button.title=levelOnFloor(it.row)?'让可步行的地面演员走向入口':'将家具落地摆正后可步行入席，当前可直接出演';
}
function placementState(kind,id){
  const row=kind==='actor'?cast?.row(id):kind==='item'?items.get(id)?.row:null;
  return row?placementStateValues(row):null;
}
function placementKey(kind,id){return kind+':'+id;}
function samePlacement(a,b){return Boolean(a&&b)&&transformFields.every(key=>a[key]===b[key]);}
function recordPlacementEdit(kind,id,before,after=placementState(kind,id)){
  const key=placementKey(kind,id);
  if(placementDrag?.key===key)return;
  const transform=placementStateValues(before);
  if(samePlacement(transform,after))return;
  undoPlacements.set(key,{kind,id,transform});
  markLayoutEdited();
  updateUndoButton();
}
function placementStateValues(row){
  return Object.fromEntries(transformFields.map(key=>[key,row[key]??({y:0,pitch:0,roll:0,scale:1,sx:1,sy:1,sz:1}[key]??row[key])]));
}
function updateUndoButton(){
  const button=el('undo-placement');if(!button)return;
  const actor=cast?.current(),kind=actor?'actor':selected?'item':null,id=actor?.id??selected;
  const record=kind&&undoPlacements.get(placementKey(kind,id));
  button.hidden=undoPlacements.size===0;
  button.disabled=!record||busy||motionBusy;
  button.textContent=record?'还原上次摆位':'选择可还原的对象';
  button.title=record?'将当前对象还原到上次有效摆位前；若受碰撞等规则阻止，会保留当前位置。':'从上方对象列表选择有摆位记录的演员或家具。';
}
function onPlacementDragStart(event){
  const id=event.detail?.id;if(typeof id!=='string')return;
  const actor=cast?.row(id),kind=actor?'actor':items.has(id)?'item':null;
  if(!kind)return;
  const key=placementKey(kind,id),previous=undoPlacements.get(key);
  placementDrag={kind,id,key,before:placementStateValues(actor??items.get(id).row),
    previousUndo:previous?{...previous,transform:{...previous.transform}}:null};
}
function onPlacementDragEnd(event){
  placementConflict=null;
  updateMarker();
  const drag=placementDrag;if(!drag||event.detail?.id!==drag.id)return;
  const after=placementState(drag.kind,drag.id);
  if(event.detail?.cancelled){
    if(samePlacement(drag.before,after)){
      if(drag.previousUndo)undoPlacements.set(drag.key,drag.previousUndo);else undoPlacements.delete(drag.key);
      message('已取消拖动。');
    }else{
      try{
        applyTransform(drag.kind,drag.id,drag.before);
        if(drag.previousUndo)undoPlacements.set(drag.key,drag.previousUndo);else undoPlacements.delete(drag.key);
        message('已取消拖动并恢复到起点。');
      }catch(error){
        undoPlacements.set(drag.key,{kind:drag.kind,id:drag.id,transform:drag.before});
        markLayoutEdited();
        message('取消拖动未能恢复到起点；可用“还原上次摆位”恢复。'+error.message,true);
      }
    }
    placementDrag=null;
    controls();
    return;
  }
  placementDrag=null;
  if(after&&!samePlacement(drag.before,after)){
    undoPlacements.set(drag.key,{kind:drag.kind,id:drag.id,transform:drag.before});
    markLayoutEdited();
  }
  updateUndoButton();
}
function undoPlacement(){
  const actor=cast?.current(),kind=actor?'actor':selected?'item':null,id=actor?.id??selected;
  if(!kind)return;
  const key=placementKey(kind,id),record=undoPlacements.get(key);
  if(!record)return;
  try{
    applyTransform(kind,id,record.transform);
    undoPlacements.delete(key);
    message('已还原该对象的上次摆位。');
  }catch(error){message('无法还原摆位。'+error.message,true);}
  controls();
}
function move(changes,id=selected){
  const it=items.get(id);if(!it||busy)return;
  let row={...it.row,...changes};
  if(isWallItem(row))row=onWall(row,wallSide(row));
  const conflict=fit(row,it.footprint);
  if(conflict){showPlacementConflict(it,row);message('保持原位。'+conflict,true);return;}
  const area=bounds(row,it.footprint),oldArea=bounds(it.row,it.footprint);
  for(const actor of isFloorRug(row)?[]:cast.rows()){
    const occupied=actorArea(actor);
    if(overlapVolume(occupied,area)>overlapVolume(occupied,oldArea)+1e-9){
      showPlacementConflict(it,row);
      message('这里已有演员，请给演员留出空间。',true);return false;
    }
  }
  recordPlacementEdit('item',id,it.row,placementStateValues(row));
  placementConflict=null;
  it.row=row;position(it);draw();message('摆位已更新。');
  navigationChanged();return true;
}
function showPlacementConflict(item,row){
  if(placementDrag?.id!==row.id || selected!==row.id)return;
  placementConflict={...item,row};
  updateMarker();
}
function keyOfSelection(){
  return cast?.current()?'actor:'+cast.current().id:selected?'item:'+selected:'';
}
function setMoveMode(key){
  moveTarget=key;
  handleTarget=key;
  el('move-mode').hidden=!key;
  stage.classList.toggle('placing',Boolean(key));
  updateMarker();
}
function updateMarker(){
  const marker=el('selection-marker'),actor=cast?.current();
  const item=actor?null:items.get(selected);
  const conflict=Boolean(item && placementConflict?.row.id===item.row.id);
  const footprintItem=conflict?placementConflict:item;
  candidatePlacement?.update({item:isWallItem(footprintItem?.row)?null:footprintItem,conflict});
  const row=actor?.seatId?items.get(actor.seatId)?.row:actor??item?.row;
  const active=Boolean(handleTarget) && handleTarget===keyOfSelection() && !busy && !motionBusy && !actor?.seatId;
  const local=active&&row?localPivot(row):null;
  const pivot=local?placedPoint(row,local.x,local.y,local.z):null;
  if(pivot)pivot.y+=config.floorY??0;
  placeHandles?.(row,scene,pivot?.y??0,active,canScaleInstances,pivot);
  if(!row || !scene.camera){marker.hidden=true;return;}
  markerPoint??=scene.model.position.clone();
  if(active){marker.hidden=true;return;}
  markerPoint.set(row.x,(config.floorY??0)+(row.y??0)+.02,row.z);
  scene.model.localToWorld(markerPoint).project(scene.camera);
  const {x,y,z}=markerPoint;
  marker.hidden=Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>1;
  marker.style.left=(x+1)*50+'%';marker.style.top=(1-y)*50+'%';
}
function localPivot(row){
  const item=items.get(row.id);
  return item?centerOf(item.footprint):cast.pivot(row.id);
}
// Explicit instance IDs let the pointer and the connected AI edit the same layout.
function applyTransform(kind,id,patch){
  if(busy || motionBusy)throw Error('请等当前加载或入席完成。');
  const actor=kind==='actor',row=actor?cast.row(id):kind==='item'?items.get(id)?.row:null;
  if(!row)throw Error('场景中找不到指定实例。');
  if(actor && row.seatId)throw Error('这位演员已入席，请调整所坐的家具或先退出互动。');
  const fields=['x','y','z','pitch','yaw','roll','scale','sx','sy','sz'];
  const changes={...patch},keys=Object.keys(changes);
  if(!keys.length || keys.some(k=>!fields.includes(k) || !Number.isFinite(changes[k])))throw Error('摆位参数无效。');
  for(const k of ['pitch','yaw','roll'])if(k in changes)changes[k]=((changes[k]%360)+360)%360;
  const next={...row,...changes},s=next.scale??1;
  if(Math.abs(next.y??0)>30)throw Error('高度范围为 −30 到 30 米。');
  if(s<instanceScaleMin || s>instanceScaleMax || ['sx','sy','sz'].some(k=>s*(next[k]??1)<instanceScaleMin-1e-9 || s*(next[k]??1)>instanceScaleMax+1e-9))
    throw Error('每轴大小范围为 5% 到 500%。');
  if(actor)candidateWander?.interrupt(id);
  if(!(actor?cast.move(changes,id):move(changes,id)))throw Error(roomStatus.text||'当前位置无法摆放。');
  const selectedItem=items.get(selected),current=cast.current();
  el('ground-object').hidden=!selectedItem || isWallItem(selectedItem.row) || levelOnFloor(selectedItem.row);
  el('ground-actor').hidden=!current || current.seatId!=null || levelOnFloor(current);
  if(selectedItem && entrances[selectedItem.row.kind])updateWalkButton(selectedItem);
  return actor?cast.row(id):{...items.get(id).row};
}
function gizmoMove(changes){
  const row=cast.current()??items.get(selected)?.row;
  if(!row || busy || motionBusy)return false;
  if(!cast.current() && isWallItem(row) && ['pitch','yaw','roll'].some(key=>key in changes)){
    message('墙饰沿墙安装。请用「切换墙面」改变朝向。');
    return false;
  }
  const next={...row,...changes};
  if(['pitch','yaw','roll','scale','sx','sy','sz'].some(k=>k in changes)){
    const c=localPivot(row),before=placedPoint(row,c.x,c.y,c.z),after=placedPoint(next,c.x,c.y,c.z);
    const floorScale=levelOnFloor(row) && ['scale','sx','sy','sz'].some(k=>k in changes);
    changes={...changes,x:row.x+before.x-after.x,y:floorScale?(row.y??0):(row.y??0)+before.y-after.y,z:row.z+before.z-after.z};
  }
  try{applyTransform(cast.current()?'actor':'item',row.id,changes);return true;}
  catch(error){message(error.message,true);return false;}
}
function seatSizeNote(actor,seat){
  const uniform=actor.scale??1,seatUniform=seat.scale??1;
  const axes=['sx','sy','sz'];
  if(axes.every(k=>Math.abs(uniform*(actor[k]??1)-seatUniform*(seat[k]??1))<1e-6))return '';
  const sizes=axes.map(k=>Math.round(100*uniform*(actor[k]??1))+'%');
  const label=sizes.every(v=>v===sizes[0])?sizes[0]:'宽 '+sizes[0]+'、高 '+sizes[1]+'、深 '+sizes[2];
  return ' · 随家具大小，离席恢复'+label;
}
function bindTransformPanel(){
  const panel=el('transform-panel'), fields=el('transform-fields'), feedback=el('transform-feedback');
  const inputs=[...fields.querySelectorAll('input[data-field]')];
  const scaleAxis={scaleX:'sx',scaleY:'sy',scaleZ:'sz'};
  let owner='',draft=null,seatId=null;
  function note(text='',error=false){
    feedback.textContent=text;
    feedback.hidden=!text;
    feedback.dataset.error=String(error);
  }
  function readField(row,key){
    if(scaleAxis[key])return 100*(row.scale??1)*(row[scaleAxis[key]]??1);
    const value=row[key]??0;
    if(['pitch','yaw','roll'].includes(key))return value>180?value-360:value;
    return value;
  }
  function refresh(){
    const actor=cast?.current(),seat=actor?.seatId??null,key=keyOfSelection();
    const row=seat?items.get(seat)?.row:actor??items.get(selected)?.row;
    if(owner!==key || seat!==seatId){
      owner=key;seatId=seat;draft=null;
      note(seat?'入席期间显示所坐家具的摆位。离席后恢复演员自己的数值。':'');
    }
    panel.hidden=!row;
    if(!row)return;
    el('transform-seat').hidden=!seat;
    el('transform-seat').disabled=busy||motionBusy;
    fields.disabled=Boolean(seat)||busy||motionBusy;
    const sizes=Object.keys(scaleAxis).map(axis=>Number(readField(row,axis).toFixed(2)));
    const summary=seat?'随家具摆位':sizes.every(n=>n===sizes[0])?sizes[0]+'%':sizes.join(' / ')+'%';
    if(el('transform-size').textContent!==summary)el('transform-size').textContent=summary;
    if(!panel.open)return;
    for(const input of inputs){
      if(input===draft)continue;
      const value=String(Number(readField(row,input.dataset.field).toFixed(3)));
      if(input.value!==value)input.value=value;
    }
  }
  function scalePatch(row,axis,value){
    const current=row.scale??1;
    if(!el('transform-lock').checked)return {[scaleAxis[axis]]:value/(100*current)};
    const factor=value/readField(row,axis);
    const scale=Math.max(instanceScaleMin,Math.min(instanceScaleMax,current*factor));
    // At an effective-size limit a loaded layout may put most of its size
    // in either scale or the axis multipliers. Preserve the visible proportions.
    const patch={scale};
    for(const key of Object.values(scaleAxis))patch[key]=(row[key]??1)*factor*(current/scale);
    return patch;
  }
  function apply(changes){
    const actor=cast?.current();
    try{
      applyTransform(actor?'actor':'item',actor?.id??selected,changes);
      note();
    }catch(error){note(error.message,true);}
    refresh();
  }
  function commit(input){
    if(draft!==input)return;
    draft=null;
    const row=cast?.current()??items.get(selected)?.row;
    if(!row || owner!==keyOfSelection() || fields.disabled){refresh();return;}
    const key=input.dataset.field,value=input.valueAsNumber;
    if(!Number.isFinite(value)){note('请输入有效数值。',true);refresh();return;}
    if(scaleAxis[key] && (value<100*instanceScaleMin || value>100*instanceScaleMax)){
      note('每轴大小范围为 5% 到 500%。',true);refresh();return;
    }
    apply(scaleAxis[key]?scalePatch(row,key,value):{[key]:value});
  }
  panel.addEventListener('toggle',refresh);
  for(const input of inputs){
    input.addEventListener('input',()=>{draft=input;note();});
    input.addEventListener('change',()=>commit(input));
    input.addEventListener('blur',()=>commit(input));
    input.addEventListener('keydown',event=>{
      if(event.key==='Enter'){event.preventDefault();commit(input);}
      if(event.key==='Escape'){event.stopPropagation();event.preventDefault();draft=null;refresh();}
    });
  }
  el('reset-scale').onclick=()=>apply({scale:1,sx:1,sy:1,sz:1});
  el('reset-rotation').onclick=()=>apply({pitch:0,yaw:0,roll:0});
  el('transform-seat').onclick=()=>{
    if(!seatId)return;
    const picker=el('object-select');
    picker.value='item:'+seatId;
    picker.dispatchEvent(new Event('change',{bubbles:true}));
  };
  return refresh;
}
const syncTransformPanel=bindTransformPanel();
const actorWanderMode=el('actor-wander-mode'), actorWanderHint=el('actor-wander-hint');
const actorWanderOption=actorWanderMode.querySelector('option[value="wander"]');
function updateActorWanderHint(actor,state){
  const mode=wanderOverrides.get(actor.id);
  let text;
  if(actor.seatId)text='正在家具席位上，离席后应用空闲行为。';
  else if(!cast.supportsWandering(actor.id))text='没有找到适合循环走动的本人动作，可手动摆位。';
  else if(!actorWantsToWander(actor.id)){
    if(mode==='idle')text='空闲时留在原地。';
    else if(layoutWalkers && !layoutWalkers.has(actor.id))text='当前存档默认留在原地，可为此人开启自动走动。';
    else text='按房间设置，空闲时留在原地。';
  }
  else if(state.waiting || state.walkKind==='seat')text='结束找座后可自动走动。';
  else if(!playing || !actor.playing)text='已开启自动走动，恢复播放后生效。';
  else if(state.walkKind==='wander')text='正在随机走动。';
  else if(!levelOnFloor(actor))text='落地摆正后可走动。';
  else if(!state.walkReady || cast.performance(actor.id) || manualActors.has(actor.id))text='回到本人待机后可自动走动，当前动作会继续播放。';
  else if(visitors.size || autoWork)text='找座结束后可自动走动。';
  else text='已开启自动走动，等待路线或轮候。';
  if(actorWanderHint.textContent!==text)actorWanderHint.textContent=text;
}
function updateReadout(){
  const actor=cast?.current(), it=actor?.seatId?items.get(actor.seatId):items.get(selected);
  if(it?.group)el('seat-clock').textContent=it.row.victoryStopped?'已停止 · 0.0 秒':(playing?(it.row.seatPaused?'已暂停':'播放中'):'全场已暂停')+' · '+seatTime(it).toFixed(1)+' 秒';
  racingPanel?.updateTime();
  pairedPanel?.updateTime();
  if(!actor)return;
  const state=cast.playback(actor.id);
  updateActorWanderHint(actor,state);
  updateTrialWalkUi(actor,Boolean(busy||motionBusy));
  if(actor.seatId){
    const where=kinds.get(it?.row.kind)?.name??'家具';
    el('actor-state').textContent=it?.group?'在「'+where+'」出演 · '+el('seat-clock').textContent+
      seatSizeNote(actor,it.row):'正在等待恢复席位';
  }else{
    const time=state.duration>0?state.time%state.duration:state.time;
    const status=playing?state.state:'全场已暂停 · '+(state.state==='个人已暂停'?'此人也已暂停':'等待全场继续');
    const trial=state.experimental ? ' · 实验借演' : '';
    el('actor-state').textContent=status+' · '+(state.source?'借用动作：':'')+(state.labelZh||state.clip||'无动作')+' · '+time.toFixed(1)+' 秒'+trial;
  }
}
function draw(){
  const f=config.floor, ctx=map.getContext('2d'), w=map.width,h=map.height;
  const sx=x=>(x-f.minX)/(f.maxX-f.minX)*w,sz=z=>(z-f.minZ)/(f.maxZ-f.minZ)*h;
  ctx.fillStyle='#eef0e9';ctx.fillRect(0,0,w,h);ctx.strokeStyle='#d7dfd6';ctx.lineWidth=1;
  ctx.beginPath();
  for(let x=Math.ceil(f.minX/config.step)*config.step;x<f.maxX;x+=config.step){ctx.moveTo(sx(x),0);ctx.lineTo(sx(x),h);}
  for(let z=Math.ceil(f.minZ/config.step)*config.step;z<f.maxZ;z+=config.step){ctx.moveTo(0,sz(z));ctx.lineTo(w,sz(z));}ctx.stroke();
  for(const it of items.values()){
    let pts=corners(it.row,it.footprint);
    if(it.row.pitch || it.row.roll){
      const b=bounds(it.row,it.footprint);
      pts=[{x:b.minX,z:b.minZ},{x:b.maxX,z:b.minZ},{x:b.maxX,z:b.maxZ},{x:b.minX,z:b.maxZ}];
    }
    ctx.beginPath();pts.forEach((p,i)=>i?ctx.lineTo(sx(p.x),sz(p.z)):ctx.moveTo(sx(p.x),sz(p.z)));ctx.closePath();
    ctx.fillStyle=it.row.id===selected?'#70aa98':'#adbdbf';ctx.fill();ctx.strokeStyle='#3c625d';ctx.lineWidth=2;ctx.stroke();
  }
  if(walk && !walk.done){
    ctx.beginPath();ctx.moveTo(sx(walk.x),sz(walk.z));
    for(let i=walk.next;i<walk.points.length;i++)ctx.lineTo(sx(walk.points[i].x),sz(walk.points[i].z));
    ctx.strokeStyle='#a95d24';ctx.lineWidth=2;ctx.stroke();
  }
  for(const actor of cast?.rows()??[]){
    const x=sx(actor.x),y=sz(actor.z);
    ctx.beginPath();ctx.arc(x,y,7,0,2*Math.PI);ctx.fillStyle=actor.id===cast.current()?.id?'#c16c30':'#876647';ctx.fill();
    ctx.strokeStyle='#fff';ctx.stroke();
  }
  const furniture=items.get(selected)?.row;
  if(furniture && entrances[furniture.kind] && levelOnFloor(furniture)){
    const goal=walkGoal(furniture);
    ctx.beginPath();ctx.arc(sx(goal.x),sz(goal.z),9,0,2*Math.PI);
    ctx.strokeStyle='#a95d24';ctx.lineWidth=3;ctx.stroke();
  }
  const row=cast?.current()??items.get(selected)?.row;
  el('position').textContent=row?
    '位置 X '+row.x.toFixed(2)+'　Y '+(row.y??0).toFixed(2)+'　Z '+row.z.toFixed(2)+' 米'+
    ' · 旋转 '+[row.pitch??0,row.yaw,row.roll??0].map(n=>Math.round(n)+'°').join(' / ')+
    ' · 大小 '+['sx','sy','sz'].map(k=>Math.round((row.scale??1)*(row[k]??1)*100)+'%').join(' / '):'未选中摆放对象';
  syncTransformPanel();
  updateMarker();
}
function controls(){
  const list=el('object-select'),counts=new Map(), castChoices=cast?.choices()??[];
  const choices=[['',castChoices.length||items.size?'选择场上的演员或家具':'场上暂无对象']];
  for(const a of castChoices)choices.push(['actor:'+a.id,a.name]);
  for(const {row} of items.values()){
    const ordinal=(counts.get(row.kind)??0)+1;
    counts.set(row.kind,ordinal);
    choices.push(['item:'+row.id,kinds.get(row.kind).name+' '+ordinal]);
  }
  if(choices.length!==objectOptions?.length || choices.some(([value,text],i)=>
      value!==objectOptions[i][0] || text!==objectOptions[i][1])){
    list.replaceChildren(...choices.map(([value,text])=>new Option(text,value)));
    objectOptions=choices;
  }
  for(const option of list.options){
    const [type,id]=option.value.split(':');
    if(!id)continue;
    if(type==='actor'){
      const actorChoice=castChoices.find(actor=>actor.id===id);
      const modelId=cast.row(id)?.model;
      const model=actors.find(entry=>entry.id===modelId);
      const label=String(actorChoice?.name||option.textContent).replace(/^\s*\d+\s*[·.]\s*/, '').trim();
      option.dataset.objectType='actor';
      option.dataset.objectLabel=label;
      option.dataset.objectIcon=model?.icon||'';
      if(modelId)option.dataset.objectAssetId=modelId;else delete option.dataset.objectAssetId;
    }else if(type==='item'){
      const row=items.get(id)?.row, definition=kinds.get(row?.kind);
      const photo={desk:'desk',bench:'bench',nikobench:'bench',workdesk:'workdesk',beachswing:'beachswing'}[definition?.ready];
      option.dataset.objectType='furniture';
      option.dataset.objectLabel=definition?.name||option.textContent.replace(/\s+\d+$/,'');
      option.dataset.objectIcon=definition?.previewImage||(photo?'/furniture-previews/'+photo+'.png':'');
    }
  }
  list.objectPreview100?.refresh();
  const actor=cast?.current();
  const current=actor?'actor:'+actor.id:selected?'item:'+selected:'';
  if(list.value!==current)list.value=current;
  const locked=motionBusy || (busy&&!canInterruptWalk());
  actorWanderMode.disabled=!actor || locked;
  actorWanderOption.disabled=Boolean(actor && !cast.supportsWandering(actor.id));
  if(actor){
    const mode=wanderOverrides.get(actor.id)??'inherit';
    if(actorWanderMode.value!==mode)actorWanderMode.value=mode;
  }
  list.disabled=locked||list.length<2;
  el('actor-context').hidden=!actor;el('object-empty').hidden=Boolean(actor||items.has(selected));
  el('editor').hidden=!items.has(selected);
  if(items.has(selected))el('actor').value=items.get(selected).row.actor??'';
  for(const id of ['actor','rotate','cast-rotate','remove','save'])el(id).disabled=busy;
  if(cast?.downgraded?.().length && el('save').textContent.trim()==='保存')el('save').disabled=true;
  const selectedItem=items.get(selected);
  if(moveTarget && (moveTarget!==keyOfSelection() || locked || actor?.seatId))setMoveMode(null);
  const hasSelection=Boolean(selectedItem||actor);
  const cameraFocusButton=el('camera-focus');
  if(cameraFocusButton)cameraFocusButton.disabled=!hasSelection;
  const selectedSeated=Boolean(actor?.seatId);
  el('actor-context').toggleAttribute('data-seated',selectedSeated);
  el('seated-actions').hidden=!selectedSeated;
  if(selectedSeated){
    const seat=items.get(actor.seatId);
    el('return-seat').disabled=locked||!seat;
    const toggle=el('toggle-seat-actor');
    toggle.disabled=locked||!seat?.group||!playing;
    toggle.textContent=!playing?'全场已暂停':seat?.row.seatPaused?'继续互动':'暂停互动';
  }
  const links=el('seat-cast-links'),buttons=links.lastElementChild;
  const occupants=selectedItem?.group?castChoices.filter(a=>a.seatId===selected):[];
  const signature=JSON.stringify(occupants);
  if(links.dataset.cast!==signature){
    links.dataset.cast=signature;
    buttons.replaceChildren(...occupants.map(a=>{
      const button=document.createElement('button');
      button.type='button';button.dataset.actor=a.id;
      button.textContent=a.name+' ›';
      return button;
    }));
  }
  for(const button of buttons.children)button.disabled=locked;
  links.hidden=!occupants.length;
  el('selection-transform-actions').hidden=!hasSelection||selectedSeated;
  el('place-selected').disabled=busy||!hasSelection||selectedSeated;
  el('place-selected').hidden=Boolean(selectedItem && isWallItem(selectedItem.row));
  el('rotate-selected').disabled=busy||!hasSelection||selectedSeated;
  el('rotate-selected').textContent=isWallItem(selectedItem?.row)?'切换墙面':'旋转 90°';
  const groundAllowed=selectedItem ? !isWallItem(selectedItem.row) && !levelOnFloor(selectedItem.row)
    : Boolean(actor && !selectedSeated && !levelOnFloor(actor));
  el('ground-selected').hidden=!groundAllowed;
  el('ground-selected').disabled=locked||!hasSelection||selectedSeated;
  // Keep the legacy IDs live for MCP/automation callers; the shared controls above are the only visible UI.
  el('place-object').disabled=busy||!selectedItem;
  el('place-object').hidden=Boolean(isWallItem(selectedItem?.row));
  el('rotate').textContent=isWallItem(selectedItem?.row)?'切换墙面':'旋转 90°';
  el('place-actor').disabled=busy||!actor||selectedSeated;
  el('ground-object').hidden=!selectedItem || isWallItem(selectedItem.row) || levelOnFloor(selectedItem.row);
  el('ground-actor').hidden=!actor || selectedSeated || levelOnFloor(actor);
  el('ground-object').disabled=el('ground-actor').disabled=locked;
  for(const id of ['hide-object','item-hide']) if(el(id)){
    el(id).disabled=busy||motionBusy||!selectedItem;
    const noun=selectedItem?.group?.victory?'演出':'家具';
    el(id).textContent=(selectedItem?.row.hidden?'恢复':'隐藏')+noun;
    el(id).title='按家具实例隐藏/恢复；隐藏后仍可从场上对象列表重新选中。';
  }
  el('enlarge').disabled=busy||motionBusy||Boolean(visitors.size);
  if(selectedItem && (selectedItem.row.occupant || !kinds.get(selectedItem.row.kind).donor))el('actor').disabled=true;
  presetPicker?.refresh();
  cast?.controls(locked);
  updateTrialWalkUi(actor,locked);
  for(const id of ['actor-stop-clip','actor-restart-clip']){
    const button=el(id);
    if(button)button.disabled=locked||Boolean(actor?.seatId)||actor?.clipIndex==null;
  }
  const limit=Number(el('cast-limit').value), full=limit>0 && castChoices.length>=limit;
  el('open-actors').disabled=!cast || locked || el('cast-model').disabled || full;
  el('limit-shortcut').hidden=!full;
  el('tools-random').disabled=el('first-random').disabled;
  const swap=el('swap-actor'), state=actor && cast.playback(actor.id);
  swap.hidden=!actor||selectedSeated;
  const unavailable=actor?.seatId ? ''
    : state?.walkKind==='wander' ? '暂停此人后可更换这位角色。'
    : (state?.walkKind==='seat' || state?.waiting) ? '结束找座后可更换这位角色。' : '';
  swap.disabled=locked || !actor || Boolean(unavailable);
  const feedback=el('cast-feedback');
  feedback.textContent=[full?'演员已满 '+limit+' 位。':'',unavailable].filter(Boolean).join(' ');
  feedback.hidden=!feedback.textContent;
  autoSeatControls();
  seatControls(selectedItem);
  performances?.update(locked);
  const playback=el('seat-playback'), seatControlsBox=el('seat-controls');
  if(selectedItem?.group?.victory){
    if(playback.parentElement===seatControlsBox)seatControlsBox.after(playback);
    el('seat-toggle').textContent=selectedItem.row.victoryStopped?'播放这组演出':
      selectedItem.row.seatPaused?'继续这组演出':'暂停这组演出';
    el('decor-note').hidden=true;
  }else if(playback.parentElement!==seatControlsBox){
    el('seat-conflict').before(playback);
  }
  const stopVictory=el('victory-stop'), restartVictory=el('victory-restart');
  if(stopVictory && restartVictory){
    stopVictory.hidden=restartVictory.hidden=!selectedItem?.group?.victory;
    stopVictory.disabled=locked||Boolean(selectedItem?.row.victoryStopped);
    restartVictory.disabled=locked;
  }
  racingPanel?.update(kinds.get(selectedItem?.row.kind)?.racing?selectedItem:null,locked);
  pairedPanel?.update(selectedItem,kinds.get(selectedItem?.row.kind),locked);
  if(occupants.length&&links!==el('editor').firstElementChild)el('editor').prepend(links);
  victoryPanel?.(selectedItem,locked);

  updateUndoButton();
  updateReadout();
  draw();
}
async function action(fn,target={},requireReady=false){
  const trigger=document.activeElement;
  if(requireReady && (busy || motionBusy || manualQueued || autoWork || placementDrag))throw Error('房间正在处理其他操作，请稍后重试。');
  if(motionBusy)return;
  if(canInterruptWalk() && autoWork && !manualQueued){
    manualQueued=true;
    if(walk.actorId===target.actorId || walk.itemId===target.itemId)cancelWalk();
    try{await autoWork;}finally{manualQueued=false;}
  }
  if(busy)return;busy=true;controls();
  try{return await fn();}catch(e){message(e.message,true);if(requireReady)throw e;}finally{
    busy=false;controls();
    if(trigger?.matches('select,button') && !trigger.disabled && trigger.checkVisibility() &&
       document.activeElement===document.body)trigger.focus({preventScroll:true});
    if(visitDirty)queueMicrotask(checkAutoSeat);
  }
}
async function changeMotion(id,fn){
  if(!autoWork || !canInterruptWalk() || walk.actorId===id)return action(fn,{actorId:id});
  if(motionBusy || manualQueued)return;
  // This clip belongs to a different skeleton. Its load cannot change the walker's route or seat.
  motionBusy=true;controls();
  try{await fn();}catch(error){message(error.message,true);}
  finally{motionBusy=false;controls();if(visitDirty)queueMicrotask(checkAutoSeat);}
}
function update(time){
  clock=time;
  for(const it of items.values())if(!it.row.seatPaused)it.group?.sample(seatTime(it));
  cast?.syncAppearance();
  scene.queueRender();
  if(time>=nextReadout){el('clock').textContent=time.toFixed(1)+' s';updateReadout();nextReadout=time+.1;}
  performances?.drawMarker();
}
function setupFurniturePicker(loadRows){
  let context, sourceRows, victoryRows=null, victoryRequest=null, activeFilter='', visible=24;
  let stopWait, loadRequest;
  const shell=createPickerShell({id:'furniture-library', inputId:'query', resultsId:'found',
    resultClass:'furniture-gallery', placeholder:'搜家具、角色、原名或编号',
    columns:()=>getComputedStyle(shell.results).gridTemplateColumns.split(' ').length,
    onClose:()=>{stopWait?.();context=null;shell.results.replaceChildren();more.hidden=true;}});
  const {dialog,search:query,results:found}=shell;
  found.setAttribute('role','list');
  const filters=document.createElement('div');
  filters.className='picker-categories furniture-picker-tabs';filters.setAttribute('role','tablist');filters.setAttribute('aria-label','家具与演出分类');
  shell.toolbar.after(filters);
  const match=document.createElement('p');
  match.id='match';match.className='hint';match.setAttribute('role','status');shell.status.append(match);
  // Placement can take a while. The modal covers the room status until it succeeds.
  const transfer=document.createElement('div'), meter=document.createElement('progress');
  transfer.id='picker-load';transfer.hidden=true;transfer.className='hint';
  transfer.setAttribute('role','status');
  meter.max=1;meter.setAttribute('aria-label','模型读取进度');
  meter.style.cssText='width:min(110px,23vw);height:8px;accent-color:#10766a;margin-right:8px';
  transfer.append(meter,document.createElement('span'));
  shell.status.append(transfer);
  const more=document.createElement('button');more.type='button';more.hidden=true;
  more.id='inventory-more';
  dialog.append(more);
  // The first four tabs are the stable public vocabulary. Secondary room
  // filters remain available without hiding the performance catalogue.
  const filterLabels=[['all','全部家具'],['single-performance','单人互动'],['multi-performance','多人互动'],['victory','联合胜利'],
    ['decor','装饰'],['wall','墙挂'],['catalog','仅目录']];
  const recipeFilters=[['','适合所选演员'],['all','全部家具演出'],['placed','房内已有']];
  const knownPublicNames=[[/渊上コトネ|淵上コトネ|コトネ|kotone/i,'琴音']];
  const publicText=(value,fallback='')=>{
    const text=String(value??'').trim();
    if(!text)return fallback;
    const alias=knownPublicNames.find(([pattern])=>pattern.test(text));
    if(alias)return alias[1];
    return /[\u3040-\u30ff]|\bCH\d{3,}\b/i.test(text)?fallback:text;
  };
  const publicName=row=>{
    for(const value of [row.displayName,row.chineseName,row.cnName,row.label,row.name]){
      const text=publicText(value);if(text)return text;
    }
    for(const value of [row.name,row.originalName,row.prefab]){
      const alias=knownPublicNames.find(([pattern])=>pattern.test(String(value??'')));
      if(alias)return alias[1];
    }
    return '互动家具';
  };
  const closeActionMenus=except=>{
    for(const menu of found.querySelectorAll('.furniture-action-menu[open]'))
      if(menu!==except)menu.open=false;
  };
  dialog.addEventListener('click',event=>{
    const menu=event.target.closest?.('.furniture-action-menu');
    closeActionMenus(menu);
    if(event.target.closest?.('.furniture-action-menu__option')&&menu)menu.open=false;
  });
  dialog.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing)return;
    const menu=found.querySelector('.furniture-action-menu[open]');
    if(menu){event.preventDefault();event.stopPropagation();menu.open=false;menu.querySelector('summary')?.focus();}
  },{capture:true});
  function cardsFromIndex(index){
  const rows=[...index];
  const sceneByPrefab=new Map();
  for(const scene of catalog.scenes){
    const key=String(scene.communityFurniture||'').toLowerCase();
    if(!key)continue;
    const list=sceneByPrefab.get(key)||[];list.push(scene);sceneByPrefab.set(key,list);
  }
  const indexedPrefabs=new Set(rows.map(row=>row.prefab.split('/').pop().toLowerCase()));
  for(const [prefab,scenes] of sceneByPrefab){
    if(!indexedPrefabs.has(prefab))rows.push({id:null,name:scenes[0].name,prefab,ready:null});
  }
  const photos={desk:'desk',bench:'bench',nikobench:'bench',workdesk:'workdesk',beachswing:'beachswing'};
  return rows.filter(row=>!['Wallpaper','Floor','Background'].includes(row.type)).map(row=>{
    const key=row.prefab.split('/').pop().toLowerCase();
    const singleScenes=sceneByPrefab.get(key)??[];
    const nativeChoices=(row.roomGroups??[]).filter(group=>kinds.has(group.id));
    const seatCount=group=>Object.keys(kinds.get(group.id)?.pairedRoles??{}).length;
    const singleNative=nativeChoices.filter(group=>seatCount(group)===1);
    const singleChoices=[...singleScenes.filter(scene=>!scene.previewOnly),...singleNative];
    const multiChoices=nativeChoices.filter(group=>seatCount(group)!==1);
    const choices=[...singleChoices,...multiChoices];
    const favorite=kinds.get(row.ready);
    if(favorite?.donor){
      const index=choices.findIndex(s=>s.defaultActor && s.defaultActor===favorite.defaultActor);
      if(index>=0)choices.splice(index,1);
      choices.unshift(favorite);
    }
    const photo=photos[row.ready];
    const preview=row.previewImage??(photo?'/furniture-previews/'+photo+'.png':null);
    const dedicatedPreview=row.independentPreview;
    const sourcePreviews=singleScenes.filter(scene=>scene.previewOnly).map(scene=>({
      href:'/interaction/source-furniture/?scene='+encodeURIComponent(scene.id),
      label:scene.name,detail:scene.previewNote,aliases:[scene.studentLabel]
    }));
    const singleNativeLinks=new Set(singleNative.map(group=>'/interaction/furniture-group/?group='+group.id));
    const nativePreviews=row.independentPreviews??[];
    sourcePreviews.push(...nativePreviews.filter(preview=>singleNativeLinks.has(preview.href)));
    const multiPreviews=[...nativePreviews.filter(preview=>!singleNativeLinks.has(preview.href)),
      ...(dedicatedPreview?[dedicatedPreview]:[])];
    const performanceKinds=[];
    if(singleChoices.length||sourcePreviews.length)performanceKinds.push('single');
    if(multiChoices.length||multiPreviews.length)performanceKinds.push('multi');
    return {...row,choices,singleChoices,multiChoices,preview,multiPreviews,sourcePreviews,performanceKinds,
      performanceKind:row.performanceKind??performanceKinds[0]??null,
      typeLabel:choices.length||favorite?.racing||favorite?.pairedRoles?'可互动':multiPreviews.length||sourcePreviews.length?'原班互动预览':favorite?'可摆布景':'仅目录'};
  });
  }
  function victoryCards(){
    const groups=victoryRows?.groups&&typeof victoryRows.groups==='object' ? victoryRows.groups : {};
    const cards=Object.entries(groups).map(([id,group])=>({
      id:null,name:group.label??group.name??group.title??id,prefab:'__victory__'+id,type:'Victory',
      choices:[],singleChoices:[],multiChoices:[],ready:victoryKind(id),preview:group.previewImage??null,performanceKind:'victory',performanceKinds:['victory'],
      actorLabels:(group.actors??[]).map(actor=>actor.label??actor.name??actor.id).filter(Boolean),typeLabel:'联合胜利',
      multiPreviews:[{href:'/interaction/victory/?group='+encodeURIComponent(id),label:'预览联合胜利',detail:'联合胜利 · '+(group.label??id)+' · '+(group.actors??[]).map(actor=>actor.label??actor.name??actor.id).filter(Boolean).join('、'),aliases:[id]}]
    }));
    return cards.length?cards:[{id:null,name:'联合胜利演出目录',prefab:'__victory_catalog__',type:'Victory',ready:null,
      choices:[],singleChoices:[],multiChoices:[],preview:null,performanceKind:'victory',performanceKinds:['victory'],typeLabel:'联合胜利',
      multiPreviews:[{href:'/stages#studio-victory',label:'打开联合胜利目录',detail:'从动作室进入完整联合胜利图鉴。'}]}];
  }
  function requestVictory() {
    if (victoryRequest) return;
    stopWait?.();
    stopWait=showCatalogWait(found,'正在读取联合胜利…');
    victoryRequest=loadVictoryGroups()
      .then(groups=>{victoryRows={groups}; if(activeFilter==='victory')render();})
      .catch(()=>{
        if(context && activeFilter==='victory') {
          stopWait?.();
          stopWait=showCatalogWait(found,'联合胜利读取失败，请重试。',requestVictory);
        }
      }).finally(()=>{victoryRequest=null;});
  }
  function render(){
    if(!context || !sourceRows)return;
    const recipe=Boolean(context.onChoose);
    const q=normalizePickerText(query.value).trim().split(/\s+/);
    const mode=activeFilter;
    renderPickerCategories(filters,recipe?recipeFilters:filterLabels,mode,value=>{
      activeFilter=value;visible=24;render();found.scrollTop=0;
    });
    const capabilities=recipe?context.available():null;
    const placements=recipe?new Set([...items.values()].map(item=>item.row.kind)):null;
    if(!recipe && mode==='victory' && !victoryRows){
      more.hidden=true;match.textContent='';
      if(!found.querySelector('.catalog-wait')){
        if(!victoryRequest)requestVictory();
        else stopWait=showCatalogWait(found,'正在读取联合胜利…');
      }
      return;
    }
    stopWait?.();stopWait=null;
    const cards=mode==='victory'?victoryCards():cardsFromIndex(sourceRows);
    const previewsFor=row=>mode==='single-performance'?(row.sourcePreviews??[])
      :mode==='multi-performance'||mode==='victory'?row.multiPreviews:[...row.multiPreviews,...(row.sourcePreviews??[])];
    if(recipe){
      const shown=new Set(cards.flatMap(card=>card.choices.map(choice=>choice.id)));
      for(const [id, definition] of kinds)if(definition.donor && !shown.has(id)){
        cards.push({name:definition.name,prefab:id,choices:[definition],multiPreviews:[],typeLabel:'可互动'});
      }
    }
    const result=cards.filter(r=>{
      const terms=[r.id,r.id!=null?'#'+r.id:'',r.name,r.originalName,r.prefab,r.type,...(r.searchTerms??[]),
        ...previewsFor(r).flatMap(preview=>[preview.label,...(preview.aliases??[])]),
        ...(r.roomGroupActors??[]),...r.choices.flatMap(s=>[s.name,s.id,s.studentLabel])].map(normalizePickerText);
      const text=q.every(token=>terms.some(term=>term.includes(token)));
      const wall= r.type==='WallDecoration'||kinds.get(r.ready)?.placementLayer==='wall';
      if(recipe) {
        const usable=r.choices.some(s=>capabilities.has(s.id));
        return text && (mode==='all' ? r.choices.length || r.multiPreviews.length || r.typeLabel==='可互动'
          : mode==='placed' ? r.choices.some(s=>capabilities.has(s.id)&&placements.has(s.id)) : usable);
      }
      return text && (mode==='all'||(!mode&&(r.choices.length||kinds.has(r.ready)||r.multiPreviews.length))||
        (mode==='single-performance'&&r.performanceKinds?.includes('single'))||
        (mode==='multi-performance'&&r.performanceKinds?.includes('multi'))||
        (mode==='victory'&&r.performanceKind==='victory')||
        (mode==='interactive'&&r.typeLabel==='可互动')||(mode==='decor'&&r.typeLabel==='可摆布景')||
        (mode==='wall'&&wall)||(mode==='trophy'&&r.type==='Trophy'&&kinds.has(r.ready))||(mode==='catalog'&&r.typeLabel==='仅目录'));
    })
      .sort((a,b)=>{
        // Keep the other filters' order. A multi-person link says nothing about a single slot.
        const score=r=>mode==='single-performance'
          ? (r.preview?4:0)+(r.singleChoices.length?2:0)+(r.sourcePreviews.length?1:0)
          : (r.typeLabel==='可互动'?4:0)+(r.multiPreviews.length?2:0)+(r.preview?1:0);
        return score(b)-score(a)||String(a.name||a.prefab).localeCompare(String(b.name||b.prefab),'zh');
      });
    match.textContent=cards.length?'匹配 '+result.length+' 项'+(result.length>visible?'，已显示 '+visible+' 项':''):'';
    const interactionGrid=!recipe && (mode==='single-performance' || mode==='multi-performance');
    const firstRows=result.slice(0,24);
    const visual=mode==='victory'||firstRows.filter(r=>r.preview).length>firstRows.length/2;
    found.dataset.view101=visual?'gallery':'list';
    const elements=result.slice(0,visible).map(r=>{
      const card=document.createElement('article');card.className='furniture-card';card.setAttribute('role','listitem');
      if(interactionGrid)card.classList.add('furniture-card--interaction');
      const preview=document.createElement('div');preview.className='furniture-card__preview';
      function omitPreview(){
        preview.classList.add('furniture-card__preview--empty');
        preview.replaceChildren();
        preview.setAttribute('role','img');
        preview.setAttribute('aria-label','暂无预览图');
        const icon=document.createElement('span');icon.className='furniture-card__empty-icon';
        const style=r.type==='WallDecoration'?['墙挂','M3 5h18v14H3z M4 16l5-6 4 4 3-3 5 5 M16 8h.1']
          :r.typeLabel==='可互动'?['互动家具','M6 12V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6 M6 14h12 M4 18h16v-6a1.5 1.5 0 0 0-3 0v2H7v-2a1.5 1.5 0 0 0-3 0z M6 18v2 M18 18v2']
          :r.typeLabel==='仅目录'?['目录','M5 5h14v15H5z M8 3v4 M16 3v4 M8 11h8 M8 15h5']
          :['布景','M3 10h18v4H3z M6 14v6 M18 14v6 M12 10V6 M10 6h4l2-3H8z'];
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
        for(const [key,value] of Object.entries({width:21,height:21,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.6','stroke-linecap':'round','stroke-linejoin':'round'}))svg.setAttribute(key,value);
        path.setAttribute('d',style[1]);svg.append(path);icon.append(svg);
        preview.setAttribute('aria-label',style[0]+' · 暂无预览图');
        icon.setAttribute('aria-hidden','true');preview.append(icon);
        card.classList.add('furniture-card--no-preview');
      }
      if(r.preview){
        const img=document.createElement('img');
        img.loading='lazy';img.decoding='async';img.alt='';
        img.style.cssText='width:100%;height:100%;display:block';img.style.objectFit=r.performanceKind==='victory'?'cover':'contain';
        img.addEventListener('error',omitPreview,{once:true});img.src=r.preview;preview.append(img);
      }else omitPreview();
      const titleText=publicName(r);
      const title=document.createElement('strong');title.className='furniture-card__title';title.title=titleText;title.textContent=titleText;
      const info=document.createElement('div');info.className='furniture-card__info';
      const meta=document.createElement('small');meta.className='furniture-card__meta';
      const typeLabel=publicText(r.placementNote,publicText(r.typeLabel,'家具'));
      const count=previewsFor(r).length;
      meta.textContent=r.performanceKind==='victory'&&r.actorLabels?.length?r.actorLabels.length+' 人 · 联合胜利':typeLabel+(count?' · '+count+' 段演出':'');
      info.append(title,meta);card.append(preview,info);
      if(mode==='single-performance' && r.singleChoices.length===1 && r.singleChoices[0].studentLabel){
        const note=document.createElement('small');note.className='hint';
        note.textContent='适用角色 · '+publicText(r.singleChoices[0].studentLabel,'原班演员');info.append(note);
      }else if(r.roomGroupActors?.length && kinds.get(r.ready)?.pairedRoles){
        const note=document.createElement('small');note.className='hint';
        const names=r.roomGroupActors.map(name=>publicText(name)).filter(Boolean);
        note.textContent=names.length===r.roomGroupActors.length?'原班入席 · '+names.join('、'):'原班入席 · '+r.roomGroupActors.length+' 人';
        info.append(note);
      }
      if(r.actorLabels?.length && !r.actorLabels.every(name=>titleText.includes(name))){
        const note=document.createElement('small');note.className='hint';
        const names=r.actorLabels.map(name=>publicText(name)).filter(Boolean);
        note.textContent='演出成员 · '+(names.length===r.actorLabels.length?names.join('、'):r.actorLabels.length+' 人');info.append(note);
      }
      if(r.typeLabel==='仅目录'&&r.roomUnavailableNote){
        const note=document.createElement('small');note.className='hint';
        note.textContent=publicText(r.roomUnavailableNote,'当前暂不可摆入。');info.append(note);
      }
      const choices=recipe?r.choices.filter(s=>capabilities.has(s.id))
        :mode==='single-performance'?r.singleChoices:mode==='multi-performance'?r.multiChoices:r.choices;
      const fallback=kinds.get(r.ready);
      const actions=choices.length?choices:!recipe && fallback && mode!=='single-performance' &&
        (mode!=='multi-performance'||fallback.racing)?[fallback]:[];
      const actionArea=document.createElement('div');actionArea.className='furniture-card__actions';
      const choiceLabels=actions.map(choice=>{
        const label=publicText(choice.studentLabel||choice.name,choice.victory?'联合演出':'原班互动');
        const seats=Object.keys(kinds.get(choice.id)?.pairedRoles??{}).length;
        if(seats>1)return seats+' 人互动'+(r.roomGroupActors?.length?' · '+r.roomGroupActors.map(n=>publicText(n)).filter(Boolean).join('、'):'').replace(/ · $/,'');
        if(choice.studentLabel&&!choice.victory)return '单人 · '+label;
        return label;
      });
      const seenChoiceLabels=new Map();
      for(let index=0;index<choiceLabels.length;index++){
        const label=choiceLabels[index],count=(seenChoiceLabels.get(label)||0)+1;seenChoiceLabels.set(label,count);
        if(count>1||choiceLabels.filter(item=>item===label).length>1)choiceLabels[index]=label+' · 互动 '+(index+1);
      }
      function addChoiceButton(choice,button,details,index){
        const choiceName=publicText(choice.studentLabel||choice.name,choice.victory?'联合演出':'原班互动');
        button.type='button';button.className='furniture-action-menu__option';
        button.textContent=details?choiceLabels[index]+(recipe?(placements.has(choice.id)?' · 房内已有':' · 可摆入'):''):
          choice.victory?'加入舞台':recipe?'选择互动':'摆入';
        button.setAttribute('aria-label',titleText+' · '+(details?choiceLabels[index]:choiceName)+' · '+(choice.victory?'加入舞台':recipe?'选择互动':'摆入'));
        if(r.id!=null)button.dataset.catalogId=String(r.id);
        if(recipe)button.setAttribute('aria-pressed',String(choice.id===context.selected));
        button.onclick=()=>{
          if(details)details.open=false;
          const choose=context?.onChoose;
          if(choose){dialog.close();choose(choice.id);}
          else if(!busy)void placeCatalogFurniture(choice.id);
        };
      }
      function actionMenu(label,options,makeOption,accessibleName){
        const details=document.createElement('details');details.className='furniture-action-menu';
        details.setAttribute('aria-label',accessibleName);
        const summary=document.createElement('summary');summary.textContent=label+' ▾';
        summary.setAttribute('aria-label',accessibleName);
        const panel=document.createElement('div');panel.className='furniture-action-menu__panel';
        panel.setAttribute('role','group');panel.setAttribute('aria-label',accessibleName);
        options.forEach((option,index)=>panel.append(makeOption(option,index,details)));
        details.append(summary,panel);
        details.addEventListener('toggle',()=>{
          if(!details.open||!details.isConnected)return;
          closeActionMenus(details);
          requestAnimationFrame(()=>{
            if(!details.open||!details.isConnected)return;
            const zone=found.getBoundingClientRect(),rect=details.getBoundingClientRect();
            if(rect.bottom>zone.bottom-5)found.scrollTop+=rect.bottom-zone.bottom+6;
            if(details.getBoundingClientRect().top<zone.top)summary.scrollIntoView({block:'nearest'});
          });
        });
        return details;
      }
      if(actions.length===1){
        const button=document.createElement('button');addChoiceButton(actions[0],button,null,0);actionArea.append(button);
      }else if(actions.length>1){
        actionArea.append(actionMenu(recipe?'选择互动':'摆入',actions,(choice,index,details)=>{
          const button=document.createElement('button');addChoiceButton(choice,button,details,index);return button;
        },titleText+' 的互动选择'));
      }
      if(recipe && !choices.length){
        const unavailable=document.createElement('small');unavailable.className='hint';
        unavailable.textContent=r.multiPreviews.length?'此节目可原班预览。':'此家具的配方不支持为所选演员换源。';
        info.append(unavailable);
      }
      const performances=previewsFor(r);
      const previewNames=performances.map((performance,index)=>{
        const label=publicText(performance.label,'原班互动');
        const detail=publicText(performance.detail,'');
        const alias=(performance.aliases??[]).map(name=>publicText(name,'')).find(Boolean);
        if(performances.length===1)return label;
        const id=new URL(performance.href,location.href).searchParams.get('group')||'';
        const segment=/-loop$/i.test(id)?'循环段':/-main$/i.test(id)?'主段':'';
        const tip=detail.replace(/^独立预览\s*[·•]\s*/,'');
        const caption=label!=='预览原班互动'&&label!=='原班互动'?label:tip||alias;
        return [segment||'演出 '+(index+1),caption].filter(Boolean).join(' · ');
      });
      const usedPreviewNames=new Set();
      for(let index=0;index<previewNames.length;index++){
        if(usedPreviewNames.has(previewNames[index]))previewNames[index]+=' · 第 '+(index+1)+' 段';
        usedPreviewNames.add(previewNames[index]);
      }
      const previewEntry=(performance,index)=>{
        const link=document.createElement('a');link.className='furniture-card__multi-preview';
        link.href=performance.href;link.target='_blank';link.rel='noopener';
        const detail=publicText(performance.detail,'');
        link.textContent=performances.length===1?'预览互动 ↗':previewNames[index];
        link.setAttribute('aria-label',previewNames[index]+'，在新窗口打开');
        if(detail)link.title=detail;
        return link;
      };
      if(performances.length===1){
        actionArea.append(previewEntry(performances[0],0));
      }else if(performances.length>1){
        actionArea.append(actionMenu('预览',performances,(performance,index)=>previewEntry(performance,index),titleText+' 的原班演出预览'));
      }
      card.append(actionArea);
      return card;
    });
    found.replaceChildren(...(elements.length?elements:[Object.assign(document.createElement('p'),{className:'furniture-empty',textContent:cards.length?'没有匹配家具。':'当前没有已安装的家具扩展。'})]));
    more.hidden=result.length<=visible;
    more.textContent='显示更多（'+Math.min(24,result.length-visible)+' 项）';
  }
  more.onclick=()=>{
    const offset=found.scrollTop;
    const firstNew=visible;
    visible+=24;render();found.scrollTop=offset;
    found.children[firstNew]?.querySelector('button,a')?.focus({preventScroll:true});
  };
  query.oninput=()=>{visible=24;render();found.scrollTop=0;};
  async function open(trigger,options={}){
    context=options;
    activeFilter=options.onChoose?'':'all';query.value='';visible=24;
    shell.open(trigger,options.title??(options.onChoose?'摆入家具':'家具与演出'));
    renderStatus();
    await readIndex(options);
  }
  async function readIndex(options){
    if(!sourceRows){
      stopWait?.();match.textContent='';more.hidden=true;
      stopWait=showCatalogWait(found,'正在读取家具图鉴…');
    }
    try{
      if(!sourceRows){
        loadRequest??=Promise.resolve().then(loadRows).finally(()=>{loadRequest=null;});
        const rows=await loadRequest;
        sourceRows??=rows;
      }
      if(context!==options || !dialog.open)return;
      render();
      found.scrollTop=0;
      found.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
    }catch(error){
      if(context===options && dialog.open && !sourceRows){
        stopWait?.();
        stopWait=showCatalogWait(found,'家具图鉴读取失败，请重试。',()=>readIndex(options));
      }
    }
  }
  return {open,dialog,refresh(rows){sourceRows=rows;if(dialog.open)render();}};
}
let raf=0, frameRunning=false;
const lowRenderInterval=1000/30;
let lowRenderMode=false, lowRenderDue=0;
function lowRenderGate(now){
  const enabled=document.documentElement.hasAttribute('data-stage-low-render');
  if(enabled!==lowRenderMode){lowRenderMode=enabled;lowRenderDue=0;}
  if(!enabled)return true;
  const due=lowRenderDue||now;
  if(now+1<due)return false;
  // Keep the nominal 30 Hz phase instead of resetting to each RAF timestamp;
  // the unadvanced previous timestamp preserves real elapsed time in delta.
  const missed=Math.floor(Math.max(0,now-due)/lowRenderInterval);
  lowRenderDue=due+(missed+1)*lowRenderInterval;
  return true;
}
function needsTick(){return playing && stageActive && !document.hidden && (cast?.hasPlaying() || candidateWander?.hasWork() || (walk && !walk.done) || Boolean(trialWalk&&!trialWalk.reachedEnd) || [...items.values()].some(it=>it.group&&!it.row.seatPaused));}
function tick(now){
  raf=0;
  if(!needsTick())return;
  if(!lowRenderGate(now)){raf=requestAnimationFrame(tick);return;}
  // A frame timestamp can precede performance.now() from the click that requested it.
  const frameTime=Math.max(previous,now), delta=(frameTime-previous)/1000;
  previous=frameTime;
  // Actor transitions can request a tick while this frame is still advancing.
  // Keep a single RAF owner so a stopped or starting wanderer cannot fork the clock.
  frameRunning=true;
  try{
    cast?.advance(delta);
    candidateWander?.tick(Math.min(delta,.075));
    advanceTrial(delta);
    if(walk && !walk.done){
      try{walkTick(delta);}
      catch(error){walk.done=true;walk.reject(error);}
    }
    update(clock+delta);
  }finally{
    frameRunning=false;
    if(needsTick())raf=requestAnimationFrame(tick);
  }
}
function requestTick(){
  if(raf || frameRunning || !needsTick())return;
  previous=performance.now();raf=requestAnimationFrame(tick);
}
function toggle(on){
  const changed=on!==playing;
  playing=on;el('play').textContent=on?'暂停全场':'继续全场';
  if(!on){cancelAnimationFrame(raf);raf=0;lowRenderDue=0;}
  if(cast?.current()?.seatId)controls();else updateReadout();
  requestTick();
  if(on && visitDirty)queueMicrotask(checkAutoSeat);
  if(changed)cue(on?'room-play':'room-pause',null,null);
}
async function main(){
  document.title='咖啡厅排演 · BA 3D Studio';
  let note='';
  const draftKey='r12-enlarged-layout', draft=sessionStorage.getItem(draftKey);
  const layoutParams=new URLSearchParams(location.search);
  const layoutName=layoutParams.get('layout')??'';
  const garden71=!layoutName && layoutParams.get('demo')==='garden'
  const demoCafe=!layoutName && layoutParams.get('demo')==='cafe';
  const sofa48=!layoutName && !draft && layoutParams.get('demo')==='sofa48';
  const layoutEndpoint=layoutName?'/api/r12-layouts/'+encodeURIComponent(layoutName):'/api/r12-layout';
  const readLayout=async()=>{
    if(sofa48){
      const actors=['left48','right48'].map((id,i)=>({
        id,model:local48,modelName:title48,motionSource:local48,x:i?1.2:-1.2,z:1.8,yaw:0,
        clipIndex:0,time:0,playing:true,...(i?{hiddenParts48:['halo']}:{})
      }));
      const table={id:'sofa48',kind:'native-group-party-sofa',actor:null,x:0,z:0,yaw:0,
                   groupSeats:{seat1:actors[0].id,seat2:actors[1].id},seatTime:0,seatPaused:false};
      const camera={x:0,y:.56,z:0,theta:-1.24,phi:1.31,radius:3.65,fov:30};
      return {saved:{version:12,roomSpec:'display-20x20',items:[table],actors,camera,wanderActors:[]},
              recovering:false,tag:null,draftNeedsCopy:true,imported:true};
    }
    if(garden71){
      const actors=['0358','0359'].map((id,i)=>({id:'garden-'+id,model:'r11:ch'+id+'-cafe176',x:i?2:-2,z:1,yaw:0,
        scale:1,y:0,clipIndex:null,time:0,playing:true,seatId:null}))
      const furniture={id:'garden-table',kind:'native-group-minigarden',actor:null,x:0,y:0,z:-1.8,yaw:0,scale:1,
        groupSeats:{seat1:actors[0].id,seat2:actors[1].id},seatTime:0,seatPaused:false}
      const camera={x:0,y:.7,z:-1.8,theta:.45,phi:1.13,radius:5,fov:31}
      return {saved:{version:12,roomSpec:'display-20x20',items:[furniture],actors,camera,wanderActors:[]},
        recovering:false,tag:null,draftNeedsCopy:true,imported:true}
    }
    if(draft){
      const stored=JSON.parse(draft);
      return {saved:stored.layout??stored, recovering:false, tag:stored.tag??null, draftNeedsCopy:!stored.layout||stored.exportOnly===true,imported:stored.imported===true};
    }
    if(demoCafe)return {saved:await getJSON('/presets/cafe.json'),recovering:false,tag:null,draftNeedsCopy:true,imported:true};
    const res=await fetch(layoutEndpoint);
    if(res.status===422 || (layoutName && res.status===404))return {saved:null,recovering:true};
    if(!res.ok)throw Error('无法读取咖啡厅存档（'+res.status+'）');
    return {saved:await res.json(),recovering:false,tag:res.headers.get('ETag')};
  };
  const [serverInfo,{saved,recovering,tag,draftNeedsCopy,imported}]=await Promise.all([getJSON('/api/r12'),readLayout()]);
  let layoutTag=tag??null, exportOnly=Boolean(recovering||draftNeedsCopy);
  function offerLayoutCopy(text){
    const save=el('save');
    save.textContent='导出布局副本';
    const hint=document.createElement('p');
    hint.className='hint';
    hint.id='layout-recovery-note';
    hint.setAttribute('role','status');
    hint.textContent=text;
    document.querySelector('header').after(hint);
    save.setAttribute('aria-describedby',hint.id);
  }
  const activeLayoutName=el('active-layout-name');
  activeLayoutName.textContent=demoCafe?'演示 · 咖啡厅热闹全景':layoutName||'默认咖啡厅';
  if(garden71)activeLayoutName.textContent='日服 1.76 · 迷你花园（双人预览）'
  if(sofa48)activeLayoutName.textContent='双人同桌 · 第 2 位初始隐藏光环'
  activeLayoutName.hidden=false;
  if(recovering)offerLayoutCopy('这份存档暂时读不出来，已打开空房。可从「存档」切换，或导出当前房间的 JSON 副本。');
  if(draftNeedsCopy)offerLayoutCopy(imported?'当前是布局预览，可以导出 JSON 副本。':'这份扩建草稿可以导出布局副本。');
  if(!serverInfo.roomTransport)throw Error('这个地址仍在运行旧版服务。请从新版「打开双入口」进入。');
  canScaleInstances=Boolean(serverInfo.spatialHandles);
  roomSpec=saved?(saved.roomSpec??'local-12x10'):'display-20x20';
  const large=roomSpec==='display-20x20';
  message('正在打开墙地与当前布局…',false,true);
  const initial=saved??{items:[],actors:[]};
  layoutWalkers=Array.isArray(initial.wanderActors)?new Set(initial.wanderActors):null;
  for(const [id,mode] of Object.entries(initial.wanderOverrides??{}))wanderOverrides.set(id,mode);
  const oldLamp=initial.surfaces?.wallHangings?.find(row=>row.id==='my_ariussummer_01_wallacc_01');
  if(oldLamp?.anchor){
    const {x,y,z,scale=1}=oldLamp.anchor;
    initial.items.push({id:createLocalId(),kind:'candidate-wall-17107',actor:null,x,y,z,yaw:0,scale});
    initial.surfaces={...initial.surfaces,wallHangings:[]};
  }
  const [camera, path, {setupCast}, room, furniture, library, content, loadedScene]=await Promise.all([
    import('./room-camera.js'), import('./room-path.js'), import('./room-cast.js'),
    getJSON(large?'/room20-config.json':'/room-config.json'),getJSON('/catalog.json'),getJSON('/api/r12-actors'),getJSON('/api/candidate-content'),
    customElements.whenDefined('model-viewer').then(()=>open(stage,large?'/room20.glb':'/room.glb','墙地')),
  ]);
  ({cameraPose:readCamera,frameRoom,panCamera:panStage,restoreCamera:applyCamera,bindRoomCameraInput,setRoomCameraLimit:setCameraLimit,
    constrainCameraTarget,bindCameraPanBounds}=camera);
  ({planWalk}=path);
  config=room;catalog=furniture;actors=library.actors;scene=loadedScene;
  candidatePlacement=createCandidatePlacement({scene,config});
  wallOpenings=createRoomWallOpenings(scene.model);
  try{
    const {setupRoomSurfaces}=await import('./candidate-surfaces.js');
    roomSurfaces=setupRoomSurfaces({stage,scene,config,loadModel,saved:initial.surfaces,message,content,onEdit:markLayoutEdited,
      changed:()=>{wallOpenings.refresh(items.values());scene.queueRender();requestTick();}});
    await roomSurfaces.ready;
  }catch(error){note+='房间外观恢复失败，保存布局时会保留原外观。'+error.message+' ';}
  const gallery=createGalleryPicker({id:'actor-gallery',inputId:'actor-query',gridId:'actor-cards'});
  const activateCafeTab=setupCafeTabs();
  playing=!initial.scenePaused;
  el('room-size').textContent=config.columns+' × '+config.rows+' 格 · 每格 '+config.step.toFixed(2)+' 米';
  el('enlarge').hidden=large;
  actors.push(...catalog.actors.filter(a=>a.library));
  kinds=new Map([...(config.decor??[]),...catalog.scenes.filter(scene=>!scene.previewOnly)].map(s=>[s.id,s]));
  if(initial.items.some(row=>row.kind.startsWith('victory--')))await loadVictoryGroups();
  frame();
  applyCameraPreferences(cameraPrefs);
  bindCameraPanBounds(stage,config,limited);
  if(initial.camera && (demoCafe || layoutName || imported || readGlobal().keepCamera))restoreCamera(initial.camera);
  const f=config.floor;map.height=Math.round(map.width*(f.maxZ-f.minZ)/(f.maxX-f.minX));
  function fillPresetActors(preferred){
    const select=el('actor');
    const empty=new Option('空席','');empty.dataset.pickEmpty='';
    select.replaceChildren(empty,...actors.map(actor=>{
      const option=new Option(actor.name,actor.id);
      describeForm(option,actor);
      option.title=actor.sourceName??'';
      if(actor.icon)option.dataset.icon=actor.icon;
      if(actor.aliases?.length)option.dataset.aliases=actor.aliases.join(' ');
      if(actor.primaryClass)option.dataset.actorClass=actor.primaryClass;
      return option;
    }));
    select.value=actors.some(actor=>actor.id===preferred)?preferred:'';
  }
  fillPresetActors('');
  let furnitureLoadFailed=false;
  for(const savedItem of initial.items){
    const row=isWallItem(savedItem)?onWall(savedItem,wallSide(savedItem)):savedItem;
    message('正在摆入'+(kinds.get(row.kind)?.name??row.kind)+'…',false,true);
    try{await install(row);}
    catch(e){
      furnitureLoadFailed=true;
      note+='载入'+(kinds.get(row.kind)?.name??row.kind)+'失败。'+e.message+' ';
    }
  }
  const rejoinWandering=id=>{
    if(!cast.playback(id)?.idle || cast.performance(id))return;
    manualActors.delete(id);
    candidateWander.release(id);
  };
  cast=setupCast({stage,scene,onAppearanceChange:()=>queueMicrotask(controls),models:actors,config,gallery,action,changeMotion,message,draw,requestTick,loadModel,onNavigationChange:navigationChanged,onModelsChange:gallery.refresh,
    rememberCamera:()=>{previousCamera=cameraPose();updateCameraActions();},
    onPlacementChange:(id,before,after)=>recordPlacementEdit('actor',id,before,after),
    onLayoutEdit:markLayoutEdited,
    onManualActor:manualActor,canInterrupt:id=>visitors.has(id)||Boolean(candidateWander?.owns(id)),
    async onActorLeaving(row){
      candidateWander?.interrupt(row.id);
      if(row.seatId)await leaveSeat(items.get(row.seatId),null,row.id);
      finishSeatChoice(row.id);
      manualActors.delete(row.id);
      wanderOverrides.delete(row.id);
      syncWandering();
      cue('actor-pause',row.id,null,'removed');
    },
    onClipStarted(id,name){
      rejoinWandering(id);
      if(name)cue(/^cafe_reaction(?:$|_)/i.test(name)?'cafe-reaction':'actor-action',id,null,null,name);
    },
    onActorPaused(id){cue('actor-pause',id,null);},
    onActorResumed:rejoinWandering,
    onTrialStopped:handleTrialStopped,
    onRelink:restoreSeats,seatRoot,
    reservedSeat:id=>[...items.values()].find(it=>occupiedActors(it.row).includes(id))?.row.id??null,
    canShareSeat:(seat,id)=>Object.values(explicitSeats(items.get(seat)?.row??{})??{}).includes(id),
    selectActor(){selected=null;controls();},
    actorPlacementError,
    furnitureAt(actor){return [...items.values()].some(it=>!isFloorRug(it.row)&&standingInArea(actor,bounds(it.row,it.footprint)));}});
  const seed=new URL(location.href).searchParams.get('wanderSeed');
  let seedState=seed===null?0:Number(seed)>>>0;
  const random=seed===null?Math.random:()=>{
    seedState=(Math.imul(1664525,seedState)+1013904223)>>>0;
    return seedState/4294967296;
  };
  candidateWander=createCandidateWander({cast,walkContext,planWalk,requestTick,random,
    eligible:id=>actorWantsToWander(id)&&!manualActors.has(id)&&!visitors.has(id)&&walk?.actorId!==id
  });
  busy=true;
  if(initial.actors?.length)message('正在恢复场上的演员和席位…',false,true);
  const failures=await cast.restore(initial.actors??[]);
  const seatFailures=await restoreSeats();
  failures.push(...seatFailures);
  const partialLayout=furnitureLoadFailed || seatFailures.length>0;
  racingPanel=installRacingRoomPanel({editor:el('editor'),selected:()=>items.get(selected),
    clock:seatTime,cast,action,occupy:assignGroupSeats,leave:leaveSeat,pause:setSeatPlaying});
  pairedPanel=installPairedFurniturePanel({editor:el('editor'),selected:()=>items.get(selected),
    clock:seatTime,cast,action,occupy:assignGroupSeats,leave:leaveSeat,pause:setSeatPlaying});
  busy=false;
  if(failures.length)note+=failures.join('；')+'。';
  if(cast.missing().length)note+='暂未显示的演员将保留在存档中。';
  for(const [id,dir] of [['cam-left',-1],['cam-right',1]]){
    el(id).disabled=false;el(id).onclick=()=>panCamera(dir);
  }
  const cameraRestore=el('camera-restore'),cameraFocus=el('camera-focus'),cameraFov=el('camera-fov');
  const updateCameraActions=()=>{
    cameraRestore.disabled=!previousCamera;
    cameraFocus.disabled=!Boolean(cast?.current()||items.has(selected));
    const fov=Number(String(stage.fieldOfView??'').replace(/[^0-9.]/g,''));
    if(Number.isFinite(fov)){
      const value=String(Math.round(fov*100)/100);
      let extra=cameraFov.querySelector('option[data-custom]');
      if(!Array.from(cameraFov.options).some(item=>item.value===value)){
        if(!extra){extra=new Option();extra.dataset.custom='';cameraFov.add(extra);}
        extra.value=value;extra.textContent=value+'°';
      }
      if(cameraFov.value!==value)cameraFov.value=value;
    }
  };
  cameraRestore.disabled=true;cameraFocus.disabled=true;cameraFov.disabled=false;
  cameraRestore.onclick=()=>{
    if(!previousCamera)return;
    const pose=previousCamera;previousCamera=null;restoreCamera(pose);updateCameraActions();message('已恢复上一机位。');
  };
  cameraFocus.onclick=async()=>{
    try{
      const {createSceneFraming}=await import('./room-scene-control.js');
      const actor=cast?.current(),id=actor?.id??selected;
      if(!id)return;
      const before=cameraPose();
      const focusPose=goal=>easeFocus101(t=>{
        const pose={...goal};
        for(const k of ['x','y','z','phi','radius'])pose[k]=before[k]+(goal[k]-before[k])*t;
        restoreCamera(pose);
      },()=>(cast?.current()?.id??selected)===id);
      createSceneFraming({stage,scene,cast,items,frameRoom:frame,cameraPose,restoreCamera:focusPose})
        .frame({kind:actor?'actor':'item',id,ignoreBackdrop:true});
      previousCamera=before;updateCameraActions();message('已聚焦选中对象，可用“恢复上一机位”返回。');
    }catch(error){message(error.message);}
  };
  cameraFov.onchange=()=>{
    const fov=Number(cameraFov.value);if(!Number.isFinite(fov))return;
    previousCamera=cameraPose();restoreCamera({...previousCamera,fov});updateCameraActions();
    message('视角已调整为 '+fov+'°。');
  };
  updateCameraActions();
  stage.addEventListener('camera-change',updateCameraActions);
  bindRoomCameraInput(stage,{readSpeed:()=>camera.panSpeedForView(stage,cameraPrefs.cameraSpeed,cameraPrefs.nearPrecision),
    limited,roomConfig:config,scene,
    toggle:el('camera-stick-toggle'),pad:el('camera-stick'),knob:el('camera-stick-knob')});
  if(partialLayout){
    if(!exportOnly){
      exportOnly=true;
      const missing=furnitureLoadFailed?(seatFailures.length?'家具和席位':'家具'):'席位';
      offerLayoutCopy('部分'+missing+'暂时无法恢复，原存档已保留。恢复素材后可重试咖啡厅，也可导出当前画面的布局副本。');
      retryRoom.hidden=false;
      retryRoom.onclick=()=>{
        if(layoutRevision!==savedLayoutRevision &&
          !confirm('重试会用原存档重新打开咖啡厅。当前未保存的摆位将丢失。继续吗？'))return;
        transferringLayout=layoutRevision!==savedLayoutRevision;
        location.reload();
      };
    }
    note+='布局副本只包含当前已恢复的家具和席位。';
  }
  const selectItem=id=>{cast.deselect();selected=items.has(id)?id:null;controls();};
  const expand=open=>{
    el('object-body').hidden=!open;el('drawer-toggle').textContent=open?'收起详情':'展开详情';
    el('drawer-toggle').setAttribute('aria-expanded',String(open));
  };
  function pick({type,id}){
    if(busy&&!canInterruptWalk())return;
    if(el('cafe-tab-object').getAttribute('aria-selected')!=='true')
      activateCafeTab('cafe-tab-object');
    if(el('object-body').hidden || el('drawer-toggle').getAttribute('aria-expanded')!=='true')expand(true);
    handleTarget=id?type+':'+id:null;
    if(trialWalk&&!(type==='actor'&&id===trialWalk.actorId))stopTrialWalk('selection',true);
    if(type==='actor')cast.select(id);else selectItem(id);
    const key=keyOfSelection();
    if(handleTarget!==key){handleTarget=key;updateMarker();}
  }
  el('seat-cast-links').addEventListener('click',event=>{
    const id=event.target.dataset.actor;
    if(!id||!selected||cast.row(id)?.seatId!==selected)return;
    pick({type:'actor',id});
    const entry=el('fitting-stage-host').querySelector('.fit-open');
    (entry?.checkVisibility()?entry:el('return-seat')).focus({preventScroll:true});
  });
  el('return-seat').onclick=()=>{
    const id=cast.current()?.seatId;
    if(id&&items.has(id))pick({type:'item',id});
  };
  el('toggle-seat-actor').onclick=()=>{
    const it=items.get(cast.current()?.seatId);
    if(!busy&&!motionBusy&&playing&&it?.group)setSeatPlaying(it,Boolean(it.row.seatPaused));
  };
  el('object-select').onchange=e=>{const [type,id]=e.target.value.split(':');pick({type,id});};
  el('drawer-toggle').onclick=()=>expand(el('object-body').hidden);
  let indexedFurniture=null;
  const readFurnitureIndex=()=>indexedFurniture ??= getJSON('/furniture-index.json').catch(error=>{
    indexedFurniture=null;throw error;
  });
  const furniturePicker=setupFurniturePicker(readFurnitureIndex);
  const {dialog:libraryDialog}=furniturePicker;
  el('tools-open').disabled=false;
  el('tools-open').onclick=()=>{
    const active=el('room-tools').hidden;
    activateCafeTab(active?'cafe-tab-advanced':'cafe-tab-object');
    el('tools-open').setAttribute('aria-expanded',String(active));
  };
  el('cafe-tab-surfaces')?.addEventListener('click',()=>el('room-surfaces')?.scrollIntoView({block:'nearest'}));
  el('cafe-tab-advanced')?.addEventListener('click',()=>el('room-tools')?.scrollIntoView({block:'nearest'}));
  function restorePickerFocus(button){
    if(document.activeElement===document.body && !document.querySelector('dialog[open]')){
      const preview=el('object-select').objectPreview100;
      const target=button.disabled?(preview?.focusTarget()??el('object-select')):button;
      target.focus({preventScroll:true});
    }
  }
  const models=el('cast-model'), addActor=el('open-actors'), swapActor=el('swap-actor');
  hidePickerSelect(models);
  function actorPlaybackButton(id,label,restart){
    const button=document.createElement('button');
    button.type='button';
    button.id=id;
    button.textContent=label;
    button.onclick=()=>{
      const actor=cast.current();
      if(!actor || actor.seatId || actor.clipIndex==null)return;
      void changeMotion(actor.id,async()=>{
        const former=await manualActor(actor.id);
        try {
          cast.seekActor(actor.id,0,restart);
          markLayoutEdited();
          if(restart){
            const clip=cast.playback(actor.id)?.clip;
            if(clip)cue(/^cafe_reaction(?:$|_)/i.test(clip)?'cafe-reaction':'actor-action',actor.id,null,null,clip);
          }
          message(restart?(playing?'已从头播放此人的动作。':'此人已回到动作开头，继续全场后播放。'):'已停止此人的动作。');
        }catch(error){rollbackActor(actor.id,former);throw error;}
      });
    };
    return button;
  }
  el('cast-toggle').after(actorPlaybackButton('actor-stop-clip','停止此人动作',false),
    actorPlaybackButton('actor-restart-clip','从头播放此人',true));

  const victoryPlaybackButton=(id,label,stop)=>{
    const button=document.createElement('button');
    button.id=id;
    button.type='button';
    button.textContent=label;
    button.hidden=true;
    button.onclick=()=>void action(()=>{
      const item=items.get(selected);
      if(!item?.group?.victory)return;
      item.group.reset();
      if(stop)item.row.victoryStopped=true;
      setSeatPlaying(item,!stop,0);
      markLayoutEdited();
      message(stop?'这组演出已停止。':playing?'已从起势重播。':'这组已回到起势，继续全场后播放。');
    });
    return button;
  };
  el('seat-clock').before(victoryPlaybackButton('victory-stop','停止演出',true),
    victoryPlaybackButton('victory-restart','从头重播',false));
  const victoryPicker=document.createElement('select');
  hidePickerSelect(victoryPicker);
  const victorySeats=document.createElement('fieldset');
  victorySeats.id='victory-seats';
  victorySeats.hidden=true;
  el('editor').prepend(victoryPicker,victorySeats);
  let victoryKey;
  const activeVictorySeat=new WeakMap();
  victoryPanel=(item,locked)=>{
    const definition=kinds.get(item?.row.kind)?.victory;
    victorySeats.hidden=!definition || !item.group;
    if(victorySeats.hidden){
      if(victoryKey){victorySeats.replaceChildren();cast.fitting?.refresh();}
      victoryKey=null;
      return;
    }
    victorySeats.disabled=locked;
    const assignments=item.row.victoryCast??{};
    const key=item.row.id+JSON.stringify(assignments);
    if(key===victoryKey)return;
    victoryKey=key;
    const heading=document.createElement('legend');
    heading.textContent='调整演出角色';
    const seats=document.createElement('div'),panels=[];
    seats.className='victory-tabs';
    seats.setAttribute('role','group');
    seats.setAttribute('aria-label','选择合演席位');
    const pickSeat=index=>{
      activeVictorySeat.set(item,index);
      panels.forEach(({line,tab},i)=>{
        line.hidden=index!==i;
        tab.setAttribute('aria-pressed',String(index===i));
      });
    };
    victorySeats.replaceChildren(heading,seats);
    const replace=(index,model)=>action(async()=>{
      if(items.get(item.row.id)!==item)throw Error('这组演出已经离场。');
      message('正在更换第 '+(index+1)+' 席…',false,true);
      await item.group.replaceSeat(index,model);
      // A successful recast invalidates just this seat, never another instance.
      cast.fitting?.drop(item.group.fittingKeys[index]);
      const next={...(item.row.victoryCast??{})};
      const seat=index+1;
      if(model && model.id!=='r11:'+definition.actors[index].stableId)next[seat]=model.id;
      else delete next[seat];
      item.row.victoryCast=next;
      item.group.sample(seatTime(item));
      markLayoutEdited();
      scene.queueRender();
      message('第 '+seat+' 席已更换。');
    });
    definition.actors.forEach((row,index)=>{
      const current=assignments[index+1];
      const title=actors.find(model=>model.id===current)?.name??row.label;
      const line=document.createElement('div');
      line.className='actions';
      const choose=document.createElement('button');
      choose.type='button';
      choose.setAttribute('aria-haspopup','dialog');
      choose.textContent='换角色 · 第 '+(index+1)+' 席 · '+title;
      choose.dataset.seatName=choose.textContent;
      const tab=document.createElement('button');
      tab.type='button';
      tab.textContent=(index+1)+' 席';
      tab.title=title;
      tab.setAttribute('aria-label','第 '+(index+1)+' 席 · '+title);
      tab.onclick=()=>pickSeat(index);
      panels.push({line,tab});
      seats.append(tab);
      choose.onclick=()=>{
        victoryPicker.replaceChildren(...actors.filter(model=>model.library&&model.url).map(model=>{
          const option=new Option(model.name,model.id);
          option.title=model.sourceName??'';
          describeForm(option,model);
          if(model.icon)option.dataset.icon=model.icon;
          if(model.aliases?.length)option.dataset.aliases=model.aliases.join(' ');
          if(model.primaryClass)option.dataset.actorClass=model.primaryClass;
          return option;
        })); 
        gallery.open(victoryPicker,{fitting:true,title:'更换第 '+(index+1)+' 席',trigger:choose,selectedValue:current??'r11:'+row.stableId,
          onChoose:id=>{if(id!==current)void replace(index,actors.find(model=>model.id===id));}});
      };
      line.append(choose);
      if(current){
        const reset=document.createElement('button');
        reset.type='button';
        reset.className='reset-cast';
        reset.textContent='换回默认演员 · '+row.label;
        reset.title='这一席会换回默认演员并清除试穿。只想还原服装请点「恢复原套」。';
        reset.onclick=()=>void replace(index,null);
        line.append(reset);
      }
      victorySeats.append(line);
      cast.fitting?.bindSlot(line,()=>items.get(item.row.id)===item && selected===item.row.id
        ? item.group.fittingTarget(index) : null);
    });
    pickSeat(activeVictorySeat.get(item)??0);
  };
  const initialVictory=[...items.values()].find(item=>item.group?.victory);
  if(initialVictory){cast.deselect();selected=initialVictory.row.id;}
  const preset=el('actor');
  presetPicker=bindPickerButton(preset,el('seat-preset-picker'),{
    fallback:'空席',
    open:trigger=>gallery.open(preset,{trigger,title:'为「'+kinds.get(items.get(selected)?.row.kind)?.name+'」选择演员预设'}),
  });
  addActor.onclick=()=>gallery.open(models,{casting:true,title:'添加角色到咖啡厅',trigger:addActor,selectedValue:null,
    onChoose:async id=>{
      await cast.addFromCatalog(id);
      expand(true);
      restorePickerFocus(addActor);
    }});
  swapActor.onclick=()=>{
    const actor=cast.current();
    if(!actor)return;
    gallery.open(models,{casting:true,title:'更换「'+cast.actorName(actor.id)+'」',trigger:swapActor,selectedValue:actor.model,
      onChoose:async id=>{
        if(id===actor.model)return;
        await action(async()=>{
          candidateWander?.interrupt(actor.id);
          message('正在更换角色…',false,true);
          const next=await cast.replaceActor(actor.id,id);
          message('已更换为'+next.modelName+'。');
        },{actorId:actor.id});
        restorePickerFocus(swapActor);
      }});
  };
  el('tools-random').onclick=()=>el('first-random').click();
  el('limit-shortcut').onclick=()=>{
    if(window.parent===window)window.ANI002Settings?.open();
    else if(document.referrer)parent.postMessage({channel:'ani002:stage-appearance:v1',kind:'open-room-settings'},new URL(document.referrer).origin);
  };
  el('cast-limit').addEventListener('change',controls);
  window.addEventListener('ani002:global-applied',({detail})=>{
    if(typeof detail.castLimit==='string')controls();
  });
  el('open-furniture').disabled=false;
  el('open-furniture').onclick=event=>furniturePicker.open(event.currentTarget);
  const snap=n=>Math.round(n/config.step)*config.step;
  const moveSelected=changes=>{
    if(busy)return;
    const actor=cast.current();
    if(!actor&&!items.has(selected))return false;
    const moved=actor?cast.move(changes):move(changes);
    return moved;
  };
  if(serverInfo.spatialHandles){
    const {bindPlacementHandles}=await import('./room-gizmo.js');
    placeHandles=bindPlacementHandles(stage,()=>cast.current()??items.get(selected)?.row,gizmoMove,config.step);
    document.addEventListener('placement-drag-start',onPlacementDragStart);
    document.addEventListener('placement-drag-end',onPlacementDragEnd);
  }
  new ResizeObserver(()=>{updateMarker();setCameraLimit(stage,config);}).observe(stage);
  el('undo-placement').onclick=undoPlacement;
  el('place-selected').onclick=()=>{
    if(el('place-selected').disabled)return;
    setMoveMode(keyOfSelection());stage.focus();
  };
  el('ground-selected').onclick=()=>{
    if(el('ground-selected').disabled)return;
    const actor=cast.current();
    try{applyTransform(actor?'actor':'item',actor?.id??selected,{y:0,pitch:0,roll:0});controls();message('已落地摆正。');}
    catch(error){message(error.message,true);}
  };
  el('rotate-selected').onclick=()=>{
    if(el('rotate-selected').disabled)return;
    const actor=cast.current();
    if(actor){
      try{applyTransform('actor',actor.id,{yaw:(actor.yaw+90)%360});controls();message('已旋转 90°。');}
      catch(error){message(error.message,true);}
      return;
    }
    el('rotate').click();
  };
  for(const name of ['place-object','place-actor'])el(name).onclick=()=>{
    setMoveMode(keyOfSelection());stage.focus();
  };
  for(const name of ['ground-object','ground-actor'])el(name).onclick=()=>{
    const actor=cast.current();
    try{applyTransform(actor?'actor':'item',actor?.id??selected,{y:0,pitch:0,roll:0});controls();message('已落地摆正。');}
    catch(error){message(error.message,true);}
  };
  el('cast-rotate').onclick=()=>el('rotate-selected').click();
  el('move-cancel').onclick=()=>setMoveMode(null);
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !document.querySelector('dialog[open]'))setMoveMode(null);
  });
  const [{setupPerformances},{bindRoomPicking}]=await Promise.all([import('./room-performance.js'),import('./room-pick.js')]);
  performances=setupPerformances({items,kinds,actors,cast,furniturePicker,selected:()=>selected,selectItem,install:installEdited,action,setSeatPlaying,
    manual:manualActor,rollbackActor,releaseManual:id=>manualActors.delete(id),leave:leaveSeat,refresh:controls,message,stage,scene,
    async castSeat(it,row,id){
      const def=cast.seatCandidate(id);
      if(!def || cast.row(id)?.seatId)throw Error('该演员暂时无法入席。');
      await installEdited({...row,actor:null,occupant:id,seatTime:0,seatPaused:false},!it,def);
      if(row.occupant){cast.setSeat(row.occupant,null);cue('seat-leave',row.occupant,row.id,'replaced');}
      cast.setSeat(id,row.id);cue('seat-enter',id,row.id);
    }});
  bindRoomPicking({stage,scene,visibleHit:wallOpenings.visibleHit,objects:()=>[
    ...cast.sceneRoots().map(a=>({...a,type:'actor'})),
    ...cast.choices().filter(a=>a.seatId).map(({id,seatId})=>({type:'actor',id,root:seatRoot(seatId,id)})).filter(o=>o.root),
    ...[...items.values()].map(it=>({type:'item',id:it.row.id,root:it.world}))],onPick:pick,
    placing:()=>Boolean(moveTarget),onFloor(point){
      if(moveTarget!==keyOfSelection() || busy)return;
      if(!point){message('请点房间里露出的地板。',true);return;}
      if(moveSelected({x:snap(point.x),z:snap(point.z)})){setMoveMode(null);message('已移到所选地格。');}
    }});
  actorWanderMode.onchange=()=>{
    const actor=cast.current(), mode=actorWanderMode.value;
    if(!actor || (mode==='wander' && !cast.supportsWandering(actor.id)))return;
    if(mode==='inherit')wanderOverrides.delete(actor.id);
    else wanderOverrides.set(actor.id,mode);
    if(!actorWantsToWander(actor.id))candidateWander.interrupt(actor.id);
    else manualActors.delete(actor.id);
    candidateWander.release(actor.id);
    syncWandering();
    if(mode==='wander')candidateWander.prioritize(actor.id);
    markLayoutEdited();
    controls();
  };
  const wanderButton=document.createElement('button');
  wanderButton.type='button';wanderButton.id='candidate-wander';
  function setWandering(on){
    wanderRequested=on;
    syncWandering();
    wanderButton.textContent=on?'默认走动：开':'默认走动：关';
    wanderButton.setAttribute('aria-pressed',String(on));
  }
  if(layoutWalkers){
    wanderButton.dataset.layoutScope='true';
    const scope=document.createElement('span');
    scope.className='hint';
    scope.textContent='可逐人设置空闲行为';
    activeLayoutName.after(scope);
  }
  setWandering(layoutWalkers?initial.wanderOnOpen!==false:readGlobal().wander);
  window.addEventListener('ani002:global-applied',({detail})=>{
    if(layoutWalkers || typeof detail.wander!=='boolean' || detail.wander===wanderRequested)return;
    setWandering(detail.wander);
  });
  wanderButton.onclick=()=>{
    const on=!wanderRequested;
    setWandering(on);
    if(layoutWalkers)markLayoutEdited();
    else writeGlobal('wander',on);
    message(on?'已开启房间默认走动。':'已关闭房间默认走动。单独设置的角色仍按自己的选择。');
    updateReadout();
  };
  el('visit').after(wanderButton);
  el('visit').onclick=()=>{
    candidateWander.setEnabled(false);
    startVisitors();
    syncWandering();
  };
  el('auto-seat-cancel').onclick=()=>{
    for(const id of [...visitors])finishSeatChoice(id);
    if(walk && autoWork)cancelWalk();
    visitDirty=false;autoSeatControls();message('已取消访客找座。');
  };
  el('frame').onclick=()=>{frame();updateCameraActions();};el('frame').disabled=false;el('play').onclick=()=>toggle(!playing);el('play').disabled=false;toggle(playing);
  async function addItem(kind,assertActive){
    const def=kinds.get(kind);
    if(!def)throw Error('此家具尚不可摆入。');
    const name=def.name,id=createLocalId();
    message('正在摆入'+name+'…',false,true);
    await installEdited({id,kind,actor:null,x:0,z:0,yaw:0},true,null,true,assertActive);
    message('已放入'+name+'。');
    return id;
  }
  placeCatalogFurniture=async kind=>{
    const id=await action(()=>addItem(kind));
    if(!id)return;
    if(libraryDialog.open)libraryDialog.close();
    pick({type:'item',id});
  };
  // Earlier local tools address the paired surfaces and the single sun lamp by ID.
  // Keep those operations on the live room objects while the catalog handles normal placement.
  if(roomSurfaces){
    const legacy=document.createElement('div');
    legacy.hidden=true;
    const style=document.createElement('select');
    style.id='surface-style';
    for(const [id,label] of [['default','原木'],['blue','蓝格'],['arius','海滨']])style.add(new Option(label,id));
    legacy.append(style);
    const command=(id,run)=>{
      const button=document.createElement('button');
      button.id=id;button.type='button';button.onclick=run;legacy.append(button);
    };
    command('surface-apply',()=>roomSurfaces.select({floor:style.value,wall:style.value}).catch(error=>message(error.message,true)));
    const lamp=()=>[...items.values()].find(it=>it.row.kind==='candidate-wall-17107' && wallSide(it.row)==='right');
    command('surface-hang',()=>{if(!lamp())void placeCatalogFurniture('candidate-wall-17107');});
    command('surface-unhang',()=>{const it=lamp();if(it){pick({type:'item',id:it.row.id});el('remove').click();}});
    el('room-surfaces').append(legacy);
  }
  el('remove').onclick=()=>{if(busy)return;const it=items.get(selected);if(!it)return;
    undoPlacements.delete(placementKey('item',selected));
    it.dispose();items.delete(selected);
    if(it.wallOpening)wallOpenings.refresh(items.values());
    markLayoutEdited();
    for(const id of occupiedActors(it.row))if(cast.seatCandidate(id)){
      cast.setSeat(id,null);manualActors.delete(id);cue('seat-leave',id,it.row.id,'removed');
    }
    selected=items.keys().next().value;
    controls();scene.queueRender();message('已移出房间。');navigationChanged();};
  el('rotate').onclick=()=>{
    const item=items.get(selected);
    if(!item)return;
    if(!isWallItem(item.row)){move({yaw:(item.row.yaw+90)%360});return;}
    const next=wallSide(item.row)==='right'?'left':'right';
    const f=config.floor;
    const along=next==='left'
      ? f.minX + (item.row.z-f.minZ)*(f.maxX-f.minX)/(f.maxZ-f.minZ)
      : f.minZ + (item.row.x-f.minX)*(f.maxZ-f.minZ)/(f.maxX-f.minX);
    move(onWall({...item.row,[next==='left'?'x':'z']:along},next));
  };
  el('actor').onchange=e=>{const actor=e.target.value||null;action(async()=>{
    if((items.get(selected).row.actor??null)===actor)return;
    const {seatTime,seatPaused,...row}=items.get(selected).row;
    await installEdited({...row,actor});message(actor?'学生已就位。':'已留出空席。');requestTick();
  });};
  el('seat-enter').onclick=()=>{
    const it=items.get(selected), id=el('seat-instance').value;
    action(async()=>{
      await manualActor(id);
      await occupy(it,id);
      markLayoutEdited();
      cue('seat-enter',id,it.row.id);
      message('场上演员已入席。');
    },{actorId:id,itemId:it?.row.id});
  };
  const toggleFurnitureVisibility=()=>{
    if(busy||motionBusy)return;
    const it=items.get(selected);if(!it)return;
    it.row.hidden=!it.row.hidden;setFurnitureVisibility(it,!it.row.hidden);
    if(it.wallOpening)wallOpenings.refresh(items.values());
    markLayoutEdited();
    controls();scene.queueRender();navigationChanged();
    message(it.row.hidden?'已隐藏该家具实例；仍可从对象列表恢复。':'已恢复该家具实例。');
  };
  for(const id of ['hide-object','item-hide']) if(el(id))el(id).onclick=toggleFurnitureVisibility;
  if(el('cast-hide')) el('cast-hide').onclick=()=>{
    if(busy||motionBusy)return;
    const actor=cast.current();if(!actor)return;
    const result=cast.toggleVehicleVisibility(actor.id);
    if(!result.changed)message(result.reason,true);
    else{
      markLayoutEdited();
      message(result.hidden?'已隐藏此人的载具。':'已恢复此人的载具。');
    }
    controls();scene.queueRender();
  };
  el('seat-walk').onclick=()=>{
    const id=el('seat-instance').value;
    const it=items.get(selected);
    return action(async()=>{
      await manualActor(id);
      if(await walkToSeat(it,id))markLayoutEdited();
    },{actorId:id,itemId:it?.row.id});
  };
  el('walk-cancel').onclick=cancelWalk;
  el('trial-walk-inplace').onclick=()=>startTrialWalk('inplace');
  el('trial-walk-line').onclick=()=>startTrialWalk('line');
  el('trial-walk-stop').onclick=()=>stopTrialWalk('stopped');
  async function leaveSeat(it,beforeRelease=null,onlyActor=null){
    if(!it)return;
    if(explicitSeats(it.row)){
      const remaining=onlyActor && it.row.racingSeats
        ?Object.fromEntries(Object.entries(it.row.racingSeats).filter(([,id])=>id!==onlyActor)):{};
      await assignGroupSeats(it,remaining,false,beforeRelease);
      if(!beforeRelease)message('互动席位已更新。');
      return;
    }
    const id=it.row.occupant;
    const {occupant,seatTime,seatPaused,...empty}=it.row;
    await install({...empty,actor:null},false,null,true,beforeRelease);
    if(occupant||it.row.actor)markLayoutEdited();
    if(id && cast.seatCandidate(id)){cast.setSeat(id,null);manualActors.delete(id);cue('seat-leave',id,it.row.id,'left');}
    if(!beforeRelease)message('空席已恢复。');
  }
  el('seat-leave').onclick=()=>action(()=>leaveSeat(items.get(selected)));
  el('seat-toggle').addEventListener('click',()=>{
    if(items.get(selected)?.group?.victory)markLayoutEdited();
  });
  map.onclick=e=>{const box=map.getBoundingClientRect();map.focus();moveSelected({x:snap(f.minX+(e.clientX-box.left)/box.width*(f.maxX-f.minX)),z:snap(f.minZ+(e.clientY-box.top)/box.height*(f.maxZ-f.minZ))});};
  map.onkeydown=e=>{const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key],row=cast.current()??items.get(selected)?.row;
    if(dir&&row){e.preventDefault();moveSelected({x:snap(row.x+dir[0]*config.step),z:snap(row.z+dir[1]*config.step)});}};
  const snapshot=()=>{
    const surfaces=roomSurfaces?.save()??initial.surfaces;
    const savedActors=cast.save();
    const savedWanderOverrides=Object.fromEntries(savedActors
      .filter(actor=>wanderOverrides.has(actor.id)).map(actor=>[actor.id,wanderOverrides.get(actor.id)]));
    return {version:12,roomSpec,scenePaused:!playing,camera:cameraPose(),actors:savedActors,
      ...(layoutWalkers?{wanderActors:savedActors.filter(a=>layoutWalkers.has(a.id)).map(a=>a.id),
        wanderOnOpen:wanderRequested}:{}),
      ...(Object.keys(savedWanderOverrides).length?{wanderOverrides:savedWanderOverrides}:{}),
      ...(surfaces?{surfaces}:{}),
      items:[...items.values()].map(it=>it.group?{...it.row,seatTime:seatTime(it)}:{...it.row})};
  };
  function downloadLayout(layout){
    const url=URL.createObjectURL(new Blob([JSON.stringify(layout,null,2)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;
    link.download='咖啡厅布局.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    message('已导出咖啡厅布局。');
  }
  const layoutFile=el('layout-file'), layoutLibrary=el('layout-library');
  const layoutStatus=el('layout-library-status'), layoutForm=el('layout-slot-create');
  const layoutOpener=el('open-layout-library');
  function navigateLayout(name,{confirmEdits=true}={}) {
    if(confirmEdits && layoutRevision!==savedLayoutRevision &&
      !confirm('切换存档会离开当前未保存的摆位。继续吗？'))return;
    const url=new URL(location.href);
    url.searchParams.delete('demo');
    if(name)url.searchParams.set('layout',name);
    else url.searchParams.delete('layout');
    sessionStorage.removeItem(draftKey);
    if(parent!==window && document.referrer && new URL(document.referrer).origin===location.origin)
      parent.postMessage({type:'ba-cafe-layout-selection',name},location.origin);
    transferringLayout=layoutRevision!==savedLayoutRevision;
    if(url.href===location.href)location.reload();
    else location.replace(url.href);
  }
  function addLayoutOption(list,name,label) {
    const entry=document.createElement('li'), button=document.createElement('button');
    const title=document.createElement('span'), status=document.createElement('small');
    const active=!demoCafe && !draftNeedsCopy && !recovering && name===layoutName;
    button.type='button';
    title.textContent=label;
    status.textContent=active?'当前':'打开';
    if(active) {
      button.setAttribute('aria-current','true');
      button.disabled=true;
    }
    button.append(title,status);
    button.onclick=()=>navigateLayout(name);
    entry.append(button);
    list.append(entry);
  }
  async function showLibrary() {
    const list=el('layout-slot-list');
    list.replaceChildren();
    addLayoutOption(list,'','默认咖啡厅');
    el('layout-current-choice').textContent='当前 · '+activeLayoutName.textContent;
    layoutStatus.textContent='正在读取存档…';
    layoutLibrary.querySelector('.cafe-layout-appearance-note').hidden=!cast.hasAppearance();
    if(!layoutLibrary.open)layoutLibrary.showModal();
    try {
      const {layouts}=await getJSON('/api/r12-layouts');
      for(const {name} of layouts)addLayoutOption(list,name,name);
      const downgraded=cast.downgraded?.()??[];
      if(downgraded.length){
        const names=downgraded.map(x=>x.name).join('、');
        layoutStatus.textContent=(layouts.length?'':'还没有命名存档。')+
          names+' 已回到本人动作。另存新档不会覆盖原存档。要恢复借演，请重开实验并读取原档。';
      } else layoutStatus.textContent=layouts.length?'':'还没有命名存档。';
      const overwrite=el('save');
      if(overwrite && downgraded.length && !exportOnly) overwrite.disabled=true;
    } catch(error) {
      layoutStatus.textContent='无法读取命名存档。关闭后可重新打开重试。';
    }
  }
  layoutOpener.disabled=false;
  layoutOpener.onclick=showLibrary;
  el('layout-library-close').onclick=()=>layoutLibrary.close();
  layoutLibrary.addEventListener('close',()=>layoutOpener.focus({preventScroll:true}));
  el('layout-library-import').onclick=()=>layoutFile.click();
  el('layout-library-export').onclick=()=>el('layout-export').click();
  layoutForm.hidden=partialLayout || recovering;
  layoutForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const name=el('layout-slot-name').value.trim();
    const submit=layoutForm.querySelector('button');
    if(!name || submit.disabled || busy)return;
    submit.disabled=true;
    layoutStatus.textContent='正在保存新存档…';
    try {
      const downgraded=cast.downgraded?.()??[];
      if(downgraded.length && layoutName && name===layoutName){
        layoutStatus.textContent='原存档含未生效或已回退的借演，不能用同名另存覆盖；请换一个新名称，或重新开启实验后重载原存档恢复。';
        return;
      }
      if(downgraded.length) layoutStatus.textContent='借演回退状态将以本人动作另存为新存档，原存档保持不变。正在保存新存档…';
      await roomSurfaces?.whenSettled();
      const revision=layoutRevision;
      const response=await fetch('/api/r12-layouts',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name,layout:snapshot()})});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||'新存档保存失败。');
      if(revision===layoutRevision)navigateLayout(result.name??name,{confirmEdits:false});
      else {
        await showLibrary();
        layoutStatus.textContent='新存档已保存。之后的改动仍在当前画面。';
      }
    } catch(error) {
      layoutStatus.textContent=error.message;
    } finally {
      submit.disabled=false;
    }
  });
  el('layout-open').onclick=()=>layoutFile.click();
  el('layout-export').onclick=()=>action(async()=>{
    await roomSurfaces?.whenSettled();
    downloadLayout(snapshot());
  });
  layoutFile.onchange=async()=>{
    const file=layoutFile.files?.[0];
    layoutFile.value='';
    if(!file)return;
    try{
      if(file.size>262144)throw Error('布局 JSON 超出 256 KB。');
      const value=JSON.parse(await file.text());
      if(value?.schema==='ani002-free-stage' && value.version===1){
        if(parent!==window && document.referrer && new URL(document.referrer).origin===location.origin)
          parent.postMessage({type:'ba-open-free-scene',scene:value},location.origin);
        else message('这是自由舞台场景。请从工作台进入自由舞台并打开它。');
        return;
      }
      if(value?.version!==12 || !Array.isArray(value.items))
        throw Error('请选择咖啡厅导出的布局 JSON。');
      const response=await fetch('/api/r12-layout/validate',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
      const result=await response.json();
      if(!response.ok)throw Error(result.error || '无法读取咖啡厅布局。');
      if(layoutRevision!==savedLayoutRevision && !window.confirm('打开布局会替换当前尚未保存的摆位。继续吗？'))return;
      sessionStorage.setItem(draftKey,JSON.stringify({layout:result,tag:layoutTag,exportOnly:true,imported:true}));
      transferringLayout=layoutRevision!==savedLayoutRevision;
      location.reload();
    }catch(error){message(error instanceof SyntaxError?'文件不是有效的布局 JSON。':error.message,true);}
  };
  el('enlarge').onclick=()=>{
    if(large||busy||visitors.size)return;
    const draft=snapshot();draft.roomSpec='display-20x20';delete draft.camera;
    try{
      sessionStorage.setItem(draftKey,JSON.stringify({layout:draft,tag:layoutTag,exportOnly}));
      transferringLayout=layoutRevision!==savedLayoutRevision;
      location.reload();
    }catch{
      transferringLayout=false;
      message('浏览器未能保留当前摆位，无法扩建。',true);
    }
  };
  el('save').onclick=()=>action(async()=>{
    await roomSurfaces?.whenSettled();
    const layout=snapshot();
    const savingRevision=layoutRevision;
    if(exportOnly){downloadLayout(layout);return;}
    const downgraded=cast.downgraded?.()??[];
    if(downgraded.length){

      const text='原档含实验借演，已暂停覆盖保存。';
      const status=el('layout-library-status'); if(status) status.textContent=text;
      throw Error(text);
    }
    if(!serverInfo.localMotionSources && layout.actors.some(a=>a.motionSource!==a.model && a.motionSource?.startsWith('local:')))
      throw Error('当前服务可以预览。保存本机供体的借播布局需要新版咖啡厅服务。');
    const headers={'Content-Type':'application/json'};
    if(layoutTag)headers['If-Match']=layoutTag;
    const res=await fetch(layoutEndpoint,{method:'PUT',headers,body:JSON.stringify(layout)});
    if(res.status===412){
      exportOnly=true;
      const text='另一窗口已保存了更新的布局。当前摆位仍在，可以导出副本，再刷新读取最新存档。';
      offerLayoutCopy(text);
      message(text,true);
      return;
    }
    if(!res.ok)throw Error('布局保存失败。');
    layoutTag=res.headers.get('ETag')??layoutTag;
    savedLayoutRevision=savingRevision;
    if(layoutRevision===savedLayoutRevision){
      window.removeEventListener('beforeunload',confirmUnsavedLayout);
      message('布局已保存。');
    }else message('本次布局已保存，之后的改动尚未保存。');
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){cancelAnimationFrame(raf);raf=0;lowRenderDue=0;}
    else {requestTick();checkAutoSeat();}
    cue(document.hidden?'room-hidden':'room-visible',null,null);
  });
  stage.addEventListener('camera-change',()=>{updateMarker();for(const it of items.values())if(!playing||it.row.seatPaused)it.group?.faceCamera?.();scene.queueRender();});
  if(window.parent!==window){
    const visible=new IntersectionObserver(entries=>{
      stageActive=entries[entries.length-1].isIntersecting;
      if(stageActive)requestTick();else {cancelAnimationFrame(raf);raf=0;}
    });
    visible.observe(document.documentElement);
  }
  const readyNote=imported?'布局预览已就绪。':draft?'已扩为 20 × 20 格。打开「存档」，点击「保存」保留。':'';
  controls();message(note||readyNote,Boolean(note));
  if(draft){
    sessionStorage.removeItem(draftKey);
    if(!imported)markLayoutEdited();
  }
  window.baCafe12={inspect:()=>({roomTransport:1,roomSpec,scenePaused:!playing,time:clock,autoSeat:autoSeat?{actorId:autoSeat.actorId,phase:autoSeat.phase}:null,walk:walk?{actorId:walk.actorId,itemId:walk.itemId,
    goal:{...walk.goal},points:walk.points.map(({x,z})=>({x,z})),elapsed:walk.elapsed}:null,
    actors:cast.inspect(),missingActors:cast.missing(),camera:cameraPose(),surfaces:roomSurfaces?.save()??null,
    surfaceRender:roomSurfaces?.inspect()??null,
    selectedId:selected,placement:candidatePlacement?.inspect()??null,wander:{...candidateWander.inspect(),requested:wanderRequested,overrides:Object.fromEntries(wanderOverrides)},
    items:[...items.values()].map(it=>({...it.row,...(it.group?{seatTime:seatTime(it)}:{}),footprint:it.footprint,seat:it.group?.inspect()??null,
      ...(it.group?.victory?{outfits:it.group.fittingKeys.map((key,i)=>
        cast.fitting?.inspect(key,it.group.fittingTarget(i).root)??null)}:{})}))})};
  // Keep the normal empty-room startup free of MCP connections and camera scans.
  // The optional voice module queries this only when its idle timer expires.
  stage.r12IdleVoiceTime=id=>{
    if(!playing || busy || !stageActive || document.hidden)return null;
    return cast.playback(id)?.idle?clock:null;
  };
  // Only fetch the extended furniture index when a connected client searches it.
  async function refreshAssetCatalog(){
    const [library,latestFurniture,latestRoom]=await Promise.all([
      getJSON('/api/r12-actors'),
      getJSON('/furniture-index.json'),
      getJSON(large?'/room20-config.json':'/room-config.json'),
    ]);
    const byId=new Map([...library.actors,...catalog.actors.filter(actor=>actor.library)].map(actor=>[actor.id,actor]));
    actors.splice(0,actors.length,...byId.values());
    cast.refreshModels(actors);
    fillPresetActors(el('actor').value);

    const byKind=new Map(latestRoom.decor.map(definition=>[definition.id,definition]));
    const placed=new Set([...items.values()].map(item=>item.row.kind));
    for(const [id] of kinds){
      if(id.startsWith('preview-') && !byKind.has(id) && !placed.has(id))kinds.delete(id);
    }
    for(const [id,definition] of byKind)kinds.set(id,definition);
    indexedFurniture=latestFurniture;
    furniturePicker.refresh(latestFurniture);
    controls();
  }
  assetCatalogRefresh=refreshAssetCatalog;
  if(pendingAssetRevision){const revision=pendingAssetRevision;pendingAssetRevision=0;scheduleAssetRefresh(revision);}
  async function searchLibrary({kind,query='',sourceId,limit=20}){
    if(!Number.isInteger(limit) || limit<1 || limit>100)throw Error('搜索数量须为 1 至 100 的整数。');
    const normalize=value=>String(value).normalize('NFKC').toLocaleLowerCase();
    const needle=normalize(query.trim());
    let rows;
    if(kind==='actor'){
      if(needle)await gallery.ready;
      rows=cast.modelChoices().filter(def=>!needle || gallery.matchesModel(def,query))
        .map(def=>({assetId:def.id,name:def.name,sourceName:def.sourceName??null,available:true}));
    }else if(kind==='item'){
      const entries=await readFurnitureIndex();
      const byPrefab=new Map(entries.map(entry=>[entry.prefab.split('/').at(-1).toLowerCase(),entry]));
      const byKind=new Map(entries.filter(entry=>entry.ready).map(entry=>[entry.ready,entry]));
      const placed=new Set();
      rows=[...kinds.values()].map(def=>{
        const entry=byPrefab.get(def.communityFurniture?.toLowerCase())??byKind.get(def.id);
        if(entry)placed.add(entry.id);
        return {assetId:def.id,name:def.name,catalogId:entry?.id??null,originalName:entry?.originalName??null,catalogName:entry?.name??null,
          prefab:entry?.prefab??def.communityFurniture??null,available:true,interactive:Boolean(def.donor),
          originalActorId:def.donor?performances.original(def)?.id??null:null,donor:def.donor??null};
      });
      for(const entry of entries){
        if(placed.has(entry.id))continue;
        rows.push({assetId:'catalog:'+entry.id,name:entry.name||entry.prefab,catalogId:entry.id,originalName:entry.originalName??null,
          prefab:entry.prefab,available:false,interactive:false,...(entry.independentPreview?{preview:entry.independentPreview}:{})});
      }
    }else if(kind==='clip'){
      const current=cast.current();
      sourceId??=current?.motionSource??current?.model;
      if(!sourceId)throw Error('请使用演员库返回的 assetId 指定动作来源 sourceId。');
      rows=(await cast.readSource(sourceId)).map(clip=>({assetId:clip.index,sourceId,clipIndex:clip.index,
        name:clip.name,durationSeconds:clip.duration??null,available:clip.ready!==false}));
    }else throw Error('未知资料库类型。');
    const matches=kind==='actor'?rows:rows.filter(row=>[row.assetId,row.catalogId,row.name,row.originalName,row.catalogName,row.sourceName,row.prefab,row.donor,...(row.preview?.aliases??[])]
      .some(value=>value!=null && normalize(value).includes(needle)));
    // An exact identity or display name stays visible even for a short result limit.
    const exact=row=>[row.assetId,row.name,row.sourceName].some(value=>value!=null && normalize(value)===needle);
    if(needle)matches.sort((a,b)=>Number(exact(b))-Number(exact(a)) || Number(b.available)-Number(a.available));
    return {kind,...(kind==='clip'?{sourceId}:{}),total:matches.length,results:matches.slice(0,limit)};
  }
  function performanceState(id){
    const row=cast.row(id),it=row?.seatId?items.get(row.seatId):null;
    if(!row)throw Error('找不到指定的场上演员。');
    if(it){
      // 多人组的席位在 groupSeats / racingSeats 里，row.occupant 恒为空；
      // 只认 occupant 会让 set_playback 在走到自身分支之前就在这里抛错。
      if(!it.group || !occupiedActors(it.row).includes(id))throw Error('该席位的演员关联尚未恢复。');
      const sample=it.group.inspect(),def=kinds.get(it.row.kind);
      return {actorId:id,itemId:it.row.id,mode:'furniture',itemAssetId:it.row.kind,
        sourceId:performances.original(def)?.id??null,donor:sample.donor,clipIndex:null,clipName:sample.segment?.clip??null,
        timeSeconds:seatTime(it),localTimeSeconds:sample.localTime,durationSeconds:sample.duration,
        playing:!it.row.seatPaused,scenePaused:!playing};
    }
    const p=cast.playback(id);
    return {actorId:id,itemId:null,mode:row.motionSource===row.model?'own':'borrowed',sourceId:row.motionSource,
      clipIndex:row.clipIndex,clipName:p.clip,timeSeconds:p.time,localTimeSeconds:p.localTime,
      durationSeconds:p.duration,playing:row.playing,scenePaused:!playing};
  }
  async function rehearsal(tool,args,assertActive){
    if(tool==='search_library')return searchLibrary(args);
    return action(async()=>{
      assertActive?.();
      if(tool==='add_instance'){
        const {kind,assetId}=args;
        if(!assetId || !['actor','item'].includes(kind))throw Error('请指定要添加的模型或家具。');
        const id=kind==='actor'?await cast.addActor(assetId,assertActive):await addItem(assetId,assertActive);
        const row=kind==='actor'?cast.row(id):items.get(id).row;
        return {kind,assetId,id,[kind+'Id']:id,position:{x:row.x,y:row.y??0,z:row.z}};
      }
      if(tool==='assign_group_seats'){
        const it=items.get(args.itemId);
        if(!it)throw Error('找不到指定的互动家具实例。');
        if(!kinds.get(it.row.kind)?.pairedRoles)throw Error('这件家具没有多人互动席位。');
        const selection=Object.fromEntries(Object.entries(args.seats??{})
          .filter(([,value])=>typeof value==='string'&&value));
        await assignGroupSeats(it,selection);
        const after=items.get(args.itemId);
        return {itemId:args.itemId,seats:explicitSeats(after?.row??{})??{},
          actors:occupiedActors(after?.row??{})};
      }
      const {actorId,itemId,sourceId,clipIndex,timeSeconds}=args,row=cast.row(actorId);
      if(!row)throw Error('找不到指定的场上演员。');
      const previous=await manualActor(actorId);
      try{
        assertActive?.();
        if(tool==='set_playback'){
          if(!Number.isFinite(timeSeconds) || timeSeconds<0)throw Error('播放时间必须为非负有限秒数。');
          const on=args.playing??false;
          if(row.seatId){
            const it=items.get(row.seatId);
            // 多人组的席位存在 groupSeats / racingSeats 里，不是 row.occupant；
            // 只认 occupant 会把多人组的 set_playback 直接判成"关联未恢复"。
            if(!it?.group || !occupiedActors(it.row).includes(actorId))throw Error('该席位的演员关联尚未恢复。');
            setSeatPlaying(it,on,timeSeconds);
          }else cast.seekActor(actorId,timeSeconds,on);
        }else if(tool==='play_performance' && itemId){
          if(sourceId!=null || clipIndex!=null)throw Error('家具演出与自由片段不能同时指定。');
          const it=items.get(itemId);
          if(!it || !kinds.get(it.row.kind)?.donor)throw Error('指定家具不存在或没有互动。');
          if(row.seatId===itemId && it.group && it.row.occupant===actorId)setSeatPlaying(it,true);
          else{
            if(row.seatId)throw Error('这位演员正在另一件家具出演。');
            await occupy(it,actorId,assertActive);
            markLayoutEdited();
            setSeatPlaying(items.get(itemId),true,0);
            cue('seat-enter',actorId,itemId);
          }
          message(cast.actorName(actorId)+'正在演「'+kinds.get(it.row.kind).name+'」。');
        }else if(tool==='play_performance'){
          const source=sourceId??row.model;
          if(!Number.isInteger(clipIndex) || clipIndex<0)throw Error('请用动作库的原始 clipIndex 指定片段。');
          if(row.seatId){
            const seat=items.get(row.seatId);
            if(!seat?.group || seat.row.occupant!==actorId)throw Error('该席位的演员关联尚未恢复。');
            await leaveSeat(seat,()=>cast.playClip(actorId,source,clipIndex,row.seatId,assertActive));
            manualActors.add(actorId);cast.select(actorId);
          }else await cast.playClip(actorId,source,clipIndex,null,assertActive);
        }else throw Error('未知排演命令。');
        return performanceState(actorId);
      }catch(error){rollbackActor(actorId,previous);throw error;}
    },args,true);
  }
  const connectButton=el('scene-connect');
  connectButton.disabled=false;
  connectButton.onclick=async()=>{
    connectButton.disabled=true;
    try{
      const {installSceneControl}=await import('./room-scene-control.js');
      const control=installSceneControl({stage,scene,frameRoom:frame,readCamera:cameraPose,applyTransform,rehearsal,
        restoreCamera,cast,items,kinds,pick,seatTime,seatRoles,roomSpec:()=>roomSpec,
        getCameraBounds:()=>camera.cameraBounds(config,limited()),
        selection:()=>cast.current()?{kind:'actor',id:cast.current().id}:selected?{kind:'item',id:selected}:null,
        clock:()=>({time:clock,scenePaused:!playing}),ready:()=>!busy&&!motionBusy});
      await control.enable();
    }catch(error){el('scene-status').textContent=error.message;}
    finally{connectButton.disabled=false;}
  };
  // The launch may already have granted this consent (--auto-connect). The page
  // still asks the local server, so an ordinary launch keeps the manual button.
  if(await launchAllowsSceneAutoConnect())void connectButton.onclick();
  evaluateEmptyRoomBanner({layoutMissing:recovering||draftNeedsCopy});
  stage.jumpCameraToGoal?.();
  stage.inert=false;
  el('room-view103').setAttribute('aria-busy','false');
  el('opening103').hidden=true;
  requestTick();
}
const retryRoom=el('retry-room');
retryRoom.onclick=()=>{
  retryRoom.disabled=true;
  location.reload();
};
async function launchAllowsSceneAutoConnect(){
  try{
    const response=await fetch('/api/scene-control/auto',{cache:'no-store'});
    if(!response.ok)return false;
    return (await response.json())?.auto===true;
  }catch{return false;}
}
main().catch(error=>{
  startupFailed=true;
  message(error.message,true);
  el('opening103').textContent='房间未能打开，请在下方重试。';
  retryRoom.hidden=false;
});
