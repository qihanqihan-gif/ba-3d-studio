import {createSeatBinding} from "./seat-actor.js";
import {createSeatFace} from "./seat-face.js";
import {clipPlayer} from "./seat-timeline.js";
import {createSeatGrounding} from "./seat-grounding.js";
import {embeddedSeatFace} from "./engine.js";

const libraryPrefix = "r11:";
const libraryKey = id => libraryPrefix + id;

export function followSeatVisibility(isPlaying, pause, play) {
  let parentVisible = true, visible = !document.hidden, resume = false;
  function update() {
    const next = parentVisible && !document.hidden;
    if (next === visible) return;
    visible = next;
    if (!next) {
      resume = isPlaying();
      if (resume) pause();
    } else if (resume) {
      resume = false;
      play();
    }
  }
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin || event.data?.type !== 'r12-scene-visibility') return;
    parentVisible = Boolean(event.data.visible);
    update();
  });
  document.addEventListener('visibilitychange', update);
}
export async function libraryActors() {
  const response = await fetch("/api/seat-actors");
  if (!response.ok) throw Error("角色库读取失败");
  const {actors} = await response.json();
  return actors.map(a => ({
    id:libraryKey(a.id), name:a.label || a.sourceName, sourceName:a.sourceName, library:true
  }));
}

// Every live seat owns its viewer instance and skeleton. GLB images may be shared by the loader.
export async function loadLibraryActor(def, group) {
  // Validate and resolve only the selected model, including material variants.
  let actor;
  if (/^local:[a-f0-9]{64}$/.test(def.id)) {
    // A live seat candidate retains the local GLB until the actor leaves.
    // Never treat a file as a catalog ID, or accept a URL from saved JSON.
    if (!def.summary || !def.url?.startsWith('blob:') || new URL(def.url).origin!==location.origin)
      throw Error("请先重新关联本机 GLB。");
    const response=await fetch(def.url);
    if(!response.ok)throw Error("无法读取本机 GLB。");
    const data=await response.arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
    if(def.id!=='local:'+hash)throw Error("入席模型与原演员不一致。");
    actor={url:def.url};
  } else {
    if(!def.id?.startsWith(libraryPrefix))throw Error("无法识别席位模型来源。");
    const response = await fetch("/api/studio-actor/"+encodeURIComponent(def.id.slice(libraryPrefix.length)));
    if (!response.ok) throw Error("无法读取所选造型 " + def.name);
    actor = await response.json();
    if (!actor.ready || !actor.url) throw Error(actor.error || "所选模型未就绪 " + def.name);
  }
  const viewer = document.createElement("model-viewer");
  viewer.className="loader";
  viewer.loading="eager";
  viewer.setAttribute("aria-hidden","true");
  const loaded = new Promise((resolve,reject) => {
    viewer.addEventListener("load",resolve,{once:true});
    viewer.addEventListener("error",()=>reject(Error("角色库模型加载失败 " + def.name)),{once:true});
  });
  viewer.src=actor.url;
  document.body.appendChild(viewer);
  try {
    await loaded;
    const scene=viewer[Object.getOwnPropertySymbols(viewer).find(s => s.description==="scene")];
    const root=scene.model;
    scene.mixer.stopAllAction();
    const rig=new Map(), boneRoot=root.getObjectByName("bone_root");
    if (!boneRoot) throw Error(def.name+" 缺少可识别的 BA 骨架");
    const norm = name => name.toLowerCase().replace(/[^a-z0-9]/g,"");
    boneRoot.traverse(node => {
      const key=norm(node.name);
      if (rig.has(key)) return;
      rig.set(key,{node,parent:norm(node.parent?.name || ""),p:node.position.clone(),
        q:node.quaternion.clone(),s:node.scale.clone()});
    });
    if (!rig.has("bip001pelvis") || !rig.has("bip001head")) throw Error(def.name+" 缺少座位所需的骨盆或头骨");
    root.userData.libraryId=def.id;
    const actorScene={model:root,target:group,mixer:scene.mixer,animations:scene.animations,animationsByName:scene.animationsByName};
    const halo=rig.get("haloroot")?.node || root.getObjectByName("HaloRoot");
    return {id:def.id,root,rig,clips:scene.animationsByName,scene:actorScene,halo,library:true,
      release(){root.removeFromParent();viewer.remove();}};
  } catch(error) {viewer.remove();throw error;}
}

export async function loadSeatHandSupport(catalog,cfg,getJSON){
  if(catalog.seatHandSupportVersion!==1 || !cfg.handSupport) return null;
  const [{prepareHandSupport},plan]=await Promise.all([import("./seat-hand-runtime.js"),getJSON(cfg.handSupport)]);
  return prepareHandSupport(plan,cfg);
}

export function bindLibrarySeat(target,donor,group,clip,support,clips,originalActor,playback={}) {
  group.add(target.root);
  let body,face,grounding,handSupport;
  const native=playback.embedded && target.id===originalActor;
  try {
    if (native) {
      const player=clipPlayer(target.scene,playback.track);
      body={apply(t,cloth,part,sceneTime=t){player.sample(sceneTime);},
        inspect(){return {native:true,mappedBones:0};},dispose:player.stop};
      face={apply(){},inspect(){return {mode:"native-clip"};},dispose(){}};
    } else {
      body=createSeatBinding({target,donor,group,clip,support,clips,originalActor,fieldPelvis:playback.followPelvis??playback.embedded});
      face=playback.embedded ? embeddedSeatFace(target,donor,group) : createSeatFace({target,donor});
      if (playback.contact) grounding=createSeatGrounding({root:target.root,frame:group.parent,plan:playback.contact});
      handSupport=playback.handSupport?.(target,donor,group.parent,playback.furniture);
    }
  } catch(error) {
    face?.dispose();
    body?.dispose();
    target.release();
    throw error;
  }
  let lastGrounding=null,lastHands=null;
  return {root:target.root,body,face,grounding,handSupport,
    apply(t,code,clothEnabled,part,sceneTime=t,groundEnabled=true,handsEnabled=true){
      handSupport?.restore();
      grounding?.restore();
      body.apply(t,clothEnabled,part,sceneTime);
      face.apply(code);
      lastGrounding=groundEnabled && grounding ? grounding.apply(sceneTime,playback.floorY) : null;
      lastHands=handsEnabled && handSupport ? handSupport.apply(sceneTime) : null;
    },
    inspect(){return {...body.inspect(),face:face.inspect(),grounding:lastGrounding,handSupport:lastHands};},
    dispose(){handSupport?.restore();grounding?.restore();face.dispose();body.dispose();target.release();}};
}

export function seatFaceFrame(scene,stage,actor,mesh,reset,distance) {
  const head=actor.rig.get("bip001head").node;
  const headPos=scene.target.worldToLocal(head.getWorldPosition(head.position.clone()));
  const center=headPos.clone().setScalar(0), normal=center.clone();
  if (mesh?.geometry?.attributes.position) {
    const geometry=mesh.geometry, index=geometry.index;
    const count=index?.count ?? geometry.attributes.position.count;
    const a=center.clone(), b=a.clone(), c=a.clone();
    const vertex=(j,v)=>scene.target.worldToLocal(mesh.localToWorld(mesh.getVertexPosition(index?index.getX(j):j,v)));
    for (let j=0;j+2<count;j+=3) {
      vertex(j,a);vertex(j+1,b);vertex(j+2,c);
      center.add(a).add(b).add(c);
      if (reset) normal.add(b.sub(a).cross(c.sub(a)));
    }
    if (count) center.divideScalar(count);else center.copy(headPos);
    if (normal.dot(a.copy(center).sub(headPos))<0) normal.negate();
    center.y+=.045;
  } else center.copy(headPos);
  stage.cameraTarget=center.toArray().map(x=>x+"m").join(" ");
  if(reset) {
    const angle=Math.hypot(normal.x,normal.z)>1e-7 ? Math.atan2(normal.x,normal.z)*180/Math.PI : stage.getCameraOrbit().theta*180/Math.PI;
    stage.cameraOrbit=angle+"deg 83deg "+distance+"m";
    stage.jumpCameraToGoal();
  }
}
