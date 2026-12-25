// A look is a value. It never owns viewers, materials, motion plans or actor instances.
const roles=['actor','head','body']
export function captureLook(catalog,ids,tone){
 if(!Array.isArray(ids)||ids.length<3||!['head','body','off'].includes(tone))throw Error('当前造型不完整')
 const result={version:1,tone}
 roles.forEach((role,i)=>{
  const row=catalog.get(ids[i])
  if(!row||row.donorOnly||!row.sha256)throw Error('该造型只能提供动作或不在试穿库')
  result[role]=Object.freeze({id:ids[i],sha256:row.sha256})
 })
 return Object.freeze(result)
}
export function restoreLook(catalog,look){
 if(look?.version!==1||!['head','body','off'].includes(look.tone))throw Error('请重新记住这套造型')
 const recipe={}
 for(const k of roles){
  const ref=look[k],row=catalog.get(ref?.id)
  if(!row||row.donorOnly||!ref.sha256||row.sha256!==ref.sha256)throw Error('造型已变化，请重新试穿')
  recipe[k]=ref.id
 }
 return recipe
}
export function eligibleMotion(catalog,clips,session,clip){
 if(!session||!catalog.has(session.donor?.id)||!Object.hasOwn(clips,session.clip)||
    clip?.name!==session.clip||clip?.kind!=='embedded'||clip.fieldExtra||clip.playbackUrl||
    clip.index!==session.info?.index||session.experimental||session.rootPosition==='source')
   throw Error('请先选择待机、走路、互动、编队待机或提起')
 return {id:session.donor.id,name:session.clip}
}
