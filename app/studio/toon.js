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
function profile(material,style) {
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
  const neutral=style!=='legacy';
  if(neutral && !sourceProfile) {
    // Preview defaults for GLBs without source masks. Never replace authored
    // palette parameters with one specific character's material settings.
    if (!preset) {
      colors._Tint=[1,1,1];
      colors._ShadowTint=family==='face'?[1,.77,.77]:
        family==='hair'?[.70,.69,.83]:[.76,.78,.90];
      floats._ShadowThreshold=family==='face' ? .7 : family==='hair' ? .48 : .39;
      floats._LightSharpness=.07;
    }
    floats._RimStrength=Math.min(floats._RimStrength,.12);
    floats._RimAreaMultiplier=Math.max(floats._RimAreaMultiplier,6);
  }
  return {family, branch, floats, colors, preset:Boolean(preset), preserveSource, neutral};
}

function createSurface(source, p, mesh, lightDirection, redraw, tune) {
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
    mxGray:(p.neutral || source.userData?.ani002SourceProfile ? 1 : 1.18)*f._GrayBrightness,mxSpecPower:f._SpecPow,mxSpecArea:f._SpecTopArea,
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
    Object.assign(s.uniforms,tune);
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

function makeOutline(mesh, sources, profiles, tune) {
  if (!profiles.some((p,i)=>p.branch<3 && !sources[i].transparent))return null;
  const geometry=mesh.geometry;
  const alpha=['baAlpha','baalpha','_baalpha'].find(name=>geometry.hasAttribute(name));
  const materials=sources.map((source,i)=>{
    const p=profiles[i], material=source.clone();
    material.name='outline:'+source.name;material.side=1; // Three.BackSide
    material.visible=source.visible && !source.transparent && p.branch<3;
    material.depthWrite=true;material.toneMapped=false;
    const localInk=p.neutral && !source.userData?.ani002SourceProfile;
    if(!localInk)material.map=null;
    material.onBeforeCompile=s=>{
      s.uniforms.mxOutlineWidth={value:p.floats._OutlineWidth*(localInk ? .38 : .5)};
      s.uniforms.mxInkScale=tune.mxInkScale;
      s.uniforms.mxOutlineZ={value:p.floats._OutlineZCorrection};
      s.uniforms.mxOutlineColor={value:mesh.position.clone().fromArray(p.colors._OutlineColor)};
      s.vertexShader=s.vertexShader.replace(unconditionalNormal,'#if 1')
        .replace(common,common+'\nuniform float mxOutlineWidth, mxOutlineZ, mxInkScale;\n'+(alpha?'attribute float '+alpha+';':''))
        .replace(project,'vec3 mxPos=(modelViewMatrix*vec4(transformed,1.0)).xyz;\n'+
          'float mxWidth=min('+(alpha??'1.0')+'*mxOutlineWidth*0.1*dot(mxPos,mxPos), mxOutlineWidth*0.1);\n'+
          'transformed+=objectNormal/max(1.0,length(objectNormal))*mxWidth*mxInkScale+vec3(mxOutlineZ);\n'+project);
      // Use the local linear base color to keep ink related to the surface.
      const ink=localInk
        ? (p.family==='face'?'diffuseColor.rgb*vec3(.66,.48,.48)':'diffuseColor.rgb*vec3(.38,.36,.42)')
        : 'mxOutlineColor';
      s.fragmentShader=s.fragmentShader.replace(common,common+'\nuniform vec3 mxOutlineColor;')
        .replace(opaque,'outgoingLight='+ink+';\n'+opaque);
    };
    material.customProgramCacheKey=()=>'ba-outline-v2|'+(alpha??'uniform')+'|'+(localInk?p.branch:'legacy');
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

// Keep identical WebGL programs alive while a new clip binds the same actor.
// Scene and outline changes are immediate. Only the old materials wait for a draw.
function releaseAfterDraw(materials) {
  let frame, timer, released=false;
  function release() {
    if(released)return;
    released=true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    for(const material of materials)material.dispose();
  }
  frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(release);});
  timer=setTimeout(release,500);
}

export function createToon(scene, direction=DEFAULT_LIGHT_DIRECTION, style='legacy', tone) {
  const lightDirection=scene.model.position.clone().fromArray(direction).normalize();
  // One set of uniforms per actor. Scrubbing a slider never rebuilds a material.
  const tune={mxGrade:{value:lightDirection.clone()},mxShadowStrength:{value:.4},
    mxRimScale:{value:1},mxHairBoost:{value:0},mxInkScale:{value:1}};
  let adjustments;
  function setTone(input={}) {
    const read=(key,def,min=0,max=200)=>Number.isFinite(input[key])?
      Math.min(max,Math.max(min,input[key])):def;
    adjustments={temperature:read('temperature',0,-100,100),shadow:read('shadow',100),
      rim:read('rim',100),hair:read('hair',0,0,100),outline:read('outline',100,20)};
    const temp=adjustments.temperature/100;
    tune.mxGrade.value.set(1+.16*temp,1-.025*Math.abs(temp),1-.22*temp);
    tune.mxShadowStrength.value=.4*(adjustments.shadow/100);
    tune.mxRimScale.value=adjustments.rim/100;
    tune.mxHairBoost.value=adjustments.hair/100;
    tune.mxInkScale.value=adjustments.outline/100;
  }
  setTone(tone);
  const meshes=[];
  const collect=n=>{if(n.isMesh && n.name!=='viewer-outline')meshes.push(n);};
  scene.model.traverse(collect);
  // Borrowed props and halos are siblings of the visible model, in stage coordinates.
  for(const n of scene.target.children)if(n.name.startsWith('borrowed-'))n.traverse(collect);
  const saved=[],lines=[],newMaterials=new Map(),families=Array(7).fill(0),namedPresets=new Set();
  function dispose(bridgeFrame=false) {
    for(const {line} of lines)line.removeFromParent();
    for(const [mesh,original] of saved)mesh.material=original;
    const retired=[...newMaterials.values(),...lines.flatMap(l=>l.materials)];
    if(bridgeFrame) releaseAfterDraw(retired);
    else for(const m of retired)m.dispose();
  }
  try{
    for(const mesh of meshes){
      const original=mesh.material, sources=Array.isArray(original)?original:[original];
      if(!mesh.geometry?.hasAttribute('normal')||sources.some(m=>!m?.isMaterial))continue;
      const profiles=sources.map(source=>profile(source,style));
      const next=sources.map((m,i)=>{
        const p=profiles[i];families[p.branch]++;if(p.preset)namedPresets.add(m.name);
        if(p.preserveSource)return m;
        if(!newMaterials.has(m))newMaterials.set(m,createSurface(m,p,mesh,lightDirection,()=>scene.queueRender?.(),tune));
        return newMaterials.get(m);
      });
      const line=style==='clean'?null:makeOutline(mesh,sources,profiles,tune);
      if(line)lines.push(line);
      saved.push([mesh,original]);mesh.material=Array.isArray(original)?next:next[0];
    }
  }catch(e){dispose();throw e;}
  const stats={style,meshCount:saved.length,outlineMeshes:lines.length,families,matchedPresets:[...namedPresets]};
  return {
    style,
    inspect:()=>({...stats,tone:{...adjustments},lightDirection:lightDirection.toArray()}),
    setLightDirection(direction,tone){lightDirection.fromArray(direction).normalize();setTone(tone);},
    dispose,
  };
}
