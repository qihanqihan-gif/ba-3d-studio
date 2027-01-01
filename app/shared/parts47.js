// Input is the validated, embedded 046 master, never an untrusted dropped file.
export function variant(bytes, allowed, hidden) {
  const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const fail=msg=>{throw new Error(msg)}
  if (dv.getUint32(0,true)!==0x46546c67 || dv.getUint32(4,true)!==2 || dv.getUint32(8,true)!==bytes.length || dv.getUint32(16,true)!==0x4e4f534a) fail('不是预期的 GLB')
  const end=20+dv.getUint32(12,true),g=JSON.parse(new TextDecoder().decode(bytes.subarray(20,end)))
  if (dv.getUint32(end+4,true)!==0x004e4942 || dv.getUint32(end,true)+end+8!==bytes.length) fail('模型二进制段不完整')
  const tags=[]
  for(const key of hidden) {
    const part=allowed.find(p=>p.key===key)
    if (!part) fail('配件未登记')
    const i=part.node,n=g.nodes[i],m=g.meshes[n?.mesh],a=g.asset.extras.assembly46
    if(!m || n.children?.length || m.primitives.length!==1 || i===a.mainNode ||
       g.skins.some(s=>s.joints.includes(i)) || n.weights || m.weights ||
       g.animations.some(ac=>ac.channels.some(c=>c.target.node===i&&c.target.path==='weights')) ||
       m.primitives.some(pr=>pr.targets || g.accessors[pr.indices].count!==part.triangles*3)) fail('需要保留身体、变形或骨骼依赖')
    // Keep every transform and animation target. Detached mesh data remains in BIN.
    delete n.skin;delete n.mesh;tags.push(key)
  }
  if(!tags.length)return bytes.slice()
  g.asset.extras.appearance47={schema:1,hidden:tags.sort()}
  // Preserve signed zero as well. A default JSON.stringify would collapse -0 in transforms.
  const encode=v=>Array.isArray(v)?'['+v.map(encode).join(',')+']':
    v!==null && typeof v==='object'?'{'+Object.keys(v).map(k=>JSON.stringify(k)+':'+encode(v[k])).join(',')+'}':
    Object.is(v,-0)?'-0':JSON.stringify(v)
  const json=new TextEncoder().encode(encode(g)),size=Math.ceil(json.length/4)*4
  const out=new Uint8Array(20+size+bytes.length-end),patch=new DataView(out.buffer)
  out.set(bytes.subarray(0,20));patch.setUint32(8,out.length,true);patch.setUint32(12,size,true)
  out.fill(32,20,20+size);out.set(json,20);out.set(bytes.subarray(end),20+size)
  return out
}
