/**
 * Beats: an ordered list of view states over one drawing, so a figure can be
 * built up (or its switch phases shown) step by step. The contract is in
 * docs/beats.md.
 *
 * A beat stores only what changes at it, relative to the beat before; the
 * first beat is relative to the drawing itself:
 *
 *   show / dim / hide  object ids: component refdes, free and net label ids
 *   switches     { phase: 'open' | 'closed' }, or a refdes for a switch
 *                without a phase
 *   highlights   { netGroupKey: color | null }
 *
 * An object nobody mentions is shown in each beat, so an edit to the
 * drawing shows up everywhere without touching the beats. An object whose
 * first change is a `show` is hidden before it. A dimmed object stays in
 * place, faint. Wires, owned labels, and junction dots are never listed: they
 * follow what they connect or belong to.
 *
 * Each edit decodes the per-beat states of an object (its "track"), changes
 * the track, and encodes it back. Inserting, deleting, or moving a beat
 * therefore never changes how any other beat looks.
 */

import { getSymbol } from './components/index.js';
import { INTERFACE_PIN_TYPES, REFERENCE_MARKER_TYPES, applyNetProbe, busNetHighlight, isReferenceMarkerGlobalName } from './model.js';
import { beatTarget, renameNoteFigures } from './notes.js';
import { steinerBranches } from './router.js';

export const SWITCH_TYPES = Object.freeze({ open: 'switch_open', closed: 'switch_closed' });
const SWITCH_STATE_OF_TYPE = { switch_open: 'open', switch_closed: 'closed' };

/** 'open' or 'closed' for a switch component, otherwise null. */
export function switchState(component) {
  return SWITCH_STATE_OF_TYPE[component?.type] || null;
}

/** The signal (clock phase) that controls a switch: its value, shown as its
 * label. Switches with one phase form a group that opens and closes as one. */
export function switchPhase(component) {
  return switchState(component) ? String(component.value ?? '').trim() : '';
}

/** True for TeX source in `$...$` (or `$$...$$`), drawn as math. */
export function isTexSource(text) {
  const source = String(text ?? '').trim();
  return source.length >= 2 && source.startsWith('$') && source.endsWith('$');
}

/** A phase as groups and beats compare it. Spelling differences that draw
 * the same TeX -- spacing, delimiters, braces around a one-character
 * subscript -- are one phase: $\phi_1$, $\phi_{1}$, and $ \phi_1 $ agree.
 * Plain text compares as written. */
export function phaseKey(text) {
  const source = String(text ?? '').trim();
  if (!isTexSource(source)) return source;
  const tex = source.replace(/^\$+|\$+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?([_^{}]) ?/g, '$1')
    .trim()
    .replace(/([_^])(\\[A-Za-z]+|[^{\\])/g, '$1{$2}');
  return `$${tex}$`;
}

/**
 * Net highlights with closed switches as shorts: a net with no color of its
 * own takes the color of a highlighted net that closed switches join it to
 * (the first such net, in drawing order, when several are). `highlightOf(net)`
 * is the net's own color; `typeOf(component)` the switch type drawn for it
 * (a beat can draw a switch in another position). Returns net -> color | null,
 * whose `switchColor(component)` is the color a closed switch conducts --
 * part of the net now -- or null; between two colors it takes one of them.
 */
export function closedSwitchHighlight(circuit, highlightOf, typeOf = (component) => component.type) {
  const parent = new Map();
  const find = (key) => {
    while (parent.has(key) && parent.get(key) !== key) key = parent.get(key);
    return key;
  };
  const netOf = new Map();
  for (const net of circuit.nets.values()) {
    for (const { comp, term } of net.terminals) netOf.set(`${comp}.${term}`, net);
  }
  // A closed switch on one net (both ends tied) conducts it too.
  const closedOn = new Map();
  for (const component of circuit.components.values()) {
    if (!switchState(component) || typeOf(component) !== SWITCH_TYPES.closed) continue;
    const ends = component.terminalDefs.map((def) => netOf.get(`${component.refdes}.${def.name}`)).filter(Boolean);
    if (!ends.length) continue;
    const [a, b] = ends.map((net) => find(circuit.netGroupKey(net)));
    if (b !== undefined && a !== b) parent.set(b, a);
    closedOn.set(component.refdes, circuit.netGroupKey(ends[0]));
  }
  const shared = new Map();
  if (closedOn.size) {
    for (const net of circuit.nets.values()) {
      const color = highlightOf(net);
      const root = find(circuit.netGroupKey(net));
      if (color && !shared.has(root)) shared.set(root, color);
    }
  }
  const highlight = (net) => highlightOf(net) || shared.get(find(circuit.netGroupKey(net))) || null;
  highlight.switchColor = (component) => {
    const key = closedOn.get(component?.refdes);
    return key === undefined ? null : shared.get(find(key)) || null;
  };
  return highlight;
}

const OVERBAR = /^\\(?:overline|bar)\{(.*)\}$/;

/** The complementary phase, drawn with an overbar: $\varphi_1$ gives
 * $\overline{\varphi_1}$ and back again. Plain text takes its bar as math. */
export function complementPhase(source) {
  const text = String(source ?? '').trim();
  if (!text) return '';
  const body = isTexSource(text) ? text.replace(/^\$+|\$+$/g, '').trim() : text;
  const barred = body.match(OVERBAR);
  return barred ? `$${barred[1]}$` : `$\\overline{${body}}$`;
}

/** The key of a phase's complement (`key` is a phaseKey). */
export function complementKey(key) {
  return phaseKey(complementPhase(key));
}

/** Whether two phase keys name one phase: equal, or plain text and the same
 * text as math (a plain phase's complement is math, and so is its bar undone). */
export function samePhase(a, b) {
  if (a === b) return true;
  const bare = (key) => (isTexSource(key) ? key.replace(/^\$+|\$+$/g, '') : key);
  return isTexSource(a) !== isTexSource(b) && bare(a) === bare(b);
}

/** The switches on the complement of phase `key`. */
export function complementSwitches(circuit, key) {
  const complement = complementKey(key);
  return [...circuit.components.values()].filter((c) => switchState(c) && switchPhase(c) && samePhase(switchGroupKey(c), complement));
}

/** Whether a phase is written as another's complement: its TeX is barred. */
export function isComplementPhase(key) {
  return isTexSource(key) && OVERBAR.test(String(key).replace(/^\$+|\$+$/g, '').trim());
}

/** Whether phase `key`'s switches are closed when phase `active` is: its
 * own phase closes them, and a barred phase is closed whenever the phase it
 * complements is open -- the active one's complement is open with it. */
export function phaseClosedIn(key, active) {
  if (samePhase(key, active)) return true;
  if (!isComplementPhase(key)) return false;
  return !samePhase(complementKey(key), active);
}

/** What beats and groups know a switch by: its phase, or its own refdes. */
export function switchGroupKey(component) {
  return phaseKey(switchPhase(component)) || component.refdes;
}

/** Each switch sharing `key` (a phase or a lone switch's refdes). */
export function switchesOf(circuit, key) {
  return [...circuit.components.values()].filter((c) => switchState(c) && switchGroupKey(c) === key);
}

/** The group key a command names: a switch's refdes or a phase. */
export function switchKeyFor(circuit, refOrPhase) {
  const component = circuit.components.get(refOrPhase);
  if (switchState(component)) return switchGroupKey(component);
  if (switchesOf(circuit, phaseKey(refOrPhase)).length) return phaseKey(refOrPhase);
  throw new Error(`"${refOrPhase}" is not a switch or a switch phase`);
}

// ----- stored form ------------------------------------------------------

/** An object's look in one beat, and the list each look is stored in. */
const PRESENCES = Object.freeze(['show', 'dim', 'hide']);

function emptyBeat(id, name = '') {
  return { id, name, show: [], dim: [], hide: [], switches: {}, highlights: {} };
}

const listed = (beat, id) => PRESENCES.find((presence) => beat[presence].includes(id)) || null;
const mentionedIds = (beats) => new Set(beats.flatMap((beat) => PRESENCES.flatMap((presence) => beat[presence])));

/** Beats read from a document. Anything malformed is dropped, never guessed. */
export function beatsFromJSON(data) {
  if (!Array.isArray(data)) return [];
  const seen = new Set();
  const beats = [];
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue;
    let id = typeof entry.id === 'string' && entry.id ? entry.id : '';
    if (!id || seen.has(id)) id = nextBeatId({ beats: [...beats, { id }] });
    seen.add(id);
    const beat = emptyBeat(id, typeof entry.name === 'string' ? entry.name : '');
    const ids = (list) => [...new Set((Array.isArray(list) ? list : []).filter((value) => typeof value === 'string' && value))];
    beat.show = ids(entry.show);
    beat.dim = ids(entry.dim).filter((value) => !beat.show.includes(value));
    beat.hide = ids(entry.hide).filter((value) => !beat.show.includes(value) && !beat.dim.includes(value));
    for (const [ref, state] of Object.entries(entry.switches || {})) {
      if (state === 'open' || state === 'closed') beat.switches[ref] = state;
    }
    for (const [key, color] of Object.entries(entry.highlights || {})) {
      if (color === null || typeof color === 'string') beat.highlights[key] = color;
    }
    // A frame from this beat on; null goes back to the whole drawing.
    if (Object.hasOwn(entry, 'frame')) {
      const frame = entry.frame === null ? null : normalizeFrame(entry.frame);
      if (frame !== undefined) beat.frame = frame;
    }
    beats.push(beat);
  }
  return beats;
}

/** Beats as saved. References to deleted objects are left out; empty fields
 * are omitted so an untouched beat is just its id and name. */
export function beatsToJSON(circuit) {
  const live = (id) => beatObjectKind(circuit, id) !== null;
  return (circuit.beats || []).map((beat) => {
    const out = { id: beat.id, name: beat.name || '' };
    for (const presence of PRESENCES) {
      const ids = beat[presence].filter(live);
      if (ids.length) out[presence] = ids;
    }
    const switches = Object.entries(beat.switches).filter(([key]) => switchesOf(circuit, key).length);
    const highlights = Object.entries(beat.highlights);
    if (switches.length) out.switches = Object.fromEntries(switches);
    if (highlights.length) out.highlights = Object.fromEntries(highlights);
    if (Object.hasOwn(beat, 'frame')) out.frame = beat.frame ? { ...beat.frame } : null;
    return out;
  });
}

function nextBeatId(circuit) {
  const used = new Set((circuit.beats || []).map((beat) => beat.id));
  let n = 1;
  while (used.has(`b${n}`)) n += 1;
  return `b${n}`;
}

/** Display name of a beat: its number, and its name when it has one. */
export function beatTitle(circuit, index) {
  const beat = circuit.beats?.[index];
  if (!beat) return '';
  return beat.name ? `${index + 1} · ${beat.name}` : `Beat ${index + 1}`;
}

// ----- what a beat can list -------------------------------------------------

/** 'component' or 'label' when `id` can be shown or hidden by a beat, else
 * null. Junction dots, owned labels, and captions of annotation shapes
 * follow their owners instead. */
function beatObjectKind(circuit, id) {
  const component = circuit.components.get(id);
  if (component) return component.type === 'solder' ? null : 'component';
  const label = circuit.labels.get(id);
  if (label && !label.owner && !label.parent) return 'label';
  return null;
}

/** The object a beat lists for a selected id: an owned label stands for its
 * component and a shape's caption for its shape. */
export function beatTargetId(circuit, id) {
  const label = circuit.components.has(id) ? null : circuit.labels.get(id);
  if (label?.owner) return circuit.components.has(label.owner) ? label.owner : null;
  if (label?.parent) return beatTargetId(circuit, label.parent);
  return beatObjectKind(circuit, id) ? id : null;
}

// ----- frames -----------------------------------------------------------------

/** A beat's frame: a world rectangle `{x, y, w, h}` with some width and
 *  height to hundredths; undefined when `value` is not one. */
export function normalizeFrame(value) {
  if (!value || typeof value !== 'object') return undefined;
  const [x, y, w, h] = ['x', 'y', 'w', 'h'].map((key) => Number(value[key]));
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return undefined;
  const round = (n) => Math.round(n * 100) / 100;
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

export const sameFrame = (a, b) => (a === b) || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** Per-beat frame (null: the whole drawing). */
function frameTrack(beats) {
  let frame = null;
  return beats.map((beat) => {
    if (Object.hasOwn(beat, 'frame')) frame = beat.frame;
    return frame;
  });
}

function writeFrameTrack(beats, track) {
  let frame = null;
  track.forEach((next, index) => {
    delete beats[index].frame;
    if (sameFrame(next, frame)) return;
    beats[index].frame = next;
    frame = next;
  });
}

// ----- tracks -----------------------------------------------------------------

/** Per-beat presence ('show' | 'dim' | 'hide') of one object. */
function visibilityTrack(beats, id) {
  const first = beats.map((beat) => listed(beat, id)).find(Boolean);
  let presence = first === 'show' ? 'hide' : 'show';
  return beats.map((beat) => {
    presence = listed(beat, id) || presence;
    return presence;
  });
}

function writeVisibilityTrack(beats, id, track) {
  for (const beat of beats) for (const presence of PRESENCES) beat[presence] = beat[presence].filter((value) => value !== id);
  // Hidden before its first appearance: a leading `show` says so on its own.
  const firstSeen = track.findIndex((presence) => presence !== 'hide');
  let presence = firstSeen > 0 && track[firstSeen] === 'show' ? 'hide' : 'show';
  track.forEach((value, index) => {
    if (value === presence) return;
    beats[index][value].push(id);
    presence = value;
  });
}

/** Per-beat value of one keyed field (switches, highlights) over `base`. */
function valueTrack(beats, field, key, base) {
  let value = base;
  return beats.map((beat) => {
    if (Object.hasOwn(beat[field], key)) value = beat[field][key];
    return value;
  });
}

function writeValueTrack(beats, field, key, track, base) {
  let value = base;
  track.forEach((next, index) => {
    delete beats[index][field][key];
    if (next === value) return;
    beats[index][field][key] = next;
    value = next;
  });
}

// A group's drawn position; its switches are kept alike (Circuit#setSwitchState).
const switchBase = (circuit, key) => switchState(switchesOf(circuit, key)[0]) || 'open';
const highlightBase = (circuit, key) => circuit.netHighlights.get(key) || null;

/** Change a track at `index` and at the following beats that looked the same,
 * so a change carries forward until the next beat that differs. */
function carryForward(track, index, value) {
  const old = track[index];
  for (let i = index; i < track.length && track[i] === old; i += 1) track[i] = value;
}

/** Apply a structural edit to each track, then store the result. */
function editAllTracks(circuit, edit, mergedInto = null) {
  const beats = circuit.beats;
  const before = beats.map((beat) => beat.id);
  const ids = mentionedIds(beats);
  const refs = new Set(beats.flatMap((beat) => Object.keys(beat.switches)));
  const keys = new Set(beats.flatMap((beat) => Object.keys(beat.highlights)));
  const tracks = [
    ...[...ids].map((id) => ({ kind: 'visible', key: id, track: visibilityTrack(beats, id), base: 'show' })),
    ...[...refs].map((ref) => ({ kind: 'switches', key: ref, track: valueTrack(beats, 'switches', ref, switchBase(circuit, ref)), base: switchBase(circuit, ref) })),
    ...[...keys].map((key) => ({ kind: 'highlights', key, track: valueTrack(beats, 'highlights', key, highlightBase(circuit, key)), base: highlightBase(circuit, key) })),
    { kind: 'frame', key: 'frame', track: frameTrack(beats), base: null },
  ];
  edit(tracks);
  for (const beat of beats) {
    for (const presence of PRESENCES) beat[presence] = [];
    beat.switches = {};
    beat.highlights = {};
    delete beat.frame;
  }
  for (const { kind, key, track, base } of tracks) {
    if (kind === 'visible') writeVisibilityTrack(beats, key, track);
    else if (kind === 'frame') writeFrameTrack(beats, track);
    else writeValueTrack(beats, kind, key, track, base);
  }
  renameBeatFigures(circuit, before, mergedInto);
}

/** The notes show a beat by its place (`![[beat 2]]`): each such figure
 *  follows its beat to its new place. `before`: the beats' ids in their old
 *  places. The figure of a beat merged away shows the merged one
 *  (`mergedInto`, its id); that of a beat removed says so, and does not show
 *  a different beat. */
function renameBeatFigures(circuit, before, mergedInto) {
  if (!circuit.notes) return;
  const now = new Map(circuit.beats.map((beat, index) => [beat.id, index]));
  const names = new Map(before.map((id, index) => {
    const at = now.get(id) ?? now.get(mergedInto);
    return [beatTarget(index), at === undefined ? `removed ${beatTarget(index)}` : beatTarget(at)];
  }).filter(([from, to]) => from !== to));
  if (names.size) circuit.notes = renameNoteFigures(circuit.notes, (key) => names.get(key) ?? null);
}

function checkIndex(circuit, index) {
  if (!Number.isInteger(index) || index < 0 || index >= circuit.beats.length) {
    throw new Error(`no beat ${Number.isInteger(index) ? index + 1 : index}`);
  }
}

// ----- editing the list ---------------------------------------------------------

/** Insert a beat at `index` (default: the end) that looks like the beat
 * before it -- or like the first beat when inserted at the front. */
export function addBeat(circuit, { index = circuit.beats.length, name = '' } = {}) {
  if (!Number.isInteger(index) || index < 0 || index > circuit.beats.length) throw new Error(`cannot insert a beat at ${index + 1}`);
  const beat = emptyBeat(nextBeatId(circuit), String(name || '').trim());
  editAllTracks(circuit, (tracks) => {
    circuit.beats.splice(index, 0, beat);
    for (const entry of tracks) {
      const copied = entry.track.length ? entry.track[Math.max(0, index - 1)] : entry.base;
      entry.track.splice(index, 0, copied);
    }
  });
  return index;
}

/** Remove one beat; each other beat keeps its look. */
export function removeBeat(circuit, index) {
  checkIndex(circuit, index);
  editAllTracks(circuit, (tracks) => {
    circuit.beats.splice(index, 1);
    for (const entry of tracks) entry.track.splice(index, 1);
  });
}

/** Move a beat to a new position; each beat keeps its look. */
export function moveBeat(circuit, from, to) {
  checkIndex(circuit, from);
  checkIndex(circuit, to);
  if (from === to) return;
  editAllTracks(circuit, (tracks) => {
    circuit.beats.splice(to, 0, circuit.beats.splice(from, 1)[0]);
    for (const entry of tracks) entry.track.splice(to, 0, entry.track.splice(from, 1)[0]);
  });
}

const PRESENCE_RANK = { hide: 0, dim: 1, show: 2 };

/** The name of beats merged into one: TeX names join inside one formula
 *  (`$\phi_1, \phi_2$`), any other names as text. */
function mergedBeatName(names) {
  const given = names.map((name) => String(name || '').trim()).filter(Boolean);
  if (given.length > 1 && given.every(isTexSource)) return `$${given.map((name) => name.replace(/^\$+|\$+$/g, '').trim()).join(', ')}$`;
  return given.join(', ');
}

/**
 * Merge beats (indices) into one, at the first of them: an object is as
 * visible as in the most visible of them, a switch is closed when any of them
 * closes it (two switch phases active immediately), and a net takes the first
 * highlight any of them gives it. Each other beat keeps its look. Returns
 * the merged beat's index.
 */
export function mergeBeats(circuit, indices) {
  const merged = [...new Set(indices)].sort((a, b) => a - b);
  for (const index of merged) checkIndex(circuit, index);
  if (merged.length < 2) throw new Error('pick two or more beats to merge');
  const [into, ...rest] = merged;
  const name = mergedBeatName(merged.map((index) => circuit.beats[index].name));
  editAllTracks(circuit, (tracks) => {
    for (const entry of tracks) {
      const values = merged.map((index) => entry.track[index]);
      if (entry.kind === 'visible') entry.track[into] = values.reduce((a, b) => (PRESENCE_RANK[b] > PRESENCE_RANK[a] ? b : a));
      else if (entry.kind === 'switches') entry.track[into] = values.includes('closed') ? 'closed' : values[0];
      else if (entry.kind === 'frame') entry.track[into] = values.includes(null) ? null : unionFrame(values);
      else entry.track[into] = values.find((value) => value) ?? values[0];
    }
    for (const index of rest.reverse()) {
      circuit.beats.splice(index, 1);
      for (const entry of tracks) entry.track.splice(index, 1);
    }
  }, circuit.beats[into].id);
  circuit.beats[into].name = name;
  return into;
}

/** The frame around all of `frames`. */
function unionFrame(frames) {
  const x0 = Math.min(...frames.map((f) => f.x));
  const y0 = Math.min(...frames.map((f) => f.y));
  const x1 = Math.max(...frames.map((f) => f.x + f.w));
  const y1 = Math.max(...frames.map((f) => f.y + f.h));
  return normalizeFrame({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
}

/** Beat `index`'s frame: the part of the drawing it shows, or null for the
 *  whole drawing. */
export function frameAt(circuit, index) {
  return frameTrack(circuit.beats || [])[index] ?? null;
}

/** Frame beat `index` to `frame` (null: the whole drawing), carried forward
 *  to the following beats that had the same frame. */
export function setFrameFrom(circuit, index, frame) {
  checkIndex(circuit, index);
  const next = frame === null ? null : normalizeFrame(frame);
  if (next === undefined) throw new Error('a frame is a rectangle with some width and height');
  const track = frameTrack(circuit.beats);
  const old = track[index];
  for (let i = index; i < track.length && sameFrame(track[i], old); i += 1) track[i] = next;
  writeFrameTrack(circuit.beats, track);
}

export function renameBeat(circuit, index, name) {
  checkIndex(circuit, index);
  circuit.beats[index].name = String(name || '').trim();
}

// ----- editing what a beat shows ------------------------------------------------

function targetIds(circuit, ids) {
  const out = [];
  for (const id of ids) {
    const target = beatTargetId(circuit, id);
    if (!target) throw new Error(`"${id}" cannot be shown or hidden by a beat`);
    if (!out.includes(target)) out.push(target);
  }
  return out;
}

function checkPresence(presence) {
  if (!PRESENCES.includes(presence)) throw new Error(`an object is shown, dimmed, or hidden, not "${presence}"`);
}

/** Show, dim, or hide objects from beat `index` on, until the next beat
 * where they already looked different. Returns the listed ids. */
export function setPresenceFrom(circuit, index, ids, presence) {
  checkIndex(circuit, index);
  checkPresence(presence);
  const targets = targetIds(circuit, ids);
  for (const id of targets) {
    const track = visibilityTrack(circuit.beats, id);
    carryForward(track, index, presence);
    writeVisibilityTrack(circuit.beats, id, track);
  }
  return targets;
}

/** Show, dim, or hide objects in beat `index` alone. */
export function setPresenceAt(circuit, index, ids, presence) {
  checkIndex(circuit, index);
  checkPresence(presence);
  const targets = targetIds(circuit, ids);
  for (const id of targets) {
    const track = visibilityTrack(circuit.beats, id);
    track[index] = presence;
    writeVisibilityTrack(circuit.beats, id, track);
  }
  return targets;
}

/** New objects drawn when a beat is shown appear from that beat on. */
export function introduceAt(circuit, index, ids) {
  checkIndex(circuit, index);
  const mentioned = mentionedIds(circuit.beats);
  for (const id of ids) {
    if (!beatObjectKind(circuit, id) || mentioned.has(id)) continue;
    writeVisibilityTrack(circuit.beats, id, circuit.beats.map((_, i) => (i >= index ? 'show' : 'hide')));
  }
}

/** Beats (0-based) in which an object is on the page, dimmed or not. */
export function visibleBeats(circuit, id) {
  const target = beatTargetId(circuit, id);
  if (!target) return [];
  return visibilityTrack(circuit.beats, target).flatMap((presence, index) => (presence === 'hide' ? [] : [index]));
}

/** A switch's position in beat `index`, given its refdes or its phase. */
export function switchStateAt(circuit, refOrPhase, index) {
  const key = switchKeyFor(circuit, refOrPhase);
  const base = switchBase(circuit, key);
  return valueTrack(circuit.beats, 'switches', key, base)[index] ?? base;
}

/** Set a switch -- and the rest of its phase -- open or closed from beat
 * `index` on. Takes a refdes or a phase. */
export function setSwitchFrom(circuit, index, refOrPhase, state) {
  checkIndex(circuit, index);
  const key = switchKeyFor(circuit, refOrPhase);
  if (state !== 'open' && state !== 'closed') throw new Error('a switch is open or closed');
  const base = switchBase(circuit, key);
  const track = valueTrack(circuit.beats, 'switches', key, base);
  carryForward(track, index, state);
  writeValueTrack(circuit.beats, 'switches', key, track, base);
  // In beats a phase's complement stands opposite it.
  const complement = switchState(circuit.components.get(key)) ? null : complementSwitches(circuit, key)[0];
  if (complement) invertBeatSwitchKey(circuit, key, switchGroupKey(complement));
}

/** Highlight colors in beat `index`, keyed by net group. */
export function highlightsAt(circuit, index) {
  // Each beat's changes are probes made after the ones before it: the latest
  // counts for a bus and its bits (model.js applyNetProbe).
  const colors = new Map(circuit.netHighlights);
  for (const beat of circuit.beats.slice(0, index + 1)) {
    for (const [key, color] of Object.entries(beat.highlights)) applyNetProbe(colors, key, color);
  }
  return colors;
}

/** Set a net group's highlight (null clears it) from beat `index` on. */
export function setHighlightFrom(circuit, index, key, color) {
  checkIndex(circuit, index);
  const base = highlightBase(circuit, key);
  const track = valueTrack(circuit.beats, 'highlights', key, base);
  carryForward(track, index, color || null);
  writeValueTrack(circuit.beats, 'highlights', key, track, base);
}

/** The beat version of Circuit#cycleNetHighlight: advance the net's group to
 * the next color unused in that beat, from that beat on. */
export function cycleBeatHighlight(circuit, index, net, colors) {
  const key = circuit.netGroupKey(net);
  const live = new Set([...circuit.nets.values()].map((other) => circuit.netGroupKey(other)));
  const current = highlightsAt(circuit, index);
  const taken = new Set([...current].filter(([other]) => other !== key && live.has(other)).map(([, color]) => color));
  const now = current.get(key);
  const from = now ? colors.indexOf(now) + 1 : 0;
  const next = colors.slice(from).find((color) => !taken.has(color)) || null;
  if (!now && !next) throw new Error('all highlight colors are in use');
  setHighlightFrom(circuit, index, key, next);
  return next;
}

// ----- beats from switch phases -------------------------------------------------

/** The phases in the drawing, in the order their first switch was placed:
 * [{ key, source }], where source is that switch's own spelling. With
 * `complements`, each is followed by its complement when no switch uses that
 * yet ({ key, source, complement: true }): what a phase menu offers. */
export function switchPhases(circuit, { complements = false } = {}) {
  const phases = new Map();
  for (const component of circuit.components.values()) {
    const source = switchPhase(component);
    if (source && !phases.has(phaseKey(source))) phases.set(phaseKey(source), { key: phaseKey(source), source });
  }
  if (!complements) return [...phases.values()];
  const offered = [];
  for (const phase of phases.values()) {
    offered.push(phase);
    const key = complementKey(phase.key);
    if (![...phases.keys()].some((used) => samePhase(used, key)) && !offered.some((other) => samePhase(other.key, key))) offered.push({ key, source: complementPhase(phase.source), complement: true });
  }
  return offered;
}

const isAttachment = (component) => REFERENCE_MARKER_TYPES.includes(component?.type) || INTERFACE_PIN_TYPES.has(component?.type);

/** Net groups that are supply or ground rails: they join everything, so they
 * never count as a connection. */
function railGroups(circuit) {
  const rails = new Set();
  for (const net of circuit.nets.values()) {
    const marker = net.terminals.some(({ comp }) => REFERENCE_MARKER_TYPES.includes(circuit.components.get(comp)?.type));
    const named = net.name && REFERENCE_MARKER_TYPES.some((type) => isReferenceMarkerGlobalName(type, net.name));
    if (marker || named) rails.add(circuit.netGroupKey(net));
  }
  return rails;
}

/**
 * What still works when the phases `isClosed(phaseKey)` says are closed --
 * any set of them immediately, as a timing diagram's state has. The open
 * switches drop out and the rest splits into islands joined through anything
 * but a rail. The ends of an island are the rails, pins, and named nets (a
 * virtual connection) it touches. An island keeps working when it has a
 * device in it -- anything but switches, pins, and rail markers -- and at
 * least one end (an integrator holding its charge, a capacitor holding its
 * sample against ground), or when its closed switches join two ends (an
 * output reset to VCM), or when a closed switch in it has a device on each
 * side (capacitors sharing their charge). Anything else is cut off, and so
 * is a two-terminal part left with a terminal wired to a net nothing else shown,
 * nor a rail, pin, or name, is on. Returns a Set of the refdes that stay shown, pins and rail markers included with the parts on
 * their wire; the open switches are never in it.
 */
function liveWhen(circuit, isClosed) {
  const rails = railGroups(circuit);
  const closed = (component) => {
    if (!switchState(component)) return true;
    const phase = phaseKey(switchPhase(component));
    return phase ? isClosed(phase) : switchState(component) === 'closed';
  };
  const netsOf = new Map();
  // The non-rail net on each side of a switch.
  const sidesOf = new Map();
  // The ends a part touches: the rails it is on, and the pins on its wires.
  const endsOf = new Map();
  // Each terminal's net group, the parts on each group, and the groups a
  // rail, pin, or name holds.
  const termGroup = new Map();
  const onGroup = new Map();
  const anchored = new Set();
  for (const net of circuit.nets.values()) {
    const group = circuit.netGroupKey(net);
    const pins = net.terminals.filter(({ comp }) => INTERFACE_PIN_TYPES.has(circuit.components.get(comp)?.type)).map(({ comp }) => comp);
    if (rails.has(group) || net.name || pins.length) anchored.add(group);
    if (!onGroup.has(group)) onGroup.set(group, []);
    for (const { comp, term } of net.terminals) {
      termGroup.set(`${comp}.${term}`, group);
      onGroup.get(group).push(comp);
      if (!netsOf.has(comp)) { netsOf.set(comp, new Set()); endsOf.set(comp, new Set()); sidesOf.set(comp, new Map()); }
      if (rails.has(group)) endsOf.get(comp).add(`rail:${group}`);
      else {
        netsOf.get(comp).add(group);
        sidesOf.get(comp).set(term, group);
        // A port names its own net; that is the one end, the pin.
        if (net.name && !pins.length) endsOf.get(comp).add(group);
      }
      for (const pin of pins) endsOf.get(comp).add(`pin:${pin}`);
    }
  }
  const parts = [...circuit.components.values()].filter((c) => c.type !== 'solder' && !isAttachment(c) && closed(c));
  const live = new Set();
  const seen = new Set();
  for (const start of parts) {
    if (seen.has(start.refdes)) continue;
    // One island: each closed part reachable over non-rail nets.
    const island = [start];
    seen.add(start.refdes);
    const nets = new Set();
    for (let i = 0; i < island.length; i += 1) {
      for (const net of netsOf.get(island[i].refdes) || []) {
        if (nets.has(net)) continue;
        nets.add(net);
        for (const other of parts) {
          if (!seen.has(other.refdes) && netsOf.get(other.refdes)?.has(net)) {
            seen.add(other.refdes);
            island.push(other);
          }
        }
      }
    }
    const ends = new Set(island.flatMap((c) => [...(endsOf.get(c.refdes) || [])]));
    // Whether a device is reached from `net` within the island, not through `skip`.
    const reachesDevice = (net, skip) => {
      const nets = new Set([net]);
      const queue = [net];
      while (queue.length) {
        const at = queue.pop();
        for (const c of island) {
          if (c === skip || !netsOf.get(c.refdes)?.has(at)) continue;
          if (!switchState(c)) return true;
          for (const next of netsOf.get(c.refdes)) if (!nets.has(next)) { nets.add(next); queue.push(next); }
        }
      }
      return false;
    };
    // A closed switch with a device on each side moves charge: capacitors
    // sharing theirs, a capacitor reset.
    const sharing = () => island.some((c) => {
      if (!switchState(c)) return false;
      const sides = [...(sidesOf.get(c.refdes)?.values() || [])];
      return sides.length === 2 && sides[0] !== sides[1] && sides.every((net) => reachesDevice(net, c));
    });
    if ((ends.size && island.some((c) => !switchState(c))) || ends.size >= 2 || sharing()) for (const c of island) live.add(c.refdes);
  }
  // A two-terminal part with a terminal wired to a net nothing else shown is
  // on -- no rail, pin, or name either -- carries no current and sets nothing:
  // a feedback capacitor behind its open series switch. Dimming one can
  // leave the next dangling.
  const twoTerminal = parts.filter((c) => live.has(c.refdes) && c.terminalDefs.length === 2);
  for (let changed = true; changed;) {
    changed = false;
    for (const c of twoTerminal) {
      if (!live.has(c.refdes)) continue;
      const dangles = c.terminalDefs.some(({ name }) => {
        const group = termGroup.get(`${c.refdes}.${name}`);
        if (group === undefined || anchored.has(group)) return false;
        return !(onGroup.get(group) || []).some((other) => other !== c.refdes && live.has(other));
      });
      if (dangles) { live.delete(c.refdes); changed = true; }
    }
  }
  // A pin or rail marker goes with the parts on its own wire.
  for (const component of circuit.components.values()) {
    if (!isAttachment(component)) continue;
    const wires = [...circuit.nets.values()].filter((net) => net.terminals.some(({ comp }) => comp === component.refdes));
    if (wires.some((net) => net.terminals.some(({ comp }) => live.has(comp)))) live.add(component.refdes);
  }
  return live;
}

/** Set a switch's phase open or closed in beat `index` alone. */
function setSwitchAt(circuit, index, key, state) {
  const base = switchBase(circuit, key);
  const track = valueTrack(circuit.beats, 'switches', key, base);
  track[index] = state;
  writeValueTrack(circuit.beats, 'switches', key, track, base);
}

/**
 * Insert one beat per switch phase at `index`. Each beat has the name of its phase: its
 * switches closed and each other phase's open (a barred phase closed
 * wherever the phase it complements is open), what still works in that phase
 * shown and the rest -- open switches included -- dimmed (liveWhen). Only
 * phases some switch is on make beats. With `replace`, they replace each
 * existing beat instead. Returns how many beats.
 */
export function phaseBeats(circuit, { index = circuit.beats.length, states = null, replace = false } = {}) {
  const phases = switchPhases(circuit);
  if (!phases.length) throw new Error('no switch has a phase yet: label switches with the signal that controls them');
  if (replace) {
    circuit.beats.splice(0);
    index = 0;
  }
  // One phase closed at a time, unless `states` ([{ name, closed: Set of
  // phase keys }], a timing diagram's) says which close together.
  const steps = states || phases.map(({ key, source }) => ({
    name: source,
    closed: new Set(phases.filter((other) => phaseClosedIn(other.key, key)).map((other) => other.key)),
  }));
  const listable = [...circuit.components.values()].filter((c) => beatObjectKind(circuit, c.refdes) === 'component');
  steps.forEach(({ name, closed }, step) => {
    const at = index + step;
    const isClosed = (key) => [...closed].some((other) => samePhase(other, key));
    addBeat(circuit, { index: at, name });
    for (const phase of phases) setSwitchAt(circuit, at, phase.key, isClosed(phase.key) ? 'closed' : 'open');
    const live = liveWhen(circuit, isClosed);
    for (const component of listable) {
      setPresenceAt(circuit, at, [component.refdes], live.has(component.refdes) ? 'show' : 'dim');
    }
  });
  return steps.length;
}

// ----- model maintenance -----------------------------------------------------

/** A renamed component keeps its place in each beat. */
export function renameBeatObject(circuit, from, to) {
  for (const beat of circuit.beats || []) {
    for (const presence of PRESENCES) beat[presence] = beat[presence].map((id) => (id === from ? to : id));
    if (Object.hasOwn(beat.switches, from)) {
      beat.switches[to] = beat.switches[from];
      delete beat.switches[from];
    }
  }
}

/** A switch starting a new phase brings its old phase's per-beat positions,
 * so relabeling a phase one switch at a time keeps its beats. `move` drops
 * them from the old phase, after no switch is left on it. */
export function carryBeatSwitchKey(circuit, from, to, { move = false } = {}) {
  for (const beat of circuit.beats || []) {
    if (!Object.hasOwn(beat.switches, from) || Object.hasOwn(beat.switches, to)) continue;
    beat.switches[to] = beat.switches[from];
    if (move) delete beat.switches[from];
  }
}

/** Set phase `to`'s position in each beat opposite phase `from`'s: a
 * complement in beats. Its drawn position is left alone. */
export function invertBeatSwitchKey(circuit, from, to) {
  if (!circuit.beats?.length) return;
  const track = valueTrack(circuit.beats, 'switches', from, switchBase(circuit, from))
    .map((state) => (state === 'open' ? 'closed' : 'open'));
  writeValueTrack(circuit.beats, 'switches', to, track, switchBase(circuit, to));
}

/** A net group renamed as a whole keeps its per-beat highlights. */
export function renameBeatHighlightKey(circuit, from, to) {
  for (const beat of circuit.beats || []) {
    if (!Object.hasOwn(beat.highlights, from) || Object.hasOwn(beat.highlights, to)) continue;
    beat.highlights[to] = beat.highlights[from];
    delete beat.highlights[from];
  }
}

// ----- resolving one beat for drawing -------------------------------------------

/** The polylines a net draws: the same choice the renderer makes. */
export function drawnNetPaths(net) {
  if (net.branches) return net.branches;
  if (!net.route && net.terminals.length >= 3) {
    return steinerBranches(net.terminalWorlds(), { rects: [], pins: new Map(), wires: [] });
  }
  return [net.points()];
}

const pointKey = (p) => `${p.x},${p.y}`;

function strictlyInside(p, a, b) {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > 1e-6) return false;
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  const len = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  return dot > 1e-6 && dot < len - 1e-6;
}

/** Wire segments cut at each point that matters, keeping their origin
 * (branch index and 1-based segment index, as wireStyles key them). */
function cutSegments(paths, cuts) {
  const edges = [];
  paths.forEach((pts, branch) => {
    for (let i = 1; i < (pts?.length || 0); i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      if (a.x === b.x && a.y === b.y) continue;
      const inner = cuts.filter((p) => strictlyInside(p, a, b))
        .sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
      let from = a;
      for (const to of [...inner, b]) {
        edges.push({ a: from, b: to, branch, segment: i });
        from = to;
      }
    }
  });
  return edges;
}

function onSegment(p, a, b) {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > 1e-6) return false;
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  return dot > -1e-6 && dot < (b.x - a.x) ** 2 + (b.y - a.y) ** 2 + 1e-6;
}

/**
 * How a beat draws one repeat or fan of a stacked wire (box-stack.js
 * wireEchoes) on a net it shows in part (`wire`, { shown, dimmed } from
 * resolveBeat): the wire it repeats looks the same, piece by piece; a fan
 * looks as the wire it fans from. Returns [{ points, look, start, end }],
 * `look` 'show', 'dim', or 'hide'.
 */
export function beatEchoPieces(echo, wire) {
  const edges = [...wire.shown.map((e) => ({ ...e, look: 'show' })), ...wire.dimmed.map((e) => ({ ...e, look: 'dim' }))];
  const lookAt = (p) => edges.find((e) => onSegment(p, e.a, e.b))?.look || 'hide';
  if (!echo.shift) return [{ points: echo.points, look: lookAt(echo.origin), start: echo.start, end: echo.end }];
  const shift = echo.shift;
  const cuts = edges.flatMap((e) => [e.a, e.b]).map((p) => ({ x: p.x + shift.x, y: p.y + shift.y }));
  const out = [];
  for (let i = 1; i < echo.points.length; i += 1) {
    const a = echo.points[i - 1];
    const b = echo.points[i];
    const inner = cuts.filter((p) => strictlyInside(p, a, b))
      .sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
    let from = a;
    for (const to of [...inner, b]) {
      if (Math.hypot(to.x - from.x, to.y - from.y) < 1e-6) continue;
      const look = lookAt({ x: (from.x + to.x) / 2 - shift.x, y: (from.y + to.y) / 2 - shift.y });
      const last = out.at(-1);
      if (last?.look === look && last.points.at(-1) === from) last.points.push(to);
      else out.push({ points: [from, to], look });
      from = to;
    }
  }
  return out.map((piece, i) => ({ ...piece, start: echo.start && i === 0, end: echo.end && i === out.length - 1 }));
}

/** Which edges meet at each point. */
function edgesAt(edges) {
  const at = new Map();
  edges.forEach((edge, i) => {
    for (const key of [pointKey(edge.a), pointKey(edge.b)]) {
      if (!at.has(key)) at.set(key, new Set());
      at.get(key).add(i);
    }
  });
  return at;
}

const otherEnd = (edge, key) => (pointKey(edge.a) === key ? pointKey(edge.b) : pointKey(edge.a));

/**
 * Indices of the wire a beat keeps for a set of shown anchors:
 *
 * 1. the wire joining the anchors -- each dangling end that is not an
 *    anchor is trimmed back, so a lone anchor keeps no wire of its own; and
 * 2. each stub the drawing leaves open-ended, whole, when it hangs from
 *    that wire or from an anchor. A stub stops at a junction and is dropped
 *    where it passes something not shown (`blocked`), such as the
 *    placeholder label it carried.
 */
function keptEdges(edges, at, anchors, freeEnds, blocked) {
  const alive = new Set(edges.map((_, i) => i));
  const degree = new Map([...at].map(([key, set]) => [key, set.size]));
  const queue = [...degree.keys()].filter((key) => degree.get(key) === 1 && !anchors.has(key));
  while (queue.length) {
    const key = queue.pop();
    if (degree.get(key) !== 1 || anchors.has(key)) continue;
    const i = [...at.get(key)].find((edge) => alive.has(edge));
    alive.delete(i);
    degree.set(key, 0);
    const end = otherEnd(edges[i], key);
    degree.set(end, degree.get(end) - 1);
    if (degree.get(end) === 1 && !anchors.has(end)) queue.push(end);
  }
  const reached = new Set(anchors);
  for (const i of alive) for (const p of [edges[i].a, edges[i].b]) reached.add(pointKey(p));
  for (const start of freeEnds) {
    if (reached.has(start) || blocked.has(start)) continue;
    const chain = [];
    let key = start;
    let previous = null;
    for (let step = 0; step <= edges.length; step += 1) {
      const next = [...at.get(key)].filter((i) => i !== previous);
      if (next.length !== 1) break;
      const [i] = next;
      chain.push(i);
      key = otherEnd(edges[i], key);
      if (reached.has(key)) {
        for (const edge of chain) alive.add(edge);
        break;
      }
      if (blocked.has(key)) break;
      previous = i;
    }
  }
  return alive;
}

/**
 * What beat `index` shows. Returns null when there is no such beat.
 *
 *   hiddenRefs / hiddenLabels  objects left out (or faded in the editor)
 *   dimRefs / dimLabels        objects drawn faint
 *   switchTypes                refdes -> symbol type drawn in this beat
 *   highlights                 net group key -> color
 *   wires                      net id -> 'all' | 'none' | { shown, dimmed }
 *                              pieces [{ a, b, branch, segment }]
 */
export function resolveBeat(circuit, index) {
  const beats = circuit.beats || [];
  if (!Number.isInteger(index) || index < 0 || index >= beats.length) return null;
  const mentioned = mentionedIds(beats);
  const listedPresence = (id) => (mentioned.has(id) ? visibilityTrack(beats, id)[index] : 'show');

  const presence = new Map();
  for (const component of circuit.components.values()) {
    if (component.type !== 'solder') presence.set(component.refdes, listedPresence(component.refdes));
  }
  const refPresence = (ref) => presence.get(ref) || 'show';
  // The strongest look among a net's parts: shown beats dimmed beats hidden.
  const netPresence = (net) => {
    const looks = net.terminals.filter(({ comp }) => circuit.components.has(comp)).map(({ comp }) => refPresence(comp));
    if (!looks.length || looks.includes('show')) return 'show';
    return looks.includes('dim') ? 'dim' : 'hide';
  };
  const labelPresence = (label) => {
    if (label.owner) return refPresence(label.owner);
    if (label.parent && circuit.labels.has(label.parent)) return labelPresence(circuit.labels.get(label.parent));
    if (mentioned.has(label.id)) return listedPresence(label.id);
    // An unlisted net label goes with what it names.
    if (label.netId && circuit.nets.has(label.netId)) return netPresence(circuit.nets.get(label.netId));
    return 'show';
  };
  const hiddenLabels = new Set();
  const dimLabels = new Set();
  for (const label of circuit.labels.values()) {
    const look = labelPresence(label);
    if (look === 'hide') hiddenLabels.add(label.id);
    else if (look === 'dim') dimLabels.add(label.id);
  }
  const hiddenRefs = new Set([...presence].filter(([, look]) => look === 'hide').map(([ref]) => ref));
  const dimRefs = new Set([...presence].filter(([, look]) => look === 'dim').map(([ref]) => ref));

  const switchTypes = new Map();
  const listedKeys = new Set(beats.flatMap((beat) => Object.keys(beat.switches)));
  for (const component of circuit.components.values()) {
    if (!switchState(component) || !listedKeys.has(switchGroupKey(component))) continue;
    const type = SWITCH_TYPES[switchStateAt(circuit, component.refdes, index)];
    if (type !== component.type) switchTypes.set(component.refdes, type);
  }

  const solders = [...circuit.components.values()].filter((c) => c.type === 'solder');
  const solderPoints = solders.map((c) => ({ x: c.transform.x, y: c.transform.y }));
  const wires = new Map();
  // Arms at each point: in the drawing, on the page (shown or dimmed), shown.
  const arms = { all: new Map(), page: new Map(), shown: new Map() };
  const countArm = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  for (const net of circuit.nets.values()) {
    const terminals = net.terminals
      .map(({ comp, term }) => ({ look: refPresence(comp), point: circuit.components.get(comp)?.terminalWorld(term) }))
      .filter(({ point }) => point);
    const labels = [...circuit.labels.values()]
      .filter((label) => label.netId === net.id)
      .map((label) => ({ look: labelPresence(label), point: label.anchorWorld() }));
    const marks = [...terminals, ...labels];
    const edges = cutSegments(drawnNetPaths(net), [...marks.map(({ point }) => point), ...solderPoints]);
    const at = edgesAt(edges);
    const terminalKeys = new Set(terminals.map(({ point }) => pointKey(point)));
    const freeEnds = [...at.keys()].filter((key) => at.get(key).size === 1 && !terminalKeys.has(key));
    const keysWhere = (test) => new Set(marks.filter(({ look }) => test(look)).map(({ point }) => pointKey(point)));
    const onPage = keptEdges(edges, at, keysWhere((look) => look !== 'hide'), freeEnds, keysWhere((look) => look === 'hide'));
    const shown = keptEdges(edges, at, keysWhere((look) => look === 'show'), freeEnds, keysWhere((look) => look !== 'show'));
    const pieces = (set) => edges.filter((_, i) => set.has(i));
    wires.set(net.id, shown.size === edges.length ? 'all'
      : onPage.size === 0 ? 'none'
        : { shown: pieces(shown), dimmed: edges.filter((_, i) => onPage.has(i) && !shown.has(i)) });
    edges.forEach((edge, i) => {
      for (const p of [edge.a, edge.b]) {
        countArm(arms.all, pointKey(p));
        if (onPage.has(i)) countArm(arms.page, pointKey(p));
        if (shown.has(i)) countArm(arms.shown, pointKey(p));
      }
    });
    for (const { look, point } of terminals) {
      countArm(arms.all, pointKey(point));
      if (look !== 'hide') countArm(arms.page, pointKey(point));
      if (look === 'show') countArm(arms.shown, pointKey(point));
    }
  }
  // A junction dot marks three or more arms on the page; it goes with
  // fewer. It keeps full ink when a shown wire runs through it (two shown
  // arms), even when its third arm is dimmed.
  for (const solder of solders) {
    const key = pointKey(solder.transform);
    const all = arms.all.get(key) || 0;
    const page = arms.page.get(key) || 0;
    if (page < 3 && page < all) hiddenRefs.add(solder.refdes);
    else if ((arms.shown.get(key) || 0) < 2) dimRefs.add(solder.refdes);
  }

  const highlights = highlightsAt(circuit, index);
  return {
    index,
    hiddenRefs,
    hiddenLabels,
    dimRefs,
    dimLabels,
    switchTypes,
    highlights,
    wires,
    frame: frameAt(circuit, index),
    netHighlight: closedSwitchHighlight(circuit, (net) => busNetHighlight(circuit, highlights, net),
      (component) => switchTypes.get(component.refdes) || component.type),
    /** Symbol definition drawn for a component in this beat. */
    defOf: (component) => (switchTypes.has(component.refdes) ? getSymbol(switchTypes.get(component.refdes)) : component.def),
  };
}
