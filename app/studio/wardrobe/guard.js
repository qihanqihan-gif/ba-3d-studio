// Preserve head accessories with their pre-adjustment point positions in the head frame.
import {localNeck} from '/neck.js'
import * as T from 'three'
export function neckOnly(l){
 const h=l.appearance.observe58.head.rig
 if(l.ids[0]===l.ids[1]||l.ids[2]===l.ids[1])return null
 const n=localNeck(l)
 if(!n)return null
 const keep=h.top.children.filter(o=>!/_Face$/i.test(o.userData.part)).map(o=>({
  o,ids:[...new Set(o.geometry.index.array)],src:o.geometry.attributes.position.clone()
 }))
 // A seam must never be moved after validation. Refuse a non-face head-side boundary.
 for(const q of l.direct.modes)if(!q.skip&&q.head.rig.profile.points.some(p=>p.top.some(x=>!/_Face$/i.test(q.head.rig.top.children[x.slot].userData.part))))return null
 const inv=new T.Matrix4(),m=new T.Matrix4(),v=new T.Vector3()
 let active=false
 return {
  enter(){
   if(active)throw Error('重复应用颈部驱动')
   inv.copy(h.anchor).invert()
   if(!l.probe)for(const {o,src} of keep)src.copyArray(o.geometry.attributes.position.array)
   const step=n.enter()
   active=true
   if(l.probe)return step
   m.copy(h.anchor).multiply(inv)
   for(const {o,ids,src} of keep){
    const a=o.geometry.attributes.position
    for(const i of ids){
     v.fromBufferAttribute(src,i).applyMatrix4(m);a.setXYZ(i,v.x,v.y,v.z)
    }
    a.needsUpdate=true
    if(o.geometry.attributes.normal)o.geometry.computeVertexNormals()
   }
   return step
  },
  exit(){if(active){n.exit();active=false}}
 }
}
