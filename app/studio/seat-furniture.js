import {seatTrack, clipPlayer} from "./seat-timeline.js";
import {furnitureDriver} from "./seat-model.js";
import {seatParticles} from "./seat-particles.js";

// A furniture state owns its clips and ControlPlayable windows. Both stages
// use this same sampler. Only the interaction state has an actor on the seat.
export async function createFurnitureStates({scene, child, cfg, timeline, side, getJSON, loadModel}) {
  const [idle, sprites, emitters] = await Promise.all([
    cfg.idleTimeline ? getJSON(cfg.idleTimeline) : null,
    cfg.particles ? loadModel(cfg.particles.sprites) : null,
    cfg.particles ? getJSON(cfg.particles.emitters) : null
  ]);
  const states = new Map();
  async function add(name, data, windowUrl) {
    const track = data.furniture?.length ? seatTrack(data.furniture, data.duration,
      Boolean(data.communityInteraction || data.allowSparseTracks)) : null;
    let motion;
    if (!track && cfg.staticFurniture === true) {
      motion = {sample() {}};
    } else if (!track) {
      throw Error("未登记家具动作轨道");
    } else if (side) {
      const drivers = new Map(track.entries.map(({clip}) => [clip,
        furnitureDriver(child.model,side,{root:cfg.sidecar.root,animation:clip})]));
      motion = {sample(t) { const {entry,local}=track.at(t); drivers.get(entry.clip)(local); }};
    } else {
      motion = clipPlayer(child, track);
    }
    const windows = windowUrl ? await getJSON(windowUrl) : (data.fx ?? []);
    const effects = sprites && windows.length
      ? seatParticles(scene,child.model,sprites.model,emitters,windows,cfg.particles.intensityAlpha) : null;
    states.set(name, {duration:data.duration, motion, windows, effects});
  }
  const dispose = () => {
    for (const state of states.values()) {
      state.motion.stop?.();
      state.effects?.dispose();
    }
  };
  try {
    await add("interaction",timeline,cfg.particles?.interactionWindows);
    if (idle) await add("idle",idle,cfg.particles?.idleWindows);
  } catch (error) { dispose(); throw error; }
  let mode = idle ? "idle" : "interaction";
  return {
    get mode() { return mode; },
    get duration() { return states.get(mode).duration; },
    get windows() { return states.get(mode).windows; },
    setMode(next) {
      if (!states.has(next)) throw Error("家具没有这个状态 " + next);
      if (next === mode) return;
      const old = states.get(mode);
      old.motion.stop?.();
      old.effects?.(-Infinity);
      mode = next;
    },
    animate(t) { states.get(mode).motion.sample(t); },
    effects(t) { return states.get(mode).effects?.(t) ?? 0; },
    dispose
  };
}
