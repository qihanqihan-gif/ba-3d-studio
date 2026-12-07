// Cache the top patches of static chairs in the stage's model coordinates.
// A single material primitive may hold several disconnected chairs at the same height.
function cross(a,b,x,z) {return (b.x-a.x)*(z-a.z)-(b.z-a.z)*(x-a.x);}
function hull(points) {
  const sorted=[...points].sort((a,b)=>a.x-b.x || a.z-b.z);
  function chain(input){const part=[];for(const p of input){
    while(part.length>1 && cross(part.at(-2),part.at(-1),p.x,p.z)<=1e-10)part.pop();
    part.push(p);
  }return part;}
  const lower=chain(sorted),upper=chain(sorted.reverse());lower.pop();upper.pop();
  return lower.concat(upper).map(p=>[p.x,p.z]);
}
function patches(mesh,world) {
  const geom=mesh.geometry,ind=geom.index,n=ind?.count??geom.attributes.position.count;
  const vertices=new Map(),edges=new Map(),parent=[],tris=[];
  function point(i){
    if(!vertices.has(i)){
      const p=world.worldToLocal(mesh.localToWorld(mesh.getVertexPosition(i,mesh.position.clone())));
      const id=[p.x,p.y,p.z].map(v=>Math.round(v*1e5)).join(",");
      vertices.set(i,{x:p.x,y:p.y,z:p.z,id});
    }
    return vertices.get(i);
  }
  function root(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;}
  for(let i=geom.drawRange.start;i+2<Math.min(n,geom.drawRange.start+geom.drawRange.count);i+=3){
    const tri=[0,1,2].map(k=>point(ind?ind.getX(i+k):i+k)),[a,b,c]=tri;
    const det=cross(a,b,c.x,c.z);
    if(Math.abs(det)<1e-8)continue;
    const sx=((b.y-a.y)*(c.z-a.z)-(c.y-a.y)*(b.z-a.z))/det;
    const sz=((b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y))/det;
    if(Math.hypot(sx,sz)>.48)continue;
    const j=tris.length;parent.push(j);tris.push({tri,det,sx,sz});
    for(let k=0;k<3;k++){
      const u=tri[k].id,v=tri[(k+1)%3].id,key=u<v?u+"|"+v:v+"|"+u;
      if(edges.has(key))parent[root(j)]=root(edges.get(key));else edges.set(key,j);
    }
  }
  const groups=new Map();
  for(let i=0;i<tris.length;i++){const id=root(i);if(!groups.has(id))groups.set(id,[]);groups.get(id).push(tris[i]);}
  const result=[];
  for(const faces of groups.values()){
    const area=faces.reduce((sum,f)=>sum+Math.abs(f.det)*.5,0);
    if(area<.008)continue;
    const ps=[...new Map(faces.flatMap(f=>f.tri.map(p=>[p.id,p]))).values()];
    result.push({outline:hull(ps),faces});
  }
  return result;
}
export function createSeatSurface(furniture,world) {
  let surfaces;
  function prepare(){
    world.updateWorldMatrix(true,false);furniture.updateWorldMatrix(true,true);furniture.updateMatrixWorld(true);
    const meshes=[];furniture.traverse(n=>{if(n.isMesh&&n.visible)meshes.push(n);});
    const tagged=meshes.filter(m=>m.userData.cafeFurnitureGeometry);
    surfaces=(tagged.length?tagged:meshes).flatMap(mesh=>patches(mesh,world));
  }
  return {locate(p){
    if(!surfaces)prepare();
    let selected=null,top=-Infinity;
    for(const surface of surfaces)for(const {tri,det,sx,sz} of surface.faces){
      if(!tri.every((a,i)=>cross(a,tri[(i+1)%3],p.x,p.z)*Math.sign(det)>=-1e-7))continue;
      const a=tri[0],y=a.y+sx*(p.x-a.x)+sz*(p.z-a.z);
      if(y<=p.y+.002 && y>top){top=y;selected=surface;}
    }
    return selected?{y:top,outline:selected.outline}:null;
  }};
}
