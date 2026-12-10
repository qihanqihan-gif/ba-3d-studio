// World space: Y is up, and azimuth starts at +Z and turns toward +X.
export const DEFAULT_LIGHT_DIRECTION = Object.freeze([-0.60039747, 0.79968466, 0.00523961]);
export const LIGHT_PRESETS = Object.freeze({
  soft: {label:'柔和正面', direction:DEFAULT_LIGHT_DIRECTION},
  side: {label:'立体侧光', azimuth:55, elevation:38},
  rim: {label:'轮廓逆光', azimuth:205, elevation:30},
});

const radians = Math.PI / 180;
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));

export function directionFromAngles(azimuth,elevation) {
  const a=azimuth*radians, e=elevation*radians, horizontal=Math.cos(e);
  return [Math.sin(a)*horizontal,Math.sin(e),Math.cos(a)*horizontal];
}

function directionToAngles([x,y,z]) {
  const azimuth=(Math.atan2(x,z)/radians+360)%360;
  const elevation=Math.atan2(y,Math.hypot(x,z))/radians;
  return {azimuth,elevation};
}

export function createStageLighting() {
  const initial=()=>({preset:'soft',direction:DEFAULT_LIGHT_DIRECTION,...directionToAngles(DEFAULT_LIGHT_DIRECTION)});
  let state=initial();
  const subscribers=new Set();
  const read=()=>({...state,direction:[...state.direction]});
  function change(next) {
    state=next;
    for (const notify of subscribers) notify(read());
  }
  function setAngles(azimuth,elevation,preset=null) {
    if (!Number.isFinite(azimuth) || !Number.isFinite(elevation)) return;
    azimuth=clamp(azimuth,0,360);
    elevation=clamp(elevation,0,90);
    change({azimuth,elevation,preset,direction:directionFromAngles(azimuth,elevation)});
  }
  function setPreset(name) {
    if (!Object.hasOwn(LIGHT_PRESETS,name)) return;
    const preset=LIGHT_PRESETS[name];
    if (preset.direction) change(initial());
    else setAngles(preset.azimuth,preset.elevation,name);
  }
  return {
    read,
    setAngles,
    setPreset,
    reset:()=>setPreset('soft'),
    subscribe(notify) {
      subscribers.add(notify);
      return ()=>subscribers.delete(notify);
    },
  };
}

export function mountStageLightingPanel(container,lighting) {
  const presets=container.querySelector('.stage-lighting-presets');
  const buttons=Object.entries(LIGHT_PRESETS).map(([key,preset])=>{
    const button=document.createElement('button');
    button.type='button';
    button.dataset.preset=key;
    button.textContent=preset.label;
    button.addEventListener('click',()=>lighting.setPreset(key));
    return button;
  });
  presets.append(...buttons);
  const sliders=[...container.querySelectorAll('input[data-axis]')];
  function sync(state) {
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.preset===state.preset));
    for (const slider of sliders) {
      const value=Math.round(state[slider.dataset.axis]);
      slider.value=String(value);
      slider.parentElement.querySelector('output').value=value+'°';
    }
  }
  for (const slider of sliders) {
    slider.addEventListener('input',()=>{
      const state=lighting.read();
      state[slider.dataset.axis]=Number(slider.value);
      lighting.setAngles(state.azimuth,state.elevation);
    });
  }
  container.querySelector('.stage-lighting-reset').addEventListener('click',lighting.reset);
  sync(lighting.read());
  return lighting.subscribe(sync);
}
