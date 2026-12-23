// The climber from a rigged GLB. Only loaded when a GLB actually arrived (see loadHero in
// climber.js). Same members as the code-built Climber, so the rest of the game can't tell:
//   root, update(state), strike(move), shoot(target), dodge(dx, dz), fillGhost(g, color),
//   hand, blade, state, face, vel, last, atk.
//
// The base animation is one mixer per player, crossfading the clips by state. Everything
// the clips can't know about goes on top of the mixer's result each frame: the blows, the
// arm along the line, the hands on an edge, the feet on the floor.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from '/shared/config.js';
import { Climber, LOOKS, ATTACKS, bladeColor } from './climber.js';

export const REQUIRED_BONES = ['hips', 'spine', 'chest', 'upperchest', 'neck', 'head', 'upperarm_L', 'lowerarm_L', 'hand_L', 'upperarm_R', 'lowerarm_R', 'hand_R', 'thigh_L', 'calf_L', 'foot_L', 'thigh_R', 'calf_R', 'foot_R'];
export const REQUIRED_CLIPS = ['Idle', 'Run', 'Jump', 'Fall', 'Land', 'Strike', 'StrikeSword', 'Death', 'Sit', 'Reel', 'Hang'];
const UPPER = ['spine', 'chest', 'upperchest', 'neck', 'head', 'shoulder_L', 'shoulder_R', 'upperarm_L', 'upperarm_R', 'lowerarm_L', 'lowerarm_R', 'hand_L', 'hand_R'];
const HEIGHT = 1.75; // the fox's height at its ear tips, and what the doors and railings were sized for
const ACCENT = [0x3ff2ff, 0xff9a50]; // the same colors as each player's line and label

const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const angleTo = (a, b) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const SHOT_TIME = 0.26;
const DODGE_TIME = CONFIG.dodge.time + 0.06;

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const vA = new THREE.Vector3();
const vB = new THREE.Vector3();
const vC = new THREE.Vector3();
const vE = new THREE.Vector3();
const vT = new THREE.Vector3();
const vS = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const q3 = new THREE.Quaternion();
const IDENT = new THREE.Quaternion();

// Turns a bone by a world-space rotation. Its parent's matrix must be current.
function turnBone(bone, q, weight = 1) {
  bone.parent.matrixWorld.decompose(vS, q2, v3);
  q3.copy(q2).invert();
  q1.copy(IDENT).slerp(q, weight);
  bone.quaternion.premultiply(q2).premultiply(q1).premultiply(q3).normalize();
  bone.updateWorldMatrix(false, true);
}

// A two-bone arm: put the hand on target, elbow toward hint (a world direction).
function reach(up, lo, ha, target, hint, weight) {
  if (weight < 0.01) return;
  vA.setFromMatrixPosition(up.matrixWorld);
  vB.setFromMatrixPosition(lo.matrixWorld);
  vC.setFromMatrixPosition(ha.matrixWorld);
  const la = vA.distanceTo(vB);
  const lb = vB.distanceTo(vC);
  vT.copy(target).sub(vA);
  const dist = clamp(vT.length(), Math.abs(la - lb) + 0.02, la + lb - 0.002);
  vT.normalize();
  const a = (la * la - lb * lb + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(la * la - a * a, 0));
  v1.copy(hint).addScaledVector(vT, -hint.dot(vT));
  if (v1.lengthSq() < 1e-5) v1.set(0, -1, 0).addScaledVector(vT, vT.y);
  v1.normalize();
  vE.copy(vA).addScaledVector(vT, a).addScaledVector(v1, h);
  v2.copy(vB).sub(vA).normalize();
  v3.copy(vE).sub(vA).normalize();
  const swing = new THREE.Quaternion().setFromUnitVectors(v2, v3);
  turnBone(up, swing, weight);
  vB.setFromMatrixPosition(lo.matrixWorld);
  vC.setFromMatrixPosition(ha.matrixWorld);
  v2.copy(vC).sub(vB).normalize();
  v3.copy(vA).addScaledVector(vT, dist).sub(vB).normalize();
  swing.setFromUnitVectors(v2, v3);
  turnBone(lo, swing, weight);
}

// ---- the kit: everything both players share ----

// Tracks that don't move a bone from where it rests only cost mixer time. A rig's finger
// chains and spare bones, and every scale track, go here.
function trimClip(clip, restOf) {
  const keep = [];
  for (const track of clip.tracks) {
    const [name, prop] = track.name.split('.');
    const rest = restOf(name);
    if (!rest || prop === 'scale') continue;
    const value = prop === 'quaternion' ? rest.quaternion.toArray() : rest.position.toArray();
    const n = track.getValueSize();
    let still = true;
    for (let i = 0; still && i < track.values.length; i += n) {
      let same = true;
      let flip = true;
      for (let k = 0; k < n; k++) {
        if (Math.abs(track.values[i + k] - value[k]) > 1e-3) same = false;
        if (Math.abs(track.values[i + k] + value[k]) > 1e-3) flip = false;
      }
      still = same || (prop === 'quaternion' && flip);
    }
    if (!still) keep.push(track);
  }
  clip.tracks = keep;
}

// How fast the ground would have to pass under this clip's planted foot, in metres a second.
function strideSpeed(scene, clip, footName) {
  const mixer = new THREE.AnimationMixer(scene);
  const action = mixer.clipAction(clip);
  action.play();
  const foot = scene.getObjectByName(footName);
  const steps = 48;
  const ys = [];
  const zs = [];
  for (let i = 0; i < steps; i++) {
    mixer.setTime((clip.duration * i) / steps);
    scene.updateMatrixWorld(true);
    v1.setFromMatrixPosition(foot.matrixWorld);
    ys.push(v1.y);
    zs.push(v1.z);
  }
  action.stop();
  mixer.uncacheRoot(scene);
  // While the foot is down it travels backward at the speed the body should be going.
  const floor = Math.min(...ys);
  const low = floor + (Math.max(...ys) - floor) * 0.3;
  const dtStep = clip.duration / steps;
  const back = [];
  for (let i = 0; i < steps; i++) {
    const next = (i + 1) % steps;
    if (ys[i] < low && ys[next] < low) back.push((zs[i] - zs[next]) / dtStep);
  }
  back.sort((a, b) => a - b);
  return back.length ? Math.abs(back[Math.floor(back.length * 0.75)]) : (Math.max(...zs) - Math.min(...zs)) * 2 / clip.duration;
}

// Toon in the same dialect as the world: a hard terminator on the one light, the world's
// halftone dots where it falls to shadow, an ink edge, and the player's accent on the rim.
// It stays a Lambert so fog, the height-keyed lights and the view's rim light all still work.
function toonMaterial(base, slot) {
  const look = LOOKS[slot] ?? LOOKS[0];
  const m = new THREE.MeshLambertMaterial({
    map: base.map ?? null,
    color: base.map ? 0xffffff : base.color,
    emissive: 0x1e2030,
    side: base.side,
  });
  const uniforms = { uTint: { value: new THREE.Color(look.cloak) }, uAccent: { value: new THREE.Color(ACCENT[slot] ?? ACCENT[0]) } };
  const compile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', 'attribute vec2 aAccent;varying vec2 vAccent;\n#include <common>')
      .replace('#include <begin_vertex>', 'vAccent=aAccent;\n#include <begin_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', 'uniform vec3 uTint,uAccent;varying vec2 vAccent;\n#include <common>')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float heroL=dot(diffuseColor.rgb,vec3(.3,.59,.11));
        diffuseColor.rgb=mix(diffuseColor.rgb,uTint*(.7+heroL*1.6),.5*(1.-smoothstep(.5,.82,heroL))*(1.-vAccent.y));
        diffuseColor.rgb=mix(diffuseColor.rgb,uAccent*(.42+heroL*1.1),vAccent.x*.75);
        totalEmissiveRadiance+=uAccent*vAccent.x*.2+diffuseColor.rgb*(.22+vAccent.y*.55);`)
      .replace('#include <opaque_fragment>', `
        #if NUM_DIR_LIGHTS>0
          float heroN=dot(normal,directionalLights[0].direction);
          float heroCut=smoothstep(.02,.12,heroN);
          vec3 heroSun=directionalLights[0].color*RECIPROCAL_PI*diffuseColor.rgb;
          outgoingLight+=heroSun*(heroCut*.72-max(heroN,0.));
        #else
          float heroCut=1.;
        #endif
        vec2 heroQ=mat2(.7071,-.7071,.7071,.7071)*gl_FragCoord.xy/4.5;
        float heroDot=1.-smoothstep(.2,.36,length(fract(heroQ)-.5));
        outgoingLight*=1.-heroDot*.34*(1.-heroCut);
        float heroV=abs(dot(normalize(vViewPosition),normal));
        outgoingLight+=uAccent*pow(1.-heroV,3.)*.3;
        outgoingLight=mix(outgoingLight,uAccent*1.5,smoothstep(.16,.04,heroV)*.35);
        #include <opaque_fragment>`);
  };
  // The view patches its height-keyed rim into any Lambert by assigning this. It's the same
  // color on both players, and here the rim is what tells them apart, so it stays out.
  Object.defineProperty(m, 'onBeforeCompile', { get: () => compile, set: () => {} });
  m.customProgramCacheKey = () => 'hero-toon';
  return m;
}

// A long thin edge along +z, built as a cross so it never goes edge-on. Same shape as the fox's.
function bladeGeometry(length = 1.75) {
  const p = [];
  for (const [w, t] of [[0.05, 0], [0, 0.05]]) {
    p.push(-w, -t, 0, w, t, 0, 0, 0, length, w, t, 0, -w, -t, 0, 0, 0, -0.08);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  return g;
}

// Throws if the file isn't a figure we can drive. The caller falls back to the fox.
export async function buildHeroKit(buffer) {
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  const scene = gltf.scene;
  let mesh = null;
  let tris = 0;
  scene.traverse((o) => {
    if (o.isSkinnedMesh) {
      if (!mesh) mesh = o;
      tris += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
    }
  });
  if (!mesh) throw new Error('no skinned mesh');
  const missingBones = REQUIRED_BONES.filter((n) => !scene.getObjectByName(n));
  const clips = new Map(gltf.animations.map((c) => [c.name, c]));
  const missingClips = REQUIRED_CLIPS.filter((n) => !clips.has(n));
  if (missingBones.length || missingClips.length) throw new Error(`missing ${[...missingBones, ...missingClips].join(', ')}`);
  scene.updateMatrixWorld(true);

  // Unposed height and feet, so a figure exported at any size stands on the floor at the right size.
  mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox;
  const scale = HEIGHT / Math.max(box.max.y - box.min.y, 1e-3);
  const footY = (n) => {
    const b = scene.getObjectByName(n);
    return b ? v1.setFromMatrixPosition(b.matrixWorld).y : Infinity;
  };
  const restFoot = Math.min(footY('foot_L'), footY('foot_R'));
  const restFloor = box.min.y;

  // Where the blade sits: along the forearm, out of the palm. Measured on the unposed rig.
  const handDir = (handName, armName) => {
    const hand = scene.getObjectByName(handName);
    const arm = scene.getObjectByName(armName);
    const dir = new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld).sub(v1.setFromMatrixPosition(arm.matrixWorld)).normalize();
    hand.matrixWorld.decompose(vS, q1, v3);
    return dir.applyQuaternion(q1.invert());
  };
  const bladeAxis = { L: handDir('hand_L', 'lowerarm_L'), R: handDir('hand_R', 'lowerarm_R') };

  for (const clip of clips.values()) trimClip(clip, (name) => scene.getObjectByName(name));
  const stride = {};
  for (const name of ['Walk', 'Run', 'Sprint']) {
    if (clips.has(name)) stride[name] = Math.max(0.5, strideSpeed(scene, clips.get(name), 'foot_L'));
  }
  for (const n of ['Land', 'Death', 'JumpStart', 'Hit', 'GetUp']) {
    const c = clips.get(n);
    if (c) c.oneShot = true;
  }

  // Forearms and shins carry the player's color, whatever the figure looks like: the one
  // thing that still separates two identical figures at the far end of a street.
  const accentBones = new Set(['lowerarm_L', 'lowerarm_R', 'hand_L', 'hand_R', 'calf_L', 'calf_R', 'foot_L', 'foot_R', 'toe_L', 'toe_R']);
  const joints = mesh.geometry.attributes.skinIndex;
  const weights = mesh.geometry.attributes.skinWeight;
  // Spare finger and toe bones count too: they hang off the named ones.
  const flags = mesh.skeleton.bones.map((b) => {
    for (let o = b; o; o = o.parent) if (accentBones.has(o.name)) return 1;
    return 0;
  });
  // The head keeps its own colors and a light of its own, the way the fox's mask does.
  const headFlags = mesh.skeleton.bones.map((b) => {
    for (let o = b; o; o = o.parent) if (o.name === 'head') return 1;
    return 0;
  });
  const accent = new Float32Array(joints.count * 2);
  const share = (table, i) => table[joints.getX(i)] * weights.getX(i) + table[joints.getY(i)] * weights.getY(i) + table[joints.getZ(i)] * weights.getZ(i) + table[joints.getW(i)] * weights.getW(i);
  for (let i = 0; i < joints.count; i++) {
    accent[i * 2] = THREE.MathUtils.smoothstep(share(flags, i), 0.45, 0.8);
    accent[i * 2 + 1] = THREE.MathUtils.smoothstep(share(headFlags, i), 0.3, 0.7);
  }
  mesh.geometry.setAttribute('aAccent', new THREE.BufferAttribute(accent, 2));

  const base = mesh.material;
  // Base color only. Normal and packed maps aren't sampled, so free them.
  for (const key of ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) base[key]?.dispose?.();
  const materials = [toonMaterial(base, 0), toonMaterial(base, 1)];
  const kit = { scene, clips, stride, scale, restFoot, restFloor, bladeAxis, tris, materials, blade: bladeGeometry() };
  kit.make = (slot) => new HeroClimber(kit, slot);
  return kit;
}

// ---- one player ----
class HeroClimber {
  constructor(kit, slot) {
    this.kit = kit;
    this.slot = slot;
    const look = LOOKS[slot] ?? LOOKS[0];
    this.look = look;
    this.root = new THREE.Group();
    // Leans, turns and sinks happen around the hips, the way the fox's body group does.
    this.pelvis = new THREE.Group();
    this.root.add(this.pelvis);
    this.model = cloneSkinned(kit.scene);
    this.model.scale.setScalar(kit.scale);
    this.pelvis.add(this.model);
    this.bone = {};
    this.model.traverse((o) => {
      if (o.isBone) this.bone[o.name] = o;
      if (o.isSkinnedMesh) {
        this.mesh = o;
        o.material = kit.materials[slot] ?? kit.materials[0];
        o.frustumCulled = false;
      }
    });
    this.skeleton = this.mesh.skeleton;
    this.pivot = this.bone.hips.position.y * kit.scale;
    this.pelvis.position.y = this.pivot;
    this.model.position.y = -this.pivot;
    this.footBones = ['foot_L', 'foot_R'].map((n) => this.bone[n]);
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = new Map();
    this.weights = new Map();
    this.current = null;

    // The overlay for blows: each clip's upper body, sampled by hand so it can be retimed.
    this.overlays = {};
    for (const clip of ['Strike', 'StrikeSword']) {
      const c = kit.clips.get(clip);
      this.overlays[clip] = { duration: c.duration, tracks: c.tracks.filter((t) => t.name.endsWith('.quaternion') && UPPER.includes(t.name.split('.')[0])).map((t) => ({ bone: this.bone[t.name.split('.')[0]], sample: t.createInterpolant() })) };
    }

    // Blade in the knife hand.
    this.bladeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, toneMapped: false, fog: false });
    this.blade = new THREE.Mesh(kit.blade, this.bladeMat);
    this.blade.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), kit.bladeAxis.L);
    this.blade.scale.setScalar(1 / kit.scale);
    this.blade.visible = false;
    this.blade.frustumCulled = false;
    this.bone.hand_L.add(this.blade);

    this.face = null;
    this.vel = new THREE.Vector3();
    this.last = null;
    this.atk = null;
    this.shotT = 1;
    this.shotAim = new THREE.Vector3();
    this.shotReal = false;
    this.dodgeT = 1;
    this.dodgeX = 0;
    this.dodgeZ = 0;
    this.landT = 1;
    this.wasGrounded = true;
    this.aimAmount = 0;
    this.grip = 0;
    this.grabT = 1;
    this.snap = 0;
    this.drop = 0;
    this.hand = new THREE.Vector3();
    this.state = 'idle';
    this.pose = { lean: 0, roll: 0, twist: 0 };

    // The fox's scarf, on the same code. It only asks body for an anchor.
    this.body = { localToWorld: (v) => this.scarfAnchor(v) };
    this.buildScarf(look);
    this.seg = 0.12; // the fox wore 1.8 m of it under a cloak; on a figure with arms it reads as a third arm
    this.play('Idle', Infinity);
    this.mixer.update(0);
  }

  scarfAnchor(v) {
    const chest = this.bone.upperchest;
    const neck = this.bone.neck;
    vS.setFromMatrixPosition(neck.matrixWorld);
    v3.setFromMatrixPosition(chest.matrixWorld).sub(vS).multiplyScalar(0.35).add(vS);
    const s = Math.sin(this.face);
    const c = Math.cos(this.face);
    return v.set(v3.x + c * v.x - s * 0.14, v3.y, v3.z - s * v.x - c * 0.14);
  }

  action(name) {
    let a = this.actions.get(name);
    if (!a) {
      const clip = this.kit.clips.get(name) ?? this.kit.clips.get('Idle');
      a = this.mixer.clipAction(clip);
      if (clip.oneShot) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      this.actions.set(name, a);
    }
    return a;
  }

  // Crossfades by keeping the weights summing to exactly one. A sum below one would let
  // the mixer blend toward the bind pose, which is how a T-pose shows through.
  play(name, rate = 14, dt = 0) {
    if (this.current !== name) {
      const a = this.action(name);
      const next = this.kit.clips.get(name) ?? this.kit.clips.get('Idle');
      if (next.oneShot) a.reset();
      else if (this.current && this.kit.stride[this.current] && this.kit.stride[name]) {
        // Between gaits, keep the feet where they are in the cycle.
        const was = this.action(this.current);
        a.time = (was.time / was.getClip().duration) * a.getClip().duration;
      }
      a.enabled = true;
      a.paused = false;
      a.play();
      if (!this.weights.has(name)) this.weights.set(name, 0);
      this.current = name;
    }
    const k = rate === Infinity ? 1 : damp(rate, dt);
    let sum = 0;
    for (const [n, w] of this.weights) {
      const nw = w + ((n === name ? 1 : 0) - w) * k;
      this.weights.set(n, nw);
      sum += nw;
    }
    for (const [n, w] of this.weights) {
      const nw = w / sum;
      const a = this.actions.get(n);
      if (nw < 0.004 && n !== name) {
        a.stop();
        this.weights.delete(n);
      } else {
        a.setEffectiveWeight(nw);
      }
    }
  }

  strike(move = 'slash') {
    const mv = CONFIG.melee.moves[move] ?? CONFIG.melee.moves.slash;
    this.atk = {
      move, def: ATTACKS[move] ?? ATTACKS.slash, t: 0,
      wind: mv.wind,
      swing: Math.max(0.1, mv.active),
      recover: mv.recover,
      total: mv.wind + Math.max(0.1, mv.active) + mv.recover + 0.12,
    };
    this.bladeMat.color.set(bladeColor(this.slot, move)).multiplyScalar(3.4);
  }

  shoot(target) {
    this.shotT = 0;
    this.shotReal = !!target;
    if (target) this.shotAim.set(target.x, target.y, target.z);
  }

  dodge(dx, dz) {
    this.dodgeT = 0;
    this.dodgeX = dx;
    this.dodgeZ = dz;
  }

  // Freezes this exact pose into a flat-colored after-image. The bones are copied once, so
  // an after-image costs one draw and no animation at all.
  fillGhost(g, color) {
    if (!g.mat) g.mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.6), transparent: true, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide });
    if (!g.hero) {
      // Anything the fox left in this slot stays hidden from now on.
      for (const m of g.meshes) m.visible = false;
      const src = this.skeleton;
      const bones = src.bones.map(() => new THREE.Bone());
      const skeleton = new THREE.Skeleton(bones, src.boneInverses);
      skeleton.computeBoneTexture();
      skeleton.update = () => {}; // holds still: nothing but fillGhost writes its matrices
      const mesh = new THREE.SkinnedMesh(this.mesh.geometry, g.mat);
      mesh.bindMode = THREE.AttachedBindMode;
      mesh.skeleton = skeleton;
      mesh.bindMatrix.copy(this.mesh.bindMatrix);
      mesh.frustumCulled = false;
      g.group.add(mesh);
      g.hero = { skeleton, mesh };
    }
    this.root.updateMatrixWorld(true);
    this.skeleton.update();
    g.hero.skeleton.boneMatrices.set(this.skeleton.boneMatrices);
    g.hero.skeleton.boneTexture.needsUpdate = true;
    g.mat.color.set(color).multiplyScalar(1.6);
    g.group.matrix.identity();
    g.group.matrixWorldNeedsUpdate = true;
  }

  // o: same fields as the fox reads.
  update(o) {
    const dt = Math.min(o.dt, 0.05);
    const root = this.root;
    if (!this.last) this.last = { x: o.x, y: o.y, z: o.z };
    // On something that carries you, only your own steps count as moving.
    if (o.carry) { this.last.x += o.carry.x; this.last.y += o.carry.y; this.last.z += o.carry.z; }
    const jumpDist = Math.hypot(o.x - this.last.x, o.y - this.last.y, o.z - this.last.z);
    const teleported = jumpDist > 5;
    const k = damp(12, dt);
    if (teleported) {
      this.vel.set(0, 0, 0);
      this.scarfReady = false;
    } else {
      const inv = 1 / Math.max(dt, 1e-3);
      this.vel.x += ((o.x - this.last.x) * inv - this.vel.x) * k;
      this.vel.y += ((o.y - this.last.y) * inv - this.vel.y) * k;
      this.vel.z += ((o.z - this.last.z) * inv - this.vel.z) * k;
    }
    this.last.x = o.x; this.last.y = o.y; this.last.z = o.z;
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const vy = o.vy ?? this.vel.y;

    let state = 'idle';
    if (o.sit) state = 'sit';
    else if (o.downed) state = 'downed';
    else if (o.ledge) state = o.ledge.ph === 0 ? 'ledgeHang' : 'pullUp';
    else if (o.hook) state = o.hook.hang ? 'hang' : 'reel';
    else if (!o.grounded) state = vy > 0.5 ? 'jump' : 'fall';
    else if (hs > 1.1) state = 'run';
    let pull = 0;
    if (o.ledge) {
      const L = o.ledge;
      const up = (o.y - L.hy) / Math.max(0.01, L.cy - L.hy);
      const over = ((L.hx - o.x) * L.nx + (L.hz - o.z) * L.nz) / Math.max(0.01, 0.97);
      pull = clamp(up, 0, 1) + clamp(over, 0, 1);
      if (state === 'pullUp' && pull < 1) state = 'climb';
      if (this.state !== 'ledgeHang' && state === 'ledgeHang') this.grabT = 0;
    }
    this.grabT = Math.min(1, this.grabT + dt / 0.3);
    this.state = state;

    if (o.grounded && !this.wasGrounded && state !== 'sit' && !this.wasOnLedge) this.landT = 0;
    this.wasOnLedge = !!o.ledge;
    this.wasGrounded = o.grounded;
    this.landT = Math.min(1, this.landT + dt / 0.34);
    if (this.atk) {
      this.atk.t += dt;
      if (this.atk.t >= this.atk.total) this.atk = null;
    }
    this.shotT = Math.min(1, this.shotT + dt / SHOT_TIME);
    this.dodgeT = Math.min(1, this.dodgeT + dt / DODGE_TIME);
    const free = state !== 'downed' && state !== 'sit';
    const striking = !!this.atk;
    const shooting = this.shotT < 1;
    const dodging = this.dodgeT < 1;

    if (this.face === null) this.face = o.faceYaw ?? o.yaw;
    let wantFace = this.face;
    let faceRate = 11;
    if (o.sit) wantFace = o.faceYaw ?? Math.PI;
    else if (o.ledge) {
      wantFace = Math.atan2(-o.ledge.nx, -o.ledge.nz);
      faceRate = 24;
    } else if (o.hook) {
      wantFace = Math.atan2(o.hook.x - o.x, o.hook.z - o.z);
      faceRate = 14;
    } else if (striking || shooting || dodging) {
      wantFace = o.yaw;
      faceRate = 30;
    } else if (hs > 1.2 && o.grounded && !o.downed) {
      wantFace = Math.atan2(this.vel.x, this.vel.z);
    }
    this.face += angleTo(this.face, wantFace) * damp(faceRate, dt);
    root.position.set(o.x, o.y, o.z);
    root.rotation.set(0, this.face, 0);

    // ---- which clip ----
    let clip = 'Idle';
    let rate = 12;
    let speed = 1;
    let lean = 0;
    const stride = this.kit.stride;
    if (state === 'idle') {
      if (this.landT < 1) { clip = 'Land'; rate = 26; speed = 1.6; }
    } else if (state === 'run') {
      clip = stride.Walk && hs < 3 ? 'Walk' : stride.Sprint && hs > 6.5 ? 'Sprint' : 'Run';
      speed = clamp(hs / (stride[clip] ?? 5), 0.35, 2);
      rate = 16;
    } else if (state === 'jump') { clip = 'Jump'; rate = 18; }
    else if (state === 'fall') { clip = 'Fall'; rate = 9; }
    else if (state === 'reel') {
      clip = 'Reel';
      rate = 16;
      const dy = o.hook.y - (o.y + 1.15);
      const flat = Math.hypot(o.hook.x - o.x, o.hook.z - o.z);
      const along = Math.atan2(flat, Math.max(dy, -3));
      const sp = clamp(Math.hypot(hs, this.vel.y) / 24, 0, 1);
      lean = clamp(along * 0.5 * (0.45 + sp * 0.55), -0.2, 0.9);
    } else if (state === 'hang') { clip = 'Hang'; rate = 12; }
    else if (state === 'ledgeHang' || state === 'climb') { clip = 'Hang'; rate = 22; }
    else if (state === 'pullUp') { clip = 'Land'; rate = 22; speed = 0.5; }
    else if (state === 'downed') { clip = 'Death'; rate = 8; speed = 1.3; }
    else if (state === 'sit') { clip = 'Sit'; rate = 5; }
    this.play(clip, rate, dt);
    this.action(clip).setEffectiveTimeScale(speed);
    this.mixer.update(dt);

    // ---- the body over the clip: blows, dashes, the line ----
    const body = { twist: 0, lean, roll: 0 };
    if (state === 'climb') {
      const h = clamp(pull, 0, 1);
      body.lean = h * h * (3 - 2 * h) * 0.6 - 0.1;
    } else if (state === 'pullUp') {
      const h = clamp(pull - 1, 0, 1);
      body.lean = 0.55 * (1 - h * h * (3 - 2 * h));
    }
    let overlayW = 0;
    let overlayT = 0;
    let overlay = null;
    let arms = null;
    if (striking && free) {
      const a = this.atk;
      const def = a.def;
      const { W, S, F } = def;
      const end = a.wind + a.swing;
      const tail = a.t > a.total - 0.16 ? 1 - (a.t - (a.total - 0.16)) / 0.16 : 1;
      const hand = tail * tail * (3 - 2 * tail);
      const lerp = (key, A, B, q) => (A[key] ?? 0) + ((B[key] ?? 0) - (A[key] ?? 0)) * q;
      for (const key of ['twist', 'lean', 'roll']) {
        let val;
        if (a.t < a.wind) val = lerp(key, W, W, 1) * (1 - (1 - a.t / a.wind) ** 2);
        else if (a.t < end) val = lerp(key, W, S, (a.t - a.wind) / a.swing);
        else val = lerp(key, S, F, Math.min(1, (a.t - end) / Math.max(0.05, a.recover * 0.6)));
        body[key] += val * hand;
      }
      // The arms come from the same poses as the fox's, so the knife hand is where the
      // drawn arc says it is. The clip gives the torso its weight.
      {
        let A = W; let B = W; let q = 1 - (1 - a.t / a.wind) ** 2;
        if (a.t >= a.wind && a.t < end) { A = W; B = S; q = (a.t - a.wind) / a.swing; q = q * q * (3 - 2 * q) * 0.25 + q * 0.75; }
        else if (a.t >= end) { A = S; B = F; q = Math.min(1, (a.t - end) / Math.max(0.05, a.recover * 0.6)); q = 1 - (1 - q) * (1 - q); }
        const mix = (key) => (A[key] ?? 0) + ((B[key] ?? 0) - (A[key] ?? 0)) * q;
        arms = { Lf: mix('armLf'), Ls: mix('armLs'), Rf: mix('armRf'), Rs: mix('armRs'), w: hand };
      }
      if (def.spin) {
        const q = clamp((a.t - a.wind) / (a.swing + a.recover * 0.8), 0, 1);
        body.twist += (1 - (1 - q) * (1 - q)) * def.spin * Math.PI * 2;
      }
      // The clip's reach is about a third of the way through it. Stretch the wind-up onto
      // the game's wind-up, the blow onto its active frames, and the rest after.
      overlay = this.overlays[MOVE_CLIP[a.move] ?? 'StrikeSword'];
      const hit = MOVE_HIT[a.move] ?? [0.22, 0.42];
      const D = overlay.duration;
      if (a.t < a.wind) overlayT = (a.t / a.wind) * hit[0] * D;
      else if (a.t < end) overlayT = (hit[0] + ((a.t - a.wind) / a.swing) * (hit[1] - hit[0])) * D;
      else overlayT = (hit[1] + ((a.t - end) / Math.max(0.05, a.total - end)) * (1 - hit[1])) * D;
      overlayW = Math.min(1, a.t / 0.03) * hand;
    }
    if (dodging && free) {
      const w = this.dodgeT < 0.15 ? this.dodgeT / 0.15 : this.dodgeT > 0.6 ? (1 - this.dodgeT) / 0.4 : 1;
      const fs = Math.sin(this.face);
      const fc = Math.cos(this.face);
      const along = this.dodgeX * fs + this.dodgeZ * fc;
      const side = this.dodgeX * fc - this.dodgeZ * fs;
      body.lean += (along * 0.8 - body.lean * 0.5) * w;
      body.roll += -side * 0.6 * w;
    }
    if (shooting) {
      const kick = Math.sin(this.shotT * Math.PI);
      body.twist -= 0.22 * kick;
    }
    const p = this.pose;
    const bl = damp(state === 'reel' || striking ? 30 : 16, dt);
    for (const key of ['lean', 'roll']) p[key] += (body[key] - p[key]) * bl;
    p.twist = body.twist;
    const pelvis = this.pelvis;
    pelvis.rotation.set(p.lean, p.twist, p.roll);

    // ---- feet on the floor ----
    // Clips are in place but not exact, so level them to where the unposed feet stand.
    pelvis.position.y = this.pivot;
    root.updateMatrixWorld(true);
    let snapWant = -this.kit.restFloor * this.kit.scale;
    if (o.grounded && (state === 'idle' || state === 'run') && !striking && !dodging) {
      const lowest = Math.min(v1.setFromMatrixPosition(this.footBones[0].matrixWorld).y, v2.setFromMatrixPosition(this.footBones[1].matrixWorld).y);
      snapWant = this.kit.restFoot * this.kit.scale - (lowest - o.y);
    } else if (state === 'sit') snapWant = this.snap;
    this.snap += (snapWant - this.snap) * damp(30, dt);

    // ---- hanging from an edge: the arms are what's holding, so the body hangs below them ----
    const holding = o.ledge && pull < 1.72;
    this.grip += ((holding ? 1 : 0) - this.grip) * damp(holding ? 40 : 18, dt);
    if (o.ledge) this.lastEdge = o.ledge;
    let dropWant = 0;
    if (o.ledge && pull < 1) {
      v1.setFromMatrixPosition(this.bone.upperarm_R.matrixWorld);
      const arm = this.armLength('R');
      const sag = o.ledge.top + 0.06 - arm * 0.86 - v1.y;
      const h = clamp(pull, 0, 1);
      dropWant = sag * (1 - h * h * (3 - 2 * h));
    }
    this.drop += (dropWant - this.drop) * damp(26, dt);
    pelvis.position.y = this.pivot + this.snap + this.drop;
    root.updateMatrixWorld(true);

    // ---- the blow's upper body ----
    if (overlay && overlayW > 0.01) {
      for (const tr of overlay.tracks) {
        const out = tr.sample.evaluate(overlayT);
        q1.fromArray(out);
        tr.bone.quaternion.slerp(q1, overlayW);
      }
      this.model.updateWorldMatrix(false, true);
    }

    // ---- the arms in the blow's pose ----
    if (arms) {
      pelvis.getWorldQuaternion(q2);
      for (const [up, lo, ha, f, sd, side] of [[this.bone.upperarm_L, this.bone.lowerarm_L, this.bone.hand_L, arms.Lf, arms.Ls, 1], [this.bone.upperarm_R, this.bone.lowerarm_R, this.bone.hand_R, arms.Rf, -arms.Rs, -1]]) {
        v1.setFromMatrixPosition(up.matrixWorld);
        vAim.set(Math.sin(sd), -Math.cos(sd) * Math.cos(f), Math.cos(sd) * Math.sin(f)).applyQuaternion(q2).multiplyScalar(this.armLength('L') * 1.2).add(v1);
        hintEdge.set(side * 0.5, -1, -0.6).applyQuaternion(q2);
        reach(up, lo, ha, vAim, hintEdge, overlayW * (side === 1 ? 1 : 0.75));
      }
    }

    // ---- the right arm along the line ----
    const hook = o.hook;
    const point = hook ?? (shooting && this.shotReal ? this.shotAim : null);
    const aimWant = point ? 1 : 0;
    this.aimAmount += (aimWant - this.aimAmount) * damp(shooting ? 60 : 26, dt);
    const hint = vDown.set(-Math.cos(this.face) * 0.6, -1, Math.sin(this.face) * 0.6);
    if (point && this.aimAmount > 0.01) {
      v1.setFromMatrixPosition(this.bone.upperarm_R.matrixWorld);
      vAim.set(point.x - v1.x, point.y - v1.y, point.z - v1.z).normalize().multiplyScalar(this.armLength('R') * 1.2).add(v1);
      reach(this.bone.upperarm_R, this.bone.lowerarm_R, this.bone.hand_R, vAim, hint, this.aimAmount);
    } else if (shooting && !this.shotReal) {
      // A dry fire: the arm snaps up and there's nothing in it.
      const lift = Math.sin(this.shotT * Math.PI);
      v1.setFromMatrixPosition(this.bone.upperarm_R.matrixWorld);
      vAim.set(Math.sin(this.face), 0.4, Math.cos(this.face)).normalize().multiplyScalar(this.armLength('R')).add(v1);
      reach(this.bone.upperarm_R, this.bone.lowerarm_R, this.bone.hand_R, vAim, hint, lift);
    }

    // ---- both palms on the lip ----
    if (this.grip > 0.01 && this.lastEdge) {
      const L = this.lastEdge;
      const lx = -L.nz;
      const lz = L.nx;
      for (const [up, lo, ha, side] of [[this.bone.upperarm_L, this.bone.lowerarm_L, this.bone.hand_L, 1], [this.bone.upperarm_R, this.bone.lowerarm_R, this.bone.hand_R, -1]]) {
        const sign = (lx * Math.cos(this.face) - lz * Math.sin(this.face)) >= 0 ? side : -side;
        vAim.set(L.ex + lx * sign * 0.24 - L.nx * 0.06, L.top + 0.06, L.ez + lz * sign * 0.24 - L.nz * 0.06);
        hintEdge.set(Math.cos(this.face) * side * 0.8, -1, -Math.sin(this.face) * side * 0.8);
        reach(up, lo, ha, vAim, hintEdge, this.grip);
      }
    }

    // ---- the head, at the end, when they look at each other ----
    if (state === 'sit' && o.gaze) {
      const side = this.slot ? -1 : 1;
      q3.setFromAxisAngle(UP, o.gaze * side * 0.95);
      turnBone(this.bone.head, q3.clone());
    }

    // ---- blade ----
    this.blade.visible = striking && free && this.atk.t < this.atk.wind + this.atk.swing + this.atk.recover * 0.5;
    if (this.blade.visible) {
      const a = this.atk;
      const grow = a.t < a.wind ? 0.25 + 0.75 * (a.t / Math.max(a.wind, 1e-3)) : 1;
      const end = a.wind + a.swing + a.recover * 0.5;
      const dying = a.t > end - 0.05 ? (end - a.t) / 0.05 : 1;
      const s = 1 / this.kit.scale;
      this.blade.scale.set(s * Math.max(0.2, dying), s * Math.max(0.2, dying), s * grow * Math.max(0.2, dying));
    }

    this.hand.setFromMatrixPosition(this.bone.hand_R.matrixWorld);
    this.moveScarf(o, dt, o.t, state);
  }

  armLength(side) {
    if (this[`arm${side}`]) return this[`arm${side}`];
    const up = this.bone[`upperarm_${side}`];
    const lo = this.bone[`lowerarm_${side}`];
    const ha = this.bone[`hand_${side}`];
    const len = v1.setFromMatrixPosition(up.matrixWorld).distanceTo(v2.setFromMatrixPosition(lo.matrixWorld)) + v2.distanceTo(v3.setFromMatrixPosition(ha.matrixWorld));
    this[`arm${side}`] = len;
    return len;
  }
}

const vDown = new THREE.Vector3();
const vAim = new THREE.Vector3();
const hintEdge = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// Which clip each blow's upper body comes from, and where its wind-up ends and its reach ends,
// as fractions of the clip.
const MOVE_CLIP = { slash: 'StrikeSword', cross: 'Strike', launcher: 'StrikeSword', air: 'StrikeSword', reel: 'Strike' };
const MOVE_HIT = { slash: [0.2, 0.42], cross: [0.25, 0.45], launcher: [0.2, 0.42], air: [0.2, 0.42], reel: [0.25, 0.45] };

// The scarf is the fox's own code: it reads root, body, face, slot, ribbons.
HeroClimber.prototype.buildScarf = Climber.prototype.buildScarf;
HeroClimber.prototype.moveScarf = Climber.prototype.moveScarf;
