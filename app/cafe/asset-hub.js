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
const SELFCHECK_ROWS=5;
function selfcheckCount(value){const n=Number(value);return Number.isFinite(n)&&n>0?Math.floor(n):0}
function selfcheckNode(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node}
function selfcheckCard(title,value,tone){
  const card=selfcheckNode('div','selfcheck-card');
  card.dataset.tone=tone;
  card.setAttribute('role','listitem');
  const head=selfcheckNode('div','selfcheck-card-head');
  const dot=selfcheckNode('span','selfcheck-dot');
  dot.setAttribute('aria-hidden','true');
  head.append(dot,selfcheckNode('h3','',title));
  card.append(head,selfcheckNode('p','selfcheck-value',value));
  return card;
}
function selfcheckFill(list,rows,describe,total){
  const shown=rows.slice(0,SELFCHECK_ROWS);
  for(const row of shown)list.append(selfcheckNode('li','',describe(row)));
  const rest=Math.max(selfcheckCount(total),rows.length)-shown.length;
  if(rest>0)list.append(selfcheckNode('li','selfcheck-more',`等 ${rest} 项`));
  return list;
}
function selfcheckBlock(heading,rows,describe,total){
  const wrap=selfcheckNode('div','selfcheck-list');
  if(heading)wrap.append(selfcheckNode('h4','',heading));
  wrap.append(selfcheckFill(selfcheckNode('ul'),rows,describe,total));
  return wrap;
}
function selfcheckDetails(block){
  const box=selfcheckNode('details','selfcheck-missing');
  box.append(selfcheckNode('summary','','查看缺件'),block);
  return box;
}
function selfcheckLabel(row,fallback='未命名项'){
  if(typeof row==='string')return row;
  return String(row?.label||row?.missing?.[0]||fallback);
}
function selfcheckFiles(row){
  const files=Array.isArray(row?.missing)?row.missing.filter(Boolean):[];
  return files.length?files.join('、'):'未知文件';
}
function renderSelfcheck(data){
  const root=$('#selfcheck'),lights=$('#selfcheck-lights');
  if(!root||!lights)return;
  const check=data?.selfcheck;
  if(!check){root.hidden=true;lights.replaceChildren();return;}
  root.hidden=false;
  const roles=check.roles??{},shows=check.performances??{},voice=check.voice??{},loose=check.unregistered??{};
  const nodes=[];

  const ready=selfcheckCount(roles.ready),roleMissing=selfcheckCount(roles.missingCount);
  const roleRows=Array.isArray(roles.missing)?roles.missing:[];
  const roleCard=selfcheckCard('角色模型',
    roleMissing>0?`缺 ${roleMissing} 个`:`已就绪 ${ready} 个`,
    roleMissing>0?'warn':ready>0?'ready':'idle');
  if(roleMissing>0){
    roleCard.append(roleRows.length
      ? selfcheckDetails(selfcheckBlock('',roleRows,row=>selfcheckLabel(row,'未命名角色'),roleMissing))
      : selfcheckNode('p','selfcheck-note','缺件明细暂不可用。'));
  }else if(!ready){
    roleCard.append(selfcheckNode('p','selfcheck-note','未检测到角色模型，请先在素材库里放入角色 GLB。'));
  }
  nodes.push(roleCard);

  const groups=selfcheckCount(shows.groups),groupsReady=selfcheckCount(shows.groupsReady);
  const victory=selfcheckCount(shows.victory),singleSeat=selfcheckCount(shows.singleSeat),singleSeatReady=selfcheckCount(shows.singleSeatReady);
  const groupsMissing=Array.isArray(shows.groupsMissing)?shows.groupsMissing:[];
  const singleMissing=Array.isArray(shows.singleSeatMissing)?shows.singleSeatMissing:[];
  const showGap=groupsReady<groups||singleSeatReady<singleSeat;
  const showTone=groupsMissing.length||singleMissing.length||showGap?'warn':(groups&&singleSeat?'ready':'idle');
  const showCard=selfcheckCard('家具与互动演出',
    `互动 ${groupsReady}/${groups} · 单席 ${singleSeatReady}/${singleSeat} · 联合胜利 ${victory} 组`,
    showTone);
  if(groupsMissing.length||singleMissing.length){
    const detail=selfcheckNode('details','selfcheck-missing');
    detail.append(selfcheckNode('summary','','查看缺件'));
    if(groupsMissing.length)detail.append(selfcheckBlock('互动演出缺件',groupsMissing,
      row=>`${selfcheckLabel(row)}：缺 ${selfcheckFiles(row)}`,groups-groupsReady));
    if(singleMissing.length)detail.append(selfcheckBlock('单席家具缺件',singleMissing,
      row=>`${selfcheckLabel(row)}：缺 ${selfcheckFiles(row)}`,singleSeat-singleSeatReady));
    showCard.append(detail);
  }else if(showGap){
    showCard.append(selfcheckNode('p','selfcheck-note','缺件明细暂不可用。'));
  }else if(!groups||!singleSeat){
    showCard.append(selfcheckNode('p','selfcheck-note',groups?'未检测到单席家具。':'未检测到互动演出。'));
  }
  nodes.push(showCard);

  const packs=selfcheckCount(voice.packs??data?.voicePacks);
  const voiceCard=selfcheckCard('语音库',packs?`${packs} 个语音包`:'未检测到语音包',packs?'ready':'idle');
  if(!packs)voiceCard.append(selfcheckNode('p','selfcheck-note','语音库未配置，角色语音和语音动作会缺素材。'));
  nodes.push(voiceCard);

  const looseCount=selfcheckCount(loose.count);
  const looseCard=selfcheckCard('零散未登记模型',looseCount?`${looseCount} 个未纳入目录`:'无','ready');
  looseCard.append(selfcheckNode('p','selfcheck-note','这里统计各类 assets 子目录中未登记的 GLB。它们只在素材页显示。'));
  nodes.push(looseCard);

  lights.replaceChildren(...nodes);
}
function payload(data){
  state.assets=Array.isArray(data?.assets)?data.assets:[];
  if (recording) state.assets.sort((left,right)=>Number(right.kind==='role')-Number(left.kind==='role'));
  state.settings={...data?.settings,writable:data?.writable!==false};
  $('#asset-root').textContent=state.settings.root||state.settings.defaultRoot||'使用程序默认素材库';
  $('#asset-meta').hidden=!state.assets.length&&!state.settings.root;
  $('#asset-count').textContent = [
    `${state.assets.length} 项模型（含正式素材与用户导入）`,
    data.voicePacks ? `${data.voicePacks} 个语音包` : '',
    data.audioFiles ? `${data.audioFiles} 个音频文件` : '',
  ].filter(Boolean).join(' · ');
  $('#asset-path').value=state.settings.root||'';
  renderDropDiagnostics(data?.userDropDiagnostics);
  if(state.settings.source) $('#asset-manifest-source').value=state.settings.source;
  if(state.settings.warning)setStatus(state.settings.warning,'warn');
  updateFilters();render();
  applyWritable();
  renderSelfcheck(data);
}
function renderDropDiagnostics(diagnostics){
  const box=$('#drop-diagnostics');
  if(!box)return;
  box.replaceChildren();
  const total=Number(diagnostics?.total)||0;
  const groups=Array.isArray(diagnostics?.groups)?diagnostics.groups:[];
  if(!total||!groups.length){box.hidden=true;return}
  const summary=document.createElement('summary');
  summary.textContent=`有 ${total} 个 user 根目录文件未收录（查看原因）`;
  box.append(summary);
  const list=document.createElement('ul');
  for(const group of groups){
    if(!group||typeof group.reason!=='string'||!Array.isArray(group.files))continue;
    const item=document.createElement('li');
    const title=document.createElement('strong');
    title.textContent=`${group.reason}：`;
    item.append(title,document.createTextNode(group.files.filter(name=>typeof name==='string').join('、')));
    list.append(item);
  }
  box.append(list); box.hidden=!list.children.length;
}
async function request(url,opts={}){const r=await fetch(url,opts);let d={};try{d=await r.json()}catch{}if(!r.ok)throw Error(d.error||`请求失败（${r.status}）`);return d}
async function refresh(){
  setStatus('正在刷新素材清单并匹配已有缩略图…');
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
function visible(){
  if(state.filter==='personal')return state.assets.filter(a=>a.userOwned);
  return state.filter==='all'?state.assets:state.assets.filter(a=>a.kind===state.filter)
}
function updateFilters(){
  const c={all:state.assets.length,role:0,furniture:0,personal:0};
  for(const a of state.assets){c[a.kind]=(c[a.kind]||0)+1;if(a.userOwned)c.personal++}
  document.querySelectorAll('.filter').forEach(b=>{
    const active=b.dataset.kind===state.filter;
    b.classList.toggle('active',active); b.setAttribute('aria-pressed',String(active));
    b.querySelector('span').textContent=c[b.dataset.kind]??0
  })
}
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
  const own=assets.filter(a=>a.previewSource==='sidecar').length;
  $('#preview-summary').textContent = assets.length ? `当前范围已有 ${saved} 张${own?'（含 '+own+' 张随附图）':''} · 待补 ${remaining} 张` : '';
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
  if(!rows.length){
    const personal=state.filter==='personal';
    $('#library-empty strong').textContent=personal?'还没有个人导入的模型':state.assets.length?'这个分类暂无模型':'先读取一个素材库';
    $('#library-empty span').textContent=personal?'人物 GLB 放进 user 后点「刷新清单」。也可以从「导入本地素材」导入 GLB 或 ZIP。':'清单会显示角色、家具、场景和已有预览状态。';
  }
  for (const a of rows) {
    const card = document.createElement('article');
    card.className = 'asset-card';
    card.dataset.id = a.id;
    const art = document.createElement('div');
    art.className = 'asset-art';
    const badge = document.createElement('span');
    badge.className = 'badge ' + (a.previewUrl ? 'ready' : '');
    badge.textContent = a.previewSource==='sidecar' ? '随附图' : a.previewUrl ? '已有预览' : '待生成';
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
    name.title = name.textContent = (a.userOwned?'个人 · ':'')+(a.label || a.id);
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
    if(section==='personal'){
      const tab=$('.filter[data-kind="personal"]');
      tab.click();
      tab.focus({preventScroll:true});
      tab.closest('.library-heading').scrollIntoView({block:'start'});
      return;
    }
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
