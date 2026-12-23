// Everything that doesn't collide or move with the game: the spire's dressing, the
// city, the wet street, cables, lanterns, clouds, sky. The collision boxes give the
// shapes; this paints them. Nearly everything merges into a handful of meshes, and
// animation runs in vertex shaders off one clock.
import * as THREE from 'three';
import { skyUniforms, bakeSky, seaMaterial, bankMaterial, buildDressing, WET_HIGH_UNIFORMS, wetHighChunk } from './sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TIERS, TIER_H, tierHalf, bodyHalf, ROOF } from '/shared/level.js';
import { makePaint, SKIN } from './paint.js';
import { dressCity, makeTwinkles, makeDrips } from './city.js';
import { paintUniforms, litPaintUniforms, LIT_PAINT_HEAD, LIT_PAINT_COLOR, LIT_PAINT_GRADE, LIT_PAINT_FOG, SILHOUETTE_UNIFORMS, SILHOUETTE_HEAD, silhouetteChunk, MOOD_UV, SHEET_UP_UV } from './painted.js';

let seed = 90210;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const rr = (a, b) => a + (b - a) * rnd();

const C = (hex, k = 1) => {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
};
const scale3 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const mix3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const jitter = (c, amt) => scale3(c, 1 + (rnd() - 0.5) * amt);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const addScaled = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

// Corners of a box in a right-handed frame, wound so normals face out.
const BOX_FACES = [
  [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
  [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
  [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
  [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
  [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
  [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
];

// A growing triangle soup with flat normals and per-vertex color. Much lighter than
// merging thousands of BufferGeometries.
class Batch {
  constructor(useAux = false) {
    this.p = [];
    this.n = [];
    this.c = [];
    this.s = [];
    this.skin = SKIN.NONE;
    this.a = useAux ? [] : null;
    this.auxV = [0, 0];
    this.anchor = null;
  }

  // Everything added next swings like a pendulum hung from anchorY.
  sway(anchorY, k, phase) {
    this.anchor = anchorY;
    this.k = k;
    this.auxV = [0, phase];
  }

  still() {
    this.anchor = null;
    this.auxV = [0, 0];
  }

  vert(v, nn, c) {
    this.p.push(v[0], v[1], v[2]);
    this.n.push(nn[0], nn[1], nn[2]);
    this.c.push(c[0], c[1], c[2]);
    this.s.push(this.skin);
    if (this.a) {
      const amt = this.anchor === null ? this.auxV[0] : Math.max(0, this.anchor - v[1]) * this.k;
      this.a.push(amt, this.auxV[1]);
    }
  }

  tri(a, b, c, ca, cb = ca, cc = ca) {
    const nn = norm(cross(sub(b, a), sub(c, a)));
    this.vert(a, nn, ca);
    this.vert(b, nn, cb);
    this.vert(c, nn, cc);
  }

  quad(a, b, c, d, ca, cb = ca, cc = ca, cd = ca) {
    this.tri(a, b, c, ca, cb, cc);
    this.tri(a, c, d, ca, cc, cd);
  }

  // Bottom corners take c0, top corners c1.
  box(cx, cy, cz, sx, sy, sz, c0, c1 = c0, ry = 0) {
    const co = Math.cos(ry);
    const si = Math.sin(ry);
    const pt = ([x, y, z]) => {
      const lx = x * sx * 0.5;
      const lz = z * sz * 0.5;
      return [cx + lx * co + lz * si, cy + y * sy * 0.5, cz - lx * si + lz * co];
    };
    for (const f of BOX_FACES) {
      const q = f.map(pt);
      this.quad(q[0], q[1], q[2], q[3], f[0][1] < 0 ? c0 : c1, f[1][1] < 0 ? c0 : c1, f[2][1] < 0 ? c0 : c1, f[3][1] < 0 ? c0 : c1);
    }
  }

  // A square bar between two points.
  beam(a, b, w, h, c0, c1 = c0) {
    const dir = norm(sub(b, a));
    const ref = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const right = norm(cross(ref, dir));
    const up = cross(dir, right);
    const pt = ([x, y, z]) => addScaled(addScaled(z > 0 ? b : a, right, x * w * 0.5), up, y * h * 0.5);
    for (const f of BOX_FACES) {
      const q = f.map(pt);
      const col = (s) => (s[2] > 0 ? c1 : c0);
      this.quad(q[0], q[1], q[2], q[3], col(f[0]), col(f[1]), col(f[2]), col(f[3]));
    }
  }

  // A flat rectangle facing normal n, with u running along it and y up.
  panel(o, u, w, h, c0, c1 = c0) {
    const a = o;
    const b = addScaled(o, u, w);
    const c = [b[0], b[1] + h, b[2]];
    const d = [a[0], a[1] + h, a[2]];
    this.quad(a, b, c, d, c0, c0, c1, c1);
  }

  // Spin a profile of [radius, y, color] around a vertical axis.
  lathe(x, y, z, prof, n = 8) {
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      for (let j = 0; j < prof.length - 1; j++) {
        const [r0, y0, c0] = prof[j];
        const [r1, y1, c1] = prof[j + 1];
        const p = (a, r, h) => [x + Math.sin(a) * r, y + h, z + Math.cos(a) * r];
        if (r0 < 1e-3) this.tri(p(a0, r0, y0), p(a1, r1, y1), p(a0, r1, y1), c0, c1, c1);
        else if (r1 < 1e-3) this.tri(p(a0, r0, y0), p(a1, r0, y0), p(a0, r1, y1), c0, c0, c1);
        else this.quad(p(a0, r0, y0), p(a1, r0, y0), p(a1, r1, y1), p(a0, r1, y1), c0, c0, c1, c1);
      }
    }
  }

  // Anything from three's geometry library, recolored.
  geo(g, color) {
    const src = g.index ? g.toNonIndexed() : g;
    const pos = src.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      this.tri([pos.getX(i), pos.getY(i), pos.getZ(i)], [pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1)], [pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2)], color);
    }
  }

  // Just the triangles under a height. The street's mirror never sees the rest.
  buildBelow(yMax) {
    const low = new Batch(Boolean(this.a));
    for (let i = 0; i < this.p.length; i += 9) {
      if (Math.min(this.p[i + 1], this.p[i + 4], this.p[i + 7]) > yMax) continue;
      low.p.push(...this.p.slice(i, i + 9));
      low.n.push(...this.n.slice(i, i + 9));
      low.c.push(...this.c.slice(i, i + 9));
      const v = i / 3;
      low.s.push(this.s[v], this.s[v + 1], this.s[v + 2]);
      if (this.a) low.a.push(...this.a.slice(v * 2, v * 2 + 6));
    }
    return low.build();
  }

  // The triangles sorted into a coarse grid, each cell its own geometry, so the camera's
  // frustum and the height culling can skip what's behind you or under the clouds.
  buildCells(size, sizeY) {
    const cells = new Map();
    const { p, n, c, s } = this;
    for (let i = 0; i < p.length; i += 9) {
      const cx = (p[i] + p[i + 3] + p[i + 6]) / 3;
      const cy = (p[i + 1] + p[i + 4] + p[i + 7]) / 3;
      const cz = (p[i + 2] + p[i + 5] + p[i + 8]) / 3;
      const key = `${Math.floor(cx / size)},${Math.floor(cy / sizeY)},${Math.floor(cz / size)}`;
      let list = cells.get(key);
      if (!list) cells.set(key, (list = []));
      list.push(i);
    }
    const out = [];
    for (const list of cells.values()) {
      const m = list.length * 9;
      const pp = new Float32Array(m);
      const nn = new Float32Array(m);
      const cc = new Float32Array(m);
      const ss = new Float32Array(list.length * 3);
      let maxY = -1e9;
      list.forEach((i, k) => {
        for (let j = 0; j < 9; j++) {
          pp[k * 9 + j] = p[i + j];
          nn[k * 9 + j] = n[i + j];
          cc[k * 9 + j] = c[i + j];
        }
        ss[k * 3] = s[i / 3];
        ss[k * 3 + 1] = s[i / 3 + 1];
        ss[k * 3 + 2] = s[i / 3 + 2];
        maxY = Math.max(maxY, p[i + 1], p[i + 4], p[i + 7]);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pp, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
      g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
      g.setAttribute('aSkin', new THREE.BufferAttribute(ss, 1));
      g.userData.maxY = maxY;
      out.push(g);
    }
    return out;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aSkin', new THREE.Float32BufferAttribute(this.s, 1));
    if (this.a) g.setAttribute('aAux', new THREE.Float32BufferAttribute(this.a, 2));
    return g;
  }
}

// The four sides of a rectangle. n points out, u runs along the side so u x up = n.
const sideFrame = (s, hx, hz) => {
  if (s === 0) return { nx: 0, nz: 1, ux: 1, uz: 0, L: hx, D: hz };
  if (s === 1) return { nx: 1, nz: 0, ux: 0, uz: -1, L: hz, D: hx };
  if (s === 2) return { nx: 0, nz: -1, ux: -1, uz: 0, L: hx, D: hz };
  return { nx: -1, nz: 0, ux: 0, uz: 1, L: hz, D: hx };
};

// ---- palette (kept small on purpose) ----
const PAL = {
  tile: C(0x4a4a64),
  crest: C(0x74748c),
  fascia: C(0x6e2a20),
  under: C(0x1e1518),
  underLit: C(0x4d2f26),
  timber: C(0x241a1b),
  timberLit: C(0x3a2a28),
  plasterLow: C(0x8d7a78),
  plasterHigh: C(0x54484e),
  lacquer: C(0x8e2418),
  lacquerDark: C(0x4a140f),
  stone: C(0x47454e),
  stoneDark: C(0x201f27),
  rail: C(0x5a241c),
  ink: C(0x07070c),
};
const NEON = { magenta: 0xff2bb0, cyan: 0x2bf5ff, amber: 0xffb24a };
// Walls are dusty pastel under the grime, roofs one step deeper, timber is the ink.
const WALLS = [0xc49a9a, 0x8fb0c6, 0x9ab89e, 0xc6b290, 0xa89cc4, 0x8fc0b6, 0xcaa6b4].map((h) => C(h));
const STRIPES = [[0xd8c8b4, 0x7a4a52], [0xc4d4d0, 0x3e6068], [0xe0c8cc, 0x584a70], [0xe4d8b4, 0x6c4a3a]].map(([a, b]) => [C(a), C(b)]);
const NOREN = [0x24324e, 0x5a2e44, 0x28504e, 0x6a3a30, 0x44386a].map((h) => C(h, 1.2));
const BOARDS = [0xe8cfc4, 0xc8dcd8, 0xe6dcb8, 0xd4c8e4].map((h) => C(h));
const ROOFS = [[0x4a4a64, 0x74748c], [0x3f6462, 0x6a9a90], [0x62485e, 0x927088], [0x4c5c7c, 0x7c90ac]].map(([a, b]) => [C(a), C(b)]);

// ---- generated textures ----
// Tiling noise: r broad, g medium, b fine. Puddles, cloud shapes and surface mottling.
function makeNoiseTexture(size = 256) {
  const layer = (cells, h) => {
    const t = new Float32Array(cells * cells);
    for (let i = 0; i < t.length; i++) t[i] = rnd();
    return (x, y) => {
      const fx = (x * cells) / size;
      const fy = (y * cells) / size;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const sx = fx - ix;
      const sy = fy - iy;
      const u = sx * sx * (3 - 2 * sx);
      const v = sy * sy * (3 - 2 * sy);
      const at = (a, b) => t[((a % cells) + cells) % cells + (((b % cells) + cells) % cells) * cells];
      return h * ((at(ix, iy) * (1 - u) + at(ix + 1, iy) * u) * (1 - v) + (at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u) * v);
    };
  };
  const fbm = (cells0, oct) => {
    const ls = [];
    let total = 0;
    for (let i = 0; i < oct; i++) {
      const h = 0.5 ** i;
      total += h;
      ls.push(layer(cells0 * 2 ** i, h));
    }
    return (x, y) => ls.reduce((s, l) => s + l(x, y), 0) / total;
  };
  const r = fbm(4, 5);
  const g = fbm(10, 4);
  const b = fbm(32, 3);
  const data = new Uint8Array(size * size * 4);
  const contrast = (v) => Math.max(0, Math.min(1, (v - 0.5) * 2.1 + 0.5));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (x + y * size) * 4;
      data[i] = 255 * contrast(r(x, y));
      data[i + 1] = 255 * contrast(g(x, y));
      data[i + 2] = 255 * contrast(b(x, y));
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Cut-paper cloud banks: r is the mask, g the tone (shadow, mid, lit). Four variants
// in one atlas. Flat shapes, no gradients, a scalloped top and long trailing wisps.
function makeCloudAtlas() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const x = c.getContext('2d');
  x.fillStyle = '#000';
  x.fillRect(0, 0, 1024, 1024);
  const SHADOW = 'rgb(255,0,0)';
  const MID = 'rgb(255,128,0)';
  const LIT = 'rgb(255,255,0)';
  const ell = (px, py, rx, ry) => {
    x.beginPath();
    x.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
    x.fill();
  };
  // One cumulus mass: a dome of overlapping scallops with a flat, slightly wavy base.
  // Same scallops, shifted toward the light, cut the mid and lit tones, so the shading
  // follows the outline the way a paper cutout does. Light comes from the upper left.
  const mass = (cx, base, w, h, ox, oy, cw, ch) => {
    const n = 7 + Math.floor(w / 26);
    const puffs = [];
    for (let i = 0; i < n; i++) {
      const u = ((i + 0.5) / n) * 2 - 1 + (rnd() - 0.5) * 0.1;
      const dome = Math.sqrt(Math.max(0, 1 - u * u));
      const r = (0.09 + rnd() * 0.1) * w * (0.55 + 0.6 * dome);
      puffs.push([cx + u * w * 0.46, base - r * 0.35 - dome * h * (0.5 + rnd() * 0.2), r]);
    }
    const waveClip = (y0, amp) => {
      x.beginPath();
      x.moveTo(ox, oy);
      x.lineTo(ox + cw, oy);
      const steps = 16;
      const p = rnd() * 6.28;
      for (let i = steps; i >= 0; i--) {
        const px = ox + (i / steps) * cw;
        x.lineTo(px, y0 + Math.sin(i * 1.3 + p) * amp + (rnd() - 0.5) * amp);
      }
      x.closePath();
      x.clip();
    };
    const draw = (tone, dx, dy, s, cutY, amp) => {
      x.save();
      waveClip(cutY, amp);
      x.fillStyle = tone;
      for (const [px, py, r] of puffs) ell(px + dx, py + dy, r * s, r * s * 0.92);
      if (s === 1) ell(cx, base - h * 0.06, w * 0.48, h * 0.42);
      x.restore();
    };
    draw(SHADOW, 0, 0, 1, base, 2);
    draw(MID, -w * 0.035, -h * 0.05, 0.93, base - h * 0.14, h * 0.035);
    draw(LIT, -w * 0.065, -h * 0.1, 0.84, base - h * 0.4, h * 0.05);
  };
  const bank = (ox, oy, cw, ch, masses) => {
    x.save();
    x.beginPath();
    x.rect(ox + 2, oy + 2, cw - 4, ch - 4);
    x.clip();
    // Thin wisps trailing off the mass, behind everything.
    x.fillStyle = SHADOW;
    for (let i = 0; i < 16; i++) {
      const y = oy + ch * (0.45 + rnd() * 0.55);
      ell(ox + cw * (rnd() < 0.5 ? 0.16 + rnd() * 0.22 : 0.62 + rnd() * 0.22), y, 12 + rnd() * 50, 1.5 + rnd() * 5);
    }
    for (const [u, v, mw, mh] of masses) mass(ox + (0.5 + (u - 0.5) * 0.72) * cw, oy + (0.14 + v * 0.86) * ch, mw * 0.72 * cw, mh * 0.8 * ch, ox, oy, cw, ch);
    // Scissor cuts: long slivers of shadow across the lit faces.
    x.fillStyle = MID;
    for (let i = 0; i < 10; i++) {
      const [u, v, mw, mh] = masses[Math.floor(rnd() * masses.length)];
      ell(ox + (0.5 + (u + (rnd() - 0.5) * mw * 0.7 - 0.5) * 0.72) * cw, oy + (0.14 + (v - rnd() * mh * 0.55) * 0.86) * ch, 8 + rnd() * 30, 1 + rnd() * 3);
    }
    x.restore();
  };
  // Masses run top to bottom, so the lower, nearer ones overlap the bases above them.
  bank(0, 0, 512, 512, [[0.5, 0.42, 0.42, 0.36], [0.3, 0.62, 0.42, 0.3], [0.68, 0.66, 0.44, 0.36], [0.5, 0.84, 0.72, 0.28], [0.22, 0.97, 0.42, 0.2], [0.76, 0.97, 0.42, 0.22]]);
  bank(512, 0, 512, 512, [[0.32, 0.5, 0.36, 0.42], [0.66, 0.64, 0.34, 0.3], [0.24, 0.74, 0.4, 0.3], [0.5, 0.88, 0.62, 0.28], [0.82, 0.97, 0.3, 0.2]]);
  bank(0, 512, 512, 512, [[0.34, 0.72, 0.42, 0.18], [0.66, 0.78, 0.44, 0.2], [0.5, 0.9, 0.8, 0.2], [0.14, 0.98, 0.26, 0.12], [0.86, 0.98, 0.26, 0.14]]);
  bank(512, 512, 512, 512, [[0.66, 0.34, 0.34, 0.3], [0.56, 0.56, 0.4, 0.32], [0.74, 0.72, 0.36, 0.32], [0.36, 0.84, 0.44, 0.26], [0.62, 0.95, 0.66, 0.24], [0.16, 0.98, 0.26, 0.14]]);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 2;
  return tex;
}

function makeMoonTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 512, 512);
  x.fillStyle = '#d6dcea';
  x.beginPath();
  x.arc(256, 256, 250, 0, Math.PI * 2);
  x.fill();
  // Flat, hand-cut seas. No photographic gradient.
  x.save();
  x.beginPath();
  x.arc(256, 256, 250, 0, Math.PI * 2);
  x.clip();
  x.fillStyle = '#b4bdd4';
  for (let i = 0; i < 26; i++) {
    x.beginPath();
    x.ellipse(70 + rnd() * 340, 70 + rnd() * 300, 14 + rnd() * 66, 10 + rnd() * 44, rnd() * 3, 0, Math.PI * 2);
    x.fill();
  }
  x.fillStyle = '#c6cde0';
  for (let i = 0; i < 40; i++) {
    x.beginPath();
    x.arc(rnd() * 512, rnd() * 512, 2 + rnd() * 8, 0, Math.PI * 2);
    x.fill();
  }
  // A soft shadowed limb, cut in one flat step.
  x.fillStyle = 'rgba(70,88,140,.42)';
  x.beginPath();
  x.arc(170, 300, 330, 0, Math.PI * 2);
  x.rect(512, 0, -512, 512);
  x.fill('evenodd');
  x.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const softDot = (() => {
  let tex = null;
  return () => {
    if (tex) return tex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 1, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,255,255,.4)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    tex = new THREE.CanvasTexture(c);
    return tex;
  };
})();

// ---- pieces of architecture ----

// A hipped eave around a rectangle: concave sweep, upturned corners, corrugated tile
// rhythm, a fascia, a dark rafter-ribbed underside, and hip ridges with lifted tips.
function roof(b, cx, y, cz, hx, hz, o = {}) {
  const { over = 3, drop = 1.8, lift = 1.6, step = 1.1, rows = 4, tile = PAL.tile, crest = PAL.crest, fascia = PAL.fascia, under = PAL.under, underLit = PAL.underLit, corrugate = 0.07, fasciaH = 0.32, rafters = 0, hip = true, tips = null, skin = 0.3 } = o;
  for (let s = 0; s < 4; s++) {
    const { nx, nz, ux, uz, L, D } = sideFrame(s, hx, hz);
    let cols = Math.max(2, Math.round((2 * L + over) / step));
    if (cols % 2) cols += 1;
    const P = (u, v, dy = 0) => {
      const along = u * (L + v * over);
      const out = D + v * over;
      const corner = Math.abs(u) ** 4;
      const yy = y - drop * (1 - (1 - v) * (1 - v)) + lift * corner * v * v + dy;
      return [cx + ux * along + nx * out, yy, cz + uz * along + nz * out];
    };
    for (let i = 0; i < cols; i++) {
      const u0 = -1 + (2 * i) / cols;
      const u1 = u0 + 2 / cols;
      const um = (u0 + u1) / 2;
      const tone = 1 + (rnd() - 0.5) * 0.16;
      for (let r = 0; r < rows; r++) {
        const v0 = r / rows;
        const v1 = (r + 1) / rows;
        // Tiles lighten toward the eave, where they catch the sky.
        const course = r % 2 ? 0.86 : 1.08;
        const c0 = scale3(mix3(tile, crest, v0 * 0.5), tone * course);
        const c1 = scale3(mix3(tile, crest, v1 * 0.5), tone * course);
        b.skin = SKIN.TILE;
        if (corrugate > 0) {
          const k0 = scale3(mix3(crest, c0, 0.3), 1.1);
          const k1 = scale3(mix3(crest, c1, 0.3), 1.1);
          b.quad(P(u0, v0), P(u0, v1), P(um, v1, corrugate), P(um, v0, corrugate), c0, c1, k1, k0);
          b.quad(P(um, v0, corrugate), P(um, v1, corrugate), P(u1, v1), P(u1, v0), k0, k1, c1, c0);
        } else {
          b.quad(P(u0, v0), P(u0, v1), P(u1, v1), P(u1, v0), c0, c1, c1, c0);
        }
      }
      b.skin = SKIN.WOOD;
      const a = P(u0, 1);
      const d = P(u1, 1);
      const aL = [a[0], a[1] - fasciaH, a[2]];
      const dL = [d[0], d[1] - fasciaH, d[2]];
      b.quad(aL, dL, d, a, scale3(fascia, 0.7), scale3(fascia, 0.7), fascia, fascia);
      // Underside: dark at the wall, warmer at the lip.
      b.quad(P(u0, 0, -skin), P(u1, 0, -skin), dL, aL, under, under, underLit, underLit);
    }
    if (rafters > 0) {
      const count = Math.max(2, Math.round((2 * L) / rafters));
      for (let i = 0; i <= count; i++) {
        const u = -0.96 + (1.92 * i) / count;
        b.beam(P(u, 0.04, -skin - 0.04), P(u, 0.98, -fasciaH - 0.03), 0.14, 0.14, PAL.under, PAL.underLit);
      }
    }
    if (hip) {
      const segs = 4;
      for (let i = 0; i < segs; i++) {
        const v0 = i / segs;
        const v1 = (i + 1) / segs;
        b.beam(P(1, v0, 0.12), P(1, v1, 0.12), 0.34, 0.26, tile, crest);
      }
      // The lifted tip, a small fin so the corner reads at any distance.
      const t0 = P(1, 1, 0.12);
      const up = [t0[0] + (ux + nx) * 0.55, t0[1] + 0.85, t0[2] + (uz + nz) * 0.55];
      b.beam(t0, up, 0.26, 0.18, crest, crest);
      if (tips) tips(t0[0], t0[1], t0[2]);
    }
  }
  b.skin = SKIN.NONE;
}

// A cluster of stepped brackets under an eave: three stacked arms, each longer.
function brackets(b, x, y, z, nx, nz, reach) {
  const c = PAL.timber;
  const ry = Math.atan2(nx, nz);
  const tx = -nz;
  const tz = nx;
  b.skin = SKIN.WOOD;
  for (let k = 0; k < 3; k++) {
    const len = 0.5 + (k * reach) / 2;
    const yy = y - 0.28 * (2 - k);
    b.box(x + nx * len * 0.5, yy, z + nz * len * 0.5, 0.26, 0.2, len, c, PAL.timberLit, ry);
    if (k > 0) b.box(x + nx * len, yy + 0.02, z + nz * len, 0.26 + 0.5 * k, 0.16, 0.26, c, PAL.timberLit, ry);
    if (k === 2) {
      b.box(x + nx * len + tx * 0.45, yy + 0.16, z + nz * len + tz * 0.45, 0.2, 0.14, 0.2, c, c, ry);
      b.box(x + nx * len - tx * 0.45, yy + 0.16, z + nz * len - tz * 0.45, 0.2, 0.14, 0.2, c, c, ry);
    }
  }
  b.skin = SKIN.NONE;
}

// Timber frame and plaster panels on a wall: the panel and column rhythm of a pagoda.
function facade(b, glow, cx, y0, y1, cz, hx, hz, o = {}) {
  const { bay = 3.2, story = 0, glowChance = 0.18, col = 0.42, depth = 0.16, warm = 0xff9a4a, lattice = true, tone = 1, wall = null, skin = SKIN.PLASTER, record = null } = o;
  const H = y1 - y0;
  const stories = story > 0 ? Math.max(1, Math.round(H / story)) : 1;
  const sh = H / stories;
  for (let s = 0; s < 4; s++) {
    const { nx, nz, ux, uz, L, D } = sideFrame(s, hx, hz);
    const bays = Math.max(2, Math.round((2 * L) / bay));
    const bw = (2 * L) / bays;
    const off = 0.03;
    const base = (along, out) => [cx + ux * along + nx * out, 0, cz + uz * along + nz * out];
    for (let f = 0; f < stories; f++) {
      const fy = y0 + f * sh;
      for (let i = 0; i < bays; i++) {
        const along = -L + i * bw;
        const o0 = base(along, D + off);
        const pt = [o0[0], fy + 0.25, o0[2]];
        const u = [ux, 0, uz];
        // One plaster sheet per bay, tone varied by hand, shaded dark under the eave.
        const t = tone * (0.86 + rnd() * 0.28);
        const paint = wall ?? PAL.plasterLow;
        const lo = scale3(paint, t * (0.85 + 0.3 * (f % 2)));
        const hi = scale3(mix3(paint, PAL.plasterHigh, 0.55), t);
        b.skin = skin;
        b.panel(pt, u, bw, sh - 0.3, lo, hi);
        // A dado of darker boards at the foot of the wall.
        b.skin = SKIN.WOOD;
        if (lattice) {
          const dadoH = Math.min(1.1, sh * 0.2);
          b.panel([pt[0] + nx * 0.015, fy + 0.25, pt[2] + nz * 0.015], u, bw, dadoH, scale3(PAL.timberLit, t), scale3(PAL.timberLit, t * 0.8));
        }
        if (rnd() < glowChance) {
          record?.(s, i);
          const w = bw * (lattice ? 0.62 : 0.34);
          const h = Math.min(sh * 0.58, sh - 1.3);
          const ww = (bw - w) / 2;
          const wy = fy + 0.25 + (sh - 0.3 - h) * 0.55;
          const w0 = [o0[0] + ux * ww + nx * 0.03, wy, o0[2] + uz * ww + nz * 0.03];
          const c0 = C(warm, 0.62 + rnd() * 0.5);
          glow.skin = SKIN.PAPER;
          glow.panel(w0, u, w, h, c0, scale3(c0, 0.65));
          glow.skin = SKIN.NONE;
          spillAround(w0, u, w, h, [nx, nz], warm);
          if (!lattice) {
            const q = [w0[0] + ux * w * 0.5 + nx * 0.04, wy + h / 2, w0[2] + uz * w * 0.5 + nz * 0.04];
            b.box(q[0], q[1], q[2], ux ? 0.07 : 0.04, h, uz ? 0.07 : 0.04, PAL.timber);
            b.box(q[0], q[1], q[2], ux ? w : 0.04, 0.07, uz ? w : 0.04, PAL.timber);
          } else {
            const ribs = 3;
            for (let k = 1; k < ribs; k++) {
              const q = [w0[0] + ux * (w * k) / ribs + nx * 0.03, wy + h / 2, w0[2] + uz * (w * k) / ribs + nz * 0.03];
              b.box(q[0], q[1], q[2], ux ? 0.09 : 0.05, h, uz ? 0.09 : 0.05, PAL.timber);
            }
            for (let k = 1; k < 3; k++) {
              const q = [w0[0] + ux * w * 0.5 + nx * 0.03, wy + (h * k) / 3, w0[2] + uz * w * 0.5 + nz * 0.03];
              b.box(q[0], q[1], q[2], ux ? w : 0.05, 0.09, uz ? w : 0.05, PAL.timber);
            }
          }
        }
      }
      // A beam rings each storey.
      b.skin = SKIN.WOOD;
      const by = fy + sh - 0.12;
      const bcen = base(0, D + depth * 0.5);
      b.box(bcen[0], by, bcen[2], ux ? 2 * L + col : depth, 0.32, uz ? 2 * L + col : depth, PAL.timber, PAL.timberLit);
    }
    // Columns.
    for (let i = 0; i <= bays; i++) {
      const c = base(-L + i * bw, D + depth * 0.5);
      b.skin = SKIN.WOOD;
      b.box(c[0], y0 + H / 2, c[2], ux ? col : col * 0.7, H, uz ? col : col * 0.7, scale3(PAL.timber, 1.15), scale3(PAL.timber, 0.75));
    }
  }
  b.skin = SKIN.NONE;
}

// A paper lantern on a short drop, swinging from anchorY. Goes in the sway batch.
function chochin(b, x, y, z, r, color, o = {}) {
  const { drop = 0.5, k = 0.05, phase = rnd() * 6.28, glowK = 2.2, n = 8 } = o;
  const top = y + r * 1.3 + drop;
  b.sway(top, k, phase);
  const ink = PAL.ink;
  if (drop > 0) b.beam([x, top, z], [x, y + r * 1.3, z], 0.04, 0.04, ink);
  const c = C(color, glowK);
  const dim = C(color, glowK * 0.55);
  const prof = [[r * 0.5, r * 1.32, ink], [r * 0.5, r * 1.15, ink], [r * 0.56, r * 1.14, dim]];
  const ribs = 5;
  for (let i = 1; i <= ribs; i++) {
    const a = -1 + (2 * (ribs - i)) / ribs;
    const yy = a * r * 1.1;
    const w = Math.sqrt(Math.max(0.2, 1 - a * a * 0.8));
    prof.push([r * w, yy + r * 0.04, i % 2 ? c : dim]);
  }
  prof.push([r * 0.5, -r * 1.15, dim], [r * 0.5, -r * 1.32, ink]);
  // lathe wants bottom to top.
  prof.sort((p, q) => p[1] - q[1]);
  b.lathe(x, y, z, prof, n);
  b.still();
}

// A shrine gate. Curved top beam, flared and upturned at the tips.
function torii(b, x, z, w, h, o = {}) {
  const { ry = 0, c = PAL.lacquer, cd = PAL.lacquerDark } = o;
  const co = Math.cos(ry);
  const si = Math.sin(ry);
  const at = (lx, y, lz = 0) => [x + lx * co + lz * si, y, z - lx * si + lz * co];
  const r = w * 0.038;
  b.skin = SKIN.WOOD;
  for (const side of [-1, 1]) {
    const p = at(side * w * 0.5, 0);
    b.lathe(p[0], 0, p[2], [[r * 1.45, 0, PAL.ink], [r * 1.45, h * 0.09, PAL.ink], [r * 1.1, h * 0.095, cd], [r * 0.95, h * 0.82, c]], 10);
    const brace = at(side * w * 0.5, 0, 0);
    b.box(brace[0], h * 0.05, brace[2], r * 3.4, h * 0.1, r * 3.4, PAL.ink, PAL.stoneDark, ry);
  }
  // Tie beam, pushed through the columns.
  const ny = h * 0.7;
  b.beam(at(-w * 0.62, ny), at(w * 0.62, ny), r * 1.1, r * 1.5, c, c);
  // Top: a lacquered lintel under a black cap, both swept up at the tips.
  const span = w * 0.78;
  const segs = 10;
  const curve = (t) => h * 0.86 + h * 0.07 * Math.abs(t) ** 2.6;
  for (let i = 0; i < segs; i++) {
    const t0 = -1 + (2 * i) / segs;
    const t1 = t0 + 2 / segs;
    b.beam(at(t0 * span, curve(t0)), at(t1 * span, curve(t1)), r * 1.5, r * 1.1, c, c);
    b.beam(at(t0 * span * 1.04, curve(t0) + r * 1.15), at(t1 * span * 1.04, curve(t1) + r * 1.15), r * 2.1, r * 1.05, PAL.ink, PAL.stoneDark);
  }
  const m = at(0, h * 0.78);
  b.box(m[0], m[1], m[2], r * 2.2, h * 0.14, r * 0.8, c, cd, ry);
  b.skin = SKIN.NONE;
}

// Stone shrine lantern. Lit window goes in the glow batch.
function toro(b, glow, x, z, s = 1, y = 0) {
  const st = jitter(PAL.stone, 0.2);
  const sd = PAL.stoneDark;
  b.skin = SKIN.STONE;
  b.lathe(x, y, z, [[0.34 * s, 0, sd], [0.3 * s, 0.12 * s, st], [0.11 * s, 0.2 * s, st], [0.1 * s, 0.95 * s, st], [0.3 * s, 1.03 * s, st]], 8);
  b.box(x, y + 1.08 * s, z, 0.58 * s, 0.09 * s, 0.58 * s, sd, st);
  b.box(x, y + 1.32 * s, z, 0.46 * s, 0.4 * s, 0.46 * s, PAL.ink);
  glow.box(x, y + 1.32 * s, z, 0.48 * s, 0.26 * s, 0.26 * s, C(0xff9440, 1.7));
  glow.box(x, y + 1.32 * s, z, 0.26 * s, 0.26 * s, 0.48 * s, C(0xff9440, 1.7));
  b.lathe(x, y + 1.52 * s, z, [[0.56 * s, 0, st], [0.34 * s, 0.14 * s, sd], [0.06 * s, 0.3 * s, sd], [0, 0.42 * s, sd]], 6);
  b.skin = SKIN.NONE;
}

// A soft patch of light on the wall around a window, reaching further down than up:
// the wall is wet, so it holds the light. Vertex colors do the falloff, additively.
let SPILL = null;
function spillAround(o, u, w, h, n, hue) {
  if (!SPILL) return;
  const lift = 0.05;
  const c = C(hue, 0.3);
  const zero = [0, 0, 0];
  const m = Math.min(w, h) * 0.8;
  const ox = o[0] + n[0] * lift;
  const oz = o[2] + n[1] * lift;
  const at = (a, y) => [ox + u[0] * a, o[1] + y, oz + u[2] * a];
  const a = [at(0, 0), at(w, 0), at(w, h), at(0, h)];
  const b = [at(-m, -m * 1.5), at(w + m, -m * 1.5), at(w + m, h + m * 0.6), at(-m, h + m * 0.6)];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    SPILL.quad(b[i], b[j], a[j], a[i], zero, zero, c, c);
  }
}

// Abstract glyph bars: looks like a character at a glance, reads as nothing.
function glyph(neon, o, u, size, color) {
  const n = 4;
  const cell = size / n;
  const t = cell * 0.52;
  // A spine plus strokes off it, so it reads as one written shape.
  const spine = Math.floor(rnd() * 3) + 0.5;
  // Each stroke is laid by hand: it leans and swells a little, and is never quite square.
  const stroke = (x0, y0, w, h) => {
    const k = Math.abs(Math.sin(x0 * 91.7 + y0 * 37.3 + o[0] * 13.1 + o[1] * 7.7 + o[2] * 19.3) * 43758.5453) % 1;
    const lean = (k - 0.5) * 0.22 * cell;
    const swell = (((k * 7) % 1) - 0.5) * 0.14 * cell;
    const at = (x, y) => [o[0] + u[0] * x * cell, o[1] + y * cell, o[2] + u[2] * x * cell];
    if (h > w) {
      const a = at(x0, y0); const b = at(x0 + w, y0); const c = at(x0 + w, y0 + h); const d = at(x0, y0 + h);
      const side = (p, s) => [p[0] + u[0] * s, p[1], p[2] + u[2] * s];
      neon.quad(side(a, lean - swell), side(b, lean + swell), side(c, -lean), side(d, -lean), color);
    } else {
      const a = at(x0, y0); const b = at(x0 + w, y0); const c = at(x0 + w, y0 + h); const d = at(x0, y0 + h);
      neon.quad([a[0], a[1] + lean - swell, a[2]], [b[0], b[1] - lean, b[2]], [c[0], c[1] - lean, c[2]], [d[0], d[1] + lean + swell, d[2]], color);
    }
  };
  const vertical = rnd() < 0.6;
  const thick = t / cell;
  if (vertical) stroke(spine + 0.5 - thick / 2, 0, thick, n);
  else stroke(0, spine + 0.5 - thick / 2, n, thick);
  const bars = 2 + Math.floor(rnd() * 3);
  for (let i = 0; i < bars; i++) {
    const at = 0.3 + (i * (n - 0.6)) / bars + rnd() * 0.3;
    const a = Math.floor(rnd() * 2);
    const len = 1.2 + rnd() * (n - 1.2 - a);
    if (vertical) stroke(a, at, len, thick);
    else stroke(at, a, thick, len);
  }
}

// Where the light comes from, for the air effects to hang off. Filled while building.
let SPOTS = null;

// A vertical neon blade: dark plate, lit frame, stacked glyphs on both faces.
// axis 'x' means the wide face points along x.
function blade(solid, neon, x, y, z, w, h, axis, hue, lights, o = {}) {
  const { pole = false } = o;
  const color = C(hue, 3.2);
  neon.auxV = [rnd() < 0.3 ? 0.65 : 0.08, rnd() * 50];
  const t = 0.16;
  const u = axis === 'z' ? [1, 0, 0] : [0, 0, -1];
  const n = axis === 'z' ? [0, 0, 1] : [1, 0, 0];
  solid.box(x, y + h / 2, z, axis === 'z' ? w + 0.14 : t, h + 0.14, axis === 'z' ? t : w + 0.14, PAL.ink);
  if (pole) solid.box(x, y - 2, z, 0.12, 4, 0.12, PAL.ink);
  for (const face of [1, -1]) {
    const uu = face > 0 ? u : [-u[0], 0, -u[2]];
    const start = -0.5 * face;
    const ox = x + n[0] * face * (t / 2 + 0.02) + u[0] * start * w;
    const oz = z + n[2] * face * (t / 2 + 0.02) + u[2] * start * w;
    // The plate glows faintly, like lit acrylic behind the strokes.
    neon.panel([ox, y, oz], uu, w, h, C(hue, 0.16), C(hue, 0.22));
    const fr = 0.085;
    const front = 0.01;
    const fo = [ox + n[0] * face * front, y, oz + n[2] * face * front];
    neon.panel(fo, uu, w, fr, color);
    neon.panel([fo[0], y + h - fr, fo[2]], uu, w, fr, color);
    neon.panel(fo, uu, fr, h, color);
    neon.panel([fo[0] + uu[0] * (w - fr), y, fo[2] + uu[2] * (w - fr)], uu, fr, h, color);
    const size = w * 0.66;
    const count = Math.max(1, Math.floor((h - 0.2) / (size * 1.25)));
    for (let i = 0; i < count; i++) {
      const gx = fo[0] + uu[0] * (w - size) * 0.5;
      const gz = fo[2] + uu[2] * (w - size) * 0.5;
      const gy = y + h - (i + 1) * size * 1.25;
      glyph(neon, [gx + n[0] * face * front, gy, gz + n[2] * face * front], uu, size, color);
    }
  }
  neon.auxV = [0, 0];
  SPOTS?.signs.push({ x, y, z, h, color: hue });
  if (lights) lights.push({ x, z, r: 6.5 + h * 0.8, color: hue, i: hue === NEON.cyan ? 0.72 : 0.5 });
}

// Thin line between two points, sagging, as a chain of bars.
function cable(b, a, c, sag, w = 0.09, segs = 12, each = null, color = PAL.ink) {
  const m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - sag * 2, (a[2] + c[2]) / 2];
  const pt = (t) => {
    const i = 1 - t;
    return [i * i * a[0] + 2 * i * t * m[0] + t * t * c[0], i * i * a[1] + 2 * i * t * m[1] + t * t * c[1], i * i * a[2] + 2 * i * t * m[2] + t * t * c[2]];
  };
  let prev = a;
  for (let i = 1; i <= segs; i++) {
    const p = pt(i / segs);
    b.beam(prev, p, w, w, color);
    prev = p;
  }
  if (each) each(pt);
}

// Real chain: flat links turned 90 degrees to each other. Enormous links sell scale.
function chain(b, a, c, sag, linkLen, width) {
  const m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - sag * 2, (a[2] + c[2]) / 2];
  const pt = (t) => {
    const i = 1 - t;
    return [i * i * a[0] + 2 * i * t * m[0] + t * t * c[0], i * i * a[1] + 2 * i * t * m[1] + t * t * c[1], i * i * a[2] + 2 * i * t * m[2] + t * t * c[2]];
  };
  const approx = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]) + sag * 1.2;
  const n = Math.max(2, Math.round(approx / (linkLen * 0.82)));
  for (let i = 0; i < n; i++) {
    const p0 = pt(i / n);
    const p1 = pt((i + 1) / n);
    const dir = norm(sub(p1, p0));
    const up = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const s0 = norm(cross(up, dir));
    const s1 = cross(dir, s0);
    const side = i % 2 ? s0 : s1;
    const lo = addScaled(p0, dir, -linkLen * 0.12);
    const hi = addScaled(p1, dir, linkLen * 0.12);
    const len = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const at = (x, y) => addScaled(addScaled(lo, side, x), dir, y);
    const hw = width * 0.5;
    const t = width * 0.27;
    const ch = hw * 0.55;
    const outer = [[-hw + ch, 0], [hw - ch, 0], [hw, ch], [hw, len - ch], [hw - ch, len], [-hw + ch, len], [-hw, len - ch], [-hw, ch]];
    const inner = outer.map(([x, y]) => [x * (hw - t) / hw, t + ((y) * (len - t * 2)) / len]);
    for (let k = 0; k < 8; k++) {
      const j = (k + 1) % 8;
      b.quad(at(...outer[k]), at(...outer[j]), at(...inner[j]), at(...inner[k]), PAL.ink);
    }
  }
}

// Long cloth strip. Thin stripes and bars, no real letters.
function banner(b, x, y, z, w, h, axis, color, phase, k = 0.012) {
  const u = axis === 'z' ? [1, 0, 0] : [0, 0, 1];
  const rows = 8;
  const rowH = h / rows;
  b.sway(y, k, phase);
  const ink = scale3(color, 0.45);
  for (let i = 0; i < rows; i++) {
    const y1 = y - i * rowH;
    const y0 = y1 - rowH;
    const o = [x - u[0] * w * 0.5, y0, z - u[2] * w * 0.5];
    b.panel(o, u, w, rowH, color, color);
    const bars = i % 2;
    if (bars) {
      const q = [x - u[0] * w * 0.28 + (axis === 'z' ? 0 : 0.01), y0 + rowH * 0.34, z - u[2] * w * 0.28 + (axis === 'z' ? 0.01 : 0)];
      b.panel(q, u, w * 0.56, rowH * 0.18, ink);
    }
  }
  b.still();
}

// A silhouette stack: a real wall between each eave, barely tapering, so it reads as
// floors of a building. Wide skirts on a steep taper are what made these read as pines.
function pagodaStack(b, x, z, w, h, tiers, lights = null) {
  const dark = [1, 1, 1];
  const base = h * 0.14;
  b.box(x, base / 2, z, w * 0.84, base, w * 0.84, dark);
  let y = base;
  const th = (h - base - w * 0.5) / tiers;
  for (let i = 0; i < tiers; i++) {
    const k = 1 - (i / tiers) * 0.34;
    const half = (w / 2) * k * 0.8;
    b.box(x, y + th / 2, z, half * 2, th, half * 2, dark);
    const over = Math.min(half * 0.3, th * 0.42);
    roof(b, x, y + th * 0.9, z, half, half, { over, drop: over * 0.32, lift: over * 0.85, step: half * 1.4, rows: 1, corrugate: 0, hip: false, tile: dark, crest: dark, fascia: dark, under: dark, underLit: dark, fasciaH: 0.5, skin: 0.4 });
    if (lights && i < tiers - 1) {
      const lit = 1 + Math.floor(rnd() * 3);
      for (let n = 0; n < lit; n++) {
        const s = Math.floor(rnd() * 4);
        const { nx, nz, ux, uz, D } = sideFrame(s, half, half);
        const al = (rnd() * 2 - 1) * half * 0.8;
        lights.box(x + ux * al + nx * (D + 0.1), y + th * 0.45, z + uz * al + nz * (D + 0.1), ux ? 2.2 : 0.3, th * 0.32, uz ? 2.2 : 0.3, C(0xffd9a8, 1.6));
      }
    }
    y += th;
  }
  // A last small roof and a finial, not a point.
  const cap = (w / 2) * 0.66 * 0.8;
  roof(b, x, y + w * 0.05, z, cap * 0.5, cap * 0.5, { over: cap * 0.5, drop: cap * 0.14, lift: cap * 0.34, step: cap * 2, rows: 1, corrugate: 0, hip: false, tile: dark, crest: dark, fascia: dark, under: dark, underLit: dark, fasciaH: 0.4, skin: 0.3 });
  b.box(x, y + w * 0.42, z, w * 0.024, w * 0.84, w * 0.024, dark);
  for (let i = 0; i < 3; i++) b.box(x, y + w * (0.22 + i * 0.14), z, w * (0.1 - i * 0.022), w * 0.018, w * (0.1 - i * 0.022), dark);
}

// A thin mast with crossbars, the kind that pokes up through a cloud sea.
function spindle(b, sky, x, z, h, w) {
  const dark = [1, 1, 1];
  b.box(x, h / 2, z, w, h, w, dark);
  const n = 3 + Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    const y = h * (0.55 + (i / n) * 0.42);
    const l = w * (3 + rnd() * 6);
    b.box(x + (rnd() - 0.5) * w, y, z, l, w * 0.2, w * 0.2, dark);
  }
  if (sky) {
    sky.box(x + w * 0.51, h * 0.8, z, w * 0.06, h * 0.32, w * 0.5, C(0xffd9a8, 2));
    sky.box(x, h + 0.8, z, 1.5, 1.5, 1.5, C(0xff5a4a, 3));
  }
}

// ---- materials ----

// The emitter volume. Every bright thing in the city is stamped into a coarse 3D texture
// once at load, so any surface can find the lights near it and in its mirror direction with
// a few lookups, in place of another scene pass. Rays pass through walls; it's blurred
// enough that nobody can tell.
const GLOW_H = 112;
const WET_GLSL = `
  float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
  vec3 glowAt(vec3 p){return texture(uGlow,vec3(p.xz/250.+.5,clamp(p.y/${GLOW_H}.,0.,1.))).rgb;}
  vec3 glowRefl(vec3 P,vec3 R,float j){
    vec3 s=glowAt(P+R*(1.1+1.4*j))*.9+glowAt(P+R*(3.4+2.4*j))*.8;
    if(uWetQ>1.5)s+=glowAt(P+R*(6.6+3.6*j))*.65+glowAt(P+R*(12.+6.*j))*.5;
    return s;
  }
  float wh(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
  vec3 wetRings(vec2 w,float scale,float rate,float seed){
    vec2 c=w/scale;vec2 id=floor(c);vec2 f=fract(c)-.5;
    float r=wh(id+seed);float a=fract(uTime*rate*(.7+.6*r)+r*7.);
    vec2 d=f-(vec2(r,wh(id+seed+3.))-.5)*.36;float l=length(d);
    float front=a*.32;
    float wave=sin((l-front)*70.)*(1.-smoothstep(0.,.07,abs(l-front)))*(1.-a)*(1.-a);
    return vec3(l>.001?d/l:vec2(0.),1.)*wave;
  }`;

// Stamps every bright triangle of these batches into a 3D texture. One texel is about a
// metre across and nine tall, which is why a lamp's reflection comes out as a streak.
function bakeGlow(batches) {
  const W = 256;
  const D = 13;
  const a = new Float32Array(W * W * D * 3);
  const put = (x, y, z, r, g, b) => {
    const fx = (x / 250 + 0.5) * W - 0.5;
    const fz = (z / 250 + 0.5) * W - 0.5;
    const fy = (y / GLOW_H) * D - 0.5;
    if (fx < 2 || fz < 2 || fx >= W - 3 || fz >= W - 3 || fy < 0 || fy >= D - 1) return;
    const ix = Math.round(fx);
    const iz = Math.round(fz);
    const iy = Math.floor(fy);
    const ky = fy - iy;
    const i0 = (ix + iz * W + iy * W * W) * 3;
    const i1 = i0 + W * W * 3;
    a[i0] += r * (1 - ky); a[i0 + 1] += g * (1 - ky); a[i0 + 2] += b * (1 - ky);
    a[i1] += r * ky; a[i1 + 1] += g * ky; a[i1 + 2] += b * ky;
  };
  for (const b of batches) {
    const { p, c } = b;
    for (let i = 0; i < p.length; i += 9) {
      const r = (c[i] + c[i + 3] + c[i + 6]) / 3;
      const g = (c[i + 1] + c[i + 4] + c[i + 7]) / 3;
      const bl = (c[i + 2] + c[i + 5] + c[i + 8]) / 3;
      const lum = Math.max(r, g, bl);
      if (lum < 0.5) continue;
      const ux = p[i + 3] - p[i];
      const uy = p[i + 4] - p[i + 1];
      const uz = p[i + 5] - p[i + 2];
      const vx = p[i + 6] - p[i];
      const vy = p[i + 7] - p[i + 1];
      const vz = p[i + 8] - p[i + 2];
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const area = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
      const k = Math.min(area, 3);
      put((p[i] + p[i + 3] + p[i + 6]) / 3, (p[i + 1] + p[i + 4] + p[i + 7]) / 3, (p[i + 2] + p[i + 5] + p[i + 8]) / 3, r * k, g * k, bl * k);
    }
  }
  // Blur in the plane, twice over, so each lamp reaches a few metres.
  // Written out flat: this runs over fifty million samples, inside the page's load time.
  // Stamps never land within two texels of an edge, so the edges can stay as they are.
  const tmp = new Float32Array(W);
  const blurLine = (start, stride, n) => {
    for (let c = 0; c < 3; c++) {
      const o = start + c;
      let any = false;
      for (let i = 0, q = o; i < n; i++, q += stride) if (a[q] !== 0) { any = true; break; }
      if (!any) continue;
      for (let i = 2, q = o + 2 * stride; i < n - 2; i++, q += stride) {
        tmp[i] = a[q - 2 * stride] * 0.08 + a[q - stride] * 0.24 + a[q] * 0.36 + a[q + stride] * 0.24 + a[q + 2 * stride] * 0.08;
      }
      for (let i = 2, q = o + 2 * stride; i < n - 2; i++, q += stride) a[q] = tmp[i];
    }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < D; y++) {
      for (let z = 0; z < W; z++) blurLine((z * W + y * W * W) * 3, 3, W);
      for (let x = 0; x < W; x++) blurLine((x + y * W * W) * 3, W * 3, W);
    }
  }
  const data = new Uint8Array(W * W * D * 4);
  for (let i = 0, n = W * W * D; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const v = a[i * 3 + c] * 0.42;
      data[i * 4 + c] = 255 * (v / (1 + v));
    }
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.Data3DTexture(data, W, W, D);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// Lambert with the painted skins, the street's baked light rising up the walls, wet
// streaks where that light lands, a little ink hatching in the half-light, and (for
// floors) board lines and a pool of light under the climbers.
function litMaterial(U, { floor = false, side = THREE.FrontSide, fade = false } = {}) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side });
  m.customProgramCacheKey = () => `lit-${floor}-${fade}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uHeight: U.height, uLightMap: U.lightMap, uNoise: U.noise, uPaint: U.paint, uFigA: U.figA, uFigB: U.figB, uPool: U.pool, uLightGain: U.lightGain, uRainK: U.rainK, uInk: U.ink, uGlow: U.glow, uWetQ: U.wetQ, uTime: U.time, uCamP: U.cam, uSkyPaint: U.skyPaint, uHigh: U.high, uMoonDir: U.moonDir, ...litPaintUniforms(U) });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', 'attribute float aSkin;varying float vSkin;varying vec3 vWPos,vWN;\n#include <common>')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos=(modelMatrix*vec4(transformed,1.)).xyz;vWN=normal;vSkin=aSkin;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `varying float vSkin;varying vec3 vWPos,vWN;uniform sampler2D uLightMap,uNoise,uHeight;uniform mediump sampler2DArray uPaint;uniform vec4 uFigA,uFigB;uniform vec3 uPool;uniform float uLightGain,uRainK,uInk,uWetQ,uTime;uniform highp sampler3D uGlow;uniform vec3 uCamP;${WET_HIGH_UNIFORMS}${WET_GLSL}${LIT_PAINT_HEAD}\n#include <common>`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 wn=normalize(vWN);
        vec3 an=abs(wn);
        vec3 nz=texture2D(uNoise,(vWPos.xz+vWPos.yy*vec2(.73,.37))/11.).rgb;
        float hatch=1.;
        float gloss=0.;
        float gleamMask=.35;
        if(vSkin>6.5){
          gloss=1.;
          diffuseColor.rgb*=.8+.3*nz.g;
        } else if(vSkin>.5){
          float skin=floor(vSkin+.5);
          vec2 pu;
          if(abs(skin-3.)<.5)pu=(an.x>an.z?vWPos.zx:vWPos.xz)/2.1;
          else if(an.y>.7)pu=vWPos.xz/2.6;
          else pu=vec2(an.x>an.z?vWPos.z:vWPos.x,vWPos.y)/(abs(skin-2.)<.5?1.5:abs(skin-6.)<.5?1.8:3.6);
          vec4 pt=texture(uPaint,vec3(pu,skin-1.));
          diffuseColor.rgb*=pt.rgb*(.9+.2*nz.g);
          hatch=pt.a;
          gleamMask=dot(pt.rgb,vec3(.33));
        } else {
          diffuseColor.rgb*=${floor ? 'mix(vec3(.74,.72,.8),vec3(1.12,1.06,.98),smoothstep(.25,.75,nz.g*.7+nz.r*.3))' : '.78+.44*nz.g+.2*(nz.b-.5)'};
        }
        ${floor ? `
        vec2 bw=vWPos.xz/vec2(.62,3.1);
        float rowI=floor(bw.x);
        bw.y+=fract(rowI*.37)*2.;
        vec2 fb=fract(bw);
        vec2 aa=max(fwidth(bw),vec2(.001));
        float seam=smoothstep(.03-aa.x,.03+aa.x,min(fb.x,1.-fb.x))*smoothstep(.006-aa.y,.006+aa.y,min(fb.y,1.-fb.y));
        float far=clamp(1.2-max(aa.x,aa.y*4.)*2.2,0.,1.);
        float tone=fract(sin(dot(floor(bw),vec2(12.9,78.2)))*43758.5);
        diffuseColor.rgb*=mix(1.,(.84+.3*tone)*(.5+.5*seam),far);` : ''}
        ${LIT_PAINT_COLOR}
      `)
      .replace('#include <opaque_fragment>', `
        // Every surface is lit by what's actually glowing near it: the emitter volume the
        // world bakes once. It's what gives the whole city the street's pools of light.
        vec3 V=normalize(uCamP-vWPos);
        float wetZone=1.-smoothstep(94.,102.,vWPos.y);
        if(uWetQ>.5){
          vec3 near=glowAt(vWPos+wn*1.3);
          outgoingLight+=(diffuseColor.rgb+.04)*near*${floor ? '1.5' : '1.9'};
          ${floor ? '' : `// What faces down catches the light coming off the floors and the air around it.
          if(wn.y<-.15)outgoingLight+=(diffuseColor.rgb*3.+.05)*(near*2.2+fogColor*.42);`}
        }
        ${floor ? `
        // Floors. Open to the rain: dark boards, standing water with rings, sky and lamps in
        // them. Under a roof: old polish that still holds the lanterns.
        {
          float roofY=texture2D(uHeight,vWPos.xz/250.+.5).r;
          float open=step(roofY,vWPos.y+.45)*wetZone;
          vec2 fw2=vWPos.xz;
          vec2 warp=(texture2D(uNoise,fw2/19.).gb-.5)*3.;
          float field=texture2D(uNoise,(fw2+warp)/23.).r*.84+texture2D(uNoise,(fw2-warp.yx)/9.).g*.16;
          float fw=max(fwidth(field),.0015);
          float puddle=smoothstep(.56-fw,.56+fw*1.5,field)*open;
          float damp=smoothstep(.42,.56,field)*open;
          vec3 rg=vec3(0.);
          if(uWetQ>1.5&&puddle>.01&&uRainK>.01){
            vec3 r1=wetRings(fw2,1.35,.62,0.);
            vec3 r2=wetRings(fw2+vec2(.37,.71),2.3,.41,9.);
            rg=(r1+r2*.8)*uRainK;
          }
          vec3 N=normalize(vec3(rg.x*puddle*.12,1.,rg.y*puddle*.12));
          vec3 R=reflect(-V,N);
          float cosT=clamp(V.y,0.,1.);
          float wet=mix(mix(.34,.72,open)+damp*.2,1.,puddle)*mix(.45,1.,seam);
          float F0=mix(.05,.62,puddle);
          float F=F0+(1.-F0)*pow(1.-cosT,mix(3.4,2.4,puddle));
          float j=ign(gl_FragCoord.xy);
          vec3 lamps=uWetQ>.5?glowRefl(vWPos,R,j)*mix(2.2,3.,open)*pDash:vec3(0.);
          // The brighter the air, the more it would wash a floor out. Keep the floors dark.
          // Water sees the sky: the air's own color low down, deep and cool straight up.
          vec3 sky=mix(fogColor,fogColor*vec3(.3,.32,.5),smoothstep(.05,.6,R.y))*mix(.2,mix(.34,.6,puddle),open);
          // Wet wood goes dark; a puddle darker still.
          outgoingLight*=mix(mix(.36,.27,open),.14,puddle);
          outgoingLight=mix(outgoingLight,sky+lamps,F*wet);
          outgoingLight+=lamps*wet*mix(.9,.3,open)+lamps*puddle*.35;
          outgoingLight+=max(rg.z,0.)*puddle*(fogColor*.5+lamps);
          // A thin ink line where water meets board.
          outgoingLight*=mix(1.,.72+.28*smoothstep(0.,fw*2.5,abs(field-.56)),open*far);
        }` : `
        if(wn.y>.25&&wetZone>.001){
          // Roof tiles and anything else facing up: rain on it, the air shining off it low.
          float roofY=texture2D(uHeight,vWPos.xz/250.+.5).r;
          float open=step(roofY,vWPos.y+.45)*wetZone;
          float dull=smoothstep(.42,.62,nz.r);
          float fr=pow(1.-clamp(dot(V,wn),0.,1.),3.);
          vec3 lamps=uWetQ>.5?glowRefl(vWPos,reflect(-V,wn),ign(gl_FragCoord.xy))*1.7*pDash:vec3(0.);
          outgoingLight*=mix(.7,1.-(.2+.28*dull),open);
          // Tiles under the eave above still run with water, so they keep most of the shine.
          float sheen=max(open,step(2.5,vSkin)*step(vSkin,3.5)*.65*wetZone);
          outgoingLight+=(fogColor*(1.1+texture2D(uLightMap,vWPos.xz/250.+.5).rgb*2.)+lamps)*fr*sheen*(.2+.6*dull)*(.45+1.2*gleamMask);
          outgoingLight+=lamps*sheen*(.12+.3*gleamMask)+(fogColor*.5+lamps*1.6)*sheen*gleamMask*gleamMask*gleamMask*(.5+fr*2.);
        } else if(an.y<.4&&wetZone>.001){
          // Walls run with water: dark streaks, and bright beads sliding down them.
          vec2 su=vec2((an.x>an.z?vWPos.z:vWPos.x)*.31,vWPos.y*.014);
          float st=texture2D(uNoise,su).b;
          float streak=smoothstep(.58,.82,st);
          outgoingLight*=1.-streak*.26*wetZone;
          if(uWetQ>.5){
            float bead=texture2D(uNoise,vec2(su.x*3.1,vWPos.y*.03+uTime*.07)).g;
            bead=smoothstep(.74,.8,bead)*streak;
            vec3 back=glowAt(vWPos+wn*1.6);
            outgoingLight+=(fogColor*.16+back*2.2)*bead*wetZone;
            outgoingLight+=back*pow(1.-clamp(dot(V,wn),0.,1.),2.)*(.5+streak*.8)*.5*pDash;
            // A sign's color on the wall beside it: strokes of it, standing on the ridges of the paint.
            // Capped: right against a lamp the glow volume runs far past 1, and that would bloom.
            outgoingLight+=min(back*1.5,vec3(.62))*smoothstep(.5,.72,pStroke.r+(pStroke.g-.5)*.7)*wetZone;
          }
        }
        if(gloss>.5&&uWetQ>.5){
          // Lacquer, glass and wet pipe: a hard highlight and whatever the lamps put in it.
          vec3 Rg=reflect(-V,wn);
          float fg=pow(1.-clamp(dot(V,wn),0.,1.),2.5);
          outgoingLight+=(glowRefl(vWPos,Rg,.5)*1.8+fogColor*.5)*(.12+.8*fg);
        }`}
        ${fade ? `
        // Props never get between you and the climber: they dissolve near a figure and the camera.
        {
          float fj=ign(gl_FragCoord.xy);
          vec3 da2=vWPos-uFigA.xyz;vec3 db2=vWPos-uFigB.xyz;
          float dA=length(vec3(da2.x,(da2.y-.9)*.7,da2.z));
          float dB=length(vec3(db2.x,(db2.y-.9)*.7,db2.z));
          float dC=length(vWPos-uCamP);
          float k=max(max(uFigA.w*(1.-smoothstep(.75,1.5,dA)),uFigB.w*(1.-smoothstep(.75,1.5,dB))),1.-smoothstep(1.2,3.2,dC));
          if(fj<k)discard;
        }` : ''}
        ${wetHighChunk(floor)}
        if(vWPos.y<48.){
          // Sampled a little out from the surface, so a wall gets the light in front of it.
          vec3 sl=texture2D(uLightMap,(vWPos.xz+wn.xz*2.2)/250.+.5).rgb;
          float fall=exp(-max(vWPos.y,0.)/9.);
          vec3 sl2=sl*sl*uLightGain*fall;
          // What a sign throws on a wall lands a stroke at a time.
          sl2*=mix(1.,smoothstep(.3,.66,pStroke.r)*1.6,pAmt*.7);
          outgoingLight+=diffuseColor.rgb*sl2*.56;
          // Rain has the walls wet, so what lands on them runs in long streaks.
          if(an.y<.4){
            float st=texture2D(uNoise,vec2((vWPos.x+vWPos.z)*.31,vWPos.y*.016)).b;
            outgoingLight+=sl2*smoothstep(.55,.85,st)*.13*uRainK;
          }
        }
        ${floor ? `
        vec3 da=vWPos-uFigA.xyz; vec3 db=vWPos-uFigB.xyz;
        float pa=uFigA.w*exp(-dot(da.xz,da.xz)/14.)*step(abs(da.y),1.2);
        float pb=uFigB.w*exp(-dot(db.xz,db.xz)/14.)*step(abs(db.y),1.2);
        outgoingLight+=diffuseColor.rgb*uPool*(pa+pb);` : `
        // Ink: nib hatching in the half-light, halftone dots where it falls to shadow.
        if(uInk>.001){
          float lum=dot(outgoingLight,vec3(.3,.59,.11));
          float band=smoothstep(.012,.04,lum)*(1.-smoothstep(.1,.26,lum));
          outgoingLight*=1.-(1.-hatch)*band*.34*uInk*(1.-pAmt*.75);
          vec2 q=mat2(.7071,-.7071,.7071,.7071)*gl_FragCoord.xy/5.5;
          vec2 fq=fract(q)-.5;
          float dotR=(1.-smoothstep(.015,.11,lum))*.62;
          float inkDot=1.-smoothstep(dotR-.09,dotR+.09,length(fq));
          outgoingLight*=1.-inkDot*.42*uInk*step(.003,lum)*(1.-pAmt*.8);
        }`}
        ${LIT_PAINT_GRADE}
        #include <opaque_fragment>`)
      .replace('#include <fog_fragment>', LIT_PAINT_FOG);
  };
  return m;
}

// Light as very bright paint. The colors in the batches stay as hot as they were, because the
// light on walls and water is made from them. What the eye sees is the same hue at about full
// value in a thick loaded stroke, with its ridges catching light, so it barely blooms. nS is the
// stroke tile at this spot. The mirror keeps the hot color: water holds it in its own dashes.
const NEON_PAINT = `
  diffuseColor.rgb=max(diffuseColor.rgb,vec3(0.)); // the flicker can take a color below nothing
  float nM=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b));
  vec3 nH=diffuseColor.rgb/max(nM,.001);
  float nHot=smoothstep(1.05,2.5,nM);
  vec3 nC=nH*min(nM,1.+.26*nHot)*(.64+.62*nS.r+.95*(nS.g-.5));
  nC*=mix(vec3(.88,.98,1.1),vec3(1.1,1.,.9),nS.b);
  nC=mix(nC,nH*.5+vec3(.56,.54,.48),nHot*smoothstep(.56,.7,nS.g)*.5);
  diffuseColor.rgb=nC;`;

// Unlit vertex color, with a slow pendulum in the vertex shader. The aux attribute
// is (swing metres, phase) in sway mode and (flicker, phase) in neon mode.
function animatedBasic(U, mode, { side = THREE.DoubleSide, fog = true, mirror = false } = {}) {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side, fog });
  m.customProgramCacheKey = () => `anim-${mode}${mirror ? '-mirror' : ''}`;
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = U.time;
    s.vertexShader = s.vertexShader.replace('#include <common>', 'attribute vec2 aAux;uniform float uTime;\n#include <common>');
    if (mode === 'neon') {
      // Lit windows are paper over a lattice, not a flat color.
      s.uniforms.uPaint = U.paint;
      s.uniforms.uCamP = U.cam;
      s.uniforms.uStrokes = U.strokes;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', 'attribute float aSkin;varying float vSkin;varying vec3 vPW;varying vec3 vWN;\n#include <common>')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkin=aSkin;vPW=position;vWN=normal;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', 'varying float vSkin;varying vec3 vPW;varying vec3 vWN;uniform vec3 uCamP;uniform mediump sampler2DArray uPaint,uStrokes;\n#include <common>')
        .replace('#include <color_fragment>', `#include <color_fragment>
          if(vSkin>4.5){vec2 pu=vec2(abs(vWN.x)>abs(vWN.z)?vPW.z:vPW.x,vPW.y)/1.5;diffuseColor.rgb*=texture(uPaint,vec3(pu,4.)).rgb;}
          // Light is laid on with a brush too: signs and shop fronts in strokes of their own color.
          ${mirror ? '' : `{vec3 nS=texture(uStrokes,vec3(vec2(abs(vWN.x)>abs(vWN.z)?vPW.z:vPW.x,vPW.y)/1.9,0.)).rgb;diffuseColor.rgb=max(diffuseColor.rgb,vec3(0.));float nL=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b));if(nL<1.)diffuseColor.rgb*=pow(max(nL,.001),-.42);${NEON_PAINT}}`}
          // A sign right against the lens dissolves, so it never fills the screen.
          float neD=distance(vPW,uCamP);
          if(neD<3.&&fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>smoothstep(1.,3.,neD))discard;`);
    }
    if (mode === 'sway') {
      s.uniforms.uCamP = U.cam;
      s.uniforms.uStrokes = U.strokes;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', 'varying vec3 vSW;\n#include <common>')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.x+=aAux.x*sin(uTime*.8+aAux.y);
        transformed.z+=aAux.x*.7*cos(uTime*.57+aAux.y*1.3);
        vSW=transformed;`);
      // A lantern swinging past the lens dissolves, so it never blocks the view.
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', 'varying vec3 vSW;uniform vec3 uCamP;uniform mediump sampler2DArray uStrokes;\n#include <common>')
        .replace('#include <color_fragment>', `#include <color_fragment>
          // Banners, washing and lanterns are painted too, in strokes that run with the cloth's hang.
          ${mirror ? '' : `{vec3 nS=texture(uStrokes,vec3(vec2(vSW.x+vSW.z,vSW.y)/2.2,0.)).rgb;${NEON_PAINT}}`}
          float swD=distance(vSW,uCamP);
          if(swD<3.6&&fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>smoothstep(1.4,3.6,swD))discard;`);
    } else {
      s.vertexShader = s.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
        float fk=fract(sin(floor(uTime*11.+aAux.y)*12.9898)*43758.5453);
        vColor.rgb*=1.-aAux.x*step(.9,fk);`);
    }
  };
  return m;
}

function silhouetteMaterial(U, tint) {
  return new THREE.ShaderMaterial({
    uniforms: { uTint: { value: tint }, uFog: U.fogColor, uLow: U.fadeLow, uHigh: U.fadeHigh, ...SILHOUETTE_UNIFORMS(U) },
    fog: false,
    vertexShader: 'varying float vY;varying vec3 vPP;void main(){vec4 w=modelMatrix*vec4(position,1.);vY=w.y;vPP=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `uniform vec3 uTint,uFog;uniform float uLow,uHigh;varying float vY;varying vec3 vPP;${SILHOUETTE_HEAD}void main(){gl_FragColor=vec4(mix(uFog,uTint,smoothstep(uLow,uHigh,vY)),1.);${silhouetteChunk('34.')}}`,
  });
}

// The wet street. Standing water with real edges sits in the low spots and collects
// under the drip lines, and mirrors a low-res render of the lights; the wet stone around
// it only smears them. Rain rings its surface. Under a roof the stone is dry.
function streetMaterial(U) {
  return new THREE.ShaderMaterial({
    uniforms: { tRefl: U.refl, tWet: U.noise, tLight: U.lightMap, tCover: U.cover, uRes: U.res, uCam: U.cam, uAmbient: U.ambient, uFogColor: U.fogColor, uFogNear: U.fogNear, uFogFar: U.fogFar, uTime: U.time, uFigA: U.figA, uFigB: U.figB, uPool: U.pool, uLightGain: U.lightGain, uRainK: U.rainK, uReflK: U.reflK, tDash: U.dash, uDashK: U.dashK, uPCool: U.pNowCool, uPWarm: U.pNowWarm, tSheet: U.sheet, tMood: U.mood },
    fog: false,
    vertexShader: 'varying vec3 vW;void main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `
      uniform mediump sampler2DArray tSheet;uniform mediump sampler3D tMood;
      uniform sampler2D tRefl,tWet,tLight,tCover,tDash;uniform vec2 uRes;uniform vec3 uCam,uAmbient,uFogColor,uPool,uPCool,uPWarm;uniform float uFogNear,uFogFar,uTime,uLightGain,uRainK,uReflK,uDashK;uniform vec4 uFigA,uFigB;
      varying vec3 vW;
      uniform mat4 projectionMatrix;
      float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(fract(sin(i*127.1)*43758.5),fract(sin((i+1.)*127.1)*43758.5),f);}
      // The wet ground's paint. A dash is one loaded stroke: fixed to the ground, one color from
      // start to end, that color taken from the single place in the mirror above its middle, or
      // somewhere further up the same column. So a lamp comes down the water as a broken stack of
      // thick marks, and the gaps between them stay dark. As dashes get far away they double in
      // size, which keeps them about the same size on screen. Only their weights follow the eye.
      vec3 dashC=vec3(0.);float dashA=0.;float dashWarp=0.;float dashHold=0.;
      void dashLay(vec2 q,float across,float k,float wgt){
        float row=.115*pow(2.,k),len=.3*pow(2.,k*.5);
        vec2 c=q/vec2(len,row);
        c.y+=dashWarp;
        float ry=floor(c.y);
        float off=h(vec2(ry,k+across*7.))*7.;
        c.x+=off;
        vec2 id=floor(c);
        float r1=h(id+k*3.1+across),r2=h(id.yx+k*5.7+1.3),r3=h(id+r1*9.);
        if(r1>.9)return;
        vec2 f=fract(c)*2.-1.;
        f.x=f.x/(.6+.4*r3)+(r2-.5)*.3;
        float vv=f.y+f.x*(r2-.5)*.9+(r3-.5)*.5;
        float b=n1(vv*4.5+r2*91.)*.7+n1(vv*11.+r3*37.)*.3;
        float ex=abs(f.x)*(.86+.3*b);
        float m=1.-smoothstep(.56,.84,sqrt(vv*vv+ex*ex*ex*ex)+(b-.5)*.3);
        if(m<.01)return;
        vec2 cen=vec2(id.x+.5-off,id.y+.5-dashWarp)*vec2(len,row);
        if(mod(across,2.)>.5)cen=cen.yx;
        vec4 cp=projectionMatrix*viewMatrix*vec4(cen.x,0.,cen.y,1.);
        vec3 sl=texture2D(tLight,cen/250.+.5).rgb;
        vec3 cr=sl*sl*uLightGain*.45;
        // Two looks up the column, so a bright thing fades through a dash instead of popping in it.
        if(uReflK>.5&&cp.w>.3){
          vec2 cu=cp.xy/cp.w*.5+.5+vec2((r2-.5)*.01,r3*r3*.16);
          cr+=(texture2D(tRefl,cu).rgb+texture2D(tRefl,cu+vec2(0.,.022)).rgb)*.5;
        }
        // Seen across the street the water would hold pale wall and sky, a dab at a time. Neon it keeps.
        float cHi=max(cr.r,max(cr.g,cr.b));
        cr*=1.-dashHold*(1.-smoothstep(.45,.85,(cHi-min(cr.r,min(cr.g,cr.b)))/(cHi+.01)));
        // A dark mark on dark water disappears: the paint goes on thick where there's light to show.
        float l=dot(cr,vec3(.3,.59,.11));
        m*=.12+.88*smoothstep(.012,.17,l);
        float shade=1.+.5*vv*(r2>.5?1.:-1.)+(b-.5)*1.05;
        dashC+=cr*mix(uPCool,uPWarm,r1/.9)*shade*m*wgt;
        dashA+=m*wgt;
      }
      float dashSize=0.;
      void dashes(vec2 q,float across,float wgt,float grad){
        float K=log2(grad/.115+.0001)+dashSize;
        wgt*=1.-smoothstep(6.5,7.5,K);
        if(wgt<.01)return;
        K=clamp(K,-2.,7.);
        float k0=floor(K),t=smoothstep(.2,.8,K-k0);
        if(t<.99){dashLay(q,across,k0,wgt*(1.-t));dashLay(q+vec2(.37,.5)*pow(2.,k0)*.115,across+2.,k0,wgt*(1.-t)*.8);}
        if(t>.01){dashLay(q,across,k0+1.,wgt*t);dashLay(q+vec2(.37,.5)*pow(2.,k0+1.)*.115,across+2.,k0+1.,wgt*t*.8);}
      }
      // One layer of raindrop rings. xy is the push on the mirror, z the crest's height.
      vec3 rings(vec2 w,float scale,float rate,float seed){
        vec2 c=w/scale;vec2 id=floor(c);vec2 f=fract(c)-.5;
        float r=h(id+seed);float a=fract(uTime*rate*(.7+.6*r)+r*7.);
        vec2 d=f-(vec2(r,h(id+seed+3.))-.5)*.36;float l=length(d);
        float front=a*.32;
        float wave=sin((l-front)*70.)*(1.-smoothstep(0.,.07,abs(l-front)))*(1.-a)*(1.-a);
        return vec3(l>.001?d/l:vec2(0.),1.)*wave;
      }
      void main(){
        vec3 V=uCam-vW;float dist=length(V);V/=dist;
        vec2 w=vW.xz;
        vec2 cuv=w/250.+.5;
        // Measured here, before any branch: how many metres one pixel covers, each way.
        float gradX=length(vec2(dFdx(w.x),dFdy(w.x))),gradZ=length(vec2(dFdx(w.y),dFdy(w.y)));
        float inside=step(abs(w.x),124.)*step(abs(w.y),124.);
        vec2 cov=texture2D(tCover,cuv).rg*inside;
        float exposed=1.-smoothstep(.3,.7,cov.r);

        // Paving. The approach to the spire is laid in long flagstones.
        float path=smoothstep(5.6,5.1,abs(w.x))*step(26.,w.y);
        vec2 sz=mix(vec2(1.9,1.1),vec2(3.4,1.7),path);
        vec2 g=w/sz;
        g.x+=step(1.,mod(floor(g.y),2.))*.5;
        vec2 f=fract(g);
        vec2 aa=max(fwidth(g),vec2(.001));
        float seam=smoothstep(.012-aa.x,.012+aa.x,min(f.x,1.-f.x))*smoothstep(.02-aa.y,.02+aa.y,min(f.y,1.-f.y));
        float far=clamp(1.-max(aa.x,aa.y)*2.5,0.,1.);
        seam=mix(1.,seam,far);
        float stone=h(floor(g));
        float tone=mix(1.,.72+.56*stone,far);

        // Puddles: wide pools broken by finer ones, warped so nothing looks like noise.
        vec3 nz=texture2D(tWet,w/46.).rgb;
        vec3 fine=texture2D(tWet,w/7.).rgb;
        vec2 warp=(texture2D(tWet,w/37.).gb-.5)*5.;
        float big=texture2D(tWet,(w+warp)/41.).r;
        float mid=texture2D(tWet,(w-warp.yx)/19.).g;
        float field=big*.68+mid*.32+(fine.b-.5)*.025+(1.-seam)*.03+(stone-.5)*.03*far;
        // Water collects along the line where the eaves drop it.
        float drip=smoothstep(.04,.34,cov.g)*exposed;
        field+=drip*.14;
        float fw=max(fwidth(field),.0015);
        // Under a roof the water has only run in: fewer, separate pools with dark stone between them.
        float puddleAt=mix(.53,.47,exposed);
        float puddle=smoothstep(puddleAt-fw,puddleAt+fw*1.5,field);
        float damp=smoothstep(puddleAt-.11,puddleAt,field)*mix(.5,1.,exposed);
        // A thin dark line where water meets stone, the way you'd ink it.
        float rim=smoothstep(.0,fw*2.5,abs(field-puddleAt))*.45+.55;
        rim=mix(1.,rim,far);

        // Rings on the water, fainter pocks on wet stone, thick along the drip line.
        vec3 r1=rings(w,1.35,.62,0.);
        vec3 r2=rings(w+vec2(.37,.71),2.3,.41,9.);
        vec3 r3=rings(w+vec2(.11,.53),.8,.8,17.);
        vec3 rg=(r1+r2*.8+r3*.5)*uRainK*far*exposed;
        // The surface is never quite still: a slow breath of wind across the pools.
        vec2 wind=(texture2D(tWet,w/9.+uTime*vec2(.012,.019)).gb-.5)*.012*(.25+uRainK);
        vec2 ripple=rg.xy*mix(.006,.024,puddle)+wind*puddle;

        // Fresnel, stylised: near your feet stone, far away a mirror. Puddles reflect
        // even looking straight down, or they wouldn't read as water from the eaves.
        float cosT=clamp(V.y,0.,1.);
        float F0=mix(.035,.3,puddle);
        float F=F0+(1.-F0)*pow(1.-cosT,mix(3.6,2.4,puddle));
        float wet=mix(mix(.2,.5,exposed)+damp*.22,1.,puddle)*mix(.55,1.,seam);

        // Sample the mirror, smeared toward the viewer. Wetter means sharper.
        vec2 uv=gl_FragCoord.xy/uRes;
        float smear=mix(.1,.008,puddle);
        vec2 jit=(fine.rg-.5)*vec2(mix(.012,.001,puddle),mix(.03,.002,puddle));
        uv+=jit+ripple;
        float dy=h(gl_FragCoord.xy*.13)*mix(.18,.02,puddle);
        // A painter's wet ground: what the water holds, broken into short strokes laid across
        // the view. The dashes are fixed to the ground; only the choice of set follows your eye.
        vec3 dsh=texture2D(tDash,w/6.).rgb;
        float acrossZ=smoothstep(.36,.64,abs(V.x)/(abs(V.x)+abs(V.z)+.001));
        float dv=mix(dsh.r,dsh.b,acrossZ);
        float dk=uDashK*far*mix(.82,1.,puddle);
        uv.y+=(dv-.5)*.055*dk;
        vec3 r=texture2D(tRefl,uv+vec2(0.,smear*(dy-.1))).rgb*.6;
        r+=texture2D(tRefl,uv+vec2(0.,smear*(dy+.38))).rgb*.4;
        r*=uReflK;
        r*=mix(1.,smoothstep(.34,.7,dv)*1.95,dk);
        // Over what the water holds, the thick marks that break it up. Dry stone doesn't get them.
        if(uDashK>.01){
          float setB=smoothstep(.42,.58,abs(V.x)/(abs(V.x)+abs(V.z)+.001));
          float px=9.5*uRes.y/768.;
          dashWarp=(nz.b-.5)*3.;
          // Looking across the street, not along it: no even field of one-size dabs. They grow and
          // shrink by a slow noise fixed to the ground, and gather around the water, with big
          // masses of dark wet stone between. Along the street this is all off, and it's untouched.
          float across=smoothstep(.45,.8,abs(V.x)/(abs(V.x)+abs(V.z)+.001))*smoothstep(26.,40.,w.y);
          dashHold=across*.92;
          dashSize=(big-.5)*across*5.;
          if(setB<.99)dashes(w,0.,1.-setB,gradZ*px);
          if(setB>.01)dashes(w.yx,1.,setB,gradX*px);
          // Polished stone under a roof holds them too, fainter.
          float dashWet=mix(.72,1.,exposed);
          dashWet*=mix(1.,smoothstep(.4,.54,field),across);
          dashC*=dashWet;
          dashA*=dashWet;
          r=r*(1.-min(dashA,1.))*mix(.55,.9,puddle)*(1.-across*.45)+dashC*1.35;
        }
        // Ring crests catch whatever the water is reflecting.
        r*=1.+abs(rg.z)*mix(.25,1.5,puddle);

        vec3 alb=vec3(.05,.056,.074)*tone*(.7+.6*nz.g)*(.45+.55*seam)*mix(1.,1.5,path);
        alb=mix(alb*mix(1.75,1.,exposed),alb*.62,damp);
        alb*=mix(.8,.5,puddle);
        // The stone itself is laid in strokes, a little warm, a little cool.
        alb*=1.+uDashK*far*((dsh.g-.5)*1.7+(dsh.r-.5)*.5);
        alb*=mix(vec3(1.),mix(uPCool,uPWarm,dsh.b),uDashK*.8);
        // Then the big strokes of the world, so no stretch of stone matches another.
        vec3 wP=vW;
        vec4 sSh=texture(tSheet,${SHEET_UP_UV('wP', '2.')});
        alb*=1.+((sSh.r-.5)*1.5+(sSh.g-.5)*.9);
        alb*=mix(vec3(1.),mix(uPCool,uPWarm,sSh.b),.6);

        vec3 sl=texture2D(tLight,cuv).rgb;
        vec3 col=alb*(uAmbient+sl*sl*uLightGain*1.6);
        // Contact shadow and a soft pool for the climbers.
        vec2 da=w-uFigA.xz;vec2 db=w-uFigB.xz;
        float pa=uFigA.w*step(uFigA.y,1.)*dot(da,da);
        float pb=uFigB.w*step(uFigB.y,1.)*dot(db,db);
        float contact=1.;
        if(uFigA.w>0.&&uFigA.y<1.)contact*=1.-.7*exp(-pa/.7);
        if(uFigB.w>0.&&uFigB.y<1.)contact*=1.-.7*exp(-pb/.7);
        float rW=F*wet*(.25+.75*uReflK);
        vec3 rL=r*rW;
        col*=1.-rW;
        // Paint isn't a mirror: near your feet, where the water shows nothing, the marks still do.
        col+=dashC*(1.-F*wet)*.16*uDashK;
        // Each ring also catches the sky, so it shows even over a dark reflection.
        col+=max(rg.z,0.)*mix(.1*exposed,1.,puddle)*(uFogColor*.34+r*.5);
        col+=alb*uPool*((uFigA.w>0.&&uFigA.y<1.?exp(-pa/16.):0.)+(uFigB.w>0.&&uFigB.y<1.?exp(-pb/16.):0.));
        col*=contact*rim;
        // The foot of every wall sinks into shadow.
        col*=1.-smoothstep(.18,.8,cov.g)*.4;
        // The place: its color, a stroke at a time, and its pools and dark masses.
        vec3 mP=vW+vec3(0.,1.6,0.)+(sSh.rgb-.5)*5.;
        vec4 mood=texture(tMood,${MOOD_UV('mP')});
        vec3 mT=mood.rgb*2.;
        float mV=mood.a*2.-1.;
        col*=mix(vec3(1.),mT,clamp(.8+(sSh.r-.5)*1.1+(sSh.b-.5)*.4,0.,1.));
        col=mV>0.?col+mT*mV*(alb*1.6+.03)*(.5+sSh.r*.8):col*(1.+mV*.86);
        // What the water holds isn't light on the stone: a place only tints it, and a dark mass barely dims it.
        // Where a lamp's pool lies on the water, the water takes its color and more of its light.
        float mL=smoothstep(.02,.45,mV);
        col+=rL*contact*rim*mix(vec3(1.),mT,.3+.6*mL)*(1.+min(mV,0.)*.3+mL*.9);
        float fog=smoothstep(uFogNear,uFogFar,dist);
        gl_FragColor=vec4(mix(col,uFogColor*mix(vec3(1.),mT,.55),fog),1.);
      }`,
  });
}

export function buildWorld(level) {
  SPOTS = { signs: [], lamps: [], beams: [], banks: [] };
  SPILL = new Batch();
  const group = new THREE.Group();
  const U = {
    time: { value: 0 },
    fogColor: { value: new THREE.Color() },
    fogNear: { value: 10 },
    fogFar: { value: 100 },
    fadeLow: { value: 0 },
    fadeHigh: { value: 100 },
    cam: { value: new THREE.Vector3() },
    ambient: { value: new THREE.Color(0x223344) },
    res: { value: new THREE.Vector2(1, 1) },
    figA: { value: new THREE.Vector4() },
    figB: { value: new THREE.Vector4() },
    pool: { value: new THREE.Color(0xffc090) },
    lightGain: { value: 2.2 },
    noise: { value: makeNoiseTexture(256) },
    paint: { value: makePaint() },
    lightMap: { value: null },
    refl: { value: null },
    reflK: { value: 1 },
    height: { value: null },
    cover: { value: null },
    rainK: { value: 1 },
    ink: { value: 1 },
    glow: { value: null },
    wetQ: { value: 2 },
    open: { value: 0 },
    hole: { value: -1000 },
    cloudL: { value: new THREE.Color(0xffffff) },
    cloudM: { value: new THREE.Color(0xcccccc) },
    cloudD: { value: new THREE.Color(0x888888) },
    horizon: { value: new THREE.Color(0xffffff) },
    seaAlpha: { value: 1 },
    high: { value: 0 },
    ...skyUniforms(),
    ...paintUniforms(),
  };

  const solid = new Batch();
  const floors = new Batch();
  const neon = new Batch(true);
  const swing = new Batch(true);
  const lines = new Batch();
  const mirror = new Batch();
  const far = [new Batch(), new Batch(), new Batch(), new Batch()];
  const skyGlow = new Batch();
  const lights = [];
  const steamAt = [];
  SPOTS.steam = steamAt;
  const figures = [];

  const pool = (x, z, r, color, i) => lights.push({ x, z, r, color, i });
  const lantern = (x, y, z, r, color = 0xffa040, o = {}) => chochin(swing, x, y, z, r, color, o);
  const bell = (x, y, z) => lantern(x, y - 0.75, z, 0.26, 0xffb060, { drop: 0.25, k: 0.1, glowK: 2.4, n: 6 });

  // A landing surface: board-lined top with a clear lit edge.
  const floorColor = (y) => {
    if (y < 40) return C(0x9c8c80);
    if (y < 104) return C(0xa58a72);
    return C(0xb4b2bc);
  };
  const walkable = (b, tint = null) => {
    const y = b.maxY + 0.012;
    const c = tint ?? floorColor(y);
    const a = [b.minX, y, b.maxZ];
    const d = [b.maxX, y, b.maxZ];
    const e = [b.maxX, y, b.minZ];
    const f = [b.minX, y, b.minZ];
    floors.quad(a, d, e, f, c);
    // The lit edge: never saturated, always the lightest line near your feet.
    const lip = C(0xffe6c4, 1.05);
    const w = 0.13;
    const L = y + 0.012;
    neon.quad([b.minX, L, b.maxZ], [b.maxX, L, b.maxZ], [b.maxX, L, b.maxZ - w], [b.minX, L, b.maxZ - w], lip);
    neon.quad([b.minX, L, b.minZ + w], [b.maxX, L, b.minZ + w], [b.maxX, L, b.minZ], [b.minX, L, b.minZ], lip);
    neon.quad([b.minX, L, b.maxZ], [b.minX + w, L, b.maxZ], [b.minX + w, L, b.minZ], [b.minX, L, b.minZ], lip);
    neon.quad([b.maxX - w, L, b.maxZ], [b.maxX, L, b.maxZ], [b.maxX, L, b.minZ], [b.maxX - w, L, b.minZ], lip);
  };

  // A low tile curb with a post rhythm. Knee height or less: the roof past it is walkable,
  // and a real railing here would be something you walk straight through.
  const railing = (cx, y, cz, half, step = 2.6) => {
    solid.skin = SKIN.WOOD;
    for (let s = 0; s < 4; s++) {
      const { nx, nz, ux, uz, L, D } = sideFrame(s, half, half);
      const n = Math.round((2 * L) / step);
      for (let i = 0; i <= n; i++) {
        const al = -L + (i * 2 * L) / n;
        if (Math.abs(al) < 2.8) continue;
        const px = cx + ux * al + nx * (D - 0.32);
        const pz = cz + uz * al + nz * (D - 0.32);
        solid.box(px, y + 0.11, pz, 0.14, 0.22, 0.14, PAL.rail, PAL.lacquer);
      }
      for (const dirn of [-1, 1]) {
        const a0 = dirn * 2.8;
        const a1 = dirn * L;
        const q0 = [cx + ux * a0 + nx * (D - 0.32), y + 0.2, cz + uz * a0 + nz * (D - 0.32)];
        const q1 = [cx + ux * a1 + nx * (D - 0.32), y + 0.2, cz + uz * a1 + nz * (D - 0.32)];
        solid.beam(q0, q1, 0.1, 0.1, PAL.lacquer);
      }
    }
    solid.skin = SKIN.NONE;
  };

  // ---- the spire ----
  const litBays = new Map();
  for (let i = 0; i < TIERS; i++) {
    const y = i * TIER_H;
    const h = tierHalf(i);
    const bh = bodyHalf(i);
    if (i < TIERS - 1) {
      // The wall under the frame, a little darker than the plaster.
      solid.box(0, y + (TIER_H - 1) / 2, 0, bh * 2, TIER_H - 1, bh * 2, PAL.timber, PAL.under);
      facade(solid, neon, 0, y, y + TIER_H - 1, 0, bh, bh, { bay: 3.4, glowChance: i < 5 ? 0.3 : 0.2, col: 0.55, wall: i % 3 === 2 ? WALLS[4] : WALLS[0], warm: { 1: 0x62b8a0, 6: 0xffe4c8, 7: 0x1e7270, 8: 0xffeedc }[i] ?? (i > 9 ? 0xffe6c8 : 0xff9a4a), record: (side, bay) => {
        const key = `${i}:${side}`;
        if (!litBays.has(key)) litBays.set(key, new Set());
        litBays.get(key).add(bay);
      } });
      // Bracket clusters at each column head, reaching out under the deck.
      for (let s = 0; s < 4; s++) {
        const { nx, nz, ux, uz, L, D } = sideFrame(s, bh, bh);
        const bays = Math.max(2, Math.round((2 * L) / 3.4));
        for (let k = 0; k <= bays; k++) {
          const al = -L + (k * 2 * L) / bays;
          brackets(solid, ux * al + nx * D, y + TIER_H - 1.15, uz * al + nz * D, nx, nz, 1.9);
        }
      }
    }
    if (i > 0) {
      const box = { minX: -h, maxX: h, minZ: -h, maxZ: h, minY: y - 1, maxY: y };
      solid.box(0, y - 0.5, 0, h * 2, 1, h * 2, PAL.timberLit, PAL.timber);
      // Radial joists from wall to lip under the walkway.
      for (let s = 0; s < 4; s++) {
        const { nx, nz, ux, uz, L } = sideFrame(s, h, h);
        const n = Math.max(4, Math.round((2 * L) / 3));
        for (let k = 0; k <= n; k++) {
          const al = -L + (k * 2 * L) / n;
          const inner = bodyHalf(i);
          solid.beam([ux * al * (inner / h) + nx * inner, y - 1.14, uz * al * (inner / h) + nz * inner], [ux * al + nx * h, y - 1.14, uz * al + nz * h], 0.22, 0.26, PAL.under, PAL.timberLit);
        }
      }
      walkable(box);
      roof(solid, 0, y - 0.15, 0, h, h, { ...ROOF.spire(h), step: 1.05, rafters: 1.3, tips: bell, tile: i % 3 === 1 ? ROOFS[1][0] : ROOFS[0][0], crest: i % 3 === 1 ? ROOFS[1][1] : ROOFS[0][1] });
      railing(0, y, 0, h - 0.1);
      // Tiny lamps tracing each eave: points of light that give the tower its scale.
      if (i <= 7) {
        const over = 2.6 + h * 0.08;
        for (let s = 0; s < 4; s++) {
          const { nx, nz, ux, uz, L } = sideFrame(s, h, h);
          const n = Math.round((2 * (L + over)) / 3.7);
          for (let k = 1; k < n; k++) {
            const u = -1 + (2 * k) / n;
            const al = u * (L + over);
            const yy = y - 0.15 - 1.7 + 2.1 * Math.abs(u) ** 4 - 0.72;
            const px = ux * al + nx * (L + over);
            const pz = uz * al + nz * (L + over);
            neon.auxV = [0.25, k * 3.1 + s];
            neon.box(px, yy, pz, 0.34, 0.5, 0.34, C(0xff9038, 1.5));
            neon.auxV = [0, 0];
          }
        }
      }
    }
    if (i <= 7) mirror.box(0, y + (TIER_H - 1) / 2, 0, bh * 2, TIER_H - 1, bh * 2, C(0x050608));
    if (i > 0 && i <= 7) {
      mirror.box(0, y - 0.5, 0, h * 2, 1, h * 2, C(0x050608));
      roof(mirror, 0, y - 0.15, 0, h, h, { over: 2.6 + h * 0.08, drop: 1.7, lift: 2.1, step: 12, rows: 1, corrugate: 0, hip: false, tile: C(0x050608), crest: C(0x050608), fascia: C(0x050608), under: C(0x050608), underLit: C(0x050608) });
    }
  }

  // The crown: stacked rings on a mast, ending in a flame-shaped finial.
  const top = (TIERS - 1) * TIER_H;
  solid.box(0, top + 0.6, 0, 3.4, 1.2, 3.4, PAL.stoneDark, PAL.stone);
  solid.lathe(0, top + 1.2, 0, [[1.1, 0, PAL.timberLit], [0.3, 1, PAL.timber], [0.24, 21, PAL.timber]], 8);
  for (let k = 0; k < 9; k++) {
    const yy = top + 4 + k * 1.35;
    const r = 1.5 - k * 0.09;
    solid.lathe(0, yy, 0, [[0.24, -0.1, PAL.timber], [r, 0, PAL.crest], [r, 0.2, PAL.crest], [0.24, 0.3, PAL.timber]], 10);
  }
  solid.lathe(0, top + 22, 0, [[0.2, 0, PAL.timberLit], [0.62, 0.8, PAL.fascia], [0.32, 2, PAL.timberLit], [0, 3.6, PAL.fascia]], 6);

  // Giant paper lantern at the mouth of the spire: the first thing the eye lands on.
  const gateZ = bodyHalf(0) + 0.2;
  solid.box(0, 5.5, gateZ + 0.04, 11, 11, 0.12, PAL.timber);
  neon.panel([-4.2, 0.1, gateZ + 0.14], [1, 0, 0], 8.4, 7.2, C(0xff9440, 1.25), C(0xff6a28, 0.55));
  for (let i = 1; i < 6; i++) solid.box(-4.2 + i * 1.4, 3.7, gateZ + 0.2, 0.14, 7.2, 0.08, PAL.timber);
  for (let i = 1; i < 4; i++) solid.box(0, i * 1.8, gateZ + 0.2, 8.4, 0.12, 0.08, PAL.timber);
  lantern(0, 7.9, gateZ + 1.8, 1.9, 0xff5030, { drop: 0.6, k: 0.006, glowK: 2.5, n: 14 });
  SPOTS.lamps.push({ x: 0, y: 7.4, z: gateZ + 1.8, r: 1.9, color: 0xff7038 });
  neon.auxV = [0.05, 3];
  glyph(neon, [-0.8, 7.2, gateZ + 3.76], [1, 0, 0], 1.6, C(0x180808));
  neon.auxV = [0, 0];
  pool(0, gateZ + 5, 20, 0xff8a40, 1);

  // ---- satellite decks ----
  for (const d of level.decks) {
    const b = { minX: d.x - d.half, maxX: d.x + d.half, minZ: d.z - d.half, maxZ: d.z + d.half, minY: d.y - 1, maxY: d.y };
    const ph = d.half * 0.45;
    solid.box(d.x, (d.y - 1) / 2, d.z, ph * 2, d.y - 1, ph * 2, PAL.timber, PAL.under);
    facade(solid, neon, d.x, 0, d.y - 1, d.z, ph, ph, { bay: 2, story: 3.9, glowChance: 0.1, col: 0.28, lattice: false, tone: 0.8, wall: WALLS[Math.floor(rnd() * WALLS.length)], skin: SKIN.BOARD });
    // Under-deck eaves stepping down the shaft, so each deck reads as its own pagoda.
    for (let k = 1; k <= 4; k++) {
      const yy = d.y - 1 - k * 11;
      if (yy < 10) break;
      roof(solid, d.x, yy, d.z, ph + 0.1, ph + 0.1, { ...ROOF.deckSkirt, step: 1.6 });
    }
    solid.box(d.x, d.y - 0.5, d.z, d.half * 2, 1, d.half * 2, PAL.timberLit, PAL.timber);
    walkable(b);
    roof(solid, d.x, d.y - 0.15, d.z, d.half, d.half, { ...ROOF.deck, step: 1.05, rafters: 1.3, tips: bell });
    railing(d.x, d.y, d.z, d.half - 0.08, 2.1);
    for (let s = 0; s < 4; s++) {
      const { nx, nz, ux, uz, L } = sideFrame(s, d.half, d.half);
      for (let k = -1; k <= 1; k++) brackets(solid, d.x + ux * k * L * 0.6 + nx * ph, d.y - 1.15, d.z + uz * k * L * 0.6 + nz * ph, nx, nz, d.half - ph);
    }
    // A mast at one corner carries the cables and a long banner.
    const q = Math.atan2(d.x, d.z);
    const mx = d.x - Math.sign(Math.sin(q)) * (d.half - 0.6);
    const mz = d.z - Math.sign(Math.cos(q)) * (d.half - 0.6);
    solid.box(mx, d.y + 4.5, mz, 0.26, 9, 0.26, PAL.timber, PAL.ink);
    solid.box(mx, d.y + 8.7, mz, 2.4, 0.14, 0.14, PAL.timber);
    banner(swing, mx + 0.9, d.y + 8.6, mz, 0.9, 6.4, 'z', C({ F: 0x2a1020, C: 0x1a2428, D: 0x140c0a }[d.name] ?? 0x7e2a20), d.x * 0.1, 0.018);
    d.mast = [mx, d.y + 8.5, mz];
    // Fringe: cords and dead vines hanging off the deck into the haze.
    for (let k = 0; k < 42; k++) {
      const s = Math.floor(rnd() * 4);
      const { nx, nz, ux, uz, L, D } = sideFrame(s, d.half, d.half);
      const al = (rnd() * 2 - 1) * L * 1.1;
      const out = D + 1.8 + rnd() * 1.6;
      const x = d.x + ux * al + nx * out;
      const z = d.z + uz * al + nz * out;
      const yt = d.y - 1.1;
      const len = 1.5 + rnd() * rnd() * 10;
      swing.sway(yt, 0.018, rnd() * 6.28);
      const n = 3;
      for (let j = 0; j < n; j++) {
        swing.beam([x, yt - (j * len) / n, z], [x, yt - ((j + 1) * len) / n, z], 0.05, 0.05, PAL.ink);
      }
      swing.still();
      if (rnd() < 0.16) lantern(x, yt - len - 0.5, z, 0.3, 0xffa040, { drop: 0.1, k: 0.018 });
    }
  }

  // Colossal chains from the spire out past the fog, overhead and underfoot. Where they hang is
  // shared/level.js's, so the things that fly can keep off them. The three random draws each one
  // was once made from are still drawn, so everything after them comes out as it always has.
  const anchors = level.decks.map((d) => d.mast);
  const towerList = level.towers;
  for (const h of level.hung) {
    if (h.kind !== 'colossal') continue;
    rnd(); rnd(); rnd();
    chain(lines, h.a, h.c, h.sag, 3.1, 1.25);
  }

  // Cables between decks, spire, and towers.
  anchors.forEach((a, i) => {
    const q = Math.atan2(a[0], a[2]);
    const tier = Math.round(a[1] / TIER_H);
    const half = tierHalf(Math.min(tier, TIERS - 1));
    const end = [Math.sin(q) * half, tier * TIER_H, Math.cos(q) * half];
    cable(lines, a, end, 3.6, 0.1, 16, (pt) => {
      for (let k = 1; k < 7; k++) {
        const p = pt(k / 7);
        lantern(p[0], p[1] - 1, p[2], 0.42, 0xffa040, { drop: 0.3, k: 0.03 });
      }
    });
    const n = anchors[i + 1];
    if (n) {
      chain(lines, [a[0], a[1] - 2, a[2]], [n[0], n[1] - 2, n[2]], 5, 0.95, 0.42);
      cable(lines, a, n, 6, 0.08, 18);
    }
  });
  for (let i = 0; i < 34; i++) {
    const a = towerList[Math.floor(rnd() * towerList.length)];
    const y = 10 + rnd() * Math.min(a.h - 8, 90);
    const ang = Math.atan2(a.x, a.z);
    const tier = Math.floor(y / TIER_H);
    const half = tierHalf(Math.min(tier, TIERS - 1));
    cable(lines, [a.x, y, a.z], [Math.sin(ang) * half, tier * TIER_H + 4, Math.cos(ang) * half], 4 + rnd() * 6, 0.09, 14);
  }

  // Huge cloth banners drop from the spire's eaves into the haze. Where they hang is
  // shared/level.js's, so the things that fly can keep off them.
  for (const B of level.banners) {
    const i = B.i;
    banner(swing, B.x, B.y, B.z, B.w, B.h, B.axis, C(i % 2 || i < 5 ? 0x7c2820 : 0x6a5a48, i < 5 ? 0.42 : 0.7), i * 1.7 + B.k, 0.006);
  }

  // ---- city towers ----
  const dressTower = (b, near) => {
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const hx = (b.maxX - b.minX) / 2;
    const hz = (b.maxZ - b.minZ) / 2;
    const H = b.maxY;
    solid.box(cx, H / 2, cz, hx * 2, H, hz * 2, PAL.timber, PAL.under);
    const wall = WALLS[Math.floor(rnd() * WALLS.length)];
    const [tile, crest] = ROOFS[Math.floor(rnd() * ROOFS.length)];
    facade(solid, neon, cx, 0, H, cz, hx, hz, { bay: 3.4, story: 3.9, glowChance: 0.16, col: 0.3, lattice: false, tone: 0.56, wall, skin: rnd() < 0.3 ? SKIN.BOARD : SKIN.PLASTER, warm: rnd() < 0.7 ? 0xff9a4a : 0xffd080 });
    // Eaves every few storeys turn the block into stacked pagoda floors.
    rnd(); // where they go comes from the level now, but keep the rest of the city as it was
    for (const y of b.eaves) {
      roof(solid, cx, y, cz, hx + 0.1, hz + 0.1, { ...ROOF.towerEave, step: 3.2, hip: false, tile, crest });
    }
    // Crown.
    walkable(b);
    roof(solid, cx, H - 0.1, cz, hx, hz, { ...ROOF.towerCrown, step: 2.2, tile, crest });
    railing(cx, H, cz, Math.min(hx, hz) - 0.1, 3);
    const ch = b.pavilion;
    solid.box(cx, H + 3.875, cz, ch * 2, 0.25, ch * 2, PAL.timberLit, PAL.timber);
    for (const [ax, az] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid.box(cx + ax * ch, H + 1.9, cz + az * ch, 0.2, 3.8, 0.2, PAL.timber);
    roof(solid, cx, H + 4, cz, ch, ch, { ...ROOF.pavilion, step: 1.3, tile, crest });
    if (rnd() < 0.5) solid.box(cx, H + 8, cz, 0.16, 8, 0.16, PAL.ink);

    // Shopfronts at street level, only on the near ones. Awning, warm shutter, cloth.
    if (near) {
      for (let s = 0; s < 4; s++) {
        const { nx, nz, ux, uz, L, D } = sideFrame(s, hx, hz);
        const shops = Math.max(1, Math.floor((2 * L) / 6));
        const sw = (2 * L) / shops;
        for (let k = 0; k < shops; k++) {
          const al = -L + sw * (k + 0.5);
          const fx = cx + ux * al + nx * (D + 0.07);
          const fz = cz + uz * al + nz * (D + 0.07);
          if (rnd() < 0.75) {
            const warm = rnd() < 0.8 ? C(0xff7a28, 1.05) : C(0xffb070, 1);
            neon.skin = SKIN.PAPER;
            neon.panel([fx - ux * sw * 0.36, 0.2, fz - uz * sw * 0.36], [ux, 0, uz], sw * 0.72, 2.7, warm, scale3(warm, 0.55));
            neon.skin = SKIN.NONE;
            for (let j = 1; j < 5; j++) {
              solid.box(fx - ux * sw * 0.36 + ux * sw * 0.72 * (j / 5), 1.55, fz - uz * sw * 0.36 + uz * sw * 0.72 * (j / 5), ux ? 0.05 : 0.04, 2.7, uz ? 0.05 : 0.04, PAL.timber);
            }
            pool(fx + nx * 3, fz + nz * 3, 7, 0xff9a50, 0.26);
          }
          // A striped cloth awning, and a noren of pastel strips under it.
          const ax = fx + nx * 1.2;
          const az = fz + nz * 1.2;
          const stripe = STRIPES[Math.floor(rnd() * STRIPES.length)];
          const bands = 6 + 2 * Math.floor(rnd() * 3);
          for (let j = 0; j < bands; j++) {
            const a0 = -0.45 + (0.9 * j) / bands;
            const a1 = -0.45 + (0.9 * (j + 1)) / bands;
            const c = j % 2 ? stripe[0] : stripe[1];
            const inner = (a) => [fx + ux * sw * a, 3.5, fz + uz * sw * a];
            const outer = (a) => [ax + ux * sw * a + nx * 0.8, 2.9, az + uz * sw * a + nz * 0.8];
            solid.quad(inner(a0), inner(a1), outer(a1), outer(a0), c, c, scale3(c, 1.15), scale3(c, 1.15));
            solid.quad(outer(a0), outer(a1), [ax + ux * sw * a1 + nx * 0.8, 2.66, az + uz * sw * a1 + nz * 0.8], [ax + ux * sw * a0 + nx * 0.8, 2.66, az + uz * sw * a0 + nz * 0.8], scale3(c, 0.8));
          }
          const norenC = NOREN[Math.floor(rnd() * NOREN.length)];
          const strips = 3 + Math.floor(rnd() * 3);
          const nw = (sw * 0.62) / strips;
          for (let j = 0; j < strips; j++) {
            const o0 = [fx + nx * 0.14 + ux * (-sw * 0.31 + j * nw + 0.03), 2.4 + rnd() * 0.08, fz + nz * 0.14 + uz * (-sw * 0.31 + j * nw + 0.03)];
            swing.sway(3.3, 0.012, rnd() * 6.28);
            swing.panel(o0, [ux, 0, uz], nw - 0.05, 0.92, scale3(norenC, 0.7), norenC);
            glyph(swing, [o0[0] + nx * 0.015 + ux * nw * 0.2, 2.72, o0[2] + nz * 0.015 + uz * nw * 0.2], [ux, 0, uz], nw * 0.55, C(0x101018));
            swing.still();
          }
          // A painted signboard over the awning: pastel, ink bars, a little lamp on it.
          if (rnd() < 0.75) {
            const bw = Math.min(sw * 0.7, 4 + rnd() * 1.2);
            const bh = 0.62 + rnd() * 0.4;
            const bx = fx + nx * 0.14 - ux * bw * 0.5;
            const bz = fz + nz * 0.14 - uz * bw * 0.5;
            const by = 3.7 + rnd() * 0.3;
            const paintC = BOARDS[Math.floor(rnd() * BOARDS.length)];
            solid.skin = SKIN.WOOD;
            solid.box(fx + nx * 0.09, by + bh / 2, fz + nz * 0.09, ux ? bw + 0.16 : 0.1, bh + 0.16, uz ? bw + 0.16 : 0.1, PAL.ink);
            solid.panel([bx, by, bz], [ux, 0, uz], bw, bh, paintC, scale3(paintC, 1.1));
            solid.skin = SKIN.NONE;
            const size = bh * 0.72;
            const n = Math.floor(bw / (size * 1.25));
            for (let j = 0; j < n; j++) {
              glyph(solid, [bx + nx * 0.015 + ux * (0.14 + j * size * 1.25), by + bh * 0.14, bz + nz * 0.015 + uz * (0.14 + j * size * 1.25)], [ux, 0, uz], size, C(0x12101a));
            }
          }
          if (rnd() < 0.6) lantern(ax + nx * 0.6, 2.2, az + nz * 0.6, 0.3, rnd() < 0.3 ? 0xff5040 : 0xffa040, { drop: 0.1, k: 0.03 });
        }
      }
    }
    if (near) {
      for (let s = 0; s < 4; s++) {
        const { nx, nz, ux, uz, L, D } = sideFrame(s, hx, hz);
        const at = (al, y, out) => [cx + ux * al + nx * (D + out), y, cz + uz * al + nz * (D + out)];
        // Pipes up the wall, strapped every couple of metres, with a run to a junction box.
        for (let k = 0; k < 2; k++) {
          const al = (rnd() * 2 - 1) * L * 0.9;
          const top = 6 + rnd() * Math.min(H - 8, 22);
          const pipe = C(rnd() < 0.5 ? 0x4c5660 : 0x5a4a44);
          solid.box(...at(al, top / 2, 0.14), ux ? 0.14 : 0.14, top, uz ? 0.14 : 0.14, scale3(pipe, 0.6), pipe);
          for (let y = 1.6; y < top; y += 2.1 + rnd() * 0.6) solid.box(...at(al, y, 0.1), ux ? 0.26 : 0.1, 0.07, uz ? 0.26 : 0.1, PAL.ink);
          solid.box(...at(al, top, 0.2), 0.42, 0.42, 0.42, C(0x3a4048), C(0x565e68));
        }
        // Boxes and vents hung on the wall above the shops.
        const boxes = Math.max(2, Math.floor(L / 3.6));
        for (let k = 0; k < boxes; k++) {
          const al = (rnd() * 2 - 1) * L * 0.86;
          const y = 4.9 + rnd() * rnd() * 16;
          if (rnd() < 0.55) {
            // A vent: louvres in a frame, and a stain below it.
            const w = 0.8 + rnd() * 0.5;
            const h = 0.6 + rnd() * 0.35;
            solid.box(...at(al, y, 0.14), ux ? w : 0.24, h, uz ? w : 0.24, C(0x2a2e36), C(0x4c525e));
            for (let j = 0; j < 4; j++) solid.box(...at(al, y - h * 0.36 + j * h * 0.24, 0.28), ux ? w * 0.9 : 0.05, 0.05, uz ? w * 0.9 : 0.05, C(0x16181e));
          } else {
            // A little balcony: slab, posts, rail, a strip of drying cloth.
            const w = 2 + rnd() * 1.4;
            solid.skin = SKIN.WOOD;
            solid.box(...at(al, y, 0.45), ux ? w : 0.9, 0.1, uz ? w : 0.9, PAL.timberLit);
            for (let j = 0; j <= 3; j++) {
              solid.box(...at(al - w / 2 + (j * w) / 3, y + 0.42, 0.86), 0.06, 0.8, 0.06, PAL.timber);
            }
            solid.box(...at(al, y + 0.84, 0.86), ux ? w : 0.07, 0.07, uz ? w : 0.07, PAL.timberLit);
            solid.skin = SKIN.NONE;
            const cloth = NOREN[Math.floor(rnd() * NOREN.length)];
            const c0 = at(al - w * 0.3, y + 0.82, 0.9);
            swing.sway(y + 0.82, 0.03, rnd() * 6.28);
            swing.panel([c0[0], y + 0.05, c0[2]], [ux, 0, uz], 0.7, 0.75, scale3(cloth, 0.6), cloth);
            swing.still();
          }
        }
      }
    }
    mirror.box(cx, H / 2, cz, hx * 2, H, hz * 2, C(0x030406));
    roof(mirror, cx, H - 0.1, cz, hx, hz, { over: 2.6, drop: 1.5, lift: 1.9, step: 12, rows: 1, corrugate: 0, hip: false, tile: C(0x030406), crest: C(0x030406), fascia: C(0x030406), under: C(0x030406), underLit: C(0x030406) });
  };

  const towerBoxes = level.boxes.filter((b) => b.kind === 'tower');
  for (const b of towerBoxes) {
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    dressTower(b, Math.hypot(cx, cz - 60) < 60);
  }
  // The mass on the left side of the start, so the first view is a street with two walls
  // and not a plaza. Well clear of the route.
  for (const b of level.boxes.filter((o) => o.kind === 'mass')) dressTower(b, true);

  // ---- the blocks of the Eaves stair ----
  for (const b of level.boxes.filter((o) => o.kind === 'perch')) {
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    solid.box(cx, (b.minY + b.maxY) / 2, cz, b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ, PAL.timberLit, PAL.timber);
    walkable(b);
  }

  // ---- rafts around the boss arena ----
  for (const b of level.boxes.filter((o) => o.kind === 'raft')) {
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const half = (b.maxX - b.minX) / 2;
    solid.skin = SKIN.STONE;
    solid.box(cx, (b.minY + b.maxY) / 2, cz, half * 2, b.maxY - b.minY, half * 2, C(0x3a3a48), C(0x6a6874));
    solid.skin = SKIN.NONE;
    walkable(b, C(0xb7b3c0));
    for (let i = 0; i < 7; i++) {
      const k = 1 - i * 0.135;
      solid.box(cx + (rnd() - 0.5) * 1.2, b.minY - 0.7 - i * 1.15, cz + (rnd() - 0.5) * 1.2, half * 2 * k, 1.4, half * 2 * k, C(0x24252f), C(0x4a4a58), rnd() * 1.6);
    }
    for (let i = 0; i < 16; i++) {
      const a = rnd() * 6.28;
      const r = half * (0.55 + rnd() * 0.4);
      const x = cx + Math.sin(a) * r;
      const z = cz + Math.cos(a) * r;
      const len = 1.5 + rnd() * 7;
      swing.sway(b.minY - 0.4, 0.015, rnd() * 6.28);
      swing.beam([x, b.minY - 0.4, z], [x, b.minY - 0.4 - len, z], 0.05, 0.05, PAL.ink);
      swing.still();
    }
    toro(solid, neon, cx - half * 0.7, cz - half * 0.7, 0.9, b.maxY);
    toro(solid, neon, cx + half * 0.7, cz + half * 0.7, 0.9, b.maxY);
  }

  // ---- the street ----
  // Stalls: crate bodies under a raised awning, with cloth, lanterns, and steam.
  for (const b of level.boxes.filter((o) => o.kind === 'stall')) {
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const hx = (b.maxX - b.minX) / 2;
    const hz = (b.maxZ - b.minZ) / 2;
    const H = b.maxY;
    solid.box(cx, H / 2, cz, hx * 2, H, hz * 2, PAL.timberLit, PAL.timber);
    solid.skin = SKIN.WOOD;
    for (let s = 0; s < 4; s++) {
      const { nx, nz, ux, uz, L, D } = sideFrame(s, hx, hz);
      const n = Math.max(3, Math.round(2 * L / 0.5));
      for (let k = 0; k < n; k++) {
        const al = -L + (k + 0.5) * (2 * L) / n;
        solid.box(cx + ux * al + nx * (D + 0.02), H / 2, cz + uz * al + nz * (D + 0.02), ux ? 0.42 : 0.04, H - 0.05, uz ? 0.42 : 0.04, jitter(PAL.timberLit, 0.7), jitter(C(0x5a4438), 0.5));
      }
    }
    solid.skin = SKIN.NONE;
    walkable(b, C(0x8c7a6c));
    // A warm slot under the counter, so the stall isn't a black box up close.
    for (let s = 0; s < 4; s++) {
      const { nx, nz, ux, uz, L, D } = sideFrame(s, hx, hz);
      const y0 = H * 0.5;
      neon.panel([cx + ux * -L * 0.86 + nx * (D + 0.06), y0, cz + uz * -L * 0.86 + nz * (D + 0.06)], [ux, 0, uz], L * 1.72, H * 0.3, C(0xff8a3c, 0.55), C(0xff7030, 1.1));
    }
    const postH = H + 2.1;
    for (const [ax, az] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid.box(cx + ax * (hx + 0.15), postH / 2, cz + az * (hz + 0.15), 0.12, postH, 0.12, PAL.ink);
    roof(solid, cx, postH + 0.5, cz, 0.05, 0.05, { ...ROOF.canopy(Math.max(hx, hz)), step: 0.9, tile: C(0x4a2019), crest: C(0x74352a), fascia: C(0x2a120e) });
    const lampY = postH - 0.75;
    lantern(cx + hx * 0.8, lampY, cz + hz * 0.8, 0.27, 0xffa040, { drop: 0.1, k: 0.03 });
    lantern(cx - hx * 0.8, lampY, cz - hz * 0.8, 0.27, 0xff5a40, { drop: 0.1, k: 0.03 });
    pool(cx, cz, 7, 0xff9a50, 0.42);
    SPOTS.lamps.push({ x: cx, y: lampY, z: cz, r: 0.5, color: 0xffa050 });
    steamAt.push([cx + rr(-0.6, 0.6), H, cz + rr(-0.6, 0.6), 1.1]);
  }

  // The approach: torii receding into the air, each one fainter than the last.
  const toriiAt = [[0, 58, 12.4, 8.8], [0, 48, 12.8, 9.4], [0, 30.5, 25, 19]];
  for (const [x, z, w, h] of toriiAt) {
    const dark = Math.max(0, (z - 30) / 28);
    const lac = mix3(C(0x7a2016), C(0x4a120c), dark);
    torii(solid, x, z, w, h, { c: lac, cd: scale3(lac, 0.5) });
    torii(mirror, x, z, w, h, { c: C(0x2a0a06), cd: C(0x160504) });
    // A lantern hung from the tie beam, and its pool on the stones.
    lantern(x, h * 0.7 - 1.1, z, w > 15 ? 0.95 : 0.56, 0xff5a30, { drop: 0.3, k: 0.022, glowK: 2.6 });
    pool(x, z, w > 15 ? 13 : 7, 0xff7a40, 0.5);
    SPOTS.lamps.push({ x, y: h * 0.7 - 1.1, z, r: w > 15 ? 0.95 : 0.56, color: 0xff6a38 });
  }

  // Things people left leaning against the walls. Only beside walls, never on the route.
  for (const [x, z, kind] of [[-12.1, 67, 'crates'], [12.2, 72, 'barrels'], [12.4, 44, 'crates'], [-12.6, 49, 'barrels'], [-13.2, 34, 'crates'], [14, 30, 'barrels']]) {
    if (kind === 'crates') {
      solid.skin = SKIN.WOOD;
      solid.box(x, 0.32, z, 0.8, 0.64, 0.8, C(0x8a6e58), C(0xb09078), rr(-0.2, 0.2));
      solid.box(x + 0.15, 0.86, z + 0.1, 0.62, 0.44, 0.62, C(0x7a6250), C(0xa88a70), rr(-0.5, 0.5));
      solid.box(x, 0.3, z + 0.92, 0.7, 0.6, 0.7, C(0x6a5444), C(0x947a64), rr(-0.3, 0.3));
      solid.skin = SKIN.NONE;
    } else {
      solid.skin = SKIN.WOOD;
      for (const [dx, dz] of [[0, 0], [0.1, 0.78]]) {
        const c0 = C(0x5a4438);
        const c1 = C(0x8e7058);
        solid.lathe(x + dx, 0, z + dz, [[0.28, 0, c0], [0.36, 0.3, c1], [0.37, 0.48, c1], [0.34, 0.8, c1], [0.27, 1, c0], [0, 1.02, c0]], 8);
      }
      solid.skin = SKIN.NONE;
    }
  }

  // Shrine lanterns lining the path.
  for (let z = 72; z >= 26; z -= 5.2) {
    for (const s of [-1, 1]) {
      const x = s * 6.6;
      if (level.boxes.some((b) => b.kind === 'stall' && x > b.minX - 1 && x < b.maxX + 1 && z > b.minZ - 1 && z < b.maxZ + 1)) continue;
      toro(solid, neon, x, z);
      pool(x, z, 3.6, 0xffa050, 0.55);
    }
  }

  // Poles, wires and hanging lantern strings. Foreground poles frame the first view.
  const poleRows = [[81, 12.5], [71, 11.4], [60, 13], [49, 14], [37, 15]];
  const signColors = [NEON.magenta, NEON.cyan, NEON.amber, NEON.cyan, NEON.magenta, NEON.amber];
  poleRows.forEach(([z, x], i) => {
    for (const s of [-1, 1]) {
      const px = s * x;
      const H = 13 + rnd() * 3.5;
      solid.box(px, H / 2, z, 0.34, H, 0.34, C(0x13121a), PAL.ink);
      solid.box(px, H - 1, z, 3.8, 0.16, 0.16, PAL.ink);
      solid.box(px + s * 0.8, H - 2.2, z, 0.8, 1.1, 0.7, PAL.ink);
      mirror.box(px, H / 2, z, 0.34, H, 0.34, C(0x030406));
      const hue = signColors[(i * 2 + (s > 0 ? 1 : 0)) % signColors.length];
      blade(solid, neon, px - s * 0.9, 3.4 + rnd() * 1.8, z, 1.25, 5.2 + rnd() * 2.6, 'z', hue, lights);
      if (i % 2) blade(solid, neon, px - s * 0.9, 9.2, z + 0.4, 0.9, 3 + rnd() * 1.4, 'z', signColors[(i + 2) % signColors.length], null);
    }
    // The lantern string crossing the street at this pole pair.
    const sagY = 11 + rnd();
    cable(lines, [-x, sagY, z], [x, sagY, z + rr(-2, 2)], 1.3, 0.05, 14, (pt) => {
      for (let k = 1; k < 10; k++) {
        const p = pt(k / 10);
        lantern(p[0], p[1] - 0.72, p[2], 0.26, k % 3 === 0 ? 0xff4d38 : 0xffa848, { drop: 0.28, k: 0.05 });
      }
    });
    // Tangles of cable to the towers either side.
    cable(lines, [x, 12.4, z], [x + 10, 18 + rnd() * 10, z - 8], 1.6, 0.05, 8);
    cable(lines, [-x, 12.4, z], [-x - 11, 16 + rnd() * 12, z + 6], 1.8, 0.05, 8);
  });
  for (let i = 0; i < poleRows.length - 1; i++) {
    const [z0, x0] = poleRows[i];
    const [z1, x1] = poleRows[i + 1];
    for (const s of [-1, 1]) {
      cable(lines, [s * x0, 12.2, z0], [s * x1, 12.2, z1], 1, 0.04, 10);
      cable(lines, [s * x0, 11.4, z0], [s * x1, 11.4, z1], 1.3, 0.04, 10);
    }
  }

  // Neon blades hung off the near towers and the fake street wall, perpendicular to
  // the wall so they face up and down the street.
  const bladeOn = [
    [13.1 - 1.4, 7, 60, 1.5, 11, NEON.magenta], [13.1 - 1.4, 8, 66, 1.3, 13, NEON.cyan], [16 - 1.4, 5, 74, 1.5, 9, NEON.amber],
    [13.1 - 1.3, 19, 63, 2, 15, NEON.cyan], [16 - 1.5, 15, 70, 1.8, 14, NEON.magenta],
    [-19 + 1.4, 6, 72, 1.5, 10, NEON.cyan], [-19 + 1.4, 18, 76, 1.9, 15, NEON.magenta], [-19 + 1.4, 7, 58, 1.5, 12, NEON.amber], [-19 + 1.4, 22, 61, 2, 17, NEON.cyan],
  ];
  for (const [x, y, z, w, h, hue] of bladeOn) blade(solid, neon, x, y, z, w, h, 'z', hue, y < 10 ? lights : null);
  // More on the spire itself, large enough to read from the start.
  const fz = bodyHalf(0) + 0.5;
  [[-12.5, 2, 2, 8], [-8.9, 2.6, 1.7, 6], [9, 2.6, 1.7, 6], [12.5, 2, 2, 8]].forEach(([x, y, w, h], i) => {
    blade(solid, neon, x, y, fz, w, h, 'z', i % 3 === 0 ? NEON.cyan : NEON.magenta, lights);
  });
  // Scattered across the city, seen in passing.
  const signTowers = towerBoxes.filter((o) => o.maxY > 22);
  for (let i = 0; i < 30; i++) {
    const b = signTowers[Math.floor(rnd() * signTowers.length)];
    const y = 4 + rnd() * 22;
    const h = 3.5 + rnd() * 7;
    const hue = i % 3 === 0 ? NEON.cyan : i % 3 === 1 ? NEON.magenta : NEON.amber;
    if (rnd() < 0.5) blade(solid, neon, rnd() < 0.5 ? b.minX - 0.1 : b.maxX + 0.1, y, b.minZ + rnd() * (b.maxZ - b.minZ), 1.2, h, 'x', hue, null);
    else blade(solid, neon, b.minX + rnd() * (b.maxX - b.minX), y, rnd() < 0.5 ? b.minZ - 0.1 : b.maxZ + 0.1, 1.2, h, 'z', hue, null);
  }

  // Steam vents. Grates in the stones with a faint glow.
  for (const [x, z] of [[-3.8, 62], [4.2, 52], [-10, 64], [10.5, 61], [-3, 42], [10, 40], [-9.5, 45]]) {
    neon.quad([x - 0.7, 0.02, z + 0.5], [x + 0.7, 0.02, z + 0.5], [x + 0.7, 0.02, z - 0.5], [x - 0.7, 0.02, z - 0.5], C(0xff8040, 0.7));
    for (let i = -2; i <= 2; i++) solid.box(x + i * 0.27, 0.03, z, 0.06, 0.05, 1, PAL.ink);
    steamAt.push([x, 0, z, 1.6]);
    pool(x, z, 3.2, 0xff8a50, 0.42);
  }

  // ---- far layers: silhouettes that dissolve into the air ----
  for (let i = 0; i < 48; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 138 + rnd() * 90;
    const w = 14 + rnd() * 18;
    const h = 40 + rnd() * rnd() * 150;
    pagodaStack(far[0], Math.sin(a) * d, Math.cos(a) * d, w, h, 2 + Math.floor(h / 34));
  }
  for (let i = 0; i < 34; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 270 + rnd() * 170;
    const x = Math.sin(a) * d;
    const z = Math.cos(a) * d;
    if (rnd() < 0.3) spindle(far[1], skyGlow, x, z, 150 + rnd() * 110, 2.4 + rnd() * 2);
    else pagodaStack(far[1], x, z, 26 + rnd() * 30, 110 + rnd() * 190, 4 + Math.floor(rnd() * 4), skyGlow);
  }
  for (let i = 0; i < 16; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 540 + rnd() * 170;
    const x = Math.sin(a) * d;
    const z = Math.cos(a) * d;
    if (i % 3 === 0) spindle(far[2], skyGlow, x, z, 260 + rnd() * 160, 4 + rnd() * 3);
    else pagodaStack(far[2], x, z, 60 + rnd() * 70, 280 + rnd() * 340, 4 + Math.floor(rnd() * 4), skyGlow);
  }
  // Enormous slanted struts and chains linking the middle layer: the industrial scale.
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2;
    const d0 = 240 + rnd() * 80;
    const d1 = d0 + 90;
    const a1 = a + 0.16 + rnd() * 0.12;
    const p0 = [Math.sin(a) * d0, 70 + rnd() * 60, Math.cos(a) * d0];
    const p1 = [Math.sin(a1) * d1, 140 + rnd() * 70, Math.cos(a1) * d1];
    far[1].beam(p0, p1, 5, 5, [1, 1, 1]);
    far[1].beam([p0[0], 0, p0[2]], p0, 8, 8, [1, 1, 1]);
    far[1].beam([p1[0], 0, p1[2]], p1, 8, 8, [1, 1, 1]);
    cable(far[1], [p0[0], p0[1] - 18, p0[2]], [p1[0], p1[1] - 26, p1[2]], 20, 1.2, 12, null, [1, 1, 1]);
  }
  // Horizon mountains, two ragged rings.
  const R = 790;
  const N = 96;
  for (let layer = 0; layer < 2; layer++) {
    let prev = null;
    const off = layer * 2.4;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const wob = Math.sin(a * 5 + off) * 90 + Math.sin(a * 13 + off * 2) * 50 + Math.sin(a * 31 + off) * 26 + rnd() * 26;
      const h = (layer ? 300 : 210) + wob;
      const r = R + layer * 130;
      const p = [Math.sin(a) * r, h, Math.cos(a) * r];
      if (prev) far[3].quad([prev[0], -40, prev[2]], [p[0], -40, p[2]], p, prev, [1, 1, 1]);
      prev = p;
    }
  }

  // Teal air: great soft beams falling between the towers, and banks of glow low in the
  // street, so the color the street opens with follows you the whole way down it.
  SPOTS.beams.push([24, 92, 9, 19, 0.26], [-27, 100, 8, 18, 0.22], [40, 62, 10, 22, 0.3], [-52, 34, 10, 22, 0.28], [52, 26, 9, 20, 0.24], [-18, 108, 7, 15, 0.16], [30, 8, 8, 16, 0.2], [-34, 10, 9, 19, 0.22]);
  for (const [x, y, z, size, k] of [[0, 4, 60, 24, 0.1], [-8, 3, 44, 20, 0.1], [9, 3, 36, 22, 0.1], [0, 8, 34, 36, 0.09], [-16, 5, 66, 22, 0.12], [16, 5, 52, 24, 0.12], [0, 12, 84, 30, 0.08], [22, 6, 30, 26, 0.12], [-24, 6, 26, 26, 0.12]]) {
    SPOTS.banks.push([x, y, z, size, 0x48d8e0, k * 0.45]);
  }
  for (const [x, z, r, k] of [[0, 62, 24, 0.24], [-9, 76, 9, 0.28], [9, 50, 9, 0.28], [-9, 42, 10, 0.24], [9, 68, 9, 0.22], [0, 36, 18, 0.18], [-26, 28, 18, 0.2], [26, 22, 18, 0.2], [0, 88, 20, 0.26]]) {
    pool(x, z, r, 0x38d0dc, k);
  }

  // ---- bake the street's light into a texture ----
  // Everything low down samples this: paving, walls, stall sides.
  const lightCanvas = document.createElement('canvas');
  lightCanvas.width = lightCanvas.height = 1024;
  {
    const x = lightCanvas.getContext('2d');
    x.fillStyle = '#000';
    x.fillRect(0, 0, 1024, 1024);
    x.globalCompositeOperation = 'lighter';
    const k = 1024 / 250;
    for (const l of lights) {
      const c = new THREE.Color(l.color);
      const px = (l.x + 125) * k;
      const py = (125 - l.z) * k;
      // Texture v runs up with world z. Canvas textures flip Y, so z increases upward.
      const g = x.createRadialGradient(px, py, 0, px, py, l.r * k);
      const css = (a) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
      const peak = Math.min(1, l.i);
      g.addColorStop(0, css(peak));
      g.addColorStop(0.35, css(peak * 0.42));
      g.addColorStop(1, css(0));
      x.fillStyle = g;
      x.fillRect(px - l.r * k, py - l.r * k, l.r * 2 * k, l.r * 2 * k);
    }
  }
  const lightTex = new THREE.CanvasTexture(lightCanvas);
  lightTex.colorSpace = THREE.NoColorSpace;
  lightTex.generateMipmaps = false;
  lightTex.minFilter = THREE.LinearFilter;
  lightTex.wrapS = lightTex.wrapT = THREE.ClampToEdgeWrapping;
  U.lightMap.value = lightTex;

  // ---- the hand dressing, in layers that switch by camera height ----
  // A lamp alone, big enough to show in the water: in the mirror, in the light map, with its air. Takes no random numbers.
  const loneLamp = (x, y, z, r, color, reach, k) => {
    chochin(swing, x, y, z, r, color, { drop: 0.3, k: 0.016, phase: x + z, glowK: 2.6 });
    SPOTS.lamps.push({ x, y, z, r, color });
    pool(x, z, reach, color, k);
    // In the mirror only, a column of its light from the lamp down to the water: it comes down the wet stones as a long smear.
    mirror.box(x, y * 0.5, z, 0.7, y, 0.7, C(color, 1.05));
  };
  const cityLayers = dressCity(level, { Batch, sideFrame, C, scale3, mix3, PAL, NEON, NOREN, STRIPES, BOARDS, SKIN, chochin, glyph, blade, cable, banner, toro, torii, tierHalf, bodyHalf, ROOF, litBays, loneLamp }, steamAt);
  U.glow.value = bakeGlow([neon, swing, ...cityLayers.flatMap((l) => [l.glow, l.swing])]);

  // ---- assemble ----
  const matSolid = litMaterial(U);
  const matFloor = litMaterial(U, { floor: true });
  const matNeon = animatedBasic(U, 'neon');
  const matSwing = animatedBasic(U, 'sway');
  const matLines = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const staticMesh = (geo, mat) => {
    const m = new THREE.Mesh(geo, mat);
    m.matrixAutoUpdate = false;
    return m;
  };
  const gSolids = solid.buildCells(70, 45);
  const gNeon = neon.build();
  const gSwing = swing.build();
  const solidCells = gSolids.map((g) => staticMesh(g, matSolid));
  for (const m of solidCells) group.add(m);
  group.add(staticMesh(floors.build(), matFloor));
  const meshNeon = staticMesh(gNeon, matNeon);
  group.add(meshNeon);
  const meshSwing = staticMesh(gSwing, matSwing);
  meshSwing.frustumCulled = false;
  group.add(meshSwing);
  group.add(staticMesh(lines.build(), matLines));
  const matSpill = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: true });
  // Light on a wet wall, in strokes of its own color: thick by the window, thinning out into the wall.
  matSpill.onBeforeCompile = (sh) => {
    sh.uniforms.uStrokes = U.strokes;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', 'varying vec3 vPW;\n#include <common>').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPW=position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', 'varying vec3 vPW;uniform mediump sampler2DArray uStrokes;\n#include <common>')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {float nHi=step(100.,vPW.y);vec3 nS=texture(uStrokes,vec3(vec2(vPW.x+vPW.z,vPW.y)/(3.1+nHi*9.),0.)).rgb;
        float nK=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b))/.3;
        float nE=.76-nK*.5;
        diffuseColor.rgb*=smoothstep(nE-.05-nHi*.14,nE+.05+nHi*.14,nS.r+(nS.g-.5)*.5)*(1.5-nHi*.9);}`);
  };
  const spillMesh = staticMesh(SPILL.build(), matSpill);
  group.add(spillMesh);

  const matProps = litMaterial(U, { fade: true, side: THREE.DoubleSide });
  const bakeGeos = [];
  for (const l of cityLayers) {
    l.meshes = [];
    const addMesh = (b, mat, cull = true) => {
      if (!b.p.length) return null;
      const geo = b.build();
      const m = staticMesh(geo, mat);
      m.frustumCulled = cull;
      group.add(m);
      l.meshes.push(m);
      return geo;
    };
    const gs = addMesh(l.solid, matSolid);
    if (gs) bakeGeos.push(gs);
    const gp = addMesh(l.props, matProps);
    if (gp) bakeGeos.push(gp);
    addMesh(l.glow, matNeon);
    addMesh(l.swing, matSwing, false);
    for (const b of [l.solid, l.props, l.glow, l.swing]) b.p = b.n = b.c = b.s = b.a = null;
  }
  const twinkles = makeTwinkles(U);
  group.add(twinkles);
  const drips = makeDrips(level, U);
  group.add(drips);

  // Far layers, each its own tint so the air gets paler with distance.
  const farTints = [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()];
  const farMeshes = [];
  far.forEach((f, i) => {
    const m = staticMesh(f.build(), silhouetteMaterial(U, farTints[i]));
    farMeshes.push(m);
    m.frustumCulled = false;
    if (i === 3) m.material.side = THREE.DoubleSide;
    group.add(m);
  });

  // ---- wet street, with its mirror ----
  const street = new THREE.Mesh(new THREE.CircleGeometry(1300, 48), streetMaterial(U));
  street.rotation.x = -Math.PI / 2;
  group.add(street);
  const reflTarget = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  U.refl.value = reflTarget.texture;
  const mirrorScene = new THREE.Scene();
  const mirrorRoot = new THREE.Group();
  mirrorRoot.scale.y = -1;
  mirrorScene.add(mirrorRoot);
  const matMirror = new THREE.MeshBasicMaterial({ vertexColors: true });
  mirrorRoot.add(new THREE.Mesh(mirror.build(), matMirror));
  // Only what's low enough to show in a puddle.
  mirrorRoot.add(new THREE.Mesh(neon.buildBelow(48), animatedBasic(U, 'neon', { mirror: true })));
  const mirrorSwing = new THREE.Mesh(swing.buildBelow(48), animatedBasic(U, 'sway', { mirror: true }));
  mirrorSwing.frustumCulled = false;
  mirrorRoot.add(mirrorSwing);
  // Stand-ins for the climbers' reflections.
  const figGeo = new THREE.ConeGeometry(0.46, 1.25, 7);
  figGeo.translate(0, 0.62, 0);
  const headGeo = new THREE.ConeGeometry(0.24, 0.62, 5);
  headGeo.translate(0, 1.42, 0);
  for (let i = 0; i < 2; i++) {
    const f = new THREE.Group();
    f.add(new THREE.Mesh(figGeo, new THREE.MeshBasicMaterial({ color: 0x0a1626 })));
    f.add(new THREE.Mesh(headGeo, new THREE.MeshBasicMaterial({ color: 0x4c4c58 })));
    f.visible = false;
    mirrorRoot.add(f);
    figures.push(f);
  }

  // The geometry is on the GPU. These arrays were most of the JS heap.
  for (const b of [solid, floors, neon, swing, lines, mirror, SPILL, ...far]) {
    b.p = b.n = b.c = b.s = b.a = null;
  }
  SPILL = null;

  // ---- steam ----
  const STEAM_PER = 9;
  const steamN = steamAt.length * STEAM_PER;
  const steamGeo = new THREE.InstancedBufferGeometry();
  steamGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  steamGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const steamBase = new Float32Array(steamN * 4);
  const steamPh = new Float32Array(steamN);
  steamAt.forEach(([x, y, z, s], i) => {
    for (let k = 0; k < STEAM_PER; k++) {
      steamBase.set([x + rr(-0.3, 0.3), y, z + rr(-0.3, 0.3), s * rr(0.8, 1.2)], (i * STEAM_PER + k) * 4);
      steamPh[i * STEAM_PER + k] = (k + rnd() * 0.5) / STEAM_PER;
    }
  });
  steamGeo.setAttribute('aBase', new THREE.InstancedBufferAttribute(steamBase, 4));
  steamGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(steamPh, 1));
  steamGeo.instanceCount = steamN;
  const steam = new THREE.Mesh(steamGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: U.time, tHalo: U.halo, uFogColor: U.fogColor, uLight: U.lightMap },
    vertexShader: `
      attribute vec4 aBase;attribute float aPhase;uniform float uTime;varying vec2 vUv;varying float vA;varying vec3 vWarm;uniform sampler2D uLight;
      void main(){
        float a=fract(uTime*.075*(.8+aPhase*.4)+aPhase);
        vec3 c=aBase.xyz;
        c.y+=a*a*9.+a*6.;
        c.x+=sin(uTime*.35+aPhase*20.)*a*1.8+a*a*2.;
        c.z+=cos(uTime*.3+aPhase*17.)*a*1.1;
        float size=aBase.w*(1.6+a*5.+a*a*9.);
        vec4 mv=viewMatrix*vec4(c,1.);
        mv.xy+=vec2(position.x,position.y-.5)*size;
        // Each one its own turn of the same curl, unwinding as it climbs.
        float rt=aPhase*41.+a*1.2;
        vec2 q=vec2(position.x,position.y-.5);
        vUv=vec2(q.x*cos(rt)-q.y*sin(rt),q.x*sin(rt)+q.y*cos(rt));
        vA=smoothstep(0.,.08,a)*(1.-a)*(1.-a);
        vWarm=texture2D(uLight,c.xz/250.+.5).rgb;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform sampler2D tHalo;uniform vec3 uFogColor;varying vec2 vUv;varying float vA;varying vec3 vWarm;
      void main(){
        float e=1.-smoothstep(.4,.48,length(vUv));
        if(e<=0.)discard;
        vec4 s=texture2D(tHalo,(vUv+.5+vec2(0.,1.))*.5);
        gl_FragColor=vec4((uFogColor*1.1+vWarm*vWarm*1.1+.02)*(.8+.7*s.g),s.r*e*vA*.15);
      }`,
  }));
  steam.frustumCulled = false;
  group.add(steam);

  // ---- birds wheeling through the haze ----
  const BIRDS = 42;
  const birdGeo = new THREE.InstancedBufferGeometry();
  birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.5, -1, 0, 0, 0, 0, -0.3, 0, 0, 0.5, 0, 0, -0.3, 1, 0, 0], 3));
  const birdA = new Float32Array(BIRDS * 4);
  for (let i = 0; i < BIRDS; i++) {
    const flock = i % 3;
    birdA.set([68 + flock * 38 + rnd() * 16, 56 + flock * 14 + rnd() * 10, 0.05 + flock * 0.012, (i / 8.5) * 0.5 + flock * 2.1 + rnd() * 0.1], i * 4);
  }
  birdGeo.setAttribute('aBird', new THREE.InstancedBufferAttribute(birdA, 4));
  birdGeo.instanceCount = BIRDS;
  const birds = new THREE.Mesh(birdGeo, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: U.time, uFogColor: U.fogColor, uNear: U.fogNear, uFar: U.fogFar },
    vertexShader: `
      attribute vec4 aBird;uniform float uTime;varying float vD;
      void main(){
        float a=uTime*aBird.z+aBird.w;
        vec3 c=vec3(sin(a)*aBird.x,aBird.y+sin(a*3.+aBird.w)*3.,cos(a)*aBird.x);
        vec3 f=normalize(vec3(cos(a),0.,-sin(a)));
        vec3 r=vec3(f.z,0.,-f.x);
        vec3 p=position*3.4;
        float flap=sin(uTime*(4.+aBird.x*.01)+aBird.w*11.);
        vec3 w=c+r*p.x+f*p.z+vec3(0.,abs(p.x)*flap*.55,0.);
        vec4 mv=viewMatrix*vec4(w,1.);
        vD=-mv.z;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: 'uniform vec3 uFogColor;uniform float uNear,uFar;varying float vD;void main(){gl_FragColor=vec4(mix(vec3(.012,.01,.018),uFogColor,smoothstep(uNear,uFar,vD)*.6),1.);}',
  }));
  birds.frustumCulled = false;
  group.add(birds);

  // ---- sky lanterns rising slowly past the decks ----
  const SKYL = 150;
  const slPos = new Float32Array(SKYL * 3);
  const slA = new Float32Array(SKYL);
  for (let i = 0; i < SKYL; i++) {
    const a = rnd() * 6.28;
    const d = 40 + rnd() * rnd() * 230;
    slPos.set([Math.sin(a) * d, rnd(), Math.cos(a) * d], i * 3);
    slA[i] = rnd() * 6.28;
  }
  const slGeo = new THREE.BufferGeometry();
  slGeo.setAttribute('position', new THREE.BufferAttribute(slPos, 3));
  slGeo.setAttribute('aA', new THREE.BufferAttribute(slA, 1));
  const skyLanterns = new THREE.Points(slGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: U.time, tDot: { value: softDot() }, uPx: { value: 1 } },
    vertexShader: `
      attribute float aA;uniform float uTime,uPx;varying float vA;
      void main(){
        float y=fract(position.y+uTime*.0035);
        vec3 p=vec3(position.x+sin(uTime*.1+aA)*2.5,30.+y*75.,position.z+cos(uTime*.08+aA)*2.5);
        vec4 mv=viewMatrix*vec4(p,1.);
        vA=smoothstep(0.,.12,y)*smoothstep(1.,.86,y)*(.8+.2*sin(uTime*2.+aA*7.));
        gl_PointSize=clamp(300.*uPx/-mv.z,1.5,11.);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: 'uniform sampler2D tDot;varying float vA;void main(){float d=texture2D(tDot,gl_PointCoord).a;gl_FragColor=vec4(vec3(1.25,.42,.1),smoothstep(.1,.6,d)*vA);}',
  }));
  skyLanterns.frustumCulled = false;
  group.add(skyLanterns);

  // ---- a giant in the haze: a long dark back, far out, foreshadowing the Coil ----
  const giantB = new Batch(true);
  const RING = 6;
  const SEG = 60;
  for (let i = 0; i < SEG; i++) {
    for (let k = 0; k < RING; k++) {
      const a0 = (k / RING) * Math.PI * 2;
      const a1 = ((k + 1) / RING) * Math.PI * 2;
      const taper = (s) => 9.5 * Math.sin(Math.min(1, s * 1.05 + 0.04) * Math.PI) ** 0.55;
      const s0 = i / SEG;
      const s1 = (i + 1) / SEG;
      const v = (s, a) => [s, Math.cos(a) * taper(s), Math.sin(a) * taper(s)];
      giantB.quad(v(s0, a0), v(s1, a0), v(s1, a1), v(s0, a1), [1, 1, 1]);
    }
    // Ribs stick out of the back like the Coil's, in silhouette.
    if (i % 2 === 0 && i > 3 && i < SEG - 3) {
      const s = i / SEG;
      const r = 9.5 * Math.sin(Math.min(1, s * 1.05 + 0.04) * Math.PI) ** 0.55;
      for (const sgn of [-1, 1]) {
        giantB.tri([s - 0.005, 0, sgn * r * 0.8], [s + 0.005, 0, sgn * r * 0.8], [s + 0.015, r * 0.7, sgn * r * 2.6], [1, 1, 1]);
        giantB.tri([s + 0.005, 0, sgn * r * 0.8], [s - 0.005, 0, sgn * r * 0.8], [s + 0.015, r * 0.7, sgn * r * 2.6], [1, 1, 1]);
      }
    }
  }
  const giantTint = new THREE.Color();
  const giant = new THREE.Mesh(giantB.build(), new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: U.time, uTint: { value: giantTint }, uFog: U.fogColor, uLow: U.fadeLow, uHigh: U.fadeHigh },
    vertexShader: `
      uniform float uTime;varying float vY;
      vec3 spine(float s){
        float a=s*2.6+uTime*.02+.9;
        float r=135.+sin(s*8.+uTime*.05)*7.;
        return vec3(sin(a)*r,70.+sin(s*14.+uTime*.09)*19.,cos(a)*r);
      }
      void main(){
        float s=position.x;
        vec3 c=spine(s);
        vec3 f=normalize(spine(s+.01)-c);
        vec3 r=normalize(cross(f,vec3(0.,1.,0.)));
        vec3 w=c+vec3(0.,position.y,0.)+r*position.z;
        vY=w.y;
        gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
      }`,
    fragmentShader: 'uniform vec3 uTint,uFog;uniform float uLow,uHigh;varying float vY;void main(){gl_FragColor=vec4(mix(uFog,uTint,.82+.18*smoothstep(uLow,uHigh,vY)),1.);}',
  }));
  giant.frustumCulled = false;
  group.add(giant);

  // ---- cloud sea, seen from above as cut paper and from below as a low ceiling ----
  const sea = new THREE.Mesh(new THREE.CircleGeometry(1500, 56), seaMaterial(U));
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = 101;
  sea.renderOrder = -3;
  group.add(sea);

  // Billboarded cut-paper banks standing on the sea, with a few close to the tower so
  // rising past them gives real parallax. Alpha-tested, so no sorting and no blending.
  const BANKS = 84;
  const cloudSrc = makeCloudAtlas();
  const bankGeo = new THREE.InstancedBufferGeometry();
  bankGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  bankGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const bankA = new Float32Array(BANKS * 4);
  const bankB = new Float32Array(BANKS * 4);
  for (let i = 0; i < BANKS; i++) {
    const nearOne = i < 12;
    const a = rnd() * 6.28;
    const d = nearOne ? 70 + rnd() * 70 : 190 + rnd() * rnd() * 950;
    const size = nearOne ? 30 + rnd() * 40 : 110 + (d / 1100) * 620 + rnd() * 170;
    bankA.set([a, d, 94 + rnd() * 4, size], i * 4);
    bankB.set([Math.floor(rnd() * 4), rnd() < 0.5 ? 1 : -1, nearOne ? 0.62 : 0.3 + rnd() * 0.42, rnd()], i * 4);
    // The last few are towers: great heaped clouds standing on the horizon.
    if (i >= BANKS - 20) {
      const td = 620 + rnd() * 460;
      bankA.set([(i / 20) * 6.283 * 3 + rnd(), td, 92, 460 + rnd() * 380], i * 4);
      bankB.set([rnd() < 0.5 ? 1 : 3, rnd() < 0.5 ? 1 : -1, 0.7 + rnd() * 0.5, rnd()], i * 4);
    }
  }
  bankGeo.setAttribute('aA', new THREE.InstancedBufferAttribute(bankA, 4));
  bankGeo.setAttribute('aB', new THREE.InstancedBufferAttribute(bankB, 4));
  bankGeo.instanceCount = BANKS;
  const banks = new THREE.Mesh(bankGeo, bankMaterial(U));
  banks.frustumCulled = false;
  group.add(banks);

  // ---- the night above ----
  const sky = new THREE.Group();
  group.add(sky);
  const STARS = 2200;
  const starPos = [];
  const starA = [];
  for (let i = 0; i < STARS; i++) {
    const v = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
    if (v.lengthSq() > 1 || v.lengthSq() < 0.01) continue;
    v.normalize();
    if (v.y < 0.02) continue;
    v.multiplyScalar(1400);
    starPos.push(v.x, v.y, v.z);
    const big = rnd();
    starA.push(rnd() * 6.28, big > 0.97 ? 2.8 : big > 0.8 ? 1.7 : 1.05);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  starGeo.setAttribute('aS', new THREE.Float32BufferAttribute(starA, 2));
  const stars = new THREE.Points(starGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: U.time, uHigh: U.high },
    vertexShader: `
      attribute vec2 aS;uniform float uTime,uHigh;varying float vA;
      void main(){
        vA=uHigh*(.45+.55*abs(sin(uTime*.6+aS.x*9.)))*smoothstep(.02,.22,normalize(position).y);
        gl_PointSize=aS.y;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: 'varying float vA;void main(){gl_FragColor=vec4(.92,.95,1.,vA);}',
  }));
  stars.frustumCulled = false;
  sky.add(stars);

  const moonMat = new THREE.MeshBasicMaterial({ map: makeMoonTexture(), transparent: true, fog: false, depthWrite: false, opacity: 0, toneMapped: false });
  const moonDir = new THREE.Vector3(-300, 470, -860).normalize().multiplyScalar(1200);
  const moon = new THREE.Mesh(new THREE.PlaneGeometry(310, 310), moonMat);
  moon.position.copy(moonDir);
  moon.lookAt(0, 0, 0);
  const haloMat = new THREE.SpriteMaterial({ map: softDot(), color: 0x8ea8e0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const halo = new THREE.Sprite(haloMat);
  halo.scale.setScalar(1000);
  halo.position.copy(moonDir).multiplyScalar(1.01);

  // Satellite and a distant ship, each crossing the sky very slowly.
  const satMat = new THREE.SpriteMaterial({ map: softDot(), color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false });
  const sat = new THREE.Sprite(satMat);
  sat.scale.setScalar(9);
  sky.add(sat);
  const shipB = new Batch();
  const hull = new THREE.SphereGeometry(1, 12, 6);
  hull.scale(90, 13, 13);
  shipB.geo(hull, [1, 1, 1]);
  shipB.box(8, -15, 0, 42, 6, 8, [1, 1, 1]);
  shipB.tri([-82, 0, 0], [-104, 22, 0], [-64, 8, 0], [1, 1, 1]);
  shipB.tri([-64, 8, 0], [-104, 22, 0], [-82, 0, 0], [1, 1, 1]);
  shipB.tri([-82, 0, 0], [-104, -18, 0], [-64, -8, 0], [1, 1, 1]);
  shipB.tri([-64, -8, 0], [-104, -18, 0], [-82, 0, 0], [1, 1, 1]);
  const shipTint = new THREE.Color();
  const ship = new THREE.Group();
  const shipHull = new THREE.Mesh(shipB.build(), new THREE.MeshBasicMaterial({ color: shipTint, fog: false }));
  shipHull.position.set(0, 310, 780);
  ship.add(shipHull);
  const shipLightB = new Batch();
  for (let i = 0; i < 9; i++) shipLightB.box(-46 + i * 11, -12.6, 13 * Math.cos((i - 4) * 0.08) * 0.8, 2.2, 1.6, 0.4, C(0xffc98a, 2.2));
  shipLightB.box(-96, 22, 0, 2.4, 2.4, 2.4, C(0xff4030, 4));
  const shipLights = new THREE.Mesh(shipLightB.build(), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  shipLights.position.copy(shipHull.position);
  ship.add(shipLights);
  sky.add(ship);

  // A rare falling star, one quad.
  const meteorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xc8f0ff).multiplyScalar(2.2), transparent: true, opacity: 0, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const meteor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), meteorMat);
  sky.add(meteor);
  let meteorT = 6;
  const meteorV = new THREE.Vector3();

  const skyGlowMesh = new THREE.Mesh(skyGlow.build(), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, transparent: true, opacity: 0, depthWrite: false }));
  skyGlowMesh.frustumCulled = false;
  group.add(skyGlowMesh);

  // Luminous air behind the spire: a wide soft glow always on the far side from you,
  // so the tower stays dark against something bright.
  const airMat = new THREE.SpriteMaterial({ map: softDot(), color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false, fog: false });
  const air = new THREE.Sprite(airMat);
  air.scale.set(900, 620, 1);
  group.add(air);

  const dressing = buildDressing(U, level);
  group.add(dressing.group);

  let mirrorSky = null;
  let precompiled = false;
  let mirrorTick = 0;
  let mirrorOff = false;
  let mirrorEvery = 1;
  let mirrorDiv = 3;
  let dressQuality = 0;
  return {
    clouds: [sea, banks], // what the last painting lets drift: ending.js
    group,
    U,
    spots: SPOTS,
    farTints,
    setQuality(level) {
      mirrorEvery = level >= 1 ? 2 : 1;
      mirrorDiv = level >= 3 ? 4 : 3;
      dressing.setQuality(level);
      mirrorOff = level >= 4;
      U.wetQ.value = level >= 3 ? 0 : level >= 1 ? 1 : 2;
      dressQuality = level;
      twinkles.geometry.setDrawRange(0, level >= 2 ? 900 : 2600);
      steamGeo.instanceCount = level >= 2 ? steamN >> 1 : steamN;
    },
    giantTint,
    ship,
    passing: [sat, meteor], // what crosses the sky and is gone: the last painting leaves them out
    // Bake, once, what the rain can see from above. Red is the height of the first thing
    // a falling drop meets. The cover map is that height turned into "is it sheltered":
    // red a tight edge, green a wide blur that finds the drip lines and wall feet.
    bake(renderer) {
      bakeSky(renderer, U, cloudSrc.image);
      const size = 1024;
      const heightRT = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true });
      const rain = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        // Straight down the y axis: the highest surface wins the depth test. Nothing
        // above the cloud deck shelters anything, because rain starts at the clouds.
        vertexShader: 'varying float vY;void main(){vY=position.y;gl_Position=vec4(position.x/125.,position.z/125.,-position.y/400.,1.);}',
        fragmentShader: 'varying float vY;void main(){if(vY>100.)discard;gl_FragColor=vec4(vY,0.,0.,1.);}',
      });
      const bakeScene = new THREE.Scene();
      for (const g of [...gSolids, ...bakeGeos]) {
        const d = new THREE.Mesh(g, rain);
        d.frustumCulled = false;
        bakeScene.add(d);
      }
      const noCam = new THREE.Camera();
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevA = renderer.getClearAlpha();
      const prevAuto = renderer.autoClear;
      renderer.autoClear = true;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(heightRT);
      renderer.render(bakeScene, noCam);
      U.height.value = heightRT.texture;

      const coverRT = new THREE.WebGLRenderTarget(512, 512, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false });
      const blur = new THREE.ShaderMaterial({
        uniforms: { tH: { value: heightRT.texture } },
        depthTest: false,
        depthWrite: false,
        vertexShader: 'varying vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: `
          uniform sampler2D tH;varying vec2 vUv;
          float cov(vec2 uv){return step(.25,texture2D(tH,uv).r);}
          void main(){
            float a=0.,b=0.;
            for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){a+=cov(vUv+vec2(float(i),float(j))*.0016);}
            for(int j=-5;j<=5;j++)for(int i=-5;i<=5;i++){b+=cov(vUv+vec2(float(i),float(j))*.0036);}
            gl_FragColor=vec4(a/25.,b/121.,0.,1.);
          }`,
      });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur);
      quad.frustumCulled = false;
      const quadScene = new THREE.Scene();
      quadScene.add(quad);
      renderer.setRenderTarget(coverRT);
      renderer.render(quadScene, noCam);
      U.cover.value = coverRT.texture;
      renderer.setRenderTarget(null);
      renderer.setClearColor(prevClear, prevA);
      renderer.autoClear = prevAuto;
      rain.dispose();
      blur.dispose();
      quad.geometry.dispose();
    },
    // Keep the wet street's mirror fresh. Skipped once the street is out of sight.
    reflect(renderer, scene, camera, actors, skyMaterial) {
      U.cam.value.copy(camera.position);
      renderer.getDrawingBufferSize(U.res.value);
      if (!precompiled) {
        precompiled = true;
        const hidden = [];
        group.traverse((o) => {
          if (!o.visible) {
            hidden.push(o);
            o.visible = true;
          }
        });
        // Compile for a render target, because that's what the picture is drawn into: three
        // keys a program on it (no tone mapping, linear output). Compiled for the page itself,
        // every program here was the wrong one. Those never ran, and the real ones compiled
        // on first use instead, which was the first fight's stutter.
        const drawingTo = renderer.getRenderTarget();
        renderer.setRenderTarget(reflTarget);
        renderer.compile(scene, camera);
        renderer.setRenderTarget(drawingTo);
        for (const o of hidden) o.visible = false;
      }
      const noMirror = camera.position.y > 62 || mirrorOff;
      U.reflK.value = noMirror ? 0 : 1;
      if (noMirror) return;
      // On a weak machine the mirror runs at half rate. Rain hides it.
      mirrorTick += 1;
      if (mirrorEvery > 1 && mirrorTick % mirrorEvery) return;
      const w = Math.max(64, Math.round(U.res.value.x / mirrorDiv));
      const h = Math.max(64, Math.round(U.res.value.y / mirrorDiv));
      if (reflTarget.width !== w || reflTarget.height !== h) reflTarget.setSize(w, h);
      mirrorScene.fog = scene.fog;
      if (!mirrorSky) {
        mirrorSky = new THREE.Mesh(new THREE.SphereGeometry(1500, 16, 10), skyMaterial);
        mirrorSky.renderOrder = -10;
        mirrorSky.frustumCulled = false;
        mirrorRoot.add(mirrorSky);
      }
      mirrorSky.position.set(camera.position.x, 0, camera.position.z);
      let i = 0;
      for (const f of figures) f.visible = false;
      for (const a of actors) {
        if (i >= figures.length) break;
        const f = figures[i++];
        f.visible = a.position.y < 1;
        f.position.copy(a.position);
        f.rotation.y = a.rotation.y;
      }
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(reflTarget);
      renderer.render(mirrorScene, camera);
      renderer.setRenderTarget(prev);
    },
    update(dt, t, camera, s) {
      U.time.value = t;
      const y = camera.position.y;
      U.fogColor.value.copy(s.fog.color);
      U.fogNear.value = s.fog.near;
      U.fogFar.value = s.fog.far;
      U.fadeLow.value = s.fadeL;
      U.fadeHigh.value = s.fadeH;
      U.ambient.value.copy(s.ambient);
      U.lightGain.value = s.lightGain;
      U.cloudL.value.copy(s.cloud);
      U.cloudM.value.copy(s.cloudMid);
      U.cloudD.value.copy(s.cloudLow);
      U.horizon.value.copy(s.horizon);
      U.pool.value.copy(s.pool);
      const open = U.open.value;
      const high = Math.max(0, Math.min(1, (y - 103) / 7), Math.min(1, open * 1.5));
      U.high.value = high;
      // From below it has to clear the whole sky. From above, it stays a great torn well
      // with the sea still around it and the lit city at the bottom.
      const wide = Math.max(0, Math.min(1, (118 - y) / 22));
      U.hole.value = open > 0 ? -320 + open * open * (560 + 760 * wide) : -1000;
      // Each distance layer is the silhouette color pulled toward the air.
      const weights = [0.2, 0.5, 0.72, 0.84];
      farTints.forEach((tc, i) => tc.copy(s.ridge).lerp(s.fog.color, weights[i]));
      giantTint.copy(s.ridge).lerp(s.fog.color, 0.3);
      shipHull.material.color.copy(s.ridge).lerp(s.fog.color, 0.32);

      street.visible = y < 104 || open > 0.02;
      steam.visible = y < 104;
      for (const l of cityLayers) {
        const on = y > l.lo && y < l.hi && (l.name !== 'towers and shafts' || dressQuality < 3);
        for (const m of l.meshes) m.visible = on;
      }
      // Under an unbroken cloud sea, nothing below it can be seen from above.
      const sealed = y > 106 && open <= 0;
      for (const m of solidCells) m.visible = !sealed || m.geometry.userData.maxY > 92;
      drips.visible = y < 106 && dressQuality < 3 && open < 0.5;
      twinkles.visible = y > 8 && y < 112;
      twinkles.material.uniforms.uPx.value = U.res.value.y / 768;
      birds.visible = y > 16 && y < 112;
      skyLanterns.visible = y > 18 && y < 112;
      skyLanterns.material.uniforms.uPx.value = U.res.value.y / 768;
      giant.visible = y > 34 && y < 108 && open < 0.02;
      sea.visible = y > 48 || open > 0.001;
      U.seaAlpha.value = Math.max(0, Math.min(1, Math.max((y - 48) / 18, open * 8)));
      banks.visible = y > 92;
      dressing.update(high);
      // Inside the deck you can't see this swap: the painted far pagodas take over above it.
      const painted = y > 104;
      for (let i = 0; i < 3; i++) farMeshes[i].visible = !painted || (i === 0 && open > 0.02);

      sky.position.copy(camera.position);
      stars.visible = high > 0.01;
      moon.visible = high > 0.01;
      halo.visible = high > 0.01;
      moonMat.opacity = high;
      haloMat.opacity = high * 0.34;
      skyGlowMesh.visible = high > 0.01 && !painted;
      skyGlowMesh.material.opacity = high;
      ship.visible = high > 0.01;
      sat.visible = high > 0.01;
      if (high > 0.01) {
        ship.rotation.y = t * 0.0075 + 3.45;
        shipLights.visible = Math.sin(t * 1.3) > -0.85;
        const a = t * 0.0135;
        const inc = 0.5;
        sat.position.set(Math.cos(a) * 1250, Math.sin(a) * Math.sin(inc) * 1250 + 500, Math.sin(a) * Math.cos(inc) * 1250 - 200);
        satMat.opacity = high * (Math.sin(t * 3) > 0.6 ? 1 : 0.55);
        meteorT -= dt;
        if (meteorT <= 0) {
          const ang = rnd() * 6.28;
          meteor.position.set(Math.sin(ang) * 800, 560 + rnd() * 280, Math.cos(ang) * 800);
          meteor.scale.set(190, 1.5, 1);
          meteorV.set(-Math.cos(ang) * 760, -240, Math.sin(ang) * 760);
          meteor.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), meteorV.clone().normalize());
          meteorT = 4 + rnd() * 9;
          this.meteorLife = 0.75;
        }
        this.meteorLife = Math.max(0, (this.meteorLife ?? 0) - dt);
        meteor.position.addScaledVector(meteorV, dt);
        meteorMat.opacity = Math.min(1, (this.meteorLife ?? 0) * 3) * high;
        meteor.visible = meteorMat.opacity > 0.01;
      }

      // Keep the glow on the far side of the spire, seen from wherever you are.
      const lx = camera.position.x;
      const lz = camera.position.z;
      const ld = Math.hypot(lx, lz) || 1;
      air.position.set((-lx / ld) * 190, 54, (-lz / ld) * 190);
      airMat.color.copy(s.air);
      // A billboard this wide sideways-on sits a few metres in front of you and veils everything past it: only let it show well ahead.
      airMat.opacity = s.airI * THREE.MathUtils.smoothstep(-(air.position.x - lx) * camera.matrixWorld.elements[8] - (54 - camera.position.y) * camera.matrixWorld.elements[9] - (air.position.z - lz) * camera.matrixWorld.elements[10], 40, 120);
      air.visible = airMat.opacity > 0.01;
    },
  };
}

// The checkpoint lantern's stone body, standing on y = 0. The light is drawn by the view.
export function toroGeometry() {
  const b = new Batch();
  const g = new Batch();
  toro(b, g, 0, 0, 1.25, 0);
  return b.build();
}

// A ring with glyph bars hanging from it, in view units (radius 1, depth in metres).
export function sealGeometry() {
  const list = [];
  const ring = new THREE.TorusGeometry(1, 0.0028, 4, 96).toNonIndexed();
  ring.scale(1, 1, 40);
  list.push(ring);
  const n = 96;
  for (let i = 0; i < n; i++) {
    if (i % 6 === 5) continue;
    const a = (i / n) * Math.PI * 2;
    const len = 0.9 + (i * 7 % 5) * 0.55;
    const g = new THREE.BoxGeometry(0.0034, 0.0034, len).toNonIndexed();
    g.translate(Math.cos(a), Math.sin(a), len / 2);
    list.push(g);
  }
  for (const g of list) {
    g.deleteAttribute('uv');
  }
  return mergeGeometries(list);
}
