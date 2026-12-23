// The cloak, the perfect dash and the lantern-spirit: the server's side of all three.
// Tap the cloak to flick it: whatever is in front is dazed for a moment. Tap it as a blow
// lands and the blow is deflected: a crack across the attacker's mask, and enough cracks leave
// it open for a finisher. Hold it and it stiffens like canvas while its cloth lasts.
// Only blows that warn with a white-gold glint can be caught (src.parry). Red ink (src.red)
// goes through the cloak: those are for the dash.
// Dashing through a blow at the last moment slows that one monster, and nobody else.
// A downed sibling's lantern-spirit rises for a few seconds, and a flick of the other's cloak, or a
// blade blow that reaches it, brings them back.
// Presses are judged against what the player saw, not when they reach the server: each input says
// which snapshot was on screen, and a blow that lands waits for a press that may be on its way.
// None of this changes how anyone moves, so none of it needs predicting.

import { filmSafe } from './films.js';

const r2 = (v) => Math.round(v * 100) / 100;

export function newCloak() {
  // lag: how far behind the server the player's screen runs, s. seen: this input's moment, as they
  // saw it. armS: the last press, waiting for a blow to land on it. perfect: blows that would have
  // landed within a moment of this dash.
  return { cloth: 1, torn: false, usedAt: -100, lockUntil: -100, armS: null, heldT: 0, guard: false, pending: [], lag: 0, seen: 0, perfect: null };
}

// The cloak's clock: server seconds, counted in ticks, the same as a snapshot's tick.
const clock = (game) => game.tick / game.cfg.tickHz;

// When the moment the player was looking at happened, on the server's clock. vt is the tick of the
// snapshot they were drawing; the monsters are drawn drawLag behind that. Never more than rewind back.
function seenAt(game, inp) {
  const C = game.cfg.cloak;
  const t = clock(game);
  if (!(inp.vt > 0)) return t;
  return t - Math.min(C.rewind, Math.max(0, t - (inp.vt / game.cfg.tickHz - C.drawLag)));
}

// How long a blow that has landed waits for this player's press. Their lag, and for a glint blow
// the late window too.
const holdFor = (game, k, parry) => Math.min(game.cfg.cloak.maxHold, k.lag + (parry ? game.cfg.cloak.late + 1 / game.cfg.tickHz : 0));

// Which way a player is facing: the way they look.
function facingTo(p, x, z) {
  const fx = Math.sin(p.last.yaw ?? 0);
  const fz = Math.cos(p.last.yaw ?? 0);
  const dx = x - p.m.x;
  const dz = z - p.m.z;
  const d = Math.hypot(dx, dz) || 1;
  return (dx * fx + dz * fz) / d;
}

const alive = (game, e) => Boolean(e) && game.enemies.includes(e);
const committed = (e) => e.state === 'pounce' || e.state === 'lunge' || e.state === 'dive' || e.state === 'launched' || (e.chain && e.chain.state === 'bite');
const red = (e) => (e.kind === 'flyer' && e.state === 'wind') || (e.chain && e.chain.state === 'rear');

// ---------- input ----------
// One input from the player: the press, and whether the key is still held.
export function cloakInput(game, p, inp) {
  const C = game.cfg.cloak;
  const k = p.cloak;
  k.held = Boolean(inp.guard);
  const t = clock(game);
  k.seen = seenAt(game, inp);
  // The lag rises at once and falls slowly, so a blow never waits less than a recent press needed.
  const lag = t - k.seen;
  if (inp.vt > 0) k.lag = lag > k.lag ? lag : k.lag + (lag - k.lag) * 0.05;
  if (!inp.act?.includes('block')) return;
  // A downed partner's spirit doesn't care about timing.
  spiritTouch(game, p);
  // Shut: a press that didn't deflect closes the cloak for a moment, and hammering keeps it shut.
  if (t < k.lockUntil) {
    k.lockUntil = Math.max(k.lockUntil, t + C.mash);
    return;
  }
  if (k.cloth < C.tapCost * 0.5) return; // nothing left to flick with
  k.cloth = Math.max(0, k.cloth - C.tapCost);
  k.usedAt = game.time;
  k.lockUntil = t + C.lockout;
  // A blow that already landed and is waiting: did they press as they saw it land?
  const i = k.pending.findIndex((b) => b.src.parry && k.seen - b.at >= -C.early && k.seen - b.at <= C.late);
  if (i >= 0) {
    const [blow] = k.pending.splice(i, 1);
    deflect(game, p, blow.src, k.seen - blow.at > C.clean ? blow.amount : 0);
    return;
  }
  k.armS = k.seen; // a blow landing soon enough after this is turned away
  flick(game, p);
}

// The flick: the nearest thing in front that isn't already coming at you is dazed.
function flick(game, p) {
  const F = game.cfg.cloak.flick;
  let best = null;
  let bd = F.range;
  for (const e of game.enemies) {
    if (committed(e) || red(e) || (e.dazeImmune ?? 0) > game.time) continue;
    const d = Math.hypot(e.x - p.m.x, e.y - (p.m.y + 1), e.z - p.m.z) - e.r;
    if (d > bd) continue;
    if (d > 0.6 && facingTo(p, e.x, e.z) < F.facing) continue;
    best = e;
    bd = d;
  }
  game.events.push({ type: 'flick', player: p.id, target: best?.id });
  if (!best) return;
  best.dazeT = Math.max(best.dazeT ?? 0, F.daze);
  best.dazeImmune = game.time + F.immune;
  best.dazeBy = p.slot;
  game.events.push({ type: 'daze', id: best.id, by: p.id, x: r2(best.x), y: r2(best.y), z: r2(best.z) });
}

// ---------- a blow arriving ----------
// Called by hurtPlayer for a blow with a source. True if the cloak has it: blocked, deflected,
// or held back for a press that may still be on its way.
export function catchBlow(game, p, amount, kx, ky, kz, src) {
  const C = game.cfg.cloak;
  const k = p.cloak;
  if (!k || p.bot || src.resolved) return false;
  const t = clock(game);
  const from = src.e ?? src;
  const front = Number.isFinite(from.x) && facingTo(p, from.x, from.z) >= C.guard.facing;
  if (src.red) {
    if (k.guard && front) {
      // Red ink goes straight through the canvas.
      k.cloth = 0;
      k.torn = true;
      k.guard = false;
      game.events.push({ type: 'guardBreak', player: p.id });
      return false;
    }
    // It waits as long as their screen lags, for a dash they may already have made.
    return hold(game, k, amount, kx, ky, kz, src, t, holdFor(game, k, false));
  }
  if (!src.parry) return false;
  if (k.guard && front) {
    k.cloth = Math.max(0, k.cloth - amount * C.guard.hitCost);
    k.usedAt = game.time;
    p.m.vx += kx * C.guard.knock;
    p.m.vz += kz * C.guard.knock;
    game.events.push({ type: 'guarded', player: p.id, x: r2(from.x), y: r2(from.y), z: r2(from.z) });
    if (k.cloth <= 0) {
      k.torn = true;
      k.guard = false;
      game.events.push({ type: 'clothOut', player: p.id });
    }
    return true;
  }
  // Pressed, as they saw it, just before it landed.
  if (k.armS !== null && t - k.armS <= C.early) {
    k.armS = null;
    deflect(game, p, src, 0);
    return true;
  }
  // Everyone's first try counts too: the blow waits for a press that may be on its way.
  return hold(game, k, amount, kx, ky, kz, src, t, holdFor(game, k, true));
}

function hold(game, k, amount, kx, ky, kz, src, t, wait) {
  if (wait < 0.5 / game.cfg.tickHz) return false;
  k.pending.push({ amount, kx, ky, kz, src, at: t, until: t + wait });
  return true;
}

// chipOf: the blow's damage, when the press came late enough to take a chip of it.
function deflect(game, p, src, chipOf) {
  const C = game.cfg.cloak;
  const k = p.cloak;
  k.cloth = Math.min(1, k.cloth + C.tapCost); // a deflect costs nothing
  k.lockUntil = -100; // and the cloak is ready for the next one straight away
  const e = alive(game, src.e) && !src.bolt ? src.e : null;
  const at = e ?? src;
  const ev = { type: 'deflect', player: p.id, target: e?.id, x: r2((at.x + p.m.x) / 2), y: r2((at.y + p.m.y + 1.1) / 2), z: r2((at.z + p.m.z) / 2) };
  // Slightly late still stops it, but not all of it. Not while they wait at a level's start for
  // their partner, or in a film: nothing hurts them there (server/films.js).
  if (chipOf > 0) ev.late = 1;
  if (chipOf > 0 && !filmSafe(game, p)) {
    const chip = Math.max(1, Math.round(chipOf * C.chip));
    p.hp = Math.max(1, p.hp - chip);
    p.lastHurt = game.time;
    game.events.push({ type: 'hurt', target: p.id, amount: chip, chip: 1 });
  }
  if (e) {
    const dx = e.x - p.m.x;
    const dz = e.z - p.m.z;
    const d = Math.hypot(dx, dz) || 1;
    e.vx = (dx / d) * C.deflect.knock;
    e.vz = (dz / d) * C.deflect.knock;
    e.vy = Math.max(e.vy ?? 0, C.deflect.up);
    e.hit = true; // the blow is spent
    if (e.kind === 'drone') {
      e.state = 'rest';
      e.t = C.deflect.daze;
      e.stun = 0.15;
    } else if (e.kind === 'crawler' && !e.air) {
      e.state = 'rest';
      e.t = Math.max(e.t, C.deflect.daze);
    }
    const need = C.cracks[e.kind];
    if (need) {
      e.cracks = Math.min(need, (e.cracks ?? 0) + 1);
      e.crackAt = game.time;
      ev.crack = e.cracks;
      if (e.cracks >= need && !(e.open > 0)) {
        e.open = C.open;
        e.openBy = p.slot;
        ev.open = 1;
      }
    }
  }
  game.events.push(ev);
}

// ---------- a blow landing on a monster ----------
// A broken mask takes the next blade blow, from either of you, much harder. Then it heals.
export function finisherBlow(game, e, by, amount, type) {
  if (!(e.open > 0) || !by || type === 'shot') return amount;
  e.open = 0;
  e.cracks = 0;
  game.events.push({ type: 'finisher', id: e.id, by: by.id, x: r2(e.x), y: r2(e.y), z: r2(e.z) });
  return amount * game.cfg.cloak.finisher;
}

// ---------- the perfect dash ----------
// How soon a committed blow would reach where the player is, s. Null for anything not mid-attack.
function contactIn(game, e, p) {
  const c = game.cfg;
  let speed = 0;
  let reach = 0;
  if (e.kind === 'crawler' && e.state === 'pounce' && !e.hit) { speed = c.crawler.pounceSpeed; reach = c.crawler.hitRange; }
  else if (e.kind === 'drone' && e.state === 'lunge' && !e.hit) { speed = c.drone.lungeSpeed; reach = c.drone.hitRange; }
  else if (e.kind === 'flyer' && e.state === 'dive' && !e.hit) { speed = c.flyer.diveSpeed; reach = c.flyer.hitRange; }
  else if (e.kind === 'centipede' && e.link === 0 && e.chain?.state === 'bite' && !e.chain.hit) { speed = c.centipede.biteSpeed; reach = c.centipede.hitRange; }
  else return null;
  return Math.max(0, Math.hypot(p.m.x - e.x, p.m.y + 1 - e.y, p.m.z - e.z) - reach) / speed;
}

function slowOne(game, p, src) {
  const e = src?.e;
  if (!alive(game, e)) return;
  const head = e.chain?.links[0] ?? e;
  head.slowT = game.cfg.cloak.slow.time;
  head.slowBy = p.slot;
  game.events.push({ type: 'perfectDash', player: p.id, target: head.id, x: r2(head.x), y: r2(head.y), z: r2(head.z) });
}

// A dash starts. Whether it is at the last moment is decided now, as the player saw it, not by
// when a blow happens to meet it: a dash carries you so far so fast that any dodge meets its blow early.
export function dashStart(game, p) {
  const k = p.cloak;
  if (!k || p.bot) return;
  const C = game.cfg.cloak;
  const t = clock(game);
  const S = k.seen || t;
  const tick = 1 / game.cfg.tickHz;
  // Blows that landed while the press was on its way: on their screen the dash came first.
  for (let i = k.pending.length - 1; i >= 0; i--) {
    const b = k.pending[i];
    if (S > b.at + tick || b.at - S > game.cfg.dodge.invulnerable) continue;
    k.pending.splice(i, 1);
    if (!p.dodgedT || game.time - p.dodgedT > 0.25) game.events.push({ type: 'dodged', player: p.id });
    p.dodgedT = game.time;
    p.combat.dodgeCd = 0;
    if (b.at - S <= C.slow.within) slowOne(game, p, b.src);
  }
  // Blows still coming: the ones that would reach them within the moment.
  k.perfect = { until: t + game.cfg.dodge.invulnerable + tick, ids: new Set() };
  for (const e of game.enemies) {
    const at = contactIn(game, e, p);
    if (at !== null && at + (t - S) <= C.slow.within) k.perfect.ids.add(e.id);
  }
}

// Through a blow while the dash is untouchable: if the dash began at the last moment before it,
// the one that missed runs slow.
export function perfectDash(game, p, src) {
  const k = p.cloak;
  const e = src?.e;
  if (!k?.perfect || !e || clock(game) > k.perfect.until || !k.perfect.ids.has(e.id)) return;
  slowOne(game, p, src);
}

// ---------- the lantern-spirit ----------
// Its clock is p.spiritT, not how long they've been down: it runs only while the body lies where it
// will stay (server/game.js). Not while it's falling, and not from a hard landing it's about to be
// carried back to the lantern from: there, where it ends up, is where it rises.
export function spiritAt(game, p) {
  const S = game.cfg.cloak.spirit;
  const k = Math.min(1, Math.max(0, ((p.spiritT ?? 0) - S.after) / S.rise));
  return { x: p.m.x, y: p.m.y + 0.6 + S.height * (1 - (1 - k) * (1 - k)), z: p.m.z };
}

// Up for a few seconds, then it settles back, and standing beside them is the way.
const spiritUp = (game, p) => p.downed && (p.spiritT ?? 0) >= game.cfg.cloak.spirit.after && (p.spiritT ?? 0) < game.cfg.cloak.spirit.after + game.cfg.cloak.spirit.last;

function lift(game, p, o, s) {
  game.revive(o, game.cfg.cloak.spirit.hp);
  game.events.push({ type: 'spiritFlick', by: p.id, target: o.id, x: r2(s.x), y: r2(s.y), z: r2(s.z) });
}

// A press of the cloak near enough: they're back. Forgiving on purpose: no timing, a wide reach.
export function spiritTouch(game, p) {
  if (p.downed) return;
  const S = game.cfg.cloak.spirit;
  for (const o of game.players.values()) {
    if (o === p || !spiritUp(game, o)) continue;
    const s = spiritAt(game, o);
    if (Math.hypot(s.x - p.m.x, s.y - (p.m.y + 1), s.z - p.m.z) > S.reach) continue;
    lift(game, p, o, s);
  }
}

// A blade blow brings them back only if it reaches the spirit, by the same test as a monster.
// ox..oz: where the blow comes from, dir: which way, range and arc: the move's.
export function spiritStrike(game, p, ox, oy, oz, dir, range, arc) {
  if (p.downed) return;
  const S = game.cfg.cloak.spirit;
  for (const o of game.players.values()) {
    if (o === p || !spiritUp(game, o)) continue;
    const s = spiritAt(game, o);
    const dx = s.x - ox;
    const dy = s.y - oy;
    const dz = s.z - oz;
    const d = Math.hypot(dx, dy, dz);
    if (d > range + S.size) continue;
    const facing = (dx * dir[0] + dy * dir[1] * 0.35 + dz * dir[2]) / Math.max(1e-3, Math.hypot(dx, dy * 0.6, dz));
    if (d > 1 && facing < arc) continue;
    lift(game, p, o, s);
  }
}

// ---------- every tick ----------
export function updateCloak(game, dt) {
  const C = game.cfg.cloak;
  const G = C.guard;
  for (const p of game.players.values()) {
    const k = p.cloak;
    if (!k || p.bot) continue;
    // Blows held for a press that never came land now, as they would have.
    const t = clock(game);
    for (let i = 0; i < k.pending.length; i++) {
      const b = k.pending[i];
      if (!p.downed && t < b.until) continue;
      k.pending.splice(i--, 1);
      if (!p.downed) game.hurtPlayer(p, b.amount, b.kx, b.ky, b.kz, { ...b.src, resolved: true });
    }
    if (k.armS !== null && t - k.armS > C.early) k.armS = null;
    k.heldT = k.held && !p.downed ? k.heldT + dt : 0;
    const busy = p.combat?.mv || p.combat?.dodgeT > 0;
    if (k.torn && k.cloth >= G.reopen) k.torn = false;
    const want = k.heldT >= G.after && !busy && !k.torn && k.cloth > 0;
    k.guard = want;
    if (k.guard) {
      k.cloth = Math.max(0, k.cloth - G.drain * dt);
      k.usedAt = game.time;
      if (k.cloth <= 0) {
        k.torn = true;
        k.guard = false;
        game.events.push({ type: 'clothOut', player: p.id });
      }
    } else if (game.time - k.usedAt > G.refillAfter) k.cloth = Math.min(1, k.cloth + G.refill * dt);
  }
  // Each monster's own clock: dazed and broken ones nearly stop, a slowed one runs slow.
  for (const e of game.enemies) {
    let rate = 1;
    if (e.dazeT > 0) { e.dazeT -= dt; rate = Math.min(rate, C.flick.rate); }
    if (e.open > 0) {
      e.open -= dt;
      rate = Math.min(rate, C.openRate);
      if (e.open <= 0) e.cracks = 0;
    } else if (e.cracks > 0 && game.time - (e.crackAt ?? 0) > C.crackHeal) {
      // The mask mends, a crack at a time, if nobody keeps at it.
      e.cracks -= 1;
      e.crackAt = game.time;
    }
    if (e.slowT > 0) { e.slowT -= dt; rate = Math.min(rate, C.slow.rate); }
    e.tk = rate;
  }
}

// ---------- under a film ----------
// The game is paused for a film (server/films.js), and nothing of the cloak may run on or run out
// under it. Most of its timers are on the run's clock or the monsters' own, which hold still then.
// These are on the tick clock, which a film doesn't stop, so each paused tick carries them forward.
export function pauseCloak(game) {
  const tick = 1 / game.cfg.tickHz;
  for (const p of game.players.values()) {
    const k = p.cloak;
    if (!k) continue;
    k.lockUntil += tick;
    if (k.armS !== null) k.armS += tick;
    for (const b of k.pending) { b.at += tick; b.until += tick; }
    if (k.perfect) k.perfect.until += tick;
  }
}

// ---------- on the wire ----------
export function cloakRow(game, p) {
  const k = p.cloak;
  const o = {};
  if (k && !p.bot) {
    if (k.cloth < 1) o.ck = r2(k.cloth);
    if (k.guard) o.gd = 1;
  }
  if (spiritUp(game, p)) o.sp = 1;
  return o;
}

export function cloakWire(e, o) {
  if (e.cracks) o.ck = e.cracks;
  if (e.open > 0) o.op = 1;
  if (e.dazeT > 0) o.dz = 1;
  if (e.slowT > 0) o.sl = e.slowBy + 1;
  return o;
}

// ---------- for tests and films ----------
export function cloakDev(game, p, { down, hp, cloth }) {
  if (Number.isFinite(cloth)) p.cloak.cloth = cloth;
  if (Number.isFinite(hp)) p.hp = hp;
  if (down) game.hurtPlayer(p, 1e4);
}
