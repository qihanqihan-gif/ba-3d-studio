// One manifest per scene document. The preview iframe verifies its own fresh copy.
let manifest
export function availableSamples(){
 return manifest ??= fetch('/expanded/api/fitting-samples',{cache:'no-store'}).then(res=>{
  if(!res.ok)throw Error('暂时无法读取试穿清单，请刷新素材库。')
  return res.json()
 }).catch(e=>{manifest=null;throw e})
}
