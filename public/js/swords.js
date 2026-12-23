// Swords: three prototype blades for the slash, built from code and painted the way the foxes are.
// The game carries design 2, the Lantern
// blade, built into the fox itself: see lanternSoups() at the end and climber.js.
//
//   1  Brush blade    the edge is wet paint, and a slash leaves a stroke hanging in the air
//   2  Lantern blade  paper and bamboo round a glowing ember core, like the city's lanterns
//   3  Neon-vein      dark steel with a neon line down the middle, like the street's signs
//
// Each glows in its sibling's own color, the same two the slashes use now (combat.js): the
// brother's cyan and the sister's amber. A sword is three draws: its painted body (the fox's own
// material, so the level's light and strokes fall on it), its ink outline (the fox's), and its
// glow. A swing adds one more for its trail while it shows. Impacts are the game's own paint
// marks (view.burst, spark, ring, shard), so they cost no new draws.
//
// Sword space: the grip's middle at the origin, the blade along +z, the edge toward +y, the flats
// facing +-x. holdSword() puts that in a climber's knife hand.
import * as THREE from 'three';
import { FOX, LAYER, LIT_FLAG, LOADED_BANDS, LOADED_SPAN, foxInkMaterial, foxMaterial } from './fox-paint.js';
import { MARK } from './paint-fx.js';

const TAU = Math.PI * 2;
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The slash colors, by slot: slot 0 is the brother (cyan), slot 1 the sister (orange). combat.js
// FOX[slot].base, the one color per sibling. HOT is each one's pale core: LOOKS[slot].hot in
// climber.js, the eyes' glow.
export const GLOW = [0x3ff2ff, 0xff8a30];
export const HOT = [0xb4f8ff, 0xffe8b8];
export const SIBLINGS = ['Brother', 'Sister'];
// Through the film curve a saturated cyan needs about two and a half times the light the amber
// does (film() below: luminance 1.44 against 0.59), so the brother's paint blooms into a light-
// saber where the sister's stays paint. This evens them out, per design: paint, paper, neon.
const EVEN = [[0.58, 0.62, 0.85], [1, 1, 1]];
const EVEN_HOT = [[0.68, 0.72, 0.9], [1, 1, 1]];
const glowColors = (design, slot) => [film(GLOW[slot]).multiplyScalar(EVEN[slot][design]), film(HOT[slot]).multiplyScalar(EVEN_HOT[slot][design])];

export const DESIGNS = [
  { n: 1, key: 'brush', name: 'Brush blade', line: 'The edge is wet paint. Each slash leaves a stroke hanging in the air.' },
  { n: 2, key: 'lantern', name: 'Lantern blade', line: 'Paper and bamboo round a glowing ember core, like the city\'s lanterns.' },
  { n: 3, key: 'neon', name: 'Neon-vein blade', line: 'Dark steel with a neon line down the middle, like the street\'s signs.' },
];

// What a swing's trail is, per design: which part of the blade it runs from and to (0 the guard,
// 1 the tip, more is past it), how long it stays, and how much of that it holds before drying.
const TRAIL = [
  { from: 0.6, to: 1.16, life: 1.05, hold: 0.38 },
  { from: 0.36, to: 1.12, life: 0.5, hold: 0.12 },
  { from: 0.72, to: 1.18, life: 0.3, hold: 0.22 },
];

// ---- the film curve, run backwards (climber.js film(), which isn't exported) ----
// Give it the color you want on screen, get what to feed a material that ignores the light.
const FILM_EXPOSURE = 1.05;
const FILM_IN = [[2.0104, -0.7755, -0.1044], [-0.1711, 1.3243, -0.0150], [-0.0426, -0.2003, 1.2049]];
const FILM_OUT = [[0.6431, 0.3115, 0.0458], [0.0592, 0.9313, 0.0095], [0.0060, 0.0639, 0.9293]];
const filmFit = (y) => {
  const a = 1 - 0.983729 * y;
  const b = 0.0245786 - 0.432951 * y;
  const c = -0.000090537 - 0.238081 * y;
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
};
export function film(color, k = 1) {
  const t = new THREE.Color(color).multiplyScalar(k);
  const v = [t.r, t.g, t.b].map((x) => Math.max(1e-4, Math.min(0.985, x)));
  const x = FILM_OUT.map((r) => filmFit(r[0] * v[0] + r[1] * v[1] + r[2] * v[2]));
  const c = FILM_IN.map((r) => (r[0] * x[0] + r[1] * x[1] + r[2] * x[2]) * (0.6 / FILM_EXPOSURE));
  t.r = c[0]; t.g = c[1]; t.b = c[2];
  return t;
}

// ---- a small kit of painted facets, as the fox's (climber.js Soup) ----
// Every facet gets one of three hard tones from a fixed painter's light and a little of its own
// value, then the level's light falls on it a stroke at a time (fox-paint.js). g is aGlow: how
// much of the paint ignores the world's light. unwrap says which stroke layer a corner reads, and
// where, so strokes run along the blade and round the grip.
const KEY = new THREE.Vector3(0.55, 0.62, 0.3).normalize();
const tA = new THREE.Vector3();
const tB = new THREE.Vector3();
const tN = new THREE.Vector3();
const along = (span, layer) => (p) => [Math.atan2(p[0], p[1]) / TAU + 0.5, p[2] / span, layer];

class Kit {
  constructor(seed, glow = false) {
    this.glowKit = glow;
    this.pos = []; this.col = []; this.g = []; this.tone = []; this.nrm = []; this.aG = [];
    this.inkPos = [];
    this.inkF = []; // per corner: 1 if its facet is outlined
    this.seed = seed;
    this.center = [0, 0, 0];
    this.glow = 0.3;
    this.contrast = 1;
    this.jitter = 0.14;
    this.unwrap = along(0.5, LAYER.LIMB);
  }

  rnd() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  // A flat polygon, fanned from its first point. o: { flat, g, ink, aG: p => [u, v, layer, hot] }
  face(pts, color, o = {}) {
    const [a, b, c] = pts;
    tA.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    tB.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    tN.crossVectors(tA, tB);
    if (tN.lengthSq() < 1e-14) return;
    tN.normalize();
    const out = (a[0] - this.center[0]) * tN.x + (a[1] - this.center[1]) * tN.y + (a[2] - this.center[2]) * tN.z;
    // Wound to face out, because the outline draws only what faces away.
    const flip = out < 0;
    if (flip) tN.negate();
    const c0 = new THREE.Color(color ?? 0xffffff);
    if (!this.glowKit && !o.flat) {
      const k = o.contrast ?? this.contrast;
      const lit = tN.dot(KEY);
      if (lit > 0.58) c0.multiplyScalar(1 + 0.3 * k);
      else if (lit < 0.1) { c0.r *= 1 - 0.5 * k; c0.g *= 1 - 0.48 * k; c0.b *= 1 - 0.32 * k; }
      c0.multiplyScalar(1 + (this.rnd() - 0.5) * (o.jitter ?? this.jitter) * k);
    }
    const uvs = pts.map(o.unwrap ?? this.unwrap);
    // A facet that crosses an unwrap's seam: its corners stay together, the tile repeats.
    for (let k = 1; k < uvs.length; k++) {
      if (uvs[k][0] - uvs[0][0] > 0.5) uvs[k][0] -= 1;
      else if (uvs[k][0] - uvs[0][0] < -0.5) uvs[k][0] += 1;
    }
    const g = o.g ?? this.glow;
    const ink = o.ink ?? true;
    for (let i = 1; i < pts.length - 1; i++) {
      for (const k of flip ? [0, i + 1, i] : [0, i, i + 1]) {
        const p = pts[k];
        this.pos.push(p[0], p[1], p[2]);
        this.inkF.push(ink ? 1 : 0);
        if (ink) this.inkPos.push(p[0], p[1], p[2]);
        if (o.nrm) { const q = o.nrm(p, k); this.nrm.push(q[0], q[1], q[2]); } else this.nrm.push(tN.x, tN.y, tN.z);
        if (this.glowKit) {
          const q = o.aG ? o.aG(p, uvs[k], k) : [uvs[k][0], uvs[k][1], uvs[k][2], 1];
          this.aG.push(q[0], q[1], q[2], q[3]);
        } else {
          this.col.push(c0.r, c0.g, c0.b);
          this.tone.push(uvs[k][0], uvs[k][1], uvs[k][2]);
          this.g.push(g);
        }
      }
    }
  }

  // A tube along z from stations {z, rx, ry, x, y} through a closed profile of unit points [x, y].
  // color(k, i) for the band k and the column i. capA/capB close the ends. o.open: a strip.
  loft(stations, profile, color, o = {}) {
    const n = profile.length;
    const at = (s, i) => {
      const p = profile[((i % n) + n) % n];
      return [(s.x ?? 0) + p[0] * s.rx, (s.y ?? 0) + p[1] * s.ry, s.z];
    };
    // open: a strip through the profile's points, not round it and back.
    const cols = o.open ? n - 1 : n;
    for (let k = 0; k < stations.length - 1; k++) {
      const A = stations[k];
      const B = stations[k + 1];
      this.center = [((A.x ?? 0) + (B.x ?? 0)) / 2, ((A.y ?? 0) + (B.y ?? 0)) / 2, (A.z + B.z) / 2];
      for (let i = 0; i < cols; i++) {
        const c = typeof color === 'function' ? color(k, i) : color;
        // A corner's own band and column: 0 A i, 1 B i, 2 B i+1, 3 A i+1.
        const q = o.aG ? { ...o, aG: (p, uv, c4) => o.aG(p, uv, k + (c4 === 1 || c4 === 2 ? 1 : 0), i + (c4 >= 2 ? 1 : 0), profile) } : o;
        this.face([at(A, i), at(B, i), at(B, i + 1), at(A, i + 1)], c, q);
      }
    }
    for (const [s, on, dz] of [[stations[0], o.capA, 1], [stations[stations.length - 1], o.capB, -1]]) {
      if (!on || s.rx < 1e-4) continue;
      this.center = [s.x ?? 0, s.y ?? 0, s.z + dz * 0.05];
      const pts = [];
      for (let i = 0; i < n; i++) pts.push(at(s, i));
      this.face(pts, typeof color === 'function' ? color(dz > 0 ? 0 : stations.length - 2, 0) : color, o);
    }
  }

  // A round cord along a path of points, r thick, n sides. closed joins its ends.
  tube(path, r, n, color, o = {}) {
    const m = path.length;
    const closed = o.closed ?? false;
    const T = [];
    for (let j = 0; j < m; j++) {
      const a = path[closed ? (j - 1 + m) % m : Math.max(0, j - 1)];
      const b = path[closed ? (j + 1) % m : Math.min(m - 1, j + 1)];
      T.push(new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize());
    }
    // Carried along the path so the cord doesn't twist.
    let N = new THREE.Vector3(1, 0, 0);
    if (Math.abs(N.dot(T[0])) > 0.9) N.set(0, 1, 0);
    N.sub(T[0].clone().multiplyScalar(N.dot(T[0]))).normalize();
    const rings = [];
    for (let j = 0; j < m; j++) {
      if (j) {
        N.sub(T[j].clone().multiplyScalar(N.dot(T[j]))).normalize();
      }
      const Bv = new THREE.Vector3().crossVectors(T[j], N);
      const rr = typeof r === 'function' ? r(j / (m - 1)) : r;
      const ring = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const ca = Math.cos(a) * rr; const sa = Math.sin(a) * rr;
        ring.push([path[j][0] + N.x * ca + Bv.x * sa, path[j][1] + N.y * ca + Bv.y * sa, path[j][2] + N.z * ca + Bv.z * sa]);
      }
      rings.push(ring);
    }
    const segs = closed ? m : m - 1;
    for (let j = 0; j < segs; j++) {
      const A = rings[j];
      const B = rings[(j + 1) % m];
      this.center = [(path[j][0] + path[(j + 1) % m][0]) / 2, (path[j][1] + path[(j + 1) % m][1]) / 2, (path[j][2] + path[(j + 1) % m][2]) / 2];
      for (let i = 0; i < n; i++) {
        const c = typeof color === 'function' ? color(j, i) : color;
        const ring = [j, (j + 1) % m, (j + 1) % m, j];
        const nrm = (p, c4) => { const C = path[ring[c4]]; tB.set(p[0] - C[0], p[1] - C[1], p[2] - C[2]).normalize(); return [tB.x, tB.y, tB.z]; };
        const q = o.aG ? { ...o, nrm, aG: (p, uv, c4) => o.aG(p, uv, (j + (c4 === 1 || c4 === 2 ? 1 : 0)) / segs, i / n) } : { ...o, nrm };
        this.face([A[i], B[i], B[(i + 1) % n], A[(i + 1) % n]], c, q);
      }
    }
  }

  // A block, its top (+z end) scaled by top.
  block(x, y, z, sx, sy, sz, color, o = {}) {
    const X = sx / 2; const Y = sy / 2; const Z = sz / 2;
    const top = o.top ?? 1;
    const p = (a, b, c) => [x + a * X * (c > 0 ? top : 1), y + b * Y * (c > 0 ? top : 1), z + c * Z];
    this.center = [x, y, z];
    this.face([p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], color, o);
    this.face([p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)], color, o);
    this.face([p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)], color, o);
    this.face([p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], color, o);
    this.face([p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)], color, o);
    this.face([p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], color, o);
  }
}

const round = (n, turn = 0) => Array.from({ length: n }, (_, i) => { const a = ((i + turn) / n) * TAU; return [Math.sin(a), Math.cos(a)]; });
// Normals averaged over everything at the same place, for the outline to grow along and the
// paint's slash of light.
function smoothNormals(pos) {
  const key = (i) => `${Math.round(pos[i] * 4000)},${Math.round(pos[i + 1] * 4000)},${Math.round(pos[i + 2] * 4000)}`;
  const sum = new Map();
  for (let i = 0; i < pos.length; i += 9) {
    tA.set(pos[i + 3] - pos[i], pos[i + 4] - pos[i + 1], pos[i + 5] - pos[i + 2]);
    tB.set(pos[i + 6] - pos[i], pos[i + 7] - pos[i + 1], pos[i + 8] - pos[i + 2]);
    tN.crossVectors(tA, tB);
    for (const v of [i, i + 3, i + 6]) {
      const k = key(v);
      const e = sum.get(k) ?? [0, 0, 0];
      e[0] += tN.x; e[1] += tN.y; e[2] += tN.z;
      sum.set(k, e);
    }
  }
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const e = sum.get(key(i));
    const l = Math.hypot(e[0], e[1], e[2]);
    if (l > 1e-9) out.set([e[0] / l, e[1] / l, e[2] / l], i);
    else out.set([0, 0, 1], i);
  }
  return out;
}

// ---------- 1: the brush blade ----------
// A big calligraphy brush whose bristles come to a blade. Bamboo shaft with two nodes, a lacquer
// ferrule, the hanging loop a real brush has at its end. The bristles are ink-dark at the root and
// loaded with the sibling's paint from the edge and the tip, ragged where the paint soaked in.
const BRUSH_BLADE = [
  { z: 0.105, rx: 0.02, ry: 0.034 }, { z: 0.15, rx: 0.025, ry: 0.05 }, { z: 0.22, rx: 0.027, ry: 0.058 },
  { z: 0.32, rx: 0.025, ry: 0.06 }, { z: 0.42, rx: 0.021, ry: 0.056 }, { z: 0.52, rx: 0.016, ry: 0.047, y: 0.003 },
  { z: 0.6, rx: 0.011, ry: 0.035, y: 0.008 }, { z: 0.67, rx: 0.0065, ry: 0.021, y: 0.015 }, { z: 0.72, rx: 0.003, ry: 0.009, y: 0.023 },
  { z: 0.745, rx: 0.0006, ry: 0.0012, y: 0.03 },
];
const LENS = round(10);
function buildBrush(P, G, slot) {
  // The hanging loop and the end cap.
  P.glow = 0.6;
  const loop = [];
  for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; loop.push([0, Math.sin(a) * 0.02, -0.152 + Math.cos(a) * 0.024]); }
  P.tube(loop, 0.0042, 4, 0xc8352a, { closed: true, ink: false, g: 0.7 });
  P.glow = 0.45;
  P.loft([{ z: -0.134, rx: 0.011, ry: 0.011 }, { z: -0.128, rx: 0.021, ry: 0.021 }, { z: -0.112, rx: 0.023, ry: 0.023 }, { z: -0.106, rx: 0.02, ry: 0.02 }], round(6), 0x1e1a2a, { capA: true });
  // The bamboo, with its nodes.
  P.glow = 0.42;
  P.unwrap = along(0.35, LAYER.LIMB);
  const shaft = [];
  for (const [z, r, node] of [[-0.106, 0.0185, 0], [-0.05, 0.019, 0], [-0.043, 0.0225, 1], [-0.037, 0.019, 0], [0.018, 0.02, 0], [0.025, 0.0235, 1], [0.031, 0.0205, 0], [0.072, 0.021, 0]]) shaft.push({ z, rx: r, ry: r, node });
  P.loft(shaft, round(6, 0.5), (k) => (shaft[k].node || shaft[k + 1].node ? 0x8a6434 : 0xd2aa62));
  // The ferrule: red lacquer with a pale band.
  P.glow = 0.66;
  const fer = [{ z: 0.072, rx: 0.023, ry: 0.023 }, { z: 0.082, rx: 0.027, ry: 0.027 }, { z: 0.09, rx: 0.028, ry: 0.028 }, { z: 0.096, rx: 0.028, ry: 0.028 }, { z: 0.112, rx: 0.026, ry: 0.031 }];
  P.loft(fer, round(8), (k) => (k === 2 ? 0xeee2c4 : 0xd8402a));
  // The bristles under the paint, dark and wet.
  P.glow = 0.28;
  P.unwrap = along(0.45, LAYER.LIMB);
  P.loft(BRUSH_BLADE, LENS, (k) => (k < 3 ? 0x1b1a30 : 0x23223c), { capA: true });
  // The paint: a shell a hair over the bristles, from the root to the tip. How loaded each place is
  // says how much of the brush's coverage shows: all of it at the edge and the tip, the brush's
  // own ragged bands of it further in, none at the root.
  const shell = BRUSH_BLADE.slice(1).map((s) => ({ ...s, rx: s.rx * 1.08 + 0.0012, ry: s.ry * 1.05 + 0.0012 }));
  const band = LOADED_BANDS[slot % LOADED_BANDS.length];
  G.loft(shell, LENS, null, {
    ink: false,
    aG: (p, uv, k, i, prof) => {
      const q = prof[i % prof.length];
      const across = Math.acos(Math.max(-1, Math.min(1, q[1]))) / Math.PI; // 0 the edge, 1 the back
      const load = Math.max(sm(0.34, 0.68, p[2]), (1 - sm(0.05, 0.3, across)) * sm(0.16, 0.34, p[2])) * (1 - sm(0.8, 1, across) * 0.5);
      return [p[2] / 0.42, band + LOADED_SPAN * (0.05 + 0.9 * across), LAYER.LOADED, load];
    },
  });
}

// ---------- 2: the lantern blade ----------
// A paper lantern drawn out into a flat blade: four long paper panels stretched on a bamboo frame
// (a strip down the edge, a rib down the middle of each flat, a flat strip for the spine), lit from
// an ember inside, tapering into a gold pagoda finial for a point. A black lacquer cap with a gold
// rim for a guard, the cord-wrapped grip, a red tassel off the end.
const LANTERN_W = 0.05; // half the blade's width, edge to spine
const LANTERN_T = 0.0115; // half its thickness, at the ribs
// Width along the blade: out of the cap, full through the middle with a little belly, then in to the
// point, where the finial takes over.
const lanternShape = (z) => {
  const a = sm(0.082, 0.17, z);
  const b = 1 - sm(0.47, 0.715, z) * 0.84;
  return (0.62 + 0.38 * a) * b * (1 + 0.05 * Math.sin(Math.PI * sm(0.12, 0.52, z)));
};
const LANTERN_Z = [0.082, 0.1, 0.13, 0.17, 0.23, 0.3, 0.37, 0.44, 0.5, 0.55, 0.6, 0.64, 0.675, 0.7, 0.715];
// Round the cross-section, from the edge: the edge, the rib on this flat, the spine's corner.
const L_EDGE = [0, 1];
const L_RIB = [1, 0.06];
const L_SPINE = [0.58, -1];
const L_TIP_Y = 0.12; // the point sits a little toward the edge, as a blade's does
// One panel between two of those, puffed out a little between its bamboo, as paper on a frame is.
function lanternPanel(A, B, side) {
  const out = [];
  const nx = (B[1] - A[1]); const ny = -(B[0] - A[0]);
  const l = Math.hypot(nx, ny);
  for (let k = 0; k <= 3; k++) {
    const f = k / 3;
    const bulge = 0.16 * Math.sin(Math.PI * f) / l;
    out.push([side * (A[0] + (B[0] - A[0]) * f + nx * bulge), A[1] + (B[1] - A[1]) * f + ny * bulge]);
  }
  return out;
}
function buildLantern(P, G, slot) {
  void slot;
  // The tassel: a gold knot and a red bunch of cord, off the end.
  P.glow = 0.62;
  P.unwrap = along(0.2, LAYER.SCARF);
  P.loft([{ z: -0.15, rx: 0.006, ry: 0.006, y: -0.004 }, { z: -0.165, rx: 0.012, ry: 0.012, y: -0.008 }, { z: -0.175, rx: 0.0125, ry: 0.0125, y: -0.011 }, { z: -0.185, rx: 0.008, ry: 0.008, y: -0.014 }], round(6), 0xd8a848, { capB: true, ink: false });
  P.loft([{ z: -0.183, rx: 0.008, ry: 0.008, y: -0.014 }, { z: -0.2, rx: 0.017, ry: 0.016, y: -0.02 }, { z: -0.235, rx: 0.019, ry: 0.018, y: -0.03 }, { z: -0.262, rx: 0.015, ry: 0.014, y: -0.04 }], round(7), (k, i) => (i % 2 ? 0xc22c26 : 0xa82020), { capB: true });
  P.tube([[0, -0.002, -0.128], [0, -0.004, -0.142], [0, -0.006, -0.152]], 0.003, 4, 0xc22c26, { ink: false });
  // The lantern's foot for a pommel: black lacquer, a gold rim.
  P.glow = 0.5;
  P.unwrap = along(0.3, LAYER.LIMB);
  const foot = [{ z: -0.13, rx: 0.012, ry: 0.012 }, { z: -0.123, rx: 0.029, ry: 0.029 }, { z: -0.115, rx: 0.031, ry: 0.031 }, { z: -0.106, rx: 0.031, ry: 0.031 }, { z: -0.098, rx: 0.021, ry: 0.021 }];
  P.loft(foot, round(8), (k) => (k === 1 || k === 2 ? 0xd4a24c : 0x1c1722), { capA: true });
  // The grip, wrapped in red cord over black: the wrap's diamonds are the alternating bands.
  const grip = [];
  for (let z = -0.098; z <= 0.0561; z += 0.0154) grip.push({ z, rx: 0.0195, ry: 0.0195 });
  P.glow = 0.5;
  P.loft(grip, round(8, 0.5), (k, i) => ((k + i) % 2 ? 0xb22a24 : 0x2a1a1e));
  // The cap for a guard: flattened to the blade it holds.
  P.glow = 0.5;
  const cap = [{ z: 0.055, rx: 0.02, ry: 0.024 }, { z: 0.061, rx: 0.034, ry: 0.062 }, { z: 0.067, rx: 0.037, ry: 0.068 }, { z: 0.074, rx: 0.037, ry: 0.068 }, { z: 0.08, rx: 0.026, ry: 0.054 }, { z: 0.09, rx: 0.017, ry: 0.04 }];
  P.loft(cap, round(8), (k) => (k === 2 ? 0xd8a64e : 0x1c1722), { capA: true });
  // The blade's stations: how wide and thick, and the point drawn toward the edge.
  const st = LANTERN_Z.map((z) => {
    const w = lanternShape(z);
    return { z, rx: LANTERN_T * Math.max(0.35, w), ry: LANTERN_W * w, y: LANTERN_W * L_TIP_Y * sm(0.5, 0.715, z) };
  });
  // The paper: four long panels, one draw of their own, lit from inside (see the glow shader). Each
  // says where across it a corner is (0 at one bamboo, 1 at the other) and how far along the blade.
  const panels = [[L_EDGE, L_RIB, 1], [L_RIB, L_SPINE, 1], [L_EDGE, L_RIB, -1], [L_RIB, L_SPINE, -1]];
  for (const [A, B, side] of panels) {
    const prof = lanternPanel(A, B, side);
    G.loft(st, prof, null, { open: true, ink: true, aG: (p, uv, k, i) => [(p[2] - 0.082) / 0.21, i / 3, LAYER.SCARF, p[2]] });
  }
  // The bamboo: a strip down the edge and a rib down each flat, stood proud of the paper, and the
  // spine a flat strip. Dark, so the panels read as lit between them.
  P.glow = 0.4;
  P.unwrap = along(0.25, LAYER.LIMB);
  const at = (q, s, side = 1) => [side * q[0] * s.rx, (s.y ?? 0) + q[1] * s.ry, s.z];
  P.tube(st.map((s) => at([0, 1.04], s)), (t) => 0.0034 * (1 - 0.45 * sm(0.75, 1, t)), 4, 0x3a2618, { ink: false });
  for (const side of [-1, 1]) P.tube(st.map((s) => at([1.06, L_RIB[1]], s, side)), (t) => 0.0028 * (1 - 0.4 * sm(0.75, 1, t)), 4, 0x4a3220, { ink: false });
  P.loft(st.map((s) => ({ ...s, rx: s.rx * 1.02, ry: s.ry * 1.02 })), [[L_SPINE[0], L_SPINE[1]], [-L_SPINE[0], L_SPINE[1]]], 0x3a2618, { open: true });
  // The finial: a black lacquer collar where the paper ends, and a gold point like the top of a
  // pagoda, a bead and a spire, flattened to the blade.
  const e = st[st.length - 1];
  P.glow = 0.55;
  P.loft([{ z: 0.708, rx: e.rx * 1.25, ry: e.ry * 1.18, y: e.y }, { z: 0.716, rx: e.rx * 1.45, ry: e.ry * 1.36, y: e.y }, { z: 0.726, rx: 0.0085, ry: 0.012, y: e.y }, { z: 0.731, rx: 0.006, ry: 0.0085, y: e.y }], round(6), 0x1c1722, { capA: true });
  P.glow = 0.6;
  P.loft([{ z: 0.731, rx: 0.0065, ry: 0.0085, y: e.y }, { z: 0.738, rx: 0.0095, ry: 0.0125, y: e.y }, { z: 0.746, rx: 0.0062, ry: 0.0085, y: e.y }, { z: 0.752, rx: 0.0055, ry: 0.0085, y: e.y }, { z: 0.79, rx: 0.0022, ry: 0.0042, y: e.y }, { z: 0.808, rx: 0.0004, ry: 0.0006, y: e.y }], round(6), 0xe0b050, { ink: false });
}

// ---------- 3: the neon-vein blade ----------
// Chunky blued steel, single-edged, a clipped point. A neon tube rides the ridge of each flat,
// up to near the point and back in a hairpin, the way a sign's tube runs doubled. The guard is a
// sign's bracket with two marquee bulbs, the grip has a cable wound round it, and the pommel is the
// tube's electrode, with its own little glow.
const NEON_W = 0.043;
const NEON_T = 0.012;
// Round from the edge: a thin pale bevel, a shoulder, the flat the tube rides, the spine.
const EDGE = [[0, 1], [0.62, 0.72], [1, 0.32], [1, -0.6], [0.6, -1], [-0.6, -1], [-1, -0.6], [-1, 0.32], [-0.62, 0.72]];
const NEON_BLADE = [
  { z: 0.082, rx: NEON_T * 0.9, ry: NEON_W * 0.88 }, { z: 0.1, rx: NEON_T, ry: NEON_W }, { z: 0.36, rx: NEON_T, ry: NEON_W },
  { z: 0.6, rx: NEON_T * 0.96, ry: NEON_W }, { z: 0.665, rx: NEON_T * 0.85, ry: NEON_W * 0.8, y: -NEON_W * 0.2 },
  { z: 0.715, rx: NEON_T * 0.55, ry: NEON_W * 0.42, y: -NEON_W * 0.56 }, { z: 0.748, rx: NEON_T * 0.15, ry: NEON_W * 0.06, y: -NEON_W * 0.92 },
];
function buildNeon(P, G, slot) {
  void slot;
  // The electrode: an iron cap, and the bead of light it ends in.
  P.glow = 0.36;
  P.unwrap = along(0.3, LAYER.LIMB);
  P.loft([{ z: -0.132, rx: 0.011, ry: 0.011 }, { z: -0.126, rx: 0.022, ry: 0.022 }, { z: -0.108, rx: 0.0245, ry: 0.0245 }, { z: -0.1, rx: 0.02, ry: 0.02 }], round(8), (k) => (k === 1 ? 0x7c84a0 : 0x353a50), { capA: true });
  G.loft([{ z: -0.147, rx: 0.0005, ry: 0.0005 }, { z: -0.144, rx: 0.008, ry: 0.008 }, { z: -0.137, rx: 0.0105, ry: 0.0105 }, { z: -0.13, rx: 0.008, ry: 0.008 }], round(6), null, { ink: false, aG: () => [0.5, 0.5, LAYER.LIMB, 1] });
  // The grip, and a pale cable wound round it.
  P.glow = 0.3;
  P.loft([{ z: -0.1, rx: 0.019, ry: 0.019 }, { z: 0.052, rx: 0.0195, ry: 0.0195 }], round(6), 0x1b1d2a);
  const helix = [];
  for (let j = 0; j <= 40; j++) { const t = j / 40; const a = t * 5 * TAU; helix.push([Math.sin(a) * 0.0205, Math.cos(a) * 0.0205, -0.094 + t * 0.14]); }
  P.glow = 0.5;
  P.tube(helix, 0.0032, 3, 0x8e96b0, { ink: false });
  // The bracket for a guard, its rivets, and a bulb at each end.
  P.glow = 0.34;
  P.block(0, -0.004, 0.066, 0.05, 0.142, 0.028, 0x2b2e3e);
  P.glow = 0.6;
  for (const y of [-0.044, 0.044]) for (const x of [-0.026, 0.026]) P.block(x, y, 0.066, 0.006, 0.012, 0.012, 0xccc4b2, { ink: false });
  for (const y of [-0.084, 0.076]) G.loft([{ z: 0.052, rx: 0.0005, ry: 0.0005, y }, { z: 0.056, rx: 0.009, ry: 0.009, y }, { z: 0.066, rx: 0.011, ry: 0.011, y }, { z: 0.076, rx: 0.009, ry: 0.009, y }, { z: 0.08, rx: 0.0005, ry: 0.0005, y }], round(6), null, { ink: false, aG: () => [0.5, 0.5, LAYER.LIMB, 1] });
  // The blade: blued steel, the edge's bevel pale, the spine darker. Mostly its own pigment, so
  // it stays dark steel under a bright sky instead of going to the level's pale.
  P.glow = 0.84;
  P.unwrap = along(0.5, LAYER.LIMB);
  P.loft(NEON_BLADE, EDGE, (k, i) => (i === 0 || i === 8 ? 0xa4b0d2 : i === 1 || i === 7 ? 0x323a5c : i === 2 || i === 6 ? 0x1d2236 : 0x10121e), { capA: true });
  // The tube on each flat: on the ridge, up near the point, and back in a hairpin.
  const yc = -0.14 * NEON_W;
  const gap = 0.0085;
  const r = 0.0052;
  for (const side of [-1, 1]) {
    const path = [];
    const x = side * (NEON_T + r * 0.45);
    for (let z = 0.075; z < 0.585; z += 0.03) path.push([x, yc + gap, z]);
    for (let j = 0; j <= 8; j++) { const a = (j / 8) * Math.PI; path.push([x, yc + Math.cos(a) * gap, 0.585 + Math.sin(a) * gap * 1.4]); }
    for (let z = 0.57; z > 0.3; z -= 0.03) path.push([x, yc - gap, z]);
    path.push([x, yc - gap, 0.29]);
    G.tube(path, (t) => r * (t > 0.97 ? 0.7 : 1), 6, null, { ink: false, aG: (p, uv, t) => [t * 3, 0.5, LAYER.LIMB, 1] });
  }
}

const BUILD = [buildBrush, buildLantern, buildNeon];

// ---------- materials ----------
// The glow: pure pigment, a little over the top so the bloom takes it, and painted, so it stays
// paint where bloom is off. uI is how lit it is: 1 at rest, more through a swing. One program for
// all three styles.
function glowMaterial(design, slot) {
  return new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      uTone: FOX.tone,
      uC: { value: glowColors(design, slot)[0] },
      uHot: { value: glowColors(design, slot)[1] },
      uI: { value: 1 },
      uT: { value: 0 },
      uStyle: { value: design },
    },
    vertexShader: `
      attribute vec4 aG;varying vec4 vG;varying vec3 vN,vV;
      void main(){
        vG=aG;
        vec4 mv=modelViewMatrix*vec4(position,1.);
        vV=-mv.xyz;vN=normalize(normalMatrix*normal);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform mediump sampler2DArray uTone;uniform vec3 uC,uHot;uniform float uI,uT,uStyle;
      varying vec4 vG;varying vec3 vN,vV;
      void main(){
        vec4 s=texture(uTone,vG.xyz);
        float facing=abs(dot(normalize(vN),normalize(vV)));
        vec3 c;
        if(uStyle<.5){
          // Wet paint: the loaded brush's own coverage says where it soaked in. Dark and wet at its
          // edge, the ridges catching the light.
          float load=vG.w;
          float cov=load+(s.a-.62)*.55+(s.g-.5)*.6+(s.r-.5)*.4;
          if(cov<.5)discard;
          float val=clamp(1.+(s.r-.56)*1.35+(s.g-.5)*1.25,.2,1.15);
          c=uC*val;
          c=mix(c,uHot,smoothstep(.62,.9,s.g)*smoothstep(.6,1.,load)*.5);
          c=mix(vec3(.006,.005,.016),c,smoothstep(.5,.6,cov));
          c*=mix(.82,1.,facing);
        }else if(uStyle<1.5){
          // Paper lit from inside: each long panel brightest down its middle and dark along the
          // bamboo it's stretched on, the paper's fibres in it, the ember strongest low on the
          // blade and dimmer toward the point. It breathes, a little, in how much light it gives.
          float across=vG.y;
          float z=vG.w;
          float glow=pow(sin(3.1416*clamp(across,0.,1.)),.5);
          float core=smoothstep(.09,.22,z)*(1.-smoothstep(.42,.7,z)*.6);
          float breathe=.94+.06*sin(uT*5.3+z*21.)*sin(uT*3.1);
          float k=glow*(.55+.45*core)*breathe*(.86+(s.r-.5)*.5+(s.g-.5)*.4);
          c=mix(uC*.16,uC*.95,smoothstep(.0,.55,k));
          c=mix(c,uHot*1.2,smoothstep(.6,1.,k)*core);
          c*=mix(.78,1.,facing);
        }else{
          // A neon tube: white-hot where it faces you, its own color round the sides.
          c=mix(uC*1.08,uHot*1.55,smoothstep(.3,.85,facing));
          c*=.94+.12*(s.r-.5);
        }
        gl_FragColor=vec4(c*uI,1.);
      }`,
  });
}

// ---------- a sword ----------
const SMEAR0 = { value: new THREE.Vector3() };
const STILL = { value: new THREE.Vector2() };
const KEY_UP = { value: new THREE.Vector3(0, 1, 0) };

function geometryFrom(kit) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(kit.pos);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (kit.glowKit) {
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(kit.nrm), 3));
    g.setAttribute('aG', new THREE.BufferAttribute(new Float32Array(kit.aG), 4));
  } else {
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(kit.col), 3));
    g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(kit.g), 1));
    g.setAttribute('aTone', new THREE.BufferAttribute(new Float32Array(kit.tone), 3));
    g.setAttribute('aN', new THREE.BufferAttribute(smoothNormals(pos), 3));
  }
  g.computeBoundingSphere();
  return g;
}

// design: 0, 1, 2. slot: 0 brother, 1 sister. boil, key: the holder's (climber.boilU, keyU), so the
// sword's strokes are redrawn with the fox's drawings and take the same slash of nearby light.
// rim: the view's rim uniform, as the view gives a player.
export function makeSword(design, slot, { boil = STILL, key = KEY_UP, rim = null } = {}) {
  const P = new Kit(101 + design * 17 + slot * 5);
  const G = new Kit(7, true);
  BUILD[design](P, G, slot);
  const paintGeom = geometryFrom(P);
  const glowGeom = geometryFrom(G);
  const inkGeom = new THREE.BufferGeometry();
  const inkPos = new Float32Array([...P.inkPos, ...G.inkPos]);
  inkGeom.setAttribute('position', new THREE.BufferAttribute(inkPos, 3));
  inkGeom.setAttribute('aN', new THREE.BufferAttribute(smoothNormals(inkPos), 3));
  inkGeom.computeBoundingSphere();

  const root = new THREE.Group();
  root.name = `sword-${DESIGNS[design].key}-${slot}`;
  const paintMat = foxMaterial(boil, SMEAR0, key);
  if (rim) {
    paintMat.onBeforeCompile = (sh) => {
      sh.uniforms.uRim = rim;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', 'uniform vec3 uRim;\n#include <common>')
        .replace('#include <opaque_fragment>', 'outgoingLight+=uRim*pow(1.-abs(dot(normalize(vViewPosition),normal)),2.);\n#include <opaque_fragment>');
    };
  }
  const paint = new THREE.Mesh(paintGeom, paintMat);
  const ink = new THREE.Mesh(inkGeom, foxInkMaterial(boil, SMEAR0));
  const glowMat = glowMaterial(design, slot);
  const glow = new THREE.Mesh(glowGeom, glowMat);
  for (const m of [paint, ink, glow]) { m.frustumCulled = false; root.add(m); }
  // Where the blade starts and ends, in sword space, for the trail.
  const zBase = design === 0 ? 0.11 : design === 1 ? 0.09 : 0.085;
  const zTip = design === 0 ? 0.745 : design === 1 ? 0.808 : 0.748;
  const yTip = design === 0 ? 0.03 : design === 2 ? -NEON_W * 0.92 : LANTERN_W * L_TIP_Y;
  const tris = (paintGeom.attributes.position.count + glowGeom.attributes.position.count + inkGeom.attributes.position.count) / 3;
  // All of it, in sword space: for a lens that wants the whole sword in the frame.
  paintGeom.computeBoundingBox();
  glowGeom.computeBoundingBox();
  const box = paintGeom.boundingBox.clone().union(glowGeom.boundingBox);
  const sword = {
    design, slot, root, paint, ink, glow, glowMat,
    trail: TRAIL[design],
    box,
    base: new THREE.Vector3(0, 0, zBase),
    tip: new THREE.Vector3(0, yTip, zTip),
    draws: 3,
    tris,
    parts: { paint: paintGeom.attributes.position.count / 3, ink: inkGeom.attributes.position.count / 3, glow: glowGeom.attributes.position.count / 3 },
    // A point on the blade, 0 the guard and 1 the tip, in the world.
    at(f, out) {
      out.lerpVectors(this.base, this.tip, f);
      return this.root.localToWorld(out);
    },
    // lit: 0 at rest, 1 at the height of a swing. move: the blow, for how the wrist turns.
    update(t, lit, move = 'slash') {
      const U = glowMat.uniforms;
      U.uT.value = t;
      const rest = design === 0 ? 0.7 : design === 1 ? 0.88 : 1 + 0.03 * Math.sin(t * 47) * Math.sin(t * 13);
      U.uI.value = rest + lit * (design === 0 ? 0.55 : design === 1 ? 0.6 : 0.5);
      // The wrist: held low and forward at rest, and turned for the blow (WRIST).
      const w = WRIST[move] ?? WRIST.slash;
      const k = Math.min(1, lit * 2);
      this.root.rotation.x = GRIP.pitch + (w.pitch - GRIP.pitch) * k;
      this.root.rotation.y = GRIP.yaw + (w.yaw - GRIP.yaw) * k;
    },
  };
  return sword;
}

// ---------- in the hand ----------
// Where a sword sits in a climber's knife hand (armL), and how it's angled at rest: forward and a
// little out from the body.
export const GRIP = { x: 0, y: -0.47, z: 0.0, pitch: 0.16, yaw: 0.32, roll: 0 };
// How the wrist turns the blade for each blow, at its height. The fox's blows were drawn for a
// short knife; a blade a metre long goes where the wrist points it.
//   slash  turned into the line of the forearm, so the blade carries the arm's whole arc: from
//          behind the head, round the knife side, across the front to low on the far side.
//   cross  the backhand, redrawn for the sword (climber.js ATTACKS.cross): over the right
//          shoulder, across the front at the hip and out to the left. The blade in the line of
//          the forearm again, turned the other way round it, so the cross is the slash's mirror.
//          (Drawn for the knife, the arm finished flung back at head height, and the lab held the
//          blade across the forearm, pitch -0.5 and yaw -0.6, to keep it out of the way.)
// The wrist turns as the arm draws back, and is there by the top of the wind-up, so a blow's
// trail starts where the blade was last seen.
export const WRIST = {
  slash: { pitch: 0.95, yaw: 0.32 },
  cross: { pitch: 0.95, yaw: -0.32 },
};
export function holdSword(climber, sword) {
  const r = sword.root;
  r.position.set(GRIP.x, GRIP.y, GRIP.z);
  r.rotation.set(GRIP.pitch, GRIP.yaw, GRIP.roll);
  climber.armL.add(r);
}

// The fox's own bone knife is baked into the arm. With a sword in that hand it goes: its two
// facets fold to nothing in this climber's copy of the mesh. Nothing else about the fox changes.
export function hideKnife(climber) {
  const g = climber.geom;
  const pos = g.attributes.position.array;
  const skin = g.attributes.skinIndex.array;
  let n = 0;
  for (let i = 0; i < pos.length / 3; i += 3) {
    if (skin[i * 4] !== 2) continue;
    if (Math.max(pos[i * 3 + 2], pos[i * 3 + 5], pos[i * 3 + 8]) < 0.3) continue;
    for (let k = 1; k < 3; k++) { pos[(i + k) * 3] = pos[i * 3]; pos[(i + k) * 3 + 1] = pos[i * 3 + 1]; pos[(i + k) * 3 + 2] = pos[i * 3 + 2]; }
    n += 1;
  }
  g.attributes.position.needsUpdate = true;
  return n;
}

// ---------- the trail ----------
// The swing's mark in the air, in world space, rebuilt each frame it shows. The fox is drawn on
// twos, so from one drawing of a blow to the next its arm turns a long way round the shoulder:
// more than a right angle at the first. Each drawing is a sample of where the shoulder is, how the
// arm is turned and where the blade sits in the hand; between samples the arm's turn is swept round
// the shoulder, so the trail is the whole arc the blade cut, from the top of the wind-up to where it
// lands and on into the follow-through. One draw while it shows.
const SAMPLES = 40;
const PAIRS = 360; // points along the trail, at most
const VERTS = PAIRS * 2;
const STEP = 0.045; // how far the arm turns, in radians, between points along the trail
const tS = new THREE.Vector3();
const tI = new THREE.Vector3();
const tO = new THREE.Vector3();
const tQ = new THREE.Quaternion();
const tQi = new THREE.Quaternion();
const dA = new THREE.Vector3();
const dB = new THREE.Vector3();
const dT = new THREE.Vector3();
const tQr = new THREE.Quaternion();

// A drawing of the blow: the clock, the shoulder, the arm's turn in the world, the blade's two
// points in the arm's own frame (li, lo), and the same two in the world (i, o).
function sample(t, sh, q, li, lo) {
  const s = { t, sh: sh.clone(), q: q.clone(), li: li.clone(), lo: lo.clone() };
  s.i = li.clone().applyQuaternion(q).add(sh);
  s.o = lo.clone().applyQuaternion(q).add(sh);
  return s;
}

export class SwordTrail {
  constructor(scene, marksTex) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(VERTS * 3);
    this.aT = new Float32Array(VERTS * 4);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aT', new THREE.BufferAttribute(this.aT, 4).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let i = 0; i < VERTS / 2 - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    g.setIndex(idx);
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      uniforms: {
        uTone: FOX.tone, uMarks: { value: marksTex }, uStyle: { value: 0 }, uC: { value: new THREE.Color() }, uHot: { value: new THREE.Color() },
        uBand: { value: LOADED_BANDS[0] }, uFlick: { value: 1 }, uHold: { value: 0.4 },
      },
      vertexShader: `
        attribute vec4 aT;varying vec4 vT;varying float vNear;
        void main(){
          vT=aT;
          vec4 mv=viewMatrix*vec4(position,1.);
          vNear=smoothstep(.8,2.6,-mv.z);
          gl_Position=projectionMatrix*mv;
        }`,
      // aT: x how far along the arc in metres, y across it (0 the inner edge, 1 the outer),
      // z its age (0 new, 1 gone), w where along it from the oldest (0) to the newest (1).
      fragmentShader: `
        uniform mediump sampler2DArray uTone;uniform sampler2D uMarks;uniform vec3 uC,uHot;uniform float uStyle,uBand,uFlick,uHold;
        varying vec4 vT;varying float vNear;
        void main(){
          float u=vT.x,v=vT.y,age=vT.z,w=vT.w;
          // Thin at the tail, the brush lifting off; full at the blade.
          float body=smoothstep(0.,.32,w)*(1.-smoothstep(.985,1.,w)*.3);
          float dryAge=smoothstep(uHold,1.,age);
          vec3 c;float a;
          if(uStyle<.5){
            // One stroke of a loaded brush through the air, solid while it's wet, then dry a hair at a time.
            float across=(v-.5)/max(body,.05)+.5;
            if(across<0.||across>1.)discard;
            vec4 s=texture(uTone,vec3(u*.42,uBand+${LOADED_SPAN}*(.04+.92*across),${LAYER.LOADED}.));
            float dry=mix(.24,1.02,dryAge)+(1.-body)*.25;
            if(s.a<dry)discard;
            // Paint, not light: it stays at about the color asked for, so the bloom leaves it alone.
            float val=clamp(1.+(s.r-.56)*1.35+(s.g-.5)*1.25,.16,1.12);
            c=uC*val*.8;
            c=mix(c,uHot*.85,smoothstep(.72,.95,s.g)*.4*(1.-dryAge));
            c=mix(vec3(.005,.005,.014),c,smoothstep(dry,dry+.18,s.a));
            a=1.;
          }else{
            // The swipe of hairs from the paint atlas, as a blow's (combat.js).
            vec4 s=texture2D(uMarks,vec2(fract(u*.33)*.96+.02,.752+v*.246));
            float hair=s.r/max(s.a,.05);
            float load=body*(1.-dryAge);
            if(uStyle<1.5){
              // Lantern light: warm paper glow, brightest toward the blade's edge, embers in it.
              float dry=(1.-load)*1.02;
              float m=s.a*smoothstep(dry-.04,dry+.14,hair)*smoothstep(0.,.1,v)*(1.-smoothstep(.93,1.,v));
              if(m<.03)discard;
              c=mix(uC*(.5+.45*(s.g-.5)),uHot*.92,smoothstep(.5,.97,v)*(.4+.5*hair));
              c=mix(c,uHot,s.b*.5);
              a=m*.8;
            }else{
              // Neon: a white-hot line along the outer edge, its own color round it, and it
              // flickers off on twos as it goes.
              float core=smoothstep(.72,.8,v)*(1.-smoothstep(.9,.96,v));
              float halo=smoothstep(.2,.86,v)*(1.-smoothstep(.97,1.,v));
              float m=max(core*(.8+.2*hair),halo*.6*s.a*smoothstep(.2,.6,hair))*load*uFlick;
              if(m<.03)discard;
              c=mix(uC*1.05,uHot*1.6,core);
              a=m;
            }
          }
          gl_FragColor=vec4(c,a*vNear);
        }`,
    });
    const m = new THREE.Mesh(g, this.mat);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.renderOrder = 6;
    m.visible = false;
    scene.add(m);
    this.mesh = m;
    this.geom = g;
    this.s = []; // see sample()
    this.held = { on: false, sh: new THREE.Vector3(), q: new THREE.Quaternion() };
    this.axis = null; // which way round the shoulder this swing goes
    this.style = 0;
    this.life = 1;
    this.warm = 3; // the first frames draw an empty strip, so the program compiles at load
  }

  // A new swing, by a sword. Anything left of the last one goes.
  begin(sword) {
    this.style = sword.design;
    this.cfg = sword.trail;
    this.life = sword.trail.life;
    const U = this.mat.uniforms;
    U.uStyle.value = sword.design;
    const [c, hot] = glowColors(sword.design, sword.slot);
    U.uC.value.copy(c);
    U.uHot.value.copy(hot);
    U.uBand.value = LOADED_BANDS[(sword.slot + 1) % LOADED_BANDS.length];
    U.uHold.value = sword.trail.hold;
    this.s.length = 0;
    this.held.on = false;
    this.axis = null;
  }

  // Where the arm is through the wind-up. None of it is drawn, but the trail starts from the last of
  // it: the top of the wind-up, where the cut begins.
  hold(sword) {
    const arm = sword.root.parent;
    arm.getWorldPosition(this.held.sh);
    arm.getWorldQuaternion(this.held.q);
    this.held.on = true;
  }

  // Where the blade is now, through the blow and the follow-through. t: the clock.
  record(t, sword) {
    const c = this.cfg ?? sword.trail;
    const S = this.s;
    const arm = sword.root.parent;
    arm.getWorldPosition(tS);
    arm.getWorldQuaternion(tQ);
    tQi.copy(tQ).invert();
    sword.at(c.from, tI);
    sword.at(c.to, tO);
    // Where the blade sits in the hand, in the arm's own frame.
    dA.subVectors(tI, tS).applyQuaternion(tQi);
    dB.subVectors(tO, tS).applyQuaternion(tQi);
    // The first drawing of the blow: the trail starts at the top of the wind-up, the blade held there
    // as the blow holds it, so the wrist turning into the blow isn't part of the mark.
    if (!S.length && this.held.on) S.push(sample(t - 1 / 60, this.held.sh, this.held.q, dA, dB));
    const last = S[S.length - 1];
    // Held drawings and a spring's last few millimetres aren't new places for the blade.
    if (last && last.o.distanceToSquared(tO) < 2.5e-4) { last.t = t; return; }
    if (last) {
      // Which way the arm turned since the last place kept: the axis of that turn, in the world. The
      // swing's first move says which way this swing turns. A drawing swings past its pose and
      // settles back, which turns the arm the other way round; going back over the arc isn't the
      // cut, so it's skipped, and the next drawing is measured from the last place kept, so the cut
      // carries on as soon as the arm does.
      tQr.copy(last.q).invert().premultiply(tQ);
      if (tQr.w < 0) { tQr.x = -tQr.x; tQr.y = -tQr.y; tQr.z = -tQr.z; tQr.w = -tQr.w; }
      dT.set(tQr.x, tQr.y, tQr.z);
      if (!this.axis) { if (dT.lengthSq() > 1e-8) this.axis = dT.clone().normalize(); } else if (dT.dot(this.axis) < 0) return;
    }
    if (S.length >= SAMPLES) S.shift();
    S.push(sample(t, tS, tQ, dA, dB));
  }

  // The newest place on the trail's outer edge, in the world, or null.
  head() {
    return this.s.length ? this.s[this.s.length - 1].o : null;
  }

  update(now) {
    const m = this.mesh;
    const S = this.s;
    const P = this.pos;
    const A = this.aT;
    let v = 0;
    let alive = S.length === 1 && now - S[0].t < this.life;
    if (S.length > 1) {
      // How many points each stretch between drawings gets: one every few degrees of the arm's turn,
      // so a quarter turn between two drawings is still a round arc.
      const steps = this.steps ??= [];
      let want = 0;
      for (let j = 0; j < S.length - 1; j++) {
        steps[j] = Math.max(2, Math.ceil(S[j].q.angleTo(S[j + 1].q) / STEP));
        want += steps[j];
      }
      const fit = want + 1 > PAIRS ? (PAIRS - 1) / want : 1;
      let u = 0;
      for (let j = 0; j < S.length - 1; j++) {
        const a = S[j];
        const b = S[j + 1];
        const n = Math.max(1, Math.floor(steps[j] * fit));
        const end = j === S.length - 2 ? n + 1 : n;
        for (let k = 0; k < end && v + 2 <= VERTS; k++) {
          const f = k / n;
          // The arm turned round the shoulder, the shoulder carried round with the body, and the
          // blade where it sits in the hand.
          tQ.slerpQuaternions(a.q, b.q, f);
          tS.lerpVectors(a.sh, b.sh, f);
          tI.lerpVectors(a.li, b.li, f).applyQuaternion(tQ).add(tS);
          tO.lerpVectors(a.lo, b.lo, f).applyQuaternion(tQ).add(tS);
          if (v) u += dA.distanceTo(tO);
          dA.copy(tO);
          const age = Math.min(1, Math.max(0, (now - (a.t + (b.t - a.t) * f)) / this.life));
          if (age < 1) alive = true;
          P[v * 3] = tI.x; P[v * 3 + 1] = tI.y; P[v * 3 + 2] = tI.z;
          P[v * 3 + 3] = tO.x; P[v * 3 + 4] = tO.y; P[v * 3 + 5] = tO.z;
          A[v * 4] = u; A[v * 4 + 1] = 0; A[v * 4 + 2] = age;
          A[v * 4 + 4] = u; A[v * 4 + 5] = 1; A[v * 4 + 6] = age;
          v += 2;
        }
      }
      // Where along it, from the oldest end (0) to the newest (1), by length.
      for (let k = 0; k < v; k++) A[k * 4 + 3] = u > 0 ? A[k * 4] / u : 1;
    }
    if (!alive) { S.length = 0; v = 0; }
    // The neon trail goes out on twos, the way a sign's tube does.
    this.mat.uniforms.uFlick.value = this.style === 2 && S.length ? (Math.floor(now * 30) % 3 === 2 ? 0.35 : 1) : 1;
    if (this.warm > 0) {
      this.warm -= 1;
      if (!v) { m.visible = true; this.geom.setDrawRange(0, 0); return; }
    }
    m.visible = v > 2;
    if (!m.visible) return;
    this.geom.setDrawRange(0, (v / 2 - 1) * 6);
    this.geom.attributes.position.needsUpdate = true;
    this.geom.attributes.aT.needsUpdate = true;
  }
}

// ---------- impacts ----------
// What a blow that lands throws, in the game's own paint marks. fx is anything with the view's
// spark, burst, ring, shard and puff (view.js). dx, dz: which way the blow was going.
const flick = [];
const GLOW_C = GLOW.map((c) => new THREE.Color(c));
const LAMP = new THREE.Color();
const SMOKE = new THREE.Color();
export function swordImpact(fx, sword, x, y, z, dx = 0, dz = 1, now = 0) {
  const c = GLOW[sword.slot];
  const hot = HOT[sword.slot];
  if (sword.design === 0) {
    // A slap of wet paint: the comic star in the sibling's color, a spatter that hangs, and
    // drops flung on with the swing that fall.
    fx.burst(x, y, z, 1.25, c, 0.2);
    fx.spark(x, y, z, c, 2.4, 0.55, MARK.FLECK + 3);
    for (let i = 0; i < 9; i++) {
      const a = (Math.random() - 0.5) * 2.2;
      const sp = 4 + Math.random() * 6;
      const ca = Math.cos(a); const sa = Math.sin(a);
      fx.shard(x, y, z, (dx * ca - dz * sa) * sp, 1 + Math.random() * 4, (dz * ca + dx * sa) * sp, 0.06, 0.06, 0.16 + Math.random() * 0.12, c, 1, 0.55 + Math.random() * 0.3, 18);
    }
  } else if (sword.design === 1) {
    // The lantern's light let out: a lamp's rings flash in the sibling's color, a small pale heart
    // in them, a ring goes out, embers rise, and a little smoke of the same color, dark.
    fx.spark(x, y, z, LAMP.copy(GLOW_C[sword.slot]).multiplyScalar(1.6), 2.2, 0.32, MARK.LAMP);
    fx.spark(x, y, z, hot, 0.75, 0.2, MARK.FLARE);
    fx.ring(x, y, z, 0.8, c, 0.3);
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * TAU;
      const sp = 1.5 + Math.random() * 3.5;
      fx.shard(x, y, z, Math.sin(a) * sp + dx * 2, 1.5 + Math.random() * 3, Math.cos(a) * sp + dz * 2, 0.035, 0.035, 0.05, i % 5 ? c : hot, 1.3, 0.7 + Math.random() * 0.5, -3.5);
    }
    fx.puff(x, y + 0.25, z, 0.7, SMOKE.copy(GLOW_C[sword.slot]).multiplyScalar(0.3), 0.45);
  } else {
    // A short in the sign: a white-hot comic star, then its color, then white again, on twos,
    // and thin sparks thrown hard.
    fx.burst(x, y, z, 1.05, hot, 0.07);
    flick.push({ at: now + 2 / 60, fn: () => fx.burst(x, y, z, 1.2, c, 0.08) }, { at: now + 4 / 60, fn: () => fx.burst(x, y, z, 0.85, hot, 0.06) });
    fx.ring(x, y, z, 0.5, c, 0.16);
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * TAU;
      const sp = 9 + Math.random() * 7;
      fx.shard(x, y, z, Math.sin(a) * sp, (Math.random() - 0.3) * sp, Math.cos(a) * sp, 0.012, 0.012, 0.26, i % 2 ? hot : c, 1, 0.16 + Math.random() * 0.1, 8);
    }
  }
}

// Runs the impacts' later frames. Call once a frame with the same clock as swordImpact's now.
export function swordImpactsTick(now) {
  for (let i = flick.length - 1; i >= 0; i--) {
    if (now >= flick[i].at) { flick[i].fn(); flick.splice(i, 1); }
  }
}

// ---------- the Lantern blade in the game ----------
// In the game the sword isn't a mesh of its own. Its facets go into the fox's figure (climber.js), on
// a bone of their own as the slingshot's are, so it's in the fox's one draw and its one outline and
// costs no draws. The paper is the fox's paint too: pure pigment, each corner colored the way the
// glow shader lights it at rest, bright down a panel's middle, dark at the bamboo, the ember's heat
// low on the blade. LIT_FLAG on its aGlow lets the fox's material turn it up through a swing.
// Returns two soups in climber.js's format: what's outlined, and what isn't (the cords, the bamboo,
// the spire), which goes last so the outline's draw can leave it off.
export const LANTERN = { base: 0.09, tip: 0.808, tipY: LANTERN_W * L_TIP_Y, rest: 0.88 };
const PAPER_G = 0.985; // its glow under the flag: the brush shows a little, the level's light hardly
export function lanternSoups(slot) {
  const P = new Kit(101 + 17 + slot * 5);
  const G = new Kit(7, true);
  buildLantern(P, G, slot);
  const [uC, uHot] = glowColors(1, slot);
  const soup = () => ({ pos: [], col: [], glow: [], tone: [], skin: [] });
  const out = [soup(), soup()];
  const c = new THREE.Color();
  const put = (s, kit, i, r, g, b, glow, t0, t1, t2) => {
    s.pos.push(kit.pos[i * 3], kit.pos[i * 3 + 1], kit.pos[i * 3 + 2]);
    s.col.push(r, g, b);
    s.glow.push(glow);
    s.tone.push(t0, t1, t2);
    s.skin.push(0, 0);
  };
  for (let i = 0; i < P.pos.length / 3; i++) {
    put(out[P.inkF[i] ? 0 : 1], P, i, P.col[i * 3], P.col[i * 3 + 1], P.col[i * 3 + 2], P.g[i], P.tone[i * 3], P.tone[i * 3 + 1], P.tone[i * 3 + 2]);
  }
  for (let i = 0; i < G.pos.length / 3; i++) {
    // As glowMaterial's paper, with the paper's fibres left to the fox's brush and the breath to
    // uFoxLit: across (0 at one bamboo, 1 at the other) and z, how far along the blade.
    const across = G.aG[i * 4 + 1];
    const z = G.aG[i * 4 + 3];
    const glow = Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, across)))), 0.5);
    const core = sm(0.09, 0.22, z) * (1 - sm(0.42, 0.7, z) * 0.6);
    const k = glow * (0.55 + 0.45 * core) * 0.9;
    const m = sm(0, 0.55, k);
    c.copy(uC).multiplyScalar(0.16 + 0.79 * m);
    const h = sm(0.6, 1, k) * core;
    c.r += (uHot.r * 1.2 - c.r) * h; c.g += (uHot.g * 1.2 - c.g) * h; c.b += (uHot.b * 1.2 - c.b) * h;
    c.multiplyScalar(LANTERN.rest);
    put(out[G.inkF[i] ? 0 : 1], G, i, c.r, c.g, c.b, LIT_FLAG + PAPER_G, G.aG[i * 4], G.aG[i * 4 + 1], G.aG[i * 4 + 2]);
  }
  return out;
}
