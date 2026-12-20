// This extension is opt-in by catalog metadata. Never inspect untrusted
// user GLB extras when no checked field entry requested a local binding.
export function bindFieldSkin(root,id,clip){
  const found=[];
  root.traverse(n=>{if(n.userData.localSkin56?.id===id)found.push(n);});
  if(found.length!==1)throw Error('找不到唯一的关卡绑定');
  const holder=found[0],data=holder.userData.localSkin56;
  if(!data.clips.includes(clip))throw Error('片段和关卡绑定不匹配');
  const meshes=[];
  holder.traverse(n=>{
    if(n.isSkinnedMesh && n.geometry.attributes.position.count===data.count && n.name!=='viewer-outline')
      meshes.push(n);
  });
  if(meshes.length!==data.parts)throw Error('身体部件数量发生变化 '+meshes.length+'/'+data.parts);
  const within=(n,len)=>Number.isInteger(n)&&n>=0&&n<len;
  const vector=(v,len)=>Array.isArray(v)&&v.length===len&&v.every(Number.isFinite);
  for(const mesh of meshes){
    const n=mesh.skeleton.bones.length;
    if(data.bind.some(([k,v])=>!within(k,n)||!mesh.skeleton.boneInverses[k]||!vector(v,16)))
      throw Error('关卡绑定矩阵与当前骨架不符');
    if(data.weight.some(([k,bones,w])=>!within(k,data.count)||!bones.length||bones.length>4||
      !bones.every(i=>within(i,n))||!vector(w,bones.length)||w.some(x=>x<0)||Math.abs(w.reduce((s,x)=>s+x,0)-1)>1e-5))
      throw Error('关卡权重与当前身体不符');
    if(data.position.some(([k,v])=>!within(k,data.count)||!vector(v,3)))
      throw Error('关卡顶点与当前身体不符');
  }
  const saved=[],skins=new Map();
  function restore(){
    for(const {mesh,geometry,skeleton} of saved){
      if(mesh.geometry!==geometry)mesh.geometry.dispose();
      mesh.geometry=geometry;mesh.skeleton=skeleton;
      mesh.boundingSphere=null;mesh.boundingBox=null;
    }
    for(const sk of skins.values())sk.dispose();
    saved.length=0;skins.clear();
  }
  try {
    for(const mesh of meshes){
      const {geometry,skeleton}=mesh;
      saved.push({mesh,geometry,skeleton});
      if(data.bind.length){
        if(!skins.has(skeleton)){
          const sk=skeleton.clone();
          sk.boneInverses=skeleton.boneInverses.slice();
          for(const [k,values] of data.bind)sk.boneInverses[k]=sk.boneInverses[k].clone().fromArray(values);
          skins.set(skeleton,sk);
        }
        mesh.skeleton=skins.get(skeleton);
      }
      if(data.weight.length||data.position.length){
        mesh.geometry=geometry.clone();
        const {position,skinWeight,skinIndex}=mesh.geometry.attributes;
        for(const [k,ids,weights] of data.weight){
          const js=ids.concat(0,0,0,0),ws=weights.concat(0,0,0,0);
          skinIndex.setXYZW(k,js[0],js[1],js[2],js[3]);
          skinWeight.setXYZW(k,ws[0],ws[1],ws[2],ws[3]);
        }
        for(const [k,v] of data.position)position.setXYZ(k,...v);
        mesh.geometry.boundingSphere=null;mesh.geometry.boundingBox=null;
      }
      mesh.boundingSphere=null;mesh.boundingBox=null;
    }
  }catch(e){restore();throw e;}
  return {restore,stats:{id,clip,parts:saved.length,weights:data.weight.length,positions:data.position.length,binds:data.bind.length}};
}
