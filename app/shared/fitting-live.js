// A transient replacement of the actor's visible skin. No timeline, actor,
// motion controller, transform or persistence object is replaced.
import {plates,activePlate} from './fitting-face.js'
import {T,loader} from '/fitting-runtime.js'
import {bindDrive,drive,uniqueNodes,actorMeshes} from './fitting-drive.js'
import {assembly,placeSeam} from '/fitting-neck.js'
import {bindHead,poseHead} from '/fitting-parts.js'

function check(ok,reason){if(!ok)throw Error(reason)}
function release(roots){
 const objects=new Set()
 for(const root of roots)root?.traverse(o=>{
  objects.add(o.geometry);objects.add(o.skeleton)
  for(const m of [].concat(o.material||[])){
   objects.add(m)
   for(const tex of Object.values(m))if(tex?.isTexture)objects.add(tex)
  }
 })
 for(const o of objects){if(o?.isTexture)o.image?.close?.();o?.dispose?.()}
}
async function readUnit(m,signal){
 const res=await fetch('/fitting-source/'+encodeURIComponent(m.id),{cache:'no-store',signal})
 check(!res.headers.get('x-fitting-degraded'),m.label+'的模型版本与记录不一致（旧 SHA），本次未应用；请刷新后重试。')
 check(res.ok,m.label+'的文件缺失或版本不一致')
 const data=await res.arrayBuffer()
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('')
 check(sha===m.sha256,m.label+'的模型版本已更新（旧 SHA），本次未应用；请刷新后重试。')
 return data
}
async function fetchUnit(m,needRig,owned,signal,read){
 const data=await read(m,signal)
 signal.throwIfAborted()
 const gltf=await (await loader()).parseAsync(data,'')
 owned.push(gltf.scene)
 signal.throwIfAborted()
 if(!needRig)return {gltf}
 const info=await bindHead(gltf,m)
 check(!info.reason,info.reason)
 const rig=await poseHead(gltf,m,info)
 owned.push(rig.top,rig.base)
 return {gltf,rig}
}
export async function buildAppearance(actor,pick,catalog,signal,read=readUnit){
 const owned=[]
 try{
  const ids=[...new Set([actor.id,pick.head,pick.body])]
  const loaded=await Promise.allSettled(ids.map(id=>fetchUnit(catalog.get(id),id===pick.head||id===pick.body,owned,signal,read)))
  for(const item of loaded)if(item.status==='rejected')throw item.reason
  const [original,head,body]=[actor.id,pick.head,pick.body].map(id=>loaded[ids.indexOf(id)].value)
  signal.throwIfAborted()
  const links=bindDrive(original,head,body,uniqueNodes(actor.root))
  const hip=links.find(l=>/pelvis$/i.test(l.to.name))
  const combo=assembly(head.rig,body.rig)
  owned.push(combo.group)
  combo.group.name='Fitting84'
  combo.group.userData.sessionAppearance=true
  combo.face.matrixAutoUpdate=false
  for(const x of combo.face.children)if(x.userData.part==='halo')x.visible=pick.halo
  const origNames=new Set()
  original.gltf.scene.traverse(o=>{if(o.isMesh)origNames.add(o.name)})
  const originals=root=>actorMeshes(root,origNames)
  let meshes=originals(actor.root),lips=plates(actor.root)
  const masks=new Map()
  let mounted=false,disposed=false,first=true,last=null
  const cache=new Float64Array(links.length*10)
  let partial=false
  function pose(probe=null){
   // A partial pose cannot satisfy a later full update, even at the same time.
   let index=0,changed=first||partial||!!probe
   partial=!!probe
   for(const {from} of links){
    for(const p of [from.position,from.quaternion,from.scale]){
     if(!changed&&(cache[index]!==p.x||cache[index+1]!==p.y||cache[index+2]!==p.z||(p.isQuaternion&&cache[index+3]!==p.w)))changed=true
     p.toArray(cache,index);index+=p.isQuaternion?4:3
    }
   }
   // A talking frame can change only the mouth, with all bones stationary.
   head.rig.mouth.select(activePlate(lips))
   if(!changed)return last
   first=false
   drive(links)
   if(head===body)head.rig.update(undefined,probe)
   else{
    head.rig.update('head',probe)
    body.rig.update('body',probe)
   }
   if(probe)return null
   const seam=placeSeam(combo,head.rig,body.rig,pick.dy)
   check(Number.isFinite(seam.after),'领口采样无效')
   last=seam
   return seam
  }
  const {createTone}=await import('./tone-adapter.js')
  const tone=await createTone({bodyGroup:combo.group.children[0],headGroup:combo.group.children[1],bodyFaceRoot:body.rig.top,headFaceRoot:head.rig.top})
  let toneReady=false
  const skin={root:actor.root,pick,pose,observe58:{combo,head,body},
   // Compare the actual two pivots in actor-local space on inspection only.
   alignment(){
    if(!hip)return null
    const expected=this.root.worldToLocal(hip.from.getWorldPosition(new T.Vector3()))
    const actual=hip.to.getWorldPosition(new T.Vector3())
    return {pelvisMm:expected.distanceTo(actual)*1000,
      driven:links.filter(l=>l.scale).map(l=>l.from.name)}
   },
   rebind(root){
    if(root===this.root)return
    const nodes=uniqueNodes(root),sources=links.map(l=>nodes.get(l.from.name))
    check(sources.every(Boolean),'动作骨架已更换')
    meshes=originals(root);lips=plates(root);head.rig.mouth.reset()
    for(const [mesh,mask] of masks)mesh.layers.mask=mask
    masks.clear()
    this.root=root
    links.forEach((l,i)=>l.from=sources[i])
    first=true
    this.mount()
    pose()
   },
   mount(){
    for(const mesh of new Set([...meshes,...lips])){masks.set(mesh,mesh.layers.mask);mesh.layers.mask=0}
    this.root.add(combo.group);mounted=true
    if(!toneReady){
     const result=tone.set(pick.tone||'off',pick.toneRule||'v1')
     this.toneResult=result
     if(result?.ok){pick.tone=result.mode||pick.tone||'off';pick.toneRule=result.ruleVersion?'v2':(pick.toneRule||'v1')}
     toneReady=true
    }
   },
   setTone(mode,rule=this.pick.toneRule||'v1'){
    const result=tone.set(mode,rule)
    if(result?.ok){this.pick.tone=mode;this.pick.toneRule=rule;this.toneResult=result}
    return result
   },
   get tone(){return tone},
   dispose(){
    if(disposed)return
    disposed=true
    tone.dispose()
    if(mounted)combo.group.removeFromParent()
    for(const [mesh,mask] of masks)mesh.layers.mask=mask
    head.rig.mouth.reset()
    release(owned)
   }}
  return skin
 }catch(e){release(owned);throw e}
}
