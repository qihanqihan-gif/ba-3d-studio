const $=s=>document.querySelector(s);
const recording = new URLSearchParams(location.search).get('record') === '1';
if (recording) {
  document.documentElement.classList.add('recording');
  const lanes = new URLSearchParams(location.search).get('lanes');
  if (['1','2','4'].includes(lanes)) $('#preview-parallel').value = lanes;
}
const assetReturn=$('#asset-return');
function embeddedInWorkbench() {
  try {
    return window.parent!==window && window.parent.location.origin===location.origin &&
      window.parent.location.pathname==='/stages';
  } catch {
    return false;
  }
}
function plainClick(event) {
  return event.button===0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}
const inWorkbench=embeddedInWorkbench();
function notifyCatalogChanged() {
  if (inWorkbench) window.parent.postMessage({type:'ba-assets-changed'},location.origin);
}
if (inWorkbench) {
  for (const link of document.querySelectorAll('main > nav a[href^="#"]')) {
    link.addEventListener('click',event=>{
      if (!plainClick(event)) return;
      const section=document.getElementById(link.hash.slice(1));
      if (!section) return;
      event.preventDefault();
      section.scrollIntoView({block:'start'});
    });
  }
  window.addEventListener('message',event=>{
    if (event.source===window.parent && event.origin===location.origin &&
        event.data?.type==='ba-assets-return-label' &&
        ['返回动作室','返回咖啡厅','返回自由舞台'].includes(event.data.label)) {
      assetReturn.textContent=event.data.label;
    }
  });
  assetReturn.addEventListener('click',event=>{
    if (!plainClick(event)) return;
    event.preventDefault();
    window.parent.postMessage({type:'ba-assets-return'},location.origin);
  });
}
const state={assets:[],settings:{},filter:'all',running:false,cancel:false,started:0,shown:60,visibleIds:new Set(),pending:0};
const labels={role:'角色',furniture:'家具',scene:'场景'};
const headers={'X-Asset-Request':'1'};
let cardObserver;
let thumbnailToolsPromise;
let sharedRenderer;
let batchTask;
const rendererStats={created:0,disposed:0,contextClosed:0,lastMemory:null};
function thumbnailTools(){return thumbnailToolsPromise??=import('/asset-thumbnail.js');}
async function getSharedRenderer(){
  const tools=await thumbnailTools();
  if(!sharedRenderer){
    sharedRenderer=tools.createThumbnailRenderer($('#preview-renderer').content.firstElementChild.cloneNode());
    rendererStats.created++;
  }
  return {tools,renderer:sharedRenderer};
}
function disposeSharedRenderer(){
  if(!sharedRenderer)return;
  rendererStats.lastMemory=sharedRenderer.inspect?.().memory??null;
  sharedRenderer.dispose();
  rendererStats.disposed++;
  rendererStats.contextClosed++;
  sharedRenderer=null;
}
function bytes(n){if(!Number.isFinite(n)||n<=0)return '大小未知';return n>1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.round(n/1024))+' KB'}
function setStatus(t,tone=''){const n=$('#asset-status');n.textContent=t;n.dataset.tone=tone}
function payload(data){
  state.assets=Array.isArray(data?.assets)?data.assets:[];
  if (recording) state.assets.sort((left,right)=>Number(right.kind==='role')-Number(left.kind==='role'));
  state.settings={...data?.settings,writable:data?.writable!==false};
  $('#asset-root').textContent=state.settings.root||state.settings.defaultRoot||'使用程序默认素材库';
  $('#asset-meta').hidden=!state.assets.length&&!state.settings.root;
  $('#asset-count').textContent = [
    `${state.assets.length} 个 GLB`,
    data.voicePacks ? `${data.voicePacks} 个语音包` : '',
    data.audioFiles ? `${data.audioFiles} 个音频文件` : '',
  ].filter(Boolean).join(' · ');
  $('#asset-path').value=state.settings.root||'';
  if(state.settings.source) $('#asset-manifest-source').value=state.settings.source;
  if(state.settings.warning)setStatus(state.settings.warning,'warn');
  updateFilters();render();
  applyWritable();
}
async function request(url,opts={}){const r=await fetch(url,opts);let d={};try{d=await r.json()}catch{}if(!r.ok)throw Error(d.error||`请求失败（${r.status}）`);return d}
async function refresh(){
  setStatus('正在刷新素材清单…');
  payload(await request('/api/local-assets/refresh',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'}));
  notifyCatalogChanged();
  setStatus(state.settings.warning||`已读取 ${state.assets.length} 项`,state.settings.warning?'warn':'ready');
}
async function loadInitial(){
  setStatus('正在读取素材清单…');
  payload(await request('/api/local-assets',{headers:headers}));
  setStatus(state.settings.warning||(state.settings.writable===false?'请在本机管理素材来源':`已读取 ${state.assets.length} 项`),state.settings.warning?'warn':'ready');
}
async function saveSettings(){
  const root=$('#asset-path').value.trim();
  setStatus(root?'正在挂载本地素材库…':'正在恢复程序默认素材库…');
  const d=await request('/api/local-assets/settings',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({root,source:$('#asset-manifest-source').value.trim()||undefined})});
  payload(d);
  notifyCatalogChanged();
  setStatus(`已读取 ${state.assets.length} 项`,'ready');
}
function applyWritable(){
  const writable=state.settings.writable!==false;
  $('#asset-path').disabled=!writable||state.running;
  $('#mount-library').disabled=!writable||state.running;
  $('#batch-preview').disabled=!writable||state.running||!state.assets.length;
  $('#trial-preview').disabled=!writable||state.running||!state.assets.length;
  $('#refresh-library').disabled=!writable||state.running;
  $('#preview-parallel').value='1';
  $('#preview-parallel').disabled=true;
  $('#preview-parallel').title='当前版本使用全页单离屏渲染器串行调度';
}
function visible(){return state.filter==='all'?state.assets:state.assets.filter(a=>a.kind===state.filter)}
function updateFilters(){const c={all:state.assets.length,role:0,furniture:0};state.assets.forEach(a=>c[a.kind]=(c[a.kind]||0)+1);document.querySelectorAll('.filter').forEach(b=>{b.classList.toggle('active',b.dataset.kind===state.filter);b.querySelector('span').textContent=c[b.dataset.kind]??0})}
function showThumbnail(art, asset) {
  const old = art.querySelector('img, .placeholder');
  const image = new Image();
  image.loading = 'lazy';
  image.src = asset.previewUrl;
  image.alt = (asset.label || asset.id) + ' 预览图';
  if (old) old.replaceWith(image);
  else art.append(image);
}
function updatePreviewSummary() {
  const assets = visible();
  const saved = assets.filter(asset=>asset.previewUrl).length;
  const remaining = assets.length-saved;
  $('#preview-summary').textContent = assets.length ? `当前范围已保存 ${saved} 张 · 待补 ${remaining} 张` : '';
  return remaining;
}
function render() {
  updatePreviewSummary();
  const grid = $('#preview-grid');
  grid.replaceChildren();
  const all = visible(), rows = all.slice(0,state.shown);
  const more = $('#more-assets');
  more.hidden = rows.length === all.length;
  more.textContent = '显示更多（已显示 ' + rows.length + ' / ' + all.length + '）';
  $('#library-empty').hidden = rows.length > 0;
  for (const a of rows) {
    const card = document.createElement('article');
    card.className = 'asset-card';
    card.dataset.id = a.id;
    const art = document.createElement('div');
    art.className = 'asset-art';
    const badge = document.createElement('span');
    badge.className = 'badge ' + (a.previewUrl ? 'ready' : '');
    badge.textContent = a.previewUrl ? '已有预览' : '待生成';
    art.append(badge);
    if (a.previewUrl) {
      showThumbnail(art, a);
    } else {
      const empty = document.createElement('span');
      empty.className = 'placeholder';
      empty.textContent = '尚未生成';
      art.append(empty);
    }
    const copy = document.createElement('div');
    copy.className = 'asset-copy';
    const name = document.createElement('div');
    name.className = 'asset-name';
    name.title = name.textContent = a.label || a.id;
    const sub = document.createElement('div');
    sub.className = 'asset-sub';
    const kind = document.createElement('span');
    kind.textContent = labels[a.kind] || '素材';
    const size = document.createElement('span');
    size.textContent = 'GLB ' + bytes(a.bytes);
    size.title = Number(a.bytes).toLocaleString('zh-CN') + ' 字节';
    sub.append(kind, size);
    copy.append(name, sub);
    card.append(art, copy);
    grid.append(card);
    cardObserver?.observe(card);
  }
}

function controls(disabled){
  $('#refresh-library').disabled=disabled||state.settings.writable===false;
  $('#asset-path').disabled=disabled||state.settings.writable===false;
  $('#mount-library').disabled=disabled||state.settings.writable===false;
  $('#batch-preview').disabled=disabled||state.settings.writable===false||!state.assets.length;
  $('#trial-preview').disabled=disabled||state.settings.writable===false||!state.assets.length;
  $('#cancel-batch').hidden=!disabled;
  $('#cancel-batch').disabled=false;
  $('#preview-parallel').disabled=true;
}
async function one(a){
  const {tools,renderer}=await getSharedRenderer();
  const model=await tools.loadThumbnailModel(a.modelUrl);
  const {blob}=await renderer.capture(model,a.kind);
  const q=a.modelUrl?.split('?')[1]||'';
  const url=`/api/local-assets/thumbnail/${encodeURIComponent(a.id)}${q?'?'+q:''}`;
  const d=await request(url,{method:'POST',headers:{...headers,'Content-Type':'image/webp',
    'X-Preview-Generation':String(a.previewGeneration)},body:blob});
  if(d.skipped)return false;
  if(!d.previewUrl)throw Error('服务器未确认缩略图已保存。');
  a.previewUrl=d.previewUrl;
  return true;
}
function startBatch(limit){
  if(!batchTask)batchTask=batch(limit).finally(()=>{batchTask=null;});
  return batchTask;
}
async function batch(limit=Infinity){
  if(state.running||state.settings.writable===false)return;
  const candidates=visible().filter(a=>!a.previewUrl).slice(0,limit);
  if(!candidates.length){$('#batch-progress').textContent='当前范围没有缺失预览，已全部命中缓存';return;}
  state.running=true;state.cancel=false;state.started=performance.now();controls(true);
  const progress=$('#batch-progress');progress.dataset.state='running';progress.dataset.generated='0';progress.dataset.failed='0';
  const mode = '全页串行';
  let done=0,good=0,failed=0;
  const pending=new Set(candidates);
  state.pending=pending.size;
  const elapsed = () => ((performance.now()-state.started)/1000).toFixed(1) + ' 秒';
  progress.textContent = '0 / ' + candidates.length + ' · ' + mode;
  async function generate(a) {
    const card=document.querySelector(`[data-id="${CSS.escape(a.id)}"]`),badge=card?.querySelector('.badge');
    if(badge){badge.textContent='生成中…';badge.className='badge';}
    try{
      if(!await one(a)){state.cancel=true;return;}
      good++;
      updatePreviewSummary();
      const currentBadge=document.querySelector(`[data-id="${CSS.escape(a.id)}"] .badge`);
      if(currentBadge){
        currentBadge.textContent='已有预览';
        currentBadge.className='badge ready';
        showThumbnail(currentBadge.parentElement,a);
      }
    }catch(e){
      failed++;if(badge){badge.textContent='失败';badge.className='badge fail';}
      console.warn('预览失败',a.id,e);
    }
    done++;progress.dataset.generated=String(good);progress.dataset.failed=String(failed);
    progress.textContent=done+' / '+candidates.length+' · 已保存 '+good+' 张 · 失败 '+failed+' · '+mode+' · '+elapsed();
    $('#progress-bar').style.width=`${Math.round(done/candidates.length*100)}%`;
  }
  try {
    while(!state.cancel && pending.size){
      const a=[...pending].sort((left,right)=>
        Number(state.visibleIds.has(right.id))-Number(state.visibleIds.has(left.id)))[0];
      pending.delete(a);
      state.pending=pending.size;
      await generate(a);
    }
  } finally {
    state.running=false;
    state.pending=0;
    controls(false);
    disposeSharedRenderer();
    if(good)notifyCatalogChanged();
  }
  progress.dataset.state=state.cancel?'paused':'done';
  const remaining=updatePreviewSummary();
  progress.textContent=state.cancel
    ? `已暂停 · 本次已保存 ${good} 张 · 当前待补 ${remaining} 张`
    : `批量完成 · 本次已保存 ${good} 张 · 当前待补 ${remaining} 张`;
  if(failed)progress.textContent+=` · 失败 ${failed}`;
  progress.textContent += ' · ' + mode + ' · ' + elapsed();
  setStatus(state.cancel?'批量已暂停':`批量完成：成功 ${good}，失败 ${failed}`,failed?'warn':'ready');
  render();
}
$('#pick-library')?.addEventListener('click',()=>setStatus('浏览器不读取目录；请填写素材库路径后挂载。'));
$('#mount-library').addEventListener('click',()=>saveSettings().catch(e=>setStatus(e.message,'warn')));$('#refresh-library').addEventListener('click',()=>refresh().catch(e=>setStatus(e.message,'warn')));$('#batch-preview').addEventListener('click',()=>startBatch().catch(e=>setStatus(e.message,'warn')));$('#trial-preview').addEventListener('click',()=>startBatch(20).catch(e=>setStatus(e.message,'warn')));$('#cancel-batch').addEventListener('click',()=>{state.cancel=true;$('#cancel-batch').disabled=true;$('#batch-progress').textContent='正在完成已开始的任务…'});document.querySelectorAll('.filter').forEach(b=>b.addEventListener('click',()=>{state.filter=b.dataset.kind;state.shown=60;updateFilters();render()}));
window.addEventListener('asset-download-complete',()=>refresh().catch(e=>setStatus(e.message,'warn')));
cardObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{
  const id=entry.target.dataset.id;
  if(entry.isIntersecting)state.visibleIds.add(id);else state.visibleIds.delete(id);
}),{root:null,rootMargin:'256px'});
let pageVisible=true;
window.addEventListener('message',event=>{
  if(event.source!==window.parent||event.origin!==location.origin||event.data?.type!=='ba-hub-visibility')return;
  pageVisible=event.data.visible===true;
  if(!pageVisible){
    state.cancel=true;
    if(!state.running)disposeSharedRenderer();
  }else if(!state.running){
    state.cancel=false;
  }
});
window.addEventListener('pagehide',()=>{
  state.cancel=true;
  if(!state.running){state.pending=0;disposeSharedRenderer();}
});
window.__baThumbnailDebug=()=>({
  pageVisible,
  running:state.running,
  queued:state.pending,
  renderer:{...rendererStats,memory:sharedRenderer?.inspect?.().memory??rendererStats.lastMemory},
});
const initialReady=loadInitial().catch(e=>setStatus('等待素材清单：'+e.message,'warn'));
async function handleLauncherMessage({type,section}){
  await initialReady;
  if(type==='ba-preview-cache-cleared'){
    state.cancel=true;
    await batchTask;
    await loadInitial();
    $('#batch-progress').textContent='缩略图缓存已清理';
    $('#batch-progress').dataset.state='idle';
    $('#progress-bar').style.width='0%';
  }else if(type==='ba-asset-launcher-changed'){
    await batchTask;
    await loadInitial();
  }else if(type==='ba-assets-open-section'){
    const id={local:'asset-path',community:'asset-manifest-source',previews:'batch-preview',generate:'batch-preview'}[section];
    if(!id)return;
    const target=$('#'+id);
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
    if(section==='generate' && pageVisible){
      state.filter='all';
      state.shown=60;
      updateFilters();
      render();
      await startBatch();
    }
  }
}
window.addEventListener('message',event=>{
  if(event.source!==window.parent || event.origin!==location.origin)return;
  if(['ba-assets-open-section','ba-asset-launcher-changed','ba-preview-cache-cleared'].includes(event.data?.type))
    handleLauncherMessage(event.data).catch(error=>setStatus(error.message,'warn'));
});

$("#more-assets").addEventListener("click", () => { state.shown += 60; render(); });
