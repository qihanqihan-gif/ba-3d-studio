import { createLocalId } from '/shared/device-input.js';
import {bindPickerButton} from '/shared/asset-picker.js';

// Both entry points describe a performance by furniture instance and actor instance.
export function setupPerformances({items,kinds,actors,cast,furniturePicker,selected,selectItem,install,castSeat,
  leave,setSeatPlaying,action,manual,rollbackActor,releaseManual,refresh,message,stage,scene}) {
  const el=id=>document.getElementById(id);
  const legacyDonors={Shiroko_Original:'Shiroko',CH0193:'Haruna (Sportswear)'};
  const actorById=new Map(actors.map(a=>[a.id,a]));
  const original=cfg=>actorById.get(cfg.defaultActor)??actors.find(a=>a.sourceName===legacyDonors[cfg.donor]);
  const config=it=>kinds.get(it.row.kind);
  const seatName=it=>{
    let ordinal=0;
    for(const item of items.values()){
      if(item.row.kind===it.row.kind)ordinal++;
      if(item===it)break;
    }
    return config(it).name+' '+ordinal;
  };
  const who=it=>it.row.occupant?cast.actorName(it.row.occupant)||'待找回的演员':actorById.get(it.row.actor)?.name;
  const hasActor=it=>Boolean(it.row.actor||it.row.occupant);
  const token=it=>it.row.occupant?'instance:'+it.row.occupant:it.row.actor?'preset:'+it.row.actor:'';
  let pending=null,activeKey='',lastSelection='';
  const modelName=id=>cast.actorName(id)||'演员';
  const alternate=it=>[...items.values()].find(v=>v!==it && v.row.kind===it.row.kind && !hasActor(v));
  function options(select,rows,desired){
    const value=desired??select.value;
    const changed=select.length!==rows.length ||
      rows.some(([key,name],index)=>select.options[index].value!==key || select.options[index].text!==name);
    if(changed)select.replaceChildren(...rows.map(([key,name])=>new Option(name,key)));
    if(select.value!==value && rows.some(([key])=>key===value))select.value=value;
  }
  const furniture=el('actor-furniture');
  const chosenPerformance=new Map();
  const permitted = actor => new Set(actor && cast.seatCandidate(actor.id)
    ? [...kinds.values()].filter(kind=>kind.donor).map(kind=>kind.id) : []);
  const selection = bindPickerButton(furniture,el('actor-furniture-picker'),{
    fallback:'选择家具演出',
    open:trigger=>{
      const actor=cast.current();
      if(!actor)return;
      furniturePicker.open(trigger,{
        title:'为「'+modelName(actor.id)+'」选择家具演出',
        selected:furniture.value,
        available:()=>permitted(actor),
        onChoose:id=>{
          if(cast.current()?.id!==actor.id || !permitted(actor).has(id))return;
          chosenPerformance.set(actor.id,id);
          furniture.value=id;
          actorOptions();
        },
      });
    },
  });
  function setUpActorPerformance(actor){
    const own=[...kinds.values()].filter(cfg=>cfg.donor && original(cfg)?.id===actor.model);
    const placed=own.find(cfg=>[...items.values()].some(item=>item.row.kind===cfg.id));
    const available=permitted(actor);
    const preferred=chosenPerformance.get(actor.id)??(placed??own[0])?.id??'';
    options(furniture,[['','选择家具演出'],...[...available].map(id=>[id,kinds.get(id).name])],
      available.has(preferred)?preferred:'');
  }
  function actorOptions(){
    const matching=[...items.values()].filter(it=>it.row.kind===furniture.value);
    const list=el('actor-seat'), prior=list.value;
    options(list,matching.map(it=>[it.row.id,seatName(it)+(hasActor(it)?' · '+who(it):' · 空席')]),
      matching.some(it=>it.row.id===prior)?prior:(matching.find(it=>!hasActor(it))??matching[0])?.row.id);
    list.hidden=!matching.length;el('actor-place-label').hidden=!matching.length;
    const recipe=kinds.get(furniture.value);
    el('actor-seat-state').textContent=recipe && !matching.length?'房内暂无「'+recipe.name+'」。':'';
    el('actor-perform').textContent=matching.length?'在此试演':'摆入并试演';
    el('actor-perform').disabled=furniture.disabled || !recipe;
    selection.refresh();
    return matching;
  }
  function drawMarker(){
    const marker=el('conflict-marker'),it=pending && items.get(pending.item);
    marker.hidden=true;
    if(!it || !scene.camera)return;
    let head;
    it.world.traverseVisible(n=>{if(!head && n.isBone && n.name.toLowerCase().replace(/\W/g,'')==='bip001head')head=n;});
    const point=(head??it.world).getWorldPosition(it.world.position.clone());
    point.y+=head?0.09:0.85;
    point.project(scene.camera);
    if(Math.abs(point.x)>1||Math.abs(point.y)>1||Math.abs(point.z)>1)return;
    marker.style.left=(point.x+1)*50+'%';marker.style.top=(1-point.y)*50+'%';marker.hidden=false;
  }
  function update(busy){
    const it=items.get(selected()),actor=cast.current(),cfg=it&&config(it);
    const selection=it?'item:'+it.row.id:actor?'actor:'+actor.id+':'+actor.model:'';
    if(selection!==lastSelection){
      pending=null;
      lastSelection=selection;
    }
    if(pending && (!it || pending.item!==it.row.id || pending.old!==token(it)))pending=null;
    el('decor-note').hidden=!it||Boolean(cfg.donor||cfg.pairedRoles||cfg.racing);
    el('seat-controls').hidden=!cfg?.donor;
    if(cfg?.donor){
      const owner=original(cfg);
      el('seat-original-name').textContent=hasActor(it)?'目前由'+who(it)+(it.row.occupant?'出演（场上演员）':'出演（家具预览角色）'):'当前空席';
      el('seat-original').textContent=owner?'预览'+owner.name+'的原版互动':'原角色暂不可用';
      el('seat-original').disabled=busy||!owner;
      el('seat-perform').disabled=busy||!el('seat-instance').value;
    }
    el('seat-playback').hidden=!it?.group;
    el('seat-toggle').disabled=busy || !it?.group;
    el('seat-toggle').textContent=it?.row.seatPaused?'继续这场互动':'暂停这场互动';
    const conflict=el('seat-conflict');
    conflict.hidden=!pending;
    if(pending){
      const next=alternate(it),name=pending.actor?modelName(pending.actor):original(cfg)?.name;
      el('conflict-text').textContent=seatName(it)+' 正由'+(who(it)??'演员')+'演出';
      el('use-other-seat').hidden=!next;
      el('use-other-seat').textContent=next?'换去空闲的'+seatName(next):'';
      el('replace-seat').textContent='结束当前演出，改由'+name+'演';
      el('replace-seat').disabled=el('use-other-seat').disabled=busy;
    }
    drawMarker();
    furniture.disabled=busy || !actor || actor.seatId!=null;
    if(actor){setUpActorPerformance(actor);actorOptions();}
    const shows=[];
    for(const v of items.values())if(hasActor(v)){
      shows.push({key:'item:'+v.row.id,title:seatName(v)+' · 原角色 '+(original(config(v))?.name??'未知')+' · 出演 '+(who(v)??'演员')});
    }
    for(const a of cast.choices()){
      if(a.seatId)continue;
      const motion=cast.performance(a.id);
      if(motion)shows.push({key:'actor:'+a.id,title:modelName(a.id)+' · 借 '+motion.sourceName+' · '+motion.clipName});
    }
    activeKey=actor?.seatId?'item:'+actor.seatId:selection;
    const current=shows.find(s=>s.key===activeKey),list=el('performance-list');
    options(list,shows.map(s=>[s.key,s.title]),activeKey);
    list.hidden=shows.length<2;el('show-performance').hidden=!current;
    el('performance-title').textContent=current?.title??'';el('performance-exit').disabled=busy;
  }
  async function perform(it,id,replace=false){
    if(id && cast.row(id)?.seatId && cast.row(id).seatId!==it?.row.id)throw Error('这位演员正在另一处演出。请先退出那场演出。');
    const cfg=it?config(it):kinds.get(furniture.value), owner=original(cfg);
    if(!id && !owner)throw Error('原班模型暂不可用。');
    if(it && hasActor(it)){
      if((id && it.row.occupant===id) || (!id && it.row.actor===owner?.id)){
        selectItem(it.row.id);setSeatPlaying(it,true);return;
      }
      if(!replace){
        selectItem(it.row.id);
        pending={item:it.row.id,actor:id,old:token(it)};
        refresh();return;
      }
    }
    const row=it?.row??{id:createLocalId(),kind:cfg.id,x:cast.row(id)?.x??0,z:cast.row(id)?.z??0,yaw:0};
    const displaced=row.occupant;
    if(id)await castSeat(it,row,id);
    else{
      const {occupant,seatTime,seatPaused,...placement}=row;
      await install({...placement,actor:owner.id});
      if(displaced)cast.setSeat(displaced,null);
    }
    if(displaced && displaced!==id)releaseManual(displaced);
    pending=null;activeKey='item:'+row.id;
    message((id?modelName(id):owner.name)+'正在演「'+cfg.name+'」。');
  }
  function request(it,id,replace=false){
    return action(async()=>{
      const previous=id && await manual(id);
      try{await perform(it,id,replace);}
      catch(error){if(previous)rollbackActor(id,previous);throw error;}
    },{actorId:id,itemId:it?.row.id});
  }
  el('seat-original').onclick=()=>request(items.get(selected()),null);
  el('seat-toggle').onclick=()=>{const it=items.get(selected());if(it?.group)setSeatPlaying(it,Boolean(it.row.seatPaused));};
  el('seat-perform').onclick=()=>{const id=el('seat-instance').value;if(id)void request(items.get(selected()),id);};
  el('seat-instance').addEventListener('change',()=>{pending=null;refresh();});
  furniture.onchange=actorOptions;
  el('actor-perform').onclick=()=>{const a=cast.current();if(a)void request(items.get(el('actor-seat').value),a.id);};
  el('use-other-seat').onclick=()=>{
    const it=items.get(pending?.item),alt=it&&alternate(it);
    if(pending&&alt)void request(alt,pending.actor);
  };
  el('replace-seat').onclick=()=>{
    const it=items.get(pending?.item);
    if(it && token(it)===pending.old)void request(it,pending.actor,true);
  };
  el('performance-list').onchange=e=>{
    const key=e.target.value,id=key.slice(key.indexOf(':')+1);
    if(key.startsWith('item:'))selectItem(id);else cast.select(id);
    activeKey=key;refresh();
  };
  el('performance-exit').onclick=async()=>{
    const key=activeKey;
    await action(async()=>{
      const id=key.slice(key.indexOf(':')+1);
      if(key.startsWith('actor:')){await manual(id);await cast.stopBorrow(id);releaseManual(id);cast.select(id);return;}
      const it=items.get(id);
      if(it){const actor=it.row.occupant;await leave(it);if(actor){releaseManual(actor);cast.select(actor);}}
    });
    if(el('show-performance').hidden){
      requestAnimationFrame(()=>{
        if([document.body,el('performance-exit')].includes(document.activeElement))el('object-select').focus();
      });
    }
  };
  stage.addEventListener('camera-change',drawMarker);
  return {update,drawMarker,original};
}
