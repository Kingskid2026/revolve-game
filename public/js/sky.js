// Above the clouds the world turns into a painting. Everything painted here is baked
// once at load, on the GPU, by drawing tens of thousands of real brushstrokes into a few
// textures along a flow field. At run time the sky, the sea and the banks only read
// those textures, so the per-pixel cost is a handful of lookups.
//
// The dome is stored in a stereographic projection: it keeps a stroke's shape anywhere
// in the sky, has no seam, and gives the horizon, where people look, twice the texels.
import * as THREE from 'three';
import { DOME_S, Strokes, bakeStrokes, paintTile, paintFromCanvas } from './brush.js';

export const SKY_S = DOME_S;
export const MOON_DIR = new THREE.Vector3(-300, 470, -860).normalize();
const DOME = 2048;
const FLOW = 256;

let seed = 90210;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const rr = (a, b) => a + (b - a) * rnd();
const lin = (hex) => new THREE.Color(hex);
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Direction to the plane the dome is painted on.
const toPlane = (x, y, z) => [x / (1 + y), z / (1 + y)];
const fromAzEl = (azDeg, elDeg) => {
  const a = (azDeg * Math.PI) / 180;
  const e = (elDeg * Math.PI) / 180;
  return toPlane(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
};

export function skyUniforms() {
  return {
    skyPaint: { value: null },
    skyFlow: { value: null },
    brush: { value: null },
    cloudPaint: { value: null },
    farPaint: { value: null },
    moonDir: { value: MOON_DIR.clone() },
    skyDim: { value: 0 },
    skyQ: { value: 0 },
    skyGain: { value: 1 },
    seaTurn: { value: 0 }, // how far the clouds have gone round the spire while the Coil was up.
    // The air of the floor you're on, written by levels/open-sky.js each frame. Numbers only.
    skyAirGap: { value: new THREE.Vector4(1, 1, 1, 0) }, // rgb what the sky between the clouds turns to, a how far
    skyAirHaze: { value: new THREE.Vector4(1, 1, 1, 0) }, // rgb what the far air turns to, a how far
    skyAirShape: { value: new THREE.Vector4(0, 0, 0, 0) }, // x clouds dragged out by the wind, y how far islands sink, z which place, 0 to 6, w clouds bleached of their blue
    skyAirMir: { value: new THREE.Color(1, 1, 1) }, // what the boards' mirror takes up
  };
}

// The dome's palette as a ramp. v is a value, h leans cool (0) to warm (1). Near walls, the near
// islands and anything else that should look painted by the same hand read this.
export const SKY_RAMP = `
  vec3 skyRamp(float v,float h){
    vec3 c=mix(vec3(.007,.012,.06),vec3(.014,.026,.13),smoothstep(.04,.18,v));
    c=mix(c,vec3(.03,.062,.25),smoothstep(.2,.3,v));
    c=mix(c,vec3(.09,.16,.42),smoothstep(.36,.44,v));
    c=mix(c,vec3(.25,.35,.64),smoothstep(.52,.6,v));
    c=mix(c,vec3(.5,.58,.8),smoothstep(.68,.76,v));
    c=mix(c,mix(vec3(.74,.8,.92),vec3(.98,.84,.6),smoothstep(.5,.8,h)),smoothstep(.84,.92,v));
    c=mix(c,vec3(1.08,1.,.82),smoothstep(1.06,1.14,v));
    return c*mix(vec3(.86,1.02,1.06),vec3(1.12,1.,.84),h);
  }
`;

// The same ramp where warm light lands, the dome's gold: the darks stay ultramarine, so gold and
// blue lie stroke beside stroke, and the lights go ochre, gold and cream rather than salmon. rose: 0 is clean gold, 1 goes through plum on the way (the crown).
export const GOLD_RAMP = `
  vec3 goldRamp(float v,float rose){
    vec3 c=mix(vec3(.01,.018,.1),vec3(.04,.05,.24),smoothstep(.08,.26,v));
    c=mix(c,mix(vec3(.3,.18,.13),vec3(.34,.13,.27),rose),smoothstep(.3,.42,v));
    c=mix(c,vec3(.72,.48,.2),smoothstep(.44,.58,v));
    c=mix(c,vec3(.98,.76,.32),smoothstep(.6,.74,v));
    return mix(c,vec3(1.08,.95,.66),smoothstep(.8,.96,v));
  }
`;

// ---------- the dome ----------
// Great curling eddies, placed by hand so no view of the sky repeats another. Azimuth,
// elevation, reach on the plane, sense of turn, arms of the spiral.
const EDDIES = [
  [-104, 40, 0.3, 1, 3], [-58, 22, 0.17, -1, 2], [-22, 56, 0.26, -1, 3], [24, 30, 0.22, 1, 2],
  [70, 46, 0.32, -1, 3], [118, 24, 0.19, 1, 2], [158, 52, 0.25, 1, 3], [-178, 26, 0.17, -1, 2],
];
const moonPlane = toPlane(MOON_DIR.x, MOON_DIR.y, MOON_DIR.z);
const MOON_R = 0.098;

function buildFlow() {
  const eddies = EDDIES.map(([az, el, reach, sense, arms]) => {
    const [x, y] = fromAzEl(az, el);
    return { x, y, reach, sense, arms };
  });
  const dirs = new Float32Array(FLOW * FLOW * 2);
  const data = new Uint8Array(FLOW * FLOW * 4);
  for (let j = 0; j < FLOW; j++) {
    for (let i = 0; i < FLOW; i++) {
      const X = (i / (FLOW - 1) - 0.5) / SKY_S;
      const Y = (j / (FLOW - 1) - 0.5) / SKY_S;
      const r = Math.hypot(X, Y) || 1e-4;
      // The ground stroke runs around the sky, in long waves.
      const wave = Math.sin(X * 7.1 + Math.sin(Y * 5.3) * 1.7) * 0.5 + Math.sin(Y * 8.7 - X * 3.1 + 1.2) * 0.42 + Math.sin((X + Y) * 15) * 0.14;
      const ca = Math.cos(wave);
      const sa = Math.sin(wave);
      let fx = (-Y / r) * ca - (X / r) * sa;
      let fy = (X / r) * ca - (Y / r) * sa;
      let amp = 0.2;
      let phase = Math.atan2(Y, X) * 7 + r * 16 + wave;
      for (const e of eddies) {
        const dx = X - e.x;
        const dy = Y - e.y;
        const d = Math.hypot(dx, dy) || 1e-4;
        const w = 2.6 * Math.exp(-(d * d) / (e.reach * e.reach));
        fx += (w * e.sense * -dy) / d - (w * 0.34 * dx) / d;
        fy += (w * e.sense * dx) / d - (w * 0.34 * dy) / d;
        const inf = Math.min(1, w);
        if (inf > amp) {
          amp = inf;
          phase = e.arms * Math.atan2(dy, dx) * e.sense + Math.log(d + 0.02) * 5.6;
        }
      }
      // Everything near the moon wheels around it.
      const mx = X - moonPlane[0];
      const my = Y - moonPlane[1];
      const md = Math.hypot(mx, my) || 1e-4;
      const mw = 7 * Math.exp(-(md * md) / (0.34 * 0.34));
      fx += (mw * -my) / md;
      fy += (mw * mx) / md;
      if (mw > amp * 2) {
        amp = Math.min(1, mw * 0.3);
        phase = md * 46;
      }
      const l = Math.hypot(fx, fy) || 1;
      fx /= l;
      fy /= l;
      const k = (i + j * FLOW);
      dirs[k * 2] = fx;
      dirs[k * 2 + 1] = fy;
      data[k * 4] = 127.5 + fx * 127.5;
      data[k * 4 + 1] = 127.5 + fy * 127.5;
      data[k * 4 + 2] = 127.5 + Math.sin(phase) * amp * 127.5;
      data[k * 4 + 3] = 127.5 + Math.cos(phase) * amp * 127.5;
    }
  }
  const tex = new THREE.DataTexture(data, FLOW, FLOW, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const angle = (u, v) => {
    const i = Math.max(0, Math.min(FLOW - 1, Math.round(u * (FLOW - 1))));
    const j = Math.max(0, Math.min(FLOW - 1, Math.round(v * (FLOW - 1))));
    const k = (i + j * FLOW) * 2;
    return Math.atan2(dirs[k + 1], dirs[k]);
  };
  return { tex, angle, eddies };
}

function paintDome(renderer) {
  const { tex, angle, eddies } = buildFlow();
  const ramp = [
    [0, lin(0xa4c0ee)], [10, lin(0x7c9fe2)], [24, lin(0x4268c4)], [42, lin(0x2642a0)], [62, lin(0x162a78)], [90, lin(0x0d1a56)],
  ];
  const groundAt = (el) => {
    for (let i = 0; i < ramp.length - 1; i++) {
      if (el <= ramp[i + 1][0]) return ramp[i][1].clone().lerp(ramp[i + 1][1], (el - ramp[i][0]) / (ramp[i + 1][0] - ramp[i][0]));
    }
    return ramp[ramp.length - 1][1].clone();
  };
  const accents = [lin(0x1b2f9c), lin(0x2f7fb0), lin(0xb8d0f6), lin(0x5468cc), lin(0x10226c)];
  const gold = lin(0xe9bf62);
  const pale = lin(0xdfe9fb);
  const S = new Strokes(90000, rnd);
  const c = new THREE.Color();

  const layer = (count, wMin, wMax, lMin, lMax, lit, jitter) => {
    for (let n = 0; n < count; n++) {
      const u = rnd();
      const v = rnd();
      const X = (u - 0.5) / SKY_S;
      const Y = (v - 0.5) / SKY_S;
      const r = Math.hypot(X, Y);
      if (r > 1.28) continue;
      // A stroke looks the same size on screen wherever it lands in the sky.
      const scale = (1 + r * r) * 0.5;
      const el = 90 - (2 * Math.atan(r) * 180) / Math.PI;
      c.copy(groundAt(el + (rnd() - 0.5) * 7));
      // The value of the eddy: alternating rings of light and dark running down its arms.
      let band = 0;
      let inf = 0;
      for (const e of eddies) {
        const dx = X - e.x;
        const dy = Y - e.y;
        const d = Math.hypot(dx, dy) || 1e-4;
        const w = Math.exp(-(d * d) / (e.reach * e.reach));
        if (w > inf) {
          inf = w;
          band = Math.sin(e.arms * Math.atan2(dy, dx) * e.sense + Math.log(d + 0.02) * 5.6);
        }
      }
      const glow = inf * (0.5 + 0.5 * band);
      c.lerp(pale, glow * glow * 0.42);
      c.multiplyScalar(1 - inf * (1 - glow) * 0.42);
      // Close blues beside each other, the way a palette knife leaves them.
      const p = rnd();
      if (p < jitter) c.lerp(accents[Math.floor(rnd() * accents.length)], 0.42);
      const warmAt = inf * inf * glow * 0.13 + 0.012;
      if (rnd() < warmAt) c.lerp(gold, 0.46);
      c.multiplyScalar(0.84 + rnd() * 0.32);
      const a = angle(u, v);
      const w = rr(wMin, wMax) * scale;
      const l = rr(lMin, lMax) * scale;
      S.add(u, v, a, l, w, (rnd() - 0.5) * 0.35 - inf * 0.22, lit, c.r, c.g, c.b);
    }
  };
  const t = (px) => px / DOME; // texels to texture units
  layer(6500, t(15), t(26), t(38), t(90), 0.22, 0.2);
  layer(30000, t(7), t(12), t(22), t(50), 0.32, 0.42);
  layer(16000, t(4), t(6.5), t(12), t(30), 0.42, 0.62);

  // Small stars, a dab each, and bigger ones wearing stacked rings of paint.
  const planeUV = (X, Y) => [X * SKY_S + 0.5, Y * SKY_S + 0.5];
  const rings = (X, Y, list, wide) => {
    const [cx, cy] = planeUV(X, Y);
    for (const [R, col, k, thick] of list) {
      const n = Math.max(4, Math.round(((Math.PI * 2 * R) / (wide * 2.6)) * 1.15));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rnd() * 0.26;
        const rad = R * (0.96 + rnd() * 0.08);
        const j = 0.72 + rnd() * 0.5;
        S.add(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, a + Math.PI / 2, wide * 1.45, thick, 0.22, 0.42, col.r * k * j, col.g * k * j, col.b * k * j);
      }
    }
  };
  const starCream = lin(0xfff0c0);
  const starBlue = lin(0xbcd6ff);
  const starGold = lin(0xeec060);
  const bigStars = [];
  for (let i = 0; i < 700 && bigStars.length < 16; i++) {
    const az = rnd() * 360 - 180;
    const el = 14 + rnd() * rnd() * 70;
    const [X, Y] = fromAzEl(az, el);
    if (Math.hypot(X - moonPlane[0], Y - moonPlane[1]) < 0.36) continue;
    if (bigStars.some((s) => Math.hypot(s[0] - X, s[1] - Y) < 0.13)) continue;
    bigStars.push([X, Y, 0.7 + rnd() * 0.6]);
  }
  for (let i = 0; i < 620; i++) {
    const az = rnd() * 6.283;
    const e = (6 + rnd() * 80) * (Math.PI / 180);
    const [X, Y] = toPlane(Math.sin(az) * Math.cos(e), Math.sin(e), Math.cos(az) * Math.cos(e));
    const [u, v] = planeUV(X, Y);
    const k = 1.1 + rnd() * rnd() * 2;
    const col = rnd() < 0.2 ? starCream : pale;
    S.add(u, v, angle(u, v), t(5 + rnd() * 5), t(1.8 + rnd() * 1.8), 0, 0.3, col.r * k, col.g * k, col.b * k);
  }
  for (const [X, Y, s] of bigStars) {
    const scale = (1 + X * X + Y * Y) * 0.5;
    const z = s * scale;
    rings(X, Y, [
      [t(44) * z, starBlue, 0.62, t(5) * z],
      [t(31) * z, starGold, 0.9, t(5.5) * z],
      [t(20) * z, starCream, 1.15, t(5) * z],
    ], t(9) * z);
    const [u, v] = planeUV(X, Y);
    for (let i = 0; i < 7; i++) {
      const a = rnd() * 6.28;
      S.add(u + Math.cos(a) * t(3) * z, v + Math.sin(a) * t(3) * z, a, t(9) * z, t(5) * z, 0.2, 0.3, 2.1, 1.9, 1.38);
    }
  }

  // The moon's halo: ring after ring of short strokes, cream at the disc, gold, then
  // cooling to the sky's own blue. Laid outermost first so each overlaps the last.
  const ringCols = [
    [3.35, lin(0x7c9ce0), 0.82], [2.95, lin(0x9ab4ea), 0.9], [2.58, lin(0xc6d6f2), 0.92],
    [2.24, lin(0xf0d68e), 0.8], [1.94, lin(0x88a6e6), 0.9], [1.68, lin(0xf2d98e), 0.92],
    [1.44, lin(0xfff0c4), 0.86], [1.22, lin(0xfff6dc), 0.82],
  ];
  rings(moonPlane[0], moonPlane[1], ringCols.map(([k, col, m], i) => [MOON_R * k, col, m, t(10.5 - i * 0.5)]), t(17));
  rings(moonPlane[0], moonPlane[1], ringCols.filter((_, i) => i % 2).map(([k, col, m]) => [MOON_R * (k + 0.1), col, m * 0.92, t(6)]), t(12));

  // The disc itself: thick arcs following its round, with periwinkle in its shadowed side.
  const [mu, mv] = planeUV(moonPlane[0], moonPlane[1]);
  const R = MOON_R * SKY_S;
  const cream = lin(0xfff1cc);
  const white = lin(0xfffaf0);
  const shade = lin(0x98a6e0);
  for (let n = 0; n < 1300; n++) {
    const a = rnd() * 6.283;
    const rad = Math.sqrt(rnd()) * R * 0.97;
    const x = Math.cos(a) * rad;
    const y = Math.sin(a) * rad;
    // Light falls from one side, and a few broad seas lie across the face.
    const f = (x * -0.55 + y * 0.83) / R;
    const sea = Math.sin(x / R * 5.1 + 1.3) * Math.sin(y / R * 4.3 + 0.4);
    c.copy(cream).lerp(white, smooth(-0.2, 0.7, f));
    c.lerp(shade, smooth(-0.15, -0.95, f) * 0.86);
    c.lerp(shade, smooth(0.12, 0.5, sea) * 0.74);
    const k = 0.7 + rnd() * 0.2;
    S.add(mu + x, mv + y, a + Math.PI / 2 + rr(-0.5, 0.5), t(rr(8, 15)), t(rr(3.2, 5.5)), 0.28, 0.5, c.r * k, c.g * k, c.b * k);
  }

  const base = groundAt(30);
  const clearCol = [Math.sqrt(base.r * 0.5), Math.sqrt(base.g * 0.5), Math.sqrt(base.b * 0.5), 1];
  const paint = bakeStrokes(renderer, S, DOME, { clear: clearCol, mode: 0, light: [mu, mv], lightAt: 1 });
  return { paint, flow: tex };
}

// ---------- a tile of strokes: tone, relief, and hue. Tiles in both directions. ----------
const paintBrushTile = (renderer) => paintTile(renderer, {
  size: 1024, cap: 26000, rnd,
  passes: [
    { n: 1500, w: [18, 30], l: [44, 96], lit: 0.34, spread: 0.6 },
    { n: 5000, w: [11, 18], l: [30, 62], lit: 0.42, spread: 0.85 },
    { n: 2600, w: [6, 10], l: [18, 38], lit: 0.5, spread: 0.9 },
  ],
});

// ---------- distant pagodas, drawn as curved eaves and not as stacked cones ----------
function drawFarAtlas(windows) {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000';
  x.fillRect(0, 0, 1024, 1024);
  const WALL = 'rgb(255,70,0)';
  const ROOF = 'rgb(255,190,0)';
  const UNDER = 'rgb(255,20,0)';
  const rect = (l, t, w, h, f) => { x.fillStyle = f; x.fillRect(l, t, w, h); };
  // One roof: broad and nearly flat in the middle, its corners sweeping up and out.
  const eave = (cx, y, half, rise, sweep) => {
    x.fillStyle = UNDER;
    x.beginPath();
    x.moveTo(cx - half * 1.02, y - sweep);
    x.quadraticCurveTo(cx - half * 0.7, y + rise * 0.34, cx - half * 0.36, y + rise * 0.3);
    x.lineTo(cx + half * 0.36, y + rise * 0.3);
    x.quadraticCurveTo(cx + half * 0.7, y + rise * 0.34, cx + half * 1.02, y - sweep);
    x.closePath();
    x.fill();
    x.fillStyle = ROOF;
    x.beginPath();
    x.moveTo(cx - half * 1.04, y - sweep * 1.1);
    x.quadraticCurveTo(cx - half * 0.62, y + rise * 0.12, cx - half * 0.3, y - rise * 0.5);
    x.quadraticCurveTo(cx - half * 0.12, y - rise * 0.98, cx, y - rise);
    x.quadraticCurveTo(cx + half * 0.12, y - rise * 0.98, cx + half * 0.3, y - rise * 0.5);
    x.quadraticCurveTo(cx + half * 0.62, y + rise * 0.12, cx + half * 1.04, y - sweep * 1.1);
    x.quadraticCurveTo(cx + half * 0.62, y + rise * 0.3, cx, y + rise * 0.24);
    x.quadraticCurveTo(cx - half * 0.62, y + rise * 0.3, cx - half * 1.04, y - sweep * 1.1);
    x.fill();
  };
  // Floors between the roofs barely narrow, and every wall shows, so no pine trees.
  const pagoda = (cx, bottom, w, tiers, floorH, shrink, cell) => {
    let y = bottom;
    rect(cx - w * 0.62, y - floorH * 0.28, w * 1.24, floorH * 0.28, WALL);
    y -= floorH * 0.28;
    for (let i = 0; i < tiers; i++) {
      const k = 1 - (i / tiers) * shrink;
      const half = w * 0.5 * k;
      rect(cx - half, y - floorH, half * 2, floorH, WALL);
      // Lit windows in a row on the floor.
      const n = Math.max(2, Math.round(half / 9));
      for (let m = 0; m < n; m++) {
        if (rnd() < 0.6) windows.push([cx - half * 0.8 + ((m + 0.5) / n) * half * 1.6, y - floorH * 0.46, cell]);
      }
      y -= floorH;
      eave(cx, y + floorH * 0.05, half * 1.62, floorH * 0.34, floorH * 0.3);
    }
    const top = y - floorH * 0.2;
    rect(cx - 1.6, top - floorH * 0.92, 3.2, floorH * 1.1, ROOF);
    for (let i = 0; i < 3; i++) rect(cx - (7 - i * 2), top - floorH * (0.42 + i * 0.16), (7 - i * 2) * 2, 3, ROOF);
    return top;
  };
  // A slab of rock with a torn underside, trailing chains.
  const island = (cx, topY, half, depth) => {
    x.fillStyle = WALL;
    x.beginPath();
    x.moveTo(cx - half, topY);
    x.lineTo(cx + half, topY);
    const n = 13;
    for (let i = n; i >= 0; i--) {
      const u = i / n;
      const taper = Math.sin(u * Math.PI) ** 0.75;
      x.lineTo(cx - half + u * half * 2, topY + depth * taper * (i % 2 ? 0.72 + rnd() * 0.2 : 1 + rnd() * 0.16) + 4);
    }
    x.closePath();
    x.fill();
    rect(cx - half * 1.02, topY - 5, half * 2.04, 8, ROOF);
    x.strokeStyle = UNDER;
    x.lineWidth = 2.4;
    for (const s of [-0.82, -0.44, 0.38, 0.8]) {
      const px = cx + s * half;
      x.beginPath();
      x.moveTo(px, topY + 6);
      x.lineTo(px + s * 5, topY + depth * (0.65 + rnd() * 0.65));
      x.stroke();
    }
  };
  const clipCell = (ox, oy, draw) => {
    x.save();
    x.beginPath();
    x.rect(ox + 3, oy + 3, 506, 506);
    x.clip();
    draw();
    x.restore();
  };
  clipCell(0, 0, () => pagoda(256, 508, 96, 5, 66, 0.3, 0));
  clipCell(512, 0, () => pagoda(768, 508, 62, 8, 52, 0.26, 1));
  clipCell(0, 512, () => {
    pagoda(256, 1020, 230, 2, 92, 0.32, 2);
    pagoda(90, 1020, 54, 3, 62, 0.2, 2);
    pagoda(424, 1020, 54, 3, 62, 0.2, 2);
  });
  clipCell(512, 512, () => {
    island(768, 742, 208, 150);
    pagoda(768, 744, 58, 3, 52, 0.26, 3);
    pagoda(628, 744, 38, 2, 36, 0.2, 3);
    pagoda(884, 744, 30, 2, 30, 0.2, 3);
  });
  return c;
}

// Cooks everything painted. Called once, right after the world is built.
export function bakeSky(renderer, U, cloudCanvas) {
  const t0 = performance.now();
  const { paint, flow } = paintDome(renderer);
  U.skyPaint.value = paint;
  U.skyFlow.value = flow;
  U.brush.value = paintBrushTile(renderer);
  U.cloudPaint.value = paintFromCanvas(renderer, cloudCanvas, { step: 8, cover: 2, wide: 1.16, rnd });
  const windows = [];
  const far = drawFarAtlas(windows);
  U.farPaint.value = paintFromCanvas(renderer, far, {
    step: 8, cover: 1, wide: 0.55, keepAlpha: true, rnd,
    extra: (S) => {
      for (const [x, y] of windows) S.add(x / 1024, 1 - y / 1024, Math.PI / 2, 5 / 1024, 2.6 / 1024, 0, 0.4, 0.9, 0.5, 1);
    },
  });
  if (typeof window !== 'undefined') window.__skyBakeMs = Math.round(performance.now() - t0);
}

// ---------- run-time materials ----------
// The dome. Above the deck the painting takes over from the plain gradient; two samples
// slide along the flow and swap, so the strokes creep, and a slow pulse runs down the arms.
export function skyMaterial(U, skyU) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { ...skyU, uPaint: U.skyPaint, uFlow: U.skyFlow, uHigh: U.high, uTime: U.time, uQ: U.skyQ, uGain: U.skyGain, uDim: U.skyDim, uDomeA: U.domeA, uDomeB: U.domeB, uDomeW: U.domeW, uDomeK: U.domeK, uDomeP: U.domeP, uCool: U.pNowCool, uWarm: U.pNowWarm, uLightC: U.pNowLight, uGap: U.skyAirGap },
    vertexShader: 'varying vec3 p;void main(){p=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      varying vec3 p;uniform vec3 top,low,uCool,uWarm,uLightC;uniform sampler2D uPaint,uFlow,uDomeA,uDomeB;uniform float uHigh,uTime,uQ,uGain,uDim,uDomeW,uDomeK;uniform vec4 uDomeP,uGap;
      void main(){
        vec3 n=normalize(p);
        vec3 plain=mix(low,top,smoothstep(-.12,.5,n.y));
        if(n.y<-.14){gl_FragColor=vec4(plain,1.);return;}
        vec2 uv=n.xz/(1.+n.y)*${SKY_S.toFixed(6)}+.5;
        // Below the clouds the dome is tone only, and the air it's in gives it its color: the
        // climb's own atmosphere, in strokes. Each level paints its own in levels/*.js.
        if(uDomeK>.004&&uHigh<.996){
          vec4 tn;
          if(uDomeW<.004)tn=texture2D(uDomeA,uv);
          else if(uDomeW>.996)tn=texture2D(uDomeB,uv);
          else tn=mix(texture2D(uDomeA,uv),texture2D(uDomeB,uv),uDomeW);
          float tv=(tn.r-.5)*2.;
          vec3 pc=plain*max(1.+tv*uDomeP.x+(tn.g-.5)*uDomeP.w,.08)*mix(vec3(1.),mix(uCool,uWarm,tn.b),uDomeP.z);
          pc+=uLightC*max(tv,0.)*max(tv,0.)*uDomeP.y;
          plain=mix(plain,pc,uDomeK*smoothstep(-.14,.02,n.y));
        }
        if(uHigh<.004){gl_FragColor=vec4(plain,1.);return;}
        vec4 fl=texture2D(uFlow,uv);
        vec3 c;
        if(uQ<.5){
          vec2 d=(fl.rg-.5)*.0085;
          float ph=fract(uTime*.022);
          vec3 a=texture2D(uPaint,uv+d*(ph-.5)).rgb;
          vec3 b=texture2D(uPaint,uv+d*(fract(ph+.5)-.5)).rgb;
          c=mix(a,b,abs(ph*2.-1.));
          c=mix(b,a,abs(ph*2.-1.));
        }else c=texture2D(uPaint,uv).rgb;
        c=c*c*2.;
        // The sky breathes: light travels along each eddy's arms.
        vec2 w=(fl.ba-.5)*2.;
        float o=uTime*.26;
        c*=1.+.28*(w.x*cos(o)-w.y*sin(o));
        c*=uGain*(1.-uDim*.56);
        // The summit's answer: overhead the dome's own strokes turn to gold, in rings that open
        // around the top of the sky. Only how much light a stroke holds changes, never a stroke.
        // By how high you are, and not while the Coil is up, so a rider on it doesn't set it off.
        float mR=length(n.xz/(1.+n.y)-vec2(${moonPlane[0].toFixed(4)},${moonPlane[1].toFixed(4)}));
        float uAns=smoothstep(152.,167.,cameraPosition.y)*(1.-uDim);
        if(uAns>.004){
          float zr=length(n.xz)/(1.+n.y);
          // And at the very top it comes down: all round the low sky, and most of all under the moon. The disc and its halo stay.
          float zLow=smoothstep(166.,169.,cameraPosition.y)*smoothstep(.5,.12,n.y)*(.62+.38*smoothstep(1.1,.36,mR)*smoothstep(${MOON_DIR.y.toFixed(3)},${(MOON_DIR.y - 0.2).toFixed(3)},n.y));
          float zk=max(smoothstep(.8,.2,zr),zLow)*smoothstep(.17,.32,mR)*uAns;
          float zb=.5+.5*sin(zr*30.+atan(n.z,n.x)*2.-uTime*.16+(fl.b-.5)*5.);
          float zl=dot(c,vec3(.3,.59,.11));
          c=mix(c,mix(c*vec3(.7,.72,.95),vec3(1.04,.72,.3)*(.5+zl*.9),smoothstep(.05,.22,zl+(zb-.5)*.1)),zk*.94);
        }
        // The air of the place: the sky between the clouds goes that way, a stroke's value still its own.
        // Overhead the swirl stays as it is, and so do the moon and its halo.
        if(uGap.a>.004){
          float gl=dot(c,vec3(.3,.59,.11));
          c=mix(c,uGap.rgb*(.62+gl*.9),uGap.a*smoothstep(.86,.34,n.y)*smoothstep(.3,.42,mR));
        }
        c=mix(c,low,smoothstep(.05,-.1,n.y));
        gl_FragColor=vec4(mix(plain,c,uHigh),1.);
      }`,
  });
}

// The sea of cloud: the old cut-paper tones, their edges now brushed, its surface laid in
// strokes that wander with the cloud shapes, and a road of moonlight across it.
export function seaMaterial(U) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    uniforms: { uNoise: U.noise, uTime: U.time, uL: U.cloudL, uM: U.cloudM, uD: U.cloudD, uHorizon: U.horizon, uCam: U.cam, uAlpha: U.seaAlpha, uHole: U.hole, uHigh: U.high, uBrush: U.brush, uMoon: U.moonDir, uDim: U.skyDim, uQ: U.skyQ, uAir: U.pAir, uS: U.pSeaS, uMd: U.pSeaM, uLt: U.pSeaL, uGainS: U.pSeaGain, uCeil: U.ceil, uBelow: U.ceilBelow, uTurn: U.seaTurn, uAS: U.skyAirShape, uHz: U.skyAirHaze },
    vertexShader: 'varying vec3 vW;void main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `
      uniform sampler2D uNoise,uBrush,uCeil;uniform float uTime,uAlpha,uHole,uHigh,uDim,uQ,uAir,uGainS,uBelow,uTurn;uniform vec3 uL,uM,uD,uHorizon,uCam,uMoon,uS,uMd,uLt;uniform vec4 uAS,uHz;varying vec3 vW;
      void main(){
        vec2 p=vW.xz;
        // "It turns, and the clouds go round with it." Whole, as one thing, so nothing shears.
        if(uBelow<.5)p=vec2(p.x*cos(uTurn)-p.y*sin(uTurn),p.x*sin(uTurn)+p.y*cos(uTurn));
        float a=texture2D(uNoise,p/520.+uTime*vec2(.0009,.0004)).r;
        float b=texture2D(uNoise,p/190.-uTime*vec2(.0013,.0006)+a*.14).g;
        float h=a*.66+b*.34;
        // When the Coil dies the sea tears open from the spire outward, torn along its own clouds.
        float tear=length(p)-(h-.5)*420.;
        if(tear<uHole)discard;
        h+=(1.-smoothstep(uHole,uHole+70.,tear))*.35;
        float fw=max(fwidth(h),.0015);
        // On the wind's floor the sea is dragged round the spire. Fixed to the sea, not to you: only how much of it changes.
        if(uAS.x>.01&&uBelow<.5){
          vec2 qs=vec2(atan(p.y,p.x)*.6366+uTime*.003,length(p)/120.);
          h=mix(h,textureLod(uNoise,qs,0.).r*.7+textureLod(uNoise,qs*vec2(3.,2.3),0.).g*.3,uAS.x*.9);
        }
        vec3 br=vec3(.5);
        if(uAir>.01&&uBelow>.5){
          // From below it's the ceiling a level painted: great turning strokes fixed to the
          // sky, and the three cut tones of the cloud following them.
          // Close around the spire, where you look straight up at it, its texels are small.
          vec2 cu=.5+p/(length(p)+260.)*.7167;
          float inC=1.-smoothstep(.4,.5,length(cu-.5));
          vec3 cl=texture2D(uCeil,cu).rgb;
          vec3 fn=uQ<1.5?texture2D(uBrush,p/52.).rgb:vec3(.5);
          br=vec3(mix(.5,cl.r,inC),clamp(.5+(cl.g-.5)*inC+(fn.g-.5)*.07+(cl.r-.5)*.2*inC,0.,1.),mix(fn.b,cl.b,inC));
          // The painted shapes are the cloud's shapes. Out past the map, the drifting cloud takes over.
          h=mix(h,h*.1+br.r*.9+(1.-smoothstep(uHole,uHole+70.,tear))*.3,inC*uAir)+(br.r-.5)*.5*uAir*(1.-inC);
          fw=max(fw,.03*uAir);
          // Rising to it, the cut shapes lose their dark and soften: at the top of the rise there is
          // no orange shape left against the pale, just big strokes going into the white of the deck.
          float nearS=smoothstep(82.,99.,uCam.y)*uAir;
          h=mix(h,.74+(br.r-.5)*.5,nearS);
          fw+=nearS*.16;
          br.g=.5+(br.g-.5)*(1.-nearS*.55);
        } else if(uAir>.01){
          // Strokes wander with the cloud shapes. A second, far larger scale hides the tile.
          br=texture2D(uBrush,p/230.+vec2(a,b)*.34+uTime*vec2(.0014,-.0008)).rgb;
          if(uQ<1.5)br=mix(br,texture2D(uBrush,p/880.-vec2(b,a)*.3).rgb,.42);
          h+=(br.r-.5)*.17*uAir;
          fw=max(fw,.03*uAir);
        }
        // Three hard tones, like scissor cuts. Up here their edges are the brush's.
        float t1=smoothstep(.40-fw,.40+fw,h);
        float t2=smoothstep(.535+uAir*.085-fw,.535+uAir*.085+fw,h);
        vec3 col=mix(uD,mix(uM,uL,t2),t1);
        // Printed dots where the shadow tone gives way to the mid, like a comic's clouds.
        vec2 dq=mat2(.7071,-.7071,.7071,.7071)*gl_FragCoord.xy/6.;
        float dotR=smoothstep(.36,.54,h)*.72*(1.-t2);
        col=mix(col,mix(uD,uM,.72),(1.-t1)*(1.-smoothstep(dotR-.08,dotR+.08,length(fract(dq)-.5)))*(1.-uAir));
        float d=length(uCam-vW);
        if(uAir>.01){
          // Every stroke has its own value and leans a little warm or a little cool.
          vec3 hue=mix(uS,mix(uMd,uLt,t2),t1);
          hue=mix(hue,hue*vec3(1.12,1.,.8),smoothstep(.62,.95,br.b)*(.25+.5*t1));
          vec3 lay=col*hue*(1.+(br.g-.5)*1.9)*uGainS*mix(vec3(1.),vec3(.17,.2,.38),uDim);
          // Moonlight on the tops of the cloud: a broken road from under the moon to your feet.
          vec2 to=normalize(vW.xz-uCam.xz);
          float az=dot(to,normalize(uMoon.xz))+(br.b-.5)*.018;
          float road=smoothstep(.972,.9985,az);
          float fleck=smoothstep(.48,.72,br.r+sin(uTime*.5+p.x*.024+p.y*.018+br.b*5.)*.14);
          lay+=vec3(1.,.9,.68)*road*fleck*(.42+.3*t1)*(1.-uDim*.5)*uHigh;
          // And a little everywhere, where a stroke's ridge faces the moon or the haze.
          lay+=mix(uLt*vec3(.9,.8,.7),vec3(.72,.8,1.),uHigh)*smoothstep(.62,.86,br.g)*.1*t1;
          lay=mix(lay,vec3(.74,.78,.86)+(lay-.5)*.26,uAS.w);
          col=mix(col,lay,uAir);
        }
        // Rising to it, one bright opening over the next deck, so there's somewhere to look. E is at -36.8, -25.9.
        if(uBelow>.5)col=mix(col,vec3(1.,.96,.84)*(1.+(br.g-.5)*.4),(1.-smoothstep(16.,46.+(br.r-.5)*30.,length(p-vec2(-36.8,-25.9))))*smoothstep(84.,97.,uCam.y)*uAir);
        // And the bright wedge of cloud the yard deck's black drums stand against. Near that deck only,
        // since its air is dimmed so far that what's painted into the ceiling can't reach bright.
        if(uBelow>.5){
          vec2 wq=p-vec2(41.,-19.);
          float wa=dot(wq,vec2(.316,-.949));
          float wk=(1.-smoothstep(.13,.21,abs(wq.x*-.949-wq.y*.316)/max(wa,1.)+(br.r-.5)*.1))*smoothstep(4.,22.,wa)*(1.-smoothstep(130.,190.,wa))*(1.-smoothstep(26.,56.,length(uCam.xz-vec2(41.,-19.))));
          col=mix(col,vec3(1.,.92,.72)*(1.+(br.g-.5)*.5),wk*.86*uAir);
        }
        col=mix(col,mix(uHorizon,uHz.rgb,uHz.a*uHigh),smoothstep(380.,1320.,d));
        // From below it closes over a little sooner, so the Steps have their ceiling from the first deck.
        gl_FragColor=vec4(col,uBelow>.5?min(1.,uAlpha*1.8):uAlpha);
      }`,
  });
}

// The standing banks: same shapes, painted along their contour, warm in the light and
// periwinkle in the shadow. Alpha-tested, so a stroke sticking out is a real edge. The dozen
// nearest are drawn apart from the rest (see buildDressing): writing no depth, the frame's ink
// pass finds no edge on them, and cloud has no pen line around it.
const NEAR_BANK = 150; // metres from the spire
export function bankMaterial(U, near = false, air = false) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, tAtlas: U.cloudPaint, uL: U.cloudL, uM: U.cloudM, uD: U.cloudD, uHorizon: U.horizon, uHole: U.hole, uHigh: U.pAir, uDim: U.skyDim, uS: U.pSeaS, uMd: U.pSeaM, uLt: U.pSeaL, uCam: U.cam, uTurn: U.seaTurn, uAS: U.skyAirShape, uHz: U.skyAirHaze },
    side: THREE.DoubleSide,
    transparent: near,
    depthWrite: !near,
    vertexShader: `
      attribute vec4 aA,aB;uniform float uTime,uHole,uTurn;uniform vec3 uCam;uniform vec4 uAS;varying vec2 vUv,vQ;varying float vDist,vSt;
      void main(){
        vQ=vec2(position.x+.5,position.y);
        ${air ? `// One of a place's own clouds: there only while you're in that place. aB.w holds which, a bit for each.
        float pl=floor(uAS.z);
        float sh=mix(mod(floor(aB.w/pow(2.,pl)),2.),mod(floor(aB.w/pow(2.,pl+1.)),2.),uAS.z-pl);
        vec2 ws=vec2(sh,sh*sh);
        vSt=1.;` : `// On the wind's floor every cloud is dragged out flat.
        float st=uCam.y>100.?uAS.x:0.;
        vec2 ws=vec2(1.+st*${near ? '3.4' : '1.9'},1.-st*.62);
        vSt=st;`}
        float a=aA.x+uTime*.0015*(600./(aA.y+200.))+uTurn;
        vec3 c=vec3(sin(a)*aA.y,aA.z,cos(a)*aA.y);
        vec3 fwd=normalize(vec3(c.x-cameraPosition.x,0.,c.z-cameraPosition.z));
        vec3 r=vec3(fwd.z,0.,-fwd.x);
        vec3 p=c+r*position.x*aA.w*aB.y*ws.x+vec3(0.,position.y*aA.w*aB.z*ws.y,0.);
        float vid=aB.x;
        vec2 cell=vec2(mod(vid,2.),1.-floor(vid/2.));
        vUv=(vec2(position.x+.5,position.y)+cell)*.5;
        vDist=length(p-cameraPosition);
        bool gone=length(c.xz)-aA.w*.25<uHole||${air ? 'sh<.01||uCam.y<92.' : near ? 'uCam.y<92.' : `aA.y<${NEAR_BANK}.`};
        gl_Position=gone?vec4(2.,2.,2.,1.):projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      uniform sampler2D tAtlas;uniform vec3 uL,uM,uD,uHorizon,uS,uMd,uLt;uniform float uHigh,uDim;uniform vec4 uHz,uAS;varying vec2 vUv,vQ;varying float vDist,vSt;
      void main(){
        vec4 s=texture2D(tAtlas,vUv);
        if(s.a<.5)discard;
        // A cloud must not show the straight end of its quad: it thins to a point there instead, a long one when dragged out.
        if(vQ.y>smoothstep(0.,mix(.08,.22,vSt),min(vQ.x,1.-vQ.x)+(s.r-.5)*.05))discard;
        vec3 col=mix(uD,uM,smoothstep(.1,.36,s.r));
        col=mix(col,uL,smoothstep(.66,.92,s.r));
        vec3 hue=mix(mix(uS,uMd,.42),uLt,smoothstep(.34,.9,s.r+(s.b-.5)*.3));
        vec3 lay=col*hue*(.5+s.g)*.8*mix(vec3(1.),vec3(.17,.2,.38),uDim);
        lay=mix(lay,vec3(.74,.78,.86)+(lay-.5)*.26,uAS.w);
        col=mix(col,lay,uHigh);
        col=mix(col,mix(uHorizon,uHz.rgb,uHz.a*uHigh),smoothstep(420.,1250.,vDist)*.72);
        gl_FragColor=vec4(col,1.);
      }`,
  });
}

// Wet boards, tiles and lacquer above the deck, for the world's lit material. The sky's
// own painting is what they mirror, sharp in the puddles and smeared on the wet wood.
// It runs inside the shader where nz, wn and outgoingLight already exist.
export const WET_HIGH_UNIFORMS = 'uniform sampler2D uSkyPaint;uniform float uHigh;uniform vec3 uMoonDir;';
export const wetHighChunk = (floor) => `
  vec3 skyMir=vec3(0.);
  if(vWPos.y>99.&&uHigh>.004&&wn.y>.25){
    float wk=smoothstep(99.,104.,vWPos.y)*uHigh;
    vec3 ev=normalize(cameraPosition-vWPos);
    float pm=texture2D(uNoise,vWPos.xz/${floor ? '9.5' : '4.5'}).r*.72+nz.g*.28;
    float pud=${floor ? 'smoothstep(.47,.53,pm)' : '0.'};
    vec2 rip=(nz.gb-.5)*mix(.3,.035,pud);
    vec3 wN=normalize(wn+vec3(rip.x,0.,rip.y));
    vec3 Rr=reflect(-ev,wN);Rr.y=abs(Rr.y);
    vec3 rc=texture2D(uSkyPaint,Rr.xz/(1.+Rr.y)*${SKY_S.toFixed(6)}+.5,mix(${floor ? '2.4' : '3.'},1.4,pud)).rgb;
    // What it mirrors lands a stroke at a time, not as a smooth glaze.
    rc=rc*rc*2.*mix(.45+1.2*smoothstep(.34,.66,pStroke.r),1.,pud);
    float fr=.09+.91*pow(1.-max(dot(ev,wN),0.),4.);
    // The moon itself, drawn out into a long wet road of broken dashes.
    float azm=max(dot(normalize(Rr.xz),normalize(uMoonDir.xz)),0.);
    float streak=pow(azm,mix(${floor ? '60.' : '26.'},520.,pud))*smoothstep(.0,.42,Rr.y)*pDash*pDash;
    outgoingLight*=mix(1.,${floor ? 'mix(.55,.3,pud)' : '.86'},wk);
    // Added by the level's own paint (levels/open-sky.js), so it keeps the dome's colors.
    skyMir=wk*(rc*fr*${floor ? 'mix(.7,1.05,pud)' : '.5'}+vec3(1.,.74,.4)*streak*${floor ? 'mix(.26,.6,pud)' : '.34'});
  }`;

// The checkpoint lanterns above the deck, painted: stone from the dome's own ramp with the moon on
// one side and its flame on the underside of the roof, and a paper window that holds the light.
// view.js gives each lantern's body and lamp to this. The lamp keeps its `color`, which it lights by.
let lanternStone = null;
export function paintLantern(body, lamp, U) {
  lanternStone ??= new THREE.ShaderMaterial({
    uniforms: { uBrush: U.brush, uMoon: U.moonDir, uDim: U.skyDim },
    vertexShader: `
      varying vec3 vN,vL;varying vec2 vB;
      void main(){
        vL=position;
        vN=normalize(mat3(modelMatrix)*normal);
        vec4 w=modelMatrix*vec4(position,1.);
        vec3 an=abs(normal);
        vB=(an.y>.7?w.xz:vec2(an.x>an.z?w.z:w.x,w.y))*.62;
        gl_Position=projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `
      uniform sampler2D uBrush;uniform vec3 uMoon;uniform float uDim;varying vec3 vN,vL;varying vec2 vB;
      ${SKY_RAMP}
      void main(){
        vec3 N=normalize(vN);
        vec3 b=texture2D(uBrush,vB).rgb;
        float m=dot(N,uMoon);
        float v=.34+max(m,0.)*.44+max(N.y,0.)*.22-max(-N.y,0.)*.14+(b.r-.5)*.46+(b.g-.5)*.16;
        vec3 c=skyRamp(v*(1.-uDim*.32),clamp((b.r-.5)*3.+.5,0.,1.))*(1.+(b.g-.5)*.5);
        // Its flame, on what's around the window: the post's head, and under the roof.
        float f=exp(-abs(vL.y-1.65)*2.4)*(.4+.6*smoothstep(.1,.4,length(vL.xz)));
        c+=vec3(.95,.52,.16)*f*(.42+(b.r-.5)*.7)*(1.-uDim*.3);
        gl_FragColor=vec4(c,1.);
      }`,
  });
  body.material = lanternStone;
  lamp.geometry = new THREE.BoxGeometry(0.6, 0.38, 0.6);
  const u = { uC: { value: new THREE.Color(0xff9a40) }, uBrush: U.brush };
  lamp.material = new THREE.ShaderMaterial({
    uniforms: u,
    vertexShader: 'varying vec3 vL;varying vec2 vB;void main(){vL=position;vec3 an=abs(normal);vB=(an.x>an.z?position.zy:position.xy)+.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      uniform sampler2D uBrush;uniform vec3 uC;varying vec3 vL;varying vec2 vB;
      void main(){
        vec3 b=texture2D(uBrush,vB*.42+vL.xz*.31).rgb;
        // How lit: the view sets the color, 1.5 lit and .4 not.
        float on=smoothstep(.5,1.2,uC.r);
        // A wooden lattice across warm paper, the paper brightest at the heart.
        vec2 q=abs(fract(vB*vec2(4.,3.))-.5);
        float lat=smoothstep(.06,.1,min(q.x,q.y));
        float heart=1.-smoothstep(.05,.42,length(vB-.5));
        vec3 paper=mix(vec3(.72,.38,.1),vec3(1.2,.8,.34),heart+(b.r-.5)*.9);
        vec3 c=mix(vec3(.05,.035,.07),paper*(.72+(b.g-.5)*.8),lat*(.14+.86*on));
        gl_FragColor=vec4(c,1.);
      }`,
  });
  lamp.material.color = u.uC.value;
}

// ---------- what fills the air ----------
// The dozen near banks. Close enough for the tower's ink pass to outline them if they wrote depth.
function buildNearBanks(U) {
  const N = 12;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new Float32Array(N * 4);
  const b = new Float32Array(N * 4);
  // Farthest first: with no depth written, what's drawn last is what's in front.
  const dist = Array.from({ length: N }, () => 70 + rnd() * 70).sort((p, q) => q - p);
  for (let i = 0; i < N; i++) {
    a.set([rnd() * 6.28, dist[i], 94 + rnd() * 4, 30 + rnd() * 40], i * 4);
    b.set([Math.floor(rnd() * 4), rnd() < 0.5 ? 1 : -1, 0.62, rnd()], i * 4);
  }
  g.setAttribute('aA', new THREE.InstancedBufferAttribute(a, 4));
  g.setAttribute('aB', new THREE.InstancedBufferAttribute(b, 4));
  g.instanceCount = N;
  const m = new THREE.Mesh(g, bankMaterial(U, true));
  m.frustumCulled = false;
  m.renderOrder = -2; // right after the sea
  return m;
}

// Each floor's own big shape in the sky, near enough to fill the view between the far clouds.
// They're only there while you're on that floor. Own numbers, so nothing else in the sky shifts.
function buildPlaceClouds(U) {
  let sd = 4177;
  const r1 = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
  const list = [];
  // Past the near rocks and writing depth like the far banks: the rocks stand in front of them, and
  // the frame's pen finds no line through a cloud where something is hidden behind it.
  // Above the cloud (place 1): a white wall of heaped cloud all round, so the cobalt only shows high up.
  for (let i = 0; i < 10; i++) list.push([(i / 10) * 6.283 + r1() * 0.3, 172 + r1() * 60, 92 + r1() * 8, 400 + r1() * 120, 0.27 + r1() * 0.08, 1 << 1]);
  // The wind floor (place 3): long streams at and over the height of your eye, all the way round.
  for (let i = 0; i < 12; i++) list.push([(i / 12) * 6.283 + r1() * 0.4, 172 + r1() * 80, 120 + r1() * 28, 560 + r1() * 260, 0.03 + r1() * 0.022, 1 << 3]);
  // The crown (place 5): rose cloud coming up close under the rail.
  for (let i = 0; i < 7; i++) list.push([(i / 7) * 6.283 + r1() * 0.5, 172 + r1() * 56, 104 + r1() * 22, 260 + r1() * 70, 0.28 + r1() * 0.08, 1 << 5]);
  const N = list.length;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new Float32Array(N * 4);
  const b = new Float32Array(N * 4);
  list.forEach(([az, d, y, w, h, mask], i) => {
    a.set([az, d, y, w], i * 4);
    b.set([Math.floor(r1() * 4), r1() < 0.5 ? 1 : -1, h, mask], i * 4);
  });
  g.setAttribute('aA', new THREE.InstancedBufferAttribute(a, 4));
  g.setAttribute('aB', new THREE.InstancedBufferAttribute(b, 4));
  g.instanceCount = N;
  const m = new THREE.Mesh(g, bankMaterial(U, false, true));
  m.frustumCulled = false;
  return m;
}

// Real rocks near enough to slide past as you climb, where the billboards farther out can't.
// Beyond the Coil's reach. Painted by the same ramp as the walls, strokes fixed to the rock.
function buildNearIslands(U) {
  const pos = [];
  const nor = [];
  const warm = [];
  const phase = [];
  const v = new THREE.Vector3();
  const add = (geo, m, w, ph) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.computeVertexNormals();
    const P = g.attributes.position;
    const Nn = g.attributes.normal;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m);
      pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(Nn, i).applyMatrix3(nm).normalize();
      nor.push(v.x, v.y, v.z);
      warm.push(w);
      phase.push(ph);
    }
  };
  const M = new THREE.Matrix4();
  const place = (x, y, z, sx = 1, sy = 1, sz = 1, ry = 0) => M.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));
  // A slab with a level top and a torn underside: no two facets alike, no spinning top.
  const rock = (R, D) => {
    const seg = 13;
    const rows = [[0.16, 0.0, 0], [0.1, 0.8, 0.04], [0.0, 1, 0.1], [-0.2, 0.92, 0.26], [-0.46, 0.62, 0.42], [-0.74, 0.34, 0.5], [-1, 0.08, 0.3]];
    const bulge = [rnd() * 6.28, rnd() * 6.28];
    const ring = rows.map(([h, r, jag]) => Array.from({ length: seg }, (_, i) => {
      const a = (i / seg) * Math.PI * 2;
      const lobe = 1 + Math.sin(a * 2 + bulge[0]) * 0.16 + Math.sin(a * 3 + bulge[1]) * 0.1;
      const j = r * lobe * (1 - jag * 0.5 + rnd() * jag);
      return [Math.cos(a) * R * j, (h + (rnd() - 0.5) * jag * 0.5) * D, Math.sin(a) * R * j];
    }));
    const t = [];
    const tri = (p, q, w) => t.push(...p, ...q, ...w);
    for (let j = 0; j < rows.length - 1; j++) {
      for (let i = 0; i < seg; i++) {
        const k = (i + 1) % seg;
        tri(ring[j][i], ring[j][k], ring[j + 1][i]);
        tri(ring[j][k], ring[j + 1][k], ring[j + 1][i]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(t, 3));
    return g;
  };
  const box = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const roof = new THREE.ConeGeometry(0.74, 0.5, 4, 1).toNonIndexed();
  const pagoda = (x, y, z, w, tiers, ph) => {
    let yy = y;
    for (let i = 0; i < tiers; i++) {
      const k = (1 - (i / tiers) * 0.4) * w;
      add(box, place(x, yy + k * 0.45, z, k, k * 0.9, k, 0.3), 0, ph);
      add(box, place(x + k * 0.51, yy + k * 0.45, z - k * 0.12, 0.02 * w, k * 0.3, k * 0.18, 0.3), 1, ph);
      add(roof, place(x, yy + k * 1.08, z, k * 1.5, k * 0.9, k * 1.5, 0.3 + Math.PI / 4), 0, ph);
      yy += k * 1.2;
    }
  };
  // Azimuth from the moon's, distance, height, radius. Two frame the moon, the rest spread round.
  const moonAz = Math.atan2(MOON_DIR.x, MOON_DIR.z);
  const list = [[0.62, 128, 134, 15], [-0.74, 150, 152, 19], [1.7, 104, 118, 11], [2.75, 142, 160, 17], [-1.85, 112, 128, 13], [-2.9, 165, 176, 22]];
  list.forEach(([da, d, y, R], i) => {
    const az = moonAz + da;
    const x = Math.sin(az) * d;
    const z = Math.cos(az) * d;
    const ph = i * 1.7;
    add(rock(R, R * 0.92), place(x, y, z, 1, 1, 1, rnd() * 6.28), 0, ph);
    if (i % 2 === 0) pagoda(x + R * 0.1, y + R * 0.2, z - R * 0.1, R * 0.34, 3, ph);
    else pagoda(x - R * 0.3, y + R * 0.2, z + R * 0.16, R * 0.22, 2, ph);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aW', new THREE.Float32BufferAttribute(warm, 1));
  g.setAttribute('aPh', new THREE.Float32BufferAttribute(phase, 1));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uBrush: U.brush, uMoon: U.moonDir, uDim: U.skyDim, uHorizon: U.horizon },
    vertexShader: `
      attribute float aW,aPh;uniform float uTime;varying vec3 vN,vP;varying float vW,vD;
      void main(){
        vN=normal;vP=position;vW=aW;
        vec3 p=position;
        p.y+=sin(uTime*.13+aPh)*1.4;
        vD=length(p-cameraPosition);
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      uniform sampler2D uBrush;uniform vec3 uMoon,uHorizon;uniform float uTime,uDim;varying vec3 vN,vP;varying float vW,vD;
      ${SKY_RAMP}
      void main(){
        vec3 N=normalize(vN);
        vec3 an=abs(N);
        vec3 b=texture2D(uBrush,(an.y>.6?vP.xz:vec2(an.x>an.z?vP.z:vP.x,vP.y))/34.).rgb;
        float m=dot(N,uMoon);
        float val=.14+max(m,0.)*.5+max(N.y,0.)*.52+(b.r-.5)*.4+(b.g-.5)*.1;
        vec3 c=skyRamp(val*(1.-uDim*.4),clamp((b.r-.5)*3.+.5,0.,1.))*(1.+(b.g-.5)*.5);
        c=mix(c,uHorizon*.72,smoothstep(100.,420.,vD)*.5);
        c=mix(c,vec3(2.2,1.2,.46)*(.84+.16*sin(uTime*1.3+vP.y*9.)),vW);
        gl_FragColor=vec4(c,1.);
      }`,
  }));
  m.frustumCulled = false;
  return m;
}

export function buildDressing(U, level) {
  const outer = new THREE.Group();
  const group = new THREE.Group();
  outer.add(group);
  outer.add(buildNearBanks(U));
  outer.add(buildPlaceClouds(U));

  // Far pagodas and floating islands: painted billboards in one draw call.
  const list = [];
  const push = (cell, az, d, y, size, bob = 0) => list.push([cell, az, d, y, size, bob]);
  // A fine one under the moon, the rest spread so every direction has something on it.
  const moonAz = Math.atan2(MOON_DIR.x, MOON_DIR.z);
  push(0, moonAz + 0.3, 620, 90, 330);
  push(1, moonAz - 0.34, 760, 90, 420);
  push(2, moonAz + 0.1, 880, 92, 300);
  for (let i = 0; i < 26; i++) {
    const az = rnd() * 6.283;
    const d = 300 + rnd() * rnd() * 640;
    const cell = [0, 1, 2, 0, 1][i % 5];
    push(cell, az, d, 90, (cell === 2 ? 150 : 170) + d * 0.2 + rnd() * 90);
  }
  for (let i = 0; i < 15; i++) {
    const az = rnd() * 6.283;
    const d = 250 + rnd() * rnd() * 560;
    push(3, az, d, 112 + d * 0.13 + rnd() * rnd() * 150, 36 + d * 0.11 + rnd() * 26, rnd() * 6.28);
  }
  const quad = new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3);
  const farGeo = new THREE.InstancedBufferGeometry();
  farGeo.setAttribute('position', quad);
  farGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const fa = new Float32Array(list.length * 4);
  const fb = new Float32Array(list.length * 4);
  const fm = new Float32Array(list.length);
  // Which floors see which: bits for places 0 to 6 (see the air in levels/open-sky.js). The summit and
  // the deck you come up on see them all, and each floor between keeps its own few, so no two floors
  // look out on the same cluster. The three under the moon are always there, but for the white floor
  // (place 1), where nothing shows through the cloud.
  const seenFrom = [0b0000100, 0b0100000, 0b0010100, 0b0001000, 0b0010000, 0b0100100, 0b0001100, 0b0110000];
  list.forEach(([cell, az, d, y, size, bob], i) => {
    fa.set([Math.sin(az) * d, y, Math.cos(az) * d, size], i * 4);
    fb.set([cell, bob, Math.min(1, (d - 180) / 780), rnd() < 0.5 ? 1 : -1], i * 4);
    fm[i] = i < 3 ? 0b1111101 : 0b1000001 | seenFrom[i % seenFrom.length];
  });
  farGeo.setAttribute('aA', new THREE.InstancedBufferAttribute(fa, 4));
  farGeo.setAttribute('aB', new THREE.InstancedBufferAttribute(fb, 4));
  farGeo.setAttribute('aSeen', new THREE.InstancedBufferAttribute(fm, 1));
  farGeo.instanceCount = list.length;
  const far = new THREE.Mesh(farGeo, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: U.time, tP: U.farPaint, uHorizon: U.horizon, uDim: U.skyDim, uSky: U.skyPaint, uGain: U.skyGain, uM: U.cloudM, uTone: U.pSeaM, uLt: U.pSeaL, uAS: U.skyAirShape, uGap: U.skyAirGap },
    vertexShader: `
      attribute vec4 aA,aB;attribute float aSeen;uniform float uTime;uniform vec4 uAS;varying vec2 vUv;varying float vF,vH;varying vec3 vD;
      void main(){
        // Not from this floor: it sinks into the sky and then it isn't there, while you climb between floors.
        float pl=floor(uAS.z);
        float seen=mix(mod(floor(aSeen/pow(2.,pl)),2.),mod(floor(aSeen/pow(2.,pl+1.)),2.),uAS.z-pl);
        if(seen<.01){gl_Position=vec4(2.,2.,2.,1.);return;}
        vec3 c=aA.xyz;
        if(aB.y>0.)c.y+=sin(uTime*.16+aB.y)*4.*(.5+aB.z);
        vec3 fwd=normalize(vec3(c.x-cameraPosition.x,0.,c.z-cameraPosition.z));
        vec3 r=vec3(fwd.z,0.,-fwd.x);
        vec3 p=c+r*position.x*aA.w*aB.w+vec3(0.,position.y*aA.w,0.);
        vec2 cell=vec2(mod(aB.x,2.),1.-floor(aB.x/2.));
        vUv=(vec2(position.x+.5,position.y)+cell)*.5;
        vF=max(aB.z,max(uAS.y,1.-seen));
        vH=p.y;
        vD=p-cameraPosition;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      uniform sampler2D tP,uSky;uniform vec3 uHorizon,uM,uTone,uLt;uniform vec4 uGap;uniform float uTime,uDim,uGain;varying vec2 vUv;varying float vF,vH;varying vec3 vD;
      void main(){
        vec4 s=texture2D(tP,vUv);
        if(s.a<.5)discard;
        // Near ones are nearly night, with the moon on their roofs a stroke at a time.
        float tv=smoothstep(.05,.8,s.r);
        vec3 col=mix(vec3(.008,.014,.07),vec3(.04,.075,.27),tv)*(.7+s.g*.6);
        col+=vec3(.2,.27,.5)*smoothstep(.55,.8,s.r)*smoothstep(.46,.72,s.g);
        // Far ones sink into the paint behind them, not into a flat color.
        vec3 n=normalize(vD);
        vec3 back=texture2D(uSky,n.xz/(1.+max(n.y,-.2))*${SKY_S.toFixed(6)}+.5,3.5).rgb;
        back=mix(back*back*2.*uGain*(1.-uDim*.56),uHorizon*.6,smoothstep(.05,-.06,n.y));
        back=mix(back,uGap.rgb,uGap.a);
        col=mix(col,back*(.5+.42*s.g),vF*.84);
        // Their feet stand in the cloud: the sea's own paint climbs them, in broken strokes.
        col=mix(col,uM*mix(uTone,uLt,s.b)*(.5+s.g*.7)*.8,(1.-smoothstep(103.,132.,vH+(s.b-.5)*26.))*.92);
        col*=mix(1.,.62,uDim);
        // A lit window is a single warm dab that gutters a little.
        float lit=step(.75,s.b)*step(.8,s.r)*step(s.r,.95);
        col=mix(col,vec3(2.4,1.25,.46)*(.82+.18*sin(uTime*1.3+vUv.x*140.)),lit*(1.-vF*.45));
        gl_FragColor=vec4(col,1.);
      }`,
  }));
  far.frustumCulled = false;
  group.add(far);

  // Lanterns and spirit lights, each in its own halo of stacked paint.
  const lights = [];
  for (let i = 0; i < 95; i++) {
    const a = rnd() * 6.283;
    const d = 34 + rnd() * rnd() * 340;
    lights.push([Math.sin(a) * d, rnd() * 130, Math.cos(a) * d, 3.2 + rnd() * 3.4 + d * 0.012, 1, 0.62 + rnd() * 0.2, 0.2, rnd() * 6.28, 1]);
  }
  for (let i = 0; i < 44; i++) {
    const a = rnd() * 6.283;
    const d = 26 + rnd() * rnd() * 170;
    lights.push([Math.sin(a) * d, rnd() * 86, Math.cos(a) * d, 1.6 + rnd() * 1.5, 0.55, 0.86, 1, rnd() * 6.28, 0]);
  }
  // Each checkpoint lantern above the deck wears one for good.
  for (const s of level.sections) {
    if (s.lantern.y > 100) lights.push([s.lantern.x, s.lantern.y + 1.65, s.lantern.z, 3.6, 1, 0.66, 0.24, 1, -1]);
  }
  // The summit is somewhere: a slow ring of lights hangs in the air around the last lantern.
  const top = level.sections[level.sections.length - 1].lantern;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const r = 15 + (i % 3) * 5;
    lights.push([top.x + Math.sin(a) * r, top.y + 3.5 + Math.sin(i * 2.4) * 2.4, top.z + Math.cos(a) * r, 2.6 + (i % 3) * 0.7, 1, 0.7, 0.26, i * 0.9, -1]);
  }
  // And the sky answers it: two arms of small gold lights winding up and out from the top, one
  // long unrolling of the summit's swirl. They stay out of the moon's own halo.
  for (let arm = 0; arm < 2; arm++) {
    for (let i = 0; i < 15; i++) {
      const k = i / 14;
      const a = arm * Math.PI + 0.7 + k * 5.4;
      const r = 8 + 62 * k * k + 4 * k;
      if (Math.cos(a - Math.atan2(MOON_DIR.x, MOON_DIR.z)) * r > 0.7 * r && Math.abs(k - 0.5) < 0.3) continue;
      lights.push([top.x + Math.sin(a) * r, top.y + 3 + 46 * k * k + (i % 2) * 0.9, top.z + Math.cos(a) * r, 0.5 + k * 1.3 + (i % 3) * 0.2, 1, 0.72 + (i % 2) * 0.08, 0.26, i * 1.3, -1]);
    }
  }
  const lightGeo = new THREE.InstancedBufferGeometry();
  lightGeo.setAttribute('position', quad);
  lightGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const la = new Float32Array(lights.length * 4);
  const lb = new Float32Array(lights.length * 4);
  const lc = new Float32Array(lights.length);
  lights.forEach(([x, y, z, s, r, g, b, ph, kind], i) => {
    la.set([x, y, z, s], i * 4);
    lb.set([r, g, b, ph], i * 4);
    lc[i] = kind;
  });
  lightGeo.setAttribute('aP', new THREE.InstancedBufferAttribute(la, 4));
  lightGeo.setAttribute('aC', new THREE.InstancedBufferAttribute(lb, 4));
  lightGeo.setAttribute('aK', new THREE.InstancedBufferAttribute(lc, 1));
  lightGeo.instanceCount = lights.length;
  // The same stacked rings of paint the dome's stars wear, laid over the sky and not added to it,
  // so that over a white cloud they are gold and blue and not a white-hot disc.
  const lightsMesh = new THREE.Mesh(lightGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: U.time, uI: U.high, tHalo: U.halo },
    vertexShader: `
      attribute vec4 aP,aC;attribute float aK;uniform float uTime;varying vec2 vUv,vU;varying vec3 vC;varying float vA;
      void main(){
        vec3 c=aP.xyz;
        float A=1.;
        if(aK>-.5){
          // They rise from the sea and burn out high above the tower.
          float y=fract(aP.y/130.+uTime*(aK>.5?.0028:.006));
          c.y=104.+y*130.;
          c.x+=sin(uTime*.12+aC.a)*3.;
          c.z+=cos(uTime*.09+aC.a)*3.;
          A=smoothstep(0.,.08,y)*smoothstep(1.,.82,y);
          if(aK<.5)A*=.65+.35*sin(uTime*1.7+aC.a*7.);
        }
        vec4 mv=viewMatrix*vec4(c,1.);
        float d=-mv.z;
        vec2 q=vec2(position.x,position.y-.5);
        mv.xy+=q*aP.w;
        float cr=cos(aC.a),sr=sin(aC.a);
        vUv=(vec2(q.x*cr-q.y*sr,q.x*sr+q.y*cr)+.5)*.5;
        vU=q*2.;
        vC=aC.rgb;
        // Close up it would be a wall of paint in front of you: it clears as you come to it.
        vA=A*smoothstep(aP.w*.7,aP.w*3.4+3.,d);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform sampler2D tHalo;uniform float uI;varying vec2 vUv,vU;varying vec3 vC;varying float vA;
      void main(){
        vec4 s=texture2D(tHalo,vUv);
        if(s.a<.01)discard;
        float r=length(vU);
        // Sky blue at the rim, then the light's own color, then one dab of cream at the heart.
        vec3 c=mix(vec3(.4,.52,.9),vC*vec3(.96,.8,.52)+vec3(.04,.06,.1),smoothstep(.72,.5,r));
        c=mix(c,vec3(1.,.9,.68),smoothstep(.3,.16,r));
        float v=s.r/s.a;
        c*=(.66+.4*v)*(.76+.5*s.g);
        gl_FragColor=vec4(c,s.a*(.3+.7*v)*vA*uI);
      }`,
  }));
  lightsMesh.frustumCulled = false;
  group.add(lightsMesh);

  // Long flights of pale birds far out over the sea.
  const BIRDS = 30;
  const birdGeo = new THREE.InstancedBufferGeometry();
  birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.5, -1, 0, 0, 0, 0, -0.3, 0, 0, 0.5, 0, 0, -0.3, 1, 0, 0], 3));
  const ba = new Float32Array(BIRDS * 4);
  for (let i = 0; i < BIRDS; i++) {
    const flock = i % 3;
    const row = Math.floor(i / 3);
    ba.set([150 + flock * 95 + (row % 2) * 6 + rr(-2, 2), 122 + flock * 34 + row * 1.4, 0.021 + flock * 0.006, flock * 2.1 + row * 0.018 * (row % 2 ? 1 : -1) - row * 0.028], i * 4);
  }
  birdGeo.setAttribute('aBird', new THREE.InstancedBufferAttribute(ba, 4));
  birdGeo.instanceCount = BIRDS;
  const birds = new THREE.Mesh(birdGeo, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: U.time, uHigh: U.high, uDim: U.skyDim },
    vertexShader: `
      attribute vec4 aBird;uniform float uTime;varying float vW;
      void main(){
        vW=abs(position.x);
        float a=uTime*aBird.z+aBird.w;
        vec3 c=vec3(sin(a)*aBird.x,aBird.y+sin(a*3.+aBird.w)*2.,cos(a)*aBird.x);
        vec3 f=normalize(vec3(cos(a),0.,-sin(a)));
        vec3 r=vec3(f.z,0.,-f.x);
        vec3 p=position*2.2;
        float flap=sin(uTime*1.7+aBird.w*31.);
        vec3 w=c+r*p.x+f*p.z+vec3(0.,abs(p.x)*flap*.5,0.);
        gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
      }`,
    // Two dabs: cream at the body, the sky's blue out at the wingtips.
    fragmentShader: 'uniform float uDim;varying float vW;void main(){gl_FragColor=vec4(mix(vec3(1.,.9,.7),vec3(.3,.4,.74),vW*vW)*(1.-uDim*.5),1.);}',
  }));
  birds.frustumCulled = false;
  group.add(birds);

  group.add(buildNearIslands(U));

  return {
    group: outer,
    update(high) {
      group.visible = high > 0.01;
    },
    setQuality(level) {
      lightGeo.instanceCount = level >= 2 ? lights.length >> 1 : lights.length;
      U.skyQ.value = level;
    },
  };
}
