// Every shader compiles before the climb starts. One that compiles later is a hitch, and the
// worst place for one is the first fight. Counting programs doesn't depend on how busy the machine is.
//   node test/shaders.mjs
import { startServer, launch, newClient, createRoom, ledger, sleep } from './lib/harness.mjs';

const T = ledger('shaders compile before the climb');
const server = await startServer({ REVOLVE_DEV: '1' });
const browser = await launch();
let code = 1;
try {
  const c = await newClient(browser, `http://localhost:${server.port}/`);
  const { page } = c;
  await sleep(1500);
  const programs = () => page.evaluate(() => window.revolve.view().renderer.info.programs.length);
  const before = await programs();
  await createRoom(c);
  for (const [where, to, secs] of [
    ['the first fight', { x: 0, y: 0.1, z: 40, section: 0 }, 5],
    ['the Eaves', { x: -9, y: 36.1, z: 18, section: 1 }, 4],
    ['the Crossing', { x: 7.7, y: 84.02, z: -12.85, section: 2 }, 5],
    ['above the clouds', { x: -36, y: 107.1, z: -25, section: 3 }, 3],
    ['the Coil', { x: 0, y: 144.02, z: 8, section: 4 }, 8],
  ]) {
    await page.evaluate((o) => window.revolve.dev(o), to);
    await page.keyboard.down('KeyW');
    await sleep(secs * 1000);
    await page.keyboard.up('KeyW');
    if (where === 'the first fight') {
      await page.keyboard.press('KeyJ');
      await page.keyboard.press('KeyQ');
      await sleep(500);
    }
    const now = await programs();
    T.check(now === before, `nothing new compiled by ${where}`, `${now - before} new, ${before} in all`);
  }
  T.check(c.errors.length === 0, 'no page errors', c.errors.slice(0, 2).join(' | '));
  code = T.done();
} finally {
  await browser.close();
  server.stop();
}
process.exit(code);
