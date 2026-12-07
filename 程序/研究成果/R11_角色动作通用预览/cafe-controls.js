import {setupCafeFloorMap} from "./cafe-floor-map.js";
import {ANCHOR_LIMITS as limits} from "./cafe-placement.js";

function numberInRange(value, key, fallback) {
  const n = Number(value);
  if (!String(value).trim() || !Number.isFinite(n)) return fallback;
  return Math.max(-limits[key], Math.min(limits[key], n));
}

// Public implementation. It keeps the DOM state separate from the parent
// runtime and serializes actor switches per scene so stale responses cannot
// roll a newer selection back.
export function setupCafeControls({
  actors = [], scenes = [], initial = {}, applyLayout = () => {}, changeActor = () => true, setMode, getMode,
  addScene = async () => {}, removeScene = () => {}, save = async () => {}, setPlaying = () => {}, seek = () => {}, resetView = () => {},
  footprints = () => new Map(),
} = {}) {
  const actorList = actors.filter((actor) => actor && actor.id);
  const sceneList = scenes;
  const layout = structuredClone(initial);
  const groups = document.getElementById("groups");
  const status = document.getElementById("status");
  const feedback = document.getElementById("feedback");
  const saveButton = document.getElementById("save");
  const addFurniture = document.getElementById("add-furniture");
  const addFurnitureButton = document.getElementById("add-furniture-button");
  const freeChoice = document.getElementById("add-placement-note");
  const freeButton = document.getElementById("add-free");
  const playButton = document.getElementById("play");
  const timeInput = document.getElementById("time");
  const readout = document.getElementById("readout");
  let playing = false;
  let saving = false;
  let pending = 0;
  let adding = false;
  const requests = new Map();
  const sections = new Map();
  const floorMap = setupCafeFloorMap({rows: layout.groups, scenes, footprints, commit: commitPlacement});
  function refreshAddOptions() {
    if (!addFurniture) return;
    const available=sceneList.filter(scene=>!layout.groups.some(row=>row.scene===scene.id));
    addFurniture.replaceChildren(...available.map(scene=>new Option(scene.name,scene.id)));
    addFurniture.parentElement.hidden=!available.length;
  }

  const message = (text, kind = "") => {
    feedback.textContent = text;
    feedback.className = `feedback ${kind}`.trim();
  };
  const refreshSave = () => {
    const busy=saving || pending>0 || adding;
    saveButton.disabled=busy;
    floorMap?.setSaving(saving);
    if (addFurnitureButton) addFurnitureButton.disabled=busy || !addFurniture.options.length;
    if (addFurniture) addFurniture.disabled=busy;
    if (freeButton) freeButton.disabled=busy;
    for (const button of groups.querySelectorAll(".remove-furniture")) button.disabled=busy;
  };
  const apply = (row) => applyLayout(row.scene, { x: row.x, z: row.z, yaw: row.yaw });

  function commitPlacement(row, candidate) {
    apply(candidate);
    const section = sections.get(row.scene);
    for (const field of ["x", "z", "yaw"]) {
      row[field] = candidate[field];
      section.querySelector(`[data-field="${field}"]`).value = row[field];
    }
    message("");
  }

  function render() {
    refreshAddOptions();
    groups.replaceChildren();
    sections.clear();
    layout.groups.forEach((row, index) => {
      const scene = sceneList.find(item => item.id === row.scene) || {id: row.scene, name: row.scene};
      const section = document.createElement("section");
      section.className = "group";
      section.innerHTML = `<div class="group-title"><span></span>${index >= 2 ? '<button type="button" class="remove-furniture">移出</button>' : ''}</div>
        <div class="field-grid">
          <label class="field actor">演员<select data-field="actor">${actorList.map((actor) =>
            `<option value="${String(actor.id).replaceAll('"', "&quot;")}">${String(actor.name || actor.id).replaceAll("<", "&lt;")}</option>`).join("")}</select></label>
          <label class="field">X 位置<input data-field="x" type="number" min="${-limits.x}" max="${limits.x}" step="0.01"></label>
          <label class="field">Z 位置<input data-field="z" type="number" min="${-limits.z}" max="${limits.z}" step="0.01"></label>
          <label class="field">朝向 °<input data-field="yaw" type="number" min="${-limits.yaw}" max="${limits.yaw}" step="1"></label>
        </div>`;
      section.querySelector(".group-title span").textContent=scene.name;
      if (scene.idleTimeline) {
        const button=document.createElement("button");
        button.type="button";
        button.dataset.modeScene=row.scene;
        button.textContent=getMode(row.scene)==="idle"?"开始互动":"退出互动";
        button.onclick=()=>setMode(row.scene,getMode(row.scene)==="idle"?"interaction":"idle");
        section.querySelector(".group-title").append(button);
      }
      section.querySelectorAll("[data-field]").forEach((control) => {
        const field = control.dataset.field;
        control.value = row[field];
        control.addEventListener("change", () => edit(index, field, control));
        if (field !== "actor") control.addEventListener("keydown", (event) => {
          if (event.key === "Enter") { event.preventDefault(); control.blur(); }
        });
      });
      groups.append(section);
      sections.set(row.scene, section);
      section.querySelector(".remove-furniture")?.addEventListener("click", () => {
        removeScene(row.scene);
        layout.groups.splice(index,1);
        render();
        message("家具已移出", "ok");
      });
    });
    floorMap?.refreshOptions();
    refreshSave();
  }

  addFurniture?.addEventListener("change", () => { if (freeChoice) freeChoice.hidden=true; });
  async function addFurnitureAtFreeSpot(allowOverlap) {
    const def = sceneList.find(row => row.id === addFurniture?.value);
    if (adding || pending || saving || !def || layout.groups.some(row => row.scene === def.id)) return;
    const row = {scene:def.id, actor:def.defaultActor || actorList[0]?.id, x:0, z:0, yaw:0};
    adding = true; refreshSave();
    try {
      if (freeChoice) freeChoice.hidden=true;
      const result = await addScene(row, {allowOverlap});
      if (result?.needsFreePlacement) {
        if (freeChoice && addFurniture.value===def.id) {
          freeChoice.querySelector("p").textContent=result.warning;
          freeChoice.dataset.scene=def.id;
          freeChoice.hidden=false;
        }
        return;
      }
      layout.groups.push(row);
      render();
      if (result?.warning) message(result.warning, "warning");
      else message("家具已添加", "ok");
    }
    catch (error) { message(error.message || "家具添加失败", "error"); }
    finally { adding = false; refreshSave(); }
  }
  addFurnitureButton?.addEventListener("click",()=>addFurnitureAtFreeSpot(false));
  freeButton?.addEventListener("click",()=>{
    if (freeChoice.dataset.scene===addFurniture.value) addFurnitureAtFreeSpot(true);
  });

  async function edit(index, field, control) {
    const row = layout.groups[index];
    const oldValue = row[field];
    const next = field === "actor" ? control.value : numberInRange(control.value, field, oldValue);
    control.value = next;
    if (field !== "actor") {
      row[field] = next;
      try { apply(row); message("布局已应用", "ok"); }
      catch (error) { row[field] = oldValue; control.value = oldValue; message(error.message, "error"); }
      floorMap?.updateFromFields(row);
      return;
    }

    const token = (requests.get(row.scene) || 0) + 1;
    requests.set(row.scene, token);
    pending += 1;
    refreshSave();
    control.disabled = true;
    try {
      const accepted = await changeActor(row.scene, next);
      if (requests.get(row.scene) !== token) return;
      if (accepted === false) throw new Error("演员切换未完成");
      row.actor = next;
      message("演员已切换", "ok");
    } catch (error) {
      if (requests.get(row.scene) === token) {
        row.actor = oldValue;
        control.value = oldValue;
        message(error.message || "演员切换失败，已恢复", "error");
      }
    } finally {
      pending = Math.max(0, pending - 1);
      refreshSave();
      if (requests.get(row.scene) === token) control.disabled = false;
    }
  }

  playButton.addEventListener("click", () => {
    playing = !playing;
    setPlaying(playing);
    playButton.textContent = playing ? "暂停" : "播放";
    status.textContent = playing ? "播放中" : "已暂停";
  });
  timeInput.min = "0";
  timeInput.max = "60";
  timeInput.addEventListener("input", () => {
    playing = false; setPlaying(false); playButton.textContent = "播放";
    const value = Number(timeInput.value); seek(value); updateClock(value, false);
  });
  document.getElementById("reset").addEventListener("click", () => {
    playing = false; setPlaying(false); playButton.textContent = "播放"; seek(0); updateClock(0, false);
  });
  document.getElementById("reset-view").addEventListener("click", resetView);
  saveButton.addEventListener("click", async () => {
    if (saving || pending > 0 || adding) return;
    saving = true; refreshSave();
    try { await save(structuredClone(layout)); message("布局已保存", "ok"); }
    catch (error) { message(error.message || "保存失败", "error"); }
    finally { saving = false; refreshSave(); }
  });

  function updateClock(seconds, isPlaying) {
    const value = Number(seconds);
    if (Number.isFinite(value)) {
      timeInput.max = String(Math.max(60, Math.ceil(value)));
      timeInput.value = String(Math.max(0, value));
      readout.textContent = `${value.toFixed(2)} / ${Number(timeInput.max).toFixed(2)} s`;
    }
    if (typeof isPlaying === "boolean" && isPlaying !== playing) {
      playing = isPlaying;
      playButton.textContent = playing ? "暂停" : "播放";
      status.textContent = playing ? "播放中" : "已暂停";
    }
  }

  render();
  document.getElementById("reset-view").disabled = false;
  document.getElementById("reset").disabled = false;
  playButton.disabled = false;
  timeInput.disabled = false;
  refreshSave();
  status.textContent = "可编辑";
  return {
    updateMode(id,mode) {
      const button=groups.querySelector(`[data-mode-scene="${CSS.escape(id)}"]`);
      if(button) button.textContent=mode==="idle"?"开始互动":"退出互动";
    },
    getLayout: () => structuredClone(layout),
    updateClock,
    setRoomStatus: (text) => { document.getElementById("room-status").textContent = text || ""; },
  };
}
