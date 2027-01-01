// The caller owns the loaded GLB. No DOM, filenames, labels or per-character rules.
import {T} from './fitting-runtime.js'
import {activePlate,mouthDriver} from '/shared/fitting-face.js'
import {profile} from './fitting-neck.js'
import {profileAxis} from './fitting-ring-axis.js'
const vec=()=>new T.Vector3()
function check(b,msg){if(!b)throw Error(msg)}
// R27.043 043-B1：剔除 EyeMouth 里采样到贴图纯色背景的占位嘴面片（关卡原件 NPC 的固定 32 面岛）。
function dropPlaceholder(idx,uv){
 const tris=[],used=new Set()
 for(let k=0;k<idx.count;k+=3)tris.push([idx.getX(k),idx.getX(k+1),idx.getX(k+2)])
 for(const t of tris)for(const v of t)used.add(v)
 const parent=new Map();for(const v of used)parent.set(v,v)
 const find=x=>{while(parent.get(x)!==x){parent.set(x,parent.get(parent.get(x)));x=parent.get(x)}return x}
 const unite=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent.set(a,b)}
 for(const t of tris){unite(t[0],t[1]);unite(t[1],t[2])}
 const groups=new Map()
 for(const t of tris){const r=find(t[0]);if(!groups.has(r))groups.set(r,[]);groups.get(r).push(t)}
 const drop=new Set()
 for(const ts of groups.values()){
  if(ts.length<28||ts.length>36)continue
  let u0=1,u1=0,v0=1,v1=0;const vs=new Set()
  for(const t of ts)for(const v of t){vs.add(v);u0=Math.min(u0,uv.getX(v));u1=Math.max(u1,uv.getX(v));v0=Math.min(v0,uv.getY(v));v1=Math.max(v1,uv.getY(v))}
  if(vs.size>=20&&vs.size<=30&&u0>=0&&u0<.03&&v0>.72&&v0<.85&&Math.abs(u1-.241)<.03&&Math.abs(v1-.957)<.03)for(const t of ts)drop.add(t)
 }
 if(!drop.size)return Array.from(idx.array)
 const keep=[];for(const t of tris)if(!drop.has(t))keep.push(...t)
 return keep
}
// Split at rest on the source rig, keeping original texture coordinates and image references.
export async function sample(g,m,split=true,geometryOnly=false,loose=false){
 // R26.75 隔离副本：无环（halo=0）允许保留无环；多个光环仍因归属不清分流。
 // DSH 隔离试验：允许 1-4 个光环节点一并随头；超过 4 个仍分流。
 if(!geometryOnly&&m.halo.length>4)check(false,'多个光环归属待分流')
 const haloIds=geometryOnly||m.halo.length===0?[]:m.halo
 const ids=geometryOnly?[m.body,m.head,m.neck]:[m.body,m.head,m.neck,...haloIds,...m.mouths]
 const deps=await Promise.all(ids.map(i=>g.parser.getDependency('node',i)))
 const body=deps[0],head=deps[1],neck=deps[2]
 const rest=deps.slice(3)
 const halo=haloIds.length?rest.splice(0,haloIds.length):[]
 const mouths=rest
 const extras=m.extraNodes||[]
 const extraObjs=await Promise.all(extras.map(e=>g.parser.getDependency('node',e.node)))
  g.scene.updateMatrixWorld(true)
  const top=new T.Group(),base=new T.Group()
  const joint=new Set();head.traverse(o=>joint.add(o))
  const extraLists=extras.map((e,i)=>[extraObjs[i],e])
  let expectedPrims=m.parts.length
  for(const e of extras)expectedPrims+=e.parts.length
  let pure=0,faces=0,carried=0,mixed=0,neckFaces=0,strip=0

  function extract(o,part,partCount=m.parts.length){
   const geo=o.geometry,idx=geo.index, count=geo.attributes.position.count
   check(idx&&o.material.color&&!Array.isArray(o.material)&&(!o.material.map||geo.attributes.uv),'不支持的子网格 '+o.name)
   const pos=new Float32Array(count*3),p=vec()
   for(let i=0;i<count;i++)o.getVertexPosition(i,p).applyMatrix4(o.matrixWorld).toArray(pos,i*3)
   const combined=!!(part&&typeof part==='object'&&partCount===1)
   function add(to,indices){
    if(!indices.length)return
    const sub=new T.BufferGeometry()
    sub.setAttribute('position',new T.BufferAttribute(pos,3))
    if(geo.attributes.uv)sub.setAttribute('uv',geo.attributes.uv)
    sub.setIndex(indices)
    const props={map:o.material.map,color:o.material.color,side:T.DoubleSide,alphaTest:o.material.alphaTest||(o.material.transparent ? .3 : 0)}
    const lit=part.name && /_(body|hair)/i.test(part.name)
    if(lit)sub.computeVertexNormals()
    const mat=lit
      ? T.MeshLambertMaterial ? new T.MeshLambertMaterial(props)
        : new T.MeshStandardMaterial({...props,roughness:1,metalness:0})
      : new T.MeshBasicMaterial(props)
    const mesh=new T.Mesh(sub,mat)
    // Preserve original indices at UV seams. Only update vertices actually drawn.
    const used=Uint32Array.from(new Set(indices))
    mesh.frustumCulled=false
    mesh.resample=()=>{
     for(const i of used){
      // Mouth morphs collapse unused tiles. Draw exactly one uncollapsed
      // template on the head's own skin and change only its selected tile.
      if(part==='mouth'&&o.isSkinnedMesh)o.applyBoneTransform(i,p.fromBufferAttribute(geo.attributes.position,i))
      else o.getVertexPosition(i,p)
      p.applyMatrix4(o.matrixWorld).toArray(pos,i*3)
     }
     sub.attributes.position.needsUpdate=true
     if(lit)sub.computeVertexNormals()
    }
    mesh.userData.part=combined?part.name+'_Face':(part.name||part)
    if(part==='mouth'){mat.polygonOffset=true;mat.polygonOffsetFactor=-1; mat.polygonOffsetUnits=-1}
    to.add(mesh);return mesh
   }
   if(part==='mouth'||part==='halo'){add(top,Array.from(idx.array));return}
   check(idx.count===part.triangles*3&&o.isSkinnedMesh,'模型分片变化')
   const pname=part.name||''
   const isFace=!combined&&/_face$/i.test(pname)
   // 043-B1：口型/面部材质命名别名（FieldMouth、NeutralMouth、Character_Mouth 等）随头显示。
   if(/_(hair|hair_\d+|eyebrow|eyemouth|eyemoutn|eyemouth\d+)$/i.test(pname)||/(?:fieldmouth|neutralmouth|character_mouth)$/i.test(pname)){
    add(top,/eyemouth$/i.test(pname)&&geo.attributes.uv?dropPlaceholder(idx,geo.attributes.uv):Array.from(idx.array));return
   }
   const extraPart=!combined&&!isFace&&!/_body(?:_|$)/i.test(pname)&&!loose
   if(extraPart)check((/_(alpha|hair_alpha|eyebrow|eyelash(?:es)?|eye|eyeline|sunglass)_?\d*$/i.test(pname)||/_face_\d+$/i.test(pname)||/mouth$/i.test(pname)||/_white$/i.test(pname))&&(part.mixed===0||/_alpha$/i.test(pname)),'需核对材质 '+pname)
   const a=geo.attributes.skinIndex,w=geo.attributes.skinWeight,t=[],b=[]
   const inHead=(o.skeleton?.bones||[]).map(b=>joint.has(b))
   check(inHead.includes(true),'骨架索引不符')
   const score=new Float32Array(count)
   for(let i=0;i<count;i++)for(let k=0;k<4;k++)if(inHead[a.getComponent(i,k)])score[i]+=w.getComponent(i,k)
   if(isFace){
    // Some outfits use the face material for a separate neck island. Keep whole
    // connected components with the wearer before probing a fused neck.
    const parent=Int32Array.from({length:count},(_,i)=>i)
    function root(i){while(i!==parent[i]){parent[i]=parent[parent[i]];i=parent[i]}return i}
    const groups=new Map()
    for(let i=0;i<idx.count;i+=3){
     const x=root(idx.getX(i))
     parent[root(idx.getX(i+1))]=x;parent[root(idx.getX(i+2))]=x
    }
    for(let i=0;i<idx.count;i++){
     const v=idx.getX(i),id=root(v)
     if(!groups.has(id))groups.set(id,new Set())
     groups.get(id).add(v)
    }
    const low=new Set(),fused=new Set()
    for(const [id,vs] of groups){
     const w=Array.from(vs,i=>score[i])
     if(w.some(n=>n<.001)&&w.reduce((a,b)=>a+b,0)<w.length*.5)low.add(id)
     else if(w.some(n=>n<.001)&&w.reduce((a,b)=>a+b,0)>w.length*.75)fused.add(id)
    }
    for(let i=0;i<idx.count;i++)(low.has(root(idx.getX(i)))?b:t).push(idx.getX(i))
    check(t.length+b.length===idx.count&&b.length%3===0,'面部分组失败')
    // Some Face islands include a strip of neck. Move only whole triangles
    // to the body side. Accept this partition only if a ring closes at rest.
    const next=[],extra=[]
    if(split&&fused.size)for(let j=0;j<t.length;j+=3){
     const vertices=t.slice(j,j+3)
     const neck=fused.has(root(t[j]))&&vertices.some(i=>score[i]<.4)
     ;(neck?extra:next).push(...vertices)
    }
    if(extra.length&&extra.length<=3*64){
     strip=extra.length/3

     add(top,next);add(base,b.concat(extra))
    }else{add(top,t);add(base,b)}
    neckFaces+=b.length/3+strip;return
   }
   let take=0
   for(let i=0;i<idx.count;i+=3){
    const v=[idx.getX(i),idx.getX(i+1),idx.getX(i+2)]
    const keep=v.every(x=>score[x]>=.999)
    if(keep)take++
    ;(keep?t:b).push(...v)
   }
   check(take===part.head,'权重清点与运行时不一致')
   if(!extraPart){faces+=idx.count/3;pure+=take;carried+=b.length/3;mixed+=part.mixed}
   add(top,t);add(base,b)
  }
  let seen=0
  function walk(root,parts,prefix){
   let local=0
   root.traverse(o=>{
    if(!o.isMesh)return
    const n=g.parser.associations.get(o)?.primitives
    const basePart=parts[n]
    if(basePart&&basePart.omit){local++;return}
    const part=basePart&&prefix?{...basePart,name:prefix+basePart.name}:basePart
    check(part&&o.skeleton.bones&&o.skeleton.bones.includes(head),'骨架索引不符')
    if(!geometryOnly||(part&&parts.length===1)||/_(face|body)$/i.test(part.name))extract(o,/_EyeMouth_Mouth_\d+$/.test(part.name)?'mouth':part,parts.length)
    local++
   })
   check(local===parts.length,'模型分片变化')
   seen+=local
  }
  walk(body,m.parts,'')
  for(const [obj,e] of extraLists)walk(obj,e.parts,'@'+e.node+'|')
  check(expectedPrims>0&&seen===expectedPrims&&faces===carried+pure&&carried>0,'身体分片不完整')
  if(geometryOnly)return {m,top,base,strip,anchor:head.matrixWorld.clone(),neck:neck.getWorldPosition(vec())}
  const lips=mouths.filter(o=>o.isMesh&&o.morphTargetInfluences?.[0]===0)
  const embedded=m.parts.filter(p=>/_EyeMouth_Mouth_\d+$/.test(p.name))
  const mouthless=lips.length+embedded.length===0
  check(mouthless||lips.length+embedded.length===1,'无法确认唯一可见嘴型')
  if(lips.length)extract(lips[0],'mouth')
  let haloCount=0
  for(const h of halo){
   h.traverse(o=>{if(o.isMesh){extract(o,'halo');haloCount++}})
  }
  if(halo.length){
   check(haloCount>0,'光环网格缺失')
  }
  const gpos=o=>o.getWorldPosition(vec())
  const lip=top.children.find(child=>child.userData.part==='mouth')
  const mouth=mouthless?{select(){},reset(){},plate(){return null}}:mouthDriver(lip,mouths.filter(o=>o.isMesh&&o.material?.map))
  const ownMouth=mouthless?()=>{}:()=>mouth.select(activePlate(mouths))
  ownMouth()
  return {m,top,base,strip,mouth,ownMouth,anchor:head.matrixWorld.clone(),neck:gpos(neck),
   update(section,probe=null){
    g.scene.updateMatrixWorld(true)
    this.anchor.copy(head.matrixWorld)
    neck.getWorldPosition(this.neck)
    const hit=mesh=>!probe||probe.has(mesh.geometry.attributes.position.array)
    if(section!=='head')for(const mesh of base.children)if(hit(mesh))mesh.resample()
    if(section!=='body')for(const mesh of top.children)if(hit(mesh))mesh.resample()
   }}

}

export async function bindHead(g,m,options){
 // R27.043 043-A3 隔离原型：可开关的“按颈轴归一化高度重新切环”，默认关闭，原 251 池路径不变。
 const axisOn=options?.ring==='axis'||m.ring==='axis'||globalThis.__BA_FITTING_AXIS_RING__===true
 if(axisOn){
  let info
  try{
   const full=await sample(g,m,false,false,true)
   info=profileAxis(full)
  }catch(error){
   info={reason:String(error?.message||error).slice(0,120),points:[],mode:'axis'}
  }
  info.id=m.id;info.sha256=m.sha256;info.mode='axis';info.split=false;info.strip=0
  return info
 }
 const test=await sample(g,m,true,true)
 let info=profile(test)
 if(test.strip&&info.reason)info=profile(await sample(g,m,false,true))
 else info.split=test.strip>0
 // Resolve slots by material name for real previews that include hair and eyes.
 info.id=m.id;info.sha256=m.sha256
 info.strip=info.split?test.strip:0
 return info
}

export async function poseHead(g,m,info){
 check(info.id===m.id&&info.sha256===m.sha256,'造型版本变化，请重新分析接缝')
 const axis=info.mode==='axis'
 const result=await sample(g,m,axis?false:info.split===true,false,axis)
 const points=info.points.map(p=>{
  const point={...p}
  for(const [role,group] of [['top',result.top],['base',result.base]]){
   point[role]=p[role].map(ref=>{
    const slots=group.children.map((child,i)=>child.userData.part===ref.part?i:-1).filter(i=>i>=0)
    check(slots.length===1,'未能唯一定位颈部材质')
    return {...ref,slot:slots[0]}
   })
  }
  return point
 })
 result.profile={...info,points}
 return result
}
