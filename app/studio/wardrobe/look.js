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
// A playable clip may be unrelated to the five wardrobe takes. A label alone
// is never a binding; keep the original donor, resource type and native index.
export function nativeTake(clips,c){
 return !!(c&&c.ready&&c.kind==='embedded'&&!c.fieldExtra&&!c.playbackUrl&&
   Number.isInteger(c.index)&&Object.hasOwn(clips,c.name))
}
export function motionCapability(catalog,clips,s,clip,donor){
 const no=(reason,message)=>({eligible:false,reason,message})
 if(!clip)return no('empty','还没有动作。请先选择动作。')
 if(!s||!donor||s.donor?.id!==donor.id||s.clip!==clip.name)return no('sync','正在确认当前动作，请稍候。')
 if(!catalog.has(donor.id))return no('donor','当前动作来源暂不支持换身，请更换动作来源。')
 if(clip.fieldExtra)return no('field','当前是关卡动作，暂不支持换身。')
 if(!nativeTake(clips,clip))return no('clip','当前动作可以播放，暂不支持换身。')
 if(clip.index!==s.info?.index)return no('index','当前片段与模型版本不匹配，请重新选动作。')
 if(s.experimental||s.rootPosition==='source')return no('mode','当前借演模式暂不支持换身。')
 if(donor.clips&&donor.clips.filter(q=>nativeTake(clips,q)&&q.name===clip.name).length!==1)
   return no('ambiguous','当前片段无法唯一识别，请换一段动作。')
 return {eligible:true,reason:'ready',message:''}
}
export function eligibleMotion(catalog,clips,session,clip,donor=session?.donor){
 const result=motionCapability(catalog,clips,session,clip,donor)
 if(!result.eligible)throw Error(result.message)
 return {id:session.donor.id,name:session.clip}
}
// A foreign head can carry an accessory that the actor never had. Only
// reproduce an unambiguous, constant "hidden" scale from its own take.
export function hiddenMaskScale(animations,name,node,rest){
 if(!/(?:^|[_. -])mask(?=$|[_. 0-9-])/i.test(node))return null
 const clips=animations.filter(a=>a.name===name)
 if(clips.length!==1)return null
 const tracks=clips[0].tracks.filter(t=>t.name===node+'.scale')
 if(tracks.length!==1)return null
 const {values:v,times}=tracks[0]
 if(!times.length||v.length!==3*times.length||rest.length!==3)return null
 if(!rest.every(x=>Number.isFinite(x)&&x>0&&v[0]>0&&v[0]<=x*.00101))return null
 return v.every(x=>x===v[0])?v[0]:null
}
