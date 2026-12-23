// The foxes' paint: their own strokes, baked once at load with the same hand as the walls, and
// the shader that lights them with whatever level they're standing in. climber.js says what
// shape the figure is and how it moves. This file says how it's painted.
//
// One texture array of tone, as everywhere: r value, g ridge, b warm or cool, a coverage. Each
// part of the figure reads its own layer through its own unwrap, so a stroke runs down the robe,
// over the crown, out from the snout and along the scarf, whatever facet it lands on.
import * as THREE from 'three';
import { bakeStrokes, makeRng, Strokes } from './brush.js';
import { LEVELS } from './levels/index.js';
import { DECKS } from '/shared/level.js';

export const LAYER = { ROBE: 0, HOOD: 1, MASK: 2, LIMB: 3, SCARF: 4, SMEAR: 5, LOADED: 6, DAB: 7 };
const LAYERS = LAYER.DAB + 1;
const TONE_SIZE = 512;
const TAU = Math.PI * 2;
// A loaded brush has three bands of bristles across its layer, each this tall, with air between.
// Anything dragged with it reads one band and shows its torn edges, whatever its own shape.
export const LOADED_SPAN = 0.3;
export const LOADED_BANDS = [0.02, 0.35, 0.68];
// The hood is one round thing, so its strokes shouldn't know about its facets. Its corners carry
// where they are around the hood's middle, with this added to z to say so, and the shader works
// out the unwrap at each pixel: see foxHoodUv. A layer number is never this big.
export const HOOD_TONE = 16;

// ---------- the bake ----------
const neutral = () => {
  const n = LAYERS;
  const d = new Uint8Array(4 * n).fill(128);
  for (let i = 3; i < 4 * n; i += 4) d[i] = 255;
  const t = new THREE.DataArrayTexture(d, 1, 1, n);
  t.needsUpdate = true;
  return t;
};

// What every fox material shares. Until paintFoxes() is called these hold each level's own
// palette and a flat gray tone, so a figure on a bare test stage still draws.
export const FOX = {
  tone: { value: neutral() },
  band: { value: new THREE.Vector4(46, 58, 98, 104) },
  shadow: { value: LEVELS.map((l) => new THREE.Color(l.paint.shadow)) },
  light: { value: LEVELS.map((l) => new THREE.Color(l.paint.light)) },
  cool: { value: LEVELS.map((l) => new THREE.Color(...l.paint.cool)) },
  warm: { value: LEVELS.map((l) => new THREE.Color(...l.paint.warm)) },
  // The slash of nearby light when no real lamp is close: teal off the street's neon, the Steps'
  // lantern gold, the moon. Real lights near a figure go over this: see the shader.
  keyC: { value: [new THREE.Color(0x3fe0e8), new THREE.Color(0xffa030), new THREE.Color(0xc4d4ff)] },
  moon: new THREE.Vector3(-300, 470, -860).normalize(),
};

// A stroke that wraps both ways, so the unwrap's seam doesn't show.
function dab(S, u, v, a, l, w, bend, lit, tone, ridge, hue, alpha = 1) {
  for (const dx of [-1, 0, 1]) {
    for (const dy of [-1, 0, 1]) {
      if (Math.abs(u + dx - 0.5) > 0.5 + l + w || Math.abs(v + dy - 0.5) > 0.5 + l + w) continue;
      S.add(u + dx, v + dy, a, l, w, bend, lit, tone, ridge, hue, alpha);
    }
  }
}

// passes: { n, w: [half width], l: [half length], lit, tone(rnd): value, bend }, sizes in texels.
function lay(S, field, passes) {
  const { rnd } = S;
  const rr = (a, b) => a + (b - a) * rnd();
  for (const p of passes) {
    // A few big strokes can't be left to chance, or they bunch up and leave a bald side: `cols`
    // deals them out over a grid and lets each wander inside its own cell.
    const cols = p.cols ?? 0;
    const rows = cols ? Math.ceil(p.n / cols) : 0;
    for (let i = 0; i < p.n; i++) {
      const u = cols ? ((i % cols) + rnd()) / cols : rnd();
      const v = cols ? (Math.floor(i / cols) + rnd()) / rows : rnd();
      if (p.where && !p.where(u, v)) continue;
      const a = field(u, v) + (p.wander ?? 0.12) * (rnd() - 0.5);
      dab(S, u, v, a, rr(p.l[0], p.l[1]) / TONE_SIZE, rr(p.w[0], p.w[1]) / TONE_SIZE, (rnd() - 0.5) * (p.bend ?? 0.5), p.lit ?? 0.5, p.tone(rnd), 0.5 + (rnd() - 0.5) * 0.4, rnd());
    }
  }
}

const spread = (mid, range) => (rnd) => mid + (rnd() - 0.5) * range;
// A stroke picks one of a few separate values, so neighbours differ by a step you can see from
// across a street. A spread of everything averages out to gray at play distance.
const steps = (...vals) => (rnd) => vals[Math.floor(rnd() * vals.length)] + (rnd() - 0.5) * 0.06;
// What the strokes are measured against, at the game's own camera: about 140 pixels to the meter,
// and a body about 270 texels to the meter round and 570 up. So a half width of 20 is about a
// 20 pixel stroke, which is what survives. Hood and robe are six or eight strokes across.
const BOLD = steps(0.08, 0.22, 0.36, 0.7, 0.86, 0.98);

// Down the bell, gathered into six folds that lean with the cloth. Round the hem at the bottom.
const robeField = (u, v) => {
  const hem = 1 - Math.min(1, Math.max(0, (v - 0.1) / 0.06));
  const down = Math.PI / 2 + Math.sin(TAU * (u * 6) + v * 3.4) * 0.34 + Math.sin(TAU * u * 2 + v * 5) * 0.14;
  return down * (1 - hem) + (0.1 + Math.sin(TAU * u * 9) * 0.22) * hem;
};
const ROBE = [
  { n: 44, cols: 9, w: [26, 40], l: [70, 130], lit: 0.5, tone: spread(0.5, 0.3) },
  { n: 36, cols: 9, w: [15, 26], l: [60, 130], lit: 0.9, tone: BOLD },
  { n: 9, w: [6, 10], l: [50, 100], lit: 0.7, wander: 0.2, tone: (r) => 0.92 + r() * 0.08 },
  { n: 12, w: [4.5, 8], l: [80, 150], lit: 0.2, wander: 0.05, bend: 0.25, tone: (r) => 0.02 + r() * 0.07 }, // the dark of the folds
];
// The robe's brush, carried on up over the crown from the brow to the nape, curving round the skull.
const hoodField = (u, v) => Math.PI / 2 + Math.sin(TAU * u * 2 + v * 3.2) * 0.3 + Math.sin(TAU * u * 5 + v * 2) * 0.1;
const HOOD = [
  { n: 36, cols: 8, w: [26, 40], l: [70, 130], lit: 0.5, tone: spread(0.5, 0.3) },
  { n: 40, cols: 8, w: [15, 26], l: [60, 130], lit: 0.9, tone: BOLD },
  { n: 9, w: [6, 10], l: [50, 100], lit: 0.7, wander: 0.2, tone: (r) => 0.92 + r() * 0.08 },
  { n: 12, w: [4.5, 8], l: [70, 130], lit: 0.2, wander: 0.05, bend: 0.25, tone: (r) => 0.02 + r() * 0.07 },
];
// Out from the point of the snout, so the mask's planes all run back from it and up the ears.
const maskField = (u, v) => Math.atan2(v - 0.126, u - 0.5) + Math.sin(TAU * v * 2) * 0.1;
const MASK = [
  { n: 200, w: [9, 15], l: [22, 46], lit: 0.5, wander: 0.2, tone: spread(0.5, 0.55) },
  { n: 240, w: [5, 9], l: [16, 34], lit: 0.75, wander: 0.2, tone: spread(0.52, 0.9) },
];
const limbField = (u) => Math.PI / 2 + Math.sin(TAU * u * 3) * 0.18;
const LIMB = [
  { n: 28, cols: 7, w: [30, 48], l: [50, 90], lit: 0.5, tone: spread(0.5, 0.3) },
  { n: 21, cols: 5, w: [16, 28], l: [40, 80], lit: 0.9, tone: BOLD },
];
// The band wrapped at the neck, the ribbons' own brush going round it.
const scarfField = (u, v) => Math.sin(TAU * (u * 2 + v)) * 0.12;
const SCARF = [
  { n: 30, cols: 6, w: [40, 70], l: [90, 180], lit: 0.5, wander: 0.08, tone: spread(0.55, 0.3) },
  { n: 24, cols: 6, w: [16, 34], l: [70, 150], lit: 0.95, wander: 0.08, tone: steps(0.14, 0.3, 0.72, 0.92) },
];

// One brush dragged along u, heavy with paint. Bristles side by side make its body; the outer ones
// are fewer and shorter, so the edge tears instead of ruling a line. Then a few grooves where the
// brush ran dry and a few ridges where the paint piled up. Coverage is what's left where it wasn't.
function paintLoaded(S) {
  const { rnd } = S;
  const along = (u, v, l, w, tone, lit) => {
    for (const dx of [-1, 0, 1]) S.add(u + dx, v, (rnd() - 0.5) * 0.05, l, w, (rnd() - 0.5) * 0.04, lit, tone, 0.5 + (rnd() - 0.5) * 0.3, rnd());
  };
  const ROWS = 7;
  for (const band of LOADED_BANDS) {
    const cell = LOADED_SPAN / ROWS;
    for (let r = 0; r < ROWS; r++) {
      const outer = r === 0 || r === ROWS - 1;
      for (let i = 0; i < (outer ? 2 : 4); i++) {
        const v = band + cell * (r + 0.5 + (rnd() - 0.5) * 0.3);
        along(rnd(), v, outer ? 0.09 + rnd() * 0.1 : 0.2 + rnd() * 0.22, cell * (0.62 + rnd() * 0.3), 0.36 + rnd() * 0.44, 0.8);
      }
    }
    for (let i = 0; i < 3; i++) along(rnd(), band + LOADED_SPAN * (0.18 + rnd() * 0.64), 0.12 + rnd() * 0.2, (3 + rnd() * 3.5) / TONE_SIZE, 0.04 + rnd() * 0.14, 0.3);
    for (let i = 0; i < 5; i++) along(rnd(), band + LOADED_SPAN * (0.14 + rnd() * 0.72), 0.1 + rnd() * 0.22, (3 + rnd() * 3) / TONE_SIZE, 0.9 + rnd() * 0.1, 0.7);
  }
}

// A fat, short-haired brush for what a landing or a swing throws: wide bristles and a few broad
// value steps, with no thin grooves or ridges down them. Those make it a feather.
function paintDab(S) {
  const { rnd } = S;
  const ROWS = 9;
  for (let r = 0; r < ROWS; r++) {
    for (let i = 0; i < 4; i++) {
      const v = (r + 0.5 + (rnd() - 0.5) * 0.5) / ROWS;
      const u = rnd();
      for (const dx of [-1, 0, 1]) S.add(u + dx, v, (rnd() - 0.5) * 0.05, 0.16 + rnd() * 0.2, (0.72 + rnd() * 0.5) / ROWS, (rnd() - 0.5) * 0.05, 0.6, [0.5, 0.66, 0.82][Math.floor(rnd() * 3)] + (rnd() - 0.5) * 0.05, 0.3 + rnd() * 0.5, rnd());
    }
  }
}

function bakeTone(renderer) {
  const rt = new THREE.WebGLArrayRenderTarget(TONE_SIZE, TONE_SIZE, LAYERS, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 2,
  });
  const rnd = makeRng(4117);
  const paint = (layer, field, passes) => {
    const S = new Strokes(4000, rnd);
    lay(S, field, passes);
    bakeStrokes(renderer, S, TONE_SIZE, { clear: [0.5, 0.5, 0.5, 1], mode: 1, light: [-0.6, 0.8], into: rt, layer });
  };
  paint(LAYER.ROBE, robeField, ROBE);
  paint(LAYER.HOOD, hoodField, HOOD);
  paint(LAYER.MASK, maskField, MASK);
  paint(LAYER.LIMB, limbField, LIMB);
  paint(LAYER.SCARF, scarfField, SCARF);
  // The smear: a dry brush dragged along u. Only where it touched has any coverage.
  const S = new Strokes(4000, rnd);
  for (let i = 0; i < 130; i++) {
    const u = rnd();
    const v = rnd();
    dab(S, u, v, (rnd() - 0.5) * 0.08, (50 + rnd() * 150) / TONE_SIZE, (2.5 + rnd() * 8) / TONE_SIZE, (rnd() - 0.5) * 0.15, 0.6, 0.35 + rnd() * 0.65, 0.5, rnd(), 0.75 + rnd() * 0.25);
  }
  bakeStrokes(renderer, S, TONE_SIZE, { clear: [0.5, 0.5, 0.5, 0], mode: 1, light: [-0.6, 0.8], into: rt, layer: LAYER.SMEAR });
  const B = new Strokes(1200, rnd);
  paintLoaded(B);
  bakeStrokes(renderer, B, TONE_SIZE, { clear: [0.5, 0.5, 0.5, 0], mode: 1, light: [-0.6, 0.8], into: rt, layer: LAYER.LOADED });
  const D = new Strokes(400, rnd);
  paintDab(D);
  bakeStrokes(renderer, D, TONE_SIZE, { clear: [0.5, 0.5, 0.5, 0], mode: 1, light: [-0.6, 0.8], into: rt, layer: LAYER.DAB });
  return rt.texture;
}

let baked = false;
// At load, once. U is the world's paint uniforms: sharing its arrays is what carries the opened
// sky's palette and anything a level changes over to the foxes without another line.
export function paintFoxes(renderer, U) {
  if (U) {
    FOX.band.value = U.pBand.value;
    FOX.shadow.value = U.pShadow.value;
    FOX.light.value = U.pLight.value;
    FOX.cool.value = U.pCool.value;
    FOX.warm.value = U.pWarm.value;
    if (U.moonDir) FOX.moon = U.moonDir.value;
  }
  if (baked) return;
  baked = true;
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  const t0 = performance.now();
  FOX.tone.value = bakeTone(renderer);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  if (typeof window !== 'undefined') window.__foxBakeMs = Math.round(performance.now() - t0);
}

// ---------- GLSL ----------
const PALETTE_UNIFORMS = () => ({ uFoxBand: FOX.band, uFoxShadow: FOX.shadow, uFoxLight: FOX.light, uFoxCool: FOX.cool, uFoxWarm: FOX.warm });
const PALETTE_HEAD = 'uniform vec3 uFoxShadow[3],uFoxLight[3],uFoxCool[3],uFoxWarm[3];varying vec2 vFoxL;\n#define FOXMIX(u) mix(mix(u[0],u[1],vFoxL.x),u[2],vFoxL.y)\n';
// One level for the whole figure, by where its feet are, so nothing about it swims or splits.
const PALETTE_VERT = 'vFoxL=vec2(smoothstep(uFoxBand.x,uFoxBand.y,modelMatrix[3][1]),smoothstep(uFoxBand.z,uFoxBand.w,modelMatrix[3][1]));';
// A smear frame: what trails is dragged back along the move, each vertex its own distance, so
// the silhouette goes to jagged strokes for a drawing. uFoxSmear is that drag, in the figure's space.
const SMEAR_VERT = `
  {
    float foxD=length(uFoxSmear);
    if(foxD>.001){
      vec3 foxDir=uFoxSmear/foxD;
      float foxB=dot(transformed-vec3(0.,.75,0.),foxDir);
      float foxH=fract(dot(aN,vec3(12.9,78.2,37.7))*3.1);
      transformed-=foxDir*foxD*smoothstep(.2,-.45,foxB)*(.45+1.1*foxH);
    }
  }`;

// A corner whose aGlow is this much over its real glow is the Lantern blade's paper (swords.js),
// lit from inside: the figure's uFoxLit turns it up through a swing. Nothing else is ever over 1.
export const LIT_FLAG = 2;
const UNLIT = { value: 1 };

// The painted cloth, mask and accents: one material per figure, one program for all of them.
// A Lambert so the level's lights, fog and the view's rim light carry on working. onBeforeCompile
// is an accessor for the same reason it always was: the view assigns its rim into it. lit: how
// bright the sword's paper is, 1 at rest (see LIT_FLAG).
export function foxMaterial(boil, smear, key, lit = UNLIT) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, emissive: 0x14151f });
  let outer = null;
  const uniforms = { ...PALETTE_UNIFORMS(), uFoxTone: FOX.tone, uFoxBoil: boil, uFoxSmear: smear, uFoxKey: key, uFoxKeyC: FOX.keyC, uFoxLit: lit };
  const compile = (sh, r) => {
    outer?.(sh, r);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `attribute float aGlow;attribute vec3 aTone,aN;uniform vec2 uFoxBoil;uniform vec3 uFoxSmear;uniform vec4 uFoxBand;uniform float uFoxLit;varying float vFoxG;varying vec2 vFoxI;varying vec3 vFoxT,vFoxN;varying vec2 vFoxL,vFoxE;
        #include <common>`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal=aN;')
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\nvFoxN=normalize(transformedNormal);')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float foxLitK=step(${LIT_FLAG - 0.5},aGlow);vFoxG=aGlow-${LIT_FLAG}.*foxLitK;vFoxI=vec2(mix(1.,uFoxLit,foxLitK),foxLitK);
        vFoxT=aTone+vec3(uFoxBoil*step(vFoxG,.97),0.);${PALETTE_VERT}`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>\n${SMEAR_VERT}`)
      // Where this is on the screen from the middle of the figure, in meters.
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFoxE=mvPosition.xy-(modelViewMatrix*vec4(0.,.85,0.,1.)).xy;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `uniform mediump sampler2DArray uFoxTone;uniform vec3 uFoxKey,uFoxKeyC[3];varying float vFoxG;varying vec2 vFoxI;varying vec3 vFoxT,vFoxN;varying vec2 vFoxE;${PALETTE_HEAD}
        // The hood's unwrap, about a line from behind the brow down through the nape. Longitude is
        // scaled by how far round it is at that latitude, as on an equal-area map, so strokes keep
        // their width from crown to nape instead of gathering like a drawstring, and bend round the
        // skull toward the sides. Its seam is under the chin.
        vec3 foxHoodUv(vec3 p){
          vec3 d=normalize(p-vec3(0.,0.,${HOOD_TONE}.));
          float c=clamp(d.y*.866+d.z*.5,-1.,1.);
          return vec3(atan(d.x,d.y*.5-d.z*.866)*sqrt(1.-c*c)/6.2832+.5,acos(c)/3.1416,${LAYER.HOOD}.);
        }
        // A slash of nearby light: one edge of the form, the side toward it as seen from here, so it
        // shows from any camera. Its inner edge goes by the strokes it's laid over, but only so far
        // in. It never comes from below, and it stays on that half of the figure, whatever the pose,
        // so a back turned up to the light in a swing isn't all light: the cloth's own color always
        // keeps the bulk of the form. And it always leans to a side, because light from straight up
        // only ever lands on the crown, and a slash has to run down an edge to look like one.
        float foxSlash(vec2 toward,vec3 n,float broken){
          float l=length(toward)+.001;
          float x=toward.x+l*.3;
          vec2 s=normalize(vec2(clamp(x/(l*.25),-1.,1.)*max(abs(x),l*.72),max(toward.y,0.)+l*.3));
          float d=dot(n.xy,s);
          return smoothstep(.61,.65,d+broken*smoothstep(.4,.62,d))*smoothstep(.02,.1,dot(vFoxE,s)+broken*.3);
        }
        #include <common>`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb*=vFoxI.x;
        bool foxHood=vFoxT.z>${LAYERS}.;
        vec4 foxS=texture(uFoxTone,foxHood?foxHoodUv(vFoxT):vFoxT);
        // A pure accent (the lines, the eyes) stays clean. Pigment shows the brush gently, cloth
        // leaves it to the values below, which are what carry the strokes.
        float foxP=1.-smoothstep(.975,.995,vFoxG);
        float foxC=mix(1.,.56,vFoxG)*foxP*mix(.42,1.,smoothstep(.45,.75,vFoxG));
        diffuseColor.rgb*=max(1.+((foxS.r-.5)*1.5+(foxS.g-.5)*1.2)*foxC,.08);
        diffuseColor.rgb*=mix(vec3(1.),mix(FOXMIX(uFoxCool),FOXMIX(uFoxWarm),foxS.b),mix(.7,.12,vFoxG)*foxP);`)
      // No facets on the hood: its light comes off the round form, and only the strokes break it.
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nif(foxHood)normal=normalize(vFoxN);')
      .replace('#include <opaque_fragment>', `
        {
          // The level's light, as a painter's five values, from the deep of the folds to a touch of
          // pure light. Which one a stroke gets is the form it sits on (the sun, and the top of a
          // shape over its underside, as a painter blocks it in whatever the sun is doing) plus that
          // stroke's own value. So the steps run along strokes, in the shadow as well as the light,
          // and the back of a hood turned from the sun is still a handful of separate dabs.
          #if NUM_DIR_LIGHTS>0
            vec3 foxSun=directionalLights[0].direction;
          #else
            vec3 foxSun=normalize(vec3(.3,.8,.5));
          #endif
          vec3 foxNN=normalize(normal+vFoxN*1.2);
          float foxUp=dot(foxNN,(viewMatrix*vec4(0.,1.,0.,0.)).xyz);
          float foxK=dot(foxNN,foxSun)*.42+foxUp*.38+(foxS.r-.5)*1.5+(foxS.g-.5)*.55;
          float foxV0=smoothstep(-.62,-.56,foxK);
          float foxV1=smoothstep(-.16,-.1,foxK);
          float foxV2=smoothstep(.26,.32,foxK);
          float foxV3=smoothstep(.64,.7,foxK);
          vec3 foxDark=FOXMIX(uFoxShadow);
          vec3 foxPale=FOXMIX(uFoxLight);
          float foxLum=dot(outgoingLight,vec3(.3,.59,.11));
          // A brightly lit level would wash the cloth out to the color of its walls. The robe stays
          // deep and the light stays on it in strokes, pressed harder the brighter it gets.
          vec3 foxLit=outgoingLight/(1.+foxLum*1.5);
          float foxTop=foxLum/(1.+foxLum*1.5);
          // Half of it is the paint's own value, so the dark side of a figure has strokes to show.
          // The closer a big lamp gets, the more of it is the paint's: it lights the blue, it doesn't
          // replace it.
          vec3 foxBase=mix(foxLit,diffuseColor.rgb*.8,mix(.58,.84,smoothstep(.25,1.2,foxLum)));
          // Above the clouds everything around it is pale, so the cloth is the dark mass of the
          // picture, and the moon has something to cut across.
          float foxDeep=mix(1.,.66,vFoxL.y);
          foxBase*=foxDeep;
          foxLit=foxBase*(.34+.3*foxV0+.4*foxV1+.42*foxV2+.46*foxV3);
          // Dark paint isn't black: it goes to the level's shadow color. The lights go to its light.
          foxLit+=foxDark*(.03+.16*(1.-foxV1)*foxV0+.5*max(foxS.g-.5,0.)*(1.-foxV1));
          foxLit+=foxPale*(foxV2*(.012+foxTop*.07)+foxV3*(.05+foxTop*.22))*(.6+foxS.g*.8)*foxDeep*foxDeep;
          // Then whatever's lighting it from close by: the level's own light (see FOX.keyC), giving
          // way to a real lamp or sign if one's near. All of them make one slash, on one edge, and the
          // strongest has nearly all the say, so a figure among many lamps isn't painted all round.
          // Only on the cloth. The mask and the scarf keep their paint.
          vec3 foxNS=normalize(vFoxN);
          float foxCloth=1.-smoothstep(.45,.7,vFoxG);
          vec2 foxKT=normalize((viewMatrix*vec4(uFoxKey,0.)).xy+vec2(0.,.001))*.04;
          vec3 foxKC=FOXMIX(uFoxKeyC)*.04;
          float foxKW=.04;
          #if NUM_POINT_LIGHTS>0
            for(int foxI=0;foxI<NUM_POINT_LIGHTS;foxI++){
              vec3 foxLv=pointLights[foxI].position+vViewPosition;
              vec3 foxLc=pointLights[foxI].color;
              float foxLm=max(max(foxLc.r,max(foxLc.g,foxLc.b)),.001);
              float foxLl=length(foxLv);
              // Dead ahead or dead behind it has no edge to light.
              float foxLk=min(1.,foxLm/9.)*smoothstep(25.,8.,foxLl)*smoothstep(.15,.45,length(foxLv.xy)/foxLl);
              foxLk*=foxLk;foxLk*=foxLk;
              foxKT+=normalize(foxLv.xy+vec2(0.,.001))*foxLk;
              foxKC+=foxLc/foxLm*foxLk;
              foxKW+=foxLk;
            }
          #endif
          float foxBroken=(foxS.r-.5)*.36+(foxS.g-.5)*.26;
          // On the street several signs average out to gray, and a slash is the color of a sign. The
          // lanterns are gold as they are, and the moon has to stay paler than the blue it cuts across.
          foxKC/=foxKW;
          foxKC=max(mix(vec3(dot(foxKC,vec3(.3,.59,.11))),foxKC,mix(1.7,1.,vFoxL.x)),0.);
          foxKC/=max(foxKC.r,max(foxKC.g,max(foxKC.b,.01)));
          foxLit=mix(foxLit,foxKC*(.62+foxS.g*.5+(foxS.r-.5)*.34),foxSlash(foxKT,foxNS,foxBroken)*foxCloth*mix(.8,.94,vFoxL.x));
          // Pigment keeps its value, so a figure is easy to find, but takes the level's hue on
          // its planes, and whatever neon it's walking past.
          float foxDL=max(dot(foxDark,vec3(.3,.59,.11)),.01);
          float foxPL=max(dot(foxPale,vec3(.3,.59,.11)),.01);
          float foxKm=dot(foxNN,foxSun)+(foxS.r-.5)*1.15+(foxS.g-.5)*.5;
          vec3 foxTint=mix(mix(vec3(.74),foxDark/foxDL*.62,.34),mix(vec3(1.02),foxPale/foxPL,.2),smoothstep(-.1,.3,foxKm));
          // Only the porcelain takes it fully: the red marks and the scarf stay as bold as they were.
          float foxPC=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b));
          float foxSat=clamp((foxPC-min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b)))/max(foxPC,.01),0.,1.);
          // The sword's paper is lit from inside: the level neither tints it nor lights it.
          float foxPP=foxP*(1.-vFoxI.y);
          vec3 foxPig=diffuseColor.rgb*mix(vec3(1.),foxTint,foxPP*smoothstep(.5,.8,vFoxG)*(1.-smoothstep(.25,.6,foxSat)));
          foxPig+=reflectedLight.directDiffuse*.3*foxPP;
          foxPig*=mix(1.,mix(.72,1.,smoothstep(.45,.7,vFoxG)),vFoxL.y);
          outgoingLight=mix(foxLit,foxPig,vFoxG);
        }
        #include <opaque_fragment>`);
  };
  Object.defineProperty(m, 'onBeforeCompile', { get: () => compile, set: (fn) => { outer = fn; } });
  m.customProgramCacheKey = () => (outer ? 'fox-painted-rim' : 'fox-painted');
  return m;
}

// The hand-inked outline: the same figure again, grown along its smooth normals with only its
// back faces drawn. Width wanders from vertex to vertex and sits heavier on the side away from
// the light, as a brush pen does, and boils a little as it's redrawn. One draw.
export function foxInkMaterial(boil, smear) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    fog: true,
    uniforms: { ...THREE.UniformsLib.fog, ...PALETTE_UNIFORMS(), uFoxBoil: boil, uFoxSmear: smear },
    vertexShader: `
      #include <common>
      #include <fog_pars_vertex>
      #include <skinning_pars_vertex>
      attribute vec3 aN;uniform vec2 uFoxBoil;uniform vec3 uFoxSmear;uniform vec4 uFoxBand;varying vec2 vFoxL;
      void main(){
        ${PALETTE_VERT}
        #include <begin_vertex>
        vec3 objectNormal=aN;
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <skinning_vertex>
        ${SMEAR_VERT}
        #include <project_vertex>
        vec3 foxNV=normalize(normalMatrix*objectNormal);
        float foxH=fract(dot(aN,vec3(41.3,17.1,63.7))+uFoxBoil.x*5.3+uFoxBoil.y*3.1);
        float foxW=.011+.016*foxH;
        foxW*=1.+.75*max(-foxNV.y,0.)+.3*max(foxNV.x,0.);
        foxW*=clamp(-mvPosition.z/5.6,.55,2.6);
        mvPosition.xyz+=foxNV*foxW;
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <fog_pars_fragment>
      ${PALETTE_HEAD}
      void main(){
        gl_FragColor=vec4(FOXMIX(uFoxShadow)*.1+vec3(.004,.004,.009),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

// The scarf is one stroke of a loaded brush, in pure pigment, dragged through the air. Where the
// bristles didn't reach there's no ribbon at all, and it runs out of paint toward the tail, so it
// ends in hairs. A dark wet edge is what's left of the old ink, and only where the paint thins.
export function foxScarfMaterial(boil, depth = 1) {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFoxTone = FOX.tone;
    sh.uniforms.uFoxBoil = boil;
    sh.uniforms.uFoxDepth = { value: depth };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', 'attribute vec3 aTone;attribute float aAlong;uniform vec2 uFoxBoil;varying vec3 vFoxT;varying float vFoxU;\n#include <common>')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFoxT=aTone+vec3(uFoxBoil,0.);vFoxU=aAlong;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', 'uniform mediump sampler2DArray uFoxTone;uniform float uFoxDepth;varying vec3 vFoxT;varying float vFoxU;\n#include <common>')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 foxS=texture(uFoxTone,vFoxT);
        float foxDry=mix(.26,.74,smoothstep(.45,1.,vFoxU));
        if(foxS.a<foxDry)discard;
        // A pale pigment sits high on the film's curve, where a step down hardly shows, so it's
        // pressed harder into its darks to have the range a deep one has for free. Same hue.
        float foxV=max(1.+(foxS.r-.56)*1.35+(foxS.g-.5)*1.25,.14);
        diffuseColor.rgb*=foxV<1.?pow(foxV,uFoxDepth):foxV;
        diffuseColor.rgb=mix(vec3(.005,.005,.012),diffuseColor.rgb,smoothstep(foxDry,foxDry+.2,foxS.a));`);
  };
  m.customProgramCacheKey = () => 'fox-scarf';
  return m;
}

// ---------- smears ----------
// Dry-brush shapes laid along a fast move, in world space, for a drawing or two. One draw while
// any is showing, none otherwise. Rebuilt from scratch each frame they're on.
const QUADS = 112;
export class FoxSmear {
  constructor(parent) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(QUADS * 6 * 3);
    this.uv = new Float32Array(QUADS * 6 * 3);
    this.col = new Float32Array(QUADS * 6 * 4);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aUv', new THREE.BufferAttribute(this.uv, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aC', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      uniforms: { uFoxTone: FOX.tone },
      vertexShader: 'attribute vec3 aUv;attribute vec4 aC;varying vec3 vUv;varying vec4 vC;void main(){vUv=aUv;vC=aC;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
      fragmentShader: `
        uniform mediump sampler2DArray uFoxTone;varying vec3 vUv;varying vec4 vC;
        void main(){
          vec4 s=texture(uFoxTone,vUv);
          // The dash's dry brush fades. A loaded one stays solid paint and runs dry a hair at a time.
          float k=vUv.z<${LAYER.LOADED}.-.5?0.:1.;
          float a=mix(s.a*vC.a,smoothstep(1.-vC.a,1.12-vC.a,s.a*(.5+s.g)),k);
          if(a<.01)discard;
          gl_FragColor=vec4(vC.rgb*(1.+(s.r-.6)*mix(.7,1.3,k)+(s.g-.5)*mix(.8,1.2,k)),a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.matrixWorldAutoUpdate = false;
    m.renderOrder = 4;
    m.visible = false;
    this.mesh = m;
    this.n = 0;
    this.open = false;
    this.warm = 3; // the first frames draw an empty shape, so the shader compiles before it's needed
    parent.add(m);
  }

  begin() { this.n = 0; this.open = false; }

  // Starts a new ribbon.
  lift() { this.open = false; }

  // One cross-section of a ribbon: edge a, edge b, and how far along the brush it is.
  edge(ax, ay, az, bx, by, bz, u, r, g, b, alpha, r2 = r, g2 = g, b2 = b, alpha2 = alpha) {
    const c = this.cur ??= new Float32Array(20);
    const p = this.prev ??= new Float32Array(20);
    c[0] = ax; c[1] = ay; c[2] = az; c[3] = bx; c[4] = by; c[5] = bz; c[6] = u;
    c[7] = r; c[8] = g; c[9] = b; c[10] = alpha; c[11] = r2; c[12] = g2; c[13] = b2; c[14] = alpha2;
    if (this.open && this.n < QUADS) {
      const i = this.n * 6;
      // p.a, p.b, c.b / p.a, c.b, c.a
      this.vert(i, p, 0);
      this.vert(i + 1, p, 1);
      this.vert(i + 2, c, 1);
      this.vert(i + 3, p, 0);
      this.vert(i + 4, c, 1);
      this.vert(i + 5, c, 0);
      this.n += 1;
    }
    p.set(c);
    this.open = true;
  }

  vert(i, e, side) {
    const k = side ? 3 : 0;
    this.pos[i * 3] = e[k]; this.pos[i * 3 + 1] = e[k + 1]; this.pos[i * 3 + 2] = e[k + 2];
    this.uv[i * 3] = e[6]; this.uv[i * 3 + 1] = side ? e[15] + e[16] : e[15]; this.uv[i * 3 + 2] = e[17];
    const q = side ? 11 : 7;
    this.col[i * 4] = e[q]; this.col[i * 4 + 1] = e[q + 1]; this.col[i * 4 + 2] = e[q + 2]; this.col[i * 4 + 3] = e[q + 3];
  }

  // Which row of the dry brush the next ribbon drags. Each gets its own streaks.
  row(v) { this.setBrush(v, 0.5, LAYER.SMEAR); }

  // The same, for the loaded brush: one of its bands, by number.
  loaded(band) { this.setBrush(LOADED_BANDS[band % LOADED_BANDS.length], LOADED_SPAN, LAYER.LOADED); }

  // The fat brush, from a place on its width. Each stroke gets its own stretch of it.
  fat(n) { this.setBrush((n * 0.37) % 0.6, 0.4, LAYER.DAB); }

  setBrush(v, span, layer) {
    const c = this.cur ??= new Float32Array(20);
    const p = this.prev ??= new Float32Array(20);
    c[15] = v; c[16] = span; c[17] = layer;
    p[15] = v; p[16] = span; p[17] = layer;
  }

  end() {
    const m = this.mesh;
    const g = m.geometry;
    if (this.warm > 0) {
      this.warm -= 1;
      if (!this.n) { m.visible = true; g.setDrawRange(0, 0); return; }
    }
    m.visible = this.n > 0;
    if (!this.n) return;
    g.setDrawRange(0, this.n * 6);
    g.attributes.position.needsUpdate = true;
    g.attributes.aUv.needsUpdate = true;
    g.attributes.aC.needsUpdate = true;
  }
}

const tmpC = new THREE.Color();
// The light of the level a height belongs to, for what a smear is painted in.
export function levelLight(y, out = tmpC) {
  const b = FOX.band.value;
  const sm = (a, c, x) => { const t = Math.max(0, Math.min(1, (x - a) / (c - a))); return t * t * (3 - 2 * t); };
  const A = sm(b.x, b.y, y);
  const B = sm(b.z, b.w, y);
  const L = FOX.light.value;
  return out.copy(L[0]).lerp(L[1], A).lerp(L[2], B);
}

// The color of what a fast move throws up: the level's light, pushed toward the hue its own paint
// runs to, because plain pale paint out of the tone curve is just white paper scraps.
const tmpD = new THREE.Color();
const WHITE = new THREE.Color(1, 1, 1);
export function levelDab(y, out = tmpC) {
  levelLight(y, out);
  const b = FOX.band.value;
  const k = y < b.x ? 0 : y < b.z ? 1 : 2;
  // On the Steps only half way, or it's the color of the deck it lands on.
  tmpD.copy(k === 1 ? FOX.warm.value[1] : FOX.cool.value[k]);
  if (k === 1) tmpD.lerp(WHITE, 0.55);
  return out.multiply(tmpD).multiplyScalar(k === 1 ? 0.92 : 0.82);
}

// What a landing throws up is the floor's own paint, deeper than the floor it came off: the level's
// light with its hue pushed twice over. Burnt amber off the Steps, cobalt off the decks.
export function levelFloor(y, out = tmpC) {
  levelLight(y, out);
  const b = FOX.band.value;
  const k = y < b.x ? 0 : y < b.z ? 1 : 2;
  tmpD.copy(k === 1 ? FOX.warm.value[1] : FOX.cool.value[k]);
  return out.multiply(tmpD).multiply(tmpD).multiplyScalar(k === 1 ? 0.13 : k === 0 ? 0.32 : 0.26);
}

// Which way the level's own light is from a figure, for its painted slash. Real lamps and signs
// near it are the shader's business. This is what's left when they're not close: off the neon
// overhead in the street, the nearest lanterns strung from a deck's mast to the spire on the
// Steps, the moon above the clouds. Called a few times a second.
const STREET_KEY = new THREE.Vector3(0.5, 0.62, 0.3).normalize();
const tmpKey = new THREE.Vector3();
export function levelKey(x, y, z, out) {
  const b = FOX.band.value;
  const sm = (a, c, q) => { const t = Math.max(0, Math.min(1, (q - a) / (c - a))); return t * t * (3 - 2 * t); };
  const A = sm(b.x, b.y, y);
  const B = sm(b.z, b.w, y);
  out.copy(STREET_KEY);
  if (A > 0.001 && B < 0.999) {
    let best = 1e12;
    tmpKey.set(-0.2, 0.7, 0.2);
    for (const d of DECKS) {
      // The line goes up and in from the mast. The middle of it stands for all its lanterns.
      const mx = d.mast ? d.mast[0] : d.x;
      const mz = d.mast ? d.mast[2] : d.z;
      const my = d.mast ? d.mast[1] : d.y + 8.5;
      for (const k of [0, 0.4]) {
        const lx = mx * (1 - k); const ly = my + k * 6; const lz = mz * (1 - k);
        const dd = (lx - x) ** 2 + (ly - y) ** 2 + (lz - z) ** 2;
        if (dd < best) { best = dd; tmpKey.set(lx - x, ly - y, lz - z); }
      }
    }
    out.lerp(tmpKey.normalize(), A);
  }
  return out.lerp(FOX.moon, B).normalize();
}
