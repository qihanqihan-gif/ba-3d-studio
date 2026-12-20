// Read the result of the existing native/borrowed face controller. Mesh
// weights select tiles, they are not a jaw bone or a speech generator.
export function mouthKey(mesh){
 const m=/^(?:viewer-mouth-|Mouth2?_)(\d+(?:_Flipped)?)(?:_\d+)?$/i.exec(mesh.name)
 return m?.[1]||null
}
export function plates(root){
 const result=[]
 function visit(o){
  if(o.userData?.sessionAppearance)return
  if(o.isMesh&&mouthKey(o)&&o.material?.map)result.push(o)
  for(const child of o.children)visit(child)
 }
 visit(root)
 return result
}
export function activePlate(list){
 let best=null,min=.99999
 for(const mesh of list){
  if(!mesh.visible||!mesh.material?.map)continue
  const weight=mesh.morphTargetInfluences?.[0]??0
  if(weight<min){min=weight;best=mesh}
 }
 return best?{key:mouthKey(best),map:best.material.map}:null
}

// Never dispose or mutate another actor's texture. Foreign maps are borrowed
// from the already resolved face, only for the duration of the appearance.
export function mouthDriver(mesh,choices){
 const fallback=mesh.material.map
 const original=choices.find(o=>o.material.map===fallback)
 const keys=new Map(choices.map(o=>[mouthKey(o),o.material.map]))
 const copies=new Map()
 function select(state){
  let map=fallback,key=mouthKey(original||mesh)
  if(state?.map&&state.key){
   key=state.key
   map=keys.get(key)
   if(!map){
    if(!copies.has(state.map)){
     const copy=state.map.clone()
     copy.needsUpdate=true
     copies.set(state.map,copy)
    }
    map=copies.get(state.map)
   }
  }
  mesh.material.map=map
  mesh.userData.mouthKey=key||'fixed'
 }
 return {
  select,
  reset(){
   select(null)
   for(const map of copies.values())map.dispose()
   copies.clear()
  }
 }
}
