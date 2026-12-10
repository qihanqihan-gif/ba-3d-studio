// Capture scene-only meshes that have no node in the original character GLB.
// Skinned props can share a skeleton with the hidden donor. Bake only joints
// with nonzero weights into independent, stage-local nodes.
function visible(mesh) {
  for(let n=mesh;n;n=n.parent) if(!n.visible) return false;
  return mesh.material?.visible!==false;
}
function channel(attr,vertex,k) { return [attr.getX,attr.getY,attr.getZ,attr.getW][k].call(attr,vertex); }
function vectorData(attr) {
  const a=new Float32Array(attr.count*attr.itemSize);
  for(let i=0;i<attr.count;i++) for(let k=0;k<attr.itemSize;k++) a[i*attr.itemSize+k]=channel(attr,i,k);
  return a;
}
async function materialIndex(mat,builder,textures) {
  if(!mat || Array.isArray(mat)) throw Error("复合材质");
  const pbr={baseColorFactor:[...mat.color.toArray(),mat.opacity],metallicFactor:mat.metalness??0,roughnessFactor:mat.roughness??1};
  const t=mat.map, j=builder.json;
  if(t) {
    if(!textures.has(t)){
      const canvas=document.createElement("canvas"), image=t.image;
      canvas.width=image.width;canvas.height=image.height;
      const ctx=canvas.getContext("2d");
      if(t.flipY){ctx.translate(0,canvas.height);ctx.scale(1,-1);}
      ctx.drawImage(image,0,0);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
      if(!blob) throw Error("贴图编码失败");
      const source=builder.addImage(new Uint8Array(await blob.arrayBuffer()),"image/png",mat.name);
      j.samplers ||= []; j.textures ||= [];
      const wrap=v=>({1000:10497,1001:33071,1002:33648})[v]??10497;
      const filter=v=>({1003:9728,1004:9984,1005:9986,1006:9729,1007:9985,1008:9987})[v];
      const sampler=j.samplers.push({wrapS:wrap(t.wrapS),wrapT:wrap(t.wrapT),magFilter:filter(t.magFilter),minFilter:filter(t.minFilter)})-1;
      textures.set(t,j.textures.push({source,sampler})-1);
    }
    pbr.baseColorTexture={index:textures.get(t),texCoord:t.channel||0};
    if(t.offset?.lengthSq() || t.rotation || t.repeat.x!==1 || t.repeat.y!==1) {
      pbr.baseColorTexture.extensions={KHR_texture_transform:{offset:t.offset.toArray(),rotation:t.rotation,scale:t.repeat.toArray()}};
      j.extensionsUsed=[...new Set([...(j.extensionsUsed||[]),"KHR_texture_transform"])];
    }
  }
  j.materials ||= [];
  return j.materials.push({name:mat.name,pbrMetallicRoughness:pbr,doubleSided:mat.side===2,
    alphaMode:mat.transparent?"BLEND":mat.alphaTest?"MASK":"OPAQUE",...(mat.alphaTest?{alphaCutoff:mat.alphaTest}:{})})-1;
}
function newTracks(frames) {
  const q=new Float32Array(frames*4);
  for(let f=0;f<frames;f++)q[f*4+3]=1;
  return {p:new Float32Array(frames*3),q,s:new Float32Array(frames*3)};
}
function addTransforms(builder,index,tracks) {
  builder.addTrack(index,"translation",tracks.p,3);builder.addTrack(index,"rotation",tracks.q,4);builder.addTrack(index,"scale",tracks.s,3);
}
function bindExtra(mesh,frames,budget) {
  const a=mesh.geometry.attributes;
  let joints=[];
  if(mesh.isSkinnedMesh){
    const used=new Set();
    for(let i=0;i<a.skinWeight.count;i++) for(let k=0;k<4;k++) {
      if(channel(a.skinWeight,i,k)>0) used.add(channel(a.skinIndex,i,k));
    }
    joints=[...used].sort((x,y)=>x-y);
    if(!joints.length || joints.some(k=>!mesh.skeleton.bones[k]))throw Error("辅助骨骼无效");
  }
  const needed=frames*((joints.length||1)*10+(mesh.morphTargetInfluences?.length||0));
  if(needed>budget.available) throw Error("辅助骨骼超出本次烘焙的内存预算");
  budget.available-=needed;
  return {mesh,joints,tracks:Array.from({length:joints.length||1},()=>newTracks(frames)),material:mesh.material,
    morph:mesh.morphTargetInfluences?.length?new Float32Array(frames*mesh.morphTargetInfluences.length):null};
}
async function appendMesh(prop,builder,textures) {
  const {mesh,joints,tracks}=prop,geo=mesh.geometry,a=geo.attributes,j=builder.json;
  const material=await materialIndex(prop.material,builder,textures);
  const attributes={};
  for(const [key,semantic] of Object.entries({position:"POSITION",normal:"NORMAL",uv:"TEXCOORD_0",uv1:"TEXCOORD_1",color:"COLOR_0"})){
    if(a[key]) attributes[semantic]=builder.addAccessor(vectorData(a[key]),"VEC"+a[key].itemSize,{bounds:key==="position"});
  }
  const primitive={attributes,material};
  if(geo.index){
    const start=geo.drawRange.start||0, end=Math.min(geo.index.count,start+geo.drawRange.count);
    const subset=geo.index.array.slice(start,end);
    primitive.indices=builder.addAccessor(subset instanceof Uint32Array?subset:new Uint16Array(subset),"SCALAR");
  }
  if(prop.morph){
    const positions=geo.morphAttributes.position;
    if(!positions || !geo.morphTargetsRelative)throw Error("辅助表情格式不支持");
    primitive.targets=positions.map((attr,k)=>{
      const target={POSITION:builder.addAccessor(vectorData(attr),"VEC3",{bounds:true})};
      if(geo.morphAttributes.normal?.[k])target.NORMAL=builder.addAccessor(vectorData(geo.morphAttributes.normal[k]),"VEC3");
      return target;
    });
  }
  const roots=j.scenes[j.scene??0].nodes;
  const node={name:mesh.name,mesh:j.meshes.push({name:mesh.name,primitives:[primitive]})-1};
  const meshIndex=j.nodes.push(node)-1;
  roots.push(meshIndex);
  if(joints.length) {
    const indices=new Uint16Array(a.skinIndex.count*4),weights=vectorData(a.skinWeight);
    const mapping=new Map(joints.map((v,i)=>[v,i]));
    for(let i=0;i<indices.length;i++)if(weights[i]>0) indices[i]=mapping.get(channel(a.skinIndex,i>>2,i%4));
    attributes.JOINTS_0=builder.addAccessor(indices,"VEC4");attributes.WEIGHTS_0=builder.addAccessor(weights,"VEC4");
    const inv=new Float32Array(joints.length*16);
    const bones=joints.map((source,k)=>{
      mesh.skeleton.boneInverses[source].clone().multiply(mesh.bindMatrix).toArray(inv,k*16);
      const id=j.nodes.push({name:mesh.name+" "+mesh.skeleton.bones[source].name})-1;
      addTransforms(builder,id,tracks[k]);return id;
    });
    const root=j.nodes.push({name:mesh.name+" Rig",children:bones})-1;
    roots.push(root);j.skins ||= [];
    node.skin=j.skins.push({name:mesh.name,skeleton:root,joints:bones,inverseBindMatrices:builder.addAccessor(inv,"MAT4")})-1;
  } else addTransforms(builder,meshIndex,tracks[0]);
  if(prop.morph)builder.addTrack(meshIndex,"weights",prop.morph,mesh.morphTargetInfluences.length);
}
export function prepareExtras(stage,excludedNodes,builder) {
  const extras=[], issues=new Set(), textures=new Map();
  const budget={available:16_000_000};
  stage.traverse(mesh=>{
    if(!mesh.isMesh || excludedNodes.has(mesh) || !/^(borrowed-|viewer-mouth-)/.test(mesh.name))return;
    for(let node=mesh;node!==stage;node=node.parent)if(node.userData.studioEnsemble)return;
    extras.push({mesh});
  });
  const inverse=stage.matrixWorld.clone(), local=inverse.clone(), jointMatrix=inverse.clone();
  const p=stage.position.clone(),q=stage.quaternion.clone(),scale=stage.scale.clone();
  return {
    sample(f) {
      inverse.copy(stage.matrixWorld).invert();
      for(const item of extras) {
        const mesh=item.mesh;
        if(item.error || !visible(mesh))continue;
        try {
          const prop=item.prop ||= bindExtra(mesh,builder.times.length,budget);
          local.copy(inverse).multiply(mesh.matrixWorld);
          if(mesh.isSkinnedMesh)local.multiply(mesh.bindMatrixInverse);
          prop.tracks.forEach((track,k)=>{
            const matrix=prop.joints.length?jointMatrix.copy(local).multiply(mesh.skeleton.bones[prop.joints[k]].matrixWorld):local;
            matrix.decompose(p,q,scale);p.toArray(track.p,f*3);q.toArray(track.q,f*4);scale.toArray(track.s,f*3);
          });
          if(prop.morph)prop.morph.set(mesh.morphTargetInfluences,f*mesh.morphTargetInfluences.length);
        }catch(e){item.error=true;issues.add(mesh.name+" · "+e.message);}
      }
    },
    async finish(){
      for(const item of extras)if(item.prop && !item.error){
        try{await appendMesh(item.prop,builder,textures);}catch(e){issues.add(item.mesh.name+" · "+e.message);}
      }
      return [...issues];
    }
  };
}

