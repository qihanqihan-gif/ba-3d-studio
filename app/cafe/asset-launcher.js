const dialog = document.getElementById('asset-launcher');
const node = id => document.getElementById('asset-launcher-' + id);
const headers = {'X-Asset-Request':'1'};
let readable = false;
let busy = false;
let missingPreviews = 0;

function feedback(text, tone = '') {
  const status = node('feedback');
  status.textContent = text;
  status.dataset.tone = tone;
  status.hidden = !text;
}

function syncButtons() {
  node('refresh').disabled = !readable || busy;
  node('pick').disabled = !readable || busy;
  node('kind').disabled = !readable || busy;
  node('generate').disabled = !readable || busy || missingPreviews === 0;
}

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败，请重试');
  return data;
}

async function readLibrary(payload) {
  const [models, {actors}] = await Promise.all([
    payload ?? request('/api/local-assets', {headers}),
    request('/api/r12-actors'),
  ]);
  readable = models.writable !== false;
  const assets = models.assets ?? [];
  const samples = actors.filter(actor=>/^sample_bot_(mint|apricot)$/i.test(actor.sourceName || ''));
  const files = assets.filter(a=>!['pack','sample'].includes(a.origin));
  const demoOnly = samples.length > 0 && samples.length === actors.length && !files.length;
  dialog.classList.toggle('sample-library',readable && demoOnly);
  missingPreviews = assets.filter(asset=>!asset.previewUrl).length;
  node('count').textContent = readable
    ? demoOnly ? `${samples.length} 个内置示例公仔 · 可直接在动作室试玩`
      : `${actors.length} 个可选造型${samples.length ? '（含 '+samples.length+' 个内置公仔）':''}${files.length?' · 预览清单 '+assets.length+' 项':''}`
    : `${actors.length} 个角色造型 · 请在工作台所在电脑上管理素材`;
  const counts = models.performancePreviews || {};
  const own = assets.filter(a=>a.previewSource==='sidecar').length;
  node('previews').textContent = readable
    ? !assets.length ? "将模型导入素材库后可在这里补图。" : `角色、家具与场景已有 ${assets.length-missingPreviews} / ${assets.length} 张${own?'（含 '+own+' 张随附图）':''}`
    : '请在工作台所在电脑上生成';
  node('extra').textContent = readable && (counts.furniture || counts.victory)
    ? `另有演出配图 · 家具 ${counts.furniture} 张 · 联合胜利 ${counts.victory} 张` : '';
  node('match').hidden = !(readable && models.previewMatchPending && missingPreviews);
  if (models.settings?.warning) feedback(models.settings.warning,'error');
}

async function run(operation) {
  if (busy) return;
  busy = true;
  syncButtons();
  try {
    await operation();
  } catch (error) {
    feedback(error.message,'error');
  } finally {
    busy = false;
    syncButtons();
  }
}

function notifyChanged() {
  window.dispatchEvent(new Event('ba-asset-catalog-changed'));
}

dialog.addEventListener('ba-asset-launcher-open', () => {
  if (!busy) feedback('');
  run(()=>readLibrary());
});
node('refresh').addEventListener('click', () => run(async () => {
  feedback(node('match').hidden ? '正在刷新素材库…' : '正在按模型内容匹配已有缩略图，首次读取可能需要一点时间…');
  const refreshed = await request('/api/local-assets/refresh', {
    method:'POST', headers:{...headers,'Content-Type':'application/json'}, body:'{}',
  });
  notifyChanged();
  await readLibrary(refreshed);
  if (!refreshed.settings?.warning) feedback('素材库已刷新。');
}));
node('pick').addEventListener('click', () => node('files').click());
node('files').addEventListener('change',event=>{
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length) return;
  run(async () => {
    const kind = node('kind').value;
    let imported = 0, existing = 0;
    const failed = [];
    for (const [index, file] of files.entries()) {
      feedback(`正在导入 ${index+1} / ${files.length} 项…`);
      const params = new URLSearchParams({name:file.name,kind});
      try {
        const outcome = await request('/api/local-assets/import?'+params, {
          method:'POST', headers:{...headers,'Content-Type':'application/octet-stream'}, body:file,
        });
        imported += outcome.imported;
        existing += outcome.existing;
      } catch (error) {
        failed.push(`${file.name}（${error.message}）`);
      }
    }
    if (imported) notifyChanged();
    await readLibrary();
    const hint = kind==='role' && imported ? ' 在选角图鉴中点「本地导入」查看。' : '';
    const summary = `导入 ${imported} 个 GLB，已存在 ${existing} 个。` + hint;
    feedback(failed.length ? summary+' 未导入 '+failed.join('、') : summary,failed.length?'error':'');
  });
});
