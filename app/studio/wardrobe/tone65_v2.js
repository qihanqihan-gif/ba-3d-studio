import {componentColor as v1ComponentColor} from './tone65.js'
import * as T from 'three'

// R27.74 74-A 肤色 v2 原型；74-H 校准为 v2.1；R27.042 042-C 校准为 v2.2；042-D 增加块内像素软遮罩 v2.3。
// 独立可切换实验；不改 tone65.js，不写共享贴图/GLB。
// 相对 v1 的改动（ruleVersion=r27.74-74h-tone65-v2.3）：
//  1) Face 组件放宽烘焙渐变容差：参考命中≥50%（原 70%）、24 级内≥85%（原 96%）、最大色差≤32（不变）；
//  2) Face 整件判据改按 UV 面积加权（原按样点计权，一小块纯色岛可掩盖主可见脸）；另加主皮肤大块（面积占比≥15%）保护：
//     任一大块未通过则整件保留原色（不半脸染色），夏/爱理/小春等整件保护角色继续保留原色；
//  3) Body 修复被误保护的皮肤连通块：纯肤色小块（n≥4、全部样点≤8、主色与参考差≤2、跨度≤8）允许染色；
//     烘焙渐变肤色块放宽到 命中≥75%、24 级内≥90%、最大色差≤32、跨度≤48（严格不劣于 v1）；
//  4) P1–P4 不变：主色与参考 RGB 差>4 的非肤色组件、Face 小面片(<12 样点)、按部件名/透明/多材质保护一律不染；P5 混色跨度>40 仍保护。
//  5) 74-H v2.1 校准：若主脸大块的失败原因仅为「最大色差超限」（near/near24 都达标），不再直接整件保护，
//     而是回退到 v1 该网格的判定（v1 可染则按 v1 染色，v1 也无把握则仍整件保护）；near/near24 失败仍整件保护。
//     离线 174 池：v2 脸部可染 89 → v2.1 109（恰好收回纯 max-only 20 个），near/near24 保护与夏/爱理/小春保护不变。
//  6) 042-C v2.2：Body 仅含≤10% 明显更暗花纹/阴影的肤色组件（如臂章）走暗纹豁免；整件纯参考肤色的小网格（如脖圈）
//     豁免 36 样点锚点阈值；不得放宽渔网混色保护与面部/眼睛保护。
//  7) 042-D 042-D1：仅对 Body 大组件（n≥96）启用块内像素软遮罩：参考肤色为主体（near≥55%、24 级内≥55%）、
//     明显更暗的网格/线条/绑带占比 10%–45%、且非肤色样点全部明显更暗（不亮于参考+4 且最大暗差≥24）时，
//     仅染接近原肤色的像素；着色器按像素暗差 smoothstep(24,80) 平滑衰减，深色渔网线/黑边保持原色。
//     面部与眼睛保护、既有 v2.2 组件判定保持不变。
const imageCache=new WeakMap()
const clamp01=x=>Math.max(0,Math.min(1,x))
const srgbToLinear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4
const linearToSrgb=x=>x<=.0031308?12.92*x:1.055*Math.pow(Math.max(0,x),1/2.4)-.055
const rgbDistance=(a,b)=>Math.max(...a.map((x,i)=>Math.abs(x-b[i])))
const partName=o=>String(o?.userData?.part||o?.name||'')
const skinFace=/^(?:.*[_\s-])?face$/i
const skinBody=/_(?:body|face)(?:_|$)/i
export const RULE_V2={
 ruleVersion:'r27.74-74h-tone65-v2.3',
 anchorRgbDiff:8, componentMinSamples:12, componentAnchorRgbDiff:4,
 faceNearRatio:.50, faceNear24Ratio:.85, faceMaxDist:32,
 bodyNearRatio:.75, bodyNear24Ratio:.90, bodyMaxDist:32,
 bodyMixedSpan:48, bodyTinyMinSamples:4, bodyTinyMaxDist:8, bodyTinyAnchorDiff:2, bodyMinAnchorNear:36,
 bodyDetailMaxFarRatio:.10, bodyDetailMaxDist:80,
 bodySoftMinSamples:96, bodySoftSkinNearRatio:.55, bodySoftSkinNear24Ratio:.55,
 bodySoftFarMinRatio:.10, bodySoftFarMaxRatio:.45, bodySoftBrightTolerance:4,
 bodySoftFarMinDark:24, bodySoftWeightNear:24, bodySoftWeightFar:80,
 majorSkinAreaShare:.15, meshMinHits:96, meshMinHitRatio:.72,
 maxOnlyFallbackV1:true
}
function fail(mode,reason,extra={}){
 return {ok:false,mode,message:reason,reason,changedMeshes:0,changedComponents:0,ruleVersion:RULE_V2.ruleVersion,...extra}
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
function modeOf(samples){
 const modes=new Map()
 for(const s of samples){
  const key=s.rgb.join(',')
  let row=modes.get(key)
  if(!row)modes.set(key,row={rgb:s.rgb.slice(),linear:[0,0,0],count:0})
  row.count++
  for(let c=0;c<3;c++)row.linear[c]+=s.linear[c]
 }
 const mode=[...modes.values()].sort((a,b)=>b.count-a.count)[0]
 mode.linear=mode.linear.map(x=>x/mode.count)
 return mode
}
function components(sampler){
 const {index,uv,geometry}=sampler,n=geometry.attributes.position.count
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
  if(!item)result.set(key,item={vertices:new Set(),samples:[],expected:0,uvArea:0})
  for(const i of ids)item.vertices.add(i)
  const a=ids[0],b=ids[1],c=ids[2]
  item.uvArea+=Math.abs((uv.getX(b)-uv.getX(a))*(uv.getY(c)-uv.getY(a))-(uv.getX(c)-uv.getX(a))*(uv.getY(b)-uv.getY(a)))/2
  const sampled=triangleSamples(sampler,ids)
  item.samples.push(...sampled.samples);item.expected+=sampled.expected
 }
 return [...result.values()]
}
function scaleFor(samples,colorRgb,desiredRgb){
 const src=colorRgb.map(x=>x/255),dst=desiredRgb.map(x=>x/255)
 const scale=src.map((base,c)=>{
  let low=base,high=base
  for(const s of samples){const x=s.rgb[c]/255;low=Math.min(low,x);high=Math.max(high,x)}
  const cap=high>base?(1-dst[c])/(high-base):1
  const floor=low<base?dst[c]/(base-low):1
  return clamp01(Math.min(cap,floor))
 })
 return {source:src,target:dst,scale,rgb:colorRgb.slice(),detailScale:Math.min(...scale)}
}
function softMaskFit(samples,reference,desired){
 const n=samples.length
 if(n<RULE_V2.bodySoftMinSamples)return null
 const mode=modeOf(samples)
 if(rgbDistance(mode.rgb,reference.rgb)>RULE_V2.componentAnchorRgbDiff)return null
 const d=samples.map(s=>rgbDistance(s.rgb,reference.rgb))
 const near=d.filter(x=>x<=8).length,near24=d.filter(x=>x<=24).length,max=Math.max(...d)
 if(near<n*RULE_V2.bodySoftSkinNearRatio||near24<n*RULE_V2.bodySoftSkinNear24Ratio)return null
 const far=samples.filter(s=>rgbDistance(s.rgb,reference.rgb)>24)
 if(far.length<n*RULE_V2.bodySoftFarMinRatio||far.length>n*RULE_V2.bodySoftFarMaxRatio)return null
 const dark=far.every(s=>s.rgb.every((x,c)=>x<=reference.rgb[c]+RULE_V2.bodySoftBrightTolerance)&&
  Math.max(...s.rgb.map((x,c)=>reference.rgb[c]-x))>=RULE_V2.bodySoftFarMinDark)
 if(!dark)return null
 let span=0
 for(let c=0;c<3;c++){let lo=255,hi=0;for(const s of samples){lo=Math.min(lo,s.rgb[c]);hi=Math.max(hi,s.rgb[c])}span=Math.max(span,hi-lo)}
 const skin=samples.filter((s,i)=>d[i]<=24)
 return {...scaleFor(skin,mode.rgb,desired.rgb),near,near24,max,span,samples:n,soft:true,
  softFarRatio:far.length/n,softFarCount:far.length}
}
function fitComponent(samples,reference,desired,face,allowSoft=false){
 const n=samples.length
 if(!n)return null
 const mode=modeOf(samples)
 const nd=rgbDistance(mode.rgb,reference.rgb)
 if(face&&nd>RULE_V2.componentAnchorRgbDiff)return null
 const d=samples.map(s=>rgbDistance(s.rgb,reference.rgb))
 const near=d.filter(x=>x<=8).length,near24=d.filter(x=>x<=24).length,max=Math.max(...d)
 let span=0
 for(let c=0;c<3;c++){let lo=255,hi=0;for(const s of samples){lo=Math.min(lo,s.rgb[c]);hi=Math.max(hi,s.rgb[c])}span=Math.max(span,hi-lo)}
 let ok=false
 if(face){
  if(n<RULE_V2.componentMinSamples)return null
  ok=near>=n*RULE_V2.faceNearRatio&&near24>=n*RULE_V2.faceNear24Ratio&&max<=RULE_V2.faceMaxDist
 }else{
  if(n<RULE_V2.bodyTinyMinSamples)return null
  // R27.042 042-C：主体是参考肤色，仅含少量（≤10%）明显更暗的烘焙花纹/阴影（如臂章）时仍视为皮肤色块。
  const far=samples.filter(s=>rgbDistance(s.rgb,reference.rgb)>24)
  const darkDetail=n>=RULE_V2.componentMinSamples&&nd<=RULE_V2.componentAnchorRgbDiff&&
   near>=n*RULE_V2.bodyNearRatio&&near24>=n*RULE_V2.bodyNear24Ratio&&
   far.length<=n*RULE_V2.bodyDetailMaxFarRatio&&far.every(s=>s.rgb.every((x,c)=>x<=reference.rgb[c]))&&
   max<=RULE_V2.bodyDetailMaxDist
  if(n<RULE_V2.componentMinSamples){
   ok=span<=RULE_V2.bodyMixedSpan&&nd<=RULE_V2.bodyTinyAnchorDiff&&near===n&&max<=RULE_V2.bodyTinyMaxDist&&span<=RULE_V2.bodyTinyMaxDist
  }else if(span<=RULE_V2.bodyMixedSpan||darkDetail){
   ok=(near>=n*RULE_V2.bodyNearRatio&&near24>=n*RULE_V2.bodyNear24Ratio&&max<=RULE_V2.bodyMaxDist)||darkDetail
  }
  if(!ok&&allowSoft){
   // R27.042 042-D1：大块混色皮肤按像素软遮罩，仅染近似参考肤色的像素，深色网格/线条保留原色。
   const soft=softMaskFit(samples,reference,desired)
   if(soft)return soft
  }
 }
 if(!ok)return null
 return {...scaleFor(samples,mode.rgb,desired.rgb),near,near24,max,span,samples:n}
}
function acceptedPart(mesh,reference,desired,face){
 const sampler=textureSampler(mesh),parts=components(sampler)
 const totalArea=parts.reduce((v,p)=>v+p.uvArea,0)||1
 let weightedNear=0
 const stats=[]
 for(const part of parts){
  const samples=part.samples,n=samples.length
  if(!n){stats.push({part,empty:true});continue}
  const d=samples.map(s=>rgbDistance(s.rgb,reference.rgb))
  const nearRef=d.filter(x=>x<=8).length
  const near24Ref=d.filter(x=>x<=24).length
  const mode=modeOf(samples)
  const st={part,samples,n,mode,nearRef,near24Ref,maxRef:Math.max(...d),complete:n===part.expected,uvArea:part.uvArea}
  stats.push(st)
  weightedNear+=part.uvArea*(nearRef/n)
 }
 const chosen=[]
 const allowSoft=!face&&/_(?:body)(?:_|$)/i.test(partName(mesh))
 for(const st of stats){
  if(st.empty||!st.complete)continue
  const mapped=fitComponent(st.samples,reference,desired,face,allowSoft)
  if(mapped)chosen.push({...st,mapped,area:st.uvArea})
 }
 if(face){
  const majors=stats.filter(st=>!st.empty&&st.mode&&rgbDistance(st.mode.rgb,reference.rgb)<=RULE_V2.componentAnchorRgbDiff&&st.uvArea>=totalArea*RULE_V2.majorSkinAreaShare)
  const blocking=[],softMaxOnly=[]
  for(const st of majors){
   if(st.complete&&chosen.some(c=>c.part===st.part))continue
   const maxOnly=st.complete&&st.n>=12&&st.nearRef/st.n>=RULE_V2.faceNearRatio&&st.near24Ref/st.n>=RULE_V2.faceNear24Ratio&&st.maxRef>RULE_V2.faceMaxDist
   if(maxOnly)softMaxOnly.push(st);else blocking.push(st)
  }
  if(blocking.length)return {chosen:[],protectedMajor:true}
  if(softMaxOnly.length){
   // v2.1：纯最大色差超限的主脸大块不再直接整件保护，回退到 v1 该网格判定。
   const fallback=[]
   for(const st of stats){
    if(st.empty||!st.complete||st.n<12)continue
    let mapped
    try { mapped=v1ComponentColor(st.samples,reference,desired,true) } catch { continue }
    if(!mapped)continue
    mapped.fallbackV1=true
    fallback.push({...st,mapped,area:st.uvArea})
   }
   const totalNear=stats.reduce((v,st)=>v+(st.empty?0:st.nearRef),0)
   const hits=fallback.reduce((v,c)=>v+c.nearRef,0)
   if(!fallback.length||hits<RULE_V2.meshMinHits||hits<totalNear*.72)
    return {chosen:[],protectedMajor:true,maxOnlyFallback:true}
   return {chosen:fallback,maxOnlyFallback:true}
  }
  if(!chosen.length)return {chosen:[]}
  const hits=chosen.reduce((v,c)=>v+c.mapped.near,0)
  const chosenWeighted=chosen.reduce((v,c)=>v+c.area*(c.nearRef/c.n),0)
  if(hits<RULE_V2.meshMinHits||chosenWeighted<weightedNear*RULE_V2.meshMinHitRatio)return {chosen:[]}
  return {chosen}
 }else{
  if(!chosen.length)return {chosen:[]}
  const anchor=chosen.reduce((a,b)=>a.mapped.near>b.mapped.near?a:b)
  // R27.042 042-C：整件都是参考肤色的小纯肤网格不因 36 样点锚点阈值被跳过。
  const pureSkin=chosen.every(p=>p.mapped.near===p.n&&rgbDistance(p.mapped.rgb,reference.rgb)<=2)
  if(anchor.mapped.near<RULE_V2.bodyMinAnchorNear&&!pureSkin)return {chosen:[]}
  return {chosen:chosen.filter(p=>rgbDistance(p.mapped.rgb,anchor.mapped.rgb)<=3)}
 }
}
function writeShaders(material){
 if(!['MeshBasicMaterial','MeshLambertMaterial','MeshPhongMaterial','MeshStandardMaterial','MeshPhysicalMaterial'].includes(material.type))
  throw Error('不支持的临时肤色材质 '+material.type)
 const originalKey=material.customProgramCacheKey?.bind(material)
 const softNear=(RULE_V2.bodySoftWeightNear/255).toFixed(6),softFar=(RULE_V2.bodySoftWeightFar/255).toFixed(6)
 material.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader
   .replace('#include <common>','#include <common>\nattribute float tone65Mask;\nattribute float tone65Soft;\nattribute vec3 tone65Source;\nattribute vec3 tone65Target;\nattribute vec3 tone65Scale;\nvarying float vTone65Mask;\nvarying float vTone65Soft;\nvarying vec3 vTone65Source;\nvarying vec3 vTone65Target;\nvarying vec3 vTone65Scale;')
   .replace('#include <begin_vertex>','#include <begin_vertex>\nvTone65Mask=tone65Mask;\nvTone65Soft=tone65Soft;\nvTone65Source=tone65Source;\nvTone65Target=tone65Target;\nvTone65Scale=tone65Scale;')
  shader.fragmentShader=shader.fragmentShader
   .replace('#include <common>','#include <common>\nvarying float vTone65Mask;\nvarying float vTone65Soft;\nvarying vec3 vTone65Source;\nvarying vec3 vTone65Target;\nvarying vec3 vTone65Scale;')
  const point='#include <map_fragment>'
  if(!shader.fragmentShader.includes(point))throw Error('临时肤色着色器缺少贴图采样点')
  shader.fragmentShader=shader.fragmentShader.replace(point,point+`
   vec3 tone65Original=clamp(diffuseColor.rgb,vec3(0.0),vec3(1.0));
   vec3 tone65RGB=mix(12.92*tone65Original,1.055*pow(tone65Original,vec3(1.0/2.4))-0.055,step(vec3(0.0031308),tone65Original));
   vec3 tone65Delta=tone65RGB-vTone65Source;
   vec3 tone65Color=clamp(vTone65Target+tone65Delta*mix(vec3(1.0),vTone65Scale,step(vec3(0.0),(vTone65Target-vTone65Source)*tone65Delta)),vec3(0.0),vec3(1.0));
   vec3 tone65Linear=mix(tone65Color/12.92,pow((tone65Color+0.055)/1.055,vec3(2.4)),step(vec3(0.04045),tone65Color));
   float tone65Weight=vTone65Mask;
   if(vTone65Soft>0.5){
    vec3 tone65Deficit=max(vTone65Source-tone65RGB,vec3(0.0));
    float tone65Dark=max(max(tone65Deficit.r,tone65Deficit.g),tone65Deficit.b);
    tone65Weight*=1.0-smoothstep(${softNear},${softFar},tone65Dark);
   }
   diffuseColor.rgb=mix(diffuseColor.rgb,tone65Linear,tone65Weight);`)
 }
 material.customProgramCacheKey=()=>`${originalKey?.()||''}|tone65-v2.3-soft`
}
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
 const mask=new Float32Array(count),soft=new Float32Array(count),source=new Float32Array(count*3),target=new Float32Array(count*3),scale=new Float32Array(count*3)
 for(const part of chosen){
  for(const i of part.part.vertices){
   mask[i]=1
   soft[i]=part.mapped.soft?1:0
   for(let c=0;c<3;c++){
    source[i*3+c]=part.mapped.source[c]
    target[i*3+c]=part.mapped.target[c]
    scale[i*3+c]=part.mapped.scale[c]
   }
  }
 }
 geometry.setAttribute('tone65Mask',new T.BufferAttribute(mask,1))
 geometry.setAttribute('tone65Soft',new T.BufferAttribute(soft,1))
 geometry.setAttribute('tone65Source',new T.BufferAttribute(source,3))
 geometry.setAttribute('tone65Target',new T.BufferAttribute(target,3))
 geometry.setAttribute('tone65Scale',new T.BufferAttribute(scale,3))
 for(const key of ['position','normal'])if(originalGeometry.attributes[key])geometry.setAttribute(key,originalGeometry.attributes[key])
 const material=originalMaterial.clone()
 try{writeShaders(material)}catch(error){disposeTint({geometry,originalGeometry,material});throw error}
 material.needsUpdate=true
 return {mesh,originalGeometry,originalMaterial,geometry,material,components:chosen.length,
  softComponents:chosen.filter(x=>x.mapped.soft).length,
  detailScale:Math.min(...chosen.map(x=>x.mapped.detailScale))}
}

export function makeToneV2(take){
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
  if(mode==='off')return {ok:true,mode,message:'已恢复原色',changedMeshes:0,changedComponents:0,ruleVersion:RULE_V2.ruleVersion}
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
     bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb,ruleVersion:RULE_V2.ruleVersion}
   const plans=[];let skipped=0,protectedMajor=0,fallbackV1=0
   for(const mesh of candidates){
    try{
     const picked=acceptedPart(mesh,reference,desired,mode==='body')
     if(picked.maxOnlyFallback)fallbackV1++
     if(picked.protectedMajor)protectedMajor++
     if(picked.chosen.length)plans.push(makeStage(mesh,picked.chosen));else skipped++
    }catch{skipped++}
   }
   if(mode==='body'&&protectedMajor>0){
    for(const p of plans)disposeTint(p)
    return fail(mode,'主脸区域命中不足，整件保留原色（不半脸染色）。',{bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb,checkedMeshes:candidates.length,protectedMeshes:skipped,protectedMajor,ruleVersion:RULE_V2.ruleVersion})
   }
   if(mode==='head'&&!plans.some(p=>/_body(?:_|$)/i.test(partName(p.mesh)))){
    for(const p of plans){disposeTint(p)}
    return fail(mode,'只认出了颈缘或小块区域，身体保留原色。',{bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb,ruleVersion:RULE_V2.ruleVersion})
   }
   if(!plans.length)return fail(mode,protectedMajor?'主脸区域命中不足，整件保留原色（不半脸染色）。':'没有把握识别整片脸部，已保留原色。',
    {bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb,checkedMeshes:candidates.length,protectedMeshes:skipped,protectedMajor,ruleVersion:RULE_V2.ruleVersion})
   try{
    for(const plan of plans){
     plan.mesh.geometry=plan.geometry;plan.mesh.material=plan.material;installed.push(plan)
    }
   }catch(error){
    for(const plan of plans)if(!installed.includes(plan)){disposeTint(plan)}
    restore();throw error
   }
   current=mode
   const softComponents=plans.reduce((n,p)=>n+p.softComponents,0)
   return {ok:true,mode,message:mode==='head'?'按头部肤色调整身体（v2.3）。配饰和混色衣装保留原色；大块混色皮肤按像素软遮罩，深色网格线保持原色。':'按身体原主人的肤色调整脸部（v2.3）。烘焙渐变容差已放宽；纯最大色差超限回退 v1 染色。',
    changedMeshes:plans.length,changedComponents:plans.reduce((n,p)=>n+p.components,0),softComponents,protectedMeshes:skipped,protectedMajor,maxOnlyFallback:fallbackV1>0,maxOnlyFallbackMeshes:fallbackV1,
    bodyFaceRgb:bodyFace.rgb,headFaceRgb:selectedFace.rgb,targetRgb:desired.rgb,ruleVersion:RULE_V2.ruleVersion,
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
 return {apply,compare,dispose(){if(dead)return;restore();dead=true},get mode(){return current},ruleVersion:RULE_V2.ruleVersion}
}
