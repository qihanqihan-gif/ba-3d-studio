/* R12 local GLB admission and IndexedDB persistence.
 * This module deliberately has no dependency on a renderer or on object URLs.
 */

const DB_NAME = 'r12-local-models';
const STORE_NAME = 'models';
const META_STORE_NAME = 'model-metadata';
const MODEL_ID_PREFIX = 'local:';

const BODY_BONES = [
  ['pelvis', 'Bip001 Pelvis'],
  ['spine', 'Bip001 Spine'],
  ['spine1', 'Bip001 Spine1'],
  ['neck', 'Bip001 Neck'],
  ['head', 'Bip001 Head'],
  ['lclavicle', 'Bip001 L Clavicle'],
  ['lupperarm', 'Bip001 L UpperArm'],
  ['lforearm', 'Bip001 L Forearm'],
  ['lhand', 'Bip001 L Hand'],
  ['rclavicle', 'Bip001 R Clavicle'],
  ['rupperarm', 'Bip001 R UpperArm'],
  ['rforearm', 'Bip001 R Forearm'],
  ['rhand', 'Bip001 R Hand'],
  ['lthigh', 'Bip001 L Thigh'],
  ['lcalf', 'Bip001 L Calf'],
  ['lfoot', 'Bip001 L Foot'],
  ['rthigh', 'Bip001 R Thigh'],
  ['rcalf', 'Bip001 R Calf'],
  ['rfoot', 'Bip001 R Foot']
];

const ALIASES = new Map([
  ['hips', 'pelvis'], ['hip', 'pelvis'], ['pelvis', 'pelvis'],
  ['spine', 'spine'], ['spine1', 'spine1'], ['spine2', 'spine1'],
  ['neck', 'neck'], ['head', 'head'],
  ['lclavicle', 'lclavicle'], ['leftclavicle', 'lclavicle'],
  ['lupperarm', 'lupperarm'], ['leftupperarm', 'lupperarm'],
  ['lforearm', 'lforearm'], ['leftforearm', 'lforearm'],
  ['lhand', 'lhand'], ['lefthand', 'lhand'],
  ['rclavicle', 'rclavicle'], ['rightclavicle', 'rclavicle'],
  ['rupperarm', 'rupperarm'], ['rightupperarm', 'rupperarm'],
  ['rforearm', 'rforearm'], ['rightforearm', 'rforearm'],
  ['rhand', 'rhand'], ['righthand', 'rhand'],
  ['lthigh', 'lthigh'], ['leftthigh', 'lthigh'], ['lupperleg', 'lthigh'],
  ['lcalf', 'lcalf'], ['leftcalf', 'lcalf'], ['llowerleg', 'lcalf'],
  ['lfoot', 'lfoot'], ['leftfoot', 'lfoot'],
  ['rthigh', 'rthigh'], ['rightthigh', 'rthigh'], ['rupperleg', 'rthigh'],
  ['rcalf', 'rcalf'], ['rightcalf', 'rcalf'], ['rlowerleg', 'rcalf'],
  ['rfoot', 'rfoot'], ['rightfoot', 'rfoot']
]);

function fail(message, cause) {
  const e = new Error(message);
  e.code = 'LOCAL_MODEL_REJECTED';
  if (cause) e.cause = cause;
  throw e;
}

function normalized(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function canonicalBone(nodeName) {
  const n = normalized(nodeName);
  // Deliberately do not strip arbitrary "Bone_" prefixes: Bone_Head and a
  // side-less lowerarm are ambiguous parts, not BA main bones.
  if (n.startsWith('bip001')) return ALIASES.get(n.slice(6)) || null;
  return ALIASES.get(n) || null;
}

function readU32(view, offset) { return view.getUint32(offset, true); }

function parseGlb(bytes) {
  if (bytes.byteLength < 20) fail('损坏 GLB：文件头不完整');
  const view = new DataView(bytes);
  if (readU32(view, 0) !== 0x46546c67 || readU32(view, 4) !== 2) {
    fail('仅接受 GLB 2.0：文件头或版本无效');
  }
  const declaredLength = readU32(view, 8);
  if (declaredLength !== bytes.byteLength) fail('损坏 GLB：声明长度与文件长度不一致');
  let offset = 12; let json = null; let bin = null;
  while (offset < declaredLength) {
    if (offset + 8 > declaredLength) fail('损坏 GLB：块头越界');
    const length = readU32(view, offset); const type = readU32(view, offset + 4);
    offset += 8;
    if (offset + length > declaredLength) fail('损坏 GLB：块长度越界');
    // Keep the BIN as a view into the one input ArrayBuffer; do not duplicate
    // a large model just to inspect geometry bounds.
    const chunk = new Uint8Array(bytes, offset, length);
    if (type === 0x4e4f534a) {
      try { json = JSON.parse(new TextDecoder().decode(chunk)); }
      catch (e) { fail('损坏 GLB：JSON 块不可解析', e); }
    } else if (type === 0x004e4942 && !bin) bin = chunk;
    offset += length;
  }
  if (!json || !Array.isArray(json.nodes)) fail('损坏 GLB：缺少有效节点表');
  if (!bin) fail('GLB 缺少内嵌 BIN：不接受外部缓冲或空模型');
  for (const b of (json.buffers || [])) if (b.uri && !b.uri.startsWith('data:')) fail('拒绝外部缓冲：GLB 不是自包含文件');
  const images = json.images ?? [], views = json.bufferViews ?? [];
  for (const image of images) {
    if (image.uri) {
      if (!image.uri.startsWith('data:')) fail('拒绝外部贴图：请导出内嵌贴图的自包含 GLB');
    } else if (!Number.isInteger(image.bufferView) || !views[image.bufferView]) {
      fail('贴图缺失：找不到内嵌的图像数据');
    }
  }
  for (const texture of json.textures ?? []) {
    const sources=[texture.source,texture.extensions?.KHR_texture_basisu?.source,
      texture.extensions?.EXT_texture_webp?.source,texture.extensions?.EXT_texture_avif?.source];
    for (const i of sources) {
      if (i!==undefined && (!Number.isInteger(i) || !images[i])) fail('贴图缺失：纹理引用的图像不存在');
    }
  }
  return { json, bin };
}

const COMPONENT_BYTES = new Map([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]]);
const TYPE_COMPONENTS = new Map([['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4], ['MAT2', 4], ['MAT3', 9], ['MAT4', 16]]);

function validateAccessor(gltf, accessorIndex, bin, label) {
  const accessor = (gltf.accessors || [])[accessorIndex];
  if (!accessor || !Number.isInteger(accessor.bufferView)) fail(`损坏 GLB：${label} POSITION accessor 无效`);
  const view = (gltf.bufferViews || [])[accessor.bufferView];
  const componentBytes = COMPONENT_BYTES.get(accessor.componentType); const components = TYPE_COMPONENTS.get(accessor.type);
  if (!view || view.buffer !== 0 || !componentBytes || accessor.type !== 'VEC3' || !Number.isSafeInteger(accessor.count) || accessor.count < 1) fail(`损坏或不支持的 GLB：${label} 的 POSITION 需要内嵌三维坐标`);
  const width = componentBytes * components;
  const stride = view.byteStride ?? width;
  const offset = accessor.byteOffset ?? 0, start = view.byteOffset ?? 0;
  const needed = stride * (accessor.count - 1) + width;
  if (![offset,start,stride,view.byteLength].every(Number.isSafeInteger)
      || offset < 0 || start < 0 || stride < width || start + view.byteLength > bin.byteLength
      || offset + needed > view.byteLength) fail(`损坏 GLB：${label} 几何数据越过 BIN 上界`);
  return accessor;
}

function activeNodes(gltf) {
  const sceneIndex = Number.isInteger(gltf.scene) ? gltf.scene : 0;
  const scene = (gltf.scenes || [])[sceneIndex];
  if (!scene || !Array.isArray(scene.nodes)) fail('GLB 没有可用的 active scene');
  const active = new Set(); const parent = new Map();
  const visit = (index, p) => {
    if (!Number.isInteger(index) || index < 0 || index >= gltf.nodes.length) fail('损坏 GLB：节点引用越界');
    if (active.has(index)) fail('损坏 GLB：场景节点重复挂接或形成循环');
    active.add(index); if (p !== undefined) parent.set(index, p);
    const node = gltf.nodes[index] || {};
    if (Array.isArray(node.children)) for (const child of node.children) visit(child, index);
  };
  for (const root of scene.nodes) visit(root, undefined);
  return { active, parent };
}

function makeSummary(gltf, active, parent, bin) {
  const warnings = []; const meshNodes = []; const ambiguousBones = [];
  for (const index of active) {
    const node = gltf.nodes[index];
    if (Number.isInteger(node.mesh)) {
      const mesh = (gltf.meshes || [])[node.mesh];
      if (!mesh || !Array.isArray(mesh.primitives) || mesh.primitives.length === 0) fail('拒绝不可见模型：网格没有有效 primitives');
      const placeholder = node.name === 'BoundsOnly' || mesh.name === 'BoundsOnly';
      if (placeholder) continue;
      meshNodes.push({ index, mesh: node.mesh, skin: node.skin });
    }
  }
  if (!meshNodes.length) fail('拒绝 BoundsOnly/动作包：active scene 中没有可见角色网格');

  // Validate every active real mesh POSITION, and collect every skin used by
  // those meshes. Never infer the unreferenced skin 0.
  for (const m of meshNodes) {
    const mesh = gltf.meshes[m.mesh];
    for (const primitive of mesh.primitives) {
      if (!primitive.attributes || primitive.attributes.POSITION === undefined) fail(`拒绝不可见模型：${mesh.name || `mesh#${m.mesh}`} 缺少 POSITION`);
      validateAccessor(gltf, primitive.attributes.POSITION, bin, mesh.name || `mesh#${m.mesh}`);
    }
  }
  const skinIndexes = new Set(meshNodes.map(m => m.skin).filter(Number.isInteger));
  const jointSet = new Set();
  for (const skinIndex of skinIndexes) {
    const skin = (gltf.skins || [])[skinIndex];
    if (!skin || !Array.isArray(skin.joints)) fail('损坏 GLB：蒙皮 joints 无效');
    for (const j of skin.joints) {
      if (!active.has(j)) continue;
      jointSet.add(j); let p = parent.get(j);
      while (p !== undefined) { jointSet.add(p); p = parent.get(p); }
    }
  }
  if (!jointSet.size) for (const i of active) if (canonicalBone(gltf.nodes[i].name)) jointSet.add(i);
  for (const index of jointSet) {
    const n = normalized(gltf.nodes[index].name);
    if (n.includes('lowerarm') || n.includes('bonehead')) ambiguousBones.push(gltf.nodes[index].name);
  }

  const matches = new Map();
  for (const index of jointSet) {
    const key = canonicalBone(gltf.nodes[index].name);
    if (key) {
      if (!matches.has(key)) matches.set(key, []);
      matches.get(key).push(index);
    }
  }
  const missingBones = BODY_BONES.filter(([key]) => !matches.has(key)).map(([, label]) => label);
  const duplicateBones = [...matches.entries()].filter(([, indexes]) => indexes.length > 1)
    .map(([key, indexes]) => `${BODY_BONES.find(([k]) => k === key)?.[1] || key}: ${indexes.map(i => gltf.nodes[i].name).join(', ')}`);
  if (missingBones.length) warnings.push(`缺少主骨 ${missingBones.join(', ')}`);
  if (duplicateBones.length) warnings.push(`主骨重名或重复命中 ${duplicateBones.join('；')}`);
  if (ambiguousBones.length) warnings.push(`骨名有歧义，未作为主骨命中：${ambiguousBones.join(', ')}`);
  if (!(gltf.animations || []).length) warnings.push('无内置动作，可作为静态模型');
  const chains = {};
  for (const [key, label] of BODY_BONES) {
    const indexes = matches.get(key) || [];
    chains[key] = indexes.map(i => {
      const chain = []; let p = i;
      while (p !== undefined && chain.length < 64) { chain.unshift(gltf.nodes[p].name || `node#${p}`); p = parent.get(p); }
      return chain;
    });
  }
  return {
    totalBones: 19,
    // A broad pelvis check also covers names such as mixamorig:Hips which
    // the runtime accepts but the stricter BA bone audit does not count.
    possiblePelvis: [...active].some(i => /(?:pelvis|hips?)$/.test(normalized(gltf.nodes[i].name))),
    matchedBones: 19 - missingBones.length,
    missingBones,
    duplicateBones,
    ambiguousBones,
    clipCount: Array.isArray(gltf.animations) ? gltf.animations.length : 0,
    clips: Array.isArray(gltf.animations) ? gltf.animations.map((clip, index) => ({ index, name: String(clip.name || `animation_${index}`) })) : [],
    meshCount: meshNodes.length,
    warnings,
    chains,
    boneScope: 'active scene 所有真实网格使用的 skin joints 加父链；不从 m_RootBone 向下猜测主骨'
  };
}

export function modelCapabilities(summary) {
  const clips = summary?.clips;
  const count = summary?.matchedBones;
  let body = 'unknown';
  if (summary?.possiblePelvis === false) body = 'none';
  else if (count === BODY_BONES.length && summary?.duplicateBones?.length === 0) body = 'full';
  else if (count > 0) body = 'partial';

  const borrowing = {
    full: '可试借人形动作，姿势需按片段检查',
    partial: '人体骨位部分匹配，借播时按双方骨架检查',
    none: '未找到人形骨盆，仅支持原生表演或静态摆放',
    unknown: '人形骨架待核对，借播时按双方骨架检查',
  }[body];
  const native = Array.isArray(clips) ? (clips.length ? '本人原片 '+clips.length+' 段' : '无本人原片，可静态摆放') : '本人原片待核对';
  const walking = !Array.isArray(clips) ? '自动步行待核对' : clips.some(clip => clip.name === 'Cafe_Walk')
    ? '有咖啡厅走路片段，可试走到席位' : '无 Cafe_Walk，不能自动走到席位';
  return {body, native, walking, borrowing, detail: [native, borrowing, walking].join(' · ')};
}

async function sha256Hex(bytes) {
  if (!globalThis.crypto?.subtle) fail('当前浏览器没有 Web Crypto，无法建立文件身份');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function prepareLocalModel(file) {
  if (!(file instanceof Blob)) fail('输入必须是 File/Blob');
  let bytes;
  try { bytes = await file.arrayBuffer(); } catch (e) { fail('无法读取本地模型文件', e); }
  const { json, bin } = parseGlb(bytes);
  const { active, parent } = activeNodes(json);
  const summary = makeSummary(json, active, parent, bin);
  const hash = await sha256Hex(bytes);
  return {
    id: MODEL_ID_PREFIX + hash,
    name: typeof file.name === 'string' ? file.name : 'local-model.glb',
    summary,
    file
  };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('当前环境禁用 IndexedDB')); return; }
    let request; let blocked = false; let settled = false;
    const failOpen = error => { if (!settled) { settled = true; reject(error); } };
    try { request = indexedDB.open(DB_NAME, 2); } catch (e) { reject(e); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(META_STORE_NAME)) {
        const meta = db.createObjectStore(META_STORE_NAME, { keyPath: 'id' });
        // v1 compatibility migration: copy only metadata; listLocalModels no
        // longer opens the Blob-bearing store for ordinary listings.
        if (request.transaction && request.transaction.objectStoreNames.contains(STORE_NAME)) {
          request.transaction.objectStore(STORE_NAME).openCursor().onsuccess = event => {
            const cursor = event.target.result;
            if (!cursor) return;
            const row = cursor.value;
            meta.put({ id: row.id, name: row.name, summary: row.summary || {} });
            cursor.continue();
          };
        }
      }
    };
    request.onerror = () => failOpen(request.error || new Error('IndexedDB 打开失败'));
    request.onblocked = () => { blocked = true; failOpen(new Error('IndexedDB 被阻塞：请关闭占用 r12-local-models 的旧页面')); };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      settled = true; resolve(db);
    };
  });
}

function closeAfter(db, operation) {
  return Promise.resolve().then(operation).finally(() => db.close());
}

export async function saveLocalModel(record) {
  if (!record || typeof record.id !== 'string' || !record.id.startsWith(MODEL_ID_PREFIX) || !(record.file instanceof Blob)) {
    throw new Error('本地模型记录无效：需要 local: SHA-256 id 与 Blob');
  }
  const db = await openDatabase();
  const stored = { id: record.id, name: String(record.name || 'local-model.glb'), summary: record.summary || {}, blob: record.file };
  return closeAfter(db, () => new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, META_STORE_NAME], 'readwrite');
    const req = tx.objectStore(STORE_NAME).put(stored);
    tx.objectStore(META_STORE_NAME).put({ id: stored.id, name: stored.name, summary: stored.summary });
    let requestError;
    req.onerror = () => { requestError = req.error; };
    tx.oncomplete = () => resolve({ ...record, file: record.file });
    tx.onerror = () => reject(requestError || tx.error || new Error('IndexedDB 保存失败（可能是配额或权限限制）'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB 保存事务被中止（可能是配额或权限限制）'));
  }));
}

export async function readLocalModel(id) {
  if (typeof id !== 'string' || !id.startsWith(MODEL_ID_PREFIX)) throw new Error('本地模型 id 无效');
  const db = await openDatabase();
  return closeAfter(db, () => new Promise((resolve, reject) => {
    const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(id);
    req.onsuccess = () => { const row = req.result; resolve(row ? { id: row.id, name: row.name, summary: row.summary, file: row.blob } : null); };
    req.onerror = () => reject(req.error || new Error('IndexedDB 读取失败'));
  }));
}

// Metadata-only listing for the picker. Blobs are intentionally never read or
// returned here, so opening the list does not decode or duplicate model data.
export async function listLocalModels() {
  const db = await openDatabase();
  return closeAfter(db, () => new Promise((resolve, reject) => {
    const req = db.transaction(META_STORE_NAME, 'readonly').objectStore(META_STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result || []).map(row => ({ id: row.id, name: row.name, summary: row.summary })));
    req.onerror = () => reject(req.error || new Error('IndexedDB 列表读取失败'));
  }));
}
