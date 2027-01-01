// Colour preview for verified independent assemblies only. Originals are never attached.
import {makeToneV2} from './tone65_v2.js'
const by=id=>document.getElementById(id)
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
function require103(test){if(!test)throw Error('reference mismatch')}
const tone104Prefix='ba100:tone103:'
const tone103Mode=mode=>['off','head','body'].includes(mode)
function parentOrigin103(){try{return window.parent===window?'':new URL(document.referrer).origin}catch{return ''}}
function notifyParent103(data){const origin=parentOrigin103();if(origin)try{window.parent.postMessage(data,origin)}catch{}}
async function source(id,signal,stage=false){
 require103(/^[A-Za-z0-9_-]+$/.test(id))
 let url='/stage-models/'+encodeURIComponent(id)
 if(!stage){
 const detail=await fetch('/api/studio-actor/'+id,{signal,cache:'no-store'})
 require103(detail.ok)
 const actor=await detail.json()
 require103(actor.id===id&&actor.ready&&new URL(actor.url,location.href).origin===location.origin&&new URL(actor.url,location.href).pathname==='/models/'+id)
 url=actor.url
 }
 const r=await fetch(url,{signal})
 require103(r.ok)
 const bytes=await r.arrayBuffer(),v=new DataView(bytes)
 require103(v.getUint32(0,true)===0x46546c67&&v.getUint32(8,true)===bytes.byteLength&&v.getUint32(16,true)===0x4e4f534a)
 const meta=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,v.getUint32(12,true))))
 require103(![...(meta.buffers||[]),...(meta.images||[])].some(e=>e.uri))
 return {bytes,meta,digest:await hash(bytes)}
}
const group=items=>({traverse(fn){items.forEach(fn)}})
function collect(root){
 const meshes=[]
 root.traverse(o=>{if(o.isMesh&&o.material?.name)meshes.push(o)})
 return meshes
}
function release(root){
 const textures=new Set()
 for(const m of collect(root)){
  for(const t of Object.values(m.material))if(t?.isTexture)textures.add(t)
  m.geometry.dispose();m.material.dispose()
 }
 for(const t of textures){t.dispose();t.image?.close?.()}
}
async function prepare(actor,scene,signal){
 const [result,h,b]=await Promise.all([actor.id,actor.assemblyH91,actor.assemblyB91].map(id=>source(id,signal)))
 const seal=result.meta.asset?.extras?.assembly46
 require103(!signal.aborted&&result.digest===actor.contentSha256&&seal?.bodyHash===b.digest&&seal.headHash===h.digest)
 return buildTone104(scene.model,h,b,seal,signal)
}
async function buildTone104(model,h,b,seal,signal){
 const names=doc=>new Set((doc.materials||[]).map(m=>m.name))
 const H=names(h.meta),B=names(b.meta)
 const live=collect(model).filter(o=>/^Assembly_Body(?:_\d+)?$/.test(o.name))
 const body=live.filter(o=>B.has(o.material.name)&&!H.has(o.material.name)&&/_body(?:_|$)/i.test(o.material.name))
 const face=live.filter(o=>H.has(o.material.name)&&!B.has(o.material.name)&&/_face$/i.test(o.material.name))
 require103(body.length&&face.length)
 const GLTFLoader=globalThis.ModelViewerElement?.Fitting?.GLTFLoader||(await import('/vendor/GLTFLoader.js')).GLTFLoader
  const input=await new GLTFLoader().parseAsync(b.bytes,'')
 const root=input.scene
 try{
  const reference=collect(root).filter(o=>/_face$/i.test(o.material.name))
  require103(reference.length&&!signal.aborted)
  const controller=makeToneV2({group:{children:[group(body),group(face)]},l:{rig:{top:group(reference)},appearance:{observe58:{head:{rig:{top:group(face)}}}}}})
  return {seal,dispose(){controller.dispose();release(root)},apply(mode){
   const parts=[...body,...face,...reference].map(m=>[m,m.userData])
   try{
    for(const [m,data]of parts)m.userData={...data,part:m.material.name}
    return controller.apply(mode)
   }finally{for(const [m,data]of parts)m.userData=data}
  }}
 }catch(e){release(root);throw e}
}
// Apply an explicitly saved tone recipe to the exact saved actor in a scene.
// The setting lives in the same-origin app's browser storage and is keyed by
// the saved GLB digest. The appearance GLB itself is always left untouched.
export function attachSavedTone104({assetRef,id,root,parser,queueRender=()=>{}}={}){
 const assetId=String(assetRef?.id||id||'').replace(/^r11:/,'')
 const sha=String(assetRef?.sha256||assetRef?.contentSha256||assetId.match(/^local:([a-f0-9]{64})$/)?.[1]||'')
 if(!/^[a-f0-9]{64}$/.test(sha)||!root)return null
 const actorId='saved-'+sha
 const declared=assetRef?.contentSha256||assetRef?.sha256
 if(declared&&declared!==sha)return null
 const controller=new AbortController();let disposed=false,tool=null
 const ready=(async()=>{
  let record
  try{record=JSON.parse(localStorage.getItem(tone104Prefix+sha)||'null')}catch{return null}
  if(!record||record.v!==1||record.sha256!==sha||record.id!==actorId||
     !/^[A-Za-z0-9_-]{1,100}$/.test(record.head||'')||!/^[A-Za-z0-9_-]{1,100}$/.test(record.body||'')||
     record.head===record.body||!['head','body'].includes(record.mode))return null
  const liveSeal=parser?.json?.asset?.extras?.assembly46??parser?.asset?.extras?.assembly46
  if(!liveSeal||liveSeal.schema!==1||disposed)return null
  const {known}=await import('/shared/actors58.js')
  const item=known(sha)
  if(!item?.savedAt||item.sha256!==sha||item.head!==record.head||item.body!==record.body)return null
  const {takeBody104}=await import('/carry104.js')
  const cached=takeBody104(parser,record.body,liveSeal.bodyHash)
  const timer=setTimeout(()=>controller.abort(),12000)
  const [h,b]=await Promise.all([source(record.head,controller.signal,true),cached||source(record.body,controller.signal,true)]).finally(()=>clearTimeout(timer))
  if(disposed||h.digest!==liveSeal.headHash||b.digest!==liveSeal.bodyHash)return null
  tool=await buildTone104(root,h,b,liveSeal,controller.signal)
  if(disposed){tool.dispose();tool=null;return null}
  const applied=tool.apply(record.mode)
  if(!applied?.ok||!applied.changedMeshes){tool.dispose();tool=null;return null}
  queueRender()
  return {mode:record.mode,sha256:sha}
 })().catch(error=>{
  if(error?.name!=='AbortError')console.warn('已保存肤色未能应用，保留模型原色。')
  tool?.dispose();tool=null;return null
 })
 return {ready,dispose(){if(disposed)return;disposed=true;controller.abort();tool?.dispose();tool=null;queueRender()}}
}
export function installTone103(){
 const panel=by('tone103'),note=by('tone-note103'),buttons=[...panel.querySelectorAll('[data-mode]')],remember=by('remember104'),badge=by('tone-state104')
 let token=0,abort,tool,visible,requested='off',last='',restoreNonce='',updateNonce='',savedMode='off'
 const hostOrigin=parentOrigin103()
 const sendState=(actor,mode)=>notifyParent103({type:'ba-tone103-preview',actorId:actor.id,head:actor.assemblyH91,body:actor.assemblyB91,mode})
 function reflect(mode,text,busy=false,warning=false){
  note.toggleAttribute('data-warning',warning)
  const saved=visible?.actor.id.startsWith('saved-')
  badge.textContent=saved?(mode===savedMode?'本机已记住':'未记住'):'随人物保存'
  remember.hidden=!saved||mode===savedMode
  remember.disabled=busy||!!updateNonce
  note.textContent=text
  panel.setAttribute('aria-busy',String(busy))
  buttons.forEach(b=>{b.disabled=busy&&b.dataset.mode!=='off';b.setAttribute('aria-pressed',String(b.dataset.mode===mode))})
 }
 function clear(){
  token++;restoreNonce='';updateNonce='';abort?.abort();abort=null
  tool?.dispose();tool=null
  visible?.scene.queueRender();visible=null;panel.hidden=true
 }
 async function select(mode,explicit=false){
  if(!visible)return
  if(explicit)restoreNonce=''
  const job=++token,{actor,scene}=visible
  requested=mode
  abort?.abort();abort=new AbortController()
  if(mode==='off'){
   tool?.apply('off');scene.queueRender()
   reflect('off','使用头部与身体各自的原色。')
   if(explicit)sendState(actor,'off')
   return
  }
  reflect(mode,'正在核对头部和身体的肤色…',true)
  const face=mode==='body'
  const direction=face?'脸随身体':'身体随脸'
  let failure='「'+direction+'」暂时无法读取调色所需的模型，已恢复原色。请稍后重试。'
  try{
   if(!tool){
    const local=await prepare(actor,scene,abort.signal)
    if(job!==token){local.dispose();return}
    tool=local
   }
   const result=tool.apply(mode)
   if(!result.ok){
    const area=face?'脸部':'身体'
    const other=face?'身体随脸':'脸随身体'
    failure='「'+direction+'」未能可靠识别'+area+'肤色，已恢复原色。可试试「'+other+'」。'
    throw Error(result.reason)
   }
   if(!result.changedMeshes)requested='off'
   reflect(requested,!result.changedMeshes?'两边肤色接近，已保留原色。':(requested==='body'?'脸部跟随身体肤色。':'身体跟随脸部肤色。')+'可转到侧面检查接缝。')
   if(explicit)sendState(actor,requested)
  }catch(e){
   if(job!==token)return
   tool?.dispose();tool=null;requested='off'
   if(explicit)sendState(actor,'off')
   // Keep savedMode in sync with the actual stored choice even if a restore failed.
   reflect('off',failure,false,true)
  }
  scene.queueRender()
 }
 by('make91').addEventListener('click',event=>{
  if(visible?.actor.id.startsWith('preview-')&&panel.getAttribute('aria-busy')==='true'){
   event.stopImmediatePropagation()
   note.textContent='正在核对肤色，请等预览完成后再保存。'
  }
 },true)
 remember.onclick=()=>{
  const actor=visible?.actor
  if(!hostOrigin||updateNonce||!actor?.id.startsWith('saved-'))return
  const nonce=updateNonce=crypto.randomUUID()
  remember.disabled=true
  for(const b of buttons)b.disabled=true
  notifyParent103({type:'ba-tone103-update',nonce,id:actor.id,sha256:actor.contentSha256,head:actor.assemblyH91,body:actor.assemblyB91,mode:requested})
  setTimeout(()=>{if(updateNonce===nonce){updateNonce='';reflect(requested,'未确认保存，请再试一次。')}},8000)
 }
 window.addEventListener('message',event=>{
  const d=event.data
  if(!hostOrigin||event.source!==window.parent||event.origin!==hostOrigin)return
  if(d?.type==='ba-tone103-updated'&&updateNonce&&d.nonce===updateNonce&&d.id===visible?.actor.id){
   updateNonce=''
   if(d.ok)savedMode=requested
   reflect(requested,d.ok?(requested==='off'?'已记住原色。':'已记住当前肤色。'):'未能记住肤色，当前预览仍可用。')
   return
  }
  if(d?.type!=='ba-tone103-saved'||!restoreNonce||d.nonce!==restoreNonce)return
  restoreNonce=''
  const actor=visible?.actor,record=d.record
  if(!actor||!record||record.id!==actor.id||record.head!==actor.assemblyH91||record.body!==actor.assemblyB91||!tone103Mode(record.mode))return
  savedMode=record.mode
  void select(record.mode,false)
 })
 for(const b of buttons)b.onclick=()=>select(b.dataset.mode,true)
 return {clear,attach(actor,scene){
  clear()
  if(!scene||!actor?.assemblyH91||!actor.assemblyB91||!actor.contentSha256){last='';requested='off';return}
  if(last!==actor.id){requested='off';savedMode='off'}
  last=actor.id;visible={actor,scene};panel.hidden=false
  if(hostOrigin&&/^saved-[a-f0-9]{64}$/.test(actor.id)){
   restoreNonce=crypto.randomUUID()
   notifyParent103({type:'ba-tone103-read',nonce:restoreNonce,id:actor.id,sha256:actor.contentSha256,head:actor.assemblyH91,body:actor.assemblyB91})
  }
  void select(requested,actor.id.startsWith("preview-"))
 }}
}
