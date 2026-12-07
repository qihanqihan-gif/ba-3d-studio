// Positions are in furniture coordinates, lengths in metres.
export function chain(hand,frame){
  if(!hand.upper||!hand.lower||!hand.wrist)return null;
  const p=n=>frame.worldToLocal(n.getWorldPosition(n.position.clone()));
  const shoulder=p(hand.upper),elbow=p(hand.lower),wrist=p(hand.wrist);
  const upper=elbow.distanceTo(shoulder),lower=elbow.distanceTo(wrist),span=shoulder.distanceTo(wrist);
  const bend=elbow.clone().sub(shoulder).angleTo(wrist.clone().sub(elbow))*180/Math.PI;
  const trunk=[];
  for(let n=hand.upper.parent;n&&n.isBone;n=n.parent){
    trunk.push({name:n.name,point:p(n).toArray(),offset:n.position.toArray(),scale:n.scale.toArray()});
  }
  return {shoulder:shoulder.toArray(),elbow:elbow.toArray(),wrist:wrist.toArray(),upper,lower,span,bend,
    clavicle:p(hand.upper.parent).toArray(),parent:hand.upper.parent.name,trunk};
}

const radians=degrees=>degrees*Math.PI/180;
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>{const t=clamp(x);return t*t*(3-2*t);};

export function lowestAtPatch(positions,planes,source){
  if(!source)return null;
  let minimum=Infinity;
  for(const {p:point} of positions)for(const h of planes(point)){
    if(h.mesh===source.mesh&&h.mat===source.mat&&Math.abs(h.y-source.y)<.014&&Math.hypot(point.x-source.x,point.z-source.z)<.10)minimum=Math.min(minimum,h.d);
  }
  return Number.isFinite(minimum)?minimum:null;
}

// Rotate an offset toward a direction, preserving the distance between joints.
function tilt(offset,direction,limit){
  const axis=offset.clone().normalize(),across=direction.clone().addScaledVector(axis,-direction.dot(axis));
  if(across.lengthSq()<1e-12)return offset.clone();
  const angle=Math.min(limit,offset.angleTo(direction));
  return offset.clone().multiplyScalar(Math.cos(angle)).addScaledVector(across.normalize(),offset.length()*Math.sin(angle));
}

export function acquire({hand,frame,borrowed,source,sourceArm,windowWeight,points,planes,
  readHand,contact,supported,change,createLimbConstraint,permit}){
  const {upper,lower,wrist}=hand,clav=upper?.parent;
  const before=chain(hand,frame);
  const result={before,reason:"",weight:0};
  const skip=reason=>({...result,reason});
  if(!before||!sourceArm||!source||!borrowed||!supported(source))return skip("no-source-support");
  if(!permit||windowWeight<=.0001)return skip("released");
  if(supported(borrowed))return skip("already-supported");
  if(!clav?.isBone||!/clavicle/i.test(clav.name)||lower.parent!==upper||wrist.parent!==lower)return skip("no-clavicle-chain");
  const sample=borrowed.witnesses;
  if(sample.length<4||borrowed.mesh!==source.mesh||borrowed.mat!==source.mat)return skip("no-target-surface");
  const vec=()=>frame.position.clone(),p=n=>frame.worldToLocal(n.getWorldPosition(vec()));
  const S=p(upper),E=p(lower),W=p(wrist),C=p(clav),upperLength=S.distanceTo(E),lowerLength=E.distanceTo(W),length=upperLength+lowerLength;
  const deficit=borrowed.gap-source.gap;
  const acquisition=smooth((deficit-.002)/.009)*smooth((borrowed.closest-.003)/.010)*(1-smooth((deficit/length-.21)/.08));
  const weight=windowWeight*acquisition;
  if(weight<.0001)return skip("outside-reach-band");
  const patchOffset=Math.hypot(borrowed.x-source.x,borrowed.z-source.z);
  if(patchOffset>.48*length)return skip("different-patch");
  const marker=vec().set(0,0,0);
  for(const {i} of sample)marker.add(points[i].p);
  marker.divideScalar(sample.length);
  const palmOffset=marker.clone().sub(W),shoulderOffset=S.clone().sub(C);
  if(palmOffset.length()<.01||shoulderOffset.length()<.005)return skip("ambiguous-axis");
  const down=vec().set(0,-1,0),along=S.clone().sub(W);along.y=0;along.normalize();
  const sx=sample.reduce((v,h)=>v+h.sx,0)/sample.length,sz=sample.reduce((v,h)=>v+h.sz,0)/sample.length;
  const lowBefore=lowestAtPatch(points,planes,source);
  const floor=Math.max(-.0015,Math.min(0,lowBefore??0,source.low??0))-.0005;
  const surfaceY=sample.reduce((sum,h)=>sum+points[h.i].p.y-h.gap,0)/sample.length;
  const offsets=points.map(({p:point})=>point.clone().sub(W));
  const targetBend=radians(Math.max(8,Math.min(20,sourceArm.bend)));
  const span=Math.sqrt(upperLength**2+lowerLength**2+2*upperLength*lowerLength*Math.cos(targetBend));
  const vertical=W.clone();vertical.y-=deficit;
  // Combine a modest shoulder rotation, wrist tilt, and slide over the same
  // board. Use the smallest common fraction that leaves room to bend the elbow.
  function pose(amount){
    const handOffset=tilt(palmOffset,down,radians(26)*amount);
    const slide=along.clone().multiplyScalar(.14*length*amount);
    const goal=vertical.clone().add(slide).add(palmOffset).sub(handOffset);
    goal.y+=sx*slide.x+sz*slide.z;
    // Check the whole glove against the finite board. A point just beyond an
    // edge tapers out, avoiding a sudden elbow change as a finger passes it.
    const rotation=wrist.quaternion.clone().setFromUnitVectors(palmOffset.clone().normalize(),handOffset.clone().normalize());
    const point=vec();let minimum=Infinity;
    for(const offset of offsets){
      point.copy(offset).applyQuaternion(rotation).add(goal);
      if(point.y-surfaceY-sx*(point.x-marker.x)-sz*(point.z-marker.z)<.016)
        minimum=Math.min(minimum,planes.edgeClearance(point,source,.022));
    }
    goal.y+=Math.max(0,floor-minimum);
    const shoulder=C.clone().add(tilt(shoulderOffset,goal.clone().sub(C),radians(28)*amount));
    return {handOffset,goal,shoulder,margin:span-shoulder.distanceTo(goal)};
  }
  let lo=0,hi=1;
  if(pose(0).margin>=0)hi=0;
  else if(pose(1).margin>=0)for(let i=0;i<12;i++){
    const mid=(lo+hi)/2;if(pose(mid).margin>=0)hi=mid;else lo=mid;
  }
  const trial=pose(hi),saved=[clav,upper,lower,wrist].map(n=>n.quaternion.clone());
  const bones=[clav,upper,lower,wrist],actorWrist=saved[0].clone().multiply(saved[1]).multiply(saved[2]).multiply(saved[3]);
  // Convert two frame-space directions into the actual (possibly reflected)
  // local basis, then rotate the joint there.
  const turn=(node,from,to)=>{
    const base=p(node),local=offset=>node.worldToLocal(frame.localToWorld(base.clone().add(offset))).normalize();
    const rotation=node.quaternion.clone().setFromUnitVectors(local(from),local(to));
    node.quaternion.multiply(rotation).normalize();node.updateWorldMatrix(true,true);
  };
  const restore=()=>{bones.forEach((n,i)=>n.quaternion.copy(saved[i]));clav.updateWorldMatrix(true,true);};
  turn(clav,shoulderOffset,trial.shoulder.clone().sub(C));
  const goal=frame.localToWorld(trial.goal.clone());
  const sourceShoulder=vec().fromArray(sourceArm.shoulder),sourceElbow=vec().fromArray(sourceArm.elbow);
  const sourceAxis=vec().fromArray(sourceArm.wrist).sub(sourceShoulder).normalize();
  const poleDir=sourceElbow.sub(sourceShoulder);poleDir.addScaledVector(sourceAxis,-poleDir.dot(sourceAxis));
  const pole=frame.localToWorld(trial.shoulder.clone().add(poleDir.normalize().multiplyScalar(upperLength)));
  const ik=createLimbConstraint(upper,lower,wrist,v=>v.copy(goal),v=>v.copy(pole));
  if(!ik){restore();return skip("unsupported-arm");}
  ik.solve();
  wrist.quaternion.copy(clav.quaternion.clone().multiply(upper.quaternion).multiply(lower.quaternion).invert().multiply(actorWrist));
  wrist.updateWorldMatrix(true,true);
  turn(wrist,palmOffset,trial.handOffset);
  if(weight<1){
    bones.forEach((n,i)=>n.quaternion.copy(saved[i].clone().slerp(n.quaternion,weight)));
    clav.updateWorldMatrix(true,true);
  }
  // A broader glove can touch with a different finger first. Back the wrist
  // away only by the measured excess penetration; retain the posed wrist angle.
  let adjusted=readHand(hand,frame),lowAfter=lowestAtPatch(adjusted,planes,source),lift=0;
  for(let i=0;i<3&&lowAfter!==null&&lowAfter<floor-.00005;i++){
    const step=Math.min(floor-lowAfter,.08*length-lift);
    if(step<=0)break;
    const raised=p(wrist);raised.y+=step;frame.localToWorld(raised);
    const correction=createLimbConstraint(upper,lower,wrist,v=>v.copy(raised),v=>v.copy(pole));
    correction.solve();lift+=step;
    adjusted=readHand(hand,frame);lowAfter=lowestAtPatch(adjusted,planes,source);
  }
  const actual=contact(adjusted,planes,source),fixed=change(adjusted,points,sample);
  const travel=actual?Math.hypot(actual.x-source.x,actual.z-source.z):Infinity;
  Object.assign(result,{weight,effort:hi,deficit,straightMargin:length-S.distanceTo(vertical),plannedMargin:trial.margin,
    fixedGap:fixed.signedGap,after:actual&&{gap:actual.gap,closest:actual.closest,within:actual.within,spread:actual.spread,supported:supported(actual)},
    lowBefore,lowAfter,lift,travel,chainAfter:chain(hand,frame),jointTurns:bones.map((n,i)=>n.quaternion.angleTo(saved[i])*180/Math.PI)});
  if(!actual||travel>.48*length||Math.abs(fixed.signedGap-source.gap)>=Math.abs(deficit)||
      (lowAfter!==null&&lowAfter<floor-.0003)){
    restore();return {...result,reason:"rejected-geometry",restored:true};
  }
  return {...result,reason:"applied"};
}
