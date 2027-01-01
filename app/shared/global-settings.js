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
  if (root.dataset.aniInput) return;
  const coarse = matchMedia('(any-pointer: coarse)');
  const fine = matchMedia('(any-pointer: fine)');
  const portrait = matchMedia('(orientation: portrait)');
  const narrow = matchMedia('(max-width: 720px)');
  const short = matchMedia('(max-height: 540px)');
  let touchObserved = false, lastInput = '';
  function update() {
    const touch = coarse.matches || navigator.maxTouchPoints > 0 || touchObserved;
    const compact = portrait.matches || narrow.matches || (touch && short.matches);
    // The current hint follows the last input. Hit targets still follow device capabilities.
    root.dataset.aniInput = lastInput || (touch && (!fine.matches || compact) ? 'touch' : 'mouse');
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
  function detectInput(event) {
    const next = event.pointerType === 'touch' || event.pointerType === 'pen' ? 'touch' : 'mouse';
    if (lastInput === next) return;
    lastInput = next;
    if (next === 'touch') touchObserved = true;
    update();
  }
  window.addEventListener('pointerdown', detectInput, {capture:true, passive:true});
  window.addEventListener('pageshow', update);
  update();
}

const group = (label, options) => ({label, options});
export const cameraFields = {
  cameraSpeed: {label:'平移速度',initial:2.4,range:{min:.2,max:8,step:.1,unit:' 米/秒'},storage:'r13.cafe.camera.panSpeed',
    hint:'WASD 和摇杆共用。自由舞台可再调速。'},
  orbitSpeed: {label:'转动灵敏度',initial:1,range:{min:.1,max:3,step:.1,unit:'×'},storage:'ba.camera.orbit',
    hint:'拖动旋转镜头，或在漫游时转头。'},
  zoomSpeed: {label:'缩放灵敏度',initial:1,range:{min:.1,max:3,step:.1,unit:'×'},storage:'ba.camera.zoom',
    hint:'滚轮缩放，或在自由漫游时改变视角。'},
  nearPrecision: {label:'咖啡厅近景减速',initial:true,storage:'ba.camera.precision',
    hint:'近距离时按取景范围自动放慢平移，关闭后使用固定速度。'},
  cameraBounds: {label:'限制咖啡厅平移范围',initial:false,storage:'ba.camera.bounds',
    hint:'关闭后可移到室外。点「全室取景」回到房间。'}
};
export const roomFields = {
  motionEffects: {
    label:'动作特效', initial:false, storage:'baStudio.motion.effects',
    hint:'显示已接入的动作特效与特殊贴图。关闭时播放基础模型和动作。'
  },
  wander: {label:'学生随机走动与寻路', initial:false, storage:'r13.cafe.wanderEnabled'},
  castLimit: {...group('手动添加的演员上限',[['2','2 位'],['4','4 位'],['8','8 位'],['0','不限']]), initial:'0', storage:'ba-room-manual-actor-limit', selector:'#cast-limit'},
  keepCamera: {label:'重开房间时保持保存的视角', initial:true, storage:'r13.cafe.keepCamera'}
};
export const motionExperimentFields = {
  extremeBorrow: {
    label:'动作互换 · 极限兼容（实验）｜允许阿罗娜、普拉娜及其他特殊骨架借演，可能滑步或穿模',
    initial:false, storage:'baStudio.motion.extremeBorrow'
  },
  jointOrderBorrowMode: {
    ...group('强制借播模式', [
      ['mimic','仅模仿动作'],
      ['raw-rotation','硬套朝向'],
      ['raw-trs','全数据硬灌（易崩）'],
    ]),
    initial:'mimic', storage:'baStudio.motion.jointOrderBorrowMode',
    hint:'只有找不到可匹配的骨骼时，才按骨骼序号借播。切回「本人动作」可恢复。',
    descriptions:{
      mimic:'保住体型和五官，只借转动幅度。',
      'raw-rotation':'连初始朝向一起硬套，异形骨架会拧歪。',
      'raw-trs':'连骨距和拉伸一起硬灌，角色可能被拉长或拧歪。',
    },
  },
  jointOrderBorrowStrength: {
    label:'动作夸张度', initial:1, storage:'baStudio.motion.jointOrderBorrowStrength',
    range:{min:0.5,max:3,step:0.1,unit:'×'},
    hint:'仅在「仅模仿动作」下放大或减小转动幅度。'
  },
};
export function motionBorrowOptions(settings=readGlobal()) {
  const extremeBorrow=settings.extremeBorrow===true;
  const options={extremeBorrow,jointOrderBorrow:extremeBorrow};
  for (const key of ['jointOrderBorrowMode','jointOrderBorrowStrength']) {
    options[key]=valid(key,settings[key])?settings[key]:motionExperimentFields[key].initial;
  }
  return options;
}

export function jointOrderModeLabel(mode) {
  return motionExperimentFields.jointOrderBorrowMode.options.find(([value])=>value===mode)?.[1] ?? '';
}

export const voiceFields = {
  masterEnabled:{label:'允许角色互动和入席时自动发声', initial:true, selector:'.voice-master-enabled'},
  language:{...group('演出语音语言',[['auto','角色默认语种'],['zh-CN','中文'],['ja-JP','日语'],['all','全部语种']]),initial:'auto',selector:'.voice-language'},
  volume:{label:'语音与录制音量', initial:.75, selector:'.voice-volume'},
  gapSeconds:{...group('自动发声最短间隔',[[0,'上一句结束后'],[3,'3 秒'],[8,'8 秒'],[15,'15 秒']]),initial:3,selector:'.voice-frequency'},
  idle:{...group('咖啡厅随机待机语音间隔',[['off','关闭'],['standard','45–75 秒'],['quiet','90–150 秒'],['sparse','2–4 分钟']]),initial:'standard',selector:'.voice-idle-frequency'},
  lineMode:{...group('台词选择',[['random','随机，尽量避开上一句'],['first','固定第一句']]),initial:'random',selector:'.voice-line-mode'},
  videoAudio:{label:'短片包含演出声', initial:true, selector:'.voice-video-audio'}
};
const fields = {...cameraFields,...roomFields,...motionExperimentFields,...voiceFields};
function valid(key, value) {
  if (!Object.hasOwn(fields,key)) return false;
  const def=fields[key];
  if (def.options) return def.options.some(([choice])=>choice===value);
  if (def.range) return Number.isFinite(value) && value>=def.range.min && value<=def.range.max;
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
      if (def.range && value!==null) value=Number(value);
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
  return key===null || key===voiceKey || Object.values(fields).some(def=>def.storage===key);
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
      if (def.range) mirror.parentElement.querySelector('output').value=value.toFixed(1)+def.range.unit;
      if (def.descriptions) mirror.parentElement.querySelector('[data-setting-description]').textContent=def.descriptions[value];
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
    if (def.hint) {
      const hint=document.createElement('small');
      hint.id='stage-setting-'+key+'-hint';
      hint.textContent=def.hint;
      caption.append(hint);
    }
    if (def.descriptions) {
      const description=document.createElement('small');
      description.dataset.settingDescription='';
      description.id='stage-setting-'+key+'-description';
      caption.append(description);
    }
    const input=document.createElement(def.options?'select':'input');
    if (def.options) {
      input.append(...def.options.map(([v,text])=>new Option(text,String(v))));
    } else if (key==='volume') {
      input.type='range'; input.min='0';input.max='100';input.step='1';
      caption.append(' ',document.createElement('output'));
    } else if (def.range) {
      input.type='range';
      Object.assign(input,{min:def.range.min,max:def.range.max,step:def.range.step,value:def.initial});
      const output=document.createElement('output');
      caption.firstChild.after(' ',output);
    } else input.type='checkbox';
    input.dataset.remoteKey=key;
    if (def.hint) {
      input.setAttribute('aria-label',def.label);
      input.setAttribute('aria-describedby','stage-setting-'+key+'-hint'+(def.descriptions?' stage-setting-'+key+'-description':''));
    }
    input.addEventListener(key==='volume'||def.range?'input':'change',()=>{
      const v=input.type==='checkbox'?input.checked:key==='volume'?Number(input.value)/100:
        typeof def.initial==='number'?Number(input.value):input.value;
      send(key,v);
    });
    label.append(caption,input);wrap.append(label);
  }
  return wrap;
}
