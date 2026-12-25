// Only the public main README is read. No releases, analytics or user data are fetched.
export const build = '0.4.1-rc.1';
const repository = 'qihanqihan-gif/ba-3d-studio';
const source = 'https://raw.githubusercontent.com/'+repository+'/main/README.md';
const key = 'ba3d.github-check.v1';
const stable = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;

export function publishedVersion(text) {
  // The first explicit source-version label wins. Ignore historical, portable and preview links.
  const top = text.slice(0, 4096);
  for (const line of top.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:\*{2})?\[?(?:最新版本|当前正式版|正式版本|最新正式版)\s*[：:]?\s*v?(\d{1,6}\.\d{1,6}\.\d{1,6})(?=[\]\s*·]|$)/);
    if (match) return match[1];
  }
  return null;
}

export function isNewer(version, local = build) {
  if (!stable.test(version)) return false;
  const [core, flag] = local.split('-');
  const here = core.split('.').map(Number), remote = version.split('.').map(Number);
  for (let i=0;i<3;i++) if (remote[i] !== here[i]) return remote[i] > here[i];
  return Boolean(flag);
}

export function installVersionCheck(about) {
  const status = about.querySelector('#version-result');
  const button = about.querySelector('#check-version');
  const daily = about.querySelector('#daily-version');
  const opener = document.getElementById('stage-appearance-open');
  const tab = about.closest('[role="tabpanel"]');
  const notice = document.getElementById(tab.getAttribute('aria-labelledby'));
  const config = () => {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
  };
  const store = patch => {
    try { localStorage.setItem(key, JSON.stringify({...config(), ...patch})); }
    catch { daily.checked=false; }
  };
  function display(version) {
    const update = isNewer(version);
    const result = update ? '有可用更新，可前往项目主页查看。'
      : build.includes('-') ? '本机是较新的候选版。'
      : build === version ? '本机与主页版本一致。' : '本机版本较新。';
    status.textContent = 'GitHub 主页标注的正式版为 v'+version+'。'+result;
    for (const node of [opener,notice]) node?.classList.toggle('version-dot',update);
    if (opener) opener.title = update ? '发现新版本 v'+version+' · 设置 → 关于与杂项' : '设置';
  }
  async function check() {
    if (button.disabled) return;
    button.disabled=true;
    status.textContent='正在读取 GitHub 主页…';
    const controller = new AbortController();
    const timer=setTimeout(()=>controller.abort(),6000);
    try {
      const response=await fetch(source,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
        redirect:'error',signal:controller.signal});
      if (!response.ok) throw Error();
      const version=publishedVersion(await response.text());
      if (!version) {
        status.textContent='主页暂未标明正式版，可打开项目主页核对。';
        return;
      }
      display(version);
      store({time:Date.now(),version});
    } catch {
      status.textContent='本次未能读取 GitHub，稍后可重试。本地排演不受影响。';
    } finally {
      button.disabled=false;
      clearTimeout(timer);
    }
  }
  button.addEventListener('click',check);
  daily.addEventListener('change',()=>{
    store({auto:daily.checked});
    if (daily.checked) void check();
  });
  const saved=config();
  daily.checked=saved.auto===true;
  if (daily.checked) {
    if (typeof saved.version==='string' && stable.test(saved.version) && Date.now()-saved.time<86400000) {
      display(saved.version);
    } else {
      setTimeout(()=>{ if (daily.checked) void check(); },3000);
    }
  }
}
