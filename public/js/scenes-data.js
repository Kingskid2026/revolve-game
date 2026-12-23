// The cutscenes between levels, as data. To change a shot, a line or a time, edit this file, and the
// film's len in shared/films.js if its length changes (the server keeps the time; scenes.js warns at
// load if they differ). When
// each plays is shared/films.js: at the start of its level, once both are there, with the game paused.
// Film 1 (the opening) and film 5b (the top) aren't here.
//
// Three things are each one place to change:
//   DECISION 1, the seated keepers: SEATED_KEEPERS in scene-props.js.
//   DECISION 2, the ending's last three lines: en5, en6, en7 belong to film 5b.
//   DECISION 3, the turn at the Coil's rise: TURN below. Cut from the end to make it quieter.
//
// A scene:
//   owns       event types this film shows itself, so the game's own framing of them stands aside.
//   lead       { lines }: said over the first seconds, on the game's own camera with hands free. How
//              long that is, is the server's (shared/films.js).
//   coil       true: the Coil is drawn from each shot's coil, not the server's pose.
//   props      the names from scene-props.js that show during it. bell, bellRope, stairEnds and crownSteps
//              are part of the world at their own heights (scenes.js).
//   during, before, after  { prop: { word: value } }: a prop's state as it starts, on a new climb, and
//              once the film's been. The words are the prop's own: door.open(k), bellRope.bound(on).
//   bars       letterbox, as a share of half the frame's height. FILM.bars.
//   light      the warm lantern light goes here for the film: { at: <point>, power }.
//   film       how to set the stage to look at it alone: { me: <point>, section, look: [yaw, pitch], risen, kill }.
//   shots      the list below.
//
// A shot:
//   dur        seconds the camera's path takes.
//   cut        the moment it cuts to the next shot. Default dur. Change it to re-time an edit only.
//   cam, look  one point, or a list it flows through. look defaults to straight ahead.
//   ease       'smooth' (default), 'linear', 'in', 'out'.
//   fov, roll  a number, or [from, to].
//   lines      [{ id, at, big }]. Each line's words and voice come from voice-lines.js or FILM_LINES.
//              One of the game's own exchanges that a film says isn't said again. If the film is
//              skipped or dropped first, the game says what the film didn't.
//   card       [caption, name]: the big name card.
//   foxes      { rook: <fox>, kite: <fox> }, or 'none'. A fox left out keeps what it was doing.
//   toPlayer   seconds at the end over which the camera eases into the player's own lens. No cut.
//   coil       { t: [from, to], rise, lift, w, head, look, lookK, jaw }. t is the path clock. rise, w:
//              a number, or [[time, value], ...]. head: where the skull's base goes as w reaches 1.
//   prop       { name: { word: a value, or [[time, value], ...] } }: said to that prop each frame. visible works too.
//   flame      { at: <point>, size, alpha }: the one small flame.
//   dead       { head, look }: after it's dead, where the skull is and what it lies toward. Points, or keyed.
//   fx         [{ at, puff: <point>, n, size, color }, { at, spark: <point>, ... }].
//   lanterns   paper lanterns: [{ at: <point>, from, rise, drift: [x, z], sway, size, glow }] one going up,
//              or { row: [<point>, <point>], n, lit, size } a row lit one after another. See scenes.js.
//   soft       how far out of focus, 0 sharp: a number or [[time, k], ...]. drops: rain on the glass, the same.
//
// A fox:
//   at         where it stands. Or path: [<point>, ...] with walk: [t0, t1]. Or leap: { at, to, dur, h }.
//   face       radians, or a point. 0 looks along +z. While walking it faces its way.
//   lookUp     true: head tipped up.
//   harpoon    a time: from then the harpoon's in his hand (rook only).
//   g          [{ t, armR: [up, out], armL: [up, out], head: [pitch, yaw], ear }]: hand-drawn poses, held.
//              Null gives the channel back. ear: how flat, about 0 to 1.2.
//   scarf      { to: <point>, k: a number or [[time, k], ...] }: the cloth pulled toward something.
//
// A point:
//   [x, y, z]              in the world.
//   { lantern: 1 }         section 1's lantern. { deck: 'D' }, { raft: 0 }, on their boards.
//   { fox: 'kite' }        where that fox is now. { me: true } the player's own figure.
//   { player: 0, within: 9, of: <point>, or: <point> }  where that slot's player is, if that's near the place.
//   { coil: 'head' }, { coil: 'mouth' }, { seg: 20 }    the Coil as it's being drawn.
//   { spot: 'door' }       scene-props.js's own places. { spot: 'stairEnds', i: 3 } one of a list of them.
//   { stair: 3, out, on, up }  from that stair end: metres out from the spire, on round, and up.
//   { hand: 'kite' }       that fox's hand.
//   { sky: 2 }             where this shot's third lantern is now.
//   any of those with off: [x, y, z] added, and min: y to keep it from going below a height.
export const FILM = {
  bars: 0.24,
  barsIn: 0.5,
  barsOut: 0.35,
};

// Lines only a film says. Each one's voice is <id>.mp3 with its length in public/assets/voice/index.json.
// A line without one is a caption for as long as it takes to read (0.4 s a word and half a second,
// voice.js). dir is for whoever records it.
export const FILM_LINES = {
  f2b: { who: 'rook', text: 'They\'re all empty.', dir: 'Quiet, flat, careful.' },
  f2c: { who: 'kite', text: 'I know.', dir: 'Very quiet, no weight on it.' },
  f2a: { who: 'kite', text: 'You are there now. Rest now.', dir: 'By rote, barely voiced, a thing said many times.' },
  f2d: { who: 'rook', text: 'Not one of them has ever looked.', dir: 'Low, tired, no anger left.' },
  f2e: { who: 'kite', text: 'Would you?', dir: 'Dry, gentle.' },
  f3a: { who: 'rook', text: 'What was it for?', dir: 'Quiet, wary.' },
  f3b: { who: 'kite', text: 'For when someone got there.', dir: 'Even, still working the knot.' },
  f3c: { who: 'rook', text: 'Got where?', dir: 'Small, a real question.' },
  cr4: { who: 'rook', text: 'It looks tired.', dir: 'Barely voiced, surprised at himself.' },
  cr5: { who: 'kite', text: 'We told them they were there.', dir: 'Very quiet, flat, finally said.' },
  cr6: { who: 'rook', text: 'Then we go up.', dir: 'Low, shaken, deciding as he says it.' },
};

// DECISION 3. The quieter version drops cr6, the quietest drops all three: delete them here. The
// shots keep their time, and the picture carries it.
const TURN = { tired: 'cr4', told: 'cr5', up: 'cr6' };
const lineIf = (id, at) => (id ? [{ id, at }] : []);

// Where the dead head comes to rest: lying up the crown's last flight, its chin on the top steps.
const REST = (x, y, z) => ({ spot: 'crownRest', off: [x, y, z] });
// Its neck end swings out away from the mountain, clear of the last two hook marks and of the
// camera on them: it has no collision, but it's a lot of bone to be looking through.
export const HEAD_LIES = { base: REST(4, -2.1, 24.3), toward: REST(0.6, 3.1, 5) };

const LAMP = { spot: 'gutteringLamp' };
const LMP = (x, y, z) => ({ spot: 'gutteringLamp', off: [x, y, z] });
const HOOK = (x, y, z) => ({ spot: 'hooks', off: [x, y, z] });
const L1 = (x, y, z) => ({ lantern: 1, off: [x, y, z] });
const L4 = (x, y, z) => ({ lantern: 4, off: [x, y, z] });
const D = (x, y, z) => ({ deck: 'D', off: [x, y, z] });
const BELL = (x, y, z) => ({ spot: 'bell', off: [x, y, z] });
const DOOR = (x, y, z) => ({ spot: 'door', off: [x, y, z] });
const SUMMIT = [0, 174, 0];
// Her hands at the knot round the clapper, on the figure, a little either way. A fox has no fingers to show.
const WORK_A = [-0.12, 0.55, 0.6];
const WORK_B = [0.1, 0.48, 0.62];
// Where her hand goes for the knot at the back of her neck, on the figure.
const KNOT = [-0.03, 0.5, -0.24];
// Where the two of them stand at the lamp, and him, stopped.
const HER = LMP(-0.38, -1.11, 0.8);
const HIM = LMP(-2.6, -1.11, 1.9);
// The stair end the chin comes to. Its neighbors: scene-props.js, spots.stairEnds.
const CHIN = 3;
const ST = (out, up, on = 0) => ({ stair: CHIN, out, up, on });

// Lanterns coming up out of the sea of cloud, far below the Coil's lantern, as the pull-back finds it.
const RISING = [[-14, -32, -16, 0], [-4, -34, -24, 0.4], [6, -31, -14, 0.9], [-22, -35, -2, 1.3], [12, -36, -26, 0.2], [-9, -38, -32, 1.6]]
  .map(([x, y, z, from]) => ({ at: L4(x, y, z), from: -from, rise: 1.4, drift: [0.05, 0.03], sway: 0.3, size: 2.2 }));

// The street, the keepers on the Moon terrace, the pane: scene-props.js's places.
const PANE = (x, y, z) => ({ spot: 'paperPane', off: [x, y, z] });
const CRACK = (x, y, z) => ({ spot: 'crack', off: [x, y, z] });
const SEAT = (x, y, z) => ({ spot: 'seated', off: [x, y, z] });

// Each film is shot for its own place, the way the painting there is lit, and never through a filter.
// One line to a shot at most. The score is out while they play (scenes.js): rain and wind carry them.
export const SCENES = {
  // ---- film 2, street to Steps: the graves. Every lamp is a niche, and every niche is empty ----
  // Gold on gold up here; then down to the teal city in the rain, where nobody looks; then up into the first amber.
  graves: {
    props: ['niches', 'hooks', 'wallShadow', 'paper', 'shutters'],
    during: { niches: { flame: 0.16 }, wallShadow: { slide: 0 }, paper: { turn: 0, rain: 1, pass: null }, shutters: { open: 0 } },
    light: { at: L1(0, 2.2, 0), power: 16 },
    film: { me: L1(-16, 0, 3), section: 2, look: [Math.PI / 2, 0.1] },
    shots: [
      {
        name: 'Low along the wall, pushing in as the two of them walk into the gold',
        dur: 3.6,
        cam: [LMP(-13.4, -0.55, 2.05), LMP(-11.6, -0.45, 2.05)],
        look: [LMP(1.2, 0.3, 0.1), LMP(2, 0.2, 0.1)],
        ease: 'linear',
        fov: [48, 44],
        foxes: {
          rook: { path: [LMP(-6, -1.11, 1.9), HIM], walk: [0, 3.6] },
          kite: { path: [LMP(-4.8, -1.11, 1.3), LMP(-1.4, -1.11, 1.2)], walk: [0, 3.6] },
        },
      },
      {
        name: 'Side on. He has stopped. She goes on to the one that\'s going out',
        dur: 2.9,
        cam: [LMP(1.9, 0.4, 6.1), LMP(1.74, 0.4, 5.88)],
        look: LMP(-0.6, 0.55, 0),
        fov: [46, 44],
        lines: [{ id: 'f2b', at: 0.6 }],
        prop: { niches: { flame: [[0, 0.16], [1.1, 0.24], [1.6, 0.1], [2.9, 0.12]] } },
        foxes: {
          rook: { at: HIM, face: 1.45 },
          kite: { path: [LMP(-1.4, -1.11, 1.2), HER], walk: [0, 1.4], ease: 'smooth', face: Math.PI - 0.42 },
        },
      },
      {
        name: 'The guttering lamp, close, all but out. Her hand comes into the light',
        dur: 2.6,
        cam: [LMP(0.62, 0.16, 1.15), LMP(0.5, 0.12, 0.95)],
        look: LMP(0, 0.02, 0),
        fov: 30,
        ease: 'linear',
        lines: [{ id: 'f2c', at: 0.9 }],
        prop: { niches: { flame: [[0, 0.12], [0.9, 0.05], [1.5, 0.1], [2.6, 0.07]] } },
        foxes: {
          rook: { at: HIM, face: 1.45 },
          kite: { at: HER, face: Math.PI - 0.42, g: [{ t: 1.5, armR: [1.55, 0.05], over: 0.7 }] },
        },
      },
      {
        name: 'At her shoulder, him behind her, not moving. She lights it anyway',
        dur: 4.5,
        cam: [LMP(2.4, 0.24, 1.86), LMP(2.23, 0.22, 1.75)],
        look: LMP(-0.42, -0.1, 0.42),
        fov: [32, 30],
        lines: [{ id: 'f2a', at: 0.9 }],
        prop: { niches: { flame: [[0, 0.08], [2.8, 0.08], [3.5, 1], [4.5, 0.9]] } },
        flame: { at: { hand: 'kite', off: [0, 0.03, 0] }, size: [[0, 0.24], [3.3, 0.24], [3.9, 0]], alpha: 1 },
        foxes: {
          rook: { at: HIM, face: 1.45 },
          kite: { at: HER, face: Math.PI - 0.42, g: [{ t: 0, armR: [1.55, 0.05] }, { t: 2.4, armR: [1.86, 0.02], over: 0.6 }, { t: 4.1, armR: null, over: 0.5 }] },
        },
      },
      {
        name: 'The end of the row. Two empty hooks. His shadow crosses them',
        dur: 2.6,
        cam: [HOOK(0.98, 0.18, 4.35), HOOK(0.88, 0.18, 3.96)],
        look: HOOK(0.05, -0.32, 0),
        fov: 34,
        ease: 'linear',
        prop: { wallShadow: { slide: [[0, 0], [1, 0.08], [2.6, 1]] } },
        foxes: 'none',
      },
      {
        // The beacon's lit. Far below, in the city, the first of anyone to look up: one shutter, a crack,
        // the lamp behind it and a head in the gap. (Kept small: the crowd comes with the bell, at the top.)
        name: 'Down in the city, in the rain, across the street and low. In the wall of shut windows one shutter opens a crack, lamp-lit, and someone looks out, up the mountain',
        dur: 2.4,
        cam: [CRACK(9.2, -3.6, 4.7), CRACK(8.6, -3.5, 4.25)],
        look: [CRACK(0, -0.2, 0.3), CRACK(0, 0, 0.1)],
        fov: [34, 31],
        ease: 'linear',
        drops: 0.35,
        prop: { shutters: { crack: [[0, 0], [0.6, 0], [1.5, 1], [2.4, 1]] } },
        foxes: 'none',
      },
      {
        name: 'Down in the city, in the rain: a lit pane. Two masked shadows pass it with a long wrap, and the one behind the paper turns its back',
        dur: 4.8,
        cam: [PANE(3.7, -0.25, 0.3), PANE(2.6, -0.15, 0.15)],
        look: [PANE(0, 0.05, 0.25), PANE(0, 0.05, 0)],
        fov: [38, 34],
        ease: 'linear',
        lines: [{ id: 'f2d', at: 1.1 }],
        // Focus through the rain on the glass, onto the paper.
        soft: [[0, 1], [0.5, 1], [1.9, 0]],
        drops: [[0, 0.9], [2.4, 0.35], [4.8, 0.3]],
        prop: { paper: { rain: 1, pass: [[0, -1.3], [4.6, 1.3]], turn: [[0, 0], [1.8, 0], [2.6, 1], [3.3, 2]] } },
        foxes: 'none',
      },
      {
        name: 'At the rail, her mask three-quarters on, the gold wall behind. Her hand goes to the knot at her neck',
        dur: 2.4,
        cam: [L1(2.35, 1.05, 6), L1(2.12, 1.05, 5.72)],
        look: L1(0.75, 1.2, 3.6),
        fov: 32,
        ease: 'linear',
        lines: [{ id: 'f2e', at: 0.9 }],
        foxes: {
          rook: { at: L1(-0.9, 0, 3.7), face: 0.05 },
          kite: { at: L1(0.9, 0, 3.6), face: -0.05, g: [{ t: 1.4, reachR: KNOT, over: 0.45 }] },
        },
      },
      {
        name: 'Backs to us at the rail, the teal city below. The look lifts to the first gold, and they go up into it',
        dur: 4.2,
        cam: [L1(0.2, 3, -0.5), L1(0.2, 3.5, -1.4)],
        look: [L1(-3, -4.5, 33), L1(-3, -2.4, 33), L1(-3, 7, 33)],
        ease: 'in',
        fov: [70, 66],
        foxes: {
          rook: { at: L1(-0.9, 0, 3.7), face: 0.05, leap: { at: 2.5, to: L1(4, 4.5, 18), dur: 1.7, h: 2.6 } },
          kite: { at: L1(0.9, 0, 3.6), face: -0.05, leap: { at: 2.7, to: L1(6, 4, 18), dur: 1.5, h: 2.6 } },
        },
      },
    ],
  },

  // ---- film 3, Steps to clouds: the bell. It doesn't ring. The players make the breakthrough themselves ----
  // White-gold and wind. A lantern from somewhere below comes up past them and goes on into the white.
  bell: {
    props: ['bell', 'bellRope', 'lanterns'],
    during: { bellRope: { bound: true } },
    before: { bellRope: { bound: true } }, // what a new climb finds
    after: { bellRope: { bound: false } }, // what the deck looks like once it's been played, or skipped
    // Facing out over the rail, where the film's last shot looks, so the turn into the lens is seen whole.
    film: { me: D(-2, 0, 3), section: 3, look: [-1.1, 0.1] },
    shots: [
      {
        name: 'White-gold, wind in the banners. The bell in its pool, her back, the rope running to it. Far off in the haze, two paper lanterns going up',
        dur: 5.2,
        cam: [D(-4.9, 1.5, 2.95), D(-3.8, 1.45, 2.5)],
        look: [D(4.4, 1.5, -0.2), D(4.5, 1.45, -0.2)],
        fov: [46, 40],
        ease: 'linear',
        soft: [[0, 0.5], [1.4, 0]],
        lanterns: [{ at: D(10, -2.5, 3.2), rise: 1, drift: [0.1, 0], sway: 0.25, size: 1.3 }, { at: D(17, -9, -3.5), rise: 1.1, drift: [0.06, 0], sway: 0.2, size: 1.3 }],
        foxes: {
          kite: { path: [D(0.6, 0, 0.2), D(3.9, 0, -0.5)], walk: [1, 4.9], face: Math.PI / 2, g: [{ t: 5, armR: [1.1, 0.1] }] },
          rook: { at: D(-1.2, 0, 2.3), face: 1.5 },
        },
      },
      {
        name: 'Close. The rope round the clapper, her fingers working the old knot',
        dur: 3.8,
        cam: [BELL(-1.5, -0.02, 1.75), BELL(-1.36, -0.02, 1.56)],
        look: BELL(-0.12, -0.26, 0),
        fov: [34, 30],
        ease: 'linear',
        lines: [{ id: 'f3a', at: 0.6 }],
        foxes: {
          kite: { at: BELL(-0.62, -1.1, -0.6), face: 0.8, g: [{ t: 0, reachR: WORK_A, reachL: WORK_B, over: 0.3 }, { t: 1.2, reachR: WORK_B, reachL: WORK_A, over: 0.5 }, { t: 2.5, reachR: WORK_A, reachL: WORK_B, over: 0.5 }] },
          rook: { at: D(1.2, 0, 1.7), face: 1.2 },
        },
      },
      {
        name: 'Low, from his side: her at the knot, the bell\'s dark mouth over her',
        dur: 3.6,
        cam: [D(1.6, 0.55, 2.4), D(1.75, 0.5, 2.1)],
        look: [BELL(-0.7, -0.3, -0.5), BELL(-0.7, -0.2, -0.5)],
        fov: [38, 34],
        ease: 'linear',
        lines: [{ id: 'f3b', at: 0.5 }],
        foxes: {
          kite: { at: BELL(-0.62, -1.1, -0.6), face: 0.8, g: [{ t: 0, reachR: WORK_B, reachL: WORK_A, over: 0.3 }, { t: 1.4, reachR: WORK_A, reachL: WORK_B, over: 0.5 }, { t: 2.8, reachR: WORK_B, reachL: WORK_A, over: 0.5 }] },
          rook: { at: D(1.2, 0, 1.7), face: 1.2 },
        },
      },
      {
        name: 'His mask, turned to her',
        dur: 2.8,
        cam: [D(3.1, 1.3, 0.4), D(3.04, 1.3, 0.46)],
        look: D(1.2, 1.12, 1.7),
        fov: [30, 28],
        lines: [{ id: 'f3c', at: 0.6 }],
        foxes: {
          kite: { at: BELL(-0.62, -1.1, -0.6), face: 0.8 },
          rook: { at: D(1.2, 0, 1.7), face: 1.9, g: [{ t: 0, head: [-0.02, 0.2], over: 0.4 }] },
        },
      },
      {
        name: 'Her mask tipping up. No answer',
        dur: 1.8,
        cam: [BELL(-2.2, 0.05, 0.95), BELL(-2.18, 0.05, 0.9)],
        look: BELL(-0.62, 0.16, -0.6),
        fov: 28,
        foxes: {
          kite: { at: BELL(-0.62, -1.1, -0.6), face: -1.05, g: [{ t: 0.4, head: [-0.55, 0], over: 0.6 }] },
        },
      },
      {
        name: 'The rope falls to the boards. The clapper hangs free. Only wind',
        dur: 3,
        cam: [BELL(-2.5, -0.62, 0.4), BELL(-2.44, -0.6, 0.37)],
        look: BELL(0.02, -0.5, 0),
        fov: 42,
        ropeFall: { from: 0.4, dur: 1.1 },
        foxes: 'none',
      },
      {
        // Someone below still sends them up: one past them, and more coming. The turn into your own lens
        // keeps the horizon level and goes round the foxes (scenes.js, place).
        name: 'Both at the rail, looking up into the white. A lantern comes up past them and goes on into it, and two more below. Back behind your own fox, and no cut',
        dur: 5.6,
        cam: [D(4, 1, -2.6), D(3.2, 1.1, -2.2)],
        look: [D(-6, 3.2, 3), D(-6, 4.4, 3)],
        fov: [64, 62],
        toPlayer: 3.4,
        lanterns: [
          { at: D(-5.3, 0.3, 1.2), rise: 1, drift: [-0.06, 0], sway: 0.15, size: 1.3 },
          { at: D(-12, -1.6, 5.5), from: 0.6, rise: 1.1, drift: [-0.05, 0.03], sway: 0.2, size: 1.3 },
          { at: D(-17, -2.4, -2), from: 1.5, rise: 1.2, drift: [-0.04, 0], sway: 0.2, size: 1.3 },
        ],
        prop: { bellRope: { bound: false } },
        foxes: {
          rook: { at: { player: 0, within: 9, of: { deck: 'D' }, or: D(-3.6, 0, 0.3) }, face: -1.1, lookUp: true, endFace: { slot: 0, at: 2.2 } },
          kite: { at: { player: 1, within: 9, of: { deck: 'D' }, or: D(-3.6, 0, 2.1) }, face: -1.1, lookUp: true, endFace: { slot: 1, at: 2.2 } },
        },
      },
    ],
  },

  // ---- film 4: the Coil's rise, and the turn. The game is paused under it ----
  // Ultramarine and moon. How high they are, the two who sat down and stayed, and then what climbs.
  rise: {
    owns: ['coilRise'],
    coil: true,
    light: { at: L4(0, 2.2, 0), power: 14 },
    film: { me: L4(0, 0, 2), section: 4, look: [0, 0.1] },
    shots: [
      {
        // Far below, through the cloud, lanterns are coming up: more than at the bell. Someone still sends them.
        name: 'The long pull-back: their masks at the lantern, then up and away past the rafts and the stairs that end in air, until the mountain and the sea of cloud are under them. Small lights come up out of the cloud',
        dur: 4.6,
        cam: [L4(0.1, 1.25, 3.4), L4(2, 3, 8), L4(10, 9, 24), L4(22, 17, 46)],
        look: [L4(0, 1.1, 0.9), L4(0, 0.6, 0), L4(-1, -6, -6), L4(-3, -14, -12)],
        ease: 'in',
        fov: [30, 50],
        lines: [{ id: 's4l1', at: 0.9 }],
        coil: { t: [0, 4.6], rise: 0 },
        lanterns: RISING,
        foxes: {
          rook: { at: L4(-1.1, 0, 0.8), face: 0.15 },
          kite: { at: L4(1.1, 0, 0.9), face: -0.1 },
        },
      },
      {
        name: 'Her mask, close, cold. She looks out at the cloud',
        dur: 2.2,
        cam: [L4(2.15, 1.02, 2.85), L4(2.02, 1.04, 2.68)],
        look: L4(1.05, 1.16, 0.9),
        fov: 28,
        ease: 'linear',
        lines: [{ id: 's4l2', at: 0.3 }],
        coil: { t: [4.6, 6.8], rise: 0 },
        foxes: {
          rook: { at: L4(-1.1, 0, 0.8), face: 0.15 },
          kite: { at: L4(1.1, 0, 0.9), face: -0.1, g: [{ t: 0.1, head: [0.1, -0.3], over: 0.6 }] },
        },
      },
      {
        // Not the siblings: two who stopped here long ago, sat apart, bowed, crusted white, no scarves.
        // All that shows of it is a ridge of its back breaking the cloud, a long way out. The card is next.
        name: 'Low behind them on the Moon terrace: the two keepers who sat down at the rail and stayed, far apart, folded over, white with rime. Between them, a long way out, a ridge of something breaks the cloud',
        dur: 2.8,
        cam: [SEAT(2.75, 0.56, 3.65), SEAT(2.45, 0.52, 3.15)],
        look: [SEAT(-3, 0.22, -6), SEAT(-3, 0.34, -6)],
        fov: [44, 42],
        ease: 'linear',
        coil: { t: [17.4, 19], rise: [[0, 0.06], [2.8, 0.14]] },
        foxes: 'none',
      },
      {
        name: 'It comes up through the ring along the stones',
        dur: 3,
        cam: [{ raft: 0, off: [2, 0.8, 9] }, { raft: 0, off: [2, 0.9, 8.6] }],
        look: [{ seg: 8, min: 136 }, { seg: 12, off: [0, 2, 0], min: 146 }],
        fov: [56, 50],
        card: ['Something is climbing', 'The Coil'],
        lines: [{ id: 'cr1', at: 0.6 }],
        coil: { t: [29, 31], rise: [[0, 0.2], [3, 0.8]], jaw: 0 },
        foxes: 'none',
      },
      {
        name: 'Rags of the long wrap in its joints, rusted harpoons between its bones, trailing cable',
        dur: 2.8,
        cam: [{ raft: 4, off: [8.4, 2, 1.4] }, { raft: 4, off: [8.1, 2, 1.3] }],
        look: [{ raft: 4, off: [-18, 6, -1] }, { raft: 4, off: [-18, 6.4, 0] }],
        fov: 44,
        ease: 'linear',
        lines: [{ id: 'cr2', at: 0.5 }],
        coil: { t: [31, 32.6], rise: 1, jaw: 0 },
        foxes: 'none',
      },
      {
        name: 'Low, from below, up the tower to the summit. It lifts toward the top, reaches, and stops short',
        dur: 3.6,
        cam: [[80, 128, -58], [79.3, 128.2, -57.5]],
        look: [[24, 160, 8], [24, 160.6, 8]],
        fov: [40, 35],
        ease: 'linear',
        lines: [{ id: 'cr3', at: 0.4 }],
        coil: {
          t: [35.4, 36.2],
          rise: 1,
          w: [[0, 0], [2.3, 1]],
          head: [[0, ST(23, 14, 3)], [2.3, ST(21, 23, 0)], [3.2, ST(20, 25.5, 0)], [3.6, ST(20, 24.4, 0)]],
          look: SUMMIT,
          lookK: [[0, 0.3], [2.1, 1]],
          jaw: 0,
        },
        foxes: 'none',
      },
      {
        name: 'Its chin settles on a stair end, and rests',
        dur: 2.2,
        cam: [[-4, 148, 14], [-3.75, 148, 14.07]],
        look: [24, 148, 19],
        fov: [42, 40],
        ease: 'linear',
        coil: {
          t: [36.4, 36.84],
          rise: 1,
          w: 1,
          head: [[0, ST(20, 24.4, 0)], [0.9, ST(22.5, 6.4, 0)], [1.35, ST(22.5, 5.3, 0)], [2.2, ST(22.5, 5.2, 0)]],
          look: [[0, SUMMIT], [0.9, ST(0, 3.6, 0)], [2.2, ST(0, 2.4, 0)]],
          lookK: 1,
          jaw: 0,
        },
        foxes: 'none',
      },
      {
        name: 'The two of them. His mask turns to her',
        dur: 2.4,
        cam: [L4(-0.1, 1.25, 6.2), L4(-0.1, 1.27, 5.9)],
        look: L4(0, 1.05, 1.4),
        fov: [34, 32],
        lines: lineIf(TURN.tired, 0.5),
        coil: { t: [37.6, 40], rise: 1, jaw: 0 },
        foxes: {
          rook: { at: L4(-1, 0, 2.2), face: 0.1, g: [{ t: 0.2, head: [-0.1, -0.85], over: 0.4 }] },
          kite: { at: L4(1, 0, 2.3), face: -0.1 },
        },
      },
      {
        name: 'Her mask, close. Said at last. His ear goes flat behind her',
        dur: 2.8,
        cam: [L4(2.1, 1.28, 4.3), L4(1.95, 1.28, 4.05)],
        look: L4(0.95, 1.15, 2.3),
        fov: 27,
        ease: 'linear',
        lines: lineIf(TURN.told, 0.4),
        coil: { t: [40, 42.8], rise: 1, jaw: 0 },
        foxes: {
          rook: { at: L4(-1, 0, 2.2), face: 0.1, g: [{ t: 0, head: [-0.1, -0.85] }, { t: 2.2, ear: 1.15, over: 0.2 }] },
          kite: { at: L4(1, 0, 2.3), face: -0.1, g: [{ t: 0.2, head: [0.1, 0] }] },
        },
      },
      {
        name: 'The head turns to them and breathes out. Her scarf lifts toward it. Her hand covers the knot. He steps half in front',
        dur: 3.6,
        cam: [L4(-5.2, 1.2, 1.7), L4(-5, 1.2, 1.9)],
        look: [L4(1, 1.8, 9), L4(1, 1.9, 9)],
        fov: [62, 60],
        lines: lineIf(TURN.up, 1.3),
        coil: {
          t: [63.2, 64],
          rise: 1,
          w: [[0, 0.8], [1, 1]],
          head: [[0, L4(18, 9, 40)], [1.2, L4(12, 7, 36)]],
          look: L4(0, 0.5, 2),
          lookK: [[0, 0.1], [1.3, 0.5]],
          jaw: 0,
        },
        fx: [{ at: 1, puff: { coil: 'mouth' }, n: 5, spread: 3, size: 6, color: 0xcfd2e4, life: 1.8 }, { at: 1.4, puff: { coil: 'mouth', off: [0, -1, -6] }, n: 5, spread: 3, size: 7, color: 0xcfd2e4, life: 1.8 }],
        foxes: {
          rook: { path: [L4(-0.2, 0, 2.3), L4(1.3, 0, 5.3)], walk: [1.3, 2], ease: 'smooth', face: 0.3, harpoon: 2.4, g: [{ t: 2.6, armR: [1.5, 0.05], over: 0.35 }] },
          kite: { at: L4(-0.9, 0, 3.1), face: 0.3, scarf: { to: L4(-16, 3, 16), k: [[0.9, 0], [1.4, 60], [3.6, 60]] }, g: [{ t: 1.5, reachR: KNOT, over: 0.45 }] },
        },
      },
    ],
  },

  // ---- film 5a: the rain stops. One door opens, and no other: the crowd comes with the bell, at the top ----
  // Teal and wet and dark, with no rain falling: the door, the hand, and nothing landing on it. Then the head gets there.
  'coil-death': {
    owns: ['coilDead'],
    lead: { lines: [{ id: 'cd1', at: 1.05, big: true }] },
    props: ['door', 'doorHand', 'wraps', 'rainless'],
    during: { door: { open: 0 }, doorHand: { visible: false, pose: 'palm' } },
    film: { me: { raft: 0 }, section: 4, look: [0.3, 0.1], risen: true, kill: true },
    shots: [
      {
        name: 'The street, with no rain. The last drops come off the eaves. The same door, far off, and every other one shut',
        dur: 3.2,
        cam: [DOOR(-0.7, 1.5, 17.9), DOOR(-0.7, 1.5, 16.8)],
        look: DOOR(-0.4, 1.9, 0),
        fov: 54,
        ease: 'linear',
        soft: [[0, 0.5], [1.2, 0]],
        prop: { door: { open: [[2.2, 0], [3.2, 0.3]] } },
        foxes: 'none',
      },
      {
        // big: the line is said under the slow moment (story.js), which hides the small caption.
        name: 'It opens. The small hand comes out, palm up. Nothing lands on it. It closes',
        dur: 5.4,
        cam: [DOOR(2.9, 1.25, 1.75), DOOR(2.66, 1.2, 1.56)],
        look: DOOR(-0.25, 0.85, 1),
        fov: [26, 23],
        lines: [{ id: 'cd2', at: 0.9, big: true }],
        fx: [{ at: 0, sound: 'door' }], // the creak as it opens (audio.js, rec_door)
        prop: {
          door: { open: [[0, 0.3], [0.9, 0.85]] },
          doorHand: { visible: [[0, false], [0.9, true]], pose: [[0, 'closed'], [1.1, 'closing'], [1.35, 'palm'], [4.1, 'closing'], [4.5, 'closed']] },
        },
        foxes: 'none',
      },
      {
        name: 'Up top. The body still falling apart into the cloud. The head comes on, to the crown\'s last steps',
        dur: 2.6,
        cam: [[58, 153, 8], [57.4, 153, 7.75]],
        look: [6, 159, 8],
        fov: 46,
        foxes: 'none',
        dead: {
          head: [[0, REST(13, 6, 45)], [2.6, REST(4.6, 0.2, 26.2)]],
          look: [[0, REST(4, 7, 10)], [2.6, REST(0.6, 4.4, 5)]],
        },
      },
      {
        name: 'Its chin on the stone. It got there',
        dur: 3,
        cam: [[30, 162, -22], [29.25, 161.8, -21.52]],
        look: [7.5, 159.4, -1],
        fov: [32, 30],
        ease: 'linear',
        foxes: 'none',
        dead: {
          head: [[0, REST(4.6, 0.2, 26.2)], [0.42, HEAD_LIES.base], [0.62, REST(4, -1.9, 24.2)], [0.86, HEAD_LIES.base]],
          look: [[0, REST(0.6, 4.4, 5)], [0.42, HEAD_LIES.toward]],
        },
        fx: [{ at: 0.4, puff: REST(0, -0.2, 1.5), n: 6, spread: 1.6, size: 1.6, color: 0xcdbfb4, life: 1.1 }, { at: 0.7, puff: REST(0, -0.2, 3), n: 3, spread: 1.2, size: 1.1, color: 0xcdbfb4, life: 0.9 }],
      },
    ],
  },
};
