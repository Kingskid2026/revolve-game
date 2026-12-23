// Help with the climb, never with the fighting. Nothing here touches what an enemy does or
// how hard it hits. game.js calls updateAssist() at the end of every tick, and everything
// else here learns what happened by reading that tick's events, so the rules stay in one place.

const stateFor = (game) => (game.assist ??= { events: null, read: 0, players: new Map(), section: -1, fightT: 0, falls: 0, downs: 0, wiped: false });

function climber(a, p) {
  let c = a.players.get(p.id);
  if (!c) {
    c = { stood: null, groundT: 0, refillT: 0, best: p.m.y, quiet: 0, climbQuiet: 0, offer: null, pullT: 0, pullTo: null };
    a.players.set(p.id, c);
  }
  return c;
}

const isHuman = (game, id) => game.players.get(id)?.bot === false;

// ---------- falls cost little ----------
// Where you last stood still enough to count. A long fall comes back here, not to the lantern.
function noteFooting(game, c, p, dt) {
  const m = p.m;
  c.groundT = m.grounded && !m.ride ? c.groundT + dt : 0;
  if (c.groundT >= game.cfg.assist.fall.stoodFor) c.stood = { x: m.x, y: m.y, z: m.z };
}

function placeAt(p, x, y, z, rounds = 0) {
  const m = p.m;
  m.x = x; m.y = y + 0.02; m.z = z;
  m.vx = 0; m.vy = 0; m.vz = 0;
  m.hook = null;
  m.ledge = null;
  m.ride = null;
  m.pull = null;
  m.climb = null;
  m.grounded = false;
  m.fy = m.y;
  m.lt = 0;
  m.rounds = Math.max(m.rounds, rounds);
}

// Falls are server/game.js's (fallRules): nobody is put back in mid-air any more. A long fall lands,
// and the lantern is where you come back to.

// ---------- never out of line ----------
// Out of a fight, a few rounds come back with no bones at all. In a fight, bones are the only way.
function refill(game, c, p, dt) {
  const R = game.cfg.assist.refill;
  const m = p.m;
  const fighting = game.coil?.alive || game.enemies.some((e) => Math.hypot(e.x - m.x, e.y - m.y, e.z - m.z) < R.clearOf);
  if (m.rounds >= R.upTo || m.hook || fighting) {
    c.refillT = 0;
    return;
  }
  c.refillT += dt;
  if (c.refillT >= R.every) {
    c.refillT = 0;
    m.rounds += 1;
  }
}

// ---------- what the climb came to ----------
// Everything on the win screen is counted from the events, so it's what really happened.
function rankFor(game, t, seconds, lost = false) {
  const R = game.cfg.assist.rank;
  const score = seconds / 60 + t.downs * R.perDown + t.falls * R.perFall + t.rescues * R.perRescue;
  // Nobody who lost is a Stormbreaker, however fast they got there.
  return (lost ? R.words.slice(1) : R.words).find(([limit]) => score <= limit)?.[1] ?? R.last;
}

function tallyEvent(game, a, ev) {
  const t = (a.tally ??= { falls: 0, downs: 0, saves: 0, biggest: 0, kills: 0, rescues: 0, revivedAt: new Map() });
  const human = isHuman(game, ev.target);
  if (ev.type === 'downed' && human) t.downs += 1;
  else if ((ev.type === 'fallBack' || (ev.type === 'hardLand' && !ev.back)) && human && !game.players.get(ev.target)?.downed) t.falls += 1;
  else if (ev.type === 'revived' && human) {
    t.saves += 1;
    t.revivedAt.set(ev.target, game.tick);
  } else if (ev.type === 'respawn' && human) {
    // Up at the lantern because nobody came isn't a save, and a body falling isn't a fall.
    if (t.revivedAt.get(ev.target) === game.tick) t.saves -= 1;
    else if (!game.players.get(ev.target).downed) t.falls += 1;
  } else if (ev.type === 'catch' && isHuman(game, ev.who)) t.saves += 1;
  else if (ev.type === 'hit' && isHuman(game, ev.by)) t.biggest = Math.max(t.biggest, ev.amount);
  else if (ev.type === 'death' && isHuman(game, ev.by)) t.kills += 1;
  else if (ev.type === 'rescueArrive') t.rescues += 1;
  else if (ev.type === 'win') {
    const time = Math.round(game.time);
    const { falls, downs, saves, biggest, kills, rescues } = t;
    const everyone = [...game.players.values()];
    const combos = Math.max(0, ...everyone.map((q) => q.stats?.combos ?? 0)); // both of you count each one
    const pulls = everyone.reduce((n, q) => n + (q.stats?.pulls ?? 0), 0);
    game.events.push({ type: 'winStats', time, falls, downs, saves, biggest, kills, rescues, combos, pulls, kite: Boolean(game.bot()), rank: rankFor(game, t, time) });
  } else if (ev.type === 'defeat') {
    const { falls, downs, saves, biggest, kills, rescues } = t;
    game.result = { time: ev.time, falls, downs, saves, biggest, kills, rescues, kite: Boolean(game.bot()), plates: ev.plates, total: ev.total, rank: rankFor(game, t, ev.time, true) };
  }
}

// Try again: the climb's numbers carry on into the next attempt.
export function carryTally(from, next) {
  if (from.assist?.tally) stateFor(next).tally = from.assist.tally;
}

// ---------- the seal never traps you ----------
// A section's seal normally holds until its fight is won. A fight that's gone on long, or one
// that's going badly, opens it anyway: everything alive stays alive and keeps hunting, and the
// team can climb out of it. Killing them is still as hard as it was, and now it's optional.
function readEvents(game, a) {
  if (a.events !== game.events) {
    a.events = game.events;
    a.read = 0;
  }
  for (; a.read < game.events.length; a.read += 1) {
    const ev = game.events[a.read];
    tallyEvent(game, a, ev);
    if (ev.type === 'downed' && isHuman(game, ev.target)) a.downs += 1;
    else if ((ev.type === 'respawn' || ev.type === 'fallBack' || (ev.type === 'hardLand' && !ev.back)) && isHuman(game, ev.target)) a.falls += 1;
    else if (ev.type === 'teamRestart') a.wiped = true;
    // Any of these is the team getting somewhere. A landed blow means the fight's still going well.
    if (ev.type === 'death' || ev.type === 'plateBroken' || ev.type === 'section') a.progressed = true;
    if ((ev.type === 'hit' || ev.type === 'plateHit') && isHuman(game, ev.by)) a.lastBlow = game.time;
    if ((ev.type === 'respawn' || ev.type === 'fallBack' || (ev.type === 'hardLand' && !ev.back)) && isHuman(game, ev.target)) climber(a, game.players.get(ev.target)).quiet += game.cfg.assist.rescue.perFall;
  }
}

function openSeal(game, a) {
  const s = game.sectionDef();
  for (const e of game.enemies) e.stray = true;
  game.waveIndex = (game.cfg.waves[game.section] ?? []).length;
  // A lantern you ran past still counts: it's where you come back to.
  if (!game.reached) {
    game.reached = true;
    game.lantern = { ...s.lantern };
    game.events.push({ type: 'lantern', section: game.section, name: s.name });
  }
  game.events.push({ type: 'sealOpen', section: game.section });
  a.fightT = 0;
  a.wiped = false;
}

function updateSeal(game, a, dt) {
  const S = game.cfg.assist.seal;
  if (a.section !== game.section) {
    a.section = game.section;
    a.fightT = 0;
    a.falls = 0;
    a.downs = 0;
    a.wiped = false;
  }
  const def = game.sectionDef();
  if (def.boss || def.summit || !game.sectionSpawned || game.noEnemies) return;
  if (!(game.cfg.waves[game.section] ?? []).length) return;
  a.fightT += dt;
  const limit = Math.max(S.soonest, S.after - S.perFall * a.falls - S.perDown * a.downs);
  if (a.wiped || a.fightT >= limit) openSeal(game, a);
}

// What the seal let loose stops mattering once you've left it far behind.
function cullStrays(game) {
  const far = game.cfg.assist.seal.forgetAt;
  const humans = game.humans();
  for (const e of game.enemies) {
    if (!e.stray || humans.some((p) => Math.hypot(p.m.x - e.x, p.m.y - e.y, p.m.z - e.z) < far)) continue;
    const gone = e.chain ? e.chain.links : [e];
    game.enemies = game.enemies.filter((o) => !gone.includes(o));
    if (e.chain) e.chain.dead = true;
    return; // the list changed: the rest can wait for the next tick
  }
}

// ---------- never stuck ----------
// No height, no plate, no kill, no new section for a good while, and no fight going well: offer a
// line up. It's for the climb. At a lit lantern what's left is the fight, and the seal sees to that.
function rescueGoal(game, c, p, apart) {
  if (apart) {
    const o = game.humans().find((h) => h !== p);
    const spot = game.assist.players.get(o?.id)?.stood;
    if (spot) return { kind: 'partner', x: spot.x, y: spot.y, z: spot.z };
  }
  if (game.reached) return null;
  const l = game.sectionDef().lantern;
  return { kind: 'lantern', x: l.x + (p.slot ? 1.4 : -1.4), y: l.y, z: l.z };
}

function setOffer(game, c, p, offer) {
  if ((c.offer?.kind ?? null) === (offer?.kind ?? null)) { c.offer = offer; return; }
  c.offer = offer;
  game.events.push({ type: 'rescueOffer', target: p.id, kind: offer?.kind ?? null });
  p.rescueOffer = offer?.kind ?? null; // what a scripted player can see of the prompt
}

function startPull(game, c, p) {
  const R = game.cfg.assist.rescue;
  const to = c.offer;
  setOffer(game, c, p, null);
  c.pullT = R.pull;
  c.pullTo = to;
  // The line goes up first. It's a real line, so it draws and lifts you on both sides.
  p.m.ledge = null;
  p.m.ride = null;
  p.m.pull = null;
  p.m.hook = { x: to.x, y: to.y + game.cfg.player.chest, z: to.z, on: null, t: 0, stall: 0, hang: false, top: false, ledge: null };
  game.events.push({ type: 'harpoonStick', player: p.id, on: 'world', x: to.x, y: to.y + game.cfg.player.chest, z: to.z });
  game.events.push({ type: 'rescuePull', target: p.id, kind: to.kind, T: R.pull });
}

function finishPull(game, c, p) {
  const to = c.pullTo;
  const from = { x: p.m.x, y: p.m.y, z: p.m.z };
  c.pullTo = null;
  placeAt(p, to.x, to.y, to.z, game.cfg.checkpoint.respawnRounds);
  p.safeT = 1.5;
  p.lastHurt = game.time;
  c.quiet = 0;
  c.climbQuiet = 0;
  c.best = Math.max(c.best, p.m.y);
  c.stood = { x: p.m.x, y: p.m.y, z: p.m.z };
  // Kite was up there holding the rope.
  const b = game.bot();
  if (b && !b.downed) placeAt(b, to.x + (p.slot ? -2.8 : 2.8), to.y, to.z);
  game.events.push({ type: 'rescueArrive', target: p.id, kind: to.kind, x: p.m.x, y: p.m.y, z: p.m.z, fx: from.x, fy: from.y, fz: from.z });
}

function updateRescue(game, a, c, p, dt) {
  const R = game.cfg.assist.rescue;
  const m = p.m;
  if (c.pullT > 0) {
    c.pullT -= dt;
    if (c.pullT <= 0) finishPull(game, c, p);
    p.wantRescue = false;
    return;
  }
  if (a.progressed) c.quiet = 0;
  if (m.y > c.best + R.height) {
    c.best = m.y;
    c.quiet = 0;
    c.climbQuiet = 0;
  }
  c.quiet += dt;
  c.climbQuiet += dt;
  const partner = game.humans().find((o) => o !== p);
  const apart = partner && !partner.downed && partner.m.y - m.y > R.apartBy && c.climbQuiet >= R.apartAfter;
  const going = game.time - (a.lastBlow ?? -1e9) < R.fightGrace;
  let offer = null;
  if (apart || (c.quiet >= R.after && !going)) offer = rescueGoal(game, c, p, apart);
  setOffer(game, c, p, offer);
  if (p.wantRescue && c.offer) startPull(game, c, p);
  p.wantRescue = false;
}

// ---------- the tick ----------
export function updateAssist(game, dt) {
  if (!game.cfg.assist) return;
  const a = stateFor(game);
  readEvents(game, a);
  updateSeal(game, a, dt);
  cullStrays(game);
  for (const p of game.humans()) {
    const c = climber(a, p);
    if (p.downed) {
      c.groundT = 0;
      c.pullT = 0;
      p.wantRescue = false;
      setOffer(game, c, p, null);
      continue;
    }
    noteFooting(game, c, p, dt);
    refill(game, c, p, dt);
    updateRescue(game, a, c, p, dt);
  }
  a.progressed = false;
}
