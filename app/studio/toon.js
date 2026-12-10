import {presets, shadeGLSL} from './toon-presets.js';
import {DEFAULT_LIGHT_DIRECTION} from '/stage-lighting.js';

const kinds = ['body','hair','face','eyemouth','eyebrow','halo'];
const common = '#include <common>';
const project = '#include <project_vertex>';
const normal = '#include <defaultnormal_vertex>';
const opaque = '#include <opaque_fragment>';
const unconditionalNormal = '#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )';
const varyings = 'varying vec3 vMXNormal, vMXView, vMXPosition;';
const scalarDefaults = {
  _ShadowThreshold:.4, _LightSharpness:.03, _RimAreaMultiplier:10, _RimStrength:1,
  _GrayBrightness:1, _SpecPow:10, _SpecTopArea:.7, _SpecTopMultiplier:4, _SpecBotMultiplier:.1,
  _SpecTopLeveler:.3, _ShadowLightIntensity:10, _OutlineWidth:.05, _OutlineZCorrection:0,
};
const colorDefaults = {
  _Tint:[.9528302,.9349014,.7685564], _ShadowTint:[.8490566,.7651243,.6928622],
  _RimLight_Color:[.5,.5,.5], _CodeMultiplyColor:[1,1,1], _CodeAddColor:[0,0,0],
  _CodeAddRimColor:[0,0,0], _SpecDirMultiplier:[0,0,0], _ShadowLightDir:[1,1.5,0],
};
function profile(material) {
  const name=material.name.toLowerCase(), preset=presets[name];
  const family=preset?.family ?? (/eyebrow/.test(name)?'eyebrow':/mouth|eye/.test(name)?'eyemouth':
    /halo/.test(name)?'halo':/hair/.test(name)?'hair':/face/.test(name)?'face':'body');
  const branch=family==='eyebrow' && material.map ? 6 : kinds.indexOf(family);
  const sourceProfile=material.userData?.ani002SourceProfile;
  const floats={...scalarDefaults,_OutlineWidth:family==='face'?.03:.05,...preset?.floats,...sourceProfile?.floats};
  const colors={...colorDefaults,_OutlineColor:family==='face'?[.6603774,.3576152,0]:[0,0,0],...preset?.colors,...sourceProfile?.colors};
  // Wakamo's mask eyes use an untextured HDR effect material in the source.
  // The ordinary eye shader bypasses tone mapping and clips this tint to white.
  const preserveSource = name==='wakamo_original_eye' && !material.map && material.color
    && Math.max(material.color.r,material.color.g,material.color.b)>1;
  return {family, branch, floats, colors, preset:Boolean(preset), preserveSource};
}

function createSurface(source, p, mesh, lightDirection, redraw) {
  const mat=source.clone(), f=p.floats, c=p.colors;
  mat.toneMapped=false;
  if(p.family==='halo')mat.side=2; // Three.DoubleSide
  const vector=(v,mirror=false)=>mesh.position.clone().set(mirror?-v[0]:v[0],v[1],v[2]);
  const baseUniforms={
    mxTint:vector(c._Tint),mxShadow:vector(c._ShadowTint),mxShadowStrength:.4,
    mxRimColor:vector(c._RimLight_Color),mxMultiply:vector(c._CodeMultiplyColor),
    mxAdd:vector(c._CodeAddColor),mxAddRim:vector(c._CodeAddRimColor),
    mxSpecDirection:vector(c._SpecDirMultiplier,true),mxFaceLight:vector(c._ShadowLightDir,true),
    mxLight:lightDirection,mxThreshold:f._ShadowThreshold,
    mxSharpness:f._LightSharpness,mxRimPower:f._RimAreaMultiplier,mxRimStrength:f._RimStrength,
    mxGray:(source.userData?.ani002SourceProfile ? 1 : 1.18)*f._GrayBrightness,mxSpecPower:f._SpecPow,mxSpecArea:f._SpecTopArea,
    mxSpecTop:f._SpecTopMultiplier,mxSpecBottom:f._SpecBotMultiplier,mxSpecCap:f._SpecTopLeveler,
    mxFaceIntensity:f._ShadowLightIntensity,
  };

  const uniforms = [];
  const retained = [];
  for (const [key, slot] of [['mask','mxSourceMask'],['spec','mxSourceHairSpec']]) {
    const uri = source.userData?.ani002SourceMaps?.[key];
    if (!source.map || !uri?.startsWith('data:image/png;base64,')) continue;
    const image = new Image();
    const texture = source.map.clone();
    texture.source = new source.map.source.constructor(source.map.image);
    image.onload = () => {
      texture.image = image;
      texture.colorSpace = '';
      texture.needsUpdate = true;
      redraw();
    };
    image.src = uri;
    uniforms.push(slot);
    baseUniforms[slot] = texture;
    retained.push(texture);
  }
  if (retained.length) mat.addEventListener('dispose', () => {
    for (const tex of retained) tex.dispose();
  });
  const samplers = uniforms.map(id => 'uniform sampler2D ' + id + ';').join(' ');
  const lookup = id => uniforms.includes(id) ? 'texture2D(' + id + ',vMapUv)' : 'vec4(0.0)';
  mat.onBeforeCompile=(s,renderer)=>{
    source.onBeforeCompile.call(source,s,renderer);
    for(const [k,value] of Object.entries(baseUniforms))s.uniforms[k]={value};
    s.vertexShader=s.vertexShader.replace(unconditionalNormal,'#if 1')
      .replace(common,common+'\n'+varyings)
      .replace(normal,normal+'\nvMXNormal=inverseTransformDirection(transformedNormal,viewMatrix);')
      .replace(project,project+'\nvMXPosition=(modelMatrix*vec4(transformed,1.0)).xyz; vMXView=cameraPosition-vMXPosition;');
    // With just a self-contained GLB the archive supplies a zero mask and zero hair-spec sample.
    s.fragmentShader=s.fragmentShader.replace(common,common+'\n'+varyings+'\n'+samplers+'\n'+shadeGLSL)
      .replace(opaque,'outgoingLight=mxShade(diffuseColor.rgb,'+lookup('mxSourceMask')+','+lookup('mxSourceHairSpec')+',vMXNormal,vMXView,vMXPosition,'+p.branch+');\n'+opaque);
  };
  mat.customProgramCacheKey=()=>source.customProgramCacheKey()+'|ba-toon-v1|'+p.branch+'|'+samplers;
  return mat;
}

function makeOutline(mesh, sources, profiles) {
  if (!profiles.some((p,i)=>p.branch<3 && !sources[i].transparent))return null;
  const geometry=mesh.geometry;
  const alpha=['baAlpha','baalpha','_baalpha'].find(name=>geometry.hasAttribute(name));
  const materials=sources.map((source,i)=>{
    const p=profiles[i], material=source.clone();
    material.name='outline:'+source.name;material.side=1; // Three.BackSide
    material.visible=source.visible && !source.transparent && p.branch<3;
    material.depthWrite=true;material.toneMapped=false;material.map=null;
    material.onBeforeCompile=s=>{
      s.uniforms.mxOutlineWidth={value:p.floats._OutlineWidth*.5};
      s.uniforms.mxOutlineZ={value:p.floats._OutlineZCorrection};
      s.uniforms.mxOutlineColor={value:mesh.position.clone().fromArray(p.colors._OutlineColor)};
      s.vertexShader=s.vertexShader.replace(unconditionalNormal,'#if 1')
        .replace(common,common+'\nuniform float mxOutlineWidth, mxOutlineZ;\n'+(alpha?'attribute float '+alpha+';':''))
        .replace(project,'vec3 mxPos=(modelViewMatrix*vec4(transformed,1.0)).xyz;\n'+
          'float mxWidth=min('+(alpha??'1.0')+'*mxOutlineWidth*0.1*dot(mxPos,mxPos), mxOutlineWidth*0.1);\n'+
          'transformed+=objectNormal/max(1.0,length(objectNormal))*mxWidth+vec3(mxOutlineZ);\n'+project);
      s.fragmentShader=s.fragmentShader.replace(common,common+'\nuniform vec3 mxOutlineColor;')
        .replace(opaque,'outgoingLight=mxOutlineColor;\n'+opaque);
    };
    material.customProgramCacheKey=()=>'ba-outline-v1|'+(alpha??'uniform');
    return material;
  });
  const line=mesh.clone(false);
  line.name='viewer-outline';line.userData={viewerDerivedNode:true};line.geometry=geometry;
  line.material=Array.isArray(mesh.material)?materials:materials[0];
  line.position.set(0,0,0);line.quaternion.identity();line.scale.set(1,1,1);line.matrix.identity();
  line.matrixAutoUpdate=false;line.renderOrder=-1;line.frustumCulled=false;line.visible=true;
  line.morphTargetInfluences=mesh.morphTargetInfluences;line.morphTargetDictionary=mesh.morphTargetDictionary;
  if(mesh.isSkinnedMesh){
    line.skeleton=mesh.skeleton;
    line.onBeforeRender=()=>line.bindMatrixInverse.copy(mesh.bindMatrixInverse);
  }
  mesh.add(line);
  return {line,materials};
}

export function createToon(scene, direction=DEFAULT_LIGHT_DIRECTION) {
  const lightDirection=scene.model.position.clone().fromArray(direction).normalize();
  const meshes=[];
  const collect=n=>{if(n.isMesh && n.name!=='viewer-outline')meshes.push(n);};
  scene.model.traverse(collect);
  // Borrowed props and halos are siblings of the visible model, in stage coordinates.
  for(const n of scene.target.children)if(n.name.startsWith('borrowed-'))n.traverse(collect);
  const saved=[],lines=[],newMaterials=new Map(),families=Array(7).fill(0),namedPresets=new Set();
  function dispose() {
    for(const {line,materials} of lines){line.removeFromParent();for(const m of materials)m.dispose();}
    for(const [mesh,original] of saved)mesh.material=original;
    for(const m of newMaterials.values())m.dispose();
  }
  try{
    for(const mesh of meshes){
      const original=mesh.material, sources=Array.isArray(original)?original:[original];
      if(!mesh.geometry?.hasAttribute('normal')||sources.some(m=>!m?.isMaterial))continue;
      const profiles=sources.map(profile);
      const next=sources.map((m,i)=>{
        const p=profiles[i];families[p.branch]++;if(p.preset)namedPresets.add(m.name);
        if(p.preserveSource)return m;
        if(!newMaterials.has(m))newMaterials.set(m,createSurface(m,p,mesh,lightDirection,()=>scene.queueRender?.()));
        return newMaterials.get(m);
      });
      const line=makeOutline(mesh,sources,profiles);
      if(line)lines.push(line);
      saved.push([mesh,original]);mesh.material=Array.isArray(original)?next:next[0];
    }
  }catch(e){dispose();throw e;}
  const stats={meshCount:saved.length,outlineMeshes:lines.length,families,matchedPresets:[...namedPresets]};
  return {
    inspect:()=>({...stats,lightDirection:lightDirection.toArray()}),
    setLightDirection:direction=>lightDirection.fromArray(direction).normalize(),
    dispose,
  };
}
