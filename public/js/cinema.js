// Camera language and moments: how playing the game is framed, second to second. Nothing
// here touches the rules or the simulation. The lens stays pointed exactly where the mouse
// points it (roll and field of view both leave the crosshair's ray alone, and moving the lens
// moves the aim's origin with it), and slow motion only slows the picture: prediction, input
// and the server keep real time. Each client frames its own view.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CONFIG } from '/shared/config.js';
import { rayLevel } from '/shared/sim.js';
import { audio } from './audio.js';

const C = CONFIG.cinema;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ss = (v) => { const k = clamp01(v); return k * k * (3 - 2 * k); };
const lerp = (a, b, k) => a + (b - a) * k;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

// The last pass. One fullscreen pass holds all of the film: lens water, neon streaks, speed
// lines, grade, vignette, the white of the cloud, the letterbox. Each part costs nothing
// while its amount is zero, and the expensive ones are only ever on at high quality.
// All of it is on the same canvas as the picture: one lookup of the brush tile (br), and every
// edge here, the air's and the cloud's and the bars', follows its strokes.
const FilmShader = {
  uniforms: {
    tDiffuse: { value: null },
    tBrush: { value: null },
    uTime: { value: 0 },
    uAspect: { value: 16 / 9 },
    uBars: { value: 0 },
    uDesat: { value: 0 },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uLift: { value: new THREE.Vector3(0, 0, 0) },
    uVig: { value: 0 },
    uVigColor: { value: new THREE.Vector3(0, 0, 0) },
    uWhite: { value: 0 },
    uHole: { value: 0 },
    uLines: { value: 0 },
    uLineColor: { value: new THREE.Vector3(1, 1, 1) },
    uDrops: { value: 0 },
    uSoft: { value: 0 }, // a film's focus: 0 sharp, 1 well out of it (scenes.js)
    uStreak: { value: 0 },
    uStreakColor: { value: new THREE.Vector3(0.4, 0.8, 1) },
    uImpact: { value: 0 },
    // Where each sibling is on the screen during an impact frame: center (uv) and radii. Zero: none.
    uKeepA: { value: new THREE.Vector4(0, 0, 0, 0) },
    uKeepB: { value: new THREE.Vector4(0, 0, 0, 0) },
  },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader: `
    varying vec2 vUv;
    uniform sampler2D tDiffuse,tBrush;
    uniform float uTime,uAspect,uBars,uDesat,uVig,uWhite,uHole,uLines,uDrops,uStreak,uSoft,uImpact;
    uniform vec3 uGain,uLift,uVigColor,uLineColor,uStreakColor;
    uniform vec4 uKeepA,uKeepB;
    float h1(float n){return fract(sin(n)*43758.5453);}
    float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    // One layer of water on the glass: beads that form, slide a little and dry.
    // xy is how far the bead bends the picture, z is how much bead is here.
    vec3 beads(vec2 p,float cells,float t){
      vec2 a=p*vec2(uAspect,1.)*cells;
      vec2 id=floor(a);
      vec2 f=fract(a)-.5;
      float s=h2(id);
      if(s<.45)return vec3(0.);
      float life=fract(t*(.07+s*.09)+s*7.);
      vec2 c=(vec2(h2(id+3.1),h2(id+7.7))-.5)*.55;
      c.y+=.28-life*life*.62;
      float r=mix(.07,.2,h2(id+11.3))*smoothstep(0.,.04,life);
      vec2 q=f-c;
      q.y*=1.+life*.5;
      float m=smoothstep(r,r*.72,length(q))*(1.-smoothstep(.7,1.,life));
      return vec3(q/max(r,.01)*m,m);
    }
    void main(){
      vec2 uv=vUv;
      vec2 d=vUv-.5;
      float r2=dot(d,d)*2.;
      float bead=0.;
      if(uDrops>.001){
        // Never over the middle of the frame, where the climber and the crosshair are.
        float edge=smoothstep(.1,.42,r2)*uDrops;
        vec3 b=beads(vUv,7.,uTime)+beads(vUv+.37,12.,uTime*1.2)*.8;
        uv-=b.xy*.024*edge;
        bead=b.z*edge;
      }
      vec3 c=texture2D(tDiffuse,uv).rgb;
      vec3 br=texture2D(tBrush,vUv*vec2(uAspect,1.)*.95).rgb;
      if(uSoft>.001){
        // Out of focus, as a lens is: a ring of taps, and what's bright spreads further. Only a film asks.
        vec2 rr=vec2(uSoft*.0065/uAspect,uSoft*.0065);
        vec3 s=c;float w=1.;
        for(int i=0;i<8;i++){
          float a=float(i)*.7854+br.b*.8;
          vec3 t=texture2D(tDiffuse,uv+vec2(cos(a),sin(a))*rr*(.6+.6*mod(float(i),2.))).rgb;
          float k=1.+dot(t,vec3(.3,.59,.11))*1.6;
          s+=t*k;w+=k;
        }
        c=s/w;
      }
      if(bead>0.)c+=bead*.05*(1.-uv.y)+bead*c*.1;
      if(uStreak>.001){
        // Neon on a wide lens smears sideways: a few taps along the row, bright parts only.
        float s=0.;
        for(int i=1;i<=3;i++){
          float o=float(i)*float(i)*.012;
          vec3 a=texture2D(tDiffuse,uv+vec2(o,0.)).rgb;
          vec3 b=texture2D(tDiffuse,uv-vec2(o,0.)).rgb;
          float w=1./(float(i)+.5);
          s+=(max(dot(a,vec3(.3,.59,.11))-.68,0.)+max(dot(b,vec3(.3,.59,.11))-.68,0.))*w;
        }
        c+=uStreakColor*s*uStreak*(.3+1.4*br.g);
      }
      if(uLines>.001){
        // Comic speed lines, by hand: dry strokes in from the frame's edge, redrawn eight times a
        // second, and they wander with the grain. The hairs of each give out on the way in.
        float ang=atan(d.y,d.x*uAspect)/6.2832+.5+(br.g-.5)*.01;
        float beat=floor(uTime*8.);
        float slot=floor(ang*72.);
        float on=step(.72-.2*uLines,h1(slot*1.7+beat));
        float reach=mix(.5,.86,h1(slot+beat*3.1))-uLines*.14;
        float cell=abs(fract(ang*72.)-.5)*2.;
        float r=sqrt(r2);
        float along=smoothstep(reach,reach+.3,r);
        float hair=step(mix(.55,.1,along),h1(floor(ang*860.)+beat*7.));
        float line=on*hair*smoothstep(0.,.25,along)*step(cell,(.25+along*.45)*(.5+h1(slot*3.3)));
        c=mix(c,uLineColor*(.72+.9*(br.g-.5)),line*.66*min(1.,uLines*1.6));
      }
      // The color goes, a stroke at a time: what's left is ink and pale wash, not a grey photograph.
      if(uDesat>.001){
        float g=dot(c,vec3(.3,.59,.11))+(br.r-.5)*.12;
        vec3 wash=mix(vec3(.05,.06,.14),vec3(.8,.8,.9),smoothstep(.02,.8,g));
        c=mix(c,wash,uDesat*smoothstep(.26,.5,br.r+uDesat*.5));
      }
      if(uImpact>.001){
        // An impact frame: for a frame or three the city is ink and paper, a woodblock print, cut
        // along the brush. Only the siblings' own cyan and orange stay lit, around the blow.
        // The same paper and ink as the glitch pass's ink flash. Most of the city goes to paper and
        // only its own dark lines and deepest shadows stay ink, so it reads as a print, not a photocopy.
        float g=dot(c,vec3(.3,.59,.11))+(br.r-.5)*.08;
        vec3 ip=mix(vec3(.05,.02,.12),vec3(.94,.86,.74),smoothstep(.04,.12,g));
        float hi=max(c.r,max(c.g,c.b));
        float cyan=smoothstep(.22,.42,min(c.g,c.b)-c.r);
        float orange=smoothstep(.3,.5,c.r-c.b)*smoothstep(.02,.12,c.g-c.b)*step(c.g,c.r); // not the monsters' pink
        // Only on and around the siblings themselves, their scarves and strokes: the city's own cyan
        // and amber neon goes to paper with the rest. The edge of each is cut along the brush.
        vec2 qa=(vUv-uKeepA.xy)/max(uKeepA.zw,vec2(1e-4));
        vec2 qb=(vUv-uKeepB.xy)/max(uKeepB.zw,vec2(1e-4));
        float wob=(br.b-.5)*.3;
        float near=max(step(1e-4,uKeepA.z)*(1.-smoothstep(.7,1.,length(qa)+wob)),step(1e-4,uKeepB.z)*(1.-smoothstep(.7,1.,length(qb)+wob)));
        float keep=max(cyan,orange)*smoothstep(.3,.55,hi)*near;
        c=mix(c,mix(ip,c,keep),uImpact*.9);
      }
      c=c*uGain+uLift;
      if(uVig>.001)c=mix(c,uVigColor,uVig*smoothstep(.2,1.05,r2+(br.r-.5)*.3));
      if(uWhite>.001){
        // Coming out of the cloud: it opens from the middle of the frame.
        // Its strokes are huge: a part of the tile stretched across the frame, so it comes in as big
        // soft pulls with the world showing between them, not as wallpaper.
        vec3 bw=texture2D(tBrush,vUv*vec2(uAspect,1.)*.23+vec2(.31,.17),2.).rgb;
        float n=(bw.r-.5)*.5;
        float open=uHole<=0.?1.:smoothstep(uHole*1.5-.14,uHole*1.5+.1,sqrt(r2)+n);
        // Cloud is paint too: cream and a little periwinkle, and it thins out along its strokes.
        vec3 wash=mix(vec3(1.,.965,.9),vec3(.9,.92,1.),smoothstep(.3,.74,bw.b))*(1.+(bw.g-.5)*.1);
        float wa=uWhite*open;
        c=mix(c,wash,clamp(wa+(bw.r-.5)*wa*(1.-wa)*3.6,0.,1.));
      }
      if(uBars>.001){
        float e=abs(vUv.y-.5)*2.+(br.g-.5)*.05;
        c=mix(c,vec3(.012,.01,.022),smoothstep(1.-uBars-.004,1.-uBars+.004,e));
      }
      gl_FragColor=vec4(c,1.);
    }`,
};

function wantsCalm() {
  try {
    if (new URLSearchParams(location.search).has('calm')) return true;
    if (localStorage.getItem('revolve-calm')) return true;
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch { return false; }
}

const KEEP_P = new THREE.Vector3();
const KEEP_R = 2.4;

export class Cinema {
  constructor(view) {
    this.view = view;
    this.calm = wantsCalm();
    this.pass = new ShaderPass(FilmShader);
    this.u = this.pass.uniforms;
    view.composer.addPass(this.pass);
    this.hud = null;
    this.beats = [];
    this.gaze = null;
    // What the view reads each frame.
    this.scale = 1; // how fast the picture runs
    this.boom = 0; // meters of extra boom
    this.fov = 0; // degrees added to the view
    this.roll = 0; // radians around the crosshair
    this.reset();
  }

  // A new climb. What's been seen can be seen again.
  reset() {
    this.beats.length = 0;
    this.gaze = null;
    this.scale = 1;
    this.boom = 0;
    this.fov = 0;
    this.roll = 0;
    this.pace = 0;
    this.rollNow = 0;
    this.sideNow = 0;
    this.riseNow = 0;
    this.dip = 0;
    this.dipV = 0;
    this.white = 0;
    this.hole = 0;
    this.warm = 0;
    this.desat = 0;
    this.hooked = false;
    this.nextRelease = 0;
    this.clock = 0;
    this.lastDeath = -100;
    this.broke = false;
    this.camY = undefined;
    this.whiteT = 0;
    this.flash = 0;
    this.flashDead = 0;
    this.deadT = undefined;
    this.rainLeft = 0;
    this.endBars = 0;
    this.revealedY = undefined;
    this.stoodFor = 0;
    this.downNow = 0;
    this.impactN = 0;
    this.impactT = 0;
  }

  setCalm(on) { this.calm = on; }

  // The very biggest hits: a deflect that breaks a mask, a finisher, the last kill of a fight.
  // Calm skips it.
  // True if it plays.
  impact() {
    if (this.calm) return false;
    this.impactN = 2;
    this.impactT = 0.05;
    audio.impactFrame(); // and a paper tear under it
    return true;
  }

  // Each sibling's patch of screen, for what an impact frame keeps lit: KEEP_R meters round the chest,
  // enough for the fox, the scarf and the stroke.
  keepMasks() {
    const v = this.view;
    const cam = v.camera;
    const out = [this.u.uKeepA.value, this.u.uKeepB.value];
    let i = 0;
    for (const a of v.players.values()) {
      if (i > 1) break;
      const g = a.group.position;
      const k = out[i++];
      KEEP_P.set(g.x, g.y + 1, g.z);
      const d = KEEP_P.distanceTo(cam.position);
      KEEP_P.project(cam);
      if (KEEP_P.z > 1 || d < 0.1) { k.set(0, 0, 0, 0); continue; }
      const ry = (0.5 * KEEP_R) / (d * Math.tan((cam.fov * Math.PI) / 360));
      k.set(KEEP_P.x * 0.5 + 0.5, KEEP_P.y * 0.5 + 0.5, ry / cam.aspect, ry);
    }
    for (; i < 2; i++) out[i].set(0, 0, 0, 0);
  }

  // ---- beats: a few seconds of framing that fade in, hold and fade out on their own ----
  play(o) {
    const b = { t: 0, in: 0.3, hold: 0, out: 0.6, fov: 0, boom: 0, bars: 0, slow: 1, slowFor: 0, skip: false, ...o };
    this.beats.push(b);
    return b;
  }

  // The player did something: anything that asked to get out of the way does.
  acted() {
    for (const b of this.beats) if (b.skip && b.gone === undefined) { b.from = this.level(b); b.gone = 0; }
    if (this.gaze?.skip) this.gaze = null;
  }

  level(b) {
    if (b.gone !== undefined) return b.from * (1 - ss(b.gone / C.skipOut));
    if (b.t < b.in) return ss(b.t / b.in);
    if (b.t < b.in + b.hold) return 1;
    return 1 - ss((b.t - b.in - b.hold) / b.out);
  }

  runBeats(real) {
    let fov = 0;
    let boom = 0;
    let bars = 0;
    let scale = 1;
    for (let i = this.beats.length - 1; i >= 0; i--) {
      const b = this.beats[i];
      b.t += real;
      if (b.gone !== undefined) b.gone += real;
      if (b.gone !== undefined ? b.gone >= C.skipOut : b.t >= b.in + b.hold + b.out) {
        this.beats.splice(i, 1);
        continue;
      }
      const k = this.level(b);
      fov += b.fov * k;
      boom = Math.max(boom, b.boom * k);
      bars = Math.max(bars, b.bars * k);
      if (b.slow < 1 && b.gone === undefined) scale = Math.min(scale, lerp(b.slow, 1, ss((b.t - b.slowFor) / C.slowOut)));
    }
    return { fov, boom, bars, scale };
  }

  // Is anything close enough that the framing should stay out of the way?
  danger(pos) {
    const st = this.view.states[this.view.states.length - 1];
    if (!st) return false;
    if (st.coil?.alive && (st.coil.pose?.rise ?? 1) >= 1) return true;
    for (const e of st.enemies ?? []) if (Math.hypot(e.x - pos.x, e.y - pos.y, e.z - pos.z) < C.dangerNear) return true;
    return false;
  }

  // ---- each frame, before the camera is placed ----
  tick(real, pos, mover, over) {
    const v = this.view;
    this.clock += real;
    const playing = Boolean(v.meId);
    const ride = Boolean(mover?.ride || (mover?.hook?.hang && mover.hook.on?.startsWith?.('coil:')));
    if (playing && !over && C.on.speed) this.tickSpeed(real, pos, mover, ride);
    if (playing && !over) this.tickDip(real, mover);
    if (playing && !over && C.on.clouds) this.tickClouds(real, pos);
    else this.white = 0;
    this.desat = 0;
    this.tickFall(real);
    this.safeNow = playing && !this.danger(pos);
    // Something's turned up: the framing that needs quiet gets out of the way at once.
    if (!this.safeNow && this.gaze?.quiet) this.gaze = null;
    if (!this.safeNow) for (const b of this.beats) if (b.quiet && b.gone === undefined) { b.from = this.level(b); b.gone = 0; }
    if (playing && !over && C.on.reveal) this.tickReveal(real, pos, mover);
    if (playing && C.on.down) this.tickDown(real);
    const sum = this.runBeats(real);
    const limitFov = this.calm ? C.calmFov : C.maxFov;
    this.fov = Math.max(-limitFov, Math.min(limitFov, sum.fov + (this.speedFov ?? 0)));
    this.boom = Math.min(C.maxBoom, sum.boom + (this.speedBoom ?? 0));
    this.scale = this.calm ? Math.max(C.calmSlow, sum.scale) : sum.scale;
    // The ending is one long shot: the bars stay.
    this.endBars = lerp(this.endBars ?? 0, over === 'win' ? C.endBars : 0, damp(1.2, real));
    this.bars = Math.min(C.maxBars, Math.max(sum.bars, this.endBars));
    this.roll = this.rollNow;
    this.finish(real, pos, over);
  }

  // Speed and swing. All of it follows what the climber is really doing.
  tickSpeed(real, pos, mover, ride) {
    const S = C.speed;
    const vx = mover.vx ?? 0;
    const vy = mover.vy ?? 0;
    const vz = mover.vz ?? 0;
    const speed = Math.hypot(vx, vy, vz);
    const air = !mover.grounded;
    const want = ride ? 0 : ss((speed - S.from) / (S.to - S.from));
    // Quick to pick up, slow to let go, so a line's end doesn't snap the frame back.
    this.pace = lerp(this.pace, want, damp(want > this.pace ? S.rise : S.fall, real));
    this.speedBoom = this.pace * S.boom;
    this.speedFov = this.pace * S.fov;

    // The camera's right, from where it's pointed.
    const d = this.view.camDir;
    const rl = Math.hypot(d.x, d.z) || 1;
    const rx = -d.z / rl;
    const rz = d.x / rl;
    const across = vx * rx + vz * rz;
    const lean = ride || !air || this.calm ? 0 : Math.max(-1, Math.min(1, across / S.bankAt));
    this.rollNow = lerp(this.rollNow, -lean * S.roll, damp(S.rollRate, real));
    // The lens trails what the climber does, a little and softly.
    const trail = ride || this.calm ? 0 : S.trail;
    this.sideNow = lerp(this.sideNow, Math.max(-S.sway, Math.min(S.sway, -across * trail)), damp(S.swayRate, real));
    this.riseNow = lerp(this.riseNow, Math.max(-S.sway, Math.min(S.sway, -vy * trail)), damp(S.swayRate, real));

    // Rain stretches along your own speed.
    const rainU = this.view.look.rainU;
    if (rainU.vel) rainU.vel.value.set(vx, vy, vz).multiplyScalar(ride || this.calm ? 0 : this.pace * S.stretch);

    // Letting go near the top of a swing: one breath, and the whole city in view.
    const hooked = Boolean(mover.hook);
    if (this.hooked && !hooked && air && !ride && speed >= S.releaseSpeed && vy > S.releaseFall && this.clock >= this.nextRelease) {
      this.nextRelease = this.clock + S.releaseEvery;
      const calmNow = !this.danger(pos);
      this.play({ name: 'release', in: 0.12, hold: 0.14, out: 0.85, fov: S.releaseFov, boom: 0.5, slow: calmNow ? S.releaseSlow : 1, slowFor: S.releaseHold });
    }
    if (hooked && !this.hooked) this.acted();
    this.hooked = hooked;
  }

  // After the lens has been placed: the small moves. Each is checked against the walls, and
  // none happens while a wall is being cut away behind you.
  lens(camPos) {
    const v = this.view;
    if (v.lensCut > 0) return;
    const d = v.camDir;
    const rl = Math.hypot(d.x, d.z) || 1;
    this.nudge(camPos, -d.z / rl * this.sideNow, this.riseNow - this.dip, d.x / rl * this.sideNow);
  }

  nudge(p, dx, dy, dz) {
    const l = Math.hypot(dx, dy, dz);
    if (l < 0.005) return;
    const v = this.view;
    const hit = rayLevel(v.cameraSlice(v.focus), p.x, p.y, p.z, dx / l, dy / l, dz / l, l + 0.3);
    const k = hit ? Math.max(0, hit.t - 0.3) / l : 1;
    p.x += dx * k;
    p.y += dy * k;
    p.z += dz * k;
  }

  // ---- film ----
  finish(real, pos, over) {
    const v = this.view;
    const u = this.u;
    const y = v.camera.position.y;
    const q = v.quality ?? 0;
    u.tBrush.value = v.world.U.brush.value;
    u.uTime.value = this.clock;
    u.uAspect.value = v.camera.aspect;
    u.uBars.value = this.bars;
    u.uLines.value = !v.meId || this.calm || over ? 0 : this.pace * this.pace * C.speed.lines;
    u.uLineColor.value.set(...(y > 58 && y < 98 ? C.grade.lineHaze : C.grade.lineNight));
    u.uWhite.value = this.calm ? this.white * 0.6 : this.white;
    u.uHole.value = this.hole;
    u.uDesat.value = this.desat;
    // Two or three drawn frames: at least two, and at least a twentieth of a second.
    u.uImpact.value = this.impactN > 0 || this.impactT > 0 ? 1 : 0;
    if (u.uImpact.value) this.keepMasks();
    this.impactN = Math.max(0, this.impactN - 1);
    this.impactT = Math.max(0, this.impactT - real);
    this.grade(y, q);
    // Warmth is a light as well as a grade: the lantern really does throw more for a moment.
    this.warm = Math.max(0, this.warm - real / C.lantern.warmFor);
    if (this.warm > 0) {
      const w = ss(this.warm) * C.lantern.warmth;
      u.uGain.value.x *= 1 + w * 0.12;
      u.uGain.value.y *= 1 + w * 0.03;
      u.uGain.value.z *= 1 - w * 0.12;
      this.lanternGain = 1 + w * 2.2;
    } else {
      this.lanternGain = 1;
    }
    // Water on the glass where it's raining; neon that smears along the lens below the haze.
    const rain = v.look?.rainK ?? 0;
    const wantDrops = C.on.lens && !this.calm && q <= C.lens.dropsAt ? ss(rain) * C.lens.drops : 0;
    this.dropsNow = lerp(this.dropsNow ?? 0, wantDrops, damp(0.8, real));
    u.uDrops.value = this.dropsNow > 0.01 ? this.dropsNow : 0;
    u.uStreak.value = C.on.lens && q <= C.lens.streakAt ? C.lens.streak * (1 - ss((y - 34) / 22)) : 0;
    // With nothing to do, the pass isn't drawn at all.
    this.pass.enabled = q < C.gradeBelow || this.warm > 0 || this.bars > 0 || this.white > 0 || this.desat > 0 || u.uLines.value > 0 || u.uImpact.value > 0;
  }

  // Light color by height: one tight grade per zone, blended as you climb.
  grade(y, q) {
    const G = C.grade;
    const u = this.u;
    const on = q < C.gradeBelow ? 1 : 0;
    const a = ss((y - 40) / 20); // street to haze
    const b = ss((y - 98) / 10); // haze to sky
    const pick = (i) => lerp(lerp(G.street[i], G.haze[i], a), G.sky[i], b);
    u.uGain.value.set(lerp(1, pick(0), on), lerp(1, pick(1), on), lerp(1, pick(2), on));
    u.uLift.value.set(pick(3) * on, pick(4) * on, pick(5) * on);
    u.uVig.value = pick(6) * on;
    u.uVigColor.value.set(0.015, 0.012, 0.03);
  }

  // ---- what happened ----
  onEvent(ev) {
    if (ev.type === 'death') this.lastDeath = this.clock;
    else if (ev.type === 'lantern' && C.on.lantern) this.lantern(ev.section);
    else if (ev.type === 'downed' && ev.target === this.view.meId && C.on.down) {
      const K = C.down;
      this.play({ name: 'down', in: 0.1, hold: K.hold, out: K.out, fov: K.fov, boom: K.boom, slow: K.slow, slowFor: K.slowFor });
    } else if (ev.type === 'revived' && C.on.together) {
      const me = this.view.meId;
      if (ev.target === me) {
        const mate = [...this.view.players.keys()].find((id) => id !== me);
        this.warm = Math.max(this.warm, 0.5);
        if (mate) this.together(mate);
      } else this.together(ev.target);
    } else if (ev.type === 'catch' && C.on.together) {
      const me = this.view.meId;
      if (ev.by === me) this.together(ev.who);
      else if (ev.who === me) this.together(ev.by);
    }
    else if (ev.type === 'cleared' && C.on.kill && this.clock - this.lastDeath < 1.5 && this.deadT === undefined) this.lastKill();
    else if (ev.type === 'coilRise' && C.on.coilRise) this.coilRise();
    else if (ev.type === 'coilDead' && C.on.coilDead) this.coilDead();
  }

  // A landing goes through the lens: it dips with the weight of the fall, and comes back.
  onLocal(what) {
    if (what === 'land' && C.on.landing) this.dipV = Math.min(1, Math.max(0, (this.fallSpeed ?? 0) - C.landing.from) / C.landing.span) * C.landing.kick * (this.calm ? 0.4 : 1);
  }

  tickDip(real, mover) {
    const K = C.landing;
    if (!mover.grounded) this.fallSpeed = Math.max(0, -(mover.vy ?? 0));
    else this.fallSpeed = lerp(this.fallSpeed ?? 0, 0, damp(30, real));
    // A stiff spring, a little under critical, on a real step.
    this.dipV += (-K.spring * this.dip - K.damp * this.dipV) * real;
    this.dip += this.dipV * real;
    if (this.dip < 0) { this.dip = 0; this.dipV = 0; }
  }

  // ---- the one thing that moves the player's aim: a look, cancelled by the mouse ----
  // It turns the same yaw and pitch the mouse does, so the crosshair stays true throughout.
  // Whatever changed since the last frame's turn is the player's hand, and a touch ends it.
  look(o) {
    this.gaze = { t: 0, dur: 2, rate: 2.2, moved: 0, keepWalking: false, skip: true, pitchMin: -1.1, pitchMax: 1.1, ...o };
  }

  steer(input, dt) {
    const g = this.gaze;
    if (!g) return;
    g.t += dt;
    if (g.t >= g.dur) { this.gaze = null; return; }
    if (g.yaw !== undefined) {
      g.moved += Math.abs(wrap(input.yaw - g.yaw)) + Math.abs(input.pitch - g.pitch);
      if (g.moved > C.mouseCancel) { this.gaze = null; return; }
    }
    const walking = MOVE_KEYS.some((k) => input.held.has(k));
    const to = g.target();
    if (to && (g.keepWalking || !walking)) {
      const o = this.view.camPos;
      const wantYaw = g.onlyPitch ? input.yaw : Math.atan2(to.x - o.x, to.z - o.z);
      const wantPitch = -Math.atan2(to.y - o.y, Math.hypot(to.x - o.x, to.z - o.z));
      const k = damp(g.rate, dt) * ss(g.t / 0.4) * (1 - ss((g.t - g.dur + 0.5) / 0.5));
      input.yaw += wrap(wantYaw - input.yaw) * k;
      input.pitch += (Math.max(g.pitchMin, Math.min(g.pitchMax, wantPitch)) - input.pitch) * k;
    }
    g.yaw = input.yaw;
    g.pitch = input.pitch;
  }

  // ---- the cloud deck: the biggest moment in the game ----
  tickClouds(real, pos) {
    const K = C.clouds;
    const y = this.view.camPos.y;
    const before = this.camY ?? y;
    this.camY = y;
    if (!this.broke && before < K.at && y >= K.at) {
      this.broke = true;
      if (y - before < 3) this.breakthrough(pos); // a respawn above the clouds isn't a breakthrough
    }
    if (this.whiteT > 0) {
      this.whiteT = Math.max(0, this.whiteT - real);
      const k = 1 - this.whiteT / K.flash;
      this.flash = 1 - ss(k);
      this.hole = 0.02 + k;
    } else {
      this.flash = 0;
      this.hole = 0;
    }
    // Going in, the first time: the white closes in over the last few meters.
    const inCloud = this.broke ? 0 : ss((y - K.from) / (K.at - K.from)) * K.approach;
    this.white = Math.max(inCloud, this.flash);
  }

  breakthrough(pos) {
    const K = C.clouds;
    const v = this.view;
    this.whiteT = K.flash;
    this.play({ name: 'clouds', in: 0.14, hold: K.hold, out: K.out, fov: K.fov, boom: K.boom, bars: K.bars, slow: K.slow, slowFor: K.slowFor });
    this.look({ dur: K.lookFor, rate: 1.7, target: () => K.moon, pitchMin: -0.7 });
    this.hud?.card(K.caption, K.title);
    this.moment('clouds');
    // The deck you've just come through, thrown out flat below you, in curls of its own paint.
    v.ring(pos.x, pos.y - 2.5, pos.z, 46, 0xfff4e6, 1.1, true);
    v.ring(pos.x, pos.y - 2.5, pos.z, 26, 0xfff2e2, 0.8, true);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      v.puff(pos.x + Math.sin(a) * 8, pos.y - 2 + Math.random() * 2, pos.z + Math.cos(a) * 8, 7 + Math.random() * 6, i % 3 ? 0xfff4ea : 0xc4d0f0, 0.9);
    }
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * 6.28;
      const out = 6 + Math.random() * 14;
      v.shard(pos.x, pos.y - 2, pos.z, Math.sin(a) * out, 10 + Math.random() * 18, Math.cos(a) * out, 0.07, 0.5, 0.07, 0xfff8f0, 1.6, 1 + Math.random() * 0.8, 9);
    }
  }

  // ---- the last kill of a wave: the world holds its breath for half a second ----
  lastKill() {
    const K = C.kill;
    this.play({ name: 'kill', in: 0.05, hold: K.hold, out: K.out, fov: K.fov, slow: K.slow, slowFor: K.slowFor });
    this.moment('lastKill');
  }

  // ---- you're down: the color goes, and the fall takes its time ----
  tickDown(real) {
    const K = C.down;
    const row = this.view.players.get(this.view.meId)?.data;
    this.downNow = lerp(this.downNow ?? 0, row?.downed ? 1 : 0, damp(row?.downed ? 3 : 7, real));
    if (this.downNow > 0.01) this.desat = Math.max(this.desat, K.desat * this.downNow);
  }

  // Both of you in the frame for a beat: a catch, or someone back on their feet.
  together(mate) {
    const K = C.together;
    this.play({ name: 'together', in: 0.2, hold: K.hold, out: K.out, fov: K.fov, boom: K.boom, skip: true });
    const a = this.view.players.get(mate);
    if (!a || !this.safeNow) return;
    const mid = (this.mid ??= { x: 0, y: 0, z: 0 });
    this.look({
      quiet: true, dur: K.lookFor, rate: K.lookRate, pitchMin: -0.6, pitchMax: 0.6,
      target: () => {
        const p = this.view.heldPos;
        const q = a.group.position;
        mid.x = (p.x + q.x) / 2; mid.y = (p.y + q.y) / 2 + 1; mid.z = (p.z + q.z) / 2;
        return mid;
      },
    });
  }

  // ---- a lantern lit: warmth, the partner in the frame, the city behind ----
  lantern(section) {
    const K = C.lantern;
    const v = this.view;
    const L = v.level.sections[section]?.lantern;
    if (!L || v.level.sections[section]?.boss) return; // the Coil's arrival has its own moment
    this.warm = 1;
    this.play({ name: 'lantern', quiet: true, in: 0.55, hold: K.hold, out: K.out, fov: K.fov, boom: K.boom, bars: K.bars, skip: true });
    v.ring(L.x, L.y + 1.65, L.z, 9, 0xffc080, 0.7);
    v.spark(L.x, L.y + 1.65, L.z, 0xffb060, 9, 0.8);
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * 6.28;
      const out = 0.6 + Math.random() * 2.2;
      v.shard(L.x, L.y + 1.7, L.z, Math.sin(a) * out, 1.5 + Math.random() * 3.5, Math.cos(a) * out, 0.035, 0.035, 0.035, 0xffa850, 4, 1.4 + Math.random() * 1.2, -0.8);
    }
    if (!this.safeNow) return;
    const mate = [...v.players.entries()].find(([id]) => id !== v.meId)?.[1];
    const mid = (this.lanternAim ??= { x: 0, y: 0, z: 0 });
    this.look({
      quiet: true, dur: K.lookFor, rate: K.lookRate, pitchMin: -0.5, pitchMax: 0.45,
      target: () => {
        const q = mate?.group.position;
        const near = q && Math.hypot(q.x - L.x, q.y - L.y, q.z - L.z) < K.mateNear;
        mid.x = near ? (L.x + q.x) / 2 : L.x;
        mid.y = L.y + 1.4;
        mid.z = near ? (L.z + q.z) / 2 : L.z;
        return mid;
      },
    });
    this.moment('lantern');
  }

  // ---- standing somewhere new and high, with nothing around you: see how far it's come ----
  tickReveal(real, pos, mover) {
    const K = C.reveal;
    const still = mover.grounded && !mover.hook && Math.hypot(mover.vx ?? 0, mover.vz ?? 0) < K.speed;
    this.stoodFor = still ? (this.stoodFor ?? 0) + real : 0;
    this.revealCheck = (this.revealCheck ?? 0) - real;
    // Walking away ends it early.
    if (Math.hypot(mover.vx ?? 0, mover.vz ?? 0) > K.leaveSpeed) for (const b of this.beats) if (b.name === 'reveal' && b.gone === undefined && b.t > 0.5) { b.from = this.level(b); b.gone = 0; }
    if (this.stoodFor < K.after || this.revealCheck > 0 || pos.y < (this.revealedY ?? K.startAt) + K.rise) return;
    this.revealCheck = 0.3;
    if (!this.safeNow || this.beats.length) return;
    // How much of what's around you is a long way down, and which way.
    const level = this.view.level;
    let open = 0;
    let ax = 0;
    let az = 0;
    for (let i = 0; i < K.rays; i++) {
      const a = (i / K.rays) * Math.PI * 2;
      const x = Math.sin(a);
      const z = Math.cos(a);
      // A long way down there, and nothing standing in the way of the view out.
      const below = rayLevel(level, pos.x + x * K.reach, pos.y + 0.5, pos.z + z * K.reach, 0, -1, 0, K.drop);
      const across = rayLevel(level, pos.x, pos.y + 1.5, pos.z, x, 0.06, z, K.view);
      if (!below && !across) { open += 1; ax += x; az += z; }
    }
    if (open < K.minOpen) return;
    this.revealedY = pos.y;
    this.play({ name: 'reveal', quiet: true, in: K.in, hold: K.hold, out: K.out, fov: K.fov, boom: K.boom, skip: true });
    const out = Math.hypot(ax, az) || 1;
    const far = (this.revealAim ??= { x: 0, y: 0, z: 0 });
    far.x = pos.x + (ax / out) * 40;
    far.y = pos.y - K.dropLook;
    far.z = pos.z + (az / out) * 40;
    this.look({ quiet: true, dur: K.lookFor, rate: K.lookRate, target: () => far, pitchMin: -0.3, pitchMax: 0.5 });
    const name = level.sections[this.view.section ?? 0]?.name;
    if (name && pos.y > K.titleFrom) this.hud?.card(`${Math.round(pos.y)} m up`, name);
    this.moment('reveal');
  }

  // For whoever wants to know: the sound, mostly. The clouds mean silence.
  moment(name) {
    window.dispatchEvent(new CustomEvent('revolve-moment', { detail: name }));
  }

  // ---- the Coil ----
  headNow() {
    return this.view.enemyView?.head?.position ?? null;
  }

  coilRise() {
    const K = C.coilRise;
    this.play({ name: 'coilRise', in: 0.7, hold: K.hold, out: K.out, fov: K.fov, boom: K.boom, bars: K.bars, skip: true });
    // Follow what's coming up, but don't stare at the floor while it's still far below.
    const seen = (this.seen ??= { x: 0, y: 0, z: 0 });
    this.look({
      dur: K.lookFor, rate: K.lookRate, keepWalking: true, pitchMin: -0.95, pitchMax: 0.35,
      target: () => {
        const h = this.headNow();
        if (!h) return null;
        seen.x = h.x; seen.z = h.z;
        seen.y = Math.max(h.y, this.view.heldPos.y - 6);
        return seen;
      },
    });
    this.moment('coilRise');
  }

  coilDead() {
    const K = C.coilDead;
    this.deadT = 0;
    this.rainLeft = K.rainFor;
    this.flashDead = K.flash;
    this.play({ name: 'coilDead', in: 0.5, hold: K.hold, out: K.out, fov: K.fov, boom: K.boom, bars: K.bars, skip: true });
    const seen = (this.seenDead ??= { x: 0, y: 0, z: 0 });
    this.look({
      dur: K.lookFor, rate: K.lookRate, pitchMin: -0.8, pitchMax: 0.5,
      target: () => {
        const h = this.headNow();
        if (!h) return null;
        seen.x = h.x; seen.y = h.y; seen.z = h.z;
        return seen;
      },
    });
    this.moment('coilDead');
  }

  // Everything that was the serpent comes down, for a while, around you.
  tickFall(real) {
    const K = C.coilDead;
    if (this.flashDead > 0) {
      this.flashDead = Math.max(0, this.flashDead - real * K.flashFade);
      this.white = Math.max(this.white, this.flashDead);
    }
    if (this.deadT !== undefined) {
      this.deadT += real;
      this.desat = Math.max(this.desat, K.desat * (1 - ss(this.deadT / K.desatFor)));
    }
    if (!(this.rainLeft > 0)) return;
    this.rainLeft -= real;
    const v = this.view;
    const p = v.heldPos;
    this.rainAcc = (this.rainAcc ?? 0) + real * K.rainRate;
    while (this.rainAcc >= 1) {
      this.rainAcc -= 1;
      const a = Math.random() * 6.28;
      const r = 3 + Math.random() * 30;
      v.shard(p.x + Math.sin(a) * r, p.y + 14 + Math.random() * 18, p.z + Math.cos(a) * r, Math.random() - 0.5, -7 - Math.random() * 7, Math.random() - 0.5, 0.09, 0.62, 0.09, 0xf4ecd8, 1.2, 2.8, 12);
    }
  }
}
