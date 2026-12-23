// The hand. Every painted thing in the game is real brushstrokes drawn once at load, on the
// GPU, into a texture: the sky's dome, the walls, the halos, the dashes on wet ground. This
// file draws strokes and knows nothing about any level.
//
// What a baked texture holds depends on `mode`:
//   mode 0: finished color, stored as sqrt(rgb * .5), for the dome above the clouds.
//   mode 1: tone. r = the value you passed, g = the ridge of the paint (.5 is flat), b = your
//           third number (usually warm or cool), a = coverage. Tone can be recolored at run
//           time by a level's palette, which is why nearly everything uses it.
//   mode 2: a sheet. r, g, b as in mode 1, but a holds the stroke's own number, the fourth value
//           you pass (the world's sheets keep which way the stroke runs there). Drawn twice: once
//           for the paint, with soft edges, once with hard edges for the number, which can't blend.
import * as THREE from 'three';

export const DOME_S = 0.5 / 1.2; // plane radius 1.2 (about 10 degrees below the horizon) fills a dome texture

export function makeRng(start) {
  let seed = start >>> 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const STROKE_VERT = `
  attribute vec4 aA,aB;attribute vec4 aC;uniform vec2 uLight;uniform float uLightAt;
  varying vec2 vP,vN,vL,vCell;varying vec4 vC;varying float vS,vV,vSeed,vLit;
  void main(){
    float s=position.x,v=position.y;
    vec2 d=vec2(cos(aA.z),sin(aA.z));
    vec2 n=vec2(-d.y,d.x);
    vec2 p=aA.xy+d*s*aA.w+n*(aB.y*s*s*aA.w+v*aB.x);
    vS=s;vV=v;vSeed=aB.z;vLit=aB.w;vC=aC;vP=p;vN=n;
    vCell=floor(aA.xy*2.);
    vL=uLightAt>.5?normalize(uLight-aA.xy+vec2(.0001)):uLight;
    gl_Position=vec4(p*2.-1.,0.,1.);
  }`;
const STROKE_FRAG = `
  uniform float uMode,uClip;varying vec2 vP,vN,vL,vCell;varying vec4 vC;varying float vS,vV,vSeed,vLit;
  float h1(float x){return fract(sin(x*127.1)*43758.5453);}
  float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h1(i),h1(i+1.),f);}
  void main(){
    if(uClip>.5&&length(floor(vP*2.)-vCell)>.5)discard;
    // The hairs of the brush: long streaks across the width, each with its own load of paint.
    float b=n1(vV*4.5+vSeed*91.+vS*.6)*.7+n1(vV*11.+vSeed*37.)*.3;
    float edge=1.-smoothstep(.7,1.,abs(vV)+(b-.5)*.38);
    float end=1.-smoothstep(.58+.34*b,1.,abs(vS));
    float m=edge*end;
    if(m<(uMode>1.5?.5:.004)||(uMode>1.5&&vC.a<0.))discard;
    // A ridge of paint, lit from the side the light is on.
    float side=2.*vV*dot(vN,vL);
    float shade=1.+vLit*(.46*side+(b-.5)*.95);
    if(uMode<.5)gl_FragColor=vec4(sqrt(max(vC.rgb*shade,vec3(0.))*.5),m);
    else gl_FragColor=vec4(vC.r,clamp(.5+(shade-1.)*.75+(vC.g-.5),0.,1.),vC.b,uMode>1.5?vC.a:m);
  }`;

// A list of strokes. x, y in texture space; len and w are half sizes; bend is the end's offset
// as a fraction of len; lit is how strongly its ridge catches the light.
export class Strokes {
  constructor(cap, rnd = makeRng(1)) {
    this.cap = cap;
    this.n = 0;
    this.rnd = rnd;
    this.a = new Float32Array(cap * 4);
    this.b = new Float32Array(cap * 4);
    this.c = new Float32Array(cap * 4);
  }

  add(x, y, ang, len, w, bend, lit, r, g, b, a = 1) {
    if (this.n >= this.cap) return;
    const i = this.n++ * 4;
    this.a[i] = x; this.a[i + 1] = y; this.a[i + 2] = ang; this.a[i + 3] = len;
    this.b[i] = w; this.b[i + 1] = bend; this.b[i + 2] = this.rnd(); this.b[i + 3] = lit;
    this.c[i] = r; this.c[i + 1] = g; this.c[i + 2] = b; this.c[i + 3] = a;
  }
}

function strokeGeometry() {
  const rows = 6;
  const p = [];
  const idx = [];
  for (let j = 0; j <= rows; j++) {
    const s = (j / rows) * 2 - 1;
    p.push(s, -1, 0, s, 1, 0);
    if (j < rows) {
      const k = j * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  return g;
}

// Draw one set of strokes, in the order they were added, into a fresh texture, or into a layer
// of an array target you already made (`into`, `layer`).
export function bakeStrokes(renderer, strokes, size, { clear = [0, 0, 0, 0], mode = 0, clip = 0, light = [-0.7, 0.7], lightAt = 0, wrap = false, under = null, keepAlpha = false, into = null, layer = 0 } = {}) {
  const rt = into ?? new THREE.WebGLRenderTarget(size, size, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    wrapS: wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    wrapT: wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    anisotropy: 2,
  });
  const g = strokeGeometry();
  g.setAttribute('aA', new THREE.InstancedBufferAttribute(strokes.a, 4));
  g.setAttribute('aB', new THREE.InstancedBufferAttribute(strokes.b, 4));
  g.setAttribute('aC', new THREE.InstancedBufferAttribute(strokes.c, 4));
  g.instanceCount = strokes.n;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uMode: { value: mode }, uClip: { value: clip }, uLight: { value: new THREE.Vector2(...light) }, uLightAt: { value: lightAt } },
    vertexShader: STROKE_VERT,
    fragmentShader: STROKE_FRAG,
  });
  if (keepAlpha) {
    mat.blending = THREE.CustomBlending;
    mat.blendSrc = THREE.SrcAlphaFactor;
    mat.blendDst = THREE.OneMinusSrcAlphaFactor;
    mat.blendSrcAlpha = THREE.ZeroFactor;
    mat.blendDstAlpha = THREE.OneFactor;
  }
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  if (under) {
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, uniforms: { t: { value: under } },
      vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: 'uniform sampler2D t;varying vec2 vUv;void main(){vec4 s=texture2D(t,vUv);gl_FragColor=vec4(s.g,.5,.5,s.r);}',
    }));
    q.frustumCulled = false;
    q.renderOrder = -1;
    scene.add(q);
  }
  scene.add(mesh);
  const cam = new THREE.Camera();
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevA = renderer.getClearAlpha();
  const prevAuto = renderer.autoClear;
  const prevTarget = renderer.getRenderTarget();
  renderer.autoClear = true;
  renderer.setClearColor(new THREE.Color(clear[0], clear[1], clear[2]), clear[3]);
  renderer.setRenderTarget(rt, layer);
  if (mode === 2) {
    const gl = renderer.getContext();
    const mask = renderer.state.buffers.color;
    const autoMips = rt.texture.mipmapsAutoUpdate;
    renderer.clear();
    renderer.autoClear = false;
    rt.texture.mipmapsAutoUpdate = false;
    mat.uniforms.uMode.value = 1;
    gl.colorMask(true, true, true, false);
    mask.setLocked(true);
    renderer.render(scene, cam);
    rt.texture.mipmapsAutoUpdate = autoMips;
    mat.uniforms.uMode.value = 2;
    mat.transparent = false;
    mat.blending = THREE.NoBlending;
    mask.setLocked(false);
    gl.colorMask(false, false, false, true);
    mask.setLocked(true);
    renderer.render(scene, cam);
    mask.setLocked(false);
    gl.colorMask(true, true, true, true);
  } else renderer.render(scene, cam);
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevClear, prevA);
  renderer.autoClear = prevAuto;
  g.dispose();
  mat.dispose();
  return rt.texture;
}

// ---------- tiles: a square of strokes that repeats in both directions ----------
const TAU = Math.PI * 2;
// A wandering direction that tiles. Any sum of these with whole-number frequencies tiles too.
export const tileWave = (u, v) => Math.sin(TAU * u) + Math.cos(TAU * (v * 2 + u)) * 0.7 + Math.sin(TAU * (u * 3 - v)) * 0.5 + Math.cos(TAU * (v * 3 + u * 2)) * 0.32;

// Lay `passes` of strokes along a flow. Each pass: { n, w: [min, max], l: [min, max], lit, spread },
// sizes in texels. field(u, v) gives the direction. hue(u, v, rnd) lets a level bias its warm
// and cool dabs; left out, they're even.
export function fillTile(S, size, field, passes, hue = null) {
  const { rnd } = S;
  const rr = (a, b) => a + (b - a) * rnd();
  const add = (u, v, a, l, w, bend, lit, tone, h, val) => {
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) {
        if (Math.abs(u + dx - 0.5) > 0.5 + l + w || Math.abs(v + dy - 0.5) > 0.5 + l + w) continue;
        S.add(u + dx, v + dy, a, l, w, bend, lit, tone, val, h);
      }
    }
  };
  for (const p of passes) {
    for (let i = 0; i < p.n; i++) {
      const u = rnd();
      const v = rnd();
      add(u, v, field(u, v), rr(p.l[0], p.l[1]) / size, rr(p.w[0], p.w[1]) / size, (rnd() - 0.5) * 0.5, p.lit, 0.5 + (rnd() - 0.5) * p.spread, hue ? hue(u, v, rnd) : rnd(), 0.5 + (rnd() - 0.5) * 0.42);
    }
  }
}

// One finished tile, as its own texture.
export function paintTile(renderer, { size = 512, cap = 8000, rnd = makeRng(77), field = (u, v) => tileWave(u, v) * 1.9, passes, hue = null, light = [-0.6, 0.8] }) {
  const S = new Strokes(cap, rnd);
  fillTile(S, size, field, passes, hue);
  return bakeStrokes(renderer, S, size, { clear: [0.5, 0.5, 0.5, 1], mode: 1, wrap: true, light });
}

// ---------- marks you can put in any stroke list ----------
// Stacked rings of short strokes, outermost first so each overlaps the last. list holds
// [radius, r, g, b, thickness], in texture units. This is how a lamp shines here.
export function strokeRings(S, cx, cy, list, wide, lit = 0.42) {
  const { rnd } = S;
  for (const [R, r, g, b, thick] of list) {
    const n = Math.max(4, Math.round(((TAU * R) / (wide * 2.6)) * 1.15));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd() * 0.26;
      const rad = R * (0.96 + rnd() * 0.08);
      const j = 0.72 + rnd() * 0.5;
      S.add(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, a + Math.PI / 2, wide * 1.45, thick, 0.22, lit, r * j, g, b);
    }
  }
}

// A curl of strokes winding in to a point. `tone(k)` gives each stroke's value from 0 (rim) to 1 (eye).
export function strokeSwirl(S, cx, cy, reach, sense, arms, n, w, l, tone, hot = () => 0, lit = 0.45) {
  const { rnd } = S;
  for (let i = 0; i < n; i++) {
    const k = Math.sqrt(rnd());
    const r = reach * (1 - k * 0.94);
    const band = rnd() * TAU;
    const a = band + sense * Math.log(r / reach + 0.05) * 1.4;
    const arm = 0.5 + 0.5 * Math.sin(band * arms);
    if (rnd() > 0.3 + arm * 0.7) continue;
    S.add(cx + Math.cos(a) * r, cy + Math.sin(a) * r, a + (sense * Math.PI) / 2 + rnd() * 0.3 - 0.15, l * (0.7 + rnd() * 0.6), w * (0.7 + rnd() * 0.6), 0.28 * sense, lit, tone(k, arm), 0.5 + (rnd() - 0.5) * 0.3, hot(k, arm));
  }
}

// ---------- paint over a mask canvas: r = mask, g = tone. For cut-out shapes. ----------
export function paintFromCanvas(renderer, canvas, { step = 7, keepAlpha = false, cover = 2, wide = 1, extra = null, clip = 1, cap = 40000, rnd = makeRng(9) } = {}) {
  const rr = (a, b) => a + (b - a) * rnd();
  const W = canvas.width;
  const ctx = canvas.getContext('2d');
  const px = ctx.getImageData(0, 0, W, W).data;
  const G = 128;
  const q = W / G;
  const grid = new Float32Array(G * G);
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      let sum = 0;
      for (let dy = 0; dy < q; dy += 2) {
        for (let dx = 0; dx < q; dx += 2) {
          const k = (Math.floor(i * q + dx) + Math.floor(j * q + dy) * W) * 4;
          sum += (px[k] / 255) * (0.3 + (px[k + 1] / 255) * 0.7);
        }
      }
      grid[i + j * G] = sum / ((q / 2) * (q / 2));
    }
  }
  const at = (i, j) => grid[Math.max(0, Math.min(G - 1, i)) + Math.max(0, Math.min(G - 1, j)) * G];
  // A wide blur, so the contour the strokes follow is the shape's and not a single scallop's.
  const blurred = new Float32Array(G * G);
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      let s = 0;
      for (let b = -3; b <= 3; b += 2) for (let a = -3; a <= 3; a += 2) s += at(i + a, j + b);
      blurred[i + j * G] = s;
    }
  }
  const blur = (i, j) => blurred[Math.max(0, Math.min(G - 1, i)) + Math.max(0, Math.min(G - 1, j)) * G];
  const S = new Strokes(cap, rnd);
  for (let layer = 0; layer < cover; layer++) {
    const st = step + layer * 2;
    for (let y = 0; y < W; y += st) {
      for (let x = 0; x < W; x += st) {
        const cx = Math.floor(x + rnd() * st);
        const cy = Math.floor(y + rnd() * st);
        if (cx >= W || cy >= W) continue;
        const k = (cx + cy * W) * 4;
        if (px[k] < 128) continue;
        const i = Math.floor(cx / q);
        const j = Math.floor(cy / q);
        const gx = blur(i + 2, j) - blur(i - 2, j);
        const gy = blur(i, j + 2) - blur(i, j - 2);
        // Tangent to the contour. Canvas y runs down, texture y up.
        let a = Math.atan2(-gx, -gy);
        if (Math.hypot(gx, gy) < 0.2) a = Math.sin(cx * 0.02) * 0.4;
        a += (rnd() - 0.5) * 0.5;
        const tone = px[k + 1] / 255;
        const size = (layer ? 0.6 : 1) * wide;
        S.add(cx / W, 1 - cy / W, a, (rr(20, 36) * size) / W, (rr(7, 12) * size) / W, (rnd() - 0.5) * 0.6, 0.5, tone + (rnd() - 0.5) * 0.1, 0.5 + (rnd() - 0.5) * 0.3, rnd());
      }
    }
  }
  extra?.(S);
  let under = null;
  if (keepAlpha) {
    under = new THREE.CanvasTexture(canvas);
    under.colorSpace = THREE.NoColorSpace;
  }
  const out = bakeStrokes(renderer, S, W, { mode: 1, clip, light: [-0.6, 0.8], under, keepAlpha, clear: [0, 0.5, 0.5, 0] });
  under?.dispose();
  return out;
}

// ---------- a tone dome: the same stereographic sky as the one above the clouds, in tone ----------
// A level's dome holds no color. r is value, b is warm or cool, and the shader takes the color
// from the air it's in, so the climb's atmosphere keys and the opening sky carry over by
// themselves. Azimuth and elevation are in degrees.
const toPlane = (x, y, z) => [x / (1 + y), z / (1 + y)];
export const domePlane = (azDeg, elDeg) => {
  const a = (azDeg * Math.PI) / 180;
  const e = (elDeg * Math.PI) / 180;
  return toPlane(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
};

export class TonePainter {
  // eddies: [azimuth, elevation, reach on the plane, sense of turn, arms]. With planar: true this
  // isn't a dome but a flat map (a cloud ceiling), and an eddy's first two numbers are its place
  // on the plane, where 1 is the distance DOME_S maps to the middle of an edge times 1.2.
  constructor({ size = 1024, cap = 26000, seed = 4242, eddies = [], drift = 0, planar = false }) {
    this.size = size;
    this.rnd = makeRng(seed);
    this.S = new Strokes(cap, this.rnd);
    this.drift = drift;
    this.planar = planar;
    this.eddies = eddies.map(([az, el, reach, sense, arms]) => {
      const [x, y] = planar ? [az, el] : domePlane(az, el);
      return { x, y, reach, sense, arms };
    });
  }

  t(px) { return px / this.size; }

  // The direction of the air at a plane point, and how far inside an eddy it is.
  sample(X, Y) {
    const r = Math.hypot(X, Y) || 1e-4;
    const wave = Math.sin(X * 7.1 + Math.sin(Y * 5.3) * 1.7) * 0.5 + Math.sin(Y * 8.7 - X * 3.1 + 1.2) * 0.42 + Math.sin((X + Y) * 15) * 0.14 + this.drift;
    const ca = Math.cos(wave);
    const sa = Math.sin(wave);
    let fx = (-Y / r) * ca - (X / r) * sa;
    let fy = (X / r) * ca - (Y / r) * sa;
    let inf = 0;
    let band = 0;
    for (const e of this.eddies) {
      const dx = X - e.x;
      const dy = Y - e.y;
      const d = Math.hypot(dx, dy) || 1e-4;
      const g = Math.exp(-(d * d) / (e.reach * e.reach));
      const w = 2.6 * g;
      fx += (w * e.sense * -dy) / d - (w * 0.34 * dx) / d;
      fy += (w * e.sense * dx) / d - (w * 0.34 * dy) / d;
      if (g > inf) {
        inf = g;
        band = Math.sin(e.arms * Math.atan2(dy, dx) * e.sense + Math.log(d + 0.02) * 5.6);
      }
    }
    return { angle: Math.atan2(fy, fx), inf, band, el: 90 - (2 * Math.atan(r) * 180) / Math.PI, r };
  }

  // A pass over the whole dome. value and hue take what sample() returned, plus the random source.
  layer(count, wMin, wMax, lMin, lMax, lit, value, hue = (s, rnd) => rnd()) {
    const { rnd, S } = this;
    for (let n = 0; n < count; n++) {
      const u = rnd();
      const v = rnd();
      const X = (u - 0.5) / DOME_S;
      const Y = (v - 0.5) / DOME_S;
      if (!this.planar && Math.hypot(X, Y) > 1.28) continue;
      const s = this.sample(X, Y);
      const scale = this.planar ? 1 : (1 + s.r * s.r) * 0.5;
      S.add(u, v, s.angle, (lMin + rnd() * (lMax - lMin)) * scale, (wMin + rnd() * (wMax - wMin)) * scale, (rnd() - 0.5) * 0.35 - s.inf * 0.22, lit, value(s, rnd), 0.5, hue(s, rnd));
    }
  }

  // A light in the sky: list holds [radius, value, thickness], radii in texture units.
  halo(az, el, list, wide, hue = 0.8) {
    const [X, Y] = domePlane(az, el);
    strokeRings(this.S, X * DOME_S + 0.5, Y * DOME_S + 0.5, list.map(([R, v, thick]) => [R, v, 0.5, hue, thick]), wide);
  }

  bake(renderer) {
    return bakeStrokes(renderer, this.S, this.size, { clear: [0.5, 0.5, 0.5, 1], mode: 1, light: [-0.6, 0.8] });
  }
}
