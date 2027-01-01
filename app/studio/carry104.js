// Restore separate prop skins against the actor's existing animated transforms.
// No body substitutions, retargeting, added keys, file edits or model-name exceptions.
const words=/^(?:bip001[ _.-]*(?:pelvis|spine\d*|head|neck|[lr][ _.-]*(?:hand|foot|thigh|calf|upperarm|forearm|finger.*)))$|(?:hair|eyebrow|eyemouth|halo|skirt|cloth|face|mouth|helmet|wing|ribbon|costume)/i
const hand=/^bip001[ _.-]*[lr][ _.-]*hand$/i
const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('')
const names=n=>n.userData?.name||n.name
function unique(nodes,name){
 const found=nodes.filter(n=>names(n)===name)
 return found.length===1?found[0]:null
}
function TRS(src,dst){
 return ['translation','rotation','scale','matrix'].every(k=>{
  const a=src[k]||[],b=dst[k]||[]
  return a.length===b.length&&a.every((x,i)=>Math.abs(x-b[i])<1e-5)
 })
}
function index(doc){
 const ns=doc.nodes,parents=new Map(),byName=new Map()
 ns.forEach((n,i)=>{
  if(n.name&&!Number.isInteger(n.mesh))byName.set(n.name,byName.has(n.name)?null:i)
  for(const j of n.children||[])parents.set(j,i)
 })
 return {ns,parents,byName}
}
function proof(src,dst,skin,taken){
 const joints=new Set(skin.joints)
 if(joints.size!==skin.joints.length||!joints.size||joints.size>48||!Number.isInteger(skin.inverseBindMatrices))return null
 const roots=skin.joints.filter(i=>!joints.has(src.parents.get(i)))
 if(roots.length!==1)return null
 const root=roots[0],control=src.ns[root].name
 let arm=false
 for(let j=root,depth=0;Number.isInteger(j)&&depth++<18;j=src.parents.get(j)){
  if(hand.test(src.ns[j].name)){arm=true;break}
 }
 if(!arm&&!/(?:^|[_. -])(?:weapon|prop)(?:$|[_. 0-9-])/i.test(control||''))return null
 const maps=[]
 for(const j of skin.joints){
  const n=src.ns[j],k=dst.byName.get(n.name)
  if(!n.name||words.test(n.name)||src.byName.get(n.name)!==j||!Number.isInteger(k)||taken.has(k)||!TRS(n,dst.ns[k]))return null
  if(src.ns[src.parents.get(j)]?.name!==dst.ns[dst.parents.get(k)]?.name)return null
  if(dst.ns[k].mesh!=null)return null
  maps.push(k)
 }
 return {maps,root,key:dst.byName.get(control)}
}
function release(root,keep=[]){
 const held=new Set(),dead=new Set(),retain=m=>{
  if(!m.isMesh)return
  held.add(m.geometry);held.add(m.skeleton)
  for(const mat of [].concat(m.material||[])){
   held.add(mat)
   for(const v of Object.values(mat))if(v?.isTexture)held.add(v)
  }
 }
 keep.forEach(retain)
 const drop=v=>{if(v&&!held.has(v)&&!dead.has(v)){dead.add(v);v.dispose?.();if(v.isTexture)v.image?.close?.()}}
 root.traverse(m=>{if(m.isMesh){
  drop(m.skeleton);drop(m.geometry)
  for(const mat of [].concat(m.material||[])){for(const v of Object.values(mat))if(v?.isTexture)drop(v);drop(mat)}
 }})
}
// Match each local TRS sampler on every prop joint. Presence by itself does not prove equality.
async function equalTracks(src,parser,plan,name){
 const find=p=>p.json.animations.filter(a=>a.name===name)
 const aa=find(src),bb=find(parser)
 if(aa.length!==1||bb.length!==1)return false
 const a=aa[0],b=bb[0]
 const get=(animation,index,path)=>animation.channels.filter(c=>c.target.node===index&&c.target.path===path)
 for(let n=0;n<plan.skin.joints.length;n++)for(const path of ['translation','rotation','scale']){
  const u=get(a,plan.skin.joints[n],path),v=get(b,plan.maps[n],path)
  if(!u.length&&!v.length)continue
  if(u.length!==1||v.length!==1)return false
  const x=a.samplers[u[0].sampler],y=b.samplers[v[0].sampler]
  if((x.interpolation||'LINEAR')!==(y.interpolation||'LINEAR'))return false
  for(const key of ['input','output']){
   const [w,z]=await Promise.all([src.getDependency('accessor',x[key]),parser.getDependency('accessor',y[key])])
   if(w.count!==z.count||w.itemSize!==z.itemSize||w.normalized!==z.normalized||w.isInterleavedBufferAttribute||z.isInterleavedBufferAttribute||w.array.length!==z.array.length)return false
   if(!w.array.every((q,i)=>Number.isFinite(q)&&Math.abs(q-z.array[i])<=1e-6))return false
  }
 }
 return true
}
// One short-lived handoff per scene instance. The tone pass uses the same verified
// body as the props, with no second multi-megabyte read on the scene server.
const staged104=new WeakMap()
export function takeBody104(parser,id,digest){
 const payload=staged104.get(parser)
 if(!payload||payload.id!==id||payload.digest!==digest)return null
 staged104.delete(parser)
 return payload
}
async function bytes104(id,studio,signal){
 if(!/^[\w~-]{1,100}$/.test(id))return
 let url='/stage-models/'+encodeURIComponent(id)
 if(studio){
  const r=await fetch('/api/studio-actor/'+encodeURIComponent(id),{signal})
  if(!r.ok)return
  const a=await r.json(),u=new URL(a.url,location.href)
  if(!a.ready||a.id!==id||u.origin!==location.origin||u.pathname!=='/models/'+id)return
  url=u.href
 }
 const res=await fetch(url,{signal})
 if(res.ok)return res.arrayBuffer()
}
export async function carry104(root,doc,{id,studio=false,signal=null,clip=null,parser=null}={}){
 const seal=doc?.asset?.extras?.assembly46
 if(!id||!root||parser?.json!==doc||!seal||seal.schema!==1||doc.skins?.length!==1||!doc.animations?.length||!doc.animations.some(a=>a.channels.some(c=>c.target.path==='scale')))return
 let loaded,added=[]
 try{
  const ac=new AbortController(),abort=()=>ac.abort()
  if(signal?.aborted)return
  const timer=setTimeout(abort,studio?6000:12000)
  signal?.addEventListener('abort',abort,{once:true})
  let buf
  try{buf=await bytes104(id,studio,ac.signal)}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
  if(!buf||await hash(buf)!==seal.bodyHash||signal?.aborted)return
  const v=new DataView(buf)
  if(v.getUint32(0,true)!==0x46546c67||v.getUint32(8,true)!==buf.byteLength)return
  const body=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,20,v.getUint32(12,true))))
  if([...(body.buffers||[]),...(body.images||[])].some(i=>i.uri))return
  if(!studio&&buf.byteLength<=12*1024*1024){
   const payload={id,meta:body,digest:seal.bodyHash,bytes:buf}
   staged104.set(parser,payload)
   const ref=new WeakRef(parser)
   setTimeout(()=>{const k=ref.deref();if(k)staged104.delete(k)},15000)
  }
  const src=index(body),dst=index(doc),taken=new Set(doc.skins[0].joints),live=[],used=new Set(doc.materials?.map(m=>m.name))
  root.traverse(n=>{if(!n.isMesh)live.push(n)})
  const plans=[]
  for(const j of body.scenes[body.scene||0].nodes){
   const node=src.ns[j],skin=body.skins?.[node.skin],mesh=body.meshes?.[node.mesh]
   if(!skin||!mesh||node.children?.length||!TRS(node,{})||words.test(node.name)||!mesh.primitives?.length)continue
   if(mesh.primitives.some(p=>p.targets||!p.attributes||p.attributes.JOINTS_0==null||p.attributes.WEIGHTS_0==null||used.has(body.materials[p.material]?.name)||words.test(body.materials[p.material]?.name)))continue
   const p=proof(src,dst,skin,taken)
   if(!p)continue
   const controls=(a,i,path)=>a.channels.some(c=>c.target.node===i&&c.target.path===path)
   const allowed=new Set()
   for(const a of doc.animations){
    const counterparts=body.animations?.filter(b=>b.name===a.name)
    if(counterparts?.length!==1)continue
    const b=counterparts[0]
    if(!controls(a,p.key,'scale')||!controls(b,p.root,'scale'))continue
    if(skin.joints.every((j,k)=>['translation','rotation','scale'].every(path=>controls(a,p.maps[k],path)===controls(b,j,path))))allowed.add(a.name)
   }
   if(!allowed.size||clip&&!allowed.has(clip))continue
   const mapped=skin.joints.map(i=>unique(live,src.ns[i].name))
   if(mapped.some(n=>!n))continue
   plans.push({j,mapped,allowed,mesh,skin,maps:p.maps})
  }
  if(!plans.length)return
  const Loader=globalThis.ModelViewerElement?.Fitting?.GLTFLoader||(await import('/vendor/GLTFLoader.js')).GLTFLoader
  loaded=await new Loader().parseAsync(buf,'')
  if(signal?.aborted)return
  for(const plan of plans){
   for(const name of plan.allowed)if(!await equalTracks(loaded.parser,parser,plan,name))plan.allowed.delete(name)
   if(!plan.allowed.size||clip&&!plan.allowed.has(clip))continue
   const obj=await loaded.parser.getDependency('node',plan.j),items=[]
   obj.traverse(m=>{if(m.isMesh)items.push(m)})
   if(!obj.parent||items.length!==plan.mesh.primitives.length||items.some(m=>!m.isSkinnedMesh||m.skeleton.bones.length!==plan.mapped.length||!m.skeleton.bones.every((b,i)=>names(b)===src.ns[plan.skin.joints[i]].name)))continue
   const remaps=new Map()
   for(const m of items){
    const old=m.skeleton
    if(!remaps.has(old))remaps.set(old,new old.constructor(plan.mapped,old.boneInverses.map(x=>x.clone())))
    m.skeleton=remaps.get(old)
    m.frustumCulled=false
    m.userData={...m.userData,viewerProp:true,bodyCarry104:true}
    added.push({m,allowed:plan.allowed})
   }
   for(const old of remaps.keys())old.dispose()
  }
  if(signal?.aborted||!added.length)return
  const attached=added.map(p=>p.m)
  release(loaded.scene,attached)
  loaded=null
  for(const m of attached)root.add(m)
  const choose=name=>{for(const p of added)p.m.visible=p.allowed.has(name)}
  choose(clip)
  return {choose,meshes:attached.map(m=>m.name),dispose(){
   if(!added.length)return
   for(const m of attached)m.removeFromParent()
   release({traverse(fn){attached.forEach(fn)}});added=[]
  }}
 }catch(err){
  if(!signal?.aborted)console.warn('已保留原组合，未补挂独立道具',String(err?.message||err))
 }finally{if(loaded)release(loaded.scene)}
}
