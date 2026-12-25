// R27.62. The actor and the body take the same clip in independent mixers.
// A plan is immutable for a clip. Only the separately checked bridge may vary its split.
import {create,catalog,clips,methods} from '/drive.js'
import {neckOnly} from '/guard.js'
import {fittingKey,RULE_VERSION,FITTING_VERSION} from '/contract74.js'
const check=(v,m)=>{if(!v)throw Error(m)}
const pause=()=>new Promise(r=>setTimeout(r,0))
const ease=x=>x*x*x*(10+x*(-15+6*x))
const clamp=x=>Math.max(0,Math.min(1,x))
const weights=[.25,.5,.75,1,0,.4,.55,.6,.625,.65,.675,.7]
const idKey=(ids,name,index)=>[...ids,name,index].join('/')
// R27.74 74-B：顺序无关组合键（角色语义槽 + ruleVersion/fittingVersion）用于可变计划缓存，
// 种子库仍按旧 idKey 匹配固定预验证配方。
export const contractKey=(l,prefer=null)=>fittingKey({actor:l.ids[0],head:l.ids[1],body:l.ids[2],donor:l.ids[3]},{
 clip:l.clip.name+'#'+l.clip.index,ruleVersion:RULE_VERSION,fittingVersion:FITTING_VERSION,
 plan:prefer?{k:prefer.k,w:prefer.w,dy:0,neck:!!prefer.neck}:null,
 extras:prefer?{scope:'prefer'}:null
})
const library=new Map((await (await fetch('/seeds62.json')).json()).map(c=>[idKey(c.ids,c.clip,c.index),c]))
const good=s=>s.joined&&Number.isFinite(s.before)&&s.before<=18&&s.after<.001
const same=(a,b)=>a&&b&&a.k===b.k&&a.w===b.w&&a.dy===b.dy&&a.neck===b.neck
function rigNodes(l){
 const nodes=[]
 for(const m of [l.actor,l.body]){
  m.gltf.scene.traverse(o=>{if(!o.isMesh&&o.parent&&!o.userData?.sessionAppearance&&o!==m.gltf.scene)nodes.push(o)})
 }
 return nodes
}
function capture(nodes){
 return nodes.map(o=>({name:o.name,p:o.position.clone(),q:o.quaternion.clone(),s:o.scale.clone()}))
}
function measure(take,p,render=false){
 const q=take.l.direct.modes[p.k]
 q.combo.setFixed(p.w)
 const result=q.measure(p.dy,render)
 return result
}
function sample(take,t,neck=false){
 const {l,helper}=take
 helper?.exit()
 l.sample(t)
 if(neck)helper.enter()
}
export function edge(take){
 const q=take.l.direct.modes[take.plan.k]
 const a=q.body.rig.base,b=q.combo.group.children[0]
 const read=(g,slot,i)=>{const p=g.children[slot].geometry.attributes.position;return [p.getX(i),p.getY(i),p.getZ(i)]}
 return q.body.rig.profile.points.map(pt=>{
  const {slot,i}=pt.base[0],before=read(a,slot,i),after=read(b,slot,i)
  return [...after,...after.map((n,j)=>n-before[j])]
 })
}
export function jump(a,b,offset=0){
 return Math.max(...a.map((v,i)=>1000*Math.hypot(...v.slice(offset,offset+3).map((n,j)=>n-b[i][offset+j]))))
}
export function snapshot(take){
 const {l,nodes,plan,state}=take
 return {ids:l.ids.slice(0,3),pose:capture(nodes),plan:{...plan,w:state?.w??plan.w,dy:state?.dy??plan.dy},edge:edge(take),time:l.time,name:l.clip.name,donor:l.ids[3]}
}
function viable(l,k){
 const m=l.direct.modes[k]
 return !m.skip&&m.head.rig.profile.points.length===8&&m.body.rig.profile.points.length===8
}
const norm=p=>({k:p.k,w:p.w,dy:p.dy||0,neck:!!p.neck})
export const remember=new Map()
async function solve(take,signal,report,prefer){
 const {l}=take, seedKey=idKey(l.ids,l.clip.name,l.clip.index), key=contractKey(l)
 // A constrained request keeps its own cache entry: an unconstrained take must
 // never inherit a plan chosen for a particular outgoing cut.
 const scope=contractKey(l,prefer)
 // A verified nonzero-height shortcut cannot outrank an untried zero-height solution.
 const preferred=p=>p.k===prefer.k&&!!p.neck===!!prefer.neck&&p.w===prefer.w&&!(p.dy||0)
 const n=Math.max(1,Math.round(l.duration*60)),cert=remember.get(scope)
 // The bank is fixed for this build. A matching verified recipe precedes mutable caches.
 // Different splits still require the independent transition test.
 const seed=new URLSearchParams(location.search).has('cold')?null:library.get(seedKey),prior=seed?.sample||seed?.fix
 const fixed=seed?.verified
 if(fixed&&fixed.count===n+1&&viable(l,fixed.k)&&(!fixed.neck||take.helper)&&
    (!prefer||(fixed.k===prefer.k&&!!fixed.neck===!!prefer.neck&&!fixed.dy))){
  take.hit=true;return Object.freeze(fixed)
 }
 if(cert){take.hit=true;return cert}
 if(prefer){
  // A cached unconstrained plan is already whole-clip verified; reuse it when
  // its cut/neck happens to match the outgoing take.
  const base=remember.get(key)
  if(base&&preferred(base)){take.hit=true;return base}
 }
 // Uncertified hints must still pass the full sample sequence.
 const pool=[]
 function add(p){
  if(!p||!viable(l,p.k)||p.neck&&!take.helper||!Number.isFinite(p.w))return
  const s=norm(p)
  if(!pool.some(q=>same(q,s)))pool.push(s)
 }
 if(prefer){
  // Outgoing split first, then the small canonical set; one candidate at a time.
  if(Number.isFinite(prefer.w)&&prefer.w>=0&&prefer.w<=1)add({k:prefer.k,w:prefer.w,neck:!!prefer.neck})
  for(const w of [.25,.5,.75,1,0])add({k:prefer.k,w,neck:!!prefer.neck})
  if(prior&&prior.k===prefer.k&&!!prior.neck===!!prefer.neck)add(prior)
 }else{
  add(prior)
  for(const use of take.helper?[false,true]:[false])for(let k=0;k<4;k++)if(viable(l,k)){
   for(const w of weights)add({k,w,neck:use})
  }
 }
 if(!pool.length)throw Error('两圈缺少同规格的八点连接，已保留原套')
 take.pool=pool.map(p=>[p.k,p.w,p.neck])
 // Early elimination is independent of traversal order. All surviving candidates
 // still have to pass every time, including a sample immediately before the end.
 const indices=Array.from({length:n+1},(_,i)=>i).sort((a,b)=>a%10-b%10)
 let last=performance.now(),count=0,first=null
 async function verify(list,times,label){
  let peak=0,after=0,best=list
  for(let i=0;i<times.length;i++){
   signal?.throwIfAborted()
   const t=times[i]
   sample(take,t)
   let next=[]
   for(const use of [false,true]){
    if(use&&!best.some(p=>p.neck))break
    if(use)take.helper.enter()
    for(const p of best)if(p.neck===use){
     const s=measure(take,p)
     if(good(s)){
      p.peak=Math.max(p.peak||0,s.before);p.after=Math.max(p.after||0,s.after)
      next.push(p)
     }else if(!first||t<first.t)first={t,reason:s.reason||'未通过接缝检查'}
    }
   }
   best=next;count++
   if(!best.length)break
   if(performance.now()-last>12){
    report?.(label,i+1,times.length)
    await pause();last=performance.now()
   }
  }
  return best.sort((x,y)=>list.indexOf(x)-list.indexOf(y))
 }
 const times=indices.map(j=>j===n?l.duration-1e-7:j*l.duration/n)
 let pass=[]
 if(prefer){
  // Stop at the first passing split so one slow-failing alternative cannot delay it.
  take.trace=[]
  for(const p of pool){
   const t0=performance.now()
   pass=await verify([p],times,'查找固定接法')
   take.trace.push([p.k,p.w,p.neck,Math.round(performance.now()-t0),pass.length>0])
   if(pass.length)break
  }
 }else{
  // Prefer the old result but verify it again. A failed hint never blocks the full search.
  if(pool.length)pass=await verify([pool[0]],times,'复核整段')
  if(!pass.length)pass=await verify(pool,times,'查找固定接法')
 }
 if(!pass.length&&prefer&&Number.isFinite(prefer.w)&&prefer.w>=0&&prefer.w<=1){
  // A preferred cut is optional: test height corrections only at the outgoing
  // split, one candidate at a time, instead of every split at ten heights.
  for(let dy=1;dy<=10&&!pass.length;dy++)for(const sign of [-1,1]){
   const p={k:prefer.k,w:prefer.w,dy:sign*dy,neck:!!prefer.neck}
   if(!viable(l,p.k)||p.neck&&!take.helper)continue
   const t0=performance.now()
   const one=await verify([p],times,'复核高度')
   take.trace.push([p.k,p.w,p.dy,p.neck,Math.round(performance.now()-t0),one.length>0])
   if(one.length){pass=one;break}
  }
 }else if(!pass.length){
  const adjust=[]
  for(let dy=1;dy<=10;dy++)for(const sign of [-1,1])for(const p of pool)if(!p.dy)adjust.push({...norm(p),dy:sign*dy})
  pass=await verify(adjust,times,'复核高度')
 }
 if(!pass.length)throw Error('整段未找到稳定接法'+(first?' · '+first.t.toFixed(2)+' 秒'+first.reason:''))
 const p=pass[0]
 const result=Object.freeze({...norm(p),peak:p.peak,after:p.after,count:n+1,seeded:!!prior&&same(p,norm(prior))})
 if(remember.size>180)remember.delete(remember.keys().next().value)
 remember.set(scope,result)
 return result
}
// A switch may ask for the outgoing cut/neck (and split) so the two clips share
// one bridge. That restricted whole-clip search runs first; if it finds nothing,
// the normal full search still runs and a differing cut stays a direct switch.
const SPACE=new URLSearchParams(location.search)
export async function prepare(ids,name,{signal,report,prefer}={}){
 if(SPACE.has('compatoff'))prefer=null
 check(ids.every(i=>catalog.has(i)),'此造型缺少试穿资料')
 check(Object.hasOwn(clips,name),'该动作超出本次五类借演范围')
 const l=await create(...ids,{signal,report})
 try{
  signal?.throwIfAborted()
  const helper=neckOnly(l)
  report?.('让头身跟随同一段动作')
  await l.set(name)
  signal?.throwIfAborted()
  const take={l,nodes:rigNodes(l),helper,hit:false,plan:null,guarded:0,dispose(){l.dispose()}}
  // Probe only isolated, never-visible takes. Exit any temporary neck
  // transform before forcing the full head and body to be sampled for display.
  const start=performance.now()
  l.probe=l.direct.probe
  try{
   let plan=null,compat=null
   if(prefer){
    const requested={k:prefer.k,neck:!!prefer.neck},t0=performance.now()
    try{
     plan=await solve(take,signal,report,{...requested,w:prefer.w})
     compat={requested,strategy:'prefer-first',adopted:true,original:null,reason:null,pool:take.pool,trace:take.trace,ms:{prefer:Math.round(performance.now()-t0),normal:0}}
    }catch(e){
     signal?.throwIfAborted()
     compat={requested,strategy:'prefer-first',adopted:false,original:null,reason:e.message,ms:{prefer:Math.round(performance.now()-t0),normal:0}}
    }
   }
   if(!plan){
    const t0=performance.now()
    plan=await solve(take,signal,report,null)
    if(compat){compat.ms.normal=Math.round(performance.now()-t0);compat.original={k:plan.k,neck:!!plan.neck}}
   }
   take.compat=compat
   take.plan=plan
  }
  finally{helper?.exit();l.probe=null}
  take.solveMs=performance.now()-start
  signal?.throwIfAborted()
  take.group=l.direct.modes[take.plan.k].combo.group
  take.group.userData.sessionAppearance=true
  take.group.name='StudioDirect62'
  at(take,0)
  return take
 }catch(e){l.dispose();throw e}
}
export function at(take,t,render=true){
 const {l,plan}=take
 sample(take,t,plan.neck)
 let s=measure(take,plan,render)
 if(!good(s)){
  // Never render an unchecked split. Re-sample the closest verified pose at most 1/120 s away.
  const n=plan.count-1
  sample(take,l.duration*Math.round(clamp(t/l.duration)*n)/n,plan.neck)
  s=measure(take,plan,render);take.guarded++
 }
 check(good(s),'实际姿势未通过，恢复原套')
 take.state={...s,w:plan.w,dy:plan.dy,t:l.time}
 return s
}
function mix(take,start,end,x){
 const {l,nodes}=take
 take.helper?.exit()
 for(let i=0;i<nodes.length;i++){
  const o=nodes[i],a=start[i],b=end[i]
  o.position.lerpVectors(a.p,b.p,x);o.scale.lerpVectors(a.s,b.s,x)
  o.quaternion.slerpQuaternions(a.q,b.q,x).normalize()
 }
 for(const m of [l.actor,l.body])m.gltf.scene.updateMatrixWorld(true)
 l.appearance.pose(l.probe);l.stock.pose(l.probe);l.direct.prepare()
 if(take.plan.neck)take.helper.enter()
}
function frame(take,b,i,render){
 const x=ease(i/b.n),start=b.start.plan,end=take.plan
 mix(take,b.start.pose,b.end,x)
 const p={...end,w:b.weights[i],dy:start.dy+(end.dy-start.dy)*x}
 const s=measure(take,p,render)
 if(render&&good(s))take.state={...s,w:p.w,dy:p.dy,t:0,bridge:i}
 return s
}
export function bridgeAt(take,b,i){
 const s=frame(take,b,Math.max(0,Math.min(i,b.n)),true)
 check(good(s),'过渡姿势不稳定')
 return s
}
// Reuse a checked path only for identical local transforms, meshes, plans and timing.
const curves=new Map()
export function installCurves(list){for(const c of list)if(c.digest&&c.weights?.length===c.n+1)curves.set(c.digest,c)}
async function signature(take,b){
 const repr=nodes=>nodes.map(o=>[o.name,...o.p.toArray(),...o.q.toArray(),...o.s.toArray()])
 const input=[take.l.ids,take.l.clip.name,take.l.clip.index,b.start.donor,b.start.name,b.start.time,norm(b.start.plan),norm(take.plan),b.n,
  [...take.l.ids,b.start.donor].map(id=>catalog.get(id).sha256),repr(b.start.pose),repr(b.end)]
 const bytes=new TextEncoder().encode(JSON.stringify(input))
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
}
export async function bridge(take,start,{signal,seconds=.50,report,chunk=35,reuse=false,stamp=false}={}){
 if(!start||!start.ids.every((v,i)=>v===take.l.ids[i]))return null
 if(start.plan.k!==take.plan.k||start.plan.neck!==take.plan.neck)return {blocked:'切口或跟颈方式变化，整段直接切换'}
 check(take.nodes.length===start.pose.length&&take.nodes.every((v,i)=>v.name===start.pose[i].name),'过渡骨架不同')
 at(take,0)
 const n=Math.round(seconds*120),end=capture(take.nodes),weights=Array.from({length:n+1},(_,i)=>start.plan.w+(take.plan.w-start.plan.w)*ease(i/n))
 const b={start,end,n,seconds,weights,before:0,residual:0,corrected:0,delta:0,failures:[]}
 if(reuse||stamp){
  b.digest=await signature(take,b)
  const c=reuse&&curves.get(b.digest)
  if(c&&c.n===n&&c.weights[0]===start.plan.w&&Math.abs(c.weights[n]-take.plan.w)<1e-10&&c.weights.every(w=>w>=0&&w<=1)){
   return {...b,weights:c.weights.slice(),before:c.before,residual:c.residual,delta:c.delta,schedule:c.schedule,stored:true}
  }
 }
 // Only the private preflight uses sparse sampling. Restore every local
 // transform, including bones with no track, before rendering or reuse.
 const l=take.l
 l.probe=l.direct.probe
 try{
  return await verifyBridge(take,b,signal,report,chunk)
 }finally{
  take.helper?.exit();l.probe=null
  mix(take,b.end,b.end,1);at(take,0)
 }
}
async function verifyBridge(take,b,signal,report,chunk){
 const {start,n,weights}=b
 if(Math.abs(take.plan.w-start.plan.w)>.45){
  let ok=true,peak=0,after=0,delta=0,last=performance.now()
  const candidate=weights.map((_,i)=>start.plan.w+(take.plan.w-start.plan.w)*ease(clamp(i/n/.75)))
  for(let i=0;i<=n;i++){
   signal?.throwIfAborted()
   const s=frame(take,{...b,weights:candidate},i,false)
   if(!good(s)){ok=false;break}
   peak=Math.max(peak,s.before);after=Math.max(after,s.after)
   if(i)delta=Math.max(delta,Math.abs(candidate[i]-candidate[i-1]))
   if(performance.now()-last>chunk){report?.('检查过渡',i+1,n+1);await pause();last=performance.now()}
  }
  if(ok&&delta<=.05){
   return {...b,weights:candidate,before:peak,residual:after,delta,schedule:[0,.75]}
  }
 }
 let last=performance.now()
 for(let i=0;i<=n;i++){
  signal?.throwIfAborted()
  let s=frame(take,b,i,false)
  if(!good(s)){
   b.failures.push([i,s.before,s.reason])
   if(i>0&&i<n)for(let j=1;j<=200&&!good(s);j++)for(const sign of [-1,1]){
    const w=weights[i]+j*sign*.005
    if(w<0||w>1)continue
    const dy=start.plan.dy+(take.plan.dy-start.plan.dy)*ease(i/n)
    s=measure(take,{...take.plan,w,dy})
    if(good(s)){weights[i]=w;b.corrected++;break}
   }
   if(!good(s)){b.blocked='第 '+i+' 个过渡姿势无法贴合，直接切换';break}
  }
  b.before=Math.max(b.before,s.before);b.residual=Math.max(b.residual,s.after)
  if(i)b.delta=Math.max(b.delta,Math.abs(weights[i]-weights[i-1]))
  if(performance.now()-last>chunk){report?.('检查过渡',i+1,n+1);await pause();last=performance.now()}
 }
 if(b.delta>.05||b.corrected>0){
  // Allocate the change of split earlier/later than the rotation if a fold
  // blocks the naive path. Each alternate path must pass in its entirety.
  let found=false
  for(const [lo,hi] of [[.25,1],[0,.75],[.4,1],[0,.6],[.52,1],[0,.48],[.6,1],[0,.4]]){
   let ok=true,delta=0,peak=0,after=0
   const trial=Array.from({length:n+1},(_,i)=>start.plan.w+(take.plan.w-start.plan.w)*ease(clamp((i/n-lo)/(hi-lo))))
   for(let i=0;i<=n;i++){
    signal?.throwIfAborted()
    const s=frame(take,{...b,weights:trial},i,false)
    if(!good(s)){ok=false;break}
    peak=Math.max(peak,s.before);after=Math.max(after,s.after)
    if(i)delta=Math.max(delta,Math.abs(trial[i]-trial[i-1]))
    if(performance.now()-last>chunk){await pause();last=performance.now()}
   }
   if(ok&&delta<=.07){b.before=peak;b.residual=after;b.weights=trial;b.schedule=[lo,hi];b.delta=delta;b.blocked=null;found=true;break}
  }
  if(!found&&b.delta>.05)b.blocked='过渡形变跳跃，直接切换'
 }
 return b
}
