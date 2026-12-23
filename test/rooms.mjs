// Room rules over a real WebSocket, against the Node server by default, or anything else
// with --url ws://host:port (used for `wrangler dev`, where it runs the real Worker and
// Durable Object). No browser, runs in seconds.
import WebSocket from 'ws';
import { startServer, ledger, sleep } from './lib/harness.mjs';
import { PROTOCOL, STALE } from '../shared/protocol.js';

const urlArg = process.argv.indexOf('--url');
const external = urlArg > -1 ? process.argv[urlArg + 1] : null;
const isWorker = process.argv.includes('--worker');
const server = external ? null : await startServer({});
const BASE = external ?? `ws://localhost:${server.port}`;
const T = ledger(`rooms on ${external ? 'external server' : 'node server'}`);

function client(code = null) {
  const q = code !== null ? `?code=${encodeURIComponent(code)}` : '';
  const ws = new WebSocket(`${BASE}/ws${q}`);
  const c = { ws, msgs: [], state: null, joined: null, errors: [], closed: false, left: [] };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    c.msgs.push(m);
    if (m.t === 'state') c.state = m;
    else if (m.t === 'joined') c.joined = m;
    else if (m.t === 'error') c.errors.push(m.reason);
    else if (m.t === 'left') c.left.push(m.id);
  });
  ws.on('close', () => { c.closed = true; });
  ws.on('error', () => { c.closed = true; });
  c.open = new Promise((r) => ws.once('open', r));
  c.send = (o) => ws.send(typeof o === 'string' ? o : JSON.stringify(o));
  c.until = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(20); } return false; };
  return c;
}
async function create(name = 'A') {
  const c = client();
  await c.open;
  c.send({ t: 'create', name, v: PROTOCOL });
  await c.until(() => c.joined && c.state);
  return c;
}
async function join(code, name = 'B') {
  const c = client(code);
  await c.open;
  c.send({ t: 'join', code, name, v: PROTOCOL });
  await c.until(() => (c.joined && c.state) || c.errors.length);
  return c;
}
const row = (c, id) => c.state?.players.find((p) => p.id === (id ?? c.joined.id));

// A page from before the last deploy can neither make a room nor join one: it's told to reload.
{
  const old = client();
  await old.open;
  old.send({ t: 'create', name: 'Old' });
  await old.until(() => old.joined || old.errors.length);
  T.check(!old.joined && old.errors[0] === STALE, 'an old page can\'t make a room', old.errors[0]);
  old.ws.close();
}
const a = await create('Ann');
T.check(!!a.joined && /^[A-Z2-9]{4}$/.test(a.joined.code), 'create returns a four-letter code', a.joined?.code);
const code = a.joined.code;
{
  // Nor join one that a new page made.
  const old = client(code);
  await old.open;
  old.send({ t: 'join', code, name: 'Old' });
  await old.until(() => old.joined || old.errors.length);
  T.check(!old.joined && old.errors[0] === STALE, 'an old page can\'t join one either', old.errors[0]);
  old.ws.close();
}
await a.until(() => a.state.players.some((p) => p.bot));
T.check(a.state.players.some((p) => p.bot), 'a solo player gets the bot partner', `${a.state.players.length} players`);

// Bad codes.
for (const bad of ['ZZZZ', '', 'abc', 'TOOLONG', '!!!!', '<a>', '    ']) {
  const c = await join(bad);
  T.check(!c.joined && c.errors.length === 1, `bad code "${bad}" is refused with a reason`, c.errors[0] ?? 'no reason');
  c.ws.close();
}
const lower = await join(code.toLowerCase(), 'Lower');
T.check(!!lower.joined, 'a lowercase code still joins');
await lower.until(() => lower.state && !lower.state.players.some((p) => p.bot));
T.check(!lower.state.players.some((p) => p.bot), 'the second human replaces the bot', `${lower.state.players.map((p) => p.name).join(', ')}`);
await a.until(() => !a.state.players.some((p) => p.bot));
T.check(a.left.includes('bot'), 'the first player is told the bot left');

// Full room.
const third = await join(code, 'Third');
T.check(!third.joined && third.errors[0] === 'That room is full.', 'a third human is refused', third.errors[0]);
third.ws.close();
await sleep(100);
T.check(a.state.players.length === 2, 'a refused join leaves the room alone');

// Movement is shared.
const bId = lower.joined.id;
const z0 = row(a, bId).m.z;
for (let i = 1; i <= 30; i++) {
  lower.send({ t: 'input', seq: i, mx: 1, mz: 0, yaw: Math.PI, ax: 0, ay: 0, az: 0, jump: false, hook: false, act: [] });
  await sleep(33);
}
await sleep(120);
const moved = Math.abs(row(a, bId).m.z - z0);
T.check(moved > 3, 'the first player sees the second one move', `${moved.toFixed(1)} m`);
T.check(row(a, bId).seq > 20, 'server acknowledges inputs by seq', `seq ${row(a, bId).seq}`);

// Garbage does nothing bad.
lower.send('not json');
lower.send('null');
lower.send('[1,2]');
lower.send({ t: 'input', seq: 'x', mx: 'y', yaw: null, act: 12 });
lower.send({ t: 'nope' });
lower.send({ t: 'create', name: 'again' });
await sleep(150);
T.check(lower.ws.readyState === WebSocket.OPEN && row(a, bId) && Number.isFinite(row(a, bId).m.x), 'garbage messages are ignored');
T.check(a.state.players.length === 2, 'a second create on the same socket is ignored');

// Dev switch off unless asked for.
const y0 = row(a, a.joined.id).m.y;
a.send({ t: 'dev', x: 0, y: 500, z: 0, section: 4 });
await sleep(150);
T.check(Math.abs(row(a, a.joined.id).m.y - y0) < 2 && a.state.section === 0, 'the dev teleport does nothing without REVOLVE_DEV');
T.check(a.state.enemies.length > 0, 'enemies are on (no test switch reached the room)', `${a.state.enemies.length} drones`);

// The second human leaves: the bot comes back.
lower.ws.close();
await a.until(() => a.left.includes(bId));
T.check(a.left.includes(bId), 'the first player is told the second left');
await a.until(() => a.state.players.some((p) => p.bot));
T.check(a.state.players.some((p) => p.bot), 'the bot returns when the second human leaves', `${a.state.players.map((p) => p.name).join(', ')}`);

// A join after a leave still works, and can use the same slot.
const back = await join(code, 'Back');
T.check(!!back.joined && back.state.players.length === 2, 'a player can rejoin the room with the code');
back.ws.close();
await sleep(200);

// Last one out closes the room.
a.ws.close();
await sleep(400);
const late = await join(code, 'Late');
T.check(!late.joined && late.errors[0] === 'No room with that code.', 'the room is gone once it empties', late.errors[0]);
late.ws.close();

// A socket that never joins costs nothing and can't send input.
const idle = client();
await idle.open;
idle.send({ t: 'input', seq: 1, mx: 1 });
await sleep(100);
T.check(idle.msgs.length === 0, 'input before joining is ignored');
idle.ws.close();

// Same-code race on the Worker: a code's second create must not eat the first room.
if (isWorker) {
  const c1 = await create('One');
  const dup = client(c1.joined.code);
  await dup.open;
  dup.send({ t: 'create', name: 'Dup', v: PROTOCOL });
  await dup.until(() => dup.joined || dup.errors.length);
  T.check(!dup.joined && dup.errors.length === 1, 'a create that collides with a live room is refused', dup.errors[0]);
  dup.ws.close();
  c1.ws.close();
}

const code_ = T.done();
server?.stop();
process.exit(code_);
