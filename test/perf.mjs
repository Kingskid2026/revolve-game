// Frame rate on the integrated GPU with enemies and the Coil alive, then with 4x CPU
// throttling, then a resolution heavy enough to make the GPU itself the bottleneck.
// Prints whether adaptive quality kicks in and whether it recovers.
//   node test/perf.mjs [outDir]
import { mkdirSync } from 'node:fs';
import { startServer, launch, newClient, createRoom, sleep } from './lib/harness.mjs';

const OUT = process.argv[2];
if (OUT) mkdirSync(OUT, { recursive: true });
const server = await startServer({ REVOLVE_DEV: '1' });
const browser = await launch();
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : 0; };

const SCENES = [
  { name: 'street fight', tp: null, secs: 8 },
  { name: 'crossing fight', tp: { x: 7.7, y: 84.02, z: -12.85, section: 2 }, secs: 8 },
  { name: 'Coil + drones', tp: { x: 0, y: 144.02, z: 8, section: 4 }, secs: 14 },
];

async function runProfile(label, { width = 1366, height = 768, throttle = 1 } = {}) {
  const c = await newClient(browser, `http://localhost:${server.port}/`, { probe: true, viewport: { width, height } });
  const cdp = await c.ctx.newCDPSession(c.page);
  await createRoom(c);
  await sleep(1000);
  if (throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  const rows = [];
  for (const sc of SCENES) {
    if (sc.tp) await c.page.evaluate((o) => window.revolve.dev(o), sc.tp);
    await sleep(600);
    await c.page.evaluate((t) => { window.__probe.tag = t; }, sc.name);
    await c.page.keyboard.down('KeyW');
    const series = [];
    const t0 = Date.now();
    while (Date.now() - t0 < sc.secs * 1000) {
      const t = (Date.now() - t0) / 1000;
      await c.page.evaluate((a) => window.revolve.look(a, 0.05), t * 0.9);
      if (Math.floor(t * 2) % 8 === 7) await c.page.keyboard.press('KeyJ');
      await sleep(250);
      const s = await c.page.evaluate(() => window.revolve.stats());
      series.push(s);
    }
    await c.page.keyboard.up('KeyW');
    await c.page.evaluate(() => { window.__probe.tag = 'idle'; });
    const d = await c.page.evaluate((t) => ({
      dts: window.__probe.frames.filter((f) => f.tag === t).map((f) => f.dt * 1000),
      cors: window.__probe.corrections.filter((f) => f.tag === t).map((f) => f.mag),
    }), sc.name);
    const fpsTrue = d.dts.length ? 1000 / (d.dts.reduce((a, b) => a + b, 0) / d.dts.length) : 0;
    const last = series[series.length - 1];
    rows.push({
      profile: label,
      scene: sc.name,
      fps: Math.round(fpsTrue),
      frameP50ms: +pct(d.dts, 0.5).toFixed(1),
      frameP95ms: +pct(d.dts, 0.95).toFixed(1),
      worstMs: +Math.max(...d.dts).toFixed(0),
      ratio: last.ratio,
      bloom: last.bloom,
      drones: last.drones,
      'cor>5cm %': d.cors.length ? +((d.cors.filter((m) => m > 0.05).length / d.cors.length) * 100).toFixed(1) : 0,
      corMaxCm: +(Math.max(0, ...d.cors) * 100).toFixed(0),
    });
    if (OUT) await c.page.screenshot({ path: `${OUT}/${label.replace(/\W/g, '')}-${sc.name.replace(/\W/g, '')}.jpg`, type: 'jpeg', quality: 70 });
  }
  // Recovery: remove the load and watch for 15 seconds.
  const before = await c.page.evaluate(() => window.revolve.stats());
  if (throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await sleep(15000);
  const after = await c.page.evaluate(() => window.revolve.stats());
  if (c.errors.length) console.log('page errors', c.errors.slice(0, 4));
  await c.ctx.close();
  return { rows, recover: { profile: label, before: `ratio ${before.ratio} bloom ${before.bloom} fps ${before.fps}`, after15s: `ratio ${after.ratio} bloom ${after.bloom} fps ${after.fps}` } };
}

const all = [];
const rec = [];
const only = process.argv[3];
for (const [label, opts] of [
  ['1366x768', {}],
  ['1366x768 cpu4x', { throttle: 4 }],
  ['1366x768 cpu12x', { throttle: 12 }],
  ['2560x1440', { width: 2560, height: 1440 }],
]) {
  if (only && !label.includes(only)) continue;
  const r = await runProfile(label, opts);
  all.push(...r.rows);
  rec.push(r.recover);
  console.table(r.rows);
  console.table([r.recover]);
}
await browser.close();
server.stop();
process.exit(0);
