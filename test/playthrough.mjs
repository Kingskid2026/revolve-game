// A scripted solo player plays the whole game to the win screen in a real browser, through
// the real input path: key events and the look control, with the server's bot as partner.
//   node test/playthrough.mjs [outDir] [--rtt 100] [--url http://host:port] [--boss]
// --boss starts at the Coil, for checking the fight alone.
import { mkdirSync } from 'node:fs';
import { CONFIG } from '../shared/config.js';
import { Brain } from './lib/brain.mjs';
import { startServer, startLagProxy, launch, newClient, createRoom, ledger, sleep } from './lib/harness.mjs';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i > -1 ? args[i + 1] : null; };
const RTT = Number(opt('--rtt') ?? 0);
const external = opt('--url');
const OUT = args.find((a, i) => !a.startsWith('--') && !['--rtt', '--url'].includes(args[i - 1]));
const LIMIT = Number(opt('--limit') ?? 480);
if (OUT) mkdirSync(OUT, { recursive: true });

const BOSS = args.includes('--boss');
const T = ledger(`playthrough, rtt ${RTT} ms`);
const server = external ? null : await startServer(BOSS ? { REVOLVE_DEV: '1' } : {});
const proxy = RTT ? await startLagProxy(server.port, { rtt: RTT, jitter: RTT * 0.15 }) : null;
const BASE = external ?? `http://localhost:${proxy ? proxy.port : server.port}/`;
const browser = await launch();
const c = await newClient(browser, BASE, { name: 'Script', probe: true });
const { page } = c;
// --opening: play it through, and carry on through the Coil's death, the ending and Play again.
const WITH_OPENING = args.includes('--opening');
if (WITH_OPENING) {
  await c.ctx.addInitScript(() => { window.__opening = true; });
  await page.reload();
}
const shot = async (name) => { if (OUT) await page.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 70 }); };

// Sound: an independent count of what the page creates, whatever the engine thinks. Tones can
// stand in for the tracks with MUSIC_DIR=/some/dir, which holds street.mp3 and the rest.
await c.ctx.addInitScript(() => {
  const made = { sources: 0, ended: 0, others: 0 };
  window.__audioMade = made;
  for (const Ctx of [window.AudioContext]) {
    const P = Ctx?.prototype;
    if (!P) continue;
    for (const k of ['createGain', 'createStereoPanner', 'createBiquadFilter', 'createOscillator', 'createWaveShaper', 'createDynamicsCompressor', 'createConvolver', 'createMediaElementSource', 'createChannelMerger']) {
      const real = P[k] ?? Object.getPrototypeOf(P)[k];
      if (!real) continue;
      P[k] = function counted(...a) { made.others += 1; return real.apply(this, a); };
    }
    const realSource = P.createBufferSource ?? Object.getPrototypeOf(P).createBufferSource;
    P.createBufferSource = function counted() {
      const s = realSource.call(this);
      made.sources += 1;
      s.addEventListener('ended', () => { made.ended += 1; });
      return s;
    };
  }
});
if (process.env.MUSIC_DIR) {
  const { readFileSync } = await import('node:fs');
  await c.ctx.route('**/assets/music/*.mp3', (r) => r.fulfill({ body: readFileSync(`${process.env.MUSIC_DIR}/${new URL(r.request().url()).pathname.split('/').pop()}`), contentType: 'audio/mpeg' }));
}
// FILMS=1: with the films on, as a real player has them, and when each began and ended printed at the end.
if (process.env.FILMS) await c.ctx.addInitScript(() => { window.__films = true; window.__filmLog = []; });
if (!WITH_OPENING) await page.reload();
const sound = { samples: [], peak: 0 };
const soundSample = async () => {
  const s = await page.evaluate(() => {
    const a = window.revolve.audio?.();
    if (!a?.ctx) return null;
    if (!window.__meter) {
      window.__meter = a.ctx.createAnalyser();
      window.__meter.fftSize = 2048;
      a.m.master.connect(window.__meter);
      window.__meterBuf = new Float32Array(2048);
    }
    window.__meter.getFloatTimeDomainData(window.__meterBuf);
    let peak = 0;
    for (const v of window.__meterBuf) if (Math.abs(v) > peak) peak = Math.abs(v);
    const m = window.__audioMade;
    return { ...a.stats(), peak, live: m.sources - m.ended, sources: m.sources, others: m.others };
  });
  if (s) { sound.samples.push(s); if (s.peak > sound.peak) sound.peak = s.peak; }
};

const brain = new Brain();
const keys = { KeyW: false, Space: false, ShiftLeft: false };
const setKey = async (k, on) => { if (keys[k] !== on) { keys[k] = on; await (on ? page.keyboard.down(k) : page.keyboard.up(k)); } };

// Turn a world point into yaw and pitch through the camera, which is what a mouse does.
const lookAt = (tt) => page.evaluate((q) => {
  const s = window.revolve.stats();
  const [cx, cy, cz] = s.camera;
  const dx = q.x - cx; const dy = q.y - cy; const dz = q.z - cz;
  window.revolve.look(Math.atan2(dx, dz), -Math.atan2(dy, Math.hypot(dx, dz)));
}, tt);
const lookFlat = (tt, me) => page.evaluate(([a]) => window.revolve.look(a, 0.2), [Math.atan2(tt.x - me.x, tt.z - me.z)]);

const res = { why: {}, counts: {}, sections: [], fps: [], stalls: [], misfires: 0, fired: 0, fires: [] };
let code;
let won = false;
let t0;
try {
  code = await createRoom(c);
  await sleep(400);
  if (WITH_OPENING) {
    // Read aloud, the paper holds for the voice: about 25 seconds.
    await page.waitForFunction(() => !window.revolve.opening()?.state().active, null, { polling: 200, timeout: 45000 }).catch(() => {});
    const st = await page.evaluate(() => window.revolve.opening()?.state());
    T.check(st && st.opened && !st.active && !st.skipped, 'the opening played to its end and let go', JSON.stringify(st));
    await shot('opening-after');
  }
  if (BOSS) {
    await page.evaluate(() => window.revolve.dev({ x: 0, y: 144.02, z: 8, section: 4, risen: true }));
    brain.wp = 13;
    await sleep(800);
  }
  t0 = Date.now();
  let prev = t0;
  let lastAttack = 0;
  let lastReload = 0;
  let holdSince = 0;
  let wantPress = 0;
  let lastSection = 0;
  let bestY = 0;
  let progressAt = t0;
  let lastEv = 0;
  let lastPlates = 0;
  await shot('s0-start');
  while ((Date.now() - t0) / 1000 < LIMIT) {
    const s = await page.evaluate(() => window.__net.latest);
    const stat = await page.evaluate(() => window.revolve.stats());
    if (!s) { await sleep(50); continue; }
    const now = Date.now();
    const t = (now - t0) / 1000;
    const me = s.players.find((p) => !p.bot);
    // Under load this loop can run a few times a second with W held: at that pace a small arrival circle gets overshot for ever.
    brain.arrive = Math.max(0.7, ((now - prev) / 1000) * CONFIG.player.speed * 1.2);
    const d = brain.decide(s, me, t);
    const key = d.why.split(' ')[0] || 'idle';
    res.why[key] = (res.why[key] ?? 0) + (now - prev) / 1000;
    await page.evaluate((k) => { window.__probe.tag = k; }, key);
    prev = now;
    res.fps.push(stat.fps);
    if (res.fps.length % 5 === 0) await soundSample();

    // Running along the Coil means looking along it, not at the far-off plate.
    if (d.why.startsWith('ride') && d.mx && !d.attack) await lookFlat(d.face, me.m);
    else if (d.aim && (d.hook || d.attack || holdSince || d.target)) await lookAt(d.aim);
    else if (d.face) await lookFlat(d.face, me.m);
    await setKey('KeyW', d.mx > 0);
    await setKey('Space', !!d.jump);

    // Press takes a beat after aiming, then hold until the line ends.
    if (d.hook && !keys.ShiftLeft) {
      if (!wantPress) wantPress = now;
      if (now - wantPress > 70) {
        await setKey('ShiftLeft', true);
        holdSince = now;
        wantPress = 0;
        res.fired += 1;
        res.fires.push({ t: Math.round(t), why: d.target ?? d.why, reticle: stat.aim, rounds: me.m.rounds, at: [me.m.x, me.m.y, me.m.z].map(Math.round), aim: d.aim && [d.aim.x, d.aim.y, d.aim.z].map(Math.round) });
      }
    } else if (!d.hook) wantPress = 0;
    if (keys.ShiftLeft) {
      const hooked = !!me.m.hook;
      const grace = now - holdSince > 250 + RTT * 2;
      if ((!d.hook && hooked) || (!hooked && grace)) {
        if (!hooked && now - holdSince < 400 + RTT * 2) { res.misfires += 1; res.fires[res.fires.length - 1].miss = true; }
        await setKey('ShiftLeft', false);
        holdSince = 0;
      }
    }
    if (d.attack && now - lastAttack > CONFIG.melee.cooldown * 1000) { lastAttack = now; await page.keyboard.press('KeyJ'); }
    if (d.dodge) await page.keyboard.press('KeyE');
    if (d.reload && now - lastReload > 700) { lastReload = now; await page.keyboard.press('KeyR'); }

    if (s.section !== lastSection) {
      res.sections.push({ section: lastSection, t: Math.round(t) });
      lastSection = s.section;
      progressAt = now;
      await shot(`s${s.section}-${s.name.replace(/\W/g, '')}`);
    }
    if (me.m.y > bestY + 1) { bestY = me.m.y; progressAt = now; }
    const plates = s.coil ? s.coil.plates.reduce((a, b) => a + b, 0) : 0;
    if (plates !== lastPlates) { lastPlates = plates; progressAt = now; }
    if (now - progressAt > 40000) {
      res.stalls.push({ t: Math.round(t), pos: [Math.round(me.m.x), Math.round(me.m.y), Math.round(me.m.z)], section: s.section, enemies: s.enemies.length, why: d.why, rounds: me.m.rounds, bones: me.bones, hp: me.hp });
      progressAt = now;
      await shot(`stall-${Math.round(t)}`);
    }
    const evs = await page.evaluate((from) => { const e = window.__net.events; const r = e.slice(from); return { r, n: e.length }; }, lastEv);
    lastEv = evs.n;
    for (const e of evs.r) res.counts[e.type] = (res.counts[e.type] ?? 0) + 1;
    if (WITH_OPENING && evs.r.some((e) => e.type === 'coilDead')) {
      for (const ms of [150, 700, 1400, 2200, 3200, 5000, 7000, 8500]) setTimeout(() => shot(`death-${ms}`).catch(() => {}), ms);
    }
    if (s.coil && !res.coilAt) { res.coilAt = Math.round(t); await shot('coil-up'); }
    if (s.over === 'win') { won = true; res.time = s.time; break; }
    await sleep(40);
  }
  if (won) {
    await sleep(900);
    await shot('ending-1');
    await sleep(3600);
    await shot('ending-2');
    const shown = await page.evaluate(() => document.body.classList.contains('ended'));
    T.check(shown, 'the ending screen shows', await page.textContent('#ending-time'));
    if (WITH_OPENING) {
      await sleep(11000);
      await shot('ending-3');
      const seats = await page.evaluate(() => [...window.revolve.view().players.values()].map((a) => [a.group.position.x, a.group.position.y, a.group.position.z, a.group.visible].map((v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v))));
      T.check(seats.length === 2 && seats.every((q) => q[3]), 'both climbers are at the top', JSON.stringify(seats));
      await page.click('#again');
      await sleep(2000);
      await shot('again');
      const again = await page.evaluate(() => ({ over: window.revolve.stats().over, section: window.revolve.stats().section, ended: document.body.classList.contains('ended'), paper: Boolean(window.revolve.opening()?.state().active) }));
      T.check(!again.over && again.section === 0 && !again.ended && !again.paper, 'Play again starts a new climb with no second opening', JSON.stringify(again));
    }
  }
} finally {
  const wall = Math.round((Date.now() - (t0 ?? Date.now())) / 1000);
  res.brain = brain.log;
  T.check(won, 'reached the win', `server clock ${res.time} s, wall ${wall} s`);
  T.check(res.stalls.length === 0, 'no 40-second stall', JSON.stringify(res.stalls));
  T.check(c.errors.length === 0, 'no page errors', c.errors.slice(0, 3).join(' | '));
  if (sound.samples.length) {
    const list = sound.samples;
    const last = list[list.length - 1];
    const worst = (k) => Math.max(...list.map((q) => q[k]));
    const half = list.slice(list.length >> 1);
    T.check(worst('live') <= 26 + 13 + 4, 'live buffer sources stay bounded through the game', `peak ${worst('live')} live, ${last.sources} made and let go`);
    T.check(worst('voices') <= 26, 'voices stay inside the pool', `peak ${worst('voices')} of 26, ${last.dropped} dropped, ${last.steals} stolen`);
    T.check(Math.max(...half.map((q) => q.others)) - Math.min(...half.map((q) => q.others)) <= 8 && worst('others') < 200, 'other audio nodes stop being made once running', `${last.others} made, first half ended on ${list[(list.length >> 1) - 1]?.others}`);
    T.check(worst('nodes') < 220, 'engine node count stays bounded', `peak ${worst('nodes')}, ending ${last.nodes}`);
    T.check(sound.peak <= 1, 'the output never reached full scale in what the meter caught', `peak ${(20 * Math.log10(Math.max(1e-6, sound.peak))).toFixed(2)} dBFS in ${list.length} glimpses of 46 ms`);
    console.log('sound', JSON.stringify({ plays: last.plays, track: last.track, deck: last.deck, failed: last.failed, msPerFrame: +last.msPerFrame.toFixed(3), worstMs: +last.worstMs.toFixed(2), state: last.state }));
    console.log('sounds played', JSON.stringify(last.byName));
    const silent = (await page.evaluate(async () => Object.keys((await import('/js/audio.js')).SOUNDS)).catch(() => [])).filter((n) => !last.byName[n] && !n.endsWith('_loop'));
    console.log('sounds a full game never asked for', JSON.stringify(silent));
  }
  const fps = [...res.fps].filter((f) => f > 0).sort((a, b) => a - b);
  console.log(JSON.stringify({ code, wall, sections: res.sections, coilAt: res.coilAt, why: Object.fromEntries(Object.entries(res.why).map(([k, v]) => [k, Math.round(v)])), counts: res.counts, fired: res.fired, misfires: res.misfires, fps: { min: fps[0], p5: fps[Math.floor(fps.length * 0.05)], med: fps[fps.length >> 1] }, brain: res.brain.slice(0, 10) }, null, 0));
  const cors = await page.evaluate(() => window.__probe.corrections.map((q) => [q.tag, q.mag, q.g, q.hook, q.pending, q.dy])).catch(() => []);
  const byTag = {};
  for (const [k, m] of cors) (byTag[k] ??= []).push(m);
  const big = cors.filter((q) => q[1] > 0.05 && q[1] < 5);
  const count = (f) => big.filter(f).length;
  console.log(`corrections 5 cm to 5 m: ${big.length}. grounded ${count((q) => q[2])}, airborne ${count((q) => !q[2])}, on a line ${count((q) => q[3])}, mostly vertical ${count((q) => Math.abs(q[5]) > q[1] * 0.7)}`);
  console.table(Object.entries(byTag).map(([k, v]) => { v.sort((a, b) => a - b); return { intent: k, snaps: v.length, 'over 5cm %': +((v.filter((m) => m > 0.05).length / v.length) * 100).toFixed(1), p95cm: +(v[Math.floor(v.length * 0.95)] * 100).toFixed(1), maxcm: +(v[v.length - 1] * 100).toFixed(0) }; }));
  const missed = res.fires.filter((f) => f.miss);
  console.log('missed shots', JSON.stringify(missed.slice(0, 12)));
  if (process.env.FILMS) console.log('films:', JSON.stringify(await page.evaluate(() => window.__filmLog).catch(() => null)));
  await browser.close();
  server?.stop();
  proxy?.stop();
}
process.exit(T.done());
