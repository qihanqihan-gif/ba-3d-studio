// Single-seat timelines have independent actor and furniture tracks. Clip-local
// time restarts even when adjacent Timeline entries reference the same clip.
export function seatTrack(entries, duration, sparse = false) {
  const sorted = [...entries].sort((a, b) => a.start - b.start);
  if (!Number.isFinite(duration) || duration <= 0) throw Error("单席时间轴时长无效");
  let end = 0;
  for (const row of sorted) {
    if (!row.clip || ![row.start, row.duration, row.clipIn ?? 0, row.speed ?? 1].every(Number.isFinite)
      || row.start < 0 || (!sparse && Math.abs(row.start - end) > 1e-5) || row.duration <= 0 || (row.speed ?? 1) <= 0
      || (row.holdAfter != null && (!Number.isFinite(row.holdAfter) || row.holdAfter < 0 || row.holdAfter > row.duration))) {
      throw Error("单席时间轴存在空段、重叠或未支持的片速，请核对原包");
    }
    end = row.start + row.duration;
  }
  if (!sorted.length || (!sparse && Math.abs(end - duration) > 1e-5)) throw Error("单席时间轴未覆盖整段互动");
  // Imported tracks may start late, overlap, or end before the other participant.
  // Hold the nearest endpoint in a gap and give a newly started clip precedence.
  return {entries: sorted, sparse, at(time) {
    const entry = sorted.findLast(row => row.start <= time + 1e-9) || sorted[0];
    const elapsed = Math.max(0, Math.min(entry.holdAfter ?? entry.duration, time - entry.start));
    return {entry, local: (entry.clipIn ?? 0) + elapsed * (entry.speed ?? 1)};
  }};
}

export function clipPlayer(model, track) {
  const clips = new Map();
  for (const entry of track.entries) {
    const clip = model.animationsByName.get(entry.clip);
    if (!clip || (!track.sparse && (entry.clipIn ?? 0) + (entry.holdAfter ?? entry.duration) * (entry.speed ?? 1) > clip.duration + .04))
      throw Error("片段缺失或原片短于时间窗 " + entry.clip);
    clips.set(entry.clip, clip);
  }
  let action = null;
  return {clips, stop() { action?.stop(); action = null; }, sample(time) {
    const {entry, local} = track.at(time), clip = clips.get(entry.clip);
    const next = model.mixer.clipAction(clip, model.model);
    if (action !== next || !next.isScheduled()) {
      action?.stop();
      action = next;
      action.reset().play();
    }
    // Sample the closed source interval without letting Three loop on its endpoint.
    action.paused = true;
    action.time = Math.min(Math.max(0, clip.duration - 1e-7), local);
    model.mixer.update(0);
    return {clip, local: action.time, start: entry.start};
  }};
}

export function mouthEvents(track, byClip = {}) {
  const events = [];
  for (const entry of track.entries) {
    for (const event of byClip[entry.clip] || []) {
      const offset = (event.time - (entry.clipIn ?? 0)) / (entry.speed ?? 1);
      if (offset >= -1e-7 && offset <= entry.duration + 1e-7)
        events.push({time: entry.start + Math.max(0, offset), code: event.code});
    }
  }
  return events.sort((a, b) => a.time - b.time);
}
