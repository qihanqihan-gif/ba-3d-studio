import * as T from 'three'
import {completeProps102} from '/studio/props.js'
import {GLTFLoader} from '/vendor/GLTFLoader.js'
import {addTake} from './append58.js'
import {digest} from './actors58.js'
import {clipDisplayLabel} from '/motion-labels.js'
const ident=d=>String(d.id).replace(/^r11:/,'')
export async function sources58(){
 const r=await fetch('/api/r12-actors',{cache:'no-store'})
 if(!r.ok)throw Error('暂时无法读取学生目录')
 return (await r.json()).actors.filter(a=>a.available!==false&&a.ready!==false&&a.motionPolicy!=='native-only'&&/^[\w~-]{1,100}$/.test(ident(a))).map(a=>({...a,key:ident(a),title:a.name||a.label||a.sourceName})).sort((a,b)=>Number(b.primaryClass==='student')-Number(a.primaryClass==='student')||a.title.localeCompare(b.title,'zh-CN'))
}
export async function clips58(d,signal){
 const r=await fetch('/api/r12-motion/'+encodeURIComponent(d.key),{signal})
 if(!r.ok)throw Error('这位来源的动作目录暂不可用')
 const rows=(await r.json()).clips
 return rows.filter(c=>c.ready&&c.duration>0&&Number.isInteger(c.index)).map(c=>({...c,title:clipDisplayLabel(c)||c.name}))
}
function shell(gltf){
 const scene=new T.Scene(),target=new T.Group()
 scene.add(target);target.add(gltf.scene)
 Object.assign(scene,{target,model:gltf.scene,animations:gltf.animations,currentGLTF:gltf,mixer:new T.AnimationMixer(scene),stopAnimation(){this.mixer.stopAllAction()},queueRender(){}})
 const viewer=document.createElement('div');viewer.pause=()=>{}
 return {gltf,scene,viewer}
}
function parse(bytes){
 const manager=new T.LoadingManager()
 manager.setURLModifier(url=>{if(/^(blob:|data:)/.test(url))return url;throw Error('仅接受内嵌资源模型')})
 return new GLTFLoader(manager).parseAsync(bytes.slice(0),'')
}
const yieldFrame=()=>new Promise(ok=>setTimeout(ok,0))
const props={translation:'position',rotation:'quaternion',scale:'scale'}
function dispose(g){
 if(!g)return
 const seen=new Set()
 g.scene.traverse(o=>{
  if(!o.isMesh)return
  o.geometry.dispose();o.skeleton?.dispose()
  for(const m of [].concat(o.material||[])){
   for(const t of Object.values(m))if(t?.isTexture&&!seen.has(t)){seen.add(t);t.dispose();t.image?.close?.()}
   m.dispose()
  }
 })
}
export async function generate58(row,base,d,c,signal,message=()=>{},expect=null){
 if(row.assetRef?.kind!=='local'||!base||!row.gltf.parser.json.asset?.extras?.assembly46||row.gltf.parser.json.skins?.length!==1)throw Error('请选择已合并的单骨架人物')
 signal.throwIfAborted()
 const {MotionPlayer}=await import('/engine.js')
 const url='/stage-models/'+encodeURIComponent(d.key)
 const r=await fetch(url,{signal})
 if(!r.ok)throw Error('无法读取动作来源')
 const bytes=await r.arrayBuffer(),hash=await digest(bytes)
 if(expect&&expect!==hash)throw Error('动作来源已更新，未覆盖场景')
 message('正在匹配骨架…')
 let g,h,player,baked
 try{
  g=await parse(base);h=await parse(bytes);signal.throwIfAborted()
  const dst=shell(g),src=shell(h)
  player=new MotionPlayer(dst.viewer)
  player._loadTarget=async a=>{player._targetUrl=a.url;return dst.scene}
  player._loadDonor=async()=>src
  // Only the extra borrowed take in an explicit stage export hides the
  // independent accessory. Its initial scale and every native take stay intact.
  const parked=new Set([...completeProps102(g).values()].map(r=>r.root))
  const fields=[]
  g.scene.traverse(o=>{
   const node=g.parser.associations.get(o)?.nodes
   if(node==null||g.parser.json.nodes[node].matrix)return
   for(const [path,key] of Object.entries(props))fields.push({node,path,key,o,initial:o[key].toArray()})
  })
  const stat=await player.set({id:'local:'+row.assetRef.sha256,label:row.name,url:'local:'+row.assetRef.sha256},{...d,id:d.key,label:d.title,url},c,{playing:false})
  if(stat.mode!=='retarget'||stat.experimental||!stat.mapped||stat.clip!==c.name||!Number.isFinite(stat.duration)||stat.duration<=0)throw Error('这段动作没有可靠的骨架映射')
  const n=Math.max(2,Math.ceil(stat.duration*60-.0001)+1)
  if(n*fields.length>16000000)throw Error('片段过长，请改选较短片段')
  const times=new Float32Array(n)
  for(const f of fields)f.values=new Float32Array(n*f.initial.length)
  let last=performance.now()
  for(let i=0;i<n;i++){
   const t=i*stat.duration/(n-1)
   times[i]=t
   player._pose(Math.min(t,Math.max(0,stat.duration-1e-6)))
   for(const f of fields)f.o[f.key].toArray(f.values,i*f.initial.length)
   if(performance.now()-last>17){
    message('正在准备动作 · '+Math.round(i*100/n)+'%')
    await yieldFrame();signal.throwIfAborted();last=performance.now()
   }
  }
  signal.throwIfAborted()
  for(const root of parked){
    const channel=fields.find(f=>f.o===root&&f.path==='scale')
    if(channel&&channel.initial.length===3)channel.values.fill(0)
  }
  const tracks=fields.filter(f=>f.values.some((x,i)=>Math.abs(x-f.initial[i%f.initial.length])>1e-6))
  const moved=tracks.filter(f=>f.values.some((x,i)=>Math.abs(x-f.values[i%f.initial.length])>1e-5)).length
  if(!tracks.length)throw Error('没有读到有效的姿势或动作')
  const desc={source:d.key,hash,index:c.index,name:c.name},label=d.title+' · '+c.title
  const original=new Uint8Array(base)
  const out=addTake(original,{name:label,times,tracks,extras:{borrow58:desc}})
  message('正在核对新动作…')
  baked=await parse(out.buffer);signal.throwIfAborted()
  const clip=baked.animations.at(-1)
  if(clip.name!==label||clip.tracks.length!==tracks.length||Math.abs(clip.duration-stat.duration)>1e-4)throw Error('写入动作后回读不一致')
  const ids=new Map()
  row.gltf.scene.traverse(o=>{const id=row.gltf.parser.associations.get(o)?.nodes;if(id!=null)ids.set(id,o.uuid)})
  // GLTFLoader substitutes a UUID for unnamed nodes. Relink on the actual live instance.
  const channels=baked.parser.json.animations.at(-1).channels
  for(const [i,tr]of clip.tracks.entries()){
   const target=channels[i].target,uid=ids.get(target.node)
   if(!uid||!Object.hasOwn(props,target.path))throw Error('目标关节缺失')
   tr.name=uid+'.'+props[target.path]
  }
  return {desc,clip,out,mapped:stat.mapped,moved,frames:n,label}
 }finally{
  player?.dispose();dispose(g);dispose(h);dispose(baked)
 }
}
export async function rebuild58(row,base,desc){
 if(typeof desc?.source!=='string'||!/^[a-f0-9]{64}$/.test(desc.hash)||!Number.isInteger(desc.index)||typeof desc.name!=='string')throw Error('存档的动作引用不完整')
 const d=(await sources58()).find(a=>a.key===desc.source)
 if(!d)throw Error('原动作来源不可用')
 const c=(await clips58(d)).find(x=>x.index===desc.index&&x.name===desc.name)
 if(!c)throw Error('找不到原动作片段')
 return generate58(row,base,d,c,new AbortController().signal,undefined,desc.hash)
}
