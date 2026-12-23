// The cutscenes between levels. What each one shows is data in scenes-data.js; when each plays is the
// server's (server/films.js, shared/films.js).
//
//   The server waits at each level's start for both of you, then pauses the game and plays the film on
//     its own clock. Both laptops follow that clock, so they're in step, and a laptop that was hidden
//     or slow catches up rather than dropping it. Nothing here decides whether a film plays.
//   Once a climb, and the Coil's rise never on Try again (the server's).
//   Two film foxes, not the players, so a film works wherever the players are standing. The players
//     stay where they are, hidden, and go on from there.
//   Only the Skip button skips, and it skips for both. See skip.js.
//   Lines go through voice.js's film channel, so nothing is pushed out of the game's queue, and what
//     the game wanted to say comes out afterwards. From the moment someone's waiting at the level's
//     start, the game's own lines wait for the film too.
//   Each client sends input all along; the server takes it and drops it while the film plays.
//
// start(id, tool) plays one on this laptop's own clock instead, for looking at it. Everything's built at load.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '/shared/config.js';
import { LEVEL } from '/shared/level.js';
import { coilPoint } from '/shared/coil.js';
import { makeClimber } from './climber.js';
import { holdForSkip } from './skip.js';
import { MARK } from './paint-fx.js';
import { FILM, FILM_LINES, HEAD_LIES, SCENES } from './scenes-data.js';
import { FILMS } from '/shared/films.js';
import { SCENES as SAID_AT } from './voice-lines.js';
import { audio } from './audio.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ss = (v) => { const k = clamp01(v); return k * k * (3 - 2 * k); };
const lerp = (a, b, k) => a + (b - a) * k;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const EASE = {
  smooth: ss,
  linear: clamp01,
  in: (v) => { const k = clamp01(v); return k * k; },
  out: (v) => { const k = clamp01(v); return 1 - (1 - k) * (1 - k); },
};
const COIL = CONFIG.coil;
const DOWN = new THREE.Vector3(0, -1, 0);
const DIR = new THREE.Vector3();
const QA = new THREE.Quaternion();
const QB = new THREE.Quaternion();
// Easing into the player's lens: the nearest the camera comes to a film fox's chest, in metres, and the
// turn past which it cuts instead (a player facing well away from the shot).
const FOX_CLEAR = 1.2;
const HOME_CUT = 1.75;

const CSS = `
body.film #hud, body.film #crosshair, body.film #markers, body.film #labels, body.film #prompt, body.film #sealed, body.film #flash, body.film #banner, body.film #next-cue, body.film #vignette { opacity: 0 !important; visibility: hidden; }
body.film #sound-toggle { opacity: 0; }
body.film #line { top: 78%; }
body.film #big-line { top: 76%; }
#sealed.calm { top: 57%; font-weight: 400; }
`;

// A point in the data: [x, y, z], or a place with off and min. See scenes-data.js.
const isXYZ = (p) => Array.isArray(p) && typeof p[0] === 'number';

// A value that changes over a shot: a value, or [[time, value], ...]. Numbers ease from key to key.
// Anything else (a pose's name, true or false) holds until the next key.
function track(v, t) {
  if (!Array.isArray(v)) return v;
  if (t <= v[0][0]) return v[0][1];
  for (let i = 1; i < v.length; i++) {
    if (t < v[i][0]) {
      if (typeof v[i][1] !== 'number') return v[i - 1][1];
      return lerp(v[i - 1][1], v[i][1], ss((t - v[i - 1][0]) / (v[i][0] - v[i - 1][0])));
    }
  }
  return v[v.length - 1][1];
}

// How far along a list of points, flowing through them.
function along(pts, n, k, out) {
  if (n === 1) return out.copy(pts[0]);
  const f = clamp01(k) * (n - 1);
  const i = Math.min(n - 2, Math.floor(f));
  const u = f - i;
  const a = pts[Math.max(0, i - 1)];
  const b = pts[i];
  const c = pts[i + 1];
  const d = pts[Math.min(n - 1, i + 2)];
  const cr = (p0, p1, p2, p3) => 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
  return out.set(cr(a.x, b.x, c.x, d.x), cr(a.y, b.y, c.y, d.y), cr(a.z, b.z, c.z, d.z));
}

const scratch = () => Array.from({ length: 8 }, () => new THREE.Vector3());

// The bell itself: scene-props.js has its clapper and rope. It's on the deck in play as well.
function makeBell() {
  const d = LEVEL.decks.find((o) => o.name === 'D');
  const g = new THREE.Group();
  g.position.set(d.x + d.half - 1.05, d.y, d.z);
  const wood = new THREE.MeshLambertMaterial({ color: 0x2a2230 });
  const postA = new THREE.BoxGeometry(0.2, 3.2, 0.2);
  postA.translate(0, 1.6, -1.15);
  const postB = new THREE.BoxGeometry(0.2, 3.2, 0.2);
  postB.translate(0, 1.6, 1.15);
  const beam = new THREE.BoxGeometry(0.28, 0.28, 2.9);
  beam.translate(0, 3.15, 0);
  const frame = new THREE.Mesh(mergeGeometries([postA, postB, beam]), wood);
  const pts = [[0.05, 1.28], [0.3, 1.22], [0.42, 1], [0.5, 0.5], [0.62, 0.16], [0.78, 0]].map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 20), new THREE.MeshLambertMaterial({ color: 0xb07a3a, side: THREE.DoubleSide, emissive: 0x3a1c06 }));
  body.position.y = 1.4; // low enough for the clapper's ball to hang out under its mouth, at her hands
  g.add(frame, body);
  g.name = 'bell';
  return g;
}

// In a film's data a prop is named as scene-props.js names it. What these say is true of them whether
// a film's on or not: part of the world at their own heights, [from, to], by the camera.
const WORLD_PROPS = { bell: [62, 118], bellRope: [62, 118], stairEnds: [125, 999], crownSteps: [125, 999] };
// Everything a film asks for. Something missing shows nothing, says so at load, and the film still plays.
const PROP_NAMES = ['niches', 'hooks', 'wallShadow', 'door', 'doorHand', 'wraps', 'rainless', 'stairEnds', 'crownSteps', 'bell', 'bellRope', 'lanterns', 'shutters', 'paper'];
// Lanterns' glow: this many of them get a soft halo of paint, from the world's marks. No new draw.
const HALOS = 6;

// The film's own hold on the Coil's picture. enemies.js reads this instead of the server's pose.
class FilmCoil {
  constructor() {
    this.t = 0;
    this.rise = 1;
    this.lift = 0;
    this.w = 0;
    this.tx = 0;
    this.ty = 0;
    this.tz = 0;
    this.thrash = 0;
    this.jaw = null;
    this.look = null;
    this.lookAt = new THREE.Vector3();
  }
}

export class Scenes {
  // At load, with the view: the film foxes and every prop, compiled before anyone needs them.
  constructor(view) {
    this.view = view;
    this.on = window.__films ?? !navigator.webdriver;
    this.hud = null;
    this.voice = null;
    this.story = null;
    this.input = null;
    this.send = null;
    this.film = null; // { id, scene, T, ... } while a film holds the screen
    this.lead = null; // a film's opening seconds on the game's own camera, with hands free
    this.server = null; // the server's word on the film between levels: { id, ph, t, len, here, away }
    this.holding = null; // the film the game's words and cards are waiting for
    this.skippedId = null; // skipped here: the server hears, and this laptop doesn't start it again meanwhile
    this.afterDone = new Set(); // films whose aftermath (a rope on the boards) is in the world
    this.owned = new Set();
    this.saidIds = new Set(); // what the film being held has said, its lead's lines too
    this.serverTime = 0;
    this.coilNow = new FilmCoil();
    this.barsNow = 0;
    this.camPts = scratch();
    this.lookPts = scratch();
    this.P = new THREE.Vector3();
    this.Q = new THREE.Vector3();
    this.R = new THREE.Vector3();
    this.camA = new THREE.Vector3();
    this.camQ = new THREE.Quaternion();
    this.camE = new THREE.Object3D();
    this.q0 = {};

    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);

    // Rook is slot 0 and Kite slot 1, as they always are.
    this.foxes = { rook: this.makeFox(0), kite: this.makeFox(1) };
    // The small flames and shadows a film needs are slots in the painted marks: no new draws.
    this.flame = view.marks.world.take();
    this.flameColor = new THREE.Color(0xffa040);
    this.halos = Array.from({ length: HALOS }, () => view.marks.world.take());
    this.haloColor = new THREE.Color(0xffa850);
    this.skyAt = Array.from({ length: 16 }, () => new THREE.Vector3());
    this.harpoon = this.makeHarpoon();
    this.ropeFall = null;
    this.buildProps();
    // The server's length for each film is what its shots add up to, or the end is cut or held.
    for (const [id, s] of Object.entries(SCENES)) {
      const len = s.shots.reduce((n, shot) => n + (shot.cut ?? shot.dur), 0);
      if (Math.abs(len - (FILMS[id]?.len ?? -1)) > 0.01) console.warn(`Film ${id} is ${len} s here and ${FILMS[id]?.len} s on the server`);
    }
  }

  makeFox(slot) {
    const climber = makeClimber({ slot, maskColor: this.view.colors[slot] ?? 0xf2efe6 });
    climber.root.visible = false;
    this.view.scene.add(climber.root);
    return { climber, slot, spec: null, at: 0, x: 0, y: 0, z: 0, wasShown: false };
  }

  // A harpoon in the hand, for the film's Rook. The figure only wears its launcher.
  makeHarpoon() {
    const shaft = new THREE.BoxGeometry(0.03, 0.03, 1.5);
    const head = new THREE.ConeGeometry(0.055, 0.26, 4);
    head.rotateX(Math.PI / 2);
    head.translate(0, 0, 0.86);
    const barb = new THREE.BoxGeometry(0.2, 0.024, 0.024);
    barb.rotateY(0.6);
    barb.translate(0.06, 0, 0.66);
    const barb2 = barb.clone();
    barb2.rotateZ(Math.PI);
    const mesh = new THREE.Mesh(mergeGeometries([shaft.toNonIndexed(), head.toNonIndexed(), barb.toNonIndexed(), barb2.toNonIndexed()]), new THREE.MeshLambertMaterial({ color: 0x8a5a34, emissive: 0x24140c }));
    mesh.position.set(0, -0.6, 0.03);
    mesh.visible = false;
    this.foxes.rook.climber.armR.add(mesh);
    return mesh;
  }

  buildProps() {
    const v = this.view;
    const made = v.props ?? {};
    const shown0 = [];
    this.spots = made.spots ?? {};
    this.props = { bell: makeBell() };
    v.scene.add(this.props.bell);
    for (const name of PROP_NAMES) if (made[name]) this.props[name] = made[name];
    this.missing = PROP_NAMES.filter((n) => !this.props[n]);
    if (this.missing.length) console.warn(`Scene props missing, films play without them: ${this.missing.join(' ')}`);
    this.ropeFall = this.makeRopeFall();
    if (this.ropeFall) { shown0.push(this.ropeFall.m); }
    // Compile for a render target, which is what the picture is drawn into. See world.js. With
    // everything out: the door open, its paper and its dark, the rope both ways, the hand's fingers.
    const drawingTo = v.renderer.getRenderTarget();
    const shown = [this.props.bell, ...shown0];
    for (const o of shown0) o.visible = true;
    for (const f of Object.values(this.foxes)) { f.climber.root.visible = true; shown.push(f.climber.root); }
    this.harpoon.visible = true;
    made.showAll?.(true);
    made.door?.open(1);
    for (const n of ['rags', 'caught', 'iron']) { if (made[n]) { made[n].visible = true; shown.push(made[n]); } }
    v.renderer.setRenderTarget(v.composer.renderTarget1);
    v.renderer.compile(v.scene, v.camera);
    made.bellRope?.bound(false);
    made.doorHand?.pose('pull');
    v.renderer.compile(v.scene, v.camera);
    // The last passes in the chain draw to the page itself whenever the framing pass turns off, as it does
    // when a film ends: the paint pass is keyed on that (sRGB out), so it's compiled for both, now.
    // The passes' own quads, so the program is the very one they'll ask for.
    const ends = new THREE.Scene();
    const quads = [v.glitchPass, v.cinema?.pass].map((pass) => (pass?._fsQuad ?? pass?.fsQuad)?._mesh).filter(Boolean);
    for (const q of quads) ends.add(q);
    v.renderer.compile(ends, v.camera);
    v.renderer.setRenderTarget(null);
    v.renderer.compile(ends, v.camera);
    for (const q of quads) ends.remove(q);
    v.renderer.setRenderTarget(drawingTo);
    made.bellRope?.bound(true);
    made.doorHand?.pose('palm');
    made.door?.open(0);
    made.showAll?.(false);
    this.harpoon.visible = false;
    for (const o of shown) o.visible = false;
    const a = this.resolve(HEAD_LIES.base, new THREE.Vector3());
    const b = this.resolve(HEAD_LIES.toward, new THREE.Vector3());
    v.deadRest = { x: a.x, y: a.y, z: a.z, lx: b.x, ly: b.y, lz: b.z };
    this.worldProps = Object.entries(WORLD_PROPS).filter(([n]) => this.props[n]).map(([n, band]) => ({ object: this.props[n], band }));
  }

  // The rope coming off the clapper, in one piece: its turns slip down and lie where the loose rope lies
  // (scene-props.js's two states, bound and fallen, with this between them). One small instanced draw.
  makeRopeFall() {
    const b = this.spots.bell;
    if (!b) return null;
    const N = 26;
    const m = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.019, 0.075, 2, 5), new THREE.MeshBasicMaterial({ color: 0xa32418 }), N);
    m.frustumCulled = false;
    m.visible = false;
    const groundY = LEVEL.decks.find((o) => o.name === 'D').y + 0.05;
    const from = [];
    const to = [];
    for (let i = 0; i < N; i++) {
      const a = (i / (N - 1)) * Math.PI * 2 * 3.5;
      from.push(new THREE.Vector3(b.x + Math.cos(a) * 0.105, b.y - 0.25 + (i / (N - 1)) * 0.24, b.z + Math.sin(a) * 0.105));
      const c = (i + 1) * 0.62 + Math.sin((i + 1) * 1.7) * 0.8;
      const r = 0.1 + ((i + 1) % 7) * 0.035 + (i + 1) * 0.006;
      to.push(new THREE.Vector3(b.x + 0.12 + Math.cos(c) * r, groundY, b.z + Math.sin(c) * r * 0.8));
    }
    this.view.scene.add(m);
    return { m, from, to, N, P: new THREE.Vector3(), M: new THREE.Matrix4(), Q: new THREE.Quaternion(), A: new THREE.Vector3(), D: new THREE.Vector3(), Y: new THREE.Vector3(0, 1, 0), S: new THREE.Vector3(1, 1, 1) };
  }

  // k: 0 as it was round the clapper, 1 lying on the boards. The lowest turns go first.
  poseRopeFall(k) {
    const R = this.ropeFall;
    if (!R) return;
    const at = (i, out) => {
      const u = clamp01(k * 1.5 - (i / R.N) * 0.5);
      out.lerpVectors(R.from[i], R.to[i], u * u * 0.4 + u * 0.6);
      out.y = lerp(R.from[i].y, R.to[i].y, u * u);
      return out;
    };
    for (let i = 0; i < R.N; i++) {
      at(i, R.P);
      at(Math.min(R.N - 1, i + 1), R.A);
      R.D.subVectors(R.A, R.P);
      if (R.D.lengthSq() < 1e-6) R.D.set(1, 0, 0);
      // Long enough to reach the next, so it's one rope all the way as it comes down.
      R.S.y = Math.max(0.6, R.D.length() / 0.09);
      R.P.addScaledVector(R.D, 0.5);
      R.Q.setFromUnitVectors(R.Y, R.D.normalize());
      R.M.compose(R.P, R.Q, R.S);
      R.m.setMatrixAt(i, R.M);
    }
    R.m.instanceMatrix.needsUpdate = true;
  }

  // A prop's own words: props.door.open(k). visible and set are plain words too.
  propSay(name, word, value) {
    const o = this.props[name];
    if (!o) return;
    if (word === 'visible') o.visible = value;
    else o[word]?.(value);
  }

  // music(on): the score in or out. A film is rain and wind.
  attach({ hud, voice, story, input, send, music = null }) {
    this.hud = hud;
    this.voice = voice;
    this.story = story;
    this.input = input;
    this.send = send;
    this.music = music;
    voice.addLines(FILM_LINES);
  }

  // While true, the player's own hands are off: main.js sends standing still.
  get active() {
    return Boolean(this.film);
  }

  // The server has the game paused for a film: main.js doesn't move the player either.
  get frozen() {
    return this.server?.ph === 'play' || Boolean(this.film && !this.film.opts.tool);
  }

  // What to tell this player while a film waits at a level's start, or null. Rook is slot 0, Kite slot 1.
  // { text, here }: here, this player is the one waiting, and it's said calmly just under the middle,
  // clear of a level's card and the story's lines above it. Otherwise it's the partner who's waiting,
  // and it's only the corner's hint, so nothing sits over the fights on the way up.
  waitNote(msg, meId) {
    const f = this.on ? msg?.film : null;
    if (f?.ph !== 'wait') return null;
    const me = msg.players.find((p) => p.id === meId);
    const mate = msg.players.find((p) => p.id !== meId && !p.bot);
    if (!me || !mate) return null;
    const name = (slot) => (slot === 1 ? 'Kite' : 'Rook');
    const meHere = f.here.includes(me.slot);
    const mateHere = f.here.includes(mate.slot);
    // Silent a while (a hidden tab) but still waited for: they're away. Silent too long: going on.
    if (meHere && !mateHere) return { here: true, text: f.away.includes(mate.slot) ? `${name(mate.slot)} is away. Going on.` : f.quiet?.includes(mate.slot) ? `${name(mate.slot)} is away` : `Waiting for ${name(mate.slot)}` };
    if (mateHere && !meHere) return { here: false, text: `${name(mate.slot)} is waiting for you` };
    return null;
  }

  // Coming or playing. What the game was about to show for this event, the film shows instead.
  owns(type) {
    return this.owned.has(type);
  }

  // ---- a new climb, or Try again ----
  reset(back) {
    if (this.film || this.lead) this.finish('reset');
    else this.release();
    this.server = null;
    this.skippedId = null;
    if (!back) {
      // A new climb: the rope's tied again.
      for (const s of Object.values(SCENES)) this.leaveProps(s.before);
      this.afterDone.clear();
    }
  }

  // ---- the server's word ----
  // Before any of this snapshot's events are acted on: a film that owns one of them is already known.
  onEvents(events, msg) {
    this.serverTime = msg.time ?? this.serverTime;
    this.follow(msg, events);
  }

  // Once for every snapshot, whatever the frame rate.
  onState(msg) {
    this.state = msg;
  }

  follow(msg, events) {
    // What's played already shows in the world: the rope on the boards, for whoever comes in later too.
    for (const id of msg.fdone ?? []) {
      if (this.afterDone.has(id)) continue;
      this.afterDone.add(id);
      if (!this.film || this.film.id !== id) this.leaveProps(SCENES[id]?.after);
    }
    if (this.tool) return;
    // A film this page doesn't have (a newer server than the page) is waited through, not played.
    const f = this.on && SCENES[msg.film?.id] ? msg.film : null;
    this.server = f;
    // A skip is only remembered until the server has heard it.
    if (this.skippedId && f?.id !== this.skippedId) this.skippedId = null;
    const ended = events?.find((e) => e.type === 'filmEnd');
    // From the moment someone's at the level's start, the game's own words and cards wait for it.
    if (f && f.id !== this.skippedId && (f.ph !== 'wait' || f.here.length) && this.holding !== f.id) this.hold(f.id);
    if (f?.ph === 'lead' && !this.lead && !this.film && f.id !== this.skippedId) this.beginLead(f.id);
    if (f?.ph === 'play' && this.film?.id !== f.id && f.id !== this.skippedId) {
      if (this.film) this.finish('end');
      this.lead = null;
      this.begin(f.id, SCENES[f.id], { at: f.t });
    }
    if (this.film && !this.film.opts.tool) {
      if (f?.id === this.film.id && f.ph === 'play') this.sync(f.t);
      else this.finish(ended?.why ?? 'end');
    }
    if (this.lead && !(f?.id === this.lead.id && f.ph === 'lead') && f?.ph !== 'play') this.finish(ended?.why ?? 'end');
    if (!f && this.holding && !this.film && !this.lead) this.release();
  }

  hold(id) {
    if (this.holding && this.holding !== id) this.release();
    if (this.holding !== id) this.saidIds.clear();
    this.holding = id;
    for (const t of SCENES[id]?.owns ?? []) this.owned.add(t);
    this.voice?.park();
    this.story?.holdForFilm();
  }

  release() {
    if (!this.holding) return;
    const s = SCENES[this.holding];
    this.holding = null;
    this.owned.clear();
    this.voice?.filmEnd();
    this.story?.releaseFromFilm();
    if (s?.lead) this.story?.endMoment();
  }

  // This laptop's film clock onto the server's. A hidden or slow laptop jumps ahead to where it should be.
  sync(t) {
    const F = this.film;
    const err = t - F.T;
    if (err > 0.5) F.T = t;
    else if (err < -0.5) F.T = Math.max(t, F.flat[Math.max(0, F.shot)]?.at ?? 0);
    else F.T += err * 0.2;
  }

  // ---- 5a: the first seconds are the game's own camera, with hands free ----
  beginLead(id) {
    this.lead = { id, scene: SCENES[id], T: 0, next: 0 };
    this.story?.coilDead(true);
  }

  // The server says when the lead is over, and the film begins. The film tool keeps its own time.
  tickLead(dt) {
    const L = this.lead;
    L.T += dt;
    this.sayDue(L, L.scene.lead.lines, L.T);
    if (this.tool && L.T >= (FILMS[L.id]?.lead ?? 0)) {
      this.lead = null;
      this.begin(L.id, L.scene, { tool: true });
    }
  }

  // A line is said on its cue. One whose cue is well past (a laptop catching up) isn't said late.
  sayDue(obj, lines, t) {
    if (!lines) return;
    while (obj.next < lines.length && t >= lines[obj.next].at) {
      const l = lines[obj.next];
      obj.next += 1;
      // Under the slow moment (5a) the small caption is hidden (index.html), so a line there goes big.
      if (t - l.at < 1.5) {
        this.voice?.filmSay(l.id, { big: l.big || document.body.classList.contains('moment') });
        this.saidOnce(l.id);
      }
    }
  }

  // A line the film says is the game's line said: an exchange the film has said all of is done for this
  // climb, so reaching that lantern afterwards (the players stopped short of it to wait) doesn't say it
  // again. Skipped before the end of one, the game still says it whole.
  saidOnce(id) {
    this.saidIds.add(id);
    const spoken = this.voice?.spoken;
    if (!spoken) return;
    for (const [key, ids] of Object.entries(SAID_AT)) {
      if (ids.includes(id) && ids.every((x) => this.saidIds.has(x))) spoken.add(key);
    }
  }

  // ---- a film holds the screen ----
  // opts.tool: for looking at one film. No gates, no danger, no Skip, its own clock.
  begin(id, s, opts = {}) {
    const F = { id, scene: s, T: 0, shot: -1, shotAt: 0, next: 0, fxNext: 0, startedAt: this.serverTime, opts, endHeld: 0 };
    window.__filmLog?.push({ id, begin: true, at: this.serverTime });
    this.film = F;
    F.flat = [];
    let at = 0;
    for (const shot of s.shots) {
      F.flat.push({ shot, at });
      at += shot.cut ?? shot.dur;
    }
    F.len = at;
    this.voice?.filmBegin();
    const c = this.view.cinema;
    c.beats.length = 0;
    c.gaze = null;
    document.body.classList.add('film');
    document.getElementById('zone-card')?.classList.remove('show');
    this.hud?.clearLine();
    if (!opts.tool && !this.tool) {
      this.skip = holdForSkip({
        onSkip: () => {
          this.send?.({ t: 'film', skip: id });
          this.skippedId = id;
          this.finish('skip');
        },
        relock: () => { if (!this.input?.locked && !window.__noLock) this.input?.lock(); },
      });
    }
    this.music?.(false);
    for (const f of Object.values(this.foxes)) { f.spec = null; f.wasShown = false; }
    if (s.props) {
      for (const name of s.props) {
        this.propSay(name, 'visible', true);
        if (name === 'rainless') this.props.rainless?.set(true);
      }
    }
    this.leaveProps(s.during);
    if (s.coil) this.view.filmCoil = this.coilNow;
    this.nextShot();
    // Joining one already going, or a laptop that's behind: straight to where the server is.
    if (opts.at) F.T = opts.at;
  }

  // Where to stand the player to look at this film.
  stageFor(id) {
    const s = SCENES[id];
    if (!s?.film) return null;
    const p = this.resolve(s.film.me, new THREE.Vector3());
    return { me: { x: p.x, y: p.y + 0.1, z: p.z }, section: s.film.section, look: s.film.look, risen: Boolean(s.film.risen), kill: Boolean(s.film.kill) };
  }

  // For the film tool, and for a look from the console.
  start(id, opts = { tool: true }) {
    const s = SCENES[id];
    if (!s) return false;
    if (this.film) this.finish('tool');
    this.hold(id);
    if (s.lead && opts.tool && !opts.noLead) {
      this.tool = true;
      this.beginLead(id);
      return true;
    }
    this.begin(id, s, opts);
    return true;
  }

  finish(why) {
    const F = this.film;
    const s = F?.scene ?? this.lead?.scene;
    const wasFilm = Boolean(F);
    this.film = null;
    this.lead = null;
    this.skip?.stop();
    this.music?.(true);
    audio.hush(this.filmSfx); // a skip takes the film's own sound with it
    this.filmSfx = null;
    this.skip = null;
    document.body.classList.remove('film');
    this.view.filmCoil = null;
    this.view.filmActors = null;
    for (const f of Object.values(this.foxes)) f.climber.root.visible = false;
    if (s?.props) {
      for (const name of s.props) {
        if (this.props[name] && !WORLD_PROPS[name]) this.propSay(name, 'visible', false);
        if (name === 'rainless') this.props.rainless?.set(false);
      }
    }
    this.harpoon.visible = false;
    if (this.ropeFall) this.ropeFall.m.visible = false;
    this.view.marks.world.off(this.flame);
    for (const h of this.halos) this.view.marks.world.off(h);
    if (this.props.lanterns) { this.props.lanterns.done(0); this.props.lanterns.visible = false; }
    if (wasFilm) this.hud?.clearLine();
    if (wasFilm) this.leaveProps(s.after); // skipped or not, what the film did has been done
    // Its lead's lines too (5a's cd1, said before the film began and cleared its list): what the game
    // held back while it played, the film has said, isn't said again after it.
    for (const id of this.saidIds) this.voice?.filmSaid?.add(id);
    this.release();
    window.__lastFilmEnd = { id: F?.id, why };
    window.__filmLog?.push({ id: F?.id, why, at: this.serverTime });
  }

  // { name: { arg: value } }: set a prop's state outside a film.
  leaveProps(state) {
    if (!state) return;
    for (const [name, words] of Object.entries(state)) for (const [w, value] of Object.entries(words)) this.propSay(name, w, value);
  }

  nextShot() {
    const F = this.film;
    F.shot += 1;
    const e = F.flat[F.shot];
    if (!e) return;
    F.shotAt = e.at;
    F.next = 0;
    F.fxNext = 0;
    const foxes = e.shot.foxes;
    const first = F.shot === 0;
    if (foxes === 'none' || (first && !foxes)) {
      for (const f of Object.values(this.foxes)) f.spec = null;
    } else if (foxes) {
      for (const [name, f] of Object.entries(this.foxes)) {
        const spec = foxes[name];
        if (spec === undefined) {
          if (first) f.spec = null;
          continue;
        }
        f.spec = spec;
        f.at = e.at;
        // A new shot's fox doesn't drag the last one's speed along with it.
        f.climber.last = null;
        f.climber.vel.set(0, 0, 0);
        f.climber.scarfReady = false;
      }
    }
    if (e.shot.card) this.hud?.card(e.shot.card[0], e.shot.card[1]);
  }

  // Once a frame, before the picture is drawn.
  tick(dt) {
    // Part of the world in their own heights. Nowhere else should pay for them.
    const y = this.view.camera.position.y;
    for (const p of this.worldProps) p.object.visible = y > p.band[0] && y < p.band[1];
    if (this.lead) {
      this.tickLead(dt);
      return;
    }
    const F = this.film;
    if (!F) return;
    // The server ends it. Until it does, the last frame holds (it's a tick away, or the link is gone).
    const own = F.opts.tool || this.tool;
    F.T = own ? F.T + dt : Math.min(F.T + dt, F.len - 1e-3);
    if (!own && F.T >= F.len - 2e-3 && (F.endHeld += dt) > 4) {
      this.finish('late');
      return;
    }
    const c = this.view.cinema;
    c.beats.length = 0; // nothing of the game's own framing runs underneath
    c.gaze = null;
    c.stoodFor = 0;
    this.view.glitch = 0;
    this.view.ink = 0;
    this.view.beacon = -1;
    this.view.hookMarks = [];
    this.view.hookHint = null;
    while (F.shot + 1 < F.flat.length && F.T >= F.flat[F.shot + 1].at) this.nextShot();
    if (F.T >= F.len) {
      this.finish('end');
      return;
    }
    const e = F.flat[F.shot];
    const st = F.T - e.at;
    this.sayDue(F, this.linesOf(e.shot), st);
    this.runFx(F, e.shot, st);
    this.coilPicture(e.shot, st);
    this.deadPicture(e.shot, st);
    this.updateProps(e.shot, st);
    this.updateRope(e.shot, st);
    this.updateFoxes(dt, F);
    this.updateMarks(e.shot, st);
    this.updateLanterns(e.shot, st);
    this.barsNow = (F.scene.bars ?? FILM.bars) * ss(F.T / FILM.barsIn) * ss((F.len - F.T) / FILM.barsOut);
  }

  linesOf(shot) {
    if (shot.lines) return shot.lines;
    if (shot.line) return (shot.$lines ??= [{ id: shot.line, at: shot.lineAt ?? 0 }]);
    return null;
  }

  runFx(F, shot, st) {
    const list = shot.fx;
    if (!list) return;
    const v = this.view;
    while (F.fxNext < list.length && st >= list[F.fxNext].at) {
      const o = list[F.fxNext];
      F.fxNext += 1;
      if (o.puff) {
        const p = this.resolve(o.puff, this.P);
        for (let i = 0; i < (o.n ?? 1); i++) v.puff(p.x + (Math.random() - 0.5) * (o.spread ?? 0), p.y + (Math.random() - 0.5) * (o.spread ?? 0), p.z + (Math.random() - 0.5) * (o.spread ?? 0), o.size ?? 2, o.color ?? 0xd8d4e0, o.life ?? 1);
      }
      if (o.spark) {
        const p = this.resolve(o.spark, this.P);
        v.spark(p.x, p.y, p.z, o.color ?? 0xffb060, o.size ?? 1, o.life ?? 0.4);
      }
      // A recording of the film's own (audio.js LAYERS). One well past, on a laptop catching up, isn't played late.
      if (o.sound && st - o.at < 0.5) this.filmSfx = audio.filmSound(o.sound);
    }
  }

  // { door: { open: 0.8 }, doorHand: { pose: [[0, 'palm'], [4, 'closing']] } }: a prop's own words, each frame.
  updateProps(shot, st) {
    const said = shot.prop;
    if (!said) return;
    for (const name of Object.keys(said)) {
      for (const word of Object.keys(said[name])) this.propSay(name, word, track(said[name][word], st));
    }
  }

  // The knot gives, and it comes down in one piece.
  updateRope(shot, st) {
    const R = this.ropeFall;
    const f = shot.ropeFall;
    if (!f) {
      if (R) R.m.visible = false;
      return;
    }
    const k = clamp01((st - f.from) / f.dur);
    if (R) {
      R.m.visible = k > 0 && k < 1;
      if (R.m.visible) this.poseRopeFall(k);
    }
    this.props.bellRope?.bound(k <= 0);
  }

  updateMarks(shot, st) {
    const W = this.view.marks.world;
    const fl = shot.flame;
    if (fl) {
      const p = this.resolve(fl.at, this.P);
      const size = track(fl.size, st);
      if (size > 0.01) W.put(this.flame, p.x, p.y, p.z, size, this.flameColor.set(fl.color ?? 0xffa040), track(fl.alpha ?? 1, st), MARK.LAMP, st * 0.6, 0.05, 1);
      else W.off(this.flame);
    } else {
      W.off(this.flame);
    }
  }

  // Paper lanterns. In a shot's lanterns:
  //   { at: <point>, from: s, rise: m/s, drift: [x, z] m/s, sway: m, size, glow }  one, going up from there.
  //   { row: [<point>, <point>], n, lit: k or [[time, k], ...], size, bob }       n of them in a row, lit
  //                                                                                 one after another as k goes 0 to n.
  // Each one's place this frame is { sky: i } to a camera, in the order they're listed.
  updateLanterns(shot, st) {
    const L = this.props.lanterns;
    const W = this.view.marks.world;
    const list = shot.lanterns;
    if (!L) return;
    let n = 0;
    let h = 0;
    const P = this.P;
    const halo = (x, y, z, size, glow) => {
      if (h >= this.halos.length || glow < 0.25) return;
      W.put(this.halos[h++], x, y, z, size * 2.1, this.haloColor, 0.55 * glow, MARK.LAMP, st * 0.5 + h, 0.05, 1);
    };
    for (const spec of list ?? []) {
      if (spec.row) {
        const a = this.resolve(spec.row[0], this.Q);
        const ax = a.x; const ay = a.y; const az = a.z;
        const b = this.resolve(spec.row[1], this.R);
        const lit = track(spec.lit ?? spec.n, st);
        for (let i = 0; i < spec.n && n < L.cap; i++) {
          const k = spec.n > 1 ? i / (spec.n - 1) : 0;
          const glow = clamp01(lit - i);
          const y = lerp(ay, b.y, k) + Math.sin(st * 1.7 + i * 2.1) * (spec.bob ?? 0.03);
          const x = lerp(ax, b.x, k); const z = lerp(az, b.z, k);
          L.put(n, x, y, z, spec.size ?? 1, glow, Math.sin(st * 1.3 + i) * 0.05);
          this.skyAt[n].set(x, y, z);
          halo(x, y, z, spec.size ?? 1, glow);
          n += 1;
        }
      } else if (n < L.cap) {
        this.resolve(spec.at, P);
        const u = Math.max(0, st - (spec.from ?? 0));
        const sway = Math.sin(u * 1.1 + n * 1.7) * (spec.sway ?? 0.15);
        const d = spec.drift ?? [0, 0];
        const x = P.x + d[0] * u + sway;
        const y = P.y + (spec.rise ?? 0.8) * u;
        const z = P.z + d[1] * u + sway * 0.6;
        const glow = track(spec.glow ?? 1, st);
        L.put(n, x, y, z, spec.size ?? 1, glow, Math.sin(u * 1.6 + n) * 0.09);
        this.skyAt[n].set(x, y, z);
        halo(x, y, z, spec.size ?? 1, glow);
        n += 1;
      }
    }
    for (let i = h; i < this.halos.length; i++) W.off(this.halos[i]);
    L.done(n);
    L.visible = n > 0;
  }

  // ---- the foxes ----
  updateFoxes(dt, F) {
    const reflect = (this.reflectList ??= []);
    reflect.length = 0;
    for (const [name, f] of Object.entries(this.foxes)) {
      const spec = f.spec;
      const root = f.climber.root;
      if (!spec) {
        root.visible = false;
        continue;
      }
      root.visible = true;
      reflect.push(root);
      this.driveFox(name, f, spec, dt, F.T - f.at);
    }
    this.view.filmActors = reflect;
  }

  driveFox(name, f, spec, dt, st) {
    const v = this.view;
    const c = f.climber;
    const P = this.P;
    let grounded = true;
    let vy = 0;
    let walked = false;
    if (spec.leap) {
      const L = spec.leap;
      const u = clamp01((st - L.at) / L.dur);
      const a = this.resolve(spec.at, this.Q);
      const b = this.resolve(L.to, this.R);
      P.set(lerp(a.x, b.x, u), lerp(a.y, b.y, u) + 4 * (L.h ?? 3) * u * (1 - u), lerp(a.z, b.z, u));
      if (u > 0) {
        grounded = false;
        vy = (L.h ?? 3) * 4 * (1 - 2 * u) / L.dur;
        c.face = Math.atan2(b.x - a.x, b.z - a.z);
      }
    } else if (spec.path) {
      const [w0, w1] = spec.walk ?? [0, 1];
      const n = spec.path.length;
      const raw = clamp01((st - w0) / (w1 - w0));
      const k = EASE[spec.ease ?? 'linear'](raw) * (n - 1);
      const i = Math.min(n - 2, Math.floor(k));
      const a = this.resolve(spec.path[i], this.Q);
      const b = this.resolve(spec.path[i + 1], this.R);
      const u = k - i;
      P.set(lerp(a.x, b.x, u), lerp(a.y, b.y, u), lerp(a.z, b.z, u));
      walked = raw > 0 && raw < 1;
      if (walked) {
        const want = Math.atan2(b.x - a.x, b.z - a.z);
        c.face = (c.face ?? want) + wrap(want - (c.face ?? want)) * (1 - Math.exp(-dt * 9));
      }
    } else {
      this.resolve(spec.at, P);
    }
    f.x = P.x; f.y = P.y; f.z = P.z;
    if (!walked && spec.face !== undefined && !(spec.leap && st > spec.leap.at)) {
      const want = typeof spec.face === 'number' ? spec.face : this.faceTo(f, spec.face);
      if (c.face === null || !f.wasShown) c.face = want;
      else c.face += wrap(want - c.face) * (1 - Math.exp(-dt * (spec.turnRate ?? 7)));
    }
    if (c.face === null) c.face = 0;
    // A film fox that's about to become the real one ends up facing the way that one does.
    if (spec.endFace && st >= spec.endFace.at) {
      let real = null;
      for (const o of v.players.values()) if ((o.data?.slot ?? 0) === spec.endFace.slot) real = o;
      if (real?.climber?.face != null) c.face += wrap(real.climber.face - c.face) * (1 - Math.exp(-dt * 6));
    }
    if (spec.scarf) this.pullScarf(c, spec.scarf, dt, st);
    const yaw = c.face;
    c.update({
      dt,
      t: v.worldT ?? 0,
      x: f.x, y: f.y, z: f.z,
      yaw,
      faceYaw: yaw,
      vy,
      grounded,
      hook: null,
      ledge: null,
      downed: spec.pose === 'down',
      sit: spec.pose === 'sit',
      gaze: spec.gaze ?? 0,
      lookUp: spec.lookUp,
    });
    f.wasShown = true;
    if (spec.g) this.gesture(c, spec.g, st);
    if (name === 'rook') this.harpoon.visible = spec.harpoon !== undefined && st >= spec.harpoon;
  }

  faceTo(f, to) {
    const p = this.resolve(to, this.q1 ??= new THREE.Vector3());
    return Math.atan2(p.x - f.x, p.z - f.z);
  }

  // Keys of hand-drawn pose over what the figure is doing: { t, armR: [up, out], armL, head: [pitch, yaw], ear, step }.
  // A channel a key leaves out keeps its last. Null gives it back. Each key is reached in about a
  // quarter of a second and held. Drawn on twos, like the rest of the fox.
  gesture(c, keys, st) {
    const t = Math.floor(st * 12) / 12;
    const blend = (name, write) => {
      let a = null;
      let b = null;
      let at = 0;
      let rate = 0.28;
      for (const k of keys) {
        if (!(name in k) || k.t > t) continue;
        a = b;
        b = k[name];
        at = k.t;
        rate = k.over ?? 0.28;
      }
      if (b === null && a === null) return;
      const w = ss((t - at) / rate);
      write(a, b, w);
    };
    const mix = (a, b, i, w, natural) => lerp(a ? a[i] : natural, b ? b[i] : natural, w);
    blend('armR', (a, b, w) => {
      const r = c.armR.rotation;
      const nf = -r.x; const ns = -r.z;
      r.set(-mix(a, b, 0, w, nf), 0, -mix(a, b, 1, w, ns));
    });
    blend('armL', (a, b, w) => {
      const r = c.armL.rotation;
      const nf = -r.x; const ns = r.z;
      r.set(-mix(a, b, 0, w, nf), 0, mix(a, b, 1, w, ns));
    });
    // A hand to a place on the body, as the fox holds a ledge: the arm points there, and shortens.
    for (const [name, arm, sx] of [['reachR', c.armR, -0.25], ['reachL', c.armL, 0.25]]) {
      blend(name, (a, b, w) => {
        const to = (x) => {
          DIR.set(x[0] - sx, x[1] - 0.42, x[2]);
          const len = DIR.length();
          QA.setFromUnitVectors(DOWN, DIR.divideScalar(len));
          return len;
        };
        QB.copy(arm.quaternion);
        let la = 1;
        if (a) { la = to(a) / 0.62; QB.copy(QA); }
        if (b) {
          const lb = to(b) / 0.62;
          arm.quaternion.copy(QB).slerp(QA, w);
          arm.scale.y = Math.min(1.3, lerp(la, lb, w));
        } else {
          arm.quaternion.slerp(QB, 1 - w);
          arm.scale.y = lerp(la, 1, w);
        }
      });
    }
    blend('head', (a, b, w) => {
      const r = c.head.rotation;
      const np = r.x; const ny = r.y;
      r.x = mix(a, b, 0, w, np);
      r.y = mix(a, b, 1, w, ny);
    });
    blend('ear', (a, b, w) => {
      const na = -c.earL.rotation.x;
      const A = a === null ? na : a;
      const B = b === null ? na : b;
      const e = -lerp(A, B, w);
      c.earL.rotation.x = e;
      c.earR.rotation.x = e;
    });
    c.root.updateMatrixWorld(true);
  }

  // The cloth is pulled toward something. It's only a force on the ribbons: the fox moves them as ever.
  pullScarf(c, S, dt, st) {
    const k = track(S.k, st);
    if (!c.ribbons || !(k > 0)) return;
    const to = this.resolve(S.to, this.R);
    const dx = to.x - c.root.position.x;
    const dy = to.y - c.root.position.y;
    const dz = to.z - c.root.position.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const a = k * dt * dt;
    for (const rib of c.ribbons) {
      const p = rib.p;
      for (let i = 3; i < p.length; i += 3) {
        p[i] += (dx / d) * a;
        p[i + 1] += ((dy / d) + 0.6) * a;
        p[i + 2] += (dz / d) * a;
      }
    }
  }

  // ---- the Coil: the film's own pose. No clock of the server's reaches it ----
  coilPicture(shot, st) {
    const S = shot.coil;
    const C = this.coilNow;
    if (!S || !this.view.filmCoil) return;
    const dur = shot.dur;
    const [t0, t1] = Array.isArray(S.t) ? S.t : [S.t, S.t];
    C.t = lerp(t0, t1, clamp01(st / dur));
    C.rise = track(S.rise ?? 1, st);
    C.jaw = S.jaw ?? 0;
    C.thrash = 0;
    C.lift = track(S.lift ?? 0, st);
    const w = track(S.w ?? 0, st);
    C.w = w;
    if (S.head) {
      // Where the head point should be when w is 1. shared/coil.js stops short of its target by the
      // length of the skull, so the target is that much past it, on the line from the path.
      const H = this.resolveKeyed(S.head, st, this.P);
      const q = coilPoint(0, C.t, this.q0, null);
      const dx = H.x - q.x;
      const dz = H.z - q.z;
      const dl = Math.hypot(dx, dz) || 1;
      const out = dl + COIL.strikeShort;
      C.tx = q.x + (dx / dl) * out;
      C.tz = q.z + (dz / dl) * out;
      C.ty = H.y - COIL.strikeRest;
    }
    if (S.look) {
      C.lookAt.copy(this.resolveKeyed(S.look, st, this.Q));
      C.look = track(S.lookK ?? 1, st);
    } else {
      C.look = 0;
    }
  }

  // After it's dead a film can have the head's last push, wherever it died. It stays where it's left.
  deadPicture(shot, st) {
    const S = shot.dead;
    if (!S) return;
    const a = this.resolveKeyed(S.head, st, this.P);
    const b = this.resolveKeyed(S.look, st, this.Q);
    const D = (this.view.deadHead ??= {});
    D.x = a.x; D.y = a.y; D.z = a.z; D.lx = b.x; D.ly = b.y; D.lz = b.z;
  }

  // A point, or [[time, point], ...] eased from key to key.
  resolveKeyed(p, st, out) {
    if (!Array.isArray(p) || isXYZ(p)) return this.resolve(p, out);
    if (st <= p[0][0]) return this.resolve(p[0][1], out);
    for (let i = 1; i < p.length; i++) {
      if (st < p[i][0]) {
        const k = ss((st - p[i - 1][0]) / (p[i][0] - p[i - 1][0]));
        const a = this.resolve(p[i - 1][1], this.ka ??= new THREE.Vector3());
        const ax = a.x; const ay = a.y; const az = a.z;
        const b = this.resolve(p[i][1], this.kb ??= new THREE.Vector3());
        return out.set(lerp(ax, b.x, k), lerp(ay, b.y, k), lerp(az, b.z, k));
      }
    }
    return this.resolve(p[p.length - 1][1], out);
  }

  // ---- where things are ----
  resolve(p, out) {
    if (isXYZ(p)) return out.set(p[0], p[1], p[2]);
    const v = this.view;
    if (p.lantern !== undefined) {
      const L = LEVEL.sections[p.lantern].lantern;
      out.set(L.x, L.y, L.z);
    } else if (p.deck) {
      const d = LEVEL.decks.find((o) => o.name === p.deck);
      out.set(d.x, d.y, d.z);
    } else if (p.raft !== undefined) {
      const r = LEVEL.rafts[p.raft];
      out.set(r.x, r.y, r.z);
    } else if (p.fox) {
      const f = this.foxes[p.fox];
      out.set(f.x, f.y, f.z);
    } else if (p.me) {
      out.copy(v.heldPos);
    } else if (p.player !== undefined) {
      // Where that player really is, if that's near enough to the place to be in the same picture.
      let a = null;
      for (const o of v.players.values()) if ((o.data?.slot ?? 0) === p.player) a = o;
      if (a) out.copy(a.group.position);
      const hereA = p.of && a ? this.resolve(p.of, this.pa ??= new THREE.Vector3()) : null;
      if (!a || (hereA && out.distanceTo(hereA) > p.within)) this.resolve(p.or, out);
    } else if (p.spot) {
      const o = this.spots[p.spot];
      const q = p.i !== undefined ? o?.[p.i] : o;
      out.set(q?.x ?? 0, q?.y ?? 0, q?.z ?? 0);
    } else if (p.stair !== undefined) {
      // At that stair end, in its own frame: out from the spire, on round the mountain, and up.
      const q = this.spots.stairEnds?.[p.stair] ?? { x: 0, y: 0, z: 0 };
      const r = Math.hypot(q.x, q.z) || 1;
      const ox = q.x / r; const oz = q.z / r;
      const a = p.out ?? 0; const b = p.on ?? 0;
      out.set(q.x + ox * a + oz * b, q.y + (p.up ?? 0), q.z + oz * a - ox * b);
    } else if (p.sky !== undefined) {
      out.copy(this.skyAt[p.sky]);
    } else if (p.hand) {
      this.foxes[p.hand].climber.armR.localToWorld(out.set(0, -0.62, 0));
    } else if (p.coil === 'head') {
      out.copy(v.enemyView.head.position);
    } else if (p.coil === 'mouth') {
      const h = v.enemyView.head;
      out.set(0, -1.5, 13).applyMatrix4(h.matrixWorld);
    } else if (typeof p.seg === 'number') {
      coilPoint(p.seg, v.coilLocalT ?? 0, this.q0, v.coilPose);
      out.set(this.q0.x, this.q0.y, this.q0.z);
    } else {
      out.set(p.x ?? 0, p.y ?? 0, p.z ?? 0);
    }
    if (p.off) { out.x += p.off[0]; out.y += p.off[1]; out.z += p.off[2]; }
    if (p.min !== undefined && out.y < p.min) out.y = p.min;
    return out;
  }

  // ---- the view's hooks ----
  // After the players have been posed: they aren't in a film.
  hideActors() {
    if (!this.film) return;
    for (const a of this.view.players.values()) {
      a.group.visible = false;
      a.rope.visible = false;
      a.tip.visible = false;
      this.view.marks.world.off(a.tip.slot);
    }
  }

  // After the game's own camera has been placed, so a shot can end in it with no cut.
  place(cam) {
    const F = this.film;
    if (!F) return;
    const e = F.flat[F.shot];
    if (!e) return;
    const shot = e.shot;
    const st = F.T - e.at;
    const v = this.view;
    const k = (EASE[shot.ease ?? 'smooth'])(st / shot.dur);
    const path = Array.isArray(shot.cam) && !isXYZ(shot.cam) ? shot.cam : [shot.cam];
    for (let i = 0; i < path.length; i++) this.resolve(path[i], this.camPts[i]);
    const pos = this.camA;
    along(this.camPts, path.length, k, pos);
    const look = shot.look ?? null;
    const lookAt = this.R;
    if (look) {
      const list = Array.isArray(look) && !isXYZ(look) ? look : [look];
      for (let i = 0; i < list.length; i++) this.resolve(list[i], this.lookPts[i]);
      along(this.lookPts, list.length, k, lookAt);
    } else {
      const j = Math.min(path.length - 1, 1);
      lookAt.copy(pos).add(this.P.copy(this.camPts[j]).sub(this.camPts[0]));
    }
    if (this.lens) { pos.fromArray(this.lens.p); lookAt.fromArray(this.lens.l); }
    const fov = this.lens?.f ?? (Array.isArray(shot.fov) ? lerp(shot.fov[0], shot.fov[1], k) : shot.fov ?? 50);
    let roll = Array.isArray(shot.roll) ? lerp(shot.roll[0], shot.roll[1], k) : shot.roll ?? 0;
    // Into the player's own lens, for a shot with no cut at its end. Heading and tilt each ease on their
    // own, the short way round, with the horizon held level, and the camera goes round a fox, not through
    // it. A player facing well away from the shot gets a cut at the end instead of a whip.
    const homeAt = shot.toPlayer ? shot.dur - shot.toPlayer : Infinity;
    let home = shot.toPlayer ? ss((st - homeAt) / shot.toPlayer) : 0;
    const homePos = this.Q.copy(cam.position);
    const homeQuat = this.camQ.copy(cam.quaternion);
    const homeFov = cam.fov;
    cam.up.set(0, 1, 0);
    if (home > 0) {
      DIR.set(0, 0, -1).applyQuaternion(homeQuat);
      const yawH = Math.atan2(DIR.x, DIR.z);
      const pitchH = Math.asin(Math.max(-1, Math.min(1, DIR.y)));
      DIR.subVectors(lookAt, pos);
      const yawS = Math.atan2(DIR.x, DIR.z);
      const pitchS = Math.atan2(DIR.y, Math.hypot(DIR.x, DIR.z));
      const turn = wrap(yawH - yawS);
      // Decided once, as the ease begins, so it can't change its mind halfway.
      if (F.homeCut === undefined) F.homeCut = Math.abs(turn) > HOME_CUT;
      if (F.homeCut) home = 0;
      else {
        const yaw = yawS + turn * home;
        const pitch = lerp(pitchS, pitchH, home);
        pos.lerp(homePos, home);
        // Round the film foxes: never nearer a fox's chest than FOX_CLEAR, until the very end.
        const clear = FOX_CLEAR * (1 - home ** 6);
        for (const f of Object.values(this.foxes)) {
          if (!f.climber.root.visible) continue;
          DIR.set(pos.x - f.x, pos.y - (f.y + 0.95), pos.z - f.z);
          const d = DIR.length();
          if (d < clear) pos.addScaledVector(DIR.divideScalar(d || 1), clear - d);
        }
        lookAt.set(pos.x + Math.sin(yaw) * Math.cos(pitch), pos.y + Math.sin(pitch), pos.z + Math.cos(yaw) * Math.cos(pitch));
        roll *= 1 - home;
      }
    } else if (st < homeAt) F.homeCut = undefined;
    cam.position.copy(pos);
    cam.lookAt(lookAt);
    if (roll) cam.rotateZ(roll);
    cam.fov = fov;
    if (home > 0) {
      // The last of it lands exactly in the player's lens.
      if (home > 0.999) { cam.position.copy(homePos); cam.quaternion.copy(homeQuat); }
      cam.fov = lerp(fov, homeFov, home);
      // Any fox the lens still comes near is out of the picture, not through it.
      for (const f of Object.values(this.foxes)) {
        if (f.climber.root.visible && Math.hypot(cam.position.x - f.x, cam.position.y - (f.y + 0.95), cam.position.z - f.z) < 0.85) f.climber.root.visible = false;
      }
    }
    cam.near = 0.1;
    v.inkPass.uniforms.uNear.value = 0.1;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // The framing's fullscreen pass is all ours.
    const c = v.cinema;
    c.u.uBars.value = this.barsNow * (1 - home);
    c.u.uLines.value = 0;
    c.u.uWhite.value = shot.white ? track(shot.white, st) : 0;
    c.u.uHole.value = 0;
    c.u.uDesat.value = 0;
    // Focus: soft is the picture out of it, drops the rain on the glass. Racked from the near to the far.
    c.u.uSoft.value = shot.soft ? track(shot.soft, st) : 0;
    if (shot.drops) c.u.uDrops.value = track(shot.drops, st);
    if (this.barsNow > 0 || c.u.uSoft.value > 0) c.pass.enabled = true;
    if (F.scene.light) {
      const L = F.scene.light;
      this.resolve(L.at, v.lanternLight.position);
      v.lanternLight.intensity = L.power;
    }
  }
}
