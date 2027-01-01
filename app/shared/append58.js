/* R27.052: dependency-free, single appended glTF animation take. */
const MAGIC = 0x46546c67, VERSION = 2, JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942;
const MAX = { json: 64 * 1024 * 1024, bin: 512 * 1024 * 1024, times: 200000, tracks: 4096, extras: 8 * 1024 * 1024 };
const fail = message => { throw new Error(`R27.052 take: ${message}`); };
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const align4 = n => (n + 3) & ~3;
function bytesOf(x) { if (!(x instanceof Uint8Array)) fail('需要 Uint8Array'); return x; }
function u32(a, p) { return new DataView(a.buffer, a.byteOffset, a.byteLength).getUint32(p, true); }
function put32(a, p, v) { new DataView(a.buffer).setUint32(p, v, true); }
function hash(a) { let h = 0x811c9dc5; for (const b of a) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
function parse(bytes) {
  bytesOf(bytes); if (bytes.byteLength < 20 || u32(bytes, 0) !== MAGIC || u32(bytes, 4) !== VERSION) fail('不是 GLB 2.0');
  const length = u32(bytes, 8); if (length !== bytes.byteLength || length > MAX.bin + MAX.json) fail('GLB 长度无效');
  let p = 12, json = null, bin = null;
  while (p < length) { if (p + 8 > length) fail('块头越界'); const n = u32(bytes, p), t = u32(bytes, p + 4); p += 8; if (p + n > length || (n & 3)) fail('块长度无效'); const c = bytes.subarray(p, p + n); p += n; if (t === JSON_CHUNK) { if (json) fail('重复 JSON 块'); json = c; } else if (t === BIN_CHUNK) { if (bin) fail('重复 BIN 块'); bin = c; } }
  if (!json || !bin) fail('需要 JSON 与 BIN 块');
  let doc; try { doc = JSON.parse(new TextDecoder().decode(json)); } catch { fail('JSON 不可解析'); }
  if(isObj(doc)&&doc.animations===undefined)doc.animations=[];
  if (!isObj(doc) || !Array.isArray(doc.animations) || !Array.isArray(doc.accessors) || !Array.isArray(doc.bufferViews) || !Array.isArray(doc.buffers)) fail('GLTF 表缺失');
  if (doc.buffers.length !== 1 || doc.buffers[0].uri || doc.buffers[0].byteLength > bin.byteLength) fail('拒绝外部或无效 BIN');
  return { doc, bin, json, bytes };
}
function finiteArray(v, label, max) { if (!(v instanceof Float32Array) || !v.length || v.length > max || v.some(x => !Number.isFinite(x))) fail(`${label} 必须是有限 Float32Array`); }
function normalizeTracks(take, doc) {
  if (!isObj(take) || typeof take.name !== 'string' || !take.name || take.name.length > 4096 || !(take.times instanceof Float32Array)) fail('take 形状无效');
  finiteArray(take.times, 'times', MAX.times); if (take.times.some((x, i) => x < 0 || (i && x <= take.times[i - 1]))) fail('times 必须非负且严格递增');
  if (!Array.isArray(take.tracks) || take.tracks.length > MAX.tracks) fail('tracks 数量无效');
  if (!isObj(take.extras)) fail('extras 必须是对象');
  let extraText; try { extraText = JSON.stringify(take.extras); } catch { fail('extras 不可序列化'); } if (extraText.length > MAX.extras) fail('extras 超限');
  const seen = new Set();
  return take.tracks.map((tr, i) => {
    if (!isObj(tr) || !Number.isInteger(tr.node) || tr.node < 0 || tr.node >= doc.nodes.length || typeof tr.path !== 'string' || !['translation', 'rotation', 'scale', 'weights'].includes(tr.path)) fail(`track ${i} 形状/节点无效`);
    if (doc.nodes[tr.node]?.matrix) fail(`track ${i} 目标节点含 matrix`);
    const key = `${tr.node}:${tr.path}`; if (seen.has(key)) fail(`重复通道 ${key}`); seen.add(key);
    if (tr.path === 'weights') {
      const mesh = Number.isInteger(doc.nodes[tr.node]?.mesh) ? doc.meshes?.[doc.nodes[tr.node].mesh] : null;
      if (!mesh?.primitives?.length || mesh.primitives.some(primitive => !Array.isArray(primitive.targets) || primitive.targets.length !== 1)) fail(`track ${i} weights 要求恰有一个 morph target`);
    }
    const width = tr.path === 'rotation' ? 4 : tr.path === 'weights' ? 1 : 3; finiteArray(tr.values, `track ${i}.values`, MAX.times * width);
    if (tr.values.length !== take.times.length * width) fail(`track ${i} 长度不匹配`);
    const values = new Float32Array(tr.values); if (tr.path === 'rotation') for (let k = 0; k < take.times.length; k++) { const q = values.subarray(k * 4, k * 4 + 4), n = Math.hypot(...q); if (!(n > 1e-12)) fail(`track ${i} 四元数不可归一化`); for (let j = 0; j < 4; j++) q[j] /= n; if (k && q[0] * values[(k - 1) * 4] + q[1] * values[(k - 1) * 4 + 1] + q[2] * values[(k - 1) * 4 + 2] + q[3] * values[(k - 1) * 4 + 3] < 0) for (let j = 0; j < 4; j++) q[j] = -q[j]; }
    return { node: tr.node, path: tr.path, values };
  });
}
function makeChunk(type, data) { const n = align4(data.length), out = new Uint8Array(8 + n); put32(out, 0, n); put32(out, 4, type); if (type === JSON_CHUNK) out.fill(0x20, 8); out.set(data, 8); return out; }

export function addTake(base, take) {
  base = bytesOf(base); const b = parse(base); const tracks = normalizeTracks(take, b.doc);
  const times = take.times; const oldBin = b.bin; const bin = new Uint8Array(align4(oldBin.length) + times.byteLength + tracks.reduce((n, t) => n + t.values.byteLength, 0)); bin.set(oldBin);
  let cursor = align4(oldBin.length); const views = [], accessors = [], channels = [], samplers = [], markerTracks = [];
  const append = (typed, type, componentType = 5126, minmax = null) => { cursor = align4(cursor); const offset = cursor; bin.set(new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength), cursor); cursor += typed.byteLength; const view = b.doc.bufferViews.length + views.length; views.push({ buffer: 0, byteOffset: offset, byteLength: typed.byteLength }); const acc = b.doc.accessors.length + accessors.length; const a = { bufferView: view, componentType, count: typed.length / (type === 'SCALAR' ? 1 : Number(type.slice(3))), type }; if (minmax) { a.min = [minmax[0]]; a.max = [minmax[1]]; } accessors.push(a); return acc; };
  const input = append(times, 'SCALAR', 5126, [times[0], times[times.length - 1]]);
  tracks.forEach((t, i) => { if (t.node >= b.doc.nodes.length) fail(`track ${i} 节点越界`); const output = append(t.values, t.path === 'rotation' ? 'VEC4' : t.path === 'weights' ? 'SCALAR' : 'VEC3'); const sampler = samplers.length; samplers.push({ input, output, interpolation: 'LINEAR' }); channels.push({ sampler, target: { node: t.node, path: t.path } }); markerTracks.push({ node: t.node, path: t.path, input, output }); });
  b.doc.bufferViews.push(...views); b.doc.accessors.push(...accessors); b.doc.buffers[0].byteLength = cursor;
  const baseBinHash = hash(b.bin), baseJsonHash = hash(b.json); b.doc.animations.push({ name: take.name, samplers, channels, extras: { __r27_058_take: { version: 1, baseLength: base.byteLength, baseBinLength: b.bin.length, baseBinHash, baseJsonHash, tracks: markerTracks }, user: take.extras } });
  const json = new TextEncoder().encode(JSON.stringify(b.doc)); const jsonChunk = makeChunk(JSON_CHUNK, json), binChunk = makeChunk(BIN_CHUNK, bin.subarray(0, cursor)); const out = new Uint8Array(12 + jsonChunk.length + binChunk.length); put32(out, 0, MAGIC); put32(out, 4, VERSION); put32(out, 8, out.length); out.set(jsonChunk, 12); out.set(binChunk, 12 + jsonChunk.length); return out;
}
