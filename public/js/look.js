// The weather and the air: rain that knows where the roofs are, splashes where it
// lands, and the moment the sky opens. Everything here is driven by uniforms and a
// height map the world bakes once, so the per-frame cost on the CPU is a few numbers.
import * as THREE from 'three';

const SPAN = 250; // the baked maps cover x and z from -125 to 125
const RAIN_SLANT = '.2'; // how far the rain leans, as the wind carries it
const col = (hex) => new THREE.Color(hex);

// What the air becomes below the clouds once the Coil is dead: moonlit, clear, pale.
export const OPEN_KEY = {
  top: col(0x0d1a4c), low: col(0x93b4e4), fog: col(0x7290c4), near: 22, far: 420,
  hemi: col(0xc0d0f4), hemiLow: col(0x40485f), hemiI: 1.8, sun: col(0xeaf0ff), sunI: 1.9,
  cloud: col(0xf2eee8), cloudMid: col(0xb2b6cc), cloudLow: col(0x66789f), horizon: col(0xa6bee4),
  ridge: col(0x1c2850), fadeL: 0, fadeH: 200, air: col(0xcfe0ff), airI: 0.34, ambient: col(0x5e7096),
  lightGain: 0.8, rim: col(0xdce8ff), rimI: 0.5, pool: col(0xdce8ff), poolI: 0.3, rain: 0, bloom: 0.42,
};

// An open cone of light, top to bottom. The shader feathers its edge by the angle to the eye.
function pushCone(out, top, bottom, r0, r1, color, k, sides = 10) {
  const dx = bottom[0] - top[0];
  const dz = bottom[2] - top[2];
  const rows = 3;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    for (let j = 0; j < rows; j++) {
      const t0 = j / rows;
      const t1 = (j + 1) / rows;
      const at = (a, t) => {
        const r = r0 + (r1 - r0) * t;
        return [top[0] + dx * t + Math.sin(a) * r, top[1] + (bottom[1] - top[1]) * t, top[2] + dz * t + Math.cos(a) * r];
      };
      const n0 = [Math.sin(a0), 0, Math.cos(a0)];
      const n1 = [Math.sin(a1), 0, Math.cos(a1)];
      const quad = [[a0, t0, n0], [a1, t0, n1], [a1, t1, n1], [a0, t0, n0], [a1, t1, n1], [a0, t1, n0]];
      for (const [a, t, n] of quad) {
        out.p.push(...at(a, t));
        out.n.push(...n);
        out.t.push(t);
        out.c.push(color.r * k, color.g * k, color.b * k);
      }
    }
  }
}

function coneMesh(data, uniforms, tinted, painted = false) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(data.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(data.n, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(data.c, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(data.t, 1));
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader: `
      attribute vec3 color;attribute float aT;varying vec3 vC,vN,vW;varying float vT;
      void main(){vC=color;vT=aT;vN=normal;vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: `
      uniform sampler2D uNoise;${painted ? 'uniform mediump sampler2DArray uStrokes;' : ''}uniform float uTime,uI,uFogFar;uniform vec3 uTint;varying vec3 vC,vN,vW;varying float vT;
      void main(){
        vec3 V=cameraPosition-vW;float d=length(V);V/=d;
        float e=abs(dot(normalize(vN),V));
        e=e*e*e;
        ${painted
    // Light in the air falls in long strokes, fixed in place, the same marks as the walls behind it.
    ? 'float s=smoothstep(.34,.72,texture(uStrokes,vec3(vec2(vW.x+vW.z,vW.y*.6)/34.,0.)).r)*.8;'
    : 'float s=texture2D(uNoise,vec2((vW.x+vW.z)*.045,vW.y*.008-uTime*.012)).g;'}
        float a=e*smoothstep(0.,.1,vT)*pow(max(1.-vT,0.),1.5)*smoothstep(${tinted ? '10.,36.' : '1.,9.'},d)*(1.-smoothstep(uFogFar*.5,uFogFar*1.3,d)*.8)*(.45+1.1*s);
        gl_FragColor=vec4(vC*${tinted ? 'uTint*' : ''}uI,a);
      }`,
  }));
  m.frustumCulled = false;
  m.matrixAutoUpdate = false;
  return m;
}

export class Look {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.open = 0; // 0 raining, 1 the sky has opened
    this.openRate = 0;
    this.quality = 0;
    this.U = world.U;
    this.buildRain();
    this.buildSplashes();
    this.buildShafts(world.spots);
    this.buildHaze(world.spots);
    this.buildNeonLights(world.spots);
  }

  // The payoff. The server's coilDead event calls this, and so can the ending.
  openSky(seconds = 6) {
    if (this.openRate > 0 || this.open >= 1) return;
    this.openRate = 1 / seconds;
  }

  closeSky() {
    this.open = 0;
    this.openRate = 0;
  }

  // Rain is a brush too: slanting dashes of paint, each with a little body and a hue of its own,
  // thick up close and fine in the distance. A dash wraps around the camera as one thing, so it
  // can't stretch across the box. Its foot is clamped to the height map: above a roof it stops at
  // the tiles, under an eave it doesn't exist. It takes the color of the air it's in, and of any
  // lamp below it.
  buildRain() {
    const n = 3400;
    this.rainCount = n;
    const a = new Float32Array(n * 4);
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      a.set([(Math.random() - 0.5) * 70, Math.random() * 45, (Math.random() - 0.5) * 70, 0.5 + Math.random() * Math.random() * 1.2], i * 4);
      // The seed's whole part marks every fourth dash as one of the near ones, in a tighter box.
      b[i] = Math.random() * 0.999 + (i % 4 === 0 ? 1 : 0);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, 1, 0, 1, -1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(b, 1));
    g.instanceCount = n;
    this.rainU = { t: { value: 0 }, a: { value: 1 }, gone: { value: 0 }, vel: { value: new THREE.Vector3() }, cam: this.U.cam, uH: this.U.height, uL: this.U.lightMap, uRes: this.U.res, uFog: this.U.fogColor };
    this.rain = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this.rainU,
      vertexShader: `
        uniform float t,gone;uniform vec3 cam,vel,uFog;uniform vec2 uRes;uniform sampler2D uH,uL;
        attribute vec4 aP;attribute float aSeed;varying float vA,vV,vL,vSeed;varying vec3 vC;
        void main(){
          vec3 p=aP.xyz;
          float aS=fract(aSeed);
          float box=aSeed>=1.?14.:35.;
          float fall=t*(26.+aS*12.);
          p.y-=fall;
          p.x+=fall*${RAIN_SLANT};
          p.y=mod(p.y-cam.y+16.,box>20.?45.:26.)+cam.y-(box>20.?16.:9.);
          p.x=mod(p.x-cam.x+box,box*2.)+cam.x-box;
          p.z=mod(p.z-cam.z+box,box*2.)+cam.z-box;
          vec2 uv=p.xz/${SPAN}.+.5;
          float roof=max(texture2D(uH,uv).r,0.);
          float top=p.y+aP.w;
          if(top<roof||aS<gone){gl_Position=vec4(2.,2.,2.,1.);vA=0.;vC=vec3(0.);vV=0.;vL=0.;vSeed=0.;return;}
          vec4 c0=projectionMatrix*viewMatrix*vec4(p.x,max(p.y,roof),p.z,1.);
          vec4 c1=projectionMatrix*viewMatrix*vec4(vec3(p.x-aP.w*${RAIN_SLANT},top,p.z)+vel*(.6+aP.w),1.);
          vec2 s0=c0.xy/max(c0.w,.05)*uRes;
          vec2 s1=c1.xy/max(c1.w,.05)*uRes;
          vec2 dir=normalize(s1-s0+vec2(.0001));
          // Half a width in pixels: a broad mark near you, a hair across the street.
          float wide=clamp(projectionMatrix[1][1]*uRes.y*(.011+.011*aS)/max(c0.w,.5),.8,3.2);
          vec4 q=position.x<.5?c0:c1;
          q.xy+=vec2(-dir.y,dir.x)*position.y*wide/uRes*2.*q.w;
          gl_Position=q;
          vec3 sl=texture2D(uL,uv).rgb;
          // Not every dab is the same blue: a stroke's own hue, then the air's, then any lamp's.
          vC=mix(vec3(.38,.76,.84),vec3(.62,.68,1.),fract(aS*7.))+uFog*.25+sl*sl*2.8;
          // One dab in five is dark, the paint that shows where the air behind it is bright.
          if(fract(aS*29.)<.2)vC=vec3(.02,.09,.14)+sl*sl*.3;
          vA=(.22+.36*fract(aS*13.))*smoothstep(1.2,4.5,c0.w);
          vV=position.y;vL=position.x;vSeed=aS;
        }`,
      fragmentShader: `
        uniform float a;varying float vA,vV,vL,vSeed;varying vec3 vC;
        void main(){
          float e=1.-smoothstep(.45,1.,abs(vV));
          float n=fract(sin(floor(vV*2.5+vSeed*40.)*91.7)*43758.5);
          float end=smoothstep(0.,.12,vL)*(1.-smoothstep(.72+.2*n,1.,vL));
          gl_FragColor=vec4(vC*(.8+.5*n),vA*e*end*a);
        }`,
    }));
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
  }

  // Little crowns of water wherever the height map says rain lands: tiles, decks, paving.
  buildSplashes() {
    const n = 1100;
    this.splashCount = n;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([Math.random(), Math.random(), Math.random()], i * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a, 3));
    this.splashU = { t: { value: 0 }, a: { value: 1 }, cam: this.U.cam, uH: this.U.height, uL: this.U.lightMap, uPx: { value: 1 } };
    this.splash = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.splashU,
      vertexShader: `
        uniform float t,uPx;uniform vec3 cam;uniform sampler2D uH,uL;
        varying float vK;varying vec3 vC;
        float hsh(float n){return fract(sin(n)*43758.5453);}
        void main(){
          float c=t*(2.4+position.z*1.3)+position.x*17.;
          float id=floor(c);
          vK=fract(c);
          vec2 q=vec2(hsh(id+position.x*91.7),hsh(id*1.3+position.y*57.3))*56.;
          q=mod(q-cam.xz+28.,56.)+cam.xz-28.;
          vec2 uv=q/${SPAN}.+.5;
          float y=max(texture2D(uH,uv).r,0.)+.04;
          vec4 mv=viewMatrix*vec4(q.x,y,q.y,1.);
          float d=-mv.z;
          gl_PointSize=clamp(92.*uPx/max(d,.1),2.,24.)*(.5+vK*.9);
          vec3 sl=texture2D(uL,uv).rgb;
          vC=vec3(.62,.74,.9)+sl*sl*2.4;
          gl_Position=projectionMatrix*mv;
          if(d>42.||d<1.){gl_Position=vec4(2.,2.,2.,1.);}
        }`,
      fragmentShader: `
        uniform float a;varying float vK;varying vec3 vC;
        void main(){
          // A flattened ring that opens and thins, plus two flecks thrown up from it.
          vec2 p=gl_PointCoord*2.-1.;
          float r=length(vec2(p.x,(p.y-.35)*2.6));
          float ring=(1.-smoothstep(0.,.12,abs(r-vK*.9)))*(1.-vK);
          float fleck=2.-smoothstep(0.,.16,length(p-vec2(-.34*vK,.2-vK*.9+vK*vK*.6)))-smoothstep(0.,.13,length(p-vec2(.4*vK,.25-vK*.75+vK*vK*.5)));
          float m=ring+fleck*(1.-vK)*.8;
          if(m<.01)discard;
          gl_FragColor=vec4(vC*1.3,min(m,1.)*.9*a);
        }`,
    }));
    this.splash.frustumCulled = false;
    this.scene.add(this.splash);
  }

  // Cones of light under the signs and lanterns, great teal beams falling between the
  // towers, and low sun shafts in the haze. Additive, feathered, no real volumetrics.
  buildShafts(spots) {
    const street = { p: [], n: [], t: [], c: [] };
    for (const s of spots.signs) {
      if (s.y > 26) continue;
      pushCone(street, [s.x, s.y, s.z], [s.x + (s.x > 0 ? -1 : 1) * 0.8, 0, s.z], 0.5, 2.6 + s.y * 0.3, col(s.color), 0.1, 8);
    }
    for (const l of spots.lamps) pushCone(street, [l.x, l.y, l.z], [l.x, 0, l.z], l.r * 0.5, l.r * 3.4 + l.y * 0.32, col(l.color), 0.2, 10);
    // Luminous air between the towers: the teal of the street's far end, falling.
    for (const [x, z, r0, r1, k] of spots.beams) pushCone(street, [x, 72, z], [x - 3, 0, z + 2], r0, r1, col(0x56e6e0), k, 12);
    this.shaftU = { uNoise: this.U.noise, uStrokes: this.U.strokes, uTime: this.U.time, uI: { value: 1 }, uFogFar: this.U.fogFar, uTint: { value: new THREE.Color(1, 1, 1) } };
    this.shafts = coneMesh(street, this.shaftU, false, true);
    this.scene.add(this.shafts);

    const sun = { p: [], n: [], t: [], c: [] };
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + Math.sin(i * 7.3) * 0.3;
      const d = 62 + ((i * 37) % 11) * 8;
      const x = Math.sin(a) * d;
      const z = Math.cos(a) * d;
      const r = 5 + (i % 4) * 3.4;
      pushCone(sun, [x - 34, 124, z + 22], [x + 26, 8, z - 16], r, r * 2.2, white, 0.26 + (i % 3) * 0.08, 12);
    }
    this.sunU = { uNoise: this.U.noise, uTime: this.U.time, uI: { value: 0 }, uFogFar: this.U.fogFar, uTint: { value: new THREE.Color() } };
    this.sunShafts = coneMesh(sun, this.sunU, true);
    this.scene.add(this.sunShafts);

    // The one that matters: moonlight down through the torn hole, when it opens.
    const moon = { p: [], n: [], t: [], c: [] };
    pushCone(moon, [-40, 240, -110], [0, 0, 0], 70, 120, col(0xbcd2ff), 0.4, 24);
    pushCone(moon, [-40, 240, -110], [0, 40, 0], 26, 44, col(0xe6efff), 0.34, 16);
    this.moonU = { uNoise: this.U.noise, uTime: this.U.time, uI: { value: 0 }, uFogFar: { value: 900 }, uTint: { value: new THREE.Color(1, 1, 1) } };
    this.moonShaft = coneMesh(moon, this.moonU, false);
    this.moonShaft.visible = false;
    this.scene.add(this.moonShaft);
  }

  // Soft colored air around the lights: what makes a pool of light look like it's in
  // something. One draw call of billboards, each tinted by its source.
  buildHaze(spots) {
    const list = [];
    for (const s of spots.signs) if (s.y < 30) list.push([s.x, s.y, s.z, 5 + s.h * 0.75, s.color, 0.13]);
    for (const l of spots.lamps) list.push([l.x, l.y, l.z, 3.5 + l.r * 5, l.color, 0.24]);
    for (const b of spots.banks) list.push(b);
    const n = list.length;
    this.hazeCount = n;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const a = new Float32Array(n * 4);
    const c = new Float32Array(n * 4);
    list.forEach(([x, y, z, size, color, k], i) => {
      const cc = col(color);
      a.set([x, y, z, size], i * 4);
      c.set([cc.r, cc.g, cc.b, k], i * 4);
    });
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('aC', new THREE.InstancedBufferAttribute(c, 4));
    g.instanceCount = n;
    // Rings of strokes hang around these same lights as sprites from levels/*.js. This stays as
    // the soft colored air they sit in, a little less of it than before they came.
    this.hazeU = { uNoise: this.U.noise, uTime: this.U.time, uI: { value: 1 } };
    this.haze = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: this.hazeU,
      vertexShader: `
        attribute vec4 aP,aC;uniform float uTime;varying vec2 vU,vN;varying vec4 vC;
        void main(){
          vec4 mv=viewMatrix*vec4(aP.xyz,1.);
          float d=-mv.z;
          mv.xy+=position.xy*aP.w;
          vU=position.xy*2.;
          vN=(aP.xz+position.xy*aP.w)*.03+vec2(uTime*.008,-uTime*.005);
          vC=aC;
          vC.a*=smoothstep(2.,aP.w*.9+3.,d);
          gl_Position=projectionMatrix*mv;
        }`,
      fragmentShader: `
        uniform sampler2D uNoise;uniform float uI;varying vec2 vU,vN;varying vec4 vC;
        void main(){
          float r=dot(vU,vU);
          if(r>1.)discard;
          float f=(1.-r);f*=f;
          float n=texture2D(uNoise,vN).r;
          gl_FragColor=vec4(vC.rgb,vC.a*f*(.4+.9*n)*uI*.55);
        }`,
    }));
    this.haze.frustumCulled = false;
    this.scene.add(this.haze);
  }

  // Two real lights that follow you from sign to sign, so the climbers and the nearest
  // walls pick up the neon they walk past. They never switch off, only dim: changing the
  // number of lights would recompile every material.
  buildNeonLights(spots) {
    this.neonSpots = spots.signs.filter((s) => s.y < 26);
    this.neon = [new THREE.PointLight(0x48f0ff, 0, 20, 1.5), new THREE.PointLight(0xff4fc0, 0, 20, 1.5)];
    for (const l of this.neon) {
      l.userData.want = new THREE.Color(l.color);
      l.userData.to = new THREE.Vector3(0, 6, 60);
      l.position.copy(l.userData.to);
      this.scene.add(l);
    }
    this.neonT = 0;
  }

  updateNeonLights(dt, focus) {
    this.neonT -= dt;
    if (this.neonT <= 0) {
      this.neonT = 0.25;
      let a = null;
      let ad = 1e9;
      let b = null;
      let bd = 1e9;
      for (const s of this.neonSpots) {
        const d = (s.x - focus.x) ** 2 + (s.z - focus.z) ** 2 + ((s.y + s.h * 0.5 - focus.y) * 0.5) ** 2;
        if (d < ad) { b = a; bd = ad; a = s; ad = d; } else if (d < bd) { b = s; bd = d; }
      }
      const set = (l, s) => {
        if (!s) return;
        l.userData.to.set(s.x, s.y + s.h * 0.5, s.z);
        l.userData.want.set(s.color);
        l.userData.d = s;
      };
      // Keep a light on its sign if it's still one of the nearest two, or they swap and streak.
      const [la, lb] = this.neon;
      if (lb.userData.d === a || la.userData.d === b) { set(lb, a); set(la, b); } else { set(la, a); set(lb, b); }
    }
    const k = 1 - Math.exp(-dt * 5);
    const low = Math.max(0, Math.min(1, (58 - focus.y) / 26)) * (1 - this.open);
    for (const l of this.neon) {
      l.position.lerp(l.userData.to, k);
      l.color.lerp(l.userData.want, k);
      l.intensity = 34 * low;
    }
  }

  // 0 is everything on. Higher numbers give up the things nobody will miss first.
  setQuality(level) {
    this.quality = level;
    this.rain.geometry.instanceCount = level >= 4 ? this.rainCount >> 2 : level >= 2 ? this.rainCount >> 1 : this.rainCount;
    this.splash.geometry.setDrawRange(0, level >= 2 ? this.splashCount >> 2 : level >= 1 ? this.splashCount >> 1 : this.splashCount);
    this.haze.geometry.instanceCount = level >= 4 ? 0 : level >= 2 ? this.hazeCount >> 2 : level >= 1 ? this.hazeCount >> 1 : this.hazeCount;
    this.shaftsOff = level >= 3;
  }

  // How much the opened sky takes over at this height. Above the cloud deck the night
  // was already there; the change up there is the sea tearing open beneath you.
  openWeight(y) {
    if (this.open <= 0) return 0;
    const k = Math.max(0, Math.min(1, (112 - y) / 16));
    return this.open * this.open * (3 - 2 * this.open) * k * k * (3 - 2 * k);
  }

  // rain: how much rain this height gets before the sky opens.
  update(dt, t, rain, pxScale, camera, focus, air) {
    if (this.openRate > 0) {
      this.open = Math.min(1, this.open + dt * this.openRate);
      if (this.open >= 1) this.openRate = 0;
    }
    const o = this.open;
    // The rain thins out drop by drop and is gone well before the sky finishes opening.
    const gone = Math.min(1, o * 2.4);
    const k = rain * (1 - gone * gone * 0.5);
    this.rainK = rain * (1 - gone);
    this.rainU.t.value = t;
    this.rainU.a.value = k;
    this.rainU.gone.value = gone * 1.02;
    this.rain.visible = k > 0.01 && gone < 1;
    this.splashU.t.value = t;
    this.splashU.a.value = this.rainK;
    this.splashU.uPx.value = pxScale;
    this.splash.visible = this.rainK > 0.02;
    this.U.rainK.value = this.rainK;
    this.U.open.value = o;

    // The air's own light: teal in the street, amber in the haze, gone once it's clear.
    const y = camera.position.y;
    const below = Math.max(0, Math.min(1, (54 - y) / 22));
    this.shafts.visible = !this.shaftsOff && below > 0.01 && o < 0.98;
    this.shaftU.uI.value = (1 - o) * below;
    this.haze.visible = below > 0.01 && o < 0.98;
    this.hazeU.uI.value = (1 - o) * below;
    const hazeBand = Math.max(0, Math.min(1, (y - 22) / 26)) * Math.max(0, Math.min(1, (102 - y) / 12));
    this.sunShafts.visible = !this.shaftsOff && hazeBand * (1 - o) > 0.01;
    this.sunU.uI.value = hazeBand * (1 - o);
    this.sunU.uTint.value.copy(air);
    // From above the sea you're standing in it: it only reads from under the clouds.
    const under = Math.max(0, Math.min(1, (92 - y) / 16));
    this.moonShaft.visible = o > 0.02 && under > 0.01;
    this.moonU.uI.value = under * Math.min(1, o * 1.6) * (0.75 + 0.25 * Math.sin(t * 0.4));
    this.updateNeonLights(dt, focus);
  }
}
