// What fighting looks like: the swipe of paint the blade leaves, the slingshot's bone in flight, the
// dash's afterimages, and how hard each kind of blow hits the screen. No rules live here. The
// server decides what lands; poses and arcs start the moment you click, and the burst
// comes when the server says the blow connected. The slingshot itself is slingshot.js.
import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { SLING, shotPower } from '/shared/combat.js';
import { rayLevel } from '/shared/sim.js';
import { MARK, MarkLayer, paintedBone, paintedTrail } from './paint-fx.js';
import { audio } from './audio.js';
import { Slingshot } from './slingshot.js';

const SHOT = CONFIG.shot;
const MOVES = CONFIG.melee.moves;
const UP = new THREE.Vector3(0, 1, 0);
const CYAN = 0x3ff2ff;
const BONE = 0xfff4e0;
const DASH_LINE = CONFIG.dodge.time + 0.2;
const CK = CONFIG.cloak;

// One color family per sibling, the same on both screens, so a color says who: Rook cyan, Kite
// orange, as their scarves are. base: strokes, dashes, after-images, bursts. deep: the heavy moves
// and the kill mark, where pink used to be (pink is the monsters' warning, and only theirs). pale:
// the dive. hot: a lantern-spirit. pitch: their swings, a little lower and a little higher.
export const FOX = [
  { base: 0x3ff2ff, deep: 0x16a9bd, pale: 0xc8fbff, hot: 0xb4f8ff, css: '#16a9bd', pitch: 0.93 },
  { base: 0xff8a30, deep: 0xe0481a, pale: 0xffdcae, hot: 0xffe8b8, css: '#e0481a', pitch: 1.08 },
];
export const foxOf = (slot) => FOX[slot === 1 ? 1 : 0];
const CLOAK_PAINT = 0x5a6498; // the hood's indigo: what a cloak is painted in
const GLINT = 0xffd98a; // white-gold, leaning gold: the cloak can catch this one
const GLINT_CORE = 0xfff3da;
const RED_INK = 0x8e1022; // red ink: dash this one
const RED_BLEED = 0x9e1428; // the same ink, bleeding out round what's about to bite
// Which way the camera nudges for each blow, in screen terms: right, up. The way the blade went.
const NUDGE = { slash: [0.7, -0.7], cross: [-0.7, -0.7], launcher: [0, 1], air: [0, -1], quake: [0, -1], reel: [1, 0], slam: [0, -1], shot: [0, 0], shotFull: [0, 0] };
// The slingshot's glow, streak and burst: the sibling's own color, the same one the slashes use.
export const siblingColor = (slot) => foxOf(slot).base;

// Each blow's stroke runs along the Lantern blade's own path through it (climber.js swingPath): the
// whole cut, from the top of the wind-up through the blow and into the follow-through. sweep: how
// fast the stroke is laid down along it; linger: how long it hangs before it's dry.
// cut trims the inner edge: a slash is one thin fast swipe, the launcher a heavier one.
// tone: which of the sibling's colors (FOX) it's painted in. twin: it goes along with the fox.
// from: how far into the blow the stroke starts (0 the top of the wind-up, 1 the blow): the slash's
// wind-up has the blade pointing back at the lens, which isn't the cut.
// roll, dir, size, lift, spin: the old free-standing crescent, for a figure that has no blade path
// (a GLB's): roll tilts it on screen, dir sweeps it one way or the other along that tilt.
const ARCS = {
  slash: { roll: -0.5, dir: 1, size: 1.1, sweep: 0.075, linger: 0.34, cut: 0.62, lift: 0.1, tone: 'base', from: 0.2 },
  cross: { roll: 0.72, dir: -1, size: 1.26, sweep: 0.09, linger: 0.26, cut: 0.46, lift: 0, tone: 'base', from: 0.08 },
  launcher: { roll: 1.3, dir: 1, size: 1.42, sweep: 0.1, linger: 0.2, cut: 0.54, lift: 0.6, tone: 'deep', alpha: 0.85 },
  air: { roll: -1.25, dir: 1, size: 1.4, sweep: 0.1, linger: 0.16, cut: 0.54, lift: 0.3, tone: 'pale' },
  // Big, but it's a line around you, not a wall: thin blades, so you can see through.
  reel: { roll: 0.2, dir: 1, size: 1.05, sweep: 0.12, linger: 0.12, cut: 0.72, lift: 0, tone: 'deep', spin: 9, twin: true, alpha: 0.75 },
};
// The stroke on the blade: its outer edge this far along the blade's line from the guard (1 the tip),
// past the tip, so the cut reads longer than the sword, as a brush's swipe does. wide: how much of
// it shows across at its fullest, in meters, for a blow of size 1.1 (ARCS). glass: how far beyond the
// fox's chest, away from the lens, it's painted (see alongBlade): the fox stays in front of its own
// cut, as it is of the blade. PATH: places along the blade's path it's laid through.
const ON_BLADE = { out: 1.9, wide: 0.62, glass: 0.35 };
const PATH = 24;
// The blows that land with the Lantern blade, and so let its light out.
const BLADE_HITS = new Set(['slash', 'cross', 'launcher', 'air', 'reel']);

// How each kind of blow lands on the screen. Stops are real seconds: kept short, because
// you can still act underneath them.
// tone: the striker's color it bursts in (FOX), or bone. nudge: how far the camera follows the blade, m.
// shiver: how far the struck monster shakes while it's held, m.
const FEEL = {
  slash: { stop: 0.06, kick: 0.2, nudge: 0.07, shiver: 0.07, glitch: 0.06, ink: 0, burst: 0.95, sparks: 1.5, shards: 7, speed: 13, tone: 'base', life: 0.08 },
  cross: { stop: 0.085, kick: 0.3, nudge: 0.09, shiver: 0.09, glitch: 0.12, ink: 0, burst: 1.35, sparks: 2, shards: 12, speed: 16, tone: 'base', life: 0.1 },
  launcher: { stop: 0.16, kick: 0.72, nudge: 0.13, shiver: 0.13, glitch: 0.22, ink: 0.3, burst: 2, sparks: 2, shards: 16, speed: 18, tone: 'deep', life: 0.12 },
  air: { stop: 0.13, kick: 0.62, nudge: 0.13, shiver: 0.12, glitch: 0.26, ink: 0, burst: 2.1, sparks: 2.8, shards: 15, speed: 17, tone: 'pale', life: 0.12 },
  quake: { stop: 0.08, kick: 0.6, nudge: 0.1, shiver: 0.1, glitch: 0.16, ink: 0, burst: 1.3, sparks: 2, shards: 10, speed: 15, tone: 'pale', life: 0.09 },
  reel: { stop: 0.14, kick: 0.72, nudge: 0.14, shiver: 0.14, glitch: 0.22, ink: 0.34, burst: 2.2, sparks: 3, shards: 24, speed: 22, tone: 'deep', life: 0.12 },
  slam: { stop: 0.14, kick: 0.5, nudge: 0.12, shiver: 0.12, glitch: 0.1, ink: 0, burst: 2, sparks: 2.6, shards: 12, speed: 13, tone: 'base', life: 0.08 },
  shot: { stop: 0.03, kick: 0.1, nudge: 0, shiver: 0.04, glitch: 0.05, ink: 0, burst: 0.7, sparks: 1, shards: 6, speed: 11, tone: 'bone', life: 0.07 },
  // A slingshot let go at full stretch: the burst is the shooter's color.
  shotFull: { stop: 0.07, kick: 0.32, nudge: 0, shiver: 0.08, glitch: 0.09, ink: 0, burst: 1.35, sparks: 1.8, shards: 11, speed: 15, tone: 'base', life: 0.1 },
};

const CSS = `
#combat-marks { position: absolute; left: 50%; top: 50%; margin-top: 34px; width: 0; height: 0; pointer-events: none; }
body:not(.playing) #combat-marks, body.ended #combat-marks { display: none; }
#combat-pips { position: absolute; left: -21px; top: 0; display: flex; gap: 4px; opacity: 0; transition: opacity 180ms; }
#combat-pips.on { opacity: 1; }
#combat-pips i { display: block; width: 11px; height: 4px; transform: skewX(-28deg); background: var(--ink, #07060c); border: 1.2px solid var(--paper, #f2efe6); box-sizing: border-box; transition: background 60ms; }
#combat-pips i.on { background: var(--paper, #f2efe6); }
#combat-pips i.hot { background: var(--fox-deep, #16a9bd); border-color: #fff; }
#combat-cloth { position: absolute; left: -23px; top: 9px; width: 46px; height: 5px; transform: skewX(-28deg); border: 1.2px solid var(--paper, #f2efe6); background: var(--ink, #07060c); box-sizing: border-box; opacity: 0; transition: opacity 200ms; }
#combat-cloth.on { opacity: 0.9; }
#combat-cloth i { display: block; height: 100%; width: 100%; background: var(--paper, #f2efe6); transform-origin: left; }
#combat-cloth.guard i { background: var(--fox-base, #3ff2ff); }
#combat-cloth.torn { border-color: #b23a2c; }
#combat-dry { position: absolute; left: -22px; top: 10px; width: 44px; height: 24px; opacity: 0; }
#combat-draw { position: absolute; left: -24px; top: -58px; width: 48px; height: 48px; opacity: 0; transition: opacity 140ms; }
#combat-draw.on { opacity: 1; transition: opacity 60ms; }
body.film #combat-marks, body.moment #combat-draw { display: none; }
#combat-draw svg { display: block; width: 100%; height: 100%; overflow: visible; transform: rotate(-90deg); }
#combat-draw circle { fill: none; }
#combat-draw .track { stroke: var(--ink, #07060c); stroke-width: 6; opacity: 0.5; }
#combat-draw .under { stroke: var(--ink, #07060c); stroke-width: 6.4; }
#combat-draw .fill { stroke: var(--fox-base, #3ff2ff); stroke-width: 3.2; }
#combat-draw.full svg { animation: combat-draw-full 190ms ease-in-out infinite alternate; filter: drop-shadow(0 0 5px var(--fox-base, #3ff2ff)); }
@keyframes combat-draw-full { from { transform: rotate(-90deg) scale(1); } to { transform: rotate(-90deg) scale(1.13); } }
#combat-dry svg { width: 100%; height: 100%; overflow: visible; }
#combat-dry path { fill: none; stroke: var(--paper, #f2efe6); stroke-width: 1.8; }
#combat-dry line { stroke: #ff3a22; stroke-width: 3; stroke-linecap: square; }
#combat-dry.show { opacity: 1; }
#combat-dry.shake { animation: combat-dry-shake 240ms linear; }
#combat-tick { position: absolute; left: -15px; top: -49px; width: 30px; height: 30px; opacity: 0; }
#combat-tick i { position: absolute; left: 13.5px; top: 0; width: 3px; height: 30px; background: linear-gradient(#fff 0 32%, transparent 32% 68%, #fff 68%); }
#combat-tick i + i { transform: rotate(90deg); }
#combat-tick { transform: rotate(45deg); }
#combat-tick.on { animation: combat-tick 130ms linear; }
#combat-tick.kill { animation: combat-kill 260ms ease-out; }
#combat-tick.kill i { background: linear-gradient(var(--fox-deep, #16a9bd) 0 36%, transparent 36% 64%, var(--fox-deep, #16a9bd) 64%); }
@keyframes combat-tick { 0% { opacity: 1; transform: rotate(45deg) scale(1.25); } 100% { opacity: 0; transform: rotate(45deg) scale(0.9); } }
@keyframes combat-kill { 0% { opacity: 1; transform: rotate(45deg) scale(0.9); } 40% { opacity: 1; transform: rotate(45deg) scale(1.9); } 100% { opacity: 0; transform: rotate(45deg) scale(2.3); } }
.combat-danger { position: absolute; left: -17px; top: -51px; width: 34px; height: 34px; opacity: 0; transform-origin: 17px 17px; }
.combat-danger svg { position: absolute; left: 0; top: -92px; width: 34px; height: 20px; overflow: visible; }
.combat-danger path { fill: #ff2bb0; stroke: #07060c; stroke-width: 2; }
@keyframes combat-dry-shake { 0%,100% { transform: translateX(0); } 20% { transform: translateX(-5px); } 45% { transform: translateX(4px); } 70% { transform: translateX(-3px); } 85% { transform: translateX(2px); } }
`;

// A long thin crescent. u runs along it, v from the inner edge to the blade's edge.
// Shaped like a flag: hair-thin at the tail (u = 0), fullest near where the blade finished, and a
// short round head. A narrow end reads as the passage of time and speed.
const ARC_N = 28;
const flagWidth = (u) => (u < 0.8 ? 0.05 + 0.95 * Math.pow(u / 0.8, 1.1) : Math.sqrt(Math.max(0, 1 - ((u - 0.8) / 0.2) ** 2)));
function arcGeometry() {
  const n = ARC_N;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const th = -1.35 + u * 2.7;
    const w = flagWidth(u);
    const outer = 3.25;
    const inner = 3.25 - 1.5 * w - 0.02;
    pos.push(Math.sin(th) * inner, 0, Math.cos(th) * inner, Math.sin(th) * outer, 0, Math.cos(th) * outer);
    uv.push(u, 0, u, 1);
    if (i < n) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// The cloak held out as a sheet: a strip of canvas bent around the front of the fox. u runs
// across it, v up it, so the brush lays it in long sideways strokes, inked along top and hem.
function canvasGeometry() {
  const nu = 12;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    const a = (-1 + u * 2) * 1.3;
    const r = 0.68 + 0.1 * Math.cos(a * 1.2); // fuller in the middle, where the arms hold it out
    for (const v of [0, 1]) {
      pos.push(Math.sin(a) * r, v * 1.3 + Math.cos(a) * 0.06, Math.cos(a) * r);
      uv.push(u, v);
    }
    if (i < nu) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// The paint of a blow: one swipe of a loaded brush. The cloak is painted with the same brush.
function arcMaterial(paint) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
    uniforms: { tMarks: { value: paint }, p: { value: 0 }, fade: { value: 1 }, cut: { value: 0 }, split: { value: 0 }, under: { value: 0 }, color: { value: new THREE.Color(CYAN) } },
    // Near the lens it dissolves by the hair, so no blow ever blots out the view.
    vertexShader: 'varying vec2 vUv;varying float vNear;void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(position,1.);vNear=smoothstep(1.3,3.8,-mv.z);gl_Position=projectionMatrix*mv;}',
    // One swipe of a loaded brush, from the top row of the atlas. Each hair carries its own
    // load of paint and the brush runs dry a hair at a time, instead of the stroke fading.
    // split: Kite's tail comes apart in two, like her two scarf ribbons. Each prong is inked.
    fragmentShader: `varying vec2 vUv;varying float vNear;uniform sampler2D tMarks;uniform float p;uniform float fade;uniform float cut;uniform float split;uniform float under;uniform vec3 color;
      void main(){
        float rim=(vUv.y-cut)/(1.-cut);
        if(rim<=0.)discard;
        rim=min(rim,1.);
        float gap=split*(1.-smoothstep(.2,.68,vUv.x))*smoothstep(.0,.12,vUv.x)*.2;
        float fork=abs(rim-.5)-gap;
        if(gap>.004&&fork<0.)discard;
        float head=1.-smoothstep(p-.02,p+.03,vUv.x);
        float tail=mix(smoothstep(p-.95,p-.3,vUv.x),1.,smoothstep(.8,1.05,p));
        float load=head*tail*fade*vNear;
        if(load<.01)discard;
        vec4 s=texture2D(tMarks,vec2(vUv.x*.96+.02,.752+rim*.246));
        float hair=s.r/max(s.a,.05);
        float dry=(1.-load)*1.04;
        float m=s.a*smoothstep(dry-.02,dry+.12,hair)*smoothstep(0.,.04,rim);
        if(m<.02)discard;
        vec3 c=color*(.7+.9*(s.g-.5)+.4*hair);
        c=mix(c,color*.28+vec3(.8,.77,.7),s.b*.66);
        float forkInk=gap>.004?1.-smoothstep(0.,.07,fork):0.;
        c=mix(c,vec3(.02,.012,.045),max(max(smoothstep(.94,.99,rim),1.-smoothstep(.0,.11,rim)),forkInk)*.88);
        // under: the painter's dark underlayer, a little wider than the stroke and drawn first, so
        // a pale stroke still reads over pale cloud or a bright sign. On a dark street it vanishes.
        gl_FragColor=under>.5?vec4(.02,.012,.045,m*.68):vec4(c,m);
      }`,
  });
}

// A bone: a shaft with a knuckle at each end, along +z.
function boneGeometry() {
  const parts = [];
  const add = (g, z) => {
    g.translate(0, 0, z);
    parts.push(g);
  };
  add(new THREE.CylinderGeometry(0.045, 0.045, 0.62, 6).rotateX(Math.PI / 2), 0);
  for (const z of [-0.32, 0.32]) {
    for (const s of [-1, 1]) add(new THREE.IcosahedronGeometry(0.075, 0).translate(s * 0.05, 0, 0), z);
  }
  const pos = [];
  for (const p of parts) {
    const g = p.toNonIndexed();
    pos.push(...g.attributes.position.array);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.computeVertexNormals();
  return out;
}

export class CombatFx {
  constructor(view) {
    this.view = view;
    this.scene = view.scene;
    const arc = arcGeometry();
    this.arcShape = arc.attributes.position.array; // the free-standing crescent
    const paint = view.marks.tex;
    this.arcs = Array.from({ length: 6 }, () => {
      // Each its own shape, laid along its own blow. The order and the uv are the same for all.
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.arcShape), 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('uv', arc.attributes.uv);
      geo.setIndex(arc.index);
      const mesh = new THREE.Mesh(geo, arcMaterial(paint));
      mesh.renderOrder = 6;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      // Its dark underlayer: the same stroke, a hair wider, sharing its clock.
      const under = new THREE.Mesh(geo, arcMaterial(paint));
      const uu = under.material.uniforms;
      const mu = mesh.material.uniforms;
      uu.p = mu.p; uu.fade = mu.fade; uu.split = mu.split;
      uu.under.value = 1;
      under.scale.set(1.065, 1, 1.065);
      under.renderOrder = 5;
      under.frustumCulled = false;
      mesh.add(under);
      mesh.userData.under = under;
      return { mesh, t: 0, sweep: 0.1, linger: 0.1, who: null, def: ARCS.slash, phase: 0, f: new THREE.Vector3(), g: new THREE.Vector3(), onBlade: false, from: new THREE.Vector3() };
    });
    this.pathBuf = [];
    this.lampC = new THREE.Color();
    this.arcIdx = 0;
    this.chainFor = new Map(); // remote climbers' chain position for bot swings without a move

    // The cloak, as a sheet: one for each sibling. The same brush and the same shader as a blow.
    const sheet = canvasGeometry();
    this.cloaks = Array.from({ length: 2 }, () => {
      const mesh = new THREE.Mesh(sheet, arcMaterial(paint));
      mesh.renderOrder = 5;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.material.uniforms.color.value.set(CLOAK_PAINT);
      this.scene.add(mesh);
      return { mesh, who: null, flickT: 1, guard: 0 };
    });
    // Marks that sit on monsters and on a downed sibling: the glint, the red ink, the cracks in a
    // mask, the slow bubble, the lantern-spirit. Their own layer of the painted marks, one draw.
    this.cues = new MarkLayer(this.scene, paint, 48, true, 6);
    for (let i = 0; i < this.cues.n; i++) this.cues.take();
    this.cueSeen = new Map(); // monster id -> { state, t, glint }
    this.spirits = new Map(); // player id -> seconds since the spirit rose
    this.cueColor = new THREE.Color();
    this.localGuard = { held: 0, on: false };

    // Bones in the air, and stuck in walls.
    const geo = boneGeometry().scale(1.5, 1.5, 1.5);
    const boneMat = paintedBone(view.world.U, BONE);
    const streakGeo = new THREE.ConeGeometry(0.09, 1, 5, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    this.shots = Array.from({ length: 8 }, () => {
      const m = new THREE.Mesh(geo, boneMat);
      m.visible = false;
      m.frustumCulled = false;
      this.scene.add(m);
      const streak = new THREE.Mesh(streakGeo, paintedTrail(paint, BONE, 0.72, 0));
      streak.visible = false;
      streak.frustumCulled = false;
      this.scene.add(streak);
      return { m, streak, id: null, who: null, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, t: 0, stuck: 0, flown: 0, speed: SHOT.speed, k: 1, color: new THREE.Color(), trail: 0 };
    });
    this.shotIdx = 0;
    this.sling = new Slingshot(view, siblingColor);

    // Speed lines from where a dash started to where it's got to.
    const lineGeo = new THREE.ConeGeometry(0.11, 1, 4, 1, true).rotateX(Math.PI / 2).translate(0, 0, -0.5);
    this.dashLines = Array.from({ length: 2 }, () => {
      const group = new THREE.Group();
      group.visible = false;
      const mat = paintedTrail(paint, CYAN, 0.8, 1);
      for (const [y, w] of [[0.3, 0.7], [1.1, 1.5], [1.7, 0.8]]) {
        const m = new THREE.Mesh(lineGeo, mat);
        m.position.y = y;
        m.scale.set(w, w, 1);
        m.frustumCulled = false;
        group.add(m);
      }
      this.scene.add(group);
      return { group, mat, who: null, t: 0, sx: 0, sy: 0, sz: 0, dx: 0, dz: 0 };
    });
    this.dashIdx = 0;

    this.ghosts = Array.from({ length: 8 }, () => {
      const group = new THREE.Group();
      group.visible = false;
      group.matrixAutoUpdate = false;
      this.scene.add(group);
      return { group, t: 0, meshes: [] };
    });
    this.ghostIdx = 0;
    this.warmFrames = 2;

    // Marks under the crosshair.
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const marks = document.createElement('div');
    marks.id = 'combat-marks';
    // How far the slingshot's band is drawn, round the crosshair, filling in your color. Full, it pulses.
    marks.innerHTML = `<div id="combat-draw"><svg viewBox="0 0 48 48"><circle class="track" cx="24" cy="24" r="20"/><circle class="under" cx="24" cy="24" r="20" pathLength="100" stroke-dasharray="0 100"/><circle class="fill" cx="24" cy="24" r="20" pathLength="100" stroke-dasharray="0 100"/></svg></div>
      <div id="combat-pips"><i></i><i></i><i></i></div>
      <div id="combat-cloth"><i></i></div>
      <div id="combat-dry"><svg viewBox="0 0 26 14"><path d="M4 1.5a3 3 0 0 1 3 2.5h12a3 3 0 1 1 3.4 3 3 3 0 1 1-3.4 3H7a3 3 0 1 1-3.4-3A3 3 0 0 1 4 1.5z"/><line x1="3" y1="13" x2="23" y2="1"/></svg></div>
      <div id="combat-tick"><i></i><i></i></div>
      ${'<div class="combat-danger"><svg viewBox="0 0 34 20"><path d="M1 19 17 2l16 17-8 0-8-8-8 8z"/></svg></div>'.repeat(4)}`;
    document.body.appendChild(marks);
    this.pipsEl = marks.querySelector('#combat-pips');
    this.pipEls = [...this.pipsEl.children];
    this.dryEl = marks.querySelector('#combat-dry');
    this.marksEl = marks;
    this.clothEl = marks.querySelector('#combat-cloth');
    this.clothFill = this.clothEl.firstElementChild;
    this.mySlot = -1;
    this.drawEl = marks.querySelector('#combat-draw');
    this.drawArcs = [...this.drawEl.querySelectorAll('.under, .fill')];
    this.drawShown = -1;
    this.drawOn = false;
    this.drawFull = false;
    this.tickEl = marks.querySelector('#combat-tick');
    this.dangerEls = [...marks.querySelectorAll('.combat-danger')];
    this.dryT = 0;
    this.pipT = 0;
    this.pipN = -1;
    this.bones = null;
  }

  // ---- the arc a blow leaves ----
  startArc(who, move) {
    const def = ARCS[move] ?? ARCS.slash;
    const fig = this.view.players.get(who)?.climber;
    const onBlade = !!fig?.swingPath;
    for (let k = 0; k < (def.twin && !onBlade ? 2 : 1); k++) {
      const a = this.arcs[this.arcIdx];
      this.arcIdx = (this.arcIdx + 1) % this.arcs.length;
      a.who = who;
      a.def = def;
      a.sweep = def.sweep;
      a.linger = def.linger;
      a.t = 0;
      a.phase = k * Math.PI;
      a.f.set(0, 0, 0);
      // The sibling's color, whoever's screen it is. Rook's is one heavy crescent; Kite's is
      // lighter, and its tail splits in two like her scarf's two ribbons.
      const slot = this.slotOf(who);
      const fox = foxOf(slot);
      const cut = def.twin ? def.cut : slot === 1 ? def.cut * 0.78 : def.cut * 0.86;
      a.mesh.material.uniforms.color.value.set(fox[def.tone] ?? fox.base);
      a.mesh.material.uniforms.cut.value = cut;
      a.mesh.material.uniforms.split.value = slot === 1 && !def.twin ? 1 : 0;
      a.mesh.userData.under.material.uniforms.cut.value = Math.max(0, cut - 0.16);
      a.onBlade = onBlade;
      if (onBlade) this.alongBlade(a, fig, move, cut);
      else a.mesh.geometry.attributes.position.array.set(this.arcShape);
      a.mesh.geometry.attributes.position.needsUpdate = true;
      a.mesh.visible = true;
    }
  }

  // Lays a stroke along the blade's own path through the blow, as this screen's lens sees it: the
  // path the blade's line takes, out a little past the tip, brought straight onto a pane of glass
  // that faces the lens just beyond the fox, and painted there as a brush on the glass would lay it.
  // So the arc keeps the shape it has from here and sits round the fox, which stays in front of its
  // own cut. Left in the swing's own plane it would often be seen edge-on from behind, low in front
  // of the fox and behind its body: a sliver. The width goes across the path, on the side the hand
  // is, by the flag's shape, evened out by length so a quick part of the swing isn't thinner. Its
  // points are from the fox's chest as the blow begins, so the underlayer, a hair bigger, spreads
  // out round it. A spin's is laid down as fast as the spin goes, and goes along with the fox.
  alongBlade(a, fig, move, cut) {
    const P = fig.swingPath(move, 0, ON_BLADE.out, PATH, this.pathBuf, a.def.from ?? 0);
    const r = fig.root.position;
    a.from.set(r.x, r.y + CONFIG.player.chest, r.z);
    a.g.set(r.x, r.y, r.z);
    const look = (this._look ??= new THREE.Vector3());
    this.view.camera.getWorldDirection(look);
    // The glass: square to the lens, ON_BLADE.glass beyond the chest.
    const glass = (this._g ??= new THREE.Vector3()).copy(a.from).addScaledVector(look, ON_BLADE.glass);
    const d = (this._d ??= new THREE.Vector3());
    const onGlass = (p) => p.addScaledVector(look, -d.subVectors(p, glass).dot(look));
    for (const q of P) { onGlass(q.o); onGlass(q.i); }
    const len = (this._len ??= new Float32Array(PATH));
    len[0] = 0;
    for (let j = 1; j < PATH; j++) len[j] = len[j - 1] + P[j].o.distanceTo(P[j - 1].o);
    const total = Math.max(1e-4, len[PATH - 1]);
    const pos = a.mesh.geometry.attributes.position.array;
    const o = (this._o ??= new THREE.Vector3());
    const i = (this._i ??= new THREE.Vector3());
    const t = (this._t ??= new THREE.Vector3());
    const x = (this._x ??= new THREE.Vector3());
    const wide = (ON_BLADE.wide * (a.def.size ?? 1.1)) / 1.1 / Math.max(0.2, 1 - cut);
    const at = (want, out) => {
      let j = 0;
      while (j < PATH - 2 && len[j + 1] < want) j += 1;
      const seg = len[j + 1] - len[j];
      const f = seg > 1e-6 ? Math.min(1, Math.max(0, (want - len[j]) / seg)) : 0;
      out.o.lerpVectors(P[j].o, P[j + 1].o, f);
      out.i.lerpVectors(P[j].i, P[j + 1].i, f);
    };
    const A = (this._A ??= { o: new THREE.Vector3(), i: new THREE.Vector3() });
    const B = (this._B ??= { o: new THREE.Vector3(), i: new THREE.Vector3() });
    // Across the path on the glass, at each place; and which side of it the hand is on, once for the
    // whole stroke, so it never twists.
    const across = (this._across2 ??= Array.from({ length: ARC_N + 1 }, () => new THREE.Vector3()));
    let side = 0;
    for (let s = 0; s <= ARC_N; s++) {
      const u = s / ARC_N;
      at(u * total, A);
      at(Math.min(total, u * total + 0.03), B);
      t.subVectors(B.o, A.o);
      if (t.lengthSq() < 1e-8) { at(Math.max(0, u * total - 0.03), B); t.subVectors(A.o, B.o); }
      x.crossVectors(t, look);
      if (x.lengthSq() > 1e-12) x.normalize();
      across[s].copy(x);
      side += x.dot(i.subVectors(A.i, A.o)) * flagWidth(u);
    }
    const sign = side < 0 ? -1 : 1;
    for (let s = 0; s <= ARC_N; s++) {
      const u = s / ARC_N;
      at(u * total, A);
      o.copy(A.o);
      i.copy(across[s]).multiplyScalar(sign * wide * flagWidth(u)).add(o).sub(a.from);
      o.sub(a.from);
      pos.set([i.x, i.y, i.z, o.x, o.y, o.z], s * 6);
    }
    if (a.def.spin) {
      const mv = MOVES[move] ?? MOVES.slash;
      a.sweep = Math.max(0.1, mv.active) + mv.recover * 0.8;
    }
  }

  slotOf(id) {
    return this.view.players.get(id)?.data?.slot ?? 0;
  }

  fox(id) {
    return foxOf(this.slotOf(id));
  }

  // Dust and rings that make the blow feel like it came off the ground.
  footwork(who, move) {
    const a = this.view.players.get(who);
    if (!a) return;
    const fox = this.fox(who);
    const p = a.group.position;
    const f = { x: Math.sin(a.climber.face ?? 0), z: Math.cos(a.climber.face ?? 0) };
    const v = this.view;
    if (move === 'launcher') {
      v.ring(p.x + f.x, p.y + 0.06, p.z + f.z, 3.4, 0xfff4e4, 0.22, true);
      v.ring(p.x, p.y + 0.08, p.z, 8.8, fox.deep, 0.3, true);
      v.puff(p.x + f.x, p.y + 0.5, p.z + f.z, 2.6, 0xb8a8c0, 0.4);
      for (let i = 0; i < 12; i++) {
        const ang = Math.random() * 6.28;
        v.shard(p.x + f.x + Math.sin(ang) * 0.5, p.y + 0.1, p.z + f.z + Math.cos(ang) * 0.5, Math.sin(ang) * 2, 12 + Math.random() * 12, Math.cos(ang) * 2, 0.04, 0.42, 0.04, fox.deep, 2.8, 0.3, 8);
      }
    } else if (move === 'air') {
      for (let i = 0; i < 8; i++) {
        const ang = Math.random() * 6.28;
        v.shard(p.x + Math.sin(ang) * 0.7, p.y + 2, p.z + Math.cos(ang) * 0.7, 0, 18, 0, 0.03, 0.7, 0.03, fox.pale, 2.4, 0.22, 0);
      }
    } else if (move === 'reel') {
      for (let i = 0; i < 10; i++) {
        const ang = Math.random() * 6.28;
        v.shard(p.x + Math.sin(ang) * 1.4, p.y + 1.1 + Math.cos(ang) * 1.4, p.z, Math.sin(ang) * 5, Math.cos(ang) * 5, 0, 0.05, 0.05, 0.7, fox.deep, 3, 0.25, 0);
      }
    } else if (a.climber.state !== 'fall' && a.climber.state !== 'jump') {
      v.sprayShards(p.x, p.y + 0.1, p.z, 3, 3, 0.05, 0x8a8290, 1, 0.22);
      v.puff(p.x, p.y + 0.3, p.z, 1.2, 0x8a8290, 0.26);
    }
  }

  // ---- from the shared machine, on this machine, the moment it happens ----
  local(ev, aim) {
    const me = this.view.players.get(this.view.meId);
    if (!me) return;
    if (ev.e === 'start') {
      me.climber.strike(ev.move);
      this.pipN = ev.chain || 0;
      this.pipT = ev.chain ? 0.9 : 0;
    } else if (ev.e === 'active' && ev.first) {
      this.startArc(this.view.meId, ev.move);
      this.footwork(this.view.meId, ev.move);
      this.view.kick(ev.move === 'launcher' ? 0.3 : ev.move === 'air' ? 0.14 : ev.move === 'reel' ? 0.2 : ev.move === 'cross' ? 0.1 : 0.06);
    } else if (ev.e === 'quake') {
      this.quake(this.view.meId);
      this.view.kick(0.5);
    } else if (ev.e === 'dodge') {
      this.dodge(this.view.meId, ev.dx, ev.dz);
    } else if (ev.e === 'shot' && ev.ok) {
      this.fireLocal(aim, ev.charge ?? 0);
    } else if (ev.e === 'shot') {
      this.dryFire();
    }
  }

  // The dive lands. Same on every screen; on yours it comes the moment your feet do.
  quake(who) {
    const a = this.view.players.get(who);
    if (!a) return;
    const p = a.group.position;
    const v = this.view;
    const pale = this.fox(who).pale;
    v.ring(p.x, p.y + 0.08, p.z, 7.6, pale, 0.28, true);
    v.ring(p.x, p.y + 0.1, p.z, 4.2, 0xfff4e4, 0.2, true);
    v.sprayShards(p.x, p.y + 0.2, p.z, 14, 13, 0.09, 0xb8b0c0, 1, 0.34);
    v.puff(p.x, p.y + 0.5, p.z, 4.4, 0xb8b0c0, 0.46);
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * 6.28;
      v.shard(p.x + Math.sin(ang) * 1.2, p.y + 0.1, p.z + Math.cos(ang) * 1.2, Math.sin(ang) * 10, 7 + Math.random() * 5, Math.cos(ang) * 10, 0.05, 0.3, 0.05, pale, 2.4, 0.26, 18);
    }
  }

  dodge(who, dx, dz) {
    const a = this.view.players.get(who);
    if (!a) return;
    a.climber.dodge(dx, dz);
    a.ghostFor = 4;
    a.ghostT = 0;
    this.view.kick(0.1);
    // It leaves the ground hard: a ring and dust flung back, and speed lines behind it.
    const p = who === this.view.meId ? (this.view.predPos ?? a.group.position) : a.group.position;
    const col = this.fox(who).base;
    if (a.climber.state !== 'fall' && a.climber.state !== 'jump') {
      this.view.ring(p.x, p.y + 0.06, p.z, 2.6, 0xfff4e4, 0.2, true);
      this.view.puff(p.x, p.y + 0.4, p.z, 1.9, 0xb8b0c0, 0.3);
    }
    this.view.sprayShards(p.x, p.y + 0.15, p.z, 7, 7, 0.05, 0xb8b0c0, 1, 0.26, -dx * 9, -dz * 9);
    const L = this.dashLines[this.dashIdx];
    this.dashIdx = (this.dashIdx + 1) % this.dashLines.length;
    Object.assign(L, { who, t: DASH_LINE, sx: p.x, sy: p.y, sz: p.z, dx, dz });
    L.mat.uniforms.vC.value.set(col);
    L.group.position.set(p.x, p.y, p.z);
    L.group.rotation.set(0, Math.atan2(dx, dz), 0);
    L.group.scale.set(1, 1, 0.01);
    L.group.visible = true;
  }

  // The bone leaves from between the fork's tips, the moment the band lets go.
  fireLocal(aim, charge = 0) {
    const me = this.view.players.get(this.view.meId);
    me.climber.shoot(aim, charge);
    const h = me.climber.slingFork ?? me.climber.hand;
    this.launch(this.view.meId, null, h.x, h.y, h.z, aim.x - h.x, aim.y - h.y, aim.z - h.z, charge);
    this.view.kick(0.04 + 0.08 * charge);
  }

  dryFire() {
    const me = this.view.players.get(this.view.meId);
    me.climber.shoot(null);
    const h = me.climber.slingFork ?? me.climber.hand;
    this.view.sprayShards(h.x, h.y, h.z, 4, 3, 0.05, 0x8a8290, 1, 0.3);
    this.dryT = 1.2;
    this.dryEl.classList.remove('shake');
    void this.dryEl.offsetWidth;
    this.dryEl.classList.add('show', 'shake');
    this.view.hudDry?.();
  }

  // Bones showing under the crosshair. A shot that spends your last one says so straight away.
  setBones(n) {
    if (this.bones > 0 && n === 0) this.dryT = 1.2;
    this.bones = n;
  }

  // A bone off the band. charge (0 a tap, 1 full) says how fast it flies, the same as the server's,
  // and how much of the shooter's color its streak carries.
  launch(who, id, x, y, z, dx, dy, dz, charge = 1) {
    const l = Math.hypot(dx, dy, dz) || 1;
    const s = this.shots[this.shotIdx];
    this.shotIdx = (this.shotIdx + 1) % this.shots.length;
    const pw = shotPower(charge);
    Object.assign(s, { who, id, x, y, z, dx: dx / l, dy: dy / l, dz: dz / l, t: SHOT.life, stuck: 0, flown: 0, speed: pw.speed, k: pw.k, trail: 0 });
    const col = siblingColor(this.view.players.get(who)?.data?.slot ?? 0);
    s.color.set(BONE).lerp(new THREE.Color(col), 0.15 + 0.8 * pw.k);
    s.streak.material.uniforms.vC.value.copy(s.color);
    s.streak.material.uniforms.uA.value = 0.55 + 0.35 * pw.k;
    s.m.position.set(x, y, z);
    s.m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(s.dx, s.dy, s.dz));
    s.m.scale.setScalar(0.2);
    s.streak.quaternion.copy(s.m.quaternion);
    s.m.visible = true;
    s.streak.visible = true;
    this.view.spark(x, y, z, pw.k > 0.5 ? col : BONE, 0.8 + 0.5 * pw.k, 0.09);
    return s;
  }

  stick(s, x, y, z) {
    s.x = x; s.y = y; s.z = z;
    s.stuck = SHOT.stick;
    s.streak.visible = false;
    s.m.position.set(x - s.dx * 0.15, y - s.dy * 0.15, z - s.dz * 0.15);
    this.view.spark(x, y, z, BONE, 1.3, 0.1);
    this.view.sprayShards(x, y, z, 5, 7, 0.05, BONE, 1.4, 0.25, -s.dx * 5, -s.dz * 5);
  }

  // ---- from the server ----
  // Returns true if it fully handled the event.
  onEvent(ev) {
    const v = this.view;
    if (ev.type === 'swing') {
      const move = ev.move ?? ((ev.n ?? 1) % 2 ? 'slash' : 'cross');
      if (ev.player !== v.meId) {
        v.players.get(ev.player)?.climber.strike(move);
        const delay = (MOVES[move]?.wind ?? 0) * 1000;
        setTimeout(() => { this.startArc(ev.player, move); this.footwork(ev.player, move); }, delay);
      }
      return true;
    }
    if (ev.type === 'shot') {
      if (ev.player === v.meId) {
        // Our own bone is already in the air. Tag it so the server's word can find it.
        const mine = this.shots.find((s) => s.who === v.meId && !s.id && !s.stuck && s.t > 0);
        if (mine) mine.id = ev.id;
        return true;
      }
      const a = v.players.get(ev.player);
      this.sling.onShot(ev.player, Boolean(a?.data?.atk));
      const charge = ev.charge ?? 1;
      a?.climber.shoot({ x: ev.x + ev.dx * 20, y: ev.y + ev.dy * 20, z: ev.z + ev.dz * 20 }, charge);
      const h = a?.climber.slingFork ?? a?.climber.hand ?? ev;
      this.launch(ev.player, ev.id, h.x, h.y, h.z, ev.x + ev.dx * 20 - h.x, ev.y + ev.dy * 20 - h.y, ev.z + ev.dz * 20 - h.z, charge);
      return true;
    }
    if (ev.type === 'shotHit') {
      const s = this.shots.find((q) => q.id === ev.id);
      if (s) { s.t = 0; s.m.visible = false; s.streak.visible = false; }
      // A full stretch lands with a ring in the shooter's color.
      if (ev.full) v.ring(ev.x, ev.y, ev.z, 2.6, s ? s.color : BONE, 0.2);
      return true;
    }
    if (ev.type === 'shotStick') {
      const s = this.shots.find((q) => q.id === ev.id);
      if (s && !s.stuck) this.stick(s, ev.x, ev.y, ev.z);
      return true;
    }
    if (ev.type === 'shotDry') return true;
    if (ev.type === 'dodge') {
      if (ev.player !== v.meId) this.dodge(ev.player, ev.dx, ev.dz);
      return true;
    }
    if (ev.type === 'quake') {
      if (ev.player !== v.meId) this.quake(ev.player);
      return true;
    }
    if (ev.type === 'dodged') {
      const a = v.players.get(ev.player);
      if (a) {
        const p = a.group.position;
        v.burst(p.x, p.y + 1.1, p.z, 1.7, this.fox(ev.player).base, 0.1);
        v.ring(p.x, p.y + 1.1, p.z, 4, 0xfff4e4, 0.22);
      }
      if (ev.player === v.meId) {
        v.stop(0.07);
        v.glitch = Math.max(v.glitch, 0.3);
        v.kick(0.12);
      }
      return true;
    }
    if (ev.type === 'flick') {
      if (ev.player !== v.meId) this.flick(ev.player);
      return true;
    }
    if (ev.type === 'daze') {
      v.puff(ev.x, ev.y + 0.6, ev.z, 1.4, 0xd8d2e0, 0.4);
      return true;
    }
    if (ev.type === 'deflect') {
      this.deflected(ev);
      return true;
    }
    if (ev.type === 'guarded') {
      const a = v.players.get(ev.player);
      const p = a?.group.position ?? ev;
      const fox = this.fox(ev.player);
      const x = (p.x * 2 + ev.x) / 3; const y = (p.y + 1.1) * 0.7 + ev.y * 0.3; const z = (p.z * 2 + ev.z) / 3;
      v.ring(x, y, z, 2.6, fox.base, 0.2);
      v.sprayShards(x, y, z, 6, 7, 0.07, CLOAK_PAINT, 2, 0.3);
      if (ev.player === v.meId) { v.stop(0.04); v.kick(0.14); }
      return true;
    }
    if (ev.type === 'guardBreak' || ev.type === 'clothOut') {
      const p = v.players.get(ev.player)?.group.position;
      if (p) v.sprayShards(p.x, p.y + 1.1, p.z, ev.type === 'guardBreak' ? 14 : 8, 9, 0.1, CLOAK_PAINT, 2, 0.5);
      if (ev.type === 'guardBreak' && p) v.spark(p.x, p.y + 1.2, p.z, RED_INK, 2.6, 0.3, MARK.SPLAT);
      if (ev.player === v.meId) v.kick(ev.type === 'guardBreak' ? 0.4 : 0.15);
      return true;
    }
    if (ev.type === 'finisher') {
      const fox = this.fox(ev.by);
      v.ring(ev.x, ev.y, ev.z, 7.5, fox.deep, 0.36);
      v.burst(ev.x, ev.y, ev.z, 3, GLINT, 0.14);
      v.sprayShards(ev.x, ev.y, ev.z, 18, 16, 0.12, GLINT, 2.4, 0.4);
      if (ev.by === v.meId) {
        v.stop(0.2);
        v.kick(0.8);
        v.cinema.impact?.();
      }
      return true;
    }
    if (ev.type === 'perfectDash') {
      const fox = this.fox(ev.player);
      v.ring(ev.x, ev.y, ev.z, 5.5, fox.base, 0.32);
      if (ev.player === v.meId) v.glitch = Math.max(v.glitch, 0.2);
      return true;
    }
    if (ev.type === 'spiritFlick') {
      const fox = this.fox(ev.target);
      v.ring(ev.x, ev.y, ev.z, 3.4, fox.hot, 0.3);
      v.burst(ev.x, ev.y, ev.z, 1.6, 0xffd9a0, 0.14);
      v.sprayShards(ev.x, ev.y, ev.z, 10, 6, 0.06, 0xffd9a0, 2.2, 0.6);
      this.spirits.delete(ev.target);
      return true;
    }
    return ev.type === 'strike';
  }

  // A blow turned away by the cloak: a clang, a ring in your color, and a crack across its mask.
  deflected(ev) {
    const v = this.view;
    const fox = this.fox(ev.player);
    v.ring(ev.x, ev.y, ev.z, ev.open ? 5 : 3.4, ev.open ? GLINT : fox.base, ev.open ? 0.32 : 0.24);
    v.spark(ev.x, ev.y, ev.z, 0xfff4e4, ev.late ? 1.6 : 2.4, 0.14);
    v.sprayShards(ev.x, ev.y, ev.z, ev.late ? 5 : 9, 12, 0.08, fox.base, 2.2, 0.3);
    if (ev.target) {
      const a = v.enemyView?.actors?.get(ev.target);
      const r = v.camRight ?? { x: 1, z: 0 };
      if (a) a.shiver = { t: 0.16, max: 0.16, amp: 0.12, x: r.x, y: 0, z: r.z };
    }
    if (ev.player !== v.meId) return;
    this.localGuard.lockUntil = 0; // a deflect leaves the cloak ready for the next one
    v.stop(ev.late ? 0.05 : 0.1);
    v.kick(ev.late ? 0.2 : 0.32);
    v.glitch = Math.max(v.glitch, 0.18);
    if (ev.open) v.cinema.impact?.(); // the mask gives: one of the very biggest moments
  }

  // The cloak flung out across the front.
  flick(who) {
    const a = this.view.players.get(who);
    if (!a) return;
    a.climber.cloakFlick?.();
    const c = this.cloaks[this.slotOf(who) === 1 ? 1 : 0];
    c.who = who;
    c.flickT = 0;
    const p = who === this.view.meId ? (this.view.predPos ?? a.group.position) : a.group.position;
    if (a.climber.state !== 'fall' && a.climber.state !== 'jump') this.view.puff(p.x, p.y + 0.3, p.z, 1.3, 0xb8b0c0, 0.25);
  }

  // Your own cloak, the moment you press: the flick, and the guard while it's held. True if it
  // flicked. As on the server (server/cloak.js), a press shuts the cloak for a moment unless it
  // deflects, and hammering keeps it shut.
  cloakLocal(inp, pred, row) {
    const G = this.localGuard;
    let flicked = false;
    if (inp.act?.includes('block')) {
      const t = this.view.elapsed ?? 0;
      if (t < (G.lockUntil ?? 0)) G.lockUntil = Math.max(G.lockUntil, t + CK.mash);
      else if ((row?.ck ?? 1) >= CK.tapCost * 0.5) {
        G.lockUntil = t + CK.lockout;
        this.flick(this.view.meId);
        flicked = true;
      }
    }
    G.held = inp.guard ? G.held + 1 / CONFIG.tickHz : 0;
    const c = this.view.localCombat;
    const busy = Boolean(c && (c.mv || c.dodgeT > 0));
    const want = G.held >= CK.guard.after && !busy && (row?.ck ?? 1) > 0.02;
    // The server has the last word, a moment later.
    G.on = want && (Boolean(row?.gd) || G.held < CK.guard.after + 0.3);
    return flicked;
  }

  // What the hints need to know: a warning near you, a broken mask, your partner's spirit.
  teachCues(pos) {
    const v = this.view;
    const out = { glintNear: false, redNear: false, openNear: false, mateSpirit: false, spiritReach: false };
    for (const a of v.enemyView?.actors?.values() ?? []) {
      const p = a.group.position;
      const d = Math.hypot(p.x - pos.x, p.y - pos.y, p.z - pos.z);
      if (d > 16) continue;
      const seen = this.cueSeen.get(a.data.id);
      const st = a.data.state;
      // From the glint until the blow is spent, so the hint has time to be read.
      if (seen?.warned && (st === 'wind' || st === 'aim' || st === 'pounce' || st === 'lunge')) out.glintNear = true;
      if (seen?.red) out.redNear = true;
      if (a.data.op && d < 9) out.openNear = true;
    }
    for (const [id, at] of this.spiritAt ?? []) {
      if (id === v.meId) continue;
      out.mateSpirit = true;
      if (Math.hypot(at.x - pos.x, at.y - (pos.y + 1), at.z - pos.z) <= CK.spirit.reach) out.spiritReach = true;
    }
    return out;
  }

  // Sparks, shards, burst and the hold for one blow landing.
  onHit(ev) {
    const v = this.view;
    const key = ev.move === 'reel' ? 'reel' : ev.move === 'quake' ? 'quake' : ev.move === 'shotFull' ? 'shotFull' : ev.hitType === 'slash' ? (ev.move === 'cross' ? 'cross' : 'slash') : (ev.hitType ?? 'slash');
    const F = FEEL[key] ?? FEEL.slash;
    // Whoever landed it, in their own color, so either of you can tell whose hit it was. A full
    // slingshot draw bursts in it too (shotFull's tone); a quick flick is plain bone.
    const slot = this.slotOf(ev.by);
    const color = F.tone === 'bone' ? BONE : foxOf(slot)[F.tone];
    v.spark(ev.x, ev.y, ev.z, 0xfff4e4, F.sparks, 0.12);
    const kx = (ev.kx ?? 0) * F.speed * 0.5;
    const kz = (ev.kz ?? 0) * F.speed * 0.5;
    v.sprayShards(ev.x, ev.y, ev.z, F.shards, F.speed, 0.12, color, 2.6, 0.3, kx, kz);
    // The struck one alone shivers while the blow is held: side to side on the ground, up and
    // down in the air. Only its drawing moves; where the server has it doesn't.
    const struck = v.enemyView?.actors?.get(ev.target);
    if (struck) {
      const d = struck.data;
      const air = d.kind === 'flyer' || d.kind === 'drone' || d.state === 'launched' || d.extra?.n === -1;
      const r = v.camRight ?? { x: 1, z: 0 };
      const hold = (ev.by === v.meId ? F.stop : 0.05) + 0.07;
      struck.shiver = { t: hold, max: hold, amp: F.shiver, x: air ? 0 : r.x, y: air ? 1 : 0, z: air ? 0 : r.z };
      if (ev.by) struck.flashWho = slot === 1 ? -1 : 1; // the hit flash, tinted toward the striker
    }
    if (key === 'launcher') {
      for (let i = 0; i < 10; i++) {
        v.shard(ev.x, ev.y, ev.z, (Math.random() - 0.5) * 4, 16 + Math.random() * 14, (Math.random() - 0.5) * 4, 0.05, 0.5, 0.05, BONE, 2.4, 0.35, 10);
      }
    } else if (key === 'air') {
      v.ring(ev.x, ev.y, ev.z, 4.5, 0xfff4e4, 0.2);
      for (let i = 0; i < 8; i++) {
        v.shard(ev.x, ev.y, ev.z, (Math.random() - 0.5) * 7, -18 - Math.random() * 10, (Math.random() - 0.5) * 7, 0.05, 0.45, 0.05, BONE, 2.2, 0.3, 10);
      }
    } else if (key === 'shot' || key === 'shotFull') {
      v.sprayShards(ev.x, ev.y, ev.z, key === 'shot' ? 5 : 9, 10, 0.06, BONE, 1.6, 0.3);
    }
    v.burst(ev.x, ev.y, ev.z, F.burst, color, F.life);
    if (BLADE_HITS.has(key)) this.lanternHit(ev, slot, key, kx, kz);
    if (ev.by === v.meId) {
      v.stop(F.stop);
      v.kick(F.kick);
      const n = NUDGE[key] ?? NUDGE.slash;
      v.nudge?.(n[0] * F.nudge, n[1] * F.nudge); // the camera follows the blade a hair
      v.glitch = Math.max(v.glitch, F.glitch);
      if (F.ink) v.ink = Math.max(v.ink, F.ink);
      if (key === 'launcher' || key === 'reel') v.ring(ev.x, ev.y, ev.z, key === 'reel' ? 6 : 3.6, 0xfff4e4, 0.2);
      if (this.pipN >= 0) this.pipT = 0.9;
      this.tick(false);
    }
  }

  // The Lantern blade lets its light out where it lands (swords.js swordImpact, smaller): a lamp's
  // rings in the striker's color round the burst, and a few embers drifting up. Paint, not a star.
  // Fewer embers on the lower rungs and with calm on.
  lanternHit(ev, slot, key, kx, kz) {
    const v = this.view;
    const fox = foxOf(slot);
    const big = key === 'slash' ? 1 : key === 'cross' ? 1.12 : 1.3;
    v.spark(ev.x, ev.y, ev.z, this.lampC.set(fox.base).multiplyScalar(1.4), 2 * big, 0.36, MARK.LAMP);
    v.ring(ev.x, ev.y, ev.z, 0.85 * big, fox.base, 0.3);
    const n = v.cinema?.calm ? 3 : (v.quality ?? 0) >= 2 ? 5 : 8;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 1 + Math.random() * 2.4;
      v.shard(ev.x, ev.y, ev.z, Math.sin(a) * sp + kx * 0.12, 1.2 + Math.random() * 2.6, Math.cos(a) * sp + kz * 0.12, 0.05, 0.05, 0.07, i % 3 ? fox.base : fox.hot, 1.3, 0.6 + Math.random() * 0.45, -3);
    }
  }

  // The mark at the crosshair that says it landed. A kill is a bigger one, in hot color.
  tick(kill) {
    const el = this.tickEl;
    el.classList.remove('on', 'kill');
    void el.offsetWidth;
    el.classList.add(kill ? 'kill' : 'on');
  }

  // Arrows around the crosshair, one for each thing about to land on you, pointing at it.
  // Anything you can't see still warns you: that's what makes a hard hit fair.
  updateDanger() {
    const v = this.view;
    const me = v.players.get(v.meId);
    const f = v.camDir;
    let n = 0;
    if (me && f && v.enemyView?.actors) {
      const p = me.group.position;
      const fl = Math.hypot(f.x, f.z) || 1;
      const mark = (x, z, near) => {
        if (n >= this.dangerEls.length) return;
        const dx = x - p.x;
        const dz = z - p.z;
        const ang = Math.atan2((dx * -f.z + dz * f.x) / fl, (dx * f.x + dz * f.z) / fl);
        const el = this.dangerEls[n++];
        el.style.transform = `rotate(${ang.toFixed(3)}rad)`;
        el.style.opacity = near ? '1' : '0.6';
      };
      for (const a of v.enemyView.actors.values()) {
        const d = a.data;
        if (!d) continue;
        const st = d.state;
        const coming = st === 'pounce' || st === 'bite' || st === 'dive' || st === 'lunge';
        const aiming = st === 'wind' || st === 'rear' || st === 'aim';
        if (!coming && !aiming) continue;
        if (Math.hypot(d.x - p.x, d.y - p.y, d.z - p.z) > 26) continue;
        const aim = d.extra?.a;
        if (aiming && aim && Math.hypot(aim[0] - p.x, aim[2] - p.z) > 4) continue;
        mark(d.x, d.z, coming);
      }
      for (const b of v.enemyView.bolts?.values() ?? []) {
        const dx = p.x - b.x;
        const dz = p.z - b.z;
        if (dx * dx + dz * dz < 196 && dx * b.vx + dz * b.vz > 0) mark(b.x, b.z, true);
      }
    }
    for (let i = n; i < this.dangerEls.length; i++) this.dangerEls[i].style.opacity = '0';
  }

  // ---- per frame ----
  update(dt, real, pos) {
    const v = this.view;
    this.warm();
    this.updateArcs(dt, real, pos);
    this.updateShots(real, v.capY ?? Infinity);
    this.updateGhosts(real);
    this.updateDanger();
    this.updateCloaks(real, pos);
    this.updateCues(real);
    this.sling.update(real);

    // Chain pips under the crosshair.
    const c = v.localCombat;
    this.pipT = Math.max(0, this.pipT - real);
    const n = c?.chain ?? 0;
    this.pipsEl.classList.toggle('on', n > 0);
    this.pipEls.forEach((el, i) => {
      el.classList.toggle('on', i < n);
      el.classList.toggle('hot', n === 3 && i < 3);
    });
    // Your colors on the marks under the crosshair, and the cloak's cloth.
    const row = v.players.get(v.meId)?.data;
    if (row && row.slot !== this.mySlot) {
      this.mySlot = row.slot;
      const fox = foxOf(row.slot);
      this.marksEl.style.setProperty('--fox-deep', fox.css);
      this.marksEl.style.setProperty('--fox-base', `#${new THREE.Color(fox.base).getHexString()}`);
    }
    const cloth = row?.ck ?? 1;
    this.clothEl.classList.toggle('on', cloth < 0.995 || this.localGuard.on);
    this.clothEl.classList.toggle('guard', this.localGuard.on);
    this.clothEl.classList.toggle('torn', cloth < CK.guard.reopen && !this.localGuard.on && cloth < 0.995);
    this.clothFill.style.transform = `scaleX(${Math.max(0, Math.min(1, cloth)).toFixed(3)})`;
    this.updateDraw(c);
    if (this.dryT > 0) {
      this.dryT -= real;
      this.dryEl.classList.add('show');
      if (this.dryT <= 0 || this.bones > 0) { this.dryEl.classList.remove('show', 'shake'); this.dryT = 0; }
    }
  }

  // The band's stretch round the crosshair, from your own predicted machine: shown from the press,
  // empty while the slingshot comes out, filling as it stretches, pulsing at full. It fades on letting
  // go as it was, so a full release is seen to be one.
  updateDraw(c) {
    const on = !!c && c.sDn === 1 && (this.bones ?? 1) > 0;
    if (on) {
      const k = Math.round(Math.min(1, c.sHold / SLING.STRETCH_T) * 100);
      if (k !== this.drawShown) {
        this.drawShown = k;
        for (const el of this.drawArcs) el.setAttribute('stroke-dasharray', `${k} ${100 - k}`);
      }
    }
    if (on !== this.drawOn) {
      this.drawOn = on;
      this.drawEl.classList.toggle('on', on);
    }
    const full = on && c.sHold >= SLING.STRETCH_T;
    if (full !== this.drawFull) {
      this.drawFull = full;
      this.drawEl.classList.toggle('full', full);
    }
  }

  // Draw everything once, far too small to see, so the first blow of the game doesn't
  // stop to compile a shader.
  warm() {
    if (this.warmFrames <= 0) return;
    this.warmFrames -= 1;
    const on = this.warmFrames > 0;
    // The marks and the flecks too, a long way under the street.
    if (on) {
      const v = this.view;
      v.spark(0, -500, 0, 0xffffff, 0.01, 0.1);
      v.burst(0, -500, 0, 0.01, 0xffffff, 0.1);
      v.shard(0, -500, 0, 0, 0, 0, 0.01, 0.01, 0.01, 0xffffff, 1, 0.1, 0);
    }
    if (on) this.cues.put(0, 0, -500, 0, 0.01, this.cueColor.set(0xffffff), 1, MARK.FLARE);
    else this.cues.off(0);
    this.cues.flush();
    for (const a of [this.arcs[0].mesh, this.cloaks[0].mesh, this.shots[0].m, this.shots[0].streak]) {
      a.visible = on;
      a.scale.setScalar(on ? 1e-4 : 1);
    }
    this.dashLines[0].group.visible = on;
    this.dashLines[0].group.scale.setScalar(on ? 1e-4 : 1);
    const me = this.view.players.values().next().value;
    if (me) {
      if (on) this.fillGhost(me.climber, this.ghosts[0], CYAN);
      this.ghosts[0].group.visible = on;
    } else this.warmFrames = 2;
  }

  updateArcs(dt, real, pos) {
    const v = this.view;
    const f = this._f ??= new THREE.Vector3();
    const side = this._side ??= new THREE.Vector3();
    const up = this._up ??= new THREE.Vector3();
    const across = this._across ??= new THREE.Vector3();
    const bulge = this._bulge ??= new THREE.Vector3();
    const forward = this._forward ??= new THREE.Vector3();
    const normal = this._normal ??= new THREE.Vector3();
    const mat = this._mat ??= new THREE.Matrix4();
    for (const sl of this.arcs) {
      if (!sl.mesh.visible) continue;
      // The sweep runs through a hit-stop and the fade waits for it, so the frozen frame
      // shows the whole blow with the burst on top of it.
      sl.t += sl.t < sl.sweep ? real : dt;
      const total = sl.sweep + sl.linger;
      if (sl.t >= total) {
        sl.mesh.visible = false;
        continue;
      }
      const a = v.players.get(sl.who);
      if (!a) { sl.mesh.visible = false; continue; }
      const isMe = sl.who === v.meId;
      const def = sl.def;
      const u = sl.mesh.material.uniforms;
      const mine = isMe ? 1 : 0.8;
      if (sl.onBlade) {
        // Where the blade went. A cut hangs where it was made while you step through it; a spin's goes along.
        const g = def.twin ? (isMe ? pos : a.group.position) : sl.g;
        sl.mesh.position.set(sl.from.x + g.x - sl.g.x, sl.from.y + g.y - sl.g.y, sl.from.z + g.z - sl.g.z);
        sl.mesh.quaternion.identity();
        sl.mesh.scale.setScalar(1);
        u.p.value = Math.min(1.05, (sl.t / sl.sweep) * 1.05);
        const after = (sl.t - sl.sweep) / sl.linger;
        u.fade.value = (after > 0 ? (1 - after) ** 1.3 : 1) * (def.alpha ?? 1) * mine;
        continue;
      }
      // An arc is struck once: it doesn't swing round with the camera after it's started.
      if (sl.f.lengthSq() < 0.5) {
        if (isMe) sl.f.set(v.camDir.x, v.camDir.y * 0.6, v.camDir.z);
        else sl.f.set(Math.sin(a.climber.face ?? 0), 0, Math.cos(a.climber.face ?? 0));
        sl.f.normalize();
        const g = isMe ? pos : a.group.position;
        sl.g.set(g.x, g.y, g.z);
      }
      f.copy(sl.f);
      side.crossVectors(f, UP).normalize();
      up.crossVectors(side, f);
      const spin = def.spin ? sl.t * def.spin + sl.phase : 0;
      const roll = def.roll + spin;
      const c = Math.cos(roll);
      const r = Math.sin(roll);
      across.copy(side).multiplyScalar(c).addScaledVector(up, r);
      bulge.copy(up).multiplyScalar(c).addScaledVector(side, -r);
      forward.copy(bulge).multiplyScalar(0.72).addScaledVector(f, def.twin ? 0.2 : 0.7).normalize();
      normal.crossVectors(forward, across);
      mat.makeBasis(across, normal, forward);
      sl.mesh.quaternion.setFromRotationMatrix(mat);
      // A cut hangs where it was made while you step through it. Only the corkscrew travels.
      const g = isMe ? pos : a.group.position;
      const gx = def.twin ? g.x : sl.g.x;
      const gy = def.twin ? g.y : sl.g.y;
      const gz = def.twin ? g.z : sl.g.z;
      // A blow is a stroke in the world, so right against the lens it would be the whole picture.
      // Whoever's it is, and whichever way they're facing, it stays a mark on the screen.
      const cam = v.camera.position;
      const seen = Math.hypot(gx + f.x * 2.2 - cam.x, gy + CONFIG.player.chest - cam.y, gz + f.z * 2.2 - cam.z);
      const size = def.size * Math.max(0.22, Math.min(1, seen / (def.size * 5.2)));
      const push = def.twin ? -0.2 : 0.9;
      const reach = def.twin ? 0 : 1.75 * size;
      sl.mesh.position.set(gx + f.x * push - bulge.x * reach, gy + CONFIG.player.chest + def.lift + f.y * push - bulge.y * reach, gz + f.z * push - bulge.z * reach);
      sl.mesh.scale.set(size * def.dir, size, size);
      u.p.value = Math.min(1.05, (sl.t / sl.sweep) * 1.05);
      const after = (sl.t - sl.sweep) / sl.linger;
      u.fade.value = (after > 0 ? (1 - after) ** 1.3 : 1) * (def.alpha ?? 1) * mine;
    }
  }

  // The cloak as a sheet: flung round on a flick, held up stiff on a guard.
  updateCloaks(real, pos) {
    const v = this.view;
    for (const [id, a] of v.players) {
      const isMe = id === v.meId;
      const on = isMe ? this.localGuard.on : Boolean(a.data?.gd);
      a.climber.setGuard?.(on && !a.data?.downed);
      // Heard as it goes up: the canvas stiffening (audio.js).
      const up = (this.guardsUp ??= new Set()).has(id);
      if (on && !a.data?.downed && !up) audio.guardUp(id, isMe ? null : a.group.position);
      if (on && !a.data?.downed) this.guardsUp.add(id); else this.guardsUp.delete(id);
      const c = this.cloaks[a.data?.slot === 1 ? 1 : 0];
      if (c.who !== id && c.flickT >= 1 && c.guard <= 0.01 && !on) continue;
      c.who = id;
      c.guard += ((on ? 1 : 0) - c.guard) * Math.min(1, real * (on ? 20 : 9));
      c.flickT = Math.min(1, c.flickT + real / 0.3);
      const m = c.mesh;
      const flicking = c.flickT < 1;
      m.visible = (flicking || c.guard > 0.02) && !a.data?.downed;
      if (!m.visible) continue;
      const p = isMe ? pos : a.group.position;
      const face = a.climber.face ?? 0;
      const u = m.material.uniforms;
      const fox = foxOf(a.data?.slot);
      u.color.value.set(CLOAK_PAINT).lerp(this.cueColor.set(fox.base), 0.22);
      if (c.guard > 0.02 && c.guard >= (flicking ? 1 - c.flickT : 0)) {
        // Held up in front, stiff: it barely moves.
        m.position.set(p.x, p.y + 0.22, p.z);
        m.rotation.set(-0.06, face, 0);
        m.scale.set(1, 0.95 + c.guard * 0.05, 1);
        u.p.value = 1.05;
        u.fade.value = 0.94 * c.guard;
      } else {
        // Flung round from one side to the other, low, and gone in a moment.
        const q = c.flickT;
        m.position.set(p.x, p.y + 0.3, p.z);
        m.rotation.set(0.12, face - 0.9 + Math.min(1, q / 0.4) * 1.5, 0);
        m.scale.set(1.18, 0.62, 1.18);
        u.p.value = Math.min(1.05, q * 4);
        u.fade.value = q < 0.35 ? 1 : (1 - (q - 0.35) / 0.65) ** 1.4;
      }
    }
  }

  // Marks on the monsters and over a downed sibling. Written fresh each frame from what's true now.
  updateCues(real) {
    const v = this.view;
    const L = this.cues;
    const col = this.cueColor;
    const cam = v.camera.position;
    let n = 0;
    const put = (x, y, z, size, color, alpha, cell, roll = 0, dry = 0, hot = 1) => {
      if (n < L.n) L.put(n++, x, y, z, size, col.set(color), alpha, cell, roll, dry, hot);
    };
    const t = v.elapsed ?? 0;
    const live = this.liveCue ??= new Set();
    live.clear();
    const me = v.players.get(v.meId);
    const mePos = v.predPos ?? me?.group.position;
    for (const a of v.enemyView?.actors?.values() ?? []) {
      const d = a.data;
      if (!d) continue;
      live.add(d.id);
      let seen = this.cueSeen.get(d.id);
      if (!seen) { seen = { state: null, t: 0, glintT: 0, red: false }; this.cueSeen.set(d.id, seen); }
      if (seen.state !== d.state) { seen.state = d.state; seen.t = 0; seen.glinted = false; seen.redSaid = false; }
      else seen.t += real;
      const p = a.group.position;
      const r = d.kind === 'centipede' ? 1.25 : d.kind === 'flyer' ? 1.5 : 0.9;
      // Toward the lens, so a mark on the face sits in front of the body.
      const cx = cam.x - p.x; const cy = cam.y - p.y; const cz = cam.z - p.z;
      const cl = Math.hypot(cx, cy, cz) || 1;
      const fx = p.x + (cx / cl) * r * 0.85; const fy = p.y + (cy / cl) * r * 0.85 + 0.15; const fz = p.z + (cz / cl) * r * 0.85;
      // The two warnings. A glint at the moment it commits: the cloak can catch this one.
      const C = d.kind === 'drone' ? CONFIG.drone : CONFIG.crawler;
      const lockAt = (d.kind === 'crawler' || d.kind === 'drone') && d.state === 'wind' ? C.windup - C.aimLock : d.kind === 'flyer' && d.state === 'aim' ? CONFIG.flyer.aim * 0.6 : Infinity;
      if (!seen.glinted && seen.t >= lockAt) {
        seen.glinted = true;
        seen.warned = true; // until the blow is spent
        seen.glintT = 0.45;
        this.onCue?.('glint', p);
      }
      // While it shows, the monster's own pink wind-up dims (enemies.js reads glintK), so the
      // warning is the gold and nothing else.
      a.glintK = seen.glintT > 0 ? 1 : 0;
      if (seen.glintT > 0) {
        seen.glintT -= real;
        const k = 1 - seen.glintT / 0.45;
        const pop = k < 0.12 ? k / 0.12 : 1;
        const gy = fy + r * 0.75;
        put(fx, gy, fz, (0.6 + pop * 1.0) * (d.kind === 'flyer' ? 1.3 : 1), GLINT, 1, MARK.FLARE, 0.3, Math.max(0, k - 0.45) * 1.6, 1);
        put(fx, gy, fz, (0.35 + pop * 0.5), GLINT_CORE, 1, MARK.FLARE, 1.08, Math.max(0, k - 0.35) * 1.6, 1);
      }
      // Red ink bleeding out round it: this one is for the dash.
      const redOn = (d.kind === 'flyer' && d.state === 'wind') || (d.kind === 'centipede' && d.extra?.i === 0 && d.state === 'rear');
      seen.red = redOn;
      if (redOn) {
        if (!seen.redSaid) { seen.redSaid = true; this.onCue?.('red', p); }
        // Ink bleeding out round the head: dry brush laid along its rim, level with its middle, so
        // anything in front (your fox) is drawn over it and the head over its inner edge: a broken
        // red rim round the silhouette. A stain, not a sticker, thinner when it's on you.
        const k = Math.min(1, seen.t / 0.5);
        const rx = v.camRight?.x ?? 1; const rz = v.camRight?.z ?? 0;
        const near = mePos ? Math.hypot(p.x - mePos.x, p.y - mePos.y - 1, p.z - mePos.z) : 9;
        const thin = 0.65 + 0.35 * Math.min(1, Math.max(0, (near - 1.2) / 1.6));
        const bx = p.x; const by = p.y + 0.1; const bz = p.z;
        for (let i = 0; i < 7; i++) {
          const ang = i * 0.8976 + (a.phase ?? 0) * 6 + t * 0.35;
          const rad = r * (1.3 + 0.2 * k + 0.08 * Math.sin(t * 2.1 + i * 1.7));
          const ox = Math.cos(ang) * rad; const oy = Math.sin(ang) * rad;
          put(bx + rx * ox, by + oy, bz + rz * ox, r * (0.75 + 0.25 * k), RED_BLEED, 0.85 * thin, MARK.HAIR, ang + Math.PI / 2, 0.45 - 0.2 * k, 0.2);
        }
      }
      // Cracks across its mask, one for each deflect. Broken, they go white-gold.
      const cracks = d.ck ?? 0;
      for (let i = 0; i < cracks; i++) {
        const open = Boolean(d.op);
        const pulse = open ? 0.75 + 0.25 * Math.sin(t * 14) : 0.95;
        put(fx, fy + 0.05, fz, r * (open ? 1.9 : 1.55), open ? GLINT : 0xf2efe6, pulse, MARK.HAIR, [0.55, -0.85, 2.0][i] ?? i, 0.05, open ? 1 : 0.4);
      }
      // Dazed: a couple of curls going round its head.
      if (d.dz) {
        for (let i = 0; i < 2; i++) {
          const ang = t * 5 + i * Math.PI;
          put(p.x + Math.cos(ang) * r * 0.7, p.y + r * 0.8, p.z + Math.sin(ang) * r * 0.7, 0.55, 0xe8e2ee, 0.9, MARK.DUST, ang, 0.2, 0.6);
        }
      }
      // Slowed by a perfect dash: wrapped in a bubble of the dasher's paint.
      if (d.sl) {
        const fox = foxOf(d.sl - 1);
        const size = r * 2.6 + 1.6;
        put(p.x, p.y, p.z, size, fox.base, 0.72, MARK.RING, t * 0.5, 0.22 + 0.08 * Math.sin(t * 3), 0.5);
        put(p.x, p.y, p.z, size * 0.86, fox.base, 0.5, MARK.RING, -t * 0.35 + 1.3, 0.35, 0.3);
      }
    }
    for (const id of this.cueSeen.keys()) if (!live.has(id)) this.cueSeen.delete(id);
    // A downed sibling's lantern-spirit, rising out of them. Brighter when you're close enough.
    const at = this.spiritAt ??= new Map();
    at.clear();
    for (const [id, a] of v.players) {
      if (!a.data?.downed || !a.data.sp) { this.spirits.delete(id); continue; }
      const st = (this.spirits.get(id) ?? 0) + real;
      this.spirits.set(id, st);
      const k = Math.min(1, st / CK.spirit.rise);
      const fade = Math.min(1, Math.max(0, (CK.spirit.last - st) / 0.6)); // it settles back as it goes
      const p = a.group.position;
      const x = p.x; const z = p.z;
      const y = p.y + 0.6 + CK.spirit.height * (1 - (1 - k) * (1 - k)) + Math.sin(t * 2.4) * 0.08;
      at.set(id, { x, y, z });
      const near = id !== v.meId && mePos && Math.hypot(x - mePos.x, y - (mePos.y + 1), z - mePos.z) <= CK.spirit.reach;
      const fox = foxOf(a.data.slot);
      const size = (0.9 + 0.6 * k) * (near ? 1.3 + 0.08 * Math.sin(t * 9) : 1);
      // An ink ring under it, so it holds its own against a lit window behind.
      put(x, y, z, size * 1.15, 0x0a0812, 0.55 * fade, MARK.RING, -t * 0.3, 0.3, 0);
      put(x, y, z, size, fox.hot, fade, MARK.LAMP, t * 0.4, 0.05, 1);
      put(x, y, z, size * 0.45, 0xffe2b0, fade, MARK.FLARE, -t * 0.8, 0, 1);
    }
    for (let i = n; i < L.n; i++) L.off(i);
    L.flush();
  }

  updateShots(real, capY) {
    const v = this.view;
    for (const s of this.shots) {
      if (!s.m.visible) continue;
      if (s.stuck > 0) {
        s.stuck -= real;
        // A quiver as it bites, then it sits there, then it's gone.
        const k = Math.max(0, 1 - (SHOT.stick - s.stuck) / 0.2);
        s.m.rotation.x += Math.sin(s.stuck * 90) * k * 0.05;
        const out = s.stuck < 0.2 ? Math.max(0, s.stuck / 0.2) : 1;
        s.m.scale.setScalar(out);
        if (s.stuck <= 0) { s.m.visible = false; s.m.scale.setScalar(1); }
        continue;
      }
      s.t -= real;
      if (s.t <= 0) {
        s.m.visible = false;
        s.streak.visible = false;
        continue;
      }
      const step = s.speed * real;
      const wall = rayLevel(v.level, s.x, s.y, s.z, s.dx, s.dy, s.dz, step, capY);
      if (wall) {
        s.m.scale.setScalar(1);
        this.stick(s, wall.x, wall.y, wall.z);
        continue;
      }
      s.x += s.dx * step;
      s.y += s.dy * step;
      s.z += s.dz * step;
      s.flown += step;
      s.m.position.set(s.x, s.y, s.z);
      // It leaves the pouch the size it was in it, and grows to be seen at speed.
      s.m.scale.setScalar(Math.min(1, 0.2 + s.flown / 2.2));
      s.streak.position.copy(s.m.position);
      s.streak.scale.set(1, 1, Math.min(2.6 + 2.2 * s.k, s.flown));
      // A well-drawn bone leaves flecks of its color behind it, for a little way.
      s.trail -= real;
      if (s.k >= 0.5 && s.trail <= 0 && s.flown < 26) {
        s.trail = 0.05;
        v.spark(s.x, s.y, s.z, s.color, 0.55 + 0.5 * s.k, 0.14);
      }
    }
  }

  // An after-image is a figure laid in a few dry strokes of one color, not a ghost of glass.
  fillGhost(climber, g, color) {
    climber.fillGhost(g, color);
    g.mat.color.set(color);
    if (g.painted) return;
    g.painted = true;
    g.mat.customProgramCacheKey = () => 'dash-ghost';
    g.mat.onBeforeCompile = (sh) => {
      sh.uniforms.tMarks = { value: this.view.marks.tex };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', 'uniform sampler2D tMarks;\n#include <common>')
        .replace('#include <dithering_fragment>', 'vec4 hS=texture2D(tMarks,vec2(.5+fract(gl_FragCoord.y/360.)*.25,fract(gl_FragCoord.x/90.)*.24));if(hS.r<.26)discard;gl_FragColor.rgb*=.7+.9*hS.g;\n#include <dithering_fragment>');
    };
    g.mat.needsUpdate = true;
  }

  // Three after-images hang along the path of a dash.
  updateGhosts(real) {
    const v = this.view;
    for (const a of v.players.values()) {
      if (!a.ghostFor) continue;
      a.ghostT -= real;
      if (a.ghostT > 0) continue;
      a.ghostT = CONFIG.dodge.time / 4;
      a.ghostFor -= 1;
      const g = this.ghosts[this.ghostIdx];
      this.ghostIdx = (this.ghostIdx + 1) % this.ghosts.length;
      this.fillGhost(a.climber, g, foxOf(a.data?.slot).base);
      g.t = 0.24;
      g.group.visible = true;
    }
    for (const g of this.ghosts) {
      if (g.t <= 0) continue;
      g.t -= real;
      if (g.t <= 0) { g.group.visible = false; continue; }
      g.mat.opacity = (g.t / 0.24) * 0.62;
    }
    for (const L of this.dashLines) {
      if (L.t <= 0) continue;
      L.t -= real;
      if (L.t <= 0) { L.group.visible = false; continue; }
      const a = v.players.get(L.who);
      if (!a) continue;
      // Stretches with the dash, then lets go of its tail and fades.
      if (DASH_LINE - L.t < CONFIG.dodge.time) {
        const p = a.group.position;
        const along = (p.x - L.sx) * L.dx + (p.z - L.sz) * L.dz;
        L.group.position.set(L.sx + L.dx * along, p.y, L.sz + L.dz * along);
        L.group.scale.z = Math.max(0.01, along);
      }
      L.mat.uniforms.uA.value = Math.min(1, L.t / 0.2) * 0.8;
    }
  }
}
