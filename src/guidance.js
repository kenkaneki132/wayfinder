// WayFinder guidance: turns a relative depth map + object detections into a walking instruction.
// Pure and deterministic (time is injected) so every decision is unit-testable.

export const CORRIDORS = ['left', 'center', 'right'];
export const OBSTACLES = new Set(['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck', 'dog', 'cat', 'bench', 'chair',
  'couch', 'potted plant', 'dining table', 'fire hydrant', 'stop sign', 'parking meter', 'suitcase', 'backpack', 'skateboard', 'bed', 'toilet', 'tv', 'refrigerator']);

/** Percentile of an array of numbers (p in [0,1]). */
export function percentile(values, p) {
  if (!values.length) return 0;
  const s = Float32Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}

/**
 * Splits the lower part of a depth map (where obstacles in the walking path appear) into three
 * vertical corridors and returns a robust "closeness" (90th percentile) for each.
 * depth: Float32Array of length w*h with values in [0,1], higher = closer (relative inverse depth).
 */
export function corridorCloseness(depth, w, h, { top = 0.35, stride = 2 } = {}) {
  const buckets = { left: [], center: [], right: [] };
  const all = [];
  for (let y = Math.floor(h * top); y < h; y += stride) {
    for (let x = 0; x < w; x += stride) {
      const v = depth[y * w + x];
      all.push(v);
      buckets[x < w / 3 ? 'left' : x < (2 * w) / 3 ? 'center' : 'right'].push(v);
    }
  }
  return {
    left: percentile(buckets.left, 0.9),
    center: percentile(buckets.center, 0.9),
    right: percentile(buckets.right, 0.9),
    median: percentile(all, 0.5),
  };
}

export const corridorOf = (box) => { const cx = box.x + box.w / 2; return cx < 1 / 3 ? 'left' : cx < 2 / 3 ? 'center' : 'right'; };

/**
 * Object closeness from geometry: big boxes whose bottom edge is low in the frame are near.
 * Returns [0,1].
 */
// e.g. a person filling 75% of the frame height with feet near the bottom edge → ~0.93 (near);
// a distant person 12% tall → ~0.16 (clear).
export const objectCloseness = (box) => Math.max(0, Math.min(1, 0.5 * (box.y + box.h) + 0.8 * box.h - 0.15));

/**
 * Decide what to tell the user.
 * @param closeness {left, center, right, median} from corridorCloseness (or null when depth unavailable)
 * @param detections [{label, score, box:{x,y,w,h}}] normalized
 * @returns {level: 'clear'|'caution'|'stop', direction: 'ahead'|'left'|'right'|null, message, blocked:{left,center,right}, key}
 */
export function decide(closeness, detections = [], { near = 0.78, caution = 0.62, margin = 0.12 } = {}) {
  const risk = { left: 0, center: 0, right: 0 };
  const named = { left: null, center: null, right: null };
  if (closeness) {
    for (const c of CORRIDORS) {
      // relative to the scene: a corridor only counts as close if it stands out from the median
      const stand = closeness[c] - closeness.median;
      risk[c] = stand >= margin ? closeness[c] : closeness[c] * 0.6;
    }
  }
  for (const d of detections) {
    if (!OBSTACLES.has(d.label) || d.score < 0.5) continue;
    const c = corridorOf(d.box), oc = objectCloseness(d.box);
    if (oc > risk[c]) risk[c] = oc;
    if (oc >= caution && (!named[c] || oc > named[c].oc)) named[c] = { label: d.label, oc };
  }
  const blocked = Object.fromEntries(CORRIDORS.map((c) => [c, risk[c] >= near ? 'near' : risk[c] >= caution ? 'caution' : 'clear']));
  const what = (c) => (named[c] ? named[c].label : 'obstacle');

  if (blocked.center === 'clear') return out('clear', 'ahead', 'Path clear', blocked);
  const sides = ['left', 'right'].filter((s) => blocked[s] === 'clear').sort((a, b) => risk[a] - risk[b]);
  if (blocked.center === 'near') {
    if (sides.length) return out('stop', sides[0], `${cap(what('center'))} close ahead. Step ${sides[0]}.`, blocked);
    return out('stop', null, `Stop. ${cap(what('center'))} ahead, no clear side.`, blocked);
  }
  if (sides.length) return out('caution', sides[0], `${cap(what('center'))} ahead. Bear ${sides[0]}.`, blocked);
  return out('caution', 'ahead', `${cap(what('center'))} ahead. Slow down.`, blocked);
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const out = (level, direction, message, blocked) => ({ level, direction, message, blocked, key: `${level}:${direction}` });

/**
 * Speech throttle: only announce when the instruction changes, the situation gets more severe,
 * or a stop/caution persists long enough to warrant a reminder.
 */
export class Announcer {
  constructor({ repeatStopMs = 3000, repeatCautionMs = 6000, clearAfterMs = 4000 } = {}) {
    Object.assign(this, { repeatStopMs, repeatCautionMs, clearAfterMs });
    this.lastKey = null; this.lastAt = -Infinity; this.lastLevel = 'clear';
  }

  shouldSpeak(decision, t) {
    const rank = { clear: 0, caution: 1, stop: 2 };
    const since = t - this.lastAt;
    let speak = false;
    if (decision.key !== this.lastKey) {
      // don't chatter "path clear" for momentary gaps
      speak = decision.level !== 'clear' || (this.lastLevel !== 'clear' && since >= this.clearAfterMs) || this.lastKey === null;
      if (rank[decision.level] > rank[this.lastLevel]) speak = true;
    } else if (decision.level === 'stop') speak = since >= this.repeatStopMs;
    else if (decision.level === 'caution') speak = since >= this.repeatCautionMs;
    if (speak) { this.lastKey = decision.key; this.lastAt = t; this.lastLevel = decision.level; }
    return speak;
  }
}

/** navigator.vibrate patterns per level. */
export const VIBRATION = { clear: [], caution: [120], stop: [220, 90, 220, 90, 220] };
