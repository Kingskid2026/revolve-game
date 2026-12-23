// The films between levels, run by the server so both laptops play every one of them, together.
// The rules are in shared/films.js. game.js asks five things of this file: is the game paused for a
// film this tick (filmPaused, then stepFilm instead of the game), what ceiling holds while a film
// waits (filmCap), does a film hold back this section's wave or the Coil (filmHoldsWave), or the win
// (filmHoldsWin), and is this player waiting somewhere nothing may hurt them (filmSafe). updateFilms
// moves it all on, once a tick, after everything else, so an event and the film it starts reach the
// clients in one snapshot.
// A room whose creator has films off (an automated test) never waits, pauses or plays.
import { FILMS, FILM_ORDER, FILM_WAIT, inZone } from '../shared/films.js';
import { spawnCoil, holdCoil, releaseCoil, updateCoil } from './enemies.js';

const r2 = (v) => Math.round(v * 100) / 100;

export function newFilms(on = false, done = []) {
  return { on: Boolean(on), now: null, done: new Set(done) };
}

// What a Try again keeps: every film that's played, and the Coil's rise, which never plays twice.
export function filmsForRetry(films) {
  const done = new Set(films.done);
  for (const [id, f] of Object.entries(FILMS)) if (f.noRetry) done.add(id);
  return newFilms(films.on, done);
}

const due = (game, F) => F.section !== undefined && game.section === F.section;

// The film that belongs to this section and hasn't played, if any.
function filmFor(game) {
  const S = game.films;
  if (!S?.on || game.over) return null;
  for (const id of FILM_ORDER) {
    if (S.done.has(id)) continue;
    const F = FILMS[id];
    if (due(game, F)) return id;
    if (F.after === 'coilDead' && game.coil && !game.coil.alive) return id;
  }
  return null;
}

export function filmPaused(game) {
  return game.films?.now?.ph === 'play';
}

// A waiting film's ceiling: the first one there can't run on ahead.
export function filmCap(game) {
  const n = game.films?.now;
  return n?.ph === 'wait' ? FILMS[n.id].hold ?? null : null;
}

// This section's wave, and the Coil, wait for its film.
export function filmHoldsWave(game) {
  return filmFor(game) !== null && FILMS[filmFor(game)].section === game.section;
}

// The top waits for the Coil's death: someone who climbs on up while it waits for the others to land
// stands there through it, and wins after.
export function filmHoldsWin(game) {
  return Boolean(game.films?.now);
}

// Waiting at the level's start, or in a film: nothing hurts you.
export function filmSafe(game, p) {
  const n = game.films?.now;
  if (!n) return false;
  if (n.ph === 'play') return true;
  return n.ph === 'wait' && inZone(FILMS[n.id].zone, p.m);
}

// Standing on something: not mid-air, on a hook, on a ledge, riding or being pulled. A film that starts on
// a climber in the air freezes them there.
function settled(m) {
  return m.grounded && !m.hook && !m.ledge && !m.ride && !m.pull;
}

// Who the film is waiting on: every human not there yet, unless they've gone quiet for long enough.
// quiet: still waited for, but silent for FILM_WAIT.away, so the one waiting is told they're away.
// here is the zone alone: the clients hold the level's words on it, and the lantern's lines come as you
// reach it, on the line or not. landing: here, but not standing yet. It only holds the start.
function waitingOn(game, n) {
  const F = FILMS[n.id];
  const out = { here: [], missing: [], away: [], quiet: [], landing: [] };
  for (const p of game.humans()) {
    const quiet = game.time - p.lastInputAt;
    if (inZone(F.zone, p.m) && !p.downed) {
      out.here.push(p);
      if (!settled(p.m)) out.landing.push(p);
    } else if (quiet >= FILM_WAIT.awayGo) out.away.push(p);
    else {
      out.missing.push(p);
      if (quiet >= FILM_WAIT.away) out.quiet.push(p);
    }
  }
  return out;
}

function begin(game, n) {
  const F = FILMS[n.id];
  n.ph = 'play';
  n.t = 0;
  n.len = F.len;
  game.events.push({ type: 'filmStart', film: n.id });
  // The Coil comes up with its film. Its rise happens under the film (server/enemies.js holds it),
  // so it's up when the film is over, and nothing of it starts until then.
  if (F.coil && !game.noEnemies && !game.coil) {
    spawnCoil(game);
    holdCoil(game, 'film');
  }
}

export function endFilm(game, why) {
  const S = game.films;
  const n = S?.now;
  if (!n) return;
  S.done.add(n.id);
  S.now = null;
  if (FILMS[n.id].coil) releaseCoil(game);
  game.events.push({ type: 'filmEnd', film: n.id, why });
}

// The paused tick: only the film's clock, and the Coil's rise under it. Input is taken and dropped, so
// nothing anyone pressed during it comes out afterwards, and each client knows it was heard.
export function stepFilm(game, dt) {
  const n = game.films.now;
  for (const p of game.players.values()) {
    if (p.bot) continue;
    const q = p.queue;
    if (q.length) {
      const last = q[q.length - 1];
      p.seq = last.seq;
      p.last = { ...last, act: [] };
      q.length = 0;
    }
    p.lastInputAt = game.time;
  }
  // While it's held, updateCoil only runs the hold: it comes up under the film, and that's all.
  if (game.coil?.alive && game.coil.hold) updateCoil(game, dt);
  n.t += dt;
  if (n.t >= n.len) endFilm(game, 'end');
}

// Once a tick, after the game has moved.
export function updateFilms(game, dt) {
  const S = game.films;
  if (!S?.on) return;
  if (game.over) {
    if (S.now) endFilm(game, 'over');
    return;
  }
  if (!S.now) {
    const id = filmFor(game);
    if (!id) return;
    const F = FILMS[id];
    S.now = { id, ph: F.lead ? 'lead' : 'wait', t: 0, len: F.len, here: [], away: [], quiet: [] };
    game.events.push({ type: F.lead ? 'filmLead' : 'filmWait', film: id });
  }
  const n = S.now;
  if (n.ph === 'lead') {
    n.t += dt;
    // After its lead it waits for everyone to land: a rider the Coil threw as it died is still flying
    // to a raft, or someone's on the line or mid-jump. Never past land, so nobody hanging on holds it.
    const F = FILMS[n.id];
    if (n.t >= F.lead && (n.t >= F.lead + (F.land ?? 0) || game.humans().every((p) => settled(p.m)))) begin(game, n);
    return;
  }
  if (n.ph === 'wait') {
    n.t += dt;
    const w = waitingOn(game, n);
    n.here = w.here.map((p) => p.slot);
    n.away = w.away.map((p) => p.slot);
    n.quiet = w.quiet.map((p) => p.slot);
    // Someone's there, and nobody else is coming: a partner who left, or one who's been away too long.
    // And everyone there has landed.
    if (w.here.length && !w.missing.length && !w.landing.length) begin(game, n);
  }
}

// What the clients get, every snapshot.
export function filmWire(game) {
  const n = game.films?.now;
  if (!n) return null;
  return { id: n.id, ph: n.ph, t: r2(n.t), len: n.len, here: n.here ?? [], away: n.away ?? [], quiet: n.quiet ?? [] };
}

export function filmsDone(game) {
  return game.films?.on ? [...game.films.done] : [];
}

// Skip, from either laptop: over for both.
export function skipFilm(game, id) {
  const n = game.films?.now;
  if (n && n.id === id && (n.ph === 'play' || n.ph === 'lead')) endFilm(game, 'skip');
}
