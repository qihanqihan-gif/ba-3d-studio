// Ports of eg/eU/eR/eK. All coordinates and constructors come from the live model-viewer scene.
const key = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g,'');
const core = node => /^(?:bip001(?:pelvis|spine\d*|head|neck|[lr](?:hand|foot|thigh|calf|upperarm|forearm|clavicle|finger\d*))|hips|head|spine\d*)$/.test(key(node?.name));
const strap = node => /(?:^|[_. -])strap(?=$|[_. 0-9-])/i.test(node?.name);
const fabric = node => node?.name.match(/(?:^|[_. -])(coat|cape|cloak|cloth|skirt|dress|robe)(?=$|[_. 0-9-])/i)?.[1].toLowerCase();
const rigs = new WeakMap(), strapPairs = new WeakMap();

// Both prop ownership and supplemental animation use the same anatomical boundary.
export function isWaistSkirtBone(bone) {
  if (!bone?.isBone) return false;
  let skirt = false;
  for (let n = bone; n; n = n.parent) {
    if (/(?:^|[_. -])(?:prop|weapon|mask)(?=$|[_. 0-9-])/i.test(n.name)) return false;
    if (core(n)) return skirt && /^(?:bip001pelvis|(?:bip001)?spine\d*|hips)$/.test(key(n.name));
    // Exporters use both bone_skirt_ribbon_l_04 and compact names like bone_skirtF03.
    if (/(?:^|[_. -])skirt(?:[fblr]{1,3})?(?=$|[_. 0-9-])/i.test(n.name)) skirt = true;
  }
  return false;
}

function nearestBody(node) {
  for(let n=node;n;n=n.parent) if(n.isBone && core(n)) return n;
  return null;
}
function contains(root,node) {
  for(let n=node;n;n=n.parent) if(n===root) return true;
  return false;
}
function rigOf(snapshot) {
  if(rigs.has(snapshot)) return rigs.get(snapshot);
  const root=snapshot.scene.model, nodes=[], named=new Map(), bones=new Map(), controls=new Map();
  root.traverse(n=>{nodes.push(n); if(!named.has(n.name)) named.set(n.name,n); named.set(n.uuid,n); if(n.isBone) bones.set(key(n.name),n);});
  const rest=new Map(snapshot.records.map(r=>[r.node,r]));
  for(const r of snapshot.records) controls.set(key(r.name),r.node);
  const rig={root,nodes,named,bones,controls,rest,clips:new WeakMap(),clothEvidence:null};
  rigs.set(snapshot,rig); return rig;
}
function bindings(rig,clip) {
  if(!clip) return [];
  if(rig.clips.has(clip)) return rig.clips.get(clip);
  const tracks=[];
  for(const track of clip.tracks) {
    const match=/^(.+)\.(position|quaternion|scale)$/.exec(track.name);
    if(!match) continue;
    const node=rig.named.get(match[1]) || rig.named.get(/\.?(?:bones)\[([^\]]+)\]$/.exec(match[1])?.[1]);
    if(node) tracks.push({node,prop:match[2],track});
  }
  rig.clips.set(clip,tracks);return tracks;
}
function kindOf(node,kind) {
  let seen=false;
  for(let n=node;n;n=n.parent){
    const raw=n.name, name=key(raw);
    if(kind==='wing' ? /prop|weapon|vehicle|drone|airplane|helicopter|keyring|keychain|accessory|bag|hair|halo/i.test(raw)
       : /(?:^|[_. -])(?:prop|weapon|keyring|keychain|accessory|bag|hair)(?=$|[_. 0-9-])/i.test(raw)||/^(?:bone|bip001)?(?:proproot|weapon|keyring|keychain)/.test(name)) return null;
    if(core(n)){
      if(!seen)return null;
      if(kind==='wing' && /^(?:bip001)?head$/.test(name))return 'head';
      return /^(?:bip001(?:pelvis|spine\d*)|hips|spine\d*)$/.test(name)?'body':null;
    }
    seen ||= kind==='wing' ? /(?:^|[_. -])wing(?=$|[_. 0-9-])/i.test(raw)||/^(?:bone|head|body|bip001)*wing[a-z0-9]*$/.test(name)
      : /(?:^|[_. -])tail(?=$|[_. 0-9-])/i.test(raw)||/^(?:bone|bip001)?(?:hip|hips|pelvis)?tail[a-z0-9]*$/.test(name);
  }
  return null;
}
function idleGroups(target,donor,driven,kind,tracks,pairs) {
  const collect=rig=>new Map(rig.nodes.filter(n=>kind==='tail'?n.isBone:!n.isMesh).map(n=>[n,kindOf(n,kind)]).filter(([,v])=>v));
  const mine=collect(target), theirs=collect(donor), roots=new Map(), out=[];
  // A donor can animate the base of a tail that has more joints on the actor.
  // Keep those mapped joints. Uncovered segments inherit that motion and can
  // still play their own idle locally, just as an entirely unmatched tail can.
  if(kind==='tail'){
    for(const {source,target:dest} of pairs)
      if(theirs.has(source.node) && driven.has(source.node))mine.delete(dest.node);
  }
  for(const n of mine.keys()){
    let root=n;while(mine.has(root.parent))root=root.parent;
    if(!roots.has(root))roots.set(root,[]); roots.get(root).push(n);
  }
  for(const [root,nodes] of roots){
    const keepSource=kind==='wing'
      && nodes.every(n=>target.controls.get(key(n.name))===n && theirs.get(donor.controls.get(key(n.name)))===mine.get(n))
      && nodes.some(n=>driven.has(donor.controls.get(key(n.name))));
    if(!keepSource && nodes.some(n=>tracks.has(n)))out.push({kind,root,nodes});
  }
  return out;
}
// Only explicit ear joints in a chain attached to the head.
// An earring, a bear prop, or an ear drawn on a texture supplies no such joint.
const earJoint = /^bone(?:(?:cat|mouse|bunny|rabbit)?ear[lr]|[lr]ear)\d*$/;
const headbandRoot = /^bone(?:bunny|rabbit)ear$/;
// One export spells its head-top ears "eyer". Confirm those joints skin the
// hair material exclusively before treating them as ears instead of eye controls.
const eyerJoint = /^bone_eyer_[lr]_0[01]$/i;
function hairEarBones(rig) {
  if (rig.hairEars) return rig.hairEars;
  const hair = new Set(), other = new Set();
  for (const m of rig.nodes) {
    if (!m.isSkinnedMesh || m.userData.viewerDerivedNode) continue;
    const joints = m.skeleton.bones.map(b => eyerJoint.test(b.name) ? b : null);
    if (!joints.some(Boolean)) continue;
    const g=m.geometry, ids=g.attributes.skinIndex, weights=g.attributes.skinWeight;
    if(!ids || !weights)continue;
    const size=g.index?.count ?? g.attributes.position.count;
    const groups=Array.isArray(m.material) ? g.groups : [{start:0,count:size}];
    for (const group of groups) {
      const mat=Array.isArray(m.material) ? m.material[group.materialIndex] : m.material;
      const used=/_hair\d*$/i.test(mat?.name ?? '') ? hair : other;
      for (let k=group.start; k<Math.min(group.start+group.count,size); k++) {
        const v=g.index ? g.index.getX(k) : k;
        for(let c=0;c<weights.itemSize;c++){
          const joint=joints[ids.getComponent(v,c)];
          if(joint && weights.getComponent(v,c)>1e-5)used.add(joint);
        }
      }
    }
  }
  for(const bone of other)hair.delete(bone);
  rig.hairEars=hair;
  return hair;
}
function onHeadEar(rig,node) {
  function isEar(n) {
    if (!n?.isBone) return false;
    const name=key(n.name);
    if (earJoint.test(name)) return true;
    if (headbandRoot.test(name)) {
      // Some headbands have a shared pivot above the two named ear chains.
      return n.children.some(child => child.isBone && key(child.name).startsWith(name) && earJoint.test(key(child.name)));
    }
    return eyerJoint.test(n.name) && hairEarBones(rig).has(n);
  }
  if (!isEar(node)) return false;
  let parent = node.parent;
  while (isEar(parent)) parent = parent.parent;
  return /^(?:bip001)?head$/.test(key(parent?.name));
}
function earGroups(target, donor, pairs, driven, tracks) {
  const groups = [];
  const covered = new Set(pairs.filter(({source}) => driven.has(source.node) && onHeadEar(donor,source.node))
    .map(({target}) => target.node));
  for (const node of target.bones.values()) {
    if (!tracks.has(node) || !onHeadEar(target,node) || covered.has(node)) continue;
    // A donor may animate one joint per ear while the target has three.
    // Keep the donor joint and fill only the unbound local segments.
    groups.push({kind:'ear', root:node, nodes:[node]});
  }
  return groups;
}
// Some dress exports put every skirt/dress bone directly below bone_root,
// so parent walking cannot recover the anatomical anchor.  Recover it from
// rendered skin weights instead. Adjacent dress roots can share a vertex;
// the connected panel inherits a waist anchor only when its direct body
// contacts agree. A hem vertex need not have a pelvis weight of its own.
function weightedClothAnchors(target) {
  if(target.clothEvidence)return target.clothEvidence;
  const evidence=new Map();
  const graph=new Map(), referenced=new Map();
  if(![...target.bones.values()].some(b=>fabric(b)==='dress'&&!nearestBody(b.parent))){
    return target.clothEvidence={anchors:new Map(),components:[],rootsWithWeight:[]};
  }
  for(const mesh of target.nodes){
    if(!mesh.isSkinnedMesh||mesh.name==='viewer-outline')continue;
    const g=mesh.geometry, si=g.getAttribute('skinIndex'), sw=g.getAttribute('skinWeight');
    if(!si||!sw||!mesh.skeleton?.bones?.length)continue;
    const used=new Set(),idx=g.index;
    const start=Math.max(0,g.drawRange?.start??0), count=g.drawRange?.count??(idx?.count??si.count);
    const end=Math.min(idx?.count??si.count,start+count);
    if(idx)for(let k=start;k<end;k++)used.add(idx.getX(k));
    else for(let k=start;k<end;k++)used.add(k);
    for(const v of used){
      const dresses=[], bodies=[];
      for(let j=0;j<Math.min(si.itemSize,sw.itemSize);j++){
        const w=sw.getComponent(v,j); if(w<=1e-5)continue;
        const bone=mesh.skeleton.bones[si.getComponent(v,j)]; if(!bone)continue;
        const type=fabric(bone); if(type==='dress'){
          let root=bone; while(root.parent?.isBone&&fabric(root.parent)==='dress')root=root.parent;
          dresses.push({root,w});
        }
        if(core(bone))bodies.push({bone,w});
      }
      if(!dresses.length)continue;
      for(const d of dresses){
        if(!graph.has(d.root))graph.set(d.root,new Set());
        for(const other of dresses)if(other.root!==d.root)graph.get(d.root).add(other.root);
        referenced.set(d.root,(referenced.get(d.root)||0)+1);
      }
      for(const d of dresses)for(const b of bodies){
        if(!evidence.has(d.root))evidence.set(d.root,new Map());
        const byBody=evidence.get(d.root); byBody.set(b.bone,(byBody.get(b.bone)||0)+Math.min(d.w,b.w));
      }
    }
  }
  const componentOf=new Map(), components=[];
  for(const start of graph.keys()){
    if(componentOf.has(start))continue;
    const stack=[start], members=[];componentOf.set(start,components.length);
    while(stack.length){
      const n=stack.pop();members.push(n);
      for(const q of graph.get(n)||[])if(!componentOf.has(q)){componentOf.set(q,components.length);stack.push(q);}
    }
    components.push(members);
  }
  const out=new Map();
  for(const [id,members] of components.entries()){
    // A few vertices can also follow a leg. Each directly supported root must
    // have a majority anchor, and all of those votes must identify the same waist.
    const anchors=new Set(),contacts=new Set();let ambiguous=false;
    for(const n of members){
      const votes=evidence.get(n);if(!votes)continue;
      let winner=null,highest=0,total=0;
      for(const [body,score] of votes){
        total+=score;contacts.add(body);
        if(score>highest){winner=body;highest=score;}
      }
      if(highest<=total/2){ambiguous=true;break;}
      anchors.add(winner);
    }
    if(ambiguous)continue;
    for(const root of members){const parent=nearestBody(root.parent);if(parent)anchors.add(parent);}
    if(anchors.size!==1)continue;
    const [anchor]=anchors;
    if(!/^(bip001pelvis|(?:bip001)?spine\d*|hips)$/.test(key(anchor.name)) ||
      [...contacts].some(contact=>!contains(anchor,contact)))continue;
    for(const root of members)out.set(root,{anchor,score:evidence.get(root)?.get(anchor)??0,
      component:id,referencedVertices:referenced.get(root)||0});
  }
  target.clothEvidence={anchors:out,components:components.map(c=>c.map(n=>n.name)),rootsWithWeight:[...referenced.keys()].map(n=>n.name)};
  return target.clothEvidence;
}
function clothGroups(target,tracks,donor,driven) {
  const anchors=new Map(), out=[];
  const evidence=weightedClothAnchors(target), weighted=evidence.anchors;
  const donorDrivenComponents=new Set();
  for(const [root,wa] of weighted){
    if(driven.has(donor.bones.get(key(root.name))))donorDrivenComponents.add(wa.component);
  }
  for(const n of target.bones.values()){
    const type=fabric(n), a=nearestBody(n.parent);
    const wa=weighted.get(n);
    if(type && (a||wa?.anchor)){
      const anchor=wa?.anchor||a;
      if(!anchors.has(type))anchors.set(type,new Set());anchors.get(type).add(anchor);
    }
  }
  for(const n of target.bones.values()){
    const type=fabric(n), options=anchors.get(type);
    const wa=weighted.get(n), parentAnchor=nearestBody(n.parent);
    if(parentAnchor)continue;
    const anchor=type==='dress' ? wa?.anchor : options?.size===1 ? [...options][0] : null;
    if(!anchor || (wa && donorDrivenComponents.has(wa.component)))continue;
    let nested=false;for(let p=n.parent;p;p=p.parent)if(fabric(p)){nested=true;break;}
    if(nested)continue;
    const nodes=[];n.traverse(k=>{if(k.isBone)nodes.push(k);});
    if(!nodes.some(k=>tracks.has(k)) || nodes.some(core)) continue;
    out.push({kind:'clothing',root:n,nodes,anchor,anchorEvidence:wa?.score??null,
      anchorComponent:wa?.component,referencedVertices:wa?.referencedVertices??0});
  }
  return {groups:out,evidence};
}
function strapAnchors(target,donor) {
  let cache=strapPairs.get(target);if(!cache){cache=new WeakMap();strapPairs.set(target,cache);}
  if(cache.has(donor))return cache.get(donor);
  const owner=new Map(), evidence=new Map();
  for(const bone of target.bones.values()){
    if(!strap(bone)||nearestBody(bone.parent))continue;
    let nested=false;for(let p=bone.parent;p;p=p.parent)if(strap(p)){nested=true;break;}
    if(nested)continue;
    const members=[];bone.traverse(n=>{if(n.isBone)members.push(n);});
    if(members.some(n=>core(n)||donor.bones.has(key(n.name))))continue;
    for(const n of members)owner.set(n,bone);
  }
  if(owner.size)for(const mesh of target.nodes){
    if(!mesh.isSkinnedMesh||mesh.name==='viewer-outline')continue;
    const g=mesh.geometry, si=g.getAttribute('skinIndex'), sw=g.getAttribute('skinWeight');
    if(!si||!sw)continue;
    const parent=Uint32Array.from({length:si.count},(_,i)=>i);
    function find(x){while(parent[x]!==x){parent[x]=parent[parent[x]];x=parent[x];}return x;}
    const used=new Set(),idx=g.index,start=g.drawRange.start,end=Math.min(idx?.count??si.count,start+g.drawRange.count);
    for(let k=start;k+2<end;k+=3){
      const a=idx?idx.getX(k):k;used.add(a);
      for(let j=1;j<=2;j++){const b=idx?idx.getX(k+j):k+j;parent[find(b)]=find(a);used.add(b);}
    }
    const connected=new Map();
    for(const v of used){
      const id=find(v);if(!connected.has(id))connected.set(id,{straps:new Set(),body:new Set()});
      const set=connected.get(id);
      for(let j=0;j<Math.min(si.itemSize,sw.itemSize);j++){
        if(sw.getComponent(v,j)<=1e-6)continue;
        const b=mesh.skeleton.bones[si.getComponent(v,j)];if(!b)continue;
        if(owner.has(b))set.straps.add(owner.get(b));
        if(core(b))set.body.add(b);
      }
    }
    for(const group of connected.values())for(const root of group.straps){
      if(!evidence.has(root))evidence.set(root,new Set());
      for(const b of group.body)evidence.get(root).add(b);
    }
  }
  const result=[];
  for(const [root,body] of evidence){
    const bones=[...body];let anchor=bones[0];
    while(anchor&&!bones.every(n=>contains(anchor,n)))anchor=nearestBody(anchor.parent);
    const a=target.rest.get(anchor),r=target.rest.get(root);
    if(a&&r&&Math.abs(a.worldMatrix.determinant())>1e-12)
      result.push({root,anchor,relative:a.worldMatrix.clone().invert().multiply(r.worldMatrix)});
  }
  cache.set(donor,result);return result;
}
function writeWorld(node,world,scratch) {
  scratch.copy(world);
  if(node.parent){
    if(Math.abs(node.parent.matrixWorld.determinant())<1e-12)return;
    scratch.premultiply(node.parent.matrixWorld.clone().invert());
  }
  scratch.decompose(node.position,node.quaternion,node.scale);node.updateMatrixWorld(true);
}
export function createAttachments(session) {
  const target=rigOf(session.destination.snapshot), donor=rigOf(session.source.snapshot);
  const clips=session.destination.scene.animations || [];
  const idle=['Cafe_Idle','Normal_Idle','Formation_Idle'].map(n=>clips.find(c=>c.name===n)).find(Boolean)||clips.find(c=>/idle/i.test(c.name));
  const driven=new Set(bindings(donor,session.info?.clip).map(t=>t.node));
  const tracks=bindings(target,idle), keyed=new Set(tracks.map(t=>t.node));
  const cloth=idle?.duration>0 ? clothGroups(target,keyed,donor,driven) : {groups:[],evidence:{anchors:new Map(),components:[],rootsWithWeight:[]}};
  const groups=idle?.duration>0 ? [...idleGroups(target,donor,driven,'tail',keyed,session.pairs),
    ...earGroups(target,donor,session.pairs,driven,keyed),...cloth.groups,...idleGroups(target,donor,driven,'wing',keyed)] : [];
  const straps=strapAnchors(target,donor), needed=new Set();
  for(const g of groups){
    for(const n of g.nodes)needed.add(n);
    if(g.anchor)for(const n of [g.anchor,g.root])for(let a=n;a&&contains(target.root,a);a=a.parent)needed.add(a);
  }
  const copies=new Map();
  for(const n of target.nodes)if(needed.has(n)){
    const r=target.rest.get(n);
    copies.set(n,{position:(r?.localP??n.position).clone(),quaternion:(r?.localQ??n.quaternion).clone(),
      scale:(r?.localS??n.scale).clone(),world:n.matrixWorld.clone()});
  }
  const samples=tracks.filter(t=>needed.has(t.node)).map(t=>({dest:copies.get(t.node)[t.prop],read:t.track.createInterpolant()}));
  const world=target.root.matrixWorld.clone(),local=world.clone(),inverse=world.clone();
  return {apply(time){
    for(const s of straps)writeWorld(s.root,world.copy(s.anchor.matrixWorld).multiply(s.relative),local);
    if(!groups.length)return;
    const t=(time%idle.duration+idle.duration)%idle.duration;
    for(const s of samples)s.dest.fromArray(s.read.evaluate(t));
    for(const [n,c] of copies){
      c.world.compose(c.position,c.quaternion,c.scale);
      const parent=copies.get(n.parent)?.world??n.parent?.matrixWorld;
      if(parent)c.world.premultiply(parent);
    }
    for(const g of groups){
      for(const n of g.nodes){
        const c=copies.get(n);
        n.position.copy(c.position);n.quaternion.copy(c.quaternion);n.scale.copy(c.scale);
      }
      if(g.anchor){
        const idleAnchor=copies.get(g.anchor).world;
        if(Math.abs(idleAnchor.determinant())>1e-12)
          writeWorld(g.root,world.copy(g.anchor.matrixWorld).multiply(inverse.copy(idleAnchor).invert()).multiply(copies.get(g.root).world),local);
      } else g.root.updateMatrixWorld(true);
    }
  },inspect(){return {idleClip:idle?.name??null,parts:groups.map(g=>({kind:g.kind,root:g.root.name,nodes:g.nodes.length,anchor:g.anchor?.name,anchorComponent:g.anchorComponent,referencedVertices:g.referencedVertices})),
    clothEvidence:{components:cloth.evidence.components,rootsWithWeight:cloth.evidence.rootsWithWeight,anchoredRoots:[...cloth.evidence.anchors.keys()].map(n=>n.name)},
    strapAnchors:straps.map(s=>({root:s.root.name,anchor:s.anchor.name}))};},
    dispose(){copies.clear();samples.length=0;}
  };
}
