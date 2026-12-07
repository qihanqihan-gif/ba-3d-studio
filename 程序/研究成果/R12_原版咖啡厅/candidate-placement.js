import {placedPoint} from './cafe-placement.js';

const poseFields = ['x','z','pitch','yaw','roll','scale','sx','sy','sz'];
const boundFields = ['minX','maxX','minY','maxY','minZ','maxZ'];
const pointCount = 8;
const fillTint = [0x54e985, 0xff5c61];
const edgeTint = [0x18974a, 0xd02935];

// Project the measured, transformed box onto the floor. A tilted box can
// produce six corners; the low and high Y faces must both contribute.
function footprintHull(row, bounds) {
  const points = [];
  for (const x of [bounds.minX,bounds.maxX]) {
    for (const y of [bounds.minY,bounds.maxY]) {
      for (const z of [bounds.minZ,bounds.maxZ]) points.push(placedPoint(row,x,y,z));
    }
  }
  points.sort((a,b)=>a.x-b.x || a.z-b.z);
  const distinct = points.filter((p,i)=>!i || p.x!==points[i-1].x || p.z!==points[i-1].z);
  function half(list) {
    const result = [];
    for (const c of list) {
      while (result.length>=2) {
        const a=result[result.length-2], b=result[result.length-1];
        if ((b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x)>1e-10) break;
        result.pop();
      }
      result.push(c);
    }
    return result.slice(0,-1);
  }
  return half(distinct).concat(half(distinct.reverse()));
}

function expandedRing(hull, width) {
  const outward=hull.map((p,i)=>{
    const next=hull[(i+1)%hull.length], x=next.z-p.z, z=p.x-next.x;
    const length=Math.hypot(x,z);
    return {x:x/length,z:z/length};
  });
  return hull.map((p,i)=>{
    const a=outward[(i+hull.length-1)%hull.length], b=outward[i];
    const distance=width/Math.max(.25,1+a.x*b.x+a.z*b.z);
    return {x:p.x+distance*(a.x+b.x), z:p.z+distance*(a.z+b.z)};
  });
}

// Keep geometry, color and shader instances in the same Three.js runtime as
// the model-viewer scene. The room already contains ordinary glTF floor meshes.
function makeLayer(sample, materialSource, name, capacity, opacity) {
  const geometry=new sample.geometry.constructor();
  geometry.setFromPoints(Array.from({length:capacity},()=>({x:0,y:0,z:0})));
  const positions=geometry.getAttribute('position'), normals=positions.clone();
  for (let i=0;i<capacity;i++) normals.setXYZ(i,0,1,0);
  geometry.setAttribute('normal',normals);
  geometry.setDrawRange(0,0);

  const material=materialSource.clone();
  for (const key of Object.keys(material)) if (material[key]?.isTexture) material[key]=null;
  material.transparent=true;
  material.opacity=opacity;
  material.alphaTest=0;
  material.vertexColors=false;
  material.side=2; // DoubleSide
  material.depthTest=true;
  material.depthWrite=false;
  material.toneMapped=false;
  material.polygonOffset=true;
  material.polygonOffsetFactor=-1;
  material.polygonOffsetUnits=-1;
  if (material.emissive) {
    material.color.setHex(0);
    material.emissiveIntensity=1;
    material.metalness=1;
    material.roughness=1;
  }
  const mesh=new sample.constructor(geometry,material);
  mesh.name=name;
  mesh.userData.noHit=true;
  mesh.userData.viewerDerivedNode=true;
  mesh.raycast=()=>{};
  mesh.matrixAutoUpdate=false;
  mesh.frustumCulled=false;
  mesh.renderOrder=2;
  mesh.visible=false;
  return mesh;
}

export function createCandidatePlacement({scene,config}) {
  let sourceMesh, sourceMaterial;
  scene.model.traverse(node=>{
    if (sourceMesh || !node.isMesh || node.isSkinnedMesh || node.isInstancedMesh) return;
    const material=Array.isArray(node.material)?node.material[0]:node.material;
    if (!node.geometry?.isBufferGeometry || !(material?.isMeshStandardMaterial || material?.isMeshBasicMaterial)) return;
    sourceMesh=node; sourceMaterial=material;
  });
  if (!sourceMesh || !scene.model.parent) throw Error('房间模型尚未加载，无法显示家具占地。');
  const fill=makeLayer(sourceMesh,sourceMaterial,'R12_furniture_footprint',3*(pointCount-2),.32);
  const edge=makeLayer(sourceMesh,sourceMaterial,'R12_furniture_footprint_edge',6*pointCount,.96);
  edge.renderOrder=3;
  // Siblings of the room model stay out of its picking traversal, model bounds
  // and all editable furniture roots. Coordinates still use the room model frame.
  const layers=[fill,edge];
  scene.model.parent.add(...layers);
  const floorY=config.floorY??0, height=floorY+.004;
  const width=Math.max(.015,Math.min(.035,(config.step??.6)*.035));
  let id=null, conflict=false, hull=[], pose=[], bounds=[], disposed=false;

  function update({item=null,conflict:blocked=false}={}) {
    if (disposed) return;
    if (!item?.row || !item.footprint) {
      if (id===null) return;
      id=null; conflict=false; hull=[];
      for (const layer of layers) layer.visible=false;
      scene.queueRender();
      return;
    }
    const row=item.row, box=item.footprint;
    const transformChanged=layers.some(layer=>!layer.matrix.equals(scene.model.matrix));
    if (id===row.id && conflict===Boolean(blocked) && !transformChanged &&
        poseFields.every((key,i)=>row[key]===pose[i]) && boundFields.every((key,i)=>box[key]===bounds[i])) return;
    id=row.id; conflict=Boolean(blocked);
    pose=poseFields.map(k=>row[k]); bounds=boundFields.map(k=>box[k]);
    hull=footprintHull(row,box);
    if (hull.length<3) { update({item:null}); return; }
    const ring=expandedRing(hull,width);
    const fillPos=fill.geometry.getAttribute('position'), edgePos=edge.geometry.getAttribute('position');
    let faceCount=0, edgeCount=0;
    for (let i=1;i<hull.length-1;i++) {
      for(const p of [hull[0],hull[i+1],hull[i]]) fillPos.setXYZ(faceCount++,p.x,height,p.z);
    }
    for (let i=0;i<hull.length;i++) {
      const j=(i+1)%hull.length;
      for(const p of [hull[i],ring[j],ring[i], hull[i],hull[j],ring[j]]) edgePos.setXYZ(edgeCount++,p.x,height,p.z);
    }
    fill.geometry.setDrawRange(0,faceCount);
    edge.geometry.setDrawRange(0,edgeCount);
    fillPos.needsUpdate=true; edgePos.needsUpdate=true;
    for (const layer of layers) {
      const material=layer.material;
      (material.emissive??material.color).setHex((layer===fill?fillTint:edgeTint)[Number(conflict)]);
      layer.visible=true;
      layer.matrix.copy(scene.model.matrix);
      layer.matrixWorldNeedsUpdate=true;
    }
    scene.queueRender();
  }

  function inspect() {
    return {visible:fill.visible,itemId:id,conflict,floorY,
      vertices:hull.map(p=>({x:p.x,y:height,z:p.z}))};
  }

  function dispose() {
    if (disposed) return;
    update({item:null});
    disposed=true;
    for (const layer of layers) {
      layer.removeFromParent();
      layer.geometry.dispose();
      layer.material.dispose();
    }
  }
  return {update,inspect,dispose};
}

