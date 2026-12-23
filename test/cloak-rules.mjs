// The cloak, the perfect dash and the lantern-spirit, checked against the real Game with no
// sockets and no browser: node test/cloak-rules.mjs
import assert from 'node:assert/strict';
import { CONFIG } from '../shared/config.js';
import { Game } from '../server/game.js';
import { spawnCentipede, spawnCrawler, spawnDrone } from '../server/enemies.js';

const dt = 1 / CONFIG.tickHz;
const C = CONFIG.cloak;
let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`PASS  ${name}`);
};
const solo = () => {
  const g = new Game({ botJoinDelay: 1e9, seed: 7, noEnemies: true });
  g.addHuman('a', 'A');
  const p = g.players.get('a');
  p.m.x = 0; p.m.y = 0.02; p.m.z = 66; p.m.yaw = Math.PI;
  return g;
};
const send = (g, id, o = {}) => {
  const p = g.players.get(id);
  g.setInput(id, { seq: (p.seq ?? 0) + 1 + p.queue.length, mx: 0, mz: 0, yaw: p.m.yaw, ax: p.m.x, ay: p.m.y + 1, az: p.m.z - 20, jump: false, hook: false, act: [], ...o });
};
// Every tick gets an input, as a real client sends them.
const run = (g, seconds, each) => {
  const events = [];
  const end = g.time + seconds - 1e-9;
  while (g.time < end) {
    for (const p of g.players.values()) if (!p.bot && p.queue.length === 0) send(g, p.id, each?.(p) ?? {});
    g.step(dt);
    events.push(...g.snapshot().events);
  }
  return events;
};
const tap = (g, id = 'a') => run(g, dt, (p) => (p.id === id ? { act: ['block'], guard: true } : {}));
// A drone right in front of you, held still: it only does what it's told.
const drone = (g, z = 64) => {
  spawnDrone(g, 0, 1.1, z);
  const e = g.enemies.at(-1);
  e.state = 'rest';
  e.t = 100;
  return e;
};
const lunge = (g, e) => g.hurtPlayer(g.players.get('a'), CONFIG.drone.damage, 0, 3, 5, { e, parry: true });

// Where a blow landed, on the cloak's clock: the moment it was held for a press.
const landedAt = (p) => p.cloak.pending.at(-1)?.at;
// One input that says the player's screen shows the snapshot from `behind` seconds ago.
const seenBehind = (g, behind) => ({ vt: g.tick - behind * CONFIG.tickHz + C.drawLag * CONFIG.tickHz });
// A real monster coming at you, with something done at a moment you choose. Returns what happened.
// lagTicks: each way. With screen, every input says which snapshot was on screen, as the client does.
const fight = (kind, seed, plan, { lagTicks = 0, screen = false } = {}) => {
  const g = new Game({ botJoinDelay: 1e9, seed, noEnemies: true });
  g.addHuman('a', 'A');
  const p = g.players.get('a');
  p.m.x = 0; p.m.y = 0.02; p.m.z = 66; p.m.yaw = Math.PI;
  if (kind === 'crawler') spawnCrawler(g, 0, 1, 58); else spawnDrone(g, 0, 2, 56);
  const e = g.enemies[0];
  const out = { glint: null, land: undefined, hurt: null, deflect: null, dodged: null, perfect: null };
  const flight = []; // inputs on their way: made lagTicks before they arrive
  for (let i = 0; i < 30 * 15; i++) {
    const W = kind === 'crawler' ? CONFIG.crawler : CONFIG.drone;
    if (e.state === 'wind' && out.glint === null && e.t <= W.aimLock + 1e-6) out.glint = g.tick / CONFIG.tickHz;
    // What the player does now, looking at the snapshot from lagTicks ago.
    flight.push({ due: g.tick + lagTicks, inp: { ...(plan(g, out, (g.tick - lagTicks) / CONFIG.tickHz) ?? {}), vt: screen ? g.tick - lagTicks : 0 } });
    if (p.queue.length === 0) send(g, 'a', flight[0].due <= g.tick ? flight.shift().inp : {});
    const n = p.cloak.pending.length;
    g.step(dt);
    if (out.land === undefined && p.cloak.pending.length > n) out.land = landedAt(p);
    for (const x of g.snapshot().events) {
      if (x.type === 'hurt' && x.target === 'a' && !x.chip) out.hurt ??= g.time;
      if (x.type === 'deflect') out.deflect ??= x;
      if (x.type === 'dodged') out.dodged ??= g.time;
      if (x.type === 'perfectDash') out.perfect ??= x;
    }
    if (out.hurt || out.deflect || out.dodged) break;
  }
  return out;
};
const at = (t) => (g) => Math.abs(g.time + dt - t) < dt / 2; // this input is read on the tick that ends at t

check('a tap just before a glint blow lands deflects it: no damage, a crack in its mask', () => {
  const g = solo();
  const p = g.players.get('a');
  const e = drone(g);
  run(g, 1.5);
  tap(g);
  run(g, C.early - 2 * dt);
  lunge(g, e);
  const ev = run(g, 0.5);
  assert.equal(p.hp, CONFIG.player.maxHp);
  const d = ev.find((x) => x.type === 'deflect');
  assert.ok(d && d.target === e.id && d.crack === 1 && !d.late, JSON.stringify(d));
  assert.ok(!ev.some((x) => x.type === 'hurt'));
});

check('a tap a little after it lands still deflects; later than clean takes a chip; later than late misses', () => {
  for (const [after, want] of [[dt, 'clean'], [C.clean + 0.04, 'chip'], [C.late + 0.1, 'hurt']]) {
    const g = solo();
    const p = g.players.get('a');
    const e = drone(g);
    run(g, 1);
    lunge(g, e);
    const before = run(g, after - dt);
    const ev = [...before, ...tap(g), ...run(g, 0.6)];
    const d = ev.find((x) => x.type === 'deflect');
    if (want === 'hurt') {
      assert.ok(!d, `${after}: should miss`);
      assert.ok(p.hp < CONFIG.player.maxHp - 5, `${after}: ${p.hp}`);
    } else {
      assert.ok(d, `${after}: no deflect`);
      assert.equal(Boolean(d.late), want === 'chip', `${after}: ${JSON.stringify(d)}`);
      const chip = Math.round(CONFIG.drone.damage * C.chip);
      assert.equal(p.hp, CONFIG.player.maxHp - (want === 'chip' ? chip : 0));
    }
  }
});

check('the first try counts: someone who never pressed V before, tapping as a real crawler lands, turns it away', () => {
  let clean = 0;
  const seeds = [2, 3, 5, 7, 11, 13];
  for (const seed of seeds) {
    const L = fight('crawler', seed, () => ({})).land;
    assert.ok(L !== undefined, `seed ${seed}: the crawler never landed`);
    const r = fight('crawler', seed, (g) => (at(L + dt)(g) ? { act: ['block'] } : {}));
    if (r.deflect && !r.deflect.late) clean += 1;
  }
  assert.equal(clean, seeds.length, `${clean} of ${seeds.length}`);
});

check('a press is judged by what the player saw: at 0, 120 and 220 ms of round trip, a tap as the drawn crawler lands is clean', () => {
  for (const rtt of [0, 0.12, 0.22]) {
    const lagTicks = Math.round((rtt / 2) * CONFIG.tickHz);
    let clean = 0;
    const seeds = [2, 3, 5, 7];
    for (const seed of seeds) {
      const L = fight('crawler', seed, () => ({}), { lagTicks, screen: true }).land;
      // On their screen the crawler is drawn drawLag behind the snapshot: it reaches them at L + drawLag.
      const r = fight('crawler', seed, (g, out, shown) => (Math.abs(shown - (L + C.drawLag)) < dt / 2 ? { act: ['block'] } : {}), { lagTicks, screen: true });
      if (r.deflect && !r.deflect.late) clean += 1;
    }
    assert.equal(clean, seeds.length, `rtt ${rtt * 1000} ms: ${clean} of ${seeds.length} clean`);
  }
});

check('a press can only claim so far back: a screen more than rewind behind is not believed', () => {
  const g = solo();
  const p = g.players.get('a');
  const e = drone(g);
  run(g, 1);
  lunge(g, e);
  run(g, 0.45);
  // Claims to have seen it a whole second ago, when it landed.
  run(g, dt, () => ({ act: ['block'], ...seenBehind(g, 0.45 + dt) }));
  run(g, 0.6);
  assert.ok(p.hp < CONFIG.player.maxHp, 'a press half a second late was believed');
});

check('hammering V from the glint deflects nothing: a press that misses shuts the cloak, and hammering keeps it shut', () => {
  for (const kind of ['crawler', 'drone']) {
    for (const react of [0.1, 0.18]) {
      let deflects = 0;
      for (let seed = 1; seed <= 8; seed++) {
        const r = fight(kind, seed, (g, out) => (out.glint !== null && g.time >= out.glint + react ? { act: ['block'] } : {}));
        if (r.deflect) deflects += 1;
      }
      assert.ok(deflects <= 1, `${kind}, hammering from ${react * 1000} ms after the glint: ${deflects} of 8 deflected`);
    }
  }
  // A miss shuts it for longer than the whole window: a second press inside that does nothing.
  const g = solo();
  const p = g.players.get('a');
  const e = drone(g);
  run(g, 1);
  tap(g); // too early
  const c0 = p.cloak.cloth;
  run(g, 0.3);
  lunge(g, e);
  const ev = [...tap(g), ...run(g, 0.6)];
  assert.ok(!ev.some((x) => x.type === 'deflect'), 'a second press inside the lockout counted');
  assert.ok(p.hp < CONFIG.player.maxHp);
  assert.ok(c0 <= 1 - C.tapCost + 1e-9, 'the miss kept its cloth cost');
});

check('a deflect opens the cloak again at once: a pack 0.3 s apart can be chained', () => {
  const g = solo();
  const p = g.players.get('a');
  const e1 = drone(g);
  const e2 = drone(g, 63.5);
  run(g, 1);
  lunge(g, e1);
  tap(g);
  run(g, 0.3 - dt);
  lunge(g, e2);
  const ev = [...tap(g), ...run(g, 0.6)];
  assert.ok(ev.some((x) => x.type === 'deflect' && x.target === e2.id), 'the second of the pack');
  assert.equal(p.hp, CONFIG.player.maxHp);
  assert.ok(p.cloak.cloth > 0.99, `deflects cost nothing: ${p.cloak.cloth}`);
});

check('enough deflects break the mask, and the next blade blow lands harder: once', () => {
  const g = solo();
  const p = g.players.get('a');
  const e = drone(g);
  e.hp = 1000;
  for (let i = 0; i < C.cracks.drone; i++) {
    run(g, 1.2);
    tap(g);
    lunge(g, e);
    e.state = 'rest'; e.t = 100;
  }
  assert.ok(e.open > 0 && e.cracks === C.cracks.drone);
  run(g, 0.1);
  assert.equal(e.tk, C.openRate, 'slowed right down while open');
  const hp0 = e.hp;
  g.damageEnemy(e, 20, p, { type: 'slash', move: 'slash' });
  assert.equal(Math.round(hp0 - e.hp), Math.round(20 * C.finisher));
  const hp1 = e.hp;
  g.damageEnemy(e, 20, p, { type: 'slash', move: 'slash' });
  assert.equal(Math.round(hp1 - e.hp), 20, 'only the one blow');
  assert.equal(e.cracks, 0);
});

check('deflecting alone never hurts a monster', () => {
  const g = solo();
  const e = drone(g);
  for (let i = 0; i < 6; i++) { run(g, 1.2); tap(g); lunge(g, e); e.state = 'rest'; e.t = 100; }
  assert.equal(e.hp, e.maxHp);
});

check('holding the cloak stiffens it: a glint blow from the front is caught, the cloth drains, then it tears', () => {
  const g = solo();
  const p = g.players.get('a');
  const e = drone(g);
  run(g, C.guard.after + 0.1, () => ({ guard: true }));
  assert.ok(p.cloak.guard);
  const c0 = p.cloak.cloth;
  const ev = [];
  g.hurtPlayer(p, 30, 0, 0, 0, { e, parry: true });
  ev.push(...run(g, 0.1, () => ({ guard: true })));
  assert.equal(p.hp, CONFIG.player.maxHp);
  assert.ok(ev.some((x) => x.type === 'guarded'));
  assert.ok(p.cloak.cloth < c0 - 30 * C.guard.hitCost * 0.9);
  run(g, 4, () => ({ guard: true }));
  assert.ok(!p.cloak.guard && p.cloak.torn, 'held too long, it gives out');
  // From behind, it doesn't help.
  const g2 = solo();
  const p2 = g2.players.get('a');
  spawnDrone(g2, 0, 1.1, 69);
  run(g2, C.guard.after + 0.1, () => ({ guard: true }));
  g2.hurtPlayer(p2, 30, 0, 0, 0, { e: g2.enemies[0], parry: true });
  run(g2, C.late + 0.1, () => ({ guard: true }));
  assert.ok(p2.hp < CONFIG.player.maxHp);
});

check('red ink goes through the cloak: the bite lands, and the guard breaks', () => {
  const g = solo();
  const p = g.players.get('a');
  spawnCentipede(g, 0, 1, 63, 3);
  const head = g.enemies[0];
  run(g, C.guard.after + 0.1, () => ({ guard: true }));
  g.hurtPlayer(p, 30, 0, 0, 0, { e: head, red: true });
  const ev = g.snapshot().events;
  assert.ok(p.hp < CONFIG.player.maxHp);
  assert.ok(ev.some((x) => x.type === 'guardBreak'));
  // And a tap doesn't deflect it either.
  const g2 = solo();
  const p2 = g2.players.get('a');
  spawnCentipede(g2, 0, 1, 63, 3);
  tap(g2);
  g2.hurtPlayer(p2, 30, 0, 0, 0, { e: g2.enemies[0], red: true });
  assert.ok(p2.hp < CONFIG.player.maxHp);
});

check('a flick dazes what is in front for a moment, not what is already coming, and not again straight away', () => {
  const g = solo();
  const e = drone(g, 64.2);
  const ev = tap(g);
  assert.ok(ev.some((x) => x.type === 'daze' && x.id === e.id));
  run(g, dt);
  assert.ok(e.tk < 0.2);
  run(g, C.flick.daze);
  assert.equal(e.tk, 1, 'it recovers quickly');
  run(g, 0.5);
  assert.ok(!tap(g).some((x) => x.type === 'daze'), 'not dazed again so soon');
  const g2 = solo();
  spawnCrawler(g2, 0, 1, 64.5);
  const c = g2.enemies[0];
  c.state = 'pounce';
  assert.ok(!tap(g2).some((x) => x.type === 'daze'), 'a pounce is for the deflect, not the flick');
});

check('a perfect dash slows only the monster that missed, and only for a while', () => {
  const g = new Game({ botJoinDelay: 1e9, seed: 7, noEnemies: true });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  const p = g.players.get('a');
  p.m.x = 0; p.m.y = 0.02; p.m.z = 66;
  g.players.get('b').m.x = 3;
  const e = drone(g);
  const other = drone(g, 58);
  run(g, 0.5);
  // Mid-lunge, a moment from reaching her.
  const D = CONFIG.drone;
  e.state = 'lunge'; e.hit = false; e.t = 1;
  e.x = 0; e.y = 1.02; e.z = 66 - D.hitRange - D.lungeSpeed * 0.05;
  const ev = run(g, dt, (q) => (q.id === 'a' ? { act: ['dodge'], mx: 1, mz: 0 } : {}));
  g.hurtPlayer(p, 11, 0, 0, 0, { e, parry: true });
  ev.push(...run(g, dt));
  assert.ok(ev.some((x) => x.type === 'perfectDash' && x.target === e.id));
  assert.equal(p.hp, CONFIG.player.maxHp);
  assert.equal(e.tk, C.slow.rate);
  assert.equal(other.tk, 1);
  assert.equal(g.snapshot().enemies.find((x) => x.id === e.id).sl, 1);
  run(g, C.slow.time);
  assert.equal(e.tk, 1);
});

check('an early dash that still gets clear is a dodge, not a perfect dash', () => {
  // By hand: a lunge still well off when the dash starts.
  const g = solo();
  const p = g.players.get('a');
  const e = drone(g);
  run(g, 1);
  const D = CONFIG.drone;
  e.state = 'lunge'; e.hit = false; e.t = 1;
  e.x = 0; e.y = 1.02; e.z = 66 - D.hitRange - D.lungeSpeed * 0.2;
  const ev = run(g, dt, () => ({ act: ['dodge'], mx: 1, mz: 0 }));
  ev.push(...run(g, 0.1));
  assert.ok(p.combat.invT > 0, 'still untouchable');
  g.hurtPlayer(p, 11, 0, 0, 0, { e, parry: true });
  ev.push(...run(g, dt));
  assert.ok(ev.some((x) => x.type === 'dodged') && !ev.some((x) => x.type === 'perfectDash'));
  assert.equal(e.tk, 1);
  // And against real crawlers and drones: of the dashes that get clear, the early ones are never perfect.
  for (const kind of ['crawler', 'drone']) {
    let early = 0;
    let late = 0;
    for (const seed of [2, 3, 5, 7, 11, 13]) {
      const L = fight(kind, seed, () => ({})).land;
      for (let off = 2 * dt; off <= 0.4; off += dt) {
        const r = fight(kind, seed, (q) => (at(L - off)(q) ? { act: ['dodge'], mx: 1, mz: 0 } : {}));
        if (!r.dodged) continue;
        if (off > C.slow.within + dt) { early += 1; assert.ok(!r.perfect, `${kind} seed ${seed}: a dash ${(off * 1000).toFixed(0)} ms early was perfect`); }
        else if (r.perfect) late += 1;
      }
    }
    assert.ok(early > 0, `${kind}: no early dash got clear, so nothing was checked`);
    assert.ok(late > 0, `${kind}: no last-moment dash was perfect`);
  }
});

check('a dash on the player\'s screen before the blow, reaching the server after it, still dodges it', () => {
  const g = solo();
  const p = g.players.get('a');
  const e = drone(g);
  run(g, 1, () => seenBehind(g, 0.2)); // a screen 0.2 s behind
  lunge(g, e);
  run(g, 0.1, () => seenBehind(g, 0.2));
  // Pressed when their screen showed it 0.05 s from landing.
  const ev = [...run(g, dt, () => ({ act: ['dodge'], mx: 1, mz: 0, ...seenBehind(g, 0.15 + dt) })), ...run(g, 0.5)];
  assert.ok(ev.some((x) => x.type === 'dodged'), 'not dodged');
  assert.ok(ev.some((x) => x.type === 'perfectDash' && x.target === e.id), 'not perfect');
  assert.equal(p.hp, CONFIG.player.maxHp);
});

check('a cracked mask mends if nobody keeps at it', () => {
  const g = solo();
  const e = drone(g);
  tap(g);
  lunge(g, e);
  assert.equal(e.cracks, 1);
  run(g, C.crackHeal + 0.5);
  assert.equal(e.cracks, 0);
});

check('a downed partner\'s lantern-spirit rises, and a flick near it brings them straight back; the slow revive still works', () => {
  const two = () => {
    const g = new Game({ botJoinDelay: 1e9, seed: 7, noEnemies: true });
    g.addHuman('a', 'A');
    g.addHuman('b', 'B');
    const a = g.players.get('a');
    const b = g.players.get('b');
    a.m.x = 0; a.m.y = 0.02; a.m.z = 66; a.m.yaw = Math.PI;
    b.m.x = 3; b.m.y = 0.02; b.m.z = 66;
    return { g, a, b };
  };
  const { g, b } = two();
  g.hurtPlayer(b, 1e4);
  run(g, 0.2);
  assert.ok(b.downed && !g.snapshot().players.find((x) => x.id === 'b').sp, 'not up yet');
  run(g, C.spirit.after + 0.3);
  assert.equal(g.snapshot().players.find((x) => x.id === 'b').sp, 1);
  const ev = tap(g, 'a');
  assert.ok(!b.downed, 'back up');
  assert.equal(b.hp, C.spirit.hp);
  assert.ok(ev.some((x) => x.type === 'spiritFlick' && x.by === 'a'));
  // A swing that doesn't reach it is just a swing: facing away, it does nothing.
  {
    const { g: g2, a: a2, b: b2 } = two();
    g2.hurtPlayer(b2, 1e4);
    run(g2, C.spirit.after + 0.3);
    run(g2, 0.6, (q) => (q.id === 'a' ? { act: ['attack'], ax: a2.m.x - 3, ay: 1, az: a2.m.z } : {}));
    assert.ok(b2.downed, 'a swing the other way brought them back');
    // One that covers it does.
    const s = { x: b2.m.x, y: b2.m.y + 0.6 + C.spirit.height, z: b2.m.z };
    run(g2, dt, (q) => (q.id === 'a' ? { act: ['attack'], ax: s.x, ay: s.y, az: s.z } : {}));
    run(g2, 0.5, (q) => (q.id === 'a' ? { ax: s.x, ay: s.y, az: s.z } : {}));
    assert.ok(!b2.downed, 'a blow that reaches the spirit brings them back');
  }
  // It settles after a while, and standing there still does it, slowly.
  {
    const { g: g3, a: a3, b: b3 } = two();
    a3.m.x = -1; // too far to revive by standing there, near enough to flick
    g3.hurtPlayer(b3, 1e4);
    run(g3, C.spirit.after + C.spirit.last + 0.1);
    assert.ok(b3.downed && !g3.snapshot().players.find((x) => x.id === 'b').sp, 'the spirit settles');
    tap(g3, 'a');
    assert.ok(b3.downed, 'a flick after it settles does nothing');
    a3.m.x = 1;
    run(g3, CONFIG.player.reviveTime + 0.3);
    assert.ok(!b3.downed, 'the slow revive');
  }
});

console.log(`${passed} cloak checks passed`);
