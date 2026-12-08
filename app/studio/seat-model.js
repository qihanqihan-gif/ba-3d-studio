const normalized = name => name.toLowerCase().replace(/[^a-z0-9]/g, "");

export function captureRig(root, {allowAmbiguousSkirt=false, unboundAccessoryNames=[]} = {}) {
  const rig = new Map();
  const ambiguous = new Set();
  const unboundAccessories = new Set(unboundAccessoryNames);
  let unbound = 0;
  const boneRoot = root.getObjectByName("bone_root");
  if (!boneRoot) throw Error("角色缺少 bone_root");
  boneRoot.traverse(node => {
    const name = normalized(node.name);
    const entry = {node, parent: normalized(node.parent.name), position: node.position.clone(),
      rotation: node.quaternion.clone(), scale: node.scale.clone()};
    if (!name) throw Error("骨骼名称为空");
    if (!rig.has(name) && !ambiguous.has(name)) {
      rig.set(name, entry);
      return;
    }
    if (!(allowAmbiguousSkirt && /^boneskirt/.test(name)) && !unboundAccessories.has(name))
      throw Error("骨骼名称有歧义 " + node.name);
    // Keep both original transforms available for reset and source sampling.
    // Neither duplicate is a canonical joint for cross-model correspondence.
    if (rig.has(name)) {
      rig.set("unbound:" + unbound++, rig.get(name));
      rig.delete(name);
      ambiguous.add(name);
    }
    rig.set("unbound:" + unbound++, entry);
  });
  return rig;
}

export function furnitureDriver(root, data, conf) {
  const clip = data.animations.find(row => row.name === conf.animation);
  if (!clip?.channels.length) throw Error("家具动作没有可用曲线");
  const animator = root.getObjectByName(conf.root);
  function resolve(path) {
    let node = animator;
    for (const part of path.split("/").filter(Boolean)) {
      if (!node) break;
      node = node.children.find(child => child.name === part);
    }
    if (!node) throw Error("家具曲线找不到原节点 " + path);
    return node;
  }
  const channels = clip.channels.map(channel => {
    const node = resolve(channel.path);
    const prop = {translation: "position", rotation: "quaternion", scale: "scale"}[channel.target];
    if (!prop || !channel.times.length || channel.times.length !== channel.gltf_values.length)
      throw Error("无效家具曲线 " + channel.path);
    return {...channel, out: node[prop], next: node[prop].clone()};
  });
  const toggles = Object.entries(clip.renderer_toggles || {}).map(([path, keys]) => [resolve(path), keys]);
  return t => {
    for (const channel of channels) {
      const {times, gltf_values: values, out, next} = channel;
      let first = 0, last = times.length;
      while (first < last) {
        const mid = (first + last) >>> 1;
        if (times[mid] <= t) first = mid+1; else last = mid;
      }
      const i = Math.max(0, first-1), j = Math.min(times.length-1, first);
      out.fromArray(values[i]);
      if (i !== j) {
        const mix = Math.max(0, Math.min(1, (t-times[i]) / (times[j]-times[i])));
        next.fromArray(values[j]);
        if (channel.target === "rotation") out.slerp(next, mix); else out.lerp(next, mix);
      }
    }
    for (const [node, keys] of toggles) {
      const key = keys.findLast(k => k.time <= t);
      if (key) node.visible = key.enabled;
    }
  };
}

export function getMouth(root) {
  let mouth;
  root.traverse(mesh => {
    if (!mesh.isMesh || mesh.material.name !== "NeutralMouth") return;
    if (mouth) throw Error("同一角色有多块独立嘴材质，请检查分面");
    const tex = mesh.material.map;
    if (!tex) throw Error("嘴部缺少图集");
    tex.updateMatrix();
    const uv = mesh.geometry.attributes.uv, idx = mesh.geometry.index;
    let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
    const v=tex.offset.clone();
    for(let j=0;j<(idx?.count ?? uv.count);j++){
      v.fromBufferAttribute(uv,idx?idx.getX(j):j).applyMatrix3(tex.matrix);
      minX=Math.min(minX,v.x);maxX=Math.max(maxX,v.x);minY=Math.min(minY,v.y);maxY=Math.max(maxY,v.y);
    }
    mouth={mesh,tex,offset:tex.offset.clone(),col:Math.floor((minX+maxX)*4),row:Math.floor((minY+maxY)*4),
      range:[minX,minY,maxX,maxY]};
  });
  if(!mouth) throw Error("角色缺少独立嘴部材质");
  return mouth;
}
