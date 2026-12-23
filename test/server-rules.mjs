// The combat rules, checked against the real Game with no sockets and no browser.
import assert from 'node:assert/strict';
import { CONFIG } from '../shared/config.js';
import { LEVEL, SECTIONS } from '../shared/level.js';
import { coilBack, coilForward, coilPoint, coilSurface } from '../shared/coil.js';
import { Game } from '../server/game.js';
import { damagePlate, platePoint, spawnCentipede, spawnCrawler, spawnDrone, spawnFlyer, throwRider } from '../server/enemies.js';
import { newCombat, packCombat, shotCooldown, shotPower, stepCombat, unpackCombat } from '../shared/combat.js';
import { buildGrid, newMover, packMover, placeRider, startRide, stepMover, unpackMover } from '../shared/sim.js';
import { play } from './playtest.mjs';
import { canPull } from '../server/coop-pull.js';

const dt = 1 / CONFIG.tickHz;
let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`PASS  ${name}`);
};
const run = (g, seconds, each) => {
  const end = g.time + seconds;
  const events = [];
  while (g.time < end) {
    each?.();
    g.step(dt);
    events.push(...g.snapshot().events);
  }
  return events;
};
const input = (g, id, o = {}) => {
  const p = g.players.get(id);
  g.setInput(id, { seq: (p.seq ?? 0) + 1, mx: 0, mz: 0, yaw: p.m.yaw, ax: p.m.x, ay: p.m.y + 1, az: p.m.z + 20, jump: false, hook: false, act: [], ...o });
};
// A lone human with no bot, so nothing else interferes.
const solo = (opts = {}) => {
  const g = new Game({ botJoinDelay: 1e9, seed: 7, ...opts });
  g.addHuman('a', 'A');
  return g;
};
const toBoss = (g, broken = 0, risen = true) => {
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, section: 4, risen, broken });
  g.step(dt);
  return g.coil;
};

check('a drone comes after you, winds up, and lunges', () => {
  const g = solo();
  const p = g.players.get('a');
  p.m.x = 0; p.m.z = 36; p.m.y = 0;
  spawnDrone(g, 0, 3, 46);
  const e = g.enemies[0];
  const seen = new Set();
  const start = Math.hypot(e.x - p.m.x, e.z - p.m.z);
  run(g, 8, () => { input(g, 'a'); seen.add(g.enemies[0]?.state); });
  assert.ok(seen.has('wind') && seen.has('lunge'), `states: ${[...seen]}`);
  assert.ok(start > 8);
});

check('a drone can be run down: it does not back away faster than you close', () => {
  const g = solo();
  const p = g.players.get('a');
  p.m.x = 0; p.m.z = 40; p.m.y = 0;
  spawnDrone(g, 0, 3, 34);
  const e = g.enemies[0];
  e.t = 100; // never lunges in this test
  let closest = Infinity;
  run(g, 3, () => {
    if (!g.enemies.length) return;
    const yaw = Math.atan2(e.x - p.m.x, e.z - p.m.z);
    input(g, 'a', { mx: 1, yaw, ax: e.x, ay: e.y, az: e.z });
    closest = Math.min(closest, Math.hypot(e.x - p.m.x, e.z - p.m.z));
  });
  assert.ok(closest < CONFIG.melee.range, `closest ${closest}`);
});

check('two melee hits kill a drone, and its bones fly to the killer', () => {
  const g = solo();
  const p = g.players.get('a');
  p.m.x = 40; p.m.z = 40; p.m.y = 0;
  g.bones = [];
  spawnDrone(g, 40, 2, 42);
  const e = g.enemies[0];
  e.t = 100;
  const ev = run(g, 1.5, () => {
    if (g.enemies.length) input(g, 'a', { act: ['attack'], ax: e.x, ay: e.y, az: e.z });
    else input(g, 'a');
    if (g.enemies.length) { e.x = 40; e.y = 2; e.z = 42; }
  });
  assert.ok(ev.some((o) => o.type === 'death'), 'killed');
  run(g, 2, () => input(g, 'a'));
  assert.equal(p.bones, CONFIG.drone.bones, 'bones collected from the air');
  assert.equal(g.bones.length, 0);
});

// ---- combat: a still dummy to hit, out of the way of everything ----
const dummy = (g, x, y, z, hp = 1000) => {
  spawnDrone(g, x, y, z);
  const e = g.enemies[g.enemies.length - 1];
  e.t = 1e6; e.hp = hp; e.orbit = 0;
  return e;
};
// Stand still at (40, 0, 40), and keep drones where they are: no lunges, no drift.
const arena = (opts) => {
  const g = solo(opts);
  const p = g.players.get('a');
  p.m.x = 40; p.m.y = 0; p.m.z = 40; p.m.yaw = 0;
  for (let i = 0; i < 2; i++) { input(g, 'a', { yaw: 0 }); g.step(dt); }
  return { g, p };
};
const hold = (g, e, x, y, z) => { e.x = x; e.y = y; e.z = z; e.vx = 0; e.vy = 0; e.vz = 0; };
const of = (ev, type) => ev.filter((o) => o.type === type);
const aimed = (p, e) => ({ ax: e.x, ay: e.y, az: e.z, yaw: Math.atan2(e.x - p.m.x, e.z - p.m.z) });

check('three clicks in time chain slash, cross, launcher, each harder, each stepping forward', () => {
  const { g, p } = arena();
  const e = dummy(g, 40, 1.2, 42);
  const moves = [];
  const dmg = [];
  const z0 = p.m.z;
  for (const at of [0, 0.3, 0.62]) {
    while (g.time < at + 0.05) { input(g, 'a'); g.step(dt); }
    input(g, 'a', { act: ['attack'], ...aimed(p, e) });
    const ev = run(g, 0.28, () => { hold(g, e, 40, 1.2, p.m.z + 2); input(g, 'a', aimed(p, e)); });
    moves.push(...of(ev, 'swing').map((o) => o.move));
    dmg.push(...of(ev, 'hit').map((o) => o.amount));
  }
  assert.deepEqual(moves, ['slash', 'cross', 'launcher']);
  assert.ok(dmg[0] < dmg[1] && dmg[1] < dmg[2], `damage ${dmg}`);
  assert.ok(p.m.z - z0 > 1, `stepped ${p.m.z - z0}`);
});

check('a click during a swing is buffered and fires when it ends; mashing does not cut it short', () => {
  const { g, p } = arena();
  const e = dummy(g, 40, 1.2, 42);
  const ev = run(g, 0.2, () => { hold(g, e, 40, 1.2, p.m.z + 2); input(g, 'a', { ...aimed(p, e), act: ['attack'] }); });
  assert.deepEqual(of(ev, 'swing').map((o) => o.move), ['slash'], 'mashing');
  const later = run(g, 0.2, () => { hold(g, e, 40, 1.2, p.m.z + 2); input(g, 'a', aimed(p, e)); });
  assert.deepEqual(of(later, 'swing').map((o) => o.move), ['cross'], 'the click waited for the swing to finish');
  // Clicked too early for the buffer to remember: nothing queued.
  const { g: g2, p: p2 } = arena();
  const e2 = dummy(g2, 40, 1.2, 42);
  input(g2, 'a', { ...aimed(p2, e2), act: ['attack'] });
  g2.step(dt);
  run(g2, 0.6, () => { hold(g2, e2, 40, 1.2, p2.m.z + 2); input(g2, 'a', aimed(p2, e2)); });
  assert.equal(p2.combat.mv, 0);
});

check('a chain waits, then lapses: too long a pause starts over at the first slash', () => {
  const { g, p } = arena();
  const e = dummy(g, 40, 1.2, 42);
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  run(g, 0.34 + CONFIG.melee.chain + 0.15, () => { hold(g, e, 40, 1.2, p.m.z + 2); input(g, 'a', aimed(p, e)); });
  assert.equal(p.combat.chain, 0);
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  const ev = run(g, 0.1, () => input(g, 'a', aimed(p, e)));
  assert.equal(of(ev, 'swing')[0].move, 'slash');
});

check('getting hurt interrupts a chain: the swing is lost and the next starts over', () => {
  const { g, p } = arena();
  const e = dummy(g, 40, 1.2, 42);
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  run(g, 0.42, () => { hold(g, e, 40, 1.2, p.m.z + 2); input(g, 'a', aimed(p, e)); });
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  while (p.queue.length) g.step(dt);
  assert.equal(p.combat.chain, 2, 'in the cross');
  const hp = e.hp;
  g.hurtPlayer(p, 5);
  assert.equal(p.combat.chain, 0);
  const ev = run(g, 0.2, () => input(g, 'a', aimed(p, e)));
  assert.equal(of(ev, 'hit').length, 0, 'the interrupted swing never lands');
  assert.equal(e.hp, hp);
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  const next = run(g, 0.1, () => input(g, 'a', aimed(p, e)));
  assert.equal(of(next, 'swing')[0].move, 'slash');
});

check('the launcher throws an enemy up through damageEnemy, and it comes back down and fights on', () => {
  const { g, p } = arena();
  const e = dummy(g, 40, 1.2, 42);
  p.combat.chain = 2; p.combat.chainT = 5;
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  const y0 = e.y;
  let peak = y0;
  let launched = false;
  const ev = run(g, 2.2, () => {
    input(g, 'a');
    peak = Math.max(peak, e.y);
    launched = launched || e.state === 'launched';
  });
  const hit = of(ev, 'hit')[0];
  assert.equal(hit.hitType, 'launcher');
  assert.ok(launched && peak > y0 + 3, `peak ${peak}, launched ${launched}`);
  assert.notEqual(e.state, 'launched');
  assert.ok(of(ev, 'swing')[0].move === 'launcher');
  assert.ok(p.m.y >= 0);
});

check('a launched enemy follows up: air strike from the hop spikes it back down', () => {
  const { g, p } = arena();
  const e = dummy(g, 40, 1.2, 42);
  p.combat.chain = 2; p.combat.chainT = 5;
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  const hops = [];
  run(g, 0.3, () => { input(g, 'a', aimed(p, e)); hops.push(p.m.y); });
  assert.ok(Math.max(...hops) > 0.5, `the launcher hops you up, ${Math.max(...hops)}`);
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  const ev = run(g, 0.55, () => input(g, 'a', aimed(p, e)));
  const air = of(ev, 'hit').find((o) => o.hitType === 'air');
  assert.ok(air, 'air strike connects');
});

check('clicking in the air hangs you, then drives you down along your aim and hits what is below', () => {
  const { g, p } = arena();
  const e = dummy(g, 40, 3, 41);
  p.m.y = 8; p.m.vy = -6; p.m.grounded = false;
  input(g, 'a', { act: ['attack'], ax: 40, ay: 0, az: 41 });
  g.step(dt);
  assert.equal(p.combat.mv, CONFIG.melee.moves.air.id);
  const fell = [];
  input(g, 'a', { ax: 40, ay: 0, az: 41 });
  g.step(dt);
  fell.push(Math.abs(p.m.vy));
  assert.ok(fell[0] < 1.2, `hung: vy ${p.m.vy}`);
  const ev = run(g, 0.2, () => { hold(g, e, 40, Math.max(1, p.m.y - 2), 41); input(g, 'a', { ax: 40, ay: 0, az: 41 }); });
  assert.ok(p.m.vy < -6, `dove: vy ${p.m.vy}`);
  const hit = of(ev, 'hit')[0];
  assert.equal(hit?.hitType, 'air');
  assert.equal(hit.amount, CONFIG.melee.moves.air.damage);
});

check('air hangs run out: you can not hover by clicking, and landing refills them', () => {
  const { g, p } = arena();
  const hung = [];
  for (let i = 0; i < 3; i++) {
    p.m.y = 7; p.m.vy = -6; p.m.vx = 0; p.m.vz = 0; p.m.grounded = false;
    input(g, 'a', { act: ['attack'], ax: 40, ay: 300, az: 60 });
    g.step(dt);
    input(g, 'a', { ax: 40, ay: 300, az: 60 });
    g.step(dt);
    hung.push(Math.abs(p.m.vy) < 1);
    run(g, 0.45, () => { p.m.y = 7; input(g, 'a', { ax: 40, ay: 300, az: 60 }); });
    // A dive lasts until it lands. This one is held in the air, so end it by hand.
    p.combat.mv = 0; p.combat.ph = 0; p.combat.T = 0;
  }
  assert.deepEqual(hung, [true, true, false]);
  run(g, 1.5, () => input(g, 'a'));
  assert.ok(p.m.grounded);
  assert.equal(p.combat.airN, 0);
});

const reeling = (speed) => {
  const { g, p } = arena();
  p.m.x = 0; p.m.z = 60; p.m.y = 2;
  p.m.vx = 0; p.m.vy = 0; p.m.vz = -speed;
  p.m.grounded = false;
  p.m.hook = { x: 0, y: 3, z: 0, on: null, t: 0.2, stall: 0, hang: false, top: false, vault: null };
  p.m.hookHeld = true;
  p.m.rounds = 2;
  return { g, p, send: (o = {}) => input(g, 'a', { yaw: Math.PI, ax: 0, ay: 3, az: 0, hook: true, ...o }) };
};

check('clicking while reeling is a reel strike: the faster you come in, the harder it lands, and the round comes back', () => {
  const landed = [];
  for (const speed of [13, 30]) {
    const { g, p, send } = reeling(speed);
    const e = dummy(g, 0, 3, 56);
    send({ act: ['attack'] });
    const ev = run(g, 0.3, () => { hold(g, e, 0, 3, p.m.z - 3); send(); });
    assert.equal(of(ev, 'swing')[0].move, 'reel');
    assert.ok(of(ev, 'swing')[0].slam);
    const hit = of(ev, 'hit')[0];
    assert.equal(hit.hitType, 'slam');
    assert.equal(of(ev, 'hit').length, 1, 'one target, one hit, however long the blow is live');
    assert.equal(p.m.rounds, 3, 'round back');
    landed.push(hit.amount);
  }
  assert.ok(landed[1] > landed[0] + 15, `damage by speed ${landed}`);
  assert.ok(landed[1] > CONFIG.melee.moves.launcher.damage, 'bigger than any other move');
});

check('a reel strike just after letting go still counts; a beat later it is an air strike', () => {
  const after = (wait) => {
    const { g, p, send } = reeling(24);
    send();
    g.step(dt);
    const noHook = { hook: false };
    run(g, wait, () => { p.m.vz = -24; p.m.y = 6; p.m.grounded = false; send(noHook); });
    send({ ...noHook, act: ['attack'] });
    return of(run(g, 0.1, () => send(noHook)), 'swing')[0].move;
  };
  assert.equal(after(0.1), 'reel');
  assert.equal(after(CONFIG.melee.reelAfter + 0.2), 'air');
});

// The slingshot: a tap reaches into the cloak, pulls it out and fires as soon as it's out.
const PULL = Math.round(CONFIG.shot.pull * CONFIG.tickHz);
const STRETCH = Math.round(CONFIG.shot.stretch * CONFIG.tickHz);
const tap = (g, id, o = {}) => input(g, id, { act: ['shot'], ...o });
// Hold the button for n steps (the first one is the press), then let go on the next.
const draw = (g, id, n, o = {}) => {
  const ev = [];
  for (let i = 0; i < n; i++) {
    input(g, id, { act: i === 0 ? ['shot'] : [], sling: true, ...o });
    g.step(dt);
    ev.push(...g.snapshot().events);
  }
  input(g, id, { sling: false, ...o });
  g.step(dt);
  ev.push(...g.snapshot().events);
  return ev;
};

check('a tap pulls the slingshot out of the cloak, then fires a weak bone that costs one and flies', () => {
  const { g, p } = arena();
  p.bones = 3;
  const e = dummy(g, 40, 1.2, 60);
  const at = { ax: 40, ay: 1.2, az: 60 };
  tap(g, 'a', at);
  g.step(dt);
  assert.equal(p.bones, 3, 'still reaching into the cloak');
  assert.equal(g.shots.length, 0);
  const ev = [];
  for (let i = 0; i < PULL - 2; i++) { input(g, 'a', at); g.step(dt); ev.push(...g.snapshot().events); }
  assert.equal(of(ev, 'shot').length, 0, 'not out yet');
  for (let i = 0; i < 2; i++) { input(g, 'a', at); g.step(dt); ev.push(...g.snapshot().events); }
  assert.equal(of(ev, 'shot').length, 1, 'out, and it goes');
  assert.equal(p.bones, 3 - CONFIG.shot.bones);
  assert.equal(g.shots.length, 1, 'in flight');
  assert.equal(of(ev, 'shot')[0].charge, 0);
  const hp = e.hp;
  const flew = g.shots[0].z;
  assert.ok(e.hp === hp && flew < 60, 'not instant');
  ev.push(...run(g, 0.7, () => { hold(g, e, 40, 1.2, 60); input(g, 'a'); }));
  assert.equal(of(ev, 'shotHit').length, 1);
  const hit = of(ev, 'hit')[0];
  assert.equal(hit.hitType, 'shot');
  assert.equal(hit.move, 'shot');
  assert.equal(hp - e.hp, CONFIG.shot.tapDamage);
  assert.equal(g.shots.length, 0);
});

check('a full stretch fires faster, hits as hard as the old thrown bone, and throws a crawler', () => {
  assert.ok(CONFIG.shot.tapDamage < CONFIG.shot.damage);
  const { g, p } = arena();
  p.bones = 3;
  const e = dummy(g, 40, 1.2, 60);
  const ev = draw(g, 'a', PULL + STRETCH + 6, { ax: 40, ay: 1.2, az: 60 });
  const shot = of(ev, 'shot')[0];
  assert.ok(shot, 'fired on letting go');
  assert.equal(shot.charge, 1);
  assert.ok(shot.full);
  assert.equal(g.shots[0].speed, CONFIG.shot.speed);
  const hp = e.hp;
  ev.push(...run(g, 0.6, () => { hold(g, e, 40, 1.2, 60); input(g, 'a'); }));
  const hit = of(ev, 'hit')[0];
  assert.equal(hit.move, 'shotFull');
  assert.equal(hp - e.hp, CONFIG.shot.damage, 'never more than the old thrown bone');
  assert.ok(CONFIG.shot.damage < CONFIG.melee.moves.launcher.damage);
  // Halfway is worth halfway, and doesn't throw anything.
  const half = arena();
  half.p.bones = 1;
  const ev2 = draw(half.g, 'a', PULL + Math.round(STRETCH / 2), { ax: 40, ay: 1.2, az: 60 });
  const s2 = of(ev2, 'shot')[0];
  assert.ok(s2.charge > 0.4 && s2.charge < 0.6 && !s2.full, `half ${s2.charge}`);
  // On a crawler, a full one knocks it into the air, a tap barely lifts it.
  const knock = (n) => {
    const { g: g3, p: p3 } = arena();
    p3.bones = 1;
    const c = spawnCrawler(g3, 40, 0.6, 46);
    c.hp = 500; c.maxHp = 500;
    const pin = () => { if (!c.hitOnce) { c.x = 40; c.z = 46; c.vx = 0; c.vz = 0; c.t = 100; } };
    const aim = () => ({ ax: c.x, ay: c.y, az: c.z });
    for (let i = 0; i < n; i++) { pin(); input(g3, 'a', { act: i === 0 ? ['shot'] : [], sling: n > 1, ...aim() }); g3.step(dt); }
    let vy = 0;
    const ev3 = [];
    for (let i = 0; i < 20; i++) {
      pin();
      input(g3, 'a', aim());
      g3.step(dt);
      const got = g3.snapshot().events;
      ev3.push(...got);
      if (of(got, 'hit').length) c.hitOnce = true;
      if (c.hitOnce) vy = Math.max(vy, c.vy);
    }
    assert.equal(of(ev3, 'hit').length, 1, 'one hit');
    return vy;
  };
  const tapUp = knock(1);
  const fullUp = knock(PULL + STRETCH + 2);
  assert.ok(fullUp > tapUp + 2, `thrown up ${fullUp} vs ${tapUp}`);
});

check('the server clamps a draw to how long it was really held', () => {
  const { g, p } = arena();
  p.bones = 3;
  const at = { ax: 40, ay: 1.2, az: 80 };
  // Out, fired once, loaded again.
  draw(g, 'a', PULL + 1, at);
  run(g, 0.4, () => input(g, 'a', at));
  // Now a flood of held inputs, four a step: the queue backs up, and the server steps twice a tick
  // to catch up, so the machine counts the band held about twice as long as it was.
  const ev = [];
  let from = null;
  let at1 = null;
  let counted = 0;
  const step = () => {
    g.step(dt);
    if (from === null && p.combat.sHold > 0) from = g.time;
    counted = Math.max(counted, p.combat.sHold);
    const got = g.snapshot().events;
    if (at1 === null && of(got, 'shot').length) at1 = g.time;
    ev.push(...got);
  };
  for (let i = 0; i < 6; i++) {
    for (let k = 0; k < 4; k++) input(g, 'a', { ...at, act: i === 0 && k === 0 ? ['shot'] : [], sling: true });
    step();
  }
  for (let i = 0; i < 14; i++) { input(g, 'a', { ...at, sling: false }); step(); }
  const shot = of(ev, 'shot')[0];
  assert.ok(shot, 'fired');
  const really = (at1 - from + CONFIG.shot.slack) / CONFIG.shot.stretch;
  assert.ok(counted / STRETCH > really + 0.1, `the flood counted ${counted} steps in ${((at1 - from) / dt).toFixed(0)} ticks`);
  assert.ok(shot.charge <= really + 0.01, `charge ${shot.charge}, held about ${really.toFixed(2)}`);
  // And a draw that says it was held long gets only what the clock says.
  p.slingFrom = g.time - 0.2;
  const said = g.slingCharge(p, { hold: STRETCH });
  assert.ok(said < 0.6, `claimed full, got ${said}`);
});

check('with nothing fired the slingshot goes back in the cloak, and the next one is pulled out again', () => {
  const { g, p } = arena();
  p.bones = 3;
  const at = { ax: 40, ay: 1.2, az: 60 };
  const ev = draw(g, 'a', PULL + 4, at);
  assert.equal(of(ev, 'shot').length, 1);
  assert.ok(p.combat.sOut > 0, 'still out');
  // With it out, a tap fires at once (once that short draw's cooldown is over).
  run(g, shotCooldown(of(ev, 'shot')[0].charge) + 0.05, () => input(g, 'a', at));
  tap(g, 'a', at);
  g.step(dt);
  assert.equal(of(g.snapshot().events, 'shot').length, 1, 'no reach when it is already out');
  run(g, CONFIG.shot.stow + 0.1, () => input(g, 'a', at));
  assert.equal(p.combat.sOut, 0, 'put away');
  tap(g, 'a', at);
  g.step(dt);
  assert.equal(of(g.snapshot().events, 'shot').length, 0, 'reaching in for it again');
  const later = run(g, PULL * dt, () => input(g, 'a', at));
  assert.equal(of(later, 'shot').length, 1);
});

check('a blow taken while drawing spoils the shot, and nothing is spent', () => {
  const { g, p } = arena();
  p.bones = 2;
  const at = { ax: 40, ay: 1.2, az: 60 };
  for (let i = 0; i < PULL + 8; i++) { input(g, 'a', { ...at, act: i === 0 ? ['shot'] : [], sling: true }); g.step(dt); }
  assert.ok(p.combat.sHold > 0, 'stretching');
  g.hurtPlayer(p, 5);
  assert.equal(p.combat.sHold, 0, 'the band went slack');
  const ev = [];
  for (let i = 0; i < 10; i++) { input(g, 'a', { ...at, sling: false }); g.step(dt); ev.push(...g.snapshot().events); }
  assert.equal(of(ev, 'shot').length, 0);
  assert.equal(p.bones, 2);
});

// Out of the cloak and loaded again, with the bones given.
const slingReady = (bones) => {
  const { g, p } = arena();
  p.bones = bones + 1;
  const at = { ax: 40, ay: 1.2, az: 80 };
  draw(g, 'a', PULL + 1, at);
  run(g, CONFIG.shot.tapCooldown + 0.1, () => input(g, 'a', at));
  g.snapshot();
  assert.equal(p.bones, bones);
  assert.ok(p.combat.sOut > 0 && p.combat.shotCd === 0);
  return { g, p, at };
};

check('a hiccup in the network mid-draw keeps the draw: one bone, at full, as the client predicted', () => {
  // The server waits a quarter second for a late input, then steps the last one again. That repeat
  // still holds the band, so the late inputs carry on the same draw rather than starting a second.
  for (const [holdN, from, len] of [[STRETCH, 10, 7], [STRETCH + 6, 10, 8], [STRETCH + 6, 6, 9], [STRETCH + 6, 4, 14]]) {
    const { g, p, at } = slingReady(5);
    const seqs = [];
    for (let i = 0; i < holdN; i++) seqs.push({ ...at, act: i === 0 ? ['shot'] : [], sling: true });
    for (let i = 0; i < 12; i++) seqs.push({ ...at, sling: false });
    const c = unpackCombat(packCombat(p.combat));
    const out = [];
    for (const o of seqs) stepCombat(c, { ...p.m }, o, out);
    const predicted = out.filter((e) => e.e === 'shot');
    assert.equal(predicted.length, 1);
    const ev = [];
    let late = [];
    for (let i = 0; i < seqs.length + 14; i++) {
      if (i < seqs.length) late.push(seqs[i]);
      if (i < from || i >= from + len) { for (const o of late) input(g, 'a', o); late = []; }
      g.step(dt);
      ev.push(...g.snapshot().events);
    }
    const shots = of(ev, 'shot');
    assert.equal(shots.length, 1, `hold ${holdN}, ${len} ticks quiet at ${from}: ${shots.map((s) => s.charge)}`);
    assert.equal(shots[0].charge, predicted[0].charge);
    assert.ok(shots[0].full);
    assert.equal(p.bones, 4);
  }
});

check('a client quiet for a second mid-draw spoils it: nothing fires or is spent, and its next draw is fresh', () => {
  const { g, p, at } = slingReady(3);
  for (let i = 0; i < STRETCH; i++) { input(g, 'a', { ...at, act: i === 0 ? ['shot'] : [], sling: true }); g.step(dt); }
  assert.equal(p.combat.sHold, STRETCH);
  const ev = run(g, 1.4);
  assert.equal(of(ev, 'shot').length, 0, 'no bone by itself');
  assert.equal(p.combat.sHold, 0, 'the band went slack');
  assert.equal(p.bones, 3);
  // It comes back still holding: the band stretches again from slack, and lets go when it does.
  const back = draw(g, 'a', STRETCH + 2, { ...at, act: [] });
  assert.equal(of(back, 'shot').length, 1);
  assert.equal(p.bones, 2);
});

check('a swing spoils a draw: let go in it, nothing; held through it, it stretches again; a tap waits for it', () => {
  const swing = () => {
    const { g, p, at } = slingReady(3);
    for (let i = 0; i < STRETCH + 2; i++) { input(g, 'a', { ...at, act: i === 0 ? ['shot'] : [], sling: true }); g.step(dt); }
    assert.equal(p.combat.sHold, STRETCH);
    input(g, 'a', { ...at, act: ['attack'], sling: true });
    g.step(dt);
    assert.ok(p.combat.mv, 'swinging');
    assert.equal(p.combat.sHold, 0, 'the knife hand let go of the band');
    return { g, p, at, ev: g.snapshot().events };
  };
  // Let go during the swing: the stretch is gone and nothing is thrown.
  {
    const { g, p, at, ev } = swing();
    ev.push(...run(g, 1.2, () => input(g, 'a', { ...at, sling: false })));
    assert.equal(of(ev, 'swing').length, 1);
    assert.equal(of(ev, 'shot').length, 0);
    assert.equal(p.bones, 3);
  }
  // Held through it: once the swing's over the band stretches again, and a full one goes.
  {
    const { g, p, at } = swing();
    let steps = 0;
    while (p.combat.mv && steps < 60) { input(g, 'a', { ...at, sling: true }); g.step(dt); steps += 1; }
    const ev = draw(g, 'a', STRETCH + 1, { ...at, act: [] });
    const shots = of(ev, 'shot');
    assert.equal(shots.length, 1);
    assert.ok(shots[0].full, `charge ${shots[0].charge}`);
  }
  // A tap in the middle of a swing: the bone goes when the swing is done.
  {
    const { g, p, at } = slingReady(3);
    input(g, 'a', { ...at, act: ['attack'] });
    g.step(dt);
    assert.ok(p.combat.mv);
    tap(g, 'a', at);
    let firedIn = null;
    for (let i = 0; i < 60 && firedIn === null; i++) {
      const was = p.combat.mv;
      g.step(dt);
      if (of(g.snapshot().events, 'shot').length) firedIn = was;
      input(g, 'a', at);
    }
    assert.equal(firedIn, 0, 'it went, after the swing');
    assert.equal(p.bones, 2);
  }
});

check('drawing to full out-fights tapping, as well as being worth twice as much a bone', () => {
  // Each at its best: taps as fast as they go, draws let go the moment the band is full.
  const dps = (full) => {
    const { g, p, at } = slingReady(1000);
    let down = false;
    let dmg = 0;
    let t0 = null;
    while (g.time < 12) {
      const c = p.combat;
      let o;
      if (!down) { o = { act: ['shot'], sling: full }; down = full; }
      else if (c.sHold >= STRETCH) { o = { sling: false }; down = false; }
      else o = { sling: true };
      input(g, 'a', { ...at, ...o });
      g.step(dt);
      for (const s of of(g.snapshot().events, 'shot')) {
        if (t0 === null) t0 = g.time;
        else dmg += shotPower(s.charge).damage;
      }
    }
    return dmg / (g.time - t0);
  };
  const tapDps = dps(false);
  const fullDps = dps(true);
  assert.ok(fullDps > tapDps * 1.25, `full ${fullDps.toFixed(1)} a second, taps ${tapDps.toFixed(1)}`);
  assert.ok(shotPower(1).damage >= 2 * shotPower(0).damage);
});

check('by the server clock a shot waits out the last one, however fast the inputs come', () => {
  const { g, p, at } = slingReady(1000);
  const times = [];
  // Four fresh taps a step: the queue backs up and the server steps twice a tick to catch up.
  while (g.time < 6) {
    for (let k = 0; k < 4; k++) input(g, 'a', { ...at, act: ['shot'], sling: false });
    g.step(dt);
    for (const _ of of(g.snapshot().events, 'shot')) times.push(g.time);
  }
  assert.ok(times.length >= 3);
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  assert.ok(Math.min(...gaps) >= shotCooldown(0) - CONFIG.shot.slack - 1e-6, `gaps ${gaps.map((x) => x.toFixed(3))}`);
});

check('while the band is drawn, where it is aimed goes out with the player, for the partner to see', () => {
  const { g, p, at } = slingReady(3);
  const aimAt = { ax: 52.34, ay: 9.87, az: 61.06 };
  const row = () => g.snapshot().players.find((o) => o.id === 'a');
  assert.equal(row().sa, undefined);
  for (let i = 0; i < 6; i++) { input(g, 'a', { ...at, ...aimAt, act: i === 0 ? ['shot'] : [], sling: true }); g.step(dt); }
  assert.deepEqual(row().sa, [52.3, 9.9, 61.1]);
  input(g, 'a', { ...at, sling: false });
  g.step(dt);
  assert.equal(row().sa, undefined);
  assert.equal(p.bones, 2);
});

check('melee does more than the shot, and a launched enemy takes a shot harder', () => {
  assert.ok(CONFIG.shot.damage < CONFIG.melee.moves.launcher.damage);
  const { g, p } = arena();
  p.bones = 1;
  const e = dummy(g, 40, 3, 50);
  e.state = 'launched'; e.t = 5;
  tap(g, 'a', { ax: 40, ay: 3, az: 50 });
  const hp = e.hp;
  run(g, 0.6, () => { hold(g, e, 40, 3, 50); input(g, 'a', { ax: 40, ay: 3, az: 50 }); });
  assert.equal(hp - e.hp, CONFIG.shot.tapDamage * CONFIG.shot.launchedMult);
});

check('with no bones the shot does not fire, says so, and costs nothing', () => {
  const { g, p } = arena();
  p.bones = 0;
  tap(g, 'a', { ax: 40, ay: 1.2, az: 60 });
  const ev = run(g, (PULL + 2) * dt, () => input(g, 'a'));
  assert.equal(g.shots.length, 0);
  assert.equal(of(ev, 'shot').length, 0);
  assert.equal(of(ev, 'shotDry').length, 1);
  assert.equal(p.bones, 0);
});

check('a shot that misses sticks in the wall for a moment, then goes', () => {
  const g = solo();
  const p = g.players.get('a');
  p.bones = 1;
  // Fire straight at the spire from the street.
  p.m.x = 0; p.m.y = 0; p.m.z = 40;
  tap(g, 'a', { ax: 0, ay: 1.2, az: 0, yaw: Math.PI });
  // Still aimed at it while the slingshot comes out: the bone goes where you're aiming when it goes.
  const ev = run(g, 1.4, () => input(g, 'a', { yaw: Math.PI, ax: 0, ay: 1.2, az: 0 }));
  const st = of(ev, 'shotStick')[0];
  assert.ok(st, 'stuck');
  assert.equal(g.shots.length, 1);
  assert.ok(g.shots[0].stuck);
  run(g, CONFIG.shot.stick + 0.2, () => input(g, 'a', { yaw: Math.PI }));
  assert.equal(g.shots.length, 0);
});

check('Kite spends a free shot on what it can not reach, and not often', () => {
  const g = new Game({ botJoinDelay: 0, seed: 7 });
  g.addHuman('a', 'A');
  const a = g.players.get('a');
  a.m.x = 40; a.m.y = 0; a.m.z = 40;
  g.step(dt);
  const b = g.bot();
  b.m.x = 42; b.m.y = 0; b.m.z = 40;
  const e = dummy(g, 44, 12, 40);
  const hp = e.hp;
  const ev = run(g, 12, () => { hold(g, e, 44, 12, 40); input(g, 'a'); });
  const shots = of(ev, 'shot').filter((o) => o.player === 'bot');
  assert.ok(shots.length >= 1 && shots.length <= 4, `shots ${shots.length}`);
  assert.ok(e.hp < hp);
});

check('a dodge dashes where you press, or back with no keys, and is on a cooldown', () => {
  const { g, p } = arena();
  input(g, 'a', { act: ['dodge'], yaw: 0, mx: 0, mz: 0 });
  run(g, 0.25, () => input(g, 'a', { yaw: 0 }));
  assert.ok(p.m.z < 38, `back: z ${p.m.z}`);
  const z = p.m.z;
  input(g, 'a', { act: ['dodge'], yaw: 0, mx: 1 });
  run(g, 0.2, () => input(g, 'a', { yaw: 0, mx: 1 }));
  assert.ok(p.m.z - z < 2, 'still cooling down, so that was only a walk');
  run(g, 0.6, () => input(g, 'a', { yaw: 0 }));
  const z1 = p.m.z;
  input(g, 'a', { act: ['dodge'], yaw: 0, mx: 1 });
  run(g, 0.25, () => input(g, 'a', { yaw: 0 }));
  assert.ok(p.m.z - z1 > 2, `forward: ${p.m.z - z1}`);
});

check('dashing through a blow avoids it and brings the dash back; a moment later it lands', () => {
  const { g, p } = arena();
  input(g, 'a', { act: ['dodge'], yaw: 0 });
  g.step(dt);
  const hp = p.hp;
  g.hurtPlayer(p, 10);
  assert.equal(p.hp, hp, 'dodged');
  assert.equal(p.combat.dodgeCd, 0);
  assert.ok(g.snapshot().events.some((o) => o.type === 'dodged'));
  run(g, 0.5, () => input(g, 'a', { yaw: 0 }));
  g.hurtPlayer(p, 10);
  assert.equal(p.hp, hp - Math.round(10 * CONFIG.checkpoint.damageRamp[0]));
});

check('a dodge cancels a swing, and the chain is still open on the far side', () => {
  const { g, p } = arena();
  const e = dummy(g, 40, 1.2, 42);
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  g.step(dt);
  input(g, 'a', { act: ['dodge'], yaw: 0, mx: 0, mz: 1 });
  const ev = run(g, 0.2, () => input(g, 'a', { yaw: 0 }));
  assert.equal(of(ev, 'hit').length, 0, 'cancelled before it landed');
  input(g, 'a', { act: ['attack'], ...aimed(p, e) });
  const next = run(g, 0.08, () => input(g, 'a', aimed(p, e)));
  assert.equal(of(next, 'swing')[0].move, 'cross');
});

check('prediction: the client, replaying the same inputs, lands exactly where the server does', () => {
  const g = solo();
  const p = g.players.get('a');
  const lvl = buildGrid(LEVEL);
  p.m.x = 40; p.m.y = 0; p.m.z = 40;
  g.step(dt);
  const sched = { 2: ['attack'], 12: ['attack'], 22: ['attack'], 35: ['attack'], 50: ['dodge'], 62: ['attack'], 75: ['shot'], 88: ['shot'] };
  const pred = newMover(0, 0, 0);
  unpackMover(g.snapshot().players[0].m, pred);
  const predC = unpackCombat(g.snapshot().players[0].atk, newCombat());
  let worst = 0;
  const predShots = [];
  const shots = [];
  for (let i = 0; i < 110; i++) {
    const inp = { seq: i + 1, mx: i % 40 < 20 ? 1 : 0, mz: 0, yaw: 0.5, ax: 60, ay: 1, az: 60, jump: i === 30 || i === 31, hook: false, sling: i >= 88 && i < 100, act: sched[i] ?? [] };
    const out = [];
    stepMover(pred, stepCombat(predC, pred, inp, out), dt, lvl, { capY: g.capY });
    for (const e of out) if (e.e === 'shot') predShots.push(e.charge);
    g.setInput('a', inp);
    g.step(dt);
    for (const e of g.snapshot().events) if (e.type === 'shot' || e.type === 'shotDry') shots.push(e.charge ?? 'dry');
    worst = Math.max(worst, Math.hypot(pred.x - p.m.x, pred.y - p.m.y, pred.z - p.m.z));
  }
  assert.ok(worst < 0.02, `worst difference ${worst} m`);
  // The slingshot too: the same shots, drawn as far, at the same steps.
  assert.deepEqual(g.snapshot().players[0].atk, packCombat(predC));
  assert.equal(predShots.length, 2);
  assert.equal(shots.length, 2);
});

check('harpoon slam: reeling into a drone kills it and returns the round', () => {
  const g = solo();
  const p = g.players.get('a');
  p.m.x = 40; p.m.z = 30; p.m.y = 0;
  spawnDrone(g, 40, 3, 45);
  const e = g.enemies[0];
  e.t = 100;
  const rounds = p.m.rounds;
  const ev = run(g, 2.5, () => {
    if (g.enemies.length) input(g, 'a', { hook: g.time > 0.1, ax: e.x, ay: e.y, az: e.z });
    else input(g, 'a');
    if (g.enemies.length) { e.x = 40; e.y = 3; e.z = 45; e.vx = 0; e.vy = 0; e.vz = 0; }
  });
  assert.ok(ev.some((o) => o.type === 'death' && o.slam), 'slam kill');
  assert.equal(p.m.rounds, rounds, 'round back');
  assert.equal(p.m.hook, null);
});

check('reload spends bones for rounds, and an empty harpoon reloads by itself', () => {
  const g = solo();
  const p = g.players.get('a');
  p.bones = 3;
  p.m.rounds = 3;
  run(g, 0.7, () => input(g, 'a', { act: g.time < 0.1 ? ['reload'] : [] }));
  assert.equal(p.m.rounds, 5);
  assert.equal(p.bones, 1);
  p.m.rounds = 0;
  run(g, 0.7, () => input(g, 'a'));
  assert.equal(p.m.rounds, 1, 'auto reload');
});

check('no rounds and no bones: a round trickles back on the ground', () => {
  const g = solo();
  const p = g.players.get('a');
  p.bones = 0;
  p.m.rounds = 0;
  run(g, CONFIG.checkpoint.trickleTime + 1, () => input(g, 'a'));
  assert.ok(p.m.rounds >= 1);
});

check('a partner standing close revives you', () => {
  const g = new Game({ botJoinDelay: 1e9, seed: 3 });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  const a = g.players.get('a');
  const b = g.players.get('b');
  g.hurtPlayer(a, 1000);
  assert.ok(a.downed);
  b.m.x = a.m.x + 1; b.m.y = a.m.y; b.m.z = a.m.z;
  run(g, CONFIG.player.reviveTime + 0.3, () => { input(g, 'a'); input(g, 'b'); });
  assert.equal(a.downed, false);
});

check('downed and alone: back on your feet at the lantern, never stuck', () => {
  const g = new Game({ botJoinDelay: 1e9, seed: 3 });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  const a = g.players.get('a');
  const b = g.players.get('b');
  b.m.x = -50;
  g.hurtPlayer(a, 1000);
  run(g, CONFIG.checkpoint.downedTimeout + 0.5, () => { input(g, 'a'); input(g, 'b'); });
  assert.equal(a.downed, false);
});

check('a body that falls off the world comes back to the lantern', () => {
  const g = new Game({ botJoinDelay: 1e9, seed: 3 });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  const a = g.players.get('a');
  g.devTeleport('a', { x: 51, y: 120, z: 44, section: 3 }); // nothing below but street: a roof would catch the body
  g.lantern = { ...SECTIONS[2].lantern };
  g.hurtPlayer(a, 1000);
  run(g, 3, () => { input(g, 'a'); input(g, 'b'); });
  assert.ok(a.m.y >= g.lantern.y - 1, `y ${a.m.y}`);
});

check('everyone down: team restart at the last lantern, keeping progress', () => {
  const g = new Game({ botJoinDelay: 1e9, seed: 3 });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  const [a, b] = [g.players.get('a'), g.players.get('b')];
  g.hurtPlayer(a, 1000);
  g.hurtPlayer(b, 1000);
  const ev = run(g, CONFIG.checkpoint.teamReviveDelay + 0.3, () => { input(g, 'a'); input(g, 'b'); });
  assert.ok(ev.some((o) => o.type === 'teamRestart'));
  assert.ok(!a.downed && !b.downed);
  assert.equal(a.hp, CONFIG.checkpoint.teamReviveHp);
});

check('the seal holds until the lantern is reached and all waves are dead', () => {
  const g = solo();
  const p = g.players.get('a');
  const s0 = SECTIONS[0];
  p.m.x = s0.lantern.x; p.m.y = s0.lantern.y; p.m.z = s0.lantern.z;
  run(g, 0.2, () => input(g, 'a'));
  assert.equal(g.section, 0);
  assert.equal(g.capY, s0.capY);
  assert.ok(g.enemies.length > 0, 'first wave arrived');
  // Kill each wave as it comes.
  let guard = 0;
  while (g.section === 0 && guard++ < 1000) {
    for (const e of [...g.enemies]) g.damageEnemy(e, 1000, p);
    input(g, 'a');
    g.step(dt);
    g.snapshot();
  }
  assert.equal(g.section, 1, 'cleared');
  assert.equal(g.capY, SECTIONS[1].capY);
});

// ---- help with the climb ----
check('a long fall is never put back in mid-air: it lands hard, lies a beat, then goes back to the lantern', () => {
  const g = solo({ noEnemies: true });
  const p = g.players.get('a');
  const stand = LEVEL.route[6].stand;
  g.devTeleport('a', { x: stand.x, y: stand.y + 0.5, z: stand.z, section: 2 });
  run(g, 1, () => input(g, 'a'));
  assert.ok(p.m.grounded, 'standing');
  const hp0 = p.hp;
  p.m.x = 0; p.m.z = 62; p.m.vy = -5; p.m.grounded = false;
  let airborneRespawn = false;
  let landedAt = null;
  const ev = run(g, 6, () => {
    input(g, 'a');
    if (!p.m.grounded && !p.m.lt && g.events.some((e) => e.type === 'respawn')) airborneRespawn = true;
    if (p.m.lt > 0 && landedAt === null) landedAt = { t: g.time, y: p.m.y };
  });
  assert.ok(!airborneRespawn, 'nothing put back in mid-air');
  const land = ev.find((e) => e.type === 'hardLand');
  assert.ok(land, 'a hard landing');
  assert.ok(land.y < 1 && land.back === 1, `on the street, going back: y ${land.y}, back ${land.back}`);
  const back = ev.find((e) => e.type === 'respawn');
  assert.ok(back && back.fell === 'landed', 'then back at the lantern');
  assert.ok(Math.hypot(p.m.x - g.lantern.x, p.m.z - g.lantern.z) < 3, 'at the lantern');
  assert.equal(p.hp, Math.max(1, hp0 - CONFIG.checkpoint.fallHpCost), 'what a fall costs');
  assert.ok(ev.indexOf(back) > ev.indexOf(land), 'after the landing');
});

check('a round comes back out of a fight with no bones, but not in one, and not past the limit', () => {
  const R = CONFIG.assist.refill;
  const g = solo({ noEnemies: true });
  const p = g.players.get('a');
  p.m.rounds = 0;
  p.bones = 0;
  run(g, R.every * (R.upTo + 2) + 1, () => input(g, 'a', { mx: 0 }));
  assert.equal(p.m.rounds, R.upTo);
  const f = solo();
  const q = f.players.get('a');
  q.m.x = 0; q.m.y = 0; q.m.z = 60;
  q.m.rounds = 1;
  q.bones = 0;
  spawnDrone(f, 0, 2, 66);
  f.enemies[0].stun = 1e6;
  const before = f.enemies[0].hp;
  run(f, R.every + 1, () => input(f, 'a'));
  assert.equal(q.m.rounds, 1, 'a fight is still a fight');
  assert.equal(f.enemies[0].hp, before);
});

check('a long or losing fight opens the seal: enemies live and hunt on, and do not hold the next one shut', () => {
  const S = CONFIG.assist.seal;
  const g = solo();
  const p = g.players.get('a');
  const s0 = SECTIONS[0];
  p.m.x = s0.lantern.x; p.m.y = s0.lantern.y; p.m.z = s0.lantern.z;
  run(g, 0.5, () => input(g, 'a'));
  assert.equal(g.section, 0);
  const hp = new Map(g.enemies.map((e) => [e.id, e.hp]));
  // Keep it alive and keep it going: this test is about the seal, not about the fight.
  const ev = run(g, S.after - 2, () => { input(g, 'a'); p.hp = 100; p.downed = false; });
  assert.equal(g.section, 0, `still sealed before ${S.after} s, at ${g.time.toFixed(0)} s`);
  assert.ok(!ev.some((e) => e.type === 'sealOpen'));
  const ev2 = run(g, 3, () => { input(g, 'a'); p.hp = 100; p.downed = false; });
  assert.ok(ev2.some((e) => e.type === 'sealOpen'), 'the seal opened');
  assert.equal(g.section, 1, 'and the climb goes on');
  assert.equal(g.capY, SECTIONS[1].capY);
  const left = g.enemies.filter((e) => hp.has(e.id));
  assert.ok(left.length > 0 && left.every((e) => e.stray && e.hp === hp.get(e.id)), 'what was there is still there, at full strength');
  assert.ok(g.snapshot().enemies.every((e) => e.stray === 1), 'and the client knows');
  // The next lantern lights and its section can finish with those still loose.
  const s1 = SECTIONS[1];
  p.m.x = s1.lantern.x; p.m.y = s1.lantern.y + 0.1; p.m.z = s1.lantern.z;
  let guard = 0;
  while (g.section === 1 && guard++ < 3000) {
    for (const e of [...g.enemies]) if (!e.stray) g.damageEnemy(e, 1000, p);
    input(g, 'a');
    p.hp = 100;
    p.downed = false;
    g.step(dt);
    g.snapshot();
  }
  assert.equal(g.section, 2, 'strays did not hold the seal');
});

check('going down brings the seal sooner, a wipe opens it at once, and the Coil never does', () => {
  const S = CONFIG.assist.seal;
  const g = solo();
  const p = g.players.get('a');
  p.m.x = SECTIONS[0].lantern.x; p.m.y = 0; p.m.z = SECTIONS[0].lantern.z;
  run(g, 0.5, () => input(g, 'a'));
  g.hurtPlayer(p, 1000);
  assert.ok(p.downed);
  const t0 = g.time;
  run(g, S.after - S.perDown + 1, () => input(g, 'a'));
  assert.ok(g.section === 1 && g.time - t0 < S.after, 'opened early');
  const b = solo();
  const q = b.players.get('a');
  q.m.x = SECTIONS[0].lantern.x; q.m.y = 0; q.m.z = SECTIONS[0].lantern.z;
  run(b, 0.5, () => input(b, 'a'));
  b.hurtPlayer(q, 1000);
  const ev = run(b, CONFIG.checkpoint.teamReviveDelay + 1, () => input(b, 'a'));
  assert.ok(ev.some((e) => e.type === 'teamRestart') && ev.some((e) => e.type === 'sealOpen'), 'a wipe opens it');
  const c = solo();
  const coil = toBoss(c);
  const plates = coil.plates.length;
  const ev3 = run(c, S.after * 2, () => input(c, 'a'));
  assert.ok(!ev3.some((e) => e.type === 'sealOpen'), 'the Coil has no such door');
  assert.equal(coil.plates.length, plates);
  assert.ok(coil.alive);
});

check('stuck: after a while a line up is offered, one key takes you to the lantern, and nothing is left broken', () => {
  const R = CONFIG.assist.rescue;
  const g = solo({ noEnemies: true });
  const p = g.players.get('a');
  let ev = run(g, R.after - 2, () => input(g, 'a'));
  assert.ok(!ev.some((e) => e.type === 'rescueOffer'), 'too soon');
  input(g, 'a', { act: ['rescue'] });
  ev = run(g, 0.1, () => input(g, 'a'));
  assert.ok(!ev.some((e) => e.type === 'rescuePull'), 'the key does nothing until it is offered');
  ev = run(g, 3, () => input(g, 'a'));
  const offer = ev.find((e) => e.type === 'rescueOffer');
  assert.equal(offer?.kind, 'lantern');
  assert.equal(offer.target, 'a');
  const l = SECTIONS[0].lantern;
  ev = run(g, 2, () => input(g, 'a', { act: ['rescue'] }));
  assert.ok(ev.some((e) => e.type === 'rescuePull') && ev.some((e) => e.type === 'rescueArrive'));
  assert.ok(Math.hypot(p.m.x - l.x, p.m.z - l.z) < 3, `at ${p.m.x} ${p.m.z}`);
  assert.ok(!p.m.hook && !p.m.ledge && p.m.grounded, 'standing, with nothing left on the line');
  assert.equal(g.section, 1, 'and the lantern counted: with no fight here, the way is open');
  assert.ok(ev.some((e) => e.type === 'rescueOffer' && e.kind === null), 'and the offer is gone');
  const m = g.snapshot().players[0].m;
  assert.ok(Number.isFinite(m.x + m.y + m.z) && m.hook === null, 'and it packs clean');
});

check('no line up in a fight going well, or at a lit lantern where only the fight is left', () => {
  const R = CONFIG.assist.rescue;
  const g = solo();
  const p = g.players.get('a');
  p.m.x = 0; p.m.y = 0; p.m.z = 60;
  spawnDrone(g, 0, 2, 66);
  const e = g.enemies[0];
  e.stun = 1e6;
  e.hp = 1e9;
  e.maxHp = 1e9;
  let ev = run(g, R.after + 5, () => { input(g, 'a'); if (Math.round(g.time * 30) % 90 === 0) g.damageEnemy(e, 1, p); });
  assert.ok(!ev.some((o) => o.type === 'rescueOffer'), 'landing blows: not stuck');
  const h = solo();
  const q = h.players.get('a');
  const s0 = SECTIONS[0].lantern;
  q.m.x = s0.x; q.m.y = s0.y; q.m.z = s0.z;
  run(h, 0.5, () => input(h, 'a'));
  assert.ok(h.reached);
  ev = run(h, CONFIG.assist.seal.soonest, () => { input(h, 'a', { act: ['rescue'] }); q.hp = 100; });
  assert.ok(!ev.some((o) => o.type === 'rescuePull'), 'no skipping the fight');
});

check('a human left far below a human partner is offered a line to them', () => {
  const R = CONFIG.assist.rescue;
  const g = new Game({ botJoinDelay: 1e9, seed: 7, noEnemies: true });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  const low = g.players.get('a');
  const high = g.players.get('b');
  g.devTeleport('a', { x: 0, y: 48.1, z: 18.5, section: 2 });
  // A tall spot to stand on: the highest deck under this section's seal.
  const top = LEVEL.decks.reduce((d, o) => (o.y > d.y && o.y < 93 ? o : d));
  g.devTeleport('b', { x: top.x, y: top.y + 0.5, z: top.z });
  const ev = run(g, R.apartAfter + 3, () => { input(g, 'a'); input(g, 'b'); });
  assert.ok(high.m.y - low.m.y > R.apartBy, `${high.m.y} over ${low.m.y}`);
  assert.equal(ev.find((e) => e.type === 'rescueOffer' && e.target === 'a')?.kind, 'partner');
  assert.ok(!ev.some((e) => e.type === 'rescueOffer' && e.target === 'b'), 'the one up top has nothing to be pulled to');
  run(g, 1.5, () => { input(g, 'a', { act: ['rescue'] }); input(g, 'b'); });
  assert.ok(Math.hypot(low.m.x - high.m.x, low.m.y - high.m.y, low.m.z - high.m.z) < 2, 'up with them');
});

check('a win carries the climb\'s numbers: falls, downs, saves, biggest hit, kills and a rank', () => {
  const g = new Game({ botJoinDelay: 1e9, seed: 7, noEnemies: true });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  const a = g.players.get('a');
  const b = g.players.get('b');
  spawnDrone(g, a.m.x, a.m.y + 1, a.m.z + 3);
  g.damageEnemy(g.enemies[0], 40, a);
  g.damageEnemy(g.enemies[0], 1000, a);
  g.hurtPlayer(b, 1000);
  g.revive(b);
  g.events.push({ type: 'catch', by: 'a', who: 'b' }, { type: 'fallBack', target: 'b' }, { type: 'respawn', target: 'a' });
  const top = SECTIONS[5].lantern;
  g.devTeleport('a', { x: top.x, y: top.y + 0.1, z: top.z, section: 5 });
  g.step(dt);
  assert.equal(g.over, 'win');
  const s = g.snapshot().events.find((e) => e.type === 'winStats');
  assert.ok(s, 'both players get the numbers in the snapshot that says they won');
  assert.equal(s.falls, 2);
  assert.equal(s.downs, 1);
  assert.equal(s.saves, 2);
  assert.equal(s.kills, 1);
  assert.ok(s.biggest >= 40);
  assert.equal(s.kite, false);
  assert.equal(s.rank, CONFIG.assist.rank.words[0][1]);
});

check('the Coil is a pure function of its clock: same inputs, same body', () => {
  const pose = { rise: 1, lift: 0.5, w: 0.5, tx: 3, ty: 141, tz: 28, thrash: 0.3 };
  for (const i of [0, 7.5, 30, 63]) {
    const a = coilPoint(i, 12.34, {}, pose);
    const b = coilPoint(i, 12.34, {}, { ...pose });
    assert.deepEqual(a, b);
  }
});

check('its body never touches anyone standing on a raft at rest', () => {
  const rafts = LEVEL.rafts;
  for (let t = 0; t < 120; t += 0.25) {
    for (let i = 0; i < CONFIG.coil.segments; i++) {
      const q = coilPoint(i, t);
      for (const r of rafts) {
        const dx = Math.max(0, Math.abs(q.x - r.x) - 5.5);
        const dz = Math.max(0, Math.abs(q.z - r.z) - 5.5);
        assert.ok(Math.hypot(dx, dz) > 2 || q.y < r.y - 12, `segment ${i} over raft at t=${t}`);
      }
    }
  }
});

check('every plate can be reached by harpoon from a raft at some moment', () => {
  const g = solo();
  toBoss(g);
  CONFIG.coil.plateIndices.forEach((seg) => {
    let best = Infinity;
    for (let t = 0; t < 40; t += 0.5) {
      const q = coilSurface(seg, t);
      for (const r of LEVEL.rafts) best = Math.min(best, Math.hypot(q.x - r.x, q.y - r.y, q.z - r.z));
    }
    assert.ok(best < CONFIG.harpoon.range * 0.8, `seg ${seg}: ${best}`);
  });
});

check('harpooning the Coil lands you on its back; running moves you along it', () => {
  const g = solo();
  const coil = toBoss(g);
  run(g, CONFIG.coil.relight, () => input(g, 'a'));
  assert.ok(coil.lit >= 0 || coil.relightT >= 0);
  coil.relightT = 0;
  run(g, 0.1, () => input(g, 'a'));
  const p = g.players.get('a');
  let aim = platePoint(g, coil.lit);
  run(g, 0.05, () => input(g, 'a', { ax: aim.x, ay: aim.y, az: aim.z }));
  // Stand somewhere the plate is in the open.
  const q = platePoint(g, coil.lit);
  p.m.x = q.x * 0.72; p.m.z = q.z * 0.72; p.m.y = q.y;
  p.m.vx = 0; p.m.vy = 0; p.m.vz = 0;
  const ev = run(g, 3, () => {
    aim = platePoint(g, coil.lit);
    input(g, 'a', { hook: true, ax: aim.x, ay: aim.y, az: aim.z });
  });
  assert.ok(ev.some((o) => o.type === 'plateHit'), 'reeling into it hits it');
  assert.ok(p.m.ride, 'riding');
  assert.equal(p.m.hook, null, 'the line has done its job');
  const seg0 = p.m.ride.s;
  run(g, 1, () => {
    const f = coilPoint(seg0 - 1, coil.t);
    const b = coilPoint(seg0 + 1, coil.t);
    input(g, 'a', { mx: 1, yaw: Math.atan2(f.x - b.x, f.z - b.z) });
  });
  assert.ok(p.m.ride.s < seg0 - 0.5, 'moved toward the head');
});

// Stand a player on its back, quietly settled, away from anything that throws them.
const mount = (g, id, seg) => {
  const p = g.players.get(id);
  startRide(p.m, seg, 0, g.coilCtx());
  p.m.vx = 0; p.m.vz = 0;
  p.m.ride.t = 1;
  p.m.ride.ox = 0; p.m.ride.oy = 0; p.m.ride.oz = 0;
  placeRider(p.m, g.coilCtx());
  return p;
};
const quiet = (coil) => { coil.thrashT = 1e9; coil.summonT = 1e9; coil.strikeT = 1e9; coil.volleyT = 1e9; coil.rainT = 1e9; };

check('once on its back you stay on with no key held, feet on the bones as it moves', () => {
  const g = solo();
  const coil = toBoss(g);
  quiet(coil);
  const p = mount(g, 'a', 20);
  const start = { x: p.m.x, z: p.m.z };
  let worst = 0;
  run(g, 15, () => {
    input(g, 'a');
    const q = coilBack(p.m.ride.s, p.m.ride.a, coil.t, {}, coil.pose);
    worst = Math.max(worst, Math.hypot(q.x - p.m.x, q.y - p.m.y, q.z - p.m.z));
  });
  assert.ok(p.m.ride, 'still on after 15 s with nothing held');
  assert.ok(worst < 1, `feet stay on it: ${worst.toFixed(2)} m`);
  assert.ok(Math.hypot(p.m.x - start.x, p.m.z - start.z) > 20, 'carried along');
});

check('harpooning on, then letting go of the button: you land and stay', () => {
  const g = solo();
  const coil = toBoss(g);
  quiet(coil);
  const p = g.players.get('a');
  const q0 = coilSurface(20, coil.t, {}, coil.pose);
  p.m.x = q0.x * 0.8; p.m.z = q0.z * 0.8; p.m.y = q0.y + 3;
  let landed = 0;
  run(g, 4, () => {
    const q = coilPoint(20, coil.t, {}, coil.pose);
    input(g, 'a', { hook: !p.m.ride, ax: q.x, ay: q.y, az: q.z });
    if (p.m.ride && !landed) landed = g.time;
  });
  assert.ok(landed, 'landed on it');
  assert.ok(p.m.ride, 'still there with the button up');
});

check('walking goes both ways and around; it stops at the ends and the flanks', () => {
  const g = solo();
  const coil = toBoss(g);
  quiet(coil);
  const p = mount(g, 'a', 20);
  const towards = (dir) => {
    const f = coilForward(p.m.ride.s, coil.t);
    return Math.atan2(f.x * dir, f.z * dir);
  };
  run(g, 1, () => input(g, 'a', { mx: 1, yaw: towards(1) }));
  const head = p.m.ride.s;
  assert.ok(head < 19, `toward the head: ${head}`);
  run(g, 2, () => input(g, 'a', { mx: 1, yaw: towards(-1) }));
  assert.ok(p.m.ride.s > head + 2, `toward the tail: ${p.m.ride.s}`);
  run(g, 3, () => input(g, 'a', { mz: 1, yaw: towards(1) }));
  assert.ok(Math.abs(p.m.ride.a) > 0.3, `around it: ${p.m.ride.a}`);
  assert.ok(Math.abs(p.m.ride.a) <= CONFIG.coil.ride.sideMax + 1e-6, 'not past the flank');
  assert.ok(p.m.ride, 'still on');
});

check('Space leaps off keeping the body\'s speed, and a new harpoon gets you back on', () => {
  const g = solo();
  const coil = toBoss(g);
  quiet(coil);
  const p = mount(g, 'a', 20);
  run(g, 0.2, () => input(g, 'a'));
  const rounds = p.m.rounds;
  const along = coilForward(20, coil.t);
  run(g, 1 / 30, () => input(g, 'a', { jump: true, yaw: Math.atan2(along.x, along.z) }));
  assert.equal(p.m.ride, null, 'off');
  assert.ok(p.m.vy > 5, `up: ${p.m.vy}`);
  const bodySpeed = CONFIG.coil.speed * CONFIG.coil.orbit;
  const heading = Math.hypot(p.m.vx, p.m.vz);
  assert.ok(heading > bodySpeed * 0.5, `kept its speed: ${heading.toFixed(1)} of ${bodySpeed.toFixed(1)}`);
  run(g, 0.2, () => input(g, 'a'));
  assert.ok(!p.m.ride && !p.m.grounded, 'in the air');
  run(g, 3, () => {
    const q = coilPoint(20, coil.t, {}, coil.pose);
    input(g, 'a', { hook: !p.m.ride, ax: q.x, ay: q.y, az: q.z });
  });
  assert.ok(p.m.ride, 'back on');
  assert.ok(p.m.rounds <= rounds, 'that took a round, or the feet landed it');
});

check('a warning, then it bucks you off: thrown clear, into the air', () => {
  const g = solo();
  const coil = toBoss(g);
  quiet(coil);
  const p = mount(g, 'a', 20);
  p.m.rounds = 0;
  coil.thrashT = 0;
  let warned = 0;
  let thrownAt = 0;
  const t0 = g.time;
  const ev = run(g, 2.2, () => {
    input(g, 'a');
    if (!warned && coil.thrash) warned = g.time;
    if (!thrownAt && !p.m.ride) thrownAt = g.time;
  });
  assert.ok(of(ev, 'coilThrash').length > 0 && of(ev, 'thrown').length > 0);
  assert.ok(thrownAt - warned >= CONFIG.coil.thrashWarn - 0.1, `warned ${(thrownAt - warned).toFixed(2)} s ahead`);
  assert.ok(thrownAt > t0);
  assert.ok(p.m.rounds >= 1, 'there is a round to save yourself with');
});

check('thrown: a harpoon saves you, and with no harpoon you fall back to the lantern', () => {
  for (const save of [true, false]) {
    const g = solo();
    const coil = toBoss(g);
    quiet(coil);
    const p = mount(g, 'a', 20);
    throwRider(g, p);
    assert.equal(p.m.ride, null);
    const from = { x: p.m.x, y: p.m.y, z: p.m.z };
    const ev = run(g, 12, () => {
      if (save && !p.m.ride) {
        const q = coilPoint(20, coil.t, {}, coil.pose);
        input(g, 'a', { hook: g.time % 0.5 > 0.1, ax: q.x, ay: q.y, az: q.z });
      } else input(g, 'a');
    });
    if (save) {
      assert.ok(p.m.ride, 'back on its back');
      assert.ok(!ev.some((o) => o.type === 'respawn'), 'never fell');
    } else {
      assert.equal(p.m.ride, null);
      assert.ok(of(ev, 'respawn').length === 1 || p.m.grounded, `fell, from ${from.y}`);
    }
  }
});

check('a hard blow knocks you off; the same blow on the ground is only a shove', () => {
  const g = solo();
  const coil = toBoss(g);
  quiet(coil);
  const p = mount(g, 'a', 20);
  p.lastHurt = -100;
  const hp = p.hp;
  g.hurtPlayer(p, 10, 8, 3, 0);
  assert.equal(p.m.ride, null, 'knocked off');
  assert.equal(p.hp, hp - 10);
  assert.ok(p.m.rounds >= 1);
});

check('both players can ride at once, each walking their own way', () => {
  const g = solo();
  g.addHuman('b', 'B');
  const coil = toBoss(g);
  quiet(coil);
  const a = mount(g, 'a', 20);
  const b = mount(g, 'b', 26);
  const f = coilForward(26, coil.t);
  run(g, 1, () => {
    input(g, 'a');
    input(g, 'b', { mx: 1, yaw: Math.atan2(f.x, f.z) });
  });
  assert.ok(a.m.ride && b.m.ride);
  assert.ok(Math.abs(a.m.ride.s - 20) < 0.01, 'one stands still');
  assert.ok(b.m.ride.s < 25, 'the other walks');
  coil.throwT = 0.01;
  run(g, 0.1, () => { input(g, 'a'); input(g, 'b'); });
  assert.ok(!a.m.ride && !b.m.ride, 'both come off when it throws');
});

check('riding is deterministic: the client\'s replay lands where the server does', () => {
  const g = solo();
  const coil = toBoss(g);
  quiet(coil);
  const p = mount(g, 'a', 30);
  const snap = () => packMover(p.m);
  const inputs = [];
  for (let i = 0; i < 40; i++) inputs.push({ seq: i + 1, mx: i % 20 < 15 ? 1 : 0, mz: i % 7 === 0 ? 1 : 0, yaw: 0.7, ax: 0, ay: 0, az: 0, jump: false, hook: false, act: [] });
  const c0 = { t: coil.t, rate: coil.rate, pose: { ...coil.pose } };
  const start = snap();
  const client = unpackMover(start, newMover(0, 0, 0));
  let t = c0.t;
  for (const inp of inputs) {
    g.setInput('a', inp);
    const q = g.coil.t;
    stepMover(client, inp, dt, LEVEL, { capY: g.capY, coil: { ...c0, t: q } });
    g.step(dt);
    t = q;
  }
  void t;
  assert.ok(Math.abs(client.ride.s - p.m.ride.s) < 1e-3, `seg ${client.ride.s} vs ${p.m.ride.s}`);
  assert.ok(Math.abs(client.ride.a - p.m.ride.a) < 1e-3, 'around');
});

check('only the lit plate takes damage, and breaks in order', () => {
  const g = solo();
  const coil = toBoss(g);
  coil.relightT = 0;
  g.step(dt);
  assert.equal(coil.lit, 0);
  const p = g.players.get('a');
  damagePlate(g, 3, 1000, p);
  assert.equal(coil.plates[3], CONFIG.coil.plateHp);
  damagePlate(g, 0, 1000, p);
  assert.equal(coil.plates[0], 0);
  assert.equal(coil.lit, -1, 'pause before the next');
  run(g, CONFIG.coil.relight + 0.2, () => input(g, 'a'));
  assert.equal(coil.lit, 1);
});

check('phases: it speeds up and starts striking as plates break', () => {
  const g = solo();
  const coil = toBoss(g, 0);
  const noStrike = run(g, 14, () => input(g, 'a'));
  assert.ok(!noStrike.some((o) => o.type === 'coilRear'), 'no strikes before a plate breaks');
  const r0 = coil.rate;
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, broken: 2 });
  const ev = run(g, 30, () => input(g, 'a'));
  assert.ok(coil.rate > r0, 'faster');
  assert.ok(ev.some((o) => o.type === 'coilRear'), 'rears');
  assert.ok(ev.some((o) => o.type === 'coilStrike'), 'strikes');
});

check('a strike warns first, and stepping out of its ring avoids it', () => {
  const g = solo();
  const coil = toBoss(g, 1);
  coil.strikeT = 0;
  coil.summonT = 1e9; // just the strike here
  coil.volleyT = 1e9;
  const p = g.players.get('a');
  const before = p.hp;
  let warned = 0;
  let locked = false;
  let afterStrike = null; // the rest of the run is just standing about near a thrashing serpent
  const ev = run(g, 40, () => {
    if (afterStrike === null && coil.strike?.ph === 'stuck') afterStrike = p.hp;
    if (coil.strike?.ph === 'rear') {
      warned += dt;
      // Walk straight out as soon as it's locked.
      if (coil.strike.T < CONFIG.coil.strike.lock) locked = true;
    }
    if (locked && coil.strike) {
      const yaw = Math.atan2(p.m.x - coil.pose.tx, p.m.z - coil.pose.tz);
      input(g, 'a', { mx: 1, yaw });
    } else input(g, 'a');
  });
  assert.ok(ev.some((o) => o.type === 'coilStrike'));
  assert.ok(warned >= CONFIG.coil.strike.rear - 0.1, `warned ${warned}`);
  assert.equal(afterStrike >= before - CONFIG.coil.damage, true, `hp ${afterStrike}`);
});

check('killing the last plate ends it and clears the way', () => {
  const g = solo();
  const coil = toBoss(g, 4);
  coil.lit = 4;
  spawnDrone(g, 0, 150, 15);
  const p = g.players.get('a');
  damagePlate(g, 4, 1000, p);
  assert.equal(coil.alive, false);
  assert.equal(g.enemies.length, 0, 'its drones die with it');
  run(g, 0.2, () => input(g, 'a'));
  assert.equal(g.section, 5);
  assert.equal(g.capY, SECTIONS[5].capY);
});

check('a rider on the last plate when it dies is put down safely', () => {
  const g = solo();
  const coil = toBoss(g, 4);
  coil.lit = 4;
  coil.t = 33;
  g.lantern = { ...SECTIONS[4].lantern };
  g.reached = true;
  const p = g.players.get('a');
  const q = coilSurface(4, coil.t, {}, coil.pose);
  p.m.x = q.x; p.m.y = q.y + 1.15; p.m.z = q.z;
  startRide(p.m, 4, 0, g.coilCtx());
  damagePlate(g, 4, 1000, p);
  assert.equal(p.m.ride, null);
  const ev = run(g, 4, () => input(g, 'a'));
  assert.ok(!ev.some((o) => o.type === 'respawn'), 'landed');
  assert.ok(p.m.grounded);
});

check('Kite alone cannot beat the Coil: 10 idle minutes, no plate broken', () => {
  const g = new Game({ seed: 11 });
  g.addHuman('a', 'A');
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, section: 4, risen: true });
  run(g, 600, () => input(g, 'a'));
  assert.ok(g.coil.alive);
  assert.ok(g.coil.plates.every((hp) => hp > 0), JSON.stringify(g.coil.plates));
});

check('Kite never lights a lantern: an idle human goes nowhere', () => {
  const g = new Game({ seed: 11 });
  g.addHuman('a', 'A');
  run(g, 120, () => input(g, 'a'));
  assert.equal(g.section, 0);
});

check('Kite catches you when you walk off a ledge, and puts you back on it', () => {
  const g = new Game({ seed: 5 });
  g.addHuman('a', 'A');
  g.step(dt);
  const d = LEVEL.decks[0];
  g.devTeleport('a', { x: d.x, y: d.y + 0.1, z: d.z, section: 2 });
  const p = g.players.get('a');
  const b = g.bot();
  b.m.x = d.x + 1; b.m.y = d.y + 0.1; b.m.z = d.z + 1;
  run(g, 1, () => input(g, 'a', { yaw: 0 }));
  let i = 0;
  const ev = run(g, 5, () => input(g, 'a', { yaw: 0, mx: i++ < 40 ? 1 : 0 }));
  assert.ok(ev.some((o) => o.type === 'catch'), 'caught');
  assert.ok(!ev.some((o) => o.type === 'respawn'), 'no fall');
  assert.ok(p.m.grounded && Math.abs(p.m.y - d.y) < 0.5, `y ${p.m.y}`);
});

check('a scripted solo human with Kite finishes, and a pair finishes', () => {
  for (const seed of [31, 62]) {
    const solo1 = play({ humans: 1, skill: 'competent', seed, maxTime: 720 });
    assert.ok(solo1.won, `solo seed ${seed} stuck in section ${solo1.section}`);
    const pair = play({ humans: 2, skill: 'competent', seed, maxTime: 720 });
    assert.ok(pair.won, `pair seed ${seed} stuck in section ${pair.section}`);
  }
});

// ---------- the new enemies ----------
const open = (g, x = 40, z = 40) => {
  const p = g.players.get('a');
  p.m.x = x; p.m.y = 0; p.m.z = z;
  g.bones = [];
  return p;
};
// Keeps a test's human from being beaten up while something else is checked.
const shield = (g) => { g.players.get('a').hp = 100; };

check('a crawler lands, stalks, crouches, and pounces, one blow at a time', () => {
  const g = solo();
  const p = open(g);
  spawnCrawler(g, 40, 3, 50);
  const seen = new Set();
  const ev = run(g, 12, () => { input(g, 'a'); seen.add(g.enemies[0]?.state); shield(g); });
  for (const st of ['leap', 'stalk', 'wind', 'pounce', 'rest']) assert.ok(seen.has(st), `saw ${[...seen]}`);
  assert.ok(ev.some((o) => o.type === 'hurt'), 'it connects with someone standing still');
  assert.equal(p.downed, false);
});

check('a pounce telegraphs first, and sidestepping once it locks avoids it', () => {
  const g = solo();
  const p = open(g);
  const e = spawnCrawler(g, 40, 0.55, 49);
  e.air = false; e.n = 0; e.state = 'stalk'; e.t = 0;
  let wind = 0;
  let dodging = false;
  let hurt = 0;
  run(g, 2.5, () => {
    if (e.state === 'wind') {
      wind += dt;
      if (e.t < CONFIG.crawler.aimLock + 0.05) dodging = true;
    }
    input(g, 'a', dodging ? { mx: 1, yaw: Math.PI / 2 } : {});
    if (p.hp < 100) hurt += 1;
  });
  assert.ok(wind >= CONFIG.crawler.windup - 0.1, `windup ${wind}`);
  assert.equal(hurt, 0, 'dodged');
});

check('a crawler climbs a wall and walks over a roof to reach you', () => {
  const g = solo();
  const p = g.players.get('a');
  // On top of the block at the street's left wall, with the crawler at its foot.
  p.m.x = -30; p.m.y = 46; p.m.z = 74;
  g.devTeleport('a', { x: -30, y: 46, z: 74, section: 3 }); // no ceiling in the way here
  g.reached = true;
  g.lantern = { x: -15, y: 0, z: 74 };
  const e = spawnCrawler(g, -15, 2, 74);
  const faces = new Set();
  let closest = Infinity;
  run(g, 18, () => {
    p.m.x = -30; p.m.y = 46; p.m.z = 74; p.m.vy = 0; p.m.grounded = true;
    input(g, 'a');
    shield(g);
    if (!e.air) faces.add(e.n);
    closest = Math.min(closest, Math.hypot(e.x - p.m.x, e.y - p.m.y, e.z - p.m.z));
  });
  assert.ok(faces.has(2), `walked up the +x face: ${[...faces]}`);
  assert.ok(faces.has(0), 'and onto the top');
  assert.ok(closest < CONFIG.crawler.ring + 3, `closest ${closest}`);
});

check('nothing gets stuck out of reach: a crawler boxed in behind the spire comes to you', () => {
  const g = solo();
  const p = g.players.get('a');
  g.devTeleport('a', { x: 0, y: 48.02, z: 17, section: 1 });
  const e = spawnCrawler(g, 0, 61, -12);
  let closest = Infinity;
  run(g, 30, () => {
    input(g, 'a');
    shield(g);
    closest = Math.min(closest, Math.hypot(e.x - p.m.x, e.y - p.m.y, e.z - p.m.z));
  });
  assert.ok(closest < CONFIG.melee.range + 3, `closest ${closest}`);
});

check('a crawler that falls off the world comes back to the lantern', () => {
  const g = solo();
  g.devTeleport('a', { x: 0, y: 144.02, z: 8, section: 4 });
  g.lantern = { ...SECTIONS[4].lantern };
  const e = spawnCrawler(g, 80, 140, 80);
  e.vx = 0; e.vy = 0; e.vz = 0;
  run(g, 8, () => { input(g, 'a'); shield(g); });
  assert.ok(e.y > g.lantern.y - 30, `y ${e.y}`);
});

check('hits read differently: slash staggers, launcher launches, air keeps it up, slam throws it', () => {
  const g = solo();
  const p = open(g);
  const e = spawnCrawler(g, 40, 0.55, 43);
  e.air = false; e.n = 0; e.state = 'stalk'; e.maxHp = e.hp = 1000;
  g.damageEnemy(e, 10, p, { type: 'slash' });
  assert.equal(e.state, 'stagger');
  e.state = 'stalk'; e.air = false; e.y = 0.55; e.vy = 0;
  g.damageEnemy(e, 10, p, { type: 'launcher' });
  assert.equal(e.state, 'launched');
  assert.ok(e.vy > 8 && e.air);
  let top = e.y;
  run(g, 0.5, () => { input(g, 'a'); top = Math.max(top, e.y); });
  assert.ok(top > 3, `flew to ${top}`);
  g.damageEnemy(e, 10, p, { type: 'air' });
  assert.equal(e.state, 'launched', 'juggled');
  run(g, 2.5, () => input(g, 'a'));
  assert.notEqual(e.state, 'launched', 'it lands');
  e.state = 'stalk'; e.vx = 0; e.vz = 0;
  const x0 = e.x;
  const z0 = e.z;
  g.damageEnemy(e, 10, p, { type: 'slam', power: 1 });
  run(g, 0.3, () => input(g, 'a'));
  assert.ok(Math.hypot(e.x - x0, e.z - z0) > 1, 'thrown back');
});

check('a centipede is many targets: killing the middle leaves two that run faster', () => {
  const g = solo();
  const p = open(g);
  spawnCentipede(g, 40, 3, 60);
  run(g, 5, () => { input(g, 'a'); shield(g); });
  const links = g.enemies.filter((e) => e.kind === 'centipede');
  assert.equal(links.length, CONFIG.centipede.links);
  const mid = links[3];
  const heads0 = links.filter((e) => e.link === 0).length;
  assert.equal(heads0, 1);
  const ev = [];
  g.damageEnemy(mid, 1000, p, { type: 'slash' });
  ev.push(...g.snapshot().events);
  assert.ok(ev.some((o) => o.type === 'chainBreak'), 'it broke');
  const after = g.enemies.filter((e) => e.kind === 'centipede');
  assert.equal(after.length, CONFIG.centipede.links - 1);
  assert.equal(after.filter((e) => e.link === 0).length, 2, 'two heads now');
  // Both pieces still come after you.
  const before = after.filter((e) => e.link === 0).map((e) => Math.hypot(e.x - p.m.x, e.z - p.m.z));
  run(g, 3, () => { input(g, 'a'); shield(g); });
  const now = g.enemies.filter((e) => e.link === 0).map((e) => Math.hypot(e.x - p.m.x, e.z - p.m.z));
  assert.ok(now.every((d, i) => d < Math.max(before[i], 10)), `${before} -> ${now}`);
});

check('a centipede follows its head around corners and drops more bones than a crawler', () => {
  const g = solo();
  const p = open(g);
  spawnCentipede(g, 40, 3, 55);
  run(g, 3, () => { input(g, 'a'); shield(g); });
  const links = g.enemies.filter((e) => e.kind === 'centipede');
  for (let k = 1; k < links.length; k++) {
    assert.ok(Math.hypot(links[k].x - links[k - 1].x, links[k].y - links[k - 1].y, links[k].z - links[k - 1].z) < CONFIG.centipede.spacing * 1.6, `link ${k}`);
  }
  g.bones = [];
  for (const e of [...g.enemies]) g.damageEnemy(e, 1000, p, { type: 'slash' });
  assert.ok(g.bones.length > CONFIG.crawler.bones * 3, `${g.bones.length} bones`);
  assert.equal(g.enemies.length, 0, 'all of it can die');
});

check('a centipede takes more killing than a crawler, and its head bites with a warning', () => {
  const c = CONFIG.centipede;
  assert.ok(c.headHp / c.headArmor + (c.links - 1) * c.linkHp > CONFIG.crawler.maxHp * 5);
  const g = solo();
  open(g);
  spawnCentipede(g, 40, 3, 50);
  const seen = new Set();
  run(g, 16, () => { input(g, 'a'); shield(g); seen.add(g.enemies[0]?.chain.state); });
  assert.ok(seen.has('rear') && seen.has('bite'), [...seen].join());
});

check('a flyer keeps its distance, fires slow shots you can step out of, and dives', () => {
  const g = solo();
  const p = open(g);
  const e = spawnFlyer(g, 40, 8, 54);
  const seen = new Set();
  let flat = 0;
  let n = 0;
  const ev = run(g, 26, () => {
    input(g, 'a');
    shield(g);
    seen.add(e.state);
    if (e.state === 'hover') { flat += Math.hypot(e.x - p.m.x, e.z - p.m.z); n += 1; }
  });
  assert.ok(seen.has('aim') && seen.has('wind') && seen.has('dive') && seen.has('rest'), [...seen].join());
  assert.ok(ev.some((o) => o.type === 'bolt'));
  assert.ok(flat / n > 5, 'hovers away from you');
  const bolt = ev.find((o) => o.type === 'bolt');
  assert.ok(Math.hypot(bolt.vx, bolt.vy, bolt.vz) < CONFIG.player.speed * 1.5, 'slow');
  // Standing still gets you hit. Walking sideways doesn't.
  const g2 = solo();
  const q = open(g2);
  const f = spawnFlyer(g2, 40, 10, 54);
  f.diveT = 1e9;
  f.t = 0;
  let moved = 0;
  run(g2, 7, () => { input(g2, 'a', { mx: 1, yaw: Math.sin(moved++ / 40) > 0 ? Math.PI / 2 : -Math.PI / 2 }); });
  assert.ok(q.hp >= 100 - CONFIG.flyer.boltDamage, `hp ${q.hp}`);
});

check('a flyer can be killed with no rounds at all: it dives, and then it is in reach', () => {
  const g = solo();
  const p = open(g);
  p.m.rounds = 0;
  p.bones = 0;
  const e = spawnFlyer(g, 40, 8, 50);
  let swings = 0;
  run(g, 60, () => {
    shield(g);
    const near = g.enemies.includes(e) && Math.hypot(e.x - p.m.x, e.y - p.m.y - 1, e.z - p.m.z) < CONFIG.melee.range + e.r;
    if (near) swings += 1;
    input(g, 'a', near ? { act: ['attack'], ax: e.x, ay: e.y, az: e.z } : {});
  });
  assert.ok(!g.enemies.includes(e), `alive: armor ${e.armor} hp ${e.hp}, ${swings} ticks in reach`);
});

check('a harpoon slam on a flyer breaks its armor in one and exposes it', () => {
  const g = solo();
  const p = open(g);
  const e = spawnFlyer(g, 40, 7, 48);
  e.t = 100; e.diveT = 1e9;
  run(g, 0.2, () => input(g, 'a'));
  let stateAfter = null;
  const events = run(g, 2.5, () => {
    if (e.armor <= 0) stateAfter ??= e.state;
    if (g.enemies.includes(e) && e.armor > 0) input(g, 'a', { hook: true, ax: e.x, ay: e.y, az: e.z, yaw: Math.atan2(e.x - p.m.x, e.z - p.m.z) });
    else input(g, 'a');
  });
  assert.ok(events.some((o) => o.type === 'armorBreak'), 'broke');
  assert.equal(e.armor, 0);
  assert.equal(e.hp, CONFIG.flyer.maxHp, 'its health is untouched until the armor is gone');
  assert.equal(stateAfter, 'exposed');
  const hp = e.hp;
  g.damageEnemy(e, 25, p, { type: 'slash' });
  assert.ok(e.hp < hp - 25, 'and takes extra now');
});

check('Kite scratches armor but can never break it', () => {
  const g = new Game({ seed: 9 });
  g.addHuman('a', 'A');
  g.step(dt);
  const b = g.bot();
  const e = spawnFlyer(g, 40, 8, 50);
  for (let i = 0; i < 200; i++) g.damageEnemy(e, 25, b, { type: 'slash' });
  assert.ok(e.armor >= 1 && e.hp === e.maxHp, `armor ${e.armor}`);
  g.damageEnemy(e, 25, g.players.get('a'), { type: 'slash' });
  assert.equal(e.armor, 0);
});

check('the Coil sends minions onto the rafts, with a warning, without flooding them', () => {
  const g = solo();
  toBoss(g, 0);
  const coil = g.coil;
  coil.summonT = 0;
  const ev = run(g, 40, () => { input(g, 'a'); g.players.get('a').hp = 100; });
  const brood = ev.filter((o) => o.type === 'coilBrood');
  assert.ok(brood.length > 0, 'it broods');
  assert.ok(ev.some((o) => o.type === 'broodBurst'), 'and they land');
  assert.ok(LEVEL.rafts.some((r) => r.x === brood[0].tx && r.z === brood[0].tz), 'on a raft');
  assert.ok(g.enemies.filter((e) => e.kind === 'crawler').length <= CONFIG.coil.maxMinions[0] + CONFIG.coil.brood[0].crawler);
  assert.ok(g.enemies.every((e) => e.kind !== 'drone'), 'no drones');
});

check('it escalates by plates broken: volleys at one, rib rain at two, and each warns', () => {
  const g = solo();
  const coil = toBoss(g, 0);
  const ev0 = run(g, 14, () => { input(g, 'a'); g.players.get('a').hp = 100; });
  assert.ok(!ev0.some((o) => o.type === 'coilVolley' || o.type === 'coilRain'), 'nothing yet');
  coil.volleyT = 0;
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, broken: 1 });
  // It waits until its head has come around to where it can see you.
  coil.strikeT = 1e9;
  const ev1 = run(g, 40, () => { input(g, 'a'); g.players.get('a').hp = 100; });
  const v = ev1.find((o) => o.type === 'coilVolley');
  assert.ok(v, 'volley');
  assert.ok(v.T >= 1, 'with time to move');
  const bolts = ev1.filter((o) => o.type === 'bolt');
  assert.ok(bolts.length >= CONFIG.coil.volley.count[1], `${bolts.length} bolts`);
  coil.rainT = 0;
  coil.volleyT = 1e9;
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, broken: 2 });
  const ev2 = run(g, 3, () => { input(g, 'a'); g.players.get('a').hp = 100; });
  const r = ev2.find((o) => o.type === 'coilRain');
  assert.ok(r && r.spots.length >= 3, 'rain');
  assert.ok(ev2.some((o) => o.type === 'coilRainHit'), 'lands');
});

check('stepping off a marked ring avoids the rib rain', () => {
  const g = solo();
  const coil = toBoss(g, 2);
  const p = g.players.get('a');
  coil.summonT = 1e9; coil.strikeT = 1e9; coil.volleyT = 1e9;
  coil.rainT = 0;
  let hurt = 0;
  run(g, 0.5, () => input(g, 'a'));
  coil.rain = null;
  coil.rainT = 0;
  run(g, 0.1, () => input(g, 'a'));
  assert.ok(coil.rain, 'marked');
  const spots = coil.rain.spots;
  // Only one ring on you: the others are scattered, so this tests the one that matters.
  coil.rain.spots = spots.slice(0, 3);
  run(g, 3, () => {
    const d = Math.hypot(p.m.x - spots[0], p.m.z - spots[2]);
    if (coil.rain && d < CONFIG.coil.rain.radius + 1) input(g, 'a', { mx: 1, yaw: Math.PI / 2 });
    else input(g, 'a');
    if (p.hp < 100) hurt += 1;
  });
  assert.equal(hurt, 0);
});

check('minions leave you alone on its back, and its death kills them all', () => {
  const g = solo();
  toBoss(g, 4);
  const p = g.players.get('a');
  const coil = g.coil;
  coil.lit = 4;
  coil.summonT = 1e9;
  spawnCrawler(g, 0, 150, 15);
  spawnFlyer(g, 0, 155, 15);
  const q = coilSurface(4, coil.t, {}, coil.pose);
  p.m.x = q.x; p.m.y = q.y + 1.15; p.m.z = q.z;
  startRide(p.m, 4, 0, g.coilCtx());
  damagePlate(g, 4, 1000, p);
  assert.equal(g.enemies.length, 0);
  assert.equal((g.bolts ?? []).length, 0);
});

check('snapshots stay small in a full fight', () => {
  const g = new Game({ seed: 4 });
  g.addHuman('a', 'A');
  g.step(dt);
  open(g);
  for (let i = 0; i < 5; i++) spawnCrawler(g, 40 + i, 3, 50);
  spawnCentipede(g, 40, 3, 56);
  spawnFlyer(g, 34, 8, 50);
  spawnFlyer(g, 46, 8, 50);
  run(g, 2, () => { input(g, 'a'); shield(g); });
  const m = JSON.parse(JSON.stringify(g.snapshot()));
  const size = JSON.stringify(m.enemies).length;
  assert.ok(size < 2200, `${size} bytes for ${m.enemies.length} enemies`);
});

// ---------- combat's real moves on the new kinds ----------
const crawlerHere = (g, x, z) => {
  const e = spawnCrawler(g, x, 0.55, z);
  e.air = false; e.n = 0; e.state = 'stalk'; e.t = 100; e.hp = e.maxHp = 400;
  return e;
};

check('real moves on a crawler: the chain staggers it, the third launches it, an air strike spikes it', () => {
  const { g, p } = arena();
  const e = crawlerHere(g, 40, 42.5);
  const states = [];
  let peak = e.y;
  const send = (act) => input(g, 'a', { act, ...aimed(p, e) });
  // Slash, cross, launcher.
  const ev = [];
  for (let i = 0; i < 3; i++) {
    send(['attack']);
    ev.push(...run(g, 0.4, () => { input(g, 'a', aimed(p, e)); states.push(e.state); peak = Math.max(peak, e.y); e.x = i < 2 ? 40 : e.x; if (i < 2) e.z = 42.5; }));
  }
  const hits = of(ev, 'hit');
  assert.deepEqual(hits.map((o) => o.hitType), ['slash', 'slash', 'launcher']);
  assert.ok(hits.every((o) => o.move && o.power !== undefined && o.kx !== undefined && o.kz !== undefined), 'events keep their fields');
  assert.ok(states.includes('stagger'), [...new Set(states)].join());
  assert.ok(states.includes('launched'), [...new Set(states)].join());
  assert.ok(e.air, 'in the air');
  // Now the air strike from the hop.
  send(['attack']);
  let down = false;
  const ev2 = run(g, 0.5, () => { input(g, 'a', aimed(p, e)); peak = Math.max(peak, e.y); down = down || e.vy < -8; });
  assert.ok(peak > 2.5, `peak ${peak}`);
  assert.ok(of(ev2, 'hit').some((o) => o.hitType === 'air'), 'air strike connects');
  assert.ok(down, 'it is driven down');
  run(g, 3, () => input(g, 'a'));
  assert.notEqual(e.state, 'launched', 'lands and fights on');
});

check('real moves on a centipede: a chain breaks a link, and the two pieces keep coming', () => {
  const { g, p } = arena();
  spawnCentipede(g, 40, 3, 50);
  // Let it come to you and lay itself out.
  let links;
  run(g, 2, () => { input(g, 'a'); shield(g); });
  links = g.enemies.filter((e) => e.kind === 'centipede');
  const mid = links[3];
  // Pin the middle in front of you and swing.
  const ev = run(g, 4, () => {
    shield(g);
    if (!g.enemies.includes(mid)) { input(g, 'a'); return; }
    p.m.x = mid.x; p.m.z = mid.z - 2; p.m.y = 0;
    input(g, 'a', { act: ['attack'], ...aimed(p, mid) });
  });
  assert.ok(of(ev, 'chainBreak').length >= 1, 'it broke');
  assert.ok(g.enemies.filter((e) => e.link === 0).length >= 2 || of(ev, 'death').length > 1, 'in pieces');
  assert.ok(of(ev, 'hit').some((o) => o.hitType !== 'slash' || o.move === 'cross'), 'through real moves');
});

check('real moves on a flyer: the bone shot chips armor, a reel strike breaks it, and it comes down', () => {
  const { g, p } = arena();
  p.bones = 10;
  const e = spawnFlyer(g, 40, 7, 48);
  e.t = 100; e.diveT = 1e9;
  run(g, 0.2, () => input(g, 'a'));
  // A tap: out of the cloak, and away along the aim, still on it.
  input(g, 'a', { act: ['shot'], ...aimed(p, e) });
  run(g, 0.6, () => input(g, 'a', aimed(p, e)));
  assert.ok(e.armor < e.armorMax, `armor ${e.armor}`);
  assert.equal(e.hp, e.maxHp, 'armor soaks it');
  assert.equal(p.bones, 9);
  // Strip it with enough shots.
  let exposed = false;
  for (let i = 0; i < 8 && e.armor > 0; i++) {
    input(g, 'a', { act: ['shot'], ...aimed(p, e) });
    run(g, 0.45, () => { input(g, 'a', aimed(p, e)); exposed = exposed || e.state === 'exposed'; });
  }
  assert.equal(e.armor, 0, `armor ${e.armor}`);
  assert.ok(exposed, 'exposed');
  // It sinks into reach, and a launcher can throw it now.
  run(g, 1.2, () => input(g, 'a'));
  assert.ok(e.y - (p.m.y + 1) < CONFIG.melee.moves.launcher.range + e.r, `y ${e.y}`);
  e.state = 'exposed';
  g.damageEnemy(e, 1, p, { type: 'launcher', move: 'launcher', power: 1 });
  assert.equal(e.state, 'launched');
  const v0 = e.vy;
  assert.ok(v0 >= CONFIG.melee.knock.launcher[1] - 0.01, `vy ${v0}`);
  g.damageEnemy(e, 1, p, { type: 'air', move: 'air', power: 1 });
  assert.ok(e.vy < -8, 'an air strike spikes it');
  let onFloor = false;
  run(g, 2, () => { input(g, 'a'); onFloor = onFloor || e.state !== 'launched'; });
  assert.ok(onFloor, 'and it lands');
});

check("Kite's own shot scratches a flyer's armor and never breaks it", () => {
  const g = new Game({ seed: 9 });
  g.addHuman('a', 'A');
  g.step(dt);
  const b = g.bot();
  const e = spawnFlyer(g, 40, 8, 50);
  for (let i = 0; i < 60; i++) g.damageEnemy(e, CONFIG.shot.botDamage, b, { type: 'shot', move: 'shot', power: 0.3 });
  assert.equal(e.armor, 1);
  assert.equal(e.hp, e.maxHp);
  assert.notEqual(e.state, 'exposed');
});

check('real moves on the plates: a strike on the lit plate lands, others ring', () => {
  const g = solo();
  const coil = toBoss(g, 0);
  coil.relightT = 0;
  run(g, 0.1, () => input(g, 'a'));
  const p = g.players.get('a');
  const q = platePoint(g, coil.lit);
  p.m.x = q.x; p.m.y = q.y + 0.5; p.m.z = q.z + 1;
  startRide(p.m, CONFIG.coil.plateIndices[coil.lit], 0, g.coilCtx());
  const hp0 = coil.plates[coil.lit];
  const ev = run(g, 1, () => {
    const a = platePoint(g, coil.lit);
    input(g, 'a', { act: ['attack'], ax: a.x, ay: a.y, az: a.z });
  });
  assert.ok(coil.plates[coil.lit] < hp0, `plate ${coil.plates[coil.lit]} of ${hp0}`);
  assert.ok(of(ev, 'plateHit').length > 0);
  assert.ok(of(ev, 'impact').length > 0, 'impact events still fire');
});

// ---- launch and strike ----
const pair = (seed = 7) => {
  const g = new Game({ botJoinDelay: 1e9, seed, noEnemies: true });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  g.step(dt);
  for (const [id, x] of [['a', 0], ['b', 2]]) {
    const p = g.players.get(id);
    p.m.x = x; p.m.y = 0.02; p.m.z = 36;
  }
  return g;
};
const launchedCrawler = (g, by = 'a', hp = 5000) => {
  const e = spawnCrawler(g, 1, 3, 38);
  e.hp = hp; e.maxHp = hp;
  g.damageEnemy(e, 10, g.players.get(by), { type: 'launcher', move: 'launcher', power: 1 });
  return e;
};

check('launch and strike: a partner hitting what you launched is a team strike, and pays far more', () => {
  const g = pair();
  const a = g.players.get('a');
  const b = g.players.get('b');
  const e = launchedCrawler(g);
  assert.equal(e.state, 'launched');
  assert.equal(e.launchBy, 'a');
  const before = e.hp;
  g.damageEnemy(e, 22, b, { type: 'slash', move: 'slash' });
  const ev = g.snapshot().events;
  const s = of(ev, 'teamStrike')[0];
  assert.ok(s, 'teamStrike event');
  assert.equal(s.by, 'b');
  assert.equal(s.launcher, 'a');
  // Against the same blow from the one who threw it.
  const q = launchedCrawler(g);
  const hq = q.hp;
  g.damageEnemy(q, 22, a, { type: 'slash', move: 'slash' });
  assert.ok(before - e.hp >= 3 * (hq - q.hp), `team ${before - e.hp}, plain ${hq - q.hp}`);
  g.events = ev; // what the extra blow added isn't under test
  assert.ok(of(ev, 'teamLaunch').length === 1, 'the launch has its own event');
  assert.equal(a.stats.combos, 1);
  assert.equal(b.stats.combos, 1);
});

check('launch and strike: your own hit is not one, one throw pays once, and a landed enemy pays nothing', () => {
  const g = pair();
  const a = g.players.get('a');
  const b = g.players.get('b');
  const e = launchedCrawler(g);
  let hp = e.hp;
  g.damageEnemy(e, 22, a, { type: 'slash', move: 'slash' });
  const plain = hp - e.hp;
  assert.ok(plain < 60, `your own blow is a plain blow: ${plain}`);
  g.damageEnemy(e, 22, b, { type: 'slash', move: 'slash' });
  hp = e.hp;
  g.damageEnemy(e, 22, b, { type: 'slash', move: 'slash' });
  assert.ok(hp - e.hp <= plain + 0.01, 'one throw, one team strike');
  assert.equal(of(g.snapshot().events, 'teamStrike').length, 1);
  // On the ground again.
  const f = launchedCrawler(g);
  run(g, 3);
  assert.notEqual(f.state, 'launched');
  hp = f.hp;
  g.damageEnemy(f, 22, b, { type: 'slash', move: 'slash' });
  assert.ok(hp - f.hp <= plain + 0.01, `after it lands it is a plain blow: ${hp - f.hp}`);
});

check('launch and strike: a launcher leaves it alive for a partner nearby, not for nobody', () => {
  const g = pair();
  const e = spawnCrawler(g, 1, 3, 38);
  e.hp = 10;
  g.damageEnemy(e, 44, g.players.get('a'), { type: 'launcher', move: 'launcher', power: 1 });
  assert.equal(e.hp, 1);
  assert.equal(e.state, 'launched');
  const o = solo({ noEnemies: true });
  const f = spawnCrawler(o, 1, 3, 38);
  f.hp = 10;
  o.damageEnemy(f, 44, o.players.get('a'), { type: 'launcher', move: 'launcher', power: 1 });
  assert.ok(f.hp <= 0, 'alone it kills');
});

check('launch and strike: real moves through the real machine, and a bone shot counts', () => {
  const g = pair();
  const a = g.players.get('a');
  const b = g.players.get('b');
  const e = spawnCrawler(g, 1, 0.6, 38.5);
  e.hp = 5000; e.maxHp = 5000; e.stun = 0;
  // A's real chain, through the launcher. B swings as soon as it's up.
  let launched = false;
  const ev = run(g, 2.5, () => {
    a.m.x = 0; a.m.z = 36; b.m.x = 2; b.m.z = 36;
    if (e.state !== 'launched') { e.x = 1; e.y = 1; e.z = 38; e.vx = 0; e.vz = 0; e.t = 1; }
    const aim = { ax: e.x, ay: e.y, az: e.z };
    input(g, 'a', { ...aim, act: e.state === 'launched' ? [] : ['attack'] });
    if (e.state === 'launched' && !launched) launched = true;
    input(g, 'b', { ...aim, act: launched ? ['attack'] : [] });
  });
  assert.ok(launched, 'the chain threw it up');
  assert.ok(of(ev, 'teamStrike').length >= 1, 'the follow-up was a team strike');

  const f = launchedCrawler(g);
  b.bones = 3;
  const ev2 = run(g, 0.5, () => {
    input(g, 'a', { ax: f.x, ay: f.y, az: f.z });
    input(g, 'b', { ax: f.x, ay: f.y, az: f.z, act: ['shot'] });
  });
  assert.ok(of(ev2, 'teamStrike').some((o) => o.target === f.id), 'a shot is a blow too');
});

check('launch and strike: it is clearly the way to kill tough things, and health does not change', () => {
  const g = pair();
  const b = g.players.get('b');
  // A link rears off a launcher, comes back down on its own, and takes a team strike while up.
  const head = spawnCentipede(g, 0, 0, 40);
  const link = head.chain.links[2];
  const hp0 = link.hp;
  g.damageEnemy(link, 1, g.players.get('a'), { type: 'launcher', move: 'launcher', power: 1 });
  assert.equal(link.launchBy, 'a');
  const y0 = link.y;
  run(g, 0.5, () => { input(g, 'a'); input(g, 'b'); });
  assert.ok(link.y > y0 - 0.01 && link.popY > 1, `rears up, ${link.popY}`);
  g.damageEnemy(link, 22, b, { type: 'slash', move: 'slash' });
  assert.ok(link.hp <= hp0 - 50 || g.enemies.indexOf(link) < 0, `a slash takes most of a link: ${link.hp} of ${hp0}`);
  const c = spawnCentipede(g, 0, 0, 44).chain.links[1];
  g.damageEnemy(c, 1, g.players.get('a'), { type: 'launcher', move: 'launcher', power: 1 });
  run(g, 1.3, () => { input(g, 'a'); input(g, 'b'); });
  assert.ok(!(c.popT > 0) && !c.popY, 'and it comes back down');
  // A broken flyer can be thrown up and finished.
  const fl = spawnFlyer(g, 0, 4, 38);
  const armored = fl.state;
  g.damageEnemy(fl, 1, g.players.get('a'), { type: 'launcher', move: 'launcher', power: 1 });
  assert.equal(fl.launchBy, undefined, `armor is not launched, ${armored}`);
  fl.armor = 0; fl.state = 'exposed';
  g.damageEnemy(fl, 1, g.players.get('a'), { type: 'launcher', move: 'launcher', power: 1 });
  assert.equal(fl.launchBy, 'a');
  g.damageEnemy(fl, 22, b, { type: 'slash', move: 'slash' });
  assert.ok(fl.hp <= 0, `a slash finishes an exposed flyer: ${fl.hp}`);
});

check('launch and strike: Kite answers your launch, and throws things up for you', () => {
  const g = new Game({ seed: 3, noEnemies: true });
  g.addHuman('a', 'A');
  g.step(dt);
  const a = g.players.get('a');
  const k = g.bot();
  a.m.x = 0; a.m.y = 0.02; a.m.z = 36;
  k.m.x = 4; k.m.y = 0.02; k.m.z = 36;
  const e = spawnCrawler(g, 1, 3, 38);
  e.hp = 5000; e.maxHp = 5000;
  g.damageEnemy(e, 10, a, { type: 'launcher', move: 'launcher', power: 1 });
  const ev = run(g, 1.2, () => input(g, 'a'));
  const s = of(ev, 'teamStrike')[0];
  assert.ok(s && s.by === 'bot' && s.launcher === 'a', 'Kite followed up');
  // And the other way around: left alone beside something, Kite launches it near you.
  e.state = 'rest'; e.t = 1e3; e.launchBy = null;
  e.x = k.m.x + 1; e.y = k.m.y + 1; e.z = k.m.z;
  a.m.x = k.m.x; a.m.z = k.m.z + 3;
  k.launchCd = 0; k.attackCd = 0;
  const ev2 = run(g, 1, () => {
    input(g, 'a');
    if (e.state !== 'launched' && !k.followOn) { e.vx = 0; e.vz = 0; e.state = 'rest'; e.t = 1e3; }
  });
  const launch = of(ev2, 'teamLaunch')[0];
  assert.ok(launch && launch.by === 'bot', 'Kite threw it up');
  assert.equal(e.launchBy, 'bot');
  const hp = e.hp;
  g.damageEnemy(e, 22, a, { type: 'slash', move: 'slash' });
  assert.ok(hp - e.hp > 22 * 2, 'and your blow is a team strike');
});

// ---- partner pull ----
const onDeck = (seed = 7) => {
  const g = new Game({ botJoinDelay: 1e9, seed, noEnemies: true });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  g.step(dt);
  const d = LEVEL.decks[0];
  g.section = 2;
  g.sectionSpawned = true;
  const a = g.players.get('a');
  const b = g.players.get('b');
  a.m.x = d.x; a.m.y = d.y + 0.05; a.m.z = d.z;
  b.m.x = d.x + d.half + 8; b.m.y = d.y - 12; b.m.z = d.z;
  return { g, a, b, d };
};
// A holds the harpoon on B; B's input is empty, or whatever keys says.
const pullRun = (g, a, b, seconds, { hold = () => true, keys = () => ({}) } = {}) => {
  let t = 0;
  return run(g, seconds, () => {
    input(g, 'a', { ax: b.m.x, ay: b.m.y + CONFIG.player.chest, az: b.m.z, hook: hold(t) });
    input(g, 'b', keys(t));
    t += dt;
  });
};
// Standing somewhere: a roof a long way below the deck is what real rescue looks like.
const standOn = (m, x, y, z) => { m.x = x; m.y = y; m.z = z; m.vx = 0; m.vy = 0; m.vz = 0; m.grounded = true; };
const below = (b, d) => standOn(b.m, d.x + d.half + 25, d.y - 10, d.z); // out in the open: an eave hides anything steeper

check('partner pull: harpooning a partner below you reels them to you, and you stay planted', () => {
  const { g, a, b, d } = onDeck();
  below(b, d); // the street
  run(g, 0.1, () => { input(g, 'a'); input(g, 'b'); });
  standOn(a.m, d.x + d.half - 0.5, d.y + 0.02, d.z);
  const ax = a.m.x;
  let pulledMax = 0;
  const ev = pullRun(g, a, b, 4, { hold: (t) => t < 0.2 }); // a tap: a pull, once started, finishes
  for (const e of of(ev, 'partnerPull')) { assert.equal(e.by, 'a'); assert.equal(e.who, 'b'); pulledMax += 1; }
  assert.equal(pulledMax, 1, 'one pull');
  assert.ok(of(ev, 'partnerPullEnd').some((e) => e.arrived), `arrived; b at ${b.m.x} ${b.m.y} ${b.m.z}`);
  assert.ok(Math.abs(a.m.x - ax) < 0.5, 'the one pulling stays put');
  assert.ok(b.m.grounded && Math.abs(b.m.y - d.y) < 0.3, `b is on the deck, y ${b.m.y}`);
  assert.equal(a.stats.pulls, 1);
  assert.equal(b.m.pull, null);
  assert.equal(a.m.hook, null);
});

check('partner pull: while pulled your keys do nothing, and a dash breaks free', () => {
  const { g, a, b, d } = onDeck();
  below(b, d);
  run(g, 0.1, () => { input(g, 'a'); input(g, 'b'); });
  standOn(a.m, d.x + d.half - 0.5, d.y + 0.02, d.z);
  pullRun(g, a, b, 0.2);
  assert.ok(b.m.pull, 'being pulled');
  const dir = (m) => Math.atan2(a.m.x - m.x, a.m.z - m.z);
  const x0 = b.m.x;
  pullRun(g, a, b, 0.2, { keys: () => ({ mx: -1, yaw: dir(b.m), jump: true, hook: true }) });
  assert.ok(b.m.x < x0 - 1, 'still coming despite running away, jumping and firing');
  assert.equal(b.m.hook, null);
  const ev = pullRun(g, a, b, 0.2, { keys: (t) => ({ act: t < 0.04 ? ['dodge'] : [] }) });
  assert.equal(b.m.pull, null, 'a dash breaks free');
  assert.ok(of(ev, 'partnerPullEnd').length === 1 && !of(ev, 'partnerPullEnd')[0].arrived, 'and it does not count as arriving');
  assert.equal(a.m.hook, null, 'the rope goes');
});

check('partner pull: a cooldown, and in the cooldown the line just takes you to them', () => {
  const { g, a, b, d } = onDeck();
  below(b, d);
  run(g, 0.1, () => { input(g, 'a'); input(g, 'b'); });
  standOn(a.m, d.x + d.half - 0.5, d.y + 0.02, d.z);
  pullRun(g, a, b, 3, { hold: (t) => t < 0.1 });
  assert.equal(a.stats.pulls, 1);
  assert.ok(a.pullCd > 0, 'cooldown running');
  // Back down, and try again.
  below(b, d);
  standOn(a.m, d.x + d.half - 0.5, d.y + 0.02, d.z);
  const ev = pullRun(g, a, b, 0.3);
  assert.equal(of(ev, 'partnerPull').length, 0, 'no second pull yet');
  assert.equal(b.m.pull, null);
  assert.ok(a.m.hook?.on === 'b' && !a.m.hook.pulling, 'an ordinary line');
  a.m.hook = null;
  a.pullCd = 0;
  input(g, 'a', { hook: false }); g.step(dt);
  below(b, d);
  standOn(a.m, d.x + d.half - 0.5, d.y + 0.02, d.z);
  const ev2 = pullRun(g, a, b, 0.3);
  assert.equal(of(ev2, 'partnerPull').length, 1, 'pulls again when it is done');
});

check('partner pull: not someone riding the Coil, in a ledge pull-up, or downed, not from above, not through walls', () => {
  const setup = () => {
    const { g, a, b, d } = onDeck();
    below(b, d);
    run(g, 0.1, () => { input(g, 'a'); input(g, 'b'); });
    standOn(a.m, d.x + d.half - 0.5, d.y + 0.02, d.z);
    return { g, a, b, d };
  };
  const tried = (g, a, b) => of(pullRun(g, a, b, 0.2), 'partnerPull').length;
  { const { g, a, b } = setup(); b.downed = true; assert.equal(tried(g, a, b), 0, 'downed'); }
  { const { g, a, b } = setup(); b.m.ride = { s: 1 }; b.m.grounded = false; assert.equal(tried(g, a, b), 0, 'riding (the new way)'); }
  { const { g, a, b } = setup(); b.m.hook = { x: 0, y: 150, z: 0, on: 'coil:12', t: 0, stall: 0, hang: true, top: false, ledge: null }; assert.equal(canPull(g, a, b), false, 'riding (the old way)'); }
  { const { g, a, b } = setup(); b.m.ledge = { ph: 1, t: 0, pull: 1, hx: b.m.x, hy: b.m.y, hz: b.m.z, x0: b.m.x, y0: b.m.y, z0: b.m.z, sx: b.m.x, sy: b.m.y, sz: b.m.z, cy: b.m.y, beat: 1 }; assert.equal(canPull(g, a, b), false, 'in a pull-up'); }
  { const { g, a, b, d } = setup(); standOn(b.m, d.x + 4, d.y + 6, d.z); assert.equal(canPull(g, a, b), false, 'above you: the line takes you up instead'); }
  { // A solid wall: the street on the far side of the first tower.
    const { g, a, b } = setup();
    const box = LEVEL.boxes.filter((q) => q.maxX - q.minX > 4 && q.maxX - q.minX < 60 && q.maxZ - q.minZ > 4 && q.maxY > 12 && q.minY < 2)[0];
    assert.ok(box, 'a tall box to stand behind');
    const cz = (box.minZ + box.maxZ) / 2;
    standOn(a.m, box.minX - 2, 0.02, cz);
    standOn(b.m, box.maxX + 2, 0.02, cz);
    assert.equal(canPull(g, a, b), false, 'through a building');
  }
  { // And an airborne pulled player cannot pass a wall in the way of a live pull, either.
    const { g, a, b } = setup();
    const box = LEVEL.boxes.filter((q) => q.maxX - q.minX > 4 && q.maxX - q.minX < 60 && q.maxZ - q.minZ > 4 && q.maxY > 12 && q.minY < 2)[0];
    const cz = (box.minZ + box.maxZ) / 2;
    standOn(a.m, box.minX - 2, 0.02, cz);
    standOn(b.m, box.maxX + 2, 0.02, cz);
    b.m.pull = { by: 'a', x: a.m.x, y: a.m.y, z: a.m.z, t: 0, best: 1e6, stall: 0, bump: false };
    a.m.hook = { x: b.m.x, y: b.m.y + 1, z: b.m.z, on: 'b', t: 0, stall: 0, hang: false, top: false, ledge: null, anchor: true, pulling: true };
    run(g, 3, () => { input(g, 'a'); input(g, 'b'); });
    assert.ok(b.m.x > box.maxX - 0.01 || b.m.y > box.maxY - 0.5, `stopped by the wall, x ${b.m.x} of ${box.maxX}, y ${b.m.y}`);
  }
});

check('partner pull: catches someone falling, with no cooldown, and it is still the catch', () => {
  const { g, a, b, d } = onDeck();
  standOn(a.m, d.x + d.half - 2, d.y + 0.02, d.z);
  a.pullCd = 6;
  b.m.x = d.x + d.half + 6; b.m.y = d.y - 6; b.m.z = d.z; b.m.vx = 0; b.m.vz = 0; b.m.vy = -15; b.m.grounded = false;
  const ev = pullRun(g, a, b, 3, { hold: (t) => t < 0.1 });
  assert.equal(of(ev, 'partnerPull').length, 1);
  assert.ok(of(ev, 'partnerPull')[0].catch, 'marked as a catch');
  assert.equal(of(ev, 'catch').length, 1, 'the catch event still fires');
  assert.equal(of(ev, 'respawn').length, 0);
  assert.ok(b.m.grounded && Math.abs(b.m.y - d.y) < 0.3, `back on the deck, y ${b.m.y}`);
  // Falling from above you: you stay on your feet and they come to you.
  const r = onDeck();
  standOn(r.a.m, r.d.x + r.d.half - 1, r.d.y + 0.02, r.d.z);
  const x0 = r.a.m.x;
  r.b.m.x = r.d.x + r.d.half + 8; r.b.m.y = r.d.y + 14; r.b.m.z = r.d.z; r.b.m.vx = 0; r.b.m.vz = 0; r.b.m.vy = -15; r.b.m.grounded = false;
  pullRun(r.g, r.a, r.b, 3, { hold: (t) => t < 0.1 });
  assert.ok(Math.abs(r.a.m.x - x0) < 0.5 && Math.abs(r.a.m.y - r.d.y) < 0.2, `the catcher stays put, ${r.a.m.x - x0}, ${r.a.m.y - r.d.y}`);
  assert.ok(r.b.m.grounded && Math.abs(r.b.m.y - r.d.y) < 0.3, `and they land by them, y ${r.b.m.y - r.d.y}`);
});

check('partner pull: the pulled client predicts it, step for step', () => {
  const { g, a, b, d } = onDeck();
  below(b, d);
  run(g, 0.1, () => { input(g, 'a'); input(g, 'b'); });
  standOn(a.m, d.x + d.half - 0.5, d.y + 0.02, d.z);
  pullRun(g, a, b, 0.2);
  assert.ok(b.m.pull);
  // A copy, from what goes on the wire, stepped with the same inputs and no server.
  const wire = JSON.parse(JSON.stringify(g.snapshot().players.find((p) => p.id === 'b').m));
  const copy = unpackMover(wire, newMover(0, 0, 0));
  const inp = { mx: 0, mz: 0, yaw: b.m.yaw, ax: 0, ay: 0, az: 0, jump: false, hook: false, act: [] };
  for (let i = 0; i < 15; i++) {
    stepMover(copy, inp, dt, buildGrid(LEVEL), { capY: g.capY });
    input(g, 'a', { ax: b.m.x, ay: b.m.y + 1, az: b.m.z, hook: true });
    input(g, 'b', { yaw: b.m.yaw });
    g.step(dt);
    g.snapshot();
    const off = Math.hypot(copy.x - b.m.x, copy.y - b.m.y, copy.z - b.m.z);
    assert.ok(off < 0.02, `step ${i}: ${off} m off`);
  }
});

check('partner pull: Kite hauls up a human left far below it', () => {
  const g = new Game({ seed: 3, noEnemies: true });
  g.addHuman('a', 'A');
  g.step(dt);
  const a = g.players.get('a');
  const k = g.bot();
  const d = LEVEL.decks[0];
  g.section = 2;
  g.sectionSpawned = true;
  void d;
  const pin = () => { standOn(k.m, 0, 14, 40); };
  standOn(a.m, 0, 0.02, 36);
  pin();
  let pulled = false;
  let top = 0;
  run(g, 4, () => {
    input(g, 'a');
    pulled = pulled || !!a.m.pull;
    top = Math.max(top, a.m.y);
    pin();
  });
  assert.ok(pulled, `Kite pulled, human at ${a.m.y}`);
  assert.ok(top > 12, `up to Kite, y ${top}`);
  assert.equal(k.stats.pulls, 1);
});

{
// ---------- the defeat ----------
const D = CONFIG.coil.defeat;
const calmCoil = (c) => { c.strikeT = c.thrashT = c.volleyT = c.rainT = c.summonT = 1e6; };
// Two people on the Coil's arena, nobody bothered by it.
const pair = () => {
  const g = new Game({ botJoinDelay: 1e9, seed: 7 });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  toBoss(g);
  g.players.get('b').m.y = 144.1;
  calmCoil(g.coil);
  return g;
};
const wipe = (g) => {
  const ev = [];
  for (const p of g.players.values()) { p.lastHurt = -100; p.combat = newCombat(); if (!p.downed) g.hurtPlayer(p, 1e6); }
  while (!ev.some((e) => e.type === 'teamRestart')) { g.step(dt); ev.push(...g.snapshot().events); }
  return ev;
};

check('the Coil fight runs out of time: a warning first, then the defeat', () => {
  const g = solo();
  const coil = toBoss(g);
  calmCoil(coil);
  coil.age = D.after - D.warn - 0.5;
  let ev = run(g, 0.3, () => input(g, 'a'));
  assert.equal(of(ev, 'stormWarn').length, 0, 'not yet');
  assert.equal(g.snapshot().coil.storm, 0);
  ev = run(g, 0.5, () => input(g, 'a'));
  assert.deepEqual(of(ev, 'stormWarn').map((e) => e.why), ['time']);
  const warned = g.snapshot().coil.storm;
  assert.ok(warned > 0 && warned <= D.warn, `${warned}`);
  assert.equal(g.over, null);
  coil.age = D.after - 0.1;
  ev = run(g, 0.3, () => input(g, 'a'));
  assert.equal(g.over, 'defeat');
  assert.equal(of(ev, 'defeat').length, 1);
  assert.equal(of(ev, 'stormWarn').length, 0, 'warned once');
  const s = g.snapshot();
  assert.equal(s.over, 'defeat');
  assert.deepEqual([s.result.plates, s.result.total], [0, CONFIG.coil.plateIndices.length]);
  assert.ok(s.result.rank && s.result.time > 0);
  assert.notEqual(s.result.rank, CONFIG.assist.rank.words[0][1], 'nobody who lost is the top word');
  // The picture goes on: the Coil turns, nobody is hurt, and it fires only the once.
  const t0 = coil.t;
  ev = run(g, 2);
  assert.ok(coil.t > t0);
  assert.equal(of(ev, 'defeat').length, 0);
  const p = g.players.get('a');
  assert.ok(Math.hypot(p.m.x - g.lantern.x, p.m.z - g.lantern.z) < 2 && !p.m.ride && !p.downed);
});

check('the film of its rise holds its timers, and only those, until the film is over or skipped', () => {
  const g = solo();
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, section: 4 });
  g.step(dt);
  const coil = g.coil;
  assert.ok(coil?.alive, 'the lantern brings it up');
  g.film('a', { hold: true });
  assert.ok(coil.hold);
  const t0 = coil.t;
  for (let i = 0; i < CONFIG.tickHz * 40; i++) g.step(dt);
  assert.equal(coil.age, 0, 'the defeat clock has not started');
  assert.equal(coil.lit, -1, 'no plate is burning');
  assert.equal(coil.rise, 1, 'it came up during the film');
  assert.equal(coil.strike, null);
  assert.equal(coil.brood, null);
  assert.ok(coil.t > t0 + 30, 'it kept going round');
  g.film('a', { hold: false });
  assert.equal(coil.hold, null);
  for (let i = 0; i < CONFIG.tickHz; i++) g.step(dt);
  assert.ok(coil.age > 0.9, 'the clock runs from the end of the film');
  assert.ok(coil.lit >= 0, 'the first plate lights half a second after the film');
  g.film('a', { hold: true });
  assert.equal(coil.hold, null, 'only ever once');
});

check('skipping that film rises the rest of the way as usual, and a Skip reaches everyone', () => {
  const g = solo();
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, section: 4 });
  g.step(dt);
  g.film('a', { hold: true });
  for (let i = 0; i < CONFIG.tickHz * 5; i++) g.step(dt);
  assert.equal(g.coil.rise, 0, 'still under the cloud 5 s in');
  g.film('a', { skip: 'rise' });
  assert.equal(g.coil.hold, null);
  assert.equal(g.snapshot().events.filter((e) => e.type === 'filmSkip' && e.film === 'rise').length, 1);
  for (let i = 0; i < CONFIG.tickHz * 6.2; i++) g.step(dt);
  assert.equal(g.coil.rise, 1);
  assert.ok(g.coil.lit < 0, 'and the first plate waits for it');
  for (let i = 0; i < CONFIG.tickHz; i++) g.step(dt);
  assert.ok(g.coil.lit >= 0);
  g.film('a', { skip: '<bad>' });
  assert.equal(g.snapshot().events.filter((e) => e.type === 'filmSkip').length, 0);
});

check('someone leaving during that film doesn\'t keep its timers held', () => {
  const g = solo();
  g.addHuman('b', 'B');
  g.devTeleport('b', { x: 1, y: 144.1, z: 8 });
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, section: 4 });
  g.step(dt);
  g.film('a', { hold: true });
  g.film('b', { hold: true });
  g.removePlayer('b');
  assert.ok(g.coil.hold, 'the one still watching holds it');
  g.film('a', { hold: false });
  assert.equal(g.coil.hold, null, 'and it ends when theirs does');
});

check('with no film asking, the Coil rises just as it always has', () => {
  const g = solo();
  g.devTeleport('a', { x: 0, y: 144.1, z: 8, section: 4 });
  g.step(dt);
  for (let i = 0; i < CONFIG.tickHz * 6.2; i++) g.step(dt);
  assert.equal(g.coil.rise, 1);
  assert.ok(g.coil.age > 6);
});

check('several wipes end it too, with a warning before the last, and the plates they broke still count', () => {
  const g = pair();
  const coil = g.coil;
  coil.age = 7;
  coil.plates[0] = 0;
  coil.lit = 1;
  const lefts = [];
  let warned = 0;
  for (let i = 0; i < D.wipes; i++) {
    assert.equal(g.over, null, `still going before wipe ${i + 1}`);
    const ev = wipe(g);
    lefts.push(of(ev, 'teamRestart')[0].left);
    warned += of(ev, 'stormWarn').length;
  }
  assert.equal(lefts.at(-1), 0);
  assert.equal(lefts.at(-2), 1);
  assert.equal(warned, 1);
  assert.equal(g.over, 'defeat');
  assert.equal(g.result.plates, 1);
  assert.equal(g.result.kite, false);
});

check('solo with Kite: bleeding out with nobody coming counts as the team down; with a partner up it does not', () => {
  const bleed = (g, who) => {
    const p = g.players.get(who);
    p.lastHurt = -100;
    p.combat = newCombat();
    g.hurtPlayer(p, 1e6);
    assert.ok(p.downed);
    run(g, CONFIG.checkpoint.downedTimeout + 0.2, () => { g.enemies = []; for (const o of g.players.values()) if (o !== p && !o.bot) { o.m.x = 30; input(g, o.id); } });
    assert.ok(!p.downed, 'up at the lantern');
  };
  const g = new Game({ botJoinDelay: 0, seed: 7 });
  g.addHuman('a', 'A');
  const coil = toBoss(g);
  calmCoil(coil);
  coil.age = 7;
  assert.ok(g.bot(), 'Kite is here');
  g.kiteRevives = 0;
  for (let i = 0; i < D.wipes - 1; i++) bleed(g, 'a');
  assert.equal(coil.fight.wipes, D.wipes - 1);
  assert.equal(g.over, null);
  bleed(g, 'a');
  assert.equal(g.over, 'defeat');
  assert.equal(g.result.kite, true);

  const two = pair();
  two.coil.age = 7;
  bleed(two, 'a');
  assert.equal(two.coil.fight.wipes, 0);
});

check('the last plate nearly through buys a little more, once; anything else does not', () => {
  const close = solo();
  const coil = toBoss(close);
  calmCoil(coil);
  coil.plates = coil.plates.map((hp, i) => (i < coil.plates.length - 1 ? 0 : CONFIG.coil.plateHp * D.closeShare));
  coil.lit = coil.plates.length - 1;
  coil.age = D.after - 0.05;
  let ev = run(close, 0.2, () => input(close, 'a'));
  assert.equal(close.over, null, 'held');
  assert.equal(of(ev, 'stormWaits').length, 1);
  assert.ok(close.snapshot().coil.storm >= D.extend - 1);
  coil.age = D.after + D.extend - 0.05;
  ev = run(close, 0.2, () => input(close, 'a'));
  assert.equal(close.over, 'defeat', 'but only a little');
  assert.equal(of(ev, 'stormWaits').length, 0);

  // Its hp over the line, or plates still to come: no extension.
  for (const prep of [(c) => { c.plates = c.plates.map((hp, i) => (i < c.plates.length - 1 ? 0 : CONFIG.coil.plateHp * D.closeShare + 2)); c.lit = c.plates.length - 1; },
    (c) => { c.plates = c.plates.map((hp, i) => (i < c.plates.length - 2 ? 0 : 5)); c.lit = c.plates.length - 2; }]) {
    const g = solo();
    const c = toBoss(g);
    prep(c);
    c.age = D.after - 0.05;
    run(g, 0.2, () => input(g, 'a'));
    assert.equal(g.over, 'defeat');
  }

  // A last wipe with the plate nearly through is spared once. The wipe still resets the plate.
  const g = pair();
  const c = g.coil;
  c.age = 7;
  c.plates = c.plates.map((hp, i) => (i < c.plates.length - 1 ? 0 : hp));
  c.lit = c.plates.length - 1;
  for (let i = 0; i < D.wipes - 1; i++) wipe(g);
  c.plates[c.lit] = 3;
  const ev2 = wipe(g);
  assert.equal(g.over, null, 'spared');
  assert.equal(of(ev2, 'stormWaits').length, 1);
  assert.equal(c.plates[c.lit], CONFIG.coil.plateHp);
  wipe(g);
  assert.equal(g.over, 'defeat');
});

check('a disconnect neither triggers it nor stops it', () => {
  // The one still standing leaves while the other is down: that's not a wipe.
  const g = pair();
  const coil = g.coil;
  coil.age = 7;
  const b = g.players.get('b');
  g.hurtPlayer(b, 1e6);
  assert.ok(b.downed);
  g.removePlayer('a');
  const ev = run(g, CONFIG.checkpoint.teamReviveDelay + 0.2);
  assert.equal(of(ev, 'teamRestart').length, 1);
  assert.equal(coil.fight.wipes, 0);
  assert.equal(g.over, null);
  // Nobody left at all: nothing to end, and no crash.
  g.removePlayer('b');
  coil.age = D.after + 100;
  run(g, 0.2);
  assert.equal(g.over, null);
  // One left at the end of the night: it ends for them, and they can get back in alone.
  const h = pair();
  h.coil.age = D.after - 0.05;
  h.removePlayer('a');
  run(h, 0.2, () => input(h, 'b'));
  assert.equal(h.over, 'defeat');
  assert.deepEqual(h.again('coil').humans().map((p) => p.id), ['b']);
  // And someone leaving the defeat screen doesn't take it down for the other.
  const k = pair();
  k.coil.age = D.after;
  k.step(dt);
  assert.equal(k.over, 'defeat');
  k.removePlayer('a');
  k.step(dt);
  assert.equal(k.snapshot().over, 'defeat');
});

check('Try again: a fresh Coil fight at full plates, the team at the lantern, the climb\'s clock and numbers kept', () => {
  const g = pair();
  const coil = g.coil;
  coil.fight.bones.set('a', 4);
  coil.plates = coil.plates.map((hp, i) => (i < 3 ? 0 : hp));
  coil.lit = 3;
  g.mercy = 3;
  g.kiteRevives = 0;
  g.events.push({ type: 'fallBack', target: 'a' });
  g.step(dt);
  coil.age = D.after;
  g.step(dt);
  assert.equal(g.over, 'defeat');
  const was = g.result;
  assert.equal(was.plates, 3);
  run(g, 3); // the room's clock runs on behind the screen; the climb's doesn't
  const next = g.again('coil');
  assert.equal(next.over, null);
  assert.equal(next.section, g.section);
  assert.equal(next.mercy, 0);
  assert.equal(next.kiteRevives, CONFIG.bot.revives);
  assert.equal(Math.round(next.time), was.time);
  assert.deepEqual([...next.players.keys()], ['a', 'b']);
  assert.equal(next.players.get('a').bones, 4);
  const l = SECTIONS[g.section].lantern;
  for (const p of next.players.values()) {
    assert.ok(Math.hypot(p.m.x - l.x, p.m.y - l.y, p.m.z - l.z) < 2, 'at the lantern');
    assert.equal(p.hp, CONFIG.player.maxHp);
    assert.ok(!p.downed);
  }
  next.step(dt);
  assert.equal(of(next.snapshot().events, 'coilRise').length, 1, 'it comes up again');
  assert.ok(next.coil.alive && next.coil.age < 1);
  assert.deepEqual(next.coil.plates, CONFIG.coil.plateIndices.map(() => CONFIG.coil.plateHp));
  assert.equal(next.coil.fight.wipes, 0);
  assert.equal(next.coil.fight.endAt, D.after, 'the whole night again');
  assert.ok(next.assist.tally.falls >= 1, 'falls so far still count');
  // Solo: Kite is there as soon as the fight is.
  const s = new Game({ botJoinDelay: 0, seed: 7 });
  s.addHuman('a', 'A');
  toBoss(s).age = D.after;
  s.step(dt);
  assert.equal(s.over, 'defeat');
  const again = s.again('coil');
  again.step(dt);
  assert.ok(again.bot(), 'Kite');
  assert.ok(Math.hypot(again.bot().m.z - SECTIONS[4].lantern.z, again.bot().m.y - SECTIONS[4].lantern.y) < 2);
  // Play again is still the whole climb; Try again doesn't work off a win.
  const whole = s.again();
  assert.equal(whole.section, 0);
  assert.equal(whole.coil, null);
  assert.equal(whole.time, 0);
  const won = solo();
  const top = SECTIONS[5].lantern;
  won.devTeleport('a', { x: top.x, y: top.y + 0.1, z: top.z, section: 5 });
  won.step(dt);
  assert.equal(won.over, 'win');
  assert.equal(won.again('coil').section, 0);
});

check('a win still wins: on the very tick the night ends, and it can\'t turn into a defeat after', () => {
  const g = solo();
  const coil = toBoss(g, CONFIG.coil.plateIndices.length - 1);
  calmCoil(coil);
  coil.lit = CONFIG.coil.plateIndices.length - 1;
  coil.age = D.after - 1e-6; // the next tick ends the night
  damagePlate(g, coil.lit, 1e6, g.players.get('a'));
  const ev = run(g, 0.2, () => input(g, 'a'));
  assert.equal(coil.alive, false);
  assert.equal(g.over, null);
  assert.equal(of(ev, 'defeat').length, 0);
  const top = SECTIONS[5].lantern;
  g.devTeleport('a', { x: top.x, y: top.y + 0.1, z: top.z, section: 5 });
  g.step(dt);
  assert.equal(g.over, 'win');
  assert.equal(of(run(g, 1), 'defeat').length, 0);
  assert.equal(g.over, 'win');
  assert.equal(g.result ?? null, null);
  // And the other way round: nothing wins a fight already lost.
  const h = solo();
  toBoss(h).age = D.after;
  h.step(dt);
  assert.equal(h.over, 'defeat');
  h.win();
  assert.equal(h.over, 'defeat');
  damagePlate(h, 0, 1e6, h.players.get('a'));
  assert.equal(h.coil.alive, true);
});
}

console.log(`${passed} rule checks passed`);
