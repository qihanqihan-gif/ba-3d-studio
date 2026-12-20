// Both the dialog and the stage use the actor's LOCAL motion. Never copy
// the stage's placement, the player's scale or a previous outfit into the rig.
import {activePlate,plates} from './fitting-face.js'
import {fittingEyes} from '/face.js'
function check(ok,reason){if(!ok)throw Error(reason)}
function visit(root,fn){
 if(root.userData?.sessionAppearance)return
 fn(root)
 for(const child of root.children)visit(child,fn)
}
export function uniqueNodes(root){
 const map=new Map()
 visit(root,o=>{if(o.name&&!o.isMesh)map.set(o.name,map.has(o.name)?null:o)})
 return map
}
export function captureActor(actor){
 const nodes=uniqueNodes(actor.root),meshes=new Set()
 for(const [name,o] of nodes)if(o)nodes.set(name,{
  name, position:o.position.clone(),quaternion:o.quaternion.clone(),scale:o.scale.clone()
 })
 visit(actor.root,o=>{if(o.isMesh)meshes.add(o.name)})
 return {nodes,meshes,lip:activePlate(plates(actor.root)),id:actor.id,clipLabel:actor.clipLabel||'',clip:typeof actor.clip==='string'?actor.clip:actor.clip?.name||''}
}
export function actorMeshes(root,names){
 const found=[]
 visit(root,o=>{if(o.isMesh&&names.has(o.name))found.push(o)})
 check(found.length>0,'当前演员的原网格与试穿清单不符')
 return found
}
function linksFor(unit,reference,live,same){
 const list=[]
 // Get all offsets before applying any pose. Input rest nodes may also be
 // the head's private copy. The scene's original skeleton stays untouched.
 const nodes=uniqueNodes(unit.gltf.scene)
 // A seat can place an entire actor through ordinary transforms above the
 // pelvis. The "isBone" flag describes skin membership, not motion ownership.
 const hips=[...nodes.values()].filter(o=>o&&/pelvis$/i.test(o.name))
 const carriage=new Set()
 if(hips.length===1){
  for(let o=hips[0];o && o!==unit.gltf.scene;o=o.parent){
   if(!o.name||!reference.get(o.name)||!live.get(o.name))break
   carriage.add(o)
  }
 }
 const found=new Set()
 for(const [name,to] of nodes){
  const from=live.get(name),ref=reference.get(name)
  if(!to||!from||!ref||!to.parent||!ref.parent)continue
  const rootMotion=carriage.has(to)
  if(!same&&!rootMotion&&(!to.isBone||to.parent.name!==ref.parent.name))continue
  const delta=to.quaternion.clone().multiply(ref.quaternion.clone().invert())
  if(rootMotion&&!same)check(ref.scale.toArray().every(v=>Number.isFinite(v)&&Math.abs(v)>1e-8),'根节点缩放异常，无法安全试穿')
  const scale=rootMotion&&!same?to.scale.clone().divide(ref.scale):null
  list.push({from,to,delta,base:to.position.clone().sub(ref.position),same,scale})
  if(to.isBone||rootMotion)found.add(name)
 }
 check(list.length>=12 && [...found].some(n=>/(?:_| )Head$/i.test(n)),'没有找到可靠的头部控制链')
 if(!same)check([...found].some(n=>/pelvis$/i.test(n))&&[...found].filter(n=>/(?:UpperArm|Thigh|Calf|Forearm)$/i.test(n)).length>=6,'身体控制链差异过大')
 return list
}
export function bindDrive(original,head,body,nodes){
 const reference=uniqueNodes(original.gltf.scene)
 const links=linksFor(body,reference,nodes,body===original)
 if(head!==body&&head===original)links.push(...linksFor(head,reference,nodes,true))
 if(head!==original)links.push(...fittingEyes(head.gltf.scene,original.gltf.scene,nodes))
 return links
}
export function drive(links){
   for(const {from,to,same,delta,scale,base,eye} of links){
    if(eye){
     to.position.copy(from.position).sub(eye.sourcePosition).applyMatrix4(eye.displacementBasis).add(eye.targetPosition)
     for(const axis of ['x','y','z']){
      const start=eye.sourceScale[axis]
      to.scale[axis]=eye.targetScale[axis]*(Math.abs(start)>1e-6?from.scale[axis]/start:1)
     }
     continue
    }
    if(same){
     to.position.copy(from.position);to.quaternion.copy(from.quaternion);to.scale.copy(from.scale)
    }else{
     to.quaternion.copy(delta).multiply(from.quaternion).normalize()
     if(scale){to.position.copy(base).add(from.position);to.scale.copy(scale).multiply(from.scale)}
    }
   }
}
