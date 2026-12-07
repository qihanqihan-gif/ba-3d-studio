/* R12 authority bridge for a direct R11 action-room page. The server serves
 * this file from the same origin as /appearance-bridge. */
import {readGlobal,writeGlobal,isGlobalStorage} from './global-settings.js';
const channel = 'ani002:stage-appearance:v1';
const storageKey = 'ani002.stageAppearance.v1';
const defaults = { clickFeedback: false, mouseTrail: false, translucentPanels: false, compatibleMaterialSampling: false, lowRenderQuality: false, backgroundData: '', backgroundOpacity: 0.18 };
const meta = document.querySelector('meta[name="ba-appearance-client"]');
const clientOrigin = meta?.content || '';
const authorityBroadcast = new BroadcastChannel(channel);

function valid(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    typeof value.clickFeedback === 'boolean' && typeof value.mouseTrail === 'boolean' &&
    typeof value.translucentPanels === 'boolean' && typeof value.backgroundData === 'string' &&
    (!Object.hasOwn(value, 'compatibleMaterialSampling') || typeof value.compatibleMaterialSampling === 'boolean') &&
    (!Object.hasOwn(value, 'lowRenderQuality') || typeof value.lowRenderQuality === 'boolean') &&
    value.backgroundData.length <= 1400000 && Number.isFinite(value.backgroundOpacity) &&
    value.backgroundOpacity >= 0 && value.backgroundOpacity <= 1;
}
function read() {
  try { const value = JSON.parse(localStorage.getItem(storageKey) || 'null'); return valid(value) ? value : defaults; }
  catch { return defaults; }
}
function write(value) {
  if (!valid(value)) return;
  localStorage.setItem(storageKey, JSON.stringify(value));
  authorityBroadcast.postMessage({ channel, kind: 'authority-preferences', preferences: value });
}
function reply(source, preferences) {
  if (source && clientOrigin) source.postMessage({ channel, kind: 'bridge-preferences', preferences }, clientOrigin);
}
window.addEventListener('message', event => {
  if (!clientOrigin || event.origin !== clientOrigin || event.source !== window.parent) return;
  const data = event.data;
  if (!data || data.channel !== channel || typeof data.kind !== 'string') return;
  if (data.kind === 'client-ready') reply(event.source, read());
  if (data.kind==='global-get' || data.kind==='client-ready' ||
      (data.kind==='global-set' && writeGlobal(data.key,data.value))) {
    event.source.postMessage({channel,kind:'global-state',values:readGlobal()},clientOrigin);
  }
  if (data.kind === 'set-preferences' && valid(data.preferences)) { write(data.preferences); reply(event.source, data.preferences); }
});
authorityBroadcast.addEventListener('message', event => {
  if (event.data?.channel === channel && event.data.kind === 'authority-preferences' && valid(event.data.preferences)) {
    reply(window.parent, event.data.preferences);
  }
});
// BroadcastChannel does not reach another same-origin tab/window. Keep the
// authority bridge synchronized when the shell writes its local preference.
window.addEventListener('storage', event => {
  if (clientOrigin && isGlobalStorage(event.key)) window.parent.postMessage({channel,kind:'global-state',values:readGlobal()},clientOrigin);
  if (event.key !== storageKey || !event.newValue) return;
  try {
    const preferences = JSON.parse(event.newValue);
    if (valid(preferences)) reply(window.parent, preferences);
  } catch { /* malformed storage remains local-only */ }
});
