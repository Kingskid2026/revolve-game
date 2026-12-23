// The 3D view: atmosphere by height, third-person camera, actors, rope, drones,
// bones, the Coil, and hit effects.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '/shared/config.js';
import { rayLevel } from '/shared/sim.js';
import { coilBack, coilFrame, coilPoint, coilRadius, coilSurface } from '/shared/coil.js';
import { buildWorld, toroGeometry, sealGeometry } from './world.js';
import { figureQuality, makeClimber, summitSeat } from './climber.js';
import { EndingPainting } from './ending.js';
import { EnemyView, deadLetGo } from './enemies.js';
import { makeProps } from './scene-props.js';
import { snapHarpoonAim } from './aim.js';
import { Look, OPEN_KEY } from './look.js';
import { paintLantern, skyMaterial } from './sky.js';
import { Painted } from './painted.js';
import { CombatFx } from './combat.js';
import { CoopFx } from './coop.js';
import { onHeroReady, paintFoxes } from './climber.js';
import { Cinema } from './cinema.js';
import { MARK, PaintMarks, asPaint, beaconTexture, fleckMesh, paintedBone, paintedRope } from './paint-fx.js';
import { hardLandFx } from './falls.js';

const P = CONFIG.player;
const UP = new THREE.Vector3(0, 1, 0);
const COIL = CONFIG.coil;
const RQ = {};
const RP = {};
const RF = {};
const RU = new THREE.Vector3(0, 1, 0);
const RV = new THREE.Vector3();
const RT = new THREE.Quaternion();
const NO_CARRY = Object.freeze({ x: 0, y: 0, z: 0 });
const lerp = (a, b, k) => a + (b - a) * k;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const lerpAngle = (a, b, k) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
};
const col = (hex) => new THREE.Color(hex);
const realTime = () => performance.now() / 1000;

// The whole climb is one continuous change of atmosphere, keyed by camera height.
export const KEYS = [
  // The street: dark foreground, cyan air behind, one warm light.
  { y: -5, top: col(0x0a2440), low: col(0x3fa2b4), fog: col(0x2e8096), near: 7, far: 205, hemi: col(0x6f9cc4), hemiLow: col(0x1c2a36), hemiI: 1.0, sun: col(0x7a9ac8), sunI: 0.36, cloud: col(0x31455e), cloudMid: col(0x2a3a52), cloudLow: col(0x24344c), horizon: col(0x2e8096), ridge: col(0x07121e), fadeL: -10, fadeH: 95, air: col(0x62e4ee), airI: 0.62, ambient: col(0x3a5068), lightGain: 1.0, rim: col(0x62c8ff), rimI: 0.75, pool: col(0xffb078), poolI: 0.8, rain: 1, bloom: 0.62 },
  { y: 28, top: col(0x10284a), low: col(0x4f92a8), fog: col(0x3f788e), near: 9, far: 175, hemi: col(0x8aa4c0), hemiLow: col(0x3c3234), hemiI: 1.3, sun: col(0xa0a8c0), sunI: 0.6, cloud: col(0x4c5a6c), cloudMid: col(0x3c4a60), cloudLow: col(0x303e54), horizon: col(0x38647a), ridge: col(0x101c2c), fadeL: 0, fadeH: 110, air: col(0x58b4c8), airI: 0.32, ambient: col(0x3a5068), lightGain: 0.9, rim: col(0x8ad0ff), rimI: 0.6, pool: col(0xffb078), poolI: 0.7, rain: 0.9, bloom: 0.52 },
  // A rosy dusk where rain gives way to the haze.
  { y: 50, top: col(0x302c44), low: col(0xb88a78), fog: col(0x9c7468), near: 10, far: 140, hemi: col(0xc4a090), hemiLow: col(0x4a342e), hemiI: 1.3, sun: col(0xffa468), sunI: 1.3, cloud: col(0xc89c84), cloudMid: col(0x9e7c74), cloudLow: col(0x665662), horizon: col(0x9c7468), ridge: col(0x3a2a30), fadeL: 10, fadeH: 150, air: col(0xffb080), airI: 0.2, ambient: col(0x4a4048), lightGain: 0.7, rim: col(0xffc8a0), rimI: 0.42, pool: col(0xffc090), poolI: 0.45, rain: 0.35, bloom: 0.42 },
  // The Haze: pastel amber, grey-mauve overhead.
  { y: 68, top: col(0x8a8590), low: col(0xf0c49a), fog: col(0xe8b890), near: 16, far: 172, hemi: col(0xf0c8a8), hemiLow: col(0x8c5e48), hemiI: 1.3, sun: col(0xffc890), sunI: 2.0, cloud: col(0xf8dcbe), cloudMid: col(0xdfae8e), cloudLow: col(0x8f7a80), horizon: col(0xecbe96), ridge: col(0x5a3c38), fadeL: 0, fadeH: 150, air: col(0xffd8a8), airI: 0.3, ambient: col(0x4a4048), lightGain: 0.5, rim: col(0xfff0d8), rimI: 0.3, pool: col(0xfff0d0), poolI: 0.28, rain: 0, bloom: 0.32 },
  { y: 96, top: col(0xb0a0a4), low: col(0xf6d4b0), fog: col(0xf4d0ac), near: 12, far: 142, hemi: col(0xffe0c4), hemiLow: col(0xa87858), hemiI: 1.4, sun: col(0xffd8a8), sunI: 2.1, cloud: col(0xffeeda), cloudMid: col(0xeec4a0), cloudLow: col(0xc09a8c), horizon: col(0xf6d4b0), ridge: col(0x7a5448), fadeL: 15, fadeH: 150, air: col(0xfff0d8), airI: 0.22, ambient: col(0x4a4048), lightGain: 1.2, rim: col(0xfff0d8), rimI: 0.25, pool: col(0xfff0d0), poolI: 0.22, rain: 0, bloom: 0.3 },
  // Inside the cloud deck: nothing but pale light, for a moment.
  { y: 101, top: col(0xfff2e2), low: col(0xfff2e2), fog: col(0xfff2e2), near: 1, far: 36, hemi: col(0xfff2e2), hemiLow: col(0xe8c8b0), hemiI: 1.6, sun: col(0xfff0e0), sunI: 2.0, cloud: col(0xfff2e2), cloudMid: col(0xfff2e2), cloudLow: col(0xfff2e2), horizon: col(0xfff2e2), ridge: col(0xe8d0c0), fadeL: 90, fadeH: 200, air: col(0xffffff), airI: 0, ambient: col(0x4a4048), lightGain: 1, rim: col(0xffffff), rimI: 0.2, pool: col(0xffffff), poolI: 0.2, rain: 0, bloom: 0.4 },
  // Break through: deep blue, hard white, stars.
  { y: 106, top: col(0x0f1c50), low: col(0x6e96d8), fog: col(0x9db6de), near: 70, far: 500, hemi: col(0xc0d0f0), hemiLow: col(0x8c98b8), hemiI: 1.3, sun: col(0xfff2dc), sunI: 2.4, cloud: col(0xf6f2ec), cloudMid: col(0xb9bccb), cloudLow: col(0x6a7fae), horizon: col(0xa9c0e4), ridge: col(0x2c3c70), fadeL: 90, fadeH: 280, air: col(0xffffff), airI: 0, ambient: col(0x4a4048), lightGain: 1, rim: col(0xdce8ff), rimI: 0.42, pool: col(0xdce8ff), poolI: 0.3, rain: 0, bloom: 0.36 },
  { y: 135, top: col(0x09123a), low: col(0x4f76bc), fog: col(0x8ea6d0), near: 80, far: 540, hemi: col(0xb0c2e8), hemiLow: col(0x7c88a8), hemiI: 1.15, sun: col(0xf8f4e8), sunI: 2.3, cloud: col(0xece9e4), cloudMid: col(0xa6aabc), cloudLow: col(0x5a6c9c), horizon: col(0x90aad8), ridge: col(0x202c58), fadeL: 90, fadeH: 280, air: col(0xffffff), airI: 0, ambient: col(0x4a4048), lightGain: 1, rim: col(0xc8d8ff), rimI: 0.5, pool: col(0xc8d8ff), poolI: 0.32, rain: 0, bloom: 0.4 },
  { y: 175, top: col(0x040820), low: col(0x2c4480), fog: col(0x6c82ae), near: 90, far: 580, hemi: col(0x9ab0dc), hemiLow: col(0x606c90), hemiI: 1.0, sun: col(0xeaf0ff), sunI: 2.1, cloud: col(0xdedde0), cloudMid: col(0x9096ac), cloudLow: col(0x4a5a8a), horizon: col(0x5c74a8), ridge: col(0x161e44), fadeL: 90, fadeH: 280, air: col(0xffffff), airI: 0, ambient: col(0x4a4048), lightGain: 1, rim: col(0xb8ccff), rimI: 0.55, pool: col(0xb8ccff), poolI: 0.34, rain: 0, bloom: 0.44 },
];

function sampleKeys(y) {
  let i = 0;
  while (i < KEYS.length - 2 && y > KEYS[i + 1].y) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const k = Math.max(0, Math.min(1, (y - a.y) / (b.y - a.y)));
  const s = k * k * (3 - 2 * k);
  return { a, b, s };
}

const glowTexture = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,255,255,.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
// Brief reality-break: slices shift and colors split, while the frame stays readable.
const GlitchShader = {
  uniforms: { tDiffuse: { value: null }, amount: { value: 0 }, time: { value: 0 }, ink: { value: 0 }, tBrush: { value: null }, uPaint: { value: 0 }, uWarp: { value: 0 }, uOff: { value: new THREE.Vector2() } },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader: `
    varying vec2 vUv; uniform sampler2D tDiffuse,tBrush; uniform float amount,time,ink,uPaint,uWarp; uniform vec2 uOff;
    float h(float n){return fract(sin(n)*43758.5453);}
    void main(){
      vec2 uv=vUv;
      if(amount>0.001){
        float band=floor(uv.y*18.+time*30.);
        float on=step(.62,h(band+floor(time*24.)));
        uv.x+=on*(h(band)-.5)*.12*amount*(1.-.8*step(.001,uPaint));
      }
      // The whole frame sits on the same canvas: every edge is nudged along a brush's grain
      // and takes its ridges of light, and under it all the weave. One lookup.
      float brushed=1.;
      vec3 br=vec3(.5);
      if(uPaint>.001){
        br=texture2D(tBrush,vUv*vec2(1.78,1.)*1.25+uOff).rgb;
        // A hit shudders through the wet paint, along its grain.
        uv+=(br.gr-.5)*(.0016*uWarp+.02*amount);
        float weave=sin(gl_FragCoord.x*1.9)*sin(gl_FragCoord.y*1.9);
        brushed=1.+((br.g-.5)*.07+weave*.012)*uPaint;
      }
      // A little print misregistration toward the page's edges, always on.
      vec2 dd=vUv-.5;
      float s=mix(.012,.004,step(.001,uPaint))*amount+.0016*smoothstep(.12,.62,dot(dd,dd)*2.);
      vec3 c=vec3(texture2D(tDiffuse,uv+vec2(s,0.)).r,texture2D(tDiffuse,uv).g,texture2D(tDiffuse,uv-vec2(s,0.)).b);
      vec2 d=vUv-.5;
      c*=(1.-dot(d,d)*.55)*brushed;
      // The biggest hits get a few frames of hard ink: light or black, nothing between.
      // It stays out of the middle of the picture, where the blow and the climber are.
      if(ink>.001){float l=dot(c,vec3(.3,.59,.11))+(br.r-.5)*.34;float keep=smoothstep(.12,.44,length(d*vec2(1.5,1.)));c=mix(c,step(.33,l)*vec3(.94,.86,.74)+step(l,.33)*vec3(.05,.02,.12),ink*keep*.62);}
      // A little noise hides banding in the dark gradients.
      c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/128.;
      gl_FragColor=vec4(c,1.);
    }`,
};

// The ink line: a dark edge wherever depth jumps, thin and broken a little like a pen,
// fading with distance so the far city still dissolves into the air. Runs before bloom,
// so glowing things bleed over their outlines. Reads depth only: one fullscreen pass.
const InkShader = {
  uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, uPx: { value: new THREE.Vector2() }, uNear: { value: 0.1 }, uFar: { value: 2200 }, uMix: { value: 1 }, uInkColor: { value: new THREE.Color(0.014, 0.012, 0.03) }, uContour: { value: 0 }, uContourColor: { value: new THREE.Color(0.006, 0.012, 0.07) } },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader: `
    varying vec2 vUv;uniform sampler2D tDiffuse,tDepth;uniform vec2 uPx;uniform float uNear,uFar,uMix,uContour;uniform vec3 uInkColor,uContourColor;
    float lin(float d){return uNear*uFar/(uFar-d*(uFar-uNear));}
    void main(){
      vec4 c=texture2D(tDiffuse,vUv);
      float d0=texture2D(tDepth,vUv).r;
      float z=lin(d0);
      // A second-difference test, so flat surfaces at a slant stay clean.
      float l=lin(texture2D(tDepth,vUv-vec2(uPx.x,0.)).r);
      float r=lin(texture2D(tDepth,vUv+vec2(uPx.x,0.)).r);
      float u=lin(texture2D(tDepth,vUv+vec2(0.,uPx.y)).r);
      float b=lin(texture2D(tDepth,vUv-vec2(0.,uPx.y)).r);
      float edge=max(abs(l+r-2.*z),abs(u+b-2.*z))/max(z,.5);
      float line=smoothstep(.012,.05,edge);
      // Lines go with the air: strong close up, gone by the far city.
      line*=1.-smoothstep(26.,120.,z);
      // Light eats the line, the way bloom does on film.
      float lum=dot(c.rgb,vec3(.3,.59,.11));
      line*=1.-smoothstep(.9,2.2,lum);
      vec3 inked=mix(c.rgb,uInkColor,line*.82*uMix);
      // A thick contour in each level's own dark around anything standing in front of the
      // distance, the way a painter separates a shape. Laid on the far side only.
      if(uContour>.003&&z>18.){
        vec2 o=uPx*3.;
        float n=min(min(lin(texture2D(tDepth,vUv-vec2(o.x,0.)).r),lin(texture2D(tDepth,vUv+vec2(o.x,0.)).r)),min(lin(texture2D(tDepth,vUv+vec2(0.,o.y)).r),lin(texture2D(tDepth,vUv-vec2(0.,o.y)).r)));
        float k=smoothstep(.1,.32,(z-n)/z)*(1.-smoothstep(60.,170.,n));
        inked=mix(inked,uContourColor,k*.9*uContour);
      }
      gl_FragColor=vec4(inked,c.a);
    }`,
};

// Being pulled: the rope in your hands, as far as the figure and the line are concerned.
const pullLine = (L) => (L ? { x: L.x, y: L.y + P.chest, z: L.z, hang: false, pulling: true } : null);

export class View {
  constructor(root, { meId, colors, level }) {
    this.meId = meId;
    this.colors = colors;
    this.level = level;
    this.root = root;
    // No antialias on the page's own buffer: all it ever receives is the finished picture on a
    // fullscreen quad, and the composer has its own samples. It only cost memory and a resolve.
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer = renderer;
    // Asking the driver about each shader after compiling makes the whole compile synchronous.
    // Keep the checks where someone can read them; a player's browser doesn't need them.
    renderer.debug.checkShaderErrors = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    this.ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(this.ratio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    root.prepend(renderer.domElement);

    const scene = new THREE.Scene();
    this.scene = scene;
    scene.fog = new THREE.Fog(0x000000, 10, 100);
    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 2200);
    this.fov = 70;

    this.skyU = { top: { value: col(0) }, low: { value: col(0) } };
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 24, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: this.skyU,
      vertexShader: 'varying vec3 p;void main(){p=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec3 p;uniform vec3 top,low;void main(){float t=smoothstep(-.12,.5,p.y);gl_FragColor=vec4(mix(low,top,t),1.);}',
    }));
    scene.add(this.sky);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.position.set(-40, 80, 60);
    scene.add(this.hemi, this.sun);

    const world = buildWorld(level);
    this.world = world;
    scene.add(world.group);
    // The painted dome costs a few lookups a pixel, so it draws last and only shows through.
    this.sky.material.dispose();
    this.sky.material = skyMaterial(world.U, this.skyU);
    this.sky.renderOrder = 2;

    // Stars and a moon, visible once you're above the clouds.
    const pts = [];
    for (let i = 0; i < 1400; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(1400);
      if (v.y > 60) pts.push(v);
    }
    this.stars = new THREE.Points(new THREE.BufferGeometry().setFromPoints(pts), new THREE.PointsMaterial({ color: 0xffffff, size: 1.5, sizeAttenuation: false, fog: false, transparent: true, opacity: 0, depthWrite: false }));
    scene.add(this.stars);
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(110, 32, 20), new THREE.MeshBasicMaterial({ color: 0xa8b8d8, fog: false, transparent: true, opacity: 0 }));
    this.moon.position.set(300, 480, -760);
    scene.add(this.moon);

    this.look = new Look(scene, world);
    this.painted = new Painted(world, this.look, level);
    world.bake(renderer);
    this.painted.bake(renderer);
    this.marks = new PaintMarks(renderer, scene);
    this.painting = new EndingPainting(this);
    this.markColor = new THREE.Color();
    paintFoxes(renderer, world.U);

    // Lanterns: a stone shrine lantern at each checkpoint, a warm pool of light.
    const toroGeo = toroGeometry();
    const toroMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.lanterns = level.sections.map((s) => {
      const g = new THREE.Group();
      g.position.set(s.lantern.x, s.lantern.y, s.lantern.z);
      const body = new THREE.Mesh(toroGeo, toroMat);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 0.46), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a40).multiplyScalar(0.5), toneMapped: false }));
      lamp.position.y = 1.65;
      if (s.lantern.y > 100) paintLantern(body, lamp, world.U);
      g.add(body, lamp);
      scene.add(g);
      return { group: g, lamp, halo: this.marks.world.take() };
    });
    // The beacon: a tall column of light over the lantern the team is heading for, and
    // bold rings on the next hook points. One mesh and four sprites, no extra passes.
    this.beaconH = 170;
    this.beaconMat = new THREE.MeshBasicMaterial({ map: beaconTexture(), color: new THREE.Color(0xffa850).multiplyScalar(1.15), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
    this.beacon3 = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, this.beaconH, 14, 1, true), this.beaconMat);
    this.beacon3.visible = false;
    this.beacon3.frustumCulled = false;
    this.beacon3.renderOrder = 4;
    scene.add(this.beacon3);
    this.hookSprites = [0, 1, 2].map(() => this.marks.over.take());
    this.hookColor = new THREE.Color(0x2fe6f4);
    this.lanternLight = new THREE.PointLight(0xff9a50, 90, 26, 1.6);
    scene.add(this.lanternLight);

    // The seal: a ring of neon at the ceiling of an uncleared section, hung with bars.
    this.seal = new THREE.Mesh(sealGeometry(), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2bb0).multiplyScalar(1.15), toneMapped: false, fog: false }));
    this.seal.rotation.x = Math.PI / 2;
    scene.add(this.seal);

    // Where you'll come down, shown whenever you're in the air.
    this.landing = this.marks.world.take();
    this.landingK = 0;
    this.landingAt = new THREE.Vector3();
    this.landingSize = 1;
    this.landingColor = new THREE.Color(0xfff0dc);
    this.rimU = { value: new THREE.Color() };
    this.rimmed = new WeakSet();

    this.players = new Map();
    this.drones = new Map();
    this.states = [];
    this.fxColor = new THREE.Color();
    this.buildBones();
    this.glowTexture = glowTexture;
    this.enemyView = new EnemyView(this);
    this.props = makeProps(this);
    this.buildFx();
    this.combat = new CombatFx(this);
    this.coop = new CoopFx(this);
    onHeroReady(() => this.swapClimbers());

    this.shake = 0;
    this.glitch = 0;
    this.ink = 0;
    this.stopT = 0;
    this.catchT = 0;
    this.heldPos = { x: 0, y: 0, z: 0 };
    this.worldT = null;
    this.realDt = 1 / 60;
    this.rumble = 0;
    this.focus = new THREE.Vector3(level.spawn.x, level.spawn.y + 1.5, level.spawn.z);
    this.camPos = new THREE.Vector3(level.spawn.x, level.spawn.y + 3, level.spawn.z + 5);
    this.boom = 5.5;
    this.aim = new THREE.Vector3();
    this.aimLive = 'idle';
    this.camDir = new THREE.Vector3();
    this.elapsed = 0;
    this.endT = 0;

    const size = new THREE.Vector2(window.innerWidth, window.innerHeight);
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, this.camera));
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height);
    this.inkPass = new ShaderPass(InkShader);
    this.inkPass.uniforms.uNear.value = this.camera.near;
    this.inkPass.uniforms.uFar.value = this.camera.far;
    this.inkPass.needsSwap = true;
    this.inkPass.render = ((orig) => function render(r, writeBuffer, readBuffer, dt, mask) {
      this.uniforms.tDepth.value = readBuffer.depthTexture;
      this.uniforms.uPx.value.set(1 / readBuffer.width, 1 / readBuffer.height);
      orig.call(this, r, writeBuffer, readBuffer, dt, mask);
    })(this.inkPass.render);
    this.composer.addPass(this.inkPass);
    this.bloom = new UnrealBloomPass(size.clone().multiplyScalar(0.5), 0.5, 0.45, 1);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.glitchPass = new ShaderPass(GlitchShader);
    this.composer.addPass(this.glitchPass);
    this.cinema = new Cinema(this);

    this.fps = 60;
    this.frames = 0;
    this.fpsT = 0;
    this.slowFor = 0;
    window.addEventListener('resize', () => this.onResize());
  }

  onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  buildBones() {
    const g = new THREE.CapsuleGeometry(0.07, 0.4, 3, 6);
    this.boneMesh = new THREE.InstancedMesh(g, paintedBone(this.world.U, 0xfff2da, { instanced: true }), 80);
    this.boneMesh.count = 0;
    this.boneMesh.frustumCulled = false;
    this.scene.add(this.boneMesh);
  }

  buildFx() {
    // Sparks and bursts and rings are slots in the painted marks: one draw each way, however many.
    this.sparks = Array.from({ length: 28 }, () => ({ slot: this.marks.world.take(), life: 0, max: 0.3, size: 1, x: 0, y: 0, z: 0, cell: MARK.FLARE, color: new THREE.Color(), roll: 0 }));
    this.sparkIdx = 0;

    // Flecks: everything that breaks off anything. One draw call.
    const N = 260;
    this.shardMesh = fleckMesh(this.marks.tex, N);
    this.shardMesh.instanceMatrix.array.fill(0);
    this.shardMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.shardMesh.visible = false;
    this.scene.add(this.shardMesh);
    this.shards = Array.from({ length: N }, () => ({ life: 0 }));
    this.shardIdx = 0;
    this.shardLive = 0;

    this.bursts = [0, 1, 2, 3].map(() => ({ slot: this.marks.over.take(), x: 0, y: 0, z: 0, color: new THREE.Color(), t: 0, max: 0.14, size: 1, roll: 0 }));
    this.burstIdx = 0;
    this.rings = [0, 1, 2].map(() => ({ slot: this.marks.over.take(), x: 0, y: 0, z: 0, color: new THREE.Color(), t: 0, max: 0.35, size: 8, flat: false, roll: 0 }));
    this.ringIdx = 0;
  }

  // Keeps its place on screen instead of its size in the world when it's close to the lens, so
  // no mark ever covers what you're looking at. CONFIG.fx.burstMaxCover is the share of the height.
  coverAt(x, y, z) {
    const c = this.camera.position;
    return Math.tan((this.camera.fov * Math.PI) / 360) * Math.hypot(x - c.x, y - c.y, z - c.z) * CONFIG.fx.burstMaxCover;
  }

  spark(x, y, z, color, size = 3, max = 0.3, cell = MARK.FLARE) {
    const p = this.sparks[this.sparkIdx];
    this.sparkIdx = (this.sparkIdx + 1) % this.sparks.length;
    Object.assign(p, { x, y, z, size, life: max, max, cell, roll: Math.random() * 6.28 });
    asPaint(p.color.set(color));
  }

  // A curl of dust, or cloud, or steam off something. Drawn from the same paint as the rest.
  puff(x, y, z, size, color = 0xb8b0c0, max = 0.45) {
    this.spark(x, y, z, color, size, max, MARK.DUST);
  }

  // One piece of something. sx, sy, sz are its shape, so a wing stays long and thin.
  shard(x, y, z, vx, vy, vz, sx, sy, sz, color, k = 1, life = 0.8, gravity = 26) {
    const index = this.shardIdx;
    const p = this.shards[index];
    this.shardIdx = (index + 1) % this.shards.length;
    if (p.life <= 0) this.shardLive += 1;
    // A fleck is a stroke: its long side is its length, the next its width. Small long ones fly
    // along their own path, and anything bigger tumbles, the way a piece of something would.
    const len = Math.max(sx, sy, sz);
    const wide = sx + sy + sz - len - Math.min(sx, sy, sz);
    Object.assign(p, { x, y, z, vx, vy, vz, len, wide, along: len > wide * 2 && len < 0.9, seed: Math.random(), life, max: life, gravity, rx: Math.random() * 6, ry: Math.random() * 6, wx: (Math.random() - 0.5) * 22, wy: (Math.random() - 0.5) * 22 });
    asPaint(this.fxColor.set(color).multiplyScalar(k));
    this.shardMesh.setColorAt(index, this.fxColor);
    this.shardMesh.instanceColor.needsUpdate = true;
  }

  sprayShards(x, y, z, n, speed, size, color, k = 1, life = 0.5, kx = 0, kz = 0) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = Math.random() * 2 - 0.6;
      const v = speed * (0.5 + Math.random() * 0.8);
      const sz = size * (0.5 + Math.random());
      this.shard(x, y, z, Math.sin(a) * v + kx, up * v * 0.7, Math.cos(a) * v + kz, sz * 0.5, sz * 0.5, sz * 1.8, color, k, life * (0.6 + Math.random() * 0.6));
    }
  }

  // A drone comes apart: wings, hull, a burning eye, sparks. Pieces fly from the blow.
  breakDrone(x, y, z, kx, kz, big) {
    const f = big ? 13 : 8;
    const px = kx * f;
    const pz = kz * f;
    const side = { x: -kz || 1, z: kx };
    for (const s of [-1, 1]) {
      this.shard(x + side.x * s * 0.6, y, z + side.z * s * 0.6, px + side.x * s * 7, 5 + Math.random() * 3, pz + side.z * s * 7, 1.05, 0.05, 0.2, 0x1a1626, 1, 1.05);
    }
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + Math.random();
      this.shard(x, y, z, px + Math.sin(a) * 6, 2 + Math.random() * 8, pz + Math.cos(a) * 6, 0.36, 0.26, 0.42, 0x221c32, 1, 1.1);
    }
    this.shard(x, y, z, px * 1.4, 9, pz * 1.4, 0.2, 0.2, 0.2, 0xff2bb0, 4, 0.9);
    this.sprayShards(x, y, z, big ? 18 : 11, 15, 0.13, 0xff2bb0, 3, 0.45, px * 0.5, pz * 0.5);
    this.sprayShards(x, y, z, 6, 12, 0.12, 0xfff4e0, 2.4, 0.35, px * 0.4, pz * 0.4);
  }

  burst(x, y, z, size, color = 0xff2bb0, max = 0.14) {
    const b = this.bursts[this.burstIdx];
    this.burstIdx = (this.burstIdx + 1) % this.bursts.length;
    Object.assign(b, { x, y, z, size, t: max, max, roll: Math.random() * 6.28 });
    asPaint(b.color.set(color));
  }

  ring(x, y, z, size, color = 0xffffff, max = 0.35, flat = false) {
    const r = this.rings[this.ringIdx];
    this.ringIdx = (this.ringIdx + 1) % this.rings.length;
    Object.assign(r, { x, y, z, size, t: max, max, flat, roll: Math.random() * 6.28 });
    asPaint(r.color.set(color));
  }

  stop(seconds) {
    this.stopT = Math.max(this.stopT, seconds);
    this.catchT = 0.14;
  }

  // ---- actors ----
  makeActor(p) {
    const climber = makeClimber({ slot: p.slot, maskColor: this.colors[p.slot] ?? 0xf2efe6 });
    const group = climber.root;
    this.scene.add(group);

    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 1, 6), paintedRope(p.slot ? 0xff9a50 : 0x3ff2ff));
    rope.visible = false;
    this.scene.add(rope);
    const tip = new THREE.Object3D();
    tip.visible = false;
    tip.slot = this.marks.world.take();
    tip.tint = asPaint(new THREE.Color(p.slot ? 0xff9a50 : 0x3ff2ff));
    this.scene.add(tip);

    let label = null;
    if (p.id !== this.meId && p.name) {
      label = document.createElement('div');
      label.className = p.slot ? 'label s1' : 'label s0';
      label.textContent = p.name;
      document.getElementById('labels').appendChild(label);
    }
    return { group, climber, rope, tip, label, ropeLen: 0 };
  }

  // The GLB arrived after the game had started, or before: same thing.
  swapClimbers() {
    for (const a of this.players.values()) {
      this.scene.remove(a.group);
      a.climber = makeClimber({ slot: a.data?.slot ?? 0, maskColor: this.colors[a.data?.slot ?? 0] ?? 0xf2efe6 });
      a.group = a.climber.root;
      a.rimDone = false;
      this.scene.add(a.group);
    }
    this.combat.warmFrames = 2;
  }

  removePlayer(id) {
    const a = this.players.get(id);
    if (!a) return;
    this.marks.world.give(a.tip.slot);
    this.scene.remove(a.group, a.rope, a.tip);
    a.label?.remove();
    this.players.delete(id);
  }

  pushState(msg) {
    msg.at = performance.now();
    this.states.push(msg);
    if (this.states.length > 8) this.states.shift();
    const seen = new Set();
    for (const p of msg.players) {
      seen.add(p.id);
      if (!this.players.has(p.id)) this.players.set(p.id, this.makeActor(p));
      this.players.get(p.id).data = p;
    }
    for (const id of this.players.keys()) if (!seen.has(id)) this.removePlayer(id);

    this.enemyView.pushState(msg);

    const c = msg.coil;
    this.coilState = c;
    if (c && this.coilLocalT === undefined) this.coilLocalT = c.t;
    if (c && this.coilClock == null) this.coilLocalT = lerp(this.coilLocalT ?? c.t, c.t, 0.25);
    this.capY = msg.capY;
    this.section = msg.section;
    this.lantern = msg.lantern;
    this.boneData = msg.bones;
  }

  // ---- events ----
  // m: the predicted mover, at the step the thing happened on.
  onLocal(what, m) {
    this.cinema.onLocal(what);
    if (what === 'land') this.kick(0.18);
    if (what === 'hardLand' && m) {
      // Your own hard landing, felt on the frame you hit, not a round trip later. The server's
      // event for it is then only for your partner's screen.
      this.hardLandAt = performance.now();
      hardLandFx(this, { x: m.x, y: m.y, z: m.z, drop: (m.fy ?? m.y) - m.y }, true);
    }
    if (what === 'rideLand') {
      // Down on its back: a jolt through the legs and a puff of bone dust.
      this.kick(0.3);
      this.rideDip = 1;
      const p = this.heldPos;
      this.ring(p.x, p.y + 0.15, p.z, 5, 0xfff4e0, 0.3, true);
      this.sprayShards(p.x, p.y + 0.3, p.z, 8, 6, 0.12, 0xd6ccb4, 1.4, 0.3);
    }
    if (what === 'grab') this.kick(0.1);
    if (what === 'vault') this.kick(0.05);
  }

  kick(amount) {
    // Calm (cinema.js) softens the shake as well as the film.
    this.shake = Math.min(1, this.shake + amount * (this.cinema?.calm ? 0.4 : 1));
  }

  // The camera follows the blade for a couple of frames: right, up, in meters on the screen.
  nudge(x, y) {
    const k = this.cinema?.calm ? 0.4 : 1;
    this.nudgeX = x * k;
    this.nudgeY = y * k;
    this.nudgeT = 0.06;
  }

  onEvent(ev) {
    if (ev.type === 'coilRise' && this.scenes?.owns('coilRise')) {
      // A film shows this. Only what's being told about it needs to hear.
      this.enemyView.onEvent(ev);
      this.coop.onEvent(ev);
      return;
    }
    this.cinema.onEvent(ev);
    this.enemyView.onEvent(ev);
    this.coop.onEvent(ev);
    const mine = ev.by === this.meId;
    const at = (id) => this.players.get(id)?.group.position;
    if (this.combat.onEvent(ev)) return;
    if (ev.type === 'hit') {
      this.combat.onHit(ev);
    } else if (ev.type === 'death') {
      // EnemyView has already broken it apart. This is how it lands on the player.
      const big = ev.slam || ev.hitType === 'launcher' || ev.hitType === 'air';
      if (mine) {
        // The last one of a wave lands hardest: that's the fight over.
        this.stop(ev.last ? 0.28 : big ? 0.19 : 0.13);
        // The end of a fight: the impact frame (cinema.js), or with calm on, the ink flash. Never
        // both, and only a touch of glitch under the print, or it reads as a noisy photocopy.
        const printed = ev.last && this.cinema.impact?.();
        this.glitch = Math.max(this.glitch, printed ? 0.12 : ev.last ? 0.7 : big ? 0.55 : 0.34);
        this.kick(ev.last ? 1 : big ? 0.75 : 0.5);
        if (ev.last && !printed) this.ink = 1; // kept for the end of a fight, or every kill would be a flash
        // And a ring in the deep of the sibling who did it.
        if (ev.last) this.ring(ev.x, ev.y, ev.z, 14, this.players.get(ev.by)?.data?.slot === 1 ? 0xe0481a : 0x16a9bd, 0.42);
        this.combat.tick(true);
      } else {
        this.glitch = Math.max(this.glitch, 0.2);
        this.kick(0.12);
      }
    } else if (ev.type === 'impact' && ev.slam) {
      if (ev.player === this.meId) {
        this.glitch = Math.max(this.glitch, 0.34);
        this.kick(0.5);
      }
    } else if (ev.type === 'hurt' && ev.target === this.meId) {
      // You feel a big one in the hands, in proportion to how much of you it took.
      this.glitch = Math.max(this.glitch, 0.55);
      this.stop(ev.amount >= 25 ? 0.11 : 0.05);
      this.kick(ev.amount >= 25 ? 0.7 : 0.3);
    } else if (ev.type === 'harpoonStick') {
      // In the shooter's own color, the one their slashes are painted in (combat.js).
      const col = this.combat.fox(ev.player).base;
      this.spark(ev.x, ev.y, ev.z, col, 2.4, 0.25);
      this.sprayShards(ev.x, ev.y, ev.z, 5, 8, 0.1, col, 2.4, 0.25);
    } else if (ev.type === 'pickup') {
      const p = at(ev.player);
      if (p) {
        this.spark(p.x, p.y + 1.15, p.z, 0xfff4e0, 1.7, 0.18);
        this.sprayShards(p.x, p.y + 1.15, p.z, 4, 5, 0.07, 0xfff4e0, 2.2, 0.22);
      }
    } else if (ev.type === 'plateHit') {
      const m = this.plates[ev.plate];
      if (m) m.flash = 0.1;
      this.spark(ev.x, ev.y + 0.5, ev.z, 0xffffff, 2.4, 0.12);
      this.sprayShards(ev.x, ev.y + 0.5, ev.z, ev.broken ? 40 : 9, ev.broken ? 26 : 13, ev.broken ? 0.34 : 0.14, 0xff2bb0, 3, ev.broken ? 1 : 0.32);
      this.burst(ev.x, ev.y + 0.5, ev.z, ev.broken ? 6.5 : 1.5, 0xff2bb0, ev.broken ? 0.2 : 0.08);
      if (ev.broken) {
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2;
          this.shard(ev.x, ev.y, ev.z, Math.sin(a) * 15, 8 + Math.random() * 14, Math.cos(a) * 15, 1.5, 0.22, 0.9, 0xd6ccb4, 1, 1.5, 22);
        }
        this.spark(ev.x, ev.y, ev.z, 0xff2bb0, 11, 0.45);
        this.ring(ev.x, ev.y, ev.z, 16, 0xffffff, 0.42);
        this.stop(0.2);
        this.glitch = 1;
        this.ink = 1;
        this.kick(0.85);
      } else if (mine) {
        this.stop(0.06);
        this.kick(0.24);
        this.glitch = Math.max(this.glitch, 0.16);
      }
    } else if (ev.type === 'plateLit') {
      this.spark(ev.x, ev.y, ev.z, 0xff2bb0, 12, 0.5);
      this.ring(ev.x, ev.y, ev.z, 14, 0xff2bb0, 0.5);
    } else if (ev.type === 'clank') {
      this.spark(ev.x, ev.y, ev.z, 0xfff4e0, 2, 0.12);
      this.sprayShards(ev.x, ev.y, ev.z, 5, 9, 0.1, 0xd6ccb4, 1.6, 0.25);
      if (mine) this.kick(0.1);
    } else if (ev.type === 'coilRise') {
      this.glitch = 1;
      this.kick(0.6);
      this.rumble = CONFIG.coil.riseTime;
    } else if (ev.type === 'stormWarn') {
      this.rumble = Math.max(this.rumble, 3);
      this.glitch = Math.max(this.glitch, 0.3);
    } else if (ev.type === 'coilRear') {
      this.glitch = Math.max(this.glitch, ev.target === this.meId ? 0.3 : 0.1);
    } else if (ev.type === 'coilThrash') {
      this.rumble = Math.max(this.rumble, ev.T ?? CONFIG.coil.thrashWarn);
      this.glitch = Math.max(this.glitch, 0.3);
    } else if (ev.type === 'hardLand') {
      // Yours was already shown from the prediction. If the prediction missed it, show it now.
      const mine = ev.target === this.meId;
      if (!mine || !(performance.now() - (this.hardLandAt ?? -1e9) < 1500)) hardLandFx(this, ev, mine);
    } else if (ev.type === 'rideLand' && ev.player !== this.meId) {
      this.ring(ev.x, ev.y + 0.15, ev.z, 5, 0xfff4e0, 0.3, true);
    } else if ((ev.type === 'thrown' || ev.type === 'knockedOff') && ev.target === this.meId) {
      this.glitch = Math.max(this.glitch, 0.5);
      this.kick(0.5);
    } else if (ev.type === 'coilStrike') {
      this.ring(ev.x, ev.y + 0.3, ev.z, 18, 0xff2bb0, 0.5, true);
      this.ring(ev.x, ev.y + 0.3, ev.z, 11, 0xffffff, 0.34, true);
      this.burst(ev.x, ev.y + 2.5, ev.z, 6, 0xff2bb0, 0.18);
      this.sprayShards(ev.x, ev.y + 1, ev.z, 26, 20, 0.34, 0x8a8290, 1, 1);
      this.sprayShards(ev.x, ev.y + 1, ev.z, 14, 20, 0.16, 0xff2bb0, 3, 0.5);
      this.stop(0.12);
      this.glitch = Math.max(this.glitch, 0.9);
      this.ink = 0.85;
      this.kick(1);
    } else if (ev.type === 'coilDead') {
      this.openSky();
      this.glitch = 1.4;
      this.ink = 1;
      this.stop(0.36);
      this.kick(1);
      this.rumble = 4;
      this.coilBooms = Array.from({ length: 13 }, (_, i) => ({ seg: (12 - i) * 5, at: deadLetGo((12 - i) * 5) }));
    } else if (ev.type === 'catch') {
      this.glitch = Math.max(this.glitch, 0.5);
    } else if (ev.type === 'cleared') {
      this.glitch = Math.max(this.glitch, 0.35);
      this.kick(0.25);
    }
  }

  // The rain stops and the sky opens, at every height. Safe to call more than once.
  openSky(seconds) {
    this.look.openSky(seconds);
  }

  // Play again: the storm is back.
  closeSky() {
    this.look.closeSky();
  }

  // ---- aiming ----
  aimPoint(yaw, pitch, capY) {
    const cp = Math.cos(pitch);
    const dx = Math.sin(yaw) * cp;
    const dy = -Math.sin(pitch);
    const dz = Math.cos(yaw) * cp;
    // Aim starts where the picture does: a wall cut away behind you isn't there to hit.
    const cut = this.lensCut ?? 0;
    const o = (this.aimFrom ??= new THREE.Vector3()).set(this.camPos.x + dx * cut, this.camPos.y + dy * cut, this.camPos.z + dz * cut);
    const range = CONFIG.harpoon.range + this.boom + 2;
    const hit = rayLevel(this.level, o.x, o.y, o.z, dx, dy, dz, range, capY);
    if (hit) this.aim.set(hit.x, hit.y, hit.z);
    else this.aim.set(o.x + dx * range, o.y + dy * range, o.z + dz * range);
    // Enemies and the Coil count as live targets too, so the reticle tells the truth.
    this.aimLive = 'far';
    const f = this.focus;
    if (hit && Math.hypot(hit.x - f.x, hit.y - f.y, hit.z - f.z) <= CONFIG.harpoon.range) this.aimLive = 'live';
    if (snapHarpoonAim(this, o, dx, dy, dz, capY)) this.aimLive = 'live'; // a near miss still finds the surface
    for (const d of this.drones.values()) {
      const p = d.group.position;
      const t = (p.x - o.x) * dx + (p.y - o.y) * dy + (p.z - o.z) * dz;
      if (t > 0 && t < range && Math.hypot(p.x - o.x - dx * t, p.y - o.y - dy * t, p.z - o.z - dz * t) < 1.3) {
        this.aim.copy(p);
        this.aimLive = 'live';
      }
    }
    if (this.coilState?.alive && this.coilState.pose.rise >= 1) {
      const q = {};
      let bestT = range;
      const test = (i, r, bias) => {
        const t = (q.x - o.x) * dx + (q.y - o.y) * dy + (q.z - o.z) * dz;
        if (t > 0 && t - bias < bestT && Math.hypot(q.x - o.x - dx * t, q.y - o.y - dy * t, q.z - o.z - dz * t) < r) {
          // It only counts as live if the harpoon can reach it from the player.
          if (Math.hypot(q.x - f.x, q.y - f.y, q.z - f.z) > CONFIG.harpoon.range) return;
          bestT = t - bias;
          this.aim.set(q.x, q.y, q.z);
          this.aimLive = 'live';
        }
      };
      for (let i = 2; i < COIL.segments - 2; i += 1) {
        coilPoint(i, this.coilLocalT, q, this.coilPose);
        test(i, coilRadius(i) + 0.3, 0);
      }
      const lit = COIL.plateIndices[this.coilState.lit];
      if (lit !== undefined) {
        coilSurface(lit, this.coilLocalT, q, this.coilPose);
        test(lit, 3.7, 8);
      }
    }
    return this.aim;
  }

  // ---- per frame ----
  update(dt, t, local) {
    this.elapsed = t;
    const { mover, yaw, pitch, over } = local;
    // Hit-stop: the world and the camera hold for a few frames while your input and
    // movement keep running underneath, so the hit lands without taking control away.
    const real = dt;
    const realT = t;
    this.realDt = real;
    const held = this.stopT > 0;
    if (held) {
      this.stopT -= real;
      dt = real * 0.03;
    } else if (this.catchT > 0) {
      // You kept moving underneath the hold. Catch up quickly, not in one jump.
      this.catchT -= real;
      const k = 1 - Math.exp(-real * 30);
      this.heldPos.x += (local.pos.x - this.heldPos.x) * k;
      this.heldPos.y += (local.pos.y - this.heldPos.y) * k;
      this.heldPos.z += (local.pos.z - this.heldPos.z) * k;
    } else {
      this.heldPos.x = local.pos.x; this.heldPos.y = local.pos.y; this.heldPos.z = local.pos.z;
    }
    // On the Coil's back there's no holding still: the body is moving, and you with it.
    const rideNow = Boolean(local.mover?.ride);
    if (rideNow) { this.heldPos.x = local.pos.x; this.heldPos.y = local.pos.y; this.heldPos.z = local.pos.z; }
    const pos = this.heldPos;
    // After the pan the last painting is redrawn on twos. Between drawings the picture is left up.
    const redraw = this.painting.tick(over, real);
    this.cinema.tick(real, pos, mover, over);
    if (!held) dt = real * this.cinema.scale; // slow motion: the picture only, like the hold above
    this.worldT = (this.worldT ?? t) + dt;
    t = this.worldT;

    // Interpolate other actors a little behind the newest state, so they stay smooth.
    const renderAt = performance.now() - 110;
    const st = this.states;
    let s0 = st[st.length - 1];
    let s1 = s0;
    for (let i = st.length - 1; i >= 1; i--) {
      if (st[i - 1].at <= renderAt) {
        s0 = st[i - 1];
        s1 = st[i];
        break;
      }
    }
    const span = s1 && s0 ? Math.max(1, s1.at - s0.at) : 1;
    const a = s1 && s0 ? Math.max(0, Math.min(1, (renderAt - s0.at) / span)) : 1;

    if (!held || rideNow) for (const [id, actor] of this.players) {
      let x;
      let y;
      let z;
      let hook;
      let ledge;
      let ry;
      const isMe = id === this.meId;
      if (isMe) {
        x = pos.x; y = pos.y; z = pos.z;
        hook = mover.hook ?? pullLine(mover.pull);
        ledge = mover.ledge;
        ry = yaw;
      } else {
        const p0 = s0?.players.find((q) => q.id === id)?.m ?? actor.data.m;
        const p1 = s1?.players.find((q) => q.id === id)?.m ?? actor.data.m;
        x = lerp(p0.x, p1.x, a); y = lerp(p0.y, p1.y, a); z = lerp(p0.z, p1.z, a);
        // Someone else on its back stands on the body as it's drawn here, not as it was sent.
        if (p1.rd && p0.rd && this.coilClock != null) {
          coilBack(lerp(p0.rd.s, p1.rd.s, a), lerp(p0.rd.a, p1.rd.a, a), this.coilLocalT, RQ, this.coilPose);
          x = RQ.x; y = RQ.y; z = RQ.z;
        }
        hook = p1.hook ?? pullLine(p1.pl);
        ledge = p1.lg;
        ry = lerpAngle(p0.yaw, p1.yaw, a);
      }
      this.placeActor(actor, x, y, z, ry, hook, dt, t, isMe, ledge);
    }

    this.scenes?.hideActors();
    if (!held) this.updateBones(t);
    this.enemyView.update(dt, t);
    this.updateFx(dt, t, pos, yaw);
    this.updateCamera(dt, realT, pos, mover, yaw, pitch, over);
    this.updateAtmosphere(dt, t);

    this.glitch = Math.max(0, this.glitch - real * 3.2);
    this.ink = Math.max(0, this.ink - real * 11);
    this.glitchPass.uniforms.amount.value = Math.min(1, this.glitch);
    this.glitchPass.uniforms.ink.value = this.ink > 0.3 ? Math.min(1, this.ink * 1.3) : 0;
    this.glitchPass.uniforms.time.value = realT;
    if (!this.covered && redraw) {
      const info = this.renderer.info;
      info.autoReset = false;
      info.reset();
      this.painting.beginDrawing();
      this.composer.render(real); // the opening's paper is over all of it
      this.painting.endDrawing();
      this.lastDraws = info.render.calls;
      this.lastTris = info.render.triangles;
    }

    this.frames += 1;
    this.fpsT += real;
    if (this.fpsT >= 0.5) {
      this.fps = Math.round(this.frames / this.fpsT);
      this.frames = 0;
      this.fpsT = 0;
      this.adapt();
    }
  }

  // Keep the frame rate on weak laptops. One ladder, walked one rung at a time in both
  // directions. What costs the least to look at goes first: antialiasing, then the pixels a
  // high-DPI screen doesn't need, and only then the ink and light that make it this game.
  buildLadder() {
    const full = this.ratio;
    const base = Math.min(1, full);
    const R = [{ q: 0, ratio: full, bloom: true }, { q: 1, ratio: full, bloom: true }];
    for (let r = full - CONFIG.adapt.ratioStep; r > 1; r -= CONFIG.adapt.ratioStep) R.push({ q: 1, ratio: r, bloom: true });
    if (full > 1) R.push({ q: 1, ratio: 1, bloom: true });
    R.push({ q: 2, ratio: base, bloom: true }, { q: 3, ratio: base, bloom: true });
    for (const r of CONFIG.adapt.lowRatios) if (r < base) R.push({ q: 3, ratio: r, bloom: true });
    const low = R[R.length - 1].ratio;
    R.push({ q: 4, ratio: low, bloom: true }, { q: 4, ratio: low, bloom: false });
    return R;
  }

  setRung(index) {
    this.ladder ??= this.buildLadder();
    this.rung = Math.max(0, Math.min(this.ladder.length - 1, index));
    const R = this.ladder[this.rung];
    if ((this.quality ?? 0) !== R.q) this.setQuality(R.q);
    if (this.ratio !== R.ratio) this.setRatio(R.ratio);
    this.bloom.enabled = R.bloom;
  }

  adapt() {
    const A = CONFIG.adapt;
    this.ladder ??= this.buildLadder();
    this.rung ??= 0;
    this.recoverAfter ??= A.recoverAfter;
    // Shaders compile in the first frames: that's a hitch, not a slow machine. And while the
    // opening's paper covers the picture nothing is drawn, so those 60 fps prove nothing:
    // counting them put a slow machine back on full quality just as the climb began.
    this.adaptT = (this.adaptT ?? 0) + 0.5;
    // Nor should the last painting change hands while you're looking at it.
    if (this.adaptT <= A.settle || this.covered || this.painting.on) {
      this.slowFor = 0;
      this.fastFor = 0;
      return;
    }
    this.slowFor = this.fps < A.slow ? this.slowFor + 0.5 : 0;
    this.fastFor = (this.fastFor ?? 0) + (this.fps >= A.fast ? 0.5 : -this.fastFor);
    // Far too slow goes down sooner and further: the first minutes matter most.
    const dire = this.fps < A.dire;
    if (this.slowFor >= (dire ? A.direAfter : A.slowAfter)) {
      this.slowFor = 0;
      this.fastFor = 0;
      // Dropping soon after climbing means the climb failed, so the next one waits longer.
      if (this.adaptT - (this.climbedAt ?? -Infinity) < A.failWindow) this.recoverAfter = Math.min(A.recoverMax, this.recoverAfter * 2);
      this.setRung(this.rung + (dire ? A.direStep : 1));
    } else if (this.fastFor >= this.recoverAfter && this.rung > 0) {
      this.fastFor = 0;
      this.climbedAt = this.adaptT;
      this.setRung(this.rung - 1);
    }
  }

  // 1: no MSAA (the biggest single saving, about 4 of 9 ms on a laptop's built-in GPU), thinner weather
  // and air, mirror every other frame. 2: no ink line or halftone, half the rain. 3: no light
  // shafts, smaller mirror. 4: no mirror, a quarter of the rain, no drifting haze. World and
  // Look are told the level, so anything expensive added later can drop out at a level too.
  setQuality(level) {
    this.quality = level;
    this.look.setQuality(level);
    this.inkPass.enabled = level < 2;
    this.world.U.ink.value = level < 2 ? 1 : 0;
    this.world.setQuality(level);
    this.painted.setQuality(level);
    figureQuality(level);
  }

  setRatio(r) {
    this.ratio = r;
    this.renderer.setPixelRatio(r);
    this.composer.setPixelRatio(r);
  }

  placeActor(actor, x, y, z, ry, hook, dt, t, isMe, ledge = null) {
    const data = actor.data;
    const m = isMe ? this.localMover : data?.m;
    const grounded = isMe ? m?.grounded : Boolean(m?.g);
    const ending = this.states[this.states.length - 1]?.over === 'win';
    let faceYaw = data?.faceYaw;
    let gaze = 0;
    let still = null;
    if (ending) {
      // The server stands them by the lantern. They sit on the roof's edge instead.
      const seat = summitSeat(data?.slot ?? 0);
      still = this.painting.foxes[data?.slot ? 1 : 0];
      x = seat.x + still.slide; y = seat.y; z = seat.z;
      faceYaw = seat.yaw;
      hook = null;
      gaze = still.gaze;
    } else if (this.states[this.states.length - 1]?.over === 'defeat' && this.lantern) {
      faceYaw = Math.atan2(this.lantern.x, this.lantern.z); // both looking out at it
    }
    // With a wall at your back the camera comes in close. Don't look out through your own head.
    // Your partner mustn't fill the screen by standing in front of the lens, either.
    const c = this.camera.position;
    const lens = Math.hypot(x - c.x, y + 1 - c.y, z - c.z);
    const flat = Math.hypot(x - c.x, z - c.z);
    const above = Math.max(0, y - c.y, c.y - (y + P.height));
    actor.group.visible = ending || (isMe ? Math.hypot(flat, above) > CONFIG.camera.hideWithin : lens > 2.2);
    // On the Coil: what the body did under them since the last frame isn't their walking.
    const R = ending ? null : (isMe ? (this.riderShown && m?.ride) : m?.rd);
    const rs = R ? (isMe ? this.riderShown.s : R.s) : 0;
    const ra = R ? (isMe ? this.riderShown.a : R.a) : 0;
    // On the body it's never null, its first frame too: that's how the figure knows it's riding.
    let carry = R ? NO_CARRY : null;
    if (R && actor.rideClock !== undefined && this.coilClock != null) {
      coilBack(rs, ra, actor.rideClock, RQ, this.coilPose);
      coilBack(rs, ra, this.coilLocalT, RP, this.coilPose);
      carry = { x: RP.x - RQ.x, y: RP.y - RQ.y, z: RP.z - RQ.z };
    }
    actor.rideClock = R ? this.coilLocalT : undefined;
    actor.climber.update({
      carry,
      dt, t, x, y, z,
      yaw: ry,
      faceYaw,
      vy: m?.vy ?? 0,
      grounded: ending || grounded,
      hook,
      ledge: ending ? null : ledge,
      downed: !ending && (data?.downed || (m?.lt ?? 0) > 0), // flat on the ground after a long fall, too
      sit: ending,
      still,
      gaze,
      lookUp: data?.lookUp,
    });
    if (R && this.coilClock != null) {
      // Feet flat on the bones: the figure leans with the body under it, most of the way.
      coilFrame(rs, this.coilLocalT, RF, this.coilPose);
      const ca = Math.cos(ra);
      const sa = Math.sin(ra);
      RV.set(RF.n.x * ca + RF.x.x * sa, RF.n.y * ca + RF.x.y * sa, RF.n.z * ca + RF.x.z * sa);
      RV.lerp(RU, 0.3).normalize();
      actor.group.quaternion.premultiply(RT.setFromUnitVectors(RU, RV));
    }

    if (hook) {
      const from = actor.climber.hand;
      const to = new THREE.Vector3(hook.x, hook.y, hook.z);
      // The line races out, then stays taut.
      const len = from.distanceTo(to);
      actor.ropeLen = Math.min(len, actor.ropeLen + 150 * dt);
      const dir = to.clone().sub(from).normalize();
      const end = from.clone().addScaledVector(dir, actor.ropeLen);
      actor.rope.visible = true;
      // A rope with someone on it is heavier than one you're flying along.
      actor.hauling = Boolean(hook.pulling || hook.pu);
      actor.rope.scale.set(actor.hauling ? 2.2 : 1, actor.ropeLen, actor.hauling ? 2.2 : 1);
      actor.rope.material.uniforms.uLen.value = actor.ropeLen;
      actor.rope.position.copy(from).addScaledVector(dir, actor.ropeLen / 2);
      actor.rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      actor.tip.visible = true;
      actor.tip.position.copy(end);
      this.marks.world.put(actor.tip.slot, end.x, end.y, end.z, 0.72, actor.tip.tint, 1, MARK.FLARE, t * 3);
    } else {
      actor.rope.visible = false;
      actor.tip.visible = false;
      this.marks.world.off(actor.tip.slot);
      actor.ropeLen = 0;
    }

    if (actor.label) {
      const v = new THREE.Vector3(x, y + 2.05, z).project(this.camera);
      if (v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && !ending) {
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
        actor.label.style.display = '';
        actor.label.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%)`;
      } else {
        actor.label.style.display = 'none';
      }
    }
  }

  updateBones(t) {
    const list = this.boneData ?? [];
    const k4 = (this.boneScratch ??= { m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), v: new THREE.Vector3(), sc: new THREE.Vector3(), seen: new Set() });
    const { m, q, e, v, sc, seen } = k4;
    seen.clear();
    const n = Math.min(list.length, 80);
    // The server moves them 30 times a second. Smooth that, so a burst reads as flight.
    this.boneSmooth ??= new Map();
    const k = damp(24, this.realDt);
    for (let i = 0; i < n; i++) {
      const b = list[i];
      seen.add(b.id);
      let p = this.boneSmooth.get(b.id);
      if (!p) {
        p = { x: b.x, y: b.y, z: b.z, age: 0 };
        this.boneSmooth.set(b.id, p);
      }
      const px = p.x; const py = p.y; const pz = p.z;
      p.x = lerp(p.x, b.x, k); p.y = lerp(p.y, b.y, k); p.z = lerp(p.z, b.z, k);
      p.age += this.realDt;
      const speed = Math.hypot(p.x - px, p.y - py, p.z - pz) / Math.max(this.realDt, 1e-3);
      // Fast bones spin fast, look bigger, and leave a little glitter behind.
      const fast = Math.min(1, speed / 18);
      e.set(1.1 + fast * t * 11, t * (1.8 + fast * 14) + i, 0.4);
      q.setFromEuler(e);
      const grow = Math.min(1, p.age / 0.12) * (1.5 + fast * 1.1);
      sc.setScalar(grow);
      v.set(p.x, p.y + Math.sin(t * 2 + i) * 0.08 * (1 - fast), p.z);
      m.compose(v, q, sc);
      this.boneMesh.setMatrixAt(i, m);
      if (speed > 8 && Math.random() < 0.5) this.shard(p.x, p.y, p.z, 0, 0, 0, 0.09, 0.09, 0.09, 0xfff4e0, 2.2, 0.2, 0);
    }
    for (const id of this.boneSmooth.keys()) if (!seen.has(id)) this.boneSmooth.delete(id);
    this.boneMesh.count = n;
    if (n) this.boneMesh.instanceMatrix.addUpdateRange(0, n * 16);
    this.boneMesh.instanceMatrix.needsUpdate = n > 0;
  }

  updateFx(dt, t, pos, yaw) {
    const real = this.realDt;
    const W = this.marks.world;
    for (const p of this.sparks) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) { W.off(p.slot); continue; }
      const k = p.life / p.max;
      // A spark is a mark, so a flash is a small one: it has no glow to lean on.
      const dust = p.cell === MARK.DUST;
      const grow = dust ? 1.5 - k * 0.7 : 1.15 - k * 0.15;
      const size = Math.min(p.size * grow * (dust ? 1 : 0.62), this.coverAt(p.x, p.y, p.z) * 2);
      W.put(p.slot, p.x, p.y, p.z, size, p.color, 1, p.cell, p.roll + (dust ? (1 - k) * 0.5 : 0), (1 - k) * (dust ? 0.86 : 0.8), k);
    }

    this.combat.update(dt, real, pos);
    this.coop.update(real);

    // Flecks fall, turn, shrink away. See fleckMesh for what these sixteen numbers mean.
    if (this.shardLive > 0) {
      const e = this.shardMesh.instanceMatrix.array;
      let live = 0;
      for (let i = 0; i < this.shards.length; i++) {
        const p = this.shards[i];
        if (p.life <= 0) continue;
        p.life -= dt;
        const o = i * 16;
        if (p.life <= 0) {
          e[o + 3] = 0;
          continue;
        }
        live += 1;
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        const k = Math.min(1, (p.life / p.max) * 2.2);
        let ax; let ay; let az;
        const sp = Math.hypot(p.vx, p.vy, p.vz);
        if (p.along && sp > 1.5) {
          ax = p.vx / sp; ay = p.vy / sp; az = p.vz / sp;
        } else {
          p.rx += p.wx * dt; p.ry += p.wy * dt;
          const c = Math.cos(p.ry);
          ax = Math.cos(p.rx) * c; ay = Math.sin(p.ry); az = Math.sin(p.rx) * c;
        }
        const L = p.len * k;
        e[o] = ax * L; e[o + 1] = ay * L; e[o + 2] = az * L; e[o + 3] = p.wide * k + 0.001;
        e[o + 12] = p.x; e[o + 13] = p.y; e[o + 14] = p.z; e[o + 15] = p.seed;
      }
      this.shardLive = live;
      this.shardMesh.instanceMatrix.needsUpdate = true;
    }
    this.shardMesh.visible = this.shardLive > 0;

    // Bursts and rings run on real time: they are what you see during the hit-stop.
    const O = this.marks.over;
    for (const b of this.bursts) {
      if (b.t <= 0) continue;
      b.t -= real;
      if (b.t <= 0) { O.off(b.slot); continue; }
      const k = 1 - b.t / b.max;
      // A burst is a punctuation mark, not a curtain. Close to the lens it keeps its place
      // on screen instead of its size in the world, so you can still see what you hit.
      const R = Math.min(b.size * (0.72 + k * 0.5), this.coverAt(b.x, b.y, b.z));
      O.put(b.slot, b.x, b.y, b.z, R * 2.1, b.color, 1, MARK.SPLAT, b.roll, k * k * 0.84, 1 - k * 1.5);
    }
    for (const r of this.rings) {
      if (r.t <= 0) continue;
      r.t -= real;
      if (r.t <= 0) { O.off(r.slot); continue; }
      const k = 1 - r.t / r.max;
      const e = 1 - (1 - k) * (1 - k);
      const R = r.size * e + 0.3;
      O.put(r.slot, r.x, r.y, r.z, R * 2.32, r.color, 1, MARK.RING, r.roll, k * 0.86, 1 - k, r.flat);
    }
    // Light the lantern the team is heading for, and draw the seal above them.
    const sec = this.section ?? 0;
    this.lanterns.forEach((l, i) => {
      const lit = i <= sec;
      l.lamp.material.color.set(0xff9a40).multiplyScalar(lit ? 1.5 : 0.4);
      // Rings of paint around the flame. They breathe a little, and go out when it isn't lit.
      const painted = l.group.position.y > 100;
      const q = l.group.position;
      if (lit) W.put(l.halo, q.x, q.y + 1.65, q.z, (painted ? 2 : 2.7) + Math.sin(t * 2.2 + i) * 0.1, this.markColor.set(0xffa040), painted ? 0.42 : 0.6, MARK.LAMP, i * 1.7, 0.1, 1);
      else W.off(l.halo);
    });
    const cur = this.level.sections[sec]?.lantern;
    if (cur) {
      this.lanternLight.position.set(cur.x, cur.y + 2.2, cur.z);
      this.lanternLight.intensity = (cur.y > 100 ? 14 : 34) * (this.cinema.lanternGain ?? 1);
    }
    // Beacon over the next checkpoint. It widens with distance so it still reads from far away.
    const bl = this.beacon >= 0 ? this.level.sections[this.beacon]?.lantern : null;
    this.beacon3.visible = Boolean(bl);
    if (bl) {
      const d = Math.hypot(bl.x - pos.x, bl.y - pos.y, bl.z - pos.z);
      const w = Math.max(0.8, d * 0.022) * (1 + 0.08 * Math.sin(t * 3));
      this.beacon3.scale.set(w, 1, w);
      this.beacon3.position.set(bl.x, bl.y + this.beaconH / 2 - 4, bl.z);
      this.beaconMat.opacity = d < 14 ? 0.35 + d * 0.03 : 0.8;
    }
    const marks = this.hookMarks ?? [];
    this.hookSprites.forEach((sp, i) => {
      const h = marks[i];
      if (!h) { O.off(sp); return; }
      const d = Math.hypot(h.x - pos.x, h.y - pos.y, h.z - pos.z);
      const base = i === 0 ? 0.085 : 0.06;
      const beat = 1 + 0.18 * Math.sin(t * 7 + i * 1.3);
      const size = Math.max(i === 0 ? 2.2 : 1.6, d * base) * beat;
      O.put(sp, h.x, h.y, h.z, size * 1.32, this.hookColor, (i === 0 ? 1 : 0.86) * (0.88 + 0.12 * Math.sin(t * 7 + i * 1.3)), MARK.DIAMOND);
    });
    const sealed = this.capY !== undefined && this.capY < 1000 && pos.y + 5 > this.capY;
    this.seal.visible = sealed;
    if (sealed) {
      const r = 40 + Math.sin(t * 2) * 0.4;
      this.seal.scale.set(r, r, 1);
      this.seal.position.set(0, this.capY, 0);
      // High up its bloom would tint the whole painted sky. Keep the line, lose the haze.
      this.seal.material.color.set(0xff2bb0).multiplyScalar(this.capY > 100 ? 0.95 : 1.15);
    }
    this.marks.flush();
  }

  updateCamera(dt, t, pos, mover, yaw, pitch, over) {
    const cam = this.camera;
    const speed = Math.hypot(mover.vx, mover.vy, mover.vz);
    const CC = CONFIG.camera;
    const squeezed = Math.max(1 - Math.max(0, Math.min(1, (this.boom - 1.2) / 2.8)), Math.abs(this.orbit?.lift ?? 0) / CC.orbitLift[1]);
    const shown = mover.ride && this.coilClock != null ? this.riderShown : null;
    const RC = COIL.ride;
    this.fov = lerp(this.fov, shown ? RC.fov : 70 + Math.min(speed / 31, 1) * 22 + squeezed * CC.closeFov, damp(shown ? 3 : 6, dt));
    cam.fov = this.fov + this.cinema.fov + (this.aimFov ?? 0); // aimFov: the slingshot's aim view, aim.js
    cam.updateProjectionMatrix();

    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = -fz;
    const rz = fx;
    this.focus.x = lerp(this.focus.x, pos.x, damp(30, dt));
    this.focus.y = lerp(this.focus.y, pos.y + CC.pivotUp, damp(16, dt));
    this.focus.z = lerp(this.focus.z, pos.z, damp(30, dt));
    if (shown) this.rideFocus(dt, shown);
    else this.rideFocusOn = false;

    if (over === 'win') {
      this.lensCut = 0;
      cam.near = 0.1;
      this.inkPass.uniforms.uNear.value = 0.1;
      // One quick pan, then one painting, and the lens stays where it is. See ending.js. Real time:
      // a hit-stop or slow motion at the win mustn't put the cut after the first line.
      this.endT += this.realDt;
      this.painting.frame(cam, this.endT);
      this.camPos.copy(cam.position);
      return;
    }
    if (over === 'defeat' && this.lantern) {
      // Behind the two of them at the lantern, looking out at what they didn't break, rising slowly.
      this.lensCut = 0;
      cam.near = 0.1;
      this.inkPass.uniforms.uNear.value = 0.1;
      this.endT += dt;
      const k = Math.min(1, this.endT / 30);
      const s = k * k * (3 - 2 * k);
      const l = this.lantern;
      const out = Math.atan2(l.x, l.z);
      const az = out + Math.PI + lerp(-0.04, 0.04, s);
      const r = lerp(5.2, 5.9, s); // no further: the tower's posts are behind this
      this.camPos.set(l.x + Math.sin(az) * r, l.y + lerp(1.9, 2.8, s), l.z + Math.cos(az) * r);
      cam.position.copy(this.camPos);
      cam.fov = lerp(54, 60, s);
      cam.updateProjectionMatrix();
      cam.lookAt(l.x + Math.sin(out) * 40, l.y + lerp(4, 5, s), l.z + Math.cos(out) * 40);
      cam.updateMatrixWorld();
      return;
    }

    const cp = Math.cos(pitch);
    const dir = this.camDir.set(fx * cp, -Math.sin(pitch), fz * cp);
    this.placeLens(dt, mover, yaw, pitch, rx, rz);
    this.cinema.lens(this.camPos);
    cam.near = 0.1 + this.lensCut;
    cam.updateProjectionMatrix();
    this.inkPass.uniforms.uNear.value = cam.near;
    if (shown) this.rideClearance(shown);

    // The horizon leans a little with the great curve it's flying.
    let roll = 0;
    if (shown) {
      coilFrame(shown.s, this.coilLocalT, RF);
      const along = RF.f.x * fx + RF.f.z * fz;
      roll = RC.roll * along * (0.6 + 0.4 * Math.sin(this.coilLocalT * COIL.speed * 1.7));
    }
    this.camRoll = lerp(this.camRoll ?? 0, roll, damp(2.5, dt));
    cam.up.set(rx * this.camRoll, 1, rz * this.camRoll).normalize();

    this.shake = Math.max(0, this.shake - this.realDt * 2.4);
    if (this.rumble > 0) {
      this.rumble -= this.realDt;
      this.shake = Math.max(this.shake, 0.42);
    }
    const sh = this.shake * this.shake * 0.5;
    this.camRight = this.camRight ?? { x: 1, z: 0 };
    this.camRight.x = rx; this.camRight.z = rz;
    // A nudge the way the blade went: there at once, gone in a few frames.
    let nx = 0;
    let ny = 0;
    if (this.nudgeT > 0) {
      this.nudgeT -= this.realDt;
      const k = Math.max(0, this.nudgeT / 0.06);
      nx = (this.nudgeX ?? 0) * k;
      ny = (this.nudgeY ?? 0) * k;
    }
    cam.position.set(
      this.camPos.x + Math.sin(t * 61) * sh + rx * nx,
      this.camPos.y + Math.sin(t * 73) * sh + ny,
      this.camPos.z + Math.sin(t * 53) * sh + rz * nx,
    );
    cam.lookAt(cam.position.x + dir.x, cam.position.y + dir.y, cam.position.z + dir.z);
    cam.rotateZ(this.cinema.roll); // around the crosshair, so aim doesn't change
    cam.updateMatrixWorld();
    this.scenes?.place(cam);
  }

  // Where the lens goes. The crosshair is always dead ahead of the lens, so aiming doesn't
  // care where it sits: it can swing off the line straight behind you whenever that line is
  // blocked. Looking up with a floor under you, the lens lifts and you sit low in the frame.
  // With a wall or a roof's lip in the way, it finds the side with the most room. Only then
  // does it come in, and it never ends up inside anything.
  placeLens(dt, mover, yaw, pitch, rx, rz) {
    const C = CONFIG.camera;
    const f = this.focus;
    const L = this.cameraSlice(f);
    const want = (mover.ride && this.coilClock != null ? COIL.ride.boom : C.boom) + this.cinema.boom + (this.aimBoom ?? 0);

    // The shoulder stays on your side of a wall, or the line back starts inside it.
    const side = Math.min(C.shoulder, this.boom * C.closeShoulder);
    const sideHit = rayLevel(L, f.x, f.y, f.z, rx, 0, rz, side + C.radius + C.skin);
    const shoulder = sideHit ? Math.max(0, sideHit.t - C.radius - C.skin) : side;
    this.shoulderNow = Math.min(shoulder, lerp(this.shoulderNow ?? shoulder, shoulder, damp(5, dt)));
    const px = f.x + rx * this.shoulderNow;
    const py = f.y;
    const pz = f.z + rz * this.shoulderNow;

    const O = (this.orbit ??= { lift: 0, side: 0, wantLift: 0, wantSide: 0, d: { x: 0, y: 0, z: 0 } });
    const toward = (lift, sw) => {
      const p = Math.max(-1.45, Math.min(1.45, pitch + lift));
      const cp = Math.cos(p);
      O.d.x = Math.sin(yaw + sw) * cp;
      O.d.y = -Math.sin(p);
      O.d.z = Math.cos(yaw + sw) * cp;
      return O.d;
    };
    // Falling or flung: judge the line from where you're about to be.
    const ahead = mover.grounded ? 0 : C.lookAhead;
    const qx = px + (mover.vx ?? 0) * ahead;
    const qy = py + Math.min(mover.vy ?? 0, 0) * ahead;
    const qz = pz + (mover.vz ?? 0) * ahead;
    const cuttable = (hit) => hit && hit.box && Math.abs(hit.ny) < 0.5 && hit.box.kind !== 'street'; // a wall, which the lens can look past
    const up = rayLevel(L, px, py, pz, 0, 1, 0, want + 1);
    const down = rayLevel(L, px, py, pz, 0, -1, 0, want + 1);
    // How far the lens can go that way before it passes under the floor or over the ceiling.
    const roomTo = (d) => {
      if (d.y > 0.02 && down) return (py - down.y) / d.y;
      if (d.y < -0.02 && up) return (up.y - py) / -d.y;
      return want + 0.4;
    };
    const freeOn = (lift, sw) => {
      const d = toward(lift, sw);
      const a = rayLevel(L, px, py, pz, -d.x, -d.y, -d.z, want + 0.4);
      const b = ahead ? rayLevel(L, qx, qy, qz, -d.x, -d.y, -d.z, want + 0.4) : null;
      return Math.min(a && !cuttable(a) ? a.t : want + 0.4, b && !cuttable(b) ? b.t : want + 0.4, roomTo(d));
    };
    if (freeOn(0, 0) >= want * C.clearAt) {
      O.wantLift = 0;
      O.wantSide = 0;
    } else {
      let best = -Infinity;
      let bestLift = 0;
      let bestSide = 0;
      const lifts = [0, ...C.orbitLift, -C.orbitDrop];
      for (const lift of lifts) {
        for (const sw of [0, C.orbitSide, -C.orbitSide]) {
          let score = Math.min(freeOn(lift, sw), want) - (Math.abs(lift) + Math.abs(sw)) * C.orbitCost;
          if (lift === O.wantLift && sw === O.wantSide) score += C.orbitStick;
          if (score > best) { best = score; bestLift = lift; bestSide = sw; }
        }
      }
      O.wantLift = bestLift;
      O.wantSide = bestSide;
    }
    const k = damp(C.orbitRate, this.realDt);
    O.lift = lerp(O.lift, O.wantLift, k);
    O.side = lerp(O.side, O.wantSide, k);

    // The lens has a size: five lines, so its corners can't poke through a wall either.
    const d = toward(O.lift, O.side);
    const r = C.radius;
    let free = want + 0.4;
    let wallAt = Infinity; // the nearest wall behind you
    const line = (ox, oy, oz) => {
      if (L.boxes.length && this.insideSolid(L, ox, oy, oz)) return; // that corner starts in the wall
      const hit = rayLevel(L, ox, oy, oz, -d.x, -d.y, -d.z, free);
      if (cuttable(hit)) wallAt = Math.min(wallAt, hit.t);
      else if (hit && hit.t < free) free = hit.t;
    };
    line(px, py, pz);
    line(px + rx * r, py, pz + rz * r);
    line(px - rx * r, py, pz - rz * r);
    line(px, py + r, pz);
    line(px, py - r, pz);
    // Floors and ceilings bring the lens in. A wall doesn't: the lens stays back where you
    // can see yourself, and everything nearer than the wall is cut away. Your figure, and
    // the room you're looking into, stay in the frame.
    free = Math.min(free, roomTo(d));
    const dot = d.x * this.camDir.x + d.y * this.camDir.y + d.z * this.camDir.z;
    // Cutting a wall also cuts the floor and ceiling nearer than it, so the lens stays close
    // enough that the frame's bottom and top edges still land on what's left of them.
    if (wallAt < want) {
      const half = ((this.camera.fov + C.cutFovMargin) * Math.PI) / 360;
      const floorEdge = Math.tan(Math.min(1.45, half + pitch));
      if (down && floorEdge > 0.05) free = Math.min(free, ((py - down.y) / floorEdge + wallAt * dot) / Math.max(0.2, dot + d.y / floorEdge) + C.skin);
      const roofEdge = Math.tan(Math.min(1.45, half - pitch));
      if (up && roofEdge > 0.05) free = Math.min(free, ((up.y - py) / roofEdge + wallAt * dot) / Math.max(0.2, dot - d.y / roofEdge) + C.skin);
    }
    const limit = Math.min(want, Math.max(C.minBoom, free - C.skin));
    this.boom = limit < this.boom ? limit : lerp(this.boom, limit, damp(C.growRate, this.realDt));
    const lens = this.boom;
    this.camPos.set(px - d.x * lens, py - d.y * lens, pz - d.z * lens);
    this.lensCut = lens > wallAt - C.skin ? Math.max(0, (lens - wallAt + C.cutPast) * Math.max(0.2, dot)) : 0;
  }

  // Only what's near you. The whole city is thousands of lines a second otherwise. Thin
  // posts don't count: the lens passes them, or every porch would make it jump.
  cameraSlice(f) {
    const C = CONFIG.camera;
    const S = (this.camSlice ??= { x: Infinity, y: 0, z: 0, boxes: [], roofs: [] });
    if (Math.hypot(f.x - S.x, f.y - S.y, f.z - S.z) > C.sliceMove) {
      S.x = f.x; S.y = f.y; S.z = f.z;
      const R = C.sliceR;
      S.boxes = this.level.boxes.filter((b) => b.kind !== 'post' && f.x + R > b.minX && f.x - R < b.maxX && f.y + R > b.minY && f.y - R < b.maxY && f.z + R > b.minZ && f.z - R < b.maxZ);
      S.roofs = (this.level.roofs ?? []).filter((q) => {
        const e = q.over + R;
        return Math.abs(f.x - q.cx) < q.hx + e && Math.abs(f.z - q.cz) < q.hz + e && f.y + R > q.y - q.drop && f.y - R < q.y + q.lift + 1;
      });
    }
    return S;
  }

  insideSolid(L, x, y, z) {
    for (const b of L.boxes) if (x > b.minX && x < b.maxX && y > b.minY && y < b.maxY && z > b.minZ && z < b.maxZ) return true;
    return false;
  }

  // Where the camera looks while riding. It rides the body's path, so it sweeps along at full
  // speed with no lag at all. The thrash isn't followed: you see the bones whip under you and
  // the view stays calm. Rearing and striking come through slowly, for the same reason.
  rideFocus(dt, shown) {
    const t = this.coilLocalT;
    const ps = this.coilPose;
    const calm = (this.calmPose ??= {});
    Object.assign(calm, ps);
    calm.thrash = 0;
    coilBack(shown.s, shown.a, t, RQ);
    coilBack(shown.s, shown.a, t, RP, calm);
    const off = (this.rideOff ??= new THREE.Vector3());
    const blend = (this.rideBlend ??= new THREE.Vector3());
    const dx = RP.x - RQ.x;
    const dy = RP.y - RQ.y;
    const dz = RP.z - RQ.z;
    const fx = RQ.x + off.x;
    const fy = RQ.y + 1.55 + off.y;
    const fz = RQ.z + off.z;
    if (!this.rideFocusOn) {
      // Just got on: start from where the camera was, and slide in.
      off.set(dx, dy, dz);
      blend.set(this.focus.x - (RQ.x + dx), this.focus.y - (RQ.y + 1.55 + dy), this.focus.z - (RQ.z + dz));
      this.rideFocusOn = true;
      this.rideDip ??= 0;
    } else {
      const k = damp(COIL.ride.restFocus, dt);
      off.x += (dx - off.x) * k;
      off.y += (dy - off.y) * k;
      off.z += (dz - off.z) * k;
      blend.multiplyScalar(Math.exp(-dt * 6));
    }
    // Knees give a little on landing, and the camera with them.
    this.rideDip = Math.max(0, (this.rideDip ?? 0) - dt / COIL.ride.settle);
    const dip = Math.sin(Math.min(1, this.rideDip) * Math.PI) * 0.45;
    this.focus.set(fx + blend.x, fy + blend.y - dip, fz + blend.z);
    this.focus.y += COIL.ride.lift;
  }

  // Keep the lens out of the bones: looking up from its back would put it inside the body.
  rideClearance(shown) {
    const t = this.coilLocalT;
    const calm = this.calmPose;
    const c = this.camPos;
    const near = Math.round(shown.s);
    for (let i = Math.max(0, near - 4); i <= Math.min(COIL.segments - 1, near + 4); i++) {
      coilPoint(i, t, RQ, calm);
      const rr = coilRadius(i) * COIL.ride.skin + COIL.ride.clear;
      const dh = Math.hypot(c.x - RQ.x, c.z - RQ.z);
      if (dh >= rr) continue;
      const top = RQ.y + Math.sqrt(rr * rr - dh * dh);
      if (c.y < top) c.y = top;
    }
  }

  updateAtmosphere(dt, t) {
    // Thin cables and eaves need real antialiasing; the composer has none by default.
    // adapt() dropping resolution means the machine is struggling, so it goes first.
    if (this.msaaRatio === undefined) this.msaaRatio = this.ratio;
    const wantAA = this.ratio < this.msaaRatio || (this.quality ?? 0) >= 1 ? 0 : 2;
    if (this.composer.renderTarget1.samples !== wantAA) {
      for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
        rt.samples = wantAA;
        rt.dispose();
      }
    }
    const cam = this.camera.position;
    const { a, b, s } = sampleKeys(cam.y);
    // After the Coil dies the air below the clouds slides to its own key.
    const opened = this.look.openWeight(cam.y);
    const mix = (key, into) => {
      into.copy(a[key]).lerp(b[key], s);
      if (opened > 0) into.lerp(OPEN_KEY[key], opened);
      return into;
    };
    const n = (key) => lerp(lerp(a[key], b[key], s), OPEN_KEY[key], opened);
    mix('top', this.skyU.top.value);
    mix('low', this.skyU.low.value);
    mix('fog', this.scene.fog.color);
    this.scene.fog.near = n('near');
    this.scene.fog.far = n('far');
    mix('hemi', this.hemi.color);
    mix('hemiLow', this.hemi.groundColor);
    this.hemi.intensity = n('hemiI');
    mix('sun', this.sun.color);
    this.sun.intensity = n('sunI');

    // Above the clouds the opened well is night all the way down, so the city's lights show.
    const well = this.look.open * (1 - opened);
    if (well > 0) this.scene.fog.color.lerp(this.wellFog ??= new THREE.Color(0x24305e), well);
    this.world.U.cam.value.copy(cam);
    // The painting: what each level asks of the frame, and darker air while the Coil is up, so
    // something pale stands out against it. See painted.js.
    const U0 = this.world.U;
    const yawNow = Math.atan2(this.camDir.x, this.camDir.z);
    const pf = this.painted.update(cam.y, this.look.open, this.realDt, t);
    this.bloom.strength = n('bloom') * pf.bloom;
    this.glitchPass.uniforms.tBrush.value = U0.brush.value;
    this.glitchPass.uniforms.uPaint.value = pf.canvas;
    this.glitchPass.uniforms.uWarp.value = pf.warp;
    this.glitchPass.uniforms.uOff.value.set(yawNow * 0.5, this.camDir.y * 0.35);
    this.inkPass.uniforms.uContour.value = pf.contour;
    this.inkPass.uniforms.uContourColor.value.copy(pf.contourColor);
    this.inkPass.uniforms.uInkColor.value.copy(pf.inkColor);
    U0.skyGain.value = lerp(1.08, 0.82, Math.max(0, Math.min(1, (cam.y - 110) / 60)));
    const coilUp = this.coilState?.alive && this.coilState.pose?.rise > 0 && cam.y > 100 ? 1 : 0;
    U0.skyDim.value = lerp(U0.skyDim.value, coilUp, damp(1.2, this.realDt));
    mix('air', this.airNow ??= new THREE.Color());
    this.look.update(this.realDt, t, n('rain'), this.renderer.domElement.height / 768, this.camera, this.focus, this.airNow);
    this.sky.position.copy(cam);
    // The world draws its own moon and stars.
    this.stars.visible = false;
    this.moon.visible = false;

    const at = (this.atmo ??= { fog: this.scene.fog, cloud: new THREE.Color(), cloudMid: new THREE.Color(), cloudLow: new THREE.Color(), horizon: new THREE.Color(), ridge: new THREE.Color(), air: new THREE.Color(), ambient: new THREE.Color(), pool: new THREE.Color() });
    for (const key of ['cloud', 'cloudMid', 'cloudLow', 'horizon', 'ridge', 'air', 'ambient']) mix(key, at[key]);
    mix('pool', at.pool).multiplyScalar(n('poolI'));
    at.fadeL = n('fadeL');
    at.fadeH = n('fadeH');
    at.airI = n('airI');
    at.lightGain = n('lightGain');
    this.painted.tintAtmosphere(at, this.skyU);
    this.world.update(dt, t, this.camera, at);

    // Rim light on anything with a dark body: keyed by height, so climbers always
    // separate from what's behind them. Patched here so a swapped-in model gets it too.
    mix('rim', this.rimU.value).multiplyScalar(n('rimI'));
    const rimPatch = (root) => root.traverse((o) => {
      const m = o.material;
      if (!m || this.rimmed.has(m) || !(m.isMeshLambertMaterial || m.isMeshStandardMaterial)) return;
      this.rimmed.add(m);
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uRim = this.rimU;
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', 'uniform vec3 uRim;\n#include <common>')
          .replace('#include <opaque_fragment>', 'outgoingLight+=uRim*pow(1.-abs(dot(normalize(vViewPosition),normal)),2.);\n#include <opaque_fragment>');
      };
      m.needsUpdate = true;
    });
    const U = this.world.U;
    const actors = (this.actorList ??= []);
    actors.length = 0;
    let i = 0;
    for (const actor of this.players.values()) {
      if (!actor.rimDone) { rimPatch(actor.group); actor.rimDone = true; }
      actors.push(actor.group);
      const f = i === 0 ? U.figA.value : U.figB.value;
      f.set(actor.group.position.x, actor.group.position.y, actor.group.position.z, 1);
      i += 1;
    }
    if (this.filmActors) {
      // In a film it's the film's foxes that stand in the wet.
      actors.length = 0;
      i = 0;
      for (const g of this.filmActors) {
        actors.push(g);
        const f = i === 0 ? U.figA.value : U.figB.value;
        f.set(g.position.x, g.position.y, g.position.z, 1);
        i += 1;
      }
    }
    if (i < 2) U.figB.value.w = 0;
    if (i < 1) U.figA.value.w = 0;

    // Landing marker: a pale ring straight below you whenever you're in the air.
    const me = this.players.get(this.meId);
    let show = 0;
    if (me) {
      const p = me.group.position;
      const hit = rayLevel(this.level, p.x, p.y + 0.1, p.z, 0, -1, 0, 200);
      if (hit && hit.t > 1.4) {
        this.landingAt.set(p.x, hit.y + 0.06, p.z);
        this.landingSize = 1.3 * (1 + Math.min(hit.t, 40) * 0.035);
        show = Math.min(1, (hit.t - 1.4) / 1.5) * 0.9;
      }
    }
    this.landingK = lerp(this.landingK, show, damp(16, dt));
    if (this.landingK > 0.02) this.marks.world.put(this.landing, this.landingAt.x, this.landingAt.y, this.landingAt.z, this.landingSize, this.landingColor, this.landingK, MARK.RING, 0, 0, 0.6, true);
    else this.marks.world.off(this.landing);

    if (!this.covered && !this.painting.flat) this.world.reflect(this.renderer, this.scene, this.camera, actors, this.sky.material);
  }

  stats() {
    return { fps: this.fps, ratio: this.ratio, bloom: this.bloom.enabled, players: this.players.size, drones: this.drones.size, draws: this.lastDraws, tris: this.lastTris, camera: this.camera.position.toArray().map((c) => Math.round(c * 10) / 10), aim: this.aimLive };
  }
}
