// Effects as paint. Everything that used to be a glow, a flat star or a thin line is drawn from
// one atlas of real brushstrokes, baked once at load: splats, flares, rings, curls of dust,
// flecks, the hook mark, a lamp's rings, and the long swipe of a blow. Marks are colored at run
// time and dry out a hair at a time instead of fading. Nothing here is additive, and nothing
// is much brighter than 1, which is why it stays paint with so little bloom.
//
// The atlas, four cells a row, row 0 at the bottom. r: value (0 ink, 1 the color you asked for).
// g: ridge of the paint. b: hot, how close to the pale of wet paint catching light. a: coverage.
import * as THREE from 'three';
import { Strokes, bakeStrokes, makeRng } from './brush.js';

export const MARK = { SPLAT: 8, FLARE: 9, RING: 10, DUST: 11, FLECK: 4, DIAMOND: 0, LAMP: 1, HAIR: 2 };
const TAU = Math.PI * 2;

function bakeAtlas(renderer) {
  const rnd = makeRng(4711);
  const S = new Strokes(7000, rnd);
  const rr = (a, b) => a + (b - a) * rnd();
  const cell = (i) => [((i % 4) + 0.5) / 4, (Math.floor(i / 4) + 0.5) / 4];
  // x, y: where, in a cell -1..1. len, w: half sizes in cell units too.
  const put = (i, x, y, ang, len, w, bend, lit, r, hot, a = 1) => {
    const [cx, cy] = cell(i);
    S.add(cx + x * 0.125, cy + y * 0.125, ang, len * 0.125, w * 0.125, bend, lit, r, 0.5 + (rnd() - 0.5) * 0.2, hot, a);
  };
  // A spoke made of stacked strokes, so it comes to a point like a comic burst's.
  const spoke = (i, a, from, to, w, val, hot, lit = 0.55) => {
    const n = 3;
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const reach = from + (to - from) * (1 - t * 0.55);
      const mid = (from + reach) / 2;
      const aa = a + rr(-0.03, 0.03);
      put(i, Math.cos(aa) * mid, Math.sin(aa) * mid, aa, (reach - from) / 2, w * (1 - t * 0.2) * (1 - t * 0.5 + 0.1), rr(-0.08, 0.08), lit, val * rr(0.86, 1.1), hot);
    }
  };

  // SPLAT: ink first, color through it, the pale hot middle on top. The comic star, by hand.
  {
    const i = MARK.SPLAT;
    for (let k = 0; k < 13; k++) spoke(i, (k / 13) * TAU + rr(-0.12, 0.12), 0.05, rr(0.72, 0.96), 0.15, 0.03, 0);
    for (let k = 0; k < 11; k++) spoke(i, (k / 11) * TAU + rr(-0.16, 0.16), 0.03, rr(0.56, 0.8), 0.105, 1, 0);
    for (let k = 0; k < 8; k++) spoke(i, (k / 8) * TAU + rr(-0.2, 0.2), 0, rr(0.24, 0.42), 0.07, 1, 1, 0.4);
    for (let k = 0; k < 14; k++) {
      const a = rnd() * TAU;
      const r = rr(0.68, 0.95);
      put(i, Math.cos(a) * r, Math.sin(a) * r, a, rr(0.02, 0.05), rr(0.012, 0.024), 0, 0.5, 1, 0);
    }
  }
  // FLARE: a few flat strokes across each other, the size of a spark.
  {
    const i = MARK.FLARE;
    for (let k = 0; k < 7; k++) spoke(i, (k / 7) * TAU + rr(-0.2, 0.2), 0, rr(0.55, 0.92), 0.095, 1, 0);
    for (let k = 0; k < 6; k++) spoke(i, (k / 6) * TAU + rr(-0.3, 0.3), 0, rr(0.26, 0.42), 0.09, 1, 1, 0.35);
  }
  // RING: a ring laid in short curved strokes, broken, ink under the color.
  {
    const i = MARK.RING;
    const R = 0.86;
    for (const [n, w, val, skip] of [[46, 0.026, 0.03, 0.24], [52, 0.017, 1, 0.14]]) {
      for (let k = 0; k < n; k++) {
        if (rnd() < skip) continue;
        const a = (k / n) * TAU + rr(-0.03, 0.03);
        put(i, Math.cos(a) * R * rr(0.985, 1.015), Math.sin(a) * R * rr(0.985, 1.015), a + Math.PI / 2, (TAU * R) / n * rr(0.55, 0.85), w * rr(0.7, 1.15), 0.12, 0.5, val * rr(0.85, 1.1), val > 0.5 && rnd() < 0.3 ? 0.7 : 0);
      }
    }
  }
  // DUST: a small curl, dry at the edges.
  {
    const i = MARK.DUST;
    for (let k = 0; k < 150; k++) {
      const q = Math.sqrt(rnd());
      const r = 0.84 * q;
      const a = rnd() * TAU + Math.log(r + 0.08) * 1.6;
      const arm = 0.5 + 0.5 * Math.sin(a * 3 + Math.log(r + 0.08) * 4);
      if (rnd() > 0.28 + arm * 0.72) continue;
      put(i, Math.cos(a) * r, Math.sin(a) * r, a + Math.PI / 2 + rr(-0.2, 0.2), rr(0.09, 0.2), rr(0.022, 0.05) * (1.15 - q * 0.45), 0.2, 0.4, rr(0.45, 1), rnd() < 0.14 ? 0.5 : 0, 1 - q * 0.5);
    }
  }
  // FLECKS: a dab, a long stroke, a comma, a spatter. Four cells, for the bits that fly off.
  {
    const i = MARK.FLECK;
    for (let k = 0; k < 7; k++) put(i, rr(-0.12, 0.12), rr(-0.2, 0.2), rr(-0.15, 0.15), rr(0.5, 0.8), rr(0.16, 0.32), rr(-0.2, 0.2), 0.75, rr(0.75, 1.1), k > 4 ? 0.55 : 0);
    for (let k = 0; k < 6; k++) put(i + 1, rr(-0.1, 0.1), rr(-0.12, 0.12), rr(-0.04, 0.04), rr(0.68, 0.88), rr(0.06, 0.14), rr(-0.1, 0.1), 0.75, rr(0.75, 1.1), k > 3 ? 0.55 : 0);
    for (let k = 0; k < 6; k++) put(i + 2, rr(-0.14, 0.14), rr(-0.18, 0.18), rr(-0.1, 0.1), rr(0.55, 0.8), rr(0.1, 0.24), 0.5, 0.75, rr(0.75, 1.1), k > 3 ? 0.55 : 0);
    for (let k = 0; k < 11; k++) {
      const a = rnd() * TAU;
      const r = rnd() * rnd() * 0.75;
      put(i + 3, Math.cos(a) * r, Math.sin(a) * r, a, rr(0.12, 0.3), rr(0.07, 0.17), 0, 0.75, rr(0.75, 1.1), k > 7 ? 0.55 : 0);
    }
  }
  // DIAMOND: the hook mark. Ink round it, thick color, a pale dab in the middle. It has to be
  // the first thing you see, so its edges are clean and it's nearly solid.
  {
    const i = MARK.DIAMOND;
    const R = 0.62;
    const side = (val, w, n, wob, hot) => {
      for (let e = 0; e < 4; e++) {
        const a0 = (e / 4) * TAU;
        const a1 = ((e + 1) / 4) * TAU;
        const x0 = Math.cos(a0) * R; const y0 = Math.sin(a0) * R;
        const x1 = Math.cos(a1) * R; const y1 = Math.sin(a1) * R;
        const ang = Math.atan2(y1 - y0, x1 - x0);
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n;
          const nx = -Math.sin(ang) * rr(-wob, wob);
          const ny = Math.cos(ang) * rr(-wob, wob);
          put(i, x0 + (x1 - x0) * t + nx, y0 + (y1 - y0) * t + ny, ang + rr(-0.05, 0.05), (Math.hypot(x1 - x0, y1 - y0) / n) * 0.82, w * rr(0.92, 1.08), 0, 0.32, val * rr(0.94, 1.06), hot);
        }
      }
    };
    side(0.03, 0.2, 3, 0.012, 0);
    side(1, 0.115, 4, 0.01, 0);
    side(1, 0.03, 3, 0.03, 0.8);
    for (let k = 0; k < 5; k++) put(i, rr(-0.05, 0.05), rr(-0.05, 0.05), rnd() * TAU, 0.13, 0.085, 0.2, 0.3, 1, 1);
  }
  // LAMP: stacked rings of strokes, out to the edge of the cell and pale in the middle.
  {
    const i = MARK.LAMP;
    for (const [R, v, w, skip] of [[0.86, 0.32, 0.04, 0.38], [0.68, 0.5, 0.05, 0.28], [0.5, 0.74, 0.06, 0.2], [0.3, 1, 0.075, 0.1]]) {
      const n = Math.round(R * 44) + 6;
      for (let k = 0; k < n; k++) {
        if (rnd() < skip) continue;
        const a = (k / n) * TAU + rr(-0.05, 0.05);
        put(i, Math.cos(a) * R * rr(0.95, 1.05), Math.sin(a) * R * rr(0.95, 1.05), a + Math.PI / 2, (TAU * R) / n * rr(0.5, 0.8), w * rr(0.75, 1.15), 0.14, 0.45, v * rr(0.8, 1.1), R < 0.35 ? 0.8 : 0, R > 0.6 ? 0.8 : 1);
      }
    }
    for (let k = 0; k < 9; k++) put(i, rr(-0.06, 0.06), rr(-0.06, 0.06), rnd() * TAU, 0.14, 0.08, 0.2, 0.3, 1, 1);
  }
  // HAIR: long dry hairs along x, for a line that trails away: a bone's wake, a dash.
  {
    const i = MARK.HAIR;
    for (let k = 0; k < 120; k++) {
      const y = rr(-0.86, 0.86);
      const load = 1 - Math.abs(y) * 0.5;
      const x = rr(-0.5, 0.5);
      put(i, x, y, rr(-0.012, 0.012), rr(0.3, 0.5), rr(0.02, 0.06), 0, 0.6, rr(0.3, 1) * load, rnd() < 0.1 ? 0.7 : 0);
    }
  }
  // The swipe: the top row, all of it. Broad strokes first and then the hairs, each with its own
  // load of paint, which is the number a blow's shader dries it out by.
  {
    const y0 = 0.75;
    const h = 0.25;
    const swipe = (x, y, len, w, r, hot, lit) => S.add(x, y0 + y * h, rr(-0.008, 0.008), len, w * h, 0, lit, r, 0.5 + (rnd() - 0.5) * 0.2, hot);
    for (let k = 0; k < 60; k++) swipe(rnd(), rr(0.08, 0.92), rr(0.06, 0.16), rr(0.04, 0.09), rr(0.45, 0.72), 0, 0.5);
    for (let k = 0; k < 760; k++) {
      const y = rr(0.03, 0.97);
      swipe(rnd(), y, rr(0.03, 0.14), rr(0.005, 0.02), rr(0.12, 1), y > 0.74 ? (rnd() < 0.55 ? 0.9 : 0) : (rnd() < 0.06 ? 0.7 : 0), 0.7);
    }
  }
  return bakeStrokes(renderer, S, 1024, { clear: [0, 0.5, 0, 0], mode: 1, light: [-0.6, 0.8] });
}

const INK = 'vec3(.018,.012,.04)';
// Reads one mark: dried by dry, cooled off by hot. Leaves c and m. s must be read already.
const MARK_READ = `
  float m=s.a*smoothstep(dry-.06,dry+.1,s.r*.62+s.g*.5+.0001);
  vec3 c=mix(${INK},vC,smoothstep(.08,.4,s.r));
  c=mix(c,vC*.34+vec3(.76,.73,.66),s.b*hot);
  c*=.7+.85*(s.g-.5)+.26*s.r;
`;

// One instanced draw of billboards. Each mark is a slot: write it when it changes.
export class MarkLayer {
  constructor(scene, tex, n, depthTest, order) {
    this.n = n;
    this.a = new Float32Array(n * 4);
    this.b = new Float32Array(n * 4);
    this.c = new Float32Array(n * 4);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aP = new THREE.InstancedBufferAttribute(this.a, 4).setUsage(THREE.DynamicDrawUsage);
    this.aC = new THREE.InstancedBufferAttribute(this.b, 4).setUsage(THREE.DynamicDrawUsage);
    this.aM = new THREE.InstancedBufferAttribute(this.c, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aP', this.aP);
    g.setAttribute('aC', this.aC);
    g.setAttribute('aM', this.aM);
    g.instanceCount = n;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest, side: THREE.DoubleSide, fog: false,
      uniforms: { tMarks: { value: tex } },
      vertexShader: `
        attribute vec4 aP,aC,aM;varying vec2 vUv;varying vec3 vC;varying float vA,vDry,vHot;
        void main(){
          float flatOn=step(15.5,aM.x);
          float cell=mod(aM.x,16.);
          float cr=cos(aM.y),sr=sin(aM.y);
          vec2 q=vec2(position.x*cr-position.y*sr,position.x*sr+position.y*cr)*aP.w;
          vec4 mv;
          if(flatOn>.5)mv=viewMatrix*vec4(aP.x+q.x,aP.y,aP.z+q.y,1.);
          else{mv=viewMatrix*vec4(aP.xyz,1.);mv.xy+=q;}
          vUv=(position.xy+.5+vec2(mod(cell,4.),floor(cell/4.)))*.25;
          // Something in the world melts away as the lens reaches it. What has to be seen doesn't.
          vC=aC.rgb;vA=aC.a${depthTest ? '*smoothstep(aP.w*.5+.4,aP.w*1.5+2.,-mv.z)' : ''};vDry=aM.z;vHot=aM.w;
          gl_Position=projectionMatrix*mv;
        }`,
      fragmentShader: `
        uniform sampler2D tMarks;varying vec2 vUv;varying vec3 vC;varying float vA,vDry,vHot;
        void main(){
          vec4 s=texture2D(tMarks,vUv);
          float dry=vDry,hot=vHot;
          ${MARK_READ}
          m*=vA;
          if(m<.015)discard;
          gl_FragColor=vec4(c,m);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.used = 0;
    this.spare = [];
    this.dirty = false;
  }

  // A slot that's yours until you give it back.
  take() {
    return this.spare.pop() ?? this.used++;
  }

  give(i) {
    this.off(i);
    this.spare.push(i);
  }

  // Put a mark in a slot. size is the width of the whole cell, in metres.
  put(i, x, y, z, size, color, alpha, cell, roll = 0, dry = 0, hot = 1, flat = false) {
    const o = i * 4;
    this.a[o] = x; this.a[o + 1] = y; this.a[o + 2] = z; this.a[o + 3] = size;
    this.b[o] = color.r; this.b[o + 1] = color.g; this.b[o + 2] = color.b; this.b[o + 3] = alpha;
    this.c[o] = cell + (flat ? 16 : 0); this.c[o + 1] = roll; this.c[o + 2] = dry; this.c[o + 3] = hot;
    this.dirty = true;
  }

  off(i) {
    if (this.a[i * 4 + 3] !== 0) this.dirty = true;
    this.a[i * 4 + 3] = 0;
  }

  // After everything has been written for the frame.
  flush() {
    if (this.dirty) {
      this.aP.needsUpdate = true;
      this.aC.needsUpdate = true;
      this.aM.needsUpdate = true;
      this.dirty = false;
      let live = false;
      for (let i = 0; i < this.used && !live; i++) live = this.a[i * 4 + 3] !== 0;
      this.mesh.visible = live;
    }
  }
}

export class PaintMarks {
  constructor(renderer, scene) {
    this.tex = bakeAtlas(renderer);
    this.world = new MarkLayer(scene, this.tex, 56, true, 6); // sparks, dust, lamps, the rope's tip: things in the world
    this.over = new MarkLayer(scene, this.tex, 16, false, 10); // bursts, rings, hook marks: things that must be seen
    this.white = new THREE.Color(1, 1, 1);
  }

  flush() {
    this.world.flush();
    this.over.flush();
  }
}

// What a neon color becomes as paint: its own hue, at about full value, however hot it was asked to be.
export function asPaint(c) {
  const m = Math.max(c.r, c.g, c.b);
  if (m > 1) c.multiplyScalar((1 + Math.min(m - 1, 2) * 0.08) / m);
  return c;
}

// ---- the flecks: everything that breaks off anything. One draw. ----
// instanceMatrix isn't a matrix here: column 0 is the long axis (xyz, with its length) and the
// width, column 3 the position and a random number. The view fills them in directly.
export function fleckMesh(tex, n) {
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, fog: false,
    uniforms: { tMarks: { value: tex } },
    vertexShader: `
      varying vec2 vUv;varying vec3 vC;
      void main(){
        if(instanceMatrix[0].w<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
        vec3 p=instanceMatrix[3].xyz;
        float seed=instanceMatrix[3].w;
        vec3 ax=mat3(viewMatrix)*instanceMatrix[0].xyz;
        vec4 mv=viewMatrix*vec4(p,1.);
        float d=max(-mv.z,.01);
        float near=smoothstep(.5,2.2,d);
        float wide=max(instanceMatrix[0].w,d*.0034)*near;
        float al=length(ax.xy);
        vec2 dir=al>.0001?ax.xy/al:vec2(1.,0.);
        al=max(al,instanceMatrix[0].w)*near;
        al=max(al,d*.0048);
        mv.xy+=dir*position.x*al*2.1+vec2(-dir.y,dir.x)*position.y*wide*2.6;
        float cell=floor(fract(seed*7.3)*4.);
        // Long ones use the long stroke, whatever came up.
        if(al>wide*2.2)cell=1.;
        vUv=(uv+vec2(cell,1.))*.25;
        vC=instanceColor;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform sampler2D tMarks;varying vec2 vUv;varying vec3 vC;
      void main(){
        vec4 s=texture2D(tMarks,vUv);
        if(s.a<.42)discard;
        vec3 c=mix(vC*.34,vC,smoothstep(.2,.62,s.r/max(s.a,.01)));
        c=mix(c,vC*.4+vec3(.7,.68,.62),s.b*.8);
        c*=.74+1.1*(s.g-.5)+.2*s.r;
        gl_FragColor=vec4(c,1.);
      }`,
  }), n);
  m.frustumCulled = false;
  return m;
}

// Something solid and pale: a bone. Two tones, cool in shade and warm in the light, and the line
// between them a brush's. A real read on any background, with no glow to help it.
export function paintedBone(U, color, { instanced = false } = {}) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, fog: false,
    uniforms: { uC: { value: new THREE.Color(color) }, uStrokes: U.strokes },
    vertexShader: `
      varying vec3 vN,vL;
      void main(){
        mat4 mm=modelMatrix${instanced ? '*instanceMatrix' : ''};
        vN=mat3(mm)*normal;vL=position;
        gl_Position=projectionMatrix*viewMatrix*mm*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform vec3 uC;uniform mediump sampler2DArray uStrokes;varying vec3 vN,vL;
      void main(){
        vec3 st=texture(uStrokes,vec3(vL.xz*1.1+vL.y*.9,0.)).rgb;
        float l=dot(normalize(vN),vec3(-.37,.74,.56))*.5+.5+(st.r-.5)*.8+(st.g-.5)*.7;
        vec3 c=mix(uC*vec3(.44,.5,.78),uC,smoothstep(.44,.6,l));
        c=mix(c,uC*1.08+.04,smoothstep(.8,.9,l));
        gl_FragColor=vec4(c,1.);
      }`,
  });
}

// A line with a load of paint on it: a harpoon's rope. Value and a little hue wander along it in
// the length of a hand's stroke. len is how long it's stretched, so the marks don't stretch too.
export function paintedRope(color) {
  return new THREE.ShaderMaterial({
    fog: false,
    uniforms: { uC: { value: new THREE.Color(color) }, uLen: { value: 1 } },
    vertexShader: 'varying float vS;varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      uniform vec3 uC;uniform float uLen;varying vec2 vUv;
      float h(float n){return fract(sin(n*127.1)*43758.5453);}
      void main(){
        float s=vUv.y*uLen*1.7;
        float i=floor(s),f=fract(s);
        float a=mix(h(i),h(i+1.),f*f*(3.-2.*f));
        float across=abs(fract(vUv.x*2.)-.5)*2.;
        vec3 c=uC*(.74+.42*a);
        c=mix(c,uC*.42+vec3(.62,.6,.54),smoothstep(.6,.9,a)*(1.-across)*.8);
        gl_FragColor=vec4(c,1.);
      }`,
  });
}

// A long trail of hairs that dries toward its tail. Anything with v along its length.
export function paintedTrail(tex, color, opacity = 1, head = 0) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
    uniforms: { tMarks: { value: tex }, vC: { value: new THREE.Color(color) }, uA: { value: opacity }, uHead: { value: head } },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
      uniform sampler2D tMarks;uniform vec3 vC;uniform float uA,uHead;varying vec2 vUv;
      void main(){
        vec4 s=texture2D(tMarks,vec2(.5+vUv.y*.25,fract(vUv.x*2.)*.24+.003));
        float dry=(1.-uA)+abs(vUv.y-uHead)*.5,hot=1.;
        ${MARK_READ}
        if(m<.02)discard;
        gl_FragColor=vec4(c,m);
      }`,
  });
}

// A painted column of light: vertical hairs, thinning upward. A texture, so any material can use it.
export function beaconTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const x = c.getContext('2d');
  x.lineCap = 'round';
  const rnd = makeRng(808);
  for (let i = 0; i < 300; i++) {
    const px = rnd() * 128;
    const from = rnd() * 256;
    const len = 18 + rnd() * 80;
    const up = 1 - from / 256;
    const a = (0.12 + rnd() * 0.5) * (0.28 + 0.72 * (1 - up));
    x.strokeStyle = `rgba(255,255,255,${a.toFixed(3)})`;
    x.lineWidth = 1 + rnd() * 4;
    x.beginPath();
    x.moveTo(px, from);
    x.quadraticCurveTo(px + (rnd() - 0.5) * 4, from - len / 2, px + (rnd() - 0.5) * 3, from - len);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(2, 1);
  return t;
}
