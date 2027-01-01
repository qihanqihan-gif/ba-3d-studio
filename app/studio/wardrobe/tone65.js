import * as T from 'three'

// Isolated, reversible skin-color matching for the R27.66 action-room take.
// Source rigs are read only; only a clone of the visible target mesh/material
// receives the temporary shader attributes.

const imageCache=new WeakMap()
const clamp01=x=>Math.max(0,Math.min(1,x))
const srgbToLinear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4
const linearToSrgb=x=>x<=.0031308?12.92*x:1.055*Math.pow(Math.max(0,x),1/2.4)-.055
const rgbDistance=(a,b)=>Math.max(...a.map((x,i)=>Math.abs(x-b[i])))
const partName=o=>String(o?.userData?.part||o?.name||'')
const skinFace=/^(?:.*[_\s-])?face$/i
const skinBody=/_(?:body|face)(?:_|$)/i

function fail(mode,reason,extra={}){
 return {ok:false,mode,message:reason,reason,changedMeshes:0,changedComponents:0,...extra}
}
function walkMeshes(root){
 const out=[]
 root?.traverse?.(o=>{if(o.isMesh)out.push(o)})
 return out
}
function pixelsFor(texture){
 if(!texture?.isTexture)throw Error('肤色纹理未能确认')
 if(imageCache.has(texture))return imageCache.get(texture)
 const image=texture.image||texture.source?.data
 const width=image?.width||image?.naturalWidth,height=image?.height||image?.naturalHeight
 if(!width||!height)throw Error('肤色贴图尚未可读')
 let data
 if(image.data&&ArrayBuffer.isView(image.data))data=image.data
 else{
  let canvas,ctx
  if(typeof OffscreenCanvas==='function')canvas=new OffscreenCanvas(width,height)
  else if(typeof document!=='undefined')canvas=document.createElement('canvas')
  if(!canvas)throw Error('当前环境不能读取纹理像素')
  canvas.width=width;canvas.height=height;ctx=canvas.getContext('2d',{willReadFrequently:true})
  if(!ctx)throw Error('肤色纹理读取器不可用')
  ctx.drawImage(image,0,0,width,height)
  data=ctx.getImageData(0,0,width,height).data
 }
 const result={width,height,data}
 imageCache.set(texture,result)
 return result
}
function textureSampler(mesh){
 const geometry=mesh.geometry,material=mesh.material
 if(Array.isArray(material)||!material?.map||!material.color)throw Error('没有可确认的单一 Face/Body 材质贴图')
 if(material.opacity<.98||material.transparent||material.vertexColors||geometry.attributes.color)
  throw Error('材质含透明或顶点色，保留原色')
 const texture=material.map
 if(texture.colorSpace!==T.SRGBColorSpace)throw Error('肤色贴图色彩空间未确认')
 const index=geometry.index,channel=Number.isInteger(texture.channel)?texture.channel:0
 const uv=geometry.getAttribute(channel===0?'uv':'uv'+channel)
 if(!index||!uv||uv.itemSize<2)throw Error('Face/Body 三角形或 UV 不完整')
 const pixels=pixelsFor(texture),sampleTexture=texture.clone()
 if(sampleTexture.matrixAutoUpdate)sampleTexture.updateMatrix()
 const base=[material.color.r,material.color.g,material.color.b]
 function sample(u,v){
  const q=sampleTexture.transformUv(new T.Vector2(u,v))
  const x=Math.max(0,Math.min(pixels.width-1,Math.floor(q.x*pixels.width)))
  const y=Math.max(0,Math.min(pixels.height-1,Math.floor(q.y*pixels.height)))
  const off=(y*pixels.width+x)*4,a=pixels.data[off+3]
  if(a<250)return null
  const linear=[0,1,2].map(k=>srgbToLinear(pixels.data[off+k]/255)*base[k])
  return {linear,rgb:linear.map(c=>Math.round(clamp01(linearToSrgb(c))*255))}
 }
 return {geometry,index,uv,sample}
}
function triangleSamples(sampler,ids){
 const {uv,sample}=sampler
 const v=ids.map(i=>[uv.getX(i),uv.getY(i)])
 const center=[(v[0][0]+v[1][0]+v[2][0])/3,(v[0][1]+v[1][1]+v[2][1])/3]
 const samples=[]
 for(const p of v){const x=sample(p[0]*.75+center[0]*.25,p[1]*.75+center[1]*.25);if(x)samples.push(x)}
 const mid=sample(center[0],center[1]);if(mid)samples.push(mid)
 return {samples,valid:samples.length,expected:4}
}
function mainColor(samples,label,minSamples=24){
 if(samples.length<minSamples)throw Error(label+' 的 Face UV 有效样点不足')
 const modes=new Map()
 for(const s of samples){
  const key=s.rgb.join(',')
  let row=modes.get(key)
  if(!row)modes.set(key,row={rgb:s.rgb.slice(),linear:[0,0,0],count:0})
  row.count++
  for(let c=0;c<3;c++)row.linear[c]+=s.linear[c]
 }
 const mode=[...modes.values()].sort((a,b)=>b.count-a.count)[0]
 const near=samples.filter(s=>rgbDistance(s.rgb,mode.rgb)<=8).length
 if(near<Math.max(12,samples.length*.08))throw Error(label+' 的 Face 主色把握不足')
 mode.linear=mode.linear.map(x=>x/mode.count)
 return {...mode,samples:samples.length,coverage:near/samples.length}
}
function faceColor(root,label){
 const meshes=walkMeshes(root).filter(m=>skinFace.test(partName(m)))
 if(!meshes.length)throw Error(label+' 缺少 Face 材质')
 const all=[]
 for(const mesh of meshes){
  const sampler=textureSampler(mesh)
  for(let j=0;j<sampler.index.count;j+=3){
   const ids=[sampler.index.getX(j),sampler.index.getX(j+1),sampler.index.getX(j+2)]
   all.push(...triangleSamples(sampler,ids).samples)
  }
 }
 return mainColor(all,label)
}
function components(sampler){
 const {index,geometry}=sampler,n=geometry.attributes.position.count
 const parent=Int32Array.from({length:n},(_,i)=>i)
 const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}return i}
 for(let j=0;j<index.count;j+=3){
  const a=root(index.getX(j)),b=root(index.getX(j+1)),c=root(index.getX(j+2))
  parent[b]=a;parent[c]=a
 }
 const result=new Map()
 for(let j=0;j<index.count;j+=3){
  const ids=[index.getX(j),index.getX(j+1),index.getX(j+2)],key=root(ids[0])
  let item=result.get(key)
  if(!item)result.set(key,item={vertices:new Set(),samples:[],expected:0})
  for(const i of ids)item.vertices.add(i)
  const sampled=triangleSamples(sampler,ids)
  item.samples.push(...sampled.samples);item.expected+=sampled.expected
 }
 return [...result.values()]
}
export function componentColor(samples,reference,desired,face){
 if(samples.length<12)return null
 const color=mainColor(samples,face?'脸部':'身体',12)
 const d=samples.map(s=>rgbDistance(s.rgb,reference.rgb))
 const near=d.filter(x=>x<=8).length
 if(face){
  // Face only. Blush and painted shadows are not a reason to skip both cheeks.
  // A substantial, gently shaded island on Face can be a separate cheek.
  // Require its exact base mode, significant support and no colour outlier.
  const softFace=samples.length>=96&&rgbDistance(color.rgb,reference.rgb)<=1&&
   near*3>=samples.length*2&&d.every(x=>x<=24)
  if(rgbDistance(color.rgb,reference.rgb)>4||(!softFace&&near<samples.length*.7)||
     d.filter(x=>x<=24).length<samples.length*.96||d.some(x=>x>32))return null
 }else{
  const far=[]
  for(let i=0;i<samples.length;i++)if(d[i]>24)far.push(samples[i])
  // R27.042 042-C：主体是参考肤色，仅含少量明显更暗的烘焙花纹/阴影（如臂章）时仍按肤色处理。
  const darkDetail=rgbDistance(color.rgb,reference.rgb)<=4&&samples.length>=12&&near>=samples.length*.9&&
   far.length<=samples.length*.1&&far.every(s=>s.rgb.every((x,c)=>x<=reference.rgb[c]))&&Math.max(...d)<=80
  if(near<samples.length*.9||(d.some(x=>x>24)&&!darkDetail))return null
 }
 const src=color.rgb.map(x=>x/255),dst=desired.rgb.map(x=>x/255)
 const scale=src.map((base,c)=>{
   let low=base,high=base
   for(const s of samples){const x=s.rgb[c]/255;low=Math.min(low,x);high=Math.max(high,x)}
   const cap=high>base?(1-dst[c])/(high-base):1
   const floor=low<base?dst[c]/(base-low):1
   return clamp01(Math.min(cap,floor))
 })
 return {source:src,target:dst,scale,rgb:color.rgb,detailScale:Math.min(...scale),near}
}
function acceptedPart(mesh,reference,desired,face){
 const sampler=textureSampler(mesh),parts=components(sampler),chosen=[]
 let total=0
 for(const part of parts){
  total+=part.samples.filter(s=>rgbDistance(s.rgb,reference.rgb)<=8).length
  if(part.samples.length!==part.expected)continue
  let mapped
  try{mapped=componentColor(part.samples,reference,desired,face)}catch{mapped=null}
  if(mapped)chosen.push({...part,mapped})
 }
 if(!chosen.length)return []
 if(face){
  // Changing only an ear or the rim of the neck is not a success.
  const hits=chosen.reduce((v,p)=>v+p.mapped.near,0)
  if(hits<96||hits<total*.72)return []
 }else{
  // Protect trim with a different near-white base colour.
  const anchor=chosen.reduce((a,b)=>a.mapped.near>b.mapped.near?a:b)
  // R27.042 042-C：整件都是参考肤色的小纯肤网格（如原脸/颈圈，32 样点）不因 36 样点锚点阈值被跳过。
  const pureSkin=chosen.every(p=>p.mapped.near===p.samples.length&&rgbDistance(p.mapped.rgb,reference.rgb)<=2)
  if(anchor.mapped.near<36&&!pureSkin)return []
  return chosen.filter(p=>rgbDistance(p.mapped.rgb,anchor.mapped.rgb)<=3)
 }
 return chosen
}
function writeShaders(material){
 if(!['MeshBasicMaterial','MeshLambertMaterial','MeshPhongMaterial','MeshStandardMaterial','MeshPhysicalMaterial'].includes(material.type))
  throw Error('不支持的临时肤色材质 '+material.type)
 const originalKey=material.customProgramCacheKey?.bind(material)
 material.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader
   .replace('#include <common>','#include <common>\nattribute float tone65Mask;\nattribute vec3 tone65Source;\nattribute vec3 tone65Target;\nattribute vec3 tone65Scale;\nvarying float vTone65Mask;\nvarying vec3 vTone65Source;\nvarying vec3 vTone65Target;\nvarying vec3 vTone65Scale;')
   .replace('#include <begin_vertex>','#include <begin_vertex>\nvTone65Mask=tone65Mask;\nvTone65Source=tone65Source;\nvTone65Target=tone65Target;\nvTone65Scale=tone65Scale;')
  shader.fragmentShader=shader.fragmentShader
   .replace('#include <common>','#include <common>\nvarying float vTone65Mask;\nvarying vec3 vTone65Source;\nvarying vec3 vTone65Target;\nvarying vec3 vTone65Scale;')
  const point='#include <map_fragment>'
  if(!shader.fragmentShader.includes(point))throw Error('临时肤色着色器缺少贴图采样点')
  shader.fragmentShader=shader.fragmentShader.replace(point,point+`
   vec3 tone65Original=clamp(diffuseColor.rgb,vec3(0.0),vec3(1.0));
   vec3 tone65RGB=mix(12.92*tone65Original,1.055*pow(tone65Original,vec3(1.0/2.4))-0.055,step(vec3(0.0031308),tone65Original));
   vec3 tone65Delta=tone65RGB-vTone65Source;
   vec3 tone65Color=clamp(vTone65Target+tone65Delta*mix(vec3(1.0),vTone65Scale,step(vec3(0.0),(vTone65Target-vTone65Source)*tone65Delta)),vec3(0.0),vec3(1.0));
   vec3 tone65Linear=mix(tone65Color/12.92,pow((tone65Color+0.055)/1.055,vec3(2.4)),step(vec3(0.04045),tone65Color));
   diffuseColor.rgb=mix(diffuseColor.rgb,tone65Linear,vTone65Mask);`)
 }
 material.customProgramCacheKey=()=>`${originalKey?.()||''}|tone65-v1`
}
// The fitting rig owns both animated buffers. A geometry disposal event also
// releases its GPU attributes. Leave borrowed buffers attached to their owner.
// This contract was present for the previous, one-way tint in R27.61.
function disposeTint({geometry,originalGeometry,material}){
 for(const key of Object.keys(geometry.attributes)){
  if(geometry.getAttribute(key)===originalGeometry.getAttribute(key))geometry.deleteAttribute(key)
 }
 if(geometry.index&&geometry.index===originalGeometry.index)geometry.setIndex(null)
 geometry.dispose()
 material.dispose()
}
function makeStage(mesh,chosen){
 const originalGeometry=mesh.geometry,originalMaterial=mesh.material
 if(Array.isArray(originalMaterial))throw Error('多材质身体分片保留原色')
 const geometry=originalGeometry.clone(),count=geometry.attributes.position.count
 const mask=new Float32Array(count),source=new Float32Array(count*3),target=new Float32Array(count*3),scale=new Float32Array(count*3)
 for(const part of chosen){
  for(const i of part.vertices){
   mask[i]=1
   for(let c=0;c<3;c++){
    source[i*3+c]=part.mapped.source[c]
    target[i*3+c]=part.mapped.target[c]
    scale[i*3+c]=part.mapped.scale[c]
   }
  }
 }
 geometry.setAttribute('tone65Mask',new T.BufferAttribute(mask,1))
 geometry.setAttribute('tone65Source',new T.BufferAttribute(source,3))
 geometry.setAttribute('tone65Target',new T.BufferAttribute(target,3))
 geometry.setAttribute('tone65Scale',new T.BufferAttribute(scale,3))
 // The fitting rig updates these attributes while the actor moves.
 for(const key of ['position','normal'])if(originalGeometry.attributes[key])geometry.setAttribute(key,originalGeometry.attributes[key])
 const material=originalMaterial.clone()
 try{writeShaders(material)}catch(error){disposeTint({geometry,originalGeometry,material});throw error}
 material.needsUpdate=true
 return {mesh,originalGeometry,originalMaterial,geometry,material,components:chosen.length,
  detailScale:Math.min(...chosen.map(x=>x.mapped.detailScale))}
}

export function makeTone(take){
 const installed=[]
 let current='off',dead=false
 function restore(){
  while(installed.length){
   const x=installed.pop()
   if(x.mesh.geometry===x.geometry)x.mesh.geometry=x.originalGeometry
   if(x.mesh.material===x.material)x.mesh.material=x.originalMaterial
   disposeTint(x)
  }
  current='off'
 }
 function apply(mode='off'){
  if(dead)return fail(mode,'肤色模块已释放')
  if(!['off','head','body'].includes(mode))return fail(mode,'肤色模式无效')
  restore()
  if(mode==='off')return {ok:true,mode,message:'已恢复原色',changedMeshes:0,changedComponents:0}
  const l=take?.l,group=take?.group,bodyGroup=group?.children?.[0],headGroup=group?.children?.[1]
  const bodyFaceRoot=l?.rig?.top,headFaceRoot=l?.appearance?.observe58?.head?.rig?.top
  if(!bodyGroup||!headGroup||!bodyFaceRoot||!headFaceRoot)
   return fail(mode,'当前 take 缺少可核对的头部或身体 rig')
  try{
   const bodyFace=faceColor(bodyFaceRoot,'身体本人头部')
   const selectedFace=faceColor(headFaceRoot,'候选头部')
   const desired=mode==='head'?selectedFace:bodyFace
   const reference=mode==='head'?bodyFace:selectedFace
   const targetRoot=mode==='head'?bodyGroup:headGroup
   const regex=mode==='head'?skinBody:skinFace
   const candidates=walkMeshes(targetRoot).filter(m=>regex.test(partName(m)))
   if(!candidates.length)return fail(mode,mode==='head'?'候选身体没有可核对的 Body/Face 网格':'候选头部没有可核对的 Face 网格',
    {bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb})
   if(rgbDistance(reference.rgb,desired.rgb)<4)
    return {ok:true,mode,message:'两边原本肤色接近，保留原色。',changedMeshes:0,changedComponents:0,
     bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb}
   const plans=[];let skipped=0
   for(const mesh of candidates){
    try{
     const chosen=acceptedPart(mesh,reference,desired,mode==='body')
     if(chosen.length)plans.push(makeStage(mesh,chosen));else skipped++
    }catch{skipped++}
   }
   if(mode==='head'&&!plans.some(p=>/_body(?:_|$)/i.test(partName(p.mesh)))){
    for(const p of plans){disposeTint(p)}
    return fail(mode,'只认出了颈缘或小块区域，身体保留原色。',{bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb})
   }
   if(!plans.length)return fail(mode,'没有把握识别整片脸部，已保留原色。',
    {bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb,checkedMeshes:candidates.length,protectedMeshes:skipped})
   try{
    for(const plan of plans){
     plan.mesh.geometry=plan.geometry;plan.mesh.material=plan.material;installed.push(plan)
    }
   }catch(error){
    for(const plan of plans)if(!installed.includes(plan)){disposeTint(plan)}
    restore();throw error
   }
   current=mode
   return {ok:true,mode,message:mode==='head'?'按头部肤色调整身体。配饰和小块皮肤可能保留原色。':'按身体原主人的肤色调整脸部。耳缘等细小区域可能保留原色。',
    changedMeshes:plans.length,changedComponents:plans.reduce((n,p)=>n+p.components,0),protectedMeshes:skipped,
    bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb,targetRgb:desired.rgb,
    highlightDetailScale:Math.round(Math.min(...plans.map(p=>p.detailScale))*1000)/1000}
  }catch(error){
   restore()
   return fail(mode,String(error?.message||error))
  }
 }
 function compare(value){
  if(dead)return
  for(const x of installed)if(x.mesh.material===x.originalMaterial||x.mesh.material===x.material)
   x.mesh.material=value?x.originalMaterial:x.material
 }
 return {apply,compare,dispose(){if(dead)return;restore();dead=true},get mode(){return current}}
}
