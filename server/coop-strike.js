// Launch and strike: one of you throws something in the air, the other hits it up there.
// Decided here and nowhere else. Enemies keep their health; the blow is what's bigger.
const r2 = (v) => Math.round(v * 100) / 100;

// In the air off a launcher. A centipede can't leave the ground as a whole, so the link
// that took the blow rears up for as long as something launched would stay up.
export const isUp = (e) => e.state === 'launched' || e.popT > 0;

// A chain's total is more than most things have, so a launcher would usually kill what it
// meant to throw. With a partner close enough to answer, it leaves it alive and in the air.
export function spareForPartner(game, e, by, type, hpBefore) {
  if (type !== 'launcher' || !by || by.bot || e.hp > 0 || hpBefore <= 1) return;
  const near = [...game.players.values()].some((o) => o !== by && !o.downed && Math.hypot(o.m.x - e.x, o.m.y - e.y, o.m.z - e.z) <= game.cfg.coop.strike.cueRange);
  if (near) e.hp = 1;
}

// Asked just before a blow lands. If this is the partner's follow-up, it says how hard it hits.
export function teamBlow(game, e, by, amount) {
  if (!by || !e.launchBy || e.launchBy === by.id || !isUp(e)) return null;
  const C = game.cfg.coop.strike;
  const launcher = e.launchBy;
  e.launchBy = null; // one per throw
  return { launcher, amount: amount * C.mult + C.flat };
}

// Asked just after a blow lands.
export function afterBlow(game, e, by, type, team, dealt) {
  if (team) {
    for (const id of [by.id, team.launcher]) {
      const q = game.players.get(id);
      if (q) q.stats.combos += 1;
    }
    game.events.push({ type: 'teamStrike', by: by.id, launcher: team.launcher, target: e.id, amount: Math.round(dealt), killed: e.hp <= 0, x: r2(e.x), y: r2(e.y), z: r2(e.z) });
  }
  if (type !== 'launcher' || !by || e.hp <= 0) return;
  if (e.kind === 'centipede') {
    e.popT = game.cfg.coop.strike.popTime;
    e.popY = e.popY ?? 0;
  }
  if (!isUp(e)) return;
  e.launchBy = by.id;
  e.kiteSaw = false;
  game.events.push({ type: 'teamLaunch', by: by.id, target: e.id, x: r2(e.x), y: r2(e.y), z: r2(e.z) });
}

// The rearing link goes up and comes back down around whatever the chain does underneath.
export function settleLinks(ch) {
  for (const e of ch.links) if (e.popY) { e.y -= e.popY; e.popY = 0; }
}
export function rearLinks(game, ch, dt) {
  const C = game.cfg.coop.strike;
  for (const e of ch.links) {
    if (!(e.popT > 0)) continue;
    e.popT = Math.max(0, e.popT - dt);
    e.popY = Math.sin((e.popT / C.popTime) * Math.PI) * C.popHeight;
    e.y += e.popY;
  }
}
