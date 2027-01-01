import {inventory91,gallery91,decision91} from '/shared/pair91.js'
import {sceneParts} from '/shared/scene-gallery.js'
const dynamic=new Map()
export const ready60=key=>dynamic.get(key)
export async function recover60(key){
 if(!/^[a-f0-9]{64}$/.test(key))return
 if(ready60(key))return ready60(key)
 const res=await fetch('/api/assembly60/'+key,{cache:'no-store'})
 if(!res.ok)return
 const {item}=await res.json()
 if(item?.sha256===key){dynamic.set(key,item);return item}
}
export function join60(box,add,digest){
 const pane=document.createElement('div')
 pane.id='join60'
 pane.innerHTML='<style>'+
 '#join60{font-size:13px;line-height:1.5;min-width:0;border-top:1px solid #cee3de;padding:9px 0 10px;margin:8px 0 2px;color:#234d47}'+
 '#join60 .pair60{display:grid;grid-template-columns:2.3em minmax(0,1fr);align-items:center;gap:6px;margin-bottom:6px}'+
 '#join60 .pair60 select{display:none}#join60 .pair60 button{display:flex;align-items:center;justify-content:space-between;text-align:left;gap:6px;padding-inline:9px}'+
 '#join60 .pair60 button:after{content:"图鉴 ›";white-space:nowrap;color:#067467;font-size:12px}'+
 '#join60 .pair60 :is(select,input),#join60 button{box-sizing:border-box;min-width:0;min-height:35px;width:100%;padding:5px 6px;margin:0;border:1px solid #bdd8d2;line-height:1.5;border-radius:7px;font-family:inherit;font-size:13px;background:white;color:#153f39;text-overflow:ellipsis}'+
 '#join60 .line60,#join60 .tools60{display:flex;align-items:center;gap:6px}#join60 .tools60{justify-content:space-between;margin:0 0 7px}'+
 '#join60 .scope60{margin:0 0 8px;padding:6px 8px;border-radius:6px;background:#f1f8f5;color:#35665d;font-size:12px}'+
 '#join60 .tools60 button{padding:2px 6px;width:auto;min-height:27px;font-size:12px;border:0;background:transparent;color:#006b60}'+
 '#join60 #build60{background:#006e63;border-color:#006e63;color:white;font-weight:bold;flex:1.5}#join60 #cancel60,#join60 #base60{flex:1}'+
 '#join60 [hidden]{display:none!important}#join60 :disabled{opacity:.55;cursor:default}#join60 .text60{margin:6px 0;overflow-wrap:anywhere;font-size:12px;color:#35665d}'+
 '#join60 .text60[data-tone=error]{color:#963d19}#join60 .text60[data-tone=ok]{color:#006655}#join60 .stage60{font-weight:bold}'+
 '</style><div class="tools60"><span class="stage60">新增组合</span><button type="button" id="swap60">⇅ 对调头身</button></div>'+
 '<p class="scope60">保留场上角色。新人物入场后，可另存到「我的人物」。</p>'+
 '<div class="pair60"><label for="pick-head67">头部</label><button type="button" id="pick-head67" aria-haspopup="dialog" disabled>选择头部</button><select id="head60" hidden></select></div>'+
 '<div class="pair60"><label for="pick-body67">身体</label><button type="button" id="pick-body67" aria-haspopup="dialog" disabled>选择身体</button><select id="body60" hidden></select></div>'+
 '<div id="info60" role="status" class="text60">读取本机造型…</div>'+
 '<div class="line60"><button type="button" id="build60" disabled>组装并新增入场</button><button type="button" id="cancel60" hidden>取消</button><button type="button" id="base60" hidden>下载底模</button></div>'
 const fold=document.createElement('details')
 fold.id='create61'
 fold.innerHTML='<summary id="createLabel61">换头换身<small>新增组合 · 本场试穿</small></summary>'
 const dock=document.createElement('div')
 dock.id='wear103'
 fold.append(pane,dock)
 const addBox=box.closest('#add63')
 addBox.after(fold)
 fold.addEventListener('toggle',()=>{if(fold.open)addBox.open=false})
 addBox.addEventListener('toggle',()=>{if(addBox.open)fold.open=false})
 window.dispatchEvent(new Event('wear-ready103'))
 const shelf=document.createElement('details')
 shelf.id='shelf63'
 shelf.innerHTML='<summary>我的人物</summary><select aria-label="已保存的组装人物" id="saved63"></select><div class="row63"><button type="button" id="take63" disabled>＋ 入场</button><button type="button" id="sync63">刷新</button></div><span class="sub63" id="result63" role="status"></span>'
 box.prepend(shelf)
 const saved=shelf.querySelector('#saved63'),take=shelf.querySelector('#take63'),sync=shelf.querySelector('#sync63'),result=shelf.querySelector('#result63')
 const call=async key=>{
  const headers={'X-Asset-Request':'1'}
  const r=await fetch('/api/my-actors',key?{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({sha256:key})}:{cache:'no-store',headers})
  const data=await r.json()
  if(!r.ok)throw Error(data.error||'暂时无法读取我的人物')
  return data
 }
 let ver=0,lastKey=''
 const picture94=new Image()
 picture94.id='photo-saved94';picture94.alt='';picture94.hidden=true
 picture94.style.cssText='width:48px;height:48px;background:#f1f6f4;border-radius:8px;object-fit:contain;flex-shrink:0'
 const strip94=document.createElement('div')
 strip94.style.cssText='display:flex;align-items:center;gap:8px;min-width:0'
 saved.style.minWidth='0';saved.before(strip94);strip94.append(picture94,saved)
 function showPhoto94(){
   picture94.hidden=true
   picture94.removeAttribute('src')
   const key=saved.value
   if(!/^[a-f0-9]{64}$/.test(key))return
   try{
     const data=localStorage.getItem('ba094:photo:'+key)
     if(data?.startsWith('data:image/webp;base64,UklGR')&&data.length<=28000){
       picture94.onerror=()=>{picture94.hidden=true}
       picture94.src=data;picture94.hidden=false
     }
   }catch{}
 }
 saved.addEventListener('change',showPhoto94)
 window.addEventListener('storage',event=>{if(event.key==='ba094:photo:'+saved.value)showPhoto94()})
 async function update(){
  const version=++ver,prev=lastKey||saved.value
  saved.disabled=take.disabled=sync.disabled=true
  result.textContent='正在读取我的人物…'
  try{
   const {items,unavailable}=await call()
   if(version!==ver)return
   saved.replaceChildren(...items.map(i=>new Option(i.name,i.sha256)))
   if(!items.length)saved.add(new Option('还没有保存的人物',''))
   if(items.some(i=>i.sha256===prev))saved.value=prev
   lastKey=''
   showPhoto94()
   saved.disabled=take.disabled=!items.length
   result.textContent=(items.length?'在两个场景中通用。入场会保留已有角色。':'展开「换头换身」组装新人物，满意后再保存。')+(unavailable?' 有文件不完整，请检查个人目录。':'')
  }catch(e){if(version===ver)result.textContent=e.message}
  finally{if(version===ver)sync.disabled=false}
 }
 sync.onclick=update
 window.addEventListener('message',event=>{
  if(event.source!==parent||event.origin!==location.origin||event.data?.type!=='ba-shelf65-changed'||
     !/^[a-f0-9]{64}$/.test(event.data.sha256))return
  lastKey=event.data.sha256
  if(shelf.open&&!sync.disabled)void update()
 })
 shelf.ontoggle=()=>{if(shelf.open&&!sync.disabled)update()}
 take.onclick=async()=>{
  const key=saved.value
  if(!key||take.disabled)return
  saved.disabled=take.disabled=sync.disabled=true;result.textContent='正在核对人物…'
  try{
   const r=await fetch('/api/assembly60/'+key,{cache:'no-store'})
   const item=r.ok&&(await r.json()).item
   if(!item?.savedAt||item.sha256!==key)throw Error('个人底模缺失或已改变，未入场。')
   const res=await fetch('/assemblies60/'+key+'.glb',{cache:'no-store'})
   if(!res.ok)throw Error('无法读取个人底模。')
   const buf=await res.arrayBuffer()
   if(buf.byteLength!==item.bytes||await digest(buf)!==key)throw Error('文件校验失败，已停止。')
   dynamic.set(key,item)
   await add(item,buf)
   result.textContent=item.name+' 已入场。'
   box.closest('#add63').open=false
  }catch(e){result.textContent=e.message}
  finally{saved.disabled=take.disabled=sync.disabled=false}
 }
 const $=id=>pane.querySelector('#'+id+'60')
 const head=$('head'),body=$('body'),go=$('build'),swap=$('swap'),cancel=$('cancel'),down=$('base'),info=$('info')
 const inputs=[head,body,swap]
 const buttons={head:pane.querySelector('#pick-head67'),body:pane.querySelector('#pick-body67')}
 let picker
 const keep=document.createElement('button'),extra=document.createElement('div'),help=document.createElement('span')
 extra.className='row63';extra.hidden=true
 keep.type='button';keep.id='keep63';keep.textContent='保存到我的人物'
 help.className='sub63';help.textContent='仅保存组装底模和自带动作。摆位与借用动作请另存场景。'
 extra.append(keep,down,help);pane.append(extra)
 keep.onclick=async()=>{
  if(!ready||keep.disabled)return
  const key=ready.item.sha256
  keep.disabled=true;msg('正在保存底模…')
  try{
   const {item,existing}=await call(key)
   if(item?.sha256!==key)throw Error('保存结果不一致，请检查。')
   lastKey=key
   if(shelf.open&&!sync.disabled)update()
   if(key===ready?.item.sha256){keep.textContent='已保存';msg((existing?'已在我的人物中 · ':'已保存到我的人物 · ')+item.name,'ok')}
  }catch(e){if(key===ready?.item.sha256){keep.disabled=false;msg(e.message,'error')}}
 }
 const match=document.createElement('button')
 match.type='button';match.id='match60';match.textContent='找双向搭配'
 match.style.cssText='padding:3px 5px;min-height:28px;font-size:12px;margin:0 0 6px'
 match.hidden=true;info.after(match)
 inputs.push(match)
 match.onclick=()=>{
  const h=byId.get(head.value)
  if(!h)return
  const partner=all.find(x=>decision91(h,x).mutual)
  if(!partner)return
  fill(body,partner.id);explain()
 }
 let all=[],byId=new Map(),pending,ready,seq=0
 const msg=(s,tone='')=>{info.textContent=s;info.dataset.tone=tone}
 function busy(on){
  inputs.forEach(i=>i.disabled=on)
  picker?.refresh()
  go.disabled=on||!head.value||!body.value
  cancel.hidden=!on;go.textContent=on?'正在组装…':'组装并新增入场'
 }
 function fill(s,preferred){
  const ls=all.slice()
  const score=x=>s===head?0:({'3':0,'2':1,'1':2,'4':3,'0':4}[byId.get(head.value)?.marks[x.i]]??5)
  const pos=ls.find(x=>x.id===preferred)
  ls.sort((a,b)=>score(a)-score(b)||a.label.localeCompare(b.label,'zh-CN'))
  s.replaceChildren()
  let group,rank
  for(const x of ls){
   if(s===body&&rank!==score(x)){
    rank=score(x);group=document.createElement('optgroup')
    group.label=['本轮已生成','旧版曾生成','领口初筛通过 · 待试','曾未通过检查','领口距离超限','全部身体'][rank];s.append(group)
   }
   ;(group||s).append(new Option(x.label,x.id))
  }
  if(!ls.length)s.add(new Option('未找到',''))
  else s.value=(pos||ls[0]).id
 }
 function explain(){
  ready=null;extra.hidden=down.hidden=match.hidden=true;busy(false)
  const h=byId.get(head.value),b=byId.get(body.value)
  if(!h||!b){msg('没有匹配的造型，清空搜索后重选。');return}
  const d=decision91(h,b)
  match.hidden=d.mutual||!all.some(x=>decision91(h,x).mutual)
  msg([d.note,d.reason].join(' · '),d.green?'ok':d.state==='failed'?'error':'')
  go.disabled=!d.can
  if(d.state==='failed')go.textContent='复核并尝试入场'
 }
 const changeHead=()=>{fill(body,body.value);explain()}
 head.onchange=changeHead;body.onchange=explain
 swap.onclick=()=>{
  const h=head.value,b=body.value
  fill(head,b);fill(body,h);explain()
 }
 cancel.onclick=()=>{if(!pending)return;seq++;pending.abort();pending=null;busy(false);msg('已取消入场。生成的文件可能留在本机缓存。')}
 down.onclick=()=>{
  if(!ready)return
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([ready.buffer],{type:'model/gltf-binary'}))
  a.download=ready.item.name.replace(/[\\/:*?"<>|]/g,'-')+'.glb'
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),6000)
 }
 go.onclick=async()=>{
  if(go.disabled||pending)return
  const h=head.value,b=body.value,n=++seq,ctl=new AbortController()
  pending=ctl;ready=null;extra.hidden=down.hidden=match.hidden=true;busy(true)
  msg('正在检查骨架和衣片，场上演员保持原样…')
  try{
   const r=await fetch('/api/assembly60',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({head:h,body:b}),signal:ctl.signal})
   const item=await r.json()
   if(n!==seq)return
   if(!r.ok||item.error)throw Error(item.error||'组装失败，请稍后再试。')
   if(h!==item.head||b!==item.body||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('组合身份不符，已停止。')
   msg('组装完成，正在核对文件…')
   const model=await fetch('/assemblies60/'+item.sha256+'.glb',{signal:ctl.signal})
   if(!model.ok)throw Error('未读到组合文件，请重新组装。')
   const buffer=await model.arrayBuffer()
   if(buffer.byteLength!==item.bytes||await digest(buffer)!==item.sha256)throw Error('组合文件校验失败。')
   if(n!==seq)return
   dynamic.set(item.sha256,item)
   ready={buffer:buffer.slice(0),item}
   cancel.hidden=true;msg('正在添加 '+item.name+'…')
   await add(item,buffer)
   extra.hidden=down.hidden=keep.disabled=false
   keep.textContent='保存到我的人物'
   const note=[item.name+' 已入场',item.coatFaces?'带完整外衣':'',...item.notes].filter(Boolean).join(' · ')
   msg(note,'ok')
  }catch(e){
   if(n===seq){
    msg(e.message,'error')
    match.hidden=!all.some(x=>x.id!==h&&x.id!==b&&byId.get(h).marks[x.i]==='3')
   }
  }
  finally{if(n===seq){pending=null;busy(false);pane.dispatchEvent(new Event('catalog-update91'))}}
 }
 inputs.forEach(i=>i.disabled=true)
 inventory91().then(rows=>{
  all=rows.map((x,i)=>({...x,i}));byId=new Map(all.map(x=>[x.id,x]))
  const h74=all.find(x=>x.label==='日鞠'),b74=all.find(x=>x.label==='静子（泳装）')
  const demo=h74&&b74&&h74.marks[b74.i]==='3'&&b74.marks[h74.i]==='3'
  fill(head,demo?h74.id:all.find(x=>x.label==='夏')?.id)
  fill(body,demo?b74.id:all.find(x=>x.label==='花子（泳装）')?.id)
  picker=sceneParts({id:'join-picker67',head,body,buttons,describe:(part,label)=>gallery91(part,label,byId,head,body)})
  let seq91=0
  const update91=async()=>{
   const id=++seq91
   try{
    const rows=await inventory91()
    if(id!==seq91||pending||rows.length!==all.length||rows.some((x,i)=>all[i].id!==x.id))return
    all=rows;byId=new Map(rows.map(x=>[x.id,x]))
    if(!ready)explain()
   }catch{}
  }
  fold.addEventListener('toggle',()=>{if(fold.open)void update91()})
  window.addEventListener('message',e=>{
    if(e.source===parent&&e.origin===location.origin&&(e.data?.type==='ba-shelf65-changed'||e.data?.type==='ba-hub-visibility'&&e.data.visible))void update91()
  })
  pane.addEventListener('catalog-update91',update91)
  fetch('/api/r12-actors',{cache:'no-store'}).then(r=>r.json()).then(data=>{
   if(Array.isArray(data.actors))picker.install(data.actors)
  }).catch(()=>{}) // Exact assembly options remain available without supplementary thumbnails.
  explain()
 }).catch(e=>msg(e.message||'造型目录未就绪，请刷新角色库。','error'))
}
