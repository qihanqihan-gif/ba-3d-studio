// Detect the original two sides of a seam in bind space,
// then reuse their vertex indices under skinning (including UV duplicates).
import {T} from './fitting-runtime.js'
const v=()=>new T.Vector3()
const point=(mesh,i)=>v().fromBufferAttribute(mesh.geometry.attributes.position,i)
const mm=p=>p.clone().multiplyScalar(1000)
const key=p=>p.toArray().map(x=>Math.round(x*100000)).join('/')
export function border(group,anchor,length,faceOnly,radius=1.55){
 const edges=new Map(),vertices=new Map()
 let chin=Infinity
 group.children.forEach((mesh,slot)=>{
  const name=mesh.userData.part
  if(!(faceOnly?/_face$/i:/_(face|body)$/i).test(name))return
  const geo=mesh.geometry,idx=geo.index.array,keys=new Map()
  for(const i of new Set(idx)){
   const p=point(mesh,i),q=p.clone().sub(anchor).divideScalar(length)
   if(faceOnly&&Math.abs(q.x)<.9&&q.z>1.4&&q.z<3.6)chin=Math.min(chin,p.y)
   if(Math.hypot(q.x,q.z)>radius||q.y< -1.3||q.y>.85)continue
   const id=key(p)
   if(!vertices.has(id))vertices.set(id,{p,refs:[]})
   vertices.get(id).refs.push({slot,i,part:name})
   keys.set(i,id)
  }
  for(let k=0;k<idx.length;k+=3)for(let j=0;j<3;j++){
   const a=keys.get(idx[k+j]),b=keys.get(idx[k+(j+1)%3])
   if(!a||!b||a===b)continue
   const id=a<b?a+':'+b:b+':'+a
   edges.set(id,(edges.get(id)||0)+1)
  }
 })
 return {vertices,edges,chin}
}
export function profile(model){
 const anchor=v().setFromMatrixPosition(model.anchor),length=anchor.distanceTo(model.neck)
 const failed=reason=>({reason,points:[]})
 if(!(length>.01&&length<.08))return failed('颈部尺度待核对')
 function attempt(top,base,allowGeneral){
  const shared=new Set([...top.edges].filter(([id,n])=>n===1&&base.edges.get(id)===1).map(([id])=>id))
  if(shared.size<3)return {reason:'接缝结构不同'}
  let octantReason='接缝结构不同'
  if(shared.size===8){
   // Keep the established octant ordering for the common eight-point seam.
   const points=Array(8).fill(null)
   let badge=null
   for(const id of new Set([...shared].flatMap(k=>k.split(':')))){
    const {p,refs}=top.vertices.get(id),rel=p.clone().sub(anchor)
    const bin=Math.round(Math.atan2(rel.x,rel.z)*4/Math.PI)
    const slot=(bin+8)%8
    if(points[slot]||Math.hypot(rel.x,rel.z)<length*.48){badge='接缝方向待核对';break}
    points[slot]={id,top:refs,base:base.vertices.get(id).refs,rel}
   }
   if(!badge)for(let i=0;i<8;i++){
    const a=points[i]?.id,b=points[(i+1)%8]?.id
    if(!a||!b||!shared.has([a,b].sort().join(':'))){badge='接缝未闭合';break}
   }
   if(!badge)return {points}
   octantReason=badge
  }
  if(!allowGeneral)return {reason:shared.size===8?octantReason:'接缝结构不同'}
  // DSH 隔离试验：任意简单闭合环。环序直接取自共享边邻接，再按“面向 +Z 最近点起、角度递增”
  // 旋转定向；修正八分位碰撞、内径小于 0.48 与锚点偏心时角度排序打断环序的问题。
  const adj=new Map()
  for(const id of shared){
   const [a,b]=id.split(':')
   if(!adj.has(a))adj.set(a,[]);if(!adj.has(b))adj.set(b,[])
   adj.get(a).push(b);adj.get(b).push(a)
  }
  if(adj.size!==shared.size||[...adj.values()].some(n=>n.length!==2))return {reason:'接缝结构不同'}
  const first=adj.keys().next().value,seen=new Set([first]),stack=[first]
  while(stack.length)for(const n of adj.get(stack.pop()))if(!seen.has(n)){seen.add(n);stack.push(n)}
  if(seen.size!==adj.size)return {reason:'接缝结构不同'}
  const cycle=[];let prev=null,cur=first
  for(let k=0;k<adj.size;k++){cycle.push(cur);const nb=adj.get(cur);const nxt=nb[0]===prev?nb[1]:nb[0];prev=cur;cur=nxt}
  const raw=cycle.map(id=>{const p=top.vertices.get(id).p.clone().sub(anchor);return {id,rel:p,ang:Math.atan2(p.x,p.z)}})
  const wr=a=>{while(a<=-Math.PI)a+=Math.PI*2;while(a>Math.PI)a-=Math.PI*2;return a}
  let total=0
  for(let i=0;i<raw.length;i++)total+=wr(raw[(i+1)%raw.length].ang-raw[i].ang)
  let ordered=raw
  if(total<0)ordered=[raw[0],...raw.slice(1).reverse()]
  let best=0
  for(let i=1;i<ordered.length;i++)if(Math.abs(ordered[i].ang)<Math.abs(ordered[best].ang))best=i
  ordered=ordered.slice(best).concat(ordered.slice(0,best))
  const points=[]
  for(const o of ordered){
   const tv=top.vertices.get(o.id),bv=base.vertices.get(o.id)
   if(!tv||!bv)return {reason:'接缝结构不同'}
   if(!Number.isFinite(o.rel.x)||Math.hypot(o.rel.x,o.rel.z)<length*.30)return {reason:'接缝方向待核对'}
   points.push({id:o.id,top:tv.refs,base:bv.refs,rel:o.rel})
  }
  return {points}
 }
 function finish(found,top){
  const chin=top.chin-anchor.y
  if(!Number.isFinite(chin)||Math.abs(chin)>length*1.4)return failed('下巴位置待核对')
  return {points:found.points,chin,length,axisY:(anchor.y-model.neck.y)/length,anchor:model.anchor.clone()}
 }
 const top=border(model.top,anchor,length,true),base=border(model.base,anchor,length,false)
 const strict=attempt(top,base,false)
 if(strict.points)return finish(strict,top)
 // R26.76 fallback for short necks whose seam ring lies outside the old
 // fixed radius: keep the strict pass first so existing eight-point models
 // retain exactly the previous behavior.
 const widerTop=border(model.top,anchor,length,true,2.2),widerBase=border(model.base,anchor,length,false,2.2)
 const wider=attempt(widerTop,widerBase,true)
 if(wider.points){
  const result=finish(wider,widerTop)
  if(!result.reason)return result
 }
 // A UV duplicate can round to two keys despite being the same source point.
 // Only accept a complete, independently measured 8-point rest ring. No weld,
 // snapping, nearest-neighbour guess across models, or relaxed animation gates.
 const witness=model.m?.seamWitness68
 if(Array.isArray(witness)&&witness.length===8){
  const unique=(vs,p)=>{
   const hits=[...vs].filter(([,q])=>q.p.distanceTo(p)<1e-6)
   return hits.length===1?hits[0]:null
  }
  const aliases=new Map(),keys=new Set()
  for(const xyz of witness){
   if(!Array.isArray(xyz)||xyz.length!==3||!xyz.every(Number.isFinite))return failed(strict.reason)
   const p=v().fromArray(xyz),t=unique(top.vertices,p),b=unique(base.vertices,p)
   if(!t||!b||t[1].p.distanceTo(b[1].p)>=1e-6||keys.has(t[0])||aliases.has(b[0]))return failed(strict.reason)
   if(t[0]!==b[0]&&(base.vertices.has(t[0])||top.vertices.has(b[0])))return failed(strict.reason)
   aliases.set(b[0],t[0]);keys.add(t[0])
  }
  const remap=k=>aliases.get(k)??k
  const vertices=new Map([...base.vertices].map(([k,x])=>[remap(k),x]))
  const edges=new Map([...base.edges].map(([id,n])=>[id.split(':').map(remap).sort().join(':'),n]))
  if(vertices.size!==base.vertices.size||edges.size!==base.edges.size)return failed(strict.reason)
  const ring=attempt(top,{vertices,edges},false)
  if(ring.points?.length===8&&ring.points.every(p=>keys.has(p.id))){
   return {...finish(ring,top),verifiedUv68:true}
  }
 }
 return failed(strict.reason)
}
// Sample a seam ring at an absolute angle. Rings are interpolated by angle so
// two models with different seam-vertex counts can still be compared.
function ringAt(points,linear,angle){
 const ring=points.map(p=>{const rel=p.rel.clone();if(linear)rel.applyMatrix3(linear);return {rel,angle:Math.atan2(rel.x,rel.z)}}).sort((a,b)=>a.angle-b.angle)
 const n=ring.length
 const a=(angle+Math.PI*3)%(Math.PI*2)-Math.PI
 let i=n-1
 for(let k=0;k<n;k++)if(ring[k].angle<=a)i=k
 const left=ring[i],right=ring[(i+1)%n]
 let span=right.angle-left.angle;if(span<=0)span+=Math.PI*2
 let delta=a-left.angle;if(delta<0)delta+=Math.PI*2
 return left.rel.clone().lerp(right.rel,span?delta/span:0)
}
export function suggest(head,body){
 if(head.reason||body.reason||body.axisY<.8)return {offset:0,reason:head.reason||body.reason||'颈部方向待核对'}
 // In target coordinates, a positive error means too much exposed neck.
 const linear=new T.Matrix3().setFromMatrix4(body.anchor.clone().multiply(head.anchor.clone().invert()))
 let ringError
 if(head.points.length===body.points.length){
  ringError=head.points.map((p,i)=>mm(p.rel).applyMatrix3(linear).sub(mm(body.points[i].rel)))
 }else{
  const samples=36
  ringError=Array.from({length:samples},(_,k)=>{
   const angle=-Math.PI+(k+.5)*Math.PI*2/samples
   return mm(ringAt(head.points,linear,angle)).sub(mm(ringAt(body.points,null,angle)))
  })
 }
 const mean=ringError.reduce((total,d)=>total+d.y,0)/ringError.length
 const chin=(head.chin-body.chin)*1000
 if(Math.abs(chin-mean)>6||ringError.some(d=>d.length()>16))return {offset:0,uncertain:'上下接缝差异较大，请手调',mean,chin}
 const target=-(.55*mean+.45*chin)/body.axisY
 const offset=Math.abs(target)<1.5?0:Math.min(6,Math.max(-6,Math.round(target*.8)))
 return {offset,mean,chin}
}
export function headMatrix(left,right,scale,dy){
 const tr=new T.Matrix4().makeScale(scale/100,scale/100,scale/100)
 const target=right.anchor.clone()
 const origin=v().setFromMatrixPosition(target),delta=origin.clone().sub(right.neck).normalize().multiplyScalar(dy/1000)
 target.setPosition(origin.add(delta))
 const matrix=target.multiply(tr).multiply(left.anchor.clone().invert())
 const error=v().setFromMatrixPosition(left.anchor).applyMatrix4(matrix).distanceTo(origin)
 if(!(error<1e-5))throw Error('头骨未对准')
 return matrix
}
export function assembly(head,body){
 let fixed=null;const group=new T.Group(),face=head.top.clone(),torso=body.base.clone()
 group.add(torso,face)
 const vertices=new Map()
 // Originals, the unadjusted comparison and input GLBs must remain immutable.
 function capture(part,role,prof){
  return prof.points.map(p=>p[role].map(({slot,i})=>{
   const obj=part.children[slot]
   if(!vertices.has(obj)){
    const geo=obj.geometry.clone()
    obj.geometry=geo
    vertices.set(obj,{source:(role==='top'?head.top:body.base).children[slot].geometry.attributes.position,rest:geo.attributes.position.clone(),touched:new Set(),triangles:[]})
   }
   vertices.get(obj).touched.add(i)
   return {obj,i,orig:point(obj,i)}
  }))
 }
 const a=capture(face,'top',head.profile),b=capture(torso,'base',body.profile)
 for(const [obj,data] of vertices){
  const idx=obj.geometry.index.array
  for(let i=0;i<idx.length;i+=3){
   const ids=[idx[i],idx[i+1],idx[i+2]]
   if(ids.some(t=>data.touched.has(t)))data.triangles.push(ids)
  }
 }
 function restore(){
  for(const [obj,{rest,source}] of vertices){
   rest.copyArray(source.array)
   const geo=obj.geometry
   geo.attributes.position.copyArray(rest.array)
   geo.attributes.position.needsUpdate=true
  }
 }
 function sound(){
  for(const [obj,{rest,triangles,touched}] of vertices){
   const cur=obj.geometry.attributes.position
   for(const [i,j,k] of triangles){
    function normal(att){
     const p=v().fromBufferAttribute(att,i)
     return v().fromBufferAttribute(att,j).sub(p).cross(v().fromBufferAttribute(att,k).sub(p))
    }
    const n=normal(rest),q=normal(cur)
    if(n.lengthSq()>1e-18&&(n.dot(q)<=0||q.lengthSq()<.04*n.lengthSq()||q.lengthSq()>9*n.lengthSq()))return false
   }
  }
  return true
 }
 const write=(refs,p)=>{for(const {obj,i} of refs)obj.geometry.attributes.position.setXYZ(i,p.x,p.y,p.z)}
 function close(enabled,refreshNormals=true){
  const na=a.length,nb=b.length
  if(na<3||nb<3)return {joined:false,reason:'没有可闭合的接缝'}
  restore()
  for(const refs of [...a,...b])for(const ref of refs)ref.orig.copy(point(ref.obj,ref.i))
  const from=a.map(row=>row[0].orig.clone().applyMatrix4(face.matrix)),to=b.map(row=>row[0].orig)
  const inv=face.matrix.clone().invert()
  let joined=false,reason='',ratio=null,before=0,after=0,count=8
  if(na===nb){
   count=na
   before=Math.max(...from.map((p,i)=>p.distanceTo(to[i])))*1000
   if(enabled){
    if(before>18)reason='接缝距离过大'
    else if(before<.001)joined=true
    else{
     // Favor preserving the face. If one side would fold, vary the split
     // of displacement, not the offset or shape of the entire character.
     for(const weight of (fixed===null?[.25,.5,0,.75,1]:[fixed])){
      from.forEach((p,i)=>{
       const goal=p.clone().lerp(to[i],weight)
       write(a[i],goal.clone().applyMatrix4(inv));write(b[i],goal)
      })
      if(sound()){joined=true;ratio=weight;break}
     }
     if(!joined){restore();reason='接缝附近有翻面或过度拉伸风险'}
    }
   }
   for(let i=0;i<a.length;i++)for(const x of a[i])for(const y of b[i]){
    after=Math.max(after,point(x.obj,x.i).applyMatrix4(face.matrix).distanceTo(point(y.obj,y.i))*1000)
   }
  }else{
   // R26.76: seam rings with different vertex counts. Keep the coarser side
   // as the target polygon, move the finer side's vertices onto it, and put
   // any extra vertices on the target's edges. No vertices are added/removed.
   const fineIsHead=na>nb
   const target=fineIsHead?to:from,fine=fineIsHead?from:to
   const nt=target.length,nf=fine.length
   count=nt
   function segDist(p){
    let best=Infinity,bp=null
    for(let i=0;i<target.length;i++){
     const a0=target[i],b0=target[(i+1)%target.length],d=b0.clone().sub(a0),l2=d.lengthSq()
     let t=l2?p.clone().sub(a0).dot(d)/l2:0;t=Math.max(0,Math.min(1,t))
     const q=a0.clone().addScaledVector(d,t),dist=q.distanceTo(p)
     if(dist<best){best=dist;bp=q}
    }
    return {dist:best,point:bp}
   }
   let map
   const axisMode=head.profile?.mode==='axis'||body.profile?.mode==='axis'
   if(axisMode){
    // R27.043 隔离原型：轴向重切环点数不同时，用单调循环配对（DP）代替最近点贪心；默认路径不变
    let bestCost=Infinity,bestMap=null
    for(let s=0;s<nf;s++){
     const dp=Array.from({length:nt},()=>new Array(nf).fill(Infinity)),par=Array.from({length:nt},()=>new Array(nf).fill(-1))
     dp[0][0]=target[0].distanceToSquared(fine[s])
     for(let i=1;i<nt;i++){
      let pref=Infinity,pj=-1
      for(let j=0;j<nf;j++){
       if(dp[i-1][j]<pref){pref=dp[i-1][j];pj=j}
       if(pref<Infinity){dp[i][j]=pref+target[i].distanceToSquared(fine[(s+j)%nf]);par[i][j]=pj}
      }
     }
     let bic=Infinity,bj=-1
     for(let j=0;j<nf;j++)if(dp[nt-1][j]<bic){bic=dp[nt-1][j];bj=j}
     if(bic<bestCost&&bj>=0){bestCost=bic;const m=[];let j=bj;for(let i=nt-1;i>=0;i--){m[i]=(s+j)%nf;j=par[i][j]}bestMap=m}
    }
    if(!bestMap){restore();return {joined:false,reason:'接缝点数无法配对'}}
    map=bestMap
   }else{
    const used=new Set();map=[]
    for(let t=0;t<nt;t++){
     let best=Infinity,bj=-1
     for(let j=0;j<nf;j++)if(!used.has(j)){const d=target[t].distanceToSquared(fine[j]);if(d<best){best=d;bj=j}}
     if(bj<0){restore();return {joined:false,reason:'接缝点数无法配对'}}
     used.add(bj);map.push(bj)
    }
    let drops=map[0]<=map[nt-1]?1:0
    for(let t=1;t<nt;t++)if(map[t]<=map[t-1])drops++
    if(drops>1){restore();return {joined:false,reason:'接缝点顺序不同'}}
   }
   const goals=Array(nf).fill(null)
   for(let t=0;t<nt;t++)goals[map[t]]=target[t].clone()
   for(let j=0;j<nf;j++)if(!goals[j])goals[j]=segDist(fine[j]).point
   before=Math.max(...fine.map(p=>segDist(p).dist))*1000
   if(enabled){
    if(before>18)reason='接缝距离过大'
    else{
     for(const weight of [1,.75,.5,.25]){
      for(let j=0;j<nf;j++){
       const goal=fine[j].clone().lerp(goals[j],weight)
       if(fineIsHead)write(a[j],goal.clone().applyMatrix4(inv));else write(b[j],goal)
      }
      if(sound()){joined=true;ratio=weight;break}
     }
     if(!joined){restore();reason='接缝附近有翻面或过度拉伸风险'}
    }
   }
   for(let j=0;j<nf;j++){
    const p=fineIsHead?point(a[j][0].obj,a[j][0].i).applyMatrix4(face.matrix):point(b[j][0].obj,b[j][0].i)
    after=Math.max(after,segDist(p).dist*1000)
   }
  }
  if(joined&&(!Number.isFinite(after)||after>=.001)){
   joined=false
   reason='接缝仍有残差，请检查侧面'
  }
  for(const obj of vertices.keys()){
   obj.frustumCulled=false
   if(refreshNormals&&obj.geometry.attributes.normal)obj.geometry.computeVertexNormals()
  }
  return {joined,before,after,reason,ratio,count}
 }
 return {group,face,close,setFixed:f=>{if(f!==null&&!(Number.isFinite(f)&&f>=0&&f<=1))throw Error('ratio');fixed=f}}
}

// Omit normal recomputation only for the non-rendered slider probes.
// R27.043 043-B2：轴向切环原型（mode==='axis'）在头骨对齐后，把两侧颈环中心在水平面上对齐；
// 默认 profile 不受影响，原 251 池路径保持原样。
function axisHeadMatrix(head,body,dy){
 const matrix=headMatrix(head,body,100,dy)
 if(!(head.profile?.mode==='axis'||body.profile?.mode==='axis'))return matrix
 const la=v().setFromMatrixPosition(head.anchor),ra=v().setFromMatrixPosition(body.anchor)
 const lc=v(),rc=v()
 for(const p of head.profile.points)lc.add(p.rel.clone().add(la))
 for(const p of body.profile.points)rc.add(p.rel.clone().add(ra))
 lc.divideScalar(head.profile.points.length);rc.divideScalar(body.profile.points.length)
 lc.applyMatrix4(matrix)
 const shift=rc.clone().sub(lc)
 const up=rc.clone().sub(body.neck).normalize()
 shift.addScaledVector(up,-shift.dot(up))
 return new T.Matrix4().makeTranslation(shift.x,shift.y,shift.z).multiply(matrix)
}
export function placeSeam(combo,head,body,dy,render=true){
 combo.face.matrixAutoUpdate=false
 combo.face.matrix.copy(axisHeadMatrix(head,body,dy))
 combo.face.matrixWorldNeedsUpdate=true
 return combo.close(true,render)
}

// R27.75 experimental: when the profile-based suggestion is uncertain, search the
// smallest closing offset in [-limit, limit] with the real assembly guards
// (<= 18 mm before, no triangle flip, no over-stretch, residual < 0.001 mm).
export function searchClose(combo,head,body,limit=15){
 for(let d=0;d<=limit;d++){
  for(const dy of d?[d,-d]:[0]){
   const r=placeSeam(combo,head,body,dy,false)
   if(r.joined)return {offset:dy,joined:true,before:r.before,after:r.after,ratio:r.ratio,limit}
  }
 }
 return {offset:0,joined:false,limit}
}
