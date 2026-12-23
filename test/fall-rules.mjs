// Falls and knocked-off spiders, checked against the real Game with no browser.
//   node test/fall-rules.mjs
// Nobody is put back in mid-air: a long fall lands, lies a beat, then goes back to the lantern if
// it ended below it. Above the clouds, sinking into them is the end of a fall. A spider knocked off
// the floor it stood on dies on the way down instead of landing on the floor below.
import assert from 'node:assert/strict';
import { CONFIG } from '../shared/config.js';
import { LEVEL, ROOF, SECTIONS, TIER_H, tierHalf } from '../shared/level.js';
import { packMover, stepMover, unpackMover, newMover, buildGrid } from '../shared/sim.js';
import { Game } from '../server/game.js';
import { spawnCrawler } from '../server/enemies.js';

const dt = 1 / CONFIG.tickHz;
const CK = CONFIG.checkpoint;
let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`PASS  ${name}`); };
const input = (g, id, o = {}) => {
  const p = g.players.get(id);
  if (!p || p.bot) return;
  g.setInput(id, { seq: (p.seq ?? 0) + 1, mx: 0, mz: 0, yaw: p.m.yaw, ax: p.m.x, ay: p.m.y + 1, az: p.m.z + 20, jump: false, hook: false, act: [], ...o });
};
// Runs, and notes anything that put someone somewhere new while they were still in the air.
function run(g, seconds, each) {
  const end = g.time + seconds;
  const events = [];
  const midAir = [];
  while (g.time < end) {
    each?.();
    const before = new Map([...g.players.values()].map((p) => [p.id, { air: !p.m.grounded && !p.m.lt && !p.m.hook && !p.m.ride && !p.m.ledge && !p.m.pull, y: p.m.y }]));
    g.step(dt);
    const evs = g.snapshot().events;
    for (const e of evs) {
      if (e.type === 'respawn' && before.get(e.target)?.air && e.fell !== 'clouds' && e.fell !== 'out') midAir.push({ ...e, y: before.get(e.target).y });
      if (e.type === 'fallBack') midAir.push(e);
    }
    events.push(...evs);
  }
  return { events, midAir };
}
const room = (humans = 1, opts = {}) => {
  const g = new Game({ botJoinDelay: 1e9, seed: 5, noEnemies: true, ...opts });
  for (let i = 0; i < humans; i++) g.addHuman(String.fromCharCode(97 + i), `P${i}`);
  return g;
};
// Standing at a section's fight, with its lantern lit.
function at(g, section, id = 'a', dx = 0) {
  const l = SECTIONS[section].lantern;
  g.devTeleport(id, { x: l.x + dx, y: l.y + 0.05, z: l.z, ...(id === 'a' ? { section } : {}) });
  g.lantern = { ...l };
  g.reached = true;
}
// Off into open air, out past everything, at a height.
function drop(p, x, y, z, vy = -2) {
  const m = p.m;
  m.x = x; m.y = y; m.z = z; m.vx = 0; m.vy = vy; m.vz = 0;
  m.fy = y; // as if a line had just let go here
  m.grounded = false; m.hook = null; m.ledge = null; m.ride = null; m.pull = null;
}

check('a fall to the street from every section under the clouds lands, lies a beat, and goes back to a lantern above it', () => {
  for (let s = 1; s <= 3; s++) {
    if (SECTIONS[s].lantern.y >= CK.cloudTop) continue; // above the clouds: see below
    const g = room();
    at(g, s);
    const p = g.players.get('a');
    run(g, 0.5, () => input(g, 'a'));
    const l = g.lantern;
    // Straight down onto the open street, from the lantern's height.
    drop(p, 0, l.y + 2, 70);
    const { events, midAir } = run(g, 8, () => input(g, 'a'));
    assert.equal(midAir.length, 0, `section ${s}: put back in mid-air ${JSON.stringify(midAir[0])}`);
    const land = events.find((e) => e.type === 'hardLand');
    assert.ok(land && land.y < 0.5, `section ${s}: hit the street (${land?.y})`);
    const back = events.find((e) => e.type === 'respawn');
    assert.ok(back && back.fell === 'landed', `section ${s}: back to the lantern after the landing`);
    assert.ok(Math.hypot(p.m.x - l.x, p.m.y - l.y, p.m.z - l.z) < 3, `section ${s}: at the lantern`);
  }
});

check('the beat on the ground: the keys do nothing until it is over, on client and server alike', () => {
  const g = room();
  at(g, 2);
  const p = g.players.get('a');
  run(g, 0.5, () => input(g, 'a'));
  drop(p, 0, 40, 70);
  // The client's own copy of the mover, stepped with the same inputs, must agree to the centimeter.
  const mine = unpackMover(packMover(p.m), newMover(0, 0, 0));
  let landT = null;
  let movedInBeat = 0;
  let worst = 0;
  const inp = { mx: 1, mz: 0, yaw: 0, ax: 0, ay: 0, az: 0, jump: true, hook: false, act: [] };
  for (let i = 0; i < 4 / dt; i++) {
    const x0 = p.m.x; const z0 = p.m.z;
    const inBeat = p.m.lt > 0;
    g.setInput('a', { seq: (p.seq ?? 0) + 1, ...inp });
    g.step(dt);
    g.snapshot();
    if (p.landing || p.m.lt > 0) landT ??= g.time;
    if (inBeat && p.landing) movedInBeat = Math.max(movedInBeat, Math.hypot(p.m.x - x0, p.m.z - z0));
    if (!p.landing && landT !== null) break;
    stepMover(mine, inp, dt, buildGrid(LEVEL), { capY: g.capY });
    worst = Math.max(worst, Math.hypot(mine.x - p.m.x, mine.y - p.m.y, mine.z - p.m.z));
  }
  assert.ok(landT !== null, 'landed hard');
  assert.ok(movedInBeat < 0.05, `held still through the beat (moved ${movedInBeat.toFixed(3)} m in a step)`);
  assert.ok(worst < 0.01, `client and server agree (${worst.toFixed(4)} m apart)`);
});

check('two floors is the line: a fall of one floor just lands', () => {
  const g = room();
  at(g, 1);
  const p = g.players.get('a');
  run(g, 0.5, () => input(g, 'a'));
  // From just over the third roof's deck onto the second, at the stair side.
  const z = tierHalf(3) - 3;
  drop(p, 0, 3 * TIER_H + 0.5, z, 0);
  const { events } = run(g, 3, () => input(g, 'a'));
  assert.ok(!events.some((e) => e.type === 'hardLand'), 'no hard landing for a floor or so');
  assert.ok(p.m.grounded, 'on its feet');
});

check('a long fall that ends above the lantern gets up where it landed, at no cost', () => {
  const g = room();
  at(g, 0); // the street's lantern: everything up the Eaves is above it
  const p = g.players.get('a');
  run(g, 0.5, () => input(g, 'a'));
  const hp0 = p.hp;
  // From high in the air (under the Eaves' ceiling) onto the second roof's tiles, out past the third's.
  const z = tierHalf(2) + 3.7;
  drop(p, 0, g.capY - 2, z, 0);
  const { events, midAir } = run(g, 5, () => input(g, 'a'));
  assert.equal(midAir.length, 0, 'not put back in mid-air');
  const land = events.find((e) => e.type === 'hardLand');
  assert.ok(land && land.back === 0, `landed hard, staying (${JSON.stringify(land)})`);
  assert.ok(!events.some((e) => e.type === 'respawn'), 'stays where it landed');
  assert.ok(p.m.y > 2 * TIER_H - 4 && p.m.grounded, `on the roof (${p.m.y.toFixed(1)})`);
  assert.equal(p.hp, hp0, 'no cost');
});

check('above the clouds there is nothing to land on: sinking into them is the end of the fall', () => {
  const g = room();
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, section: 4 });
  g.lantern = { ...SECTIONS[4].lantern };
  const p = g.players.get('a');
  run(g, 0.5, () => input(g, 'a'));
  // Off a raft, out over the open sky.
  const r = LEVEL.rafts[0];
  drop(p, r.x * 1.6, r.y + 1, r.z * 1.6, 0);
  let lowest = Infinity;
  const { events } = run(g, 6, () => { input(g, 'a'); lowest = Math.min(lowest, p.m.y); });
  const back = events.find((e) => e.type === 'respawn');
  assert.ok(back && back.fell === 'clouds', `came back from the clouds (${JSON.stringify(back)})`);
  assert.ok(lowest > CK.cloudKill - 3 && lowest < CK.cloudTop, `went down into them first (lowest ${lowest.toFixed(1)})`);
  assert.ok(!events.some((e) => e.type === 'hardLand'), 'no landing');
});

check('a drop off a tier above the clouds onto the tier below it is a fall of a floor, not into the clouds', () => {
  // Tier 8's roof reaches out past tier 9's eave: let go just under 9's lip and you land on 8's tiles,
  // about a floor down, below cloudKill. Nothing about that is the clouds.
  const g = room();
  at(g, 2);
  const p = g.players.get('a');
  run(g, 0.5, () => input(g, 'a'));
  const hp0 = p.hp;
  const h9 = tierHalf(9);
  const h8 = tierHalf(8);
  const r = h9 + ROOF.spire(h9).over + 0.4;
  assert.ok(r < h8 + ROOF.spire(h8).over, 'tier 8 reaches out under the drop');
  drop(p, 0, 9 * TIER_H - 2.2, r, 0);
  const { events } = run(g, 3, () => input(g, 'a'));
  assert.ok(!events.some((e) => e.type === 'respawn'), `not sent back (${JSON.stringify(events.find((e) => e.type === 'respawn'))})`);
  assert.ok(!events.some((e) => e.type === 'hardLand'), 'one floor: not a hard landing');
  assert.ok(p.m.grounded && p.m.y < CK.cloudKill && p.m.y > 8 * TIER_H - 3, `on tier 8's tiles (${p.m.y.toFixed(1)})`);
  assert.equal(p.hp, hp0, 'no cost');
  // And out past every roof from the same height, it's the clouds, as before.
  const g2 = room();
  at(g2, 2);
  const q = g2.players.get('a');
  run(g2, 0.5, () => input(g2, 'a'));
  drop(q, 0, 9 * TIER_H - 2.2, tierHalf(5) + ROOF.spire(tierHalf(5)).over + 3, 0); // past tier 5, the lowest roof above cloudFloor
  const { events: ev2 } = run(g2, 4, () => input(g2, 'a'));
  const back = ev2.find((e) => e.type === 'respawn');
  assert.ok(back && back.fell === 'clouds', `past the roofs: the clouds (${JSON.stringify(back)})`);
});

check('a body falls all the way, lands, and is carried to the lantern still down, where it can be revived', () => {
  const g = room(2);
  at(g, 2);
  at(g, 2, 'b', 1.4);
  const a = g.players.get('a');
  const b = g.players.get('b');
  run(g, 0.5, () => { input(g, 'a'); input(g, 'b'); });
  drop(a, 0, g.lantern.y + 2, 70);
  g.hurtPlayer(a, 999);
  assert.ok(a.downed);
  const { events, midAir } = run(g, 5, () => { input(g, 'a'); input(g, 'b'); });
  assert.equal(midAir.length, 0, 'not put back in mid-air');
  assert.ok(events.some((e) => e.type === 'hardLand' && e.target === 'a'), 'the body hit the street');
  assert.ok(a.downed, 'still down');
  const l = g.lantern;
  assert.ok(Math.hypot(a.m.x - l.x, a.m.z - l.z) < 3 && Math.abs(a.m.y - l.y) < 1, 'by the lantern');
  // The partner standing there brings them back.
  const { events: ev2 } = run(g, CONFIG.player.reviveTime + 0.5, () => { input(g, 'a'); input(g, 'b'); });
  assert.ok(ev2.some((e) => e.type === 'revived' && e.target === 'a'), 'revived');
  assert.ok(!a.downed);
});

check('its lantern-spirit rises where it ends up, by the lantern, not on the way down, and a flick there brings them back', () => {
  const g = room(2);
  at(g, 2);
  at(g, 2, 'b', 1.4);
  const a = g.players.get('a');
  run(g, 0.5, () => { input(g, 'a'); input(g, 'b'); });
  const l = g.lantern;
  drop(a, 0, l.y + 2, 70);
  g.hurtPlayer(a, 999);
  let carried = false;
  let upAway = 0;
  let upHere = 0;
  for (let i = 0; i < 7 / dt && upHere * dt < 0.4; i++) {
    input(g, 'a'); input(g, 'b');
    g.step(dt);
    const s = g.snapshot();
    if (s.events.some((e) => e.type === 'respawn' && e.target === 'a')) carried = true;
    if (!s.players.find((x) => x.id === 'a').sp) continue;
    if (Math.hypot(a.m.x - l.x, a.m.y - l.y, a.m.z - l.z) < 3) upHere += 1;
    else upAway += 1;
  }
  assert.ok(carried, 'carried to the lantern');
  assert.equal(upAway, 0, `no spirit while it fell or lay in the street (${(upAway * dt).toFixed(2)} s of it)`);
  assert.ok(upHere > 0, 'its spirit rises by the lantern');
  assert.ok(a.downed, 'still down');
  input(g, 'b', { act: ['block'] });
  g.step(dt);
  const ev = g.snapshot().events;
  assert.ok(ev.some((e) => e.type === 'spiritFlick' && e.target === 'a'), 'a flick of the partner\'s cloak reaches it');
  assert.ok(!a.downed, 'back up, by the lantern');
});

check('both clients hear about a hard landing, and a fall in a fight still costs bones', () => {
  const g = room(2, { noEnemies: false });
  at(g, 1);
  at(g, 1, 'b', 1.4);
  const a = g.players.get('a');
  run(g, 0.3, () => { input(g, 'a'); input(g, 'b'); });
  // Something to be fighting.
  spawnCrawler(g, g.lantern.x, g.lantern.y + 4, g.lantern.z - 6);
  a.bones = 6;
  const hp0 = a.hp;
  drop(a, 0, g.lantern.y + 1, 70);
  let seenByB = false;
  const end = g.time + 6;
  const events = [];
  while (g.time < end) {
    input(g, 'a'); input(g, 'b');
    g.players.get('b').hp = 100;
    g.step(dt);
    const snap = g.snapshot(); // the one message both clients get
    if (snap.events.some((e) => e.type === 'hardLand' && e.target === 'a')) seenByB = true;
    events.push(...snap.events);
    if (events.some((e) => e.type === 'respawn' && e.target === 'a')) break;
  }
  assert.ok(seenByB, 'in the shared snapshot');
  assert.ok(g.enemies.length > 0, 'still a fight');
  assert.equal(a.bones, 3, 'half the bones');
  assert.equal(a.hp, Math.max(1, hp0 - CK.fightFallHpCost), 'a fight fall costs what it did');
});

check('Kite falls like anyone: no mid-air respawn', () => {
  const g = new Game({ botJoinDelay: 0, seed: 5, noEnemies: true });
  g.addHuman('a', 'A');
  g.step(dt);
  const k = g.bot();
  assert.ok(k);
  at(g, 2);
  run(g, 0.5, () => input(g, 'a'));
  k.flungT = 3;
  drop(k, 0, g.lantern.y + 2, 70);
  const { midAir } = run(g, 4, () => input(g, 'a'));
  assert.equal(midAir.length, 0, `Kite not put back in mid-air ${JSON.stringify(midAir[0])}`);
});

// ---- spiders ----
// A crawler standing near the edge of a roof's deck, and a blow that sends it over.
function crawlerAtEdge(g, type) {
  const z = tierHalf(2) - 0.6;
  const e = spawnCrawler(g, 0, 2 * TIER_H + 0.6, z);
  e.air = false; e.n = 0; e.y = 2 * TIER_H + CONFIG.crawler.clear; e.state = 'rest'; e.t = 5;
  e.hp = 1e6; e.maxHp = 1e6;
  const p = g.players.get('a');
  g.devTeleport('a', { x: 0, y: 2 * TIER_H + 0.05, z: z - 2.5 });
  g.damageEnemy(e, 1, p, { type, power: 1 }); // a reel at full speed: it goes clear of the roof's tiles
  return e;
}

check('a spider knocked off the floor dies on the way down, in sight of the edge, and its bones come up', () => {
  for (const type of ['slam']) { // a launcher throws it up more than out: the roof's tiles catch it
    const g = room(1, { noEnemies: false });
    at(g, 1);
    const e = crawlerAtEdge(g, type);
    let died = null;
    let fell = false;
    const { events } = run(g, 4, () => { input(g, 'a'); if (e.falling) fell = true; });
    died = events.find((x) => x.type === 'death' && x.id === e.id);
    assert.ok(died, `${type}: died`);
    assert.equal(died.hitType, 'fall', `${type}: of the fall`);
    assert.ok(died.y > TIER_H + 6, `${type}: well before the floor below (${died.y})`);
    assert.ok(fell, `${type}: drawn falling first`);
    assert.ok(!g.enemies.includes(e), `${type}: gone`);
    assert.ok(g.bones.length > 0, `${type}: bones`);
  }
});

check('a spider launched on its own floor comes down on it and lives', () => {
  const g = room(1, { noEnemies: false });
  at(g, 1);
  const p = g.players.get('a');
  const e = spawnCrawler(g, 0, 4 * TIER_H + 1, 10);
  e.hp = 1e6; e.maxHp = 1e6;
  run(g, 1, () => input(g, 'a'));
  assert.ok(!e.air, 'standing');
  g.devTeleport('a', { x: e.x, y: 4 * TIER_H + 0.05, z: e.z - 2 });
  g.damageEnemy(e, 1, p, { type: 'launcher' });
  run(g, 3, () => input(g, 'a'));
  assert.ok(g.enemies.includes(e), 'alive');
  assert.ok(!e.air && Math.abs(e.y - (4 * TIER_H + CONFIG.crawler.clear)) < 0.3, `back on its floor (${e.y.toFixed(2)})`);
});

console.log(`${passed} fall checks passed`);
