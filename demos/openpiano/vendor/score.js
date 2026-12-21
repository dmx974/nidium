// Adapted from qiao/openpiano (fd63b7a). MIT, see ../licenses/OpenPiano.txt.
// Nidium Thread copies a function into an isolated realm without imports.
// The same solver is used synchronously by the native rig tests below.
export function scoreWorker(job) {
// score/src/midi/parse.ts
var tail = 1.5;
var Reader = class {
  position = 0;
  bytes;
  constructor(bytes) {
    this.bytes = bytes;
  }
  get done() {
    return this.position === this.bytes.length;
  }
  byte() {
    if (this.done) throw new Error("The MIDI file ends inside an event.");
    return this.bytes[this.position++];
  }
  number(length) {
    let value = 0;
    while (length--) value = 256 * value + this.byte();
    return value;
  }
  variable() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const next = this.byte();
      value = 128 * value + (next & 127);
      if (next < 128) return value;
    }
    throw new Error("The MIDI file contains an invalid event length or time.");
  }
  take(count) {
    const end = this.position + count;
    if (end > this.bytes.length) throw new Error("Part of the MIDI file is missing.");
    const bytes = this.bytes.subarray(this.position, end);
    this.position = end;
    return bytes;
  }
};
function clean(value) {
  return value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, 128);
}
function readTrack(reader, track, events) {
  let name = "";
  let tick = 0;
  let running = 0;
  let ended = false;
  while (!reader.done) {
    tick += reader.variable();
    const first = reader.byte();
    if (first >= 128) running = first < 240 ? first : 0;
    if (first === 255) {
      const type = reader.byte();
      const payload = reader.take(reader.variable());
      if (type === 47) {
        ended = true;
        break;
      }
      if (type === 3 && track === 0 && !name) {
        const decoded = typeof TextDecoder === "function" ? new TextDecoder().decode(payload.subarray(0, 512)) : String.fromCharCode(...payload.subarray(0, 512));
        name = clean(decoded);
      }
      if (type === 81) {
        const tempo = payload.length === 3 ? new Reader(payload).number(3) : 0;
        if (!tempo) throw new Error("The MIDI file contains an invalid tempo.");
        events.push({ tick, track, status: 255, key: 0, value: tempo });
      }
    } else if (first === 240 || first === 247) {
      reader.take(reader.variable());
    } else {
      if (!running) throw new Error("The MIDI file contains an invalid event status.");
      const command = running >> 4;
      const key = first < 128 ? first : reader.byte();
      const value = command === 12 || command === 13 ? 0 : reader.byte();
      if (key > 127 || value > 127) throw new Error("The MIDI event has invalid data.");
      const relevantControl = command === 11 && (key === 64 || key === 120 || key === 121 || key >= 123);
      if (command === 8 || command === 9 || relevantControl) {
        events.push({ tick, track, status: running, key, value });
      }
    }
    if (events.length > 1e6) throw new Error("This MIDI file has more than one million events.");
  }
  return { name, tick, ended };
}
function timeUnit(division) {
  if (!division) throw new Error("The MIDI file has no timing resolution.");
  if (division < 32768) return 0;
  const code = 256 - (division >> 8);
  const subframes = division & 255;
  if (![24, 25, 29, 30].includes(code) || subframes === 0) {
    throw new Error("The MIDI file has an invalid frame rate.");
  }
  return 1 / ((code === 29 ? 3e4 / 1001 : code) * subframes);
}
function titleFor(name, fileName) {
  const stem = clean(fileName.replace(/^.*[\\/]/, "").replace(/\.(midi?|kar)$/i, ""));
  if (!name || /^(tempo( track)?|conductor|piano|grand piano|untitled|track[ _-]*\d*)$/i.test(name)) {
    return stem || "Untitled";
  }
  return name;
}
function parseMidi(data, fileName, includePercussion = false) {
  if (data.byteLength > 64 * 1024 * 1024) throw new Error("Choose a MIDI file smaller than 64 MB.");
  const file = new Reader(new Uint8Array(data));
  if (data.byteLength < 14 || file.number(4) !== 1297377380) {
    throw new Error("Choose a Standard MIDI File (.mid or .midi).");
  }
  const header = new Reader(file.take(file.number(4)));
  const format = header.number(2);
  const count = header.number(2);
  const division = header.number(2);
  if (format !== 0 && format !== 1) throw new Error("Use a MIDI format 0 or 1 file.");
  if (!count || !format && count !== 1) throw new Error("The MIDI track count is invalid.");
  const fixedStep = timeUnit(division);
  const events = [];
  const warnings = [];
  let tracks = 0;
  let title = "";
  let lastTick = 0;
  let missingEnd = false;
  while (tracks < count) {
    if (file.done) throw new Error("A MIDI track is missing.");
    const id = file.number(4);
    const bytes = file.take(file.number(4));
    if (id !== 1297379947) continue;
    const info = readTrack(new Reader(bytes), tracks++, events);
    title ||= info.name;
    lastTick = Math.max(lastTick, info.tick);
    missingEnd ||= !info.ended;
  }
  if (missingEnd) warnings.push("A track has no end marker.");
  events.sort((a, b) => a.tick - b.tick);
  const hasMelody = events.some(
    ({ status, value }) => status >> 4 === 9 && status !== 153 && value > 0
  );
  const attacks = [];
  const pedals = [];
  const held = Array.from({ length: 16 }, () => new Map());
  const damper = new Map();
  let outside = 0;
  let percussion = 0;
  let seconds = 0;
  let previousTick = 0;
  let step2 = fixedStep || 0.5 / division;
  const tempos = [{time:0,bpm:120}];
  function lift(channel) {
    const start = damper.get(channel);
    if (start == null) return;
    if (seconds > start) pedals.push({ time: start, duration: seconds - start, channel });
    damper.delete(channel);
  }
  function releaseAll(channel, minimum = 1e-3) {
    for (const queue of held[channel].values()) {
      for (const note of queue) note.duration = Math.max(minimum, seconds - note.time);
    }
    held[channel].clear();
  }
  for (const { tick, status, key, value, track } of events) {
    seconds += (tick - previousTick) * step2;
    previousTick = tick;
    if (status === 255) {
      const bpm=60000000/value;
      const last=tempos.at(-1);
      if(seconds===last.time)last.bpm=bpm;
      else if(bpm!==last.bpm)tempos.push({time:seconds,bpm});
      if (!fixedStep) step2 = value / 1e6 / division;
      continue;
    }
    const channel = status & 15;
    const command = status >> 4;
    if (hasMelody && channel === 9 && !includePercussion) {
      if (command === 9 && value > 0) percussion++;
      continue;
    }
    if (command === 11) {
      if (key === 64 && value >= 64) {
        if (!damper.has(channel)) damper.set(channel, seconds);
      } else if (key === 64 || key === 120 || key === 121) {
        lift(channel);
      }
      if (key === 120 || key >= 123) releaseAll(channel);
      continue;
    }
    const attack = command === 9 && value > 0;
    if (key < 21 || key > 108) {
      if (attack) outside++;
      continue;
    }
    const active = held[channel];
    const queue = active.get(key) ?? [];
    if (attack) {
      if (queue.length >= 256) throw new Error("Too many notes overlap on one key.");
      const note = {
        id: 0,
        pitch: key,
        time: seconds,
        duration: 0,
        velocity: value / 127,
        channel,
        track
      };
      attacks.push(note);
      queue.push(note);
      active.set(key, queue);
    } else if (queue.length) {
      const index = Math.max(
        0,
        queue.findIndex((note2) => note2.track === track)
      );
      const [note] = queue.splice(index, 1);
      note.duration = Math.max(1e-3, seconds - note.time);
      if (!queue.length) active.delete(key);
    }
  }
  if (!attacks.length) throw new Error("No notes are in the 88-key piano range (A0 to C8).");
  if (outside)
    warnings.push(`Skipped ${outside} ${outside === 1 ? "note" : "notes"} outside A0 to C8.`);
  if (percussion) warnings.push("Skipped the percussion part on MIDI channel 10.");
  seconds += (lastTick - previousTick) * step2;
  if (held.some((keys) => keys.size))
    warnings.push("Some notes have no release. They stop at the end.");
  for (let channel = 0; channel < 16; channel++) {
    releaseAll(channel, 0.25);
    lift(channel);
  }
  const notes = [];
  let duration = 0;
  attacks.sort((a, b) => a.time - b.time || a.pitch - b.pitch);
  for (const note of attacks) {
    duration = Math.max(duration, note.time + note.duration);
    const last = notes.at(-1);
    if (last && last.time === note.time && last.pitch === note.pitch) {
      last.velocity = Math.max(last.velocity, note.velocity);
      last.duration = Math.max(last.duration, note.duration);
    } else {
      note.id = notes.length;
      notes.push(note);
    }
  }
  pedals.sort((a, b) => a.time - b.time || a.channel - b.channel);
  for (const pedal of pedals) duration = Math.max(duration, pedal.time + pedal.duration);
  return { notes, pedals, tempos, title: titleFor(title, fileName), duration: duration + tail, warnings };
}

// fingering/src/reach.ts
var inset = 1.5 / 23.5;
var centers = [0, 0.5 - inset, 1, 1.5 + inset, 2, 3, 3.5 - inset, 4, 4.5, 5, 5.5 + inset, 6];
var x = Array.from(
  { length: 128 },
  (_, pitch) => Math.floor(pitch / 12) * 7 + centers[pitch % 12]
);
var black = x.map((center) => !Number.isInteger(center));
var side = (hand) => hand === "right" ? 1 : -1;
var square = (n) => n * n;
var DEFAULT_MOVE_MODEL = {
  hardK: 800,
  softK: 250,
  sameFingerMinSec: 0.14,
  sameFingerFloorSec: 0.125,
  nextFingerMinSec: 0.085,
  nextFingerFloorSec: 0.062
};
var HAND_PRESETS = {
  rig: 197,
  small: 201,
  standard: 210,
  large: 226,
  soloist: 241
};
var rest = [
  [],
  [0, 0, 2.25, 3.2, 4.25, 5.15],
  [0, 0, 0, 1, 2, 3.1],
  [0, 0, 0, 0, 1, 2],
  [0, 0, 0, 0, 0, 1.05]
];
var simultaneousMin = [
  [],
  [0, 0, 0.4, 0.4, 1.42, 2.1],
  [0, 0, 0, 0.4, 0.85, 1.42],
  [0, 0, 0, 0, 0.4, 0.85],
  [0, 0, 0, 0, 0, 0.4]
];
var sequentialMin = [
  [],
  [0, 0, -4, -3.5, -2.5, -1],
  [0, 0, 0, 0.4, 0.85, 1.42],
  [0, 0, 0, 0, 0.4, 0.85],
  [0, 0, 0, 0, 0, 0.4]
];
function createHandProfile(spanMm = HAND_PRESETS.rig, whiteKeyMm = 23.5) {
  const max15 = Math.max(7.2, (spanMm - 5) / whiteKeyMm);
  const maxByPair = {
    "1-2": max15 * 0.62,
    "1-3": max15 * 0.8,
    "1-4": max15 * 0.9,
    "1-5": max15,
    "2-3": 3,
    "2-4": 4,
    "2-5": 6,
    "3-4": 2.12,
    "3-5": 4,
    "4-5": 3
  };
  const pairs = {};
  for (let f = 1; f <= 4; f = f + 1) {
    for (let g = f + 1; g <= 5; g = g + 1) {
      const key = `${f}-${g}`;
      const maxPrac = maxByPair[key];
      const maxComf = Math.max(rest[f][g], maxPrac - 1.17);
      const maxRel = f === 1 ? Math.max(rest[f][g], maxPrac - 2) : Math.min(maxComf, 1.17 * (g - f));
      const minRel = f === 1 ? Math.max(0.58, rest[f][g] - 1.17) : 0.58 * (g - f);
      const seqMinPrac = sequentialMin[f][g];
      const seqMinComf = f === 1 ? seqMinPrac + 1.17 : simultaneousMin[f][g];
      pairs[key] = {
        simultaneous: {
          minPrac: simultaneousMin[f][g],
          minComf: simultaneousMin[f][g],
          minRel,
          maxRel,
          maxComf,
          maxPrac
        },
        sequential: {
          minPrac: seqMinPrac,
          minComf: seqMinComf,
          minRel,
          maxRel,
          maxComf,
          maxPrac
        }
      };
    }
  }
  return { spanMm, whiteKeyMm, maxSpanWk: max15, pairs };
}
var defaultHand = createHandProfile(HAND_PRESETS.rig);
var handSpan = defaultHand.maxSpanWk;
var settled = 0.25;
function inTime(distance, dt, model = DEFAULT_MOVE_MODEL) {
  return distance - handSpan <= model.hardK * dt * dt;
}
function moveEffort(distance, dt, model = DEFAULT_MOVE_MODEL) {
  const excess = distance - handSpan;
  if (excess <= 0 || dt >= settled) return 0;
  const t2 = Math.max(1e-5, dt * dt);
  const k = excess / t2;
  if (k <= model.softK) return 0;
  const frac = Math.min(1, (k - model.softK) / (model.hardK - model.softK));
  return 6 * frac * frac;
}
function canHold(f, g, distance, profile = defaultHand) {
  if (f === g) return false;
  const lo = f < g ? f : g;
  const hi = f < g ? g : f;
  const d = f < g ? distance : -distance;
  const lim = profile.pairs[`${lo}-${hi}`].simultaneous;
  return d >= lim.minPrac && d <= lim.maxPrac;
}
function canStep(f, g, distance, profile = defaultHand) {
  if (f === g) return true;
  const lo = f < g ? f : g;
  const hi = f < g ? g : f;
  const d = f < g ? distance : -distance;
  const lim = profile.pairs[`${lo}-${hi}`].sequential;
  return d >= lim.minPrac && d <= lim.maxPrac;
}
function strain(f, g, distance, profile = defaultHand) {
  const lim = profile.pairs[`${f}-${g}`].simultaneous;
  const delta = distance - rest[f][g];
  let cost;
  if (f === 1) {
    const extra = Math.max(0, delta - 0.8);
    cost = 0.09 * delta * delta + 0.29 * extra * extra;
  } else {
    const effort2 = delta < 0 ? 0.85 : f === 3 && g === 4 ? 2.65 : 1.45;
    cost = effort2 * delta * delta;
  }
  if (distance > lim.maxComf) {
    cost += 1.6 * (distance - lim.maxComf);
  }
  return cost;
}
var grips = Array.from({ length: 6 }, () => []);
for (let mask = 0; mask < 32; mask++) {
  const fingers = [1, 2, 3, 4, 5].filter((f) => mask & 1 << f - 1);
  grips[fingers.length].push(fingers);
}
function fits(notes, hand, grip, profile = defaultHand) {
  const step2 = side(hand);
  const start = step2 === 1 ? 0 : notes.length - 1;
  for (let j = 1; j < notes.length; j++) {
    const high = x[notes[start + j * step2].pitch];
    for (let i = 0; i < j; i++) {
      const distance = step2 * (high - x[notes[start + i * step2].pitch]);
      if (!canHold(grip[i], grip[j], distance, profile)) return false;
    }
  }
  return true;
}
function softStretchPenalty(notes, hand, grip, profile = defaultHand) {
  const step2 = side(hand);
  const start = step2 === 1 ? 0 : notes.length - 1;
  let penalty = 0;
  for (let j = 1; j < notes.length; j++) {
    const high = x[notes[start + j * step2].pitch];
    for (let i = 0; i < j; i++) {
      const d = step2 * (high - x[notes[start + i * step2].pitch]);
      if (d <= 0) return Infinity;
      const lim = profile.pairs[`${grip[i]}-${grip[j]}`].simultaneous;
      if (d > lim.maxPrac)
        penalty += 20 * (d - lim.maxPrac);
      else if (d < lim.minPrac) penalty += 20 * (lim.minPrac - d);
    }
  }
  return penalty;
}
function canPlay(notes, hand, profile = defaultHand) {
  if (notes.length > 5) return false;
  return grips[notes.length].some((grip) => fits(notes, hand, grip, profile));
}
function choices(notes, hand, profile = defaultHand) {
  const options = grips[notes.length].filter((grip) => fits(notes, hand, grip, profile));
  return hand === "right" ? options : options.map((grip) => [...grip].reverse());
}
function choicesWithFallback(notes, hand, profile = defaultHand) {
  const strict = choices(notes, hand, profile);
  if (strict.length) return strict.map((grip) => ({ grip, stretchPenalty: 0 }));
  if (notes.length > 5) return [];
  const scored = grips[notes.length].map((grip) => ({
    grip: hand === "right" ? grip : [...grip].reverse(),
    stretchPenalty: softStretchPenalty(notes, hand, grip, profile)
  })).filter((item) => Number.isFinite(item.stretchPenalty)).sort((a, b) => a.stretchPenalty - b.stretchPenalty);
  return scored.slice(0, 4);
}

// fingering/src/attacks.ts
function byTime(a, b) {
  return a.time - b.time || a.pitch - b.pitch || a.id - b.id;
}
function splits(notes) {
  const options = [];
  for (let i = Math.max(0, notes.length - 5); i <= Math.min(notes.length, 5); i++) {
    if (canPlay(notes.slice(0, i), "left") && canPlay(notes.slice(i), "right")) options.push(i);
  }
  return options;
}
function selections(notes, hand) {
  const left = hand === "left";
  const step2 = left ? 1 : -1;
  const result = [];
  const keys = [];
  const weights = notes.map(
    (note, i) => 100 + note.velocity * 2 + Math.min(1, note.duration) + (i === 0 || i === notes.length - 1 ? 6 : 0)
  );
  let best = { weight: 0, notes: [] };
  function include(index, weight) {
    if (left) keys.unshift(notes[index]);
    else keys.push(notes[index]);
    if (canPlay(keys, hand)) {
      const total = weight + weights[index];
      if (total > best.weight) best = { weight: total, notes: keys.slice() };
      if (keys.length < 5) {
        for (let next = index - step2; notes[next] !== void 0; next -= step2) {
          const count = left ? next + 1 : notes.length - next;
          if (total + Math.min(count, 5 - keys.length) * 109 <= best.weight) break;
          const first = keys[left ? keys.length - 1 : 0];
          if (Math.abs(x[first.pitch] - x[notes[next].pitch]) > handSpan) break;
          include(next, total);
        }
      }
    }
    if (left) keys.shift();
    else keys.pop();
  }
  result[left ? 0 : notes.length] = best;
  for (let i = left ? 0 : notes.length - 1; notes[i] !== void 0; i += step2) {
    include(i, 0);
    result[left ? i + 1 : i] = best;
  }
  return result;
}
function playableSubset(notes) {
  const left = selections(notes, "left");
  const right = selections(notes, "right");
  let best = 0;
  for (let i = 1; i <= notes.length; i++) {
    if (left[i].weight + right[i].weight > left[best].weight + right[best].weight) best = i;
  }
  return [...left[best].notes, ...right[best].notes];
}
function groupAttacks(source) {
  const ordered = source.filter(
    (note) => Number.isInteger(note.pitch) && note.pitch >= 21 && note.pitch <= 108 && Number.isFinite(note.time) && Number.isFinite(note.duration) && note.duration > 0
  );
  ordered.sort(byTime);
  const groups = [];
  for (let i = 0; i < ordered.length; ) {
    const time = ordered[i].time;
    const unique = new Map();
    do {
      const note = ordered[i++];
      const other = unique.get(note.pitch);
      if (!other || note.time === other.time && (note.duration > other.duration || note.duration === other.duration && note.velocity > other.velocity)) {
        unique.set(note.pitch, note);
      } else if (note.time + note.duration > other.time + other.duration) {
        unique.set(note.pitch, { ...other, duration: note.time + note.duration - other.time });
      }
    // Keep consecutive attacks in fast scales distinct. Grouping a
    // 27 ms run in pairs makes the hand solver drop playable notes.
    } while (i < ordered.length && ordered[i].time - time < 0.018);
    let notes = [...unique.values()].sort((a, b) => a.pitch - b.pitch);
    let options = splits(notes);
    if (options.length === 0) {
      notes = playableSubset(notes);
      options = splits(notes);
    }
    groups.push({ time, notes, splits: options });
  }
  return groups;
}

// fingering/src/hands.ts
function staffEvidence(groups, field) {
  const streams = new Map();
  for (const group of groups) {
    for (const note of group.notes) {
      const stream = streams.get(note[field]) ?? { sum: 0, count: 0 };
      stream.sum += note.pitch;
      stream.count++;
      streams.set(note[field], stream);
    }
    if (streams.size > 2) return;
  }
  if (streams.size !== 2) return;
  const [[lower, bass], [, treble]] = [...streams].sort(
    (a, b) => a[1].sum / a[1].count - b[1].sum / b[1].count
  );
  const separation = treble.sum / treble.count - bass.sum / bass.count;
  if (separation < 2) return;
  let pairs = 0;
  let order = 0;
  let low;
  let high;
  for (const group of groups) {
    for (const note of group.notes) {
      if (note[field] === lower) low = note;
      else high = note;
      if (low && high && Math.abs(low.time - high.time) < 0.3) {
        pairs++;
        order += Math.sign(high.pitch - low.pitch);
      }
    }
  }
  if (pairs === 0 || order / pairs < 0.55) return;
  const overlap = Math.min(1, pairs / Math.min(bass.count, treble.count));
  const weight = Math.min(4, 1.3 + separation * 0.24) * (order / pairs) * Math.sqrt(overlap);
  return { field, lower, weight };
}
function position(id, time, notes, hand, staff) {
  if (!notes.length) return;
  const low = x[notes[0].pitch];
  const high = x[notes[notes.length - 1].pitch];
  let cost = Math.max(0, high - low - 5) * 0.12;
  for (const note of notes) {
    const distance = hand === "left" ? note.pitch - 59.5 : 59.5 - note.pitch;
    if (distance > 0) {
      const mild = Math.min(0.7, distance * 0.037);
      const extreme = Math.max(0, distance - 14) * 0.14;
      cost += mild + extreme;
    }
    if (staff && note[staff.field] === staff.lower !== (hand === "left")) cost += staff.weight;
  }
  const times = notes.map((note) => note.time);
  return {
    time,
    notes,
    held: notes,
    id: String(id),
    low,
    high,
    center: (low + high) / 2,
    cost,
    first: Math.min(...times),
    last: Math.max(...times)
  };
}
var skip = 50;
var skipLimit = skip + 13;
function skipCost(note, outer) {
  return skip + 4 * note.velocity + 3 * Math.min(1, note.duration) + (outer ? 6 : 0);
}
function divisions(group, id, staff) {
  const { notes, time } = group;
  const count = notes.length;
  const pair = (left, right) => {
    let cost = (left?.cost ?? 0) + (right?.cost ?? 0);
    if (left && right) {
      const gap = right.low - left.high;
      cost += 0.55 + 0.47 * Math.max(0, 4 - gap);
    }
    return cost;
  };
  const lefts = [];
  const rights = [];
  for (let n = 1; n <= count && n <= 5; n++) {
    const low = notes.slice(0, n);
    if (canPlay(low, "left")) lefts[n] = position(id * 16 + n, time, low, "left", staff);
    const high = notes.slice(count - n);
    if (canPlay(high, "right"))
      rights[n] = position(id * 16 + count - n, time, high, "right", staff);
  }
  const result = group.splits.map((split) => {
    const left = lefts[split];
    const right = rights[count - split];
    return { left, right, cost: pair(left, right) };
  });
  const skips = notes.map((note, i) => skipCost(note, i === 0 || i === count - 1));
  for (let low = 0; low < count && low <= 5; low++) {
    if (low && !lefts[low]) continue;
    for (let high = 0; low + high < count && high <= 5; high++) {
      if (high && !rights[high]) continue;
      let cost = pair(lefts[low], rights[high]);
      for (let i = low; i < count - high; i++) cost += skips[i];
      result.push({ left: lefts[low], right: rights[high], cost });
    }
  }
  return result;
}
function motion(last, current) {
  if (!last) return 0;
  const dt = current.time - last.time;
  const move = Math.abs(current.center - last.center);
  const gap = Math.max(0, current.low - last.high, last.low - current.high);
  const urgency = dt > 1.5 ? 0 : Math.min(2.6, 0.25 / Math.max(0.06, dt));
  const span = Math.max(last.high, current.high) - Math.min(last.low, current.low);
  let cost = urgency * (0.055 * move + 0.08 * Math.max(0, gap - 3) + 0.095 * square(Math.max(0, move - 5))) + moveEffort(span, Math.max(0, current.first - last.last));
  // A single displaced voice between two octave chords can cost a
  // complete hand inversion. Prefer alternating the hands when one can
  // cover the entire neighbouring chord within its comfortable span.
  if (dt < .11 && move > 2) {
    cost += Math.min(12, (.11 - dt) * 32 * (move - 2) * Math.max(0, span - 5));
  }
  for (const prior of last.held) {
    const overlap = prior.time + prior.duration - current.time;
    if (overlap < 0.025 || current.notes.some((n) => n.pitch === prior.pitch)) continue;
    const reach3 = Math.max(current.high - x[prior.pitch], x[prior.pitch] - current.low);
    if (reach3 > handSpan || current.notes.length === 5) cost += Math.min(3, overlap * 7);
    else if (reach3 > 5) cost += (reach3 - 5) * Math.min(0.37, overlap);
  }
  return cost;
}
function outOfReach(path, hand, current) {
  for (let step2 = path; step2; step2 = step2.prev) {
    const part = step2.division[hand];
    if (!part) continue;
    const dt = current.first - part.last;
    if (dt > settled) break;
    const span = Math.max(part.high, current.high) - Math.min(part.low, current.low);
    if (!inTime(span, dt)) return true;
  }
  return false;
}
var impossible = (part) => 30 + skipLimit * part.notes.length;
function carry(last, next) {
  if (!last || !next) return next ?? last;
  let result = next;
  for (const note of last.held) {
    if (result.held.length === 5) break;
    if (note.time + note.duration <= next.time + 0.025) continue;
    if (result.held.some(
      (n) => n.pitch === note.pitch || Math.abs(x[n.pitch] - x[note.pitch]) > handSpan
    ))
      continue;
    if (result === next) result = { ...next, held: next.notes.slice() };
    result.held.push(note);
    result.id += `,${note.id}`;
  }
  return result;
}
function changeHands(last, other, current) {
  const delay = current.time - other.time;
  if (delay > 0.85) return 0;
  const gap = Math.abs(current.center - other.center);
  const legato = Math.min(1, (0.85 - delay) * 2);
  const nearby = last && current.time - last.time < 0.8 && Math.abs(current.center - last.center) + 0.5 < gap;
  return legato * (nearby ? 0.24 : 0.45 + 0.48 * Math.max(0, 5.5 - gap));
}
function interference(other, current, hand) {
  if (!other) return 0;
  let cost = 0;
  for (const note of other.held) {
    const gap = hand === "left" ? x[note.pitch] - current.high : current.low - x[note.pitch];
    const overlap = note.time + note.duration - current.time;
    const time = current.time - note.time;
    const near = Math.min(1, Math.max(0, 1 - time / 0.55, overlap * 5));
    if (gap <= 0) cost += near * (4.2 - gap * 1.1);
    else if (gap < 2.2) cost += near * (2.2 - gap) * 0.55;
  }
  return cost;
}
function transition(last, current) {
  let cost = last.cost + current.cost;
  const { left, right } = current;
  if (!left && !right) return cost;
  if (last.left && last.right) {
    const age = (left ?? right).time - Math.min(last.left.time, last.right.time);
    const active = Math.min(1, Math.max(0, 1.8 - age));
    if (left && right) cost -= 0.55 * active;
    else {
      const part = left ?? right;
      if (part.high - part.low >= 4 && Math.abs(part.low - last.left.high) < 4.1 && Math.abs(part.high - last.right.low) < 4.1) {
        cost += 0.55 * active;
      }
    }
  }
  if (left) {
    cost += motion(last.left, left);
    if (outOfReach(last, "left", left)) cost += impossible(left);
    if (!right) {
      cost += interference(last.right, left, "left");
      if (last.division.right && !last.division.left)
        cost += changeHands(last.left, last.division.right, left);
    }
  }
  if (right) {
    cost += motion(last.right, right);
    if (outOfReach(last, "right", right)) cost += impossible(right);
    if (!left) {
      cost += interference(last.left, right, "right");
      if (last.division.left && !last.division.right)
        cost += changeHands(last.right, last.division.left, right);
    }
  }
  return cost;
}
function distribute(groups) {
  const track = staffEvidence(groups, "track");
  const channel = staffEvidence(groups, "channel");
  const staff = (track?.weight ?? 0) >= (channel?.weight ?? 0) ? track : channel;
  const root = { division: { cost: 0 }, cost: 0 };
  let paths = [root];
  for (let i = 0; i < groups.length; i++) {
    const next = new Map();
    for (const division of divisions(groups[i], i, staff)) {
      for (const prev of paths) {
        const cost = transition(prev, division);
        const left2 = carry(prev.left, division.left);
        const right2 = carry(prev.right, division.right);
        const key = `${left2?.id}/${right2?.id}`;
        if ((next.get(key)?.cost ?? Infinity) > cost)
          next.set(key, { division, cost, prev, left: left2, right: right2 });
      }
    }
    paths = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, 24);
  }
  const left = [];
  const right = [];
  for (let path = paths[0]; path.prev; path = path.prev) {
    if (path.division.left) left.push(path.division.left);
    if (path.division.right) right.push(path.division.right);
  }
  return { left: left.reverse(), right: right.reverse() };
}

// fingering/src/pose.ts
var offset = [0, -2.3, -0.95, 0, 0.94, 1.88];
var effort = [0, 0.06, 0.02, 0, 0.14, 0.17];
function chordScore(keys) {
  let score = 0;
  const allBlack = keys.length > 1 && keys.every((t) => t.dark);
  for (let i = 0; i < keys.length; i++) {
    const { finger, dark, at } = keys[i];
    score += effort[finger];
    if (dark && !allBlack) {
      if (finger === 1) score += keys.length === 1 ? 1.35 : 0.65;
      if (finger === 5) score += 0.45;
      if (finger === 4) score -= 0.08;
    }
    for (let j = 0; j < i; j++) {
      const lower = keys[j];
      const distance = at - lower.at;
      score += strain(lower.finger, finger, distance) / (i - j);
      score += 0.23 * Math.max(0, finger - lower.finger - distance);
    }
  }
  const inner = keys[0];
  const outer = keys[keys.length - 1];
  const width2 = outer.at - inner.at;
  if (keys.length === 2) {
    if (width2 >= 6.5) {
      if (inner.finger !== 1) score += 1.2;
      if (outer.dark && inner.dark) {
        if (outer.finger === 4) score -= 2.6;
        else if (outer.finger === 5) score += 0.35;
      } else if (!outer.dark && outer.finger !== 5) {
        score += 0.45;
      }
    } else if (width2 >= 1.5 && width2 <= 2.3) {
      if (inner.finger === 1 && outer.finger === 3 || inner.finger === 2 && outer.finger === 4) {
        score -= 0.12;
      }
    }
  }
  if (width2 >= 3.8 && outer.finger !== 5 && !(keys.length === 2 && width2 >= 6.5 && outer.dark && outer.finger === 4)) {
    score += 0.62;
  }
  if (width2 >= 3.5 && inner.finger !== 1) score += 0.35;
  return score;
}
function effectiveEnds(parts) {
  return parts.map((p, idx) => {
    let end = p.notes.reduce((m, n) => Math.max(m, n.time + n.duration), p.time);
    const next = parts[idx + 1];
    if (next) {
      let pMin = Infinity;
      let pMax = -Infinity;
      for (const n of p.notes) {
        const k = x[n.pitch];
        if (k < pMin) pMin = k;
        if (k > pMax) pMax = k;
      }
      let nMin = Infinity;
      let nMax = -Infinity;
      let samePitch = false;
      for (const n of next.notes) {
        const k = x[n.pitch];
        if (k < nMin) nMin = k;
        if (k > nMax) nMax = k;
        if (p.notes.some((pn) => pn.pitch === n.pitch)) samePitch = true;
      }
      const combinedSpan = Math.max(pMax, nMax) - Math.min(pMin, nMin);
      if (combinedSpan > handSpan || samePitch) {
        const travel = Math.min(0.22, 0.06 + Math.max(0, combinedSpan - handSpan) * 0.025);
        end = Math.min(end, Math.max(p.time + 0.03, next.time - travel));
      }
    }
    return end;
  });
}
function insideLimits(parts, other, hand) {
  const direction = side(hand);
  const partEnds = effectiveEnds(parts);
  const otherEnds = effectiveEnds(other);
  let start = 0;
  return parts.map((part, idx) => {
    const inside = direction * x[part.notes[direction === 1 ? 0 : part.notes.length - 1].pitch];
    const partEnd = partEnds[idx];
    while (start < other.length && otherEnds[start] < part.time - 0.18) start++;
    let limit = -Infinity;
    for (let i = start; i < other.length && other[i].time <= partEnd; i++) {
      const oTime = other[i].time;
      const oEnd = otherEnds[i];
      if (oEnd < part.time && i + 1 < other.length && other[i + 1].time <= part.time + 0.01)
        continue;
      const overlapping = oEnd > part.time + 0.01 && oTime < partEnd - 0.01;
      const simultaneous = Math.abs(oTime - part.time) < 0.04;
      let proximity = 0;
      if (overlapping || simultaneous) {
        proximity = 1;
      } else if (oEnd <= part.time) {
        const gap = part.time - oEnd;
        if (gap > 0.18) continue;
        proximity = 0.5 * (1 - gap / 0.18);
      } else {
        continue;
      }
      for (const note of other[i].notes) {
        const pos = direction * x[note.pitch];
        if (pos <= inside + 0.5) {
          limit = Math.max(limit, pos + 3.6 * proximity);
        }
      }
    }
    return limit;
  });
}
function poses(part, hand, limit) {
  return choicesWithFallback(part.notes, hand).map(({ grip, stretchPenalty }) => {
    const keys = part.notes.map((note, i) => ({
      note,
      finger: grip[i],
      at: side(hand) * x[note.pitch],
      dark: black[note.pitch],
      end: note.time + note.duration
    }));
    if (hand === "left") keys.reverse();
    let total = 0;
    let weight = 0;
    for (const key of keys) {
      const w = key.finger === 1 ? 0.6 : 1;
      weight += w;
      total += w * (key.at - offset[key.finger]);
    }
    const center = total / weight;
    const intrusion = Math.max(0, limit - center);
    const score = chordScore(keys) + stretchPenalty + Math.min(10, 2.2 * square(intrusion));
    return {
      time: part.time,
      keys,
      center,
      score,
      ...stretchPenalty > 0 ? { forced: true } : {}
    };
  });
}
function compatible(a, b) {
  return canHold(a.finger, b.finger, b.at - a.at);
}
function spanEffort(a, b) {
  return a.finger < b.finger ? strain(a.finger, b.finger, b.at - a.at) : strain(b.finger, a.finger, a.at - b.at);
}

// fingering/src/motion.ts
function connection(a, b) {
  return Math.max(0.04, Math.min(1, (0.42 - (b.note.time - a.end)) * 3.4));
}
function repetition(a, b) {
  const dt = b.note.time - a.note.time;
  const { sameFingerMinSec, sameFingerFloorSec } = DEFAULT_MOVE_MODEL;
  const fast = Math.max(0, Math.min(1, (0.17 - dt) / 0.06));
  if (a.finger === b.finger) {
    let cost = 1.4 * fast;
    if (dt < sameFingerMinSec) cost += 2.2 * ((sameFingerMinSec - dt) / sameFingerMinSec);
    if (dt < sameFingerFloorSec) cost += 4;
    if (dt >= sameFingerMinSec && b.note.velocity > 0.72 && a.finger <= 3) cost -= 0.12;
    return Math.max(0, cost);
  }
  const diff = Math.abs(a.finger - b.finger);
  return 0.72 * (1 - fast) + 0.17 * (diff - 1);
}
function melody(a, b) {
  if (a.at === b.at) return repetition(a, b);
  const dt = Math.max(1e-3, b.note.time - a.note.time);
  const delta = b.at - a.at;
  const distance = Math.abs(delta);
  const fingers = Math.abs(a.finger - b.finger);
  const linked = connection(a, b);
  const speedScale = dt < 0.125 ? 1 + Math.min(0.65, (0.125 - dt) * 6) : 1;
  const lift = (2.8 * linked + (distance < 3 ? 0.5 : 0.1)) * speedScale;
  let agilityCost = 0;
  if (a.finger === 3 && b.finger === 4) agilityCost += 0.14 * linked;
  if ((a.finger === 3 && !a.dark && b.finger === 4 && b.dark || a.finger === 4 && a.dark && b.finger === 3 && !b.dark) && distance < 2.2) {
    agilityCost += 0.22 * linked;
  }
  if (a.finger === b.finger) {
    let hopPenalty = 0;
    if (dt < DEFAULT_MOVE_MODEL.sameFingerMinSec) {
      hopPenalty += 3.5 * ((DEFAULT_MOVE_MODEL.sameFingerMinSec - dt) / DEFAULT_MOVE_MODEL.sameFingerMinSec);
    }
    if (dt < DEFAULT_MOVE_MODEL.sameFingerFloorSec) hopPenalty += 6;
    return lift + hopPenalty;
  }
  if (compatible(a, b)) {
    const compressed = Math.max(0, fingers - Math.ceil(distance));
    const effort2 = 0.57 * spanEffort(a, b) + 0.45 * compressed;
    return Math.min(lift, effort2 + 0.08 * Math.abs(fingers - distance)) + agilityCost;
  }
  if ((b.finger - a.finger) * delta < 0 && (a.finger === 1 || b.finger === 1)) {
    const thumb = a.finger === 1 ? a : b;
    const pivot = a.finger === 1 ? b : a;
    const fee = [0, 0, 0.3, 0, 0.17, 1.8][pivot.finger];
    const reach3 = 0.64 * square(Math.max(0, distance - 1));
    const sameLevel = thumb.dark === pivot.dark ? 0.25 : 0;
    const colorCost = (pivot.dark && !thumb.dark ? -0.18 : 0) + sameLevel;
    const cost = (0.61 + fee + reach3 + colorCost) * speedScale;
    const pivotCost = pivot.finger === 5 ? 4.5 : pivot.finger === 4 ? 1.08 : 0;
    const jump = Math.min(1.8, square(Math.max(0, distance - 1.5)) * 0.35);
    const outsidePass = canStep(a.finger, b.finger, delta) ? 0 : 2.5 * linked;
    return Math.min(lift, cost) + ((thumb.dark ? 3.1 : 0) + pivotCost + jump) * linked + outsidePass;
  }
  return lift + agilityCost + ((b.finger - a.finger) * delta < 0 ? 2.4 * linked : 0);
}
function nearest(key, keys) {
  let best = keys[0];
  for (let i = 1; i < keys.length; i++) {
    if (Math.abs(keys[i].at - key.at) < Math.abs(best.at - key.at)) best = keys[i];
  }
  return best;
}
function chordMotion(a, b) {
  if (a.keys.length === 1) return melody(a.keys[0], nearest(a.keys[0], b.keys));
  if (b.keys.length === 1) {
    const target = b.keys[0];
    const from = nearest(target, a.keys);
    const thumb = target.finger === 1 && !target.dark && a.keys.find((key) => key.finger === 1 && key.dark);
    const travel = thumb && thumb !== from ? 2.3 * connection(thumb, target) * Math.min(1, Math.abs(thumb.at - target.at) / 3) : 0;
    return melody(from, target) + travel;
  }
  let score = 0;
  for (const key of b.keys) {
    const before = nearest(key, a.keys);
    if (before.at === key.at) {
      if (before.finger !== key.finger) score += 1.28;
    } else if (before.finger === key.finger) {
      score += 0.34;
    }
  }
  return score / b.keys.length;
}
function sequence(a, b, c) {
  let penalty = 0;
  const triple = 1 << a.finger | 1 << b.finger | 1 << c.finger;
  if (triple === (1 << 3 | 1 << 4 | 1 << 5)) penalty += 0.16;
  if (b.dark && (b.finger === 1 || b.finger === 5)) {
    const whiteFlanks = (!a.dark ? 1 : 0) + (!c.dark ? 1 : 0);
    if (whiteFlanks > 0) penalty += (b.finger === 1 ? 0.35 : 0.22) * whiteFlanks;
  }
  if (a.at === c.at) {
    if (a.at !== b.at) {
      const turn = a.finger === c.finger ? 0 : 1.24;
      if (Math.abs(a.at - b.at) > 7.2) return penalty + turn;
      return penalty + turn + (!compatible(a, b) || !compatible(b, c) ? 4 : 0);
    }
    if (c.note.time - a.note.time > 0.32) return penalty;
    if (a.finger === 3 && b.finger === 2 && c.finger === 1 || a.finger === 2 && b.finger === 1 && c.finger === 3 || a.finger === 1 && b.finger === 3 && c.finger === 2) {
      return penalty - 0.42;
    }
    return penalty;
  }
  if (a.finger === c.finger && a.at !== c.at && (b.at - a.at) * (c.at - b.at) > 0) {
    penalty += 0.45;
  }
  if (b.finger === 1 && (b.at - a.at) * (c.at - b.at) > 0) return penalty;
  if (a.at === b.at || b.at === c.at) return penalty;
  if (compatible(a, c)) return penalty + 0.11 * Math.min(4, spanEffort(a, c));
  if (a.finger === 1 || c.finger === 1) return penalty + 0.28;
  return penalty + 0.69;
}
function motion2(old, from, to) {
  const dt = to.time - from.time;
  if (dt > 1.5) return 0;
  const single = from.keys.length === 1 && to.keys.length === 1;
  let score = single ? melody(from.keys[0], to.keys[0]) : chordMotion(from, to);
  if (single && old?.keys.length === 1 && to.time - old.time < 1.25) {
    score += sequence(old.keys[0], from.keys[0], to.keys[0]);
  }
  if (dt > 0 && dt < DEFAULT_MOVE_MODEL.nextFingerMinSec) {
    const over = (DEFAULT_MOVE_MODEL.nextFingerMinSec - dt) / DEFAULT_MOVE_MODEL.nextFingerMinSec;
    score += 0.45 * over;
  }
  const travel = Math.abs(to.center - from.center);
  const urgency = Math.max(0.18, Math.min(2.6, 0.21 / Math.max(0.02, dt)));
  score += urgency * (0.065 * travel + 0.038 * square(Math.max(0, travel - 1.3)));
  return score * Math.min(1, 1.5 - dt);
}

// fingering/src/runs.ts
function rotation(pitches, cycle) {
  const period = cycle.length;
  let offset2 = 0;
  let best = Infinity;
  for (let start = 0; start < period; start++) {
    let cost = !black[pitches[0]] && cycle[start] !== 1 ? 4 : 0;
    for (let i = 0; i < period; i++) {
      if (cycle[(start + i) % period] !== 1) continue;
      if (black[pitches[i]]) cost += 20;
      if (!black[pitches[(i + period - 1) % period]]) cost++;
    }
    if (cost < best) {
      best = cost;
      offset2 = start;
    }
  }
  return offset2;
}
function pattern(pitches, hand) {
  const last = pitches.length - 1;
  const intervals = pitches.slice(1).map((p, i) => Math.abs(p - pitches[i]));
  if (last >= 5 && intervals.every((d) => d === 1)) {
    return pitches.map((p, i) => black[p] ? 3 : i && !black[pitches[i - 1]] ? 2 : 1);
  }
  const arpeggio = intervals.every((d) => d >= 3 && d <= 5);
  const period = arpeggio ? 3 : 7;
  if (last % period !== 0 || intervals.some((d, i) => !arpeggio && d > 3 || d !== intervals[i % period]) || Math.abs(pitches[period] - pitches[0]) !== 12)
    return;
  if (arpeggio && last === 3) {
    const fourth = intervals[1] === 5 || hand === "left" && intervals[2] === 4 && !black[pitches[2]];
    return [1, 2, fourth ? 4 : 3, 5];
  }
  const cycle = arpeggio ? [1, 2, 3] : [1, 2, 3, 1, 2, 3, 4];
  const offset2 = rotation(pitches, cycle);
  const fingers = pitches.map((_, i) => cycle[(i + offset2) % period]);
  if (arpeggio) {
    const fourth = offset2 !== 0 || hand === "left" && !black[pitches[2]];
    if (fourth) {
      for (let i = 2 - offset2; i <= last; i += period) fingers[i] = 4;
    }
    if (offset2 !== 0) fingers[0] = 2;
  }
  if (fingers[last] === 1) fingers[last] = arpeggio ? 5 : fingers[last - 1] + 1;
  return fingers;
}
function step(a, b) {
  if (a.notes.length !== 1 || b.notes.length !== 1) return 0;
  const previous = a.notes[0];
  const dt = b.time - a.time;
  if (dt > 0.65 || dt > previous.duration + 0.18) return 0;
  const distance = b.notes[0].pitch - previous.pitch;
  return Math.abs(distance) > 5 ? 0 : Math.sign(distance);
}
function runFingers(hand, parts) {
  const result = new Array(parts.length).fill(0);
  for (let first = 0; first + 3 < parts.length; ) {
    const direction = step(parts[first], parts[first + 1]);
    if (!direction) {
      first++;
      continue;
    }
    let last = first + 1;
    while (last + 1 < parts.length && step(parts[last], parts[last + 1]) === direction) last++;
    if (last - first >= 3) {
      const pitches = parts.slice(first, last + 1).map((part) => part.notes[0].pitch);
      const reverse = direction !== side(hand);
      const fingers = pattern(reverse ? pitches.reverse() : pitches, hand);
      if (fingers) {
        for (let i = first; i <= last; i++) result[i] = fingers[reverse ? last - i : i - first];
      }
    }
    first = last;
  }
  return result;
}

// fingering/src/fingers.ts
function extend(path, pose) {
  let cost = path.cost + pose.score + motion2(path.previous?.pose, path.pose, pose);
  const held = pose.keys.slice();
  for (const old of path.held) {
    const overlap = old.end - pose.time;
    if (overlap <= 0) continue;
    let strain2 = 0;
    let hold2 = true;
    for (const key of pose.keys) {
      if (!compatible(old, key)) {
        hold2 = false;
        break;
      }
      strain2 = Math.max(strain2, spanEffort(old, key));
    }
    if (hold2) {
      held.push(old);
      cost += strain2 * Math.min(0.36, overlap * 1.6);
    } else if (!pose.keys.some((key) => old.at === key.at)) {
      const cut = Math.max(0, overlap - 0.021);
      cost += Math.min(5.2, cut * 19) + Math.min(1, cut / old.note.duration);
    }
  }
  return { pose, cost, held, previous: path };
}
function sameContext(a, b) {
  if (a.previous?.pose !== b.previous?.pose || a.held.length !== b.held.length) return false;
  for (let i = a.pose.keys.length; i < a.held.length; i++) {
    if (a.held[i] !== b.held[i]) return false;
  }
  return true;
}
function advance(paths, pose) {
  if (!paths.length) return [{ pose, cost: pose.score, held: pose.keys }];
  const options = paths.map((path) => extend(path, pose)).sort((a, b) => a.cost - b.cost);
  const best = [];
  for (const option of options) {
    if (best.some((prior) => sameContext(prior, option))) continue;
    best.push(option);
    if (best.length === 8) break;
  }
  return best;
}
function assign(hand, parts, other) {
  const limits = insideLimits(parts, other, hand);
  const preferred = runFingers(hand, parts);
  let paths = [];
  for (let i = 0; i < parts.length; i++) {
    let next = poses(parts[i], hand, limits[i]);
    // A run of fast parallel octaves can use the same open frame.
    // Avoid tucking the index under the thumb for a single black octave.
    if (parts[i].notes.length===2 && parts[i].notes[1].pitch-parts[i].notes[0].pitch===12 &&
        (parts[i].time-parts[i-1]?.time<.09 || parts[i+1]?.time-parts[i].time<.09)) {
      const open=next.filter(({keys})=>keys[0].finger===1 && keys[1].finger===5);
      if(open.length)next=open;
    }
    if (preferred[i]) {
      for (const pose of next) {
        if (pose.keys[0].finger !== preferred[i]) pose.score += 2.6;
      }
    }
    paths = next.flatMap((pose) => advance(paths, pose));
  }
  const result = [];
  let path = paths.sort((a, b) => a.cost - b.cost)[0];
  while (path) {
    for (const key of path.pose.keys) {
      result.push({
        ...key.note,
        finger: key.finger,
        hand,
        release: key.end,
        ...path.pose.forced ? { forced: true } : {}
      });
    }
    path = path.previous;
  }
  return result;
}

// fingering/src/release.ts
var maxLead = 0.43;
var reach = [0, -2.3, -1.19, -0.22, 0.74, 1.66];
function isPedaled(pedals, t) {
  if (!pedals?.length) return false;
  let lo = 0;
  let hi = pedals.length - 1;
  while (lo <= hi) {
    const mid = lo + hi >> 1;
    const p = pedals[mid];
    if (t < p.time) hi = mid - 1;
    else if (t > p.time + p.duration) lo = mid + 1;
    else return true;
  }
  for (let i = Math.max(0, hi); i >= 0; i--) {
    const p = pedals[i];
    if (p.time + p.duration >= t && p.time <= t) return true;
    if (t - p.time > 10) break;
  }
  return false;
}
function lead(a, b) {
  if (a.pitch === b.pitch) return a.hand === b.hand ? 0.042 : 0.105;
  const delta = side(a.hand) * (x[b.pitch] - x[a.pitch]);
  if (a.hand !== b.hand && delta < 0) return 0;
  if (a.hand === b.hand && canHold(a.finger, b.finger, delta)) {
    if (a.finger === 4 && b.finger === 1 && delta <= -6.5 && !black[a.pitch] && !black[b.pitch] && a.time + a.duration < b.time)
      return 0.14;
    return 0;
  }
  const distance = Math.abs(delta);
  if (a.hand === b.hand && b.delay) return 0.035 + 0.02 * Math.max(0, distance - handSpan);
  if (a.hand === b.hand && a.finger === b.finger) {
    const transit = 0.084 + 0.027 * distance;
    if (black[a.pitch] === black[b.pitch]) return Math.min(maxLead, transit);
    const depth = a.finger === 1 ? 0.145 : a.finger === 5 ? 0.135 : 0.125;
    return Math.min(maxLead, Math.max(transit, depth + 0.013 * Math.max(0, distance - 1)));
  }
  if (a.hand === b.hand && (a.finger === 1 || b.finger === 1) && Math.max(a.finger, b.finger) <= 4 && distance <= 1.65) {
    const thumb = a.finger === 1 ? a : b;
    return (black[thumb.pitch] ? 0.138 : 0.055) + 7e-3 * distance;
  }
  if (a.hand === b.hand) {
    const shift = Math.abs(delta - (reach[b.finger] - reach[a.finger]));
    const cross = (b.finger - a.finger) * delta < 0;
    return Math.min(maxLead, (cross ? 0.13 : 0.077) + 0.026 * shift);
  }
  return Math.min(0.235, 0.05 + 0.013 * distance);
}
function prepareReleases(notes, pedals) {
  const sortedPedals = pedals?.length ? [...pedals].sort((a, b) => a.time - b.time) : void 0;
  const recent = [];
  for (const note of notes) {
    for (let i = recent.length - 1; i >= 0; i--) {
      const prior = recent[i];
      if (prior.release <= note.time - maxLead) {
        recent.splice(i, 1);
        continue;
      }
      if (note.time <= prior.time + 1e-3) continue;
      let travel = lead(prior, note);
      if (sortedPedals && prior.hand === note.hand && prior.pitch !== note.pitch) {
        const pedaled = isPedaled(sortedPedals, note.time - 0.04);
        if (pedaled) {
          if (travel > 0) {
            travel = Math.min(maxLead, travel + 0.045);
          } else {
            const delta = side(prior.hand) * (x[note.pitch] - x[prior.pitch]);
            const shift = Math.abs(delta - (reach[note.finger] - reach[prior.finger]));
            if (shift > 2.5 && note.time - prior.time > 0.14) {
              travel = Math.min(0.24, 0.065 + 0.022 * (shift - 2.5));
            }
          }
        }
      }
      if (!travel) continue;
      const minimum = Math.min(0.036, (note.time - prior.time) * 0.47);
      const cutoff = Math.max(prior.time + minimum, note.time - travel);
      prior.release = Math.min(prior.release, cutoff);
    }
    recent.push(note);
  }
}

// fingering/src/roll.ts
var baseDelays = [0.12, 0.135, 0.15, 0.165, 0.18];
var softStretchSpan = handSpan + 0.45;
function rollDelays(span) {
  const excess = Math.max(0, span - handSpan);
  const moveMin = Math.sqrt(excess / DEFAULT_MOVE_MODEL.softK) + 0.04;
  return baseDelays.filter((d) => d >= moveMin - 5e-3).length ? baseDelays.filter((d) => d >= moveMin - 5e-3) : [baseDelays[baseDelays.length - 1]];
}
var clear = 0.5;
var together = 0.06;
var hold = 0.15;
function reach2(part) {
  const times = part.notes.map((note) => note.time);
  const keys = part.notes.map((note) => x[note.pitch]);
  return {
    time: part.time,
    first: Math.min(...times),
    last: Math.max(...times),
    low: Math.min(...keys),
    high: Math.max(...keys)
  };
}
// Reach lists stay ordered by chord time, even after inserting rolled
// notes. An attack can land up to 30 ms on either side of its chord.
function lowerBound(list, t) {
  let l=0, r=list.length;
  while (l<r) {
    const m=(l+r)>>>1;
    if (list[m].time<t) l=m+1;
    else r=m;
  }
  return l;
}
function free(own, other, hand, time, key) {
  for (let i=lowerBound(own,time-settled-.031);i<own.length;i++) {
    const part=own[i];
    if (part.first > time + settled) break;
    if (part.last < time - settled) continue;
    if (part.first > time && part.first < time + hold) return false;
    const dt = part.last <= time ? time - part.last : part.first - time;
    if (!inTime(Math.max(part.high, key) - Math.min(part.low, key), Math.max(0, dt))) return false;
  }
  for (let i=lowerBound(other,time-settled-.031);i<other.length;i++) {
    const part=other[i];
    if (part.first > time + settled) break;
    if (part.last < time - settled) continue;
    if (hand === "left" ? part.low < key + clear : part.high > key - clear) return false;
  }
  return true;
}
var widest = handSpan + 3;
function width(own, scoreTime, key) {
  let span = 0;
  for (let i=lowerBound(own,scoreTime-together-.031);i<own.length;i++) {
    const part=own[i];
    if (part.first > scoreTime + together) break;
    if (part.last < scoreTime - together) continue;
    span = Math.max(span, Math.max(part.high, key) - Math.min(part.low, key));
  }
  return span;
}
function insert(list, item) {
  let index = lowerBound(list,item.time);
  while (index<list.length && list[index].time===item.time) index++;
  list.splice(index, 0, item);
  return index;
}
function rollChords(parts, notes) {
  const played = new Set();
  const keys = new Map();
  for (const hand of ["left", "right"]) {
    for (const part of parts[hand]) {
      for (const note of part.notes) {
        played.add(note.id);
        let bucket=keys.get(note.pitch);
        if(!bucket)keys.set(note.pitch,bucket=[]);
        bucket.push(note);
      }
    }
  }
  const reaches = { left: parts.left.map(reach2), right: parts.right.map(reach2) };
  const missed = notes.filter(
    (note) => !played.has(note.id) && Number.isInteger(note.pitch) && note.pitch >= 21 && note.pitch <= 108 && note.duration > 0
  ).sort((a, b) => a.time - b.time || a.pitch - b.pitch);
  const unrolled = [];
  for (const note of missed) {
    const others = keys.get(note.pitch) ?? [];
    const key = x[note.pitch];
    const candidates = ["left", "right"].map((hand) => ({ hand, span: width(reaches[hand], note.time, key) })).filter(({ span }) => span > handSpan && span <= widest).sort((a, b) => a.span - b.span);
    let placed = false;
    for (const { hand, span } of candidates) {
      for (const delay of rollDelays(span)) {
        const time = note.time + delay;
        let next = Infinity;
        for (const o of others) {
          if (o.time > time && o.time < next) next = o.time;
        }
        const duration = Math.min(Math.max(0.05, note.duration - delay), next - time - 0.03);
        if (duration < 0.04 || others.some((o) => o.time <= time && o.time + o.duration > time - 0.03))
          continue;
        if (!free(reaches[hand], reaches[hand === "left" ? "right" : "left"], hand, time, key))
          continue;
        const late = { ...note, time, duration, delay };
        const part = { time, notes: [late] };
        reaches[hand].splice(insert(parts[hand], part), 0, reach2(part));
        others.push(late);
        keys.set(note.pitch, others);
        placed = true;
        break;
      }
      if (placed) break;
    }
    if (!placed) unrolled.push(note);
  }
  for (const note of unrolled) {
    const others = keys.get(note.pitch) ?? [];
    if (others.some((o) => Math.abs(o.time - note.time) < 0.03)) continue;
    let best;
    for (const hand of ["left", "right"]) {
      const list = parts[hand];
      for (let i = lowerBound(list,note.time-.03); i < list.length; i++) {
        const part = list[i];
        if (part.time > note.time + 0.03) break;
        if (part.time < note.time - 0.03) continue;
        if (part.notes.length >= 5) continue;
        if (part.notes.some((n) => n.pitch === note.pitch)) continue;
        const merged = [...part.notes, note].sort((a, b) => a.pitch - b.pitch);
        const span = x[merged[merged.length - 1].pitch] - x[merged[0].pitch];
        if (span > softStretchSpan) continue;
        const grips2 = choicesWithFallback(merged, hand);
        if (!grips2.length || grips2[0].stretchPenalty > 45) continue;
        const other = reaches[hand === "left" ? "right" : "left"];
        const key = x[note.pitch];
        let crosses = false;
        for(let j=lowerBound(other,note.time-.091); j<other.length&&other[j].time<=note.time+.091;j++){
          const r=other[j];
          if(r.first<=note.time+.06 && r.last>=note.time-.06 && (hand==="left"?r.low<key+clear:r.high>key-clear)){
            crosses=true;
            break;
          }
        }
        if (crosses) continue;
        // Prefer the matching onset over another playable chord one
        // attack earlier. The latter can invert two consecutive octaves.
        const penalty = grips2[0].stretchPenalty + span * 0.5 + 500*Math.abs(note.time-part.time);
        if (!best || penalty < best.penalty) best = { hand, index: i, penalty };
      }
    }
    if (!best) continue;
    const target = parts[best.hand][best.index];
    target.notes = [...target.notes, note].sort((a, b) => a.pitch - b.pitch);
    reaches[best.hand][best.index] = reach2(target);
    others.push(note);
    keys.set(note.pitch, others);
  }
}

// fingering/src/index.ts
function planPerformance(notes, pedals, progress) {
  const parts = distribute(groupAttacks(notes));
  progress?.("Planning chords");
  rollChords(parts, notes);
  const { left, right } = parts;
  progress?.("Left hand");
  const first = assign("left", left, right);
  progress?.("Right hand");
  const played = first.concat(assign("right", right, left)).sort(byTime);
  prepareReleases(played, pedals);
  const ids = new Set(played.map((note) => note.id));
  return { notes: played, unplayed: notes.filter((note) => !ids.has(note.id)) };
}
function packPlan(plan){
  const played=new Float64Array(plan.notes.length*7);
  let i=0;
  for(const n of plan.notes){
    played[i++]=n.id; played[i++]=n.time; played[i++]=n.duration; played[i++]=n.release;
    played[i++]=n.hand==="left"?-n.finger:n.finger;
    played[i++]=n.delay||0; played[i++]=n.forced?1:0;
  }
  return played;
}
if(!job)return {parseMidi,planPerformance};
try {
  const start=performance.now();
  const score=parseMidi(job.bytes,job.title,job.reduction);
  // Transfer dense numeric buffers. Deserializing tens of thousands of
  // individual JS objects on the UI thread would stall the next frame.
  const notes=new Float64Array(score.notes.length*6);
  for(const n of score.notes){
    const i=n.id*6;
    notes[i]=n.time; notes[i+1]=n.pitch; notes[i+2]=n.duration;
    notes[i+3]=n.velocity; notes[i+4]=n.channel; notes[i+5]=n.track;
  }
  this.send({...score,notes,parseMs:performance.now()-start});
  // Let the player start while the global fingering pass is running. Leave
  // the last six seconds of this window for wrist and torso anticipation.
  if(job.opening&&score.notes.length>2600){
    const count=Math.max(400,lowerBound(score.notes,30));
    if(count<score.notes.length&&count<=1800){
      const intro=planPerformance(score.notes.slice(0,count),score.pedals);
      this.send({opening:packPlan(intro),until:score.notes[count-1].time-6});
    }
  }
  const begin=performance.now();
  const plan=planPerformance(score.notes,score.pedals,phase=>this.send({phase}));
  return {played:packPlan(plan),planMs:performance.now()-begin};
}catch(error){return {error:String(error.message||error)};}
}
export const {parseMidi,planPerformance}=scoreWorker();
