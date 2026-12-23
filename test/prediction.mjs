// How far does your own predicted player get corrected, at real network conditions?
// A real client plays through a latency proxy. Each server snapshot's correction size comes
// from a probe patched into main.js as it's served. Prints tables, optionally saves frames.
//   node test/prediction.mjs [outDir] [--quick] [--ride]
import { mkdirSync } from 'node:fs';
import { LEVEL, tierHalf } from '../shared/level.js';
import { CONFIG } from '../shared/config.js';
import { coilPoint } from '../shared/coil.js';
import WebSocket from 'ws';
import { PROTOCOL } from '../shared/protocol.js';
import { startServer, startLagProxy, launch, newClient, createRoom, sleep } from './lib/harness.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--'));
const QUICK = args.includes('--quick');
const PULL_ONLY = args.includes('--pull-only'); // just being pulled, and walking to compare
if (OUT) mkdirSync(OUT, { recursive: true });

const PROFILES = QUICK
  ? [{ name: '100ms ±15', rtt: 100, jitter: 15 }]
  : [
    { name: 'direct', rtt: 0, jitter: 0 },
    { name: '40ms ±5', rtt: 40, jitter: 5 },
    { name: '100ms ±15', rtt: 100, jitter: 15 },
    { name: '200ms ±30', rtt: 200, jitter: 30 },
    { name: '100ms ±40 + spikes', rtt: 100, jitter: 40, spikeEvery: 200, spikeMs: 120 },
  ];
const LEN = QUICK ? 6000 : 9000;

const pct = (arr, q) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

async function aimAt(page, target) {
  for (let i = 0; i < 3; i++) {
    await page.evaluate((tt) => {
      const c = window.revolve.stats().camera;
      const dx = tt.x - c[0]; const dy = tt.y - c[1]; const dz = tt.z - c[2];
      window.revolve.look(Math.atan2(dx, dz), -Math.atan2(dy, Math.hypot(dx, dz)));
    }, target);
    await sleep(60);
  }
}
const tag = (page, t) => page.evaluate((x) => { window.__probe.tag = x; }, t);
const dev = (page, o) => page.evaluate((x) => window.revolve.dev(x), o);

const SCENES = {
  async walk(page, shot) {
    await dev(page, { x: 0, y: 0.02, z: 96 });
    await sleep(700);
    await page.keyboard.down('KeyW');
    await tag(page, 'walk');
    const t0 = Date.now();
    let n = 0;
    while (Date.now() - t0 < LEN) {
      const t = (Date.now() - t0) / 1000;
      await page.evaluate((a) => window.revolve.look(a, 0.15), Math.PI / 2 + Math.sin(t * 0.8) * 1.4 + t * 0.6);
      await sleep(40);
      if (shot && n++ % 3 === 0 && t < 3) await shot('walk');
    }
    await tag(page, 'idle');
    await page.keyboard.up('KeyW');
  },
  async jump(page) {
    await dev(page, { x: 0, y: 0.02, z: 96 });
    await sleep(700);
    await page.keyboard.down('KeyW');
    await tag(page, 'jump');
    const t0 = Date.now();
    while (Date.now() - t0 < LEN) {
      const t = (Date.now() - t0) / 1000;
      await page.evaluate((a) => window.revolve.look(a, 0.15), t * 0.5);
      await page.keyboard.down('Space');
      await sleep(70);
      await page.keyboard.up('Space');
      await sleep(790);
    }
    await tag(page, 'idle');
    await page.keyboard.up('KeyW');
  },
  async swing(page, shot) {
    // Zip up the tiers, letting go early every other time to keep momentum.
    const t0 = Date.now();
    let k = 0;
    while (Date.now() - t0 < LEN) {
      await dev(page, { x: 0, y: 48.02, z: 16.5 }); // lantern refills rounds
      await sleep(250);
      await dev(page, { x: -2 + (k % 5), y: 36.02, z: 20.5 });
      await sleep(350);
      await aimAt(page, { x: -2 + (k % 5), y: 47.5, z: tierHalf(4) });
      await page.evaluate(() => { window.__probe.tag = 'swing'; });
      await page.keyboard.down('ShiftLeft');
      const hold = k % 2 ? 450 : 1500;
      const t1 = Date.now();
      while (Date.now() - t1 < hold) {
        await sleep(100);
        if (shot && k === 0) await shot('swing');
      }
      await page.keyboard.up('ShiftLeft');
      await sleep(900);
      await tag(page, 'idle');
      k += 1;
    }
  },
  // Up to a roof's lip, a hang, a pull-up, and sometimes a leap off halfway.
  async ledge(page) {
    const t0 = Date.now();
    let k = 0;
    while (Date.now() - t0 < LEN) {
      await dev(page, { x: 0, y: 48.02, z: 16.5 });
      await sleep(250);
      await dev(page, { x: -3 + (k % 5) * 1.5, y: 36.02, z: 20.5 });
      await sleep(350);
      await aimAt(page, { x: -3 + (k % 5) * 1.5, y: 47.5, z: tierHalf(4) });
      await tag(page, 'ledge');
      await page.keyboard.down('ShiftLeft');
      await sleep(1000);
      await page.keyboard.up('ShiftLeft');
      if (k % 2) {
        await page.evaluate(() => window.revolve.look(0, -0.2));
        await page.keyboard.down('Space');
        await sleep(70);
        await page.keyboard.up('Space');
      }
      await sleep(1100);
      await tag(page, 'idle');
      k += 1;
    }
  },
  // Round and round on a slope, up onto a deck and back down.
  async roofrun(page) {
    await dev(page, { x: 0, y: 25, z: tierHalf(2) + 1.8, section: 1 });
    await sleep(800);
    await page.keyboard.down('KeyW');
    await tag(page, 'roofrun');
    const t0 = Date.now();
    while (Date.now() - t0 < LEN) {
      // Weave between the deck's edge and near the lip, going round. Staying on the roof
      // matters: fall off and Kite's catch, which only the server knows, muddies the numbers.
      const t = (Date.now() - t0) / 1000;
      await page.evaluate(([half, w]) => {
        const st = window.revolve.stats();
        const ax = Math.abs(st.x) - half;
        const az = Math.abs(st.z) - half;
        const tangent = ax > az ? (st.x > 0 ? 0 : Math.PI) : (st.z > 0 ? -Math.PI / 2 : Math.PI / 2);
        const off = Math.max(ax, az) - (1.8 + w);
        window.revolve.look(tangent + Math.max(-1.1, Math.min(1.1, off * 0.8)), 0.15);
      }, [tierHalf(2), Math.sin(t * 1.5) * 1.5]);
      await sleep(40);
    }
    await tag(page, 'idle');
    await page.keyboard.up('KeyW');
  },
  // The chain's steps and the launcher's hop run on both sides, so they should need no correcting.
  async strike(page) {
    await dev(page, { x: 0, y: 0.02, z: 96 });
    await sleep(700);
    await tag(page, 'strike');
    const t0 = Date.now();
    while (Date.now() - t0 < LEN / 2) {
      await page.keyboard.press('KeyJ');
      await sleep(310);
    }
    await tag(page, 'idle');
    await sleep(800);
  },
  // Air strikes off a jump, with their hang and dive.
  async airstrike(page) {
    await dev(page, { x: 0, y: 0.02, z: 96 });
    await sleep(700);
    await tag(page, 'airstrike');
    const t0 = Date.now();
    while (Date.now() - t0 < LEN / 2) {
      await page.keyboard.down('Space');
      await sleep(70);
      await page.keyboard.up('Space');
      await sleep(180);
      await page.keyboard.press('KeyJ');
      await sleep(800);
    }
    await tag(page, 'idle');
    await sleep(400);
  },
  // Dashes every which way, on the ground and off a jump.
  async dash(page) {
    await dev(page, { x: 0, y: 0.02, z: 96 });
    await sleep(700);
    await tag(page, 'dash');
    const t0 = Date.now();
    let n = 0;
    const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', null];
    while (Date.now() - t0 < LEN / 2) {
      const k = keys[n++ % keys.length];
      if (k) await page.keyboard.down(k);
      if (n % 3 === 0) { await page.keyboard.press('Space'); await sleep(120); }
      await page.keyboard.press('KeyE');
      await sleep(760);
      if (k) await page.keyboard.up(k);
    }
    await tag(page, 'idle');
    await sleep(400);
  },
  // Reeling in, a reel strike on the way, and letting go.
  async reelstrike(page) {
    const t0 = Date.now();
    let k = 0;
    while (Date.now() - t0 < LEN / 2) {
      await dev(page, { x: 0, y: 48.02, z: 16.5 });
      await sleep(250);
      await dev(page, { x: -2 + (k % 5), y: 36.02, z: 20.5 });
      await sleep(350);
      await aimAt(page, { x: -2 + (k % 5), y: 47.5, z: tierHalf(4) });
      await tag(page, 'reelstrike');
      await page.keyboard.down('ShiftLeft');
      await sleep(320);
      await page.keyboard.press('KeyJ');
      await sleep(250);
      await page.keyboard.up('ShiftLeft');
      await sleep(800);
      await tag(page, 'idle');
      k += 1;
    }
  },
  async hang(page, shot) {
    const t0 = Date.now();
    let k = 0;
    while (Date.now() - t0 < LEN) {
      await dev(page, { x: 0, y: 48.02, z: 16.5 });
      await sleep(250);
      await dev(page, { x: -1 + (k % 3), y: 48.02, z: 16 });
      await sleep(350);
      await aimAt(page, { x: -1 + (k % 3), y: 53, z: 12.36 });
      await page.keyboard.down('ShiftLeft');
      await sleep(500);
      await tag(page, 'hang');
      const t1 = Date.now();
      while (Date.now() - t1 < 1800) {
        await sleep(150);
        if (shot && k === 0) await shot('hang');
      }
      await tag(page, 'hang-jump');
      await page.keyboard.down('Space');
      await sleep(70);
      await page.keyboard.up('Space');
      await page.keyboard.up('ShiftLeft');
      await sleep(700);
      await tag(page, 'idle');
      k += 1;
    }
  },
};

// Being pulled, by a second player who stands on a roof and fires a real harpoon over a
// plain socket, with no lag on their side. What's measured is the browser being pulled.
async function pullScenes(page, port) {
  const code = await page.evaluate(() => document.getElementById('room-code')?.textContent?.trim());
  const ws = new WebSocket(`ws://localhost:${port}/ws?code=${code}`);
  const state = { latest: null, me: null, seq: 0, hook: false };
  await new Promise((r) => ws.on('open', r));
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.t === 'joined') state.me = m.id;
    else if (m.t === 'state') state.latest = m;
  });
  ws.send(JSON.stringify({ t: 'join', code, name: 'Rope', v: PROTOCOL }));
  while (!state.me || !state.latest) await sleep(20);
  const myId = await page.evaluate(() => window.__net.me);
  const send = (o) => ws.send(JSON.stringify({ t: 'input', seq: ++state.seq, mx: 0, mz: 0, yaw: 0, jump: false, act: [], ...o }));
  const devB = (o) => ws.send(JSON.stringify({ t: 'dev', ...o }));
  const deck = LEVEL.decks[0];
  const timer = setInterval(() => {
    const t = state.latest?.players.find((p) => p.id === myId);
    if (!t) return;
    send({ ax: t.m.x, ay: t.m.y + 1.15, az: t.m.z, hook: state.hook });
  }, 33);
  const pulled = () => page.evaluate((id) => !!window.__net.latest.players.find((p) => p.id === id).m.pl, myId);
  try {
    devB({ x: deck.x + deck.half - 0.6, y: deck.y + 0.05, z: deck.z, section: 2 });
    await sleep(500);
    for (let k = 0; k < (QUICK ? 3 : 5); k++) {
      // Running along in the air out from the deck: hauled in from a long way off.
      await dev(page, { x: deck.x + deck.half + 22, y: deck.y - 6, z: deck.z });
      devB({ x: deck.x + deck.half - 0.6, y: deck.y + 0.05, z: deck.z });
      await sleep(120);
      await tag(page, 'pull');
      state.hook = true;
      await sleep(120);
      state.hook = false;
      const t0 = Date.now();
      while (Date.now() - t0 < 3500 && !(await pulled())) await sleep(30);
      while (Date.now() - t0 < 3500 && (await pulled())) await sleep(30);
      await sleep(300);
      await tag(page, 'idle');
      await sleep(8200); // the cooldown
    }
    for (let k = 0; k < 2; k++) {
      // Falling, and caught: no cooldown, so one straight after another.
      await dev(page, { x: deck.x + deck.half + 8, y: deck.y + 4, z: deck.z });
      devB({ x: deck.x + deck.half - 0.6, y: deck.y + 0.05, z: deck.z });
      await sleep(450);
      await tag(page, 'catch');
      state.hook = true;
      await sleep(120);
      state.hook = false;
      const t0 = Date.now();
      while (Date.now() - t0 < 3000 && !(await pulled())) await sleep(30);
      while (Date.now() - t0 < 3000 && (await pulled())) await sleep(30);
      await sleep(300);
      await tag(page, 'idle');
      await sleep(400);
    }
  } finally {
    clearInterval(timer);
    ws.close();
  }
  await sleep(300);
}

const server = await startServer({ REVOLVE_DEV: '1', REVOLVE_NO_ENEMIES: '1' });
const browser = await launch();
const summary = [];
const RIDE_ONLY = args.includes('--ride');
try {
  for (const prof of RIDE_ONLY ? [] : PROFILES) {
    const proxy = await startLagProxy(server.port, prof);
    const c = await newClient(browser, `http://localhost:${proxy.port}/`, { probe: true });
    await createRoom(c);
    await sleep(1200);
    // Get out of section 0 so the ceiling doesn't matter.
    await dev(c.page, { x: 0, y: 0.02, z: 38 });
    await sleep(600);
    let idx = 0;
    for (const [name, fn] of Object.entries(SCENES)) {
      if (PULL_ONLY && name !== 'walk') continue;
      const shot = OUT && prof.rtt === 100 && !prof.spikeEvery
        ? async (label) => { await c.page.screenshot({ path: `${OUT}/${label}-${String(idx++).padStart(3, '0')}.jpg`, type: 'jpeg', quality: 60 }); }
        : null;
      await fn(c.page, shot);
    }
    await pullScenes(c.page, proxy.port);
    const data = await c.page.evaluate(() => ({ cor: window.__probe.corrections, frames: window.__probe.frames, fps: window.revolve.stats().fps }));
    // Only the snapshots that really came in with a pull running. A setup teleport isn't a pop.
    const live = data.cor.filter((q) => q.pull && q.mag < 5).map((q) => q.mag);
    console.log(`while being pulled, ${prof.name}: ${live.length} snapshots, p50 ${(pct(live, 0.5) * 100).toFixed(1)} cm, p95 ${(pct(live, 0.95) * 100).toFixed(1)} cm, max ${(Math.max(0, ...live) * 100).toFixed(0)} cm, fps ${data.fps}`);
    for (const t of ['walk', 'jump', 'swing', 'ledge', 'roofrun', 'strike', 'airstrike', 'dash', 'reelstrike', 'hang', 'hang-jump', 'pull', 'catch']) {
      const cs = data.cor.filter((q) => q.tag === t);
      const fs = data.frames.filter((q) => q.tag === t);
      const mags = cs.map((q) => q.mag);
      const steps = [];
      for (let i = 1; i < fs.length; i++) {
        if (fs[i - 1].tag !== fs[i].tag) continue;
        const d = Math.hypot(fs[i].x - fs[i - 1].x, fs[i].y - fs[i - 1].y, fs[i].z - fs[i - 1].z);
        if (fs[i].dt > 0) steps.push(d / fs[i].dt);
      }
      const dts = fs.map((q) => q.dt * 1000);
      summary.push({
        net: prof.name, scene: t, snaps: cs.length,
        'moved>1cm %': cs.length ? Math.round((mags.filter((m) => m > 0.01).length / cs.length) * 100) : 0,
        '>5cm %': cs.length ? Math.round((mags.filter((m) => m > 0.05).length / cs.length) * 100) : 0,
        '>20cm %': cs.length ? Math.round((mags.filter((m) => m > 0.2).length / cs.length) * 100) : 0,
        p50cm: +(pct(mags, 0.5) * 100).toFixed(1),
        p95cm: +(pct(mags, 0.95) * 100).toFixed(1),
        maxcm: +(Math.max(0, ...mags) * 100).toFixed(0),
        smoothMaxCm: +(Math.max(0, ...fs.map((q) => q.s)) * 100).toFixed(0),
        speedP5: +pct(steps, 0.05).toFixed(1),
        speedP95: +pct(steps, 0.95).toFixed(1),
        pending: Math.round(pct(cs.map((q) => q.pending), 0.5)),
        frameMsP95: +pct(dts, 0.95).toFixed(0),
        frameMsMax: +Math.max(0, ...dts).toFixed(0),
      });
    }
    if (c.errors.length) console.log('page errors', c.errors.slice(0, 5));
    await c.ctx.close();
    proxy.stop();
  }
} finally {
  await browser.close();
  server.stop();
}
if (summary.length) console.table(summary);
if (PULL_ONLY) process.exit(0);

// Riding the Coil needs enemies on, so it gets its own server. Two numbers matter: how far a
// snapshot moves your feet along the body (the correction), and how steady your drawn speed
// through the world is (the clock sliding onto the server's time shows up there).
{
  const srv = await startServer({ REVOLVE_DEV: '1' });
  const br = await launch();
  const rows = [];
  try {
    for (const prof of PROFILES.filter((q) => !q.spikeEvery)) {
      const proxy = await startLagProxy(srv.port, prof);
      const c = await newClient(br, `http://localhost:${proxy.port}/`, { probe: true });
      await createRoom(c);
      await sleep(800);
      await dev(c.page, { x: 0, y: 144.02, z: 8, section: 4, risen: true });
      await sleep(1500);
      const near = (s, x, y, z) => {
        let best = null;
        let bd = Infinity;
        for (let i = 6; i < CONFIG.coil.segments - 8; i += 2) {
          const q = coilPoint(i, s.coil.t + 0.25, {}, s.coil.pose);
          const d = Math.hypot(q.x - x, q.y - y, q.z - z);
          if (d < bd) { bd = d; best = q; }
        }
        return { q: best, d: bd };
      };
      let rode = 0;
      for (let attempt = 0; attempt < 16 && rode < 3; attempt++) {
        const s = await c.page.evaluate(() => window.__net.latest);
        if (!s.coil) { await sleep(500); continue; }
        const st = await c.page.evaluate(() => window.revolve.stats());
        const { q, d } = near(s, st.x, st.y, st.z);
        if (d > CONFIG.harpoon.range - 2) { await sleep(400); continue; }
        await aimAt(c.page, q);
        await c.page.keyboard.down('ShiftLeft');
        await tag(c.page, 'reel-coil');
        const t0 = Date.now();
        let on = false;
        while (Date.now() - t0 < 2500 && !on) {
          await sleep(60);
          on = await c.page.evaluate(() => window.revolve.mode() === 'riding');
        }
        // On it: the button comes up, and from here nothing is held.
        await c.page.keyboard.up('ShiftLeft');
        if (on) {
          await tag(c.page, 'land');
          await sleep(400);
          await tag(c.page, 'ride');
          await sleep(2500);
          await tag(c.page, 'ride-walk');
          for (let k = 0; k < 2; k++) {
            await c.page.keyboard.down('KeyW');
            await sleep(1200);
            await c.page.keyboard.up('KeyW');
            await c.page.keyboard.down('KeyD');
            await sleep(400);
            await c.page.keyboard.up('KeyD');
          }
          await tag(c.page, 'leap');
          await c.page.keyboard.down('Space');
          await sleep(60);
          await c.page.keyboard.up('Space');
          await sleep(500);
          rode += 1;
        }
        await tag(c.page, 'idle');
        await dev(c.page, { x: 0, y: 144.02, z: 8 });
        await sleep(600);
      }
      const data = await c.page.evaluate(() => ({ cor: window.__probe.corrections, frames: window.__probe.frames }));
      for (const t of ['reel-coil', 'land', 'ride', 'ride-walk', 'leap']) {
        // A throw or a fall during a scene isn't a prediction error: on its back means on its back
        // on both sides. A jump over 5 m is a respawn, which the client takes at once anyway.
        const onBack = t === 'ride' || t === 'ride-walk';
        const mags = data.cor.filter((q) => q.tag === t && q.mag < 5 && (!onBack || (q.ride && q.rd))).map((q) => q.mag);
        const fs = data.frames.filter((q) => q.tag === t);
        const speeds = [];
        for (let i = 1; i < fs.length; i++) {
          const dtf = fs[i].dt;
          if (dtf > 0) speeds.push(Math.hypot(fs[i].x - fs[i - 1].x, fs[i].y - fs[i - 1].y, fs[i].z - fs[i - 1].z) / dtf);
        }
        rows.push({ net: prof.name, scene: t, snaps: mags.length, rides: rode, p50cm: +(pct(mags, 0.5) * 100).toFixed(1), p95cm: +(pct(mags, 0.95) * 100).toFixed(1), maxcm: +(Math.max(0, ...mags) * 100).toFixed(0), speedP5: +pct(speeds, 0.05).toFixed(1), speedP50: +pct(speeds, 0.5).toFixed(1), speedP95: +pct(speeds, 0.95).toFixed(1) });
      }
      if (c.errors.length) console.log('page errors', c.errors.slice(0, 5));
      await c.ctx.close();
      proxy.stop();
    }
  } finally {
    await br.close();
    srv.stop();
  }
  console.table(rows);
}
process.exit(0);
