// Some field loops store sparse LINEAR keys. Use a playback copy with
// slope-limited periodic interpolation, never the keys of another clip.
// Keep timing, binding names and other channels. The GLB stays unchanged.
const previews = new WeakMap()
function curved(track,duration) {
 const {times,values,name}=track
 const rotation=name.endsWith('.quaternion')
 const d=rotation?4:3,n=times.length
 if(!/^Bip001(?:_(?:Pelvis|Spine\d*|Neck|Head|[LR]_(?:Thigh|Calf|Foot|Toe0|Clavicle|UpperArm|Forearm|Hand)))?\.(?:position|quaternion)$/i.test(name) ||
    track.getInterpolation?.()!==2301 || n<3 || n>256 || values.length!==n*d ||
    Math.abs(times[0])>1e-6 || Math.abs(times[n-1]-duration)>2e-5)return track
 const v=Float64Array.from(values)
 for(let i=0;i<n;i++){
  if(i && !(times[i]-times[i-1]>.00001))return track
  if(!rotation)continue
  let dot=0,norm=0
  for(let k=i*d;k<(i+1)*d;k++){
   norm+=v[k]*v[k]
   if(i)dot+=v[k]*v[k-d]
  }
  if(Math.abs(norm-1)>.002 || (i&&Math.abs(dot)<.85))return track
  if(dot<0)for(let k=i*d;k<(i+1)*d;k++)v[k]*=-1
 }
 // Quantised arm keys sometimes miss the loop seam by a fraction of
 // a degree. Reject open takes; let the circular filter join tiny errors.
 if(rotation){
  let gap=0
  for(let k=0;k<d;k++)gap+=(v[k]-v[(n-1)*d+k])**2
  if(!(gap<=.0087**2))return track // at most ~1 degree
 }else for(let k=0;k<d;k++)if(Math.abs(v[k]-v[(n-1)*d+k])>.0002)return track
 // Keep the original linear timing of a two-segment out-and-back.
 if(n===3)return track.clone()
 const tangents=new Float64Array(v.length)
 for(let i=0;i<n;i++){
  const l=i===0?n-2:i-1,r=i===n-1?0:i
  const a=times[l+1]-times[l],b=times[r+1]-times[r]
  for(let k=0;k<d;k++){
   const left=(v[(l+1)*d+k]-v[l*d+k])/a,right=(v[(r+1)*d+k]-v[r*d+k])/b
   // Zero at turning points and holds. Harmonic slopes avoid overshoot.
   if(left*right>0)tangents[i*d+k]=3*(a+b)/((2*b+a)/left+(2*a+b)/right)
  }
 }
 const t=[],out=[]
 for(let i=0;i<n-1;i++){
  const interval=times[i+1]-times[i],steps=Math.ceil(interval*120)
  for(let j=0;j<steps;j++){
   const u=j/steps,m=u*u*(3-2*u),a=interval*u*(1-u)*(1-u),b=interval*u*u*(u-1)
   t.push(times[i]+interval*u)
   let length=0
   for(let k=i*d;k<i*d+d;k++){
    const value=v[k]*(1-m)+v[k+d]*m+a*tangents[k]+b*tangents[k+d]
    if(!Number.isFinite(value))return track
    out.push(value);length+=value*value
   }
   if(rotation&&j){
    if(length<.8)return track
    for(let k=out.length-d;k<out.length;k++)out[k]/=Math.sqrt(length)
   }
  }
 }
 t.push(times[n-1]);out.push(...v.slice(-d))
 const result=track.clone()
 result.times=Float32Array.from(t);result.values=Float32Array.from(out)
 return result
}
// A slope-continuous curve still retains the small kinks recorded in the
// sparse take. Use a symmetric circular low-pass on a uniform time grid.
// Quaternion signs have already been unwrapped by curved(). No look-ahead
// state is carried between frames, so scrubbing and playing agree.
function soften(track,duration) {
 const d=track.getValueSize(), n=Math.round(duration*120), len=n*d
 const times=new Float32Array(n+1), sample=track.createInterpolant()
 let v=new Float32Array(len+d), next=new Float32Array(len+d)
 for(let i=0;i<n;i++){
  times[i]=duration*i/n
  v.set(sample.evaluate(times[i]),i*d)
 }
 for(let pass=0;pass<7;pass++){
  for(let k=0;k<len;k++){
   next[k]=(v[(k+len-2*d)%len]+4*v[(k+len-d)%len]+6*v[k]+4*v[(k+d)%len]+v[(k+2*d)%len])/16
  }
  const swap=v; v=next; next=swap
 }
 if(d===4)for(let k=0;k<len;k+=4){
  const norm=Math.hypot(v[k],v[k+1],v[k+2],v[k+3])
  if(!(norm>.95))return track
  for(let j=k;j<k+4;j++)v[j]/=norm
 }
 times[n]=duration;v.set(v.subarray(0,d),len)
 track.times=times;track.values=v
 return track
}
export function fieldPlayback(clip,meta) {
 if(!meta?.overlay51 || !/^Field_NPC_.+_Walk_Ing$/i.test(clip?.name) ||
    !(clip.duration>.25 && clip.duration<=8))return clip
 if(previews.has(clip))return previews.get(clip)
 const tracks=clip.tracks.map(track=>curved(track,clip.duration))
 // A uniformly baked take already has its own in-between samples.
 const changed=clip.tracks.filter((t,i)=>t!==tracks[i])
 if(!changed.some(t=>t.times.length>=4 && (t.times.length-1)/clip.duration<29.5))return clip
 tracks.forEach((track,i)=>{if(track!==clip.tracks[i])soften(track,clip.duration)})
 const copy=new clip.constructor(clip.name,clip.duration,tracks,clip.blendMode)
 previews.set(clip,copy)
 return copy
}
