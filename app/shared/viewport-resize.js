// The preview and its transport stay in normal flow. The drawing surface
// resizes independently of camera zoom, CSS defaults and the other room.
const style = document.createElement('style');
style.textContent = `
.viewport-bar { display:flex; align-items:center; justify-content:center; flex:none;
  min-width:0; gap:6px; color:#42605c; background:#f5faf6;
  border-block:1px solid #cfddd6; font:12px/1.35 system-ui,sans-serif; }
.viewport-grip { flex:1; padding:4px; text-align:center; cursor:ns-resize;
  touch-action:none; user-select:none; }
.viewport-grip:focus-visible {outline:2px solid #14766c; outline-offset:-2px}
.viewport-bar button { border:0; padding:2px 10px; min-height:24px; background:transparent;
  color:#106960; font:inherit; cursor:pointer; }
.viewport-bar button:hover { text-decoration:underline }
@media(pointer:coarse){ .viewport-grip {padding:8px} .viewport-bar button {min-height:32px} }
.stage:has(> .viewport-bar) { grid-template-rows:minmax(0,1fr) auto auto }
.stage.custom-height { align-self:start; min-height:max-content; grid-template-rows:var(--frame-h) auto auto }
html:not([data-studio-watch]) .preview.custom-height { align-self:start; height:auto }
html:not([data-studio-watch]) .preview.custom-height > .scene {
  flex:none; height:var(--frame-h); min-height:0; }
html[data-studio-watch] .viewport-bar {display:none}
@media (min-width:761px) and (orientation:landscape) {
  html:not([data-studio-watch]):not([data-ani-layout=compact]) .workspace:has(> .preview.custom-height) {
    height:auto; align-items:start }
  html:not([data-studio-watch]):not([data-ani-layout=compact]) .workspace:has(> .preview.custom-height) > aside {
    max-height:max(420px,calc(100dvh - 120px)) }
}
@media (max-width:720px) and (orientation:portrait) {
  main:has(> .stage.custom-height) {height:auto;grid-template-rows:auto auto auto}
}
html[data-ani-layout=compact] main:has(> .stage.custom-height) {height:auto;grid-template-rows:auto auto auto}
@media (max-width:760px), (orientation:portrait) {
  html:not([data-studio-watch]) .workspace:has(#studio-lighting[open]) > .preview.custom-height {
    height:auto }
  html:not([data-studio-watch]) .workspace:has(#studio-lighting[open]) .custom-height > .scene {
    height:min(var(--frame-h),36dvh) }
}
`;
document.head.append(style);

function install(surface, mode) {
  const host = surface.parentElement;
  const key = 'ba3d.viewport.' + mode + '.height';
  const row = document.createElement('div'), grip = document.createElement('div');
  const reset = document.createElement('button');
  row.className = 'viewport-bar';
  grip.className = 'viewport-grip';
  grip.tabIndex = 0;
  grip.setAttribute('role','separator');
  grip.setAttribute('aria-orientation','horizontal');
  grip.setAttribute('aria-label','调整三维视窗高度');
  grip.title = '上下拖动或按方向键调整，双击复位';
  reset.type = 'button';
  reset.textContent = '复位';
  reset.setAttribute('aria-label','恢复默认画面高度');
  row.append(grip,reset);
  surface.after(row);
  let desired = null, drag = null;
  const measured = () => Math.round(surface.getBoundingClientRect().height);
  const max = () => Math.max(200, Math.round(innerHeight * (innerWidth <= 760 ? .74 : 1.15)));
  const min = () => innerHeight < 480 ? 100 : 160;
  const clamp = n => Math.max(min(),Math.min(max(),Math.round(n)));
  const reflect = () => {
    const h = measured();
    grip.setAttribute('aria-valuemin',Math.min(h,min()));
    grip.setAttribute('aria-valuemax',Math.max(h,max()));
    grip.setAttribute('aria-valuenow',h);
    grip.textContent = desired == null ? '↕  拖动调整画面高度' : '↕  画面高度 ' + h + ' px';
  };
  function apply(value, save = false) {
    desired = value;
    host.classList.toggle('custom-height', value != null);
    if (value == null) host.style.removeProperty('--frame-h');
    else host.style.setProperty('--frame-h',clamp(value)+'px');
    if (save) {
      try {
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key,String(value));
      } catch { /* Storage can be disabled. */ }
    }
    reflect();
  }
  grip.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    grip.setPointerCapture(e.pointerId);
    drag = {id:e.pointerId, y:e.clientY, h:measured(), start:desired};
  });
  grip.addEventListener('pointermove', e => {
    if (e.pointerId !== drag?.id) return;
    if (e.clientY !== drag.y) apply(clamp(drag.h+e.clientY-drag.y));
    else if (desired !== drag.start) apply(drag.start);
  });
  grip.addEventListener('pointerup', e => {
    if (e.pointerId !== drag?.id) return;
    const changed = desired !== drag.start;
    drag = null;
    if (changed) apply(desired,true);
  });
  grip.addEventListener('lostpointercapture', e => {
    if (e.pointerId !== drag?.id) return;
    apply(drag.start);
    drag = null;
  });
  grip.addEventListener('keydown', e => {
    const step = e.shiftKey ? 50 : 10;
    const value = {ArrowUp:measured()-step, ArrowDown:measured()+step, Home:min(), End:max()}[e.key];
    if (typeof value !== 'number') return;
    e.preventDefault();
    e.stopPropagation();
    apply(clamp(value),true);
  });
  const restore = () => apply(null,true);
  reset.addEventListener('click',restore);
  grip.addEventListener('dblclick',restore);
  try {
    const stored = Number(localStorage.getItem(key));
    if (Number.isFinite(stored) && stored > 0) desired = stored;
  } catch { /* Use the responsive default. */ }
  apply(desired);
  window.addEventListener('resize',()=>apply(desired));
  new ResizeObserver(reflect).observe(surface);
}
const scene = document.querySelector('.preview > .scene');
const view = document.querySelector('.stage > #view');
if (scene) install(scene,'studio');
if (view) install(view,'free');
