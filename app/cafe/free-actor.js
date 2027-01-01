import {fieldPlayback} from '/shared/field-walk.js';
import {previewParts} from '/shared/preview43.js';
import {fieldFace58,performanceLayers} from '/shared/face58.js';
import {createSpecialRigPlayback,specialClipTime,roomGait} from '/special-rig.js';
import {createMotionEffects} from '/motion-effects.js';

// Each actor loads a separate scene and mixer through the same loader as furniture.
// Keep array indices: two clips on one GLB can share a display name.
export async function createFreeActor(def, world, clipIndex, loadModel, roomConfig, redraw) {
  const {model:root, mixer, animations, releaseLoader,parser104} = await loadModel(def.url);
  let held104;
  if(def.id?.startsWith('local:') && parser104?.json?.asset?.extras?.assembly46){
    try{
      const {known}=await import('/shared/actors58.js')
      const meta=known(def.id.slice(6))
      if(meta?.body && 'local:'+meta.sha256===def.id){
        const {carry104}=await import('/carry104.js')
        held104=await carry104(root,parser104.json,{id:meta.body,parser:parser104})
      }
    }catch{ console.warn('未读取到本场组合的独立持物，保留原动作') }
  }
  const clips = animations.map((clip,index)=>{
    const name=clip.name || 'animation_'+index;
    return {index, name, duration:clip.duration, ...def.motionText?.[name]};
  });
  const effects=createMotionEffects({
    model:root,sourceId:def.id,targetId:def.id,clips:clips.map(clip=>clip.name),redraw,
  });
  let action = null, selected = null;
  let nativeRig = null, face58 = null, layers = null;
  const offsets=new Map();
  let appliedOffset=null;
  // A battle formation can start many metres from the unit's own origin.
  // Measure the bound root in actor space: BA rigs may use Z-up underneath a rotated parent.
  function measureFormationOffsets(){
    const bone=root.getObjectByName('Bip001'), floor=roomConfig?.floor;
    if(!bone?.parent || !floor)return;
    // A fixed staging offset should be visibly outside the actor's room, but
    // never turn a whole-room/overworld coordinate into a correction.  Cap
    // the trigger at 6 m, or at half the larger room span for smaller rooms.
    const fixedOffsetLimit=Math.min(6,Math.max(floor.maxX-floor.minX,floor.maxZ-floor.minZ)/2);
    const local=bone.position.clone();
    const inActorFrame=value=>world.worldToLocal(bone.parent.localToWorld(value));
    const rest=inActorFrame(local.copy(bone.position)).clone();
    for(const clip of animations){
      const formation=/(?:^|_)BattleReady(?:_|$)/i.test(clip.name);
      // These three EN0015 clips use a fixed battle mark when played on their own.
      // Keep the Raid cut-ins and other rigs' phase changes on their native paths.
      const malkuthPhase=def.sourceName==='Malkuth' && /^PhaseChange_0[1-3]$/.test(clip.name);
      if(!formation && !malkuthPhase)continue;
      const track=clip.tracks.find(t=>t.name===bone.name+'.position' || t.name===bone.uuid+'.position');
      if(!track || track.getValueSize()!==3 || !track.times.length)continue;
      const start=inActorFrame(local.fromArray(track.values)).clone();
      const offset=start.clone().sub(rest);
      offset.y=0;
      if(Math.abs(offset.x)<=fixedOffsetLimit && Math.abs(offset.z)<=fixedOffsetLimit)continue;
      let stationary=true;
      for(let i=3;i<track.values.length;i+=3){
        const sample=inActorFrame(local.fromArray(track.values,i));
        if(Math.hypot(sample.x-start.x,sample.z-start.z)>roomConfig.step){
          stationary=false;
          break;
        }
      }
      if(stationary)offsets.set(clip,offset);
    }
  }
  function selectClip(index) {
    if (!Number.isInteger(index) || !animations[index]) throw Error('该模型没有动作 #'+index);
    if (selected === index) return;
    nativeRig?.wanderPose?.clear();
    if(appliedOffset)root.position.add(appliedOffset);
    effects?.sample(null,0);
    action?.stop();
    selected=index;
    previewParts(root,def.jp42,index);
    layers?.(animations[index].name);
    held104?.choose(animations[index].name);
    action=mixer.clipAction(fieldPlayback(animations[index],def.jp42),root);
    action.reset().play();
    action.paused=true;
    appliedOffset=offsets.get(animations[index])??null;
    if(appliedOffset)root.position.sub(appliedOffset);
  }
  function dispose() {
    held104?.dispose();
    face58?.restore();
    effects?.dispose();
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    root.removeFromParent();
    releaseLoader();
  }
  try {
    mixer.stopAllAction();
    layers=performanceLayers(root,animations);
    if (def.jp42?.source58) face58=fieldFace58(root,def.jp42);
    if (def.motionPolicy==='native-only') nativeRig=createSpecialRigPlayback(root,animations,{
      nativeOnly:true,room:true,sourceName:def.sourceName,wanderIdleClip:def.wanderIdleClip,
    });
    root.userData.freeActorId=def.id;
    world.add(root);
    world.updateMatrixWorld(true);
    measureFormationOffsets();
    let head;
    root.traverse(node=>{if(node.name.toLowerCase().replace(/[^a-z0-9]/g,'')==='bip001head') head??=node;});
    const preferred=['Cafe_Idle','Normal_Idle','Formation_Idle','Idle'];
    const nativeIdle=nativeRig?.idleIndex;
    const gaitIndex=roomGait(root,animations,nativeRig);
    const fieldIdle=gaitIndex!=null ? clips.find(c=>/(?:^|_)idle$/i.test(c.name) && c.duration>0)?.index : null;
    // An explicit choice (including a saved pose) wins. A newly added walker
    // should start from ordinary rest, even if Idle_Fishing is listed first.
    const pairedIdle93 = {"r11:jp42_gacha_arona":"Arona_Original_AroPla_Cacha_02_Idle","r11:jp42_gacha_plana":"Plana_Original_AroPla_Cacha_02_Idle"};
    const restored93 = clipIndex==null && nativeRig && !nativeRig.wander && !def.wanderIdleClip &&
      Object.hasOwn(pairedIdle93,def.id) ? clips.find(c=>c.name===pairedIdle93[def.id] &&
      c.duration>0 && nativeRig.rule(c.index)?.loop===true)?.index : null;
    const initial=clipIndex ?? restored93 ?? (nativeRig && !nativeRig.wander ? fieldIdle : null) ??
      (nativeIdle>=0 ? nativeIdle : null) ??
      preferred.map(name=>clips.find(c=>c.name===name)).find(Boolean)?.index ?? fieldIdle ?? clips[0]?.index;
    if (initial != null) selectClip(initial);
    return {
      name:def.name, root, head, clips, selectClip, dispose, nativeRig, gaitIndex, parser104,
      sample(time, step=null) {
        if (!action) return;
        nativeRig?.wanderPose?.clear();
        const duration=animations[selected].duration;
        action.time=specialClipTime(time,duration,nativeRig?.rule(selected));
        mixer.update(0);
        face58?.sample(selected,action.time);
        effects?.sample(animations[selected].name,action.time);
        if(step && selected===nativeRig?.idleIndex)nativeRig.wanderPose?.apply(step,Math.abs(world.scale.z));
      },
      inspect:()=>({clipIndex:selected,clip:clips[selected]??null,formationOffset:appliedOffset?.toArray()??null,
        ...(face58 && {fieldMouth:face58.current}),
        ...(nativeRig && {nativePlayback:nativeRig.inspect(selected)})}),
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

