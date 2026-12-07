import {captureRig, getMouth} from "./seat-model.js";
import {loadLibraryActor, bindLibrarySeat, loadSeatHandSupport} from "./seat-library.js";
import {createSeatSurface} from "./seat-surface.js";
import {seatTrack, clipPlayer, mouthEvents} from "./seat-timeline.js";
import {createFurnitureStates} from "./seat-furniture.js";
import {particlePlayer} from "./effects.js";
import {measureFootprint} from "./cafe-placement.js";

export async function createCafeGroup({world,stageScene,sceneId,actorId,catalog,library,loadModel,getJSON}) {
  const cfg = catalog.scenes.find(row=>row.id===sceneId);
  const donorDef = [...catalog.actors,...(catalog.drivers||[])].find(row=>row.id===cfg?.donor);
  if (!cfg || !donorDef) throw Error("家具或原演员未登记 " + sceneId);
  const slot = new world.constructor();
  slot.name = "ActorSlot";
  slot.scale.set(cfg.actorScaleX ?? -1,1,1);
  world.add(slot);
  const owned = [];
  let donor, player, animate=()=>{}, support, showEffects, mouths, duration, states, playback, footprint;
  let modeStart=0;
  let binding, actor, segment, code = null, particles = 0, clock = 0, local = 0;
  let request = 0, disposed = false;
  async function acquire(url) {
    const child = await loadModel(url);
    owned.push(child);
    return child;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    states?.dispose();
    showEffects?.dispose?.();
    binding?.dispose();
    for (const child of owned) {
      child.model.removeFromParent();
      child.releaseLoader();
    }
    slot.removeFromParent();
  }
  function faceCamera() {
    particles = showEffects?.(local) ?? 0;
  }
  function applyActor(current) {
    // The seat clip loops locally. The actor's own idle keeps its phase in room time.
    current.apply(clock,code,Boolean(support || donor.propsOnly),segment.clip,local);
  }
  function sample(time) {
    clock = Math.max(0,time);
    // A room rewind before the most recent manual state change starts this
    // preview state from room zero. Its first pose must not freeze until the old timestamp.
    if(clock<modeStart) modeStart=0;
    local = (clock-modeStart) % duration;
    const idle=states?.mode==="idle";
    if(!idle) segment = player.sample(local);
    animate(local);
    donor.root.updateWorldMatrix(true,true);
    code = idle ? null : (mouths.findLast(row=>row.time<=local+1e-7)?.code ?? null);
    if (binding && !idle) applyActor(binding);
    world.updateWorldMatrix(true,true);
    faceCamera();
  }
  function setMode(next){
    if(!states) throw Error("家具没有这个状态 " + next);
    if(states.mode===next) return;
    states.setMode(next);
    slot.visible=next!=="idle";
    modeStart=clock;
    duration=states.duration;
    sample(clock);
  }
  async function setActor(id) {
    const token = ++request;
    if (actor?.id === id) return true;
    const def = library.find(row=>row.id===id);
    if (!def) throw Error("角色库没有这个演员 " + id);
    const next = await loadLibraryActor(def,slot);
    if (disposed || token!==request) { next.release(); return false; }
    // Attachment offsets are captured at rest, even when recasting mid-clip.
    donor.child.mixer.stopAllAction();
    for (const {node,position,rotation,scale} of donor.rig.values()) {
      node.position.copy(position);
      node.quaternion.copy(rotation);
      node.scale.copy(scale);
    }
    let replacement;
    try {
      replacement = bindLibrarySeat(next,donor,slot,player.clips.values().next().value,support,player.clips,cfg.defaultActor,playback);
      segment = player.sample(local);
      donor.root.updateWorldMatrix(true,true);
      applyActor(replacement);
    } catch (error) {
      replacement?.dispose();
      sample(clock);
      throw error;
    }
    binding?.dispose();
    binding = replacement;
    actor = next;
    next.root.visible = true;
    return true;
  }
  try {
    const [timeline,side,events,contact,handSupport] = await Promise.all([
      cfg.timeline ? getJSON(cfg.timeline) : null,
      cfg.sidecar ? getJSON(cfg.sidecar.url) : null,
      cfg.events ? getJSON(cfg.events) : null,
      cfg.exitContact ? getJSON(cfg.exitContact) : null,loadSeatHandSupport(catalog,cfg,getJSON)
    ]);
    const furniture = await acquire(cfg.furniture);
    world.add(furniture.model);
    footprint = measureFootprint(furniture.model, world);
    furniture.model.traverse(node=>{ if (node.isMesh) node.userData.cafeFurnitureGeometry=true; });
    const child = await acquire(donorDef.model);
    child.mixer.stopAllAction();
    slot.add(child.model);
    child.model.visible = donorDef.propsOnly===true;
    donor = {id:cfg.donor, root:child.model, child, propsOnly:donorDef.propsOnly, rig:captureRig(child.model,donorDef),
      mouth:donorDef.motionOnly || donorDef.propsOnly ? null : getMouth(child.model)};
    duration = timeline?.duration ?? cfg.duration;
    const track = seatTrack(timeline?.actor ?? [{clip:cfg.clip,start:0,duration}],duration,Boolean(timeline?.communityInteraction));
    playback={embedded:cfg.embeddedPerformance,track,contact,floorY:cfg.floorY,handSupport,furniture:furniture.model};
    player = clipPlayer(child,track);
    if(timeline) {
      states=await createFurnitureStates({scene:stageScene,child:furniture,cfg,timeline,side,getJSON,loadModel:acquire});
      animate=states.animate;
      showEffects=states.effects;
      duration=states.duration;
      slot.visible=states.mode!=="idle";
    } else if (cfg.furnitureClip) {
      const clip=furniture.animationsByName.get(cfg.furnitureClip);
      if(!clip) throw Error("家具缺少动作 " + cfg.furnitureClip);
      furniture.mixer.clipAction(clip,furniture.model).reset().play();
      animate=t=>furniture.mixer.setTime(t);
    }
    support = cfg.deformingSeat ? null : createSeatSurface(furniture.model,world);
    mouths = timeline ? mouthEvents(track,timeline.mouths) : (events?.mouth_events??[]).map(
      e=>({time:e.frame/events.animation_clip.sample_rate,code:e.code}));
    if (cfg.particles && !timeline) {
      const sprites = await acquire(cfg.particles.sprites);
      const emitters = await getJSON(cfg.particles.emitters);
      showEffects = particlePlayer(stageScene,furniture.model,sprites.model,emitters,events.timeline.fx,cfg.particles.anchor);
    }
    // Build the initial binding at the rest pose, just like the single-seat stage.
    segment = {clip:player.clips.values().next().value,local:0,start:0};
    await setActor(actorId);
    sample(0);
  } catch (error) { dispose(); throw error; }
  function inspect() {
    const bone = key=>world.worldToLocal(actor.rig.get(key).node.getWorldPosition(world.position.clone())).toArray();
    return {scene:sceneId,actor:actor.id,donor:cfg.donor,duration,clock,localTime:local,mouth:code,particles,mode:states?.mode??"interaction",
      fx:states?.windows.filter(w=>local>=w.start && local<w.start+w.duration).map(w=>w.display_name),
      pelvis:bone("bip001pelvis"),head:bone("bip001head"),right:bone("bip001rhand"),left:bone("bip001lhand"),
      groupWorld:world.matrixWorld.toArray(),hasFurniture:true,mappedBones:binding.body.inspect().mappedBones,
      grounding:binding.inspect().grounding,handSupport:binding.inspect().handSupport,
      segment:slot.visible ? {clip:segment.clip.name,start:segment.start,local:segment.local} : null};
  }
  return {sample,faceCamera,setActor,setMode,inspect,dispose,footprint,
    get actorRoot(){return slot.visible ? actor?.root : null;},
    measureSoles:()=>binding?.grounding?.sampleSoles() ?? null};
}
