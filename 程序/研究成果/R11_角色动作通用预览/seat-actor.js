import {createAttachments} from "./attachments.js";
import {createSeatCloth} from "./seat-cloth.js";
import {createSeatPropMask} from "./props.js";
import {createPoseSkirt} from "./seat-pose-skirt.js";
import {createCarriedSeatContact,needsSeatedLegBasis} from "./seat-contact.js";

function rest(record) {
  return {node:record.node,p:record.p || record.position,q:record.q || record.rotation,s:record.s || record.scale};
}

function snapshot(actor,group) {
  actor.root.updateWorldMatrix(true,true);
  const records=[];
  actor.root.traverse(node=>{
    if (node.isMesh) return;
    records.push({node,name:node.name,localP:node.position.clone(),localQ:node.quaternion.clone(),
      localS:node.scale.clone(),worldMatrix:node.matrixWorld.clone()});
  });
  return {records,scene:{model:actor.root,target:group,animations:Array.from(actor.clips?.values() || [])}};
}

export function mirroredQuaternion(out,q,mirror) {
  return mirror ? out.set(q.x,-q.y,-q.z,q.w) : out.copy(q);
}

// R08/R09 baked bodies and the archived GLBs can encode the same rig in opposite X bases.
// Bip001's quarter turn distinguishes them even on perfectly symmetrical characters.
export function hasMirroredBasis(donor,target) {
  const d=rest(donor.rig.get("bip001")).q, t=rest(target.rig.get("bip001")).q;
  return Math.abs(t.dot(mirroredQuaternion(d.clone(),d,true))) > Math.abs(t.dot(d))+.01;
}

// Keep the borrowed wrist path in the furniture's coordinate system. Solve in
// the target clavicle frame so a mirrored seat and a rotated tea chair agree.
function wristConstraint(donor,target,side) {
  const prefix="bip001"+side;
  const upper=target.rig.get(prefix+"upperarm")?.node, lower=target.rig.get(prefix+"forearm")?.node;
  const wrist=target.rig.get(prefix+"hand")?.node, goal=donor.rig.get(prefix+"hand")?.node;
  return goal ? createLimbConstraint(upper,lower,wrist,out=>goal.getWorldPosition(out)) : null;
}

// Solve a two-link limb in its parent's frame. The caller supplies the end
// goal in this actor's world, including any conversion between viewer stages.
export function createLimbConstraint(upper,lower,end,getWorldGoal,getWorldPole=null) {
  if(!upper || !lower || !end || lower.parent!==upper || end.parent!==lower) return null;
  const frame=upper.parent, v=()=>upper.position.clone();
  const origin=v(),joint=v(),tip=v(),desired=v(),axis=v(),bend=v(),toJoint=v(),toTip=v(),tmp=v(),other=v();
  const delta=upper.quaternion.clone(),orient=delta.clone();
  let error=null;
  function turn(node,child,point){
    frame.localToWorld(tmp.copy(point));
    node.worldToLocal(tmp);
    if(tmp.lengthSq()<1e-14) return;
    delta.setFromUnitVectors(other.copy(child.position).normalize(),tmp.normalize());
    node.quaternion.multiply(delta).normalize();
    node.updateWorldMatrix(true,true);
  }
  return {solve(weight=1){
    frame.worldToLocal(upper.getWorldPosition(origin));
    frame.worldToLocal(lower.getWorldPosition(joint));
    frame.worldToLocal(end.getWorldPosition(tip));
    frame.worldToLocal(getWorldGoal(desired));
    if(weight<1) desired.lerp(tip,1-weight);
    const a=origin.distanceTo(joint), b=joint.distanceTo(tip), distance=axis.subVectors(desired,origin).length();
    error=tip.distanceTo(desired);
    if(Math.min(a,b,distance)<1e-6 || error<1e-6)return;
    axis.divideScalar(distance);
    bend.subVectors(joint,origin).addScaledVector(axis,-bend.dot(axis));
    if(getWorldPole){
      frame.worldToLocal(getWorldPole(tmp)).sub(origin);
      tmp.addScaledVector(axis,-tmp.dot(axis));
      if(tmp.lengthSq()>1e-12)bend.copy(tmp);
    }
    if(bend.lengthSq()<1e-12) {
      bend.subVectors(tip,origin).addScaledVector(axis,-bend.dot(axis));
      if(bend.lengthSq()<1e-12) return;
    }
    bend.normalize();
    const reach=Math.min(a+b-1e-8,Math.max(Math.abs(a-b)+1e-8,distance));
    const along=(a*a-b*b+reach*reach)/(2*reach);
    toJoint.copy(origin).addScaledVector(axis,along).addScaledVector(bend,Math.sqrt(Math.max(0,a*a-along*along)));
    toTip.copy(origin).addScaledVector(axis,reach);
    orient.copy(upper.quaternion).multiply(lower.quaternion).multiply(end.quaternion);
    turn(upper,lower,toJoint);
    turn(lower,end,toTip);
    end.quaternion.copy(delta.copy(upper.quaternion).multiply(lower.quaternion).invert()).multiply(orient).normalize();
    end.updateWorldMatrix(true,true);
    error=frame.worldToLocal(end.getWorldPosition(tip)).distanceTo(desired);
  },error:()=>error};
}

// A skeleton can include unused equipment joints. Only count branches that
// contribute to triangles actually drawn by one of the meshes.
function drawnSkinBranches(root) {
  const branches=new Set();
  root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh || !mesh.visible) return;
    const g=mesh.geometry, ids=g.attributes.skinIndex, weights=g.attributes.skinWeight;
    if(!ids || !weights) return;
    const start=g.drawRange.start, end=Math.min(g.index?.count??ids.count,start+g.drawRange.count);
    const used=new Set();
    for(let i=start;i<end;i++){
      const vertex=g.index ? g.index.getX(i) : i;
      for(let k=0;k<weights.itemSize;k++)
        if(weights.getComponent(vertex,k)>1e-5) used.add(ids.getComponent(vertex,k));
    }
    for(const id of used)
      for(let n=mesh.skeleton.bones[id];n&&!branches.has(n);n=n.parent) branches.add(n);
  });
  return branches;
}

// Preserve an authored front panel when successive mapped joints actually have
// rotation keys in this clip. A shared bone name alone does not drive a skirt.
export function hasAuthoredFrontSkirt(pairs,clip) {
  const keys=new Set(clip.tracks.filter(t=>t.name.endsWith(".quaternion")).map(t=>t.name.slice(0,-11)));
  const front=new Map();
  for(const {source,target} of pairs) {
    const n=target.node, src=source.node;
    const name=n.name.replace(/[^a-z0-9]/ig,"").toLowerCase();
    if(!/^(?:bone)?skirtf\d+$/.test(name) || !keys.has(src.name) ||
       name!==src.name.replace(/[^a-z0-9]/ig,"").toLowerCase())continue;
    front.set(n,src);
  }
  for(const [n,src] of front) if(front.get(n.parent)===src.parent) return true;
  return false;
}

export function carriedSeatSkirt(session) {
  const solver=createPoseSkirt(session);
  if(!solver) return null;
  const panels=[];
  const pelvis=session.pairs.find(p=>p.target.canonical==="pelvis").target.node;
  for(const root of pelvis.children) {
    if(!/skirt/i.test(root.name)) continue;
    root.traverse(n=>{if(n.isBone) panels.push({node:n,base:n.quaternion.clone()});});
  }
  let applied=false;
  return {
    restore(){if(applied) for(const {node,base} of panels) node.quaternion.copy(base);applied=false;},
    apply(weight){
      for(const {node,base} of panels) base.copy(node.quaternion);
      solver.apply();applied=true;
      if(weight<1) for(const {node,base} of panels) node.quaternion.slerp(base,1-weight);
    }
  };
}

// A seat carried by the driver can have a seated reference pose while the
// receiver stands at rest. Both skeletons share this furniture's coordinate frame.
function carriedSeatLegs(donor,target,mirror) {
  if(mirror) return null;
  const rigPair=key=>[donor.rig.get(key)?.node,target.rig.get(key)?.node];
  const [sourceHip,hip]=rigPair("bip001pelvis");
  if(!hip || !sourceHip || Math.abs(hip.quaternion.dot(sourceHip.quaternion))<.99) return null;
  const pos=hip.position.clone(), rot=hip.quaternion.clone(), parentRot=rot.clone();
  const direction=(a,b)=>b.getWorldPosition(pos.clone()).sub(a.getWorldPosition(pos.clone())).normalize();
  const legs=[];
  for(const side of ["l","r"]) {
    const chain=["thigh","calf","foot"].map(part=>rigPair("bip001"+side+part));
    const [[srcThigh,thigh],[srcCalf,calf],[srcFoot,foot]]=chain;
    if(chain.some(pair=>pair.some(bone=>!bone)) || srcCalf.parent!==srcThigh || calf.parent!==thigh ||
       srcFoot.parent!==srcCalf || foot.parent!==calf) return null;
    for(const [a,b] of chain.slice(1)) if(a.position.clone().normalize().dot(b.position.clone().normalize())<.99) return null;
    const from=direction(srcThigh,srcCalf), to=direction(thigh,calf);
    if(!needsSeatedLegBasis(from,to)) return null;
    legs.push({chain,ankle:createLimbConstraint(thigh,calf,foot,out=>srcFoot.getWorldPosition(out))});
  }
  return weight=>{
    hip.position.lerp(hip.parent.worldToLocal(sourceHip.getWorldPosition(pos)),weight);
    hip.updateWorldMatrix(false,true);
    for(const {chain,ankle} of legs) {
      for(const [from,to] of chain) {
        to.quaternion.slerp(to.parent.getWorldQuaternion(parentRot).invert().multiply(from.getWorldQuaternion(rot)),weight);
        to.updateWorldMatrix(false,false);
      }
      ankle.solve(weight);
    }
    return true;
  };
}

// Some mitten rigs animate several outer fingers with the last authored finger.
// Only extend a complete two-joint curl into missing outer digits. Keep the
// receiver's own bone lengths and local rest rotations at both joints.
function outerFingerCurls(donor,target,mirror) {
  const curls=[];
  function chain(actor,prefix,digit) {
    const key=prefix+"finger"+digit,base=actor.rig.get(key),tip=actor.rig.get(key+"1");
    return base?.parent===prefix+"hand" && tip?.parent===key ? [rest(base),rest(tip)] : null;
  }
  // These rigs end at the distal joint. Continue its rest axis by one segment
  // to estimate a fingertip. Each skeleton supplies its own segment length.
  function tipMarker(tip) {
    return tip.p.clone().applyQuaternion(tip.q.clone().invert());
  }
  function palmPoint(chain,marker,baseRotation,tipRotation) {
    const [base,tip]=chain;
    return marker.clone().multiply(tip.s).applyQuaternion(tipRotation).add(tip.p)
      .multiply(base.s).applyQuaternion(baseRotation).add(base.p);
  }
  for(const side of ["l","r"]) {
    const prefix="bip001"+side;
    let last=4;
    while(last>=2 && !donor.rig.has(prefix+"finger"+last)) last--;
    if(last<2 || last===4) continue;
    const source=chain(donor,prefix,last);
    if(!source) continue;
    for(let digit=last+1;digit<=4;digit++) {
      const targetChain=chain(target,prefix,digit);
      if(!targetChain) continue;
      const bases=source.map((a,i)=>targetChain[i].q.clone().multiply(mirroredQuaternion(a.q.clone(),a.q,mirror).invert()));
      const marker=tipMarker(targetChain[1]), goalMarker=tipMarker(source[1]);
      const start=palmPoint(targetChain,marker,targetChain[0].q,targetChain[1].q);
      const rotated=bases.map(q=>q.clone()), scratch=rotated[0].clone();
      const hand=targetChain[0].node.parent, goal=start.clone(), end=start.clone();
      curls.push(()=>{
        source[1].node.localToWorld(goal.copy(goalMarker));
        hand.worldToLocal(goal);
        for(let i=0;i<2;i++) rotated[i].copy(bases[i]).multiply(mirroredQuaternion(scratch,source[i].node.quaternion,mirror)).normalize();
        const [base,tip]=targetChain;
        end.copy(marker).multiply(tip.s).applyQuaternion(rotated[1]).add(tip.p)
          .multiply(base.s).applyQuaternion(rotated[0]).add(base.p);
        const travel=end.distanceToSquared(start);
        // A curl that takes the fingertip away from the authored outer finger is
        // suppressed. The continuous weight also works when seeking backwards.
        const gain=start.distanceToSquared(goal)-end.distanceToSquared(goal);
        const weight=travel>1e-12 ? Math.max(0,Math.min(1,gain/travel)) : 0;
        base.node.quaternion.copy(base.q).slerp(rotated[0],weight);
        tip.node.quaternion.copy(tip.q).slerp(rotated[1],weight);
      });
    }
  }
  return curls;
}

// A field interaction can animate a parent missing from the receiver's rig.
// Read the donor pelvis after all parent transforms and keep the target's bind axes.
function bindFieldPelvis(donor,target) {
  const source=donor.rig.get("bip001pelvis").node, pelvis=target.rig.get("bip001pelvis").node;
  source.updateWorldMatrix(true,false);
  pelvis.updateWorldMatrix(true,false);
  const axes=source.matrixWorld.clone().invert().multiply(pelvis.matrixWorld).setPosition(0,0,0);
  const local=axes.clone(),scale=pelvis.scale.clone();
  return ()=>{
    source.updateWorldMatrix(true,false);
    pelvis.parent.updateWorldMatrix(true,false);
    local.copy(pelvis.parent.matrixWorld).invert().multiply(source.matrixWorld).multiply(axes);
    local.decompose(pelvis.position,pelvis.quaternion,scale);
    pelvis.updateWorldMatrix(false,true);
  };
}

export function createSeatBinding({donor,target,clip,group,support,clips,originalActor,fieldPelvis=false}) {
  if(!target.rig.has("bip001") || !donor.rig.has("bip001")) throw Error("家具席位找不到 Bip001 参考轴");
  const mirror=hasMirroredBasis(donor,target), sign=mirror ? -1 : 1;
  target.root.scale.x*=sign;
  const pairs=[];
  for(const [key,toRec] of target.rig) {
    const fromRec=donor.rig.get(key);
    if (!fromRec || (key!=="boneroot" && fromRec.parent!==toRec.parent)) continue;
    const from=rest(fromRec),to=rest(toRec);
    const basis=to.q.clone().multiply(mirroredQuaternion(from.q.clone(),from.q,mirror).invert());
    pairs.push({key,source:from,target:to,basis});
  }
  if(!pairs.some(p=>p.key==="bip001pelvis") || !pairs.some(p=>p.key==="bip001lhand"))
    throw Error("当前角色与席位缺少可绑定的骨盆或手");
  const source=snapshot(donor,group), destination=snapshot(target,group);
  const followPelvis=fieldPelvis ? bindFieldPelvis(donor,target) : null;
  const perClip=new Map();
  for(const part of clips?.values() || [clip]) perClip.set(part,createAttachments({
    source:{snapshot:source,scene:source.scene},destination:{snapshot:destination,scene:destination.scene},info:{clip:part},pairs}));
  let current=clip, attachments=perClip.get(clip);
  const props=createSeatPropMask(destination.scene);
  const cloth=createSeatCloth(target,group.parent,support,attachments.inspect().parts);
  const wrists=["l","r"].map(side=>wristConstraint(donor,target,side));
  let contact=null,alignLegs=null,skirt=null;
  if(donor.propsOnly && !mirror && target.id!==originalActor){
    const legs=["l","r"].map(s=>["thigh","calf"].map(k=>donor.rig.get("bip001"+s+k)?.node));
    if(legs.flat().every(Boolean)){
      const meshes=[];donor.root.traverse(n=>{if(n.isSkinnedMesh) meshes.push(n);});
      const [a,b]=legs[0].map(n=>group.worldToLocal(n.getWorldPosition(n.position.clone())));
      const restScale=n=>donor.rig.get(n.name.toLowerCase().replace(/[^a-z0-9]/g,""))?.scale;
      contact=createCarriedSeatContact({meshes,frame:group,legs,thighLength:a.distanceTo(b),restScale});
    }
    if(contact){
      alignLegs=carriedSeatLegs(donor,target,mirror);
      const bodyPairs=["pelvis","lthigh","lcalf","rthigh","rcalf"].flatMap(canonical=>{
        const node=target.rig.get("bip001"+canonical)?.node;
        return node?[{target:{canonical,node,p:group.worldToLocal(node.getWorldPosition(node.position.clone()))}}]:[];
      });
      const scene=destination.scene;
      skirt=carriedSeatSkirt({pairs:bodyPairs,destination:{scene,snapshot:{scene,weighted:drawnSkinBranches(target.root)}}});
    }
  }
  let contactWeight=0,contactReason="no-carried-seat";
  const authoredSkirts=new Set(skirt ? [...perClip.keys()].filter(part=>hasAuthoredFrontSkirt(pairs,part)) : []);
  let seatedLegs=false;
  const curls=outerFingerCurls(donor,target,mirror);
  const q=target.root.quaternion.clone();
  return {pairs,
    apply(idleTime,clothEnabled,activeClip=clip){
      current=activeClip;attachments=perClip.get(current);
      skirt?.restore();
      for(const {source:a,target:b,basis} of pairs) {
        const n=b.node, pos=a.node.position;
        n.quaternion.copy(basis).multiply(mirroredQuaternion(q,a.node.quaternion,mirror)).normalize();
        n.position.set(b.p.x+sign*(pos.x-a.p.x),b.p.y+pos.y-a.p.y,b.p.z+pos.z-a.p.z);
        for (const axis of ["x","y","z"]) n.scale[axis]=Math.abs(a.s[axis])>1e-8 ? b.s[axis]*a.node.scale[axis]/a.s[axis] : b.s[axis];
      }
      followPelvis?.();
      target.root.updateWorldMatrix(true,true);
      const sample=contact?.sample();
      contactWeight=sample?.weight ?? 0;
      contactReason=sample?.reason ?? (target.id===originalActor ? "native" : "no-carried-seat");
      seatedLegs=contactWeight>0 && Boolean(alignLegs?.(contactWeight));
      for(const wrist of wrists) wrist?.solve();
      for(const applyCurl of curls) applyCurl();
      attachments.apply(idleTime);
      props.apply();
      target.root.updateWorldMatrix(true,true);
      if(contactWeight>0 && clothEnabled && !authoredSkirts.has(current)) skirt?.apply(contactWeight);
      cloth.apply(clothEnabled);
    },
    inspect(){return {clip:current.name,mappedBones:pairs.length,mirrorX:mirror,seatedLegs,seatContact:contactWeight,seatContactReason:contactReason,
      hasCarriedSeatSkirt:!!skirt && authoredSkirts.size<perClip.size,authoredSeatSkirt:authoredSkirts.has(current),
      cloth:cloth.inspect(),wristError:wrists.map(w=>w?.error() ?? null),attachments:attachments.inspect(),props:props.inspect()};},
    dispose(){cloth.dispose();props.dispose();for(const part of perClip.values())part.dispose();}
  };
}
