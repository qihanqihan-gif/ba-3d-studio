import {measureFootprint} from '/cafe-placement.js';
import {seatTrack,clipPlayer} from '/seat-timeline.js';
import {captureRig} from '/seat-model.js';
import {loadLibraryActor,bindLibrarySeat} from '/seat-library.js';

export async function createPairedFurniture({world,definition,seats,loadModel,seatModels={}}){
  const {pairedRoles,deviceTracks,duration,scene,loop}=definition;
  const assets=[{role:'device',url:definition.furniture,segments:deviceTracks[0]??[]},
    ...Object.entries(pairedRoles).map(([role,spec])=>({...spec,role})),...(definition.props??[])];
  const loaded=[];
  let localTime=0,tracks=[];
  const dispose=()=>{
    for(const {child,player,replacement,slot} of loaded){
      replacement?.dispose();
      player?.stop();child.model.removeFromParent();child.releaseLoader();slot?.removeFromParent();
    }
  };
  try{
    for(const asset of assets){
      const child=await loadModel(asset.url??'/interaction/native-group/'+asset.file,asset.label??definition.name);
      const entry={asset,child,meshes:0};
      loaded.push(entry);
      world.add(child.model);
      child.mixer.stopAllAction();
      if(asset.anchor){
        child.model.position.fromArray(asset.anchor.position);
        child.model.quaternion.fromArray(asset.anchor.quaternion);
        child.model.scale.fromArray(asset.anchor.scale);
      }
      if(asset.role==='device' || definition.props?.some(prop=>prop.role===asset.role)){
        child.model.traverse(node=>{if(node.isMesh)node.userData.cafeFurnitureGeometry=true;});
      }
      child.model.traverse(node=>{if(node.isMesh && node.visible)entry.meshes++;});
      if(asset.probeNode)entry.probe=child.model.getObjectByName(asset.probeNode);
      for(const segment of asset.segments){
        if(child.animations[segment.index]?.name!==segment.clip)throw Error('原片索引不匹配 '+segment.clip);
      }
      if(asset.segments.length){
        entry.player=clipPlayer(child,seatTrack(asset.segments.map(s=>({...s,speed:s.timeScale})),duration,true));
      }
      const selected=seatModels[asset.role];
      if(selected && selected.id!==asset.model){
        const slot=new world.constructor();
        slot.position.copy(child.model.position);
        slot.quaternion.copy(child.model.quaternion);
        slot.scale.copy(child.model.scale);
        world.add(slot);
        entry.slot=slot;
        slot.add(child.model);
        child.model.position.set(0,0,0);
        child.model.quaternion.identity();
        child.model.scale.set(1,1,1);
        const donor={id:asset.model,root:child.model,child,rig:captureRig(child.model,asset)};
        const target=await loadLibraryActor(selected,slot);
        const clips=entry.player.clips;
        entry.replacement=bindLibrarySeat(target,donor,slot,clips.values().next().value,null,clips,asset.model);
        child.model.visible=false;
      }
    }
    return {duration,footprint:measureFootprint(loaded[0].child.model,world),dispose,
      // Keep the actual visible target root per seat.  A paired group has one
      // world root, so returning only actorRoot makes every occupied actor look
      // like the first one to scene-control callers.
      get actorRoots(){
        const out={};
        for(const entry of loaded){
          const id=seats[entry.asset.role];
          if(!id)continue;
          out[id]=entry.replacement?.root??entry.child.model;
        }
        return out;
      },
      sample(time){
        localTime=loop?time%duration:Math.min(time,duration);
        tracks=loaded.map(({asset,player,child,meshes,probe,replacement})=>{
          const sample=player?.sample(localTime);
          if(sample && replacement){
            child.model.updateWorldMatrix(true,true);
            replacement.apply(localTime,null,false,sample.clip,localTime);
          }
          const pose=probe?.position.toArray();
          return {asset:asset.role,actor:seats[asset.role]??null,meshes,pose,
            index:sample?child.animations.indexOf(sample.clip):null,name:sample?.clip.name??null,time:sample?.local??null,
            ...(replacement?{retargeted:true,binding:replacement.inspect()}: {})};
        });
        world.updateWorldMatrix(true,true);
      },
      inspect:()=>({scene,duration,localTime,hasFurniture:true,mode:'native-group',tracks,occupants:{...seats}}),
    };
  }catch(error){dispose();throw error;}
}

export function installPairedFurniturePanel({editor,selected,clock,cast,action,occupy,leave,pause}){
  const box=document.createElement('fieldset');
  box.id='native-group-panel';box.hidden=true;
  box.innerHTML='<legend>原班互动席位</legend><p class="hint" data-seat-hint></p>'+
    '<div data-roles></div><div class="actions"><button type="button" id="native-group-commit">应用席位</button>'+
    '<button type="button" id="native-group-play">暂停互动</button><button type="button" id="native-group-clear">清空席位</button></div>'+
    '<output id="native-group-clock"></output>';
  editor.prepend(box);
  const commit=box.querySelector('#native-group-commit'),play=box.querySelector('#native-group-play');
  const clear=box.querySelector('#native-group-clear'),display=box.querySelector('#native-group-clock');
  const container=box.querySelector('[data-roles]');
  let currentId=null,inputs=new Map();
  commit.onclick=()=>action(()=>occupy(selected(),Object.fromEntries([...inputs].map(([role,input])=>[role,input.value]))));
  clear.onclick=()=>action(()=>leave(selected()));
  play.onclick=()=>action(()=>{const item=selected();if(item?.group)pause(item,item.row.seatPaused);});
  function updateTime(){
    const item=selected();
    if(!box.hidden && item)display.textContent=item.group
      ?(item.row.seatPaused?'已暂停':'共钟')+' · '+clock(item).toFixed(1)+' 秒':'空席';
  }
  return {update(item,definition,blocked){
    box.hidden=!item||!definition?.pairedRoles;
    if(box.hidden){currentId=null;return;}
    box.querySelector('legend').textContent=definition.allowRetarget?'多人互动席位':'原班互动席位';
    box.querySelector('[data-seat-hint]').textContent=definition.allowRetarget
      ?'选齐各席演员再应用。席位保留原角色的动作与共同时间轴。'
      :'先把指定造型添加到房间，选齐原班再应用。演员与家具共用时间轴。';
    const seats=item.row.groupSeats??{};
    const key=item.row.id+JSON.stringify(seats);
    if(key!==currentId){
      inputs=new Map();
      container.replaceChildren();
      for(const [role,spec] of Object.entries(definition.pairedRoles)){
        const label=document.createElement('label'),input=document.createElement('select');
        label.textContent=spec.label;input.id='native-group-'+role;label.htmlFor=input.id;
        inputs.set(role,input);container.append(label,input);
      }
    }
    const actors=cast.choices();
    for(const [role,input] of inputs){
      const desired=key===currentId?input.value:seats[role]??'';
      const choices=actors.filter(actor=>(cast.row(actor.id)?.model===definition.pairedRoles[role].model ||
        (definition.allowRetarget && cast.seatCandidate(actor.id)?.url)) &&
        (actor.seatId===null || actor.seatId===item.row.id));
      input.replaceChildren(new Option('空席',''),...choices.map(actor=>new Option(actor.name,actor.id)));
      if(Array.from(input.options).some(option=>option.value===desired))input.value=desired;
      input.disabled=blocked||!choices.length;
    }
    currentId=key;
    commit.disabled=blocked||[...inputs.values()].some(input=>input.disabled);
    clear.disabled=blocked||!item.group;
    play.disabled=blocked||!item.group;
    play.textContent=item.row.seatPaused?'继续互动':'暂停互动';
    updateTime();
  },updateTime};
}

