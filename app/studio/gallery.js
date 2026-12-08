// Share the picker between the two stages. The native selects still own the individual model IDs.
function element(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function button(cls, label) {
  const node = element('button', cls, label);
  node.type = 'button';
  return node;
}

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
  let active = null, groupId = '', opener = null, nextFocus = null, previousGroup = '';
  const dialog = element('dialog', 'ba-gallery-dialog');
  dialog.id = id;
  const header = element('header', 'gallery-heading');
  const heading = element('h2');
  heading.id = id + '-heading';
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = button('gallery-close', '关闭');
  header.append(heading, close);

  const search = element('input', 'gallery-search');
  if (inputId) search.id = inputId;
  search.type = 'search';
  search.placeholder = '搜索学生、造型、别名或编号';
  search.setAttribute('aria-label', search.placeholder);
  const clear = button('gallery-clear', '清除');
  clear.setAttribute('aria-label', '清除搜索和筛选');
  const scope = element('select', 'gallery-scope');
  scope.setAttribute('aria-label', '角色类型');
  scope.append(...[
    ['all', '全部角色'], ...Object.entries(classLabels), ['local', '自备'], ['other', '其他'],
  ].map(([value, name]) => new Option(name, value)));
  const toolbar = element('div', 'gallery-toolbar');
  toolbar.append(search, clear, scope);

  const status = element('div', 'gallery-status');
  const back = button('gallery-back', '返回角色列表');
  const groupTitle = element('strong', 'gallery-group-title');
  const count = element('span', 'gallery-count');
  count.setAttribute('role', 'status');
  status.append(back, groupTitle, count);
  const grid = element('div', 'ba-gallery-grid');
  if (gridId) grid.id = gridId;
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', '可选择的角色与造型');
  const empty = element('p', 'gallery-empty', '没有匹配的角色或造型。');
  dialog.append(header, toolbar, status, grid, empty);
  document.body.append(dialog);

  const imageObserver = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      target.src = target.dataset.galleryUrl;
      imageObserver.unobserve(target);
    }
  }, {root:grid});
  function observeImage(img, url) {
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
    const primaryClass = option.dataset.actorClass === 'enemy' ? 'enemy' : mainClass(id, meta);
    const url = option.dataset.icon || (r?.image ? '/gallery/' + encodeURIComponent(r.image) : '');
    const terms = searchTerms(option.value,label,sourceName,option.text,option.dataset.aliases);
    return {id:option.value, primaryClass, meta, label, sourceName, url, terms, option};
  }

  function groupOptions() {
    const groups = new Map();
    for (const option of active.select.options) {
      if (!option.value || option.disabled) continue;
      const row = info(option);
      if (scope.value !== 'all' && row.primaryClass !== scope.value) continue;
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
      card.setAttribute('aria-label', label + '，' + group.rows.length + ' 个造型');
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
    imageObserver.disconnect();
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
        const representative = rows.find(row => row.url) ?? rows[0];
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
    clear.disabled = !q && !groupId && scope.value === 'all';
    count.textContent = groupId ? variants + ' 个造型' : matches + ' 个角色 · ' + variants + ' 个造型';
  }

  function open(select, {title, trigger, focusAfterSelect, onChoose, selectedValue = select.value} = {}) {
    if (select.disabled) return;
    active = {select, focusAfterSelect, onChoose, selectedValue};
    opener = trigger;
    nextFocus = null;
    previousGroup = groupId = search.value = '';
    scope.value = 'all';
    heading.textContent = title || '角色图鉴';
    if (!dialog.open) dialog.showModal();
    render(true);
    search.focus();
  }

  function returnToGroups() {
    groupId = '';
    render(true);
    ([...grid.children].find(node => node.dataset.group === previousGroup) || search).focus();
  }
  function clearAll() {
    previousGroup = groupId = search.value = '';
    scope.value = 'all';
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
    const {select, focusAfterSelect, onChoose} = active;
    if (select.disabled) return;
    const option = Array.from(select.options).find(option => option.value === card.dataset.value);
    if (!option || option.disabled) return;
    nextFocus = focusAfterSelect;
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
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    imageObserver.disconnect();
    grid.replaceChildren();
    active = null;
    (nextFocus && !nextFocus.disabled ? nextFocus : opener)?.focus();
  });
  search.addEventListener('input', () => {
    groupId = '';
    render(true);
  });
  scope.addEventListener('change', () => {
    groupId = '';
    render(true);
  });
  search.addEventListener('keydown', event => {
    if (event.isComposing || !['ArrowDown','Enter'].includes(event.key)) return;
    event.preventDefault();
    const first = grid.firstElementChild;
    if (event.key === 'Enter') first?.click();
    else first?.focus();
  });
  grid.addEventListener('keydown', event => {
    const direction = {ArrowRight:1, ArrowLeft:-1, ArrowDown:1, ArrowUp:-1}[event.key];
    if (!direction) return;
    event.preventDefault();
    const tiles = [...grid.children];
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const delta = direction * (event.key === 'ArrowDown' || event.key === 'ArrowUp' ? columns : 1);
    tiles[Math.max(0, Math.min(tiles.length - 1, tiles.indexOf(document.activeElement) + delta))]?.focus();
  });

  const ready = Promise.all([readRecords('/gallery/catalog.json'),readRecords('/gallery/character-groups.json')])
    .then(([photos, groups]) => {
      for (const row of photos?.records ?? []) catalog.set(row.id,row);
      for (const [id,row] of Object.entries(groups?.models ?? photos?.models ?? {})) identities.set(id,row);
      render();
    });
  return {open, refresh:render, ready, records:() => [...catalog.values()], info, matchesModel};
}

export function setupGallery(target, donor) {
  const picker = createGalleryPicker(), controls = [];
  function refresh() {
    for (const {select, avatar, trigger} of controls) {
      trigger.disabled = select.disabled;
      const option = select.selectedOptions[0];
      const row = option?.value ? picker.info(option) : null;
      avatar.replaceChildren(portrait(row?.label,row?.url,(img,url) => {img.src = url;}));
    }
    picker.refresh();
  }
  function open(select, trigger = controls.find(control => control.select === select)?.trigger) {
    picker.open(select,{title:select === target ? '选择出镜角色' : '选择动作来源', trigger});
  }
  for (const select of [target, donor]) {
    const label = select.closest('label'), field = element('div','selector');
    const caption = element('label', null, select === target ? '出镜角色' : '动作来自');
    caption.htmlFor = select.id;
    label.replaceWith(field);
    const row = element('div','gallery-select-row'), avatar = element('span','gallery-current');
    avatar.setAttribute('aria-hidden','true');
    const trigger = button('ba-gallery-open','图鉴');
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.setAttribute('aria-label',select === target ? '打开出镜角色图鉴' : '打开动作来源图鉴');
    row.append(avatar,select,trigger);
    field.append(caption,row);
    controls.push({select,avatar,trigger});
    trigger.addEventListener('click',() => open(select));
    select.addEventListener('change',refresh);
  }
  picker.ready.then(refresh);
  refresh();
  return window.baGallery = {open,refresh,records:picker.records};
}
