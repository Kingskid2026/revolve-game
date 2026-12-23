// The painting of the whole world, once. Three things are baked here at load, and every lit
// surface reads them.
//
//  - The sheets: world-sized maps of big strokes, so a wall is painted once and no two walls
//    match. Two layers for walls (four faces, two to a layer) and one layer per level for what
//    faces up. The strokes are laid over the real boxes of the level, so they follow the
//    architecture: up the corners, along the eaves and beams, out along a deck's rim.
//    r value, g ridge, b warm or cool, a which way the stroke runs. The fine stroke tile is read
//    turned to match, so the fine marks follow the big one they sit in and the 8 m tile never lines up.
//  - The mood: a small 3D map of the air's color and value. Areas and hand-placed pools and dark
//    masses are written into it. rgb is color / 2, a is value (.5 is neither lifted nor darkened).
//  - Air: curls and lamps, which are sprites (painted.js).
//
// Everything here is chosen by where a surface is, never by where the camera is. Nothing moves
// a stroke. What lives (living paint in LIT_PAINT_GRADE) only changes how much light a stroke holds.
import * as THREE from 'three';
import { bakeStrokes, makeRng, Strokes } from './brush.js';
import { HALO } from './halo.js';

// How the world maps onto the sheets. The middle of the map gets the most texels. Change these
// and the GLSL in painted.js changes with them.
export const MAP = { wallS: 172, groundS: 135, moodS: 125, K: 60, y0: -10, y1: 180, shear: 0.37 };
const DY = MAP.y1 - MAP.y0;
export const MOOD_SIZE = [80, 80, 64]; // x, z, y
const SHEET_SIZE = 2048;
const WALL_WIDTH = 4096; // walls run up, so it's their width that shows up close. Their own array, twice as wide: 45 MB more.
const LAYERS = 5; // 0 x-facing walls, 1 z-facing walls, 2, 3, 4 what faces up, by level
export const SHEET_C = { wall: (MAP.wallS + MAP.K) / MAP.wallS, ground: (MAP.groundS + MAP.K) / MAP.groundS, mood: (MAP.moodS + MAP.K) / MAP.moodS };

const warp = (s, C) => (s / (Math.abs(s) + MAP.K)) * C;
const dwarp = (s, C) => { const q = Math.abs(s) + MAP.K; return (MAP.K * C) / (q * q); };
// A floor's offset into the up sheet. Each height reads its own part, so one floor's marks aren't
// the marks on the floor under it. Same as in LIT_PAINT_COLOR.
const liftX = (y) => Math.sin(y * 0.1) * 6;
const liftZ = (y) => Math.cos(y * 0.13) * 6;

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const FACE = {
  '+x': { layer: 0, half: 0.25, n: [1, 0, 0] },
  '-x': { layer: 0, half: 0.75, n: [-1, 0, 0] },
  '+z': { layer: 1, half: 0.25, n: [0, 0, 1] },
  '-z': { layer: 1, half: 0.75, n: [0, 0, -1] },
};
const UP_N = [0, 1, 0];

// ---------- noise that doesn't tile, for directions and big value shapes ----------
const PERM = new Float32Array(512);
{
  const r = makeRng(40613);
  for (let i = 0; i < 512; i++) PERM[i] = r();
}
const hash2 = (i, j) => PERM[(((i * 73) ^ (j * 197)) >>> 0) % 512];
function noise(x, y) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(i, j);
  const b = hash2(i + 1, j);
  const c = hash2(i, j + 1);
  const d = hash2(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// ---------- what a stroke is like, at a place ----------
// Every number a level or an area can set about its strokes.
const WALL_DEFAULT = { size: 1, long: 1, dir: Math.PI / 2, wander: 0.3, curl: 0, spread: 0.6, masses: 0.22, value: 0, hue: 0.5, hueSpread: 1, ribbon: 0, lit: 1, edge: 1, light: 0, lightHue: 0 };
const GROUND_DEFAULT = { ...WALL_DEFAULT, wander: 0.12, spread: 0.32, masses: 0.14, edge: 0.6 };
const NUMBERS = ['size', 'long', 'wander', 'curl', 'spread', 'masses', 'value', 'hue', 'hueSpread', 'ribbon', 'lit', 'edge', 'light', 'lightHue'];
const P = { ...WALL_DEFAULT, ldx: 0, ldy: 0, ldz: 0, dc: 0, ds: 0, native: Math.PI / 2 }; // the answer to the last charAt. One object, never allocated again.

// A place's weight at a point: 1 inside, fading to 0 over soft metres.
function areaWeight(a, x, y, z) {
  const dx = Math.max(a.min[0] - x, x - a.max[0]);
  const dy = Math.max(a.min[1] - y, y - a.max[1]);
  const dz = Math.max(a.min[2] - z, z - a.max[2]);
  if (dx > 0 || dy > 0 || dz > 0) return 0;
  return smooth(0, a.soft, -dx) * smooth(0, a.softY, -dy) * smooth(0, a.soft, -dz);
}

function compileAreas(LEVELS) {
  const out = [];
  for (const l of LEVELS) {
    for (const a of l.areas ?? []) {
      const pl = a.place;
      const walls = { ...(a.strokes ?? {}), ...(a.strokes?.wall ?? {}) };
      const ground = { ...(a.strokes ?? {}), ...(a.strokes?.ground ?? {}) };
      delete walls.wall; delete walls.ground; delete ground.wall; delete ground.ground;
      const lightDir = a.light?.dir ? new THREE.Vector3(...a.light.dir).normalize() : null;
      const mk = (o) => {
        const m = { ...o, ld: lightDir };
        if (a.light?.value !== undefined) m.light = a.light.value;
        if (a.light?.hue !== undefined) m.lightHue = a.light.hue;
        m.keys = NUMBERS.filter((k) => m[k] !== undefined);
        return m;
      };
      out.push({ ...a, min: pl.min, max: pl.max, soft: a.soft ?? pl.soft, softY: a.softY ?? pl.softY, name: pl.name, walls: mk(walls), ground: mk(ground) });
    }
  }
  return out;
}

// Which level owns a height, for its default strokes.
const levelIndexAt = (LEVELS, y) => (y < 52 ? 0 : y < 101 ? 1 : 2);

// ---------- the art ----------
export class AreaArt {
  constructor(LEVELS, level) {
    this.LEVELS = LEVELS;
    this.level = level;
    this.areas = compileAreas(LEVELS);
    this.rnd = makeRng(61331);
    this.defaults = LEVELS.map((l) => ({
      wall: { ...WALL_DEFAULT, ...(l.character?.wall ?? {}), native: l.strokes.wall.native ?? Math.PI / 2 },
      ground: { ...GROUND_DEFAULT, ...(l.character?.ground ?? {}), native: l.strokes.ground.native ?? Math.PI / 2 },
    }));
    this.layers = [];
    for (let i = 0; i < LAYERS; i++) this.layers.push(new Strokes(i < 2 ? 90000 : i < 4 ? 45000 : 80000, this.rnd)); // Open Sky is laid by hand across whole floors
    this.mood = new Float32Array(MOOD_SIZE[0] * MOOD_SIZE[1] * MOOD_SIZE[2] * 4);
    for (let i = 0; i < this.mood.length; i += 4) {
      this.mood[i] = 0.5; this.mood[i + 1] = 0.5; this.mood[i + 2] = 0.5; this.mood[i + 3] = 0.5;
    }
  }

  // What a stroke is like at this point. Writes P.
  charAt(ground, x, y, z) {
    const li = levelIndexAt(this.LEVELS, y);
    const d = this.defaults[li][ground ? 'ground' : 'wall'];
    for (const k of NUMBERS) P[k] = d[k];
    let c = Math.cos(d.dir * 2);
    let s = Math.sin(d.dir * 2);
    P.ldx = 0; P.ldy = 0; P.ldz = 0;
    P.native = d.native;
    const ld0 = d.ld;
    if (ld0) { P.ldx = ld0.x; P.ldy = ld0.y; P.ldz = ld0.z; }
    for (const a of this.areas) {
      const w = areaWeight(a, x, y, z);
      if (w <= 0) continue;
      const o = ground ? a.ground : a.walls;
      for (const k of o.keys) P[k] += (o[k] - P[k]) * w;
      if (o.dir !== undefined) {
        c += (Math.cos(o.dir * 2) - c) * w;
        s += (Math.sin(o.dir * 2) - s) * w;
      }
      if (o.ld) {
        P.ldx += (o.ld.x - P.ldx) * w;
        P.ldy += (o.ld.y - P.ldy) * w;
        P.ldz += (o.ld.z - P.ldz) * w;
      }
    }
    P.dc = c;
    P.ds = s;
    return P;
  }

  // One stroke on a wall (a along the wall, b up it, d the wall's plane), in metres.
  wallStroke(face, a, b, d, ang, len, w, bend, lit, r, g, h, keepRot = true) {
    const F = FACE[face];
    const su = a + d * MAP.shear;
    const C = SHEET_C.wall;
    const sx = 0.25 * dwarp(su, C);
    const sy = 1 / DY;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const k = Math.hypot(ca * sx, sa * sy);
    const rot = ((ang - P.native) / Math.PI + 0.5);
    this.layers[F.layer].add(F.half + 0.25 * warp(su, C), (b - MAP.y0) / DY, Math.atan2(sa * sy, ca * sx), len * k, (w * sx * sy) / k, bend, lit, r, g, h, keepRot ? rot - Math.floor(rot) : -1);
  }

  // One stroke on what faces up. a is x, b is z, at height y.
  upStroke(a, b, y, ang, len, w, bend, lit, r, g, h, keepRot = true) {
    const su = a + liftX(y);
    const sv = b + liftZ(y);
    const C = SHEET_C.ground;
    const sx = 0.5 * dwarp(su, C);
    const sy = 0.5 * dwarp(sv, C);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const k = Math.hypot(ca * sx, sa * sy);
    const rot = ((ang - P.native) / Math.PI + 0.5);
    this.layers[2 + levelIndexAt(this.LEVELS, y)].add(0.5 + 0.5 * warp(su, C), 0.5 + 0.5 * warp(sv, C), Math.atan2(sa * sy, ca * sx), len * k, (w * sx * sy) / k, bend, lit, r, g, h, keepRot ? rot - Math.floor(rot) : -1);
  }

  // Which way a stroke runs here. a, b are in the plane in metres. seed keeps two walls apart.
  flow(a, b, seed) {
    const sc = 1 / (9 * Math.max(P.size, 0.6));
    const A = a * sc + seed;
    const B = b * sc - seed * 0.7;
    // The base direction, wandering slowly, then a little faster.
    const wob = (noise(A, B) - 0.5) * 3.2 + (noise(A * 3.1 + 7, B * 3.1) - 0.5) * 1.1;
    let c = P.dc;
    let s = P.ds;
    const len = Math.hypot(c, s) || 1;
    let ang = Math.atan2(s / len, c / len) * 0.5 + wob * P.wander;
    if (P.curl > 0.01) {
      // Curl: the strokes turn around the hills and hollows of a slow field, into eddies.
      const e = 0.2;
      const q = sc * 0.55;
      const h = (x, y) => noise(x * q + seed * 3, y * q) + noise(x * q * 2.3, y * q * 2.3 + seed) * 0.45;
      const gx = (h(a + e / q, b) - h(a - e / q, b));
      const gy = (h(a, b + e / q) - h(a, b - e / q));
      const curlA = Math.atan2(-gx, gy);
      c = Math.cos(ang * 2) * (1 - P.curl) + Math.cos(curlA * 2) * P.curl;
      s = Math.sin(ang * 2) * (1 - P.curl) + Math.sin(curlA * 2) * P.curl;
      ang = Math.atan2(s, c) * 0.5;
    }
    return ang;
  }

  // The stroke's value and color from what's around it. n is the surface's normal.
  tone(a, b, seed, n, spreadK, ang = 0) {
    const { rnd } = this;
    const sc = 1 / (16 * Math.max(P.size, 0.7));
    const big = (noise(a * sc + seed * 2, b * sc) - 0.5) * 2;
    const mid = (noise(a * sc * 3 + 11, b * sc * 3 - seed) - 0.5) * 2;
    const facing = n[0] * P.ldx + n[1] * P.ldy + n[2] * P.ldz;
    TONE.r = 0.5 + P.value + (big * 0.65 + mid * 0.35) * P.masses + (rnd() - 0.5) * P.spread * spreadK + facing * P.light;
    // Ribbons of value run along the flow, a few metres across, the way the dome's do.
    const band = Math.sin((b * Math.cos(ang) - a * Math.sin(ang)) * 1.7 + big * 4);
    TONE.h = P.hue + (rnd() - 0.5) * P.hueSpread + P.ribbon * band * 0.36 + facing * P.lightHue;
    return TONE;
  }

  // ---------- the surfaces ----------
  // Paint a rectangle of a wall, stroke by stroke, following its edges. It's asked what the place
  // is like once per few metres, not per stroke: the asking is what takes the time at load.
  // bands: heights where something runs across the wall (a beam), and strokes lie along it.
  paintWall(face, a0, a1, b0, b1, d, detail, bands = null) {
    const { rnd } = this;
    const F = FACE[face];
    if ((a1 - a0) * (b1 - b0) < 4) return;
    const seed = hash2(Math.round(d * 3) + 77, Math.round(a0 * 3)) * 40 + F.half * 10 + F.layer * 5;
    const scale = DETAIL[detail].size;
    const onX = face[1] === 'x';
    for (const pass of DETAIL[detail].passes) {
      const cs = Math.max(2.5, pass.l * scale * 1.2);
      const nx = Math.max(1, Math.round((a1 - a0) / cs));
      const ny = Math.max(1, Math.round((b1 - b0) / cs));
      const ca = (a1 - a0) / nx;
      const cb = (b1 - b0) / ny;
      for (let cj = 0; cj < ny; cj++) {
        for (let ci = 0; ci < nx; ci++) {
          const ma = a0 + (ci + 0.5) * ca;
          const mb = b0 + (cj + 0.5) * cb;
          if (onX) this.charAt(false, d, mb, ma);
          else this.charAt(false, ma, mb, d);
          const sz = scale * P.size;
          const nf = ((ca * cb) / (4 * pass.l * pass.w * sz * sz)) * pass.cover;
          const n = Math.floor(nf) + (rnd() < nf % 1 ? 1 : 0);
          const reach = pass.l * sz * 0.9;
          for (let i = 0; i < n; i++) {
            const a = ma + (rnd() - 0.5) * ca;
            const b = mb + (rnd() - 0.5) * cb;
            const edgeA = Math.min(a - a0, a1 - a);
            const edgeB = Math.min(b - b0, b1 - b);
            let ang = this.flow(a, b, seed);
            // Up the corners, along the eaves and the foot, along a beam.
            const toUp = (1 - smooth(0, reach, edgeA)) * P.edge;
            let toAcross = (1 - smooth(0, reach * 0.7, edgeB)) * P.edge;
            if (bands) for (const y0 of bands) toAcross = Math.max(toAcross, (1 - smooth(0, reach * 0.5, Math.abs(b - y0))) * P.edge);
            ang = turnTo(ang, Math.PI / 2, toUp * 0.8);
            ang = turnTo(ang, 0, toAcross * 0.9);
            const T = this.tone(a, b, seed, F.n, pass.spread, ang);
            // Paint gathers in the dark under an eave and thins on the way down.
            const eave = 1 - smooth(0, 1.7, b1 - b);
            this.wallStroke(face, a, b, d, ang, rr(rnd, pass.l) * sz * P.long, rr(rnd, pass.w) * sz, (rnd() - 0.5) * 0.5, pass.lit * P.lit, T.r - eave * 0.1 * P.edge, 0.5 + (rnd() - 0.5) * 0.14, T.h, !pass.small);
          }
        }
      }
    }
  }

  // Paint a rectangle of what faces up. fromCenter runs strokes out from the spire's axis, the way
  // water runs off a roof.
  paintUp(x0, x1, z0, z1, y, detail, edges = true, fromCenter = false) {
    const { rnd } = this;
    if ((x1 - x0) * (z1 - z0) < 2) return;
    const seed = hash2(Math.round(y), Math.round(x0)) * 40 + 3;
    const scale = DETAIL[detail].size;
    for (const pass of DETAIL[detail].passes) {
      const cs = Math.max(2.5, pass.l * scale * 1.2);
      const nx = Math.max(1, Math.round((x1 - x0) / cs));
      const ny = Math.max(1, Math.round((z1 - z0) / cs));
      const ca = (x1 - x0) / nx;
      const cb = (z1 - z0) / ny;
      for (let cj = 0; cj < ny; cj++) {
        for (let ci = 0; ci < nx; ci++) {
          const ma = x0 + (ci + 0.5) * ca;
          const mb = z0 + (cj + 0.5) * cb;
          this.charAt(true, ma, y, mb);
          const sz = scale * P.size;
          const nf = ((ca * cb) / (4 * pass.l * pass.w * sz * sz)) * pass.cover;
          const n = Math.floor(nf) + (rnd() < nf % 1 ? 1 : 0);
          const reach = pass.l * sz * 0.8;
          for (let i = 0; i < n; i++) {
            const a = ma + (rnd() - 0.5) * ca;
            const b = mb + (rnd() - 0.5) * cb;
            let ang = this.flow(a, b, seed);
            if (edges) {
              ang = turnTo(ang, Math.PI / 2, (1 - smooth(0, reach, Math.min(a - x0, x1 - a))) * P.edge);
              ang = turnTo(ang, 0, (1 - smooth(0, reach, Math.min(b - z0, z1 - b))) * P.edge);
            }
            if (fromCenter) ang = turnTo(ang, Math.abs(a) > Math.abs(b) ? 0 : Math.PI / 2, 0.85);
            const T = this.tone(a, b, seed, UP_N, pass.spread, ang);
            this.upStroke(a, b, y, ang, rr(rnd, pass.l) * sz * P.long, rr(rnd, pass.w) * sz, (rnd() - 0.5) * 0.5, pass.lit * P.lit, T.r, 0.5 + (rnd() - 0.5) * 0.12, T.h, !pass.small);
          }
        }
      }
    }
  }

  // A thin coat over the whole of every sheet first, for whatever the boxes below don't reach:
  // the far parts of the street, tower roofs, props standing out from a wall. Sized in the map's own units.
  fill() {
    const { rnd } = this;
    this.layers.forEach((S, i) => {
      const li = i < 2 ? -1 : i - 2;
      for (const [count, l, w, spreadK, lit] of [[1500, 0.022, 0.0075, 0.8, 0.14], [3800, 0.011, 0.0032, 1.1, 0.3]]) {
        for (let n = 0; n < count; n++) {
          const u = rnd();
          const v = rnd();
          const y = li < 0 ? MAP.y0 + v * DY : [20, 75, 140][li];
          const dk = this.defaults[levelIndexAt(this.LEVELS, y)][li < 0 ? 'wall' : 'ground'];
          const wob = (noise(u * 26 + i * 9, v * 26) - 0.5) * 3 * dk.wander;
          const ang = dk.dir + wob;
          const r = 0.5 + dk.value + (noise(u * 9 + i, v * 9) - 0.5) * 2 * dk.masses + (rnd() - 0.5) * dk.spread * spreadK;
          const h = dk.hue + (rnd() - 0.5) * dk.hueSpread;
          const rot = (ang - dk.native) / Math.PI + 0.5;
          S.add(u, v, ang, l * (0.7 + rnd() * 0.6), w * (0.7 + rnd() * 0.6), (rnd() - 0.5) * 0.4, lit, r, 0.5 + (rnd() - 0.5) * 0.14, h, spreadK > 1 ? -1 : rot - Math.floor(rot));
        }
      }
    });
  }

  paintSurfaces() {
    const { level } = this;
    this.fill();
    // Far things first: where two walls share a part of a sheet, the nearer one to the climb wins.
    const order = { tower: 0, mass: 1, pillar: 2, body: 3 };
    const walls = level.boxes.filter((b) => b.kind in order).sort((p, q) => order[p.kind] - order[q.kind]);
    for (const b of walls) {
      const detail = b.kind === 'tower' ? 2 : b.kind === 'mass' ? 1 : 0;
      const bands = b.kind === 'body' ? [b.minY + 4.25, b.minY + 5.4] : null;
      const step = b.kind === 'body' ? 99 : b.kind === 'pillar' ? 14 : 30;
      for (let y0 = Math.max(b.minY, 0); y0 < b.maxY; y0 += step) {
        const y1 = Math.min(b.maxY, y0 + step);
        this.paintWall('+x', b.minZ, b.maxZ, y0, y1, b.maxX, detail, bands);
        this.paintWall('-x', b.minZ, b.maxZ, y0, y1, b.minX, detail, bands);
        this.paintWall('+z', b.minX, b.maxX, y0, y1, b.maxZ, detail, bands);
        this.paintWall('-z', b.minX, b.maxX, y0, y1, b.minZ, detail, bands);
      }
    }
    // What faces up: the street near the climb, then each floor of the spire and each deck. Floors
    // lie along the boards. The roof below each runs out over the lip.
    this.paintUp(-40, 40, 20, 96, 0, 1, false);
    for (const b of level.boxes) {
      if (b.kind === 'slab') {
        const h = b.maxX;
        const q = h * 0.6;
        const y = b.maxY;
        this.paintUp(-h, h, q, h, y, 0);
        this.paintUp(-h, h, -h, -q, y, 0);
        this.paintUp(q, h, -q, q, y, 0);
        this.paintUp(-h, -q, -q, q, y, 0);
        const o = h + 3;
        this.paintUp(-o, o, h, o, y - 1, 1, false, true);
        this.paintUp(-o, o, -o, -h, y - 1, 1, false, true);
        this.paintUp(h, o, -h, h, y - 1, 1, false, true);
        this.paintUp(-o, -h, -h, h, y - 1, 1, false, true);
      } else if (b.kind === 'deck' || b.kind === 'raft') {
        const skirt = 3.2;
        this.paintUp(b.minX, b.maxX, b.minZ, b.maxZ, b.maxY, 0);
        this.paintUp(b.minX - skirt, b.maxX + skirt, b.maxZ, b.maxZ + skirt, b.maxY - 1, 1, false, true);
        this.paintUp(b.minX - skirt, b.maxX + skirt, b.minZ - skirt, b.minZ, b.maxY - 1, 1, false, true);
      }
    }
  }

  // ---------- the mood ----------
  // Every voxel a mark touches. reach is its half size, in metres. fn(voxel index, x, y, z).
  forVoxels(minX, maxX, minY, maxY, minZ, maxZ, fn) {
    const [NX, NZ, NY] = MOOD_SIZE;
    const C = SHEET_C.mood;
    const toI = (s, N) => Math.floor((warp(s, C) * 0.5 + 0.5) * N);
    const fromI = (i, N) => {
      const t = ((i + 0.5) / N) * 2 - 1; // warp value
      const q = t / C;
      return (MAP.K * q) / (1 - Math.abs(q));
    };
    const i0 = Math.max(0, toI(minX, NX));
    const i1 = Math.min(NX - 1, toI(maxX, NX));
    const k0 = Math.max(0, toI(minZ, NZ));
    const k1 = Math.min(NZ - 1, toI(maxZ, NZ));
    const j0 = Math.max(0, Math.floor(((minY - MAP.y0) / DY) * NY));
    const j1 = Math.min(NY - 1, Math.floor(((maxY - MAP.y0) / DY) * NY));
    for (let j = j0; j <= j1; j++) {
      const y = MAP.y0 + ((j + 0.5) / NY) * DY;
      for (let k = k0; k <= k1; k++) {
        const z = fromI(k, NZ);
        for (let i = i0; i <= i1; i++) {
          fn((i + (k + j * NZ) * NX) * 4, fromI(i, NX), y, z);
        }
      }
    }
  }

  writeAreas() {
    const M = this.mood;
    for (const a of this.areas) {
      const t = a.tint ?? [1, 1, 1];
      const v = a.mood ?? 0;
      this.forVoxels(a.min[0], a.max[0], a.min[1], a.max[1], a.min[2], a.max[2], (i, x, y, z) => {
        const w = areaWeight(a, x, y, z);
        if (w <= 0) return;
        M[i] += (t[0] * 0.5 - M[i]) * w;
        M[i + 1] += (t[1] * 0.5 - M[i + 1]) * w;
        M[i + 2] += (t[2] * 0.5 - M[i + 2]) * w;
        M[i + 3] += (0.5 + v * 0.5 - M[i + 3]) * w;
      });
    }
  }

  // The mood where the camera is, for the air and the sky. Writes out: r, g, b, value.
  moodAt(p, out) {
    const [NX, NZ, NY] = MOOD_SIZE;
    const C = SHEET_C.mood;
    const idx = (s, N) => Math.max(0, Math.min(N - 1, Math.floor((warp(s, C) * 0.5 + 0.5) * N)));
    const j = Math.max(0, Math.min(NY - 1, Math.floor(((p.y - MAP.y0) / DY) * NY)));
    const i = (idx(p.x, NX) + (idx(p.z, NZ) + j * NZ) * NX) * 4;
    const D = this.moodData;
    out[0] = (D[i] / 255) * 2;
    out[1] = (D[i + 1] / 255) * 2;
    out[2] = (D[i + 2] / 255) * 2;
    out[3] = (D[i + 3] / 255) * 2 - 1;
    return out;
  }

  // A painter's hand, for one level's `compose`.
  painter(ctx) { return new Hand(this, ctx); }

  // ---------- the bake ----------
  bake(renderer, U) {
    const sheet = (w, n) => {
      const rt = new THREE.WebGLArrayRenderTarget(w, SHEET_SIZE, n, {
        type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false,
        minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
        wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, anisotropy: 2,
      });
      rt.texture.mipmapsAutoUpdate = false;
      return rt;
    };
    const walls = sheet(Math.min(WALL_WIDTH, renderer.capabilities.maxTextureSize), 2);
    const up = sheet(SHEET_SIZE, LAYERS - 2);
    // Three multiplies the clear color by its alpha on a premultiplied canvas, and this one is .5.
    const g = renderer.getContext().getContextAttributes().premultipliedAlpha ? 1 : 0.5;
    this.layers.forEach((S, i) => {
      const rt = i < 2 ? walls : up;
      const layer = i < 2 ? i : i - 2;
      if (layer === rt.depth - 1) rt.texture.mipmapsAutoUpdate = true;
      bakeStrokes(renderer, S, SHEET_SIZE, { clear: [g, g, g, 0.5], mode: 2, light: [-0.6, 0.8], into: rt, layer });
    });
    this.strokeCount = this.layers.reduce((n, S) => n + S.n, 0);
    if (typeof window !== 'undefined') window.__areaLayerStrokes = this.layers.map((S) => S.n);
    U.sheet.value = up.texture;
    U.sheetWalls.value = walls.texture;

    const [NX, NZ, NY] = MOOD_SIZE;
    const data = new Uint8Array(NX * NZ * NY * 4);
    for (let i = 0; i < data.length; i++) data[i] = Math.round(clamp01(this.mood[i]) * 255);
    const tex = new THREE.Data3DTexture(data, NX, NZ, NY);
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.wrapR = THREE.ClampToEdgeWrapping;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    renderer.initTexture(tex);
    U.mood.value = tex;
    this.moodData = data;
    // The stroke lists are done with.
    this.layers = null;
    this.mood = null;
  }
}

const TONE = { r: 0.5, h: 0.5 };
const rr = (rnd, m) => m * (0.65 + rnd() * 0.7);
// Turn an angle (strokes have no front or back) toward another by k.
function turnTo(a, target, k) {
  if (k <= 0.001) return a;
  const c = Math.cos(a * 2) * (1 - k) + Math.cos(target * 2) * k;
  const s = Math.sin(a * 2) * (1 - k) + Math.sin(target * 2) * k;
  return Math.atan2(s, c) * 0.5;
}

// How a wall is laid, by how close you ever get to it. Half sizes, in metres.
const NEAR_PASSES = [
  { l: 2.3, w: 0.5, cover: 1.2, lit: 0.16, spread: 0.55 },
  { l: 1.05, w: 0.22, cover: 0.85, lit: 0.3, spread: 0.95 },
  { l: 0.48, w: 0.1, cover: 0.2, lit: 0.42, spread: 1.25, small: true },
];
const DETAIL = [
  { size: 1, passes: NEAR_PASSES },
  { size: 1.55, passes: NEAR_PASSES.slice(0, 2) },
  { size: 2.5, passes: NEAR_PASSES.slice(0, 2).map((p) => ({ ...p, cover: p.cover * 0.8 })) },
];

// ---------- the hand: what a level's compose(p) can do ----------
// Everything takes world metres. face is '+x', '-x', '+z', '-z' (the way the wall looks) or 'up'.
class Hand {
  constructor(art, ctx) {
    this.art = art;
    this.ctx = ctx;
    this.rnd = makeRng(9901 + (ctx.from === -Infinity ? 0 : Math.round(ctx.from)));
  }

  // A stroke's plane: returns to(u, v, ang, len, w, bend, lit, r, g, h), with u and v measured from (x, y, z).
  plane(face, x, y, z) {
    const { art } = this;
    if (face === 'up') {
      art.charAt(true, x, y, z);
      return (u, v, ang, len, w, bend, lit, r, h) => art.upStroke(x + u, z + v, y, ang, len, w, bend, lit, r, 0.5, h);
    }
    art.charAt(false, x, y, z);
    if (face[1] === 'x') return (u, v, ang, len, w, bend, lit, r, h) => art.wallStroke(face, z + u, y + v, x, ang, len, w, bend, lit, r, 0.5, h);
    return (u, v, ang, len, w, bend, lit, r, h) => art.wallStroke(face, x + u, y + v, z, ang, len, w, bend, lit, r, 0.5, h);
  }

  // One big hand-placed stroke. angle: 0 along the wall, PI / 2 up it (on 'up', 0 along x, PI / 2 along z).
  stroke(face, x, y, z, { angle = Math.PI / 2, len = 2.5, w = 0.5, value = 0.7, hue = 0.5, bend = 0, lit = 0.3 } = {}) {
    this.plane(face, x, y, z)(0, 0, angle, len, w, bend, lit, value, hue);
  }

  // A long gesture along a line of points [[u, v], ...] from (x, y, z): many strokes, each a bit
  // over the last, a sweep of the arm. value and hue can be functions of how far along, 0 to 1.
  sweep(face, x, y, z, points, { w = 0.6, value = 0.7, hue = 0.5, density = 1, jitter = 0.5, lit = 0.28, passes = 2 } = {}) {
    const { rnd } = this;
    const to = this.plane(face, x, y, z);
    const val = typeof value === 'function' ? value : () => value;
    const hu = typeof hue === 'function' ? hue : () => hue;
    let total = 0;
    for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    let run = 0;
    for (let i = 1; i < points.length; i++) {
      const [u0, v0] = points[i - 1];
      const [u1, v1] = points[i];
      const L = Math.hypot(u1 - u0, v1 - v0);
      const ang = Math.atan2(v1 - v0, u1 - u0);
      const n = Math.max(2, Math.round((L / (w * 1.2)) * density * passes));
      for (let j = 0; j < n; j++) {
        const t = rnd();
        const side = (rnd() - 0.5) * 2 * w * jitter * 1.6;
        const k = (run + t * L) / (total || 1);
        to(u0 + (u1 - u0) * t - Math.sin(ang) * side, v0 + (v1 - v0) * t + Math.cos(ang) * side, ang + (rnd() - 0.5) * 0.22, w * (2.2 + rnd() * 1.8), w * (0.55 + rnd() * 0.5), (rnd() - 0.5) * 0.3, lit, val(k) + (rnd() - 0.5) * 0.12, hu(k) + (rnd() - 0.5) * 0.2);
      }
      run += L;
    }
  }

  // A curl of strokes winding in to a point. value(k, arm) and hue(k, arm): k is 0 at the rim, 1 at the eye.
  swirl(face, x, y, z, { reach = 6, sense = 1, arms = 3, n = 0, w = 0.22, l = 0.8, value = (k, arm) => 0.42 + 0.3 * arm + 0.2 * k, hue = (k, arm) => 0.5 + (arm - 0.5) * 0.5, lit = 0.34 } = {}) {
    const { rnd } = this;
    const to = this.plane(face, x, y, z);
    const count = n || Math.round(reach * reach * 22);
    for (let i = 0; i < count; i++) {
      const k = Math.sqrt(rnd());
      const r = reach * (1 - k * 0.94);
      const band = rnd() * Math.PI * 2;
      const a = band + sense * Math.log(r / reach + 0.05) * 1.4;
      const arm = 0.5 + 0.5 * Math.sin(band * arms);
      if (rnd() > 0.34 + arm * 0.66) continue;
      to(Math.cos(a) * r, Math.sin(a) * r, a + (sense * Math.PI) / 2 + (rnd() - 0.5) * 0.3, l * (0.7 + rnd() * 0.6) * (0.6 + 0.6 * (1 - k)), w * (0.7 + rnd() * 0.6) * (0.6 + 0.6 * (1 - k)), 0.28 * sense, lit, value(k, arm), hue(k, arm));
    }
  }

  // Rings of short strokes on a surface, the way a lamp shines here. list: [radius, value, hue, width].
  rings(face, x, y, z, list, { len = 0.5, lit = 0.34, broken = 0.2 } = {}) {
    const { rnd } = this;
    const to = this.plane(face, x, y, z);
    for (const [R, value, hue, w] of list) {
      const n = Math.max(5, Math.round((Math.PI * 2 * R) / (len * 1.5)));
      for (let i = 0; i < n; i++) {
        if (rnd() < broken) continue;
        const a = (i / n) * Math.PI * 2 + rnd() * 0.3;
        const r = R * (0.95 + rnd() * 0.1);
        to(Math.cos(a) * r, Math.sin(a) * r, a + Math.PI / 2, len * (0.8 + rnd() * 0.5), w * (0.75 + rnd() * 0.5), 0.2, lit, value + (rnd() - 0.5) * 0.08, hue + (rnd() - 0.5) * 0.1);
      }
    }
  }

  // ---- shapes in the mood: they lie across every surface there, walls, floors and props alike ----
  // Light with color in it: a pool on a wall, a glow in a room.
  pool(x, y, z, r, color, k = 0.5, { squash = 1 } = {}) { this.bump(x, y, z, r, r * squash, r, color, k, 0.85); }

  // A dark mass: to frame a view, to hold the eye off something. color is what's in its shadow.
  dark(x, y, z, r, k = 0.6, { color = null, squash = 1, rx = r, rz = r } = {}) { this.bump(x, y, z, rx, r * squash, rz, color, -k, 0.6); }

  // Color without value.
  wash(x, y, z, rx, ry, rz, color, k = 0.7) { this.bump(x, y, z, rx, ry, rz, color, 0, k); }

  bump(x, y, z, rx, ry, rz, color, v, cMix) {
    const M = this.art.mood;
    let tr = 0;
    let tg = 0;
    let tb = 0;
    if (color !== null && color !== undefined) {
      const c = new THREE.Color(color);
      const lum = Math.max(0.04, c.r * 0.3 + c.g * 0.59 + c.b * 0.11);
      tr = Math.min(1, (c.r / lum) * 0.5);
      tg = Math.min(1, (c.g / lum) * 0.5);
      tb = Math.min(1, (c.b / lum) * 0.5);
    }
    const has = color !== null && color !== undefined;
    this.art.forVoxels(x - rx * 1.6, x + rx * 1.6, y - ry * 1.6, y + ry * 1.6, z - rz * 1.6, z + rz * 1.6, (i, X, Y, Z) => {
      const dx = (X - x) / rx;
      const dy = (Y - y) / ry;
      const dz = (Z - z) / rz;
      const q = dx * dx + dy * dy + dz * dz;
      if (q > 2.56) return;
      // Flat inside and quick at the edge: a shape, not a glow.
      const g = 1 - smooth(0.25, 2.2, q);
      if (has) {
        const m = g * cMix;
        M[i] += (tr - M[i]) * m;
        M[i + 1] += (tg - M[i + 1]) * m;
        M[i + 2] += (tb - M[i + 2]) * m;
      }
      M[i + 3] += v * 0.5 * g;
    });
  }

  // ---- in the air: sprites, one draw for a level, turning slowly. They cost by the pixels they cover. ----
  curl(x, y, z, size, color, k = 0.14) { this.ctx.sprites.add(x, y, z, size, color, HALO.SWIRL, k); }
  lamp(x, y, z, size, color, k = 0.4) { this.ctx.sprites.add(x, y, z, size, color, HALO.LAMP, k); }
}

