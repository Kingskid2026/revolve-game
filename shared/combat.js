// The attack and dodge state machine. Pure and deterministic, in whole ticks, so the
// server and the predicting client walk through it identically: same clicks in, same
// steps, hops, hangs and dashes out. Whether a blow lands is the server's business;
// this only says when a blow is live.
//
// stepCombat() runs just before stepMover() on both sides, and returns the input
// stepMover should use. It lives apart from sim.js so movement and combat don't tangle.
import { CONFIG } from './config.js';
import { dropAt } from './sim.js';

const M = CONFIG.melee;
const S = CONFIG.shot;
const D = CONFIG.dodge;
const P = CONFIG.player;
const ticks = (s) => Math.max(1, Math.round(s * CONFIG.tickHz));
const TICK = 1 / CONFIG.tickHz;

export const MOVES = {};
const BY_ID = [null];
for (const [name, mv] of Object.entries(M.moves)) {
  const t = { ...mv, name, windT: ticks(mv.wind), activeT: ticks(mv.active), recoverT: ticks(mv.recover), stepTicks: mv.stepT ? ticks(mv.stepT) : 0 };
  MOVES[name] = t;
  BY_ID[mv.id] = t;
}
const CHAIN = [null, MOVES.slash, MOVES.cross, MOVES.launcher];
const BUFFER = ticks(M.buffer);
const CHAIN_T = ticks(M.chain);
const REEL_AFTER = ticks(M.reelAfter);
const DODGE_T = ticks(D.time);
const DODGE_INV = ticks(D.invulnerable);
const DODGE_CD = ticks(D.cooldown);
const PULL_T = ticks(S.pull);
const STRETCH_T = ticks(S.stretch);
const STOW_T = ticks(S.stow);
// The slingshot's clock, in ticks, for whoever draws it.
export const SLING = { PULL_T, STRETCH_T, STOW_T };

// What a bone does, let go at this much of a full stretch (0 a tap, 1 full). Shared, so the
// predicting client flies the same bone the server does.
export function shotPower(charge) {
  const k = Math.max(0, Math.min(1, charge));
  const full = k >= 1;
  return {
    k,
    full,
    damage: Math.round(S.tapDamage + (S.damage - S.tapDamage) * k),
    speed: S.tapSpeed + (S.speed - S.tapSpeed) * k,
    move: full ? 'shotFull' : 'shot',
    power: full ? 0.7 : 0.3 + 0.2 * k,
  };
}

// How long after a bone the next can go, seconds. A tap has to wait longest and a full stretch least,
// so drawing to full is the best way to fight as well as the best use of a bone. Counting the
// stretch, taps do about 20 damage a second, half draws 24, full draws 28 (CONFIG.shot).
export function shotCooldown(charge) {
  const k = Math.max(0, Math.min(1, charge));
  return S.tapCooldown + (S.cooldown - S.tapCooldown) * k;
}

// The band goes slack and nothing fires: a blow, or a client that's gone quiet mid-draw.
export function spoilSling(c) {
  c.sDn = 0; c.sQ = 0; c.sHold = 0;
}
// sDn while the button's held through a swing: the knife hand let go of the band. Letting go now
// fires nothing. Still holding once the swing's over, it stretches again from slack; a fresh press
// is a fresh draw. A shot let go before the swing waits for it to end.
const SPOILT = 2;

const WIND = 1;
const ACTIVE = 2;
const RECOVER = 3;
export const PHASE = { WIND, ACTIVE, RECOVER };

// The slingshot: sOut ticks until it goes back in the cloak (0: it's in there), sPull ticks of
// pulling it out still to go, sHold ticks the band has been stretched, sDn the button is down (2:
// held through a swing, SPOILT), sQ a shot is waiting to go (let go while it was still coming out,
// the next bone loading, or a swing finishing).
export function newCombat() {
  return { mv: 0, ph: 0, T: 0, chain: 0, chainT: 0, buf: 0, rel: 0, airN: 0, airDash: 0, dodgeT: 0, invT: 0, dodgeCd: 0, shotCd: 0, stepT: 0, dx: 0, dz: 0, sOut: 0, sPull: 0, sHold: 0, sDn: 0, sQ: 0 };
}

const r3 = (v) => Math.round(v * 1000) / 1000;
export function packCombat(c) {
  return [c.mv, c.ph, c.T, c.chain, c.chainT, c.buf, c.rel, c.airN, c.airDash, c.dodgeT, c.invT, c.dodgeCd, c.shotCd, c.stepT, r3(c.dx), r3(c.dz), c.sOut, c.sPull, c.sHold, c.sDn, c.sQ];
}
export function unpackCombat(a, c = newCombat()) {
  [c.mv, c.ph, c.T, c.chain, c.chainT, c.buf, c.rel, c.airN, c.airDash, c.dodgeT, c.invT, c.dodgeCd, c.shotCd, c.stepT, c.dx, c.dz, c.sOut = 0, c.sPull = 0, c.sHold = 0, c.sDn = 0, c.sQ = 0] = a;
  return c;
}

export const moveOf = (c) => BY_ID[c.mv] ?? null;
export const isInvulnerable = (c) => c.invT > 0;

// Taking a hit knocks you out of a chain, unless you're already flying through something.
// It spoils a draw too: the band goes slack and nothing fires. Still holding, it stretches again.
export function interruptCombat(c) {
  const mv = moveOf(c);
  if (mv?.name === 'reel') return;
  c.mv = 0; c.ph = 0; c.T = 0; c.stepT = 0;
  c.chain = 0; c.chainT = 0; c.buf = 0;
  spoilSling(c);
}

// ---- the slingshot ----
// press: the button went down since the last step (a tap shorter than a step still counts).
// held: it's down now. Out of the cloak first, then the band, then the bone. Movement isn't touched.
function stepSling(c, press, held, out) {
  if (c.sPull > 0) {
    c.sPull -= 1;
    if (c.sPull === 0) {
      c.sOut = STOW_T;
      out?.push({ e: 'sling', what: 'out' });
    }
  }
  if (c.sDn === SPOILT && (press || !held || !c.mv)) c.sDn = 0;
  if ((press || held) && !c.sDn) {
    c.sDn = 1;
    c.sHold = 0;
    if (!c.sOut && !c.sPull) {
      c.sPull = PULL_T;
      out?.push({ e: 'sling', what: 'reach' });
    }
  }
  if (c.sDn === 1) {
    if (!held) {
      c.sDn = 0;
      c.sQ = 1;
    } else if (!c.sPull && !c.shotCd && !c.mv && c.sHold < STRETCH_T) {
      // The band only stretches with it out, a bone loaded, and the knife hand free.
      c.sHold += 1;
      if (c.sHold === STRETCH_T) out?.push({ e: 'sling', what: 'full' });
      else if (c.sHold % S.creakEvery === 1) out?.push({ e: 'sling', what: 'creak', k: c.sHold / STRETCH_T });
    }
  }
  if (c.sQ && !c.sPull && !c.shotCd && !c.mv) {
    out?.push({ e: 'shot', charge: c.sHold / STRETCH_T, hold: c.sHold });
    c.shotCd = ticks(shotCooldown(c.sHold / STRETCH_T));
    c.sQ = 0;
    c.sHold = 0;
  }
  if (c.sDn || c.sQ) {
    if (c.sOut) c.sOut = STOW_T;
  } else if (c.sOut > 0) {
    c.sOut -= 1;
    if (c.sOut === 0) out?.push({ e: 'sling', what: 'stow' });
  }
}

function pickMove(c, m) {
  const h = m.hook;
  const speed = Math.hypot(m.vx, m.vy, m.vz);
  if (((h && !h.hang) || c.rel > 0) && speed >= MOVES.reel.minSpeed) return MOVES.reel;
  if (!m.grounded && !h) return MOVES.air;
  return CHAIN[c.chainT > 0 ? (c.chain % 3) + 1 : 1];
}

// How far down your aim points, 0 level or up, 1 steeply down.
function aimDown(m, inp) {
  const dy = inp.ay - (m.y + P.chest);
  const flat = Math.hypot(inp.ax - m.x, inp.az - m.z);
  return Math.max(0, Math.min(1, -dy / (Math.hypot(dy, flat) || 1) / 0.7));
}

function startActive(c, m, inp, mv) {
  c.ph = ACTIVE;
  c.T = mv.activeT;
  c.stepT = mv.stepTicks;
  if (m.hook) return;
  if (mv.hop && !m.ride) { // on its back, the launcher is just a harder blow
    m.vy = mv.hop;
    m.grounded = false;
    m.coyote = 0;
  }
  if (mv.name === 'air') {
    const dl = Math.hypot(inp.ax - m.x, inp.az - m.z) || 1;
    m.vx += ((inp.ax - m.x) / dl) * mv.drift;
    m.vz += ((inp.az - m.z) / dl) * mv.drift;
    m.vy = -(mv.diveMin + (mv.diveMax - mv.diveMin) * aimDown(m, inp));
  }
}

// out, if given, collects what happened this step: {e:'start'|'active'|'dodge'|'shot'|'sling', ...}.
// inp.sling is the slingshot button held; an act of 'shot' says it went down.
export function stepCombat(c, m, inp, out = null, level = null) {
  const act = inp.act ?? [];
  const h = m.hook;
  if (h && !h.hang) c.rel = REEL_AFTER;
  else if (c.rel > 0) c.rel -= 1;
  if (m.grounded || h) { c.airN = 0; c.airDash = 0; }
  if (c.dodgeCd > 0) c.dodgeCd -= 1;
  if (c.shotCd > 0) c.shotCd -= 1;
  if (c.invT > 0) c.invT -= 1;
  if (c.buf > 0) c.buf -= 1;
  if (act.includes('attack')) c.buf = BUFFER;
  stepSling(c, act.includes('shot'), !!inp.sling, out);

  // ---- the dodge beats everything ----
  if (act.includes('dodge') && c.dodgeT === 0 && c.dodgeCd === 0 && !m.climb && (m.grounded || h || c.airDash < D.airUses)) {
    const fx = Math.sin(inp.yaw);
    const fz = Math.cos(inp.yaw);
    let wx = fx * inp.mx - fz * inp.mz;
    let wz = fz * inp.mx + fx * inp.mz;
    const wl = Math.hypot(wx, wz);
    if (wl > 0.01) { wx /= wl; wz /= wl; } else { wx = -fx; wz = -fz; } // no keys: step back
    if (!m.grounded && !h) c.airDash += 1;
    m.hook = null;
    m.pull = null; // a dash breaks free of a pull
    c.dx = wx; c.dz = wz;
    c.dodgeT = DODGE_T;
    c.invT = DODGE_INV;
    c.dodgeCd = DODGE_CD;
    // Cancels a swing, but the chain waits for you on the far side.
    if (c.mv && c.chain) c.chainT = CHAIN_T;
    c.mv = 0; c.ph = 0; c.T = 0; c.stepT = 0;
    out?.push({ e: 'dodge', dx: wx, dz: wz });
  }
  if (c.dodgeT > 0) {
    const first = c.dodgeT === DODGE_T;
    c.dodgeT -= 1;
    let sp = c.dodgeT === 0 ? D.exit : D.speed;
    // Ran into a wall: the dash is over, and you don't grind on it.
    if (!first && m.vx * c.dx + m.vz * c.dz < D.speed * D.wallStop) { c.dodgeT = 0; sp = 0; }
    // A drop within this tick's reach, or the slide after it: stop on this side of it.
    if (level && m.grounded && sp > 0) {
      const reach = sp * TICK + (D.exit * D.exit) / (2 * P.groundAccel);
      for (let k = 1; k <= 5; k++) {
        const q = reach * (k / 5);
        if (dropAt(level, m.x + c.dx * q, m.y, m.z + c.dz * q) > D.edgeDrop) { sp = 0; c.dodgeT = 0; break; }
      }
    }
    m.vx = c.dx * sp;
    m.vz = c.dz * sp;
    if (!m.grounded && m.vy < 0) m.vy = 0;
    return { ...inp, mx: 0, mz: 0 };
  }

  // ---- the move in progress ----
  let mv = moveOf(c);
  if (mv) {
    // A dive lasts until it lands, and the landing is a blow of its own.
    if (mv.name === 'air' && c.ph === ACTIVE && !m.hook && !m.ledge) {
      if (m.grounded) {
        out?.push({ e: 'quake' });
        c.ph = RECOVER;
        c.T = mv.recoverT + 1;
      } else if (c.T === 1) c.T = 2;
    }
    c.T -= 1;
    if (c.T <= 0) {
      if (c.ph === WIND) startActive(c, m, inp, mv);
      else if (c.ph === ACTIVE) { c.ph = RECOVER; c.T = mv.recoverT; }
      else {
        if (mv.name === 'slash' || mv.name === 'cross') c.chainT = CHAIN_T;
        else { c.chain = 0; c.chainT = 0; }
        c.mv = 0; c.ph = 0; c.T = 0;
        mv = null;
      }
    }
  } else if (c.chainT > 0) {
    c.chainT -= 1;
    if (c.chainT === 0) c.chain = 0;
  }

  // ---- the next one ----
  if (!mv && c.buf > 0 && !m.climb) {
    mv = pickMove(c, m);
    c.buf = 0;
    c.mv = mv.id;
    c.ph = WIND;
    c.T = mv.windT;
    c.stepT = 0;
    if (mv === MOVES.slash || mv === MOVES.cross || mv === MOVES.launcher) c.chain = CHAIN.indexOf(mv);
    else { c.chain = 0; c.chainT = 0; }
    if (mv === MOVES.air) c.airN += 1;
    // The knife hand lets go of the band: that draw is spoilt (see SPOILT).
    c.sHold = 0;
    if (c.sDn) c.sDn = SPOILT;
    out?.push({ e: 'start', move: mv.name, chain: c.chain });
  }
  if (!mv) return inp;

  if (c.ph === ACTIVE) out?.push({ e: 'active', move: mv.name, first: c.T === mv.activeT, last: c.T === 1 });

  // ---- what the move does to your body ----
  if (m.hook) return inp;
  if (mv.name === 'air') {
    // The hang: gravity pays nothing while you wind up, and sideways drift bleeds off.
    if (c.ph === WIND && c.airN <= mv.hangs) {
      m.vy = P.gravity * TICK;
      m.vx *= 0.72;
      m.vz *= 0.72;
    }
    return inp;
  }
  if (mv.name === 'reel') return inp;
  if (c.stepT > 0) {
    c.stepT -= 1;
    m.vx = Math.sin(inp.yaw) * mv.step;
    m.vz = Math.cos(inp.yaw) * mv.step;
    return m.grounded ? { ...inp, mx: 0, mz: 0 } : inp;
  }
  const k = c.ph === RECOVER ? Math.max(mv.moveScale, 0.65) : mv.moveScale;
  return { ...inp, mx: inp.mx * k, mz: inp.mz * k };
}
