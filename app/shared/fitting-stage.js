// One owner per scene, one live skin per cast instance. Never write a
// recipe to an actor, its save data, or its cached source model.
import {captureActor} from './fitting-drive.js'
import {availableSamples} from '/fitting-data.js'
const element=(tag,cls,text='')=>{
 const el=document.createElement(tag)
 el.className=cls;el.textContent=text
 if(tag==='button')el.type='button'
 return el
}
function makeDialog(){
 const dialog=element('dialog','fit-dialog'),top=element('header','')
 const title=element('h2','','换身试穿'),scope=element('small',''),close=element('button','','关闭')
 dialog.setAttribute('aria-label','换身试穿')
 close.onclick=()=>dialog.close()
 top.append(title,scope,close);dialog.append(top);document.body.append(dialog)
 return (url,label)=>{
  title.textContent=label
  scope.textContent=url.includes('actor=')?'仅本场 · 不存档、不写入 GLB':'仅看示例 · 不应用'
  const iframe=element('iframe','');iframe.title=label
  iframe.onload=()=>iframe.contentDocument?.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&!e.defaultPrevented&&!iframe.contentDocument?.querySelector('dialog[open]')){
    e.preventDefault();dialog.close()
   }
  })
  iframe.src=url;dialog.append(iframe)
  dialog.addEventListener('close',()=>iframe.remove(),{once:true})
  dialog.showModal()
  return {dialog,iframe}
 }
}
function same(actor,other){
 return actor && other && actor.key===other.key && actor.id===other.id && actor.root===other.root
}
export function createFittingPanel({host,scene,current,openPreview,mobileAnchor,shortcut,quickDetail,changed=()=>{},busy=()=>false}){
 const studio=!!openPreview
 // Move the same control next to the small-screen viewer; keep a single
 // preview owner even when the player turns the device mid-dialog.
 const small=matchMedia('(max-width:760px)')
 const compactTools=quickDetail&&matchMedia('(max-width:720px)')
 compactTools?.addEventListener('change',()=>refresh())
 const home=document.createComment('fitting entry')
 if(mobileAnchor){host.before(home);small.addEventListener('change',()=>refresh())}
 if(!studio){
  // Keep the original actor resolver, including its seat and mobile controls.
  const dock103=()=>{
   const dest=document.getElementById('wear103')
   if(!dest)return
   dest.append(home,host)
   if(mobileAnchor&&small.matches)refresh()
  }
  if(document.getElementById('wear103'))queueMicrotask(dock103)
  else window.addEventListener('wear-ready103',()=>queueMicrotask(dock103),{once:true})
 }
 if(shortcut)shortcut.onclick=()=>startPreview(current,shortcut)
 const sheet=element('link','');sheet.rel='stylesheet';sheet.href='/fitting-stage.css'
 document.head.append(sheet)
 const open=openPreview||makeDialog(),live=new Map(),slots=new Set()
 const entry=element('button','fit-open','换身试穿'),badge=element('span',''),back=element('button','fit-back','恢复原套')
 const detail=element('div','fit-detail'),description=element('span',''),note=element('small','fit-result')
 const scope=element('small','fit-scope',scene==='动作室'
  ?'本场支持：换身 · 实验肤色 · 看脸和领口（仅本场生效，不写入存档或 GLB）'
  :'只改当前角色的本场外观，不写入存档或 GLB。')
 if(studio){entry.id='open-fitting';badge.id='fitting-count'}
 entry.setAttribute('aria-haspopup','dialog')
 entry.append(badge);detail.append(description,back);host.classList.add('fit-panel')
 host.replaceChildren(entry,scope,detail,note)
 let catalog=null,context=null,error='',previousKey=null
 const ready=availableSamples().then(rows=>{catalog=new Map(rows.map(m=>[m.id,m]));refresh()})
  .catch(()=>{error='读取试穿清单失败，请刷新后重试';refresh()})
 function redraw(root){
  for(let node=root;node;node=node.parent)if(node.queueRender){node.queueRender();break}
  changed()
 }
 function remove(key){
  const old=live.get(key)
  if(old){live.delete(key);old.dispose();redraw(old.root)}
 }
 function drop(key){
  if(context?.actor?.key===key){context.controller.abort();context.dialog.close()}
  remove(key)
  refresh()
 }
 // Instance labels belong to the controls only. Keep role, voice and saved names unchanged.
 function suffix(key,id){
  const pick=live.get(key)?.pick
  if(!pick||!catalog)return ''
  const head=pick.head===id?'':' · 头部 '+catalog.get(pick.head).label
  return head+(pick.body===id?'':' · 穿'+catalog.get(pick.body).label)
 }
 function status(actor,skin){
  const issue=skin?.issue||error
  if(note.textContent!==issue)note.textContent=issue
  note.hidden=!issue
  const title=actor?.clip||''
  if(note.title!==title)note.title=title
 }
 function rebind(key,root){
  const skin=live.get(key)
  if(!skin || skin.root===root)return
  try{skin.rebind(root);redraw(root)}
  catch{remove(key);error='动作骨架已更换，已恢复原套'}
 }
 // A self-contained performance casts its own actors. It shares the same
 // dialog, validation and clock as free actors, without changing selection.
 function bindSlot(line,resolve){
  const trigger=element('button','fit-slot','换身试穿')
  const detail=element('div','fit-detail'),text=element('span',''),undo=element('button','fit-back','恢复原套')
  detail.append(text,undo)
  trigger.hidden=detail.hidden=true
  trigger.setAttribute('aria-haspopup','dialog')
  trigger.onclick=()=>startPreview(resolve,trigger)
  undo.onclick=()=>{const a=resolve();if(a){drop(a.key);trigger.focus({preventScroll:true})}}
  const outfit=element('div','seat-outfit')
  outfit.append(trigger,detail);line.append(outfit)
  function update(){
   if(!line.isConnected){slots.delete(update);return}
   const a=resolve(),skin=a&&live.get(a.key)
   const seat=line.querySelector('[data-seat-name]')
   if(seat&&a)seat.textContent=seat.dataset.seatName+suffix(a.key,a.id)
   const can=catalog?.has(a?.id)
   trigger.hidden=!a?.root||!catalog||catalog.size<2
   outfit.hidden=trigger.hidden
   detail.hidden=trigger.hidden||!skin
   if(trigger.hidden)return
   trigger.textContent=skin?'再试一套':can?'换身试穿':'尚未核对 · 看试穿示例'
   trigger.setAttribute('aria-label',a.label+' · '+trigger.textContent)
   if(skin){
    const {head,body}=skin.pick
    text.textContent=(a.id===head?'':catalog.get(head).label+'的头 · ')+'当前穿 '+catalog.get(body).label+' · 不存档'+(skin.issue?' · '+skin.issue:'')
   }
  }
  slots.add(update);update()
 }
 function refresh(){
  for(const update of slots)update()
  const actor=current()
  if(studio && previousKey && actor && actor.key!==previousKey)remove(previousKey)
  if(actor)previousKey=actor.key
  let skin=actor&&live.get(actor.key)
  if(skin && skin.root!==actor.root){rebind(actor.key,actor.root);skin=live.get(actor.key)}
  const can=!!actor?.root&&catalog?.has(actor.id)
  const enough=catalog?.size>=2
  host.hidden=!studio&&!actor&&!skin
  if(mobileAnchor){
   if(small.matches&&actor){if(host.parentNode!==mobileAnchor)mobileAnchor.append(host)}
   else if(host.previousSibling!==home)home.after(host)
  }
  if(shortcut){
   shortcut.hidden=!actor||!enough||!can
   shortcut.textContent=skin?'再试一套':can?'换身试穿':'试穿示例'
  }
  entry.disabled=!enough||(!studio&&!can)
  const hint=!catalog?(error?'清单读取失败':'核对中…'):!enough?'请先连接角色基础包':
    can?(skin?'再试一套':'选头部和身体'):(actor?'此造型未核对 · 看示例':'示例预览')
  badge.textContent=hint
  entry.firstChild.textContent=actor?.ordinal&&!skin?actor.ordinal+' 号 · '+actor.label+' · 换身试穿':'换身试穿'
  back.textContent=actor?.ordinal?'恢复 '+actor.ordinal+' 号原套':'恢复原套'
  entry.title=!enough?hint:can?'先试穿，确认后应用到当前演员':'选角时勾选「只看可试穿」。当前仅浏览示例，不替换演员。'
  if(!studio){
   entry.firstChild.textContent=skin?'重新试穿':'给当前人物试穿'
   badge.textContent=can?(actor.ordinal?actor.ordinal+' 号 · ':'')+actor.label:(!enough?'正在核对':'该造型暂不支持')
   scope.textContent=can?'只改这位的外观和肤色，离开场景后还原。':'本场试穿仅适用于支持的整套角色。'
   entry.title=can?'打开试穿，调整外观或肤色':scope.textContent
  }
  detail.hidden=!skin
  // The collapsed stage has one status and one undo, shared with its inspector.
  if(quickDetail){
   const compact=compactTools.matches&&document.body.dataset.tools!=='open'
   const destination=skin&&compact?quickDetail:host
   if(detail.parentNode!==destination)destination.append(detail,note)
   const scopeDest=compact&&actor?quickDetail:host
   if(scope.parentNode!==scopeDest){
    if(scopeDest===quickDetail)quickDetail.append(scope)
    else host.insertBefore(scope,entry.nextSibling)
   }
  }else if(scope.parentNode!==host)host.insertBefore(scope,entry.nextSibling)
  if(skin){
   const {head,body}=skin.pick
   const who=actor.ordinal?actor.ordinal+' 号 · '+actor.label+' · ':''
   description.textContent=who+(actor.id===head?'':catalog.get(head).label+'的头 · ')+'当前穿 '+catalog.get(body).label+' · 不存档'
  }
  status(actor,skin)
 }
 function tick(){
  if(!live.size)return
  for(const [key,skin] of live){
   try{
    const seam=skin.pose()
    const msg=seam.joined?'':'此动作领口约差 '+seam.after.toFixed(1)+' mm，可微调或换动作'
    if(skin.issue!==msg){
     skin.issue=msg
     const actor=current()
     if(actor?.key===key)status(actor,skin)
     else for(const update of slots)update()
    }
   }catch(e){
    remove(key);error='姿态无法跟随，已恢复原套';refresh()
   }
  }
 }
 back.onclick=()=>{const actor=current();if(actor){error='';drop(actor.key)}}
 entry.onclick=()=>startPreview(current,entry)
 async function startPreview(resolve,trigger){
  await ready
  if(context||busy()||!catalog||catalog.size<2)return
  const who=resolve()
  const actor=who?.root && catalog.has(who.id)?who:null
  const params=new URLSearchParams({scene,room:studio?'0':'1'})
  if(actor){
   params.set('actor',actor.id)
   if(actor.ordinal)params.set('ordinal',String(actor.ordinal))
   const pick=live.get(actor.key)?.pick
   if(pick)for(const [k,v] of Object.entries(pick))params.set(k,k==='halo'?String(Number(v)):String(v))
  }else if(who?.label)params.set('exampleFor',who.label)
  else if(!studio)return
  const view=open('/fitting.html?'+params,(actor?(actor.ordinal?actor.ordinal+' 号 · ':'')+actor.label+' · 换身试穿':'换身试穿 · 示例'))
  const own=context={...view,actor,resolve,controller:new AbortController(),snapshot:actor?captureActor(actor):null}
  own.dialog.addEventListener('close',()=>{
   own.controller.abort()
   if(context===own)context=null
   ;(trigger.checkVisibility()?trigger:entry).focus({preventScroll:true})
  },{once:true})
 }
 function active(own,source){
  return !!own?.actor && own===context && own.dialog.open && own.iframe.contentWindow===source &&
    !own.controller.signal.aborted && same(own.actor,own.resolve())
 }
 window.fittingSnapshot87=(source,refresh=false)=>{
  const own=context
  if(!active(own,source))throw Error('选中演员已变化，请重新打开试穿')
  if(refresh)own.snapshot=captureActor(own.resolve())
  return own.snapshot
 }
 window.applyFitting84=async(source,{head,body,dy,halo,tone='off',toneRule='v1'})=>{
  const own=context, actor=own?.actor
  const valid=()=>active(own,source)
  if(!valid()||own.applying)throw Error('选中演员已变化，请重新打开试穿')
  if(!catalog.has(head)||!catalog.has(body)||!Number.isInteger(dy)||Math.abs(dy)>15||typeof halo!=='boolean'||!['off','head','body'].includes(tone)||!['v1','v2'].includes(toneRule))throw Error('请检查造型和微调值')
  const pick={head,body,dy,halo,tone,toneRule}
  if(studio&&tone==='off'&&window.directApply62?.(actor,pick)){own.dialog.close();return}
  let next=null
  own.applying=true
  try{
   if(head!==actor.id || body!==actor.id || dy!==0 || !halo || tone!=='off'){
    const {buildAppearance}=await import('/shared/fitting-live.js')
    next=await buildAppearance(actor,pick,catalog,own.controller.signal)
    if(!valid())throw Error('当前演员已变化')
    const first=next.pose()
    if(!first.joined)throw Error('当前场内动作领口未贴合，请微调高度或更换动作。')
   }
   if(!valid())throw Error('当前演员已变化')
   remove(actor.key)
   if(next){next.mount();live.set(actor.key,next);next=null}
   error='';refresh();redraw(actor.root);own.dialog.close()
  }finally{next?.dispose();own.applying=false}
 }
 refresh()
 window.addEventListener('pagehide',e=>{if(!e.persisted){context?.controller.abort();for(const k of live.keys())remove(k)}})
 const attached=(skin,root)=>!!root&&root===skin.root&&root.children.some(n=>n.userData?.sessionAppearance)
 return {adopt(key,skin){
   remove(key)
   if(skin){skin.mount();live.set(key,skin)}
   error='';refresh();changed()
  },suffix,headSource:key=>live.get(key)?.pick.head,refresh,tick,drop,rebind,bindSlot,hasChanges:()=>live.size>0,
  // Read the applied instance only. A preview in the dialog does not count.
  appearance({key,id,label,root}){
   const skin=live.get(key)
   if(!skin)return {state:'original',head:{id,label},body:{id,label}}
   if(!attached(skin,root))return null
   const part=id=>({id,label:catalog?.get(id)?.label??null})
   return {state:'fitted',head:part(skin.pick.head),body:part(skin.pick.body),tone:skin.pick.tone||'off',toneRule:skin.pick.toneRule||'v1',issue:skin.issue||null}
  },
  inspect(key,root){
   const skin=live.get(key)
   return skin?{...skin.pick,alignment:skin.alignment(),attached:attached(skin,root),toneMode:skin.tone?.mode||'off',toneRule:skin.tone?.rule||skin.pick.toneRule||'v1',toneResult:skin.toneResult||null,issue:skin.issue||''}:null
  }}
}
