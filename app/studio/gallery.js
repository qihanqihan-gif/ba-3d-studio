import {availableSamples} from '/fitting-data.js';
import {showCatalogWait} from '/shared/load-progress.js';
import {createPickerShell, hidePickerSelect, pickerButton as button, pickerElement as element,
  renderPickerCategories} from '/shared/asset-picker.js';

const normalize = text => String(text ?? '').normalize('NFKC').toLocaleLowerCase().replaceAll('乐队','乐团');
const queryTokens = query => normalize(query).trim().split(/\s+/).filter(Boolean);
const matchesTerms = (terms,tokens) => tokens.every(token => terms.some(term => term.includes(token)));
const extraPhotos94={"jp42_gacha_arona":"data:image/webp;base64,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","jp42_gacha_plana":"data:image/webp;base64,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"};
const libraryId = id => id.startsWith('r11:') ? id.slice(4) : id;
// Keep existing catalog IDs stable. Display names and search aliases serve separate purposes.
const packInfo = fetch('/api/packs').then(r=>r.ok?r.json():null).catch(()=>null);
const readRecords = url => fetch(url).then(r => r.ok ? r.json() : null).catch(() => null);
const classLabels = {
  student: '学生',
  npc: 'NPC',
  assembled: '我的人物',
  enemy: '敌方',
  furniture: '家具原班',
};

function mainClass(id, meta) {
  // A source marker is authoritative.  local-* is only an implementation ID
  // and must not turn an existing library character into a local import.
  if (meta?.sourceKind === 'persistent') return 'local';
  if (meta?.sourceKind === 'temporary') return 'temporary';
  if (id.startsWith('local:')) return 'temporary';
  return Object.hasOwn(classLabels, meta?.primaryClass) ? meta.primaryClass : 'other';
}

// One selectable ID per appearance. Families never replace IDs in the picker.
export function describeForm(option, actor) {
  if(name94(actor.id,'')){
    option.dataset.label=name94(actor.id); option.text=option.dataset.label;
  }
  if(actor.userOwned) option.dataset.userOwned='1';
  else delete option.dataset.userOwned;
  if (actor.sourceKind) option.dataset.sourceKind = actor.sourceKind;
  if (actor.sourceLabel) option.dataset.sourceLabel = actor.sourceLabel;
  // Standard student retargeting fields live under jp42.  A library-only
  // native-only actor (e.g. a gacha performance model) still needs the same
  // warning even when it has no jp42 metadata.
  if(actor.motionPolicy==='native-only') option.dataset.native='1';
  if (!actor.jp42) return;
  if(actor.primaryClass) option.dataset.actorClass=actor.primaryClass;
  option.dataset.family=libraryId(actor.id||'')===race103?'拉娜（红冬赛车·步行）':actor.jp42.family;
  option.dataset.pack=actor.jp42.sourceId || actor.packId || '';
  option.dataset.sourceLabel=actor.jp42.sourceLabel || actor.jp42.origin69 || '';
  if(actor.jp42.batch69){
    option.dataset.origin69=actor.jp42.origin69;
    option.dataset.hint=(actor.aliases||[]).filter(x=>x!==actor.sourceName && x!==actor.jp42.origin69).join(' · ');
  }
  if(actor.jp42.key?.endsWith('_Colour')) option.dataset.tint='1';
  option.dataset.form=actor.jp42.form;
  option.dataset.actions=String(actor.jp42.clips.length);
  if(actor.jp42.source58){
    option.dataset.source58='1';
    option.dataset.poses=String(actor.jp42.poses||0);
  }
  if(actor.jp42.overlay51){
    option.dataset.extra51=String(actor.jp42.clips.length-actor.jp42.baseCount);
    option.dataset.poses=String(actor.jp42.poses||0);
  }
  if(actor.jp42.trial46){
    option.dataset.field46='1';
    option.dataset.poses=String(actor.jp42.poses||0);
  }
}

// Portraits are keyed by the saved bytes. No extra viewer, server writes or GLB loads.
const saved94 = id => /^(?:r11:)?saved-([a-f0-9]{64})$/.exec(id)?.[1] || '';
const prefix94 = 'ba094:photo:';
const portraits94 = new Map();
const home94 = document.referrer ? new URL(document.referrer).origin : '';
const valid94 = raw => typeof raw==='string' && raw.length<=28000 && /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(raw);
function read94(hash){
  if (!hash) return '';
  if (portraits94.has(hash)) return portraits94.get(hash);
  try {
    const raw=localStorage.getItem(prefix94+hash);
    if(valid94(raw)){portraits94.set(hash,raw);return raw;}
  }catch{}
  return '';
}
function sync94(hash,raw) {
  if(!valid94(raw) || !/^[a-f0-9]{64}$/.test(hash) || portraits94.get(hash)===raw)return;
  portraits94.set(hash,raw);
  window.dispatchEvent(new Event('ba-photos94'));
}
// The studio iframe may be assigned a new local port each launch. The parent
// keeps a bounded thumbnail cache and only answers its own studio frame.
if(parent!==window && home94){
  window.addEventListener('message', e=>{
    if(e.source!==parent||e.origin!==home94||e.data?.type!=='ba-photos94'||!Array.isArray(e.data.rows))return;
    for(const [hash,raw] of e.data.rows)sync94(hash,raw);
  });
}
function pull94(rows){
  if(parent===window||!home94)return;
  const hashes=rows.map(a=>saved94(a.id)).filter(h=>h&&!portraits94.has(h));
  if(hashes.length)parent.postMessage({type:'ba-read94',hashes},home94);
}
export function photoSlot94(button,label,row) {
  const key=JSON.stringify([row?.id,label,row?.url]);
  if(button.dataset.image94===key)return;
  button.dataset.image94=key;
  const pic=portrait(label,row?.url,(img,url)=>{img.src=url;});
  const name=element('span','name94',label);
  button.replaceChildren(pic,name);
  button.title=label;
}
export async function take94(stage,id,valid){
  const hash=saved94(id);
  if(!hash || read94(hash) || !valid())return;
  try{
    for(let attempt=0;attempt<3;attempt++){
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      if(!valid()||!stage.loaded||!stage.modelIsVisible||new URL(stage.src,location.href).pathname!=='/models/'+id)return;
      const img=await createImageBitmap(await stage.toBlob({mimeType:'image/png'}));
      if(!valid()){img.close();return;}
      const canvas=document.createElement('canvas'), n=256;
      canvas.width=canvas.height=n;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(img,0,0,n,n);
      const data=ctx.getImageData(0,0,n,n).data;
      let l=n,r=0,t=n,b=0;
      for(let i=3;i<data.length;i+=4)if(data[i]>90){
        const x=(i>>2)%n,y=(i>>2)/n|0;
        l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=Math.max(b,y);
      }
      if(b-t<16||r-l<5||(b-t>251&&r-l>251)){img.close();continue;}
      const width=(r-l+1)*img.width/n, height=(b-t+1)*img.height/n;
      const scale=120/Math.max(width,height);
      canvas.width=canvas.height=128;
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(img,64-(l+r+1)*img.width/n/2*scale,64-(t+b+1)*img.height/n/2*scale,img.width*scale,img.height*scale);
      img.close();
      const raw=canvas.toDataURL('image/webp',.9);
      if(valid()&&valid94(raw)){
        sync94(hash,raw);
        if(parent!==window&&home94)parent.postMessage({type:'ba-photo94',hash,raw},home94);
      }
      return;
    }
  }catch{/* Optional photo: leave identifier and allow the saved model to work. */}
}
const race103='jp42_r69_d43258f2ce2d32ea68';
export const name94=(key,label)=>libraryId(key||'')===race103?'拉娜（红冬赛车·步行）':libraryId(key||'')==='jp42_r69_b6a8dab44079e9cd78'?'小雪（兔女郎）':label;
const galleryPhotos103=new Map();
const photoData103=readRecords('/gallery/catalog.json').then(data=>{
  for(const item of data?.records||[])galleryPhotos103.set(item.id,item);
  window.dispatchEvent(new Event('gallery-photos103'));
  return data;
});
export function photo103(key,icon=''){
  const id=libraryId(String(key||''));
  const rec=galleryPhotos103.get(id);
  return read94(saved94(id)) || icon || (Object.hasOwn(extraPhotos94,id)&&extraPhotos94[id]) || (rec?.image?'/gallery/'+encodeURIComponent(rec.image):'');
}
function portrait(label, url, onImage) {
  const wrap = element('span', 'gallery-portrait');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.append(element('span', 'gallery-initial', Array.from(label || '—')[0]));
  if (url) {
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', () => wrap.querySelector('.gallery-initial')?.remove(), {once:true});
    img.addEventListener('error', () => img.remove(), {once:true});
    onImage(img, url);
    wrap.append(img);
  }
  return wrap;
}

export function createGalleryPicker({id = 'ba-gallery', inputId, gridId} = {}) {
  const catalog = new Map(), identities = new Map();
  const pending = new WeakMap();
  let waiting = null, stopWait;
  function loadState(select, label, retry) {
    if (label) pending.set(select,{label,retry});
    else pending.delete(select);
    if (active?.select === select) render();
  }
  let active = null, groupId = '', previousGroup = '', scope = 'all';
  let capability69 = null, capabilityModule69 = null, capabilityLoad69 = null;
  function ensureCapability69() {
    if (capability69) return Promise.resolve(capability69);
    if (!capabilityLoad69) {
      capabilityLoad69 = import('/shared/look-capabilities69.js')
        .then(module => { capabilityModule69 = module; return module.loadLookCapabilities69(); })
        .catch(() => null)
        .then(index => {
          capability69 = index;
          if (!index) capabilityLoad69 = null;
          // A late capability response must not replace the selected tile or steal focus.
          if (index && dialog.open && capabilityEntry69()) {
            for (const card of grid.querySelectorAll('button[data-value]')) {
              if (!card.querySelector('.gallery-capability')) appendCapability69(card, {
                id:card.dataset.value,label:card.querySelector('.gallery-name')?.textContent||'',
                choice:{allowed:!card.disabled}
              });
            }
          }
          return index;
        });
    }
    return capabilityLoad69;
  }
  function capabilityEntry69() {
    const view = active?.currentView;
    if (view?.entry) return view.entry;
    if (view?.assemblyFilter) return 'assembly';
    return ['head','body'].includes(view?.purpose || active?.part) ? 'studio' : '';
  }
  function appendCapability69(card, row) {
    const entry = capabilityEntry69();
    if (entry==='assembly' && id==='independent-picker91') return;
    if (!entry || !capability69 || !capabilityModule69) return;
    const view = active?.currentView;
    const info = capabilityModule69.lookSummary69(capability69, {
      id: row.id, entry, part: view?.purpose || active?.part, peerId: view ? view.peerId : active?.peerId,
      blocked: row.choice?.allowed === false
    });
    if (!info?.brief) return;
    const {brief,hint} = info;
    const note = element('small', 'gallery-capability', brief);
    note.style.cssText = 'display:block;grid-column:1/-1;max-width:100%;color:#5d706b;font-size:11px;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:3px';
    const detail = hint + '。组装结果仅指独立底模，试穿与动作需要另查。';
    card.title = [card.title, detail].filter(Boolean).join(' · ');
    const aria = card.getAttribute('aria-label') || row.label;
    card.setAttribute('aria-label', [aria, detail].filter(Boolean).join('，'));
    card.append(note);
  }
  const {dialog, toolbar, search, status, results:grid, open:show} = createPickerShell({
    id, inputId, resultsId:gridId, resultClass:'ba-gallery-grid',
    placeholder:'搜索角色、别名、活动或编号',
    columns:() => getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    onClose:() => {stopWait?.(); waiting=null; imageObserver?.disconnect(); grid.replaceChildren(); active = null;},
  });
// Same inventory, rule callbacks and keyboard navigation as the full picker.
  // Pinning is scoped to draft preparation. A change here never starts assembly.
  const wide94=matchMedia('(min-width:1220px) and (min-height:600px)');
  const dock94=button('dock94','连续挑选');
  dock94.hidden=true;
  const heading94=dialog.querySelector('.gallery-heading');
  const picked94=element('div','picked94');
  picked94.hidden=true; picked94.setAttribute('role','status');
  heading94.insertBefore(dock94,heading94.querySelector('.gallery-close'));
  dialog.insertBefore(picked94,grid);
  function mark94(){
    const compact=dialog.classList.contains('aside94');
    dock94.setAttribute('aria-pressed',String(compact));
    dock94.textContent=compact?'展开图鉴':'连续挑选';
    picked94.hidden=!compact;
    if(!compact)return;
    const opt=active?.select?.selectedOptions[0];
    const row=opt&&info([...active.currentView.inventory.options].find(o=>o.value===opt.value)||opt);
    const caption=dialog.dataset.purpose==='head'?'头部':'身体';
    const done=button('done94','收起，保留草稿');
    done.onclick=()=>dialog.close();
    const label=row?.label||opt?.text||'待选择';
    picked94.replaceChildren(portrait(label,row?.url,(i,u)=>{i.src=u;}),
      element('strong','',caption+'草稿 · '+label),done);
  }
  function resetDock94(){
    dialog.classList.remove('aside94');
    mark94();
  }
  dock94.onclick=()=>{
    if(!wide94.matches||!dialog.open||id!=='independent-picker91')return;
    // Preserve the first visible item, not pixels from a grid with a different column count.
    const top=grid.getBoundingClientRect().top;
    const item=Array.from(grid.children).find(el=>el.getBoundingClientRect().bottom>top+4);
    const delta=item?Math.max(0,top-item.getBoundingClientRect().top):0;
    dialog.classList.toggle('aside94');mark94();
    if(item)grid.scrollTop+=item.getBoundingClientRect().top-grid.getBoundingClientRect().top+delta;
  };
  function resize94(){
    dock94.hidden=!wide94.matches||id!=='independent-picker91';
    if(dock94.hidden)resetDock94();
  }
  dialog.addEventListener('close',resetDock94);
  wide94.addEventListener('change',resize94);
  resize94();
  const clear = button('gallery-clear', '清除');
  // Explicitly opt in per entry. Stage, furniture and other callers retain
  // their own selection and filtering semantics.
  const guidance = element('p','gallery-guidance');
  guidance.hidden=true;
  guidance.id=id+'-guidance';
  toolbar.before(guidance);
  clear.setAttribute('aria-label', '清除搜索和筛选');
  const filters = element('div', 'picker-categories');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', '角色类型');
  toolbar.append(clear);
  let installation=null;
  const aliases=new Map();
  packInfo.then(info=>{
    installation=info;
    for(const [id,rec] of Object.entries(info?.aliases||{})) aliases.set(id,rec);
    if(active)render();
  });
  let pack='';
  const packSelect=element('select','gallery-pack');
  packSelect.setAttribute('aria-label','按扩展内容筛选');
  packSelect.addEventListener('change',()=>{pack=packSelect.value;groupId='';render(true);});
  const line=element('div','gallery-filter-line');
  line.append(filters,packSelect);
  toolbar.after(line);
  const back = button('gallery-back', '返回角色列表');
  const groupTitle = element('strong', 'gallery-group-title');
  const count = element('span', 'gallery-count');
  count.setAttribute('role', 'status');
  const grouped = element('input');
  grouped.type='checkbox';
  const fold=element('label','gallery-fold');
  fold.append(grouped,'合并显示同一学生');
  grouped.addEventListener('change',()=>{groupId='';render(true);});
  // Trial eligibility is a property of the exact costume, independent of its class or source.
  let candidates=null;
  const onlyFits=element('input');
  onlyFits.type='checkbox';
  const fitFilter=element('label','gallery-fold gallery-fitting');
  fitFilter.hidden=true;
  const fitCaption = document.createTextNode('只看可试穿');
  fitFilter.append(onlyFits,fitCaption);
  onlyFits.addEventListener('change',()=>{groupId='';render(true);});
  const eligible=o=>o.dataset.userOwned!=='1' && o.dataset.ready!=='false' && candidates?.has(libraryId(o.value));
  const range68=element('select','gallery-range68');
  range68.setAttribute('aria-label','按当前搭配筛选');
  range68.style.cssText='width:auto;max-width:100%;min-height:32px';
  range68.hidden=true;
  for(const [key,label] of [['','全部搭配状态'],...(id==='independent-picker91'?[]:[['match','只看可选']]),...(id==='independent-picker91'?[['played102','双向均试播过'],['calm102','双向领口抽查无提示'],['care102','此向需留意领口']]:[]),['verified','此方向已组装'],['recent','新增搭配'],...(id==='independent-picker91'?[]:[['mutual','双向搭配']])])range68.add(new Option(label,key));
  range68.addEventListener('change',()=>{groupId='';render(true);});
  const inRange=rule=>!range68.value||!!rule?.[range68.value];
  status.append(back, groupTitle, fold, fitFilter, range68, count);
  const compact95=matchMedia('(max-width:620px)');
  const more95=button('more95','筛选');
  const refine95=element('div','refine95');
  let expanded95=false;
  function filters95(){
    if(id!=='independent-picker91')return;
    const small=compact95.matches;
    more95.hidden=!small;
    refine95.hidden=!small||!expanded95;
    more95.setAttribute('aria-expanded',String(small&&expanded95));
    const n=Number(Boolean(range68.value))+Number(Boolean(pack));
    more95.textContent=(expanded95?'收起筛选':'筛选')+(n?' · '+n:'')+(expanded95?' ▴':' ▾');
    if(small && packSelect.parentElement!==refine95)refine95.append(packSelect,range68);
    if(!small && packSelect.parentElement!==line){line.append(packSelect);status.insertBefore(range68,count);}
  }
  if(id==='independent-picker91'){
    refine95.id='advanced-picker95';
    more95.setAttribute('aria-controls',refine95.id);
    more95.onclick=()=>{expanded95=!expanded95;filters95()};
    status.insertBefore(more95,count);
    status.after(refine95);
    compact95.addEventListener('change',filters95);
    dialog.addEventListener('close',()=>{expanded95=false;filters95()});
    filters95();
  }
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', '可选择的角色与造型');
  const empty = element('p', 'gallery-empty', '没有匹配的角色或造型。');
  dialog.append(empty);

  const imageObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting || !grid.contains(target) || target.hasAttribute('src')) continue;
      target.src = target.dataset.galleryUrl;
      imageObserver.unobserve(target);
    }
  }, {root:grid}) : null;
  function observeImage(img, url) {
    if (!imageObserver) { img.loading = 'lazy'; img.src = url; return; }
    img.dataset.galleryUrl = url;
    imageObserver.observe(img);
  }

  function searchTerms(value, label, sourceName, ...extra) {
    const id = libraryId(value);
    const r = catalog.get(id), meta = identities.get(id);
    return [
      id, value, label, sourceName, ...extra, r?.label, r?.sourceName, r?.en, r?.jp, r?.outfit,
      ...(aliases.get(id)?.terms || []), ...(r?.aliases ?? []), meta?.name, meta?.outfit, ...(meta?.aliases ?? []),
    ].map(normalize).filter(Boolean);
  }
  function matchesModel(def, query) {
    return matchesTerms(searchTerms(def.id,def.name,def.sourceName),queryTokens(query));
  }
  function info(option) {
    const id = libraryId(option.value);
    const r = catalog.get(id);
    const meta = identities.get(id);
    const original = name94(id,option.dataset.label || r?.label || option.text);
    const label = option.dataset.source58 ? original.replace(' · 关卡原件',' · 关卡') : original;
    const sourceName = option.title || r?.sourceName;
    const declaredClass = option.dataset.actorClass;
    const sourceKind = option.dataset.sourceKind;
    const primaryClass = sourceKind === 'persistent' ? 'local' : sourceKind === 'temporary' ? 'temporary'
      : Object.hasOwn(classLabels,declaredClass) ? declaredClass : mainClass(id,meta);
    const original96=option.dataset.portrait96&&Array.from(document.getElementById('target')?.options||[]).find(o=>o.value===option.dataset.portrait96&&!o.dataset.portrait96);
    const url = photo103(id,option.dataset.icon || (original96?info(original96).url:''));
    const terms = searchTerms(option.value,label,sourceName,original,option.text,option.dataset.aliases,option.dataset.origin69,id===race103?'红冬赛车 · 步行 拉娜 兰娜 古畑 拉娜 Rana CH0322':id==='jp42_r69_b6a8dab44079e9cd78'?'黑崎小雪 黑琦小雪 小雪 兔女郎 白兔单位 · 千年 · 机枪 千年白兔 白兔 Koyuki':'');
    return {id:option.value, primaryClass, meta, label, sourceName, url, terms, option, form:option.dataset.form,
      sourceKind, sourceLabel:option.dataset.sourceLabel || ''};
  }

  function groupOptions(inventory,decisions) {
    const groups = new Map();
    for (const option of inventory) {
      if ((!option.value && option.dataset.pickEmpty === undefined) || (!decisions && option.disabled)) continue;
      if(onlyFits.checked&&!(decisions?decisions.get(option)?.match:eligible(option)))continue;
      if(!inRange(decisions?.get(option)))continue;
      const row = info(option);
      row.choice=decisions?.get(option);
      if(scope!=='all' && row.primaryClass!==scope) continue;
      if(pack && option.dataset.pack!==pack) continue;
      const studentGroup = grouped.checked && !row.form && row.primaryClass !== 'local' && row.meta?.type === 'student' && row.meta.group;
      const key = studentGroup || row.id;
      if (!groups.has(key)) groups.set(key, {key, name:row.meta?.name || row.label, rows:[]});
      groups.get(key).rows.push(row);
    }
    for (const group of groups.values()) {
      group.rows.sort((a,b) => Number(Boolean(b.meta?.original)) - Number(Boolean(a.meta?.original)));
    }
    return groups;
  }

  function tile(group, row, expands) {
    const label = expands ? group.name : row.label;
    const card = button('ba-gallery-item');
    function finish(){
      if(!row.choice)return card;
      const current=active.selectedValue!==null && row.id===active.selectedValue;
      const n=expands?group.rows.filter(x=>x.choice.allowed).length:0;
      const {allowed,note,tone}=expands
        ? {allowed:n>0,note:n+' / '+group.rows.length+' 可选',tone:n?'fit':'off'}
        : row.choice;
      card.disabled=!allowed;
      card.dataset.tone=tone||'plain';
      if(current&&!expands)card.append(element('span','gallery-pick-mark','已选'));
      if(note){
        card.append(element('span','gallery-use',note));
        card.title=[card.title,note].filter(Boolean).join(' · ');
      }
      const aria=card.getAttribute('aria-label')||label;
      card.setAttribute('aria-label',[aria,current&&!expands?'已选':'',note].filter(Boolean).join('，'));
      return card;
    }
    if(row.form){
      const {family, form, actions,pack:source,native,tint}=row.option.dataset;
      const badge=row.option.dataset.origin69 || (source==='sports'?'运动会 · 共享动作':source==='source58'?'关卡动作':
        source==='extra51'?'含扩展动作':tint?'配色近似':native?'建议用本人动作':'扩展造型');
      card.dataset.value=row.id;
      card.dataset.form=form;
      const poses=Number(row.option.dataset.poses||0);
      const detail=row.option.dataset.extra51 ? '关卡 '+row.option.dataset.extra51+' 段' :
        poses ? (Number(actions)-poses)+' 动作 · '+poses+' 姿势' : actions+' 段动作';
      card.setAttribute('aria-label',label+'，'+detail+'，'+badge);
      card.dataset.pack=source;
      card.title=tint?'动作可播放，色彩材质仅作静态近似。':native?'建议使用自己的动作，借用其他动作可能变形。':badge;
      if(active.selectedValue!==null)card.setAttribute('aria-pressed',String(row.id===active.selectedValue));
      const details=element('span','gallery-form-line');
      if (row.option.dataset.hint) card.title+=' 搜索别名　'+row.option.dataset.hint;
      const tag=source==='source58'?badge:source==='extra51'&&form==='关卡补充'?badge:form;
      details.append(element('small','form-label',tag),element('small','form-actions',detail));
      if(tag!==badge&&!row.choice?.note)details.append(element('small','form-note',badge));
      const part=dialog.dataset.purpose==='head'||dialog.dataset.purpose==='body';
      if(part){
        // Show the actual form. Motion counts and pack badges belong to casting.
        card.setAttribute('aria-label',label);
        card.append(portrait(label,row.url,observeImage),element('span','gallery-name',label));
      }else card.append(portrait(label,row.url,observeImage),element('span','gallery-name',libraryId(row.id)===race103?label:family),details);
      const term=normalize(search.value).trim();
      if(term && !normalize(family).includes(term)){
        const hit=(row.option.dataset.hint||'').split(' · ').find(x=>normalize(x).includes(term));
        if(hit)card.append(element('small','gallery-code','匹配「'+hit+'」'));
      }
      if(!expands) appendCapability69(card,row);
      return finish();
    }
    if (expands) {
      card.dataset.group = group.key;
      const selected = group.rows.find(candidate => candidate.id === active.selectedValue);
      card.setAttribute('aria-label', label + '，' + group.rows.length + ' 个造型' + (selected ? '，当前 '+selected.label : ''));
      if (selected) card.append(element('small','gallery-current-mark','当前'));
    } else {
      card.dataset.value = row.id;
      if (active.selectedValue !== null) card.setAttribute('aria-pressed', String(row.id === active.selectedValue));
    }
    const detail = aliases.get(libraryId(row.id))?.detail || (expands ? group.rows.length + ' 个造型'
      : row.primaryClass === 'local' ? (row.sourceLabel || '本地导入')
      : row.primaryClass === 'temporary' ? (row.sourceLabel || '仅本场 · 未入库')
      : row.meta?.outfit || (row.primaryClass !== 'student' && classLabels[row.primaryClass]) || row.sourceName);
    card.append(portrait(label,row.url,observeImage),element('span','gallery-name',label));
    if (detail && detail !== label && (!row.choice?.note||row.primaryClass==='local')) card.append(element('small','gallery-code',detail));
    if (!expands && row.option.dataset.native === '1' && (!row.choice?.note||dialog.dataset.purpose==='whole')) {
      card.append(element('small','form-note','建议用本人动作'));
      card.title='建议使用自己的动作，借用其他动作可能变形。';
    }
    if (!expands && row.option.dataset.ready === 'false') card.append(element('span','gallery-missing','未入库'));
    if(!expands) appendCapability69(card,row);
    return finish();
  }

  function render(resetScroll = false) {
    if (!dialog.open || !active) return;
    imageObserver?.disconnect();
    const message = pending.get(active.select);
    if (message) {
      if (message !== waiting) {
        stopWait?.();
        waiting = message;
        count.textContent = '';fitFilter.hidden=true;
        filters.replaceChildren();packSelect.hidden=true;
        fold.hidden = back.hidden = groupTitle.hidden = true; grid.hidden = false;
        grid.replaceChildren();
        empty.hidden = true;
        stopWait = showCatalogWait(grid,message.label,message.retry);
      }
      clear.disabled = !search.value;
      return;
    }
    if (waiting) { stopWait(); waiting=null; }
    const view=active.context?.();
    active.currentView=view || null;
    if (capabilityEntry69() && !capability69 && !capabilityLoad69) void ensureCapability69();
    const inventory=Array.from((view?.inventory||active.select).options).filter(o=>!o.value.startsWith('preview-'));
    const all=inventory.filter(o=>o.value&&(view||!o.disabled));
    const decisions=view?new Map(all.map(o=>[o,view.describe(o)])):null;
    guidance.hidden=!view?.hint;
    guidance.textContent=view?.hint||'';
    fitCaption.textContent=view?.filter||'只看可试穿';
    fitFilter.hidden=view?!view.filter:!active.fitting || !candidates || candidates.size<2 || !all.some(eligible);
    if(fitFilter.hidden)onlyFits.checked=false;
    range68.hidden=!view?.assemblyFilter;
    if(range68.hidden)range68.value='';
    const options=onlyFits.checked&&!view?all.filter(eligible):all;
    const classes=new Set(), counts=new Map();
    for(const o of options){
      const type = o.dataset.sourceKind==='persistent' ? 'local' : o.dataset.sourceKind==='temporary' ? 'temporary'
        : Object.hasOwn(classLabels,o.dataset.actorClass)?o.dataset.actorClass:mainClass(libraryId(o.value),identities.get(libraryId(o.value)));
      classes.add(type);
      const source=o.dataset.pack;
      if(source && (scope==='all'||scope===type)){
        const matched=(!view||!onlyFits.checked||decisions.get(o)?.match)&&inRange(decisions?.get(o));
        counts.set(source,(counts.get(source)||0)+(matched?1:0));
      }
    }
    if(!classes.has(scope))scope='all';
    if(active.furniture || !counts.has(pack))pack='';
    packSelect.hidden=active.furniture || !counts.size;
    const sources=new Map();
    for(const row of installation?.packs||[]) for(const [k,v] of Object.entries(row.sources||{})) sources.set(k,v);
    for(const o of inventory)if(o.dataset.pack && !sources.has(o.dataset.pack))
      sources.set(o.dataset.pack,o.dataset.sourceLabel||'扩展造型');
    packSelect.replaceChildren(new Option('全部来源',''),...[...sources].filter(([key])=>counts.has(key))
      .map(([key,label])=>new Option(label+' · '+counts.get(key),key)));
    packSelect.value=pack;
    dialog.dataset.pack=pack;
    filters95();
    const canFold=options.some(o=>{
      const meta=identities.get(libraryId(o.value));
      return !o.disabled && meta?.type==='student' && meta.group;
    });
    fold.hidden=active.furniture || !canFold || !['all','student'].includes(scope) || Boolean(groupId);
    if (!classes.has(scope)) scope = 'all';
    const filtersList = [...Object.entries(classLabels), ['local','本地导入'], ['temporary','临时本场'], ['other','其他']]
      .filter(([key]) => classes.has(key));
    renderPickerCategories(filters,[['all','全部造型'], ...filtersList],scope,value => {
      scope = value; groupId = ''; pack=''; render(true);
    });
    const q = normalize(search.value).trim();
    const tokens = queryTokens(q);
    const groups = groupOptions(inventory,decisions), fragment = document.createDocumentFragment();
    if (!groups.has(groupId)) groupId = '';
    const visibleGroups = groupId ? [groups.get(groupId)] : [...groups.values()];
    // Sort matching event variants by their display name without changing any source IDs.
    if((q || pack) && !groupId && !active.furniture){
      const order = new Intl.Collator('zh-CN',{numeric:true});
      const rank = group => !q ? 0 : group.rows.some(row=>normalize(row.label)===q) ? 0 :
        group.rows.some(row=>normalize(row.label).startsWith(q)) ? 1 : 2;
      const ranks = new Map(visibleGroups.map(group=>[group,rank(group)]));
      visibleGroups.sort((a,b)=>{
        const ar=a.rows[0],br=b.rows[0];
        return ranks.get(a)-ranks.get(b) || Number(!!ar.option.dataset.origin69)-Number(!!br.option.dataset.origin69) ||
          (ar.option.dataset.origin69 ? order.compare(ar.label,br.label) : 0);
      });
    }
    // Show ordinary students first without concealing unavailable classmates.
    if(view&&!q&&!groupId&&!pack && scope==='all'){
      const order=['student','assembled','local','npc','temporary','other','enemy'];
      const rank=g=>order.indexOf(g.rows[0].primaryClass);
      const collator=new Intl.Collator('zh-CN',{numeric:true});
      visibleGroups.sort((a,b)=>rank(a)-rank(b)||collator.compare(a.name,b.name));
    }
    // Keep the role already chosen readily available when reopening the picker.
    if (!q && !groupId && !pack) {
      const selected = active.selectedValue;
      visibleGroups.sort((a,b) => Number(b.rows.some(r => r.id === selected)) -
        Number(a.rows.some(r => r.id === selected)));
    }
    let variants = 0, matches = 0, selectable=0, marked=0;
    for (const group of visibleGroups) {
      const rows = group.rows.filter(row => matchesTerms(row.terms,tokens));
      if (!rows.length) continue;
      variants += rows.length;
      if(view)for(const row of rows){
        if(row.choice.allowed)selectable++;
        if(row.choice.match)marked++;
      }
      matches++;
      if (!groupId && rows.length > 1 && rows.length === group.rows.length) {
        const representative = rows.find(row => row.id === active.selectedValue) ?? rows.find(row=>row.choice?.allowed&&row.url) ?? rows.find(row=>row.choice?.allowed) ?? rows.find(row => row.url) ?? rows[0];
        fragment.append(tile(group,representative,true));
      } else {
        for (const row of rows) fragment.append(tile(group,row,false));
      }
    }
    // Compact view stays family-first. With room for all families, align by
    // variant. Never synthesize a missing entry to complete a row.
    const cards=[...fragment.children];
    if(pack==='new44' && !q && cards.length && matchMedia('(min-width:740px)').matches) {
      const forms=new Set(cards.map(card=>card.dataset.form));
      const columns=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      if(forms.size>1 && [...forms].every(form=>cards.filter(c=>c.dataset.form===form).length===columns)){
        for(const form of forms)for(const card of cards)if(card.dataset.form===form)fragment.append(card);
      }
    }
    // A short filtered list should not queue behind an entire unfiltered first page.
    // Keep the long gallery lazy. Promote at most one row in the action picker.
    if (id==='donor-picker100' && q && cards.length<=6) {
      for(const img of fragment.querySelectorAll('img[data-gallery-url]')){
        imageObserver?.unobserve(img);
        img.fetchPriority='high';
        img.src=img.dataset.galleryUrl;
      }
    }
    grid.replaceChildren(fragment);
    if (resetScroll) grid.scrollTop = 0;
    grid.hidden = !variants;
    empty.hidden = Boolean(variants);
    if(!variants && view){
      empty.textContent=range68.value?'当前筛选下没有搭配。切回「全部搭配状态」或点「清除」。':onlyFits.checked?'当前筛选没有匹配的造型，可取消勾选或清除筛选。':'没有匹配的造型。可更换关键词或清除筛选。';
    }else if(!variants && !active.furniture){
      empty.textContent=onlyFits.checked ? '没有符合条件的可试穿造型。可取消勾选或点「清除」。' : pack || scope!=='all' ? '当前筛选下没有匹配的造型。点「清除」后再搜。'
        : '没有匹配的造型。可试试别名、活动名或编号。';
      if(installation && !installation.baseCount){
        empty.append(element('span','gallery-base-note','未连接原角色库，'+installation.baseExpected+' 个基础造型未载入。'));
      }
      const missing=installation?.packs.filter(x=>x.format!=='base' && x.format!=='experiment' &&
        ['absent','invalid','partial'].includes(x.state)).map(x=>x.displayName);
      if(missing?.length)empty.append(element('span','gallery-base-note','可检查的扩展 · '+missing.join('、')));
      const jump=button('gallery-go-library','打开素材库');
      for(const part of empty.children)part.style.cssText='display:block;margin:6px auto';
      jump.style.cssText='display:block;margin:12px auto;padding:7px 16px;color:white;background:#10695d;border-radius:8px;cursor:pointer';
      jump.onclick=()=>{
        dialog.close();
        if(window.parent===window)window.open('/stages#assets','_blank','noopener');
        else window.parent.postMessage({type:'ba-check-field-module'},document.referrer ? new URL(document.referrer).origin : location.origin);
      };
      empty.append(jump);
    }
    back.hidden = groupTitle.hidden = !groupId;
    groupTitle.textContent = groups.get(groupId)?.name ?? '';
    clear.disabled = !onlyFits.checked && !range68.value && !q && !groupId && !pack && scope === 'all';
    if(view){
      count.dataset.selectable=String(selectable);
      count.dataset.total=String(variants);
      const detail=view.countLabel&&!onlyFits.checked ? ' · '+marked+' '+view.countLabel:'';
      const allEnabled=selectable===variants && variants>0;
      count.replaceChildren(element('strong','',selectable+(allEnabled?' 个造型可选':' 可选')),
        document.createTextNode((allEnabled?'':' / '+variants+' 个造型')+detail));
    }else{
      delete count.dataset.selectable;
      delete count.dataset.total;
      count.textContent = active.furniture ? variants + ' 件家具' :
      groupId || !grouped.checked || matches===variants ? variants + ' 个造型' : matches + ' 项 · ' + variants + ' 个造型';
    }
  }

  function open(select, {title, trigger, onChoose, selectedValue = select.value, kind = 'role', fitting = false, context, casting = false} = {}) {
    if (select.disabled || dialog.open) return;
    const furniture = kind === 'furniture';
    if(casting&&!furniture){
      fitting=true;
      context=()=>({
        inventory:select, purpose:'whole', title,
        hint:'选整套角色入场。想换头或身体，可先筛选能试穿的造型。',
        filter:candidates?'只看可试穿':'', countLabel:candidates?'套可试穿':'',
        describe:o=>{
          const allowed=!o.disabled&&o.dataset.ready!=='false';
          const match=Boolean(allowed&&eligible(o));
          return {allowed,match,tone:!allowed?'off':match?'fit':'plain',
            note:!allowed?'暂不可用':match?'可试穿':candidates?'仅整套入场':'整套入场'};
        }
      });
    }
    const view=context?.();
    if(view){
      dialog.dataset.purpose=view.purpose;
      dialog.setAttribute('aria-describedby',guidance.id);
    }else{
      delete dialog.dataset.purpose;
      dialog.removeAttribute('aria-describedby');
    }
    guidance.hidden=!view?.hint;
    guidance.textContent=view?.hint||'';
    delete count.dataset.selectable;
    delete count.dataset.total;
    const part = select.id === 'head62' ? 'head' : select.id === 'body62' ? 'body' : '';
    const peerSelect = part ? document.getElementById(part === 'head' ? 'body62' : 'head62') : null;
    active = {select, onChoose, selectedValue, furniture, fitting, context, casting, part, peerId:peerSelect?.value || null};
    if(fitting&&!candidates)availableSamples().then(list=>{
      candidates=new Set(list.map(m=>m.id));
      if(active?.fitting)render();
    }).catch(()=>{}); // Keep ordinary casting available if the optional manifest failed.
    search.placeholder = furniture ? '搜索家具名或编号' : '搜索角色、别名、活动或编号';
    search.setAttribute('aria-label', search.placeholder);
    grid.setAttribute('aria-label',furniture ? '可摆放的家具' : '可选择的角色与造型');
    empty.textContent = furniture ? '没有匹配的家具。可在素材库中导入家具 GLB。' : '没有匹配的角色或造型。';
    previousGroup = groupId = search.value = '';
    if(view)grouped.checked=false;
    onlyFits.checked=Boolean(view?.initialFits);range68.value='';pack=''; scope = select.id==='donor'?'student':'all';
    show(trigger,view?.title || title || '角色图鉴');
    render(true);
  }

  function returnToGroups() {
    groupId = '';
    render(true);
    ([...grid.children].find(node => node.dataset.group === previousGroup) || search).focus();
  }
  function clearAll() {
    previousGroup = groupId = search.value = '';
    if(active?.context)grouped.checked=false;
    onlyFits.checked=false;range68.value='';pack=''; scope = 'all';
    render(true);
    search.focus();
  }
  grid.addEventListener('click', event => {
    const card = event.target.closest('button');
    if (!card || !active || card.disabled || !dialog.open) return;
    if (card.dataset.group) {
      previousGroup = groupId = card.dataset.group;
      render(true);
      (grid.querySelector('button:enabled')||back).focus();
      return;
    }
    const {select, onChoose} = active;
    if (select.disabled) return;
    const option = Array.from(select.options).find(option => option.value === card.dataset.value);
    if (!option || option.disabled) return;
    if(active.context){
      const view=active.context();
      const entry=Array.from(view.inventory.options).find(o=>o.value===option.value);
      if(!entry||!view.describe(entry).allowed){render();return;}
    }
    if(onChoose && id==='independent-picker91' && dialog.classList.contains('aside94') && wide94.matches){
      const top=grid.scrollTop;
      onChoose(option.value);
      active.selectedValue=select.value;
      // Both the active label and the existing cards follow the exact selected ID.
      // Keep the list order and the user's scroll offset stable while browsing.
      for(const btn of grid.querySelectorAll('button[data-value]')){
        const on=btn.dataset.value===select.value;
        if(btn.getAttribute('aria-pressed')===String(on))continue;
        btn.setAttribute('aria-pressed',String(on));
        btn.querySelector('.gallery-pick-mark')?.remove();
        if(on)btn.append(element('span','gallery-pick-mark','已选'));
        btn.setAttribute('aria-label',(btn.querySelector('.gallery-name')?.textContent||'造型')+
          (on?'，已选':'')+'，'+(btn.querySelector('.gallery-use')?.textContent||''));
      }
      grid.scrollTop=top;mark94();return;
    }
    dialog.close();
    if (onChoose) {
      onChoose(option.value);
      return;
    }
    select.value = option.value;
    window.dispatchEvent(new CustomEvent('ba-gallery-choice97',{detail:{selectId:select.id}}));
    select.dispatchEvent(new Event('change', {bubbles:true}));
  });
  back.addEventListener('click', returnToGroups);
  clear.addEventListener('click', clearAll);
  search.addEventListener('input', () => {
    groupId = '';
    render(true);
  });
  matchMedia('(min-width:740px)').addEventListener('change',()=>{
    if(dialog.open && pack==='new44') render();
  });

  const ready = Promise.all([photoData103,readRecords('/gallery/character-groups.json')])
    .then(([photos, groups]) => {
      for (const row of photos?.records ?? []) catalog.set(row.id,row);
      for (const [id,row] of Object.entries(groups?.models ?? photos?.models ?? {})) identities.set(id,row);
      render();
    });
  return {open, loadState, refresh:render, ready, records:() => [...catalog.values()], info, matchesModel};
}

// A single searchable picker serves complete actors, body parts and motion sources.
// Its backing selects hold IDs only. They never create extra pickers in the tools panel.
export function setupGallery(target, donor, contextFor=null) {
  const picker = createGalleryPicker();
  const whole = document.getElementById('identity-target');
  const source = document.getElementById('motion-source-open');
  function display(select, trigger, fallback='选择角色') {
    const option = select.selectedOptions[0];
    const row = option?.value ? picker.info(option) : null;
    const label = select === donor ? row?.label || fallback : option?.value ? option.text : fallback;
    const text = trigger.querySelector('strong'), icon = trigger.querySelector('.photo64');
    if (text.textContent !== label) text.textContent = label;
    const key = JSON.stringify([label,row?.url]);
    if (icon.dataset.identity === key) return;
    icon.dataset.identity = key;
    icon.classList.toggle('tall95',/^jp42_gacha_(arona|plana)$/.test(libraryId(row?.id||'')));
    icon.setAttribute('aria-hidden','true');
    icon.replaceChildren(portrait(label,row?.url,(img,url)=>{img.src=url;}));
  }
  function refresh() {
    // Reuse the live library's portraits and aliases for the fitting subset.
    const rows=new Map(Array.from(target.options,o=>[o.value,o]));
    for(const part of ['head62','body62'])for(const item of document.getElementById(part).options){
      const record=rows.get(item.value);
      for(const key of ['icon','aliases','actorClass']){
        if(record?.dataset[key])item.dataset[key]=record.dataset[key];
        else delete item.dataset[key];
      }
      item.title=record?.title||'';
      if(part==='head62')item.disabled=target.options.length>1&&(!record||record.disabled||record.dataset.ready==='false');
    }
    whole.disabled = target.disabled;
    source.disabled = donor.disabled;
    display(donor,source,'选择来源');
    for (const part of ['head','body']) {
      const menu = document.getElementById(part+'62');
      if (menu.options.length) display(menu,document.getElementById(part+'64'));
    }
    picker.refresh();
  }
  function open(select, trigger=select===target?whole:source) {
    const purpose=select===target?'whole':'donor';
    picker.open(select,{fitting:!contextFor&&select===target,title:select===target?'选择整套角色':'选择动作来源',trigger,
      context:contextFor?()=>contextFor(purpose):null});
  }
  for (const select of [target, donor]) {
    hidePickerSelect(select);
    select.addEventListener('change',refresh);
  }
  for (const [part,title] of [['head','选择头部与语音'],['body','选择身体']]) {
    const select=document.getElementById(part+'62'), trigger=document.getElementById(part+'64');
    trigger.onclick=()=>picker.open(select,{title,trigger,context:contextFor?()=>contextFor(part):null});
  }
  window.addEventListener('ba-photos94', refresh);
  picker.ready.then(refresh);
  refresh();
  return window.baGallery = {open,refresh,display,pull94,records:picker.records,openFor:picker.open};
}
