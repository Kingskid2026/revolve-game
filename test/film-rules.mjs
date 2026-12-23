// The films between levels, as the server runs them (server/films.js, shared/films.js), against the
// real Game with no sockets and no browser. Then the whole climb, twice, by two scripted players: once
// together and once with one of them far behind, and every film plays for both.
//   node test/film-rules.mjs [--quick]
import assert from 'node:assert/strict';
import { CONFIG } from '../shared/config.js';
import { LEVEL } from '../shared/level.js';
import { FILMS, FILM_ORDER, FILM_WAIT, inZone } from '../shared/films.js';
import { coilPoint } from '../shared/coil.js';
import { Game } from '../server/game.js';
import { damagePlate, spawnDrone } from '../server/enemies.js';
import { Brain } from './lib/brain.mjs';

const dt = 1 / CONFIG.tickHz;
const QUICK = process.argv.includes('--quick');
let passed = 0;
let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${e.message}`);
  }
};
let seqs = {};
const input = (g, id, o = {}) => {
  const p = g.players.get(id);
  if (!p) return;
  seqs[id] = (seqs[id] ?? 0) + 1;
  g.setInput(id, { seq: seqs[id], mx: 0, mz: 0, yaw: p.m.yaw, ax: p.m.x, ay: p.m.y + 1, az: p.m.z + 20, jump: false, hook: false, act: [], ...o });
};
// Ticks, not the game's clock: a film stops that.
const ticks = (g, seconds, each) => {
  const events = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    each?.();
    g.step(dt);
    events.push(...g.snapshot().events);
  }
  return events;
};
const both = (g) => () => { input(g, 'a'); input(g, 'b'); };
const pair = (opts = {}) => {
  seqs = {};
  const g = new Game({ botJoinDelay: 1e9, seed: 11, films: true, ...opts });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  return g;
};
const put = (g, id, x, y, z) => g.devTeleport(id, { x, y, z });
const L = (i) => LEVEL.sections[i].lantern;
const D = LEVEL.decks.find((d) => d.name === 'D');
const snap = (g) => g.snapshot();

check('films are the server\'s only when the room asked: a room without them waits for nothing', () => {
  const g = pair({ films: false });
  put(g, 'b', 0, 0.1, 30);
  g.devTeleport('a', { x: L(4).x, y: L(4).y + 0.1, z: L(4).z, section: 4 });
  ticks(g, 0.5, both(g));
  assert.ok(g.coil, 'the Coil comes up at its lantern as it always has');
  assert.equal(snap(g).film, null);
});

check('the Eaves cleared, one of you up top and one below: the film waits, and the way on stays shut', () => {
  const g = pair({ noEnemies: true });
  put(g, 'b', 0, 36.1, 20); // a floor below, still climbing (any lower and the fall rule brings you up)
  g.devTeleport('a', { x: L(1).x + 1, y: L(1).y + 0.1, z: L(1).z, section: 1 });
  const ev = ticks(g, 1, both(g));
  assert.equal(g.section, 2, 'the Eaves cleared');
  assert.ok(ev.some((e) => e.type === 'filmWait' && e.film === 'graves'));
  const s = snap(g);
  assert.equal(s.film.id, 'graves');
  assert.equal(s.film.ph, 'wait');
  assert.deepEqual(s.film.here, [g.players.get('a').slot], 'who is there');
  assert.equal(s.capY, FILMS.graves.hold, 'the ceiling holds at the Eaves');
  ticks(g, 8, both(g));
  assert.equal(snap(g).film.ph, 'wait', 'still waiting for the partner, however long');
  // Nothing can hurt whoever's waiting.
  const a = g.players.get('a');
  const hp = a.hp;
  g.hurtPlayer(a, 40, 5, 5, 5);
  assert.equal(a.hp, hp, 'the one waiting can\'t be hurt');
  const b = g.players.get('b');
  g.hurtPlayer(b, 10);
  assert.ok(b.hp < 100, 'the one still climbing can');
  // The partner gets there: it plays.
  put(g, 'b', L(1).x - 1, L(1).y + 0.1, L(1).z);
  const ev2 = ticks(g, 0.2, both(g));
  assert.ok(ev2.some((e) => e.type === 'filmStart' && e.film === 'graves'), 'both there: it starts');
  assert.equal(snap(g).film.ph, 'play');
});

check('reeled into the zone on the harpoon, a climber is there but hasn\'t landed: on the line, hanging from it and falling, the film waits, and it starts as they land', () => {
  const g = pair({ noEnemies: true });
  const a = g.players.get('a');
  const b = g.players.get('b');
  const Z = FILMS.graves.zone;
  // b on the Eaves' floor by its lantern. a on the same floor, out at a corner: the floor is square and
  // the zone is round, so a is outside it. section: 1 with b at the lantern clears the Eaves on the
  // first tick (no enemies), so the film is already waiting.
  put(g, 'b', L(1).x - 1, L(1).y + 0.1, L(1).z);
  g.devTeleport('a', { x: 20, y: L(1).y + 0.1, z: 20, section: 1 });
  ticks(g, 0.5, both(g));
  assert.ok(a.m.grounded && b.m.grounded, 'both have landed on the floor');
  assert.ok(!inZone(Z, a.m), 'a, at the corner, is outside the zone');
  assert.deepEqual(snap(g).film.here, [b.slot], 'the film waits, with b there');
  // a fires at the tier's wall, 7 m up, and holds the button. The line lifts them off the floor and
  // reels them in across the zone's edge, and then they hang from it at the wall.
  const wall = LEVEL.boxes.find((o) => o.kind === 'body' && o.tier === 4);
  const aim = { ax: 6, ay: L(1).y + 7, az: wall.maxZ, hook: true };
  const seen = { line: 0, hang: 0 };
  for (let i = 0; i < 1.5 / dt; i++) {
    ticks(g, dt, () => { input(g, 'a', aim); input(g, 'b'); });
    if (!inZone(Z, a.m)) continue;
    assert.ok(a.m.hook && !a.m.grounded, `in the zone only on the line, at y ${a.m.y.toFixed(2)}`);
    const how = a.m.hook.hang ? 'hang' : 'line';
    seen[how] += 1;
    assert.equal(snap(g).film.ph, 'wait', `${how === 'hang' ? 'hanging' : 'reeled in'} ${(a.m.y - L(1).y).toFixed(1)} m off the floor: the film waits`);
    // There, so the game holds the level's words for the film, but not standing: it doesn't start yet.
    assert.deepEqual([...snap(g).film.here].sort(), [a.slot, b.slot].sort(), 'both count as there');
  }
  assert.ok(seen.line >= 5 && seen.hang >= 10, `reeled across the zone's edge, then hung there: ${seen.line} ticks on the line, ${seen.hang} hanging`);
  // a lets go and drops to the floor. It waits every tick they're in the air, and starts the tick they land.
  for (let i = 0; i < 3 / dt && !a.m.grounded; i++) {
    assert.equal(snap(g).film.ph, 'wait', `${(a.m.y - L(1).y).toFixed(1)} m up: the film waits`);
    ticks(g, dt, both(g));
  }
  assert.ok(a.m.grounded && inZone(Z, a.m), 'a lands on the floor, in the zone');
  assert.equal(snap(g).film.ph, 'play', 'both standing there: it starts');
});

check('the Coil\'s rise: a climber reeled in from a raft, then on the lip and pulling up, holds the film until they stand on its tier', () => {
  const g = pair({ noEnemies: true });
  const a = g.players.get('a');
  const b = g.players.get('b');
  const Z = FILMS.rise.zone;
  // b at the Coil's lantern. a on a raft below its tier, out past the zone.
  const raft = LEVEL.boxes.find((o) => o.kind === 'raft' && o.maxY < L(4).y);
  put(g, 'b', L(4).x - 1, L(4).y + 0.1, L(4).z);
  g.devTeleport('a', { x: (raft.minX + raft.maxX) / 2, y: raft.maxY + 0.1, z: (raft.minZ + raft.maxZ) / 2, section: 4 });
  ticks(g, 0.5, both(g));
  assert.ok(a.m.grounded && !inZone(Z, a.m), 'a stands on the raft, outside the zone');
  assert.deepEqual(snap(g).film.here, [b.slot], 'the film waits, with b there');
  // a fires at the lip of the Coil's tier on the raft's side and holds on: the line drags them off the
  // raft and across the zone's edge, they grab the lip, hang a beat and pull up onto the roof.
  const aim = { ax: 4, ay: L(4).y - 0.5, az: 12, hook: true };
  const seen = { line: 0, lip: 0 };
  for (let i = 0; i < 4 / dt && !(a.m.grounded && inZone(Z, a.m)); i++) {
    ticks(g, dt, () => { input(g, 'a', aim); input(g, 'b'); });
    if (!inZone(Z, a.m) || a.m.grounded) continue;
    assert.ok(a.m.hook || a.m.ledge, `in the zone only on the line or the lip, at y ${a.m.y.toFixed(2)}`);
    seen[a.m.hook ? 'line' : 'lip'] += 1;
    assert.equal(snap(g).film.ph, 'wait', `${a.m.hook ? 'on the line' : 'on the lip'}, in the zone: the film waits`);
  }
  assert.ok(seen.line >= 1 && seen.lip >= 10, `${seen.line} ticks on the line in the zone, ${seen.lip} on the lip`);
  assert.ok(a.m.grounded && inZone(Z, a.m) && a.m.y > raft.maxY, 'a stands on the Coil\'s tier');
  assert.equal(snap(g).film.ph, 'play', 'both standing there: it starts');
});

check('reaching the Coil\'s lantern in the air, its words are already held for the film: they aren\'t said twice', () => {
  const g = pair();
  put(g, 'b', L(3).x, L(3).y + 0.1, L(3).z);
  g.devTeleport('a', { x: L(4).x + 1, y: L(4).y + 8, z: L(4).z, section: 4 });
  let seen = false;
  for (let i = 0; i < 3 / dt && !seen; i++) {
    input(g, 'a'); input(g, 'b');
    g.step(dt);
    const s = g.snapshot();
    if (!s.events.some((e) => e.type === 'lantern' && e.section === 4)) continue;
    seen = true;
    assert.equal(g.players.get('a').m.grounded, false, 'a is still in the air');
    // The clients hold the level's words while someone is there (scenes.js): the film says these itself.
    assert.ok(s.film?.ph === 'wait' && s.film.here.length > 0, `the lantern's words reach the clients before they hold them: ${JSON.stringify(s.film)}`);
  }
  assert.ok(seen, 'the lantern was reached');
});

check('while it plays everything holds still: enemies, players, clocks, and nobody is hurt', () => {
  const g = pair({ noEnemies: true });
  put(g, 'b', L(1).x - 1, L(1).y + 0.1, L(1).z);
  g.devTeleport('a', { x: L(1).x + 1, y: L(1).y + 0.1, z: L(1).z, section: 1 });
  ticks(g, 0.3, both(g));
  assert.equal(snap(g).film.ph, 'play');
  // Something left over from the fight, a few metres away.
  spawnDrone(g, L(1).x, L(1).y + 3, L(1).z + 4);
  const e = g.enemies[0];
  const at = { x: e.x, y: e.y, z: e.z };
  const a = g.players.get('a');
  const pa = { x: a.m.x, y: a.m.y, z: a.m.z };
  const t0 = g.time;
  const s0 = a.seq;
  ticks(g, 5, () => input(g, 'a', { mx: 1, mz: 1, jump: true, act: ['attack'] }));
  assert.equal(g.time, t0, 'the run\'s clock waits');
  assert.ok(Math.hypot(e.x - at.x, e.y - at.y, e.z - at.z) < 1e-9, 'the enemy doesn\'t move');
  assert.ok(Math.hypot(a.m.x - pa.x, a.m.y - pa.y, a.m.z - pa.z) < 1e-9, 'keys move nobody');
  assert.ok(a.seq > s0 + 100, 'input is still taken, and acknowledged');
  g.hurtPlayer(a, 50);
  assert.equal(a.hp, 100, 'nobody is hurt');
  const f = snap(g).film;
  assert.ok(Math.abs(f.t - 5.3) < 0.1, `the film\'s clock runs: ${f.t}`);
  // Played out, and the game goes on.
  const ev = ticks(g, FILMS.graves.len, both(g));
  assert.ok(ev.some((x) => x.type === 'filmEnd' && x.film === 'graves' && x.why === 'end'));
  assert.equal(snap(g).film, null);
  assert.ok(snap(g).fdone.includes('graves'));
  assert.ok(g.time > t0, 'the clock runs again');
  assert.equal(g.capY, LEVEL.sections[2].capY, 'the way on is open');
  // Once a climb.
  ticks(g, 2, both(g));
  assert.equal(snap(g).film, null, 'it doesn\'t come again');
});

check('a film holds the cloak, the perfect dash\'s slow, the lantern-spirit and a hard landing still too', () => {
  const g = pair({ noEnemies: true });
  put(g, 'b', L(1).x - 1, L(1).y + 0.1, L(1).z);
  g.devTeleport('a', { x: L(1).x + 1, y: L(1).y + 0.1, z: L(1).z, section: 1 });
  ticks(g, 0.3, both(g));
  assert.equal(snap(g).film.ph, 'play');
  const C = CONFIG.cloak;
  const clock = () => g.tick / CONFIG.tickHz; // the cloak's clock, which a film doesn't stop
  spawnDrone(g, L(1).x, L(1).y + 3, L(1).z + 4);
  const e = g.enemies[0];
  // A monster dazed, broken open, slowed by a perfect dash, and with a crack about to mend.
  e.dazeT = 0.4; e.open = 1; e.slowT = 1.2; e.cracks = 1; e.crackAt = g.time - (C.crackHeal - 0.5);
  const a = g.players.get('a');
  const b = g.players.get('b');
  const k = a.cloak;
  // a's cloak: half its cloth, long since used, shut a moment, a press waiting for a blow, a blow
  // waiting for a press, a dash that would have been perfect. And a's just landed hard.
  k.cloth = 0.4; k.usedAt = g.time - 5;
  k.lockUntil = clock() + 0.4; k.armS = clock();
  k.pending.push({ amount: 12, kx: 0, ky: 0, kz: 0, src: { e, parry: true }, at: clock(), until: clock() + 0.3 });
  k.perfect = { until: clock() + 0.2, ids: new Set([e.id]) };
  a.m.lt = 0.8; a.landing = { back: false };
  // b's down, its spirit up.
  b.downed = true; b.hp = 0; b.downT = 1; b.spiritT = C.spirit.after + 0.5;
  const left = () => [k.lockUntil - clock(), k.armS - clock(), k.pending[0]?.at - clock(), k.pending[0]?.until - clock(), k.perfect.until - clock()];
  const look = () => ({ left: left(), cloth: k.cloth, daze: e.dazeT, open: e.open, slow: e.slowT, tk: e.tk, cracks: e.cracks, spirit: b.spiritT, downT: b.downT, lt: a.m.lt, hp: a.hp, sp: snap(g).players.find((x) => x.id === 'b').sp });
  const was = look();
  ticks(g, 4, both(g));
  assert.equal(snap(g).film?.ph, 'play', 'still playing');
  const now = look();
  for (const [i, v] of was.left.entries()) assert.ok(Math.abs(now.left[i] - v) < 1e-9, `the cloak's timer ${i} ran on: ${v} then ${now.left[i]}`);
  for (const key of ['cloth', 'daze', 'open', 'slow', 'tk', 'cracks', 'spirit', 'downT', 'lt', 'hp', 'sp']) assert.equal(now[key], was[key], `${key} moved under the film`);
  // Over: they all go on from where they were. The held blow still has its 0.3 s to wait.
  for (let i = 0; i < FILMS.graves.len / dt + 10 && g.films.now; i++) ticks(g, dt, both(g));
  assert.equal(g.films.now, null, 'the film is over');
  ticks(g, 0.15, both(g));
  assert.equal(k.pending.length, 1, 'the held blow didn\'t run out under the film');
  ticks(g, 0.3, both(g));
  assert.equal(k.pending.length, 0, 'and lands once its own wait is over');
  assert.ok(e.dazeT < was.daze && e.slowT < was.slow, 'the monster\'s clocks run again');
  assert.ok(a.m.lt < was.lt, 'and the landing\'s beat');
});

check('waiting at a level\'s start, the cloak can\'t hurt you either: no red ink through the guard, no cloth spent, no chip', () => {
  const g = pair({ noEnemies: true });
  put(g, 'b', 0, 36.1, 20);
  g.devTeleport('a', { x: L(1).x + 1, y: L(1).y + 0.1, z: L(1).z, section: 1 });
  ticks(g, 1, both(g));
  assert.equal(snap(g).film.ph, 'wait');
  const a = g.players.get('a');
  const k = a.cloak;
  ticks(g, 0.5, () => { input(g, 'a', { guard: true }); input(g, 'b'); });
  assert.ok(k.guard, 'the cloak is held up');
  const yaw = a.last.yaw ?? 0;
  const front = { x: a.m.x + Math.sin(yaw) * 2, y: a.m.y + 1, z: a.m.z + Math.cos(yaw) * 2 };
  const cloth = k.cloth;
  const hp = a.hp;
  g.hurtPlayer(a, 20, 3, 3, 3, { ...front, parry: true });
  g.hurtPlayer(a, 20, 3, 3, 3, { ...front, red: true });
  const ev = snap(g).events;
  assert.equal(k.cloth, cloth, 'no cloth spent on a blow');
  assert.ok(k.guard, 'red ink didn\'t break the guard');
  assert.equal(a.hp, hp, 'nothing got through');
  assert.equal(k.pending.length, 0, 'nothing held for later');
  assert.ok(!ev.some((x) => x.type === 'guarded' || x.type === 'guardBreak' || x.type === 'hurt'), ev.map((x) => x.type).join(' '));
  // A blow caught just before they stepped in, and a press late enough that it would take a chip.
  ticks(g, 0.3, both(g));
  k.lockUntil = -100;
  const t = g.tick / CONFIG.tickHz;
  k.pending.push({ amount: 30, kx: 0, ky: 0, kz: 0, src: { ...front, parry: true }, at: t - 0.15, until: t + 0.3 });
  const hp1 = a.hp;
  const ev2 = ticks(g, dt, () => { input(g, 'a', { act: ['block'] }); input(g, 'b'); });
  assert.ok(ev2.some((x) => x.type === 'deflect' && x.player === 'a' && x.late), 'a late deflect');
  assert.equal(a.hp, hp1, 'and no chip of it');
});

check('Skip, from either: over for both at once', () => {
  const g = pair({ noEnemies: true });
  put(g, 'b', L(1).x - 1, L(1).y + 0.1, L(1).z);
  g.devTeleport('a', { x: L(1).x + 1, y: L(1).y + 0.1, z: L(1).z, section: 1 });
  ticks(g, 0.5, both(g));
  g.film('b', { skip: 'graves' });
  const ev = ticks(g, dt, both(g));
  assert.ok(ev.some((x) => x.type === 'filmEnd' && x.why === 'skip'));
  assert.equal(snap(g).film, null);
  g.film('a', { skip: 'graves' });
  assert.equal(snap(g).film, null, 'a late second skip does nothing');
});

check('The Bell: its deck is where the Crossing\'s climbers wait, and Through the Clouds waits for it', () => {
  const g = pair();
  put(g, 'b', L(2).x + 1, L(2).y + 0.1, L(2).z); // on the Crossing's lantern, below the deck
  g.devTeleport('a', { x: D.x, y: D.y + 0.1, z: D.z, section: 3 });
  ticks(g, 2, both(g));
  const s = snap(g);
  assert.equal(s.film?.id, 'bell');
  assert.equal(s.film.ph, 'wait');
  assert.equal(s.capY, FILMS.bell.hold, 'nobody climbs past the deck');
  assert.equal(g.sectionSpawned, false, 'no wave');
  put(g, 'b', D.x + 2, D.y + 0.1, D.z + 1);
  ticks(g, 0.2, both(g));
  assert.equal(snap(g).film.ph, 'play');
});

check('a partner who leaves isn\'t waited for: the film plays for whoever\'s there', () => {
  const g = pair();
  put(g, 'b', 0, 0.1, 30);
  g.devTeleport('a', { x: D.x, y: D.y + 0.1, z: D.z, section: 3 });
  ticks(g, 1, both(g));
  assert.equal(snap(g).film.ph, 'wait');
  g.removePlayer('b');
  ticks(g, 0.2, () => input(g, 'a'));
  assert.equal(snap(g).film.ph, 'play');
});

check(`a partner who sends nothing for ${FILM_WAIT.awayGo} s (a hidden tab) stops being waited for`, () => {
  const g = pair();
  put(g, 'b', 0, 0.1, 30);
  g.devTeleport('a', { x: D.x, y: D.y + 0.1, z: D.z, section: 3 });
  ticks(g, FILM_WAIT.away + 1, () => input(g, 'a'));
  const s = snap(g);
  assert.equal(s.film.ph, 'wait', 'not yet');
  assert.deepEqual(s.film.away, [], 'away only counts once they\'re not waited for');
  assert.deepEqual(s.film.quiet, [g.players.get('b').slot], `silent for ${FILM_WAIT.away} s, the one waiting is told they're away`);
  ticks(g, FILM_WAIT.awayGo - FILM_WAIT.away, () => input(g, 'a'));
  assert.equal(snap(g).film.ph, 'play', 'then it plays');
});

check('The Coil\'s rise: nothing comes up until both are at its lantern, then it rises under the film, and fights after', () => {
  const g = pair();
  put(g, 'b', L(3).x, L(3).y + 0.1, L(3).z);
  g.devTeleport('a', { x: L(4).x + 1, y: L(4).y + 0.1, z: L(4).z, section: 4 });
  ticks(g, 2, both(g));
  assert.equal(g.coil, null, 'no Coil while one of you is still on the way');
  assert.equal(snap(g).film.ph, 'wait');
  put(g, 'b', L(4).x - 1, L(4).y + 0.1, L(4).z);
  const ev = ticks(g, 0.2, both(g));
  assert.ok(ev.some((x) => x.type === 'coilRise'), 'it comes up with the film');
  assert.ok(g.coil?.hold, 'held');
  ticks(g, FILMS.rise.len - 0.1, both(g));
  assert.equal(snap(g).film, null, 'over');
  assert.equal(g.coil.hold, null);
  assert.equal(g.coil.rise, 1, 'it\'s up as the film ends');
  ticks(g, 1, both(g));
  assert.ok(g.coil.lit >= 0, 'and the first plate lights a moment after');
});

check('The Coil\'s death: three seconds on the game\'s camera, then the film, paused, then the summit', () => {
  const g = pair();
  put(g, 'b', L(4).x - 1, L(4).y + 0.1, L(4).z);
  g.devTeleport('a', { x: L(4).x + 1, y: L(4).y + 0.1, z: L(4).z, section: 4 });
  ticks(g, FILMS.rise.len + 1, both(g));
  g.coil.plates = g.coil.plates.map((hp, i) => (i < g.coil.plates.length - 1 ? 0 : hp));
  g.coil.lit = g.coil.plates.length - 1;
  damagePlate(g, g.coil.lit, 1e6, g.players.get('a'));
  const ev = ticks(g, dt, both(g));
  assert.ok(ev.some((x) => x.type === 'coilDead'));
  const s = snap(g);
  assert.equal(s.film?.id, 'coil-death', 'it\'s in the same snapshot as the death');
  assert.equal(s.film.ph, 'lead');
  const t0 = g.time;
  ticks(g, FILMS['coil-death'].lead + 0.1, both(g));
  assert.ok(g.time > t0 + 2.9, 'the game ran under the lead');
  assert.equal(snap(g).film.ph, 'play');
  ticks(g, FILMS['coil-death'].len, both(g));
  assert.equal(snap(g).film, null);
});

// ---- the Coil's death, with someone in the air: its film mustn't freeze them there ----
const CD = FILMS['coil-death'];
// Standing on something, as server/films.js has it.
const standing = (m) => m.grounded && !m.hook && !m.ledge && !m.ride && !m.pull;
const hanging = (m) => Boolean(m.hook?.hang);
// Both at its lantern, the rise played, the fight on.
const risen = () => {
  const g = pair();
  put(g, 'b', L(4).x - 1, L(4).y + 0.1, L(4).z);
  g.devTeleport('a', { x: L(4).x + 1, y: L(4).y + 0.1, z: L(4).z, section: 4 });
  ticks(g, FILMS.rise.len + 1, both(g));
  return g;
};
// b breaks the last plate. Then a tick at a time until the film starts: when it did, and what a was
// doing as the lead ran out and as it started. each(t) sends the inputs, t seconds after the death.
const watchDeath = (g, each) => {
  g.coil.plates = g.coil.plates.map((hp, i) => (i < g.coil.plates.length - 1 ? 0 : hp));
  g.coil.lit = g.coil.plates.length - 1;
  damagePlate(g, g.coil.lit, 1e6, g.players.get('b'));
  const a = g.players.get('a');
  const look = () => ({ standing: standing(a.m), hanging: hanging(a.m), y: a.m.y, ph: g.films.now?.ph });
  const out = { at: null, atLead: null, start: null, thrown: false, landed: null };
  let t = 0;
  for (let i = 0; i < 12 / dt && out.at === null; i++) {
    t += dt;
    const ev = ticks(g, dt, () => each(t));
    if (ev.some((e) => e.type === 'thrown' && e.target === 'a')) out.thrown = true;
    if (t >= CD.lead && out.landed === null && standing(a.m)) out.landed = t;
    if (ev.some((e) => e.type === 'filmStart' && e.film === 'coil-death')) {
      out.at = t;
      out.start = look();
    }
    if (t >= CD.lead && !out.atLead) out.atLead = look();
  }
  return out;
};
// On the raft out on the tower's far side, a line fired at its wall: mid-height, so there's no lip to
// take, and the line hangs them there once it's in.
const reelAtTheKill = (g) => {
  const raft = LEVEL.rafts.find((o) => o.z < -20 && o.y > L(4).y);
  const wall = LEVEL.boxes.find((o) => o.kind === 'body' && o.tier === 12);
  const aim = { ax: -2, ay: L(4).y + 3.5, az: wall.minZ, hook: true };
  put(g, 'a', raft.x, raft.y + 0.1, raft.z);
  ticks(g, 0.3, both(g));
  ticks(g, 0.1, () => { input(g, 'a', aim); input(g, 'b'); });
  const m = g.players.get('a').m;
  assert.ok(m.hook && !m.hook.hang, `on the line, reeling in, as it dies: ${JSON.stringify(m.hook)}`);
  return aim;
};

check('The Coil\'s death, a rider out over the drop on a line to its back: carried to a raft, still flying as the lead runs out, and the film waits for the landing', () => {
  const g = risen();
  const a = g.players.get('a');
  // Thrown out past its body, as a convulsion throws you, and a line fired back onto it.
  const seg = 24;
  const back = () => coilPoint(seg, g.coil.t, {}, g.coil.pose);
  const q = back();
  const r = Math.hypot(q.x, q.z);
  put(g, 'a', (q.x / r) * (r + 26), q.y + 4, (q.z / r) * (r + 26));
  ticks(g, dt, () => { const p = back(); input(g, 'a', { ax: p.x, ay: p.y, az: p.z, hook: true }); input(g, 'b'); });
  assert.ok(a.m.hook?.on?.startsWith('coil:'), `a is on a line to the Coil: ${JSON.stringify(a.m.hook)}`);
  const w = watchDeath(g, () => { input(g, 'a'); input(g, 'b'); });
  assert.ok(w.thrown, 'it dies, and a is carried to a raft');
  assert.ok(!w.atLead.standing, `${CD.lead} s on, a is still flying, at y ${w.atLead.y.toFixed(1)}`);
  assert.ok(w.start?.standing, `a is standing as it starts: ${JSON.stringify(w.start)}, ${w.at?.toFixed(2)} s after the death`);
  assert.ok(LEVEL.rafts.some((o) => Math.abs(a.m.y - o.y) < 0.2), `on a raft: y ${a.m.y.toFixed(2)}`);
  assert.equal(w.at, w.landed, `it starts the tick they land, ${w.landed?.toFixed(2)} s after the death, not ${w.at?.toFixed(2)}`);
});

check('The Coil\'s death, a climber reeling in at the kill: on the line and then hanging from it past the lead, the film waits, and starts as they land', () => {
  const g = risen();
  const aim = reelAtTheKill(g);
  const go = CD.lead + 1.5; // they let go here, and drop to the floor under the wall
  const w = watchDeath(g, (t) => { input(g, 'a', t < go ? aim : {}); input(g, 'b'); });
  assert.ok(w.atLead.hanging, `${CD.lead} s on, a is hanging from the line: ${JSON.stringify(w.atLead)}`);
  assert.ok(w.start?.standing, `a is standing as it starts: ${JSON.stringify(w.start)}, ${w.at?.toFixed(2)} s after the death`);
  assert.ok(w.at > go && w.at === w.landed, `it starts the tick they land: let go at ${go} s, landed at ${w.landed?.toFixed(2)}, started at ${w.at?.toFixed(2)}`);
});

check(`The Coil's death, a climber who hangs on: nobody holds it for ever, it starts ${CD.lead} + ${CD.land} s after the death`, () => {
  const g = risen();
  const aim = reelAtTheKill(g);
  const w = watchDeath(g, () => { input(g, 'a', aim); input(g, 'b'); });
  assert.ok(w.atLead.hanging, `${CD.lead} s on, a is hanging from the line: ${JSON.stringify(w.atLead)}`);
  assert.ok(Math.abs(w.at - (CD.lead + CD.land)) < 1.5 * dt, `started ${w.at?.toFixed(2)} s after the death`);
  assert.ok(w.start.hanging, 'still hanging as it starts: the cap started it, not a landing');
});

check('The Coil\'s death: someone who climbs on to the top while it waits for the others doesn\'t win before it plays, and wins after', () => {
  const g = risen();
  const aim = reelAtTheKill(g);
  let there = false;
  const w = watchDeath(g, (t) => {
    if (!there && t >= CD.lead + 0.5) { there = true; put(g, 'b', L(5).x, L(5).y + 0.1, L(5).z); }
    input(g, 'a', aim); input(g, 'b');
  });
  assert.ok(there && w.at !== null && !g.over, `b at the summit's lantern, and the film starts ${w.at?.toFixed(2)} s after the death, the game ${g.over || 'on'}`);
  const ev = ticks(g, CD.len + 0.5, both(g));
  assert.ok(ev.some((e) => e.type === 'filmEnd' && e.film === 'coil-death' && e.why === 'end'), 'it plays to its end');
  assert.equal(g.over, 'win', 'then the win');
});

check('Try again: no rise, and the fight is as it was', () => {
  const g = pair();
  put(g, 'b', L(4).x - 1, L(4).y + 0.1, L(4).z);
  g.devTeleport('a', { x: L(4).x + 1, y: L(4).y + 0.1, z: L(4).z, section: 4 });
  ticks(g, FILMS.rise.len + 1, both(g));
  g.defeat();
  const next = g.again('coil');
  next.devTeleport('a', { x: L(4).x + 1, y: L(4).y + 0.1, z: L(4).z });
  next.devTeleport('b', { x: L(4).x - 1, y: L(4).y + 0.1, z: L(4).z });
  ticks(next, 0.5, both(next));
  assert.ok(next.coil, 'the Coil comes up at its lantern');
  assert.equal(snap(next).film, null, 'with no film');
  const fresh = g.again();
  assert.equal(fresh.films.done.size, 0, 'Play again is a new climb, films and all');
  assert.equal(fresh.films.on, true);
});

// ---- the whole climb, by two scripted players ----
function climb(seed, { lagB = 0, limit = 1500 } = {}) {
  seqs = {};
  const g = new Game({ seed, botJoinDelay: 1e9, films: true });
  g.addHuman('a', 'A');
  g.addHuman('b', 'B');
  const brains = { a: new Brain(), b: new Brain() };
  const prevHook = { a: false, b: false };
  const log = [];
  const started = {};
  let ticksN = 0;
  let maxWait = 0;
  let hurtWaiting = 0;
  let bFrom = lagB; // B stands still until then: after each film, again
  while (ticksN++ < limit * CONFIG.tickHz && !g.over) {
    const s = g.snapshot();
    for (const ev of s.events) {
      if (ev.type === 'filmStart') {
        const F = FILMS[ev.film];
        // Standing there: in the zone, on the ground, not on the line or a ledge. The Coil's death has no
        // zone: standing wherever they are.
        started[ev.film] = { at: g.time, here: g.humans().filter((p) => (!F.zone || inZone(F.zone, p.m)) && p.m.grounded && !p.m.hook && !p.m.ledge).length };
        log.push(`${g.time.toFixed(0)} start ${ev.film}`);
      }
      if (ev.type === 'filmWait') log.push(`${g.time.toFixed(0)} wait ${ev.film}`);
      if (ev.type === 'filmEnd') { log.push(`${g.time.toFixed(0)} end ${ev.film} (${ev.why})`); bFrom = g.time + lagB; }
      if (ev.type === 'hurt' && s.film?.ph === 'wait' && s.film.here.includes(g.players.get(ev.target)?.slot)) hurtWaiting += 1;
    }
    if (s.film?.ph === 'wait') maxWait = Math.max(maxWait, s.film.t);
    for (const id of ['a', 'b']) {
      const me = s.players.find((p) => p.id === id);
      // B stands still for a while at the start, and after every film: the one far behind.
      if (id === 'b' && g.time < bFrom) { input(g, id); continue; }
      const d = brains[id].decide(s, me, g.time);
      const aim = d.aim ?? { x: me.m.x + Math.sin(me.m.yaw) * 10, y: me.m.y + 1, z: me.m.z + Math.cos(me.m.yaw) * 10 };
      const yaw = d.face ? Math.atan2(d.face.x - me.m.x, d.face.z - me.m.z) : me.m.yaw;
      if (g.players.get(id).rescueOffer) g.players.get(id).wantRescue = true;
      let hook = d.hook;
      if (hook && prevHook[id] && !me.m.hook) hook = false;
      prevHook[id] = hook;
      input(g, id, { mx: d.dodge ? 0 : d.mx, mz: d.dodge ? 1 : 0, yaw, ax: aim.x, ay: aim.y, az: aim.z, jump: d.jump, hook, act: [...(d.attack ? ['attack'] : []), ...(d.reload ? ['reload'] : []), ...(d.dodge ? ['dodge'] : [])] });
    }
    g.step(dt);
  }
  return { g, log, started, maxWait, hurtWaiting };
}

for (const [what, lagB] of QUICK ? [['together', 0]] : [['together', 0], ['one of them 40 s behind at every level', 40]]) {
  check(`the whole climb, ${what}: every film plays, for both, once`, () => {
    const r = climb(4242, { lagB });
    console.log(`      ${r.log.join(' | ')}  (longest wait ${r.maxWait.toFixed(0)} s, won: ${r.g.over})`);
    assert.equal(r.g.over, 'win', `the climb ends in a win (section ${r.g.section})`);
    for (const id of FILM_ORDER) {
      assert.ok(r.started[id], `${id} played`);
      assert.equal(r.started[id].here, 2, `${id} began with both standing there`);
    }
    assert.deepEqual([...r.g.films.done].sort(), [...FILM_ORDER].sort());
    assert.equal(r.hurtWaiting, 0, 'nobody waiting was hurt');
    if (lagB) assert.ok(r.maxWait > 20, `someone really waited: ${r.maxWait.toFixed(0)} s`);
  });
}

console.log(`${passed}/${passed + failed} film rules`);
process.exit(failed ? 1 : 0);
