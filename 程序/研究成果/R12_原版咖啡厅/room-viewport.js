const stage = document.getElementById('stage');
const wrap = stage.parentElement;
const grip = document.querySelector('.viewport-resizer');
const buttons = [...document.querySelectorAll('[data-viewport-size]')];
const fullButton = buttons.find(button => button.dataset.viewportSize === 'fullscreen');
const exitButton = wrap.querySelector('.viewport-exit');
const minHeight = 190;
let customHeight;
let dragging;
let fullscreen = false;

function maxHeight() {
  return Math.max(minHeight, Math.min(760, Math.round(innerHeight * .86)));
}

function updateGrip() {
  const height = Math.round(stage.getBoundingClientRect().height);
  grip.setAttribute('aria-valuemax', String(Math.max(maxHeight(), height)));
  grip.setAttribute('aria-valuenow', String(height));
  grip.setAttribute('aria-valuetext', height + ' 像素');
}

function setSize(mode, height = customHeight) {
  wrap.dataset.viewportSize = mode;
  if (mode === 'custom') {
    customHeight = Math.round(Math.max(minHeight, Math.min(maxHeight(), height)));
    stage.style.height = customHeight + 'px';
    stage.style.minHeight = '0';
  } else {
    stage.style.removeProperty('height');
    stage.style.removeProperty('min-height');
  }
  syncFullscreen();
  updateGrip();
}

function syncFullscreen() {
  const mode = wrap.dataset.viewportSize || 'standard';
  const active = document.fullscreenElement === wrap || wrap.classList.contains('viewport-fallback-fullscreen');
  wrap.classList.toggle('viewport-canvas-fullscreen', active);
  exitButton.hidden = !active;
  for (const button of buttons)
    button.setAttribute('aria-pressed', String(button.dataset.viewportSize === (active ? 'fullscreen' : mode)));
  if (active !== fullscreen) {
    fullscreen = active;
    (active ? exitButton : fullButton).focus({preventScroll:true});
    if (!active) updateGrip();
  }
}

async function enterFullscreen() {
  if (document.fullscreenEnabled && wrap.requestFullscreen) {
    try { await wrap.requestFullscreen({navigationUI:'hide'}); return; }
    catch { /* Older hosts can still fill the workspace. */ }
  }
  wrap.classList.add('viewport-fallback-fullscreen');
  syncFullscreen();
}

function leaveFullscreen() {
  if (document.fullscreenElement === wrap) {
    document.exitFullscreen().catch(() => {});
  } else {
    wrap.classList.remove('viewport-fallback-fullscreen');
    syncFullscreen();
  }
}

for (const button of buttons) button.addEventListener('click', () => {
  const mode = button.dataset.viewportSize;
  if (mode === 'fullscreen') void enterFullscreen();
  else setSize(mode);
});
exitButton.addEventListener('click', leaveFullscreen);
document.addEventListener('fullscreenchange', syncFullscreen);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && wrap.classList.contains('viewport-fallback-fullscreen')) {
    event.preventDefault();
    leaveFullscreen();
  }
});

grip.addEventListener('keydown', event => {
  if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
  event.preventDefault();
  const height = stage.getBoundingClientRect().height;
  setSize('custom', event.key === 'Home' ? minHeight : event.key === 'End' ? maxHeight() :
    height + (event.key === 'ArrowUp' ? 20 : -20));
});
grip.addEventListener('pointerdown', event => {
  if (event.button !== 0 || dragging) return;
  event.preventDefault();
  grip.focus({preventScroll:true});
  grip.setPointerCapture(event.pointerId);
  dragging = {pointer:event.pointerId, startY:event.clientY, height:stage.getBoundingClientRect().height};
  grip.classList.add('is-dragging');
});
grip.addEventListener('pointermove', event => {
  if (event.pointerId === dragging?.pointer)
    setSize('custom', dragging.height + event.clientY - dragging.startY);
});
grip.addEventListener('lostpointercapture', () => {
  dragging = null;
  grip.classList.remove('is-dragging');
});
window.addEventListener('resize', () => {
  if (fullscreen) return;
  if (wrap.dataset.viewportSize === 'custom') setSize('custom');
  else updateGrip();
});
setSize('standard');

const main = wrap.closest('main');
const side = main.querySelector('aside');
const splitter = document.getElementById('panel-width');
const narrowestPanel = 285;
let panelWidth;
let movingPanel;

function widestPanel() {
  return Math.max(narrowestPanel, Math.min(520, Math.floor(main.clientWidth * .43)));
}
function setPanelWidth(pixels) {
  panelWidth = Math.round(Math.max(narrowestPanel,Math.min(widestPanel(),pixels)));
  main.style.setProperty('--cafe-sidebar-width',panelWidth + 'px');
  splitter.setAttribute('aria-valuemax',String(widestPanel()));
  splitter.setAttribute('aria-valuenow',String(panelWidth));
}
splitter.addEventListener('keydown',event=>{
  if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  event.preventDefault();
  setPanelWidth(event.key === 'Home' ? narrowestPanel : event.key === 'End' ? widestPanel() :
    side.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? 20 : -20));
});
splitter.addEventListener('pointerdown',event=>{
  if(event.button !== 0 || movingPanel)return;
  event.preventDefault();
  splitter.focus({preventScroll:true});
  splitter.setPointerCapture(event.pointerId);
  movingPanel={pointer:event.pointerId,x:event.clientX,width:side.getBoundingClientRect().width};
});
splitter.addEventListener('pointermove',event=>{
  if(event.pointerId===movingPanel?.pointer)setPanelWidth(movingPanel.width+movingPanel.x-event.clientX);
});
splitter.addEventListener('lostpointercapture',()=>{movingPanel=null;});
window.addEventListener('resize',()=>{
  if(panelWidth && splitter.getClientRects().length)setPanelWidth(panelWidth);
});
