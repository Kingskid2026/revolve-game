// The things the lore's films need, and three the climb itself shows. All of it is code-built and
// painted with the foxes' own strokes, made once at load so nothing misses the shader precompile,
// and none of it collides or touches the game.
//
//   const props = makeProps(view);   // once, in View's constructor. view is the kit.
//
// Everything is hidden until a film shows it, except what the climb shows by itself:
//   props.seated   the two frozen keepers on the Moon terrace rail. SEATED_KEEPERS below turns them off.
//   props.rags, props.caught, props.iron  on the Coil, whenever it's up: strips of the wrap's own cloth,
//                      whole bound wraps lodged in its ribs, Grandad's harpoons gone clean through it.
//
// Each name is a THREE object, added to the scene, moved and shown with .position, .rotation and
// .visible like any other, some with a few words of their own. props.spots holds the places they
// were built for, so a film can read them instead of knowing the numbers.
//   props.procession   grey keepers on the stair. .path = [[x,y,z],...]; .set({ carriers: 2|4|6|8, loaded, along: metres, down })
//                      .span(carriers): how far along the first has to be with all of them on the path. down: coming back.
//   props.litter       one litter and its wrap. .pose('carried'|'leaning'), .load(bool)
//   props.wraps        long wraps where they're left. .lay([{x,y,z,yaw,tilt,roll,torn},...])
//   props.harpoons     two harpoons leaned up. props.reach: two arms in the siblings' sleeves, to take them
//   props.paper        a lit pane with its hood. .turn(0..2) the figure behind it; .pass(-1..1, or null) the
//                      two masks going by with a wrap; .setFig(x, scale, amount); .rain(0..1)
//   props.niches       the Lantern floor's wall of lamps. .flame(0..1) its one guttering lamp, spots.gutteringLamp
//   props.hooks        the two empty hooks, spots.hooks. props.wallShadow: a fox's shadow, .slide(0..1) across them
//   props.door         the warm door, one cell of the gate. .open(0..1). spots.door, spots.doorStep (for props.wraps)
//   props.doorHand     the small hand. .pose('palm'|'closing'|'closed'|'pull'). Already at the doorway, and
//                      each pose has its own place. 'pull' is fingers on the leaf's edge: they go where it goes.
//                      spots.doorShots: the film's two distances from the door, as { p, l, f }.
//   props.rainless     .set(true) holds the rain, its crowns and the walls' running off, and lets the last
//                      drops off the eaves fall and stop, over about nine seconds. .set(false) gives it all back.
//   props.stairEnds    the old road's ends on each raft. spots.stairEnds: [{raft,x,y,z,dx,dz}], where a chin can rest
//   props.crownSteps   the Crown's last flight. spots.crownRest: where the head comes to lie
//   props.flight       a long flight of stone for the procession. .place(x,y,z,yaw), .pathFrom(x,y,z,metres,yaw)
//                      a path up it. spots.flight: a place clear of everything.
//   props.bellRope     the clapper and the red rope. .bound(bool). spots.bell
//   props.lanterns     paper lanterns lit from inside, for the films: .put(i, x, y, z, size, glow, tilt), .done(n)
//   props.shutters     the street's left wall, its shutters opening floor by floor: .open(k). spots.shutters
//                      .crack(k): just the one over the lit pane, opened a crack. spots.crack
//   props.paper        sits on that wall at the street's level for the films: spots.paperPane
//   props.setPlay(on)  everything the climb shows by itself, on or off.
//   props.showAll(on)  every film prop at once, for a test.
// Shared edit: one line in view.js, `this.props = makeProps(this)`, right after the EnemyView. This file
// wraps enemyView.update (so the rags sit on this frame's bones) and look.update (so the rain stays off).
import * as THREE from 'three';
import { DECKS, RAFTS, TIER_H, bodyHalf } from '/shared/level.js';
import { CONFIG } from '/shared/config.js';
import { coilPoint, coilRadius } from '/shared/coil.js';
import { Climber, LOOKS } from './climber.js';
import { FOX, LAYER, foxInkMaterial, foxMaterial, levelKey } from './fox-paint.js';
import { HALO, PaintSprites } from './painted.js';
import { makeRng, paintFromCanvas } from './brush.js';
import { SKIN } from './paint.js';

// Do the seated keepers show?
export const SEATED_KEEPERS = true;
const SEAT = { x: -11.55, z: -4.6, yaw: 0.33 };

const TAU = Math.PI * 2;
const COIL = CONFIG.coil;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hex = (h, k = 1) => new THREE.Color(h).multiplyScalar(k);

// Same as climber.js: what to feed in, for a color you want on screen in paint that ignores light.
const FILM_IN = [[2.0104, -0.7755, -0.1044], [-0.1711, 1.3243, -0.0150], [-0.0426, -0.2003, 1.2049]];
const FILM_OUT = [[0.6431, 0.3115, 0.0458], [0.0592, 0.9313, 0.0095], [0.0060, 0.0639, 0.9293]];
const filmFit = (y) => { const a = 1 - 0.983729 * y; const b = 0.0245786 - 0.432951 * y; const c = -0.000090537 - 0.238081 * y; return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a); };
function film(color, k = 1) {
  const t = new THREE.Color(color).multiplyScalar(k);
  const v = [t.r, t.g, t.b].map((x) => Math.max(1e-4, Math.min(0.985, x)));
  const x = FILM_OUT.map((r) => filmFit(r[0] * v[0] + r[1] * v[1] + r[2] * v[2]));
  const c = FILM_IN.map((r) => (r[0] * x[0] + r[1] * x[1] + r[2] * x[2]) * (0.6 / 1.05));
  t.r = c[0]; t.g = c[1]; t.b = c[2];
  return t;
}

// ---------- a painted soup, as climber.js builds its figure ----------
// Flat facets with the three hard tones of the same painter's light, each corner reading the foxes'
// stroke tiles through an unwrap, so a stroke runs along whatever it lands on.
const KEY = new THREE.Vector3(-0.38, 0.68, 0.62).normalize();
const tA = new THREE.Vector3();
const tB = new THREE.Vector3();
const tN = new THREE.Vector3();
const tP = new THREE.Vector3();
class Soup {
  constructor(seed = 11) {
    this.pos = []; this.col = []; this.glow = []; this.tone = [];
    this.seed = seed;
    this.center = [0, 0, 0];
    this.g = 0.3;
    this.contrast = 0.7;
    this.jitter = 0.18;
    this.layer = LAYER.LIMB;
    this.uvScale = 1;
    this.xf = null;
  }

  rnd() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }

  unwrap(p) {
    const k = this.uvScale;
    return [(p[0] + p[2] * 0.7) * k, p[1] * k + p[2] * 0.3 * k, this.layer];
  }

  // A flat polygon. o: { flat: no painter's tones, g, uvs: [[u,v,layer],...] per corner, contrast, center }
  face(pts0, color, o = {}) {
    const pts = this.xf ? pts0.map((p) => tP.set(p[0], p[1], p[2]).applyMatrix4(this.xf).toArray()) : pts0;
    const center = this.xf ? tP.set(...(o.center ?? this.center)).applyMatrix4(this.xf).toArray() : (o.center ?? this.center);
    const [a, b, c] = pts;
    const c0 = new THREE.Color(color);
    tA.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    tB.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    tN.crossVectors(tA, tB).normalize();
    const out = (a[0] - center[0]) * tN.x + (a[1] - center[1]) * tN.y + (a[2] - center[2]) * tN.z;
    const flip = out < 0;
    if (flip) tN.negate();
    if (!o.flat) {
      const k = o.contrast ?? this.contrast;
      const lit = tN.dot(KEY);
      if (lit > 0.58) c0.multiplyScalar(1 + 0.3 * k);
      else if (lit < 0.1) { c0.r *= 1 - 0.5 * k; c0.g *= 1 - 0.48 * k; c0.b *= 1 - 0.32 * k; }
      c0.multiplyScalar(1 + (this.rnd() - 0.5) * (o.jitter ?? this.jitter) * k);
    }
    const uvs = o.uvs ?? pts0.map((p) => this.unwrap(p));
    const g = o.g ?? this.g;
    for (let i = 1; i < pts.length - 1; i++) {
      for (const k of flip ? [0, i + 1, i] : [0, i, i + 1]) {
        const p = pts[k];
        this.pos.push(p[0], p[1], p[2]);
        this.col.push(c0.r, c0.g, c0.b);
        this.tone.push(uvs[k][0], uvs[k][1], uvs[k][2]);
        this.glow.push(g);
      }
    }
  }

  block(x, y, z, sx, sy, sz, color, o = {}) {
    const X = sx / 2; const Y = sy / 2; const Z = sz / 2;
    const top = o.top ?? 1;
    const p = (a, b, c) => [x + a * X * (b > 0 ? top : 1), y + b * Y, z + c * Z * (b > 0 ? top : 1)];
    const O = { ...o, center: [x, y, z] };
    this.face([p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], color, O);
    this.face([p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)], color, O);
    this.face([p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)], color, O);
    this.face([p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], color, O);
    this.face([p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)], color, O);
    this.face([p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], color, O);
  }

  // A tube along a list of points. radii(k): [across, up] at that point. color(k, i): each facet.
  // up: which way "up" is, for the flat of it. Strokes run along it. caps: closes the two ends.
  tube(path, radii, n, color, o = {}) {
    const up0 = new THREE.Vector3(...(o.up ?? [0, 1, 0]));
    const rings = [];
    const T = new THREE.Vector3();
    const A = new THREE.Vector3();
    const B = new THREE.Vector3();
    let along = o.alongFrom ?? 0;
    const alongs = [];
    for (let k = 0; k < path.length; k++) {
      const p0 = path[Math.max(0, k - 1)];
      const p1 = path[Math.min(path.length - 1, k + 1)];
      T.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
      A.crossVectors(up0, T);
      if (A.lengthSq() < 1e-4) A.set(1, 0, 0);
      A.normalize();
      B.crossVectors(T, A).normalize();
      const [ra, rb] = typeof radii === 'function' ? radii(k) : [radii, radii];
      const ring = [];
      for (let i = 0; i < n; i++) {
        const a = ((i + (o.turn ?? 0)) / n) * TAU;
        const c = Math.cos(a) * ra; const s = Math.sin(a) * rb;
        ring.push([path[k][0] + A.x * c + B.x * s, path[k][1] + A.y * c + B.y * s, path[k][2] + A.z * c + B.z * s]);
      }
      rings.push(ring);
      if (k) along += Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1], path[k][2] - path[k - 1][2]);
      alongs.push(along);
    }
    const layer = o.layer ?? this.layer;
    const us = o.uvAlong ?? 0.6;
    const vs = o.uvRound ?? 0.5;
    const uv = (k, i) => (o.lengthwise ? [alongs[k] * us, (i / n) * vs + (o.uvOff ?? 0), layer] : [(i / n) * vs + (o.uvOff ?? 0), alongs[k] * us, layer]);
    for (let k = 0; k < path.length - 1; k++) {
      const center = [(path[k][0] + path[k + 1][0]) / 2, (path[k][1] + path[k + 1][1]) / 2, (path[k][2] + path[k + 1][2]) / 2];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const c = typeof color === 'function' ? color(k, i) : color;
        if (c === null) continue;
        this.face([rings[k][i], rings[k + 1][i], rings[k + 1][j], rings[k][j]], c, { ...o, center, uvs: [uv(k, i), uv(k + 1, i), uv(k + 1, i + 1), uv(k, i + 1)] });
      }
    }
    if (o.caps) {
      for (const k of [0, path.length - 1]) {
        const c = typeof color === 'function' ? color(Math.min(k, path.length - 2), 0) : color;
        const center = k ? path[k - 1] : path[1];
        for (let i = 0; i < n; i++) this.face([path[k], rings[k][i], rings[k][(i + 1) % n]], c, { ...o, center, uvs: [uv(k, 0), uv(k, i), uv(k, i + 1)] });
      }
    }
    return rings;
  }

  // A flat ribbon along a path, each point [x,y,z], widened along `across`, narrowing by width(k).
  ribbon(path, across, width, color, o = {}) {
    let along = o.alongFrom ?? this.rnd() * 3;
    for (let k = 0; k < path.length - 1; k++) {
      const a = path[k]; const b = path[k + 1];
      const wa = width(k); const wb = width(k + 1);
      const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const us = o.uvAlong ?? 0.7;
      const v0 = o.v0 ?? 0.1;
      const vs = o.vSpan ?? 0.25;
      const uvs = [[along * us, v0, o.layer ?? LAYER.SCARF], [along * us, v0 + vs, o.layer ?? LAYER.SCARF], [(along + d) * us, v0 + vs, o.layer ?? LAYER.SCARF], [(along + d) * us, v0, o.layer ?? LAYER.SCARF]];
      along += d;
      const c = typeof color === 'function' ? color(k) : color;
      this.face(
        [[a[0] - across[0] * wa, a[1] - across[1] * wa, a[2] - across[2] * wa], [a[0] + across[0] * wa, a[1] + across[1] * wa, a[2] + across[2] * wa], [b[0] + across[0] * wb, b[1] + across[1] * wb, b[2] + across[2] * wb], [b[0] - across[0] * wb, b[1] - across[1] * wb, b[2] - across[2] * wb]],
        c,
        { ...o, uvs, center: o.center ?? [(a[0] + b[0]) / 2 - (o.side?.[0] ?? 0), (a[1] + b[1]) / 2 - (o.side?.[1] ?? 0), (a[2] + b[2]) / 2 - (o.side?.[2] ?? 0)] },
      );
    }
  }

  count() { return this.pos.length / 3; }

  // Smooth normals by position, for the outline to grow along and the fox shader's round light.
  arrays() {
    const n = this.pos.length / 3;
    const aN = new Float32Array(n * 3);
    const sum = new Map();
    const key = (i) => `${Math.round(this.pos[i] * 800)},${Math.round(this.pos[i + 1] * 800)},${Math.round(this.pos[i + 2] * 800)}`;
    for (let i = 0; i < n; i += 3) {
      const j = i * 3;
      tA.set(this.pos[j + 3] - this.pos[j], this.pos[j + 4] - this.pos[j + 1], this.pos[j + 5] - this.pos[j + 2]);
      tB.set(this.pos[j + 6] - this.pos[j], this.pos[j + 7] - this.pos[j + 1], this.pos[j + 8] - this.pos[j + 2]);
      tN.crossVectors(tA, tB);
      for (const v of [j, j + 3, j + 6]) {
        const k = key(v);
        const e = sum.get(k) ?? [0, 0, 0];
        e[0] += tN.x; e[1] += tN.y; e[2] += tN.z;
        sum.set(k, e);
      }
    }
    for (let i = 0; i < n; i++) {
      const e = sum.get(key(i * 3));
      const l = Math.hypot(e[0], e[1], e[2]) || 1;
      aN[i * 3] = e[0] / l; aN[i * 3 + 1] = e[1] / l; aN[i * 3 + 2] = e[2] / l;
    }
    return { position: new Float32Array(this.pos), color: new Float32Array(this.col), aGlow: new Float32Array(this.glow), aTone: new Float32Array(this.tone), aN };
  }

  build() { return toGeometry(this.arrays()); }
}

function toGeometry(a) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('color', new THREE.BufferAttribute(a.color, 3));
  g.setAttribute('aGlow', new THREE.BufferAttribute(a.aGlow, 1));
  g.setAttribute('aTone', new THREE.BufferAttribute(a.aTone, 3));
  g.setAttribute('aN', new THREE.BufferAttribute(a.aN, 3));
  return g;
}

function joinArrays(list) {
  const out = {};
  for (const k of ['position', 'color', 'aGlow', 'aTone', 'aN']) {
    const n = list.reduce((s, a) => s + a[k].length, 0);
    const arr = new Float32Array(n);
    let at = 0;
    for (const a of list) { arr.set(a[k], at); at += a[k].length; }
    out[k] = arr;
  }
  return out;
}

// ---------- the materials ----------
// The foxes' own paint, and the same thing for instances: only where a figure's feet are and its
// middle come from a different matrix. One program for each, whatever's drawn with them.
const NO_SMEAR = { value: new THREE.Vector3() };
const STILL = { value: new THREE.Vector2() };
const INST_Y = 'modelMatrix[3][1]';
function paintMaterial(boil = STILL, key = { value: new THREE.Vector3(0, 1, 0) }, dull = 0) {
  const fox = foxMaterial(boil, NO_SMEAR, key);
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, emissive: 0x14151f });
  m.onBeforeCompile = (sh, r) => {
    fox.onBeforeCompile(sh, r);
    // Orange and cyan belong to the siblings. dull: whatever lamp a slash is from, it lands as old slate.
    sh.uniforms.uPropDull = { value: dull };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', 'uniform float uPropDull;\n#include <common>')
      .replace('foxLit=mix(foxLit,foxKC*(', 'foxKC=mix(foxKC,vec3(.42,.44,.52),uPropDull);foxLit=mix(foxLit,foxKC*(');
    sh.vertexShader = sh.vertexShader
      .replaceAll(INST_Y, 'foxY')
      .replace('(modelViewMatrix*vec4(0.,.85,0.,1.))', 'foxMid')
      .replace('#include <common>', `#ifdef USE_INSTANCING
        #define foxY (modelMatrix*instanceMatrix)[3][1]
        #define foxMid (modelViewMatrix*instanceMatrix*vec4(0.,.85,0.,1.))
        #else
        #define foxY modelMatrix[3][1]
        #define foxMid (modelViewMatrix*vec4(0.,.85,0.,1.))
        #endif
        #include <common>`);
  };
  m.customProgramCacheKey = () => 'prop-paint';
  m.keyU = key;
  return m;
}
function inkMaterial(boil = STILL) {
  const m = foxInkMaterial(boil, NO_SMEAR);
  m.vertexShader = m.vertexShader
    .replaceAll(INST_Y, 'foxY')
    .replace('normalize(normalMatrix*objectNormal)', 'normalize(normalMatrix*foxTurn*objectNormal)')
    .replace('#include <common>', `#ifdef USE_INSTANCING
      #define foxY (modelMatrix*instanceMatrix)[3][1]
      #define foxTurn mat3(instanceMatrix)
      #else
      #define foxY modelMatrix[3][1]
      #define foxTurn mat3(1.)
      #endif
      #include <common>`);
  return m;
}

// What the world's own stone is made of: the sheets and the mood read it by where it stands, so it
// takes the paint of whatever place it's in with no work here. The program's already compiled.
function findStone(world) {
  let found = null;
  world.group.traverse((o) => {
    if (!found && o.isMesh && o.material?.customProgramCacheKey?.() === 'lit-false-false') found = o.material;
  });
  return found;
}
const STONE_SKIN = SKIN.STONE;
class Stone {
  constructor() { this.p = []; this.n = []; this.c = []; this.s = []; this.skin = STONE_SKIN; }

  quad(a, b, c, d, col, center, col2 = col) {
    tA.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    tB.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    tN.crossVectors(tA, tB).normalize();
    let P = [a, b, c, d];
    let C = [col, col, col2, col2];
    if ((a[0] - center[0]) * tN.x + (a[1] - center[1]) * tN.y + (a[2] - center[2]) * tN.z < 0) { tN.negate(); P = [a, d, c, b]; C = [col, col2, col2, col]; }
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.p.push(...P[i]);
      this.n.push(tN.x, tN.y, tN.z);
      this.c.push(C[i].r, C[i].g, C[i].b);
      this.s.push(this.skin);
    }
  }

  // A box in a frame: o is the origin, x and z its two level directions. Sizes along each.
  box(o, x, z, x0, x1, y0, y1, z0, z1, col, top = col) {
    const P = (a, b, c) => [o[0] + x[0] * a + z[0] * c, o[1] + b, o[2] + x[2] * a + z[2] * c];
    const center = P((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.quad(P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1), top, center);
    this.quad(P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0), col, center);
    this.quad(P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1), col, center);
    this.quad(P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0), col, center);
    this.quad(P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1), P(x1, y1, z0), col, center);
    this.quad(P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1), col, center);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aSkin', new THREE.Float32BufferAttribute(this.s, 1));
    return g;
  }
}

// ---------- the keepers: the same figure as the foxes ----------
// Same mask, same hood and robe. Grey scarf, no lit eyes, so cyan and orange stay the siblings' own.
const KEEPER_SLOT = LOOKS.length;
LOOKS.push({ ...LOOKS[0], scarf: 0x8c8d94, scarfDepth: 1, ribbons: 1, line: 0x585c6c, slit: 0x07080e, hot: 0x0c0d16, robe: 0x41476e, hood: 0x4c5278, hem: 0x8f8ba0 });

const POSE = { bodyY: 0.5, bodyZ: 0, lean: 0, roll: 0, twist: 0, headPitch: 0, headYaw: 0, headRoll: 0, armLf: 0, armLs: 0.1, armRf: 0, armRs: 0.1, legLf: 0, legRf: 0, legS: 0, earL: 0, earR: 0, earOut: 0 };

function bakeFigure(rig, pose, { only = null } = {}) {
  const P = { ...POSE, ...pose };
  rig.root.position.set(0, 0, 0);
  rig.root.rotation.set(0, 0, 0);
  rig.body.position.set(0, P.bodyY, P.bodyZ);
  rig.body.rotation.set(P.lean, P.twist, P.roll);
  rig.body.scale.set(1, 1, 1);
  rig.head.rotation.set(P.headPitch, P.headYaw, P.headRoll);
  rig.armL.rotation.set(-P.armLf, 0, P.armLs);
  rig.armR.rotation.set(-P.armRf, 0, -P.armRs);
  rig.legL.rotation.set(-P.legLf, 0, P.legS);
  rig.legR.rotation.set(-P.legRf, 0, -P.legS);
  rig.earL.rotation.set(-P.earL, 0, -P.earOut);
  rig.earR.rotation.set(-P.earR, 0, P.earOut);
  rig.root.updateMatrixWorld(true);
  const { skeleton, parts } = rig;
  const Ms = skeleton.bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, skeleton.boneInverses[i]));
  const Rs = Ms.map((m) => new THREE.Matrix3().setFromMatrix4(m));
  const src = parts.position;
  const { color, aGlow, aTone, aN, skinIndex, skinWeight } = parts.shared;
  const count = src.length / 3;
  const keep = [];
  for (let i = 0; i < count; i += 3) if (!only || only(skinIndex.array[i * 4])) keep.push(i);
  const n = keep.length * 3;
  const out = { position: new Float32Array(n * 3), color: new Float32Array(n * 3), aGlow: new Float32Array(n), aTone: new Float32Array(n * 3), aN: new Float32Array(n * 3) };
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const N = new THREE.Vector3();
  let at = 0;
  for (const i0 of keep) {
    for (let i = i0; i < i0 + 3; i++) {
      const a = skinIndex.array[i * 4]; const b = skinIndex.array[i * 4 + 1];
      const wa = skinWeight.array[i * 4]; const wb = skinWeight.array[i * 4 + 1];
      v.fromArray(src, i * 3);
      w.copy(v).applyMatrix4(Ms[a]).multiplyScalar(wa);
      if (wb > 0) w.addScaledVector(tP.copy(v).applyMatrix4(Ms[b]), wb);
      w.toArray(out.position, at * 3);
      N.fromArray(aN.array, i * 3).applyMatrix3(Rs[a]).normalize().toArray(out.aN, at * 3);
      out.color.set([color.array[i * 3], color.array[i * 3 + 1], color.array[i * 3 + 2]], at * 3);
      out.aTone.set([aTone.array[i * 3], aTone.array[i * 3 + 1], aTone.array[i * 3 + 2]], at * 3);
      out.aGlow[at] = aGlow.array[i];
      at += 1;
    }
  }
  return out;
}

// The grey scarf's tail, off the knot at the nape, hanging as cloth does when nobody's running.
function scarfTail(rig, pose, seed, stiff = 0) {
  const s = new Soup(seed);
  const P = { ...POSE, ...pose };
  const m = new THREE.Matrix4().compose(new THREE.Vector3(0, P.bodyY, P.bodyZ), new THREE.Quaternion().setFromEuler(new THREE.Euler(P.lean, P.twist, P.roll)), new THREE.Vector3(1, 1, 1));
  s.xf = m;
  const grey = film(0x8c8d94, 0.92);
  const wob = (k) => Math.sin(k * 1.9 + seed) * 0.03;
  const path = [];
  for (let k = 0; k < 6; k++) {
    const q = k / 5;
    path.push([0.1 + wob(k) + q * 0.04, 0.39 - q * (0.62 - stiff * 0.2), -0.22 - q * (0.06 + stiff * 0.34) - q * q * 0.05]);
  }
  s.g = 0.88;
  s.ribbon(path, [1, 0, 0], (k) => 0.05 * (1 - (k / 5) * 0.45), grey, { flat: true, side: [0, 0, 1], layer: LAYER.SCARF });
  return s.arrays();
}

// Frost: on whatever faces up or into the wind, a facet at a time, with a little of the paint's own
// value showing. Rime holds its value in any light, so it goes well toward pure pigment.
function frost(a, seed, amount = 1) {
  const white = film(0xc4cfdf, 0.66);
  const blue = film(0x8ea4c6, 0.58);
  const c = new THREE.Color();
  const n = a.position.length / 3;
  const hash = (i) => { const q = Math.sin(a.position[i * 3] * 12.9 + a.position[i * 3 + 1] * 78.2 + a.position[i * 3 + 2] * 37.7 + seed) * 43758.5; return q - Math.floor(q); };
  for (let i = 0; i < n; i += 3) {
    const g = a.aGlow[i];
    // The eyes stay holes: ice doesn't fill ink.
    if (g > 0.95 && a.color[i * 3] + a.color[i * 3 + 1] + a.color[i * 3 + 2] < 0.03) continue;
    // A mask under frost keeps a ghost of its red, so it's still that mask.
    const pigment = g > 0.8 ? 0.62 : 1;
    for (let j = i; j < i + 3; j++) {
      const ny = a.aN[j * 3 + 1];
      const h = hash(j);
      // Upward and windward go white, by the round of the form, so the strokes carve it and not
      // the facets. Everything else is dusted, so the whole figure's gone pale.
      const k = Math.max(sstep(-0.35, 0.5, ny + a.aN[j * 3 + 2] * 0.2 + (h - 0.5) * 0.3), 0.34 + h * 0.1) * amount;
      c.copy(blue).lerp(white, clamp01(ny * 0.6 + 0.45 + (h - 0.5) * 0.3));
      a.color[j * 3] += (c.r - a.color[j * 3]) * k * pigment;
      a.color[j * 3 + 1] += (c.g - a.color[j * 3 + 1]) * k * pigment;
      a.color[j * 3 + 2] += (c.b - a.color[j * 3 + 2]) * k * pigment;
      a.aGlow[j] = Math.max(g, 0.2 + 0.62 * k);
    }
  }
  return a;
}

// Feathers of hoar frost, grown out of the figure's own surface where it faces up and into the
// wind, each a few sharp shards. They're on it, not near it, whatever pose it's frozen in.
function hoarShards(s, a, rnd, count) {
  const white = film(0xd0dae8, 0.7);
  const blue = film(0x9fb2cf, 0.62);
  s.g = 0.82;
  const uvs = [[0.2, 0.2, LAYER.DAB], [0.3, 0.2, LAYER.DAB], [0.25, 0.3, LAYER.DAB]];
  const n = a.position.length / 3;
  let made = 0;
  for (let tries = 0; tries < count * 60 && made < count; tries++) {
    const i = Math.floor(rnd() * n);
    const nx = a.aN[i * 3]; const ny = a.aN[i * 3 + 1]; const nz = a.aN[i * 3 + 2];
    if (ny + nz * 0.5 < 0.35) continue;
    made += 1;
    const x = a.position[i * 3]; const y = a.position[i * 3 + 1]; const z = a.position[i * 3 + 2];
    // Mostly the way the wind comes: from in front of them, over the shoulder.
    const dx = nx * 0.5 + (rnd() - 0.5) * 0.3; const dy = ny * 0.5 + 0.1; const dz = nz * 0.5 + 0.55;
    const dl = Math.hypot(dx, dy, dz) || 1;
    for (let k = 0; k < 3; k++) {
      const l = (0.05 + rnd() * 0.075) * (k ? 0.7 : 1);
      const w = 0.012 + rnd() * 0.01;
      const j = () => (rnd() - 0.5) * 0.035;
      const b = [x + j(), y + j(), z + j()];
      const tip = [b[0] + (dx / dl) * l + j(), b[1] + (dy / dl) * l + j() * 0.5, b[2] + (dz / dl) * l + j()];
      s.face([[b[0] - w, b[1], b[2] - w * 0.4], [b[0] + w, b[1], b[2] + w * 0.4], tip], rnd() > 0.35 ? white : blue, { flat: true, center: [b[0], b[1], b[2] - 0.2], uvs });
    }
  }
}

// ---------- the long wrap ----------
// A body, wound in one long strip. The same cloth on the litter, on a doorstep and in the Coil.
const LINEN = [0x9c9482, 0x8e8675, 0xa8a08c, 0x7a7363];
const STAIN = 0x5e4a3e;
// The same linen as it reads from a raft, in the cold light up there: its own warm cream against the
// white and cobalt of the bones. Round a far wrap's body, from its top to its underside.
const CLOTH = [0xd2c8ae, 0xbeb49a, 0xe0d6be, 0xa89e84];
const FORM = [1.04, 1.1, 1.04, 0.88, 0.7, 0.58, 0.7, 0.88];
const tA2 = new THREE.Color();
const CORD = 0x4a2a22;
function wrapPath() {
  // From the feet to the crown, along +z, y up. The shape under the cloth: [z, half width, half height, y].
  return [
    [-0.8, 0.07, 0.06, 0.07], [-0.72, 0.12, 0.09, 0.1], [-0.52, 0.125, 0.1, 0.11], [-0.3, 0.16, 0.115, 0.125],
    [-0.08, 0.2, 0.125, 0.135], [0.1, 0.225, 0.14, 0.15], [0.3, 0.24, 0.15, 0.155], [0.46, 0.215, 0.135, 0.145],
    [0.55, 0.11, 0.09, 0.115], [0.62, 0.115, 0.1, 0.125], [0.74, 0.125, 0.115, 0.135], [0.82, 0.075, 0.08, 0.13],
  ];
}
function addWrap(s, { torn = false, seed = 1, cord = 0.012, far = false } = {}) {
  const rnd = makeRng(1000 + seed);
  const P = wrapPath();
  // Seen from another raft: fuller shoulders and a harder neck, so it's still somebody.
  if (far) { for (const k of [4, 5, 6, 7]) { P[k][1] *= 1.16; P[k][2] *= 1.08; } P[8][1] *= 0.72; P[8][2] *= 0.8; P[9][1] *= 1.05; }
  const path = P.map(([z, , , y]) => [0, y + (rnd() - 0.5) * 0.008, z]);
  s.g = 0.48;
  s.contrast = 0.85;
  const n = 8;
  // The strip goes round on a slant, so each facet's value steps along a spiral.
  const color = (k, i) => {
    if (torn && k >= 4 && k <= 7 && (i === 1 || i === 2 || (k < 7 && i === 3))) return null;
    const band = (k * 2 + i + seed) % 4;
    const stain = !torn && ((k === 5 && i === 6) || (k === 4 && i === 5)) ? STAIN : null;
    if (far) return tA2.set(stain ?? CLOTH[band]).multiplyScalar(FORM[i % 8]).clone();
    return stain ?? LINEN[band];
  };
  if (far) s.g = 0.72;
  s.tube(path, (k) => [P[k][1], P[k][2]], n, color, { caps: true, flat: far, layer: LAYER.SCARF, uvRound: 0.5, uvAlong: 0.9, uvOff: seed * 0.37, turn: 0.5, jitter: 0.12 });
  // Two cords, tied by somebody careful, and the end of one left long.
  for (const k of [2, 9]) {
    const r = [P[k][1] + 0.012, P[k][2] + 0.012];
    const z = P[k][0]; const y = path[k][1];
    const ring = [];
    for (let i = 0; i <= 8; i++) ring.push([Math.cos((i / 8) * TAU) * r[0], y + Math.sin((i / 8) * TAU) * r[1], z]);
    s.g = 0.5;
    s.tube(ring, cord, 3, CORD, { up: [0, 0, 1], contrast: 0.4, layer: LAYER.LIMB });
  }
  const knot = [P[9][1] * 0.7, path[9][1] + P[9][2] * 0.8, P[9][0]];
  s.g = 0.55;
  s.tube([knot, [knot[0] + 0.05, knot[1] - 0.02, knot[2] + 0.03], [knot[0] + 0.12, knot[1] - 0.07, knot[2] + 0.05], [knot[0] + 0.17, knot[1] - 0.14, knot[2] + 0.02]], cord * 0.85, 3, CORD, { contrast: 0.4 });
  if (torn) {
    // Opened from inside: the dark where it was, and the strip's ends curling out and away.
    const inner = 0x14100e;
    s.g = 0.1;
    s.tube([[0, path[4][1], P[4][0]], [0, path[7][1], P[7][0]]], (k) => [P[k ? 7 : 4][1] * 0.82, P[k ? 7 : 4][2] * 0.82], 6, inner, { caps: true, flat: true });
    s.g = 0.5;
    for (let i = 0; i < 6; i++) {
      const z = P[4][0] + (P[7][0] - P[4][0]) * (i / 5);
      const sd = i % 2 ? 1 : -1;
      const b = [sd * 0.14, 0.27, z];
      const pts = [b];
      const l = 0.16 + rnd() * 0.16;
      for (let k = 1; k <= 4; k++) { const q = k / 4; pts.push([b[0] + sd * q * l, b[1] + Math.sin(q * 2.2) * 0.07 - q * q * 0.1, b[2] + q * (rnd() - 0.5) * 0.08]); }
      s.ribbon(pts, [0, 0, 1], (k) => 0.04 * (1 - k * 0.2), LINEN[i % 4], { side: [0, -1, 0], jitter: 0.3 });
    }
  }
  s.contrast = 0.7;
}

// ---------- the litter ----------
// Two poles and six slats, worn pale where hands go, lashed with the family's red. A folded paper
// charm hangs from the front, the one thing on it nobody needed.
function addLitter(s) {
  const W = 0.34; const L = 1.5;
  const wood = 0x4a3528;
  const worn = 0x8f7a60;
  s.layer = LAYER.ROBE;
  s.g = 0.34;
  for (const sd of [-1, 1]) {
    s.tube([[sd * W, 0, -L], [sd * W, 0.012, -L * 0.9], [sd * W, 0, -L * 0.6], [sd * W, 0, 0], [sd * W, 0, L * 0.6], [sd * W, 0.012, L * 0.9], [sd * W, 0, L]], 0.028, 5, (k) => (k === 0 || k === 5 ? worn : k === 1 || k === 4 ? worn : wood), { caps: true, up: [0, 1, 0], layer: LAYER.LIMB, contrast: 0.8 });
  }
  for (let i = 0; i < 7; i++) {
    const z = -0.85 + (i / 6) * 1.7;
    s.block(0, 0.02, z, W * 2 + 0.05, 0.022, 0.1, i % 2 ? wood : 0x57402e, { contrast: 0.8 });
    for (const sd of [-1, 1]) {
      s.block(sd * W, 0.012, z, 0.075, 0.075, 0.05, 0x8e2418, { contrast: 0.5, g: 0.5 });
    }
  }
  // The charm.
  const f = [0.32, -0.02, 1.35];
  s.tube([[W, -0.01, 1.35], f, [f[0], -0.09, f[2]]], 0.006, 3, CORD, { contrast: 0.2 });
  s.g = 0.7;
  s.face([[f[0] - 0.035, -0.09, f[2] - 0.004], [f[0] + 0.035, -0.09, f[2] + 0.004], [f[0] + 0.035, -0.23, f[2] + 0.004], [f[0] - 0.035, -0.23, f[2] - 0.004]], film(0xd8ceb4, 0.9), { flat: true, center: [f[0], -0.15, f[2] + 1], uvs: [[0, 0, LAYER.SCARF], [0.2, 0, LAYER.SCARF], [0.2, 0.2, LAYER.SCARF], [0, 0.2, LAYER.SCARF]] });
  s.face([[f[0] - 0.012, -0.11, f[2] + 0.006], [f[0] + 0.012, -0.11, f[2] + 0.006], [f[0] + 0.012, -0.2, f[2] + 0.006], [f[0] - 0.012, -0.2, f[2] + 0.006]], film(0x8e2418), { flat: true, center: [f[0], -0.15, f[2] + 1], uvs: [[0, 0, LAYER.SCARF], [0.1, 0, LAYER.SCARF], [0.1, 0.1, LAYER.SCARF], [0, 0.1, LAYER.SCARF]] });
  s.layer = LAYER.LIMB;
}

// ---------- iron ----------
// A harpoon of the kind Grandad forged: a long square shaft, a barbed head, a ring at the tail.
// Rust in hard patches, dark iron between. Length 1, along +z, with the point at z = 1.
const RUST = [0x6a341c, 0x4e2a1a, 0x7c4426, 0x3a2622, 0x2c2428];
function addHarpoon(s, m, { barbs = true } = {}) {
  s.xf = m;
  s.layer = LAYER.ROBE;
  s.g = 0.42;
  s.contrast = 1;
  const r = 0.016;
  const color = (k, i) => RUST[(k * 3 + i * 2) % RUST.length];
  const path = [];
  for (let k = 0; k <= 7; k++) path.push([0, 0, k / 7 * 0.82]);
  s.tube(path, () => [r, r], 4, color, { up: [0, 1, 0], turn: 0.5, caps: true, layer: LAYER.ROBE, uvAlong: 0.8, jitter: 0.3 });
  // The head: a leaf of beaten iron, two barbs thrown back.
  const iron = 0x4a4048;
  const y = 0.012;
  s.face([[0, 0, 1], [0.05, 0, 0.84], [0, y, 0.8], [-0.05, 0, 0.84]], iron, { center: [0, -0.1, 0.9] });
  s.face([[0, 0, 1], [0.05, 0, 0.84], [0, -y, 0.8], [-0.05, 0, 0.84]], 0x6a3a26, { center: [0, 0.1, 0.9] });
  if (barbs) {
    for (const sd of [-1, 1]) s.face([[sd * 0.012, 0, 0.8], [sd * 0.075, 0, 0.72], [sd * 0.012, 0, 0.74]], 0x5a2c1a, { center: [0, 1, 0.76], contrast: 0.4 });
  }
  // Bindings, and the ring the cable's made off to.
  for (const z of [0.12, 0.26]) s.block(0, 0, z, 0.042, 0.042, 0.022, 0x2c2428, { contrast: 0.8 });
  const ring = [];
  for (let i = 0; i <= 8; i++) ring.push([0, Math.cos((i / 8) * TAU) * 0.024, -0.02 + Math.sin((i / 8) * TAU) * 0.024]);
  s.tube(ring, 0.0045, 3, 0x38302e, { up: [1, 0, 0], contrast: 0.5 });
  s.xf = null;
  s.layer = LAYER.LIMB;
  s.contrast = 0.7;
}

// ---------- the Coil's rags and iron ----------
// In a space where x runs across the body, y away from its back, z toward its head. x and y are the
// body's radius there. Rags' z is the gap from one rib to the next, as the ribs' own is; the bound
// wraps' and the iron's is the radius, so they keep their shape. Nothing on the top of the back: riders walk there.
//
// The cloth is the wrap's own, bound with the same red-brown cord, with a pen line and a shadowed
// inner side, so it comes away from the white of the bones.
const CLOTH_DARK = 0x5a5244;
const clothFace = (seed) => (k, i) => {
  // The inner side: the same bands in shadow, so a swag seen from inside the ring is still the cloth.
  if (i === 2) return tA2.set(CLOTH[(k * 2 + seed) % 4]).multiplyScalar(0.56).clone();
  if (i !== 0) return CLOTH_DARK;
  return CLOTH[(k * 2 + seed) % 4];
};
// A tongue of it, narrow, hanging limp from wherever it's torn off, with an uneven edge and a point.
function addTail(s, { sd = 1, x, y, z, len, w, seed }) {
  const rnd = makeRng(5000 + seed);
  const SEG = Math.max(5, Math.round(len * 9));
  const ph = rnd() * 6;
  const path = [];
  const widths = [];
  for (let k = 0; k <= SEG; k++) {
    const q = k / SEG;
    path.push([x + sd * Math.sin(q * 3.4 + ph) * 0.05, y - q * len, z + Math.sin(q * 4.3 + ph) * 0.06 + q * 0.06]);
    widths.push(w * ((1 - q ** 1.5 * 0.9) * (1 + Math.sin(k * 2.3 + ph) * 0.22 + (rnd() - 0.5) * 0.22)));
  }
  s.tube(path, (k) => [widths[k] * 1.414, 0.014], 4, clothFace(seed), { flat: true, up: [sd, 0, 0], turn: 0.5, layer: LAYER.SCARF, uvAlong: 0.3, uvRound: 0.4, uvOff: seed * 0.31 });
}
// A length of it slung from one rib to the next and sagging between, as cloth will: this is the shape
// that says cloth and not boards. Cord round the rib at each end, and its lower edge coming apart.
function addSwag(s, { sd = 1, from, to, sag, w, seed, tails = 3, tailLen = 0.7 }) {
  const rnd = makeRng(6000 + seed);
  const SEG = 12;
  const path = [];
  const widths = [];
  for (let k = 0; k <= SEG; k++) {
    const q = k / SEG;
    const d = 4 * q * (1 - q);
    path.push([from[0] + (to[0] - from[0]) * q + sd * d * 0.04, from[1] + (to[1] - from[1]) * q - sag * d, from[2] + (to[2] - from[2]) * q]);
    widths.push(w * (0.55 + d * 0.55 + (rnd() - 0.5) * 0.24));
  }
  const dir = new THREE.Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]).normalize();
  const up = new THREE.Vector3(0, -1, 0).cross(dir).normalize();
  s.g = 0.74;
  s.tube(path, (k) => [widths[k] * 1.414, 0.016], 4, clothFace(seed), { flat: true, up: up.toArray(), turn: 0.5, caps: true, layer: LAYER.SCARF, uvAlong: 0.28, uvRound: 0.4, uvOff: seed * 0.31 });
  for (let i = 0; i < tails; i++) {
    const q = (i + 0.5 + (rnd() - 0.5) * 0.5) / tails;
    const k = Math.round(q * SEG);
    const p = path[k];
    addTail(s, { sd, x: p[0], y: p[1] - widths[k] * 0.72, z: p[2], len: tailLen * (0.22 + rnd() * rnd() * 1.1), w: 0.03 + rnd() * 0.04, seed: seed * 10 + i });
  }
  for (const e of [from, to]) {
    const cord = [];
    for (let i = 0; i <= 8; i++) { const a = (i / 8) * TAU; cord.push([e[0] + Math.cos(a) * 0.15, e[1] + Math.sin(a) * 0.1, e[2] + Math.sin(a) * 0.12]); }
    s.g = 0.66;
    s.tube(cord, 0.015, 3, CORD, { flat: true, up: [0, 1, 0] });
    s.g = 0.74;
  }
}
function ragGeometry() {
  const s = new Soup(301);
  // Rib to rib along the flank at about the belly's height, one under the body, and a shorter one on
  // the far flank, so turning an instance round tells it from the next.
  addSwag(s, { sd: 1, from: [0.99, -0.42, -0.17], to: [0.99, -0.42, 0.83], sag: 0.5, w: 0.15, seed: 1, tails: 6, tailLen: 0.8 });
  addSwag(s, { sd: 1, from: [0.42, -0.98, 0.84], to: [-0.42, -0.98, 0.84], sag: 0.34, w: 0.12, seed: 2, tails: 4, tailLen: 0.9 });
  addSwag(s, { sd: -1, from: [-1.06, -0.1, -0.2], to: [-0.99, -0.42, 0.83], sag: 0.34, w: 0.11, seed: 3, tails: 4, tailLen: 0.6 });
  return s.build();
}

// A whole one, still bound, lodged between the ribs on the flank, and another lying in a sling of its own
// cloth under the belly. It's the same long wrap that's on the doorsteps, seen from a long way off.
function caughtGeometry() {
  const s = new Soup(305);
  const wrapAt = (p, x, y, z, k, seed) => {
    s.xf = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z))), new THREE.Vector3(k, k, k));
    addWrap(s, { seed, cord: 0.026, far: true });
    s.xf = null;
  };
  const dir = (a, b, c) => { const v = new THREE.Vector3(a, b, c).normalize(); return [v.x, v.y, v.z]; };
  // On the flank, in the ribs: up is out from the body, and it lies head-high along them.
  const zA = dir(0.05, 0.34, 1);
  const yA = dir(1, -0.06, -0.05);
  const xA = new THREE.Vector3().crossVectors(new THREE.Vector3(...yA), new THREE.Vector3(...zA)).normalize().toArray();
  wrapAt([0.84, -0.4, 0.02], xA, yA, zA, 0.68, 5);
  // Under the belly, sagging in its sling.
  const zB = dir(0.08, -0.05, 1);
  const yB = dir(0.25, 1, 0.05);
  const xB = new THREE.Vector3().crossVectors(new THREE.Vector3(...yB), new THREE.Vector3(...zB)).normalize().toArray();
  wrapAt([0.34, -1.52, 0.1], xB, yB, zB, 0.62, 6);
  addSwag(s, { sd: 1, from: [0.42, -0.98, -0.72], to: [0.42, -0.98, 0.9], sag: 0.72, w: 0.2, seed: 7, tails: 5, tailLen: 0.6 });
  return s.build();
}

// Grandad's iron. A shaft as long as the body is wide, gone clean through it between two bones with no
// crack round it: the barbed head out past the ribs on one side, the tail, its ring and its slack cable
// on the other. Big enough to tell what it is from the next raft, and rust all over.
const RUSTY = [0xa8522a, 0x8a4424, 0xb8602e, 0x6a3a22];
const IRON_DARK = 0x2c2428;
function prism(s, a, n, th, pts, color, o = {}) {
  // pts in (d, p) on the flat of the blade, closed by two faces and its edges.
  const P = (q, h) => [a[0] + n.d[0] * q[0] + n.p[0] * q[1] + n.n[0] * h, a[1] + n.d[1] * q[0] + n.p[1] * q[1] + n.n[1] * h, a[2] + n.d[2] * q[0] + n.p[2] * q[1] + n.n[2] * h];
  const c = pts.reduce((m, q) => [m[0] + q[0] / pts.length, m[1] + q[1] / pts.length], [0, 0]);
  const center = P(c, 0);
  s.face(pts.map((q) => P(q, th)), color, { ...o, center });
  s.face(pts.map((q) => P(q, -th)), o.back ?? color, { ...o, center });
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    s.face([P(pts[i], th), P(pts[j], th), P(pts[j], -th), P(pts[i], -th)], o.edge ?? color, { ...o, center });
  }
}
function ironGeometry() {
  const s = new Soup(303);
  s.layer = LAYER.ROBE;
  s.g = 0.74;
  s.contrast = 0.95;
  const D = new THREE.Vector3(0.53, 0.3, 0.8).normalize();
  const mid = new THREE.Vector3(0, 0.02, 0);
  const tail = mid.clone().addScaledVector(D, -2.1);
  const headAt = mid.clone().addScaledVector(D, 1.55);
  // The flat of the blade faces out from the body, so its outline is what you see from a raft.
  const out = new THREE.Vector3(headAt.x, headAt.y, 0).normalize();
  const Pv = new THREE.Vector3().crossVectors(D, out).normalize();
  const Nv = new THREE.Vector3().crossVectors(D, Pv).normalize();
  const basis = { d: D.toArray(), p: Pv.toArray(), n: Nv.toArray() };
  const path = [];
  const SEG = 12;
  for (let k = 0; k <= SEG; k++) { const v = tail.clone().lerp(headAt, k / SEG); path.push(v.toArray()); }
  s.tube(path, () => [0.042, 0.042], 5, (k, i) => (((k * 3 + i) % 7 === 0) ? IRON_DARK : RUSTY[(k + i * 2) % 4]), { up: Nv.toArray(), caps: true, layer: LAYER.ROBE, uvAlong: 0.2, jitter: 0.28 });
  // The head: a long leaf of beaten iron, its two barbs thrown back. The edge has rusted through paler.
  const h = headAt.toArray();
  prism(s, h, basis, 0.03, [[-0.06, 0.05], [0.16, 0.2], [0.62, 0.015], [0.8, 0], [0.62, -0.015], [0.16, -0.2], [-0.06, -0.05]], 0x4a2c20, { edge: 0xb8602e, back: 0x6a3a22 });
  for (const sd of [-1, 1]) prism(s, h, basis, 0.022, [[-0.02, sd * 0.05], [0.02, sd * 0.16], [-0.42, sd * 0.32], [-0.26, sd * 0.11], [-0.2, sd * 0.05]], RUSTY[0], { edge: 0x6a3a22 });
  // Bindings near the tail, and the ring the cable's made off to.
  for (const q of [0.12, 0.2]) {
    const v = tail.clone().lerp(headAt, q);
    const r = [v.clone().addScaledVector(D, -0.035).toArray(), v.clone().addScaledVector(D, 0.035).toArray()];
    s.tube(r, () => [0.066, 0.066], 5, IRON_DARK, { up: Nv.toArray(), caps: true, contrast: 0.6 });
  }
  const ring = [];
  const rc = tail.clone().addScaledVector(D, -0.1);
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * TAU; ring.push(rc.clone().addScaledVector(Pv, Math.cos(a) * 0.1).addScaledVector(D, Math.sin(a) * 0.1).toArray()); }
  s.tube(ring, 0.022, 3, IRON_DARK, { up: Nv.toArray(), contrast: 0.5 });
  // The cable: a long slack fall of it from the ring, curling away behind.
  const cable = [ring[6]];
  const CS = 16;
  const c0 = ring[6];
  for (let k = 1; k <= CS; k++) {
    const q = k / CS;
    cable.push([c0[0] - 0.12 * q + Math.sin(q * 5.2) * 0.16, c0[1] - q * 2.5 - q * q * 0.6, c0[2] - q * 0.7 - q * q * 0.9 + Math.sin(q * 7.1) * 0.1]);
  }
  s.g = 0.66;
  s.tube(cable, 0.021, 4, (k) => (k % 3 === 0 ? 0x6a3a22 : 0x241e20), { contrast: 0.7, layer: LAYER.LIMB, uvAlong: 0.3, caps: true });
  return s.build();
}

// ---------- the small hand ----------
// A child's bare hand and a bit of sleeve. Four shapes in one geometry, picked by draw range: holding
// the door's edge, held out with the palm up, closing, closed. No mask and no glove: the one piece
// of skin in the game. One unit is one metre, wrist at the origin, +z the way the arm reaches.
const SKIN_C = 0xc89a78;
const SKIN_D = 0xa87858;
function addHand(s, curl, { spread = 1, thumbOut = 0.6 } = {}) {
  s.layer = LAYER.MASK;
  s.uvScale = 3;
  s.g = 0.62;
  s.contrast = 0.7;
  s.jitter = 0.08;
  // The palm: soft, wider at the knuckles, and flat. +y is up, with the palm up.
  const L = 0.066;
  const palm = [[0, 0.001, 0], [0, 0.002, 0.018], [0, 0.002, 0.044], [0, 0.001, L]];
  const widths = [[0.021, 0.013], [0.028, 0.0135], [0.033, 0.0125], [0.033, 0.01]];
  s.tube(palm, (k) => widths[k], 8, (k, i) => (i >= 1 && i <= 3 ? SKIN_C : SKIN_D), { caps: true, up: [0, 1, 0], layer: LAYER.MASK, uvAlong: 3, contrast: 0.45, jitter: 0.08 });
  // Fingers. curl 0: open, and spread as far as a child spreads them. curl 1: a fist.
  const lens = [0.04, 0.05, 0.054, 0.046];
  for (let f = 0; f < 4; f++) {
    const x = -0.0255 + (f / 3) * 0.051;
    const fan = ((f - 1.5) / 1.5) * 0.3 * spread * (1 - curl) + ((f - 1.5) / 1.5) * 0.02;
    const path = [[x, 0.002, L - 0.003]];
    let a = 0.02; // lifted a little, at rest: they want something to land on them
    let px = x; let py = 0.002; let pz = L;
    for (let k = 0; k < 3; k++) {
      a += curl * 1.22 + (1 - curl) * 0.05;
      const l = lens[f] * [0.46, 0.32, 0.3][k];
      px += Math.sin(fan) * l;
      py += Math.sin(a) * l;
      pz += Math.cos(a) * Math.cos(fan) * l;
      path.push([px, py, pz]);
    }
    s.tube(path, (k) => [0.0082 - k * 0.0009, 0.0075 - k * 0.0009], 5, SKIN_C, { caps: true, up: [0, 1, 0], layer: LAYER.MASK, uvAlong: 3, contrast: 0.5, jitter: 0.08 });
  }
  // The thumb, out to the side.
  const t0 = [-0.027, 0.002, 0.016];
  const ta = thumbOut * (1 - curl * 0.7);
  s.tube([t0, [t0[0] - 0.02 * ta - 0.004, t0[1] + 0.005, t0[2] + 0.018], [t0[0] - 0.03 * ta + curl * 0.024, t0[1] + 0.01 + curl * 0.012, t0[2] + 0.038]], (k) => [0.0095 - k * 0.001, 0.0088 - k * 0.001], 5, SKIN_C, { caps: true, up: [0, 1, 0], layer: LAYER.MASK, uvAlong: 3, contrast: 0.5, jitter: 0.08 });
  // The wrist, thin, and then the sleeve: indoor cloth, worn pale at the cuff, going off into the dark.
  s.tube([[0, 0, 0.004], [0, 0, -0.032]], () => [0.0165, 0.0135], 7, SKIN_D, { flat: true, up: [0, 1, 0] });
  s.layer = LAYER.ROBE;
  s.g = 0.5;
  s.tube([[0, 0, -0.014], [0, 0, -0.05], [0, -0.002, -0.13]], (k) => [0.024 + k * 0.002, 0.021 + k * 0.002], 8, (k) => (k === 0 ? 0xb4a486 : 0x7c6650), { up: [0, 1, 0], caps: true, layer: LAYER.ROBE, uvAlong: 0.8, contrast: 0.7 });
  s.g = 0.72;
  s.tube([[0, -0.002, -0.13], [0, -0.004, -0.2], [0, -0.007, -0.27]], (k) => [0.028 + k * 0.001, 0.025 + k * 0.001], 8, (k) => (k === 0 ? 0x4a3628 : 0x1a0f09), { up: [0, 1, 0], layer: LAYER.ROBE, uvAlong: 0.8, contrast: 0.5 });
  s.g = 1;
  s.tube([[0, -0.007, -0.27], [0, -0.011, -0.42]], () => [0.03, 0.027], 8, film(0x050302), { flat: true, up: [0, 1, 0], caps: true, layer: LAYER.ROBE });
  s.uvScale = 1;
  s.jitter = 0.18;
  s.layer = LAYER.LIMB;
}

// ---------- the paper pane's figures ----------
// Black shapes on a canvas, painted over into strokes once, so a shadow's edge is a brush's edge.
function paperAtlas(renderer) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 1024;
  const x = c.getContext('2d');
  x.fillStyle = '#000';
  x.fillRect(0, 0, 1024, 1024);
  x.fillStyle = '#ffffff';
  const shape = (pts) => {
    x.beginPath();
    x.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]);
    x.closePath();
    x.fill();
  };
  const disc = (px, py, rx, ry = rx) => { x.beginPath(); x.ellipse(px, py, rx, ry, 0, 0, TAU); x.fill(); };
  const robe = (cx, sw, hemW, top = 200) => shape([[cx - sw, top + 40], [cx - sw * 0.5, top], [cx + sw * 0.5, top], [cx + sw, top + 40], [cx + hemW, 512], [cx - hemW, 512]]);
  // Cell 0, 0: side on, looking out through the crack with one hand up at the frame.
  x.save();
  x.translate(0, 0);
  robe(240, 72, 120);
  disc(236, 150, 56, 62);
  disc(196, 124, 20); // the knot of the hair
  shape([[288, 150], [305, 164], [286, 176]]); // the nose
  shape([[282, 262], [360, 170], [378, 182], [306, 296]]); // the arm up
  x.restore();
  // Cell 1, 0: half turned, the arm coming down.
  x.save();
  x.translate(512, 0);
  robe(250, 84, 124);
  disc(250, 150, 58, 62);
  disc(214, 112, 20);
  shape([[320, 250], [352, 330], [334, 344], [296, 280]]);
  x.restore();
  // Cell 0, 1: the back. Wide shoulders, head bowed, knot on the crown. Nothing else.
  x.save();
  x.translate(0, 512);
  robe(256, 104, 128, 228);
  disc(256, 186, 56, 58);
  disc(256, 130, 21);
  x.restore();
  // Cell 1, 1: two masks passing, the long wrap on its litter between them. The ears say who.
  x.save();
  x.translate(512, 512);
  const walker = (cx) => {
    robe(cx, 36, 56, 300);
    disc(cx, 262, 30, 34);
    shape([[cx - 28, 250], [cx - 34, 180], [cx - 6, 234]]);
    shape([[cx + 28, 250], [cx + 34, 180], [cx + 6, 234]]);
    shape([[cx + 24, 262], [cx + 56, 276], [cx + 22, 286]]); // the snout, the way they're going
  };
  walker(70);
  walker(440);
  x.fillRect(40, 392, 432, 12); // the poles
  shape([[110, 396], [120, 356], [200, 342], [262, 340], [340, 348], [384, 362], [396, 396]]); // the wrap
  x.restore();
  return paintFromCanvas(renderer, c, { step: 6, keepAlpha: true, cover: 2, wide: 0.42, cap: 30000, rnd: makeRng(4411) });
}

// ---------- the props ----------
export function makeProps(view) {
  const t0 = performance.now();
  const { scene, world, renderer } = view;
  const U = world.U;
  const all = {};
  const managed = new Set();
  const add = (name, o, hidden = true) => {
    o.name = name;
    o.visible = !hidden;
    scene.add(o);
    all[name] = o;
    return o;
  };
  const stoneMat = findStone(world);
  // One paint for what stands still, one that boils a little, as a hand-drawn thing does when it moves.
  const boil = { value: new THREE.Vector2() };
  const keyStill = { value: new THREE.Vector3(0, 1, 0) };
  const paintStill = paintMaterial(STILL, keyStill);
  const keyMoving = { value: new THREE.Vector3(0, 1, 0) };
  const paintMoving = paintMaterial(boil, keyMoving, 1);
  const inkStill = inkMaterial(STILL);
  const inkMoving = inkMaterial(boil);
  const mesh = (geo, mat, cull = false) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = cull; return m; };
  // The fox paint takes its level from where a mesh's own origin is, so anything built in world
  // coordinates has its origin moved up to the height it stands at.
  const atHeight = (geo, mat, y) => { geo.translate(0, -y, 0); const m = mesh(geo, mat); m.position.y = y; return m; };
  const instanced = (geo, mat, cap) => {
    const m = new THREE.InstancedMesh(geo, mat, cap);
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.count = 0;
    return m;
  };
  const spots = {};

  // ---------- keepers ----------
  const rig = new Climber(KEEPER_SLOT, 0xf2efe6);
  const walkA = { bodyY: 0.5, lean: 0.07, roll: 0.035, legLf: 0.42, legRf: -0.36, headPitch: 0.1, armLf: 0.04, armRf: -0.02, armLs: 0.13, armRs: 0.13, earL: 0.24, earR: 0.3 };
  const walkB = { bodyY: 0.515, lean: 0.07, roll: -0.035, legLf: -0.36, legRf: 0.42, headPitch: 0.1, armLf: -0.02, armRf: 0.04, armLs: 0.13, armRs: 0.13, earL: 0.3, earR: 0.24 };
  const walkGeo = (pose, seed) => toGeometry(joinArrays([bakeFigure(rig, pose), scarfTail(rig, pose, seed)]));
  const geoA = walkGeo(walkA, 7);
  const geoB = walkGeo(walkB, 11);

  // A line of them on the stair, carrying. Their steps are tied to the ground they cover, so feet
  // don't skate, and they change drawing every stride, on the lower frame rate of a hand-drawn walk.
  const LITTERS = 4;
  const CARRIERS = LITTERS * 2;
  const litterSoup = new Soup(211);
  addLitter(litterSoup);
  const litterGeo = litterSoup.build();
  const wrapSoup = new Soup(213);
  addWrap(wrapSoup, { seed: 2 });
  const wrapGeo = wrapSoup.build();
  const tornSoup = new Soup(215);
  addWrap(tornSoup, { seed: 3, torn: true });
  const tornGeo = tornSoup.build();
  const procession = add('procession', new THREE.Group());
  const pm = { A: instanced(geoA, paintMoving, CARRIERS), B: instanced(geoB, paintMoving, CARRIERS), IA: instanced(geoA, inkMoving, CARRIERS), IB: instanced(geoB, inkMoving, CARRIERS), L: instanced(litterGeo, paintMoving, LITTERS), W: instanced(wrapGeo, paintMoving, LITTERS) };
  procession.add(pm.A, pm.B, pm.IA, pm.IB, pm.L, pm.W);
  procession.path = [[0, 0, 0], [0, 0, 10]];
  procession.opts = { carriers: 2, loaded: true, along: 0, down: false };
  procession.set = (o) => Object.assign(procession.opts, o);
  const STRIDE = 0.52;
  const POLE_Y = 0.43;
  const TO_BACK = 2.42; // front carrier to back carrier
  const BETWEEN = 1.45; // back carrier to the next front one: poles nearly touching, one long line
  // How much path a line of them takes up: `along` at least this has all of them on it.
  procession.span = (carriers) => TO_BACK + (Math.max(1, Math.round(carriers / 2)) - 1) * (TO_BACK + BETWEEN);
  const q0 = new THREE.Quaternion();
  const m0 = new THREE.Matrix4();
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const sOne = new THREE.Vector3(1, 1, 1);
  const eY = new THREE.Euler();
  const pathLength = (path) => {
    let l = 0;
    for (let i = 0; i < path.length - 1; i++) l += Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1], path[i + 1][2] - path[i][2]);
    return l;
  };
  const pathAt = (path, s, out) => {
    let left = Math.max(0, s);
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i]; const b = path[i + 1];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
      if (left <= l || i === path.length - 2) {
        const k = left / l;
        out.x = a[0] + (b[0] - a[0]) * k; out.y = a[1] + (b[1] - a[1]) * k; out.z = a[2] + (b[2] - a[2]) * k;
        return Math.atan2(b[0] - a[0], b[2] - a[2]);
      }
      left -= l;
    }
    return 0;
  };
  // Where a carrier's feet are. On a real flight (flight.pathFrom says what it's made of) they stand on
  // the tread under them, and go up to the next in the last part of each step, with a small bob.
  const feetAt = (path, s, out) => {
    const yaw = pathAt(path, s, out);
    const T = path.treads;
    if (!T) return { yaw, step: Math.floor(s / STRIDE) };
    const u = Math.hypot(out.x - path[0][0], out.z - path[0][2]) / T.run;
    const i = Math.floor(u);
    const f = u - i;
    out.y = T.y0 + (i + 1) * T.rise + sstep(0.56, 1, f) * T.rise + Math.sin(f * Math.PI) * 0.018;
    return { yaw, step: i };
  };
  const updateProcession = () => {
    const { carriers, loaded, along, down } = procession.opts;
    const path = procession.path;
    const total = pathLength(path);
    const pairs = Math.min(LITTERS, Math.max(1, Math.round(carriers / 2)));
    const n = { A: 0, B: 0 };
    let lit = 0;
    let wr = 0;
    for (let i = 0; i < pairs; i++) {
      const front = along - i * (TO_BACK + BETWEEN);
      const back = front - TO_BACK;
      // Not on the stair yet, or gone off the top: no one's there. Nobody stacks up on the first step.
      if (back < 0 || front > total) continue;
      const turn = down ? Math.PI : 0;
      for (const [s, seed] of [[front, i * 2], [back, i * 2 + 1]]) {
        const f = feetAt(path, down ? total - s : s, v0);
        const which = ((f.step + seed) & 1) ? 'A' : 'B';
        q0.setFromEuler(eY.set(0, f.yaw + turn, 0));
        m0.compose(v0, q0, sOne);
        m0.toArray(pm[which].instanceMatrix.array, n[which] * 16);
        n[which] += 1;
      }
      // The litter between them: on their hands, whatever slope they're on.
      feetAt(path, down ? total - front : front, v0);
      feetAt(path, down ? total - back : back, v1);
      const mx = (v0.x + v1.x) / 2; const my = (v0.y + v1.y) / 2 + POLE_Y; const mz = (v0.z + v1.z) / 2;
      const dx = v0.x - v1.x; const dy = v0.y - v1.y; const dz = v0.z - v1.z;
      q0.setFromUnitVectors(tA.set(0, 0, 1), tB.set(dx, dy, dz).normalize());
      m0.compose(tP.set(mx, my, mz), q0, sOne);
      m0.toArray(pm.L.instanceMatrix.array, lit * 16);
      lit += 1;
      if (loaded) {
        m0.compose(tP.set(mx, my + 0.03, mz), q0, sOne);
        m0.toArray(pm.W.instanceMatrix.array, wr * 16);
        wr += 1;
      }
    }
    pm.A.count = n.A; pm.B.count = n.B; pm.IA.count = n.A; pm.IB.count = n.B; pm.L.count = lit; pm.W.count = wr;
    pm.IA.instanceMatrix.array.set(pm.A.instanceMatrix.array);
    pm.IB.instanceMatrix.array.set(pm.B.instanceMatrix.array);
    for (const k of ['A', 'B', 'IA', 'IB', 'L', 'W']) pm[k].instanceMatrix.needsUpdate = true;
  };

  // One litter and wrap on its own, for a shot that isn't the procession.
  const litter = add('litter', new THREE.Group());
  const litterM = mesh(litterGeo, paintStill);
  const litterW = mesh(wrapGeo, paintStill);
  litterW.position.y = 0.03;
  litter.add(litterM, litterW);
  litter.load = (on) => { litterW.visible = on; };
  litter.pose = (kind) => {
    // Leaned on a wall behind it, -z: head-end up against the wall, two feet on the ground.
    if (kind === 'leaning') {
      litterM.rotation.set(-1.18, 0, 0);
      litterM.position.set(0, 1.4, -0.56);
      litterW.visible = false;
    } else {
      litterM.rotation.set(0, 0, 0);
      litterM.position.set(0, 0, 0);
    }
  };

  // Long wraps where they've been left.
  const WRAPS = 16;
  const wraps = add('wraps', new THREE.Group());
  const wrapWhole = instanced(wrapGeo, paintStill, WRAPS);
  const wrapTorn = instanced(tornGeo, paintStill, WRAPS);
  wraps.add(wrapWhole, wrapTorn);
  wraps.lay = (list) => {
    let a = 0; let b = 0;
    for (const w of list) {
      q0.setFromEuler(eY.set(w.tilt ?? 0, w.yaw ?? 0, w.roll ?? 0));
      m0.compose(tP.set(w.x, w.y, w.z), q0, sOne);
      if (w.torn && b < WRAPS) m0.toArray(wrapTorn.instanceMatrix.array, 16 * b++);
      else if (a < WRAPS) m0.toArray(wrapWhole.instanceMatrix.array, 16 * a++);
    }
    wrapWhole.count = a; wrapTorn.count = b;
    wrapWhole.instanceMatrix.needsUpdate = true;
    wrapTorn.instanceMatrix.needsUpdate = true;
  };

  // Two harpoons leaned on a wall, by the litter. Then two arms, the siblings' own sleeves.
  const harpoonSoup = new Soup(221);
  for (const sd of [-1, 1]) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(sd * 0.18, 0, 0.3), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(sd * 0.03, 0.98, -0.2).normalize()), new THREE.Vector3(1.75, 1.75, 1.75));
    addHarpoon(harpoonSoup, m);
  }
  const harpoons = add('harpoons', mesh(harpoonSoup.build(), paintStill));
  const armGeo = (slot, x) => {
    const r = new Climber(slot, 0xf2efe6);
    const a = bakeFigure(r, { armLf: 1.2, armRf: 1.2, armLs: 0, armRs: 0 }, { only: (b) => b === 3 });
    for (let i = 0; i < a.position.length; i += 3) a.position[i] += x + 0.25;
    return a;
  };
  const reach = add('reach', mesh(toGeometry(joinArrays([armGeo(0, -0.24), armGeo(1, 0.24)])), paintStill));

  // ---------- the seated keepers ----------
  // Seated on the Moon terrace's rail, backs to the route, toward the moon, crusted white with rime. They
  // never move. No ink boil, nothing lit, nothing to read as a threat. At the rail just past the gap you
  // climb in through, facing along it to the moon. So they're in the left of the picture as you come over
  // the edge, backs to you, and 5 m from the lantern. Not on the hook.
  // Never to be taken for the siblings, who stand at a lantern in the shot before them in film 4: sat a
  // long way apart, each bowed right over, forearms on the knees, ears down, and no scarf tails to blow.
  const seatY = 10 * TIER_H + 0.2;
  const seats = [{ x: 1.3, roll: -0.04, gaze: 0.12 }, { x: -1.3, roll: 0.07, gaze: -0.18 }];
  const seatParts = seats.map((c, i) => {
    const pose = { bodyY: 0.25, lean: 0.62 + i * 0.08, roll: c.roll, headPitch: 0.95 + i * 0.08, headYaw: c.gaze, headRoll: c.roll * 1.5, armLf: 1.05, armLs: 0.1, armRf: 1, armRs: 0.1, legLf: 0.9, legRf: 0.8, legS: 0.05, earL: 1 + i * 0.1, earR: 1.05 };
    const a = bakeFigure(rig, pose);
    const s = new Soup(240 + i);
    const figure = frost(a, 9200 + i, 1);
    hoarShards(s, figure, makeRng(9100 + i), 52);
    return { figure, shards: s.arrays(), x: c.x };
  });
  // In the figures' own space: facing -z, toward the moon.
  const turn = new THREE.Matrix4().makeRotationY(Math.PI);
  const placed = seatParts.flatMap(({ figure, shards, x }) => [figure, shards].map((a) => {
    const n = a.position.length / 3;
    const out = { ...a, position: new Float32Array(a.position), aN: new Float32Array(a.aN) };
    const v = new THREE.Vector3();
    const R = new THREE.Matrix3().setFromMatrix4(turn);
    for (let i = 0; i < n; i++) {
      v.fromArray(a.position, i * 3).applyMatrix4(turn);
      out.position[i * 3] = v.x + x;
      out.position[i * 3 + 1] = v.y;
      out.position[i * 3 + 2] = v.z;
      v.fromArray(a.aN, i * 3).applyMatrix3(R);
      v.toArray(out.aN, i * 3);
    }
    return out;
  }));
  const seatedGeo = toGeometry(joinArrays(placed));
  const seated = add('seated', new THREE.Group(), !SEATED_KEEPERS);
  seated.position.set(SEAT.x, seatY, SEAT.z);
  seated.rotation.y = SEAT.yaw;
  // A moon in its own key, so its slash is on the side away from us, as if it could only ever see them.
  const keySeated = { value: new THREE.Vector3(-0.3, 0.47, -0.86) };
  const paintSeated = paintMaterial(STILL, keySeated);
  const seatedM = mesh(seatedGeo, paintSeated, true);
  const seatedI = mesh(seatedGeo, inkStill, true);
  seatedGeo.computeBoundingSphere();
  seated.add(seatedM, seatedI);
  spots.seated = { x: SEAT.x, y: seatY, z: SEAT.z };
  managed.add('seated');

  // ---------- rags and iron: on the Coil, whenever it's up ----------
  const RAG_AT = [4, 8, 12, 17, 20, 25, 29, 34, 38, 43, 47, 52];
  const CAUGHT_AT = [15, 23, 31, 40];
  const IRON_AT = [10, 19, 27, 36, 45];
  const paintCoil = paintMaterial(boil, { value: new THREE.Vector3(-0.3, 0.47, -0.86) });
  // Each with its pen line, over the same instances: it's the line that takes them off the white bone.
  const dressed = (name, geo, cap) => {
    const m = add(name, instanced(geo, paintCoil, cap));
    const line = instanced(geo, inkStill, cap);
    line.instanceMatrix = m.instanceMatrix;
    m.add(line);
    m.line = line;
    managed.add(name);
    return m;
  };
  const rags = dressed('rags', ragGeometry(), RAG_AT.length);
  const caught = dressed('caught', caughtGeometry(), CAUGHT_AT.length);
  const iron = dressed('iron', ironGeometry(), IRON_AT.length);
  const pq = {};
  const pn = {};
  const bones = () => view.enemyView?.vertebrae;
  // A joint's frame, in the same three directions enemies.js builds for its bones.
  const jointFrame = (seg, ct, pose) => {
    coilPoint(seg, ct, pq, pose);
    coilPoint(seg + 0.5, ct, pn, pose);
    let fx = pn.x - pq.x; let fy = pn.y - pq.y; let fz = pn.z - pq.z;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    let rx = fz; let rz = -fx;
    const rl = Math.hypot(rx, rz) || 1;
    rx /= rl; rz /= rl;
    return { fx, fy, fz, rx, rz, ux: fy * rz, uy: fz * rx - fx * rz, uz: -fy * rx };
  };
  const putM = (arr, i, xx, xy, xz, yx, yy, yz, zx, zy, zz, px, py, pz) => {
    const o = i * 16;
    arr[o] = xx; arr[o + 1] = xy; arr[o + 2] = xz; arr[o + 3] = 0;
    arr[o + 4] = yx; arr[o + 5] = yy; arr[o + 6] = yz; arr[o + 7] = 0;
    arr[o + 8] = zx; arr[o + 9] = zy; arr[o + 10] = zz; arr[o + 11] = 0;
    arr[o + 12] = px; arr[o + 13] = py; arr[o + 14] = pz; arr[o + 15] = 1;
  };
  const updateCoilDressing = (t) => {
    const c = view.coilState;
    const fall = view.coilFall ?? 0;
    const up = Boolean(c) && fall <= 11;
    rags.visible = up;
    caught.visible = up;
    iron.visible = up;
    if (!up) return;
    const pose = view.coilPose;
    const ct = view.coilLocalT;
    const alive = c.alive;
    const cam = view.camera.position;
    const pool = bones();
    const R = rags.instanceMatrix.array;
    const place = (seg) => {
      const size = coilRadius(seg);
      const fr = jointFrame(seg, ct, pose);
      let { x: px, y: py, z: pz } = pq;
      if (!alive && pool?.n > 0) {
        // However the body's coming apart, stay on the bone that's there.
        const m = pool.m;
        const o = Math.min(pool.n - 1, seg * 2) * 16;
        const sx = Math.hypot(m[o], m[o + 1], m[o + 2]) || 1;
        const sy = Math.hypot(m[o + 4], m[o + 5], m[o + 6]) || 1;
        const sz = Math.hypot(m[o + 8], m[o + 9], m[o + 10]) || 1;
        fr.rx = m[o] / sx; fr.ry = m[o + 1] / sx; fr.rz = m[o + 2] / sx;
        fr.ux = m[o + 4] / sy; fr.uy = m[o + 5] / sy; fr.uz = m[o + 6] / sy;
        fr.fx = m[o + 8] / sz; fr.fy = m[o + 9] / sz; fr.fz = m[o + 10] / sz;
        px = m[o + 12]; py = m[o + 13]; pz = m[o + 14];
      }
      return { fr, size, px, py, pz, ry: fr.ry ?? 0 };
    };
    // Near a rider they draw in as the ribs do, or a strip of it would fill the screen.
    const nearOf = (px, py, pz) => clamp01((Math.sqrt((px - cam.x) ** 2 + (py - cam.y) ** 2 + (pz - cam.z) ** 2) - 8) / 9);
    // One unit of a rag's z is the gap between ribs, however thick the body is there.
    const RIB_GAP = COIL.spacing * COIL.orbit;
    let n = 0;
    for (let i = 0; i < RAG_AT.length; i++) {
      const seg = RAG_AT[i];
      const { fr, size, px, py, pz, ry } = place(seg);
      const near = nearOf(px, py, pz);
      if (near <= 0) continue;
      const S = size * near;
      // Turned about its own up every other one, so the longest strip isn't always on the same side.
      const X = i % 2 ? -S : S;
      const Z = (i % 2 ? -RIB_GAP : RIB_GAP) * near;
      const Y = S * (0.86 + ((i * 7) % 5) * 0.08);
      // It hangs, and the wind has hold of it: only what's below the band leans, a little at a time.
      const a = Math.sin(t * 0.9 + i * 1.7) * 0.1;
      const b = Math.sin(t * 0.63 + i * 2.9) * 0.07 - 0.05;
      putM(R, n, fr.rx * X, ry * X, fr.rz * X, (fr.ux + fr.rx * a + fr.fx * b) * Y, (fr.uy + fr.fy * b) * Y, (fr.uz + fr.rz * a + fr.fz * b) * Y, fr.fx * Z, fr.fy * Z, fr.fz * Z, px, py, pz);
      n += 1;
    }
    rags.count = n;
    rags.line.count = n;
    rags.instanceMatrix.needsUpdate = n > 0;
    const uniform = (mesh, list, sway) => {
      const M = mesh.instanceMatrix.array;
      let k = 0;
      for (let i = 0; i < list.length; i++) {
        const { fr, size, px, py, pz, ry } = place(list[i]);
        const near = nearOf(px, py, pz);
        if (near <= 0) continue;
        const S = size * near;
        const X = i % 2 ? -S : S;
        const a = Math.sin(t * 0.5 + i * 2.1) * sway;
        putM(M, k, fr.rx * X, ry * X, fr.rz * X, (fr.ux + fr.fx * a) * S, (fr.uy + fr.fy * a) * S, (fr.uz + fr.fz * a) * S, fr.fx * X, fr.fy * X, fr.fz * X, px, py, pz);
        k += 1;
      }
      mesh.count = k;
      mesh.line.count = k;
      mesh.instanceMatrix.needsUpdate = k > 0;
    };
    uniform(caught, CAUGHT_AT, 0.04);
    uniform(iron, IRON_AT, 0.03);
  };

  // ---------- the paper pane ----------
  // One draw: the paper's own strokes lit from behind, the shadows mixed into it, and rain running down.
  const atlas = paperAtlas(renderer);
  const paperU = { tA: { value: atlas }, uTone: FOX.tone, uTime: U.time, uFig: { value: new THREE.Vector4(0, 0.1, 1.0, 0.92) }, uPass: { value: new THREE.Vector3(0, 0, 0) }, uRain: { value: 1 }, uGlow: { value: new THREE.Color(1.02, 0.56, 0.22) }, uTile: { value: new THREE.Vector2(1.5, 1.3) } };
  const paperMat = new THREE.ShaderMaterial({
    uniforms: paperU,
    side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      uniform sampler2D tA;uniform mediump sampler2DArray uTone;uniform float uTime,uRain;uniform vec4 uFig;uniform vec3 uPass,uGlow;uniform vec2 uTile;varying vec2 vUv;
      float cellAt(vec2 p,float cell){
        if(p.x<0.||p.x>1.||p.y<0.||p.y>1.)return 0.;
        vec2 o=vec2(mod(cell,2.),1.-floor(cell/2.));
        return texture2D(tA,(p+o)*.5).a;
      }
      float h1(float x){return fract(sin(x*127.1)*43758.5453);}
      void main(){
        vec3 st=texture(uTone,vec3(vUv*uTile+.2,${LAYER.SCARF}.)).rgb;
        vec3 st2=texture(uTone,vec3(vUv.yx*vec2(.8,2.1),${LAYER.LIMB}.)).rgb;
        // Hottest behind where the lamp stands, and paint all the way across.
        float lamp=1.-smoothstep(.1,.85,length((vUv-vec2(.46,.42))*vec2(1.,1.3)));
        vec3 c=uGlow*(.5+lamp*.62+(st.r-.5)*.8+(st.g-.5)*.7+(st2.r-.5)*.4);
        c=mix(c,c*vec3(1.18,.92,.7),st.b);
        // The figure at the paper, sharp. Its edge is a brush's.
        float f=cellAt((vUv-vec2(uFig.y,.02))/uFig.z,uFig.x);
        // The two going by, outside: further off, so softer and a little lower.
        float p=uPass.y>.5?cellAt((vUv-vec2(uPass.x-.5,.0))/1.0,3.):0.;
        vec3 sh=vec3(.11,.055,.07);
        c=mix(c,c*sh*1.4+sh*.2,f*uFig.w);
        c=mix(c,c*sh*1.8+sh*.12,p*.96);
        // Rain on the outside: runs of it with a dark edge and a bright head, each at its own speed.
        if(uRain>.001){
          float col=floor(vUv.x*38.);
          float sp=.14+h1(col)*.24;
          float y=fract(vUv.y+uTime*sp+h1(col+7.));
          float on=step(.62,h1(col+3.));
          float rx=abs(fract(vUv.x*38.)-.5);
          float run=on*smoothstep(.2,.05,rx)*smoothstep(.0,.4,y)*smoothstep(.8,.5,y);
          float head=on*smoothstep(.3,.08,rx)*smoothstep(.04,.0,abs(y-.08));
          c*=1.-run*.32*uRain;
          c+=uGlow*head*.5*uRain;
        }
        gl_FragColor=vec4(c,1.);
      }`,
  });
  const paper = add('paper', new THREE.Group());
  const paneW = 2.8; const paneH = 2.1;
  const paneG = new THREE.PlaneGeometry(paneW, paneH);
  paneG.translate(paneW / 2, paneH / 2, 0);
  paper.add(mesh(paneG, paperMat));
  const frameSoup = new Soup(271);
  frameSoup.layer = LAYER.ROBE;
  const timber = 0x2a1c16;
  for (let i = 0; i <= 4; i++) frameSoup.block((i / 4) * paneW, paneH / 2, 0.02, i % 4 ? 0.035 : 0.09, paneH + 0.09, 0.05, timber, { contrast: 0.8 });
  for (let i = 0; i <= 3; i++) frameSoup.block(paneW / 2, (i / 3) * paneH, 0.02, paneW + 0.09, i % 3 ? 0.035 : 0.09, 0.05, timber, { contrast: 0.8 });
  // A hood of wet tile over it, so it's a window in a wall and not a sheet of light.
  frameSoup.block(paneW / 2, paneH + 0.22, 0.26, paneW + 0.5, 0.05, 0.6, 0x20262c, { contrast: 1, g: 0.3 });
  paper.add(mesh(frameSoup.build(), paintStill));
  paper.turn = (k) => { paperU.uFig.value.x = k >= 1.5 ? 2 : k >= 0.5 ? 1 : 0; paperU.uFig.value.y = 0.1 + Math.min(k, 2) * 0.05; };
  paper.pass = (x) => { if (x === null || x === undefined) paperU.uPass.value.y = 0; else { paperU.uPass.value.set(x + 0.5, 1, 0); } };
  paper.rain = (k) => { paperU.uRain.value = k; };
  paper.setFig = (x, scale, amount) => { paperU.uFig.value.y = x; paperU.uFig.value.z = scale; paperU.uFig.value.w = amount; };

  // ---------- the warm door ----------
  // One cell of the great gate's lattice, the one the eye already goes to. Shut, there's nothing here
  // at all: it's the gate's own cell, so you can't tell it from the rest. When it opens, a leaf of the
  // same straw paper swings out, and the inside is the dark.
  const gateZ = bodyHalf(0) + 0.2;
  const CELL_W = 1.4; const CELL_H = 1.7;
  const door = add('door', new THREE.Group());
  door.position.set(0, 0.1, gateZ + 0.215);
  const insideSoup = new Soup(251);
  insideSoup.g = 1;
  const dark0 = film(0x050302);
  const dark1 = film(0x080403);
  insideSoup.face([[0, 0, 0], [CELL_W, 0, 0], [CELL_W, CELL_H, 0], [0, CELL_H, 0]], dark0, { flat: true, center: [0, 0, -1], uvs: [[0, 0, LAYER.ROBE], [0.5, 0, LAYER.ROBE], [0.5, 0.6, LAYER.ROBE], [0, 0.6, LAYER.ROBE]] });
  insideSoup.face([[0.06, 0, 0.002], [CELL_W - 0.34, 0, 0.002], [CELL_W - 0.56, CELL_H * 0.6, 0.002], [0.06, CELL_H * 0.8, 0.002]], dark1, { flat: true, center: [0, 0, -1], uvs: [[0, 0, LAYER.ROBE], [0.4, 0, LAYER.ROBE], [0.3, 0.5, LAYER.ROBE], [0, 0.5, LAYER.ROBE]] });
  const inside = mesh(insideSoup.build(), paintStill);
  door.add(inside);
  const leaf = new THREE.Group();
  leaf.position.set(0, 0, 0.012);
  door.add(leaf);
  const L0 = 0.05; const L1 = CELL_W - 0.05; const H0 = 0.02; const H1 = CELL_H - 0.03;
  // The paper: the pane's own program, with the gate's straw in the gate's color.
  const leafPaperG = new THREE.PlaneGeometry(L1 - L0, H1 - H0);
  leafPaperG.translate((L0 + L1) / 2, (H0 + H1) / 2, 0);
  // Its strokes run up the leaf, as the gate's do.
  { const q = leafPaperG.attributes.uv; for (let i = 0; i < q.count; i++) { const u = q.getX(i); q.setX(i, q.getY(i)); q.setY(i, u); } }
  const leafU = { ...paperU, uFig: { value: new THREE.Vector4(0, 0, 1, 0) }, uPass: { value: new THREE.Vector3(0, 0, 0) }, uRain: { value: 0 }, uGlow: { value: new THREE.Color(0.86, 0.38, 0.075) }, uTile: { value: new THREE.Vector2(2.4, 3) } };
  const leafPaper = mesh(leafPaperG, new THREE.ShaderMaterial({ uniforms: leafU, side: THREE.DoubleSide, vertexShader: paperMat.vertexShader, fragmentShader: paperMat.fragmentShader }));
  leaf.add(leafPaper);
  const leafSoup = new Soup(253);
  leafSoup.layer = LAYER.ROBE;
  leafSoup.g = 1;
  const leafWood = film(0x4a2212);
  const O1 = { flat: true };
  leafSoup.block(CELL_W / 2, H0 + 0.03, 0.012, CELL_W - 0.06, 0.06, 0.03, leafWood, O1);
  leafSoup.block(CELL_W / 2, H1 - 0.03, 0.012, CELL_W - 0.06, 0.06, 0.03, leafWood, O1);
  leafSoup.block(0.08, CELL_H / 2, 0.012, 0.06, CELL_H - 0.06, 0.03, leafWood, O1);
  leafSoup.block(CELL_W - 0.08, CELL_H / 2, 0.012, 0.06, CELL_H - 0.06, 0.03, leafWood, O1);
  leaf.add(mesh(leafSoup.build(), paintStill));
  door.open = (k) => { leaf.rotation.y = -clamp01(k) * 1.9; const on = k > 0.001; inside.visible = on; leaf.visible = on; };
  door.open(0);
  // The step: a worn stone, and whatever's left on it.
  const stepStone = new Stone();
  stepStone.box([0, 0, gateZ + 0.2], [1, 0, 0], [0, 0, 1], -0.15, CELL_W + 0.15, 0, 0.11, 0, 0.72, hex(0x38363e), hex(0x5a5862));
  const doorStep = stoneMat ? mesh(stepStone.build(), stoneMat) : new THREE.Group();
  door.add(doorStep);
  doorStep.position.set(0, -0.1, -(gateZ + 0.215));
  // One of them on the step, in the same film's order: the small hand has just gone in.
  const STEP = { x: CELL_W * 0.45, y: 0.12, z: gateZ + 0.56, yaw: Math.PI / 2 + 0.06 };
  spots.doorStep = STEP;
  spots.door = { x: CELL_W / 2, y: 0.1, z: gateZ + 0.2, handY: 0.84 };
  // The film's real distances, so a shot that uses them is the shot that's been looked at.
  spots.doorShots = {
    door: { p: [1.7, 2.1, gateZ + 3.7], l: [0.66, 0.86, gateZ + 0.5], f: 40 },
    street: { p: [0, 1.6, gateZ + 18.2], l: [0, 2, gateZ], f: 54 },
  };

  const handSoup = new Soup(261);
  const handPoses = [];
  for (const [name, curl, spread] of [['palm', 0.03, 1], ['closing', 0.5, 0.45], ['closed', 0.97, 0]]) {
    const start = handSoup.count();
    addHand(handSoup, curl, { spread, thumbOut: name === 'palm' ? 1 : 0.5 });
    handPoses.push([name, start, handSoup.count() - start]);
  }
  const handGeo = handSoup.build();
  const doorHand = add('doorHand', mesh(handGeo, paintStill));
  const handRange = Object.fromEntries(handPoses.map(([n, a0, c]) => [n, [a0, c]]));
  handRange.pull = [0, 0];
  // Each pose has its own place: out and up, palm to the sky; coming down; a fist going back in.
  const HAND_AT = { x: spots.door.x + 0.02, y: spots.door.handY + 0.1, z: gateZ + 0.215 + 0.72 };
  const HAND_POSE = { palm: [0, 0, 0, -0.2, -0.32], closing: [0, -0.035, -0.05, -0.08, -0.2], closed: [0.05, -0.09, -0.26, 0.12, -0.05], pull: [0, 0, 0, 0, 0] };
  // Pulling it shut: only the fingers, round the edge of the leaf, dark on its lit paper.
  const pullSoup = new Soup(263);
  pullSoup.g = 1;
  pullSoup.layer = LAYER.MASK;
  const fingerC = film(0x1a0c08);
  for (let f = 0; f < 4; f++) {
    const y = 0.82 + f * 0.06;
    const len = [0.17, 0.2, 0.21, 0.18][f];
    for (const sd of [1, -1]) pullSoup.tube([[L1 + 0.03, y, sd * 0.012], [L1 + 0.02, y, sd * 0.03], [L1 - len * 0.5, y + 0.004, sd * 0.034], [L1 - len, y + 0.002, sd * 0.03]], (k) => { const r = 0.024 - k * 0.003; return [r, r]; }, 5, fingerC, { flat: true, up: [0, 1, 0], caps: true, layer: LAYER.MASK });
  }
  const pullM = mesh(pullSoup.build(), paintStill);
  pullM.visible = false;
  leaf.add(pullM);
  let pulling = false;
  doorHand.pose = (name) => {
    const r = handRange[name] ?? handRange.palm;
    handGeo.setDrawRange(r[0], r[1]);
    pulling = name === 'pull';
    pullM.visible = pulling && doorHand.visible;
    const q = HAND_POSE[name] ?? HAND_POSE.palm;
    doorHand.position.set(HAND_AT.x + q[0], HAND_AT.y + q[1], HAND_AT.z + q[2]);
    doorHand.rotation.set(q[3], -0.62, q[4]);
  };
  doorHand.pose('palm');

  // ---------- the Lantern floor's wall ----------
  // A wall of bare niches, one lamp in each, every one lit. No names, no one in any of them.
  const T4 = 4 * TIER_H;
  const wallZ = bodyHalf(4) + 0.82;
  const NICHE_W = 0.66; const NICHE_H = 0.78;
  const nicheStone = new Stone();
  const rows = 6;
  const wallEnd = bodyHalf(4) - 0.1;
  const BAY = 1.7; // the last stretch of wall, past the last lamp: bare, with the hooks in it
  const cols = Math.floor((wallEnd * 2 - BAY) / NICHE_W);
  const x0 = -wallEnd;
  const facade = hex(0x8a6a3e);
  const facadeTop = hex(0xa98a58);
  const backC = hex(0x120904);
  const lipC = hex(0xb08a54);
  const O = [0, T4, wallZ];
  const X = [1, 0, 0];
  const Z = [0, 0, 1];
  // The face of the wall behind them, with a plinth you could sit a lamp on, and a cornice.
  nicheStone.box(O, X, Z, x0 - 0.1, wallEnd + 0.1, 0, 0.24, 0, 0.12, facade, facadeTop);
  nicheStone.box(O, X, Z, x0 - 0.1, wallEnd + 0.1, rows * NICHE_H + 0.24, rows * NICHE_H + 0.42, 0, 0.16, facade, facadeTop);
  // The bare bay at the end of the row: plain wall, with no courses of stone for the hooks to get lost in.
  nicheStone.skin = SKIN.NONE;
  nicheStone.box(O, X, Z, x0 + cols * NICHE_W, wallEnd + 0.1, 0.24, rows * NICHE_H + 0.24, -0.1, 0.1, facade.clone().multiplyScalar(0.92), facadeTop);
  nicheStone.skin = STONE_SKIN;
  const gut = { col: Math.floor(cols * 0.62), row: 1 };
  const flames = [];
  const quadFace = (s, x0_, x1_, y0_, y1_, z_, col, center) => {
    s.quad([x0_, T4 + y0_, wallZ + z_], [x1_, T4 + y0_, wallZ + z_], [x1_, T4 + y1_, wallZ + z_], [x0_, T4 + y1_, wallZ + z_], col, center);
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = x0 + (c + 0.5) * NICHE_W;
      const yb = 0.24 + r * NICHE_H;
      const hw = NICHE_W * 0.33; const hh = NICHE_H * 0.82;
      const yt = yb + hh;
      const behind = [cx, T4 + yb + hh / 2, wallZ - 1];
      const tone = (k) => lipC.clone().multiplyScalar(k);
      const t1 = 0.86 + ((c * 7 + r * 13) % 5) * 0.07;
      // The solid of the wall between the openings.
      nicheStone.quad([cx - NICHE_W / 2, T4 + yb - 0.01, wallZ + 0.1], [cx - hw, T4 + yb - 0.01, wallZ + 0.1], [cx - hw, T4 + yb + NICHE_H - 0.01, wallZ + 0.1], [cx - NICHE_W / 2, T4 + yb + NICHE_H - 0.01, wallZ + 0.1], facade.clone().multiplyScalar(t1), behind);
      nicheStone.quad([cx + hw, T4 + yb - 0.01, wallZ + 0.1], [cx + NICHE_W / 2, T4 + yb - 0.01, wallZ + 0.1], [cx + NICHE_W / 2, T4 + yb + NICHE_H - 0.01, wallZ + 0.1], [cx + hw, T4 + yb + NICHE_H - 0.01, wallZ + 0.1], facade.clone().multiplyScalar(t1), behind);
      nicheStone.quad([cx - hw, T4 + yt, wallZ + 0.1], [cx + hw, T4 + yt, wallZ + 0.1], [cx + hw, T4 + yb + NICHE_H - 0.01, wallZ + 0.1], [cx - hw, T4 + yb + NICHE_H - 0.01, wallZ + 0.1], facade.clone().multiplyScalar(t1), behind);
      nicheStone.quad([cx - hw, T4 + yb - 0.01, wallZ + 0.1], [cx + hw, T4 + yb - 0.01, wallZ + 0.1], [cx + hw, T4 + yb + 0.03, wallZ + 0.1], [cx - hw, T4 + yb + 0.03, wallZ + 0.1], tone(t1 * 1.1), behind);
      // The inside: dark back, a lit sill, the sides catching the flame.
      quadFace(nicheStone, cx - hw, cx + hw, yb + 0.03, yt, -0.1, backC, behind);
      const side = lipC.clone().multiplyScalar(0.46);
      nicheStone.quad([cx - hw, T4 + yb + 0.03, wallZ - 0.1], [cx - hw, T4 + yb + 0.03, wallZ + 0.1], [cx - hw, T4 + yt, wallZ + 0.1], [cx - hw, T4 + yt, wallZ - 0.1], side, [cx - hw - 1, T4 + yb + 0.3, wallZ]);
      nicheStone.quad([cx + hw, T4 + yb + 0.03, wallZ - 0.1], [cx + hw, T4 + yb + 0.03, wallZ + 0.1], [cx + hw, T4 + yt, wallZ + 0.1], [cx + hw, T4 + yt, wallZ - 0.1], side, [cx + hw + 1, T4 + yb + 0.3, wallZ]);
      nicheStone.quad([cx - hw, T4 + yb + 0.03, wallZ - 0.1], [cx + hw, T4 + yb + 0.03, wallZ - 0.1], [cx + hw, T4 + yb + 0.03, wallZ + 0.1], [cx - hw, T4 + yb + 0.03, wallZ + 0.1], lipC, [cx, T4 + yb - 1, wallZ]);
      // A round clay dish with oil in it, a wick, and the flame sat on the wick.
      const dishY = T4 + yb + 0.03;
      const dishTop = dishY + 0.045;
      const ringAt = (r0, y) => [0, 1, 2, 3, 4, 5].map((i) => { const a = (i / 6) * TAU + 0.26; return [cx + Math.cos(a) * r0, y, wallZ + Math.sin(a) * r0 * 0.8]; });
      const low = ringAt(0.05, dishY);
      const high = ringAt(0.092, dishTop);
      for (let i = 0; i < 6; i++) nicheStone.quad(low[i], low[(i + 1) % 6], high[(i + 1) % 6], high[i], hex(0x4a2c1a), [cx, dishY, wallZ]);
      const oil = hex(0x24140c);
      const top = [cx, dishTop - 1, wallZ];
      nicheStone.quad(high[0], high[1], high[2], high[3], oil, top);
      nicheStone.quad(high[3], high[4], high[5], high[0], oil, top);
      nicheStone.box([cx, dishTop, wallZ], X, Z, -0.007, 0.007, -0.002, 0.03, -0.007, 0.007, hex(0x120a08));
      const guttering = c === gut.col && r === gut.row;
      flames.push({ x: cx, y: dishTop + 0.018, z: wallZ, guttering, seed: c * 1.7 + r * 3.1, r, c });
    }
  }
  const niches = add('niches', new THREE.Group());
  if (stoneMat) niches.add(mesh(nicheStone.build(), stoneMat));
  // The flames: one quad each, upright, turned to the camera. A few hard values, no soft glow here.
  const flameG = new THREE.InstancedBufferGeometry();
  flameG.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  flameG.setIndex([0, 1, 2, 0, 2, 3]);
  const fa = new Float32Array(flames.length * 4);
  const fb = new Float32Array(flames.length);
  flames.forEach((f, i) => { fa.set([f.x, f.y, f.z, f.seed], i * 4); fb[i] = f.guttering ? 0.18 : 1; });
  const flameK = new THREE.InstancedBufferAttribute(fb, 1);
  flameG.setAttribute('aP', new THREE.InstancedBufferAttribute(fa, 4));
  flameG.setAttribute('aK', flameK);
  flameG.instanceCount = flames.length;
  const flameMesh = new THREE.Mesh(flameG, new THREE.ShaderMaterial({
    uniforms: { uTime: U.time },
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec4 aP;attribute float aK;uniform float uTime;varying vec2 vQ;varying float vK;
      void main(){
        // It gutters by leaning and shrinking, at a low rate of its own: a stepped hand, not a shimmer.
        float tick=floor(uTime*9.+aP.w*3.);
        float h=fract(sin(tick*12.9+aP.w)*43758.5);
        float k=aK*(.86+.2*h);
        vec4 mv=viewMatrix*vec4(aP.xyz,1.);
        mv.xy+=vec2(position.x*.11*(.6+.4*k)+(h-.5)*.02*position.y,position.y*.21*k);
        vQ=vec2(position.x*2.,position.y);vK=aK;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      varying vec2 vQ;varying float vK;
      void main(){
        float w=(1.-vQ.y)*sqrt(max(vQ.y*1.5,0.))*1.45;
        float a=abs(vQ.x);
        if(a>w)discard;
        float e=a/max(w,.001);
        vec3 c=e>.5?vec3(1.05,.3,.035):(e>.2&&vQ.y<.62)||vQ.y>.46?vec3(1.42,.64,.09):vec3(1.72,1.08,.28);
        if(vK<.5)c=mix(vec3(.9,.2,.03),c,vK*2.);
        gl_FragColor=vec4(c,1.);
      }`,
  }));
  flameMesh.frustumCulled = false;
  // Drawn after the guttering niche's own card, or that would go over its flame.
  flameMesh.material.transparent = true;
  flameMesh.renderOrder = 3;
  niches.add(flameMesh);
  // A lamp's stacked rings: on some of them, so a row reads as a row of little lights and not a sheet.
  const nicheSprites = new PaintSprites(U);
  flames.forEach((f, i) => { if (!f.guttering && i % 4 === 0) nicheSprites.add(f.x, f.y + 0.06, f.z + 0.14, 0.5, 0xff8a20, HALO.LAMP, 0.16); });
  const haloMesh = nicheSprites.build();
  if (haloMesh) niches.add(haloMesh);
  const gutIndex = flames.findIndex((f) => f.guttering);
  spots.gutteringLamp = { x: flames[gutIndex].x, y: flames[gutIndex].y, z: flames[gutIndex].z };
  // One card over the guttering niche. Low, its opening goes nearly dark; as the flame catches the dark
  // lifts, and a warm stack of rings comes out over the wall round it. One draw, and only in film 2.
  const gutF = flames[gutIndex];
  const openW = NICHE_W * 0.33;
  const openH = NICHE_H * 0.82;
  const openY = T4 + 0.24 + gutF.r * NICHE_H + openH / 2 + 0.03;
  const cardG = new THREE.PlaneGeometry(2.6, 2.6);
  const cardU = { uK: { value: 0.18 }, uTone: FOX.tone, uOpen: { value: new THREE.Vector2(openW, openH / 2) } };
  const card = new THREE.Mesh(cardG, new THREE.ShaderMaterial({
    uniforms: cardU,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: 'varying vec2 vP;void main(){vP=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      uniform float uK;uniform vec2 uOpen;uniform mediump sampler2DArray uTone;varying vec2 vP;
      void main(){
        vec2 d=abs(vP-vec2(0.,${(gutF.y + 0.12 - openY).toFixed(3)}))*vec2(1.,.82);
        float r=length(d);
        vec4 st=texture(uTone,vec3(vP*.7+.3,${LAYER.SCARF}.));
        // Stacked rings, not a soft glow: three hard steps, their edges a brush's.
        float g=(1.-smoothstep(.0,1.25,r))+(st.r-.5)*.2;
        float rings=step(.3,g)*.34+step(.55,g)*.33+step(.78,g)*.33;
        vec2 o=abs(vP)-uOpen;
        float inside=step(max(o.x,o.y),0.);
        float dim=inside*.76*(1.-smoothstep(.12,.8,uK));
        vec3 c=vec3(.8,.3,.04)*rings*uK*uK*mix(.2,.36,inside);
        gl_FragColor=vec4(c,dim);
      }`,
  }));
  card.position.set(gutF.x, openY, wallZ + 0.106);
  card.frustumCulled = false;
  card.renderOrder = 2;
  niches.add(card);
  niches.flame = (k) => { fb[gutIndex] = Math.max(0.06, k); flameK.needsUpdate = true; cardU.uK.value = clamp01(k); };

  // The end of the row. Two hooks forged out of the bare wall with nothing on them, open toward you,
  // and under each the long pale place something rubbed, hanging there for years.
  const hookSoup = new Soup(281);
  const hookX = x0 + cols * NICHE_W;
  const hookFace = wallZ + 0.1;
  const hookY = T4 + 1.72;
  const hookOf = (x, seed) => {
    // The iron: a stem out from the wall, down, and round into an open point.
    const j = (dx, dy, dz) => [x + dx, hookY + dy, hookFace + dz];
    const line = [j(0, 0.12, 0), j(0, 0.125, 0.07), j(0, 0.08, 0.125), j(0, -0.03, 0.14), j(0.008, -0.135, 0.14), j(0.04, -0.205, 0.14), j(0.095, -0.215, 0.14), j(0.14, -0.165, 0.135), j(0.155, -0.09, 0.125), j(0.16, -0.035, 0.12)];
    const R = (k) => { const r = k < 5 ? 0.027 - k * 0.0012 : 0.021 * (1 - (k - 5) / 4.4); return [Math.max(r, 0.002), Math.max(r, 0.002)]; };
    hookSoup.g = 0.76;
    hookSoup.tube(line, R, 6, (k, i) => ((k + i) % 3 === 0 ? 0x6a3a22 : IRON_DARK), { contrast: 0.9, up: [1, 0, 0], caps: true, layer: LAYER.ROBE, uvAlong: 2, jitter: 0.2 });
    // Its hard shadow on the wall, thrown down and to the right, which is what stands it off the wall.
    hookSoup.g = 0.97;
    const shade = line.slice(2).map((q) => [q[0] + 0.06, q[1] - 0.075, hookFace + 0.012]);
    hookSoup.tube(shade, (k) => [R(k + 2)[0], 0.004], 4, film(0x8e4c24), { flat: true, up: [0, 0, 1], turn: 0.5, layer: LAYER.ROBE, uvAlong: 2 });
  };
  hookOf(hookX + 0.5, 1);
  hookOf(hookX + 1.12, 2);
  const hooks = add('hooks', new THREE.Group());
  const hookGeo = hookSoup.build();
  hookGeo.translate(0, -T4, 0);
  hooks.add(mesh(hookGeo, paintStill), mesh(hookGeo, inkStill));
  hooks.position.y = T4;
  // Under each, the long pale place something rubbed, hanging there for years: not a shape on the wall,
  // only less paint, its edge going by the strokes. One card, two quads.
  const rubP = []; const rubUv = [];
  for (const [x, seed] of [[hookX + 0.54, 0.13], [hookX + 1.16, 0.61]]) {
    const W = 0.34; const Y1 = -0.1; const Y0 = -1.46;
    const quad = [[-W, Y0], [W, Y0], [W, Y1], [-W, Y0], [W, Y1], [-W, Y1]];
    for (const [qx, qy] of quad) { rubP.push(x + qx, T4 - T4 + qy + (hookY - T4), hookFace + 0.006); rubUv.push(qx / W, (qy - Y0) / (Y1 - Y0), seed); }
  }
  const rubG = new THREE.BufferGeometry();
  rubG.setAttribute('position', new THREE.Float32BufferAttribute(rubP, 3));
  rubG.setAttribute('aQ', new THREE.Float32BufferAttribute(rubUv, 3));
  const rubMesh = mesh(rubG, new THREE.ShaderMaterial({
    uniforms: { uTone: FOX.tone },
    transparent: true,
    depthWrite: false,
    vertexShader: 'attribute vec3 aQ;varying vec3 vQ;void main(){vQ=aQ;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      uniform mediump sampler2DArray uTone;varying vec3 vQ;
      void main(){
        // Strokes running down the wall: the top and bottom of something long, narrower at both ends.
        vec4 st=texture(uTone,vec3(vQ.y*1.1+vQ.z,vQ.x*.42+vQ.z*3.,${LAYER.SCARF}.));
        float h=sin(clamp(vQ.y*1.05,0.,1.)*3.1416);
        float w=.25+.72*pow(h,.6);
        float e=1.-abs(vQ.x)/w;
        float a=smoothstep(.0,.42,e+(st.r-.55)*.9+(st.g-.5)*.55)*smoothstep(.0,.18,vQ.y+(st.r-.5)*.2);
        if(a<.01)discard;
        gl_FragColor=vec4(vec3(.8,.5,.25)*(.86+(st.r-.5)*.5),a*.3);
      }`,
  }));
  hooks.add(rubMesh);
  spots.hooks = { x: hookX + 0.84, y: hookY - 0.1, z: hookFace + 0.1 };

  // A fox's shadow, thrown along a wall. The same kind of mark as the shadows on the paper.
  const shadowU = { tA: { value: atlas }, uK: { value: 0.72 } };
  const shadowG = new THREE.PlaneGeometry(1.25, 3.3);
  shadowG.translate(0, 1.65, 0);
  const wallShadow = add('wallShadow', new THREE.Mesh(shadowG, new THREE.ShaderMaterial({
    uniforms: shadowU,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      uniform sampler2D tA;uniform float uK;varying vec2 vUv;
      void main(){
        // One walker, out of the fourth cell. A shadow on a lamp-lit wall is warm, not black.
        vec2 p=vec2(.568+(vUv.x-.5)*.19,vUv.y*.5);
        float a=p.x<.5?0.:texture2D(tA,p).a;
        gl_FragColor=vec4(.05,.02,.012,a*uK);
      }`,
  })));
  wallShadow.frustumCulled = false;
  const shadowFrom = hookX - 2.2;
  const shadowTo = hookX + 2.6;
  wallShadow.position.set(shadowFrom, T4 + 0.1, wallZ + 0.116);
  wallShadow.slide = (k) => { wallShadow.position.x = shadowFrom + (shadowTo - shadowFrom) * clamp01(k); };

  // ---------- stone: the road's ends and the Crown's last steps ----------
  const stepTop = hex(0x9a96a0);
  const stepSide = hex(0x4c4a58);
  const flightOf = (s, o, dir, width, treads, run, rise, broken, rnd, solid = false) => {
    const [dx, dz] = dir;
    const x = [dz, 0, -dx];
    const z = [dx, 0, dz];
    for (let i = 0; i < treads; i++) {
      const y1 = i * rise + rise;
      const left = broken ? clamp01((treads - 1 - i) / 2) : 1;
      const wl = width / 2 - (broken && i >= treads - 3 ? (treads - 1 - i < 1 ? 0.8 : 0.3) * rnd() * width * 0.3 : 0);
      const wr = width / 2 - (broken && i >= treads - 3 ? (treads - 1 - i < 1 ? 1 : 0.4) * rnd() * width * 0.4 : 0);
      const under = broken ? Math.max(0.5, 1.5 * left + 0.4 * rnd()) : solid ? y1 + 0.3 : 1.2;
      const k = 0.88 + rnd() * 0.24;
      s.box(o, x, z, -wl, wr, y1 - rise - under, y1, i * run, i * run + run + 0.02, stepSide.clone().multiplyScalar(k), stepTop.clone().multiplyScalar(k));
    }
    if (broken) {
      // A broken lip of the last tread and a few stones still hanging on under it.
      for (let i = 0; i < 4; i++) {
        const a = -width * 0.4 + rnd() * width * 0.8;
        const w = 0.25 + rnd() * 0.45;
        s.box(o, x, z, a, a + w, (treads - 1) * rise - 0.9 - rnd() * 0.6, (treads - 1) * rise - 0.3, treads * run + rnd() * 0.1, treads * run + 0.18 + rnd() * 0.35, stepSide, stepSide);
      }
    }
  };
  const stairStone = new Stone();
  const stairRnd = makeRng(7171);
  const raftEnds = [];
  RAFTS.forEach((r, k) => {
    for (const sd of [1, -1]) {
      const n = RAFTS[(k + sd + RAFTS.length) % RAFTS.length];
      const dl = Math.hypot(n.x - r.x, n.z - r.z) || 1;
      const dx = (n.x - r.x) / dl; const dz = (n.z - r.z) / dl;
      // From the raft's edge, on the side away from the spire, along the road's own way round.
      const ax = Math.abs(dx); const az = Math.abs(dz);
      const reach = 5.5 / Math.max(ax, az);
      const ox = r.x + dx * (reach - 0.2); const oz = r.z + dz * (reach - 0.2);
      const rise = (n.y - r.y) >= 0 ? 0.26 : -0.26;
      const treads = 8;
      const run = 0.72;
      flightOf(stairStone, [ox, r.y - (rise < 0 ? 0 : 0), oz], [dx, dz], 3.1, treads, run, rise, true, stairRnd);
      raftEnds.push({ raft: k, x: ox + dx * (treads * run), y: r.y + rise * treads, z: oz + dz * (treads * run), dx, dz });
    }
  });
  const stairEnds = add('stairEnds', stoneMat ? mesh(stairStone.build(), stoneMat) : new THREE.Group());
  spots.stairEnds = raftEnds;

  // The Crown's last flight: up the +x side, against the wall, and stopping short of anything.
  const T13 = 13 * TIER_H;
  const crownStone = new Stone();
  const CH = bodyHalf(13);
  flightOf(crownStone, [CH + 1.75, T13, 6.3], [0, -1], 3.2, 12, 0.92, 0.3, false, stairRnd);
  const crownSteps = add('crownSteps', stoneMat ? mesh(crownStone.build(), stoneMat) : new THREE.Group());
  spots.crownRest = { x: CH + 1.75, y: T13 + 3.6, z: 6.3 - 12 * 0.92, yaw: Math.PI / 2, top: { x: CH + 1.75, y: T13 + 3.6, z: 6.3 - 11 * 0.92 } };

  // A long flight for the procession: down the film's own hillside. Local: climbs +z from the origin.
  const flightStone = new Stone();
  const FL_TREADS = 40; const FL_RUN = 0.8; const FL_RISE = 0.34;
  flightOf(flightStone, [0, 0, 0], [0, 1], 3.4, FL_TREADS, FL_RUN, FL_RISE, false, stairRnd, true);
  const flight = add('flight', stoneMat ? mesh(flightStone.build(), stoneMat) : new THREE.Group());
  flight.rise = FL_RISE / FL_RUN;
  // Stands the flight there, going up along yaw (0 is +z), and gives the path a procession walks up it.
  flight.place = (x, y, z, yaw = 0) => { flight.position.set(x, y, z); flight.rotation.y = yaw; return flight; };
  flight.pathFrom = (x, y, z, metres = 30, yaw = 0) => {
    const dx = Math.sin(yaw); const dz = Math.cos(yaw);
    const path = [[x, y + FL_RISE, z], [x + dx * metres, y + FL_RISE + metres * flight.rise, z + dz * metres]];
    path.treads = { y0: y, run: FL_RUN, rise: FL_RISE };
    return path;
  };
  // A clean place for it: a bare stretch of the old town, no eave or wall across it.
  spots.flight = { x: -44, y: 0.02, z: 35, yaw: Math.PI / 2 };

  // ---------- the bell's rope ----------
  // The temple's red rope, along the boards and up to the clapper, wound round it and made off.
  const D = DECKS[3];
  const bellX = D.x + D.half - 1.05;
  const bellZ = D.z;
  const bellY = D.y + 1.1;
  spots.bell = { x: bellX, y: bellY, z: bellZ };
  const rope = 0xb02618;
  const ropeD = 0x6a1610;
  const ropeColor = (k) => (k % 2 ? rope : ropeD);
  const clapSoup = new Soup(291);
  clapSoup.g = 0.34;
  clapSoup.tube([[bellX, bellY + 1, bellZ], [bellX, bellY + 0.04, bellZ]], 0.02, 5, 0x2c2a26, { contrast: 0.8, caps: true });
  clapSoup.tube([[bellX, bellY + 0.04, bellZ], [bellX, bellY - 0.1, bellZ], [bellX, bellY - 0.2, bellZ], [bellX, bellY - 0.28, bellZ]], (k) => [[0.04, 0.09, 0.095, 0.05][k], [0.04, 0.09, 0.095, 0.05][k]], 7, 0x4a4c3c, { contrast: 0.9, caps: true });
  const clapper = atHeight(clapSoup.build(), paintStill, D.y);
  const boundSoup = new Soup(293);
  boundSoup.g = 0.6;
  // The turns round the clapper, then down to the boards and off along them, to the temple.
  const turns = [];
  for (let i = 0; i <= 24; i++) { const a = (i / 24) * TAU * 3.5; turns.push([bellX + Math.cos(a) * 0.105, bellY - 0.25 + (i / 24) * 0.24, bellZ + Math.sin(a) * 0.105]); }
  boundSoup.tube(turns, 0.018, 4, ropeColor, { contrast: 0.7, up: [0, 0, 1], layer: LAYER.LIMB, uvAlong: 2 });
  boundSoup.tube([turns[turns.length - 1], [bellX + 0.09, bellY + 0.02, bellZ - 0.08], [bellX + 0.05, bellY - 0.08, bellZ - 0.18], [bellX + 0.08, bellY - 0.2, bellZ - 0.2]], 0.016, 4, ropeColor, { contrast: 0.7, up: [0, 0, 1], layer: LAYER.LIMB, uvAlong: 2 });
  const groundY = D.y + 0.03;
  const boardPath = (first) => {
    const p = [first];
    p.push([first[0] - 0.28, groundY + 0.5, first[2] - 0.05], [first[0] - 0.55, groundY + 0.06, first[2] - 0.1]);
    for (let i = 1; i <= 8; i++) p.push([bellX - 0.55 - i * 1.05, groundY + 0.015, bellZ - 0.1 + Math.sin(i * 1.3) * 0.16 - i * 0.38]);
    return p;
  };
  boundSoup.tube(boardPath(turns[0]), 0.022, 4, ropeColor, { contrast: 0.7, up: [0, 0, 1], layer: LAYER.LIMB, uvAlong: 2 });
  const boundRope = atHeight(boundSoup.build(), paintStill, D.y);
  const looseSoup = new Soup(295);
  looseSoup.g = 0.6;
  // Fallen: a slack heap under the bell, the rest as it was. The knot's old shape is still in it.
  const slack = [[bellX + 0.2, groundY + 0.02, bellZ + 0.1]];
  for (let i = 1; i <= 26; i++) { const a = i * 0.62 + Math.sin(i * 1.7) * 0.8; const r = 0.1 + (i % 7) * 0.035 + i * 0.006; slack.push([bellX + 0.12 + Math.cos(a) * r, groundY + 0.02 + (i % 4) * 0.012, bellZ + Math.sin(a) * r * 0.8]); }
  looseSoup.tube(boardPath(slack[slack.length - 1]).map((p, i) => (i === 1 ? [p[0], groundY + 0.03, p[2]] : p)), 0.022, 4, ropeColor, { contrast: 0.7, up: [0, 0, 1], layer: LAYER.LIMB, uvAlong: 2 });
  looseSoup.tube(slack, 0.02, 4, ropeColor, { contrast: 0.7, up: [0, 0, 1], layer: LAYER.LIMB, uvAlong: 2 });
  const looseRope = atHeight(looseSoup.build(), paintStill, D.y);
  looseRope.visible = false;
  const bellRope = add('bellRope', new THREE.Group());
  bellRope.add(clapper, boundRope, looseRope);
  bellRope.bound = (on) => { boundRope.visible = on; looseRope.visible = !on; };

  // ---------- what a rainless street needs ----------
  // The sky has shut off: the rain and its crowns held off, nothing running down the walls. And
  // what's still coming down from the eaves: a last few drops, each one slower to come, then none,
  // and on the puddles the last rings going out. Nothing lands near the door.
  const DRIPS = 26;
  const dripRnd = makeRng(8181);
  const dripG = new THREE.InstancedBufferGeometry();
  dripG.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  dripG.setIndex([0, 1, 2, 0, 2, 3]);
  const dA = new Float32Array(DRIPS * 4);
  const dB = new Float32Array(DRIPS * 3);
  for (let i = 0; i < DRIPS; i++) {
    const sd = i % 2 ? 1 : -1;
    const x = sd * (3 + dripRnd() * 9);
    const z = gateZ + 2 + dripRnd() * 20;
    dA.set([x, 3.4 + dripRnd() * 2.6, z, dripRnd()], i * 4);
    dB.set([0.45 + dripRnd() * 0.5, dripRnd(), dripRnd()], i * 3);
  }
  dripG.setAttribute('aA', new THREE.InstancedBufferAttribute(dA, 4));
  dripG.setAttribute('aB', new THREE.InstancedBufferAttribute(dB, 3));
  dripG.instanceCount = DRIPS;
  const dripU = { uT: { value: 0 }, uK: { value: 0 }, uC: { value: new THREE.Color(0.5, 0.68, 0.76) }, tA: { value: view.enemyView.paint.atlas } };
  const drips = new THREE.Mesh(dripG, new THREE.ShaderMaterial({
    uniforms: dripU,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec4 aA;attribute vec3 aB;uniform float uT,uK;varying vec2 vQ;varying float vA,vRing;
      void main(){
        // Each has its own slow clock. It falls for a third of it, and rings the water after.
        float period=2.2+aB.y*2.6;
        float p=fract(uT/period+aA.w);
        float fall=clamp(p*3.2,0.,1.);
        float y=aA.y*(1.-fall*fall);
        vRing=step(1.,fall);
        // Later ones never start: they stop one by one, all gone by the time uK reaches 0.
        float on=step(aB.z,uK);
        float r=vRing*fract((p*3.2-1.)*.7)*.95;
        vec4 mv;
        if(vRing>.5){
          vec3 w=vec3(aA.x+position.x*r,.03,aA.z+position.y*r);
          mv=viewMatrix*vec4(w,1.);
          vA=on*(1.-fract((p*3.2-1.)*.7));
        }else{
          mv=viewMatrix*vec4(aA.x,y,aA.z,1.);
          mv.xy+=position.xy*vec2(.016,.085);
          vA=on*.9;
        }
        vQ=position.xy;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform vec3 uC;uniform sampler2D tA;varying vec2 vQ;varying float vA,vRing;
      void main(){
        if(vA<.01)discard;
        float a=vA;
        vec3 c=uC;
        // On the water, the monsters' atlas has a ring of strokes, so it's a hand's ring, not a circle.
        if(vRing>.5){vec4 s=texture2D(tA,(vQ*.5+.5)*.5+vec2(.5,0.));a*=s.a*.5;c*=.7+.6*s.g;}
        else c*=1.5;
        gl_FragColor=vec4(c,a);
      }`,
  }));
  drips.frustumCulled = false;
  const rainless = add('rainless', new THREE.Group());
  rainless.add(drips);
  const look = view.look;
  let held = false;
  let dripK = 0;
  const liveBack = U.pLive.value[0].z;
  rainless.set = (on) => {
    held = on;
    rainless.visible = on;
    if (on) { dripK = 1; } else U.pLive.value[0].z = liveBack;
  };
  // The climb's own weather update runs every frame; this overrules it, afterwards, only while held.
  const lookUpdate = look.update.bind(look);
  look.update = (...a) => {
    lookUpdate(...a);
    if (!held) return;
    look.rain.visible = false;
    look.splash.visible = false;
    look.splashU.a.value = 0;
    U.rainK.value = 0;
    U.pLive.value[0].z = 0;
    // cinema.js reads this for the water on the lens, and dries the glass at its own pace.
    look.rainK = 0;
  };

  // ---------- the world answering: paper lanterns, and shutters floor by floor ----------
  // Like the door and the hand: the world doing something, said with no words. Both are only ever shown by a film.
  //
  // props.lanterns   paper lanterns, lit from inside. One small draw for all of them. A film puts each
  //                  where it is this frame: .put(i, x, y, z, size, glow 0..1, tilt), then .done(n) hides the rest.
  // props.shutters   the street's left wall, its windows' shutters. .open(k): k 0 all shut, up to
  //                  spots.shutters.rows all open, the lowest floor first, each window a beat after the last.
  //                  Warm light comes up behind each one as it opens, and in some of them someone stands.
  const LANTERN_CAP = 16;
  const lanternGeo = (() => {
    // A round paper lantern, a little taller than wide, a dark ring top and bottom.
    const prof = [[0.001, 0], [0.13, 0.005], [0.2, 0.05], [0.25, 0.16], [0.27, 0.3], [0.25, 0.45], [0.19, 0.56], [0.12, 0.6], [0.001, 0.605]];
    const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y - 0.3)), 14);
    return g;
  })();
  const lanternMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec3 vP;varying vec3 vI;varying float vEdge;
      void main(){
        vP=position;
        vI=vec3(1.);
        #ifdef USE_INSTANCING_COLOR
        vI=instanceColor;
        #endif
        vec4 mv=modelViewMatrix*instanceMatrix*vec4(position,1.);
        vec3 n=normalize(normalMatrix*mat3(instanceMatrix)*normal);
        vEdge=1.-abs(dot(n,normalize(-mv.xyz)));
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vP;varying vec3 vI;varying float vEdge;
      void main(){
        float glow=vI.r,seed=vI.g;
        float a=atan(vP.x,vP.z);
        float y=vP.y+.3;
        // Paper over bamboo: ribs round it, a seam down it, all of it a little uneven, as if brushed.
        float rib=smoothstep(.82,.97,abs(sin(y*40.+sin(a*3.+seed*9.)*.6)));
        float seam=smoothstep(.9,.99,cos(a*4.+seed*6.));
        float hot=clamp(1.-abs(y-.27)*2.6,0.,1.);
        float flick=.9+.1*sin(uTime*9.+seed*40.)*sin(uTime*5.3+seed*13.);
        vec3 lit=mix(vec3(.88,.22,.03),vec3(1.,.6,.24),hot*hot)*flick;
        vec3 dark=vec3(.16,.08,.07);
        vec3 c=mix(dark,lit,glow*(1.-vEdge*.55));
        c*=1.-rib*.35-seam*.25;
        float cap=step(y,.035)+step(.565,y);
        c=mix(c,vec3(.08,.04,.04),cap);
        gl_FragColor=vec4(c,1.);
      }`,
  });
  const lanterns = add('lanterns', new THREE.InstancedMesh(lanternGeo, lanternMat, LANTERN_CAP));
  lanterns.frustumCulled = false;
  lanterns.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  {
    const c = new THREE.Color();
    for (let i = 0; i < LANTERN_CAP; i++) {
      lanterns.setMatrixAt(i, m0.makeScale(0, 0, 0));
      lanterns.setColorAt(i, c.setRGB(0, (i * 0.618) % 1, 0));
    }
  }
  const lq = new THREE.Quaternion();
  const lEuler = new THREE.Euler();
  const lColor = new THREE.Color();
  const lScale = new THREE.Vector3();
  const lPos = new THREE.Vector3();
  lanterns.put = (i, x, y, z, size = 1, glow = 1, tilt = 0) => {
    if (i >= LANTERN_CAP) return;
    lq.setFromEuler(lEuler.set(tilt, i * 1.3, tilt * 0.6));
    lanterns.setMatrixAt(i, m0.compose(lPos.set(x, y, z), lq, lScale.set(size, size, size)));
    lanterns.setColorAt(i, lColor.setRGB(glow, (i * 0.618) % 1, 0));
  };
  lanterns.done = (n) => {
    for (let i = n; i < LANTERN_CAP; i++) lanterns.setMatrixAt(i, m0.makeScale(0, 0, 0));
    lanterns.instanceMatrix.needsUpdate = true;
    if (lanterns.instanceColor) lanterns.instanceColor.needsUpdate = true;
  };
  lanterns.cap = LANTERN_CAP;
  lanterns.time = (t) => { lanternMat.uniforms.uTime.value = t; };

  // The street's left wall: two tall houses side by side, their fronts at x = -19, looking across the
  // street at the right-hand stalls. Floors are about 3.9 m. Windows clear of the neon and of each other.
  // The wall's own paint sits a little off it, so each window is a box that stands out from the wall.
  const SH = { x: -19, out: 0.34, rows: 9, y0: 4.2, dy: 3.9, w: 1.3, h: 1.75, zs: [57.4, 61.2, 64.8, 70.6, 74.4] };
  spots.shutters = { x: SH.x, y0: SH.y0, dy: SH.dy, rows: SH.rows, z0: SH.zs[0], z1: SH.zs[SH.zs.length - 1] };
  const windows = [];
  {
    const rnd = makeRng(5531);
    for (let r = 0; r < SH.rows; r++) {
      for (const [c, z] of SH.zs.entries()) {
        // Not every window: some floors of a house are dark, some fronts end lower.
        if (rnd() < 0.22) continue;
        if (c < 3 && r > 7) continue;
        windows.push({ r, c, z, y: SH.y0 + r * SH.dy, beat: rnd() * 0.5 + c * 0.12, stay: rnd() < 0.12, fig: rnd() < 0.42 ? 1 : 0, lean: rnd() });
      }
    }
  }
  const shutters = add('shutters', new THREE.Group());
  const shutterLeaf = (side) => {
    const s = new Soup(281 + side);
    s.layer = LAYER.ROBE;
    s.g = 0.25;
    const wood = film(0x6a4630);
    const slat = film(0x2e1c16);
    const half = SH.w / 2;
    const zc = side * half / 2;
    s.block(0.03, SH.h / 2, zc, 0.05, SH.h, half - 0.02, wood, { contrast: 0.9 });
    for (let k = 0; k < 6; k++) s.block(0.06, 0.18 + k * ((SH.h - 0.36) / 5), zc, 0.02, 0.05, half - 0.12, slat, { flat: true });
    return s.build();
  };
  const leafL = instanced(shutterLeaf(1), paintStill, windows.length);
  const leafR = instanced(shutterLeaf(-1), paintStill, windows.length);
  leafL.count = windows.length;
  leafR.count = windows.length;
  // What's behind: a warm room, or the dark, and sometimes someone standing in it.
  const roomG = new THREE.PlaneGeometry(SH.w - 0.06, SH.h - 0.06);
  roomG.rotateY(Math.PI / 2);
  const roomMat = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec2 vUv;varying vec3 vI;
      void main(){
        vUv=uv;vI=vec3(0.);
        #ifdef USE_INSTANCING_COLOR
        vI=instanceColor;
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 vUv;varying vec3 vI;
      void main(){
        float light=vI.r,fig=vI.g,lean=vI.b;
        // A lamp low in the room: deep orange at the sill, a warm paper glow higher up. Never white.
        vec3 warm=mix(vec3(.46,.11,.025),vec3(.76,.34,.09),smoothstep(.0,.75,vUv.y)*(.55+.45*sin(vUv.x*3.1416)));
        vec3 c=mix(vec3(.018,.014,.022),warm,light);
        // Someone at the window: a head and shoulders, dark against the lamp behind them.
        vec2 q=vUv-vec2(.42+lean*.16,0.);
        float head=smoothstep(.13,.1,length((q-vec2(0.,.62))*vec2(1.,1.25)));
        float body=smoothstep(.3,.26,length((q-vec2(0.,.2))*vec2(.85,1.6)));
        float who=max(head,body)*fig*light;
        c=mix(c,vec3(.03,.02,.03),who*.92);
        gl_FragColor=vec4(c,1.);
      }`,
  });
  const rooms = new THREE.InstancedMesh(roomG, roomMat, windows.length);
  rooms.frustumCulled = false;
  rooms.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const frameSoup2 = new Soup(291);
  frameSoup2.layer = LAYER.ROBE;
  const timber2 = film(0x221616);
  const shQ = new THREE.Quaternion();
  const shY = new THREE.Vector3(0, 1, 0);
  for (const [i, wnd] of windows.entries()) {
    const { y, z } = wnd;
    const o = SH.out;
    frameSoup2.block(SH.x + o / 2, y - 0.07, z, o + 0.12, 0.14, SH.w + 0.3, timber2, { contrast: 0.6 }); // sill
    frameSoup2.block(SH.x + o / 2, y + SH.h + 0.06, z, o + 0.06, 0.12, SH.w + 0.2, timber2, { contrast: 0.6 }); // lintel
    frameSoup2.block(SH.x + o / 2, y + SH.h / 2, z - SH.w / 2 - 0.05, o, SH.h + 0.1, 0.1, timber2, { contrast: 0.6 }); // jambs
    frameSoup2.block(SH.x + o / 2, y + SH.h / 2, z + SH.w / 2 + 0.05, o, SH.h + 0.1, 0.1, timber2, { contrast: 0.6 });
    rooms.setMatrixAt(i, m0.compose(v0.set(SH.x + o - 0.08, y + SH.h / 2, z), q0.identity(), sOne));
    rooms.setColorAt(i, lColor.setRGB(0, wnd.fig, wnd.lean));
  }
  const frames2 = mesh(frameSoup2.build(), paintStill);
  shutters.add(leafL, leafR, rooms, frames2);
  shutters.open = (k) => {
    for (const [i, wnd] of windows.entries()) {
      const u = wnd.stay ? 0 : clamp01((k - wnd.r - wnd.beat) / 0.55);
      // Pushed open fast, and it swings the last of the way on its own.
      const e = 1 - (1 - u) * (1 - u) * (1 - u);
      const ang = e * (1.75 + wnd.lean * 0.3);
      leafL.setMatrixAt(i, m0.compose(v0.set(SH.x + SH.out, wnd.y, wnd.z - SH.w / 2), shQ.setFromAxisAngle(shY, ang), sOne));
      leafR.setMatrixAt(i, m0.compose(v0.set(SH.x + SH.out, wnd.y, wnd.z + SH.w / 2), shQ.setFromAxisAngle(shY, -ang * (0.92 + wnd.lean * 0.1)), sOne));
      rooms.setColorAt(i, lColor.setRGB(clamp01(u * 1.6 - 0.15), wnd.fig, wnd.lean));
    }
    leafL.instanceMatrix.needsUpdate = true;
    leafR.instanceMatrix.needsUpdate = true;
    rooms.instanceColor.needsUpdate = true;
  };
  shutters.open(0);
  shutters.windows = windows.length;
  // One shutter on the first floor, clear of the signs, opened a crack: k 0 shut, 1 a hand's width, with the
  // lamp behind it and someone at it. The first of the city to look up, in the Graves. open() resets it.
  const crackAt = Math.max(0, windows.findIndex((w) => w.c === 2 && w.r === 0));
  spots.crack = windows[crackAt] ? { x: SH.x + SH.out, y: windows[crackAt].y + SH.h / 2, z: windows[crackAt].z } : { x: SH.x, y: 5, z: 57.4 };
  shutters.crack = (k) => {
    const wnd = windows[crackAt];
    if (!wnd) return;
    const e = clamp01(k);
    leafL.setMatrixAt(crackAt, m0.compose(v0.set(SH.x + SH.out, wnd.y, wnd.z - SH.w / 2), shQ.setFromAxisAngle(shY, e * 0.72), sOne));
    leafR.setMatrixAt(crackAt, m0.compose(v0.set(SH.x + SH.out, wnd.y, wnd.z + SH.w / 2), shQ.setFromAxisAngle(shY, -e * 0.46), sOne));
    rooms.setColorAt(crackAt, lColor.setRGB(clamp01(e * 1.4), 1, 0.5)); // lean 0.5: whoever it is stands in the gap
    leafL.instanceMatrix.needsUpdate = true;
    leafR.instanceMatrix.needsUpdate = true;
    rooms.instanceColor.needsUpdate = true;
  };

  // The lit pane, on the same wall at the street's level: the film of the graves goes down to it.
  paper.position.set(SH.x + 0.3, 0.9, 57.1);
  paper.rotation.y = Math.PI / 2;
  spots.paperPane = { x: SH.x + 0.3, y: 0.9 + 1.05, z: 57.1 - 1.4 };

  // ---------- per frame ----------
  let seatedForced = false;
  let playOn = true;
  let tick = 0;
  let boilAt = 0;
  let dripClock = 0;
  const update = (dt, t) => {
    if (playOn) updateCoilDressing(t);
    else { rags.visible = false; caught.visible = false; iron.visible = false; }
    if (pulling) pullM.visible = doorHand.visible;
    if (!seatedForced) seated.visible = playOn && SEATED_KEEPERS && view.camera.position.y > 104 && view.camera.position.y < 172;
    if (lanterns.visible) lanterns.time(t);
    if (procession.visible || litter.visible) {
      if (t > boilAt) { boilAt = t + 0.125; tick += 1; boil.value.set(((tick * 0.37) % 1) * 0.2, ((tick * 0.61) % 1) * 0.2); }
    }
    if (procession.visible) {
      updateProcession();
      levelKey(procession.path[0][0], procession.path[0][1], procession.path[0][2], keyMoving.value);
    }
    if (held) {
      dripClock += dt;
      dripK = Math.max(0, dripK - dt / 9);
      dripU.uT.value = dripClock;
      dripU.uK.value = dripK;
    }
  };
  // Runs straight after the Coil's bones are laid for this frame, so the rags land on this frame's bones.
  const ev = view.enemyView;
  const evUpdate = ev.update.bind(ev);
  ev.update = (dt, t) => { evUpdate(dt, t); update(dt, t); };

  // Everything in or out at once, for a test or a look. What the climb shows goes back to its own rule.
  const showAll = (on) => {
    for (const [name, o] of Object.entries(all)) {
      if (managed.has(name)) continue;
      if (name === 'rainless') { rainless.set(on); continue; }
      o.visible = on;
    }
    seatedForced = on;
    if (on) seated.visible = true;
    if (on) {
      wraps.lay([{ ...STEP }]);
      procession.path = [[0, 0.1, 40], [0, 0.1, 50]];
    }
  };

  // Show the wrap and hand on the first frame they're asked for, at their true spot, by default.
  wraps.lay([{ ...STEP }]);
  doorHand.scale.setScalar(2);
  harpoons.position.set(0, 0, 0);

  window.__propsMs = Math.round(performance.now() - t0);
  return { ...all, all, spots, update, showAll, setPlay: (on) => { playOn = on; }, names: Object.keys(all), SEATED_KEEPERS };
}
