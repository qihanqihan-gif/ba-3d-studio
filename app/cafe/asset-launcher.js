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
  missingPreviews = assets.filter(asset=>!asset.previewUrl).length;
  node('count').textContent = readable
    ? `${actors.length} 个角色造型 · ${assets.length} 个可扫描 GLB`
    : `${actors.length} 个角色造型 · 请在工作台所在电脑上管理素材`;
  node('previews').textContent = readable
    ? `已有 ${assets.length-missingPreviews} 张 · 待生成 ${missingPreviews} 张`
    : '请在工作台所在电脑上生成';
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
  feedback('正在刷新角色库…');
  const refreshed = await request('/api/local-assets/refresh', {
    method:'POST', headers:{...headers,'Content-Type':'application/json'}, body:'{}',
  });
  notifyChanged();
  await readLibrary(refreshed);
  if (!refreshed.settings?.warning) feedback('角色库已刷新。');
}));
node('pick').addEventListener('click', () => node('files').click());
node('files').addEventListener('change',event=>{
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length) return;
  run(async () => {
    let imported = 0, existing = 0;
    const failed = [];
    for (const [index, file] of files.entries()) {
      feedback(`正在导入 ${index+1} / ${files.length} 项…`);
      const params = new URLSearchParams({name:file.name,kind:node('kind').value});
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
    const summary = `导入 ${imported} 个 GLB，已存在 ${existing} 个。`;
    feedback(failed.length ? summary+' 未导入 '+failed.join('、') : summary,failed.length?'error':'');
  });
});
