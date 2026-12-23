// How the Coil fight can end badly. Nothing here changes what it does or how hard it hits: it only
// decides when the team has run out of night. game.js calls updateDefeat() once a tick, after
// everything else that could have won the fight, so a win on the same tick is still a win.

const fightFor = (game) => {
  const D = game.cfg.coil.defeat;
  return (game.coil.fight ??= {
    endAt: D.after,
    wipesAt: D.wipes,
    wipes: 0,
    warned: false,
    extended: false,
    wipeSpared: false,
    bones: new Map(game.humans().map((p) => [p.id, p.bones])), // what each came in with, for Try again
  });
};

// The last plate, nearly through. Kite can wear a plate down to its floor, so this sits above that.
function lastPlateClose(game) {
  const { coil, cfg } = game;
  const left = coil.plates.filter((hp) => hp > 0);
  return left.length === 1 && coil.lit >= 0 && left[0] <= cfg.coil.plateHp * cfg.coil.defeat.closeShare;
}

// The team went down, or a lone climber did with nobody coming. Read the plate first: a wipe resets it.
// Returns how many more the storm will wait for. Someone leaving isn't the team failing.
export function noteWipe(game) {
  if (!game.coil?.alive || !game.cfg.coil.defeat) return null;
  const f = fightFor(game);
  if (game.time - (game.leftAt ?? -1e9) <= game.cfg.checkpoint.teamReviveDelay + 0.5) return f.wipesAt - f.wipes;
  f.wipes += 1;
  if (f.wipes >= f.wipesAt && !f.wipeSpared && lastPlateClose(game)) {
    f.wipeSpared = true;
    f.wipesAt += 1;
    game.events.push({ type: 'stormWaits' });
  }
  const left = f.wipesAt - f.wipes;
  if (left === 1) game.events.push({ type: 'stormWarn', why: 'wipes' });
  return left;
}

export function updateDefeat(game) {
  const coil = game.coil;
  const D = game.cfg.coil.defeat;
  if (!coil?.alive || !D || !game.humans().length) return;
  const f = fightFor(game);
  if (coil.age >= f.endAt && !f.extended && lastPlateClose(game)) {
    f.extended = true;
    f.endAt += D.extend;
    game.events.push({ type: 'stormWaits', T: D.extend });
  }
  const left = f.endAt - coil.age;
  if (left <= D.warn && !f.warned) {
    f.warned = true;
    game.events.push({ type: 'stormWarn', why: 'time', T: Math.ceil(left) });
  }
  coil.storm = left <= D.warn ? Math.max(0, Math.ceil(left)) : 0;
  if (left <= 0 || f.wipes >= f.wipesAt) game.defeat();
}

// It goes on turning, as it has for a thousand years. Nothing else moves.
export function holdStorm(game, dt) {
  if (game.coil?.alive) game.coil.t += dt * game.coil.rate;
}

// What Try again keeps: the place, the clock and the tally. The fight itself starts fresh, at the
// lantern, and its own lantern rule is what brings the Coil up again.
export function backToLantern(from, next) {
  next.section = from.section;
  next.lantern = { ...from.sectionDef().lantern };
  next.time = from.endedAt ?? from.time;
  next.bones = [];
  next.placeCaches(next.section);
  if (from.bot()) next.aloneT = next.botJoinDelay; // Kite is already there with you
}
