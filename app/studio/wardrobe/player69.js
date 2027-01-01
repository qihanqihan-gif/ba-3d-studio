// View-only helpers for the single-actor candidate. Job ownership stays with stageNext.
const $=id=>document.getElementById(id)
const fields=['head62','body62']
const write=(id,value)=>{const node=$(id);if(node.textContent!==value)node.textContent=value}
export function controls({lab,catalog,label,short,pair,byName,summary}){
 const box=$('feedback69'), end=$('atEnd69'), manual=$('manual62')
 const values=()=>fields.map(k=>$(k).value)
 let edit=false, previousActor=null, previousMotion='', lastActive=[]
 $('reset64').onclick=()=>{
  edit=false
  fields.forEach((key,i)=>{$(key).value=lastActive[i]||''})
  summary()
  $('head64').focus({preventScroll:true})
 }
 $('lab69').hidden=$('checks69').hidden=!lab
 const ver=document.querySelector('.lab62-version')
 if(ver){ver.hidden=!lab;if(lab)ver.textContent='对照 · 71'}
 $('choose69').onclick=()=>$('open-motion-picker').click()
 $('jump69').onclick=()=>{
  manual.open=true
  manual.scrollIntoView({block:'start',behavior:'instant'})
  manual.querySelector('summary').focus({preventScroll:true})
 }
 $('edit69').onclick=()=>{
  manual.open=!manual.open
  if(manual.open)manual.scrollIntoView({block:'nearest'})
 }
 manual.addEventListener('toggle',()=>{write('edit69',manual.open?'收起搭配':'自选搭配');$('edit69').setAttribute('aria-expanded',String(manual.open))})
 $('back69').onclick=()=>$('restore62').click()
 $('cancel69').onclick=()=>$('cancel65').click()
 for(const id of fields)$(id).addEventListener('change',()=>{edit=true;summary()})
 function tell(kind,who='',details='',cancel=false){
  box.hidden=!kind;box.dataset.kind=kind
  write('next69',who);write('note69',details);$('cancel69').hidden=!cancel
 }
 function target(ids,name){
  return label(ids[1])+'头 × '+label(ids[2])+'身 · '+label(ids[3])+' · '+short(name)
 }
 function update({a,s,l,pinned,busy,job,tone,committing}){
  const actor=l?.ids[0]||a.target?.id, name=l?.names[0]||a.target?.label
  const supported=!!actor&&catalog.has(actor)&&!catalog.get(actor).donorOnly
  const isCurrent=!!(l&&pinned&&pinned.tone===tone&&['actor','head','body'].every((k,i)=>pinned[k]?.id===l.ids[i]))
  $('wear67').disabled=busy||!pinned||!s||isCurrent
  write('wear67',isCurrent?'当前即这套':'换回这套')
  $('choose69').disabled=!!(busy||!s||$('open-motion-picker').disabled)
  $('edit69').disabled=!!(busy||!supported)
  $('edit69').title=supported?'':'请先选择支持换身的出镜角色'
  if(!supported){
   if(manual.open)manual.open=false
   for(const id of fields)if($(id).value)$(id).value=''
   $('dirty69').hidden=true
  }
  manual.hidden=!supported
  $('jump69').disabled=!supported
  $('jump69').title=supported?'':'请先选择支持换身的出镜角色'
  if($('tone65v2'))$('tone65v2').disabled=!!(busy||!supported)
  $('near65').disabled=!l||busy
  $('back69').hidden=!l
  $('restore62').disabled=!l||!!committing
  $('back69').disabled=!!committing
  end.disabled=busy||!l
  const line=l?l.names[1]+'头 × '+l.names[2]+'身':name?(supported?name+' · 原套':name+' · 不支持换身'):'尚未选择出镜角色'
  write('mini69',line)
  write('actor69',name?'出镜演员 · '+name:'尚未选角')
  const motion=[s?.donor?.id,s?.clip].join('|')
  if(!busy&&a.active&&s){
   if(previousActor!==actor){previousActor=actor;previousMotion='';edit=false}
   if(!l&&supported&&motion!==previousMotion&&!edit){
    $('head62').value=$('body62').value=actor
   }
   previousMotion=l?'':motion
  }
  const draft=values()
  const active=l?[l.ids[1],l.ids[2]]:[actor,actor]
  const changed=draft.some((v,i)=>v!==active[i])
  if(!busy&&!changed)edit=false
  const dirty=!!(supported&&changed)
  lastActive=active
  $('reset64').hidden=!dirty||busy
  $('origin64').hidden=!l
  $('whole64').hidden=!actor||supported
  if(actor&&!supported)write('whole64',name)
  for(const [i,key] of ['head64','body64'].entries()){
   const button=$(key),field=$(fields[i])
   button.disabled=!!busy||!supported
   button.dataset.changed=String(draft[i]!==active[i])
   if(supported)window.baGallery.display(field,button,'请选择')
  }
  $('identity-target').disabled=$('target').disabled||!!(job||committing||a.busy)
  write('restore62','恢复原套')
  $('restore62').title='恢复'+name+'的原套，保留动作来源'
  $('restore62').setAttribute('aria-label','恢复'+name+'的原套')
  $('outfit69').dataset.ready=String(!!actor)
  $('outfit69').dataset.fitted=String(!!l)
  $('outfit69').dataset.dirty=String(dirty)
  $('dirty69').hidden=!dirty
  write('dirty69',job&&job.ids[1]===draft[0]&&job.ids[2]===draft[1]?'准备中':'未应用')
  write('apply62',busy?'正在准备…':draft[0]===draft[1]?'使用整套':draft[0]===actor?'预览换装':'预览换人换装')
  $('apply62').disabled=busy||!supported||draft.some(v=>!v)
  for(const id of fields)$(id).disabled=busy||!supported
  for(const [i,id] of ['left62','right62'].entries()){
   const [d,m]=pair()[i]
   $(id).classList.toggle('wait69',!!job&&byName(d)===job.ids[3]&&m===job.name)
  }
 }
 function keepDraft(actor,draft){
  previousActor=actor;previousMotion='';edit=true
  fields.forEach((k,i)=>{$(k).value=draft[i]})
 }
 return {tell,target,update,values,keepDraft,reset:()=>{edit=false;previousActor=null;previousMotion=''},finishRound:()=>end.checked}
}
