// Furniture sidecars use Unity Mouth codes. The library GLBs carry individual
// cropped tiles, while the prepared seat donors retain a complete NeutralMouth atlas.
export function createSeatFace({target,donor}) {
  const tiles=[];
  target.root.traverse(mesh=>{
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const key=[mesh.name,mesh.parent?.name,mesh.material.name].map(s=>String(s).match(/(?:^|_)mouth_(\d+)(?:$|_\d+$)/i)).find(Boolean);
    if (key && mesh.material.map) tiles.push({mesh,code:Number(key[1]),visible:mesh.visible,
      morph:mesh.morphTargetInfluences?.slice()});
  });
  if (!tiles.length) return {apply(){},dispose(){},mesh:null,inspect(){return {mode:"no-mouth",code:null};}};
  const neutral=tiles.find(t=>t.visible && (t.morph?.[0] ?? 0)<.99) || tiles[0];
  const atlas=donor.mouth?.tex;
  // Cropped GLBs kept the original fractional cell UVs, including the margins.
  // Taking their min/max as the whole tile would stretch the lip artwork.
  const template=neutral.mesh, fallback=atlas ? template.clone(false) : null;
  const texture=atlas?.clone();
  if (fallback) {
    texture.repeat.set(1/8,1/8);texture.center.set(0,0);texture.rotation=0;texture.needsUpdate=true;
    fallback.name="seat-event-mouth";fallback.material=template.material.clone();
    fallback.material.map=texture;fallback.material.needsUpdate=true;
    fallback.morphTargetInfluences=template.morphTargetInfluences?.slice();
    if (fallback.morphTargetInfluences?.length) fallback.morphTargetInfluences[0]=0;
    fallback.frustumCulled=false;fallback.visible=false;template.parent.add(fallback);
  }
  let active=neutral.mesh,code=null,mode="target-tile";
  return {
    apply(request){
      code=request;
      const tile=request==null ? neutral : tiles.find(t=>t.code===request);
      active=tile?.mesh || fallback || neutral.mesh;
      mode=tile ? "target-tile" : fallback ? "donor-atlas" : "target-neutral";
      for(const t of tiles) {
        t.mesh.visible=t.mesh===active;
        if(t.mesh.visible && t.mesh.morphTargetInfluences?.length) t.mesh.morphTargetInfluences[0]=0;
      }
      if(fallback) fallback.visible=active===fallback;
      if(fallback?.visible) {
        const col=code%100,row=7-Math.floor(code/100);
        if(!Number.isInteger(code)||col<0||col>7||row<0||row>7) throw Error("无效席位嘴型码 "+code);
        texture.offset.set(col/8,row/8);texture.updateMatrix();
      }
    },
    get mesh(){return active;},
    inspect(){return {code,mode,activeMesh:active.name,source:mode==="donor-atlas"?donor.id:target.id,
      uvCell:mode==="donor-atlas"?texture.offset.toArray().map(v=>v*8):null,
      visible:[...tiles.map(t=>t.mesh),fallback].filter(m=>m?.visible).map(m=>m.name)};},
    dispose(){fallback?.removeFromParent();fallback?.material.dispose();texture?.dispose();
      for(const t of tiles){t.mesh.visible=t.visible;if(t.morph) t.mesh.morphTargetInfluences.splice(0,t.morph.length,...t.morph);}}
  };
}
