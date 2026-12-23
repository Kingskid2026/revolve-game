// The "Rooms open now" registry: a room appears in GET /rooms, shows its player count,
// and goes away when empty. Node server by default, or --url ws://host:port (wrangler dev).
import WebSocket from 'ws';
import { startServer, ledger, sleep } from './lib/harness.mjs';
import { PROTOCOL } from '../shared/protocol.js';

const urlArg = process.argv.indexOf('--url');
const external = urlArg > -1 ? process.argv[urlArg + 1] : null;
const server = external ? null : await startServer({});
const WS = external ?? `ws://localhost:${server.port}`;
const HTTP = WS.replace(/^ws/, 'http');
const T = ledger(`room list on ${external ? 'external server' : 'node server'}`);

async function open(code = null, msg = { t: 'create', name: 'A', v: PROTOCOL }) {
  const ws = new WebSocket(`${WS}/ws${code ? `?code=${code}` : ''}`);
  const c = { ws, joined: null };
  ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.t === 'joined') c.joined = m; });
  await new Promise((r) => ws.once('open', r));
  ws.send(JSON.stringify(msg));
  for (let i = 0; i < 200 && !c.joined; i++) await sleep(20);
  return c;
}
const list = async () => (await (await fetch(`${HTTP}/rooms`)).json()).rooms;
const find = async (code) => (await list()).find((r) => r.code === code);
async function until(fn, ms = 6000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(50); } return fn(); }

const a = await open();
const code = a.joined.code;
const row = await until(() => find(code));
T.check(!!row, 'a new room is listed', code);
T.check(row?.players === 1 && row?.max === 2 && row?.full === false, 'it shows 1/2 and is open', JSON.stringify(row));
T.check(typeof row?.section === 'string' && row.section.length > 0, 'it shows where they are in the climb', row?.section);
T.check(!JSON.stringify(row).includes('"name"'), 'no player names in the list');

const b = await open(code, { t: 'join', code, name: 'B', v: PROTOCOL });
const two = await until(async () => (await find(code))?.players === 2 && (await find(code)));
T.check(two?.players === 2 && two?.full === true, 'a second player makes it 2/2 and full', JSON.stringify(two));

b.ws.close();
const back = await until(async () => (await find(code))?.players === 1 && (await find(code)));
T.check(back?.full === false, 'leaving reopens the slot', JSON.stringify(back));

a.ws.close();
const gone = await until(async () => !(await find(code)));
T.check(gone, 'an empty room goes away');

const many = [];
for (let i = 0; i < 14; i++) many.push(await open());
const capped = await until(async () => (await list()).length >= 12 && (await list()));
T.check(capped.length === 12, 'the list is capped at 12', String(capped.length));
for (const c of many) c.ws.close();

server?.stop();
process.exit(T.done());
