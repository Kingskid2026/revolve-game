// Everything that wants you dead: crawlers, centipedes, armored flyers, and the Coil.
// The server only moves bodies and keeps score. Legs, plates, wings and ribs are all
// drawn on the client from these positions and states. The Coil's body is a pure
// function (see shared/coil.js), so here it's a clock, a pose, and its plates.
import { coilMouth, coilPoint, coilRadius, coilSurface } from '../shared/coil.js';
import { rearLinks, settleLinks } from './coop-strike.js';
import { eachRoofShell, leaveRide } from '../shared/sim.js';
import { NORMALS, RS, hungAt, normalCode, probeAxis, pushClear, pushClearHung, roofAt, roofReach, roofTop, roofUnder, solidAt } from '../shared/surface.js';

const r2 = (v) => Math.round(v * 100) / 100;
const riding = (p) => Boolean(p.m.ride || p.m.hook?.on?.startsWith('coil:'));

function nearestTarget(game, e, range) {
  let best = null;
  let bd = range;
  for (const p of game.players.values()) {
    if (p.downed || riding(p) || p.onCoil) continue;
    // Kite isn't much of a decoy: it has to be a lot closer than you are to be picked.
    const d = Math.hypot(p.m.x - e.x, p.m.y - e.y, p.m.z - e.z) * (p.bot ? game.cfg.bot.decoy : 1);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

// Flyers are the one thing that follows you up onto its back.
function nearestHuman(game, e) {
  let best = null;
  let bd = Infinity;
  for (const p of game.players.values()) {
    if (p.bot || p.downed) continue;
    const d = Math.hypot(p.m.x - e.x, p.m.y - e.y, p.m.z - e.z);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

// ---------- walking on boxes and roofs ----------
// A walker has a surface normal (e.n, an index into NORMALS) and what it's on: a box (e.sup) or a
// roof's tiles (e.roof, on top with n 0 or under its eave with n 1). Or it's in the air (e.air).
// Its center sits e.clear off the surface. It never goes through anything a player can't: boxes
// and the same roof shells the feet stand on.
const AIR_CLEAR = 0.34; // a body in the air keeps this far off anything it passes
const ROOF_DROP = 0.95; // how far the tiles can fall away under it in one step and still be followed

// It has run into box b, moving along (ux, uy, uz). It now walks on the face it hit.
function attach(e, b, qx, qy, qz, ux, uy, uz) {
  let axis = 1;
  let sign = 1;
  let pen = Infinity;
  const try1 = (a, u, q, lo, hi) => {
    if (u > 0.04 && q - lo < pen) { pen = q - lo; axis = a; sign = -1; }
    if (u < -0.04 && hi - q < pen) { pen = hi - q; axis = a; sign = 1; }
  };
  try1(0, ux, qx, b.minX, b.maxX);
  try1(1, uy, qy, b.minY, b.maxY);
  try1(2, uz, qz, b.minZ, b.maxZ);
  e.n = normalCode(axis, sign);
  e.sup = b;
  e.roof = null;
  e.air = false;
  const face = axis === 0 ? (sign > 0 ? b.maxX : b.minX) : axis === 1 ? (sign > 0 ? b.maxY : b.minY) : (sign > 0 ? b.maxZ : b.minZ);
  if (axis === 0) { e.x = face + sign * e.clear; e.vx = 0; }
  else if (axis === 1) { e.y = face + sign * e.clear; e.vy = 0; }
  else { e.z = face + sign * e.clear; e.vz = 0; }
}

// On a roof's tiles, or under its eave.
function attachRoof(e, r, top, under, onTop) {
  e.roof = r;
  e.sup = null;
  e.air = false;
  e.n = onTop ? 0 : 1;
  e.y = onTop ? top + e.clear : under - e.clear;
  e.vy = 0;
}

// Moving into a roof's tiles from above or below: it takes hold of them. py is where it was.
function roofContact(game, e, py) {
  let hit = false;
  eachRoofShell(game.level, e.x, e.z, (r, top, under) => {
    if (r === e.roof) return false;
    if (py >= top + e.clear * 0.6 && e.y - e.clear < top && e.vy <= 0.5) { attachRoof(e, r, top, under, true); hit = true; return true; }
    if (py <= under - e.clear * 0.6 && e.y + e.clear > under && e.vy >= -0.5) { attachRoof(e, r, top, under, false); hit = true; return true; }
    if (e.y > under && e.y < top) { attachRoof(e, r, top, under, top - e.y < e.y - under); hit = true; return true; }
    return false;
  });
  return hit;
}

// Pushed inside something: out through the nearest face.
function unstick(game, e) {
  const b = solidAt(game.level, e.x, e.y, e.z);
  if (b) {
    const ds = [e.x - b.minX, b.maxX - e.x, e.y - b.minY, b.maxY - e.y, e.z - b.minZ, b.maxZ - e.z];
    let m = 0;
    for (let i = 1; i < 6; i++) if (ds[i] < ds[m]) m = i;
    const axis = m >> 1;
    const sign = m & 1 ? 1 : -1;
    e.n = normalCode(axis, sign);
    e.sup = b;
    e.roof = null;
    e.air = false;
    const face = [b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ][m];
    if (axis === 0) e.x = face + sign * e.clear;
    else if (axis === 1) e.y = face + sign * e.clear;
    else e.z = face + sign * e.clear;
  }
  // In the tiles: out the nearer side, and onto it.
  if (roofAt(game.level, e.x, e.y, e.z)) attachRoof(e, RS.roof, RS.top, RS.under, RS.top - e.y < e.y - RS.under);
}

// Walked off the edge of its box: round the corner onto the next face.
function wrapEdge(e) {
  const s = e.sup;
  if (!s) return false;
  const N = NORMALS[e.n];
  const cx = e.x - N[0] * e.clear;
  const cy = e.y - N[1] * e.clear;
  const cz = e.z - N[2] * e.clear;
  let axis = -1;
  let sign = 0;
  let over = 0;
  const pick = (a, c, lo, hi) => {
    if (c - hi > over) { over = c - hi; axis = a; sign = 1; }
    if (lo - c > over) { over = lo - c; axis = a; sign = -1; }
  };
  pick(0, cx, s.minX, s.maxX);
  pick(1, cy, s.minY, s.maxY);
  pick(2, cz, s.minZ, s.maxZ);
  if (axis < 0) return false;
  const Mx = Math.max(s.minX, Math.min(s.maxX, cx));
  const My = Math.max(s.minY, Math.min(s.maxY, cy));
  const Mz = Math.max(s.minZ, Math.min(s.maxZ, cz));
  const code = normalCode(axis, sign);
  const M = NORMALS[code];
  e.x = Mx + M[0] * e.clear - N[0] * 0.25;
  e.y = My + M[1] * e.clear - N[1] * 0.25;
  e.z = Mz + M[2] * e.clear - N[2] * 0.25;
  const vn = e.vx * M[0] + e.vy * M[1] + e.vz * M[2];
  // What was running out over the edge now runs down the new face.
  e.vx += (-N[0] * Math.abs(vn)) - M[0] * vn;
  e.vy += (-N[1] * Math.abs(vn)) - M[1] * vn;
  e.vz += (-N[2] * Math.abs(vn)) - M[2] * vn;
  e.n = code;
  return true;
}

// A point of a roof just inside its lip, on the side nearest (x, z).
const LIP = { x: 0, z: 0, ox: 0, oz: 0 };
function lipPoint(r, x, z, k = 0.97) {
  const L = roofReach(r, x, z);
  LIP.ox = L.ox; LIP.oz = L.oz;
  LIP.x = L.ox ? r.cx + L.ox * (r.hx + r.over * k) : x;
  LIP.z = L.oz ? r.cz + L.oz * (r.hz + r.over * k) : z;
  return LIP;
}

// Ran off the end of a roof's tiles. From under the eave it climbs round the lip onto the top. From
// the top it goes down after what it wants if that's below, by dropping (a crawler) or round the lip
// and under (the centipede). Otherwise it stops at the lip: nothing walks off a roof by accident.
function offRoof(game, e) {
  const r = e.roof;
  if (roofReach(r, e.x, e.z).k < 1) return false; // back inside its outline: a wall or a deck has it
  const L = lipPoint(r, e.x, e.z);
  let top = e.y;
  let under = e.y;
  eachRoofShell(game.level, L.x, L.z, (o, t, u) => { if (o === r) { top = t; under = u; return true; } return false; });
  const out = e.vx * L.ox + e.vz * L.oz;
  const below = (e.gy ?? e.y) < e.y - 2.5;
  if (e.n === 1 || (below && !e.drops)) {
    // Round the lip: what was heading out now heads back in, on the other side of the tiles.
    const onTop = e.n === 1;
    e.x = L.x; e.z = L.z;
    attachRoof(e, r, top, under, onTop);
    if (out > 0) { e.vx -= L.ox * out * 2; e.vz -= L.oz * out * 2; }
    return true;
  }
  if (below) return false; // over it goes
  e.x = L.x; e.z = L.z;
  e.y = top + e.clear;
  if (out > 0) { e.vx -= L.ox * out; e.vz -= L.oz * out; }
  return true;
}

// Which way to head along a surface to get to (gx, gy, gz). Mostly straight there. Upside down
// under a slab or an eave, the way up is out past its edge and the way down is in to its wall.
// On a floor with what it wants underneath, the way down is over the nearest edge.
const WAY = { x: 0, y: 0, z: 0 };
function nearestSide(b, x, z) {
  const ds = [x - b.minX, b.maxX - x, z - b.minZ, b.maxZ - z];
  let m = 0;
  for (let i = 1; i < 4; i++) if (ds[i] < ds[m]) m = i;
  return m;
}
function wayTo(e, gx, gy, gz) {
  let dx = gx - e.x;
  let dy = gy - e.y;
  let dz = gz - e.z;
  if (e.n === 1 && Math.abs(gy - e.y) > 1.5) {
    const up = gy > e.y;
    if (e.roof) {
      const L = roofReach(e.roof, e.x, e.z);
      const s = up ? 1 : -1;
      dx = L.ox ? L.ox * s * 4 : dx * 0.2;
      dz = L.oz ? L.oz * s * 4 : dz * 0.2;
    } else if (e.sup) {
      const b = e.sup;
      if (up) {
        const m = nearestSide(b, e.x, e.z);
        dx = m === 0 ? -4 : m === 1 ? 4 : dx * 0.2;
        dz = m === 2 ? -4 : m === 3 ? 4 : dz * 0.2;
      } else {
        dx = (b.minX + b.maxX) / 2 - e.x;
        dz = (b.minZ + b.maxZ) / 2 - e.z;
      }
    }
    dy = 0;
  } else if (e.n === 0 && gy < e.y - 3 && e.sup && !e.roof) {
    const b = e.sup;
    if (gx > b.minX && gx < b.maxX && gz > b.minZ && gz < b.maxZ) {
      const m = nearestSide(b, e.x, e.z);
      dx = m === 0 ? -4 : m === 1 ? 4 : 0;
      dz = m === 2 ? -4 : m === 3 ? 4 : 0;
    }
  } else if (e.n === 0 && e.roof && gy < e.y - 2.5) {
    const L = roofReach(e.roof, e.x, e.z);
    if (L.ox) dx = L.ox * 4;
    if (L.oz) dz = L.oz * 4;
  }
  WAY.x = dx; WAY.y = dy; WAY.z = dz;
  return WAY;
}

// One step along the surface, toward a goal, at a given speed.
function crawl(game, e, gx, gy, gz, speed, accel, dt) {
  const N = NORMALS[e.n];
  e.gy = gy;
  const W = wayTo(e, gx, gy, gz);
  let dx = W.x;
  let dy = W.y;
  let dz = W.z;
  const dn = dx * N[0] + dy * N[1] + dz * N[2];
  dx -= N[0] * dn; dy -= N[1] * dn; dz -= N[2] * dn;
  const d = Math.hypot(dx, dy, dz);
  const want = d > 0.05 ? Math.min(speed, d * 3.5) : 0;
  const k = Math.min(1, (accel * dt) / Math.max(speed, 1));
  const ux = d > 0.05 ? dx / d : 0;
  const uy = d > 0.05 ? dy / d : 0;
  const uz = d > 0.05 ? dz / d : 0;
  e.vx += (ux * want - e.vx) * k;
  e.vy += (uy * want - e.vy) * k;
  e.vz += (uz * want - e.vz) * k;
  const vn = e.vx * N[0] + e.vy * N[1] + e.vz * N[2];
  e.vx -= N[0] * vn; e.vy -= N[1] * vn; e.vz -= N[2] * vn;
  moveOnSurface(game, e, dt);
}

function moveOnSurface(game, e, dt) {
  const level = game.level;
  const py = e.y;
  let N = NORMALS[e.n];
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  e.z += e.vz * dt;
  const sp = Math.hypot(e.vx, e.vy, e.vz);
  if (sp > 0.05) {
    // A wall ahead: climb it.
    const ux = e.vx / sp;
    const uy = e.vy / sp;
    const uz = e.vz / sp;
    const qx = e.x + ux * 0.7;
    const qy = e.y + uy * 0.7;
    const qz = e.z + uz * 0.7;
    const b = solidAt(level, qx, qy, qz);
    if (b) {
      attach(e, b, qx, qy, qz, ux, uy, uz);
      N = NORMALS[e.n];
    }
  }
  // Up a wall into an eave, or down a wall onto a roof's tiles: onto them, or under them. Floors
  // and ceilings find tiles as what holds them, below.
  if (e.n >= 2 && Math.abs(e.vy) > 0.3 && roofContact(game, e, py)) N = NORMALS[e.n];
  let held = false;
  const c = e.clear;
  if (e.n === 0) {
    // Floors: a box top or a roof's tiles, whichever is higher under it.
    const s = solidAt(level, e.x, e.y - c - 0.3, e.z);
    const bt = s ? s.maxY : -Infinity;
    const rt = roofTop(level, e.x, e.z, e.y - c - ROOF_DROP, e.y - c + 0.45);
    if (rt > bt) { e.roof = RS.roof; e.sup = null; e.y = rt + c; held = true; }
    else if (s) { e.sup = s; e.roof = null; e.y = bt + c; held = true; }
  } else if (e.n === 1) {
    // Ceilings: a box's underside or a roof's, whichever is lower over it.
    const s = solidAt(level, e.x, e.y + c + 0.3, e.z);
    const bb = s ? s.minY : Infinity;
    const ru = roofUnder(level, e.x, e.z, e.y + c - 0.45, e.y + c + ROOF_DROP);
    if (ru < bb) { e.roof = RS.roof; e.sup = null; e.y = ru - c; held = true; }
    else if (s) { e.sup = s; e.roof = null; e.y = bb - c; held = true; }
  } else {
    const s = solidAt(level, e.x - N[0] * (c + 0.3), e.y - N[1] * (c + 0.3), e.z - N[2] * (c + 0.3));
    if (s) {
      e.sup = s;
      e.roof = null;
      if (N[0]) e.x = (N[0] > 0 ? s.maxX : s.minX) + N[0] * c;
      else e.z = (N[2] > 0 ? s.maxZ : s.minZ) + N[2] * c;
      held = true;
    }
  }
  if (!held && !(e.roof ? offRoof(game, e) : wrapEdge(e))) {
    e.air = true;
    e.sup = null;
    e.roof = null;
  }
  unstick(game, e);
  // Round a corner, or along a wall that meets its floor: the body stays clear of both.
  pushClear(level, e, e.body ?? AIR_CLEAR);
}

// Ballistic. Lands on whatever it meets, whichever way up that is: boxes and roofs alike. Fast
// enough to cross a slab in a tick, it takes smaller steps.
function flyStep(game, e, dt, g) {
  e.vy -= g * dt;
  const sp = Math.hypot(e.vx, e.vy, e.vz) || 1;
  const steps = Math.min(5, Math.max(1, Math.ceil((sp * dt) / 0.35)));
  const h = dt / steps;
  const ux = e.vx / sp;
  const uy = e.vy / sp;
  const uz = e.vz / sp;
  for (let i = 0; i < steps; i++) {
    const py = e.y;
    e.x += e.vx * h;
    e.y += e.vy * h;
    e.z += e.vz * h;
    const qx = e.x + ux * e.clear;
    const qy = e.y + uy * e.clear;
    const qz = e.z + uz * e.clear;
    const b = solidAt(game.level, qx, qy, qz) ?? solidAt(game.level, e.x, e.y, e.z);
    if (b) {
      attach(e, b, qx, qy, qz, ux, uy, uz);
      e.vx *= 0.3; e.vy *= 0.3; e.vz *= 0.3;
      unstick(game, e);
      return;
    }
    if (roofContact(game, e, py)) {
      e.vx *= 0.3; e.vy *= 0.3; e.vz *= 0.3;
      return;
    }
  }
}

function launchTo(e, tx, ty, tz, T, g) {
  e.vx = (tx - e.x) / T;
  e.vz = (tz - e.z) / T;
  e.vy = (ty - e.y + 0.5 * g * T * T) / T;
  e.air = true;
  e.sup = null;
  e.roof = null;
}

// Fell into the clouds: it comes back at the lantern, so a fight can always be finished. Somewhere
// with room for it, above the lantern's floor and never inside the spire.
function rescue(game, e) {
  const l = game.lantern;
  if (e.y > l.y - 45) return false;
  const a = game.rand() * Math.PI * 2;
  const at = freeSpot(game, l.x + Math.sin(a) * 3, l.y + 7, l.z + Math.cos(a) * 3, e.body ?? e.r ?? 1);
  e.x = at.x; e.y = at.y; e.z = at.z;
  e.vx = 0; e.vy = 0; e.vz = 0;
  e.air = true;
  e.sup = null;
  e.roof = null;
  return true;
}

// A point near (x, y, z) with room for a body this big: the point itself if it has room, otherwise
// the nearest of a few rings around it, a little higher first.
function freeSpot(game, x, y, z, r) {
  if (roomFor(game, x, y, z, r)) return { x, y, z };
  for (const up of [0, 2, 4, -2, 7]) {
    for (const d of [1.5, 3, 5, 8, 12]) {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const px = x + Math.sin(a) * d;
        const pz = z + Math.cos(a) * d;
        if (roomFor(game, px, y + up, pz, r)) return { x: px, y: y + up, z: pz };
      }
    }
  }
  return { x, y, z };
}

// Boxed in behind something it can't jump: it comes back round from above, out of sight,
// and lands near you. Nothing can hide from a fight by getting stuck.
function comeAround(game, e, T) {
  const start = game.rand() * Math.PI * 2;
  for (let i = 0; i < 8; i++) {
    const a = start + (i / 8) * Math.PI * 2;
    const x = T.x + Math.sin(a) * 6;
    const y = T.y + 6;
    const z = T.z + Math.cos(a) * 6;
    if (solidAt(game.level, x, y, z)) continue;
    let clear = true;
    for (let k = 1; k < 5 && clear; k++) {
      const f = k / 5;
      if (solidAt(game.level, x + (T.x - x) * f, y + (T.y + 1 - y) * f, z + (T.z - z) * f)) clear = false;
    }
    if (!clear) continue;
    e.x = x; e.y = y; e.z = z;
    e.vx = 0; e.vy = 0; e.vz = 0;
    e.air = true;
    e.sup = null;
    e.roof = null;
    return true;
  }
  return false;
}

// Getting nowhere? Measured by whether the distance to the goal keeps shrinking.
function stalled(e, d, dt, limit) {
  if (d < (e.best ?? Infinity) - 0.4) { e.best = d; e.stallT = 0; return false; }
  e.stallT = (e.stallT ?? 0) + dt;
  if (e.stallT > limit) { e.stallT = 0; e.best = Infinity; return true; }
  return false;
}

// ---------- spawning ----------
const base = (game, prefix, kind, x, y, z, hp, r) => ({
  id: game.id(prefix), kind, x, y, z, vx: 0, vy: 0, vz: 0, hp, maxHp: hp, r, state: 'rest', t: 0.5,
});

export function spawnCrawler(game, x0, y0, z0) {
  const c = game.cfg.crawler;
  const { x, y, z } = freeSpot(game, x0, y0, z0, AIR_CLEAR);
  const e = base(game, 'c', 'crawler', x, y, z, c.maxHp, c.radius);
  Object.assign(e, { clear: c.clear, body: AIR_CLEAR, n: 0, sup: null, roof: null, drops: true, air: true, state: 'leap', t: 0, hit: false, tx: x, ty: y, tz: z, side: game.rand() < 0.5 ? -1 : 1, sk: 0, dart: true, jit: 0, bones: c.bones, burst: c.boneBurst });
  game.enemies.push(e);
  return e;
}

export function spawnCentipede(game, x0, y0, z0, links = game.cfg.centipede.links) {
  const c = game.cfg.centipede;
  const { x, y, z } = freeSpot(game, x0, y0, z0, LINK_CLEAR);
  const chain = { id: game.nextId++, links: [], trail: [], state: 'crawl', t: c.every, stop: 0, hit: false, tx: x, ty: y, tz: z, bodyCd: 0 };
  for (let k = 0; k < links; k++) {
    const hp = k === 0 ? c.headHp : c.linkHp;
    const e = base(game, 'p', 'centipede', x, y, z, hp, c.radius);
    Object.assign(e, { clear: c.clear, body: LINK_CLEAR, n: 0, sup: null, roof: null, drops: false, air: k === 0, state: k === 0 ? 'leap' : 'link', chain, link: k, bones: k === 0 ? c.headBones : c.bones, burst: c.boneBurst });
    chain.links.push(e);
    game.enemies.push(e);
  }
  return chain.links[0];
}

export function spawnFlyer(game, x0, y0, z0) {
  const c = game.cfg.flyer;
  const { x, y, z } = freeSpot(game, x0, y0, z0, c.radius);
  const e = base(game, 'f', 'flyer', x, y, z, c.maxHp, c.radius);
  Object.assign(e, { armor: c.armor, armorMax: c.armor, state: 'hover', t: 1.5 + game.rand() * 2, a: game.rand() * Math.PI * 2, side: game.rand() < 0.5 ? -1 : 1, diveT: c.diveEvery * (0.7 + game.rand() * 0.6), tx: x, ty: y, tz: z, hit: false, stun: 0, low: 1, bones: c.bones, burst: c.boneBurst });
  game.enemies.push(e);
  return e;
}

// The old flying eye. No section sends these any more, but it's a simple target for tests.
export function spawnDrone(game, x, y, z) {
  const c = game.cfg.drone;
  const e = base(game, 'd', 'drone', x, y, z, c.maxHp, c.radius);
  Object.assign(e, { state: 'rest', t: 0.8 + game.rand() * 1.2, orbit: game.rand() * Math.PI * 2, hit: false, tx: x, ty: y, tz: z, stun: 0, bones: c.bones, burst: c.boneBurst });
  game.enemies.push(e);
  return e;
}

export function spawnEnemy(game, kind, x, y, z, opts = {}) {
  if (kind === 'crawler') return spawnCrawler(game, x, y, z);
  if (kind === 'centipede') return spawnCentipede(game, x, y, z, opts.links);
  if (kind === 'flyer') return spawnFlyer(game, x, y, z);
  return spawnDrone(game, x, y, z);
}

// A wave comes in around the section's fight. Crawlers drop from the eaves, the centipede
// comes down a little further out, and flyers arrive from the open air.
export function spawnEncounter(game, at, wave) {
  const start = game.rand() * Math.PI * 2;
  // Two people are worth more than one and Kite.
  const crawlers = (wave.crawler ?? 0) + (wave.crawler && game.humans().length > 1 ? game.cfg.crawler.pairExtra : 0);
  for (let i = 0; i < crawlers; i++) {
    const a = start + (i / Math.max(1, crawlers)) * Math.PI * 2 + (game.rand() - 0.5) * 0.5;
    const d = 8 + game.rand() * 3;
    spawnCrawler(game, at.x + Math.sin(a) * d, at.y + 7 + game.rand() * 2, at.z + Math.cos(a) * d);
  }
  for (let i = 0; i < (wave.centipede ?? 0); i++) {
    const a = start + 1 + i * 2;
    spawnCentipede(game, at.x + Math.sin(a) * 9, at.y + 7, at.z + Math.cos(a) * 9);
  }
  for (let i = 0; i < (wave.flyer ?? 0); i++) {
    const y = Math.min(at.y + 9, game.capY - 1.5);
    // Out of the open air, never inside the spire: round from where it would have come until
    // there's room for it and a clear way in.
    let a = start + 2 + i * 2.2;
    for (let k = 0; k < 16; k++) {
      const t = start + 2 + i * 2.2 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
      const x = at.x + Math.sin(t) * 16;
      const z = at.z + Math.cos(t) * 16;
      if (roomFor(game, x, y, z, game.cfg.flyer.radius) && clearLine(game, { x, y, z }, at.x, at.y, at.z)) { a = t; break; }
    }
    spawnFlyer(game, at.x + Math.sin(a) * 16, y, at.z + Math.cos(a) * 16);
  }
}

// What goes over the wire. Kinds add what the client can't work out for itself.
export function enemyWire(e) {
  const o = { id: e.id, kind: e.kind, x: r2(e.x), y: r2(e.y), z: r2(e.z), hp: Math.ceil(e.hp), maxHp: e.maxHp, state: e.state };
  if (e.kind === 'crawler') {
    o.extra = { n: e.air ? -1 : e.n };
    if (e.falling) o.extra.f = 1; // knocked off its floor and going down: it's done for
    if (e.state === 'wind') o.extra.a = [r2(e.tx), r2(e.ty), r2(e.tz)];
  } else if (e.kind === 'centipede') {
    const ch = e.chain;
    o.extra = { n: e.air ? -1 : e.n, c: ch.id, i: e.link };
    if (e.link === 0) {
      o.state = ch.state;
      if (ch.still && ch.state === 'crawl') o.extra.s = 1; // holding dead still between surges
      if (ch.state === 'rear') o.extra.a = [r2(ch.tx), r2(ch.ty), r2(ch.tz)];
    }
  } else if (e.kind === 'flyer') {
    o.extra = { ar: r2(e.armor / e.armorMax) };
    if (e.state === 'aim' || e.state === 'wind') o.extra.a = [r2(e.tx), r2(e.ty), r2(e.tz)];
  } else if (e.state === 'wind') {
    o.extra = { a: [r2(e.tx), r2(e.ty), r2(e.tz)] };
  }
  if (e.stray) o.stray = 1; // let loose when the seal opened
  return o;
}

// ---------- crawlers ----------
function updateCrawler(game, e, dt, ctx) {
  const c = game.cfg.crawler;
  e.t -= dt;
  if (e.air) {
    const g = e.state === 'launched' ? game.cfg.melee.launchedGravity : c.gravity;
    flyStep(game, e, dt, g);
    if (e.air) pushClear(game.level, e, AIR_CLEAR); // flying past a wall, the body doesn't graze it
    if (e.state === 'pounce' && !e.hit) {
      for (const p of game.players.values()) {
        if (p.downed || riding(p)) continue;
        const dx = p.m.x - e.x;
        const dy = p.m.y + 1 - e.y;
        const dz = p.m.z - e.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        if (d < c.hitRange) {
          e.hit = true;
          game.hurtPlayer(p, c.damage, (dx / d) * c.knockback, 3, (dz / d) * c.knockback, { e, parry: true });
          break;
        }
      }
    }
    // Knocked off the floor it was on: no landing on the one below. It's dead before it gets there.
    if (e.knocked && e.vy < 0 && e.y < e.knockY - c.fallDie) {
      game.killEnemy(e, e.lastBy ?? null, false, 'fall');
      return;
    }
    e.falling = Boolean(e.knocked && e.vy < -3 && e.y < e.knockY - c.fallShow);
    if (rescue(game, e)) e.state = 'leap';
    if (!e.air) {
      e.knocked = false;
      e.falling = false;
      if (e.state === 'pounce') { e.state = 'rest'; e.t = c.restMin + game.rand() * (c.restMax - c.restMin); }
      else if (e.state === 'launched') { e.state = 'rest'; e.t = game.cfg.melee.launchedRecover; }
      else if (e.state === 'leap') { e.state = 'rest'; e.t = 0.25; }
    }
    return;
  }
  const target = nearestTarget(game, e, game.reached ? Infinity : c.aggro);
  if (e.state === 'rest' || e.state === 'stagger') {
    e.vx *= 0.82; e.vy *= 0.82; e.vz *= 0.82;
    moveOnSurface(game, e, dt);
    if (e.t <= 0) {
      e.state = 'stalk';
      e.t = c.pounceMin + game.rand() * (c.pounceMax - c.pounceMin);
      e.best = Infinity;
      e.stallT = 0;
    }
    return;
  }
  if (e.state === 'wind') {
    // Low, still, staring. It stops tracking just before it goes.
    e.vx *= 0.7; e.vy *= 0.7; e.vz *= 0.7;
    moveOnSurface(game, e, dt);
    if (target && e.t > c.aimLock) { e.tx = target.m.x; e.ty = target.m.y + 0.8; e.tz = target.m.z; }
    if (e.t <= 0) {
      const d = Math.hypot(e.tx - e.x, e.ty - e.y, e.tz - e.z);
      launchTo(e, e.tx, e.ty, e.tz, Math.max(0.3, Math.min(1.5, d / c.pounceSpeed)), c.gravity);
      e.state = e.hop ? 'leap' : 'pounce';
      e.hop = false;
      e.hit = false;
      ctx.pouncing -= 1;
    }
    return;
  }
  // Stalking.
  if (!target) {
    e.vx *= 0.85; e.vy *= 0.85; e.vz *= 0.85;
    moveOnSurface(game, e, dt);
    return;
  }
  const T = target.m;
  const dx = T.x - e.x;
  const dy = T.y + 0.3 - e.y;
  const dz = T.z - e.z;
  const d = Math.hypot(dx, dy, dz);
  // It moves in fits and starts: a dart, a dead stop, a change of mind.
  e.sk -= dt;
  if (e.sk <= 0) {
    e.dart = !e.dart;
    e.sk = e.dart ? 0.3 + game.rand() * 0.5 : 0.08 + game.rand() * 0.28;
    e.jit = (game.rand() - 0.5) * 1.5;
    if (game.rand() < 0.2) e.side = -e.side;
  }
  const far = d > c.ring + 5;
  const ang = Math.atan2(-dx, -dz) + e.side * (far ? 0.25 : 0.75) + e.jit * 0.5;
  const reach = far ? c.ring * 0.6 : c.ring;
  let gx = T.x + Math.sin(ang) * reach;
  let gy = T.y + 0.3;
  let gz = T.z + Math.cos(ang) * reach;
  // Keeps off its neighbors, so a group spreads out and surrounds.
  for (const o of ctx.crawlers) {
    if (o === e) continue;
    const ox = e.x - o.x;
    const oz = e.z - o.z;
    const od = ox * ox + oz * oz;
    if (od < 9 && od > 0.001) { const f = (3 - Math.sqrt(od)); gx += ox * f; gz += oz * f; }
  }
  const speed = (far ? c.speed : c.stalkSpeed) * (e.dart ? 1 : 0.06);
  crawl(game, e, gx, gy, gz, speed, c.accel, dt);
  if (e.air) { e.state = 'leap'; return; }

  if (e.t <= 0 && d < c.engage && ctx.pouncing < c.maxPouncing) {
    e.state = 'wind';
    e.t = c.windup;
    e.hop = false;
    e.tx = T.x; e.ty = T.y + 0.8; e.tz = T.z;
    ctx.pouncing += 1;
    // One goes and the pack goes: the others close it off, a beat apart.
    let n = 0;
    for (const o of ctx.crawlers) {
      if (o === e || o.state !== 'stalk') continue;
      n += 1;
      o.t = Math.min(o.t, c.packGap * n);
    }
    return;
  }
  // Under a ledge or across a gap: it jumps for it, with a shorter crouch.
  if (d > c.ring + 1.5 && stalled(e, d, dt, c.stallTime)) {
    e.stalls = (e.stalls ?? 0) + 1;
    if (e.stalls >= 2 && comeAround(game, e, T)) {
      e.stalls = 0;
      e.state = 'leap';
      return;
    }
    const u = Math.hypot(dx, dz) || 1;
    e.state = 'wind';
    e.t = c.windup * 0.6;
    e.hop = true;
    e.tx = T.x - (dx / u) * 2.5; e.ty = T.y + 0.8; e.tz = T.z - (dz / u) * 2.5;
    ctx.pouncing += 1;
  }
}

// ---------- centipedes ----------
const TRAIL_STEP = 0.45;
const LINK_CLEAR = 0.42; // how close to a surface the middle of a link may come

function trailAt(ch, s, out) {
  const tr = ch.trail;
  const f = s / TRAIL_STEP;
  const i = Math.min(tr.length - 1, Math.floor(f));
  if (i < 0) return false;
  const a = tr[i];
  const b = tr[Math.min(tr.length - 1, i + 1)];
  const k = Math.min(1, f - i);
  out.x = a.x + (b.x - a.x) * k;
  out.y = a.y + (b.y - a.y) * k;
  out.z = a.z + (b.z - a.z) * k;
  out.n = a.n;
  return true;
}

function updateCentipede(game, ch, dt) {
  const c = game.cfg.centipede;
  const links = ch.links;
  const head = links[0];
  if (!head) return;
  ch.t -= dt;
  ch.bodyCd = Math.max(0, ch.bodyCd - dt);
  // Short pieces run faster, which is what makes splitting it interesting.
  const speed = c.speed * (1 + (c.links - links.length) * 0.11);
  const target = nearestTarget(game, head, Infinity);
  if (ch.stop > 0) {
    ch.stop -= dt;
    head.vx *= 0.7; head.vy *= 0.7; head.vz *= 0.7;
  } else if (head.air) {
    flyStep(game, head, dt, c.gravity);
    if (rescue(game, head)) ch.state = 'crawl';
    if (!head.air && ch.state === 'leap') ch.state = 'crawl';
  } else if (ch.state === 'rear') {
    head.vx *= 0.75; head.vy *= 0.75; head.vz *= 0.75;
    moveOnSurface(game, head, dt);
    if (target && ch.t > c.aimLock) { ch.tx = target.m.x; ch.ty = target.m.y + 0.8; ch.tz = target.m.z; }
    if (ch.t <= 0) {
      ch.state = 'bite';
      ch.t = c.bite;
      ch.hit = false;
    }
  } else if (ch.state === 'bite') {
    crawl(game, head, ch.tx, ch.ty, ch.tz, c.biteSpeed, 200, dt);
    if (!ch.hit) {
      for (const p of game.players.values()) {
        if (p.downed || riding(p)) continue;
        const dx = p.m.x - head.x;
        const dy = p.m.y + 1 - head.y;
        const dz = p.m.z - head.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        if (d < c.hitRange) {
          ch.hit = true;
          game.hurtPlayer(p, c.biteDamage, (dx / d) * c.knockback, 4, (dz / d) * c.knockback, { e: head, red: true });
          break;
        }
      }
    }
    if (ch.t <= 0) { ch.state = 'rest'; ch.t = c.rest; }
  } else if (ch.state === 'rest') {
    head.vx *= 0.8; head.vy *= 0.8; head.vz *= 0.8;
    moveOnSurface(game, head, dt);
    if (ch.t <= 0) { ch.state = 'crawl'; ch.t = c.every * (0.7 + game.rand() * 0.6); ch.best = Infinity; ch.stallT = 0; }
  } else if (target) {
    const T = target.m;
    const dist = Math.hypot(T.x - head.x, T.y - head.y, T.z - head.z);
    // It weaves as it comes, the way a long body does. And it comes in surges: a scuttle, then
    // dead still for a breath, feelers going, then off again faster than it stopped. Close enough
    // to bite, it doesn't stop.
    const w = Math.sin(game.time * 1.8 + ch.id) * 2.4;
    const u = Math.hypot(T.x - head.x, T.z - head.z) || 1;
    ch.pace = (ch.pace ?? 0) - dt;
    if (ch.pace <= 0) {
      ch.still = !ch.still && dist > c.rearAt + 2;
      ch.pace = ch.still ? c.stillMin + game.rand() * (c.stillMax - c.stillMin) : c.surgeMin + game.rand() * (c.surgeMax - c.surgeMin);
    }
    const surge = ch.still ? c.stillSpeed : c.surge;
    crawl(game, head, T.x + ((T.z - head.z) / u) * w, T.y + 0.3, T.z - ((T.x - head.x) / u) * w, speed * surge, c.accel * (ch.still ? 2.5 : 1.4), dt);
    if (ch.t <= 0 && dist < c.rearAt) {
      ch.state = 'rear';
      ch.t = c.rear;
      ch.tx = T.x; ch.ty = T.y + 0.8; ch.tz = T.z;
    } else if (!head.air && dist > 4 && stalled(ch, dist, dt, c.stallTime)) {
      // Nothing to walk on between here and there: the whole length of it jumps.
      ch.stalls = (ch.stalls ?? 0) + 1;
      if (ch.stalls >= 3 && comeAround(game, head, T)) {
        ch.stalls = 0;
        ch.state = 'leap';
        ch.trail.length = 0;
        for (const o of links) { o.x = head.x; o.y = head.y; o.z = head.z; }
        return;
      }
      const fl = Math.max(0.7, Math.min(1.8, dist / 16));
      launchTo(head, T.x, T.y + 1, T.z, fl, c.gravity);
      ch.state = 'leap';
    }
  }
  // Everything behind the head follows the same path the head took, corners and all.
  const tr = ch.trail;
  const last = tr[0];
  if (!last || Math.hypot(head.x - last.x, head.y - last.y, head.z - last.z) >= TRAIL_STEP) {
    tr.unshift({ x: head.x, y: head.y, z: head.z, n: head.air ? -1 : head.n });
    const keep = Math.ceil((links.length * c.spacing) / TRAIL_STEP) + 3;
    if (tr.length > keep) tr.length = keep;
  }
  for (let k = 1; k < links.length; k++) {
    const e = links[k];
    if (trailAt(ch, k * c.spacing, e)) {
      e.air = e.n === -1;
      if (e.air) e.n = 0;
      // Between two points of the path, round a corner: the body bends round the edge it's
      // crawling over, never through it.
      pushClear(game.level, e, LINK_CLEAR);
    }
    e.state = 'link';
  }
  // Touching any of it hurts a little.
  if (ch.bodyCd <= 0) {
    for (const p of game.players.values()) {
      if (p.downed || riding(p)) continue;
      for (let k = 1; k < links.length; k++) {
        const e = links[k];
        const dx = p.m.x - e.x;
        const dy = p.m.y + 0.6 - e.y;
        const dz = p.m.z - e.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < 1.5) {
          const l = Math.sqrt(d) || 1;
          game.hurtPlayer(p, c.bodyDamage, (dx / l) * 6, 3, (dz / l) * 6);
          ch.bodyCd = c.bodyCooldown;
          break;
        }
      }
    }
  }
}

// A link thrown up off a launcher rears into open air only: under an eave it stops at the tiles.
function roomToRear(game, ch) {
  for (const e of ch.links) {
    if (!(e.popY > 0)) continue;
    const base = e.y - e.popY;
    const room = probeAxis(game.level, e.x, base, e.z, 1, 1, e.popY + LINK_CLEAR + 0.1);
    if (room < 0) continue;
    const keep = Math.max(0, room - LINK_CLEAR);
    if (keep < e.popY) { e.y = base + keep; e.popY = keep; }
  }
}

// A link died. The piece behind it carries on as a centipede of its own.
function breakChain(game, e) {
  const ch = e.chain;
  const k = ch.links.indexOf(e);
  if (k < 0) return;
  // The head is the whole animal. What's behind it dies with it.
  if (k === 0 && game.cfg.centipede.headKillsBody) {
    const rest = ch.links.slice(1);
    ch.links.length = 0;
    ch.dead = true;
    for (const o of rest) game.killEnemy(o, e.lastBy ?? null);
    return;
  }
  const rear = ch.links.slice(k + 1);
  ch.links.length = k;
  if (rear.length) {
    const nu = { id: game.nextId++, links: rear, trail: [], state: 'rest', t: 0.7, stop: 0, hit: false, tx: e.x, ty: e.y, tz: e.z, bodyCd: 1 };
    const from = Math.floor(((k + 1) * game.cfg.centipede.spacing) / TRAIL_STEP);
    nu.trail = ch.trail.slice(from);
    rear.forEach((o, i) => { o.chain = nu; o.link = i; o.state = i === 0 ? 'rest' : 'link'; });
    const head = rear[0];
    head.vx = 0; head.vy = 0; head.vz = 0;
    const N = NORMALS[Math.max(0, head.n)];
    head.air = false;
    if (!solidAt(game.level, head.x - N[0] * (head.clear + 0.3), head.y - N[1] * (head.clear + 0.3), head.z - N[2] * (head.clear + 0.3))) head.air = true;
    head.sup = solidAt(game.level, head.x - N[0] * (head.clear + 0.3), head.y - N[1] * (head.clear + 0.3), head.z - N[2] * (head.clear + 0.3));
    game.events.push({ type: 'chainBreak', x: r2(e.x), y: r2(e.y), z: r2(e.z), front: k > 0 ? 1 : 0 });
  }
  if (k === 0 && ch.links.length === 0) ch.dead = true;
}

// ---------- flyers ----------
// Kept out of everything a player can't walk through: walls, slabs, decks, rafts and roof tiles.
// And off what hangs in the air, which a player can: the colossal chains, the chains between the
// decks and the strings of paper lanterns. Whatever it was flying into, that part of its speed is gone.
function pushOut(game, e) {
  const px = e.x; const py = e.y; const pz = e.z;
  if (!(pushClear(game.level, e, e.r) + pushClearHung(game.level, e, e.r))) return;
  let nx = e.x - px; let ny = e.y - py; let nz = e.z - pz;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l; ny /= l; nz /= l;
  const vn = e.vx * nx + e.vy * ny + e.vz * nz;
  if (vn < 0) { e.vx -= nx * vn; e.vy -= ny * vn; e.vz -= nz * vn; }
}

export function fireBolt(game, x, y, z, vx, vy, vz, { damage, radius, life, knock, big = false, from = null }) {
  game.bolts ??= [];
  const b = { id: game.nextId++, x, y, z, vx, vy, vz, damage, radius, life, knock, big, from };
  game.bolts.push(b);
  game.events.push({ type: 'bolt', id: b.id, x: r2(x), y: r2(y), z: r2(z), vx: r2(vx), vy: r2(vy), vz: r2(vz), life, r: radius, big: big ? 1 : 0 });
}

function updateBolts(game, dt) {
  const list = game.bolts;
  if (!list?.length) return;
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    b.life -= dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    let end = b.life <= 0;
    let hit = false;
    if (!end) {
      for (const p of game.players.values()) {
        if (p.downed || p.bot || (riding(p) && !p.m.ride)) continue; // riders are fair game
        const dx = p.m.x - b.x;
        const dy = p.m.y + 1 - b.y;
        const dz = p.m.z - b.z;
        const rr = b.radius + 0.55;
        if (dx * dx + dy * dy + dz * dz < rr * rr) {
          const l = Math.hypot(dx, dz) || 1;
          game.hurtPlayer(p, b.damage, (dx / l) * b.knock, 4, (dz / l) * b.knock, { e: b.from, parry: !b.big, bolt: true, x: b.x, y: b.y, z: b.z });
          end = true;
          hit = true;
          break;
        }
      }
    }
    if (!end && solidAt(game.level, b.x, b.y, b.z)) end = true;
    if (end) {
      list.splice(i, 1);
      game.events.push({ type: 'boltEnd', id: b.id, x: r2(b.x), y: r2(b.y), z: r2(b.z), hit: hit ? 1 : 0, big: b.big ? 1 : 0 });
    }
  }
}

function clearLine(game, e, tx, ty, tz, pad = 0) {
  // Sampled, not ray-cast: a shot blocked by a roof just isn't fired yet. Close enough together
  // that a slab can't slip between two samples. A way to fly (pad > 0) also goes round chains and
  // lanterns; a line to see you down doesn't care about them.
  const len = Math.hypot(tx - e.x, ty - e.y, tz - e.z);
  const steps = Math.max(6, Math.ceil(len / 0.7));
  for (let i = 1; i < steps; i++) {
    const k = i / steps;
    const x = e.x + (tx - e.x) * k;
    const y = e.y + (ty - e.y) * k;
    const z = e.z + (tz - e.z) * k;
    if (solidAt(game.level, x, y, z) || roofAt(game.level, x, y, z, pad)) return false;
    if (pad > 0 && hungAt(game.level, x, y, z, pad)) return false;
  }
  return true;
}

// Somewhere it can see you from that it can get to: straight there, or across and then down (or
// up) to it. Out on your open side first. null if nowhere near you will do.
const AT = { x: 0, y: 0, z: 0 };
function roomFor(game, x, y, z, r) {
  AT.x = x; AT.y = y; AT.z = z;
  return pushClear(game.level, AT, r) < 0.05 && !hungAt(game.level, x, y, z, r);
}
function findWay(game, e, T) {
  const c = game.cfg.flyer;
  const open = Math.atan2(T.x, T.z);
  let best = null;
  let bestCost = Infinity;
  for (const R of [c.dropR, c.dropR + 4, c.dropR + 9]) {
    for (let i = 0; i < 12; i++) {
      const a = open + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 6);
      for (const up of [c.dropUp, c.dropUp + 3]) {
        const x = T.x + Math.sin(a) * R;
        const y = Math.min(game.capY - 1.5, T.y + up);
        const z = T.z + Math.cos(a) * R;
        if (!roomFor(game, x, y, z, e.r) || !clearLine(game, { x, y, z }, T.x, T.y + 1, T.z)) continue;
        if (clearLine(game, e, x, y, z, e.r * 0.6)) {
          const cost = Math.hypot(x - e.x, y - e.y, z - e.z);
          if (cost < bestCost) { bestCost = cost; best = [{ x, y, z }]; }
          continue;
        }
        // Across at its own height, then straight down (or up) to it.
        const vy = Math.min(game.capY - 1.5, e.y);
        if (!roomFor(game, x, vy, z, e.r)) continue;
        if (!clearLine(game, e, x, vy, z, e.r * 0.6) || !clearLine(game, { x, y: vy, z }, x, y, z, e.r * 0.6)) continue;
        const cost = Math.hypot(x - e.x, vy - e.y, z - e.z) + Math.abs(vy - y);
        if (cost < bestCost) { bestCost = cost; best = [{ x, y: vy, z }, { x, y, z }]; }
      }
    }
    if (best) break;
  }
  return best;
}

function updateFlyer(game, e, dt) {
  const c = game.cfg.flyer;
  e.t -= dt;
  if (e.stun > 0) {
    e.stun -= dt;
    e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
    e.vx *= 0.9; e.vy *= 0.9; e.vz *= 0.9;
    pushOut(game, e);
    return;
  }
  // Flyers hunt the humans. Kite is what's left if nobody else can be reached, or a flyer
  // could spend the whole fight on the far side of the spire worrying at the bot.
  const target = nearestHuman(game, e) ?? nearestTarget(game, e, Infinity);
  const capY = game.capY - 1.5;
  const T = target?.m;
  if (e.state === 'launched') {
    // Ballistic until it comes back down. An air strike can drive it into the floor.
    const M = game.cfg.melee;
    e.vy -= M.launchedGravity * dt;
    e.vx *= 0.97; e.vz *= 0.97;
    const floor = game.floorBelow(e.x, e.y, e.z) + e.r;
    if (e.y + e.vy * dt < floor) { e.y = floor; e.vy = 0; e.t = 0; }
    if (e.t <= 0) { e.state = 'rest'; e.t = M.launchedRecover; e.vx *= 0.3; e.vz *= 0.3; }
  } else if (e.state === 'exposed') {
    // Its shell is gone and it sinks to where a blade can reach it.
    const floor = (T ? T.y : e.y) + 2.2;
    e.vx *= 0.94; e.vz *= 0.94;
    e.vy += ((floor - e.y) * 1.8 - e.vy) * Math.min(1, dt * 3);
    if (e.t <= 0) { e.state = 'hover'; e.t = 1.2; e.low = 0.55; }
  } else if (e.state === 'rest') {
    // Spent after a dive, low and in reach.
    e.vx *= 0.92; e.vy *= 0.92; e.vz *= 0.92;
    if (e.t <= 0) { e.state = 'hover'; e.t = c.shootMin; e.diveT = c.diveEvery * (0.7 + game.rand() * 0.6); }
  } else if (e.state === 'wind') {
    e.vx *= 0.85; e.vz *= 0.85;
    e.vy += (2.6 - e.vy) * Math.min(1, dt * 5);
    if (T && e.t > c.diveLock) { e.tx = T.x; e.ty = T.y + 1; e.tz = T.z; }
    if (e.t <= 0) {
      const d = Math.hypot(e.tx - e.x, e.ty - e.y, e.tz - e.z) || 1;
      e.vx = ((e.tx - e.x) / d) * c.diveSpeed;
      e.vy = ((e.ty - e.y) / d) * c.diveSpeed;
      e.vz = ((e.tz - e.z) / d) * c.diveSpeed;
      e.state = 'dive';
      e.t = Math.min(1.1, d / c.diveSpeed + 0.08);
      e.hit = false;
    }
  } else if (e.state === 'dive') {
    if (!e.hit) {
      for (const p of game.players.values()) {
        if (p.downed || (riding(p) && !p.m.ride)) continue; // riders are fair game
        const dx = p.m.x - e.x;
        const dy = p.m.y + 1 - e.y;
        const dz = p.m.z - e.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        if (d < c.hitRange) {
          e.hit = true;
          game.hurtPlayer(p, c.diveDamage, (dx / d) * c.knockback, 4, (dz / d) * c.knockback, { e, red: true });
          break;
        }
      }
    }
    if (e.t <= 0) {
      e.state = 'rest';
      e.t = c.rest;
      e.vx *= 0.15; e.vy = 0.5; e.vz *= 0.15;
    }
  } else if (e.state === 'aim') {
    e.vx *= 0.9; e.vy *= 0.9; e.vz *= 0.9;
    if (T && e.t > 0.3) { e.tx = T.x; e.ty = T.y + 1; e.tz = T.z; }
    if (e.t <= 0) {
      const armored = e.armor > 0;
      const shots = armored ? 1 : 2;
      const d = Math.hypot(e.tx - e.x, e.ty - e.y, e.tz - e.z) || 1;
      for (let i = 0; i < shots; i++) {
        const off = shots > 1 ? (i - (shots - 1) / 2) * 0.16 : 0;
        const ux = (e.tx - e.x) / d;
        const uz = (e.tz - e.z) / d;
        fireBolt(game, e.x, e.y - 0.5, e.z, (ux - uz * off) * c.boltSpeed, ((e.ty - e.y) / d) * c.boltSpeed, (uz + ux * off) * c.boltSpeed, { damage: c.boltDamage, radius: c.boltRadius, life: c.boltLife, knock: c.boltKnock, from: e });
      }
      e.state = 'hover';
      e.t = c.shootMin + game.rand() * (c.shootMax - c.shootMin);
    }
  } else if (T) {
    // Hover: drifting around at a distance, above you, out of reach of a blade.
    // It sways from side to side on your open side, away from the spire, where you can see it.
    e.a += dt * 0.38 * e.side;
    const out = Math.atan2(T.x, T.z);
    const ang = out + Math.sin(e.a) * 1.25;
    const R = c.hoverR * (0.5 + e.low * 0.5);
    let gx = T.x + Math.sin(ang) * R;
    let gy = Math.min(capY, T.y + c.hoverUp * e.low + Math.sin(game.time * 1.3 + e.a) * 0.8);
    let gz = T.z + Math.cos(ang) * R;
    // Something between it and you: it finds a way round, never through. A roof over your head
    // can't keep a fight from finishing: it comes down to your height from the open side.
    e.lineT = (e.lineT ?? 0) - dt;
    if (e.lineT <= 0) {
      e.lineT = 0.3;
      e.blocked = !clearLine(game, e, T.x, T.y + 1, T.z);
      // Where it means to hover is behind something too: lower and closer, where it can see you.
      e.lowGoal = !e.blocked && !clearLine(game, { x: gx, y: gy, z: gz }, T.x, T.y + 1, T.z);
    }
    if (e.lowGoal) {
      gx = T.x + Math.sin(ang) * c.dropR;
      gy = T.y + c.dropUp;
      gz = T.z + Math.cos(ang) * c.dropR;
    }
    if (e.blocked) {
      e.blockT = (e.blockT ?? 0) + dt;
      e.wayT = (e.wayT ?? 0) - dt;
      if (!e.way || e.wayT <= 0) {
        e.way = findWay(game, e, T);
        e.wayT = e.way ? 1.2 : 0.6;
      }
      if (e.way) {
        while (e.way.length > 1 && Math.hypot(e.way[0].x - e.x, e.way[0].y - e.y, e.way[0].z - e.z) < 1.5) e.way.shift();
        gx = e.way[0].x; gy = e.way[0].y; gz = e.way[0].z;
      } else {
        // Nowhere yet: out away from the spire, where the air is open, and look again.
        const rad = Math.hypot(e.x, e.z) || 1;
        gx = e.x + (e.x / rad) * 6;
        gz = e.z + (e.z / rad) * 6;
        gy = e.y;
      }
    } else { e.blockT = 0; e.way = null; }
    if (!game.reached && Math.hypot(T.x - e.x, T.z - e.z) > 50) { gx = e.x; gy = e.y; gz = e.z; }
    const dx = gx - e.x;
    const dy = gy - e.y;
    const dz = gz - e.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const want = Math.min(c.speed, d * 1.6);
    const k = Math.min(1, (c.accel * dt) / c.speed);
    e.vx += ((dx / d) * want - e.vx) * k;
    e.vy += ((dy / d) * want - e.vy) * k;
    e.vz += ((dz / d) * want - e.vz) * k;
    e.diveT -= dt;
    const flat = Math.hypot(T.x - e.x, T.z - e.z);
    const dist = Math.hypot(flat, T.y - e.y);
    if (e.blocked) {
      // No dives or shots through a wall. Holds its timers until it's in the open.
      e.diveT = Math.max(e.diveT, 0.2);
      e.t = Math.max(e.t, 0.2);
    } else if ((flat < c.diveNear && e.diveT < c.diveEvery * 0.4) || e.diveT <= 0) {
      e.state = 'wind';
      e.t = c.diveWind;
      e.tx = T.x; e.ty = T.y + 1; e.tz = T.z;
      e.diveT = c.diveEvery;
    } else if (e.t <= 0) {
      if (dist < 32 && clearLine(game, e, T.x, T.y + 1, T.z)) {
        e.state = 'aim';
        e.t = c.aim;
        e.tx = T.x; e.ty = T.y + 1; e.tz = T.z;
      } else e.t = 0.5;
    }
  } else {
    e.vx *= 0.9; e.vy *= 0.9; e.vz *= 0.9;
  }
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  e.z += e.vz * dt;
  if (e.y > capY) { e.y = capY; if (e.vy > 0) e.vy = 0; }
  if (e.y < 1) { e.y = 1; if (e.vy < 0) e.vy = 0; }
  pushOut(game, e);
}

// ---------- the old drone ----------
function updateDrone(game, e, dt, ctx) {
  const c = game.cfg.drone;
  if (e.state === 'launched') {
    const M = game.cfg.melee;
    e.t -= dt;
    e.vy -= M.launchedGravity * dt;
    e.vx *= 0.97;
    e.vz *= 0.97;
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.z += e.vz * dt;
    const floor = game.floorBelow(e.x, e.y, e.z) + e.r;
    if (e.y < floor) {
      e.y = floor;
      e.vy = 0;
      e.t = 0;
    }
    if (e.t <= 0) {
      e.state = 'rest';
      e.t = M.launchedRecover;
    }
    return;
  }
  const target = nearestTarget(game, e, game.reached ? Infinity : c.aggro);
  if (e.stun > 0) {
    e.stun -= dt;
    return; // caught in the hit for a moment
  }
  e.t -= dt;
  if (e.state === 'wind') {
    e.vx *= 0.8; e.vy *= 0.8; e.vz *= 0.8;
    if (target && e.t > c.aimLock) { e.tx = target.m.x; e.ty = target.m.y + 1; e.tz = target.m.z; }
    if (e.t <= 0) {
      const d = Math.hypot(e.tx - e.x, e.ty - e.y, e.tz - e.z) || 1;
      e.vx = ((e.tx - e.x) / d) * c.lungeSpeed;
      e.vy = ((e.ty - e.y) / d) * c.lungeSpeed;
      e.vz = ((e.tz - e.z) / d) * c.lungeSpeed;
      e.state = 'lunge';
      e.t = c.lungeTime;
      e.hit = false;
    }
  } else if (e.state === 'lunge') {
    if (!e.hit) {
      for (const p of game.players.values()) {
        if (p.downed) continue;
        const dx = p.m.x - e.x;
        const dy = p.m.y + 1 - e.y;
        const dz = p.m.z - e.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        if (d < c.hitRange) {
          e.hit = true;
          game.hurtPlayer(p, c.damage, (dx / d) * c.knockback * 1.2, 3, (dz / d) * c.knockback * 1.2, { e, parry: true });
        }
      }
    }
    if (e.t <= 0) {
      e.state = 'rest';
      e.t = c.restMin + game.rand() * (c.restMax - c.restMin);
      ctx.lunging -= 1;
    }
  } else if (target) {
    // Circle at a distance. Never back away from someone closing in, so they can be
    // run down and swatted.
    e.orbit += dt * 0.7;
    const gx = target.m.x + Math.sin(e.orbit) * c.orbit;
    const gy = target.m.y + c.hover;
    const gz = target.m.z + Math.cos(e.orbit) * c.orbit;
    let dx = gx - e.x;
    const dy = gy - e.y;
    let dz = gz - e.z;
    const dist = Math.hypot(target.m.x - e.x, target.m.z - e.z);
    if (dist < c.orbit) { dx *= 0.15; dz *= 0.15; }
    const d = Math.hypot(dx, dy, dz) || 1;
    const want = Math.min(c.speed, d * 2);
    const k = Math.min(1, (c.accel * dt) / c.speed);
    e.vx += ((dx / d) * want - e.vx) * k;
    e.vy += ((dy / d) * want - e.vy) * k;
    e.vz += ((dz / d) * want - e.vz) * k;
    if (e.t <= 0 && ctx.lunging < c.maxLunging && dist < c.engage) {
      e.state = 'wind';
      e.t = c.windup;
      e.tx = target.m.x; e.ty = target.m.y + 1; e.tz = target.m.z;
      ctx.lunging += 1;
    }
  } else {
    e.vx *= 0.9; e.vy *= 0.9; e.vz *= 0.9;
  }
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  e.z += e.vz * dt;
  if (e.y < 1) { e.y = 1; if (e.vy < 0) e.vy = 0; }
  pushOut(game, e);
}

// ---------- the tick ----------
const ctx = { pouncing: 0, lunging: 0, crawlers: [] };

export function updateEnemies(game, dt) {
  ctx.pouncing = 0;
  ctx.lunging = 0;
  ctx.crawlers.length = 0;
  const list = game.enemies;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.kind === 'crawler') {
      ctx.crawlers.push(e);
      if (e.state === 'wind') ctx.pouncing += 1;
    } else if (e.kind === 'drone' && (e.state === 'wind' || e.state === 'lunge')) ctx.lunging += 1;
  }
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    const edt = dt * (e.tk ?? 1); // its own clock: server/cloak.js slows a dazed or perfectly dashed one
    if (e.kind === 'crawler') updateCrawler(game, e, edt, ctx);
    else if (e.kind === 'flyer') updateFlyer(game, e, edt);
    else if (e.kind === 'drone') updateDrone(game, e, edt, ctx);
    else if (e.kind === 'centipede' && e.link === 0) {
      settleLinks(e.chain);
      updateCentipede(game, e.chain, edt);
      rearLinks(game, e.chain, edt);
      roomToRear(game, e.chain);
    }
  }
  updateBolts(game, dt);
}
export const updateDrones = updateEnemies;

// ---------- taking a hit ----------
// Every kind reacts its own way, but how far a blow throws things is one set of numbers:
// CONFIG.melee.knock, away and up. kx, kz is the way it was struck. Returns the damage that
// reached its health.
export function reactToHit(game, e, amount, by, type, kx, kz, power, move = type) {
  const M = game.cfg.melee;
  const K = M.knock[move] ?? M.knock[type] ?? M.knock.slash;
  const shove = K[0] * (type === 'slam' ? power : 1);
  const table = game.cfg.reactions[e.kind];
  if (!table) {
    // The plain flying target: thrown by the knock and nothing else.
    e.hp -= amount;
    if (by) {
      const launched = e.state === 'launched';
      e.vx = kx * shove;
      e.vz = kz * shove;
      e.vy = K[1];
      if (type === 'launcher' && e.hp > 0) {
        e.state = 'launched';
        e.t = M.launchedFor;
        e.stun = 0;
      } else if (launched) {
        // Still in the air: a slash or a shot keeps it up there, an air strike spikes it.
        e.t = Math.max(e.t, 0.45);
        if (type !== 'air') e.vy = Math.max(e.vy, 5);
      } else {
        e.state = 'rest';
        e.t = game.cfg.drone.stagger;
        e.stun = type === 'shot' ? 0.03 : game.cfg.drone.stun;
      }
    }
    return amount;
  }
  const [mult, stagger, heavy] = table[type] ?? table.slash;

  if (e.kind === 'flyer') {
    const c = game.cfg.flyer;
    if (e.armor > 0) {
      // Armor soaks all of it. Kite can chip it but never breaks it.
      const dmg = amount * (c.armorMult[type] ?? 1) * (e.state === 'rest' ? M.punish : 1);
      const floor = by?.bot ? 1 : 0;
      e.armor = Math.max(floor, e.armor - dmg);
      if (e.armor <= 0) {
        e.state = 'exposed';
        e.t = c.exposed;
        e.stun = 0.12;
        e.low = 0.55;
        e.vx = kx * (heavy + 2);
        e.vz = kz * (heavy + 2);
        e.vy = -2;
        game.events.push({ type: 'armorBreak', id: e.id, x: r2(e.x), y: r2(e.y), z: r2(e.z), by: by?.id });
        return 0;
      }
      if (e.state !== 'dive' && e.state !== 'wind') {
        e.stun = Math.min(0.12, stagger);
        e.vx = kx * heavy;
        e.vz = kz * heavy;
      } else if (type === 'slam' || type === 'launcher') {
        // Caught mid-dive by something heavy: the dive is over.
        e.state = 'rest';
        e.t = c.rest * 0.6;
        e.vx = kx * heavy;
        e.vz = kz * heavy;
      }
      return 0;
    }
    const dealt = amount * mult * c.exposedMult * (e.state === 'launched' ? M.launchedMult : e.state === 'rest' ? M.punish : 1);
    e.hp -= dealt;
    if (type === 'launcher') {
      e.state = 'launched';
      e.t = M.launchedFor;
      e.stun = 0;
      e.vx = kx * K[0];
      e.vy = K[1];
      e.vz = kz * K[0];
    } else if (e.state === 'launched') {
      e.t = Math.max(e.t, 0.45);
      e.vx = kx * K[0];
      e.vz = kz * K[0];
      e.vy = type === 'air' ? K[1] : Math.max(K[1], 5);
    } else {
      if (e.state !== 'exposed') { e.state = 'rest'; e.t = Math.max(e.t, stagger + 0.3); }
      e.stun = Math.min(0.14, stagger);
      e.vx = kx * heavy;
      e.vz = kz * heavy;
      // An air strike drives it down toward whoever struck it.
      if (type === 'air') e.vy = K[1] * 0.5;
    }
    return dealt;
  }

  if (e.kind === 'centipede') {
    const c = game.cfg.centipede;
    const ch = e.chain;
    const dealt = amount * mult * (e.link === 0 ? c.headArmor * (ch.state === 'rest' ? c.headPunish : 1) : 1);
    e.hp -= dealt;
    e.lastBy = by;
    if (by?.bot) return dealt; // Kite only scratches: it doesn't hold anything still for you
    if (stagger) ch.stop = Math.max(ch.stop, e.link === 0 ? stagger : stagger * 0.5);
    // A blow to the head while it rears knocks it out of the bite.
    if (e.link === 0 && (type === 'slam' || type === 'launcher') && ch.state === 'rear') { ch.state = 'rest'; ch.t = c.rest; }
    return dealt;
  }

  // Crawler. It weighs next to nothing, so it takes the knock as it comes. But in the air it
  // can't guard, and spent after a pounce it can't either.
  const dealt = amount * mult * (e.state === 'launched' ? M.launchedMult : e.state === 'rest' ? M.punish : 1);
  e.hp -= dealt;
  if (by) e.lastBy = by;
  // Where it was standing when this blow came. If the blow takes it off that floor, it doesn't
  // get to land on the one below: see updateCrawler.
  const fromY = e.air ? null : e.n === 0 ? e.y - e.clear : e.y;
  // Kite only scratches, and a slash doesn't stop one that's already coming. A launcher, a dive,
  // a slam or a bone does: that's what you keep them for.
  // Except the launch it throws for you on purpose.
  if ((by?.bot && type !== 'launcher') || (type === 'slash' && (e.state === 'wind' || e.state === 'pounce'))) return dealt;
  e.vx = kx * shove;
  e.vz = kz * shove;
  if (type === 'launcher') {
    e.state = 'launched';
    e.t = M.launchedFor;
    if (fromY !== null) { e.knocked = true; e.knockY = fromY; }
    e.air = true;
    e.sup = null;
    e.roof = null;
    e.vy = K[1];
    return dealt;
  }
  if (e.state === 'launched' && e.air) {
    // Juggled: a slash or a shot keeps it up there, an air strike spikes it.
    e.vy = type === 'air' ? K[1] : Math.max(K[1], 5);
    return dealt;
  }
  e.state = 'stagger';
  e.t = stagger;
  e.vy = K[1];
  if (e.air) return dealt;
  if (K[1] > 0) {
    e.knocked = true;
    e.knockY = fromY;
    e.air = true;
    e.sup = null;
    e.roof = null;
  } else {
    const N = NORMALS[e.n];
    const vn = e.vx * N[0] + e.vy * N[1] + e.vz * N[2];
    e.vx -= N[0] * vn; e.vy -= N[1] * vn; e.vz -= N[2] * vn;
  }
  return dealt;
}

// Called as it dies, before it leaves the list.
export function onEnemyDeath(game, e) {
  if (e.kind === 'centipede') breakChain(game, e);
}

// ---------- the Coil ----------
export function spawnCoil(game) {
  const c = game.cfg.coil;
  game.coil = {
    t: 0,
    rate: c.rates[0],
    age: 0,
    rise: 0,
    alive: true,
    plates: c.plateIndices.map(() => c.plateHp),
    lit: -1,
    relightT: c.riseTime + 0.5,
    hitCd: new Map(),
    summonT: 8,
    strikeT: c.strikeEvery[1],
    thrashT: c.thrashEvery[2],
    volleyT: c.volley.every[1],
    rainT: c.rain.every[2],
    throwT: 0,
    cacheT: c.cacheEvery,
    strike: null,
    thrash: null,
    volley: null,
    rain: null,
    brood: null,
    doubled: false,
    pose: { rise: 0, lift: 0, w: 0, tx: 0, ty: 0, tz: 0, thrash: 0 },
  };
  game.events.push({ type: 'coilRise' });
}

// ---------- the film of its rise ----------
// A client playing the film asks for this. While it plays the Coil goes round and comes up, and
// nothing else: no attack, no plate, no defeat clock. Each of those starts from the film's end.
// A client with no film never asks, so without one everything runs as it always has.
export function holdCoil(game, id) {
  const coil = game.coil;
  const F = game.cfg.coil.film;
  if (!coil?.alive) return;
  if (!coil.hold) {
    if (coil.held || coil.age > F.startBy) return;
    coil.held = true;
    coil.hold = { T: F.hold, at: coil.age, who: new Set() };
    coil.age = 0;
    coil.riseBank = 0;
  }
  coil.hold.who.add(id);
}

// That client's film is over. With no id: over for everyone, because someone skipped it.
export function releaseCoil(game, id = null) {
  const coil = game.coil;
  const h = coil?.hold;
  if (!h) return;
  if (id !== null) h.who.delete(id);
  if (id === null || !h.who.size) endHold(game);
}

function endHold(game) {
  const coil = game.coil;
  const c = game.cfg.coil;
  coil.hold = null;
  // What's left of the rise, and the half second after it, as if the film had been the rise.
  coil.relightT = Math.max(0.5, c.riseTime + 0.5 - (coil.riseBank ?? 0));
}

function tickHold(game, dt) {
  const coil = game.coil;
  const c = game.cfg.coil;
  const h = coil.hold;
  h.T -= dt;
  h.at += dt;
  if (h.at >= c.film.riseAt) coil.riseBank += dt;
  coil.rise = Math.min(1, coil.riseBank / c.riseTime);
  coil.pose.rise = coil.rise;
  coil.t += dt * coil.rate;
  if (h.T <= 0) endHold(game);
}

const broken = (coil) => coil.plates.filter((hp) => hp <= 0).length;

// Where a plate is right now: on the body's back.
export function platePoint(game, i, out = {}) {
  const coil = game.coil;
  return coilSurface(game.cfg.coil.plateIndices[i], coil.t, out, coil.pose);
}

// Thrown: flung clear of the body, out over the drop, with the speed it had under you.
// You've got a moment to get a line onto something. Otherwise the fall takes you back to
// the lantern. There's always a round in the harpoon for it.
export function throwRider(game, p) {
  const m = p.m;
  const R = game.cfg.coil.ride;
  const coil = game.coilCtx();
  const r = Math.hypot(m.x, m.z) || 1;
  const ox = (m.x / r) * R.throwOut;
  const oz = (m.z / r) * R.throwOut;
  m.hook = null;
  m.ledge = null;
  if (m.ride) leaveRide(m, coil, 1, ox, R.throwUp, oz, R.throwRegrab);
  else {
    m.vx = ox; m.vy = R.throwUp; m.vz = oz;
    m.rideCd = R.throwRegrab;
    m.grounded = false;
  }
  m.rounds = Math.max(m.rounds, R.throwRound);
  p.safeT = R.throwSafe;
  p.flungT = R.throwSafe; // Kite falls for this long before it zips back
  game.events.push({ type: 'thrown', target: p.id });
}

// When it dies nobody should die with it: riders are carried to the nearest raft.
function carryToRaft(game, p, time) {
  const m = p.m;
  const g = game.cfg.player.gravity;
  let best = game.level.sections[game.section].lantern;
  let bd = Infinity;
  for (const r of game.level.rafts) {
    const d = Math.hypot(r.x - m.x, r.z - m.z);
    if (d < bd) { bd = d; best = r; }
  }
  m.hook = null;
  m.ride = null;
  // Under 13.5 m/s across the ground: faster than that, sim.js doesn't register the landing.
  time = Math.max(time, bd / 12.5);
  m.vx = (best.x - m.x) / time;
  m.vz = (best.z - m.z) / time;
  m.vy = (best.y + 0.3 - m.y + 0.5 * g * time * time) / time;
  p.safeT = time + 0.5;
  game.events.push({ type: 'thrown', target: p.id });
}

function pickStrikeTarget(game) {
  const head = coilPoint(0, game.coil.t);
  const ha = Math.atan2(head.x, head.z);
  const maxA = game.cfg.coil.strike.maxAngle;
  let best = null;
  let bd = Infinity;
  for (const p of game.humans()) {
    if (p.downed || riding(p) || !p.m.grounded) continue;
    let da = Math.atan2(p.m.x, p.m.z) - ha;
    da = Math.abs(Math.atan2(Math.sin(da), Math.cos(da)));
    if (da > maxA) continue;
    const d = Math.hypot(p.m.x - head.x, p.m.z - head.z);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

function updateStrike(game, dt, phase) {
  const coil = game.coil;
  const c = game.cfg.coil;
  const S = c.strike;
  const pose = coil.pose;
  const st = coil.strike;
  if (!st) {
    if (phase < 1 || coil.rise < 1 || coil.volley) return;
    coil.strikeT -= dt;
    if (coil.strikeT > 0) return;
    const target = pickStrikeTarget(game);
    if (!target) return; // nobody on the ground in its reach: it waits to come around
    coil.strike = { ph: 'rear', T: S.rear, k: 0, who: target.id };
    pose.tx = target.m.x; pose.ty = target.m.y; pose.tz = target.m.z;
    game.events.push({ type: 'coilRear', target: target.id });
    return;
  }
  st.T -= dt;
  if (st.ph === 'rear') {
    const who = game.players.get(st.who);
    if (who && !who.downed && st.T > S.lock) { pose.tx = who.m.x; pose.ty = who.m.y; pose.tz = who.m.z; }
    st.k = 1 - st.T / S.rear;
    pose.lift = Math.min(1, st.k * 2.2);
    if (st.T <= 0) { st.ph = 'hit'; st.T = S.hit; st.k = 0; game.events.push({ type: 'coilLunge' }); }
  } else if (st.ph === 'hit') {
    st.k = 1 - st.T / S.hit;
    pose.w = st.k * st.k;
    if (st.T <= 0) {
      pose.w = 1;
      st.ph = 'stuck';
      st.T = S.stuck;
      st.k = 0;
      game.events.push({ type: 'coilStrike', x: pose.tx, y: pose.ty, z: pose.tz });
      for (const p of game.players.values()) {
        if (p.downed || p.bot || riding(p)) continue;
        const dx = p.m.x - pose.tx;
        const dz = p.m.z - pose.tz;
        const dy = p.m.y - pose.ty;
        const d = Math.hypot(dx, dz) || 1;
        if (d > S.radius || Math.abs(dy) > S.radius) continue;
        game.hurtPlayer(p, S.damage, (dx / d) * S.knockback, 8, (dz / d) * S.knockback);
      }
      // The blow shakes loose something to reload with.
      game.burstBones(2, pose.tx, pose.ty + 2, pose.tz, 7);
    }
  } else if (st.ph === 'stuck') {
    st.k = 1 - st.T / S.stuck;
    pose.lift = 0;
    if (st.T <= 0) { st.ph = 'back'; st.T = S.back; st.k = 0; }
  } else {
    st.k = 1 - st.T / S.back;
    pose.w = 1 - st.k * st.k * (3 - 2 * st.k);
    if (st.T <= 0) {
      pose.w = 0;
      pose.lift = 0;
      coil.strike = null;
      coil.strikeT = c.strikeEvery[phase] || c.strikeEvery[1];
      // Late in the fight it comes straight back for a second bite.
      if (phase >= c.doubleStrikeAt && !coil.doubled) { coil.doubled = true; coil.strikeT = 1; }
      else coil.doubled = false;
    }
  }
}

function updateThrash(game, dt, phase) {
  const coil = game.coil;
  const c = game.cfg.coil;
  const pose = coil.pose;
  if (coil.thrash) {
    coil.thrash.T -= dt;
    pose.thrash = Math.min(1, 1 - coil.thrash.T / c.thrashWarn);
    if (coil.thrash.T <= 0) {
      for (const p of game.players.values()) if (riding(p)) throwRider(game, p);
      coil.thrash = null;
      coil.thrashT = c.thrashEvery[phase] || 10;
    }
    return;
  }
  pose.thrash = Math.max(0, pose.thrash - dt * 2.5);
  if (!c.thrashEvery[phase] || coil.rise < 1) return;
  // Only someone standing on its back brings this on, and it takes a while to lose patience.
  if (![...game.players.values()].some((p) => p.m.ride && !p.bot)) return;
  coil.thrashT -= dt;
  if (coil.thrashT > 0) return;
  coil.thrash = { T: c.thrashWarn };
  game.events.push({ type: 'coilThrash', T: c.thrashWarn });
}

// People it can aim at from where its head is: on their feet, not on its back.
function exposedHumans(game) {
  return game.humans().filter((p) => !p.downed && !riding(p) && p.m.grounded);
}

// It will spit back along its own body at someone standing on it, too.
function volleyHumans(game) {
  return game.humans().filter((p) => !p.downed && (p.m.ride || (!riding(p) && p.m.grounded)));
}

function updateVolley(game, dt, phase) {
  const coil = game.coil;
  const V = game.cfg.coil.volley;
  if (coil.volley) {
    coil.volley.T -= dt;
    if (coil.volley.T <= 0) {
      const q = coilMouth(coil.t, {}, coil.pose);
      const n = V.count[phase] || V.count[1];
      // Whoever it can see; failing that, it fires at where it last saw someone anyway.
      const list = volleyHumans(game);
      const who = list.find((p) => clearLine(game, q, p.m.x, p.m.y + 1, p.m.z)) ?? list[0];
      if (who) {
        const dx = who.m.x - q.x;
        const dy = who.m.y + 1 - q.y;
        const dz = who.m.z - q.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        const ux = dx / d;
        const uz = dz / d;
        for (let i = 0; i < n; i++) {
          const off = (i - (n - 1) / 2) * V.spread;
          const vx = (ux - uz * off) * V.speed;
          const vz = (uz + ux * off) * V.speed;
          fireBolt(game, q.x, q.y, q.z, vx, (dy / d) * V.speed, vz, { damage: V.damage, radius: V.radius, life: Math.max(V.life, d / V.speed + 1), knock: V.knock, big: true });
        }
      }
      coil.volley = null;
      coil.volleyT = V.every[phase] || V.every[1];
    }
    return;
  }
  if (!V.every[phase] || coil.rise < 1 || coil.strike || coil.thrash) return;
  coil.volleyT -= dt;
  if (coil.volleyT > 0) return;
  const q = coilMouth(coil.t, {}, coil.pose);
  // It waits until it has a clear view of someone, and it won't spit from across the sky.
  const seen = volleyHumans(game).some((p) => Math.hypot(p.m.x - q.x, p.m.y - q.y, p.m.z - q.z) < V.reach && clearLine(game, q, p.m.x, p.m.y + 1, p.m.z));
  if (!seen) { coil.volleyT = 0.4; return; }
  coil.volley = { T: V.wind };
  game.events.push({ type: 'coilVolley', T: V.wind, x: r2(q.x), y: r2(q.y), z: r2(q.z) });
}

function updateRain(game, dt, phase) {
  const coil = game.coil;
  const R = game.cfg.coil.rain;
  if (coil.rain) {
    coil.rain.T -= dt;
    if (coil.rain.T <= 0) {
      const spots = coil.rain.spots;
      for (let i = 0; i < spots.length; i += 3) {
        for (const p of game.players.values()) {
          if (p.downed || p.bot || riding(p)) continue;
          const dx = p.m.x - spots[i];
          const dz = p.m.z - spots[i + 2];
          const d = Math.hypot(dx, dz) || 1;
          if (d < R.radius && Math.abs(p.m.y - spots[i + 1]) < 4) {
            game.hurtPlayer(p, R.damage, (dx / d) * R.knock, 5, (dz / d) * R.knock);
          }
        }
      }
      game.events.push({ type: 'coilRainHit', spots });
      // Something to reload with falls with it.
      if (spots.length >= 3) game.addBone(spots[0], spots[1] + 1, spots[2]);
      coil.rain = null;
      coil.rainT = R.every[phase] || R.every[2];
    }
    return;
  }
  if (!R.every[phase] || coil.rise < 1) return;
  coil.rainT -= dt;
  if (coil.rainT > 0) return;
  const list = exposedHumans(game);
  if (!list.length) return;
  const spots = [];
  for (const p of list) {
    for (let i = 0; i < R.perPlayer; i++) {
      const a = game.rand() * Math.PI * 2;
      const d = i === 0 ? 0 : 2 + game.rand() * R.scatter;
      const x = p.m.x + Math.sin(a) * d;
      const z = p.m.z + Math.cos(a) * d;
      const y = game.floorBelow(x, p.m.y + 0.5, z);
      if (p.m.y - y > 3) continue; // nothing to land on there
      spots.push(r2(x), r2(y), r2(z));
    }
  }
  if (!spots.length) return;
  coil.rain = { T: R.wind, spots };
  game.events.push({ type: 'coilRain', T: R.wind, r: R.radius, spots });
}

function minionCount(game) {
  let n = 0;
  for (const e of game.enemies) if (e.kind !== 'centipede' || e.link === 0) n += 1;
  return n;
}

// It sends minions after you: a clot of bone thrown from its ribs onto the raft nearest you.
function updateBrood(game, dt, phase) {
  const coil = game.coil;
  const c = game.cfg.coil;
  if (coil.brood) {
    coil.brood.T -= dt;
    if (coil.brood.T <= 0) {
      const r = coil.brood.raft;
      const spec = c.brood[phase];
      const raftAt = { x: r.x, y: r.y, z: r.z };
      const n = spec.crawler ?? 0;
      for (let i = 0; i < n; i++) {
        const a = game.rand() * Math.PI * 2;
        spawnCrawler(game, raftAt.x + Math.sin(a) * 2.5, raftAt.y + 2.5, raftAt.z + Math.cos(a) * 2.5);
      }
      if (spec.centipede) spawnCentipede(game, raftAt.x, raftAt.y + 3, raftAt.z, c.broodLinks);
      if (spec.flyer) spawnFlyer(game, raftAt.x, raftAt.y + 6, raftAt.z);
      game.events.push({ type: 'broodBurst', x: r.x, y: r.y + 1, z: r.z });
      coil.brood = null;
    }
    return;
  }
  coil.summonT -= dt;
  if (coil.summonT > 0) return;
  coil.summonT = c.summonEvery[phase];
  if (minionCount(game) >= c.maxMinions[phase] || coil.rise < 1) return;
  // The raft nearest whoever's on foot. Nobody on foot: the one nearest the lantern.
  const list = exposedHumans(game);
  const ref = list.length ? list[Math.floor(game.rand() * list.length)].m : game.lantern;
  let best = game.level.rafts[0];
  let bd = Infinity;
  for (const r of game.level.rafts) {
    const d = Math.hypot(r.x - ref.x, r.z - ref.z, r.y - ref.y);
    if (d < bd) { bd = d; best = r; }
  }
  const from = coilPoint(10, coil.t, {}, coil.pose);
  coil.brood = { T: c.broodTime, raft: best };
  game.events.push({ type: 'coilBrood', T: c.broodTime, x: r2(from.x), y: r2(from.y), z: r2(from.z), tx: best.x, ty: best.y, tz: best.z });
}

function updateContact(game, dt) {
  const coil = game.coil;
  const c = game.cfg.coil;
  const q = {};
  const headBusy = Boolean(coil.strike);
  for (const p of game.players.values()) {
    if (riding(p)) p.safeT = c.riderGrace;
    p.safeT = Math.max(0, (p.safeT ?? 0) - dt);
    if (p.downed || p.bot || riding(p) || p.safeT > 0) continue;
    const cd = coil.hitCd.get(p.id) ?? 0;
    if (cd > 0) {
      coil.hitCd.set(p.id, cd - dt);
      continue;
    }
    for (let i = headBusy ? c.neck : 0; i < c.segments; i += 1) {
      coilPoint(i, coil.t, q, coil.pose);
      const dx = p.m.x - q.x;
      const dy = p.m.y + 1 - q.y;
      const dz = p.m.z - q.z;
      const rr = coilRadius(i) + 0.7;
      if (Math.abs(dy) > rr) continue;
      const d = Math.hypot(dx, dy, dz) || 1;
      if (d < rr) {
        game.hurtPlayer(p, c.damage, (dx / d) * c.knockback, 8, (dz / d) * c.knockback);
        coil.hitCd.set(p.id, c.hitCooldown);
        break;
      }
    }
  }
}

export function updateCoil(game, dt) {
  const coil = game.coil;
  const c = game.cfg.coil;
  if (!coil.alive) return;
  if (coil.hold) {
    tickHold(game, dt);
    return;
  }
  coil.age += dt;
  coil.rise = Math.min(1, (coil.age + (coil.riseBank ?? 0)) / c.riseTime);
  coil.pose.rise = coil.rise;
  const phase = Math.min(broken(coil), c.rates.length - 1);

  // It speeds up as plates break, and all but stops while its head is buried.
  const buried = coil.strike && (coil.strike.ph === 'stuck' || coil.strike.ph === 'hit');
  const want = buried ? c.rates[phase] * c.strike.slowRate : c.rates[phase];
  coil.rate += (want - coil.rate) * Math.min(1, dt * 2);
  coil.t += dt * coil.rate;

  // One plate burns at a time. After a break there's a pause before the next one lights.
  if (coil.lit < 0) {
    coil.relightT -= dt;
    if (coil.relightT <= 0) {
      coil.lit = coil.plates.findIndex((hp) => hp > 0);
      const q = platePoint(game, coil.lit);
      game.events.push({ type: 'plateLit', plate: coil.lit, x: q.x, y: q.y, z: q.z });
    }
  }

  if (coil.throwT > 0) {
    coil.throwT -= dt;
    if (coil.throwT <= 0) {
      for (const p of game.players.values()) if (riding(p)) throwRider(game, p);
    }
  }

  updateStrike(game, dt, phase);
  updateThrash(game, dt, phase);
  updateVolley(game, dt, phase);
  updateRain(game, dt, phase);
  if (coil.rise >= 1) updateContact(game, dt);
  updateBrood(game, dt, phase);

  // Bones wash up on the rafts, so nobody runs dry.
  coil.cacheT -= dt;
  if (coil.cacheT <= 0) {
    coil.cacheT = c.cacheEvery;
    if (game.bones.filter((b) => !b.home).length < 3) {
      const r = game.level.rafts[Math.floor(game.rand() * game.level.rafts.length)];
      game.addBone(r.x, r.y + 1, r.z);
      game.addBone(r.x + 1, r.y + 1, r.z);
    }
  }
}

// A melee swing. Strikes the lit plate if it's in reach. Returns true if it landed.
export function hitCoil(game, ox, oy, oz, range, damage, by, { quiet = false } = {}) {
  const coil = game.coil;
  const c = game.cfg.coil;
  if (coil.rise < 1) return false;
  const q = {};
  if (coil.lit >= 0) {
    platePoint(game, coil.lit, q);
    if (Math.hypot(q.x - ox, q.y - oy, q.z - oz) <= range + 2.4) {
      damagePlate(game, coil.lit, damage, by);
      return true;
    }
  }
  // Anything else on the body just rings.
  for (let i = 0; i < c.segments; i += 2) {
    coilPoint(i, coil.t, q, coil.pose);
    if (Math.hypot(q.x - ox, q.y - oy, q.z - oz) <= range + coilRadius(i) + 0.4) {
      if (!quiet) game.events.push({ type: 'clank', x: ox, y: oy, z: oz, by: by?.id });
      return false;
    }
  }
  return false;
}

// opts.floor: this strike can't take the plate below that much hp. The bot uses it,
// so it can wear plates down but never break one.
export function damagePlate(game, i, damage, by, { floor = 0 } = {}) {
  const coil = game.coil;
  const c = game.cfg.coil;
  if (!coil.alive || coil.plates[i] <= 0 || i !== coil.lit) return;
  // Two people hit twice as often as one and Kite, so its plates hold up a little better.
  const dealt = game.humans().length > 1 ? damage * c.pairDamage : damage;
  coil.plates[i] = Math.max(floor, coil.plates[i] - dealt);
  const q = platePoint(game, i);
  const isBroken = coil.plates[i] <= 0;
  game.events.push({ type: 'plateHit', plate: i, by: by?.id, x: q.x, y: q.y, z: q.z, broken: isBroken });
  if (!isBroken) return;
  game.burstBones(3, q.x, q.y, q.z, 9);
  if (coil.plates.every((hp) => hp <= 0)) {
    killCoil(game);
    return;
  }
  // It convulses: riders come off, the next plate waits, and it comes back faster.
  coil.lit = -1;
  coil.relightT = c.relight;
  coil.throwT = c.breakThrowDelay;
  game.events.push({ type: 'coilThrash', T: c.breakThrowDelay });
  coil.strikeT = Math.max(coil.strikeT, 2.5);
  coil.volleyT = Math.max(coil.volleyT, 4);
  coil.rainT = Math.max(coil.rainT, 5);
  game.events.push({ type: 'plateBroken', plate: i, left: coil.plates.filter((hp) => hp > 0).length });
}

function killCoil(game) {
  const coil = game.coil;
  coil.alive = false;
  coil.lit = -1;
  coil.strike = null;
  coil.volley = null;
  coil.rain = null;
  coil.brood = null;
  coil.pose.w = 0;
  coil.pose.lift = 0;
  game.events.push({ type: 'coilDead' });
  for (const p of game.players.values()) if (riding(p)) {
    if (p.bot) { p.m.hook = null; p.m.ride = null; }
    else carryToRaft(game, p, 2);
  }
  for (const e of [...game.enemies]) game.killEnemy(e);
  for (const b of game.bolts ?? []) game.events.push({ type: 'boltEnd', id: b.id, x: r2(b.x), y: r2(b.y), z: r2(b.z), hit: 0, big: b.big ? 1 : 0 });
  game.bolts = [];
  // Its bones scatter across the sky and rain toward the climbers.
  for (let n = 0; n < 8; n++) {
    const seg = coilPoint(n * 5, coil.t);
    game.addBone(seg.x, seg.y, seg.z, { vx: 0, vy: 2, vz: 0, home: true });
  }
}
