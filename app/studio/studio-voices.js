import {createVoiceBus, createVoiceSettings, eventVoices, randomLine, readVoiceCatalog} from './voice-cues.js';

// The audition follows the selected appearance, including gallery and random selections.
const panel = document.querySelector('#studio-voices');
if (panel && document.querySelector('#room-entry')) {
  install(panel);
  import('./stage-export.js').catch(error=>console.warn('动作室录制组件未载入',error));
}

function install(panel) {
  const actors = document.querySelector('#target');
  const language = panel.querySelector('[data-lang]');
  const kind = panel.querySelector('[data-kind]');
  const lines = panel.querySelector('[data-line]');
  const audio = panel.querySelector('audio');
  const status = panel.querySelector('[role=status]');
  const controls = panel.querySelector('div');
  const languages = {'zh-CN':'中文','ja-JP':'日语','ko-KR':'韩语','en-US':'英语'};
  const categories = {cafe:'咖啡厅',lobby:'大厅',battle:'战斗',event:'活动',dialogue:'台词',other:'其他'};
  let current, bank = [];
  let lastLanguage = 'auto';
  const stage=document.querySelector('#stage'), bus=createVoiceBus();
  const settings=createVoiceSettings({onChange(values){
    bus.setVolume(values.volume);
    audio.volume=values.volume;
  }});
  bus.setVolume(settings.values.volume);
  audio.volume=settings.values.volume;
  const triggerLabel=document.createElement('label'), enabled=document.createElement('input');
  enabled.type='checkbox';
  enabled.className='voice-follow-motion';
  triggerLabel.append(enabled,' 随点播动作播放出镜角色语音');
  panel.querySelector('summary').after(triggerLabel,settings.element);
  settings.element.hidden=true;
  window.addEventListener('ani002:global-applied',({detail})=>{
    if (detail.language) lastLanguage=detail.language;
  });
  try {enabled.checked=localStorage.getItem('ba.studio.motionVoice')==='on';} catch {}
  let generation=0, source, previousLine, visible=true;
  const lastStarted=new Map();
  function stopMotion() {
    generation++;
    if (source) {source.stop();source=null;}
  }
  stage.addEventListener('studio:voice-intent',()=>{generation++;});
  enabled.addEventListener('change',()=>{
    stopMotion();
    try {localStorage.setItem('ba.studio.motionVoice',enabled.checked?'on':'off');} catch {}
    if(enabled.checked) {bus.resume().catch(()=>{});readVoiceCatalog().catch(()=>{});}
  });
  stage.r13VoiceHasSignal=()=>bus.hasSignal();
  stage.r13VoiceTrack=({video=false}={})=>{
    if (video ? !settings.values.videoAudio :
        (!settings.values.masterEnabled || !enabled.checked || !actors.value || settings.values.volume<=0)) return null;
    bus.resume().catch(()=>{});
    return bus.track();
  };
  stage.addEventListener('studio:voice-stop',stopMotion);
  stage.addEventListener('studio:motion-start',async ({detail:{model,motion}})=>{
    if(!enabled.checked || !settings.values.masterEnabled || !visible || document.hidden || actors.value!==model) return;
    const started=lastStarted.get(model) ?? -Infinity;
    if(!settings.values.masterEnabled || settings.values.volume<=0 || !audio.paused || source || performance.now()-started<settings.values.gapSeconds*1000) return;
    generation++;
    const ticket=generation;
    try {
      const [rows]=await Promise.all([readVoiceCatalog(),bus.resume()]);
      const own=rows.filter(r=>r.model==='r11:'+model);
      const type=/^Cafe_Reaction(?:$|_)/i.test(motion)?'cafe-reaction':'actor-action';
      const file=randomLine(eventVoices(own,type,motion,lastLanguage),previousLine,settings.values.lineMode);
      if(!file || ticket!==generation) return;
      const buffer=await bus.decode(file);
      if(ticket!==generation || !enabled.checked || !settings.values.masterEnabled || settings.values.volume<=0 || !visible || document.hidden ||
        actors.value!==model || !audio.paused || performance.now()-started<settings.values.gapSeconds*1000) return;
      const playing=bus.source(buffer);
      source=playing;previousLine=file;
      const startedAt=performance.now();
      lastStarted.set(model,startedAt);
      playing.onended=()=>{playing.disconnect();if(source===playing) source=null;};
      playing.start();
      stage.dispatchEvent(new CustomEvent('stage:voice-played',{detail:{id:file.id,model:file.model,type,motion}}));
    } catch {if(ticket===generation) status.textContent='当前动作的语音未能播放。';}
  });
  audio.addEventListener('play',stopMotion);
  window.dispatchEvent(new Event('ani002:global-ready'));
  panel.hidden = false;

  function stop() {
    audio.pause();
    if (audio.hasAttribute('src')) {
      audio.removeAttribute('src');
      audio.load();
    }
  }
  function setOptions(menu, values, display, previous) {
    menu.replaceChildren(...values.map(value => new Option(display(value), value)));
    if (values.includes(previous)) menu.value = previous;
  }
  function assignLine() {
    stop();
    if (lines.value) audio.src = '/voice-pack/' + encodeURIComponent(lines.value);
  }
  function showLines() {
    const rows = bank.filter(r => r.sourceLanguage === language.value && r.voiceKind === kind.value);
    lines.replaceChildren(...rows.map(r => {
      const source = r.sourceIndex?.split('/').at(-1) || r.id.split('-').at(-1);
      return new Option(source + ' · ' + r.duration.toFixed(1) + ' 秒', r.file);
    }));
    assignLine();
  }
  function showKinds() {
    const kinds = [...new Set(bank.filter(r => r.sourceLanguage === language.value).map(r => r.voiceKind))];
    setOptions(kind,kinds,k => categories[k] || k,kind.value);
    showLines();
  }
  async function refresh() {
    const id = actors.value;
    if (!panel.open || current === id) return;
    current = id;
    stop();
    controls.hidden = true;
    status.textContent = id ? '正在读取语音目录' : '请选择出镜角色。';
    if (!id) return;
    try {
      const rows = await readVoiceCatalog();
      if (!panel.open || current !== id) return;
      bank = rows.filter(r => r.model === 'r11:' + id);
      status.textContent = bank.length ? actors.selectedOptions[0].textContent + ' · ' + bank.length + ' 条' : '此造型尚无已接入的语音。';
      if (!bank.length) return;
      const langs = [...new Set(bank.map(r => r.sourceLanguage))];
      setOptions(language,langs,k => languages[k] || k,lastLanguage);
      showKinds();
      controls.hidden = false;
    } catch {
      if (current === id) {
        current = null;
        status.textContent = '语音目录未能读取，请重新展开重试。';
      }
    }
  }
  language.addEventListener('change',showKinds);
  kind.addEventListener('change',showLines);
  lines.addEventListener('change',assignLine);
  actors.addEventListener('change',()=>{stopMotion();previousLine=null;refresh();});
  new MutationObserver(refresh).observe(actors,{childList:true});
  panel.addEventListener('toggle',() => {
    if (panel.open) refresh();
    else {current = null;stop();}
  });
  audio.addEventListener('error',() => {
    if (audio.hasAttribute('src')) status.textContent = '无法播放此条语音，请重新选择。';
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden){audio.pause();stopMotion();}});
  new IntersectionObserver(entries=>{
    visible=entries.at(-1).isIntersecting;
    if(!visible){audio.pause();stopMotion();}
  }).observe(document.documentElement);
}

