// The climber: a small robed figure in a fox mask, built from code as painted low-poly.
//
// makeClimber() is the one model slot. To use a GLB later, return an object with the
// same three members from here and nothing else has to change:
//   root           Object3D with its origin at the feet, facing +z
//   update(state)  called once a frame, see the fields read at the top of update()
//   strike(move)   plays a strike over whatever else is going on (see ATTACKS below)
//   shoot(target), dodge(dx, dz), fillGhost(g, color): the shot, the dash, its after-image
//   hand           Vector3, world position the harpoon line leaves from
import * as THREE from 'three';
import { TIERS, TIER_H, tierHalf } from '/shared/level.js';
import { CONFIG } from '/shared/config.js';
import { FoxSmear, HOOD_TONE, LAYER, LOADED_BANDS, LOADED_SPAN, foxInkMaterial, foxMaterial, foxScarfMaterial, levelDab, levelFloor, levelKey, levelLight, paintFoxes } from './fox-paint.js';
import { GRIP, LANTERN, WRIST, lanternSoups } from './swords.js';

export { paintFoxes };

const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const angleTo = (a, b) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

// Painted colors for each player. The GLB figure also reads cloak, scarf and ribbons.
// scarf, mark, line, slit and hot are the colors as they should appear on screen: see film().
// The siblings wear the same mask, hood and robe. Only her accent differs: scarf, lines, eyes.
const BROTHER = { cloak: 0x3d4466, trim: 0xb8b6c8, scarf: 0x2fdcd0, scarfDepth: 2.4, wrap: 0xcfc9b8, ribbons: 1, mark: 0xe8321f, hood: 0x5a6498, robe: 0x4c548c, lining: 0x1a2258, hem: 0xaaa5c4, plate: 0xa4a1ae, pale: 0x9e99a2, cuff: 0x151a38, maskTint: [0.97, 0.95, 1.02], line: 0x34eee6, slit: 0x20eaf4, hot: 0xb4f8ff };
export const LOOKS = [
  BROTHER,
  { ...BROTHER, scarf: 0xff7a24, scarfDepth: 1, ribbons: 2, line: 0xff8a30, slit: 0xffa030, hot: 0xffe8b8 },
];
// The siblings are the first two. Anyone added after (the keepers) carries no sword.
const SIBLING_SLOTS = LOOKS.length;
// What the view's quality rung is, for what a figure leaves off on the lower ones (view.js setQuality).
const FIGURE = { quality: 0 };
export function figureQuality(level) {
  FIGURE.quality = level;
}

// ---- small geometry kit: flat facets, each painted once ----
// Every facet gets one of three hard tones from a fixed painter's light (upper front, on the
// figure's right) and a little of its own value. The level's light then falls on top of that, a
// stroke at a time: see fox-paint.js. aGlow says how much of the paint ignores the world's
// light: 1 is pure pigment, 0 is ordinary lit cloth. A soup's unwrap says which of the baked
// stroke layers each corner reads, and where, which is what makes strokes follow the form.
const KEY = new THREE.Vector3(-0.38, 0.68, 0.62).normalize();
const tA = new THREE.Vector3();
const tB = new THREE.Vector3();
const tN = new THREE.Vector3();
const TAU = Math.PI * 2;
class Soup {
  constructor(seed = 11) {
    this.pos = []; this.col = []; this.glow = []; this.tone = []; this.skin = [];
    this.seed = seed;
    this.center = [0, 0, 0]; // normals point away from here, whatever the winding
    this.g = 0.2; // aGlow for what's drawn next
    this.contrast = 1; // how hard the three tones differ
    this.jitter = 0.14; // how much each facet's value wanders
    this.unwrap = limbUnwrap; // p => [u, v, layer]
    this.skinOf = null; // p => [other bone, how much], when it isn't all one bone
  }

  rnd() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  // A flat polygon, fanned from its first point. o: {flat: no painter's tones, g: glow}
  face(pts, color, o = {}) {
    const [a, b, c] = pts;
    const c0 = new THREE.Color(color);
    tA.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    tB.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    tN.crossVectors(tA, tB).normalize();
    const out = (a[0] - this.center[0]) * tN.x + (a[1] - this.center[1]) * tN.y + (a[2] - this.center[2]) * tN.z;
    // Wound to face out, because the outline draws only what faces away.
    const flip = out < 0;
    if (flip) tN.negate();
    if (!o.flat) {
      const k = o.contrast ?? this.contrast;
      const lit = tN.dot(KEY);
      if (lit > 0.58) c0.multiplyScalar(1 + 0.3 * k);
      else if (lit < 0.1) { c0.r *= 1 - 0.5 * k; c0.g *= 1 - 0.48 * k; c0.b *= 1 - 0.32 * k; }
      c0.multiplyScalar(1 + (this.rnd() - 0.5) * (o.jitter ?? this.jitter) * k);
    }
    // Two draws the old per-facet brush offsets took, so every facet keeps the value it always had.
    this.rnd(); this.rnd();
    const uvs = pts.map(this.unwrap);
    // A facet that crosses an unwrap's seam: its corners stay together, the tile repeats.
    for (let k = 1; k < uvs.length; k++) {
      if (uvs[k][0] - uvs[0][0] > 0.5) uvs[k][0] -= 1;
      else if (uvs[k][0] - uvs[0][0] < -0.5) uvs[k][0] += 1;
    }
    const g = o.g ?? this.g;
    for (let i = 1; i < pts.length - 1; i++) {
      for (const k of flip ? [0, i + 1, i] : [0, i, i + 1]) {
        const p = pts[k];
        this.pos.push(p[0], p[1], p[2]);
        this.col.push(c0.r, c0.g, c0.b);
        this.tone.push(uvs[k][0], uvs[k][1], uvs[k][2]);
        this.glow.push(g);
        const sk = this.skinOf ? this.skinOf(p) : null;
        this.skin.push(sk ? sk[0] : 0, sk ? sk[1] : 0);
      }
    }
  }

  // A tube from rings of {y, r, rz?, z?}. Color can depend on the band and the column.
  loft(rings, n, color, o = {}) {
    const at = (ring, i) => {
      const a = ((i + (o.turn ?? 0)) / n) * Math.PI * 2;
      return [Math.sin(a) * ring.r, ring.y, (ring.z ?? 0) + Math.cos(a) * (ring.rz ?? ring.r)];
    };
    for (let k = 0; k < rings.length - 1; k++) {
      this.center = [0, (rings[k].y + rings[k + 1].y) / 2, 0];
      for (let i = 0; i < n; i++) {
        const c = typeof color === 'function' ? color(k, i) : color;
        this.face([at(rings[k], i), at(rings[k + 1], i), at(rings[k + 1], i + 1), at(rings[k], i + 1)], c, o);
      }
    }
  }

  // A block, its top scaled by top and slid forward by slide.
  block(x, y, z, sx, sy, sz, color, { top = 1, slide = 0, ...o } = {}) {
    const X = sx / 2; const Y = sy / 2; const Z = sz / 2;
    const p = (a, b, c) => [x + a * X * (b > 0 ? top : 1), y + b * Y, z + c * Z * (b > 0 ? top : 1) + (b > 0 ? slide : 0)];
    this.center = [x, y, z];
    this.face([p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], color, o);
    this.face([p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)], color, o);
    this.face([p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)], color, o);
    this.face([p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], color, o);
    this.face([p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)], color, o);
    this.face([p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], color, o);
  }
}

// The unwraps. A stroke's length and direction are in this space, so each is scaled to the part.
function limbUnwrap(p) { return [Math.atan2(p[0], p[2]) / TAU + 0.5, -p[1] / 0.75, LAYER.LIMB]; }
function robeUnwrap(p) { return [Math.atan2(p[0], p[2]) / TAU + 0.5, (p[1] + 0.36) / 0.9, LAYER.ROBE]; }
function collarUnwrap(p) { return [Math.atan2(p[0], p[2] + 0.02) / TAU + 0.5, (p[1] - 0.26) / 0.22, LAYER.SCARF]; }
function maskUnwrap(p) { return [p[0] / 0.8 + 0.5, (p[1] + 0.15) / 0.95, LAYER.MASK]; }
const HOOD_C = [0, 0.13, -0.06];
function hoodUnwrap(p) { return [p[0] - HOOD_C[0], p[1] - HOOD_C[1], p[2] - HOOD_C[2] + HOOD_TONE]; }

// All of a figure's parts as one mesh, each on its own bone: one draw for the figure, one more
// for its outline, and the ears can move without costing any. Vertices stay in their part's own
// space. Each part's smooth normal is what the outline grows along, so it doesn't crack at a facet.
function assemble(list) {
  let n = 0;
  for (const [s] of list) n += s.pos.length / 3;
  const out = {
    position: new Float32Array(n * 3), color: new Float32Array(n * 3), aGlow: new Float32Array(n), aTone: new Float32Array(n * 3),
    aN: new Float32Array(n * 3), skinIndex: new Uint16Array(n * 4), skinWeight: new Float32Array(n * 4),
  };
  let at = 0;
  const key = (a, i) => `${Math.round(a[i] * 800)},${Math.round(a[i + 1] * 800)},${Math.round(a[i + 2] * 800)}`;
  for (const [s, bone] of list) {
    const count = s.pos.length / 3;
    const sum = new Map();
    const np = s.npos ?? s.pos; // where a part was laid out, if it's skinned somewhere else (the band)
    for (let i = 0; i < count; i += 3) {
      const j = i * 3;
      tA.set(np[j + 3] - np[j], np[j + 4] - np[j + 1], np[j + 5] - np[j + 2]);
      tB.set(np[j + 6] - np[j], np[j + 7] - np[j + 1], np[j + 8] - np[j + 2]);
      tN.crossVectors(tA, tB);
      for (const v of [j, j + 3, j + 6]) {
        const k = key(np, v);
        const e = sum.get(k) ?? [0, 0, 0];
        e[0] += tN.x; e[1] += tN.y; e[2] += tN.z;
        sum.set(k, e);
      }
    }
    for (let i = 0; i < count; i++) {
      const v = at + i;
      out.position.set([s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]], v * 3);
      out.color.set([s.col[i * 3], s.col[i * 3 + 1], s.col[i * 3 + 2]], v * 3);
      out.aTone.set([s.tone[i * 3], s.tone[i * 3 + 1], s.tone[i * 3 + 2]], v * 3);
      out.aGlow[v] = s.glow[i];
      const e = sum.get(key(np, i * 3));
      const len = Math.hypot(e[0], e[1], e[2]);
      if (len > 1e-6) out.aN.set([e[0] / len, e[1] / len, e[2] / len], v * 3);
      else out.aN.set([0, 0, 1], v * 3);
      const w = s.skin[i * 2 + 1];
      out.skinIndex.set([bone, s.skin[i * 2], 0, 0], v * 4);
      out.skinWeight.set([1 - w, w, 0, 0], v * 4);
    }
    at += count;
  }
  return out;
}

// The picture ends in an ACES curve, which bleeds green and blue into red, so a saturated cyan
// can't be had by choosing a hex: it always comes out pale. This runs the curve backwards, for
// paint that ignores the light. Give it the color you want on screen, get what to feed in.
// The result can be above 1 or below 0, which the HDR frame carries. k darkens it in linear.
const FILM_EXPOSURE = 1.05; // view.js, toneMappingExposure
const FILM_IN = [[2.0104, -0.7755, -0.1044], [-0.1711, 1.3243, -0.0150], [-0.0426, -0.2003, 1.2049]]; // inverse of ACESInputMat
const FILM_OUT = [[0.6431, 0.3115, 0.0458], [0.0592, 0.9313, 0.0095], [0.0060, 0.0639, 0.9293]]; // inverse of ACESOutputMat
const filmFit = (y) => {
  const a = 1 - 0.983729 * y;
  const b = 0.0245786 - 0.432951 * y;
  const c = -0.000090537 - 0.238081 * y;
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
};
function film(color, k = 1) {
  const t = new THREE.Color(color).multiplyScalar(k);
  const v = [t.r, t.g, t.b].map((x) => Math.max(1e-4, Math.min(0.985, x)));
  const x = FILM_OUT.map((r) => filmFit(r[0] * v[0] + r[1] * v[1] + r[2] * v[2]));
  const c = FILM_IN.map((r) => (r[0] * x[0] + r[1] * x[1] + r[2] * x[2]) * (0.6 / FILM_EXPOSURE));
  t.r = c[0]; t.g = c[1]; t.b = c[2];
  return t;
}

const mix3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

// ---- the head ----
// Origin at the neck, +z forward. A faceted hood, the porcelain wedge of the mask with a
// visible edge against it, and the two huge ears growing straight out of the mask.
// One mask for both. The server still sends a color per slot, which only a GLB figure could use.
const PORCELAIN = 0xf2efe6;
function buildHead(soup, look) {
  const INK = 0x05060e;

  // The hood: a round cut gem, drooping a little down the back.
  const hood = new THREE.IcosahedronGeometry(1, 1);
  const hp = hood.attributes.position;
  const HC = HOOD_C;
  soup.center = HC;
  soup.unwrap = hoodUnwrap;
  soup.g = 0.2;
  // The cut of the gem is only its outline now: no facet has a value of its own.
  soup.contrast = 0;
  for (let i = 0; i < hp.count; i += 3) {
    const pick = (k) => {
      const x = hp.getX(k); const y = hp.getY(k); const z = hp.getZ(k);
      // The front is cut flat: that's the opening the mask sits in.
      return [x * 0.302 * (y < -0.4 ? 0.9 : 1), HC[1] + y * 0.272 + Math.min(z, 0) * 0.03, Math.min(HC[2] + z * 0.285, 0.05)];
    };
    soup.face([pick(i), pick(i + 1), pick(i + 2)], look.hood);
  }

  // The mask's corners, for the figure's left side (s = 1) and right (s = -1).
  const BT = [0, 0.3, 0.185]; // brow, on the center line
  const M = [0, 0.1, 0.29]; // between the eyes
  const N = [0, -0.03, 0.415]; // tip of the snout
  const C = [0, -0.1, 0.2]; // chin
  const BI = (s) => [s * 0.056, 0.3, 0.17]; // brow at the ear's inner root
  const EO = (s) => [s * 0.29, 0.3, 0.085]; // the widest point, at the ear's outer root
  const S1 = (s) => [s * 0.25, 0.11, 0.06]; // cheekbone
  const J = (s) => [s * 0.135, -0.045, 0.135]; // jaw

  // Each plane has its own painted value, lit on the figure's right (screen left from the front).
  soup.center = [0, 0.1, -0.1];
  soup.unwrap = maskUnwrap;
  const porcelain = new THREE.Color(PORCELAIN);
  porcelain.r *= look.maskTint[0]; porcelain.g *= look.maskTint[1]; porcelain.b *= look.maskTint[2];
  const P = (k) => film(porcelain, k);
  const plane = { flat: true, g: 0.88 };
  for (const s of [-1, 1]) {
    const lit = s < 0;
    soup.face([M, BT, BI(s)], P(lit ? 0.9 : 0.82), plane);
    soup.face([M, BI(s), EO(s)], P(lit ? 0.87 : 0.76), plane);
    soup.face([M, EO(s), S1(s)], P(lit ? 0.8 : 0.66), plane);
    soup.face([M, S1(s), N], P(lit ? 0.9 : 0.62), plane);
    soup.face([S1(s), J(s), N], P(lit ? 0.78 : 0.58), plane);
    soup.face([J(s), C, N], P(lit ? 0.54 : 0.44), plane);
    // Its thickness: a lip of shaded porcelain, then a line of ink where it meets the hood.
    const lip = P(0.34);
    const back = (p, d, k) => [p[0] * k, p[1], p[2] - d];
    const seamDim = new THREE.Color(look.hood).multiplyScalar(0.35);
    for (const [p, q, seam] of [[EO(s), S1(s), seamDim], [S1(s), J(s), INK], [J(s), C, INK]]) {
      soup.face([p, q, back(q, 0.018, 1), back(p, 0.018, 1)], lip, { flat: true, g: 0.8 });
      soup.face([back(p, 0.018, 1), back(q, 0.018, 1), back(q, 0.038, 0.985), back(p, 0.038, 0.985)], seam, { flat: true, g: 1 });
    }
    // The top of the mask behind the brow, and the short line of ink where the hood's crown starts.
    const root = [s * 0.058, 0.3, 0.085];
    soup.face([BT, BI(s), root, [0, 0.3, 0.085]], P(0.62), plane);
    soup.face([BI(s), EO(s), root], P(0.62), plane);
    soup.face([[0, 0.3, 0.088], root, [s * 0.058, 0.313, 0.074], [0, 0.313, 0.074]], INK, { flat: true, g: 1 });
  }

  // Paint on a face by weights of its corners, lifted just off the surface.
  const on = (a, b, c, wa, wb, wc, lift = 0.005) => {
    tA.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    tB.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    tN.crossVectors(tA, tB).normalize();
    if (tN.z < 0) tN.negate();
    return [a[0] * wa + b[0] * wb + c[0] * wc + tN.x * lift, a[1] * wa + b[1] * wb + c[1] * wc + tN.y * lift, a[2] * wa + b[2] * wb + c[2] * wc + tN.z * lift];
  };
  const paint = { flat: true, g: 0.92 };
  const hot = film(look.hot);
  const slit = film(look.slit);
  const halo = film(look.slit, 0.16);
  const red = film(look.mark);
  for (const s of [-1, 1]) {
    const bi = BI(s); const eo = EO(s); const s1 = S1(s); const j = J(s);
    const eye = (wm, we, ws, lift) => on(M, eo, s1, wm, we, ws, lift);
    // A dark wedge of eye running out to the mask's edge.
    soup.face([eye(0.86, 0.03, 0.11), eye(0.07, 0.72, 0.21), eye(0.05, 0.08, 0.87)], INK, { flat: true, g: 1 });
    // A dim haze inside it, then the slit itself.
    soup.face([eye(0.72, 0.09, 0.19, 0.007), eye(0.22, 0.42, 0.36, 0.007), eye(0.2, 0.13, 0.67, 0.007)], halo, { flat: true, g: 1 });
    soup.face([eye(0.62, 0.13, 0.25, 0.009), eye(0.24, 0.38, 0.38, 0.009), eye(0.25, 0.14, 0.61, 0.009)], slit, { flat: true, g: 1 });
    soup.face([eye(0.5, 0.16, 0.34, 0.011), eye(0.3, 0.3, 0.4, 0.011), eye(0.32, 0.17, 0.51, 0.011)], hot, { flat: true, g: 1 });
    // Over each eye a stroke of red, and half of the wedge down the middle of the brow.
    soup.face([on(M, bi, eo, 0.16, 0.25, 0.59), on(M, bi, eo, 0.12, 0.78, 0.1), on(M, bi, eo, 0.44, 0.34, 0.22)], red, paint);
    soup.face([on(BT, bi, M, 0.82, 0, 0.18), on(BT, bi, M, 0.72, 0.2, 0.08), on(BT, bi, M, 0.42, 0, 0.58)], red, paint);
    // Two ticks on each cheek, their points running out from the snout.
    soup.face([on(M, s1, N, 0.079, 0.745, 0.176), on(M, s1, N, 0.589, 0.337, 0.074), on(M, s1, N, 0.209, 0.337, 0.454)], red, paint);
    soup.face([on(s1, j, N, 0.381, 0.494, 0.125), on(s1, j, N, 0.272, 0.122, 0.606), on(s1, j, N, 0.058, 0.525, 0.417)], red, paint);
    // A dark point on the nose.
    soup.face([on(M, s1, N, 0.04, 0.03, 0.93), [0, -0.03, 0.42], on(s1, j, N, 0.03, 0.05, 0.92)], INK, { flat: true, g: 1 });
  }

  // Ears: big, thin, upright, red on the inner face and porcelain everywhere else. The front is
  // flat across, so it goes edge-on from the side and only the porcelain shows.
  for (const s of [-1, 1]) {
    const lit = s < 0;
    const a = [s * 0.058, 0.3, 0.085];
    const b = EO(s);
    const c = [s * 0.262, 0.262, -0.115];
    const d = [s * 0.08, 0.3, -0.08];
    const tip = [s * 0.25, 0.715, 0.005];
    soup.center = [s * 0.17, 0.4, 0.02];
    // The root stays on the head and the tip goes with the ear's bone, so it bends, and never gaps.
    soup.skinOf = (p) => [s > 0 ? BONE.earL : BONE.earR, THREE.MathUtils.smoothstep(p[1], 0.33, 0.58)];
    soup.face([b, c, tip], P(lit ? 0.82 : 0.6), plane);
    soup.face([c, d, tip], P(lit ? 0.68 : 0.58), plane);
    soup.face([d, a, tip], P(lit ? 0.56 : 0.78), plane);
    // Front face: a rim of porcelain, wider on the inner edge, around a red hollow.
    const A = [a[0] + (b[0] - a[0]) * 0.1, a[1] + 0.018, a[2]];
    const B = [a[0] + (b[0] - a[0]) * 0.965, b[1] + 0.018, b[2]];
    const T = mix3(tip, [(a[0] + b[0]) / 2, a[1], (a[2] + b[2]) / 2], 0.07);
    const H = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2 + 0.03, (A[2] + B[2]) / 2 - 0.022]; // the hollow goes in
    soup.face([a, b, B, A], P(0.78), plane);
    soup.face([b, tip, T, B], P(lit ? 0.92 : 0.84), plane);
    soup.face([tip, a, A, T], P(lit ? 0.9 : 0.88), plane);
    const hollow = { flat: true, g: 0.92 };
    soup.face([A, H, T], film(look.mark, lit ? 1 : 0.86), hollow);
    soup.face([H, B, T], film(look.mark, lit ? 0.84 : 1), hollow);
    soup.face([A, B, H], film(look.mark, 0.68), hollow);
    soup.skinOf = null;
  }
}

const BONE = { body: 0, head: 1, armL: 2, armR: 3, legL: 4, legR: 5, earL: 6, earR: 7, sling: 8, pouch: 9, ammo: 10, sword: 11 };
const EAR_ROOT = [0.17, 0.3, 0]; // where an ear's bone turns, on the head, for its left one

// ---- the slingshot ----
// Kept in the cloak, and built like the rest of the figure: painted facets on bones of its own, so
// it's in the figure's one draw and its outline. A forked stick with bone caps, a pale band, a
// leather pouch, and the bone it throws. Its space: the fist at the origin, -y toward the target,
// +z up. The pouch's space is the same, moved back to where the knife hand has it.
const SLING = {
  wood: 0x6a4a36, cap: 0xe9e3d0, leather: 0x5e4232, bone: 0xf0e9d8, // the band is the sibling's line color
  bandR: 0.0065, // half the band's thickness
  tip: 0.1, // half the span of the fork at its tips
  top: 0.235, // how high the tips stand over the fist
  cheek: 0.1, // a full draw comes back to the cheek on the slingshot's side, where you can see it
  rest: 0.06, // the pouch's slack behind the fork, meters
  pull: 0.4, // and how much further back a full stretch takes it
};
// The slack pouch, in the frame's space: where the pouch's own space is measured from.
const POUCH_REST = [0, SLING.rest, SLING.top];

// A four-sided stick from a to b, r thick each way of its line. up says which way is its top.
function prism(s, a, b, r, color, o = {}) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
  const u = new THREE.Vector3().crossVectors(d, Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize().multiplyScalar(r);
  const v = new THREE.Vector3().crossVectors(d, u).normalize().multiplyScalar(r);
  const at = (p, su, sv, flag) => [p[0] + u.x * su + v.x * sv, p[1] + u.y * su + v.y * sv, p[2] + u.z * su + v.z * sv, flag];
  const ra = o.ra ?? 1; // the a end can be thinner or fatter
  const A = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([su, sv]) => at(a, su * ra, sv * ra, o.fa ?? 0));
  const B = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([su, sv]) => at(b, su, sv, o.fb ?? 0));
  s.center = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  for (let i = 0; i < 4; i++) s.face([A[i], A[(i + 1) % 4], B[(i + 1) % 4], B[i]], color, o);
  if (!o.open) {
    s.face([A[3], A[2], A[1], A[0]], color, o);
    s.face([B[0], B[1], B[2], B[3]], color, o);
  }
}

function buildSling(look) {
  // The frame: a stubby handle through the fist, a bone pommel, the fork, bone caps on the tips.
  const frame = new Soup(91);
  frame.g = 0.26;
  frame.contrast = 0.8;
  prism(frame, [0, 0, -0.125], [0, 0, 0.07], 0.022, SLING.wood);
  frame.block(0, 0, -0.135, 0.05, 0.05, 0.035, SLING.cap, { g: 0.55, top: 0.8 });
  frame.block(0, 0, 0.075, 0.07, 0.045, 0.04, SLING.wood, { top: 1.1 });
  for (const sx of [-1, 1]) {
    prism(frame, [sx * 0.022, 0, 0.08], [sx * SLING.tip, 0, SLING.top - 0.012], 0.021, SLING.wood, { ra: 1.15 });
    frame.block(sx * SLING.tip, 0.004, SLING.top + 0.008, 0.052, 0.05, 0.042, SLING.cap, { g: 0.6, top: 0.8 });
  }
  // The band: one end on each tip, in the frame's space, the other on the pouch, in the pouch's.
  // It's laid out slack, then the pouch's end is moved into the pouch's space: its normals stay
  // the slack band's, so the outline is right however far it's drawn. It's the sibling's own line
  // color, pure like the lines on the mask, so a draw reads from across the street.
  const band = new Soup(93);
  band.skinOf = (p) => (p[3] ? [BONE.pouch, 1] : null);
  for (const sx of [-1, 1]) {
    prism(band, [sx * SLING.tip, 0.024, SLING.top], [sx * 0.032 + POUCH_REST[0], POUCH_REST[1], POUCH_REST[2]], SLING.bandR, look.line, { fb: 1, open: true, flat: true, g: 1 });
  }
  band.npos = band.pos.slice();
  for (let i = 0; i < band.pos.length / 3; i++) {
    if (band.skin[i * 2 + 1] < 0.5) continue;
    band.pos[i * 3] -= POUCH_REST[0];
    band.pos[i * 3 + 1] -= POUCH_REST[1];
    band.pos[i * 3 + 2] -= POUCH_REST[2];
  }
  // The pouch: a little leather cradle, open toward the fork.
  const pouch = new Soup(95);
  pouch.g = 0.3;
  pouch.block(0, 0.006, 0, 0.074, 0.026, 0.05, SLING.leather, { top: 0.9 });
  pouch.block(0, 0.006, 0.027, 0.082, 0.032, 0.01, look.line, { flat: true, g: 1 }); // its rim, the band's color
  // The bone it throws, lying in the pouch along the shot: a shaft, a knuckle at each end.
  const ammo = new Soup(97);
  ammo.g = 0.62;
  ammo.contrast = 0.6;
  ammo.block(0, 0, 0, 0.026, 0.11, 0.026, SLING.bone);
  for (const y of [-0.062, 0.062]) {
    for (const sx of [-1, 1]) ammo.block(sx * 0.014, y, 0, 0.026, 0.03, 0.03, SLING.bone, { top: 0.9 });
  }
  return { frame, band, pouch, ammo };
}

const cache = new Map();
function partsFor(slot, maskColor) {
  const key = `${slot}:${maskColor}`;
  if (cache.has(key)) return cache.get(key);
  const look = LOOKS[slot] ?? LOOKS[0];

  const head = new Soup(21 + slot);
  buildHead(head, look);

  // Wide sleeves with a pale cuff, a dark wrap at the wrist, and a blocky pale hand.
  const sleeve = [{ y: -0.03, r: 0.03 }, { y: -0.085, r: 0.078 }, { y: -0.245, r: 0.098 }, { y: -0.25, r: 0.112 }, { y: -0.335, r: 0.12 }, { y: -0.34, r: 0.066 }, { y: -0.395, r: 0.062 }];
  const paintArm = (seed) => {
    const s = new Soup(seed);
    s.g = 0.22;
    s.contrast = 0.7;
    s.loft(sleeve, 6, (k) => (k === 2 || k === 3 ? look.hem : k >= 4 ? look.cuff : look.robe), { turn: 0.5 });
    s.block(0, -0.47, 0.002, 0.108, 0.16, 0.098, look.pale, { top: 1.04, g: 0.38 });
    return s;
  };
  const armR = paintArm(31 + slot);
  // The harpoon launcher strapped along the forearm.
  armR.block(0, -0.47, 0.066, 0.036, 0.16, 0.034, 0x70727f, { g: 0.3 });
  armR.block(0, -0.57, 0.066, 0.05, 0.044, 0.05, 0xbdb9b0, { g: 0.45 });
  // The knife hand holds the Lantern blade now (swords.js), on a bone of its own: see below.
  const armL = paintArm(41 + slot);

  // Stubby blocks, the sole flat on the floor. A little pale wrap of shadow on the shins.
  const leg = new Soup(51 + slot);
  leg.g = 0.36;
  leg.contrast = 0.8;
  leg.block(0, -0.19, 0, 0.14, 0.37, 0.14, look.pale, { top: 1.1 });
  leg.block(0, -0.415, 0.05, 0.162, 0.09, 0.26, look.pale, { top: 0.84, slide: -0.03 });

  // The robe comes first, so its moving cloth is the only part of the buffer that gets rewritten.
  const robe = buildRobe(look, slot);
  const robeN = robe.pos.length / 3;
  const sl = buildSling(look);
  const list = [[robe, BONE.body], [head, BONE.head], [armL, BONE.armL], [armR, BONE.armR], [leg, BONE.legL], [leg, BONE.legR], [sl.frame, BONE.sling], [sl.band, BONE.sling], [sl.pouch, BONE.pouch], [sl.ammo, BONE.ammo]];
  // The siblings' Lantern blade, last: what's outlined, then what isn't, so the outline's draw stops
  // short of it (inkN), or short of the whole sword on the lower rungs (swordAt). The keepers carry none.
  let bare = 0;
  let blade = 0;
  if (slot < SIBLING_SLOTS) {
    const [inked, plain] = lanternSoups(slot);
    list.push([inked, BONE.sword], [plain, BONE.sword]);
    bare = plain.pos.length / 3;
    blade = bare + inked.pos.length / 3;
  }
  const all = assemble(list);
  const base = all.position.slice(0, robeN * 3);
  const W = new Float32Array(robeN);
  const A = new Float32Array(robeN);
  for (let v = 0; v < robeN; v++) {
    W[v] = ringAt(base[v * 3 + 1]).w;
    A[v] = Math.atan2(base[v * 3], base[v * 3 + 2]);
  }
  const shared = {
    color: new THREE.BufferAttribute(all.color, 3),
    aGlow: new THREE.BufferAttribute(all.aGlow, 1),
    aTone: new THREE.BufferAttribute(all.aTone, 3),
    aN: new THREE.BufferAttribute(all.aN, 3),
    skinIndex: new THREE.BufferAttribute(all.skinIndex, 4),
    skinWeight: new THREE.BufferAttribute(all.skinWeight, 4),
  };
  const parts = { position: all.position, shared, robeN, base, W, A, sword: slot < SIBLING_SLOTS, inkN: all.position.length / 3 - bare, swordAt: all.position.length / 3 - blade };
  cache.set(key, parts);
  return parts;
}

// ---- the robe: a bell whose hem moves every frame ----
// Everything on the torso is in this one mesh: scarf, chest plates, shoulder plates. Each
// vertex carries w, how much the cloth's motion moves it, from its height on the bell.
const ROBE_RINGS = [
  { y: 0.47, r: 0.1, rz: 0.09, w: 0 },
  { y: 0.4, r: 0.2, rz: 0.165, w: 0.02 },
  { y: 0.29, r: 0.225, rz: 0.19, w: 0.07 },
  { y: 0.03, r: 0.285, rz: 0.255, w: 0.33 },
  { y: -0.2, r: 0.345, rz: 0.315, w: 0.72 },
  { y: -0.205, r: 0.368, rz: 0.338, w: 0.76 },
  { y: -0.31, r: 0.378, rz: 0.35, w: 1 },
  { y: -0.315, r: 0.3, rz: 0.27, w: 1 },
];
// A flat front panel between two thin columns, which are the glowing lines.
const LINE_A = 0.665;
const LINE_B = 0.735;
const ROBE_ANGLES = [0, LINE_A, LINE_B, 1.3, 1.95, 2.6, Math.PI, -2.6, -1.95, -1.3, -LINE_B, -LINE_A];

const ringAt = (y) => {
  const R = ROBE_RINGS;
  if (y >= R[0].y) return { r: R[0].r, rz: R[0].rz, w: 0 };
  for (let k = 0; k < R.length - 1; k++) {
    if (y >= R[k + 1].y) {
      const q = (R[k].y - y) / Math.max(1e-4, R[k].y - R[k + 1].y);
      return { r: R[k].r + (R[k + 1].r - R[k].r) * q, rz: R[k].rz + (R[k + 1].rz - R[k].rz) * q, w: R[k].w + (R[k + 1].w - R[k].w) * q };
    }
  }
  return { r: R[R.length - 1].r, rz: R[R.length - 1].rz, w: 1 };
};
// The robe's front at (x, y), on the panel between the lines, plus a little.
const frontZ = (x, y, lift) => {
  const { r, rz } = ringAt(y);
  return rz * (1 - (1 - Math.cos(LINE_A)) * Math.min(1, Math.abs(x) / (Math.sin(LINE_A) * r))) + lift;
};

function buildRobe(look, slot) {
  const s = new Soup(61 + slot);
  s.unwrap = robeUnwrap;
  s.contrast = 0.62;
  const line = film(look.line);
  const low = new THREE.Color(look.robe).multiplyScalar(0.9); // a hard painted step down the skirt
  const n = ROBE_ANGLES.length;
  const R = ROBE_RINGS;
  const vert = (k, i) => {
    const a = ROBE_ANGLES[i];
    const ring = R[k];
    const back = Math.max(0, -Math.cos(a));
    const front = Math.max(0, Math.cos(a));
    // The back of the robe hangs a little lower.
    const low = ring.w * (back * 0.05 - front * 0.012);
    return [Math.sin(a) * ring.r, ring.y - low, Math.cos(a) * ring.rz - back * ring.w * 0.04];
  };
  for (let k = 0; k < R.length - 1; k++) {
    s.center = [0, (R[k].y + R[k + 1].y) / 2, 0];
    const hem = k >= 4 && k < 6;
    const inside = k === 6;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const isLine = !hem && !inside && k >= 1 && ((i === 1) || (i === n - 2));
      const color = isLine ? line : inside ? look.lining : hem ? look.hem : k === 3 ? low : look.robe;
      const o = isLine ? { flat: true, g: 1 } : inside ? { flat: true, g: 0.6 } : hem ? { g: 0.42 } : { g: 0.22, jitter: 0.24 };
      s.face([vert(k, i), vert(k + 1, i), vert(k + 1, j), vert(k, j)], color, o);
    }
  }

  // A dark apron let into the front panel, under the chest plates.
  const apron = (x, y) => [x, y, frontZ(x, y, 0.005)];
  const shade = new THREE.Color(look.robe).multiplyScalar(0.76);
  s.center = [0, 0.1, 0];
  for (const side of [-1, 1]) s.face([apron(0, 0.11), apron(side * 0.085, 0.11), apron(side * 0.09, -0.01), apron(0, -0.01)], shade, { flat: true, g: 0.22 });

  // Two stacked chevrons at the chest. Each is a shallow roof, so one side catches the light.
  s.contrast = 0.7;
  for (const top of [0.272, 0.186]) {
    const pz = (x, y, lift = 0.018) => frontZ(x, y, lift);
    for (const side of [-1, 1]) {
      const pts = [[0, top - 0.002, pz(0, top, 0.03)], [side * 0.078, top, pz(0.078, top)], [side * 0.078, top - 0.045, pz(0.078, top - 0.045)], [0, top - 0.082, pz(0, top - 0.082, 0.03)]];
      s.face(pts, look.plate, { g: 0.32, jitter: 0.1 });
    }
  }

  // Plates at the shoulders: low six-sided caps with a ridge.
  for (const side of [-1, 1]) {
    const c = [side * 0.27, 0.428, 0.0];
    const rim = [[0.012, 0.36, 0.095], [0.092, 0.335, 0.055], [0.096, 0.33, -0.05], [0.012, 0.36, -0.095], [-0.06, 0.405, -0.05], [-0.065, 0.41, 0.05]];
    const pts = rim.map(([x, y, z]) => [side * (0.255 + x), y, z]);
    s.center = [side * 0.26, 0.33, 0];
    for (let i = 0; i < pts.length; i++) s.face([c, pts[i], pts[(i + 1) % pts.length]], look.plate, { g: 0.32, contrast: 1, jitter: 0.1 });
  }

  // The wrapped scarf: a wide band whose lower edge comes to a point on the chest. Painted by
  // plane: the top falls into shadow under the chin, the band is the color, the fold is deep.
  const collar = (k, a) => {
    const front = Math.max(0, Math.cos(a));
    const f = front * front * front;
    const ring = [{ y: 0.474, r: 0.15, rz: 0.135 }, { y: 0.436 - f * 0.024, r: 0.214, rz: 0.194 + f * 0.012 }, { y: 0.366 - f * 0.09, r: 0.222, rz: 0.208 + f * 0.02 }, { y: 0.346 - f * 0.09, r: 0.14, rz: 0.13 }][k];
    return [Math.sin(a) * ring.r, ring.y, Math.cos(a) * ring.rz];
  };
  const CN = 10;
  s.center = [0, 0.4, 0];
  s.unwrap = collarUnwrap;
  const wrap = { flat: true, g: 0.94 };
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < CN; i++) {
      const a = (i / CN) * Math.PI * 2;
      const b = ((i + 1) / CN) * Math.PI * 2;
      const mid = (a + b) / 2;
      const side = Math.sin(mid) < 0 ? 1 : 0.82; // lit from the figure's right
      const value = k === 0 ? 0.68 : k === 1 ? side * (0.92 + (i % 2) * 0.08) : 0.4;
      s.face([collar(k, a), collar(k + 1, a), collar(k + 1, b), collar(k, b)], film(look.scarf, value), wrap);
    }
  }
  // The knot at the back, and a short tail hanging off it.
  const K = [0.03, 0.41, -0.215];
  s.center = [0.03, 0.41, -0.15];
  const knot = [[-0.035, 0.45, -0.2], [0.1, 0.44, -0.195], [0.095, 0.37, -0.2], [-0.03, 0.375, -0.205]];
  for (let i = 0; i < 4; i++) s.face([K, knot[i], knot[(i + 1) % 4]], film(look.scarf, i % 2 ? 0.9 : 0.72), wrap);
  s.face([[0.08, 0.39, -0.21], [0.125, 0.385, -0.2], [0.18, 0.2, -0.25], [0.115, 0.205, -0.27]], film(look.scarf, 0.84), wrap);
  // Tied into her knot, one small pale dab. Always there, never pointed out.
  if (look.ribbons === 2) s.face([[0, 0.425, -0.222], [0.058, 0.438, -0.226], [0.075, 0.402, -0.228], [0.016, 0.39, -0.224]], film(0xe9e2cc, 1), wrap);

  return s;
}

// The rest pose, and the fields every state's pose can set.
const REST = { bodyY: 0.5, bodyZ: 0, lean: 0, roll: 0, twist: 0, headPitch: 0, headYaw: 0, headRoll: 0, armLf: 0, armLs: 0.1, armRf: 0, armRs: 0.1, legLf: 0, legRf: 0, legS: 0, squash: 1 };

// Attack poses: wind-up (W), the blow (S), the follow-through (F). Anything not listed
// stays as the state below it would have it. The arms are set for this figure's left hand,
// the knife hand, on screen-left from behind.
//   twist turns the torso (+ to its left), armLs swings the arm out to the left and across,
//   armLf raises it forward and up, lean tips the whole figure over.
export const ATTACKS = {
  // Left-high to right-low, the first honest cut. Weight goes onto the front foot.
  slash: {
    W: { twist: 0.95, lean: -0.14, roll: 0.12, bodyY: 0.46, armLf: 1.55, armLs: 1.85, armRf: -0.3, armRs: 0.5, legLf: 0.35, legRf: -0.35, headYaw: -0.3 },
    S: { twist: -0.9, lean: 0.42, roll: -0.1, bodyY: 0.41, armLf: 0.95, armLs: -0.55, armRf: 0.3, armRs: 0.75, legLf: 0.6, legRf: -0.55, headYaw: 0.2, squash: 0.95 },
    F: { twist: -1.0, lean: 0.28, bodyY: 0.44, armLf: 0.7, armLs: -0.8, armRf: 0.2, armRs: 0.6, legLf: 0.5, legRf: -0.45 },
  },
  // Backhand, right-high to left-low, crossing the first. The other foot comes through. Drawn for
  // the sword: the knife arm used to finish flung out and back at head height, which put a blade
  // over the head behind. Now the hand comes from over the right shoulder, across the front at the
  // hip and out to the left, the blade in the line of the forearm (swords.js WRIST.cross).
  cross: {
    W: { twist: -1.0, lean: -0.05, roll: -0.16, bodyY: 0.44, armLf: 1.6, armLs: -0.9, armRf: 0.1, armRs: 0.7, legLf: -0.3, legRf: 0.45, headYaw: 0.3 },
    S: { twist: 0.9, lean: 0.45, roll: 0.18, bodyY: 0.38, armLf: 0.95, armLs: 0.75, armRf: -0.35, armRs: 0.55, legLf: -0.5, legRf: 0.7, headYaw: -0.2, squash: 0.93 },
    F: { twist: 1.0, lean: 0.32, bodyY: 0.41, armLf: 0.8, armLs: 0.9, armRf: -0.3, armRs: 0.5, legLf: -0.42, legRf: 0.6 },
  },
  // Sink, load, and come up through the whole body. The arm finishes straight overhead.
  launcher: {
    W: { twist: 0.7, lean: 0.72, roll: 0.05, bodyY: 0.25, armLf: -0.7, armLs: 0.55, armRf: -0.7, armRs: 0.55, legLf: 1.05, legRf: -0.75, legS: 0.25, headPitch: -0.45, squash: 0.78 },
    S: { twist: -0.5, lean: -0.5, roll: -0.08, bodyY: 0.64, armLf: 3.0, armLs: 0.2, armRf: -0.5, armRs: 0.9, legLf: 1.05, legRf: -0.6, legS: 0.05, headPitch: -0.75, squash: 1.2 },
    F: { twist: -0.45, lean: -0.34, bodyY: 0.56, armLf: 2.95, armLs: 0.15, armRf: -0.4, armRs: 0.8, legLf: 0.7, legRf: -0.4, headPitch: -0.6, squash: 1.06 },
  },
  // A hang with everything drawn up overhead, then the whole figure folds over the blow.
  air: {
    W: { twist: 0.2, lean: -0.5, roll: 0, bodyY: 0.52, armLf: 3.05, armLs: 0.35, armRf: 2.6, armRs: 0.35, legLf: 0.85, legRf: 0.5, headPitch: -0.5, squash: 1.08 },
    S: { twist: -0.15, lean: 1.2, roll: 0, bodyY: 0.44, armLf: 0.5, armLs: 0.1, armRf: -0.4, armRs: 0.9, legLf: -0.25, legRf: -0.65, headPitch: 0.55, squash: 0.92 },
    F: { twist: -0.2, lean: 0.8, bodyY: 0.46, armLf: 0.35, armLs: 0.15, armRf: -0.3, armRs: 0.8, legLf: 0.1, legRf: -0.4, headPitch: 0.4 },
  },
  // Arm flung wide and the whole body corkscrews on the line. spin: full turns of the torso.
  reel: {
    spin: 1.5,
    W: { lean: 0.5, armLf: 1.5, armLs: 1.5, legLf: 0.8, legRf: -0.1, headPitch: -0.3 },
    S: { lean: 0.85, armLf: 1.55, armLs: 1.55, legLf: 1.0, legRf: 0.6, legS: 0.2, headPitch: -0.5, squash: 0.94 },
    F: { lean: 0.7, armLf: 1.2, armLs: 1.2, legLf: 0.6, legRf: 0.2, headPitch: -0.4 },
  },
};
const ATTACK_KEYS = ['twist', 'lean', 'roll', 'bodyY', 'armLf', 'armLs', 'armRf', 'armRs', 'legLf', 'legRf', 'legS', 'headPitch', 'headYaw', 'squash'];
const PATH_KEYS = ['twist', 'lean', 'roll', 'bodyY', 'squash', 'armLf', 'armLs']; // what moves the knife hand
// Each sibling's blade glows in their own color on every screen: Rook cyan, Kite orange. The heavy
// moves take a deeper shade of it, the dive a paler one. Pink is the monsters' alone.
export const BLADE_COLORS = [
  { slash: 0x3ff2ff, cross: 0x3ff2ff, launcher: 0x16a9bd, air: 0xc8fbff, reel: 0x16a9bd },
  { slash: 0xff8a30, cross: 0xff8a30, launcher: 0xe0481a, air: 0xffdcae, reel: 0xe0481a },
];
export const BLADE_COLOR = BLADE_COLORS[0];
export const bladeColor = (slot, move) => (BLADE_COLORS[slot] ?? BLADE_COLORS[0])[move] ?? 0xffffff;
const CLOAK_FLICK = 0.34; // seconds of the flick's swing
const SHOT_TIME = 0.26;
const DODGE_TIME = CONFIG.dodge.time + 0.06;

// The slingshot's beats. Reaching in and pulling it out takes as long as the rules say it does, so
// a tap's bone leaves the moment the slingshot is out on every screen. Put away is a quick tuck.
const SLING_HIDE = 0.001; // how small its bones are in the cloak: inside the fist, never seen
const SLING_REACH = Math.max(1, Math.round(CONFIG.shot.pull * CONFIG.tickHz)) / CONFIG.tickHz;
const SLING_STOW = 0.26;
const SLING_SNAP = 0.28; // the band snapping through the fork and settling
const SLING_FLARE_A = -0.8; // where the hand goes in: the front of the robe, on the figure's right
// How the cloak opens for it: at the hem, up and out (meters), held open until this far through the
// reach (the hand's in there), at its widest this far in. Putting it away opens it this much.
const SLING_FLARE_UP = 0.3;
const SLING_FLARE_OUT = 0.18;
const SLING_OPEN_UNTIL = 0.6;
const SLING_OPEN_PEAK = 0.3;
const SLING_STOW_OPEN = 0.6;
const SLING_CANT = 0.42; // the frame leans out, jaunty, so from behind its fork shows past the head
// What it asks of the body, over whatever the body is doing (the legs stay the state's). Reaching
// in: hunched, turned away, a glance down at the cloak, the right hand under it at the chest.
const SLING_IN = { twist: -0.46, lean: 0.27, roll: 0.07, headYaw: 0.26, headPitch: 0.46, armRf: 0.62, armRs: -0.78, armLf: 0.24, armLs: 0.42, squash: 0.92, bodyY: 0.455 };
// Out: the right shoulder turned to the target, the head square to it. The right arm aims and the
// knife hand holds the pouch on their own (update), so these arms are only where they start from.
const SLING_AIM = { twist: 0.38, lean: -0.03, roll: 0, armLf: 1.1, armLs: -0.3, squash: 1, bodyY: 0.495 };
const SLING_IN_KEYS = Object.keys(SLING_IN);
const SLING_AIM_KEYS = Object.keys(SLING_AIM);
// The Lantern blade's beats (swords.js). Out of a fight it rides on the back; a blow or a guard has
// it in the knife hand. A blow draws it on the way up into its own wind-up, so it's in the hand at
// the top and the first blow is never late. Put away over the shoulder after a few quiet seconds, or
// at once when the hands are wanted: a ledge, the hook, the slingshot.
const SWORD_HIDE = 0.001;
const SWORD_DRAW = 0.6; // of a blow's wind-up: in the hand by then
const SWORD_DRAW_FROM = 0.35; // and already this far off the back on the blow's first drawing
const SWORD_GUARD_DRAW = 0.12; // seconds, drawn for a guard
const SWORD_STOW = 0.3; // seconds to put it away over the shoulder
const SWORD_STOW_QUICK = 0.14; // when the hands are wanted
const SWORD_STOW_AFTER = 3; // seconds out of a fight before it goes back
const SWORD_LIT = 0.68; // how much brighter the paper is at a blow's height: the lab's 0.88 to 1.48
const SWORD_BUSY = new Set(['hang', 'reel', 'ledgeHang', 'climb', 'pullUp', 'downed', 'sit']);
// On the back, in the body's space: the hilt up over the left shoulder beside the hood, the blade
// down across the back to the right hip, its flats to the robe. guard is where the lacquer cap sits.
const SWORD_BACK = (() => {
  const z = new THREE.Vector3(-0.5, -0.86, -0.05).normalize();
  const x = new THREE.Vector3(0, 0, -1);
  x.addScaledVector(z, -x.dot(z)).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  const guard = new THREE.Vector3(0.17, 0.43, -0.29);
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(guard.addScaledVector(z, -0.072));
})();
// The knife hand up over the shoulder to put it away: the body's pose for it, at its height.
const SWORD_REACH = { armLf: 2.6, armLs: 0.55, twist: 0.16 };
const SWORD_REACH_KEYS = Object.keys(SWORD_REACH);
const swM = new THREE.Matrix4();
const swM2 = new THREE.Matrix4();
const swInv = new THREE.Matrix4();
const swP = new THREE.Vector3();
const swP2 = new THREE.Vector3();
const swQ = new THREE.Quaternion();
const swQ2 = new THREE.Quaternion();
const swS = new THREE.Vector3();
const swS2 = new THREE.Vector3();
const swE = new THREE.Euler();
const GRIP_POS = new THREE.Vector3(GRIP.x, GRIP.y, GRIP.z);
const ONE = new THREE.Vector3(1, 1, 1);
const ss01 = (x) => { const q = clamp(x, 0, 1); return q * q * (3 - 2 * q); };
const popOut = (x) => { const q = clamp(x, 0, 1); return 1 + 2.2 * (q - 1) ** 3 + 1.2 * (q - 1) ** 2; }; // overshoots a little, then settles

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpV3 = new THREE.Vector3();
const tmpQ2 = new THREE.Quaternion();
const ARM_LENGTH = 0.56; // shoulder to palm in the model
const tmpC = new THREE.Color();
const tmpC2 = new THREE.Color();
const tmpC3 = new THREE.Color();
const DOWN = new THREE.Vector3(0, -1, 0);
const WIND = { x: 0.9, z: 0.5 };
const STILL = { value: new THREE.Vector2() }; // for a figure that doesn't boil, like the GLB's scarf

// Hand animation. What moves in the world (where the figure is, which way it faces, the arm on
// the line, the palms on an edge) moves every frame, so nothing about control or aim is late.
// Only the drawing of the body is held: it changes on twos or threes, and anything that matters
// (a press, a state, a blow's phase) draws at once on the frame it happens. That first drawing
// goes most of the way, so a pose gets where it's going sooner than the old smooth blend did.
const TWOS = 0.031; // seconds, a hair under 2/60 so two 60 Hz frames always reach it
const THREES = 0.048;
const HELD = new Set(['idle', 'sit', 'hang', 'ledgeHang', 'downed']);
// What a drawing may swing past its pose on the way in, then settle. Weight (height, squash,
// the legs on the floor) goes straight there.
const SPRUNG = ['lean', 'roll', 'twist', 'headPitch', 'headYaw', 'headRoll', 'armLf', 'armLs', 'armRf', 'armRs'];
const DIRECT = ['bodyY', 'bodyZ', 'squash', 'legLf', 'legRf', 'legS'];
// The run as four drawings per step, for the side whose leg leads: contact, down, passing, up.
// Mirrored for the other leg. It's keyed to the feet, so a faster run is more drawings a second.
const RUN_KEYS = [
  { bodyY: 0.475, lean: 0.36, roll: -0.05, twist: 0.22, headYaw: -0.1, legA: 1.05, legB: -0.9, armA: -0.95, armB: 0.75, squash: 0.99 },
  { bodyY: 0.44, lean: 0.42, roll: -0.08, twist: 0.13, headYaw: -0.06, legA: 0.6, legB: -1.0, armA: -0.6, armB: 0.45, squash: 0.93 },
  { bodyY: 0.505, lean: 0.33, roll: -0.03, twist: 0, headYaw: 0, legA: -0.12, legB: 0.32, armA: -0.1, armB: -0.05, squash: 1.03 },
  { bodyY: 0.56, lean: 0.28, roll: 0.03, twist: -0.14, headYaw: 0.06, legA: -0.75, legB: 0.88, armA: 0.55, armB: -0.7, squash: 1.08 },
];
// The dash's dry streaks: height on the figure, half their width, how many drawings they reach back.
const SMEAR_HEIGHTS = [[0.28, 0.15, 7], [0.58, 0.1, 5], [0.86, 0.085, 6], [1.2, 0.12, 7], [1.5, 0.07, 4]];
// A swing's strokes: two unequal clumps off the figure's trailing edge as you see it, so they stand
// clear of the figure and of the aim. In a clump each overlaps the next, so no stroke is ever alone.
// Where across it (-1 to 1), half width, how long in meters, how deep its paint (from the level's
// light to the floor's own paint), how far off the edge.
const SWING_STROKES = [
  [-0.96, 0.15, 0.95, 0.1, 0.08],
  [-0.7, 0.11, 0.62, 1, 0.12],
  [0.7, 0.17, 1.2, 1, 0.06],
  [0.98, 0.12, 0.8, 0.1, 0.12],
];
// Where a landing's dabs go round the feet, in turns, and how fat: bunched, with gaps, as if flung.
const DAB_SHAPE = [[0, 0.82, 0], [0.45, 1, 0.1], [1, 0.92, 1]]; // along it, how wide, how dry
const LAND_DABS = [[0.02, 1], [0.1, 0.8], [0.3, 1.1], [0.53, 0.85], [0.61, 1.15], [0.84, 0.95]];
// How far a scarf can bend, as the cosine of each turn: at the knot, then between pieces.
const SCARF_TURN = { root: Math.cos(1.75), one: Math.cos(0.47), two: Math.cos(0.7) };
const AIR_EYE = new THREE.Vector3(0, 3, -6);
const LOOK_YAWS = [0, 0, 0.36, -0.36, 0.18, -0.18, 0.5, -0.5];

export class Climber {
  constructor(slot, maskColor) {
    this.slot = slot;
    const look = LOOKS[slot] ?? LOOKS[0];
    this.look = look;
    const parts = partsFor(slot, maskColor);
    this.parts = parts;
    const root = new THREE.Group();
    this.root = root;
    const body = new THREE.Group();
    this.body = body;
    root.add(body);

    this.head = new THREE.Group();
    this.head.position.y = 0.53;
    body.add(this.head);
    this.earL = new THREE.Group();
    this.earL.position.set(EAR_ROOT[0], EAR_ROOT[1], EAR_ROOT[2]);
    this.earR = new THREE.Group();
    this.earR.position.set(-EAR_ROOT[0], EAR_ROOT[1], EAR_ROOT[2]);
    this.head.add(this.earL, this.earR);

    this.armL = new THREE.Group();
    this.armL.position.set(0.25, 0.42, 0);
    this.armR = new THREE.Group();
    this.armR.position.set(-0.25, 0.42, 0);
    body.add(this.armL, this.armR);
    this.legL = new THREE.Group();
    this.legL.position.set(0.12, -0.04, 0);
    this.legR = new THREE.Group();
    this.legR.position.set(-0.12, -0.04, 0);
    body.add(this.legL, this.legR);
    // The slingshot's bones: the frame in the right fist, the pouch wherever the knife hand has it,
    // and the bone in the pouch. In the cloak they're shrunk away, inside the fist and the chest.
    this.slingBone = new THREE.Group();
    this.slingBone.position.set(0, -0.5, 0);
    this.slingBone.scale.setScalar(SLING_HIDE);
    this.armR.add(this.slingBone);
    this.pouchBone = new THREE.Group();
    this.pouchBone.position.set(0, 0.7, 0);
    this.pouchBone.scale.setScalar(SLING_HIDE);
    root.add(this.pouchBone);
    this.ammoBone = new THREE.Group();
    this.ammoBone.position.set(0, -0.004, 0.02);
    this.pouchBone.add(this.ammoBone);
    // The sword's bone. Where it is comes from the knife hand or the back, every frame (placeSword),
    // so it's set as a whole matrix. Until then it's folded away to nothing.
    this.swordBone = new THREE.Group();
    this.swordBone.matrixAutoUpdate = false;
    this.swordBone.matrix.makeScale(SWORD_HIDE, SWORD_HIDE, SWORD_HIDE);
    root.add(this.swordBone);

    // One mesh for the whole figure, on these groups as its bones. Each part's vertices are in
    // that part's own space, so a bone's matrix is all it needs. An ear's are in the head's.
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(parts.position.slice(), 3).setUsage(THREE.DynamicDrawUsage));
    for (const [name, attr] of Object.entries(parts.shared)) geom.setAttribute(name, attr);
    this.geom = geom;
    this.cloakPos = geom.attributes.position;
    this.cloakBase = parts.base;
    this.cloakW = parts.W;
    this.cloakA = parts.A;
    const bones = [body, this.head, this.armL, this.armR, this.legL, this.legR, this.earL, this.earR, this.slingBone, this.pouchBone, this.ammoBone, this.swordBone];
    const inverses = bones.map(() => new THREE.Matrix4());
    inverses[BONE.earL].makeTranslation(-EAR_ROOT[0], -EAR_ROOT[1], -EAR_ROOT[2]);
    inverses[BONE.earR].makeTranslation(EAR_ROOT[0], -EAR_ROOT[1], -EAR_ROOT[2]);
    this.skeleton = new THREE.Skeleton(bones, inverses);
    this.boilU = { value: new THREE.Vector2() };
    this.smearU = { value: new THREE.Vector3() };
    const skinned = (mat, g = geom) => {
      const m = new THREE.SkinnedMesh(g, mat);
      m.frustumCulled = false;
      m.bind(this.skeleton, new THREE.Matrix4());
      root.add(m);
      return m;
    };
    this.keyU = { value: new THREE.Vector3(0, 1, 0) };
    this.keyWant = new THREE.Vector3(0, 1, 0);
    this.keyAt = -1;
    this.litU = { value: 1 }; // the sword's paper: 1 at rest, brighter through a swing
    this.mesh = skinned(foxMaterial(this.boilU, this.smearU, this.keyU, this.litU));
    // The outline draws the same buffers, but stops before the sword's parts that have none.
    const inkGeom = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(geom.attributes)) inkGeom.setAttribute(name, attr);
    inkGeom.setDrawRange(0, parts.inkN);
    this.inkGeom = inkGeom;
    this.inkMesh = skinned(foxInkMaterial(this.boilU, this.smearU), inkGeom);
    this.smear = new FoxSmear(root);

    this.pose = { ...REST };
    this.want = { ...REST };
    this.drawn = { ...REST };
    this.poseV = { ...REST };
    for (const key of Object.keys(this.poseV)) this.poseV[key] = 0;
    this.face = null;
    this.phase = 0;
    this.vel = new THREE.Vector3();
    this.last = null;
    this.atk = null; // { move, def, t, from, W, S, F, total }
    this.atkOut = { ...REST };
    this.shotT = 1;
    this.shotAim = new THREE.Vector3();
    this.shotReal = false;
    this.dodgeT = 1;
    this.dodgeX = 0;
    this.dodgeZ = 0;
    this.cloakT = 1; // the cloak flick, 0 to 1
    this.guardK = 0; // how far the cloak is up as a guard
    this.guardOn = false;
    this.landT = 1;
    this.wasGrounded = true;
    this.aimAmount = 0;
    this.grip = 0; // hands on an edge
    this.grabT = 1;
    this.hand = new THREE.Vector3();
    this.state = 'idle';
    // The slingshot as it's drawn. slingIn is what the rules say (slingshot.js sets it each frame):
    // {out, held, draw 0-1, loaded, aim}. sl is this figure's own clock for it: in the cloak, reaching
    // in and pulling it out, out, putting it away; how far each pose has the body; the band's
    // stretch; the snap after a shot; the bone in the pouch; the cloak's flare.
    this.slingIn = null;
    this.sl = { phase: 'in', t: 0, inW: 0, aimW: 0, show: 0, holdW: 0, draw: 0, d: SLING.rest, fireD: SLING.rest, snap: 1, load: 0, flare: 0, flareV: 0, roll: 0, pitch: 0 };
    this.slAimAt = new THREE.Vector3();
    this.slAimT = 0;
    // Where it is in the world, for the bone that leaves it and the glow on the one loaded.
    this.slingFork = new THREE.Vector3();
    this.slingDir = new THREE.Vector3(0, 0, 1);
    this.slingAmmo = new THREE.Vector3();
    this.slingGlow = 0;
    this.slingDraw = 0;
    // The sword. out: whether it's wanted in the hand. k: how far it is from the back (0) to the
    // hand (1) by the clock, shown: the same as of the last drawing, which is where it's drawn. stow:
    // 0 to 1 through putting it away, reach: the knife hand goes over the shoulder to do it. idle:
    // seconds since a blow or a guard. lit: how hot the blade is, 0 at rest, 1 at a blow's height.
    this.sw = { out: false, k: 0, shown: 0, from: 0, drawT: 1, stow: 1, stowTime: SWORD_STOW, reach: false, idle: 99, lit: 0, placed: false };
    this.carrySword = parts.sword; // the sword lab turns this off: its swords are its own

    // The hand animation's own memory. None of it reaches anything but this figure's look.
    this.seed = 8123 + slot * 977;
    this.drawAcc = 1;
    this.snapNow = true; // draw on this very frame
    this.drew = true;
    this.drawnT = 0;
    this.boilAt = 0;
    this.runIdx = -1;
    this.atkPhase = -1;
    this.airVy = 0;
    this.landK = 1;
    this.jumpT = 1;
    this.gazeAt = { yaw: 0, pitch: 0.02, next: 1.5 + slot * 1.7 };
    this.ears = [{ a: 0, v: 0, z: 0, w: 0, next: 2 + slot }, { a: 0, v: 0, z: 0, w: 0, next: 3.3 - slot }];
    this.earKick = 0;
    this.earSeen = { yaw: 0, pitch: 0, lean: 0 };
    this.hem = { x: 0, z: 0, y: 0, vx: 0, vz: 0, vy: 0 };
    // Smears: where the body and the knife hand have been, a drawing at a time.
    this.trail = new Float32Array(3 * 7);
    this.trailN = 0;
    this.arc = new Float32Array(6 * 9);
    this.arcN = 0;
    this.ring = { on: false, x: 0, y: 0, z: 0, step: 0, k: 1 };
    this.cRobe = new THREE.Color(look.robe).multiplyScalar(0.55);
    this.cAccent = film(look.scarf);
    this.cHem = new THREE.Color(look.hem).multiplyScalar(0.7);
    this.cBlade = new THREE.Color();
    this.buildScarf(look);
  }

  rand() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  buildScarf(look) {
    const count = look.ribbons;
    const n = count === 1 ? 9 : 6;
    this.scarfN = n;
    this.seg = count === 1 ? 0.2 : 0.2;
    this.ribbons = [];
    for (let r = 0; r < count; r++) {
      this.ribbons.push({
        side: count === 1 ? 0 : (r ? 0.075 : -0.075),
        p: new Float32Array(n * 3),
        q: new Float32Array(n * 3),
        h: new Float32Array(n * 3), // as last drawn, measured from where its knot was
        hx: 0, hy: 0, hz: 0,
      });
    }
    // What's drawn is a stroke through the cloth's points, with one more between each pair so it
    // bends like a loaded brush instead of a chain of flat planks.
    const nodes = n * 2 - 1;
    this.scarfNodes = nodes;
    this.scarfMid = new Float32Array(nodes * 3);
    const verts = count * nodes * 2;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
    const index = [];
    for (let r = 0; r < count; r++) {
      for (let i = 0; i < nodes - 1; i++) {
        const a = (r * nodes + i) * 2;
        index.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
    }
    g.setIndex(index);
    // Heaviest at the neck, deeper as it runs out. The brush does the rest.
    const tone = new Float32Array(verts * 3);
    const c0 = film(look.scarf);
    const along = new Float32Array(verts);
    const paintAt = new Float32Array(verts * 3);
    for (let v = 0; v < verts; v++) {
      const i = Math.floor(v / 2) % nodes;
      const r = Math.floor(v / (nodes * 2));
      const u = i / (nodes - 1);
      const k = 1.04 - u * 0.2;
      tone[v * 3] = c0.r * k; tone[v * 3 + 1] = c0.g * k; tone[v * 3 + 2] = c0.b * k;
      along[v] = u;
      // Each ribbon drags its own band of the loaded brush, from its own place on it.
      paintAt[v * 3] = i * 0.105 + r * 0.37;
      paintAt[v * 3 + 1] = LOADED_BANDS[(r + (this.slot ?? 0)) % LOADED_BANDS.length] + (v % 2) * LOADED_SPAN;
      paintAt[v * 3 + 2] = LAYER.LOADED;
    }
    g.setAttribute('color', new THREE.BufferAttribute(tone, 3));
    g.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
    g.setAttribute('aTone', new THREE.BufferAttribute(paintAt, 3));
    const m = new THREE.Mesh(g, foxScarfMaterial(this.boilU ?? STILL, look.scarfDepth));
    // Its vertices are written in world space, so it ignores the figure's transform.
    m.matrixAutoUpdate = false;
    m.matrixWorldAutoUpdate = false;
    m.frustumCulled = false;
    // It turns to whoever's looking, as a stroke on a canvas would. A frame old is close enough.
    // Below the street is the mirror's camera, and that's not who's looking.
    this.eye = AIR_EYE.clone();
    m.onBeforeRender = (renderer, scene, camera) => {
      const e = camera.matrixWorld.elements;
      if (e[13] > -0.01) this.eye.set(e[12], e[13], e[14]);
    };
    this.scarf = m;
    this.scarfReady = false;
    this.root.add(m);
  }

  // Starts a blow right away. If one is still playing, this one picks up from wherever
  // that left the body, so a chain flows instead of snapping back to the rest pose.
  strike(move = 'slash') {
    const def = ATTACKS[move] ?? ATTACKS.slash;
    const mv = CONFIG.melee.moves[move] ?? CONFIG.melee.moves.slash;
    this.atk = {
      move, def, t: 0,
      from: this.atk ? { ...this.atkOut } : null,
      wind: mv.wind,
      swing: Math.max(0.1, mv.active),
      recover: mv.recover,
      total: mv.wind + Math.max(0.1, mv.active) + mv.recover + 0.12,
    };
    this.cBlade.copy(film(bladeColor(this.slot, move)));
    // Drawn and swung in one motion: off the back on the way up into the wind-up, in the hand at its top.
    const W = this.sw;
    if (!W.out || W.k < 1) { W.from = W.k; W.drawT = 0; }
    W.out = true;
    W.stow = 1;
    W.idle = 0;
    this.snapNow = true;
    this.arcN = 0;
    this.earKick += 0.22;
  }

  // The band lets go toward the aim. A null target is a dry fire: it snaps, and nothing goes.
  // charge is how far it was drawn, 0 to 1.
  shoot(target, charge = 0) {
    this.shotT = 0;
    this.shotReal = !!target;
    if (target) this.shotAim.set(target.x, target.y, target.z);
    this.snapNow = true;
    const S = this.sl;
    // Someone the rules don't tell us about (Kite) just has it out, already drawn.
    if (S.phase !== 'out') {
      S.phase = 'out';
      S.t = 0;
      S.show = 1;
      S.aimW = 1;
      S.inW = 0;
      S.d = SLING.rest + SLING.pull * 0.6;
    }
    S.fireD = S.d;
    S.snap = 0;
    S.draw = 0;
    S.load = 0;
    if (target) {
      this.slAimAt.set(target.x, target.y, target.z);
      this.slAimT = 0.45;
    }
    this.earKick += 0.1 + 0.18 * charge;
  }

  // The free arm snaps the cloak out across the front.
  cloakFlick() {
    this.cloakT = 0;
    this.snapNow = true;
    this.earKick += 0.2;
  }

  // Held: the cloak drawn up stiff in front, like a sheet of canvas.
  setGuard(on) {
    if (on !== this.guardOn) this.snapNow = true;
    this.guardOn = on;
  }

  dodge(dx, dz) {
    this.dodgeT = 0;
    this.dodgeX = dx;
    this.dodgeZ = dz;
    this.snapNow = true;
    this.trailN = 0;
    this.earKick += 0.3;
  }

  // Freezes how the figure stands right now into a flat-colored after-image: one draw, and the
  // bones are copied once, so it does no animation at all.
  fillGhost(g, color) {
    if (!g.mat) g.mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.6), transparent: true, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide });
    if (!g.fox) {
      const skeleton = new THREE.Skeleton(this.skeleton.bones.map(() => new THREE.Bone()), this.skeleton.boneInverses);
      skeleton.computeBoneTexture();
      skeleton.update = () => {}; // holds still: nothing but this writes its matrices
      const mesh = new THREE.SkinnedMesh(this.geom, g.mat);
      mesh.bindMode = THREE.AttachedBindMode;
      mesh.skeleton = skeleton;
      mesh.frustumCulled = false;
      g.group.add(mesh);
      g.meshes.push(mesh); // a GLB arriving later hides everything listed here
      g.fox = { skeleton, mesh };
    }
    this.root.updateMatrixWorld(true);
    this.skeleton.update();
    g.fox.mesh.geometry = this.geom;
    g.fox.skeleton.boneMatrices.set(this.skeleton.boneMatrices);
    g.fox.skeleton.boneTexture.needsUpdate = true;
    g.mat.color.set(color).multiplyScalar(1.6);
    g.group.matrix.identity();
    g.group.matrixWorldNeedsUpdate = true;
  }

  // The body the blow is asking for, on top of base (the pose its state wants).
  attackPose(base) {
    const a = this.atk;
    const out = this.atkOut;
    const { W, S, F } = a.def;
    const tw = a.t - a.wind;
    const ts = tw - a.swing;
    let A;
    let B;
    let k;
    if (a.t < a.wind) {
      A = a.from ?? base;
      B = W;
      // Gets to the wind-up early and holds it there, so the blow has something to snap from.
      const q = Math.min(1, a.t / (a.wind * 0.6));
      k = 1 - (1 - q) * (1 - q);
    } else if (tw < a.swing) {
      A = W;
      B = S;
      // The first drawing is the smear, halfway there. The next is past it. Then it's held.
      const q = tw / a.swing;
      k = tw < 0.02 ? 0.55 : q < 0.6 ? 1.07 : 1;
    } else {
      A = S;
      B = F;
      // One drawing more on the blow, then the follow-through.
      k = ts < 0.04 ? 0 : Math.min(1, (ts - 0.04) / Math.max(0.05, a.recover * 0.5));
      k = 1 - (1 - k) * (1 - k);
    }
    // The last stretch hands the body back to whatever it was doing.
    const tailAt = a.total - 0.18;
    const w = a.t > tailAt ? 1 - Math.min(1, (a.t - tailAt) / 0.18) : 1;
    const hand = w * w * (3 - 2 * w);
    for (const key of ATTACK_KEYS) {
      const va = A[key] ?? base[key];
      const vb = B[key] ?? base[key];
      out[key] = base[key] + (va + (vb - va) * k - base[key]) * hand;
    }
    if (a.def.spin) {
      const q = Math.max(0, Math.min(1, tw / (a.swing + a.recover * 0.8)));
      out.twist += (1 - (1 - q) * (1 - q)) * a.def.spin * Math.PI * 2;
    }
    return out;
  }

  // ---- the sword, on this figure's own clock ----
  // Out for a blow or a guard, back after a few quiet seconds or when the hands are wanted.
  stepSword(o, dt, state, striking) {
    const W = this.sw;
    if (!this.parts.sword) return;
    // On the Coil's back (carried) the hands are free between blows, as on the ground: a blow's
    // sword stays out for the usual quiet, then goes back over the shoulder. The line that put you
    // there stowed it, so riding with no blows it's on the back.
    const busy = SWORD_BUSY.has(state) || !!o.still || this.sl.phase !== 'in';
    // A guard on the hook, a ledge or a wall is the cloak alone: the sword stays on the back. So is
    // one on the Coil.
    const guard = this.guardOn && !busy && !o.carry;
    if (striking || guard) W.idle = 0;
    else W.idle += dt;
    if (guard && !W.out) {
      W.out = true;
      W.from = W.k;
      W.drawT = 0;
      W.stow = 1;
      this.snapNow = true;
    }
    if (W.out && !striking && !guard && (busy || W.idle > SWORD_STOW_AFTER)) {
      W.out = false;
      W.from = W.k;
      W.stow = 0;
      W.reach = !busy && W.k > 0.5;
      W.stowTime = W.reach ? SWORD_STOW : SWORD_STOW_QUICK;
      this.snapNow = true;
    }
    if (W.out) {
      const a = this.atk;
      // A blow's draw goes by the blow's own clock; a guard's by its own.
      const p = striking && W.drawT < 1 ? SWORD_DRAW_FROM + (1 - SWORD_DRAW_FROM) * (a.t / Math.max(1e-3, a.wind * SWORD_DRAW)) : (W.drawT = Math.min(1, W.drawT + dt / SWORD_GUARD_DRAW));
      W.k = W.from + (1 - W.from) * Math.min(1, p);
      if (W.k >= 1) W.drawT = 1;
    } else {
      W.stow = Math.min(1, W.stow + dt / W.stowTime);
      // Over the shoulder it stays in the hand until the hand is there, then it's let go onto the back.
      W.k = W.reach ? W.from * (1 - ss01((W.stow - 0.45) / 0.45)) : W.from * (1 - ss01(W.stow));
    }
    // How hot the blade is: warming through the wind-up, full on the blow, cooling through the recovery.
    const a = this.atk;
    let lit = 0;
    if (a) {
      const end = a.wind + a.swing;
      lit = a.t < a.wind ? 0.5 * (a.t / Math.max(a.wind, 1e-3)) : a.t < end ? 1 : Math.max(0, 1 - (a.t - end) / (a.recover + 0.12));
    }
    W.lit = lit;
    // It breathes a little, as a lantern's flame does.
    this.litU.value = (1 + SWORD_LIT * lit) * (0.97 + 0.03 * Math.sin(o.t * 5.3) * Math.sin(o.t * 3.1));
  }

  // Where the sword is this frame, from where it was last drawn: in the knife hand, its wrist turned
  // for the blow, or on the back, or between the two.
  placeSword() {
    const W = this.sw;
    // On the lower rungs the world's ink lines go, and so does the sword's own outline.
    const inkTo = FIGURE.quality >= 2 ? this.parts.swordAt : this.parts.inkN;
    if (this.inkGeom.drawRange.count !== inkTo) this.inkGeom.setDrawRange(0, inkTo);
    if (!this.carrySword) {
      if (this.parts.sword && W.placed !== 'off') {
        this.swordBone.matrix.makeScale(SWORD_HIDE, SWORD_HIDE, SWORD_HIDE);
        this.swordBone.matrixWorldNeedsUpdate = true;
        W.placed = 'off';
      }
      return;
    }
    if (this.drew || !W.placed) {
      W.shown = W.k;
      W.wrist = this.atk ? Math.min(1, W.lit * 2) : 0;
      W.placed = true;
    }
    const e = ss01(W.shown);
    swInv.copy(this.root.matrixWorld).invert();
    const sb = this.swordBone;
    if (e < 1) swM.multiplyMatrices(swInv, this.body.matrixWorld).multiply(SWORD_BACK);
    if (e > 0) {
      const w = this.atk ? (WRIST[this.atk.move] ?? WRIST.slash) : null;
      const k = w ? W.wrist : 0;
      swE.set(GRIP.pitch + ((w?.pitch ?? GRIP.pitch) - GRIP.pitch) * k, GRIP.yaw + ((w?.yaw ?? GRIP.yaw) - GRIP.yaw) * k, GRIP.roll);
      swM2.compose(GRIP_POS, swQ.setFromEuler(swE), ONE);
      swM2.premultiply(this.armL.matrixWorld).premultiply(swInv);
    }
    if (e <= 0) sb.matrix.copy(swM);
    else if (e >= 1) sb.matrix.copy(swM2);
    else {
      swM.decompose(swP, swQ, swS);
      swM2.decompose(swP2, swQ2, swS2);
      sb.matrix.compose(swP.lerp(swP2, e), swQ.slerp(swQ2, e), swS.lerp(swS2, e));
    }
    sb.matrixWorldNeedsUpdate = true;
    sb.updateMatrixWorld();
  }

  // Putting it away: the knife hand goes up over the shoulder for it, then comes back down.
  swordPose(P, state) {
    const W = this.sw;
    if (W.out || !W.reach || W.stow >= 1 || state === 'downed' || state === 'sit') return 0;
    const w = Math.sin(Math.PI * Math.min(1, W.stow / 0.9));
    for (const key of SWORD_REACH_KEYS) P[key] += (SWORD_REACH[key] - P[key]) * w;
    return 26;
  }

  // The blade's path through a blow, for the strokes that run along it (combat.js): from the top of
  // the wind-up, through the blow and into the follow-through, as the drawings between would have it.
  // The body and the knife arm are blended between the blow's poses the way attackPose blends them,
  // over what this figure's state has it doing, with the wrist turned for the blow; a reel's spin
  // goes round with the torso. Each of the n places is two points on the blade's line, fIn and fOut
  // of the way from the guard to the tip (past 1 is beyond it), in the world as the figure stands
  // now. from: how far into the blow it starts, 0 the top of the wind-up and 1 the blow. Nothing
  // about the figure itself changes.
  swingPath(move, fIn, fOut, n, out = [], from = 0) {
    const def = ATTACKS[move] ?? ATTACKS.slash;
    const mv = CONFIG.melee.moves[move] ?? CONFIG.melee.moves.slash;
    const swing = Math.max(0.1, mv.active);
    const spinT = swing + mv.recover * 0.8;
    const end = def.spin ? spinT : swing + mv.recover * 0.5;
    if (!this.pathRig) {
      const root = new THREE.Object3D();
      const body = new THREE.Object3D();
      const arm = new THREE.Object3D();
      const hand = new THREE.Object3D();
      arm.position.copy(this.armL.position);
      hand.position.copy(GRIP_POS);
      root.add(body);
      body.add(arm);
      arm.add(hand);
      this.pathRig = { root, body, arm, hand };
    }
    const R = this.pathRig;
    R.root.position.copy(this.root.position);
    R.root.quaternion.copy(this.root.quaternion);
    const wr = WRIST[move] ?? WRIST.slash;
    R.hand.rotation.set(wr.pitch, wr.yaw, GRIP.roll);
    const c = this.pose;
    const P = (this.pathPose ??= {});
    const L = LANTERN;
    const t0 = from * swing;
    for (let j = 0; j < n; j++) {
      const tw = t0 + (j / (n - 1)) * (end - t0);
      const into = tw < swing;
      const A = into ? def.W : def.S;
      const B = into ? def.S : def.F;
      const k = into ? tw / swing : ss01((tw - swing) / Math.max(0.05, end - swing));
      for (const key of PATH_KEYS) {
        const va = A[key] ?? c[key];
        const vb = B[key] ?? c[key];
        P[key] = va + (vb - va) * k;
      }
      if (def.spin) {
        const q = Math.min(1, tw / spinT);
        P.twist += (1 - (1 - q) * (1 - q)) * def.spin * TAU;
      }
      R.body.position.set(0, P.bodyY, c.bodyZ);
      R.body.rotation.set(P.lean, P.twist, P.roll);
      R.body.scale.set(2 - P.squash, P.squash, 2 - P.squash);
      R.arm.rotation.set(-P.armLf, 0, P.armLs);
      R.root.updateMatrixWorld(true);
      const s = (out[j] ??= { i: new THREE.Vector3(), o: new THREE.Vector3() });
      R.hand.localToWorld(s.i.set(0, L.tipY * fIn, L.base + (L.tip - L.base) * fIn));
      R.hand.localToWorld(s.o.set(0, L.tipY * fOut, L.base + (L.tip - L.base) * fOut));
    }
    out.length = n;
    return out;
  }

  // ---- the slingshot, on this figure's own clock ----
  // Follows what the rules say (slingIn): reach under the cloak, pull it out, hold it, tuck it away.
  // Returns 0 while it's in the cloak, 1 out, 2 when the figure should face where it's aiming.
  stepSling(o, dt, state, striking) {
    const S = this.sl;
    const I = this.slingIn;
    const able = state !== 'downed' && state !== 'sit' && !o.still;
    const want = able && !!I?.out;
    const was = S.phase;
    const t0 = S.t;
    if (S.phase === 'in') {
      if (want) {
        S.phase = 'reach';
        S.t = 0;
      }
    } else if (S.phase === 'reach') {
      if (!want) {
        S.phase = 'stow';
        S.t = 0.3;
      } else {
        S.t += dt / SLING_REACH;
        if (t0 < SLING_OPEN_PEAK && S.t >= SLING_OPEN_PEAK) this.snapNow = true; // a drawing with the cloak at its widest
        if (S.t >= 1) { S.phase = 'out'; S.t = 0; }
      }
    } else if (S.phase === 'out') {
      if (!want) { S.phase = 'stow'; S.t = 0; }
    } else if (want) {
      S.phase = 'reach';
      S.t = 0.3;
    } else {
      S.t += dt / SLING_STOW;
      if (S.t >= 1) { S.phase = 'in'; S.t = 0; }
    }
    if (S.phase !== was) this.snapNow = true;

    // How much of each pose, and how big the slingshot is: it grows out of the cloak's edge.
    const T = S.t;
    if (S.phase === 'reach') {
      S.inW = T < 0.42 ? ss01(T / 0.34) : 1 - ss01((T - 0.42) / 0.5);
      S.aimW = ss01((T - 0.42) / 0.58);
      S.show = popOut((T - 0.38) / 0.36);
    } else if (S.phase === 'out') {
      S.inW = 0; S.aimW = 1; S.show = 1;
    } else if (S.phase === 'stow') {
      S.aimW = 1 - ss01(T / 0.5);
      S.inW = T < 0.62 ? ss01((T - 0.12) / 0.4) : 1 - ss01((T - 0.62) / 0.38);
      S.show = 1 - ss01((T - 0.3) / 0.3);
    } else {
      S.inW = 0; S.aimW = 0; S.show = 0;
    }

    // The band follows the draw, and goes with a snap. The knife hand lets go of the pouch for the
    // snap, then comes back to it, and a bone drops in once the next one's loaded.
    const out = S.phase === 'out' && !striking;
    const wantDraw = out && S.snap >= 1 ? (I?.draw ?? 0) : 0;
    S.draw += (wantDraw - S.draw) * damp(wantDraw > S.draw ? 24 : 34, dt);
    S.snap = Math.min(1, S.snap + dt / SLING_SNAP);
    S.holdW += ((out && S.snap > 0.7 ? 1 : 0) - S.holdW) * damp(S.snap < 0.7 ? 40 : 14, dt);
    S.load = out && I?.loaded && S.snap >= 1 && S.holdW > 0.6 ? Math.min(1, S.load + dt / 0.09) : 0;
    this.slAimT = Math.max(0, this.slAimT - dt);
    // The cloak: its front on the figure's right is lifted open by the hand going under it, and held
    // open while the hand's in there. Once the slingshot's coming out it falls shut, swinging past
    // and back. Putting it away opens it again, less.
    let open = 0;
    if (S.phase === 'reach') open = T < SLING_OPEN_UNTIL ? ss01(T / 0.22) : 0;
    else if (S.phase === 'stow') open = SLING_STOW_OPEN * S.inW;
    if (open > S.flare) {
      S.flare += (open - S.flare) * damp(40, dt);
      S.flareV = 0;
    } else {
      S.flareV += (-260 * (S.flare - open) - 15 * S.flareV) * dt;
      S.flare += S.flareV * dt;
    }
    if (S.phase === 'in') return 0;
    return S.phase === 'reach' || S.snap < 1 || S.draw > 0.02 || I?.held ? 2 : 1;
  }

  // Where the slingshot is this frame: upright in the fist, the pouch drawn back along the shot, the
  // knife hand on the pouch, and the places the bone leaves from and its glow sits.
  placeSling(striking) {
    const S = this.sl;
    const sb = this.slingBone;
    const pb = this.pouchBone;
    const show = S.show;
    if (show <= 0.002) {
      if (sb.scale.x !== SLING_HIDE) {
        sb.scale.setScalar(SLING_HIDE);
        pb.scale.setScalar(SLING_HIDE);
        pb.position.set(0, 0.7, 0); // inside the chest
        pb.quaternion.identity();
      }
      this.slingGlow = 0;
      this.slingDraw = 0;
      this.armR.localToWorld(this.slingFork.set(0, -0.5, 0));
      return;
    }
    // The snap kicks the slingshot arm up a little.
    if (S.snap < 1 && !striking) {
      this.armR.rotateX(-0.32 * Math.sin(S.snap * Math.PI) * (1 - S.snap));
      this.armR.updateMatrixWorld(true);
    }
    // Upright in the fist whichever way the arm points, as far as it can be: turned about the arm
    // so the fork's top is toward the sky. Straight up or down there's no telling, so it keeps its turn.
    this.armR.getWorldQuaternion(tmpQ).invert();
    tmpV.set(0, 1, 0).applyQuaternion(tmpQ);
    if (Math.abs(tmpV.y) < 0.94) S.roll = Math.atan2(tmpV.x, tmpV.z);
    sb.rotation.set(0, S.roll - SLING_CANT, 0);
    sb.scale.setScalar(Math.max(SLING_HIDE, show));
    sb.updateMatrixWorld(true);
    const fork = this.slingFork.set(0, 0.012, SLING.top - 0.006);
    sb.localToWorld(fork);
    const dir = this.slingDir.set(0, -1, 0).transformDirection(sb.matrixWorld);
    S.pitch = Math.asin(clamp(dir.y, -1, 1));
    // How far behind the fork the pouch is: the first of the pull is the easiest. Let go, it goes
    // through the fork and out the far side, then back, wobbling to rest.
    let d = SLING.rest + SLING.pull * (1 - (1 - S.draw) ** 2);
    if (S.snap < 1) {
      const u = S.snap;
      d = u < 0.2 ? S.fireD + (-0.11 - S.fireD) * ss01(u / 0.2) : SLING.rest + (-0.11 - SLING.rest) * Math.exp(-(u - 0.2) * 8) * Math.cos((u - 0.2) * 24);
    }
    S.d = d;
    // And a draw comes back to the cheek on the slingshot's side, not the middle of the face.
    const cheek = SLING.cheek * (1 - (1 - S.draw) ** 2) * show;
    tmpV3.set(0, 1, 0).cross(dir).negate().normalize(); // the figure's right, across the shot
    tmpV.copy(fork).addScaledVector(dir, -d * show).addScaledVector(tmpV3, cheek);
    this.root.worldToLocal(pb.position.copy(tmpV));
    sb.getWorldQuaternion(tmpQ);
    this.root.getWorldQuaternion(tmpQ2).invert();
    pb.quaternion.copy(tmpQ2).multiply(tmpQ);
    pb.scale.setScalar(Math.max(SLING_HIDE, show));
    this.ammoBone.scale.setScalar(Math.max(SLING_HIDE, S.load));
    pb.updateMatrixWorld(true);
    // The knife hand pinches the pouch, just behind it. No elbows: a close hand is a shorter arm.
    const hold = S.holdW * (1 - this.grip) * show;
    if (hold > 0.01) {
      const arm = this.armL;
      arm.getWorldPosition(tmpV2);
      tmpV3.copy(tmpV).addScaledVector(dir, -0.035).sub(tmpV2);
      const reach = tmpV3.length();
      if (reach > 1e-3) {
        this.body.getWorldQuaternion(tmpQ).invert();
        tmpV3.divideScalar(reach).applyQuaternion(tmpQ);
        arm.quaternion.slerp(tmpQ2.setFromUnitVectors(DOWN, tmpV3), hold);
        arm.scale.y = 1 + (clamp(reach / ARM_LENGTH, 0.42, 1.2) - 1) * hold;
        arm.updateMatrixWorld(true);
      }
    }
    this.ammoBone.getWorldPosition(this.slingAmmo);
    this.slingGlow = S.load * show;
    this.slingDraw = S.draw;
  }

  // o: {dt, t, x, y, z, yaw, vy, grounded, hook, ledge, downed, sit, gaze, lookUp, still}
  update(o) {
    const dt = Math.min(o.dt, 0.05);
    const root = this.root;
    const body = this.body;

    // Observed motion, because remote players only arrive as positions.
    if (!this.last) this.last = { x: o.x, y: o.y, z: o.z };
    // On something that carries you, only your own steps count as moving.
    if (o.carry) { this.last.x += o.carry.x; this.last.y += o.carry.y; this.last.z += o.carry.z; }
    const jumpDist = Math.hypot(o.x - this.last.x, o.y - this.last.y, o.z - this.last.z);
    const teleported = jumpDist > 5;
    const k = damp(12, dt);
    if (teleported) {
      this.vel.set(0, 0, 0);
      this.scarfReady = false;
    } else {
      const inv = 1 / Math.max(dt, 1e-3);
      this.vel.x += ((o.x - this.last.x) * inv - this.vel.x) * k;
      this.vel.y += ((o.y - this.last.y) * inv - this.vel.y) * k;
      this.vel.z += ((o.z - this.last.z) * inv - this.vel.z) * k;
    }
    this.last.x = o.x; this.last.y = o.y; this.last.z = o.z;
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const vy = o.vy ?? this.vel.y;

    // Which state are we in?
    let state = 'idle';
    if (o.sit) state = 'sit';
    else if (o.downed) state = 'downed';
    else if (o.ledge) state = o.ledge.ph === 0 ? 'ledgeHang' : 'pullUp';
    else if (o.hook) state = o.hook.hang ? 'hang' : 'reel';
    else if (!o.grounded) state = vy > 0.5 ? 'jump' : 'fall';
    else if (hs > 1.1) state = 'run';
    // How far through the pull: 0 hanging, up the wall to 1 at the top, 2 when over it.
    let pull = 0;
    if (o.ledge) {
      const L = o.ledge;
      const up = (o.y - L.hy) / Math.max(0.01, L.cy - L.hy);
      const over = ((L.hx - o.x) * L.nx + (L.hz - o.z) * L.nz) / Math.max(0.01, 0.97);
      pull = clamp(up, 0, 1) + clamp(over, 0, 1);
      if (state === 'pullUp' && pull < 1) state = 'climb';
      if (this.state !== 'ledgeHang' && state === 'ledgeHang') this.grabT = 0;
    }
    this.grabT = Math.min(1, this.grabT + dt / 0.3);
    if (state !== this.state) {
      this.snapNow = true;
      if (state === 'jump') { this.jumpT = 0; this.earKick += 0.25; }
      if (state === 'ledgeHang') this.earKick -= 0.2;
    }
    this.state = state;

    // Coming off a ledge isn't a landing: the feet were placed.
    if (!o.grounded) this.airVy = Math.min(this.airVy, vy, this.vel.y);
    if (o.grounded && !this.wasGrounded && state !== 'sit' && !this.wasOnLedge) {
      this.landT = 0;
      this.landK = clamp(-this.airVy / 16, 0.35, 1.25);
      this.snapNow = true;
      this.earKick -= 0.4 * this.landK;
      if (this.landK > 0.55) { const R = this.ring; R.on = true; R.x = o.x; R.y = o.y; R.z = o.z; R.step = 0; R.k = this.landK; }
    }
    if (o.grounded) this.airVy = 0;
    this.wasOnLedge = !!o.ledge;
    this.wasGrounded = o.grounded;
    this.landT = Math.min(1, this.landT + dt / 0.26);
    this.jumpT = Math.min(1, this.jumpT + dt / 0.14);
    if (this.atk) {
      this.atk.t += dt;
      if (this.atk.t >= this.atk.total) this.atk = null;
    }
    // A blow's phases each start on a drawing of their own, on the frame they begin.
    const atkPhase = this.atk ? (this.atk.t < this.atk.wind ? 0 : this.atk.t < this.atk.wind + this.atk.swing ? 1 : 2) : -1;
    if (atkPhase !== this.atkPhase) { this.atkPhase = atkPhase; this.snapNow = true; }
    const striking = !!this.atk;
    this.shotT = Math.min(1, this.shotT + dt / SHOT_TIME);
    this.dodgeT = Math.min(1, this.dodgeT + dt / DODGE_TIME);
    this.cloakT = Math.min(1, this.cloakT + dt / CLOAK_FLICK);
    this.guardK += ((this.guardOn ? 1 : 0) - this.guardK) * damp(this.guardOn ? 22 : 9, dt);
    const shooting = this.shotT < 1;
    const dodging = this.dodgeT < 1;
    const slinging = this.stepSling(o, dt, state, striking);
    this.stepSword(o, dt, state, striking);

    // Which way to face: the line, the blow, the way you're going, else stay put.
    if (this.face === null) this.face = o.faceYaw ?? o.yaw;
    let wantFace = this.face;
    let faceRate = 11;
    if (o.sit) wantFace = o.faceYaw ?? Math.PI;
    else if (o.ledge) {
      wantFace = Math.atan2(-o.ledge.nx, -o.ledge.nz);
      faceRate = 24;
    } else if (o.hook) {
      wantFace = Math.atan2(o.hook.x - o.x, o.hook.z - o.z);
      faceRate = 14;
    } else if (striking || shooting || dodging || slinging > 1) {
      wantFace = o.yaw;
      faceRate = 30;
    } else if (hs > 1.2 && o.grounded && !o.downed) {
      wantFace = Math.atan2(this.vel.x, this.vel.z);
    }
    this.face += angleTo(this.face, wantFace) * damp(faceRate, dt);
    root.position.set(o.x, o.y, o.z);
    root.rotation.set(0, this.face, 0);
    // ---- is this frame a new drawing? ----
    const t = o.t;
    if (state === 'run') this.phase += hs * dt * 2.25;
    this.drawAcc += dt;
    let draw = this.snapNow || this.drawAcc >= (HELD.has(state) && !striking && !shooting && !dodging && !slinging ? THREES : TWOS);
    if (state === 'run' && !striking && !shooting && !dodging && !slinging) {
      // The run draws when the feet reach their next key, however fast that is.
      const idx = Math.floor(this.phase / (Math.PI / 4));
      draw = this.snapNow || idx !== this.runIdx || this.drawAcc > 0.1;
      this.runIdx = idx;
    }
    if (o.still) draw = this.snapNow || o.still.fresh; // the last painting draws when the picture does
    this.drew = draw;
    if (draw) {
      this.snapNow = false;
      this.drawAcc = 0;
      this.drawPose(o, state, t, pull, hs, vy, striking, dodging);
    }

    // ---- what moves every frame: the arms that aim and the arms that hold ----
    const f = this.drawn;
    this.armL.rotation.set(-f.armLf, 0, f.armLs);
    this.armR.rotation.set(-f.armRf, 0, -f.armRs);
    // The right arm: posed, pointing straight along the line, or holding the slingshot out at the aim.
    const hook = o.hook;
    const SL = this.sl;
    const slingAim = !hook && !striking && SL.aimW > 0.001 ? (this.slAimT > 0 ? this.slAimAt : this.slingIn?.aim) : null;
    const point = hook ?? slingAim ?? (shooting && this.shotReal ? this.shotAim : null);
    if (slingAim) this.aimAmount = SL.aimW; // the pull-out's own arc, so the arm is never late to it
    else this.aimAmount += ((point ? 1 : 0) - this.aimAmount) * damp(shooting ? 60 : 26, dt);
    root.updateMatrixWorld(true);
    if (point && this.aimAmount > 0.01) {
      this.armR.getWorldPosition(tmpV);
      tmpV2.set(point.x - tmpV.x, point.y - tmpV.y, point.z - tmpV.z);
      if (tmpV2.lengthSq() > 1e-4) {
        tmpV2.normalize();
        body.getWorldQuaternion(tmpQ).invert();
        tmpV2.applyQuaternion(tmpQ);
        tmpQ.setFromUnitVectors(DOWN, tmpV2);
        this.armR.quaternion.slerp(tmpQ, this.aimAmount);
        this.armR.updateMatrixWorld(true);
      }
    }
    // On an edge both palms stay where they landed, and the arms reach for them. There are
    // no elbows, so a close hand shortens the arm instead, which reads as a bent one.
    const holding = o.ledge && pull < 1.72;
    this.grip += ((holding ? 1 : 0) - this.grip) * damp(holding ? 40 : 18, dt);
    if (o.ledge) this.lastEdge = o.ledge;
    if (this.grip > 0.01 && this.lastEdge) {
      const L = this.lastEdge;
      const lx = -L.nz; // along the edge
      const lz = L.nx;
      body.getWorldQuaternion(tmpQ).invert();
      for (const [arm, side] of [[this.armL, 1], [this.armR, -1]]) {
        arm.getWorldPosition(tmpV);
        // Palm flat on the top, just inside the lip. Facing the wall, +x on the body is its left.
        const sign = (lx * Math.cos(this.face) - lz * Math.sin(this.face)) >= 0 ? side : -side;
        tmpV2.set(L.ex + lx * sign * 0.24 - L.nx * 0.06, L.top + 0.06, L.ez + lz * sign * 0.24 - L.nz * 0.06).sub(tmpV);
        const reach = tmpV2.length();
        if (reach < 1e-3) continue;
        tmpV3.copy(tmpV2).divideScalar(reach).applyQuaternion(tmpQ);
        arm.quaternion.slerp(tmpQ2.setFromUnitVectors(DOWN, tmpV3), this.grip);
        arm.scale.y = 1 + (clamp(reach / ARM_LENGTH, 0.42, 1.2) - 1) * this.grip;
      }
      this.armL.updateMatrixWorld(true);
      this.armR.updateMatrixWorld(true);
    } else {
      this.armL.scale.y = 1;
      this.armR.scale.y = o.still ? o.still.armLen : 1; // the last painting draws this one itself for a moment
    }
    this.placeSling(striking);
    this.hand.set(0, -0.62, 0.055);
    this.armR.localToWorld(this.hand);

    this.placeSword();

    this.moveScarf(o, dt, t, state);
    this.paintSmears(o, state, hs, striking, dodging);

    // Which way the level's light is from here. Looked up now and then, and eased, so it doesn't
    // jump from one lamp to the next.
    if (t - this.keyAt > 0.2 || t < this.keyAt) {
      this.keyAt = t;
      levelKey(o.x, o.y, o.z, this.keyWant);
    }
    this.keyU.value.lerp(this.keyWant, damp(5, dt)).normalize();
  }

  // One drawing: works out the pose this state wants and commits the body to it. It stays there
  // until the next one.
  drawPose(o, state, t, pull, hs, vy, striking, dodging) {
    const body = this.body;
    const fs = Math.sin(this.face);
    const fc = Math.cos(this.face);
    const localZ = this.vel.x * fs + this.vel.z * fc;
    const localX = this.vel.x * fc - this.vel.z * fs;
    this.drawnT = t;

    const P = this.want;
    Object.assign(P, REST);
    let rate = 16;
    const run = clamp(hs / 8.5, 0, 1);
    if (state === 'idle') {
      // A breath in four held drawings, and a look around now and then: a snap, then a hold.
      const breathe = [0, 0.55, 1, 0.45][Math.floor(t / 0.78 + this.slot) % 4];
      const G = this.gazeAt;
      if (t >= G.next) {
        G.next = t + 1.8 + this.rand() * 4.2;
        G.yaw = LOOK_YAWS[Math.floor(this.rand() * LOOK_YAWS.length)];
        G.pitch = 0.02 + (this.rand() - 0.5) * 0.16;
        this.earKick += 0.14;
      }
      P.bodyY = 0.489 + breathe * 0.012;
      P.squash = 0.992 + breathe * 0.016;
      P.headYaw = G.yaw;
      P.headPitch = o.lookUp ? -0.42 : G.pitch - breathe * 0.02;
      P.armLs = 0.14 + breathe * 0.025;
      P.armRs = 0.14 + breathe * 0.025;
      P.armRf = 0.1;
    } else if (state === 'run') {
      const idx = ((Math.floor(this.phase / (Math.PI / 4)) % 8) + 8) % 8;
      const K = RUN_KEYS[idx % 4];
      const side = idx < 4 ? 1 : -1;
      // A slow walk is the same drawings, smaller.
      const big = 0.45 + 0.55 * run;
      P.bodyY = 0.5 + (K.bodyY - 0.5) * big;
      P.lean = K.lean * run;
      P.roll = K.roll * side * big;
      P.twist = K.twist * side * big;
      P.headPitch = -0.24 * run;
      P.headYaw = K.headYaw * side * big;
      P.legLf = (side > 0 ? K.legA : K.legB) * big;
      P.legRf = (side > 0 ? K.legB : K.legA) * big;
      P.armLf = (side > 0 ? K.armA : K.armB) * big - 0.1;
      P.armRf = (side > 0 ? K.armB : K.armA) * big - 0.1;
      P.armLs = 0.24;
      P.armRs = 0.24;
      P.squash = 1 + (K.squash - 1) * big;
      rate = 26;
    } else if (state === 'jump') {
      // Stretched off the ground for the first drawings, then tucked.
      const leap = 1 - this.jumpT;
      P.bodyY = 0.5 + leap * 0.04;
      P.lean = 0.12 - leap * 0.1;
      P.legLf = 0.95 - leap * 0.45;
      P.legRf = -0.4 - leap * 0.2;
      P.armLf = -0.55 + leap * 0.8;
      P.armLs = 0.75;
      P.armRf = 0.5 + leap * 0.4;
      P.armRs = 0.55;
      P.headPitch = -0.22;
      P.squash = 1.04 + leap * 0.14;
      rate = 22;
    } else if (state === 'fall') {
      const f = clamp(-vy / 24, 0, 1);
      const flutter = Math.sin(t * 15);
      P.lean = -0.14 - f * 0.2;
      P.legLf = 0.32 + flutter * 0.28 * f;
      P.legRf = -0.14 - flutter * 0.28 * f;
      P.legS = 0.14;
      P.armLs = 1.5 + f * 1.1 + flutter * 0.15 * f;
      P.armRs = 1.5 + f * 1.1 - flutter * 0.15 * f;
      P.armLf = 0.1;
      P.armRf = 0.1;
      P.headPitch = 0.22;
      rate = 14;
    } else if (state === 'reel') {
      const dy = o.hook.y - (o.y + 1.15);
      const flat = Math.hypot(o.hook.x - o.x, o.hook.z - o.z);
      const along = Math.atan2(flat, Math.max(dy, -3));
      const sp = clamp(Math.hypot(hs, this.vel.y) / 24, 0, 1);
      P.lean = clamp(along * 0.72 * (0.45 + sp * 0.55), -0.2, 1.25);
      P.bodyY = 0.52;
      P.legLf = -0.26 + Math.sin(t * 19) * 0.1 * sp;
      P.legRf = -0.7 - Math.sin(t * 19) * 0.1 * sp;
      P.armLf = -1.1;
      P.armLs = 0.5;
      P.headPitch = -P.lean * 0.7;
      rate = 20;
    } else if (state === 'hang') {
      const sway = Math.sin(t * 2.2 + this.slot);
      P.bodyY = 0.5;
      P.lean = 0.05 + sway * 0.04;
      P.roll = sway * 0.08;
      P.legLf = 0.16 + sway * 0.2;
      P.legRf = -0.06 - sway * 0.2;
      P.legS = 0.05;
      P.armLf = 0.12 - sway * 0.1;
      P.armLs = 0.3;
      P.headPitch = -0.38;
      P.headYaw = Math.sin(t * 0.8) * 0.4;
      rate = 12;
    } else if (state === 'ledgeHang') {
      // Caught by the arms: the body swings in, the legs trail, then it settles.
      const catchy = (1 - this.grabT) * (1 - this.grabT);
      const sway = Math.sin(t * 2.6 + this.slot) * (1 - catchy);
      P.bodyY = 0.5 - catchy * 0.04;
      P.bodyZ = -0.14;
      P.lean = -0.1 + catchy * 0.34 + sway * 0.02;
      P.roll = sway * 0.03;
      P.legLf = 0.16 + catchy * 0.5 + sway * 0.05;
      P.legRf = -0.12 + catchy * 0.28 - sway * 0.05;
      P.legS = 0.06;
      P.headPitch = -0.55;
      P.squash = 1.03;
      rate = 22;
    } else if (state === 'climb') {
      // Hauling up the wall: chest comes over the hands, one knee follows.
      const k = clamp(pull, 0, 1);
      const haul = k * k * (3 - 2 * k);
      P.bodyY = 0.5;
      P.bodyZ = -0.14 + haul * 0.12;
      P.lean = -0.1 + haul * 0.72;
      P.roll = Math.sin(k * Math.PI) * 0.08;
      P.twist = Math.sin(k * Math.PI) * 0.16;
      P.legLf = 0.08 + haul * 0.55;
      P.legRf = -0.18 - haul * 0.2;
      P.legS = 0.05;
      P.headPitch = -0.55 + haul * 0.5;
      P.squash = 1.02 - haul * 0.08;
      rate = 26;
    } else if (state === 'pullUp') {
      // Over the top: a low crouch, the lead foot on the roof, the back leg coming through.
      const k = clamp(pull - 1, 0, 1);
      const rise = k * k * (3 - 2 * k);
      P.bodyY = 0.4 + rise * 0.1;
      P.lean = 0.62 - rise * 0.5;
      P.legLf = 0.85 - rise * 0.85;
      P.legRf = -0.5 + rise * 0.5;
      P.legS = 0.05;
      P.headPitch = -0.1 - rise * 0.05;
      P.squash = 0.94 + rise * 0.06;
      rate = 26;
    } else if (state === 'downed') {
      const b = Math.sin(t * 2.6);
      P.bodyY = 0.3;
      P.lean = 1.5;
      P.roll = 0.04;
      P.headPitch = -0.18;
      P.headYaw = 0.95;
      P.headRoll = 0.1;
      P.armLf = 1.5;
      P.armLs = 0.9;
      P.armRf = 1.1;
      P.armRs = 0.7;
      P.legLf = 0.0;
      P.legRf = -0.14;
      P.legS = 0.2;
      P.squash = 1 + b * 0.012;
      rate = 11;
    } else if (state === 'sit') {
      // The last painting says how they breathe, lean and reach, and nothing here runs on its own:
      // see ending.js. Otherwise, a film's fox, sitting the same way with a little life in it.
      const S = o.still;
      const b = Math.sin(t * 1.5 + this.slot * 1.3);
      const side = this.slot ? -1 : 1;
      const br = S ? S.breath : (b + 1) / 2;
      P.bodyY = SEATED.bodyY + (S ? br * 0.016 : b * 0.002);
      P.lean = SEATED.lean + (S ? br * 0.012 + S.sway : 0);
      P.roll = side * (SEATED.roll - (S?.lean ?? 0));
      P.headPitch = SEATED.headPitch + (S ? br * 0.012 + S.pitch : Math.sin(t * 0.23 + this.slot) * 0.04);
      P.headYaw = (o.gaze ?? 0) * side * 0.95 + (S ? 0 : Math.sin(t * 0.31 + this.slot * 2) * 0.05);
      P.headRoll = S ? -side * S.headRoll : 0;
      P.armLf = SEATED.armF;
      P.armLs = SEATED.armS + (S ? br * 0.012 : 0);
      P.armRf = SEATED.armF;
      P.armRs = SEATED.armS + (S ? br * 0.012 : 0);
      P.legLf = SEATED.legF + (S ? 0 : Math.sin(t * 1.25 + this.slot * 2) * 0.13);
      P.legRf = SEATED.legF + (S ? 0 : Math.sin(t * 1.1 + this.slot * 3 + 1) * 0.13);
      P.legS = 0.03;
      P.squash = S ? 0.975 + br * 0.018 : 0.98 + b * 0.005;
      rate = S ? S.rate : SEATED.rate;
    }
    // The landing: flat on the first drawing, the harder the fall the flatter, then up out of it.
    if (this.landT < 1 && state !== 'reel') {
      const q = this.landT;
      const s = (q < 0.28 ? 1 : 1 - ((q - 0.28) / 0.72) ** 2) * this.landK;
      P.bodyY -= s * 0.15;
      P.squash -= s * 0.15;
      P.lean += s * 0.16;
      P.armLs += s * 0.55;
      P.armRs += s * 0.55;
    }
    rate = Math.max(rate, this.swordPose(P, state));
    rate = Math.max(rate, this.slingPose(P, state));

    // Toward the pose, by drawings: most of the way at once, then past it and back for what can swing.
    const c = this.pose;
    const V = this.poseV;
    const stiff = clamp(rate / 26, 0.22, 0.88);
    for (const key of SPRUNG) {
      V[key] = V[key] * 0.34 + (P[key] - c[key]) * stiff;
      c[key] += V[key];
    }
    const straight = Math.min(1, stiff * 1.25);
    for (const key of DIRECT) c[key] += (P[key] - c[key]) * straight;

    // Blows and dashes go over the top of everything, so you can do them in the air.
    let f = c;
    const free = state !== 'downed' && state !== 'sit';
    if (striking && free) f = this.attackPose(c);
    if (dodging && free) f = this.dodgePose(f === c ? { ...c } : f, this.face);
    if ((this.cloakT < 1 || this.guardK > 0.01) && free && !dodging) f = this.cloakPose(f === c ? { ...c } : f);
    const twist = f.twist;
    const lean = f.lean;

    body.position.y = f.bodyY;
    body.position.z = c.bodyZ;
    body.rotation.set(lean, twist, f.roll);
    body.scale.set(2 - f.squash, f.squash, 2 - f.squash);
    this.head.rotation.set(f.headPitch, f.headYaw, c.headRoll);
    this.legL.rotation.set(-f.legLf, 0, f.legS);
    this.legR.rotation.set(-f.legRf, 0, -f.legS);
    const D = this.drawn;
    D.armLf = f.armLf; D.armLs = f.armLs; D.armRf = f.armRf; D.armRs = f.armRs;

    this.drawEars(o, state, t, f, hs, vy);
    this.moveCloak(t, localX, localZ, this.vel.y, state);

    // The paint is redrawn too, a little, about eight times a second.
    if (t - this.boilAt > 0.115 || t < this.boilAt) {
      this.boilAt = t;
      this.boilU.value.set((this.rand() - 0.5) * 0.012, (this.rand() - 0.5) * 0.012);
    }

    // A smear frame: for the first drawings of something fast, what trails is pulled out behind.
    const S = this.smearU.value;
    if (dodging && this.dodgeT < 0.3) {
      const w = (1 - this.dodgeT / 0.3) * 0.42;
      S.set((this.dodgeX * fc - this.dodgeZ * fs) * w, 0, (this.dodgeX * fs + this.dodgeZ * fc) * w);
    } else {
      const sp = Math.hypot(hs, this.vel.y);
      let fast = (state === 'reel' || state === 'hang' || state === 'jump' || state === 'fall') && sp > 13 ? Math.min(0.38, (sp - 13) * 0.034) / sp : 0;
      if (fast > 0) {
        // Straight at the lens a drag only scribbles over the figure. Across the view it's a smear.
        const E = this.eye ?? AIR_EYE;
        const ex = E.x - o.x; const ey = E.y - o.y; const ez = E.z - o.z;
        const along = (this.vel.x * ex + this.vel.y * ey + this.vel.z * ez) / Math.max(1e-3, sp * Math.hypot(ex, ey, ez));
        fast *= 0.25 + 0.75 * (1 - along * along);
      }
      S.set(localX * fast, this.vel.y * fast, localZ * fast);
    }

    // Where the body and the knife hand are, for the smears.
    const T = this.trail;
    T.copyWithin(3, 0, T.length - 3);
    T[0] = o.x; T[1] = o.y; T[2] = o.z;
    this.trailN = Math.min(this.trailN + 1, T.length / 3);
    if (striking && free && this.atkPhase >= 0 && this.atk.t < this.atk.wind + this.atk.swing + 0.02) {
      if (this.atkPhase >= 1 || this.atk.t > this.atk.wind * 0.5) {
        const A = this.arc;
        if (this.arcN === A.length / 6) A.copyWithin(0, 6);
        else this.arcN += 1;
        const i = (this.arcN - 1) * 6;
        this.root.updateMatrixWorld(true);
        tmpV.set(0, -0.22, 0.02);
        this.armL.rotation.set(-f.armLf, 0, f.armLs);
        this.armL.updateMatrixWorld(true);
        this.armL.localToWorld(tmpV);
        A[i] = tmpV.x; A[i + 1] = tmpV.y; A[i + 2] = tmpV.z;
        tmpV.set(0, -0.86, 0.1);
        this.armL.localToWorld(tmpV);
        A[i + 3] = tmpV.x; A[i + 4] = tmpV.y; A[i + 5] = tmpV.z;
      }
    } else if (this.arcN > 0) {
      // The tail catches up with the head, a drawing at a time.
      this.arc.copyWithin(0, 6);
      this.arcN -= 1;
    }
    if (this.ring.on) {
      this.ring.step += 1;
      if (this.ring.step > 4) this.ring.on = false;
    }
  }

  // The slingshot over the top of the upper body: in under the cloak, out at the target, leaning back
  // into the pull and squashed by it, and a pop when the band lets go. The legs are the state's, but
  // standing still the feet set apart for it. Returns how fast the drawings get there: going in and
  // out of the cloak is quick, so it can't be soft about it.
  slingPose(P, state) {
    const S = this.sl;
    if (S.phase === 'in' || state === 'downed' || state === 'sit') return 0;
    for (const key of SLING_IN_KEYS) P[key] += (SLING_IN[key] - P[key]) * S.inW;
    const a = S.aimW;
    if (a > 0) {
      for (const key of SLING_AIM_KEYS) P[key] += (SLING_AIM[key] - P[key]) * a;
      const d = S.draw * a;
      P.twist += 0.14 * d;
      P.lean -= 0.07 * d;
      P.squash -= 0.06 * d;
      P.bodyY -= 0.018 * d;
      // The head stays square to the target, and looks along the shot.
      P.headYaw += (-P.twist * 0.85 - P.headYaw) * a;
      P.headPitch += (clamp(-S.pitch * 0.6, -0.5, 0.45) - P.headPitch) * a;
      if (state === 'idle') {
        P.legLf += (-0.2 - P.legLf) * a;
        P.legRf += (0.24 - P.legRf) * a;
        P.legS += (0.07 - P.legS) * a;
      }
    }
    if (S.snap < 1) {
      const k = Math.sin(S.snap * Math.PI) * (1 - S.snap);
      P.squash += 0.12 * k;
      P.twist -= 0.3 * k;
      P.lean += 0.08 * k;
      P.armLs += 1.1 * k; // the knife hand flies open off the pouch
      P.armLf += 0.4 * k;
    }
    return S.phase === 'out' ? 0 : 26;
  }

  // The ears are always a drawing or two behind the head: they lag, overshoot and settle.
  drawEars(o, state, t, f, hs, vy) {
    let back = clamp(hs / 11, 0, 1) * 0.55;
    let out = 0;
    if (state === 'jump') back = 0.32;
    else if (state === 'fall') { back = -0.1 - clamp(-vy / 24, 0, 1) * 0.3; out = clamp(-vy / 24, 0, 1) * 0.3; } else if (state === 'reel') back = 0.45 + clamp(Math.hypot(hs, this.vel.y) / 24, 0, 1) * 0.5;
    else if (state === 'hang') back = 0.14;
    else if (state === 'ledgeHang' || state === 'climb') back = 0.2;
    else if (state === 'downed') { back = 0.3; out = 0.55; } else if (state === 'sit') { back = 0.04; out = 0.07; }
    if (o.carry) back += clamp(Math.hypot(o.carry.x, o.carry.z) / Math.max(o.dt, 1e-3) / 20, 0, 0.5); // wind on the Coil's back
    const E = this.earSeen;
    const dYaw = f.headYaw - E.yaw;
    const dPitch = f.headPitch - E.pitch;
    const dLean = f.lean - E.lean;
    E.yaw = f.headYaw; E.pitch = f.headPitch; E.lean = f.lean;
    const S = o.still; // in the last painting the score says when, and the flick is over in a few drawings
    const quiet = !S && (state === 'idle' || state === 'sit' || state === 'hang');
    const hold = S ? 0.4 : 0.52;
    const pull = S ? 0.55 : 0.32;
    for (let i = 0; i < 2; i++) {
      const e = this.ears[i];
      const side = i ? -1 : 1;
      let kick = this.earKick * (i ? 0.85 : 1) + dPitch * 0.5 + dLean * 0.42;
      // Now and then one twitches, by itself. More often in the rain.
      if (quiet && t >= e.next) {
        kick += 0.3 + this.rand() * 0.22;
        e.next = t + 1.2 + this.rand() * (o.y < 46 ? 2.6 : 5);
      }
      let swivel = dYaw * side * 0.36;
      if (S) {
        kick += S.kick[i].a;
        swivel += S.kick[i].z;
        S.kick[i].a = 0;
        S.kick[i].z = 0;
      }
      e.v = e.v * hold + (back + (S ? S.back[i] : 0) - e.a) * pull + kick;
      e.a += e.v;
      e.w = e.w * hold + (out + (S ? S.out[i] : 0) - e.z) * pull + swivel;
      e.z += e.w;
      const bone = i ? this.earR : this.earL;
      bone.rotation.set(-e.a, 0, -side * e.z);
      bone.scale.y = clamp(1 + e.v * 0.45, 0.84, 1.2);
    }
    this.earKick = 0;
  }

  // The dry-brush shapes: laid in world space, so the path stays where it was and the figure
  // leaves it behind. All of them share one mesh and one draw, and none costs anything when off.
  paintSmears(o, state, hs, striking, dodging) {
    const sm = this.smear;
    sm.begin();
    const speed = Math.hypot(hs, this.vel.y);
    // A dash lays down the figure's own colors for as long as it lasts. A fast swing or fall
    // only gets a few pale dashes of the level's light behind it.
    const dashing = dodging && this.dodgeT < 0.62;
    let amount = 0;
    if (dashing) amount = 1 - this.dodgeT * 0.6;
    else if (state === 'reel' || state === 'hang') amount = clamp((speed - 12) / 9, 0, 1);
    else if (state === 'jump') amount = clamp((speed - 17) / 8, 0, 1); // a run and a jump isn't a swing
    else if (state === 'fall') amount = clamp((speed - 18) / 12, 0, 0.9);
    const T = this.trail;
    if (amount > 0.02 && this.trailN > 1 && !dashing) this.paintSwing(o, amount);
    else if (amount > 0.02 && this.trailN > 1) {
      levelLight(o.y, tmpC);
      // Across the move: upright if it's mostly along the ground, sideways if it's up or down.
      const n = this.trailN;
      const mx = o.x - T[(n - 1) * 3]; const my = o.y - T[(n - 1) * 3 + 1]; const mz = o.z - T[(n - 1) * 3 + 2];
      const ml = Math.hypot(mx, my, mz) || 1;
      const steep = Math.abs(my) > ml * 0.7;
      const sx = steep ? Math.cos(this.face) : 0;
      const sy = steep ? 0 : 1;
      const sz = steep ? -Math.sin(this.face) : 0;
      for (let R = 0; R < SMEAR_HEIGHTS.length; R++) {
        const [hgt, half, reach] = SMEAR_HEIGHTS[R];
        const c = R === 2 ? this.cAccent : R === 3 ? tmpC : R === 4 ? this.cHem : this.cRobe;
        const al = 0.85 * amount;
        const m = Math.min(n, reach);
        sm.lift();
        sm.row(R * 0.19 + 0.03);
        let u = R * 0.23;
        let px = o.x; let py = o.y; let pz = o.z;
        for (let i = -1; i < m; i++) {
          if (i >= 0) {
            const j = i * 3;
            u += Math.hypot(T[j] - px, T[j + 1] - py, T[j + 2] - pz) * 0.22;
            px = T[j]; py = T[j + 1]; pz = T[j + 2];
          }
          const k = (i + 1) / Math.max(1, m);
          const w = half * (1 - k * k);
          const a = al * (1 - k);
          const off = (R - 2) * 0.05;
          const ox = sx * off; const oz = sz * off;
          sm.edge(px + ox - sx * w, py + hgt - sy * w, pz + oz - sz * w, px + ox + sx * w, py + hgt + sy * w, pz + oz + sz * w, u, c.r, c.g, c.b, a);
        }
      }
    } else if (amount <= 0.02) this.trailN = Math.min(this.trailN, 1);

    if (this.arcN > 1) {
      const A = this.arc;
      const n = this.arcN;
      const r = this.cRobe; const b = this.cBlade;
      sm.lift();
      sm.row(0.27);
      for (let i = 0; i < n; i++) {
        const j = i * 6;
        const k = (i + 1) / n;
        sm.edge(A[j], A[j + 1], A[j + 2], A[j + 3], A[j + 4], A[j + 5], i * 0.2, r.r, r.g, r.b, 0.6 * k, b.r, b.g, b.b, 0.95 * k);
      }
    }

    if (this.ring.on) {
      // The floor's own paint knocked up from where the feet came down, in held sizes: short, blunt
      // and fat, flat on the floor in a ring round the hem, running dry at the outer end. Each lifts
      // a little as it goes, or from behind and low it'd be edge-on.
      const R = this.ring;
      const q = Math.min(R.step, 3);
      const size = 0.82 + R.k * 0.3;
      const wet = (1 - q * 0.26) * Math.min(1, 0.5 + R.k * 0.55);
      levelFloor(R.y, tmpC);
      const low = tmpC2.copy(tmpC).multiplyScalar(0.72);
      for (let i = 0; i < LAND_DABS.length; i++) {
        const [turn, fat] = LAND_DABS[i];
        const a = (turn + this.slot * 0.13) * TAU;
        const ca = Math.cos(a); const sa = Math.sin(a);
        const r0 = (0.42 + q * 0.13) * size; // clear of the hem, or the robe hides them
        const len = 0.42 * fat * size * (1 - q * 0.08);
        const w = 0.19 * fat * size;
        const c = i % 3 === 1 ? low : tmpC;
        sm.lift();
        sm.fat(i);
        let u = i * 0.17;
        for (const [at, wide, dry] of DAB_SHAPE) {
          const d = r0 + len * at;
          const x = R.x + ca * d; const z = R.z + sa * d; const y = R.y + 0.05 + at * 0.17 * size;
          sm.edge(x - sa * w * wide, y, z + ca * w * wide, x + sa * w * wide, y, z - ca * w * wide, u, c.r, c.g, c.b, wet * (1 - dry) - dry * 0.25);
          u += len * 0.5;
        }
      }
    }
    sm.end();
  }

  // Bold, hand-drawn strokes behind a fast swing or a long fall. As you see it they begin at the
  // figure's trailing edge and run away from it, so the figure and what it's aiming at stay clear,
  // and they go solid while the speed is up and dry out as it drops.
  paintSwing(o, amount) {
    const sm = this.smear;
    const T = this.trail;
    const n = this.trailN;
    const mx = T[(n - 1) * 3] - o.x; const my = T[(n - 1) * 3 + 1] - o.y; const mz = T[(n - 1) * 3 + 2] - o.z;
    const ml = Math.hypot(mx, my, mz);
    if (ml < 0.2) return;
    const dx = mx / ml; const dy = my / ml; const dz = mz / ml;
    const E = this.eye ?? AIR_EYE;
    const cy = 0.82;
    let ex = E.x - o.x; let ey = E.y - o.y - cy; let ez = E.z - o.z;
    const el = Math.hypot(ex, ey, ez) || 1;
    ex /= el; ey /= el; ez /= el;
    // Which way the trail runs on the screen, b, and across that, a. Coming straight at the lens
    // it runs nowhere, so then "away" is simply down.
    const along = dx * ex + dy * ey + dz * ez;
    let bx = dx - ex * along; let by = dy - ey * along; let bz = dz - ez * along;
    const bl = Math.hypot(bx, by, bz);
    const k0 = clamp((bl - 0.12) / 0.2, 0, 1);
    bx = bx * k0 + ey * ex * (1 - k0) * bl; by = by * k0 - (1 - ey * ey) * (1 - k0); bz = bz * k0 + ey * ez * (1 - k0) * bl;
    const bn = Math.hypot(bx, by, bz) || 1;
    bx /= bn; by /= bn; bz /= bn;
    const ax = ey * bz - ez * by; const ay = ez * bx - ex * bz; const az = ex * by - ey * bx;
    // The figure's outline as a long oval: half as wide across as it is tall.
    const reachA = 0.46 + 0.28 * Math.abs(ay);
    const reachB = 0.46 + 0.34 * Math.abs(by);
    levelDab(o.y, tmpC2);
    levelFloor(o.y, tmpC3).multiplyScalar(2);
    for (let r = 0; r < SWING_STROKES.length; r++) {
      const [across, half, long, deep, gap] = SWING_STROKES[r];
      const c = tmpC.copy(tmpC2).lerp(tmpC3, deep);
      const back = Math.sqrt(1 - Math.min(0.92, across * across)) * reachB + gap;
      const ox = ax * across * reachA + bx * back; const oy = ay * across * reachA + by * back + cy; const oz = az * across * reachA + bz * back;
      sm.lift();
      // The scarf's brush: the same bristles, so it's the same hand.
      sm.loaded(r);
      // Walk back along the path a few even steps, however the drawings happened to space it.
      let i = 0;
      let from = 0;
      let gone = 0;
      for (let q = 0; q <= 5; q++) {
        const want = (q / 5) * long;
        let lx = 0; let ly = 0; let lz = 0;
        while (i < n - 1) {
          const j = i * 3;
          lx = T[j + 3] - T[j]; ly = T[j + 4] - T[j + 1]; lz = T[j + 5] - T[j + 2];
          const seg = Math.hypot(lx, ly, lz);
          if (from + seg >= want || i === n - 2) { gone = seg > 1e-4 ? (want - from) / seg : 0; break; }
          from += seg;
          i += 1;
        }
        // The trail hasn't got that far yet: this stroke is as long as it is.
        if (i >= n - 1 || gone > 1) break;
        const j = i * 3;
        const k = q / 5;
        // A hand drew it: it wanders, comes to a point toward the figure and the way it's going,
        // and is full further back, where the brush ran out and it ends dry and blunt.
        const wander = (Math.sin(k * 5 + r * 2.1) * 0.05 + across * 0.38 * k) * k;
        const x = T[j] + lx * gone + ox + ax * wander; const y = T[j + 1] + ly * gone + oy + ay * wander; const z = T[j + 2] + lz * gone + oz + az * wander;
        const w = half * (0.36 + 0.64 * THREE.MathUtils.smoothstep(k, 0, 0.55)) * (1 + Math.sin(k * 7 + r) * 0.12);
        sm.edge(x - ax * w, y - ay * w, z - az * w, x + ax * w, y + ay * w, z + az * w, r * 0.23 + want * 0.26, c.r, c.g, c.b, amount * (1 - k * k * 1.15));
      }
    }
  }

  // A low, committed lean into the way you're going, whichever way that is.
  dodgePose(p, face) {
    const w = this.dodgeT < 0.15 ? this.dodgeT / 0.15 : this.dodgeT > 0.6 ? (1 - this.dodgeT) / 0.4 : 1;
    const fs = Math.sin(face);
    const fc = Math.cos(face);
    const along = this.dodgeX * fs + this.dodgeZ * fc; // + forward, - back
    const side = this.dodgeX * fc - this.dodgeZ * fs; // + to its left
    p.lean += (along * 0.95 - p.lean * 0.5) * w;
    p.roll += -side * 0.75 * w;
    p.bodyY += (0.36 - p.bodyY) * w;
    p.squash += (0.9 - p.squash) * w;
    p.legLf += (along * 0.9 + 0.5 - p.legLf) * w;
    p.legRf += (-along * 0.9 + 0.1 - p.legRf) * w;
    p.armLs += (1.1 - p.armLs) * w;
    p.armRs += (1.1 - p.armRs) * w;
    p.armLf += (-along * 0.8 - p.armLf) * w;
    p.armRf += (-along * 0.8 - p.armRf) * w;
    return p;
  }

  // The flick: the body turns into it and the free arm sweeps the cloak out across the front.
  // The guard: both arms up and forward, braced, holding the cloak up like a sheet.
  cloakPose(p) {
    const q = this.cloakT;
    if (q < 1) {
      const w = q < 0.2 ? q / 0.2 : (1 - q) / 0.8;
      const sweep = q < 0.25 ? -0.6 : 1.3; // drawn back across the body, then flung out
      p.twist += (sweep * 0.42 - p.twist * 0.5) * w;
      p.armRf += (1.25 - p.armRf) * w;
      p.armRs += (sweep - p.armRs) * w;
      p.lean += (0.2 - p.lean * 0.5) * w;
      p.squash += (0.95 - p.squash) * w;
    }
    const g = this.guardK;
    if (g > 0.01) {
      p.armLf += (1.35 - p.armLf) * g;
      p.armRf += (1.35 - p.armRf) * g;
      p.armLs += (0.15 - p.armLs) * g;
      p.armRs += (0.15 - p.armRs) * g;
      p.lean += (-0.12 - p.lean) * g;
      p.squash += (0.93 - p.squash) * g;
      p.bodyY += (Math.min(p.bodyY, 0.4) - p.bodyY) * g;
      p.headPitch += (0.2 - p.headPitch) * g;
    }
    return p;
  }

  moveCloak(t, lx, lz, vy, state) {
    const pos = this.cloakPos.array;
    const base = this.cloakBase;
    // The hem drags against the way you're moving and lifts when you fall, a drawing or two late,
    // and swings past where it's going before it settles.
    const quiet = state === 'sit' || state === 'downed';
    const H = this.hem;
    H.vx = H.vx * 0.5 + ((quiet ? 0 : clamp(-lx * 0.028, -0.5, 0.5)) - H.x) * 0.4;
    H.vz = H.vz * 0.5 + ((quiet ? 0 : clamp(-lz * 0.028, -0.5, 0.5)) - H.z) * 0.4;
    H.vy = H.vy * 0.5 + ((quiet ? 0 : clamp(-vy * 0.024, -0.1, 0.44)) - H.y) * 0.4;
    H.x += H.vx; H.z += H.vz; H.y += H.vy;
    const dragX = H.x;
    const dragZ = H.z;
    const lift = H.y;
    // A flick throws the hem out and round; a guard draws the front of it up, stiff.
    const fl = this.cloakT < 1 ? Math.sin(this.cloakT * Math.PI) : 0;
    const g = quiet ? 0 : this.guardK;
    const flare = 1 + clamp(Math.hypot(lx, lz) * 0.012 + Math.abs(lift) * 0.5, 0, 0.32) + (state === 'sit' ? 0.22 : 0) + fl * 0.55;
    const flap = (quiet ? 0.008 : 0.012 + Math.min(Math.hypot(lx, lz, vy) * 0.004, 0.05) + fl * 0.05) * (1 - g * 0.85);
    const W = this.cloakW;
    const A = this.cloakA;
    // The slingshot coming out of the cloak, or going back: the front on the figure's right is lifted
    // up and out by the hand, most at the hem, then swings shut (a little past, never into the body).
    const open = quiet ? 0 : Math.max(-0.12, this.sl.flare);
    for (let v = 0, j = 0; v < W.length; v++, j += 3) {
      const w = W[v];
      if (w < 1e-3) continue;
      const wave = Math.sin(t * 8.5 + A[v] * 2.4 + this.slot) * flap * w;
      const front = g > 0 ? Math.max(0, Math.cos(A[v])) * g * w : 0;
      const sc = 1 + (flare - 1) * w + front * 0.25;
      let ox = 0;
      let oy = 0;
      let oz = 0;
      if (open * open > 1e-6) {
        const c = Math.cos(A[v] - SLING_FLARE_A);
        if (c > 0) {
          const k = open * c * c * c * w;
          ox = Math.sin(A[v]) * k * SLING_FLARE_OUT;
          oz = Math.cos(A[v]) * k * SLING_FLARE_OUT;
          oy = k * SLING_FLARE_UP;
        }
      }
      pos[j] = base[j] * sc + dragX * w + wave + Math.sin(A[v]) * fl * 0.12 * w + ox;
      pos[j + 1] = base[j + 1] + lift * w + Math.cos(t * 7 + A[v] * 2) * flap * w * 0.6 + front * 0.42 + fl * 0.1 * w + oy;
      pos[j + 2] = base[j + 2] * sc + dragZ * w - wave * 0.5 + front * 0.3 + oz;
    }
    // Only the robe's part of the buffer, and only when it's redrawn.
    this.cloakPos.clearUpdateRanges();
    this.cloakPos.addUpdateRange(0, W.length * 3);
    this.cloakPos.needsUpdate = true;
  }

  moveScarf(o, dt, t, state) {
    const n = this.scarfN;
    const seg = this.seg;
    const body = this.body;
    const posAttr = this.scarf.geometry.attributes.position;
    const out = posAttr.array;
    const right = tmpV2.set(1, 0, 0).applyQuaternion(this.root.quaternion);
    const rx = right.x; const rz = right.z;
    // In the last painting the wind is only what the score says it is.
    const gust = o.still ? 1 : 0.6 + Math.sin(t * 1.3 + this.slot) * 0.4 + Math.sin(t * 3.7) * 0.25;
    const windy = o.still ? o.still.wind : state === 'sit' ? 1.1 : 1;
    const up = o.still ? o.still.lift : 0;
    const shiver = o.still ? 0.1 : 1;
    // Where the cloth comes off the knot: away behind the figure and down. It can swing a long way
    // from that, but it never doubles back over the body, even on a sudden stop.
    const rootX = -Math.sin(this.face) * 0.7; const rootZ = -Math.cos(this.face) * 0.7;
    const turnMax = n > 6 ? SCARF_TURN.one : SCARF_TURN.two;
    // When the last painting's figure hitches over, the drawn scarf comes with it. It doesn't whip.
    const hitch = o.still ? o.x - (this.stillX ?? o.x) : 0;
    this.stillX = o.still ? o.x : undefined;
    this.ribbons.forEach((rib, r) => {
      if (hitch) for (let i = 0; i < n; i++) { rib.p[i * 3] += hitch; rib.q[i * 3] += hitch; }
      tmpV.set(rib.side, 0.42, -0.2);
      body.localToWorld(tmpV);
      const ax = tmpV.x; const ay = tmpV.y; const az = tmpV.z;
      const p = rib.p;
      const q = rib.q;
      if (!this.scarfReady) {
        for (let i = 0; i < n; i++) {
          p[i * 3] = ax - Math.sin(this.face) * seg * i * 0.3;
          p[i * 3 + 1] = ay - seg * i * 0.8;
          p[i * 3 + 2] = az - Math.cos(this.face) * seg * i * 0.3;
          q[i * 3] = p[i * 3]; q[i * 3 + 1] = p[i * 3 + 1]; q[i * 3 + 2] = p[i * 3 + 2];
        }
      }
      const dt2 = dt * dt;
      for (let i = 1; i < n; i++) {
        const j = i * 3;
        const x = p[j]; const y = p[j + 1]; const z = p[j + 2];
        const flutter = Math.sin(t * 9 + i * 1.1 + r * 2) * 3.2 * shiver;
        p[j] = x + (x - q[j]) * 0.93 + (WIND.x * gust * 7 * windy + rx * flutter) * dt2;
        p[j + 1] = y + (y - q[j + 1]) * 0.93 + (-5.2 + up + flutter * 0.3) * dt2;
        p[j + 2] = z + (z - q[j + 2]) * 0.93 + (WIND.z * gust * 7 * windy + rz * flutter) * dt2;
        q[j] = x; q[j + 1] = y; q[j + 2] = z;
      }
      p[0] = ax; p[1] = ay; p[2] = az;
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 1; i < n; i++) {
          const j = i * 3;
          const dx = p[j] - p[j - 3];
          const dy = p[j + 1] - p[j - 2];
          const dz = p[j + 2] - p[j - 1];
          const d = Math.hypot(dx, dy, dz) || 1;
          const f = seg / d;
          p[j] = p[j - 3] + dx * f;
          p[j + 1] = p[j - 2] + dy * f;
          p[j + 2] = p[j - 1] + dz * f;
          // Cloth this stiff can curve, and can't fold: each piece only turns so far from the last,
          // so all the way along it adds up to less than a full loop and it can't knot.
          {
            const px = i > 1 ? (p[j - 3] - p[j - 6]) / seg : rootX;
            const py = i > 1 ? (p[j - 2] - p[j - 5]) / seg : -0.7;
            const pz = i > 1 ? (p[j - 1] - p[j - 4]) / seg : rootZ;
            const cx = dx * f / seg; const cy = dy * f / seg; const cz = dz * f / seg;
            const cs = px * cx + py * cy + pz * cz;
            const lim = i > 1 ? turnMax : SCARF_TURN.root;
            if (cs < lim) {
              let ox = cx - px * cs; let oy = cy - py * cs; let oz = cz - pz * cs;
              let ol = Math.hypot(ox, oy, oz);
              if (ol < 1e-3) { ox = rx; oy = 0; oz = rz; ol = 1; }
              const sn = Math.sqrt(1 - lim * lim) / ol;
              p[j] = p[j - 3] + (px * lim + ox * sn) * seg;
              p[j + 1] = p[j - 2] + (py * lim + oy * sn) * seg;
              p[j + 2] = p[j - 1] + (pz * lim + oz * sn) * seg;
            }
          }
          // Keep it outside the body and above whatever you're standing on.
          const ox = p[j] - o.x;
          const oz = p[j + 2] - o.z;
          const oy = p[j + 1] - o.y;
          const rad = Math.hypot(ox, oz);
          if (oy > 0 && oy < 1.1 && rad < 0.34 && rad > 1e-3 && state !== 'downed') {
            p[j] = o.x + (ox / rad) * 0.34;
            p[j + 2] = o.z + (oz / rad) * 0.34;
          }
          if (o.grounded && oy < 0.03) p[j + 1] = o.y + 0.03;
        }
      }
      // The cloth runs every frame, but what you see of it is the last drawing, carried along by
      // the knot, so it stays tied on while the body between drawings goes on moving.
      if (this.drew !== false || !this.scarfReady) {
        rib.h.set(p);
        rib.hx = ax; rib.hy = ay; rib.hz = az;
      }
      const h = rib.h;
      const hx = ax - rib.hx; const hy = ay - rib.hy; const hz = az - rib.hz;
      // The stroke's middle: the cloth's own points, and a curve's midpoint between each pair.
      const nodes = this.scarfNodes;
      const mid = this.scarfMid;
      for (let i = 0; i < n; i++) {
        const k = i * 3; const c = i * 6;
        mid[c] = h[k] + hx; mid[c + 1] = h[k + 1] + hy; mid[c + 2] = h[k + 2] + hz;
        if (i === n - 1) break;
        const a = (i > 0 ? i - 1 : i) * 3; const b = k + 3; const d = (i < n - 2 ? i + 2 : i + 1) * 3;
        mid[c + 3] = (9 * (h[k] + h[b]) - h[a] - h[d]) / 16 + hx;
        mid[c + 4] = (9 * (h[k + 1] + h[b + 1]) - h[a + 1] - h[d + 1]) / 16 + hy;
        mid[c + 5] = (9 * (h[k + 2] + h[b + 2]) - h[a + 2] - h[d + 2]) / 16 + hz;
      }
      const base = r * nodes * 2 * 3;
      // Its width lies across the view, so it's never edge-on: a brush only has the one side.
      let wx = rib.wx ?? rx; let wy = rib.wy ?? 0; let wz = rib.wz ?? rz;
      const E = this.eye ?? AIR_EYE;
      const wide = this.ribbons.length > 1 ? 0.092 : 0.124;
      for (let i = 0; i < nodes; i++) {
        const c = i * 3;
        const p0 = (i > 0 ? i - 1 : i) * 3; const p1 = (i < nodes - 1 ? i + 1 : i) * 3;
        const tx = mid[p1] - mid[p0]; const ty = mid[p1 + 1] - mid[p0 + 1]; const tz = mid[p1 + 2] - mid[p0 + 2];
        const ex = E.x - mid[c]; const ey = E.y - mid[c + 1]; const ez = E.z - mid[c + 2];
        let sx = ty * ez - tz * ey; let sy = tz * ex - tx * ez; let sz = tx * ey - ty * ex;
        const sl = Math.hypot(sx, sy, sz);
        const seen = sl / Math.max(1e-5, Math.hypot(tx, ty, tz) * Math.hypot(ex, ey, ez));
        // Pointing straight at the lens there's no across to find, so it keeps what it had.
        if (seen > 0.12) {
          sx /= sl; sy /= sl; sz /= sl;
          if (sx * wx + sy * wy + sz * wz < 0) { sx = -sx; sy = -sy; sz = -sz; }
          wx = sx; wy = sy; wz = sz;
        }
        if (i === 0) { rib.wx = wx; rib.wy = wy; rib.wz = wz; }
        const u = i / (nodes - 1);
        // Pinched at the knot, full in the belly, thinning as it runs out, and not quite even,
        // because a hand held it. It still turns a little in the wind.
        const pinch = 0.6 + 0.4 * THREE.MathUtils.smoothstep(u, 0, 0.14);
        const run = THREE.MathUtils.smoothstep(u, 0.56, 1);
        const hand = 1 + Math.sin(u * 9 + r * 1.7 + this.slot) * 0.14;
        const turn = 0.88 + 0.12 * Math.cos(Math.sin((this.drawnT ?? t) * 2.4 + i * 0.35 + r) * 1.2);
        // Coming at the lens it would pile up into a sausage over the back: seen end-on, a stroke is thin.
        const endOn = 0.5 + 0.5 * THREE.MathUtils.smoothstep(seen, 0.2, 0.75);
        const w = wide * pinch * (1 - 0.72 * run * run) * hand * turn * (i < 2 ? 1 : endOn);
        const j = base + i * 6;
        out[j] = mid[c] - wx * w; out[j + 1] = mid[c + 1] - wy * w; out[j + 2] = mid[c + 2] - wz * w;
        out[j + 3] = mid[c] + wx * w; out[j + 4] = mid[c + 1] + wy * w; out[j + 5] = mid[c + 2] + wz * w;
      }
    });
    this.scarfReady = true;
    posAttr.needsUpdate = true;
  }
}

// A rigged GLB can take over from the code-built fox: ?hero=/my-figure.glb tries a file from
// public/. None comes with the game. Nothing here can stop the game: any failure just leaves the fox.
let heroKit = null;
const heroListeners = [];
export function onHeroReady(fn) {
  if (heroKit) fn();
  else heroListeners.push(fn);
}
export async function loadHero() {
  const asked = new URLSearchParams(location.search).get('hero');
  const url = asked && /^\/[^/]/.test(asked) ? asked : null;
  const info = { state: 'fox', url };
  window.__hero = info;
  if (!url) return;
  const t0 = performance.now();
  try {
    const res = await fetch(url);
    if (!res.ok) return;
    info.state = 'loading';
    const buffer = await res.arrayBuffer();
    info.bytes = buffer.byteLength;
    info.fetchMs = Math.round(performance.now() - t0);
    const { buildHeroKit } = await import('./hero.js');
    heroKit = await buildHeroKit(buffer);
    info.state = 'hero';
    info.tris = heroKit.tris;
    info.readyMs = Math.round(performance.now() - t0);
    for (const fn of heroListeners.splice(0)) fn();
  } catch (e) {
    heroKit = null;
    info.state = 'fox';
    info.failed = String(e?.message ?? e);
    console.warn('Keeping the code-built climber:', info.failed);
  }
}

export function makeClimber({ slot = 0, maskColor = 0xf2efe6 } = {}) {
  if (heroKit) {
    try {
      return heroKit.make(slot);
    } catch (e) {
      console.warn('Keeping the code-built climber:', e);
      heroKit = null;
    }
  }
  return new Climber(slot, maskColor);
}

// How the keepers sit, the two at the Moon terrace rail and the last two at the top: settled low,
// a little forward, hands in the lap, head up just enough to look out. The ending's pose is this one
// on purpose, and only the last ear twitch says these two are alive.
export const SEATED = { bodyY: 0.27, lean: 0.07, roll: 0.018, headPitch: -0.3, armF: 0.62, armS: 0.1, legF: 0.72, rate: 7 };

// Where the two sit at the end: side by side on the top roof's edge, facing the moon.
export function summitSeat(slot) {
  const half = tierHalf(TIERS - 1);
  return { x: slot ? 0.58 : -0.58, y: (TIERS - 1) * TIER_H, z: -half + 0.42, yaw: Math.PI };
}
