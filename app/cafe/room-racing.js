
import {measureFootprint} from '/cafe-placement.js';
import {seatTrack,clipPlayer} from '/seat-timeline.js';

export const racingRoles = Object.freeze({
  hifumi:{model:'r11:local-ac08c279bd107daaa64c2e96',label:'日富美（赛车）'},
  azusa:{model:'r11:local-8a58995c6be5a6b9b9e6484e',label:'梓（赛车）'},
});
const roles=Object.keys(racingRoles);
let manifestPromise;
function getManifest(getJSON){
  manifestPromise??=getJSON('/interaction/racing/manifest.json').catch(error=>{manifestPromise=null;throw error;});
  return manifestPromise;
}

export async function createRacingRoomGroup({world,seats,loadModel,getJSON}){
  const manifest=await getManifest(getJSON);
  const occupied=roles.filter(role=>seats[role]);
  const scene=manifest.scenes[occupied.length===2?'race':'race-'+occupied[0]];
  const acquired=[];
  try{
    for(const track of scene.tracks){
      const child=await loadModel(manifest.assets[track.asset].url,track.name);
      acquired.push({track,child});
      world.add(child.model);
      child.mixer.stopAllAction();
      if(track.asset==='device'){
        child.model.traverse(node=>{if(node.isMesh)node.userData.cafeFurnitureGeometry=true;});
      }
      const clip=child.animationsByName.get(track.clip);
      if(!clip || child.animations?.[track.index]!==clip)throw Error('赛车原片索引不匹配 '+track.clip);
      acquired.at(-1).player=clipPlayer(child,seatTrack([{
        clip:track.clip,start:track.start,duration:track.duration,clipIn:track.clipIn,speed:track.timeScale,
      }],scene.seconds));
    }
    const device=acquired[0].child.model;
    const footprint=measureFootprint(device,world);
    let local=0;
    let sampled=[];
    return {footprint,duration:scene.seconds,
    // Racing seats are separate model roots inside one group world.  Expose
    // them by actor id so scene control can frame or describe one seat.
    get actorRoots(){
      const out={};
      for(const {track,child} of acquired){
        const id=seats[track.asset];
        if(id)out[id]=child.model;
      }
      return out;
    },sample(time){
      local=time%scene.seconds;
      sampled=acquired.map(({track,player})=>{
        const clip=player.sample(local);
        return {asset:track.asset,actor:seats[track.asset]??null,index:track.index,name:clip.clip.name,time:clip.local};
      });
      world.updateWorldMatrix(true,true);
    },
    inspect:()=>({scene:scene.group,duration:scene.seconds,localTime:local,hasFurniture:true,mode:'racing',tracks:sampled,occupants:{...seats}}),
    dispose(){
      for(const {child,player} of acquired){player.stop();child.model.removeFromParent();child.releaseLoader();}
    }};
  }catch(error){
    for(const {child,player} of acquired){player?.stop();child.model.removeFromParent();child.releaseLoader();}
    throw error;
  }
}

export function installRacingRoomPanel({editor,selected,clock,cast,action,occupy,leave,pause}){
  const box=document.createElement('fieldset');
  box.id='racing-room-panel';
  box.hidden=true;
  box.innerHTML='<legend>赛车机席位</legend><p class="hint">原班可单席或双席。两席和机台共用时间轴，屏幕特效及原音待接。</p>'+
    roles.map(role=>'<label for="racing-seat-'+role+'">'+racingRoles[role].label+'</label>'+
      '<select id="racing-seat-'+role+'"></select>').join('')+
    '<div class="actions"><button type="button" id="racing-seat-commit">应用席位</button>'+
    '<button type="button" id="racing-seat-play">暂停赛车互动</button>'+
    '<button type="button" id="racing-seat-clear">清空赛车席位</button></div>'+
    '<output id="racing-seat-clock"></output>';
  editor.prepend(box);
  const el=id=>box.querySelector('#racing-seat-'+id);
  let currentId=null;
  el('commit').onclick=()=>action(()=>occupy(selected(),Object.fromEntries(roles.map(role=>[role,el(role).value]))));
  el('clear').onclick=()=>action(()=>leave(selected()));
  el('play').onclick=()=>action(()=>{const item=selected();if(item?.group)pause(item,item.row.seatPaused);});
  function updateTime(){
    const item=selected();
    if(!box.hidden && item)el('clock').textContent=item.group
      ?(item.row.seatPaused?'已暂停':'共钟')+' · '+clock(item).toFixed(1)+' 秒'
      :'空席 · 先在房间添加赛车日富美或赛车梓';
  }
  return {update(item,blocked){
    box.hidden=!item;
    if(!item){currentId=null;return;}
    const currentSeats=item.row.racingSeats??{};
    const nextKey=item.row.id+JSON.stringify(currentSeats);
    const same=currentId===nextKey;
    const actors=cast.choices();
    for(const role of roles){
      const input=el(role);
      const desired=same?input.value:currentSeats[role]??'';
      const choices=actors.filter(actor=>cast.row(actor.id)?.model===racingRoles[role].model &&
        (actor.seatId===null || actor.seatId===item.row.id));
      input.replaceChildren(new Option('空席',''),...choices.map(actor=>new Option(actor.name,actor.id)));
      if(Array.from(input.options).some(option=>option.value===desired))input.value=desired;
      input.disabled=blocked||!choices.length;
    }
    currentId=nextKey;
    el('commit').disabled=blocked||roles.every(role=>el(role).options.length<2);
    el('clear').disabled=blocked||!item.group;
    el('play').disabled=blocked||!item.group;
    el('play').textContent=item.row.seatPaused?'继续赛车互动':'暂停赛车互动';
    updateTime();
  },updateTime};
}

