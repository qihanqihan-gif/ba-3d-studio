import {availableSamples} from '/fitting-data.js';
import {showCatalogWait} from '/shared/load-progress.js';
import {createPickerShell, hidePickerSelect, pickerButton as button, pickerElement as element,
  renderPickerCategories} from '/shared/asset-picker.js';

const normalize = text => String(text ?? '').normalize('NFKC').toLocaleLowerCase().replaceAll('乐队','乐团');
const queryTokens = query => normalize(query).trim().split(/\s+/).filter(Boolean);
const matchesTerms = (terms,tokens) => tokens.every(token => terms.some(term => term.includes(token)));
const libraryId = id => id.startsWith('r11:') ? id.slice(4) : id;
// Keep existing catalog IDs stable. Display names and search aliases serve separate purposes.
const packInfo = fetch('/api/packs').then(r=>r.ok?r.json():null).catch(()=>null);
const readRecords = url => fetch(url).then(r => r.ok ? r.json() : null).catch(() => null);
const classLabels = {
  student: '学生',
  npc: 'NPC',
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
  if (actor.sourceKind) option.dataset.sourceKind = actor.sourceKind;
  if (actor.sourceLabel) option.dataset.sourceLabel = actor.sourceLabel;
  // Standard student retargeting fields live under jp42.  A library-only
  // native-only actor (e.g. a gacha performance model) still needs the same
  // warning even when it has no jp42 metadata.
  if(actor.motionPolicy==='native-only') option.dataset.native='1';
  if (!actor.jp42) return;
  if(actor.primaryClass) option.dataset.actorClass=actor.primaryClass;
  option.dataset.family=actor.jp42.family;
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
  const {dialog, toolbar, search, status, results:grid, open:show} = createPickerShell({
    id, inputId, resultsId:gridId, resultClass:'ba-gallery-grid',
    placeholder:'搜索角色、别名、活动或编号',
    columns:() => getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    onClose:() => {stopWait?.(); waiting=null; imageObserver?.disconnect(); grid.replaceChildren(); active = null;},
  });
  const clear = button('gallery-clear', '清除');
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
  fitFilter.append(onlyFits,'只看可试穿');
  onlyFits.addEventListener('change',()=>{groupId='';render(true);});
  const eligible=o=>o.dataset.ready!=='false' && candidates?.has(libraryId(o.value));
  status.append(back, groupTitle, fold, fitFilter, count);
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', '可选择的角色与造型');
  const empty = element('p', 'gallery-empty', '没有匹配的角色或造型。');
  dialog.append(empty);

  const imageObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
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
    const original = option.dataset.label || r?.label || option.text;
    const label = option.dataset.source58 ? original.replace(' · 关卡原件',' · 关卡') : original;
    const sourceName = option.title || r?.sourceName;
    const declaredClass = option.dataset.actorClass;
    const sourceKind = option.dataset.sourceKind;
    const primaryClass = sourceKind === 'persistent' ? 'local' : sourceKind === 'temporary' ? 'temporary'
      : Object.hasOwn(classLabels,declaredClass) ? declaredClass : mainClass(id,meta);
    const url = option.dataset.icon || (r?.image ? '/gallery/' + encodeURIComponent(r.image) : '');
    const terms = searchTerms(option.value,label,sourceName,original,option.text,option.dataset.aliases,option.dataset.origin69);
    return {id:option.value, primaryClass, meta, label, sourceName, url, terms, option, form:option.dataset.form,
      sourceKind, sourceLabel:option.dataset.sourceLabel || ''};
  }

  function groupOptions() {
    const groups = new Map();
    for (const option of active.select.options) {
      if ((!option.value && option.dataset.pickEmpty === undefined) || option.disabled) continue;
      if(onlyFits.checked&&!eligible(option))continue;
      const row = info(option);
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
      if(tag!==badge)details.append(element('small','form-note',badge));
      card.append(portrait(label,row.url,observeImage),element('span','gallery-name',family),details);
      const term=normalize(search.value).trim();
      if(term && !normalize(family).includes(term)){
        const hit=(row.option.dataset.hint||'').split(' · ').find(x=>normalize(x).includes(term));
        if(hit)card.append(element('small','gallery-code','匹配「'+hit+'」'));
      }
      return card;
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
    if (detail && detail !== label) card.append(element('small','gallery-code',detail));
    if (!expands && row.option.dataset.native === '1') {
      card.append(element('small','form-note','建议用本人动作'));
      card.title='建议使用自己的动作，借用其他动作可能变形。';
    }
    if (!expands && row.option.dataset.ready === 'false') card.append(element('span','gallery-missing','未入库'));
    return card;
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
    const all=[...active.select.options].filter(o=>o.value&&!o.disabled);
    fitFilter.hidden=!active.fitting || !candidates || candidates.size<2 || !all.some(eligible);
    if(fitFilter.hidden)onlyFits.checked=false;
    const options=onlyFits.checked?all.filter(eligible):all;
    const classes=new Set(), counts=new Map();
    for(const o of options){
      const type = o.dataset.sourceKind==='persistent' ? 'local' : o.dataset.sourceKind==='temporary' ? 'temporary'
        : Object.hasOwn(classLabels,o.dataset.actorClass)?o.dataset.actorClass:mainClass(libraryId(o.value),identities.get(libraryId(o.value)));
      classes.add(type);
      const source=o.dataset.pack;
      if(source && (scope==='all'||scope===type)) counts.set(source,(counts.get(source)||0)+1);
    }
    if(!classes.has(scope))scope='all';
    if(active.furniture || !counts.has(pack))pack='';
    packSelect.hidden=active.furniture || !counts.size;
    const sources=new Map();
    for(const row of installation?.packs||[]) for(const [k,v] of Object.entries(row.sources||{})) sources.set(k,v);
    for(const o of active.select.options)if(o.dataset.pack && !sources.has(o.dataset.pack))
      sources.set(o.dataset.pack,o.dataset.sourceLabel||'扩展造型');
    packSelect.replaceChildren(new Option('全部来源',''),...[...sources].filter(([key])=>counts.has(key))
      .map(([key,label])=>new Option(label+' · '+counts.get(key),key)));
    packSelect.value=pack;
    dialog.dataset.pack=pack;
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
    const groups = groupOptions(), fragment = document.createDocumentFragment();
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
    // Keep the role already chosen readily available when reopening the picker.
    if (!q && !groupId && !pack) {
      const selected = active.selectedValue;
      visibleGroups.sort((a,b) => Number(b.rows.some(r => r.id === selected)) -
        Number(a.rows.some(r => r.id === selected)));
    }
    let variants = 0, matches = 0;
    for (const group of visibleGroups) {
      const rows = group.rows.filter(row => matchesTerms(row.terms,tokens));
      if (!rows.length) continue;
      variants += rows.length;
      matches++;
      if (!groupId && rows.length > 1 && rows.length === group.rows.length) {
        const representative = rows.find(row => row.id === active.selectedValue) ?? rows.find(row => row.url) ?? rows[0];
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
    grid.replaceChildren(fragment);
    if (resetScroll) grid.scrollTop = 0;
    grid.hidden = !variants;
    empty.hidden = Boolean(variants);
    if(!variants && !active.furniture){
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
    clear.disabled = !onlyFits.checked && !q && !groupId && !pack && scope === 'all';
    count.textContent = active.furniture ? variants + ' 件家具' :
      groupId || !grouped.checked || matches===variants ? variants + ' 个造型' : matches + ' 项 · ' + variants + ' 个造型';
  }

  function open(select, {title, trigger, onChoose, selectedValue = select.value, kind = 'role', fitting = false} = {}) {
    if (select.disabled || dialog.open) return;
    const furniture = kind === 'furniture';
    active = {select, onChoose, selectedValue, furniture, fitting};
    if(fitting&&!candidates)availableSamples().then(list=>{
      candidates=new Set(list.map(m=>m.id));
      if(active?.fitting)render();
    }).catch(()=>{}); // Keep ordinary casting available if the optional manifest failed.
    search.placeholder = furniture ? '搜索家具名或编号' : '搜索角色、别名、活动或编号';
    search.setAttribute('aria-label', search.placeholder);
    grid.setAttribute('aria-label',furniture ? '可摆放的家具' : '可选择的角色与造型');
    empty.textContent = furniture ? '没有匹配的家具。可在素材库中导入家具 GLB。' : '没有匹配的角色或造型。';
    previousGroup = groupId = search.value = '';
    onlyFits.checked=false;pack=''; scope = 'all';
    show(trigger,title || '角色图鉴');
    render(true);
  }

  function returnToGroups() {
    groupId = '';
    render(true);
    ([...grid.children].find(node => node.dataset.group === previousGroup) || search).focus();
  }
  function clearAll() {
    previousGroup = groupId = search.value = '';
    onlyFits.checked=false;pack=''; scope = 'all';
    render(true);
    search.focus();
  }
  grid.addEventListener('click', event => {
    const card = event.target.closest('button');
    if (!card || !active) return;
    if (card.dataset.group) {
      previousGroup = groupId = card.dataset.group;
      render(true);
      grid.firstElementChild?.focus();
      return;
    }
    const {select, onChoose} = active;
    if (select.disabled) return;
    const option = Array.from(select.options).find(option => option.value === card.dataset.value);
    if (!option || option.disabled) return;
    dialog.close();
    if (onChoose) {
      onChoose(option.value);
      return;
    }
    select.value = option.value;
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

  const ready = Promise.all([readRecords('/gallery/catalog.json'),readRecords('/gallery/character-groups.json')])
    .then(([photos, groups]) => {
      for (const row of photos?.records ?? []) catalog.set(row.id,row);
      for (const [id,row] of Object.entries(groups?.models ?? photos?.models ?? {})) identities.set(id,row);
      render();
    });
  return {open, loadState, refresh:render, ready, records:() => [...catalog.values()], info, matchesModel};
}

export function setupGallery(target, donor, outfit=()=>'') {
  const picker = createGalleryPicker(), controls = [];
  function refresh() {
    for (const {select, avatar, name, trigger, shortcut} of controls) {
      trigger.disabled = shortcut.disabled = select.disabled;
      const option = select.selectedOptions[0];
      const row = option?.value ? picker.info(option) : null;
      const label = row?.label ?? (select === target ? '选择出镜角色' : '与出镜角色相同');
      name.textContent = label;
      trigger.setAttribute('aria-label',(select===target?'出镜角色':'动作来源')+' · '+label);
      shortcut.querySelector('strong').textContent = label+(select===target?outfit(select.value):'');
      for (const icon of [avatar, shortcut.querySelector('.gallery-current')]) {
        const key = JSON.stringify([label,row?.url]);
        if (icon.dataset.identity === key) continue;
        icon.dataset.identity = key;
        icon.replaceChildren(portrait(label,row?.url,(img,url) => {img.src = url;}));
      }
    }
    picker.refresh();
  }
  function open(select, trigger = controls.find(control => control.select === select)?.trigger) {
    picker.open(select,{fitting:select===target,title:select === target ? '选择出镜角色' : '选择动作来源', trigger});
  }
  for (const select of [target, donor]) {
    const label = select.closest('label'), field = element('div','selector');
    const caption = element('label', null, select === target ? '出镜角色' : '动作来源');
    label.replaceWith(field);
    const avatar = element('span','gallery-current'), name = element('span');
    const trigger = button('picker-trigger gallery-identity');
    const shortcut = document.getElementById(select === target ? 'identity-target' : 'identity-donor');
    for (const icon of [avatar,element('span','gallery-current')]) {
      icon.setAttribute('aria-hidden','true');
      if (icon !== avatar) shortcut.prepend(icon);
    }
    trigger.id = select.id + '-picker';
    caption.htmlFor = trigger.id;
    trigger.setAttribute('aria-haspopup','dialog');
    hidePickerSelect(select);
    trigger.append(avatar,name);
    field.append(caption,select,trigger);
    controls.push({select,avatar,name,trigger,shortcut});
    trigger.addEventListener('click',() => open(select));
    select.addEventListener('change',refresh);
  }
  picker.ready.then(refresh);
  refresh();
  return window.baGallery = {open,refresh,records:picker.records,openFor:picker.open};
}
