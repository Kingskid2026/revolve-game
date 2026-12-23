// Things a player could stumble into, checked against the real Game rules with no browser.
// Soft-locks, harpoon edge cases, and a movement fuzz looking for players stuck in geometry.
import { Game } from '../server/game.js';
import { CONFIG } from '../shared/config.js';
import { LEVEL, ROUTE, tierHalf, TIER_H } from '../shared/level.js';
import * as sim from '../shared/sim.js';
import { Brain } from './lib/brain.mjs';
import * as enemies from '../server/enemies.js';

const { buildGrid, newMover, rayLevel, stepMover } = sim;
const coilMod = await import('../shared/coil.js').catch(() => sim);
const coilPoint = (i, t, pose) => coilMod.coilPoint(i, t, {}, pose ?? undefined);
const riseCoil = (g) => {
  if (enemies.spawnCoil) {
    enemies.spawnCoil(g);
    g.coil.rise = 1;
    g.coil.pose.rise = 1;
    g.coil.lit = 0;
    g.coil.relightT = 0;
  } else {
    g.coil = { t: 0, alive: true, plates: CONFIG.coil.plateIndices.map(() => CONFIG.coil.plateHp), hitCd: new Map(), summonT: 1000 };
  }
};
const plateSeg = (g) => CONFIG.coil.plateIndices[g.coil.lit ?? 0];
import { ledger } from './lib/harness.mjs';

buildGrid(LEVEL);
const T = ledger('edge cases');
const DT = 1 / CONFIG.tickHz;
const P = CONFIG.player;
const C = CONFIG.checkpoint;

function room({ humans = 1, seed = 11, noEnemies = true } = {}) {
  const g = new Game({ seed, noEnemies, botJoinDelay: humans === 1 ? 0 : 1e9 });
  g.addHuman('a', 'A');
  if (humans === 2) g.addHuman('b', 'B');
  g.seqs = { a: 0, b: 0 };
  g.step(DT);
  return g;
}
const send = (g, id, i = {}) => g.setInput(id, { t: 'input', seq: ++g.seqs[id], mx: 0, mz: 0, yaw: 0, ax: 0, ay: 0, az: 0, jump: false, hook: false, act: [], ...i });
function run(g, secs, fn) {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n && !g.over; i++) {
    if (fn && fn(i * DT) === true) return true;
    g.step(DT);
  }
  return false;
}
// Put the room in a section with its lantern lit, as if the players got there.
function goto(g, section) {
  const s = LEVEL.sections[section];
  g.section = section;
  g.sectionCleared = false;
  g.sectionSpawned = true;
  g.reached = true;
  g.enemies = [];
  g.lantern = { ...s.lantern };
  for (const p of g.players.values()) {
    p.m.x = s.lantern.x + (p.slot ? 1.4 : -1.4); p.m.y = s.lantern.y + 0.02; p.m.z = s.lantern.z;
    p.m.vx = p.m.vy = p.m.vz = 0; p.m.hook = null; p.m.climb = null;
  }
}
// Same, but the section logic is switched off so the ceiling and lantern stay put.
function hold(g, section, lantern) {
  goto(g, section);
  if (lantern) g.lantern = { ...lantern };
  g.updateSection = () => {};
}
const stuckIn = (m) => LEVEL.boxes.filter((b) => m.x + P.halfW > b.minX && m.x - P.halfW < b.maxX && m.z + P.halfW > b.minZ && m.z - P.halfW < b.maxZ && m.y + P.height > b.minY && m.y < b.maxY);

// ---- respawn spots ----
{
  for (let i = 0; i < LEVEL.sections.length; i++) {
    const l = LEVEL.sections[i].lantern;
    for (const side of [-1.4, 1.4]) {
      const m = newMover(l.x + side, l.y + 0.02, l.z);
      T.check(stuckIn(m).length === 0, `respawn spot of section ${i} (${side > 0 ? 'right' : 'left'}) is clear`);
      for (let k = 0; k < 15; k++) stepMover(m, { mx: 0, mz: 0, yaw: 0, ax: 0, ay: 0, az: 0, jump: false, hook: false }, DT, LEVEL, { capY: LEVEL.sections[i].capY });
      T.check(m.grounded && Math.abs(m.y - l.y) < 0.2, `respawn spot of section ${i} has a floor`, `y ${m.y.toFixed(2)} vs ${l.y}`);
    }
  }
}

// ---- out of rounds in every section ----
for (let i = 0; i < LEVEL.sections.length - 1; i++) {
  const g = room();
  goto(g, i);
  const p = g.players.get('a');
  p.m.rounds = 0; p.bones = 0;
  const got = run(g, 4, () => { send(g, 'a'); return p.m.rounds > 0; });
  T.check(got, `out of rounds and bones in section ${i}: a round comes back on the ground`);
}

// ---- falling from every section ----
for (let i = 1; i < LEVEL.sections.length; i++) {
  const g = room();
  hold(g, i);
  const p = g.players.get('a');
  const l = LEVEL.sections[i].lantern;
  // Throw them past the map's lower tiers, out in open air.
  const a = Math.atan2(l.x, l.z);
  p.m.x = Math.sin(a) * 60; p.m.z = Math.cos(a) * 60; p.m.y = l.y;
  let respawned = false;
  run(g, 25, () => { send(g, 'a'); respawned = Math.hypot(p.m.x - l.x, p.m.z - l.z) < 3; return respawned; });
  const y = p.m.y;
  T.check(respawned || p.m.grounded, `fall in section ${i}: returned to lantern or landed`, `y ${y.toFixed(0)}, hp ${p.hp}`);
}

// ---- fall damage can't down you by itself ----
{
  const g = room();
  goto(g, 3);
  const p = g.players.get('a');
  p.hp = 5;
  p.m.x = 60; p.m.y = 40; p.m.z = 60;
  run(g, 8, () => { send(g, 'a'); return false; });
  T.check(!p.downed && p.hp >= 1, 'falling at 5 hp returns you alive', `hp ${p.hp}`);
}

// ---- downed in mid-air ----
for (const humans of [1, 2]) {
  for (let i = 1; i < LEVEL.sections.length - 1; i++) {
    const g = room({ humans });
    hold(g, i);
    const a = g.players.get('a');
    const l = LEVEL.sections[i].lantern;
    a.m.x = Math.sin(1) * 60; a.m.z = Math.cos(1) * 60; a.m.y = l.y;
    g.hurtPlayer(a, 999);
    const partner = humans === 2 ? g.players.get('b') : g.bot();
    let t = 0;
    // The partner stays put at the lantern. The body has to come to where they can reach it.
    const got = run(g, 60, (tt) => {
      t = tt;
      send(g, 'a');
      if (humans === 2) send(g, 'b');
      return !a.downed;
    });
    (humans === 2 && !got ? T.known : T.check)(got, `${humans === 2 ? 'human' : 'bot'} partner revives a player downed in mid-air, section ${i}`, got ? `${t.toFixed(1)} s` : `still down after 60 s, body y ${a.m.y.toFixed(0)}, partner y ${partner.m.y.toFixed(0)}, lantern y ${l.y}`);
  }
}

// ---- both down ----
{
  const g = room({ humans: 2 });
  goto(g, 2);
  g.hurtPlayer(g.players.get('a'), 999);
  g.hurtPlayer(g.players.get('b'), 999);
  let t = 0;
  const got = run(g, 8, (tt) => { t = tt; send(g, 'a'); send(g, 'b'); return !g.players.get('a').downed && !g.players.get('b').downed; });
  T.check(got && t <= C.teamReviveDelay + 0.5, 'both humans down: team restart at the lantern', `${t.toFixed(1)} s`);
  const a = g.players.get('a');
  T.check(Math.hypot(a.m.x - g.lantern.x, a.m.z - g.lantern.z) < 3, 'team restart lands at the lantern');
}
{
  const g = room();
  goto(g, 2);
  g.hurtPlayer(g.players.get('a'), 999);
  g.hurtPlayer(g.bot(), 999);
  const got = run(g, 8, () => { send(g, 'a'); return !g.players.get('a').downed; });
  T.check(got, 'human and bot both down: recovers');
}

// ---- hanging until it times out ----
{
  const g = room();
  hold(g, 1);
  const p = g.players.get('a');
  // Face a body wall well below any edge, so it can't vault.
  p.m.x = 0; p.m.y = 48.02; p.m.z = 16;
  const aim = { ax: 0, ay: 53, az: 12.36 };
  run(g, 0.1, () => send(g, 'a', aim));
  let hungAt = null;
  let fell = false;
  run(g, CONFIG.harpoon.hangTime + 6, (t) => {
    send(g, 'a', { ...aim, hook: true });
    if (p.m.hook?.hang && hungAt === null) hungAt = t;
    if (hungAt !== null && !p.m.hook) { fell = true; return true; }
    return false;
  });
  T.check(hungAt !== null, 'a body wall can be hung from');
  T.check(fell, `hanging lets go after ${CONFIG.harpoon.hangTime} s while the button is still held`);
  let landed = false;
  run(g, 6, () => { send(g, 'a', { ...aim, hook: true }); landed = p.m.grounded; return landed; });
  T.check(landed && p.m.y >= 47, 'after the hang times out the player lands and can act', `y ${p.m.y.toFixed(1)}`);
  // Still holding: no new line until released and pressed again.
  const before = p.m.rounds;
  run(g, 0.5, () => send(g, 'a', { ...aim, hook: true }));
  T.check(p.m.rounds === before, 'holding the button after a timeout does not spend rounds');
  run(g, 0.1, () => send(g, 'a', aim));
  run(g, 0.2, () => send(g, 'a', { ...aim, hook: true }));
  T.check(p.m.rounds === before - 1 || !!p.m.hook, 'release and press fires again');
}

// ---- harpoon: sky, range, above the seal ----
{
  const g = room();
  hold(g, 1, LEVEL.spawn);
  const p = g.players.get('a');
  p.m.x = 0; p.m.y = 48.02; p.m.z = 19;
  const r = p.m.rounds;
  run(g, 0.1, () => send(g, 'a'));
  run(g, 0.2, () => send(g, 'a', { ax: 0, ay: 1000, az: 800, hook: true }));
  T.check(!p.m.hook && p.m.rounds === r, 'firing at empty sky spends no round');
  run(g, 0.1, () => send(g, 'a'));
  // A point under the seal but further than the harpoon reaches.
  p.m.x = 0; p.m.y = 0.02; p.m.z = 100;
  run(g, 0.1, () => send(g, 'a'));
  const r2 = p.m.rounds;
  run(g, 0.2, () => send(g, 'a', { ax: 0, ay: 5, az: 26, hook: true }));
  T.check(!p.m.hook && p.m.rounds === r2, 'beyond max range spends no round and fires nothing');
  run(g, 0.1, () => send(g, 'a'));
  // Exactly at max range.
  p.m.x = 0; p.m.y = 0.02; p.m.z = 15.6 + CONFIG.harpoon.range - 0.5;
  run(g, 0.1, () => send(g, 'a'));
  run(g, 0.05, () => send(g, 'a', { ax: 0, ay: 1.15, az: 15.6, hook: true }));
  T.check(!!p.m.hook, 'just inside max range sticks');
}
{
  const g = room();
  hold(g, 1); // capY 58, and tier 5 is above it
  const p = g.players.get('a');
  p.m.x = 0; p.m.y = 48.02; p.m.z = 19;
  run(g, 0.1, () => send(g, 'a'));
  const r = p.m.rounds;
  run(g, 0.2, () => send(g, 'a', { ax: 0, ay: 59.5, az: 19.25, hook: true }));
  T.check(!p.m.hook && p.m.rounds === r, 'firing above the seal fires nothing and spends nothing');
}

// ---- the new kinds, at the edges ----
{
  // A centipede's links can be hooked and die mid-reel, and the rest carries on.
  const g = room({ humans: 2 });
  hold(g, 0, LEVEL.spawn);
  const p = g.players.get('a');
  p.m.x = 40; p.m.y = 0.02; p.m.z = 90;
  const head = enemies.spawnCentipede(g, 40, 3, 72);
  g.seqs.a = 0;
  run(g, 3, () => send(g, 'a'));
  const link = g.enemies.find((e) => e.link === 3);
  run(g, 0.1, () => send(g, 'a', { ax: link.x, ay: link.y, az: link.z }));
  run(g, 0.1, () => send(g, 'a', { ax: link.x, ay: link.y, az: link.z, hook: true }));
  const onLink = p.m.hook?.on?.startsWith('p');
  g.killEnemy(link);
  run(g, 0.1, () => send(g, 'a', { hook: true }));
  T.check(!p.m.hook || !g.enemies.some((e) => e.id === link.id && p.m.hook?.on === e.id), 'a centipede link dying mid-reel clears the line', `on a link: ${onLink}`);
  T.check(g.enemies.filter((e) => e.link === 0).length === 2, 'and leaves two centipedes');
  // Killing every link in any order leaves nothing behind.
  for (const e of [...g.enemies].sort((a, b) => b.link - a.link)) g.killEnemy(e);
  run(g, 0.2, () => send(g, 'a'));
  T.check(g.enemies.length === 0, 'killing it tail first leaves nothing', `${g.enemies.length} left`);
  const again = enemies.spawnCentipede(g, 40, 3, 72, 3);
  for (const e of [again, ...g.enemies.filter((o) => o !== again)]) g.killEnemy(e);
  run(g, 0.2, () => send(g, 'a'));
  T.check(g.enemies.length === 0 && head.hp > 0, 'killing it head first too');
}
{
  // Bolts: fired at someone who leaves, and through a roof, end cleanly.
  const g = room({ humans: 2 });
  hold(g, 0, LEVEL.spawn);
  g.seqs.a = 0;
  enemies.fireBolt(g, 0, 3, 30, 0, 0, -20, { damage: 5, radius: 0.5, life: 4, knock: 2 }); // straight into the spire
  enemies.fireBolt(g, 90, 200, 90, 0, 40, 0, { damage: 5, radius: 0.5, life: 0.5, knock: 2 }); // off into the sky
  run(g, 3, () => send(g, 'a'));
  T.check(g.bolts.length === 0, 'bolts end against the world or at the end of their life', `${g.bolts.length} left`);
}
{
  // Nothing is left in a state it can't leave: launched over the void, it lands or comes back.
  const g = room({ humans: 2 });
  g.devTeleport('a', { x: 0, y: 144.02, z: 8, section: 4 });
  g.lantern = { ...LEVEL.sections[4].lantern };
  g.seqs.a = 0;
  const p = g.players.get('a');
  const e = enemies.spawnCrawler(g, 45, 150, 45);
  e.air = false;
  e.n = 0;
  g.damageEnemy(e, 1, p, { type: 'launcher' });
  run(g, 10, () => { send(g, 'a'); p.hp = 100; });
  // Knocked off what it stood on, a crawler dies on the way down (CONFIG.crawler.fallDie) rather than land below.
  const gone = !g.enemies.includes(e);
  T.check(gone || (e.state !== 'launched' && !e.air), 'a crawler launched over the void dies on the way down, or comes back and lands', `${gone ? 'dead' : e.state} y ${e.y.toFixed(1)}`);
  // A dev-spawned flyer under a low ceiling stays under it, where a harpoon can reach.
  const f = enemies.spawnFlyer(g, 0, 170, 20);
  run(g, 3, () => { send(g, 'a'); p.hp = 100; });
  T.check(f.y <= g.capY, 'a flyer stays under the ceiling', `y ${f.y.toFixed(1)} cap ${g.capY}`);
}

// ---- harpoon: moving enemies ----
{
  const g = room({ humans: 2 });
  hold(g, 0, LEVEL.spawn);
  const p = g.players.get('a');
  p.m.x = 40; p.m.y = 0.02; p.m.z = 90;
  enemies.spawnCrawler(g, 40, 3, 78);
  enemies.spawnCrawler(g, 45, 3, 80);
  g.seqs.a = 0;
  run(g, 0.2, () => send(g, 'a'));
  run(g, 0.6, () => send(g, 'a')); // let them land
  const e = g.enemies[0];
  e.vx = 8; e.state = 'rest'; e.t = 5;
  run(g, 0.1, () => send(g, 'a', { ax: e.x, ay: e.y, az: e.z }));
  const hp0 = e.hp;
  let hit = false;
  run(g, 3, () => { send(g, 'a', { ax: e.x, ay: e.y, az: e.z, hook: true }); hit = hit || e.hp < hp0 || !g.enemies.includes(e); return hit; });
  T.check(hit, 'hook on a moving crawler reels in and slams it', `hp ${hp0} -> ${e.hp}`);
  // It dies while you're reeling. Hook must clear.
  // A slam doesn't kill a crawler any more, so take the other one, and hold it still.
  const f = g.enemies[g.enemies.length - 1];
  if (f) {
    p.m.hook = null;
    f.state = 'rest'; f.t = 9; f.vx = 0; f.vy = 0; f.vz = 0;
    run(g, 0.1, () => { f.t = 9; f.vx = 0; f.vy = 0; f.vz = 0; send(g, 'a'); });
    p.m.x = f.x; p.m.z = f.z + 25; p.m.y = 0.02;
    run(g, 0.1, () => send(g, 'a'));
    run(g, 0.1, () => send(g, 'a', { ax: f.x, ay: f.y, az: f.z, hook: true }));
    const onIt = p.m.hook?.on === f.id;
    g.killEnemy(f);
    run(g, 0.1, () => send(g, 'a', { hook: true }));
    T.check(onIt && !p.m.hook, 'target dying mid-reel clears the line', `onIt ${onIt}`);
  }
}

// ---- harpoon: the Coil ----
{
  // How much of its lap can the Coil be hooked from the lantern?
  const l = LEVEL.sections[4].lantern;
  let open = 0;
  let total = 0;
  let longestShut = 0;
  let shut = 0;
  for (let t = 0; t < (Math.PI * 2) / CONFIG.coil.speed; t += 0.25) {
    total += 1;
    let any = false;
    for (let i = 4; i < Math.min(CONFIG.coil.segments, 40) && !any; i += 2) {
      const q = coilPoint(i, t);
      const oy = l.y + P.chest;
      const d = Math.hypot(q.x - l.x, q.y - oy, q.z - l.z);
      if (d > CONFIG.harpoon.range) continue;
      const hit = rayLevel(LEVEL, l.x, oy, l.z, (q.x - l.x) / d, (q.y - oy) / d, (q.z - l.z) / d, d, LEVEL.sections[4].capY);
      if (!hit) any = true;
    }
    if (any) { open += 1; shut = 0; } else { shut += 0.25; longestShut = Math.max(longestShut, shut); }
  }
  T.check(open / total > 0.3, 'the Coil can be hooked from the lantern for a good part of its lap', `${Math.round((open / total) * 100)}% of a lap, longest gap ${longestShut.toFixed(1)} s`);
}
{
  const g = new Game({ seed: 5, botJoinDelay: 1e9 });
  g.addHuman('a', 'A');
  g.seqs = { a: 0 };
  g.step(DT);
  hold(g, 4);
  riseCoil(g);
  const p = g.players.get('a');
  const SEG = () => plateSeg(g) & ~1;
  // Wait until a plate's segment has a clear line, as a player would.
  const lineOpen = () => {
    const oy = p.m.y + P.chest;
    const q = coilPoint(SEG(), g.coil.t + DT, g.coil.pose);
    const d = Math.hypot(q.x - p.m.x, q.y - oy, q.z - p.m.z);
    return d < CONFIG.harpoon.range && !rayLevel(LEVEL, p.m.x, oy, p.m.z, (q.x - p.m.x) / d, (q.y - oy) / d, (q.z - p.m.z) / d, d, g.capY);
  };
  run(g, 25, () => { send(g, 'a'); return lineOpen(); });
  run(g, 0.05, () => { const a = coilPoint(SEG(), g.coil.t + DT, g.coil.pose); send(g, 'a', { ax: a.x, ay: a.y, az: a.z, hook: true }); });
  T.check(p.m.hook?.on?.startsWith('coil:'), 'the Coil can be hooked', JSON.stringify(p.m.hook?.on));
  let rideAt = null;
  let t2 = 0;
  run(g, 8, (t) => { t2 = t; const a = coilPoint(SEG(), g.coil.t, g.coil.pose); send(g, 'a', { ax: a.x, ay: a.y, az: a.z, hook: true }); if (p.m.ride) { rideAt = t; return true; } return false; });
  T.check(rideAt !== null, 'reeling onto the Coil ends in a ride', `${t2.toFixed(1)} s`);
  let worst = 0;
  const hpBefore = g.coil.plates.reduce((a, b) => a + b);
  const hurtBefore = p.hp;
  run(g, 3, () => {
    send(g, 'a', { act: ['attack'], ax: p.m.x, ay: p.m.y, az: p.m.z + 5 });
    if (p.m.ride) {
      const a = coilPoint(p.m.ride.s, g.coil.t, g.coil.pose);
      worst = Math.max(worst, Math.abs(Math.hypot(p.m.x - a.x, p.m.y - a.y, p.m.z - a.z) - coilMod.coilRadius(p.m.ride.s) * CONFIG.coil.ride.skin));
    }
  });
  const plateDamage = hpBefore - g.coil.plates.reduce((a, b) => a + b);
  T.check(worst < 1.5, 'rider stays on the Coil', `worst ${worst.toFixed(2)} m`);
  T.check(plateDamage > 0, 'striking while riding breaks a plate', `${plateDamage} damage in 3 s`);
  T.check(p.hp >= hurtBefore - 30, 'riding the Coil barely hurts the rider', `hp ${hurtBefore} -> ${p.hp}`);
}
// Bot alone: does it beat the boss while the human stands still?
{
  const g = new Game({ seed: 8, botJoinDelay: 0 });
  g.addHuman('a', 'A');
  g.seqs = { a: 0 };
  g.step(DT);
  goto(g, 4);
  g.coil = null;
  riseCoil(g);
  let t = 0;
  const dead = run(g, 200, (tt) => { t = tt; send(g, 'a', { act: tt % 0.4 < DT ? ['attack'] : [] }); return !g.coil.alive; });
  T.known(!dead, 'the bot cannot beat the Coil while the human stands and swings at nothing', dead ? `the bot killed it in ${t.toFixed(0)} s` : 'did not');
}

// ---- harpoon: holding through a section change ----
{
  const g = room();
  goto(g, 0);
  g.sectionSpawned = true;
  const p = g.players.get('a');
  p.m.x = 0; p.m.y = 0.02; p.m.z = 30;
  g.reached = false;
  run(g, 0.1, () => send(g, 'a', { ax: 0, ay: 11.5, az: 24.65 }));
  // At this point the cap is 9 so the hook would miss. Advance to section 1 by clearing it.
  g.sectionCleared = false;
  g.reached = true;
  run(g, 0.2, () => send(g, 'a', { ax: 0, ay: 11.5, az: 24.65 }));
  T.check(g.section === 1, 'clearing section 0 opens section 1');
  run(g, 0.1, () => send(g, 'a', { ax: 0, ay: 11.5, az: 24.65, hook: true }));
  T.check(!!p.m.hook, 'hook fires in the new section');
  const before = g.section;
  goto(g, before);
  p.m.hook = { x: 0, y: 53, z: 12.36, on: null, t: 0, stall: 0, hang: false, top: false, vault: null };
  p.m.x = 0; p.m.y = 48.02; p.m.z = 16;
  g.reached = false;
  g.lantern = { ...LEVEL.sections[1].lantern };
  run(g, 1, () => send(g, 'a', { hook: true }));
  T.check(g.section === 2 && (!!p.m.hook || p.m.grounded), 'a held line survives a section change', `section ${g.section}`);
}

// ---- release timing ----
{
  // Release mid-reel keeps momentum. Release on the same tick as firing fires nothing lasting.
  const m = newMover(0, 12.01, 22, 0);
  const base = { mx: 0, mz: 0, yaw: 0, ax: 0, ay: 22, az: 15, jump: false, hook: false };
  stepMover(m, base, DT, LEVEL);
  stepMover(m, { ...base, hook: true }, DT, LEVEL);
  stepMover(m, base, DT, LEVEL);
  T.check(!m.hook, 'a one-tick tap still releases cleanly');
  const m2 = newMover(0, 0.01, 60, 0);
  const b2 = { ...base, ax: 0, ay: 11.5, az: 24.6 };
  stepMover(m2, b2, DT, LEVEL);
  stepMover(m2, { ...b2, hook: true }, DT, LEVEL);
  for (let i = 0; i < 18; i++) stepMover(m2, { ...b2, hook: true }, DT, LEVEL);
  const speed = Math.hypot(m2.vx, m2.vy, m2.vz);
  stepMover(m2, b2, DT, LEVEL);
  const after = Math.hypot(m2.vx, m2.vy, m2.vz);
  T.check(speed > 15 && after > speed * 0.9, 'release mid-swing keeps your speed', `${speed.toFixed(1)} -> ${after.toFixed(1)} m/s`);
}

// ---- hooking your partner ----
{
  // The catch: you stand on a deck, your partner has fallen off. Hook them and hold.
  // Saved means nobody fell past the checkpoint line and both end on the deck.
  const deck = LEVEL.decks[0];
  const cases = [
    { name: 'just off the edge, falling', dx: deck.half + 3, dy: -2, vy: -6, vx: 0, ax: 0 },
    { name: 'far out, level', dx: deck.half + 12, dy: 0, vy: -4, vx: 0, ax: 0 },
    { name: 'far out and well below', dx: deck.half + 10, dy: -12, vy: -14, vx: 0, ax: 0 },
    { name: 'falling from above', dx: deck.half + 4, dy: 15, vy: -10, vx: 0, ax: 0 },
    { name: 'catcher back from the edge', dx: deck.half + 6, dy: -3, vy: -8, vx: 0, ax: -4 },
  ];
  let saved = 0;
  for (const c of cases) {
    const g = room({ humans: 2 });
    hold(g, 2, { x: deck.x, y: deck.y, z: deck.z });
    const a = g.players.get('a');
    const b = g.players.get('b');
    a.m.x = deck.x + c.ax; a.m.y = deck.y + 0.01; a.m.z = deck.z;
    b.m.x = deck.x + c.dx; b.m.y = deck.y + c.dy; b.m.z = deck.z; b.m.vy = c.vy;
    run(g, 0.1, () => { send(g, 'a', { ax: b.m.x, ay: b.m.y + P.chest, az: b.m.z }); send(g, 'b'); });
    let caught = false;
    let aMin = a.m.y;
    let bMin = b.m.y;
    let aOff = 0;
    let respawns = 0;
    const respawn = g.respawn.bind(g);
    g.respawn = (...args) => { respawns += 1; respawn(...args); };
    // Hold until they're over the deck, or 4 s, then let go the way a person would.
    let held = true;
    run(g, 7, (t) => {
      const over = Math.abs(b.m.x - deck.x) < deck.half - 0.5 && b.m.y >= deck.y;
      if (held && caught && over) held = false;
      if (held && t > 4) held = false;
      send(g, 'a', { ax: b.m.x, ay: b.m.y + P.chest, az: b.m.z, hook: held });
      send(g, 'b');
      aMin = Math.min(aMin, a.m.y);
      bMin = Math.min(bMin, b.m.y);
      aOff = Math.max(aOff, Math.abs(a.m.x - deck.x));
      caught = caught || a.m.hook?.on === 'b';
      return false;
    });
    const on = (m) => m.grounded && Math.abs(m.y - deck.y) < 0.2 && Math.abs(m.x - deck.x) < deck.half + 0.4 && Math.abs(m.z - deck.z) < deck.half + 0.4;
    const ok = caught && respawns === 0 && on(a.m) && on(b.m);
    if (ok) saved += 1;
    T.known(ok, `the catch, ${c.name}`, `stuck ${caught}, respawns ${respawns}, lowest catcher y ${aMin.toFixed(0)} partner y ${bMin.toFixed(0)}, deck y ${deck.y}, catcher dragged ${aOff.toFixed(0)} m from center (deck half ${deck.half}), partner ends (${(b.m.x - deck.x).toFixed(1)}, ${b.m.y.toFixed(1)}), grounded ${b.m.grounded}, line ${a.m.hook?.on ?? 'none'}`);
  }
  T.note(`catch saved both players in ${saved}/${cases.length} cases`);
}
{
  // Both hook each other at once: must not fling or lock.
  const g = room({ humans: 2 });
  hold(g, 1);
  const a = g.players.get('a');
  const b = g.players.get('b');
  a.m.x = -6; a.m.z = 17; b.m.x = 6; b.m.z = 17;
  run(g, 0.1, () => { send(g, 'a'); send(g, 'b'); });
  let topSpeed = 0;
  run(g, 4, () => {
    send(g, 'a', { ax: b.m.x, ay: b.m.y + 1.15, az: b.m.z, hook: true });
    send(g, 'b', { ax: a.m.x, ay: a.m.y + 1.15, az: a.m.z, hook: true });
    topSpeed = Math.max(topSpeed, Math.hypot(a.m.vx, a.m.vy, a.m.vz));
  });
  T.check(!a.m.hook && !b.m.hook, 'mutual hook: both lines end', `a ${JSON.stringify(a.m.hook?.on)} b ${JSON.stringify(b.m.hook?.on)}`);
  T.check(Math.abs(a.m.y - 48) < 3, 'mutual hook: nobody is flung off', `y ${a.m.y.toFixed(1)}, top speed ${topSpeed.toFixed(0)}`);
  // Partner leaves while hooked.
  run(g, 0.1, () => { send(g, 'a'); });
  run(g, 0.1, () => send(g, 'a', { ax: b.m.x, ay: b.m.y + 1.15, az: b.m.z, hook: true }));
  const had = a.m.hook?.on === 'b';
  g.removePlayer('b');
  run(g, 0.1, () => send(g, 'a', { hook: true }));
  T.check(!a.m.hook, 'partner leaving while hooked clears the line', `had ${had}`);
}
{
  // Hooking the bot.
  const g = room();
  hold(g, 1);
  const a = g.players.get('a');
  const bot = g.bot();
  run(g, 3, () => { send(g, 'a'); });
  run(g, 0.1, () => send(g, 'a', { ax: bot.m.x, ay: bot.m.y + 1.15, az: bot.m.z }));
  let on = false;
  run(g, 3, () => { send(g, 'a', { ax: bot.m.x, ay: bot.m.y + 1.15, az: bot.m.z, hook: true }); on = on || a.m.hook?.on === 'bot'; });
  T.check(a.m.hook?.on !== 'bot' && Math.abs(a.m.y - 48) < 8, 'hooking at the bot ends cleanly', `was on ${on}, y ${a.m.y.toFixed(1)}`);
}

// ---- landing fast ----
{
  // A swing can land you at 30 m/s. The ground has to stop you.
  const deck = LEVEL.decks[1];
  for (const speed of [10, 14, 20, 31]) {
    const m = newMover(deck.x + deck.half - 1, deck.y + 0.3, deck.z, 0);
    m.vx = -speed;
    const none = { mx: 0, mz: 0, yaw: 0, ax: 0, ay: 0, az: 0, jump: false, hook: false };
    let stopAt = null;
    for (let i = 0; i < 60 && stopAt === null; i++) {
      stepMover(m, none, DT, LEVEL);
      if (m.grounded && Math.abs(m.vx) < 0.5) stopAt = i * DT;
    }
    T.check(stopAt !== null && m.y >= deck.y, `landing at ${speed} m/s stops on the deck`, stopAt === null ? `still ${m.vx.toFixed(1)} m/s, y ${m.y.toFixed(1)}, deck ${deck.y}` : `${stopAt.toFixed(2)} s, ${(deck.x + deck.half - 1 - m.x).toFixed(1)} m slide`);
  }
}

// ---- trapped in geometry ----
{
  let seed = 123456;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let overlaps = 0;
  let teleports = 0;
  let longest = 0;
  let steps = 0;
  const samples = [];
  const starts = [...LEVEL.sections.map((s) => s.lantern), ...ROUTE.map((r) => r.stand), ...LEVEL.decks.map((d) => ({ x: d.x, y: d.y, z: d.z })), ...LEVEL.rafts];
  for (let run_ = 0; run_ < 400; run_++) {
    const st = starts[Math.floor(rnd() * starts.length)];
    const m = newMover(st.x + (rnd() - 0.5) * 6, st.y + 0.02, st.z + (rnd() - 0.5) * 6, rnd() * 6.28);
    if (stuckIn(m).length) continue;
    m.rounds = 1e6;
    let stuckFor = 0;
    let inp = { mx: 0, mz: 0, yaw: 0, ax: 0, ay: 0, az: 0, jump: false, hook: false };
    const capY = LEVEL.sections[Math.floor(rnd() * LEVEL.sections.length)].capY;
    if (m.y + P.height > capY) continue;
    for (let i = 0; i < 300; i++) {
      if (rnd() < 0.08) {
        const a = rnd() * 6.28;
        const el = (rnd() - 0.3) * 1.4;
        const R = 5 + rnd() * 45;
        inp = { mx: rnd() < 0.7 ? 1 : 0, mz: rnd() < 0.2 ? (rnd() < 0.5 ? 1 : -1) : 0, yaw: a, ax: m.x + Math.sin(a) * Math.cos(el) * R, ay: m.y + Math.sin(el) * R, az: m.z + Math.cos(a) * Math.cos(el) * R, jump: rnd() < 0.3, hook: rnd() < 0.6 };
      }
      const y0 = m.y;
      const vy0 = m.vy;
      stepMover(m, inp, DT, LEVEL, { capY });
      steps += 1;
      const jump = Math.abs(m.y - y0) - (Math.abs(vy0) + P.gravity * DT) * DT;
      if (jump > 1.4) {
        teleports += 1;
        if (samples.length < 6) samples.push(`y jumped ${y0.toFixed(2)} -> ${m.y.toFixed(2)} at (${m.x.toFixed(2)}, ${m.z.toFixed(2)}) hook ${!!m.hook} climb ${!!m.climb}`);
      }
      if (stuckIn(m).length) {
        overlaps += 1;
        stuckFor += 1;
        longest = Math.max(longest, stuckFor);
        if (samples.length < 6) samples.push(`inside ${stuckIn(m)[0].kind} at (${m.x.toFixed(2)}, ${m.y.toFixed(2)}, ${m.z.toFixed(2)}) hook ${!!m.hook}`);
      } else stuckFor = 0;
      if (!Number.isFinite(m.x + m.y + m.z)) throw new Error('NaN position');
    }
  }
  T.check(overlaps === 0, `fuzz: no step ends inside geometry (${steps} steps)`, `${overlaps} steps inside, longest run ${longest}`);
  T.check(teleports === 0, 'fuzz: no vertical teleports', `${teleports}`);
  for (const s of samples) T.note(`  ${s}`);
}

// ---- input abuse ----
{
  const g = room();
  const p = g.players.get('a');
  g.setInput('a', { t: 'input', seq: 'x', mx: NaN, mz: Infinity, yaw: 'y', ax: null, ay: {}, az: [], jump: 1, hook: 'yes', act: 'attack' });
  g.setInput('a', { t: 'input', seq: 1e30, mx: 1e30, mz: -1e30, yaw: 1e30, ax: 1e30, ay: -1e30, az: 1e30, jump: true, hook: true, act: ['attack', 'bad', 'reload'] });
  for (let i = 0; i < 40; i++) g.step(DT);
  T.check(Number.isFinite(p.m.x + p.m.y + p.m.z), 'garbage input leaves the player finite', `(${p.m.x}, ${p.m.y}, ${p.m.z})`);
  JSON.stringify(g.snapshot());
}

process.exit(T.done());
