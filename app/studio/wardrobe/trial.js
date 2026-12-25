// R27.60. R27.59 ring tests, now traversed either way from the unposed original.
import * as T from 'three'
import {profile,assembly,placeSeam} from '/fitting-neck.js'
const v=()=>new T.Vector3(),pos=(obj,i)=>v().fromBufferAttribute(obj.geometry.attributes.position,i)
const key=p=>p.toArray().map(x=>Math.round(x*100000)).join('/')
const ok=(x,s)=>{if(!x)throw Error(s)}
const mean=ps=>ps.reduce((p,q)=>p.add(q),v()).multiplyScalar(1/ps.length)
function boundary(faces,outer,points,up,anchor,length){
 const edges=new Map(),inner=new Set(),n=outer.size
 for(const tr of faces){
  ok(new Set(tr).size===3,'有重合三角顶点')
  for(let i=0;i<3;i++){
   const a=tr[i],b=tr[(i+1)%3],id=[a,b].sort().join(':')
   if(!outer.has(a))inner.add(a)
   if(!edges.has(id))edges.set(id,[])
   edges.get(id).push([a,b])
  }
 }
 ok(faces.length===2*n&&inner.size===n,'邻接面没有形成规则颈圈')
 const next=new Map(),prev=new Map()
 for(const pairs of edges.values()){
  const [[a,b],r]=pairs
  if(pairs.length===1){
   ok(outer.has(a)===outer.has(b),'颈圈边缘断开')
   const m=outer.has(a)?prev:next
   ok(!m.has(a),'颈圈边缘分叉');m.set(a,b)
  }else ok(pairs.length===2&&a===r[1]&&b===r[0]&&outer.has(a)!==outer.has(b),'颈圈内边异常')
 }
 for(const m of [next,prev]){
  const visited=new Set(),first=m.keys().next().value
  let a=first
  while(a&&!visited.has(a)){visited.add(a);a=m.get(a)}
  ok(a===first&&visited.size===n&&m.size===n,'颈圈不连续')
 }
 const vector=k=>points.get(k).clone().sub(anchor),height=k=>vector(k).dot(up)
 for(const k of inner){
  const rel=vector(k),r=rel.addScaledVector(up,-rel.dot(up)).length()/length
  ok(r>=.41&&r<=1.26&&Math.abs(height(k))<length*1.1,'邻接面超出颈部')
 }
 const h=s=>[...s].reduce((a,k)=>a+height(k),0)/n
 ok(h(inner)-h(outer)>.08*length&&h(inner)-h(outer)<.70*length,'相邻颈圈高度异常')
 return inner
}
const bandOf=h=>h>=.4||h< -1.05?-1:h>=-.16?0:h>=-.53?1:2
const readLevel=(rig,p=rig.profile)=>{
 const origin=v().setFromMatrixPosition(rig.anchor),up=origin.clone().sub(rig.neck).normalize()
 return mean(p.points.map(q=>q.rel)).dot(up)/origin.distanceTo(rig.neck)
}
const uncut=rig=>({rig,joins:[],move:0,at:readLevel(rig),level:bandOf(readLevel(rig))})
const countAll=r=>r.top.children.concat(r.base.children).reduce((s,m)=>s+m.geometry.index.count,0)
function change(rig,goal){
 const info=rig.profile,anchor=v().setFromMatrixPosition(rig.anchor)
 const length=anchor.distanceTo(rig.neck),up=anchor.clone().sub(rig.neck).normalize()
 const start=uncut(rig)
 ok(info.points.length===8,'非八点')
 ok(start.level!==-1,'超出骨段')
 if(start.level===goal)return start
 const rise=goal<start.level,src=rise?'top':'base',dst=rise?'base':'top'
 const slots=new Set(info.points.flatMap(p=>p[src].map(x=>x.slot)))
 ok(slots.size===1,'跨材质')
 const slot=[...slots][0],source=rig[src].children[slot]
 ok(/_Face$/i.test(source.userData.part),'非脸材质，衣饰归属待查')
 const ids=source.geometry.index.array,points=new Map(),keys=new Map()
 for(const i of new Set(ids)){const p=pos(source,i),k=key(p);points.set(k,p);keys.set(i,k)}
 let ring=new Set(info.points.map(p=>p.id)),left=[],taken=[]
 for(let i=0;i<ids.length;i+=3)left.push(Array.from(ids.slice(i,i+3)))
 const joins=[]
 for(let iter=0;iter<3;iter++){
  const touching=[],rest=[]
  for(const tri of left)(tri.some(i=>ring.has(keys.get(i)))?touching:rest).push(tri)
  const lower=ring
  ring=boundary(touching.map(t=>t.map(i=>keys.get(i))),lower,points,rise?up:up.clone().negate(),anchor,length)
  const at=mean([...ring].map(k=>points.get(k))).sub(anchor).dot(up)/length
  for(const k of lower){
   const a=[...new Set(touching.flat())].filter(i=>keys.get(i)===k).map(i=>({obj:source,i}))
   const b=iter===0?info.points.find(p=>p.id===k)[dst].map(r=>({obj:rig[dst].children[r.slot],i:r.i})):
    [...new Set(taken)].filter(i=>keys.get(i)===k).map(i=>({obj:source,i}))
   ok(a.length&&b.length,'旧切口不可追溯')
   joins.push(a.concat(b))
  }
  taken.push(...touching.flat());left=rest
  if(bandOf(at)===goal)break
  ok(bandOf(at)!==-1&&(rise?bandOf(at)>goal:bandOf(at)<goal),'跨过所需分段')
 }
 ok(left.length*3+taken.length===ids.length,'面片总数不一致')
 function piece(indices){
  const mesh=source.clone(),geo=new T.BufferGeometry()
  for(const [k,a] of Object.entries(source.geometry.attributes))geo.setAttribute(k,a)
  geo.setIndex(indices);mesh.geometry=geo
  return mesh
 }
 const out={...rig,top:new T.Group(),base:new T.Group()}
 for(const k of ['top','base'])rig[k].children.forEach((m,i)=>{
  if(k!==src||i!==slot)out[k].add(m.clone())
  else if(left.length)out[k].add(piece(left.flat()))
 })
 out[dst].add(piece(taken))
 ok(countAll(rig)===countAll(out),'面片计数变化')
 const found=profile(out)
 ok(!found.reason&&found.points.length===8&&found.points.every(p=>ring.has(p.id)),'新边界不符')
 out.profile=found
 const result=uncut(out)
 ok(result.level===goal,'未到目标圈')
 return {...result,source,joins,move:(rise?1:-1)*taken.length/3}
}
export function explore(rig){
 return [0,1,2].map(goal=>{try{return change(rig,goal)}catch(e){return {reason:e.message}}})
}
function residual(joins){
 let err=0
 for(const refs of joins){
  const a=pos(refs[0].obj,refs[0].i)
  for(const r of refs.slice(1))err=Math.max(err,a.distanceTo(pos(r.obj,r.i))*1000)
 }
 return err
}
export function experiments(bundle){
 const {head,body}=bundle,heads=explore(head.rig),bodies=explore(body.rig)
 const series=[{a:uncut(head.rig),b:uncut(body.rig)},...heads.map((a,i)=>({a,b:bodies[i]}))]
 const hidden=new Set(),modes=series.map(({a,b},k)=>{
   if(a.reason||b.reason)return {skip:[a.reason,b.reason]}
   const joins=[]
   // Only inspect joins within a moved strip that remains on the displayed side.
   for(const q of [a.move<0?a:null,b.move>0?b:null])if(q){hidden.add(q.source);joins.push(...q.joins)}
   const combo=assembly(a.rig,b.rig)
   const method={combo,head:{rig:a.rig},body:{rig:b.rig},level:[a.at,b.at],moved:[a.move,b.move]}
   method.rest=separation(method)
   method.update=()=>{method.gap=residual(joins)}
   method.measure=(dy=0,render=false)=>{
    const s=placeSeam(combo,a.rig,b.rig,dy,render)
    if(!(method.gap<.001)){combo.close(false,render);return {...s,joined:false,reason:'原连接处有裂缝'}}
    return s
   }
   return method
 })
 // The seam test reads complete triangles around each cut. Keep every
 // contributing backing array, including material splits and shifted strips.
 const probe=new Set()
 const add=obj=>probe.add(obj.geometry.attributes.position.array)
 for(const obj of hidden)add(obj)
 for(const m of modes)if(!m.skip){
  for(const [rig,role] of [[m.head.rig,'top'],[m.body.rig,'base']]){
   for(const p of rig.profile.points)for(const ref of p[role])add(rig[role].children[ref.slot])
  }
 }
 return {modes,probe,prepare(){for(const obj of hidden)obj.resample();for(const mode of modes)if(!mode.skip)mode.update()}}
}
// Area-weighted normal. A proxy for the tilt of a ring, not a head-bone angle.
export function separation(bundle,dy=0){
 const {head,body}=bundle,h=head.rig,b=body.rig
 const up=v().setFromMatrixPosition(b.anchor).sub(b.neck).normalize()
 const m=b.anchor.clone().multiply(h.anchor.clone().invert())
 const read=(r,side)=>r.profile.points.map(q=>{const {slot,i}=q[side][0];return pos(r[side].children[slot],i)})
 const A=read(h,'top').map(p=>p.applyMatrix4(m).addScaledVector(up,dy/1000)),B=read(b,'base')
 if(A.length!==8||B.length!==8)return null
 const normal=arr=>{const n=v(),o=mean(arr);arr.forEach((p,i)=>n.add(p.clone().sub(o).cross(arr[(i+1)%8].clone().sub(o))));return n.normalize()}
 const front=B[0].clone().sub(B[4]);front.addScaledVector(up,-front.dot(up)).normalize()
 const diff=A.map((p,i)=>p.clone().sub(B[i]).multiplyScalar(1000)),center=mean(diff)
 return {tilt:normal(A).angleTo(normal(B))*180/Math.PI,along:center.dot(up),front:center.dot(front),max:Math.max(...diff.map(d=>d.length())),worst:diff.map(d=>d.length()).indexOf(Math.max(...diff.map(d=>d.length()))),axis:diff.map(d=>d.dot(up))}
}
