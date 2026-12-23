// The last picture of the game: after the 3D climb, a flat painting of the two of them looking out
// over the clouds.
//
// There are two parts. First the last move of the game: one quick pan across the sky in the real
// world, a couple of seconds, coming down on the two of them. Then a hard cut, and the world is
// gone. What's left is film 5b: a plate, baked once at the cut, with the foxes
// drawn over it. It is redrawn twelve times a second, on twos, the way a drawing is, and what moves
// is what a hand would redraw. All of it comes from one score, below, read by the time since the
// cut, so both laptops watch the same painting. When the score ends it cuts to paper.
//
// Nothing here is rules, and nothing here runs before the win. By then the server has stopped
// everything that could hurt anyone (game.step skips enemies, shots and the Coil once over is set)
// and input is off, so nothing is taken away from anyone.
import { summitSeat, SEATED } from './climber.js';
import * as THREE from 'three';

const DRAWING = 1 / 12;

// The pan: when it runs, in seconds since the win, how far off the painting it starts, and where
// it comes to rest, which is close to the painting without being it, so the cut reads as a cut.
export const PAN = {
  from: 0.1,
  to: 2.7,
  cut: 2.8,
  lookAz: -1.2,
  lookUp: 0.3,
  fov: 8,
  endAz: 0.035,
  endUp: 0.015,
  endFov: 2,
};

// The frame. The moon hangs over the two of them, and they sit whole on the roof's edge: heads,
// backs, scarves and the boards under them, clear of the bars.
export const FRAME = {
  r: 4.6, // much further and the roof's centre post comes into frame
  high: 0.8,
  swing: 0.01, // round the seat, from straight opposite the moon
  lookAz: 0.26,
  lookUp: 0.24,
  fov: 60,
};
const MOON_AZ = Math.atan2(-300, -860);
// The sky keeps moving all through the climb: stars rise, things drift, the sea goes round. The plate
// doesn't take the sky as it happens to be at the win, or every win and each laptop would have a
// different picture, sometimes with a star on the moon. It's one composed frame, at this sky-clock.
// shipAt is where the distant ship is, out in the clear to the left of the tower.
export const PLATE = { clock: 5, turn: 0, shipAt: 4.46 };

const RABBIT = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let k = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  k = (k + Math.imul(k ^ (k >>> 7), 61 | k)) ^ k;
  return ((k ^ (k >>> 14)) >>> 0) / 4294967296;
};

// Slot 0 is Rook, on the left. Slot 1 is Kite. Ear 0 is the one on the left as we see them, so
// Rook's near ear is 1 and Kite's near ear is 0.
const ROOK = 0;
const KITE = 1;

// ---- the score. Every time is seconds from the cut. ----
export const FILM_LONG = 45.5;
// "Nothing moves": no drawing at all between these, so the picture is truly the same picture.
export const STILL = [36.5, 40.5];

// What happens to the rest of the game, in order. A line's words, voice and direction are in
// voice-lines.js. A line with a recording plays it. One without shows its caption for a reading
// time, and when a recording is added to assets/voice it plays with no change here.
// A line never starts over the one before it: if a take runs long the score waits for it, and
// everything after it moves along. wait does the same for a beat that isn't a line. To re-time
// the film, change the numbers. To drop the last exchange, delete en5,
// en6 and en7: the snow then falls in the quiet.
const CUES = [
  { at: 0, cue: 'cut' },
  { at: 3.4, line: 'en1' },
  { at: 8.6, line: 'en2' },
  { at: 11.7, line: 'en3' },
  { at: 18, line: 'enA' },
  { at: 19.9, cue: 'duck' }, // the music gets out of the way of it, for a moment
  { at: 20.5, cue: 'bell', wait: true },
  { at: 26.5, line: 'en4' },
  { at: 30, line: 'en5' },
  { at: 33.2, line: 'en6' },
  { at: 34.8, cue: 'hush' }, // the music is gone by the end of her answer's question
  { at: 34.8, line: 'en7' },
  { at: 35, cue: 'bed' }, // and the air goes with it, so the silence is one
  { at: STILL[0], cue: 'silence', wait: true },
  { at: STILL[1], cue: 'thread' }, // one thread of wind comes back with the fleck
  { at: FILM_LONG, cue: 'end' },
];

// Who, which ear, how hard back, how far out. These four and nothing else: the first time anything
// flicks is the bell, and the last says they're alive.
const TWITCHES = [
  [20.62, ROOK, 1, 0.46, 0.12], // the bell: both at once
  [20.62, KITE, 0, 0.46, 0.12],
  [41.16, ROOK, 1, 0.44, 0.1], // the fleck
  [45.04, ROOK, 1, 0.4, 0.1], // and once more
];

// Wind, as it arrives: it reaches Rook first, since it blows left to right across the frame.
// [when, how long, how strong]. Very little, and none in the silence.
const GUSTS = [
  [9.4, 3, 0.14],
  [29.4, 5.4, 0.3], // what brings the veil
  [42, 3.2, 0.2],
];
const GUST_REACHES_KITE = 0.45;
const WIND_REST = 0.26;

// A breath in six held drawings, hers a little quicker than his, so they drift in and out of step.
const BREATH = [0, 0.32, 0.8, 1, 0.62, 0.2];
const BREATH_HOLD = [0.82, 0.71];

// Her arm, in this film only, drawn by hand: the rig has no elbow, and from behind a real arm on a
// navy back can't be seen at all. So it's a layer, held on its keys and kept close to her: the elbow
// up beside her head, the forearm behind it, a pale hand at the knot, then short and heavy going down.
// [from when, elbow x y z, hand x y z], on her body, where -x is out to the right as we see her.
const KITE_ARM = [
  [14.5, -0.4, 0.2, -0.08, -0.42, 0.3, -0.16], // up, close to her side
  [14.76, -0.46, 0.5, -0.12, -0.3, 0.56, -0.24],
  [15, -0.47, 0.6, -0.14, -0.06, 0.45, -0.27], // the elbow up by her head, the hand at the knot
  [15.5, -0.47, 0.62, -0.14, 0.01, 0.47, -0.27],
  [16, -0.48, 0.6, -0.14, -0.07, 0.44, -0.27],
  [16.4, -0.47, 0.62, -0.14, 0, 0.46, -0.27],
  [16.72, -0.49, 0.59, -0.14, -0.13, 0.48, -0.27], // it gives
  [17.06, -0.42, 0.28, -0.1, -0.4, 0.42, -0.2],
  [17.42, -0.44, 0.08, -0.06, -0.6, -0.1, -0.12], // the arm short and heavy, going down
  [17.74, -0.45, 0.02, -0.05, -0.6, -0.2, -0.2], // on the boards
  [19.5, -0.42, 0.06, -0.05, -0.54, -0.12, -0.16], // it stays there. Her hand comes away slowly
  [19.92, -0.36, 0.14, -0.04, -0.42, -0.02, -0.1],
];
const ARM_FROM = KITE_ARM[0][0];
const ARM_TO = 20.1;
// Her body and head meanwhile: [from when, leaning back, leaning out, head down, head turned away].
const KITE_BODY = [
  [0, 0, 0, 0, 0],
  [14.8, 0, 0, 0.14, 0],
  [17.06, -0.02, -0.03, 0.08, 0.12],
  [17.42, -0.03, -0.07, 0.14, 0.32],
  [19.5, -0.01, -0.03, 0.08, 0.14],
  [20.1, 0, 0, 0, 0],
];
const UNTIED = 16.72;
const SET_DOWN = 17.74;

// His head: [from when, turned toward her, down]. To what she set down, and back, a little lower
// than it was. Then the snow lifts it.
const ROOK_HEAD = [
  [0, 0, 0],
  [23.5, 0.36, 0.06],
  [23.9, 0.82, 0.26],
  [26.4, 0.4, 0.2],
  [26.85, 0.06, 0.15],
  [41.7, 0.04, 0.03],
  [42.4, 0.02, -0.1],
  [43.1, 0, -0.2],
];
// One small touch. He hitches over, in two goes, until their shoulders meet. She gives a little.
const TOUCH = [
  { at: 24.95, who: ROOK, by: 0.17 },
  { at: 25.6, who: ROOK, by: 0.15 },
  { at: 26.1, who: KITE, by: 0.12 },
];
const LEAN_IN_AT = 26.3;

// The moon's veil: nothing, then coming across, and it keeps coming.
const VEIL_FROM = 29;
const VEIL_FULL = 49;

const keyAt = (keys, f) => {
  let k = keys[0];
  for (const c of keys) {
    if (c[0] > f) break;
    k = c;
  }
  return k;
};

// The picture's places, on the boards (metres across from the two seats' middle, and along the roof
// away from the edge). Worn in, in a row, by people who sat here. He says nobody got this far.
// Only so much of the boards is in the frame. The third is hers, out past her right hand.
const HOLLOWS = [[-1.3, 0.2, 1.05], [-1.78, 0.34, 0.9], [1.14, 0.05, 1], [1.72, 0.26, 0.92], [2.18, 0.08, 1.08], [-2.3, 0.12, 0.84]];
const BONE_HOLLOW = 2;
const SEAMS = [-3, -2.55, -2.05, -1.6, -1.05, 1.34, 1.9, 2.45];
// The one gap in the cloud, far below: how far left of Rook in the frame, how high, half its size.
const GAP = { left: 0.165, y: 0.295, w: 0.078, h: 0.04 };

// The lights in the gap. They spill from one street, most of them outward, each one its own dot, and
// a few start up: out over the lip of the cloud, where they can be found. x and y are in the gap's
// half sizes, and vx and vy too, per second.
const LIGHTS = (() => {
  const rnd = RABBIT(53);
  const out = [];
  const N = 26;
  for (let i = 0; i < N; i++) {
    const up = i % 7 === 2;
    const x = up ? -0.34 + rnd() * 0.5 : -0.7 + 1.4 * ((i * 0.618) % 1);
    const y = up ? 0.05 + rnd() * 0.3 : -0.5 + rnd() * 0.7;
    out.push({
      at: 20.9 + 7.5 * (i / N) ** 1.6 + rnd() * 0.25,
      up,
      x,
      y,
      vx: up ? 0.012 * (rnd() - 0.4) : (x + 0.1) * 0.03 + (rnd() - 0.5) * 0.02,
      vy: up ? 0.13 + rnd() * 0.05 : (rnd() - 0.45) * 0.012,
      r: up ? 0.0078 + rnd() * 0.0014 : 0.0056 + rnd() * 0.0022,
      ph: rnd() * 6.28,
    });
  }
  return out;
})();

// A few roofs in the dark, in the gap's half sizes: x, y, half wide, turn.
const ROOFS = (() => {
  const rnd = RABBIT(29);
  const out = [];
  for (let i = 0; i < 14; i++) out.push([-0.62 + 1.24 * ((i * 0.618) % 1) + (rnd() - 0.5) * 0.08, -0.5 + rnd() * 0.85, 0.008 + rnd() * 0.012, (rnd() - 0.5) * 0.5]);
  return out;
})();

// The snow, and it isn't much. It comes from under the veil, over the two of them. x and y are where
// it starts in the frame, 0 to 1 from the top left, as a share of the way from the moon.
const FLAKES = (() => {
  const rnd = RABBIT(71);
  const out = [];
  const N = 24;
  for (let i = 0; i < N; i++) {
    out.push({
      at: 41.5 + 4 * (i / N) ** 0.8,
      x: -0.26 + ((i * 0.618 + rnd() * 0.2) % 1) * 0.52,
      y: 0.11 + rnd() * 0.08,
      fall: 0.095 + rnd() * 0.065,
      drift: 0.006 + rnd() * 0.012,
      sway: 0.002 + rnd() * 0.004,
      r: 0.0125 + rnd() * 0.009,
      ph: rnd() * 6.28,
      land: 0.84 + rnd() * 0.08,
    });
  }
  return out;
})();
// The first one: [from, where it starts over his ear, in the frame's height]. It's the only thing
// in the picture that moves, and it has to be seen.
const FLECK = { from: STILL[1], lands: 41.1, high: 0.19, r: 0.0105 };
// White on them, along the tops of the shoulders and the hood, never the collar. It builds.
// [when, who, 0 on the body or 1 on the head, x, y, z, half wide, half high, turn].
const SETTLE = [
  [42.5, ROOK, 0, 0.34, 0.3, -0.04, 0.026, 0.008, 0.92],
  [42.85, KITE, 0, -0.4, 0.3, -0.04, 0.028, 0.008, -0.78],
  [43.15, ROOK, 1, 0.07, 0.27, 0.02, 0.028, 0.009, 0.24],
  [43.5, KITE, 1, -0.07, 0.27, 0.02, 0.028, 0.009, -0.24],
  [43.75, ROOK, 0, 0.33, 0.32, -0.05, 0.042, 0.0095, 0.92],
  [44.05, KITE, 0, -0.38, 0.32, -0.05, 0.052, 0.0095, -0.78],
  [44.4, ROOK, 1, 0.02, 0.29, 0.02, 0.056, 0.011, 0.06],
  [44.7, KITE, 1, -0.01, 0.29, 0.02, 0.056, 0.011, -0.04],
  [44.9, ROOK, 0, 0.32, 0.34, -0.06, 0.058, 0.011, 0.92],
  [45.15, KITE, 0, -0.36, 0.34, -0.06, 0.076, 0.011, -0.78],
];
// Every dab there can be in one drawing, with a little room.
const MARKS_MAX = ROOFS.length + SEAMS.length + HOLLOWS.length * 2 + LIGHTS.length * 2 + FLAKES.length * 2 + SETTLE.length * 2 + 40;

const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

// The plate, as one fullscreen draw. Two pictures of the same frame: everything, and only the dome
// and the sea of cloud. The second is what drifts, by so little that it is only seen by looking
// away and back. Whatever differs between them stands in front (towers, islands, far lights) and is
// laid back on where it was, so nothing drags it. Depth goes on with it, so the foxes' legs still
// go behind the boards and the ink line finds the same edges.
//
// The drift sways instead of running on, so no stroke ever leaves its place or has to be crossfaded,
// and it is read off a clock that steps four times a second: uT moves like a hand, not like video.
const PLATE_FRAGMENT = `
  varying vec2 vUv;
  uniform sampler2D tNear,tFar,tDepth,tBrush;
  uniform vec2 uMoon;
  uniform float uAspect,uT,uSettle,uVeil;
  uniform vec4 uGap;
  void main(){
    vec2 p=vUv*vec2(uAspect,1.);
    // The sea, sideways, a little more the nearer it is, and not all at one rate.
    float ph=sin(p.x*2.1+1.3)*.9+sin(p.y*5.3+p.x*1.1)*.7;
    vec2 d=vec2((.0035+.0085*(1.-vUv.y))*sin(uT*.083+ph),.0012*sin(uT*.061+ph*1.7));
    // The strokes round the moon, turning a little, one way and then back.
    vec2 m=p-uMoon*vec2(uAspect,1.);
    float r=length(m);
    float turn=.034*sin(uT*.097+.6)*(1.-smoothstep(.2,.8,r)*.6);
    d=mix(d,vec2(-m.y,m.x)*turn,1.-smoothstep(.34,.72,r));
    d.x/=uAspect;
    // Wet paint settling, for the first moments after the cut.
    if(uSettle>.001)d+=(texture2D(tBrush,p*1.7).rg-.5)*.02*uSettle;
    vec3 far=texture2D(tFar,vUv+d).rgb;
    vec3 near=texture2D(tNear,vUv).rgb;
    vec3 back=texture2D(tFar,vUv).rgb;
    vec3 gap=abs(near-back)/(near+back+.03);
    float k=smoothstep(.012,.06,max(gap.r,max(gap.g,gap.b)));
    vec3 c=mix(far,near,k);
    // The one gap in the cloud, and the dark city under it. It goes on over the mix, so that nothing
    // that differs between the two pictures can take it away. The frame is the same on every win, and
    // the gap is where nothing stands in front of it.
    vec2 g=(vUv-uGap.xy)/uGap.zw;
    float gr=length(g);
    if(gr<2.2){
      float gt=texture2D(tBrush,p*vec2(.5,1.3)).g-.5;
      float e=gr+gt*.4;
      float lip=(1.-smoothstep(1.02,1.62,e))*smoothstep(.84,1.02,e);
      // The far side of the hole in its own shade, the near lip with the moon on it.
      c=mix(c,c*vec3(.56,.58,.76),lip*smoothstep(-.3,.45,g.y));
      c=mix(c,vec3(1.02,.97,.84),lip*smoothstep(.12,-.5,g.y)*.86);
      float stroke=smoothstep(.3,.72,texture2D(tBrush,p*vec2(.8,1.9)).g);
      vec3 city=mix(vec3(.014,.024,.058),vec3(.024,.044,.082),stroke);
      // Air over the city, thicker toward the edge of the hole.
      city=mix(city,vec3(.15,.19,.36),smoothstep(.42,1.,e)*.66);
      c=mix(c,city,1.-smoothstep(.82,1.04,e));
    }
    // The thin veil. It comes across the moon from the right, one long soft stroke after another,
    // over everything that far off, and it stays up around the moon. It's never so thick that the
    // moon can't be seen through it.
    if(uVeil>.001){
      vec2 mv=p-uMoon*vec2(uAspect,1.);
      float w=texture2D(tBrush,vec2(p.x*.11,p.y*.9)).g;
      float w2=texture2D(tBrush,vec2(p.x*.07+.31,p.y*.5+.17)).g;
      float reach=smoothstep(-.04,.3,mv.x-mix(.26,-.62,uVeil)+(w2-.5)*.5);
      float across=exp(-mv.x*mv.x/.075);
      float band=(mv.y+.012+(w2-.5)*.08)/.125;
      c=mix(c,vec3(.7,.71,.8),reach*across*exp(-band*band)*(.26+.34*smoothstep(.34,.68,w)));
    }
    gl_FragColor=vec4(c,1.);
    gl_FragDepth=texture2D(tDepth,vUv).r;
  }`;

// The layers that aren't the plate or a fox, in one draw: hollows in the boards, the bone, the lights
// in the gap, snow. Each is a torn dab, placed where it is on each drawing. A dab with a real place
// keeps its real depth, so a fox can stand in front of it. iPos: x, y, depth, turn. iSize: half
// width, half height, seed, how torn. iColor: r, g, b, a.
const MARKS_VERTEX = `
  attribute vec4 iPos,iSize,iColor;
  uniform float uAspect;
  varying vec2 vQ,vP;
  varying vec4 vColor;
  varying float vTorn;
  void main(){
    vQ=position.xy;
    vP=position.xy*.17+iSize.z;
    vColor=iColor;
    vTorn=iSize.w;
    float c=cos(iPos.w),s=sin(iPos.w);
    vec2 r=position.xy*iSize.xy;
    r=vec2(r.x*c-r.y*s,r.x*s+r.y*c);
    r.x/=uAspect;
    gl_Position=vec4(iPos.xy+r,iPos.z,1.);
  }`;
const MARKS_FRAGMENT = `
  varying vec2 vQ,vP;
  varying vec4 vColor;
  varying float vTorn;
  uniform sampler2D tBrush;
  void main(){
    float n=texture2D(tBrush,vP).g-.5;
    float e=1.-smoothstep(.62,.9,length(vQ)+n*vTorn);
    if(e<.02)discard;
    gl_FragColor=vec4(vColor.rgb,vColor.a*e);
  }`;

export class EndingPainting {
  constructor(view) {
    this.view = view;
    this.on = false;
    this.flat = false;
    this.left = 0;
    this.next = 0;
    this.f = 0; // the score's clock: seconds from the cut
    this.cue = 0;
    this.ended = false;
    this.onCue = null; // story.js: the lines, the bell, the paper
    this.speaking = null;
    this.foxes = [ROOK, KITE].map(() => this.seated());
    this.v = new THREE.Vector3();
    this.near = null; // the plate's two pictures exist only while it's up
    this.far = null;
    this.hidden = [];
    this.barsHeld = 0;
    this.plate = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthFunc: THREE.AlwaysDepth,
      fog: false,
      uniforms: {
        tNear: { value: null }, tFar: { value: null }, tDepth: { value: null }, tBrush: view.world.U.brush,
        uMoon: { value: new THREE.Vector2() }, uAspect: { value: 1 }, uT: { value: 0 }, uSettle: { value: 0 }, uVeil: { value: 0 }, uGap: { value: new THREE.Vector4() },
      },
      vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: PLATE_FRAGMENT,
    }));
    this.plate.frustumCulled = false;
    this.plate.renderOrder = -1000;
    this.plate.visible = false;
    this.compiled = false;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const layer = () => new THREE.InstancedBufferAttribute(new Float32Array(MARKS_MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.iPos = layer();
    this.iSize = layer();
    this.iColor = layer();
    geo.setAttribute('iPos', this.iPos);
    geo.setAttribute('iSize', this.iSize);
    geo.setAttribute('iColor', this.iColor);
    geo.instanceCount = 0;
    this.marks = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: { tBrush: view.world.U.brush, uAspect: { value: 1 } },
      vertexShader: MARKS_VERTEX,
      fragmentShader: MARKS_FRAGMENT,
    }));
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 1000;
    this.marks.visible = false;
    this.n = 0;
  }

  // How the two sit before the score says anything.
  seated() {
    return {
      fresh: true, breath: 0, wind: WIND_REST, lift: 0, lean: 0, sway: 0, headRoll: 0, gaze: 0, pitch: 0, slide: 0,
      armLen: 1, rate: SEATED.rate,
      kick: [{ a: 0, z: 0 }, { a: 0, z: 0 }], back: [0, 0], out: [0, 0],
    };
  }

  // Before the climb, like every other shader: see test/shaders.mjs.
  compile() {
    this.compiled = true;
    const r = this.view.renderer;
    const was = r.getRenderTarget();
    const holder = new THREE.Scene();
    this.plate.visible = true;
    this.marks.visible = true;
    holder.add(this.plate, this.marks);
    r.setRenderTarget(this.view.composer.renderTarget1);
    r.compile(holder, this.view.camera);
    r.setRenderTarget(was);
    this.plate.visible = false;
    this.marks.visible = false;
    this.view.scene.add(this.plate, this.marks);
  }

  // Once a frame, first thing. Is there a new picture this frame, or is the last one held? The pan
  // is the real game, so it's drawn every frame. From the cut on, only on the drawings, and in the
  // silence not at all. Once the paper is up there is nothing under it to draw.
  tick(over, real) {
    if (!this.compiled) this.compile();
    if (over !== 'win') {
      if (this.on) this.reset();
      return true;
    }
    if (!this.on) {
      this.on = true;
      this.left = 0;
      this.view.openSky(0.4); // a laptop that joined after the Coil died hasn't seen the sky open
    }
    this.left -= real;
    let fresh = this.left <= 0;
    if (fresh) this.left = this.left < -DRAWING ? DRAWING : this.left + DRAWING;
    if (this.ended) return false;
    const T = this.view.endT;
    if (T >= PAN.cut) this.run(real);
    if (this.ended) return false;
    const f = this.f;
    if (f >= STILL[0] && f < STILL[1]) fresh = false;
    this.flick(f);
    if (fresh) this.score(f);
    this.foxes[ROOK].fresh = fresh;
    this.foxes[KITE].fresh = fresh;
    if (T < PAN.cut) return true;
    if (!this.flat) {
      this.flat = true;
      return true; // the cut itself is a drawing, however the clock fell
    }
    return fresh;
  }

  // The score's clock. It runs on real time, except that it doesn't run past a line that has to
  // wait for the one before it to finish. Only the hold changes: the painting doesn't mind.
  run(real) {
    const to = this.f + real;
    while (this.cue < CUES.length) {
      const c = CUES[this.cue];
      if (c.at > to) break;
      if ((c.line || c.wait) && this.speaking?.()) {
        this.f = c.at;
        return;
      }
      this.cue += 1;
      this.onCue?.(c);
      if (c.cue === 'end') {
        this.ended = true;
        this.flat = true;
        return;
      }
    }
    this.f = to;
  }

  // How long the film can run from the win, with these takes: the score waits for a line that runs
  // long, and everything after it moves along. A little over, for a laptop that fell behind.
  secondsLong(lengthOf) {
    const LINE_GAP = 0.32; // voice.js
    let late = 0;
    let free = 0;
    for (const c of CUES) {
      const at = Math.max(c.at + late, c.line || c.wait ? free : 0);
      late = at - c.at;
      if (c.line) free = at + lengthOf(c.line) + LINE_GAP;
    }
    return PAN.cut + FILM_LONG + late + 2.5;
  }

  // Someone chose Skip. This is all it does: the score stops here, and story.js puts the paper up.
  skip() {
    if (this.ended) return;
    this.ended = true;
    this.flat = true;
    this.f = FILM_LONG;
    this.cue = CUES.length;
    this.onCue?.({ at: FILM_LONG, cue: 'end', skipped: true });
  }

  // For looking at a beat without sitting through what's before it.
  seek(f) {
    this.f = f;
    this.cue = 0;
    while (this.cue < CUES.length && CUES[this.cue].at <= f) this.cue += 1;
    this.next = 0;
    while (this.next < TWITCHES.length && TWITCHES[this.next][0] <= f) this.next += 1;
    this.ended = false;
  }

  // Play again: the world comes back as it was, and nothing of the plate stays behind.
  reset() {
    this.on = false;
    this.flat = false;
    this.ended = false;
    this.next = 0;
    this.f = 0;
    this.cue = 0;
    this.onCue = null;
    this.speaking = null;
    this.foxes = [ROOK, KITE].map(() => this.seated());
    this.plate.visible = false;
    this.marks.visible = false;
    this.marks.geometry.instanceCount = 0;
    this.near?.dispose();
    this.far?.dispose();
    this.near?.depthTexture?.dispose();
    this.far?.depthTexture?.dispose();
    this.near = null;
    this.far = null;
    const u = this.plate.material.uniforms;
    u.tNear.value = null;
    u.tFar.value = null;
    u.tDepth.value = null;
    u.uVeil.value = 0;
    u.uSettle.value = 0;
    u.uT.value = 0;
  }

  // Around the composer's render. Until the cut it does nothing. From the cut on, the only things
  // in the scene are the plate and the foxes, and visibility is put back straight after, since
  // plenty of what's hidden sets its own every frame. Lights stay, or the foxes' shaders change.
  beginDrawing() {
    if (!this.flat) return;
    const size = this.view.composer.renderTarget1;
    if (!this.near || this.near.width !== size.width || this.near.height !== size.height) this.bake();
    const foxes = this.foxGroups();
    this.plate.visible = true;
    this.marks.visible = true;
    this.hidden.length = 0;
    for (const o of this.view.scene.children) {
      if (!o.visible || o.isLight || o === this.plate || o === this.marks || foxes.includes(o)) continue;
      o.visible = false;
      this.hidden.push(o);
    }
    const f = this.f;
    const u = this.plate.material.uniforms;
    // The hand's clock doesn't count the silence.
    u.uT.value = Math.floor((f < STILL[0] ? f : f < STILL[1] ? STILL[0] : f - (STILL[1] - STILL[0])) * 4) / 4;
    // On threes: paint settling, the moon's veil.
    const threes = Math.floor(f * 4) / 4;
    u.uSettle.value = (1 - smooth(0, 3.4, threes)) ** 2;
    const held = Math.min(threes, STILL[0]) + Math.max(0, threes - STILL[1]);
    u.uVeil.value = Math.min(1, Math.max(0, (held - VEIL_FROM) / (VEIL_FULL - VEIL_FROM)));
    this.placeMarks(f);
    // The bars stop where they are, or the frame of the painting creeps.
    this.view.cinema.u.uBars.value = this.barsHeld;
  }

  endDrawing() {
    if (!this.flat) return;
    this.plate.visible = false;
    this.marks.visible = false;
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
  }

  foxGroups() {
    const out = [];
    for (const actor of this.view.players.values()) out.push(actor.group);
    return out;
  }

  climberOf(slot) {
    for (const actor of this.view.players.values()) if ((actor.data?.slot ?? 0) === slot) return actor.climber;
    return null;
  }

  // Happens at the cut, which is the one moment a slow frame can't be seen, and again if the window
  // changes shape. Nothing that flies or falls goes in. It wouldn't be there to fall any more.
  bake() {
    const { renderer: r, scene, camera, composer, world, marks, shardMesh } = this.view;
    const size = composer.renderTarget1;
    this.near?.dispose();
    this.far?.dispose();
    const target = () => new THREE.WebGLRenderTarget(size.width, size.height, { type: size.texture.type, samples: size.samples, depthTexture: new THREE.DepthTexture(size.width, size.height) });
    this.near = target();
    this.far = target();
    const was = r.getRenderTarget();
    const hide = (o) => { if (o.visible) { o.visible = false; off.push(o); } };
    const off = [];
    // The same sky every time. See PLATE.
    const U = world.U;
    const nowClock = U.time.value;
    const nowTurn = U.seaTurn.value;
    U.time.value = PLATE.clock;
    U.seaTurn.value = PLATE.turn;
    world.ship.rotation.y = PLATE.shipAt; // world.update puts it back
    world.passing.forEach(hide);
    this.foxGroups().forEach(hide);
    hide(marks.world.mesh);
    hide(marks.over.mesh);
    hide(shardMesh);
    r.setRenderTarget(this.near);
    r.clear();
    r.render(scene, camera);
    // Now only what drifts: the dome and the sea of cloud.
    for (const o of scene.children) if (!o.isLight && o !== world.group && o !== this.view.sky) hide(o);
    for (const o of world.group.children) if (!o.isLight && !world.clouds.includes(o)) hide(o);
    r.setRenderTarget(this.far);
    r.clear();
    r.render(scene, camera);
    r.setRenderTarget(was);
    U.time.value = nowClock;
    U.seaTurn.value = nowTurn;
    for (const o of off) o.visible = true;
    const u = this.plate.material.uniforms;
    u.tNear.value = this.near.texture;
    u.tFar.value = this.far.texture;
    u.tDepth.value = this.near.depthTexture;
    u.uAspect.value = camera.aspect;
    const moon = this.v.copy(world.U.moonDir.value).multiplyScalar(1000).add(camera.position).project(camera);
    u.uMoon.value.set(moon.x * 0.5 + 0.5, moon.y * 0.5 + 0.5);
    const seat = summitSeat(ROOK);
    const rook = this.v.set(seat.x, seat.y, seat.z).project(camera).x * 0.5 + 0.5;
    u.uGap.value.set(rook - (GAP.left * (16 / 9)) / camera.aspect, GAP.y, (GAP.w * (16 / 9)) / camera.aspect, GAP.h);
    this.marks.material.uniforms.uAspect.value = camera.aspect;
    this.barsHeld = this.view.cinema.bars;
  }

  // The ear flicks go in when they fall due, and are drawn on the next drawing.
  flick(f) {
    for (; this.next < TWITCHES.length && TWITCHES[this.next][0] <= f; this.next++) {
      const [, who, ear, a, z] = TWITCHES[this.next];
      const k = this.foxes[who].kick[ear];
      k.a += a;
      k.z += z;
    }
  }

  // One drawing. Everything else is worked out from f alone.
  score(f) {
    const after = f - LEAN_IN_AT;
    for (let who = 0; who < 2; who++) {
      const F = this.foxes[who];
      F.breath = BREATH[Math.floor(f / BREATH_HOLD[who] + who * 2) % BREATH.length];
      // The wind.
      const g = this.gust(f - (who ? GUST_REACHES_KITE : 0));
      F.wind = WIND_REST + g * 0.8;
      F.lift = g * 4.4;
      F.out[0] = g * 0.1;
      F.out[1] = g * 0.1;
      F.back[0] = g * 0.1;
      F.back[1] = g * 0.1;
      // The touch.
      let slide = 0;
      for (const m of TOUCH) if (m.who === who && f >= m.at) slide += m.by;
      F.slide = (who ? -1 : 1) * slide;
      F.lean = smooth(0, 1.6, after) * (who ? 0.03 : 0.05);
      F.headRoll = smooth(0, 1.2, after - (who ? 0.4 : 1.1)) * (who ? 0.1 : 0.06);
    }
    // Her body and his head are drawn from their keys. While the arm is a layer the real one hides.
    const K = this.foxes[KITE];
    const [, sway, out, down, away] = keyAt(KITE_BODY, f);
    K.armLen = f >= ARM_FROM && f < ARM_TO ? 0.02 : 1;
    K.sway = sway;
    K.lean += out;
    K.pitch = down;
    K.gaze = away;
    K.rate = f > 14.4 && f < 20.4 ? 13 : SEATED.rate;
    const R = this.foxes[ROOK];
    const [, gaze, pitch] = keyAt(ROOK_HEAD, f);
    R.gaze = -gaze; // toward her: positive turns a seated fox outward
    R.pitch = pitch;
    // His near ear goes flat as he looks, and comes up once he's there.
    const flat = smooth(23.8, 24.1, f) * (1 - smooth(25.7, 26.3, f));
    R.back[1] += flat * 0.5;
    R.back[0] += flat * 0.2;
  }

  gust(f) {
    let g = 0;
    for (const [at, long, k] of GUSTS) {
      if (at > f) break;
      const q = (f - at) / long;
      if (q < 1) g = Math.max(g, k * Math.min(1, q * 3.2) * (1 - smooth(0.45, 1, q)));
    }
    return g;
  }

  // ---- the dabs ----
  // A place in the world, brought a little toward the lens so it isn't lost in the boards it's on.
  project(toward = 0) {
    const cam = this.view.camera;
    const v = this.v;
    if (toward) {
      const c = cam.position;
      const dx = c.x - v.x; const dy = c.y - v.y; const dz = c.z - v.z;
      const d = Math.hypot(dx, dy, dz) || 1;
      v.x += (dx / d) * toward; v.y += (dy / d) * toward; v.z += (dz / d) * toward;
    }
    return v.project(cam);
  }

  // One long stroke between two places in the frame.
  limb(ax, ay, bx, by, wide, seed, r, g, b, a) {
    const aspect = this.marks.material.uniforms.uAspect.value;
    const dx = (bx - ax) * aspect;
    const dy = by - ay;
    const half = Math.hypot(dx, dy) / 2 / 0.76 + wide * 0.4;
    this.dab((ax + bx) / 2, (ay + by) / 2, -1, half, wide, Math.atan2(dy, dx), seed, 0.22, r, g, b, a);
  }

  dab(x, y, z, w, h, turn, seed, torn, r, g, b, a) {
    const i = this.n++;
    const P = this.iPos.array; const S = this.iSize.array; const C = this.iColor.array;
    const j = i * 4;
    P[j] = x; P[j + 1] = y; P[j + 2] = z; P[j + 3] = turn;
    S[j] = w; S[j + 1] = h; S[j + 2] = seed; S[j + 3] = torn;
    C[j] = r; C[j + 1] = g; C[j + 2] = b; C[j + 3] = a;
  }

  placeMarks(f) {
    this.n = 0;
    const v = this.v;
    const seat = summitSeat(ROOK);
    const u = this.plate.material.uniforms;
    const rook = this.climberOf(ROOK);
    const kite = this.climberOf(KITE);
    rook?.root?.updateMatrixWorld(true);
    kite?.root?.updateMatrixWorld(true);

    // The seams of the boards, or it could be water.
    for (let i = 0; i < SEAMS.length; i++) {
      const x = SEAMS[i];
      v.set(x, seat.y + 0.01, seat.z - 0.1);
      this.project();
      const ax = v.x; const ay = v.y;
      v.set(x, seat.y + 0.01, seat.z + 2.4);
      this.project();
      this.limb(ax, ay, v.x, v.y, 0.0062, 0.1 + i * 0.13, 0.015, 0.024, 0.09, 0.6);
    }

    // The hollows. Nobody got this far, he says. Worn in, with the moon on the lower lip.
    for (let i = 0; i < HOLLOWS.length; i++) {
      const [x, along, size] = HOLLOWS[i];
      v.set(x, seat.y + 0.01, seat.z + along);
      this.project(0.3);
      const turn = 0.04 * x;
      this.dab(v.x, v.y - 0.024 * size, v.z, 0.118 * size, 0.03 * size, turn, i * 0.37, 0.34, 0.78, 0.82, 0.98, 1);
      this.dab(v.x, v.y, v.z, 0.116 * size, 0.037 * size, turn, i * 0.37, 0.34, 0.016, 0.024, 0.095, 0.96);
    }

    // The lights: from just after the bell, each its own dot, moved on threes. The hand's clock
    // doesn't count the silence. The ones going up get a dark edge, to be seen on the white.
    const g = u.uGap.value;
    const held = Math.floor((f < STILL[0] ? f : f < STILL[1] ? STILL[0] : f - (STILL[1] - STILL[0])) * 8) / 8;
    for (let i = 0; i < LIGHTS.length; i++) {
      const L = LIGHTS[i];
      if (held < L.at) continue;
      const age = held - L.at;
      const lx = (g.x + (L.x + L.vx * age) * g.z) * 2 - 1;
      const ly = (g.y + (L.y + L.vy * age) * g.w) * 2 - 1;
      const flick = 0.82 + 0.18 * Math.sin(Math.floor(held * 3) * 2.4 + L.ph);
      if (L.up) this.dab(lx, ly, -1, L.r * 1.5, L.r * 1.5, 0, L.ph, 0.3, 0.1, 0.05, 0.14, 0.62);
      this.dab(lx, ly, -1, L.r, L.r, 0, L.ph, 0.3, 1.5 * flick, 0.66 * flick, 0.2 * flick, 1);
    }

    // The dark city's roofs, just enough to be somewhere and not a hole.
    for (let i = 0; i < ROOFS.length; i++) {
      const [x, y, w, turn] = ROOFS[i];
      this.dab((g.x + x * g.z) * 2 - 1, (g.y + y * g.w) * 2 - 1, -1, w, 0.0034, turn, i * 0.21, 0.2, 0.06, 0.1, 0.18, 0.9);
    }

    // The bone: in her knot, then her hand, then in the hollow, and it stays.
    if (kite?.body) {
      let handX = 0; let handY = 0;
      if (f >= ARM_FROM && f < ARM_TO) {
        const [, ex, ey, ez, hx, hy, hz] = keyAt(KITE_ARM, f);
        kite.body.localToWorld(v.set(-0.25, 0.42, -0.04));
        this.project();
        const ax = v.x; const ay = v.y;
        kite.body.localToWorld(v.set(ex, ey, ez));
        this.project();
        const bx = v.x; const by = v.y;
        kite.body.localToWorld(v.set(hx, hy, hz));
        this.project();
        handX = v.x; handY = v.y;
        if (f >= SET_DOWN && f < KITE_ARM[KITE_ARM.length - 2][0]) {
          // Her hand is on it.
          v.set(HOLLOWS[BONE_HOLLOW][0], seat.y + 0.01, seat.z + HOLLOWS[BONE_HOLLOW][1]);
          this.project();
          handX = v.x + 0.006; handY = v.y + 0.03;
        }
        // A sleeve in two strokes, the robe's own navy, over its own ink line, and a pale hand.
        this.limb(ax, ay, bx, by, 0.056, 0.3, 0.012, 0.012, 0.03, 1);
        this.limb(bx, by, handX, handY, 0.046, 0.5, 0.012, 0.012, 0.03, 1);
        this.limb(ax, ay, bx, by, 0.043, 0.3, 0.03, 0.04, 0.15, 1);
        this.limb(bx, by, handX, handY, 0.033, 0.5, 0.03, 0.04, 0.15, 1);
        // The light along the top of the sleeve, so it isn't lost on her navy hood.
        this.limb(ax, ay + 0.012, bx, by + 0.012, 0.012, 0.31, 0.09, 0.13, 0.42, 0.8);
        this.limb(bx, by + 0.008, (bx + handX) / 2, (by + handY) / 2 + 0.008, 0.01, 0.51, 0.09, 0.13, 0.42, 0.8);
        this.dab(handX, handY, -1, 0.033, 0.029, 0, 0.7, 0.26, 0.012, 0.012, 0.03, 1);
        this.dab(handX, handY, -1, 0.0265, 0.0225, 0, 0.7, 0.26, 0.86, 0.8, 0.7, 1);
      }
      if (f < UNTIED) {
        kite.body.localToWorld(v.set(0.03, 0.43, -0.25));
        this.project(0.02);
        this.dab(v.x, v.y, v.z, 0.0078, 0.0112, 0.5, 0.3, 0.3, 1, 0.96, 0.84, 1);
      } else if (f < SET_DOWN) {
        this.dab(handX, handY + 0.012, -1, 0.021, 0.0105, 0.4, 0.3, 0.25, 1, 0.97, 0.86, 1);
      } else {
        const [x, along] = HOLLOWS[BONE_HOLLOW];
        v.set(x, seat.y + 0.01, seat.z + along);
        this.project(0.32);
        // A small finger of it, with two ends, and a soft shadow on the side away from the moon.
        const c = Math.cos(0.16); const n = Math.sin(0.16);
        const L = 0.035 / this.marks.material.uniforms.uAspect.value;
        this.dab(v.x - 0.006, v.y - 0.008, v.z, 0.062, 0.024, 0.16, 0.31, 0.2, 0.012, 0.02, 0.09, 0.7);
        this.dab(v.x, v.y, v.z, 0.05, 0.0165, 0.16, 0.3, 0.14, 0.97, 0.93, 0.8, 1);
        this.dab(v.x - L * c, v.y - 0.035 * n, v.z, 0.019, 0.019, 0, 0.32, 0.14, 0.97, 0.93, 0.8, 1);
        this.dab(v.x + L * c, v.y + 0.035 * n, v.z, 0.0175, 0.0175, 0, 0.33, 0.14, 0.97, 0.93, 0.8, 1);
      }
    }

    // White on them. Put on, and then it stays, each with a little blue under it.
    for (const [at, who, onHead, x, y, z, w, h, turn] of SETTLE) {
      if (f < at) continue;
      const fox = who ? kite : rook;
      if (!fox?.body) continue;
      v.set(x, y, z);
      (onHead ? fox.head : fox.body).localToWorld(v);
      this.project(0.2);
      this.dab(v.x, v.y - h * 0.9, v.z, w, h, turn, at + 1, 0.4, 0.4, 0.48, 0.8, 0.7);
      this.dab(v.x, v.y, v.z, w, h, turn, at, 0.4, 1, 0.99, 0.97, 1);
    }

    // The fleck: down to his ear, and there it stays. On a white ear, it's a soft blue shadow that
    // shows it, not a line round it.
    if (f >= FLECK.from && rook?.earR) {
      rook.earR.localToWorld(v.set(-0.05, 0.2, -0.03));
      this.project(0.1);
      const fall = Math.floor(Math.min(1, (f - FLECK.from) / (FLECK.lands - FLECK.from)) * 8) / 8;
      const y = v.y + FLECK.high * 2 * (1 - fall);
      const x = v.x + (1 - fall) * 0.012;
      this.dab(x - 0.004, y - 0.0075, -1, FLECK.r * 1.7, FLECK.r * 1.4, 0.3, 0.9, 0.34, 0.16, 0.25, 0.66, 0.92);
      this.dab(x, y, -1, FLECK.r * 1.4, FLECK.r * 1.15, 0.3, 0.9, 0.34, 1, 1, 0.98, 1);
    }

    // The rest of the snow, moved on threes. It comes out of the veil and it isn't much. Each flake
    // has a blue shadow side, so it can be seen against the white of the clouds.
    const threes = Math.floor(f * 8) / 8;
    const moon = u.uMoon.value;
    for (let i = 0; i < FLAKES.length; i++) {
      const F = FLAKES[i];
      if (threes < F.at) continue;
      const age = threes - F.at;
      const y = Math.min(F.land, 1 - moon.y + F.y + F.fall * age);
      const x = moon.x + F.x + F.drift * age + Math.sin(age * 2.1 + F.ph) * F.sway;
      const r = F.r * Math.min(1, 0.45 + age * 1.5);
      const nx = x * 2 - 1; const ny = 1 - y * 2;
      this.dab(nx - 0.0028, ny - 0.0052, -1, r * 1.04, r * 0.96, F.ph, F.ph + 1, 0.38, 0.38, 0.47, 0.82, 0.74);
      this.dab(nx, ny, -1, r, r * 0.9, F.ph, F.ph, 0.38, 1, 1, 0.98, 1);
    }

    this.iPos.clearUpdateRanges();
    this.iSize.clearUpdateRanges();
    this.iColor.clearUpdateRanges();
    this.iPos.addUpdateRange(0, this.n * 4);
    this.iSize.addUpdateRange(0, this.n * 4);
    this.iColor.addUpdateRange(0, this.n * 4);
    this.iPos.needsUpdate = true;
    this.iSize.needsUpdate = true;
    this.iColor.needsUpdate = true;
    this.marks.geometry.instanceCount = this.n;
  }

  // The lens. The painting's frame, and on the way to it, the pan.
  frame(cam, T) {
    const seat = summitSeat(0);
    const az = MOON_AZ + Math.PI + FRAME.swing;
    const flat = T >= PAN.cut;
    // Off fast, and a long way to settle.
    const q = Math.min(1, Math.max(0, (T - PAN.from) / (PAN.to - PAN.from)));
    const s = flat ? 1 : smooth(0, 1, q ** 0.85);
    let lookAz = FRAME.lookAz;
    let lookUp = FRAME.lookUp;
    let fov = FRAME.fov;
    if (!flat) {
      lookAz += PAN.endAz + (PAN.lookAz - PAN.endAz) * (1 - s);
      lookUp += PAN.endUp + (PAN.lookUp - PAN.endUp) * (1 - s);
      fov += PAN.endFov + (PAN.fov - PAN.endFov) * (1 - s);
    }
    cam.position.set(Math.sin(az) * FRAME.r, seat.y + FRAME.high, seat.z + Math.cos(az) * FRAME.r);
    cam.up.set(0, 1, 0);
    cam.fov = fov;
    cam.updateProjectionMatrix();
    const look = MOON_AZ + lookAz;
    const cu = Math.cos(lookUp);
    cam.lookAt(cam.position.x + Math.sin(look) * cu, cam.position.y + Math.sin(lookUp), cam.position.z + Math.cos(look) * cu);
    cam.updateMatrixWorld();
  }
}
