// The limits on connections (worker/limits.js): normal play never meets one, and abuse does.
// Takes about 15 seconds. Against the Node server by default, or the real Worker:
//   npx wrangler dev --port 8799 --var REVOLVE_LIMIT_JOINMS:700 --var REVOLVE_LIMIT_SILENTMS:2500 \
//     --var REVOLVE_LIMIT_AWAYMS:5000 --var REVOLVE_LIMIT_MAXROOMS:3 --var REVOLVE_LIMIT_WAITING:6
//   node test/limits.mjs --url ws://localhost:8799 --worker
import WebSocket from 'ws';
import { startServer, ledger, sleep } from './lib/harness.mjs';
import { PROTOCOL } from '../shared/protocol.js';
import { BUSY, Guard, LIMITS, RoomCap, readLimits } from '../worker/limits.js';

const T = ledger('limits');

// ---- the rules on their own, with a made-up clock ----
{
  const g = new Guard(LIMITS, 0);
  let bad = 0;
  for (let i = 0; i < 30 * 600; i++) if (g.take('x'.repeat(250), (i * 1000) / 30) !== 'ok') bad += 1;
  T.check(bad === 0, 'ten minutes of play at the normal rate: nothing dropped');

  for (let i = 0; i < 30 * 15; i++) if (g.take('x', 600_000 + 15_000) !== 'ok') bad += 1;
  T.check(bad === 0, 'a 15 second Wi-Fi stall arriving all at once: nothing dropped');

  const f = new Guard(LIMITS, 0);
  const seen = new Set();
  let closed = null;
  for (let i = 0; i < 5000 && !closed; i++) {
    const v = f.take('x', i); // a thousand a second
    seen.add(v);
    if (v !== 'ok' && v !== 'drop') closed = { v, i };
  }
  T.check(seen.has('drop') && closed?.v === 'Too many messages', 'a thousand a second: dropped, then closed', `after ${closed?.i} messages`);
  T.check(new Guard(LIMITS).take('x'.repeat(4097)) === 'Message too large', 'over 4 KB: refused');

  const a = new Guard(LIMITS, 0);
  const still = { mx: 0, mz: 0, yaw: 1, act: [] };
  let t = 0;
  for (; t <= LIMITS.awayMs - 1000; t += 1000) { a.take('x', t); a.input(still, t); }
  T.check(a.idle(t) === null, 'standing still for almost half an hour is fine');
  a.input({ ...still, yaw: 1.2 }, t);
  T.check(a.idle(t + 60_000) === null, 'a look around starts the clock again');
  a.take('x', t + LIMITS.awayMs + 1000);
  T.check(a.idle(t + LIMITS.awayMs + 1000) === 'Away too long', 'then nobody there for half an hour: away');
  T.check(a.idle(t + LIMITS.awayMs + LIMITS.silentMs + 2000) === 'Silent too long', 'not a word for 15 minutes: silent');

  const cap = new RoomCap(2, 1000);
  T.check(cap.reserve('AAAA', 0) && cap.reserve('BBBB', 0) && !cap.reserve('CCCC', 0), 'a third room is refused when two are allowed');
  cap.release('AAAA');
  T.check(cap.reserve('CCCC', 0) && !cap.reserve('DDDD', 900) && cap.reserve('DDDD', 1500), 'a closed room frees its place, and so does one not heard from');
  T.check(readLimits({ REVOLVE_LIMIT_JOINMS: '5' }).joinMs === 5 && readLimits({ REVOLVE_LIMIT_JOINMS: 'x' }).joinMs === LIMITS.joinMs, 'limits read from the environment');
}

// ---- over real sockets ----
const SHORT = { REVOLVE_LIMIT_JOINMS: '700', REVOLVE_LIMIT_SILENTMS: '2500', REVOLVE_LIMIT_AWAYMS: '5000', REVOLVE_LIMIT_MAXROOMS: '3', REVOLVE_LIMIT_WAITING: '6' };
const urlArg = process.argv.indexOf('--url');
const external = urlArg > -1 ? process.argv[urlArg + 1] : null;
const isWorker = process.argv.includes('--worker');
const server = external ? null : await startServer({ HOST: '', ...SHORT });
const BASE = external ?? `ws://127.0.0.1:${server.port}`;

function client(code = null) {
  const ws = new WebSocket(`${BASE}/ws${code ? `?code=${code}` : ''}`);
  const c = { ws, joined: null, error: null, closed: null, state: null, seq: 0 };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'joined') c.joined = m;
    if (m.t === 'error') c.error = m.reason;
    if (m.t === 'state') c.state = m;
  });
  ws.on('close', (n, why) => { c.closed = { code: n, why: String(why) }; });
  ws.on('error', () => { c.closed ??= { code: 0, why: 'refused' }; });
  c.up = new Promise((r) => { ws.once('open', r); ws.once('error', r); });
  c.send = (o) => { if (ws.readyState === WebSocket.OPEN) ws.send(typeof o === 'string' ? o : JSON.stringify(o)); };
  c.play = (o = {}) => c.send({ t: 'input', seq: ++c.seq, mx: 0, mz: 0, yaw: c.seq / 50, ax: 0, ay: 0, az: 0, jump: false, hook: false, guard: false, sling: false, vt: 0, act: [], ...o });
  c.until = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(20); } return false; };
  return c;
}
async function enter(msg, code = null) {
  const c = client(code);
  await c.up;
  c.send({ v: PROTOCOL, name: 'A', ...msg });
  await c.until(() => c.joined || c.error || c.closed);
  return c;
}

// Two people playing, all through everything below.
const a = await enter({ t: 'create' });
const code = a.joined?.code;
const b = await enter({ t: 'join', code }, code);
T.check(!!a.joined && !!b.joined, 'two players are in a room', code);
const playing = setInterval(() => { a.play(); b.play(); }, 1000 / 30);

{
  const c = client();
  await c.up;
  c.send('x'.repeat(5000));
  await c.until(() => c.closed);
  T.check(c.closed && !c.joined, 'a 5 KB message closes the connection', JSON.stringify(c.closed));
}
{
  const c = client();
  await c.up;
  const t0 = Date.now();
  await c.until(() => c.closed);
  T.check(c.closed?.why === 'Join timeout', 'a connection that never joins is closed', `${Date.now() - t0} ms`);
}
{
  const c = await enter({ t: 'create' });
  for (let i = 0; i < 2500; i++) c.send('{"t":"input"}');
  await c.until(() => c.closed);
  T.check(c.closed?.why === 'Too many messages', 'a flood closes the connection', JSON.stringify(c.closed));
  c.ws.close();
  await sleep(300);
}
{
  const quiet = await enter({ t: 'create' });
  const away = await enter({ t: 'create' });
  const full = await enter({ t: 'create' });
  T.check(!!quiet.joined && !!away.joined && !full.joined && full.error === BUSY, 'a fourth room is refused when three are allowed', full.error);
  full.ws.close();
  const same = setInterval(() => away.play({ yaw: 1 }), 100);
  const t0 = Date.now();
  await quiet.until(() => quiet.closed, 6000);
  T.check(quiet.closed?.why === 'Silent too long', 'a silent player is let go', `${Date.now() - t0} ms`);
  T.check(!away.closed, 'one who only stands there is not, yet');
  await away.until(() => away.closed, 8000);
  clearInterval(same);
  T.check(away.closed?.why === 'Away too long', 'but is later', `${Date.now() - t0} ms`);
  const again = await enter({ t: 'create' });
  T.check(!!again.joined, 'and their rooms are free again', again.error ?? again.joined?.code);
  again.ws.close();
}
{
  // The Worker counts per room, the local server counts everyone who hasn't joined.
  const crowd = Array.from({ length: isWorker ? 14 : 9 }, () => client(code));
  await Promise.all(crowd.map((c) => c.up));
  await sleep(200);
  const refused = crowd.filter((c) => c.closed && c.closed.why !== 'Join timeout').length;
  T.check(refused === (isWorker ? 14 - (LIMITS.socketsPerRoom - 2) : 3), 'a crowd at the door is turned away', `${refused} of ${crowd.length}`);
  for (const c of crowd) c.ws.close();
}
{
  const res = await fetch(`${BASE.replace(/^ws/, 'http')}/rooms`);
  T.check(/max-age=3\b/.test(res.headers.get('cache-control') ?? ''), 'the room list may be kept for 3 seconds', res.headers.get('cache-control'));
}
clearInterval(playing);
T.check(!a.closed && !b.closed && !a.error && !b.error, 'the two players never met a limit', `${a.seq} messages each`);
const heard = await a.until(() => a.state.players.every((p) => p.seq === a.seq));
T.check(heard, 'and every input they sent was heard');
a.ws.close();
b.ws.close();
server?.stop();
process.exit(T.done());
