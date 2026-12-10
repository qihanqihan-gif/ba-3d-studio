const schema = 'r12-surfaces-v1';
const identity = {x: 0, y: 0, z: 0, yaw: 0, scale: 1};
const labels = {wall: '墙纸', floor: '地板', background: '房间背景'};
const oldKeys = {1: 'default', 2: 'default', 3: 'default', 1200: 'blue', 1300: 'blue', 17209: 'arius', 17210: 'arius'};

function surfaceModules(style, part, source, config) {
  const {minX, maxX, minZ} = config.floor;
  const {columns, rows, step} = config;
  const {cells, cornerOffset} = style;
  if (!Number.isInteger(cells) || cells < 1) throw Error('原版表面模块尺寸无效。');
  const nodes = [];
  function place(suffix, x, z, sx = 1, sz = 1) {
    const node = source.clone(true);
    const matrix = node.matrix.clone().makeScale(sx, 1, sz);
    matrix.setPosition(x, config.floorY ?? 0, z);
    node.applyMatrix4(matrix);
    node.name = style.id + '_' + part + '_' + suffix;
    if (part === 'tile') node.userData.roomFloor = true;
    else node.userData.cafeWallSurface = true;
    nodes.push(node);
  }
  const longPivot = cells * .6 - .3;
  if (part === 'tile') {
    for (let x = 0; x < columns; x += cells) {
      for (let z = 0; z < rows; z += cells) {
        const sx = Math.min(cells, columns - x) * step / (cells * .6);
        const sz = Math.min(cells, rows - z) * step / (cells * .6);
        place(x + '_' + z, minX + x * step + longPivot * sx, minZ + z * step + .3 * sz, sx, sz);
      }
    }
  } else if (part === 'left') {
    for (let x = 0; x < columns; x += cells) {
      const sx = Math.min(cells, columns - x) * step / (cells * .6);
      place(x, minX + x * step + longPivot * sx, minZ, sx, 1);
    }
  } else if (part === 'right') {
    for (let z = 0; z < rows; z += cells) {
      const sz = Math.min(cells, rows - z) * step / (cells * .6);
      place(z, maxX, minZ + z * step + .3 * sz, 1, sz);
    }
  } else if (part === 'corner') {
    place(0, maxX + cornerOffset[0], minZ + cornerOffset[1]);
  }
  return nodes;
}

export function setupRoomSurfaces({stage, scene, config, loadModel, saved, message, changed, onEdit, content}) {
  const model = scene.model;
  const kinds = Object.keys(labels).filter(kind => content.styles[kind]?.length);
  const settings = Object.fromEntries(kinds.map(kind => [kind, new Map(
    content.styles[kind].map(row => [oldKeys[row.catalogId] ?? String(row.catalogId), row])
  )]));
  const keysById = Object.fromEntries(kinds.map(kind => [kind, new Map(
    [...settings[kind]].map(([key, row]) => [row.id, key])
  )]));
  const savedAppearance = saved?.schema === schema ? saved : null;
  // Loading changes the rendered room. Only successful user edits change the saved choices.
  const savedChoices = Object.fromEntries(Object.keys(labels)
    .filter(kind => savedAppearance?.[kind])
    .map(kind => [kind, savedAppearance[kind]]));
  const originals = {wall: [], floor: [], background: []};
  const wallShell = [];
  model.traverse(node => {
    if (/^wall_shell_(back|side)$/.test(node.name)) wallShell.push(node);
    if (/^tile_\d+_\d+$/.test(node.name)) originals.floor.push(node);
    if (/^(back|side)_\d+$/.test(node.name) || node.name === 'corner') originals.wall.push(node);
  });

  const originalColors = Object.fromEntries(['wall', 'floor'].map(kind => [kind, new Map()]));
  for (const [kind, colors] of Object.entries(originalColors)) {
    for (const root of originals[kind]) root.traverse(node => {
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        if (material?.color && !colors.has(material)) colors.set(material, material.color.clone());
      }
    });
  }

  const panel = document.createElement('details');
  panel.id = 'room-surfaces';
  const summary = document.createElement('summary');
  summary.textContent = kinds.map(kind => labels[kind]).join('、');
  panel.append(summary);
  const actions = document.createElement('div');
  actions.className = 'actions';
  panel.append(actions);
  const fields = {};
  for (const kind of kinds) {
    const label = document.createElement('label');
    label.textContent = labels[kind] + ' ';
    const pick = document.createElement('select');
    pick.id = 'surface-' + kind;
    for (const [value, row] of settings[kind]) pick.add(new Option(row.label, value));
    pick.onchange = () => select({[kind]: pick.value}).catch(error => message('更换房间外观失败。' + error.message, true));
    fields[kind] = pick;
    label.append(pick);
    actions.append(label);
  }
  const status = document.createElement('p');
  status.className = 'hint';
  status.id = 'surface-status';
  status.setAttribute('role', 'status');
  panel.append(status);
  document.getElementById('room-tools').append(panel);

  const active = Object.fromEntries(kinds.map(kind => [kind, 'default']));
  let desired = {...active}, request = 0, pending = false, warning = '';
  let revision = savedAppearance?.revision ?? 0;
  const installed = Object.fromEntries(kinds.map(kind => [kind, []]));
  const loaders = new Map();
  const waiters = [];
  const pendingEdits = new Set();
  const surfaceTransforms = Object.fromEntries(kinds.map(kind => [kind,
    {...identity, ...savedChoices[kind]?.transform}
  ]));
  let backgroundApplied = false;

  function refresh() {
    for (const kind of kinds) {
      const savedKey = keysById[kind].get(savedChoices[kind]?.id);
      fields[kind].value = pending ? desired[kind] : savedKey ?? desired[kind];
    }
    const waiting = !pending && kinds.some(kind => savedChoices[kind] &&
      (savedChoices[kind].id !== settings[kind].get(active[kind]).id ||
       (kind === 'background' && !backgroundApplied)));
    status.textContent = kinds.map(kind => settings[kind].get(active[kind]).label).join(' · ') +
      (pending ? ' · 正在更换…' : '') + (warning ? ' · ' + warning : '') +
      (waiting ? ' · 部分外观暂未显示，原存档的外观选择会保留。' : '');
    panel.setAttribute('aria-busy', String(pending));
  }

  function acquire(part, url, label) {
    let entry = loaders.get(url);
    if (!entry) {
      entry = {count: 0, ready: Promise.resolve().then(() => loadModel(url, label))};
      loaders.set(url, entry);
    }
    entry.count++;
    return {
      part, ready: entry.ready, nodes: [],
      release() {
        if (--entry.count) return;
        loaders.delete(url);
        entry.ready.then(child => child.releaseLoader(), () => {});
      }
    };
  }
  function discard(rows) {
    for (const row of rows) {
      for (const node of row.nodes) node.removeFromParent();
      row.release();
    }
  }
  async function select(patch, restore = false) {
    for (const [kind, value] of Object.entries(patch)) {
      if (!settings[kind]?.has(value)) throw Error('未登记的房间外观。');
    }
    if (!restore) for (const kind of Object.keys(patch)) pendingEdits.add(kind);
    const next = {...desired, ...patch};
    const serial = ++request;
    desired = next;
    const changes = kinds.filter(kind => next[kind] !== active[kind] || (kind === 'background' && !backgroundApplied));
    pending = changes.length > 0 || pendingEdits.size > 0;
    warning = '';
    refresh();
    const staged = Object.fromEntries(kinds.map(kind => [kind, []]));
    let background;
    try {
      for (const kind of changes) {
        const style = settings[kind].get(next[kind]);
        if (kind === 'background') {
          const image = new Image();
          image.src = style.image;
          background = image.decode().then(() => image);
          continue;
        }
        if (!originals[kind].length) throw Error('找不到房间内的' + labels[kind] + '模块。');
        if (style.palette) {
          const names = new Set([...originalColors[kind].keys()].map(material => material.name));
          if (Object.keys(style.palette).some(name => !names.has(name))) {
            throw Error('找不到房间内与此配色对应的材质。');
          }
        } else if (next[kind] !== 'default') {
          staged[kind] = Object.entries(style.parts).map(([part, url]) =>
            acquire(part, url, style.label));
        }
      }
      const rows = changes.flatMap(kind => staged[kind]);
      const [children, backgroundImage] = await Promise.all([Promise.all(rows.map(row => row.ready)), background]);
      if (serial !== request) return false;
      rows.forEach((row, i) => {
        const kind = row.part === 'tile' ? 'floor' : 'wall';
        row.nodes = surfaceModules(settings[kind].get(next[kind]), row.part, children[i].model, config);
      });
      for (const row of rows) for (const node of row.nodes) model.add(node);
      if (backgroundImage) {
        stage.r12RoomBackdrop = backgroundImage;
        stage.style.backgroundImage = 'url("' + backgroundImage.src + '")';
        stage.style.backgroundSize = 'cover';
        stage.style.backgroundPosition = 'center';
        backgroundApplied = true;
      }
      for (const kind of changes) {
        discard(installed[kind]);
        const palette = settings[kind].get(next[kind]).palette;
        const useBuiltIn = next[kind] === 'default' || Boolean(palette);
        for (const node of originals[kind]) node.visible = useBuiltIn;
        // Installed wallpapers with parts replace the original wall modules including their thickness.
        if (kind === 'wall') for (const node of wallShell) node.visible = useBuiltIn;
        for (const [material, color] of originalColors[kind] ?? []) {
          const tint = palette?.[material.name];
          if (tint) material.color.set(tint);
          else material.color.copy(color);
        }
        installed[kind] = staged[kind];
        staged[kind] = [];
        active[kind] = next[kind];
      }
      let edited = false;
      for (const kind of pendingEdits) {
        const id = settings[kind].get(active[kind]).id;
        edited ||= id !== (savedChoices[kind]?.id ?? settings[kind].get('default').id);
        savedChoices[kind] = {id, transform: {...surfaceTransforms[kind]}};
      }
      pendingEdits.clear();
      if (!restore && (changes.length || edited)) {
        revision++;
        message('已更换房间外观。');
      }
      if (edited) onEdit?.();
      if (changes.length) changed();
      return true;
    } catch (error) {
      if (serial !== request) return false;
      pendingEdits.clear();
      desired = {...active};
      warning = '更换失败，已保留当前外观。' + error.message;
      throw error;
    } finally {
      for (const kind of kinds) discard(staged[kind]);
      if (serial === request) {
        pending = false;
        refresh();
        for (const done of waiters.splice(0)) done();
      }
    }
  }
  const ready = (async () => {
    refresh();
    const patch = {};
    for (const kind of kinds) {
      const key = keysById[kind].get(savedChoices[kind]?.id);
      if (key) patch[kind] = key;
    }
    await select(patch, true);
  })();
  function save() {
    const rendered = Object.fromEntries(kinds.map(kind => [kind,
      {id: settings[kind].get(active[kind]).id, transform: {...surfaceTransforms[kind]}}
    ]));
    return {schema, ...rendered, ...savedChoices, wallHangings: [], revision};
  }
  function inspect() {
    const modules = Object.fromEntries(kinds.flatMap(kind => installed[kind].map(row => [row.part, row.nodes.length])));
    return {
      floorMeshes: originals.floor.length, wallMeshes: originals.wall.length,
      wallShell: wallShell.filter(node => node.visible).length,
      appliedFloorMeshes: modules.tile ?? 0,
      appliedWallMeshes: (modules.left ?? 0) + (modules.right ?? 0) + (modules.corner ?? 0),
      modules, applied: {...active}, desired: {...desired}, pending, backgroundApplied
    };
  }
  function whenSettled() {
    if (!pending) return Promise.resolve();
    return new Promise(resolve => waiters.push(resolve));
  }
  return {ready, save, inspect, select: patch => select(patch), whenSettled};
}
