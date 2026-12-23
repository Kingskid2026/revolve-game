// Everything hostile, drawn. The server sends a position and a state; legs, wings, plates
// and ribs are worked out here every frame. Almost all of it goes through a few instanced
// meshes, so a full fight costs a dozen draw calls and no per-frame allocation.
//
// The creatures share one idea: fine lines between small pale points, with a single eye. Feet stay
// planted on the world and leave a thin square where they stand. They're painted in the colors of
// wherever they are (monster-paint.js), so a thing at rest melts in. What decides whether you live
// has to reach you anyway: it moves first, then flares a stroke at a time, in one warning color.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '/shared/config.js';
import { coilPoint, coilRadius, coilSurface } from '/shared/coil.js';
import { NORMALS, SN, nearestSurface, probeAxis, pushClear } from '/shared/surface.js';
import { CELL, MARK, Marks, MonsterPaint, RING_HALF, flatMarkGeometry, flatMarkMaterial } from './monster-paint.js';

const COIL = CONFIG.coil;
// How the dead Coil comes apart, in seconds of picture. The tail's end is down in the cloud where
// nobody sees it, so that goes at once. Then fast up the long body, so that in the first seconds, with
// the game's camera on the head, the break can be seen coming along it from the far end. The neck goes
// slowly and last. Head: when it sets off if no film is showing it, how long it takes to land, and
// when what's left of the body has gone. DEAD_NECK: how much of it a film can lay out behind the head.
const DEAD_BREAK = [[COIL.segments - 1, 0], [46, 0.2], [18, 2.5], [0, 11]];
const DEAD_HEAD_AT = 7.6;
const DEAD_HEAD_FOR = 2.8;
const DEAD_BODY_T = 15;
const DEAD_NECK = 16;
export const deadLetGo = (i) => {
  for (let k = 1; k < DEAD_BREAK.length; k++) {
    const [s0, t0] = DEAD_BREAK[k - 1];
    const [s1, t1] = DEAD_BREAK[k];
    if (i >= s1) return t0 + ((s0 - i) / (s0 - s1)) * (t1 - t0);
  }
  return DEAD_BREAK[DEAD_BREAK.length - 1][1];
};
const lerp = (a, b, k) => a + (b - a) * k;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { const k = clamp01(v); return k * k * (3 - 2 * k); };
const realTime = () => performance.now() / 1000;
const hashId = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };

const HOT = [1, 0.17, 0.69];
const hot = (k) => new THREE.Color(0xff2bb0).multiplyScalar(k);
const BONE = 0xe9dfc9;

// ---------- geometry helpers ----------
const clean = (g) => {
  const n = g.index ? g.toNonIndexed() : g;
  n.deleteAttribute('uv');
  n.deleteAttribute('uv1');
  n.computeVertexNormals();
  return n;
};

// Colors every triangle from a function of its center, so paint stays crisp and flat.
function paint(g, fn) {
  const p = g.attributes.position;
  const c = new Float32Array(p.count * 3);
  const col = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
    const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    fn(col, x, y, z);
    for (let j = 0; j < 3; j++) c.set([col.r, col.g, col.b], (i + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
const tint = (g, hex) => { const col = new THREE.Color(hex); return paint(g, (c) => c.copy(col)); };

// Rings of points, same count each, joined into a skin with closed ends.
function loft(rings) {
  const pos = [];
  const tri = (a, b, c) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const n = rings[0].length;
  for (let r = 0; r < rings.length - 1; r++) {
    const A = rings[r];
    const B = rings[r + 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      tri(A[i], A[j], B[j]);
      tri(A[i], B[j], B[i]);
    }
  }
  const cap = (R, flip) => {
    const m = [0, 0, 0];
    for (const p of R) { m[0] += p[0] / n; m[1] += p[1] / n; m[2] += p[2] / n; }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (flip) tri(m, R[i], R[j]);
      else tri(m, R[j], R[i]);
    }
  };
  cap(rings[0], false);
  cap(rings[rings.length - 1], true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}

// A tube along a path, tapered by radius(t). squash flattens it across the bend.
function sweep(path, radius, sides = 4, squash = 1) {
  const pts = path.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const rings = [];
  const up = new THREE.Vector3(0, 1, 0);
  const t = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    t.copy(pts[Math.min(i + 1, pts.length - 1)]).sub(pts[Math.max(i - 1, 0)]).normalize();
    a.crossVectors(Math.abs(t.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : up, t).normalize();
    b.crossVectors(t, a).normalize();
    const r = radius(i / (pts.length - 1));
    const ring = [];
    for (let s = 0; s < sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const ca = Math.cos(ang) * r * squash;
      const sa = Math.sin(ang) * r;
      ring.push([pts[i].x + a.x * ca + b.x * sa, pts[i].y + a.y * ca + b.y * sa, pts[i].z + a.z * ca + b.z * sa]);
    }
    rings.push(ring);
  }
  return loft(rings);
}

// A curved blade from root to tip, bending toward a sag point.
function blade(root, mid, tip, r, sides = 4, squash = 0.45) {
  const path = [];
  for (let i = 0; i <= 5; i++) {
    const k = i / 5;
    const q = 1 - k;
    path.push([q * q * root[0] + 2 * q * k * mid[0] + k * k * tip[0], q * q * root[1] + 2 * q * k * mid[1] + k * k * tip[1], q * q * root[2] + 2 * q * k * mid[2] + k * k * tip[2]]);
  }
  return sweep(path, (k) => r * (1 - k) ** 0.85 + 0.002, sides, squash);
}

const ico = (rx, ry, rz, x, y, z, d = 1) => { const g = new THREE.IcosahedronGeometry(1, d); g.scale(rx, ry, rz); g.translate(x, y, z); return clean(g); };

// ---------- instancing ----------
class Pool {
  constructor(scene, geo, mat, cap, colored = false) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.m = this.mesh.instanceMatrix.array;
    this.cap = cap;
    this.n = 0;
    if (colored) {
      this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.c = this.mesh.instanceColor.array;
    }
    this.mesh.count = 0;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  begin() { this.n = 0; }

  // Basis vectors and position, already scaled.
  put(xx, xy, xz, yx, yy, yz, zx, zy, zz, px, py, pz, r = 1, g = 1, b = 1) {
    if (this.n >= this.cap) return;
    const o = this.n * 16;
    const m = this.m;
    m[o] = xx; m[o + 1] = xy; m[o + 2] = xz; m[o + 3] = 0;
    m[o + 4] = yx; m[o + 5] = yy; m[o + 6] = yz; m[o + 7] = 0;
    m[o + 8] = zx; m[o + 9] = zy; m[o + 10] = zz; m[o + 11] = 0;
    m[o + 12] = px; m[o + 13] = py; m[o + 14] = pz; m[o + 15] = 1;
    if (this.c) { const q = this.n * 3; this.c[q] = r; this.c[q + 1] = g; this.c[q + 2] = b; }
    this.n += 1;
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n > 0) {
      // Only what's in use goes to the GPU: the pools are sized for the worst fight.
      this.mesh.instanceMatrix.addUpdateRange(0, this.n * 16);
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.c) {
        this.mesh.instanceColor.addUpdateRange(0, this.n * 3);
        this.mesh.instanceColor.needsUpdate = true;
      }
    }
  }
}

// Soft additive points, sized in meters. One draw call for every glow in the fight.
class Glows {
  constructor(scene, cap, halo) {
    this.cap = cap;
    this.n = 0;
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.u = { scale: { value: 800 }, tHalo: halo };
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: 'attribute vec3 aColor;attribute float aSize;varying vec3 vC;uniform float scale;void main(){vC=aColor;vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;gl_PointSize=min(170.,aSize*scale/max(.5,-mv.z));}',
      // Stacked rings of strokes from the lamps' own atlas, not a soft ball of light.
      fragmentShader: 'uniform sampler2D tHalo;varying vec3 vC;void main(){vec4 s=texture2D(tHalo,gl_PointCoord*.5);gl_FragColor=vec4(mix(vC,vec3(1.,.96,.84)*max(vC.r,max(vC.g,vC.b)),s.b)*s.r*(.65+.7*s.g)*1.7,1.);}',
    }));
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  begin() { this.n = 0; }

  add(x, y, z, size, r, g, b) {
    if (this.n >= this.cap) return;
    const o = this.n * 3;
    this.pos[o] = x; this.pos[o + 1] = y; this.pos[o + 2] = z;
    this.col[o] = r; this.col[o + 1] = g; this.col[o + 2] = b;
    this.size[this.n] = size;
    this.n += 1;
  }

  end(camera, height) {
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    this.points.visible = this.n > 0;
    if (!this.n) return;
    g.attributes.position.addUpdateRange(0, this.n * 3);
    g.attributes.aColor.addUpdateRange(0, this.n * 3);
    g.attributes.aSize.addUpdateRange(0, this.n);
    g.attributes.position.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    this.u.scale.value = height / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }
}

// ---------- temporaries, so nothing here allocates per frame ----------
const V = () => new THREE.Vector3();
const vA = V(); const vB = V(); const vC = V(); const vD = V(); const vE = V();
const vF = V(); const vG = V(); const vH = V(); const vK = V(); const vR = V();
const q0 = {}; const q1 = {};
const WORLD_UP = new THREE.Vector3(0, 1, 0);

// ---------- the crawler's build ----------
const LEGS = [
  // Hip across and along the body, then where the foot rests, as a fraction of reach.
  { hx: 0.17, hz: 0.28, fa: 0.82 },
  { hx: 0.21, hz: 0.11, fa: 1.32 },
  { hx: 0.21, hz: -0.05, fa: 1.84 },
  { hx: 0.17, hz: -0.21, fa: 2.42 },
];
const REACH = 1.75;
// The hit flash a monster's paint is given (monster-paint.js): -1..1 a blow, tinted toward the
// sibling who struck (+ Rook, - Kite); PALE and up, a held bone-white of its own (a doomed spider).
const PALE = 2;
const flashOf = (k) => (k >= PALE - 0.5 ? k - PALE : Math.abs(k));
// A monster's own clock, as the server runs it (server/cloak.js): dazed, broken open or slowed by a
// perfect dash, it moves that much slower, and so do the steps of its feet.
const CK = CONFIG.cloak;
const clockOf = (d) => Math.min(d.dz ? CK.flick.rate : 1, d.op ? CK.openRate : 1, d.sl ? CK.slow.rate : 1);
// The centipede's body: how close its middle comes to what it's crawling on (the server keeps its
// links this far off too), and how far a planted foot lets its hip go before it steps.
const CENT_BODY = 0.42;
const SLOPE_H = [0, 0, 0, 0];
const CENT_STRIDE = 0.62;
const FEMUR = 1.02;
const TIBIA = 0.98;
const TARSUS = 0.34;

function crawlerBodyGeometry() {
  const dark = (g) => tint(g, 0x14111c);
  const pale = (g) => tint(g, 0xddd2bb);
  const parts = [];
  parts.push(dark(ico(0.29, 0.17, 0.36, 0, 0.02, 0.2)));
  parts.push(dark(ico(0.14, 0.1, 0.14, 0, 0.0, 0.5, 0)));
  parts.push(dark(ico(0.37, 0.31, 0.56, 0, 0.14, -0.52)));
  // Dorsal chevrons of bone down the abdomen, and a brow plate.
  for (let i = 0; i < 4; i++) {
    const z = -0.2 - i * 0.2;
    const w = 0.2 - Math.abs(i - 1.2) * 0.04;
    const y = 0.42 - Math.abs(i - 1.3) * 0.05;
    for (const s of [-1, 1]) {
      const chev = new THREE.BoxGeometry(w, 0.022, 0.04);
      chev.rotateY(s * 0.5);
      chev.rotateZ(s * -0.32);
      chev.translate(s * w * 0.42, y, z);
      parts.push(pale(clean(chev)));
    }
  }
  const brow = ico(0.21, 0.035, 0.15, 0, 0.17, 0.27, 0);
  parts.push(pale(brow));
  for (const s of [-1, 1]) {
    // Fangs, and two thin palps that read as a mouth up close.
    parts.push(pale(clean(blade([s * 0.09, -0.06, 0.52], [s * 0.13, -0.22, 0.62], [s * 0.06, -0.33, 0.52], 0.035, 3, 1))));
    parts.push(dark(clean(blade([s * 0.13, 0, 0.47], [s * 0.3, 0.05, 0.72], [s * 0.21, -0.08, 0.84], 0.02, 3, 1))));
  }
  return mergeGeometries(parts);
}

function crawlerEyeGeometry() {
  const parts = [];
  const eye = (x, y, z, r) => {
    const g = new THREE.SphereGeometry(r, 7, 5);
    g.translate(x, y, z);
    parts.push(clean(g));
  };
  eye(-0.09, 0.09, 0.5, 0.058);
  eye(0.09, 0.09, 0.5, 0.058);
  eye(-0.18, 0.09, 0.43, 0.032);
  eye(0.18, 0.09, 0.43, 0.032);
  eye(-0.045, 0.16, 0.44, 0.024);
  eye(0.045, 0.16, 0.44, 0.024);
  // A burning slit along the abdomen, so it reads from above.
  for (let i = 0; i < 3; i++) {
    const b = new THREE.BoxGeometry(0.02, 0.02, 0.085);
    b.translate(0, 0.46 - i * 0.015, -0.34 - i * 0.14);
    parts.push(clean(b));
  }
  return mergeGeometries(parts);
}

// ---------- the centipede's build ----------
function centSegGeometry() {
  const dark = (g) => tint(g, 0x15121c);
  const pale = (g) => tint(g, 0xd9cdb6);
  const parts = [];
  parts.push(dark(ico(0.5, 0.23, 0.48, 0, 0.03, 0)));
  // A bone plate over the back, split down the middle, with a flange at each side.
  for (const s of [-1, 1]) {
    const pl = new THREE.BoxGeometry(0.34, 0.05, 0.56);
    pl.rotateZ(s * -0.34);
    pl.translate(s * 0.19, 0.24, 0);
    parts.push(pale(clean(pl)));
    const fl = new THREE.BoxGeometry(0.18, 0.04, 0.32);
    fl.rotateZ(s * -0.85);
    fl.translate(s * 0.45, 0.08, -0.04);
    parts.push(dark(clean(fl)));
    parts.push(pale(clean(blade([s * 0.5, 0.05, -0.05], [s * 0.72, 0.15, -0.12], [s * 0.84, 0.04, -0.3], 0.05, 3, 0.6))));
  }
  const ridge = new THREE.ConeGeometry(0.075, 0.26, 4);
  ridge.rotateX(-0.7);
  ridge.translate(0, 0.37, -0.1);
  parts.push(pale(clean(ridge)));
  return mergeGeometries(parts);
}

function centHeadGeometry() {
  const dark = (g) => tint(g, 0x15121c);
  const pale = (g) => tint(g, 0xdfd4bd);
  const parts = [];
  parts.push(dark(ico(0.55, 0.26, 0.62, 0, 0.04, 0.2)));
  const shield = ico(0.5, 0.09, 0.6, 0, 0.25, 0.2, 1);
  parts.push(pale(shield));
  for (const s of [-1, 1]) {
    const side = new THREE.BoxGeometry(0.1, 0.09, 0.42);
    side.rotateY(s * 0.35);
    side.translate(s * 0.34, 0.31, 0.25);
    parts.push(dark(clean(side)));
    parts.push(pale(clean(blade([s * 0.48, 0.14, -0.1], [s * 0.78, 0.4, -0.2], [s * 0.84, 0.18, -0.58], 0.075, 3, 0.7))));
  }
  return mergeGeometries(parts);
}

function centEyeGeometry() {
  const parts = [];
  for (const [x, y, z, r] of [[-0.26, 0.2, 0.62, 0.075], [0.26, 0.2, 0.62, 0.075], [-0.14, 0.26, 0.72, 0.045], [0.14, 0.26, 0.72, 0.045]]) {
    const g = new THREE.SphereGeometry(r, 7, 5);
    g.translate(x, y, z);
    parts.push(clean(g));
  }
  return mergeGeometries(parts);
}

// A mandible, one per side, drawn as its own instance so it can bite.
function mandibleGeometry() {
  return tint(clean(blade([0, 0, 0], [0.32, 0.03, 0.42], [-0.02, 0, 0.82], 0.085, 3, 0.7)), 0xe6dcc6);
}

// ---------- the flyer's build ----------
function flyerBodyGeometry() {
  const dark = (g) => tint(g, 0x14111c);
  const pale = (g) => tint(g, 0xddd2bb);
  const parts = [];
  // A thin bone cage around where the core sits: visible once the plates are gone.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.26;
    const x = Math.cos(a) * 0.62;
    const y = Math.sin(a) * 0.62;
    parts.push(pale(clean(blade([x * 0.45, y * 0.45, 0.72], [x * 1.25, y * 1.25, 0], [x * 0.45, y * 0.45, -0.72], 0.05, 3, 1))));
  }
  parts.push(dark(ico(0.3, 0.3, 0.4, 0, 0, 0.82)));
  parts.push(pale(ico(0.18, 0.1, 0.35, 0, 0.17, 0.98, 0)));
  parts.push(dark(ico(0.26, 0.26, 0.45, 0, 0, -0.85)));
  // Long hooked head, pointing where it's going.
  parts.push(pale(clean(blade([0, 0.05, 1.1], [0, 0.03, 1.62], [0, -0.22, 2.08], 0.16, 4, 0.7))));
  for (const s of [-1, 1]) {
    parts.push(dark(clean(blade([s * 0.2, 0.12, -0.2], [s * 0.35, 0.28, -0.4], [s * 0.42, 0.05, -0.6], 0.06, 3, 1))));
  }
  return mergeGeometries(parts);
}

// One curved plate of its shell. Three go around the body.
function flyerPlateGeometry() {
  const rings = [];
  const N = 7;
  for (let j = 0; j <= 6; j++) {
    const z = -1.05 + (j / 6) * 2.1;
    const k = 1 - Math.abs(j / 6 - 0.5) * 1.3;
    const R = 0.95 * Math.sqrt(Math.max(0.05, k));
    const ring = [];
    for (let i = 0; i < N; i++) {
      const a = Math.PI * 0.2 + (i / (N - 1)) * Math.PI * 0.6;
      ring.push([Math.cos(a) * R, Math.sin(a) * R, z]);
    }
    for (let i = N - 1; i >= 0; i--) {
      const a = Math.PI * 0.2 + (i / (N - 1)) * Math.PI * 0.6;
      ring.push([Math.cos(a) * R * 0.86, Math.sin(a) * R * 0.86, z]);
    }
    rings.push(ring);
  }
  const shell = clean(loft(rings));
  const parts = [paint(shell, (c, x, y, z) => {
    // Bone, with dark seams across it.
    const seam = Math.abs(((z + 2) * 2.1) % 1 - 0.5) < 0.09;
    c.set(seam ? 0x28222c : 0xe2d8c2);
  })];
  // A row of hooks along the spine of the plate.
  for (let i = 0; i < 4; i++) {
    const z = -0.65 + i * 0.42;
    parts.push(tint(clean(blade([0, 0.9, z], [0, 1.14, z - 0.07], [0, 1.22, z - 0.26], 0.06, 3, 0.7)), 0xf0e6d0));
  }
  return mergeGeometries(parts);
}

// A wing is a fan of fine bones with torn ink stretched between them. Root at origin, out along +x.
function flyerWingGeometry() {
  const parts = [];
  const tips = [[3.8, 0.1, 0.7], [3.3, -0.05, -0.2], [2.5, -0.15, -1.1], [1.5, -0.2, -1.5]];
  for (const t of tips) {
    parts.push(tint(clean(blade([0, 0, 0], [t[0] * 0.55, 0.35, t[2] * 0.3], t, 0.05, 3, 1)), 0xd9cdb6));
  }
  // The membrane, with a torn edge.
  const pos = [];
  const edge = [[0, 0, 0.15], [3.8, 0.1, 0.7], [3.15, 0, 0.12], [3.3, -0.05, -0.2], [2.55, -0.08, -0.45], [2.5, -0.15, -1.1], [1.75, -0.14, -1.05], [1.5, -0.2, -1.5], [0.7, -0.05, -1.05], [0, 0, -0.4]];
  const lift = (p) => [p[0], p[1] + 0.3 * Math.sin((p[0] / 3.8) * Math.PI), p[2]];
  for (let i = 1; i < edge.length - 1; i++) {
    const a = lift(edge[0]); const b = lift(edge[i]); const c = lift(edge[i + 1]);
    pos.push(...a, ...b, ...c, ...a, ...c, ...b);
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  m.computeVertexNormals();
  parts.push(tint(m, 0x171320));
  return mergeGeometries(parts);
}

function boltGeometry() {
  const a = ico(0.16, 0.16, 0.62, 0, 0, 0, 0);
  return tint(a, 0xffffff);
}

// ---------- the Coil's build ----------
// One vertebra, in units of the body's radius. +z runs tailward.
function vertebraGeometry() {
  const parts = [];
  // The spool of the bone.
  const prof = [[0.4, -0.5], [0.46, -0.44], [0.3, -0.26], [0.27, 0], [0.3, 0.26], [0.46, 0.44], [0.4, 0.5]];
  const rings = prof.map(([r, z]) => {
    const ring = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ring.push([Math.cos(a) * r, Math.sin(a) * r, z]);
    }
    return ring;
  });
  parts.push(clean(loft(rings)));
  // The arch over the cord, then a low keel: riders walk the middle of its back.
  for (const s of [-1, 1]) {
    parts.push(clean(blade([s * 0.24, 0.28, 0], [s * 0.3, 0.6, -0.05], [s * 0.1, 0.92, -0.1], 0.11, 4, 0.7)));
    // Transverse wings.
    parts.push(clean(blade([s * 0.36, 0.08, 0], [s * 0.7, 0.17, 0.12], [s * 1.02, 0.1, 0.34], 0.1, 4, 0.5)));
    // Little hooks that lock each bone to the next.
    parts.push(clean(blade([s * 0.2, 0.42, -0.34], [s * 0.26, 0.5, -0.55], [s * 0.22, 0.45, -0.72], 0.05, 3, 1)));
    parts.push(clean(blade([s * 0.24, -0.22, 0.05], [s * 0.2, -0.5, 0.15], [s * 0.05, -0.76, 0.32], 0.07, 3, 0.7)));
  }
  // Where the arch closes: a knuckle of bone, low enough to walk over.
  parts.push(ico(0.17, 0.11, 0.42, 0, 0.87, -0.06, 0));
  return paint(mergeGeometries(parts), (c, x, y, z) => {
    const r = Math.hypot(x, y);
    // Darker where it's deep in the body, and a dark seam around each spool's waist.
    const shade = 0.55 + 0.45 * clamp01(r / 0.7);
    c.setRGB(0.91 * shade, 0.87 * shade, 0.76 * shade);
    if (r < 0.32 && Math.abs(z) < 0.1) c.setRGB(0.2, 0.17, 0.2);
  });
}

// Paired spines leaning out to the sides: the body's saw-toothed outline. They're their own
// mesh so they can shrink out of a rider's way.
function spineGeometry() {
  const parts = [];
  for (const s of [-1, 1]) {
    parts.push(clean(blade([s * 0.12, 0.76, 0.05], [s * 0.42, 1.08, 0.28], [s * 0.66, 1.46, 0.62], 0.085, 4, 0.45)));
  }
  return paint(mergeGeometries(parts), (c, x, y) => {
    const k = 0.72 + 0.28 * clamp01((y - 0.8) / 0.6);
    c.setRGB(0.93 * k, 0.88 * k, 0.77 * k);
  });
}

// A pair of ribs: thick where they leave the spine, curving down, open at the belly.
function ribGeometry() {
  const parts = [];
  const pair = (zShift, reach, end) => {
    for (const s of [-1, 1]) {
      const path = [];
      for (let i = 0; i <= 8; i++) {
        const k = i / 8;
        const a = Math.PI * (0.36 - k * end);
        const R = reach * (1 + Math.sin(k * Math.PI) * 0.08);
        path.push([s * Math.cos(a) * R, Math.sin(a) * R, zShift + k * k * 0.46]);
      }
      parts.push(clean(sweep(path, (k) => 0.17 * (1 - k) ** 0.75 + 0.008, 5, 0.6)));
      // A barb on the outside of the rib, so its edge isn't a clean curve.
      const a = Math.PI * (0.36 - 0.34 * end);
      const bx = s * Math.cos(a) * reach * 1.03;
      const by = Math.sin(a) * reach * 1.03;
      parts.push(clean(blade([bx, by, zShift + 0.05], [bx * 1.12, by * 1.08, zShift + 0.13], [bx * 1.26, by * 1.02, zShift + 0.28], 0.05, 3, 0.7)));
    }
  };
  pair(-0.28, 1, 0.98);
  return paint(mergeGeometries(parts), (c, x, y) => {
    const low = clamp01((y + 0.9) / 1.6);
    const k = 0.55 + 0.45 * low;
    c.setRGB(0.93 * k, 0.88 * k, 0.77 * k);
  });
}

// The skull is lofted from sections down its length, so it has a real brow, real sockets,
// and a real snout. +z is forward. Roughly 32 m long, teeth to horn roots.
const SK = [
  // z, half width, height above center, depth below, center height
  [-7.5, 3.2, 2.7, 2.4, 0.9], [-5, 5.4, 4.5, 2.7, 1], [-2, 6.7, 5.6, 2.7, 1.2], [1.5, 7.1, 5.5, 2.6, 1.3],
  [4.5, 6.1, 4.3, 2.3, 0.9], [7.5, 4.9, 3.5, 2, 0.5], [11, 4.1, 3, 1.75, 0.3], [15, 3.6, 2.7, 1.5, 0.2],
  [19, 3.5, 2.6, 1.35, 0.1], [22, 3.1, 2.1, 1.15, 0], [24.5, 1.9, 1.2, 0.8, -0.1], [25.6, 0.8, 0.5, 0.45, -0.2],
];
const bell = (v, c, w) => { const d = (v - c) / w; return Math.exp(-d * d); };
function skAt(z) {
  let i = 0;
  while (i < SK.length - 2 && z > SK[i + 1][0]) i++;
  const a = SK[i];
  const b = SK[i + 1];
  const k = smooth((z - a[0]) / (b[0] - a[0]));
  return [lerp(a[1], b[1], k), lerp(a[2], b[2], k), lerp(a[3], b[3], k), lerp(a[4], b[4], k)];
}
// A point on the skull at angle th (0 is out the side, pi/2 the top) and length z.
function skullPoint(th, z) {
  const [w, h, d, cy] = skAt(z);
  const cs = Math.cos(th);
  const sn = Math.sin(th);
  const ac = Math.abs(cs) ** 0.78 * Math.sign(cs);
  const up = sn > 0;
  let x = w * ac;
  let y = up ? h * sn ** 0.92 : -d * (-sn) ** 1.5;
  const side = Math.abs(th - Math.PI / 2) < Math.PI / 2 ? 1 : -1;
  const tOut = side > 0 ? th : Math.PI - th; // 0 at the side, pi/2 on top, mirrored
  let out = 0;
  let lift = 0;
  // Heavy angry brow, sloping down to the snout.
  out += 1.4 * bell(tOut, 0.72, 0.2) * bell(z, 3.4, 2.4);
  lift += 0.8 * bell(tOut, 0.72, 0.2) * bell(z, 3.4, 2.4);
  // The socket under it.
  const socket = bell(tOut, 0.33, 0.21) * bell(z, 6.8, 2.3);
  out -= 2.4 * socket;
  // A window in the side of the skull behind the eye.
  const windowHole = bell(tOut, 0.62, 0.24) * bell(z, -2.6, 2.5);
  out -= 2.6 * windowHole;
  // Cheek arch.
  out += 1.4 * bell(tOut, -0.1, 0.16) * bell(z, 3.5, 3.6);
  // Ridge down the nose and a crest over the top of the head.
  lift += 0.65 * bell(tOut, Math.PI / 2, 0.22) * (bell(z, 13, 7) + 0.7 * bell(z, -1, 4));
  // The nostril.
  const nostril = bell(tOut, 1.12, 0.17) * bell(z, 21.2, 1.25);
  out -= 0.75 * nostril;
  // Upper lip flares over the teeth.
  out += 0.5 * bell(tOut, -0.28, 0.1) * bell(z, 15, 8);
  const l = Math.hypot(x, y) || 1;
  x += (x / l) * out;
  y += (y / l) * out + lift;
  return [x, y + cy, z, socket, windowHole, nostril];
}

function skullGeometry() {
  const parts = [];
  const zs = [];
  for (let z = -7.5; z < 25.7; z += 0.9) zs.push(z);
  zs.push(25.6);
  const sides = 44;
  const rings = zs.map((z) => {
    const ring = [];
    for (let i = 0; i < sides; i++) ring.push(skullPoint((i / sides) * Math.PI * 2, z).slice(0, 3));
    return ring;
  });
  parts.push(paint(clean(loft(rings)), (c, x, y, z) => {
    // Find how far into a hollow this is by how the surface lies against the pure shape.
    const [w, h, d, cy] = skAt(z);
    const th = Math.atan2((y - cy) / (y > cy ? h : d), x / w);
    const p = skullPoint(th < 0 ? th + Math.PI * 2 : th, z);
    const hollow = Math.max(p[3], p[4], p[5]);
    const under = y < cy - 0.2;
    if (hollow > 0.35) c.setRGB(0.05, 0.03, 0.07);
    else if (under) c.setRGB(0.17, 0.15, 0.18); // the roof of the mouth
    else {
      // Bone shaded by hand: dirtier toward the jaw and in the lee of the brow.
      const n = Math.sin(x * 2.1 + z * 1.3) * Math.sin(y * 1.7 - z * 0.9);
      const k = 0.74 + 0.26 * clamp01((y - cy + 1.5) / 6) - hollow * 0.9 + n * 0.05;
      c.setRGB(1 * k, 0.91 * k, 0.74 * k);
    }
  }));

  const bone = 0xf1e8d4;
  const ivory = 0xfaf4e4;
  const dark = 0x1a1720;
  // Ink: cracks and sutures laid just over the surface, thin enough to read as drawn.
  const ink = (points, r = 0.075) => {
    const path = points.map(([th, z]) => {
      const p = skullPoint(th, z);
      const l = Math.hypot(p[0], p[1] - skAt(z)[3]) || 1;
      return [p[0] * (1 + 0.012 / l * 6), p[1] + 0.05, p[2]];
    });
    parts.push(tint(clean(sweep(path, () => r, 3, 1)), dark));
  };
  for (const s of [0, 1]) {
    const m = (th) => (s ? Math.PI - th : th);
    ink([[m(1.38), -6], [m(1.25), -3.5], [m(1.32), -1.5], [m(1.18), 0.5], [m(1.26), 2.4], [m(1.08), 4.2]], 0.09);
    ink([[m(1.05), 9], [m(0.92), 11], [m(1.0), 12.6], [m(0.83), 14.6], [m(0.92), 16.2], [m(0.82), 18.5]]);
    ink([[m(0.42), 9.4], [m(0.28), 11.8], [m(0.38), 13.4], [m(0.2), 15.5], [m(0.3), 18]]);
    ink([[m(1.0), -6.6], [m(0.86), -5.2], [m(0.92), -4.1]]);
    ink([[m(0.1), -1.5], [m(0.02), 0.5], [m(0.1), 1.8], [m(-0.06), 3.5]]);
    // Rows of pits, tiny enough to tell you how big this thing is.
    for (let i = 0; i < 7; i++) {
      const p = skullPoint(m(1.28 - i * 0.015), 8.4 + i * 1.5);
      parts.push(tint(ico(0.12, 0.06, 0.12, p[0], p[1] + 0.03, p[2], 0), dark));
    }
  }
  // Scutes: overlapping plates of thicker bone down the snout, each with an inked lip.
  for (const s of [0, 1]) {
    const m = (th) => (s ? Math.PI - th : th);
    for (let i = 0; i < 8; i++) {
      const z = 9 + i * 1.75;
      for (const [th, w] of [[1.16, 0.62], [0.72, 0.5]]) {
        const p = skullPoint(m(th - i * 0.012), z);
        const cy = skAt(z)[3];
        const nx = p[0] / (Math.hypot(p[0], p[1] - cy) || 1);
        const ny = (p[1] - cy) / (Math.hypot(p[0], p[1] - cy) || 1);
        const g = new THREE.IcosahedronGeometry(1, 0);
        g.scale(w * 0.7, 0.1, 0.95);
        g.rotateZ(Math.atan2(ny, nx) - Math.PI / 2);
        g.translate(p[0] + nx * 0.05, p[1] + ny * 0.05, z);
        parts.push(tint(clean(g), 0xd8c9a8));
      }
    }
    // Thick ink around each socket, like it was drawn on with a brush.
    const rim = [];
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      rim.push([m(0.33 + Math.sin(a) * 0.33), 6.8 + Math.cos(a) * 3.1]);
    }
    ink(rim, 0.13);
    const rim2 = [];
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      rim2.push([m(0.62 + Math.sin(a) * 0.34), -2.6 + Math.cos(a) * 3.1]);
    }
    ink(rim2, 0.12);
    // A dark slash down from the eye, an old scar.
    ink([[m(0.1), 7], [m(-0.02), 9.2], [m(0.04), 11], [m(-0.1), 13]], 0.1);
    ink([[m(1.4), 19.4], [m(1.25), 20.6], [m(1.3), 22.2]]);
  }
  // A lattice of sutures across the crown.
  ink([[1.92, -6.5], [1.7, -4.8], [1.6, -3.4], [1.5, -1.9], [1.44, -0.4], [1.56, 1.2], [1.62, 2.9]], 0.1);

  // Teeth. Long and many, running back past where you'd expect them to stop.
  const toothRow = (s) => {
    for (let i = 0; i < 17; i++) {
      const z = 24 - i * 1.15;
      const [w, , d, cy] = skAt(z);
      const fang = i === 2 || i === 3;
      const len = fang ? 4.4 : 1.2 + bell(i, 8, 5) * 1.5 + (i % 2) * 0.35;
      const r = fang ? 0.5 : 0.24 + bell(i, 9, 6) * 0.14;
      const x = s * (w * 0.93 + 0.35);
      const y = cy - d * 0.42;
      parts.push(tint(clean(blade([x, y + 0.25, z], [x * 1.01, y - len * 0.55, z - 0.1], [x * 0.96, y - len, z - 0.42], r, 4, 0.8)), ivory));
    }
  };
  toothRow(-1);
  toothRow(1);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const x = s * (0.45 + i * 0.75);
      parts.push(tint(clean(blade([x, -0.85, 25.1 - i * 0.3], [x, -1.7, 25.2 - i * 0.3], [x * 0.9, -2.5, 24.9 - i * 0.3], 0.22, 4, 0.8)), ivory));
    }
  }

  // Horns: long, swept, ringed like a ram's along the first third.
  for (const s of [-1, 1]) {
    const path = [];
    for (let i = 0; i <= 13; i++) {
      const k = i / 13;
      path.push([s * (4.2 + 8.4 * k ** 0.8), 4.9 + 8.5 * Math.sin(k * 2.1), -2.2 - 25 * k ** 1.15]);
    }
    parts.push(paint(clean(sweep(path, (k) => (1.65 * (1 - k) ** 0.75 + 0.03) * (k < 0.55 ? 1 + 0.1 * Math.cos(k * 95) : 1), 7, 0.85)), (c, x, y, z) => {
      const k = clamp01(-(z + 2) / 25);
      const v = 0.6 + 0.4 * k;
      c.setRGB(0.93 * v, 0.88 * v, 0.76 * v);
    }));
    // A lesser horn under it, curving down past the jaw.
    parts.push(tint(clean(blade([s * 5.8, 0.6, -3.2], [s * 10.5, 0.4, -9.5], [s * 11.2, -5, -14.5], 0.95, 5, 0.8)), bone));
    // Cheek spikes.
    for (let i = 0; i < 3; i++) {
      const z = 0.5 - i * 2.2;
      const y = 0.5 - i * 0.28;
      parts.push(tint(clean(blade([s * 7, y, z], [s * 8.8, y + 0.15, z - 1.1], [s * 10.4, y - 0.15 - i * 0.3, z - 2.3 - i * 0.2], 0.45 - i * 0.05, 4, 0.7)), bone));
    }
    // Spines rising over the eye.
    parts.push(tint(clean(blade([s * 4.2, 5.7, 3.2], [s * 5.3, 7.4, 2.4], [s * 5.6, 8.7, 0.5], 0.42, 4, 0.7)), bone));
    parts.push(tint(clean(blade([s * 3.1, 6.3, 0.2], [s * 3.8, 8.4, -0.8], [s * 3.9, 9.8, -2.9], 0.36, 4, 0.7)), bone));
    // The nose horn's little sisters.
    parts.push(tint(clean(blade([s * 1.6, 2.7, 20.8], [s * 2, 3.8, 20.1], [s * 2, 4.5, 18.9], 0.24, 4, 0.7)), bone));
  }
  // A crest of blades down the middle of the head, tallest at the back.
  for (let i = 0; i < 7; i++) {
    const z = 3 - i * 1.65;
    const y = 6.1 + bell(i, 2, 2.4) * 0.95 - i * 0.14;
    const tall = 1.6 + i * 0.5;
    parts.push(tint(clean(blade([0, y, z], [0, y + tall * 0.7, z - 0.55], [0, y + tall, z - 1.9], 0.46, 4, 0.34)), bone));
  }
  parts.push(tint(clean(blade([0, 2.9, 22], [0, 3.7, 22.6], [0, 5, 21.9], 0.42, 4, 0.5)), ivory));
  // A hood of long blades fanned out behind the skull, like a collar of old knives.
  for (let i = 0; i < 13; i++) {
    const a = -0.28 + (i / 12) * (Math.PI + 0.56);
    const x = Math.cos(a);
    const y = Math.sin(a);
    const long = 7.5 + bell(i, 6, 3) * 3.4 + ((i % 2) ? 1.7 : 0);
    parts.push(tint(clean(blade([x * 3.6, y * 3.3 + 1.2, -6.2], [x * (4 + long * 0.45), y * (3.6 + long * 0.45) + 1.2, -8.6], [x * (4.2 + long * 0.75), y * (3.8 + long * 0.75) + 1.2, -14.4], 0.48, 4, 0.34)), bone));
  }
  return mergeGeometries(parts);
}

// The lower jaw, built around its own hinge at the origin. Rotating about x opens it.
function jawGeometry() {
  const parts = [];
  const ivory = 0xfaf4e4;
  const beam = (s) => {
    const path = [];
    for (let i = 0; i <= 12; i++) {
      const k = i / 12;
      // Two rami that come together at a heavy chin.
      path.push([s * (5.5 * (1 - k) ** 1.1 + 0.85), -0.25 - 1.3 * Math.sin(k * 2.6) - 0.5 * k, k * 25]);
    }
    parts.push(paint(clean(sweep(path, (k) => 0.98 - k * 0.22 + bell(k, 0.05, 0.08) * 0.5, 6, 0.72)), (c, x, y, z) => {
      const v = 0.72 + 0.26 * clamp01((y + 2) / 2);
      c.setRGB(0.95 * v, 0.9 * v, 0.79 * v);
      if (y > -0.2 && Math.abs(x) < 2.6) c.setRGB(0.2, 0.17, 0.2);
    }));
    // Ink along its length.
    const line = [];
    for (let i = 1; i <= 9; i++) {
      const k = i / 10;
      line.push([s * (5.5 * (1 - k) ** 1.1 + 0.85 + 0.72 * (1 - k * 0.3) + (i % 2) * 0.04), -0.35 - 1.3 * Math.sin(k * 2.6) - 0.5 * k, k * 25]);
    }
    parts.push(tint(clean(sweep(line, () => 0.075, 3, 1)), 0x1a1720));
    // Teeth pointing up.
    for (let i = 0; i < 14; i++) {
      const k = 0.2 + (i / 14) * 0.79;
      const z = k * 25;
      const x = s * (5.5 * (1 - k) ** 1.1 + 0.85 + 0.15);
      const y = -0.25 - 1.3 * Math.sin(k * 2.6) - 0.5 * k + 0.5;
      const fang = i === 11 || i === 12;
      const len = fang ? 3.6 : 1 + (i % 2) * 0.3 + bell(i, 6, 4) * 0.8;
      parts.push(tint(clean(blade([x, y - 0.2, z], [x, y + len * 0.55, z - 0.1], [x * 0.94, y + len, z - 0.38], fang ? 0.44 : 0.24, 4, 0.8)), ivory));
    }
    // A hook at the back corner, and a spur off the chin.
    parts.push(tint(clean(blade([s * 6.3, -0.5, 1.1], [s * 7.4, -1.8, -0.7], [s * 7.7, -4, -2.5], 0.56, 4, 0.7)), 0xe9dfc9));
    parts.push(tint(clean(blade([s * 1.5, -2.2, 21], [s * 2.1, -3.7, 21.3], [s * 2.2, -5.2, 20.4], 0.32, 4, 0.7)), 0xe9dfc9));
  };
  beam(-1);
  beam(1);
  // The floor of the mouth, dark and ribbed.
  const rings = [];
  for (let i = 0; i <= 8; i++) {
    const k = 0.02 + (i / 8) * 0.94;
    const hw = 5.5 * (1 - k) ** 1.1 + 0.85;
    const y = -0.6 - 1.3 * Math.sin(k * 2.6) - 0.5 * k;
    const z = k * 25;
    rings.push([[-hw, y, z], [0, y - 0.55, z], [hw, y, z], [hw, y - 0.3, z], [0, y - 0.85, z], [-hw, y - 0.3, z]]);
  }
  parts.push(tint(clean(loft(rings)), 0x18141c));
  return mergeGeometries(parts);
}

// A shrine rope, tied around the body long ago, with paper hanging from it. Each paper is
// about the size of a person, which is what tells you how big the thing wearing it is.
function ropeGeometry() {
  const parts = [];
  const twist = new THREE.TorusGeometry(1.03, 0.05, 5, 44);
  parts.push(tint(clean(twist), 0xa8352f));
  for (let i = 0; i < 44; i += 2) {
    const a = (i / 44) * Math.PI * 2;
    const k = ico(0.05, 0.05, 0.075, Math.cos(a) * 1.03, Math.sin(a) * 1.03, 0, 0);
    parts.push(tint(k, 0xd9574a));
  }
  // Zigzag paper, hanging straight down from wherever it's tied.
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI * 1.1 + (i / 8) * Math.PI * 1.25 + 0.3;
    const x = Math.cos(a) * 1.04;
    const y = Math.sin(a) * 1.04;
    const pos = [];
    const W = 0.075;
    const S = 0.075;
    for (let j = 0; j < 4; j++) {
      const off = j % 2 ? 0.05 : 0;
      const t = y - j * S;
      const b = t - S;
      const q = [[x - W + off, t, 0.01], [x + W + off, t, 0.01], [x + W + off, b, 0.01], [x - W + off, b, 0.01]];
      pos.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3], ...q[0], ...q[2], ...q[1], ...q[0], ...q[3], ...q[2]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.computeVertexNormals();
    parts.push(tint(g, 0xf6f0e2));
  }
  return mergeGeometries(parts);
}

function plateGeometry() {
  const top = new THREE.CylinderGeometry(2.25, 3.3, 0.9, 6);
  const crown = new THREE.CylinderGeometry(1.2, 2.2, 0.55, 6);
  crown.translate(0, 0.7, 0);
  const parts = [clean(top), clean(crown)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const g = new THREE.ConeGeometry(0.2, 0.9, 4);
    g.translate(Math.sin(a) * 2.9, 0.5, Math.cos(a) * 2.9);
    parts.push(clean(g));
  }
  // It's unlit, so the shape has to be painted in: dark seams, a hot crown.
  return paint(mergeGeometries(parts), (c, x, y, z) => {
    const r = Math.hypot(x, z);
    const a = Math.atan2(x, z);
    const seam = Math.abs(((a / (Math.PI / 3)) % 1 + 1) % 1 - 0.5) < 0.045;
    if (y > 0.75) c.setRGB(1, 1, 1);
    else if (y > 0.5 && r < 2.3) c.setRGB(0.72, 0.72, 0.72);
    else if (y > 0.55) c.setRGB(0.3, 0.3, 0.3);
    else c.setRGB(seam ? 0.12 : 0.5, seam ? 0.12 : 0.5, seam ? 0.12 : 0.5);
  });
}

function collarGeometry() {
  const parts = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x = Math.sin(a);
    const z = Math.cos(a);
    parts.push(clean(blade([x * 2.8, -0.25, z * 2.8], [x * 4.4, 0.35, z * 4.4], [x * 5.6, 0.05 + (i % 2) * 0.5, z * 5.6], 0.42, 4, 0.5)));
  }
  return tint(mergeGeometries(parts), BONE);
}

// A rib that falls from the sky: long, curved, point down.
function fallingRibGeometry() {
  return tint(clean(blade([0, 0, 0], [0.9, 4.5, 0.3], [0, 9, 0], 0.65, 5, 0.6)), BONE);
}

const ROPE_AT = new Set([5, 9, 24, 38, 58, 74, 90]); // half-segments along the body

// ---------- the view ----------
export class EnemyView {
  constructor(view) {
    this.view = view;
    this.scene = view.scene;
    this.level = view.level;
    this.actors = view.drones;
    this.chains = new Map();
    this.bolts = new Map();
    this.spots = [];
    this.broods = [];
    this.paint = new MonsterPaint(view);
    this.q = -1;
    this.markK = 1;
    this.buildPools();
    this.buildCoil();
  }

  // The same rim the climbers get, but held back: these are ink, not glass.
  rim(mat, amount = 0.4) {
    const U = this.view.rimU;
    this.view.rimmed.add(mat);
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uRim = U;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', 'uniform vec3 uRim;\n#include <common>')
        .replace('#include <opaque_fragment>', `outgoingLight+=uRim*${amount.toFixed(2)}*pow(1.-abs(dot(normalize(vViewPosition),normal)),3.);\n#include <opaque_fragment>`);
    };
    return mat;
  }

  buildPools() {
    const scene = this.scene;
    const P = this.paint;
    const paintedMat = () => P.material(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    // A leg bone: unit length along +z, drawn fine. Everything thin is one of these.
    const limb = new THREE.CylinderGeometry(0.62, 1, 1, 4, 1);
    limb.rotateX(Math.PI / 2);
    limb.translate(0, 0, 0.5);
    this.limbs = new Pool(scene, tint(clean(limb), 0xffffff), P.material(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), { scale: 0.3, self: 0.6, edge: 0, rim: 0.4 }), 1600, true);
    this.points = new Pool(scene, new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), 500, true);
    this.crawlerBodies = new Pool(scene, crawlerBodyGeometry(), paintedMat(), 24, true);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.crawlerEyes = new Pool(scene, crawlerEyeGeometry(), eyeMat, 24, true);
    this.centSegs = new Pool(scene, centSegGeometry(), paintedMat(), 90, true);
    this.centHeads = new Pool(scene, centHeadGeometry(), paintedMat(), 10, true);
    this.centEyes = new Pool(scene, centEyeGeometry(), eyeMat, 10, true);
    this.mandibles = new Pool(scene, mandibleGeometry(), paintedMat(), 20, true);
    this.flyerBodies = new Pool(scene, flyerBodyGeometry(), paintedMat(), 10, true);
    this.flyerPlates = new Pool(scene, flyerPlateGeometry(), paintedMat(), 30, true);
    const wingMat = P.material(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }), { scale: 0.2, edge: 1.2 });
    this.wings = new Pool(scene, flyerWingGeometry(), wingMat, 40, true);
    this.cores = new Pool(scene, new THREE.IcosahedronGeometry(1, 1), eyeMat, 16, true);
    this.boltMesh = new Pool(scene, boltGeometry(), eyeMat, 60, true);
    // A thin square where a foot stands.
    const sq = new THREE.RingGeometry(0.72, 1, 4, 1);
    sq.rotateZ(Math.PI / 4);
    this.marks = new Pool(scene, sq, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 220, true);
    // A dark stain under each body, so it sits on the world.
    this.stains = new Pool(scene, flatMarkGeometry(CELL.SPLAT, 1.4), flatMarkMaterial(P.atlas, { opacity: 0.6, cut: 0.2, offset: -1 }), 24, true);
    // Telegraphs: a line to where it's going and a square on where it lands.
    const line = new THREE.CylinderGeometry(1, 1, 1, 4, 1, true);
    line.rotateX(Math.PI / 2);
    line.translate(0, 0, 0.5);
    this.aims = new Pool(scene, line, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, fog: false }), 24, true);
    this.targets = new Pool(scene, flatMarkGeometry(CELL.SQUARE, 1.04), flatMarkMaterial(P.atlas, { opacity: 0.95, cut: 0.2, depthTest: false }), 40, true);
    // Where something lands, in strokes. Scale is the radius it hits, so these stay true.
    this.rainRings = new Pool(scene, flatMarkGeometry(CELL.RING, RING_HALF), flatMarkMaterial(P.atlas, { opacity: 0.95, cut: 0.2, depthTest: false }), 24, true);
    const fill = new THREE.CircleGeometry(1, 28);
    this.rainFills = new Pool(scene, fill, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false, depthTest: false, side: THREE.DoubleSide, toneMapped: false, fog: false }), 24, true);
    this.fallingRibs = new Pool(scene, fallingRibGeometry(), P.material(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), { scale: 0.2, self: 1, edge: 0, bone: 0.72 }), 24, true);
    this.glows = new Glows(scene, 360, this.view.world.U.halo);
    this.strokes = new Marks(scene, P, 1500);
    this.allPools = [this.limbs, this.points, this.crawlerBodies, this.crawlerEyes, this.centSegs, this.centHeads, this.centEyes, this.mandibles, this.flyerBodies, this.flyerPlates, this.wings, this.cores, this.boltMesh, this.marks, this.stains, this.aims, this.targets, this.rainRings, this.rainFills, this.fallingRibs];
  }

  // ---------- server data ----------
  pushState(msg) {
    const seen = this.seen ??= new Set();
    seen.clear();
    const actors = this.actors;
    for (const e of msg.enemies) {
      seen.add(e.id);
      let a = actors.get(e.id);
      if (!a) {
        a = this.makeActor(e);
        actors.set(e.id, a);
      }
      a.data = e;
    }
    for (const [id] of actors) if (!seen.has(id)) actors.delete(id);
  }

  makeActor(e) {
    const h = hashId(e.id);
    const a = {
      group: new THREE.Object3D(), // kept so anything that wants a position still finds one
      data: e, first: true, age: 0, flash: 0, squash: 0, kick: 0, h, phase: (h % 100) / 100, size: 0.92 + ((h >> 4) % 20) / 100,
      up: new THREE.Vector3(0, 1, 0), fwd: new THREE.Vector3(Math.sin(h), 0, Math.cos(h)).normalize(), vel: new THREE.Vector3(), code: 0, spin: 0, spinA: new THREE.Vector3(1, 0, 0),
    };
    if (e.kind === 'crawler') {
      a.legs = [];
      for (const side of [-1, 1]) {
        LEGS.forEach((L, i) => {
          a.legs.push({ side, i, L, foot: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), n: new THREE.Vector3(0, 1, 0), t: 1, dur: 0.1, g: (i + (side > 0 ? 1 : 0)) % 2, lost: false, placed: false, fade: 1, knee: new THREE.Vector3() });
        });
      }
      a.lostAt = [];
    } else if (e.kind === 'flyer' || e.kind === 'drone') {
      a.tails = [];
      const n = e.kind === 'drone' ? 2 : 5;
      for (let i = 0; i < n; i++) {
        const nodes = [];
        for (let j = 0; j < 5; j++) nodes.push(new THREE.Vector3(e.x, e.y - j * 0.4, e.z));
        a.tails.push({ a: (i / n) * Math.PI * 2 + 0.3, nodes });
      }
      a.plates = [true, true, true];
      a.flap = a.phase * 6;
      a.lastAr = e.extra?.ar ?? 0;
    } else if (e.kind === 'centipede') {
      a.bump = 0;
      a.seg = -1;
    }
    return a;
  }

  // ---------- events ----------
  onEvent(ev) {
    const v = this.view;
    const t = ev.type;
    if (t === 'hit') {
      const a = this.actors.get(ev.target);
      if (!a) return;
      a.flash = 0.11;
      a.squash = 1;
      a.kick = ev.hitType === 'slam' ? 1 : ev.hitType === 'launcher' ? 0.9 : 0.6;
      if (a.data.kind === 'centipede') a.bump = ev.hitType === 'launcher' ? 1 : ev.hitType === 'slam' ? 0.8 : 0.45;
      if (a.data.kind === 'crawler') this.chipLegs(a, ev);
      // Armor rings; only what gets through bleeds.
      if (a.data.kind === 'flyer' && (a.data.extra?.ar ?? 0) > 0) {
        v.sprayShards(ev.x, ev.y, ev.z, 6, 11, 0.13, this.paint.hex(ev.y, 'light'), 1.8, 0.3);
      }
    } else if (t === 'death') {
      this.breakApart(ev);
    } else if (t === 'armorBreak') {
      const a = this.actors.get(ev.id);
      v.spark(ev.x, ev.y, ev.z, 0xff2bb0, 6.5, 0.32);
      v.burst(ev.x, ev.y, ev.z, 3, 0xff2bb0, 0.16);
      v.ring(ev.x, ev.y, ev.z, 7, 0xffffff, 0.3);
      if (a) for (let i = 0; i < 3; i++) if (a.plates[i]) this.throwPlate(a, i);
      v.stop(0.1);
      v.glitch = Math.max(v.glitch, 0.55);
      v.kick(0.42);
    } else if (t === 'chainBreak') {
      v.spark(ev.x, ev.y, ev.z, 0xff2bb0, 5, 0.28);
      v.ring(ev.x, ev.y, ev.z, 5, 0xff2bb0, 0.28);
      v.sprayShards(ev.x, ev.y, ev.z, 16, 15, 0.14, 0xff2bb0, 3, 0.45);
      v.stop(0.06);
    } else if (t === 'bolt') {
      this.bolts.set(ev.id, { x: ev.x, y: ev.y, z: ev.z, vx: ev.vx, vy: ev.vy, vz: ev.vz, life: ev.life, r: ev.r, big: ev.big, age: 0 });
      v.spark(ev.x, ev.y, ev.z, 0xff2bb0, ev.big ? 5 : 2.4, 0.18);
    } else if (t === 'boltEnd') {
      this.bolts.delete(ev.id);
      v.spark(ev.x, ev.y, ev.z, 0xff2bb0, ev.big ? 5 : 3, 0.2);
      v.sprayShards(ev.x, ev.y, ev.z, ev.big ? 12 : 7, 11, 0.12, ev.big ? 0xe9dfc9 : 0xff2bb0, ev.big ? 1.6 : 3, 0.35);
      if (ev.big) v.ring(ev.x, ev.y, ev.z, 4.5, 0xff2bb0, 0.24);
    } else if (t === 'coilRain') {
      for (let i = 0; i < ev.spots.length; i += 3) this.spots.push({ x: ev.spots[i], y: ev.spots[i + 1], z: ev.spots[i + 2], r: ev.r, T: ev.T, t: ev.T });
    } else if (t === 'coilRainHit') {
      for (let i = 0; i < ev.spots.length; i += 3) {
        const x = ev.spots[i]; const y = ev.spots[i + 1]; const z = ev.spots[i + 2];
        v.ring(x, y + 0.3, z, 7, 0xffffff, 0.32, true);
        v.spark(x, y + 1, z, 0xfff4e0, 5, 0.22);
        v.sprayShards(x, y + 1, z, 14, 15, 0.26, 0xe9dfc9, 1.2, 0.8);
      }
      v.kick(0.3);
      this.spots.length = 0;
    } else if (t === 'coilBrood') {
      this.broods.push({ x: ev.x, y: ev.y, z: ev.z, tx: ev.tx, ty: ev.ty, tz: ev.tz, T: ev.T, t: 0 });
      v.spark(ev.x, ev.y, ev.z, 0xff2bb0, 10, 0.4);
    } else if (t === 'broodBurst') {
      v.spark(ev.x, ev.y, ev.z, 0xff2bb0, 8, 0.3);
      v.burst(ev.x, ev.y, ev.z, 4.5, 0xff2bb0, 0.16);
      v.ring(ev.x, ev.y, ev.z, 11, 0xffffff, 0.34, true);
      v.sprayShards(ev.x, ev.y, ev.z, 22, 17, 0.2, 0xe9dfc9, 1.4, 0.8);
    } else if (t === 'coilVolley') {
      v.glitch = Math.max(v.glitch, 0.14);
    }
  }

  // Legs come off as it takes damage: you can see how close it is.
  chipLegs(a, ev) {
    const hpK = a.data.hp / a.data.maxHp - (ev.amount ?? 0) / a.data.maxHp;
    const want = hpK < 0.4 ? 3 : hpK < 0.7 ? 1 : 0;
    let lost = a.legs.filter((l) => l.lost).length;
    while (lost < want) {
      const live = a.legs.filter((l) => !l.lost);
      const l = live[Math.floor(Math.random() * live.length)];
      l.lost = true;
      lost += 1;
      this.view.shard(l.knee.x, l.knee.y, l.knee.z, l.side * 7 * a.fwd.z + (Math.random() - 0.5) * 3, 7, -l.side * 7 * a.fwd.x, 0.06, 0.06, 1.05, this.paint.hex(l.knee.y, 'shadow'), 1, 0.9);
    }
  }

  throwPlate(a, i) {
    a.plates[i] = false;
    const p = a.group.position;
    const ang = (i / 3) * Math.PI * 2;
    const ox = Math.cos(ang);
    const oy = Math.sin(ang);
    const col = this.paint.hex(p.y, 'light');
    this.view.shard(p.x + ox, p.y + oy, p.z, ox * 11, oy * 8 + 7, (Math.random() - 0.5) * 9, 0.85, 0.12, 1, col, 1, 1.3);
    this.view.sprayShards(p.x + ox, p.y + oy, p.z, 8, 12, 0.14, col, 1.8, 0.45);
  }

  // Every death is the same idea at a different size: it comes apart into its bones.
  breakApart(ev) {
    const v = this.view;
    const big = ev.slam || ev.hitType === 'launcher' || ev.hitType === 'air';
    const px = (ev.kx ?? 0) * (big ? 12 : 7);
    const pz = (ev.kz ?? 0) * (big ? 12 : 7);
    const { x, y, z, kind } = ev;
    const boneCol = this.paint.hex(y, 'light');
    const inkCol = this.paint.hex(y, 'shadow');
    v.spark(x, y, z, 0xff2bb0, big ? 6 : 4, 0.3);
    v.burst(x, y, z, big ? 3.4 : 2.2, 0xff2bb0, big ? 0.18 : 0.13);
    v.ring(x, y, z, big ? 7 : 3.6, 0xffffff, 0.26);
    if (kind === 'crawler' && ev.hitType === 'fall') {
      // Gone over the edge: it bursts in the air below you, and what's left of it flies up past
      // the lip in pale strokes, so you see it from the floor it fell off.
      for (let i = 0; i < 12; i++) {
        const an = (i / 12) * Math.PI * 2 + Math.random() * 0.4;
        v.shard(x, y, z, Math.sin(an) * 3.5, 11 + Math.random() * 6, Math.cos(an) * 3.5, 0.05, 0.05, 0.5 + Math.random() * 0.4, i % 3 ? boneCol : 0xfff4e0, 1.6, 1.1, 18);
      }
      v.ring(x, y, z, 6, 0xfff4e0, 0.42);
      v.spark(x, y + 0.6, z, 0xff2bb0, 7, 0.4);
      v.puff(x, y, z, 3.5, inkCol, 0.7);
    }
    if (kind === 'crawler') {
      // Its legs fly off whole, then the body cracks.
      for (let i = 0; i < 8; i++) {
        const an = (i / 8) * Math.PI * 2 + Math.random() * 0.4;
        const sx = Math.sin(an);
        const sz = Math.cos(an);
        v.shard(x + sx * 0.8, y, z + sz * 0.8, px + sx * 8, 5 + Math.random() * 7, pz + sz * 8, 0.05, 0.05, 0.9, inkCol, 1, 1.1);
        v.shard(x + sx * 0.4, y + 0.2, z + sz * 0.4, px + sx * 6, 7 + Math.random() * 7, pz + sz * 6, 0.05, 0.05, 0.55, boneCol, 1.5, 1.3);
      }
      v.shard(x, y, z, px * 0.6 + 2, 7, pz * 0.6, 0.34, 0.26, 0.42, inkCol, 1, 1.2);
      v.shard(x, y + 0.2, z, px * 0.6 - 2, 8, pz * 0.6 - 3, 0.38, 0.3, 0.52, inkCol, 1, 1.3);
      for (let i = 0; i < 6; i++) v.shard(x, y + 0.2, z, px * 0.5 + (Math.random() - 0.5) * 11, 5 + Math.random() * 9, pz * 0.5 + (Math.random() - 0.5) * 11, 0.09, 0.05, 0.22, boneCol, 2, 1);
      v.shard(x, y + 0.3, z, px, 10, pz, 0.14, 0.14, 0.14, 0xff2bb0, 4, 0.8);
      v.sprayShards(x, y, z, big ? 14 : 8, 14, 0.1, 0xff2bb0, 3, 0.4, px * 0.5, pz * 0.5);
    } else if (kind === 'centipede') {
      for (let i = 0; i < 4; i++) {
        const s = i % 2 ? 1 : -1;
        v.shard(x + s * 0.3, y + 0.3, z, px + s * 5 + (Math.random() - 0.5) * 4, 6 + Math.random() * 6, pz + (Math.random() - 0.5) * 6, 0.5, 0.05, 0.56, boneCol, 1.2, 1.3);
      }
      for (let i = 0; i < 6; i++) {
        const an = Math.random() * 6.28;
        v.shard(x, y, z, px + Math.sin(an) * 8, 4 + Math.random() * 6, pz + Math.cos(an) * 8, 0.04, 0.04, 0.8, inkCol, 1, 1);
      }
      v.shard(x, y, z, px * 0.5, 6, pz * 0.5, 0.44, 0.22, 0.44, inkCol, 1, 1.2);
      v.sprayShards(x, y, z, 12, 13, 0.12, 0xff2bb0, 3, 0.4);
    } else if (kind === 'flyer') {
      for (const s of [-1, 1]) v.shard(x + s, y, z, px + s * 8, 6, pz, 1.5, 0.05, 0.75, inkCol, 1, 1.3);
      for (let i = 0; i < 6; i++) {
        const an = (i / 6) * 6.28;
        v.shard(x, y, z, px + Math.sin(an) * 9, 3 + Math.cos(an) * 9, pz + Math.sin(an * 2) * 5, 0.05, 0.05, 1.1, boneCol, 1.6, 1.3);
      }
      v.shard(x, y, z, px, 8, pz, 0.28, 0.28, 0.28, 0xff2bb0, 4, 1);
      v.sprayShards(x, y, z, big ? 26 : 18, 17, 0.14, 0xff2bb0, 3, 0.5, px * 0.5, pz * 0.5);
      v.ring(x, y, z, 9, 0xff2bb0, 0.34);
    } else {
      v.breakDrone(x, y, z, ev.kx ?? 0, ev.kz ?? 0, big);
    }
    v.sprayShards(x, y, z, 6, 12, 0.12, 0xfff4e0, 2.4, 0.35, px * 0.4, pz * 0.4);
  }

  // What's left of the neck, behind the head where a film has put it: back along the skull, sagging,
  // and out over the edge. The bones drop from here as they let go.
  neckAt(i, out) {
    const D = this.view.deadHead;
    let bx = D.x - D.lx; let by = D.y - D.ly; let bz = D.z - D.lz;
    const bl = Math.hypot(bx, by, bz) || 1;
    bx /= bl; by /= bl; bz /= bl;
    const r = Math.hypot(D.x, D.z) || 1;
    const d = i * COIL.spacing * COIL.orbit;
    out.x = D.x + bx * d + (D.x / r) * d * d * 0.014;
    out.y = D.y + by * d - d * d * 0.009;
    out.z = D.z + bz * d + (D.z / r) * d * d * 0.014;
    return out;
  }

  // ---------- per frame ----------
  update(dt, t) {
    const v = this.view;
    for (const p of this.allPools) p.begin();
    this.glows.begin();
    this.strokes.begin();
    const q = v.quality ?? 0;
    if (q !== this.q) {
      this.q = q;
      this.paint.setQuality(q);
      this.markK = [1, 0.8, 0.5, 0.3, 0.15][q] ?? 0.15;
    }
    this.paint.setOpen(v.look?.open ?? 0);
    this.chains.clear();
    const camera = v.camera;
    for (const a of this.actors.values()) {
      a.age += v.realDt;
      a.flash = Math.max(0, a.flash - v.realDt);
      a.squash = Math.max(0, a.squash - v.realDt * 7);
      a.kick = Math.max(0, a.kick - v.realDt * 5);
      const e = a.data;
      if (a.first) {
        a.group.position.set(e.x, e.y, e.z);
        a.first = false;
        if (e.kind !== 'centipede' || e.extra?.i === 0) v.spark(e.x, e.y, e.z, 0xff2bb0, 4, 0.3);
      }
      const k = damp(e.kind === 'centipede' ? 18 : 16, dt);
      vA.copy(a.group.position);
      a.group.position.x = lerp(a.group.position.x, e.x, k);
      a.group.position.y = lerp(a.group.position.y, e.y, k);
      a.group.position.z = lerp(a.group.position.z, e.z, k);
      if (dt > 1e-4) {
        vB.copy(a.group.position).sub(vA).divideScalar(dt);
        a.vel.lerp(vB, damp(14, dt));
      }
      if (a.shiver) this.shiverOn(a, v.realDt);
      if (e.kind === 'crawler') this.drawCrawler(a, dt, t, camera);
      else if (e.kind === 'flyer' || e.kind === 'drone') this.drawFlyer(a, dt, t, camera);
      else if (e.kind === 'centipede') {
        let list = this.chains.get(e.extra.c);
        if (!list) { list = []; this.chains.set(e.extra.c, list); }
        list.push(a);
      }
    }
    for (const list of this.chains.values()) this.drawCentipede(list, dt, t, camera);
    for (const a of this.actors.values()) if (a.shook) { a.group.position.sub(a.shook); a.shook = null; }
    this.drawBolts(dt, t);
    this.drawSpots(dt, t);
    this.updateCoil(dt, t);
    for (const p of this.allPools) p.end();
    this.glows.end(camera, v.renderer.domElement.height);
    this.strokes.end();
  }

  // Struck, it shivers while the blow is held: only its drawing moves, never where it is.
  shiverOn(a, real) {
    const s = a.shiver;
    s.t -= real;
    if (s.t <= 0) { a.shiver = null; return; }
    if (!s.along) {
      // Side to side along whatever it's on. On a wall it's drawn pushed out onto the surface
      // (drawCrawler, drawCentipede), and a shake into the wall would only be pushed back out, or
      // show through it. On a floor or under a slab, side to side is already along it.
      s.along = true;
      const u = a.up;
      if (u && !s.y && Math.abs(u.y) < 0.9) {
        const d = s.x * u.x + s.z * u.z;
        let x = s.x - u.x * d; let y = -u.y * d; let z = s.z - u.z * d;
        if (Math.hypot(x, y, z) < 0.35) { x = -u.x * u.y; y = 1 - u.y * u.y; z = -u.z * u.y; } // facing it square: up and down the wall
        const l = Math.hypot(x, y, z) || 1;
        s.x = x / l; s.y = y / l; s.z = z / l;
      }
    }
    const k = s.t / s.max;
    const w = Math.sin(a.age * 95) * s.amp * k * k;
    a.shook = (a.shookV ??= new THREE.Vector3()).set(s.x * w, s.y * w, s.z * w);
    a.group.position.add(a.shook);
  }

  // Where a warning has got to. It comes on fast and goes off slower.
  flareTo(a, want) {
    const f = a.flare ?? 0;
    a.flare = lerp(f, want, damp(want > f ? 26 : 9, this.view.realDt));
    return a.flare;
  }

  // Strokes laid over a body, running along it, so its silhouette is made of marks and not a line.
  // Its frame is r, u, f; hw, hh and hl are the half sizes of what to cover. All from fixed numbers,
  // so nothing is kept or allocated, and a mark stays on its part of the body.
  bodyMarks(a, n, cx, cy, cz, rx, ry, rz, ux, uy, uz, fx, fy, fz, hw, hh, hl, oz, len, wide, flare, t) {
    const N = Math.round(n * this.markK);
    for (let i = 0; i < N; i++) {
      const ang = i * 2.399 + a.phase * 6.28;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const z = oz + ((i + 0.5) / N - 0.5) * 2 * hl;
      const sway = Math.sin(t * 1.7 + i * 1.3 + a.phase * 9) * 0.1;
      const x = ca * hw;
      const y = sa * hh;
      const dr = ca * 0.34 + sway;
      const du = sa * 0.34;
      this.strokes.add(
        cx + rx * x + ux * y + fx * z, cy + ry * x + uy * y + fy * z, cz + rz * x + uz * y + fz * z,
        -fx + rx * dr + ux * du, -fy + ry * dr + uy * du, -fz + rz * dr + uz * du,
        len, wide, 0.3 + (sa * 0.5 + 0.5) * 0.45, flare, i % 3 === 0 ? MARK.LONG : MARK.DAB, 1,
      );
    }
  }

  // Paint coming off it into the air, thinning as it goes. The clock says where each one is.
  wisps(a, n, cx, cy, cz, spread, up, len, wide, tone, flare, t) {
    const N = Math.round(n * this.markK);
    const vel = a.vel;
    for (let i = 0; i < N; i++) {
      const rate = 0.34 + ((i * 7 + a.h) % 5) * 0.05;
      const k = (t * rate + i * 0.37 + a.phase) % 1;
      const ang = i * 2.399 + a.phase * 6.28;
      const dx = Math.cos(ang + k * 1.4) * 0.3 - vel.x * 0.09;
      const dy = up - vel.y * 0.09;
      const dz = Math.sin(ang + k * 1.4) * 0.3 - vel.z * 0.09;
      const K = k * 1.5;
      this.strokes.add(cx + Math.cos(ang) * spread + dx * K, cy + Math.sin(ang * 1.7) * spread * 0.5 + dy * K, cz + Math.sin(ang) * spread + dz * K, dx, dy, dz, len * (0.7 + k * 0.7), wide * (1 - k * 0.5), tone, flare, MARK.WISP, 1 - k);
    }
  }

  // A fine bone from a to b. Thicker with distance, so it never falls under a pixel.
  limb(a, b, r, cr, cg, cb, camera) {
    const dx = b.x - a.x; const dy = b.y - a.y; const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    const zx = dx / len; const zy = dy / len; const zz = dz / len;
    // Any perpendicular will do on something this thin.
    let xx; let xy; let xz;
    if (Math.abs(zy) < 0.9) { xx = zz; xy = 0; xz = -zx; }
    else { xx = 0; xy = -zz; xz = zy; }
    const xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
    const dc = Math.hypot(a.x - camera.position.x, a.y - camera.position.y, a.z - camera.position.z);
    const R = r * Math.max(1, dc * 0.045);
    this.limbs.put(xx * R, xy * R, xz * R, yx * R, yy * R, yz * R, dx, dy, dz, a.x, a.y, a.z, cr, cg, cb);
  }

  point(p, s, r, g, b) {
    this.points.put(s, 0, 0, 0, s, 0, 0, 0, s, p.x, p.y, p.z, r, g, b);
  }

  // Basis from a forward and an up, with scale.
  body(pool, pos, fwd, up, sx, sy, sz, r = 1, g = 1, b = 1) {
    vR.crossVectors(up, fwd).normalize();
    vH.crossVectors(fwd, vR).normalize();
    pool.put(vR.x * sx, vR.y * sx, vR.z * sx, vH.x * sy, vH.y * sy, vH.z * sy, fwd.x * sz, fwd.y * sz, fwd.z * sz, pos.x, pos.y, pos.z, r, g, b);
  }

  mark(p, n, s, a, r, g, b) {
    let xx; let xy; let xz;
    if (Math.abs(n.y) < 0.9) { xx = n.z; xy = 0; xz = -n.x; }
    else { xx = 1; xy = 0; xz = 0; }
    const xl = Math.hypot(xx, xy, xz) || 1;
    xx = xx / xl * s; xy = xy / xl * s; xz = xz / xl * s;
    const yx = (n.y * xz - n.z * xy);
    const yy = (n.z * xx - n.x * xz);
    const yz = (n.x * xy - n.y * xx);
    this.marks.put(xx, xy, xz, yx, yy, yz, n.x, n.y, n.z, p.x + n.x * 0.03, p.y + n.y * 0.03, p.z + n.z * 0.03, r * a, g * a, b * a);
  }

  // Where a foot should land: on a wall if one is in the way, on the surface under it if
  // there is one, otherwise dangling.
  placeFoot(leg, hx, hy, hz, ox, oy, oz, code, out) {
    const N = NORMALS[code];
    const level = this.level;
    const reach = Math.hypot(ox, oy, oz);
    // A wall in the way of this leg, along whichever axis it mostly points.
    const ax = Math.abs(ox) >= Math.abs(oy) && Math.abs(ox) >= Math.abs(oz) ? 0 : Math.abs(oy) >= Math.abs(oz) ? 1 : 2;
    const sg = (ax === 0 ? ox : ax === 1 ? oy : oz) > 0 ? 1 : -1;
    if (N[ax] === 0) {
      const w = probeAxis(level, hx, hy, hz, ax, sg, Math.abs(ax === 0 ? ox : ax === 1 ? oy : oz) + 0.25);
      if (w >= 0) {
        const k = w / Math.max(0.01, Math.abs(ax === 0 ? ox : ax === 1 ? oy : oz));
        out.set(hx + ox * k, hy + oy * k, hz + oz * k);
        if (ax === 0) out.x = hx + sg * w;
        else if (ax === 1) out.y = hy + sg * w;
        else out.z = hz + sg * w;
        leg.n.set(ax === 0 ? -sg : 0, ax === 1 ? -sg : 0, ax === 2 ? -sg : 0);
        return true;
      }
    }
    // Otherwise straight down from where the foot wants to be.
    const nAx = N[0] ? 0 : N[1] ? 1 : 2;
    const nS = N[nAx] > 0 ? -1 : 1;
    for (let f = 1; f >= 0.5; f -= 0.25) {
      const px = hx + ox * f + N[0] * 0.5;
      const py = hy + oy * f + N[1] * 0.5;
      const pz = hz + oz * f + N[2] * 0.5;
      const d = probeAxis(level, px, py, pz, nAx, nS, 2.4);
      if (d >= 0) {
        out.set(px, py, pz);
        if (nAx === 0) out.x += nS * d;
        else if (nAx === 1) out.y += nS * d;
        else out.z += nS * d;
        leg.n.set(N[0], N[1], N[2]);
        return true;
      }
    }
    out.set(hx + ox, hy + oy, hz + oz);
    out.x -= N[0] * 0.45; out.y -= N[1] * 0.45; out.z -= N[2] * 0.45;
    leg.n.set(N[0], N[1], N[2]);
    return reach < 0;
  }

  drawCrawler(a, dt, t, camera) {
    const e = a.data;
    const v = this.view;
    const pos = a.group.position;
    const st = e.state;
    const code = e.extra?.n ?? -1;
    const air = code < 0;
    const s = a.size * Math.min(1, a.age / 0.25 + 0.2);
    // The wind-up: it shudders while it's still tracking you, then goes dead still when it locks.
    a.windT = st === 'wind' ? (a.windT ?? 0) + v.realDt : 0;
    const locked = st === 'wind' && a.windT >= CONFIG.crawler.windup - CONFIG.crawler.aimLock;
    // Dimmed while the cloak's white-gold glint shows (combat.js sets glintK): one warning at a time.
    const flare = this.flareTo(a, st === 'wind' ? (locked ? 1 - 0.7 * (a.glintK ?? 0) : 0.62) : st === 'pounce' ? 0.45 : 0);
    a.threat = lerp(a.threat ?? 0, st === 'wind' ? 1 : 0, damp(st === 'wind' ? 22 : 12, v.realDt));
    // Going down for good it goes pale, the way a hit flashes but held: against a dark eave or wall
    // it's the one light shape, all the way down. A blow's flash is tinted toward the sibling who
    // struck (+1 Rook, -1 Kite); the pale is its own bone-white, so it's sent as 2 and up
    // (monster-paint.js), never as either sibling's.
    const hitK = a.flash > 0 ? (a.flashWho ?? 1) : (a.doom ?? 0) > 0.01 ? PALE + a.doom * 0.6 : 0;
    const pal = this.paint.at(pos.y);
    const lr = pal.light[0]; const lg = pal.light[1]; const lb = pal.light[2];
    const fr = pal.fleck[0]; const fg = pal.fleck[1]; const fb = pal.fleck[2];
    const sr = pal.shadow[0]; const sg = pal.shadow[1]; const sb = pal.shadow[2];
    if (!air) {
      a.code = code;
      const N = NORMALS[code];
      vA.set(N[0], N[1], N[2]);
      // On a roof's tiles its back follows their slope; going over an edge it turns as it goes.
      if (code === 0 && this.slope(pos, vB)) vA.copy(vB);
      else if (nearestSurface(this.level, pos.x, pos.y, pos.z, 0.9) && SN.x * N[0] + SN.y * N[1] + SN.z * N[2] > 0.3) vA.set(SN.x, SN.y, SN.z);
      a.up.lerp(vA, damp(11, dt)).normalize();
    }
    // Knocked off its floor and on the way down: it's finished, and it shows.
    const doomed = air && e.extra?.f === 1;
    a.doom = lerp(a.doom ?? 0, doomed ? 1 : 0, damp(doomed ? 10 : 4, dt));
    // Facing: at what it's about to jump on, otherwise the way it's going.
    const aim = e.extra?.a;
    vC.copy(a.vel);
    if (aim) vC.set(aim[0] - pos.x, aim[1] - pos.y, aim[2] - pos.z);
    vC.addScaledVector(a.up, -vC.dot(a.up));
    if (vC.lengthSq() > (aim ? 0.01 : 0.5)) {
      vC.normalize();
      a.fwd.lerp(vC, damp(aim ? 12 : 9, dt));
    }
    a.fwd.addScaledVector(a.up, -a.fwd.dot(a.up));
    if (a.fwd.lengthSq() < 1e-4) a.fwd.set(a.up.y, -a.up.x, 0.01);
    a.fwd.normalize();
    const speed = a.vel.length();

    // Body pose. It crouches to jump, rears when hit, tumbles when launched.
    let drop = 0;
    let pitch = 0;
    let rearUp = 0;
    if (st === 'wind') { drop = locked ? 0.32 : 0.26 + Math.sin(realTime() * 34) * 0.02; pitch = -0.32; rearUp = 0.05; }
    else if (st === 'stagger') { drop = 0.1; pitch = 0.5 * a.squash; }
    else if (st === 'rest') { drop = 0.16; }
    else if (st === 'stalk') { pitch = Math.sin(t * 7 + a.phase * 6) * 0.03; }
    pitch += a.kick * 0.7;
    vR.crossVectors(a.up, a.fwd).normalize();
    vD.copy(a.fwd).multiplyScalar(Math.cos(pitch)).addScaledVector(a.up, Math.sin(pitch));
    vE.copy(a.up).multiplyScalar(Math.cos(pitch)).addScaledVector(a.fwd, -Math.sin(pitch));
    if (air) {
      // Launched: it spins. In flight it noses along its arc.
      if (st === 'launched' || doomed) {
        // Launched it spins; going down for good it turns over slowly, belly to the sky.
        a.spin += dt * (doomed && st !== 'launched' ? 4.5 : 9);
        a.spinA.set(Math.cos(a.h), 0, Math.sin(a.h));
        vD.applyAxisAngle(a.spinA, a.spin);
        vE.applyAxisAngle(a.spinA, a.spin);
      } else {
        vF.copy(a.vel);
        if (vF.lengthSq() > 2) {
          vF.normalize();
          vD.lerp(vF, 0.6).normalize();
          vE.addScaledVector(vD, -vE.dot(vD)).normalize();
        }
      }
    } else a.spin = 0;
    vG.copy(pos).addScaledVector(a.up, -drop * s + rearUp);
    const center = vG;
    if (st === 'wind' && !locked) center.addScaledVector(vR, Math.sin(realTime() * 46) * 0.045);
    const sq = a.squash * 0.28;
    const bs = s * 0.84;
    this.body(this.crawlerBodies, center, vD, vE, bs * (1 + sq), bs * (1 - sq), bs * (1 + sq * 0.5), 1, flare, hitK);
    // Copy the body's frame out before the eyes borrow the scratch vectors.
    const rx = vR.x; const ry = vR.y; const rz = vR.z;
    const ux = vH.x; const uy = vH.y; const uz = vH.z;
    const fx = vD.x; const fy = vD.y; const fz = vD.z;
    const cx = center.x; const cy = center.y; const cz = center.z;
    // At rest its eyes are a fleck of the level's bright paint, no more than that.
    const hotK = 5.4 + (locked ? 1.6 : Math.sin(realTime() * 30) * 1.2);
    // Its eyes go pale with it: bone-white, not out.
    const pale = a.doom ?? 0;
    const er = lerp(lerp(fr * 0.8, HOT[0] * hotK, flare), 2.6, pale); const eg = lerp(lerp(fg * 0.8, HOT[1] * hotK, flare), 2.49, pale); const eb = lerp(lerp(fb * 0.8, HOT[2] * hotK, flare), 2.28, pale);
    if (doomed) {
      // Over the lip: a pale ring where it went, so the eye goes there before it's gone.
      if (!a.wentOver) {
        a.wentOver = true;
        v.ring(cx, cy, cz, 2.1, 0xfff4e0, 0.38, false);
        v.spark(cx, cy, cz, 0xfff4e0, 1.6, 0.16);
      }
      // And a trail of pale strokes behind it, long enough to read the whole way down.
      a.trailT = (a.trailT ?? 0) - v.realDt;
      if (a.trailT <= 0) {
        a.trailT = 0.03;
        a.trailN = (a.trailN ?? 0) + 1;
        v.shard(cx + (Math.random() - 0.5) * 0.3, cy + 0.3, cz + (Math.random() - 0.5) * 0.3, 0, 1.2, 0, 0.1, 0.1, 0.62, a.trailN % 2 ? 0xfff4e0 : this.paint.hex(cy, 'light'), 1.7, 0.8, 0.6);
      }
    } else a.wentOver = false;
    const es = bs * (1 + flare * 0.16);
    this.crawlerEyes.put(rx * es, ry * es, rz * es, ux * es, uy * es, uz * es, fx * es, fy * es, fz * es, cx, cy, cz, er, eg, eb);
    if (flare > 0.04) this.glows.add(cx + fx * 0.5 * s + ux * 0.1, cy + fy * 0.5 * s + uy * 0.1, cz + fz * 0.5 * s + uz * 0.1, (locked ? 3.6 : 2.6) * flare, HOT[0] * flare, HOT[1] * flare, HOT[2] * flare);
    this.bodyMarks(a, 12, cx, cy + uy * 0.1 * s, cz, rx, ry, rz, ux, uy, uz, fx, fy, fz, 0.3 * s, 0.26 * s, 0.55 * s, -0.25 * s, 0.17 * s, 0.05 * s, flare, t);
    this.wisps(a, 4, cx - fx * 0.5 * s, cy - fy * 0.5 * s + uy * 0.2, cz - fz * 0.5 * s, 0.22 * s, 0.55, 0.26, 0.055, 0.45, flare * 0.6, t);
    // The stain under it.
    if (!air) {
      const N = NORMALS[a.code];
      const S = 0.85 * s;
      let xx; let xz; let xy;
      if (Math.abs(N[1]) < 0.9) { xx = N[2]; xy = 0; xz = -N[0]; } else { xx = 1; xy = 0; xz = 0; }
      const yx = N[1] * xz - N[2] * xy;
      const yy = N[2] * xx - N[0] * xz;
      const yz = N[0] * xy - N[1] * xx;
      this.stains.put(xx * S, xy * S, xz * S, yx * S, yy * S, yz * S, N[0], N[1], N[2], pos.x - N[0] * 0.52, pos.y - N[1] * 0.52, pos.z - N[2] * 0.52, sr, sg, sb);
    }

    // Legs. Each foot stays where it is until it's too far from where it belongs, then steps.
    const moving = speed > 0.3;
    const stepLen = 0.62 + Math.min(0.5, speed * 0.05);
    let stepA = 0;
    let stepB = 0;
    for (const l of a.legs) if (l.t < 1) { if (l.g) stepB += 1; else stepA += 1; }
    for (const l of a.legs) {
      if (l.lost) continue;
      const L = l.L;
      // The hip, in the body's frame.
      const hx = cx + rx * l.side * L.hx * s + fx * L.hz * s + ux * 0.02;
      const hy = cy + ry * l.side * L.hx * s + fy * L.hz * s + uy * 0.02;
      const hz = cz + rz * l.side * L.hx * s + fz * L.hz * s + uz * 0.02;
      vA.set(hx, hy, hz);
      const sinA = Math.sin(L.fa);
      const cosA = Math.cos(L.fa);
      // Where this foot wants to be, out from the hip, with a look ahead along the way it's moving.
      const reach = REACH * s * (st === 'wind' ? 1.08 : 1);
      let ox = (rx * l.side * sinA + fx * cosA) * reach;
      let oy = (ry * l.side * sinA + fy * cosA) * reach;
      let oz = (rz * l.side * sinA + fz * cosA) * reach;
      if (air) {
        // No ground: legs tuck in flight, reach forward to land, and flail when launched.
        const wave = Math.sin(t * 19 + l.i * 1.7 + (l.side > 0 ? 1 : 0)) * 0.3;
        const pounce = st === 'pounce';
        const fore = l.i < 2 ? (pounce ? 0.75 : 0.25) : -0.55;
        const k = st === 'launched' ? 0.7 : 0.82;
        ox = ox * k + fx * fore + ux * (st === 'launched' ? wave * 2 : -0.45 + wave * 0.3);
        oy = oy * k + fy * fore + uy * (st === 'launched' ? wave * 2 : -0.45 + wave * 0.3);
        oz = oz * k + fz * fore + uz * (st === 'launched' ? wave * 2 : -0.45 + wave * 0.3);
        if (a.doom > 0.01) {
          // The death curl: every leg folds in over its back, twitching.
          const curl = a.doom;
          const tw = Math.sin(realTime() * 31 + l.i * 2 + l.side) * 0.08;
          ox = lerp(ox, (rx * l.side * 0.35 + ux * (0.55 + tw)) * s, curl);
          oy = lerp(oy, (ry * l.side * 0.35 + uy * (0.55 + tw)) * s, curl);
          oz = lerp(oz, (rz * l.side * 0.35 + uz * (0.55 + tw)) * s, curl);
        }
        vB.set(hx + ox, hy + oy, hz + oz);
        l.foot.lerp(vB, damp(16, dt));
        l.placed = false;
        l.t = 1;
        l.n.copy(vE);
        l.fade = 0;
      } else {
        const lead = Math.min(0.62, 0.14 + speed * 0.045);
        vB.set(hx + ox + a.vel.x * lead * 0.32, hy + oy + a.vel.y * lead * 0.32, hz + oz + a.vel.z * lead * 0.32);
        const home = vB;
        if (l.t >= 1) {
          const off = l.foot.distanceTo(home);
          // Near a jump or just landed, every foot gets moved at once.
          const turn = (l.g ? stepA === 0 : stepB === 0) || off > stepLen * 1.8;
          if (!l.placed || (off > stepLen && turn && moving) || off > stepLen * 2.6 || (off > 0.25 && !moving && a.settle)) {
            const ok = this.placeFoot(l, hx, hy, hz, home.x - hx, home.y - hy, home.z - hz, a.code, l.to);
            l.from.copy(l.foot);
            if (!l.placed) l.from.lerpVectors(vA, l.to, 0.5);
            l.t = 0;
            l.dur = !l.placed ? 0.06 + Math.random() * 0.07 : Math.max(0.07, Math.min(0.17, 0.9 / (speed + 5)));
            l.placed = true;
            l.on = ok;
            if (l.g) stepB += 1; else stepA += 1;
          }
        }
        if (l.t < 1) {
          l.t = Math.min(1, l.t + v.realDt / l.dur);
          const k = smooth(l.t);
          l.foot.lerpVectors(l.from, l.to, k);
          const lift = Math.sin(l.t * Math.PI) * Math.min(0.5, 0.2 + l.from.distanceTo(l.to) * 0.3);
          l.foot.addScaledVector(a.up, lift);
          l.fade = lerp(l.fade, 0, 0.5);
        } else {
          l.fade = Math.min(1, l.fade + v.realDt * 6);
        }
      }

      // Two bones to a point just over the foot, then a short last one straight down to it.
      const foot = l.foot;
      vC.copy(foot).addScaledVector(l.n, TARSUS * s).addScaledVector(a.up, TARSUS * 0.1 * s);
      // Its front pair come up off the ground to strike. That's the tell, from any distance.
      const raised = l.i === 0 && !air ? a.threat : 0;
      if (raised > 0.01) {
        const shiver = locked ? 0 : Math.sin(realTime() * 40 + l.side) * 0.05;
        vH.set(hx + rx * l.side * (0.5 * s + shiver) + fx * 0.75 * s + ux * 1.2 * s, hy + ry * l.side * (0.5 * s + shiver) + fy * 0.75 * s + uy * 1.2 * s, hz + rz * l.side * (0.5 * s + shiver) + fz * 0.75 * s + uz * 1.2 * s);
        vC.lerp(vH, raised);
      }
      let dd = vC.distanceTo(vA);
      const L1 = FEMUR * s;
      const L2 = TIBIA * s;
      const maxD = (L1 + L2) * 0.995;
      if (dd > maxD) { vC.lerpVectors(vA, vC, maxD / dd); dd = maxD; }
      const along = (L1 * L1 - L2 * L2 + dd * dd) / (2 * Math.max(dd, 1e-3));
      const h = Math.sqrt(Math.max(0, L1 * L1 - along * along));
      vF.copy(vC).sub(vA).divideScalar(Math.max(dd, 1e-3));
      // The knee rises above the body: that's what makes it a spider's leg.
      vK.set(ux, uy, uz).addScaledVector(vF, -(ux * vF.x + uy * vF.y + uz * vF.z));
      if (vK.lengthSq() < 1e-4) vK.set(rx, ry, rz);
      vK.normalize();
      l.knee.copy(vA).addScaledVector(vF, along).addScaledVector(vK, h);
      // Ink, with a little bone at the tip.
      const legHot = l.i === 0 ? flare : flare * 0.55;
      this.limb(vA, l.knee, 0.042 * s, 0.05, legHot, hitK, camera);
      this.limb(l.knee, vC, 0.03 * s, 0.05, legHot, hitK, camera);
      if (raised > 0.01) {
        vH.copy(vC).addScaledVector(a.fwd, TARSUS * s * 0.8).addScaledVector(a.up, TARSUS * s * 0.3);
        vH.lerpVectors(foot, vH, raised);
        this.limb(vC, vH, 0.017 * s, 0.86, legHot, hitK, camera);
      } else this.limb(vC, foot, 0.017 * s, 0.86, legHot, hitK, camera);
      const kneeK = 1 + flashOf(hitK) * 2;
      this.point(l.knee, 0.05 * s, lerp(lr, HOT[0] * 3, legHot) * kneeK, lerp(lg, HOT[1] * 3, legHot) * kneeK, lerp(lb, HOT[2] * 3, legHot) * kneeK);
      this.point(vC, 0.028 * s, lr, lg, lb);
      if (l.fade > 0.05 && !air && l.on !== false && raised < 0.1) this.mark(foot, l.n, 0.16 * s, l.fade, lr, lg, lb);
    }
    a.settle = !moving;
    // Telegraph: a burning line and a square on the spot.
    if (st === 'wind' && aim) this.telegraph(pos, aim, 1.25, 0.018);
  }

  // A burning line from a body to a spot, and a square marking the spot.
  telegraph(from, aim, size, w) {
    const dx = aim[0] - from.x; const dy = aim[1] - from.y; const dz = aim[2] - from.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const zx = dx / len; const zy = dy / len; const zz = dz / len;
    let xx; let xy; let xz;
    if (Math.abs(zy) < 0.9) { xx = zz; xy = 0; xz = -zx; } else { xx = 0; xy = -zz; xz = zy; }
    const xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
    const K = 1.5;
    this.aims.put(xx * w, xy * w, xz * w, yx * w, yy * w, yz * w, dx, dy, dz, from.x, from.y, from.z, HOT[0] * K, HOT[1] * K, HOT[2] * K);
    const pulse = 1 + Math.sin(realTime() * 22) * 0.12;
    const S = size * pulse;
    this.targets.put(S, 0, 0, 0, 0, -S, 0, S, 0, aim[0], aim[1] - 0.7, aim[2], HOT[0] * 1.5, HOT[1] * 1.5, HOT[2] * 1.5);
  }

  // The body follows a smooth line through the points the server sends, pushed out onto whatever
  // it's crawling on: round an edge it bends over the corner, never through it, and its back turns
  // with the surface. Each foot is planted: it stays where it was put until its hip has gone past,
  // then steps, the steps running back down the body in a wave. Between surges it holds dead still
  // and only its head and feelers move.
  drawCentipede(list, dt, t, camera) {
    list.sort((p, q) => p.data.extra.i - q.data.extra.i);
    const v = this.view;
    const headA = list[0];
    const n = list.length;
    const level = this.level;
    // Distance traveled, so the legs are tied to the ground and not to the clock.
    headA.dist = (headA.dist ?? headA.phase * 10) + headA.vel.length() * dt;
    for (const a of list) {
      const code = a.data.extra.n;
      if (code >= 0) {
        const N = NORMALS[code];
        vA.set(N[0], N[1], N[2]);
        a.up.lerp(vA, damp(9, dt)).normalize();
      }
      a.bump = Math.max(0, (a.bump ?? 0) - v.realDt * 3.5);
    }
    const st = headA.data.state;
    const rear = st === 'rear' ? 1 : 0;
    headA.rear = lerp(headA.rear ?? 0, rear, damp(rear ? 7 : 9, dt));
    headA.bite = lerp(headA.bite ?? 0, st === 'bite' ? 1 : 0, damp(16, dt));
    // Rearing is the tell. The mandibles chatter while it tracks you and stop dead when it locks.
    headA.windT = st === 'rear' ? (headA.windT ?? 0) + v.realDt : 0;
    const locked = st === 'rear' && headA.windT >= CONFIG.centipede.rear - CONFIG.centipede.aimLock;
    const flare = this.flareTo(headA, st === 'rear' ? (locked ? 0.72 : 0.5) : st === 'bite' ? 0.45 : 0);
    const pal = this.paint.at(headA.group.position.y);
    const lr = pal.light[0]; const lg = pal.light[1]; const lb = pal.light[2];
    const er0 = pal.fleck[0] * 0.8; const eg0 = pal.fleck[1] * 0.8; const eb0 = pal.fleck[2] * 0.8;
    const SEG = 3;
    const total = Math.max(1, (n - 1) * SEG + 1);
    const SP = (CONFIG.centipede.spacing / SEG);
    const prev = this.prevSeg ??= new THREE.Vector3();
    headA.still = lerp(headA.still ?? 0, headA.data.extra?.s && st === 'crawl' ? 1 : 0, damp(headA.data.extra?.s ? 16 : 7, dt));
    const speed = headA.vel.length();
    const clock = clockOf(headA.data); // the server runs the whole of it on its head's clock
    // The whole of it in the air: legs go loose. Otherwise each one is a foot on something.
    const flying = list.every((a) => a.data.extra.n === -1);
    if (!headA.legs || headA.legs.length !== total * 2) {
      headA.legs = [];
      for (let i = 0; i < total * 2; i++) headA.legs.push({ foot: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), t: 1, dur: 0.1, placed: false });
    }
    for (let j = 0; j < total; j++) {
      const u = j / SEG;
      const k = Math.min(n - 2, Math.floor(u));
      const f = n > 1 ? u - k : 0;
      const a1 = list[Math.max(0, k)];
      const a2 = list[Math.min(n - 1, k + 1)];
      const a0 = list[Math.max(0, k - 1)];
      const a3 = list[Math.min(n - 1, k + 2)];
      const p0 = a0.group.position; const p1 = a1.group.position; const p2 = a2.group.position; const p3 = a3.group.position;
      // Catmull-Rom through the link points.
      const f2 = f * f; const f3 = f2 * f;
      const cr = (a, b, c, d) => 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f2 + (3 * b - a - 3 * c + d) * f3);
      vA.set(cr(p0.x, p1.x, p2.x, p3.x), cr(p0.y, p1.y, p2.y, p3.y), cr(p0.z, p1.z, p2.z, p3.z));
      vE.copy(a1.up).lerp(a2.up, f).normalize();
      // Onto what it's crawling on: its back turns with the surface, and round an edge the line
      // between two links is pushed out over the corner instead of through it.
      if (!flying && nearestSurface(level, vA.x, vA.y, vA.z, 1.25)) {
        vC.set(SN.x, SN.y, SN.z);
        vE.lerp(vC, clamp01((1.25 - SN.d) / 0.7)).normalize();
        if (SN.d < CENT_BODY) vA.addScaledVector(vC, CENT_BODY - SN.d);
      }
      // It lifts its front third to strike, and a blow kicks the spot that took it. Held still, it
      // breathes: the plates rise and settle a little, front to back.
      const front = Math.max(0, 1 - j / 7);
      const rise = headA.rear * front * front * 1.55 - headA.bite * front * 0.15 + headA.still * Math.sin(t * 5.5 - j * 0.55) * 0.035;
      vA.addScaledVector(vE, rise + Math.sin(f * Math.PI + (a1.bump - a2.bump)) * lerp(a1.bump, a2.bump, f) * 0.7);
      // Rearing under an eave, or a blow against a wall: nothing of it goes into anything.
      if (!flying) pushClear(level, vA, 0.34);
      // The tangent, from the point ahead along the line.
      if (j === 0) {
        vF.copy(p1).sub(p2);
        if (n === 1 || vF.lengthSq() < 1e-3) vF.copy(headA.fwd);
        // A rearing head looks at what it's about to bite.
        const aim = headA.data.extra?.a;
        if (aim && headA.rear > 0.2) { vC.set(aim[0] - vA.x, aim[1] - vA.y, aim[2] - vA.z).normalize(); vF.lerp(vC, headA.rear * 0.8); }
        // Held still between surges, its head swings slowly side to side, tasting the air.
        if (headA.still > 0.01) {
          vF.normalize();
          vF.applyAxisAngle(vE, (Math.sin(t * 2.3 + headA.phase * 9) * 0.38 + Math.sin(t * 7.1) * 0.06) * headA.still);
        }
      } else {
        vF.copy(prev).sub(vA);
        if (vF.lengthSq() < 1e-4) vF.copy(headA.fwd);
      }
      vF.normalize();
      if (j === 0) headA.fwd.copy(vF);
      prev.copy(vA);
      // Tapering to a thin tail.
      const tailK = j / Math.max(1, total - 1);
      const W = 1.3 * (n === 1 ? 1 : 1.08 - tailK * tailK * 0.5);
      const hitK = a1.flash > 0 ? (a1.flashWho ?? 1) : a2.flash > 0 ? (a2.flashWho ?? 1) : 0;
      // The warning starts at the head and runs a third of the way down.
      const segHot = flare * clamp01(1.15 - j / 8);
      const lift = 0.5;
      if (j === 0) {
        const hs = 1.5;
        this.body(this.centHeads, vA, vF, vE, hs, hs, hs, 1, flare, hitK);
        const rx = vR.x; const ry = vR.y; const rz = vR.z;
        const ux = vH.x; const uy = vH.y; const uz = vH.z;
        const fx = vF.x; const fy = vF.y; const fz = vF.z;
        const K = locked ? 7 : 5.6;
        this.centEyes.put(rx * hs, ry * hs, rz * hs, ux * hs, uy * hs, uz * hs, fx * hs, fy * hs, fz * hs, vA.x, vA.y, vA.z, lerp(er0, HOT[0] * K, flare), lerp(eg0, HOT[1] * K, flare), lerp(eb0, HOT[2] * K, flare));
        if (flare > 0.04) this.glows.add(vA.x + fx * 0.75, vA.y + fy * 0.75 + 0.2, vA.z + fz * 0.75, (locked ? 5 : 3.8) * flare, HOT[0] * flare, HOT[1] * flare, HOT[2] * flare);
        // Mandibles: they open as it rears and shut on the bite.
        const chatter = st === 'rear' && !locked ? Math.sin(realTime() * 38) * 0.16 : 0;
        const open = headA.rear * 0.9 + (st === 'bite' ? 0.2 : 0) + Math.sin(t * 5 + headA.phase * 7) * 0.08 + chatter;
        for (const s of [-1, 1]) {
          const ca = Math.cos(open * s);
          const sa = Math.sin(open * s);
          // Spin the mandible about the head's up axis.
          const fxx = fx * ca + rx * sa; const fyy = fy * ca + ry * sa; const fzz = fz * ca + rz * sa;
          const rxx = rx * ca - fx * sa; const ryy = ry * ca - fy * sa; const rzz = rz * ca - fz * sa;
          this.mandibles.put(rxx * s * hs, ryy * s * hs, rzz * s * hs, ux * hs, uy * hs, uz * hs, fxx * hs, fyy * hs, fzz * hs, vA.x + rx * s * 0.28 + fx * 0.72 + ux * -0.05, vA.y + ry * s * 0.28 + fy * 0.72 + uy * -0.05, vA.z + rz * s * 0.28 + fz * 0.72 + uz * -0.05, 1, flare, hitK);
        }
        // Antennae: three thin joints that keep feeling at the air.
        for (const s of [-1, 1]) {
          vB.set(vA.x + rx * s * 0.2 + fx * 0.72 + ux * 0.22, vA.y + ry * s * 0.2 + fy * 0.72 + uy * 0.22, vA.z + rz * s * 0.2 + fz * 0.72 + uz * 0.22);
          vC.copy(vB);
          let ang = 0.5;
          for (let q = 0; q < 3; q++) {
            ang += Math.sin(t * 2.6 + q * 1.3 + s * 2 + headA.phase * 9) * 0.42;
            const dirR = s * Math.sin(ang) * 0.5;
            const dirU = 0.36 + Math.cos(t * 2.1 + q + s) * 0.2 + headA.rear * 0.4;
            vD.set(vC.x + (rx * dirR + fx * 0.46 + ux * dirU) * 0.82, vC.y + (ry * dirR + fy * 0.46 + uy * dirU) * 0.82, vC.z + (rz * dirR + fz * 0.46 + uz * dirU) * 0.82);
            this.limb(vC, vD, 0.018 - q * 0.003, 0.07, flare, hitK, camera);
            vC.copy(vD);
          }
          this.point(vC, 0.04, lr, lg, lb);
        }
      } else {
        const sw = W;
        const sl = SP / 0.72;
        this.body(this.centSegs, vA, vF, vE, sw, sw, sl, 1, segHot, hitK);
      }
      const rx = vR.x; const ry = vR.y; const rz = vR.z;
      const ux = vH.x; const uy = vH.y; const uz = vH.z;
      const fx = vF.x; const fy = vF.y; const fz = vF.z;
      this.bodyMarks(a1, 2, vA.x + ux * 0.2 * W, vA.y + uy * 0.2 * W, vA.z + uz * 0.2 * W, rx, ry, rz, ux, uy, uz, fx, fy, fz, 0.52 * W, 0.28 * W, SP * 0.45, 0, 0.26, 0.07, segHot, t + j);
      if (j % 3 === 1) this.wisps(a1, 1, vA.x, vA.y + 0.2, vA.z, 0.4 * W, 0.5, 0.3, 0.06, 0.45, segHot * 0.6, t + j * 0.31);
      // A little ember in the seam between plates, once it's been cut down to pieces.
      if (n < CONFIG.centipede.links && j === total - 1) {
        this.glows.add(vA.x, vA.y, vA.z, 1.4, HOT[0] * 0.7, HOT[1] * 0.7, HOT[2] * 0.7);
      }
      if (j === total - 1 && n > 1) {
        // Tail: two long pincers.
        for (const s of [-1, 1]) {
          vB.set(vA.x - fx * 0.2 + rx * s * 0.1, vA.y - fy * 0.2 + ry * s * 0.1, vA.z - fz * 0.2 + rz * s * 0.1);
          vC.set(vB.x - fx * 0.8 + rx * s * 0.4 + ux * 0.12, vB.y - fy * 0.8 + ry * s * 0.4 + uy * 0.12, vB.z - fz * 0.8 + rz * s * 0.4 + uz * 0.12);
          this.limb(vB, vC, 0.05, 0.84, 0, hitK, camera);
        }
      }
      // Two legs per segment. Each foot stays planted on the surface until its hip has gone a
      // stride past, then steps forward onto the surface again. A foot waits for the one ahead of it
      // on its side and for its partner opposite, so the steps run back down the body in a wave.
      const REACH_C = 1.05 * W + 0.22;
      const legs = headA.legs;
      const lead = Math.min(0.35, speed * 0.05);
      for (const s of [-1, 1]) {
        const side = s > 0 ? 1 : 0;
        const L = legs[j * 2 + side];
        vB.set(vA.x + rx * s * 0.35 * W, vA.y + ry * s * 0.35 * W, vA.z + rz * s * 0.35 * W);
        // Where this foot belongs: out to the side and down on the surface, a little ahead.
        const hx = vA.x + rx * s * REACH_C - ux * lift + fx * lead;
        const hy = vA.y + ry * s * REACH_C - uy * lift + fy * lead;
        const hz = vA.z + rz * s * REACH_C - uz * lift + fz * lead;
        if (flying) {
          const wave = Math.sin(t * 19 + j * 1.3 + side * 2) * 0.28;
          vC.set(hx + ux * (lift * 0.6 + wave), hy + uy * (lift * 0.6 + wave), hz + uz * (lift * 0.6 + wave));
          L.foot.lerp(vC, damp(18, dt));
          L.placed = false;
          L.t = 1;
        } else {
          if (!L.placed) {
            this.plant(L.foot, hx, hy, hz, ux, uy, uz);
            L.placed = true;
            L.t = 1;
          } else if (L.t >= 1) {
            const off = Math.hypot(L.foot.x - hx, L.foot.y - hy, L.foot.z - hz);
            const ahead = j > 0 && legs[(j - 1) * 2 + side].t < 1;
            const across = legs[j * 2 + 1 - side].t < 1;
            if ((off > CENT_STRIDE && !ahead && !across && headA.still < 0.5) || off > CENT_STRIDE * 2.4) {
              L.from.copy(L.foot);
              const reach = CENT_STRIDE * 0.5;
              this.plant(L.to, hx + fx * reach, hy + fy * reach, hz + fz * reach, ux, uy, uz);
              L.t = 0;
              L.dur = Math.max(0.06, Math.min(0.16, 0.7 / (speed + 4)));
            }
          }
          if (L.t < 1) {
            L.t = Math.min(1, L.t + (v.realDt * clock) / L.dur);
            const q = smooth(L.t);
            const up = Math.sin(L.t * Math.PI) * 0.34;
            L.foot.lerpVectors(L.from, L.to, q);
            L.foot.x += ux * up; L.foot.y += uy * up; L.foot.z += uz * up;
          }
        }
        vC.copy(L.foot);
        // A knee up over the body's side, between the hip and the foot.
        vD.set(
          vB.x * 0.5 + vC.x * 0.5 + ux * 0.38 + rx * s * 0.12,
          vB.y * 0.5 + vC.y * 0.5 + uy * 0.38 + ry * s * 0.12,
          vB.z * 0.5 + vC.z * 0.5 + uz * 0.38 + rz * s * 0.12,
        );
        this.limb(vB, vD, 0.034 * W, 0.05, segHot, hitK, camera);
        this.limb(vD, vC, 0.024 * W, 0.86, segHot, hitK, camera);
        this.point(vD, 0.032, lr, lg, lb);
      }
    }
  }

  // The slope of what's under p, from the ground a little way round it on four sides. false where
  // that isn't all one surface within a step (an edge, or a box beside it).
  slope(p, out) {
    const h = SLOPE_H;
    for (let i = 0; i < 4; i++) {
      const dx = i === 0 ? -0.45 : i === 1 ? 0.45 : 0;
      const dz = i === 2 ? -0.45 : i === 3 ? 0.45 : 0;
      const d = probeAxis(this.level, p.x + dx, p.y + 0.2, p.z + dz, 1, -1, 1.6);
      if (d < 0) return false;
      h[i] = p.y + 0.2 - d;
    }
    if (Math.abs(h[0] - h[1]) > 0.9 || Math.abs(h[2] - h[3]) > 0.9) return false;
    out.set(-(h[1] - h[0]) / 0.9, 1, -(h[3] - h[2]) / 0.9).normalize();
    return true;
  }

  // A foot onto the surface under (x, y, z), feeling down against the body's up. Left in the air
  // where there's nothing within reach, so a leg over an edge hangs.
  plant(out, x, y, z, ux, uy, uz) {
    const ax = Math.abs(ux) >= Math.abs(uy) && Math.abs(ux) >= Math.abs(uz) ? 0 : Math.abs(uy) >= Math.abs(uz) ? 1 : 2;
    const sg = (ax === 0 ? ux : ax === 1 ? uy : uz) > 0 ? -1 : 1;
    const sx = x + ux * 0.6; const sy = y + uy * 0.6; const sz = z + uz * 0.6;
    const d = probeAxis(this.level, sx, sy, sz, ax, sg, 1.7);
    if (d < 0) { out.set(x, y, z); return false; }
    out.set(sx, sy, sz);
    if (ax === 0) out.x += sg * d;
    else if (ax === 1) out.y += sg * d;
    else out.z += sg * d;
    return true;
  }

  drawFlyer(a, dt, t, camera) {
    const e = a.data;
    const v = this.view;
    const pos = a.group.position;
    const st = e.state;
    const drone = e.kind === 'drone';
    const ar = e.extra?.ar ?? 0;
    const s = (drone ? 0.55 : 1) * Math.min(1, a.age / 0.3 + 0.1);
    // Lining up: it draws back and its wings shake, then it holds still the moment it's committed.
    const winding = st === 'wind' || st === 'aim';
    a.windT = winding ? (a.windT ?? 0) + v.realDt : 0;
    const C = drone ? CONFIG.drone : CONFIG.flyer;
    const lockAt = st === 'wind' ? (drone ? C.windup - C.aimLock : C.diveWind - C.diveLock) : st === 'aim' ? C.aim * 0.6 : Infinity;
    const locked = winding && a.windT >= lockAt;
    const flare = this.flareTo(a, st === 'wind' ? (locked ? 1 - 0.7 * (a.glintK ?? 0) : 0.62) : st === 'aim' ? (locked ? 0.8 - 0.35 * (a.glintK ?? 0) : 0.4) : st === 'dive' || st === 'lunge' ? 0.5 : 0);
    a.pull = lerp(a.pull ?? 0, winding ? 1 : 0, damp(14, v.realDt));
    const hitK = a.flash > 0 ? (a.flashWho ?? 1) : 0;
    const pal = this.paint.at(pos.y);
    const lr = pal.light[0]; const lg = pal.light[1]; const lb = pal.light[2];
    const er0 = pal.fleck[0] * 0.9; const eg0 = pal.fleck[1] * 0.9; const eb0 = pal.fleck[2] * 0.9;
    // A plate comes off at each third of the armor.
    if (!drone) {
      if (ar < 0.67 && a.plates[0]) this.throwPlate(a, 0);
      if (ar < 0.34 && a.plates[1]) this.throwPlate(a, 1);
      if (ar <= 0 && a.plates[2]) this.throwPlate(a, 2);
    }
    const aim = e.extra?.a;
    // Facing: at its target when it means business, otherwise along its drift.
    vC.copy(a.vel);
    vC.y *= 0.3;
    if (aim) vC.set(aim[0] - pos.x, aim[1] - pos.y, aim[2] - pos.z);
    if (vC.lengthSq() > 0.05) {
      vC.normalize();
      a.fwd.lerp(vC, damp(st === 'dive' || aim ? 12 : 4, dt)).normalize();
    }
    // Banking into a turn.
    const bank = Math.max(-0.6, Math.min(0.6, a.vel.x * a.fwd.z - a.vel.z * a.fwd.x)) * 0.1;
    vE.set(Math.sin(bank) * a.fwd.z, Math.cos(bank), -Math.sin(bank) * a.fwd.x).normalize();
    vD.copy(a.fwd);
    vE.addScaledVector(vD, -vE.dot(vD)).normalize();
    if (st === 'exposed' || st === 'launched') {
      a.spin += dt * (st === 'launched' ? 9 : 5.5);
      vD.applyAxisAngle(vC.set(Math.cos(a.h), 0.3, Math.sin(a.h)).normalize(), Math.sin(a.spin) * 0.8);
      vE.applyAxisAngle(vC, a.spin);
      vE.addScaledVector(vD, -vE.dot(vD)).normalize();
    }
    // A blow rocks it back.
    vD.addScaledVector(vE, a.kick * 0.5).normalize();
    vE.addScaledVector(vD, -vE.dot(vD)).normalize();
    const bob = Math.sin(t * 2.1 + a.phase * 7) * 0.14;
    vG.copy(pos).addScaledVector(vE, bob).addScaledVector(vD, -a.pull * 0.4 * s);
    if (winding && !locked) vG.addScaledVector(vE, Math.sin(realTime() * 44) * 0.05);
    const sq = a.squash * 0.2;
    this.body(this.flyerBodies, vG, vD, vE, s * (1 + sq), s * (1 - sq), s, 1, flare, hitK);
    const rx = vR.x; const ry = vR.y; const rz = vR.z;
    const ux = vH.x; const uy = vH.y; const uz = vH.z;
    const fx = vD.x; const fy = vD.y; const fz = vD.z;
    const cx = vG.x; const cy = vG.y; const cz = vG.z;

    // The core: a slit of light between plates while armored, a burning heart without them.
    const exposedK = !drone && ar <= 0 ? 1 : drone ? 0.6 : 0.3 + (1 - ar) * 0.2;
    const pulse = 1 + Math.sin(realTime() * (ar <= 0 ? 12 : 4)) * 0.18;
    const R = s * (0.26 + exposedK * 0.22) * pulse;
    const Kc = (st === 'aim' ? 3.4 : ar <= 0 ? 2.6 : 2) * (a.flash > 0 ? 1.8 : 1);
    // Its heart is the weak spot: a slit of the level's own paint while armored. With the plates
    // gone it burns in the one warning color, in every level, because now's when to hit it.
    const bare = !drone && ar <= 0;
    const heart = Math.max(bare ? 1 : 0, flare, Math.abs(hitK));
    this.cores.put(R, 0, 0, 0, R, 0, 0, 0, R, cx, cy, cz, lerp(er0, HOT[0] * Kc * 2, heart), lerp(eg0, HOT[1] * Kc * 2, heart), lerp(eb0, HOT[2] * Kc * 2, heart));
    if (heart > 0.04) this.glows.add(cx, cy, cz, (bare ? 4.4 : 3) * s * pulse * Math.max(heart, 0.5), HOT[0] * heart, HOT[1] * heart, HOT[2] * heart);
    // Eye at the tip of its hook.
    const eyeR = 0.1 * s * (st === 'aim' || st === 'wind' ? 1.6 : 1);
    const ex = cx + fx * 1.48 * s + ux * 0.14 * s;
    const ey = cy + fy * 1.48 * s + uy * 0.14 * s;
    const ez = cz + fz * 1.48 * s + uz * 0.14 * s;
    this.cores.put(eyeR, 0, 0, 0, eyeR, 0, 0, 0, eyeR, ex, ey, ez, lerp(er0, HOT[0] * 6, flare), lerp(eg0, HOT[1] * 6, flare), lerp(eb0, HOT[2] * 6, flare));
    if (flare > 0.04) this.glows.add(ex, ey, ez, (locked ? 5 : 3.8) * flare, HOT[0] * flare, HOT[1] * flare, HOT[2] * flare);
    if (!drone) this.bodyMarks(a, 10, cx, cy, cz, rx, ry, rz, ux, uy, uz, fx, fy, fz, 0.72 * s, 0.72 * s, 0.95 * s, 0, 0.3 * s, 0.075 * s, flare * 0.7, t);
    this.wisps(a, drone ? 2 : 5, cx - fx * s, cy - fy * s - 0.2, cz - fz * s, 0.3 * s, -0.45, 0.32 * s, 0.06 * s, 0.42, flare * 0.5, t);

    // The plates ride on the body, turned about its length.
    if (!drone) {
      for (let i = 0; i < 3; i++) {
        if (!a.plates[i]) continue;
        const ang = (i / 3) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const px = rx * ca + ux * sa; const py = ry * ca + uy * sa; const pz = rz * ca + uz * sa; // local x
        const qx = -rx * sa + ux * ca; const qy = -ry * sa + uy * ca; const qz = -rz * sa + uz * ca; // local y
        this.flyerPlates.put(px * s, py * s, pz * s, qx * s, qy * s, qz * s, fx * s, fy * s, fz * s, cx, cy, cz, 1, flare * 0.7, hitK);
      }
    }

    // Wings: two pairs, beating out of step. They fold for a dive and go limp when spent.
    a.flap += v.realDt * (st === 'dive' ? 3 : st === 'rest' ? 5 : st === 'exposed' ? 12 : 9);
    let fold = 0;
    let open = 0.32;
    let amp = 0.5;
    if (st === 'wind') { open = 0.85; fold = 0.3; amp = 0.1; }
    else if (st === 'dive') { fold = 0.92; amp = 0.05; open = 0.1; }
    else if (st === 'rest') { open = -0.35; amp = 0.14; }
    else if (st === 'exposed') { open = -0.05; amp = 0.8; }
    else if (st === 'aim') { open = 0.5; amp = 0.22; }
    a.fold = lerp(a.fold ?? 0, fold, damp(9, dt));
    a.open = lerp(a.open ?? 0.3, open, damp(9, dt));
    const wings = drone ? 2 : 4;
    for (let i = 0; i < wings; i++) {
      const side = i % 2 ? -1 : 1;
      const rear = i >= 2 ? 1 : 0;
      const beat = Math.sin(a.flap + (rear ? 1.1 : 0)) * amp + a.open + (winding && !locked ? Math.sin(realTime() * 41 + i) * 0.09 : 0);
      const sweepA = (rear ? 0.55 : -0.12) + a.fold * 1.25;
      const size = s * (rear ? 0.72 : 1) * (a.flash > 0 ? 1.05 : 1);
      // Wing x axis: out from the body, raised by the beat and swept back by the fold.
      const cb = Math.cos(beat); const sb = Math.sin(beat);
      const cs = Math.cos(sweepA); const ss = Math.sin(sweepA);
      const wxx = (rx * side * cb + ux * sb) * cs - fx * ss;
      const wxy = (ry * side * cb + uy * sb) * cs - fy * ss;
      const wxz = (rz * side * cb + uz * sb) * cs - fz * ss;
      const wyx = -rx * side * sb + ux * cb; const wyy = -ry * side * sb + uy * cb; const wyz = -rz * side * sb + uz * cb;
      const wzx = wxy * wyz - wxz * wyy;
      const wzy = wxz * wyx - wxx * wyz;
      const wzz = wxx * wyy - wxy * wyx;
      // Mirror the z so the swept edge trails on both sides.
      const zs = side > 0 ? 1 : -1;
      const hx = cx + rx * side * 0.25 + fx * (rear ? -0.35 : 0.45) + ux * 0.18;
      const hy = cy + ry * side * 0.25 + fy * (rear ? -0.35 : 0.45) + uy * 0.18;
      const hz = cz + rz * side * 0.25 + fz * (rear ? -0.35 : 0.45) + uz * 0.18;
      this.wings.put(wxx * size, wxy * size, wxz * size, wyx * size, wyy * size, wyz * size, wzx * size * zs, wzy * size * zs, wzz * size * zs, hx, hy, hz, 1, flare * 0.5, hitK * 0.3);
      // Its torn edge goes on past the wing, in strokes.
      const edgeN = Math.round(3 * this.markK);
      for (let q = 0; q < edgeN; q++) {
        const k = 0.42 + q * 0.26;
        const back = -(0.55 + q * 0.28) * size * zs;
        const out = 3.1 * k * size;
        this.strokes.add(hx + wxx * out + wzx * back, hy + wxy * out + wzy * back, hz + wxz * out + wzz * back, wxx - wzx * zs * 0.5, wxy - wzy * zs * 0.5, wxz - wzz * zs * 0.5, 0.55 * size, 0.085 * size, 0.28, flare * 0.5, MARK.LONG, 1);
      }
    }

    // Tendrils hang under it and lag behind every move, which gives it weight.
    const hang = st === 'dive' ? 0.05 : 0.46;
    for (const tl of a.tails) {
      const nd = tl.nodes;
      nd[0].set(cx - fx * (0.9 * s) + Math.cos(tl.a) * 0.26 * s, cy - fy * (0.9 * s) - 0.1 + Math.sin(tl.a) * 0.26 * s, cz - fz * (0.9 * s));
      const k = damp(11, dt);
      for (let j = 1; j < nd.length; j++) {
        const wob = Math.sin(t * 2.4 + j * 0.9 + tl.a * 3) * 0.16;
        vA.set(nd[j - 1].x - fx * (0.42 - hang * 0.5) + wob * Math.cos(tl.a), nd[j - 1].y - hang, nd[j - 1].z - fz * (0.42 - hang * 0.5) + wob * Math.sin(tl.a));
        nd[j].lerp(vA, k);
        const bone = j >= nd.length - 2;
        this.limb(nd[j - 1], nd[j], (0.03 - j * 0.004) * s, bone ? 0.84 : 0.05, flare * 0.4, hitK, camera);
      }
      this.point(nd[nd.length - 1], 0.045 * s, lr, lg, lb);
    }

    if (aim && st === 'wind') this.telegraph(pos, aim, 2.4, 0.045);
    else if (aim && st === 'aim') {
      // A thin warning line while it lines up the shot.
      this.telegraph(pos, aim, 0.9, 0.018);
    }
  }

  drawBolts(dt, t) {
    const v = this.view;
    for (const b of this.bolts.values()) {
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      b.age += dt;
      b.life -= dt;
      const sp = Math.hypot(b.vx, b.vy, b.vz) || 1;
      vF.set(b.vx / sp, b.vy / sp, b.vz / sp);
      vE.set(0, 1, 0);
      if (Math.abs(vF.y) > 0.9) vE.set(1, 0, 0);
      vA.set(b.x, b.y, b.z);
      const S = b.big ? 4.2 : 1.5;
      const Kc = b.big ? 1.25 : 1.7;
      // A bone from the Coil is pale and burns at the edges; a flyer's shot is pure heat.
      if (b.big) {
        vC.crossVectors(vE, vF).normalize();
        vE.crossVectors(vF, vC).normalize();
        vE.applyAxisAngle(vF, t * 7);
        vC.crossVectors(vE, vF).normalize();
        const sx = S * 0.85; const sz = S;
        this.boltMesh.put(vC.x * sx, vC.y * sx, vC.z * sx, vE.x * sx, vE.y * sx, vE.z * sx, vF.x * sz, vF.y * sz, vF.z * sz, b.x, b.y, b.z, HOT[0] * Kc, HOT[1] * Kc, HOT[2] * Kc);
      } else {
        this.body(this.boltMesh, vA, vF, vE, S, S, S, HOT[0] * Kc, HOT[1] * Kc, HOT[2] * Kc);
      }
      const G = b.big ? 5 : 2.6;
      this.glows.add(b.x, b.y, b.z, G, HOT[0] * 0.5, HOT[1] * 0.5, HOT[2] * 0.5);
      // A short tail of dots, so you can read how it's moving.
      for (let i = 1; i <= 4; i++) {
        const back = i * (b.big ? 0.95 : 0.6);
        const f = 1 - i / 5;
        this.glows.add(b.x - vF.x * back, b.y - vF.y * back, b.z - vF.z * back, G * 0.45 * f, HOT[0] * 0.4 * f, HOT[1] * 0.4 * f, HOT[2] * 0.4 * f);
      }
      if (b.life < -1) this.bolts.delete(b.id);
    }
  }

  drawSpots(dt, t) {
    const v = this.view;
    for (let i = this.spots.length - 1; i >= 0; i--) {
      const s = this.spots[i];
      s.t -= v.realDt;
      if (s.t < -0.2) { this.spots.splice(i, 1); continue; }
      const k = clamp01(1 - s.t / s.T);
      const R = s.r;
      const locked = s.t < 0.5;
      const K = locked ? 1.25 : 1.05;
      // Flat on the ground: ring where it lands, fill closing as it comes.
      const y = s.y + 0.12;
      this.rainRings.put(R, 0, 0, 0, 0, -R, 0, 1, 0, s.x, y, s.z, HOT[0] * K, locked ? K : HOT[1] * K, locked ? K : HOT[2] * K);
      const F = R * k;
      this.rainFills.put(F, 0, 0, 0, 0, -F, 0, 1, 0, s.x, y, s.z, HOT[0], HOT[1], HOT[2]);
      // The rib itself, dropping out of the sky on the last half second.
      if (s.t < 0.55 && s.t > 0) {
        const f = s.t / 0.55;
        const h = f * f * 70;
        const S = 1.4;
        this.fallingRibs.put(S, 0, 0, 0, S, 0, 0, 0, S, s.x, s.y + h, s.z, 1, 0.5, 0);
      }
    }
    // The clots of brood it throws at the rafts.
    for (let i = this.broods.length - 1; i >= 0; i--) {
      const b = this.broods[i];
      b.t += v.realDt;
      const k = clamp01(b.t / b.T);
      if (k >= 1) { this.broods.splice(i, 1); continue; }
      const x = lerp(b.x, b.tx, k);
      const z = lerp(b.z, b.tz, k);
      const y = lerp(b.y, b.ty, k) + Math.sin(k * Math.PI) * 14;
      const S = 1.5 + Math.sin(t * 16) * 0.2;
      this.cores.put(S, 0, 0, 0, S, 0, 0, 0, S, x, y, z, 1.3, 1.15, 1);
      this.glows.add(x, y, z, 11, HOT[0], HOT[1], HOT[2]);
      for (let j = 1; j <= 5; j++) {
        const kb = Math.max(0, k - j * 0.04);
        const f = 1 - j / 6;
        this.glows.add(lerp(b.x, b.tx, kb), lerp(b.y, b.ty, kb) + Math.sin(kb * Math.PI) * 14, lerp(b.z, b.tz, kb), 6 * f, HOT[0] * 0.6 * f, HOT[1] * 0.6 * f, HOT[2] * 0.6 * f);
      }
      // Where it lands.
      this.rainRings.put(5.5, 0, 0, 0, 0, -5.5, 0, 1, 0, b.tx, b.ty + 0.12, b.tz, HOT[0] * 1.3, HOT[1] * 1.3, HOT[2] * 1.3);
    }
  }

  // ---------- the Coil ----------
  buildCoil() {
    const v = this.view;
    const scene = this.scene;
    v.coilPose = { rise: 0, lift: 0, w: 0, tx: 0, ty: 0, tz: 0, thrash: 0 };
    v.coilBooms = [];
    const P = this.paint;
    // Cream bone over deep blue, holding its own value against the dimmed sky: that's how you find it.
    const bone = P.material(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), { scale: 0.26, self: 0.7, edge: 0.8, rim: 0.5, bone: 0.66 });
    this.vertebrae = new Pool(scene, vertebraGeometry(), bone, COIL.segments * 2, true);
    this.ribs = new Pool(scene, ribGeometry(), bone, COIL.segments * 2, true);
    this.spines = new Pool(scene, spineGeometry(), bone, COIL.segments * 2, true);
    // The sinew: a dark core, so the ribs read against the sky as a solid body.
    this.coilCore = new Pool(scene, tint(clean(new THREE.IcosahedronGeometry(1, 1)), 0xffffff), bone, COIL.segments, true);
    // Inside the ribs, a line of embers that wakes as plates break.
    this.embers = new Pool(scene, new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), COIL.segments, true);

    const hot2 = (k) => hot(k);
    const plateGeo = plateGeometry();
    const collarGeo = collarGeometry();
    const collarMat = P.material(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), { scale: 0.2, self: 0.9, edge: 0, bone: 0.7 });
    v.plates = COIL.plateIndices.map(() => {
      const m = new THREE.Mesh(plateGeo, P.material(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), { scale: 0.12, self: 0.7, edge: 0, bone: 0.6 }));
      const halo = this.halo(16, 0.5);
      halo.position.y = 0.8;
      m.add(halo);
      m.add(new THREE.Mesh(collarGeo, collarMat));
      m.halo = halo;
      m.flash = 0;
      m.visible = false;
      scene.add(m);
      return m;
    });
    // A shaft of light over the burning plate, so you can find it from anywhere.
    const shaftGeo = new THREE.CylinderGeometry(1.5, 0.7, 70, 8, 1, true);
    shaftGeo.translate(0, 35, 0);
    this.plateShaft = new THREE.Mesh(shaftGeo, new THREE.MeshBasicMaterial({ map: P.streak, color: hot2(1.9), transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide }));
    this.plateShaft.visible = false;
    scene.add(this.plateShaft);

    // A burning band around the body at the lit plate, so it reads from under it too.
    const band = new THREE.TorusGeometry(1.2, 0.09, 6, 28);
    const band2 = new THREE.TorusGeometry(1.2, 0.09, 6, 28);
    band.translate(0, 0, -0.5);
    band2.translate(0, 0, 0.5);
    this.plateBand = new THREE.Mesh(mergeGeometries([band, band2]), new THREE.MeshBasicMaterial({ color: hot2(2.2), toneMapped: false }));
    this.plateBand.visible = false;
    scene.add(this.plateBand);

    // The head.
    const headMat = P.material(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), { scale: 0.07, self: 0.9, edge: 0.45, rim: 0.6, bone: 0.7 });
    this.headMat = headMat;
    this.head = new THREE.Group();
    this.head.add(new THREE.Mesh(skullGeometry(), headMat));
    this.jaw = new THREE.Mesh(jawGeometry(), headMat);
    this.jaw.position.set(0, -2.4, -2.5);
    this.head.add(this.jaw);
    this.eyeMat = new THREE.MeshBasicMaterial({ color: hot2(4), toneMapped: false });
    this.eyeHalos = [];
    const eyeGeo = new THREE.SphereGeometry(1, 10, 8);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, this.eyeMat);
      const p = skullPoint(s > 0 ? 0.31 : Math.PI - 0.31, 6.8);
      eye.position.set(p[0] * 0.98, p[1], p[2]);
      eye.scale.set(0.8, 0.62, 1.05);
      const halo = this.halo(9, 0.55);
      halo.position.copy(eye.position);
      this.eyeHalos.push(halo);
      this.head.add(eye, halo);
      // Three lesser eyes behind the first, each smaller.
      for (let i = 0; i < 3; i++) {
        const q = skullPoint(s > 0 ? 0.62 + i * 0.1 : Math.PI - 0.62 - i * 0.1, 10.5 + i * 1.5);
        const e2 = new THREE.Mesh(eyeGeo, this.eyeMat);
        e2.position.set(q[0], q[1], q[2]);
        e2.scale.setScalar(0.2 - i * 0.03);
        this.head.add(e2);
      }
    }
    this.maw = this.halo(14, 0);
    this.maw.position.set(0, -1.4, 12);
    this.head.add(this.maw);
    this.head.visible = false;
    scene.add(this.head);

    // The warning under a strike: the ring is where it lands, the fill is how soon.
    const flat = (geo, color, opacity) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: false, toneMapped: false, fog: false, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 8;
      m.visible = false;
      scene.add(m);
      return m;
    };
    this.strikeFill = flat(new THREE.CircleGeometry(1, 40), hot2(1.4), 0.32);
    // A low wall of light around the ring, so it reads from standing height too.
    const wallGeo = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true);
    wallGeo.translate(0, 0.5, 0);
    this.strikeWall = new THREE.Mesh(wallGeo, new THREE.MeshBasicMaterial({ color: hot2(1), transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide }));
    this.strikeWall.visible = false;
    scene.add(this.strikeWall);
    this.strikeBeam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), new THREE.MeshBasicMaterial({ color: hot2(2.4), transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false, fog: false }));
    this.strikeBeam.visible = false;
    scene.add(this.strikeBeam);

    this.jawOpen = 0.1;
    this.coilSpin = [];
    for (let i = 0; i < COIL.segments; i++) {
      const a = Math.sin(i * 12.9898) * 43758.5453;
      const b = Math.sin(i * 78.233) * 12543.123;
      this.coilSpin.push({ a: (a - Math.floor(a)) * 2 - 1, b: (b - Math.floor(b)) * 2 - 1 });
    }
    this.ropes = new Pool(scene, ropeGeometry(), this.rim(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0x2a2622, side: THREE.DoubleSide })), 8);
    this.coilPools = [this.vertebrae, this.ribs, this.spines, this.coilCore, this.embers, this.ropes];
    this.allPools.push(...this.coilPools);
  }

  // A point on the body, for tests that want to look at it.
  coilAt(seg) {
    const out = {};
    coilPoint(seg, this.view.coilLocalT, out, this.view.coilPose);
    return { x: out.x, y: out.y, z: out.z };
  }

  halo(size, opacity) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.paint.ringSprite, color: 0xff2bb0, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity, fog: false }));
    s.scale.setScalar(size);
    return s;
  }

  updateCoil(dt, t) {
    const v = this.view;
    const c = v.coilState;
    const alive = c?.alive;
    const fall = v.coilFall ?? 0;
    const film = v.filmCoil;
    const gone = fall > DEAD_BODY_T;
    this.head.visible = Boolean(c);
    const litNow = alive && c.lit >= 0 && !film;
    this.plateShaft.visible = Boolean(litNow);
    this.plateBand.visible = Boolean(litNow);
    this.strikeFill.visible = false;
    this.strikeBeam.visible = false;
    this.strikeWall.visible = false;
    if (!c) {
      v.plates.forEach((m) => { m.visible = false; });
      return;
    }
    // The client's Coil clock, when it has one. It doesn't stop for a hit-stop: riders are on it.
    if (film) v.coilLocalT = film.t;
    else if (alive) v.coilLocalT = v.coilClock ?? v.coilLocalT + dt * (c.rate ?? 1);
    else v.coilFall = fall + dt;
    const ct = v.coilLocalT;
    // The pose is smoothed a little; the strike's target is taken as sent.
    const ps = v.coilPose;
    const sp = c.pose;
    const k = damp(20, dt);
    ps.rise = lerp(ps.rise, sp.rise, k);
    ps.lift = lerp(ps.lift, sp.lift, k);
    ps.w = c.ph === 'hit' ? sp.w : lerp(ps.w, sp.w, k);
    ps.thrash = lerp(ps.thrash, sp.thrash, k);
    ps.tx = sp.tx; ps.ty = sp.ty; ps.tz = sp.tz;
    if (ps.rise > 0.995) ps.rise = 1;
    if (film) {
      // A film has the head and the rise. The server's pose doesn't reach the picture.
      ps.rise = film.rise; ps.lift = film.lift; ps.w = film.w; ps.thrash = 0;
      ps.tx = film.tx; ps.ty = film.ty; ps.tz = film.tz;
    }
    const q = q0;
    const n = q1;
    const broken = c.plates.filter((hp) => hp <= 0).length;
    const camP = v.camera.position;
    const emberK = alive && broken ? broken * 0.35 + Math.sin(realTime() * 3) * 0.08 : 0;
    const bones = COIL.segments * 2;
    const rt = realTime();
    // A wave of heat runs down the bones before it thrashes. The bones by the lit plate warm too.
    const warn = ps.thrash > 0.02 ? (0.45 + Math.sin(rt * 22) * 0.35) * Math.min(1, ps.thrash * 2) : 0;
    const litSeg = litNow ? COIL.plateIndices[c.lit] : -100;
    const hurt = alive ? broken * 0.03 : 0;
    const coilMarks = this.markK >= 0.5 ? 2 : this.markK >= 0.25 ? 4 : 8;
    for (let s = 0; s < (gone ? 0 : bones); s++) {
      const i = s / 2;
      coilPoint(i, ct, q, ps);
      coilPoint(i + 0.5, ct, n, ps);
      if (!alive && v.deadHead && i < DEAD_NECK) {
        // A film has laid what's left of the neck out behind the head, wherever it died.
        this.neckAt(i, q);
        this.neckAt(i + 0.5, n);
      }
      const size = coilRadius(i);
      let fx = n.x - q.x; let fy = n.y - q.y; let fz = n.z - q.z;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl; fy /= fl; fz /= fl;
      let rx = fz; let rz = -fx;
      const rl = Math.hypot(rx, rz) || 1;
      rx /= rl; rz /= rl;
      let ux = fy * rz; let uy = fz * rx - fx * rz; let uz = -fy * rx;
      let px = q.x; let py = q.y; let pz = q.z;
      let keep = 1;
      if (!alive) {
        // A dead Coil comes apart from the tail up and drops into the clouds. The head goes last.
        const f = Math.max(0, fall - deadLetGo(i));
        const sp2 = this.coilSpin[Math.floor(i)];
        py -= f * f * 7;
        px += sp2.a * f * 5;
        pz += sp2.b * f * 5;
        const a1 = sp2.a * f * 1.6;
        const ca = Math.cos(a1); const sa = Math.sin(a1);
        const ux2 = ux * ca + fx * sa; const uy2 = uy * ca + fy * sa; const uz2 = uz * ca + fz * sa;
        fx = fx * ca - ux * sa; fy = fy * ca - uy * sa; fz = fz * ca - uz * sa;
        ux = ux2; uy = uy2; uz = uz2;
        keep = f > 0.1 ? 0.92 : 1;
      }
      // Riding it: the bones right by the camera vanish, or one would fill the screen.
      const dc = (px - camP.x) ** 2 + (py - camP.y) ** 2 + (pz - camP.z) ** 2;
      if (dc < 45) keep = 0;
      const S = size * keep;
      const L = (COIL.spacing * COIL.orbit) * 0.5 * (keep > 0 ? 1 : 0);
      const litD = Math.abs(i - litSeg);
      let heat = hurt;
      if (warn > 0) heat = Math.max(heat, warn * 0.9 * (0.5 + 0.5 * Math.sin(i * 0.6 - rt * 12)));
      if (litD < 3) heat = Math.max(heat, (1 - litD / 3) * (0.42 + 0.12 * Math.sin(rt * 7)));
      if (keep > 0) {
        this.vertebrae.put(rx * S, 0, rz * S, ux * S, uy * S, uz * S, fx * L, fy * L, fz * L, px, py, pz, 1, heat, 0);
        // Ribs near the camera fold in toward the spine, so a rider keeps their view.
        const dcam = Math.sqrt(dc);
        const rk = S * clamp01((dcam - 7) / 8);
        // One pair per segment, with sky between them: it should read as a skeleton from far off.
        if (rk > 0.02 && s % 2 === 0) this.ribs.put(rx * rk, 0, rz * rk, ux * rk, uy * rk, uz * rk, fx * L * 2, fy * L * 2, fz * L * 2, px, py, pz, 1, heat, 0);
        if (ROPE_AT.has(s) && alive && dc > 80) this.ropes.put(rx * S, 0, rz * S, ux * S, uy * S, uz * S, fx * S, fy * S, fz * S, px, py, pz);
        // Near the camera the spines draw in, so a rider can see the plate ahead.
        const sk = clamp01((dcam - 10) / 16);
        if (sk > 0.02) {
          const T = S * sk;
          this.spines.put(rx * T, 0, rz * T, ux * T, uy * T, uz * T, fx * L, fy * L, fz * L, px, py, pz, 1, heat, 0);
        }
        // Long strokes down its flanks, and paint trailing off it. Never on top of a rider.
        if (s % coilMarks === 0 && dcam > 18) {
          const ang = i * 2.399;
          const ca = Math.cos(ang) * S * 1.02;
          const sa = Math.sin(ang) * S * 0.98;
          this.strokes.add(px + rx * ca + ux * sa, py + uy * sa, pz + rz * ca + uz * sa, fx + rx * 0.14, fy, fz + rz * 0.14, S * 0.62, S * 0.1, 0.42 + 0.42 * Math.sin(ang), heat, MARK.LONG, 1);
          const k = (t * 0.17 + i * 0.37) % 1;
          const away = k * S * 2.6;
          const cw = Math.cos(ang * 1.7) * S * 1.06;
          const sw = Math.sin(ang * 1.7) * S * 0.92;
          this.strokes.add(px + rx * cw + ux * sw + fx * away, py + uy * sw + fy * away - k * S * 0.9, pz + rz * cw + uz * sw + fz * away, fx, fy - 0.3, fz, S * 0.75 * (0.7 + k), S * 0.1 * (1 - k * 0.5), 0.56, heat * 0.6, MARK.WISP, 1 - k);
        }
      }
      if (s % 2 === 0) {
        // The sinew and embers are for reading the body from a distance. Up close they'd
        // be a dark ball and a pink polygon, so they draw in before the camera gets there.
        const near = clamp01((Math.sqrt(dc) - 12) / 14);
        const C = size * 0.3 * near;
        const Z = (L * 1.2 + size * 0.2) * Math.max(near, 0.01);
        if (near > 0.01) this.coilCore.put(rx * C, 0, rz * C, ux * C, uy * C, uz * C, fx * Z, fy * Z, fz * Z, px, py, pz, 0.08, heat * 0.5, 0);
        if (s % 4 === 0 && emberK > 0.05 && near > 0.5) {
          const E = size * 0.14 * (1 + Math.sin(realTime() * 4 + i) * 0.2);
          const EK = emberK * 3.2;
          this.embers.put(E, 0, 0, 0, E, 0, 0, 0, E, px - ux * size * 0.45, py - uy * size * 0.45, pz - uz * size * 0.45, HOT[0] * EK, HOT[1] * EK, HOT[2] * EK);
        }
      }
    }

    COIL.plateIndices.forEach((seg, i) => {
      const live = alive && c.plates[i] > 0 && ps.rise > 0.6;
      // (In a film they're just more of its paint.)
      const m = v.plates[i];
      m.visible = live;
      if (!live) return;
      coilSurface(seg, ct, q, ps);
      m.position.set(q.x, q.y, q.z);
      m.rotation.y = t * 0.4;
      const burning = i === c.lit && !film;
      m.flash = Math.max(0, m.flash - v.realDt);
      const hpK = c.plates[i] / COIL.plateHp;
      const scale = (coilRadius(seg) / COIL.radius) * (burning ? 1 + Math.sin(rt * 7) * 0.05 : 0.9);
      m.scale.setScalar(Math.max(0.55, scale) * (1 + m.flash * 3));
      // Not the one to hit yet: just more of its paint. Lit, it burns, and burns harder as it goes.
      m.material.userData.heat.value = m.flash > 0 ? 2.4 : burning ? 1 + (1 - hpK) * 0.5 + Math.sin(rt * 7) * 0.1 : 0;
      m.halo.visible = burning;
      // Bright from far off, calm up close: a rider standing on it still has to see.
      const near = Math.min(1, Math.max(0.12, (v.camera.position.distanceTo(m.position) - 6) / 34));
      m.halo.material.opacity = 0.75 * near;
      m.halo.scale.setScalar(16 + Math.sin(rt * 7) * 2);
      if (burning) {
        this.plateShaft.position.set(q.x, q.y, q.z);
        this.plateShaft.material.opacity = (0.26 + Math.sin(rt * 7) * 0.08) * Math.max(0.3, near);
        coilPoint(seg, ct, q, ps);
        coilPoint(seg + 1, ct, n, ps);
        this.plateBand.position.set(q.x, q.y, q.z);
        this.plateBand.lookAt(n.x, n.y, n.z);
        const r = coilRadius(seg);
        this.plateBand.scale.set(r, r, r);
        this.plateBand.material.color.setRGB(1, 0.17, 0.69).multiplyScalar((1.1 + near * 1.1) + (1 - hpK) * 0.6 + Math.sin(rt * 7) * 0.3);
      }
    });

    // The skull looks along its neck.
    coilPoint(0, ct, q, ps);
    coilPoint(1.5, ct, n, ps);
    if (alive) {
      v.deadHead = null;
      this.head.position.set(q.x, q.y, q.z);
      let lx = q.x * 2 - n.x; let ly = q.y * 2 - n.y; let lz = q.z * 2 - n.z;
      if (film?.look > 0) {
        lx = lerp(lx, film.lookAt.x, film.look); ly = lerp(ly, film.lookAt.y, film.look); lz = lerp(lz, film.lookAt.z, film.look);
      }
      this.head.lookAt(lx, ly, lz);
      this.headFrom = null;
    } else {
      // Everything behind it has gone by the time it moves. Its last push is up the stair, and it gets there.
      const D = v.deadHead;
      if (D) {
        this.head.position.set(D.x, D.y, D.z);
        this.head.lookAt(D.lx, D.ly, D.lz);
      } else {
        const m = clamp01((fall - DEAD_HEAD_AT) / DEAD_HEAD_FOR);
        const k = m * m * (3 - 2 * m);
        this.headFrom ??= { x: q.x, y: q.y, z: q.z, lx: q.x * 2 - n.x, ly: q.y * 2 - n.y, lz: q.z * 2 - n.z };
        const F = this.headFrom;
        const R = v.deadRest ?? F;
        this.head.position.set(lerp(F.x, R.x, k), lerp(F.y, R.y, k) + Math.sin(m * Math.PI) * 7 * (1 - m), lerp(F.z, R.z, k));
        this.head.lookAt(lerp(F.lx, R.lx, k), lerp(F.ly, R.ly, k), lerp(F.lz, R.lz, k));
      }
    }
    const head = this.head.position;
    const ph = alive && !film ? c.ph : null;
    const volley = alive && !film && c.v > 0;
    let open = 0.08 + Math.sin(rt * 1.7) * 0.03 + broken * 0.02;
    if (ph === 'rear') open = 0.25 + c.k * 0.6;
    else if (ph === 'hit') open = 0.85;
    else if (ph === 'stuck') open = 0.42;
    if (volley) open = Math.max(open, 0.3 + (1 - c.v / COIL.volley.wind) * 0.55);
    if (!alive) open = 0.02; // shut, and it stays shut
    if (film) open = film.jaw ?? open;
    this.jawOpen = lerp(this.jawOpen, open, damp(14, dt));
    this.jaw.rotation.x = this.jawOpen;
    const volleyK = volley ? 1 - c.v / COIL.volley.wind : 0;
    this.maw.material.opacity = ph === 'rear' || ph === 'hit' ? 0.3 + c.k * 0.7 : volley ? 0.25 + volleyK * 0.75 : 0;
    this.maw.scale.setScalar(volley ? 12 + volleyK * 16 : 14);
    // Its eyes are two stars until it means to hurt someone. Then they're the warning color.
    const eye = ph === 'rear' ? 2.5 + c.k * 4 : volley ? 2 + volleyK * 2.5 : 1;
    const angry = ph === 'rear' || ph === 'hit' || volley;
    this.eyeAnger = lerp(this.eyeAnger ?? 0, angry ? 1 : 0, damp(angry ? 18 : 5, v.realDt));
    const ek = this.eyeAnger;
    const star = this.paint.at(head.y).fleck;
    const eR = lerp(star[0], 1, ek); const eG = lerp(star[1], 0.17, ek); const eB = lerp(star[2], 0.69, ek);
    // In a film it isn't about to hurt anyone. No stars: only two small dull eyes in a tired head.
    this.eyeMat.color.setRGB(eR, eG, eB).multiplyScalar(film ? 0.5 : alive ? lerp(2.4, 3.2 * eye, ek) : 0.2);
    this.eyeHalos.forEach((h) => {
      h.material.color.setRGB(eR, eG, eB);
      h.material.opacity = film ? 0 : alive ? lerp(0.6, 0.95, ek) : 0;
      h.scale.setScalar(lerp(10, 15, ek));
    });
    this.headMat.userData.heat.value = alive ? Math.max(warn * 0.5, ph === 'rear' ? c.k * 0.55 : ph === 'hit' ? 0.55 : 0, volleyK * 0.5) : 0;

    // A strike coming: mark where it lands, and show the line it will take.
    if (ph === 'rear' || ph === 'hit') {
      const S = COIL.strike;
      const locked = ph === 'hit' || c.k > 1 - S.lock / S.rear;
      const fill = ph === 'hit' ? 1 : Math.min(1, c.k);
      const y = ps.ty + 0.12;
      const ringK = locked ? 1.5 : 1.25;
      this.rainRings.put(S.radius, 0, 0, 0, 0, -S.radius, 0, 1, 0, ps.tx, y, ps.tz, ringK, (locked ? 1 : 0.17) * ringK, (locked ? 1 : 0.69) * ringK);
      this.strikeFill.visible = true;
      this.strikeFill.position.set(ps.tx, y, ps.tz);
      this.strikeFill.scale.set(S.radius * fill, S.radius * fill, 1);
      this.strikeFill.material.opacity = locked ? 0.5 : 0.3;
      this.strikeWall.visible = true;
      this.strikeWall.position.set(ps.tx, ps.ty, ps.tz);
      this.strikeWall.scale.set(S.radius, 0.8 + fill * 1, S.radius);
      this.strikeWall.material.opacity = locked ? 0.24 : 0.12;
      const dx = ps.tx - head.x;
      const dy = y - head.y;
      const dz = ps.tz - head.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      this.strikeBeam.visible = true;
      this.strikeBeam.position.set(head.x + dx / 2, head.y + dy / 2, head.z + dz / 2);
      vA.set(dx / len, dy / len, dz / len);
      this.strikeBeam.quaternion.setFromUnitVectors(WORLD_UP, vA);
      const w = locked ? 0.3 : 0.1;
      this.strikeBeam.scale.set(w, len, w);
    }

    // The death: a run of explosions from the tail up the body.
    if (!alive && v.coilBooms.length) {
      while (v.coilBooms.length && v.coilBooms[0].at <= (v.coilFall ?? 0)) {
        const b = v.coilBooms.shift();
        if (v.scenes?.film) continue; // a film's cut to the door, or to its head
        coilPoint(b.seg, ct, q, ps);
        const f = Math.max(0, (v.coilFall ?? 0) - deadLetGo(b.seg));
        const y = q.y - f * f * 7;
        const r = coilRadius(b.seg);
        v.spark(q.x, y, q.z, 0xff2bb0, r * 2 + 4, 0.5);
        v.burst(q.x, y, q.z, r * 1.2 + 2, 0xff2bb0, 0.18);
        v.sprayShards(q.x, y, q.z, 12, 22, 0.42, 0xd6ccb4, 1, 1.5);
        v.sprayShards(q.x, y, q.z, 7, 18, 0.2, 0xff2bb0, 3, 0.6);
        v.kick(0.12);
      }
    }
  }
}
