// Runtime equivalents of em, eb, eG and eT for the pinned model-viewer Three instance.
import {wristTransfer} from './wrist61.js';
import {isWaistSkirtBone} from './attachments.js';
import {findActorCue, findAlternateOutfit} from './actor-cues.js';
const propName=/(?:^|[_. -])(?:prop|weapon|gamepad|calculator|shield|wheelchair|chair|cup|book|laptop|tablet|umbrella|microphone|guitar|violin|drum|piano|ball|camera|penlight|bottle|snack|food|present|broom|fan|ticket|punch|flag|cake|macaron|fork|spoon|knife|wrench|screwdriver|hammer|medicine|pill|bullet|cart|bomb|(?:hand)?grenade|missile|detonator|table|bag|phone|smartphone|milk|bread|cheer|dron|drone|instrument|speaker|keyboard)(?=$|[_. 0-9-])/i;
const protectedName=/(?:^|[_. -])(?:hair|tail|ear|skirt|cloth|ribbon|cape|hat|cap|helmet|headwear|halo|face|eye|mouth|brow)(?=$|[_. 0-9-])/i;
const faceMaterial=/(?:^|[_. -])(?:eyemouth|eyebrow|face|hair|halo)(?=$|[_. 0-9-])/i;
// Mesh and material names in the archive also contain joined words such as TeaSet and PropBook.
const propMaterial=/weapon|gamepad|calculator|icecream|shield|cup|book|laptop|tablet|bag|umbrella|microphone|guitar|violin|drum|piano|accessory|tea|chair|sofa|furniture|ball|camera|penlight|bottle|snack|food|present|broom|fan|prop|dronpad|ticket|punch|flag|bomb|grenade|missile|detonator/i;
const key=n=>n.toLowerCase().replace(/[^a-z0-9]/g,'');
const body=n=>/^(?:bip001(?:pelvis|spine\d*|head|neck|[lr](?:hand|foot|thigh|calf|upperarm|forearm|clavicle|finger\d*))|hips|head|spine\d*)$/.test(key(n.name));
const materials=m=>Array.isArray(m.material)?m.material:[m.material];
const cache=new WeakMap();
function optional(n){for(;n;n=n.parent)if(n.userData.optional===true)return n;return null;}
function ancestryVisible(n){for(;n;n=n.parent)if(!n.visible)return false;return true;}
function propBone(n,masks){
  for(;n;n=n.parent){
    if(n.userData.viewerAnimatedPropBranch || masks.has(n))return true;
    if(protectedName.test(n.name))break;
    if(propName.test(n.name)||/^boneacc(?:root)?$/.test(key(n.name)))return true;
    if(body(n))break;
  }
  return false;
}
// R11 clothing evidence: a bag sewn into a Body primitive can follow its
// own shoulder. An instrument case under bone_prop remains a performance prop.
function wornBodyChain(n,masks) {
  let worn=false;
  for(;n;n=n.parent){
    if(masks.has(n)||n.userData.viewerAnimatedPropBranch||/(?:^|[_. -])(?:prop|weapon)(?=$|[_. 0-9-])/i.test(n.name))return false;
    if(body(n))return worn;
    worn ||= /(?:^|[_. -])(?:bag|strap)(?=$|[_. 0-9-])/i.test(n.name);
  }
  return false;
}
function range(g){const idx=g.index, pos=g.getAttribute('position'),start=g.drawRange.start;return [start,Math.min(idx?.count??pos.count,start+g.drawRange.count)];}
function weighted(mesh) {
  if(!mesh.isSkinnedMesh)return [];
  const g=mesh.geometry,si=g.getAttribute('skinIndex'),sw=g.getAttribute('skinWeight');if(!si||!sw)return mesh.skeleton.bones;
  const seen=new Set(), [lo,hi]=range(g);
  for(let i=lo;i<hi;i++){const v=g.index?g.index.getX(i):i;for(let j=0;j<Math.min(si.itemSize,sw.itemSize);j++)if(sw.getComponent(v,j)>1e-6)seen.add(si.getComponent(v,j));}
  return [...seen].map(i=>mesh.skeleton.bones[i]).filter(Boolean);
}
function isProp(m,bones,masks){
  if(m.userData.viewerProp||optional(m))return true;
  if(m.isSkinnedMesh && m.skeleton.bones.length>=4){
    const all=m.skeleton.bones, names=all.map(n=>n.name).join(' ');
    const ownRig=all.every(n=>{for(;n;n=n.parent)if(body(n))return false;return true;});
    if(ownRig && /(?:^|[_. -])head(?:$|[_. 0-9-])/i.test(names)&&/(?:^|[_. -])(?:body|spine)(?:$|[_. 0-9-])/i.test(names)&&/(?:^|[_. -])(?:arm|leg|thigh|calf|foot|paw)(?:$|[_. 0-9-])/i.test(names))return true;
  }
  const mat=materials(m).map(x=>x?.name||'').join(' ');
  if(faceMaterial.test(mat))return false;
  if(bones.length>=3 && bones.every(n=>{for(;n;n=n.parent)if(body(n))return false;return true;}) &&
    bones.some(b=>/(?:^|[_. -])(?:wheel|rotor|propeller|tread|caterpillar|tire|axle)(?=$|[_. 0-9-])/i.test(b.name))&&
    bones.some(b=>/(?:^|[_. -])(?:wing|turret|hull|chassis|cockpit|fuselage|handlebar|rudder)(?=$|[_. 0-9-])/i.test(b.name)))return true;
  if(bones.length && bones.every(n=>propBone(n,masks)))return true;
  // An indexed skirt panel can have its own non-Body material (e.g. Frill).
  // Preserve its fabric. partition() can still take out independently weighted props.
  if(bones.some(isWaistSkirtBone))return false;
  if(/body/i.test(mat))return false;
  if(propName.test(m.name+' '+mat)||propMaterial.test(m.name+' '+mat)){
    // The exporter can name a single body-and-equipment primitive after its
    // shield. Keep a complete weighted body and let partition split its gear.
    const joints=new Set(bones.map(b=>key(b.name)));
    const fullBody=['pelvis','head','lforearm','rforearm','lcalf','rcalf']
      .every(part=>joints.has('bip001'+part));
    return !fullBody;
  }
  return bones.length>0 && bones.every(n=>{
    if(body(n))return false;
    for(;n&&!body(n);n=n.parent)if(protectedName.test(n.name))return false;
    return true;
  });
}
function partition(m,masks){
  if(!m.isSkinnedMesh||Array.isArray(m.material)||m.geometry.groups.length||faceMaterial.test(m.material?.name??''))return null;
  const bodyMaterial=/body/i.test(m.material?.name??'');
  const tags=m.skeleton.bones.map(b=>propBone(b,masks)&&!(bodyMaterial&&wornBodyChain(b,masks)));
  return partitionByWeights(m,tags);
}
function partitionByWeights(m,tags){
  const g=m.geometry,si=g.getAttribute('skinIndex'),sw=g.getAttribute('skinWeight');if(!si||!sw)return null;
  if(!tags.some(Boolean))return null;
  function pure(v){let sum=0;for(let j=0;j<Math.min(si.itemSize,sw.itemSize);j++){const w=sw.getComponent(v,j);if(w<=1e-6)continue;if(!tags[si.getComponent(v,j)])return false;sum+=w;}return sum>.999;}
  const part={body:[],prop:[]},[lo,hi]=range(g);
  for(let i=lo;i+2<hi;i+=3){const a=[0,1,2].map(k=>g.index?g.index.getX(i+k):i+k);(a.every(pure)?part.prop:part.body).push(...a);}
  return part.prop.length?part:null;
}
function geometryFor(g,indices){
  const out=new g.constructor(), verts=[],map=new Map();
  const indexed=indices.map(i=>{if(!map.has(i)){map.set(i,verts.length);verts.push(i);}return map.get(i);});
  const subset=a=>{
    const inter=a.isInterleavedBufferAttribute, original=inter?a.data.array:a.array;
    const array=new original.constructor(verts.length*a.itemSize);
    for(let i=0;i<verts.length;i++)for(let k=0;k<a.itemSize;k++)
      array[i*a.itemSize+k]=original[inter?verts[i]*a.data.stride+a.offset+k:verts[i]*a.itemSize+k];
    const b=a.clone();b.array=array;b.count=verts.length;b.normalized=a.normalized;return b;
  };
  for(const [k,a] of Object.entries(g.attributes))out.setAttribute(k,subset(a));
  for(const [k,attrs] of Object.entries(g.morphAttributes))out.morphAttributes[k]=attrs.map(subset);
  out.morphTargetsRelative=g.morphTargetsRelative;out.name=g.name;out.setIndex(indexed);return out;
}
function collapses(mesh){
  if(mesh.name==='viewer-outline'||mesh.morphTargetInfluences?.length!==1)return false;
  const g=mesh.geometry,p=g.getAttribute('position'),morph=g.morphAttributes.position;
  if(!p||p.count<3||morph?.length!==1||p.count!==morph[0].count)return false;
  const spans=[0,1,2].map(j=>{
    let lo=Infinity,hi=-Infinity,toLo=Infinity,toHi=-Infinity;
    for(let i=0;i<p.count;i++){const v=p.getComponent(i,j),to=morph[0].getComponent(i,j)+(g.morphTargetsRelative?v:0);
      lo=Math.min(lo,v);hi=Math.max(hi,v);toLo=Math.min(toLo,to);toHi=Math.max(toHi,to);}
    return [hi-lo,toHi-toLo];
  });
  const base=Math.hypot(...spans.map(s=>s[0])), atOne=Math.hypot(...spans.map(s=>s[1]));
  return Number.isFinite(base)&&base>1e-5&&Number.isFinite(atOne)&&atOne<=1e-6*Math.max(1,base);
}
function scan(scene){
  const root=scene.model;if(cache.has(root))return cache.get(root);
  const byName=new Map(),meshes=[], bonesWithBody=new Set(),clipCache=new WeakMap(),masks=new Set();
  root.traverse(n=>{if(!byName.has(n.name))byName.set(n.name,n);byName.set(n.uuid,n);
    if(n.isBone&&body(n))for(let a=n;a;a=a.parent)bonesWithBody.add(a);
    if(n.isMesh&&n.name!=='viewer-outline')meshes.push(n);});
  const forTrack=t=>{const name=t.name.slice(0,t.name.lastIndexOf('.'));return byName.get(name)||byName.get(/bones\[([^\]]+)\]$/.exec(name)?.[1]);};
  const clips=scene.animations||[], limits=new Map();
  for(const c of clips)for(const t of c.tracks){
    if(!t.name.endsWith('.scale'))continue;
    const n=forTrack(t);if(!n?.isBone||!/(?:^|[_. -])mask(?=$|[_. 0-9-])/i.test(n.name))continue;
    const v=limits.get(n)??[Infinity,Math.max(...n.scale.toArray().map(Math.abs))], sample=t.createInterpolant();
    for(const time of t.times){const a=sample.evaluate(time);if(a.length!==3||!a.every(Number.isFinite))continue;
      const s=Math.max(...a.map(Math.abs));v[0]=Math.min(v[0],s);v[1]=Math.max(v[1],s);}
    limits.set(n,v);
  }
  for(const [n,[lo,hi]] of limits)if(hi>1e-6&&lo<=.00101*hi)masks.add(n);
  const records=meshes.map(m=>{
    const joints=weighted(m), halo=materials(m).some(material=>/halo/i.test(material?.name ?? ''));
    const prop=!halo && isProp(m,joints,masks), part=prop||halo ? null : partition(m,masks);
    return {m,joints,halo,prop:prop||Boolean(part&&!part.body.length),part:part?.body.length?part:null,root:optional(m),collapse:collapses(m)};});
  const ownership=new Map();
  for(const r of records){
    const owner=r.root??r.m;
    for(const j of r.m.isSkinnedMesh?r.joints:[r.m.parent])for(let n=j;n?.isBone&&!bonesWithBody.has(n);n=n.parent){
      if(!ownership.has(n))ownership.set(n,new Set()); ownership.get(n).add(owner);}
  }
  for(const r of records)if(r.root){
    r.controls=new Set();for(let n=r.m;n;n=n.parent){r.controls.add(n);if(n===r.root)break;}
    for(const j of r.joints)if(!bonesWithBody.has(j)){
      r.controls.add(j);for(let n=j.parent;n?.isBone&&!bonesWithBody.has(n)&&ownership.get(n)?.size===1;n=n.parent)r.controls.add(n);
    }
  }
  const result={records,bonesWithBody,forTrack,driven(clip){if(!clip)return new Set();if(!clipCache.has(clip))clipCache.set(clip,new Set(clip.tracks.map(forTrack).filter(Boolean)));return clipCache.get(clip);}};
  cache.set(root,result);return result;
}
function mount(scene){
  const data=scan(scene), items=[],splits=[],geometries=[],extra=[],original=[];
  function separate(m,part,suffix){
    const donor=m.clone(false),base=geometryFor(m.geometry,part.body),prop=geometryFor(m.geometry,part.prop);
    m.geometry=base;donor.geometry=prop;geometries.push(base,prop);
    donor.name=m.name+suffix;donor.userData={viewerDerivedNode:true,viewerProp:true};
    donor.skeleton=m.skeleton;donor.morphTargetInfluences=m.morphTargetInfluences;donor.morphTargetDictionary=m.morphTargetDictionary;
    m.parent.add(donor);extra.push(donor);
    items.push({m:donor,originalMesh:m,prop:true,visible:m.visible,collapse:collapses(donor)});
    return donor;
  }
  for(const r of data.records){
    const {m,part}=r;original.push({m,geometry:m.geometry,visible:m.visible});
    items.push({...r,visible:m.visible});
    if(!part)continue;
    separate(m,part,'-embedded-prop');
    splits.push({mesh:m.name,propTriangles:part.prop.length/3,bodyTriangles:part.body.length/3});
  }
  return {items,splits,data,separate,dispose(){for(const n of extra)n.removeFromParent();
    for(const x of original){x.m.geometry=x.geometry;x.m.visible=x.visible;}for(const g of geometries)g.dispose();}};
}
// These GLBs include another performer's clip on the student's rig. JP 1.75
// PlayableDirector scene bindings identify the actual receiver of each track.
const guestRoles = new Map([
  ['01_Exs_Cutin_Droid_Kaiserpmc_AR', ['CH0258_Mesh','Droid_Kaiserpmc_AR_Mesh']],
  ['01_Exs_Cutin_Droid_Kaiserpmc_Shield', ['CH0258_Mesh','Droid_Kaiserpmc_Shield_Mesh']],
  ['Exs_Yukata_StreetGhostes_RL', ['CH0255_Mesh','Yukata_StreetGhostes_RL_Mesh']],
  ['Exs_Yukata_StreetGhostes', ['CH0257_Mesh','Yukata_StreetGhostes_RL_1']],
]);

function intersects(controls,driven) {
  for (const n of controls) if (driven.has(n)) return true;
  return false;
}

function independentBranches(joints,shared) {
  const groups=new Map();
  for (const joint of joints) {
    const path=[];
    let n=joint;
    for (;n && !shared.has(n);n=n.parent) path.push(n);
    // A rigid attachment on the wrist or torso inherits the body animation.
    while (n && !body(n)) n=n.parent;
    if (!path.length || n) continue;
    const root=path.at(-1);
    if (!groups.has(root)) groups.set(root,{controls:new Set(),joints:[]});
    const group=groups.get(root);
    for (const part of path) group.controls.add(part);
    group.joints.push(joint);
  }
  return groups.values();
}

function guestEquipment(source, scene, clip) {
  const binding = guestRoles.get(clip?.name);
  if (!binding || !scene.model.getObjectByName(binding[0])) return null;
  const {data,items} = source;
  const driven = data.driven(clip);
  const unused = new Set(), splits = [];
  for (const item of items.slice()) {
    const {m,prop,root}=item;
    if (!prop || !m.isSkinnedMesh || root) continue;
    const meshControls=new Set([m]);
    for (let n=item.originalMesh ?? m; n && !data.bonesWithBody.has(n); n=n.parent) meshControls.add(n);
    if (intersects(meshControls,driven)) continue;
    const weights=item.joints ?? weighted(m), unkeyed=new Set();
    for (const group of independentBranches(weights,data.bonesWithBody)) {
      if (intersects(group.controls,driven)) continue;
      // Static scenery has no other clip establishing independent control.
      if (scene.animations.some(c => c!==clip && intersects(group.controls,data.driven(c)))) {
        for (const joint of group.joints) unkeyed.add(joint);
      }
    }
    if (!unkeyed.size) continue;
    if (unkeyed.size===weights.length) {unused.add(m);continue;}
    if (Array.isArray(m.material) || m.geometry.groups.length) continue;
    // Keep every triangle spanning two branches on the visible mesh.
    const part=partitionByWeights(m,m.skeleton.bones.map(j=>unkeyed.has(j)));
    if (!part || !part.body.length) continue;
    unused.add(source.separate(m,part,'-guest-equipment'));
    item.joints=weighted(m);
    splits.push({mesh:m.name,retainedTriangles:part.body.length/3,unusedTriangles:part.prop.length/3});
  }
  return {performer:binding[1],unused,splits,showUnused:false};
}

// Each registered vertex remains near this donor finger throughout the loop.
// The case, zipper and handles share a branch. The stage keyboard is separate.
const bandAiriGrips = {
  Airi_Original_Weapon: {
    vertices:3969, joint:'Bip001_Weapon', wrist:'lhand',
    Normal_Attack_Ing:{vertex:746, finger:'Bip001_L_Finger21'},
    Kneel_Attack_Ing:{vertex:1298, finger:'Bip001_L_Finger01'},
  },
  CH0251_Prop: {
    vertices:1146, joint:'bone_pianobag_handle_02', wrist:'rhand',
    Normal_Attack_Ing:{vertex:316, finger:'Bip001_R_Finger0'},
    Kneel_Attack_Ing:{vertex:315, finger:'Bip001_R_Finger0'},
  },
};

function heldContact(mesh, target, donor, clip, pairs, targetItems) {
  const part=bandAiriGrips[mesh.material?.name];
  const grip=part?.[clip?.name];
  if (!grip || !mesh.isSkinnedMesh || !donor.model.getObjectByName('CH0251_Mesh') ||
      mesh.geometry.attributes.position.count!==part.vertices ||
      !mesh.skeleton.bones.some(b=>b.name===part.joint)) return null;
  const wrist=pairs.find(p=>p.source.canonical===part.wrist);
  const sourceFinger=donor.model.getObjectByName(grip.finger);
  if (!wrist || !sourceFinger) return null;
  // Use a mapped fingertip if the target actually skins it. On rigs with
  // only an animated wrist endpoint, retain the authored wrist-to-grip offset.
  const finger=pairs.find(p=>p.source.node===sourceFinger &&
    targetItems.some(item=>!item.prop && !item.halo && item.joints?.includes(p.target.node)));
  const anchor=finger??wrist;
  const sourcePoint=mesh.position.clone(), targetPoint=sourcePoint.clone(), witness=sourcePoint.clone();
  let shift=0;
  return {mesh, apply(matrix,inverseDonor) {
    shift=0;
    mesh.getVertexPosition(grip.vertex,witness).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverseDonor);
    sourceFinger.getWorldPosition(sourcePoint).applyMatrix4(inverseDonor);
    // A hidden, replaced or released grip must not pull a prop to the actor.
    if (witness.distanceTo(sourcePoint)>.030) return;
    anchor.source.node.getWorldPosition(sourcePoint).applyMatrix4(inverseDonor);
    target.target.worldToLocal(anchor.target.node.getWorldPosition(targetPoint));
    targetPoint.sub(sourcePoint);
    const drift=targetPoint.length();
    // Preserve small, already serviceable differences between ordinary hands.
    const phase=Math.min(1,Math.max(0,(drift-.025)/.030));
    targetPoint.multiplyScalar(phase*phase*(3-2*phase));
    shift=targetPoint.length();
    matrix.elements[12]+=targetPoint.x;
    matrix.elements[13]+=targetPoint.y;
    matrix.elements[14]+=targetPoint.z;
  }, inspect:()=>({mesh:mesh.name,vertex:grip.vertex,anchor:anchor.target.name,shift})};
}

function wristFrame(pair, stage) {
  const sourceFrame=stage.matrixWorld.clone(), targetFrame=sourceFrame.clone();
  const correction=sourceFrame.clone();
  const point=stage.position.clone(), rotation=stage.quaternion.clone();
  const unit=stage.scale.clone().set(1,1,1);
  const sourceBasis=pair.adjustment.clone().invert();

  return (matrix, inverseDonor) => {
    sourceFrame.copy(inverseDonor).multiply(pair.source.node.matrixWorld).decompose(point,rotation,unit);
    sourceFrame.compose(point,rotation,unit.set(1,1,1)).invert();
    targetFrame.copy(stage.matrixWorld).invert().multiply(pair.target.node.matrixWorld).decompose(point,rotation,unit);
    // The body retarget composes the donor rotation with a rest-frame
    // adjustment. Undo that adjustment here to carry the donor's hand frame.
    targetFrame.compose(point,rotation.multiply(sourceBasis),unit.set(1,1,1));
    matrix.premultiply(correction.copy(targetFrame).multiply(sourceFrame));
  };
}

function yohekiGear(mesh, stage, clip, pairs) {
  if (clip?.name!=='Droid_Yoheki_Shield_Normal_Idle' || !mesh.isSkinnedMesh ||
      mesh.material?.name!=='Droid_Yoheki_Shield' || mesh.geometry.index?.count!==1742*3) return null;
  const bones=mesh.skeleton.bones;
  const shield=bones.find(b=>key(b.name)==='bip001prop1');
  const gun=bones.find(b=>key(b.name)==='bip001prop2');
  const handle=bones.find(b=>key(b.name)==='bonewhandle');
  if (!shield || !gun || handle?.parent!==gun) return null;

  const parts=[
    {name:'shield', wrist:'rhand', joints:[shield]},
    {name:'gun', wrist:'lhand', joints:[gun,handle]},
  ].map(part=>({
    ...part,
    indices:partitionByWeights(mesh,bones.map(b=>part.joints.includes(b)))?.prop,
    pair:pairs.find(p=>p.source.canonical===part.wrist && p.target.canonical===part.wrist),
  }));
  // Only install both bindings if every source triangle is accounted for.
  if (!parts.every(p=>p.indices?.length && p.pair) ||
      parts[0].indices.length+parts[1].indices.length!==mesh.geometry.index.count) return null;

  return parts.map(({name,indices,pair,joints})=>({
    name, indices, apply:wristFrame(pair,stage),
    inspect:()=>({name,joints:joints.map(b=>b.name),source:pair.source.name,target:pair.target.name,triangles:indices.length/3}),
  }));
}

// All head consumers must use the same resolved anatomical pair. A model
// root, even on a working leg rig, tells us nothing about halo placement.
function haloAnchor(pair, copies, items, stage, restMeshes) {
  const skip=note=>({kind:'unavailable',note});
  if(!copies.length)return skip('动作来源没有独立光环。');
  if(!pair)return skip('没有匹配到可靠的头部，保留原造型。');
  const {target:t,source:s}=pair;
  if(!t.node.isBone || !s.node.isBone)
    return skip('头部控制点缺少直接的蒙皮参照，保留原造型。');
  // Keep the established relative transform for like-for-like heads.
  const angle=s.q.angleTo(t.q);
  if(angle<Math.PI/6 && s.exact===t.exact)
    return {kind:'relative',note:'',node:t.name};
  const fail=()=>skip('头部朝向不同，暂时无法确认光环位置。');
  const inv=stage.matrixWorld.clone().invert(),pt=t.p.clone();
  const box=()=>({lo:pt.clone().setScalar(Infinity),hi:pt.clone().setScalar(-Infinity),count:0});
  const head=box(),ring=box();
  function include(b,v){b.lo.min(v);b.hi.max(v);b.count++;}
  // Measure directly weighted vertices once in the target's rest pose.
  // Split geometries can share an attribute buffer, so respect the index.
  for(const {m,halo,prop,visible} of items){
    if(halo||prop||!visible||!m.isSkinnedMesh)continue;
    const bone=m.skeleton.bones.indexOf(t.node);
    if(bone<0)continue;
    const {index,attributes:{skinWeight:w,skinIndex:j,position}}=m.geometry;
    if(!w||!j)continue;
    const transform=inv.clone().multiply(m.matrixWorld),seen=new Set();
    for(let i=0;i<(index?.count??position.count);i++){
      const v=index?index.getX(i):i;
      if(seen.has(v))continue;
      seen.add(v);
      let weight=0;
      for(let k=0;k<4;k++)if(j.getComponent(v,k)===bone)weight+=w.getComponent(v,k);
      if(weight>=.5)include(head,m.getVertexPosition(v,pt).applyMatrix4(transform));
    }
  }
  for(const {m} of copies){
    const matrix=restMeshes?.find(r=>r.node===m)?.haloRest;
    if(!matrix||m.isSkinnedMesh||m.morphTargetInfluences?.length)return fail();
    const {index,attributes:{position}}=m.geometry;
    for(let i=0;i<(index?.count??position.count);i++)
      include(ring,pt.fromBufferAttribute(position,index?index.getX(i):i).applyMatrix4(matrix));
  }
  if(head.count<8||!ring.count)return fail();
  const size=head.hi.clone().sub(head.lo),width=ring.hi.x-ring.lo.x;
  if(!(size.y>1e-6&&width>0&&width<size.x*4&&width>size.x*.18))return fail();
  const delta=head.lo.clone().add(head.hi).sub(ring.lo).sub(ring.hi).multiplyScalar(.5);
  delta.y=head.hi.y+size.y*.22-ring.lo.y;
  // Preserve authored movement relative to the donor head. Correct the
  // neutral frames once, never project the halo onto a world-space plane.
  const base=t.stageRest.clone().invert().multiply(inv.clone().makeTranslation(delta.x,delta.y,delta.z)).multiply(s.stageRest);
  if(!base.elements.every(Number.isFinite)||Math.abs(base.determinant())<1e-10)return fail();
  return {kind:'crown',base,node:t.name,note:'按头部外形估算光环位置，动作可单独播放。',vertices:head.count};
}

export function createPropController({target,donor,mode,clip,pairs=[],headPair,restMeshes,actors}) {
  const mine=mount(target),theirs=mode==='retarget'?mount(donor):null;
  const source=theirs??mine, clones=[],hidden=theirs?mine.items.filter(r=>r.prop).map(r=>r.m.name):[];
  const stage=target.target, scratch=stage.matrixWorld.clone(), haloFrame=scratch.clone(), inverseHead=scratch.clone();
  const haloCopies=[];
  const cue=theirs && findActorCue(theirs,clip);
  const guest=theirs && guestEquipment(theirs,donor,clip);
  const outfit=theirs && findAlternateOutfit(mine,target.animations || []);
  let alternateOutfit=false;
  const shellGeometry=[], gearGeometry=[];
  const wrist=wristTransfer(actors,clip,theirs?.items,pairs,mine.items,stage);
  let actorHidden=false,held65=false;
  if(theirs)for(const {m,prop,halo} of theirs.items){
    const shell=cue?.shells.get(m);
    if(!prop&&!halo&&!shell)continue;
    const gear=prop && (wrist?.pieces(m) ?? yohekiGear(m,stage,clip,pairs));
    for (const branch of gear || [null]) {
      const copy=m.clone(false);
      copy.name=(halo?'borrowed-halo-':shell?'borrowed-shell-':'borrowed-')+m.name+(branch?'-'+branch.name:'');
      copy.matrixAutoUpdate=false;copy.frustumCulled=false;
      if(shell){copy.geometry=geometryFor(m.geometry,shell);shellGeometry.push(copy.geometry);}
      if(branch){copy.geometry=geometryFor(m.geometry,branch.indices);gearGeometry.push(copy.geometry);}
      copy.morphTargetInfluences=m.morphTargetInfluences;copy.morphTargetDictionary=m.morphTargetDictionary;
      if(m.isSkinnedMesh){
        copy.skeleton=m.skeleton;copy.bindMode='detached';copy.bindMatrix.copy(m.bindMatrix);
        // The two viewers have separate stage transforms. Vertices must be
        // skinned in the source's local basis before being placed on this stage.
        const update=copy.updateMatrixWorld;copy.updateMatrixWorld=function(force){update.call(this,force);this.bindMatrixInverse.copy(m.bindMatrixInverse);};
      }
      stage.add(copy);(halo?haloCopies:clones).push({m,copy,shell:Boolean(shell),branch});
    }
  }
  const anchor=haloAnchor(headPair,haloCopies,mine.items,stage,restMeshes);
  const canBorrow=anchor.kind!=='unavailable';
  // Filtering a split mesh using the donor geometry would duplicate the phone.
  const bags=!wrist?motionBags(source.items,clones):motionBags(
    clones.filter(c=>!c.shell).map(c=>({m:c.copy,prop:true})),[]);
  for(const clone of clones)
    clone.grip=heldContact(clone.m,target,donor,clip,pairs,mine.items);
  const gunGrip=clones.find(c=>c.grip && c.m.material.name==='Airi_Original_Weapon')?.grip;
  const bagGrip=clones.find(c=>c.grip && c.m.material.name==='CH0251_Prop')?.grip;
  let currentTime=0, lastActive=[], activeBindings=new Set();
  const updateMasks=(state,targetPropsOff,applyOptional,hideHalo=false,hideActor=false)=>{
    for(const r of state.items){
      let visible=r.visible;
      if(targetPropsOff&&r.prop)visible=false;
      if(hideHalo&&r.halo)visible=false;
      if(hideActor&&!r.halo&&!r.prop)visible=false;
      if(state===theirs && guest && !guest.showUnused && guest.unused.has(r.m))visible=false;
      if(applyOptional&&r.controls)visible&&=[...r.controls].some(n=>activeBindings.has(n));
      r.collapsed=Boolean(r.collapse&&Math.abs((r.m.morphTargetInfluences?.[0]??0)-1)<=1e-6);
      r.m.visible=visible&&!r.collapsed;
    }
  };
  function details(s){return s?{propMeshes:s.items.filter(r=>r.prop).map(r=>r.m.name),optionalMeshes:s.items.filter(r=>r.root).map(r=>r.m.name),
    split:s.splits,currentCollapsed:s.items.filter(r=>r.collapsed).map(r=>r.m.name)}:null;}
  let useDonorHalo=false;
  // Masks live on this one clip instance. Retain the authored collapse, cue and
  // optional-mesh logic and never make a mesh visible just to undo a mask.
  const groups = new Map();
  for (const r of source.items) {
    if (!r.prop || r.halo || cue?.shells.has(r.m)) continue;
    if (!theirs && (!r.visible || (!r.originalMesh &&
        materials(r.m).some(m => faceMaterial.test(m?.name ?? '') ||
          /(?:^|[_. -])(?:body|cloth|skirt|dress|coat|tail|ear|sleeve|jacket)(?:$|[_. 0-9-])/i.test(m?.name ?? ''))))) continue;
    groups.set(r.m, {id:groups.size, name:r.m.name || '道具 '+(groups.size+1), hidden:false});
  }
  const propList=[...groups.values()];
  // Matching a wrist permits a pose, but cannot establish a grip or a release.
  const wrists=['lhand','rhand'].filter(side=>pairs.some(p=>
    p.source.canonical===side && p.target.canonical===side && !p.target.poseEndpoint &&
    mine.items.some(r=>!r.prop&&!r.halo&&r.joints?.includes(p.target.node))));
  const placement=theirs?{
    wrists,source:clones.filter(c=>!c.shell&&(!c.branch||c.branch.wrist===false)&&!c.grip).map(c=>c.m.name),
    contact:clones.filter(c=>c.branch?.inspect||c.grip).map(c=>c.m.name),
    differentRig:headPair?.target?.parentCanonical!=='neck' || anchor.kind==='crown' || wrists.length!==2
  }:null;
  function propVisibility(){
    const n=propList.filter(g=>g.hidden).length;
    return {available:propList.length>0,hidden:n>0&&n===propList.length,hiddenCount:n,
      meshes:propList.map(g=>g.name),groups:propList.map(g=>({...g}))};
  }
  return {hold65(v){
    held65=!!v
    if(held65)for(const {copy,shell} of clones)if(!shell)copy.visible=false
  },get held65(){return held65},get actorHidden(){return actorHidden;},borrowedPropMeshes:()=>[...new Set(clones.filter(c=>!c.shell).map(c=>c.m))],
  setAlternateOutfit(value){
    if(!outfit || alternateOutfit===Boolean(value))return false;
    alternateOutfit=Boolean(value);
    outfit.set(alternateOutfit);
    return true;
  },
  setWristFollow(value){wrist?.set(value);},
  setDonorHalo(value){useDonorHalo=Boolean(value);},
  setMotionPropsHidden(value,id=null){
    for(const g of propList)if(id===null||id===g.id)g.hidden=Boolean(value);
  },
  setMotionBagsHidden:bags.setHidden,
  showUnusedEquipment(value){if(guest)guest.showUnused=Boolean(value);},
  refreshDonorVisibility(){if(theirs)updateMasks(theirs,false,true);},apply(time,clips){
    currentTime=time;const active=clips??(clip?[clip]:[]);
    if(lastActive.length!==active.length||active.some((c,i)=>c!==lastActive[i])){
      lastActive=active.slice();activeBindings=new Set(active.flatMap(c=>[...source.data.driven(c)]));}
    const borrowHalo=useDonorHalo && canBorrow &&
      [stage,headPair.target.node,headPair.source.node].every(n=>Math.abs(n.matrixWorld.determinant())>1e-12);
    if(theirs)updateMasks(theirs,false,true);
    actorHidden=Boolean(cue?.shouldHide());
    updateMasks(mine,Boolean(theirs),!theirs,borrowHalo,actorHidden);
    if(!theirs){
      for(const [mesh,group] of groups)if(group.hidden)mesh.visible=false;
      bags.applyVisibility();return;
    }
    donor.target.updateWorldMatrix(true,false);scratch.copy(donor.target.matrixWorld).invert();
    wrist?.sample(scratch);
    for(const {m,copy,shell,grip,branch} of clones){copy.visible=(shell||(!held65&&!groups.get(m)?.hidden))&&ancestryVisible(m)&&(!shell||cue.body.every(r=>r.collapsed));copy.matrix.copy(scratch).multiply(m.matrixWorld);
      if (copy.visible && grip) grip.apply(copy.matrix,scratch);
      if (copy.visible && branch) branch.apply(copy.matrix,scratch);
      copy.matrixWorldNeedsUpdate=true;copy.updateMatrixWorld(true);}
    bags.applyVisibility();
    if(borrowHalo){
      // Retain the source halo's animated offset and orientation relative to its own head.
      haloFrame.copy(stage.matrixWorld).invert().multiply(headPair.target.node.matrixWorld);
      if(anchor.base)haloFrame.multiply(anchor.base);
      haloFrame.multiply(inverseHead.copy(headPair.source.node.matrixWorld).invert());
    }
    for(const {m,copy} of haloCopies){
      copy.visible=borrowHalo && ancestryVisible(m);
      if(copy.visible){copy.matrix.copy(haloFrame).multiply(m.matrixWorld);copy.matrixWorldNeedsUpdate=true;copy.updateMatrixWorld(true);}
    }
  },
  get calibratedHalo(){return useDonorHalo && anchor.kind==='crown';},
  framingMeshes(){
    return mine.items.filter(r=>!r.prop&&!r.collapsed&&(actorHidden?r.visible:ancestryVisible(r.m))).map(r=>r.m);
  },
  stagePropMeshes(){
    return [...mine.items.filter(r=>r.prop).map(r=>r.m),...clones.map(c=>c.copy),...haloCopies.map(c=>c.copy)]
      .filter(ancestryVisible);
  },
  inspect(){const t=details(mine),s=details(theirs);return {mode,time:currentTime,target:t,donor:s,hidden,cloned:clones.map(c=>c.m.name),
    placement,outfit:outfit ? {alternate:alternateOutfit,reference:outfit.reference} : null,
    heldWeapon:gunGrip?.inspect()??null,heldBag:bagGrip?.inspect()??null,
    wristFollow:wrist?.inspect()??null,
    heldEquipment:clones.flatMap(c=>c.branch?.inspect?[c.branch.inspect()]:[]),
    guestEquipment:guest ? {performer:guest.performer,unused:[...guest.unused].map(m=>m.name),splits:guest.splits,shown:guest.showUnused} : null,
    actorCue:{active:Boolean(cue),hidden:actorHidden,shellTriangles:shellGeometry.reduce((n,g)=>n+g.index.count/3,0)},
    bags:bags.inspect(),propVisibility:propVisibility(),halo:{canBorrow,borrowed:useDonorHalo&&canBorrow,
      anchor:anchor.kind,node:anchor.node,vertices:anchor.vertices,note:theirs?anchor.note:'',donorMeshes:haloCopies.map(c=>c.m.name)},
    visibleClones:clones.filter(c=>c.copy.visible).map(c=>c.copy.name),currentCollapsed:{target:t.currentCollapsed,donor:s?.currentCollapsed??[]}};},
    dispose(){if(alternateOutfit)outfit.set(false);bags.dispose();for(const c of [...clones,...haloCopies])c.copy.removeFromParent();for(const g of [...shellGeometry,...gearGeometry])g.dispose();mine.dispose();theirs?.dispose();}
  };
}

// Restrict the display switch to pieces already owned by the motion's props.
// Worn body geometry goes through the existing clothing and strap rules first.
function motionBags(items, clones) {
  const copies = new Map(clones.map(({m, copy}) => [m, copy]));
  const parts = [];
  const bagName = /(?:^|[_. -])(?:bag|backpack|suitcase)(?=$|[_. 0-9-])/i;
  for (const item of items) {
    const mesh = item.m;
    if (!item.prop || !mesh.isSkinnedMesh || Array.isArray(mesh.material) || mesh.geometry.groups.length) continue;
    const joints = item.joints ?? weighted(mesh);
    // Some standalone bags use anonymous costume joints. Require both the
    // mesh and its sole material to identify the entire prop before hiding it.
    if (bagName.test(mesh.name) && bagName.test(mesh.material?.name ?? '')) {
      const [start,end] = range(mesh.geometry);
      parts.push({mesh: copies.get(mesh) ?? mesh, full: mesh.geometry, kept: [],
        bagTriangles: (end-start)/3, filtered:null});
      continue;
    }
    // This gift prop has two independent controls for its bag and handbell.
    const bellWithBag = /^CH0194_ChristmasProp(?:[_. -]|$)/i.test(mesh.name)
      && joints.some(bone => key(bone.name) === 'bonegiftbag');
    const isBagJoint = bone => {
      for (let node = bone; node && !body(node); node = node.parent) {
        if (bagName.test(node.name)) return true;
        if (bellWithBag && key(node.name) === 'bonebell') return true;
      }
      return false;
    };
    if (!joints.some(isBagJoint)) continue;
    const split = partitionByWeights(mesh, mesh.skeleton.bones.map(isBagJoint));
    if (!split) continue;
    parts.push({mesh: copies.get(mesh) ?? mesh, full: mesh.geometry, kept: split.body,
      bagTriangles: split.prop.length / 3, filtered: null});
  }
  let hidden = false;
  function setGeometry(mesh, geometry) {
    mesh.geometry = geometry;
    for (const child of mesh.children) if (child.name === 'viewer-outline') child.geometry = geometry;
  }
  function setHidden(value) {
    if (hidden === value) return;
    hidden = value;
    for (const part of parts) {
      if (!part.kept.length) continue;
      if (hidden) part.filtered ??= geometryFor(part.full, part.kept);
      setGeometry(part.mesh, hidden ? part.filtered : part.full);
    }
  }
  return {
    setHidden,
    applyVisibility() {
      if (hidden) for (const part of parts) if (!part.kept.length) part.mesh.visible = false;
    },
    inspect() {
      return {available: parts.length > 0, hidden, parts: parts.map(part => ({
        mesh: part.mesh.name, bagTriangles: part.bagTriangles, retainedTriangles: part.kept.length / 3,
      }))};
    },
    dispose() {
      setHidden(false);
      for (const part of parts) part.filtered?.dispose();
    },
  };
}

// Furniture timelines own their cup, saucer and table. Keep the library actor's
// split body geometry and halo visible; leave its unrelated hand props at home.
export function createSeatPropMask(scene) {
  const mounted=mount(scene);
  const hidden=mounted.items.filter(item=>item.prop);
  return {
    apply(){for(const item of mounted.items) {
      const collapsed=item.collapse && Math.abs((item.m.morphTargetInfluences?.[0] ?? 0)-1)<=1e-6;
      item.m.visible=item.visible && !item.prop && !collapsed;
    }},
    inspect(){return {hidden:hidden.map(item=>item.m.name),split:mounted.splits};},
    dispose(){mounted.dispose();}
  };
}
