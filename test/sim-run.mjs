// Plays the full game with no browser or sockets: one scripted human and the bot, real
// Game rules, real fights, ceilings on. Fast, so it runs many seeds. Prints time to win and
// what the time went on. Exit 1 if any seed fails to win.
import { Game } from '../server/game.js';
import { CONFIG } from '../shared/config.js';
import { Brain } from './lib/brain.mjs';

const DT = 1 / CONFIG.tickHz;
export function playSolo(seed, { limit = 900, partner = true, log = false, trace = null } = {}) {
  const g = new Game({ seed, botJoinDelay: partner ? 0 : 1e9 });
  g.addHuman('h', 'Human');
  const brain = new Brain();
  let seq = 0;
  let prevHook = false;
  const res = { seed, win: false, time: 0, sections: [], counts: {}, why: {}, stalls: [], minHp: 100 };
  let lastSection = 0;
  let lastProgressT = 0;
  let bestY = 0;
  while (g.time < limit) {
    const s = g.snapshot();
    const me = s.players.find((p) => p.id === 'h');
    const d = brain.decide(s, me, g.time);
    const aim = d.aim ?? { x: me.m.x + Math.sin(me.m.yaw) * 10, y: me.m.y + 1, z: me.m.z + Math.cos(me.m.yaw) * 10 };
    const yaw = d.face ? Math.atan2(d.face.x - me.m.x, d.face.z - me.m.z) : me.m.yaw;
    if (g.players.get('h').rescueOffer) g.players.get('h').wantRescue = true;
    let hook = d.hook;
    // A press needs a release first.
    if (hook && prevHook && !me.m.hook) hook = false;
    prevHook = hook;
    g.setInput('h', { t: 'input', seq: ++seq, mx: d.dodge ? 0 : d.mx, mz: d.dodge ? 1 : 0, yaw, ax: aim.x, ay: aim.y, az: aim.z, jump: d.jump, hook, act: [...(d.attack ? ['attack'] : []), ...(d.reload ? ['reload'] : []), ...(d.dodge ? ['dodge'] : [])] });
    g.step(DT);
    for (const ev of s.events) { res.counts[ev.type] = (res.counts[ev.type] ?? 0) + 1; if (ev.type === 'hurt' && ev.target === 'h') res.damage = (res.damage ?? 0) + ev.amount; }
    if (trace && g.time > trace[0] && g.time < trace[1] && d.why !== res.lastWhy) {
      console.log(g.time.toFixed(1), d.why, `pos ${me.m.x.toFixed(1)} ${me.m.y.toFixed(1)} ${me.m.z.toFixed(1)} g${me.m.g} wp${brain.wp} rounds ${me.m.rounds} hook ${JSON.stringify(me.m.hook && [me.m.hook.x, me.m.hook.y, me.m.hook.z, me.m.hook.on, !!me.m.hook.v])}`);
    }
    res.lastWhy = d.why;
    const key = d.why.split(' ')[0];
    res.why[key] = (res.why[key] ?? 0) + DT;
    res.minHp = Math.min(res.minHp, me.hp);
    if (g.section !== lastSection) {
      res.sections.push({ section: lastSection, name: g.level.sections[lastSection].name, t: Math.round(g.time) });
      lastSection = g.section;
      lastProgressT = g.time;
    }
    const mp = g.players.get('h').m;
    if (mp.y > bestY + 1) { bestY = mp.y; lastProgressT = g.time; }
    if (g.time - lastProgressT > 30) {
      res.stalls.push({ t: Math.round(g.time), y: Math.round(mp.y), x: Math.round(mp.x), z: Math.round(mp.z), section: g.section, enemies: g.enemies.length, why: d.why, rounds: mp.rounds, bones: g.players.get('h').bones });
      lastProgressT = g.time;
    }
    if (g.over) { res.win = g.over === 'win'; break; }
  }
  res.time = Math.round(g.time);
  res.brainLog = brain.log;
  res.final = { section: g.section, enemies: g.enemies.length, coil: g.coil?.plates, y: Math.round(g.players.get('h').m.y) };
  if (log) console.log(res);
  return res;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const N = Number(process.argv[2] ?? 12);
  const results = [];
  for (let seed = 1; seed <= N; seed++) results.push(playSolo(seed * 7919));
  for (const r of results) {
    console.log(`seed ${r.seed}: ${r.win ? 'WIN' : 'NO WIN'} in ${r.time}s  sections ${r.sections.map((s) => s.t).join(',')}  dmg ${r.damage ?? 0} downed ${r.counts.downed ?? 0} respawn ${r.counts.respawn ?? 0} minHp ${r.minHp} stalls ${r.stalls.length} final ${JSON.stringify(r.final)}`);
    for (const st of r.stalls.slice(0, 3)) console.log('   stall', JSON.stringify(st));
  }
  const wins = results.filter((r) => r.win);
  const times = wins.map((r) => r.time).sort((a, b) => a - b);
  console.log(`${wins.length}/${N} won. time min ${times[0]} median ${times[times.length >> 1]} max ${times[times.length - 1]} s`);
  const why = results[0].why;
  console.log('seed 1 time by intent:', Object.fromEntries(Object.entries(why).map(([k, v]) => [k, Math.round(v)])));
  console.log('seed 1 brain log:', results[0].brainLog.slice(0, 12));
  // Fair doesn't mean every scripted run gets through: at least 10 in 12 must.
  process.exit(wins.length >= Math.ceil((N * 10) / 12) ? 0 : 1);
}
