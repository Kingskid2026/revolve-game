// The films between levels, as the server runs them. The next wave waits until both players are on the
// level, and the game pauses for the film, so it always plays for both.
//
// Each film belongs to the start of a level. Nothing there starts until it has played:
//   1. Someone gets to the level's start (zone). They wait there, and nothing can hurt them. The way
//      on (hold: a ceiling) stays shut, and the level's first wave, or the Coil, doesn't come.
//   2. Both humans are there. A partner who has left the room isn't waited for; one who has sent
//      nothing for awayGo seconds (a hidden tab, gone for a drink) isn't either.
//   3. The server pauses the game: no enemy, timer or clock moves and nobody can be hurt. Both
//      laptops play the film on the server's film clock. Skip, from either, ends it for both.
//   4. It's over: the level begins.
// lead: seconds of the game's own camera, the game still running, before the pause (the Coil's death).
// land: after the lead, up to this many seconds more of it while anyone isn't standing yet. 7 s in all
// covers a rider carried to a raft off a line out over the drop (about 4 s) and the longest reel
// (harpoon.maxTime, 5 s) with a drop from its end. And it stays inside the game's own framing of the
// death (cinema.js: 7.5 s, its bones falling for 7), so the wait never sits empty.
// The film's shots are public/js/scenes-data.js. len must be what its shots add up to; scenes.js says
// so at load if they don't. Once a climb; a Try again doesn't play the Coil's rise again.
import { DECKS, SECTIONS } from './level.js';

const D = DECKS.find((d) => d.name === 'D');
const L1 = SECTIONS[1].lantern;
const L4 = SECTIONS[4].lantern;

export const FILMS = {
  // The top of the Eaves, after its fight: the graves at its lantern, then on up to the Crossing.
  graves: { section: 2, len: 30, zone: { x: 0, z: 0, r: 24.5, y0: L1.y - 7, y1: SECTIONS[1].capY }, hold: SECTIONS[1].capY },
  // The first deck of Through the Clouds, where the bell is.
  bell: { section: 3, len: 25.8, zone: { x: D.x, z: D.z, r: 9.5, y0: D.y - 2, y1: D.y + 8 }, hold: D.y + 9 },
  // The Coil's lantern. The Coil comes up with the film.
  rise: { section: 4, len: 30, zone: { x: 0, z: 0, r: 16, y0: L4.y - 7, y1: L4.y + 12 }, hold: null, coil: true, noRetry: true },
  // The Coil dies, wherever everyone is.
  'coil-death': { after: 'coilDead', lead: 3, land: 4, len: 14.2 },
};

// A zone takes in the whole of its lantern's reach (checkpoint.radius, 7 m) as well: reaching the
// lantern says its lines (lantern:1, lantern:4), and the film, which says them itself, has to be holding
// them by then, or they're said twice.
export const FILM_ORDER = ['graves', 'bell', 'rise', 'coil-death'];

// Waiting, in seconds. A partner who has sent no input for awayGo stops being waited for.
// away: how long silent before the note says they're away.
export const FILM_WAIT = { away: 6, awayGo: 45 };

export function inZone(z, m) {
  return Math.hypot(m.x - z.x, m.z - z.z) < z.r && m.y >= z.y0 && m.y <= z.y1;
}
