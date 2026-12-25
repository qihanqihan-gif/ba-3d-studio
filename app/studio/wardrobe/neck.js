
import * as T from 'three'
export function localNeck(l){
 const head=l.appearance.observe58.head,body=l.stock.observe58.body
 const get=x=>x.gltf.scene.getObjectByName('Bip001_Head')
 const a=get(head),b=get(body)
 if(!a||!b||a.parent.name!=='Bip001_Neck'||b.parent.name!=='Bip001_Neck'||l.ids[1]===l.ids[2])return null
 const qa=a.quaternion.clone(),qb=b.quaternion.clone(),prev=qa.clone(),rel=qa.clone(),inv=qb.clone().invert()
 // Transfer only the local head rotation relative to its neck. The public head pivot matrix
 // is still aligned to the driven body by the ordinary headMatrix in placeSeam.
 const save=()=>{head.rig.update('head',l.probe);l.direct.prepare()}
 return {
  enter(){
   prev.copy(a.quaternion);rel.copy(qa).multiply(inv).multiply(b.quaternion).normalize()
   a.quaternion.copy(rel);save()
   return prev.angleTo(rel)*180/Math.PI
  },
  exit(){
   a.quaternion.copy(prev);save()
  }
 }
}
