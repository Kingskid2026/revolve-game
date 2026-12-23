// One room's authoritative game. No sockets here: server.js and the Cloudflare
// worker feed input in and send snapshot() out, and the tests drive step() directly.
import { CONFIG } from '../shared/config.js';
import { LEVEL, SPAWN } from '../shared/level.js';
import { buildGrid, dropAt, leaveRide, newMover, packMover, placeRider, rayLevel, stepMover } from '../shared/sim.js';
import { MOVES, SLING, interruptCombat, isInvulnerable, newCombat, packCombat, shotCooldown, shotPower, spoilSling, stepCombat } from '../shared/combat.js';
import { coilPoint, coilRadius, coilSurface } from '../shared/coil.js';
import { updateEnemies, spawnEncounter, spawnDrone, spawnEnemy, enemyWire, reactToHit, onEnemyDeath, updateCoil, hitCoil, spawnCoil, holdCoil, releaseCoil, platePoint, damagePlate } from './enemies.js';
import { updateBot } from './bot.js';
import { pullOnHook, updatePulls } from './coop-pull.js';
import { afterBlow, spareForPartner, teamBlow } from './coop-strike.js';
import { carryTally, updateAssist } from './assist.js';
import { backToLantern, holdStorm, noteWipe, updateDefeat } from './defeat.js';
import { filmCap, filmHoldsWave, filmHoldsWin, filmPaused, filmSafe, filmWire, filmsDone, filmsForRetry, newFilms, skipFilm, stepFilm, updateFilms } from './films.js';
import { catchBlow, cloakDev, cloakInput, cloakRow, cloakWire, dashStart, finisherBlow, newCloak, pauseCloak, perfectDash, spiritStrike, updateCloak } from './cloak.js';

export const SLOT_COLORS = [0xf2efe6, 0xffb060];
const r2 = (v) => Math.round(v * 100) / 100;
const r1 = (v) => Math.round(v * 10) / 10;
const num = (v) => (Number.isFinite(v) ? v : 0);
const unit = (v) => Math.max(-1, Math.min(1, num(Number(v))));
const MAX_QUEUE = 8;
// Inputs arrive as fast as they're played, so a backlog from one network hiccup would never
// shrink and everything you did would stay late. Above this, a tick plays an extra one.
const QUEUE_TARGET = 2;

function coilWire(c) {
  const o = c.pose;
  return {
    t: Math.round(c.t * 1000) / 1000,
    rate: r2(c.rate),
    alive: c.alive,
    plates: c.plates.map(Math.ceil),
    lit: c.lit,
    pose: { rise: r2(o.rise), lift: r2(o.lift), w: r2(o.w), tx: r2(o.tx), ty: r2(o.ty), tz: r2(o.tz), thrash: r2(o.thrash) },
    ph: c.strike?.ph ?? null,
    k: c.strike ? r2(c.strike.k) : 0,
    v: c.volley ? r2(c.volley.T) : 0, // seconds until its mouth fires
    bk: c.throwT > 0 || c.thrash ? 1 : 0, // about to throw whoever's on its back
    storm: c.storm ?? 0, // seconds left, once the storm has started closing in
  };
}

export class Game {
  // films: the films between levels are the server's to run (server/films.js). The room's creator
  // asks for them; automated tests don't, and old pages don't know to.
  constructor({ config = CONFIG, level = LEVEL, botJoinDelay = config.botJoinDelay, seed = 1, noEnemies = false, films = false } = {}) {
    this.cfg = config;
    this.level = buildGrid(level);
    this.botJoinDelay = botJoinDelay;
    this.noEnemies = noEnemies;
    this.seed = seed >>> 0;
    this.players = new Map();
    this.enemies = [];
    this.bones = [];
    this.shots = [];
    this.events = [];
    this.outbox = [];
    this.tick = 0;
    this.time = 0;
    this.nextId = 1;
    this.aloneT = 0;
    this.over = null;
    this.teamDownT = 0;
    this.section = 0;
    this.sectionCleared = false;
    this.sectionSpawned = false;
    this.lantern = { x: SPAWN.x, y: SPAWN.y, z: SPAWN.z };
    this.coil = null;
    this.startTime = 0;
    this.waveIndex = 0;
    this.waveT = 0;
    this.reached = false;
    this.mercy = 0; // wipes and bleed-outs this section: each one takes the edge off what hits you
    this.kiteRevives = config.bot.revives;
    this.films = newFilms(films);
    this.placeCaches(0);
  }

  rand() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  id(prefix) {
    return `${prefix}${this.nextId++}`;
  }

  get capY() {
    const s = this.level.sections[this.section];
    if (this.coil?.alive && s.boss) return this.cfg.coil.capY;
    const cap = this.sectionCleared ? (this.level.sections[this.section + 1]?.capY ?? 1000) : s.capY;
    // A film waiting at this level's start keeps whoever got there first from running on.
    const held = filmCap(this);
    return held === null ? cap : Math.min(cap, held);
  }

  // A fresh climb for the same people, after someone chooses Play again. Or, after a defeat,
  // Try again: at: 'coil' starts a fresh Coil fight at its lantern instead.
  again(at) {
    const next = new Game({ config: this.cfg, level: this.level, botJoinDelay: this.botJoinDelay, seed: this.seed, noEnemies: this.noEnemies, films: this.films.on });
    const retry = at === 'coil' && this.over === 'defeat';
    if (retry) {
      backToLantern(this, next);
      carryTally(this, next);
      next.films = filmsForRetry(this.films);
    }
    for (const h of this.humans()) {
      const p = next.addHuman(h.id, h.name);
      if (retry) p.bones = this.coil?.fight?.bones.get(h.id) ?? 0;
    }
    return next;
  }

  // ---------- players ----------
  humans() {
    return [...this.players.values()].filter((p) => !p.bot);
  }

  bot() {
    for (const p of this.players.values()) if (p.bot) return p;
    return null;
  }

  freeSlot() {
    const used = new Set([...this.players.values()].map((p) => p.slot));
    let s = 0;
    while (used.has(s)) s++;
    return s;
  }

  makePlayer(id, name, bot) {
    const slot = this.freeSlot();
    const side = slot === 0 ? -1.4 : 1.4;
    const p = {
      id, name, slot, bot,
      hp: this.cfg.player.maxHp,
      downed: false,
      downT: 0,
      spiritT: 0, // the lantern-spirit's clock: server/cloak.js
      lastHurt: -100,
      safeT: 0, // no Coil contact right after leaving its back
      swing: 0,
      bones: 0,
      m: newMover(this.lantern.x + side, this.lantern.y + 0.02, this.lantern.z, SPAWN.yaw),
      queue: [],
      last: { seq: 0, mx: 0, mz: 0, yaw: SPAWN.yaw, ax: 0, ay: 0, az: 0, jump: false, hook: false, act: [] },
      seq: 0,
      lastInputAt: this.time,
      combat: newCombat(),
      struck: new Set(), // what this swing has already hit
      strikeLanded: false,
      reloadT: 0,
      reviveT: 0,
      hurtCd: 0,
      cloak: newCloak(),
      stats: { combos: 0, pulls: 0 }, // for the win screen: team strikes you were part of, partners you pulled
    };
    this.players.set(id, p);
    return p;
  }

  addHuman(id, name) {
    // The bot leaves first, so the friend takes its slot and looks different from you.
    const b = this.bot();
    if (this.humans().length >= 1 && b) this.removePlayer(b.id);
    return this.makePlayer(id, name, false);
  }

  removePlayer(id) {
    if (!this.players.delete(id)) return;
    this.outbox.push({ t: 'left', id });
    this.leftAt = this.time;
    this.aloneT = 0;
    releaseCoil(this, id); // their film of its rise isn't being watched any more
    for (const o of this.players.values()) {
      if (o.m.hook?.on === id) o.m.hook = null;
      if (o.m.pull?.by === id) o.m.pull = null;
    }
  }

  setInput(id, msg) {
    const p = this.players.get(id);
    if (!p || p.bot) return;
    const acts = Array.isArray(msg.act) ? msg.act.filter((a) => a === 'attack' || a === 'reload' || a === 'shot' || a === 'dodge' || a === 'block') : [];
    p.queue.push({
      seq: Math.floor(num(msg.seq)),
      mx: unit(msg.mx),
      mz: unit(msg.mz),
      yaw: num(msg.yaw),
      ax: num(msg.ax),
      ay: num(msg.ay),
      az: num(msg.az),
      jump: !!msg.jump,
      hook: !!msg.hook,
      guard: !!msg.guard, // the cloak key held down
      sling: !!msg.sling,
      vt: num(msg.vt), // the snapshot tick on their screen: server/cloak.js judges presses by it
      act: acts,
    });
    // A backed-up client catches up rather than stay behind forever. Actions are kept.
    while (p.queue.length > MAX_QUEUE) {
      const dropped = p.queue.shift();
      p.queue[0].act = [...dropped.act, ...p.queue[0].act];
    }
    p.lastInputAt = this.time;
    if (msg.act?.includes?.('rescue')) p.wantRescue = true; // said yes to a line up: server/assist.js
  }

  // A film is local to each client. All the server does is hold the Coil's timers for the film of its
  // rise, and pass on a Skip, which is for both players. Game state doesn't otherwise change.
  // In a room with films on, the server runs them (server/films.js) and a Skip ends one for both.
  // Without, the old client-run films' hold on the Coil still works, for the film tool.
  film(id, msg) {
    if (!this.players.has(id)) return;
    if (this.films.on) {
      if (typeof msg.skip === 'string') skipFilm(this, msg.skip);
      return;
    }
    if (msg.hold === true) holdCoil(this, id);
    else if (msg.hold === false) releaseCoil(this, id);
    if (typeof msg.skip === 'string' && /^[a-z0-9-]{1,24}$/.test(msg.skip)) {
      this.events.push({ type: 'filmSkip', film: msg.skip, by: id });
      releaseCoil(this);
    }
  }

  // ---------- harpoon targets ----------
  // Things the world ray doesn't know about: enemies, the Coil, and your partner.
  pickFor(p) {
    return (ox, oy, oz, dx, dy, dz, maxT) => {
      let best = null;
      const test = (id, x, y, z, r, bias = 0, hx = x, hy = y, hz = z, reach = maxT) => {
        const cx = x - ox;
        const cy = y - oy;
        const cz = z - oz;
        const along = cx * dx + cy * dy + cz * dz;
        if (along < 0.5 || along > reach) return;
        const miss = Math.hypot(cx - dx * along, cy - dy * along, cz - dz * along);
        if (miss > r) return;
        // A hook on something big sits on its surface rather than at its center.
        if (!best || along - bias < best.t - best.bias) best = { t: along, bias, id, x: hx, y: hy, z: hz };
      };
      const aim = 0.5; // a little forgiveness on moving targets
      for (const e of this.enemies) test(e.id, e.x, e.y, e.z, e.r + aim);
      for (const o of this.players.values()) {
        if (o === p || o.bot) continue; // the bot never eats a shot
        const cx = o.m.x;
        const cy = o.m.y + this.cfg.player.chest;
        const cz = o.m.z;
        // A falling partner is worth catching even past the edge of what you stand on.
        // One standing nearby never eats a shot meant for something past them.
        const falling = !o.m.grounded && o.m.vy < 0;
        if (falling) test(o.id, cx, cy, cz, 0.9 + aim, 4, cx, cy, cz, this.cfg.harpoon.range);
        else if (!o.m.grounded) test(o.id, cx, cy, cz, 0.9 + aim);
        else if (Math.hypot(cx - ox, cy - oy, cz - oz) > 10) test(o.id, cx, cy, cz, 0.8);
      }
      if (this.coil?.alive && this.coil.rise >= 1) {
        const q = {};
        const top = {};
        const coil = this.coil;
        for (let i = 2; i < this.cfg.coil.segments - 2; i += 1) {
          coilPoint(i, coil.t, q, coil.pose);
          coilSurface(i, coil.t, top, coil.pose);
          test(`coil:${i}`, q.x, q.y, q.z, coilRadius(i) + aim, 0, top.x, top.y + this.cfg.player.chest, top.z);
        }
        // The lit plate wins any close call: aim near it and you get it.
        const seg = this.cfg.coil.plateIndices[coil.lit];
        if (seg !== undefined) {
          const pp = platePoint(this, coil.lit);
          test(`coil:${seg}`, pp.x, pp.y, pp.z, 3.2 + aim, 8, pp.x, pp.y + this.cfg.player.chest, pp.z);
        }
      }
      return best;
    };
  }

  // Where a hook on a moving thing is now, or null if it's gone.
  hookTargetPos(on) {
    if (on.startsWith('coil:')) {
      if (!this.coil?.alive) return null;
      const q = coilSurface(Number(on.slice(5)), this.coil.t, {}, this.coil.pose);
      q.y += this.cfg.player.chest;
      return q;
    }
    const e = this.enemies.find((o) => o.id === on);
    if (e) return e;
    const o = this.players.get(on);
    if (o) return { x: o.m.x, y: o.m.y + this.cfg.player.chest, z: o.m.z };
    return null;
  }

  updateMovingHook(p, dt) {
    const h = p.m.hook;
    if (!h || !h.on) return;
    const q = this.hookTargetPos(h.on);
    if (!q) {
      p.m.hook = null;
      return;
    }
    h.x = q.x;
    h.y = q.y;
    h.z = q.z;
  }

  // What the movement code needs to know about the Coil: only what the client knows too.
  coilCtx() {
    const c = this.coil;
    return c?.alive && c.rise >= 1 ? { t: c.t, rate: c.rate, pose: c.pose } : null;
  }

  onHookArrive(p, h) {
    const on = h.on;
    const c = this.cfg.melee;
    if (on.startsWith('coil:')) {
      // The landing itself is the movement code's. Reeling straight into the lit plate is a slam of its own.
      const seg = Number(on.slice(5));
      const lit = this.coil?.lit ?? -1;
      if (lit >= 0 && Math.abs(this.cfg.coil.plateIndices[lit] - seg) <= 3) {
        damagePlate(this, lit, c.slamDamage, p);
        this.events.push({ type: 'impact', player: p.id, slam: true });
      }
      return;
    }
    if (this.players.has(on)) {
      if (!h.pulling) p.m.hook = null; // a pull ends when the one being pulled gets there
      return;
    }
    // Reeling into an enemy at speed is the harpoon slam: it hits hard, kills most
    // things, stops you dead in the air, and hands the round back.
    const e = this.enemies.find((o) => o.id === on);
    if (e) {
      this.events.push({ type: 'swing', player: p.id, slam: true });
      this.events.push({ type: 'impact', player: p.id, slam: true });
      this.damageEnemy(e, c.slamDamage, p, { type: 'slam' });
      p.m.rounds = Math.min(this.cfg.harpoon.maxRounds, p.m.rounds + 1);
    }
    p.m.hook = null;
    p.m.vx *= c.slamKeep;
    p.m.vz *= c.slamKeep;
    p.m.vy = Math.max(p.m.vy * c.slamKeep, c.slamBounce);
  }

  // ---------- combat ----------
  // What a step of the shared state machine asks for. The machine says when a blow is
  // live; only here is it decided what it lands on, and for how much.
  onCombat(p, ev) {
    if (ev.e === 'start') {
      p.swing += 1;
      p.struck.clear();
      p.strikeLanded = false;
      this.events.push({ type: 'swing', player: p.id, slam: ev.move === 'reel', move: ev.move, chain: ev.chain, n: p.swing });
    } else if (ev.e === 'active') this.strike(p, MOVES[ev.move], ev);
    else if (ev.e === 'shot') this.slingShot(p, ev);
    else if (ev.e === 'dodge') {
      this.events.push({ type: 'dodge', player: p.id, dx: r2(ev.dx), dz: r2(ev.dz) });
      dashStart(this, p); // server/cloak.js: is it at the last moment?
    }
    else if (ev.e === 'quake') this.quake(p);
  }

  // How hard a move lands right now. A reel strike is worth what your speed is worth.
  strikeNumbers(p, mv) {
    if (mv.name !== 'reel') return { damage: mv.damage, range: mv.range, power: mv.damage / 44 };
    const m = p.m;
    const k = Math.max(0, Math.min(1, (Math.hypot(m.vx, m.vy, m.vz) - mv.minSpeed) / (mv.fullSpeed - mv.minSpeed)));
    return { damage: Math.round(mv.damage + (mv.maxDamage - mv.damage) * k), range: mv.range + (mv.maxRange - mv.range) * k, power: 1 + k };
  }

  strike(p, mv, tick) {
    const m = p.m;
    const ox = m.x;
    const oy = m.y + this.cfg.player.chest;
    const oz = m.z;
    const ad = [p.last.ax - ox, p.last.ay - oy, p.last.az - oz];
    const al = Math.hypot(...ad) || 1;
    const dir = ad.map((v) => v / al);
    const { damage, range, power } = this.strikeNumbers(p, mv);
    if (tick.first) this.events.push({ type: 'strike', player: p.id, move: mv.name, dx: r2(dir[0]), dy: r2(dir[1]), dz: r2(dir[2]) });
    let landed = false;
    for (const e of [...this.enemies]) {
      if (p.struck.has(e.id)) continue;
      const dx = e.x - ox;
      const dy = e.y - oy;
      const dz = e.z - oz;
      const d = Math.hypot(dx, dy, dz);
      if (d > range + e.r) continue;
      // Height counts for less than heading: from a third-person camera it's hard to judge.
      const facing = (dx * dir[0] + dy * dir[1] * 0.35 + dz * dir[2]) / Math.max(1e-3, Math.hypot(dx, dy * 0.6, dz));
      if (d > 1 && facing < mv.arc - (this.cfg.assist?.aim.meleeFacing ?? 0)) continue;
      p.struck.add(e.id);
      this.damageEnemy(e, damage, p, { type: mv.type, move: mv.name, power });
      landed = true;
    }
    // A blow that reaches a downed partner's lantern-spirit brings them back (server/cloak.js).
    spiritStrike(this, p, ox, oy, oz, dir, range, mv.arc - (this.cfg.assist?.aim.meleeFacing ?? 0));
    // A swing asks the Coil once. A reel strike keeps asking while it's flying past.
    if (this.coil?.alive && !p.struckCoil && (tick.first || mv.name === 'reel')) {
      const onPlate = hitCoil(this, ox, oy, oz, range, mv.plateDamage ?? damage, p, { quiet: !tick.last && mv.name === 'reel' });
      if (onPlate) { landed = true; p.struckCoil = true; }
    }
    if (tick.last) p.struckCoil = false;
    if (landed && !p.strikeLanded) {
      p.strikeLanded = true;
      this.events.push({ type: 'impact', player: p.id, slam: mv.name === 'reel', move: mv.name });
      // Swinging into something hands the round back. That's the reward for it.
      if (mv.name === 'reel') m.rounds = Math.min(this.cfg.harpoon.maxRounds, m.rounds + 1);
    }
  }

  // A dive coming down: everything around where you land is thrown off its feet.
  quake(p) {
    const mv = MOVES.air;
    const m = p.m;
    this.events.push({ type: 'quake', player: p.id, x: r2(m.x), y: r2(m.y), z: r2(m.z) });
    for (const e of [...this.enemies]) {
      if (p.struck.has(e.id)) continue;
      if (Math.hypot(e.x - m.x, e.y - m.y, e.z - m.z) > mv.quakeRange + e.r) continue;
      p.struck.add(e.id);
      this.damageEnemy(e, mv.quakeDamage, p, { type: 'air', move: 'quake', power: 0.6 });
    }
  }

  // ---------- the bone shot ----------
  // The machine counts the steps the band was held, but steps can arrive faster than time passes (a
  // client catching up, or one sending too many). So a draw is never worth more than the server's
  // own clock says it was held since the band started to stretch, give or take a late input.
  slingCharge(p, ev) {
    if (!(ev.hold > 0)) return 0;
    const really = Math.max(0, this.time - (p.slingFrom ?? this.time)) + this.cfg.shot.slack;
    const hold = Math.min(ev.hold, Math.floor(really * this.cfg.tickHz + 1e-6));
    return hold / SLING.STRETCH_T;
  }

  // A bone off the slingshot. The machine's cooldown is in steps too, so by the server's clock a shot
  // has to wait out the last one's cooldown (less the slack for a late input), or it doesn't go.
  slingShot(p, ev) {
    if (this.time < (p.slingReady ?? -Infinity)) return;
    const charge = this.slingCharge(p, ev);
    if (this.fireShot(p, { charge })) p.slingReady = this.time + shotCooldown(charge) - this.cfg.shot.slack;
  }

  // Spends bones, flies from the chest to the crosshair. Fast, but a real thing in the air. charge is
  // how far the slingshot was drawn (see shotPower); a free shot (Kite's) brings its own damage.
  fireShot(p, { free = false, target = null, damage = null, charge = null } = {}) {
    const c = this.cfg.shot;
    if (!free) {
      if (p.bones < c.bones) {
        this.events.push({ type: 'shotDry', player: p.id });
        return false;
      }
      p.bones -= c.bones;
    }
    const pw = shotPower(charge ?? 1);
    const full = charge !== null && pw.full;
    const m = p.m;
    const ox = m.x;
    const oy = m.y + this.cfg.player.chest;
    const oz = m.z;
    const aim = target ?? { x: p.last.ax, y: p.last.ay, z: p.last.az };
    const dl = Math.hypot(aim.x - ox, aim.y - oy, aim.z - oz);
    if (dl < 0.1) return false;
    const s = {
      id: this.id('s'), by: p.id, x: ox, y: oy, z: oz,
      dx: (aim.x - ox) / dl, dy: (aim.y - oy) / dl, dz: (aim.z - oz) / dl,
      t: c.life, stuck: false, damage: damage ?? pw.damage, speed: pw.speed,
      move: full ? 'shotFull' : 'shot', power: charge === null ? 0.3 : pw.power, full,
    };
    this.shots.push(s);
    this.events.push({ type: 'shot', id: s.id, player: p.id, x: r2(ox), y: r2(oy), z: r2(oz), dx: r2(s.dx), dy: r2(s.dy), dz: r2(s.dz), free, charge: r2(pw.k), full });
    return true;
  }

  updateShots(dt) {
    const c = this.cfg.shot;
    for (const s of [...this.shots]) {
      s.t -= dt;
      if (s.t <= 0) {
        this.shots = this.shots.filter((o) => o !== s);
        continue;
      }
      if (s.stuck) continue;
      const len = (s.speed ?? c.speed) * dt;
      const wall = rayLevel(this.level, s.x, s.y, s.z, s.dx, s.dy, s.dz, len, this.capY);
      const reach = wall ? wall.t : len;
      let best = null;
      let bestT = reach;
      for (const e of this.enemies) {
        const cx = e.x - s.x;
        const cy = e.y - s.y;
        const cz = e.z - s.z;
        const along = cx * s.dx + cy * s.dy + cz * s.dz;
        const r = e.r + c.radius;
        if (along < -r || along > bestT + r) continue;
        const k = Math.max(0, Math.min(reach, along));
        if (Math.hypot(cx - s.dx * k, cy - s.dy * k, cz - s.dz * k) > r) continue;
        best = e;
        bestT = Math.max(0, along);
      }
      const by = this.players.get(s.by) ?? null;
      if (best) {
        const damage = best.state === 'launched' ? s.damage * c.launchedMult : s.damage;
        this.events.push({ type: 'shotHit', id: s.id, target: best.id, full: s.full, x: r2(best.x), y: r2(best.y), z: r2(best.z) });
        this.damageEnemy(best, damage, by, { type: 'shot', move: s.move ?? 'shot', power: s.power ?? 0.3, dx: s.dx, dy: s.dy, dz: s.dz });
        this.shots = this.shots.filter((o) => o !== s);
        continue;
      }
      // The lit plate takes it too, for a little.
      if (this.coil?.alive && this.coil.lit >= 0 && this.coil.rise >= 1) {
        const q = platePoint(this, this.coil.lit);
        const cx = q.x - s.x;
        const cy = q.y - s.y;
        const cz = q.z - s.z;
        const k = Math.max(0, Math.min(reach, cx * s.dx + cy * s.dy + cz * s.dz));
        if (Math.hypot(cx - s.dx * k, cy - s.dy * k, cz - s.dz * k) < 3.2) {
          this.events.push({ type: 'shotHit', id: s.id, plate: true, full: s.full, x: r2(s.x + s.dx * k), y: r2(s.y + s.dy * k), z: r2(s.z + s.dz * k) });
          damagePlate(this, this.coil.lit, s.damage, by);
          this.shots = this.shots.filter((o) => o !== s);
          continue;
        }
      }
      if (wall) {
        s.x = wall.x; s.y = wall.y; s.z = wall.z;
        s.stuck = true;
        s.t = c.stick;
        this.events.push({ type: 'shotStick', id: s.id, x: r2(s.x), y: r2(s.y), z: r2(s.z), nx: wall.nx, ny: wall.ny, nz: wall.nz });
        continue;
      }
      s.x += s.dx * len;
      s.y += s.dy * len;
      s.z += s.dz * len;
    }
  }

  // ---------- damage ----------
  // Every point of damage goes through here. opts.type is slash, launcher, air, slam or
  // shot; opts.move, opts.power and opts.dx/dy/dz say more about the blow for whoever
  // draws the reaction. How each kind of enemy takes it is reactToHit in enemies.js, which
  // reads how a blow throws things from CONFIG.melee.knock and handles launched enemies
  // from there on. Which way it threw the enemy is in the hit event as kx, kz.
  damageEnemy(e, amount, by, opts = {}) {
    const type = opts.type ?? 'slash';
    const slam = type === 'slam';
    const power = opts.power ?? 0.5;
    let kx = 0;
    let kz = 0;
    if (by) {
      kx = opts.dx ?? e.x - by.m.x;
      kz = opts.dz ?? e.z - by.m.z;
      const d = Math.hypot(kx, kz) || 1;
      kx /= d; kz /= d;
    }
    amount = finisherBlow(this, e, by, amount, type);
    const team = teamBlow(this, e, by, amount);
    if (team) amount = team.amount;
    const hpBefore = e.hp;
    const dealt = reactToHit(this, e, amount, by, type, kx, kz, power, opts.move);
    spareForPartner(this, e, by, type, hpBefore);
    afterBlow(this, e, by, type, team, dealt);
    this.events.push({ type: 'hit', target: e.id, amount: Math.round(dealt), by: by?.id, slam, hitType: type, move: opts.move ?? type, power: r2(power), kx: r2(kx), kz: r2(kz), x: r2(e.x), y: r2(e.y), z: r2(e.z) });
    if (e.hp <= 0) this.killEnemy(e, by, slam, type);
  }

  killEnemy(e, by = null, slam = false, hitType = slam ? 'slam' : 'slash') {
    this.enemies = this.enemies.filter((o) => o !== e);
    // Which way it was struck, so the pieces fly away from the blow.
    let kx = 0;
    let kz = 0;
    if (by) {
      const d = Math.hypot(e.x - by.m.x, e.z - by.m.z) || 1;
      kx = (e.x - by.m.x) / d;
      kz = (e.z - by.m.z) / d;
    }
    this.events.push({ type: 'death', id: e.id, kind: e.kind, by: by?.id, slam, hitType, last: this.enemies.length === 0, kx: r2(kx), kz: r2(kz), x: r2(e.x), y: r2(e.y), z: r2(e.z) });
    for (const o of this.players.values()) if (o.m.hook?.on === e.id) o.m.hook = null;
    onEnemyDeath(this, e);
    this.burstBones(e.bones, e.x, e.y, e.z, e.burst);
  }

  // Bones burst out in every direction, hang for a moment, then fly to the nearest climber.
  burstBones(n, x, y, z, speed) {
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2;
      const up = 0.4 + this.rand() * 0.8;
      this.addBone(x, y, z, { vx: Math.sin(a) * speed, vy: speed * up, vz: Math.cos(a) * speed, home: true });
    }
  }

  addBone(x, y, z, { vx = 0, vy = 2 + this.rand() * 2, vz = 0, home = false } = {}) {
    this.bones.push({ id: this.id('b'), x, y, z, vx, vy, vz, rest: false, home, age: 0, speed: 0 });
  }

  // src, if given, is what dealt it: { e, parry } for a blow the cloak can catch, { e, red } for
  // one it can't. server/cloak.js decides what the cloak does with it.
  hurtPlayer(p, amount, kx = 0, ky = 0, kz = 0, src = null) {
    if (p.downed || this.over) return;
    if (filmSafe(this, p)) return; // waiting at a level's start for a partner, or in a film
    // Dashing through it: it goes past, and the dash comes straight back.
    if (p.combat && isInvulnerable(p.combat) && !src?.resolved) {
      if (!p.dodgedT || this.time - p.dodgedT > 0.25) {
        this.events.push({ type: 'dodged', player: p.id });
        perfectDash(this, p, src);
      }
      p.dodgedT = this.time;
      p.combat.dodgeCd = 0;
      return;
    }
    if (src && catchBlow(this, p, amount, kx, ky, kz, src)) return;
    if (this.time - p.lastHurt < this.cfg.hurtGrace) return;
    p.lastHurt = this.time;
    interruptCombat(p.combat);
    const ck = this.cfg.checkpoint;
    amount = Math.round(amount * (ck.damageRamp[this.section] ?? 1) * Math.max(ck.mercyFloor, 1 - ck.mercyStep * this.mercy));
    p.hp -= amount;
    if (p.m.ride && Math.hypot(kx, ky, kz) >= this.cfg.coil.ride.knockMin) {
      // A hard enough blow knocks you off its back. The harpoon is how you get back on.
      leaveRide(p.m, this.coilCtx(), this.cfg.coil.ride.knockKeep, kx, ky, kz, this.cfg.coil.ride.throwRegrab);
      p.m.rounds = Math.max(p.m.rounds, this.cfg.coil.ride.throwRound);
      p.safeT = this.cfg.coil.ride.throwSafe;
      this.events.push({ type: 'knockedOff', target: p.id });
    } else if (!p.m.ride) {
      p.m.vx += kx;
      p.m.vy += ky;
      p.m.vz += kz;
    }
    this.events.push({ type: 'hurt', target: p.id, amount });
    if (p.hp <= 0) {
      p.hp = 0;
      p.downed = true;
      p.downT = 0;
      p.spiritT = 0;
      p.m.hook = null;
      p.m.ledge = null;
      p.m.pull = null;
      if (p.m.ride) leaveRide(p.m, this.coilCtx(), 1, 0, 0, 0);
      this.events.push({ type: 'downed', target: p.id });
      // What you were carrying spills where you fell. Go back for it, if you get up.
      if (!p.bot && p.bones > 0) {
        const n = Math.ceil(p.bones * ck.downedBonesDropped);
        p.bones -= n;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          this.addBone(p.m.x + Math.sin(a) * 0.7, p.m.y + 0.8, p.m.z + Math.cos(a) * 0.7);
        }
      }
    }
  }

  revive(p, hp = this.cfg.player.reviveHp) {
    p.downed = false;
    p.hp = Math.max(p.hp, hp);
    p.reviveT = 0;
    p.downT = 0;
    p.spiritT = 0;
    p.lastHurt = this.time;
    this.events.push({ type: 'revived', target: p.id });
  }

  // ---------- sections ----------
  placeCaches(index) {
    const s = this.level.sections[index];
    for (const c of s?.caches ?? []) for (let i = 0; i < 2; i++) this.addBone(c.x + (i - 0.5), c.y + 1, c.z);
  }

  sectionDef() {
    return this.level.sections[this.section];
  }

  // A wave spawns around the section's fight. It arrives from a little way out.
  spawnWave(s, wave) {
    spawnEncounter(this, s.spawnAt ?? { x: s.lantern.x, y: s.lantern.y + 3, z: s.lantern.z }, wave);
  }

  updateSection(dt = 0) {
    const s = this.sectionDef();
    const lanternNear = (r) => [...this.players.values()].some((p) => !p.downed && !p.bot
      && Math.hypot(p.m.x - s.lantern.x, p.m.y - s.lantern.y, p.m.z - s.lantern.z) < r);
    const waves = this.noEnemies ? [] : (this.cfg.waves[this.section] ?? []);

    if (!this.sectionSpawned && lanternNear(30) && !filmHoldsWave(this)) {
      this.sectionSpawned = true;
      this.waveIndex = 0;
      this.waveT = 0;
    }
    if (this.sectionSpawned && this.waveIndex < waves.length && !this.enemies.some((e) => !e.stray)) {
      this.waveT -= dt;
      if (this.waveT <= 0) {
        this.spawnWave(s, waves[this.waveIndex]);
        this.waveIndex += 1;
        this.waveT = this.cfg.wavePause;
      }
    }

    if (!this.reached && lanternNear(this.cfg.checkpoint.radius)) {
      this.reached = true;
      this.lantern = { ...s.lantern };
      this.events.push({ type: 'lantern', section: this.section, name: s.name });
      for (const p of this.players.values()) {
        p.m.rounds = this.cfg.harpoon.maxRounds;
        if (!p.downed) p.hp = this.cfg.player.maxHp;
      }
      // The Coil comes up out of the clouds as you step onto its arena. With films on it comes up
      // with its film instead, once you're both there: server/films.js.
      if (s.boss && !this.noEnemies && !this.coil && !filmHoldsWave(this)) spawnCoil(this);
    }

    if (!this.sectionCleared && this.reached && !filmHoldsWave(this)) { // its film first, whatever else
      const bossDone = !s.boss || this.noEnemies || (this.coil && !this.coil.alive);
      const wavesDone = !this.sectionSpawned || this.waveIndex >= waves.length;
      if (!this.enemies.some((e) => !e.stray) && wavesDone && bossDone) { // what an opened seal let loose doesn't hold the next one shut
        this.sectionCleared = true;
        this.events.push({ type: 'cleared', section: this.section });
      }
    }

    if (s.summit && this.reached && !filmHoldsWin(this)) { // the Coil's death plays first
      this.win();
      return;
    }
    if (this.sectionCleared && this.section < this.level.sections.length - 1) {
      this.section += 1;
      this.sectionCleared = false;
      this.sectionSpawned = false;
      this.reached = false;
      this.mercy = 0;
      this.kiteRevives = this.cfg.bot.revives;
      this.placeCaches(this.section);
      this.events.push({ type: 'section', section: this.section, name: this.sectionDef().name, hint: this.sectionDef().hint });
    }
  }

  win() {
    if (this.over) return;
    this.over = 'win';
    const top = this.sectionDef().lantern;
    let i = 0;
    for (const p of this.players.values()) {
      p.m.x = top.x + (i ? 0.9 : -0.9);
      p.m.y = top.y + 0.01;
      p.m.z = top.z + 1;
      p.m.fy = p.m.y; p.m.lt = 0;
      p.m.vx = 0; p.m.vy = 0; p.m.vz = 0;
      p.m.hook = null;
      p.m.pull = null;
      p.m.ride = null;
      p.downed = false;
      i += 1;
    }
    this.events.push({ type: 'win', time: Math.round(this.time) });
  }

  // The night ran out: server/defeat.js decides when. Everyone is back at the lantern, with
  // what was in the air gone. The Coil stays up, going round.
  defeat() {
    if (this.over) return;
    this.over = 'defeat';
    this.endedAt = this.time;
    const coil = this.coil;
    Object.assign(coil, { lit: -1, strike: null, thrash: null, volley: null, rain: null, brood: null, throwT: 0, storm: 0, rate: this.cfg.coil.rates[0] });
    Object.assign(coil.pose, { w: 0, lift: 0, thrash: 0 });
    for (const b of this.bolts ?? []) this.events.push({ type: 'boltEnd', id: b.id, x: r2(b.x), y: r2(b.y), z: r2(b.z), hit: 0, big: b.big ? 1 : 0 });
    this.bolts = [];
    this.enemies = [];
    this.shots = [];
    this.bones = [];
    const l = this.lantern;
    for (const p of this.players.values()) {
      p.m.x = l.x + (p.slot ? 1.4 : -1.4);
      p.m.y = l.y + 0.02;
      p.m.z = l.z;
      p.m.fy = p.m.y; p.m.lt = 0;
      p.landing = null;
      p.m.vx = 0; p.m.vy = 0; p.m.vz = 0;
      p.m.hook = null;
      p.m.ledge = null;
      p.m.ride = null;
      p.m.climb = null;
      interruptCombat(p.combat);
      p.downed = false;
      p.reviveT = 0;
    }
    this.events.push({ type: 'defeat', time: Math.round(this.time), plates: coil.plates.filter((hp) => hp <= 0).length, total: coil.plates.length });
  }

  // ---------- falls ----------
  // Nothing puts you back in mid-air. A long fall hits the bottom: a hard landing everyone sees, a
  // beat flat on the ground (shared/sim.js holds the keys off), then back to the lantern if that's
  // where you'd want to be, with what a fall has always cost. Above the clouds there's no bottom to
  // hit: sinking into them is the end of the fall. Called after every step of every mover.
  fallRules(p) {
    const m = p.m;
    const ck = this.cfg.checkpoint;
    if (m.lt > 0 && !p.landing) {
      const back = m.y < this.lantern.y + ck.getUpAbove;
      p.landing = { back };
      this.events.push({ type: 'hardLand', target: p.id, x: r2(m.x), y: r2(m.y), z: r2(m.z), drop: r2((m.fy ?? m.y) - m.y), back: back ? 1 : 0 });
    }
    if (p.landing) {
      if (m.hook || m.pull) {
        // Caught on a line while lying, or knocked off and caught: that's a save, and the beat is over.
        p.landing = null;
        m.lt = 0;
      } else if (m.grounded || m.ledge || m.ride) {
        // Knocked off where you lay: where you come down is where you lie, and that decides the lantern.
        if (p.landing.air) {
          p.landing.air = false;
          p.landing.back ||= m.y < this.lantern.y + ck.getUpAbove;
        }
        if (m.lt > 0) return;
        const back = p.landing.back;
        p.landing = null;
        if (back) this.fellBack(p, 'landed');
        return;
      } else {
        // Knocked off where you lay: the beat waits (shared/sim.js) and the fall goes on by the usual rules.
        p.landing.air = true;
      }
    }
    const held = m.grounded || m.hook || m.ledge || m.ride || m.pull;
    if (!held && (m.fy ?? m.y) >= ck.cloudTop && m.y < ck.cloudKill && !this.floorUnder(m, ck.cloudFloor)) this.fellBack(p, 'clouds');
    else if (m.grounded && !m.ride && m.y < this.lantern.y - ck.fallBelow) this.fellBack(p, 'below');
    else if (m.y < ck.floorY) this.fellBack(p, 'out');
  }

  // Is there something to land on under this mover, no lower than y? Its middle and its four
  // corners, so a fall that clips an edge on the way down still counts it. Under the clouds the
  // spire's roofs reach further out the lower they are, and the Crossing's decks hang there: a drop
  // off a tier's lip onto the one below is a fall of a floor, not a fall into the clouds.
  floorUnder(m, y) {
    const w = this.cfg.player.halfW;
    for (let i = 0; i < 5; i++) {
      const x = m.x + (i === 0 ? 0 : i & 1 ? w : -w);
      const z = m.z + (i === 0 ? 0 : i & 2 ? w : -w);
      if (m.y - dropAt(this.level, x, m.y, z) >= y) return true;
    }
    return false;
  }

  // Back at the lantern after a fall. Off the route with nothing around, the climb is meant to be
  // easy. Off in a fight, it costs. A body is carried back as it is, and Kite pays nothing.
  fellBack(p, why) {
    const ck = this.cfg.checkpoint;
    if (p.downed || p.bot) { this.respawn(p, 0, why); return; }
    const fighting = this.enemies.length > 0;
    this.respawn(p, this.coil?.alive ? ck.coilFallHpCost : fighting ? ck.fightFallHpCost : ck.fallHpCost, why);
    if (fighting) p.bones = Math.floor(p.bones * ck.fallBonesKept);
  }

  respawn(p, hpCost = 0, why = null) {
    const l = this.lantern;
    p.m.x = l.x + (p.slot ? 1.4 : -1.4);
    p.m.y = l.y + 0.02;
    p.m.z = l.z;
    p.m.vx = 0; p.m.vy = 0; p.m.vz = 0;
    p.m.hook = null;
    p.m.ledge = null;
    p.m.pull = null;
    interruptCombat(p.combat);
    p.m.ride = null;
    p.m.rounds = Math.max(p.m.rounds, this.cfg.checkpoint.respawnRounds);
    if (hpCost) p.hp = Math.max(1, p.hp - hpCost);
    p.safeT = 1.5;
    p.landing = null;
    p.m.lt = 0;
    p.m.fy = p.m.y;
    // A body carried back to the lantern: its spirit rises there, where it ends up (server/cloak.js).
    if (p.downed) p.spiritT = 0;
    this.events.push(why ? { type: 'respawn', target: p.id, fell: why } : { type: 'respawn', target: p.id });
  }

  // Test and look-development switch. Only the local Node server exposes it.
  devTeleport(id, { x, y, z, section, broken, risen, bones, dummies, spawn, hit, clear, coilDo, coilAge, coilHold, down, hp, cloth }) {
    const p = this.players.get(id);
    if (!p) return;
    cloakDev(this, p, { down, hp, cloth });
    if (Number.isInteger(bones)) p.bones = bones;
    // Things to hit that stay where they're put until something moves them.
    for (const d of Array.isArray(dummies) ? dummies : []) {
      spawnDrone(this, d.x, d.y, d.z);
      const e = this.enemies[this.enemies.length - 1];
      e.stun = 1e6;
      e.hp = d.hp ?? e.hp;
      Object.defineProperty(e, 't', { get: () => 1e6, set() {} }); // never winds up
    }
    if (clear) this.enemies = [];
    if (Number.isFinite(coilAge) && this.coil) this.coil.age = coilAge;
    if (Number.isFinite(coilHold) && this.coil?.hold) this.coil.hold.T = coilHold;
    if (coilDo === 'kill' && this.coil) damagePlate(this, this.coil.lit, 1e6, p);
    else if (coilDo && this.coil) this.coil[`${coilDo}T`] = 0;
    if (spawn) {
      const e = spawnEnemy(this, spawn.kind, spawn.x, spawn.y, spawn.z, spawn);
      if (spawn.n !== undefined) { e.air = false; e.n = spawn.n; e.state = e.kind === 'crawler' ? 'stalk' : e.state; if (e.chain) e.chain.state = 'crawl'; }
    }
    if (hit) for (const e of [...this.enemies]) if ((!hit.kind || e.kind === hit.kind) && (hit.link === undefined || e.link === hit.link)) this.damageEnemy(e, hit.amount, p, { type: hit.type });
    if (!Number.isFinite(x)) return;
    p.m.x = x; p.m.y = y; p.m.z = z;
    p.m.fy = y; p.m.lt = 0;
    p.landing = null;
    p.m.vx = 0; p.m.vy = 0; p.m.vz = 0;
    p.m.hook = null;
    p.m.pull = null;
    p.m.ride = null;
    if (Number.isInteger(section)) {
      this.section = section;
      this.sectionCleared = false;
      this.sectionSpawned = false;
      this.reached = false;
      this.enemies = [];
      this.waveIndex = 0;
      this.waveT = 0;
      this.lantern = { ...this.level.sections[Math.max(0, section - 1)].lantern };
      if (!this.level.sections[section].boss) this.coil = null;
    }
    // Look-development: jump into the fight with some plates already broken.
    if (risen && !this.coil && !this.noEnemies) spawnCoil(this);
    if (risen && this.coil) {
      this.coil.age = this.cfg.coil.riseTime;
      this.coil.rise = 1;
      this.coil.pose.rise = 1;
    }
    if (Number.isInteger(broken) && this.coil) {
      this.coil.plates = this.coil.plates.map((hp, i) => (i < broken ? 0 : hp));
      this.coil.lit = this.coil.plates.findIndex((hp) => hp > 0);
    }
  }

  // ---------- the tick ----------
  stepPlayer(p, dt) {
    const c = this.cfg;
    const q = p.queue.shift();
    const quiet = this.time - p.lastInputAt;
    // A late input is on its way. Wait for it instead of repeating the last one, because the
    // client can't take back a step it never predicted, and that shows as a 30 cm pop.
    if (!q && !p.downed && quiet <= 0.25) {
      this.updateMovingHook(p, dt);
      return;
    }
    // A hidden tab goes quiet. Stop it rather than replaying the last keys. A slingshot drawn stays
    // drawn through a hiccup, the way the line stays held, or the late inputs would find a shot let
    // go that the client never let go. Quiet for long, the draw is spoilt and nothing fires.
    if (quiet > 0.25) p.last = { ...p.last, mx: 0, mz: 0, jump: false };
    if (quiet > 1) {
      if (!q && p.last.sling) spoilSling(p.combat);
      p.last = { ...p.last, hook: false, sling: false };
    }
    const inp = q ?? { ...p.last, act: [] };
    if (q) {
      p.last = q;
      p.seq = q.seq;
    }
    if (p.downed) {
      // A body falls until it lands. Nobody has to climb down to reach it, and nobody
      // lies there forever if help doesn't come.
      stepMover(p.m, { mx: 0, mz: 0, yaw: inp.yaw, ax: 0, ay: 0, az: 0, jump: false, hook: false }, dt, this.level, { capY: this.capY });
      this.fallRules(p);
      p.downT += dt;
      // The lantern-spirit's clock runs only while the body lies where it will stay: not mid-fall,
      // and not from a hard landing it's about to be carried to the lantern from (server/cloak.js).
      if (p.m.grounded && !p.landing?.back) p.spiritT = (p.spiritT ?? 0) + dt;
      interruptCombat(p.combat);
      if (p.downT >= c.checkpoint.downedTimeout) {
        // Nobody came. Up at the lantern, hurt and with empty pockets.
        this.revive(p, c.checkpoint.downedSelfHp);
        this.respawn(p);
        p.bones = 0;
        this.mercy += 1;
        this.events.push({ type: 'bledOut', target: p.id });
        if (!this.humans().some((o) => o !== p)) noteWipe(this); // with only Kite, this is the team down
      }
      return;
    }
    if (this.time - p.lastHurt > c.regen.delay && p.hp < c.regen.cap) p.hp = Math.min(c.regen.cap, p.hp + c.regen.rate * dt);
    const wantsReload = inp.act.includes('reload') && p.m.rounds < c.harpoon.maxRounds;
    // Out of rounds with bones in hand reloads by itself.
    if ((wantsReload || p.m.rounds === 0) && p.bones >= c.reload.bonesPerRound && p.reloadT <= 0) p.reloadT = c.reload.time;
    if (p.reloadT > 0) {
      p.reloadT -= dt;
      if (p.reloadT <= 0) {
        const n = Math.min(c.harpoon.maxRounds - p.m.rounds, Math.floor(p.bones / c.reload.bonesPerRound));
        p.m.rounds += n;
        p.bones -= n * c.reload.bonesPerRound;
        this.events.push({ type: 'reload', player: p.id, rounds: p.m.rounds });
      }
    }
    this.updateMovingHook(p, dt);
    cloakInput(this, p, inp);
    const fought = [];
    const drawn = p.combat.sHold;
    const moved = stepCombat(p.combat, p.m, inp, fought, this.level);
    // When the band started to stretch, by the server's own clock. See slingCharge.
    if (p.combat.sHold > 0 && drawn === 0) p.slingFrom = this.time;
    for (const ev of fought) this.onCombat(p, ev);
    const out = [];
    const stood = p.m.grounded && !p.m.ride; // a rider's feet are on the Coil, and the line takes them off it
    stepMover(p.m, moved, dt, this.level, {
      capY: this.capY,
      pick: this.pickFor(p),
      out,
      coil: this.coilCtx(),
      onArrive: (m, h) => this.onHookArrive(p, h),
    });
    if (out.includes('ride')) this.events.push({ type: 'rideLand', player: p.id, x: r2(p.m.x), y: r2(p.m.y), z: r2(p.m.z) });
    if (out.includes('hook') && p.m.hook) {
      this.events.push({ type: 'harpoonStick', player: p.id, on: p.m.hook.on ?? 'world', x: r2(p.m.hook.x), y: r2(p.m.hook.y), z: r2(p.m.hook.z) });
      pullOnHook(this, p, stood);
    }

    // Never stranded: with no rounds and no bones, a round slowly comes back on the ground.
    if (p.m.rounds === 0 && p.bones === 0 && p.m.grounded) {
      p.trickle = (p.trickle ?? 0) + dt;
      if (p.trickle >= c.checkpoint.trickleTime) {
        p.trickle = 0;
        p.m.rounds = 1;
      }
    } else {
      p.trickle = 0;
    }

    this.fallRules(p);
  }

  updateBones(dt) {
    const c = this.cfg.player;
    const k = this.cfg.bone;
    for (const b of [...this.bones]) {
      b.age += dt;
      const burst = b.home && b.age < k.burstTime;
      let nearest = null;
      let nd = b.home ? k.homeRange : c.magnetRange;
      for (const p of this.players.values()) {
        if (p.downed || p.bot) continue;
        const d = Math.hypot(p.m.x - b.x, p.m.y + 1 - b.y, p.m.z - b.z);
        if (d < nd) { nd = d; nearest = p; }
      }
      if (nearest && (nd < c.pickupRange)) {
        nearest.bones += 1;
        this.bones = this.bones.filter((o) => o !== b);
        this.events.push({ type: 'pickup', player: nearest.id, amount: 1, x: r2(b.x), y: r2(b.y), z: r2(b.z) });
        continue;
      }
      if (burst || (b.home && !nearest)) {
        // The burst, or a burst bone with nobody near: it slows and hangs in the air.
        const drag = Math.exp(-k.drag * dt);
        b.vx *= drag; b.vy = b.vy * drag - (burst ? k.gravity * dt : 0); b.vz *= drag;
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
        continue;
      }
      if (nearest) {
        b.speed = Math.min(k.homeMax, b.speed + k.homeAccel * dt);
        const step = Math.min(nd, b.speed * dt) / nd;
        b.x += (nearest.m.x - b.x) * step;
        b.y += (nearest.m.y + 1 - b.y) * step;
        b.z += (nearest.m.z - b.z) * step;
        b.rest = false;
        b.floor = undefined;
        continue;
      }
      if (b.rest) continue;
      b.vy -= 18 * dt;
      b.y += b.vy * dt;
      if (b.floor === undefined) b.floor = this.floorBelow(b.x, b.y, b.z);
      if (b.y <= b.floor + 0.25) {
        b.y = b.floor + 0.25;
        b.rest = true;
      }
    }
  }

  floorBelow(x, y, z) {
    let top = -Infinity;
    for (const box of this.level.boxes) {
      if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) continue;
      if (box.maxY <= y + 1 && box.maxY > top) top = box.maxY;
    }
    return top === -Infinity ? 0 : top;
  }

  updateRevive(dt) {
    const c = this.cfg;
    for (const p of this.players.values()) {
      if (!p.downed) continue;
      const helper = [...this.players.values()].find((o) => o !== p && !o.downed && (!o.bot || this.kiteRevives > 0)
        && Math.hypot(o.m.x - p.m.x, o.m.y - p.m.y, o.m.z - p.m.z) <= c.player.reviveRange);
      p.reviveT = helper ? p.reviveT + dt : Math.max(0, p.reviveT - dt);
      p.reviveNeed = helper?.bot ? c.bot.reviveTime : c.player.reviveTime;
      if (p.reviveT >= p.reviveNeed) {
        if (helper?.bot) this.kiteRevives -= 1;
        this.revive(p);
      }
    }
    const all = [...this.players.values()];
    if (all.length && all.every((p) => p.downed)) {
      this.teamDownT += dt;
      if (this.teamDownT >= c.checkpoint.teamReviveDelay) {
        this.teamDownT = 0;
        for (const p of all) {
          this.revive(p, c.checkpoint.teamReviveHp);
          this.respawn(p);
        }
        const left = noteWipe(this);
        // A short breath: nothing is on top of you as you come back. But the fight starts over,
        // with what you were carrying gone. Only this fight: no climb is ever lost.
        for (const e of this.enemies) {
          e.state = e.link > 0 ? 'link' : 'rest';
          e.t = 2.5;
          e.hp = e.maxHp;
          if (e.armorMax) e.armor = e.armorMax;
          if (e.chain) { e.chain.state = 'rest'; e.chain.t = 2.5; }
        }
        if (this.coil?.alive && this.coil.lit >= 0) this.coil.plates[this.coil.lit] = this.cfg.coil.plateHp;
        for (const p of all) p.bones = 0;
        this.mercy += 1;
        this.events.push({ type: 'teamRestart', left });
      }
    } else {
      this.teamDownT = 0;
    }
  }

  updateBotPresence(dt) {
    const humans = this.humans().length;
    if (humans === 1 && !this.bot()) {
      this.aloneT += dt;
      if (this.aloneT >= this.botJoinDelay) this.makePlayer('bot', 'Kite', true);
    }
    if (humans === 0 && this.bot()) this.players.delete('bot');
  }

  step(dt = 1 / this.cfg.tickHz) {
    this.tick += 1;
    // A film between levels: everything holds still, the run's clock too, while it plays.
    if (filmPaused(this)) {
      pauseCloak(this); // the cloak's few tick-clock timers hold still too: server/cloak.js
      stepFilm(this, dt);
      return;
    }
    this.time += dt;
    this.updateBotPresence(dt);
    if (!this.over) {
      updatePulls(this, dt);
      for (const p of this.players.values()) {
        if (p.bot) updateBot(this, p, dt);
        else {
          this.stepPlayer(p, dt);
          if (p.queue.length > QUEUE_TARGET) this.stepPlayer(p, dt);
        }
      }
      updateCloak(this, dt); // before the monsters: it sets each one's clock
      updateEnemies(this, dt);
      this.updateShots(dt);
      if (this.coil) updateCoil(this, dt);
      // Riders are where the body has them now that it has moved. Bots and idle players too.
      const coil = this.coilCtx();
      for (const p of this.players.values()) if (p.m.ride && coil) placeRider(p.m, coil);
      this.updateBones(dt);
      this.updateRevive(dt);
      this.updateSection(dt);
      updateDefeat(this); // after anything that could have won it: server/defeat.js
      updateAssist(this, dt); // help with the climb: server/assist.js
    } else if (this.over === 'defeat') holdStorm(this, dt);
    updateFilms(this, dt); // last, so an event and the film it starts go out in one snapshot
  }

  snapshot() {
    const s = this.sectionDef();
    const msg = {
      t: 'state',
      tick: this.tick,
      section: this.section,
      name: s.name,
      hint: s.hint,
      capY: this.capY,
      over: this.over,
      result: this.result ?? null, // the numbers on the defeat screen, for whoever arrives late too
      time: Math.round(this.time),
      lantern: this.lantern,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        slot: p.slot,
        bot: p.bot,
        hp: Math.ceil(p.hp),
        bones: p.bones,
        downed: p.downed,
        seq: p.seq,
        atk: p.bot ? null : packCombat(p.combat),
        // While the band's drawn, where at: the partner's figure aims it there, not straight ahead.
        sa: p.combat.sDn === 1 ? [r1(p.last.ax), r1(p.last.ay), r1(p.last.az)] : undefined,
        reloading: p.reloadT > 0,
        revive: r2(p.reviveT / (p.reviveNeed ?? this.cfg.player.reviveTime)),
        bleed: p.downed ? Math.ceil(this.cfg.checkpoint.downedTimeout - p.downT) : 0,
        stats: p.stats,
        pc: r2(p.pullCd ?? 0),
        m: packMover(p.m),
        ...cloakRow(this, p),
      })),
      enemies: this.enemies.map((e) => cloakWire(e, enemyWire(e))),
      bones: this.bones.map((b) => ({ id: b.id, x: r2(b.x), y: r2(b.y), z: r2(b.z) })),
      coil: this.coil ? coilWire(this.coil) : null,
      kite: this.kiteRevives,
      film: filmWire(this), // the film between levels, if one is waiting or playing: server/films.js
      fdone: filmsDone(this),
      events: this.events,
    };
    this.events = [];
    return msg;
  }
}
