// Declarative material corrections, data-only.
//
// The assets this app renders are distributed outside this repository, so a fix
// cannot live inside a GLB: anyone cloning the framework would never receive it.
// A rule here therefore carries numbers only -- no textures, no copied assets --
// and is applied after load. A rule whose asset is absent simply never matches.
//
// Rules are keyed on GLB file name AND material name. That is deliberate: names
// like "Default" appear in dozens of unrelated assets, so a bare material name
// would silently repaint the wrong model. Rules missing either key are refused.
const CONFIG_URL = new URL('./material-fixes.json', import.meta.url);
const SCHEMA = 'ba.cafe.material-fixes.v1';

const state = {rules: [], invalid: [], loaded: false, error: null, applied: []};

function basename(path) {
  const clean = String(path || '').split(/[?#]/)[0].replace(/\\/g, '/');
  return clean.slice(clean.lastIndexOf('/') + 1);
}

function rulesFrom(document) {
  if (!document || document.schema !== SCHEMA) throw Error('材质纠正表 schema 不匹配: ' + (document && document.schema));
  const valid = [];
  for (const entry of document.fixes || []) {
    const asset = typeof entry.asset === 'string' ? entry.asset.trim() : '';
    const material = typeof entry.material === 'string' ? entry.material.trim() : '';
    if (!asset || !material) {
      state.invalid.push({entry, reason: '缺少 asset 或 material（禁止裸材质名匹配）'});
      continue;
    }
    if (entry.hide === true && entry.mesh != null && typeof entry.mesh !== 'string') {
      state.invalid.push({entry, reason: 'mesh 必须是字符串或 null'});
      continue;
    }
    if (!entry.hide && (!entry.set || typeof entry.set !== 'object')) {
      state.invalid.push({entry, reason: '既没有 set 也没有 hide'});
      continue;
    }
    valid.push({asset, material, mesh: entry.mesh ?? null, hide: entry.hide === true,
      set: entry.set || {}, why: entry.why || ''});
  }
  return valid;
}

// Loaded once per page. A malformed table must never stop the room from opening,
// so failures are recorded instead of thrown.
export async function loadMaterialFixes() {
  if (state.loaded) return state;
  state.loaded = true;
  try {
    const response = await fetch(CONFIG_URL, {cache: 'no-cache'});
    if (!response.ok) throw Error('HTTP ' + response.status);
    state.rules = rulesFrom(await response.json());
  } catch (error) {
    state.rules = [];
    state.error = String(error && error.message || error);
  }
  return state;
}

function sameName(value, wanted) {
  return String(value || '').trim().toLowerCase() === String(wanted).trim().toLowerCase();
}

function applySet(material, set) {
  if (set.color != null && material.color && typeof material.color.set === 'function') {
    material.color.set(set.color);
  }
  if (Number.isFinite(set.opacity)) material.opacity = set.opacity;
  if (set.transparent === true) material.transparent = true;
  if (set.transparent === false) material.transparent = false;
  if (Number.isFinite(set.roughness)) material.roughness = set.roughness;
  if (Number.isFinite(set.metalness)) material.metalness = set.metalness;
  if (Number.isFinite(set.emissiveIntensity)) material.emissiveIntensity = set.emissiveIntensity;
  if (set.emissive != null && material.emissive && typeof material.emissive.set === 'function') {
    material.emissive.set(set.emissive);
  }
  if (typeof set.depthWrite === 'boolean') material.depthWrite = set.depthWrite;
  if (set.side != null) material.side = set.side;
  material.needsUpdate = true;
}

// Applied to the freshly loaded model before it joins the scene. Returns the list
// of rules that actually matched, so a caller can prove the hook ran.
export async function applyMaterialFixes(root, url) {
  const table = await loadMaterialFixes();
  if (!root || !table.rules.length) return [];
  const asset = basename(url);
  const hits = [];
  root.traverse(node => {
    if (!node.isMesh) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material) continue;
      for (const rule of table.rules) {
        if (!sameName(asset, rule.asset)) continue;
        if (!sameName(material.name, rule.material)) continue;
        if (rule.mesh != null && !sameName(node.name, rule.mesh)) continue;
        if (rule.hide) {
          node.visible = false;
        } else {
          applySet(material, rule.set);
        }
        hits.push({asset: rule.asset, material: rule.material, mesh: node.name || '',
          hide: rule.hide, set: rule.hide ? null : rule.set});
      }
    }
  });
  if (hits.length) {
    root.userData = root.userData || {};
    root.userData.materialFixesApplied = hits;
    state.applied.push({asset, hits});
  }
  return hits;
}

// Read-only view for diagnostics: how many rules loaded, which ones were refused.
export function materialFixReport() {
  return {schema: SCHEMA, loaded: state.loaded, rules: state.rules.length,
    invalid: state.invalid, error: state.error, assets: state.applied.length};
}
