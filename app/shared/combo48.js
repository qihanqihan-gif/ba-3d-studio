// One approved asset, many actor instances. No user-supplied node names or model URLs.
import {variant} from './parts47.js'
export const hash48='66289f89f7d80d702fdcb748e15044504dd25dc1c13e5a61b92712fa2bd7d002'
export const local48='local:'+hash48
export const title48='若藻（泳装）头 × 夏身'
export const parts48=[
 {key:'mask',title:'狐面',node:131,name:'Assembly_Prop_0',triangles:592},
 {key:'milk',title:'牛奶盒',node:129,name:'bone_Milk',triangles:88},
 {key:'halo',title:'光环',node:56,name:'Wakamo_Original_Halo',triangles:250}
]
let pending
export async function master48(){
  pending??=(async()=>{
    const r=await fetch('/assemblies60/'+hash48+'.glb',{cache:'no-store'})
    if(!r.ok)throw Error('找不到组合底模，请核对个人目录。')
    const b=await r.arrayBuffer()
    const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('')
    if(sha!==hash48)throw Error('组合底模已变化，不能沿用这份配件表。')
    return b
  })().catch(e=>{pending=null;throw e})
  return (await pending).slice(0)
}
export function keys48(value){
  if(!Array.isArray(value)||value.length>parts48.length||new Set(value).size!==value.length||
    value.some(k=>!parts48.some(p=>p.key===k)))throw Error('配件选择无效。')
  return parts48.map(p=>p.key).filter(k=>value.includes(k))
}
export async function download48(hidden){
  const keys=keys48(hidden),bytes=variant(new Uint8Array(await master48()),parts48,keys)
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([bytes],{type:'model/gltf-binary'}))
  link.download='NatsuWakamo'+(keys.length?'-hide-'+keys.join('-'):'')+'.glb'
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000)
}
const byRoot=new WeakMap(),prior=new WeakMap()
function meshes(root){
  let result=byRoot.get(root)
  if(!result){
    const all=[]
    root.traverse(n=>{if(n.isMesh)all.push(n)})
    result=parts48.map(p=>{
      const choices=all.filter(n=>(n.name===p.name||n.userData?.name===p.name)&&
        n.geometry?.index?.count===3*p.triangles&&!n.morphTargetInfluences?.length)
      return choices.length===1?choices[0]:null
    })
    if(result.every(Boolean))byRoot.set(root,result)
  }
  return result
}
// Layers belong to an object, never a material. Animation remains free to set visibility and scale.
// Removing a veto restores exactly the original layers, never forces a prop on.
export function apply48(root,hidden=[]){
  if(!root)return
  meshes(root).forEach((n,i)=>{
    if(!n)return
    if(hidden.includes(parts48[i].key)){
      if(!prior.has(n))prior.set(n,n.layers.mask)
      n.layers.mask=0
    }else if(prior.has(n)){n.layers.mask=prior.get(n);prior.delete(n)}
  })
}
export function info48(root){
  if(!root)return []
  return meshes(root).map((node,i)=>({key:parts48[i].key,found:!!node,mask:node?.layers.mask,
   node:node?.uuid,mesh:node?.name,visible:node?.visible,scale:node?.scale?.toArray()}))
}
export function change48(row,root,hidden){
  const keys=keys48(hidden)
  if(!root||meshes(root).some((n,i)=>!n&&keys.includes(parts48[i].key)))throw Error('当前姿态缺少对应配件，已保留原设置。')
  if(keys.length)row.hiddenParts48=keys
  else delete row.hiddenParts48
  apply48(root,keys)
}
const tokens=new WeakMap()
export function token48(owner){
  if(!tokens.has(owner))tokens.set(owner,crypto.randomUUID())
  return tokens.get(owner)
}
export function assert48(row,ref,id){
  if(!row||!ref||ref.id!==id||ref.asset!==hash48||ref.token!==token48(row))
    throw Error('演员已更换或场景已重开，请重新选择。')
}
export function ref48(owner,id,index,root,hidden,selected,clip){
  return {id,asset:hash48,ordinal:index+1,token:token48(owner),selected,
    hidden:[...(hidden||[])],clip,parts:info48(root)}
}
