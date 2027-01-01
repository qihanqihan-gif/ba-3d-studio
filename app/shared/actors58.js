import {join60,ready60} from './join60.js'
import {mountObjectPreview100} from './object100.js'
export const known=hash=>ready60(hash)
export const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('')
export async function loadBuilt(b){
 if(!known(b?.sha256))throw Error('未找到本机保存的组合')
 const r=await fetch('/assemblies60/'+b.sha256+'.glb')
 if(!r.ok)throw Error('无法读取组合文件，请检查个人目录')
 const bytes=await r.arrayBuffer()
 if(await digest(bytes)!==b.sha256)throw Error('文件已改变，保留原场景')
 return bytes
}
export function makeMenu(anchor,add){
 const box=document.createElement('section')
 box.id='cast58'
 box.innerHTML='<style>#cast58{min-width:0;color:#204940;font-size:13px}#cast58 select,#cast58 button{box-sizing:border-box;min-width:0;min-height:36px;max-width:100%;font-size:13px}#cast58 select{flex:1;padding:5px 4px;overflow:hidden;text-overflow:ellipsis;background:white;border:1px solid #c5dcd5;border-radius:7px}</style>'
 // Creation tools are siblings of the selected object's controls.
 const stage=document.getElementById('tools'),free=!!document.getElementById('objects')
 const slot=free?stage.querySelector('.object-bar'):document.querySelector('.room-selection .pick-head')
 const group=document.createElement('details')
 group.id='add63'
 group.innerHTML='<summary><strong>添加入场</strong><span>新增角色 · 不替换当前对象</span></summary><div class="new63"></div>'
 const actions=group.querySelector('.new63')
 const by=id=>document.getElementById(id)
 if(free){actions.append(stage.querySelector('.add-asset'))}
 else{
  actions.append(by('open-actors'),by('first-actor'),by('limit-shortcut'))
  slot.querySelector('label').textContent='当前对象'
 }
 group.append(box)
 slot.before(group)
 const select=by(free?'objects':'object-select')
 const label=free?by('currentObject'):slot.querySelector('label')
 if(label){label.removeAttribute('for');if(free)label.hidden=true}
 if(select)mountObjectPreview100({select,focus:()=>by(free?'focus':'camera-focus')?.click()})
 const style=document.createElement('style')
 style.textContent=`
 #add63{box-sizing:border-box;min-width:0;margin:0 0 6px;border:1px solid #c6ded9;background:#f6faf9;border-radius:10px;padding:0 10px;line-height:1.5}
 #add63>summary{display:flex;gap:6px;align-items:center;min-height:42px;cursor:pointer;list-style:none;font-size:14px;color:#065d53;flex-wrap:wrap}
 #add63>summary::before{content:'＋';font-size:18px;font-weight:600}
 #add63[open]>summary::before{content:'−'}
 #add63>summary span{color:#486c66;margin-left:auto;font-size:12px}
 #add63 .new63{display:flex;gap:5px;flex-wrap:wrap}
 #add63 .new63 .add-asset{width:100%}
 #add63 .new63 :is(button,.file){min-width:0;font-size:13px}
 #add63 #cast58{border:0;border-top:1px solid #d5e6e1;background:transparent;border-radius:0;padding:7px 0 1px;display:grid;gap:5px}
 #add63 #cast58 details>summary{padding:4px 0;cursor:pointer;color:#165954;font-size:14px;font-weight:650}
 #add63 #cast58 #shelf63{border:0;border-radius:0;border-bottom:1px solid #d5e6e1;padding:0 0 6px;margin:0;background:transparent}
 #cast58 #saved63{box-sizing:border-box;width:100%;height:36px;overflow:hidden;text-overflow:ellipsis}
 #cast58 .row63{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
 #cast58 .row63 button{width:auto;flex:1;padding:5px}
 #cast58 #keep63,#cast58 #take63{color:white;background:#076c60;border-color:#076c60}
 #cast58 [hidden]{display:none!important}
 #cast58 .sub63{display:block;font-size:12px;color:#3f615b;overflow-wrap:anywhere;margin:5px 0}
 @media(max-width:720px){#add63>summary,#add63 #cast58 button{min-height:40px}#add63{padding:0 8px}}
 `
 style.textContent+=`
 #create61{box-sizing:border-box;min-width:0;max-width:100%;border:1px solid #c6ded9;border-radius:10px;background:#f6faf9;margin:0 0 10px;padding:0 10px;color:#165954;grid-column:1/-1}
 #create61>summary{font-size:14px;font-weight:650;display:flex;align-items:center;gap:6px;min-height:42px;list-style:none;cursor:pointer}
 #create61>summary::before{content:"＋";font-size:18px}#create61[open]>summary::before{content:"−"}
 #create61>summary small{color:#486c66;margin-left:auto;font-size:12px;font-weight:400}
 #create61 [hidden],#create61 [data-assembled]{display:none!important}
 #create61 .pair60 .gallery-portrait{display:grid;place-items:center;overflow:hidden;flex:0 0 38px;width:38px;height:38px;aspect-ratio:1;border-radius:6px;background:#eef5f4}
 #create61 .gallery-portrait :is(img,span){grid-area:1/1}
 #create61 .gallery-portrait img{width:38px;height:38px;display:block;object-fit:contain;background:#eef5f4}
 #create61 .pair60 .name94{min-width:0;flex:1;white-space:normal;overflow-wrap:anywhere;color:#153f47;line-height:1.35;font-weight:600}
 #create61 .pair60 button{min-height:48px}
 #create61 .fit-panel:not([hidden]){border-top:1px solid #cee3de;padding:9px 0 3px}
 #create61 .fit-panel .fit-open{background:white;border-color:#bdd8d2;color:#145852;min-height:38px}
 #create61 .fit-panel .fit-scope{padding:0}
 #create61 #keep63{background:#006d62;color:white}
 #create61 .sub63{display:block;margin:6px 0 3px;font-size:12px;word-break:break-word}
 #create61 .fit-panel{margin:0 0 6px}
 #create61 .fit-open span{overflow-wrap:anywhere}
 @media(max-width:720px){#create61{padding:0 8px}#create61 button{min-height:40px}}
 `
 group.append(style)
 join60(box,add,digest)
 return box
}
