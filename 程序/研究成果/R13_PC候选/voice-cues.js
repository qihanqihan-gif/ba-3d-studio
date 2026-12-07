// The room, studio and recorder consume the same per-appearance media records.
let catalogRequest;
export function readVoiceCatalog() {
  catalogRequest ??= fetch('/voice-pack/index.json').then(async response => {
    if (!response.ok) throw Error('语音目录未能读取');
    const {voices} = await response.json();
    if (!Array.isArray(voices)) throw Error('语音目录格式无法读取');
    return voices;
  }).catch(error => {catalogRequest = undefined; throw error;});
  return catalogRequest;
}

export function preferredLanguage(rows, language) {
  const preferred = ['auto','all',''].includes(language)
    ? rows.find(row => row.sourceLanguage === 'zh-CN')?.sourceLanguage ?? rows[0]?.sourceLanguage
    : language;
  return rows.filter(row => row.sourceLanguage === preferred);
}

export function eventVoices(bank, type, motion, language) {
  if (type === 'actor-action') {
    const exact = preferredLanguage(bank.filter(row => row.exactMotions?.includes(motion)),language);
    return exact.length ? exact : preferredLanguage(bank.filter(row => row.motionCues?.includes(motion)),language);
  }
  if (!['seat-enter','cafe-reaction','ambient'].includes(type)) return [];
  const cafe = preferredLanguage(bank.filter(row => row.voiceKind === 'cafe' && row.autoTrigger !== false),language);
  const wanted = type === 'ambient' ? /_cafe_monolog(?:ue)?_/i : /_cafe_act_/i;
  const fitted = cafe.filter(row => wanted.test(row.sourceIndex));
  return fitted.length || type === 'ambient' ? fitted : cafe;
}

const settingsKey = 'ba.voice.playback.v1';
const idleRanges = {off:null, standard:[45_000,75_000], quiet:[90_000,150_000], sparse:[120_000,240_000]};

export function createVoiceSettings({ambient=false, onChange=()=>{}}={}) {
  let saved;
  try {saved=JSON.parse(localStorage.getItem(settingsKey));} catch {}
  const stored = {
    masterEnabled:saved?.masterEnabled !== false,
    volume:Number.isFinite(saved?.volume) && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : .75,
    gapSeconds:[0,3,8,15].includes(saved?.gapSeconds) ? saved.gapSeconds : 3,
    lineMode:saved?.lineMode === 'first' ? 'first' : 'random',
    idle:Object.hasOwn(idleRanges,saved?.idle) ? saved.idle : 'standard',
    videoAudio:saved?.videoAudio !== false,
  };
  const values = {...stored, idleRange:idleRanges[stored.idle]};
  const element=document.createElement('div');
  element.className='voice-settings';
  const master=document.createElement('input');
  master.type='checkbox';
  master.className='voice-master-enabled';
  master.checked=stored.masterEnabled;
  master.addEventListener('change',()=>update('masterEnabled',master.checked));
  const masterLabel=document.createElement('label');
  masterLabel.append(master,' 自动发声总开关');
  element.append(masterLabel);
  function update(key,value) {
    stored[key]=value;
    Object.assign(values,stored,{idleRange:idleRanges[stored.idle]});
    try {
      const current=JSON.parse(localStorage.getItem(settingsKey)) || {};
      localStorage.setItem(settingsKey,JSON.stringify({...current,[key]:value}));
    } catch {}
    onChange(values,key);
  }
  function labeled(text, control, amount) {
    const label=document.createElement('label');
    label.className='selector';
    const title=document.createElement('span');
    title.textContent=text;
    if (amount) title.append(' ',amount);
    label.append(title,control);
    element.append(label);
  }
  function select(key,className,title,options,convert=value=>value) {
    const menu=document.createElement('select');
    menu.className=className;
    menu.append(...options.map(([value,label])=>new Option(label,String(value))));
    menu.value=stored[key];
    menu.addEventListener('change',()=>update(key,convert(menu.value)));
    labeled(title,menu);
  }
  const includeAudio=document.createElement('input');
  includeAudio.type='checkbox';
  includeAudio.className='voice-video-audio';
  includeAudio.checked=stored.videoAudio;
  includeAudio.addEventListener('change',()=>update('videoAudio',includeAudio.checked));
  const includeLabel=document.createElement('label');
  includeLabel.append(includeAudio,' 短片包含演出声音');
  element.append(includeLabel);
  const slider=document.createElement('input'), amount=document.createElement('span');
  slider.type='range';
  slider.className='voice-volume';
  slider.min=0;
  slider.max=100;
  slider.step=1;
  slider.style.display='block';
  slider.style.width='100%';
  slider.style.marginInline='0';
  slider.value=Math.round(stored.volume*100);
  amount.textContent=slider.value+'%';
  slider.addEventListener('input',()=>{
    amount.textContent=slider.value+'%';
    update('volume',Number(slider.value)/100);
  });
  labeled('语音音量',slider,amount);
  select('gapSeconds','voice-frequency','自动发声间隔',[[0,'仅等当前句播完'],[3,'至少 3 秒'],[8,'至少 8 秒'],[15,'至少 15 秒']],Number);
  select('lineMode','voice-line-mode','自动台词选择',[['random','随机（尽量不连播同句）'],['first','固定第一句']]);
  if (ambient) {
    select('idle','voice-idle-frequency','随机待机间隔',[['off','关闭待机语音'],['standard','45–75 秒'],
      ['quiet','90–150 秒'],['sparse','2–4 分钟']]);
  }
  return {element,values};
}

export function randomLine(rows, previous, mode='random') {
  if (mode==='first') return rows[0];
  const other = rows.length > 1 ? rows.filter(row => row !== previous &&
    (!row.sha256 || row.sha256 !== previous?.sha256)) : [];
  const pool = other.length ? other : rows;
  return pool[Math.floor(Math.random()*pool.length)];
}

export function createVoiceBus() {
  let context, output, gain, auditionGain, meter, samples;
  let volume=1;
  // The catalogue keeps every record alive; retain only recently decoded lines.
  const buffers = new Map();
  function open() {
    if (!context) {
      context = new AudioContext();
      output = context.createMediaStreamDestination();
      const silence = context.createConstantSource();
      silence.offset.value = 0;
      silence.connect(output);
      silence.start();
      gain = context.createGain();
      gain.gain.value = volume;
      gain.connect(context.destination);
      meter = context.createAnalyser();
      meter.fftSize = 2048;
      samples = new Float32Array(meter.fftSize);
      gain.connect(meter);
      meter.connect(output);
      auditionGain = context.createGain();
      auditionGain.gain.value = volume;
      auditionGain.connect(context.destination);
    }
    return context;
  }
  return {
    open,
    setVolume(value) {
      volume=value;
      if (context) {
        for (const node of [gain,auditionGain]) node.gain.setTargetAtTime(volume,context.currentTime,.01);
      }
    },
    resume() {
      const ctx = open();
      return ctx.state === 'running' ? Promise.resolve() : ctx.resume();
    },
    track() {
      open();
      return output.stream.getAudioTracks()[0].clone();
    },
    hasSignal() {
      if (context?.state !== 'running') return false;
      meter.getFloatTimeDomainData(samples);
      return samples.some(sample => Math.abs(sample) > .0001);
    },
    decode(file) {
      const key = file.blob ?? file.sha256 ?? file.file;
      const cached = buffers.get(key);
      if (cached) {
        buffers.delete(key);
        buffers.set(key, cached);
        return cached;
      }
      const bytes = file.blob ? file.blob.arrayBuffer() : fetch('/voice-pack/'+encodeURIComponent(file.file)).then(response => {
        if (!response.ok) throw Error('语音文件未能读取');
        return response.arrayBuffer();
      });
      const decoded = bytes.then(data => open().decodeAudioData(data)).catch(error => {
        if (buffers.get(key) === decoded) buffers.delete(key);
        throw error;
      });
      buffers.set(key, decoded);
      if (buffers.size > 16) buffers.delete(buffers.keys().next().value);
      return decoded;
    },
    source(buffer, audition=false) {
      const ctx = open(), source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(audition ? auditionGain : gain);
      return source;
    }
  };
}
