// What crawling things stand on. The level is axis-aligned boxes, so a surface is a box
// and one of six directions. Pure, and cheap enough for a Durable Object at 30 Hz:
// its own coarse grid, no allocation per query. The server moves bodies with this and
// the client plants feet with it, so both agree where the ground is.
// The curved roofs are the same shells a player stands on (shared/sim.js): a top and an
// underside over each column. Crawling things walk on their tiles and under their eaves.
import { eachRoofShell } from './sim.js';

export const NORMALS = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
export const normalCode = (axis, sign) => (axis === 1 ? (sign > 0 ? 0 : 1) : axis === 0 ? (sign > 0 ? 2 : 3) : (sign > 0 ? 4 : 5));

const CELL = 10;
const grids = new WeakMap();
const key = (cx, cz) => (cx + 4096) * 8192 + (cz + 4096);
const EMPTY = [];

function gridFor(level) {
  let g = grids.get(level);
  if (g) return g;
  g = { cells: new Map(), large: [] };
  for (const b of level.boxes) {
    if (b.hidden) continue;
    if (b.maxX - b.minX > 100 || b.maxZ - b.minZ > 100) { g.large.push(b); continue; }
    for (let cx = Math.floor(b.minX / CELL); cx <= Math.floor(b.maxX / CELL); cx++) {
      for (let cz = Math.floor(b.minZ / CELL); cz <= Math.floor(b.maxZ / CELL); cz++) {
        const k = key(cx, cz);
        let list = g.cells.get(k);
        if (!list) { list = []; g.cells.set(k, list); }
        list.push(b);
      }
    }
  }
  grids.set(level, g);
  return g;
}

export function solidAt(level, x, y, z) {
  const g = gridFor(level);
  for (const b of g.large) if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY && z >= b.minZ && z <= b.maxZ) return b;
  const list = g.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? EMPTY;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY && z >= b.minZ && z <= b.maxZ) return b;
  }
  return null;
}

// Distance from a point to the nearest face along one axis, up to max, or -1.
function faceDist(b, x, y, z, axis, sign, max, best) {
  if (axis !== 0 && (x < b.minX || x > b.maxX)) return best;
  if (axis !== 1 && (y < b.minY || y > b.maxY)) return best;
  if (axis !== 2 && (z < b.minZ || z > b.maxZ)) return best;
  const o = axis === 0 ? x : axis === 1 ? y : z;
  const lo = axis === 0 ? b.minX : axis === 1 ? b.minY : b.minZ;
  const hi = axis === 0 ? b.maxX : axis === 1 ? b.maxY : b.maxZ;
  const t = sign > 0 ? lo - o : o - hi;
  if (t < -1e-4 || t > max) return best;
  return best < 0 || t < best ? Math.max(0, t) : best;
}

export function probeAxis(level, x, y, z, axis, sign, max) {
  const g = gridFor(level);
  let best = axis === 1 ? probeRoof(level, x, y, z, sign, max) : -1;
  for (const b of g.large) best = faceDist(b, x, y, z, axis, sign, max, best);
  const ex = axis === 0 ? x + sign * max : x;
  const ez = axis === 2 ? z + sign * max : z;
  const k0 = key(Math.floor(x / CELL), Math.floor(z / CELL));
  const k1 = key(Math.floor(ex / CELL), Math.floor(ez / CELL));
  const a = g.cells.get(k0) ?? EMPTY;
  for (let i = 0; i < a.length; i++) best = faceDist(a[i], x, y, z, axis, sign, max, best);
  if (k1 !== k0) {
    const c = g.cells.get(k1) ?? EMPTY;
    for (let i = 0; i < c.length; i++) best = faceDist(c[i], x, y, z, axis, sign, max, best);
  }
  return best;
}

// ---------- roofs ----------
// What the last roof query found. Read it straight after the call.
export const RS = { roof: null, top: 0, under: 0 };

// Straight up or down to a roof's tiles: its top from above, its underside from below.
function probeRoof(level, x, y, z, sign, max) {
  let best = -1;
  eachRoofShell(level, x, z, (r, top, under) => {
    const t = sign < 0 ? y - top : under - y;
    if (t >= -1e-4 && t <= max && (best < 0 || t < best)) best = Math.max(0, t);
  });
  return best;
}

// The roof whose tiles are around this point, padded by pad. null if none.
export function roofAt(level, x, y, z, pad = 0) {
  RS.roof = null;
  eachRoofShell(level, x, z, (r, top, under) => {
    if (y < top + pad && y > under - pad) { RS.roof = r; RS.top = top; RS.under = under; return true; }
    return false;
  });
  return RS.roof;
}

// The highest roof top over (x, z) between lo and hi, or -Infinity.
export function roofTop(level, x, z, lo, hi) {
  let best = -Infinity;
  RS.roof = null;
  eachRoofShell(level, x, z, (r, top, under) => {
    if (top >= lo && top <= hi && top > best) { best = top; RS.roof = r; RS.top = top; RS.under = under; }
  });
  return best;
}

// The lowest roof underside over (x, z) between lo and hi, or Infinity.
export function roofUnder(level, x, z, lo, hi) {
  let best = Infinity;
  RS.roof = null;
  eachRoofShell(level, x, z, (r, top, under) => {
    if (under >= lo && under <= hi && under < best) { best = under; RS.roof = r; RS.top = top; RS.under = under; }
  });
  return best;
}

// How far out of a roof's outline (x, z) is, as a fraction of its overhang: 0 at the wall, 1 at the lip.
// ox, oz is the way out from the nearest side.
export const RL = { k: 0, ox: 0, oz: 0 };
export function roofReach(r, x, z) {
  const rx = x - r.cx;
  const rz = z - r.cz;
  const ax = Math.abs(rx) - r.hx;
  const az = Math.abs(rz) - r.hz;
  if (ax > az) { RL.k = ax / r.over; RL.ox = Math.sign(rx) || 1; RL.oz = 0; } else { RL.k = az / r.over; RL.ox = 0; RL.oz = Math.sign(rz) || 1; }
  return RL;
}

// ---------- keeping a body out of things ----------
// Pushes a sphere at p (x, y, z, radius r) out of every box and roof it's in, along the shortest
// way out. Returns how far it moved. The normal of the last push is left in PN.
export const PN = { x: 0, y: 1, z: 0 };
export function pushClear(level, p, r) {
  const g = gridFor(level);
  let moved = 0;
  for (let pass = 0; pass < 2; pass++) {
    const before = moved;
    const x0 = Math.floor((p.x - r) / CELL);
    const x1 = Math.floor((p.x + r) / CELL);
    const z0 = Math.floor((p.z - r) / CELL);
    const z1 = Math.floor((p.z + r) / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = g.cells.get(key(cx, cz)) ?? EMPTY;
        for (let i = 0; i < list.length; i++) moved += pushBox(level, list[i], p, r);
      }
    }
    for (let i = 0; i < g.large.length; i++) moved += pushBox(level, g.large[i], p, r);
    // Tiles: up through the top or down out of the underside, whichever is nearer.
    eachRoofShell(level, p.x, p.z, (rf, top, under) => {
      if (p.y >= top + r || p.y <= under - r) return false;
      const up = top + r - p.y;
      const down = p.y - (under - r);
      if (up <= down) { p.y = top + r; PN.x = 0; PN.y = 1; PN.z = 0; moved += up; } else { p.y = under - r; PN.x = 0; PN.y = -1; PN.z = 0; moved += down; }
      return false;
    });
    if (moved === before) break;
  }
  return moved;
}

const EXIT = [0, 0, 0, 0, 0, 0];
function pushBox(level, b, p, r) {
  if (p.x < b.minX - r || p.x > b.maxX + r || p.y < b.minY - r || p.y > b.maxY + r || p.z < b.minZ - r || p.z > b.maxZ + r) return 0;
  const cx = Math.max(b.minX, Math.min(b.maxX, p.x));
  const cy = Math.max(b.minY, Math.min(b.maxY, p.y));
  const cz = Math.max(b.minZ, Math.min(b.maxZ, p.z));
  let dx = p.x - cx; let dy = p.y - cy; let dz = p.z - cz;
  const d = Math.hypot(dx, dy, dz);
  if (d >= r) return 0;
  if (d > 1e-4) {
    dx /= d; dy /= d; dz /= d;
    p.x = cx + dx * r; p.y = cy + dy * r; p.z = cz + dz * r;
    PN.x = dx; PN.y = dy; PN.z = dz;
    return r - d;
  }
  // The center is inside: out through the nearest face that comes out into the open, so a body
  // deep in a stack of boxes doesn't bounce between two of them.
  EXIT[0] = p.x - b.minX; EXIT[1] = b.maxX - p.x; EXIT[2] = p.y - b.minY; EXIT[3] = b.maxY - p.y; EXIT[4] = p.z - b.minZ; EXIT[5] = b.maxZ - p.z;
  let m = -1;
  let first = 0;
  for (let k = 1; k < 6; k++) if (EXIT[k] < EXIT[first]) first = k;
  for (let tries = 0; tries < 6 && m < 0; tries++) {
    let k0 = -1;
    for (let k = 0; k < 6; k++) if (EXIT[k] >= 0 && (k0 < 0 || EXIT[k] < EXIT[k0])) k0 = k;
    if (k0 < 0) break;
    const s0 = k0 & 1 ? 1 : -1;
    const ex = k0 < 2 ? (s0 > 0 ? b.maxX : b.minX) + s0 * r : p.x;
    const ey = k0 >= 2 && k0 < 4 ? (s0 > 0 ? b.maxY : b.minY) + s0 * r : p.y;
    const ez = k0 >= 4 ? (s0 > 0 ? b.maxZ : b.minZ) + s0 * r : p.z;
    if (!solidAt(level, ex, ey, ez)) m = k0;
    else EXIT[k0] = -1;
  }
  if (m < 0) m = first;
  const dist = [p.x - b.minX, b.maxX - p.x, p.y - b.minY, b.maxY - p.y, p.z - b.minZ, b.maxZ - p.z][m];
  const s = m & 1 ? 1 : -1;
  PN.x = 0; PN.y = 0; PN.z = 0;
  if (m < 2) { p.x = (s > 0 ? b.maxX : b.minX) + s * r; PN.x = s; } else if (m < 4) { p.y = (s > 0 ? b.maxY : b.minY) + s * r; PN.y = s; } else { p.z = (s > 0 ? b.maxZ : b.minZ) + s * r; PN.z = s; }
  return dist + r;
}

// ---------- the nearest surface ----------
// How far p is from the nearest box or roof within reach, and the way out from it (SN.x, y, z),
// which rounds off at an edge. false if nothing is that close. Allocates nothing.
export const SN = { x: 0, y: 1, z: 0, d: 0 };
export function nearestSurface(level, x, y, z, reach) {
  const g = gridFor(level);
  let best = reach;
  let found = false;
  const near = (b) => {
    if (x < b.minX - best || x > b.maxX + best || y < b.minY - best || y > b.maxY + best || z < b.minZ - best || z > b.maxZ + best) return;
    const cx = Math.max(b.minX, Math.min(b.maxX, x));
    const cy = Math.max(b.minY, Math.min(b.maxY, y));
    const cz = Math.max(b.minZ, Math.min(b.maxZ, z));
    const dx = x - cx; const dy = y - cy; const dz = z - cz;
    const d = Math.hypot(dx, dy, dz);
    if (d >= best || d < 1e-5) return;
    best = d;
    SN.x = dx / d; SN.y = dy / d; SN.z = dz / d;
    found = true;
  };
  const x0 = Math.floor((x - reach) / CELL);
  const x1 = Math.floor((x + reach) / CELL);
  const z0 = Math.floor((z - reach) / CELL);
  const z1 = Math.floor((z + reach) / CELL);
  for (let cx = x0; cx <= x1; cx++) {
    for (let cz = z0; cz <= z1; cz++) {
      const list = g.cells.get(key(cx, cz)) ?? EMPTY;
      for (let i = 0; i < list.length; i++) near(list[i]);
    }
  }
  for (let i = 0; i < g.large.length; i++) near(g.large[i]);
  eachRoofShell(level, x, z, (r, top, under) => {
    if (y >= top && y - top < best) { best = y - top; SN.x = 0; SN.y = 1; SN.z = 0; found = true; }
    else if (y <= under && under - y < best) { best = under - y; SN.x = 0; SN.y = -1; SN.z = 0; found = true; }
    return false;
  });
  SN.d = best;
  return found;
}

// ---------- what hangs in the air ----------
// The chains and lantern strings (shared/level.js HUNG) as short straight pieces, each a capsule.
// Players go through them; anything that flies keeps off them. Only the part over the map counts:
// the colossal chains run on for a few hundred metres into the fog, where nothing flies.
const HUNG_STEP = 1.6;
const HUNG_REACH = 125;
const HUNG_PAD = 1.6; // hungAt looks in one cell: each piece is filed under every cell this close to it
const hungGrids = new WeakMap();
function hungFor(level) {
  let g = hungGrids.get(level);
  if (g) return g;
  g = { cells: new Map(), all: [] };
  const add = (ax, ay, az, bx, by, bz, r, kind) => {
    if (Math.min(Math.hypot(ax, az), Math.hypot(bx, bz)) > HUNG_REACH) return;
    const s = { ax, ay, az, bx, by, bz, r, kind, dx: bx - ax, dy: by - ay, dz: bz - az, ll: 0 };
    s.ll = s.dx * s.dx + s.dy * s.dy + s.dz * s.dz;
    g.all.push(s);
    const e = r + HUNG_PAD;
    for (let cx = Math.floor((Math.min(ax, bx) - e) / CELL); cx <= Math.floor((Math.max(ax, bx) + e) / CELL); cx++) {
      for (let cz = Math.floor((Math.min(az, bz) - e) / CELL); cz <= Math.floor((Math.max(az, bz) + e) / CELL); cz++) {
        const k = key(cx, cz);
        let list = g.cells.get(k);
        if (!list) { list = []; g.cells.set(k, list); }
        list.push(s);
      }
    }
  };
  for (const h of level.hung ?? EMPTY) {
    if (!h.c) { add(h.a[0], h.a[1], h.a[2], h.a[0], h.a[1], h.a[2], h.r, h.kind); continue; }
    const len = Math.hypot(h.c[0] - h.a[0], h.c[1] - h.a[1], h.c[2] - h.a[2]) + h.sag * 1.2;
    const n = Math.max(2, Math.ceil(len / HUNG_STEP));
    let p = h.a;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      const q = [u * u * h.a[0] + 2 * u * t * h.m[0] + t * t * h.c[0], u * u * h.a[1] + 2 * u * t * h.m[1] + t * t * h.c[1], u * u * h.a[2] + 2 * u * t * h.m[2] + t * t * h.c[2]];
      add(p[0], p[1], p[2], q[0], q[1], q[2], h.r, h.kind);
      p = q;
    }
  }
  hungGrids.set(level, g);
  return g;
}

// The nearest point on a piece to (x, y, z) goes in HC; returns the distance to it.
const HC = { x: 0, y: 0, z: 0 };
function toPiece(s, x, y, z) {
  let t = s.ll > 1e-9 ? ((x - s.ax) * s.dx + (y - s.ay) * s.dy + (z - s.az) * s.dz) / s.ll : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  HC.x = s.ax + s.dx * t; HC.y = s.ay + s.dy * t; HC.z = s.az + s.dz * t;
  return Math.hypot(x - HC.x, y - HC.y, z - HC.z);
}

// What hangs within pad (no more than HUNG_PAD) of this point, or null. HS.depth is how far into it.
export const HS = { kind: null, depth: 0 };
export function hungAt(level, x, y, z, pad = 0) {
  const list = hungFor(level).cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!list) return null;
  let found = null;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    const d = s.r + pad - toPiece(s, x, y, z);
    if (d > 0 && (!found || d > HS.depth)) { found = s; HS.kind = s.kind; HS.depth = d; }
  }
  return found;
}

// Pushes a sphere at p, radius r, off every chain and lantern it's in. Returns how far it moved,
// and leaves the way out in PN, like pushClear.
export function pushClearHung(level, p, r) {
  const g = hungFor(level);
  if (!g.all.length) return 0;
  let moved = 0;
  const x0 = Math.floor((p.x - r) / CELL);
  const x1 = Math.floor((p.x + r) / CELL);
  const z0 = Math.floor((p.z - r) / CELL);
  const z1 = Math.floor((p.z + r) / CELL);
  for (let cx = x0; cx <= x1; cx++) {
    for (let cz = z0; cz <= z1; cz++) {
      const list = g.cells.get(key(cx, cz));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const d = toPiece(s, p.x, p.y, p.z);
        const need = s.r + r;
        if (d >= need) continue;
        let nx; let ny; let nz;
        if (d > 1e-4) { nx = (p.x - HC.x) / d; ny = (p.y - HC.y) / d; nz = (p.z - HC.z) / d; } else { nx = 0; ny = 1; nz = 0; }
        p.x = HC.x + nx * need; p.y = HC.y + ny * need; p.z = HC.z + nz * need;
        PN.x = nx; PN.y = ny; PN.z = nz;
        moved += need - d;
      }
    }
  }
  return moved;
}
