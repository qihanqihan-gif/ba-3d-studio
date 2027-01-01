// One catalog, separate permissions for a temporary look and a new actor.
// An option's value is always the exact costume ID, never its display name.
import {createGalleryPicker,describeForm,photoSlot94,name94} from '/gallery.js'

export function sceneParts({id,head,body,buttons,actors,describe}) {
 const picker=createGalleryPicker({id,inputId:id+'-query',gridId:id+'-cards'})
 const inventory=document.createElement('select'), index=new Map()
 const targets={head,body}, labels={head:'头部',body:'身体'}
 let nextInitialFits=false
 function install(rows){
  index.clear()
  for(const row of rows){
   const key=String(row.id).replace(/^r11:/,'')
   if(!key||index.has(key))continue
   const label=name94(key,row.name||row.label||key)
   const opt=new Option(label,key)
   describeForm(opt,row)
   opt.dataset.label=label
   if(row.icon)opt.dataset.icon=row.icon
   if(row.primaryClass)opt.dataset.actorClass=row.primaryClass
   if(row.aliases?.length)opt.dataset.aliases=row.aliases.join(' ')
   opt.title=row.sourceName||''
   index.set(key,opt)
  }
  // Missing metadata must never invent an ID or hide a valid selectable costume.
  for(const select of Object.values(targets))for(const opt of select.options){
   if(opt.value&&!index.has(opt.value))index.set(opt.value,new Option(opt.text,opt.value))
  }
  inventory.replaceChildren(...index.values())
  refresh()
 }
 function refresh(){
  for(const part of Object.keys(targets)){
   const select=targets[part],button=buttons[part],key=select.value
   const label=select.selectedOptions[0]?.text||'选择造型'
   photoSlot94(button,name94(key,label),index.has(key)?picker.info(index.get(key)):null)
   button.setAttribute('aria-label','选择'+labels[part]+'，当前'+label)
   button.disabled=select.disabled||!key
  }
 }
 for(const [part,select] of Object.entries(targets)){
  const trigger=buttons[part]
  trigger.onclick=()=>{
   if(trigger.disabled||!select.value||select.disabled)return
   picker.open(select,{trigger,context:()=>{
    const view=describe(part,labels[part])
    const initialFits=nextInitialFits||Boolean(view.initialFits)
    nextInitialFits=false
    const allowed=new Set(Array.from(select.options).filter(o=>!o.disabled).map(o=>o.value))
    const peerPart=part==='head'?'body':'head'
    const peerId=targets[peerPart].value
    return {...view,initialFits,inventory,purpose:part,entry:view.assemblyFilter?'assembly':'preview',peerId,describe:o=>allowed.has(o.value)
     ?view.rule(o.value):{allowed:false,match:false,tone:'off',note:view.reason}}
   },onChoose:value=>{
    if(select.disabled||value===select.value)return
    select.value=value
    select.dispatchEvent(new Event('change',{bubbles:true}))
   }})
  }
 }
 install(actors||[])
 picker.ready.then(refresh)
 function open(part,{mutual=false}={}){
  const button=buttons[part],select=targets[part]
  if(!button||button.disabled||select.disabled)return
  nextInitialFits=mutual
  button.click()
  nextInitialFits=false
 }
 return {install,refresh,open}
}
