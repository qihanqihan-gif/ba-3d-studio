// Dialog only. Measure the frozen actor in model space, never its live scene root.
import {T} from './fitting-runtime.js'
const noShoes='没有识别到双脚鞋底，暂不能比高。'
const notStanding='请先让演员站立待机，再打开试穿。'
const vec=()=>new T.Vector3()
const bones=['Thigh','Calf','Foot']
const sides=['L','R']
const fail=reason=>({reason})

// Use vertices bound to a foot or toe on the Body mesh. Hair, clothing
// hanging below the shoes, weapons, and unused vertices are not floor probes.
export function support(unit){
 const scene=unit.source.scene,legs=sides.map(()=>({min:Infinity,count:0,chain:[]}))
 scene.updateMatrixWorld(true)
 scene.traverse(o=>{
  const key=/^Bip001[_ ]([LR])[_ ](Thigh|Calf|Foot)$/i.exec(o.name)
  if(!key)return
  const leg=legs[sides.indexOf(key[1].toUpperCase())]
  const k=bones.findIndex(n=>n.toLowerCase()===key[2].toLowerCase())
  leg.chain[k]=leg.chain[k]===undefined?o.getWorldPosition(vec()):null
 })
 for(const {chain} of legs){
  if(!chain[0]||!chain[1]||!chain[2])return fail(noShoes)
  for(const k of [0,1]){
   const d=chain[k].clone().sub(chain[k+1])
   if(!(d.length()>.01 && d.y/d.length()>.70))return fail(notStanding)
  }
 }
 const pos=vec()
 scene.traverse(o=>{
  if(!o.isSkinnedMesh)return
  const part=unit.m.parts[unit.source.parser.associations.get(o)?.primitives]
  if(!/_body(?:_|$)/i.test(part?.name||''))return
  const {skinIndex:j,skinWeight:w}=o.geometry.attributes
  if(!j||!w||!o.geometry.index)return
  const joints=o.skeleton.bones.map(b=>{
   const m=/^Bip001[_ ]([LR])[_ ](?:Foot|Toe\d*)$/i.exec(b.name)
   return m?sides.indexOf(m[1].toUpperCase()):-1
  })
  for(const i of new Set(o.geometry.index.array)){
   let left=0,right=0
   for(let k=0;k<4;k++){
    const side=joints[j.getComponent(i,k)]
    if(side===0)left+=w.getComponent(i,k)
    if(side===1)right+=w.getComponent(i,k)
   }
   if(Math.max(left,right)<.65)continue
   const leg=legs[left>right?0:1]
   o.getVertexPosition(i,pos).applyMatrix4(o.matrixWorld)
   if(!(pos.distanceTo(leg.chain[2])<.20))continue
   leg.min=Math.min(leg.min,pos.y);leg.count++
  }
 })
 if(legs.some(l=>l.count<4||!Number.isFinite(l.min)||l.chain[2].y-l.min<-.005||l.chain[2].y-l.min>.12))return fail(noShoes)
 if(Math.abs(legs[0].min-legs[1].min)>.018)return fail('双脚高度不同，请换成站立待机。')
 const anchor=legs[0].chain[2].clone().lerp(legs[1].chain[2],.5)
 anchor.y=Math.min(legs[0].min,legs[1].min)
 return {anchor,feet:legs.map(l=>l.min)}
}

// Local vertex data is already posed. Never read the preview scale back
// into the next measurement or use a world-space bounding box for the feet.
export function crown(top,matrix){
 let y=-Infinity
 const v=vec()
 for(const mesh of top.children){
  if(mesh.userData.part==='halo')continue
  const geo=mesh.geometry
  for(const i of geo.index.array){
   v.fromBufferAttribute(geo.attributes.position,i)
   if(matrix)v.applyMatrix4(matrix)
   y=Math.max(y,v.y)
  }
 }
 return y
}

export function baseline(ref,body){
 const left=support(ref),right=ref===body?left:support(body)
 if(left.reason||right.reason)return fail(left.reason||right.reason)
 const height=crown(ref.rig.top)-left.anchor.y
 if(!(height>0&&Number.isFinite(height)))return fail('原套高度无法核对。')
 return {height,left,right}
}
export function compare(base,combo){
 if(base.reason)return base
 const height=crown(combo.face,combo.face.matrix)-base.right.anchor.y
 const factor=base.height/height
 if(!Number.isFinite(factor)||factor<.80||factor>1.25)return fail('比例差异较大，暂不比高。')
 const position=base.left.anchor.clone().addScaledVector(base.right.anchor,-factor)
 return {factor,position,base:base.height,height}
}
