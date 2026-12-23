// The quality ladder, driven by fake frame rates so it doesn't depend on how busy this machine
// is: it goes down when slow, faster when far too slow, comes back up, and isn't fooled by the
// opening's paper, which draws nothing and so always reads 60 fps.
//   node test/adapt.mjs [outDir]    With outDir: one frame at every rung, to look at.
import { mkdirSync } from 'node:fs';
import { CONFIG } from '../shared/config.js';
import { startServer, launch, newClient, createRoom, ledger, sleep } from './lib/harness.mjs';

const OUT = process.argv[2];
if (OUT) mkdirSync(OUT, { recursive: true });
const T = ledger('adaptive quality');
const server = await startServer({ REVOLVE_DEV: '1' });
const browser = await launch();
let code = 1;
try {
  const c = await newClient(browser, `http://localhost:${server.port}/`, { viewport: { width: 1366, height: 768 } });
  await createRoom(c);
  await sleep(1500);
  // Each half second of the real thing is one adapt() call. The real frame rate must not interfere.
  const run = (seconds, fps, covered = false) => c.page.evaluate(([s, f, cov]) => {
    const v = window.revolve.view();
    const was = v.covered;
    v.covered = cov;
    for (let i = 0; i < s * 2; i++) { v.fps = f; v.adapt(); }
    v.covered = was;
    return { rung: v.rung, q: v.quality ?? 0, ratio: v.ratio, bloom: v.bloom.enabled, n: v.ladder.length };
  }, [seconds, fps, covered]);
  const reset = () => c.page.evaluate(() => {
    const v = window.revolve.view();
    v.setRung(0);
    v.slowFor = 0; v.fastFor = 0; v.recoverAfter = 8; v.adaptT = 100; v.climbedAt = -Infinity;
  });
  await c.page.evaluate(() => { const v = window.revolve.view(); v.update = ((u) => function (...a) { const f = v.fpsT; v.fpsT = -1e9; const r = u.apply(this, a); v.fpsT = f; return r; })(v.update); });

  await reset();
  T.check((await run(1, 60)).rung === 0, 'a fast machine stays at the top');
  T.check((await run(CONFIG.adapt.slowAfter, 40)).rung === 1, 'slow for a while: one rung down');
  await reset();
  T.check((await run(CONFIG.adapt.direAfter, 15)).rung === CONFIG.adapt.direStep, 'far too slow: sooner and further');
  await reset();
  const bottom = await run(60, 15);
  T.check(bottom.rung === bottom.n - 1 && bottom.q === 4 && !bottom.bloom, 'a hopeless machine reaches the bottom in about ten seconds or less', JSON.stringify(bottom));
  const top = await run(100, 60);
  T.check(top.rung === 0 && top.q === 0 && top.ratio === await c.page.evaluate(() => window.revolve.view().ladder[0].ratio) && top.bloom, 'a machine that recovers climbs all the way back', JSON.stringify(top));

  // A climb that fails makes the next one wait longer. One that holds doesn't.
  await reset();
  await run(1, 15);
  await run(CONFIG.adapt.recoverAfter, 60);
  await run(1, 15);
  T.check(await c.page.evaluate(() => window.revolve.view().recoverAfter) === CONFIG.adapt.recoverAfter * 2, 'a failed climb waits longer next time');

  await reset();
  await run(CONFIG.adapt.direAfter * 3, 15);
  const held = (await c.page.evaluate(() => window.revolve.view().rung));
  T.check((await run(40, 60, true)).rung === held, 'the opening paper reads 60 fps and earns nothing back');
  T.check((await run(5, 15, true)).rung === held, 'and costs nothing while covered');

  const rungs = await c.page.evaluate(() => window.revolve.view().ladder);
  T.check(rungs.every((r, i) => !i || r.q > rungs[i - 1].q || r.ratio < rungs[i - 1].ratio || r.bloom !== rungs[i - 1].bloom), 'every rung gives something up', JSON.stringify(rungs));
  const inkAt = rungs.findIndex((r) => r.q >= 2);
  const fullDpr = rungs.findIndex((r) => r.q === 1 && r.ratio <= 1);
  T.check(inkAt > fullDpr, 'the ink goes only after spare pixels and antialiasing', `ink at rung ${inkAt}`);

  if (OUT) {
    await c.page.keyboard.down('KeyW');
    await c.page.evaluate(() => { const v = window.revolve.view(); v.adapt = () => {}; });
    for (let i = 0; i < rungs.length; i++) {
      await c.page.evaluate((k) => window.revolve.view().setRung(k), i);
      await sleep(900);
      await c.page.screenshot({ path: `${OUT}/rung-${i}.jpg`, type: 'jpeg', quality: 75 });
    }
    await c.page.keyboard.up('KeyW');
  }
  T.check(c.errors.length === 0, 'no page errors', c.errors.slice(0, 2).join(' | '));
  code = T.done();
} finally {
  await browser.close();
  server.stop();
}
process.exit(code);
