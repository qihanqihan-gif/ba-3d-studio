// Per-instance visibility helpers for R12.  This deliberately handles only
// explicitly named accessory/vehicle nodes; it never hides an actor root.
// Inspect renderable parts only. A vehicle-named prefab can also own its driver.
const vehiclePart=/(?:^|[_. -])(?:armou?redcar|vehicle|bike|bicycle|motorcycle|wheelchair|scooter|装甲车|轮椅)(?=$|[_. -])/i;
const actorPart=/(?:body|skin|face|head|hair|weapon|halo|costume|cloth|wing|tail|driver|pilot|rider)/i;
const previousLayers=new WeakMap();
export function actorVehicleTargets(root) {
  const targets=[];
  root?.traverse?.(node=>{
    if(node.isMesh && node.name && vehiclePart.test(node.name) && !actorPart.test(node.name))targets.push(node);
  });
  return targets;
}

export function visibilityNames(nodes) { return nodes.map(node=>node.name).filter(Boolean); }

export function setTargetsVisible(nodes, visible) {
  // Keep animation-driven visibility intact, including parts hidden at the moment of restore.
  for(const node of nodes){
    if(!visible && !previousLayers.has(node)){
      previousLayers.set(node,node.layers.mask);
      node.layers.mask=0;
    }else if(visible && previousLayers.has(node)){
      node.layers.mask=previousLayers.get(node);
      previousLayers.delete(node);
    }
  }
}

export function restoreNamedTargets(root, names, visible) {
  const wanted=new Set(Array.isArray(names)?names:[]), targets=actorVehicleTargets(root);
  const selected=targets.filter(node=>wanted.has(node.name));
  setTargetsVisible(selected,visible);
  return selected;
}

export function visibilityExplanation(root) {
  const targets=actorVehicleTargets(root);
  return targets.length ? {supported:true,names:visibilityNames(targets)} :
    {supported:false,reason:'未识别到可安全拆分的载具节点；混合单网格或未登记名称不支持隐藏。'};
}
