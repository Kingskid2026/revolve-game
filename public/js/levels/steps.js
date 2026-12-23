// Lantern Steps: decks and chains in the amber haze. Unsettling. An amber world with dark
// architecture, pastel in the light, the sea of cloud as a low ceiling. Owned by the steps agent.
//
import * as THREE from 'three';
import { bodyHalf, DECKS, TIER_H, tierHalf } from '/shared/level.js';
import { tileWave } from '../brush.js';
import { HALO } from '../halo.js';
import { PLACES as P } from './places.js';

const PASSES = [
  { n: 220, w: [17, 28], l: [50, 104], lit: 0.32, spread: 0.65 },
  { n: 560, w: [9, 15], l: [32, 68], lit: 0.44, spread: 0.9 },
  { n: 360, w: [4, 8], l: [16, 36], lit: 0.52, spread: 0.95 },
];
// Decks: one long stroke a board, more or less (a board is 40 texels wide and 200 long here), then
// finer drags along the grain.
const BOARDS = [
  { n: 300, w: [16, 24], l: [70, 130], lit: 0.2, spread: 0.42 },
  { n: 700, w: [6, 11], l: [40, 96], lit: 0.34, spread: 0.5 },
  { n: 500, w: [2.5, 5], l: [24, 64], lit: 0.42, spread: 0.55 },
];

// ---------- the ceiling ----------
// One scalar field makes both the value shapes and the direction of every stroke, which is what
// gives the swirls their confidence: a stroke runs along the band it sits in. Near the spire the
// bands are drawn as spirals; further out they're slow waves stirred by far eddies. Metres.
// The map isn't flat: the sea's shader reads it as p / (|p| + 260) * .7167, so its texels are a
// fifth of a metre around the spire, where you look straight up at it, and a metre or more far
// away, where strokes should be bigger anyway. A stroke's size here is in texels of that map.
const CEIL_K = 260;
const CEIL_S = 0.7167;
// x, z, reach, sense, arms, wavelength of a band, the eye: -1 middling, 1 light, 2 light with rings.
const SPIRALS = [
  [0, 0, 104, 1, 2, 62, 1],
  [104, -92, 52, -1, 2, 33, 2], [138, 40, 46, 1, 1, 30, -1], [62, 122, 52, -1, 2, 33, 1],
  [-58, 118, 46, 1, 1, 30, -1], [-128, 44, 52, -1, 2, 33, 1], [-126, -62, 46, 1, 1, 30, -1], [-22, -128, 52, -1, 2, 33, 1],
];
// x, z, reach, turns in radians.
const STIRS = [
  [250, -40, 100, -5], [180, 240, 110, 5], [-110, 290, 100, -5], [-300, 90, 116, 5],
  [-250, -210, 110, -5], [70, -300, 116, 5], [310, -250, 90, 4.5],
];
// A place's own piece of the sky, painted into the bands: apex x, z, which way it opens (a yaw), half
// its angle, how far it runs. A bright wedge with a dark shoulder either side of it.
const WEDGES = [
  [41, -19, 2.82, 0.2, 190], // the bright wedge the cable yard's drums stand against, in front of you as you arrive
];
const step01 = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function ceilField(x, z) {
  let X = x;
  let Z = z;
  for (const e of STIRS) {
    const dx = X - e[0];
    const dz = Z - e[1];
    const q = (dx * dx + dz * dz) / (e[2] * e[2]);
    if (q > 7) continue;
    const a = e[3] * Math.exp(-q);
    const c = Math.cos(a);
    const s = Math.sin(a);
    X = e[0] + dx * c - dz * s;
    Z = e[1] + dx * s + dz * c;
  }
  let f = Math.sin(X * 0.058 + Math.sin(Z * 0.017 + 0.7) * 1.5) * 0.64 + Math.sin(Z * 0.041 - X * 0.012 + 2.1) * 0.36;
  for (const e of SPIRALS) {
    const dx = x - e[0];
    const dz = z - e[1];
    const d = Math.hypot(dx, dz);
    if (d > e[2] * 1.3) continue;
    const band = Math.sin(e[4] * e[3] * Math.atan2(dz, dx) + (d / e[5]) * Math.PI * 2);
    const eye = 1 - step01(e[2] * 0.03, e[2] * 0.11, d);
    f += (band + ((e[6] > 0 ? 1 : -0.1) - band) * eye - f) * (1 - step01(e[2] * 0.72, e[2] * 1.3, d));
  }
  for (const e of WEDGES) {
    const dx = x - e[0];
    const dz = z - e[1];
    const along = dx * Math.sin(e[2]) + dz * Math.cos(e[2]);
    if (along < 4 || along > e[4] * 1.2) continue;
    const off = Math.abs(dx * Math.cos(e[2]) - dz * Math.sin(e[2])) / along;
    const fade = step01(4, 20, along) * (1 - step01(e[4] * 0.8, e[4] * 1.2, along));
    f += (-0.62 - f) * (1 - step01(e[3] * 1.5, e[3] * 3.2, off)) * fade;
    f += (1.05 - f) * (1 - step01(e[3] * 0.72, e[3], off)) * fade;
  }
  // A clearing over the high temple deck: pale, so it's the bright thing to climb toward, and so no
  // band ends in a small dark island right where you rise into it.
  const dx = x + 10;
  const dz = z + 48;
  f += (0.86 - f) * (1 - step01(26, 46, Math.hypot(dx, dz)));
  return f;
}
// Light, middle and shadow as broad plateaus. The sea's shader cuts them at .40 and .62.
const ceilValue = (f) => 0.27 + 0.58 * step01(-0.7, 0.92, f);

function paintCeiling(d) {
  const { rnd, S } = d;
  const px = (n) => n / 1536; // stroke sizes below are in texels of a map this wide, whatever the bake's size
  // The field on a grid: every stroke asks it a dozen times.
  const N = 288;
  const G = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const du = i / (N - 1) - 0.5;
      const dv = j / (N - 1) - 0.5;
      const rt = Math.hypot(du, dv) || 1e-5;
      const q = Math.min(0.97, rt / CEIL_S);
      const l = (CEIL_K * q) / (1 - q);
      G[i + j * N] = ceilField((du / rt) * l, (dv / rt) * l);
    }
  }
  const at = (u, v) => {
    const fx = Math.max(0, Math.min(N - 1.001, u * (N - 1)));
    const fy = Math.max(0, Math.min(N - 1.001, v * (N - 1)));
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const a = G[i + j * N] + (G[i + 1 + j * N] - G[i + j * N]) * (fx - i);
    const b = G[i + (j + 1) * N] + (G[i + 1 + (j + 1) * N] - G[i + (j + 1) * N]) * (fx - i);
    return a + (b - a) * (fy - j);
  };
  const E = 2.5 / (N - 1);
  const angle = (u, v) => Math.atan2(at(u + E, v) - at(u - E, v), at(u, v - E) - at(u, v + E));
  const lay = (n, wMin, wMax, lMin, lMax, lit, press, tone) => {
    for (let i = 0; i < n; i++) {
      const u = rnd();
      const v = rnd();
      const len = px(lMin + rnd() * (lMax - lMin));
      const a = angle(u, v);
      // Bent along the flow, so a long stroke stays in its band.
      const cx = Math.cos(a) * len;
      const cy = Math.sin(a) * len;
      let turn = angle(u + cx, v + cy) - angle(u - cx, v - cy);
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      S.add(u, v, a, len, px(wMin + rnd() * (wMax - wMin)), Math.max(-0.5, Math.min(0.5, turn / 4)), lit, tone(ceilValue(at(u, v))), 0.5 + (rnd() - 0.5) * press, 0.3 + rnd() * 0.7);
    }
  };
  // Flat shapes. No hairs: from the decks this is what reads.
  lay(2000, 18, 28, 44, 92, 0.03, 0.1, (v) => v);
  // The same shapes in smaller strokes, so their edges are a brush's. Each its own weight of paint.
  lay(6500, 8, 13, 26, 56, 0.06, 0.34, (v) => v + (rnd() - 0.5) * 0.06);
  // Dashes along the flow, a tone lighter or darker: this is what you see the turning in.
  lay(11000, 3, 5.5, 16, 40, 0.1, 0.5, (v) => v + (rnd() < 0.5 ? -1 : 1) * (0.05 + rnd() * 0.08));
  // One eye gets rings of short strokes: one small bright thing in the great turning.
  for (const e of SPIRALS) {
    if (e[6] < 2) continue;
    const toMap = CEIL_S / (Math.hypot(e[0], e[1]) + CEIL_K);
    const cu = e[0] * toMap + 0.5;
    const cv = e[1] * toMap + 0.5;
    for (const [R, val, th] of [[0.3, 0.72, 5], [0.21, 0.86, 5], [0.13, 0.96, 6], [0.06, 1, 7]]) {
      const rad = R * e[2] * toMap;
      const n = Math.round(R * 60) + 7;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rnd() * 0.3;
        const r = rad * (0.92 + rnd() * 0.16);
        S.add(cu + Math.cos(a) * r, cv + Math.sin(a) * r, a + Math.PI / 2, ((Math.PI * 2 * r) / n) * 0.72, px(th * (0.75 + rnd() * 0.5)), 0.22, 0.2, val + (rnd() - 0.5) * 0.05, 0.5, 0.9);
      }
    }
  }
}

// ---------- paint in the air ----------
// Lamps and curls laid on like paint, not added as light. Up here the haze is so bright that added
// light just goes white and vanishes, while an amber stroke shows on the light and on the dark
// alike. Same atlas and same billboards as PaintSprites, one draw.
function paintedAir(U, list) {
  const n = list.length;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new Float32Array(n * 4);
  const b = new Float32Array(n * 4);
  const c = new Float32Array(n);
  const col = new THREE.Color();
  list.forEach(([x, y, z, size, color, cell, k], i) => {
    col.set(color);
    a.set([x, y, z, size], i * 4);
    b.set([col.r, col.g, col.b, k], i * 4);
    c[i] = cell;
  });
  g.setAttribute('aP', new THREE.InstancedBufferAttribute(a, 4));
  g.setAttribute('aC', new THREE.InstancedBufferAttribute(b, 4));
  g.setAttribute('aK', new THREE.InstancedBufferAttribute(c, 1));
  g.instanceCount = n;
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { tHalo: U.halo },
    vertexShader: `
      attribute vec4 aP,aC;attribute float aK;varying vec2 vUv;varying vec3 vC,vQ;varying float vA;
      void main(){
        vec4 mv=viewMatrix*vec4(aP.xyz,1.);
        float d=-mv.z;
        float h=fract(aP.x*.137+aP.z*.311+aP.y*.073)*6.283;
        float cr=cos(h),sr=sin(h);
        mv.xy+=vec2(position.x*cr-position.y*sr,position.x*sr+position.y*cr)*aP.w;
        vUv=(position.xy+.5+vec2(mod(aK,2.),floor(aK/2.)))*.5;
        vC=aC.rgb;
        vQ=vec3(position.xy*2.,aK>3.5?1.:-1.);
        vA=aC.a*smoothstep(1.5,aP.w*.6+4.,d)*(1.-smoothstep(70.,135.,d));
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform sampler2D tHalo;varying vec2 vUv;varying vec3 vC,vQ;varying float vA;
      void main(){
        if(vQ.z>=0.){
          // A lamp as a fan of a few long strokes, no two lamps alike. Not rings: rings on every
          // lamp read as the same target pinned all over the level.
          float r=length(vQ.xy),c=vQ.x/max(r,.001);
          // cos 3t and its multiples, so there's no atan per pixel. Each sprite already sits at its own angle.
          float c3=c*(4.*c*c-3.),c9=c3*(4.*c3*c3-3.);
          float f=clamp((.64+.18*c3+.1*c3*c3-r)*1.7,0.,1.)*(.72+.28*c9);
          f=clamp(f*vA*(1.-r*.4)*.8,0.,1.);
          gl_FragColor=vec4(mix(vC,vec3(1.,.72,.34),(1.-smoothstep(.0,.3,r))*.8)*f,f*.86);
          return;
        }
        vec4 s=texture2D(tHalo,vUv);
        float a=clamp(s.r*vA,0.,1.);
        gl_FragColor=vec4(mix(vC,vec3(1.,.66,.28),s.b)*(.7+.7*s.g)*a,a*.9);
      }`,
  }));
  m.frustumCulled = false;
  return m;
}

// ---------- the places: where the eye goes ----------
// Every number is a world metre. A deck's
// sides in city.js: +z is 0, +x is 1, -z is 2, -x is 3. What's dressed on them is noted where it matters.
const DK = Object.fromEntries(DECKS.map((d) => [d.name, d]));

// 10 and 11. The two shafts, from the street and from the swing past them. The sky down here belongs
// to the Neon Shrine, so all of the difference is in the walls. Market shaft: warm all the way up,
// rust that goes hotter as it climbs, a slot of haze at the top. Shrine shaft: indigo, running down.
function composeShafts(p) {
  const A = DK.A;
  const ah = A.half * 0.45;
  p.dark(A.x, 10, A.z, 9, 0.46, { color: 0x1c0804, squash: 1.1 });
  for (const [yy, k] of [[20, 0.34], [29, 0.46], [38, 0.6]]) p.pool(A.x, yy, A.z, 7.5, 0xff5a1c, k, { squash: 0.8 });
  p.pool(A.x, 53, A.z, 5, 0xffc070, 0.95, { squash: 0.8 });
  for (const [face, fx, fz] of [['+x', A.x + ah, A.z], ['-x', A.x - ah, A.z], ['+z', A.x, A.z + ah], ['-z', A.x, A.z - ah]]) {
    for (let i = -2; i <= 2; i++) {
      if (!i) continue;
      p.sweep(face, fx, 8, fz, [[i * ah * 0.34, 0], [i * ah * 0.28, 20], [i * ah * 0.36, 46]], {
        w: 0.38, passes: 1.2, value: (k) => 0.22 + 0.5 * k, hue: (k) => 0.62 + 0.38 * k,
      });
    }
    // The slot: one hard bright gash up the middle of the top of each face, widening as it goes.
    p.sweep(face, fx, 30, fz, [[0, 0], [0.1, 12], [0, 26]], { w: 0.34, passes: 1.8, value: 0.98, hue: 1, jitter: 0.5, lit: 0.1 });
    p.sweep(face, fx, 44, fz, [[0, 0], [0, 14]], { w: 0.62, passes: 1.6, value: 1, hue: 1, jitter: 0.6, lit: 0.1 });
  }
  // Shrine shaft: the deck's cold, thick at the top and thin at the bottom, and long drips of it
  // down the wall into the amber.
  const B = DK.B;
  const bh = B.half * 0.45;
  p.wash(B.x, 50, B.z, 8, 9, 8, 0x2c30d8, 0.95);
  p.wash(B.x, 37, B.z, 6.5, 8, 6.5, 0x4440d0, 0.6);
  p.pool(B.x, 52, B.z, 7, 0x3a3cf0, 0.34, { squash: 0.9 });
  const { rnd } = p;
  for (const [face, fx, fz] of [['+x', B.x + bh, B.z], ['-x', B.x - bh, B.z], ['+z', B.x, B.z + bh], ['-z', B.x, B.z - bh]]) {
    for (let i = 0; i < 9; i++) {
      const u = (i / 8 - 0.5) * bh * 1.9;
      const len = 14 + rnd() * rnd() * 34;
      p.sweep(face, fx, 62, fz, [[u, 0], [u + (rnd() - 0.5) * 0.3, -len * 0.5], [u + (rnd() - 0.5) * 0.2, -len]], {
        w: 0.24 + rnd() * 0.12, passes: 1.4, value: (k) => 0.1 + 0.18 * k, hue: 0.02, lit: 0.5,
      });
    }
  }
}

// 12. Market gallery. Near end black, one far stall glowing, down the walkway, in saffron. The way there
// is busy with boards turned toward it. Round the corners it's the same idea: each walkway starts dark
// and ends on a light, so the floor pulls you along it.
function composeGallery(p) {
  const y = 5 * TIER_H;
  // The corner you come round, near black, top to bottom.
  p.dark(18, y + 3, 18, 8, 0.92, { color: 0x241006 });
  p.dark(16, y + 4, 7, 7, 0.62, { color: 0x2a1204, rz: 12 });
  // The one stall, down the +z walkway.
  p.pool(-6, y + 2, 14.5, 7, 0xffb020, 1);
  p.pool(-6, y + 0.5, 16, 5.5, 0xffc030, 0.5, { squash: 0.5 });
  // The rest of the floor falls away.
  p.dark(0, y + 5, -16, 9, 0.66, { color: 0x2a1408, rx: 22, rz: 6 });
  p.dark(-16, y + 5, 0, 9, 0.58, { color: 0x2a1408, rx: 6, rz: 18 });
  // Where the +x walkway you arrive on ends.
  p.pool(15, y + 2, -14, 4, 0xffa820, 0.7);
  for (let i = 0; i < 6; i++) {
    p.sweep('up', 16, y, 15.5, [[0, (i - 2.5) * 0.5], [-8, (i - 2.5) * 0.34], [-17, (i - 2.5) * 0.18]], {
      w: 0.32, passes: 1.1, value: (k) => 0.3 + 0.5 * k, hue: (k) => 0.7 + 0.3 * k, jitter: 0.8,
    });
  }
}

// 13. Market deck. Eye: the stalls on the +z rim and the strip lights over them. The mast corner toward
// the spire, where you land, goes nearly black, and the boards fan out toward the light.
function composeMarketDeck(p) {
  const D = DK.A;
  const zs = D.z + D.half - 1;
  p.dark(D.x - 5.9, D.y + 2.5, D.z - 5.9, 5.5, 0.62, { color: 0x300808 });
  p.dark(D.x, D.y + 11, D.z - 1, 8, 0.28, { color: 0x400c04, squash: 0.5 });
  p.pool(D.x, D.y + 1.8, zs, 5, 0xffa030, 0.66, { squash: 0.8 });
  p.pool(D.x + 2, D.y + 0.3, zs - 3.5, 3.4, 0xff8020, 0.4, { squash: 0.5 });
  for (let i = -4; i <= 4; i++) {
    p.sweep('up', D.x + i * 1.4, D.y, D.z - 4.2, [[0, 0], [i * 0.3, 3.4], [i * 0.62, 8.2]], {
      w: 0.36, passes: 1.2, value: (k) => 0.3 + 0.5 * k, hue: (k) => 0.66 + 0.34 * k, jitter: 0.6,
    });
  }
}

// 14. The neon shrine, the proof. The gate and its niche are on the deck's +x side.
function composeShrineDeck(p) {
  const D = DK.B;
  // More color than light: the boards stay a dark well with teal and magenta in them.
  p.wash(D.x + 5, D.y + 1.4, D.z, 5, 3, 5, 0x28e6f0, 0.8);
  p.pool(D.x + 6, D.y + 3, D.z, 3.6, 0x28e6f0, 0.5);
  p.pool(D.x + 5.5, D.y + 1.8, D.z + 3.2, 2.9, 0xff2bb0, 0.36);
  p.dark(D.x - 7.5, D.y + 3, D.z - 4, 6, 0.6, { color: 0x180c44, rz: 10 });
  p.dark(D.x - 1, D.y + 10, D.z, 7, 0.45, { color: 0x180c44, squash: 0.6 });
  // A whirlpool in the boards, wound around the gate's foot, its eye the brightest thing down there.
  p.swirl('up', D.x + 2.6, D.y, D.z, {
    reach: 8, sense: -1, arms: 3, w: 0.3, l: 1.15, lit: 0.26,
    value: (k, arm) => 0.26 + 0.42 * arm * arm + 0.34 * k * k,
    hue: (k, arm) => 0.14 + 0.5 * arm * k,
  });
  // And in the air behind the gate, turning the other way.
  p.curl(D.x + 10, D.y + 5, D.z, 15, 0x38d8ea, 0.17);
  p.curl(D.x + 8, D.y + 8, D.z + 6, 9, 0xe040c0, 0.12);
  // The rings were 8 m across, and from the route they read as a target pinned to the tower behind.
  p.lamp(D.x + 5.5, D.y + 2.6, D.z, 5, 0x28e6f0, 0.2);
}

// The round windows of paper row, from the bays in city.js. x, y, z, radius, face.
const PAPER_MOONS = [
  [-8.95, 73.9, 10.8, 1.18, '+z'], [8.95, 73.9, 10.8, 1.18, '+z'],
  [10.8, 79.25, 8.95, 0.83, '+x'], [10.8, 79.25, 5.37, 0.83, '+x'], [10.8, 79.25, 1.79, 0.83, '+x'], [10.8, 73.9, -1.79, 1.18, '+x'], [10.8, 79.25, -1.79, 0.83, '+x'],
  [5.37, 73.9, -10.8, 1.18, '-z'],
  [-10.8, 79.25, -8.95, 0.83, '-x'], [-10.8, 79.25, 1.79, 0.83, '-x'], [-10.8, 73.9, 5.37, 1.18, '-x'],
];

// 15. Paper row. The whole floor goes pale, the walls up to nearly the sky's own value (surface.light),
// in enormous flat pulls. The round windows are the only dark shapes: their strokes are dark enough
// that the pale doesn't take them.
function composePaperRow(p) {
  const y = 6 * TIER_H;
  const b = bodyHalf(6);
  for (const [face, fx, fz] of [['+x', b, 0], ['-x', -b, 0], ['+z', 0, b], ['-z', 0, -b]]) {
    for (let i = 0; i < 5; i++) {
      const u = (i / 4 - 0.5) * b * 1.7;
      p.sweep(face, fx, y + 5.8, fz, [[u, -5], [u, 5]], { w: 1.1, passes: 0.7, value: 0.56, hue: 0.56, jitter: 0.5, lit: 0.1 });
    }
  }
  for (const [x, yy, z, r, face] of PAPER_MOONS) {
    // A thick rim of short strokes that follow the circle, broad enough that the sheet's wander never
    // shows the wall inside it. The lit paper is glow, which the coat doesn't touch.
    p.swirl(face, x, yy, z, { reach: r * 0.96, n: Math.round(r * 60), sense: 1, arms: 2, w: 0.2, l: 0.46, lit: 0.1, value: () => 0.03 + p.rnd() * 0.04, hue: () => 0.3 });
    p.rings(face, x, yy, z, [[r * 0.98, 0.03, 0.3, 0.16], [r * 1.08, 0.03, 0.3, 0.16], [r * 1.17, 0.05, 0.3, 0.12]], { len: 0.42, broken: 0, lit: 0.06 });
  }
}

// 16. Teahouse. One lit paper screen with a figure on it, on the +z rim. The rest of it is held right
// down: plum sky (AIR), black tile, a dark mass on the side you land on, so the screen is the
// brightest thing as you arrive and its light fans out across the boards toward you.
function composeTeahouse(p) {
  const D = DK.F;
  const sx = D.x;
  const sz = D.z + D.half - 0.7;
  p.pool(sx, D.y + 1.2, sz - 0.8, 3.1, 0xffa860, 0.8);
  p.pool(sx, D.y + 0.4, sz - 2.8, 2.6, 0xff9a58, 0.5, { squash: 0.5 });
  p.dark(D.x - 5, D.y + 3, D.z - 3, 6, 1, { color: 0x180818 });
  p.dark(D.x + 4, D.y + 3, D.z - 4.5, 4.5, 0.86, { color: 0x180818 });
  p.dark(D.x, D.y + 7, D.z - 1, 6, 0.6, { color: 0x180818, squash: 0.7 });
  // The screen's light on the boards, a fan of long strokes running away from it.
  const { rnd } = p;
  for (let i = 0; i < 26; i++) {
    const a = Math.PI + (rnd() - 0.5) * 2.5;
    const r0 = 0.5 + rnd() * 0.8;
    const r1 = r0 + 1.4 + rnd() * rnd() * 3.2;
    p.sweep('up', sx + (rnd() - 0.5) * 2.4, D.y, sz - 0.7, [[Math.sin(a) * r0, Math.cos(a) * r0], [Math.sin(a) * r1, Math.cos(a) * r1]], {
      w: 0.14 + rnd() * 0.08, passes: 1.1, value: (k) => 0.82 - 0.4 * k, hue: 0.9, jitter: 0.3, lit: 0.2,
    });
  }
  // Steam off the brazier, and nothing else moving.
  p.curl(D.x + 2.6, D.y + 1.6, sz + 0.1, 3.6, 0xffc8b0, 0.16);
  p.curl(D.x + 2, D.y + 3.4, sz, 5, 0xe8a0b0, 0.1);
}

// 17. Cable yard. Near black oxide walls against a lit steel sky: the green lives on the metal now
// (surface.light), the diagonals are the lighter strokes on it, one teal light down the -z side.
function composeCableYard(p) {
  const y = 7 * TIER_H;
  const b = bodyHalf(7);
  for (const [face, fx, fz] of [['+x', b, 0], ['-x', -b, 0], ['+z', 0, b], ['-z', 0, -b]]) {
    for (let i = 0; i < 5; i++) {
      const v = 1.2 + i * 2.1;
      // Every second pull is lighter, so they read as cables of paint against the dark.
      p.sweep(face, fx, y, fz, [[-b, v - 1.5], [0, v + 2.5], [b, v + 6.5]], {
        w: 0.38, passes: 0.8, value: (k) => (i % 2 ? 0.2 + 0.1 * k : 0.56 + 0.3 * k), hue: i % 2 ? 0.12 : 0.92, jitter: 0.6,
      });
    }
  }
  p.dark(b + 3, y + 3, -b - 3, 4.5, 0.55, { color: 0x061410 });
  p.pool(4.5, y + 3, -b - 1.2, 3.8, 0x20e0d0, 0.8);
  p.pool(4.5, y + 0.3, -b - 3.5, 2.8, 0x18c8c0, 0.44, { squash: 0.5 });
  // The sparks: small, hard and far apart.
  for (const [x, yy, z] of [[-6, 3.4, -b - 0.6], [b + 0.6, 7, -3], [b + 0.6, 3, 6], [-b - 0.6, 6.5, 2], [2, 8, b + 0.6], [-5, 3, b + 0.6]]) {
    p.pool(x, y + yy, z, 1.5, 0x40fff0, 0.7);
  }
}

// 18. Cable yard deck. Iron air. Drums and transformers as black masses on the +x rim against the
// bright wedge painted into the ceiling above them (WEDGES), heavy dark diagonals across the boards.
function composeYardDeck(p) {
  const D = DK.C;
  const rx = D.x + D.half - 1.1;
  p.dark(rx, D.y + 1.4, D.z + 2.5, 2.8, 0.74, { color: 0x06080c });
  p.dark(rx, D.y + 1, D.z - 2.5, 2.4, 0.74, { color: 0x06080c });
  p.dark(D.x - 5, D.y + 3, D.z + 5, 5.5, 0.42, { color: 0x10141c });
  p.pool(D.x - 4.5, D.y + 1.8, D.z - 6, 2.6, 0x30f0e8, 0.5);
  for (let i = -3; i <= 3; i++) {
    p.sweep('up', D.x + i * 2.6, D.y, D.z, [[-5, -3.2], [5, 3.2]], {
      w: 0.6, passes: 0.8, value: (k) => (i % 2 ? 0.22 + 0.12 * k : 0.62 - 0.14 * k), hue: 0.1, jitter: 0.7,
    });
  }
}

// 19. High temple. redRope() is the one strong thing. Bone and lilac everywhere else (surface.light).
function composeHighTemple(p) {
  const y = 8 * TIER_H;
  const b = bodyHalf(8);
  p.wash(0, y + 4, -b - 2, b + 4, 2, 2.5, 0xffd8d0, 0.2);
  p.dark(b + 3, y + 4, b + 3, 3.5, 0.14, { color: 0x4030a0 });
}

// 20. High temple deck. White-gold. The bell on the +x rim stands in the one pool of warm light, and the
// banners on their poles are the darkest thing there (surface.light).
function composeTempleDeck(p) {
  const D = DK.D;
  const bx = D.x + D.half - 1.05;
  // On boards this pale, warmth has to be color more than light, or it just goes white.
  p.wash(bx - 2.2, D.y + 0.2, D.z, 3.6, 1.2, 3.6, 0xff8418, 0.85);
  p.pool(bx - 0.6, D.y + 0.2, D.z, 3, 0xff9828, 0.3, { squash: 0.45 });
}

// 21. Under the cloud. The sea's shader takes the shapes out of the sky as you rise (uBelow in sky.js),
// the white comes in as huge pulls (cinema.js), and the walls go up into it in big pale strokes. The
// bright opening is over deck E, so the eye knows where it's going, and E's own dark stands in it.
function composeUnderCloud(p) {
  p.wash(0, 97, 0, 90, 7, 90, 0xfff4e8, 0.25);
  p.wash(0, 102, 0, 125, 3, 125, 0xc8dcff, 0.9);
}

// One red rope, along the -z wall of the high temple, over the pale one that's there. The only strong
// color on that floor. Unlit, so no light changes it and the fog still takes it.
function redRope() {
  const y = 8 * TIER_H + 3.75;
  const b = bodyHalf(8);
  const z = -b - 0.34;
  const N = 140;
  const pts = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    pts.push(new THREE.Vector3(-b + 2 * b * t, y - 1.2 * t * (1 - t) - 0.03, z));
  }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), N, 0.15, 5, false);
  // Painted, since it's unlit: two reds wound along it in short dabs, and its underside in the dark.
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv;
  const col = new Float32Array(pos.count * 3);
  const c0 = new THREE.Color(0xc42a22);
  const c1 = new THREE.Color(0x5a0a10);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const w = Math.sin(uv.getX(i) * N * 1.45 + uv.getY(i) * Math.PI * 2);
    c.copy(c1).lerp(c0, step01(-0.1, 0.1, w)).multiplyScalar(0.62 + 0.38 * step01(-0.6, 0.4, nor.getY(i)));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true }));
}

// ---------- the air, place by place ----------
// What the sky and the haze take up where the camera is: x0, x1, y0, y1, z0, z1, soft, r, g, b, value.
// Written out, not read from the mood, because a surface's color is not the sky's: a neon pool on a
// wall must not flood the air around it, and the cable yard's green belongs on its metal. Later rows
// win. Each deck's box is its boards and a bit of air around them.
const air = (x0, x1, y0, y1, z0, z1, soft, r, g, b, v) => [x0, x1, y0, y1, z0, z1, soft, r, g, b, v];
const deckAir = (d, r, g, b, v) => air(d.x - d.half - 7, d.x + d.half + 7, d.y - 6, d.y + 12, d.z - d.half - 7, d.z + d.half + 7, 4, r, g, b, v);
const floorAir = (pl, r, g, b, v) => air(pl.min[0], pl.max[0], pl.min[1], pl.max[1], pl.min[2], pl.max[2], 2.5, r, g, b, v);
const AIR = [
  floorAir(P.marketGallery, 1.18, 0.98, 0.6, 0.16), // a hot brass plate
  floorAir(P.paperRow, 1.06, 0.95, 1.0, 0.42), // rose and cream, as pale as the walls
  floorAir(P.cableYard, 0.58, 0.84, 1.08, 0.22), // lit steel, the walls black against it
  floorAir(P.highTemple, 0.98, 0.98, 1.1, 0.44), // bone
  deckAir(DK.A, 1.4, 0.78, 0.52, -0.12), // the market's real sky
  deckAir(DK.B, 0.55, 0.62, 1.42, -0.5), // a cold violet well, from every side
  deckAir(DK.F, 0.74, 0.42, 0.84, -0.9), // deep plum, so the screen is the brightest thing
  air(DK.C.x - 16, DK.C.x + 16, DK.C.y - 6, DK.C.y + 12, DK.C.z - 16, DK.C.z + 17, 4, 0.66, 0.92, 1.34, -1.15), // iron, with the dark teal vortex in it, all the way round
  deckAir(DK.D, 1.14, 1.06, 0.82, 0.2), // white-gold
  air(-125, 125, 99, 106, -125, 125, 3, 0.94, 1.02, 1.12, 0.14), // the last metres: the banks on the sea lose their orange shadow
];
const areaAir = (c, o) => {
  if (c.y < 44 || c.y > 106) return; // below and above, it's the other levels' air
  // Fades into what's below, through the shafts' tops.
  const low = step01(44, 50, c.y);
  let r = 1 + (o[0] - 1) * (1 - low);
  let g = 1 + (o[1] - 1) * (1 - low);
  let b = 1 + (o[2] - 1) * (1 - low);
  let v = o[3] * (1 - low);
  for (const A of AIR) {
    const d = Math.max(A[0] - c.x, c.x - A[1], A[2] - c.y, c.y - A[3], A[4] - c.z, c.z - A[5]);
    if (d >= 0) continue;
    const w = step01(0, A[6], -d);
    r += (A[7] - r) * w;
    g += (A[8] - g) * w;
    b += (A[9] - b) * w;
    v += (A[10] - v) * w;
  }
  o[0] = r; o[1] = g; o[2] = b; o[3] = v;
};

// ---------- what a place's paint is, on its surfaces ----------
const near = (d, pad) => `max(abs(vWPos.x-(${d.x.toFixed(2)})),abs(vWPos.z-(${d.z.toFixed(2)})))<${(d.half + pad).toFixed(1)}`;
// How loud the fine marks are. They're the same tile everywhere, so a quiet place needs them quiet.
const FINE_CHUNK = `
  float sR=max(abs(vWPos.x),abs(vWPos.z)),sY=vWPos.y,sF=1.;
  if(sR<23.)sF=sY<72.?.9:sY<84.?.08:sY<96.?.3:.06;
  else if(${near(DK.D, 6)})sF=.15;
  else if(${near(DK.C, 6)})sF=.7;
  else if(${near(DK.F, 6)})sF=.4;
  pFine=mix(1.,sF,pW);
`;
// The ground coat of a few places, after the light and before the mood. A tint only multiplies what's
// there, and amber timber times green is mud; these places change their pigment. Runs on every lit
// pixel at these heights, so it's a few comparisons and one mix.
const COAT_CHUNK = `
  float sR=max(abs(vWPos.x),abs(vWPos.z)),sY=vWPos.y;
  if(sY>71.5&&sR<22.){
    vec3 sC;float sK;
    if(sY<84.){
      // Paper row: rose and cream, nearly the sky's value. Only the darkest strokes refuse it: the round windows.
      sC=mix(vec3(.95,.74,.74),vec3(1.,.87,.76),smoothstep(.42,.66,pStroke.b))*(1.+(pStroke.r-.5)*.5);
      sK=pUp&&sY<72.4?.42:.8;
      float sI=(1.-smoothstep(.16,.24,pStroke.r))*(1.-smoothstep(.3,.5,abs(sR-10.75)));
      sC=mix(sC,vec3(.045,.02,.05),sI);
      sK=mix(sK,1.,sI);
    }else if(sY<96.){
      // Cable yard: oxide and gunmetal, near black, its lighter strokes the metal catching the sky.
      // Windows and signs are glow, and the coat doesn't reach them.
      float sL=dot(outgoingLight,vec3(.3,.59,.11));
      sC=mix(vec3(.05,.07,.1),vec3(.03,.2,.16),smoothstep(.34,.66,pStroke.b))*(.3+1.1*sL)*(.4+2.2*max(pStroke.r-.24,0.));
      sK=pUp?.7:.97;
    }else{
      // High temple: bone and lilac, like a pale cloth, so the rope is the first contrast you see.
      sC=mix(vec3(.84,.82,.92),vec3(.96,.91,.84),smoothstep(.34,.62,pStroke.b))*(1.+(pStroke.r-.5)*.36);
      sK=pUp&&sY<96.4?.36:.84;
    }
    outgoingLight=mix(outgoingLight,sC,sK*pW);
  }else if(${near(DK.D, 6)}&&sY>${DK.D.y - 6}.){
    vec2 sQ=vWPos.xz-vec2(${DK.D.x.toFixed(2)},${DK.D.z.toFixed(2)});
    if(sY<${DK.D.y}.)outgoingLight=mix(outgoingLight,vec3(.98,.9,.74)*(.82+pStroke.r*.3),.74*pW);
    else if(!pUp&&sY>${DK.D.y + 1}.5){
      // The banners on their poles, the darkest thing on the deck.
      float sA=max(abs(sQ.x-5.4),abs(abs(sQ.y)-4.4)-1.),sB=max(abs(sQ.y+5.4),abs(abs(sQ.x)-4.4)-1.);
      if(min(sA,sB)<.55)outgoingLight=mix(outgoingLight,vec3(.075,.05,.06)*(.6+pStroke.r),.94*pW);
    }
  }else if(${near(DK.F, 6)}&&sY<${DK.F.y}.&&sY>${DK.F.y - 5}.){
    // The teahouse's tile sinks: you land over black.
    outgoingLight=mix(outgoingLight,outgoingLight*vec3(.2,.1,.2),.9*pW);
  }else if(${near(DK.C, 6)}&&sY<${DK.C.y}.&&sY>${DK.C.y - 5}.){
    // The yard deck's is iron.
    outgoingLight=mix(outgoingLight,vec3(.42,.58,.74)*dot(outgoingLight,vec3(.3,.59,.11)),.9*pW);
  }
`;

export default {
  id: 'steps',
  air: areaAir,
  surface: { fine: FINE_CHUNK, light: COAT_CHUNK },
  from: 52,
  paint: {
    amount: 1,
    tone: 0.95,
    hue: 0.9,
    ridge: 1.1,
    dark: 0.14,
    pastel: 0.2,
    dash: 0.55,
    fogBreak: 0.28,
    moodAir: 0.9, // how much the sky takes up the place you're standing in
    live: [0.14, 0.2, 0, 0.18], // light breathing, a gust passing, rain running, reflections moving
    shadow: 0x3a1c2a,
    light: 0xffe6c4,
    cool: [0.84, 0.72, 0.94],
    warm: [1.22, 1.0, 0.72],
    air: 1,
    sea: [[1.16, 0.64, 0.42], [1.12, 0.78, 0.52], [1.06, 0.9, 0.66]],
    seaGain: 0.9,
    domeAmount: 1,
    domeValue: 0.5,
    domeLight: 0.24,
    domeHue: 0.8,
    domeRidge: 0.5,
    contour: 0.9,
    contourColor: 0x1c0a14,
    ink: 0x10060c,
    canvas: 0.9,
    warp: 0.9,
    bloom: 0.42,
  },
  strokes: {
    // Walls: long diagonals, as if the haze were dragged across them.
    wall: { field: (u, v) => Math.PI * 0.42 + tileWave(u, v) * 0.5, passes: PASSES },
    // Floors: along the boards, which all run north and south. Warm, with the odd cool one.
    ground: { field: (u, v) => Math.PI / 2 + tileWave(u, v) * 0.07, passes: BOARDS, hue: (u, v, rnd) => 0.34 + rnd() * 0.66 },
  },
  // The big strokes of the whole level, at any place no area speaks for.
  character: {
    wall: { dir: Math.PI * 0.42, wander: 0.42, spread: 0.6, masses: 0.24, hue: 0.5, hueSpread: 1 },
    ground: { dir: Math.PI / 2, wander: 0.08, spread: 0.34, masses: 0.14, hue: 0.67, hueSpread: 0.66 },
  },
  // Each named place, with its own palette, strokes and light. Placed in the order that they should paint over each other.
  areas: [
    // Rust and shadow, climbing, warm all the way up, against the shrine shaft next to it.
    { place: P.marketShaft, tint: [1.62, 0.72, 0.42], mood: 0.06, light: { dir: [0, 0.8, 0.5], value: 0.08 }, strokes: { wall: { dir: Math.PI / 2, wander: 0.1, size: 1.2, long: 1.9, spread: 0.5, masses: 0.24, hue: 0.8, hueSpread: 0.4 }, ground: { spread: 0.2, masses: 0.1, hue: 0.72, hueSpread: 0.2 } } },
    // Indigo from the deck down, thinning. compose() runs the drips.
    { place: P.shrineShaft, tint: [0.72, 0.68, 1.3], mood: -0.16, strokes: { wall: { dir: Math.PI / 2, wander: 0.06, size: 1.3, long: 2, spread: 0.5, masses: 0.2, hue: 0.14, hueSpread: 0.4 } } },
    // Everything bleaches. The strokes go huge and soft on the way into the white.
    { place: P.underCloud, tint: [0.98, 1.0, 1.16], mood: 0.14, strokes: { wall: { dir: Math.PI / 2, wander: 0.12, size: 1.9, long: 1.5, spread: 0.26, masses: 0.1, lit: 0.5, edge: 0.3, hue: 0.42, hueSpread: 0.5 }, ground: { size: 1.9, long: 1.4, spread: 0.16, masses: 0.06, hue: 0.42, hueSpread: 0.4, wander: 0.14 } } },
    // Saffron, small and busy, under a sky lit like a hot brass plate.
    {
      place: P.marketGallery,
      tint: [1.26, 1.02, 0.56],
      mood: -0.14,
      light: { dir: [0.3, 0.3, 0.9], value: 0.1, hue: 0.16 },
      strokes: {
        wall: { size: 0.8, wander: 0.72, curl: 0.2, spread: 0.84, masses: 0.2, hue: 0.74, hueSpread: 0.56 },
        ground: { size: 0.72, long: 0.9, wander: 0.5, spread: 0.46, masses: 0.14, hue: 0.86, hueSpread: 0.36, edge: 0.3 },
      },
    },
    // Rose and cream. Enormous flat strokes, nothing happening in them. The pale itself is surface.light.
    {
      place: P.paperRow,
      tint: [1.1, 0.96, 0.98],
      mood: 0.1,
      light: { dir: [-0.5, 0.3, 0.8], value: 0.03 },
      strokes: {
        wall: { dir: Math.PI / 2, wander: 0.05, size: 2.1, long: 2, spread: 0.13, masses: 0.03, lit: 0.4, edge: 0.3, hue: 0.54, hueSpread: 0.4 },
        ground: { size: 2, long: 2, wander: 0.04, spread: 0.1, masses: 0.03, hue: 0.54, hueSpread: 0.3, edge: 0.2, lit: 0.5 },
      },
    },
    // Oxide and gunmetal, every stroke dragged the way the cables run. The color is surface.light.
    {
      place: P.cableYard,
      tint: [0.94, 1.02, 0.98],
      mood: -0.08,
      light: { dir: [0.8, 0.1, -0.4], value: 0.12, hue: -0.1 },
      strokes: {
        wall: { dir: 0.55, wander: 0.1, size: 1.3, long: 2, spread: 0.8, masses: 0.14, hue: 0.42, hueSpread: 0.9, edge: 0.25 },
        ground: { dir: 0.55, wander: 0.1, size: 1.2, long: 1.7, spread: 0.46, masses: 0.14, hue: 0.4, hueSpread: 0.8, edge: 0.2 },
      },
    },
    // Bone and lilac, long vertical strokes like a pale cloth. Nearly no contrast, so the rope is loud.
    {
      place: P.highTemple,
      tint: [1.0, 1.0, 1.08],
      mood: 0.08,
      strokes: {
        wall: { dir: Math.PI / 2, wander: 0.04, size: 1.9, long: 2.1, spread: 0.12, masses: 0.02, lit: 0.4, edge: 0.3, hue: 0.46, hueSpread: 0.5 },
        ground: { size: 1.7, long: 1.9, wander: 0.05, spread: 0.1, masses: 0.03, hue: 0.42, hueSpread: 0.4, edge: 0.3 },
      },
    },
    // Hot orange under the canopies. The busiest paint on the climb, and the most saturated sky.
    {
      place: P.marketDeck,
      tint: [1.4, 0.78, 0.52],
      mood: -0.12,
      light: { dir: [0.1, 0.4, 0.9], value: 0.12, hue: 0.2 },
      strokes: {
        wall: { size: 0.8, wander: 0.6, spread: 0.84, masses: 0.26, hue: 0.8, hueSpread: 0.5 },
        ground: { size: 0.95, long: 1.2, hue: 0.86, hueSpread: 0.34, spread: 0.46, masses: 0.24, wander: 0.2, edge: 0.3 },
      },
    },
    // The neon shrine deck, the proof: a cold violet well in the amber world, teal and magenta at
    // the gate, a whirlpool in the boards, a dark mass on the side you come from. See compose().
    {
      place: P.neonShrine,
      tint: [0.55, 0.62, 1.42],
      mood: -0.4,
      light: { dir: [0.9, 0.2, 0.1], value: 0.14, hue: -0.2 },
      strokes: {
        wall: { dir: Math.PI * 0.4, wander: 0.5, curl: 0.62, size: 1.1, spread: 0.8, masses: 0.3, hue: 0.26, hueSpread: 0.6 },
        ground: { wander: 0.3, curl: 0.3, spread: 0.46, masses: 0.24, hue: 0.26, hueSpread: 0.5, edge: 0.3 },
      },
    },
    // Iron air. Heavy diagonals on everything, the boards too, and black masses against one bright wedge.
    {
      place: P.yardDeck,
      tint: [0.62, 0.98, 1.22],
      mood: -0.36,
      light: { dir: [0.68, 0.25, -0.7], value: 0.16, hue: -0.14 },
      strokes: {
        wall: { dir: 0.42, wander: 0.08, size: 1.4, long: 1.9, spread: 0.68, masses: 0.3, hue: 0.14, hueSpread: 0.5, edge: 0.4 },
        ground: { dir: 0.7, wander: 0.06, size: 1.35, long: 1.9, spread: 0.54, masses: 0.28, hue: 0.14, hueSpread: 0.44, edge: 0.15 },
      },
    },
    // Dusk pink, held right down, for the one lit screen.
    {
      place: P.teahouse,
      tint: [1.14, 0.66, 0.84],
      mood: -0.42,
      light: { dir: [0, 0.2, 1], value: 0.12, hue: 0.24 },
      strokes: {
        wall: { wander: 0.32, curl: 0.34, size: 0.95, spread: 0.46, masses: 0.3, hue: 0.6, hueSpread: 0.5 },
        ground: { size: 1.2, long: 1.3, wander: 0.1, hue: 0.7, hueSpread: 0.4, spread: 0.22, masses: 0.26 },
      },
    },
    // White-gold, close under the cloud. Big and soft, banners the darkest thing, one warm pool for the bell.
    {
      place: P.templeDeck,
      tint: [1.14, 1.06, 0.82],
      mood: 0.2,
      strokes: {
        wall: { wander: 0.06, size: 1.7, long: 1.7, spread: 0.26, masses: 0.08, hue: 0.6, hueSpread: 0.4, lit: 0.6 },
        ground: { size: 1.7, long: 1.9, hue: 0.56, hueSpread: 0.3, spread: 0.14, masses: 0.05, wander: 0.05, edge: 0.3, lit: 0.6 },
      },
    },
  ],
  // Where the eye goes. Marks in the world's metres, on top of the areas.
  compose(p) {
    composeShafts(p);
    composeGallery(p);
    composeMarketDeck(p);
    composeShrineDeck(p);
    composePaperRow(p);
    composeTeahouse(p);
    composeCableYard(p);
    composeYardDeck(p);
    composeHighTemple(p);
    composeTempleDeck(p);
    composeUnderCloud(p);
  },
  // Mostly seen through the sea's thin edge and on the way up from the street: heat curling.
  dome: {
    setup: {
      seed: 5202,
      eddies: [[-140, 22, 0.24, 1, 3], [-60, 16, 0.2, -1, 2], [30, 26, 0.26, 1, 3], [110, 18, 0.22, -1, 3], [170, 36, 0.3, 1, 2]],
      drift: 0.4,
    },
    paint(d) {
      const value = (spread) => (s, rnd) => 0.5 + s.inf * s.band * 0.3 + (rnd() - 0.5) * spread;
      d.layer(3000, d.t(9), d.t(15), d.t(22), d.t(52), 0.24, value(0.16));
      d.layer(12000, d.t(4), d.t(7), d.t(12), d.t(28), 0.34, value(0.3));
      d.layer(4500, d.t(2.5), d.t(4), d.t(7), d.t(16), 0.42, value(0.44));
    },
  },
  // The sky of this level is the underside of the sea of cloud, 30 to 40 m over your head: great
  // rolling bands wound around the spire and into eddies. Big value shapes first, then strokes
  // that run along them, so the hand follows the shape. A flat map, 840 m across.
  ceiling: {
    setup: { seed: 7303, size: 2048, cap: 24000, planar: true },
    paint: paintCeiling,
  },
  dress(ctx) {
    const { rnd } = ctx;
    // The lines of lanterns strung from each deck's mast to the spire. Each gets a fan of strokes in
    // its deck's color, and the amber it hangs in curls around it. One lamp in the level keeps rings
    // of short strokes, the middle one over the market: rings everywhere are a stamp.
    const FAN = 4;
    const LAMP_COLOR = { A: 0xd65c14, B: 0x6a3cc0, F: 0xa83a58, C: 0x188a84, D: 0xc89a48 };
    const air = [];
    for (const d of ctx.level.decks ?? []) {
      if (!d.mast) continue;
      const q = Math.atan2(d.mast[0], d.mast[2]);
      const tier = Math.round(d.mast[1] / TIER_H);
      const half = tierHalf(Math.min(tier, 13));
      const a = d.mast;
      const c = [Math.sin(q) * half, tier * TIER_H, Math.cos(q) * half];
      const m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - 7.2, (a[2] + c[2]) / 2];
      for (let k = 1; k < 7; k++) {
        const t = k / 7;
        const i = 1 - t;
        const P = [0, 1, 2].map((n) => i * i * a[n] + 2 * i * t * m[n] + t * t * c[n]);
        if (P[1] >= 100) continue; // above that it's in the cloud
        air.push([P[0], P[1] - 1, P[2], 4.6, LAMP_COLOR[d.name] ?? 0xd65c14, d.name === 'A' && k === 3 ? HALO.LAMP : FAN, 0.62]);
        // The amber curls around a lantern, out in the open air. Not the ones by the spire: a curl
        // laid over its dark wall stains it orange. The rolls stay either way, so the rest don't move.
        const cx = P[0] + (rnd() - 0.5) * 6;
        const cy = P[1] + (rnd() - 0.5) * 5;
        const cz = P[2] + (rnd() - 0.5) * 6;
        const cs = 7 + rnd() * 5;
        const ck = 0.16 + rnd() * 0.08;
        if (k % 2 && k < 4) air.push([cx, cy, cz, cs, 0xd89a60, HALO.SWIRL, ck]);
      }
    }
    // Haze standing between the decks, big and thin. Fill rate: see the budget.
    for (let i = 0; i < 12; i++) {
      const a = rnd() * 6.283;
      const d = 34 + rnd() * 74;
      ctx.sprites.add(Math.sin(a) * d, 58 + rnd() * 40, Math.cos(a) * d, 20 + rnd() * 26, 0xffd8a8, HALO.SWIRL, 0.11 + rnd() * 0.09);
    }
    // The big lanterns on the towers.
    for (const l of ctx.spots.lamps) {
      if (l.y >= ctx.from - 4 && l.y < 100) air.push([l.x, l.y, l.z, 3 + l.r * 7, 0xd65c14, FAN, 0.46]);
    }
    if (air.length) ctx.group.add(paintedAir(ctx.U, air));
    ctx.group.add(redRope());
    for (const s of ctx.spots.signs) {
      if (s.y >= ctx.from - 6 && s.y < ctx.to) ctx.sprites.add(s.x, s.y + s.h * 0.5, s.z, 2 + s.h * 1.05, s.color, HALO.DASH, 0.22); // a smear of strokes: rings on every sign would be the same stamp again
    }
  },
  // The far cut-out towers: nearly flat paper here, or their fine brush turns them to fur.
  update(dt, t, ctx, y) {
    ctx.U.pNowAmt.value *= 1 - 0.84 * step01(46, 58, y) * (1 - step01(100.5, 105, y));
  },
};
