// Plays the real rules with scripted climbers, faster than real time, and prints how
// long each stretch took. It can't tell you whether anything is fun. It can tell you
// about pacing, soft-locks, and who can win alone.
//   node test/playtest.mjs [runs]
import { CONFIG } from '../shared/config.js';
import { LEVEL, ROUTE } from '../shared/level.js';
import { coilForward, coilPoint } from '../shared/coil.js';
import { Game } from '../server/game.js';
import { platePoint } from '../server/enemies.js';

export const SKILLS = {
  // Knows the game, aims well.
  expert: { start: 1, think: [0.2, 0.5], aim: 0.3, react: 0.1, miss: 0.05, dodge: 0.95, slam: 0.5, read: 0.5, walk: 1 },
  // Good at games, first time here.
  competent: { start: 6, think: [1, 2.8], aim: 1, react: 0.25, miss: 0.2, dodge: 0.8, slam: 0.2, read: 3, walk: 0.95 },
  // First time, unhurried, looking around, some wrong turns.
  novice: { start: 14, think: [3, 7], aim: 2.2, react: 0.5, miss: 0.35, dodge: 0.5, slam: 0.05, read: 6, walk: 0.8 },
};

export class Brain {
  constructor(game, id, skill, seed = 1) {
    this.game = game;
    this.id = id;
    this.s = skill;
    this.seed = seed >>> 0;
    this.seq = 0;
    this.wait = skill.start;
    this.holdHook = false;
    this.hookT = 0;
    this.swingWait = 0;
    this.section = -1;
    this.wanted = null;
    this.dashWait = 0;
  }

  // What a player sees coming and gets out of the way of, as well as their skill allows.
  threatened(p, dt) {
    const g = this.game;
    const m = p.m;
    this.dashWait -= dt;
    if (this.dashWait > 0) return false;
    let d = Infinity;
    for (const e of g.enemies) {
      const s = e.kind === 'centipede' ? (e.link === 0 ? e.chain.state : '') : e.state;
      if (s !== 'pounce' && s !== 'bite' && s !== 'dive' && s !== 'lunge') continue;
      d = Math.min(d, Math.hypot(e.x - m.x, e.y - m.y - 1, e.z - m.z));
    }
    for (const b of g.bolts ?? []) {
      const dx = m.x - b.x;
      const dz = m.z - b.z;
      if (dx * b.vx + dz * b.vz > 0) d = Math.min(d, Math.hypot(dx, m.y + 1 - b.y, dz));
    }
    if (d > 4.5 + this.s.react * 8) return false;
    this.dashWait = 0.45 + this.s.react;
    return this.rand() < this.s.dodge;
  }

  rand() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  gauss() {
    return (this.rand() + this.rand() + this.rand() - 1.5) * 1.15;
  }

  send(inp) {
    this.game.setInput(this.id, { seq: ++this.seq, jump: false, ...inp });
  }

  aimAt(x, y, z, err = this.s.aim) {
    const p = this.game.players.get(this.id);
    const d = Math.hypot(x - p.m.x, y - p.m.y, z - p.m.z);
    const e = (err * Math.PI / 180) * d;
    return { ax: x + this.gauss() * e, ay: y + this.gauss() * e, az: z + this.gauss() * e };
  }

  nextStand(p) {
    const list = ROUTE.filter((w) => w.section <= this.game.section);
    for (const w of list) if (w.stand.y > p.m.y + 1.2) return w;
    return null;
  }

  tick(dt) {
    const g = this.game;
    const p = g.players.get(this.id);
    if (!p) return;
    const m = p.m;
    const inp = { mx: 0, mz: 0, yaw: m.yaw, ax: m.x + Math.sin(m.yaw) * 20, ay: m.y + 1, az: m.z + Math.cos(m.yaw) * 20, hook: false, act: [] };
    if (p.downed || g.over) { this.holdHook = false; return this.send(inp); }
    if (p.rescueOffer && this.rand() < 0.4 * dt) inp.act.push('rescue'); // reads the slip, takes the line
    // Back at a lantern after a fall: start fresh.
    if (m.y > (this.prevY ?? m.y) + 5) this.tries = 0;
    this.prevY = m.y;
    if (g.section !== this.section) {
      this.section = g.section;
      this.wait = Math.max(this.wait, this.s.read);
    }
    this.wait -= dt;
    this.swingWait -= dt;
    if (p.m.rounds <= 2 && p.bones > 0 && !p.reloadT && this.rand() < 0.05) inp.act.push('reload');
    const dash = !m.hook && !m.ledge && this.threatened(p, dt);

    if (m.hook && this.holdHook) {
      this.hookT += dt;
      if (m.hook.hang && !m.hook.on) {
        // Stuck on a wall: let go and sort it out.
        if (this.hookT > 0.5) this.holdHook = false;
      }
    } else if (this.holdHook && this.hookT > 0.1) {
      this.holdHook = false;
    }

    const coil = g.coil?.alive ? g.coil : null;
    if (coil && g.section === 4) this.bossTick(p, inp, dt, coil);
    else if (!this.fight(p, inp, dt)) this.climb(p, inp, dt);
    inp.hook = this.holdHook;
    if (this.holdHook) this.hookT += dt;
    if (dash) { inp.act.push('dodge'); inp.mx = 0; inp.mz = this.rand() < 0.5 ? 1 : -1; }
    this.send(inp);
  }

  fight(p, inp, dt) {
    const g = this.game;
    const m = p.m;
    let e = null;
    let nd = 15;
    let up = null;
    let ud = 30;
    for (const o of g.enemies) {
      const d = Math.hypot(o.x - m.x, o.y - m.y, o.z - m.z);
      if (d < nd && o.y - m.y < 3.5) { nd = d; e = o; }
      if (o.kind === 'flyer' && d < ud) { ud = d; up = o; }
    }
    if (this.holdHook) return Boolean(e || up); // committed to the reel
    // A flyer overhead: nothing on the ground to fight, so line up a shot at it.
    if (!e && up) {
      const aim = this.aimAt(up.x, up.y, up.z);
      Object.assign(inp, aim);
      inp.yaw = Math.atan2(up.x - m.x, up.z - m.z);
      if (m.rounds > 0 && m.grounded && this.wait <= 0) {
        this.holdHook = true;
        this.hookT = 0;
        const [a, b] = this.s.think;
        this.wait = a + this.rand() * (b - a);
      }
      return true;
    }
    if (!e) return false;
    const aim = this.aimAt(e.x, e.y, e.z);
    Object.assign(inp, aim);
    inp.yaw = Math.atan2(e.x - m.x, e.z - m.z);
    if (nd > 3.6) inp.mx = this.s.walk;
    if (nd > 6 && m.rounds >= 3 && this.rand() < this.s.slam * dt * 2) {
      this.holdHook = true;
      this.hookT = 0;
      return true;
    }
    if (nd < CONFIG.melee.range + 0.8 && this.swingWait <= 0) {
      this.swingWait = CONFIG.melee.cooldown + this.s.react * this.rand();
      if (this.rand() > this.s.miss) inp.act.push('attack');
    }
    if (e.y - m.y > 3.5 && nd < 5 && m.grounded) inp.jump = true;
    return true;
  }

  climb(p, inp, dt) {
    const g = this.game;
    const m = p.m;
    const sec = g.sectionDef();
    const w = this.nextStand(p);
    const walkTo = (x, z) => {
      const d = Math.hypot(x - m.x, z - m.z);
      if (d > 0.8) {
        inp.yaw = Math.atan2(x - m.x, z - m.z);
        inp.mx = this.s.walk;
        // Walked into the spire: go around it, as anyone would.
        if (m.bumped) this.detour = 1.2;
        if (this.detour > 0) {
          this.detour -= 1 / CONFIG.tickHz;
          const r = Math.hypot(m.x, m.z) || 1;
          const sign = (m.z / r) * (x - m.x) - (m.x / r) * (z - m.z) >= 0 ? 1 : -1;
          inp.yaw = Math.atan2((m.z / r) * sign, (-m.x / r) * sign);
        }
      }
      return d;
    };
    if (this.holdHook) {
      if (w?.hook) Object.assign(inp, { ax: this.wanted?.ax ?? w.hook.x, ay: this.wanted?.ay ?? w.hook.y, az: this.wanted?.az ?? w.hook.z });
      return;
    }
    if (!w || !w.hook) {
      // Nothing higher to reach in this section: go to the lantern.
      if (!m.hook) walkTo(sec.lantern.x, sec.lantern.z);
      return;
    }
    if (!m.grounded) {
      const d = Math.hypot(w.stand.x - m.x, w.stand.z - m.z);
      if (d > 0.5) { inp.yaw = Math.atan2(w.stand.x - m.x, w.stand.z - m.z); inp.mx = 1; }
      return;
    }
    // Lost, off the route: step off the edge and start again from below.
    if (this.lastAimed === w && this.tries > 3) {
      inp.yaw = Math.atan2(m.x, m.z);
      inp.mx = 1;
      if (m.y < this.lostY - 1) this.tries = 0;
      return;
    }
    // Line up from where the route expects you to stand.
    const prev = ROUTE[ROUTE.indexOf(w) - 1];
    if (prev && Math.abs(prev.stand.y - m.y) < 1.5 && walkTo(prev.stand.x, prev.stand.z) > 1.2) return;
    inp.mx = 0;
    if (this.wait > 0) return;
    // Out of rounds: stand and wait for one to come back.
    if (m.rounds === 0) return;
    this.lostY = m.y;
    this.wanted = this.aimAt(w.hook.x, w.hook.y, w.hook.z);
    Object.assign(inp, this.wanted);
    inp.yaw = Math.atan2(w.hook.x - m.x, w.hook.z - m.z);
    if (this.lastAimed !== w) {
      this.lastAimed = w;
      this.tries = 0;
    }
    if (this.triedY !== undefined && Math.abs(this.triedY - m.y) > 1) this.tries = 0;
    this.triedY = m.y;
    this.tries += 1;
    this.holdHook = true;
    this.hookT = 0;
    const [a, b] = this.s.think;
    this.wait = a + this.rand() * (b - a);
  }

  bossTick(p, inp, dt, coil) {
    const g = this.game;
    const m = p.m;
    const c = g.cfg.coil;
    const ride = Boolean(m.ride);
    // Get out from under a strike.
    if (coil.strike?.ph === 'rear' && !ride) {
      const d = Math.hypot(m.x - coil.pose.tx, m.z - coil.pose.tz);
      if (d < c.strike.radius + 1 && (this.dodging ?? (this.dodging = this.rand() < this.s.dodge))) {
        inp.yaw = Math.atan2(m.x - coil.pose.tx, m.z - coil.pose.tz);
        inp.mx = 1;
        return;
      }
    } else {
      this.dodging = undefined;
    }
    if (ride) {
      const seg = m.ride.s;
      if (coil.lit < 0) { return; }
      const target = c.plateIndices[coil.lit];
      const pp = platePoint(g, coil.lit);
      Object.assign(inp, { ax: pp.x, ay: pp.y, az: pp.z });
      const f = coilForward(seg, coil.t, {}, coil.pose);
      const dir = target < seg ? 1 : -1;
      if (Math.abs(target - seg) > 0.7) {
        inp.yaw = Math.atan2(f.x * dir, f.z * dir);
        inp.mx = 1;
      }
      const d = Math.hypot(pp.x - m.x, pp.y - m.y - 1.15, pp.z - m.z);
      if (d < CONFIG.melee.range + 2.2 && this.swingWait <= 0) {
        this.swingWait = CONFIG.melee.cooldown + this.s.react * this.rand();
        if (this.rand() > this.s.miss) inp.act.push('attack');
      }
      return;
    }
    if (this.holdHook) {
      if (this.wanted) Object.assign(inp, this.wanted);
      return;
    }
    if (m.hook) return;
    if (!m.grounded) return; // falling: enjoy it, land
    if (g.enemies.some((e) => Math.hypot(e.x - m.x, e.y - m.y, e.z - m.z) < 7)) {
      this.fight(p, inp, dt);
      return;
    }
    if (coil.lit < 0 || coil.rise < 1 || this.wait > 0) return;
    if (m.rounds === 0) return;
    const pp = platePoint(g, coil.lit);
    const d = Math.hypot(pp.x - m.x, pp.y - m.y, pp.z - m.z);
    if (d > CONFIG.harpoon.range - 4) {
      // Too far: wait for it to come around, or aim at the nearest bit of body.
      let best = null;
      let bd = CONFIG.harpoon.range - 4;
      for (let i = 4; i < 44; i += 3) {
        const q = coilPoint(i, coil.t, {}, coil.pose);
        const di = Math.hypot(q.x - m.x, q.y - m.y, q.z - m.z);
        if (di < bd) { bd = di; best = q; }
      }
      if (!best) return;
      this.wanted = this.aimAt(best.x, best.y, best.z);
    } else {
      this.wanted = this.aimAt(pp.x, pp.y, pp.z);
    }
    Object.assign(inp, this.wanted);
    inp.yaw = Math.atan2(this.wanted.ax - m.x, this.wanted.az - m.z);
    this.holdHook = true;
    this.hookT = 0;
    const [a, b] = this.s.think;
    this.wait = a + this.rand() * (b - a);
  }
}

export function play({ humans = 1, skill = 'competent', seed = 1, maxTime = 900, log = false, config } = {}) {
  const game = new Game({ seed, ...(config ? { config } : {}) });
  const brains = [];
  for (let i = 0; i < humans; i++) {
    const id = `h${i}`;
    game.addHuman(id, id);
    brains.push(new Brain(game, id, SKILLS[Array.isArray(skill) ? skill[i] : skill], seed * 97 + i * 13));
  }
  const dt = 1 / CONFIG.tickHz;
  const marks = [];
  let last = 0;
  const stats = { downed: 0, falls: 0, climbFalls: 0, hurt: 0, damage: 0, dodged: 0, kills: 0, thrown: 0, strikes: 0, catches: 0, hooks: 0, teamRestarts: 0, plateTimes: [], bossStart: null, bossEnd: null };
  while (game.time < maxTime && !game.over) {
    for (const b of brains) b.tick(dt);
    game.step(dt);
    const snap = game.snapshot();
    for (const e of snap.events) {
      if (e.type === 'fallBack') stats.falls += 1;
      if (e.type === 'downed') stats.downed += 1;
      if (e.type === 'respawn') { stats.falls += 1; if (!game.enemies.length && !game.coil?.alive) stats.climbFalls += 1; }
      if (e.type === 'hurt') { stats.hurt += 1; stats.damage += e.amount; }
      if (e.type === 'dodged') stats.dodged += 1;
      if (e.type === 'death') stats.kills += 1;
      if (e.type === 'thrown') stats.thrown += 1;
      if (e.type === 'coilStrike') stats.strikes += 1;
      if (e.type === 'catch') stats.catches += 1;
      if (e.type === 'harpoonStick') stats.hooks += 1;
      if (e.type === 'teamRestart') stats.teamRestarts += 1;
      if (e.type === 'coilRise') stats.bossStart = game.time;
      if (e.type === 'coilDead') stats.bossEnd = game.time;
      if (e.type === 'plateBroken' || e.type === 'coilDead') stats.plateTimes.push(Math.round(game.time - (stats.bossStart ?? 0)));
      if (e.type === "section") {
        marks.push(`${e.section - 1}:${Math.round(game.time - last)}s`);
        last = game.time;
      }
      if (log && !['hit', 'swing', 'pickup', 'impact', 'hurt', 'harpoonStick', 'clank', 'plateHit'].includes(e.type)) console.log(game.time.toFixed(1), JSON.stringify(e));
    }
  }
  return { time: game.time, won: game.over === 'win', marks, stats, section: game.section, boss: stats.bossEnd && stats.bossStart ? stats.bossEnd - stats.bossStart : null };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const runs = Number(process.argv[2] || 4);
  const row = (name, opts) => {
    const out = [];
    for (let s = 1; s <= runs; s++) out.push(play({ ...opts, seed: s * 31 }));
    const avg = (f) => out.reduce((a, o) => a + f(o), 0) / out.length;
    const fails = out.filter((o) => !o.won).length;
    console.log(`${name.padEnd(26)} run ${(avg((o) => o.time) / 60).toFixed(1)} min  boss ${avg((o) => o.boss ?? 0).toFixed(0)} s  fails ${fails}  down ${avg((o) => o.stats.downed).toFixed(1)} falls ${avg((o) => o.stats.falls).toFixed(1)} (climbing ${avg((o) => o.stats.climbFalls).toFixed(1)}) hurt ${avg((o) => o.stats.hurt).toFixed(0)} dmg ${avg((o) => o.stats.damage).toFixed(0)} dodged ${avg((o) => o.stats.dodged).toFixed(1)} wipes ${avg((o) => o.stats.teamRestarts).toFixed(1)} thrown ${avg((o) => o.stats.thrown).toFixed(1)} strikes ${avg((o) => o.stats.strikes).toFixed(1)} hooks ${avg((o) => o.stats.hooks).toFixed(0)}`);
    console.log('   ', out[0].marks.join(' '), 'plates', out[0].stats.plateTimes.join(','));
  };
  row('solo+bot expert', { humans: 1, skill: 'expert' });
  row('solo+bot competent', { humans: 1, skill: 'competent' });
  row('solo+bot novice', { humans: 1, skill: 'novice' });
  row('pair expert', { humans: 2, skill: 'expert' });
  row('pair competent', { humans: 2, skill: 'competent' });
  row('pair novice', { humans: 2, skill: 'novice' });
}
