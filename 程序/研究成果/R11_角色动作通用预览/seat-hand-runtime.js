import {handsOf, surfacesOf, readHand, contact, supported, change} from "./hand-support.mjs";
import {acquire, chain} from "./hand-reach.mjs";
import {createLimbConstraint} from "./seat-actor.js";

const sides=["L","R"];

// A missing sample is a release. Never bridge a gap or join two different surfaces.
function referenceAt(frames,tick,patches){
  const index=Math.floor(tick+1e-7), first=frames.get(index);
  if(!first) return null;
  const next=frames.get(index+1), mix=Math.max(0,tick-index);
  const connected=next?.[1]===first[1];
  // Fade the last valid sample to zero before the first missing sample.
  // The hand can never be reacquired during an empty interval.
  const weight=connected ? first[7]+(next[7]-first[7])*mix : first[7]*(1-mix);
  const value=i=>connected ? first[i]+(next[i]-first[i])*mix : first[i];
  return {...patches[first[1]],x:value(2),y:value(3),z:value(4),gap:value(5),low:value(6),weight};
}

export function prepareHandSupport(plan,cfg){
  if(plan.version!==1 || plan.actor!==cfg.defaultActor || plan.scene!==cfg.id) throw Error("撑手轨与原班席位不符 "+cfg.id);
  const tracks=Object.fromEntries(sides.map(s=>[s,new Map(plan.frames[s].map(row=>[row[0],row]))]));
  const meshes=new Set(plan.patches.map(p=>p.mesh));
  return function bind(target,donor,frame,furniture){
    const saved=new Map();
    const sourceArms=Object.fromEntries(sides.map(s=>{
      const joint=name=>donor.rig.get("bip001"+s.toLowerCase()+name)?.node;
      return [s,{upper:joint("upperarm"),lower:joint("forearm"),wrist:joint("hand")}];
    }));
    // Inspect only the visible furniture meshes that actually supported the original hands.
    const supportMeshes={traverseVisible(visit){
      furniture.traverseVisible(mesh=>{if(mesh.isMesh && meshes.has(mesh.name))visit(mesh);});
    }};
    let hands;
    function restore(){
      for(const [bone,q] of saved) bone.quaternion.copy(q);
      saved.clear();
    }
    function apply(t){
      const status={};
      let planes;
      for(const s of sides){
        const ref=referenceAt(tracks[s],t*plan.count/plan.duration,plan.patches);
        if(!ref){status[s]={reason:"source-released"};continue;}
        hands??=handsOf(target.root);
        const hand=hands[s];
        if(!hand.points.length || !hand.wrist){status[s]={reason:"no-hand-surface"};continue;}
        if(!planes){
          // SkinnedMesh updates its inverse bind matrix through updateMatrixWorld.
          // Refresh the parent first so moved and rotated cafe groups sample the same local pose.
          frame.updateWorldMatrix(true,false);
          furniture.updateMatrixWorld(true);
          target.root.updateMatrixWorld(true);
          planes=surfacesOf(supportMeshes,frame);
        }
        const points=readHand(hand,frame), hit=contact(points,planes,ref);
        if(supported(hit)){
          status[s]={reason:"already-supported",gap:hit.gap,closest:hit.closest};
          continue;
        }
        if(!hit || !hand.upper || !hand.lower){status[s]={reason:"no-target-surface"};continue;}
        const bones=[hand.upper.parent,hand.upper,hand.lower,hand.wrist];
        const before=bones.map(b=>b.quaternion.clone());
        // Source rows come exclusively from samples which passed the identical contact test at bake time.
        const result=acquire({hand,frame,borrowed:hit,source:ref,sourceArm:chain(sourceArms[s],frame),
          windowWeight:ref.weight,points,planes,readHand,contact,supported:h=>h===ref || supported(h),
          change,createLimbConstraint,permit:true});
        if(result.reason==="applied") bones.forEach((b,i)=>saved.set(b,before[i]));
        const final=result.reason==="applied" ? result.after : hit;
        status[s]={reason:result.reason,weight:result.weight,gap:final?.gap,closest:final?.closest};
      }
      return status;
    }
    return {apply,restore};
  };
}
