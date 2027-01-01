// Fitting runs in the studio's temporary preview dialog. Original actors are never modified.
import * as T from 'three'
import {OrbitControls} from '/studio/ex/vendor/controls/OrbitControls.js'
import {GLTFLoader} from '/studio/ex/vendor/loaders/GLTFLoader.js'
import {availableSamples} from './fitting-data.js'
import {sceneParts} from '/shared/scene-gallery.js'
import {bindHead,poseHead} from './fitting-parts.js'
import {bindDrive,drive,actorMeshes,uniqueNodes} from '/shared/fitting-drive.js'
import {createTone} from '/shared/tone-adapter.js'
import {activePlate,plates} from '/shared/fitting-face.js'
import {baseline,compare} from './fitting-height.js'
import {suggest,assembly,placeSeam,searchClose} from './fitting-neck.js'

const $=id=>document.getElementById(id), viewport=$('canvas')
let samples=[]
const params=new URLSearchParams(location.search)
const actorId=params.get('actor')
const sceneName=params.get('scene')||'本场'
const embedded=Boolean(actorId && window.parent!==window)
const captured='scene-snapshot'
let canApply=false,applying=false
const inputs=['recapture','back-to-scene','swap','restore','offset','auto','time','play','pose','halo','pair','zoom','front','side','tone','tone-v2','quick-preview','scan']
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
 cancelScan()
 endCompare()
 $('compare-tone').disabled=true
 $('tone-note').textContent=''
 if(!live)return
 const old=live;live=null
 old.tint?.dispose()
 scene.remove(old.original,old.combo.group)
 if(old.actorView)scene.remove(old.actorView)
 dispose(old.combo.group)
 for(const unit of new Set([old.a,old.b,old.ref]))release(unit)
}
async function load(id,signal){
 const m=samples.find(row=>row.id===id)
 check(m,'尚未核对这个造型，保留原装。')
 // The current local read may finish on a fast page change. Drop it before
 // decoding and skip the rest of that page, without breaking the HTTP stream.
 signal?.throwIfAborted()
 const response=await fetch('/fitting-source/'+encodeURIComponent(m.id),{cache:'no-store'})
 if(response.headers.get('x-fitting-degraded'))throw Error(m.label+'的模型版本与记录不一致（旧 SHA），本次未应用；请刷新造型清单后重试。')
 check(response.status!==409,m.label+'的模型版本不同，已保留原套。')
 check(response.ok,'找不到'+m.label+'，请检查角色基础包。')
 const data=await response.arrayBuffer()
 signal?.throwIfAborted()
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('')
 check(sha===m.sha256,m.label+'的模型版本已更新（旧 SHA），本次未应用；请刷新造型清单后重试。')
 const source=await new GLTFLoader().parseAsync(data,'')
 try{
  signal?.throwIfAborted()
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
function compareActor(){return $('equalize').checked||!!live.actorMode||!!(live.frozen&&live.links)}
function draw(){
 if(!live||!visible)return
 const w=viewport.clientWidth,h=viewport.clientHeight
 const panels=$('equalize').checked||$('pair').checked?[compareActor()?live.actorView:live.original,live.combo.group]:[live.combo.group]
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
 const original=compareActor()?live.actorView:live.original
 const close=$('zoom').ariaPressed==='true',pair=matching||$('pair').checked
 const labels=['原装 · '+(compareActor()?live.ref:b).m.label,(matching?'等高 · ':'试穿 · ')+(a===b?a.m.label:a.m.label+'头 × '+b.m.label+'身')]
 $('tags').replaceChildren(...(pair?labels:labels.slice(1)).map(txt=>{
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
 playing=!!on&&!!live&&!live.frozen&&!!live.playable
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
 pairLabel.textContent='并排对照'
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
 pairLabel.textContent='并排对照'
 factorLabel.value='×'+factor.toFixed(3)
 combo.group.scale.setScalar(equalize.checked?factor:1)
 if(equalize.checked)combo.group.position.copy(position)
 else combo.group.position.set(0,0,0)
 scaleNote.textContent=equalize.checked?'仅预览 · 含头发，不含光环。返回原比例后可应用。':'仅预览 · 从鞋底量到发顶，含头等比缩放。'
}
function animateAt(seconds,probe=null){
 const {a,b,ref,duration}=live
 if(live.frozen)return
 if(live.actorMode){
  // Drive both parts from the preview copy of ONE actor. The actual player,
  // seat, props and scene mixer are never sampled or mutated by this loop.
  ref.mixer.setTime(Math.min(seconds,duration*(1-1e-7)))
  drive(live.motionLinks)
  for(const unit of new Set([a,b,ref]))unit.rig.update(undefined,probe)
  if(!probe){
   ref.rig.ownMouth()
   a.rig.mouth.select(activePlate(live.plates))
  }
 }else for(const unit of new Set([a,b])){
  // Both clips use normalized phase. Only the body's head anchor sets global motion.
  unit.mixer.setTime(Math.min(seconds/duration,1-1e-7)*unit.length)
  unit.rig.update(undefined,probe)
  if(!probe)unit.rig.ownMouth()
 }
}
function sample(seconds){
 const {a,b,combo,fit,duration}=live
 live.seconds=seconds
 animateAt(seconds)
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
 const searched=fit.search?.joined
 const searchNote=searched&&fit.search.offset===dy?' · 自动搜索偏移 '+(dy>0?'+':'')+dy+' mm':''
 const limitText='±'+(fit.search?.limit||15)+' mm'
 const state=live.frozen&&!live.links?'静态参考 · 场内姿势未核对':!seam.joined?gap+(fit.uncertain?' · 建议高度不确定（已按 0 mm 试装，请检查侧面后手动微调）':seam.after>10?' · 微调上限 '+limitText+'，建议换动作或身体':' · 可微调 '+limitText+' 或换动作'):
  (fit.reason||fit.uncertain)?'当前已贴合 · 建议高度不确定，请检查侧面':a===b&&dy===0?'原套 · 已对齐':'当前已贴合'+searchNote+' · 可转到侧面检查'
 sizing()
 report(seam,dy)
 const cleanState=new URLSearchParams(location.search).get('lab')==='1'?state:live.frozen&&!live.links?'静态参考 · 尚未检查场内动作':!seam.joined?'领口未贴合，请微调高度或换个动作':warn?'建议从侧面检查领口':'领口已贴合，可转至侧面检查'
 if($('state').textContent!==cleanState)$('state').textContent=cleanState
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
  help=nearby.length?'本帧可试 '+nearby[0][0]+' mm':'±15 mm 内未找到贴合值'
 }
 const tip=live.toneError?'请先恢复原色':live.scan?'正在检查预演领口…':live.failedSample?'预演有开缝风险，建议调整搭配':equalize.checked?'等高仅供对照，应用时保留原比例。':blocked&&!live.frozen?'请回到定格检查场内领口':blocked?(live.problem||('场内领口未贴合'+(Number.isFinite(stage?.after)?' · 约差 '+stage.after.toFixed(1)+' mm':'')+'。'+help)):
  !seam.joined?'此刻未贴合，请检查整段或回到定格。':
  live.frozen?'保留场内动作，原套道具可能隐藏':'只换外观，保留场内动作'
 if($('apply-tip').textContent!==tip)$('apply-tip').textContent=tip
 $('apply-row').classList.toggle('blocked',!!blocked||!!live.failedSample||!!live.toneError)
 $('apply-fitting').textContent=equalize.checked?'返回原比例':applyTitle58()
 $('apply-fitting').disabled=applying||!canApply||blocked||!seam.joined||!!live.scan||!!live.failedSample||!!live.toneError
 if(canApply){
  viewport.dataset.sceneJoined=String(!blocked)
  if(Number.isFinite(stage?.after))viewport.dataset.sceneGap=String(stage.after)
  else delete viewport.dataset.sceneGap
 }
}
// Stop the mixer before switching motion sources. It restores its saved bind
// values. Then restore any extra local transforms written by the frozen pose.
function neutral(){
 for(const unit of new Set([live.a,live.b,live.ref]))unit?.mixer.stopAllAction()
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
  // All 31 integer offsets are measured on ONE pose. While a standard
  // animation plays, its frames cannot change the scene's verdict.
  const probes=new Map()
  for(let dy=-15;dy<=15;dy++)probes.set(dy,placeSeam(combo,a.rig,b.rig,dy,false))
  live.links=links;live.lip=snap.lip;live.probes=probes;live.clip=snap.clip;live.clipLabel=snap.clipLabel
 }catch(e){
  live.problem=e.message||'未能读取演员姿势'
 }finally{neutral()}
}
// One timebase for scrub, continuous preview and the optional 30 Hz check.
// For a missing actor clip keep the original per-body demo path explicit.
function prepareMenu(){
 const menu=$('pose'),previous=menu.value
 const found=(unit,name)=>unit.source.animations.filter(c=>c.name===name&&c.duration>0).length===1
 menu.querySelector('optgroup')?.remove()
 const options=[...menu.options].filter(o=>o.value!==captured)
 const actorClips=[]
 if(canApply&&live.links){
  const group=document.createElement('optgroup');group.label=live.ref.m.label+'的动作'
  for(const opt of options)if(found(live.ref,opt.value)){
   const item=new Option('演员 · '+opt.dataset.name,'actor:'+opt.value)
   group.append(item);actorClips.push(item)
  }
  if(actorClips.length)menu.options[0].after(group)
 }
 for(const opt of options){
  opt.disabled=!found(live.b,opt.value)
  opt.textContent=(canApply?'身体 · ':'')+opt.dataset.name
 }
 const usable=[...menu.options].filter(o=>!o.disabled)
 const defaults=canApply?[captured]:[]
 menu.value=[previous,...defaults].find(name=>usable.some(o=>o.value===name))||usable[0]?.value||'Cafe_Idle'
 const choices=actorClips.length?actorClips:options.filter(o=>!o.disabled)
 live.quick=choices.find(o=>o.value.endsWith('Cafe_Walk'))||choices[0]
 $('quick-preview').textContent=live.quick?'▶ 预演'+live.quick.textContent.split(' · ').pop():'暂无动作'
 return usable.length
}
function pose(){
 cancelScan()
 resetScale()
 play(false)
 neutral()
 const name=$('pose').disabled?'':$('pose').value
 const frozen=live.frozen=name===captured
 live.actorMode=name.startsWith('actor:')
 live.playable=!!name&&!frozen
 $('seam-title').textContent=frozen?'定格领口':name?'预演领口':'静态领口'
 $('quick-preview').hidden=!frozen||!live.quick
 $('back-to-scene').hidden=frozen||!canApply
 $('scan').hidden=!live.playable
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
  $('pose-note').textContent=live.links?'场内定格'+(label&&label.length<16?' · '+label:'')+(live.quick?' · 预演不会改变场上动作':' · 暂无可预演动作'):'场内姿势不可用，仅供参考。'
 }else if(live.actorMode){
  const {ref,a,b}=live
  const clip=ref.source.animations.find(c=>c.name===name.slice(6)&&c.duration>0)
  live.motionLinks=bindDrive(ref,a,b,uniqueNodes(ref.source.scene))
  live.plates=plates(ref.source.scene)
  live.duration=clip.duration
  ref.mixer.clipAction(clip).reset().play()
  $('pose-note').textContent=ref.m.label+'的原生动作 · 不含场内道具'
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
 live.caption=$('pose-note').textContent
 sample(0);frame()
}
// The snapshot and the clip have distinct verdicts. Test one fixed height
// across the clip. Only seam meshes need resampling between displayed frames.
function cancelScan(){
 if(live){
  if(live.scan)cancelAnimationFrame(live.scan.raf)
  live.scan=null;live.failedSample=null;live.suggestion=null
  $('pose-note').textContent=live.caption||''
 }
 $('scan').textContent='检查整段领口'
 $('jump').hidden=true
 $('adopt').hidden=true
 delete viewport.dataset.solution
 delete viewport.dataset.checked
 delete viewport.dataset.issue
}
function stopScan(){
 cancelScan()
 if(live)sample(live.seconds)
}
function scanClip(){
 const run=live
 if(!run?.playable||applying||run.scan)return
 cancelScan();play(false)
 const {a,b,combo,duration}=run,at=run.seconds,dy=Number($('offset').value)
 const steps=Math.ceil(duration*30),probe=new Set()
 for(const [rig,side,part] of [[a.rig,'top','top'],[b.rig,'base','base']]){
  for(const pt of rig.profile.points)for(const {slot} of pt[side])
   probe.add(rig[part].children[slot].geometry.attributes.position.array)
 }
 const task=run.scan={i:0,raf:0,alternatives:null}
 $('apply-fitting').disabled=true
 $('scan').textContent='停止检查'
 function chunk(){
  if(run!==live||run.scan!==task)return
  const start=performance.now()
  try{
   do{
    const t=duration*task.i/steps
    animateAt(t,probe)
    // If one frame failed, restart at the beginning with every *fixed*
    // offset still safe in the scene snapshot. Discard failures permanently.
    // The actor never changes height between two samples.
    if(task.alternatives){
     task.alternatives=task.alternatives.filter(offset=>{
      const check=placeSeam(combo,a.rig,b.rig,offset,false)
      return check.joined&&Number.isFinite(check.after)
     })
     task.i++
     if(!task.alternatives.length)break
     continue
    }
    const seam=placeSeam(combo,a.rig,b.rig,dy,false)
    task.i++
    if(!seam.joined||!Number.isFinite(seam.after)){
     run.failedSample={time:t,reason:seam.reason||'领口未贴合',count:task.i}
     task.alternatives=[...(run.probes||[])].filter(([offset,r])=>offset!==dy&&r.joined&&Number.isFinite(r.after))
      .map(([offset])=>offset).sort((l,r)=>Math.abs(l-dy)-Math.abs(r-dy)||Math.abs(l)-Math.abs(r))
     task.i=0
     if(!task.alternatives.length)break
    }
   }while(task.i<=steps&&performance.now()-start<10)
   // Restore a complete, consistent mesh before yielding to any renderer.
   if(task.i<=steps&&(!task.alternatives||task.alternatives.length)){
    sample(at)
    $('pose-note').textContent=(task.alternatives?'查找固定高度 ':'检查预演领口 ')+task.i+' / '+(steps+1)
    task.raf=requestAnimationFrame(chunk);return
   }
   run.scan=null
   const issue=run.failedSample
   viewport.dataset.checked=String(issue?.count||task.i)
   if(issue)viewport.dataset.issue=issue.time.toFixed(4)
   $('scan').textContent='重新检查'
   $('jump').hidden=!issue
   if(task.alternatives?.length&&task.i===steps+1){
    const next=run.suggestion=task.alternatives[0]
    viewport.dataset.solution=String(next)
    $('adopt').textContent='试用 '+(next>0?'+':'')+next+' mm'
    $('adopt').hidden=false
   }
   sample(issue?issue.time:at)
   $('pose-note').textContent=issue?'请检查 '+issue.time.toFixed(2)+' 秒附近的领口，试着微调高度':'预演时领口已贴合'
  }catch(e){
   stopScan();$('pose-note').textContent='检查中断，请重新选择动作。'
   console.warn('fitting preview',e)
  }
 }
 task.raf=requestAnimationFrame(chunk)
}
let comparing=false
function endCompare(){
 if(!comparing)return
 comparing=false;live?.tint?.compare(false)
 $('compare-tone').setAttribute('aria-pressed','false')
 draw()
}
function installCompare(){
 const btn=$('compare-tone')
 const begin=()=>{
  if(btn.disabled||!live?.tint||comparing)return
  comparing=true;live.tint.compare(true);btn.setAttribute('aria-pressed','true');draw()
 }
 btn.onpointerdown=e=>{if(e.button===0){btn.setPointerCapture(e.pointerId);begin()}}
 btn.onkeydown=e=>{if(e.code==='Space'||e.key==='Enter'){e.preventDefault();begin()}}
 btn.onkeyup=btn.onpointerup=btn.onpointercancel=btn.onlostpointercapture=btn.onblur=endCompare
 window.addEventListener('blur',endCompare)
 document.addEventListener('visibilitychange',endCompare)
}
function refreshTint(){
 if(!live?.tint||applying)return
 endCompare()
 const mode=$('tone').value,rule=$('tone-v2').checked?'v2':'v1'
 const result=live.tint.set(mode,rule)
 live.toneError=!result?.ok
 $('compare-tone').disabled=!result?.changedMeshes
 $('tone-note').textContent=live.toneError?'无法可靠匹配，请选保留原色。':mode==='off'?'':result.changedMeshes?'已预览肤色，细小区域可能保留原色。':'肤色接近，预览保留原色。'
 $('tone-note').classList.toggle('warn',live.toneError)
 viewport.dataset.tone=live.tint.mode
 viewport.dataset.tintMeshes=String(result?.changedMeshes||0)
 if(live.seam)report(live.seam,Number($('offset').value))
 draw()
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
 const results=await Promise.allSettled(ids.map(id=>load(id)))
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
  const usable=prepareMenu()
  if(!$('tone-row').hidden){
   const tint=await createTone({bodyGroup:combo.group.children[0],headGroup:combo.face,bodyFaceRoot:b.rig.top,headFaceRoot:a.rig.top})
   if(token!==serial){tint.dispose();return}
   live.tint=tint
  }
  const initial=token===1&&params.has('dy')?Number(params.get('dy')):null
  const resume=Number.isInteger(initial)&&Math.abs(initial)<=15&&live.probes?.get(initial)?.joined
  $('offset').value=resume?initial:(fit.uncertain?'0':fit.offset)
  $('empty').hidden=true; lock(false)
  $('pose').disabled=!usable
  $('play').disabled=$('time').disabled=!usable
  $('auto').disabled=!!fit.reason||!!fit.uncertain
  $('auto').title=fit.reason||(fit.uncertain?fit.uncertain+'；建议高度已重置为 0 mm，请检查侧面后手动微调':(fit.search?.joined?'采用自动搜索偏移 '+(fit.search.offset>0?'+':'')+fit.search.offset+' mm（已校验翻面/拉伸）':'采用建议高度'))
  $('auto').textContent=fit.uncertain?'建议值待核对':'用建议值'
  $('auto').setAttribute('aria-disabled',String(!!fit.reason||!!fit.uncertain))
  pose()
  if(fit.uncertain&&!fit.reason){
   const search=searchClose(combo,a.rig,b.rig,15)
   fit.search=search
   if(search.joined){
    fit.conflict=fit.uncertain;fit.uncertain=null;fit.offset=search.offset
    $('offset').value=resume?initial:search.offset
    $('auto').disabled=false
    $('auto').title='采用自动搜索偏移 '+(search.offset>0?'+':'')+search.offset+' mm（已校验翻面/拉伸）'
    $('auto').textContent='用建议值'
    $('auto').setAttribute('aria-disabled','false')
    sample(0)
   }
  }
  refreshTint()
  viewport.dataset.status='ready'
  $('apply-note').textContent=''
  $('apply-row').hidden=!canApply
  $('apply-fitting').textContent=applyTitle58()
 }catch(error){
  if(token!==serial)return
  if(live)clear();else units.forEach(release)
  lock(true);warning(error.message+' 可更换造型，或关闭预览。')
  $('state').textContent='试穿未应用，原角色保持不变。'
  resetReadouts();$('apply-row').hidden=true;viewport.dataset.status='failed'
 }
}
let lookPicker
function change(){
 lookPicker.refresh()
 viewport.dataset.status='loading'
 select().catch(err=>warning(err.message))
}
window.__fitting74=()=>({status:viewport.dataset.status,joined:viewport.dataset.joined,gap:viewport.dataset.gap,
 fit:live?.fit?{offset:live.fit.offset,reason:live.fit.reason||null,uncertain:live.fit.uncertain||null,conflict:live.fit.conflict||null,search:live.fit.search||null}:null,
 offset:$('offset').value,height:$('height').value,autoDisabled:$('auto').disabled,autoTitle:$('auto').title,autoText:$('auto').textContent,stateText:$('state').textContent,sliderMin:Number($('offset').min),sliderMax:Number($('offset').max)})
function start(actors){
 lookPicker=sceneParts({
  id:'look-picker67',actors,head:$('head'),body:$('body'),
  buttons:{head:$('browse-head'),body:$('browse-body')},
  describe:(part,label)=>({
   title:'试穿 · 选择'+label,hint:'选择后先看搭配。应用时再检查领口和当前姿势。',
   filter:'只看可试穿',reason:'暂不能试穿',
   rule:()=>({allowed:true,match:true,tone:'fit',note:'可试'+label})
  })
 })
 for(const opt of $('pose').options)opt.dataset.name=opt.textContent
 $('quick-preview').onclick=()=>{if(live?.quick){$('pose').value=live.quick.value;pose();play(true)}}
 $('scan').onclick=()=>live?.scan?stopScan():scanClip()
 $('adopt').onclick=()=>{
  if(!Number.isInteger(live?.suggestion)||applying)return
  const height=live.suggestion
  cancelScan()
  $('offset').value=height;sample(live.seconds)
  scanClip()
 }
 $('jump').onclick=()=>{if(live?.failedSample){play(false);sample(live.failedSample.time)}}
 $('tone').onchange=$('tone-v2').onchange=refreshTint
 installCompare()
 $('head').onchange=$('body').onchange=change
 $('swap').onclick=()=>{const h=$('head').value;$('head').value=$('body').value;$('body').value=h;change()}
 $('restore').onclick=()=>{$('head').value=actorId||$('body').value;$('body').value=actorId||$('body').value;$('halo').checked=true;$('tone').value='off';$('tone-v2').checked=false;change()}
 $('offset').oninput=()=>{cancelScan();$('apply-note').textContent='';sample(live.seconds)}
 $('auto').onclick=()=>{cancelScan();$('apply-note').textContent='';$('offset').value=live.fit.offset;sample(live.seconds)}
 $('time').oninput=()=>{if(live.scan)stopScan();play(false);sample(live.duration*Number($('time').value)/1000)}
 $('play').onclick=()=>{if(live.scan)stopScan();play(!playing)}
 $('pose').onchange=()=>{pose();play(true)}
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
  endCompare();play(false);applying=true
  const controlsToRestore=[...document.querySelectorAll('input,select,button')].filter(c=>!c.disabled)
  for(const c of controlsToRestore)c.disabled=true
  const token=serial,button=$('apply-fitting');button.disabled=true
  $('apply-note').textContent='正在应用到'+sceneName+'…'
  try{
   check(typeof window.parent.applyFitting84==='function','当前场景暂不支持应用换身。')
   const tone=$('tone-row').hidden?'off':$('tone').value
   const toneRule=$('tone-row').hidden?'v1':($('tone-v2').checked?'v2':'v1')
   await window.parent.applyFitting84(window,{head:$('head').value,body:$('body').value,dy:Number($('offset').value)||0,halo:$('halo').checked,tone,toneRule})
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
 $('count').textContent=list.length?'':'没有匹配的造型'
 check(list.length>=2,'请先从素材库连接角色基础包。需要至少两套可试穿造型。')
 const body=params.get('body'),match=list.find(m=>m.id===body),actor=list.find(m=>m.id===actorId)
 canApply=Boolean(embedded&&actor&&typeof window.parent.applyFitting84==='function')
 if(canApply){
  equalize.closest('.standing').hidden=sceneName==='咖啡厅'
  $('pose').prepend(new Option('场内姿势（定格）',captured))
  $('pose').value=captured
 }
 if(canApply&&sceneName!=='动作室'){
  $('tone-row').hidden=false
  const initial=params.get('tone')
  if(['off','head','body'].includes(initial))$('tone').value=initial
  $('tone-v2').checked=params.get('toneRule')==='v2'
 }
 $('halo').checked=params.get('halo')!=='0'
 const selected=match||actor||list[1]
 for (const id of ['head','body']){
  for(const m of list)$(id).add(new Option(m.label,m.id))
 }
 $('body').value=selected.id
 $('head').value=list.find(m=>m.id===params.get('head'))?.id || actor?.id || (match?match.id:list[0].id)
 if(!actorId)$('hint').textContent=params.get('exampleFor')?'「'+params.get('exampleFor')+'」尚未核对，示例不会替换当前演员。选角时勾选「只看可试穿」即可找到可用造型。':'示例试穿，不改变场上的角色。'
 else if(actorId&&!actor)$('hint').textContent='当前演员未列入已核对的试穿名单，应用按钮已关闭。原角色不会改变。'
 else if(body&&!match&&!actor)$('hint').textContent='当前角色尚未核对，以下为示例。原角色未改变。'
 initView();start(data.actors)
 viewport.dataset.status='loading'
 await select()
}
boot().catch(err=>{lock(true);warning(err.message||'无法读取本地造型');viewport.dataset.status='failed'})
function applyTitle58(){
 const ord=new URLSearchParams(location.search).get('ordinal')
 return /^[1-9]\d{0,2}$/.test(ord||'')?'应用到 '+ord+' 号':'应用到本场'
}
