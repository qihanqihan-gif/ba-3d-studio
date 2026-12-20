// Trial profiles refer to the original donor, clip and rendered vertex buffer.
// Never infer gripping from a name, proximity at one frame or a matching wrist alone.
const asuna='EIEUMlYiUChFUZbp', yuuka='TLIEN0k1zMlHJEtl', azusa='KPPmKnFSLyzkGMv7';
const phone={
  title:'手机', side:'r', donor:asuna, target:yuuka,
  clips:['Field_NPC_CH0281_NonWeapon_Walk_Ing','Cafe_Walk'],
  pieces:[['CH0281_Body_2-embedded-prop','CH0281_Body',1209,4938,['bone_phone']]],
  probe:454, bone:'bone_phone', maxGap:.06
};
const weapon={
  title:'右手武器', side:'r', donor:yuuka, target:asuna,
  clips:['Normal_Attack_End'],
  pieces:[['Yuuka_Original_Weapon_1','Yuuka_Original_Weapon',3734,8154,['Bip001_Weapon_R','bone_magazine_R']]],
  probe:3411,bone:'Bip001_Weapon_R',maxGap:.082
};
const travel={
  title:'手提包', forearm:true, side:'l', donor:azusa, target:yuuka,
  clips:['Cafe_Walk'],
  pieces:[
    ['Azusa_Swimsuit_Travelpack_01_2','Azusa_Swimsuit_Travelpack_01',1918,6606,['bone_handbag','bone_handbag_02','bone_handbag_acc01','bone_handbag_acc02']],
    ['Azusa_Swimsuit_Travelpack_01_3','Azusa_Swimsuit_Travelpack_02',1918,264,['bone_handbag']]
  ],
  probe:220,bone:'bone_handbag_02',maxGap:.075
};

// Every indexed triangle must be entirely inside or outside the selected branch.
// Partial weights or seams cancel the profile instead of tearing fabric.
function separate(mesh,names) {
  const {index,attributes:{skinWeight:w,skinIndex:j}}=mesh.geometry;
  const bones=mesh.skeleton.bones;
  if(!index || !w || !j || w.itemSize!==4 || j.itemSize!==4 ||
     names.some(name=>bones.filter(b=>b.name===name).length!==1))return null;
  const included=bones.map(b=>names.includes(b.name));
  const keep=[],move=[],seen=new Set();
  for(let i=0;i<index.count;i+=3){
    let yes=false,no=false;
    for(let k=i;k<i+3;k++){
      const v=index.getX(k);let sum=0;
      for(let a=0;a<4;a++){
        const x=w.getComponent(v,a);
        if(x<=1e-6)continue;
        const b=j.getComponent(v,a);if(!bones[b])return null;
        sum+=x;
        if(included[b]){yes=true;seen.add(b);}else no=true;
      }
      if(!(Math.abs(sum-1)<.001))return null;
    }
    if(yes===no)return null;
    (yes?move:keep).push(index.getX(i),index.getX(i+1),index.getX(i+2));
  }
  return move.length && seen.size===names.length ? {move,keep} : null;
}

export function wristTransfer(actors,clip,parts,pairs,targetItems,stage) {
  if(!actors || !clip || !parts)return null;
  const {target,donor}=actors;
  const profile=[phone,travel,weapon].find(x=>x.donor===donor.id&&x.target===target.id&&x.clips.includes(clip.name));
  if(!profile || [donor,target].some(a=>a.primaryClass!=='student'))return null;
  const key=profile.side+'hand', hands=pairs.filter(p=>p.source.canonical===key&&p.target.canonical===key);
  if(hands.length!==1)return null;
  const {source:s,target:t}=hands[0];
  if([s,t].some(h=>!h.node.isBone || h.poseEndpoint || h.parentCanonical!==profile.side+'forearm') ||
     !targetItems.some(r=>r.visible&&!r.prop&&!r.halo&&r.joints?.includes(t.node)))return null;
  const moves=new Map();
  for(const [name,mat,count,total,bones] of profile.pieces){
    const found=parts.filter(r=>r.prop&&r.m.name===name&&r.m.material?.name===mat);
    if(found.length!==1)return null;
    const m=found[0].m, g=m.geometry;
    if(!m.isSkinnedMesh || g.attributes.position.count!==count || g.index?.count!==total ||
       g.groups.length || g.drawRange.start!==0 || g.drawRange.count<total || m.morphTargetInfluences?.length)return null;
    const split=separate(m,bones);
    if(!split)return null;
    moves.set(m,split);
  }
  const mesh=moves.keys().next().value, {probe,bone}=profile;
  if(!moves.get(mesh).move.includes(probe))return null;
  const a=mesh.geometry.attributes;
  if(![0,1,2,3].some(k=>a.skinWeight.getComponent(probe,k)>.99 &&
      mesh.skeleton.bones[a.skinIndex.getComponent(probe,k)]?.name===bone))return null;
  const witness=stage.position.clone(),from=witness.clone(),delta=witness.clone(),inv=stage.matrixWorld.clone();
  const elbow=pairs.find(p=>p.source.node===s.node.parent&&p.target.node===t.node.parent);
  if(profile.forearm && !elbow)return null;
  const arm=witness.clone(),toArm=witness.clone(),ref=witness.clone();
  let fraction=0,enabled=profile===phone,shift=0,gap=null,state='idle';
  // A single stage-local translation per frame preserves authored rotations,
  // animation of sub-parts, and the offset from the donor wrist. No accumulation.
  const adjust=matrix=>{
    matrix.elements[12]+=delta.x;matrix.elements[13]+=delta.y;matrix.elements[14]+=delta.z;
  };
  return {
    get enabled(){return enabled;},
    set(value){enabled=Boolean(value);},
    pieces(m){
      const cut=moves.get(m);
      if(!cut)return null;
      const moved={name:'wrist61',indices:cut.move,wrist:true,apply:adjust};
      return cut.keep.length?[moved,{name:'fixed61',indices:cut.keep,wrist:false,apply(){}}]:[moved];
    },
    sample(inverseDonor){
      delta.set(0,0,0);shift=0;gap=null;fraction=0;
      if(!enabled){state='off';return;}
      if([stage,t.node,s.node].some(n=>!(Math.abs(n.matrixWorld.determinant())>1e-12))){state='singular';return;}
      from.setFromMatrixPosition(s.node.matrixWorld).applyMatrix4(inverseDonor);
      mesh.getVertexPosition(probe,witness).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverseDonor);
      gap=witness.distanceTo(from);
      if(!(gap<profile.maxGap)){state='outside';return;}
      delta.setFromMatrixPosition(t.node.matrixWorld).applyMatrix4(inv.copy(stage.matrixWorld).invert()).sub(from);
      if(profile.forearm){
        // The loop rests on the forearm. Project its marker onto the donor
        // segment, then apply the displacement at the same fraction of the receiver.
        arm.setFromMatrixPosition(elbow.source.node.matrixWorld).applyMatrix4(inverseDonor).sub(from);
        toArm.setFromMatrixPosition(elbow.target.node.matrixWorld).applyMatrix4(inv).sub(from).sub(delta);
        fraction=ref.copy(witness).sub(from).dot(arm)/arm.lengthSq();
        if(!(fraction>=0&&fraction<=1&&toArm.lengthSq()>1e-8)){delta.set(0,0,0);state='outside';return;}
        delta.addScaledVector(toArm.sub(arm),fraction);
      }
      if(!(delta.length()<=.05)){delta.set(0,0,0);state='range';return;}
      shift=delta.length();state='following';
    },
    inspect:()=>({part:profile.title,side:profile.side,forearm:!!profile.forearm,fraction,enabled,shift,gap,state,probe,bone,
      pieces:[...moves].map(([m,cut])=>({mesh:m.name,moved:cut.move.length/3,fixed:cut.keep.length/3}))})
  };
}
