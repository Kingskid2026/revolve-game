// The monsters' paint: as if the painting grew legs. Bodies are made of the same stroke tiles as
// the level they stand in, colored from that level's palette by the height of each pixel, so a
// crawler coming down from the Steps changes hands on the way. Knows nothing about any one kind.
//
// What an instance's color means here (only for materials from `paintMaterial`):
//   r: tone, multiplied into the build's own ink or bone.   g: flare, 0 to 1: the warning, a stroke at a time.
//   b: flash, 0 to 1: it took a blow.
//
// Everything that decides whether you live goes through flare or flash, in one warning color in
// every level, so what you learn on the street still holds in the sky.
import * as THREE from 'three';
import { bakeStrokes, makeRng, Strokes } from './brush.js';

// Colors a monster is painted in: its shadows, its body, where the light catches it, and the flecks.
export const MONSTER_PALETTE = [
  { shadow: 0x03101a, mid: 0x0c3a46, light: 0x58cfc6, fleck: 0xff4fc0 }, // wet teal and ink, neon flecks
  { shadow: 0x190a05, mid: 0x6a3312, light: 0xe3a64e, fleck: 0xffd27a }, // burnt umber and amber
  { shadow: 0x0a1344, mid: 0x27429c, light: 0xf2e8cc, fleck: 0xfff4d8 }, // deep blue and cream
];
const SURFACE_BAND = [46, 58, 98, 104];
export const WARN = new THREE.Color(1, 0.17, 0.69);
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- the atlas ----------
// 1024, four cells of 512. Cell 0 is four brush marks of 256 each; the rest are flat marks.
export const CELL = { MARKS: 0, RING: 1, SPLAT: 2, SQUARE: 3 };
export const MARK = { LONG: 0, WISP: 1, DAB: 2, FLECK: 3 };

function bakeAtlas(renderer) {
  const rnd = makeRng(6161);
  const S = new Strokes(4000, rnd);
  const rr = (a, b) => a + (b - a) * rnd();
  // A mark in a sub-cell runs along x, centered, so a quad can lay it along a direction.
  const sub = (i) => [0.125 + (i % 2) * 0.25, 0.125 + (i >> 1) * 0.25];
  {
    const [cx, cy] = sub(MARK.LONG);
    S.add(cx, cy, 0, 0.1, 0.03, 0.06, 0.6, 0.55, 0.5, 0.5);
    for (let i = 0; i < 8; i++) S.add(cx + rr(-0.03, 0.03), cy + rr(-0.026, 0.026), rr(-0.08, 0.08), rr(0.05, 0.09), rr(0.006, 0.012), 0.08, 0.7, rr(0.3, 0.8), 0.5, rnd());
  }
  {
    const [cx, cy] = sub(MARK.WISP);
    for (let i = 0; i < 9; i++) {
      const k = i / 8;
      S.add(cx - 0.09 + k * 0.16, cy + Math.sin(k * 3) * 0.018 + rr(-0.008, 0.008), Math.cos(k * 3) * 0.3, 0.03, 0.022 * (1 - k * 0.8), 0.2, 0.6, rr(0.4, 0.75), 0.5, rnd());
    }
  }
  {
    const [cx, cy] = sub(MARK.DAB);
    S.add(cx, cy, 0, 0.075, 0.05, 0.1, 0.7, 0.5, 0.5, 0.5);
    for (let i = 0; i < 6; i++) S.add(cx + rr(-0.04, 0.04), cy + rr(-0.03, 0.03), rr(-0.3, 0.3), rr(0.03, 0.06), rr(0.008, 0.016), 0.1, 0.7, rr(0.3, 0.85), 0.5, rnd());
  }
  {
    const [cx, cy] = sub(MARK.FLECK);
    for (let i = 0; i < 7; i++) S.add(cx + rr(-0.07, 0.07), cy + rr(-0.05, 0.05), rr(-0.4, 0.4), rr(0.012, 0.03), rr(0.006, 0.012), 0.1, 0.6, rr(0.5, 1), 0.5, rnd());
  }
  // A ring of strokes, for where something lands. Radius is the quad's edge, so scale means radius.
  {
    const cx = 0.75; const cy = 0.25;
    for (const [R, n, w, v] of [[0.238, 46, 0.011, 1], [0.222, 38, 0.007, 0.7], [0.205, 24, 0.005, 0.45]]) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rr(-0.03, 0.03);
        const r = R * rr(0.985, 1.015);
        S.add(cx + Math.cos(a) * r, cy + Math.sin(a) * r, a + Math.PI / 2, 0.03, w * rr(0.8, 1.2), 0.15, 0.45, v * rr(0.8, 1.1), 0.5, 0.5);
      }
    }
  }
  // A splat: what's left on the world under a body. Strokes radiating, so its edge is torn.
  {
    const cx = 0.25; const cy = 0.75;
    for (let i = 0; i < 90; i++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * 0.17;
      S.add(cx + Math.cos(a) * r, cy + Math.sin(a) * r, a + rr(-0.5, 0.5), rr(0.025, 0.06), rr(0.01, 0.024), 0.15, 0.5, rr(0.4, 1), 0.5, 0.5);
    }
  }
  // A square of four strokes, for the spot a pounce is going to land on. It's the old thin square, by hand.
  {
    const cx = 0.75; const cy = 0.75;
    const R = 0.17;
    for (let side = 0; side < 4; side++) {
      const horizontal = side % 2 === 0;
      const sign = side < 2 ? 1 : -1;
      for (let j = 0; j < 6; j++) {
        const along = -R + ((j + 0.5) / 6) * 2 * R;
        const x = horizontal ? cx + along : cx + sign * R;
        const y = horizontal ? cy + sign * R : cy + along;
        S.add(x, y, horizontal ? rr(-0.04, 0.04) : Math.PI / 2 + rr(-0.04, 0.04), 0.04, rr(0.008, 0.012), 0.08, 0.4, rr(0.8, 1.1), 0.5, 0.5);
      }
    }
  }
  return bakeStrokes(renderer, S, 1024, { mode: 1, clip: 1, clear: [0, 0.5, 0.5, 0], light: [-0.6, 0.8] });
}

// A sprite's halo: stacked rings of white strokes, in finished color so a SpriteMaterial can use it.
function bakeRingSprite(renderer) {
  const rnd = makeRng(4242);
  const S = new Strokes(900, rnd);
  for (const [R, v, w, skip] of [[0.46, 0.3, 0.022, 0.42], [0.39, 0.6, 0.026, 0.34], [0.31, 0.38, 0.024, 0.3], [0.24, 0.85, 0.03, 0.2], [0.16, 0.6, 0.03, 0.14], [0.09, 1, 0.034, 0.06]]) {
    const n = Math.round(R * 150) + 6;
    for (let i = 0; i < n; i++) {
      if (rnd() < skip) continue;
      const a = (i / n) * Math.PI * 2 + rnd() * 0.3;
      const r = R * (0.95 + rnd() * 0.1);
      const k = v * (0.75 + rnd() * 0.4);
      S.add(0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r, a + Math.PI / 2, 0.07, w * (0.7 + rnd() * 0.6), 0.2, 0.5, k, k, k);
    }
  }
  for (let i = 0; i < 24; i++) {
    const a = rnd() * 6.28;
    S.add(0.5 + Math.cos(a) * 0.03, 0.5 + Math.sin(a) * 0.03, a, 0.05, 0.03, 0.2, 0.3, 1, 1, 1);
  }
  return bakeStrokes(renderer, S, 256, { mode: 0, clear: [0, 0, 0, 0], light: [-0.6, 0.8] });
}

// Long streaks up a shaft of light, wrapping around it. Stored so white is bright and alpha is coverage.
function bakeStreak(renderer) {
  const rnd = makeRng(808);
  const S = new Strokes(400, rnd);
  for (let i = 0; i < 90; i++) {
    const u = rnd();
    const v = rnd();
    const k = 0.5 + rnd() * 0.6;
    for (const dx of [-1, 0, 1]) S.add(u + dx, v, Math.PI / 2 + (rnd() - 0.5) * 0.05, 0.1 + rnd() * 0.22, 0.012 + rnd() * 0.03, 0.02, 0.4, k, k, k);
  }
  const tex = bakeStrokes(renderer, S, 256, { mode: 0, clear: [0, 0, 0, 0], wrap: true, light: [-0.6, 0.8] });
  return tex;
}

// ---------- GLSL for the bodies ----------
const VERT_HEAD = `
  varying float vMTone,vMY;varying vec3 vMFx,vMP,vMS,vMM,vML,vMF;
  uniform vec3 uMShadow[3],uMMid[3],uMLight[3],uMFleck[3];uniform vec4 uMBand;
`;
const VERT_COLOR = `
  vMTone=1.;vMFx=vec3(1.,0.,0.);
  #ifdef USE_COLOR
    vMTone=color.r;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vMFx=instanceColor;
  #endif
  vMP=position;
`;
const VERT_PALETTE = `
  {
    vec4 mW=vec4(transformed,1.);
    #ifdef USE_INSTANCING
      mW=instanceMatrix*mW;
    #endif
    mW=modelMatrix*mW;
    vMY=mW.y;
    float a=smoothstep(uMBand.x,uMBand.y,mW.y),b=smoothstep(uMBand.z,uMBand.w,mW.y);
    vMS=mix(mix(uMShadow[0],uMShadow[1],a),uMShadow[2],b);
    vMM=mix(mix(uMMid[0],uMMid[1],a),uMMid[2],b);
    vML=mix(mix(uMLight[0],uMLight[1],a),uMLight[2],b);
    vMF=mix(mix(uMFleck[0],uMFleck[1],a),uMFleck[2],b);
  }
`;
const FRAG_HEAD = `
  varying float vMTone,vMY;varying vec3 vMFx,vMP,vMS,vMM,vML,vMF;
  uniform mediump sampler2DArray uMStrokes;uniform vec4 uMBand,uMK;uniform vec3 uMHot,uRim;uniform float uMBreak,uMHeat,uMBone;
  #define uMScale uMK.x
  #define uMSelf uMK.y
  #define uMEdge uMK.z
  #define uMRim uMK.w
`;
// Runs where the facet normal is known, before the lights: what the paint is at this pixel.
const FRAG_PAINT = `
  // The hit flash: -1..1 a blow, toward the striker's color (+ Rook, - Kite); 2 and up a held
  // bone-white of its own (a doomed spider going down, enemies.js), never a sibling's.
  float mPale=step(1.5,vMFx.b),mHot=max(vMFx.g,uMHeat),mFlash=mix(abs(vMFx.b),vMFx.b-2.,mPale);
  vec3 mN=normalize(cross(dFdx(vMP),dFdy(vMP)));
  vec3 mQ=vMP*uMScale;
  vec2 mSu=abs(mN.y)>.6?mQ.zx:(abs(mN.x)>abs(mN.z)?mQ.zy:mQ.xy);
  // Which level's strokes: a stroke-shaped line between them, as on the walls.
  float mLay=vMY<(uMBand.x+uMBand.y)*.5?0.:vMY<(uMBand.z+uMBand.w)*.5?2.:4.;
  vec3 mS=texture(uMStrokes,vec3(mSu,mLay)).rgb;
  float mDist=length(vViewPosition);
  float mFace=abs(dot(normal,normalize(vViewPosition)));
  // Its edge comes apart into strokes, but never while it's warning you, and never under your feet.
  float mCut=uMBreak*uMEdge*(1.-max(mHot,mFlash))*smoothstep(3.,9.,mDist);
  if(mCut>.001&&(1.-mFace)*(1.-mFace)*mCut>mS.r*.9+mS.g*.25-.12)discard;
  // Ink or bone from the build, then the strokes push it up and down the level's ramp.
  // Bone sits mid-ramp, so it's the ridges that catch the light and the rest melts in.
  // Right up close a stroke is as big as your view, so it's pressed softer. A weight, never a position.
  float mV=.14+sqrt(max(vMTone*vMFx.r,0.))*uMBone+((mS.r-.5)+(mS.g-.5))*.95*mix(.5,1.,smoothstep(5.,26.,mDist));
  vec3 mC=mV<.5?mix(vMS,vMM,smoothstep(0.,.5,mV)):mix(vMM,vML,smoothstep(.5,1.,mV));
  mC*=mix(vec3(.9,.98,1.08),vec3(1.08,1.,.9),mS.b);
  // The odd stroke loaded with the level's bright paint.
  float mFleck=smoothstep(.66,.82,mS.g)*smoothstep(.72,.92,mS.b)*smoothstep(.2,.45,mV);
  // The warning comes on a stroke at a time, from the ridges down.
  float mOn=mHot>.003?smoothstep(1.04-mHot*1.15,1.2-mHot*1.15,mS.r*.5+mS.g*.5):0.;
  diffuseColor.rgb=mC;
  totalEmissiveRadiance=mC*uMSelf;
  // Only these may glow. Paint stays paint, however much light falls on it.
  // A warning right in your face still has to leave you able to see, so it's dimmer that close.
  vec3 mGlow=vMF*mFleck*.9+uMHot*mOn*(.5+mHot*1.7)*mix(.4,1.,smoothstep(2.,10.,mDist))+mix(vMFx.b<0.?vec3(1.,.74,.48):vec3(.7,.95,1.),vec3(1.,.96,.84),mPale)*mFlash*(.8+.7*mS.g); // the hit flash, toward the striker's color: + Rook, - Kite
`;
// The same rim the climbers get, held back, and broken along the strokes.
const FRAG_RIM = `
  outgoingLight+=uRim*uMRim*pow(1.-mFace,3.)*(.4+mS.g);
  // A cap on the paint's own value, under the bloom: lit bone is cream, not white light.
  {
    float mL=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
    if(mL>.62)outgoingLight*=(.62+(mL-.62)*.18)/mL;
  }
  outgoingLight+=mGlow;
  #include <opaque_fragment>
`;

// ---------- the system ----------
export class MonsterPaint {
  constructor(view) {
    const renderer = view.renderer;
    const U = view.world.U;
    const list = (key) => ({ value: MONSTER_PALETTE.map((p) => new THREE.Color(p[key])) });
    this.U = {
      uMStrokes: U.strokes,
      uMBand: { value: new THREE.Vector4(...SURFACE_BAND) },
      uMShadow: list('shadow'),
      uMMid: list('mid'),
      uMLight: list('light'),
      uMFleck: list('fleck'),
      uMHot: { value: WARN.clone() },
      uMBreak: { value: 1 },
      uRim: view.rimU,
    };
    const gl = renderer.getContext();
    const wait = () => { const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    wait();
    const t0 = performance.now();
    this.atlas = bakeAtlas(renderer);
    this.ringSprite = bakeRingSprite(renderer);
    this.streak = bakeStreak(renderer);
    wait();
    if (typeof window !== 'undefined') window.__monsterBakeMs = Math.round(performance.now() - t0);
    this.lastOpen = -1;
    this.c = { shadow: [0, 0, 0], mid: [0, 0, 0], light: [0, 0, 0], fleck: [0, 0, 0] };
    this.rows = [[this.c.shadow, this.U.uMShadow.value], [this.c.mid, this.U.uMMid.value], [this.c.light, this.U.uMLight.value], [this.c.fleck, this.U.uMFleck.value]];
  }

  // Quality rungs: edges come apart at 0 and 1, and stay whole below. Strokes stay at every rung.
  setQuality(q) { this.U.uMBreak.value = q < 2 ? 1 : 0; }

  // Palettes below the clouds go with the rain, as the world's do.
  setOpen(open) {
    const k = open * open * (3 - 2 * open);
    if (k === this.lastOpen) return;
    this.lastOpen = k;
    for (const key of ['Shadow', 'Mid', 'Light', 'Fleck']) {
      const lower = key.toLowerCase();
      const arr = this.U[`uM${key}`].value;
      for (let i = 0; i < 2; i++) arr[i].set(MONSTER_PALETTE[i][lower]).lerp(arr[2], k);
    }
  }

  // The palette at a height, for what isn't lit: points, marks, eyes. Reuses one object.
  at(y) {
    const a = smoothstep(SURFACE_BAND[0], SURFACE_BAND[1], y);
    const b = smoothstep(SURFACE_BAND[2], SURFACE_BAND[3], y);
    for (let i = 0; i < 4; i++) {
      const out = this.rows[i][0];
      const arr = this.rows[i][1];
      const A = arr[0]; const B = arr[1]; const C = arr[2];
      out[0] = (A.r + (B.r - A.r) * a); out[0] += (C.r - out[0]) * b;
      out[1] = (A.g + (B.g - A.g) * a); out[1] += (C.g - out[1]) * b;
      out[2] = (A.b + (B.b - A.b) * a); out[2] += (C.b - out[2]) * b;
    }
    return this.c;
  }

  // A hex in the level's own paint, for shards. Only on events.
  hex(y, key) {
    return MONSTER_PALETTE[y < 52 ? 0 : y < 101 ? 1 : 2][key];
  }

  // Turns a Lambert material into a painted body. scale: stroke tiles per unit of the build.
  // self: how much the paint holds its own value in the dark. edge: how far its edge comes apart.
  // bone: how far up the ramp the build's palest parts sit. The Coil's sit high, so it's findable.
  material(mat, { scale = 0.28, self = 0.4, edge = 1, rim = 0.3, bone = 0.46 } = {}) {
    const U = this.U;
    const k = { value: new THREE.Vector4(scale, self, edge, rim) };
    const heat = { value: 0 };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U, { uMK: k, uMHeat: heat, uMBone: { value: bone } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `${VERT_HEAD}\n#include <common>`)
        .replace('#include <color_vertex>', VERT_COLOR)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${VERT_PALETTE}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `${FRAG_HEAD}\n#include <common>`)
        .replace('#include <color_fragment>', '')
        .replace('#include <emissivemap_fragment>', FRAG_PAINT)
        .replace('#include <opaque_fragment>', FRAG_RIM);
    };
    mat.customProgramCacheKey = () => 'monster-paint-1';
    mat.userData.heat = heat; // a warning over the whole of something that isn't instanced
    return mat;
  }
}

// ---------- flat marks on the world: stains, rings, squares ----------
// Instanced quads cut from one cell of the atlas, in whatever color each instance says.
// `half` is the quad's half size, for a scale of 1: a warning's ring has to be drawn where it's true.
export const RING_HALF = 0.25 / 0.238;
export function flatMarkGeometry(cell, half = 1) {
  const g = new THREE.PlaneGeometry(2 * half, 2 * half);
  const uv = g.attributes.uv;
  const ox = (cell % 2) * 0.5;
  const oy = (cell >> 1) * 0.5;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ox + uv.getX(i) * 0.5, oy + uv.getY(i) * 0.5);
  return g;
}

export function flatMarkMaterial(atlas, { opacity = 1, cut = 0.25, depthTest = true, offset = 0 } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest,
    side: THREE.DoubleSide,
    polygonOffset: offset !== 0,
    polygonOffsetFactor: offset,
    polygonOffsetUnits: offset,
    uniforms: { tA: { value: atlas }, uO: { value: opacity }, uCut: { value: cut } },
    vertexShader: `
      varying vec2 vUv;varying vec3 vC;
      void main(){vUv=uv;vC=instanceColor;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader: `
      uniform sampler2D tA;uniform float uO,uCut;varying vec2 vUv;varying vec3 vC;
      void main(){vec4 s=texture2D(tA,vUv);if(s.a<uCut)discard;gl_FragColor=vec4(vC*(.7+.6*s.g),s.a*uO);}`,
  });
}

// ---------- marks in the air: where a silhouette breaks up, and wisps trailing off ----------
// One draw for every stroke on every monster. Solid and alpha-cut, so no sorting and little
// overdraw. Lit by nothing: they take the ramp at their height, and the air's fog.
export class Marks {
  constructor(scene, paint, cap) {
    this.cap = cap;
    this.n = 0;
    this.a = new Float32Array(cap * 4); // x, y, z, half length
    this.b = new Float32Array(cap * 4); // direction, half width
    this.c = new Float32Array(cap * 4); // tone, flare, mark, fade
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (name, arr) => {
      const at = new THREE.InstancedBufferAttribute(arr, 4);
      at.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, at);
      return at;
    };
    this.attrs = [attr('aA', this.a), attr('aB', this.b), attr('aC', this.c)];
    g.instanceCount = 0;
    this.geometry = g;
    this.gain = { value: 0.7 }; // matches the cap on lit bodies
    const fogU = THREE.UniformsUtils.clone(THREE.UniformsLib.fog);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      fog: true,
      uniforms: { ...fogU, tA: { value: paint.atlas }, uMShadow: paint.U.uMShadow, uMMid: paint.U.uMMid, uMLight: paint.U.uMLight, uMBand: paint.U.uMBand, uMHot: paint.U.uMHot, uGain: this.gain },
      vertexShader: `
        attribute vec4 aA,aB,aC;
        uniform vec3 uMShadow[3],uMMid[3],uMLight[3];uniform vec4 uMBand;
        varying vec2 vUv;varying vec3 vS,vM,vL;varying vec3 vK;varying float vFogD;
        void main(){
          vec4 mv=viewMatrix*vec4(aA.xyz,1.);
          vec2 d=(viewMatrix*vec4(aB.xyz,0.)).xy;
          float l=length(d);
          // Seen end on, a stroke shortens to a dab rather than turning into a line.
          vec2 dir=l>1e-3?d/l:vec2(1.,0.);
          vec2 nor=vec2(-dir.y,dir.x);
          mv.xy+=dir*position.x*aA.w*max(l,.35)+nor*position.y*aB.w;
          float m=aC.z;
          vUv=(position.xy*.5+.5+vec2(mod(m,2.),floor(m/2.)))*.25;
          float a=smoothstep(uMBand.x,uMBand.y,aA.y),b=smoothstep(uMBand.z,uMBand.w,aA.y);
          vS=mix(mix(uMShadow[0],uMShadow[1],a),uMShadow[2],b);
          vM=mix(mix(uMMid[0],uMMid[1],a),uMMid[2],b);
          vL=mix(mix(uMLight[0],uMLight[1],a),uMLight[2],b);
          vK=vec3(aC.x,aC.y,aC.w);
          vFogD=-mv.z;
          gl_Position=projectionMatrix*mv;
        }`,
      fragmentShader: `
        uniform sampler2D tA;uniform vec3 uMHot;uniform float uGain;
        uniform vec3 fogColor;uniform float fogNear,fogFar;
        varying vec2 vUv;varying vec3 vS,vM,vL;varying vec3 vK;varying float vFogD;
        void main(){
          vec4 s=texture2D(tA,vUv);
          // A wisp wears away as it leaves, from thin paint to none.
          if(s.a<mix(.92,.42,vK.z))discard;
          float v=vK.x+(s.r-.5)*.6+(s.g-.5)*.9;
          vec3 c=(v<.5?mix(vS,vM,smoothstep(0.,.5,v)):mix(vM,vL,smoothstep(.5,1.,v)))*uGain;
          c=mix(c,uMHot*(1.+vK.y),smoothstep(1.02-vK.y*1.1,1.2-vK.y*1.1,s.g+s.r*.2));
          gl_FragColor=vec4(mix(c,fogColor,smoothstep(fogNear,fogFar,vFogD)),1.);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  begin() { this.n = 0; }

  add(x, y, z, dx, dy, dz, len, width, tone, flare, mark, fade) {
    if (this.n >= this.cap) return;
    const o = this.n * 4;
    this.a[o] = x; this.a[o + 1] = y; this.a[o + 2] = z; this.a[o + 3] = len;
    this.b[o] = dx; this.b[o + 1] = dy; this.b[o + 2] = dz; this.b[o + 3] = width;
    this.c[o] = tone; this.c[o + 1] = flare; this.c[o + 2] = mark; this.c[o + 3] = fade;
    this.n += 1;
  }

  end() {
    this.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    for (const at of this.attrs) {
      at.clearUpdateRanges();
      at.addUpdateRange(0, this.n * 4);
      at.needsUpdate = true;
    }
  }
}
