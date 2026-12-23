// Kite, the bot partner. It doesn't path-find: it walks with the real movement code
// when it can and zips on a harpoon line when it can't. It helps without carrying:
// it fights weakly, wears plates down but can't break one, and only a human lights
// lanterns, so nothing moves forward unless the human does the work.
import { rayLevel, stepMover } from '../shared/sim.js';
import { coilSurface } from '../shared/coil.js';
import { damagePlate, platePoint } from './enemies.js';
import { isUp } from './coop-strike.js';
import { canPull, startPull } from './coop-pull.js';

const noInput = (yaw) => ({ mx: 0, mz: 0, yaw, ax: 0, ay: 0, az: 0, jump: false, hook: false, act: [] });

function zipToward(game, b, gx, gy, gz, dt, keep) {
  const c = game.cfg.bot;
  const m = b.m;
  const dx = gx - m.x;
  const dy = gy - m.y;
  const dz = gz - m.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  let ux = dx / d;
  let uy = dy / d;
  let uz = dz / d;
  // Something in the way: go up and around the spire instead of through it.
  const look = Math.min(d, 8);
  const hit = rayLevel(game.level, m.x, m.y + 1, m.z, ux, uy, uz, look, game.capY);
  // Not getting closer: stop being polite and go straight there, so it can't get stuck.
  b.zipBest = Math.min(b.zipBest ?? Infinity, d);
  b.zipStuck = d > b.zipBest - 0.2 ? (b.zipStuck ?? 0) + dt : 0;
  if (d < b.zipBest - 0.2) b.zipBest = d;
  if (b.zipStuck > 3) {
    b.zipThrough = 1.5;
    b.zipStuck = 0;
    b.zipBest = d;
  }
  b.zipThrough = Math.max(0, (b.zipThrough ?? 0) - dt);
  if (hit && b.zipThrough <= 0) {
    const r = Math.hypot(m.x, m.z) || 1;
    // Pick the way around that heads toward the goal.
    const tx = m.z / r;
    const tz = -m.x / r;
    const sign = tx * dx + tz * dz >= 0 ? 1 : -1;
    ux = tx * sign + hit.nx * 0.8;
    uy = 0.9;
    uz = tz * sign + hit.nz * 0.8;
    const l = Math.hypot(ux, uy, uz) || 1;
    ux /= l; uy /= l; uz /= l;
  }
  const speed = c.zipSpeed;
  const step = Math.min(speed * dt, Math.max(0, d - keep));
  m.vx = ux * speed;
  m.vy = uy * speed;
  m.vz = uz * speed;
  m.x += ux * step;
  m.y += uy * step;
  m.z += uz * step;
  m.yaw = Math.atan2(ux, uz);
  m.grounded = false;
  m.ledge = null;
  m.ride = null;
  m.hook = { x: gx, y: gy + 1.15, z: gz, on: null, t: 0, stall: 0, hang: false, top: false, ledge: null };
}

function walkToward(game, b, gx, gz, dt, keep) {
  const m = b.m;
  const dx = gx - m.x;
  const dz = gz - m.z;
  const d = Math.hypot(dx, dz);
  const inp = noInput(d > 0.1 ? Math.atan2(dx, dz) : m.yaw);
  if (d > keep) inp.mx = 1;
  if (m.bumped && m.grounded) inp.jump = true;
  m.hook = null;
  m.ride = null;
  stepMover(m, inp, dt, game.level, { capY: game.capY });
  game.fallRules(b);
}

// Now and then Kite puts a bone into whatever it can't reach. It doesn't carry bones,
// and it hits softly: this is a hand, not a turret. On a flyer's armor that's a scratch,
// never a break: reactToHit keeps armor above zero for a bot. Breaking it is the human's.
function shootFar(game, b, dt) {
  const c = game.cfg.shot;
  const m = b.m;
  b.shotCd = (b.shotCd ?? c.botEvery * 0.5) - dt;
  if (b.shotCd > 0) return;
  const oy = m.y + game.cfg.player.chest;
  for (const e of game.enemies) {
    const dy = e.y - m.y;
    const d = Math.hypot(e.x - m.x, e.y - oy, e.z - m.z);
    if (d > c.botRange || d < 1 || (e.kind !== 'flyer' && dy < c.botOutOfReach)) continue;
    if (e.launchBy === b.id && isUp(e)) continue; // that one's for you
    if (rayLevel(game.level, m.x, oy, m.z, (e.x - m.x) / d, (e.y - oy) / d, (e.z - m.z) / d, d, game.capY)) continue;
    game.fireShot(b, { free: true, target: e, damage: c.botDamage });
    b.shotCd = c.botEvery;
    return;
  }
}

// Close enough to swing: a weak blow.
function strikeEnemies(game, b, dt) {
  const c = game.cfg.bot;
  const m = b.m;
  shootFar(game, b, dt);
  b.attackCd = Math.max(0, (b.attackCd ?? 0) - dt);
  b.launchCd = (b.launchCd ?? game.cfg.coop.strike.kiteLaunchEvery * 0.4) - dt;
  if (b.attackCd > 0) return;
  if (launchForYou(game, b)) return;
  for (const e of game.enemies) {
    if (e.launchBy === b.id && isUp(e)) continue; // that one's for you
    const d = Math.hypot(e.x - m.x, e.y - (m.y + 1), e.z - m.z);
    if (d <= c.attackRange + e.r) {
      b.swing = (b.swing ?? 0) + 1;
      game.events.push({ type: 'swing', player: b.id, slam: false, n: b.swing });
      game.damageEnemy(e, c.damage, b, { type: 'slash' });
      b.attackCd = c.attackEvery;
      return;
    }
  }
}

// Now and then Kite throws something up where you can get at it. That's the invitation.
function launchForYou(game, b) {
  if (b.launchCd > 0) return false;
  const c = game.cfg.bot;
  const C = game.cfg.coop.strike;
  const m = b.m;
  for (const e of game.enemies) {
    if (isUp(e) || e.hp <= C.kiteLaunchBlow || (e.kind === 'flyer' && e.state !== 'exposed')) continue;
    if (Math.hypot(e.x - m.x, e.y - (m.y + 1), e.z - m.z) > c.attackRange + e.r) continue;
    const near = game.humans().some((p) => !p.downed && Math.hypot(e.x - p.m.x, e.y - p.m.y, e.z - p.m.z) <= C.kiteLaunchNear);
    if (!near) continue;
    b.swing = (b.swing ?? 0) + 1;
    game.events.push({ type: 'swing', player: b.id, slam: false, move: 'launcher', n: b.swing });
    game.damageEnemy(e, C.kiteLaunchBlow, b, { type: 'launcher', move: 'launcher', power: 1 });
    b.launchCd = C.kiteLaunchEvery;
    b.attackCd = c.attackEvery;
    return true;
  }
  return false;
}

// You threw something up: Kite goes up after it. Not every time, except the first.
function followUp(game, b, dt) {
  const c = game.cfg.bot;
  const C = game.cfg.coop.strike;
  const m = b.m;
  for (const e of game.enemies) {
    if (e.kiteSaw || !e.launchBy || e.launchBy === b.id || !isUp(e)) continue;
    e.kiteSaw = true;
    const d = Math.hypot(e.x - m.x, e.y - m.y, e.z - m.z);
    if (d > C.kiteReach) continue;
    if (b.followedOnce && game.rand() > C.kiteChance) continue;
    b.followedOnce = true;
    b.followOn = e.id;
    b.followT = C.kiteDelay;
  }
  if (!b.followOn) return false;
  const e = game.enemies.find((o) => o.id === b.followOn);
  if (!e || !isUp(e)) {
    b.followOn = null;
    return false;
  }
  b.followT -= dt;
  if (Math.hypot(e.x - m.x, e.y - (m.y + 1), e.z - m.z) > c.attackRange + e.r) {
    zipToward(game, b, e.x, e.y - 1, e.z, dt, c.attackRange - 0.6);
    return true;
  }
  if (b.followT > 0) return true;
  b.followOn = null;
  b.swing = (b.swing ?? 0) + 1;
  game.events.push({ type: 'swing', player: b.id, slam: false, move: 'air', n: b.swing });
  game.damageEnemy(e, C.kiteBlow, b, { type: 'air', move: 'air', power: 1 });
  b.attackCd = c.attackEvery;
  return true;
}

// When the human falls, Kite throws a line and hauls them back: the same pull a partner has,
// on its own timer so it's a save and not a safety net. And if you've been left a long way
// below it, standing there, it hauls you up.
function tryCatch(game, b, leader, dt) {
  const c = game.cfg.bot;
  const C = game.cfg.coop.pull;
  const m = b.m;
  b.catchCd = Math.max(0, (b.catchCd ?? 0) - dt);
  if (m.hook?.pulling) return true; // braced, holding the rope. updatePulls runs both ends.
  const l = leader.m;
  const pull = () => {
    if (!canPull(game, b, leader)) return false;
    m.hook = { x: l.x, y: l.y + game.cfg.player.chest, z: l.z, on: leader.id, t: 0, stall: 0, hang: false, top: false, ledge: null, anchor: true, pulling: true };
    b.pullCd = 0;
    startPull(game, b, leader);
    b.catchCd = game.enemies.length ? c.catchEvery : c.climbCatchEvery;
    b.behindT = 0;
    return true;
  };
  if (b.catchCd > 0 || !m.grounded || leader.downed) return false;
  const below = m.y - l.y;
  b.behindT = l.grounded && below >= C.kiteBehind && !game.enemies.length ? (b.behindT ?? 0) + dt : 0;
  if (b.behindT >= C.kiteWait) return pull();
  if (l.grounded || l.hook) return false;
  if (l.vy > -c.catchFall || below <= 3) return false;
  return pull();
}

export function updateBot(game, b, dt) {
  const c = game.cfg.bot;
  const m = b.m;
  const humans = game.humans();
  const leader = humans.find((p) => !p.downed) ?? humans[0];
  if (!leader) return;
  b.onCoil = false;

  if (b.downed) {
    // A bot can't be left stranded: it picks itself up after a moment, back by the lantern if need be.
    m.hook = null;
    m.ride = null;
    stepMover(m, noInput(m.yaw), dt, game.level, { capY: game.capY });
    b.selfRevive = (b.selfRevive ?? 0) + dt;
    game.fallRules(b);
    if (b.selfRevive > game.cfg.bot.selfRevive) {
      b.selfRevive = 0;
      game.revive(b, game.cfg.bot.selfHp);
    }
    return;
  }

  // Thrown off the Coil: it falls like anyone for a moment before it gets a line out.
  if (b.flungT > 0) {
    b.flungT -= dt;
    m.ride = null;
    m.hook = null;
    stepMover(m, noInput(m.yaw), dt, game.level, { capY: game.capY });
    game.fallRules(b);
    return;
  }

  // Down hard from a long fall: it lies the beat out like anyone, hands off, and is back at the
  // lantern after if that's where the landing says (game.fallRules). No line out of it early.
  if (b.landing || m.lt > 0) {
    m.hook = null;
    m.ride = null;
    stepMover(m, noInput(m.yaw), dt, game.level, { capY: game.capY });
    game.fallRules(b);
    return;
  }

  if (tryCatch(game, b, leader, dt)) return;

  // Revive a downed partner first.
  const hurt = game.kiteRevives > 0 ? humans.find((p) => p.downed) : null;
  if (hurt) {
    const g = hurt.m;
    const d = Math.hypot(g.x - m.x, g.y - m.y, g.z - m.z);
    if (d > 2) zipToward(game, b, g.x, g.y + 0.5, g.z, dt, 2);
    else { m.hook = null; m.ride = null; stepMover(m, noInput(m.yaw), dt, game.level, { capY: game.capY }); }
    return;
  }

  if (followUp(game, b, dt)) return;

  // During the Coil, it rides the lit plate and wears it down. Its line points the way.
  const coil = game.coil;
  if (coil?.alive && coil.rise >= 1) {
    const seg = coil.lit >= 0 ? game.cfg.coil.plateIndices[coil.lit] : -1;
    if (seg >= 0) {
      const pp = platePoint(game, coil.lit);
      const offset = coilSurface(seg + 2, coil.t, {}, coil.pose);
      const d = Math.hypot(offset.x - m.x, offset.y - m.y, offset.z - m.z);
      if (d > c.plateReach) {
        zipToward(game, b, offset.x, offset.y, offset.z, dt, 0.5);
      } else {
        b.onCoil = true; // minions leave it alone up here
        // It stands on the body like anyone. The tick puts its feet where the body has them.
        m.ride = { s: seg + 2, a: 0, t: 1, ox: 0, oy: 0, oz: 0 };
        m.vx = 0; m.vy = 0; m.vz = 0;
        m.grounded = true;
        m.hook = null;
        m.yaw = Math.atan2(pp.x - m.x, pp.z - m.z);
        b.plateT = (b.plateT ?? 0) + dt;
        if (b.plateT >= 1) {
          b.plateT = 0;
          b.swing = (b.swing ?? 0) + 1;
          game.events.push({ type: 'swing', player: b.id, slam: false, n: b.swing });
          const floor = game.cfg.coil.plateHp * c.plateFloor;
          if (coil.plates[coil.lit] > floor) damagePlate(game, coil.lit, c.plateDps, b, { floor });
        }
      }
      strikeEnemies(game, b, dt);
      return;
    }
    // Between plates it hangs back with the leader, like everyone else.
  }

  // Go for something near the team, otherwise stay close to the leader. It doesn't chase
  // anything high in the air: that's what the harpoon is for.
  let gx = leader.m.x;
  let gy = leader.m.y;
  let gz = leader.m.z;
  let keep = c.followDist;
  let hunted = null;
  let nd = c.huntRange;
  for (const e of game.enemies) {
    if (e.y - leader.m.y > 4.5) continue;
    const dl = Math.hypot(e.x - leader.m.x, e.y - leader.m.y, e.z - leader.m.z);
    if (dl < nd) { nd = dl; hunted = e; }
  }
  if (hunted) {
    gx = hunted.x;
    gy = hunted.y - 1;
    gz = hunted.z;
    keep = c.attackRange - 0.6;
  }
  const dx = gx - m.x;
  const dy = gy - m.y;
  const dz = gz - m.z;
  const flat = Math.hypot(dx, dz);
  const d = Math.hypot(dx, dy, dz);
  // Close and on the same level it walks. Otherwise it fires a line.
  if (b.zipping) {
    if (d <= keep + 0.6) b.zipping = false;
  } else if (d > 16 || (dy > 3.5 && flat < 24) || m.y < leader.m.y - 6 || (!m.grounded && m.vy < -18)) {
    b.zipping = true;
  }
  if (b.zipping) zipToward(game, b, gx, gy + 0.5, gz, dt, keep);
  else walkToward(game, b, gx, gz, dt, keep);
  strikeEnemies(game, b, dt);
}

