import {bindDeviceInput, readGlobal, writeGlobal, applyGlobal, isGlobalStorage, cameraFields, roomFields, motionExperimentFields, voiceFields, settingsGroup} from './global-settings.js';
import {build, installVersionCheck} from '/shared/studio-version.js';
bindDeviceInput();
const channel = 'ani002:stage-appearance:v1';
const storageKey = 'ani002.stageAppearance.v1';
const defaults = { clickFeedback: false, mouseTrail: false, translucentPanels: false, compatibleMaterialSampling: false, lowRenderQuality: false, backgroundData: '', backgroundOpacity: 0.18 };
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const page = document.body.dataset.stageAppearancePage ||
  (document.getElementById('room-tools') ? 'cafe' : 'studio');
const isShell = page === 'shell';
const isEmbedded = !isShell && window.parent !== window;
const frames = isShell ? [...document.querySelectorAll('main > iframe')] : [];
const bridgeMeta = !isShell && !isEmbedded ? document.querySelector('meta[name="ba-appearance-bridge"]') : null;
let appearanceBridge;
let bridgeOrigin = '';
if (bridgeMeta) {
  try {
    const bridgeURL = new URL(bridgeMeta.content, location.href);
    if (bridgeURL.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(bridgeURL.hostname)) {
      bridgeOrigin = bridgeURL.origin;
      appearanceBridge = document.createElement('iframe');
      appearanceBridge.hidden = true;
      appearanceBridge.title = '外观设置桥接';
      appearanceBridge.src = bridgeURL.href;
      document.body.append(appearanceBridge);
    }
  } catch { /* malformed bridge metadata leaves the direct page local-only */ }
}
const surface = document.createElement('style');
const ripples = [];
const sparks = [];
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
let effectCanvas;
let effectContext;
let effectFrame = 0;
let pendingPoint = null;
let lastPoint = null;
let settings;
let preferences = defaults;

surface.textContent = `
.stage-appearance-open {
  margin-inline-start: auto;
  min-height: 44px;
  padding: 7px 12px;
  border: 1px solid #b9cec6;
  border-radius: 7px;
  background: #fffefa;
  color: #184d47;
  cursor: pointer;
  font: inherit;
  white-space: nowrap;
}
.stage-appearance-open:hover { background: #edf4f0; }
.stage-appearance-open:focus-visible, #stage-appearance-dialog :focus-visible {
  outline: 3px solid #137b72;
  outline-offset: 2px;
}
[data-stage-appearance-page="cafe"] .stage-heading .stage-appearance-open {
  vertical-align: middle;
  margin-inline-start: 6px;
  font-size: 13px;
}
@media (max-width: 760px) {
  [data-stage-appearance-page="cafe"]:has(.stage-appearance-open) > header { flex-wrap: wrap; }
  [data-stage-appearance-page="cafe"]:has(.stage-appearance-open) > header nav { flex-wrap: wrap; }
}
#stage-appearance-dialog {
  box-sizing: border-box;
  width: min(520px, calc(100% - 24px));
  max-height: min(90dvh, calc(100dvh - 24px));
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 20px;
  border: 1px solid #b9cec6;
  border-radius: 14px;
  background: #fffefa;
  color: #203c3a;
  box-shadow: 0 14px 50px #193b3a35;
}
#stage-appearance-dialog::backdrop { background: #17363876; }
#stage-appearance-dialog h2 { margin: 0; font-size: 19px; }
.stage-appearance-settings-section { margin-top: 14px; padding-top: 10px; border-top: 1px solid #d5e1da; }
.stage-appearance-settings-section h3 { margin: 0 0 4px; font-size: 14px; color: #145c54; }
.stage-appearance-settings-section:first-of-type { margin-top: 10px; }
.stage-remote-settings { display: grid; gap: 8px; min-width: 0; }
#motion-experiment-settings { display: grid; gap: 8px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #d3e4dd; }
#motion-experiment-settings h4 { margin: 0; font-size: 14px; }
#motion-experiment-options[hidden] { display: none; }
#motion-experiment-options > button {
  justify-self: start; margin-top: 4px; min-height: 38px; padding: 6px 12px;
  border: 1px solid #b7cec6; border-radius: 8px; background: #f3f8f5; color: #225b54;
  cursor: pointer; font: inherit;
}
#motion-experiment-options input[type=range] { accent-color: #127b73; }
html[data-ani-touch=true] #motion-experiment-options > button { min-height: 44px; }
.stage-remote-settings .selector { display: grid; gap: 4px; min-width: 0; font-size: 13px; }
.stage-remote-settings select,.stage-remote-settings input[type=range] { box-sizing: border-box; width: 50%; min-width: 0; min-height: 38px; }
.global-sections{display:flex;gap:4px;position:sticky;top:0;background:#f4f8f4;padding:6px 0;z-index:2}
.global-sections button{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:5px 2px;color:#185950;background:transparent;border:1px solid #b9cec6;border-radius:6px;cursor:pointer}
.stage-remote-settings output{display:inline-block;font-variant-numeric:tabular-nums;color:#096e64;font-weight:600}
.stage-remote-settings input[type=range]{accent-color:#116f62;flex:0 0 43%}
.stage-remote-settings .stage-appearance-button{justify-self:start;border:1px solid #b9cec6;border-radius:7px;background:white;color:#165c55;cursor:pointer;padding:7px 12px}
.global-sections button[aria-selected="true"]{background:#137b72;border-color:#137b72;color:#fff;font-weight:700}
.settings-tab-panel[hidden]{display:none!important}
.settings-about{display:grid;gap:10px;font-size:13px}
.settings-about a{color:#126b65}
.settings-about button{justify-self:start}
.settings-about .update-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px 15px}
.settings-about .update-row label{display:flex;align-items:center;gap:5px}
.settings-about #version-result{margin:0;color:#326258;min-height:1.5em}
.version-dot{position:relative}
.version-dot::after{content:"";position:absolute;top:2px;right:2px;width:7px;height:7px;border-radius:50%;background:#eb9534;box-shadow:0 0 0 1px white}
.stage-appearance-expansion{padding:10px 0;border-top:1px solid #d5e1da}
.stage-appearance-expansion summary{color:#145c54;font-weight:650;cursor:pointer}
html[data-ani-touch=true] #stage-appearance-dialog :is(.global-sections button,.stage-remote-settings select,.stage-remote-settings input[type=range],.stage-opacity-row input[type=range]){min-height:44px}
html[data-ani-layout=compact] #stage-appearance-dialog{padding:14px}
html[data-ani-layout=compact] #stage-appearance-dialog .selector select{width:100%}
@media (max-width:420px){.global-sections{gap:3px}.global-sections button{font-size:12px;padding-inline:1px}}
.stage-appearance-settings-section{scroll-margin-top:48px}
.stage-remote-settings .stage-appearance-toggle { margin-top: 0; }
.stage-appearance-heading { display:flex; align-items: center; justify-content: space-between; gap: 16px; }
.stage-appearance-heading form { margin: 0; }
#stage-appearance-dialog .stage-appearance-heading button {
  min-height: 44px;
  padding: 6px 12px;
  border: 1px solid #b9cec6;
  border-radius: 7px;
  background: #f2f7f3;
  color: #184d47;
  font: inherit;
  cursor: pointer;
}
#stage-appearance-dialog .stage-appearance-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 52px;
  margin: 8px 0 0;
  padding: 7px 2px;
  border-top: 1px solid #d6e1da;
  font-size: 14px;
  cursor: pointer;
}
.stage-appearance-toggle small { display: block; color: #48645b; font-size: 12px; }
.stage-appearance-toggle input[type="checkbox"] {
  flex: none;
  width: 20px;
  height: 20px;
  accent-color: #137b72;
}

#stage-appearance-dialog .stage-file-picker {
  position: relative;
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  box-sizing: border-box;
  min-height: 44px;
  padding-inline: 14px;
  margin: 0;
  border: 1px solid #b9cec6;
  border-radius: 7px;
  background: #f2f7f3;
  color: #184d47;
  white-space: nowrap;
  cursor: pointer;
}
#stage-appearance-dialog .stage-file-picker:focus-within {
  outline: 3px solid #137b72;
  outline-offset: 2px;
}
#stage-appearance-dialog .stage-file-picker input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
#stage-appearance-dialog .stage-opacity-row {
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
}
.stage-opacity-row span { display: flex; justify-content: space-between; align-items: baseline; }
#stage-appearance-dialog .stage-opacity-row input[type="range"] {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 32px;
  margin: 0;
  padding: 0;
  accent-color: #137b72;
}
#stage-appearance-motion-note { margin: 8px 2px 0; color: #48645b; font-size: 12px; }
.stage-appearance-feedback { min-height: 18px; margin: 4px 2px; color: #48645b; font-size: 12px; }
html[data-stage-translucent] [data-stage-appearance-page="shell"] > header,
html[data-stage-translucent] [data-stage-appearance-page="cafe"] main > aside {
  background-color: rgba(255, 254, 250, .92);
}
html[data-stage-translucent] [data-stage-appearance-page="studio"] .workspace > aside {
  background-color: rgba(255, 255, 255, .92);
}
html[data-stage-translucent] #stage-appearance-dialog,
html[data-stage-translucent] .ba-gallery-dialog,
html[data-stage-translucent] #interactionDialog {
  background-color: rgba(250, 252, 249, .95);
}
[data-stage-background] [data-stage-appearance-page="cafe"] > header .stage-heading,
[data-stage-background] [data-stage-appearance-page="studio"] :is(.page-header, .studio-identities) {
  position: relative;
  isolation: isolate;
}
[data-stage-background] [data-stage-appearance-page="cafe"] > header .stage-heading::before,
[data-stage-background] [data-stage-appearance-page="studio"] :is(.page-header, .studio-identities)::before {
  content: "";
  position: absolute;
  inset: -2px -5px;
  z-index: -1;
  pointer-events: none;
  border-radius: 9px;
  background-color: rgba(255, 254, 250, .92);
}
.stage-pointer-effects {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
  user-select: none;
}
.stage-pointer-effects[hidden] { display: none; }
@media (prefers-reduced-motion: reduce), (pointer: coarse), (hover: none) {
  .stage-pointer-effects { display: none; }
}
.stage-wrap, .preview .stage-wrap { position: relative; }
.stage-custom-background { position: absolute; inset: 0; z-index: 0; pointer-events: none; background-position: center; background-size: cover; background-repeat: no-repeat; opacity: var(--stage-background-opacity, .18); }
.stage-ui-background { position: fixed; inset: 0; z-index: -1; pointer-events: none; background-position: center; background-size: cover; background-repeat: no-repeat; opacity: var(--stage-background-opacity, .18); filter: saturate(.92) contrast(.96); }
.stage-background-host { isolation: isolate; }
.stage-background-host > #stage, .stage-background-host > canvas { position: relative; z-index: 1; background: transparent !important; }
`;
document.head.append(surface);
document.body.dataset.stageAppearancePage = page;

function isPreference(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.hasOwn(value, 'clickFeedback') && Object.hasOwn(value, 'mouseTrail') &&
    Object.hasOwn(value, 'translucentPanels') && Object.hasOwn(value, 'backgroundData') &&
    Object.hasOwn(value, 'backgroundOpacity') && typeof value.clickFeedback === 'boolean' &&
    typeof value.mouseTrail === 'boolean' && typeof value.translucentPanels === 'boolean' &&
    (!Object.hasOwn(value, 'compatibleMaterialSampling') || typeof value.compatibleMaterialSampling === 'boolean') &&
    (!Object.hasOwn(value, 'lowRenderQuality') || typeof value.lowRenderQuality === 'boolean') &&
    typeof value.backgroundData === 'string' && value.backgroundData.length <= 1400000 &&
    Number.isFinite(value.backgroundOpacity) && value.backgroundOpacity >= 0 && value.backgroundOpacity <= 1;
}

function isMessage(data, kind, fieldCount) {
  return data !== null && typeof data === 'object' && !Array.isArray(data) &&
    Object.keys(data).length === fieldCount && data.channel === channel && data.kind === kind;
}

function readPreference(value) {
  try {
    const saved = JSON.parse(value);
    return isPreference(saved) ? saved : defaults;
  } catch {
    return defaults;
  }
}

function loadPreference() {
  try {
    return readPreference(localStorage.getItem(storageKey));
  } catch {
    return defaults;
  }
}

// The pinned model-viewer uses Three.js texture filters. Only change
// minification of base color maps, which is the path checked on MuMu.
const linearMinFilter = 1006;
const mipmapMinFilters = new Set([1004, 1005, 1007, 1008]);
const originalMinFilters = new WeakMap();
let useLinearSampling = false;
let samplingWasEnabled = false;

function syncMaterialSampling(viewer) {
  const sceneKey = Object.getOwnPropertySymbols(viewer).find(key => key.description === 'scene');
  const scene = viewer[sceneKey];
  const root = scene?.target ?? scene?.model;
  if (!root) return;

  root.traverse(node => {
    if (!node.isMesh || !node.material) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      const map = material?.map;
      if (!map) continue;
      if (useLinearSampling && mipmapMinFilters.has(map.minFilter)) {
        originalMinFilters.set(map, map.minFilter);
        map.minFilter = linearMinFilter;
        map.needsUpdate = true;
      } else if (!useLinearSampling && originalMinFilters.has(map)) {
        map.minFilter = originalMinFilters.get(map);
        originalMinFilters.delete(map);
        map.needsUpdate = true;
      }
    }
  });
  scene.queueRender?.();
}

function syncSamplingPreference(enabled) {
  if (useLinearSampling === enabled) return;
  useLinearSampling = enabled;
  samplingWasEnabled ||= enabled;
  document.querySelectorAll('model-viewer').forEach(syncMaterialSampling);
}

function applyPreference(next) {
  preferences = next;
  syncSamplingPreference(next.compatibleMaterialSampling === true);
  const lowRendering = next.lowRenderQuality === true;
  if (document.documentElement.hasAttribute('data-stage-low-render') !== lowRendering) {
    document.documentElement.toggleAttribute('data-stage-low-render', lowRendering);
    window.dispatchEvent(new Event('resize'));
  }
  document.documentElement.toggleAttribute('data-stage-translucent', next.translucentPanels);
  if (!next.clickFeedback && !next.mouseTrail) stopPointerEffects();
  if (!next.clickFeedback) ripples.length = 0;
  if (!next.mouseTrail) { sparks.length = 0; pendingPoint = null; lastPoint = null; }
  document.documentElement.style.setProperty('--stage-background-opacity', String(next.backgroundOpacity));
  const uiBackground = next.backgroundData ?
    `linear-gradient(rgb(255 254 250 / calc(1 - var(--stage-background-opacity))),rgb(255 254 250 / calc(1 - var(--stage-background-opacity)))),url(${next.backgroundData})` : '';
  document.documentElement.toggleAttribute('data-stage-background', Boolean(uiBackground));
  document.body.style.backgroundImage = uiBackground;
  document.body.style.backgroundSize = uiBackground ? 'cover' : '';
  document.body.style.backgroundAttachment = uiBackground ? 'fixed' : '';
  const stage = document.querySelector('#stage');
  const backgroundHost = stage?.parentElement || document.body;
  backgroundHost.classList.toggle('stage-background-host', page==='studio' && Boolean(next.backgroundData));
  let background = backgroundHost.querySelector(':scope > .stage-custom-background');
  if (page==='studio' && next.backgroundData) {
    if (!background) { background = document.createElement('div'); background.className = 'stage-custom-background'; backgroundHost.prepend(background); }
    background.style.backgroundImage = `url(${next.backgroundData})`;
  } else document.querySelectorAll('.stage-custom-background').forEach(node => node.remove());
  if (settings) {
    for (const input of settings.inputs) {
      if (input.type === 'range') input.value = String(next[input.name]);
      else input.checked = next[input.name];
    }
    if (settings.opacityValue) settings.opacityValue.value = `${Math.round(next.backgroundOpacity * 100)}%`;
  }
}

function sendPreference(frame) {
  if(frame.id==='frame-studio' && !frame.dataset.appearanceReady)return;
  const target = frame.dataset.appearanceOrigin;
  if (target && frame.contentWindow) {
    frame.contentWindow.postMessage({ channel, kind: 'preferences', preferences }, target);
  }
}

function renderMotionPreference() {
  const notice = pointerEffectsNotice();
  if (settings) {
    settings.motionNote.hidden = !notice;
    settings.motionNote.textContent = notice;
  }
  if (notice) stopPointerEffects();
}

function installSettings() {
  const opener = document.getElementById('stage-appearance-open') || document.createElement('button');
  opener.type = 'button';
  opener.id = 'stage-appearance-open';
  opener.className = 'stage-appearance-open';
  opener.textContent = '设置';
  opener.setAttribute('aria-haspopup', 'dialog');
  const dialog = document.createElement('dialog');
  dialog.id = 'stage-appearance-dialog';
  dialog.setAttribute('aria-labelledby', 'stage-appearance-title');
  dialog.innerHTML = `
    <div class="stage-appearance-heading">
      <h2 id="stage-appearance-title">全局设置</h2>
      <form method="dialog"><button>关闭</button></form>
    </div>
    <section class="stage-appearance-settings-section" aria-labelledby="stage-appearance-group-title">
      <h3 id="stage-appearance-group-title">性能与外观</h3>
    </section>
    <label class="stage-appearance-toggle">
      <span>BA 点击反馈 <small>按钮与图鉴卡显示短暂的蓝色涟漪。</small></span>
      <input type="checkbox" name="clickFeedback">
    </label>
    <label class="stage-appearance-toggle">
      <span>半透明面板 <small>透出背景图，同时保留高对比度文字和按钮。</small></span>
      <input type="checkbox" name="translucentPanels">
    </label>
    <label class="stage-appearance-toggle">
      <span>轻量鼠标轨迹 <small>仅在鼠标移动时显示短暂光点。</small></span>
      <input type="checkbox" name="mouseTrail">
    </label>
    <label class="stage-appearance-toggle">
      <span>旧浏览器/模拟器画面修复 <small>如遇白眼、黑发或咖啡厅全黑，开启此项。</small></span>
      <input type="checkbox" name="compatibleMaterialSampling">
    </label>
    <label class="stage-appearance-toggle">
      <span>省电防烫 <small>开启后渲染倍率最高 1.5×，连续动画约 30 Hz。流畅模式桌面最高 2×，触屏最高 1.5×。</small></span>
      <input type="checkbox" name="lowRenderQuality">
    </label>
    <div class="stage-appearance-toggle stage-appearance-file">
      <span>本地界面背景图 <small id="stage-file-hint">用于工作台界面，保存在本机浏览器。</small></span>
      <label class="stage-file-picker">选择图片<input type="file" id="stage-background-file" aria-label="选择图片" aria-describedby="stage-file-hint" accept="image/png,image/jpeg,image/webp"></label>
    </div>
    <p id="stage-background-feedback" role="status" class="stage-appearance-feedback"></p>
    <label class="stage-appearance-toggle stage-opacity-row">
      <span>背景透明度 <output id="stage-background-opacity-value">18%</output></span>
      <input type="range" name="backgroundOpacity" min="0" max="1" step=".01">
    </label>
    <button type="button" id="stage-background-reset" class="stage-appearance-reset">清除本地背景</button>
    <p id="stage-appearance-motion-note" hidden></p>`;
  document.body.append(dialog);
  settings = { inputs: [...dialog.querySelectorAll('input[name]')], motionNote: dialog.querySelector('#stage-appearance-motion-note'), file: dialog.querySelector('#stage-background-file'), opacityValue: dialog.querySelector('#stage-background-opacity-value'), feedback: dialog.querySelector('#stage-background-feedback') };

  if (!opener.isConnected) {
    const stageLink = document.getElementById('stage-switch');
    if (stageLink) stageLink.after(opener);
    else (document.querySelector('.page-header .library') || document.querySelector('body > header, main > header')).append(opener);
  }
  opener.hidden = false;
  opener.addEventListener('click', () => {refreshGlobals();dialog.showModal();});
  dialog.addEventListener('close', () => opener.focus());
  dialog.addEventListener('input', event => {
    if (event.target.name !== 'backgroundOpacity') return;
    document.documentElement.style.setProperty('--stage-background-opacity', event.target.value);
    settings.opacityValue.value = Math.round(Number(event.target.value) * 100) + '%';
  });
  dialog.addEventListener('change', event => {
    const input = event.target;
    if (input === settings.file) {
      const file = input.files?.[0];
      if (!file) return;
      compressBackground(file).then(data => {
        if (!data) {
          settings.feedback.textContent = '背景图压缩后仍超过 1.2 MB，未保存；请换用更小图片。';
          return;
        }
        settings.feedback.textContent = `已压缩并保存本地背景（${Math.max(1, Math.ceil(data.length / 1024))} KB）。`;
        persistPreference({ ...preferences, backgroundData: data });
      }).catch(() => { settings.feedback.textContent = '背景图读取失败，未保存。'; });
      input.value = '';
      return;
    }
    if (!settings.inputs.includes(input)) return;
    persistPreference({ ...preferences, [input.name]: input.type === 'range' ? Number(input.value) : input.checked });
  });
  dialog.querySelector('#stage-background-reset').addEventListener('click', () => persistPreference({ ...preferences, backgroundData: '' }));
  const appearanceGroup = dialog.querySelector('#stage-appearance-group-title')?.parentElement;
  const appearanceControls = [...dialog.children].filter(node => node !== dialog.querySelector('.stage-appearance-heading') && node !== appearanceGroup);
  const cosmetics=document.createElement('details');
  cosmetics.className='stage-appearance-expansion';
  cosmetics.innerHTML='<summary>界面外观扩展</summary>';
  for (const node of appearanceControls) {
    const name=node.querySelector('input[name]')?.name;
    if (name==='compatibleMaterialSampling' || name==='lowRenderQuality') appearanceGroup.append(node);
    else cosmetics.append(node);
  }
  appearanceGroup.append(cosmetics);
  const api = {
    dialog,
    appendSection(title, content) {
      const section = document.createElement('section');
      section.className = 'stage-appearance-settings-section';
      const heading = document.createElement('h3');
      heading.textContent = title;
      section.append(heading, content);
      dialog.insertBefore(section, appearanceGroup || dialog.querySelector('#stage-appearance-motion-note'));
      return section;
    },
    open(field) {
      refreshGlobals();
      if(!dialog.open)dialog.showModal();
      if(field==='extremeBorrow'){
        setCurrent(roomSection);
        const toggle=experimentSwitch.querySelector('input');
        toggle.focus({preventScroll:true});toggle.scrollIntoView({block:'center'});
      }
    }
  };
  window.ANI002Settings = api;
  window.dispatchEvent(new CustomEvent('ani002:settings-ready', {detail: api}));
  const roomSection=api.appendSection('房间与演出',settingsGroup(roomFields,changeGlobal));
  const cameraOptions=settingsGroup(cameraFields,changeGlobal);
  const resetCamera=document.createElement('button');
  resetCamera.type='button';
  resetCamera.textContent='恢复镜头默认值';
  resetCamera.className='stage-appearance-button';
  resetCamera.addEventListener('click',()=>{
    for(const [key,def] of Object.entries(cameraFields)) changeGlobal(key,def.initial);
  });
  cameraOptions.append(resetCamera);
  api.appendSection('镜头',cameraOptions);
  const experiment=document.createElement('section');
  experiment.id='motion-experiment-settings';
  experiment.setAttribute('aria-labelledby','motion-experiment-title');
  experiment.innerHTML='<h4 id="motion-experiment-title">动作兼容与实验</h4>';
  const {extremeBorrow,...borrowOptions}=motionExperimentFields;
  const experimentSwitch=settingsGroup({extremeBorrow},changeGlobal);
  const experimentOptions=settingsGroup(borrowOptions,changeGlobal);
  experimentOptions.id='motion-experiment-options';
  experimentOptions.hidden=true;
  experimentSwitch.querySelector('input').setAttribute('aria-controls',experimentOptions.id);
  const experimentReset=document.createElement('button');
  experimentReset.type='button';
  experimentReset.id='motion-experiment-reset';
  experimentReset.textContent='恢复默认';
  experimentReset.addEventListener('click',()=>{
    for (const [key,field] of Object.entries(borrowOptions)) changeGlobal(key,field.initial);
  });
  experimentOptions.append(experimentReset);
  experiment.append(experimentSwitch,experimentOptions);
  roomSection.append(experiment);
  window.addEventListener('ani002:global-applied',({detail})=>{
    if (typeof detail.extremeBorrow==='boolean') experimentOptions.hidden=!detail.extremeBorrow;
    if (detail.jointOrderBorrowMode) {
      experimentOptions.querySelector('input[type="range"]').disabled=detail.jointOrderBorrowMode!=='mimic';
    }
  });
  api.appendSection('语音与录制',settingsGroup(voiceFields,changeGlobal));
  const about = document.createElement('div');
  about.className = 'settings-about';
  about.innerHTML = `<p><strong>BA 3D Studio · v${build}</strong>　MIT · <a href="https://github.com/qihanqihan-gif/ba-3d-studio" target="_blank" rel="noopener noreferrer">GitHub 项目主页 ↗</a></p>
    <div class="update-row"><button type="button" id="check-version">检查更新</button><label><input type="checkbox" id="daily-version">启动时自动检查（每天一次）</label></div>
    <p id="version-result" role="status">仅读取 GitHub 主页的正式版号，不会下载或替换程序。</p>
    <label class="selector">界面语言（预留）<select disabled aria-label="界面语言"><option>简体中文（多语言预留）</option></select></label>
    <button type="button" id="stage-settings-reset-defaults">恢复默认设置</button>
    <button type="button" id="stage-settings-clear-previews">清理本地缩略图缓存</button>
    <p id="stage-settings-maintenance-feedback" role="status"></p>`;
  if(location.hostname==='127.0.0.1'&&location.port==='18774'&&window===window.top){
    const experiments=document.createElement('div');
    experiments.className='settings-about';
    experiments.innerHTML='<p><strong>阿罗娜与普拉娜</strong></p><p>仅限固定动作试演，尚未接入普通场景的自由借演。将在新标签页打开，不改变当前人物。</p><p><a id="tall67" href="http://127.0.0.1:18867/h061" target="_blank" rel="noopener noreferrer">打开高头身试演 ↗</a></p>';
    api.appendSection('实验与试演',experiments);
  }
  api.appendSection('关于与杂项', about);
  const nav=document.createElement('nav');
  nav.className='global-sections';
  nav.setAttribute('aria-label','全局设置分组');
  nav.setAttribute('role','tablist');
  const sections=[...dialog.querySelectorAll('.stage-appearance-settings-section')];
  const order=['房间与演出','镜头','语音与录制','性能与外观','实验与试演','关于与杂项'];
  sections.sort((a,b)=>order.indexOf(a.querySelector('h3')?.textContent)-order.indexOf(b.querySelector('h3')?.textContent));
  sections.forEach(section=>{
    section.classList.add('settings-tab-panel');
    section.setAttribute('role','tabpanel');
    section.hidden=true;
    dialog.append(section);
  });
  const navButtons=[];
  const setCurrent=(section)=>{
    const index=sections.indexOf(section);
    if(index<0) return;
    sections.forEach((panel,i)=>{panel.hidden=i!==index;panel.setAttribute('aria-hidden',String(i!==index));});
    navButtons.forEach((button,i)=>{
      button.setAttribute('aria-selected',String(i===index));
      button.tabIndex=i===index?0:-1;
    });
  };
  for(const [index,section] of sections.entries()){
    if(!section.id) section.id=`stage-settings-section-${index+1}`;
    const button=document.createElement('button');
    button.type='button';
    button.id=section.id+'-tab';
    button.textContent=section.querySelector('h3').textContent;
    button.setAttribute('aria-controls',section.id);
    button.setAttribute('role','tab');
    button.setAttribute('aria-selected','false');
    section.setAttribute('aria-labelledby',button.id);
    button.onclick=()=>setCurrent(section);
    button.addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const delta=event.key==='Home'?0:event.key==='End'?sections.length-1:Math.max(0,Math.min(sections.length-1,index+(['ArrowLeft','ArrowUp'].includes(event.key)?-1:1)));
      navButtons[delta]?.focus();
      navButtons[delta]?.click();
    });
    navButtons.push(button);
    nav.append(button);
  }
  dialog.querySelector('.stage-appearance-heading').after(nav);
  installVersionCheck(about);
  setCurrent(sections[0]);
  dialog.addEventListener('close',()=>setCurrent(sections[0]));
  dialog.querySelector('#stage-settings-reset-defaults').addEventListener('click',()=>{
    if (about.querySelector('#daily-version').checked) about.querySelector('#daily-version').click();
    for(const [key,def] of Object.entries({...cameraFields,...roomFields,...motionExperimentFields,...voiceFields})) changeGlobal(key,def.initial);
    persistPreference({...defaults});
    refreshGlobals();
    dialog.querySelector('#stage-settings-maintenance-feedback').textContent='工作台设置已恢复默认；模型、布局和存档未改动。';
  });
  dialog.querySelector('#stage-settings-clear-previews').addEventListener('click',async()=>{
    const feedback=dialog.querySelector('#stage-settings-maintenance-feedback');
    feedback.textContent='正在清理缩略图缓存…';
    try {
      const response=await fetch('/api/asset-previews/clear',{
        method:'POST',headers:{'Content-Type':'application/json','X-Asset-Request':'1'},body:'{}',
      });
      const result=await response.json().catch(()=>({}));
      if(!response.ok || result.ok===false) throw new Error(result.error||`HTTP ${response.status}`);
      window.dispatchEvent(new CustomEvent('ba-preview-cache-cleared',{detail:result}));
      feedback.textContent=`已清理 ${Number(result.removed)||0} 项缩略图缓存。`;
    } catch { feedback.textContent='缩略图清理接口不可用；未删除模型、布局或存档。'; }
  });
  refreshGlobals();
  renderMotionPreference();
}

function emitGlobal(values) {
  applyGlobal(values);
  if (isShell) for (const frame of frames) {
    if(frame.id==='frame-studio' && !frame.dataset.appearanceReady)continue;
    if (frame.dataset.appearanceOrigin) frame.contentWindow?.postMessage({channel,kind:'global-state',values},frame.dataset.appearanceOrigin);
  }
}
function refreshGlobals() {
  if (appearanceBridge && bridgeOrigin) {
    appearanceBridge.contentWindow?.postMessage({channel,kind:'global-get'},bridgeOrigin);
  } else if (isEmbedded && document.referrer) {
    window.parent.postMessage({channel,kind:'global-get'},new URL(document.referrer).origin);
  } else emitGlobal(readGlobal());
}
function changeGlobal(key,value) {
  if (appearanceBridge && bridgeOrigin) {
    appearanceBridge.contentWindow?.postMessage({channel,kind:'global-set',key,value},bridgeOrigin);
  } else if (writeGlobal(key,value)) emitGlobal(readGlobal());
}
window.addEventListener('storage',event=>{
  if (!appearanceBridge && !isEmbedded && isGlobalStorage(event.key)) refreshGlobals();
});
window.addEventListener('ani002:global-ready',refreshGlobals);
window.addEventListener('message',event=>{
  const data=event.data;
  if (data?.channel!==channel) return;
  if (isShell && (data.kind==='global-get' || data.kind==='open-room-settings')) {
    const child=frames.find(f=>event.source===f.contentWindow && f.dataset.appearanceOrigin===event.origin);
    if (child && data.kind==='open-room-settings') window.ANI002Settings?.open(data.field);
    else if (child) child.contentWindow.postMessage({channel,kind:'global-state',values:readGlobal()},event.origin);
    return;
  }
  const fromBridge=appearanceBridge && event.source===appearanceBridge.contentWindow && event.origin===bridgeOrigin;
  const fromParent=isEmbedded && document.referrer && event.source===parent && event.origin===new URL(document.referrer).origin;
  if ((fromParent||fromBridge) && data.kind==='global-state' && data.values && typeof data.values==='object') applyGlobal(data.values);
});

function persistPreference(next) {
  applyPreference(next);
  if (settings?.opacityValue) settings.opacityValue.value = `${Math.round(next.backgroundOpacity * 100)}%`;
  if (appearanceBridge?.contentWindow && bridgeOrigin) {
    appearanceBridge.contentWindow.postMessage({ channel, kind: 'set-preferences', preferences: next }, bridgeOrigin);
  } else {
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* session-only fallback */ }
  }
  frames.forEach(sendPreference);
}

async function compressBackground(file) {
  const bitmap = await createImageBitmap(file);
  const maxSide = 1920;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d', { alpha: true });
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let hasAlpha = false;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) { hasAlpha = true; break; }
  if (hasAlpha) {
    const png = canvas.toDataURL('image/png');
    if (png.length <= 1200000) return png;
    for (const quality of [.82, .7, .58, .46]) {
      const webp = canvas.toDataURL('image/webp', quality);
      if (webp.startsWith('data:image/webp') && webp.length <= 1200000) return webp;
    }
  } else {
    for (const quality of [.82, .7, .58, .46]) {
      const data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= 1200000) return data;
    }
  }
  return '';
}

document.addEventListener('load', event => {
  if (samplingWasEnabled && event.target.localName === 'model-viewer')
    syncMaterialSampling(event.target);
}, true);

if (!isEmbedded) {
  installSettings();
  applyPreference(appearanceBridge ? defaults : loadPreference());
  window.addEventListener('storage', event => {
    if (event.storageArea !== localStorage || (event.key !== storageKey && event.key !== null)) return;
    applyPreference(loadPreference());
    frames.forEach(sendPreference);
  });
}

if (isShell) {
  const authorityBroadcast = new BroadcastChannel(channel);
  authorityBroadcast.addEventListener('message', event => {
    if (event.data?.channel !== channel || event.data.kind !== 'authority-preferences' || !isPreference(event.data.preferences)) return;
    applyPreference(event.data.preferences);
    frames.forEach(sendPreference);
  });
}

if (isShell) {
  window.addEventListener('message', event => {
    if (!isMessage(event.data, 'ready', 2)) return;
    const frame = frames.find(frame => event.source === frame.contentWindow &&
      event.origin === frame.dataset.appearanceOrigin);
    if(frame){ frame.dataset.appearanceReady='true'; sendPreference(frame); }
  });
  for (const frame of frames) {
    frame.addEventListener('load', () => sendPreference(frame));
    sendPreference(frame);
  }
} else if (isEmbedded && document.referrer) {
  const referrer = new URL(document.referrer);
  if (referrer.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(referrer.hostname)) {
    window.addEventListener('message', event => {
      const data = event.data;
      if (event.source !== window.parent || event.origin !== referrer.origin ||
          !isMessage(data, 'preferences', 3) ||
          !isPreference(data.preferences)) return;
      applyPreference(data.preferences);
    });
    refreshGlobals();
    window.parent.postMessage({ channel, kind: 'ready' }, referrer.origin);
  }
} else if (appearanceBridge && bridgeOrigin) {
  window.addEventListener('message', event => {
    if (event.source !== appearanceBridge.contentWindow || event.origin !== bridgeOrigin ||
        !isMessage(event.data, 'bridge-preferences', 3) || !isPreference(event.data.preferences)) return;
    applyPreference(event.data.preferences);
  });
  appearanceBridge.addEventListener('load', () => {
    appearanceBridge.contentWindow.postMessage({ channel, kind: 'client-ready' }, bridgeOrigin);
  });
}

function pointerEffectsNotice() {
  if (reducedMotion.matches) return '系统已启用减少动态效果，点击与轨迹特效暂停。';
  if (!finePointer.matches) return '触屏模式下暂停点击与轨迹特效。';
  if (navigator.connection?.saveData || navigator.hardwareConcurrency <= 2 || navigator.deviceMemory <= 2) {
    return '省流量或低性能设备上暂停点击与轨迹特效。';
  }
  return '';
}

function effectsAvailable() {
  return !document.hidden && !pointerEffectsNotice();
}

function stopPointerEffects() {
  if (effectFrame) cancelAnimationFrame(effectFrame);
  effectFrame = 0;
  pendingPoint = null;
  lastPoint = null;
  ripples.length = 0;
  sparks.length = 0;
  if (effectCanvas) effectCanvas.hidden = true;
}

function useEffectCanvas(target) {
  // Reuse the canvas inside a modal to keep it in the browser's top layer.
  const host = target.closest?.('dialog:modal') || document.body;
  if (!effectCanvas) {
    effectCanvas = document.createElement('canvas');
    effectCanvas.className = 'stage-pointer-effects';
    effectCanvas.setAttribute('aria-hidden', 'true');
    effectCanvas.addEventListener('contextlost', stopPointerEffects);
    effectContext = effectCanvas.getContext('2d');
  }
  if (!effectContext || effectContext.isContextLost?.()) return false;
  if (effectCanvas.parentElement !== host) {
    stopPointerEffects();
    host.append(effectCanvas);
  }
  if (effectCanvas.hidden) {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const scale = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(1600000 / (width * height)));
    const pixelWidth = Math.max(1, Math.floor(width * scale));
    const pixelHeight = Math.max(1, Math.floor(height * scale));
    if (effectCanvas.width !== pixelWidth || effectCanvas.height !== pixelHeight) {
      effectCanvas.width = pixelWidth;
      effectCanvas.height = pixelHeight;
    }
    effectContext.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    effectContext.clearRect(0, 0, width, height);
    effectCanvas.hidden = false;
  }
  return true;
}

function queueEffectFrame() {
  if (!effectFrame) effectFrame = requestAnimationFrame(paintPointerEffects);
}

function addTrailSparks(now) {
  const { x, y } = pendingPoint;
  pendingPoint = null;
  const distance = lastPoint ? Math.hypot(x - lastPoint.x, y - lastPoint.y) : 0;
  // Do not connect a pause, a pointer jump, or a crossing into another dialog.
  const connected = lastPoint && now - lastPoint.at <= 72 && distance > 1 && distance <= 64;
  const count = connected ? Math.min(4, Math.ceil(distance / 12)) : 1;
  for (let index = 1; index <= count; index++) {
    const offset = 1 - index / count;
    sparks.push({
      x: connected ? x + (lastPoint.x - x) * offset : x,
      y: connected ? y + (lastPoint.y - y) * offset : y,
      at: now
    });
  }
  if (sparks.length > 24) sparks.splice(0, sparks.length - 24);
  lastPoint = { x, y, at: now };
}
function paintPointerEffects(now) {
  effectFrame = 0;
  const host = effectCanvas.parentElement;
  if (!effectsAvailable() || !effectCanvas.isConnected ||
      (host !== document.body && !host.matches('dialog:modal'))) {
    stopPointerEffects();
    return;
  }
  if (pendingPoint) addTrailSparks(now);
  while (ripples.length && now - ripples[0].at >= 330) ripples.shift();
  while (sparks.length && now - sparks[0].at >= 180) sparks.shift();
  const context = effectContext;
  context.clearRect(0, 0, window.innerWidth, window.innerHeight);
  if (!ripples.length && !sparks.length) {
    effectCanvas.hidden = true;
    lastPoint = null;
    return;
  }
  for (const { x, y, at } of sparks) {
    const fade = 1 - (now - at) / 180;
    context.globalAlpha = .8 * fade;
    context.fillStyle = '#45b4ed';
    context.beginPath();
    context.arc(x, y, 2 + 2 * fade, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#f1fbff';
    context.beginPath();
    context.arc(x, y, 1.5 * fade, 0, Math.PI * 2);
    context.fill();
  }
  for (const { x, y, at } of ripples) {
    const progress = Math.max(0, (now - at) / 330);
    const radius = 9 + 25 * (1 - (1 - progress) ** 2);
    context.globalAlpha = .9 * (1 - progress);
    context.lineWidth = 3;
    context.strokeStyle = '#269de5';
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.stroke();
    context.lineWidth = 1.5;
    context.strokeStyle = '#e7f8ff';
    context.beginPath();
    context.arc(x, y, radius - 3, 0, Math.PI * 2);
    context.stroke();
  }
  context.globalAlpha = 1;
  queueEffectFrame();
}

function playTrail(event) {
  if (event.pointerType !== 'mouse' || event.buttons || !preferences.mouseTrail || !effectsAvailable()) return;
  if (!useEffectCanvas(event.target)) return;
  pendingPoint = { x: event.clientX, y: event.clientY };
  queueEffectFrame();
}

function playBurst(x, y, target) {
  if (!effectsAvailable() || !useEffectCanvas(target)) return;
  ripples.push({ x, y, at: performance.now() });
  if (ripples.length > 3) ripples.shift();
  queueEffectFrame();
}

const stageGestures = 'model-viewer, canvas, .placement-handles';
document.addEventListener('click', event => {
  if (!event.isTrusted || event.defaultPrevented ||
      event.sourceCapabilities?.firesTouchEvents || (event.pointerType && event.pointerType !== 'mouse')) return;
  const preview = event.target instanceof HTMLInputElement &&
    event.target.name === 'clickFeedback' && event.target.checked &&
    event.target.closest('#stage-appearance-dialog');
  if (preview) {
    const rect = event.target.getBoundingClientRect();
    playBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, event.target);
    return;
  }
  if (!preferences.clickFeedback) return;
  const control = event.target instanceof Element &&
    event.target.closest('button, a[href], summary, [role="button"]');
  if (!control || control.matches(':disabled,[aria-disabled="true"]') ||
      control.closest(stageGestures + ', .stage-appearance-toggle')) return;
  const rect = event.detail === 0 ? control.getBoundingClientRect() : null;
  playBurst(rect ? rect.left + rect.width / 2 : event.clientX,
    rect ? rect.top + rect.height / 2 : event.clientY, control);
}, { capture: true, passive: true });

document.addEventListener('pointermove', playTrail, { passive: true });
document.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'mouse' || event.target.closest?.(stageGestures)) stopPointerEffects();
}, { capture: true, passive: true });
document.addEventListener('close', event => {
  if (effectCanvas?.parentElement === event.target) stopPointerEffects();
}, true);
window.addEventListener('resize', stopPointerEffects);
reducedMotion.addEventListener('change', renderMotionPreference);
finePointer.addEventListener('change', renderMotionPreference);
navigator.connection?.addEventListener('change', renderMotionPreference);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopPointerEffects();
});
