// All of the game's sound, made here from noise and oscillators.
//
// Each sound is rendered once in an OfflineAudioContext, off the main thread, into a buffer.
// Playing one is then a buffer source through a pooled strip (gain, pan, reverb send), so a big
// fight costs a few object creations a frame, the node count can't climb, and what the test
// measures is exactly what plays. Only rain, wind and a few others run all the time. Music is the
// one thing not made here: real tracks stream from /assets/music, if they are there at all. A few
// short recordings (LAYERS) sit quietly under the code sounds of their moments, never instead of them.
import { CONFIG } from '/shared/config.js';

const RATE = 44100;
const db = (d) => 10 ** (d / 20);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (k) => k * k * (3 - 2 * k);
const AC = () => (typeof window === 'undefined' ? null : window.AudioContext || window.webkitAudioContext || null);
const OC = () => (typeof window === 'undefined' ? null : window.OfflineAudioContext || window.webkitOfflineAudioContext || null);
const STORE = 'revolve-muted';

function seeded(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Each link of the chain rings higher: up a fifth in three steps, G, A, D.
const CHAIN_PITCH = [1, 2 ** (2 / 12), 2 ** (7 / 12)];

// ---- noise, shared by every render ----
let banks = null;
function noiseBanks() {
  if (banks) return banks;
  const rng = seeded('noise');
  const len = RATE * 3;
  const make = () => new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: RATE });
  const white = make();
  const pink = make();
  const brown = make();
  const w = white.getChannelData(0);
  const p = pink.getChannelData(0);
  const b = brown.getChannelData(0);
  let b0 = 0; let b1 = 0; let b2 = 0; let last = 0;
  for (let i = 0; i < len; i++) {
    const n = rng() * 2 - 1;
    w[i] = n;
    b0 = 0.99765 * b0 + n * 0.099046;
    b1 = 0.963 * b1 + n * 0.2965164;
    b2 = 0.57 * b2 + n * 1.0526913;
    p[i] = (b0 + b1 + b2 + n * 0.1848) * 0.2;
    last = (last + 0.02 * n) / 1.02;
    b[i] = last * 3.5;
  }
  banks = { white, pink, brown };
  return banks;
}

const curves = new Map();
function satCurve(amount) {
  if (curves.has(amount)) return curves.get(amount);
  const n = 1024;
  const out = new Float32Array(n);
  const norm = Math.tanh(amount);
  for (let i = 0; i < n; i++) out[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * amount) / norm;
  curves.set(amount, out);
  return out;
}

// ---- the small vocabulary every recipe is written in ----
class Kit {
  constructor(c, rng) {
    this.c = c;
    this.rng = rng;
    this.out = c.destination;
    this.bank = noiseBanks();
  }

  r(a, b) { return a + (b - a) * this.rng(); }

  bus(gain = 1, into = this.out) {
    const g = this.c.createGain();
    g.gain.value = gain;
    g.connect(into);
    return g;
  }

  env(param, at, a, d, peak) {
    param.setValueAtTime(0.0001, at);
    param.linearRampToValueAtTime(peak, at + a);
    param.exponentialRampToValueAtTime(0.0003, at + a + d);
    param.setValueAtTime(0, at + a + d + 0.001);
  }

  // A sine or saw with a pitch glide and a percussive envelope.
  tone({ type = 'sine', f, to, glide, at = 0, a = 0.002, d = 0.1, peak = 1, into = this.out, det = 0 }) {
    const o = this.c.createOscillator();
    const g = this.c.createGain();
    o.type = type;
    o.detune.value = det;
    o.frequency.setValueAtTime(f, at);
    if (to) o.frequency.exponentialRampToValueAtTime(to, at + (glide ?? a + d));
    this.env(g.gain, at, a, d, peak);
    o.connect(g).connect(into);
    o.start(at);
    o.stop(at + a + d + 0.01);
    return o;
  }

  // Filtered noise with a sweep and a percussive envelope.
  noise({ kind = 'white', fil = 'bandpass', f = 1000, to, glide, q = 0.8, at = 0, a = 0.001, d = 0.1, peak = 1, into = this.out }) {
    const s = this.c.createBufferSource();
    const flt = this.c.createBiquadFilter();
    const g = this.c.createGain();
    s.buffer = this.bank[kind];
    s.loop = true;
    flt.type = fil;
    flt.Q.value = q;
    flt.frequency.setValueAtTime(f, at);
    if (to) flt.frequency.exponentialRampToValueAtTime(to, at + (glide ?? a + d));
    this.env(g.gain, at, a, d, peak);
    s.connect(flt).connect(g).connect(into);
    s.start(at, this.r(0, 2.5));
    s.stop(at + a + d + 0.01);
  }

  sat(amount, into = this.out) {
    const w = this.c.createWaveShaper();
    w.curve = satCurve(amount);
    w.connect(into);
    return w;
  }

  lowpass(f, into = this.out, q = 0.7) {
    const flt = this.c.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = f;
    flt.Q.value = q;
    flt.connect(into);
    return flt;
  }

  // Dry little knocks spread over a span: bones, chitin, debris.
  rattle({ n = 6, at = 0, span = 0.3, f = 3200, spread = 0.35, q = 4, d = 0.018, peak = 1, fall = 0.75, into = this.out, bunch = 1 }) {
    let amp = peak;
    for (let i = 0; i < n; i++) {
      const when = at + span * (i / n) ** bunch + this.r(0, (span / n) * 0.5);
      this.noise({ f: f * (1 + this.r(-spread, spread)), q, d: d * this.r(0.7, 1.4), peak: amp * this.r(0.6, 1), at: when, into });
      amp *= fall;
    }
  }

  // Pitched string or struck metal: several decaying partials.
  partials({ f, list, at = 0, a = 0.002, peak = 1, into = this.out }) {
    for (const [ratio, amp, d] of list) this.tone({ f: f * ratio, at, a, d, peak: amp * peak, into });
  }

  // Two independent channels of one noise colour: wide, for rain and wind.
  wide(make) {
    const m = this.c.createChannelMerger(2);
    m.connect(this.out);
    const left = this.c.createGain();
    const right = this.c.createGain();
    left.connect(m, 0, 0);
    right.connect(m, 0, 1);
    make(left, 0);
    make(right, 1);
  }

  // Held noise through a filter, for loops. Runs the whole buffer.
  bed({ kind = 'pink', fil = 'bandpass', f, q = 0.7, peak = 1, into = this.out, dur }) {
    const s = this.c.createBufferSource();
    const flt = this.c.createBiquadFilter();
    const g = this.c.createGain();
    s.buffer = this.bank[kind];
    s.loop = true;
    flt.type = fil;
    flt.frequency.value = f;
    flt.Q.value = q;
    g.gain.value = peak;
    s.connect(flt).connect(g).connect(into);
    s.start(0, this.r(0, 2.5));
    s.stop(dur);
    return { flt, g };
  }

  // A held oscillator, for loops. Frequencies must fit the loop a whole number of times.
  hold({ type = 'sine', f, peak = 1, into = this.out, dur }) {
    const o = this.c.createOscillator();
    const g = this.c.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.value = peak;
    o.connect(g).connect(into);
    o.start(0);
    o.stop(dur);
    return { o, g };
  }

  // A slow wobble on a parameter. For loops use a whole number of cycles.
  lfo(param, f, depth) {
    const o = this.c.createOscillator();
    const g = this.c.createGain();
    o.frequency.value = f;
    g.gain.value = depth;
    o.connect(g).connect(param);
    o.start(0);
  }

  // A swelling, then falling, sustained shape on a parameter.
  shape(param, points) {
    param.setValueAtTime(points[0][1], points[0][0]);
    for (let i = 1; i < points.length; i++) param.linearRampToValueAtTime(points[i][1], points[i][0]);
  }
}

// ---- impacts, shared ----
function strikeHit(k, { sub, subTo, subD, crack, crackD, body, bodyD, bones = 4, sat = 3 }) {
  const out = k.sat(sat);
  k.tone({ f: sub, to: subTo, glide: subD * 0.7, d: subD, peak: 1, into: out });
  k.tone({ f: sub * 2.1, to: subTo * 2, glide: subD * 0.4, d: subD * 0.5, peak: 0.45, into: out });
  k.noise({ f: crack, q: 0.9, d: crackD, peak: 0.85, into: out });
  k.noise({ kind: 'pink', fil: 'lowpass', f: body, to: body * 0.4, d: bodyD, peak: 1, into: out });
  k.tone({ type: 'triangle', f: sub * 1.9, to: subTo * 3, glide: subD * 0.6, d: subD * 0.8, peak: 0.7, into: out });
  k.rattle({ n: bones, span: 0.06, f: 3800, d: 0.012, peak: 0.45, fall: 0.8, into: out });
}

function bellTone(k, f, peak = 1, at = 0) {
  k.partials({ f, at, peak, list: [[0.5, 0.55, 5.5], [1, 1, 4.6], [1.19, 0.5, 3.4], [1.5, 0.28, 2.8], [2, 0.38, 2.4], [2.51, 0.16, 1.6], [3.01, 0.12, 1.1], [4.17, 0.06, 0.7]] });
}

function roar(k, { base = 55, dur = 2.8, up = 1.5, down = 0.6, growl = 30, at = 0, peak = 1, bright = 900 }) {
  const out = k.sat(2.6, k.bus(peak));
  const flt = k.c.createBiquadFilter();
  flt.type = 'bandpass';
  flt.Q.value = 1.1;
  flt.frequency.setValueAtTime(bright * 0.4, at);
  flt.frequency.linearRampToValueAtTime(bright, at + dur * 0.3);
  flt.frequency.linearRampToValueAtTime(bright * 0.3, at + dur);
  const amp = k.c.createGain();
  k.shape(amp.gain, [[at, 0.0001], [at + dur * 0.22, 1], [at + dur * 0.62, 0.8], [at + dur, 0.0001]]);
  const am = k.c.createGain();
  am.gain.value = 0.7;
  k.lfo(am.gain, growl, 0.3);
  flt.connect(amp).connect(am).connect(out);
  for (const [ratio, level] of [[1, 1], [1.5, 0.7], [2, 0.6], [3.02, 0.35], [4.01, 0.25]]) {
    const o = k.c.createOscillator();
    const g = k.c.createGain();
    o.type = 'sawtooth';
    const f = base * ratio;
    o.frequency.setValueAtTime(f * 0.8, at);
    o.frequency.linearRampToValueAtTime(f * up, at + dur * 0.28);
    o.frequency.exponentialRampToValueAtTime(f * down, at + dur);
    g.gain.value = level;
    o.connect(g).connect(flt);
    o.start(at);
    o.stop(at + dur + 0.02);
  }
  k.noise({ kind: 'pink', f: bright * 1.4, q: 0.6, at, a: dur * 0.2, d: dur * 0.8, peak: 0.9, into: amp });
  // What a laptop speaker can actually play of it.
  k.tone({ type: 'triangle', f: base, to: base * down, a: dur * 0.2, d: dur * 0.8, peak: 0.8, at, into: out });
}

// One entry per sound.
//   dur seconds. v loudness in dB after every render is normalized to the same peak, so this
//   table is the mix. pri who survives when voices run out. wet reverb send. gap shortest time
//   between two of it. max how many at once. ref distance at which it is half as loud. n variants.
export const SOUNDS = {
  // ---------- melee: the whoosh on the click, the crack on contact ----------
  whoosh_slash: { dur: 0.24, v: -15, pri: 5, wet: 0.04, gap: 0.05, n: 2, make(k) {
    k.noise({ f: 800, to: 3400, glide: 0.08, q: 1.1, a: 0.03, d: 0.17 });
    k.noise({ kind: 'pink', f: 420, to: 900, q: 0.8, a: 0.02, d: 0.14, peak: 0.6 });
  } },
  whoosh_cross: { dur: 0.28, v: -14, pri: 5, wet: 0.04, gap: 0.05, n: 2, make(k) {
    k.noise({ f: 3600, to: 900, glide: 0.11, q: 1.1, a: 0.03, d: 0.2 });
    k.noise({ kind: 'pink', f: 700, to: 500, q: 0.8, a: 0.02, d: 0.17, peak: 0.6 });
  } },
  whoosh_launcher: { dur: 0.4, v: -12, pri: 6, wet: 0.08, gap: 0.05, make(k) {
    k.noise({ f: 280, to: 4200, glide: 0.2, q: 1.3, a: 0.09, d: 0.26 });
    k.tone({ type: 'triangle', f: 140, to: 520, glide: 0.22, a: 0.07, d: 0.2, peak: 0.5 });
  } },
  whoosh_air: { dur: 0.4, v: -12, pri: 6, wet: 0.06, gap: 0.05, make(k) {
    k.noise({ f: 4000, to: 320, glide: 0.24, q: 1.2, a: 0.05, d: 0.3 });
    k.tone({ type: 'triangle', f: 480, to: 90, glide: 0.24, a: 0.04, d: 0.24, peak: 0.5 });
  } },
  whoosh_reel: { dur: 0.42, v: -9, pri: 7, wet: 0.08, gap: 0.05, make(k) {
    k.noise({ f: 500, to: 6000, glide: 0.1, q: 1, a: 0.04, d: 0.3 });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 900, a: 0.03, d: 0.3, peak: 0.8 });
  } },
  hit_slash: { dur: 0.32, v: -2.5, pri: 8, wet: 0.08, gap: 0.03, max: 3, n: 3, make(k) {
    strikeHit(k, { sub: 170, subTo: 62, subD: 0.13, crack: 2600, crackD: 0.05, body: 1100, bodyD: 0.11, bones: 4 });
  } },
  hit_cross: { dur: 0.34, v: -2.5, pri: 8, wet: 0.08, gap: 0.03, max: 3, n: 3, make(k) {
    strikeHit(k, { sub: 190, subTo: 66, subD: 0.14, crack: 3100, crackD: 0.05, body: 1300, bodyD: 0.12, bones: 5 });
  } },
  hit_launcher: { dur: 0.48, v: -1, pri: 9, wet: 0.14, gap: 0.03, max: 2, make(k) {
    strikeHit(k, { sub: 150, subTo: 52, subD: 0.2, crack: 2200, crackD: 0.07, body: 1000, bodyD: 0.2, bones: 7 });
    k.tone({ type: 'triangle', f: 130, to: 640, glide: 0.16, a: 0.012, d: 0.2, peak: 0.55 });
  } },
  hit_air: { dur: 0.5, v: -1, pri: 9, wet: 0.14, gap: 0.03, max: 2, make(k) {
    strikeHit(k, { sub: 210, subTo: 44, subD: 0.22, crack: 1900, crackD: 0.07, body: 900, bodyD: 0.2, bones: 6 });
    k.tone({ type: 'triangle', f: 620, to: 90, glide: 0.1, d: 0.14, peak: 0.45 });
  } },
  // Nothing else in the game is allowed to be this big.
  slam: { dur: 1.7, v: 0, pri: 10, wet: 0.3, gap: 0.08, max: 1, make(k) {
    const out = k.sat(3);
    k.tone({ f: 130, to: 30, glide: 0.34, d: 0.75, peak: 1, into: out });
    k.tone({ type: 'triangle', f: 340, to: 120, glide: 0.2, d: 0.42, peak: 1, into: out });
    k.noise({ f: 1700, to: 500, q: 0.7, d: 0.18, peak: 1, into: out });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 2800, to: 320, d: 0.55, peak: 1, into: out });
    k.rattle({ n: 14, span: 0.5, f: 2800, spread: 0.5, d: 0.022, peak: 0.42, fall: 0.86, into: out, bunch: 1.4 });
    k.partials({ f: 196, peak: 0.28, list: [[1, 1, 1.3], [2.76, 0.6, 0.9], [5.4, 0.4, 0.5], [8.9, 0.22, 0.25]] }); // an iron bell, struck once
  } },
  ping: { dur: 0.7, v: -15, pri: 7, wet: 0.2, gap: 0.03, max: 2, make(k) {
    k.partials({ f: 784, list: [[1, 1, 0.5], [2.01, 0.42, 0.3], [3.02, 0.2, 0.18], [4.2, 0.1, 0.1]] });
  } },

  // ---------- the slingshot, the dash ----------
  // The band let go: a crack, the pouch slapping the fork, the bone away. Played lower and louder
  // the further it was drawn.
  sling_snap: { dur: 0.32, v: -7, pri: 7, wet: 0.08, gap: 0.05, n: 2, make(k) {
    const out = k.sat(2.5);
    k.noise({ f: 3800, q: 1.4, d: 0.018, peak: 1, into: out });
    k.tone({ type: 'triangle', f: 260, to: 95, glide: 0.04, d: 0.07, peak: 0.9, into: out });
    k.noise({ kind: 'pink', f: 900, q: 1.2, at: 0.006, d: 0.05, peak: 0.6, into: out });
    k.noise({ f: 1800, to: 6200, glide: 0.12, q: 2.2, a: 0.012, d: 0.16, peak: 0.4 });
    k.tone({ f: 170, to: 70, d: 0.05, peak: 0.6 });
  } },
  // A bone landing: the crack, the thump of it going in, a hollow knock, splinters.
  sling_hit: { dur: 0.34, v: -6.5, pri: 7, wet: 0.1, gap: 0.03, max: 3, n: 2, make(k) {
    const out = k.sat(3);
    k.noise({ f: 2900, q: 1.6, d: 0.025, peak: 1, into: out });
    k.tone({ f: 230, to: 80, d: 0.11, peak: 0.9, into: out });
    k.tone({ type: 'triangle', f: 1240, to: 980, d: 0.05, peak: 0.25 });
    k.rattle({ n: 5, span: 0.12, f: 3900, d: 0.012, peak: 0.55 });
  } },
  // The band stretching: stick and slip, a run of dry clicks through a hollow, a thin squeak under
  // them. One every few steps of the draw, each a little higher (see fought).
  sling_creak: { dur: 0.2, v: -16, pri: 4, wet: 0.04, gap: 0.06, n: 3, make(k) {
    k.rattle({ n: 9, span: 0.15, f: 1100, spread: 0.45, q: 9, d: 0.014, peak: 0.9, fall: 0.9, bunch: 1.3 });
    k.noise({ f: 650, to: 900, glide: 0.15, q: 7, a: 0.02, d: 0.14, peak: 0.45 });
    k.tone({ type: 'triangle', f: 520, to: 610, glide: 0.15, a: 0.03, d: 0.12, peak: 0.12 });
  } },
  // Drawn as far as it goes: the band tight as a string.
  sling_full: { dur: 0.25, v: -15, pri: 5, wet: 0.08, gap: 0.1, make(k) {
    k.tone({ type: 'triangle', f: 880, to: 940, glide: 0.08, a: 0.004, d: 0.16, peak: 0.6 });
    k.noise({ f: 2600, q: 6, d: 0.02, peak: 0.6 });
    k.rattle({ n: 3, span: 0.05, f: 1400, q: 8, d: 0.01, peak: 0.5 });
  } },
  // Out of the cloak: the cloth thrown back, then wood in the palm as it comes out.
  sling_out: { dur: 0.3, v: -18, pri: 4, wet: 0.05, gap: 0.12, make(k) {
    k.noise({ kind: 'pink', f: 700, to: 1800, glide: 0.12, q: 0.8, a: 0.04, d: 0.16, peak: 0.8 });
    k.noise({ f: 1500, q: 5, at: 0.2, d: 0.015, peak: 0.6 });
    k.tone({ type: 'triangle', f: 380, to: 300, at: 0.2, d: 0.04, peak: 0.4 });
  } },
  // And back in: a soft tuck of cloth.
  sling_stow: { dur: 0.22, v: -21, pri: 3, wet: 0.04, gap: 0.2, make(k) {
    k.noise({ kind: 'pink', f: 1400, to: 600, glide: 0.1, q: 0.9, a: 0.02, d: 0.14, peak: 0.8 });
  } },
  shot_stick: { dur: 0.16, v: -17, pri: 3, wet: 0.08, gap: 0.05, make(k) {
    k.noise({ f: 1500, q: 2.4, d: 0.03 });
    k.tone({ f: 340, to: 210, d: 0.05, peak: 0.6 });
  } },
  dry: { dur: 0.09, v: -17, pri: 5, gap: 0.08, make(k) {
    k.noise({ f: 2800, q: 5, d: 0.012 });
    k.noise({ f: 1400, q: 5, at: 0.028, d: 0.016, peak: 0.7 });
  } },
  dash: { dur: 0.38, v: -11, pri: 6, wet: 0.06, gap: 0.1, make(k) {
    k.noise({ f: 300, to: 3800, glide: 0.1, q: 1.0, a: 0.025, d: 0.3 });
    k.noise({ kind: 'pink', f: 1100, to: 420, q: 0.8, a: 0.03, d: 0.26, peak: 0.7 });
  } },
  dodged: { dur: 1.1, v: -9, pri: 8, wet: 0.45, gap: 0.2, make(k) {
    k.noise({ f: 5200, to: 900, q: 2, a: 0.004, d: 0.24, peak: 0.5 });
    for (const [i, f] of [[0, 1174.66], [1, 1567.98], [2, 1760]]) k.tone({ f, at: i * 0.05, d: 0.75, peak: 0.45 });
  } },

  // ---------- the cloak ----------
  // Cloth snapped out: a flap and a soft thump of air.
  cloak_flick: { dur: 0.3, v: -13, pri: 6, wet: 0.05, gap: 0.08, n: 2, make(k) {
    k.noise({ kind: 'pink', f: 500, to: 2600, glide: 0.06, q: 1.4, a: 0.006, d: 0.12 });
    k.noise({ f: 1800, to: 700, q: 2.2, at: 0.05, a: 0.004, d: 0.08, peak: 0.6 });
    k.tone({ type: 'triangle', f: 150, to: 80, a: 0.004, d: 0.1, peak: 0.5 });
  } },
  // Turned away: a bright clang that rings on, like a struck bowl.
  deflect: { dur: 1.2, v: -4, pri: 9, wet: 0.3, gap: 0.06, max: 2, make(k) {
    const out = k.sat(1.4);
    k.noise({ f: 6000, q: 1.2, a: 0.001, d: 0.03, peak: 1, into: out });
    k.partials({ f: 740, peak: 0.8, list: [[1, 1, 0.9], [2.32, 0.6, 0.6], [3.87, 0.38, 0.4], [5.12, 0.22, 0.25], [6.8, 0.12, 0.16]] });
    k.tone({ type: 'triangle', f: 196, to: 120, a: 0.002, d: 0.14, peak: 0.6, into: out });
  } },
  // A little late: the same clang, dull, and it doesn't ring.
  deflect_late: { dur: 0.6, v: -6, pri: 8, wet: 0.15, gap: 0.06, max: 2, make(k) {
    k.noise({ f: 3000, q: 1.6, a: 0.001, d: 0.04, peak: 0.8 });
    k.partials({ f: 620, peak: 0.6, list: [[1, 1, 0.35], [2.32, 0.5, 0.25], [3.87, 0.3, 0.16]] });
    k.tone({ type: 'triangle', f: 160, to: 90, a: 0.002, d: 0.12, peak: 0.7 });
  } },
  // A blow on the stiff cloak: canvas, struck.
  guard_hit: { dur: 0.4, v: -7, pri: 8, wet: 0.08, gap: 0.05, make(k) {
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1400, to: 300, a: 0.002, d: 0.16, peak: 1 });
    k.tone({ f: 110, to: 70, a: 0.002, d: 0.16, peak: 0.8 });
    k.noise({ f: 2400, q: 3, at: 0.01, a: 0.002, d: 0.03, peak: 0.4 });
  } },
  // Torn through: the cloth gives.
  guard_break: { dur: 0.55, v: -6, pri: 9, wet: 0.12, gap: 0.2, make(k) {
    k.rattle({ n: 9, span: 0.22, f: 2600, spread: 0.5, q: 2.5, d: 0.02, peak: 0.8 });
    k.noise({ kind: 'pink', f: 900, to: 300, q: 0.9, a: 0.004, d: 0.3, peak: 0.7 });
    k.tone({ type: 'triangle', f: 220, to: 90, a: 0.004, d: 0.3, peak: 0.4 });
  } },
  // The white-gold glint: a small high ting. The cloak can catch this one.
  glint: { dur: 0.7, v: -14, pri: 7, wet: 0.3, gap: 0.12, make(k) {
    k.tone({ f: 2637, a: 0.001, d: 0.35, peak: 0.6 });
    k.tone({ f: 3951, a: 0.001, d: 0.2, peak: 0.3 });
    k.noise({ f: 7000, q: 3, a: 0.001, d: 0.02, peak: 0.3 });
  } },
  // Red ink: a low swell, nothing bright about it. Dash this one.
  red_ink: { dur: 0.8, v: -10, pri: 7, wet: 0.2, gap: 0.2, make(k) {
    const out = k.sat(2);
    k.tone({ type: 'sawtooth', f: 62, to: 48, a: 0.12, d: 0.5, peak: 0.6, into: k.lowpass(400, out) });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 500, to: 200, a: 0.1, d: 0.5, peak: 0.6, into: out });
  } },
  // A perfect dash: the one that missed sinks into slow time.
  slow: { dur: 1.3, v: -9, pri: 8, wet: 0.5, gap: 0.3, make(k) {
    k.tone({ type: 'triangle', f: 660, to: 150, glide: 0.5, a: 0.01, d: 0.8, peak: 0.6 });
    k.noise({ f: 2400, to: 400, glide: 0.5, q: 1.5, a: 0.02, d: 0.6, peak: 0.5 });
  } },
  // A mask breaking, and the finisher on it.
  mask_break: { dur: 1.4, v: -3, pri: 10, wet: 0.35, gap: 0.2, max: 1, make(k) {
    const out = k.sat(2.2);
    k.rattle({ n: 12, span: 0.18, f: 4200, spread: 0.6, q: 3, d: 0.015, peak: 1, into: out });
    k.tone({ f: 110, to: 40, glide: 0.3, d: 0.5, peak: 1, into: out });
    k.partials({ f: 523.25, peak: 0.5, list: [[1, 1, 1.1], [1.5, 0.6, 0.9], [2, 0.45, 0.7], [3, 0.2, 0.4]] });
  } },
  // The lantern-spirit flicked home: a small rising chime.
  spirit_flick: { dur: 1.4, v: -8, pri: 9, wet: 0.5, gap: 0.3, make(k) {
    [587.33, 880, 1174.66, 1760].forEach((f, i) => k.tone({ f, at: i * 0.06, a: 0.002, d: 0.9, peak: 0.5 }));
    k.noise({ f: 4000, to: 8000, q: 2, a: 0.01, d: 0.3, peak: 0.25 });
  } },

  // ---------- the harpoon ----------
  hook_fire: { dur: 0.36, v: -6, pri: 8, wet: 0.08, gap: 0.05, make(k) {
    const out = k.sat(1.6);
    k.tone({ f: 460, to: 110, glide: 0.06, d: 0.09, peak: 1, into: out });
    k.noise({ f: 1500, q: 0.9, d: 0.05, peak: 0.9, into: out });
    k.noise({ f: 6500, to: 2200, glide: 0.2, q: 3, a: 0.01, d: 0.26, peak: 0.42 }); // the line running out
  } },
  hook_thunk: { dur: 0.3, v: -5, pri: 8, wet: 0.16, gap: 0.05, make(k) {
    const out = k.sat(1.8);
    k.tone({ f: 210, to: 78, glide: 0.05, d: 0.09, peak: 1, into: out });
    k.noise({ f: 2500, q: 1.1, d: 0.016, peak: 1, into: out });
    k.partials({ f: 1180, peak: 0.26, list: [[1, 1, 0.16], [1.63, 0.7, 0.1], [2.41, 0.4, 0.06]] });
  } },
  release: { dur: 0.22, v: -14, pri: 6, wet: 0.08, gap: 0.05, make(k) {
    k.tone({ f: 720, to: 180, glide: 0.08, d: 0.1, peak: 0.7 });
    k.noise({ f: 3300, to: 1200, q: 1.8, d: 0.11, peak: 0.8 });
  } },
  reel_loop: { dur: 1, loop: true, v: -13, make(k, dur) {
    const band = k.c.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1300;
    band.Q.value = 2.2;
    band.connect(k.out);
    k.hold({ type: 'sawtooth', f: 330, peak: 0.45, into: band, dur });
    k.hold({ type: 'sawtooth', f: 497, peak: 0.28, into: band, dur });
    k.hold({ type: 'square', f: 661, peak: 0.1, into: band, dur });
    const tick = k.bus(0.45);
    k.lfo(tick.gain, 36, 0.45); // the pawl on the ratchet, felt as a buzz
    k.bed({ kind: 'white', f: 3200, q: 1.5, peak: 0.6, into: tick, dur });
  } },
  rush_loop: { dur: 3, loop: true, ch: 2, v: -13, make(k, dur) {
    k.wide((into) => {
      k.bed({ f: 700, q: 0.5, peak: 1, into, dur });
      k.bed({ kind: 'white', f: 2600, q: 0.6, peak: 0.16, into, dur });
    });
  } },

  // ---------- feet ----------
  step_wet: { dur: 0.22, v: -21, pri: 2, gap: 0.09, n: 4, make(k) {
    k.tone({ f: 120, to: 70, d: 0.05, peak: 0.7 });
    k.noise({ f: 2100, to: 800, q: 0.7, a: 0.003, d: 0.12, peak: 0.85 });
    for (let i = 0; i < 3; i++) k.tone({ f: k.r(1400, 3400), to: k.r(2600, 4400), at: k.r(0.015, 0.09), d: 0.018, peak: 0.18 });
  } },
  step_wood: { dur: 0.16, v: -20, pri: 2, gap: 0.09, n: 4, make(k) {
    k.tone({ f: 190, to: 115, d: 0.05, peak: 1 });
    k.noise({ f: k.r(520, 780), q: 3, d: 0.045, peak: 0.9 });
    k.noise({ f: 2400, q: 1, d: 0.008, peak: 0.25 });
  } },
  jump: { dur: 0.22, v: -17, pri: 4, gap: 0.08, make(k) {
    k.tone({ f: 130, to: 80, d: 0.05, peak: 0.6 });
    k.noise({ f: 750, to: 2100, glide: 0.08, q: 1, a: 0.015, d: 0.14, peak: 0.9 });
  } },
  land_light: { dur: 0.3, v: -15, pri: 5, wet: 0.05, gap: 0.08, n: 2, make(k) {
    k.tone({ f: 150, to: 62, d: 0.1, peak: 1 });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 900, d: 0.08, peak: 0.8 });
    k.noise({ f: 2000, q: 1, d: 0.012, peak: 0.25 });
  } },
  land_heavy: { dur: 0.8, v: -9, pri: 8, wet: 0.14, gap: 0.08, make(k) {
    const out = k.sat(2.2);
    k.tone({ f: 125, to: 36, glide: 0.18, d: 0.36, peak: 1, into: out });
    k.tone({ type: 'triangle', f: 300, to: 110, d: 0.2, peak: 0.9, into: out });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1800, to: 300, d: 0.28, peak: 1, into: out });
    k.rattle({ n: 8, span: 0.36, f: 2400, spread: 0.5, d: 0.016, peak: 0.28, into: out, bunch: 1.3 });
  } },
  splash: { dur: 0.5, v: -16, pri: 4, wet: 0.08, gap: 0.08, make(k) {
    k.noise({ f: 1700, to: 600, q: 0.6, a: 0.005, d: 0.3 });
    for (let i = 0; i < 10; i++) k.tone({ f: k.r(1200, 3800), to: k.r(2400, 5200), at: k.r(0.03, 0.3), d: 0.02, peak: 0.1 });
  } },
  grab: { dur: 0.24, v: -13, pri: 6, wet: 0.05, gap: 0.08, make(k) {
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1500, d: 0.05, peak: 1 });
    k.tone({ f: 170, to: 95, d: 0.06, peak: 0.8 });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1200, at: 0.055, d: 0.04, peak: 0.7 });
    k.noise({ f: 1800, to: 900, q: 1.2, at: 0.07, a: 0.01, d: 0.1, peak: 0.28 });
  } },
  vault: { dur: 0.5, v: -15, pri: 5, wet: 0.04, gap: 0.08, make(k) {
    k.noise({ f: 420, to: 1500, glide: 0.2, q: 1, a: 0.05, d: 0.22, peak: 0.7 });
    k.tone({ f: 165, to: 90, at: 0.26, d: 0.07, peak: 0.9 });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1000, at: 0.26, d: 0.06, peak: 0.6 });
  } },

  // ---------- bones ----------
  pickup: { dur: 0.3, v: -14, pri: 6, wet: 0.12, gap: 0.04, max: 3, make(k) {
    k.noise({ f: 3000, q: 3.5, d: 0.012, peak: 0.8 });
    k.partials({ f: 1174.66, peak: 0.7, list: [[1, 1, 0.2], [2.01, 0.34, 0.1], [3.03, 0.14, 0.05]] });
  } },
  reload_rattle: { dur: 0.52, v: -11, pri: 7, wet: 0.05, gap: 0.3, make(k) {
    k.rattle({ n: 9, span: 0.42, f: 2800, spread: 0.4, q: 3, d: 0.022, peak: 1, fall: 0.95, bunch: 0.8 });
    k.tone({ f: 260, to: 210, at: 0.02, d: 0.04, peak: 0.25 });
  } },
  reload_latch: { dur: 0.22, v: -9.5, pri: 7, wet: 0.08, gap: 0.2, make(k) {
    k.noise({ f: 2600, q: 2.2, d: 0.012, peak: 1 });
    k.tone({ f: 200, to: 120, d: 0.05, peak: 0.8, at: 0.004 });
    k.noise({ f: 1500, q: 3, at: 0.055, d: 0.016, peak: 0.85 });
    k.tone({ f: 150, to: 90, at: 0.056, d: 0.07, peak: 0.9 });
  } },

  // ---------- what happens to you ----------
  hurt: { dur: 0.5, v: -5.5, pri: 9, wet: 0.08, gap: 0.12, n: 2, make(k) {
    const out = k.sat(2.2, k.lowpass(1800));
    k.tone({ f: 105, to: 44, d: 0.26, peak: 0.8, into: out });
    k.tone({ type: 'triangle', f: 300, to: 130, glide: 0.1, d: 0.2, peak: 0.9, into: out });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1500, to: 400, d: 0.2, peak: 1, into: out });
    k.noise({ f: 1100, to: 500, q: 1.4, at: 0.06, a: 0.03, d: 0.26, peak: 0.28, into: out }); // the air going out
  } },
  downed: { dur: 2.2, v: -8, pri: 10, wet: 0.35, gap: 0.4, make(k) {
    const out = k.sat(1.8);
    k.tone({ f: 90, to: 32, glide: 0.5, d: 0.75, peak: 1, into: out });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 700, to: 150, d: 0.5, peak: 0.7, into: out });
    k.tone({ f: 293.66, to: 146.83, a: 0.05, glide: 1.6, d: 1.85, peak: 0.36 });
    k.tone({ f: 440, to: 220, a: 0.05, glide: 1.6, d: 1.4, peak: 0.15 });
  } },
  revived: { dur: 2, v: -9, pri: 9, wet: 0.45, gap: 0.5, make(k) {
    [293.66, 392, 440, 587.33].forEach((f, i) => {
      k.tone({ f, at: i * 0.09, a: 0.002, d: 1.3, peak: 0.6 });
      k.tone({ f: f * 2.004, at: i * 0.09, a: 0.001, d: 0.6, peak: 0.18 });
    });
  } },
  caught: { dur: 0.6, v: -8, pri: 8, wet: 0.25, gap: 0.3, make(k) {
    k.noise({ f: 3800, to: 900, q: 2.5, d: 0.2, peak: 0.6 }); // the line snapping taut
    k.tone({ f: 130, to: 75, d: 0.12, peak: 1 });
    k.tone({ f: 587.33, at: 0.05, d: 0.4, peak: 0.34 });
    k.tone({ f: 880, at: 0.1, d: 0.34, peak: 0.26 });
  } },
  fell: { dur: 1.2, v: -13, pri: 7, wet: 0.5, gap: 0.5, make(k) {
    k.noise({ kind: 'pink', f: 900, to: 180, q: 0.8, a: 0.3, d: 0.8, peak: 0.9 });
    k.tone({ f: 146.83, to: 110, a: 0.15, d: 0.9, peak: 0.4 });
  } },
  lantern: { dur: 3.6, v: -6, pri: 9, wet: 0.5, gap: 1, make(k) {
    k.noise({ kind: 'pink', fil: 'lowpass', f: 260, to: 1700, glide: 0.34, a: 0.26, d: 0.5, peak: 0.45 }); // the flame catching
    bellTone(k, 293.66, 0.75, 0.16);
  } },
  cleared: { dur: 3, v: -11, pri: 7, wet: 0.5, gap: 1, make(k) {
    bellTone(k, 146.83, 0.5);
    [440, 587.33].forEach((f, i) => k.tone({ f, at: 0.18 + i * 0.22, d: 1.6, peak: 0.34 }));
  } },

  // ---------- crawlers and centipedes ----------
  skitter: { dur: 0.22, v: -18, pri: 2, wet: 0.04, gap: 0.03, max: 4, ref: 11, n: 4, make(k) {
    k.rattle({ n: Math.floor(k.r(4, 7)), span: 0.15, f: 4300, spread: 0.3, q: 5, d: 0.009, peak: 1, fall: 0.86 });
    k.tone({ f: 330, to: 240, d: 0.018, peak: 0.25 });
  } },
  chitter: { dur: 0.48, v: -11.5, pri: 6, wet: 0.08, gap: 0.2, max: 2, ref: 15, make(k) {
    for (let i = 0; i < 14; i++) {
      const at = i * 0.027;
      const u = i / 14;
      k.noise({ f: 2200 + 3400 * u, q: 7, at, d: 0.013, peak: 0.45 + u * 0.55 });
    }
  } },
  leap: { dur: 0.2, v: -16, pri: 3, gap: 0.06, max: 2, ref: 12, make(k) {
    k.noise({ f: 900, to: 3000, glide: 0.1, q: 1.2, a: 0.015, d: 0.15, peak: 0.85 });
    k.noise({ f: 3800, q: 5, d: 0.012, peak: 0.5 });
  } },
  centi: { dur: 0.42, v: -16, pri: 3, wet: 0.06, gap: 0.05, max: 3, ref: 15, n: 3, make(k) {
    for (let i = 0; i < 8; i++) {
      const at = i * 0.044 + k.r(0, 0.01);
      const u = 1 - i / 11;
      k.noise({ f: 1500 * k.r(0.85, 1.2), q: 3.2, at, d: 0.018, peak: u });
      k.tone({ f: k.r(220, 300), to: 150, at, d: 0.024, peak: u * 0.45 });
    }
  } },
  centi_rear: { dur: 0.8, v: -10.5, pri: 6, wet: 0.1, gap: 0.3, max: 2, ref: 18, make(k) {
    for (let i = 0; i < 18; i++) {
      const u = i / 18;
      k.noise({ f: 1200 + 1800 * u, q: 4, at: u * 0.68, d: 0.018, peak: 0.45 + 0.55 * u });
    }
    k.tone({ type: 'sawtooth', f: 90, to: 190, a: 0.4, d: 0.34, peak: 0.1 });
  } },
  segment_snap: { dur: 0.4, v: -7.5, pri: 7, wet: 0.14, gap: 0.08, max: 2, ref: 18, make(k) {
    k.noise({ f: 2600, q: 1.4, d: 0.024, peak: 1 });
    k.tone({ f: 240, to: 90, d: 0.09, peak: 0.8 });
    k.rattle({ n: 7, span: 0.26, f: 2000, spread: 0.45, q: 3, d: 0.016, peak: 0.55, fall: 0.82 });
  } },

  // ---------- flyers ----------
  wing_loop: { dur: 1, loop: true, v: -15, make(k, dur) {
    const flap = k.bus(0.55);
    k.lfo(flap.gain, 37, 0.45);
    k.bed({ f: 950, q: 1, peak: 1, into: flap, dur });
    k.hold({ type: 'triangle', f: 111, peak: 0.25, into: flap, dur });
    k.hold({ type: 'sawtooth', f: 222, peak: 0.1, into: k.lowpass(900), dur });
  } },
  flyer_aim: { dur: 0.8, v: -13, pri: 6, wet: 0.1, gap: 0.25, max: 2, ref: 20, make(k) {
    k.tone({ type: 'sawtooth', f: 280, to: 1250, glide: 0.72, a: 0.5, d: 0.26, peak: 0.42, into: k.lowpass(2600) });
    k.tone({ f: 560, to: 2500, glide: 0.72, a: 0.5, d: 0.26, peak: 0.36 });
  } },
  flyer_dive: { dur: 0.7, v: -11, pri: 6, wet: 0.08, gap: 0.3, max: 2, ref: 20, make(k) {
    k.noise({ f: 2200, to: 500, q: 1, a: 0.2, d: 0.45 });
    k.tone({ type: 'triangle', f: 720, to: 170, a: 0.15, glide: 0.6, d: 0.45, peak: 0.4 });
  } },
  armor_crack: { dur: 0.55, v: -5, pri: 9, wet: 0.2, gap: 0.08, max: 2, ref: 22, make(k) {
    const out = k.sat(2.2);
    k.noise({ f: 3400, q: 0.9, d: 0.035, peak: 1, into: out });
    k.tone({ f: 340, to: 110, d: 0.09, peak: 0.8, into: out });
    k.partials({ f: 1560, peak: 0.32, list: [[1, 1, 0.3], [1.41, 0.8, 0.22], [2.23, 0.6, 0.15], [3.17, 0.4, 0.09]] });
    k.rattle({ n: 9, span: 0.34, f: 5000, spread: 0.3, q: 6, d: 0.012, peak: 0.5, fall: 0.86 });
  } },
  bolt: { dur: 0.32, v: -13, pri: 5, wet: 0.1, gap: 0.03, max: 4, ref: 22, make(k) {
    k.tone({ f: 980, to: 210, glide: 0.14, d: 0.2, peak: 0.8 });
    k.noise({ f: 2600, to: 900, q: 2, d: 0.16, peak: 0.5 });
  } },
  bolt_hit: { dur: 0.36, v: -12.5, pri: 5, wet: 0.14, gap: 0.03, max: 4, ref: 18, make(k) {
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1500, to: 300, d: 0.16 });
    k.tone({ f: 160, to: 60, d: 0.14, peak: 0.8 });
    k.noise({ f: 3400, q: 1.5, d: 0.022, peak: 0.45 });
  } },

  // ---------- kills ----------
  kill: { dur: 0.75, v: -3.5, pri: 9, wet: 0.2, gap: 0.04, max: 3, n: 3, ref: 24, make(k) {
    const out = k.sat(2.4);
    k.tone({ f: 150, to: 42, glide: 0.14, d: 0.24, peak: 0.85, into: out });
    k.tone({ type: 'triangle', f: 320, to: 120, glide: 0.1, d: 0.16, peak: 0.8, into: out });
    k.noise({ f: 2300, q: 0.8, d: 0.05, peak: 1, into: out });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1600, to: 300, d: 0.16, peak: 0.8, into: out });
    k.rattle({ n: 13, span: 0.54, f: 3000, spread: 0.5, q: 3.5, d: 0.016, peak: 0.55, fall: 0.86, into: out, bunch: 1.45 }); // bones coming down
  } },
  kill_big: { dur: 1.1, v: -4, pri: 9, wet: 0.26, gap: 0.05, max: 2, ref: 28, make(k) {
    const out = k.sat(2.6);
    k.tone({ f: 130, to: 34, glide: 0.2, d: 0.42, peak: 0.85, into: out });
    k.tone({ type: 'triangle', f: 300, to: 100, glide: 0.14, d: 0.24, peak: 0.8, into: out });
    k.noise({ f: 1900, q: 0.7, d: 0.09, peak: 1, into: out });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1700, to: 240, d: 0.3, peak: 0.9, into: out });
    k.rattle({ n: 20, span: 0.84, f: 2600, spread: 0.55, q: 3, d: 0.02, peak: 0.55, fall: 0.9, into: out, bunch: 1.5 });
  } },
  clank: { dur: 0.4, v: -13, pri: 5, wet: 0.2, gap: 0.08, max: 2, make(k) {
    k.noise({ f: 900, q: 1.5, d: 0.022, peak: 1 });
    k.tone({ f: 170, to: 120, d: 0.05, peak: 0.7 });
    k.partials({ f: 420, peak: 0.24, list: [[1, 1, 0.24], [1.34, 0.7, 0.14], [2.71, 0.3, 0.07]] });
  } },

  // ---------- the Coil ----------
  coil_loop: { dur: 10, loop: true, ch: 2, v: -15, make(k, dur) {
    k.wide((into, side) => {
      const amp = k.bus(0.7, into);
      k.lfo(amp.gain, side ? 0.3 : 0.2, 0.3);
      const flt = k.c.createBiquadFilter();
      flt.type = 'bandpass';
      flt.Q.value = 1.6;
      flt.frequency.value = 240;
      k.lfo(flt.frequency, side ? 0.1 : 0.2, 110);
      flt.connect(amp);
      k.hold({ type: 'sawtooth', f: side ? 41.1 : 41, peak: 0.9, into: flt, dur });
      k.hold({ type: 'sawtooth', f: side ? 61.6 : 61.5, peak: 0.6, into: flt, dur });
      k.hold({ type: 'triangle', f: 82, peak: 0.5, into: amp, dur });
      k.bed({ kind: 'brown', fil: 'lowpass', f: 300, peak: 0.6, into: amp, dur });
    });
  } },
  coil_creak: { dur: 1.2, v: -11, pri: 5, wet: 0.35, gap: 0.8, max: 2, ref: 60, n: 3, make(k) {
    const f0 = k.r(280, 520);
    const n = Math.floor(k.r(12, 22));
    for (let i = 0; i < n; i++) {
      const u = i / n;
      k.noise({ f: f0 * (1 + 0.8 * Math.sin(u * 3)), q: 8, at: u * 0.94 + k.r(0, 0.012), d: 0.016, peak: 0.45 + 0.55 * Math.sin(u * Math.PI) });
    }
    k.tone({ type: 'sawtooth', f: 62, to: 48, a: 0.3, d: 0.8, peak: 0.16 });
  } },
  roar: { dur: 3.2, v: -10, pri: 9, wet: 0.5, gap: 1.2, max: 1, ref: 70, n: 2, make(k) {
    roar(k, { base: k.r(50, 60), dur: 3 });
  } },
  coil_rear: { dur: 1.3, v: -12, pri: 8, wet: 0.35, gap: 0.6, max: 1, ref: 60, make(k) {
    roar(k, { base: 62, dur: 1.2, up: 1.8, down: 1.4, growl: 22, bright: 620, peak: 0.9 }); // breath drawn in
  } },
  coil_lunge: { dur: 0.9, v: -9, pri: 8, wet: 0.2, gap: 0.3, max: 1, ref: 70, make(k) {
    k.noise({ kind: 'pink', f: 250, to: 1800, glide: 0.5, q: 0.6, a: 0.24, d: 0.62 });
    k.tone({ type: 'triangle', f: 58, to: 104, a: 0.2, d: 0.65, peak: 0.6 });
  } },
  coil_strike: { dur: 1.5, v: -7, pri: 9, wet: 0.4, gap: 0.3, max: 1, ref: 45, make(k) {
    const out = k.sat(2.6);
    k.tone({ f: 96, to: 28, glide: 0.3, d: 0.8, peak: 0.85, into: out });
    k.tone({ type: 'triangle', f: 230, to: 80, glide: 0.2, d: 0.34, peak: 0.8, into: out });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1500, to: 200, d: 0.62, peak: 1, into: out });
    k.rattle({ n: 16, span: 0.8, f: 1800, spread: 0.6, q: 2.5, d: 0.028, peak: 0.4, fall: 0.9, into: out, bunch: 1.5 });
  } },
  coil_thrash: { dur: 1.8, v: -8.5, pri: 8, wet: 0.3, gap: 0.8, max: 1, ref: 70, make(k) {
    k.tone({ type: 'sawtooth', f: 46, to: 70, a: 0.5, d: 1.2, peak: 0.42, into: k.lowpass(420) });
    k.noise({ kind: 'brown', fil: 'lowpass', f: 420, a: 0.5, d: 1.2, peak: 1 });
    k.rattle({ n: 34, span: 1.5, f: 1600, spread: 0.6, q: 3, d: 0.024, peak: 0.34, fall: 1.01 });
  } },
  coil_volley: { dur: 1.7, v: -9.5, pri: 8, wet: 0.3, gap: 0.5, max: 1, ref: 70, make(k) {
    k.tone({ type: 'sawtooth', f: 90, to: 520, glide: 1.5, a: 1.3, d: 0.3, peak: 0.42, into: k.lowpass(1800) });
    k.noise({ f: 500, to: 3400, glide: 1.5, q: 2.4, a: 1.3, d: 0.3, peak: 0.6 });
    k.rattle({ n: 16, span: 1.3, f: 2600, spread: 0.3, q: 4, d: 0.016, peak: 0.24, fall: 1.05 });
  } },
  rib_whistle: { dur: 1.75, v: -10, pri: 8, wet: 0.35, gap: 0.5, max: 2, ref: 60, make(k) {
    k.tone({ f: 2100, to: 420, glide: 1.6, a: 0.2, d: 1.45, peak: 0.42 });
    k.tone({ f: 1410, to: 300, glide: 1.6, a: 0.25, d: 1.4, peak: 0.26 });
    k.noise({ f: 2000, to: 400, glide: 1.6, q: 3.5, a: 0.3, d: 1.35, peak: 0.42 });
  } },
  rib_hit: { dur: 0.6, v: -7, pri: 8, wet: 0.24, gap: 0.03, max: 4, ref: 28, n: 3, make(k) {
    const out = k.sat(2.3);
    k.tone({ f: 165, to: 46, glide: 0.1, d: 0.24, peak: 1, into: out });
    k.noise({ f: 1500, q: 1, d: 0.03, peak: 1, into: out });
    k.rattle({ n: 7, span: 0.3, f: 2300, spread: 0.45, q: 3, d: 0.018, peak: 0.42, into: out });
  } },
  brood: { dur: 1.4, v: -12, pri: 6, wet: 0.3, gap: 0.5, max: 2, ref: 50, make(k) {
    for (let i = 0; i < 9; i++) k.tone({ f: k.r(90, 190), to: k.r(240, 460), at: 0.08 + i * 0.13, a: 0.012, d: 0.1, peak: 0.6 });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 500, a: 0.5, d: 0.8, peak: 0.45 });
  } },
  brood_burst: { dur: 0.5, v: -9, pri: 7, wet: 0.2, gap: 0.08, max: 2, ref: 24, make(k) {
    k.noise({ kind: 'pink', fil: 'lowpass', f: 1100, to: 250, d: 0.16, peak: 1 });
    k.tone({ f: 210, to: 66, d: 0.12, peak: 0.8 });
    k.rattle({ n: 9, span: 0.3, f: 3900, q: 5, d: 0.012, peak: 0.5, fall: 0.88 });
  } },
  plate_lit: { dur: 1.8, v: -10, pri: 7, wet: 0.5, gap: 0.5, max: 1, ref: 80, make(k) {
    for (const [f, peak] of [[587.33, 0.5], [880, 0.4], [1174.66, 0.3]]) k.tone({ f: f * 0.99, to: f, a: 0.6, glide: 0.6, d: 1.1, peak });
    k.noise({ f: 3200, q: 3.5, a: 0.5, d: 0.9, peak: 0.18 });
  } },
  plate_hit: { dur: 0.8, v: -3.5, pri: 9, wet: 0.3, gap: 0.05, max: 2, ref: 40, make(k) {
    const out = k.sat(2.3);
    k.tone({ f: 200, to: 60, glide: 0.1, d: 0.2, peak: 1, into: out });
    k.noise({ f: 2900, q: 0.9, d: 0.05, peak: 1, into: out });
    k.partials({ f: 830, peak: 0.34, list: [[1, 1, 0.58], [1.51, 0.7, 0.4], [2.26, 0.5, 0.24], [3.6, 0.3, 0.12]] });
  } },
  plate_broken: { dur: 2.2, v: -2, pri: 10, wet: 0.5, gap: 0.3, max: 1, ref: 90, make(k) {
    const out = k.sat(2.8);
    k.tone({ f: 118, to: 30, glide: 0.3, d: 0.8, peak: 0.85, into: out });
    k.tone({ type: 'triangle', f: 280, to: 90, glide: 0.2, d: 0.3, peak: 0.75, into: out });
    k.noise({ f: 2300, q: 0.7, d: 0.1, peak: 1, into: out });
    k.noise({ kind: 'pink', fil: 'lowpass', f: 2200, to: 200, d: 0.52, peak: 0.85, into: out });
    k.rattle({ n: 26, span: 1.3, f: 3400, spread: 0.6, q: 4, d: 0.018, peak: 0.5, fall: 0.93, into: out, bunch: 1.5 });
    k.partials({ f: 622.25, at: 0.015, peak: 0.34, list: [[1, 1, 1.5], [1.51, 0.8, 1.15], [2.26, 0.5, 0.7], [3.6, 0.32, 0.4]] });
  } },
  coil_rise: { dur: 6, v: -8, pri: 9, wet: 0.5, gap: 2, max: 1, make(k) {
    k.noise({ kind: 'brown', fil: 'lowpass', f: 120, to: 700, glide: 4.6, a: 3.7, d: 2.1, peak: 1 });
    k.tone({ type: 'sawtooth', f: 33, to: 74, a: 3.7, glide: 4.2, d: 2.1, peak: 0.5, into: k.lowpass(520) });
    k.rattle({ n: 50, span: 4.6, f: 1400, spread: 0.6, q: 3, d: 0.03, peak: 0.1, fall: 1.035, bunch: 0.9 });
    roar(k, { base: 48, dur: 2.5, at: 3.4, peak: 0.85 });
  } },
  coil_death: { dur: 9, v: -4, pri: 10, wet: 0.55, gap: 3, max: 1, make(k) {
    roar(k, { base: 66, dur: 4.2, up: 1.45, down: 0.28, growl: 18, peak: 0.95, bright: 1000 });
    const out = k.sat(2.4, k.bus(0.9));
    for (let i = 0; i < 13; i++) {
      const at = 0.3 + i * 0.4 + k.r(0, 0.05);
      const u = 1 - i / 18;
      k.tone({ f: 92, to: 30, at, glide: 0.2, d: 0.5, peak: u, into: out });
      k.noise({ kind: 'pink', fil: 'lowpass', f: 1000, to: 160, at, d: 0.3, peak: u * 0.7, into: out });
      k.rattle({ n: 9, at, span: 0.6, f: 2500, spread: 0.6, q: 3, d: 0.02, peak: u * 0.32, fall: 0.88, into: out, bunch: 1.4 });
    }
    k.noise({ kind: 'pink', f: 1100, to: 220, glide: 7, q: 0.5, at: 1.2, a: 1.6, d: 5.8, peak: 0.28 }); // bone falling a long way through cloud
  } },

  // ---------- the world, by height ----------
  rain_loop: { dur: 8, loop: true, ch: 2, v: -19, make(k, dur) {
    k.wide((into, side) => {
      k.bed({ fil: 'highpass', f: 1050, peak: 0.85, into, dur });
      k.bed({ kind: 'white', f: 6400, q: 0.5, peak: 0.14, into, dur });
      k.bed({ f: 340, q: 0.7, peak: 0.4, into, dur }); // the street under it
      for (let i = 0; i < 46; i++) {
        const at = k.r(0, dur - 0.05);
        k.tone({ f: k.r(1000, 3200), to: k.r(1800, 4800), at, d: 0.018, peak: k.r(0.06, 0.2), into });
      }
      if (side) k.noise({ kind: 'pink', fil: 'lowpass', f: 600, at: 3, a: 1.5, d: 2, peak: 0.08, into });
    });
  } },
  hum_loop: { dur: 2, loop: true, v: -33, make(k, dur) {
    const flt = k.lowpass(2800);
    k.hold({ type: 'sawtooth', f: 120, peak: 0.5, into: flt, dur });
    k.hold({ f: 240, peak: 0.25, into: flt, dur });
    k.hold({ f: 720.5, peak: 0.06, into: flt, dur });
  } },
  wind_loop: { dur: 12, loop: true, ch: 2, v: -21, make(k, dur) {
    k.wide((into, side) => {
      const a = k.bed({ f: 520, q: 0.8, peak: 1, into, dur });
      k.lfo(a.flt.frequency, (side ? 2 : 3) / dur, 210);
      k.lfo(a.g.gain, (side ? 1 : 2) / dur, 0.34);
      const b = k.bed({ f: 1500, q: 2.2, peak: 0.4, into, dur });
      k.lfo(b.flt.frequency, (side ? 3 : 1) / dur, 420);
      k.lfo(b.g.gain, (side ? 4 : 3) / dur, 0.28);
    });
  } },
  high_loop: { dur: 10, loop: true, ch: 2, v: -24, make(k, dur) {
    k.wide((into, side) => {
      const a = k.bed({ f: 2300, q: 2.6, peak: 1, into, dur });
      k.lfo(a.flt.frequency, (side ? 3 : 2) / dur, 640);
      k.lfo(a.g.gain, (side ? 1 : 2) / dur, 0.5);
      const b = k.bed({ f: 3900, q: 5, peak: 0.45, into, dur });
      k.lfo(b.flt.frequency, (side ? 1 : 3) / dur, 720);
      k.bed({ f: 330, q: 0.8, peak: 0.14, into, dur });
    });
  } },
  // The bell. The lore says it rings once, in the last film, with nobody at it, so the climb has no
  // bell in its air any more and this one is like nothing else in the game: big, a long way off,
  // slow to die, its partials beating against each other.
  bell: { dur: 11, v: -9, pri: 10, wet: 0.9, gap: 4, max: 1, make(k) {
    k.noise({ kind: 'pink', fil: 'lowpass', f: 620, to: 130, d: 0.2, peak: 0.3 }); // the clapper, far off
    k.partials({ f: 155.56, list: [[0.5, 0.42, 9.5], [0.503, 0.3, 10], [1, 1, 8], [1.004, 0.62, 8.5], [1.2, 0.5, 5.5], [1.5, 0.3, 4.2], [2, 0.62, 3.6], [2.007, 0.36, 3.8], [2.66, 0.16, 2.2], [3.01, 0.22, 1.7], [4.02, 0.1, 1]] });
  } },
};

// ---- recordings, under the code ----
// Real sounds, picked by ear (ASSETS.md says where each came from), each one played
// quietly under the code sound of its moment and never instead of it: the code sound still fires at
// once and carries the moment, so the game sounds like itself. One fetch and one decode each, after
// the code sounds are made. One that's missing or won't decode just isn't there. They play through
// the same strips as everything else, so the voice limit, the reverb, mute and the master all hold,
// and their pri is under the sound they sit under, so a full pool lets them go first.
//   v      level in dB, peak-normalized as SOUNDS are. Under a code sound it's UNDER's v instead.
//          Each was set by measurement: 4 dB under that
//          sound's peak and 6 dB under its loudness, whichever is quieter. The door has no code sound
//          under it, so it's as loud as sling_out, the game's other wood-and-cloth up close.
//   vary   the random pitch, each way, so repeats don't sound copied.
//   load   false: nothing plays it yet, so it isn't fetched.
const SFX_DIR = '/assets/sfx/';
export const LAYERS = {
  rec_stretch: { file: 'sling-stretch.mp3', v: -23.5, pri: 3, wet: 0.04, gap: 0.1, vary: 0.04 },
  rec_snap: { file: 'sling-snap.mp3', v: -11, pri: 6, wet: 0.08, gap: 0.05, vary: 0.04 },
  rec_bone: { file: 'sling-hit.mp3', v: -10.5, pri: 6, wet: 0.1, gap: 0.03, max: 3, vary: 0.04 },
  rec_whoosh_rook: { file: 'whoosh-rook.mp3', v: -26, pri: 4, wet: 0.04, gap: 0.05, max: 2, vary: 0.04 },
  rec_whoosh_kite: { file: 'whoosh-kite.mp3', v: -21.5, pri: 4, wet: 0.04, gap: 0.05, max: 2, vary: 0.04 },
  rec_cloak: { file: 'cloak-snap.mp3', v: -27, pri: 5, wet: 0.05, gap: 0.08, vary: 0.04 },
  rec_clash: { file: 'deflect-clash.mp3', v: -8, pri: 8, wet: 0.3, gap: 0.06, max: 2, vary: 0.04 },
  rec_tear: { file: 'paper-tear.mp3', v: -8, pri: 8, wet: 0.1, gap: 0.2, max: 1, vary: 0.04 },
  // The films' own: 5a's door, on the shot where it opens (scenes-data.js). No code sound has it.
  rec_door: { file: 'door-creak.mp3', v: -24, pri: 6, wet: 0.2, gap: 1, max: 1, vary: 0.04 },
  // Picked for under the Bell's bell. In the game that bell is only struck once, in the ending, and
  // that one ('bell') is its own sound, so this waits for a moment to go under.
  rec_bell: { file: 'temple-bell.mp3', v: -13, pri: 9, wet: 0.6, gap: 4, max: 1, vary: 0.04, load: false },
};
const SWORD = (rook, kite) => ({ layer: { rook: 'rec_whoosh_rook', kite: 'rec_whoosh_kite' }, v: { rook, kite } });
// Which recording goes under which code sound, and its level there. A sword's whoosh is the sibling's
// own. rate: it follows the code sound's pitch too (the slingshot's charge, a sibling's), not just its own.
export const UNDER = {
  sling_snap: { layer: 'rec_snap', v: -11, rate: true },
  sling_hit: { layer: 'rec_bone', v: -10.5, rate: true },
  cloak_flick: { layer: 'rec_cloak', v: -27, rate: true },
  deflect: { layer: 'rec_clash', v: -8 },
  whoosh_slash: SWORD(-26, -21.5),
  whoosh_cross: SWORD(-26.5, -22),
  whoosh_launcher: SWORD(-18, -16),
  whoosh_air: SWORD(-20.5, -16),
  whoosh_reel: SWORD(-19, -14),
};
// The guard stiffening (V held) has no code sound of its own: the canvas again, a little under the flick's.
export const GUARD_V = -28;

// A recording as the game plays it: decoded at the bake's rate, the decoder's lead-in and the silence
// after it gone, at one common peak as SOUNDS are. Exported so the report measures what plays.
export async function decodeLayer(data) {
  const c = new (OC())(1, 1, RATE);
  const raw = await new Promise((res, rej) => {
    const p = c.decodeAudioData(data, res, rej);
    p?.then?.(res, rej);
  });
  const ch = raw.numberOfChannels;
  let peak = 0;
  for (let k = 0; k < ch; k++) {
    const d = raw.getChannelData(k);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }
  if (!(peak > 1e-5) || !Number.isFinite(peak)) throw new Error('nothing in it');
  const scale = 0.9 / peak;
  let first = raw.length;
  let last = 0;
  for (let k = 0; k < ch; k++) {
    const d = raw.getChannelData(k);
    for (let i = 0; i < first; i++) if (Math.abs(d[i]) * scale > 0.0028) { first = i; break; } // 50 dB down
    for (let i = d.length - 1; i > last; i--) if (Math.abs(d[i]) * scale > 0.0008) { last = i; break; }
  }
  first = Math.max(0, first - Math.floor(0.001 * RATE));
  const len = Math.max(1, last + 1 - first);
  const out = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: raw.sampleRate });
  for (let k = 0; k < ch; k++) {
    const src = raw.getChannelData(k);
    const dst = out.getChannelData(k);
    for (let i = 0; i < len; i++) {
      const v = src[first + i] * scale;
      dst[i] = Number.isFinite(v) ? v : 0;
    }
  }
  return { buffer: out, dur: len / raw.sampleRate, lead: first / raw.sampleRate };
}

// Every render, as a list of names. Hits first, in case someone clicks before it has finished.
const ORDER = Object.keys(SOUNDS);

export function variantsOf(name) {
  const n = SOUNDS[name].n ?? 1;
  return Array.from({ length: n }, (_, i) => i);
}

// Renders one variant into a clean buffer. Exported so the report measures what the game plays.
// The air in the last film's silence, and the wind that comes back after it.
const BED_SILENCE = 0.03;
const BED_THREAD = 0.14;

export async function renderSound(name, variant = 0) {
  const OfflineCtx = OC();
  const def = SOUNDS[name];
  const ch = def.ch ?? 1;
  const xfade = def.loop ? Math.min(0.5, def.dur * 0.2) : 0;
  const len = Math.ceil((def.dur + xfade) * RATE);
  const c = new OfflineCtx(ch, len, RATE);
  const k = new Kit(c, seeded(`${name}/${variant}`));
  def.make(k, def.dur + xfade);
  const raw = await c.startRendering();
  return finish(raw, def, xfade);
}

// Takes out anything non-finite, closes loops, fades the very end, sets one common peak.
function finish(raw, def, xfade) {
  const ch = raw.numberOfChannels;
  const total = raw.length;
  const fadeN = Math.floor(xfade * RATE);
  const outLen = total - fadeN;
  const out = new AudioBuffer({ length: outLen, numberOfChannels: ch, sampleRate: RATE });
  let peak = 0;
  let bad = 0;
  for (let c = 0; c < ch; c++) {
    const src = raw.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < outLen; i++) {
      const v = src[i];
      if (!Number.isFinite(v)) { dst[i] = 0; bad += 1; } else dst[i] = v;
    }
    if (fadeN) {
      // The tail past the loop point fades in over the start, so the seam has nothing to hear.
      for (let i = 0; i < fadeN; i++) {
        const u = i / fadeN;
        const tail = src[outLen + i];
        dst[i] = dst[i] * Math.sin((u * Math.PI) / 2) + (Number.isFinite(tail) ? tail : 0) * Math.cos((u * Math.PI) / 2);
      }
    } else {
      const fade = Math.min(outLen, Math.floor(0.006 * RATE));
      for (let i = 0; i < fade; i++) dst[outLen - 1 - i] *= i / fade;
    }
    for (let i = 0; i < outLen; i++) {
      const a = Math.abs(dst[i]);
      if (a > peak) peak = a;
    }
  }
  const scale = peak > 1e-5 ? 0.9 / peak : 0;
  // How long it really lasts: voices free up at the point it falls silent.
  let last = 0;
  for (let c = 0; c < ch; c++) {
    const dst = out.getChannelData(c);
    for (let i = 0; i < outLen; i++) dst[i] *= scale;
    if (!def.loop) {
      for (let i = outLen - 1; i > last; i--) if (Math.abs(dst[i]) > 0.0008) { last = i; break; }
    }
  }
  return { buffer: out, dur: def.loop ? def.dur : (last + 1) / RATE, bad };
}

// The end of the chain, shared by the game and by the test that tries to make it clip.
export function buildMaster(ctx, { impulse = true } = {}) {
  const sfx = ctx.createGain();
  const music = ctx.createGain();
  const amb = ctx.createGain();
  const under = ctx.createGain(); // what steps back when something big lands
  const mix = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -9;
  comp.knee.value = 6;
  comp.ratio.value = 14;
  comp.attack.value = 0.003;
  comp.release.value = 0.16;
  // The compressor reacts late to a hard transient. This catches what gets past it.
  const clip = ctx.createWaveShaper();
  const n = 2048;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a < 0.7 ? a : 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28);
    curve[i] = Math.sign(x) * y;
  }
  clip.curve = curve;
  const master = ctx.createGain();
  sfx.connect(mix);
  music.connect(under);
  amb.connect(under);
  under.connect(mix);
  mix.connect(comp).connect(clip).connect(master).connect(ctx.destination);
  const wet = ctx.createGain();
  wet.gain.value = 0.8;
  let conv = null;
  if (impulse) {
    try {
      conv = ctx.createConvolver();
      conv.buffer = makeImpulse(ctx);
      wet.connect(conv).connect(mix);
    } catch {
      conv = null; // dry is fine
    }
  }
  return { sfx, music, amb, under, mix, comp, clip, master, wet, conv, count: 10 + (conv ? 1 : 0) };
}

// A big, dark, soft space. Must be at the context's own rate or the convolver refuses it.
function makeImpulse(ctx) {
  const rate = ctx.sampleRate;
  const seconds = 2.1;
  const len = Math.floor(seconds * rate);
  const buf = ctx.createBuffer(2, len, rate);
  const rng = seeded('space');
  const gapN = Math.floor(0.018 * rate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let low = 0;
    for (let i = gapN; i < len; i++) {
      const t = (i - gapN) / rate;
      // The highs die first, which is most of what makes a space sound far away.
      const k = 0.5 * Math.exp(-t * 2.4) + 0.07;
      low += k * (rng() * 2 - 1 - low);
      d[i] = low * Math.exp(-t * 2.6);
    }
  }
  return buf;
}

// ---- what the atmosphere does at each of the view's height keys ----
// rain here is only a fallback: boot() takes the view's own keys, so what you see and hear agree.
// rainTrim is the rain's loudness on top of that, by level: the lowest level, the street, is
// 3 dB quieter. Above it, unchanged.
const STREET_RAIN = 10 ** (-3 / 20);
const ATMOS = [
  { y: -5, rain: 1, rainTrim: STREET_RAIN, hum: 1, wind: 0.05, high: 0 },
  { y: 28, rain: 0.9, rainTrim: STREET_RAIN, hum: 0.25, wind: 0.25, high: 0 },
  { y: 50, rain: 0.35, rainTrim: STREET_RAIN, hum: 0, wind: 0.7, high: 0 },
  { y: 68, rain: 0, rainTrim: 1, hum: 0, wind: 1, high: 0 },
  { y: 96, rain: 0, rainTrim: 1, hum: 0, wind: 1, high: 0.05 },
  { y: 101, rain: 0, rainTrim: 1, hum: 0, wind: 0.6, high: 0.3 },
  { y: 106, rain: 0, rainTrim: 1, hum: 0, wind: 0.15, high: 0.8 },
  { y: 135, rain: 0, rainTrim: 1, hum: 0, wind: 0, high: 1 },
  { y: 175, rain: 0, rainTrim: 1, hum: 0, wind: 0, high: 1 },
];

// ---- music: one file per mood, streamed, so only what's playing is in memory ----
const MUSIC_DIR = '/assets/music/';
const MUSIC_DB = -15; // tracks arrive mastered loud. This keeps them well under the hits.
const FADE = 2.5;
const DECK = 3;
const LOOPED = new Set(['street', 'climb', 'clouds', 'fight', 'coil']);
const CALM_HOLD = 4; // seconds a track plays before a calm reason may change it
const DEATH_SILENCE = 8;

const POOL_SFX = 26;

class Engine {
  constructor() {
    this.off = false;
    this.ctx = null;
    this.bank = new Map();
    this.pick = new Map();
    this.lastPlay = new Map();
    this.strips = [];
    this.loops = new Map();
    this.muted = false;
    this.hidden = false;
    this.me = null;
    this.state = null;
    this.pred = null;
    this.lx = 0; this.ly = 0; this.lz = 0;
    this.rx = 1; this.rz = 0;
    this.keysY = ATMOS.map((a) => a.y);
    this.keysRain = ATMOS.map((a) => a.rain);
    this.slow = 0;
    this.mid = 0;
    this.stride = 0;
    this.side = 0;
    this.strike = null;
    this.predictedAt = -9;
    this.foes = new Map();
    this.stamp = 0;
    this.wingIds = [null, null];
    this.fightUntil = 0;
    this.zone = 'street';
    this.deck = [];
    this.track = null;
    this.trackAt = -99;
    this.failed = new Set();
    this.endingDone = false;
    this.nextCreak = 0;
    this.deadAt = -1;
    this.duckUntil = 0;
    this.bedAir = 1;
    this.bedWind = 0;
    this.pickupN = 0;
    this.pickupAt = -9;
    this.wasReloading = false;
    this.rattleAt = -9;
    this.bakeStart = 0;
    this.drawn = { me: null, mate: null }; // the slingshot's stretch, recorded, while a draw lasts
    this.guardAt = new Map();
    this.s = { byName: {}, plays: 0, dropped: 0, steals: 0, peakVoices: 0, ms: 0, frames: 0, worstMs: 0, bakeMs: 0, baked: 0, bad: 0, layers: [], layerFailed: [], layersDone: false };
    this.warned = false;
  }

  // ---- getting going ----
  boot({ keys } = {}) {
    if (this.booted) return;
    this.booted = true;
    if (keys?.length === ATMOS.length) {
      this.keysY = keys.map((q) => q.y);
      this.keysRain = keys.map((q) => q.rain);
    }
    try {
      this.muted = localStorage.getItem(STORE) === '1';
    } catch { /* a private window: it just won't be remembered */ }
    if (window.__noAudio || !AC() || !OC() || typeof AudioBuffer === 'undefined') {
      this.off = true;
      return;
    }
    this.gesture = () => this.wake();
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'keydown', 'touchend']) {
      window.addEventListener(type, this.gesture, { capture: true, passive: true });
    }
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement) return;
      this.setMuted(!this.muted);
    });
    document.addEventListener('visibilitychange', () => {
      this.hidden = document.hidden;
      this.applyMaster(0.08);
      this.deckHold();
    });
    this.addButton();
    setTimeout(() => this.bake(), 250);
  }

  async bake() {
    const t0 = performance.now();
    try {
      for (const name of ORDER) {
        const list = [];
        for (const v of variantsOf(name)) {
          const r = await renderSound(name, v);
          this.s.bad += r.bad;
          list.push(r);
          this.s.baked += 1;
          await new Promise((res) => setTimeout(res, 0)); // never more than one graph at a time
        }
        this.bank.set(name, list);
        this.pick.set(name, 0);
      }
    } catch (err) {
      this.warn(err);
    }
    this.s.bakeMs = performance.now() - t0;
    await this.loadLayers();
  }

  // After the bake, at load: one fetch and one decode each, one at a time. Nothing waits on it.
  async loadLayers() {
    for (const [name, def] of Object.entries(LAYERS)) {
      if (def.load === false) continue;
      try {
        const res = await fetch(SFX_DIR + def.file);
        if (!res.ok) throw new Error(`${res.status}`);
        this.bank.set(name, [await decodeLayer(await res.arrayBuffer())]);
        this.pick.set(name, 0);
        this.s.layers.push(name);
      } catch {
        this.s.layerFailed.push(name); // its moment has the code sound alone
      }
    }
    this.s.layersDone = true;
  }

  wake() {
    if (this.off) return;
    try {
      if (!this.ctx) this.startContext();
      if (this.ctx && this.ctx.state !== 'running' && !this.muted) this.ctx.resume?.();
      if (this.ctx?.state === 'running' && this.gesture) {
        for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'keydown', 'touchend']) {
          window.removeEventListener(type, this.gesture, { capture: true });
        }
        this.gesture = null;
      }
    } catch (err) {
      this.warn(err);
    }
  }

  startContext() {
    const Ctx = AC();
    this.ctx = new Ctx({ latencyHint: 'interactive' }); // measured: higher latency settings cost no less CPU
    const ctx = this.ctx;
    this.m = buildMaster(ctx);
    ctx.onstatechange = () => {
      if (ctx.state === 'running') this.wake();
    };
    const strip = (bus) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      const send = ctx.createGain();
      send.gain.value = 0;
      let last = g;
      let p = null;
      if (ctx.createStereoPanner) {
        p = ctx.createStereoPanner();
        g.connect(p);
        last = p;
      }
      last.connect(bus);
      last.connect(send);
      send.connect(this.m.wet);
      return { g, p, send, src: null, end: 0, pri: 0, name: '', t: 0, gain: 0 };
    };
    for (let i = 0; i < POOL_SFX; i++) this.strips.push(strip(this.m.sfx));
    this.makeStrip = strip;
    this.master = this.m.master;
    this.master.gain.value = 0;
    this.applyMaster(0.8);
    if (this.muted) ctx.suspend?.();
  }

  warn(err) {
    if (this.warned) return;
    this.warned = true;
    console.warn('Sound stopped:', err);
  }

  // ---- mute ----
  setMuted(on) {
    this.muted = on;
    try { localStorage.setItem(STORE, on ? '1' : '0'); } catch { /* not remembered, that's all */ }
    this.paintButton();
    if (!this.ctx) return;
    this.applyMaster(0.04);
    this.deckHold();
    if (on) setTimeout(() => { if (this.muted) this.ctx.suspend?.(); }, 120);
    else this.ctx.resume?.();
  }

  applyMaster(tc) {
    if (!this.master) return;
    this.master.gain.setTargetAtTime(this.muted || this.hidden ? 0 : 1, this.ctx.currentTime, tc);
  }

  addButton() {
    if (this.button || !document.body) return;
    const b = document.createElement('button');
    b.id = 'sound-toggle';
    b.type = 'button';
    b.innerHTML = '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M3 7.5h3L11 3.5v13l-5-4H3z" fill="currentColor"/><path class="waves" d="M13.5 7a4 4 0 0 1 0 6M15.6 4.8a7 7 0 0 1 0 10.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path class="cross" d="M13.6 7.6l4.4 4.8M18 7.6l-4.4 4.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><span class="key">M</span>';
    const style = document.createElement('style');
    style.textContent = `
      #sound-toggle { position: fixed; right: 18px; bottom: 14px; z-index: 15; display: flex; align-items: center; gap: 6px; padding: 1px 5px 1px 6px; cursor: pointer; font: inherit; font-size: 12px; line-height: 1; color: var(--paper, #f2efe6); border: 4px solid transparent; border-image: url('/ui/ink.webp') 40 fill / 14px / 4px round; background: #14141f padding-box; opacity: 0.86; transition: opacity 160ms; }
      #sound-toggle:hover { opacity: 1; }
      #sound-toggle .cross { display: none; }
      #sound-toggle.muted .waves { display: none; }
      #sound-toggle.muted .cross { display: inline; }
      #sound-toggle.muted { opacity: 0.72; }
    `;
    document.head.append(style);
    b.addEventListener('mousedown', (e) => { e.stopPropagation(); e.preventDefault(); });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMuted(!this.muted);
      b.blur();
    });
    document.body.append(b);
    this.button = b;
    this.paintButton();
  }

  paintButton() {
    if (!this.button) return;
    this.button.classList.toggle('muted', this.muted);
    const say = this.muted ? 'Sound off. Press M to turn it on.' : 'Sound on. Press M to turn it off.';
    this.button.title = say;
    this.button.setAttribute('aria-label', say);
    this.button.setAttribute('aria-pressed', String(this.muted));
  }

  get live() {
    return Boolean(this.ctx && this.ctx.state === 'running' && !this.muted && !this.off);
  }

  // ---- playing one ----
  // o: {x, y, z} a place in the world, or {pan}. {gain} on top of the table. {rate}. {at} seconds
  // from now. {wet} overrides the send. {ref} overrides how fast it falls off. {who} whose it is.
  // The recording under it, if it has one, goes with it: same place, same gain, same moment.
  play(name, o = {}) {
    const h = this.voice(name, o);
    if (h && UNDER[name]) this.under(name, o);
    return Boolean(h);
  }

  under(name, o) {
    const u = UNDER[name];
    const sib = typeof u.layer === 'string' ? null : this.row(o.who)?.slot === 1 ? 'kite' : 'rook';
    const layer = sib ? u.layer[sib] : u.layer;
    return this.voice(layer, { ...o, v: sib ? u.v[sib] : u.v, rate: u.rate ? o.rate : undefined, vary: undefined });
  }

  // One voice on a strip. Returns { s, src } while it can be heard, or null. o.v overrides the table.
  voice(name, o = {}) {
    if (!this.live) return null;
    const def = SOUNDS[name] ?? LAYERS[name];
    const list = this.bank.get(name);
    if (!list) return null;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const prev = this.lastPlay.get(name);
    if (def.gap && prev !== undefined && now - prev < def.gap) return null;

    let gain = db(o.v ?? def.v) * (o.gain ?? 1);
    let pan = o.pan ?? 0;
    let wet = o.wet ?? def.wet ?? 0;
    if (o.x !== undefined) {
      const dx = o.x - this.lx;
      const dy = o.y - this.ly;
      const dz = o.z - this.lz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const q = d / (o.ref ?? def.ref ?? 12);
      gain *= 1 / (1 + q * q);
      if (d > 0.5) pan = clamp(((dx * this.rx + dz * this.rz) / d) * Math.min(1, d / 4) * 0.82, -1, 1);
      wet = Math.min(0.9, wet + 0.4 * (1 - 1 / (1 + d / 24))); // further off means more room, less source
    }
    if (gain < 0.003) return null;

    const pool = this.strips;
    const pri = def.pri ?? 5;
    let free = null;
    let worst = null;
    let same = 0;
    for (const s of pool) {
      if (s.end <= now) { if (!free) free = s; continue; }
      if (s.name === name) same += 1;
      if (!worst || s.pri < worst.pri || (s.pri === worst.pri && s.t < worst.t)) worst = s;
    }
    if (def.max && same >= def.max) { this.s.dropped += 1; return null; }
    let at = now + (o.at ?? 0);
    let stolen = false;
    if (!free) {
      if (!worst || worst.pri > pri) { this.s.dropped += 1; return null; }
      free = worst;
      stolen = true;
      this.s.steals += 1;
    }

    const i = this.pick.get(name);
    const v = list[i % list.length];
    this.pick.set(name, i + 1 + (list.length > 2 && Math.random() < 0.4 ? 1 : 0));
    const rate = (o.rate ?? 1) * (o.vary === 0 ? 1 : 1 + (Math.random() * 2 - 1) * (def.vary ?? 0.025));

    const s = free;
    if (stolen) {
      // Duck the old one out over 6 ms, so stealing a voice doesn't click.
      s.g.gain.cancelScheduledValues(now);
      s.g.gain.setValueAtTime(s.gain, now); // tracked here: Firefox's .value ignores automation
      s.g.gain.linearRampToValueAtTime(0, now + 0.006);
      try { s.src?.stop(now + 0.007); } catch { /* it had already ended */ }
      at = Math.max(at, now + 0.008);
    } else {
      s.g.gain.cancelScheduledValues(now);
    }
    if (s.src) {
      try { s.src.disconnect(); } catch { /* already gone */ }
    }
    s.g.gain.setValueAtTime(gain, at);
    s.gain = gain;
    if (s.p) s.p.pan.setValueAtTime(pan, at);
    s.send.gain.setValueAtTime(wet, at);
    const src = ctx.createBufferSource();
    src.buffer = v.buffer;
    src.playbackRate.value = rate;
    src.connect(s.g);
    src.start(at);
    s.src = src;
    s.end = at + v.dur / rate + 0.01;
    s.pri = pri;
    s.t = now;
    s.name = name;
    this.lastPlay.set(name, now);
    this.s.plays += 1;
    this.s.byName[name] = (this.s.byName[name] ?? 0) + 1;
    return { s, src };
  }

  // Takes one voice out over a moment, if it's still the one on its strip.
  hush(h, fade = 0.04) {
    if (!h || !this.ctx) return;
    const { s, src } = h;
    const now = this.ctx.currentTime;
    if (s.src !== src || s.end <= now) return;
    s.g.gain.cancelScheduledValues(now);
    s.g.gain.setValueAtTime(s.gain, now);
    s.g.gain.linearRampToValueAtTime(0, now + fade);
    try { src.stop(now + fade + 0.005); } catch { /* it had already ended */ }
    s.end = now + fade + 0.01;
  }

  // ---- the recordings with moments of their own ----
  // The band stretching, under the creaks: from the first creak, cut to the draw's length, so it ends
  // about at full. A draw that ends early (let go, put away, a swing, a blow) takes it out with it.
  // key: 'me' or 'mate'. place: where the partner is.
  drawing(key, k, place) {
    const h = this.drawn[key];
    const now = this.ctx.currentTime;
    if (h && now < h.s.end && h.s.src === h.src) {
      h.until = now + (key === 'me' ? 0.2 : 0.3); // the next creak is 4 ticks away
      return;
    }
    this.drawn[key] = null;
    if (k > 0.3) return; // joined halfway: it would run on past full
    const v = this.voice('rec_stretch', place ? { x: place.x, y: place.y, z: place.z, gain: 0.85 } : {});
    if (v) this.drawn[key] = { ...v, until: now + (key === 'me' ? 0.2 : 0.3), full: false };
  }

  drawFull(key) {
    if (this.drawn[key]) this.drawn[key].full = true; // let it play out
  }

  drawEnd(key) {
    this.hush(this.drawn[key]);
    this.drawn[key] = null;
  }

  // A draw spoilt by a blow sends nothing: the creaks just stop.
  watchDraws(now) {
    for (const key of ['me', 'mate']) {
      const h = this.drawn[key];
      if (!h) continue;
      if (h.s.src !== h.src || now >= h.s.end) this.drawn[key] = null;
      else if (!h.full && now > h.until) this.drawEnd(key);
    }
  }

  // The cloak held up stiff (combat.js sees it go up, yours or your partner's). place: null for yours.
  guardUp(id, place) {
    if (!this.live) return;
    const now = this.ctx.currentTime;
    if (now - (this.guardAt.get(id) ?? -9) < 0.4) return; // the server's word coming in late isn't a second one
    this.guardAt.set(id, now);
    const o = place ? { x: place.x, y: place.y + 1, z: place.z, gain: 0.7 } : {};
    this.voice('rec_cloak', { ...o, v: GUARD_V, rate: this.pitchOf(id) });
  }

  // The ink-and-paper impact frame (cinema.js): a tear under the blow that made it. Calm has no frame
  // and so no tear.
  impactFrame() {
    if (!this.live) return;
    this.voice('rec_tear');
  }

  // A film's own sound (scenes-data.js: fx { sound }). Returns it, so a skip can take it out.
  filmSound(name) {
    if (!this.live) return null;
    return this.voice(`rec_${name}`);
  }

  // Everything underneath steps back for a moment, so a big hit has room.
  duck(amount, hold = 0.2) {
    if (!this.live) return;
    const g = this.m.under.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(1 - amount, now, 0.012);
    g.setTargetAtTime(1, now + hold, 0.25);
  }

  // A loop has a strip of its own for good. Its source only runs while it can be heard: at any
  // height most of these are silent, and a silent loop would still be read, resampled and panned.
  loop(key, bus, name = key) {
    let l = this.loops.get(key);
    if (l) return l;
    const list = this.bank.get(name);
    if (!list || !this.ctx) return null;
    const def = SOUNDS[name];
    const strip = this.makeStrip(bus ?? this.m.amb);
    l = { strip, src: null, buffer: list[0].buffer, v: db(def.v), silentAt: 0, offset: Math.min(1, def.dur * 0.5) };
    this.loops.set(key, l);
    return l;
  }

  loopRun(l, on, now) {
    if (on) {
      l.silentAt = 0;
      if (l.src) return;
      const src = this.ctx.createBufferSource();
      src.buffer = l.buffer;
      src.loop = true;
      src.loopEnd = l.buffer.duration;
      if (l.rate) src.playbackRate.value = l.rate;
      src.connect(l.strip.g);
      src.start(now + 0.01, Math.random() * l.offset);
      l.src = src;
    } else if (l.src) {
      if (!l.silentAt) l.silentAt = now;
      else if (now - l.silentAt > 3) {
        try { l.src.stop(); l.src.disconnect(); } catch { /* it had already gone */ }
        l.src = null;
      }
    }
  }

  setLoop(name, gain, { pan = 0, rate, wet, tc = 0.25, bus } = {}) {
    const l = this.loop(name, bus);
    if (!l) return;
    const now = this.ctx.currentTime;
    this.steer(l, gain, pan, rate, tc, 0.15, 0.06);
    if (wet !== undefined && wet !== l.wet) {
      l.wet = wet;
      l.strip.send.gain.setTargetAtTime(wet, now, 0.3);
    }
  }

  // Only tells the audio thread when something has really changed. Most frames, nothing has.
  steer(l, gain, pan, rate, tc, panTc, rateTc) {
    const now = this.ctx.currentTime;
    this.loopRun(l, gain > 0.004, now);
    if (Math.abs(gain - (l.gain ?? -1)) > 0.004) {
      l.gain = gain;
      l.strip.g.gain.setTargetAtTime(gain * l.v, now, tc);
    }
    if (l.strip.p && Math.abs(pan - (l.pan ?? 9)) > 0.01) {
      l.pan = pan;
      l.strip.p.pan.setTargetAtTime(pan, now, panTc);
    }
    if (rate && Math.abs(rate - (l.rate ?? -1)) > 0.004) {
      l.rate = rate;
      l.src?.playbackRate.setTargetAtTime(rate, now, rateTc);
    }
  }

  // ---- from the frame loop ----
  frame(dt, f) {
    if (this.off || !this.ctx || this.broken) return;
    const t0 = performance.now();
    try {
      if (this.ctx.state === 'running') this.tick(dt, f);
    } catch (err) {
      this.broken = true;
      this.warn(err);
    }
    const ms = performance.now() - t0;
    this.s.ms += ms;
    this.s.frames += 1;
    if (ms > this.s.worstMs) this.s.worstMs = ms;
  }

  tick(dt, f) {
    const { pos, pred, yaw, state, me, quiet, head, frozen } = f;
    this.state = state ?? null;
    this.pred = pred;
    this.me = me ?? null;
    this.head = head ?? null;
    this.frozen = Boolean(frozen);
    this.lx = pos.x; this.ly = pos.y + 1.2; this.lz = pos.z;
    this.rx = -Math.cos(yaw);
    this.rz = Math.sin(yaw);
    if (this.muted) return;
    const now = this.ctx.currentTime;
    if (this.drawn.me || this.drawn.mate) this.watchDraws(now);

    this.mid += dt;
    if (this.mid >= 1 / 30) {
      this.body(this.mid, pred);
      this.mid = 0;
    }
    this.footsteps(dt, this.frozen ? null : pred, state); // a film's pause: the feet stop with the rest of them

    this.slow += dt;
    if (this.slow >= 0.1) {
      const step = this.slow;
      this.slow = 0;
      this.atmosphere(now, pos, quiet);
      if (state) {
        this.watchFoes(now, step, state);
        this.watchCoil(now, state);
        this.watchReload(now, state);
      }
      this.music(now, state, pos);
    }
  }

  // The line and the air, while moving.
  body(dt, m) {
    if (!m) return;
    // A film freezes the climber where they are. The line goes quiet with them, not on its last speed.
    const speed = this.frozen ? 0 : Math.sqrt((m.vx ?? 0) ** 2 + (m.vy ?? 0) ** 2 + (m.vz ?? 0) ** 2);
    const reeling = !this.frozen && m.hook && !m.hook.hang;
    const k = clamp((speed - 4) / 30);
    this.setLoop('reel_loop', reeling ? 0.35 + 0.65 * k : 0, { rate: 0.68 + 1.15 * k, tc: reeling ? 0.04 : 0.05, bus: this.m.sfx, wet: 0.05 });
    const rush = clamp((speed - 11) / 34);
    this.setLoop('rush_loop', rush * rush, { rate: 0.8 + 0.5 * rush, tc: 0.1, bus: this.m.sfx });
  }

  footsteps(dt, m, state) {
    if (!m || !state || !m.grounded || m.hook || m.ledge) {
      this.stride = 1.6; // the first step of a run comes soon after starting
      return;
    }
    const speed = Math.hypot(m.vx ?? 0, m.vz ?? 0);
    if (speed < 1) return;
    this.stride += speed * dt;
    if (this.stride < 2.2) return;
    this.stride = 0;
    this.side = -this.side || 0.07;
    const k = clamp(speed / 10, 0.45, 1);
    this.play(this.onStreet(m) ? 'step_wet' : 'step_wood', { pan: this.side, gain: k });
  }

  onStreet(m) {
    return m.y < 4;
  }

  atmosphere(now, pos, quiet) {
    const { keysY: ys } = this;
    let i = 0;
    while (i < ys.length - 2 && pos.y > ys[i + 1]) i++;
    const u = smooth(clamp((pos.y - ys[i]) / (ys[i + 1] - ys[i])));
    const a = ATMOS[i];
    const b = ATMOS[i + 1];
    const mix = (key) => a[key] + (b[key] - a[key]) * u;
    const rainKey = (this.keysRain[i] + (this.keysRain[i + 1] - this.keysRain[i]) * u) * mix('rainTrim');
    const open = this.deadAt >= 0 ? clamp((now - this.deadAt) / 6) : 0;
    const storm = 1 - smooth(open);
    // The last film's silence takes the air down with it, and lets one thread of wind back.
    const air = this.bedAir;
    const tc = air < 1 ? 0.4 : 0.8;
    this.setLoop('rain_loop', rainKey * storm * air, { tc: Math.min(tc, 0.6) });
    this.setLoop('hum_loop', mix('hum') * air, { tc });
    this.setLoop('wind_loop', Math.max(mix('wind') * (0.3 + 0.7 * storm) * air, this.bedWind), { tc: this.bedWind ? 1.2 : tc });
    this.setLoop('high_loop', Math.max(mix('high'), open * 0.3) * air, { tc });
    // A story line reads better over less. The ending's silence is silent: hushMusic.
    const ducked = now < this.duckUntil;
    const level = this.hushed ? 0 : ducked ? 0.2 : quiet ? 0.65 : 1;
    if (level !== this.musicLevel) {
      this.musicLevel = level;
      this.m.music.gain.setTargetAtTime(level, now, this.hushed ? 0.55 : ducked ? 0.2 : 0.5);
    }
  }

  // ---- enemies: nothing runs per enemy but a few comparisons, ten times a second ----
  watchFoes(now, dt, state) {
    this.stamp += 1;
    let nearest = 99;
    let near = 0;
    let w0 = null; let w0d = 1e9;
    let w1 = null; let w1d = 1e9;
    for (const e of state.enemies) {
      let r = this.foes.get(e.id);
      if (!r) {
        r = { x: e.x, y: e.y, z: e.z, st: e.state, next: now + Math.random() * 0.5, stamp: 0 };
        this.foes.set(e.id, r);
      }
      r.stamp = this.stamp;
      const moved = Math.sqrt((e.x - r.x) ** 2 + (e.y - r.y) ** 2 + (e.z - r.z) ** 2);
      const speed = moved / Math.max(0.05, dt);
      r.x = e.x; r.y = e.y; r.z = e.z;
      const d = Math.sqrt((e.x - this.lx) ** 2 + (e.y - this.ly) ** 2 + (e.z - this.lz) ** 2);
      if (d < nearest) nearest = d;
      if (d < 30) near += 1;
      const changed = r.st !== e.state;
      r.st = e.state;
      if (e.kind === 'crawler' || e.kind === 'drone') {
        if (changed && e.state === 'wind') this.play('chitter', e);
        else if (changed && (e.state === 'leap' || e.state === 'pounce')) this.play('leap', e);
        if (speed > 0.5 && now > r.next && d < 45) {
          this.play('skitter', { x: e.x, y: e.y, z: e.z, rate: 0.92 + Math.random() * 0.2 });
          r.next = now + clamp(1.5 / speed, 0.12, 0.42) * (0.75 + Math.random() * 0.5);
        }
      } else if (e.kind === 'centipede') {
        if (e.extra?.i === 0) {
          if (changed && e.state === 'rear') this.play('centi_rear', e);
          else if (changed && e.state === 'leap') this.play('leap', { x: e.x, y: e.y, z: e.z, rate: 0.7 });
          if (speed > 0.4 && now > r.next && d < 50) {
            this.play('centi', { x: e.x, y: e.y, z: e.z, rate: 0.9 + Math.random() * 0.2 });
            r.next = now + 0.34 + Math.random() * 0.12;
          }
        }
      } else if (e.kind === 'flyer') {
        if (changed && e.state === 'aim') this.play('flyer_aim', e);
        else if (changed && e.state === 'dive') this.play('flyer_dive', e);
        if (d < w0d) { w1 = w0; w1d = w0d; w0 = e; w0d = d; } else if (d < w1d) { w1 = e; w1d = d; }
      }
    }
    for (const [id, r] of this.foes) if (r.stamp !== this.stamp) this.foes.delete(id);
    // A film's pause holds them mid-beat: their wings aren't heard holding.
    this.wing(0, this.frozen ? null : w0, w0d);
    this.wing(1, this.frozen ? null : w1, w1d);
    if (near > 0) this.fightUntil = now + 5;
  }

  wing(i, e, d) {
    if (!this.bank.get('wing_loop')) return;
    const key = `wing_loop${i}`;
    if (!e) { this.setLoopRaw(key, 0); return; }
    const q = d / 13;
    const dx = e.x - this.lx;
    const dz = e.z - this.lz;
    const pan = d > 0.5 ? clamp(((dx * this.rx + dz * this.rz) / d) * Math.min(1, d / 4) * 0.82, -1, 1) : 0;
    const state = e.state;
    const rate = (i ? 1.07 : 1) * (state === 'dive' ? 1.25 : state === 'launched' ? 0.8 : 1);
    this.setLoopRaw(key, 1 / (1 + q * q), { pan, rate });
  }

  setLoopRaw(key, gain, { pan = 0, rate, tc = 0.15 } = {}) {
    const l = this.loop(key, this.m.sfx, 'wing_loop');
    if (l) this.steer(l, gain, pan, rate, tc, 0.12, 0.1);
  }

  watchCoil(now, state) {
    const coil = state.coil;
    const alive = Boolean(coil?.alive) && !state.over; // after a defeat it's the rain you hear
    if (!this.bank.get('coil_loop')) return;
    const h = this.head;
    let gain = 0;
    let pan = 0;
    if (alive) {
      gain = 0.7;
      if (h) {
        const dx = h.x - this.lx;
        const dz = h.z - this.lz;
        const d = Math.hypot(dx, h.y - this.ly, dz);
        gain = 0.5 + 0.5 / (1 + (d / 40) ** 2);
        pan = d > 1 ? clamp(((dx * this.rx + dz * this.rz) / d) * 0.5, -1, 1) : 0;
        if (now > this.nextCreak) {
          this.nextCreak = now + 2.4 + Math.random() * 3.6;
          this.play('coil_creak', { x: h.x, y: h.y, z: h.z, rate: 0.85 + Math.random() * 0.3 });
        }
      }
    }
    this.setLoop('coil_loop', gain, { pan, tc: alive ? 1 : 0.5, bus: this.m.sfx, wet: 0.35 });
  }

  watchReload(now, state) {
    const row = this.row(this.me);
    const on = Boolean(row?.reloading);
    if (on && !this.wasReloading && now - this.rattleAt > 0.4) {
      this.play('reload_rattle');
      this.rattleAt = now;
    }
    this.wasReloading = on;
  }

  // ---- music ----
  // Which track this moment calls for. Pure, apart from remembering the height zone.
  chooseTrack(now, state, y) {
    if (!state) return 'street';
    if (state.over === 'win') return this.endingDone ? null : 'ending';
    if (state.over) return null;
    if (this.deadAt >= 0) return now < this.deadAt + DEATH_SILENCE ? null : 'clouds';
    if (state.coil?.alive) return 'coil';
    if (now < this.fightUntil) return 'fight';
    // A little overlap at each edge, so climbing around a boundary doesn't flip the track.
    if (this.zone === 'street' && y > 44) this.zone = 'climb';
    else if (this.zone === 'climb' && y < 38) this.zone = 'street';
    if (this.zone === 'climb' && y > 103) this.zone = 'clouds';
    else if (this.zone === 'clouds' && y < 97) this.zone = 'climb';
    if (state.section === 0) this.zone = 'street';
    if (state.section >= 4) this.zone = 'clouds';
    return this.zone;
  }

  music(now, state, pos) {
    const want = this.chooseTrack(now, state, pos.y);
    if (want !== this.track) {
      const urgent = want === null || want === 'coil' || want === 'ending' || want === 'fight';
      if (urgent || now - this.trackAt >= CALM_HOLD) {
        this.track = want;
        this.trackAt = now;
      }
    }
    this.driveDeck(now);
  }

  newDeckVoice() {
    if (this.deck.length >= DECK) return null;
    const el = document.createElement('audio');
    el.preload = 'none'; // nothing is fetched until it's asked for
    const source = this.ctx.createMediaElementSource(el);
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(this.m.music);
    const v = { el, gain, track: null, url: '', role: 'idle', from: 0, to: 0, t0: 0, t1: 0, heard: false };
    // A missing or broken file means no music for that track and nothing else.
    el.addEventListener('error', () => {
      if (v.track) this.failed.add(v.track);
      this.deckIdle(v);
    });
    el.addEventListener('ended', () => {
      if (v.track === 'ending' && v.role === 'main') this.endingDone = true;
      this.deckIdle(v);
    });
    this.deck.push(v);
    return v;
  }

  deckIdle(v) {
    try { v.el.pause(); } catch { /* it was not playing */ }
    v.role = 'idle';
    this.deckFade(v, 0, 0.02);
  }

  // Ramps from wherever it really is now, worked out here: Firefox's .value ignores automation.
  deckFade(v, to, seconds) {
    const now = this.ctx.currentTime;
    const k = v.t1 > v.t0 ? clamp((now - v.t0) / (v.t1 - v.t0)) : 1;
    const at = v.from + (v.to - v.from) * k;
    v.from = at; v.to = to; v.t0 = now; v.t1 = now + seconds;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setValueAtTime(at, now);
    v.gain.gain.linearRampToValueAtTime(to, now + seconds);
  }

  deckStart(track, seconds) {
    if (this.failed.has(track)) return;
    if (this.deck.some((q) => q.role === 'loading' && q.track === track)) return;
    let v = this.deck.find((q) => q.role === 'idle') ?? this.newDeckVoice();
    if (!v) {
      // All in use: the one that has been fading longest goes now.
      for (const q of this.deck) if (q.role === 'out' && (!v || q.t0 < v.t0)) v = q;
      if (!v) return;
      this.deckIdle(v);
    }
    const url = `${MUSIC_DIR}${track}.mp3`;
    v.track = track;
    v.role = 'loading';
    if (v.url === url) {
      try { v.el.currentTime = 0; } catch { v.el.load(); }
    } else {
      v.url = url;
      v.el.preload = 'auto';
      v.el.src = url;
    }
    const begin = () => {
      if (v.role !== 'loading' || v.track !== track) return;
      // The old track keeps going until the new one is really sounding.
      if (track !== this.track) { this.deckIdle(v); return; }
      for (const q of this.deck) {
        if (q !== v && q.role === 'main') { q.role = 'out'; this.deckFade(q, 0, seconds); }
      }
      v.role = 'main';
      this.deckFade(v, db(MUSIC_DB), seconds);
    };
    const p = v.el.play();
    if (p?.then) {
      p.then(begin).catch((err) => {
        // Refused or interrupted is not the file's fault. Only a real failure rules it out.
        if (err?.name === 'NotSupportedError') this.failed.add(track);
        else this.deckWait = this.ctx.currentTime + 2;
        if (v.role === 'loading') this.deckIdle(v);
      });
    } else begin();
  }

  driveDeck(now) {
    if (this.hidden || now < (this.deckWait ?? 0)) return;
    const want = this.track;
    for (const v of this.deck) {
      if (v.role === 'out' && now >= v.t1) this.deckIdle(v);
    }
    if (!want || (want === 'ending' && this.failed.has('ending'))) {
      for (const v of this.deck) {
        if (v.role === 'main' && v.track !== 'ending') { v.role = 'out'; this.deckFade(v, 0, FADE); }
      }
      return;
    }
    const main = this.deck.find((v) => v.role === 'main' && v.track === want);
    if (!main) {
      // A track that can't play leaves whatever is playing alone, rather than cutting to silence.
      this.deckStart(want, FADE);
      return;
    }
    if (!LOOPED.has(want)) return;
    // A crossfade into itself, not a loop point: MP3 padding can't leave a gap this way.
    const d = main.el.duration;
    if (Number.isFinite(d) && d > 0) {
      const fade = Math.min(FADE, d / 3);
      if (main.el.currentTime >= d - fade - 0.15) this.deckStart(want, fade);
    }
  }

  // Mute and a hidden tab stop the streams too, so nothing downloads or decodes unheard.
  deckHold() {
    const still = this.muted || this.hidden;
    for (const v of this.deck) {
      if (v.role !== 'main' && v.role !== 'out') continue;
      if (still) v.el.pause();
      else v.el.play()?.catch?.(() => {});
    }
  }

  // ---- from the local player's hands: heard on the click, not when the server answers ----
  fought(e, aim) {
    if (!this.live) return;
    if (e.e === 'block') this.play('cloak_flick', { rate: this.pitchOf(this.me) });
    else if (e.e === 'start') {
      const wind = CONFIG.melee.moves?.[e.move]?.wind ?? 0;
      this.drawEnd('me'); // a swing spoils a draw
      this.play(`whoosh_${e.move}`, { at: wind * 0.4, rate: this.pitchOf(this.me), who: this.me });
      this.strike = { move: e.move, chain: e.chain ?? 0, landed: false };
    } else if (e.e === 'active') {
      const st = this.strike;
      if (st && !st.landed && this.contact(e.move, aim)) {
        st.landed = true;
        this.predictedAt = this.ctx.currentTime;
        this.impact(e.move, st.chain);
      }
    } else if (e.e === 'dodge') this.play('dash');
    else if (e.e === 'shot') {
      const k = e.charge ?? 0;
      this.drawEnd('me');
      if (e.ok) this.play('sling_snap', { gain: 0.75 + 0.45 * k, rate: 1.08 - 0.14 * k });
      else {
        this.play('dry');
        this.play('sling_snap', { gain: 0.3, rate: 1.3 }); // the band still snaps, on nothing
      }
    } else if (e.e === 'sling') {
      if (e.what === 'reach') this.play('sling_out');
      else if (e.what === 'creak') {
        this.play('sling_creak', { rate: 0.85 + 0.45 * e.k, gain: 0.7 + 0.5 * e.k, vary: 0 });
        this.drawing('me', e.k);
      } else if (e.what === 'full') {
        this.play('sling_full');
        this.drawFull('me');
      } else if (e.what === 'stow') {
        this.play('sling_stow');
        this.drawEnd('me');
      }
    }
  }

  // ---- your partner's slingshot, where they stand: slingshot.js hears it off their rules ----
  partnerSling(what, k, place) {
    if (!this.live) return;
    const at = { x: place.x, y: place.y, z: place.z, gain: 0.85 };
    if (what === 'reach') this.play('sling_out', at);
    else if (what === 'creak') {
      this.play('sling_creak', { ...at, gain: 0.85 * (0.7 + 0.5 * k), rate: 0.85 + 0.45 * k, vary: 0 });
      this.drawing('mate', k, place);
    } else if (what === 'full') {
      this.play('sling_full', at);
      this.drawFull('mate');
    } else if (what === 'stow') {
      this.play('sling_stow', at);
      this.drawEnd('mate');
    }
  }

  // The same test the server will make, against the enemies as we last heard of them.
  contact(move, aim) {
    const mv = CONFIG.melee.moves?.[move];
    const m = this.pred;
    if (!mv || !m || !this.state) return false;
    const ox = m.x;
    const oy = m.y + (CONFIG.player.chest ?? 1.2);
    const oz = m.z;
    let dirx = aim.x - ox;
    let diry = aim.y - oy;
    let dirz = aim.z - oz;
    const al = Math.hypot(dirx, diry, dirz) || 1;
    dirx /= al; diry /= al; dirz /= al;
    const range = (mv.maxRange ?? mv.range) + 0.5;
    for (const e of this.state.enemies) {
      const dx = e.x - ox;
      const dy = e.y - oy;
      const dz = e.z - oz;
      const d = Math.hypot(dx, dy, dz);
      if (d > range) continue;
      const facing = (dx * dirx + dy * diry * 0.35 + dz * dirz) / Math.max(1e-3, Math.hypot(dx, dy * 0.6, dz));
      if (d <= 1 || facing >= mv.arc) return true;
    }
    return false;
  }

  impact(move, chain = 0, o = {}, who = this.me) {
    const mine = o.x === undefined;
    o = { ...o, rate: (o.rate ?? 1) * this.pitchOf(who) };
    if (move === 'reel' || move === 'slam') {
      this.play('slam', o);
      if (mine) this.duck(0.75, 0.45);
    } else {
      const name = move === 'launcher' ? 'hit_launcher' : move === 'air' ? 'hit_air' : move === 'cross' ? 'hit_cross' : 'hit_slash';
      this.play(name, o);
      if (mine) this.duck(move === 'launcher' || move === 'air' ? 0.5 : 0.3, 0.12);
    }
    if (mine) {
      // Each link of the chain rings higher, up the scale the music is in.
      const step = move === 'launcher' || chain >= 2 ? 2 : move === 'cross' || chain === 1 ? 1 : 0;
      this.play('ping', { rate: CHAIN_PITCH[step], gain: move === 'reel' ? 1.3 : 1, vary: 0 });
    }
  }

  // The harpoon, feet, the ledge. m is the mover, vy how fast it was falling a step ago.
  moved(what, m, vy = 0) {
    if (!this.live) return;
    if (what === 'hook') {
      this.play('hook_fire');
      const h = m.hook;
      const dist = h ? Math.hypot(h.x - m.x, h.y - m.y, h.z - m.z) : 15;
      this.play('hook_thunk', { at: clamp(dist / 190, 0.03, 0.17) });
    } else if (what === 'release') this.play('release');
    else if (what === 'jump') this.play('jump', { gain: 1 });
    else if (what === 'grab') this.play('grab');
    else if (what === 'vault') this.play('vault');
    else if (what === 'land') {
      const fall = Math.max(0, -vy);
      const street = this.onStreet(m);
      if (fall > 15) {
        this.play('land_heavy', { gain: clamp(0.55 + (fall - 15) / 22, 0, 1), rate: clamp(1.1 - fall / 90, 0.8, 1.1) });
        this.duck(clamp((fall - 15) / 26, 0.1, 0.5), 0.14);
      } else {
        this.play('land_light', { gain: clamp(0.25 + fall / 13, 0.2, 1) });
      }
      if (street) this.play('splash', { gain: clamp(0.35 + fall / 20, 0, 1) });
    }
  }

  // R pressed, and there's something to load.
  reloadPress(m, row) {
    if (!this.live || !m || !row) return;
    const ok = m.rounds < CONFIG.harpoon.maxRounds && row.bones >= CONFIG.reload.bonesPerRound;
    if (ok && this.ctx.currentTime - this.rattleAt > 0.4) {
      this.rattleAt = this.ctx.currentTime;
      this.play('reload_rattle');
    }
  }

  row(id) {
    const list = this.state?.players;
    if (!list) return null;
    for (const p of list) if (p.id === id) return p;
    return null;
  }

  placeOf(id) {
    const r = this.row(id);
    return r ? { x: r.m.x, y: r.m.y + 1, z: r.m.z } : null;
  }

  // Rook's swings sit a little lower, Kite's a little higher.
  pitchOf(id) {
    return this.row(id)?.slot === 1 ? 1.08 : 0.93;
  }

  // The two warnings, as combat.js sees them land: a glint, red ink.
  cue(kind, p) {
    if (!this.live) return;
    this.play(kind === 'glint' ? 'glint' : 'red_ink', { x: p.x, y: p.y, z: p.z });
  }

  // ---- from the server ----
  event(ev) {
    if (!this.live) return;
    try {
      this.onEvent(ev);
    } catch (err) {
      this.warn(err);
    }
  }

  onEvent(ev) {
    const me = this.me;
    const now = this.ctx.currentTime;
    const at = (place, gain = 1) => (place ? { x: place.x, y: place.y, z: place.z, gain } : { gain });
    switch (ev.type) {
      case 'swing': {
        if (ev.player === me) return;
        const move = ev.move ?? ((ev.n ?? 1) % 2 ? 'slash' : 'cross');
        const name = `whoosh_${move}`;
        if (SOUNDS[name]) this.play(name, { ...at(this.placeOf(ev.player), 0.7), rate: this.pitchOf(ev.player), who: ev.player });
        this.drawEnd('mate');
        return;
      }
      case 'flick':
        if (ev.player !== me) this.play('cloak_flick', { ...at(this.placeOf(ev.player), 0.7), rate: this.pitchOf(ev.player) });
        return;
      case 'deflect': {
        const o = ev.player === me ? {} : at(ev, 0.7);
        this.play(ev.late ? 'deflect_late' : 'deflect', o);
        if (ev.open) this.play('mask_break', o);
        if (ev.player === me) this.duck(0.4, 0.15);
        return;
      }
      case 'guarded':
        this.play('guard_hit', ev.player === me ? {} : at(this.placeOf(ev.player), 0.7));
        return;
      case 'guardBreak':
      case 'clothOut':
        this.play('guard_break', ev.player === me ? {} : at(this.placeOf(ev.player), 0.7));
        return;
      case 'finisher':
        this.play('mask_break', ev.by === me ? {} : at(ev, 0.7));
        if (ev.by === me) this.duck(0.6, 0.3);
        return;
      case 'perfectDash':
        this.play('slow', ev.player === me ? {} : at(ev, 0.6));
        return;
      case 'spiritFlick':
        this.play('spirit_flick', ev.by === me || ev.target === me ? {} : at(ev, 0.7));
        return;
      case 'dodge':
        if (ev.player !== me) this.play('dash', at(this.placeOf(ev.player), 0.7));
        return;
      case 'dodged':
        if (ev.player === me) { this.play('dodged'); this.duck(0.4, 0.2); }
        else this.play('dodged', at(this.placeOf(ev.player), 0.6));
        return;
      case 'shot':
        if (ev.player !== me) this.drawEnd('mate');
        if (ev.player !== me) this.play('sling_snap', { ...at(ev, 0.8 * (0.75 + 0.45 * (ev.charge ?? 1))), rate: 1.08 - 0.14 * (ev.charge ?? 1) });
        return;
      case 'shotHit':
        this.play('sling_hit', ev.full ? { ...at(ev, 1.3), rate: 0.85 } : at(ev, 1));
        return;
      case 'shotStick':
        this.play('shot_stick', at(ev, 1));
        return;
      case 'harpoonStick':
        if (ev.player !== me) {
          this.play('hook_fire', at(this.placeOf(ev.player), 0.7));
          this.play('hook_thunk', { x: ev.x, y: ev.y, z: ev.z, gain: 0.8, at: 0.08 });
        }
        return;
      case 'hit': {
        const mine = ev.by === me;
        if (mine && now - this.predictedAt < 0.55) return; // already heard, on the click
        const move = ev.slam ? 'reel' : ev.hitType === 'slash' ? (ev.move === 'cross' ? 'cross' : 'slash') : ev.hitType;
        if (ev.hitType === 'shot') return; // the bone's own hit covers it
        if (mine) this.impact(move, move === 'cross' ? 1 : move === 'launcher' ? 2 : 0);
        else this.impact(move, 0, at(ev, 0.55), ev.by);
        return;
      }
      case 'impact':
        if (ev.player !== me && ev.slam) this.play('slam', at(this.placeOf(ev.player), 0.55));
        else if (ev.player === me && ev.slam && now - this.predictedAt >= 0.55) {
          this.predictedAt = now;
          this.impact('reel');
        }
        return;
      case 'death': {
        const big = ev.kind === 'flyer' || ev.slam || ev.hitType === 'launcher' || ev.hitType === 'air';
        const mine = ev.by === me;
        const g = mine ? 1 : 0.7;
        this.play(big ? 'kill_big' : 'kill', { x: ev.x, y: ev.y, z: ev.z, gain: g, ref: mine ? 60 : undefined });
        if (mine) this.duck(big ? 0.55 : 0.35, big ? 0.22 : 0.14);
        return;
      }
      case 'armorBreak':
        this.play('armor_crack', { x: ev.x, y: ev.y, z: ev.z, ref: ev.by === me ? 60 : undefined });
        return;
      case 'chainBreak':
        this.play('segment_snap', at(ev, 1));
        return;
      case 'bolt':
        this.play('bolt', { x: ev.x, y: ev.y, z: ev.z, rate: ev.big ? 0.72 : 1, gain: ev.big ? 1 : 0.9 });
        return;
      case 'boltEnd':
        if (ev.hit) this.play('bolt_hit', { x: ev.x, y: ev.y, z: ev.z, rate: ev.big ? 0.75 : 1 });
        return;
      case 'hurt':
        if (ev.target === me) { this.play('hurt'); this.duck(0.5, 0.2); }
        else this.play('hurt', at(this.placeOf(ev.target), 0.45));
        if (!ev.chip) this.drawEnd(ev.target === me ? 'me' : 'mate'); // a blow spoils a draw; a deflect's chip doesn't
        return;
      case 'thrown':
        if (ev.target === me) this.play('coil_lunge', { gain: 0.7, rate: 1.4 });
        return;
      case 'downed':
        if (ev.target === me) { this.play('downed'); this.duck(0.7, 1); }
        else this.play('downed', at(this.placeOf(ev.target), 0.55));
        return;
      case 'revived':
        this.play('revived', ev.target === me ? {} : at(this.placeOf(ev.target), 0.7));
        return;
      case 'catch':
        this.play('caught');
        return;
      case 'respawn':
        if (ev.target === me) this.play('fell');
        return;
      case 'hardLand':
        // Your own thud is the landing's (moved). Your partner's carries, from where they hit.
        if (ev.target !== me) this.play('land_heavy', { ...at({ x: ev.x, y: ev.y + 0.5, z: ev.z }, 0.95), rate: 0.85 });
        return;
      case 'lantern':
        this.play('lantern');
        this.duck(0.3, 0.5);
        return;
      case 'cleared':
        this.play('cleared');
        return;
      case 'pickup':
        if (ev.player === me) {
          // A run of bones walks up the scale.
          this.pickupN = now - this.pickupAt < 1.3 ? this.pickupN + 1 : 0;
          this.pickupAt = now;
          const steps = [0, 2, 5, 7, 12, 14, 17, 19];
          this.play('pickup', { rate: 2 ** (steps[Math.min(this.pickupN, 7)] / 12), vary: 0 });
        }
        return;
      case 'reload':
        if (ev.player === me) this.play('reload_latch');
        else this.play('reload_latch', at(this.placeOf(ev.player), 0.6));
        return;
      case 'clank':
        this.play('clank', at(ev, ev.by === me ? 1 : 0.6));
        return;
      // ---- the Coil ----
      case 'stormWarn':
        if (ev.why === 'time') this.play('coil_rise', { gain: 0.6 });
        return;
      case 'coilRise':
        this.play('coil_rise');
        return;
      case 'coilRear':
        this.playAtHead('coil_rear', ev.target === me ? 1 : 0.7);
        if (Math.random() < 0.5) this.playAtHead('roar', 0.7, ev.target === me ? 0.5 : 0.9);
        return;
      case 'coilLunge':
        this.playAtHead('coil_lunge', 1);
        return;
      case 'coilStrike':
        this.play('coil_strike', at(ev, 1));
        this.duck(0.55, 0.3);
        return;
      case 'coilThrash':
        this.playAtHead('coil_thrash', 1);
        this.playAtHead('roar', 0.8);
        return;
      case 'coilVolley':
        this.play('coil_volley', at(ev, 1));
        return;
      case 'coilRain':
        this.play('rib_whistle', { gain: 1, pan: (Math.random() - 0.5) * 0.5 });
        return;
      case 'coilRainHit':
        // Flat: x, y, z, x, y, z. The ribs don't land quite together.
        for (let i = 0, n = 0; i + 2 < (ev.spots?.length ?? 0) && n < 4; i += 3, n += 1) {
          this.play('rib_hit', { x: ev.spots[i], y: ev.spots[i + 1], z: ev.spots[i + 2], at: n * 0.05 });
        }
        return;
      case 'coilBrood':
        this.play('brood', at(ev, 1));
        return;
      case 'broodBurst':
        this.play('brood_burst', at(ev, 1));
        return;
      case 'plateLit':
        this.play('plate_lit', at(ev, 1));
        return;
      case 'plateHit':
        if (ev.broken) return; // plateBroken is the one you hear
        this.play('plate_hit', at(ev, ev.by === me ? 1 : 0.7));
        if (ev.by === me) this.duck(0.45, 0.16);
        return;
      case 'plateBroken':
        this.play('plate_broken', { gain: 1 });
        this.duck(0.8, 0.5);
        this.playAtHead('roar', 0.75, 1.15);
        return;
      case 'coilDead':
        this.deadAt = now;
        this.play('coil_death');
        this.duck(0.9, 1.4);
        return;
      default:
    }
  }

  playAtHead(name, gain, rate) {
    const h = this.head;
    this.play(name, h ? { x: h.x, y: h.y, z: h.z, gain, rate } : { gain, rate });
  }

  // The last film's music goes before its silence, whatever the track had left.
  hushMusic() {
    this.hushed = true;
  }

  // And out of the way of the bell, for a moment.
  duckMusic(seconds) {
    this.duckUntil = this.ctx ? this.ctx.currentTime + seconds : 0;
  }

  quietBed() {
    this.bedAir = BED_SILENCE;
  }

  threadOfWind() {
    this.bedWind = BED_THREAD;
  }

  // Play again: the storm is back.
  reset() {
    this.hushed = false;
    this.duckUntil = 0;
    this.bedAir = 1;
    this.bedWind = 0;
    this.deadAt = -1;
    this.fightUntil = 0;
    this.endingDone = false;
    this.zone = 'street';
  }

  // ---- for tests and the console ----
  stats() {
    let voices = 0;
    const now = this.ctx?.currentTime ?? 0;
    for (const s of this.strips) if (s.end > now) voices += 1;
    if (voices > this.s.peakVoices) this.s.peakVoices = voices;
    const perStrip = 3; // gain, pan, send
    const strips = this.strips.length + this.loops.size;
    const running = [...this.loops.values()].filter((l) => l.src).length;
    return {
      off: this.off,
      state: this.ctx?.state ?? 'none',
      muted: this.muted,
      voices,
      peakVoices: this.s.peakVoices,
      loops: [...this.loops.values()].filter((l) => l.src).length,
      plays: this.s.plays,
      dropped: this.s.dropped,
      steals: this.s.steals,
      strips,
      nodes: this.ctx ? (this.m?.count ?? 0) + strips * perStrip + voices + running + this.deck.length * 2 : 0,
      baked: this.s.baked,
      byName: this.s.byName,
      bad: this.s.bad,
      bakeMs: this.s.bakeMs,
      msPerFrame: this.s.frames ? this.s.ms / this.s.frames : 0,
      worstMs: this.s.worstMs,
      frames: this.s.frames,
      track: this.track,
      deck: this.deck.map((v) => `${v.track}:${v.role}`),
      failed: [...this.failed],
      layers: [...this.s.layers],
      layerFailed: [...this.s.layerFailed],
      layersDone: this.s.layersDone,
    };
  }

  resetStats() {
    this.s.ms = 0;
    this.s.frames = 0;
    this.s.worstMs = 0;
    this.s.plays = 0;
    this.s.peakVoices = 0;
  }
}

export const audio = new Engine();
