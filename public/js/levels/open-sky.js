// Open Sky: above the clouds. Release. The painted dome, the moon, the sea of cloud in
// periwinkle and cream, all baked in sky.js and read by this level. Owned by the sky agent.
// The dome here is the finished one in sky.js, so there's no `dome` field: only surfaces, air
// and frame.
import { tileWave } from '../brush.js';
import { HALO } from '../halo.js';
import { GOLD_RAMP, MOON_DIR, SKY_RAMP } from '../sky.js';
import { LEVEL, bodyHalf, tierHalf } from '/shared/level.js';
import { PLACES as P } from './places.js';

// Long loaded strokes, parallel as the dome's are, then a few smaller ones on top. These are the
// fine marks now, inside the world's big strokes, and only near. A low ridge is what keeps a wall
// from looking like fur, but with none the big strokes read as flat blots up close.
const WALL_PASSES = [
  { n: 130, w: [22, 34], l: [80, 140], lit: 0.2, spread: 0.5 },
  { n: 420, w: [11, 18], l: [48, 96], lit: 0.32, spread: 0.7 },
  { n: 260, w: [5, 9], l: [24, 52], lit: 0.42, spread: 0.8 },
];
const GROUND_PASSES = [
  { n: 120, w: [24, 38], l: [90, 150], lit: 0.14, spread: 0.5 },
  { n: 420, w: [12, 20], l: [50, 100], lit: 0.22, spread: 0.7 },
  { n: 240, w: [5, 10], l: [24, 54], lit: 0.28, spread: 0.85 },
];

// The same flow the dome is painted on: a long wave, and eddies that strokes wheel around, with
// bands of light and dark running down their arms. Everything here tiles, 8 m to the tile.
const TAU = Math.PI * 2;
const wrap = (d) => d - Math.round(d);
function flow(base, eddies, waves) {
  const across = Math.round(Math.cos(base)) === 0;
  const at = (u, v) => {
    const wave = tileWave(u, v);
    const a0 = base + wave * waves;
    let fx = Math.cos(a0);
    let fy = Math.sin(a0);
    let band = Math.sin(TAU * (across ? 3 * u + v : 3 * v + u) + wave * 0.8) * 0.7;
    let inf = 0;
    for (const [cx, cy, reach, sense, arms] of eddies) {
      const dx = wrap(u - cx);
      const dy = wrap(v - cy);
      const d = Math.hypot(dx, dy) || 1e-4;
      const g = Math.exp(-(d * d) / (reach * reach));
      const w = 2.6 * g;
      fx += (w * sense * -dy) / d - (w * 0.34 * dx) / d;
      fy += (w * sense * dx) / d - (w * 0.34 * dy) / d;
      if (g > inf) {
        inf = g;
        band += (Math.sin(arms * Math.atan2(dy, dx) * sense + Math.log(d + 0.02) * 5.6) - band) * Math.min(1, g * 1.6);
      }
    }
    return { angle: Math.atan2(fy, fx), band };
  };
  return {
    field: (u, v) => at(u, v).angle,
    // The third channel holds the band, not warm or cool: it is what makes the value run in ribbons.
    hue: (u, v, rnd) => 0.5 + at(u, v).band * 0.36 + (rnd() - 0.5) * 0.16,
  };
}
const WALL_FLOW = flow(Math.PI / 2, [[0.28, 0.34, 0.16, 1, 2], [0.74, 0.78, 0.13, -1, 2]], 0.3);
const GROUND_FLOW = flow(0, [[0.3, 0.7, 0.19, -1, 3], [0.8, 0.2, 0.15, 1, 2]], 0.42);

// Lit surfaces up here are repainted from the sky's own palette: the light says how bright, the
// stroke decides which of the dome's colors it lands on, and each change of color is a stroke's
// edge. Saturated things (lacquer rails, lamplight) keep their own color.
const HEAD = `
  uniform float uODim;
  uniform vec3 uOMir;
  ${SKY_RAMP}
  ${GOLD_RAMP}
`;

const LIGHT = `
  {
    float oL=dot(outgoingLight,vec3(.3,.59,.11));
    vec3 oAlb=max(diffuseColor.rgb,vec3(.0001));
    float oMax=max(oAlb.r,max(oAlb.g,oAlb.b));
    // What keeps its own color: lacquer in the albedo. Where the light itself is warm (a lit window, a
    // lamp) the strokes stay and it's that light they're painted in.
    vec3 oLc=outgoingLight/(oAlb+.02);
    float oLacquer=smoothstep(.75,.93,(oMax-min(oAlb.r,min(oAlb.g,oAlb.b)))/oMax);
    float oLamp=smoothstep(.24,.6,(oLc.r-oLc.b)/(oLc.r+oLc.b+.3));
    // Timber stays dark and plaster takes the light: what the thing is made of sets how far the paint can move it.
    float oAl=dot(oAlb,vec3(.3,.59,.11));
    float oMat=smoothstep(.015,.16,oAl);
    // The rafts are stone, however dark: the moon is on their sides too.
    float oRaft=step(14.,max(abs(vWPos.x),abs(vWPos.z)))*step(130.,vWPos.y);
    oMat=max(oMat,oRaft);
    float oV=oL/(oL+.42)*1.42;
    float oM=dot(wn,uMoonDir);
    // Facing the moon it's lit, whichever way the world's fill light says. Facing down, it holds the sea's light.
    oV+=oMat*(max(oM,0.)*.26-max(-oM,0.)*.06)+max(-wn.y,0.)*.16;
    // Decks sit below the cloud in value, so a floor still reads as a floor. The sky lands on them next.
    bool oUp=pUp&&wn.y>0.;
    if(oUp)oV*=.74;
    // Their sides are too dark to take a stroke by the light alone, so the stroke itself sets it.
    else oV+=oRaft*(pStroke.r-.32)*.6;
    // Big shapes first, then the ribbon this stroke lies in, then the stroke's own value.
    oV=min(mix(oV,smoothstep(.04,.96,oV),.55),.84)+(nz.r-.5)*.2*(.35+.65*oMat)+(pStroke.b-.5)*mix(oUp?.46:.34,.66,oMat)+(pStroke.r-.5)*mix(.2,.26,oMat);
    // Where the place stands on the ramp. A dark place is deep ultramarine and a bright one cream,
    // rather than the same blue dimmed or lit. Pools and dark masses move it the same way.
    float oKey=pM.a*2.-1.;
    // A dark stroke stays dark in a bright place: that's what a ribbon of ultramarine on a white wall is.
    float oDk=smoothstep(.1,.42,pStroke.r);
    // And the lightest stroke holds in a dark place: that's the moon on a dark floor.
    float oHold=oKey<0.?1.-smoothstep(.7,.95,pStroke.r):oDk;
    oV+=oKey*(oKey<0.?.62:.8)*oHold*(.3+.7*oMat);
    // The grade that comes next does the same.
    pM.a=.5+(pM.a-.5)*oHold;
    // When the Coil is up the sky and the walls go down, and only what the moon is on holds: the
    // spiral in the arena's boards comes up out of the dark.
    oV*=1.-uODim*.42*(1.-smoothstep(.74,.92,pStroke.r)*.8);
    // Where a place is warm the lights take the dome's gold, stroke by stroke, and the darks stay blue.
    float oW=clamp((pM.r-pM.b)*5.,0.,1.);
    // Slate stays slate: gold lands on boards and plaster, not on the tiles of a roof.
    if(oUp)oW*=1.-smoothstep(1.02,1.2,oAlb.b/(oAlb.r+.001));
    // A place with blue in its warmth goes through rose. One without goes straight to gold.
    float oRose=clamp((pM.b-pM.g)*14.,0.,1.);
    // Round the arena, at the height of a fight, nothing on a wall goes blacker than ultramarine, so
    // what's black up there is an enemy.
    if(wn.y<.9&&oV<.38)oV=mix(oV,.38+(oV-.38)*.34,smoothstep(133.,137.,vWPos.y)*(1.-smoothstep(170.,175.,vWPos.y)));
    // A lighter stroke leans warm and a darker one cool, the way the dome's do.
    vec3 oC=skyRamp(oV,clamp((pStroke.r-.5)*3.+.5,0.,1.))*(1.+(pStroke.g-.5)*.6);
    if(oW>.01)oC=mix(oC,goldRamp(min(oV,oUp?.74:.8)+(pStroke.r-.5)*.1,oRose)*(1.+(pStroke.g-.5)*.6)*(oUp?mix(vec3(.7,.56,.32),vec3(.8,.5,.5),oRose):vec3(1.)),oW);
    oC*=mix(vec3(1.),oAlb/max(dot(oAlb,vec3(.33)),.01),.28);
    // A dark stroke in a bright place is pure color: the ribbon of ultramarine on the white wall.
    if(oKey>.1)oC*=mix(vec3(1.),vec3(.62,.96,2.3),(1.-oDk)*smoothstep(.1,.28,oKey));
    oC*=mix(vec3(1.),vec3(.5,.66,.9),uODim);
    // Under a lit window the plaster holds that light in big strokes, gold running down from the sill.
    vec3 oLit=mix(goldRamp(min(oV,.7)+.06+(pStroke.b-.5)*.4,0.),outgoingLight*max(.86+(pStroke.b-.5)*.8+(pStroke.r-.5)*.6,.4),.3);
    oC=mix(oC,oLit,oLamp);
    outgoingLight=mix(outgoingLight,oC,pW*(1.-oLacquer)*(oUp?mix(.7,.94,oW):.86));
    // What wet decks and tiles mirror (see wetHighChunk) goes on top, in the dome's real colors.
    outgoingLight+=skyMir*uOMir*(1.-uODim*.5)*mix(vec3(1.),vec3(.8,.56,.24),oW*smoothstep(.34,.6,pStroke.r));
  }
`;

// ---------- the hand, for a tower seen from all round ----------
// Metres round the walls of a floor, from the (-h, +h) corner, as one line of the arm. `at(s)` is
// the height there. value and hue are functions of s. Corners don't interrupt it.
const SIDES = [
  ['+z', 0, 1, (h, d) => d - h],
  ['+x', 1, 0, (h, d) => h - d],
  ['-z', 0, -1, (h, d) => h - d],
  ['-x', -1, 0, (h, d) => d - h],
];
function aroundWalls(p, h, s0, s1, at, { value, hue, step = 1.3, ...rest }) {
  const side = 2 * h;
  let s = s0;
  while (s < s1 - 0.01) {
    const i = Math.floor(s / side + 1e-6);
    const end = Math.min(s1, (i + 1) * side);
    const [face, fx, fz, u] = SIDES[((i % 4) + 4) % 4];
    const pts = [];
    const y0 = at(s);
    for (let q = s; ; q += step) {
      const t = Math.min(q, end);
      pts.push([u(h, t - i * side), at(t) - y0]);
      if (t >= end) break;
    }
    const a = s;
    const span = end - s;
    if (pts.length > 1) p.sweep(face, fx * h, y0, fz * h, pts, { ...rest, value: (k) => value(a + span * k), hue: (k) => hue(a + span * k) });
    s = end + 0.001;
  }
}

// A point on a rounded square round the spire. t is in turns, going the same way as aroundWalls.
function ringAt(t, r, out = [0, 0]) {
  const a = Math.PI / 2 - t * TAU;
  const c = Math.cos(a);
  const s = Math.sin(a);
  out[0] = r * Math.sign(c) * Math.abs(c) ** 0.4;
  out[1] = r * Math.sign(s) * Math.abs(s) ** 0.4;
  return out;
}
function aroundFloor(p, y, r, t0, t1, opts) {
  const n = Math.max(3, Math.ceil(Math.abs(t1 - t0) * 44));
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(ringAt(t0 + ((t1 - t0) * i) / n, r, [0, 0]));
  p.sweep('up', 0, y, 0, pts, opts);
}

// One long stroke of the arm round the walls, thin at both ends: it lands, swells and lifts off.
// at(s) is its height, w(k), value(k), hue(k) are by how far along, 0 to 1.
function trail(p, h, s0, s1, at, { w, value, hue, step = 0.45, lit = 0.3, spread = 0.35, jitter = 0.03, long = 2.4 }) {
  const side = 2 * h;
  for (let s = s0; s < s1; s += step) {
    const i = Math.floor(s / side + 1e-6);
    const [face, fx, fz, u] = SIDES[((i % 4) + 4) % 4];
    const d = s - i * side;
    const k = (s - s0) / (s1 - s0);
    const a = u(h, d);
    const dir = u(h, d + 1) - a;
    const ang = Math.atan2(at(s + 0.4) - at(s), dir * 0.4);
    const W = w(k);
    if (W < 0.02) continue;
    for (let n = 0; n < 2; n++) {
      const off = (p.rnd() - 0.5) * W * spread * 2;
      p.stroke(face, fx ? fx * h : a, at(s) + off, fz ? fz * h : a, { angle: ang + (p.rnd() - 0.5) * 0.05, len: Math.max(step * 2.2, W * long), w: W, value: value(k) + (p.rnd() - 0.5) * jitter, hue: hue(k) + (p.rnd() - 0.5) * jitter, lit });
    }
  }
}
const swell = (W, a = 0.18, b = 0.45) => (k) => W * Math.min(1, k / a) ** 0.7 * Math.min(1, (1 - k) / b) ** 0.9;

// The arms of a spiral as runs of points, cut wherever keep(u, v) says no. A gesture, not dabs.
function spiralRuns(arm, arms, off, r0, r1, tight, sense, keep, sx = 1, sy = 1) {
  const runs = [];
  let run = [];
  const end = Math.log(r1 / r0) / tight;
  for (let t = 0; t <= end; t += 0.11) {
    const r = r0 * Math.exp(tight * t);
    const a = (arm / arms) * TAU + off + sense * t;
    const pt = [Math.cos(a) * r * sx, Math.sin(a) * r * sy];
    if (keep(pt[0], pt[1])) run.push(pt);
    else {
      if (run.length > 2) runs.push(run);
      run = [];
    }
  }
  if (run.length > 2) runs.push(run);
  return runs;
}

// ---------- the places, bottom to top ----------
const deckE = LEVEL.decks.find((d) => d.name === 'E');

// 22. The first breath. You come up through the white and this is what's under your feet: a raft,
// its boards running like water past a hull, all of them toward the spire, dark where you land and
// bright on the far edge.
function cloudDeck(p) {
  const { x, z, y } = deckE;
  const L = Math.hypot(x, z);
  const ux = -x / L;
  const uz = -z / L;
  const at = (along, across) => [ux * along - uz * across, uz * along + ux * across];
  p.dark(x - ux * 6, y + 1, z - uz * 6, 6, 0.5, { color: 0x101858, squash: 0.5 });
  p.pool(x + ux * 7, y + 1, z + uz * 7, 6, 0xdfe9ff, 0.2, { squash: 0.5 });
  for (let i = -6; i <= 6; i++) {
    const light = i % 2 === 0;
    const pts = [];
    for (let a = -8; a <= 8; a += 2) {
      const k = (a + 8) / 16;
      pts.push(at(a, i * 1.04 * (1 - 0.34 * k) + Math.sin(a * 0.42 + i * 1.7) * 0.5));
    }
    p.sweep('up', x, y, z, pts, {
      w: light ? 0.3 : 0.44,
      passes: 3,
      value: light ? (k) => 0.42 + 0.36 * k : (k) => 0.12 + 0.12 * k,
      hue: light ? (k) => 0.5 + 0.26 * k : () => 0.04,
    });
  }
  // The wake: two long white curves off the far corners, out over the roof's lip.
  p.curl(x + ux * 9 - uz * 9, y + 1.5, z + uz * 9 + ux * 9, 11, 0xe6eeff, 0.09);
  p.curl(x + ux * 9 + uz * 9, y + 1, z + uz * 9 - ux * 9, 9, 0xe6eeff, 0.08);
}

// 23. High key: the only white wall in the game, long calm strokes, and on it the first ribbon of
// ultramarine: one clean stroke. It starts at the height of your eye beside you and climbs in a
// single line, round the corner and on up to the eave, and you look up along it to the next floor.
function aboveTheCloud(p) {
  const h = bodyHalf(9);
  const y0 = 108;
  const s0 = h * 4; // the south side, low, where it comes in along the wall
  const s1 = h * 6; // the west side, where you land, it starts to climb
  const s2 = h * 8;
  const s3 = h * 10;
  const at = (s) => {
    // Just over the dark foot of the wall, at the height of your eye.
    if (s < s1) return y0 + 2.5 + 0.1 * ((s - s0) / (s1 - s0));
    if (s < s2) return y0 + 2.6 + 6.6 * ((s - s1) / (s2 - s1)) ** 1.5;
    return y0 + 9.2 + 1.4 * Math.min(1, (s - s2) / (s3 - s2));
  };
  // Saturated and in the middle of the blues, not the near-black a value of 0 would give.
  const ribbon = { step: 0.32, spread: 0.05, jitter: 0.01, lit: 0.16, long: 2.8, value: () => 0.07, hue: () => 0.36 };
  trail(p, h, s0 + 3, s3, at, { ...ribbon, w: swell(0.56, 0.1, 0.16) });
  // It runs in across the boards from the rail first, and leaves them where it meets the wall.
  p.sweep('up', 0, y0, 0, [[-12.8, -13.2], [-11.6, -11.4], [-10.2, -10.2], [-9, -9.4]], { w: 0.5, passes: 5, jitter: 0.16, value: () => 0.07, hue: () => 0.36, lit: 0.16 });
}

// 24. The proof. You come over the rail at the lantern with the wall in front of you, and it stands
// in the eye of a gold and ultramarine swirl that fills the whole side, bay to bay, and comes down
// over the boards so its arms still wrap the lantern from along the walkway. The other sides are dark and quiet.
function moonTerrace(p) {
  const W = -7.5;
  const y = 120;
  const lz = -0.13;
  const lx = -10.4;
  const cy = y + 3.6;
  // The wall beyond it falls away.
  p.dark(0, y + 6, 11, 6.4, 0.5, { color: 0x101858, rx: 5.4, rz: 2.6 });
  p.dark(0, y + 6, -11, 6.4, 0.5, { color: 0x101858, rx: 5.4, rz: 2.6 });
  p.dark(10, y + 6, 0, 6.4, 0.42, { color: 0x101858, rx: 2.6, rz: 11 });
  // Warm air on this side only, so the swirl's lights land on gold and its darks stay blue.
  p.wash(-8.8, y + 6.4, lz, 2.4, 3.8, 11, 0xffc070, 0.95);
  p.wash(-8.8, y + 3, lz, 2, 1.7, 9, 0xffc070, 0.85);
  p.pool(-9.6, y + 3.4, lz, 3, 0xffe2b0, 0.42);
  const onWall = (u, v) => Math.abs(u + lz) < 7.6 && v + cy > y - 0.1 && v + cy < y + 11.2;
  const arms = 3;
  const lay = (runs, opts) => { for (const r of runs) p.sweep('-x', W, cy, lz, r, opts); };
  for (let arm = 0; arm < arms; arm++) {
    const k = { tight: 0.2 };
    lay(spiralRuns(arm, arms, 0, 0.9, 11, k.tight, 1, onWall), { w: 0.72, passes: 3, jitter: 0.4, lit: 0.22, value: () => 0.04, hue: () => 0.02 });
    lay(spiralRuns(arm, arms, TAU / arms / 2, 0.9, 11, k.tight, 1, onWall), { w: 0.6, passes: 4, jitter: 0.32, lit: 0.34, value: (q) => 0.96 - q * 0.2, hue: (q) => 1 - q * 0.14 });
    lay(spiralRuns(arm, arms, TAU / arms / 2 + 0.24, 1.2, 11, k.tight, 1, onWall), { w: 0.16, passes: 3, jitter: 0.2, lit: 0.42, value: () => 1, hue: () => 1 });
  }
  p.rings('-x', W, cy, lz, [[1.5, 0.96, 1, 0.22], [1, 1, 1, 0.22], [0.55, 1, 1, 0.22]], { len: 0.42 });
  // The same arms over the boards, drawn out along the walkway round the lantern's foot.
  const onBoards = (u, v) => Math.abs(u) < 2.1 && Math.abs(v) < 12.4;
  for (let arm = 0; arm < 2; arm++) {
    for (const r of spiralRuns(arm, 2, 0.5, 1, 12, 0.17, 1, onBoards, 0.42, 1)) p.sweep('up', lx, y, lz, r, { w: 0.42, passes: 4, jitter: 0.3, lit: 0.3, value: (q) => 0.94 - q * 0.22, hue: (q) => 1 - q * 0.2 });
    for (const r of spiralRuns(arm, 2, 0.5 + Math.PI / 2, 1, 12, 0.17, 1, onBoards, 0.42, 1)) p.sweep('up', lx, y, lz, r, { w: 0.5, passes: 3, jitter: 0.3, lit: 0.2, value: () => 0.05, hue: () => 0.04 });
  }
}

// 25. Everything streams one way round the spire. The wall is quiet cerulean, and over it go a few
// very wide single strokes, each landing, swelling and lifting off, a different height in each bay,
// with quiet wall between them. Where you come up, they break in one great eddy.
function windFloor(p) {
  const i = 11;
  const h = bodyHalf(i);
  const R = tierHalf(i);
  const y0 = i * 12;
  const { rnd } = p;
  // The boards: full rings first, so the eye can't find a cross stroke, then streaks on top.
  for (let r = h + 0.4; r < R - 0.1; r += 0.46) {
    const t = rnd();
    aroundFloor(p, y0, r, t, t + 1, { w: 0.34, passes: 2, jitter: 0.25, value: () => 0.28 + rnd() * 0.3, hue: () => 0.3 + rnd() * 0.3, lit: 0.3 });
  }
  for (let n = 0; n < 34; n++) {
    const t = rnd();
    const len = 0.1 + rnd() * rnd() * 0.5;
    const light = n % 3 !== 0;
    aroundFloor(p, y0, h + 0.3 + rnd() * (R - h - 0.4), t, t + len, {
      w: 0.08 + rnd() * 0.14, passes: 2, jitter: 0.2,
      value: light ? (k) => 0.72 + 0.26 * Math.sin(k * Math.PI) : () => 0.08,
      hue: light ? () => 0.82 : () => 0.02,
      lit: 0.34,
    });
  }
  // The walls. By hand: where round the tower it starts, how far it runs, how high, how wide.
  const S = h * 8;
  const eddyS = h * 6 + h + 1.5; // on the west side, at z = 1.5, straight in front of where you land
  for (const [s, len, yy, W, kind] of [
    [eddyS + 6.5, 15, 7.6, 0.8, 1],
    [eddyS + 9.5, 12, 2.6, 0.5, 0],
    [eddyS + 22, 13, 5.4, 0.95, 1],
    [eddyS + 25, 16, 9.3, 0.42, 1],
    [eddyS + 36, 11, 2.2, 0.72, 1],
    [eddyS + 32, 7, 8.2, 0.48, 0],
  ]) {
    const wave = rnd() * 6;
    const at = (q) => y0 + yy + Math.sin((q - s) * 0.14 + wave) * 0.4 + (q - s) * 0.012;
    if (kind) {
      trail(p, h, s, s + len, at, { w: swell(W, 0.12, 0.55), value: (k) => 0.93 + 0.05 * Math.sin(k * 3), hue: () => 0.82, step: 0.5, lit: 0.34, spread: 0.3 });
    } else {
      trail(p, h, s, s + len, at, { w: swell(W, 0.15, 0.5), value: () => 0.05, hue: () => 0.08, step: 0.5, lit: 0.22, spread: 0.3 });
    }
  }
  // Two streams come in round the corners and are taken by it.
  trail(p, h, eddyS - 7.8, eddyS - 2, (q) => y0 + 2.6 + (q - eddyS + 7.8) * 0.3, { w: swell(0.7, 0.2, 0.3), value: () => 0.94, hue: () => 0.84, step: 0.45, lit: 0.34 });
  trail(p, h, eddyS + 2, eddyS + 6.8, (q) => y0 + 9 - (eddyS + 6.8 - q) * 0.34, { w: swell(0.7, 0.3, 0.2), value: () => 0.94, hue: () => 0.84, step: 0.45, lit: 0.34 });
  // Where it breaks: the eddy. It's the size of the wall, because it has to be seen as you arrive.
  const cz = 1.5;
  const cy = y0 + 5.3;
  const keep = (u, v) => Math.abs(u + cz) < h + 0.2 && v + cy > y0 && v + cy < y0 + 11.1;
  const lay = (runs, opts) => { for (const r of runs) p.sweep('-x', -h, cy, cz, r, opts); };
  for (let arm = 0; arm < 2; arm++) {
    lay(spiralRuns(arm, 2, 0, 0.6, 8, 0.3, -1, keep), { w: 0.56, passes: 2, jitter: 0.5, lit: 0.22, value: () => 0.12, hue: () => 0.14 });
    lay(spiralRuns(arm, 2, Math.PI / 2, 0.6, 8, 0.3, -1, keep), { w: 0.5, passes: 2, jitter: 0.5, lit: 0.36, value: (k) => 0.82 - k * 0.1, hue: () => 0.72 });
    // Inside each pale arm a thinner, whiter stroke, and beside it a thread of the dark: what makes it a brush and not a target.
    lay(spiralRuns(arm, 2, Math.PI / 2 + 0.14, 0.8, 8, 0.3, -1, keep), { w: 0.2, passes: 3, jitter: 0.3, lit: 0.42, value: () => 0.98, hue: () => 0.92 });
    lay(spiralRuns(arm, 2, Math.PI / 2 - 0.3, 0.8, 8, 0.3, -1, keep), { w: 0.1, passes: 2, jitter: 0.3, lit: 0.3, value: () => 0.3, hue: () => 0.3 });
    lay(spiralRuns(arm, 2, 0.26, 0.8, 8, 0.3, -1, keep), { w: 0.16, passes: 2, jitter: 0.3, lit: 0.3, value: () => 0.46, hue: () => 0.46 });
  }
  p.pool(-h - 1.6, cy, cz, 3.4, 0xe6f8ff, 0.3);
  // The air coming off the corners.
  for (const [cx, cz2, s] of [[1, 1, 7], [-1, 1, 6], [1, -1, 8], [-1, -1, 7]]) p.curl(cx * (R + 1.5), y0 + 3.4, cz2 * (R + 1.5), s, 0xe0f4ff, 0.1);
}

// 26. The arena: the deepest night in the game, kept calm, because the Coil has to be the brightest
// thing here. The boards and all six rafts are one gesture: a great three-armed spiral laid across
// the whole arena, the rafts being what's left of its arms, and one arm comes along the walkway
// straight to the lantern. The moon is on the rafts' rims and all down their stone.
function coilRing(p) {
  const y0 = 144;
  const R = tierHalf(12);
  const arms = 3;
  const lay = (y, inside, arm, opts, phase = 0) => {
    let run = [];
    const flush = () => {
      if (run.length > 2) p.sweep('up', 0, y, 0, run, opts);
      run = [];
    };
    for (let t = 0; t < 13; t += 0.07) {
      const r = 5 * Math.exp(0.17 * t);
      const a = (arm / arms) * TAU + phase - t;
      const px = Math.sin(a) * r;
      const pz = Math.cos(a) * r;
      if (inside(px, pz)) run.push([px, pz]);
      else flush();
    }
    flush();
  };
  const both = (y, inside) => {
    for (let arm = 0; arm < arms; arm++) {
      lay(y, inside, arm, { w: 0.95, passes: 3, jitter: 0.3, value: () => 0.03, hue: () => 0, lit: 0.18 });
      lay(y, inside, arm, { w: 0.62, passes: 4, jitter: 0.24, value: (k) => 0.92 + 0.08 * k, hue: () => 0.86, lit: 0.42 }, TAU / arms / 2);
    }
  };
  both(y0, (x, z) => Math.abs(x) < R + 0.3 && Math.abs(z) < R + 0.3);
  // The arm that leads you: round the corner and along the north walkway to the lantern's foot,
  // from both ways, moonlight going warm as it comes to the flame.
  const led = (pts) => p.sweep('up', 0, y0, 0, pts, { w: 0.62, passes: 5, jitter: 0.2, lit: 0.42, value: (k) => 0.9 + 0.1 * k, hue: (k) => 0.74 + 0.26 * k });
  led([[8.2, -3], [8.1, 2], [7.6, 6], [6, 8.1], [3, 8.5], [0.9, 8.1]]);
  led([[-8.3, 1], [-8, 5], [-6.4, 8.2], [-3, 8.6], [-0.9, 8.1]]);
  for (const f of LEVEL.rafts) {
    const q = 5.8;
    both(f.y, (x, z) => Math.abs(x - f.x) < q && Math.abs(z - f.z) < q);
    // The moon, on the rims it can reach: strongest on the side that faces it.
    const e = 5.5;
    const rim = (a, b, v) => p.sweep('up', f.x, f.y, f.z, [a, b], { w: 0.14 + v * 0.1, passes: 4, jitter: 0.18, value: () => v, hue: () => 0.5 + v * 0.3, lit: 0.46 });
    rim([-e, -e + 0.2], [e, -e + 0.2], 0.98);
    rim([-e + 0.2, -e], [-e + 0.2, e], 0.86);
    rim([e - 0.2, -e], [e - 0.2, e], 0.46);
    rim([-e, e - 0.2], [e, e - 0.2], 0.34);
    // And down the stone, each ledge of the hull, long strokes slanting the way the spiral goes. The
    // side toward the moon has the most, the far side a little, none of them bare.
    for (const [face, nx, nz, moon] of [['-z', 0, -1, 1], ['-x', -1, 0, 0.8], ['+x', 1, 0, 0.42], ['+z', 0, 1, 0.34]]) {
      for (let i = 0; i < 8; i++) {
        const k = 1 - i * 0.12;
        const yy = f.y - 0.3 - i * 1.12;
        const half = e * k;
        for (let n = 0; n < 16; n++) {
          if (p.rnd() > 0.55 + moon * 0.45) continue;
          const u = (n / 15 - 0.5) * 2 * half;
          const v = moon * (1 - i * 0.06);
          p.stroke(face, f.x + (nx ? nx * half : u), yy + (p.rnd() - 0.5) * 0.7, f.z + (nz ? nz * half : u), {
            angle: 0.32 + (p.rnd() - 0.5) * 0.28, len: 1.4 + p.rnd() * 1.2, w: 0.24 + p.rnd() * 0.22, lit: 0.34,
            value: 0.4 + v * 0.36 + (p.rnd() - 0.5) * 0.34, hue: 0.32 + v * 0.34 + (p.rnd() - 0.5) * 0.28,
          });
        }
      }
    }
    // Its underside shares the top's marks, so the arms show from the floors below it too.
  }
  // The wall of the floor you fight on: slow ribbons going up and round it, the way the Coil does.
  const h = bodyHalf(12);
  for (let n = 0; n < 9; n++) {
    const s = (n / 9) * h * 8 + p.rnd() * 3;
    const y1 = y0 + 0.8 + (n % 4) * 2.4;
    const silver = n % 3 === 0;
    aroundWalls(p, h, s, s + 15 + p.rnd() * 12, (q) => y1 + (q - s) * 0.2, {
      w: silver ? 0.14 : 0.62, passes: 3, jitter: 0.4, lit: 0.36,
      value: silver ? () => 0.94 : () => 0.84, hue: silver ? () => 0.74 : () => 0.68,
    });
  }
  // Under the eave a thin line of moon runs round the wall, so the ledge above reads on it from the climb.
  aroundWalls(p, h, 0, h * 8, () => y0 + 10.65, { w: 0.1, passes: 3, jitter: 0.12, lit: 0.5, value: () => 0.98, hue: () => 0.74 });
  // A wall of air turning round the arena, thin, between the rafts and the sky.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.8;
    p.curl(Math.sin(a) * 50, y0 + 6 + (i % 2) * 8, Math.cos(a) * 50, 34, 0xa8c0ff, 0.05);
  }
}

// 27. The crown: the first warm air since the clouds. Everything runs up: long strokes rise from your
// feet in rose to gold under the eave, in one line from the boards to the roof, with only a foot of
// plum at the bottom. The boards are quiet, two warm streams to a side running into the wall and up it.
function crown(p) {
  const i = 13;
  const h = bodyHalf(i);
  const R = tierHalf(i);
  const y0 = i * 12;
  const { rnd } = p;
  // At(side) where a stream arrives at the wall, so the wall lifts it.
  const arrive = [-2.6, 1.9];
  for (const [face, fx, fz] of [['+z', 0, 1], ['+x', 1, 0], ['-z', 0, -1], ['-x', -1, 0]]) {
    let col = 0;
    for (let a = -h + 0.25; a < h; a += 0.62) {
      col++;
      const lean = -a * 0.06;
      const tone = (col % 2 ? 0.07 : -0.07) + (rnd() - 0.5) * 0.05;
      const lift = arrive.some((q) => Math.abs(a - q) < 0.85) ? 0.1 : 0;
      for (let v = 0.5; v < 10.7; v += 1.5) {
        const k = v / 10.7;
        const u = a + lean * k * 2.4 + (rnd() - 0.5) * 0.14;
        p.stroke(face, fx ? fx * h : u, y0 + v + (rnd() - 0.5) * 0.3, fz ? fz * h : u, {
          angle: Math.PI / 2 + lean * 0.3 + (rnd() - 0.5) * 0.06, len: 1.5 + rnd() * 0.6, w: 0.3 + rnd() * 0.08, lit: 0.34,
          value: 0.5 + 0.48 * k ** 1.2 + tone + lift, hue: 0.6 + 0.4 * k + tone * 0.6 + lift,
        });
      }
    }
    // The dark foot.
    p.sweep(face, fx * h, y0 + 0.3, fz * h, [[-h, 0], [h, 0]], { w: 0.34, passes: 2, jitter: 0.5, lit: 0.2, value: () => 0.24, hue: () => 0.22 });
  }
  // The boards. Two long warm streams on each side, slanting in to the wall, quiet boards between.
  for (const [nx, nz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    for (const [from, to, W] of [[-6.4, arrive[0], 0.8], [6, arrive[1], 0.62]]) {
      const pts = [];
      for (let k = 0; k <= 1.001; k += 0.14) {
        const out = R - 0.2 - (R - h - 0.15) * k; // from the rail in to the wall
        const al = from + (to - from) * k + Math.sin(k * 3) * 0.3;
        pts.push(nx ? [nx * out, al] : [al, nz * out]);
      }
      p.sweep('up', 0, y0, 0, pts, { w: W, passes: 4, jitter: 0.32, lit: 0.26, value: (k) => 0.5 + 0.3 * k, hue: (k) => 0.62 + 0.36 * k });
    }
  }
  p.pool(0, y0 + 10.4, 0, 10, 0xffdcb4, 0.26, { squash: 0.3 });
  p.dark(0, y0 - 0.4, 0, 12, 0.2, { color: 0x6a2038, squash: 0.2 });
}

// 28. The last swirl. The boards turn round the top lantern in cream and gold and ultramarine, and
// the sky overhead turns gold in answer (the dome in sky.js, by the height you've reached).
function summit(p) {
  const y = 168;
  const top = LEVEL.sections[LEVEL.sections.length - 1].lantern;
  // Arm by arm, wound the same way as the arena's below: ultramarine, gold, ultramarine, gold.
  const arms = 5;
  const armAt = (arm, off) => {
    const pts = [];
    for (let t = 0; t <= 8.5; t += 0.22) {
      const r = 2.2 * Math.exp(0.2 * t);
      const a = (arm / arms) * TAU + off - t * 0.92;
      pts.push([Math.sin(a) * r, Math.cos(a) * r]);
    }
    return pts;
  };
  for (let arm = 0; arm < arms; arm++) {
    p.sweep('up', 0, y, 0, armAt(arm, 0), { w: 0.62, passes: 3, jitter: 0.7, lit: 0.26, value: () => 0.03, hue: () => 0 });
    p.sweep('up', 0, y, 0, armAt(arm, TAU / arms / 2), { w: 0.52, passes: 3, jitter: 0.6, lit: 0.4, value: (k) => 0.9 - k * 0.3, hue: (k) => 0.98 - k * 0.32 });
    p.sweep('up', 0, y, 0, armAt(arm, TAU / arms / 2 + 0.2), { w: 0.14, passes: 3, jitter: 0.25, lit: 0.46, value: () => 1, hue: () => 1 });
    p.sweep('up', 0, y, 0, armAt(arm, 0.3), { w: 0.1, passes: 2, jitter: 0.2, lit: 0.4, value: () => 0.4, hue: () => 0.3 });
  }
  // The block the mast stands on: gold rising, all round, so it isn't a blank side close to the camera.
  for (const [face, fx, fz] of [['+z', 0, 1], ['+x', 1, 0], ['-z', 0, -1], ['-x', -1, 0]]) {
    for (let a = -1.6; a <= 1.6; a += 0.2) {
      p.stroke(face, fx ? fx * 1.7 : a, y + 0.6, fz ? fz * 1.7 : a, { angle: Math.PI / 2 + (p.rnd() - 0.5) * 0.3, len: 0.7, w: 0.13, value: 0.3 + p.rnd() * 0.66, hue: p.rnd() < 0.3 ? 0.1 : 0.9 });
    }
  }
  p.rings('up', top.x, y, top.z, [[2.2, 0.95, 0.9, 0.2], [1.5, 1, 1, 0.22], [0.9, 1, 1, 0.22]], { len: 0.5 });
  p.pool(top.x, y + 1.6, top.z, 3.4, 0xffeccc, 0.2, { squash: 0.5 });
  p.pool(0, y + 8, 0, 5, 0xffe0b0, 0.24, { squash: 1 });
  p.dark(-8, y, -8, 4.4, 0.4, { color: 0x101858, squash: 0.6 });
  p.dark(8, y, -8, 4.4, 0.4, { color: 0x101858, squash: 0.6 });
}

// ---------- the air of each floor ----------
// The sky is the biggest thing in every view, so each place has its own. gap: what the sky between
// the clouds turns to, and how far; haze: the far air; S, M, L: how the clouds' shadow, middle and
// light take it; stream: the wind drags every cloud out flat; far: how far the islands sink into the
// air; mir: what the wet boards' mirror takes up. Overhead the swirl and the moon stay as they are.
// Places are: 0 cloud deck, 1 above the cloud, 2 moon terrace, 3 wind floor, 4 Coil ring, 5 crown, 6 summit.
const AIRS = [
  { gap: [1, 1, 1, 0], haze: [1, 1, 1, 0], S: [1, 1, 1], M: [1, 1, 1], L: [1, 1, 1], stream: 0, far: 0, mir: [1, 1, 1] },
  // Nearly all white: bleached by the cloud you've just come through.
  { gap: [0.9, 0.94, 1.04, 0.94], haze: [0.88, 0.92, 1.02, 0.8], S: [2.3, 2.25, 2.1], M: [1.5, 1.5, 1.42], L: [1.14, 1.14, 1.14], stream: 0, far: 0.6, mir: [1.1, 1.1, 1.1], pale: 0.82 },
  // Ultramarine and gold, the swirl's two colors.
  { gap: [0.016, 0.03, 0.2, 0.8], haze: [0.1, 0.15, 0.46, 0.55], S: [0.4, 0.42, 0.86], M: [0.5, 0.5, 0.84], L: [1.34, 1, 0.56], stream: 0, far: 0.12, mir: [1, 1, 1] },
  // Cerulean, and everything dragged out flat.
  { gap: [0.2, 0.58, 0.8, 0.8], haze: [0.52, 0.82, 0.94, 0.55], S: [0.66, 1.1, 1.24], M: [0.84, 1.12, 1.2], L: [1.02, 1.08, 1.1], stream: 1, far: 0.42, mir: [0.84, 1.05, 1.1] },
  // Night, before the Coil is even up.
  { gap: [0.007, 0.012, 0.06, 0.9], haze: [0.018, 0.03, 0.1, 0.92], S: [0.2, 0.22, 0.38], M: [0.2, 0.23, 0.4], L: [0.32, 0.36, 0.56], stream: 0, far: 0, mir: [0.42, 0.48, 0.66] },
  // Rose, the first warm air: the clouds join the wall.
  { gap: [0.42, 0.2, 0.4, 0.66], haze: [0.72, 0.46, 0.58, 0.6], S: [1.16, 0.7, 0.9], M: [1.26, 0.82, 0.9], L: [1.2, 0.98, 0.9], stream: 0, far: 0.34, mir: [1.1, 0.78, 0.72] },
  // The answer. The dome's own strokes go gold in sky.js, and the clouds go with them.
  { gap: [1, 1, 1, 0], haze: [0.95, 0.68, 0.4, 0.42], S: [1.06, 0.82, 0.8], M: [1.26, 0.92, 0.62], L: [1.32, 1.04, 0.62], stream: 0, far: 0, mir: [1, 1, 1] },
];
// Which place the camera is in. Out on the deck or the rafts it's by where you are, not only how high.
function placeAt(x, y, z) {
  const far = Math.max(Math.abs(x), Math.abs(z));
  if (y < 116 && far > 20) return 0;
  if (y > 136 && y < 156.5 && far > 13) return 4;
  return y < 108.5 ? 0 : y < 120.5 ? 1 : y < 132.5 ? 2 : y < 144.5 ? 3 : y < 156.5 ? 4 : y < 168.5 ? 5 : 6;
}
let airPlace = 0;
let airTo = 0;

export default {
  id: 'open-sky',
  from: 112,
  paint: {
    amount: 1,
    tone: 0.5,
    hue: 0.25,
    ridge: 0.5,
    dark: 0.16,
    pastel: 0.1,
    dash: 0.8,
    fogBreak: 0.4,
    moodAir: 0.2, // how much the sky takes up the place you're standing in
    live: [0.06, 0.24, 0, 0.08], // light breathing, a gust passing, rain running, reflections moving
    shadow: 0x1a2c78,
    light: 0xe4ecff,
    cool: [0.66, 0.78, 1.26],
    warm: [1.2, 1.04, 0.78],
    air: 1,
    // These three are the sea's own colors as they always were. Keep them unless you mean it.
    sea: [[0.66, 0.76, 1.24], [0.8, 0.86, 1.14], [1.1, 1.0, 0.82]],
    seaGain: 0.76,
    domeAmount: 0,
    domeValue: 0,
    domeLight: 0,
    domeHue: 0,
    domeRidge: 0,
    contour: 1,
    contourColor: 0x030516,
    ink: 0x03030a,
    canvas: 1,
    warp: 1,
    bloom: 0.65,
  },
  strokes: {
    // Walls: up the height of the panel, the way the form runs, with a curl here and there.
    wall: { ...WALL_FLOW, passes: WALL_PASSES },
    // Decks: long sweeps and slow eddies, like the sea they sit on.
    ground: { ...GROUND_FLOW, passes: GROUND_PASSES, native: 0 },
  },
  // The big strokes of the whole level, at any place no area speaks for. b holds the ribbon up here.
  character: {
    wall: { dir: Math.PI / 2, long: 1.3, wander: 0.2, curl: 0.1, spread: 0.5, masses: 0.14, hue: 0.5, hueSpread: 0.16, ribbon: 0.9, lit: 0.6, edge: 0.5 },
    ground: { dir: 0, long: 1.3, wander: 0.35, curl: 0.15, spread: 0.4, masses: 0.14, hue: 0.5, hueSpread: 0.16, ribbon: 0.9, lit: 0.6, edge: 0.3 },
  },
  // Each named place, with its own palette, strokes and light. Placed in the order that they should paint over each other. What
  // each one is for is at its function above.
  areas: [
    {
      place: P.cloudDeck,
      tint: [1.02, 1.03, 1.08],
      mood: 0.04,
      light: { dir: [MOON_DIR.x, MOON_DIR.y, MOON_DIR.z], value: 0.1, hue: 0.1 },
      strokes: { wall: { size: 1.3 }, ground: { dir: Math.atan2(-deckE.z, -deckE.x), wander: 0.3, curl: 0.15, long: 1.9, size: 1.2, spread: 0.5, ribbon: 1 } },
    },
    {
      place: P.breakthrough,
      tint: [0.97, 1.0, 1.05],
      mood: 0.34,
      light: { dir: [MOON_DIR.x, MOON_DIR.y, MOON_DIR.z], value: 0.14, hue: 0.06 },
      strokes: {
        wall: { dir: Math.PI / 2, size: 1.5, long: 1.9, wander: 0.05, curl: 0, spread: 0.3, masses: 0.08, value: 0.08, hue: 0.6, hueSpread: 0.08, ribbon: 0.1, lit: 0.5, edge: 0.25 },
        ground: { dir: 0.04, wander: 0.05, long: 2.2, size: 1.3, curl: 0, spread: 0.18, masses: 0.06, value: 0.08, hue: 0.6, hueSpread: 0.05, ribbon: 0.1, lit: 0.5 },
      },
    },
    {
      place: P.moonTerrace,
      tint: [0.92, 0.94, 1.16],
      mood: -0.16,
      light: { dir: [0.7, 0.5, -0.5], value: 0.14, hue: 0.1 },
      strokes: {
        wall: { dir: Math.PI * 0.5, wander: 0.1, curl: 0.04, size: 1.4, long: 1.8, spread: 0.3, masses: 0.06, value: -0.04, hue: 0.32, hueSpread: 0.08, ribbon: 0.1, edge: 0.4 },
        ground: { dir: 0.3, wander: 0.42, curl: 0.3, long: 1.6, hue: 0.45 },
      },
    },
    {
      place: P.coilRing,
      tint: [0.84, 0.9, 1.22],
      mood: -0.3,
      light: { dir: [MOON_DIR.x, MOON_DIR.y, MOON_DIR.z], value: 0.16, hue: 0.1 },
      strokes: {
        wall: { dir: Math.PI / 2, size: 1.6, long: 1.6, wander: 0.12, curl: 0.06, spread: 0.4, masses: 0.1, hue: 0.3, hueSpread: 0.08, ribbon: 0.35, lit: 0.5, edge: 0.4 },
        ground: { dir: 0, wander: 0.15, curl: 0.1, spread: 0.26, masses: 0.08, hue: 0.32, hueSpread: 0.1, ribbon: 0.3 },
      },
    },
    // After the arena: the wall of the floor under it is still the wind's.
    {
      place: P.windFloor,
      tint: [0.62, 1.06, 1.12],
      mood: 0.1,
      strokes: {
        // Quiet: no ribbons of its own. The few strokes that go over it are in windFloor.
        wall: { dir: 0.02, wander: 0.03, curl: 0, long: 2.7, size: 1.5, spread: 0.2, masses: 0.05, value: 0.06, hue: 0.62, hueSpread: 0.05, ribbon: 0.04, lit: 0.5, edge: 0.1 },
        ground: { dir: 0.02, wander: 0.08, curl: 0, long: 2.7, spread: 0.4, ribbon: 0.6, hue: 0.5, edge: 0.1 },
      },
    },
    {
      place: P.crown,
      tint: [1.28, 0.84, 0.94],
      mood: 0.12,
      strokes: {
        wall: { dir: Math.PI / 2, size: 1.3, long: 2.4, wander: 0.05, curl: 0, spread: 0.28, masses: 0.05, value: 0.02, hue: 0.55, hueSpread: 0.08, ribbon: 0.04, lit: 0.8, edge: 0.3 },
        ground: { dir: 0.02, wander: 0.08, curl: 0, size: 1.4, long: 2, spread: 0.14, masses: 0.04, value: -0.08, hue: 0.42, hueSpread: 0.05, ribbon: 0.03, edge: 0.5 },
      },
    },
    {
      place: P.summit,
      tint: [1.2, 1.0, 0.8],
      mood: 0.02,
      strokes: { wall: { wander: 0.4, curl: 0.5 }, ground: { wander: 0.3, curl: 0.5, size: 0.9, spread: 0.4, hue: 0.7, ribbon: 0.5 } },
    },
  ],
  // Where the eye goes.
  compose(p) {
    cloudDeck(p);
    aboveTheCloud(p);
    moonTerrace(p);
    coilRing(p);
    windFloor(p);
    crown(p);
    summit(p);
  },
  surface: { head: HEAD, uniforms: { uODim: { value: 0 }, uOMir: { value: null } }, light: LIGHT },
  dress(ctx) {
    // The sky darkens while the Coil is up, and so does everything painted from it.
    this.surface.uniforms.uODim = ctx.U.skyDim;
    this.surface.uniforms.uOMir = ctx.U.skyAirMir;
    const { rnd } = ctx;
    // Curls of painted air between the far layers, thickest under the moon. Thin: see the budget.
    const moonAz = Math.atan2(MOON_DIR.x, MOON_DIR.z);
    for (let i = 0; i < 12; i++) {
      const a = i < 6 ? moonAz + (i - 2.5) * 0.34 + (rnd() - 0.5) * 0.14 : rnd() * 6.283;
      const d = 190 + rnd() * 170;
      ctx.sprites.add(Math.sin(a) * d, 116 + rnd() * 46, Math.cos(a) * d, 70 + rnd() * 70, i % 3 ? 0xc8d6ff : 0xffe6b8, HALO.SWIRL, 0.1 + rnd() * 0.06);
    }
  },
  update(dt, t, ctx, y) {
    const { U } = ctx;
    // Numbers only. The clouds go round while the Coil is up, slowly, as one thing.
    U.seaTurn.value += dt * 0.016 * U.skyDim.value;
    // Each floor's air, followed slowly so climbing between floors is a slow change. When the Coil is
    // up its own darkening of the sky takes over, the same on every floor.
    const c = U.cam.value;
    // The camera swings well below your feet when you look up, and that mustn't change the sky: going
    // up it changes at the floor, and going down only once you're properly below it.
    const up = placeAt(c.x, c.y, c.z);
    const down = placeAt(c.x, c.y + 6.5, c.z);
    if (up > airTo) airTo = up;
    else if (down < airTo) airTo = down;
    airPlace += (airTo - airPlace) * (1 - Math.exp(-dt * 1.6));
    const pl = Math.max(0, Math.min(5.999, airPlace));
    const i = Math.floor(pl);
    const k = pl - i;
    const A = AIRS[i];
    const B = AIRS[i + 1];
    const on = 1 - U.skyDim.value;
    const G = U.skyAirGap.value;
    const H = U.skyAirHaze.value;
    const gapA = A.gap[3] * (1 - k);
    const gapB = B.gap[3] * k;
    const gw = gapB / (gapA + gapB + 1e-5);
    G.set(A.gap[0] + (B.gap[0] - A.gap[0]) * gw, A.gap[1] + (B.gap[1] - A.gap[1]) * gw, A.gap[2] + (B.gap[2] - A.gap[2]) * gw, (gapA + gapB) * on);
    const hzA = A.haze[3] * (1 - k);
    const hzB = B.haze[3] * k;
    const hw = hzB / (hzA + hzB + 1e-5);
    H.set(A.haze[0] + (B.haze[0] - A.haze[0]) * hw, A.haze[1] + (B.haze[1] - A.haze[1]) * hw, A.haze[2] + (B.haze[2] - A.haze[2]) * hw, (hzA + hzB) * on);
    U.skyAirShape.value.set((A.stream + (B.stream - A.stream) * k) * on, (A.far + (B.far - A.far) * k) * on, pl, ((A.pale ?? 0) * (1 - k) + (B.pale ?? 0) * k) * on);
    const tint = (col, a, b) => col.setRGB(col.r * (1 + (a[0] + (b[0] - a[0]) * k - 1) * on), col.g * (1 + (a[1] + (b[1] - a[1]) * k - 1) * on), col.b * (1 + (a[2] + (b[2] - a[2]) * k - 1) * on));
    tint(U.pSeaS.value, A.S, B.S);
    tint(U.pSeaM.value, A.M, B.M);
    tint(U.pSeaL.value, A.L, B.L);
    U.skyAirMir.value.setRGB(1, 1, 1);
    tint(U.skyAirMir.value, A.mir, B.mir);
  },
};
