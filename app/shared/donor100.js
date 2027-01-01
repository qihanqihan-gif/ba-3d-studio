import {createGalleryPicker,describeForm,photoSlot94,name94} from '/gallery.js'

const keyOf=row=>String(row.id||'').replace(/^r11:/,'')

export function donorPicker100({select,trigger,root}){
 const picker=createGalleryPicker({id:'donor-picker100'})
 const style=document.createElement('style')
 style.textContent='#moves58 .donor100-row{display:grid;grid-template-columns:72px minmax(0,1fr);align-items:center;gap:7px;margin-top:6px}#moves58 #donor100-trigger{display:flex;align-items:center;justify-content:flex-start;gap:9px;text-align:left;min-height:48px;padding:5px 8px}#moves58 #donor100-trigger .gallery-portrait{width:36px;height:36px;flex:0 0 36px;border-radius:7px;overflow:hidden}#moves58 #donor100-trigger .gallery-portrait img{width:100%;height:100%;object-fit:cover}#moves58 #donor100-trigger .name94{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
 style.textContent+='#donor-picker100 .gallery-portrait:has(img) .gallery-initial{visibility:hidden}#donor-picker100 .gallery-portrait:has(img):has(.gallery-initial):after{content:"载入中";font-size:12px;color:#45645a}#donor-picker100 .gallery-portrait img{object-fit:contain}'
 root.append(style)
 function refresh(){
  const option=select.selectedOptions[0]
  const label=option?.value?name94(option.value,option.dataset.label||option.textContent):'选择动作来源'
  const actor=option?.value?picker.info(option):null
  photoSlot94(trigger,label,actor?{...actor,url:actor.url||option.dataset.icon}:null)
  trigger.disabled=select.disabled||!option?.value
  trigger.setAttribute('aria-label','动作来源 · '+label+'。打开动作来源图鉴')
 }
 function install(rows){
  const previous=select.value, options=[],seen=new Set()
  for(const row of rows){
   const key=keyOf(row)
   if(!key||seen.has(key))continue
   seen.add(key)
   const label=name94(key,row.name||row.label||row.sourceName||key)
   const option=new Option(label,key)
   describeForm(option,row)
   option.dataset.label=label
   if(row.icon)option.dataset.icon=row.icon
   if(row.primaryClass)option.dataset.actorClass=row.primaryClass
   if(row.aliases?.length)option.dataset.aliases=row.aliases.join(' ')
   option.title=row.sourceName||''
   options.push(option)
  }
  select.replaceChildren(...options)
  if(options.some(option=>option.value===previous))select.value=previous
  else select.value=options.find(option=>option.text==='夏')?.value||options[0]?.value||''
  refresh()
 }
 function open(){
  if(select.disabled||!select.options.length)return
  picker.open(select,{title:'选择动作来源',trigger})
 }
 trigger.type='button'
 trigger.addEventListener('click',open)
 select.addEventListener('change',refresh)
 window.addEventListener('ba-photos94',refresh)
 picker.ready.then(refresh)
 refresh()
 return {install,refresh,open}
}
