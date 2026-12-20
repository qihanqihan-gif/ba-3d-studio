// Isolate UV changes to this mouth primitive and this actor instance.
// The R25.03 tile codes use column + row * 100, counted from the bottom.
export function fieldFace58(root, meta) {
  const face=meta?.source58 && meta.face58;
  if (!face) return null;
  const hits=[];
  root.traverse(m=>{
    if(m.isMesh && m.material?.name==='FieldMouth' && m.name!=='viewer-outline') hits.push(m);
  });
  if(hits.length!==1) throw Error('关卡嘴部材质与登记不一致');
  const mesh=hits[0], original=mesh.geometry, geom=original.clone();
  const ids=[...new Set(geom.index.array)], uv=geom.attributes.uv, ref=original.attributes.uv;
  if(ids.length!==face.vertices || !uv || !ref) { geom.dispose(); throw Error('关卡嘴部顶点与登记不一致'); }
  mesh.geometry=geom;
  let code=null,closed=false;
  const view={
    get current(){return code},
    sample(index,time) {
      if(closed)return;
      let next=face.default;
      for(const [sec,val] of meta.clips[index]?.mouth||[]){
        if(sec>time+1e-6)break;
        next=val;
      }
      if(!Number.isInteger(next)||next<0||next%100>=face.cols||Math.floor(next/100)>=face.rows)next=face.default;
      if(next===code)return;
      code=next;
      const u=(code%100)/face.cols,v=(face.rows-1-Math.floor(code/100))/face.rows;
      for(const i of ids)uv.setXY(i,ref.getX(i)+u,ref.getY(i)+v);
      uv.needsUpdate=true;
    },
    restore(){
      if(closed)return;
      closed=true;
      if(mesh.geometry===geom)mesh.geometry=original;
      geom.dispose();
    }
  };
  view.sample(-1,0);
  return view;
}

// Multi-layer performance rigs whose renderer enable events are absent from
// the supplied clips. Use a complete structural signature and only ever
// suppress the redundant overlay meshes on this loaded instance.
export function performanceLayers(root, clips) {
  if (!clips.some(c=>/_AroPla_Cacha_02_Idle$/i.test(c.name))) return null;
  const meshes=[];
  root.traverse(o=>{if(o.isMesh)meshes.push(o)});
  const layers=meshes.filter(m=>/_Face(?:Base|Emo\d+)(?:_\d+)?$/i.test(m.name));
  if (!meshes.some(m=>/_Face$/i.test(m.name)) || !meshes.some(m=>/_Eye(?:\d+_Mesh)?$/i.test(m.name)) ||
      !layers.some(m=>/_FaceBase$/i.test(m.name)) || !layers.some(m=>/_FaceEmo/i.test(m.name)) ||
      layers.some(m=>m.morphTargetInfluences?.length) ||
      clips.some(c=>c.tracks.some(t=>/Face(?:Emo|Base).*\.visible$/i.test(t.name)))) return null;
  const props=meshes.filter(m=>/_(?:Tablet_\d+|Sack|Umbrella)$/i.test(m.name));
  const original=new Map([...layers,...props].map(m=>[m,m.visible]));
  return clip=>{
    for(const m of layers)m.visible=false;
    for(const m of props) {
      const own=/_AroPla_(?:Cacha_01|Gacha_01|Sack)/i.test(clip||'') || /_Sack_/i.test(clip||'');
      const relevant=/_Tablet_/i.test(m.name) ? own && !/Sack/i.test(clip) &&
        (/_0?10$/i.test(m.name)===/_10$/i.test(clip)) : own;
      m.visible=original.get(m) && relevant;
    }
  };
}
