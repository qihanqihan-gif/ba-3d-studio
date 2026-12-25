import {previewText} from '/shared/preview43.js';
import {slowLoadMs} from '/shared/load-progress.js';
import {frameVehicle} from "./vehicle-view.js";
import {MotionPlayer} from "./engine.js";
import {createFittingPanel} from '/shared/fitting-stage.js';
let studioFitting;
import {clipDisplayLabel, motionLabel, motionClipSourceName, motionClipIndex, loadExSkillLabels, exSkillLabel} from "./motion-labels.js";
import {setupGallery,describeForm} from "./gallery.js";
import {renderPickerCategories, wirePickerDialog} from "/shared/asset-picker.js";
import {setupInteractions} from "./interactions.js";
import {motionBorrowOptions,jointOrderModeLabel} from "/global-settings.js";
import {createStageLighting,mountStageLightingPanel} from "/stage-lighting.js";

let borrowOptions=motionBorrowOptions();
window.addEventListener('ani002:global-applied',({detail})=>{
  borrowOptions=motionBorrowOptions({...borrowOptions,...detail});
  if (!active || !player) return;
  if (!borrowOptions.extremeBorrow) {
    if (player.session?.experimental) restoreOwnMotion();
    return;
  }
  if (player.setJointOrderBorrowOptions(borrowOptions.jointOrderBorrowMode,borrowOptions.jointOrderBorrowStrength)) {
    byId("binding").textContent=experimentalStatus(player.inspect());
    refreshExport();
  }
});

const byId = id => document.getElementById(id);
const stage = byId("stage");
const modelLoading = byId("modelLoading");
const loadBar = modelLoading.querySelector("progress");
const loadNumber = modelLoading.querySelector("span");
const targetMenu = byId("target");
const donorMenu = byId("donor");
const range = byId("time");
const gallery = setupGallery(targetMenu,donorMenu,id=>studioFitting?.suffix(id,id)||"");
const kinds = {cafe:"家具动作", jointVictory:"联合胜利"};
const studioParams = new URLSearchParams(location.search);
const emptyStudio = studioParams.get("empty") === "1"; let flow62=null;
const studioDemo = new Map([
  ["ensemble",{actor:"g85SWqBPjk8NzICm",donor:"g85SWqBPjk8NzICm",group:"1"}],
  ["export",{actor:"Aj5e1umXFG0vrkh1",donor:"nnQ2BY2S7F1TDCu3"}],
]).get(studioParams.get("demo"));
const hubAttempt = studioParams.get("hubAttempt");
const randomActor = byId("randomActor"), retryActor = byId("retryActor");
let player, actors = [], donor, target, clip, epoch = 0, active = false;
let jp42InitialConsumed = false;
let ensemble;
const exportModelButton = byId("exportModel");
const ownMotionButton = byId("studio-own-motion");
ownMotionButton.addEventListener("click", restoreOwnMotion);
let victoryGroups = [];
let refreshSerial = 0, nextPlayback = {playing:true, time:0};
let catalogRevision = 0, requestedCatalogRevision = 0;
let checkingStudioActor = false, lastPlayable = null;
const recentOwnMotion = new Map();
const rejectedStudioActors = new Set();
const alternateOutfitActors = new Set();
const resumeKey = "ani002-r2659-resume-"+(studioParams.get("jp42")||studioParams.get("demo")||"local");
function readResume() { if (studioDemo || emptyStudio) return {}; try { return JSON.parse(sessionStorage.getItem(resumeKey) || "null") || {}; } catch { return {}; } }
function saveResume(extra = {}) { if(emptyStudio)return;
  if (studioDemo) return;
  try {
    const next = {...readResume(), ...extra, updatedAt:Date.now()};
    const selected = actors.find(a => a.id === next.target);
    const source = actors.find(a => a.id === next.donor);
    for(const [tag,entry,id] of [["jp42",selected,next.target],["jp42Source",source,next.donor]]){
      if (entry?.jp42) {
        const {key,group,revision}=entry.jp42;
        next[tag]={key,group,revision};
      } else if (String(id || "").startsWith("jp42_")) return;
      else delete next[tag];
    }
    sessionStorage.setItem(resumeKey, JSON.stringify(next));
  } catch {}
}
let voicePending = false, voiceMotionKey = null;
function stopStudioVoice() { voicePending = false; voiceMotionKey = null; stage.dispatchEvent(new CustomEvent("studio:voice-stop")); }
function requestStudioVoice() {
  voicePending = true;
  voiceMotionKey = null;
  stage.dispatchEvent(new CustomEvent("studio:voice-intent"));
}
function emitStudioVoiceIfReady(state) {
  if (!voicePending || document.hidden || !state?.playing || !clip?.ready || !target?.id) return;
  const key = `${target.id}:${keyOf(clip)}`;
  if (voiceMotionKey !== key) {
    voiceMotionKey = key;
    stage.dispatchEvent(new CustomEvent("studio:motion-start", {detail:{model:target.id, motion:clip.name}}));
  }
  voicePending = false;
}
const outfitToggle = byId("alternateOutfit");
const equipmentToggle = byId("showUnusedEquipment");
const propToggle = byId("hideMotionProps");
const propChoices = byId("motion-prop-choices");
const propPicker = byId("motion-prop-picker");
function clearPropPicker() {
  if (!propToggle) return;
  propToggle.checked = propToggle.indeterminate = false;
  propToggle.disabled = propToggle.parentElement.hidden = true;
  propPicker.open = false;
  propPicker.hidden = true;
  byId("motion-prop-note").hidden = true;
  propChoices.replaceChildren();
}
function syncPropPicker(state) {
  propToggle.checked = state.hidden;
  propToggle.indeterminate = state.hiddenCount > 0 && !state.hidden;
  byId("motion-prop-note").hidden = state.hiddenCount === 0;
  byId("motion-prop-count").textContent = "分组隐藏 · "+state.hiddenCount+" / "+state.groups.length;
  for (const box of propChoices.querySelectorAll("input"))
    box.checked = state.groups[Number(box.value)].hidden;
}
function buildPropPicker(state) {
  if (!propToggle || !state?.available) return;
  propToggle.disabled = propToggle.parentElement.hidden = false;
  propPicker.hidden = state.groups.length < 2;
  if (!propPicker.hidden) for (const group of state.groups) {
    const label = document.createElement("label"), box = document.createElement("input");
    box.type = "checkbox";
    box.value = String(group.id);
    label.className = "scope";
    label.append(box, document.createTextNode((group.id+1)+" · "+group.name));
    propChoices.append(label);
  }
  syncPropPicker(state);
}
const scenes = setupInteractions(() => target, () => {
  if (!active || !player.inspect().playing) return false;
  player.pause();
  transport();
  return true;
}, () => { if (active) {player.play(); transport();} }, (key) => {
  if (!ensemble) return false;
  void ensemble.mount(key);
  return true;
});

function title(actor) {
  const label=actor?.label || actor?.sourceName || "—";
  return actor?.jp42?.source58 ? label.replace(" · 关卡原件"," · 关卡") : label;
}
function renderIdentities() {
  const actorButton = byId("identity-target"), donorButton = byId("identity-donor");
  const appearance = target ? studioFitting?.suffix(target.id,target.id)||"" : "";
  actorButton.toggleAttribute("data-dressed",!!appearance);
  actorButton.querySelector("strong").textContent = target ? title(target)+appearance : "选择角色";
  actorButton.title=actorButton.querySelector("strong").textContent;
  donorButton.querySelector("strong").textContent = donor ? title(donor) : "本人";
  byId("identity-voice").textContent = title(target);
  const badge = byId("actorAppearance");
  const head = studioFitting?.headSource(target?.id);
  badge.textContent = head && head!==target.id ? appearance.replace(/^\s*·\s*/, "") : "";
  badge.hidden = !badge.textContent;
  badge.title = badge.textContent;
  actorButton.disabled = targetMenu.disabled;
  donorButton.disabled = donorMenu.disabled;
  byId("identity-swap").disabled = !target?.ready || !donor?.ready || target.id === donor.id;
  refreshExport();
}
const exportDialog=byId("glb-export-dialog");
let exporting=false;
function refreshExport() {
  const forcedBorrow=Boolean(active && player?.session?.ordinal);
  ownMotionButton.hidden = !forcedBorrow;
  const canExport=active && !!player?.session?.duration && !!target?.ready && !!clip?.ready &&
    !forcedBorrow && !checkingStudioActor && !ensemble?.controlled() && !studioFitting?.hasChanges();
  exportModelButton.disabled=exporting || !canExport;
  const fitted=studioFitting?.hasChanges();
  byId('fit-export-note').hidden=!fitted;
  exportModelButton.textContent=fitted?'恢复原套后可导出（不含换身）':'导出模型＋动作';
  exportModelButton.title=fitted?'试穿仅限本场。请先恢复原套再导出模型。':'保存出镜角色与当前动作，可在 Blender 中打开';
}
exportModelButton.addEventListener("click",async()=>{
  if(exportModelButton.disabled) return;
  const session=player.session, serial=epoch, startTime=session.time, auxiliaryTime=session.auxiliaryTime;
  const resume=session.playing;
  const recipe={actor:target.id,donor:donor.id,clip:clip.name,name:title(target)+" · "+title(donor)+" · "+clip.name};
  const url=player.inspect().loadedModel.url || target.url;
  const current=()=>exportDialog.open && epoch===serial && session===player.session && hubVisible;
  exporting=true;
  player.pause();
  refreshExport();
  byId("glb-export-progress").value=0;
  const status=byId("glb-export-status");
  status.textContent="";
  exportDialog.showModal();
  try {
    const {bakeStudioGlb}=await import("./studio-export.js");
    const result=await bakeStudioGlb({player,url,...recipe,stillCurrent:current,
      progress:v=>{byId("glb-export-progress").value=v;}});
    if(!current()) throw new DOMException("导出已取消","AbortError");
    const link=document.createElement("a");
    const blobUrl=URL.createObjectURL(result.blob);
    link.href=blobUrl;
    link.download=(recipe.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,"_").slice(0,155) || "角色动作")+".glb";
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(blobUrl),60000);
    status.textContent=result.warnings.length?"已导出身体与动作。"+result.warnings.join("；"):"已导出模型和当前动作";
  } catch(error) {
    status.textContent=error.name==="AbortError"?"已取消导出":"导出失败 · "+error.message;
  } finally {
    if(exportDialog.open)exportDialog.close();
    if(session===player.session && serial===epoch){
      player._pose(startTime,auxiliaryTime);
      if(resume && hubVisible && !document.hidden)player.play();
    }
    exporting=false;refreshExport();transport();
  }
});
exportDialog.querySelector("button").onclick=()=>exportDialog.close();
byId("identity-target").onclick = event => gallery.open(targetMenu, event.currentTarget);
byId("identity-donor").onclick = event => gallery.open(donorMenu, event.currentTarget);
byId("identity-swap").onclick = () => {
  if (!target?.ready || !donor?.ready || target.id === donor.id) return;
  stopStudioVoice();
  const preference = {playing:playbackState().playing, time:0};
  const nextTarget = donor.id, nextDonor = target.id;
  byId("query").value = "";
  saveResume({target:nextTarget, donor:nextDonor, clip:null, ...preference});
  if (emptyStudio) return selectStudio(nextTarget, nextDonor, preference);
  fillSelectors(nextTarget, nextDonor);
  clip = selectPreferred(donor.clips, null);
  drawClips();
  perform(preference);
};
function keyOf(item) {
  if(item.jp42Id) return JSON.stringify(["jp42",item.jp42Id]);
  if (item.kind === "supplemental") return JSON.stringify([item.kind, item.sourceKey, item.sourceIndex, item.name]);
  if (item.kind === "cafe") return JSON.stringify([item.kind, item.name, item.sourceName]);
  return JSON.stringify([item.kind, item.index ?? null, item.name]);
}
let exLabelsRequested = false;
function clipTitle(item) {
  if (item.framing==="vehicle" && item.sourceLabel && item.sourceName) {
    const action = item.sourceName.replace(/^(?:SM|CH)\d+_/i, "");
    return item.sourceLabel + " · " + (motionLabel(action) || action);
  }
  const rawLabel = item.labelZh || item.label;
  let name = rawLabel ? clipDisplayLabel(item) : motionLabel(item.name);
  if (!name && item.kind === "supplemental" && item.sourceName && item.sourceLabel) {
    name = `附加包 · ${motionLabel(item.sourceName) || item.sourceName}（${item.sourceLabel}）`;
  }
  const category = name || motionLabel(motionClipSourceName(item)) || item.name;
  const skill = exSkillLabel(item, donor?.id);
  return skill ? skill.name + " · " + category : category;
}
let noticeTimer;
function message(text, loading = false) {
  const box = byId("notice");
  byId("noticeText").textContent = text;
  clearTimeout(noticeTimer);
  // Hidden on the parent only. The transport still sees an in-flight load.
  box.hidden = !text || loading;
  if (flow62?.visible() && (loading || text?.endsWith("…"))) box.hidden=true;
  if (text && loading && !flow62?.visible()) noticeTimer=setTimeout(()=>{box.hidden=false;},slowLoadMs);
  modelLoading.hidden = !loading;
  loadBar.removeAttribute("value");
  loadNumber.textContent = "";
}
function selectPreferred(clips, previous) {
  const same = previous && clips.find(c => keyOf(c) === keyOf(previous));
  const native=clips.filter(c=>c.jp42Id);
  const added=native.filter(c=>c.fieldExtra);
  if(added.length && donor?.jp42?.batch52) return same || added.find(c=>c.name.endsWith('_Pondering')) || added.find(c=>c.name.endsWith('_Move_Ing')) || added[0];
  if(added.length) return same || added.find(c=>c.name.endsWith("NonWeapon_Walk_Ing")) || added[0];
  const initial=(donor?.jp42?.trial46 && native.find(c=>/_(Solicit|Fishing)$/.test(c.name))) ||
    native.find(c=>(donor?.jp42?.group==="G10"? /_Appear$/ : /_Move_Ing$/).test(c.name)) ||
    native.find(c=>/_Walk_Ing$/.test(c.name)) || native.find(c=>/_Idle$/.test(c.name));
  if (initial) return same || initial;
  return same || clips.find(c => c.ready && c.name === "Cafe_Walk") || clips.find(c => c.ready)
    || clips.find(c => c.name === "Cafe_Walk") || clips.find(c => c.kind !== "cafe") || null;
}

const studentIds=['TLIEN0k1zMlHJEtl','EIEUMlYiUChFUZbp'];
const phoneMotion='c56_69ecb8faf07827c6f7e7e832';
const fieldDemos=[
  ['cloth-demo','Field_NPC_CH0173_NonWeapon','_Idle_Polish',7.36],
  ['weight-demo','Field_NPC_Sumire_Original_NonWeapon','_Run_Ing',.31],
  ['talk-demo','Field_NPC_Kirara_Original_NonWeapon','_Talking_01',2.36],
];
const legPair=['S1JlH9WZ0vb2CpX8~0d5066e3b9','local-9feb928f7de99b4c784e04ce'];
const demoIds=['local-5e85d7ac59201463b34ba135','KPPmKnFSLyzkGMv7'];
function fillSelectors(keepTarget, keepDonor, {keepLoaded = false} = {}) {
  const available = actors.filter(a => a.ready);
  byId("student-demo").hidden=!(available.some(a=>a.id===studentIds[0]) &&
    available.some(a=>a.id===studentIds[1] && a.jp42?.clips.some(c=>c.id===phoneMotion)));
  byId("borrow-demo").hidden = !demoIds.every(id=>available.some(a=>a.id===id));
  byId('travel-demo').hidden=![studentIds[0],'KPPmKnFSLyzkGMv7'].every(id=>available.some(a=>a.id===id));
  byId('weapon-demo').hidden=!studentIds.every(id=>available.some(a=>a.id===id));
  byId('leg-demo').hidden=!legPair.every(id=>available.some(a=>a.id===id));
  for(const [btn,k] of fieldDemos)byId(btn).hidden=!available.some(a=>a.jp42?.source58 && a.jp42.key===k);
  const demos=byId('studio-examples');
  const total=demos.querySelectorAll('button:not([hidden])').length;
  demos.hidden=studioParams.get('examples')!=='1' || !total;
  byId('example-count').textContent='（'+total+'）';
  const list = byId("allActors").checked ? actors : available;
  for (const menu of [targetMenu, donorMenu]) {
    const menuList = list;
    menu.replaceChildren();
    if (emptyStudio) {
      const placeholder = new Option(menu === targetMenu ? "选择出镜角色" : "与出镜角色相同", "");
      placeholder.disabled = true;
      menu.add(placeholder);
    }
    for (const actor of menuList) {
      const display = title(actor);
      const option = new Option(display + (actor.ready ? "" : " · 未就绪"), actor.id);
      describeForm(option,actor);
      option.title = actor.sourceName;
      option.dataset.label = display;
      if (actor.primaryClass) option.dataset.actorClass = actor.primaryClass;
      option.dataset.ready = String(actor.ready);
      option.dataset.aliases = (actor.aliases || []).join(" ");
      if (actor.icon) option.dataset.icon = actor.icon;
      menu.add(option);
    }
    const current = menu === targetMenu ? target : donor;
    const saved = menu === targetMenu ? keepTarget : keepDonor;
    if (keepLoaded && current && current.id === saved && !menuList.some(a => a.id === saved)) {
      const retained = new Option(title(current) + " · 已在场，来源暂不可用", saved);
      retained.disabled = true;
      menu.add(retained);
    }
    menu.disabled = !menuList.length || (menu === donorMenu && emptyStudio && !keepTarget);
  }
  if (emptyStudio) {
    targetMenu.value = keepTarget || "";
    donorMenu.value = keepDonor || "";
    if (targetMenu.selectedIndex < 0) targetMenu.value = "";
    if (donorMenu.selectedIndex < 0) donorMenu.value = "";
    randomActor.disabled = !available.length;
  } else {
    target = list.find(a => a.id === keepTarget) || available[0] || list[0];
    // Native playback remains the default when no donor was supplied. A
    // supplied donor is intentionally preserved, even for native-only actors,
    // so experimental/partial retargeting can be inspected in the studio.
    donor = list.find(a => a.id === keepDonor) || (target?.motionPolicy==='native-only' ? target
      : available.find(a => a.id !== target?.id && a.motionPolicy!=='native-only' && a.clips?.some(c => c.ready)) || target);
    if (target) targetMenu.value = target.id;
    if (donor) donorMenu.value = donor.id;
  }
  gallery.refresh();
  renderIdentities();
  renderJp42Tools();
}

const narrowInfo = matchMedia('(max-width:760px)');
function refreshInfo() {
  for (const id of ['binding','motionTitle']) {
    const el=byId(id), {short,full}=el.dataset;
    if (full && [short,full].includes(el.textContent)) el.textContent=narrowInfo.matches?short:full;
  }
}
function setInfo(id,full,short,tip='') {
  const el=byId(id);
  el.dataset.short=short;
  el.dataset.full=full;
  el.textContent=narrowInfo.matches?short:full;
  el.title=tip||full;
}
narrowInfo.addEventListener('change',refreshInfo);
function jp42Rows(group) { return actors.filter(a => a.ready && a.jp42?.group === group); }
function renderJp42Tools() {
  const box=byId("jp42-tools"), picks=byId("form-picks"), note=byId("jp42-note");
  const current=target?.jp42?.group;
  const rows = current ? jp42Rows(current) : [];
  box.hidden=!rows.length || (rows.length===1 && !target?.jp42?.note && current!=="G10");
  picks.hidden=rows.length<2;
  picks.replaceChildren(...rows.map(row=>{
    const button=document.createElement("button");
    button.type="button";
    button.dataset.id=row.id;
    button.setAttribute("aria-pressed",String(row.id===target.id));
    button.setAttribute("aria-label",title(row));
    if(row.icon){
      const img=new Image();
      img.alt="";img.onerror=()=>img.remove();img.src=row.icon;
      button.append(img);
    }
    button.append(row.jp42.form);
    button.onclick=()=>{if(row.id!==target?.id)selectForm(row);};
    return button;
  }));
  const floor=byId("tower43");
  byId("tower43-option").hidden=current!=="G10";
  note.textContent=previewText(target?.jp42,floor.checked);
  note.hidden=!note.textContent;
}
byId("tower43").onchange=()=>{
  player?.setGround43(byId("tower43").checked);
  renderJp42Tools();
  if(active && player?.session?.target?.jp42?.group==="G10")resetView(false);
};
function selectForm(next) {
  stopStudioVoice();
  const prior=active && donor?.id===target?.id && donor?.jp42?.group===next.jp42.group
    && donor.jp42.clips.find(c=>c.id===clip?.jp42Id);
  const matches=prior?.motion ? next.jp42.clips.filter(c=>c.motion===prior.motion) : [];
  const same=matches.length===1 && donor.jp42.clips.filter(c=>c.motion===prior.motion).length===1;
  const preference=same ? playbackState() : {playing:true,time:0};
  void selectStudio(next.id,next.id,preference,{previousClip:same?{jp42Id:matches[0].id}:null});
}

const motionCategories = new Map([
  ["field46", "关卡动作"], ["still46", "关卡姿势"],
  ["daily", "日常与编队"], ["combat", "战斗与移动"], ["ex", "技能与特写"],
  ["victory", "胜利与合演"], ["furniture", "家具互动"], ["minigame", "小游戏"], ["other", "其他动作"],
  ["pending", "仅登记"],
]);
let drawnDonorId, drawnClipFilter;
const clipRows = new Map();
let markedClipRow;

function victoryFor(option) {
  return option?.kind === "jointVictory" && victoryGroups.find(group =>
    group.actors?.includes(donor?.id) && (group.clips?.[donor.id] || [])
      .some(raw => raw === option.name || raw === option.sourceName));
}

// Display metadata only. Never infer a source from a generic name like Idle.
const eventClips69 = {
  "THpTs5RCYVtlBYP6": [
    "-ive aLIVE! · 乐队养成",
    {
      "NonWeapon_DessertTable": "model",
      "NonWeapon_Keyboard": "model",
      "NonWeapon_Idle": "model",
      "NonWeapon_Stretching": "supplement",
      "NonWeapon_Study": "model"
    }
  ],
  "DfbdMa9JW58M2R4S": [
    "-ive aLIVE! · 乐队养成",
    {
      "NonWeapon_Bass": "model",
      "NonWeapon_DessertTable": "model",
      "NonWeapon_Idle": "model",
      "NonWeapon_Stretching": "model",
      "NonWeapon_Study": "model"
    }
  ],
  "N6qWmNfsvdVxcfyo": [
    "-ive aLIVE! · 乐队养成",
    {
      "NonWeapon_DessertTable": "model",
      "NonWeapon_Guitar": "model",
      "NonWeapon_Idle": "model",
      "NonWeapon_Stretching": "model",
      "NonWeapon_Study": "model"
    }
  ],
  "LQBHDQ5wJFKt3alr": [
    "她们的小夜曲 · 日奈探索",
    {
      "Field_Player_Hina_Original_Cafe_Prop_Field_833_Zone06_Cat_01_End": "supplement",
      "Field_Player_Hina_Original_Cafe_Prop_Field_833_Zone06_Cat_01_Ing": "supplement",
      "Field_Cafe_833_common_bookshelf_01_Ing": "supplement",
      "Field_Player_Hina_Original_Cafe_Prop_Field_833_Zone06_Cat_01_Start": "supplement",
      "Field_Cafe_833_common_bookshelf_01_End": "supplement",
      "Field_Cafe_Field_05_piano_01": "supplement",
      "Field_Cafe_833_common_bookshelf_01_Start": "supplement"
    }
  ],
  "Z6F7qgRMLSY_SHmP": [
    "她们的小夜曲 · 日奈探索",
    {
      "Field_Cafe_field_833_common_table_04_01_Start": "supplement",
      "Field_Cafe_field_833_common_table_04_01_End": "supplement",
      "Field_Cafe_field_833_common_table_04_01_Ing": "supplement",
      "CutIn_833_Zone10_Field01_Op_Field_Player_CH0230_NonWeapon_01": "supplement"
    }
  ],
  "BWeY6QDqG8wxk--F": [
    "Code: BOX · 千年博览会探索",
    {
      "Field_GymBall_End": "supplement",
      "Field_VendingMachine2": "supplement",
      "Field_GymBall_Ing": "supplement",
      "Field_RiosBot": "supplement",
      "Field_Cabinet": "supplement",
      "Field_GymBall_Start": "supplement",
      "Field_Mike": "supplement",
      "Field_VendingMachine1": "supplement",
      "Field_SeiaBox_Walk_Ing": "supplement",
      "Field_SeiaBox_Normal_Stiff": "supplement",
      "Field_SeiaBox_Normal_Idle": "supplement"
    }
  ]
};
function motionOrigin(option) {
  if(!donor || !option) return '';
  const meta=donor.jp42;
  if(meta?.batch69 && option.jp42Id) return meta.origin69;
  const record=eventClips69[donor.id];
  if(!Array.isArray(record)) return '';
  const from=record[1][option.kind==='supplemental' ? option.sourceName : option.name];
  if(from==='model' && option.kind==='embedded') return record[0];
  if(from==='supplement' && option.sourceKey==='minigame')return record[0];
  return '';
}
function motionCategory({option, binding, victory, original}) {
  if(motionOrigin(option) && (!donor.jp42?.batch69 || ['janken','racing'].includes(donor.jp42.pack69))) return 'minigame';
  if(/^(f46|p58)_/.test(option.jp42Id) || option.fieldExtra) return option.label?.includes('（姿势）')?'still46':'field46';
  if (!option.ready && !binding?.scene && !binding?.choices?.length && !victory) return "pending";
  if (option.kind === "supplemental" && option.sourceKey === "minigame") return "minigame";
  if (option.kind === "cafe" || binding?.scene || binding?.choices?.length ||
      /(?:^|_)furniture_/i.test(original)) return "furniture";
  if (victory || option.kind === "jointVictory" || /(?:^|_)victory(?:_|$)/i.test(original)) return "victory";
  if (/(?:^|_)(?:riding_?)?(?:exs?|cutin|public|gearpublic)\d*(?:_| |$)/i.test(original)) return "ex";
  if (/(?:^|_)(?:cafe|formation|fomation|nonweapon|rearrange)(?:_| |$)/i.test(original)) return "daily";
  if (/(?:^|_)(?:attack|battleready|tactical|move|vital|reload|callsign|death|respawn|kneel|stand)\d*(?:_| |$)/i.test(original)) return "combat";
  return "other";
}

function drawMotionExtras(entries, donorChanged) {
  const previews = byId("groupPreviews");
  const linkedVictories = new Set(entries.flatMap(({victory}) => victory ? [victory.url] : []));
  const linkedScenes = new Set(entries.flatMap(({binding}) =>
    (binding?.choices || [binding?.scene]).map(scene => scene?.id)));
  const groupLinks = [];
  for (const group of victoryGroups) {
    if (!group.actors?.includes(donor?.id) || linkedVictories.has(group.url)) continue;
    linkedVictories.add(group.url);
    const link = document.createElement("a");
    link.className = "cafe-entry";
    link.href = group.url;
    link.textContent = "原班合演 · " + group.label + " · 胜利 ↗";
    link.addEventListener("click", event => {
      event.preventDefault();
      if (ensemble) void ensemble.mount(group.key);
      else openPreviewUrl(group.url, "原班合演 · " + group.label);
    });
    groupLinks.push(link);
  }
  const actorScenes = scenes.localActorScenes(donor?.id).filter(scene => !linkedScenes.has(scene.id)).map(scene => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = scene.name + " · 家具互动";
    button.setAttribute("aria-haspopup","dialog");
    button.onclick = () => scenes.open(scene);
    return button;
  });
  previews.replaceChildren(...groupLinks, ...actorScenes);
  previews.hidden = !previews.childElementCount;
  const extras = byId("motionExtras");
  extras.hidden = previews.hidden;
  if (donorChanged || extras.hidden) extras.open = false;
}

function createClipRow({option, victory, binding, scene, label, original, index, skill}) {
  if (binding?.choices?.length) {
    const detail = document.createElement("details");
    detail.className = "clip-choices";
    const summary = document.createElement("summary");
    summary.textContent = "可选演出 · " + original;
    detail.append(summary);
    for (const choice of binding.choices) {
      const open = document.createElement("button");
      open.type = "button";
      open.textContent = choice.name + (choice.href ? " · 原班 ↗" : " · 单席");
      if (!choice.href) open.setAttribute("aria-haspopup","dialog");
      open.onclick = () => scenes.open(choice);
      detail.append(open);
    }
    return detail;
  }
  const row = document.createElement("button");
  row.type = "button";
  row.dataset.key = keyOf(option);
  if (option.descriptionZh) row.title = option.descriptionZh;
  if (option.ready && Number.isInteger(option.index)) row.dataset.clipIndex = String(option.index);
  row.setAttribute("aria-pressed", String(option === clip));
  row.disabled = !option.ready && !scene && !victory;
  row.classList.toggle("pending", row.disabled);
  if ((scene && !scene.href) || victory) row.setAttribute("aria-haspopup","dialog");
  const name = document.createElement("span");
  if (label !== original) {
    const translation = document.createElement("strong");
    translation.textContent = label;
    translation.title = option.descriptionZh || (scene ? "打开家具与角色的共用时间轴"
      : skill ? "动作来源的 EX 技能名与片段用途" : "动作类别释义");
    const raw = document.createElement("span");
    raw.className = "raw-name";
    raw.textContent = original;
    name.append(translation,raw);
  } else name.textContent = original;
  const origin=motionOrigin(option);
  if(origin){
    const source=document.createElement('span');
    source.className='motion-source';
    source.textContent=origin;
    name.append(source);
  }
  const detail = document.createElement("small");
  const status = victory ? "原班合演 · 可选开始/结束"
    : scene ? (scene.href ? "打开原演 ↗" : scene.id === "tea" ? "打开三席"
    : scene.sourceWindow ? "打开游戏时间轴" : "打开互动")
    : option.ready ? Number(option.duration).toFixed(2) + " s"
    : (binding?.note || kinds[option.kind] || (donor?.ready ? "缺片段" : "未入库"));
  const caption = [index, status].filter(Boolean).join(" · ");
  detail.textContent = option === clip ? "已选 · " + caption : caption;
  clipRows.set(option, {row, detail, caption});
  if (option === clip) markedClipRow = clipRows.get(option);
  row.append(name, detail);
  if (victory) row.onclick = () => {
    const raw = (victory.clips?.[donor.id] || []).find(value => value === option.name || value === option.sourceName) || "";
    const phase = /(?:^|_)(?:end|finish)(?:_|$)/i.test(raw) ? "end" : "start";
    if (ensemble) {
      if (motionPicker.open) motionPicker.close();
      void ensemble.mount(victory.key, phase === "end" ? "loop" : "start");
      return;
    }
    const url = new URL(victory.url, location.href);
    url.searchParams.set("phase", phase);
    openPreviewUrl(url.href, "原班合演 · " + (victory.label || option.name));
  };
  return row;
}

function updateClipSelection() {
  const next = clipRows.get(clip);
  if (markedClipRow !== next) {
    if (markedClipRow) {
      markedClipRow.row.setAttribute("aria-pressed", "false");
      markedClipRow.detail.textContent = markedClipRow.caption;
    }
    if (next) {
      next.row.setAttribute("aria-pressed", "true");
      next.detail.textContent = "已选 · " + next.caption;
    }
    markedClipRow = next;
  }
  byId("motionSummary").textContent = clip ? clipTitle(clip) : donor ? "选择动作" : "先选择角色";
  byId("motionSummary").title = clip?.descriptionZh || "";
  const origin=motionOrigin(clip),note=byId('motion-origin');
  note.textContent=origin;
  note.hidden=!origin;
}

function drawClips() {
  const list = byId("clips");
  const menu = byId("motionCategory");
  const query = byId("query").value.trim().toLowerCase();
  const all = donor?.clips || [];
  const donorChanged = drawnDonorId !== donor?.id;
  drawnDonorId = donor?.id;
  if (!exLabelsRequested && all.some(item => item.ready && /exs/i.test(item.name))) {
    exLabelsRequested = true;
    loadExSkillLabels().then(() => { drawClips(); if (active) transport(); });
  }
  const groups = new Map([...motionCategories.keys()].map(category => [category, []]));
  const entries = all.map(option => {
    const victory = victoryFor(option);
    const binding = scenes.forClip(donor?.id, option);
    const scene = binding?.scene;
    const label = scene ? scene.name + " · " + (scene.type === "native" || scene.id === "tea" ? "原班演出" : "家具互动")
      : clipTitle(option);
    const original = motionClipSourceName(option);
    const index = motionClipIndex(option);
    const skill = exSkillLabel(option, donor?.id);
    const entry = {option, victory, binding, scene, label, original, index, skill};
    groups.get(motionCategory(entry)).push(entry);
    return entry;
  });
  drawMotionExtras(entries, donorChanged);
  const categories = [...groups].filter(([, items]) => items.length);
  const categorized = categories.length > 1;
  const oldCategory = donorChanged ? "" : menu.dataset.value;
  const category = categorized && groups.get(oldCategory)?.length ? oldCategory : "";
  menu.dataset.value = category;
  renderPickerCategories(menu,[["","全部动作 · " + all.length], ...categories.map(([key, items]) =>
    [key, motionCategories.get(key) + " · " + items.length])],category,value => {
    menu.dataset.value = value;
    drawClips();
  });
  const filter = JSON.stringify([donor?.id, category, query]);
  const scrollTop = drawnClipFilter === filter ? list.scrollTop : 0;
  drawnClipFilter = filter;
  const focusedKey = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  clipRows.clear();
  markedClipRow = undefined;
  const fragment = document.createDocumentFragment();
  const exactIndex = /^#\d+$/.test(query);
  const matchingRows = items => items.filter(({option, original, label, index, victory, skill, binding}) =>
    exactIndex ? index === query : !query || [option.name, original, label, index, motionOrigin(option), option.sourceName, option.archiveName, option.descriptionZh,
      victory?.label, ...(skill?.aliases || []), ...(binding?.choices || []).map(choice => choice.name)]
      .some(text => String(text || "").toLowerCase().includes(query))).map(createClipRow);
  const visibleEntries = category ? groups.get(category) || [] : entries;
  const visibleMatches = visibleEntries.filter(({option, original, label, index, victory, skill, binding}) =>
    exactIndex ? index === query : !query || [option.name, original, label, index, motionOrigin(option), option.sourceName, option.archiveName, option.descriptionZh,
      victory?.label, ...(skill?.aliases || []), ...(binding?.choices || []).map(choice => choice.name)]
      .some(text => String(text || "").toLowerCase().includes(query)));
  if (categorized && !category) {
    for (const [id, items] of categories) {
      const rows = matchingRows(items);
      if (!rows.length) continue;
      const section = document.createElement("section");
      section.className = "clip-group";
      const heading = document.createElement("h3");
      heading.textContent = motionCategories.get(id) + " · " + rows.length;
      section.append(heading, ...rows);
      fragment.append(section);
    }
  } else {
    fragment.append(...matchingRows(category ? groups.get(category) : entries));
  }
  if (!fragment.childElementCount) {
    const hint = document.createElement("p");
    hint.className = "empty";
    hint.textContent = query ? "没有匹配的动作" : emptyStudio && !donor ? "选择角色后查看动作" : "此模型没有已登记的动作";
    fragment.append(hint);
  }
  list.replaceChildren(fragment);
  if (focusedKey) {
    const focusedRow = [...list.querySelectorAll("button[data-key]")].find(row => row.dataset.key === focusedKey);
    focusedRow?.focus({preventScroll:true});
  }
  list.scrollTop = scrollTop;
  const linked = entries.filter(({binding}) => binding?.scene || binding?.choices?.length).length;
  byId("clipCount").textContent = emptyStudio && !donor ? "" : (query || category
    ? "找到 " + visibleMatches.length + " 项 · 全部 " + all.length + " 项"
    : all.filter(c => c.ready).length + " 可播" + (linked ? " · " + linked + " 互动" : "") + " / " + all.length + " 项");
  updateClipSelection();
  byId("open-motion-picker").disabled = byId("transport-motion").disabled = !donor;
  renderIdentities();
}

function transport() {
  refreshExport();
  const controllingGroup = ensemble?.controlled();
  const state = controllingGroup ? ensemble.inspect() : active ? player.inspect() : null;
  const duration = state?.duration || 0;
  const time = Math.max(0, state?.time || 0);
  byId("play").disabled = byId("zero").disabled = range.disabled = !state?.ready || !duration;
  byId("play").textContent = (state?.playing ? "暂停" : "播放") + (controllingGroup ? "此组" : "");
  if (document.activeElement !== range || !range.matches(":active")) {
    range.max = String(duration || 1);
    range.value = String(time);
  }
  byId("clock").textContent = time.toFixed(2) + " / " + duration.toFixed(2) + " s";
}
function playbackState() {
  if (!active) return {...nextPlayback};
  const state = player.inspect();
  const playback = {playing:state.playing, time:state.time};
  const prior = recentOwnMotion.get(state.target?.id);
  if (state.mode === 'native' && prior) prior.playback = playback;
  return playback;
}
function restoreOwnMotion() {
  if (!target) return;
  stopStudioVoice();
  const prior = recentOwnMotion.get(target.id);
  const ownClips = target.clips?.filter(item => item.ready) ?? [];
  donor = target;
  clip = prior && ownClips.find(item => keyOf(item) === prior.clipKey) ||
    selectPreferred(ownClips,null);
  const preference = {playing:Boolean(player.inspect().playing),time:prior?.playback.time ?? 0};
  fillSelectors(target.id,target.id);
  drawClips();
  return perform(preference,false,{keepCamera:true});
}
function experimentalStatus(state) {
  if(state.articulated)return "试借 · 仅身体 19 点，表情与道具未同步";
  const mapped=Number(state.mapped)||0;
  const trial=state.jointOrderMapped
    ? " · 强制借播 · "+jointOrderModeLabel(state.jointOrderBorrowMode)+" · "+state.jointOrderMapped+" 对"
    : state.jointOrderReason ? " · "+state.jointOrderReason : "";
  return (emptyStudio?"就绪 · ":"")+"实验性重定向 · "+mapped+" 处骨骼匹配"+trial+
    (!mapped && !state.jointOrderMapped?"，模型保持静姿":"");
}

function isExperimentalPair(appearance, source) {
  return appearance?.id !== source?.id && [appearance,source].some(actor => actor?.motionPolicy === 'native-only');
}
async function restorePlayable(error) {
  if (!lastPlayable) return false;
  ({target,donor,clip} = lastPlayable);
  fillSelectors(target.id,donor.id,{keepLoaded:true});
  drawClips();
  const restoring = epoch + 1;
  await perform(lastPlayable.playback,false);
  if (epoch === restoring && active) {
    if (error.code==='RIG_INCOMPATIBLE') {
      const note=byId('contact-note');
      note.hidden=false;
      note.classList.add('incompatible-rig');
      note.textContent='这段动作与出镜造型的骨架不兼容，已回到上一次播放。';
      byId('binding').title=error.message;
    } else message('试播加载失败，已回到上一次播放。' + (error.message || String(error)));
  }
  return true;
}
async function perform(preference, allowRestore = true, {keepCamera = false, inheritedMotion = false} = {}) {
  if (active && lastPlayable) lastPlayable.playback = playbackState();
  const mayRestore = isExperimentalPair(target,donor) || (borrowOptions.extremeBorrow && target?.id !== donor?.id);
  nextPlayback = preference;
  retryActor.hidden = true;
  byId("studioActions").hidden = !emptyStudio;
  const request = ++epoch;
  const paired=clip?.name?.replace(/^SM015601_/,"");
  clearPropPicker();
  const isCar=donor?.sourceName==="Iroha" && /^(SM015601_|Tank_)/.test(clip?.name||"");
  const isRider=donor?.sourceName==="Ibuki" && /^(Riding|TSAInteraction)/.test(paired||"");
  const isVehicleMotion=isRider || /^(Tank_|SM008101_)/.test(clip?.name||"");
  const fullVehicle=clip?.framing==="vehicle";
  const cameraMode=fullVehicle ? "vehicle-scene" : isCar ? "driver" : isVehicleMotion ? "vehicle" : "character";
  active = false;
  byId("frame-options").hidden=true;
  if (outfitToggle) outfitToggle.parentElement.hidden = true;
  if (equipmentToggle) equipmentToggle.parentElement.hidden = true;
  byId("camera").disabled = true;
  byId("donorHalo").disabled = true;
  byId("halo-note").hidden = true;
  byId("contact-note").hidden = true;
  byId("contact-note").classList.remove("incompatible-rig");
  const bagToggle = byId("hideMotionBags");
  const skirtToggle=byId("seatSkirt");
  if(skirtToggle) skirtToggle.parentElement.hidden=true;
  if (bagToggle) {
    bagToggle.disabled = true;
    bagToggle.parentElement.hidden = true;
  }
  player.pause();
  transport();
  if (!ensemble?.hasGroups() && !flow62?.visible()) stage.style.visibility = "hidden";
  byId("actorTitle").textContent = title(target);
  const motionName = clip && [...new Set([clipTitle(clip), motionClipSourceName(clip), motionClipIndex(clip)])]
    .filter(Boolean).join(" · ");
  setInfo("motionTitle",clip ? title(donor)+" / "+clipTitle(clip) : "静态模型",
    clip ? clipTitle(clip) : "静态模型",clip ? title(donor)+" / "+motionName : "");
  byId("binding").textContent = emptyStudio ? "正在加载模型" : "等待素材";
  const missing = !target ? "将模型放入角色库，然后刷新。"
    : !target.ready ? (target.error || "出镜模型未就绪，请加入对应的 GLB 后刷新。")
    : !clip ? "" : !donor?.ready ? (donor?.error || "动作供体未就绪，请加入对应的 GLB 后刷新。")
    : !clip.ready ? (kinds[clip.kind] ? kinds[clip.kind] + "已登记，独立演出资源尚未接入。" : "本地模型中未找到该动作。") : "";
  if (missing) {
    player.dispose();
    if (emptyStudio) byId("binding").textContent = "加载失败";
    message(missing);
    return;
  }
  message("正在加载 " + title(target) + " 的模型…", true);
  try {
    const motionSource = clip?.playbackUrl ? {...donor, url:clip.playbackUrl} : donor || target;
    const actor = target.id === donor?.id ? motionSource : target;
    if (actor.url && new URL(actor.url,location.href).href!==new URL(stage.src||"",location.href).href) {
      // model-viewer builds its default bounding sphere around cameraTarget during GLB load.
      if (!keepCamera) stage.cameraTarget="auto auto auto";
    }
    const options = {...preference,...borrowOptions};
    if (isCar) options.rootPosition = "source";
    options.onStage = phase => {
      if (request !== epoch) return;
      const waitingOnDonor = phase === "donor";
      const text = waitingOnDonor ? "正在加载 " + title(donor) + " 的动作模型"
        : phase === "binding" ? "正在绑定借播动作" : "正在准备预览";
      byId("binding").textContent = text;
      message(text + "…", waitingOnDonor);
    };
    options.onModelProgress = (fraction,reading) => {
      if (request !== epoch || modelLoading.hidden) return;
      if (reading) {
        if (fraction == null) loadBar.removeAttribute('value');
        else loadBar.value=fraction*100;
        loadNumber.textContent=reading.text;
        return;
      }
      const percent = Math.min(99, Math.floor(fraction * 100));
      if (percent <= loadBar.value) return;
      loadBar.value = percent;
      loadNumber.textContent = "综合进度 " + percent + "%";
    };
    const flight62=flow62?.begin(actor,motionSource,clip,options,()=>epoch===request)
    if(flight62){options.playing=false;options.time=0;keepCamera=flight62.keep;options.handoff65=flight62}
    await player.set(actor, motionSource, clip, options);
    if (request !== epoch) return;
    if (alternateOutfitActors.has(target.id)) player.setAlternateOutfit(true);
    if (!borrowOptions.extremeBorrow && player.session?.experimental) return restoreOwnMotion();
    if (borrowOptions.extremeBorrow) player.setJointOrderBorrowOptions(borrowOptions.jointOrderBorrowMode,borrowOptions.jointOrderBorrowStrength);
    const state = player.inspect();
    if (!state.ready) throw Error("播放器未能建立骨架");
    const modelChanged=framedModel!==state.loadedModel.uuid;
    const geometry=player.trialFrame();
    const hadLarge=largeProp;
    largeProp=Boolean(geometry?.large || (fullVehicle && geometry?.actor));
    byId("frame-options").hidden=!largeProp;
    if (largeProp) {
      if (!hadLarge || modelChanged || framedDonor!==donor?.id) framingChoice="actor";
      if (!keepCamera) applyFraming(framingChoice,geometry);
    } else if(!keepCamera && (isCar || fullVehicle) && (hadLarge || framedMode!==cameraMode || framedDonor!==donor.id || (fullVehicle && modelChanged))) {
      stage.minCameraOrbit="auto";
      frameActiveVehicle(cameraMode);
    }
    // A different clip in the same GLB can seat the actor well away from the
    // previous pose. Check on selection only so a drag or zoom stays in charge.
    const clipKey=clip ? keyOf(clip) : null;
    const takeChanged=framedDonor!==donor?.id || framedClipKey!==clipKey;
    const poseOutside = cameraMode==="character" && !largeProp && takeChanged && (target?.jp42 || !player.actorFitsView(geometry?.actor));
    const leftSeatView=framedOffsetActor && !geometry?.offsetActor && !manualDirection;
    if(!keepCamera && !largeProp && !isCar && !fullVehicle && (hadLarge || modelChanged || framedMode!==cameraMode || poseOutside || leftSeatView)) {
      const resetDirection=hadLarge || framedMode==="driver" || framedMode==="vehicle-scene" || framedMode===null ||
        (geometry?.offsetActor && !manualDirection) || leftSeatView;
      if (cameraMode==="character") resetView(resetDirection,geometry);
      else defaultView(resetDirection);
    }
    framedMode=cameraMode;
    framedDonor=donor?.id;
    framedModel=state.loadedModel.uuid;
    framedClipKey=clipKey;
    framedOffsetActor=Boolean(geometry?.offsetActor);
    if(flight62){
      await flow62.finish(flight62)
      if(request!==epoch)return
      if(flight62.play&&player.session?.duration)player.play()
    }
    active = true;
    studioFitting?.refresh();
    if (target?.jp42 && window.parent!==window && document.referrer) {
      window.parent.postMessage({type:"ani002-42-pair",group:target.jp42.group}, new URL(document.referrer).origin);
    }
    ensemble?.syncSolo();
    if (outfitToggle && state.props?.outfit) {
      outfitToggle.checked = state.props.outfit.alternate;
      outfitToggle.parentElement.hidden = false;
    }
    if(skirtToggle && state.carriedSeatSkirt?.available){
      skirtToggle.checked=state.carriedSeatSkirt.enabled;
      skirtToggle.parentElement.hidden=false;
    }
    byId("camera").disabled = false;
    scenes.pauseIfOpen();
    byId("donorHalo").disabled = !state.props?.halo?.canBorrow;
    byId("donorHalo").checked = state.props?.halo?.borrowed || false;
    byId("halo-note").textContent = state.props?.halo?.note || "";
    byId("halo-note").hidden = !byId("halo-note").textContent;
    if (equipmentToggle && state.props?.guestEquipment?.unused.length) {
      equipmentToggle.checked = state.props.guestEquipment.shown;
      equipmentToggle.parentElement.hidden = false;
    }
    if (bagToggle && state.props?.bags?.available) {
      bagToggle.checked = state.props.bags.hidden;
      bagToggle.disabled = false;
      bagToggle.parentElement.hidden = false;
    }
    if(target?.jp42?.source58 && state.mode==='native'){
      const note=byId('jp42-note');
      note.textContent=previewText(target.jp42,false,state.clipIndex);
      note.hidden=!note.textContent;
    }
    buildPropPicker(state.props?.propVisibility);
    const placement=state.props?.placement;
    const note=byId("contact-note");
    const holdHint=!placement?.differentRig && placement?.source.length && !state.gripContact;
    note.hidden=!(placement?.differentRig && placement.source.length && !state.gripContact);
    if(!note.hidden){
      const hands=placement.wrists.length;
      note.textContent=(hands===0?"没有可确认的手部挂点。":hands===1?"只匹配到一侧手部。":"已匹配手部，握持位置未校准。")
        +"部分道具沿用动作来源的位置，悬空时可勾选「隐藏动作道具」。";
    }
    stage.style.visibility = "";
    if(holdHint){
      note.hidden=false;
      note.textContent="道具沿用动作原位。若手与道具有间隙，可勾选「隐藏动作道具」。";
    }
    message("");
    const status = byId("binding");
    if (!clip) status.textContent = "静态模型";
    else if (target.id === donor.id) status.textContent = "原生动作";
    else if (state.mode === "retarget" && state.experimental) {
      status.textContent = experimentalStatus(state);
    } else {
      status.textContent = "身体重定向 · " + (Number.isFinite(Number(state.mapped)) ? Number(state.mapped) : 0) + " 处骨骼匹配";
    }
    if (emptyStudio && !state.experimental) status.textContent = "就绪 · " + status.textContent;
    const wrist=state.props?.wristFollow;
    // Calibrated contacts follow the clip automatically. Only surface actionable warnings.
    if (wrist?.enabled && !placement?.differentRig) note.hidden=true;
    const borrowed = state.props?.cloned || [];
    if (wrist?.enabled) status.textContent += " · 持物适配";
    else if (borrowed.length) status.textContent += placement?.contact.length ? " · 含握持适配" : " · 道具随来源动作";
    const short=!clip?'静态模型':target.id===donor.id?'原生动作':
      state.experimental?(state.jointOrderMapped?'强制借播':state.mapped?'试借 · '+state.mapped+' 骨':'未匹配 · 静姿'):
      '重定向 · '+(Number(state.mapped)||0)+' 骨';
    setInfo("binding",status.textContent,short,[status.textContent,...borrowed].join(" · "));
    byId('studio-examples').open=false;
    transport();
    saveResume({target:target.id, donor:donor?.id, clip:clip ? keyOf(clip) : null, playing:Boolean(state.playing), time:Number(state.time)||0});
    lastPlayable = {target,donor,clip,playback:playbackState()};
    if (state.mode === 'native') recentOwnMotion.set(target.id, {clipKey:keyOf(clip), playback:lastPlayable.playback});
    if (!state.experimental) emitStudioVoiceIfReady(state);
  } catch (error) {
    if (request !== epoch) return;
    flow62?.failed(error);
    // Only undo an incompatible inherited donor on target change. Never weaken the rig check.
    if (allowRestore && error.code==='RIG_INCOMPATIBLE') {
      if (inheritedMotion && target?.id !== donor?.id && target?.clips?.some(c=>c.ready)) {
        const expected=epoch+1;
        donor=target;
        clip=selectPreferred(target.clips.filter(c=>c.ready),null);
        fillSelectors(target.id,donor.id);
        byId('query').value='';
        drawClips();
        await perform({playing:preference.playing,time:0},false);
        if (epoch===expected && active) {
          const hint=byId('contact-note');
          hint.hidden=false;
          hint.classList.add('incompatible-rig');
          hint.textContent='上一造型的动作与当前骨架不兼容，已切换到本人的动作。';
        }
        return;
      }
      if (await restorePlayable(error)) return;
    }
    if (allowRestore && mayRestore && await restorePlayable(error)) return;
    byId("binding").textContent = "加载失败";
    message(error.message || String(error));
    showStudioRetry(() => perform(preference));
  }
}

function showStudioRetry(retry) {
  byId("studioActions").hidden = false;
  retryActor.hidden = false;
  retryActor.onclick = () => {
    retryActor.hidden = true;
    retry();
  };
}

function waitingForActor() {
  if (!ensemble?.hasGroups()) {
    stage.style.visibility = "hidden";
    byId("camera").disabled = true;
  }
  byId("motionTitle").textContent = "选择出镜角色";
  byId("binding").textContent = "空场就绪";
  message(actors.some(a=>a.ready) ? "请从顶部「出镜角色」选择一位演员。"
    : "角色库暂无可选模型。加入 GLB 后刷新角色库。");
  drawClips();
}

async function studioActor(id) {
  const listed = actors.find(a => a.id === id);
  if (listed?.clips) return listed;
  try {
    const response = await fetch("/api/studio-actor/" + encodeURIComponent(id), {cache:"no-store"});
    if (response.ok) return await response.json();
  } catch {}
  throw Error("读取角色失败，请重试或刷新角色库。");
}

async function selectStudio(targetId, donorId, preference, {previousClip = null, random = false, inheritedMotion = false} = {}) {
  ensemble?.cancelMount();
  ensemble?.controlSolo();
  const request = ++epoch;
  const resume = () => selectStudio(targetId,donorId,preference,{previousClip,random,inheritedMotion});
  flow62?.enterSelect(targetId,donorId,previousClip);
  checkingStudioActor = true;
  clearPropPicker();
  if (active && lastPlayable) lastPlayable.playback = playbackState();
  if (outfitToggle) outfitToggle.parentElement.hidden = true;
  if (equipmentToggle) equipmentToggle.parentElement.hidden = true;
  retryActor.hidden = true;
  if (!ensemble?.hasGroups() && !flow62?.visible()) stage.style.visibility = "hidden";
  byId("camera").disabled = true;
  byId("frame-options").hidden = true;
  active = false;
  nextPlayback = preference;
  player.pause();
  transport();
  byId("binding").textContent = "正在检查角色资源";
  message(random ? "正在查找可播放的角色…" : "正在检查 "
    + title(actors.find(a => a.id === (donorId !== donor?.id ? donorId : targetId))) + " 的模型和动作…", true);
  try {
    let appearance, source;
    if (random) {
      const candidates = actors.filter(a => a.ready && !rejectedStudioActors.has(a.id)
        && (!a.clips || a.clips.some(c => c.ready)));
      while (candidates.length && request === epoch) {
        const [choice] = candidates.splice(Math.floor(Math.random() * candidates.length), 1);
        const candidate = await studioActor(choice.id);
        if (candidate.ready && candidate.clips.some(c => c.ready)) {
          appearance = source = candidate;
          break;
        }
        rejectedStudioActors.add(choice.id);
      }
      if (request !== epoch) return;
      if (!appearance) throw Error("角色库没有可播放的造型。");
    } else {
      appearance = await studioActor(targetId);
      if (request !== epoch) return;
      if (!appearance.ready) throw Error(appearance.error || "这个造型尚未入库。");
      source = targetId === donorId ? appearance : await studioActor(donorId);
      if (request !== epoch) return;
      if (!source.ready) throw Error(source.error || "这个动作供体尚未入库。");
    }
    for (const detail of new Set([appearance, source])) {
      const index = actors.findIndex(a => a.id === detail.id);
      if (index >= 0) actors[index] = detail;
    }
    target = appearance;
    donor = source;
    fillSelectors(target.id,donor.id);
    const savedClip = readResume().clip && donor.clips.find(c => keyOf(c) === readResume().clip);
    clip = selectPreferred(donor.clips.filter(c => c.ready), previousClip || savedClip);
    if(previousClip?.take62)clip=donor.clips.find(c=>c.ready&&c.name===previousClip.name&&c.kind==='embedded'&&!c.fieldExtra)||clip;
    else if(!previousClip&&flow62?.visible()&&lastPlayable?.target.id===target.id){
      const old=lastPlayable.clip
      clip=donor.clips.find(c=>c.ready&&c.name===old?.name&&c.kind==='embedded'&&!c.fieldExtra)||clip
    }
    drawClips();
    checkingStudioActor = false;
    await perform(preference,true,{inheritedMotion});
  } catch (error) {
    if (request !== epoch) return;
    checkingStudioActor = false;
    const requestedTarget = actors.find(actor => actor.id === targetId);
    const requestedDonor = actors.find(actor => actor.id === donorId);
    if ((isExperimentalPair(requestedTarget,requestedDonor) || (borrowOptions.extremeBorrow && targetId !== donorId)) && await restorePlayable(error)) return;
    fillSelectors(target?.id,donor?.id);
    byId("binding").textContent = "加载失败";
    message(error.message || String(error));
    showStudioRetry(resume);
  }
}

function reportStudioStartup(state) {
  if (!hubAttempt || parent === window || !document.referrer) return;
  parent.postMessage({type:"ba-studio-startup",attempt:hubAttempt,state},new URL(document.referrer).origin);
}

function showSmallLibraryHint(count) {
  const hint = byId("small-library-hint");
  hint.hidden = count > 2;
  if (!hint.hidden) hint.textContent = parent === window
    ? "想导入更多角色？把 GLB 放进「素材库/角色」，再刷新角色库。"
    : "想导入更多角色？点顶部「素材库」，下载或选择本地目录。";
}

function refreshPendingStudioCatalog() {
  if (!emptyStudio || !player || byId("refresh").disabled || requestedCatalogRevision >= catalogRevision) return;
  requestedCatalogRevision = catalogRevision;
  void refreshStudio({catalogOnly:true});
}

async function refreshStudio({initial = false, catalogOnly = false, force = false} = {}) {
  const serial = ++refreshSerial;
  const selectionBeforeRefresh = epoch;
  const saved = readResume();
  const hadTarget = target?.id || saved.target, hadDonor = donor?.id || saved.donor, previousClip = clip;
  const preference = target ? playbackState() : {playing: saved.playing !== false, time: Number(saved.time) || 0};
  byId("refresh").disabled = true;
  if (!catalogOnly) retryActor.hidden = true;
  try {
    const response = await fetch(force ? "/api/studio-actors?refresh=1" : "/api/studio-actors", {cache:"no-store"});
    if (!response.ok) throw Error("读取角色库失败");
    const data = await response.json();
    if (serial !== refreshSerial) return;
    actors = data.actors.map(a => {
      return {...a, ready:a.available};
    });
    victoryGroups = data.victoryGroups || [];
    rejectedStudioActors.clear();
    registerStudioScenes(data);
    const count = actors.filter(a => a.ready).length;
    const samples = actors.filter(a=>a.ready && /^sample_bot_(mint|apricot)$/i.test(a.sourceName || '')).length;
    byId("inventory").dataset.compact = count + ' 个可选';
    byId("inventory").textContent = "本地可选 " + count + " / " + actors.length + " 个造型" + (samples ? "（含 " + samples + " 个公仔）" : "");
    showSmallLibraryHint(count);
    if (!count && !catalogOnly) byId("allActors").checked = true;
    if (catalogOnly) {
      fillSelectors(targetMenu.value || target?.id,donorMenu.value || donor?.id,{keepLoaded:true});
      return;
    }
    if (selectionBeforeRefresh !== epoch) return;
    const requestedGroup = !jp42InitialConsumed && studioParams.get("jp42");
    const requested = requestedGroup && actors.find(a=>a.ready && a.jp42?.group===requestedGroup);
    jp42InitialConsumed = jp42InitialConsumed || Boolean(requestedGroup);
    const missing = (id,record) => {
      if (!record && !String(id||"").startsWith("jp42_")) return false;
      const a=actors.find(x=>x.id===id && x.ready)?.jp42;
      return !a || !record || ["group","key","revision"].some(k=>record[k]!==a[k]);
    };
    const unavailable = missing(saved.target,saved.jp42)||missing(saved.donor,saved.jp42Source);
    const effectiveTarget = hadTarget || requested?.id;
    const effectiveDonor = hadDonor || requested?.id;
    fillSelectors(effectiveTarget,effectiveDonor,{keepLoaded:unavailable});
    if (unavailable || (requestedGroup && !requested && !hadTarget)) {
      if (initial) reportStudioStartup("ready");
      byId("binding").textContent = "试装包未就绪";
      message("造型缺包或版本有变化。已保留上次选择，可装回原包后再试。", false);
      return;
    }
    if (initial) reportStudioStartup("ready");
    if (effectiveTarget && targetMenu.value && actors.some(actor => actor.id === targetMenu.value && actor.ready)) {
      const from = actors.find(actor => actor.id === donorMenu.value && actor.ready);
      const into = actors.find(actor => actor.id === targetMenu.value);
      const chosenDonor = from && (borrowOptions.extremeBorrow || !isExperimentalPair(into,from)) ? from.id : targetMenu.value;
      const samePair = targetMenu.value === effectiveTarget && chosenDonor === (effectiveDonor || effectiveTarget);
      await selectStudio(targetMenu.value, chosenDonor, samePair ? preference : {playing: false, time: 0},
        {previousClip: samePair ? previousClip : null});
    } else waitingForActor();
  } catch (error) {
    if (catalogOnly) {
      console.warn("素材库更新后读取角色失败",error);
      return;
    }
    if (initial) reportStudioStartup("failed");
    byId("inventory").removeAttribute('data-compact');
    byId("inventory").textContent = "读取角色库失败";
    byId("binding").textContent = "加载失败";
    message(error.message || String(error));
  } finally {
    if (serial === refreshSerial) byId("refresh").disabled = false;
    refreshPendingStudioCatalog();
  }
}

function registerStudioScenes(data) {
  scenes.register(data.singleSeats || [], data.furnitureClips || {}, data.groupSeats, victoryGroups, data.fixedSingleSeats);
  const exEntry = byId("ex-entry");
  if (exEntry) exEntry.hidden = data.exAvailable === false;
}

async function refresh() {
  const serial = ++refreshSerial;
  const previous = {target:target?.id, donor:donor?.id, clip, playback:playbackState()};
  byId("refresh").disabled = true;
  try {
    const response = await fetch("/api/catalog", {cache:"no-store"});
    if (!response.ok) throw Error("读取角色库失败");
    const data = await response.json();
    if (serial !== refreshSerial) return;
    actors = data.actors;
    victoryGroups = data.victoryGroups || [];
    registerStudioScenes(data);
    const n = actors.filter(a => a.ready).length;
    byId("inventory").textContent = "本地就绪 " + n + " / " + actors.length + " 个造型";
    byId("catalogStats").textContent = "动作目录 " + actors.reduce((sum,a) => sum + a.clips.length,0).toLocaleString("zh-CN")
      + " 项 · 本地可选 " + actors.reduce((sum,a) => sum + a.clips.filter(c => c.ready).length,0) + " 项";
    showSmallLibraryHint(n);
    if (!n) byId("allActors").checked = true;
    fillSelectors(previous.target, previous.donor);
    clip = selectPreferred(donor?.clips || [], previous.clip);
    drawClips();
    await perform(previous.playback);
  } catch (error) { message(error.message || String(error)); }
  finally { if (serial === refreshSerial) byId("refresh").disabled = false; }
}

targetMenu.addEventListener("change", () => {
  stopStudioVoice();
  const preference = playbackState();
  if (emptyStudio) {
    const id = targetMenu.value;
    if (id && (!active || id !== target?.id)) {
      const selected = actors.find(actor => actor.id === id);
      if(selected?.jp42) return selectForm(selected);
      const source = actors.find(actor => actor.id === donorMenu.value);
      const donorId = source && (borrowOptions.extremeBorrow || !isExperimentalPair(selected,source)) ? source.id : id;
      saveResume({target:id,donor:donorId});
      selectStudio(id,donorId,preference,{previousClip:clip,inheritedMotion:donorId!==id});
    }
    return;
  }
  target = actors.find(a => a.id === targetMenu.value);
  if (donorMenu.disabled && target) {
    fillSelectors(target.id, donor?.id);
    clip = selectPreferred(donor?.clips || [], clip);
    drawClips();
  }
  saveResume({target:target?.id});
  perform(preference);
});
donorMenu.addEventListener("change", () => {
  stopStudioVoice();
  const playing = active ? player.inspect().playing : true;
  if (emptyStudio) {
    const id = donorMenu.value;
    if (targetMenu.value && id && (!active || id !== donor?.id)) {
      byId("query").value = "";
      // While the replacement is staged the live menus still describe the old session.
      if(active && flow62?.visible() && targetMenu.value===target?.id){
        donorMenu.value=donor.id;
        if(flow62.tryDonor(target,id,playing)){
          gallery.refresh();
          renderIdentities();
          return;
        }
        donorMenu.value=id;
      }
      selectStudio(targetMenu.value,id,{playing,time:0});
    }
    return;
  }
  donor = actors.find(a => a.id === donorMenu.value);
  saveResume({donor:donor?.id, clip:null, playing:true, time:0});
  clip = selectPreferred(donor.clips, null);
  byId("query").value = "";
  drawClips();
  perform({playing, time:0});
});
byId("clips").addEventListener("click", event => {
  if (checkingStudioActor) return;
  const button = event.target.closest("button[data-key]");
  if (!button) return;
  const selected = donor?.clips.find(c => keyOf(c) === button.dataset.key);
  if (!selected || victoryFor(selected)) return;
  const scene = scenes.forClip(donor?.id, selected)?.scene;
  if (scene) { scenes.open(scene); return; }
  if (!selected.ready) return;
  ensemble?.controlSolo();
  if(flow62?.tryClip(target, donor, selected)){
    if(motionPicker.open)motionPicker.close()
    return
  }
  clip = selected;
  if (motionPicker.open) motionPicker.close();
  const filterChanged = Boolean(byId("query").value);
  if (filterChanged) {
    byId("query").value = "";
    byId("motionCategory").dataset.value = "";
  }
  requestStudioVoice();
  saveResume({target:target?.id, donor:donor?.id, clip:keyOf(clip), playing:true, time:0});
  if (filterChanged) drawClips();
  else updateClipSelection();
  perform({playing:true, time:0});
});
byId("allActors").addEventListener("change", () => {
  stopStudioVoice();
  const preference = playbackState(), oldTarget = target, oldDonor = donor;
  fillSelectors(target?.id, donor?.id);
  if (emptyStudio) return;
  if (target === oldTarget && donor === oldDonor) return;
  clip = selectPreferred(donor?.clips || [], donor === oldDonor ? clip : null);
  byId("query").value = "";
  drawClips();
  perform(preference);
});
const motionPicker = byId("motion-picker"), motionTrigger = byId("open-motion-picker");
const motionDialog = wirePickerDialog({dialog:motionPicker, heading:byId("motion-picker-title"),
  search:byId("query"), results:byId("clips")});
for (const trigger of [motionTrigger, byId("transport-motion")]) trigger.addEventListener("click", () => {
  if (!donor || ensemble?.controlled()) return;
  const name = title(donor);
  const context = donor?.id === target?.id ? "选择" + name + "的本人动作" : "选择借用动作 · " + name;
  motionDialog.open(trigger,context);
  byId("query").value = "";
  byId("motionCategory").dataset.value = "";
  drawClips();
  const selected = byId("clips").querySelector('button[aria-pressed="true"]');
  selected?.scrollIntoView({block:"nearest"});
});
byId("query").addEventListener("input", drawClips);
outfitToggle?.addEventListener("change", () => {
  if (!active || !target) return;
  if (outfitToggle.checked) alternateOutfitActors.add(target.id);
  else alternateOutfitActors.delete(target.id);
  player.setAlternateOutfit(outfitToggle.checked);
});
async function demo59(button,t,d,item,time){
  button.disabled=true;
  try{
    await selectStudio(t,d,{playing:false,time},{previousClip:item});
    if(active && target?.id===t && donor?.id===d){
      for(const el of [byId('donorHalo'),propToggle])if(!el.disabled && el.checked)el.click();
      resetView(true);
      if(t===d && target.jp42?.key==='Field_NPC_CH0173_NonWeapon'){
        stage.cameraOrbit='72deg 79deg auto';stage.jumpCameraToGoal();
      }
      if(innerWidth<780)stage.scrollIntoView({block:'center'});
    }
  }finally{button.disabled=false}
}
byId('travel-demo').onclick=e=>demo59(e.currentTarget,studentIds[0],'KPPmKnFSLyzkGMv7',{kind:'embedded',index:2,name:'Cafe_Walk'},.58);
byId('weapon-demo').onclick=e=>demo59(e.currentTarget,studentIds[1],studentIds[0],{kind:'embedded',index:11,name:'Normal_Attack_End'},.19);
byId('leg-demo').onclick=e=>demo59(e.currentTarget,...legPair,{kind:'embedded',index:8,name:'Cafe_Walk'},.43);
for(const [btn,k,suffix,t] of fieldDemos)byId(btn).onclick=e=>{
  const a=actors.find(r=>r.ready && r.jp42?.source58 && r.jp42.key===k);
  const item=a?.jp42.clips.find(c=>c.name.endsWith(suffix));
  if(item)return demo59(e.currentTarget,a.id,a.id,{jp42Id:item.id},t);
};
byId("student-demo").onclick=async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try {
    await selectStudio(...studentIds,{playing:false,time:2.10},{previousClip:{jp42Id:phoneMotion}});
    if(active && target?.id===studentIds[0])resetView(true);
    if(active && target?.id===studentIds[0] && donor?.id===studentIds[1] && clip?.jp42Id===phoneMotion){
      for(const el of [byId("donorHalo"),propToggle]) if(!el.disabled && el.checked)el.click();
      if(innerWidth<780)stage.scrollIntoView({block:"center"});
    }
  } finally {button.disabled=false;}
};
byId("borrow-demo").onclick=async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try {
    await selectStudio(...demoIds,{playing:false,time:1.22},{previousClip:{name:"Cafe_Walk"}});
    const toggle=byId("donorHalo");
    if(active && target?.id===demoIds[0] && donor?.id===demoIds[1] && clip?.name==="Cafe_Walk" && !toggle.disabled && !toggle.checked)toggle.click();
    if(active && target?.id===demoIds[0] && innerWidth<780)stage.scrollIntoView({block:"center"});
  } finally {button.disabled=false;}
};
byId("donorHalo").addEventListener("change", event => {
  player.setDonorHalo(event.target.checked);
  if (!manualDirection && framedMode==="character" && !largeProp &&
      !ensemble?.controlled() && player.session?.props.calibratedHalo) {
    const geometry=player.framingAtPose();
    if (!player.actorFitsView(geometry?.actor)) resetView(false,geometry);
  }
});
equipmentToggle?.addEventListener("change", () => player.showUnusedEquipment(equipmentToggle.checked));
byId("hideMotionBags")?.addEventListener("change", event => player.setMotionBagsHidden(event.target.checked));
function changeProp(event) {
  const box=event.target;
  if (!active || !player.session || box.type!=="checkbox") return;
  player.setMotionPropsHidden(box.checked,box===propToggle ? null : Number(box.value));
  syncPropPicker(player.session.props.inspect().propVisibility);
}
propToggle?.addEventListener("change",changeProp);
propChoices?.addEventListener("change",changeProp);
byId("restore-motion-props")?.addEventListener("click",()=>{
  if (!active || !player.session) return;
  player.setMotionPropsHidden(false);
  syncPropPicker(player.session.props.inspect().propVisibility);
});
byId("seatSkirt")?.addEventListener("change", event=>player.setCarriedSeatSkirt(event.target.checked));
let toonEnabled=false;
const toonStyle=byId("toon-style");
const compareLight=byId("lighting-compare");
const toneInputs=[...document.querySelectorAll("#studio-lighting input[data-tone]")];
function syncToneInputs() {
  compareLight.textContent=toonEnabled?"切换到默认材质":"恢复风格着色";
  byId("light-status").textContent=toonEnabled?"风格着色":"默认材质";
  for(const input of toneInputs) {
    const key=input.dataset.tone, value=Number(input.value);
    input.disabled=key==="outline" && toonStyle.value==="clean";
    const label=input.disabled?"已关闭":key==="temperature"?
      (value===0?"中性":(value<0?"偏冷 ":"偏暖 ")+Math.abs(value)):value+"%";
    input.parentElement.querySelector("output").value=label;
    input.setAttribute("aria-valuetext",label);
  }
}
const lighting=createStageLighting();
function studioLight() {
  const tone=Object.fromEntries(toneInputs.map(input=>[input.dataset.tone,Number(input.value)]));
  return {direction:lighting.read().direction,enabled:toonEnabled,style:toonStyle.value,tone};
}
function applyStudioLight() {
  if (!player) return;
  syncToneInputs();
  const {direction,enabled,style,tone}=studioLight();
  player.setLightDirection(direction,tone);
  player.setToonEnabled(enabled,style);
  ensemble?.updateLighting();
}
function enableStudioLight() {
  toonEnabled=true;
  applyStudioLight();
}
toonStyle.addEventListener("change",enableStudioLight);
compareLight.addEventListener("click",()=>{toonEnabled=!toonEnabled;applyStudioLight();});
for(const input of toneInputs)input.addEventListener("input",enableStudioLight);
byId("refresh").addEventListener("click", emptyStudio ? () => refreshStudio({force:true}) : refresh);
randomActor?.addEventListener("click", () => {
  byId("query").value = "";
  selectStudio(null,null,{playing:true,time:0},{random:true});
});
byId("play").addEventListener("click", () => {
  if (ensemble?.controlled()) { ensemble.toggle(); return; }
  if (active) {
    const state = player.inspect();
    if (state.playing) { player.pause(); stopStudioVoice(); }
    else { if (state.time <= 0.001) requestStudioVoice(); player.play(); emitStudioVoiceIfReady(player.inspect()); }
    transport();
  }
});
range.addEventListener("input", () => {
  if (ensemble?.controlled()) ensemble.seek(Number(range.value));
  else if (active) { stopStudioVoice(); player.seek(Number(range.value)); transport(); }
});
byId("zero").addEventListener("click", () => {
  if (ensemble?.controlled()) ensemble.seek(0);
  else if (active) {player.seek(0); transport();}
});
document.addEventListener("visibilitychange", () => { if (document.hidden) stopStudioVoice(); });
let hubVisible = true, hubResume = false;
window.addEventListener("message", event => {
  if (event.source !== parent || !document.referrer || event.origin !== new URL(document.referrer).origin) return;
  if (event.data?.type === "ba-asset-catalog-changed") {
    const revision=event.data.revision;
    if (Number.isSafeInteger(revision) && revision > catalogRevision) {
      catalogRevision=revision;
      refreshPendingStudioCatalog();
    }
    return;
  }
  if (event.data?.type !== "ba-hub-visibility" || hubVisible === Boolean(event.data.visible)) return;
  hubVisible = Boolean(event.data.visible);
  ensemble?.setVisible(hubVisible && !previewDialog?.open);
  scenes.setVisible(hubVisible);
  if (previewDialog?.open) previewIframe?.contentWindow?.postMessage({type:"r12-scene-visibility",visible:hubVisible}, previewOrigin);
  if (!hubVisible) stopStudioVoice();
  if (!hubVisible) {
    hubResume = active && player.inspect().playing;
    if (hubResume) { player.pause(); transport(); }
  } else if (hubResume && active) { hubResume = false; player.play(); transport(); }
});
byId("camera").addEventListener("click", () => saveResume({target:target?.id, donor:donor?.id, clip:clip ? keyOf(clip) : null, ...playbackState()}));
const previewDialog = byId("previewDialog"), previewFrame = byId("previewFrame");
let previewIframe = null, previewReady = false, previewResume = false, previewOrigin = location.origin;
let previewOpener = null;
function openPreviewUrl(url, title = "EX 演出试行") {
  byId("previewTitle").textContent=title;
  byId("fitting-limit").hidden=!String(url).startsWith('/fitting.html?');
  if(!previewDialog.open)previewOpener=document.activeElement;
  scenes.discardHidden();
  stopStudioVoice();
  ensemble?.setVisible(false);
  stage.dispatchEvent(new CustomEvent("studio:preview-open"));
  previewResume = active && player.inspect().playing;
  if (previewResume) { player.pause(); transport(); }
  if (!previewIframe) {
    previewIframe = document.createElement("iframe");
    previewIframe.title = title;
    previewIframe.addEventListener("load", () => {
      previewReady = true;
      const inner = previewIframe.contentDocument;
      inner?.querySelector('a[href^="/?empty=1"]')?.addEventListener("click", e => e.preventDefault());
      inner?.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); previewDialog.close(); } });
      previewIframe.contentWindow?.postMessage({type:"r12-scene-visibility",visible:true}, previewOrigin);
    });
    previewFrame.append(previewIframe);
  }
  previewIframe.title = title;
  const targetUrl = new URL(url, location.href);
  previewOrigin = targetUrl.origin;
  if (previewIframe.src !== targetUrl.href) { previewReady = false; previewIframe.src = targetUrl.href; }
  if (!previewDialog.open) previewDialog.showModal();
  if(previewReady)previewIframe.contentWindow?.postMessage({type:"r12-scene-visibility",visible:true}, previewOrigin);
}
window.baOpenPreview = openPreviewUrl;
function openExPreview(event) { event.preventDefault(); openPreviewUrl("/studio/ex/"); }
document.getElementById("ex-entry")?.addEventListener("click", openExPreview);
byId("closePreview")?.addEventListener("click", () => previewDialog.close());
window.addEventListener("message", event => {
  if (event.source === previewIframe?.contentWindow && event.origin === previewOrigin && event.data?.type === "ba-preview-close") previewDialog.close();
});
previewDialog?.addEventListener("close", () => {
  ensemble?.setVisible(hubVisible);
  previewIframe?.contentWindow?.postMessage({type:"r12-scene-visibility",visible:false}, previewOrigin);
  if (!previewReady || previewIframe?.src.startsWith(location.origin+"/fitting.html")) { previewIframe?.remove(); previewIframe = null; previewReady = false; }
  if (previewResume && active) { if (hubVisible) player.play(); else hubResume = true; }
  previewResume = false;
  if(previewOpener?.isConnected)previewOpener.focus({preventScroll:true});
  else stage.focus?.();
  previewOpener=null;
});
window.addEventListener("ba-furniture-open", () => {
  if (!previewDialog?.open) return;
  previewDialog.close();
  previewIframe?.remove(); previewIframe = null; previewReady = false;
});
window.addEventListener("pagehide", () => active && !checkingStudioActor && saveResume({target:target?.id, donor:donor?.id, clip:clip ? keyOf(clip) : null, ...playbackState()}));
let framedMode=null, framedModel=null, framedDonor=null, framedClipKey=null;
let largeProp=false,framingChoice="actor",framedOffsetActor=false;
let manualDirection=false;
stage.addEventListener("camera-change",event=>{
  if(event.detail?.source==="user-interaction") manualDirection=true;
});
function applyFraming(choice,geometry) {
  if(!player.frameCharacter({resetDirection:true,view:choice,geometry})) return;
  manualDirection=false;
  framingChoice=choice;
  byId("frame-actor").setAttribute("aria-pressed",String(choice==="actor"));
  byId("frame-wide").setAttribute("aria-pressed",String(choice==="wide"));
}
byId("frame-actor").onclick=()=>{if(active && largeProp) applyFraming("actor");};
byId("frame-wide").onclick=()=>{if(active && largeProp) applyFraming("wide");};
function frameActiveVehicle(mode) {
  const root=player.session.destination.scene.target;
  stage.maxCameraOrbit="auto auto 60m";
  if (mode==="vehicle-scene") frameVehicle(stage,root,33,58,1.18);
  else frameVehicle(stage,root,-55);
}
function resetView(resetDirection=true,geometry) {
  if(!geometry && target?.jp42) geometry=player.trialFrame();
  if(resetDirection) manualDirection=false;
  if (!player.frameCharacter({resetDirection,geometry})) defaultView(resetDirection);
}
function defaultView(resetDirection=true) {
  const {theta,phi}=stage.getCameraOrbit();
  stage.minCameraOrbit = "auto";
  stage.maxCameraOrbit = "auto";
  stage.cameraOrbit = resetDirection ? "0deg 83deg auto" : `${theta}rad ${phi}rad auto`;
  stage.cameraTarget = "auto auto auto";
  stage.fieldOfView = "auto";
  stage.jumpCameraToGoal();
}
byId("camera").addEventListener("click",()=>{
  if (ensemble?.controlled()) { ensemble.frame(); return; }
  if (largeProp) applyFraming(framingChoice);
  else if (framedMode==="driver" || framedMode==="vehicle-scene") frameActiveVehicle(framedMode);
  else if (framedMode==="vehicle") defaultView();
  else resetView();
});

await customElements.whenDefined("model-viewer");
player = new MotionPlayer(stage);
studioFitting=createFittingPanel({
  host:byId('fitting-host'),mobileAnchor:byId('compact-fitting'),scene:'动作室',
  current:()=>{
    const session=player.session;
    if(!active||!target?.id||!session||ensemble?.controlled())return null;
    return {id:target.id,key:target.id,label:title(target),root:session.destination.scene.model,clip:session.clip,clipLabel:clip && clipTitle(clip)};
  },
  busy:()=>exporting||checkingStudioActor||!modelLoading.hidden,
  changed:()=>{player.session?.destination.scene.queueRender();renderIdentities()},
  openPreview:(url,label)=>{
    openPreviewUrl(url,label);
    byId('fitting-limit').textContent=url.includes('actor=')?'仅本场 · 不存档、不写入 GLB':'示例预览 · 不应用';
    return {dialog:previewDialog,iframe:previewIframe};
  }
});
player.onAfterPose=()=>studioFitting.tick();
const lightPanel=byId("studio-lighting");
let lightOpened=false;
// Reset the relative adjustments before the direction reset notifies subscribers.
lightPanel.querySelector('.stage-lighting-reset').addEventListener('click',()=>{
  for(const input of toneInputs)input.value=input.defaultValue;
});
mountStageLightingPanel(lightPanel,lighting);
lightPanel.addEventListener("toggle",()=>{
  if (!lightPanel.open) return;
  if (!lightOpened) {
    lightOpened=true;
    if (!toonEnabled) enableStudioLight();
  }
  if (getComputedStyle(document.querySelector(".preview")).position==="sticky") {
    lightPanel.scrollIntoView({block:"start",inline:"nearest"});
  }
});
// Direction edits opt into the styled view. A reset keeps the current comparison state.
lightPanel.addEventListener("input",event=>{
  if (event.target.matches("[data-axis]")) toonEnabled=true;
},true);
lightPanel.addEventListener("click",event=>{
  if (event.target.closest("[data-preset]")) toonEnabled=true;
},true);
lighting.subscribe(applyStudioLight);
applyStudioLight();
window.baMotion = {
  setMotionEvents(events) {
    if (!active || !modelLoading.hidden || checkingStudioActor) throw Error("请等待动作加载完成");
    return player.setMotionEvents(events);
  },
  inspectMotionEvents:()=>player.session?.events?.inspect() ?? null,
  inspect:() => ({target:target?.id, donor:donor?.id, clip:clip?.name, active,
  source:donor?.sourceName, appearance:target?.sourceName, ...player.inspect(), ensemble:ensemble?.inspect()??null,
  ensembleInstances:ensemble?.inspectAll()??[]})};
let ensembleReady;
const addEnsemble = byId("ensemble-open");
if (addEnsemble && byId("ensemble-overlay") && byId("ensemble-controller")) {
  ensembleReady = import("./studio-ensemble.js").then(({setupStudioEnsemble})=>{
    ensemble=setupStudioEnsemble({
      stage, actors:()=>actors, gallery, lighting:studioLight,
      openGroups:button=>scenes.openLibrary('victory',button),
      solo:()=>({name:target?title(target):"",ready:active,busy:checkingStudioActor || !modelLoading.hidden}),
      changeControl(group) {
        if (!active) {
          if (group) {
            byId("binding").textContent = "合演就绪";
            message("");
          } else if (!ensemble?.hasGroups()) waitingForActor();
        }
      },
      updateTransport:transport,
    });
    addEnsemble.disabled=false;
  }).catch(()=>{addEnsemble.title="重新启动工作台服务以加载同场合演";});
}
if (emptyStudio) {
  byId("studioActions").hidden = false;
  randomActor.hidden = false;
  byId("camera").disabled = true;
  byId("binding").textContent = "正在读取角色库";
  message("正在读取角色库…",true);
  reportStudioStartup("loading");
  await refreshStudio({initial:true});
  if(studioParams.get('examples')==='1' && studioParams.get('demo')==='students' && !active && !readResume().target && !byId('student-demo').hidden)
    byId('student-demo').click();
  if (studioDemo) {
    await selectStudio(studioDemo.actor,studioDemo.donor,{playing:!studioDemo.group,time:.35});
    if (studioDemo.group && active) {
      await ensembleReady;
      await ensemble?.mount(studioDemo.group);
    }
  }
} else await refresh();
setInterval(transport, 125);
const {setup}=await import('/studio62.js')
flow62=setup({
 player,stage,panel:studioFitting,transport,renderIdentities,detail:studioActor,
 state:()=>({active,donor,target,clip,epoch,actors,busy:checkingStudioActor||exporting||ensemble?.controlled()||ensemble?.hasGroups()}),
 select:(a,d,name,play=true)=>selectStudio(a,d,{playing:play,time:0},{previousClip:{name,take62:true}}),
 replay:()=>perform({playing:player.session?.playing??true,time:0})
})
await flow62.start()
