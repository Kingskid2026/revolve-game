// Partner pull: harpoon your partner and they're reeled to you. The body's movement is in
// shared/sim.js, so the one being pulled predicts it. Here: whether it may happen, and who
// holds which end of the rope.
import { pullWay } from '../shared/sim.js';

const r2 = (v) => Math.round(v * 100) / 100;

const riding = (o) => Boolean(o.m.ride || o.onCoil || String(o.m.hook?.on ?? '').startsWith('coil:'));
export const falling = (game, o) => !o.m.grounded && !o.m.hook && o.m.vy <= -game.cfg.coop.pull.catchFall;

export function canPull(game, p, o) {
  const C = game.cfg.coop.pull;
  if (p === o || p.downed || o.downed || o.m.ledge || o.m.pull || riding(o) || p.m.ledge) return false;
  const catching = falling(game, o);
  if (!catching) {
    if (!p.m.grounded || (p.pullCd ?? 0) > 0) return false;
    // From above you only if they're on their way down anyway.
    if (o.m.y > p.m.y + C.upTo && (o.m.grounded || o.m.vy >= 0)) return false;
  }
  const d = Math.hypot(o.m.x - p.m.x, o.m.y - p.m.y, o.m.z - p.m.z);
  if (d < C.minDist || d > game.cfg.harpoon.range) return false;
  return Boolean(pullWay(game.level, game.capY, o.m, p.m));
}

export function startPull(game, p, o) {
  const C = game.cfg.coop.pull;
  const catching = falling(game, o);
  // No straight line, but there's a way up the outside and in over the top: that way.
  const rise = pullWay(game.level, game.capY, o.m, p.m) === 'over';
  o.m.pull = { by: p.id, x: p.m.x, y: p.m.y, z: p.m.z, t: 0, best: 1e6, stall: 0, bump: false, rise };
  o.m.hook = null;
  p.pullCd = C.cooldown;
  p.stats.pulls += 1;
  game.events.push({ type: 'partnerPull', by: p.id, who: o.id, catch: catching, x: r2(o.m.x), y: r2(o.m.y), z: r2(o.m.z) });
  // The catch is still the catch: same word, same lesson.
  if (catching) game.events.push({ type: 'catch', by: p.id, who: o.id });
}

// The moment a harpoon lands on a partner: pull them if you may. If you may not, the line
// does what it always did, which is take you to them.
export function pullOnHook(game, p, stood) {
  const h = p.m.hook;
  const o = h?.on ? game.players.get(h.on) : null;
  if (!o) return;
  // The line's first tug has already happened by now. If you were on your feet, you still are.
  if (stood) {
    p.m.grounded = true;
    p.m.vx = 0; p.m.vz = 0;
    p.m.vy = Math.min(p.m.vy, 0);
  }
  if (!canPull(game, p, o)) {
    // A line on someone in the air would only drag you off your feet after them.
    if (!o.m.grounded && p.m.grounded) {
      p.m.hook = null;
      p.m.rounds = Math.min(game.cfg.harpoon.maxRounds, p.m.rounds + 1);
    }
    return;
  }
  h.pulling = true;
  h.anchor = p.m.grounded;
  startPull(game, p, o);
}

// Every tick: each end of the rope follows the other, and either end can let go.
export function updatePulls(game, dt) {
  for (const p of game.players.values()) {
    if (p.pullCd > 0) p.pullCd = Math.max(0, p.pullCd - dt);
    const h = p.m.hook;
    if (!h?.pulling) continue;
    const o = game.players.get(h.on);
    if (o?.m.pull?.by === p.id) continue;
    // They arrived, grabbed an edge, dashed free, or stuck.
    const d = o ? Math.hypot(o.m.x - p.m.x, o.m.y - p.m.y, o.m.z - p.m.z) : Infinity;
    p.m.hook = null;
    game.events.push({ type: 'partnerPullEnd', by: p.id, who: h.on, arrived: d <= game.cfg.coop.pull.gotYou, x: r2(o?.m.x ?? p.m.x), y: r2(o?.m.y ?? p.m.y), z: r2(o?.m.z ?? p.m.z) });
  }
  for (const o of game.players.values()) {
    const L = o.m.pull;
    if (!L) continue;
    const p = game.players.get(L.by);
    if (!p || p.downed || o.downed || p.m.hook?.on !== o.id) {
      o.m.pull = null;
      continue;
    }
    L.x = p.m.x; L.y = p.m.y; L.z = p.m.z;
    const h = p.m.hook;
    h.x = o.m.x; h.y = o.m.y + game.cfg.player.chest; h.z = o.m.z;
  }
}
