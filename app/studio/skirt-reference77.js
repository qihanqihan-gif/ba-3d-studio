import {isWaistSkirtBone} from './attachments.js';
import {sampleLocalCurve70} from './wardrobe/local-motion70.mjs';

// Reference only existing binary accessors. No extra animation is advertised.
// This optional hint is specific to unmodified glTF indices; drop on ambiguity.
const eligibleName=/^(Cafe|Formation)_[A-Za-z0-9_]{1,60}$/;
export function retainSkirt77(json,rows,clips) {
  if(!json.asset.extras?.assembly46)return null;
  const previous=json.asset.extras?.ani002;
  if(previous)return previous.skirt77?.version===1?previous.skirt77:null;
  const allowed=new Set(rows.filter(r=>isWaistSkirtBone(r.runtime)).map(r=>r.index));
  const groups=[];
  for(const clip of json.animations??[]){
    if(!eligibleName.test(clip.name)||json.animations.filter(a=>a.name===clip.name).length!==1)continue;
    const duration=clips.find(c=>c.name===clip.name)?.duration;
    if(!(duration>0&&duration<=120))continue;
    const curves=[];
    for(const ch of clip.channels){
      const {node,path}=ch.target;
      if(path!=='rotation'||!allowed.has(node))continue;
      const {input,output,interpolation='LINEAR'}=clip.samplers[ch.sampler];
      curves.push({node,name:json.nodes[node].name,input,output,interpolation});
    }
    if(curves.length&&curves.length<=96)groups.push({clip:clip.name,duration,curves});
  }
  return groups.length&&groups.length<=16?{version:1,groups}:null;
}

function checked(json,i,width,count) {
  if(!Number.isSafeInteger(i)||i<0)return false;
  const a=json.accessors?.[i],v=json.bufferViews?.[a?.bufferView];
  return a?.componentType===5126&&!a.normalized&&!a.sparse&&!a.extensions&&
    a.type===(width===1?'SCALAR':'VEC4')&&a.count===count&&
    v?.buffer===0&&!v.byteStride&&!v.extensions&&!json.buffers[0].uri&&
    [v.byteLength,v.byteOffset??0,a.byteOffset??0].every(n=>Number.isSafeInteger(n)&&n>=0)&&
    (a.byteOffset??0)+4*width*count<=v.byteLength&&
    (v.byteOffset??0)+v.byteLength<=json.buffers[0].byteLength;
}
export async function recoverSkirt77(destination,pairs,name) {
  const {scene,snapshot}=destination,gltf=scene.currentGLTF,parser=gltf?.parser,json=parser?.json;
  const meta=json?.asset?.extras?.ani002,pack=meta?.skirt77;
  if(!json?.asset?.extras?.assembly46||meta?.referencePolicy!=='preserve-input-trs-v1'||
    pack?.version!==1||!eligibleName.test(name)||!Array.isArray(pack.groups)||pack.groups.length>16)return null;
  const matches=pack.groups.filter(g=>g?.clip===name);
  if(matches.length!==1)return null;
  const {duration,curves}=matches[0];
  if(!Number.isFinite(duration)||duration<=0||duration>120||!Array.isArray(curves)||!curves.length||curves.length>96)return null;
  const driven=new Set(pairs.map(p=>p.target.node)),nodes=new Map(),seen=new Set(),tracks=[];
  scene.model.traverse(n=>{
    const id=gltf.correlatedSceneGraph?.threeObjectMap?.get(n)?.nodes??parser.associations?.get(n)?.nodes;
    if(Number.isInteger(id)&&snapshot.weighted.has(n)&&isWaistSkirtBone(n))nodes.set(id,nodes.has(id)?null:n);
  });
  let budget=50000;
  for(const c of curves){
    if(!Number.isSafeInteger(c?.node)||seen.has(c.node)||json.nodes[c.node]?.name!==c.name)return null;
    seen.add(c.node);
    const bone=nodes.get(c.node);
    if(!bone||driven.has(bone))continue;
    const {input,output,interpolation}=c,count=json.accessors?.[input]?.count;
    const cubic=interpolation==='CUBICSPLINE';
    if(!['LINEAR','STEP','CUBICSPLINE'].includes(interpolation)||!Number.isSafeInteger(count)||count<1||
       (budget-=count)<0||!checked(json,input,1,count)||!checked(json,output,4,count*(cubic?3:1)))return null;
    const [{array:times},{array:values}]=await Promise.all([input,output].map(i=>parser.getDependency('accessor',i)));
    if(times.length!==count||values.length!==count*(cubic?12:4)||
       !times.every((v,i)=>Number.isFinite(v)&&v>=0&&v<=duration+1e-4&&(!i||v>times[i-1]))||
       !values.every(v=>Number.isFinite(v)&&Math.abs(v)<1e4))return null;
    for(let i=cubic?4:0;i<values.length;i+=cubic?12:4)
      if(Math.abs(Math.hypot(...values.subarray(i,i+4))-1)>1e-3)return null;
    const curve={track:{times,values},width:4,path:'quaternion',interpolation};
    const rest=bone.quaternion.toArray();
    tracks.push({kind:'skirt',bone,property:'quaternion',sampler:{evaluate(t){
      const q=sampleLocalCurve70(curve,t);
      return q.every(Number.isFinite)&&Math.abs(Math.hypot(...q)-1)<1e-3?q:rest;
    }}});
  }
  return tracks.length?{name,duration,tracks,tipFrames:[],upper:null,wearableBones:[],
    skirtBones:tracks.map(t=>t.bone.name),hairBones:[],torsoBones:[],reference77:true}:null;
}
