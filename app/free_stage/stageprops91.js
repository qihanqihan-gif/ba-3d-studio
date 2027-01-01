import {createSeatPropMask,parkedShelf91} from '../studio/props.js';

const weaponWord=/(?:^|[_. -])weapon(?=$|[_. 0-9-])/i;
const noop=(reason)=>({applied:false,reason,dispose(){}});
function under(node,root){for(let n=node;n;n=n.parent)if(n===root)return true;return false;}
function weaponOnlyWeights(mesh,weaponRoot){
  const g=mesh.geometry,si=g.getAttribute('skinIndex'),sw=g.getAttribute('skinWeight');
  if(!mesh.isSkinnedMesh||!g?.isBufferGeometry||!g.index||!si||!sw||Array.isArray(mesh.material)||g.groups.length)return false;
  const idx=g.index,bones=mesh.skeleton?.bones;
  if(!bones||si.itemSize!==sw.itemSize||idx.count<3||idx.count%3)return false;
  let hasWeight=false;
  for(let i=0;i<idx.count;i++){
    const v=idx.getX(i);let total=0,hasWeapon=false,hasOther=false;
    if(!Number.isInteger(v)||v<0||v>=si.count||v>=sw.count)return false;
    for(let k=0;k<Math.min(si.itemSize,sw.itemSize);k++){
      const w=sw.getComponent(v,k);if(!(w>1e-6))continue;
      total+=w;const joint=bones[si.getComponent(v,k)];
      if(!joint)return false;
      if(under(joint,weaponRoot)||parkedShelf91(joint))hasWeapon=true;else hasOther=true;
    }
    if(hasWeapon){hasWeight=true;if(hasOther||total<.999)return false;}
  }
  return hasWeight;
}

// Only operates on a parsed, no-native-clip assembly in this one free-stage
// view. The studio seat mask provides the existing prop-bone partition logic.
export async function maskUnheldWeapon91(row){
  const gltf=row?.gltf,root=gltf?.scene,json=gltf?.parser?.json;
  if(!root||!json?.asset?.extras?.assembly46||json?.skins?.length!==1||!Array.isArray(gltf.animations)||gltf.animations.length!==0)
    return noop('not a no-native-clip assembled GLB');
  const bones=[];root.traverse(n=>{if(n.isBone)bones.push(n);});
  const roots=bones.filter(n=>weaponWord.test(n.name||''));
  if(roots.length!==1)return noop('weapon branch is not unique');
  const weaponRoot=roots[0];
  const before=new Set(),visibility=new Map();
  root.traverse(n=>{before.add(n);visibility.set(n,n.visible);});
  let mask=null;
  try{
    mask=createSeatPropMask({model:root,animations:gltf.animations});
    const info=mask.inspect(),added=[];
    root.traverse(n=>{if(!before.has(n))added.push(n);});
    if(!info||!Array.isArray(info.hidden)||!Array.isArray(info.split)||
       !added.length||info.hidden.length!==added.length||info.split.length!==added.length||
       info.split.some(x=>!(x.propTriangles>0)||!(x.bodyTriangles>0))||
       added.some(n=>!n.isSkinnedMesh||n.userData?.viewerProp!==true||!weaponOnlyWeights(n,weaponRoot))){
      mask.dispose();return noop('prop split is not one or more pure weapon-only subsets');
    }
    mask.apply();
    // createSeatPropMask also honors collapse masks. Preserve every original
    // node's prior visibility; only the verified derived weapon subsets stay hidden.
    for(const [node,wasVisible] of visibility)node.visible=wasVisible;
    for(const node of added)node.visible=false;
    let active=true;
    return {applied:true,reason:'isolated weapon-only weight subset hidden for free-stage preview',
      split:info.split.map(x=>({mesh:x.mesh,propTriangles:x.propTriangles,bodyTriangles:x.bodyTriangles})),
      dispose(){if(!active)return;active=false;mask.dispose();}};
  }catch(error){
    try{mask?.dispose();}catch{}
    return noop('safe prop isolation unavailable: '+String(error?.message||error));
  }
}
