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
const state={assets:[],settings:{},filter:'all',running:false,cancel:false,started:0,shown:60};
const labels={role:'角色',furniture:'家具',scene:'场景'};
const headers={'X-Asset-Request':'1'};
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
  $('#preview-parallel').disabled=!writable||state.running;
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
function render() {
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
  $('#preview-parallel').disabled=disabled||state.settings.writable===false;
}
function waitLoad(viewer) {
  return new Promise((resolve,reject)=>{
    function finish(error) {
      clearTimeout(timer);
      viewer.removeEventListener('load',loaded);
      viewer.removeEventListener('error',failed);
      if (error) reject(error);
      else resolve();
    }
    const loaded = () => finish();
    const failed = () => finish(Error('模型加载失败'));
    const timer = setTimeout(()=>finish(Error('模型加载超时')),30_000);
    viewer.addEventListener('load',loaded,{once:true});
    viewer.addEventListener('error',failed,{once:true});
  });
}
async function prepareStatic(v) {
  v.pause();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  v.currentTime = 0;
  await new Promise(resolve => requestAnimationFrame(resolve));
}
async function webp(v){const source=await v.toBlob({mimeType:'image/png'});if(!source)throw Error('渲染器没有返回图像');const bitmap=await createImageBitmap(source),canvas=document.createElement('canvas');canvas.width=canvas.height=256;const ctx=canvas.getContext('2d'),scale=Math.min(256/bitmap.width,256/bitmap.height);ctx.fillStyle='#edf3f5';ctx.fillRect(0,0,256,256);ctx.drawImage(bitmap,(256-bitmap.width*scale)/2,(256-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale);bitmap.close();return await new Promise(r=>canvas.toBlob(r,'image/webp',.86))}
async function staticPreview(url, preview) {
  if (!preview.viewer) {
    const template = $('#preview-renderer');
    preview.viewer = template.cloneNode();
    preview.viewer.removeAttribute('id');
    template.parentElement.append(preview.viewer);
  }
  const viewer = preview.viewer;
  const loaded = waitLoad(viewer);
  viewer.src=url;
  try {
    await loaded;
    viewer.updateFraming?.();
    await prepareStatic(viewer);
    return await webp(viewer);
  } catch (error) {
    viewer.remove();
    preview.viewer = null;
    throw error;
  }
}

async function one(a, preview){
  let blob;
  if (a.kind === 'role') {
    const tools = await import('/asset-thumbnail.js');
    preview.renderer ??= tools.createThumbnailRenderer(document.createElement('canvas'));
    const model = await tools.loadThumbnailModel(a.modelUrl);
    ({blob} = await preview.renderer.capture(model, a.kind));
  } else {
    blob = await staticPreview(a.modelUrl, preview);
  }
  const q=a.modelUrl?.split('?')[1]||'';
  const url=`/api/local-assets/thumbnail/${encodeURIComponent(a.id)}${q?'?'+q:''}`;
  const d=await request(url,{method:'POST',headers:{...headers,'Content-Type':'image/webp'},body:blob});
  a.previewUrl=d.previewUrl||a.previewUrl;
}
async function batch(limit=Infinity){
  if(state.running||state.settings.writable===false)return;
  const candidates=visible().filter(a=>!a.previewUrl).slice(0,limit);
  if(!candidates.length){$('#batch-progress').textContent='当前范围没有缺失预览，已全部命中缓存';return;}
  state.running=true;state.cancel=false;state.started=performance.now();controls(true);
  const progress=$('#batch-progress');progress.dataset.state='running';progress.dataset.generated='0';progress.dataset.failed='0';
  const chosen = Number($('#preview-parallel').value);
  const lanes = [1,2,4].includes(chosen) ? chosen : 1;
  const mode = lanes === 1 ? '1 路串行' : lanes + ' 路并行';
  let done=0,good=0,failed=0,next=0;
  const elapsed = () => ((performance.now()-state.started)/1000).toFixed(1) + ' 秒';
  progress.textContent = '0 / ' + candidates.length + ' · ' + mode;
  async function runLane() {
    const preview = {};
    try {
      while (!state.cancel && next < candidates.length) {
        const a = candidates[next++];
        await generate(a, preview);
      }
    } finally {
      preview.viewer?.remove();
      preview.renderer?.dispose();
    }
  }
  async function generate(a, preview) {
    const card=document.querySelector(`[data-id="${CSS.escape(a.id)}"]`),badge=card?.querySelector('.badge');
    if(badge){badge.textContent='生成中…';badge.className='badge';}
    try{
      await one(a,preview);good++;
      if(badge){badge.textContent='已有预览';badge.className='badge ready';showThumbnail(badge.parentElement,a);}
    }catch(e){
      failed++;if(badge){badge.textContent='失败';badge.className='badge fail';}
      console.warn('预览失败',a.id,e);
    }
    done++;progress.dataset.generated=String(good);progress.dataset.failed=String(failed);
    progress.textContent=done+' / '+candidates.length+' · 成功 '+good+' · 失败 '+failed+' · '+mode+' · '+elapsed();
    $('#progress-bar').style.width=`${Math.round(done/candidates.length*100)}%`;
  }
  try {
    await Promise.all(Array.from({length:Math.min(lanes,candidates.length)},runLane));
  } finally {
    state.running=false;
    controls(false);
  }
  progress.dataset.state=state.cancel?'paused':'done';
  progress.textContent=state.cancel?`已暂停：成功 ${good}，失败 ${failed}`:`批量完成：成功 ${good}，失败 ${failed}`;
  progress.textContent += ' · ' + mode + ' · ' + elapsed();
  setStatus(state.cancel?'批量已暂停':`批量完成：成功 ${good}，失败 ${failed}`,failed?'warn':'ready');
  render();
}
$('#pick-library')?.addEventListener('click',()=>setStatus('浏览器不读取目录；请填写素材库路径后挂载。'));
$('#mount-library').addEventListener('click',()=>saveSettings().catch(e=>setStatus(e.message,'warn')));$('#refresh-library').addEventListener('click',()=>refresh().catch(e=>setStatus(e.message,'warn')));$('#batch-preview').addEventListener('click',()=>batch().catch(e=>setStatus(e.message,'warn')));$('#trial-preview').addEventListener('click',()=>batch(20).catch(e=>setStatus(e.message,'warn')));$('#cancel-batch').addEventListener('click',()=>{state.cancel=true;$('#cancel-batch').disabled=true;$('#batch-progress').textContent='正在完成已开始的任务…'});document.querySelectorAll('.filter').forEach(b=>b.addEventListener('click',()=>{state.filter=b.dataset.kind;state.shown=60;updateFilters();render()}));
window.addEventListener('asset-download-complete',()=>refresh().catch(e=>setStatus(e.message,'warn')));
loadInitial().catch(e=>setStatus('等待素材清单：'+e.message,'warn'));

$("#more-assets").addEventListener("click", () => { state.shown += 60; render(); });
