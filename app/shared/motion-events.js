// Lightweight, renderer-agnostic event timeline.
// The owner drives this object from its existing animation loop by calling update(seconds).
// It deliberately does not create a timer or audio node.

const finite = value => Number.isFinite(value) ? value : null;
const copy = value => structuredClone(value);

function normalize(entry, index) {
  if (!entry || typeof entry !== 'object') throw TypeError('motion event must be an object');
  const rawStart = finite(entry.time ?? entry.start);
  if (rawStart == null || rawStart < 0) throw RangeError('motion event time must be finite and non-negative');
  const start = rawStart;
  const endValue = entry.end ?? entry.stop;
  const rawEnd = endValue == null ? null : finite(endValue);
  if (endValue != null && (rawEnd == null || rawEnd <= start)) throw RangeError('motion event end must be greater than start');
  const end = rawEnd;
  const kind = String(entry.kind ?? entry.type ?? (end == null ? 'once' : 'state'));
  return {
    ...entry, id: String(entry.id ?? ('once-' + kind + '-' + index)), kind,
    time: start, start, ...(end == null ? {} : {end}),
    payload: copy(entry.payload ?? entry.value ?? null),
  };
}

export function createMotionEventTrack({events = [], loop = false, duration = 0,
  onEvent, onStateChange, onLoop} = {}) {
  const initialDuration = finite(duration);
  if (initialDuration == null || initialDuration < 0) throw RangeError('duration must be finite and non-negative');
  duration = initialDuration;
  let track = [], current = 0, previous = 0, playing = false;
  let fired = new Set(), activeKey = '', generation = 0, context = null;
  let onceEvents = [];
  const replace = next => {
    const seen = new Set();
    if (!Array.isArray(next)) throw TypeError('motion events must be an array');
    const replacement = Array.from(next, normalize);
    for (const event of replacement) {
      if (seen.has(event.id)) throw Error('duplicate motion event id: ' + event.id);
      seen.add(event.id);
    }
    track = replacement.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    onceEvents = track.filter(event => event.end == null);
  };
  const states = time => track.filter(event => event.end != null && event.start <= time && time < event.end);
  const stateKey = rows => JSON.stringify(rows.map(event => event.id));
  const notifyStates = (force = false) => {
    const rows = states(current), key = stateKey(rows);
    if (!force && key === activeKey) return false;
    activeKey = key;
    onStateChange?.(copy(rows),
      {time: current, context: copy(context), generation});
    return true;
  };
  const emit = event => onEvent?.(copy(event),
    {time: event.time, context: copy(context), generation});
  const rewind = (time, {emitState = true} = {}) => {
    const next = finite(time);
    if (next == null || next < 0) throw RangeError('seek time must be finite and non-negative');
    previous = current = next;
    fired = new Set(); activeKey = '';
    if (emitState) notifyStates(true);
  };
  const api = {
    setEvents(next = [], options = {}) {
      const time = options.time ?? 0;
      if (finite(time) == null || time < 0) throw RangeError('invalid event track time');
      if (options.duration != null) {
        const nextDuration = finite(options.duration);
        if (nextDuration == null || nextDuration < 0) throw RangeError('duration must be finite and non-negative');
      }
      replace(next);
      duration = options.duration ?? duration;
      generation += 1; rewind(time, {emitState: options.emitState !== false});
      return api;
    },
    clear({emitState = true} = {}) {
      track = []; onceEvents = []; generation += 1; fired.clear(); activeKey = '';
      if (emitState) onStateChange?.([], {time: current, context: copy(context), generation});
      return api;
    },
    setContext(value) {
      context = value == null ? null : copy(value); generation += 1;
      track = []; onceEvents = []; fired.clear(); activeKey = '';
      onStateChange?.([], {time: current, context: copy(context), generation});
      return api;
    },
    play() { playing = true; return api; },
    pause() { playing = false; return api; },
    seek(time, options = {}) { rewind(time, {emitState: options.emitState !== false}); return api; },
    update(time, options = {}) {
      if (!playing) return api;
      const rawNext = finite(time);
      if (rawNext == null || rawNext < 0) throw RangeError('update time must be finite and non-negative');
      const next = rawNext, emitOnce = options.emitOnce !== false;
      const emitRange = (lo, hi, includeStart) => {
        if (!emitOnce) return;
        for (const event of onceEvents) {
          const crossed = includeStart ? event.time >= lo && event.time <= hi : event.time > lo && event.time <= hi;
          if (crossed && !fired.has(event.id)) {
            fired.add(event.id); emit(event);
          }
        }
      };
      previous = current;
      if (options.wrapped === true) {
        if (duration <= 0) throw RangeError('wrapped update requires a positive duration');
        emitRange(current, duration, false);
        fired.clear();
        current = next;
        emitRange(0, current, true);
        onLoop?.({from: previous, to: current, duration, context, generation});
      } else {
        if (next < current) {
          if (!loop) throw RangeError('backward update requires wrapped:true or seek()');
          emitRange(current, duration > 0 ? duration : next, false);
          fired.clear(); current = next; emitRange(0, current, true);
          onLoop?.({from: previous, to: current, duration, context, generation});
        } else {
          current = next; emitRange(previous, current, previous === 0);
        }
      }
      notifyStates(false); return api;
    },
    reset(options = {}) { rewind(0, options); return api; },
    setLoop(value) { loop = Boolean(value); return api; },
    get playing() { return playing; },
    get time() { return current; },
    inspect() {
      return {time: current, previous, playing, loop, duration, context: copy(context),
        events: copy(track),
        fired: [...fired], active: states(current).map(event => event.id), generation};
    },
    dispose() { track = []; onceEvents = []; fired.clear(); activeKey = ''; playing = false; context = null; },
  };
  api.setEvents(events, {duration, emitState: false});
  return api;
}

export default createMotionEventTrack;
