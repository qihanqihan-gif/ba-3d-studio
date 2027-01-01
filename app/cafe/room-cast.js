import { createLocalId } from '/shared/device-input.js';
import {makeMenu,known,loadBuilt} from '/shared/actors58.js';
import {recover60} from '/shared/join60.js';
import {local48,title48,master48,keys48,ref48,assert48,apply48,change48} from '/shared/combo48.js';
import {describeForm} from './gallery.js';
import {createFreeActor} from './free-actor.js';
import {motionBorrowOptions,jointOrderModeLabel} from './global-settings.js';
import {exSkillLabel, loadExSkillLabels, motionClipIndex, motionClipSourceName, motionClipText, clipDisplayLabel} from './motion-labels.js';
import {bindPickerButton, createOptionPicker} from '/shared/asset-picker.js';
import {placeOnFloor,placedPoint,centerOf,measureFootprint,levelOnFloor} from './cafe-placement.js';
import {prepareLocalModel, saveLocalModel, readLocalModel, listLocalModels, modelCapabilities} from './local-models.js';
import {actorVehicleTargets, restoreNamedTargets, setTargetsVisible, visibilityExplanation} from './room-visibility.js';
import {createFittingPanel} from '/shared/fitting-stage.js';

const el = id => document.getElementById(id);
const idleNames = ['Cafe_Idle','Normal_Idle','Formation_Idle','Idle'];

function modelOption(def, text = def.name) {
  const option = new Option(text,def.id);
  describeForm(option,def);
  option.dataset.label = def.name;
  if(def.aliases?.length)option.dataset.aliases=def.aliases.join(" ");
  if (def.primaryClass) option.dataset.actorClass = def.primaryClass;
  if (def.sourceName) option.title = def.sourceName;
  if (def.icon) option.dataset.icon = def.icon;
  return option;
}

export function setupCast({stage, scene, models, config, gallery, selectActor, action, changeMotion, draw, message, requestTick, furnitureAt, actorPlacementError, loadModel, reservedSeat, seatRoot, canShareSeat, onRelink, onNavigationChange, onManualActor, onActorLeaving, onPlacementChange, onLayoutEdit, canInterrupt, onClipStarted, onActorPaused, onActorResumed, onModelsChange, rememberCamera, onAppearanceChange, onTrialStopped}) {
  const live = new Map();
  const unavailable = new Map();
  const defs = new Map(models.filter(m => m.id.startsWith('r11:')).map(m => [m.id, m]));
  const randomActors=[...defs.values()];
  const modelList = el('cast-model'), list = el('cast-list'), clips = el('cast-clip');
  const motionPanel=el('motion-panel'), own=el('motion-own'), borrow=el('motion-borrow');
  const fittingHost=el('fitting-stage-host');
  const sources=el('motion-source'), sourceClips=el('motion-clip'), sourceCache=new Map();
  const noClips=[], clipMenus=new WeakMap();
  let modelRevision=0, sourceChoices=null;
  let selected = null, locked = true;
  let exLabelsRequested = false;
  let borrowOptions=motionBorrowOptions();
  let fittingPanel=null;
  const motionPicker = createOptionPicker({id:'cafe-motion-picker'});
  const actorName = () => live.has(selected) ? ([...live.keys()].indexOf(selected)+1)+' 号 · '+live.get(selected).actor.name : '所选演员';
  // An instance can move between its own rig, a borrowing rig and a seat rig.
  // Furniture can recreate all of its roots even when the seat ID is unchanged.
  function appearanceTarget(it) {
    if (!it) return null;
    const {id,model,seatId}=it.row;
    const seated=seatId!==null;
    const actor=visibleActor(it);
    const root=seated ? seatRoot(seatId,id) : actor.fittingRoot||actor.root;
    return root ? {key:String(id),id:String(model||'').replace(/^r11:/,''),
      ordinal:[...live.keys()].indexOf(id)+1,label:it.actor.name,root,clip:seated?'家具互动':actor.clip?.name||''} : null;
  }
  function followAppearance(it) {
    if(it.row.model===local48)apply48(appearanceTarget(it)?.root,it.row.hiddenParts48);
    if (!fittingPanel?.hasChanges() || live.get(it.row.id)!==it) return;
    const target=appearanceTarget(it);
    if (target) fittingPanel.rebind(target.key,target.root);
    else fittingPanel.drop(String(it.row.id));
  }
  if (fittingHost) {
    fittingPanel=createFittingPanel({
      host:fittingHost, mobileAnchor:el('compact-fitting'), scene:'咖啡厅', changed:()=>{scene.queueRender();onAppearanceChange?.()},
      current:()=>known(live.get(selected)?.row.model?.slice(6))?null:appearanceTarget(live.get(selected)), busy:()=>locked
    });
  }
  const sourceTrigger = bindPickerButton(sources,el('motion-gallery-open'),{
    fallback:'选择动作来源',
    open:trigger=>gallery.open(sources,{title:'为「'+actorName()+'」选择动作来源',trigger}),
  });
  const ownTrigger = bindPickerButton(clips,el('cast-clip-picker'),{
    fallback:'选择本人片段',
    available:()=>{
      const it=live.get(selected);
      return Boolean(it && !locked && it.row.seatId===null && (!it.waiting && !it.walking || canInterrupt?.(it.row.id)));
    },
    open:trigger=>motionPicker.open(clips,trigger,{title:'选择'+actorName()+'的本人动作',
      empty:'这个模型没有内置动作，可以静态摆放。'}),
  });
  const borrowTrigger = bindPickerButton(sourceClips,el('motion-clip-picker'),{
    fallback:'选择借用片段', available:()=>!sources.disabled && Boolean(sources.value),
    open:trigger=>motionPicker.open(sourceClips,trigger,{title:'为「'+actorName()+'」选择借用动作 · '+sources.selectedOptions[0]?.text,
      empty:'该动作来源没有可借播的片段。'}),
  });
  const liveHasSeat = (seatId, exceptId) => [...live.values()].some(it => it.row.seatId===seatId && it.row.id!==exceptId);
  for (const def of defs.values()) modelList.add(modelOption(def));
  const initial = models.find(m => m.sourceName === 'Shiroko');
  if (initial) modelList.value = initial.id;

  function registerLocal({id,name,summary}, sessionFile) {
    const sourceLabel=sessionFile?'未缓存 · 未入库':'已缓存 · 未入库';
    const existing=defs.get(id);
    if (existing) {
      existing.sessionFile=sessionFile ?? existing.sessionFile;
      if (existing.summary!==summary || existing.sourceLabel!==sourceLabel) modelRevision++;
      if (existing.sourceLabel!==sourceLabel) {
        existing.sourceLabel=sourceLabel;
        const option=[...modelList.options].find(o=>o.value===id);
        if(option)describeForm(option,existing);
      }
      existing.summary=summary;
      return existing;
    }
    const def={id,name,summary,sessionFile,url:null,users:0,
      sourceKind:'temporary',sourceLabel};
    defs.set(id,def);
    modelRevision++;
    modelList.add(modelOption(def,name+' · '+id.slice(6,14)));
    onModelsChange?.();
    return def;
  }
  function refreshModels(nextModels) {
    const incoming = nextModels.filter(model=>model.id.startsWith('r11:'));
    const ids = new Set(incoming.map(model=>model.id));
    const inUse = new Set([...live.values()].flatMap(({row,savedMotion})=>[row.model,row.motionSource,savedMotion?.motionSource]));
    const previous = modelList.value;
    const options = new Map([...modelList.options].map(option=>[option.value,option]));
    sourceCache.clear();
    for(const [id,old] of defs){
      if(!id.startsWith('r11:') || ids.has(id))continue;
      options.get(id)?.remove();
      if(!inUse.has(id))defs.delete(id);
    }
    for(const model of incoming) {
      const old=defs.get(model.id);
      defs.set(model.id,model);
      const option=options.get(model.id);
      if(!option)modelList.add(modelOption(model));
      else if(old?.name!==model.name || old?.sourceName!==model.sourceName || old?.icon!==model.icon)
        option.replaceWith(modelOption(model));
    }
    randomActors.splice(0,randomActors.length,...incoming);
    if([...modelList.options].some(option=>option.value===previous))modelList.value=previous;
    modelRevision++;
    onModelsChange?.();
  }
  function reportModel() {
    const def=defs.get(modelList.value), s=def?.summary, report=el('import-report');
    report.hidden=!s;
    el('import-details').hidden=!s;
    report.textContent=s ? [
      def.name+' · '+modelCapabilities(s).detail,
      '主骨 '+(s.matchedBones??'？')+'/19 · '+def.id.slice(6,18),
      ...(s.warnings??[]),
    ].join('\n') : '';
    if (!s) return;
    const limbs=[
      ['躯干',['pelvis','spine','spine1','neck','head']],
      ['左臂',['lclavicle','lupperarm','lforearm','lhand']],['右臂',['rclavicle','rupperarm','rforearm','rhand']],
      ['左腿',['lthigh','lcalf','lfoot']],['右腿',['rthigh','rcalf','rfoot']],
    ];
    el('import-chains').textContent='找到的骨名　'+limbs.map(([label,keys])=>
      label+' '+keys.filter(k=>s.chains?.[k]?.length).length+'/'+keys.length).join(' · ');
    el('import-clips').replaceChildren(...(s.clips??[]).map(clip=>{
      const item=document.createElement('li');item.textContent=motionClipText(clip);return item;
    }));
  }
  modelList.onchange=reportModel;

  function showMissing() {
    const selector=el('cast-missing'), previous=selector.value;
    const rows=new Map();
    for (const row of unavailable.values()) {
      if (row.model.startsWith('local:')) rows.set(row.model,row.modelName||'本机演员');
    }
    for (const it of live.values()) {
      const id=it.savedMotion?.motionSource;
      if (id?.startsWith('local:') && !rows.has(id)) rows.set(id,it.actor.name+'的动作来源');
    }
    let index=0;
    for(const [id,name] of rows)writeOption(selector,index++,id,name+' · '+id.slice(6,14));
    if(selector.length!==index)selector.length=index;
    if(rows.has(previous) && selector.value!==previous)selector.value=previous;
    el('missing-models').hidden=!rows.size;
  }

  async function retainLocal(def) {
    if (!def.url) {
      const file=def.sessionFile ?? (await readLocalModel(def.id))?.file;
      if (!file) throw Error('需要重新关联 '+def.name);
      def.url??=URL.createObjectURL(file);
    }
    def.users++;
    return () => {
      if (--def.users===0) {
        URL.revokeObjectURL(def.url);
        def.url=null;
      }
    };
  }
  async function createActor(def, world, clipIndex) {
    const loadActor=url=>loadModel(url,def.name);
    const redraw=()=>scene.queueRender();
    if (!def?.summary) return createFreeActor(def, world, clipIndex, loadActor,config,redraw);
    const release=await retainLocal(def);
    try {
      const actor=await createFreeActor(def,world,clipIndex,loadActor,config,redraw);
      let toneRoot=null,toneHandle=null,toneTurn=0,toneDisposed=false,tonePending=Promise.resolve();
      async function setTone104Root(nextRoot){
        if(nextRoot===toneRoot)return tonePending;
        toneRoot=nextRoot;
        const turn=++toneTurn;
        toneHandle?.dispose();toneHandle=null;
        tonePending=(async()=>{
          if(toneDisposed||!nextRoot||!def.id?.startsWith('local:'))return;
          try{
            const {attachSavedTone104}=await import('/tone103.js');
            if(toneDisposed||turn!==toneTurn)return;
            const handle=attachSavedTone104({assetRef:{id:def.id,sha256:def.id.slice(6)},root:nextRoot,parser:actor.parser104,queueRender:redraw});
            if(!handle)return;
            if(toneDisposed||turn!==toneTurn){handle.dispose();return;}
            toneHandle=handle;
            await handle.ready;
            if((toneDisposed||turn!==toneTurn)&&toneHandle===handle){handle.dispose();toneHandle=null;}
          }catch(error){
            if(!toneDisposed&&turn===toneTurn&&error?.name!=='AbortError')console.warn('已保存的肤色偏好未能应用，场景保留原色。');
          }
        })();
        return tonePending;
      }
      const disposeActor=actor.dispose;
      const wrapped={...actor,setTone104Root,dispose(){
        if(toneDisposed)return;
        toneDisposed=true;toneTurn++;toneRoot=null;toneHandle?.dispose();toneHandle=null;
        try{disposeActor();}finally{release();}
      }};
      await wrapped.setTone104Root(actor.root);
      return wrapped;
    } catch (error) {
      release();
      throw error;
    }
  }

  function place(it, pose = it.row) {
    placeOnFloor(it.world,pose,config.floorY??0);
    scene.queueRender();
  }
  function visibleRow(it) {
    return it.walking?.pose ? {...it.row,...it.walking.pose} : it.row;
  }
  function visibleActor(it) {
    return it.motion?.root.visible ? it.motion : it.actor;
  }
  const footprints=new WeakMap();
  function actorFootprint(id) {
    const it=live.get(id);
    if(!it)return null;
    const root=visibleActor(it).root;
    if(!footprints.has(root))footprints.set(root,measureFootprint(root,it.world));
    return footprints.get(root);
  }
  function showActor(it, borrowed) {
    it.actor.root.visible=!borrowed;
    if (it.motion) it.motion.root.visible=borrowed;
    void it.actor.setTone104Root?.(borrowed&&it.motion?it.motion.root:it.actor.root);
    if(it.row.seatId===null)followAppearance(it);
  }
  function refreshMotion(it) {
    if (it.motion) it.motion.sample(it.row.time);
    else if (it.row.clipIndex!==null) sampleClip(it,it.row.clipIndex,it.row.time);
    showActor(it,Boolean(it.motion));
  }
  async function readSource(id) {
    const def=defs.get(id);
    if (def?.summary) {
      const loaded=[...live.values()].find(it=>it.row.model===id);
      if(loaded)return loaded.actor.clips;
      const clips=def.summary?.clips;
      return Array.isArray(clips) ? clips : [];
    }
    if (!def?.library || !def.url) throw Error('找不到已保存的动作来源，请重新关联原文件。');
    let pending=sourceCache.get(id);
    if (!pending) {
      pending=fetch('/api/r12-motion/'+encodeURIComponent(id.slice(4))).then(async result=>{
        if (!result.ok) throw Error('无法读取 '+def.name+' 的本人片段。');
        return (await result.json()).clips;
      });
      sourceCache.set(id,pending);
    }
    try {
      return await pending;
    } catch (error) {
      if (sourceCache.get(id)===pending) sourceCache.delete(id);
      throw error;
    }
  }
  async function setBorrow(it, id, index, time=0,assertActive) {
    const source=defs.get(id), target=defs.get(it.row.model);
    const options=await readSource(id);
    const clip=options.find(clip=>clip.index===index);
    if (!clip) throw Error('动作来源没有可播放的原始片段 #'+index+'。');
    const release=source.summary ? await retainLocal(source) : null;
    let candidate;
    try {
      const {createRoomMotion}=await import('./room-motion.js');
      candidate=await createRoomMotion({def:target,source,clip,world:it.world,
        queueRender:()=>scene.queueRender(),time,borrowOptions});
      if (candidate.experimental && !borrowOptions.extremeBorrow) {
        throw Error('强制借播已关闭。');
      }
      assertActive?.();
      if (borrowOptions.extremeBorrow) candidate.updateBorrow(borrowOptions,time);
    } catch(error) {
      candidate?.dispose();
      release?.();
      throw error;
    }
    if (release) {
      const dispose=candidate.dispose;
      candidate.dispose=()=>{try{dispose();}finally{release();}};
    }
    const previous=it.motion;
    const saved=it.savedMotion;
    if (!previous) {
      it.row.ownClipIndex=saved ? saved.ownClipIndex : it.row.clipIndex;
      it.row.ownTime=saved ? saved.ownTime : it.row.time;
    }
    it.savedMotion=null;
    it.borrowIntent=null;
    it.borrowDowngraded=false;
    it.motion=candidate;
    Object.assign(it.row,{motionSource:id,clipIndex:index,time,playing:saved?.playing ?? it.row.playing});
    it.browse=true;
    it.source=id;
    it.sourceMenu=options;
    showActor(it,true);
    previous?.dispose();
  }
  function stopBorrow(id, options={}) {
    const it=live.get(id);
    if (!it) return false;
    if (it.walking?.kind==='trial') stopTrialWalkInternal(id,'borrow-stop');
    if (it.row.seatId!==null || it.walking || it.waiting) return false;
    const previous=it.motion;
    const keepIntent=options.intent ?? null;
    if (previous) {
      if (keepIntent) it.borrowIntent={...keepIntent,reason:options.reason ?? '借演已关闭，回退为本人动作。',at:Date.now()};
      const {ownClipIndex:clipIndex,ownTime:time}=it.row;
      if (clipIndex!==null) sampleClip(it,clipIndex,time);
      Object.assign(it.row,{motionSource:it.row.model,clipIndex,time,playing:it.row.playing && clipIndex!==null});
      delete it.row.ownClipIndex;
      delete it.row.ownTime;
      it.motion=null;
      showActor(it,false);
      previous.dispose();
    }
    it.savedMotion=null;
    it.borrowDowngraded=Boolean(previous && keepIntent);
    if (!keepIntent) it.borrowIntent=null;
    it.browse=false;
    motionChanged();
    if (previous) message(it.actor.name+(it.borrowDowngraded?' 已回退为本人动作；原借演选择已保留但不会自动恢复。':' 已切回本人动作。'),Boolean(it.borrowDowngraded));
    return true;
  }
  function motionChanged() {
    controls();draw();scene.queueRender();requestTick();onNavigationChange?.();
  }
  function experimentalFeedback(it) {
    const motion=it?.motion;
    if (!motion?.experimental) return '';
    const trial=motion.jointOrderMapped
      ? ' · 强制借播 · '+jointOrderModeLabel(motion.jointOrderBorrowMode)+' · '+motion.jointOrderMapped+' 对'
      : motion.jointOrderReason ? ' · '+motion.jointOrderReason : '';
    return '实验借演'+(!motion.mapped && !motion.jointOrderMapped ? '，模型保持静姿。' : '。');
  }
  async function resetBorrowMenu(it) {
    if (!it.motion) return;
    it.source=it.row.motionSource;
    it.sourceMenu=await readSource(it.source);
  }
  function freePerformer(id,leavingSeat=null) {
    const it=live.get(id);
    if (!it) throw Error('找不到指定的场上演员。');
    if(it.walking?.kind==='trial')stopTrialWalkInternal(id,'motion-change');
    if (it.row.seatId!==leavingSeat || it.walking || it.waiting) throw Error('请先让演员结束入席或找座。');
    return it;
  }
  async function playClip(id,sourceId,index,leavingSeat=null,assertActive) {
    assertActive?.();
    const it=freePerformer(id,leavingSeat);
    let clip;
    if (sourceId===it.row.model) {
      clip=it.actor.clips.find(c=>c.index===index);
      if (!clip) throw Error('该演员没有本人片段 #'+index+'。');
      sampleClip(it,index,0);
      if (it.motion) {
        showActor(it,false);
        it.motion.dispose();it.motion=null;
        delete it.row.ownClipIndex;delete it.row.ownTime;
      }
      Object.assign(it.row,{motionSource:sourceId,clipIndex:index,time:0});
      it.borrowIntent=null;
      it.borrowDowngraded=false;
      it.browse=false;
    } else {
      await setBorrow(it,sourceId,index,0,assertActive);
      clip=it.motion.clip;
    }
    it.row.playing=true;it.savedMotion=null;
    motionChanged();
    onClipStarted?.(id,clip.name);
    const feedback=sourceId===it.row.model ? '' : experimentalFeedback(it);
    message(it.actor.name+(sourceId===it.row.model?' 已选择本人动作 ':' 已借用 '+defs.get(sourceId).name+' 的 ')+motionClipText(clip,sourceId)+'。'+(feedback?' '+feedback:''));
  }
  function seekActor(id,time,playing) {
    const it=freePerformer(id);
    if (!Number.isFinite(time) || time<0) throw Error('需要非负且有限的播放时间。');
    if (it.row.clipIndex===null) throw Error('这位演员没有可定位的动作。');
    const end=nativeEnd(it);
    if (end!==null) time=Math.min(time,end);
    if (it.motion) it.motion.sample(time);
    else sampleClip(it,it.row.clipIndex,time);
    it.row.time=time;it.row.playing=playing && (end===null || time<end);it.savedMotion=null;
    if (!it.row.playing) onActorPaused?.(id);
    motionChanged();
  }
  function playableClip(it, name) {
    return it.actor.clips.find(clip=>clip.name===name && Number.isFinite(clip.duration) && clip.duration>0);
  }
  function nativeEnd(it) {
    const index=it.row.clipIndex;
    return !it.motion && it.actor.nativeRig?.rule(index)?.loop===false
      ? it.actor.clips[index].duration : null;
  }
  function walkClip(it, allowNativeIdle=false) {
    const clip=availableWalkClip(it,allowNativeIdle);
    if (!clip) throw Error(it.actor.name+' 没有适合在房间循环行走的本人动作。');
    return clip;
  }
  function availableWalkClip(it, allowNativeIdle) {
    const {clips,nativeRig,gaitIndex}=it.actor;
    // A special rig can roam without opting into furniture and seat motion.
    if (!allowNativeIdle && nativeRig) return null;
    if (nativeRig?.wander) return clips[nativeRig.wander.index];
    return gaitIndex===null ? null : clips[gaitIndex];
  }
  // H58 temporary preview. walking/pose are never serialized; row remains the save source.
  const trialWalkTargets=new Set(['r11:jp42_gacha_arona','r11:jp42_gacha_plana']);
  const trialWalkClipPattern=/(^|[_.\- ])(?:cafe[_.\- ]?)?walk(?:ing)?(?:[_.\- ]?\d+)?$/i;
  function isTrialWalkClip(clip){return Boolean(clip&&trialWalkClipPattern.test(String(clip.name||'')));}
  function trialWalkInfo(id){
    const it=live.get(id),active=Boolean(it?.walking?.kind==='trial');
    const base={special94:trialWalkTargets.has(it?.row.model),enabled94:!!borrowOptions.extremeBorrow,
      blocked94:!!it&&(it.row.seatId!==null||!!it.waiting),available:false,active,clip:null,sourceName:'',sourceId:null,reason:'',mode:active?(it.walking.trialMode||'inplace'):null};
    if(!it)return {...base,reason:'没有选中演员。'};
    if(selected!==id)return {...base,reason:'请先选中场上的演员。'};
    if(!trialWalkTargets.has(it.row.model))return {...base,reason:'仅阿罗娜和普拉娜可试走。'};
    if(it.row.seatId!==null)return {...base,reason:'正在家具席位上，离席后才能试走。'};
    if(it.waiting)return {...base,reason:'演员正在等座。'};
    if(!borrowOptions.extremeBorrow)return {...base,reason:'实验开关未开启，不能试走。'};
    if(it.walking&&it.walking.kind!=='trial')return {...base,reason:'演员正在行走中。'};
    if(!it.motion)return {...base,reason:'尚未借用供体动作；先借用一段走路片段。'};
    if(!it.motion.experimental)return {...base,reason:'当前借演不是已开启的实验性借演。'};
    if(!isTrialWalkClip(it.motion.clip))return {...base,reason:'当前借用的片段不是走路片段。'};
    if(!levelOnFloor(it.row))return {...base,reason:'落地摆正后才能试走。'};
    return {available:true,active,clip:{name:it.motion.clip.name,index:it.motion.clip.index,duration:it.motion.clip.duration},
      sourceName:defs.get(it.row.motionSource)?.name??'',sourceId:it.row.motionSource,reason:'',mode:active?(it.walking.trialMode||'inplace'):null};
  }
  function stopTrialWalkInternal(id,reason='stopped'){
    const it=live.get(id);if(!it||it.walking?.kind!=='trial')return false;
    const clipName=it.walking.clip?.name??'';it.walking=null;
    try{if(it.row.seatId===null)refreshMotion(it);}
    finally{place(it);controls();draw();scene.queueRender();if(it.row.seatId===null&&it.row.playing)requestTick();}
    onTrialStopped?.(id,reason,clipName);return true;
  }
  function stopTrialAny(reason='stopped'){
    let stopped=false;for(const it of [...live.values()])if(it.walking?.kind==='trial')stopped=stopTrialWalkInternal(it.row.id,reason)||stopped;return stopped;
  }
  function cancelTrialFor(id,reason='mutation'){const it=id?live.get(id):null;return it?.walking?.kind==='trial'?stopTrialWalkInternal(it.row.id,reason):false;}

  function sampleClip(it, index, time) {
    it.actor.selectClip(index);
    it.actor.sample(time);
  }
  function switchClip(it, index, time) {
    const previous=it.waiting?.clip ? {index:it.waiting.clip.index,time:it.waiting.time}
      : {index:it.row.ownClipIndex ?? it.row.clipIndex,time:it.row.ownTime ?? it.row.time};
    try {
      if (index!==null) sampleClip(it,index,time);
      showActor(it,false);
    } catch (error) {
      if (!it.motion || it.waiting?.clip) sampleClip(it,previous.index,previous.time);
      throw error;
    }
  }
  function clearSeatWait(it) {
    if (!it.waiting) return false;
    refreshMotion(it);
    it.waiting=null;
    return true;
  }
  function canPlay(it) {
    return it.row.seatId===null && !it.walking && (it.waiting ? Boolean(it.waiting.clip) : it.row.playing);
  }
  async function add(row,assertActive) {
    const def = defs.get(row.model);
    if (!def) throw Error('找不到已保存的演员模型 '+(row.modelName||row.model));
    const world = new scene.model.constructor();
    world.name = 'R12_actor_'+row.id;
    const restoreBorrow=row.motionSource && row.motionSource!==row.model;
    const ownIndex=restoreBorrow ? row.ownClipIndex : row.clipIndex;
    const ownTime=restoreBorrow ? row.ownTime ?? 0 : row.time;
    const actor = await createActor(def, world, ownIndex);
    const it={row:{...row,motionSource:row.model,clipIndex:actor.inspect().clipIndex,time:ownTime,seatId:null},actor,world};
    // Vehicle visibility is per live appearance instance and survives reload
    // only through the explicit node names saved in the row.
    if(it.row.hiddenVehicleNames?.length)restoreNamedTargets(actor.root,it.row.hiddenVehicleNames,false);
    delete it.row.ownClipIndex;
    delete it.row.ownTime;
    let warning=null;
    try {
      assertActive?.();
      const seatId=reservedSeat(row.id);
      it.row.seatId=seatId;
      if (def.summary) it.row.modelName=def.name;
      it.row.playing = Boolean(it.row.playing && it.row.clipIndex !== null);
      const end=nativeEnd(it);
      if (end!==null && it.row.time>=end) {
        it.row.time=end;
        it.row.playing=false;
      }
      place(it);
      world.visible=seatId===null;
      scene.model.add(world);
      actor.sample(it.row.time);
      if (restoreBorrow) {
        const intent={motionSource:row.motionSource,clipIndex:row.clipIndex,time:row.time,playing:row.playing,
          ownClipIndex:it.row.clipIndex,ownTime};
        it.savedMotion={...intent};
        it.source=row.motionSource;
        try { await setBorrow(it,row.motionSource,row.clipIndex,row.time); }
        catch (error) {
          it.borrowIntent={...intent,reason:error.message,at:Date.now()};
          it.borrowDowngraded=true;
          warning=actor.name+' 暂用本人动作。'+error.message;
        }
      }
      live.set(row.id,it);
      if(row.model===local48)apply48(appearanceTarget(it)?.root,row.hiddenParts48);
      select(row.id);
    } catch (error) {
      it.motion?.dispose();actor.dispose();world.removeFromParent();throw error;
    }
    onNavigationChange?.();
    return warning;
  }
  async function replaceActor(id, modelId) {
    const current = live.get(id);
    const def = defs.get(modelId);
    if (!current) throw Error('找不到要更换的场上演员。');
    if (!def) throw Error('找不到要换入的演员模型 '+(modelId || '')+'。');
    if (current.row.seatId !== null) throw Error('请先让这位演员退席，再更换角色。');
    if (current.walking || current.waiting) throw Error('请等这位演员结束自动走动或等座后再更换。');
    const oldRow = {...current.row};
    const sourceId = current.motion && oldRow.motionSource ? oldRow.motionSource : null;
    const sourceIndex = sourceId ? oldRow.clipIndex : null;
    const sourceTime = sourceId ? oldRow.time : 0;
    const sameSource = Boolean(sourceId && sourceId === modelId && Number.isInteger(sourceIndex));
    const borrowed = Boolean(sourceId && !sameSource && Number.isInteger(sourceIndex));
    const world = new scene.model.constructor();
    world.name = 'R12_actor_'+id;
    // Visibility is an appearance-instance choice.  Do not carry a prior
    // actor's hidden vehicle names into a different appearance.
    const {hiddenVehicleNames:discardedHiddenVehicleNames,...appearanceRow}=oldRow;
    const nextRow = {...appearanceRow, model:modelId, modelName:def.name, seatId:null,
      motionSource:modelId, clipIndex:null, time:0};
    delete nextRow.hiddenParts48;
    delete nextRow.ownClipIndex;
    delete nextRow.ownTime;
    let next = null;
    let actor = null;
    try {
      // Do not pass the old numeric clip index: clip numbering is not cross-appearance stable.
      actor = await createActor(def, world, null);
      next = {row:nextRow, actor, world};
      if (live.get(id) !== current) throw Error('这位演员在更换期间已被移出或改变，请重新选择。');
      // For the same source file the original index disambiguates duplicate clip names.
      // For a new actor try its own clip with the same name, then its normal entry pose.
      const oldOwn=current.actor.clips.find(c=>c.index===(current.motion?oldRow.ownClipIndex:oldRow.clipIndex));
      const equivalent=oldOwn && actor.clips.find(c=>c.name===oldOwn.name);
      const own=sameSource ? actor.clips.find(c=>c.index===sourceIndex) : equivalent??actor.inspect().clip;
      if (sameSource && !own) throw Error(def.name+'缺少原借播片段 #'+sourceIndex+'。');
      if (own) {
        next.row.clipIndex = own.index;
        next.row.time = sameSource ? sourceTime : equivalent ? (current.motion?oldRow.ownTime??0:oldRow.time) : 0;
        actor.selectClip(own.index); actor.sample(next.row.time);
      } else {
        // A model with no animation clips is still valid for static placement.
        next.row.clipIndex = null;
        next.row.playing = false;
        next.row.time = 0;
      }
      place(next);
      world.visible = true;
      if (borrowed) {
        next.savedMotion = {motionSource:sourceId, clipIndex:sourceIndex, time:sourceTime,
          playing:oldRow.playing, ownClipIndex:next.row.clipIndex, ownTime:next.row.time};
        await setBorrow(next, sourceId, sourceIndex, sourceTime);
      }
      if (live.get(id) !== current) throw Error('这位演员在更换期间已被移出或改变，请重新选择。');
    } catch (error) {
      next?.motion?.dispose();
      actor?.dispose();
      world.removeFromParent();
      throw Error('更换演员失败，原演员和状态已保留：'+error.message);
    }
    const previous = current;
    scene.model.add(world);
    live.set(id,next);
    next.row.id = oldRow.id;
    fittingPanel?.drop(id);
    previous.motion?.dispose(); previous.actor.dispose(); previous.world.removeFromParent();
    onLayoutEdit?.();
    select(id); motionChanged();
    const feedback=experimentalFeedback(next);
    if (feedback) message(def.name+' 已换入。'+feedback, false);
    return {...visibleRow(next), modelName:def.name, borrowed:Boolean(next.motion), source:sourceId,
      sourceClipIndex:sourceIndex, feedback:experimentalFeedback(next)};
  }
  function select(id) {
    if (id && !live.has(id)) return false;
    for(const it of [...live.values()])if(it.walking?.kind==='trial'&&it.row.id!==id)stopTrialWalkInternal(it.row.id,'selection');
    selected=id;
    if (id) selectActor(id);
    else { controls(); draw(); }
    return true;
  }
  function toggleVehicleVisibility(id=selected) {
    const it=live.get(id);
    if(!it || it.row.seatId!==null) return {changed:false,reason:'入席期间请先退出互动。'};
    const targets=actorVehicleTargets(it.actor.root);
    if(!targets.length) return {changed:false,reason:visibilityExplanation(it.actor.root).reason};
    const names=targets.map(node=>node.name);
    const hidden=Boolean(it.row.hiddenVehicleNames?.length);
    if(hidden) {
      setTargetsVisible(targets,true);
      delete it.row.hiddenVehicleNames;
    } else {
      setTargetsVisible(targets,false);
      it.row.hiddenVehicleNames=names;
    }
    controls();draw();scene.queueRender();onNavigationChange?.();
    return {changed:true,hidden:!hidden,names};
  }
  function vehicleVisibility(id=selected) {
    const it=live.get(id);
    if(!it)return {supported:false,reason:'找不到该演员实例。'};
    const result=visibilityExplanation(it.actor.root);
    return {...result,hidden:Boolean(it.row.hiddenVehicleNames?.length),names:it.row.hiddenVehicleNames??result.names};
  }
  function writeOption(menu,index,value,text) {
    const option=menu.options[index];
    const key=String(value);
    if(!option) {
      const added=new Option(text,key);
      menu.add(added);
      return added;
    }
    if(option.value!==key)option.value=key;
    if(option.text!==text)option.text=text;
    return option;
  }
  function selectValue(menu,value) {
    const key=String(value??'');
    if(menu.value!==key)menu.value=key;
  }
  function updateClips(menu, entries, model, placeholder) {
    const cached=clipMenus.get(menu);
    if(cached?.entries===entries && cached.model===model)return;
    let index=0;
    if(placeholder)writeOption(menu,index++,'',placeholder);
    for(const clip of entries){
      const raw=motionClipSourceName(clip), skill=exSkillLabel(clip,model);
      const label=[skill?.name,clipDisplayLabel(clip)].filter(Boolean).join(' · ');
      const option=writeOption(menu,index++,clip.index,label);
      option.dataset.original=raw;
      option.dataset.index=motionClipIndex(clip);
      option.dataset.duration=Number.isFinite(clip.duration)?clip.duration.toFixed(2)+' s':'';
      option.dataset.search=(skill?.aliases??[]).join(' ');
      option.dataset.category=clip.kind==='cafe' || /(?:Cafe|Formation|NonWeapon)_/i.test(raw) ? '日常与咖啡厅'
        : /(?:Victory|Win)/i.test(raw) ? '胜利'
        : /(?:BattleReady|Attack|Reload|Tactical|EXS)/i.test(raw) ? '战斗与技能' : '其他动作';
      option.title=clip.descriptionZh || '';
    }
    if(menu.length!==index)menu.length=index;
    clipMenus.set(menu,{entries,model});
  }
  function updateSources(it) {
    const owner=it.row.model, saved=it.savedMotion?.motionSource;
    const missing=saved && !defs.has(saved) ? saved : null;
    if(sourceChoices?.revision!==modelRevision){
      const modelOptions=new Map();
      for(const def of defs.values()){
        if(def.url?.startsWith('/models/') || def.summary?.clips?.length){
          modelOptions.set(def.id,modelOption(def,def.summary ? def.name+' · '+def.id.slice(6,14) : def.name));
        }
      }
      sources.replaceChildren(new Option('选择动作来源',''),
        ...[...modelOptions].filter(([id])=>id!==owner).map(([,option])=>option));
      sourceChoices={revision:modelRevision,owner,modelOptions,unavailable:null};
    } else if(sourceChoices.owner!==owner) {
      const {modelOptions}=sourceChoices;
      modelOptions.get(owner)?.remove();
      const prior=modelOptions.get(sourceChoices.owner);
      if(prior){
        let afterPrior=false;
        for(const option of modelOptions.values()){
          if(afterPrior && option.parentElement===sources){
            sources.insertBefore(prior,option);
            break;
          }
          afterPrior ||= option===prior;
        }
        if(!prior.parentElement)sources.add(prior);
      }
      sourceChoices.owner=owner;
    }
    if(sourceChoices.unavailable?.value!==(missing??undefined)){
      sourceChoices.unavailable?.remove();
      sourceChoices.unavailable=null;
      if(missing){
        const unavailableSource=new Option('缺少本机动作来源 · '+missing.slice(0,18),missing);
        unavailableSource.disabled=true;
        sources.add(unavailableSource,1);
        sourceChoices.unavailable=unavailableSource;
      }
    }
    selectValue(sources,it.source ?? saved);
  }
  function controls(busy=locked) {
    locked=busy;
    const it = live.get(selected);
    showMissing();
    const definition=it && defs.get(it.row.model);
    const summary=definition?.summary;
    const capability=summary && modelCapabilities(summary);
    const capabilityNote=el('actor-capability');
    capabilityNote.hidden=!capability;
    capabilityNote.textContent=capability ? capability.detail+(capability.body==='none' ? ' · 无标准骨盆：仍可本人动作/静态摆放，供体需试播匹配' : '') : '';
    writeOption(list,0,'','选择场上的演员');
    let ordinal = 0;
    for (const {row,actor} of live.values()) {
      const index=++ordinal;
      const option = writeOption(list,index,row.id,index+' · '+actor.name);
      // Voice memory is keyed by the stable appearance, never by a live instance
      // or its borrowed motion source.
      if(option.dataset.modelId!==row.model)option.dataset.modelId=row.model;
    }
    if(list.length!==ordinal+1)list.length=ordinal+1;
    selectValue(list,selected);
    el('cast-controls').hidden = !live.size;
    borrow.textContent=it?'借用他人动作 · '+([...live.keys()].indexOf(it.row.id)+1)+' 号':'借用他人动作';
    const availableClips=it?.actor.clips??noClips;
    const activeClip=it?.motion?.clip ?? availableClips.find(clip=>clip.index===it?.row.clipIndex);
    el('actor-state').title=activeClip?.descriptionZh || '';
    const borrowedClips=it?.sourceMenu??noClips;
    const browsing=Boolean(it?.browse || it?.motion);
    if (!exLabelsRequested && (availableClips.some(clip=>/exs/i.test(clip.name)) ||
        (browsing && borrowedClips.some(clip=>/exs/i.test(clip.name))))) {
      exLabelsRequested=true;
      loadExSkillLabels().then(()=>{
        clipMenus.delete(clips);
        if(sourceClips)clipMenus.delete(sourceClips);
        controls();
      });
    }
    if(!browsing){
      updateClips(clips,availableClips,it?.row.model);
      selectValue(clips,it?.row.clipIndex);
    }
    el('cast-toggle').textContent = it?.row.playing ? '暂停此人' : '播放此人';
    const configuredLimit=Number(actorLimit?.value);
    const atActorLimit=Boolean(configuredLimit && live.size>=configuredLimit);
    const limitHint=el('cast-limit-hint');
    if (limitHint) limitHint.textContent=configuredLimit
      ? `当前已添加 ${live.size} 位演员；上限 ${configuredLimit} 位。只影响新添加的演员，已有布局照常恢复。`
      : `当前已添加 ${live.size} 位演员；不限制数量。已有布局照常恢复。`;
    modelList.disabled=busy || !defs.size;
    el('cast-file').disabled=busy;
    el('cast-relink').disabled=el('cast-missing').disabled=busy || !el('cast-missing').value;
    el('cast-add').disabled=modelList.disabled || atActorLimit;
    el('cast-add').textContent=atActorLimit ? '已满 '+configuredLimit+' 位' : '添加演员';
    const first=el('first-actor');
    // Keep random entry discoverable after the first actor; only hide it when there is no candidate.
    first.hidden=!randomActors.length;
    el('first-random').textContent='随机添加一人';
    el('first-random').disabled=busy || atActorLimit || !randomActors.length;
    if (atActorLimit) {
      el('cast-add').title='已达到演员数量上限，请提高上限或移出演员。';
      el('first-random').title='已达到演员数量上限，请提高上限或移出演员。';
    } else {
      el('cast-add').removeAttribute('title');
      el('first-random').removeAttribute('title');
    }
    list.disabled=busy;
    const seated=it?.row.seatId!==null;
    fittingPanel?.refresh();
    if(fittingHost)fittingHost.toggleAttribute('data-assembled',!!known(it?.row.model?.slice(6)));
    for(const id of ['cast-focus','cast-rotate','cast-hide']) if(el(id)) el(id).disabled=busy || !it || seated;
    el('cast-remove').hidden=!it;
    el('cast-remove').disabled=busy || !it;
    const hide=el('cast-hide');
    if(hide){
      const visibility=it?vehicleVisibility(it.row.id):null;
      hide.textContent=visibility?.hidden?'恢复载具':'隐藏载具';
      hide.title=visibility?.supported?'仅处理已识别的载具节点，不影响身体、武器和衣物。':(visibility?.reason??'');
      hide.disabled=busy || !it || seated || !visibility?.supported;
    }
    const temporary=Boolean(it?.waiting || (it?.walking && it.walking.kind!=='trial')) && !canInterrupt?.(it.row.id);
    const preventMotion=busy || !it || seated || temporary;
    el('cast-toggle').disabled=preventMotion || (!it?.motion && !it?.actor.clips.length);
    clips.disabled=preventMotion || !it?.actor.clips.length;
    if (!motionPanel || !own || !borrow || !sources || !sourceClips) return;
    motionPanel.hidden=!it || !browsing;
    motionPanel.dataset.mode=browsing?'borrow':'own';
    own.setAttribute('aria-pressed',String(!browsing));
    borrow.setAttribute('aria-pressed',String(browsing));
    own.disabled=preventMotion;
    borrow.disabled=preventMotion;
    el('own-clip-row').hidden=browsing;
    if(browsing){
      updateSources(it);
      updateClips(sourceClips,borrowedClips,it.source,'选择供体片段');
      selectValue(sourceClips,it.motion && it.row.motionSource===it.source ? it.row.clipIndex : '');
    }
    sources.disabled=preventMotion;
    sourceClips.disabled=preventMotion || !it?.sourceMenu?.length;
    sourceTrigger.refresh();
    const slot94=el('motion-gallery-open'),opt94=sources.selectedOptions[0];
    const url94=browsing&&opt94?.value?gallery.info(opt94).url:'';
    const img94=slot94.querySelector('img');
    if(img94?.getAttribute('src')!==url94){
      img94?.remove();
      if(url94){const image=new Image();image.alt='';image.onerror=()=>image.remove();image.src=url94;slot94.prepend(image);}
    }
    const quick=el('borrow94');
    if(quick){
      quick.hidden=!browsing||!it?.source||!borrowOptions.extremeBorrow||!trialWalkTargets.has(it?.row.model);
      if(!quick.hidden){
        let found=false;
        for(const btn of quick.querySelectorAll('button')){
          const opts=[...sourceClips.options].filter(o=>o.value!==''&&!o.disabled&&o.dataset.original===btn.dataset.raw);
          btn.hidden=opts.length!==1;btn.disabled=sourceClips.disabled;
          found=found||!btn.hidden;
          btn.onclick=()=>{
            if(live.get(selected)!==it||it.source!==sources.value||!borrowOptions.extremeBorrow||
              sourceClips.disabled||btn.hidden||opts.length!==1||!sourceClips.contains(opts[0]))return;
            sourceClips.value=opts[0].value;
            sourceClips.dispatchEvent(new Event('change',{bubbles:true}));
          };
        }
        quick.hidden=!found;
      }
    }
    ownTrigger.refresh();
    const note=el('field-clip-note');
    const meta=it&&!browsing&&!it.motion&&!seated&&defs.get(it.row.model)?.jp42;
    const hint=meta?.source58&&meta.clips[it.row.clipIndex]?.previewNote;
    note.textContent=hint||'';
    note.hidden=!hint;
    borrowTrigger.refresh();
    motionPicker.refresh();
  }
  async function manualActor(it) {
    if (!it) return false;
    if(it.walking?.kind==='trial')stopTrialWalkInternal(it.row.id,'motion-change');
    try { await onManualActor?.(it.row.id); }
    catch (error) { message(error.message,true);return false; }
    return live.get(it.row.id)===it && !locked && it.row.seatId===null && !it.waiting && !it.walking;
  }

  if (motionPanel && own && borrow && sources && sourceClips) {
    own.onclick=async()=>{
      const it=live.get(selected);
      if (await manualActor(it)) return changeMotion(it.row.id,()=>stopBorrow(it.row.id));
    };
    borrow.onclick=()=>{
      const it=live.get(selected);
      if (it && !borrow.disabled) { it.browse=true; controls(); }
    };
    sources.onchange=async()=>{
      const it=live.get(selected), id=sources.value;
      if (!it || sources.disabled) return;
      if(it.walking?.kind==='trial')stopTrialWalkInternal(it.row.id,'source-change');
      return changeMotion(it.row.id,async()=>{
        it.source=id;it.sourceMenu=[];
        try {
          if (id) it.sourceMenu=await readSource(id);
          if (id && !it.sourceMenu.length) message('这位来源没有可借播的片段。',true);
        } catch (error) {
          await resetBorrowMenu(it);
          throw error;
        } finally {
          controls();
        }
      });
    };
    sourceClips.onchange=async()=>{
      const it=live.get(selected), value=sourceClips.value;
      if (!value || !it?.source || sourceClips.disabled) return;
      if(it.walking?.kind==='trial')stopTrialWalkInternal(it.row.id,'clip-change');
      const source=it.source, wasRoaming=it.walking?.kind==='wander';
      if (!borrowOptions.extremeBorrow && [it.row.model,source].some(id=>defs.get(id)?.motionPolicy==='native-only')){
        controls();
        message('此造型建议用本人动作。可在设置中开启「极限兼容」试播，身体、表情或持物可能不匹配。',true);
        return;
      }
      if (!(await manualActor(it))) return;
      return changeMotion(it.row.id,async()=>{
        try {
          await playClip(it.row.id,source,Number(value));
        } catch (error) {
          await resetBorrowMenu(it);
          if(wasRoaming)onActorResumed?.(it.row.id);
          throw error;
        } finally {
          controls();
        }
      });
    };
  }

  function selectFile(input, expected) {
    const file=input.files?.[0];
    input.value='';
    if(!file || locked)return;
    return action(async()=>{
      message('正在检查 '+file.name+'…');
      let record;
      try {
        record=await prepareLocalModel(file);
        if (expected && record.id!==expected) throw Error('文件内容与布局里记录的模型不同。请重新选择原文件。');
      } catch(error) {
        const report=el('import-report');
        report.hidden=false;report.textContent=file.name+' · '+error.message;el('import-details').hidden=true;
        throw error;
      }
      let saved=true;
      try { await saveLocalModel(record); }
      catch { saved=false; }
      registerLocal(record,saved?null:record.file);
      modelList.value=record.id;reportModel();
      let count=0;
      const errors=[];
      for (const row of unavailable.values()) {
        if (row.model!==record.id) continue;
        try {
          const warning=await add(row);
          if (warning) errors.push(warning);
          unavailable.delete(row.id);count++;
        }
        catch(error){errors.push(error.message);}
      }
      let motions=0;
      for (const it of live.values()) {
        const pending=it.savedMotion;
        if (pending?.motionSource!==record.id) continue;
        try { await setBorrow(it,record.id,pending.clipIndex,pending.time); motions++; }
        catch (error) { errors.push(it.actor.name+'：'+error.message); }
      }
      showMissing();controls();requestTick();
      if (count && onRelink) errors.push(...await onRelink());
      const done=(count?'已找回 '+count+' 位演员及原摆位。':'')+(motions?'已恢复 '+motions+' 场借播。':'') ||
        '模型已就绪，请点「＋ 添加角色」让演员入场。';
      const storage=saved?'已缓存到当前浏览器，未加入素材库。':'本次无法缓存 GLB，重开后请重新关联原文件。';
      message([done,storage,...errors].filter(Boolean).join(' '), !saved || errors.length>0);
    });
  }
  el('cast-file').onchange=e=>selectFile(e.target,null);
  el('cast-relink').onchange=e=>selectFile(e.target,el('cast-missing').value);
  function freeSpot(def) {
    const f=config.floor, step=config.step, spots=[];
    const occupied=[...live.values()].map(it=>it.row).concat([...unavailable.values()]);
    for(let i=Math.ceil(f.minX/step); i<=Math.floor(f.maxX/step); i++)
      for(let j=Math.ceil(f.minZ/step); j<=Math.floor(f.maxZ/step); j++) {
        const x=i*step,z=j*step;
        if (!furnitureAt({x,z}) && !occupied.some(row=>Math.hypot(x-row.x,z-row.z)<step*1.5))
          spots.push({x,z});
      }
    spots.sort((a,b)=> Math.hypot(a.x,a.z)-Math.hypot(b.x,b.z));
    if (!spots.length) throw Error('房间已没有合适的空位。');
    // Allow room around deployed towers when possible. Only the incoming
    // actor moves. Leave loaded transforms and manual placement unchanged.
    if(def.jp42?.group==='G10' || occupied.some(o=>defs.get(o.model)?.jp42?.group==='G10')){
      const space=spots.find(({x,z})=>
        x>=f.minX+step && x<=f.maxX-step && z>=f.minZ+step && z<=f.maxZ-step &&
        occupied.every(o=>Math.hypot(x-o.x,z-o.z)>=3*step-1e-6));
      if(space)return space;
    }
    return spots[0];
  }
  function move(changes,id=selected) {
    const it=live.get(id);
    if (!it || it.row.seatId!==null) return;
    if(it.walking?.kind==='trial')stopTrialWalkInternal(id,'placement');
    if(it.walking)return;
    const row={...it.row,...changes};
    if (Object.keys(changes).every(key=>row[key]===it.row[key])) return true;
    const conflict=actorPlacementError(row,it.row);
    if(conflict){message(conflict,true);return false;}
    onPlacementChange?.(id,{...it.row},{...row});
    it.row=row;place(it);draw();onNavigationChange?.();
    return true;
  }
  const actorLimit = el('cast-limit');
  if (actorLimit) {
    const key = 'ba-room-manual-actor-limit';
    let savedLimit = null;
    try {
      const saved = localStorage.getItem(key);
      if (['0','2','4','8'].includes(saved)) { actorLimit.value = saved; savedLimit = saved; }
    } catch { /* Browser storage can be disabled. */ }
    if (savedLimit === null) actorLimit.value = '0';
    actorLimit.onchange = () => {
      try { localStorage.setItem(key, actorLimit.value); } catch {}
      controls();
    };
  }
  async function addCatalogActor(random,catalogModelId=null,assertActive) {
    const limit = Number(actorLimit?.value);
    if (limit && live.size >= limit) throw Error('场上已有 '+live.size+' 位添加的演员。可在「演员数量设置」提高上限。');
    if (catalogModelId) {
      if (!defs.has(catalogModelId)) throw Error('图鉴中的演员已不可用，请刷新角色库后重试。');
      modelList.value=catalogModelId;
      reportModel();
    } else if(random){
      if(!randomActors.length)throw Error('角色库中暂无可选演员。');
      modelList.value=randomActors[Math.floor(Math.random()*randomActors.length)].id;
      reportModel();
    }
    const def=defs.get(modelList.value);
    if(!def)throw Error('请先选择一位演员。');
    message('正在载入'+def.name+'…',false,true);
    const id=createLocalId();
    try{
      await add({id,model:def.id,clipIndex:null,time:0,playing:true,yaw:0,...freeSpot(def)},assertActive);
    }catch(error){throw Error(def.name+'入场失败，可重试或换一人。'+error.message);}
    onLayoutEdit?.();
    requestTick();message(def.name+'已入场。');
    return id;
  }
  function enterActor(random, catalogModelId=null){
    return action(()=>addCatalogActor(random,catalogModelId));
  }
  el('cast-add').onclick=()=>enterActor(false);
  el('first-random').onclick=()=>enterActor(true);
  // Public programmatic path used by the gallery's single-confirm action.
  // It intentionally shares the button path so limits, placement and persistence stay identical.
  const addFromCatalog = modelId => enterActor(false, modelId);
  makeMenu(el('object-empty'),async(b,bytes)=>{
    if(locked)throw Error('请等当前操作完成后再添加')
    const id=await action(async()=>{
      const file=new File([bytes],b.name+'.glb',{type:'model/gltf-binary'});
      const record=await prepareLocalModel(file);
      if(record.id!=='local:'+b.sha256)throw Error('组合文件与清单不符');
      registerLocal({...record,name:b.name},file);
      return addCatalogActor(false,record.id);
    },{},true);
    if(!id||!live.has(id))throw Error('演员未能入场，请检查人数限制或稍后再试。')
    select(id);el('camera-focus').click()
  });
  async function resolve48(){
    const file=new File([await master48()],title48+'.glb',{type:'model/gltf-binary'});
    const record=await prepareLocalModel(file);
    if(record.id!==local48 || record.summary.matchedBones!==19)throw Error('组合底模核验失败。');
    registerLocal({...record,name:title48},file);
  }
  function fixture48(ref,active=true){
    const it=live.get(ref?.id);
    assert48(it?.row.model===local48?it:null,ref,it?.row.id);
    if(active && it.row.id!==selected)throw Error('选中演员已改变。');
    return it;
  }
  window.comboScene48=Object.freeze({
    inspect:()=>({scene:'cafe',busy:locked,actors:[...live.values()].flatMap((it,i)=>{
      if(it.row.model!==local48)return [];
      const t=appearanceTarget(it);
      return [{...ref48(it,it.row.id,i,t?.root,it.row.hiddenParts48,it.row.id===selected,
        it.row.seatId?'家具互动':it.motion?.clip?.name||it.actor.clips.find(c=>c.index===it.row.clipIndex)?.name),
        borrowed:!it.row.seatId&&!!it.motion,seat:it.row.seatId,source:it.row.seatId?null:it.row.motionSource}];
    })}),
    add:()=>action(async()=>{await resolve48();return addCatalogActor(false,local48);},{},true),
    select:ref=>{if(locked)throw Error('请等待咖啡厅就绪。');select(fixture48(ref,false).row.id);},
    set:(ref,keys)=>action(()=>{
      const it=fixture48(ref);
      change48(it.row,appearanceTarget(it)?.root,keys);
      onLayoutEdit?.();scene.queueRender();requestTick();
    },{actorId:ref.id},true),
    own:(ref,name)=>action(async()=>{
      const it=fixture48(ref),clip=it.actor.clips.find(c=>c.name===name);
      if(!clip)throw Error('没有这个本人片段。');
      if(it.row.seatId!==null)throw Error('请先离席。');
      await onManualActor?.(it.row.id);
      fixture48(ref);
      await playClip(it.row.id,local48,clip.index);onLayoutEdit?.();
    },{actorId:ref.id},true),
    focus:ref=>{fixture48(ref);el('camera-focus').click();}
  });
  list.onchange=()=>select(list.value||null);
  clips.onchange=async()=>{
    const it=live.get(selected);
    const index=Number(clips.value);
    if (!(await manualActor(it))) return;
    return changeMotion(it.row.id,()=>playClip(it.row.id,it.row.model,index));
  };
  el('cast-toggle').onclick=async()=>{
    const it=live.get(selected);
    if (!(await manualActor(it))) return;
    const end=nativeEnd(it);
    if (!it.row.playing && end!==null && it.row.time>=end) {
      await playClip(it.row.id,it.row.model,it.row.clipIndex);
      return;
    }
    it.row.playing=!it.row.playing;
    if(it.row.playing)onActorResumed?.(it.row.id);
    else onActorPaused?.(it.row.id);
    it.savedMotion=null;
    motionChanged();
  };
  el('cast-remove').onclick=async()=>{
    const id=selected;
    if(!id)return;
    await action(async()=>{
      const it=live.get(id);
      if(!it)return;
      cancelTrialFor(id,'remove');
      await onActorLeaving(it.row);
      fittingPanel?.drop(id);
      it.motion?.dispose();it.actor.dispose();it.world.removeFromParent();live.delete(id);
      onLayoutEdit?.();
      select(live.keys().next().value??null);
      scene.queueRender();message(it.actor.name+'已移出咖啡厅。');onNavigationChange?.();
    },{actorId:id});
    if(!live.has(id))(live.size?el('object-select'):el('open-actors')).focus({preventScroll:true});
  };
  el('cast-rotate').onclick=()=>move({yaw:(live.get(selected).row.yaw+90)%360});
  el('cast-focus').onclick=()=>{
    const it=live.get(selected);
    if(!it || it.row.seatId!==null) return;
    const head=visibleActor(it).head;
    const height=head ? Math.abs(it.world.worldToLocal(head.getWorldPosition(head.position.clone())).y) : .8;
    const h=Math.max(.45,Math.min(2.6,height))*(it.row.scale??1);
    rememberCamera?.();
    const orbit=stage.getCameraOrbit();
    let target={x:it.row.x,y:(it.row.y??0)+h*(it.row.sy??1)*.58,z:it.row.z},radius=3.2*h;
    // Machines have no reliable head height. Frame the current pose above the floor.
    if(defs.get(it.row.model)?.jp42?.group){
      const box=measureFootprint(visibleActor(it).root,it.world);
      if(box){
        const corners=[],row=visibleRow(it);
        for(const x of [box.minX,box.maxX])for(const y of [box.minY,box.maxY])for(const z of [box.minZ,box.maxZ]){
          const point=placedPoint(row,x,y,z);
          point.y=Math.max(0,point.y);
          corners.push(point);
        }
        const mid=axis=>corners.reduce((sum,p)=>sum+p[axis],0)/corners.length;
        target={x:mid('x'),y:mid('y'),z:mid('z')};
        const vf=Math.tan((stage.getFieldOfView()||30)*Math.PI/360);
        const hf=vf*Math.max(1,stage.clientWidth)/Math.max(1,stage.clientHeight);
        const s=Math.sin(orbit.theta),c=Math.cos(orbit.theta),tilt=17*Math.PI/180;
        radius=Math.max(.5,...corners.map(p=>{
          const x=p.x-target.x,y=p.y-target.y,z=p.z-target.z,depth=x*s+z*c;
          const up=y*Math.cos(tilt)-depth*Math.sin(tilt);
          return depth*Math.cos(tilt)+y*Math.sin(tilt)+1.12*Math.max(Math.abs(x*c-z*s)/hf,Math.abs(up)/vf);
        }));
      }
    }
    stage.cameraTarget=target.x+'m '+((config.floorY??0)+target.y)+'m '+target.z+'m';
    stage.cameraOrbit=orbit.theta+'rad 73deg '+radius+'m';stage.jumpCameraToGoal();
    if(matchMedia('(max-width:720px)').matches)stage.scrollIntoView({block:'center',behavior:'instant'});
    message('已切到演员特写，可用「恢复上一机位」返回。');
  };
  window.addEventListener('ani002:global-applied',({detail})=>{
    borrowOptions=motionBorrowOptions({...borrowOptions,...detail});
    let changed=false;
    stopTrialAny('experiment-change');
    for (const [id,it] of live) {
      if (!it.motion?.experimental) continue;
      if (borrowOptions.extremeBorrow) changed=it.motion.updateBorrow(borrowOptions,it.row.time)||changed;
      else {
        const intent={motionSource:it.row.motionSource,clipIndex:it.row.clipIndex,time:it.row.time,
          playing:it.row.playing,ownClipIndex:it.row.ownClipIndex,ownTime:it.row.ownTime};
        changed=stopBorrow(id,{intent,reason:'实验开关关闭，借演已回退为本人动作。'})||changed;
      }
    }
    if (changed) controls();
    const pending=[...live.values()].filter(it=>it.borrowDowngraded&&it.borrowIntent).length;
    if (borrowOptions.extremeBorrow && pending)
      message('实验已开启；有 '+pending+' 位演员的借演仍为回退状态，原选择已保留但不会自动复活，可重新选择动作来源或重载原存档恢复借演。',false);
  });
  controls(true);
  return {
    controls, move, select, stopBorrow, actorFootprint, replaceActor, addFromCatalog, toggleVehicleVisibility, vehicleVisibility,
    addActor:(modelId,assertActive)=>addCatalogActor(false,modelId,assertActive), readSource, playClip, seekActor,
    pivot(id) {
      if(!live.has(id))return null;
      const box=actorFootprint(id);
      return box?centerOf(box):{x:0,y:.4,z:0};
    },
    row:id=>live.has(id) ? {...visibleRow(live.get(id))} : undefined,
    actorName:id=>live.get(id)?.actor.name ?? null,
    actorAppearance(id) {
      const target=appearanceTarget(live.get(id));
      return (target && fittingPanel?.appearance(target)) ?? {state:'unknown',head:null,body:null};
    },
    playback(id) {
      const it=live.get(id);
      if(!it)return null;
      const temporary=it.walking??it.waiting;
      const clip=temporary?.clip??it.motion?.clip??it.actor.clips.find(c=>c.index===it.row.clipIndex);
      const time=temporary?.time??it.row.time, duration=clip?.duration??0;
      const localTime=!temporary && nativeEnd(it)!==null ? Math.min(time,duration)
        : duration>0 ? time%duration : time;
      return {clip:clip?.name??'',labelZh:clip ? clipDisplayLabel(clip) : undefined,time,duration,localTime,
        walkReady:!temporary && !it.motion && it.row.seatId===null && it.row.playing &&
          !!clip && (clip.index===it.actor.gaitIndex || clip.index===it.actor.nativeRig?.wander?.index ||
          /(?:^|[_. -])idle(?:[_. -]?\d+)?$/i.test(clip.name)),
        idle:it.row.seatId===null && !it.walking && Boolean(it.waiting?it.waiting.clip:it.row.playing) &&
          /(?:^|_)idle(?:$|_)/i.test(clip?.name??''),
        source:!temporary && it.motion?defs.get(it.row.motionSource)?.name:null,
        walkKind:it.walking?.kind, waiting:Boolean(it.waiting),
        ...(temporary?{temporaryClipIndex:temporary.clip?.index??null}:{}),
        experimental:Boolean(!temporary && it.motion?.experimental), mapped:it.motion?.mapped,
        jointOrderMapped:it.motion?.jointOrderMapped, jointOrderReason:it.motion?.jointOrderReason,
        jointOrderBorrowMode:it.motion?.jointOrderBorrowMode,

        state:it.walking?(it.walking.kind==='seat'?'走向席位':it.walking.kind==='trial'?'试走预览':'随机走动'):it.waiting?'等座待机':it.row.playing?'播放中':'个人已暂停'};
    },
    performance(id) {
      const it=live.get(id);
      return it?.motion ? {sourceName:defs.get(it.row.motionSource)?.name,clipName:it.motion.clip.name} : null;
    },
    sceneRoots:()=>[...live.values()].filter(it=>it.row.seatId===null)
      .map(it=>({id:it.row.id,root:visibleActor(it).root})),
    canWalk(id, {allowNativeIdle=false}={}) {
      const it=live.get(id);
      return Boolean(it?.row.seatId===null && levelOnFloor(it.row) && !it.walking && availableWalkClip(it,allowNativeIdle));
    },
    supportsWandering(id) {
      const it=live.get(id);
      return Boolean(it && availableWalkClip(it,true));
    },
    wanderProfile(id) {
      return live.get(id)?.actor.nativeRig?.wander ?? null;
    },
    startSeatWait(id) {
      const it=live.get(id);
      if (!it || it.row.seatId!==null || it.walking) throw Error('需要一位在场空闲的演员才能等座。');
      if (it.waiting) return it.waiting.clip?.name ?? null;
      walkClip(it);
      const clip=idleNames.map(name=>playableClip(it,name)).find(Boolean) ?? null;
      if (clip) switchClip(it,clip.index,0);
      else if (it.motion) switchClip(it,it.row.ownClipIndex,it.row.ownTime);
      // 等座的动作和时钟只影响当下的姿势，原片进度仍保留在 row 中。
      it.waiting={clip,time:0};
      controls();scene.queueRender();requestTick();
      return clip?.name ?? null;
    },
    endSeatWait(id) {
      const it=live.get(id);
      if (!it || !clearSeatWait(it)) return false;
      controls();scene.queueRender();requestTick();
      return true;
    },
    trialWalkInfo,
    trialWalkStart(id){
      const info=trialWalkInfo(id);if(!info.available)throw Error(info.reason||'当前不能试走。');
      const it=live.get(id);if(it.walking?.kind==='trial')return info;
      stopTrialAny('other');it.waiting=null;
      it.walking={kind:'trial',trialMode:'inplace',clip:it.motion.clip,time:it.row.time||0,phase:it.row.time||0,pose:null,nativeIdle:false,borrow:true};
      controls();scene.queueRender();requestTick();return {...info,active:true,started:true};
    },
    trialWalkSetMode(id,mode){const it=live.get(id);if(it?.walking?.kind==='trial')it.walking.trialMode=mode==='line'?'line':'inplace';},
    trialWalkStop(id=selected,reason='stopped'){return stopTrialWalkInternal(id,reason);},
    trialWalkActive(id){return Boolean(live.get(id)?.walking?.kind==='trial');},
    startWalk(id, {kind='seat'}={}) {
      const it=live.get(id);
      if(it?.walking?.kind==='trial')stopTrialWalkInternal(id,'walk');
      if (!it || it.row.seatId!==null || it.walking) throw Error('需要一位在场空闲的演员才能开始走路。');
      const clip=walkClip(it,kind==='wander');
      const nativeIdle=!!it.actor.nativeRig?.wander;
      const phase=nativeIdle && clip.index===it.row.clipIndex ? it.row.time : 0;
      switchClip(it,clip.index,phase);
      // The saved row retains the actor's chosen clip, play state and free position.
      it.waiting=null;
      it.walking={kind,clip,time:phase,phase,pose:null,nativeIdle};
      controls();scene.queueRender();
      return {...clip};
    },
    walkPose(id, {x,z,yaw}, elapsed, step=null) {
      const it=live.get(id);
      if (!it?.walking) throw Error('该演员没有正在进行的步行。');
      if (![x,z,yaw,elapsed].every(Number.isFinite) || elapsed<0) throw Error('步行位置或时间无效。');
      const pose={x,z,yaw:((yaw%360)+360)%360};
      it.actor.sample(it.walking.phase+elapsed, it.walking.kind==='wander' ? step : null);
      fittingPanel?.tick?.();
      it.walking.pose=pose;
      it.walking.time=it.walking.phase+elapsed;
      place(it,{...it.row,...pose});
      draw();
    },
    finishWalk(id, arrival=null) {
      const it=live.get(id);
      if (!it?.walking) return false;
      const yaw=arrival ? ((arrival.yaw%360)+360)%360 : 0;
      const validArrival=arrival && Number.isFinite(arrival.x) && Number.isFinite(arrival.z)
        && Number.isFinite(arrival.yaw);
      const {nativeIdle,clip,time}=it.walking;
      it.walking=null;
      if (nativeIdle && clip.index===it.row.clipIndex) it.row.time=time;
      if (validArrival) Object.assign(it.row,{x:arrival.x,z:arrival.z,yaw});
      try {
        if (it.row.seatId===null) refreshMotion(it);
      } finally {
        place(it);
        controls();draw();
      }
      if (it.row.seatId===null && it.row.playing) requestTick();
      if (arrival && !validArrival) throw Error('入席前的落点或朝向无效，演员已返回原位。');
      return true;
    },
    setSeat(id, seatId=null) {
      const it=live.get(id);
      if (!it) return false;
      if(it.walking?.kind==='trial')stopTrialWalkInternal(id,'seat');
      if (seatId!==null && liveHasSeat(seatId,id) && !canShareSeat?.(seatId,id)) throw Error('该席位已有演员。');
      if (it.row.seatId===seatId) {followAppearance(it);return true;}
      // The free clock and its play preference stay on the actor even across a save/reload.
      if (seatId===null && !it.walking) refreshMotion(it);
      it.waiting=null;
      it.row.seatId=seatId;
      it.world.visible=seatId===null;
      followAppearance(it);
      controls();draw();scene.queueRender();
      if (seatId===null) requestTick();
      onNavigationChange?.();
      return true;
    },
    seatCandidate(id) {
      const it=live.get(id), def=it && defs.get(it.row.model);
      if (!it || !def) return null;
      return {id:def.id,name:def.name,summary:def.summary,sourceName:def.sourceName,url:def.url??null,library:Boolean(def.library),sessionFile:def.sessionFile??null};
    },
    choices:()=>[...live.values()].map((it,index)=>({id:it.row.id,name:(index+1)+' · '+it.actor.name+(fittingPanel?.suffix(String(it.row.id),String(it.row.model||'').replace(/^r11:/,''))||''),seatId:it.row.seatId})),
    deselect(){if(selected!==null){stopTrialAny('deselect');selected=null;controls();}},
    current:()=>live.has(selected) ? visibleRow(live.get(selected)) : undefined,
    rows:()=>[...live.values()].filter(it=>it.row.seatId===null).map(it=>({...visibleRow(it)})),
    save:()=>[...live.values()].map(it=>{
      const {row:{seatId,...saved}}=it;
      if (it.motion) return {...saved,motionSource:it.row.motionSource,clipIndex:it.row.clipIndex,time:it.row.time,
        ownClipIndex:it.row.ownClipIndex,ownTime:it.row.ownTime??0};
      const own={...saved,motionSource:saved.model};
      delete own.ownClipIndex; delete own.ownTime;
      return own;
    }).concat([...unavailable.values()]),
    downgraded:()=>[...live.values()].filter(it=>it.borrowDowngraded&&it.borrowIntent).map(it=>({
      id:it.row.id,name:it.actor.name,model:it.row.model,modelName:it.row.modelName??null,
      actualSource:it.row.motionSource,actualClipIndex:it.row.clipIndex,intent:{...it.borrowIntent}
    })),
    missing:()=>[...unavailable.values()].map(row=>({...row})),
    async restore(rows) {
      const failures=[];
      try { for(const def of await listLocalModels()) registerLocal(def); }
      catch { failures.push('浏览器暂时无法读取本机模型缓存'); }
      for(const model of new Set(rows.flatMap(row=>[row.model,row.motionSource]))){
        if(!model?.startsWith('local:')||model===local48||defs.has(model))continue
        try{
          const key=model.slice(6),item=known(key)||await recover60(key);
          if(!item)continue;
          const file=new File([await loadBuilt(item)],item.name+'.glb',{type:'model/gltf-binary'});
          const record=await prepareLocalModel(file);
          if(record.id!==model)throw Error('组合文件与存档不符。');
          registerLocal({...record,name:item.name},file);
        }catch(e){failures.push(e.message)}
      }
      if(rows.some(r=>r.model===local48||r.motionSource===local48)){
        try{await resolve48();}catch(e){failures.push(e.message);}
      }
      for(const row of rows) {
        try {
          if('hiddenParts48' in row){
            if(row.model!==local48)throw Error('外观与模型不匹配。');
            row.hiddenParts48=keys48(row.hiddenParts48);
          }
          const warning=await add(row);
          if (warning) failures.push(warning);
        }
        catch(error){unavailable.set(row.id,row);failures.push(error.message);}
      }
      showMissing();
      return failures;
    },
    hasPlaying:()=>[...live.values()].some(canPlay),
    advance(delta) {
      for(const it of live.values()) {
        if(it.walking?.kind==='trial')continue;
        if (!canPlay(it)) continue;
        const clock=it.waiting ?? it.row;
        const end=it.waiting ? null : nativeEnd(it);
        const next=end===null ? clock.time+delta : Math.min(clock.time+delta,end);
        if (!it.motion || it.waiting) it.actor.sample(next);
        else {
          try { it.motion.sample(next); }
          catch (error) {
            const intent={motionSource:it.row.motionSource,clipIndex:it.row.clipIndex,time:it.row.time,
              playing:it.row.playing,ownClipIndex:it.row.ownClipIndex,ownTime:it.row.ownTime};
            stopBorrow(it.row.id,{intent,reason:error.message});
            message(it.actor.name+' 已回到本人动作。'+error.message,true);
            continue;
          }
        }
        clock.time=next;
        if (end!==null && next>=end) {
          it.row.playing=false;
          controls();
        }
      }
    },
    // Called after the furniture and the free actors have both sampled this frame.
    fitting:fittingPanel,
    syncAppearance:()=>{
      fittingPanel?.tick();
      for(const it of live.values())if(it.row.model===local48 && it.row.hiddenParts48?.length)
        apply48(appearanceTarget(it)?.root,it.row.hiddenParts48);
    },
    hasAppearance:()=>Boolean(fittingPanel?.hasChanges()),
    inspect:()=>[...live.values()].map(it=>({...visibleRow(it),seatId:it.row.seatId??null,
      downgraded:Boolean(it.borrowDowngraded),intent:it.borrowIntent?{...it.borrowIntent}:null,
      outfit:fittingPanel?.inspect(String(it.row.id),appearanceTarget(it)?.root)??null,
      walking:it.walking ? {kind:it.walking.kind,clipIndex:it.walking.clip.index,time:it.walking.time,...(it.walking.kind==='trial'?{trialMode:it.walking.trialMode||'inplace',pose:it.walking.pose?{x:it.walking.pose.x,z:it.walking.pose.z,yaw:it.walking.pose.yaw}:null}:{})} : null,
      waiting:it.waiting ? {clipIndex:it.waiting.clip?.index ?? null,time:it.waiting.time} : null,
      details:visibleActor(it).inspect()})),
    modelChoices:()=>[...modelList.options].map(option=>defs.get(option.value)).filter(Boolean),
    refreshModels,
  };
}

