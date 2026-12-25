// R27.73 73-C 两层契约模块（纯 ESM：无 DOM、无 three、无 node 内置依赖，浏览器/Node 均可载）
// OutfitSpec = 资产级静态规格（带版本与绑定指纹）；OutfitInstance = 运行时穿着实例（带失效降级状态）。
// 只做字段规范、规范化、失效降级判定与顺序无关缓存键；不接入 UI，不改任何现有产品文件。

export const CONTRACT_VERSION = 1;
export const RULE_VERSION = 'r27.73-rule-1';
export const FITTING_VERSION = 'r27.73-fit-1';
export const SPEC_VERSION = 1;
export const ROLES = Object.freeze(['actor', 'head', 'body', 'donor']);

// ---------- 稳定序列化 ----------
// 对象键按键名 UTF-16 单元序递归排序；数组默认保序（集合型字段由 normalizeSpec 先排序）。
// 只接受 JSON 可表达值；-0 归一为 0；NaN/Infinity/函数/符号直接抛错，避免出现"看起来同键其实不同值"。
export function canonical(value) {
  const seen = new Set();
  function walk(v) {
    if (v === null) return 'null';
    const t = typeof v;
    if (t === 'string') return JSON.stringify(v);
    if (t === 'boolean') return v ? 'true' : 'false';
    if (t === 'number') {
      if (!Number.isFinite(v)) throw new TypeError('canonical: 非有限数值不可作为缓存键');
      return JSON.stringify(Object.is(v, -0) ? 0 : v);
    }
    if (t === 'undefined') return undefined;
    if (t !== 'object') throw new TypeError('canonical: 不支持的类型 ' + t);
    if (seen.has(v)) throw new TypeError('canonical: 检测到循环引用');
    seen.add(v);
    let out;
    if (Array.isArray(v)) {
      const items = [];
      for (const item of v) {
        const s = walk(item);
        if (s !== undefined) items.push(s);
      }
      out = '[' + items.join(',') + ']';
    } else {
      if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)
        throw new TypeError('canonical: 只接受纯对象');
      const keys = Object.keys(v).sort();
      const items = [];
      for (const k of keys) {
        const s = walk(v[k]);
        if (s !== undefined) items.push(JSON.stringify(k) + ':' + s);
      }
      out = '{' + items.join(',') + '}';
    }
    seen.delete(v);
    return out;
  }
  const text = walk(value);
  return text === undefined ? 'null' : text;
}

// ---------- 32 位十六进制指纹（cyrb128，非加密；只作键名/去重，不作安全摘要） ----------
export function fingerprint(text) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  const hex = n => (n >>> 0).toString(16).padStart(8, '0');
  return hex(h1) + hex(h2) + hex(h3) + hex(h4);
}

const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const numAsc = list => Array.from(new Set(list.map(Number))).sort((a, b) => a - b);
const isInt = v => Number.isInteger(v);
const isSha = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

// ---------- 资产拓扑指纹（与 73-A 同口径：只看几何/骨架不变量，不看贴图数量与字节） ----------
export function topologySignature(fields) {
  if (!fields) return null;
  const picked = {
    pos: fields.pos_sha256 ?? fields.pos ?? null,
    index: fields.index_sha256 ?? fields.index ?? null,
    vertices: fields.vertices ?? null,
    triangles: fields.triangles ?? null,
    joints: fields.joints ?? null,
    skins: fields.skins ?? null,
    neckRing: fields.neckRing ?? fields.ring ?? null
  };
  if (Object.values(picked).every(v => v === null)) return null;
  return fingerprint(canonical(picked));
}

// ---------- 集合型字段规范化（顺序无关；不改输入） ----------
export function normalizeSpec(spec) {
  const out = clone(spec);
  if (out && typeof out === 'object' && out.rig && typeof out.rig === 'object') {
    const rig = out.rig;
    if (Array.isArray(rig.headJoints)) rig.headJoints = numAsc(rig.headJoints);
    if (Array.isArray(rig.halo)) rig.halo = numAsc(rig.halo);
    if (Array.isArray(rig.mouths)) rig.mouths = numAsc(rig.mouths);
    if (Array.isArray(rig.parts)) {
      rig.parts = rig.parts
        .map(p => ({ ...p }))
        .sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'en'));
    }
  }
  if (out && Array.isArray(out.tags)) out.tags = Array.from(new Set(out.tags.map(String))).sort();
  return out;
}

// ---------- 字段校验 ----------
export function validateSpec(spec) {
  const errors = [], warnings = [];
  if (!spec || typeof spec !== 'object') return { ok: false, errors: ['spec 必须是对象'], warnings };
  if (spec.specVersion !== SPEC_VERSION) errors.push('specVersion 必须为 ' + SPEC_VERSION);
  if (typeof spec.outfitId !== 'string' || !spec.outfitId) errors.push('outfitId 缺失');
  const a = spec.asset;
  if (!a || typeof a !== 'object') errors.push('asset 缺失');
  else {
    if (!isSha(a.sha256)) errors.push('asset.sha256 必须是 64 位小写十六进制');
    if (typeof a.ruleVersion !== 'string' || !a.ruleVersion) errors.push('asset.ruleVersion 缺失');
    if (typeof a.fittingVersion !== 'string' || !a.fittingVersion) errors.push('asset.fittingVersion 缺失');
    if (a.topologySignature != null && !/^[0-9a-f]{32}$/.test(String(a.topologySignature)))
      errors.push('asset.topologySignature 必须是 32 位小写十六进制或 null');
    if (a.topologySignature == null) warnings.push('asset.topologySignature 缺失：SHA 变更时只能判为 needs-refit');
  }
  const rig = spec.rig;
  if (!rig || typeof rig !== 'object') errors.push('rig 缺失');
  else {
    for (const k of ['body', 'head', 'neck']) if (!isInt(rig[k]) || rig[k] < 0) errors.push('rig.' + k + ' 必须是非负整数');
    if (isInt(rig.body) && isInt(rig.head) && rig.body === rig.head) errors.push('rig.body 与 rig.head 不能相同');
    if (!Array.isArray(rig.headJoints) || !rig.headJoints.length) errors.push('rig.headJoints 不能为空');
    else if (!rig.headJoints.every(n => isInt(n) && n >= 0)) errors.push('rig.headJoints 必须是非负整数数组');
    if (rig.parts != null && (!Array.isArray(rig.parts) || !rig.parts.every(p => p && typeof p.name === 'string')))
      errors.push('rig.parts 必须是含 name 的对象数组');
    if (!Array.isArray(rig.parts) || !rig.parts.length) warnings.push('rig.parts 为空：模型缺少分片统计');
  }
  const known = new Set(['specVersion', 'outfitId', 'label', 'kind', 'origin', 'pairing', 'group', 'staticOnly', 'asset', 'rig', 'look', 'tags']);
  for (const k of Object.keys(spec)) if (!known.has(k)) warnings.push('未知顶层字段：' + k);
  return { ok: errors.length === 0, errors, warnings };
}

// ---------- 键 1：资产规格键 ----------
export function specKey(spec) {
  return 'os1:' + fingerprint(canonical(normalizeSpec(spec)));
}

// ---------- 失效降级判定 ----------
// 优先级：规则版本 > 拟合版本 > SHA。
// 规则变更 → invalidate-rule：旧计划与旧拟合一律不复用；
// 拟合变更 → invalidate-fit：保留资产绑定，仅重算拟合缓存；
// SHA 变更且拓扑指纹相等 → rebind-sha：沿用原拟合，只换 SHA（73-A 结论的直接落点）；
// SHA 变更且拓扑指纹缺失/不等 → needs-refit：降级为未拟合静态态（degraded，fallback=unfitted），不静默复用旧缓存；
// 全部一致 → ready。
export function resolveBinding(spec, actual = {}, env = {}) {
  const rule = env.ruleVersion ?? RULE_VERSION;
  const fit = env.fittingVersion ?? FITTING_VERSION;
  const a = spec?.asset ?? {};
  const reasons = [];
  const base = { useCachedPlan: true, useCachedFit: true, updateSha: false, degraded: false, fallback: 'fitted' };
  if (rule !== a.ruleVersion) {
    return { ...base, status: 'invalidate-rule', useCachedPlan: false, useCachedFit: false,
      reasons: ['ruleVersion 不一致：spec=' + a.ruleVersion + ' env=' + rule] };
  }
  if (fit !== a.fittingVersion) {
    return { ...base, status: 'invalidate-fit', useCachedFit: false,
      reasons: ['fittingVersion 不一致：spec=' + a.fittingVersion + ' env=' + fit] };
  }
  const actualSha = actual.sha256 ?? a.sha256;
  if (actualSha === a.sha256) {
    if (actual.sha256 == null) reasons.push('未提供实际 SHA，按未变处理');
    return { ...base, status: 'ready', reasons };
  }
  const specSig = a.topologySignature ?? null;
  const actualSig = actual.topologySignature ?? null;
  if (specSig && actualSig && specSig === actualSig) {
    return { ...base, status: 'rebind-sha', updateSha: true,
      reasons: ['SHA 变更但拓扑指纹一致：可沿用原拟合，仅更新 SHA'] };
  }
  reasons.push(!specSig || !actualSig ? 'SHA 变更且拓扑指纹缺失，禁止沿用旧拟合' : 'SHA 变更且拓扑指纹不一致，必须重烘重拟合');
  return { status: 'needs-refit', useCachedPlan: false, useCachedFit: false, updateSha: false,
    degraded: true, fallback: 'unfitted', reasons };
}

// ---------- 键 2：组合拟合缓存键（顺序无关） ----------
// 输入既可为 { actor, head, body, donor, clip, plan, extras } 对象，也可为 [{ role, spec }, ...] 数组。
// 角色是语义槽位，固定写入键；数组只影响书写顺序，按 role 排序后与对象形态逐字节一致。
export function fittingKey(input, frame = {}) {
  const parts = { actor: null, head: null, body: null, donor: null };
  if (Array.isArray(input)) {
    const seen = new Set();
    for (const item of input) {
      if (!item || !ROLES.includes(item.role)) throw new TypeError('fittingKey: 非法角色槽 ' + (item && item.role));
      if (seen.has(item.role)) throw new TypeError('fittingKey: 角色槽重复 ' + item.role);
      seen.add(item.role);
      parts[item.role] = item.spec ?? null;
    }
  } else if (input && typeof input === 'object') {
    for (const r of ROLES) if (input[r] != null) parts[r] = input[r];
  } else throw new TypeError('fittingKey: 输入必须是对象或角色数组');
  const slots = {};
  for (const r of ROLES) {
    const v = parts[r];
    slots[r] = v == null ? null : typeof v === 'string' ? v : specKey(v);
  }
  const plan = frame.plan && typeof frame.plan === 'object'
    ? { k: frame.plan.k ?? null, w: frame.plan.w ?? null, dy: frame.plan.dy ?? 0, neck: !!frame.plan.neck }
    : null;
  const payload = {
    contract: CONTRACT_VERSION,
    ruleVersion: frame.ruleVersion ?? RULE_VERSION,
    fittingVersion: frame.fittingVersion ?? FITTING_VERSION,
    slots,
    clip: frame.clip ?? null,
    plan,
    extras: frame.extras ?? null
  };
  return 'fk1:' + fingerprint(canonical(payload));
}

// ---------- OutfitInstance 运行时实例 ----------
export function createInstance({ actorId, role, spec, actual = {}, env = {}, overrides = {} } = {}) {
  const v = validateSpec(spec);
  if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings };
  if (typeof actorId !== 'string' || !actorId) return { ok: false, errors: ['actorId 缺失'], warnings: v.warnings };
  if (!ROLES.includes(role)) return { ok: false, errors: ['role 必须是 ' + ROLES.join('/')], warnings: v.warnings };
  if (overrides == null || typeof overrides !== 'object' || Array.isArray(overrides))
    return { ok: false, errors: ['overrides 必须是对象'], warnings: v.warnings };
  const ruleVersion = env.ruleVersion ?? RULE_VERSION;
  const fittingVersion = env.fittingVersion ?? FITTING_VERSION;
  const binding = resolveBinding(spec, actual, { ruleVersion, fittingVersion });
  const instance = {
    instanceVersion: 1,
    instanceId: null,
    actorId,
    role,
    specKey: specKey(spec),
    outfitId: spec.outfitId,
    label: spec.label ?? null,
    assetSha: spec.asset.sha256,
    actualSha: actual.sha256 ?? spec.asset.sha256,
    ruleVersion,
    fittingVersion,
    binding,
    fallback: binding.degraded ? binding.fallback : 'fitted',
    cached: { fit: binding.useCachedFit, plan: binding.useCachedPlan },
    overrides: clone(overrides),
    dirty: binding.degraded || binding.status !== 'ready'
  };
  instance.instanceId = instanceKey(instance);
  return { ok: true, instance, errors: [], warnings: v.warnings };
}

// 单实例键：字段插入顺序无关；语义字段（角色、spec、实际 SHA、版本、覆盖项）任一变化都会换键。
export function instanceKey(instance) {
  const payload = {
    contract: CONTRACT_VERSION,
    actorId: instance.actorId,
    role: instance.role,
    specKey: instance.specKey,
    assetSha: instance.assetSha,
    actualSha: instance.actualSha,
    ruleVersion: instance.ruleVersion,
    fittingVersion: instance.fittingVersion,
    overrides: instance.overrides ?? {}
  };
  return 'oi1:' + fingerprint(canonical(payload));
}

// SHA 重绑（对应 rebind-sha）：只改 SHA 与拓扑指纹，其余字段原样保留，返回新对象。
export function rebindSpec(spec, newSha, topologySig) {
  if (!isSha(newSha)) throw new TypeError('rebindSpec: newSha 必须是 64 位小写十六进制');
  const next = clone(spec);
  next.asset.sha256 = newSha;
  if (topologySig !== undefined) next.asset.topologySignature = topologySig;
  return next;
}
