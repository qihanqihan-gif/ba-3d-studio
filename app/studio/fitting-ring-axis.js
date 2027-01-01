// R27.043 043-B2 隔离原型：按头骨权重 / 颈轴归一化高度重新切环（可开关，默认关；不改原 251 池路径）
// v2：在 v1（12 分位、3 段容差）基础上增加：
//  - 多高度切环层候选（tCut 5 层），按配对缝隙/径向抖动/缺位估算自动挑最小残差层
//  - 候选稀疏时自适应放宽候选半径/高度范围，并按 NB=12→8→6 合并分位/角度回退
//  - 每层多参考半径与 4 段容差，按估算分数择优；原 v1 稳定成功（低缝隙）时保持原结果
import {T} from './fitting-runtime.js'
const v=()=>new T.Vector3()
const point=(mesh,i)=>v().fromBufferAttribute(mesh.geometry.attributes.position,i)
const key=p=>p.toArray().map(x=>Math.round(x*100000)).join('/')
const overlay=name=>!(/_(face|body)$/i.test(name))&&(/(hair|eyebrow|eyemouth|eyemoutn|eyelash|eyeline|sunglass|alpha|eye)/i.test(name)||/mouth/i.test(name))
export function profileAxis(model){
 const anchor=v().setFromMatrixPosition(model.anchor), length=anchor.distanceTo(model.neck)
 const failed=(reason,diag={})=>({reason,points:[],diag})
 if(!(length>.01&&length<.08))return failed('颈部尺度待核对')
 const dir=anchor.clone().sub(model.neck).normalize()
 const neckAxis=model.neck.clone()
 function measure(p){
  const rel=p.clone().sub(anchor), t=rel.dot(dir)/length
  const q=p.clone().sub(neckAxis)
  const radVec=q.clone().addScaledVector(dir,-q.dot(dir))
  return {rel,t,radius:radVec.length()/length,radiusM:radVec.length(),radVec}
 }
 function collect(group,rMax,tMin,tMax){
  const map=new Map()
  for(const mesh of group.children){
   const part=mesh.userData.part||''
   if(overlay(part))continue
   const geo=mesh.geometry,idx=geo.index
   if(!idx)continue
   const used=new Set();for(let k=0;k<idx.count;k++)used.add(idx.getX(k))
   for(const i of used){
    const p=point(mesh,i),m=measure(p)
    if(m.radiusM<.010||m.radius>rMax||m.t<tMin||m.t>tMax)continue
    const id=key(p)
    if(!map.has(id))map.set(id,{p,rel:m.rel,t:m.t,radius:m.radius,radiusM:m.radiusM,ang:Math.atan2(m.radVec.x,m.radVec.z),refs:[]})
    map.get(id).refs.push({part,i})
   }
  }
  return [...map.values()]
 }
 const quant=(arr,q)=>{const s=arr.map(x=>x.t).sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.max(0,Math.floor(q*(s.length-1))))]}
 function estRadius(list,tCut,strict){
  const near2=list.filter(c=>Math.abs(c.t-tCut)<=.32&&(!strict||(c.radiusM>=.016&&c.radiusM<=.044))&&(strict||(c.radius>=.45&&c.radius<=1.55))).map(c=>c.radius).sort((a,b)=>a-b)
  if(near2.length>=3)return near2[Math.floor(near2.length*.35)]
  const all=list.filter(c=>!strict||(c.radiusM>=.014&&c.radiusM<=.048)).map(c=>c.radius).sort((a,b)=>a-b)
  return all[Math.floor(all.length*.3)]||(strict?0:1.05)
 }
 function pairConfig(topC,baseC,tCut,strict,rRef,tolR,NB){
  const STEP=Math.PI*2/NB
  const binOf=a=>((Math.round(a/STEP)%NB)+NB)%NB
  const okR=c=>!strict||(c.radiusM>=.013&&c.radiusM<=.050)
  const topBins=new Map(),baseBins=new Map()
  const put=(list,map,which)=>{
   for(const c of list){
    if(!okR(c)||Math.abs(c.radius-rRef)>tolR)continue
    const bi=binOf(c.ang)
    if(!map.has(bi))map.set(bi,[])
    map.get(bi).push(c)
   }
  }
  put(topC,topBins);put(baseC,baseBins)
  const picked=[];let gaps=0
  for(let b=0;b<NB;b++){
   const ts=topBins.get(b)||[],bs=baseBins.get(b)||[]
   if(!ts.length||!bs.length){gaps++;continue}
   let best=null
   for(const t of ts)for(const c of bs){
    const gap=Math.abs(t.t-c.t)*length*1000
    if(gap>26)continue
    const cost=gap*.9+Math.abs(t.radius-c.radius)*length*1000*1.1
      +Math.abs(t.t-tCut)*length*1000*.35+Math.abs(c.t-tCut)*length*1000*.35
      +Math.abs(t.radius-rRef)*length*1000*.15+Math.abs(c.radius-rRef)*length*1000*.15
    if(!best||cost<best.cost)best={t,c,cost,gap}
   }
   if(!best){gaps++;continue}
   picked.push({b,t:best.t,c:best.c,gap:best.gap,cost:best.cost})
  }
  return {picked,gaps,NB}
 }
 function evaluate(topC,baseC,tag){
  const tTopLow=quant(topC,.08),tBaseHigh=quant(baseC,.92)
  if(!Number.isFinite(tTopLow)||!Number.isFinite(tBaseHigh))return null
  const overlap=tBaseHigh-tTopLow
  const cuts=[]
  for(const f of [.12,.3,.5,.7,.86]){
   const c=tTopLow+overlap*f
   if(Number.isFinite(c))cuts.push(c)
  }
  if(!cuts.length)cuts.push(quant(topC,.1))
  let best=null
  outer: for(const tCut of cuts) for(const strict of [true,false]){
   const rTop=estRadius(topC,tCut,strict),rBase=estRadius(baseC,tCut,strict)
   if(!(rTop>0&&rBase>0))continue
   const rSet=[...new Set([(rTop+rBase)/2,rTop,rBase].map(x=>Math.round(x*100)/100))]
   for(const rRef of rSet) for(let pass=0;pass<4;pass++){
    const tolR=[.55,.85,1.25,1.65][pass]
    for(const NB of [12,8,6]){
     const cfg=pairConfig(topC,baseC,tCut,strict,rRef,tolR,NB)
     const minPts=NB===12?7:6
     if(cfg.picked.length<minPts)continue
     let picked=cfg.picked.slice()
     if(picked.length===8){
      const worst=picked.reduce((a,x,i)=>(x.gap>picked[a].gap||(x.gap===picked[a].gap&&x.cost>picked[a].cost))?i:a,0)
      picked.splice(worst,1)
     }
     let maxGap=0,radJ=0
     for(const e of picked){maxGap=Math.max(maxGap,e.gap);radJ=Math.max(radJ,Math.abs(e.t.radius-e.c.radius)*length*1000)}
     let mt=0,mr=0
     for(const e of picked){mt+=(e.t.t+e.c.t)/2;mr+=(e.t.radius+e.c.radius)/2}
     mt/=picked.length;mr/=picked.length
     let vt=0,vr=0
     for(const e of picked){const dt=(e.t.t+e.c.t)/2-mt,dr=(e.t.radius+e.c.radius)/2-mr;vt+=dt*dt;vr+=dr*dr}
     const stdTmm=Math.sqrt(vt/picked.length)*length*1000,stdRmm=Math.sqrt(vr/picked.length)*length*1000
     const gapCount=NB-picked.length
     const score=maxGap+radJ*.25+stdTmm*.5+stdRmm*.6
     if(tag!=='tight'&&(stdRmm>12||stdTmm>18||maxGap>10))continue
     if(!best||score<best.score-1e-6||(Math.abs(score-best.score)<=1e-6&&picked.length>best.picked.length)){
      picked.sort((a,b)=>a.b-b.b)
      best={score,picked,tCut,strict,rRef,tolR,NB,gaps:gapCount,maxGap,radJ,stdTmm,stdRmm,tTopLow,tBaseHigh,rTop,rBase,tag}
     }
     if(best&&best.maxGap<=.8&&best.radJ<=2&&best.gaps===0)break outer
     if(NB>=8)break
    }
   }
  }
  return best
 }
 function finish(best,topC,baseC){
  const pts=best.picked.map(e=>({id:'axis:'+best.NB+':'+e.b,top:e.t.refs.map(r=>({part:r.part,i:r.i})),base:e.c.refs.map(r=>({part:r.part,i:r.i})),rel:e.t.rel.clone().add(e.c.rel).multiplyScalar(.5)}))
  let chin=Infinity
  for(const c of topC){const q=c.rel.clone().divideScalar(length);if(Math.abs(q.x)<.9&&q.z>1.4&&q.z<3.6)chin=Math.min(chin,c.p.y)}
  if(!Number.isFinite(chin)){const cand=topC.filter(c=>c.rel.z>0);if(cand.length)chin=Math.min(...cand.map(c=>c.p.y))}
  const chinRel=Number.isFinite(chin)?chin-anchor.y:-0.45*length*Math.abs(dir.y)
  const diag={strict:best.strict,tCut:+best.tCut.toFixed(3),tTopLow:+best.tTopLow.toFixed(3),tBaseHigh:+best.tBaseHigh.toFixed(3),
   rRef:+best.rRef.toFixed(2),rTop:+best.rTop.toFixed(2),rBase:+best.rBase.toFixed(2),topCand:topC.length,baseCand:baseC.length,
   bins:best.picked.length,gaps:best.gaps,maxGapMm:+best.maxGap.toFixed(2),radJmm:+best.radJ.toFixed(2),stdTmm:+best.stdTmm.toFixed(2),stdRmm:+best.stdRmm.toFixed(2),NB:best.NB,tag:best.tag,score:+best.score.toFixed(2)}
  if(!Number.isFinite(chinRel)||Math.abs(chinRel)>length*1.4)return failed('下巴位置待核对',diag)
  const axisY=(anchor.y-model.neck.y)/length
  if(!(axisY>.8))return failed('颈部方向待核对',diag)
  diag.chin=+chinRel.toFixed(4)
  return {points:pts,chin:chinRel,length,axisY,anchor:model.anchor.clone(),mode:'axis',split:false,strip:0,diag}
 }
 const tightTop=collect(model.top,2.2,-2.2,1.0),tightBase=collect(model.base,2.2,-2.2,1.0)
 let best=null,chosen=null
 if(tightTop.length>=4&&tightBase.length>=4){
  const c=evaluate(tightTop,tightBase,'tight')
  if(c)best=c
  // v1 稳定成功的低残差情形直接沿用，避免无谓改动
  if(best&&best.maxGap<=1.5&&best.radJ<=2&&best.picked.length>=7)return finish(best,tightTop,tightBase)
 }
 const layers=best?[]:[['wide',4.8,-2.4,2.2],['wider',8,-2.6,3.5]]
 for(const [tag,rMax,tMin,tMax] of layers){
  const tt=collect(model.top,rMax,tMin,tMax),tb=collect(model.base,rMax,tMin,tMax)
  if(tt.length<4||tb.length<4)continue
  const c=evaluate(tt,tb,tag)
  if(c&&(!best||c.score<best.score-1e-6)){best=c;chosen=[tt,tb]}
 }
 if(!best){
  return failed('颈轴重切环不足八向',{topCand:tightTop.length,baseCand:tightBase.length})
 }
 if(!chosen)chosen=[tightTop,tightBase]
 // 若最优来自宽松候选集但 top 候选过度稀疏，保持诊断
 return finish(best,chosen[0],chosen[1])
}
