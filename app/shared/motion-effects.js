import {readGlobal} from './global-settings.js';

const shimikoShade = {
  type:'materialShade', duration:.5, fadeIn:.25,
  materials:/^CH0327_(Face|Eyebrow|EyeMouth)$/i,
  axis:'z', ramp:[0.722,0.797], tint:[0.12,0.16,0.24],
};
const actors = new Map([['local-502d0537036df6f4fa44ace4', new Map([
  ['Victory_Start_Interaction', {...shimikoShade,start:1.2}],
  ['Victory_Start', {...shimikoShade,start:1.6}],
])]]);

let enabled = readGlobal().motionEffects === true;
const active = new Set();

window.addEventListener('ani002:global-applied', ({detail}) => {
  if (typeof detail?.motionEffects !== 'boolean' || enabled === detail.motionEffects) return;
  enabled = detail.motionEffects;
  for (const refresh of active) refresh();
});
window.dispatchEvent(new Event('ani002:global-ready'));

// Runtime-only multiply shade. The original clip supplies timing; the target
// mesh's unposed height keeps the gradient attached while the head moves.
function materialShade(model, {materials, axis, ramp, tint}) {
  const fits = material => materials.test(material?.name ?? '');
  const cacheKey = '|ani-motion-shade-v1|' + [axis,...ramp,...tint].join('|');
  const [low,high] = ramp.map(value=>value.toFixed(5));
  const color = tint.map(value=>value.toFixed(5)).join(',');
  const meshes = [];
  const variants = new Map();
  const strength = {value:0};
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (materials.some(fits)) meshes.push(mesh);
  });
  const installed = [];
  function variant(source) {
    if (variants.has(source)) return variants.get(source);
    const material = source.clone();
    material.onBeforeCompile = (shader, renderer) => {
      source.onBeforeCompile.call(source, shader, renderer);
      shader.uniforms.aniMotionShade = strength;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vAniMotionHeight;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAniMotionHeight = position.' + axis + ';');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vAniMotionHeight;\nuniform float aniMotionShade;')
        .replace('#include <opaque_fragment>',
          'float shade = smoothstep(' + low + ', ' + high + ', vAniMotionHeight) * aniMotionShade;\n' +
          'outgoingLight *= mix(vec3(1.0), vec3(' + color + '), shade);\n#include <opaque_fragment>');
    };
    material.customProgramCacheKey = () => source.customProgramCacheKey() + cacheKey;
    variants.set(source,material);
    return material;
  }
  function set(value) {
    const previous = strength.value;
    if (value === previous) return false;
    strength.value = value;
    if (!value) {
      for (const {mesh,source,next} of installed.splice(0)) {
        if (mesh.material === next) mesh.material = source;
      }
    } else if (!previous) {
      for (const mesh of meshes) {
        const source = mesh.material;
        const next = Array.isArray(source) ? source.map(m => fits(m) ? variant(m) : m) : variant(source);
        mesh.material = next;
        installed.push({mesh,source,next});
      }
    }
    return installed.length > 0 || Boolean(previous && meshes.length);
  }
  return {
    set,
    dispose() {
      set(0);
      for (const material of variants.values()) material.dispose();
      variants.clear();
    },
  };
}

const effectTypes = {materialShade};

export function createMotionEffects({model, sourceId, targetId, clips, redraw}) {
  const cues = actors.get(sourceId?.replace(/^r11:/,''));
  if (!cues || targetId?.replace(/^r11:/,'') !== sourceId?.replace(/^r11:/,'') ||
      !clips.some(clip => cues.has(clip))) return null;
  const renderers = new Map();
  let clipName, time;
  function update() {
    const cue = enabled ? cues.get(clipName) : undefined;
    const elapsed = cue ? time - cue.start : 0;
    const strength = cue && elapsed > 0 && elapsed < cue.duration
      ? Math.min(1, elapsed / cue.fadeIn) : 0;
    if (strength && !renderers.has(cue)) renderers.set(cue,effectTypes[cue.type](model,cue));
    let changed = false;
    for (const [entry,renderer] of renderers) {
      if (renderer.set(entry === cue ? strength : 0)) changed = true;
    }
    return changed;
  }
  const refresh = () => { if (update()) redraw?.(); };
  active.add(refresh);
  return {
    sample(clip, seconds) {
      clipName = clip;
      time = seconds;
      return update();
    },
    restore() {
      for (const renderer of renderers.values()) renderer.dispose();
      renderers.clear();
    },
    dispose() {
      active.delete(refresh);
      this.restore();
    },
  };
}
