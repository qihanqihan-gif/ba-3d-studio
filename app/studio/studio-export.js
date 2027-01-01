import {retimeLocalCurve70,createLocalMotionLayer70} from './wardrobe/local-motion70.mjs';
import {prepareExtras} from "./studio-export-extras.js";
import {retainSkirt77} from './skirt-reference77.js';
import {repairHaloMaterials} from "/shared/halo-material.js";

const widths = {SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
const tick = () => new Promise(resolve=>setTimeout(resolve,0));

function readModel(buffer) {
  const header=new DataView(buffer);
  if (buffer.byteLength<28 || header.getUint32(0,true)!==0x46546c67 || header.getUint32(4,true)!==2 ||
      header.getUint32(8,true)!==buffer.byteLength || header.getUint32(16,true)!==0x4e4f534a) throw Error("需要有效的 GLB 2.0 文件");
  const jsonSize=header.getUint32(12,true), offset=20+jsonSize;
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,jsonSize)));
  if (json.buffers?.length!==1 || json.buffers[0].uri || json.images?.some(im=>im.uri && !im.uri.startsWith("data:")) ||
      offset+8>buffer.byteLength || header.getUint32(offset+4,true)!==0x004e4942 ||
      json.buffers[0].byteLength>header.getUint32(offset,true)) throw Error("当前导出需要内嵌网格与贴图的 GLB");
  return {json, bytes:new Uint8Array(buffer,offset+8,json.buffers[0].byteLength)};
}

// Keep the input reference frame. glTF forbids targeting a matrix via TRS.
// Only accept a decomposition if it reproduces the original matrix.
function exposeReference(node, runtime) {
  if (node.matrix === undefined) return;
  if (!Array.isArray(node.matrix) || node.matrix.length !== 16 || !node.matrix.every(Number.isFinite) ||
      ["translation","rotation","scale"].some(k=>node[k]!==undefined)) throw Error("模型的参考变换格式无效");
  const m=runtime.matrix.clone().fromArray(node.matrix);
  const p=runtime.position.clone(), q=runtime.quaternion.clone(), s=runtime.scale.clone();
  m.decompose(p,q,s);
  const rebuilt=m.clone().compose(p,q,s).elements;
  if (!rebuilt.every((v,i)=>Number.isFinite(v) && Math.abs(v-node.matrix[i])<=1e-6*Math.max(1,Math.abs(v))) ||
      s.toArray().some(v=>Math.abs(v)<1e-9) || Math.abs(q.lengthSq()-1)>1e-5)
    throw Error("参考姿势含有剪切或退化缩放，无法无损写成动画");
  delete node.matrix;
  Object.assign(node,{translation:p.toArray(),rotation:q.toArray(),scale:s.toArray()});
}

function glbWriter(json, bytes, times, name) {
  const sourceCount=json.nodes.length;
  const defaults={translation:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]};
  let singleTime;
  const parts=[bytes], tracks={name,samplers:[],channels:[]};
  const appended=new Map();
  let length=bytes.byteLength;
  function pad() {
    const n=(4-length%4)%4;
    if(n){parts.push(new Uint8Array(n));length+=n;}
  }
  function addView(data) {
    pad();
    const i=json.bufferViews.push({buffer:0,byteOffset:length,byteLength:data.byteLength})-1;
    appended.set(i,data);
    parts.push(data); length+=data.byteLength;
    return i;
  }
  function addAccessor(array,type,{bounds=false}={}) {
    const width=widths[type];
    const componentType=array instanceof Float32Array?5126:array instanceof Uint16Array?5123:array instanceof Uint32Array?5125:0;
    if(!componentType || !width || !array.length || array.length%width) throw Error("导出轨道格式无效");
    const acc={bufferView:addView(array),componentType,count:array.length/width,type};
    if (bounds) {
      acc.min=Array(width).fill(Infinity); acc.max=Array(width).fill(-Infinity);
      for(let i=0;i<array.length;i++){const k=i%width;acc.min[k]=Math.min(acc.min[k],array[i]);acc.max[k]=Math.max(acc.max[k],array[i]);}
    }
    return json.accessors.push(acc)-1;
  }
  const input=addAccessor(times,"SCALAR",{bounds:true});
  return {
    json,times,addAccessor,
    addImage(data,mimeType,name) {
      json.images ||= [];
      return json.images.push({bufferView:addView(data),mimeType,name})-1;
    },
    addTrack(node,path,values,width) {
      if(values.length!==times.length*width || !values.every(Number.isFinite)) throw Error("骨骼姿态有无效数值");
      if(path==="rotation") {
        for(let i=4;i<values.length;i+=4) {
          let dot=0; for(let j=0;j<4;j++)dot+=values[i+j]*values[i-4+j];
          if(dot<0) for(let j=0;j<4;j++)values[i+j]*=-1;
        }
      }
      const first=Array.from(values.subarray(0,width));
      const keep=node<sourceCount && path!=="weights";
      const reference=json.nodes[node][path]??defaults[path];
      // Scene-only props and facial morphs retain their existing first-frame policy.
      if(!keep) json.nodes[node][path]=first;
      const changed=values.some((v,i)=>Math.abs(v-first[i%width])>1e-7);
      if(!changed && tracks.channels.length) {
        if(!keep || first.every((v,i)=>v===Math.fround(reference[i]))) return;
        // A constant pose offset is still part of the clip. One key holds
        // through its duration. The first full track above owns the time span.
        singleTime??=addAccessor(times.subarray(0,1),"SCALAR",{bounds:true});
        const output=addAccessor(values.subarray(0,width),"VEC"+width);
        const sampler=tracks.samplers.push({input:singleTime,output,interpolation:"STEP"})-1;
        tracks.channels.push({sampler,target:{node,path}});
        return;
      }
      const output=addAccessor(values,path==="weights"?"SCALAR":"VEC"+width);
      const sampler=tracks.samplers.push({input,output,interpolation:"LINEAR"})-1;
      tracks.channels.push({sampler,target:{node,path}});
    },
    addCurveTrack(node,path,times,values,width,interpolation) {
      if (!['STEP','LINEAR','CUBICSPLINE'].includes(interpolation) || !times.length ||
          !times.every(Number.isFinite) || values.length!==times.length*width*(interpolation==='CUBICSPLINE'?3:1) ||
          !values.every(Number.isFinite)) throw Error("局部曲线格式无效");
      for(let i=1;i<times.length;i++) if(!(times[i]>times[i-1])) throw Error("局部曲线时间无效");
      const gltfPath=path==="position"?"translation":path==="quaternion"?"rotation":path;
      // Local curves also target original nodes. Do not bake their initial
      // value (or a cubic tangent) into the reference pose.
      const input=addAccessor(times,"SCALAR",{bounds:true});
      const output=addAccessor(values,"VEC"+width);
      const sampler=tracks.samplers.push({input,output,interpolation})-1;
      tracks.channels.push({sampler,target:{node,path:gltfPath}});
    },
    file() {
      repairHaloMaterials(json,bytes,appended);
      json.animations=[tracks];
      json.buffers[0].byteLength=length;
      const encoded=new TextEncoder().encode(JSON.stringify(json));
      const jsonLength=(encoded.length+3)&~3;
      pad();
      const fileSize=28+jsonLength+length;
      if(fileSize>0xffffffff) throw Error("文件超过 GLB 容量");
      const prefix=new Uint32Array([0x46546c67,2,fileSize,jsonLength,0x4e4f534a]);
      return new Blob([prefix,encoded,new Uint8Array(jsonLength-encoded.length).fill(32),
        new Uint32Array([length,0x004e4942]),...parts],{type:"model/gltf-binary"});
    }
  };
}

function bindNodes(json, model, gltf) {
  const rows=[];
  const graph=gltf?.correlatedSceneGraph?.threeObjectMap;
  const indexOf=n=>graph?.get(n)?.nodes ?? gltf?.parser?.associations?.get(n)?.nodes;
  function bind(index,parent) {
    const node=json.nodes[index];
    // Already-baked mouths are part of the input. Only runtime additions lack
    // a source node. Resolve within the right parent, refusing ambiguous names.
    let matches=parent.children.filter(n=>indexOf(n)===index);
    const named=n=>n.userData?.name===node.name || n.name===node.name;
    if(!matches.length)matches=parent.children.filter(n=>indexOf(n)==null&&named(n));
    if(matches.length===1 && node.name && !named(matches[0]))throw Error("源模型节点已改变 "+index);
    if(matches.length!==1) throw Error("无法唯一对应模型节点 "+(node.name || index));
    const runtime=matches[0];
    const meshes=node.mesh===undefined?[]:runtime.isMesh?[runtime]:runtime.children.filter(n=>n.isMesh);
    rows.push({index,runtime,meshes,drawn:false});
    for(const i of node.children || []) bind(i,runtime);
  }
  for (const i of json.scenes[json.scene??0].nodes) bind(i,model);
  return rows;
}

function isDrawn(mesh) {
  for(let parent=mesh;parent;parent=parent.parent) if(!parent.visible) return false;
  return Array.isArray(mesh.material)?mesh.material.some(m=>m.visible!==false):mesh.material?.visible!==false;
}

// Never change the source GLB. In a *single-action export* retain only the
// visible triangles for proven accessory-only islands hidden throughout a take.
// All other groups, vertex streams, joint weights, materials and morphs survive.
function exportParts91(rows,base,actor,donor){
  const work=[]
  if(!base?.asset?.extras?.assembly46||base.skins?.length!==1||!actor||!donor||actor===donor)return work
  for(const row of rows){
    const node=base.nodes[row.index]
    if(node.name!=='Assembly_Body'||node.skin!==0||node.mesh===undefined)continue
    for(const m of row.meshes){
      const x=m.__propProof91
      if(!x||!x.island||!x.derived||!x.original||!x.derived.parent)continue
      if(!x.island.body.length||!x.island.prop.length||x.island.body.length+x.island.prop.length!==x.original.length)continue
      work.push({row,mesh:node.mesh,m,x,hidden:true,bodyDrawn:false})
    }
  }
  return work
}
function activeParts91(work){
  for(const item of work){
    const {x,m}=item
    if(m.__propProof91!==x||!x.derived.parent||isDrawn(x.derived))item.hidden=false
    if(isDrawn(m))item.bodyDrawn=true
  }
}
function bakeProps91(work,builder,bytes){
  const notes=[],json=builder.json
  for(const {mesh,x,hidden,bodyDrawn}of work){
    if(!hidden||!bodyDrawn)continue
    const ps=json.meshes[mesh].primitives
    const match=ps.filter(p=>{
      const a=json.accessors[p.indices],v=json.bufferViews[a?.bufferView]
      if(!a||!v||a.sparse||v.byteStride||a.count!==x.original.length||a.type!=='SCALAR'||(p.mode??4)!==4)return false
      const dataType={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array}[a.componentType]
      if(!dataType||v.buffer!==0)return false
      const start=(v.byteOffset||0)+(a.byteOffset||0),end=start+a.count*dataType.BYTES_PER_ELEMENT
      if(start<0||start%dataType.BYTES_PER_ELEMENT||end>bytes.length)return false
      const arr=new dataType(bytes.buffer,bytes.byteOffset+start,a.count)
      return arr.every((n,i)=>n===x.original[i])
    })
    if(match.length!==1)throw Error('未能唯一核对分离道具的原始网格，请保留底模。')
    const p=match[0],old=p.indices,arr=Uint32Array.from(x.island.body)
    p.indices=builder.addAccessor(arr,'SCALAR')
    json.bufferViews[json.accessors[p.indices].bufferView].target=34963
    notes.push({mesh,primitive:ps.indexOf(p),original:old,retained:p.indices,hiddenFaces:x.island.prop.length/3,bones:x.names})
  }
  if(notes.length)json.asset.extras={...json.asset.extras,borrowedVisibility91:notes}
}

export async function bakeStudioGlb({player,url,actor,donor,clip,name,stillCurrent,progress}) {
  const session=player.session;
  const duration=session?.duration;
  if (!(duration>0 && Number.isFinite(duration))) throw Error("先选择一个可播放的动作");
  function check(){if (!stillCurrent() || player.session!==session)throw new DOMException("导出已取消","AbortError");}
  const response=await fetch(url);
  if(!response.ok) throw Error("读取出镜角色模型失败 "+response.status);
  const {json,bytes}=readModel(await response.arrayBuffer()); check();
  const stage=session.destination.scene;
  const rows=bindNodes(json,stage.model,stage.currentGLTF);
  const skirt77=retainSkirt77(json,rows,stage.animations);
  for(const row of rows)exposeReference(json.nodes[row.index],row.runtime);
  if (session.localMotion70===undefined) session.localMotion70=createLocalMotionLayer70(session);
  const localWrites=[];
  for (const curve of session.localMotion70?.curves || []) {
    const row=rows.find(item=>item.runtime===curve.node);
    const retimed=retimeLocalCurve70(curve,duration);
    if(row&&retimed)localWrites.push({index:row.index,curve:retimed,source:curve});
  }
  const localPaths=new Set(localWrites.map(item=>item.index+":"+({position:"translation",quaternion:"rotation"}[item.curve.path]||item.curve.path)));
  const channels=rows.map(row=>{
    const morph=row.meshes.find(mesh=>mesh.morphTargetInfluences?.length);
    return {row,morph,width:morph?.morphTargetInfluences.length || 0};
  });
  const floatsPerFrame=channels.reduce((sum,item)=>sum+10+item.width,0);
  const fps=Math.min(60,Math.floor((16_000_000/floatsPerFrame-2)/duration));
  if (fps<12) throw Error("这段动作过长，当前浏览器的烘焙内存预算不足");
  // Keep the garment calibration knots on the bake grid. A float32 duration
  // can put a nominal 76-frame interval just above 76 and skip all inner knots.
  const knots=session.walkSkirt?.samplesPerLoop;
  const perKnot=knots ? Math.floor(duration*fps/knots+1e-6) : 0;
  const steps=perKnot>0 ? knots*perKnot : Math.max(1,Math.ceil(duration*fps));
  const times=Float32Array.from({length:steps+1},(_,i)=>duration*i/steps);
  const builder=glbWriter(json,bytes,times,name);
  const hiddenParts91=exportParts91(rows,json,actor,donor);
  for(const item of channels) {
    item.position=new Float32Array(times.length*3); item.rotation=new Float32Array(times.length*4);
    item.scale=new Float32Array(times.length*3);
    if(item.width) item.weights=new Float32Array(times.length*item.width);
  }
  const extras=prepareExtras(stage.target,new Set(rows.flatMap(r=>[r.runtime,...r.meshes])),builder);
  let lastYield=performance.now();
  for(let frame=0;frame<times.length;frame++) {
    check();
    // seek() wraps at the exact duration. Sample the authored last pose just before that boundary.
    player._pose(frame===steps?Math.max(0,duration-1e-7):times[frame]);
    stage.target.updateWorldMatrix(true,true);
    for(const item of channels) {
      const {row}=item, n=row.runtime;
      n.position.toArray(item.position,frame*3); n.quaternion.toArray(item.rotation,frame*4); n.scale.toArray(item.scale,frame*3);
      if(item.width) item.weights.set(item.morph.morphTargetInfluences,frame*item.width);
      if(!row.drawn && row.meshes.some(isDrawn)) row.drawn=true;
    }
    activeParts91(hiddenParts91);
    extras.sample(frame);
    if(performance.now()-lastYield>20){progress(frame/steps);await tick();lastYield=performance.now();}
  }
  for(const item of channels) {
    const {index,meshes,drawn}=item.row;
    if(meshes.length && !drawn){delete json.nodes[index].mesh;delete json.nodes[index].skin;delete json.nodes[index].weights;}
    if(!localPaths.has(index+":translation"))builder.addTrack(index,"translation",item.position,3);
    if(!localPaths.has(index+":rotation"))builder.addTrack(index,"rotation",item.rotation,4);
    if(!localPaths.has(index+":scale"))builder.addTrack(index,"scale",item.scale,3);
    if(item.width && drawn)builder.addTrack(index,"weights",item.weights,item.width);
  }
  for (const item of localWrites)
    builder.addCurveTrack(item.index,item.curve.path,item.curve.times,item.curve.values,item.curve.width,item.curve.interpolation);
  bakeProps91(hiddenParts91,builder,bytes);
  const warnings=await extras.finish();
  check();
  json.asset.extras={...json.asset.extras,ani002:{actor,donor,clip,duration,samples:times.length,warnings,referencePolicy:"preserve-input-trs-v1",
    ...(skirt77?{skirt77}:{}),localMotion70:localWrites.length?{sourceClip:session.localMotion70.clip,
      tracks:localWrites.map(({source})=>({name:source.name,path:source.path,interpolation:source.interpolation,relativeTip:source.relativeTip}))}:null}};
  return {blob:builder.file(),warnings};
}
