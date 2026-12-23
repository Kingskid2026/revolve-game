// Two real browsers in one room: everything a pair of players does in the first minute.
//   node test/two-browsers.mjs [outDir] [--url http://host:port]   (--url: skip dev checks)
import { CONFIG } from '../shared/config.js';
import { mkdirSync } from 'node:fs';
import { startServer, launch, newClient, createRoom, joinRoom, pressJoin, waitInGame, ledger, sleep } from './lib/harness.mjs';

const args = process.argv.slice(2);
const urlI = args.indexOf('--url');
const external = urlI > -1 ? args[urlI + 1] : null;
const OUT = args.find((a, i) => !a.startsWith('--') && (urlI === -1 || i !== urlI + 1));
if (OUT) mkdirSync(OUT, { recursive: true });
// Measured every frame since the page loaded, so a blip too short for a screenshot still fails.
const camCheck = async (c, when) => {
  const limit = CONFIG.camera.boom + 3;
  const far = await c.page.evaluate(() => window.__camFar);
  T.check(far.frames > 30 && far.worst < limit, `the camera stays with the climber from the first frame: ${when}`, `worst ${far.worst.toFixed(1)} m over ${far.frames} frames, limit ${limit}`);
};
const T = ledger(`two browsers${external ? ' on external server' : ''}`);
const server = external ? null : await startServer({ REVOLVE_DEV: '1', REVOLVE_NO_ENEMIES: '1' });
const BASE = external ?? `http://localhost:${server.port}/`;
const browser = await launch();
const shot = async (c, name) => { if (OUT) await c.page.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 70 }); };
const stats = (c) => c.page.evaluate(() => window.revolve.stats());
const net = (c) => c.page.evaluate(() => window.__net.latest);
const players = async (c) => (await net(c))?.players ?? [];
const myId = (c) => c.page.evaluate(() => window.__net.me);
const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(50); } return false; };

try {
  const a = await newClient(browser, BASE, { name: 'Ann' });
  await shot(a, 'lobby');
  const code = await createRoom(a);
  T.check(/^[A-Z2-9]{4}$/.test(code ?? ''), 'the room code shows in the HUD', code);
  await until(async () => (await players(a)).some((p) => p.bot));
  T.check((await players(a)).some((p) => p.bot), 'first browser: partner bot arrives');
  await sleep(400);
  const startCam = await stats(a);
  await shot(a, 'a-solo');

  // Bad codes in the real lobby, without reloading.
  const b = await newClient(browser, BASE, { name: 'Bob' });
  for (const bad of ['ZZZZ', '', 'A']) {
    await b.page.fill('#code', bad);
    await b.page.press('#code', 'Enter');
    await until(() => b.page.evaluate(() => { const t = document.getElementById('status').textContent; return t.length > 0 && !t.startsWith('Connecting'); }), bad.length === 4 ? 3000 : 500);
    const status = await b.page.textContent('#status');
    const stayed = await b.page.evaluate(() => !window.__net.me);
    T.check(stayed && (bad.length < 4 || status.includes('No room')), `code "${bad}" keeps you in the lobby${bad.length === 4 ? ' and says why' : ''}`, status);
    await b.page.evaluate(() => { document.getElementById('status').textContent = ''; });
  }
  await joinRoom(b, code);
  T.check(true, 'the lobby still works after bad codes: second browser joined');
  T.check(await until(async () => (await players(a)).length === 2 && !(await players(a)).some((p) => p.bot)), 'second human replaces the bot in both browsers');
  await until(async () => (await stats(a)).players === 2 && (await stats(b)).players === 2);
  T.check((await stats(a)).players === 2 && (await stats(b)).players === 2, 'each browser draws two players, no bot ghost');
  const labelCount = await a.page.evaluate(() => document.querySelectorAll('#labels > *').length);
  T.check(labelCount === 1, 'one name label in the first browser, for the partner', `${labelCount}`);

  // Third browser: full room.
  const c = await newClient(browser, `${BASE}?code=${code}`, { name: 'Cal' });
  T.check((await c.page.inputValue('#code')) === code, 'a ?code= link fills in the code');
  await pressJoin(c, code);
  T.check(await until(() => c.page.evaluate(() => document.getElementById('status').textContent.includes('full')), 3000), 'a third browser is told the room is full');
  await c.ctx.close();

  // Movement, both ways.
  const id = async (x) => x.page.evaluate(() => {
    const n = window.__net.latest;
    const seqs = n.players;
    return window.__socket && seqs ? seqs : null;
  });
  void id;
  const pa0 = await stats(a);
  await a.page.keyboard.down('KeyW');
  await sleep(1000);
  await a.page.keyboard.up('KeyW');
  await sleep(300);
  const pa1 = await stats(a);
  const walked = Math.hypot(pa1.x - pa0.x, pa1.z - pa0.z);
  T.check(walked > 5, 'W walks the player', `${walked.toFixed(1)} m in 1 s`);
  const seenByB = (await players(b)).map((p) => [p.name, p.m.x, p.m.z]);
  const annId = await myId(a);
  const annOnB = (await players(b)).filter((p) => p.id === annId).map((p) => [p.name, p.m.x, p.m.z])[0];
  void seenByB;
  T.check(Math.hypot(annOnB[1] - pa1.x, annOnB[2] - pa1.z) < 0.5, 'the partner sees the same position', `${Math.hypot(annOnB[1] - pa1.x, annOnB[2] - pa1.z).toFixed(3)} m apart`);
  await shot(b, 'b-sees-a');

  // Jump.
  let peak = 0;
  await a.page.keyboard.down('Space');
  await until(async () => { const s = await stats(a); peak = Math.max(peak, s.y); return false; }, 400);
  await a.page.keyboard.up('Space');
  T.check(peak > 0.8, 'Space jumps', `peak y ${peak.toFixed(2)}`);
  await sleep(800);

  // Harpoon, seen by the partner. Aim at a building, which is everything from here.
  if (!external) await a.page.evaluate(() => window.revolve.dev({ x: 0, y: 0.02, z: 38 }));
  await sleep(600);
  // Without the dev teleport (a real Worker), the ceiling and drones get in the way of this part.
  if (!external) {
  await a.page.evaluate(() => window.revolve.look(Math.PI, -0.5));
  await sleep(150);
  const r0 = (await stats(a)).rounds;
  await a.page.keyboard.down('ShiftLeft');
  await sleep(150);
  const ownHook = (await stats(a)).rounds;
  T.check(ownHook === r0 - 1, 'Shift fires a round, and the count drops at once', `${r0} -> ${ownHook}`);
  await until(async () => (await players(b)).find((p) => p.id === annId)?.m.hook, 1500);
  T.check(!!(await players(b)).find((p) => p.id === annId)?.m.hook, 'the partner gets the line');
  await shot(b, 'b-sees-harpoon');
  await shot(a, 'a-harpoon');
  await a.page.keyboard.up('ShiftLeft');
  await sleep(1200);
  }

  // Hidden tab, walking and holding keys. Comes back, nothing teleports.
  await a.page.keyboard.down('KeyW');
  await sleep(300);
  const before = await stats(a);
  await a.page.evaluate(() => window.__setHidden(true));
  await a.page.keyboard.up('KeyW');
  const hiddenAt = Date.now();
  await sleep(600);
  const annA = async () => (await players(b)).find((p) => p.id === annId);
  const p1 = await annA();
  await sleep(3000);
  const p2 = await annA();
  T.check(Math.hypot(p2.m.x - p1.m.x, p2.m.z - p1.m.z) < 9, 'hidden tab: the player stops within a second', `drift ${Math.hypot(p2.m.x - p1.m.x, p2.m.z - p1.m.z).toFixed(1)} m after 3.6 s`);
  await sleep(1000);
  const p3 = await annA();
  if (!external) T.check(Math.hypot(p3.m.x - p2.m.x, p3.m.z - p2.m.z) < 0.01, 'hidden tab: the player stays stopped', `${Math.hypot(p3.m.x - p2.m.x, p3.m.z - p2.m.z).toFixed(3)} m`);
  const hiddenStates = await a.page.evaluate(() => window.__net.count);
  await a.page.evaluate(() => window.__setHidden(false));
  await sleep(300);
  const after = await stats(a);
  const onServer = await annA();
  T.check(Math.hypot(after.x - onServer.m.x, after.z - onServer.m.z) < 0.5, 'hidden tab: on return, client and server agree', `${Math.hypot(after.x - onServer.m.x, after.z - onServer.m.z).toFixed(3)} m, hidden ${(Date.now() - hiddenAt) / 1000 | 0} s, states ${hiddenStates}`);
  await sleep(1300);
  T.check((await stats(a)).fps >= 30, 'hidden tab: frame loop resumes', `${(await stats(a)).fps} fps`);
  void before;
  // Turn away from whatever wall we walked into before hiding.
  await a.page.evaluate(() => window.revolve.look(0, 0.1));
  await sleep(100);
  const r0b = await stats(a);
  await a.page.keyboard.down('KeyW');
  await sleep(500);
  await a.page.keyboard.up('KeyW');
  const r1b = await stats(a);
  T.check(Math.hypot(r1b.x - r0b.x, r1b.z - r0b.z) > 2, 'hidden tab: controls work after return', `${Math.hypot(r1b.x - r0b.x, r1b.z - r0b.z).toFixed(1)} m`);

  // Refresh by the second browser. Ghost-free, and how do they get back in?
  const bPlayers0 = await stats(a);
  await camCheck(b, 'joining by code');
  await b.page.reload();
  T.check(await until(async () => (await players(a)).some((p) => p.bot)), 'refresh: the bot steps in while the partner is gone');
  await sleep(300);
  const after2 = await stats(a);
  T.check(after2.players === 2, 'refresh: the first browser has no ghost', `${bPlayers0.players} -> ${after2.players}`);
  const prefilled = await b.page.inputValue('#code');
  T.check(prefilled === code, 'refresh: the lobby remembers the room code', `code box "${prefilled}"`);
  await joinRoom(b, code);
  T.check(await until(async () => (await players(a)).length === 2 && !(await players(a)).some((p) => p.bot)), 'refresh: rejoining replaces the bot');
  await sleep(600);
  const statsB = await stats(b);
  T.check(statsB.players === 2, 'refresh: rejoined client draws both');
  const annOnB2 = (await players(b)).find((p) => p.id === annId);
  const bobId = await myId(b);
  const bobOnB = (await players(b)).find((p) => p.id === bobId);
  const hudGap = Math.hypot(statsB.x - bobOnB.m.x, statsB.y - bobOnB.m.y, statsB.z - bobOnB.m.z);
  T.check(hudGap < 1, 'refresh: predicted position matches the server after rejoin', `${hudGap.toFixed(2)} m`);
  void annOnB2;
  await shot(b, 'b-rejoined');

  // Refresh by the first browser, while the second is still in.
  await camCheck(a, 'a fresh room');
  await a.page.reload();
  const aPre = await a.page.inputValue('#code');
  T.check(aPre === code, 'refresh by the creator: the lobby remembers the room code', `code box "${aPre}"`);
  await joinRoom(a, code);
  T.check(await until(async () => (await stats(b)).players === 2), 'the creator can return to the room');

  // Partner leaves for good.
  await b.ctx.close();
  T.check(await until(async () => (await players(a)).some((p) => p.bot)), 'second human closes the tab: the bot returns');
  await sleep(400);
  T.check((await stats(a)).players === 2, 'second human closes the tab: drawn players are right');

  // Lost connection.
  await a.page.evaluate(() => window.__socket.close());
  await sleep(500);
  const banner = await a.page.textContent('#banner');
  T.check(banner.includes('Connection lost'), 'a dropped socket shows a banner', JSON.stringify(banner));
  await shot(a, 'a-lost');
  T.check(a.errors.length === 0, 'no page errors in the first browser', a.errors.slice(0, 3).join(' | '));
  await camCheck(a, 'after rejoining');
  T.note(`start camera ${JSON.stringify(startCam.camera)} player (${startCam.x.toFixed(1)}, ${startCam.y.toFixed(1)}, ${startCam.z.toFixed(1)})`);
  void b;
} finally {
  await browser.close();
  server?.stop();
}
process.exit(T.done());
