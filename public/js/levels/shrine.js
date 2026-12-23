// Neon Shrine: street and undercity. Welcoming. A cool teal world with warm local light, rain
// and darkness, the teal-blue neon at the start of the street. Owned by the shrine agent.
//
import * as THREE from 'three';
import { TIER_H, bodyHalf, tierHalf } from '/shared/level.js';
import { tileWave } from '../brush.js';
import { HALO } from '../halo.js';
import { PLACES as P } from './places.js';

// Walls: a dark wall is still a thing made of strokes. Plenty of short marks over the broad ones.
const WALL = [
  { n: 240, w: [15, 24], l: [46, 92], lit: 0.34, spread: 0.7 },
  { n: 860, w: [7, 12], l: [26, 56], lit: 0.46, spread: 1.05 },
  { n: 1000, w: [3, 6], l: [12, 28], lit: 0.58, spread: 1.15 },
];
// What faces up: long narrow marks that run with the boards and down the tiles, with a soft enough
// touch that the boards' seams and the shadows lying on them stay what you read first.
const GROUND = [
  { n: 300, w: [10, 18], l: [70, 130], lit: 0.28, spread: 0.26 },
  { n: 760, w: [5, 9], l: [36, 80], lit: 0.4, spread: 0.36 },
  { n: 600, w: [2.5, 5], l: [16, 40], lit: 0.5, spread: 0.44 },
];

// Big curls of paint in the air over the street, each turning about its middle very slowly, so
// the sky between the roofs moves. Nothing else about them follows the camera.
const STORM = [
  [-6, 44, 62, 30, 0x4fd8d4, 0.13], [9, 56, 44, 34, 0x5a86ee, 0.12], [-12, 68, 78, 38, 0x4fd8d4, 0.14], [15, 80, 54, 42, 0x7c7cf0, 0.1],
  [0, 62, 98, 40, 0x46c4d8, 0.12], [-26, 88, 34, 46, 0x5a86ee, 0.11], [28, 74, 72, 44, 0x4fd8d4, 0.11], [6, 100, 84, 50, 0x8fe8e0, 0.1],
];

function stormAir(U, fade) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new Float32Array(STORM.length * 4);
  const b = new Float32Array(STORM.length * 4);
  STORM.forEach(([x, y, z, size, hex, k], i) => {
    const c = new THREE.Color(hex);
    a.set([x, y, z, size], i * 4);
    b.set([c.r, c.g, c.b, k], i * 4);
  });
  g.setAttribute('aP', new THREE.InstancedBufferAttribute(a, 4));
  g.setAttribute('aC', new THREE.InstancedBufferAttribute(b, 4));
  g.instanceCount = STORM.length;
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { tHalo: U.halo, uTime: U.time, uI: fade },
    vertexShader: `
      attribute vec4 aP,aC;uniform float uTime,uI;varying vec2 vUv;varying vec4 vC;
      void main(){
        float sense=fract(aP.x*.37+aP.y*.13)>.5?1.:-1.;
        float a=aP.y*1.7+uTime*.022*sense;
        float cr=cos(a),sr=sin(a);
        vec4 mv=viewMatrix*vec4(aP.xyz,1.);
        mv.xy+=vec2(position.x*cr-position.y*sr,position.x*sr+position.y*cr)*aP.w;
        vUv=(position.xy+.5+vec2(0.,1.))*.5;
        vC=aC;
        // Never around your head: from inside, a curl is only a wash of light.
        vC.a*=uI*smoothstep(aP.w*.5,aP.w*1.2,-mv.z);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform sampler2D tHalo;varying vec2 vUv;varying vec4 vC;
      void main(){
        vec4 s=texture2D(tHalo,vUv);
        gl_FragColor=vec4(vC.rgb*s.r*(.6+.8*s.g)*vC.a,1.);
      }`,
  }));
  m.frustumCulled = false;
  return m;
}

// ---------- the places, composed. ----------

// Two sides of the start of the street. Strokes only: this is no place for the mood's tint.
const STREET_RIGHT = { name: 'Street, right wall', min: [9, -2, 54], max: [42, 30, 96], soft: 3, softY: 4 };
const STREET_LEFT = { name: 'Street, left wall', min: [-54, -2, 52], max: [-13, 30, 96], soft: 3, softY: 4 };

// A point on any face of a floor's body, given how far along the face and how high.
const onFace = (face, half, along, y) => (face[1] === 'z' ? [along, y, face[0] === '+' ? half : -half] : [face[0] === '+' ? half : -half, y, along]);

// The street, from the start down through the square to the gate.
function street(p) {
  // ---- The start. No color goes on it, only value and strokes. ----
  // Long rain down the right wall, in wide columns, some held dark, so it's one wet field rather than a thousand flecks.
  for (let z = 58.9; z < 72.2; z += 1.15) {
    const v = 0.34 + 0.2 * Math.abs(Math.sin(z * 2.3)) + 0.1 * Math.sin(z * 0.7);
    p.sweep('-x', 12.6, 29, z, [[0, 0], [-0.25, -14], [0.1, -28.6]], { w: 0.62, value: (k) => v + k * 0.08, hue: 0.22, passes: 1.4, jitter: 0.34, lit: 0.2 });
  }
  for (let z = 67.2; z < 79; z += 1.3) {
    const v = 0.3 + 0.2 * Math.abs(Math.sin(z * 1.7));
    p.sweep('-x', 15.6, 27, z, [[0, 0], [-0.2, -13], [0.1, -26.5]], { w: 0.66, value: (k) => v + k * 0.06, hue: 0.26, passes: 1.4, jitter: 0.34, lit: 0.2 });
  }
  // And the left wall, darker and warmer.
  for (let z = 54.4; z < 81; z += 1.6) {
    const v = 0.24 + 0.2 * Math.abs(Math.sin(z * 1.3));
    p.sweep('+x', -19, 29, z, [[0, 0], [0.2, -14], [-0.1, -28.6]], { w: 0.8, value: (k) => v + k * 0.08, hue: 0.74, passes: 1.2, jitter: 0.4, lit: 0.18 });
  }
  // Dark wings: near the eye on the left, and the tops of the walls, so the neon hangs in a lit band
  // over the street and the sky between the roofs is the brightest thing up there.
  p.dark(-27, 12, 76, 12, 0.66, { rx: 11, rz: 15, squash: 1.5 });
  p.dark(-25, 9, 58, 9, 0.46, { rx: 9, rz: 9, squash: 1.5 });
  p.dark(-26, 34, 66, 14, 0.66, { rx: 13, rz: 32 });
  p.dark(25, 36, 68, 13, 0.62, { rx: 14, rz: 26 });
  p.dark(22, 8, 84, 9, 0.58, { rx: 8, rz: 9, squash: 1.4 });
  // The stones at the near edges fall away, so the wet middle runs toward the door.
  p.dark(-16, 0.5, 84, 7, 0.34, { rx: 7, rz: 16, squash: 0.5 });
  p.dark(16, 0.5, 86, 7, 0.34, { rx: 6, rz: 14, squash: 0.5 });
  // The walls either side of the far gate would be as pale as the door. Hold them down, so it's the door you see.
  p.dark(18, 7, 51, 7, 0.44, { rx: 6, rz: 8, squash: 1.5 });
  p.dark(-19, 7, 50, 7, 0.44, { rx: 7, rz: 8, squash: 1.5 });
  // The two near gates are shapes against what's behind them.
  p.dark(0, 9, 58, 5, 0.5, { rx: 9, rz: 2.5 });
  p.dark(0, 9, 48, 5, 0.42, { rx: 9, rz: 2.5 });

  // ---- The first square: a stage. ----
  p.dark(-27, 8, 40, 10, 0.72, { color: 0x0e1834, rx: 10, rz: 17, squash: 1.4 });
  p.dark(27, 8, 42, 10, 0.68, { color: 0x0e1834, rx: 10, rz: 17, squash: 1.4 });
  p.dark(0, 26, 42, 10, 0.56, { color: 0x101a38, rx: 24, rz: 16 });
  p.dark(0, 16, 30.5, 4, 0.5, { rx: 13, rz: 2.5 });
  // A few long marks in the stones lead the eye down the column of the door's reflection. Only value: the color is the water's.
  for (const [x, lean] of [[-3.2, -3], [-1.2, -1], [1.2, 1], [3.2, 3]]) {
    p.sweep('up', x, 0, 18, [[0, 0], [lean * 0.5, 14], [lean, 28]], { w: 0.8, value: (k) => 0.66 - k * 0.2, hue: 0.8, passes: 1.2, lit: 0.2 });
  }

  // ---- The great gate: black, and a furnace behind paper. ----
  const G = bodyHalf(0) + 0.1;
  // The furnace only warms the air against the door. On the stones it's the water that carries it,
  // a long column of door falling toward you, so nothing here lays a color flat over the ground.
  p.bump(0, 5, G + 1.2, 5.2, 2.6, 1.6, 0xff5a1c, 0.34, 0.5);
  // Masses of dark wet stone either side of the column, so the gaps read as puddles and not as a floor.
  for (const [x, z, rx, rz, k] of [[-10.5, 22, 5, 5, 0.3], [10.5, 22, 5, 5, 0.3], [-5.5, 26.5, 2.4, 2.4, 0.2], [6, 24.5, 2.4, 2.4, 0.2]]) {
    p.dark(x, 0.6, z, 2.4, k, { color: 0x180408, rx, rz, squash: 1 });
  }
  p.dark(-12, 7, 19, 6, 0.56, { color: 0x180408, rx: 6, rz: 7, squash: 1.7 });
  p.dark(12, 7, 19, 6, 0.56, { color: 0x180408, rx: 6, rz: 7, squash: 1.7 });
  p.dark(0, 11, 20, 3.6, 0.5, { color: 0x180408, rx: 12, rz: 7 });
  // Strokes straight up the posts on either side of the door, catching a little of it low down.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const x = s * (4.8 + i * 1.05);
      const v = 0.5 - i * 0.03;
      p.sweep('+z', x, 0.1, G, [[0, 0], [0, 6], [s * 0.04, 12]], { w: 0.5, value: (k) => v - k * 0.28, hue: 0.9, passes: 1.5, jitter: 0.26, lit: 0.22 });
    }
  }
}

// Each lamp out here is alone. A pool of its own color on the stones and the wall behind it, dark all around.
// Same poles as BACK_LAMPS in city.js: ring round the spire, k / 18 of the way.
const LONE = [[5, 0xffb24a, 9, 0.72], [7, 0xff4fa0, 7, 0.5], [9, 0x38e0e8, 9, 0.62], [11, 0xffb24a, 10, 0.78], [13, 0xff4fa0, 8, 0.56]];
function backStreets(p) {
  // The spire's own foot, with its signs' spill on it, is held down, so a lamp alone is the brightest thing.
  for (const [x, z, rx, rz] of [[20, -3, 7, 17], [3, -20, 16, 7], [-20, -3, 7, 17]]) p.dark(x, 7.5, z, 4.5, 0.6, { color: 0x081438, rx, rz });
  // The stones aren't black: wet slate, a deep blue the reflections and the foxes can stand on.
  for (const [x, z, rx, rz] of [[0, -32, 46, 22], [-38, -6, 22, 30], [38, -6, 22, 30], [-30, 16, 16, 14], [30, 16, 16, 14]]) {
    p.bump(x, 0.4, z, rx, 1.4, rz, 0x4a78b8, 0.14, 0.4);
  }
  for (const [k, color, r, v] of LONE) {
    const a = (k / 18) * 6.283 + 0.17;
    const R = 36 + (k % 3) * 3;
    const x = Math.sin(a) * R;
    const z = Math.cos(a) * R;
    // Low and wide: it lies on the stones and the feet of the walls, and leaves the air dark.
    p.bump(x, 0.6, z, r, 3, r, color, v, 0.85);
    p.rings('up', x, 0, z, [[r * 0.55, 0.72, 0.8, 0.7], [r * 0.32, 0.8, 0.85, 0.6]], { len: 1.3, broken: 0.4, lit: 0.2 });
  }
}

// Bands of paint run the length of a wall, the way the pipes do.
function bands(p, face, half, y0, y1, a0, a1, w, value, hue) {
  for (let y = y0; y < y1; y += w * 0.8) {
    const v = value(y);
    const [x, yy, z] = onFace(face, half, a0, y);
    const dy = Math.sin(y * 5.1) * 0.14;
    p.sweep(face, x, yy, z, [[0, 0], [(a1 - a0) * 0.5, dy], [a1 - a0, -dy * 0.5]], { w, value: v, hue, passes: 0.8, jitter: 0.3, lit: 0.24 });
  }
}

// One shape all round a floor: a bump along each of the four walls, r out from the wall's foot.
function ring(half, fn) {
  for (const [sx, sz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) fn(sx * half, sz * half, sx ? 1 : 0, sz ? 1 : 0);
}

// Pipe row, low key: a black floor with one long line of pale copper round it at eye height. The
// boards are oxide green and no other floor's are. Everything else, even the paper, is held down.
function pipeRow(p) {
  const F = TIER_H;
  const B = bodyHalf(1);
  const H = tierHalf(1);
  const Eye = F + 3.23; // one layer of the mood: it's this layer that makes the band
  const out = (B + H) / 2;
  // The band itself, a stroke at a time, and black above and below it.
  for (const face of ['+z', '-z', '+x', '-x']) {
    bands(p, face, B, F + 4.8, F + 10.6, -B, B, 0.9, (y) => 0.16 + 0.12 * Math.abs(Math.sin(y * 1.3)), 0.16);
    bands(p, face, B, F + 0.2, F + 1.4, -B, B, 0.7, () => 0.2, 0.1);
    bands(p, face, B, F + 1.5, F + 4.1, -B, B, 0.9, (y) => 0.72 + 0.26 * Math.abs(Math.sin(y * 2.3)), 0.04);
  }
  // Light on the band: long along each wall, as tall as one layer of the mood, and deep enough that
  // pale strokes, which read the mood a little off to one side, still find it. It keeps the oxide's color.
  p.bump(0, Eye, B + 1.6, B * 1.5, 1.4, 3.2, 0x6ee8c0, 0.92, 0.3);
  p.bump(-B - 1.6, Eye, 0, 3.2, 1.4, B * 1.5, 0x6ee8c0, 0.6, 0.3);
  p.bump(0, Eye, -B - 1.6, B * 1.5, 1.4, 3.2, 0x6ee8c0, 0.62, 0.3);
  p.bump(B + 1.6, Eye, 0, 3.2, 1.4, B * 1.5, 0x6ee8c0, 0.56, 0.3);
  // The eye goes to one stretch where the copper has gone palest, on the wall you come up in front of.
  p.bump(-5.5, Eye, B + 1.6, 7, 1.4, 3, 0xc8ffe8, 0.3, 0.55);
  p.bump(-5.5, F + 6.2, B + 1.6, 6, 1.4, 2, 0xb0f0d8, 0.42, 0.6);
  for (let i = 0; i < 16; i++) {
    const x = -12 + i * 0.95;
    p.sweep('+z', x, F + 0.6, B, [[0, 0], [0.3, 3], [-0.2, 5.2 + Math.sin(i * 1.9) * 1.2]], { w: 0.55, value: (k) => 0.92 - k * 0.1, hue: 0.03, passes: 1.4, lit: 0.2 });
  }
  // Oxide on the boards: every walkway, along the walkway. Dark green with long pale runs in it.
  for (const [x, z, rx, rz] of [[0, out, H + 2, (H - B) * 0.62], [0, -out, H + 2, (H - B) * 0.62], [out, 0, (H - B) * 0.62, H + 2], [-out, 0, (H - B) * 0.62, H + 2]]) {
    p.bump(x, F + 0.27, z, rx, 1.4, rz, 0x12c08c, 0.1, 0.95);
  }
  for (const [sx, sz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    for (let d = B + 0.8; d < H - 0.4; d += 1.7) {
      const v = 0.34 + 0.34 * Math.abs(Math.sin(d * 2.1 + sx + sz * 2));
      const u0 = -H;
      if (sz) p.sweep('up', u0, F, sz * d, [[0, 0], [H, 0.2], [2 * H, -0.2]], { w: 0.9, value: v, hue: 0.02, passes: 0.7, jitter: 0.5, lit: 0.2 });
      else p.sweep('up', sx * d, F, u0, [[0, 0], [0.2, H], [-0.2, 2 * H]], { w: 0.9, value: v, hue: 0.02, passes: 0.7, jitter: 0.5, lit: 0.2 });
    }
  }
  // The city past the rail sinks into the dark too, on the three sides away from the street.
  p.dark(-48, F + 6, -6, 7, 0.56, { color: 0x05201e, rx: 22, rz: 44 });
  p.dark(48, F + 6, -6, 7, 0.56, { color: 0x05201e, rx: 22, rz: 44 });
  p.dark(0, F + 6, -48, 7, 0.56, { color: 0x05201e, rx: 44, rz: 22 });
}

// A shaft of window light lying across the boards: bumps in a line in the mood for its body, strokes in the sheet for its edge.
function shaft(p, F, x0, z0, x1, z1, k) {
  const L = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.ceil(L / 1.5);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    p.bump(x0 + (x1 - x0) * t, F + 1, z0 + (z1 - z0) * t, 1.7, 2, 1.7, 0xffe2b4, k * (1 - t * 0.35), 0.86);
  }
  // Pale strokes read the mood a metre or so off toward +x and +z, so they're laid that much back.
  p.sweep('up', x0 - 1.2, F, z0 - 1.2, [[0, 0], [x1 - x0, z1 - z0]], { w: 1.15, value: (q) => 0.86 - q * 0.16, hue: 0.8, passes: 2.2, jitter: 0.5, lit: 0.2 });
}

// Lodging row, mid key: plum dusk, and big diagonals of window light lying across dark boards.
// Washing hangs in the view where other floors hang lanterns.
function lodgingRow(p) {
  const F = TIER_H * 2;
  const B = bodyHalf(2);
  const H = tierHalf(2);
  // Long soft diagonals down every wall, the way dusk falls.
  for (const face of ['+z', '-z', '+x', '-x']) {
    for (let a = -B - 3; a < B; a += 2.7) {
      const v = 0.42 + 0.22 * Math.abs(Math.sin(a * 0.8));
      const [x, y, z] = onFace(face, B, a, F + 10.4);
      p.sweep(face, x, y, z, [[0, 0], [2.4, -5], [4.6, -10.2]], { w: 0.9, value: v, hue: 0.62, passes: 0.9, jitter: 0.5, lit: 0.16 });
    }
  }
  // The boards go down first, so the light has something to lie on.
  const out = (B + H) / 2;
  const wide = (H - B) * 0.72;
  for (const [x, z, rx, rz] of [[0, out, H + 2, wide], [0, -out, H + 2, wide], [out, 0, wide, H + 2], [-out, 0, wide, H + 2]]) {
    p.dark(x, F + 0.27, z, 1.4, 0.66, { color: 0x2a1a58, rx, rz });
  }
  // The shafts, one direction on each walkway, out from the wall and leaning the way you walk.
  const lean = H - B - 0.6;
  const go = 7.5;
  for (let a = -B + 1; a < B + 3; a += go) {
    const m = 0.5 + 0.4 * Math.sin(a * 1.7 + 1);
    shaft(p, F, a, B + 0.3, a + lean * 1.1, H - 0.3, 0.66 + m * 0.14);
    shaft(p, F, -a, -B - 0.3, -a - lean * 1.1, -H + 0.3, 0.62 + m * 0.14);
    shaft(p, F, B + 0.3, -a, H - 0.3, -a - lean * 1.1, 0.6 + m * 0.14);
    shaft(p, F, -B - 0.3, a, -H + 0.3, a + lean * 1.1, 0.64 + m * 0.14);
  }
  // Walls keep to the middle values. Upper storey a little down, so the paper windows are what's lit.
  p.dark(0, F + 9.2, B + 2, 1.4, 0.3, { color: 0x24102c, rx: H, rz: 3 });
  p.dark(0, F + 9.2, -B - 2, 1.4, 0.3, { color: 0x24102c, rx: H, rz: 3 });
  p.dark(B + 2, F + 9.2, 0, 1.4, 0.3, { color: 0x24102c, rx: 3, rz: H });
  p.dark(-B - 2, F + 9.2, 0, 1.4, 0.3, { color: 0x24102c, rx: 3, rz: H });
  // The city past the rail goes plum with the dusk.
  p.wash(-46, F + 6, -6, 22, 7, 44, 0x8a4aa8, 0.6);
  p.wash(46, F + 6, -6, 22, 7, 44, 0x8a4aa8, 0.6);
  p.wash(0, F + 6, -46, 44, 7, 22, 0x8a4aa8, 0.6);
}

// Lantern floor, high key: the wall and the boards are the light. What's dark is a shape on them:
// the rail, the door blocks, the lanterns, a fox, a drone. Dark masses only start above head height.
function lanternFloor(p) {
  const F = TIER_H * 4;
  const B = bodyHalf(4);
  const H = tierHalf(4);
  const out = (B + H) / 2;
  // The lower storey of all four walls, up to about 4 m: the fight's background.
  for (const [x, z, rx, rz, k] of [[0, B + 1.6, B * 1.6, 2.6, 0.95], [0, -B - 1.6, B * 1.6, 2.6, 0.82], [B + 1.6, 0, 2.6, B * 1.6, 0.85], [-B - 1.6, 0, 2.6, B * 1.6, 0.9]]) {
    p.bump(x, F + 1.7, z, rx, 2.6, rz, 0xffe0a0, k, 0.8);
  }
  // The boards, a pale gold, brightest toward the wall.
  const wide = (H - B) * 0.8;
  for (const [x, z, rx, rz] of [[0, out, H + 2, wide], [0, -out, H + 2, wide], [out, 0, wide, H + 2], [-out, 0, wide, H + 2]]) {
    p.bump(x, F + 0.27, z, rx, 1.4, rz, 0xffc070, 0.44, 0.8);
  }
  // Pale strokes up the wall so the light has a hand in it, and the boards laid in cream.
  for (const face of ['+z', '-z', '+x', '-x']) {
    bands(p, face, B, F + 0.2, F + 4.1, -B, B, 0.8, (y) => 0.74 + 0.2 * Math.abs(Math.sin(y * 3.1)), 0.86);
  }
  // Everything above is a dark shape on that light: the upper storey and the ceiling go to umber.
  ring(B + 2.4, (x, z, ax, az) => {
    p.dark(x, F + 7.2, z, 2.4, 0.74, { color: 0x281204, rx: az ? H + 2 : 3.4, rz: ax ? H + 2 : 3.4 });
  });
  p.dark(0, F + 10, out, 1.4, 0.5, { color: 0x281204, rx: H + 2, rz: 6 });
  p.dark(0, F + 10, -out, 1.4, 0.5, { color: 0x281204, rx: H + 2, rz: 6 });
  p.dark(out, F + 10, 0, 1.4, 0.5, { color: 0x281204, rx: 6, rz: H + 2 });
  p.dark(-out, F + 10, 0, 1.4, 0.5, { color: 0x281204, rx: 6, rz: H + 2 });
}

// Hundreds of small lamps, on strings across the walkways overhead, thick over the way in to the
// checkpoint. Very small on purpose: lit air costs by the pixel.
function lanternStrings(ctx) {
  const F = TIER_H * 4;
  const B = bodyHalf(4);
  const H = tierHalf(4);
  const { rnd } = ctx;
  const string = (x0, z0, x1, z1, y, n) => {
    for (let i = 0; i < n; i++) {
      const t = (i + 0.2 + rnd() * 0.6) / n;
      const yy = y - (1 - (2 * t - 1) ** 2) * 0.9;
      ctx.sprites.add(x0 + (x1 - x0) * t, yy, z0 + (z1 - z0) * t, 0.16 + rnd() * 0.12, rnd() < 0.25 ? 0xffd080 : 0xffa030, HALO.LAMP, 1);
    }
  };
  for (let a = -H + 1; a < H; a += 1.9) {
    const k = 1 + Math.round(4 * Math.exp(-(a * a) / 60));
    string(a, B + 0.6, a, H - 0.3, F + 8.6 + (a % 2) * 0.2, 2 + k);
    string(a + 0.9, -B - 0.6, a + 0.9, -H + 0.3, F + 8.6, 3);
    string(B + 0.6, a, H - 0.3, a, F + 8.6, 3);
    string(-B - 0.6, a + 0.5, -H + 0.3, a + 0.5, F + 8.6, 3);
  }
}

export default {
  id: 'shrine',
  from: -10,
  paint: {
    // On world surfaces, chosen by the surface's own height.
    amount: 0.95,
    tone: 1.2,
    hue: 0.95,
    ridge: 1.2,
    dark: 0.42,
    pastel: 0.2,
    dash: 0.9,
    fogBreak: 0.85,
    moodAir: 0.8, // how much the sky takes up the place you're standing in
    live: [0.1, 0.22, 0.5, 0.32], // light breathing, a gust passing, rain running, reflections moving
    shadow: 0x0f5166,
    light: 0xa8e8e4,
    cool: [0.62, 1.0, 1.22],
    warm: [1.26, 0.86, 0.98],
    // In the air and the frame, chosen by the camera's height.
    air: 0.85,
    sea: [[0.62, 0.88, 1.16], [0.72, 0.92, 1.1], [1.0, 1.0, 0.98]],
    seaGain: 0.8,
    domeAmount: 1,
    domeValue: 1.15,
    domeLight: 0.42,
    domeHue: 0.9,
    domeRidge: 0.55,
    contour: 0.8,
    contourColor: 0x020a16,
    ink: 0x03060f,
    canvas: 0.95,
    warp: 0.85,
    bloom: 0.3,
  },
  strokes: {
    // Walls: strokes running down with the rain, a little wind in them.
    wall: { field: (u, v) => Math.PI / 2 + tileWave(u, v) * 0.16, passes: WALL },
    // Boards run along z, and painted.js turns this tile on a roof so it runs down the slope.
    // Mostly warm, the boards' own color, with a few cool marks where the street's air gets in.
    ground: { field: (u, v) => Math.PI / 2 + tileWave(u, v) * 0.07, passes: GROUND, hue: (u, v, rnd) => 0.66 + (rnd() - 0.5) * 0.5 },
  },
  // The big strokes of the whole level, at any place no area speaks for.
  character: {
    wall: { dir: Math.PI / 2, wander: 0.2, spread: 0.62, masses: 0.24, hue: 0.5, hueSpread: 1 },
    ground: { dir: Math.PI / 2, wander: 0.1, spread: 0.3, masses: 0.14, hue: 0.66, hueSpread: 0.5 },
  },
  // Each named place, with its own palette, strokes and light. Placed in the order that they should paint over each other.
  areas: [
    // Back streets: deep blue dark, big calm strokes. Single lamps far apart, each with its own pool. See compose().
    { place: P.backStreets, tint: [0.56, 0.74, 1.34], mood: -0.08, strokes: { wall: { size: 1.7, long: 1.4, wander: 0.1, spread: 0.26, masses: 0.3, hue: 0.16, hueSpread: 0.3, edge: 0.5 }, ground: { size: 1.4, spread: 0.2, masses: 0.3, hue: 0.2, hueSpread: 0.3 } } },
    { place: { ...P.backStreets, min: [-70, 3, -70], softY: 3 }, tint: [0.56, 0.74, 1.34], mood: -0.3, strokes: { wall: { size: 1.7, long: 1.4, wander: 0.1, spread: 0.26, masses: 0.3, hue: 0.16, hueSpread: 0.3, edge: 0.5 }, ground: { size: 1.4, spread: 0.2, masses: 0.3, hue: 0.2, hueSpread: 0.3 } } },
    // The start of the street: the loved neon. Strokes only, no color: long rain down the walls, one calm
    // wet teal field on the right and a darker plum wall on the left, so the eye has somewhere to rest.
    { place: P.startStreet, strokes: { wall: { wander: 0.05, long: 2.1, size: 1.5, spread: 0.3, masses: 0.3, edge: 0.45 }, ground: { spread: 0.2, masses: 0.22 } } },
    { place: STREET_RIGHT, strokes: { wall: { hue: 0.26, hueSpread: 0.34 } } },
    { place: STREET_LEFT, strokes: { wall: { hue: 0.72, hueSpread: 0.4, value: -0.14 } } },
    // First square: a stage. Wings of dark building, everything facing you held back, the gate lit from inside.
    { place: P.firstSquare, tint: [1.1, 0.9, 0.88], mood: -0.12, light: { dir: [0, 0.1, -1], value: 0.14, hue: 0.2 }, strokes: { wall: { size: 1.45, long: 1.5, wander: 0.1, spread: 0.36, hue: 0.56, hueSpread: 0.5, masses: 0.28, edge: 0.7 }, ground: { spread: 0.22, masses: 0.3 } } },
    // The great gate: black posts, strokes running straight up them, a furnace behind paper.
    { place: P.greatGate, tint: [0.96, 0.78, 0.76], mood: -0.1, strokes: { wall: { size: 1.35, long: 2.2, wander: 0.03, spread: 0.3, masses: 0.1, hue: 0.8, hueSpread: 0.3, edge: 1 }, ground: { wander: 0.05, spread: 0.2, hue: 0.9, hueSpread: 0.2 } } },
    { place: { ...P.greatGate, min: [-16, 3, 12], softY: 3 }, tint: [0.92, 0.52, 0.44], mood: -0.42 },
    // Pipe row: oxidised copper. The only floor where everything runs sideways, along the pipes.
    { place: P.pipeRow, tint: [0.44, 1.0, 0.9], mood: -0.46, light: { dir: [-0.5, 0.2, 0.8], value: 0.1, hue: -0.1 }, strokes: { wall: { dir: 0, wander: 0.05, long: 2.3, size: 1.05, spread: 0.34, masses: 0.14, hue: 0.14, hueSpread: 0.3, edge: 0.3 }, ground: { dir: 0, wander: 0.04, long: 1.8, spread: 0.3, hue: 0.02, hueSpread: 0.1, masses: 0.24 } } },
    // Lodging row: plum dusk, soft diagonal strokes, paper windows the only warm things.
    { place: P.lodgingRow, tint: [0.98, 0.64, 1.16], mood: -0.02, light: { dir: [-0.7, 0.2, 0.6], value: 0.1, hue: 0.2 }, strokes: { wall: { dir: Math.PI * 0.68, wander: 0.14, size: 1.5, long: 1.3, spread: 0.26, masses: 0.2, hue: 0.62, hueSpread: 0.36, edge: 0.4 }, ground: { dir: Math.PI * 0.75, wander: 0.14, size: 1.3, spread: 0.2, masses: 0.14, hue: 0.42, hueSpread: 0.3 } } },
    // Temple quarter, the proof: one red room lit by one fire. Everything rises from the floor like
    // flame and leans toward the fire at the far end of the walkway. See compose().
    {
      place: P.templeQuarter,
      tint: [1.34, 0.7, 0.6],
      mood: -0.22,
      light: { dir: [-0.55, 0.2, 0.8], value: 0.12, hue: 0.28 },
      strokes: {
        wall: { dir: Math.PI / 2, wander: 0.6, curl: 0.32, size: 1.3, long: 1.25, spread: 0.84, masses: 0.3, hue: 0.74, hueSpread: 0.66, edge: 0.7 },
        ground: { wander: 0.16, spread: 0.38, masses: 0.22, hue: 0.8, hueSpread: 0.4 },
      },
    },
    // Lantern floor: gold on gold in small busy strokes, a dark umber wall behind hundreds of small lamps.
    { place: P.lanternFloor, tint: [1.08, 1.0, 0.62], mood: -0.04, light: { dir: [0.2, 0.5, 0.8], value: 0.04, hue: 0.14 }, strokes: { wall: { dir: Math.PI * 0.45, wander: 0.22, size: 0.72, long: 0.9, spread: 0.46, masses: 0.1, hue: 0.8, hueSpread: 0.3 }, ground: { size: 0.8, wander: 0.3, spread: 0.26, hue: 0.9, hueSpread: 0.24, value: 0.08 } } },
    // Roofs over the street: blue tile with no moon on it, strokes running down each slope.
    { place: P.blueRoofs, tint: [0.66, 0.84, 1.26], mood: -0.2, strokes: { wall: { size: 1.6, wander: 0.1, spread: 0.3, hue: 0.2, hueSpread: 0.3 }, ground: { dir: 0, wander: 0.08, spread: 0.26, hue: 0.14, hueSpread: 0.24 } } },
  ],
  // Where the eye goes. Marks in the world's metres, on top of the areas.
  compose(p) {
    street(p);
    backStreets(p);
    pipeRow(p);
    lodgingRow(p);
    lanternFloor(p);
    const body = 13.17; // the temple quarter's wall
    const F = 36; // its floor
    const fire = 0.84;
    // The fire, on the wall at the far end of the south walkway as you come round the corner from
    // the east: rings of paint around it, and a dark mass holding the near end, so the eye runs down the boards.
    p.pool(-8.6, F + 4.6, 16.4, 5.2, 0xff5a1c, 0.6, { squash: 0.9 });
    p.dark(11, F + 5, 18, 8, 0.62, { color: 0x38081c, rx: 7.5, rz: 7 });
    p.swirl('+z', -8.6, F + 5.2, body, {
      reach: 5.4, sense: 1, arms: 3, w: 0.26, l: 0.95,
      value: (k, arm) => 0.42 + 0.32 * arm + 0.28 * k,
      hue: (k, arm) => 0.66 + 0.3 * k + (arm - 0.5) * 0.2,
    });
    // Tongues of paint up the wall on either side, leaning toward it.
    for (const [x, lean, h, val] of [[-13, 1.2, 9.5, 0.72], [-3.5, -1.8, 9, 0.7], [-0.4, -2.2, 8, 0.6], [3.2, -2.4, 7, 0.5], [6.4, -2.2, 6, 0.42]]) {
      p.sweep('+z', x, F + 0.2, body, [[0, 0], [lean * 0.24, h * 0.36], [lean * 0.7, h * 0.7], [lean, h]], { w: 0.5, value: (k) => val - k * 0.22, hue: () => 0.86, passes: 3 });
    }
    // The boards carry the fire's color back toward you, then it dies out on them.
    p.sweep('up', -7, F, 17, [[0, 0], [7, 0.3], [14, -0.4]], { w: 0.75, value: (k) => 0.74 - k * 0.3, hue: () => 0.92, passes: 3 });
    // Round the corners: the west wall keeps a low coal, the north and east walls go back to dark.
    p.pool(-17, F + 3, -1, 5.6, 0xff7a30, 0.42);
    p.dark(0, F + 6, -19, 10, 0.5, { color: 0x30101c, rx: 16 });
    p.dark(19, F + 6, -2, 9, 0.46, { color: 0x30101c, rz: 15 });
    p.swirl('-x', -body, F + 4, -1, { reach: 3.6, sense: -1, arms: 2, w: 0.22, l: 0.8, value: (k, arm) => 0.42 + 0.28 * arm + 0.2 * k, hue: () => 0.86 });
    // Smoke rising through the fire's light.
    p.curl(-8, F + 7.5, 19, 7, 0xff7a40, 0.1);
  },
  // The storm over the street: a dark ceiling turning slowly on itself, brighter at the far end.
  dome: {
    setup: {
      seed: 1201,
      // The street runs toward azimuth 180, so that's the strip of sky you see between the roofs.
      eddies: [[180, 36, 0.3, 1, 3], [168, 62, 0.2, -1, 3], [196, 78, 0.16, 1, 2], [120, 52, 0.22, -1, 2], [-120, 44, 0.26, 1, 3], [-30, 30, 0.24, -1, 2], [40, 62, 0.28, 1, 3]],
    },
    paint(d) {
      const value = (spread, lift) => (s, rnd) => 0.44 + s.inf * (0.5 + 0.5 * s.band) * 0.32 - s.inf * (0.5 - 0.5 * s.band) * 0.18 + (rnd() - 0.5) * spread + lift;
      d.layer(3000, d.t(9), d.t(15), d.t(22), d.t(52), 0.24, value(0.12, 0));
      d.layer(13000, d.t(4), d.t(7), d.t(12), d.t(28), 0.34, value(0.26, 0));
      d.layer(5500, d.t(2.5), d.t(4), d.t(7), d.t(16), 0.42, value(0.42, 0.02));
    },
  },
  dress(ctx) {
    // A sign or a stall's light wears a smear of short strokes in its own color, a hanging lantern
    // tight rings, kept faint: floating past a sign's edge or on a pale wall, a ring is a target and not a light.
    for (const s of ctx.spots.signs) {
      if (s.y < ctx.to) ctx.sprites.add(s.x, s.y + s.h * 0.5, s.z, Math.min(1.4 + s.h * 0.6, 6.6), s.color, HALO.DASH, 0.22);
    }
    for (const l of ctx.spots.lamps) {
      if (l.y < ctx.to) ctx.sprites.add(l.x, l.y, l.z, Math.min(1.2 + l.r * 2.2, 5), l.color, l.r > 0.55 ? HALO.LAMP : HALO.DASH, l.r > 1 ? 0.4 : 0.2);
    }
    // Steam off the drains and vents: a small curl of paint, lit by what's around it. Up on the Eaves
    // a big one on a wall reads as a target, so there it's a wisp: small curls rising in an offset column.
    for (const [x, y, z, k] of ctx.spots.steam ?? []) {
      if (y >= ctx.to) continue;
      if (y < 11) { ctx.sprites.add(x, y + 1.6 + k, z, 2.4 + k * 2.6, 0x7fc8d0, HALO.SWIRL, 0.12); continue; }
      const pipes = y < 23;
      for (let i = 0; i < 4; i++) {
        ctx.sprites.add(x + Math.sin(i * 2.4 + x) * 0.3 * i, y + 1 + i * 0.85, z + Math.cos(i * 1.7 + z) * 0.3 * i, 0.8 + i * 0.32, pipes ? 0xa8f0dc : 0x8fc4cc, HALO.SWIRL, pipes ? 0.09 - i * 0.012 : 0.06 - i * 0.008);
      }
    }
    // The air over the street, turning slowly. Thin, and few, because they cost by the pixel.
    // The door at the far end of the street, the one warm thing you walk toward. Sees through the rain from the start.
    ctx.sprites.add(0, 3.8, 17, 10, 0xff9a48, HALO.DASH, 0.5);
    lanternStrings(ctx);
    ctx.stormFade = { value: 1 };
    ctx.group.add(stormAir(ctx.U, ctx.stormFade));
  },
  // They belong to the view up from the street, and are gone before you reach their height.
  update(dt, t, ctx, y) {
    ctx.stormFade.value = Math.max(0, Math.min(1, (56 - y) / 22));
  },
};
