// The prototype page. Julia, compiled to WebAssembly (cesium_page.wasm), builds every frame the
// viewer draws and answers every event the viewer raises; the CesiumLink in-page host (static.js)
// carries the frames both ways. No server and no request to another origin.
//
// Two scenes. "Constellation" is the documentation's Constellation example, driven entirely from
// Julia: clicks, the overlay toggles, the popups and the keyframe chunks are events Julia answers.
// "Walker" is the earlier scene with glow trails: one window per slider change, no events.
//
// URL parameters: ?chunk=<keyframes per window> (Constellation, default 30); ?record keeps every
// event and its answer in globalThis.exchanges (bytes), for the event golden.
import { startInPage } from './static.js';
import { instantiate } from './julia.js';

const $ = (id) => document.getElementById(id);
const status = $('status');
const say = (text, failed = false) => { status.textContent = text; status.className = failed ? 'failed' : ''; };
const query = new URLSearchParams(location.search);
const CHUNK = Number(query.get('chunk') ?? 30);
const RECORD = query.has('record');
const WALKER_KEYFRAMES = 120, WALKER_DT = 60;

// --- the Julia module ---------------------------------------------------------------------------
// Exports: cl_declare(), cl_start(h, inc, T, P, F, star, mask, chunk), cl_event(length),
// walker_window(h, inc, T, P, F, star, K, dt). Each gives its bytes through the import
// `page.result(offset, length)`; an event frame comes in through `page.event_word(k)`, four bytes
// at a time.
const t0 = performance.now();
let result, pending;
const byte = (k) => pending[k] ?? 0;
const { instance } = await instantiate(await fetch('cesium_page.wasm'), {
  imports: (host) => ({ page: {
    result: (p, n) => { result = host.bytes(p, n).slice(); },
    event_word: (k) => (byte(k) | byte(k + 1) << 8 | byte(k + 2) << 16 | byte(k + 3) << 24) >>> 0,
  } }),
});
const tInstantiate = performance.now() - t0;
const call = (f, ...args) => { result = undefined; f(...args); return result ?? new Uint8Array(0); };
const clStart = (...a) => call(instance.exports.cl_start, ...a);
const clEvent = (frame) => { pending = frame; return call(instance.exports.cl_event, frame.length); };
const walkerWindow = (...a) => call(instance.exports.walker_window, ...a);

// --- the viewer ---------------------------------------------------------------------------------
let mode = 'constellation';
const perf = globalThis.perf = { intervals: [], exchanges: [], renders: [] };
globalThis.exchanges = [];
const scene = { event: (frame) => (mode === 'constellation' ? clEvent(frame) : new Uint8Array(0)) };
// The viewer is built from the session Julia declares, as a server's page is built from the one
// it gets on connect: the basemap set, the bundled Natural Earth texture first.
const viewer = await startInPage($('app'), {
  modules: ['primitives', 'ui'],
  declaration: call(instance.exports.cl_declare),
  scene,
  onExchange: exchanged,
});
const widgetScene = () => viewer.handle.widget.scene;

// What an event frame says it is, for the panel and for the measurements.
const decoder = new TextDecoder();
function topicOf(frame) {
  const n = new DataView(frame.buffer, frame.byteOffset).getUint32(0, true);
  const { params } = JSON.parse(decoder.decode(frame.subarray(4, 4 + n)));
  return { topic: `${params.module}/${params.topic}`, type: params.payload?.type };
}

// One event round trip: raised by the viewer, answered by Julia, applied, and drawn at the next
// render. The panel shows the last one that answered with frames.
function exchanged(x) {
  const { topic, type } = topicOf(x.event);
  const rec = { topic, type, raised: x.raised, wasm: x.answered - x.answering,
                apply: x.delivered - x.answered, bytes: x.answer.length, rendered: null };
  perf.exchanges.push(rec);
  if (RECORD) globalThis.exchanges.push({ event: Array.from(x.event), answer: Array.from(x.answer) });
  if (x.answer.length === 0) return;
  const s = widgetScene();
  const once = () => {
    s.postRender.removeEventListener(once);
    rec.rendered = performance.now() - x.raised;
    if (topic === 'core/keyframe') return;
    say(`${topic}${type ? ' ' + type : ''}: Julia ${rec.wasm.toFixed(1)} ms, apply ` +
        `${rec.apply.toFixed(1)} ms, ${(rec.bytes / 1024).toFixed(0)} KB, on screen ` +
        `${rec.rendered.toFixed(0)} ms after the event\n` + baseline);
  };
  s.postRender.addEventListener(once);
}

// --- frames the page builds itself ---------------------------------------------------------------
const encoder = new TextEncoder();
// One packed frame, after its length: what the static host's `deliver` takes.
function lengthPrefixed(...frames) {
  const total = frames.reduce((n, f) => n + 4 + f.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const f of frames) {
    new DataView(out.buffer).setUint32(at, f.length, true);
    out.set(f, at + 4);
    at += 4 + f.length;
  }
  return out;
}
function commandsFrame(commands) {
  const h = encoder.encode(JSON.stringify({ method: 'commands', params: { commands } }));
  const out = new Uint8Array((4 + h.length + 7) & ~7);
  new DataView(out.buffer).setUint32(0, h.length, true);
  out.set(h, 4);
  return out;
}
// The Walker scene asks for no event and shows no overlay: it takes back what the Constellation
// scene declared.
const WALKER_COMMANDS = commandsFrame([
  { module: 'core', topic: 'subscribe', payload: [] },
  { module: 'ui', topic: 'declare', payload: [] },
  { module: 'ui', topic: 'floating', payload: [] },
  { module: 'core', topic: 'furniture', payload: {
    items: { timeline: true, animation: true, keyframe: true, cameraFollow: true, sceneMode: true,
             fullscreen: true, home: true, projection: false, basemap: true, annotations: true,
             navHelp: false, inspector: false, canvasCapture: false },
    region: 'top-right' } },
]);

// --- the controls ---------------------------------------------------------------------------------
const DEFAULTS = {
  constellation: { h: 2000, inc: 53, P: 5, S: 8, F: 1, star: false, mask: 10 },
  walker: { h: 550, inc: 53, P: 4, S: 6, F: 1, star: false, mask: 10 },
};
const inputs = ['h', 'inc', 'P', 'S', 'F', 'mask', 'star'].map($);
const value = (el) => (el.type === 'checkbox' ? (el.checked ? 1 : 0) : Number(el.value));
let baseline = '';
function setDefaults() {
  const d = DEFAULTS[mode];
  for (const el of inputs) {
    if (el.type === 'checkbox') el.checked = d[el.id]; else el.value = d[el.id];
  }
  $('maskrow').style.display = mode === 'constellation' ? '' : 'none';
}
function update() {
  const [h, inc, P, S, F0, mask, star] = inputs.map(value);
  const F = Math.min(F0, P - 1);
  inputs.forEach((el) => { el.nextElementSibling.textContent = el.type === 'checkbox' ? '' : el.value; });
  const args = mode === 'constellation' ? [h, inc, P * S, P, F, star, mask, CHUNK]
                                        : [h, inc, P * S, P, F, star, WALKER_KEYFRAMES, WALKER_DT];
  const t = performance.now();
  const frames = mode === 'constellation' ? clStart(...args) : walkerWindow(...args);
  if (RECORD) globalThis.exchanges.push({ mode, start: args, answer: Array.from(frames) });
  const tJulia = performance.now() - t;
  if (frames.length === 0) return say('no frame for these inputs', true);
  const t2 = performance.now();
  viewer.deliver(mode === 'constellation' ? frames : lengthPrefixed(WALKER_COMMANDS, frames));
  const tApply = performance.now() - t2;
  baseline = `${P * S} satellites, F = ${F}${mode === 'constellation' ? `, mask ${mask}°, ${CHUNK} keyframes per window` : `, ${WALKER_KEYFRAMES} keyframes`}\n` +
    `scene: Julia ${tJulia.toFixed(1)} ms, ${(frames.length / 1024).toFixed(0)} KB, apply ${tApply.toFixed(1)} ms\n` +
    `WASM instantiate ${tInstantiate.toFixed(0)} ms`;
  say(baseline);
  globalThis.lastFrame = { mode, bytes: frames.length, julia_ms: tJulia, apply_ms: tApply,
                           instantiate_ms: tInstantiate };
}
let queued = false;
for (const el of inputs) {
  el.addEventListener('input', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; update(); });
  });
}
$('scene').addEventListener('change', (e) => { mode = e.target.value; setDefaults(); update(); });

// --- the FPS counter ------------------------------------------------------------------------------
// Frames per second and the time between frames, over the last second, from requestAnimationFrame;
// and the main-thread time Cesium spends in one update and render (preUpdate to postRender).
let renderStart = 0, renderSum = 0, renderMax = 0, renderN = 0;
function hookRender(s) {
  s.preUpdate.addEventListener(() => { renderStart = performance.now(); });
  s.postRender.addEventListener(() => {
    const d = performance.now() - renderStart;
    renderSum += d; renderN++; renderMax = Math.max(renderMax, d);
    if (perf.renders.length < 200000) perf.renders.push(d);
  });
}
hookRender(widgetScene());
let prev = performance.now(), windowStart = prev, n = 0, sum = 0, worst = 0;
function frame(now) {
  const dt = now - prev;
  prev = now;
  n++; sum += dt; worst = Math.max(worst, dt);
  if (perf.intervals.length < 200000) perf.intervals.push(dt);
  if (now - windowStart >= 1000) {
    if ($('fpsOn').checked) {
      $('fps').textContent =
        `${(n * 1000 / (now - windowStart)).toFixed(1)} FPS   frame ${(sum / n).toFixed(1)} ms (max ${worst.toFixed(0)})\n` +
        `Cesium update+render ${(renderN ? renderSum / renderN : 0).toFixed(1)} ms (max ${renderMax.toFixed(0)})`;
    }
    windowStart = now; n = 0; sum = 0; worst = 0; renderSum = 0; renderN = 0; renderMax = 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
$('fpsOn').addEventListener('change', (e) => { $('fps').style.display = e.target.checked ? '' : 'none'; });
$('cesiumFps').addEventListener('change', (e) => { widgetScene().debugShowFramesPerSecond = e.target.checked; });

setDefaults();
update();
