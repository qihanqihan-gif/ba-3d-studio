// R27.61 · the two physical targets have separate donor mixers, never nested clocks.
import * as T from 'three'
import {modelBytes} from '/shared/load-progress.js'
import {GLTFLoader} from '/vendor/GLTFLoader.js'
import {MotionPlayer} from '/engine.js'
import {buildAppearance} from '/shared/fitting-live.js'
import {uniqueNodes} from '/shared/fitting-drive.js'
import {hiddenMaskScale} from './look.js'
import {experiments} from '/trial.js'
export const clips={Cafe_Idle:'待机',Cafe_Walk:'走路',Cafe_Reaction:'互动',Formation_Idle:'编队待机',Formation_Pickup:'编队提起'}
export const methods=['原切口','身体留颈','中段','头部留颈']
export const paths=['身体原装','经演员转传','身体直驱']
export const catalog=new Map((await (await fetch('/catalog')).json()).map(x=>[x.id,x]))
export const byName=name=>{const a=[...catalog.values()].filter(x=>x.label===name);if(a.length!==1)throw Error('造型不唯一 '+name);return a[0].id}
const source=id=>'/wardrobe-source/'+id
const desc=id=>({...catalog.get(id),url:source(id)})
async function bytes(id,signal,notify){
 const res=await fetch(source(id),{signal})
 if(res.headers.get('x-fitting-degraded'))throw Error('造型「'+(catalog.get(id)?.label||id)+'」的模型版本与记录不一致（SHA 不一致），本次未应用；请刷新角色库后重试')
 if(!res.ok)throw Error('造型读取失败 '+res.status)
 const data=await modelBytes(res,notify)
 signal.throwIfAborted()
 const h=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('')
 if(h!==catalog.get(id).sha256)throw Error('造型「'+(catalog.get(id)?.label||id)+'」的模型版本已更新（旧 SHA），本次未应用；请刷新角色库后重试')
 return data
}
function model(gltf){
 const scene=new T.Scene(),target=new T.Group()
 scene.add(target);target.add(gltf.scene)
 Object.assign(scene,{target,model:gltf.scene,animations:gltf.animations,currentGLTF:gltf,mixer:new T.AnimationMixer(scene),
  stopAnimation(){this.mixer.stopAllAction()},queueRender(){}})
 const viewer=document.createElement('div');viewer.pause=()=>{}
 return {gltf,scene,viewer}
}
// The studio player owns mapping, source sampling, root motion and wearable tracks.
// Only the viewer's I/O and rendering shell are replaced by our isolated Three scene.
function player(target,donor){
 const p=new MotionPlayer(target.viewer)
 p._loadTarget=async d=>{p._targetUrl=d.url;return target.scene}
 p._loadDonor=async()=>donor
 return p
}
function release(groups){
 const objects=new Set()
 for(const g of groups)g?.traverse(o=>{
  for(const a of [o.geometry,o.skeleton])if(a)objects.add(a)
  for(const m of [].concat(o.material||[])){objects.add(m);for(const t of Object.values(m))if(t?.isTexture)objects.add(t)}
 })
 for(const obj of objects){if(obj.isTexture)obj.image?.close?.();obj.dispose?.()}
}
// Share only the validated bytes during a single build. Every loader receives
// an independent copy and creates private skeletons, materials and buffers.
function sourceReader(ids,signal,report){
 const pending=new Map(), count=new Set(ids).size
 let done=0, size=0
 function read(row){
  let tick=-Infinity
  const file=bytes(row.id,signal,report?info=>{
   if(performance.now()-tick<75||signal.aborted)return
   tick=performance.now()
   report(row.label+' · '+info.text)
  }:undefined)
  return file.then(data=>{
   signal.throwIfAborted()
   done++;size+=data.byteLength
   report?.('已核对 '+done+' / '+count+' 份试穿文件 · '+(size/1048576).toFixed(1)+' MiB')
   return data
  })
 }
 return async row=>{
  if(!row||!row.sha256||catalog.get(row.id)?.sha256!==row.sha256)throw Error('素材标识已变更')
  signal.throwIfAborted()
  if(!pending.has(row.id))pending.set(row.id,read(row))
  const data=await pending.get(row.id)
  signal.throwIfAborted()
  return data.slice(0)
 }
}
export async function create(actorId,headId,bodyId,donorId,{signal=new AbortController().signal,report}={}){
 const ids=[actorId,headId,bodyId,donorId],names=ids.map(id=>catalog.get(id).label)
 const owned=[],players=[]
 let appearance,direct,stock
 function dispose(){
  for(const p of players)p.dispose()
  release(owned.concat(direct?.modes.map(x=>x.combo?.group)||[]))
  appearance?.dispose();stock?.dispose()
 }
 try{
  const read=sourceReader(ids,signal,report)
  report?.('读取试穿模型和动作')
  const load=async id=>{const m=model(await new GLTFLoader().parseAsync(await read(catalog.get(id)),''));owned.push(m.scene);return m}
  const loads=await Promise.allSettled([load(actorId),load(bodyId),actorId===donorId?null:load(donorId),bodyId===donorId?null:load(donorId)])
  for(const q of loads)if(q.status==='rejected')throw q.reason
  const [actor,body,C1,C2]=loads.map(q=>q.value)
  const donor=C1||actor, A=player(actor,donor),B=player(body,C2||body);players.push(A,B)
  const pick={head:headId,body:bodyId,dy:0,halo:true}
  signal.throwIfAborted()
  report?.('装配头部和身体')
  appearance=await buildAppearance({id:actorId,root:actor.gltf.scene},pick,catalog,signal,read)
  // Partition once, at rest, before MotionPlayer.set moves the reference model.
  report?.('核对身体骨架')
  stock=await buildAppearance({id:bodyId,root:body.gltf.scene},{head:bodyId,body:bodyId,dy:0,halo:true},catalog,signal,read)
  const {rig}=stock.observe58.body
  direct=experiments({head:appearance.observe58.head,body:{rig}})
  // This private head copy is independent of the actor and body players.
  // Respect any existing driver, ambiguous node or animated visibility.
  const headUnit=appearance.observe58.head,spares=[]
  if(headId!==actorId){
   const actorNodes=uniqueNodes(actor.gltf.scene)
   for(const [name,node] of uniqueNodes(headUnit.gltf.scene)){
    if(!node?.isBone||actorNodes.has(name)||!/mask/i.test(name))continue
    for(let parent=node.parent;parent;parent=parent.parent){
     if(!/(?:_| )Head$/i.test(parent.name))continue
     spares.push({node,rest:node.scale.clone()})
     break
    }
   }
  }
  const original=new T.Group();original.add(rig.base,rig.top)
  const list=donor.gltf.animations.flatMap((a,index)=>Object.hasOwn(clips,a.name)&&a.duration>0?[{index,name:a.name,duration:a.duration,tracks:a.tracks.length,kind:'embedded'}]:[])
  if(!list.length)throw Error('供体没有本次使用的五类动作')
  const l={ids,names,rig,actor,body,appearance,stock,original,direct,list,players,pick,dispose,
   async set(name){
    const clip=list.find(x=>x.name===name)
    if(!clip)throw Error('供体缺少该片段')
    for(const q of direct.modes)q.combo?.setFixed(null)
    for(const [i,p] of players.entries()){
     const id=i?bodyId:actorId
     const state=await p.set(desc(id),desc(donorId),clip,{playing:false})
     if(state.mode!==(id===donorId?'native':'retarget')||state.experimental||state.clipIndex!==clip.index||state.duration!==clip.duration)throw Error('供体或模式变化')
    }
    l.accessoryRules=[]
    for(const {node,rest} of spares){
     node.scale.copy(rest)
     const scale=hiddenMaskScale(headUnit.gltf.animations,name,node.name,rest.toArray())
     if(scale===null)continue
     node.scale.setScalar(scale)
     l.accessoryRules.push({node:node.name,clip:name,scale})
    }
    l.duration=clip.duration;l.clip=clip;l.time=0
   },
   sample(t){
    l.time=Math.max(0,Math.min(t,l.duration))
    const s=Math.min(l.time,l.duration-1e-7)
    A._pose(s);B._pose(s)
    l.base=appearance.pose(l.probe)
    stock.pose(l.probe)
    direct.prepare()
   }
  }
  return l
 }catch(e){dispose();throw e}
}
