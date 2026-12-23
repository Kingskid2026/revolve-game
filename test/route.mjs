// Proves the climb works: a scripted climber follows every hook in the route using
// the same physics as the game, with no ceilings, from the street to the summit.
import { CONFIG } from '../shared/config.js';
import { DECKS, LEVEL, ROUTE, SHORTCUTS, SPAWN } from '../shared/level.js';
import { buildGrid, insideGeometry, newMover, stepMover } from '../shared/sim.js';

buildGrid(LEVEL);
const dt = 1 / CONFIG.tickHz;
const m = newMover(SPAWN.x, SPAWN.y, SPAWN.z, SPAWN.yaw);
m.rounds = 1e6;
let failures = 0;
let total = 0;
const idle = (hook, target) => ({ mx: 0, mz: 0, yaw: m.yaw, ax: target?.x ?? 0, ay: target?.y ?? 0, az: target?.z ?? 0, jump: false, hook });

// Walk to the first stand point.
const first = ROUTE[0].stand;
for (let i = 0; i < 400 && Math.hypot(m.x - first.x, m.z - first.z) > 1; i++) {
  m.yaw = Math.atan2(first.x - m.x, first.z - m.z);
  stepMover(m, { ...idle(false), mx: 1 }, dt, LEVEL);
  total += dt;
}

for (let n = 1; n < ROUTE.length; n++) {
  const wp = ROUTE[n];
  const out = [];
  let settled = false;
  let t = 0;
  // Press and hold.
  stepMover(m, idle(false, wp.hook), dt, LEVEL);
  stepMover(m, idle(true, wp.hook), dt, LEVEL, { out });
  const fired = out.includes('hook');
  let peak = 0;
  while (t < 9 && !settled) {
    stepMover(m, idle(!!m.hook, wp.hook), dt, LEVEL, { out });
    // Once off the hook, steer to the stand point.
    if (!m.hook && !m.ledge) {
      const dx = wp.stand.x - m.x;
      const dz = wp.stand.z - m.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.5) {
        m.yaw = Math.atan2(dx, dz);
        stepMover(m, { ...idle(false, wp.hook), mx: 1 }, dt, LEVEL);
      }
    }
    peak = Math.max(peak, Math.hypot(m.vx, m.vy, m.vz));
    t += dt;
    settled = m.grounded && !m.hook && Math.abs(m.y - wp.stand.y) < 0.5 && Math.hypot(m.x - wp.stand.x, m.z - wp.stand.z) < 1.2;
  }
  total += t;
  const ok = fired && settled;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${String(n).padStart(2)} section ${wp.section} -> y ${wp.stand.y.toFixed(0).padStart(3)}  fired=${fired} landed=${settled} y=${m.y.toFixed(1)} t=${t.toFixed(1)}s peak=${peak.toFixed(0)}m/s`);
  if (!ok) failures += 1;
}
console.log(`climb time with no fights: ${total.toFixed(0)} s`);

// ---- roofs, edges, and the optional ways up ----
const report = (ok, text) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) failures += 1;
};
const capOf = (section) => LEVEL.sections[section].capY;

// Bare hands: run at the next thing and jump. No hook, no rounds.
function hop(p, target, capY) {
  let grabbed = false;
  let inside = 0;
  for (let i = 0; i < 90; i++) {
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const inp = { mx: Math.hypot(dx, dz) > 0.4 ? 1 : 0, mz: 0, yaw: Math.atan2(dx, dz), ax: 0, ay: 0, az: 0, jump: p.grounded && i % 3 === 0, hook: false };
    stepMover(p, inp, dt, LEVEL, { capY });
    if (p.ledge) grabbed = true;
    if (insideGeometry(LEVEL, p.x, p.y, p.z)) inside += 1;
    if (p.grounded && !p.ledge && Math.abs(p.y - target.y) < 0.6 && Math.hypot(dx, dz) < 1.6) return { ok: !inside, grabbed };
  }
  return { ok: false, grabbed };
}

for (const s of SHORTCUTS.filter((c) => c.kind === 'hands')) {
  const capY = capOf(s.section);
  const p = newMover(s.start.x, s.start.y + 0.8, s.start.z, 0);
  for (let i = 0; i < 40 && !p.grounded; i++) stepMover(p, { mx: 0, mz: 0, yaw: 0, ax: 0, ay: 0, az: 0, jump: false, hook: false }, dt, LEVEL, { capY });
  let ok = p.grounded;
  let grabs = 0;
  for (const target of [...s.shelves, s.lip]) {
    const r = ok ? hop(p, target, capY) : { ok: false };
    ok = ok && r.ok;
    if (r.grabbed) grabs += 1;
  }
  report(ok && grabs > 0, `${s.name}: climbed with bare hands, ${grabs} edge grabs, y=${p.y.toFixed(1)}`);
}

// The cut across the Crossing: spire, the small pagoda, deck C. Two rounds instead of three.
{
  const cut = SHORTCUTS.find((c) => c.name === 'Crossing cut');
  const capY = capOf(cut.section);
  const p = newMover(cut.from.x, cut.from.y + 0.02, cut.from.z, 0);
  p.rounds = 2;
  let ok = true;
  for (const d of [DECKS[cut.via], DECKS[cut.to]]) {
    // At the deck's side, on the line from here to its center, as the route aims.
    const ux = p.x - d.x;
    const uz = p.z - d.z;
    const k = d.half / Math.max(Math.abs(ux), Math.abs(uz));
    const aim = { x: d.x + ux * k, y: d.y - 0.5, z: d.z + uz * k };
    const idleInp = (hook, mx = 0) => ({ mx, mz: 0, yaw: Math.atan2(d.x - p.x, d.z - p.z), ax: aim.x, ay: aim.y, az: aim.z, jump: false, hook });
    stepMover(p, idleInp(false), dt, LEVEL, { capY });
    stepMover(p, idleInp(true), dt, LEVEL, { capY });
    const fired = !!p.hook;
    for (let i = 0; i < 300; i++) {
      stepMover(p, idleInp(!!p.hook, !p.hook && !p.ledge ? 1 : 0), dt, LEVEL, { capY });
      if (p.grounded && !p.ledge && !p.hook && Math.abs(p.y - d.y) < 0.3 && Math.hypot(p.x - d.x, p.z - d.z) < 2) break;
    }
    ok = ok && fired && Math.abs(p.y - d.y) < 0.3;
  }
  report(ok && p.rounds === 0, `${cut.name}: reached deck C on ${2 - p.rounds} rounds, y=${p.y.toFixed(1)}`);
}

// Every kind of roof holds you where the eye says it should, and a full grab goes hang to top.
{
  const r = LEVEL.roofs.find((o) => o.cx === 0 && o.hx === 23.3);
  const p = newMover(3, 24 - 0.15 - r.drop - 1.2, r.hz + r.over + 0.45, Math.PI);
  let hang = 0;
  let grab = 0;
  for (let i = 0; i < 120 && !(grab && p.grounded); i++) {
    stepMover(p, { mx: 1, mz: 0, yaw: Math.PI, ax: 0, ay: 0, az: 0, jump: false, hook: false }, dt, LEVEL);
    if (p.ledge) grab = 1;
    if (p.ledge?.ph === 0) hang += dt;
  }
  report(grab && hang > 0.2 && p.grounded && p.y > 20 && p.z < r.hz + r.over, `falling at a roof's lip grabs it, hangs ${hang.toFixed(2)} s, pulls up to y=${p.y.toFixed(1)}`);
}
{
  const standsAt = (x, y, z) => {
    const p = newMover(x, y, z, 0);
    for (let i = 0; i < 90 && !p.grounded; i++) stepMover(p, { mx: 0, mz: 0, yaw: 0, ax: 0, ay: 0, az: 0, jump: false, hook: false }, dt, LEVEL);
    return p.grounded ? p.y : null;
  };
  const tower = LEVEL.towers.reduce((a, b) => (b.h > a.h ? b : a));
  const onTower = standsAt(tower.x + tower.hx + 1.3, tower.h + 3, tower.z);
  report(onTower !== null && onTower > tower.h - 2, `the tallest tower's roof holds a player: y=${onTower?.toFixed(1)} of ${tower.h.toFixed(1)}`);
  const onSatellite = standsAt(DECKS[1].x + DECKS[1].half + 1.6, DECKS[1].y + 3, DECKS[1].z);
  report(onSatellite !== null && onSatellite > DECKS[1].y - 2, `a satellite's curved roof holds a player: y=${onSatellite?.toFixed(1)} of ${DECKS[1].y}`);
}
console.log(failures ? `${failures} route step(s) failed` : 'Route is climbable, and so are the roofs and shortcuts');
process.exit(failures ? 1 : 0);
