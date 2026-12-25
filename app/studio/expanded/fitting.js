// Fitting runs in the studio's temporary preview dialog. Original actors are never modified.
import * as T from 'three'
import {OrbitControls} from '/studio/ex/vendor/controls/OrbitControls.js'
import {GLTFLoader} from '/studio/ex/vendor/loaders/GLTFLoader.js'
import {availableSamples} from './fitting-data.js'
import {bindHead,poseHead} from './fitting-parts.js'
import {bindDrive,drive,actorMeshes} from '/shared/fitting-drive.js'
import {baseline,compare} from './fitting-height.js'
import {suggest,assembly,placeSeam} from './fitting-neck.js'

const $=id=>document.getElementById(id), viewport=$('canvas')
let samples=[]
const params=new URLSearchParams(location.search)
const actorId=params.get('actor')
const sceneName=params.get('scene')||'本场'
const embedded=Boolean(actorId && window.parent!==window)
const captured='scene-snapshot'
let canApply=false,applying=false
const inputs=['recapture','back-to-scene','swap','restore','offset','auto','time','play','pose','halo','pair','zoom','front','side']
let scene,camera,controls,renderer,live,serial=0,playing=false,visible=true,last=0,raf=0,side=false
const vec=()=>new T.Vector3()
const warning=text=>{ $('empty').hidden=false; $('empty').textContent=text }
const lock=on=>inputs.forEach(k=>$(k).disabled=on)
const check=(ok,message)=>{if(!ok)throw Error(message)}
function dispose(root,images=false){
 const seen=new Set()
 const free=x=>{if(x&&!seen.has(x)){seen.add(x);x.dispose?.()}}
 root?.traverse(o=>{
  free(o.geometry);free(o.skeleton)
  for(const mat of [].concat(o.material||[])){
   if(images)for(const map of Object.values(mat))if(map?.isTexture){
    if(!seen.has(map))map.image?.close?.()
    free(map)
   }
   free(mat)
  }
 })
}
function release(unit){
 if(!unit)return
 unit.rig.mouth.reset()
 unit.mixer.stopAllAction()
 unit.mixer.uncacheRoot(unit.source.scene)
 dispose(unit.rig.base);dispose(unit.rig.top);dispose(unit.source.scene,true)
}
function clear(){
 play(false)
 if(!live)return
 const old=live;live=null
 scene.remove(old.original,old.combo.group)
 if(old.actorView)scene.remove(old.actorView)
 dispose(old.combo.group)
 for(const unit of new Set([old.a,old.b,old.ref]))release(unit)
}
async function load(id){
 const m=samples.find(row=>row.id===id)
 check(m,'尚未核对这个造型，保留原装。')
 const response=await fetch('/expanded/fitting-source/'+encodeURIComponent(m.id),{cache:'no-store'})
 if(response.headers.get('x-fitting-degraded'))throw Error(m.label+'的模型版本与记录不一致（旧 SHA），本次未应用；请刷新造型清单后重试。')
 check(response.status!==409,m.label+'的模型版本不同，已保留原套。')
 check(response.ok,'找不到'+m.label+'，请检查角色基础包。')
 const data=await response.arrayBuffer()
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('')
 check(sha===m.sha256,m.label+'的模型版本已更新（旧 SHA），本次未应用；请刷新造型清单后重试。')
 const source=await new GLTFLoader().parseAsync(data,'')
 try{
  const info=await bindHead(source,m)
  check(!info.reason,info.reason)
  const rig=await poseHead(source,m,info)
  const mixer=new T.AnimationMixer(source.scene)
  return {m,source,gltf:source,rig,mixer}
 }catch(error){dispose(source.scene,true);throw error}
}
function initView(){
 scene=new T.Scene();camera=new T.OrthographicCamera(-1,1,1,-1,.005,100)
 renderer=new T.WebGLRenderer({alpha:true,antialias:true})
 renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1))
 viewport.prepend(renderer.domElement)
 const sun=new T.DirectionalLight(0xffffff,.71)
 sun.position.set(-2,5,3)
 scene.add(new T.AmbientLight(0xffffff,2.5),sun)
 controls=new OrbitControls(camera,renderer.domElement)
 controls.minZoom=.4;controls.maxZoom=7
 controls.addEventListener('change',draw)
 new ResizeObserver(frame).observe(viewport)
}
function draw(){
 if(!live||!visible)return
 const w=viewport.clientWidth,h=viewport.clientHeight
 const panels=$('equalize').checked?[live.actorView,live.combo.group]:
  $('pair').checked?[live.original,live.combo.group]:[live.combo.group]
 renderer.setScissorTest(true)
 panels.forEach((group,i)=>{
  const x=Math.floor(i*w/panels.length),width=Math.floor((i+1)*w/panels.length)-x
  renderer.setViewport(x,0,width,h);renderer.setScissor(x,0,width,h)
  group.visible=true;renderer.render(scene,camera);group.visible=false
 })
 renderer.setScissorTest(false)
}
function frame(){
 if(!live)return
 const w=viewport.clientWidth,h=viewport.clientHeight
 if(!w||!h)return
 const {b,a,combo}=live,matching=$('equalize').checked
 const original=matching?live.actorView:live.original
 const close=$('zoom').ariaPressed==='true',pair=matching||$('pair').checked
 $('tags').replaceChildren(...(matching?['原套 · '+live.ref.m.label,'等高 · 穿'+b.m.label]:pair?['原装 · '+b.m.label,'试穿 · '+a.m.label+'的头部']:['试穿 · '+a.m.label+'的头部']).map(txt=>{
  const el=document.createElement('span');el.textContent=txt;return el
 }))
 const aspect=w/h/(pair?2:1),box=new T.Box3(),p=vec()
 for(const obj of [combo.group,original]){
  obj.updateMatrixWorld(true)
  obj.traverse(o=>{
   if(!o.isMesh)return
   const attr=o.geometry.attributes.position
   for(const i of o.geometry.index.array)box.expandByPoint(p.fromBufferAttribute(attr,i).applyMatrix4(o.matrixWorld))
  })
 }
 const center=box.getCenter(vec()),size=box.getSize(vec())
 if(close)center.copy(b.rig.neck).add(vec().set(0,.025,0))
 const height=close?Math.max(.30,.23/aspect):Math.max(size.y*1.34,Math.max(size.x,size.z)*1.14/aspect)
 camera.left=-height*aspect/2;camera.right=-camera.left
 camera.top=height/2;camera.bottom=-camera.top
 camera.zoom=1;camera.updateProjectionMatrix()
 renderer.setSize(w,h)
 camera.position.copy(center).addScaledVector(new T.Vector3(...(side?[1,0,0]:[0,0,1])),4)
 controls.target.copy(center);controls.update();draw()
}
function play(on){
 playing=!!on&&!!live&&!live.frozen&&!!live.b.length
 $('play').textContent=playing?'暂停':'播放'
 cancelAnimationFrame(raf)
 last=0
 if(playing&&visible&&!document.hidden)raf=requestAnimationFrame(update)
}
function update(now){
 if(!live||!playing||!visible||document.hidden)return
 if(!last||now-last>=1000/32){
  const dt=last?Math.min((now-last)/1000,.20):0
  last=now
  sample((live.seconds+dt)%live.duration)
 }
 raf=requestAnimationFrame(update)
}
const pairLabel=$('pair-label'),equalize=$('equalize'),scaleNote=$('scale-note'),factorLabel=$('factor')
function resetScale(){
 equalize.checked=false
 equalize.disabled=true
 factorLabel.value=''
 $('pair').disabled=!live
 pairLabel.textContent='并排看身体原装'
 scaleNote.textContent=''
 if(live){
  live.combo.group.position.set(0,0,0)
  live.combo.group.scale.setScalar(1)
 }
}
function sizing(){
 if(!canApply)return
 if(!live.frozen){
  if(!equalize.disabled||!scaleNote.textContent){
   resetScale()
   scaleNote.textContent=live.baseline?.reason||'切回场内站立定格后可比高。'
  }
  return
 }
 const {combo}=live
 let result=live.baseline
 if(!result||!live.links)result={reason:'场内姿势不可用。'}
 else if(!result.reason&&!live.seam.joined)result={reason:'请先让当前姿势的领口贴合。'}
 else if(!result.reason){
  try{result=compare(result,combo)}catch{result={reason:'未能核对头顶与鞋底。'}}
 }
 if(result.reason){
  const was=equalize.checked
  resetScale();scaleNote.textContent=result.reason
  if(was)frame()
  return
 }
 const {position,factor}=result
 equalize.disabled=false
 $('pair').disabled=equalize.checked
 pairLabel.textContent=equalize.checked?'并排看演员原套':'并排看身体原装'
 factorLabel.value='×'+factor.toFixed(3)
 combo.group.scale.setScalar(equalize.checked?factor:1)
 if(equalize.checked)combo.group.position.copy(position)
 else combo.group.position.set(0,0,0)
 scaleNote.textContent=equalize.checked?'仅预览 · 含头发，不含光环。返回原比例后可应用。':'仅预览 · 从鞋底量到发顶，含头等比缩放。'
}
function sample(seconds){
 const {a,b,combo,fit,duration}=live
 live.seconds=seconds
 if(!live.frozen)for(const unit of new Set([a,b])){
  // Both clips use normalized phase. Only the body's head anchor sets global motion.
  unit.mixer.setTime(Math.min(seconds/duration,1-1e-7)*unit.length)
  unit.rig.update()
  unit.rig.ownMouth()
 }
 const dy=Number($('offset').value)
 $('height').value=(dy>0?'+':'')+dy+' mm'
 for(const obj of combo.face.children)if(obj.userData.part==='halo')obj.visible=$('halo').checked
 // A low-confidence height estimate can still close at zero. Check every
 // sampled pose with the same distance, triangle and residual guards.
 const seam=placeSeam(combo,a.rig,b.rig,dy)
 live.seam=seam
 viewport.dataset.joined=String(seam.joined)
 if(Number.isFinite(seam.after))viewport.dataset.gap=String(seam.after)
 else delete viewport.dataset.gap
 const warn=!!fit.reason||!!fit.uncertain||!seam.joined||(live.frozen&&!live.links)
 const gap=Number.isFinite(seam.after)?'领口约差 '+seam.after.toFixed(1)+' mm':'领口未贴合'
 const state=live.frozen&&!live.links?'静态参考 · 场内姿势未核对':!seam.joined?gap+(fit.uncertain?' · 建议高度不确定（已按 0 mm 试装，请检查侧面后手动微调）':seam.after>10?' · 微调上限 ±10 mm，建议换动作或身体':' · 可微调 ±10 mm 或换动作'):
  (fit.reason||fit.uncertain)?'当前已贴合 · 建议高度不确定，已按 0 mm 试装，请检查侧面后手动微调':a===b&&dy===0?'原套 · 已对齐':'当前已贴合 · 可转到侧面检查'
 sizing()
 report(seam,dy)
 if($('state').textContent!==state)$('state').textContent=state
 $('state').classList.toggle('warn',warn)
 if($('measure').parentElement.open||!playing)$('measure').textContent=Number.isFinite(seam.after)
    ? '头侧 '+a.rig.profile.points.length+' 点、身体侧 '+b.rig.profile.points.length+' 点。此刻最大距离 '+seam.before.toFixed(2)+' → '+seam.after.toFixed(2)+' mm。'+(seam.reason||'仅测领口，其他部位请看画面。')
    : seam.reason||'暂无可用接缝数据。'
 $('clock').value=seconds.toFixed(2)+' 秒'
 $('time').value=Math.round(seconds/duration*1000)
 draw()
}
function report(seam,dy){
 const result=$('scene-result'),stage=live.frozen?(live.links?seam:null):live.probes?.get(dy)
 const blocked=canApply&&(!stage?.joined||!Number.isFinite(stage.after))
 const show=text=>{if(result.textContent!==text)result.textContent=text}
 $('scene-check').hidden=!canApply||live.frozen
 $('scene-check').classList.toggle('warn',!!blocked)
 if(canApply){
  if(blocked)show(stage?'场内未贴合'+(Number.isFinite(stage.after)?' · '+stage.after.toFixed(1)+' mm':''):'场内姿势待更新')
  else show('场内快照已贴合')
 }
 let help=''
 if(blocked&&live.frozen&&live.probes){
  const nearby=[...live.probes].filter(([,r])=>r.joined).sort(([a],[b])=>Math.abs(a-dy)-Math.abs(b-dy))
  help=nearby.length?'本帧可试 '+nearby[0][0]+' mm':'±10 mm 内未找到贴合值'
 }
 const tip=equalize.checked?'等高仅供对照，应用时保留原比例。':blocked&&!live.frozen?'标准动作仅供对照，请切回场内姿势检查':blocked?(live.problem||('场内领口未贴合'+(Number.isFinite(stage?.after)?' · 约差 '+stage.after.toFixed(1)+' mm':'')+'。'+help)):
  !seam.joined?'此标准动作未贴合。点「看场内姿势」后可按定格应用。':
  live.frozen?'场内快照已贴合。应用时复核，原套道具可能隐藏':'应用时按场内动作复核，原套道具可能隐藏'
 if($('apply-tip').textContent!==tip)$('apply-tip').textContent=tip
 $('apply-row').classList.toggle('blocked',!!blocked)
 $('apply-fitting').textContent=equalize.checked?'返回原比例':'应用到本场'
 $('apply-fitting').disabled=applying||!canApply||blocked||!seam.joined
 if(canApply){
  viewport.dataset.sceneJoined=String(!blocked)
  if(Number.isFinite(stage?.after))viewport.dataset.sceneGap=String(stage.after)
  else delete viewport.dataset.sceneGap
 }
}
// Stop the mixer before switching motion sources. It restores its saved bind
// values. Then restore any extra local transforms written by the frozen pose.
function neutral(){
 for(const unit of new Set([live.a,live.b]))unit.mixer.stopAllAction()
 for(const {to,position,quaternion,scale} of live.rest||[]){
  to.position.copy(position);to.quaternion.copy(quaternion);to.scale.copy(scale)
 }
}
function readScene(refresh=false){
 neutral()
 const {ref,a,b,combo}=live
 live.links=null;live.lip=null;live.probes=null;live.problem='';live.baseline=null;live.clip='';live.clipLabel=''
 try{
  const snap=window.parent.fittingSnapshot87(window,refresh)
  check(snap.id===ref.m.id,'请重新打开当前演员')
  actorMeshes(ref.source.scene,snap.meshes)
  const links=bindDrive(ref,a,b,snap.nodes)
  if(ref!==a&&ref!==b)links.push(...bindDrive(ref,ref,ref,snap.nodes))
  live.rest=links.map(({to})=>({to,position:to.position.clone(),quaternion:to.quaternion.clone(),scale:to.scale.clone()}))
  drive(links)
  for(const unit of new Set([a,b,ref]))unit.rig.update()
  // A missing foot must not block a safe fitting.
  if(!['动作室','自由舞台'].includes(sceneName))live.baseline={reason:'仅动作室和自由舞台的站立定格可用。'}
  else if(snap.clip && !['Cafe_Idle','Formation_Idle'].includes(snap.clip))live.baseline={reason:'比高只看场上站立待机。请退出试穿，在场上切到咖啡厅待机或编队待机再打开。'}
  else try{live.baseline=baseline(ref,b)}catch{live.baseline={reason:'未识别鞋底基准。'}}
  // All 21 integer offsets are measured on ONE pose. While a standard
  // animation plays, its frames cannot change the scene's verdict.
  const probes=new Map()
  for(let dy=-10;dy<=10;dy++)probes.set(dy,placeSeam(combo,a.rig,b.rig,dy,false))
  live.links=links;live.lip=snap.lip;live.probes=probes;live.clip=snap.clip;live.clipLabel=snap.clipLabel
 }catch(e){
  live.problem=e.message||'未能读取演员姿势'
 }finally{neutral()}
}
function pose(){
 resetScale()
 play(false)
 neutral()
 const name=$('pose').disabled?'':$('pose').value
 const frozen=live.frozen=name===captured
 $('seam-title').textContent=frozen?'场内定格 · 领口贴合':name?'标准动作 · 领口贴合':'静态 · 领口贴合'
 $('bar').classList.toggle('frozen',frozen)
 $('recapture').hidden=!frozen
 for(const id of ['play','time','clock'])$(id).hidden=frozen
 $('play').disabled=$('time').disabled=frozen||!name
 $('apply-note').textContent=''
 if(frozen){
  if(live.links)drive(live.links)
  for(const unit of new Set([live.a,live.b,live.ref])){
    unit.rig.update()
    if(unit===live.a||unit===live.ref)unit.rig.mouth.select(live.lip)
    else unit.rig.ownMouth()
   }
  live.duration=1
  const label=live.clipLabel||[...$('pose').options].find(o=>o.value===live.clip)?.text||live.clip
  $('pose-note').textContent=live.links?'场内定格'+(label?' · '+label:'')+'。下拉可看标准动作。':'场内姿势不可用，以下仅作静态参考。'
 }else{
  $('pose-note').textContent=!name?'身体没有标准动作，仅显示静态试穿。':
    live.a.source.animations.filter(c=>c.name===name&&c.duration>0).length===1?'标准动作演示 · 由所选身体驱动':'头部跟随身体，发丝和表情保持原姿。'
  for(const unit of new Set([live.a,live.b])){
   const matches=unit.source.animations.filter(c=>c.name===name&&c.duration>0)
   const clip=matches.length===1?matches[0]:null
   unit.length=clip?.duration||0
   if(clip)unit.mixer.clipAction(clip).reset().play()
  }
  live.duration=live.b.length||1
 }
 sample(0);frame()
}
function resetReadouts(){
 resetScale()
 $('offset').value='0';$('height').value='—';$('auto').title=''
 $('measure').parentElement.open=false;$('measure').textContent=''
 $('state').classList.remove('warn');$('apply-note').textContent=''
 $('time').value=0;$('clock').value='—';$('tags').replaceChildren();$('pose-note').textContent=''
 delete viewport.dataset.joined;delete viewport.dataset.gap
 delete viewport.dataset.sceneJoined;delete viewport.dataset.sceneGap;$('scene-check').hidden=true
}
async function select(){
 const token=++serial,head=$('head').value,body=$('body').value
 clear();resetReadouts();lock(true);$('apply-fitting').disabled=true;$('apply-tip').textContent='核对造型中…';warning('正在核对造型…')
 $('state').textContent='正在检查领口';$('measure').textContent=''
 const ids=[...new Set(canApply?[head,body,actorId]:[head,body])]
 const results=await Promise.allSettled(ids.map(load))
 const units=results.map(r=>r.value)
 if(token!==serial){units.forEach(release);return}
 try{
  for(const r of results)if(r.status==='rejected')throw r.reason
  const a=units[0],b=units[1]||a
  const fit=suggest(a.rig.profile,b.rig.profile)
  const original=new T.Group()
  original.add(b.rig.top,b.rig.base)
  const combo=assembly(a.rig,b.rig)
  original.visible=combo.group.visible=false
  scene.add(original,combo.group)
  live={a,b,combo,fit,original,ref:units[ids.indexOf(actorId)]}
  if(canApply){
   const {ref}=live
   live.actorView=ref===b?original:new T.Group().add(ref.rig.top,ref.rig.base)
   live.actorView.visible=false
   if(live.actorView!==original)scene.add(live.actorView)
   readScene()
  }
  for(const o of $('pose').options)o.disabled=o.value!==captured&&b.source.animations.filter(c=>c.name===o.value&&c.duration>0).length!==1
  const usable=[...$('pose').options].filter(o=>!o.disabled)
  $('pose').disabled=!usable.length
  if($('pose').selectedOptions[0].disabled)$('pose').value=usable.length?usable[0].value:'Cafe_Idle'
  $('offset').value=fit.uncertain?'0':(token===1&&params.has('dy')?Number(params.get('dy')):fit.offset)
  $('empty').hidden=true; lock(false)
  $('pose').disabled=!usable.length
  $('play').disabled=$('time').disabled=!usable.length
  $('auto').disabled=!!fit.reason||!!fit.uncertain
  $('auto').title=fit.reason||(fit.uncertain?fit.uncertain+'；建议高度已重置为 0 mm，请检查侧面后手动微调':'采用建议高度')
  $('auto').textContent=fit.uncertain?'建议值待核对':'用建议值'
  $('auto').setAttribute('aria-disabled',String(!!fit.reason||!!fit.uncertain))
  pose();viewport.dataset.status='ready'
  $('apply-note').textContent=''
  $('apply-row').hidden=!canApply
  $('apply-fitting').textContent='应用到本场'
 }catch(error){
  if(live)clear();else units.forEach(release)
  lock(true);warning(error.message+' 可更换造型，或关闭预览。')
  $('state').textContent='试穿未应用，原角色保持不变。'
  resetReadouts();$('apply-row').hidden=true;viewport.dataset.status='failed'
 }
}
function change(){
 for(const id of ['head','body']){
  const q=$(id+'-search')
  q.value='';q.oninput()
 }
 viewport.dataset.status='loading'
 select().catch(err=>warning(err.message))
}
window.__fitting74=()=>({status:viewport.dataset.status,joined:viewport.dataset.joined,gap:viewport.dataset.gap,
 fit:live?.fit?{offset:live.fit.offset,reason:live.fit.reason||null,uncertain:live.fit.uncertain||null}:null,
 offset:$('offset').value,height:$('height').value,autoDisabled:$('auto').disabled,autoTitle:$('auto').title,autoText:$('auto').textContent,stateText:$('state').textContent})
function start(){
 $('head').onchange=$('body').onchange=change
 $('swap').onclick=()=>{const h=$('head').value;$('head').value=$('body').value;$('body').value=h;change()}
 $('restore').onclick=()=>{$('head').value=actorId||$('body').value;$('body').value=actorId||$('body').value;$('halo').checked=true;change()}
 $('offset').oninput=()=>{$('apply-note').textContent='';sample(live.seconds)}
 $('auto').onclick=()=>{$('apply-note').textContent='';$('offset').value=live.fit.offset;sample(live.seconds)}
 $('time').oninput=()=>{play(false);sample(live.duration*Number($('time').value)/1000)}
 $('play').onclick=()=>play(!playing)
 $('pose').onchange=pose
 $('back-to-scene').onclick=()=>{$('pose').value=captured;pose()}
 $('recapture').onclick=()=>{readScene(true);pose()}
 $('halo').onchange=()=>sample(live.seconds)
 $('pair').onchange=frame
 equalize.onchange=()=>{
  if(equalize.checked)$('zoom').ariaPressed='false'
  sample(live.seconds);frame()
 }
 $('zoom').onclick=()=>{$('zoom').ariaPressed=String($('zoom').ariaPressed!=='true');frame()}
 $('front').onclick=()=>{side=false;frame()}
 $('side').onclick=()=>{side=true;frame()}
 $('measure').parentElement.ontoggle=()=>{if(live)sample(live.seconds)}
 $('apply-fitting').onclick=async()=>{
  if(!live?.seam?.joined||!canApply||applying||$('apply-fitting').disabled)return
  if(equalize.checked){
   equalize.checked=false;equalize.onchange()
   return
  }
  play(false);applying=true
  const controlsToRestore=[...document.querySelectorAll('input,select,button')].filter(c=>!c.disabled)
  for(const c of controlsToRestore)c.disabled=true
  const token=serial,button=$('apply-fitting');button.disabled=true
  $('apply-note').textContent='正在应用到'+sceneName+'…'
  try{
   check(typeof window.parent.applyFitting84==='function','当前场景暂不支持应用换身。')
   await window.parent.applyFitting84(window,{head:$('head').value,body:$('body').value,dy:Number($('offset').value)||0,halo:$('halo').checked})
   if(token!==serial)return
   $('apply-note').textContent='已应用到'+sceneName+'，当前演员仍保留原动作。'
  }catch(error){
   if(token!==serial)return
   $('apply-note').textContent=(error?.message||String(error))+'。场上外观未变。'
   applying=false
   for(const c of controlsToRestore)c.disabled=false
   report(live.seam,Number($('offset').value))
  }
 }
 window.addEventListener('message',e=>{
  if(e.source===parent&&e.origin===location.origin&&e.data?.type==='r12-scene-visibility'){
   visible=e.data.visible; play(playing);if(visible)draw()
  }
 })
 document.addEventListener('visibilitychange',()=>play(playing))
 window.addEventListener('pagehide',()=>{serial++;clear();controls.dispose();renderer.dispose()},{once:true})
}
async function boot(){
 lock(true);resetReadouts()
 samples=await availableSamples()
 const room=params.get('room')==='1'
 const data=await (await fetch(room?'/api/stage-actors':'/api/studio-actors',{cache:'no-store'})).json()
 const ids=new Set(data.actors.filter(a=>room||a.available).map(a=>a.id))
 const list=samples.filter(m=>ids.has(m.id))
 $('count').textContent=list.length+' 套可选'
 check(list.length>=2,'请先从素材库连接角色基础包。需要至少两套可试穿造型。')
 const body=params.get('body'),match=list.find(m=>m.id===body),actor=list.find(m=>m.id===actorId)
 canApply=Boolean(embedded&&actor&&typeof window.parent.applyFitting84==='function')
 if(canApply){
  equalize.closest('.standing').hidden=false
  $('pose').prepend(new Option('场内姿势（定格）',captured))
  $('pose').value=captured
 }
 $('halo').checked=params.get('halo')!=='0'
 const selected=match||actor||list[1]
 for (const id of ['head','body']){
  const menu=$(id),query=$(id+'-search'),count=$(id+'-count')
  for(const m of list)menu.add(new Option((m.experimental71?'✦ ':'')+m.label,m.id))
  query.oninput=()=>{
   const term=query.value.trim().toLocaleLowerCase()
   let hits=0
   for(const option of menu.options){
    const hit=option.text.toLocaleLowerCase().includes(term)
    option.hidden=!hit&&!option.selected
    if(hit)hits++
   }
   count.textContent=term?'匹配 '+hits+' 套':''
  }
  query.onkeydown=e=>{
   if(e.key!=='Enter'||!query.value.trim())return
   e.preventDefault()
   const item=[...menu.options].find(o=>o.text.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase()))
   if(item){menu.value=item.value;change()}
  }
 }
 $('body').value=selected.id
 $('head').value=list.find(m=>m.id===params.get('head'))?.id || actor?.id || (match?match.id:list[0].id)
 if(!actorId)$('hint').textContent=params.get('exampleFor')?'「'+params.get('exampleFor')+'」尚未核对，示例不会替换当前演员。选角时勾选「只看可试穿」即可找到可用造型。':'示例试穿，不改变场上的角色。'
 else if(actorId&&!actor)$('hint').textContent='当前演员未列入已核对的试穿名单，应用按钮已关闭。原角色不会改变。'
 else if(body&&!match&&!actor)$('hint').textContent='当前角色尚未核对，以下为示例。原角色未改变。'
 initView();start()
 viewport.dataset.status='loading'
 await select()
}
boot().catch(err=>{lock(true);warning(err.message||'无法读取本地造型');viewport.dataset.status='failed'})
