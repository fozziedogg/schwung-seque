// moono test bench: knobs, keyboard, MIDI and a scope around the WebAssembly engine.
'use strict';

const PAGES = {
  'page-main':  ['cutoff', 'emphasis', 'contour', 'f_decay', 'glide', 'osc2_tune', 'sub_lvl', 'drive'],
  'page-osc':   ['osc1_lvl', 'pw', 'osc2_lvl', 'osc2_tune', 'sub_lvl', 'noise_lvl'],
  'page-env':   ['f_attack', 'f_decay', 'f_sustain', 'f_release', 'a_attack', 'a_decay', 'a_sustain', 'a_release'],
  'page-mod':   ['lfo_rate', 'lfo_pitch', 'lfo_filt', 'lfo_fade', 'lfo_amt', 'mod_amt'],
  'page-voice': ['vel_filt', 'vel_amp', 'press_filt', 'keytrack', 'a_decay', 'age', 'bass_comp', 'level'],
};
const ENUMS = {
  'enums-osc': ['osc1_wave', 'osc2_wave'],
  'enums-mod':   ['lfo_wave', 'lfo_dest', 'mod_dest', 'mod_src', 'lfo_pol', 'f_invert'],
  'enums-voice': ['legato', 'env_reset'],
  'enums-engine': ['oversample', 'passes'],
  'filter-seg': ['filter'],
};
const PRESETS = {
  Init: {},
  Bass: { cutoff: .22, emphasis: .45, contour: .62, f_decay: .32, f_sustain: 0, a_decay: .45, a_sustain: .6,
          a_release: .15, osc2_tune: .25, drive: .35 },
  Lead: { cutoff: .45, emphasis: .35, contour: .4, f_attack: .25, f_decay: .6, f_sustain: .5, glide: .45,
          legato: 1, a_release: .45 },
  'Self-osc': { osc1_lvl: 0, osc2_lvl: 0, emphasis: 1, contour: 0, keytrack: 1, cutoff: .371, a_sustain: 1, age: 0 },
};

// Readouts mirror the engine's mappings in dsp/moono_dsp.c.
const knobTime = (v) => 0.0005 * Math.pow(10, v * 4.3);
const fmtTime = (s) => s < 1 ? `${(s * 1000).toFixed(s < 0.01 ? 1 : 0)} ms` : `${s.toFixed(2)} s`;
const pct = (v) => `${Math.round(v * 100)}`;
const FORMAT = {
  cutoff: (v) => { const f = 20 * Math.pow(2, v * 10); return f < 1000 ? `${f.toFixed(0)} Hz` : `${(f / 1000).toFixed(1)} kHz`; },
  drive: (v) => `+${(v * 24).toFixed(1)} dB`,
  glide: (v) => v <= 0 ? 'off' : fmtTime(0.001 * Math.pow(10, v * 3.3)),
  osc2_tune: (v) => { const c = Math.round((v - 0.5) * 4800), st = Math.trunc(c / 100), ct = c - st * 100;
    const sg = (x) => (x > 0 ? '+' : '') + x; return ct ? `${sg(st)} st ${sg(ct)} ct` : `${sg(st)} st`; },
  f_attack: (v) => fmtTime(knobTime(v)), f_decay: (v) => fmtTime(knobTime(v)), f_release: (v) => fmtTime(knobTime(v)),
  a_attack: (v) => fmtTime(knobTime(v)), a_decay: (v) => fmtTime(knobTime(v)), a_release: (v) => fmtTime(knobTime(v)),
  pw: (v) => `${Math.round((0.5 - 0.45 * v) * 100)} %`,
  keytrack: (v) => `${Math.round(v * 100)} %`,
  lfo_rate: (v) => { let o = 9.3014 * v; if (v > 0.72) o += 63.6 * (v - 0.72) ** 2; const f = 0.05 * 2 ** o; return f < 1000 ? `${f < 10 ? f.toFixed(2) : f.toFixed(1)} Hz` : `${(f / 1000).toFixed(2)} kHz`; },
  lfo_pitch: (v) => `±${(v * v * 12).toFixed(2)} st`,
  lfo_filt: (v) => `±${(v * v * 5).toFixed(2)} oct`,
  lfo_fade: (v) => { const d = (v - 0.5) * 2; return Math.abs(d) <= 0.02 ? 'off' : `${d < 0 ? 'in' : 'out'} ${fmtTime(0.05 + d * d * 3)}`; },
  press_filt: (v) => `+${(v * v * 6).toFixed(2)} oct`,
  lfo_amt: (v) => { const a = (v - 0.5) * 10; return Math.abs(a) < 0.05 ? 'off' : `${a > 0 ? '+' : ''}${a.toFixed(1)}`; },
  mod_amt: (v) => { const a = (v - 0.5) * 10; return Math.abs(a) < 0.05 ? 'off' : `${a > 0 ? '+' : ''}${a.toFixed(1)}`; },
};
const BIPOLAR = new Set(['lfo_fade', 'osc2_tune', 'lfo_amt', 'mod_amt']);   // knobs centred at 0.5

let P = [];            // {id, key, name, def, opts}
const byKey = {};
const values = [];
const views = {};      // key -> [update functions]
let wasmBytes = null;
let ctx = null, node = null, analyser = null;

// ---- engine metadata from the same wasm the audio thread runs ----------------------------------
async function loadMeta() {
  wasmBytes = await (await fetch('moono.wasm')).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const w = instance.exports;
  if (w._initialize) w._initialize();
  const str = (p) => { const m = new Uint8Array(w.memory.buffer); let s = ''; while (m[p]) s += String.fromCharCode(m[p++]); return s; };
  for (let i = 0; i < w.param_count(); i++) {
    const opts = str(w.param_opts(i));
    const p = { id: i, key: str(w.param_key(i)), name: str(w.param_name(i)), def: w.param_def(i), opts: opts ? opts.split(',') : null };
    P.push(p); byKey[p.key] = p; values[i] = p.def;
  }
}

function setParam(key, v, fromUI = true) {
  const p = byKey[key];
  if (!p) return;
  v = p.opts ? Math.round(Math.min(Math.max(v, 0), p.opts.length - 1)) : Math.min(Math.max(v, 0), 1);
  values[p.id] = v;
  for (const f of views[key] || []) f(v);
  if (node) node.port.postMessage({ t: 'set', id: p.id, v });
  if (fromUI) moveSend(key, v);
  updateSettings();
}

// ---- knobs ------------------------------------------------------------------------------------
const A0 = -135, A1 = 135;
function arc(a0, a1, r = 20) {
  const pt = (a) => [26 + r * Math.sin(a * Math.PI / 180), 26 - r * Math.cos(a * Math.PI / 180)];
  const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
  return `M${x0},${y0} A${r},${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} 1 ${x1},${y1}`;
}

function makeKnob(key) {
  const p = byKey[key];
  const el = document.createElement('div');
  el.className = 'knob';
  el.title = `${p.key} (double-click to reset)`;
  el.innerHTML = `<svg viewBox="0 0 52 52">
      <path d="${arc(A0, A1)}" stroke="#2e3038" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path class="fill" stroke="#f2a33a" stroke-width="5" fill="none" stroke-linecap="round"/>
      <line class="ptr" x1="26" y1="26" x2="26" y2="10" stroke="#e6e6e9" stroke-width="2" stroke-linecap="round"/>
    </svg><div class="label">${p.name}</div><div class="value"></div>`;
  const fill = el.querySelector('.fill'), ptr = el.querySelector('.ptr'), val = el.querySelector('.value');
  const update = (v) => {
    const a = A0 + (A1 - A0) * v;
    const from = BIPOLAR.has(key) ? 0 : A0;
    fill.setAttribute('d', Math.abs(a - from) < 0.5 ? '' : arc(Math.min(from, a), Math.max(from, a)));
    ptr.setAttribute('transform', `rotate(${a} 26 26)`);
    val.textContent = (FORMAT[key] || pct)(v);
  };
  (views[key] ??= []).push(update);
  update(values[p.id]);

  let startY = 0, startV = 0;
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId); startY = e.clientY; startV = values[p.id];
  });
  el.addEventListener('pointermove', (e) => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    const range = e.shiftKey ? 1200 : 200;
    setParam(key, startV + (startY - e.clientY) / range);
  });
  el.addEventListener('dblclick', () => setParam(key, p.def));
  el.addEventListener('wheel', (e) => { e.preventDefault(); setParam(key, values[p.id] - e.deltaY / (e.shiftKey ? 3000 : 600)); }, { passive: false });
  return el;
}

function makeEnum(key, showLabel = true) {
  const p = byKey[key];
  const wrap = document.createElement('div');
  wrap.className = 'enum';
  if (showLabel) wrap.innerHTML = `<span class="label">${p.name}</span>`;
  const seg = document.createElement('div');
  seg.className = 'seg';
  const buttons = p.opts.map((o, i) => {
    const b = document.createElement('button');
    b.textContent = o;
    b.addEventListener('click', () => setParam(key, i));
    seg.appendChild(b);
    return b;
  });
  wrap.appendChild(seg);
  const update = (v) => buttons.forEach((b, i) => b.classList.toggle('on', i === v));
  (views[key] ??= []).push(update);
  update(values[p.id]);
  return wrap;
}

// ---- notes: computer keys, on-screen keys, MIDI -------------------------------------------------
const KEYMAP = 'awsedftgyhujkolp;'.split('');   // C C# D D# E F F# G G# A A# B C C# D D# E
let octaveBase = 48;
const held = new Map();                            // note -> count of sources holding it
const keyDown = {};                                // computer key -> note

function noteOn(n, v = +document.getElementById('vel').value) {
  ensureAudio();
  held.set(n, (held.get(n) || 0) + 1);
  if (node) node.port.postMessage({ t: 'on', n, v });
  paintKeys();
}
function noteOff(n) {
  const c = (held.get(n) || 0) - 1;
  if (c <= 0) held.delete(n); else held.set(n, c);
  if (node) node.port.postMessage({ t: 'off', n });
  paintKeys();
}
function panic() {
  held.clear();
  for (const k in keyDown) delete keyDown[k];
  if (node) node.port.postMessage({ t: 'panic' });
  paintKeys();
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n) => `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
let keyEls = [];
function buildKeyboard() {
  const kbd = document.getElementById('kbd');
  kbd.innerHTML = '';
  keyEls = [];
  const whiteW = 700 / 15;
  let wi = 0;
  for (let i = 0; i < 25; i++) {
    const n = octaveBase + i, pc = n % 12, black = [1, 3, 6, 8, 10].includes(pc);
    const k = document.createElement('div');
    k.className = black ? 'bk' : 'wk';
    if (black) { k.style.left = `${wi * whiteW - whiteW * 0.3}px`; k.style.width = `${whiteW * 0.6}px`; }
    else { k.style.left = `${wi * whiteW}px`; k.style.width = `${whiteW}px`; if (pc === 0) k.innerHTML = `<small>${noteName(n)}</small>`; wi++; }
    k.addEventListener('pointerdown', (e) => { k.setPointerCapture(e.pointerId); k.dataset.held = '1'; noteOn(n); });
    const up = () => { if (k.dataset.held) { delete k.dataset.held; noteOff(n); } };
    k.addEventListener('pointerup', up);
    k.addEventListener('pointercancel', up);
    kbd.appendChild(k);
    keyEls.push([n, k]);
  }
  document.getElementById('oct').textContent = noteName(octaveBase);
}
function paintKeys() { for (const [n, k] of keyEls) k.classList.toggle('down', held.has(n)); }

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  const k = e.key.toLowerCase();
  if (e.repeat) { if (KEYMAP.includes(k)) e.preventDefault(); return; }
  if (k === ' ') { e.preventDefault(); panic(); return; }
  if (k === 'z' || k === 'x') {
    octaveBase = Math.min(96, Math.max(12, octaveBase + (k === 'z' ? -12 : 12)));
    buildKeyboard(); paintKeys(); return;
  }
  const i = KEYMAP.indexOf(k);
  if (i < 0 || keyDown[k] !== undefined) return;
  e.preventDefault();
  keyDown[k] = octaveBase + i;
  noteOn(keyDown[k]);
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (keyDown[k] === undefined) return;
  noteOff(keyDown[k]);
  delete keyDown[k];
});
window.addEventListener('blur', panic);

async function setupMIDI() {
  if (!navigator.requestMIDIAccess) return;
  try {
    const access = await navigator.requestMIDIAccess();
    const hook = () => { for (const input of access.inputs.values()) input.onmidimessage = onMIDI; };
    hook();
    access.onstatechange = hook;
  } catch { /* no MIDI: fine */ }
}
let midiOn = localStorage.getItem('moono.midi') === 'on';
function setMidiOn(on) {
  midiOn = on;
  localStorage.setItem('moono.midi', on ? 'on' : 'off');
  const b = document.getElementById('midi');
  b.textContent = on ? 'MIDI in: On' : 'MIDI in: Off';
  b.classList.toggle('on', on);
  if (!on) panic();
}
function onMIDI(e) {
  if (!midiOn) return;
  const [st, d1, d2] = e.data, type = st & 0xf0;
  if (type === 0x90 && d2 > 0) { ensureAudio(); held.set(d1, (held.get(d1) || 0) + 1); node?.port.postMessage({ t: 'on', n: d1, v: d2 }); paintKeys(); }
  else if (type === 0x80 || (type === 0x90 && d2 === 0)) noteOff(d1);
  else if (type === 0xe0) node?.port.postMessage({ t: 'bend', v: (((d2 << 7) | d1) - 8192) / 8192 * 2 });
  else if (type === 0xb0 && d1 === 1) setCtl('wheel', d2 / 127);
  else if (type === 0xd0) setCtl('press', d1 / 127);
  else if (type === 0xa0) setCtl('press', d2 / 127);
}

// pressure and mod wheel: sliders on the page, or a MIDI keyboard's
function setCtl(which, v) {
  node?.port.postMessage({ t: which, v });
  const el = document.getElementById(which);
  if (el && document.activeElement !== el) el.value = Math.round(v * 127);
}

// ---- audio ------------------------------------------------------------------------------------
let starting = null;
function ensureAudio() {
  if (ctx || starting) return starting;
  starting = (async () => {
    const status = document.getElementById('status');
    try {
      ctx = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' });
      await ctx.audioWorklet.addModule('worklet.js');
      node = new AudioWorkletNode(ctx, 'moono', {
        numberOfInputs: 0, outputChannelCount: [2],
        processorOptions: { bytes: wasmBytes, values: values.map((v, i) => [i, v]) },
      });
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      node.connect(analyser);
      analyser.connect(ctx.destination);
      await ctx.resume();
      for (const [n] of held) node.port.postMessage({ t: 'on', n, v: +document.getElementById('vel').value });
      const btn = document.getElementById('start');
      btn.textContent = '■ Audio on'; btn.disabled = true; btn.style.opacity = .6;
      status.textContent = `Running at ${ctx.sampleRate} Hz, the Move's rate.`;
      drawScope();
    } catch (err) {
      status.textContent = `Audio failed to start: ${err.message}`;
      ctx = null; node = null;
    }
  })();
  return starting;
}

function drawScope() {
  const cv = document.getElementById('scope'), g = cv.getContext('2d');
  const buf = new Float32Array(analyser.fftSize);
  const bar = document.querySelector('#meter div');
  let peakHold = 0;
  const frame = () => {
    analyser.getFloatTimeDomainData(buf);
    let start = 0;
    for (let i = 1; i < buf.length / 2; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { start = i; break; }
    g.fillStyle = '#101115'; g.fillRect(0, 0, cv.width, cv.height);
    g.strokeStyle = '#2e3038'; g.beginPath(); g.moveTo(0, cv.height / 2); g.lineTo(cv.width, cv.height / 2); g.stroke();
    g.strokeStyle = '#f2a33a'; g.lineWidth = 1.5; g.beginPath();
    const span = 900;
    for (let x = 0; x < cv.width; x++) {
      const v = buf[start + Math.floor(x * span / cv.width)] || 0;
      const y = cv.height / 2 - v * cv.height / 2;
      x ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
    let pk = 0;
    for (const v of buf) pk = Math.max(pk, Math.abs(v));
    peakHold = Math.max(pk, peakHold * 0.93);
    const db = 20 * Math.log10(peakHold + 1e-9);
    bar.style.height = `${Math.max(0, Math.min(100, (db + 48) / 48 * 100))}%`;
    requestAnimationFrame(frame);
  };
  frame();
}

// ---- settings text & presets -----------------------------------------------------------------
function settingsText() {
  return P.filter((p) => Math.abs(values[p.id] - p.def) > 1e-4)
    .map((p) => `${p.key}=${p.opts ? p.opts[values[p.id]] : values[p.id].toFixed(3)}`).join(' ') || '(all defaults)';
}
function updateSettings() { const t = document.getElementById('settings'); if (t) t.value = settingsText(); }

function applyPreset(name) {
  for (const p of P) if (!['filter', 'oversample', 'passes'].includes(p.key)) setParam(p.key, p.def);
  for (const [k, v] of Object.entries(PRESETS[name])) setParam(k, v);
}

// ---- link to the Move: Schwung's remote-UI WebSocket (schwung-manager, port 7700) ---------------
// The Move speaks in its panel units: dials 0-10, LFO Fade -5..5, Osc 2 Tune -24..24 semitones,
// switches as an index, and
// Quality 0/1 for 2x/4x. The engine (and this page) work in 0-1.
const MOVE_URL = 'ws://move.local:7700/ws/remote-ui';
const MOVE_ENUM = new Set(['osc1_wave', 'osc2_wave', 'legato', 'env_reset', 'lfo_wave', 'lfo_dest', 'mod_dest', 'mod_src', 'sub_wave', 'lfo_sync', 'lfo_trig']);
const NOT_ON_MOVE = new Set(['filter', 'passes']);
const toMove = (key, v) => {
  if (key === 'oversample') return v >= 1 ? ['quality', String(v >= 2 ? 1 : 0)] : null;   // 1x has no Move setting
  if (NOT_ON_MOVE.has(key)) return null;
  if (MOVE_ENUM.has(key)) return [key, String(v)];
  if (key === 'osc2_tune') return [key, ((v - 0.5) * 48).toFixed(3)];
  if (BIPOLAR.has(key)) return [key, ((v - 0.5) * 10).toFixed(3)];
  return [key, (v * 10).toFixed(3)];
};
const fromMove = (mkey, str) => {
  const f = parseFloat(str);
  if (!isFinite(f)) return null;
  if (mkey === 'quality') return ['oversample', f >= 0.5 ? 2 : 1];
  if (!byKey[mkey] || NOT_ON_MOVE.has(mkey)) return null;
  if (MOVE_ENUM.has(mkey)) return [mkey, Math.round(f)];
  if (mkey === 'osc2_tune') return [mkey, f / 48 + 0.5];
  if (BIPOLAR.has(mkey)) return [mkey, f / 10 + 0.5];
  return [mkey, f / 10];
};

const link = { want: false, ws: null, slot: -1, pending: new Map(), timer: 0, sentAt: new Map(), retry: 0 };
function linkStatus(text, ok = false) {
  const el = document.getElementById('linkstatus');
  el.textContent = text; el.style.color = ok ? 'var(--accent)' : '';
}
function moveSend(key, v) {
  if (!link.ws || link.ws.readyState !== 1 || link.slot < 0) return;
  const m = toMove(key, v);
  if (!m) return;
  link.pending.set(m[0], m[1]);
  if (!link.timer) link.timer = setTimeout(flushMove, 30);   // knob drags: at most ~30 writes a second
}
function flushMove() {
  link.timer = 0;
  if (!link.ws || link.ws.readyState !== 1) return;
  const now = performance.now();
  for (const [k, val] of link.pending) {
    link.ws.send(JSON.stringify({ type: 'set_param', slot: link.slot, key: `synth:${k}`, value: val }));
    link.sentAt.set(k, now);
  }
  link.pending.clear();
}
function pushAllToMove() {
  for (const p of P) moveSend(p.key, values[p.id]);
}
function connectMove() {
  if (!link.want) return;
  linkStatus('Connecting to move.local…');
  const ws = new WebSocket(MOVE_URL);
  link.ws = ws; link.slot = -1;
  const pick = document.getElementById('linkslot').value;
  const slots = pick === 'auto' ? [0, 1, 2, 3] : [+pick];
  ws.onopen = () => { link.retry = 0; for (const s of slots) ws.send(JSON.stringify({ type: 'subscribe', slot: s })); };
  ws.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'slot_info') {
      if (link.slot < 0 && m.synth === 'moono') {
        link.slot = m.slot;
        for (const s of slots) if (s !== m.slot) ws.send(JSON.stringify({ type: 'unsubscribe', slot: s }));
        linkStatus(`Linked to Move slot ${m.slot + 1}`, true);
      } else if (m.slot === link.slot && m.synth !== 'moono') {
        link.slot = -1; linkStatus(`Moono is no longer loaded in that slot`);
      } else if (pick !== 'auto' && m.synth !== 'moono') {
        linkStatus(`Slot ${m.slot + 1} has ${m.synth || 'no synth'}, not Moono`);
      }
    } else if (m.type === 'param_update' && m.slot === link.slot) {
      const now = performance.now();
      for (const [k, str] of Object.entries(m.params || {})) {
        if (!k.startsWith('synth:')) continue;
        const mk = k.slice(6);
        if (now - (link.sentAt.get(mk) || -1e9) < 600) continue;   // our own echo, or stale while we drag
        const r = fromMove(mk, str);
        if (r) setParam(r[0], r[1], false);
      }
    } else if (m.type === 'error' && link.slot < 0) {
      linkStatus(`Move says: ${m.message || m.error || 'error'}`);
    }
  };
  ws.onclose = () => {
    if (link.ws !== ws) return;
    link.ws = null; link.slot = -1;
    if (!link.want) { linkStatus('Not linked'); return; }
    const wait = Math.min(10, 1 + link.retry++ * 2);
    linkStatus(`Can't reach the Move — retrying in ${wait} s`);
    setTimeout(connectMove, wait * 1000);
  };
  setTimeout(() => { if (link.ws === ws && link.slot < 0 && ws.readyState === 1)
    linkStatus('Connected, but no slot has Moono loaded'); }, 4000);
}
function setLinked(on) {
  link.want = on;
  const b = document.getElementById('link');
  b.textContent = on ? 'Unlink' : 'Link to Move';
  b.classList.toggle('on', on);
  document.getElementById('pushall').disabled = !on;
  if (on) connectMove();
  else { const ws = link.ws; link.ws = null; link.slot = -1; ws?.close(); linkStatus('Not linked'); }
}

// ---- boot -------------------------------------------------------------------------------------
(async () => {
  await loadMeta();
  for (const [id, keys] of Object.entries(PAGES)) for (const k of keys) document.getElementById(id).appendChild(makeKnob(k));
  for (const [id, keys] of Object.entries(ENUMS)) for (const k of keys) document.getElementById(id).appendChild(makeEnum(k, id !== 'filter-seg'));
  const pr = document.getElementById('presets');
  for (const name of Object.keys(PRESETS)) {
    const b = document.createElement('button'); b.className = 'plain'; b.textContent = name;
    b.addEventListener('click', () => applyPreset(name));
    pr.appendChild(b); pr.append(' ');
  }
  document.getElementById('start').addEventListener('click', ensureAudio);
  const vel = document.getElementById('vel');
  vel.addEventListener('input', () => { document.getElementById('velv').textContent = vel.value; });
  document.getElementById('copy').addEventListener('click', async () => {
    const text = settingsText();
    try { await navigator.clipboard.writeText(text); } catch { document.getElementById('settings').select(); document.execCommand('copy'); }
    const t = document.getElementById('toast'); t.textContent = 'Copied — paste it into the chat.'; setTimeout(() => (t.textContent = ''), 2500);
  });
  for (const which of ['press', 'wheel']) {
    const el = document.getElementById(which);
    el.addEventListener('input', () => setCtl(which, el.value / 127));
    if (which === 'press') el.addEventListener('pointerup', () => { el.value = 0; setCtl('press', 0); });
  }
  document.getElementById('midi').addEventListener('click', () => setMidiOn(!midiOn));
  setMidiOn(midiOn);
  document.getElementById('link').addEventListener('click', () => setLinked(!link.want));
  document.getElementById('linkslot').addEventListener('change', () => { if (link.want) { setLinked(false); setLinked(true); } });
  document.getElementById('pushall').addEventListener('click', pushAllToMove);
  buildKeyboard();
  updateSettings();
  setupMIDI();
})();
