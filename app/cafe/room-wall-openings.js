// The imported pool has a room-facing frame and a recessed chamber. Its
// original Hole is a rectangular vertical quad. Clip the room wall and use
// the same aperture for the chamber and picking, without requiring stencil.
const insideOpening=(y,z)=>y>-1.7 && y<2.270001 && Math.abs(z)<2;
const apertureDepth=.34;
const aperturePlane=-.05;
const apertureGLSL=`
bool insideCafeOpening(vec2 yz) {
  return yz.x > -1.7 && yz.x < 2.270001 && abs(yz.y) < 2.0;
}
`;

function addMask(source,matrices,mode){
  const material=source.clone();
  const previous=source.onBeforeCompile;
  const key=source.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'|cafe-opening:'+mode+':'+matrices.length;
  material.onBeforeCompile=function(shader,renderer) {
    previous.call(this,shader,renderer);
    shader.uniforms.cafeWorldToOpening={value:matrices};
    shader.vertexShader='varying vec3 cafeWorldPoint;\n'+shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n cafeWorldPoint=(modelMatrix * vec4(transformed,1.0)).xyz;');
    const clip=mode==='wall' ? `
      for(int i=0; i<${matrices.length}; ++i) {
        vec3 p=(cafeWorldToOpening[i]*vec4(cafeWorldPoint,1.0)).xyz;
        mat4 transform=cafeWorldToOpening[i];
        float inverseScale=length(vec3(transform[0].x,transform[1].x,transform[2].x));
        if(abs(p.x)<${apertureDepth}*inverseScale && insideCafeOpening(p.yz))discard;
      }` : `
      vec3 p=(cafeWorldToOpening[0]*vec4(cafeWorldPoint,1.0)).xyz;
      if(p.x>0.002){
        vec3 eye=(cafeWorldToOpening[0]*vec4(cameraPosition,1.0)).xyz;
        if(eye.x>=${aperturePlane} || !insideCafeOpening(mix(eye.yz,p.yz,(${aperturePlane}-eye.x)/(p.x-eye.x))))discard;
      }`;
    shader.fragmentShader='varying vec3 cafeWorldPoint;\nuniform mat4 cafeWorldToOpening['+matrices.length+'];\n'+
      apertureGLSL+shader.fragmentShader.replace('void main() {','void main() {\n'+clip);
  };
  return material;
}

function maskMeshes(nodes,portals,mode){
  const matrices=portals.map(portal=>portal.inverse);
  const variants=new Map();
  const states=new Map();
  function variant(source){
    if(!variants.has(source))variants.set(source,addMask(source,matrices,mode));
    return variants.get(source);
  }
  const update=()=>portals.forEach(portal=>portal.updateInverse());
  for(const node of nodes){
    const {material,onBeforeRender}=node;
    states.set(node,{material,onBeforeRender});
    node.material=Array.isArray(material)?material.map(variant):variant(material);
    node.onBeforeRender=function(...args){
      onBeforeRender.apply(this,args);
      update();
    };
  }
  return () => {
    for(const [node,{material,onBeforeRender}] of states){node.material=material;node.onBeforeRender=onBeforeRender;}
    variants.forEach(value=>value.dispose());
  };
}

export function createRoomWallOpenings(room){
  const walls=new Set(), chambers=new WeakMap();
  for(const node of room.children){
    if(/^(back|side)_\d+$/.test(node.name) || /^wall_shell_(back|side)$/.test(node.name) ||
       node.name==='corner') node.userData.cafeWallSurface=true;
  }
  let active=[],unmaskWalls;
  function refresh(items){
    const next=[...items].filter(item=>item.wallOpening&&!item.row.hidden).map(item=>item.wallOpening);
    unmaskWalls?.();
    unmaskWalls=null;
    walls.clear();
    active=next;
    if(!active.length)return;
    for(const top of room.children){
      if(top.userData.cafeWallSurface)top.traverseVisible(node=>{if(node.isMesh&&node.material)walls.add(node);});
    }
    unmaskWalls=maskMeshes(walls,active,'wall');
  }
  function attach(root){
    const world=root.matrixWorld.clone();
    const inverse=world.clone().invert();
    const opening={root,inverse,updateInverse(){
      if(!world.equals(root.matrixWorld))inverse.copy(world.copy(root.matrixWorld)).invert();
    }};
    const nodes=[];
    root.traverse(node=>{
      if(!node.isMesh||!node.material)return;
      nodes.push(node);
      chambers.set(node,opening);
    });
    const unmask=maskMeshes(nodes,[opening],'chamber');
    opening.dispose=()=>{
      unmask();
      nodes.forEach(node=>chambers.delete(node));
    };
    return opening;
  }
  const point=room.position.clone(),eye=room.position.clone();
  function visibleHit(hit,raycaster){
    if(walls.has(hit.object)){
      for(const opening of active){
        opening.root.worldToLocal(point.copy(hit.point));
        opening.updateInverse();
        const m=opening.inverse.elements;
        const inverseScale=Math.hypot(m[0],m[4],m[8]);
        if(Math.abs(point.x)<apertureDepth*inverseScale && insideOpening(point.y,point.z))return false;
      }
    }
    const chamber=chambers.get(hit.object);
    if(!chamber)return true;
    chamber.root.worldToLocal(point.copy(hit.point));
    if(point.x<=.002)return true;
    chamber.root.worldToLocal(eye.copy(raycaster.ray.origin));
    if(eye.x>=-.002)return false;
    const fraction=-eye.x/(point.x-eye.x);
    return insideOpening(eye.y+(point.y-eye.y)*fraction,eye.z+(point.z-eye.z)*fraction);
  }
  return {refresh,attach,visibleHit};
}
