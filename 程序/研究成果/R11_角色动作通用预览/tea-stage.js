// R11 茶会沿用 R09 的三席锚点、角色时钟与杯碟轨。
import {createSeatSurface} from "./seat-surface.js";
import {setupClothControl} from "./seat-cloth.js";
import {followSeatVisibility,libraryActors,loadLibraryActor,bindLibrarySeat,seatFaceFrame} from "./seat-library.js";
const el = id => document.getElementById(id);
const stage = el("stage");
const templates = new Map();
let stageScene, world, catalog, table, furniture, tableAction;
let time = 0, playing = false, previous = 0, loops = 0, timer = 0;
const seats = [];
let focusedSeat = null, support, clothControl;
let steam, steamCount = 0, teaWare;

function ready(viewer) {
  if (viewer.loaded) return Promise.resolve();
  return new Promise((resolve, reject) => {
    viewer.addEventListener("load", resolve, {once:true});
    viewer.addEventListener("error", () => reject(Error("无法加载 " + viewer.src)), {once:true});
  });
}
function sceneOf(viewer) {
  const key = Object.getOwnPropertySymbols(viewer).find(k => k.description === "scene");
  const scene = viewer[key];
  if (!scene?.model || !scene?.mixer) throw Error("本地查看器缺少场景或动画接口");
  return scene;
}
async function template(url) {
  if (templates.has(url)) return templates.get(url);
  const viewer = document.createElement("model-viewer");
  viewer.className = "loader"; viewer.setAttribute("aria-hidden","true"); viewer.loading = "eager";
  const pending = ready(viewer).then(() => sceneOf(viewer)).catch(error => {
    templates.delete(url); viewer.remove(); throw error;
  });
  templates.set(url,pending);
  viewer.src = url;
  document.body.appendChild(viewer);
  return pending;
}
async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error("无法读取 " + url);
  return response.json();
}
async function prepareSteam() {
  const [curves,response]=await Promise.all([read("/tea/steam-curves.json"),fetch("/tea/steam-tile.png")]);
  if(!response.ok)throw Error("茶烟图格缺失");
  const bitmap=await createImageBitmap(await response.blob());
  const reference=seats[0].donor.mouth.mesh.material, image=new reference.map.constructor(bitmap);
  image.flipY=false;image.colorSpace=reference.map.colorSpace;image.needsUpdate=true;
  let templateMesh;
  seats[0].donor.halo.traverse(node=>{if(node.isMesh)templateMesh=node;});
  const geometry=new templateMesh.geometry.constructor(),Attribute=templateMesh.geometry.attributes.position.constructor;
  geometry.setAttribute("position",new Attribute(new Float32Array([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0]),3));
  geometry.setAttribute("uv",new Attribute(new Float32Array([0,1,1,1,1,0,0,0]),2));
  geometry.setIndex([0,1,2,0,2,3]);
  const emitters=curves.emitters.map(def=>{
    const mesh=templateMesh.clone(false);
    mesh.geometry=geometry;mesh.material=reference.clone();mesh.material.map=image;mesh.material.transparent=true;
    mesh.material.alphaTest=0;mesh.material.depthWrite=false;mesh.material.needsUpdate=true;
    mesh.name=def.name;mesh.visible=false;world.add(mesh);
    return {mesh,def};
  });
  const rotation=world.quaternion.clone(), cameraQ=world.quaternion.clone();
  return t=>{
    stageScene.camera.getWorldQuaternion(cameraQ);
    world.getWorldQuaternion(rotation).invert().multiply(cameraQ);
    let count=0;
    for(const {mesh,def} of emitters){
      const age=t-def.start;mesh.visible=focusedSeat===null && age>=0 && age<def.life;
      if(!mesh.visible)continue;
      const index=age*curves.hz,k=Math.floor(index),f=index-k,a=def.frames[k],b=def.frames[Math.min(k+1,def.frames.length-1)];
      const value=i=>a[i]+(b[i]-a[i])*f;
      mesh.position.set(value(0),value(1),value(2));mesh.quaternion.copy(rotation);mesh.scale.setScalar(value(3));
      mesh.material.color.setRGB(value(4),value(5),value(6));mesh.material.opacity=value(7);count++;
    }
    return count;
  };
}
// 网格和贴图图像可共用。每席需要自己的骨架、动画时钟和嘴部采样变换。
function cloneBody(original) {
  const copy = original.clone(true);
  const source = [], target = [];
  original.traverse(node => source.push(node));
  copy.traverse(node => target.push(node));
  const twins = new Map(source.map((node,i) => [node,target[i]]));
  for (const node of source) {
    if (!node.isSkinnedMesh) continue;
    const other = twins.get(node);
    const skeleton = node.skeleton.clone();
    skeleton.bones = node.skeleton.bones.map(bone => {
      if (!twins.has(bone)) throw Error("骨架引用在角色模型之外");
      return twins.get(bone);
    });
    other.bind(skeleton,node.bindMatrix);
    other.bindMatrixInverse.copy(node.bindMatrixInverse);
  }
  return copy;
}
const keyOf = name => name.toLowerCase().replace(/[^a-z0-9]/g,"");
function capture(root) {
  const rig = new Map();
  const base = root.getObjectByName("bone_root");
  if (!base) throw Error("缺少角色骨架根");
  base.traverse(node => {
    const key = keyOf(node.name);
    if (rig.has(key)) throw Error("重复骨骼 " + node.name);
    rig.set(key,{node,parent:keyOf(node.parent.name),p:node.position.clone(),q:node.quaternion.clone(),s:node.scale.clone()});
  });
  return rig;
}
function match(source, target) {
  const pairs = [];
  for (const [key,to] of target) {
    const from = source.get(key);
    if (from && (key === "boneroot" || from.parent === to.parent)) {
      pairs.push({from,to,rotation:to.q.clone().multiply(from.q.clone().invert())});
    }
  }
  if (pairs.length < 10) throw Error("缺少共同骨架");
  return pairs;
}
function ownMouth(root) {
  let mouth = null;
  root.traverse(mesh => {
    if (!mesh.isMesh || mesh.material.name !== "NeutralMouth") return;
    if (mouth) throw Error("角色有多个独立嘴部网格");
    mesh.material = mesh.material.clone();
    const tex = mesh.material.map = mesh.material.map.clone();
    tex.needsUpdate = true; tex.updateMatrix();
    const uv = mesh.geometry.attributes.uv, idx = mesh.geometry.index, v = tex.offset.clone();
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let j=0; j<(idx?.count ?? uv.count); ++j) {
      v.fromBufferAttribute(uv,idx ? idx.getX(j) : j).applyMatrix3(tex.matrix);
      left=Math.min(left,v.x); right=Math.max(right,v.x); top=Math.min(top,v.y); bottom=Math.max(bottom,v.y);
    }
    mouth={mesh,tex,offset:tex.offset.clone(),col:Math.floor(4*(left+right)),row:Math.floor(4*(top+bottom)),code:null};
  });
  return mouth;
}
async function instance(id) {
  const def = catalog.actors.find(a => a.id === id);
  if (!def) throw Error("未知演员 " + id);
  const [body, halo, local] = await Promise.all([template(def.body), template(def.halo),
    def.placementUrl ? read(def.placementUrl) : null]);
  const root = cloneBody(body.model);
  const rig = capture(root), mouth = ownMouth(root), head = rig.get("bip001head").node;
  const haloRoot = halo.model.clone(true);
  // 三位原演员的 GLB 已内嵌头部局部矩阵，白子的 R08 研究件单独存放该矩阵。
  const placement = local?.head_relative_matrix;
  if (placement) haloRoot.applyMatrix4(root.matrix.clone().set(...placement.flat()));
  head.add(haloRoot);
  return {id,root,rig,mouth,halo:haloRoot,clips:body.animationsByName};
}
function studentTime(seat,t) {
  const timing = seat.def.timing;
  return timing.clipIn + Math.max(0, Math.min(timing.duration - 1e-7, t - timing.start)) * timing.timeScale;
}
function showMouth(m,code) {
  if (!m || m.code===code) return;
  m.tex.offset.copy(m.offset);
  if (code !== null) {
    const col=code%100, row=7-Math.floor(code/100);
    if (col<0 || col>7 || row<0 || row>7) throw Error("无效嘴型码 " + code);
    m.tex.offset.x+=(col-m.col)/8; m.tex.offset.y+=(row-m.row)/8;
  }
  m.tex.updateMatrix(); m.code=code;
}
function sampleSeat(seat,t) {
  const at = studentTime(seat,t);
  seat.mixer.setTime(at);
  for(const {from,to,rotation} of seat.pairs) {
    to.node.quaternion.copy(rotation).multiply(from.node.quaternion).normalize();
    to.node.position.copy(from.node.position).sub(from.p).add(to.p);
    to.node.scale.copy(from.node.scale).divide(from.s).multiply(to.s);
  }
  const event=seat.def.mouth.findLast(row => row.time <= at + 1e-7);
  if (seat.binding) seat.binding.apply(at,event?.code ?? null,clothControl.checked);
  else showMouth(seat.actor.mouth,event?.code ?? null);
}
function sample(t) {
  time = Math.max(0, Math.min(catalog.duration - 1e-7, t));
  tableAction.setTime(time);
  for (const seat of seats) sampleSeat(seat,time);
  teaWare.mixer.setTime(studentTime(seats[2],time));
  world.updateMatrixWorld(true);
  if(focusedSeat!==null) focus(focusedSeat,false);
  if(steam)steamCount=steam(time);
  stageScene.queueRender();
  el("time").value=time; el("clock").textContent=time.toFixed(2)+" / "+catalog.duration.toFixed(2)+" s";
}
function status() { el("status").textContent = seats.map(s => s.name+"席 · "+catalog.actors.find(a=>a.id===s.actor.id).name).join("　　 "); }
async function choose(index,id) {
  const seat=seats[index];
  if (!seat) throw Error("未知席位");
  const token=++seat.revision;
  try {
    const def=catalog.actors.find(a=>a.id===id);
    if (!def) throw Error("未知演员 "+id);
    if (seat.actor.id===id) {el("seat"+index).value=id;return;}
    if (!def.library && !seat.cache.has(id)) {
      const pending = instance(id).catch(e => {seat.cache.delete(id); throw e;});
      seat.cache.set(id,pending);
    }
    const actor=def.library ? await loadLibraryActor(def,seat.group) : await seat.cache.get(id);
    if (token !== seat.revision) {if(actor.library) actor.release();return;}
    const pairs = actor===seat.donor || actor.library ? [] : match(seat.donor.rig,actor.rig);
    const binding=actor.library ? bindLibrarySeat(actor,seat.donor,seat.group,seat.donor.clips.get(seat.def.clip),support) : null;
    if (seat.binding) seat.binding.dispose();
    else if (seat.actor !== seat.donor) seat.actor.root.removeFromParent();
    seat.binding=binding;
    seat.donor.root.visible=(actor===seat.donor);
    if (actor!==seat.donor && !actor.library) seat.group.add(actor.root);
    actor.root.visible=true;seat.actor=actor;seat.pairs=pairs;
    sampleSeat(seat,time);
    world.updateMatrixWorld(true);stageScene.queueRender();
    if(focusedSeat===index) focus(index);
    el("seat"+index).value=id;
    status();
  } catch (error) {
    if (token!==seat.revision) return;
    el("seat"+index).value=seat.actor.id;
    throw error;
  }
}
async function addSeat(def, i) {
  const donor=await instance(def.donor), clip=donor.clips.get(def.clip);
  if (!clip || Math.abs(clip.duration-def.timing.duration)>0.065) throw Error("茶会动作时长或名称不符 "+def.donor);
  const group=world.clone(false);
  group.name="TeaSeat"+i;
  group.position.fromArray(def.anchor.position);group.quaternion.fromArray(def.anchor.quaternion);
  group.scale.fromArray(def.anchor.scale);group.scale.x*=-1;
  world.add(group);group.add(donor.root);
  const mixer=new stageScene.mixer.constructor(donor.root);
  mixer.clipAction(clip,donor.root).play();
  return {def,group,donor,actor:donor,mixer,pairs:[],name:catalog.actors.find(a=>a.id===def.donor).name,
          revision:0,cache:new Map([[def.donor,Promise.resolve(donor)]])};
}
function play() {
  if (playing) return;
  playing=true;previous=performance.now();el("play").textContent="暂停";
  function tick(now) {
    if (!playing) return;
    const next=time+Math.max(0,now-previous)/1000;previous=Math.max(previous,now);
    loops+=Math.floor(next/catalog.duration);sample(next%catalog.duration);
    timer=requestAnimationFrame(tick);
  }
  timer=requestAnimationFrame(tick);
}
function pause() {playing=false;cancelAnimationFrame(timer);el("play").textContent="播放";}
followSeatVisibility(() => playing, pause, play);
function frame(angle=175) {
  focusedSeat=null;
  table.model.visible=true;
  teaWare.model.visible=true;
  for(const seat of seats)seat.group.visible=true;
  if(steam)steamCount=steam(time);
  stage.cameraTarget="0m 0.53m 0m";stage.cameraOrbit=angle+"deg 62deg 3.5m";stage.jumpCameraToGoal();
}
function focus(i, reset=true) {
  focusedSeat=i;
  if(reset){
    table.model.visible=false;
    teaWare.model.visible=false;
    seats.forEach((seat,index)=>{seat.group.visible=index===i;});
    if(steam)steamCount=steam(time);
  }
  const seat=seats[i];
  seatFaceFrame(stageScene,stage,seat.actor,seat.binding ? seat.binding.face.mesh : seat.actor.mouth.mesh,reset,.8);
}
function pos(node) {return world.worldToLocal(node.getWorldPosition(world.position.clone())).toArray();}
function cupFrame(angle=118) {
  frame();
  const cup=teaWare.model.getObjectByName("bone_cup");
  const center=stageScene.target.worldToLocal(cup.getWorldPosition(world.position.clone()));
  stage.cameraTarget=center.toArray().map(x=>x+"m").join(" ");
  stage.cameraOrbit=angle+"deg 53deg 0.87m";stage.jumpCameraToGoal();
}
function inspect() {
  const props=Object.fromEntries(["bone_cup","bone_cupp"].map(k=>[k,pos(teaWare.model.getObjectByName(k))]));
  return {time,playing,loops,duration:catalog.duration,steam:steamCount,props,table:pos(table.model),seats:seats.map(s => ({
    donor:s.donor.id,actor:s.actor.id,seatBinding:s.binding?.inspect() ?? null,mapped:s.binding?.body.pairs.length ?? s.pairs.length,
    mouth:s.binding?.face.inspect().code ?? s.actor.mouth?.code ?? null,
    mouthUV:s.actor.mouth?.tex.offset.toArray(),halo:s.actor.halo ? pos(s.actor.halo) : null,
    bones:Object.fromEntries(["bip001pelvis","bip001head","bip001lhand","bip001rhand"].map(k=>[k,pos(s.actor.rig.get(k).node)]))
  }))};
}
function fail(e) {console.error(e);el("status").textContent=e.message;}
async function main() {
  await customElements.whenDefined("model-viewer");await ready(stage);
  stageScene=sceneOf(stage);world=stageScene.model;
  [catalog,furniture,table,teaWare]=await Promise.all([read("/tea/cast.json"),read("/tea/scene.json"),
    template("/tea/table.glb"),template("/tea/props.glb")]);
  catalog.actors.push(...await libraryActors());
  const allSeats=await Promise.all(catalog.seats.map(addSeat));
  seats.push(...allSeats);
  seats[2].group.add(teaWare.model);
  const propClip=teaWare.animationsByName.get(seats[2].def.clip);
  if (!propClip)throw Error("茶具的动作缺失");
  teaWare.mixer.clipAction(propClip,teaWare.model).play();
  world.add(table.model);
  support=createSeatSurface(table.model,world);
  clothControl=setupClothControl(el("frame"),()=>sample(time));
  const clip=table.animationsByName.get(furniture.clip.name);
  if (!clip) throw Error("家具动作缺失 "+furniture.clip.name);
  tableAction=table.mixer;tableAction.clipAction(clip,table.model).play();
  steam=await prepareSteam();
  for (const [i,s] of seats.entries()) {
    const select=el("seat"+i);
    for (const actor of catalog.actors) select.add(new Option(actor.library ? actor.name+" · 角色库" : actor.name,actor.id));
    select.value=s.actor.id;select.onchange=()=>choose(i,select.value).catch(fail);
  }
  el("play").onclick=()=>playing?pause():play();
  el("time").max=catalog.duration;el("time").oninput=e=>{pause();sample(Number(e.target.value));};
  el("zero").onclick=()=>{pause();sample(0);};
  el("native").onclick=()=>Promise.all(seats.map((s,i)=>choose(i,s.donor.id))).catch(fail);
  el("frame").onclick=()=>frame();
  el("cup").onclick=()=>cupFrame();
  for(const button of document.querySelectorAll("[data-close]")) button.onclick=()=>focus(Number(button.dataset.close));
  for(const control of document.querySelectorAll("main button, main select, main input")) control.disabled=false;
  sample(0);frame();status();
  stage.addEventListener("camera-change",()=>{if(!playing){steamCount=steam(time);stageScene.queueRender();}});
  addEventListener("pagehide",()=>seats.forEach(s=>s.binding?.dispose()),{once:true});
  window.baTea={choose,seek:sample,play,pause,inspect,frame,focus,cupFrame};
}
main().catch(fail);
