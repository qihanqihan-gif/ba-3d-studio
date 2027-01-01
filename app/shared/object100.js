import {photo103,name94} from '/gallery.js';
import {ready60} from './join60.js';
const styleId='object100-style';

function installStyle(){
  if(document.getElementById(styleId))return;
  const style=document.createElement('style');
  style.id=styleId;
  style.textContent=`
    .object100{position:relative;box-sizing:border-box;display:grid;grid-template-columns:40px minmax(0,1fr) auto auto;align-items:center;gap:8px;min-width:0;width:100%;flex:1 1 240px;padding:7px 8px;border:1px solid #c5ded7;border-radius:11px;background:#f5faf8;color:#184b42;font-size:13px;line-height:1.35}
    .object100 *{box-sizing:border-box}
    .object100.has-object101{
      grid-template-columns:40px minmax(0,1fr) 66px;grid-template-rows:auto auto;
      grid-template-areas:"portrait summary switch" "portrait summary aim";row-gap:4px}
    .object100.has-object101>.object100-thumb{grid-area:portrait}
    .object100.has-object101>.object100-main{grid-area:summary;display:flex;align-items:center;gap:3px 6px;flex-wrap:wrap;align-content:center}
    .object100.has-object101 .object100-name{flex-basis:100%;order:2;text-wrap:balance;line-height:1.42}
    .object100.has-object101>.object100-switcher{grid-area:switch}
    .object100.has-object101 .object100-switch{padding:6px 4px;line-height:18px;min-height:32px}
    .object100.has-object101>.object100-focus{grid-area:aim;width:100%;min-height:32px;height:32px}
    @media(pointer:coarse){.object100.has-object101 .object100-switch,.object100.has-object101>.object100-focus{min-height:42px;display:grid;place-items:center}}

    .object100-thumb{width:40px;height:40px;display:grid;place-items:center;overflow:hidden;border:1px solid #d2e4de;border-radius:8px;background:#e6f1ed;color:#28695f;font-size:15px;font-weight:700}
    .object100-thumb img{display:block;width:100%;height:100%;object-fit:contain}
    .object100-thumb img[hidden],.object100-fallback[hidden],.object100-instance[hidden]{display:none}
    .object100-main{display:grid;gap:2px;min-width:0}
    .object100-fallback svg{display:block}
    .object100-caption{color:#55766e;font-size:11px}
    .object100-name{min-width:0;overflow-wrap:anywhere;font-weight:700}
    .object100-instance{justify-self:start;padding:1px 6px;border:1px solid #bdd8ce;border-radius:999px;background:#e5f3ee;color:#185e52;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums}
    .object100 .object100-switcher{position:static;min-width:0;margin:0;border:0;padding:0}
    .object100-switch{position:relative;min-width:64px;min-height:38px;padding:8px 10px;border:1px solid #c5dcd5;border-radius:8px;background:white;color:#145f54;cursor:pointer;list-style:none;text-align:center;font-weight:650;white-space:nowrap}
    .object100-switch::-webkit-details-marker{display:none}
    .object100-switch:focus-visible,.object100-focus:focus-visible,.object100-list button:focus-visible{outline:2px solid #167b6b;outline-offset:2px}
    .object100-switch[aria-disabled=true]{opacity:.55;cursor:default}
    .object100-list{position:absolute;z-index:20;top:calc(100% + 4px);left:0;right:0;width:100%;max-height:min(300px,50vh);overflow:auto;padding:4px;border:1px solid #b9d7cd;border-radius:10px;background:#fff;box-shadow:0 8px 24px #163b3326}
    .object100-list button{display:grid;grid-template-columns:34px minmax(0,1fr) auto;align-items:center;gap:8px;width:100%;min-height:44px;padding:5px 7px;border:0;border-radius:7px;background:transparent;color:#204b43;text-align:left;cursor:pointer;font:inherit}
    .object100-list button:hover,.object100-list button[aria-selected=true]{background:#eaf5f1}
    .object100-list .object100-thumb{width:34px;height:34px;border-radius:7px;font-size:13px}
    .object100-list-name{min-width:0;overflow-wrap:anywhere}
    .object100-empty{color:#617c74;font-weight:500}
    .object100 .object100-focus{width:auto;min-width:61px;height:38px;padding:0 7px;white-space:nowrap;border:1px solid #c5dcd5;border-radius:8px;background:#eaf5f1;color:#075e52;font-size:13px;font-weight:650;line-height:1;cursor:pointer}
    .object100-focus:disabled{opacity:.5;cursor:default}
    .object100-source{position:absolute!important;width:1px!important;height:1px!important;margin:-1px!important;padding:0!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;clip-path:inset(50%)!important;white-space:nowrap!important;border:0!important}
    @media(max-width:520px){.object100{grid-template-columns:40px minmax(0,1fr) auto auto;gap:6px;padding:6px}.object100-switch{min-width:58px;padding-inline:7px}.object100 .object100-focus{min-width:55px;padding:0 4px}}
  `;
  document.head.append(style);
}

function categoryMark(kind){
  const node=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const mark=document.createElementNS(node.namespaceURI,'path');
  for(const [name,value] of Object.entries({width:22,height:22,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))node.setAttribute(name,value);
  mark.setAttribute('d',kind==='furniture'?'M6 12V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6 M4 18h16v-6a1.5 1.5 0 0 0-3 0v2H7v-2a1.5 1.5 0 0 0-3 0z M6 18v2 M18 18v2':kind==='actor'?'M8 8a4 4 0 1 1 8 0 4 4 0 1 1-8 0 M4 21a8 7 0 0 1 16 0':'M12 3l9 5v9l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v8');
  node.append(mark);return node;
}

const portrait100=new Map();
window.addEventListener('storage',e=>{
  if(!e.key||e.key.startsWith('ba094:photo:')){
    portrait100.clear();
    document.querySelectorAll('#objects,#object-select').forEach(el=>el.objectPreview100?.refresh());
  }
});
// An actor may have a generated portrait, a versioned file icon, or neither.
// The catalogue already knows the right thumbnail. Never synthesize a URL from its ID.
const headIcons102=new Map();
function sceneHead102(id){
  if(headIcons102.has(id))return headIcons102.get(id);
  headIcons102.set(id,'');
  fetch('/api/studio-actor/'+encodeURIComponent(id),{cache:'no-store'})
    .then(res=>res.ok?res.json():null)
    .then(actor=>{
      if(!actor||actor.id!==id||typeof actor.icon!=='string')return;
      const url=new URL(actor.icon,location.origin);
      if(url.origin!==location.origin||!/^\/(?:icons|portraits46)\/[A-Za-z0-9_~.%-]+$/.test(url.pathname))return;
      const file=decodeURIComponent(url.pathname.split('/').pop());
      if(url.pathname.startsWith('/icons/')?file!==id:file!==id+'.webp')return;
      // In the action-room origin icons use bare IDs. The two scene servers use r11 IDs.
      const path=url.pathname.startsWith('/icons/')?'/icons/r11:'+encodeURIComponent(id):url.pathname;
      headIcons102.set(id,path+url.search);
      // Resolve against the current selection again so a slow request can't replace another actor.
      document.querySelectorAll('#objects,#object-select').forEach(el=>el.objectPreview100?.refresh());
    }).catch(()=>{ /* keep the ordinary fallback */ });
  return '';
}
function savedAssemblyIcon(assetId){
  const match=/^local:([a-f0-9]{64})$/i.exec(String(assetId||''));
  if(!match)return '';
  const hash=match[1];
  if(portrait100.has(hash))return portrait100.get(hash);
  let result='';
  try{
    const image=localStorage.getItem('ba094:photo:'+hash);
    if(image?.startsWith('data:image/webp;base64,UklGR')&&image.length<=28000)result=image;
  }catch{}
  // New browsers have no photo of this composite. Preserve the exact registered head ID.
  const head=ready60(hash)?.head;
  if(!result&&/^[a-zA-Z0-9_~-]{1,96}$/.test(head||''))result=sceneHead102(head);
  if(result)portrait100.set(hash,result);
  return result;
}

function infoFor(option){
  const kind=option.dataset.objectType||(/^(?:actor):/.test(option.value)?'actor':/^item:/.test(option.value)?'furniture':'object');
  const rawLabel=String(option.dataset.objectLabel||option.textContent||'场上对象').replace(/^\s*\d+\s*[·.]\s*/,'').trim()||'场上对象';
  const id=option.dataset.objectAssetId;
  const label=kind==='actor'?name94(id,rawLabel):rawLabel;
  const key=option.dataset.objectIdentity||kind+'\u0000'+label.normalize('NFKC').toLocaleLowerCase();
  return {value:option.value,kind,label,key,icon:savedAssemblyIcon(id)||(kind==="actor"?photo103(id,option.dataset.objectIcon||option.dataset.icon):option.dataset.objectIcon||option.dataset.icon),title:option.title||label};
}

export function mountObjectPreview100({select,focus}){
  if(!select)return null;
  if(select.objectPreview100)return select.objectPreview100;
  installStyle();
  const root=document.createElement('section');
  root.className='object100';
  root.setAttribute('aria-label','当前对象');
  const thumb=document.createElement('span');
  thumb.className='object100-thumb';
  thumb.setAttribute('aria-hidden','true');
  const image=document.createElement('img');
  image.alt='';image.loading='lazy';image.decoding='async';image.hidden=true;
  const fallback=document.createElement('span');
  fallback.className='object100-fallback';
  thumb.append(image,fallback);
  const main=document.createElement('div');
  main.className='object100-main';
  const caption=document.createElement('span');
  caption.className='object100-caption';caption.textContent='当前对象';caption.hidden=select.id==='object-select';
  const name=document.createElement('strong');
  name.className='object100-name';name.textContent='场上暂无对象';
  const instance=document.createElement('span');
  instance.className='object100-instance';instance.hidden=true;
  main.append(caption,name,instance);
  const switcher=document.createElement('details');
  switcher.className='object100-switcher';
  const summary=document.createElement('summary');
  summary.className='object100-switch';
  summary.textContent='切换 ▾';
  const list=document.createElement('div');
  list.className='object100-list';
  list.setAttribute('aria-label','场上对象');
  switcher.append(summary,list);
  const aim=document.createElement('button');
  aim.type='button';aim.className='object100-focus';aim.textContent='◎ 对准';
  aim.title='把镜头对准当前对象';aim.setAttribute('aria-label','把镜头对准当前对象');
  aim.addEventListener('click',()=>focus?.());
  root.append(thumb,main,switcher,aim);
  select.insertAdjacentElement('beforebegin',root);
  select.classList.add('object100-source');
  select.setAttribute('aria-hidden','true');
  select.tabIndex=-1;
  let lastRenderKey='';

  function thumbFor(host,src,kind){
    const img=host.querySelector('img');
    const empty=host.querySelector('.object100-fallback');
    if(empty.dataset.kind!==kind){empty.replaceChildren(categoryMark(kind));empty.dataset.kind=kind;}
    img.onerror=()=>{img.dataset.failedSrc=img.getAttribute('src')||'';img.hidden=true;empty.hidden=false};
    const failed=Boolean(src)&&img.dataset.failedSrc===src;
    empty.hidden=Boolean(src)&&!failed;
    img.hidden=!src||failed;
    if(src&&img.getAttribute('src')!==src){delete img.dataset.failedSrc;img.src=src;}
    if(!src){img.removeAttribute('src');delete img.dataset.failedSrc;}
  }
  function refresh(){
    const options=[...select.options].filter(option=>option.value&&!option.disabled);
    const entries=options.map(infoFor);
    const renderKey=JSON.stringify([select.value,select.disabled,entries.map(entry=>[entry.value,entry.kind,entry.label,entry.key,entry.icon,entry.title])]);
    if(renderKey===lastRenderKey)return;
    lastRenderKey=renderKey;
    const totals=new Map();
    for(const entry of entries)totals.set(entry.key,(totals.get(entry.key)||0)+1);
    const seen=new Map();
    for(const entry of entries){entry.ordinal=(seen.get(entry.key)||0)+1;seen.set(entry.key,entry.ordinal);entry.total=totals.get(entry.key)||1;}
    const selected=entries.find(entry=>entry.value===select.value);
    root.classList.toggle('has-object101',Boolean(selected));
    name.textContent=selected?.label||'场上暂无对象';
    name.title=selected?.title||name.textContent;
    name.classList.toggle('object100-empty',!selected);
    instance.hidden=!selected||selected.total<2;
    instance.textContent=selected&&selected.total>1?'#'+selected.ordinal:'';
    thumbFor(thumb,selected?.icon||'',selected?.kind||'object');
    aim.disabled=!selected||select.disabled;
    summary.setAttribute('aria-disabled',String(entries.length<2||select.disabled));
    summary.title=entries.length<2?'添加更多对象后可切换':`切换场上对象，共 ${entries.length} 个`;
    if(entries.length<2||select.disabled)switcher.open=false;
    list.replaceChildren();
    if(!entries.length){
      const empty=document.createElement('span');empty.className='object100-empty';empty.textContent='场上暂无对象';list.append(empty);
      switcher.open=false;
      return;
    }
    for(const entry of entries){
      const button=document.createElement('button');
      button.type='button';button.dataset.value=entry.value;
      button.disabled=select.disabled;
      button.setAttribute('aria-selected',String(entry.value===select.value));
      button.setAttribute('aria-label','选择'+entry.label+(entry.total>1?' #'+entry.ordinal:''));
      const preview=document.createElement('span');preview.className='object100-thumb';preview.setAttribute('aria-hidden','true');
      preview.append(document.createElement('img'),document.createElement('span'));
      preview.lastElementChild.className='object100-fallback';
      thumbFor(preview,entry.icon,entry.kind);
      const text=document.createElement('span');text.className='object100-list-name';text.textContent=entry.label;text.title=entry.title;
      const badge=document.createElement('span');badge.className='object100-instance';badge.hidden=entry.total<2;badge.textContent=entry.total>1?'#'+entry.ordinal:'';
      button.append(preview,text,badge);
      button.addEventListener('click',()=>{
        if(select.disabled)return;
        switcher.open=false;
        if(select.value===entry.value){refresh();return;}
        select.value=entry.value;
        select.dispatchEvent(new Event('change',{bubbles:true}));
        refresh();
      });
      list.append(button);
    }
  }
  summary.addEventListener('click',event=>{
    if(select.disabled||[...select.options].filter(option=>option.value&&!option.disabled).length<2){event.preventDefault();return;}
  });
  switcher.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.isComposing&&switcher.open){e.preventDefault();e.stopPropagation();switcher.open=false;summary.focus();}
  });
  document.addEventListener('pointerdown',e=>{if(switcher.open&&!switcher.contains(e.target))switcher.open=false;});
  switcher.addEventListener('focusout',e=>{if(e.relatedTarget&&!switcher.contains(e.relatedTarget))switcher.open=false;});
  select.addEventListener('change',refresh);
  window.addEventListener('gallery-photos103',refresh);
  const observer=new MutationObserver(refresh);
  observer.observe(select,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['disabled','data-object-label','data-object-icon','data-object-type','data-object-identity','data-object-asset-id']});
  const api={refresh,focus:()=>summary.focus({preventScroll:true}),focusTarget:()=>summary,destroy(){window.removeEventListener('gallery-photos103',refresh);observer.disconnect();root.remove();select.classList.remove('object100-source');select.removeAttribute('aria-hidden');select.removeAttribute('tabindex');delete select.objectPreview100;}};
  select.objectPreview100=api;
  refresh();
  return api;
}

// Only the manual focus gesture interpolates. Loads, restores and exports stay exact.
let focusFrame101=0;
export function stopFocus101(){
  cancelAnimationFrame(focusFrame101);
  focusFrame101=0;
}
export function easeFocus101(update,valid){
  stopFocus101();
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){update(1);return}
  const start=performance.now(),step=at=>{
    focusFrame101=0;
    if(!valid()||document.hidden)return;
    const t=Math.min(1,Math.max(0,(at-start)/260));
    update(t*t*(3-2*t));
    if(t<1)focusFrame101=requestAnimationFrame(step);
  };
  focusFrame101=requestAnimationFrame(step);
}
for(const type of ['pointerdown','wheel','keydown','pagehide','visibilitychange']){
  window.addEventListener(type,stopFocus101,{capture:true,passive:true});
}
