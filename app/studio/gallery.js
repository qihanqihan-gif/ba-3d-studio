import {showCatalogWait} from '/shared/load-progress.js';
import {createPickerShell, hidePickerSelect, pickerButton as button, pickerElement as element,
  renderPickerCategories} from '/shared/asset-picker.js';

const normalize = text => String(text ?? '').normalize('NFKC').toLocaleLowerCase().replaceAll('乐队','乐团');
const queryTokens = query => normalize(query).trim().split(/\s+/).filter(Boolean);
const matchesTerms = (terms,tokens) => tokens.every(token => terms.some(term => term.includes(token)));
const libraryId = id => id.startsWith('r11:') ? id.slice(4) : id;
const readRecords = url => fetch(url).then(r => r.ok ? r.json() : null).catch(() => null);
const classLabels = {
  student: '学生（可玩）',
  npc: '剧情／其他 NPC',
  enemy: '敌方与首领',
  furniture: '家具原班',
};

function mainClass(id, meta) {
  if (id.startsWith('local:')) return 'local';
  return Object.hasOwn(classLabels, meta?.primaryClass) ? meta.primaryClass : 'other';
}

function portrait(label, url, onImage) {
  const wrap = element('span', 'gallery-portrait');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.append(element('span', 'gallery-initial', Array.from(label || '—')[0]));
  if (url) {
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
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
    placeholder:'搜索角色、造型、别名或编号',
    columns:() => getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    onClose:() => {stopWait?.(); waiting=null; imageObserver?.disconnect(); grid.replaceChildren(); active = null;},
  });
  const clear = button('gallery-clear', '清除');
  clear.setAttribute('aria-label', '清除搜索和筛选');
  const filters = element('div', 'picker-categories');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', '角色类型');
  toolbar.append(clear);
  toolbar.after(filters);
  const back = button('gallery-back', '返回角色列表');
  const groupTitle = element('strong', 'gallery-group-title');
  const count = element('span', 'gallery-count');
  count.setAttribute('role', 'status');
  status.append(back, groupTitle, count);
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
      ...(r?.aliases ?? []), meta?.name, meta?.outfit, ...(meta?.aliases ?? []),
    ].map(normalize).filter(Boolean);
  }
  function matchesModel(def, query) {
    return matchesTerms(searchTerms(def.id,def.name,def.sourceName),queryTokens(query));
  }
  function info(option) {
    const id = libraryId(option.value);
    const r = catalog.get(id);
    const meta = identities.get(id);
    const label = option.dataset.label || r?.label || option.text;
    const sourceName = option.title || r?.sourceName;
    const declaredClass = option.dataset.actorClass;
    const primaryClass = Object.hasOwn(classLabels,declaredClass) ? declaredClass : mainClass(id,meta);
    const url = option.dataset.icon || (r?.image ? '/gallery/' + encodeURIComponent(r.image) : '');
    const terms = searchTerms(option.value,label,sourceName,option.text,option.dataset.aliases);
    return {id:option.value, primaryClass, meta, label, sourceName, url, terms, option};
  }

  function groupOptions() {
    const groups = new Map();
    for (const option of active.select.options) {
      if ((!option.value && option.dataset.pickEmpty === undefined) || option.disabled) continue;
      const row = info(option);
      if (scope !== 'all' && row.primaryClass !== scope) continue;
      const studentGroup = row.primaryClass !== 'local' && row.meta?.type === 'student' && row.meta.group;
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
    if (expands) {
      card.dataset.group = group.key;
      const selected = group.rows.find(candidate => candidate.id === active.selectedValue);
      card.setAttribute('aria-label', label + '，' + group.rows.length + ' 个造型' + (selected ? '，当前 '+selected.label : ''));
      if (selected) card.append(element('small','gallery-current-mark','当前'));
    } else {
      card.dataset.value = row.id;
      if (active.selectedValue !== null) card.setAttribute('aria-pressed', String(row.id === active.selectedValue));
    }
    const detail = expands ? group.rows.length + ' 个造型'
      : row.primaryClass === 'local' ? '自备 · ' + libraryId(row.id).slice(6,14)
      : row.meta?.outfit || (row.primaryClass !== 'student' && classLabels[row.primaryClass]) || row.sourceName;
    card.append(portrait(label,row.url,observeImage),element('span','gallery-name',label));
    if (detail && detail !== label) card.append(element('small','gallery-code',detail));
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
        count.textContent = '';
        filters.replaceChildren();
        back.hidden = groupTitle.hidden = true; grid.hidden = false;
        grid.replaceChildren();
        empty.hidden = true;
        stopWait = showCatalogWait(grid,message.label,message.retry);
      }
      clear.disabled = !search.value;
      return;
    }
    if (waiting) { stopWait(); waiting=null; }
    const classes = new Set([...active.select.options].filter(o => o.value && !o.disabled).map(o => info(o).primaryClass));
    if (!classes.has(scope)) scope = 'all';
    const filtersList = [...Object.entries(classLabels), ['local','自备'], ['other','其他']]
      .filter(([key]) => classes.has(key));
    renderPickerCategories(filters,[['all','全部角色'], ...filtersList],scope,value => {
      scope = value; groupId = ''; render(true);
    });
    const q = normalize(search.value).trim();
    const tokens = queryTokens(q);
    const groups = groupOptions(), fragment = document.createDocumentFragment();
    if (!groups.has(groupId)) groupId = '';
    const visibleGroups = groupId ? [groups.get(groupId)] : [...groups.values()];
    // Keep the role already chosen readily available when reopening the picker.
    if (!q && !groupId) {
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
    grid.replaceChildren(fragment);
    if (resetScroll) grid.scrollTop = 0;
    grid.hidden = !variants;
    empty.hidden = Boolean(variants);
    back.hidden = groupTitle.hidden = !groupId;
    groupTitle.textContent = groups.get(groupId)?.name ?? '';
    clear.disabled = !q && !groupId && scope === 'all';
    count.textContent = active.furniture ? variants + ' 件家具' :
      groupId ? variants + ' 个造型' : matches + ' 个角色 · ' + variants + ' 个造型';
  }

  function open(select, {title, trigger, onChoose, selectedValue = select.value, kind = 'role'} = {}) {
    if (select.disabled || dialog.open) return;
    const furniture = kind === 'furniture';
    active = {select, onChoose, selectedValue, furniture};
    search.placeholder = furniture ? '搜索家具名或编号' : '搜索角色、造型、别名或编号';
    search.setAttribute('aria-label', search.placeholder);
    grid.setAttribute('aria-label',furniture ? '可摆放的家具' : '可选择的角色与造型');
    empty.textContent = furniture ? '没有匹配的家具。可在素材库中导入家具 GLB。' : '没有匹配的角色或造型。';
    previousGroup = groupId = search.value = '';
    scope = 'all';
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
    scope = 'all';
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

  const ready = Promise.all([readRecords('/gallery/catalog.json'),readRecords('/gallery/character-groups.json')])
    .then(([photos, groups]) => {
      for (const row of photos?.records ?? []) catalog.set(row.id,row);
      for (const [id,row] of Object.entries(groups?.models ?? photos?.models ?? {})) identities.set(id,row);
      render();
    });
  return {open, loadState, refresh:render, ready, records:() => [...catalog.values()], info, matchesModel};
}

export function setupGallery(target, donor) {
  const picker = createGalleryPicker(), controls = [];
  function refresh() {
    for (const {select, avatar, name, trigger, shortcut} of controls) {
      trigger.disabled = shortcut.disabled = select.disabled;
      const option = select.selectedOptions[0];
      const row = option?.value ? picker.info(option) : null;
      const label = row?.label ?? (select === target ? '选择出镜角色' : '与出镜角色相同');
      name.textContent = label;
      trigger.setAttribute('aria-label',(select===target?'出镜角色':'动作来源')+' · '+label);
      shortcut.querySelector('strong').textContent = label;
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
    picker.open(select,{title:select === target ? '选择出镜角色' : '选择动作来源', trigger});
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
