// An entry supplies its live inventory and per-appearance decisions. Never build
// a GLB here. Choosing a slot edits the draft. Preview and assembly run later.
const values = menu => new Map(Array.from(menu.options, option => [option.value,option]));
const selectedName = menu => menu.selectedOptions[0]?.text || '';
const deny = note => ({allowed:false,note,tone:'off',match:false});
const allow = (note='',tone='',match=true) => ({allowed:true,note,tone,match});

export function studioContext({purpose,target,donor,head,body,wardrobe}){
  const part = purpose==='head'||purpose==='body';
  const outfit = part || purpose==='whole';
  const handles = {head,body,whole:target,donor};
  const field = handles[purpose];
  const opposite = purpose==='head'?body:head;
  const slots = part ? values(field) : null;
  const fitted = purpose==='donor' && wardrobe?.visible();
  const capability = part && wardrobe?.inspectOutfit()?.compatibility;
  const other = selectedName(opposite);
  const hold = other ? (purpose==='head'?'保留身体':'保留头部')+'「'+other+'」。' : '';
  const hints = {
    head:hold+'确认后，出镜和语音跟随新头部，动作来源保留。',
    body:hold+'语音和动作来源不变。',
    whole:wardrobe?'换整套会更换出镜角色和语音，保留可用的动作来源。':'正在读取头身搭配清单，仍可选择整套。',
    donor:fitted?'选「可试连演」后检查当前动作。需要换回原套时，会先让你确认。':'只更换动作来源，保留出镜人物。'
  };
  const caution = part && capability && !capability.eligible && capability.reason!=='busy';
  return {
    purpose, peerId:part?opposite?.value||'':null, inventory:outfit?target:donor,
    title:{head:'更换头部',body:'更换身体',whole:'选择整套角色',donor:'选择动作来源'}[purpose],
    hint:hints[purpose]+(part ? (caution?'当前动作不支持混搭，可先选好造型。':'搭配效果以预览为准。') : ''),
    filter:part?'只看可选':purpose==='whole'&&wardrobe?'只看可换头身':fitted?'只看可试连演':'',
    countLabel:purpose==='whole'&&wardrobe?'可换头身':fitted?'可试连演':'',
    describe(o){
      const id=o.value;
      if(o.disabled || o.dataset.ready==='false')return deny('本地未就绪');
      const personal=o.dataset.userOwned==='1';
      const saved=o.dataset.sourceKind==='assembled';
      const wearable=!personal && !!wardrobe?.canWear(id);
      if(part){
        if(saved)return deny('已组装 · 仅整套');
        if(personal)return deny('个人模型 · 仅整套');
        if(!wearable)return deny(wardrobe?.hasSource(id)?'仅支持借动作':'此处不可选头身');
        const slot=slots.get(id);
        if(!slot||slot.disabled)return deny(purpose==='head'?'头部未就绪':'身体未就绪');
        if(id===opposite.value && id!==field.value)return allow('与另一项同套','fit');
        return allow(purpose==='head'?'可选头部':'可选身体','fit');
      }
      if(purpose==='whole'){
        if(!wardrobe)return allow();
        if(wearable)return allow('可换头身','fit');
        return allow(saved?'独立人物':personal?'个人模型':'仅整套','plain',false);
      }
      if(fitted){
        if(id===field.value)return allow('正在使用','fit');
        if(wardrobe.canTrySource(id))return allow('可试连演','fit');
        return allow('需换回原套','warn',false);
      }
      if(o.dataset.native==='1')return allow('建议本人动作','plain');
      return allow(wardrobe?.hasSource(id)?'可试连演':'','plain');
    }
  };
}
