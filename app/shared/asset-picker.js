export function pickerElement(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

export function pickerButton(className, label) {
  const button = pickerElement('button', className, label);
  button.type = 'button';
  return button;
}

export const normalizePickerText = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase();

export function wirePickerDialog({dialog, heading, search, results, onClose, columns = () => 1}) {
  let opener;
  const visibleButtons = () => [...results.querySelectorAll('button:not(:disabled)')]
    .filter(button => button.getClientRects().length);
  function open(trigger, title) {
    if (dialog.open) return;
    opener = trigger;
    if (title) heading.textContent = title;
    trigger?.setAttribute('aria-expanded', 'true');
    dialog.showModal();
    const focus = matchMedia('(pointer:coarse)').matches ? heading : search;
    (focus || heading).focus({preventScroll:true});
  }
  dialog.classList.add('ba-gallery-dialog');
  heading.tabIndex = -1;
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    opener?.setAttribute('aria-expanded', 'false');
    opener?.focus({preventScroll:true});
    onClose?.();
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    dialog.close();
  });
  search?.addEventListener('keydown', event => {
    if (event.isComposing || !['ArrowDown','Enter'].includes(event.key)) return;
    const buttons = visibleButtons();
    if (event.key === 'Enter' && buttons.length !== 1) return;
    event.preventDefault();
    if (event.key === 'Enter') buttons[0].click();
    else buttons[0]?.focus();
  });
  results.addEventListener('keydown', event => {
    const current = event.target.closest('button');
    if (!current || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    const buttons = visibleButtons();
    const index = buttons.indexOf(current);
    if (index < 0) return;
    event.preventDefault();
    const last = buttons.length - 1;
    const positions = {ArrowLeft:index-1, ArrowRight:index+1, ArrowUp:index-columns(), ArrowDown:index+columns(), Home:0, End:last};
    buttons[Math.min(last,Math.max(0,positions[event.key]))]?.focus();
  });
  return {open};
}

export function createPickerShell({id, inputId, resultsId, resultClass, placeholder, columns, onClose}) {
  const dialog = pickerElement('dialog');
  dialog.id = id;
  const head = pickerElement('header', 'gallery-heading');
  const heading = pickerElement('h2');
  heading.id = id + '-heading';
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = pickerButton('gallery-close', '关闭');
  close.onclick = () => dialog.close();
  head.append(heading, close);
  const toolbar = pickerElement('div', 'gallery-toolbar');
  const search = pickerElement('input', 'gallery-search');
  search.type = 'search';
  search.autocomplete = 'off';
  if (inputId) search.id = inputId;
  search.placeholder = placeholder;
  search.setAttribute('aria-label', placeholder);
  toolbar.append(search);
  const status = pickerElement('div', 'gallery-status');
  const results = pickerElement('div', resultClass);
  if (resultsId) results.id = resultsId;
  dialog.append(head, toolbar, status, results);
  document.body.append(dialog);
  const {open} = wirePickerDialog({dialog, heading, search, results, columns, onClose});
  return {dialog, heading, toolbar, search, status, results, open};
}

export function renderPickerCategories(container, categories, value, onChange) {
  if (categories.length <= 2) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }
  container.hidden = false;
  const focused = container.contains(document.activeElement) && document.activeElement.dataset.value;
  const buttons = categories.map(([key, label]) => {
    const button = pickerButton('', label);
    button.dataset.value = key;
    button.setAttribute('aria-pressed', String(key === value));
    button.onclick = () => onChange(key);
    return button;
  });
  container.replaceChildren(...buttons);
  if (typeof focused === 'string') buttons.find(button => button.dataset.value === focused)?.focus({preventScroll:true});
}

export function hidePickerSelect(select) {
  select.hidden = true;
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  select.classList.add('picker-state');
}

export function bindPickerButton(select, trigger, {fallback, getLabel, available = () => !select.disabled, open}) {
  hidePickerSelect(select);
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.classList.add('picker-trigger');
  function refresh() {
    const option = select.selectedOptions[0];
    const label = getLabel?.(option) ?? (option?.value ? option.dataset.label || option.text : fallback);
    if (trigger.textContent !== label) trigger.textContent = label;
    const caption = trigger.labels?.[0]?.textContent.trim();
    if (caption) trigger.setAttribute('aria-label',caption+' · '+label);
    trigger.disabled = !available();
  }
  trigger.addEventListener('click', () => open(trigger));
  select.addEventListener('change', refresh);
  const observer = new MutationObserver(refresh);
  observer.observe(select, {childList:true, subtree:true, characterData:true, attributes:true,
    attributeFilter:['disabled','label','data-label','selected']});
  refresh();
  return {refresh};
}

export function createOptionPicker({id = 'asset-option-picker', variant = 'motion'} = {}) {
  const cards = variant === 'gallery';
  const shell = createPickerShell({id, resultClass:cards ? 'ba-gallery-grid' : 'picker-list',
    placeholder:cards ? '搜索名称、原名或编号' : '搜索动作中文名、原名或 #编号',
    onClose:() => { active = null; shell.results.replaceChildren(); },
    columns:() => cards ? getComputedStyle(shell.results).gridTemplateColumns.split(' ').length : 1});
  const categories = pickerElement('div', 'picker-categories');
  categories.setAttribute('role', 'group');
  categories.setAttribute('aria-label', cards ? '节目类别' : '动作类别');
  const count = pickerElement('span', 'gallery-count');
  count.setAttribute('role', 'status');
  shell.status.append(count);
  shell.toolbar.after(categories);
  let active, category = '';
  function render() {
    if (!active) return;
    const {select, empty, onChoose} = active;
    const options = [...select.options].filter(option => !option.disabled && (option.value || option.dataset.pickEmpty !== undefined));
    const groups = new Map();
    for (const option of options) if (option.dataset.category) {
      groups.set(option.dataset.category, 1 + (groups.get(option.dataset.category) ?? 0));
    }
    if (!groups.has(category)) category = '';
    renderPickerCategories(categories, [['', '全部 · ' + options.length],
      ...[...groups].map(([name, size]) => [name, name + ' · ' + size])], category, value => {
      category = value;
      render();
    });
    const query = normalizePickerText(shell.search.value).trim();
    const parts = query.split(/\s+/);
    const matches = options.filter(option => (!category || option.dataset.category === category) &&
      (/^#\d+$/.test(query) ? option.dataset.index === query :
        parts.every(part => [option.text, option.value, option.dataset.original, option.dataset.index, option.dataset.search]
          .some(text => normalizePickerText(text).includes(part)))));
    const buttons = matches.map(option => {
      const button = pickerButton(cards ? 'ba-gallery-item' : 'picker-option');
      button.dataset.value = option.value;
      button.setAttribute('aria-pressed', String(option.selected));
      if (cards && option.dataset.image) {
        const img = pickerElement('img', 'picker-card-image');
        img.loading = 'lazy';
        img.alt = '';
        img.src = option.dataset.image;
        img.onerror = () => img.remove();
        button.append(img);
      }
      const label = option.dataset.label || option.text;
      button.append(pickerElement('strong', '', label));
      const detail = [option.dataset.original !== label && option.dataset.original,
        option.dataset.index, option.dataset.duration, option.dataset.detail].filter(Boolean).join(' · ');
      if (detail) button.append(pickerElement('small', 'gallery-code', detail));
      button.onclick = () => {
        if (select.disabled && options.length) return;
        const value = option.value;
        shell.dialog.close();
        if (onChoose) onChoose(value);
        else {
          select.value = value;
          select.dispatchEvent(new Event('change', {bubbles:true}));
        }
      };
      return button;
    });
    count.textContent = matches.length + ' 项';
    shell.results.replaceChildren(...(buttons.length ? buttons :
      [pickerElement('p','gallery-empty',options.length ? '没有匹配的条目。' : empty)]));
    shell.results.scrollTop = 0;
    if (!query && !category) shell.results.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
  }
  shell.search.addEventListener('input', render);
  function open(select, trigger, {title, empty = '此对象没有可选择的片段。', onChoose} = {}) {
    active = {select, empty, onChoose};
    category = shell.search.value = '';
    shell.open(trigger, title);
    render();
  }
  return {open, refresh:() => { if (shell.dialog.open) render(); }};
}
