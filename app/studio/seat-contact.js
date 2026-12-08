// A carried chair can be present while its owner walks, or collapse mid-clip.
// Cache rigid chair faces in their driving joint's space. Runtime probes use
// the current donor pose, in the same units as the donor's rest thigh length.
const chairName=/^(?:bone)?(?:wheelchair|chair|seat)(?:main|body)?$/;
const key=n=>n.name.toLowerCase().replace(/[^a-z0-9]/g,"");
const ramp=x=>{const t=Math.min(1,Math.max(0,x));return t*t*(3-2*t);};

export function needsSeatedLegBasis(sourceDirection,targetDirection) {
  return Math.abs(sourceDirection.y)<Math.SQRT1_2 && targetDirection.y< -Math.SQRT1_2 &&
    sourceDirection.dot(targetDirection)<Math.SQRT1_2;
}

function chairParent(node) {
  for(let n=node;n;n=n.parent) if(n.isBone && chairName.test(key(n))) return n;
  return null;
}

function buildPatches(meshes,restScale) {
  const result=[];
  for(const mesh of meshes) {
    if(!mesh.isSkinnedMesh) continue;
    const g=mesh.geometry,sk=mesh.skeleton;
    const owners=sk.bones.map(chairParent);
    if(!owners.some(Boolean)) continue;
    const {position,skinIndex,skinWeight}=g.attributes;
    if(!position || !skinIndex || !skinWeight) continue;
    const slots=new Map(),vertices=new Map();
    function vertex(i) {
      if(vertices.has(i)) return vertices.get(i);
      let value=null;
      for(let j=0;j<skinWeight.itemSize;j++) {
        const id=skinIndex.getComponent(i,j);
        if(skinWeight.getComponent(i,j)<.999 || !owners[id]) continue;
        const p=mesh.position.clone().fromBufferAttribute(position,i)
          .applyMatrix4(mesh.bindMatrix).applyMatrix4(sk.boneInverses[id]);
        value={id,p};break;
      }
      vertices.set(i,value);return value;
    }
    const start=g.drawRange.start, end=Math.min(g.index?.count??position.count,start+g.drawRange.count);
    const ranges=Array.isArray(mesh.material) ? g.groups : [{start,count:end-start,materialIndex:0}];
    for(const range of ranges) {
      const material=Array.isArray(mesh.material) ? mesh.material[range.materialIndex] : mesh.material;
      slots.clear();
      const stop=Math.min(end,range.start+range.count);
      for(let i=Math.max(start,range.start);i+2<stop;i+=3) {
        const a=vertex(g.index?g.index.getX(i):i), b=vertex(g.index?g.index.getX(i+1):i+1), c=vertex(g.index?g.index.getX(i+2):i+2);
        if(!a || a.id!==b?.id || a.id!==c?.id) continue;
        const u=b.p.clone().sub(a.p), v=c.p.clone().sub(a.p), normal=u.clone().cross(v);
        const denom=normal.lengthSq();
        if(denom<1e-16) continue;
        let patch=slots.get(a.id);
        if(!patch) {
          const bone=sk.bones[a.id], axes=[];
          for(let n=bone;n?.isBone;n=n.parent) axes.push([n,restScale(n)?.clone() || n.scale.clone()]);
          patch={mesh,material,bone,axes,faces:[]};slots.set(a.id,patch);result.push(patch);
        }
        // Dotting a point offset with these two vectors gives barycentric u/v.
        patch.faces.push({p:a.p,normal:normal.clone().normalize(),u:v.clone().cross(normal).divideScalar(denom),
          v:normal.clone().cross(u).divideScalar(denom)});
      }
    }
  }
  return result;
}

function deployed(patch,frame) {
  if(patch.material?.visible===false) return false;
  for(let n=patch.mesh;n&&n!==frame;n=n.parent) if(!n.visible)return false;
  for(const [n,rest] of patch.axes) for(const axis of ["x","y","z"])
    if(Math.abs(n.scale[axis])<=.01001*Math.max(1e-8,Math.abs(rest[axis])))return false;
  return true;
}

export function createCarriedSeatContact({meshes,frame,legs,restScale,thighLength}) {
  if(legs.length!==2 || legs.some(chain=>chain.some(n=>!n)) || !(thighLength>0)) return null;
  const patches=buildPatches(meshes,restScale);
  if(!patches.length)return null;
  const vec=()=>frame.position.clone();
  const hips=[vec(),vec()], knees=[vec(),vec()], start=vec(), down=vec(), delta=vec(), normal=vec();
  const toJoint=frame.matrix.clone(),gap=[Infinity,Infinity];
  const state={deployed:false,weight:0,reason:"seat-hidden"};
  function sample() {
    state.deployed=false;state.weight=0;gap.fill(Infinity);
    let posture=1;
    for(let i=0;i<2;i++) {
      const [thigh,calf]=legs[i];
      frame.worldToLocal(thigh.getWorldPosition(hips[i]));
      frame.worldToLocal(calf.getWorldPosition(knees[i]));
      const slope=delta.subVectors(knees[i],hips[i]).normalize().y;
      posture=Math.min(posture,ramp((slope+.72)/.42));
    }
    for(const patch of patches) {
      if(!deployed(patch,frame))continue;
      state.deployed=true;
      if(!posture)continue;
      patch.bone.updateWorldMatrix(true,false);
      toJoint.copy(patch.bone.matrixWorld).invert().multiply(frame.matrixWorld);
      // Transposed slot->joint linear part sends surface normals to the slot.
      const m=toJoint.elements;
      down.set(-m[4],-m[5],-m[6]);
      for(let i=0;i<2;i++){
        start.copy(hips[i]).applyMatrix4(toJoint);
        for(const f of patch.faces){
          const n=f.normal;
          normal.set(m[0]*n.x+m[1]*n.y+m[2]*n.z,m[4]*n.x+m[5]*n.y+m[6]*n.z,m[8]*n.x+m[9]*n.y+m[10]*n.z);
          if(Math.abs(normal.y)<.82*normal.length()) continue;
          const den=n.dot(down);
          if(Math.abs(den)<1e-10)continue;
          delta.subVectors(start,f.p);
          const t=-n.dot(delta)/den;
          if(t < -.24*thighLength || Math.abs(t)>=gap[i] || t>.95*thighLength)continue;
          delta.addScaledVector(down,t);
          const u=delta.dot(f.u), v=delta.dot(f.v);
          if(u>=-1e-5 && v>=-1e-5 && u+v<=1.00001) gap[i]=Math.abs(t);
        }
      }
    }
    const distance=Math.max(...gap)/thighLength;
    state.weight=posture*ramp((.95-distance)/.28);
    state.reason=!state.deployed ? "seat-hidden" : !posture ? "legs-lowered" :
      state.weight>0 ? "seated" : "no-support-under-both-hips";
    return state;
  }
  return {sample};
}
