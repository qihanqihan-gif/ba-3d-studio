// A transfer is only one part of a model load. Never derive bytes from the
// viewer's environment + decoding progress, or fetch a second copy for the UI.
export const slowLoadMs = 500;

function size(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KiB';
  return (n / 1048576).toFixed(2) + ' MiB';
}

export function transferLabel(loaded, total, done = false) {
  if (done) return {text:'正在解析模型' + (loaded ? ' · ' + size(loaded) : '')};
  if (!(total > 0) || loaded > total) return {text:'已读取 ' + size(loaded)};
  const fraction = loaded / total;
  return {text:Math.floor(100 * fraction) + '% · ' + size(loaded) + ' / ' + size(total), fraction};
}

// Both stage servers serve self-contained GLBs. For imports, consume a Blob
// or Response once. A missing or encoded Content-Length is not a byte total.
export async function modelBytes(input, notify) {
  const file = input instanceof Blob;
  const total = file ? input.size : input.headers.get('content-encoding') ? 0 :
    Number(input.headers.get('content-length')) || 0;
  const stream = file ? input.stream?.() : input.body;
  if (!stream?.getReader || !notify) {
    const data = await input.arrayBuffer();
    notify?.(transferLabel(data.byteLength, total, true));
    return data;
  }
  const reader = stream.getReader();
  let length = 0, data = null;
  const chunks = [];
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      if (!length && Number.isSafeInteger(total) && total > 0 && total <= 256 * 1048576)
        data = new Uint8Array(total);
      if (data && length + value.length > total) {
        chunks.push(data.subarray(0,length));
        data = null;
      }
      if (data) data.set(value,length);
      else chunks.push(value);
      length += value.byteLength;
      notify(transferLabel(length,total));
    }
  } finally { reader.releaseLock(); }
  notify(transferLabel(length,total,true));
  if (data) return length === data.length ? data.buffer : data.buffer.slice(0,length);
  const result = new Uint8Array(length);
  let pos = 0;
  for (const part of chunks) { result.set(part,pos); pos += part.byteLength; }
  return result.buffer;
}

// Reuse the pinned model-viewer loader's original Three.js ProgressEvent.
// The wrapper is scoped to the loader instance and automatically removed when
// the last listener leaves. No changes to fetch, vendor code or cache keys.
const observing = new WeakMap();
function symbolValue(object, name) {
  for (let owner = object; owner; owner = Object.getPrototypeOf(owner)) {
    const key = Object.getOwnPropertySymbols(owner).find(k => k.description === name);
    if (key) return object[key];
  }
}
export function observeModelBytes(viewer, source, report) {
  if (!report) return () => {};
  const expected = new URL(source,document.baseURI).href;
  let loader;
  try { loader = symbolValue(symbolValue(viewer,'renderer')?.loader,'loader'); }
  catch { return () => {}; }
  if (typeof loader?.load !== 'function' || !Object.isExtensible(loader)) return () => {};
  let state = observing.get(loader);
  if (!state) {
    const original = loader.load, own = Object.hasOwn(loader,'load');
    const listeners = new Map();
    function tracked(url, success, progress, ...args) {
      const callbacks = listeners.get(new URL(url,document.baseURI).href);
      if (!callbacks) return original.call(this,url,success,progress,...args);
      return original.call(this,url,success,event=>{
        progress?.(event);
        const total = event.lengthComputable ? event.total : 0;
        const display = transferLabel(event.loaded,total,total > 0 && event.loaded === total);
        for (const fn of callbacks) fn(display);
      },...args);
    }
    try { loader.load = tracked; } catch { return () => {}; }
    state = {listeners, tracked, original, own};
    observing.set(loader,state);
  }
  const subscribers = state.listeners.get(expected) ?? new Set();
  state.listeners.set(expected,subscribers);
  subscribers.add(report);
  return () => {
    subscribers.delete(report);
    if (!subscribers.size) state.listeners.delete(expected);
    if (!state.listeners.size && observing.get(loader) === state) {
      if (loader.load === state.tracked) {
        if (state.own) loader.load = state.original;
        else delete loader.load;
      }
      observing.delete(loader);
    }
  };
}

// Show a quiet label immediately in an empty dialog. Add the animated bar
// only if the operation lasts long enough to be noticed.
export function showCatalogWait(host, label, retry) {
  const panel = document.createElement('div');
  panel.className = 'catalog-wait';
  panel.setAttribute('role','status');
  panel.style.cssText='grid-column:1/-1;display:grid;justify-items:center;gap:12px;padding:30px 12px;color:#43625c;font-size:14px;text-align:center';
  panel.textContent = label;
  const meter = document.createElement('progress');
  meter.setAttribute('aria-label',label);
  meter.style.cssText='width:min(220px,75%);height:7px;accent-color:#087364';
  if (retry) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = '重试'; button.onclick = retry;
    panel.append(button);
  }
  host.replaceChildren(panel);
  const timer = !retry && setTimeout(()=>{if (panel.isConnected) panel.append(meter);},slowLoadMs);
  return () => {clearTimeout(timer); panel.remove();};
}

export function stageTransfer(view, name) {
  const box = document.createElement('div'), title = document.createElement('strong');
  const meter = document.createElement('progress'), detail = document.createElement('span');
  title.textContent = name;
  title.style.cssText='overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
  box.className = 'model-transfer';
  box.setAttribute('role','status');
  box.style.cssText='position:absolute;z-index:5;pointer-events:none;left:50%;top:12%;transform:translateX(-50%);width:min(330px,88%);padding:12px 16px;box-sizing:border-box;background:#15353fee;border:1px solid #fff4;border-radius:9px;color:#fff;display:grid;gap:6px;font-size:14px;line-height:1.45;font-variant-numeric:tabular-nums;box-shadow:0 4px 16px #00151f26';
  meter.max=1;meter.style.cssText='width:100%;height:7px;accent-color:#98f1d1';
  meter.setAttribute('aria-label','模型读取进度');
  detail.textContent='正在读取模型…';
  box.append(title,meter,detail);
  const timer = setTimeout(()=>view.append(box),slowLoadMs);
  return {
    begin(name,index,total) {
      title.textContent=(total>1 ? (index+1)+' / '+total+' · ' : '')+name;
      detail.textContent='正在读取模型…';
      meter.removeAttribute('value');
    },
    update({text,fraction}) {
      detail.textContent = text;
      if (fraction == null) meter.removeAttribute('value');
      else meter.value=fraction;
    },
    close(){clearTimeout(timer);box.remove();},
  };
}
