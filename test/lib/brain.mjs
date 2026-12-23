// A scripted player. decide() takes what a player can see (their row from the snapshot)
// and returns intent: where to walk, what to aim at, what to press. The same brain drives
// the headless Game and the real browser client, so a stall in one is a stall in the other.
import { CONFIG } from '../../shared/config.js';
import { LEVEL, ROUTE } from '../../shared/level.js';
import * as sim from '../../shared/sim.js';

const coilMod = await import('../../shared/coil.js').catch(() => sim);
const { rayLevel } = sim;
const coilPoint = coilMod.coilPoint;
const surface = (i, coil) => (coilMod.coilSurface ? coilMod.coilSurface(i, coil.t, {}, coil.pose) : coilPoint(i, coil.t));
const forward = (i, coil) => (coilMod.coilForward ? coilMod.coilForward(i, coil.t, {}, coil.pose) : null);
const litPlate = (coil) => (coil.lit !== undefined ? coil.lit : coil.plates.findIndex((hp) => hp > 0));

const H = CONFIG.harpoon;
const norm = (o) => Math.hypot(o.x, o.y, o.z);

export class Brain {
  constructor() {
    this.wp = 0;
    this.retry = 0;
    this.phase = 'walk';
    this.waitT = 0;
    this.releaseAt = 0;
    this.log = [];
    this.stuckRef = null;
    this.bestProgress = 0;
  }

  // Picks the furthest route point that matches where the player is now.
  relocate(m, section) {
    // The last stand at or below this height. Everything on the route climbs, so height picks it.
    let best = 0;
    for (let i = 0; i < ROUTE.length; i++) {
      if (ROUTE[i].stand.y <= m.y + 1) best = i;
    }
    return best;
  }

  decide(state, me, t) {
    const m = me.m;
    const out = { mx: 0, jump: false, hook: false, attack: false, reload: false, aim: null, face: null, why: '' };
    if (state.over) return { ...out, why: 'over' };
    if (me.downed) return { ...out, why: 'downed' };

    // Something's coming: get out of the way of it, if the dash is ready.
    if (!m.hook && !m.lg && t - (this.lastDash ?? -9) > CONFIG.dodge.cooldown) {
      for (const e of state.enemies) {
        if (e.state !== 'pounce' && e.state !== 'bite' && e.state !== 'dive' && e.state !== 'lunge') continue;
        if (norm({ x: e.x - m.x, y: e.y - m.y - 1, z: e.z - m.z }) < 5.5) {
          out.dodge = true;
          this.lastDash = t;
          break;
        }
      }
    }

    // Reload whenever it's useful and safe.
    if (m.rounds < H.maxRounds && me.bones > 0 && !me.reloading) out.reload = true;

    // Riding the Coil: walk along its back to the lit plate and strike it. No key holds you on.
    if (m.rd) {
      out.why = 'ride';
      const coil = state.coil;
      const lit = coil ? litPlate(coil) : -1;
      if (!coil || lit < 0) return out;
      const target = CONFIG.coil.plateIndices[lit];
      const seg = m.rd.s;
      const pp = surface(target, coil);
      const d = norm({ x: pp.x - m.x, y: pp.y - m.y - CONFIG.player.chest, z: pp.z - m.z });
      const f = forward(seg, coil);
      if (f && Math.abs(target - seg) > 0.7) {
        const dir = target < seg ? 1 : -1;
        out.face = { x: m.x + f.x * dir * 5, y: m.y, z: m.z + f.z * dir * 5 };
        out.mx = 1;
      }
      out.attack = d < CONFIG.melee.range + CONFIG.coil.radius;
      out.aim = pp;
      out.why = `ride to ${target} from ${seg.toFixed(1)}`;
      return out;
    }
    // Thrown or knocked off it, and falling: a line back onto the body.
    if (state.coil?.alive && !m.hook && !m.g && m.vy < 0 && m.rounds > 0 && m.y > 100) {
      const coil = { ...state.coil, t: state.coil.t + 0.1 };
      const from = { x: m.x, y: m.y + CONFIG.player.chest, z: m.z };
      let best = null;
      let bd = H.range - 2;
      for (let k = 4; k < CONFIG.coil.segments - 4; k += 2) {
        const pt = surface(k, coil);
        const dd = norm({ x: pt.x - from.x, y: pt.y - from.y, z: pt.z - from.z });
        if (dd < bd && !rayLevel(LEVEL, from.x, from.y, from.z, (pt.x - from.x) / dd, (pt.y - from.y) / dd, (pt.z - from.z) / dd, dd)) { bd = dd; best = pt; }
      }
      if (best) {
        out.aim = best;
        out.face = best;
        out.hook = true;
        out.target = 'coil';
        out.why = 'recover';
        return out;
      }
    }
    this.wantLetGo = false;

    // Holding any other line: keep holding until the sim ends it.
    if (m.hook) {
      out.hook = !(m.hook.hang && !m.hook.on);
      out.aim = { x: m.hook.x, y: m.hook.y, z: m.hook.z };
      out.why = m.hook.on ? 'reel-enemy' : (m.hook.hang ? 'hang-letgo' : 'reel');
      return out;
    }

    // On an edge: hands are busy, and pushing away would let go.
    if (m.lg) {
      out.why = 'ledge';
      return out;
    }

    // Fight anything close. Slam by harpoon if rounds allow, otherwise walk in and swing.
    const chest = { x: m.x, y: m.y + CONFIG.player.chest, z: m.z };
    let nearest = null;
    // Against the Coil, minions only matter when they're on you. The plates are the fight.
    const boss = state.coil?.alive && state.coil.pose?.rise >= 1 && state.coil.lit >= 0;
    let nd = boss ? 7 : 22;
    for (const e of state.enemies) {
      if (boss && e.kind === 'flyer') continue;
      const d = norm({ x: e.x - chest.x, y: e.y - chest.y, z: e.z - chest.z });
      if (d < nd) { nd = d; nearest = e; }
    }
    if (nearest) {
      out.aim = { x: nearest.x, y: nearest.y, z: nearest.z };
      out.face = nearest;
      if (nd <= CONFIG.melee.range + nearest.r || nd <= CONFIG.melee.range + 0.8) out.attack = true;
      if (m.rounds > 0 && nd > 3 && nd < H.range - 4 && !this.hookCool(t)) {
        out.hook = true;
        out.target = 'enemy';
        this.lastEnemyHook = t;
      }
      out.mx = nd > 2.2 ? 1 : 0;
      if (nearest.y > m.y + 3 && m.g) out.jump = t % 1 < 0.4;
      out.why = `fight ${nearest.id} d=${nd.toFixed(1)}`;
      return out;
    }

    // The Coil, once it's up: hook the lit plate if it's in range, otherwise any of the body.
    const pose = state.coil?.pose;
    if (state.coil?.alive && m.y > 130 && m.g && this.wp >= 13 && (!pose || pose.rise >= 1)) {
      const i = litPlate(state.coil);
      if (m.rounds > 0 && i >= 0) {
        const coil = { ...state.coil, t: state.coil.t + 0.1 };
        let q = surface(CONFIG.coil.plateIndices[i], coil);
        let d = norm({ x: q.x - chest.x, y: q.y - chest.y, z: q.z - chest.z });
        const clear = (pt, dist) => !rayLevel(LEVEL, chest.x, chest.y, chest.z, (pt.x - chest.x) / dist, (pt.y - chest.y) / dist, (pt.z - chest.z) / dist, dist);
        if (d >= H.range - 2 || !clear(q, d)) {
          let best = null;
          let bd = H.range - 2;
          for (let k = 4; k < CONFIG.coil.segments - 4; k += 2) {
            const pt = surface(k, coil);
            const dd = norm({ x: pt.x - chest.x, y: pt.y - chest.y, z: pt.z - chest.z });
            if (dd < bd && clear(pt, dd)) { bd = dd; best = pt; }
          }
          if (best) { q = best; d = bd; }
        }
        out.aim = q;
        out.face = q;
        if (d < H.range - 2 && clear(q, d)) {
          out.hook = true;
          out.target = 'coil';
        }
        out.why = `coil plate ${i} d=${d.toFixed(0)}`;
        return out;
      }
    }

    // Otherwise, climb. Falling or teleported away means re-reading where we are.
    const here = this.relocate(m, state.section);
    if (m.g && here !== this.wp && Math.abs(ROUTE[this.wp].stand.y - m.y) > 4) {
      this.log.push(`t=${t.toFixed(0)} moved from wp ${this.wp} to ${here} at y=${m.y.toFixed(0)}`);
      this.wp = here;
    }
    const cur = ROUTE[this.wp].stand;
    const stepped = t < (this.sideUntil ?? -1) + 2;
    if (t < (this.sideUntil ?? -1) && m.g) {
      out.face = this.sideGoal;
      out.mx = 1;
      out.why = 'partner in the line';
      return out;
    }
    const atStand = (stepped && Math.abs(cur.y - m.y) < 1) || (Math.hypot(cur.x - m.x, cur.z - m.z) < (this.arrive ?? 0.7) && Math.abs(cur.y - m.y) < 1);
    if (!atStand) {
      out.face = this.around(m, cur);
      out.mx = 1;
      out.aim = { x: cur.x, y: cur.y + 1, z: cur.z };
      out.why = `walk wp ${this.wp}`;
      return out;
    }
    const next = ROUTE[this.wp + 1];
    if (!next) { out.why = 'route end'; return out; }
    const hookOpen = next.section <= state.section;
    if (!hookOpen) {
      out.why = `wait gate section ${state.section} -> ${next.section}`;
      return out;
    }
    if (next.hook) {
      out.face = next.hook;
      out.aim = next.hook;
      if (m.rounds <= 0) { out.why = 'out of rounds'; return out; }
      if (m.g) {
        // The partner standing in the line takes the shot, so step aside first.
        const bot = state.players.find((p) => p.id !== state.me && p.id !== me.id);
        if (bot && this.inLine(m, next.hook, bot.m)) {
          this.sideGoal = { x: m.x + (next.hook.z - m.z), y: m.y, z: m.z - (next.hook.x - m.x) };
          this.sideUntil = t + 0.5;
          out.face = this.sideGoal;
          out.mx = 1;
          out.why = 'partner in the line';
          return out;
        }
        out.hook = true;
        out.target = 'route';
        this.wp += 1;
        out.why = `hook to wp ${this.wp}`;
        return out;
      }
    }
    return out;
  }

  // A person walks around the tower rather than into it.
  around(m, goal) {
    const dx = goal.x - m.x;
    const dz = goal.z - m.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.5) return goal;
    const hit = rayLevel(LEVEL, m.x, m.y + 0.8, m.z, dx / d, 0, dz / d, d);
    // A roof's slope, or the floor it runs up to, is something to walk onto.
    if (!hit || hit.roof || hit.box.maxY - m.y < 1) return goal;
    const sign = dx * m.z - dz * m.x > 0 ? 1 : -1;
    return { x: m.x - (dz / d) * sign * 5, y: m.y, z: m.z + (dx / d) * sign * 5 };
  }

  inLine(m, tgt, o) {
    const oy = m.y + CONFIG.player.chest;
    const d = norm({ x: tgt.x - m.x, y: tgt.y - oy, z: tgt.z - m.z });
    const u = { x: (tgt.x - m.x) / d, y: (tgt.y - oy) / d, z: (tgt.z - m.z) / d };
    const c = { x: o.x - m.x, y: o.y + CONFIG.player.chest - oy, z: o.z - m.z };
    const along = c.x * u.x + c.y * u.y + c.z * u.z;
    if (along < 0.5 || along > d) return false;
    return norm({ x: c.x - u.x * along, y: c.y - u.y * along, z: c.z - u.z * along }) < 1.6;
  }

  hookCool(t) {
    return t - (this.lastEnemyHook ?? -9) < 0.5;
  }
}
