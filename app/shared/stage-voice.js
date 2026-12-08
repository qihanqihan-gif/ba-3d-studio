import {createVoiceBus, createVoiceSettings, eventVoices, preferredLanguage, randomLine, readVoiceCatalog} from './voice-cues.js';

// Persistent voices belong to an appearance. Temporary voices and playback belong to a scene instance.
export function installR13Voice({stage=document.querySelector('#stage'),container=document.querySelector('#room-tools')}={}) {
  const cast=document.querySelector('#cast-list');
  if (!stage || !container || !cast || stage.r13VoiceTrack) return;
  const panel=document.createElement('details');
  panel.className='r13-global-voice-settings';
  panel.innerHTML='<summary>本机原声与自备角色语音</summary><label>出场演员<select></select></label>' +
    '<label>此造型的自动语音<select class="voice-trigger"><option value="off">关闭（仍可试听）</option><option value="interaction" selected>仅入席和咖啡厅反应</option><option value="action">互动和已匹配的动作</option><option value="ambient">互动、匹配动作和偶尔待机</option></select></label>' +
    '<label><input type="checkbox" class="remember">记到本机（同造型共用）</label>' +
    '<label>添加入席或咖啡厅反应时播放的声音<input type="file" accept=".wav,.mp3,.ogg" multiple></label>' +
    '<label>试听分类<select class="voice-category"><option value="cafe">咖啡厅</option><option value="lobby">大厅/登入</option><option value="battle">战斗</option><option value="event">活动</option><option value="other">其他</option><option value="all">全部</option></select></label>' +
    '<label>语种<select class="voice-language"><option value="auto">默认语种（不混播）</option><option value="zh-CN">中文</option><option value="ja-JP">日文</option><option value="all">全部语种</option></select></label>' +
    '<label class="voice-line-label" hidden>台词<select class="voice-line"></select></label>' +
    '<div><button type="button" class="preview">试播放</button> <button type="button" class="preview-original" hidden>试听本机原声</button> <button type="button" class="clear">清除本机语音</button></div>' +
    '<p class="hint voice-pack" hidden></p>' +
    '<p role="status" class="hint">默认只给所选演员本次使用。勾选后再添加，重开同一浏览器地址仍可使用。</p>';
  (document.querySelector('#object-body') || container).append(panel);
  panel.querySelector('summary').textContent='演员语音与试听';
  const voiceSettings=createVoiceSettings({ambient:true,onChange(values,changed){
    bus.setVolume(values.volume);
    if (changed==='idle') {clearTimeout(idleTimer);idleTimer=0;}
    if (values.idleRange && idleActors().length) unlock();
    scheduleIdle();
  }});
  const select=panel.querySelector('select'), input=panel.querySelector('input[type=file]');
  const remember=panel.querySelector('.remember'), preview=panel.querySelector('.preview'), clear=panel.querySelector('.clear');
  const previewOriginal=panel.querySelector('.preview-original'), packStatus=panel.querySelector('.voice-pack'), category=panel.querySelector('.voice-category'), language=panel.querySelector('.voice-language');
  const status=panel.querySelector('[role=status]');
  const line=panel.querySelector('.voice-line');
  const trigger=panel.querySelector('.voice-trigger');
  trigger.closest('label').after(voiceSettings.element);
  voiceSettings.element.hidden=true;
  language.closest('label').hidden=true;
  const modes=new Map(), settingPrefix='r13.voice.trigger.';
  const validModes=new Set(Array.from(trigger.options,option=>option.value));
  const models=new Map(), remembered=new Map(), temporary=new Map(), pending=new Map(), active=new Map();
  const originals=new Map();
  const bus=createVoiceBus(), previousLines=new Map();
  bus.setVolume(voiceSettings.values.volume);
  let ctx, databasePromise, idleTimer=0, roomPlaying=true, inView=true, windowActive=true;
  const lastStarted=new Map();
  function modeFor(model) {
    if (!modes.has(model)) {
      let mode;
      try {mode=localStorage.getItem(settingPrefix+model);} catch {}
      modes.set(model,validModes.has(mode)?mode:'interaction');
    }
    return modes.get(model);
  }
  function idleActors() {
    return Array.from(models,([id,model])=>modeFor(model)==='ambient' && voices(id,true,'ambient').length?id:null).filter(Boolean);
  }
  function scheduleIdle() {
    const idleRange=voiceSettings.values.idleRange;
    if (!roomPlaying || !inView || !windowActive || document.hidden || ctx?.state!=='running' ||
      voiceSettings.values.volume<=0 || !idleActors().length || !idleRange) {
      clearTimeout(idleTimer);idleTimer=0;
    } else if (!idleTimer) {
      const timer=setTimeout(()=>{
        if (idleTimer!==timer) return;
        idleTimer=0;
        if (inView && windowActive && !document.hidden && roomPlaying && ctx?.state==='running' && !active.size && !pending.size) {
          const candidates=idleActors().filter(id=>Number.isFinite(stage.r12IdleVoiceTime?.(id)) && canSpeak(id));
          if (candidates.length) randomVoice(candidates[Math.floor(Math.random()*candidates.length)],'ambient');
        }
        scheduleIdle();
      },idleRange[0]+Math.random()*(idleRange[1]-idleRange[0]));
      idleTimer=timer;
    }
  }
  function database() {
    if (!databasePromise) databasePromise=new Promise((resolve,reject)=>{
      const request=indexedDB.open('r13-voice-memory',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('voices',{keyPath:'id'});
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    }).catch(error=>{databasePromise=null;throw error;});
    return databasePromise;
  }
  // Read and append in one read-write transaction, including writes from other tabs.
  async function storedFiles(id, operation='read', additions=[]) {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('voices',operation==='read'?'readonly':'readwrite');
      const store=tx.objectStore('voices');
      let files=[];
      if (operation==='clear') store.delete(id);
      else {
        const read=store.get(id);
        read.onsuccess=()=>{
          files=read.result?.files??[];
          if (operation==='append') {
            files=files.concat(additions);
            store.put({id,files});
          }
        };
      }
      tx.oncomplete=()=>resolve(files);
      tx.onabort=()=>reject(tx.error??Error('本机存储未完成'));
    });
  }
  function bankFor(model) {
    if (!remembered.has(model)) {
      const bank={files:[],ready:null};
      remembered.set(model,bank);
      bank.ready=storedFiles(model).then(files=>{bank.files=files;},()=>{}).then(refresh);
    }
    return remembered.get(model);
  }
  function originalChoices(id, automatic=false, type='seat-enter', motion='') {
    const bank=originals.get(models.get(id))??[];
    if (automatic) return eventVoices(bank,type,motion,language.value);
    const rows=bank.filter(file=>category.value==='all' || (file.voiceKind??'cafe')===category.value);
    return language.value==='all' ? rows : preferredLanguage(rows,language.value);
  }
  function voices(id,automatic=false,type='seat-enter',motion='') {
    const custom=(temporary.get(id)??[]).concat(remembered.get(models.get(id))?.files??[]);
    return custom.length ? custom : originalChoices(id,automatic,type,motion);
  }
  function voiceEnabled(id) {
    const mode=modeFor(models.get(id));
    if(!voiceSettings.values.masterEnabled || mode==='off' || voiceSettings.values.volume<=0) return false;
    if(voices(id,true).length) return true;
    return (mode==='action' || mode==='ambient') && (originals.get(models.get(id))??[])
      .some(row=>(row.motionCues?.length || row.exactMotions?.length) &&
        (['all','auto'].includes(language.value) || row.sourceLanguage===language.value));
  }
  function refresh() {
    const id=select.value, bank=remembered.get(models.get(id));
    input.disabled=!id; remember.disabled=!models.get(id);
    preview.disabled=!voices(id).length; clear.disabled=!bank?.files.length;
    const original=originals.get(models.get(id))??[];
    const filtered=originalChoices(id), previous=line.value;
    line.replaceChildren(...filtered.map(file=>new Option(
      (file.sourceIndex?.split('/').at(-1)??file.name)+' · '+(file.sourceLanguage??'')+' · '+file.duration.toFixed(1)+' 秒', file.id)));
    if (filtered.some(file=>file.id===previous)) line.value=previous;
    line.parentElement.hidden=!original.length;
    line.disabled=!filtered.length;
    previewOriginal.hidden=!original.length;
    previewOriginal.disabled=!filtered.length;
    packStatus.hidden=!original.length;
    if (original.length) packStatus.textContent='本机原声 '+original.length+' 条。添加自备语音后，自动播放优先用自备。';
    trigger.disabled=!models.get(id);
    trigger.value=trigger.disabled?'interaction':modeFor(models.get(id));
    scheduleIdle();
  }
  function sync() {
    const prior=select.value;
    const choices=Array.from(cast.options).filter(o=>o.value);
    const current=new Set(choices.map(o=>o.value));
    for (const id of models.keys()) if (!current.has(id)) {
      stop(id); temporary.delete(id); previousLines.delete(id); lastStarted.delete(id); models.delete(id);
    }
    for (const option of choices) {
      const {value:id,dataset:{modelId:model}}=option;
      if (models.has(id) && models.get(id)!==model) {
        stop(id);temporary.delete(id);previousLines.delete(id); lastStarted.delete(id);
      }
      models.set(id,model);
      if (model) bankFor(model);
    }
    select.replaceChildren(...choices.map(o=>new Option(o.textContent,o.value)));
    if (current.has(prior)) select.value=prior;
    else if (current.has(cast.value)) select.value=cast.value;
    refresh();
  }
  async function audio() {
    if (!ctx) {
      ctx=bus.open();
      ctx.addEventListener('statechange',scheduleIdle);
    }
    return bus.resume();
  }
  function unlock() {
    if (ctx?.state!=='running' && Array.from(models.keys()).some(voiceEnabled))
      audio().catch(()=>{});
  }
  document.addEventListener('pointerdown',unlock,true);
  document.addEventListener('keydown',unlock,true);
  function stop(id) {
    pending.delete(id);
    const source=active.get(id);
    if (source) {active.delete(id);source.stop();}
  }
  function stopAll() {
    pending.clear();
    for (const id of active.keys()) stop(id);
  }
  async function play(id,file,audition=false,type='manual') {
    if (audition) stop(id);
    const ticket=Symbol();
    pending.set(id,ticket);
    try {
      await audio();
      const buffer=await bus.decode(file);
      if (pending.get(id)!==ticket || document.hidden || !inView || !models.has(id)) return;
      if (!audition && (!voiceSettings.values.masterEnabled || voiceSettings.values.volume<=0 || !canSpeak(id) || active.size ||
        Array.from(pending.keys()).some(actor=>actor!==id))) return;
      if (type==='ambient' && (!voiceSettings.values.idleRange || !windowActive ||
        !Number.isFinite(stage.r12IdleVoiceTime?.(id)) || active.size)) return;
      const source=bus.source(buffer,audition);
      active.set(id,source);
      source.onended=()=>{source.disconnect();if (active.get(id)===source) active.delete(id);};
      source.start();
      if (!audition) {
        previousLines.set(id,file);
        lastStarted.set(id,performance.now());
        stage.dispatchEvent(new CustomEvent('stage:voice-played',{detail:{id:file.id??null,model:models.get(id),actorId:id,type}}));
      }
      status.textContent=(audition?'试播放：':type==='ambient'?'待机语音 ':'已播放 ')+file.name;
    } catch {if (pending.get(id)===ticket) status.textContent='声音未能播放，请检查文件后再试。';}
    finally {if (pending.get(id)===ticket) pending.delete(id);}
  }
  sync();
  readVoiceCatalog().then(rows=>{
    for (const file of rows) {
      const list=originals.get(file.model)??[];
      list.push(file);originals.set(file.model,list);
    }
    refresh();
  }).catch(()=>{});
  new MutationObserver(sync).observe(cast,{childList:true});
  select.onchange=refresh;
  category.onchange=refresh;
  language.onchange=refresh;
  window.dispatchEvent(new Event('ani002:global-ready'));
  trigger.onchange=()=>{
    const model=models.get(select.value), value=trigger.value;
    if (!model || !validModes.has(value)) return;
    modes.set(model,value);
    try {localStorage.setItem(settingPrefix+model,value);} catch {}
    for (const [id,appearance] of models) if (appearance===model) stop(id);
    if (value!=='off') unlock();
    refresh();
  };
  preview.onclick=()=>{
    const choices=voices(select.value);
    const file=choices.find(item=>item.id===line.value)??choices[0];
    if(file) play(select.value,file,true);
  };
  previewOriginal.onclick=()=>{
    const file=originalChoices(select.value).find(item=>item.id===line.value);
    if(file) play(select.value,file,true);
  };
  input.onchange=async()=>{
    const id=select.value, model=models.get(id), persist=remember.checked && Boolean(model);
    const files=Array.from(input.files??[]), label=select.selectedOptions[0]?.text??'';
    input.value='';
    if (!id || !files.length) return;
    const unlocked=audio().then(()=>true,()=>false);
    const bank=model?bankFor(model):null;
    const add=async()=>{
      if (!await unlocked) throw Error('浏览器未能启动音频');
      const additions=[];
      for (const blob of files) {
        const file={name:blob.name,blob};
        try {await bus.decode(file);additions.push(file);} catch {}
      }
      if (!models.has(id) || models.get(id)!==model) return;
      let saved=false;
      if (persist && additions.length) {
        try {bank.files=await storedFiles(model,'append',additions);saved=true;} catch {}
      }
      if (!saved && additions.length) temporary.set(id,(temporary.get(id)??[]).concat(additions));
      refresh();
      status.textContent=label+' · 已加入 '+additions.length+' / '+files.length+' 条可播放语音。'+
        (saved?'同造型已记到本机。':persist && additions.length?'本机存储失败，本次仍可用。':'');
    };
    const work=(bank?.ready??Promise.resolve()).then(add).catch(()=>{status.textContent='未能导入，请重新选择可读的声音文件。';});
    if (bank) bank.ready=work;
    await work;
  };
  clear.onclick=()=>{
    const model=models.get(select.value), bank=remembered.get(model);
    if (!bank) return;
    bank.ready=bank.ready.then(async()=>{
      try {await storedFiles(model,'clear');}
      catch {status.textContent='清除本机记忆失败，请重试。';return;}
      bank.files=[];
      for (const [id,appearance] of models) if (appearance===model) stop(id);
      refresh();status.textContent='已清除这个造型的本机语音。';
    });
  };
  function canSpeak(id) {
    return performance.now()-(lastStarted.get(id)??-Infinity)>=voiceSettings.values.gapSeconds*1000;
  }
  function randomVoice(id,type,motion='') {
    if (document.hidden || !inView || !voiceSettings.values.masterEnabled || voiceSettings.values.volume<=0 || active.size || pending.size || !canSpeak(id)) return;
    const file=randomLine(voices(id,true,type,motion),previousLines.get(id),voiceSettings.values.lineMode);
    if (file) play(id,file,false,type);
  }
  stage.addEventListener('r12:cue',({detail:{type,actorId:id,motion}})=>{
    if (['seat-leave','actor-pause','seat-pause'].includes(type)) {stop(id);return;}
    if (type==='room-play' || type==='room-pause') roomPlaying=type==='room-play';
    if (type==='room-pause' || type==='room-hidden') {stopAll();scheduleIdle();return;}
    if (type==='room-play' || type==='room-visible') {scheduleIdle();return;}
    const model=models.get(id);
    if (!model || !roomPlaying) return;
    const mode=modeFor(model);
    if (mode==='off') return;
    if(type==='actor-action') {
      if (mode==='action' || mode==='ambient') randomVoice(id,type,motion);
    } else if (type==='seat-enter' || type==='cafe-reaction') randomVoice(id,type,motion);
  });
  window.addEventListener('blur',()=>{windowActive=false;stopAll();scheduleIdle();});
  window.addEventListener('focus',()=>{windowActive=true;scheduleIdle();});
  document.addEventListener('visibilitychange',()=>{if (document.hidden) stopAll();scheduleIdle();});
  new IntersectionObserver(entries=>{
    inView=entries.at(-1).isIntersecting;
    if (!inView) stopAll();
    scheduleIdle();
  }).observe(document.documentElement);
  stage.r13VoiceHasSignal=()=>bus.hasSignal();
  stage.r13VoiceTrack=({video=false}={})=>{
    if (video ? !voiceSettings.values.videoAudio :
        (!voiceSettings.values.masterEnabled || !Array.from(models.keys()).some(voiceEnabled))) return null;
    audio().catch(()=>{});
    return bus.track();
  };
}
