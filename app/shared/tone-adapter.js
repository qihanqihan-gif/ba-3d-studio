// Shared-scene adapter for the experimental skin tone module.
// It feeds the same four take handles used by the studio into makeTone/makeToneV2.
export async function createTone({bodyGroup,headGroup,bodyFaceRoot,headFaceRoot}){
 const [{makeTone},{makeToneV2}]=await Promise.all([import('/tone65.js'),import('/tone65_v2.js')])
 const take={l:{rig:{top:bodyFaceRoot},appearance:{observe58:{head:{rig:{top:headFaceRoot}}}}},group:{children:[bodyGroup,headGroup]}}
 const makers={v1:makeTone,v2:makeToneV2}
 let rule='v1',handle=null,mode='off',dead=false
 function ensure(next){
  if(dead)return null
  const name=makers[next]?next:'v1'
  if(handle&&rule===name)return handle
  if(handle){handle.dispose();handle=null;mode='off'}
  rule=name;handle=makers[name](take)
  return handle
 }
 function set(nextMode='off',nextRule=rule){
  const h=ensure(nextRule)
  if(!h)return {ok:false,mode:nextMode,message:'肤色模块已释放',changedMeshes:0,changedComponents:0}
  const result=h.apply(nextMode)
  mode=result?.ok?(result.mode||nextMode):(h.mode||'off')
  return result
 }
 function compare(value){handle?.compare?.(value)}
 function dispose(){if(dead)return;dead=true;handle?.dispose();handle=null;mode='off'}
 return {set,compare,dispose,get mode(){return mode},get rule(){return rule}}
}
