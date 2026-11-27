import { corridorCloseness, decide, Announcer, VIBRATION, CORRIDORS } from './guidance.js';

const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const DEPTH_MODEL = 'Xenova/depth-anything-small-hf';
const DETECT_MODEL = 'Xenova/yolos-tiny';
const SAMPLE = 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/cats.jpg';
const INPUT_W = 320;

const $ = (s) => document.querySelector(s);
const view = $('#view'), ctx = view.getContext('2d');
const announcer = new Announcer();
let models, running = false, busy = false, lastDepth = null;

async function loadModels() {
  if (models) return models;
  const lib = await import(TRANSFORMERS);
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status !== 'progress' || !p.total) return;
    files.set(p.file, p);
    const done = [...files.values()].reduce((a, f) => a + f.loaded, 0), total = [...files.values()].reduce((a, f) => a + f.total, 0);
    $('#status').textContent = `Downloading models… ${(done / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`;
  };
  setInstruction({ level: 'caution', message: 'Loading…' });
  const [depth, detect] = await Promise.all([
    lib.pipeline('depth-estimation', DEPTH_MODEL, { progress_callback }),
    lib.pipeline('object-detection', DETECT_MODEL, { progress_callback }),
  ]);
  $('#status').textContent = 'Models ready. Running on this device.';
  return (models = { lib, depth, detect });
}

function frameCanvas(source, sw, sh) {
  const c = document.createElement('canvas');
  c.width = INPUT_W; c.height = Math.round((INPUT_W * sh) / sw);
  c.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** Runs both models on one frame and returns {decision, depth, detections, ms}. */
async function analyze(canvas) {
  const { lib, depth, detect } = await loadModels();
  const t0 = performance.now();
  const img = lib.RawImage.fromCanvas(canvas);
  const [d, dets] = [await depth(img), await detect(img, { threshold: 0.5, percentage: true })];
  const map = d.depth;                                       // RawImage, 1 channel, 0..255, brighter = closer
  const ch = map.channels || 1;
  const f = new Float32Array(map.width * map.height);
  for (let i = 0; i < f.length; i++) f[i] = map.data[i * ch] / 255;
  const detections = dets.map((x) => ({ label: x.label, score: x.score, box: { x: x.box.xmin, y: x.box.ymin, w: x.box.xmax - x.box.xmin, h: x.box.ymax - x.box.ymin } }));
  const near = +$('#sens').value;
  const decision = decide(corridorCloseness(f, map.width, map.height), detections, { near, caution: near - 0.16 });
  return { decision, depth: { data: f, w: map.width, h: map.height }, detections, ms: Math.round(performance.now() - t0) };
}

function setInstruction(decision) {
  const el = $('#instruction');
  el.textContent = decision.message;
  el.className = `instruction ${decision.level}`;
  if (decision.blocked) CORRIDORS.forEach((c, i) => { $(['#cl', '#cc', '#cr'][i]).className = decision.blocked[c] === 'clear' ? '' : decision.blocked[c]; });
}

function announce(decision) {
  if (!announcer.shouldSpeak(decision, performance.now())) return;
  if ($('#speech').checked && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(decision.message);
    u.rate = 1.1;
    speechSynthesis.speak(u);
  }
  if ($('#vibrate').checked && navigator.vibrate && VIBRATION[decision.level].length) navigator.vibrate(VIBRATION[decision.level]);
}

function draw(source, sw, sh, result) {
  const r = view.getBoundingClientRect();
  view.width = Math.round(r.width); view.height = Math.round(r.height);
  // cover-fit the source into the view
  const s = Math.max(view.width / sw, view.height / sh), dw = sw * s, dh = sh * s, ox = (view.width - dw) / 2, oy = (view.height - dh) / 2;
  ctx.drawImage(source, ox, oy, dw, dh);
  if (!result) return;
  if ($('#heat').checked && result.depth) {
    const { data, w, h } = result.depth;
    const hm = new ImageData(w, h);
    for (let i = 0; i < data.length; i++) { const v = data[i]; hm.data[i * 4] = 255 * v; hm.data[i * 4 + 1] = 80 * (1 - v); hm.data[i * 4 + 2] = 255 * (1 - v); hm.data[i * 4 + 3] = 150; }
    const tmp = Object.assign(document.createElement('canvas'), { width: w, height: h });
    tmp.getContext('2d').putImageData(hm, 0, 0);
    ctx.drawImage(tmp, ox, oy, dw, dh);
  }
  ctx.lineWidth = 3; ctx.font = '700 15px system-ui';
  for (const d of result.detections) {
    const x = ox + d.box.x * dw, y = oy + d.box.y * dh;
    ctx.strokeStyle = '#ffd400'; ctx.strokeRect(x, y, d.box.w * dw, d.box.h * dh);
    ctx.fillStyle = '#ffd400'; ctx.fillText(d.label, x + 4, y + 18);
  }
}

async function tick() {
  if (!running) return;
  const v = $('#video');
  if (!busy && v.readyState >= 2) {
    busy = true;
    try {
      const res = await analyze(frameCanvas(v, v.videoWidth, v.videoHeight));
      lastDepth = res;
      setInstruction(res.decision);
      announce(res.decision);
      $('#status').textContent = `Analyzed in ${res.ms} ms · on-device`;
    } catch (e) { $('#status').textContent = '⚠ ' + e.message; }
    busy = false;
  }
  draw(v, v.videoWidth || 4, v.videoHeight || 3, lastDepth);
  requestAnimationFrame(tick);
}

$('#start').addEventListener('click', async () => {
  if (running) {
    running = false;
    $('#video').srcObject?.getTracks().forEach((t) => t.stop());
    $('#start').textContent = '▶ Start camera';
    setInstruction({ level: 'clear', message: 'Stopped' });
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
    const v = $('#video'); v.srcObject = stream; await v.play();
    running = true;
    $('#start').textContent = '■ Stop';
    await loadModels();
    requestAnimationFrame(tick);
  } catch (e) { $('#status').textContent = 'Camera unavailable: ' + e.message + '. Try “Analyze a photo”.'; }
});

async function analyzeImage(src) {
  const img = new Image(); img.crossOrigin = 'anonymous'; img.src = src; await img.decode();
  setInstruction({ level: 'caution', message: 'Analyzing…' });
  const res = await analyze(frameCanvas(img, img.naturalWidth, img.naturalHeight));
  setInstruction(res.decision); announce(res.decision);
  draw(img, img.naturalWidth, img.naturalHeight, res);
  $('#status').textContent = `Analyzed in ${res.ms} ms · on-device · found: ${res.detections.map((d) => d.label).join(', ') || 'no listed obstacles'}`;
  lastPhoto = { img, res };
}
let lastPhoto = null;
$('#photo').addEventListener('change', (e) => e.target.files[0] && analyzeImage(URL.createObjectURL(e.target.files[0])).catch((err) => { $('#status').textContent = '⚠ ' + err.message; }));
$('#sample').addEventListener('click', () => analyzeImage(SAMPLE).catch((err) => { $('#status').textContent = '⚠ ' + err.message; }));
$('#heat').addEventListener('change', () => { if (!running && lastPhoto) draw(lastPhoto.img, lastPhoto.img.naturalWidth, lastPhoto.img.naturalHeight, lastPhoto.res); });
