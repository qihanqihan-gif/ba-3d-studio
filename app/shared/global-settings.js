// The café origin owns shared preferences. Mirror them to a loaded studio using the
// existing origin-checked bridge, so editing settings never needs to load a 3D room.
const voiceKey = 'ba.voice.playback.v1';

// randomUUID is restricted to secure contexts, unlike getRandomValues on LAN HTTP.
export function createLocalId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

// Display and input capabilities belong to this viewport and are never persisted.
export function bindDeviceInput() {
  const root = document.documentElement;
  const coarse = matchMedia('(any-pointer: coarse)');
  const fine = matchMedia('(any-pointer: fine)');
  const portrait = matchMedia('(orientation: portrait)');
  const narrow = matchMedia('(max-width: 720px)');
  const short = matchMedia('(max-height: 540px)');
  let touchObserved = false;
  function update() {
    const touch = coarse.matches || navigator.maxTouchPoints > 0 || touchObserved;
    const compact = portrait.matches || narrow.matches || (touch && short.matches);
    const detail = {
      touch, fine: fine.matches,
      layout: compact ? 'compact' : 'wide',
      orientation: portrait.matches ? 'portrait' : 'landscape'
    };
    if (root.dataset.aniLayout === detail.layout &&
        root.dataset.aniOrientation === detail.orientation &&
        root.dataset.aniTouch === String(touch) &&
        root.dataset.aniFine === String(detail.fine)) return;
    root.dataset.aniLayout = detail.layout;
    root.dataset.aniOrientation = detail.orientation;
    root.dataset.aniTouch = String(touch);
    root.dataset.aniFine = String(detail.fine);
    window.dispatchEvent(new CustomEvent('ani002-devicechange', {detail}));
  }
  for (const query of [coarse, fine, portrait, narrow, short]) {
    query.addEventListener('change', update);
  }
  // Some hybrid browsers only reveal touch capability on first real contact.
  function detectTouch(event) {
    if (event.pointerType !== 'touch') return;
    touchObserved = true;
    window.removeEventListener('pointerdown', detectTouch, true);
    update();
  }
  window.addEventListener('pointerdown', detectTouch, {capture:true, passive:true});
  window.addEventListener('pageshow', update);
  update();
}

const group = (label, options) => ({label, options});
export const roomFields = {
  wander: {label:'学生随机走动与寻路', initial:false, storage:'r13.cafe.wanderEnabled'},
  extremeBorrow: {label:'动作互换 · 极限兼容（试验）', initial:false, storage:'baStudio.motion.extremeBorrow'},
  castLimit: {...group('手动添加的演员上限',[['2','2 位'],['4','4 位'],['8','8 位'],['0','不限']]), initial:'4', storage:'ba-room-manual-actor-limit', selector:'#cast-limit'},
  cameraSpeed: {...group('镜头平移速度',[['1.2','慢速'],['2.4','标准'],['4.8','快速']]), initial:'2.4', storage:'r13.cafe.camera.panSpeed', selector:'#camera-speed'},
  keepCamera: {label:'重开房间时保持保存的视角', initial:true, storage:'r13.cafe.keepCamera'}
};
export const voiceFields = {
  masterEnabled:{label:'允许角色互动和入席时自动发声', initial:true, selector:'.voice-master-enabled'},
  language:{...group('演出语音语言',[['auto','角色默认语种'],['zh-CN','中文'],['ja-JP','日语'],['all','全部语种']]),initial:'auto',selector:'.voice-language'},
  volume:{label:'语音与录制音量', initial:.75, selector:'.voice-volume'},
  gapSeconds:{...group('自动发声最短间隔',[[0,'上一句结束后'],[3,'3 秒'],[8,'8 秒'],[15,'15 秒']]),initial:3,selector:'.voice-frequency'},
  idle:{...group('咖啡厅随机待机语音间隔',[['off','关闭'],['standard','45–75 秒'],['quiet','90–150 秒'],['sparse','2–4 分钟']]),initial:'standard',selector:'.voice-idle-frequency'},
  lineMode:{...group('台词选择',[['random','随机，尽量避开上一句'],['first','固定第一句']]),initial:'random',selector:'.voice-line-mode'},
  videoAudio:{label:'短片包含演出声', initial:true, selector:'.voice-video-audio'}
};
const fields = {...roomFields,...voiceFields};
function valid(key, value) {
  if (!Object.hasOwn(fields,key)) return false;
  const def=fields[key];
  if (def.options) return def.options.some(([choice])=>choice===value);
  if (key==='volume') return Number.isFinite(value) && value>=0 && value<=1;
  return typeof value==='boolean';
}
function voiceRecord() {
  try {return JSON.parse(localStorage.getItem(voiceKey)) || {};} catch {return {};}
}
export function readGlobal() {
  const voice=voiceRecord(), result={};
  for (const [key,def] of Object.entries(fields)) {
    let value=voice[key];
    if (def.storage) {
      try {value=localStorage.getItem(def.storage);} catch {value=null;}
      if (typeof def.initial==='boolean' && value!==null) value=value==='true';
    }
    result[key]=valid(key,value)?value:def.initial;
  }
  return result;
}
export function writeGlobal(key,value) {
  if (!valid(key,value)) return false;
  const def=fields[key];
  try {
    if (def.storage) localStorage.setItem(def.storage,String(value));
    else {
      const current=voiceRecord();
      if (current[key]!==value) localStorage.setItem(voiceKey,JSON.stringify({...current,[key]:value}));
    }
  } catch {return false;}
  return true;
}
export function isGlobalStorage(key) {
  return key===null || key===voiceKey || Object.values(roomFields).some(def=>def.storage===key);
}
export function applyGlobal(values) {
  for (const [key,value] of Object.entries(values)) {
    if (!valid(key,value)) continue;
    const def=fields[key];
    const mirror=document.querySelector('[data-remote-key="'+key+'"]');
    const converted=key==='volume'?Math.round(value*100):value;
    if (mirror) {
      if (mirror.type==='checkbox') mirror.checked=value;
      else mirror.value=String(converted);
      if (key==='volume') mirror.parentElement.querySelector('output').value=converted+'%';
    }
    const input=def.selector && document.querySelector(def.selector);
    if (!input) continue;
    const checkbox=input.type==='checkbox';
    if (checkbox ? input.checked===value : input.value===String(converted)) continue;
    if (checkbox) input.checked=value;
    else input.value=String(converted);
    input.dispatchEvent(new Event(key==='volume'?'input':'change',{bubbles:true}));
  }
  window.dispatchEvent(new CustomEvent('ani002:global-applied',{detail:values}));
}
export function settingsGroup(definitions,send) {
  const wrap=document.createElement('div');
  wrap.className='stage-remote-settings';
  for (const [key,def] of Object.entries(definitions)) {
    const label=document.createElement('label'), caption=document.createElement('span');
    label.className='stage-appearance-toggle';
    caption.textContent=def.label;
    const input=document.createElement(def.options?'select':'input');
    if (def.options) {
      input.append(...def.options.map(([v,text])=>new Option(text,String(v))));
    } else if (key==='volume') {
      input.type='range'; input.min='0';input.max='100';input.step='1';
      caption.append(' ',document.createElement('output'));
    } else input.type='checkbox';
    input.dataset.remoteKey=key;
    input.addEventListener(key==='volume'?'input':'change',()=>{
      const v=input.type==='checkbox'?input.checked:key==='volume'?Number(input.value)/100:
        typeof def.initial==='number'?Number(input.value):input.value;
      send(key,v);
    });
    label.append(caption,input);wrap.append(label);
  }
  return wrap;
}
