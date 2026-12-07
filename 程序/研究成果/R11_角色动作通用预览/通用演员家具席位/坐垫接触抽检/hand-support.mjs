// Geometry in the single-seat stage's coordinates (metres). Research probe for hands
// resting on upward-facing surfaces. The winding test accounts for reflected parents.
const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,"");
const sides=["L","R"];
function drawn(mesh,visit){
  const g=mesh.geometry,p=g?.attributes?.position;
  if(!p)return;
  const start=g.drawRange.start,end=Math.min(g.index?.count??p.count,start+g.drawRange.count);
  const groups=Array.isArray(mesh.material)?g.groups:[{start,count:end-start,materialIndex:0}];
  for(const group of groups){
    const mat=Array.isArray(mesh.material)?mesh.material[group.materialIndex]:mesh.material;
    if(!mat?.visible||/(?:^|[_ .-])(?:ol|outline)(?:$|[_ .-])/i.test(mat.name))continue;
    visit(g,mat,Math.max(start,group.start),Math.min(end,group.start+group.count));
  }
}
export function handsOf(actor){
  const bones=new Map();
  actor.getObjectByName("bone_root")?.traverse(b=>{if(b.isBone&&!bones.has(norm(b.name)))bones.set(norm(b.name),b);});
  return Object.fromEntries(sides.map(side=>{
    const prefix="bip001"+side.toLowerCase(),wrist=bones.get(prefix+"hand"),points=[],seen=new Set();
    actor.traverseVisible(mesh=>{if(!mesh.isSkinnedMesh||!wrist)return;
      drawn(mesh,(g,mat,start,end)=>{
        if(!/(?:^|[_ .-])(?:body|skin|hand|glove)(?:[_ .-]?\d+)?$/i.test(mat.name))return;
        const a=g.attributes,types=mesh.skeleton.bones.map(b=>{
          for(let n=b;n;n=n.parent)if(n===wrist)return b===wrist?"palm":"finger";
          return null;
        });
        for(let j=start;j<end;j++){
          const i=g.index?g.index.getX(j):j;let palm=0,finger=0;
          for(let k=0;k<a.skinWeight.itemSize;k++){
            const typ=types[a.skinIndex.getComponent(i,k)],wt=a.skinWeight.getComponent(i,k);
            if(typ==="palm")palm+=wt;else if(typ==="finger")finger+=wt;
          }
          if(palm+finger<.65)continue;
          const p=mesh.position.clone().fromBufferAttribute(a.position,i);
          const key=mesh.uuid+"/"+p.toArray().map(v=>Math.round(v*1e6)).join("/");
          if(!seen.has(key)){seen.add(key);points.push({mesh,i,part:finger>palm?"finger":"palm"});}
        }
      });
    });
    return [side,{wrist,upper:bones.get(prefix+"upperarm"),lower:bones.get(prefix+"forearm"),points}];
  }));
}
export function surfacesOf(furniture,frame){
  const faces=[],cell=.075,index=new Map();
  furniture.traverseVisible(mesh=>{
    if(!mesh.isMesh||!mesh.userData.cafeFurnitureGeometry)return;
    const sign=Math.sign(mesh.matrixWorld.determinant()*frame.matrixWorld.determinant());
    drawn(mesh,(g,mat,start,end)=>{
      const positions=new Map(),point=i=>{
        if(!positions.has(i))positions.set(i,frame.worldToLocal(mesh.localToWorld(mesh.getVertexPosition(i,mesh.position.clone()))));
        return positions.get(i);
      };
      for(let j=start;j+2<end;j+=3){
        const [a,b,c]=[0,1,2].map(k=>point(g.index?g.index.getX(j+k):j+k));
        const u=b.clone().sub(a),v=c.clone().sub(a),n=u.clone().cross(v);
        if(n.lengthSq()<1e-16||n.y*sign/n.length()<.78)continue;
        const id=faces.length,f={a,b,c,det:u.x*v.z-u.z*v.x,mesh:mesh.name,mat:mat.name,
          sx:-n.x/n.y,sz:-n.z/n.y};faces.push(f);
        for(let x=Math.floor(Math.min(a.x,b.x,c.x)/cell);x<=Math.floor(Math.max(a.x,b.x,c.x)/cell);x++)
          for(let z=Math.floor(Math.min(a.z,b.z,c.z)/cell);z<=Math.floor(Math.max(a.z,b.z,c.z)/cell);z++){
            const k=x+","+z; if(!index.has(k))index.set(k,[]);index.get(k).push(id);
          }
      }
    });
  });
  const locate=p=>{
    const out=[];
    for(const i of index.get(Math.floor(p.x/cell)+","+Math.floor(p.z/cell))??[]){
      const {a,b,c,det,mesh,mat,sx,sz}=faces[i],x=p.x-a.x,z=p.z-a.z;
      const u=(x*(c.z-a.z)-z*(c.x-a.x))/det,v=((b.x-a.x)*z-(b.z-a.z)*x)/det;
      if(u<-.00001||v<-.00001||u+v>1.00001)continue;
      const y=a.y+sx*x+sz*z,d=p.y-y;
      if(Math.abs(d)<.065)out.push({d,y,mesh,mat,sx,sz});
    }
    return out;
  };
  // Continuous clearance near a finite edge. Inside a triangle use its real
  // height. Just outside, let the support taper with horizontal distance.
  locate.edgeClearance=(p,ref,radius)=>{
    let lowest=Infinity;
    const visited=new Set();
    for(let x=Math.floor((p.x-radius)/cell);x<=Math.floor((p.x+radius)/cell);x++)
      for(let z=Math.floor((p.z-radius)/cell);z<=Math.floor((p.z+radius)/cell);z++)
        for(const i of index.get(x+","+z)??[]){
          if(visited.has(i))continue;visited.add(i);
          const f=faces[i];
          if(f.mesh!==ref.mesh||f.mat!==ref.mat)continue;
          const {a,b,c,det,sx,sz}=f,dx=p.x-a.x,dz=p.z-a.z;
          const u=(dx*(c.z-a.z)-dz*(c.x-a.x))/det,v=((b.x-a.x)*dz-(b.z-a.z)*dx)/det;
          let px=p.x,pz=p.z,dist=0;
          if(u<0||v<0||u+v>1){
            dist=Infinity;
            for(const [start,end] of [[a,b],[b,c],[c,a]]){
              const ex=end.x-start.x,ez=end.z-start.z;
              const t=Math.min(1,Math.max(0,((p.x-start.x)*ex+(p.z-start.z)*ez)/(ex*ex+ez*ez)));
              const hx=start.x+ex*t,hz=start.z+ez*t,dd=Math.hypot(p.x-hx,p.z-hz);
              if(dd<dist){dist=dd;px=hx;pz=hz;}
            }
            if(dist>=radius)continue;
          }
          const y=a.y+sx*(px-a.x)+sz*(pz-a.z);
          if(Math.abs(y-ref.y)<.014)lowest=Math.min(lowest,p.y-y+dist);
        }
    return lowest;
  };
  return locate;
}
const med=a=>{const b=[...a].sort((x,y)=>x-y);return b.length?(b[(b.length-1)>>1]+b[b.length>>1])/2:null;};
export function readHand(hand,frame){
  return hand.points.map(({mesh,i,part})=>({p:frame.worldToLocal(mesh.localToWorld(mesh.getVertexPosition(i,mesh.position.clone()))),part}));
}
export function contact(points,surfaces,ref){
  const groups=new Map();
  for(const [i,{p,part}] of points.entries()){
    const candidates=surfaces(p).filter(h=>!ref||(h.mesh===ref.mesh&&h.mat===ref.mat&&Math.abs(h.y-ref.y)<.025&&Math.hypot(p.x-ref.x,p.z-ref.z)<.13));
    const hit=candidates.sort((a,b)=>Math.abs(a.d)-Math.abs(b.d))[0];
    if(!hit)continue;
    const key=hit.mesh+"|"+hit.mat;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push({...hit,i,part,x:p.x,z:p.z});
  }
  let winner=null,winningHits=null,bestCount=-1,bestDistance=Infinity;
  for(const hits of groups.values()){
    // Rank the finite patches first. Only the winner needs sorted witnesses and medians.
    for(const seed of hits){
      let count=0,closest=Infinity;
      for(const h of hits){
        if(Math.abs(h.y-seed.y)>=.014||Math.hypot(h.x-seed.x,h.z-seed.z)>=.085)continue;
        const d=Math.abs(h.d);
        if(d<=.008)count++;
        closest=Math.min(closest,d);
      }
      if(count>bestCount||(count===bestCount&&closest<bestDistance)){
        winner=seed;winningHits=hits;bestCount=count;bestDistance=closest;
      }
    }
  }
  if(!winner)return null;
  const near=winningHits.filter(h=>Math.abs(h.y-winner.y)<.014&&Math.hypot(h.x-winner.x,h.z-winner.z)<.085);
  const band=near.filter(h=>Math.abs(h.d)<=.008);
  const close=near.slice().sort((a,b)=>Math.abs(a.d)-Math.abs(b.d)).slice(0,8);
  const patch=band.length?band:close;
  const spread=band.length?Math.max(...band.map(h=>Math.hypot(h.x-band[0].x,h.z-band[0].z))):0;
  return {mesh:winner.mesh,mat:winner.mat,y:med(patch.map(h=>h.y)),x:med(patch.map(h=>h.x)),z:med(patch.map(h=>h.z)),within:band.length,spread,coverage:near.length,
    gap:med(close.map(h=>h.d)),closest:bestDistance,parts:[...new Set(band.map(h=>h.part))],witnesses:close.map(h=>({i:h.i,part:h.part,gap:h.d,sx:h.sx,sz:h.sz}))};
}
export function supported(hit){return !!hit&&hit.within>=4&&hit.spread>=.009&&hit.closest<=.004;}
export function change(points,base,witnesses){
  const dy=[],all=[],signed=[];
  for(const {i,gap,sx,sz} of witnesses){
    const a=base[i].p,b=points[i].p;
    dy.push(b.y-a.y);all.push(b.distanceTo(a));
    if(Number.isFinite(gap))signed.push(gap+b.y-a.y-sx*(b.x-a.x)-sz*(b.z-a.z));
  }
  return {medianY:med(dy),maxDisplacement:all.length?Math.max(...all):null,signedGap:med(signed)};
}
