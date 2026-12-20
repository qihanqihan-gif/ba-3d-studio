// Preview only. Keep geometry, skinning, serialized assets and playback time untouched.
const patched = new WeakSet();
const handles = new WeakMap();

export function groundPreview(root, enabled) {
  let state = handles.get(root);
  if (!state) {
    state = { inverse:{value:root.matrixWorld.clone()}, active:{value:0} };
    handles.set(root,state);
  }
  state.active.value = enabled ? 1 : 0;
  root.traverse(mesh=>{
    if (!mesh.isMesh) return;
    if (!patched.has(mesh)) {
      patched.add(mesh);
      const render = mesh.onBeforeRender;
      mesh.onBeforeRender = function(...args){
        render.call(this,...args);
        state.inverse.value.copy(root.matrixWorld).invert();
      };
    }
    for (const mat of Array.isArray(mesh.material)?mesh.material:[mesh.material]) {
      if (!mat || patched.has(mat)) continue;
      patched.add(mat);
      const previous=mat.onBeforeCompile, key=mat.customProgramCacheKey();
      mat.onBeforeCompile = function(shader,renderer) {
        previous.call(this,shader,renderer);
        if(shader.uniforms.ani43ToRoot) return; // A stylized pass may already call its base hook.
        shader.uniforms.ani43ToRoot=state.inverse;
        shader.uniforms.ani43Ground=state.active;
        const project='#include <project_vertex>';
        shader.vertexShader='uniform mat4 ani43ToRoot; varying float ani43Height;\n'+
          shader.vertexShader.replace(project, project+'\nani43Height=(ani43ToRoot * modelMatrix * vec4(transformed,1.0)).y;');
        shader.fragmentShader='uniform float ani43Ground; varying float ani43Height;\n'+
          shader.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, '$&\nif(ani43Ground>0.5 && ani43Height < -0.0001) discard;\n');
      };
      mat.customProgramCacheKey=()=>key+'|43-ground-v1';
      mat.needsUpdate=true;
    }
  });
}

export function previewText(meta, ground, index) {
  if(!meta) return '';
  if(meta.source58 && meta.clips?.[index]?.previewNote)return meta.clips[index].previewNote;
  if(meta.note) return meta.note;
  const variant=meta.key.endsWith('_Colour');
  const finish=variant?'动作可播放，色彩材质为静态近似。':'';
  if(meta.group==='G10') return (ground?'隐藏模型原点以下的部分。':'显示完整底座。')+'透明层为近似效果。'+finish;
  const weapon={G07:'Missile · 导弹发射器',G08:'Vulcan · 双侧机炮'}[meta.group];
  return weapon ? weapon+'。'+finish : finish;
}

// The source appearance can be shared, while each take selects its own material slots.
export function previewParts(root,meta,index){
  if(!meta?.partMaterials || !root)return;
  const active=meta.clips[index]?.parts||[];
  root.traverse(node=>{
    if(!node.isMesh)return;
    const mats=Array.isArray(node.material)?node.material:[node.material];
    for(const m of mats){
      const slot=meta.partMaterials.indexOf(m?.name);
      if(slot>=0)m.visible=active.includes(slot);
    }
  });
}
