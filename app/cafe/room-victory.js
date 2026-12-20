import {measureFootprint} from '/cafe-placement.js';
import {clipPlayer,seatTrack} from '/seat-timeline.js';
import {loadLibraryActor,bindLibrarySeat} from '/seat-library.js';
import {createLimbConstraint} from '/seat-actor.js';
import {createMotionEffects} from '/motion-effects.js';

function bindPoseRig(model) {
  const root=model.getObjectByName('bone_root');
  if(!root)return null;
  const rig=new Map(), ambiguous=new Set();
  const normalize=name=>name.toLowerCase().replace(/[^a-z0-9]/g,'');
  root.traverse(node=>{
    const name=normalize(node.name);
    if(!name || ambiguous.has(name))return;
    if(rig.has(name)){
      rig.delete(name);
      ambiguous.add(name);
      return;
    }
    rig.set(name,{node,parent:normalize(node.parent?.name??''),position:node.position.clone(),
      rotation:node.quaternion.clone(),scale:node.scale.clone()});
  });
  return rig;
}

function followVictoryFeet(sourceRig,targetRig) {
  const constraints=[];
  for(const side of ['l','r']){
    const key='bip001'+side;
    const bone=(rig,part)=>rig.get(key+part)?.node;
    const sourceFoot=bone(sourceRig,'foot');
    const foot=bone(targetRig,'foot');
    if(!sourceFoot || !foot)continue;
    const sourceToe=bone(sourceRig,'toe0'), toe=bone(targetRig,'toe0');
    const ankle=foot.position.clone(), tip=ankle.clone();
    const constraint=createLimbConstraint(bone(targetRig,'thigh'),bone(targetRig,'calf'),foot,out=>{
      if(!sourceToe || !toe)return sourceFoot.getWorldPosition(out);
      foot.getWorldPosition(ankle);
      toe.getWorldPosition(tip);
      return sourceToe.getWorldPosition(out).sub(tip.sub(ankle));
    });
    if(constraint)constraints.push(constraint);
  }
  return constraints;
}

export async function createRoomVictory({world,definition,loadModel,seatModels={},redraw}) {
  const stage=new world.constructor();
  stage.position.fromArray(definition.origin.position);
  stage.rotation.y=definition.origin.yawDegrees*Math.PI/180;
  world.add(stage);
  const loaded=[];
  function dispose() {
    for(const actor of loaded) {
      actor.replacement?.dispose();
      actor.effects?.dispose();
      actor.player?.stop();
      actor.child.model.removeFromParent();
      actor.child.releaseLoader();
    }
    stage.removeFromParent();
  }
  try {
    const results=await Promise.allSettled(definition.actors.map(async row=>{
      const child=await loadModel(row.performanceModel??row.model,row.label);
      loaded.push({row,child});
    }));
    const failure=results.find(result=>result.status==='rejected');
    if(failure)throw failure.reason;
    const byRow=new Map(loaded.map(actor=>[actor.row,actor]));
    const cast=definition.actors.map(row=>byRow.get(row));
    const durationFor=phase=>Math.max(...cast.map(({row,child})=>{
      const spec=row[phase], animation=child.animations[spec.index];
      if(animation?.name!==spec.name||!(animation.duration>0))throw Error(row.label+'的原片索引与节目记录不一致。');
      return animation.duration;
    }));
    const opening=durationFor('start'), loop=durationFor('loop'), duration=opening+loop;
    for(const actor of cast) {
      const {row,child}=actor;
      const anchor=new world.constructor();
      anchor.position.fromArray(row.offset??[0,0,0]);
      anchor.rotation.y=(row.yawDegrees??0)*Math.PI/180;
      stage.add(anchor);
      anchor.add(child.model);
      actor.anchor=anchor;
      actor.rig=bindPoseRig(child.model);
      actor.effects=createMotionEffects({
        model:child.model,sourceId:row.stableId,targetId:row.stableId,
        clips:[row.start.name,row.loop.name],redraw,
      });
      child.model.traverse(mesh=>{if(mesh.isSkinnedMesh)mesh.frustumCulled=false;});
      actor.player=clipPlayer(child,seatTrack([
        {clip:row.start.name,start:0,duration:opening,holdAfter:child.animations[row.start.index].duration},
        {clip:row.loop.name,start:opening,duration:loop,holdAfter:child.animations[row.loop.index].duration},
      ],duration));
    }
    let localTime=0, tracks=[];
    async function replaceSeat(index,model) {
      const actor=cast[index];
      if(!actor)throw Error('找不到这处演出席位。');
      const {anchor,child,player,row}=actor;
      if(!model || model.id==='r11:'+row.stableId){
        actor.replacement?.dispose();
        actor.replacement=null;
        actor.footConstraints=null;
        actor.model=null;
        child.model.visible=true;
        return;
      }
      if(model.id===actor.model?.id)return;
      if(!actor.rig)throw Error('此席位的原角色骨架暂不支持换角。');
      const target=await loadLibraryActor(model,anchor);
      const donor={root:child.model,child,rig:actor.rig,id:'r11:'+row.stableId};
      let replacement,footConstraints;
      try {
        player.stop();
        world.updateWorldMatrix(true,true);
        replacement=bindLibrarySeat(target,donor,anchor,player.clips.values().next().value,null,player.clips,donor.id,{followPelvis:true});
        const frame=player.sample(localTime);
        child.model.updateWorldMatrix(true,true);
        replacement.apply(frame.local,null,false,frame.clip,localTime);
        footConstraints=followVictoryFeet(actor.rig,target.rig);
        for(const constraint of footConstraints)constraint.solve();
      } catch(error) {
        replacement?.dispose();
        player.sample(localTime);
        throw error;
      }
      actor.replacement?.dispose();
      actor.replacement=replacement;
      actor.footConstraints=footConstraints;
      actor.model=model;
      child.model.visible=false;
    }
    function sample(time) {
      localTime=time<opening ? time : opening+(time-opening)%loop;
      tracks=cast.map(({row,child,player,replacement,footConstraints,model,effects})=>{
        const result=player.sample(localTime);
        effects?.sample(replacement ? null : result.clip.name,result.local);
        if(replacement){
          child.model.updateWorldMatrix(true,true);
          replacement.apply(result.local,null,false,result.clip,localTime);
          for(const constraint of footConstraints)constraint.solve();
        }
        return {actor:model?.name??row.label,clip:result.clip.name,time:result.local,...(model?{model:model.id}:{})};
      });
      world.updateWorldMatrix(true,true);
    }
    sample(0);
    const first=measureFootprint(stage,world);
    sample(opening);
    const second=measureFootprint(stage,world);
    const footprint=first&&second?Object.fromEntries(Object.keys(first).map(key=>[key,
      key.startsWith('min')?Math.min(first[key],second[key]):Math.max(first[key],second[key])])):first??second;
    for(const [seat,model] of Object.entries(seatModels))await replaceSeat(Number(seat)-1,model);
    sample(0);
    function reset(){
      for(const {player} of cast)player.stop();
      sample(0);
    }
    // Distinct seat instances can share a character and the same original animation.
    // These keys never enter victoryCast or a saved layout.
    const fittingKeys=cast.map(()=>Symbol('victory-seat'));
    function fittingTarget(index){
      const {model,child,row,replacement}=cast[index];
      return {key:fittingKeys[index],id:model?.id.replace(/^r11:/,'')??row.stableId,
        root:replacement?.root??child.model,label:'第 '+(index+1)+' 席 · '+(model?.name??row.label),
        clip:tracks[index]?.clip??''};
    }
    return {victory:true,footprint,duration,dispose,sample,replaceSeat,reset,fittingKeys,fittingTarget,
      inspect:()=>({mode:'joint-victory',duration,localTime,tracks})};
  }catch(error){dispose();throw error;}
}
