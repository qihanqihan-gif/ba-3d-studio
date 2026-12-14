// Some textured halos have a NORMAL stream of zero vectors. Lighting that
// stream as PBR yields black. Work only on the parsed copy, never source bytes.
function allZero(json, index, readView) {
  const attr = json.accessors?.[index];
  if (!attr || attr.sparse || attr.componentType !== 5126 || attr.type !== 'VEC3' ||
      !Number.isSafeInteger(attr.count) || attr.count < 1) return false;
  const view = json.bufferViews?.[attr.bufferView];
  if (!view || view.buffer !== 0 || view.extensions) return false;
  const stride = view.byteStride ?? 12, start = attr.byteOffset ?? 0;
  if (!Number.isSafeInteger(stride) || stride < 12 || !Number.isSafeInteger(start) || start < 0) return false;
  const bytes = readView(attr.bufferView, view);
  if (!bytes || start + (attr.count - 1) * stride + 12 > bytes.byteLength) return false;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0, p = start; i < attr.count; i++, p += stride) {
    if (data.getFloat32(p, true) !== 0 || data.getFloat32(p+4, true) !== 0 ||
        data.getFloat32(p+8, true) !== 0) return false;
  }
  return true;
}

export function repairHaloMaterials(json, bin, appended) {
  const copies = new Map(), results = new Map();
  const readView = (index, view) => {
    if (appended?.has(index)) return appended.get(index);
    const offset = view.byteOffset ?? 0;
    if (offset < 0 || offset + view.byteLength > bin.byteLength) return null;
    return bin.subarray(offset, offset + view.byteLength);
  };
  for (const mesh of json.meshes ?? []) for (const part of mesh.primitives ?? []) {
    const id = part.material, mat = json.materials?.[id], normal = part.attributes?.NORMAL;
    if (!mat || normal == null || !/(?:^|[_. -])halo(?=$|[_. 0-9-])/i.test(mat.name) ||
        !mat.pbrMetallicRoughness?.baseColorTexture || mat.normalTexture || mat.extensions ||
        part.extensions || part.attributes.TANGENT != null || part.targets?.some(t => t.NORMAL != null)) continue;
    if (!results.has(normal)) results.set(normal, allZero(json, normal, readView));
    if (!results.get(normal)) continue;
    // The same material can also be used by normally lit parts.
    if (!copies.has(id)) {
      copies.set(id, json.materials.push({...mat, extensions:{KHR_materials_unlit:{}}}) - 1);
    }
    part.material = copies.get(id);
    delete part.attributes.NORMAL;
  }
  if (copies.size) {
    json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), 'KHR_materials_unlit'])];
  }
}
