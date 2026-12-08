import {createSpecialRigPlayback,specialClipTime} from '/special-rig.js';

// Each actor loads a separate scene and mixer through the same loader as furniture.
// Keep array indices: two clips on one GLB can share a display name.
export async function createFreeActor(def, world, clipIndex, loadModel, roomConfig) {
  const {model:root, mixer, animations, releaseLoader} = await loadModel(def.url);
  const clips = animations.map((clip,index)=>{
    const name=clip.name || 'animation_'+index;
    return {index, name, duration:clip.duration, ...def.motionText?.[name]};
  });
  let action = null, selected = null;
  let nativeRig = null;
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
      // BattleReady is the only known free-actor formation family.  Do not
      // normalize cut-ins, phase changes, furniture clips, or ordinary walk /
      // enter / exit clips: their root translation is part of the staging.
      if(!/(?:^|_)BattleReady(?:_|$)/i.test(clip.name))continue;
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
    action?.stop();
    selected=index;
    action=mixer.clipAction(animations[index],root);
    action.reset().play();
    action.paused=true;
    appliedOffset=offsets.get(animations[index])??null;
    if(appliedOffset)root.position.sub(appliedOffset);
  }
  function dispose() {
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    root.removeFromParent();
    releaseLoader();
  }
  try {
    mixer.stopAllAction();
    if (def.motionPolicy==='native-only') nativeRig=createSpecialRigPlayback(root,animations,{
      nativeOnly:true,sourceName:def.sourceName,wanderIdleClip:def.wanderIdleClip,
    });
    root.userData.freeActorId=def.id;
    world.add(root);
    world.updateMatrixWorld(true);
    measureFormationOffsets();
    let head;
    root.traverse(node=>{if(node.name.toLowerCase().replace(/[^a-z0-9]/g,'')==='bip001head') head??=node;});
    const preferred=['Cafe_Idle','Normal_Idle','Formation_Idle','Idle'];
    const nativeIdle=nativeRig?.idleIndex;
    const initial=clipIndex ?? (nativeIdle>=0 ? nativeIdle : null) ??
      preferred.map(name=>clips.find(c=>c.name===name)).find(Boolean)?.index ?? clips[0]?.index;
    if (initial != null) selectClip(initial);
    return {
      name:def.name, root, head, clips, selectClip, dispose, nativeRig,
      sample(time, step=null) {
        if (!action) return;
        nativeRig?.wanderPose?.clear();
        const duration=animations[selected].duration;
        action.time=specialClipTime(time,duration,nativeRig?.rule(selected));
        mixer.update(0);
        if(step && selected===nativeRig?.idleIndex)nativeRig.wanderPose?.apply(step,Math.abs(world.scale.z));
      },
      inspect:()=>({clipIndex:selected,clip:clips[selected]??null,formationOffset:appliedOffset?.toArray()??null,
        ...(nativeRig && {nativePlayback:nativeRig.inspect(selected)})}),
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
