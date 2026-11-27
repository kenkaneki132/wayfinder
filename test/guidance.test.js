import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentile, corridorCloseness, corridorOf, objectCloseness, decide, Announcer, VIBRATION } from '../src/guidance.js';

/** Builds a w×h depth map: background value `bg`, with rectangles of closer values. */
function depthMap(w, h, bg, rects = []) {
  const d = new Float32Array(w * h).fill(bg);
  for (const { x0, x1, y0, y1, v } of rects) for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let x = Math.floor(x0 * w); x < x1 * w; x++) d[y * w + x] = v;
  return d;
}
const W = 60, H = 40;

test('percentile', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 0.5), 3);
  assert.equal(percentile([], 0.9), 0);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
});

test('corridorCloseness sees a near obstacle in the center corridor', () => {
  const c = corridorCloseness(depthMap(W, H, 0.3, [{ x0: 0.4, x1: 0.6, y0: 0.4, y1: 1, v: 0.95 }]), W, H);
  assert.ok(c.center > 0.9);
  assert.ok(c.left < 0.4 && c.right < 0.4);
  assert.ok(Math.abs(c.median - 0.3) < 1e-6);
});

test('corridorCloseness ignores the top of the frame (sky, ceiling)', () => {
  const c = corridorCloseness(depthMap(W, H, 0.3, [{ x0: 0.4, x1: 0.6, y0: 0, y1: 0.3, v: 1 }]), W, H);
  assert.ok(c.center < 0.4);
});

test('corridorOf / objectCloseness', () => {
  assert.equal(corridorOf({ x: 0.05, y: 0, w: 0.1, h: 0.1 }), 'left');
  assert.equal(corridorOf({ x: 0.4, y: 0, w: 0.2, h: 0.1 }), 'center');
  assert.equal(corridorOf({ x: 0.8, y: 0, w: 0.1, h: 0.1 }), 'right');
  assert.ok(objectCloseness({ x: 0.4, y: 0.3, w: 0.2, h: 0.7 }) > objectCloseness({ x: 0.4, y: 0.4, w: 0.05, h: 0.1 }));
});

const close = (left, center, right, median = 0.3) => ({ left, center, right, median });

test('clear path', () => {
  const d = decide(close(0.35, 0.4, 0.33));
  assert.equal(d.level, 'clear');
  assert.equal(d.message, 'Path clear');
});

test('near obstacle ahead → step toward the clearer side', () => {
  const d = decide(close(0.9, 0.95, 0.35));
  assert.equal(d.level, 'stop');
  assert.equal(d.direction, 'right');
  assert.match(d.message, /Step right/);
});

test('caution ahead → bear toward the side with lower risk', () => {
  const d = decide(close(0.4, 0.7, 0.45));
  assert.equal(d.level, 'caution');
  assert.equal(d.direction, 'left');
});

test('everything blocked → stop with no direction', () => {
  const d = decide(close(0.9, 0.95, 0.92));
  assert.equal(d.level, 'stop');
  assert.equal(d.direction, null);
  assert.match(d.message, /Stop/);
});

test('a uniformly close scene (e.g. phone facing a wall evenly) uses the scene-relative margin', () => {
  // everything equally "close" relative to itself: no corridor stands out from the median
  const d = decide(close(0.8, 0.8, 0.8, 0.8));
  assert.equal(d.level, 'clear');
});

test('detections name the obstacle and can raise risk without depth', () => {
  const person = { label: 'person', score: 0.9, box: { x: 0.4, y: 0.2, w: 0.2, h: 0.75 } };
  const d = decide(null, [person]);
  assert.equal(d.level, 'stop');
  assert.match(d.message, /^Person close ahead/);
  const far = decide(null, [{ label: 'person', score: 0.9, box: { x: 0.45, y: 0.3, w: 0.05, h: 0.12 } }]);
  assert.equal(far.level, 'clear');
});

test('non-obstacle labels and low-confidence detections are ignored', () => {
  assert.equal(decide(null, [{ label: 'cell phone', score: 0.99, box: { x: 0.4, y: 0.2, w: 0.2, h: 0.75 } }]).level, 'clear');
  assert.equal(decide(null, [{ label: 'person', score: 0.3, box: { x: 0.4, y: 0.2, w: 0.2, h: 0.75 } }]).level, 'clear');
});

test('Announcer: speaks on change and escalation, throttles repeats', () => {
  const a = new Announcer({ repeatStopMs: 3000, repeatCautionMs: 6000, clearAfterMs: 4000 });
  const clear = decide(close(0.3, 0.3, 0.3)), caution = decide(close(0.4, 0.7, 0.45)), stop = decide(close(0.9, 0.95, 0.35));
  assert.equal(a.shouldSpeak(clear, 0), true);        // first message
  assert.equal(a.shouldSpeak(clear, 500), false);     // unchanged
  assert.equal(a.shouldSpeak(caution, 1000), true);   // escalation
  assert.equal(a.shouldSpeak(caution, 3000), false);  // too soon to repeat caution
  assert.equal(a.shouldSpeak(stop, 3100), true);      // escalation is immediate
  assert.equal(a.shouldSpeak(stop, 4000), false);
  assert.equal(a.shouldSpeak(stop, 6200), true);      // stop repeats every 3s
  assert.equal(a.shouldSpeak(clear, 6500), false);    // don't announce a momentary clear
  assert.equal(a.shouldSpeak(clear, 10300), true);    // clear after it persists
});

test('vibration patterns escalate', () => {
  assert.ok(VIBRATION.stop.length > VIBRATION.caution.length);
  assert.deepEqual(VIBRATION.clear, []);
});
