import {libraryActors} from "./seat-library.js";
import {createCafeGroup} from "./cafe-group.js";
import {setupCafeControls} from "./cafe-controls.js";
import {ANCHOR_LIMITS, findFreePlacement} from "./cafe-placement.js";

const staticDemo = document.documentElement.hasAttribute("data-static");
const stage = document.getElementById("stage");
const roomStatus = document.getElementById("room-status");
const groups = new Map();
const BASE_DEFAULTS = [
  {scene:"desk", actor:"r11:local-37d735c730294f75d2580acf", x:-0.92, z:0.05, yaw:139},
  {scene:"beanbagwhite", actor:"r11:Aj5e1umXFG0vrkh1", x:0.90, z:0.14, yaw:42}
];
const storageKey = "ba-cafe-layout-v1:" + new URL(".", document.baseURI).pathname;
let scene, controls, playing = false, time = 0, previous = 0, frameId = 0;

function asset(path) {
  return staticDemo ? new URL(path.replace(/^\//, ""), document.baseURI).href : path;
}
async function getJSON(path) {
  const response = await fetch(asset(path));
  if (!response.ok) throw Error("无法读取 " + path + " (" + response.status + ")");
  return response.json();
}
async function openModel(viewer, path) {
  const ready = new Promise((resolve, reject) => {
    viewer.addEventListener("load", resolve, {once:true});
    viewer.addEventListener("error", () => reject(Error("无法读取模型 " + path)), {once:true});
  });
  viewer.src = asset(path);
  await ready;
  const key = Object.getOwnPropertySymbols(viewer).find(s => s.description === "scene");
  if (!viewer[key]?.model) throw Error("无法取得三维场景");
  return viewer[key];
}
async function loadModel(path) {
  const viewer = document.createElement("model-viewer");
  viewer.className = "loader";
  viewer.loading = "eager";
  viewer.setAttribute("aria-hidden","true");
  document.body.appendChild(viewer);
  try {
    const modelScene = await openModel(viewer, path);
    return {model:modelScene.model, mixer:modelScene.mixer, animationsByName:modelScene.animationsByName,
      releaseLoader:() => viewer.remove()};
  } catch (error) { viewer.remove(); throw error; }
}
function frame(wholeRoom = false) {
  stage.cameraTarget = "0m 0.57m -0.10m";
  stage.fieldOfView = "35deg";
  if (wholeRoom) {
    const aspect = stage.clientWidth / Math.max(1, stage.clientHeight);
    const halfFov = 35 * Math.PI / 360;
    // Include the front edge in the near side of this oblique view.
    const distance = 2.2 + Math.max(2.25, 3.25 / aspect) / Math.tan(halfFov);
    stage.cameraOrbit = `7deg 65deg ${distance}m`;
  } else stage.cameraOrbit = "7deg 71deg 4.6m";
  stage.minCameraOrbit = "auto auto 0.65m";
  stage.maxCameraOrbit = wholeRoom ? "auto auto 28m" : "auto auto 14m";
  stage.jumpCameraToGoal();
}
function seek(seconds) {
  if (!Number.isFinite(seconds)) return;
  time = Math.max(0, seconds);
  for (const {group} of groups.values()) group.sample(time);
  scene.queueRender();
  controls?.updateClock(time,playing);
}
function tick(now) {
  if (!playing) return;
  seek(time + Math.max(0,now-previous)/1000);
  previous = now;
  frameId = requestAnimationFrame(tick);
}
function setPlaying(value) {
  if (value === playing) return;
  playing = value;
  if (value) {
    previous = performance.now();
    frameId = requestAnimationFrame(tick);
  } else cancelAnimationFrame(frameId);
  controls?.updateClock(time,playing);
}
function applyLayout(id, placement) {
  const item = groups.get(id);
  item.placement = {...placement};
  item.world.position.set(placement.x,0,placement.z);
  item.world.rotation.y = placement.yaw * Math.PI/180;
  item.world.updateWorldMatrix(true,true);
  item.group.sample(time);
  scene.queueRender();
}
async function changeActor(id, actor) {
  const group = groups.get(id).group;
  if (!await group.setActor(actor)) return false;
  group.sample(time);
  scene.queueRender();
  return true;
}
function setMode(id,mode) {
  groups.get(id).group.setMode(mode);
  controls?.updateMode(id,mode);
  scene.queueRender();
}
async function save(layout) {
  if (staticDemo) { localStorage.setItem(storageKey,JSON.stringify(layout)); return; }
  const response = await fetch("/api/cafe-layout",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(layout)});
  if (!response.ok) throw Error("保存失败 ("+response.status+")");
}
async function restore(actors, roomScenes) {
  let saved, note = "";
  try {
    saved = staticDemo ? JSON.parse(localStorage.getItem(storageKey)) : (await getJSON("/api/cafe-layout")).layout;
    if (saved && (saved.version !== 1 || !Array.isArray(saved.groups))) throw Error("组合版本无法识别");
  } catch { note = "已存组合无法读取，已载入初始摆位。"; }
  const layout = BASE_DEFAULTS.map(fallback => {
    const row = saved?.groups?.find?.(g=>g?.scene === fallback.scene);
    if (!row) return {...fallback};
    const valid = Object.entries(ANCHOR_LIMITS).every(([key,limit])=>Number.isFinite(row[key])&&Math.abs(row[key])<=limit);
    const known = actors.some(a=>a.id===row.actor);
    if (!valid || !known) note = "部分已存项目不可用，已补回初始设置。";
    return {...(valid ? row : fallback), actor:known ? row.actor : fallback.actor};
  });
  for (const row of saved?.groups || []) {
    if (BASE_DEFAULTS.some(base=>base.scene===row?.scene)) continue;
    const valid = row && Object.entries(ANCHOR_LIMITS).every(([key,limit])=>Number.isFinite(row[key])&&Math.abs(row[key])<=limit);
    if (valid && roomScenes.some(s=>s.id===row.scene) && actors.some(a=>a.id===row.actor)
        && !layout.some(g=>g.scene===row.scene)) layout.push({...row});
    else note = "部分已存家具或演员不可用。";
  }
  return {layout:{version:1,groups:layout},note};
}
async function main() {
  await customElements.whenDefined("model-viewer");
  const catalog = await getJSON("/catalog.json");
  const actors = staticDemo ? (await getJSON("actors.json")).map(a=>({...a,url:asset(a.url)})) : await libraryActors();
  if (!staticDemo) actors.push(...catalog.actors.filter(a=>a.library));
  const roomScenes = catalog.scenes.filter(s=>catalog.roomSeats?.includes(s.id));
  const {layout,note} = await restore(actors, roomScenes);
  scene = await openModel(stage, "/cafe-interior.glb");
  frame();
  // Each seat owns an armature and mixer. Only the camera and room clock are shared.
  async function mount(row) {
    const world = new scene.model.constructor();
    world.name = "CafeSeat_" + row.scene;
    scene.model.add(world);
    try {
      const group = await createCafeGroup({world,stageScene:scene,sceneId:row.scene,actorId:row.actor,catalog,library:actors,loadModel,getJSON});
      groups.set(row.scene,{group,world});
      applyLayout(row.scene,{x:row.x,z:row.z,yaw:row.yaw});
    } catch (error) { unmount(row.scene); world.removeFromParent(); throw error; }
  }
  function unmount(id) {
    const item=groups.get(id);
    if (!item) return;
    item.group.dispose();
    item.world.removeFromParent();
    groups.delete(id);
    scene.queueRender();
  }
  const footprints = () => new Map(Array.from(groups, ([id,item])=>[id,item.group.footprint]));
  async function addScene(row, {allowOverlap = false} = {}) {
    await mount(row);
    const placement = findFreePlacement(row, controls.getLayout().groups, footprints());
    if (!placement) {
      if (allowOverlap) return {warning:"已按自由摆位添加，可在右侧微调位置。"};
      unmount(row.scene);
      return {needsFreePlacement:true, warning:"当前格点没有可确认的空位。可移动已有家具后重试。"};
    }
    Object.assign(row, placement);
    applyLayout(row.scene, {x:row.x, z:row.z, yaw:row.yaw});
  }
  const results = await Promise.allSettled(layout.groups.map(mount));
  const failure = results.slice(0,BASE_DEFAULTS.length).find(r=>r.status==="rejected");
  if (failure) {
    for (const {group,world} of groups.values()) { group.dispose(); world.removeFromParent(); }
    throw failure.reason;
  }
  const unavailable=layout.groups.filter((_,i)=>results[i].status==="rejected");
  layout.groups=layout.groups.filter(row=>groups.has(row.scene));
  const scenes=[{id:"desk",name:"白子课桌"},{id:"beanbagwhite",name:"白色豆袋椅"},
    ...roomScenes.filter(s=>!BASE_DEFAULTS.some(base=>base.scene===s.id))];
  controls = setupCafeControls({actors,scenes,initial:layout,applyLayout,changeActor,addScene,removeScene:unmount,
    footprints,
    save,setPlaying,seek,setMode,getMode:id=>groups.get(id).group.inspect().mode,resetView:()=>frame(true)});
  document.getElementById("loader").hidden = true;
  roomStatus.textContent = unavailable.length ? "已打开其余席位。未能载入 " + unavailable.map(row=>catalog.scenes.find(s=>s.id===row.scene)?.name || row.scene).join("、") : note;
  seek(0);
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) setPlaying(false); });
  stage.addEventListener("camera-change",()=>{ if (!playing) {
    for (const {group} of groups.values()) group.faceCamera?.();
    scene.queueRender();
  }});
  window.baCafe = {seek,play:()=>setPlaying(true),pause:()=>setPlaying(false),frame,changeActor,applyLayout,setMode,
    measureSoles:id=>groups.get(id)?.group.measureSoles() ?? null,
    inspect:()=>({ready:true,playing,time,clock:time,groups:controls.getLayout().groups.map(({scene:id})=>{
      const {group,placement}=groups.get(id);
      return {...group.inspect(),...placement,footprint:group.footprint};
    })})};
}
main().catch(error=>{
  console.error(error);
  document.getElementById("status").textContent = "载入失败";
  document.getElementById("loader").hidden = true;
  roomStatus.textContent = error.message;
});
