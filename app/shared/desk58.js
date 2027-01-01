import {makeMenu,loadBuilt,known} from './actors58.js'
import {recover60} from './join60.js'
import {sources58,clips58,generate58,rebuild58} from './borrow58.js'
import {donorPicker100} from './donor100.js'
const el=id=>document.getElementById(id)
function mount(row,take){
 const n=row.gltf.animations.length
 if(row.take58)row.mixer.uncacheClip(row.take58.clip)
 row.take58=take;row.clips[n]=take.clip
}
const eligible=r=>r?.assetRef?.kind==='local'&&r.gltf.parser.json.skins?.length===1&&!!r.gltf.parser.json.asset?.extras?.assembly46
export function desk58(ctx){
 const {current,assets,commit,add}=ctx
 const card=makeMenu(el('fittingStage'),add)
 const panel=document.createElement('section')
 el('fittingStage').before(panel);panel.id='moves58';panel.hidden=true
 panel.innerHTML='<style>#moves58{border:1px solid #c6ded9;background:white;border-radius:12px;margin:8px 0;padding:12px;min-width:0;color:#1c4944;font-size:13px}#moves58 .who58{display:block;font-weight:700;overflow-wrap:anywhere;margin-bottom:8px}#moves58 .scan58{display:grid;grid-template-columns:minmax(0,1fr);align-items:center;gap:5px;margin-top:6px}#moves58 input,#moves58 select,#moves58 button{box-sizing:border-box;margin:0;width:100%;min-width:0;font:inherit;min-height:35px;padding:6px;border-radius:7px;background:#fff;border:1px solid #b9d3ce;color:#114741}#moves58 select{text-overflow:ellipsis;overflow:hidden}#moves58 .btns58{display:flex;margin-top:9px;gap:5px}#moves58 #run58{background:#006e63;border-color:#006e63;color:white;font-weight:bold}#moves58 button:disabled{opacity:.55}#moves58 #stop58{background:#fff6ef;color:#933a10}#moves58 #progress58{display:block;line-height:1.55;margin:7px 1px 0;color:#496860;overflow-wrap:anywhere}#moves58 #progress58[data-err=yes]{color:#9a3c16}#moves58 details{margin-top:6px;font:inherit;color:#53726a;padding:0;border:none}#moves58 details p{margin:.4em 0}#moves58 [hidden]{display:none!important}</style><b class="who58" id="who58"></b><div class="donor100-row"><select id="source58" aria-label="动作来源" hidden></select><button type="button" id="donor100-trigger"></button></div><div class="scan58"><input aria-label="搜索动作" id="find58" type="search" placeholder="搜动作，如「走路」「攻击」"><select id="clip58" aria-label="借用片段"></select></div><div class="btns58"><button type="button" id="run58" disabled>借用动作</button><button type="button" id="stop58" hidden>取消</button><button type="button" id="save58">下载 GLB</button></div><span id="progress58" role="status"></span><details><summary>借演和下载说明</summary><p>按模型原有动作列表选择。切换时保留摆位，可能有轻微穿插。下载包含原片段与当前借演的身体动作，不带供体道具、特效或声音。切回自带动作可下载原文件。存档会记录借演来源，重开需对应素材。</p></details>'
 const who=el('who58'),from=el('source58'),find=el('find58'),clip=el('clip58'),run=el('run58'),stop=el('stop58'),save=el('save58'),msg=el('progress58')
 const sourceRow=from.parentElement,sourceLabel=document.createElement('b'),sourceTrigger=el('donor100-trigger')
 sourceLabel.textContent='动作来源';sourceRow.prepend(sourceLabel)
 const donor=donorPicker100({select:from,trigger:sourceTrigger,root:panel})
 const retry=document.createElement('button');retry.type='button';retry.id='retry58';retry.hidden=true;retry.textContent='重新读取此来源的动作';panel.insertBefore(retry,el('progress58').nextSibling)
 let catalog=[],menu=[],pending=null,loading=null,owner=null,didStart=false,seq=0,committing=false
 function info(t,err=false){msg.textContent=t;msg.dataset.err=err?'yes':'no'}
 function pausedMessage(){
  if(!ctx.pausedTimeline?.())return
  const btn=document.createElement('button')
  btn.type='button';btn.id='resume60';btn.textContent='时间轴已暂停 · 播放全场'
  btn.onclick=()=>{ctx.resumeTimeline();btn.remove()}
  msg.append(btn)
 }
 const clean=t=>String(t).toLowerCase().replace(/\s+/g,'')
 const source=()=>catalog.find(d=>d.key===from.value)
 const selected=()=>menu.find(c=>String(c.index)===clip.value)
 function refresh(){
  const r=current()
  const en=eligible(r)
  const changed=owner!==r
  panel.hidden=!en
  if(owner!==r){
   owner=r;pending?.abort();pending=null;loading?.abort();loading=null;seq++;menu=[];clip.replaceChildren();retry.hidden=true;info('')
  }
  if(en){
   who.textContent='借用动作 · '+el('objects').selectedOptions[0]?.textContent
   save.textContent=r.take58&&r.clip===r.gltf.animations.length?'下载带动作 GLB':'下载原 GLB'
   if(!didStart){didStart=true;init()}
   else if(changed&&catalog.length){find.value='';load()}
  }
  run.hidden=!!pending;stop.hidden=!pending;save.disabled=!!pending
  run.disabled=!en||!!pending||!selected()||!source()
  from.disabled=!!pending;donor.refresh()
  find.disabled=clip.disabled=!!pending||!!loading||!menu.length
 }
 function choices(){
  const key=clean(find.value),old=clip.value
  const items=menu.filter(c=>clean(c.title+' '+c.name+' '+(c.labelZh||'')).includes(key))
  clip.replaceChildren(...items.map(c=>{const o=new Option(c.title+' · '+c.duration.toFixed(1)+' 秒',String(c.index));o.dataset.original=c.name;return o}))
  if(items.some(c=>String(c.index)===old))clip.value=old
  if(!items.length)clip.add(new Option(menu.length?'没找到动作':loading&&source()?'正在读取「'+source().title+'」的动作…':source()?'没有可播的动作':'请选择动作来源',''))
  refresh()
 }
 async function load(){
  const n=++seq,d=source(),r=owner
  loading?.abort();loading=new AbortController();menu=[];choices()
  retry.hidden=true
  if(!d){loading=null;info('没有匹配的动作来源，请换个名字');return}
  info('正在读取「'+d.title+'」的动作…')
  try{
   const next=await clips58(d,loading.signal)
   if(n!==seq||owner!==r||current()!==r||source()?.key!==d.key)return
   loading=null;menu=next;choices();info(menu.length?'只更换当前演员的动作，保留摆位。':'「'+d.title+'」没有可播的动作',!menu.length)
   retry.hidden=!!menu.length
  }catch(e){if(n===seq&&owner===r&&current()===r){clip.replaceChildren(new Option('读取失败，请重试',''));info('读取「'+d.title+'」失败，当前播放未改变。'+e.message,true);retry.hidden=false}}
  finally{if(n===seq)loading=null}
 }
 async function init(){
  clip.replaceChildren(new Option('正在读取动作来源…',''))
  try{catalog=await sources58();donor.install(catalog);if(eligible(current()))load()}catch(e){didStart=false;retry.hidden=false;clip.replaceChildren(new Option('目录读取失败',''));info(e.message,true)}
 }
 from.onchange=()=>{find.value='';load()}
 find.oninput=choices
 stop.onclick=()=>{pending?.abort();pending=null;info('已取消，保留原动作和摆位。');refresh()}
 retry.onclick=()=>{if(!pending){if(catalog.length)load();else{didStart=true;init()}}}
 run.onclick=async()=>{
  const r=current(),d=source(),c=selected()
  if(!eligible(r)||pending||!c||!d)return
  const ctl=new AbortController(),prev=r.clip
  pending=ctl;info('正在准备「'+c.title+'」…');refresh()
  try{
   const take=await generate58(r,assets.get(r.assetRef.sha256)?.buffer,d,c,ctl.signal,t=>{if(pending===ctl)info(t)})
   if(pending!==ctl||current()!==r)return
   if(r.clip!==prev){info('当前动作已切换，未覆盖新选择。');return}
   committing=true
   try{mount(r,take);commit(r,r.gltf.animations.length)}finally{committing=false}
   info('已借用 '+take.label+'。'+(take.moved?'':'这段只读到定格姿势。')+'道具与特效可能不随动作带入。')
   pausedMessage()
  }catch(e){if(pending===ctl)info('已保留原播放。'+e.message,true)}
  finally{if(pending===ctl){pending=null;refresh()}}
 }
 save.onclick=()=>{
  const r=current()
  if(!eligible(r))return
  const take=r.clip===r.gltf.animations.length?r.take58:null
  const a=document.createElement('a')
  a.download=(r.name.replace(/\.glb$/i,'')+(take?' · '+take.label:'')).replace(/[\\/:*?"<>|]/g,'-')+'.glb'
  const data=take?.out||assets.get(r.assetRef.sha256)?.buffer
  if(!data){info('需要重新关联原始 GLB',true);return}
  a.href=URL.createObjectURL(new Blob([data],{type:'model/gltf-binary'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
 }
 return {refresh,
  manual(r){
   if(owner!==r||committing)return
   if(pending){
    pending.abort();pending=null;info('已切换动作，停止上一次借演准备。')
   }else info('')
  },
  async restore(r,buf,item){
   if(!item.borrow58)return
   if(!eligible(r)||item.clip!==r.gltf.animations.length)throw Error('组合人物和借演记录不符')
   mount(r,await rebuild58(r,buf,item.borrow58))
  },
  async relink(ref){
   if(assets.has(ref.sha256))return
   const b=known(ref.sha256)||await recover60(ref.sha256)
   if(!b)return
   const buffer=await loadBuilt(b)
   if(buffer.byteLength!==ref.size)throw Error('底模长度与存档不一致，保留原场景')
   assets.set(b.sha256,{buffer,ref,name:b.name})
  }}
}
