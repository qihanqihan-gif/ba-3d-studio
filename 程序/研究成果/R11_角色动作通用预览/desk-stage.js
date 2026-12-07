// R11 课桌和长椅舞台，沿用 R08 的家具、粒子和原班演员。
import {captureRig, furnitureDriver, getMouth} from "./seat-model.js";
import {hasMirroredBasis, mirroredQuaternion} from "./seat-actor.js";
import {particlePlayer} from "/effects.js";
import {createSeatSurface} from "./seat-surface.js";
import {setupClothControl} from "./seat-cloth.js";
import {followSeatVisibility, libraryActors, loadLibraryActor, bindLibrarySeat, seatFaceFrame, loadSeatHandSupport} from "./seat-library.js";
import {seatTrack, clipPlayer, mouthEvents} from "./seat-timeline.js";
import {createFurnitureStates} from "./seat-furniture.js";
import {preparedActorId} from "./interactions.js";
let seatBinding=null, clothControl, groundControl, handControl;
const byId = id => document.getElementById(id);
const stage = byId("stage"), actors = new Map(), sets = new Map(), pendingActors = new Map(), pendingSets = new Map();
let scene, world, slot, catalog, active, actor, donor, pairs = [], clock = 0, duration = 0;
let playing = false, handle = 0, previous = 0, wraps = 0, serial = 0, closeView = false;

let currentMouth = null, currentFx = [], fullCenter, fullDistance;
let actorTrack = null, actorSample = null;
function ready(viewer) {
  if (viewer.loaded) return Promise.resolve();
  return new Promise((resolve, reject) => {
    viewer.addEventListener("load", resolve, {once: true});
    viewer.addEventListener("error", () => reject(Error("读取失败 " + viewer.src)), {once: true});
  });
}
function viewerScene(viewer) {
  const key = Object.getOwnPropertySymbols(viewer).find(k => k.description === "scene");
  const value = viewer[key];
  if (!value?.model || !value.mixer) throw Error("本地查看器接口不匹配");
  return value;
}
async function loadModel(src) {
  const viewer = document.createElement("model-viewer");
  viewer.className = "loader";
  viewer.loading = "eager";
  viewer.setAttribute("aria-hidden", "true");
  const loaded = ready(viewer);
  viewer.src = src;
  document.body.appendChild(viewer);
  try {
    await loaded;
    return viewerScene(viewer);
  } catch(error) {
    viewer.remove();
    throw error;
  }
}
async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error("读取失败 " + url);
  return response.json();
}

function mapRig(src, dst, mirror) {
  const mapped = [];
  for (const [key, to] of dst) {
    const from = src.get(key);
    if (!from || (key !== "boneroot" && from.parent !== to.parent)) continue;
    const basis=mirroredQuaternion(from.rotation.clone(),from.rotation,mirror);
    mapped.push({from, to, mirror, rotation: to.rotation.clone().multiply(basis.invert())});
  }
  if (mapped.length < 10) throw Error("目标的原生骨轴或层级需要单独适配");
  return mapped;
}
async function lazy(id, cache, pending, create) {
  if (cache.has(id)) return cache.get(id);
  if (!pending.has(id)) pending.set(id, create().then(value => {cache.set(id,value); return value;}).finally(() => pending.delete(id)));
  return pending.get(id);
}
function restore(person) {
  person.child.mixer.stopAllAction();
  for (const bone of person.rig.values()) {
    bone.node.position.copy(bone.position); bone.node.quaternion.copy(bone.rotation); bone.node.scale.copy(bone.scale);
  }
}
function getActor(id) {
  return lazy(id, actors, pendingActors, async () => {
    const cfg=catalog.actors.find(a=>a.id===id) || catalog.drivers?.find(a=>a.id===id);
    if (!cfg) throw Error("未登记的演员 "+id);
    const [child,halo,placement] = await Promise.all([loadModel(cfg.model), cfg.halo?loadModel(cfg.halo):null,
      cfg.haloPlacement?getJSON(cfg.haloPlacement):null]);
    const root=child.model, rig=captureRig(root,cfg);
    child.mixer.stopAllAction();
    if(halo) {
      if(placement) halo.model.applyMatrix4(root.matrix.clone().set(...placement.head_relative_matrix.flat()));
      rig.get("bip001head").node.add(halo.model);
    }
    const mouth=cfg.motionOnly || cfg.propsOnly ? null : getMouth(root);
    root.visible=false; slot.add(root);
    return {id,root,rig,child,mouth,propsOnly:cfg.propsOnly,restScaleX:root.scale.x};
  });
}
async function getSet(id) {
  return lazy(id,sets,pendingSets,async()=>{
    const cfg=catalog.scenes.find(s=>s.id===id);
    if (!cfg) throw Error("未登记的互动 "+id);
    const [child,side,act,events,timeline,contact,handSupport] = await Promise.all([loadModel(cfg.furniture), cfg.sidecar?getJSON(cfg.sidecar.url):null,
      cfg.activation?getJSON(cfg.activation.url):null,cfg.events?getJSON(cfg.events):null,cfg.timeline?getJSON(cfg.timeline):null,
      cfg.exitContact?getJSON(cfg.exitContact):null,loadSeatHandSupport(catalog,cfg,getJSON)]);
    const root=child.model; root.visible=false;world.add(root);
    root.traverse(node=>{if(node.isMesh)node.userData.cafeFurnitureGeometry=true;});
    let animate=()=>{};
    if (side && !timeline) animate=furnitureDriver(root,side,cfg.sidecar);
    if (cfg.furnitureClip) {
      const clip=child.animationsByName.get(cfg.furnitureClip);
      if (!clip) throw Error("家具动作缺失 "+cfg.furnitureClip);
      child.mixer.clipAction(clip,root).reset().play();
      animate=t=>child.mixer.setTime(t);
    }
    let toggle=null;
    if(act){
      const group=act.tracks.find(r=>r.name===cfg.activation.group);
      const track=group.children.find(r=>r.directorBinding?.path?.endsWith(cfg.activation.pathSuffix));
      const node=root.getObjectByName(track.directorBinding.path.split("/").pop());
      if(!node) throw Error("缺少活动道具");
      toggle=t=>{node.visible=track.clips.some(c=>c.start<=t&&t<c.start+c.duration);};
    }
    let showEffects=null, states=null;
    if(cfg.particles && !timeline){
      const [sprites,emitters]=await Promise.all([loadModel(cfg.particles.sprites),getJSON(cfg.particles.emitters)]);
      showEffects=particlePlayer(scene,root,sprites.model,emitters,events.timeline.fx,cfg.particles.anchor);
    }
    let steps=null, mouths=null;
    if (timeline) {
      steps = seatTrack(timeline.actor,timeline.duration,Boolean(timeline.communityInteraction || timeline.allowSparseTracks));
      mouths = mouthEvents(steps,timeline.mouths);
      states = await createFurnitureStates({scene,child,cfg,timeline,side,getJSON,loadModel});
      animate = states.animate;
      showEffects = states.effects;
    }
    return {cfg,root,animate,toggle,events,timeline,steps,mouths,states,support:cfg.deformingSeat ? null : createSeatSurface(root,world),showEffects,visibleParticles:0,
      playback:{embedded:cfg.embeddedPerformance,track:steps,contact,floorY:cfg.floorY,handSupport,furniture:root}};
  });
}
function setMouth(t) {
  const entry=active.mouths ? active.mouths.findLast(e=>e.time<=t+1e-7)
    : active.events?.mouth_events?.findLast(e=>e.frame<=Math.floor(t*active.events.animation_clip.sample_rate+1e-7));
  const code=entry?.code ?? null, m=actor.mouth;
  if (seatBinding) {
    currentMouth=code;
    seatBinding.apply(t,code,clothControl.checked,actorSample?.clip,t,groundControl.checked,handControl.checked);
    return;
  }
  if(currentMouth===code) return;
  m.tex.offset.copy(m.offset);
  if(code!==null){
    const col=code%100, row=7-Math.floor(code/100);
    if(col<0||col>7||row<0||row>7) throw Error("口型码超出 8×8 图集 "+code);
    m.tex.offset.x+=(col-m.col)/8; m.tex.offset.y+=(row-m.row)/8;
  }
  m.tex.updateMatrix();currentMouth=code;
}
function sample(t){
  const idle=active.states?.mode==="idle";
  if(!idle && actorTrack) actorSample=actorTrack.sample(t);
  else if(!idle) donor.child.mixer.setTime(t);
  for(const {from,to,rotation,mirror} of (idle ? [] : pairs)){
    mirroredQuaternion(to.node.quaternion,from.node.quaternion,mirror).premultiply(rotation).normalize();
    to.node.position.copy(from.node.position).sub(from.position).add(to.position);
    if(mirror) to.node.position.x=to.position.x-(from.node.position.x-from.position.x);
    for (const axis of ["x","y","z"]) {
      to.node.scale[axis]=Math.abs(from.scale[axis])>1e-8 ? to.scale[axis]*from.node.scale[axis]/from.scale[axis] : to.scale[axis];
    }
  }
  active.animate(t); active.toggle?.(t);
  if(!idle) {
    setMouth(t);
  }
  currentFx=(active.states?.windows ?? active.events?.timeline.fx ?? []).filter(e=>t>=e.start&&t<e.start+e.duration);
  world.updateMatrixWorld(true);
  active.visibleParticles=active.showEffects?.(t)??0;
  if (closeView) faceFrame(false);
  scene.queueRender();
  byId("time").value=t;
  byId("readout").textContent=t.toFixed(2)+" / "+duration.toFixed(2)+" s";
  byId("state").textContent=(idle?"家具待机":active.cfg.embeddedPerformance && seatBinding?"片段嘴型":currentMouth===null?"默认嘴型":"嘴型 "+currentMouth)
    +(currentFx.length?"　效果段 "+currentFx.map(e=>e.display_name.split("_").pop()).join("、"):"");
}
function updateModeControls(){
  const button=byId("furniture-mode"),idle=active.states?.mode==="idle";
  button.hidden=!active.cfg.idleTimeline;
  button.style.display=button.hidden?"none":"";
  button.textContent=idle?"开始互动":"退出互动";
  byId("close").disabled=idle;
  slot.visible=!idle;
}
function setMode(mode){
  if(!active.states || (mode==="idle" && !active.cfg.idleTimeline)) throw Error("家具没有这个状态 " + mode);
  if(active.states.mode===mode) return;
  active.states.setMode(mode);
  duration=active.states.duration;
  byId("time").max=duration;
  wraps=0;currentMouth=null;actorSample=null;
  if(closeView) frame();
  updateModeControls();seek(0);previous=performance.now();
}
function seek(t){
  if(!Number.isFinite(t)||!active) return;
  clock=Math.max(0,Math.min(t,duration-0.00001));sample(clock);
}
function frame(){
  closeView=false;
  stage.cameraTarget=fullCenter.map(v=>v+"m").join(" ");
  stage.cameraOrbit=(active.cfg.angle??-35)+"deg 73deg "+fullDistance+"m";
  stage.jumpCameraToGoal();
}
function faceFrame(reset=true){
  closeView=true;
  seatFaceFrame(scene,stage,actor,seatBinding ? seatBinding.face.mesh : actor.mouth.mesh,reset,.59);
}
function findFrame(){
  const low=world.position.clone().setScalar(Infinity), high=low.clone().setScalar(-Infinity);
  const roots=[active.root,actor.root];
  if(donor.propsOnly) roots.push(donor.root);
  for(const root of roots){
    root.traverseVisible(node=>{
      if(!node.isMesh||!node.geometry.attributes.position) return;
      const pos=node.position.clone();
      for(let j=0;j<node.geometry.attributes.position.count;++j){
        node.getVertexPosition(j,pos);scene.target.worldToLocal(node.localToWorld(pos));
        low.min(pos);high.max(pos);
      }
    });
  }
  fullCenter=active.cfg.cameraTarget ?? high.clone().add(low).multiplyScalar(.5).toArray();
  const size=high.sub(low);fullDistance=active.cfg.cameraDistance ?? Math.max(size.y*3.15,size.x*2.7,size.z*2.7);
  frame();
}
async function select(setId,actorId){
  const token=++serial;
  const cfg=catalog.scenes.find(s=>s.id===setId);
  if(!cfg) throw Error("未知互动");
  if (cfg.embeddedPerformance) {
    const equivalent=catalog.actors.find(a=>a.library && a.sourceName && preparedActorId(a.sourceName)===actorId);
    if (equivalent) actorId=equivalent.id;
  }
  byId("status").textContent="正在载入所选互动与演员…";
  const [nextSet,nextDonor]=await Promise.all([getSet(setId),getActor(cfg.donor)]);
  if(token!==serial)return;
  const def=catalog.actors.find(a=>a.id===actorId);
  if (!def) throw Error("未登记的演员 "+actorId);
  const nextActor=def.library ? await loadLibraryActor(def,slot) : await getActor(actorId);
  if(token!==serial){if(nextActor.library) nextActor.release();return;}
  const changed=active!==nextSet, wasClose=closeView, keep=changed?0:clock;
  const nativeTransfer=nextActor!==nextDonor && !nextActor.library;
  const mirror=nativeTransfer && hasMirroredBasis(nextDonor,nextActor);
  const nextPairs=nativeTransfer ? mapRig(nextDonor.rig,nextActor.rig,mirror) : [];
  const nextTrack=nextSet.steps ? clipPlayer(nextDonor.child,nextSet.steps) : null;
  const clip=nextTrack ? nextTrack.clips.values().next().value : nextDonor.child.animationsByName.get(cfg.clip);
  if(!clip || (!nextTrack && Math.abs(clip.duration-cfg.duration)>.06)) throw Error("角色动作缺失或片长不符 "+cfg.clip);
  if (nextTrack) restore(nextDonor);
  const previousScale=slot.scale.x;
  slot.scale.x=cfg.actorScaleX ?? -1;
  let nextBinding=null;
  try {
    if (nextActor.library) nextBinding=bindLibrarySeat(nextActor,nextDonor,slot,clip,nextSet.support,nextTrack?.clips,cfg.defaultActor,nextSet.playback);
  } catch(error) {
    slot.scale.x=previousScale;
    if(active) sample(clock);
    throw error;
  }
  seatBinding?.dispose();
  seatBinding=nextBinding;
  for(const a of actors.values()){
    restore(a);
    a.root.scale.x=a.restScaleX*(a===nextActor && mirror ? -1 : 1);
    if(a.mouth) {a.mouth.tex.offset.copy(a.mouth.offset);a.mouth.tex.updateMatrix();}
    a.root.visible=a===nextActor || (a===nextDonor && a.propsOnly===true);
  }
  for(const s of sets.values())s.root.visible=s===nextSet;
  actor=nextActor;donor=nextDonor;pairs=nextPairs;active=nextSet;
  if(changed && cfg.idleTimeline) nextSet.states.setMode("idle");
  duration=nextSet.states?.duration ?? cfg.duration;
  actorTrack=nextTrack;actorSample=null;
  const canAdjustSkirt=Boolean(nextSet.support || nextBinding?.body.inspect().hasCarriedSeatSkirt);
  clothControl.disabled=!canAdjustSkirt;
  clothControl.parentElement.style.display=canAdjustSkirt ? "inline-flex" : "none";
  groundControl.disabled=!nextBinding?.grounding;
  groundControl.parentElement.hidden=groundControl.disabled;
  groundControl.parentElement.style.display=groundControl.disabled?"none":"inline-flex";
  handControl.disabled=!nextBinding?.handSupport;
  handControl.parentElement.style.display=handControl.disabled?"none":"inline-flex";
  if (nextActor.library) nextActor.root.visible=true;
  if (!actorTrack) donor.child.mixer.clipAction(clip,donor.root).reset().play();
  currentMouth=undefined;byId("time").max=duration;
  byId("interaction").value=setId;byId("actor").value=actorId;
  updateModeControls();closeView=false; seek(keep);
  if(changed){wraps=0;findFrame();} else if(wasClose){faceFrame();}
  previous=performance.now();byId("status").textContent=cfg.name+" · 拖动转动视角";
}
function pause(){playing=false;cancelAnimationFrame(handle);byId("play").textContent="播放";}
function tick(now){if(!playing)return;const t=clock+Math.max(0,now-previous)/1000;previous=Math.max(previous,now);wraps+=Math.floor(t/duration);seek(t%duration);handle=requestAnimationFrame(tick);}
function play(){if(playing)return;playing=true;previous=performance.now();byId("play").textContent="暂停";handle=requestAnimationFrame(tick);}
followSeatVisibility(() => playing, pause, play);
function inspect(){
  const pos=k=>world.worldToLocal(actor.rig.get(k).node.getWorldPosition(world.position.clone())).toArray();
  const binding=seatBinding?.inspect() ?? null;
  return {seatBinding:binding,interaction:active.cfg.id,mode:active.states?.mode ?? "interaction",actor:actor.id,donor:donor.id,clock,duration,playing,wraps,mapped:binding?.mappedBones ?? pairs.length,
    mouth:currentMouth, mouthUV:actor.mouth?.tex.offset.toArray() ?? null,neutralCell:actor.mouth ? [actor.mouth.col,actor.mouth.row] : null,
    neutralRange:actor.mouth?.range ?? null,fx:currentFx.map(e=>e.display_name),particles:active.visibleParticles,pelvis:pos("bip001pelvis"),head:pos("bip001head"),
    left:pos("bip001lhand"),right:pos("bip001rhand"),
    segment:actorSample ? {clip:actorSample.clip.name,start:actorSample.start,local:actorSample.local} : null};
}
function problem(err){console.error(err);byId("status").textContent=err.message;if(active){byId("interaction").value=active.cfg.id;byId("actor").value=actor.id;}}
async function main(){
  await customElements.whenDefined("model-viewer"); await ready(stage);
  scene=viewerScene(stage);world=scene.model;
  slot=world.clone(false);slot.name="StudentSlot";slot.scale.set(-1,1,1);world.add(slot);
  catalog=await getJSON("/catalog.json");
  catalog.actors.push(...await libraryActors());
  for(const [id,rows] of [["interaction",catalog.scenes],["actor",catalog.actors]]){
    for(const r of rows)byId(id).add(new Option(r.library ? r.name+" · 角色库" : r.name,r.id));
    byId(id).onchange=()=>select(byId("interaction").value,byId("actor").value).catch(problem);
  }
  clothControl=setupClothControl(byId("frame"),()=>seek(clock));
  const groundLabel=document.createElement("label");
  groundControl=document.createElement("input");
  groundControl.type="checkbox";groundControl.id="grounding";groundControl.checked=true;
  groundControl.onchange=()=>seek(clock);
  groundLabel.append(groundControl,"离座后逐脚贴地");
  clothControl.parentElement.after(groundLabel);
  const handLabel=document.createElement("label");
  handControl=document.createElement("input");
  handControl.type="checkbox";handControl.id="handSupportToggle";handControl.checked=true;
  handControl.onchange=()=>seek(clock);
  handLabel.append(handControl,"撑手辅助");
  groundLabel.after(handLabel);
  const modeButton=document.createElement("button");
  modeButton.type="button";modeButton.id="furniture-mode";
  modeButton.onclick=()=>setMode(active.states.mode==="idle"?"interaction":"idle");
  byId("reset").after(modeButton);
  const params=new URLSearchParams(location.search);
  const first=catalog.scenes.find(s=>s.id===params.get("interaction")) || catalog.scenes[0];
  await select(first.id,params.get("actor")||first.defaultActor||catalog.actors[0].id);
  if(params.has("time")){
    if(active.cfg.idleTimeline) setMode("interaction");
    seek(Number(params.get("time")));
  }
  byId("time").oninput=e=>{pause();seek(Number(e.target.value));};
  byId("play").onclick=()=>playing?pause():play(); byId("reset").onclick=()=>{pause();seek(0);};
  byId("frame").onclick=frame;byId("close").onclick=()=>faceFrame();
  stage.addEventListener("camera-change",()=>{if(active?.showEffects && !playing){active.visibleParticles=active.showEffects(clock);scene.queueRender();}});
  for(const k of ["play","reset","frame","time","actor","interaction"])byId(k).disabled=false;
  addEventListener("pagehide",event=>{
    if (event.persisted) return;
    seatBinding?.dispose();
    for (const set of sets.values()) {
      set.states?.dispose();
      set.showEffects?.dispose?.();
    }
  });
  window.baCafe={seek,select,play,pause,frame,faceFrame,inspect,setMode,
    measureSoles:()=>seatBinding?.grounding?.sampleSoles() ?? null};
}
main().catch(problem);
