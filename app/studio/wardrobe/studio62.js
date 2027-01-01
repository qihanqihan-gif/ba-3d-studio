// R27.69 · Keep the lab separate from the player's current outfit.
import {controls} from '/player69.js'
import {captureLook,restoreLook,eligibleMotion,motionCapability,nativeTake} from '/look.js'
import {makeTone} from '/tone65.js'
import {makeToneV2} from '/tone65_v2.js'
import {fittingKey,RULE_VERSION,FITTING_VERSION,CONTRACT_VERSION} from '/contract74.js'
import {byName,catalog,clips,methods} from '/drive.js'
import {prepare,installCurves,bridge,snapshot,at,bridgeAt,jump,edge} from '/flow.js'
const $=id=>document.getElementById(id)
const P='Formation_Pickup',W='Cafe_Walk',R='Cafe_Reaction',I='Cafe_Idle',F='Formation_Idle'
const recipes=[
 ['真里奈','真里奈','妮可（场景）',['爱丽丝',P],['未花',P]],
 ['优香','优香','静子',['梓',R],['未花',P]],
 ['莲见','莲见','伊织',['梓',W],['爱丽丝',W]],
 ['优香','花凛','静子',['星野',P],['夏',P]],
 ['静子','优香','静子',['梓',R],['梓',W]],
 ['夏（乐团）','夏（乐团）','濑名（私服）',['夏（乐团）',R],['爱丽丝',W]],
 ['濑名','濑名','伊织',['梓',W],['爱丽丝',P]],
 ['伊织','伊织','濑名',['梓',W],['爱丽丝',P]],
 ['静子','花凛','静子',['静子',R],['梓',W]],
 ['优香','花凛','静子（泳装）',['梓',W],['优香',R]],
 ['优香','优香','静子（泳装）',['梓',W],['优香',R]],
 ['优香','伊织','优香',['梓',W],['优香',R]],
 ['康娜','康娜','伊织',['梓',W],['爱丽丝',P]],
 ['花凛','花凛','花凛',['梓',W],['爱丽丝',P]],
 ['濑名','濑名（私服）','伊织',['梓',W],['爱丽丝',P]],
 ['惠','惠','御伽',['梓',W],['星野',W]]
]
const six=[['爱丽丝',P],['未花',P],['梓',R],['星野',W],['夏',I],['小春',F]]
const pickup=six.map(([d])=>[d,P])
const label=id=>catalog.get(id)?.label||'未知'
const option=(s,v)=>new Option(s,v)
const pct=n=>Number((n*100).toFixed(2))+'%'
const short=s=>s==='Formation_Pickup'?'提起':clips[s]
const waitFrame=()=>new Promise(r=>requestAnimationFrame(r))
function poseSkin(take,root,player,session,disposed,failed){
 const masks=new Map()
 const skin={root,pick:{head:take.l.ids[1],body:take.l.ids[2],dy:take.plan.dy,halo:true},take,session,locked:true,removed:false,
  mount(){
   root.traverse(o=>{if(o.isMesh){masks.set(o,o.layers.mask);o.layers.mask=0}})
   root.add(take.group)
   session.destination.scene.queueRender()
  },
  pose(){
   if(skin.removed||skin.locked||player.session!==session)return take.state
   try{const s=at(take,session.time);skin.focus?.();return s}
   catch(e){failed(e);throw e}
  },
  rebind(){throw Error('演员已变，恢复原套')},
  alignment(){return {direct:true,plan:take.plan}},
  dispose(){
   if(skin.removed)return
   skin.removed=true;take.group.removeFromParent()
   for(const [o,mask]of masks)o.layers.mask=mask
   masks.clear();take.color65?.dispose();disposed(skin);take.dispose()
  }
 }
 return skin
}
export function setup(api){
 const {player,panel,stage,state}=api
 const table=fetch('/curves.json').then(r=>r.json()).then(installCurves).catch(()=>{})
 let recipe=null,skin=null,flight=null,queue=null,selected=0,intent=null,serial=0,muting=false
 let warm=null,focus=false
 const history=[]
 // The visible clock, assembly and prop controller belong to the old session
 // until the private replacement and its checked bridge are both available.
 let preparing=null,submitted=null,toneMode='off',toneResult=null,zoom=false,toneV2=false
 let pinned=null,returnLook=null
 const lab=new URLSearchParams(location.search).get('lab')==='1'
 const shortcuts=[['爱丽丝',P],['未花',P]]
 const presetIds=recipes.map(row=>row.slice(0,3).map(byName))
 const matched=ids=>presetIds.findIndex(row=>row.every((id,i)=>id===ids[i]))
 const pair=()=>selected<0?shortcuts:recipes[selected].slice(3)
 function syncPreset(){
  const live=visible()&&skin.session===player.session?skin.take.l:null
  pick(live?matched(live.ids):-1,live?'自选搭配':'原套 · 选择试穿')
  const motion=player.session
  for(const [i,id]of ['left62','right62'].entries()){
   const [d,m]=pair()[i]
   $(id).classList.toggle('active',!!live&&byName(d)===live.ids[3]&&motion?.clip===m)
  }
  summary()
 }
 const ui=controls({lab,catalog,label,short,pair,byName,summary})
 const outfitOptions=$('manual62')
 const recallButton=$('recall61')
 function canCarry(a,d,c){
  return !!(recipe&&visible()&&a?.id===recipe.actor&&catalog.has(d?.id)&&nativeTake(clips,c)&&
   d.clips.filter(q=>nativeTake(clips,q)&&q.name===c.name).length===1)
 }
 function parkLook(){
  if(!recipe||!visible()||preparing||flight||intent||submitted||queue||state().busy||skin.session!==player.session)return false
  const l=skin.take.l
  returnLook={look:captureLook(catalog,l.ids,toneMode),source:l.ids[3],clip:player.session.clip,
    name:l.names[1]+'头 × '+l.names[2]+'身'}
  const draft=ui.values()
  restore()
  // The parked outfit already lives on the recall button. Only an actual
  // uncommitted edit should make the parts differ from the visible original.
  if(draft.some((id,i)=>id!==l.ids[i+1]))ui.keepDraft(returnLook.look.actor.id,draft)
  return true
 }
 recallButton.onclick=async()=>{
  const back=returnLook
  if(!back||state().target?.id!==back.look.actor.id||visible()||recallButton.disabled)return
  try{
   const previous=restoreLook(catalog,back.look)
   stop()
   await request(previous,back.source,back.clip,true,back.look)
  }catch(error){describe(error.message,true)}
  finally{summary()}
 }
 const toneRow=$('tone65').closest('label')
 const card=outfitOptions.parentElement
 if(!lab){
  // One person editor, followed by the independent motion source and clip.
  const tools=document.createElement('details')
  tools.id='tools61'
  tools.innerHTML='<summary>试穿工具与暂记</summary>'
  for(const el of [$('tone65v2').closest('label'),$('compare65'),$('hint65'),$('near65').parentElement,$('endChoice69'),$('pin67').closest('.memory67')])tools.append(el)
  card.insertBefore(tools,$('checks69'))
  $('head64').title='更换头部和角色语音，保留已选身体'
  $('body64').title='只换身体，保留头部、语音和动作来源'
  $('motion-source-open').setAttribute('aria-haspopup','dialog')
  card.dataset.mode='simple'
  $('edit69').hidden=true
  $('short69').hidden=true
  $('scope62').after(outfitOptions)
 }
 if(toneRow)card.insertBefore(toneRow,outfitOptions.nextElementSibling)
 $('limit69').textContent=''
 $('scope62').textContent='仅本页预览，不写入存档或 GLB。'
 $('follow62').textContent='默认跟随当前出镜角色。'

 const pin=$('pin67'),wear=$('wear67'),hint=$('look67')
 const tones={head:'身体跟头部',body:'头部跟身体',off:'原色'}
 const canWear=id=>catalog.has(id)&&!catalog.get(id).donorOnly
 function compatibility(a,s){
  if(!canWear(a.target?.id))return {eligible:false,reason:'actor',message:a.target?'当前角色暂不支持换身。':'请先选出镜角色。'}
  if(!a.active||a.busy||flight||intent||preparing||submitted||s?.target?.id!==a.target.id)
    return {eligible:false,reason:'busy',message:'当前操作完成后可试穿。'}
  return motionCapability(catalog,clips,s,a.clip,a.donor)
 }
 function alternative(a,reason){
  if(!['field','clip','empty','ambiguous'].includes(reason)||!catalog.has(a.donor?.id))return null
  const choices=(a.donor.clips||[]).filter(c=>nativeTake(clips,c))
  for(const name of [W,I,R,F,P]){
   const matches=choices.filter(c=>c.name===name)
   if(matches.length===1&&matches[0]!==a.clip)return matches[0]
  }
  return null
 }
 function updateGate(a,s,busy){
  const scope=a.target?.temporaryComposite?'此处导出当前演出。用顶部「组合」在咖啡厅和舞台添加同款底模。':'仅本页预览，不写入存档或 GLB。'
  if($('scope62').textContent!==scope)$('scope62').textContent=scope
  const cap=compatibility(a,s),alt=alternative(a,cap.reason)
  // Matching parts go through ordinary casting, not the mixed-outfit preview.
  const [head,body]=ui.values()
  const wholeDraft=!lab&&!busy&&!!head&&head===body
  const blocked=!busy&&!wholeDraft&&!cap.eligible&&cap.reason!=='actor'
  const lead=!a.target?'':a.target.temporaryComposite?'独立人物可借用动作，暂不支持再次搭配。':
   a.target?.preview96?'预览人物 · 可借用动作，未保存。':a.target?.sourceKind==='assembled'?'我的人物 · 已组装，可借用动作和导出。':
   a.target?.userOwned?'个人文件 · 可尝试借动作，不支持拆分头身。':cap.reason==='actor'?'这套角色暂不支持分开选头身。':''
  $('limit69').hidden=!lead
  if($('limit69').textContent!==lead)$('limit69').textContent=lead
  const btn=$('switchClip45')
  const parked=!!returnLook&&returnLook.look.actor.id===a.target?.id&&!visible()
  const dirty=card.dataset.dirty==='true' && !busy
  $('motionGate45').hidden=!blocked||(!dirty&&(!lab||parked))
  $('apply62').hidden=blocked||(!lab&&!dirty)
  if(!lab){
    $('scope62').hidden=true
    toneRow.hidden=!visible()
    $('tools61').hidden=!visible() && !pinned
  }
  $('support45').hidden=blocked
  if(!cap.eligible&&!wholeDraft)$('apply62').disabled=true
  if(!blocked)return
  const write=(node,v)=>{if(node.textContent!==v)node.textContent=v}
  write($('reason45'),cap.message)
  btn.hidden=!alt
  if(alt)write(btn,'切到'+(alt.name===W?'咖啡厅走路':api.clipTitle(alt)))
  write($('switchHint45'),alt?'只切动作，保留已选头身。切换后再应用。':
   cap.reason==='donor'?'请在当前动作旁更换来源。':'点「换动作」另选标准片段。')
 }
 $('switchClip45').onclick=()=>{
  const a=state(),alt=alternative(a,compatibility(a,player.session).reason)
  if(!alt||a.busy||!a.active)return
  api.chooseStudioClip(alt)
 }
 // Read-only DTO. Never return a live model, a mutable plan or gallery state as the applied look.
 function inspectOutfit(){
  const a=state(),s=player.session
  const current=a.active&&!!s&&s.target?.id===a.target?.id&&s.donor?.id===a.donor?.id&&s.clip===a.clip?.name
  const take=current&&visible()&&skin.session===s?skin.take:null
  const actor=current?s.target.id:null
  const live=current?panel.appearance({key:actor,id:actor,label:s.target.label,root:s.destination.scene.model}):null
  const ids=take?.l.ids
  const consistent=live&&(!take||(live.state==='fitted'&&live.head.id===ids[1]&&live.body.id===ids[2]))
  const cap=compatibility(a,s)
  const ref=id=>id?{id,sha256:catalog.get(id)?.sha256??null}:null
  const [head,body]=ui.values()
  const tone=take?toneMode:live?.tone||'off'
  return {version:1,scope:'studio-solo',state:consistent?live.state:'unresolved',
   actor:ref(actor),applied:consistent?{head:ref(live.head.id),body:ref(live.body.id),tone,
    toneRule:tone==='off'?null:(take?toneResult?.ruleVersion:live.toneRule)||'v1',
    accessoryRules:(take?.l.accessoryRules||[]).map(r=>({...r}))}:null,
   draft:current&&canWear(actor)?{head,body}:null,
   motion:current?{donor:s.donor.id,name:s.clip,index:a.clip?.index??null,source:a.clip?.fieldExtra?'field':a.clip?.kind??null}:null,
   compatibility:cap,alternative:alternative(a,cap.reason)?.name??null,
   capabilities:{saveFittedLook:false,exportFittedRig:false,canRequestAssembly:!!(take&&!lab&&!$('build65').disabled&&!$('build65').hidden)}}
 }
 function describe(text,error=false){
  hint.dataset.error=String(error);hint.textContent=text
 }
 function summary(){
  const s=player.session,a=state(),l=visible()&&skin.session===s?skin.take.l:null
  const busy=!!(preparing||flight||submitted||intent||a.busy||!a.active)
  const sourceControl=$('motion-source-open')
  if(sourceControl){
   sourceControl.disabled=$('donor').disabled||busy
   sourceControl.title='更换动作来源，当前出镜演员不变'
   const key=a.target?.id
   if(a.active&&!busy&&key&&key!==card.dataset.actor){
    card.dataset.actor=key
    outfitOptions.open=canWear(key)
   }
  }
  if(returnLook&&!busy&&(l||returnLook.look.actor.id!==a.target?.id))returnLook=null
  recallButton.hidden=!returnLook||!!l
  recallButton.disabled=busy
  if(returnLook){
   const caption='穿回上套 · '+returnLook.name+' · 重播'+short(returnLook.clip)
   if(recallButton.textContent!==caption)recallButton.textContent=caption
   recallButton.title=returnLook.name+' · '+label(returnLook.source)+' · '+short(returnLook.clip)+'，从头播放'
  }
  pin.disabled=busy||!l
  wear.disabled=busy||!pinned||!s
  const actorId=l?null:(s?.target?.id||a.target?.id)
  const supported=!!actorId&&catalog.has(actorId)&&!catalog.get(actorId).donorOnly
  const unsupported=!!actorId&&a.active&&!!s&&!supported
  const who=a.target?.temporaryComposite?'出镜　'+a.target.label:l?'出镜　'+l.names[0]+'　·　'+l.names[1]+'头 × '+l.names[2]+'身':
   unsupported?'出镜　'+(s?.target?.label||(catalog.has(actorId)?label(actorId):actorId))+' · 原套':
   a.active&&s?'出镜　'+s.target.label+' · 原套':a.target?'正在准备角色…':
   '点「选择角色」开始。'
  const note=a.target?.temporaryComposite?'\n泳装若藻头 × 夏身 · 独立骨架':unsupported?'\n当前角色暂不支持换身':''
  const source=l?l.names[3]:s?.donor?.label
  const motionTitle=a.clip&&s?.clip===a.clip.name?api.clipTitle(a.clip):short(s?.clip)||s?.clip||'尚未选择'
  const line=who+note+(lab&&source&&a.active&&(!unsupported||a.target?.temporaryComposite)?'\n动作　'+source+' · '+motionTitle:'')
  const next=queue?queue.steps[(queue.i+1)%queue.steps.length]:null
  const cue=preparing?'准备借'+preparing.who+' · '+short(preparing.name):
   queue?'第 '+(queue.i+1)+' / '+queue.steps.length+' 段　接着借'+next[0]+' · '+short(next[1]):l?'保留当前搭配':'先试穿一套搭配'
  for(const id of ['left62','right62','loop62','queue62','pickup62']){
   $(id).disabled=(!l&&!recipe&&!intent&&selected<0)||!!flight||!!intent||!!submitted
  }
  if($('turn68').textContent!==cue)$('turn68').textContent=cue
  for(const [id,txt] of [['loop62','两段轮播'],['queue62','轮借六人动作'],['pickup62','轮借六人的提起动作']]){
   const text=queue?.which===id?'停止轮播':txt
   if($(id).textContent!==text)$(id).textContent=text
  }
  if($('now67').textContent!==line)$('now67').textContent=line
  ui.update({a,s,l,pinned,busy,job:preparing,tone:toneMode,committing:flight||submitted||intent})
  $('build65').hidden=lab||parent===window||!document.referrer||!l||card.dataset.dirty==='true'
  $('build65').disabled=busy||!l
  updateGate(a,s,busy)
 }
 function pinnedText(){
  return '已记住　'+label(pinned.actor.id)+' 演 · '+label(pinned.head.id)+'头 × '+label(pinned.body.id)+'身 · '+tones[pinned.tone]+'\n换回时沿用当前动作，从头播放。仅本页有效。'
 }
 pin.onclick=()=>{
  summary();if(pin.disabled)return
  try{
   pinned=captureLook(catalog,skin.take.l.ids,toneMode)
   describe(pinnedText());summary()
  }catch(e){describe(e.message,true)}
 }
 wear.onclick=async()=>{
  summary();if(wear.disabled)return
  try{
   const look=pinned,r=restoreLook(catalog,look)
   const motion=eligibleMotion(catalog,clips,player.session,state().clip,state().donor)
   stop()
   describe(pinnedText())
   await request(r,motion.id,motion.name,true,look)
  }catch(e){describe(e.message,true)}
  finally{summary()}
 }
 const bar=$('bar65'), cancel=$('cancel65'), chooser=$('tone65')
 const clock=()=>performance.now()
 const compare=$('compare65'),stageCompare=$('compare65-stage'),compareButtons=[compare,stageCompare]
 function previewBase(value){
  if(value&&compare.disabled)return
  if(compare.getAttribute('aria-pressed')===String(value))return
  for(const btn of compareButtons){btn.setAttribute('aria-pressed',String(value));btn.textContent=value?'原色中':'按住看原色'}
  skin?.take?.color65?.compare(value)
  skin?.session?.destination.scene.queueRender()
 }
 function bindCompare(btn){
  btn.onpointerdown=e=>{
   if(e.button!==0||!e.isPrimary||btn.disabled)return
   btn.setPointerCapture(e.pointerId);previewBase(true)
  }
  btn.onkeydown=e=>{if(e.code==='Space'||e.code==='Enter'){e.preventDefault();previewBase(true)}}
  btn.onkeyup=btn.onpointerup=btn.onpointercancel=btn.onlostpointercapture=btn.onblur=()=>previewBase(false)
 }
 bindCompare(compare);bindCompare(stageCompare)
 window.addEventListener('blur',()=>previewBase(false))
 function paintTone(){
  previewBase(false);for(const btn of compareButtons)btn.disabled=true
  const hint=$('hint65')
  chooser.disabled=!visible()
  if(chooser.disabled)stageCompare.hidden=true
  if(chooser.disabled){chooser.value='off';toneMode='off';toneResult=null;hint.textContent='换身后可选择肤色，仅本场有效。';hint.dataset.warn='false';return}
  try{
   if(toneMode==='off'&&!skin.take.color65)toneResult={ok:true,message:'保留头和身体的原色。'}
   else{
    skin.take.color65??=(toneV2?makeToneV2(skin.take):makeTone(skin.take))
    toneResult=skin.take.color65.apply(toneMode)
   }
  }catch(err){
   skin.take.color65?.dispose();skin.take.color65=null
   toneResult={ok:false,message:'取色失败，保留原色。'+err.message}
  }
  if(!toneResult?.ok)toneMode='off'
  chooser.value=toneMode
  const canCompare=!!toneResult?.ok&&!!toneResult.changedMeshes
  for(const btn of compareButtons)btn.disabled=!canCompare
  stageCompare.hidden=!canCompare
  hint.dataset.warn=String(!toneResult?.ok)
  hint.textContent=toneResult?.message||'保留原色'
  skin.session.destination.scene.queueRender()
 }
 chooser.onchange=()=>{toneMode=chooser.value;paintTone();summary()}
const toneV2Box=$('tone65v2')
if(toneV2Box)toneV2Box.onchange=()=>{
 toneV2=!!toneV2Box.checked
 if(skin?.take?.color65){skin.take.color65.dispose();skin.take.color65=null}
 if(visible())paintTone()
 summary()
}
 const live=$('live62')
 // A long tap or a scrolled phone should still leave cancel within reach.
 const dock=()=>{
  const rect=live.parentElement.getBoundingClientRect()
  const nearby=$('cancel69').getBoundingClientRect()
  const local=!lab&&nearby.width>0&&nearby.top>=0&&nearby.bottom<=innerHeight
  live.classList.toggle('float68',!local&&live.dataset.busy==='true'&&(rect.top<0||rect.top+64>innerHeight))
 }
 window.addEventListener('scroll',dock,{passive:true})
 window.addEventListener('resize',dock)
 function showProgress(desc,title,now,total,canCancel){
  const known=Number.isFinite(total)&&total>0&&Number.isFinite(now)
  const text=desc+'　'+title+(known?' '+now+' / '+total+' 点':'')
  status('准备中',text)
  cancel.hidden=!canCancel;live.dataset.busy='true'
  bar.hidden=false
  if(known){bar.max=total;bar.value=now}else bar.removeAttribute('value')
  dock()
 }
 function progress(job,title,now,total){
  if(preparing!==job)return
  const desc=job.who+' · '+short(job.name)
  const pose=job.s.playing?'继续播放':job.cue?.held||job.endHold?'停在交接点':'保持当前姿势'
  const who=job.ids.slice(0,3).every((id,i)=>id===skin?.take.l.ids[i])?'':label(job.ids[0])+' 试穿 · '
  showProgress(who+desc,title,now,total,true)
  const hint=job.s.playing?(job.endMode?'当前动作继续播，准备好后在轮末换':'当前动作继续播，准备好后切换'):
   job.endHold||job.cue?.held?'已停在交接处，等下一段就绪':'保持当前姿势，正在准备'
  const cue=(job.rebuild&&ui.finishRound()?'换搭配时，准备好就换':hint)+(job.endMode?' · 准备较慢时顺延下轮':'')
  ui.tell('pending','准备 · '+who+desc,cue+(innerWidth<=760?' · '+title+(Number.isFinite(now)&&total>0?' '+now+' / '+total:''):''),true)
  dock()
  $('read62').textContent=(skin?.take.l.names[3]||'当前动作')+' '+pose+'　→　'+desc
 }
 function clearProgress(){
  ui.tell('');bar.hidden=true;cancel.hidden=true;live.dataset.busy='false';live.classList.remove('float68')
 }
 function releaseViewer(job){
  if(job?.native&&!job.native.reused)player._releaseDonor(job.native.viewer)
  if(job)job.native=null
 }
 function discard(job){
  if(!job)return
  job.control.abort()
  if(job.t){job.t.dispose();job.t=null}
  releaseViewer(job)
 }
 function cancelStaging(resume=true){
  const j=preparing
  preparing=null
  if(j){
   j.control.abort()
   if((j.cue?.held||j.endHold)&&resume&&j.s===player.session&&!j.s.playing&&j.wasPlaying)player.play()
   clearProgress()
  }
  if(submitted){discard(submitted);submitted=null}
 }
 cancel.onclick=()=>{if(!preparing)return;stop();syncPreset();status('已取消','保留当前人物、动作和道具。')}
 function releaseProps(s){
  if(!s?.props?.held65||player.session!==s)return
  s.props.hold65(false);s.props.apply(s.time);s.destination.scene.queueRender()
 }
 function enterSelect(id,d,prev){
  if(!prev?.take62||!intent||intent.actor!==id||intent.donor!==d){
   cancelStaging(false);intent=null
  }
 }
 function canTryDonor(a,id){
  const s=player.session
  return !!(recipe&&visible()&&!state().busy&&a?.id===recipe.actor&&catalog.has(id)&&s===skin.session&&
      Object.hasOwn(clips,s.clip)&&!s.experimental&&s.rootPosition!=='source')
 }
 function tryDonor(a,id,play){
  if(!canTryDonor(a,id))return false
  const clip=player.session.clip
  stop();void request(recipe,id,clip,play);return true
 }
 function tryClip(a,d,c){
  if(!recipe||!visible()||state().busy||a?.id!==recipe.actor||!catalog.has(d?.id)||
    !Object.hasOwn(clips,c.name)||c.kind!=='embedded'||c.fieldExtra||c.playbackUrl||
    d.clips.filter(q=>q.ready&&q.name===c.name&&q.kind==='embedded'&&!q.fieldExtra).length!==1)return false
  stop();void request(recipe,d.id,c.name,true);return true
 }
 // An auxiliary viewer has no relationship with the scene's current prop set.
 async function loadNative(job){
  const signal=job.control.signal
  try{
   const desc=await api.detail(job.ids[3]);signal.throwIfAborted()
   job.descriptor=desc
   if(!desc.ready||desc.id===job.ids[0])return
   const tmp=await player._loadDonor(desc,signal)
   if(!tmp.reused){
    if(signal.aborted)player._releaseDonor(tmp.viewer)
    else job.native=tmp
   }
  }catch(e){if(!signal.aborted)job.readError=e.message}
 }
 function intercept(session,time){
  const j=preparing
  if(!j||j.s!==session)return false
  const cue=j.cue
  if(cue&&!cue.held&&session.loops>=cue.loop&&time>=cue.time){
   player.seek(cue.time);cue.held=clock();j.endHold=true
   progress(j,'保持交接姿势，核对下一段');return true
  }
  if(!cue&&time>=session.duration&&!['Cafe_Walk','Cafe_Idle','Formation_Idle'].includes(session.clip)){
   player.seek(session.duration-1e-7);j.cue={time:session.time,held:clock()};j.endHold=true
   progress(j,'停在动作结尾，等待下一段');return true
  }
  return false
 }
 async function stageNext(r,d,name,rebuild=false){
  cancelStaging()
  const ids=[r.actor,r.head,r.body,d],s=player.session
  const ended=queue?.endSession===s
  const j=preparing={control:new AbortController(),start:clock(),s,owner:skin,ids,who:label(d),name,wasPlaying:s.playing||ended,endHold:ended}
  j.rebuild=rebuild
  j.endMode=!!(!queue&&!rebuild&&s.playing&&ui.finishRound())
  const signal=j.control.signal
  const check=()=>{signal.throwIfAborted();if(preparing!==j||skin!==j.owner||(!rebuild&&!visible())||s!==player.session)throw Error('演员已变更')}
  const report=(title,i,n)=>progress(j,title,i,n)
  report(s.playing?'正在播放上一段，准备下一段':'保留当前姿势，准备下一段')
  summary()
  try{
   let wake
   await waitFrame();check();await waitFrame();check()
   // A recalled look can replace an entirely different actor, or an original outfit.
   // Check it before dropping anything and never interpolate between different bodies.
   let start=rebuild?null:snapshot(skin.take)
   if(compatible(warm,ids,name,start)){
    const job=warm;warm=null
    const abort=()=>job.control.abort()
    signal.addEventListener('abort',abort,{once:true})
    report('核对预备动作')
    job.onProgress=report
    const ready=await job.promise
    signal.removeEventListener('abort',abort)
    if(ready){
     j.t=ready.t;j.b=ready.b;j.from=job.from;j.warmed=true
     j.descriptor=job.descriptor;j.native=job.native;job.native=null
    }
    check()
   }else cancelWarm()
   if(!j.warmed)wake=loadNative(j)
   const prefer=!rebuild&&start&&ids.slice(0,3).every((v,i)=>v===skin.take.l.ids[i])?{k:start.plan.k,neck:!!start.plan.neck,w:start.plan.w}:null
   if(!j.t)j.t=await prepare(ids,name,{signal,report,prefer})
   check()
   if(wake&&!j.native)report('核对动作和随身道具')
   await wake;check()
   if(!rebuild){
   if(!j.from){
    const sameRig=ids.slice(0,3).every((id,i)=>id===skin.take.l.ids[i])
    if(sameRig&&s.playing&&(j.endMode||(skin.take.plan.k===j.t.plan.k&&skin.take.plan.neck===j.t.plan.neck))){
     // Inspect a future pose synchronously and always restore the actual mesh before yielding.
     const current=skin.take.l.time
     const cycling=['Cafe_Walk','Cafe_Idle','Formation_Idle'].includes(s.clip)
     const when=s.time+1.06
     j.cue=j.endMode?{time:s.duration-1e-7,loop:s.loops}:cycling?{time:when%s.duration,loop:s.loops+Math.floor(when/s.duration)}:
      {time:Math.min(s.duration-1e-7,when),loop:s.loops}
     try{at(skin.take,j.cue.time);j.from=snapshot(skin.take)}finally{at(skin.take,current)}
    }else j.from=snapshot(skin.take)
    report('核对交接姿势')
    j.b=await bridge(j.t,j.from,{signal,report,chunk:10,reuse:true})
    check()
    if(j.cue&&!j.cue.held){
     report('等当前动作到交接点')
     const until=clock()+1250
     while(!j.cue.held&&s.playing&&(j.endMode||clock()<until)){await waitFrame();check()}
    }
   }
   check()
   // If a scrub or a pause changed the outgoing pose, discard the bridge, never the clip checks.
   const actual=snapshot(skin.take)
   if(!compatible(j,ids,name,actual)){
    if(s.playing){player.pause();j.cue={held:clock()}}
    j.from=actual;j.b=await bridge(j.t,j.from,{signal,report,chunk:10,reuse:true});check()
   }
   }
   j.elapsed=clock()-j.start
   j.hold=j.cue?.held?clock()-j.cue.held:0
   j.preloaded=!!j.native
   submitted=j;preparing=null;clearProgress()
   status('交接中',j.who+' · '+short(name))
   return true
  }catch(e){
   if(preparing===j){
    preparing=null;clearProgress();stop()
    if((j.cue?.held||j.endHold)&&s===player.session&&j.wasPlaying)player.play()
    syncPreset()
    const refused=ui.target(j.ids,j.name)
    status('未切换',refused+' · '+e.message+'。保留原搭配与动作。',true)
    remember({text:'未切换 · '+refused+' · '+e.message,failed:true})
   }
   discard(j);return false
  }
 }

 function cancelWarm(){
  const old=warm;warm=null
  if(!old)return
  old.control.abort();old.promise.then(x=>{x?.t.dispose();releaseViewer(old)})
 }
 function ahead(t){
  cancelWarm()
  if(!queue||!visible()||!recipe)return
  const [who,name]=queue.steps[(queue.i+1)%queue.steps.length]
  const ids=[...t.l.ids.slice(0,3),byName(who)]
  // Sample the exact cue without advancing the real player's clock or drawing the future pose.
  const time=t.l.time
  let from
  try{at(t,t.l.duration-1e-7);from=snapshot(t)}finally{at(t,time)}
  const job=warm={ids,name,from,control:new AbortController()}
  const signal=job.control.signal
  job.promise=(async()=>{
   let next
   try{
    await new Promise(r=>setTimeout(r,170));signal.throwIfAborted()
    const loading=loadNative(job)
    next=await prepare(ids,name,{signal,prefer:from?{k:from.plan.k,neck:!!from.plan.neck,w:from.plan.w}:null,report:(...args)=>job.onProgress?.(...args)})
    await table
    const b=await bridge(next,from,{signal,chunk:12,reuse:true})
    await loading
    signal.throwIfAborted()
    return {t:next,b}
   }catch(e){next?.dispose();releaseViewer(job);if(!signal.aborted)console.warn('预取未用，切换时复核',e.message);job.control.abort();return null}
  })()
 }
 function compatible(job,ids,name,start){
  // Same actor ID need not mean the same head, outfit or source pose.
  if(!job?.from||!start||name!==job.name||!ids.every((v,i)=>job.ids[i]===v)||
     !start.ids.every((v,i)=>ids[i]===v&&job.from.ids[i]===v))return false
  const a=job.from
  if(!a.plan||!start.plan||['k','neck','w','dy'].some(k=>a.plan[k]!==start.plan[k]))return false
  if(start.donor!==a.donor||start.name!==a.name||Math.abs(start.time-a.time)>1e-6||jump(start.edge,a.edge)>.001)return false
  return start.pose.length===a.pose.length&&start.pose.every((p,i)=>{
   const q=a.pose[i]
   return p.name===q.name&&p.p.distanceToSquared(q.p)<1e-12&&p.s.distanceToSquared(q.s)<1e-12&&Math.abs(1-Math.abs(p.q.dot(q.q)))<1e-6
  })
 }
 const remember=step=>{history.unshift(step);history.length=Math.min(history.length,40)
  $('log62').replaceChildren(...history.slice(0,7).map(x=>{const d=document.createElement('div');d.textContent=x.text;return d}))
 }
 const status=(label,text,warn=false)=>{
  $('live62').hidden=false;$('live62').classList.toggle('warn',warn)
  $('badge62').textContent=label;$('status62').textContent=text
  if(warn)ui.tell('warn',label,text)
  else if(label==='已取消')ui.tell('done',label,text)
  else if(label==='准备中'&&!preparing)ui.tell('pending','准备中',text)
  else if(label!=='准备中')ui.tell('')
  $('read62').textContent=text
 }
 const visible=()=>!!skin&&!skin.removed
 function stop(){
  cancelStaging();cancelWarm();queue=null
  for(const id of ['loop62','queue62','pickup62'])$(id).setAttribute('aria-pressed','false')
 }
 const halt=()=>{if(flight){discard(flight);flight=null;clearProgress()}}
 function remove(){
  if(visible()){
   const key=skin.take.l.ids[0]
   muting=true;try{panel.drop(key)}finally{muting=false}
  }
 }
 function clearButtons(){
  for(const id of ['left62','right62'])$(id).classList.remove('active')
 }
 function restore(){
  clearButtons()
  serial++;stop();halt();recipe=intent=null;releaseProps(player.session)
  zoom=false;toneMode='off'
  if(focus)$('camera').click();focus=false
  remove()
  const t=state().target
  if(t)panel.drop(t.id)
  ui.reset();clearProgress();syncPreset()
  status('原套','已恢复出镜演员的原套，动作仍由动作室播放。')
  api.renderIdentities()
 }
 function fail(error){
  clearButtons()
  const msg=error?.message||String(error)
  stop()
  clearProgress();syncPreset()
  status('原套',msg.includes('原套')?msg:msg+'，已恢复原套。',true)
  remember({text:'恢复原套 · '+msg,failed:true})
 }
 function free(old){
  if(skin!==old)return
  skin=null
  if(!muting||!flight?.keep)paintTone()
  if(!muting&&!flight){
   recipe=null;stop();syncPreset()
   if(!$('live62').classList.contains('warn'))status('原套','已恢复原套')
  }
 }
 function begin(actor,donor,clip,options,valid){
  halt()
  if(preparing)cancelStaging(false)
  const owned=intent&&intent.actor===actor.id&&intent.donor===donor.id&&intent.clip===clip?.name
  const recall=owned?intent.look:null
  if(!owned)stop()
  intent=null
  if(!recipe||recipe.actor!==actor.id){
   recipe=null
   const swap=catalog.has(actor.id)&&!catalog.get(actor.id).donorOnly
   if(actor.sourceKind==='assembled'){
    if(visible())remove()
    actor.preview96?status('预览中','可更换动作 · 不自动保存'):status('我的人物','独立底模 · 可更换动作')
    clearProgress();syncPreset()
    return null
   }
   if(actor.temporaryComposite){
    if(visible())remove()
    status('组合模型','若藻（泳装）头 × 夏身 · 可换动作')
    clearProgress();syncPreset()
    return null
   }
   if(visible()){remove();status('原套',swap?'出镜角色已改变，换身默认跟随当前角色。':'当前角色暂不支持换身。')}
   else if(!swap)status('原套','当前角色暂不支持换身。')
   clearProgress();syncPreset()
   return null
  }
  const start=visible()?snapshot(skin.take):null
  const f=flight={actor:actor.id,donor:donor.id,clip,play:options.playing!==false,control:new AbortController(),start,
    keep:!!(start&&state().target?.id===actor.id),recipe:{...recipe},valid,recall,serial:++serial}
  if(submitted){
   const job=submitted;submitted=null
   if(owned&&job.name===clip?.name&&job.ids.every((v,i)=>v===[actor.id,recipe.head,recipe.body,donor.id][i])){
    Object.assign(f,{t:job.t,b:job.b,from:job.from,native:job.native,descriptor:job.descriptor,
     warmed:job.warmed,metrics:{prepare:job.elapsed,hold:job.hold,preloaded:job.preloaded}})
   }else discard(job)
  }
  if(!start||start.ids[1]!==recipe.head||start.ids[2]!==recipe.body)toneMode='off'
  clearButtons()
  $('head62').value=recipe.head;$('body62').value=recipe.body
  if(skin)skin.locked=true
  showProgress(label(donor.id)+' · '+(short(clip?.name)||'核对动作'),f.t?'接入已检查的动作':'加载演员和动作',null,null,false)
  return f
 }
 function alive(f){return flight===f&&!f.control.signal.aborted&&f.valid()}
 function allowed(f){
  const s=player.session
  return s&&f.clip?.kind==='embedded'&&Object.hasOwn(clips,f.clip.name)&&!f.clip.fieldExtra&&!f.clip.playbackUrl&&
   !s.experimental&&s.rootPosition!=='source'&&s.info?.index===f.clip.index&&catalog.has(f.donor)&&catalog.has(f.actor)
 }
 async function finish(f){
  let t=f.t,installed=false,b=null
  f.t=null
  const committed=player.session
  const check=()=>{if(!alive(f))throw Error('已切换')}
  try{
   check()
   if(!allowed(f))throw Error('仅对已核对的待机、走路、互动、编队待机和提起启用连演')
   const session=player.session,root=session.destination.scene.model
   const {head,body}=f.recipe,ids=[f.actor,head,body,f.donor],signal=f.control.signal
   let last=0
   function report(phase,i,n){
    check()
    if(performance.now()-last>80||!n){
     showProgress(label(f.donor)+' · '+short(f.clip.name),phase,i,n,false);last=performance.now()
    }
   }
   let warmed=false,staged=false
   if(t){
    staged=true
    if(compatible({ids,name:f.clip.name,from:f.from},ids,f.clip.name,f.start)){
     b=f.b;warmed=!!f.warmed
    }else staged=false
   }else if(compatible(warm,ids,f.clip.name,f.start)){
    const job=warm;warm=null
    function cancel(){job.control.abort()}
    signal.addEventListener('abort',cancel,{once:true})
    const ready=await job.promise
    signal.removeEventListener('abort',cancel)
    if(ready){t=ready.t;b=ready.b;warmed=true};releaseViewer(job)
   }else cancelWarm()
   const prefer=f.start&&ids.slice(0,3).every((v,i)=>v===f.start.ids[i])?{k:f.start.plan.k,neck:!!f.start.plan.neck,w:f.start.plan.w}:null
   if(!t)t=await prepare(ids,f.clip.name,{signal,report,prefer})
   check()
   if(t.l.clip.index!==session.info.index||Math.abs(t.l.duration-session.duration)>.0001)throw Error('动作室与试穿片段版本不一致')
   const p=t.plan
   if(f.start&&!warmed&&!staged)b=await bridge(t,f.start,{signal,report})
   check()
   const blend=b&&!b.blocked
   let startError=null,displayed=0
   if(blend){
    bridgeAt(t,b,0)
    startError=jump(f.start.edge,edge(t))
    if(startError>.001){b.blocked='过渡起点与画面不一致，直接切换';at(t,0)}
   }
   const next=poseSkin(t,root,player,session,free,e=>{fail(e);recipe=null})
   next.focus=focusOnNeck
   muting=true
   try{panel.adopt(f.actor,next);skin=next;installed=true}finally{muting=false}
   if(f.recall)toneMode=f.recall.tone
   stage.style.visibility='';paintTone();focusOnNeck()
   clearProgress()
   if(b&&!b.blocked){
    status('衔接中','切到'+label(f.donor)+' · '+short(f.clip.name))
    const first=await waitFrame()
    check()
    for(let i=0;i<b.n;){
     const now=await waitFrame();check()
     const j=Math.max(i+1,Math.min(b.n,Math.round((now-first)*b.n/(b.seconds*1000))))
     bridgeAt(t,b,j);focusOnNeck();session.destination.scene.queueRender();i=j;displayed++
    }
   }
   check()
   at(t,0);next.locked=false;focusOnNeck()
   const scene=session.destination.scene
   // Let the final pose reach a draw before unblocking borrowed props.
   // Never force a hidden weapon on or change authored scales.
   let poseDrawn=null
   if(b&&!b.blocked&&session.props.held65&&session.props.borrowedPropMeshes().length){
    const last=scene.renderCount
    poseDrawn=false
    if(Number.isFinite(last)&&stage.modelIsVisible&&!document.hidden){
     const until=clock()+140
     scene.queueRender()
     do{await waitFrame();check();if(scene.renderCount>last){poseDrawn=true;break}}while(clock()<until)
    }
   }
   check()
   status('确认画面',label(f.donor)+' · '+short(f.clip.name))
   releaseProps(session)
   const previous=scene.renderCount
   scene.queueRender()
   let drawn=false
   if(Number.isFinite(previous)&&stage.modelIsVisible&&!document.hidden){
    const deadline=clock()+450
    while(clock()<deadline){await waitFrame();check();if(scene.renderCount>previous){drawn=true;break}}
   }
   if(f.recall&&pinned===f.recall)describe(pinnedText())
   const donor=label(f.donor),who=label(head)+'头 × '+label(body)+'身'
   const detail=methods[p.k]+' · 头侧分摊 '+pct(p.w)+(p.neck?' · 跟颈':'')+(p.dy?' · '+p.dy+' mm':'')
   const result=b?.blocked||((b?'已过渡 · ':'')+detail)
   status(b?.blocked?'直接切换':'已穿上',who+'　·　'+donor+' · '+short(f.clip.name),!!b?.blocked)
   $('read62').textContent=donor+' · '+clips[f.clip.name]+'　'+detail+'。接缝几何 '+p.count+' 点通过。'+(b&&!b.blocked?'过渡几何 '+(b.n+1)+' 点通过。':b?.blocked||'')
   remember({text:donor+' · '+clips[f.clip.name]+'　'+result,ids,clip:f.clip.name,index:t.l.clip.index,plan:p,compat:t.compat||null,
    staged,drawn,poseDrawn,usedPlan:!!t.hit,solveMs:t.solveMs,timing:f.metrics,actorRoot:root.uuid,sessionTime:session.time,warmed,displayed,from:f.start?.plan.w,startError,
    bridge:b?{stored:!!b.stored,n:b.n,before:b.before,after:b.residual,blocked:b.blocked||null,corrected:b.corrected,schedule:b.schedule}:null})
   $('head62').value=head;$('body62').value=body
   syncPreset()
   if(queue){queue.endSession=null;ahead(t)}
  }catch(e){
   if(alive(f)){remove();fail(e)}
  }finally{
   if(t&&!installed)t.dispose()
   releaseViewer(f)
   if(flight===f){releaseProps(committed);flight=null;summary()}
  }
 }
 async function request(r,d,name,play=true,look=null){
  if(state().busy&&state().active){status('请稍候','请先退出合演或完成当前导出。',true);return}
  const target=state().target?.id
  const sameLook=visible()&&skin.take.l.ids.slice(0,3).every((v,i)=>v===[r.actor,r.head,r.body][i])
  // A change of head also changes the solo actor. Check the candidate with
  // the old session still intact before committing its actor ID and voice.
  const rebuild=!sameLook&&(!!look||visible()||(!lab&&target!==r.actor))
  if(!flight&&state().active&&(rebuild||visible()&&skin.session===player.session&&target===r.actor)){
   if(!await stageNext(r,d,name,rebuild))return
   if(!submitted)return
  }else {
   cancelStaging(false)
   showProgress(label(d)+' · '+short(name),'读取演员资料',null,null,false)
  }
  if(target&&target!==r.actor){
   api.stopVoice()
   if(visible()){if(focus)$('camera').click();focus=false;remove()}
  }
  recipe=r;intent={actor:r.actor,donor:d,clip:name,look}
  const offer=submitted,own=intent
  try{await api.select(r.actor,d,name,play)}catch(e){if(intent===own)fail(e)}
  finally{
   if(offer&&submitted===offer){discard(offer);submitted=null}
   if(intent===own){
    intent=null;clearProgress();stop()
    if(!visible())recipe=null
    syncPreset()
    status('未切换','未能载入所选角色或动作，请重试。',true)
   }
  }
 }
 function pick(n,caption='自选搭配'){
  selected=n;$('presets62').value=String(n)
  if(n<0)$('presets62').selectedOptions[0].textContent=caption
  for(const [i,id]of ['left62','right62'].entries()){
   const [d,m]=pair()[i]
   $(id).textContent=d+' · '+short(m)
  }
 }
 function preset(n,slot=0){
  if(visible())syncPreset()
  else pick(n)
  const [a,h,b,...steps]=recipes[n],[d,name]=steps[slot]
  return request({actor:byName(a),head:byName(h),body:byName(b)},byName(d),name)
 }
 function toggle(which){
  if(queue?.which===which){
   const waiting=!!preparing
   stop();summary()
   status(waiting?'已取消':'已停止轮播','保留当前搭配和动作。')
   return
  }
  stop()
  if(!recipe&&selected<0)return status('请试穿','先选一套搭配，或展开下方自选头身。')
  const el=$(which),steps=which==='loop62'?pair():which==='pickup62'?pickup:six
  queue={which,steps,i:0};el.setAttribute('aria-pressed','true')
  const [d,m]=steps[0]
  const s=player.session
  // Joining a running first clip should not recreate its models, props or clock.
  if(recipe&&visible()&&skin.session===s&&s.playing&&state().active&&!state().busy&&!flight&&!intent&&
     skin.take.l.ids[3]===byName(d)&&s.clip===m&&s.duration-s.time>.12){
   summary()
   status('已接着播',d+' · '+short(m)+'　接着借'+steps[1][0]+' · '+short(steps[1][1]))
   ahead(skin.take)
   return
  }
  if(!recipe){
   const [a,h,b]=recipes[selected]
   return request({actor:byName(a),head:byName(h),body:byName(b)},byName(d),m)
  }
  return request(recipe,byName(d),m)
 }
 player.ended62=(session,time)=>{
  if(preparing)return intercept(session,time)
  if(!queue||!skin||skin.session!==session||flight||!recipe||time<session.duration||!state().active)return false
  const q=queue,prev=recipe
  player.pause();player.seek(session.duration-1e-7);q.endSession=session
  q.i=(q.i+1)%q.steps.length
  const [d,m]=q.steps[q.i]
  queueMicrotask(()=>{if(queue===q&&recipe===prev)void request(prev,byName(d),m)})
  return true
 }
 const items=[...catalog.values()].sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'))
 for(const id of ['head62','body62'])$(id).replaceChildren(...items.filter(o=>!o.donorOnly).map(o=>option(o.label,o.id)))
 $('presets62').replaceChildren(...recipes.map(([a,h,b],i)=>option((i===5?'回退 · ':'')+h+' × '+b+(a!==h?' / '+a+'演':''),i)))
 const custom=option('自选搭配','-1');custom.disabled=true;$('presets62').append(custom)
 $('presets62').onchange=()=>{stop();void preset(+$('presets62').value)}
 for(const [slot,id] of ['left62','right62'].entries())$(id).onclick=()=>{
  stop()
  if(!recipe)return selected<0?status('请试穿','先选一套搭配，或展开下方自选头身。'):void preset(selected,slot)
  const [d,m]=pair()[slot]
  void request(recipe,byName(d),m)
 }
 $('restore62').onclick=restore
 for(const id of ['loop62','queue62','pickup62'])$(id).onclick=()=>void toggle(id)
 function whole(){
  if(visible())restore()
  else {ui.reset();syncPreset()}
  returnLook=null
  $('note61').hidden=true
  summary()
 }
 $('apply62').onclick=()=>{
  const a=state().target?.id
  if(!a||!canWear(a))return status('请选角','请先选择支持试穿的角色。',true)
  const stateNow=state(),cap=compatibility(stateNow,player.session)
  const [head,body]=ui.values()
  if(!cap.eligible&&(lab||head!==body||cap.reason==='busy')){summary();return}
  if(!canWear(head)||!canWear(body))return
  if(!lab&&!stateNow.actors.some(row=>row.id===head&&row.ready))
   return status('未切换','头部没有对应的可出镜角色，保留当前搭配。',true)
  if(!lab&&head===body){
   if(head===a)return whole()
   $('target').value=head
   $('target').dispatchEvent(new Event('change',{bubbles:true}))
   return
  }
  stop();void request({actor:lab?a:head,head,body},stateNow.donor.id,stateNow.clip.name,player.session.playing)
 }
 const backToStage=()=>{if(innerWidth<=760)document.querySelector('.preview')?.scrollIntoView({behavior:'smooth',block:'start'})}
 $('full62').onclick=()=>$('camera').click()
 $('near65').onclick=()=>{
  if(!visible())return
  zoom=true;focus=true
  stage.minCameraOrbit='auto auto 0.2m';stage.minFieldOfView='5deg'
  stage.cameraOrbit='22deg 93deg 1.1m';stage.fieldOfView='31deg'
  focusOnNeck();stage.jumpCameraToGoal();backToStage()
 }
 $('wide65').onclick=()=>{$('camera').click();backToStage()}
 $('camera').addEventListener('click',()=>{focus=false;zoom=false},true)
 function focusOnNeck(){
  if(!focus||!visible()||!player.session)return
  const points=edge(skin.take),center=points.reduce((a,p)=>a.map((v,i)=>v+p[i]/points.length),[0,0,0])
  const scene=player.session.destination.scene
  const v=skin.root.position.clone().fromArray(center)
  skin.root.localToWorld(v);scene.target.worldToLocal(v);if(zoom)v.y+=.055
  stage.cameraTarget=v.toArray().map(x=>x+'m').join(' ')
 }
 $('neck62').onclick=()=>{
  if(!visible())return
  focus=true;zoom=false
  stage.minCameraOrbit='auto auto 0.2m';stage.minFieldOfView='5deg'
  stage.cameraOrbit='65deg 105deg 0.88m';stage.fieldOfView='14deg'
  focusOnNeck();stage.jumpCameraToGoal()
 }
 window.directApply62=(actor,pick)=>{
  if(pick.dy!==0||!pick.halo||!catalog.has(pick.head)||!catalog.has(pick.body)||!Object.hasOwn(clips,state().clip?.name))return false
  if(pick.head===actor.id&&pick.body===actor.id){restore();return true}
  stop();void request({actor:lab?actor.id:pick.head,head:pick.head,body:pick.body},state().donor.id,state().clip.name,player.session?.playing);return true
 }
 setInterval(summary,150)
 window.inspect62=()=>{
  const s=player.session,root=s?.destination.scene.model,meshes=[]
  root?.traverse(o=>{if(o.isMesh&&o.layers.mask&&o.visible)meshes.push(o.name)})
  return {lab,atEnd:ui.finishRound(),draft:ui.values(),pending:preparing?{ids:preparing.ids,name:preparing.name,waitingForEnd:preparing.endMode,held:!!(preparing.endHold||preparing.cue?.held),cue:preparing.cue?.time}:null,ready:state().active&&!flight&&!preparing&&!submitted&&!intent,preparing:preparing?.who,held:s?.props?.held65,props:s?.props?.inspect().visibleClones,draws:s?.destination.scene.renderCount,tone:toneResult,toneMode,toneV2,toneRule:toneResult?.ruleVersion||null,contract:{contractVersion:CONTRACT_VERSION,ruleVersion:RULE_VERSION,fittingVersion:FITTING_VERSION,key:skin?fittingKey({actor:skin.take.l.ids[0],head:skin.take.l.ids[1],body:skin.take.l.ids[2],donor:skin.take.l.ids[3]},{clip:state().clip?state().clip.name+'#'+state().clip.index:null,plan:skin.take.plan?{k:skin.take.plan.k,w:skin.take.plan.w,dy:skin.take.plan.dy,neck:!!skin.take.plan.neck}:null,ruleVersion:RULE_VERSION,fittingVersion:FITTING_VERSION}):null},queue:queue?.which||null,phase:flight||preparing||submitted||intent?'pending':visible()?'dressed':'original',
   actor:state().target?.id,donor:state().donor?.id,clip:state().clip?.name,time:s?.time,duration:s?.duration,playing:s?.playing,compatibility:compatibility(state(),s),
   pinned,current:skin?.take.l.names,plan:skin?.take.plan,pose:skin?.take.state,guards:skin?.take.guarded,
   camera:[stage.cameraTarget,stage.getFieldOfView(),stage.getCameraOrbit().radius],root:root?.uuid,attached:root?.children.filter(o=>o.userData?.sessionAppearance).length,visibleMeshes:meshes.length,
   history,status:$('status62').textContent}
 }
 // The integrated workbench owns the studio service lifetime.
 return {visible,whole,begin,finish,enterSelect,tryClip,tryDonor,inspectOutfit,canCarry,parkLook,
  canWear, hasSource:id=>catalog.has(id), canTrySource:id=>canTryDonor(state().target,id),
  failed(e){halt();releaseProps(player.session);remove();fail(e)},async start(){
   const args=new URLSearchParams(location.search)
   if(!lab&&!args.has('case')){syncPreset();return}
   const i=Math.min(recipes.length-1,Math.max(0,(Number(args.get('case'))||1)-1))
   pick(Number.isInteger(i)?i:0)
   if(lab&&args.get('run')==='pair')await toggle('loop62')
   else if(lab&&args.get('run')==='pickup'){await toggle('pickup62')}
   else if(lab&&args.get('run')==='six'){await toggle('queue62')}
   else {
    await preset(selected,args.get('take')==='2'?1:0)
    const view=args.get('view')
    if(['face','bow','seam'].includes(view)&&visible()&&!preparing&&!flight&&!queue){
     player.pause();player.seek(Math.min(view==='seam'?1.55:.2,player.session.duration*.5))
     $('near65').click()
     if(view==='seam'){stage.cameraOrbit='14deg 99deg 1.05m';stage.fieldOfView='29deg';stage.jumpCameraToGoal()}else if(view==='bow'){
      stage.cameraOrbit='-54deg 105deg 0.88m';stage.fieldOfView='17deg'
      stage.jumpCameraToGoal()
     }
     api.transport()
    }
   }
   const mode=args.get('tone')
   if(['head','body'].includes(mode)&&visible()&&!preparing&&!flight){toneMode=mode;paintTone()}
 }}
}
