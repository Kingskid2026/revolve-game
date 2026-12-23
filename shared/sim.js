// Movement, collision, and harpoon physics. Pure and deterministic: the server
// runs this as the truth, and the client runs the same code to predict its own player.
import { CONFIG } from './config.js';
import { coilBack, coilFrame, coilPoint as coilAt, coilRadius, coilSurface, coilVelocity } from './coil.js';

const P = CONFIG.player;
const CHECK = CONFIG.checkpoint;
const HOOK = CONFIG.harpoon;
const LEDGE = CONFIG.ledge;
const COIL = CONFIG.coil;
const RIDE = COIL.ride;
const SEG_LEN = COIL.spacing * COIL.orbit;
const EPS = 0.001;

// ---- spatial grid over the level's boxes and roofs ----
const CELL = 12;
const gridKey = (cx, cz) => cx * 73856 + cz;
export function buildGrid(level) {
  if (level.grid) return level;
  level.grid = new Map();
  level.large = [];
  level.boxes.forEach((b) => {
    if (b.maxX - b.minX > 100 || b.maxZ - b.minZ > 100) {
      level.large.push(b);
      return;
    }
    for (let cx = Math.floor(b.minX / CELL); cx <= Math.floor(b.maxX / CELL); cx++) {
      for (let cz = Math.floor(b.minZ / CELL); cz <= Math.floor(b.maxZ / CELL); cz++) {
        const k = gridKey(cx, cz);
        if (!level.grid.has(k)) level.grid.set(k, []);
        level.grid.get(k).push(b);
      }
    }
  });
  level.roofGrid = new Map();
  (level.roofs ?? []).forEach((r) => {
    const ox = r.hx + r.over;
    const oz = r.hz + r.over;
    for (let cx = Math.floor((r.cx - ox) / CELL); cx <= Math.floor((r.cx + ox) / CELL); cx++) {
      for (let cz = Math.floor((r.cz - oz) / CELL); cz <= Math.floor((r.cz + oz) / CELL); cz++) {
        const k = gridKey(cx, cz);
        if (!level.roofGrid.has(k)) level.roofGrid.set(k, []);
        level.roofGrid.get(k).push(r);
      }
    }
  });
  return level;
}

function near(level, x, z) {
  const list = level.grid.get(gridKey(Math.floor(x / CELL), Math.floor(z / CELL)));
  return list ? [...level.large, ...list] : level.large;
}
// The player can straddle cells, so check the four around it.
function nearPlayer(level, x, z) {
  const out = new Set(level.large);
  for (const dx of [-1, 1]) {
    for (const dz of [-1, 1]) {
      for (const b of near(level, x + dx * (P.halfW + 0.1), z + dz * (P.halfW + 0.1))) out.add(b);
    }
  }
  return out;
}

const overlaps = (m, b) => m.x + P.halfW > b.minX && m.x - P.halfW < b.maxX
  && m.z + P.halfW > b.minZ && m.z - P.halfW < b.maxZ
  && m.y + P.height > b.minY && m.y < b.maxY;

// ---- curved roofs ----
// A roof is a shell over a ring of ground: a top surface and an underside, both exact
// functions of x and z, the same function world.js draws. Everything else about roofs is
// built on one rule: the column at the player's center never overlaps the shell.
const NO_ROOFS = [];
const roofsAt = (level, x, z) => level.roofGrid?.get(gridKey(Math.floor(x / CELL), Math.floor(z / CELL))) ?? NO_ROOFS;

const shell = { top: 0, under: 0 };
function shellAt(r, x, z) {
  const rx = x - r.cx;
  const rz = z - r.cz;
  const ax = Math.abs(rx) - r.hx;
  const az = Math.abs(rz) - r.hz;
  const d = ax > az ? ax : az;
  if (d >= r.over) return false;
  if (d <= 0) {
    if (!r.cap) return false;
    shell.top = r.y + r.crown;
    shell.under = r.y - r.skin;
    return true;
  }
  const v = d / r.over;
  const u = ax > az ? rz / (r.hz + d) : rx / (r.hx + d);
  const c = u * u * u * u;
  // Drawn as flat rows, so the feet follow the rows and not the ideal curve.
  const f = v * r.rows;
  const i = Math.min(r.rows - 1, Math.floor(f));
  const v0 = i / r.rows;
  const v1 = (i + 1) / r.rows;
  const h0 = -r.drop * (2 * v0 - v0 * v0) + r.lift * c * v0 * v0;
  const h1 = -r.drop * (2 * v1 - v1 * v1) + r.lift * c * v1 * v1;
  shell.top = r.y + h0 + (h1 - h0) * (f - i) + r.crown;
  const line = (r.y - r.skin) * (1 - v) + (r.y - r.drop + r.lift * c - r.fascia) * v;
  shell.under = Math.min(line, shell.top - 0.25);
  return true;
}

// The same shell, for things that aren't players: enemies crawl on it and the tests measure against it.
// Calls fn(r, top, under) for each roof over (x, z). Pure, and allocates nothing.
export function eachRoofShell(level, x, z, fn) {
  for (const r of roofsAt(level, x, z)) if (shellAt(r, x, z) && fn(r, shell.top, shell.under) === true) return true;
  return false;
}

// Is this column inside any roof's shell?
function columnInShell(level, x, y0, y1, z) {
  for (const r of roofsAt(level, x, z)) {
    if (shellAt(r, x, z) && y0 < shell.top && y1 > shell.under) return true;
  }
  return false;
}

// Would a player standing here be inside anything? Tests use it too.
export function insideGeometry(level, x, y, z, height = P.height) {
  const probe = { x, y, z };
  const top = y + height;
  for (const b of nearPlayer(level, x, z)) {
    if (x + P.halfW > b.minX && x - P.halfW < b.maxX && z + P.halfW > b.minZ && z - P.halfW < b.maxZ && top > b.minY && probe.y < b.maxY) return b;
  }
  return columnInShell(level, x, y + EPS * 0.5, top, z);
}

// The highest thing to stand on under this point, no higher than maxY. -Infinity if nothing.
function floorAt(level, x, z, maxY) {
  let best = -Infinity;
  for (const b of near(level, x, z)) {
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && b.maxY <= maxY && b.maxY > best) best = b.maxY;
  }
  for (const r of roofsAt(level, x, z)) {
    if (shellAt(r, x, z) && shell.top <= maxY && shell.top > best) best = shell.top;
  }
  return best;
}

// How far down the nearest thing to stand on is from height y, at this point.
export function dropAt(level, x, y, z) {
  return y - floorAt(level, x, z, y + P.stepUp);
}

// ---- rays ----
const RAY_STEP = 0.22;
function rayRoof(r, ox, oy, oz, dx, dy, dz, maxT) {
  // Against the roof's outer box first: most rays stop here.
  const rx = r.hx + r.over;
  const rz = r.hz + r.over;
  let t0 = 0;
  let t1 = maxT;
  const slab = (o, d, lo, hi) => {
    if (Math.abs(d) < 1e-9) return o >= lo && o <= hi;
    let ta = (lo - o) / d;
    let tb = (hi - o) / d;
    if (ta > tb) { const q = ta; ta = tb; tb = q; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    return t0 <= t1;
  };
  if (!slab(ox, dx, r.cx - rx, r.cx + rx)) return null;
  if (!slab(oz, dz, r.cz - rz, r.cz + rz)) return null;
  if (!slab(oy, dy, r.y - r.drop - r.fascia - 0.2, r.y + r.lift + r.crown + 0.2)) return null;
  // Then walk through it. The shell is always thicker than one step.
  const n = Math.min(64, Math.ceil((t1 - t0) / RAY_STEP) + 1);
  const dtn = (t1 - t0) / n;
  let above = false;
  let below = false;
  let seen = false;
  for (let k = 0; k <= n; k++) {
    const t = t0 + dtn * k;
    const x = ox + dx * t;
    const y = oy + dy * t;
    const z = oz + dz * t;
    if (!shellAt(r, x, z)) { seen = false; continue; }
    if (y >= shell.top) { above = true; below = false; seen = true; continue; }
    if (y <= shell.under) { below = true; above = false; seen = true; continue; }
    if (t <= 1e-6) return null; // starting inside it: nothing to hit
    // Inside. Coming from outside the ring, that's the lip's face.
    if (seen && k > 0) {
      // Back up to the surface, so the point is on the tiles and not a step past them.
      let lo = t - dtn;
      let hi = t;
      for (let j = 0; j < 5; j++) {
        const mid = (lo + hi) / 2;
        const yy = oy + dy * mid;
        if (shellAt(r, ox + dx * mid, oz + dz * mid) && yy < shell.top && yy > shell.under) hi = mid;
        else lo = mid;
      }
      const ny2 = above ? 1 : -1;
      return { t: hi, roof: r, nx: 0, ny: ny2, nz: 0, x: ox + dx * hi, y: oy + dy * hi, z: oz + dz * hi };
    }
    let ny = 0;
    let nx = 0;
    let nz = 0;
    {
      const ax = Math.abs(x - r.cx) - r.hx;
      const az = Math.abs(z - r.cz) - r.hz;
      if (ax > az) nx = x > r.cx ? 1 : -1;
      else nz = z > r.cz ? 1 : -1;
    }
    return { t, roof: r, nx, ny, nz, x, y, z };
  }
  return null;
}

// Nearest hit along a ray, skipping anything above capY.
export function rayLevel(level, ox, oy, oz, dx, dy, dz, maxT, capY = Infinity) {
  let best = null;
  const boxes = level.boxes;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    let t0 = 0;
    let t1 = maxT;
    let axis = -1;
    let sign = -1;
    let miss = false;
    for (let a = 0; a < 3; a++) {
      const o = a === 0 ? ox : a === 1 ? oy : oz;
      const d = a === 0 ? dx : a === 1 ? dy : dz;
      const lo = a === 0 ? b.minX : a === 1 ? b.minY : b.minZ;
      const hi = a === 0 ? b.maxX : a === 1 ? b.maxY : b.maxZ;
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) { miss = true; break; }
        continue;
      }
      let ta = (lo - o) / d;
      let tb = (hi - o) / d;
      let s = -1;
      if (ta > tb) { const q = ta; ta = tb; tb = q; s = 1; }
      if (ta > t0) { t0 = ta; axis = a; sign = s; }
      if (tb < t1) t1 = tb;
      if (t0 > t1) { miss = true; break; }
    }
    if (miss || t0 <= 0) continue;
    if (best && t0 >= best.t) continue;
    if (oy + dy * t0 > capY) continue;
    best = { t: t0, box: b, nx: axis === 0 ? sign : 0, ny: axis === 1 ? sign : 0, nz: axis === 2 ? sign : 0, x: ox + dx * t0, y: oy + dy * t0, z: oz + dz * t0 };
  }
  const roofs = level.roofs;
  if (roofs) {
    for (let i = 0; i < roofs.length; i++) {
      const hit = rayRoof(roofs[i], ox, oy, oz, dx, dy, dz, best ? best.t : maxT);
      if (hit && hit.y <= capY && (!best || hit.t < best.t)) best = hit;
    }
  }
  return best;
}

// ---- ledges ----
// A ledge is an edge you can really get over: the wall you hang on is clear all the way
// past the top, and there's room to stand on top. Returns null when it isn't, which is how
// the top of a slab hidden under its own eave, or a body wall under a floor, says no.
function makeLedge(level, capY, ex, ez, nx, nz, top) {
  const hx = ex + nx * (P.halfW + LEDGE.gap);
  const hz = ez + nz * (P.halfW + LEDGE.gap);
  const sx = ex - nx * LEDGE.inset;
  const sz = ez - nz * LEDGE.inset;
  const sy = floorAt(level, sx, sz, top + 0.7);
  if (sy < top - 0.7) return null;
  // The path over the edge must clear every tile on the way, which near a roof's upturned
  // corner aren't always lowest at the lip.
  let clearY = Math.max(sy, top);
  for (let k = 1; k <= 3; k++) clearY = Math.max(clearY, floorAt(level, hx + (sx - hx) * k / 4, hz + (sz - hz) * k / 4, top + 0.7));
  clearY += EPS * 2;
  if (clearY + P.height + 0.02 > capY) return null;
  // Room to hang, not lower than whatever's under the wall.
  const under = floorAt(level, hx, hz, top - 0.05);
  const hy = Math.max(top - LEDGE.hang, under + EPS);
  if (top - hy <= P.stepUp) return null; // that's a step, not an edge
  if (insideGeometry(level, hx, hy, hz, clearY + P.height - hy)) return null;
  // Room to go over, and to stand.
  for (let k = 1; k <= 4; k++) if (insideGeometry(level, hx + (sx - hx) * k / 4, clearY, hz + (sz - hz) * k / 4)) return null;
  return { ex, ez, nx, nz, top, hx, hz, hy, sx, sz, sy: sy + EPS, cy: clearY, x0: hx, y0: hy, z0: hz, t: 0, ph: 0, beat: LEDGE.beat, pull: LEDGE.pull };
}

// A wall's edge. Slides along it, so a grab at a corner still has a wall under it.
function boxLedge(level, capY, b, ex, ez, nx, nz) {
  const keep = 0.3;
  const lat = (v, lo, hi) => (hi - lo < keep * 2 ? (lo + hi) / 2 : Math.max(lo + keep, Math.min(hi - keep, v)));
  if (nx) ez = lat(ez, b.minZ, b.maxZ);
  else ex = lat(ex, b.minX, b.maxX);
  return makeLedge(level, capY, ex, ez, nx, nz, b.maxY);
}

// The lip of a roof, on the side nearest this point. Stays off the upturned corners.
function roofLedge(level, capY, r, x, z) {
  const rx = x - r.cx;
  const rz = z - r.cz;
  const side = Math.abs(rx) - r.hx > Math.abs(rz) - r.hz;
  const nx = side ? (rx > 0 ? 1 : -1) : 0;
  const nz = side ? 0 : (rz > 0 ? 1 : -1);
  const ox = r.hx + r.over;
  const oz = r.hz + r.over;
  const ex = side ? r.cx + nx * ox : r.cx + Math.max(-ox * 0.86, Math.min(ox * 0.86, rx));
  const ez = side ? r.cz + Math.max(-oz * 0.86, Math.min(oz * 0.86, rz)) : r.cz + nz * oz;
  if (!shellAt(r, ex - nx * 0.01, ez - nz * 0.01)) return null;
  return makeLedge(level, capY, ex, ez, nx, nz, shell.top);
}

// An underside has a lip on every side. The nearest one may be walled in or capped, so
// fall back to the next nearest rather than hooking the soffit and hanging beneath it.
function roofLedgeAny(level, capY, r, x, z) {
  const near = roofLedge(level, capY, r, x, z);
  if (near) return near;
  const out = r.over + 1;
  const cand = [[r.cx + r.hx + out, z], [r.cx - r.hx - out, z], [x, r.cz + r.hz + out], [x, r.cz - r.hz - out]];
  cand.sort((a, b) => Math.hypot(a[0] - x, a[1] - z) - Math.hypot(b[0] - x, b[1] - z));
  for (const [cx, cz] of cand) {
    const l = roofLedge(level, capY, r, cx, cz);
    if (l) return l;
  }
  return null;
}

// Which point of a roof's lip the line from (ox, oz) to (x, z) crosses, going in. null if
// it starts inside the roof's outline.
function lipCrossed(r, ox, oz, x, z) {
  const rx = r.hx + r.over;
  const rz = r.hz + r.over;
  const wx = x - ox;
  const wz = z - oz;
  for (const s of [-1, 1]) {
    const fx = r.cx + s * rx;
    if ((ox - fx) * s > 0 && wx * s < 0) {
      const k = (fx - ox) / wx;
      const pz = oz + wz * k;
      if (k >= 0 && k <= 1 && Math.abs(pz - r.cz) <= rz) return { x: fx - s * 0.02, z: pz };
    }
    const fz = r.cz + s * rz;
    if ((oz - fz) * s > 0 && wz * s < 0) {
      const k = (fz - oz) / wz;
      const px = ox + wx * k;
      if (k >= 0 && k <= 1 && Math.abs(px - r.cx) <= rx) return { x: px, z: fz - s * 0.02 };
    }
  }
  return null;
}

// Turn a raw hit into a hook. A hit near the top of a wall, under a roof, or under a slab
// goes for the edge: the player is reeled to it from outside and grabs on, and the roof is
// never in the way. Anything else is a wall to hang from.
function hookFromHit(hit, level, capY, ox, oy, oz) {
  const base = { on: null, t: 0, stall: 0, hang: false, top: false, ledge: null };
  let ledge = null;
  if (hit.ny > 0.5) {
    // Shot up onto the tiles from below the lip: the lip is what's in the way, so grab it.
    const lip = hit.roof && lipCrossed(hit.roof, ox, oz, hit.x, hit.z);
    if (lip && shellAt(hit.roof, lip.x, lip.z) && oy < shell.top + P.chest) ledge = roofLedge(level, capY, hit.roof, lip.x, lip.z);
    if (!ledge) return { ...base, x: hit.x, y: hit.y + 0.5, z: hit.z, top: true };
  } else if (hit.roof) ledge = hit.ny < -0.5 ? roofLedgeAny(level, capY, hit.roof, hit.x, hit.z) : roofLedge(level, capY, hit.roof, hit.x, hit.z);
  else {
    const b = hit.box;
    let { nx, nz, x, z } = hit;
    let reachable = b.maxY - hit.y <= HOOK.vaultReach;
    let sides;
    if (hit.ny < -0.5) {
      sides = [[x - b.minX, -1, 0], [b.maxX - x, 1, 0], [z - b.minZ, 0, -1], [b.maxZ - z, 0, 1]];
      sides.sort((p, q) => p[0] - q[0]);
      const [gap, sx, sz] = sides[0];
      reachable = gap <= HOOK.edgeSlide && b.maxY - b.minY <= HOOK.vaultReach;
      if (reachable) {
        nx = sx;
        nz = sz;
        x = sx < 0 ? b.minX : sx > 0 ? b.maxX : x;
        z = sz < 0 ? b.minZ : sz > 0 ? b.maxZ : z;
      }
    }
    if (nx || nz) {
      // Is this bit of wall under an eave? Then the eave's lip is what you can reach.
      const px = x + nx * 0.25;
      const pz = z + nz * 0.25;
      let eaved = false;
      for (const r of roofsAt(level, px, pz)) {
        if (shellAt(r, px, pz) && shell.top >= hit.y && shell.under - hit.y <= (hit.ny < -0.5 ? Infinity : HOOK.vaultReach)) {
          ledge = roofLedge(level, capY, r, px, pz);
          eaved = true;
          break;
        }
      }
      if (!eaved && reachable) ledge = boxLedge(level, capY, b, x, z, nx, nz);
      // An underside whose nearest edge is walled in: the next nearest edge still has a top.
      if (!ledge && !eaved && hit.ny < -0.5 && b.maxY - b.minY <= HOOK.vaultReach) {
        for (const [gap, sx, sz] of sides.slice(1)) {
          if (gap > HOOK.edgeSlide) break;
          ledge = boxLedge(level, capY, b, sx < 0 ? b.minX : sx > 0 ? b.maxX : hit.x, sz < 0 ? b.minZ : sz > 0 ? b.maxZ : hit.z, sx, sz);
          if (ledge) break;
        }
      }
    }
  }
  if (ledge) return { ...base, x: ledge.ex + ledge.nx * 0.08, y: ledge.top - 0.06, z: ledge.ez + ledge.nz * 0.08, ledge };
  return { ...base, x: hit.x, y: hit.y, z: hit.z };
}

// The hands slide you to the hanging spot in a moment. Nothing may be in the way, which
// matters where towers stand shoulder to shoulder.
function reachClear(m, ledge, level) {
  const hy = Math.max(ledge.hy, m.y);
  for (let k = 1; k <= 6; k++) {
    const q = k / 6;
    if (insideGeometry(level, m.x + (ledge.hx - m.x) * q, m.y + (hy - m.y) * q, m.z + (ledge.hz - m.z) * q)) return false;
  }
  return true;
}

function startLedge(m, ledge, ctx) {
  ledge.x0 = m.x;
  ledge.y0 = m.y;
  ledge.z0 = m.z;
  if (m.y > ledge.hy) ledge.hy = m.y; // already higher than a full hang: never drop to it
  const rise = ledge.top - ledge.hy;
  const low = rise < LEDGE.lowRise;
  ledge.beat = low ? LEDGE.lowBeat : LEDGE.beat;
  ledge.pull = low ? LEDGE.lowPull : LEDGE.pull;
  ledge.t = 0;
  ledge.ph = 0;
  m.ledge = ledge;
  m.hook = null;
  m.vx = 0; m.vy = 0; m.vz = 0;
  m.grounded = false;
  m.coyote = 0;
  if (ctx.out) ctx.out.push('grab');
}

const ease = (k) => k * k * (3 - 2 * k);

// Where a ledge's clock puts you. Up the wall first, outside it, then in over the top.
const ledgePos = { x: 0, y: 0, z: 0 };
function placeLedge(L, level) {
  if (L.ph === 0) {
    const k = ease(Math.min(1, L.t / LEDGE.settle));
    ledgePos.x = L.x0 + (L.hx - L.x0) * k;
    ledgePos.y = L.y0 + (L.hy - L.y0) * k;
    ledgePos.z = L.z0 + (L.hz - L.z0) * k;
    return;
  }
  const q = Math.min(1, L.t / L.pull);
  const split = 1 - LEDGE.over;
  if (q < split) {
    const k = ease(q / split);
    ledgePos.x = L.hx; ledgePos.z = L.hz;
    ledgePos.y = L.hy + (L.cy - L.hy) * k;
  } else {
    const k = ease((q - split) / LEDGE.over);
    ledgePos.x = L.hx + (L.sx - L.hx) * k;
    ledgePos.z = L.hz + (L.sz - L.hz) * k;
    // Down onto the tiles, never into them.
    ledgePos.y = Math.max(L.cy + (L.sy - L.cy) * k, floorAt(level, ledgePos.x, ledgePos.z, L.cy + 0.3) + EPS);
  }
}

function leaveLedge(m, vx, vy, vz) {
  m.ledge = null;
  m.vx = vx; m.vy = vy; m.vz = vz;
  m.grabCd = LEDGE.regrab;
}

// One step on a ledge. Space leaps off, or hurries the pull if you're aiming at the wall.
// Pushing away drops you. Otherwise you hang for a beat and pull yourself up.
function stepLedge(m, wx, wz, wl, fx, fz, dt, level, ctx) {
  const L = m.ledge;
  // Something moved us (a respawn, a teleport, the bot): the ledge is gone.
  placeLedge(L, level);
  if (Math.hypot(m.x - ledgePos.x, m.y - ledgePos.y, m.z - ledgePos.z) > 1) {
    m.ledge = null;
    return false;
  }
  L.t += dt;
  // Knockback can't dislodge a pull that's already happening, and hands stay on until it ends.
  m.vx = 0; m.vy = 0; m.vz = 0;
  if (L.ph === 0) {
    let pull = L.t >= L.beat;
    if (m.jumpBuf > 0) {
      m.jumpBuf = 0;
      const dx = wl > 0 ? wx : fx;
      const dz = wl > 0 ? wz : fz;
      if (dx * L.nx + dz * L.nz < -0.35) pull = true;
      else {
        const dl = Math.hypot(dx, dz) || 1;
        leaveLedge(m, (dx / dl) * LEDGE.leap + L.nx * LEDGE.away, HOOK.hangJump, (dz / dl) * LEDGE.leap + L.nz * LEDGE.away);
        if (ctx.out) ctx.out.push('jump');
        return true;
      }
    } else if (wx * L.nx + wz * L.nz > 0.5 && L.t > 0.05) {
      leaveLedge(m, L.nx * LEDGE.away, 0, L.nz * LEDGE.away);
      return true;
    }
    if (pull) {
      L.ph = 1;
      L.t = 0;
      if (ctx.out) ctx.out.push('vault');
    }
  }
  placeLedge(L, level);
  m.x = ledgePos.x; m.y = ledgePos.y; m.z = ledgePos.z;
  if (L.ph === 1 && L.t >= L.pull) {
    m.ledge = null;
    m.x = L.sx; m.y = L.sy; m.z = L.sz;
    m.vx = -L.nx * LEDGE.pullIn;
    m.vz = -L.nz * LEDGE.pullIn;
    m.grounded = true;
    m.coyote = P.coyote;
    if (ctx.out) ctx.out.push('land');
  }
  return true;
}

// ---- being pulled ----
const PULL = CONFIG.coop.pull;
const clearSeg = (level, capY, x0, y0, z0, x1, y1, z1) => {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const d = Math.hypot(dx, dy, dz) || 1;
  return !rayLevel(level, x0, y0, z0, dx / d, dy / d, dz / d, d, capY);
};
// Is there a way from them to you? 'line': straight. 'over': straight up the outside of what's
// between you, then in over the top. null: there's something solid in the way.
export function pullWay(level, capY, o, p) {
  const c = P.chest;
  if (clearSeg(level, capY, o.x, o.y + c, o.z, p.x, p.y + c, p.z)) return 'line';
  const top = Math.max(o.y, p.y + PULL.overHead) + c;
  if (clearSeg(level, capY, o.x, o.y + c, o.z, o.x, top, o.z) && clearSeg(level, capY, o.x, top, o.z, p.x, top, p.z)) return 'over';
  return null;
}
// Your partner has you. No keys count (a dash breaks free, in combat.js). Goes through the
// same collision as anything else, so a wall stops you, and running into one you go up it:
// reach the top of it and your hands take over. Returns false if it ended this step.
function stepPull(m, dt, level, capY, ctx) {
  const L = m.pull;
  L.t += dt;
  const gy = L.y + PULL.over;
  const dx = L.x - m.x;
  const dy = gy - m.y;
  const dz = L.z - m.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  if (d < L.best - 0.05) { L.best = d; L.stall = 0; } else L.stall += dt;
  if (L.rise && m.y >= gy + PULL.overHead - PULL.over) L.rise = false;
  if (d <= PULL.arrive || L.t >= PULL.time || L.stall >= PULL.stall) {
    // In your partner's hands: still coming a little, so a pull to the edge of a roof lands on it.
    const k = d <= PULL.arrive ? PULL.exit / Math.max(1, Math.hypot(dx, dz)) : 0;
    m.vx = dx * k;
    m.vz = dz * k;
    m.vy = d <= PULL.arrive ? 2 : Math.min(m.vy, 0);
    m.pull = null;
    if (ctx.out) ctx.out.push('pullEnd');
    return false;
  }
  const sp = Math.min(PULL.speed, PULL.start + PULL.accel * L.t, PULL.exit + Math.sqrt(2 * PULL.brake * Math.max(0, d - PULL.arrive)));
  m.vx = (dx / d) * sp;
  m.vy = (dy / d) * sp;
  m.vz = (dz / d) * sp;
  if (L.rise) {
    // Up the outside first. Being carried past something, the rope keeps you off it.
    m.vx = 0;
    m.vz = 0;
    m.vy = Math.max(sp, PULL.climb);
  } else if (L.bump && m.y < gy + 3) m.vy = Math.max(m.vy, PULL.climb);
  else if (dy > 0) m.vy = Math.max(m.vy, 2); // off the ground, not along it
  m.coyote = 0;
  m.jumpBuf = 0;
  const steps = Math.min(3, Math.ceil((sp * dt) / 0.4));
  const sub = dt / steps;
  L.bump = false;
  for (let i = 0; i < steps; i++) {
    contact = null;
    moveAxis(m, 'x', m.vx * sub, level, capY);
    moveAxis(m, 'z', m.vz * sub, level, capY);
    if (m.bumped) L.bump = true;
    moveY(m, m.vy * sub, level, capY);
    // An edge well below whoever has you is only something to go over.
    if (gy - m.y < PULL.grabWithin) tryGrab(m, 0, 0, level, capY, ctx);
    if (m.ledge) {
      m.pull = null;
      return true;
    }
  }
  return true;
}

// ---- riding the Coil ----
// You stand on its back, as a place on the body: how far along it, and how far around. Your
// feet are wherever that place is right now. The body is a pure function of its clock, so
// the client works this out exactly as the server does. ctx.coil is {t, rate, pose}.
const rideQ = {};
const rideV = {};
const rideF = {};
const isCoilHook = (h) => typeof h?.on === 'string' && h.on.startsWith('coil:');

// Puts a rider's feet where the body has them. The landing's leftover distance fades out.
export function placeRider(m, coil) {
  const R = m.ride;
  coilBack(R.s, R.a, coil.t, rideQ, coil.pose);
  const k = R.t < RIDE.settle ? 1 - ease(R.t / RIDE.settle) : 0;
  m.x = rideQ.x + R.ox * k;
  m.y = rideQ.y + R.oy * k;
  m.z = rideQ.z + R.oz * k;
}

// Down on its back, keeping a skid of whatever speed you came in with.
export function startRide(m, s, a, coil, ctx = {}) {
  s = Math.max(1, Math.min(COIL.segments - 2, s));
  coilBack(s, a, coil.t, rideQ, coil.pose);
  coilVelocity(s, a, coil, rideV);
  m.ride = { s, a, t: 0, ox: m.x - rideQ.x, oy: m.y - rideQ.y, oz: m.z - rideQ.z };
  let vx = m.vx - rideV.x;
  let vz = m.vz - rideV.z;
  const sp = Math.hypot(vx, vz);
  if (sp > RIDE.skid) {
    vx *= RIDE.skid / sp;
    vz *= RIDE.skid / sp;
  }
  m.vx = vx; m.vy = 0; m.vz = vz;
  m.hook = null;
  m.ledge = null;
  m.grounded = true;
  m.coyote = P.coyote;
  if (ctx.out) ctx.out.push('land', 'ride');
}

// Off its back, with the speed it had under you plus whatever sent you. Everything that
// takes you off comes through here: a leap, a throw, a blow, a line fired from up there.
export function leaveRide(m, coil, keep, vx, vy, vz, regrab = RIDE.regrab) {
  const R = m.ride;
  m.ride = null;
  m.grounded = false;
  m.coyote = 0;
  m.rideCd = regrab;
  if (coil) {
    coilVelocity(R.s, R.a, coil, rideV);
    m.vx = rideV.x * keep + vx;
    m.vy = rideV.y * keep + vy;
    m.vz = rideV.z * keep + vz;
  } else {
    m.vx = vx; m.vy = vy; m.vz = vz;
  }
}

// One step on its back: feet like on the ground, moved along the body. Returns false once
// you've left it, so the rest of the step treats you as in the air.
function stepRide(m, wx, wz, wl, fx, fz, dt, ctx) {
  const R = m.ride;
  const coil = ctx.coil;
  R.t += dt;
  coilFrame(R.s, coil.t, rideF, coil.pose);
  if (m.jumpBuf > 0) {
    m.jumpBuf = 0;
    const dx = wl > 0 ? wx : fx;
    const dz = wl > 0 ? wz : fz;
    const dl = Math.hypot(dx, dz) || 1;
    const out = RIDE.leapOut / dl;
    leaveRide(m, coil, 1, rideF.n.x * RIDE.leapUp + dx * out, rideF.n.y * RIDE.leapUp, rideF.n.z * RIDE.leapUp + dz * out);
    if (ctx.out) ctx.out.push('jump');
    return false;
  }
  const accel = (R.t < RIDE.settle ? RIDE.skidAccel : P.groundAccel) * dt;
  const ax = wx * RIDE.walk - m.vx;
  const az = wz * RIDE.walk - m.vz;
  const al = Math.hypot(ax, az);
  if (al <= accel) {
    m.vx = wx * RIDE.walk;
    m.vz = wz * RIDE.walk;
  } else {
    m.vx += (ax / al) * accel;
    m.vz += (az / al) * accel;
  }
  const fl = Math.max(0.3, Math.hypot(rideF.f.x, rideF.f.z));
  const along = (m.vx * rideF.f.x + m.vz * rideF.f.z) / fl;
  const across = m.vx * rideF.x.x + m.vz * rideF.x.z;
  R.s = Math.max(1, Math.min(COIL.segments - 2, R.s - (along * dt) / SEG_LEN));
  R.a = Math.max(-RIDE.sideMax, Math.min(RIDE.sideMax, R.a + (across * dt) / (coilRadius(R.s) * RIDE.skin)));
  m.vy = 0;
  m.grounded = true;
  m.coyote = P.coyote;
  m.bumped = false;
  placeRider(m, coil);
  return true;
}

// Coming down on its back from above: your feet land on it, and you're riding again.
const backC = {};
function tryLandOnBack(m, coil, ctx) {
  if (m.rideCd > 0 || m.hook || m.ledge || m.grounded || coil.pose?.rise < 1) return;
  let best = -1;
  let bd = Infinity;
  for (let i = 1; i < COIL.segments - 1; i += 1) {
    coilAt(i, coil.t, backC, coil.pose);
    const d = (m.x - backC.x) ** 2 + (m.z - backC.z) ** 2 + (m.y - backC.y) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  const r = coilRadius(best) * RIDE.skin;
  if (bd > (r + 1.2) ** 2 || bd < (r - 1.5) ** 2) return;
  coilAt(best, coil.t, backC, coil.pose);
  coilFrame(best, coil.t, rideF, coil.pose);
  const ox = m.x - backC.x;
  const oy = m.y - backC.y;
  const oz = m.z - backC.z;
  const up = ox * rideF.n.x + oy * rideF.n.y + oz * rideF.n.z;
  const side = ox * rideF.x.x + oy * rideF.x.y + oz * rideF.x.z;
  const a = Math.atan2(side, up);
  if (Math.abs(a) > RIDE.sideMax) return; // the flank is a wall, not a floor
  coilVelocity(best, a, coil, rideV);
  if (m.vy > rideV.y) return; // still rising away from it
  const along = ox * rideF.f.x + oy * rideF.f.y + oz * rideF.f.z;
  startRide(m, best - along / SEG_LEN, a, coil, ctx);
}

// ---- mover ----
export function newMover(x, y, z, yaw = 0) {
  return {
    x, y, z, yaw,
    vx: 0, vy: 0, vz: 0,
    grounded: false, coyote: 0, jumpBuf: 0,
    jumpHeld: false, hookHeld: false,
    rounds: HOOK.maxRounds,
    hook: null,
    ledge: null,
    ride: null,
    rideCd: 0,
    grabCd: 0,
    pull: null,
    fy: y, // where the last thing that held you up was: a floor, a line, a ledge, the Coil, a partner
    lt: 0, // seconds left of a hard landing, flat on the ground with your hands off the keys
  };
}

// What the player was stopped by in the last move, for grabbing it.
let contact = null;

function moveAxis(m, axis, delta, level, capY) {
  if (delta === 0) return;
  const before = m[axis];
  m[axis] += delta;
  const velAxis = axis === 'x' ? 'vx' : 'vz';
  const s = delta > 0 ? 1 : -1;
  const speed = Math.abs(m[velAxis]);
  for (const b of nearPlayer(level, m.x, m.z)) {
    if (!overlaps(m, b)) continue;
    // Step up curbs. Anything higher is a wall, and maybe an edge to grab.
    const rise = b.maxY - m.y;
    if (rise > 0 && rise <= P.stepUp && b.maxY + P.height <= capY) {
      const y0 = m.y;
      m.y = b.maxY + EPS;
      let clear = true;
      for (const o of nearPlayer(level, m.x, m.z)) if (overlaps(m, o)) { clear = false; break; }
      if (clear && !columnInShell(level, m.x, m.y, m.y + P.height, m.z)) {
        if (m.vy < 0) m.vy = 0;
        continue;
      }
      m.y = y0;
    }
    if (delta > 0) m[axis] = (axis === 'x' ? b.minX : b.minZ) - P.halfW - EPS;
    else m[axis] = (axis === 'x' ? b.maxX : b.maxZ) + P.halfW + EPS;
    m[velAxis] = 0;
    m.bumped = true;
    contact = { box: b, axis, s, speed };
  }
  // Roofs. The front of the body can't enter the shell unless the top is a step away.
  const leadX = axis === 'x' ? m.x + s * P.halfW : m.x;
  const leadZ = axis === 'z' ? m.z + s * P.halfW : m.z;
  for (const r of roofsAt(level, leadX, leadZ)) {
    if (!shellAt(r, leadX, leadZ)) continue;
    if (m.y >= shell.top || m.y + P.height <= shell.under) continue;
    if (shell.top - m.y <= P.stepUp && shell.top + P.height <= capY) continue;
    const outer = axis === 'x' ? r.cx - s * (r.hx + r.over) : r.cz - s * (r.hz + r.over);
    const prevLead = before + s * P.halfW;
    if ((prevLead - outer) * s <= EPS) {
      // Coming in from outside: that's the lip's face.
      m[axis] = outer - s * (P.halfW + EPS);
      contact = { roof: r, axis, s, speed };
    } else {
      m[axis] = before;
    }
    m[velAxis] = 0;
    m.bumped = true;
  }
  // Up the slope: the feet follow the tiles.
  for (const r of roofsAt(level, m.x, m.z)) {
    if (!shellAt(r, m.x, m.z)) continue;
    if (m.y >= shell.top || m.y + P.height <= shell.under) continue;
    const top = shell.top;
    const rise = top - m.y;
    const y0 = m.y;
    if (rise <= P.stepUp + 0.2 && top + P.height <= capY) {
      m.y = top + EPS;
      if (!insideGeometry(level, m.x, m.y, m.z)) {
        if (m.vy < 0) m.vy = 0;
        continue;
      }
      m.y = y0;
    }
    m[axis] = before;
    m[velAxis] = 0;
    m.bumped = true;
  }
}

function moveY(m, delta, level, capY) {
  m.grounded = false;
  const y0 = m.y;
  m.y += delta;
  for (const b of nearPlayer(level, m.x, m.z)) {
    if (!overlaps(m, b)) continue;
    if (delta <= 0) {
      m.y = b.maxY + EPS;
      m.grounded = true;
    } else {
      m.y = b.minY - P.height - EPS;
    }
    m.vy = 0;
  }
  for (const r of roofsAt(level, m.x, m.z)) {
    if (!shellAt(r, m.x, m.z)) continue;
    const { top, under } = shell;
    if (y0 >= top - EPS) {
      // Above it: land when the feet reach the tiles, however fast.
      if (m.y < top) {
        m.y = top + EPS;
        m.grounded = true;
        m.vy = 0;
      }
    } else if (y0 + P.height <= under + EPS) {
      // Under it: the head stops at the underside.
      if (m.y + P.height > under) {
        m.y = under - P.height - EPS;
        if (m.vy > 0) m.vy = 0;
      }
    } else if (top - y0 < y0 + P.height - under) {
      m.y = top + EPS;
      m.grounded = true;
      m.vy = 0;
    } else {
      m.y = under - P.height - EPS;
      if (m.vy > 0) m.vy = 0;
    }
  }
  if (m.y + P.height > capY) {
    m.y = capY - P.height;
    if (m.vy > 0) m.vy = 0;
  }
}

// Running downhill, or off a curb, shouldn't turn into a string of tiny falls.
function snapToGround(m, level) {
  const floor = Math.max(
    floorAt(level, m.x, m.z, m.y),
    floorUnderBody(m, level),
  );
  if (m.y - floor > P.snapDown || m.y - floor < 0) return;
  if (insideGeometry(level, m.x, floor + EPS, m.z)) return;
  m.y = floor + EPS;
  m.vy = 0;
  m.grounded = true;
}

function floorUnderBody(m, level) {
  let best = -Infinity;
  for (const b of nearPlayer(level, m.x, m.z)) {
    if (m.x + P.halfW > b.minX && m.x - P.halfW < b.maxX && m.z + P.halfW > b.minZ && m.z - P.halfW < b.maxZ && b.maxY <= m.y && b.maxY > best) best = b.maxY;
  }
  return best;
}

// The edge of whatever just stopped us, if it's one you could hold.
function tryGrab(m, wx, wz, level, capY, ctx) {
  const c = contact;
  if (!c || m.grounded || m.ledge || m.grabCd > 0) return;
  if (m.hook && (m.hook.on || m.hook.hang)) return;
  const nx = c.axis === 'x' ? -c.s : 0;
  const nz = c.axis === 'z' ? -c.s : 0;
  // Brushing past doesn't count. You have to be going into it, or pushing at it.
  if (!m.hook && c.speed < LEDGE.speed && -(wx * nx + wz * nz) < LEDGE.wish) return;
  let ledge;
  if (c.box) {
    const b = c.box;
    const ex = nx ? (nx > 0 ? b.maxX : b.minX) : m.x;
    const ez = nz ? (nz > 0 ? b.maxZ : b.minZ) : m.z;
    const rise = b.maxY - m.y;
    if (rise <= P.stepUp || rise > LEDGE.reach) return;
    ledge = boxLedge(level, capY, b, ex, ez, nx, nz);
  } else {
    const r = c.roof;
    const ex = nx ? r.cx + nx * (r.hx + r.over) : m.x;
    const ez = nz ? r.cz + nz * (r.hz + r.over) : m.z;
    ledge = roofLedge(level, capY, r, ex - nx * 0.02, ez - nz * 0.02);
    if (!ledge) return;
    const rise = ledge.top - m.y;
    if (rise <= P.stepUp || rise > LEDGE.reach) return;
  }
  if (ledge && reachClear(m, ledge, level)) startLedge(m, ledge, ctx);
}

function fireHook(m, inp, level, ctx) {
  const ox = m.x;
  const oy = m.y + P.chest;
  const oz = m.z;
  let dx = inp.ax - ox;
  let dy = inp.ay - oy;
  let dz = inp.az - oz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.2) return;
  dx /= len; dy /= len; dz /= len;
  const hit = rayLevel(level, ox, oy, oz, dx, dy, dz, HOOK.range, ctx.capY);
  const target = ctx.pick ? ctx.pick(ox, oy, oz, dx, dy, dz, hit ? hit.t : HOOK.range) : null;
  if (target) {
    m.hook = { x: target.x, y: target.y, z: target.z, on: target.id, t: 0, stall: 0, hang: false, top: false, ledge: null };
  } else if (hit) {
    m.hook = hookFromHit(hit, level, ctx.capY ?? Infinity, ox, oy, oz);
  } else {
    return;
  }
  m.rounds -= 1;
  if (ctx.out) ctx.out.push('hook');
}

// One fixed step for one player. inp: {mx, mz, yaw, ax, ay, az, jump, hook}.
// ctx: {capY, pick?, out?, dt?}
export function stepMover(m, inp, dt, level, ctx = {}) {
  const capY = ctx.capY ?? Infinity;
  // A fall is measured from the last thing that held you up.
  const held = m.grounded || m.hook || m.ledge || m.ride || m.pull;
  if (held || m.fy === undefined) m.fy = m.y;
  // Down hard from a long way up: a beat on the ground before anything you press counts. Knocked
  // off where you lay, the beat waits until something holds you up again (server/game.js fallRules).
  if (m.lt > 0) {
    if (held) m.lt = Math.max(0, m.lt - dt);
    inp = { ...inp, mx: 0, mz: 0, jump: false, hook: m.hook ? inp.hook : false };
  }
  m.yaw = inp.yaw;
  m.bumped = false;
  contact = null;
  const fx = Math.sin(inp.yaw);
  const fz = Math.cos(inp.yaw);
  let wx = fx * inp.mx - fz * inp.mz;
  let wz = fz * inp.mx + fx * inp.mz;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) { wx /= wl; wz /= wl; }

  // Edges.
  const jumpPressed = inp.jump && !m.jumpHeld;
  m.jumpHeld = inp.jump;
  m.jumpBuf = jumpPressed ? P.jumpBuffer : Math.max(0, m.jumpBuf - dt);
  const hookPressed = inp.hook && !m.hookHeld;
  const hookReleased = !inp.hook && m.hookHeld;
  m.hookHeld = inp.hook;
  m.coyote = m.grounded ? P.coyote : Math.max(0, m.coyote - dt);
  m.grabCd = Math.max(0, (m.grabCd ?? 0) - dt);
  m.rideCd = Math.max(0, (m.rideCd ?? 0) - dt);

  // The Coil's gone, or you've been moved off it some other way.
  if (m.ride && !ctx.coil) m.ride = null;

  if (m.pull && stepPull(m, dt, level, capY, ctx)) return;

  // Firing from a hang lets go of the edge, if the shot finds something.
  if (hookPressed && !m.hook && m.rounds > 0 && (!m.ledge || m.ledge.ph === 0)) {
    const wasHanging = !!m.ledge;
    fireHook(m, inp, level, ctx);
    if (m.hook && wasHanging) {
      m.ledge = null;
      m.grabCd = LEDGE.regrab; // the line is lifting you off this edge: don't catch it again
    }
    // A line fired from its back takes you off it, carrying the speed it had.
    if (m.hook && m.ride) leaveRide(m, ctx.coil, 1, 0, 0, 0);
  }
  if (hookReleased && m.hook && !m.hook.pulling) { // a pull, once started, finishes without you holding on
    m.hook = null;
    if (ctx.out) ctx.out.push('release');
  }
  if (m.ledge) {
    if (m.hook) m.ledge = null;
    else if (stepLedge(m, wx, wz, wl, fx, fz, dt, level, ctx)) return;
  }
  if (m.ride && stepRide(m, wx, wz, wl, fx, fz, dt, ctx)) return;

  let gravity = P.gravity;
  const h = m.hook;
  if (h) {
    h.t += dt;
    // A line on the Coil follows the body, on the client as on the server.
    if (isCoilHook(h) && ctx.coil) {
      coilSurface(Number(h.on.slice(5)), ctx.coil.t, rideQ, ctx.coil.pose);
      h.x = rideQ.x; h.y = rideQ.y + P.chest; h.z = rideQ.z;
    }
    // A ledge's goal is where your chest will be while hanging. Until you're outside the
    // edge, aim lower and further out, so the line swings you round the lip, not through it.
    let gx = h.x;
    let gy = h.y;
    let gz = h.z;
    let outside = true;
    const l = h.ledge;
    if (l) {
      outside = (m.x - l.ex) * l.nx + (m.z - l.ez) * l.nz >= P.halfW - 0.02;
      gx = l.hx; gy = l.hy + P.chest; gz = l.hz;
      if (!outside) {
        gx += l.nx * 0.5; gz += l.nz * 0.5;
        gy -= 0.9;
      }
    }
    const cx = gx - m.x;
    const cy = gy - (m.y + P.chest);
    const cz = gz - m.z;
    const d = Math.hypot(cx, cy, cz);
    if (h.hang) {
      gravity = 0;
      m.vx = 0; m.vy = 0; m.vz = 0;
      if (m.jumpBuf > 0 || h.t > HOOK.hangTime) {
        m.hook = null;
        if (m.jumpBuf > 0) {
          m.vy = HOOK.hangJump;
          m.vx = fx * 6;
          m.vz = fz * 6;
          m.jumpBuf = 0;
        }
      }
    } else if (d < (l ? (outside ? HOOK.grabAt : 0) : HOOK.arrive)) {
      if (l) {
        // It was good when fired. A seal could have come down since.
        if (capY >= l.cy + P.height + 0.02 && reachClear(m, l, level)) startLedge(m, l, ctx);
        else m.hook = null;
        if (m.ledge) return;
      } else if (h.top) {
        m.hook = null;
      } else if (isCoilHook(h) && ctx.coil) {
        // Arriving on the Coil is the same on both sides: you land on it, and you're riding.
        if (ctx.onArrive) ctx.onArrive(m, h);
        startRide(m, Number(h.on.slice(5)), 0, ctx.coil, ctx);
        return;
      } else if (h.on) {
        // Only the server decides what arriving at a moving target does.
        if (ctx.onArrive) ctx.onArrive(m, h);
      } else {
        h.hang = true;
        h.t = 0;
      }
    } else if (h.t > HOOK.maxTime) {
      m.hook = null;
    } else if (h.anchor || (m.grounded && h.on && ctx.anchorOn?.(h.on))) {
      h.anchor = true; // holding a falling partner: stay planted while they're hauled in
      m.vx *= 0.8;
      m.vz *= 0.8;
    } else {
      const ux = cx / d;
      const uy = cy / d;
      const uz = cz / d;
      const along = m.vx * ux + m.vy * uy + m.vz * uz;
      const damp = 1 - Math.exp(-HOOK.perpDamp * dt);
      m.vx -= (m.vx - ux * along) * damp;
      m.vy -= (m.vy - uy * along) * damp;
      m.vz -= (m.vz - uz * along) * damp;
      m.vx += ux * HOOK.reel * dt + wx * HOOK.steer * dt;
      m.vy += uy * HOOK.reel * dt;
      m.vz += uz * HOOK.reel * dt + wz * HOOK.steer * dt;
      const sp = Math.hypot(m.vx, m.vy, m.vz);
      // The line eases off near a fixed point, so arriving is a catch and not a slam.
      // A moving target keeps the full speed: that's the harpoon slam.
      const limit = h.on ? HOOK.maxSpeed : Math.min(HOOK.maxSpeed, HOOK.arriveSpeed + Math.sqrt(2 * HOOK.brake * Math.max(0, d - HOOK.arrive)));
      if (sp > limit) {
        const k = limit / sp;
        m.vx *= k; m.vy *= k; m.vz *= k;
      }
      gravity *= HOOK.gravityScale;
      // Stuck behind something: let go rather than grind on it.
      h.stall = sp < 2.5 && h.t > 0.25 ? h.stall + dt : 0;
      if (h.stall > 0.4) m.hook = null;
    }
  } else if (m.grounded) {
    const tx = wx * P.speed;
    const tz = wz * P.speed;
    const ax = tx - m.vx;
    const az = tz - m.vz;
    const al = Math.hypot(ax, az);
    const step = P.groundAccel * dt;
    if (al <= step) {
      m.vx = tx;
      m.vz = tz;
    } else {
      m.vx += (ax / al) * step;
      m.vz += (az / al) * step;
    }
  } else if (wl > 0) {
    // Air control adds speed only up to a limit, so momentum from a swing is kept.
    const proj = m.vx * wx + m.vz * wz;
    const add = Math.min(P.airAccel * dt, Math.max(0, P.airMax - proj));
    m.vx += wx * add;
    m.vz += wz * add;
  }

  if (m.jumpBuf > 0 && m.coyote > 0 && !m.hook) {
    m.vy = P.jump;
    m.jumpBuf = 0;
    m.coyote = 0;
    m.grounded = false;
    if (ctx.out) ctx.out.push('jump');
  }

  m.vy = Math.max(m.vy - gravity * dt, -P.terminal);

  // Fast movers take two steps so thin decks can't be tunneled through.
  const steps = Math.hypot(m.vx, m.vy, m.vz) * dt > 0.45 ? 2 : 1;
  const wasGrounded = m.grounded;
  const sub = dt / steps;
  // Landing zeroes vy, so a second sub-step can't see the floor. Keep what the first one found,
  // or a fast lander never gets ground friction and skates off the far edge.
  let landed = false;
  for (let i = 0; i < steps; i++) {
    contact = null;
    moveAxis(m, 'x', m.vx * sub, level, capY);
    moveAxis(m, 'z', m.vz * sub, level, capY);
    moveY(m, m.vy * sub, level, capY);
    landed = landed || m.grounded;
    if (!landed) tryGrab(m, wx, wz, level, capY, ctx);
    if (m.ledge) return;
  }
  m.grounded = landed;
  if (!m.grounded && wasGrounded && m.vy <= 0) snapToGround(m, level);
  if (ctx.coil && !m.grounded) tryLandOnBack(m, ctx.coil, ctx);
  if (m.grounded && !wasGrounded) {
    // More than two floors down: you hit the bottom hard, and lie there a moment.
    if ((m.fy ?? m.y) - m.y >= CHECK.fallDrop) {
      m.lt = CHECK.landBeat;
      m.vx = 0; m.vz = 0;
      if (ctx.out) ctx.out.push('hardLand');
    }
    if (ctx.out) ctx.out.push('land');
  }
}

// ---- wire format for a mover ----
const r3 = (v) => Math.round(v * 1000) / 1000;
const r5 = (v) => Math.round(v * 100000) / 100000;
const packLedge = (l) => {
  if (!l) return null;
  const out = {};
  for (const k of Object.keys(l)) out[k] = typeof l[k] === 'number' ? r3(l[k]) : l[k];
  return out;
};
export function packMover(m) {
  const h = m.hook;
  return {
    x: r3(m.x), y: r3(m.y), z: r3(m.z), yaw: r3(m.yaw),
    vx: r3(m.vx), vy: r3(m.vy), vz: r3(m.vz),
    g: m.grounded ? 1 : 0, c: r3(m.coyote), jb: r3(m.jumpBuf),
    jh: m.jumpHeld ? 1 : 0, hh: m.hookHeld ? 1 : 0,
    rounds: m.rounds,
    fy: r3(m.fy ?? m.y),
    lt: r3(m.lt ?? 0),
    gc: r3(m.grabCd ?? 0),
    lg: packLedge(m.ledge),
    rc: r3(m.rideCd ?? 0),
    rd: m.ride ? { s: r5(m.ride.s), a: r5(m.ride.a), t: r3(m.ride.t), ox: r3(m.ride.ox), oy: r3(m.ride.oy), oz: r3(m.ride.oz) } : null,
    pl: m.pull ? { by: m.pull.by, x: r3(m.pull.x), y: r3(m.pull.y), z: r3(m.pull.z), t: r3(m.pull.t), best: r3(m.pull.best), stall: r3(m.pull.stall), bump: m.pull.bump ? 1 : 0, rise: m.pull.rise ? 1 : 0 } : null,
    hook: h ? { x: r3(h.x), y: r3(h.y), z: r3(h.z), on: h.on, t: r3(h.t), st: r3(h.stall), hang: h.hang ? 1 : 0, top: h.top ? 1 : 0, lg: packLedge(h.ledge), an: h.anchor ? 1 : 0, pu: h.pulling ? 1 : 0 } : null,
  };
}
export function unpackMover(s, m = {}) {
  Object.assign(m, {
    x: s.x, y: s.y, z: s.z, yaw: s.yaw,
    vx: s.vx, vy: s.vy, vz: s.vz,
    grounded: !!s.g, coyote: s.c, jumpBuf: s.jb,
    jumpHeld: !!s.jh, hookHeld: !!s.hh,
    rounds: s.rounds,
    fy: s.fy ?? s.y,
    lt: s.lt ?? 0,
    grabCd: s.gc ?? 0,
    // Copied, because replaying inputs moves the ledge's clock.
    ledge: s.lg ? { ...s.lg } : null,
    rideCd: s.rc ?? 0,
    ride: s.rd ? { ...s.rd } : null,
    pull: s.pl ? { ...s.pl, bump: !!s.pl.bump, rise: !!s.pl.rise } : null,
    hook: s.hook ? { x: s.hook.x, y: s.hook.y, z: s.hook.z, on: s.hook.on, t: s.hook.t, stall: s.hook.st, hang: !!s.hook.hang, top: !!s.hook.top, ledge: s.hook.lg ? { ...s.hook.lg } : null, anchor: !!s.hook.an, pulling: !!s.hook.pu } : null,
  });
  return m;
}

// ---- the Coil: a serpent whose body is a pure function of time ----
export function coilPoint(i, t, out = {}) {
  const a = COIL.speed * t - i * COIL.spacing;
  const r = 30 + 7 * Math.sin(a * 2.3 + 1);
  out.x = r * Math.sin(a);
  out.z = r * Math.cos(a);
  out.y = 148 + 9 * Math.sin(a * 1.7) + 2.5 * Math.sin(i * 0.5 + t * 1.2);
  return out;
}
