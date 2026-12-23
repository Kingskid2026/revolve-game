// Revolve game server. Serves the client and runs each room's authoritative
// game (server/game.js) at CONFIG.tickHz over WebSocket.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { CONFIG } from './shared/config.js';
import { Game, SLOT_COLORS } from './server/game.js';
import { RoomRegistry, HEARTBEAT_MS } from './shared/registry.js';
import { STALE, sameProtocol } from './shared/protocol.js';
import { BUSY, Guard, readLimits } from './worker/limits.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
// This computer only. HOST=0.0.0.0 lets others on your network in.
const HOST = process.env.HOST || '127.0.0.1';
const LIMITS = readLimits(process.env);
// Tests may shorten the bot's join delay. The default comes from CONFIG.
const BOT_JOIN_DELAY = Number.isFinite(Number(process.env.REVOLVE_BOT_JOIN_DELAY)) && process.env.REVOLVE_BOT_JOIN_DELAY !== ''
  ? Number(process.env.REVOLVE_BOT_JOIN_DELAY)
  : CONFIG.botJoinDelay;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
// URL prefix -> folder. Anything else is served from public/.
const PUBLIC_ASSETS = join(ROOT, 'public/assets');
const ROUTES = [
  ['/shared/', join(ROOT, 'shared')],
  ['/vendor/three/', join(ROOT, 'node_modules/three/build')],
  ['/vendor/three-addons/', join(ROOT, 'node_modules/three/examples/jsm')],
  ['/assets/music/', join(PUBLIC_ASSETS, 'music')],
  ['/assets/voice/', join(PUBLIC_ASSETS, 'voice')],
  ['/assets/sfx/', join(PUBLIC_ASSETS, 'sfx')],
  ['/assets/', join(ROOT, 'assets')],
];
const PUBLIC_DIR = join(ROOT, 'public');

const registry = new RoomRegistry();
const rooms = new Map(); // code -> { code, game, sockets: Map(id -> ws), guards }

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

// Tells the registry how a room stands. Never throws: the list is a nicety.
function reportRoom(room) {
  try {
    registry.report(room.code, {
      players: room.game.humans().length,
      max: CONFIG.maxPlayers,
      section: room.game.sectionDef().name,
    });
    room.reportedSection = room.game.section;
    room.reportedAt = Date.now();
  } catch {
    // Ignore.
  }
}

function resolvePath(pathname) {
  for (const [prefix, dir] of ROUTES) {
    if (pathname.startsWith(prefix)) return [dir, normalize(join(dir, pathname.slice(prefix.length)))];
  }
  return [PUBLIC_DIR, normalize(join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname))];
}

async function serveFile(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return res.writeHead(400).end();
  }
  if (pathname === '/favicon.ico') return res.writeHead(204).end();
  if (pathname === '/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${Math.ceil(LIMITS.roomsCacheMs / 1000)}` });
    return res.end(JSON.stringify({ rooms: registry.list() }));
  }
  const [dir, filePath] = resolvePath(pathname);
  if (!filePath.startsWith(dir + sep)) return res.writeHead(403).end();
  try {
    const body = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}

const server = http.createServer(serveFile);
const wss = new WebSocketServer({ server, maxPayload: LIMITS.maxBytes }); // a bigger message closes the connection unparsed
let waiting = 0; // connections that haven't joined a room yet

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
}

function broadcast(room, msg) {
  const text = JSON.stringify(msg);
  for (const ws of room.sockets.values()) send(ws, text);
}

function flushOutbox(room) {
  for (const msg of room.game.outbox.splice(0)) broadcast(room, msg);
}

wss.on('connection', (ws) => {
  const id = globalThis.crypto.randomUUID().slice(0, 8);
  const guard = new Guard(LIMITS);
  let room = null;
  let kicked = false;
  const kick = (reason) => {
    kicked = true;
    ws.close(1008, reason);
  };
  // A bad frame or a message over the limit. Without a listener it would take the server down.
  ws.on('error', () => {});
  if (waiting >= LIMITS.waiting) return ws.close(1013, 'Too many connections');
  waiting += 1;
  const joinTimer = setTimeout(() => kick('Join timeout'), LIMITS.joinMs);

  ws.on('message', (raw) => {
    if (kicked) return;
    const verdict = guard.take(raw);
    if (verdict === 'drop') return;
    if (verdict !== 'ok') return kick(verdict);
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'create' || msg.t === 'join') {
      if (room) return;
      // A page from before the last deploy: it has to reload first. shared/protocol.js
      if (!sameProtocol(msg)) return send(ws, { t: 'error', reason: STALE, stale: true });
      let target;
      if (msg.t === 'create') {
        if (rooms.size >= LIMITS.maxRooms) return send(ws, { t: 'error', reason: BUSY });
        const code = makeCode();
        target = {
          code,
          game: new Game({
            botJoinDelay: BOT_JOIN_DELAY,
            seed: Math.floor(Math.random() * 2 ** 31),
            noEnemies: process.env.REVOLVE_NO_ENEMIES === '1',
            films: msg.films === true, // the films between levels: server/films.js
          }),
          sockets: new Map(),
          guards: new Map(), // id -> { guard, kick }
        };
        rooms.set(code, target);
      } else {
        target = rooms.get(String(msg.code || '').trim().toUpperCase());
        if (!target) return send(ws, { t: 'error', reason: 'No room with that code.' });
        if (target.game.humans().length >= CONFIG.maxPlayers) return send(ws, { t: 'error', reason: 'That room is full.' });
      }
      room = target;
      waiting -= 1;
      clearTimeout(joinTimer);
      room.guards.set(id, { guard, kick });
      const name = String(msg.name || 'Player').trim().slice(0, 12) || 'Player';
      const player = room.game.addHuman(id, name);
      room.sockets.set(id, ws);
      send(ws, { t: 'joined', code: room.code, id, slot: player.slot, colors: SLOT_COLORS });
      flushOutbox(room); // tells everyone if the bot just left
      reportRoom(room);
      return;
    }

    if (msg.t === 'input' && room) {
      guard.input(msg);
      room.game.setInput(id, msg);
    }
    if (msg.t === 'again' && room?.game.over) room.game = room.game.again(msg.at);
    if (msg.t === 'film' && room) room.game.film(id, msg);
    if (msg.t === 'dev' && room && process.env.REVOLVE_DEV === '1') room.game.devTeleport(id, msg);
  });

  ws.on('close', () => {
    clearTimeout(joinTimer);
    if (!room) {
      waiting -= 1;
      return;
    }
    room.sockets.delete(id);
    room.guards.delete(id);
    room.game.removePlayer(id);
    if (room.sockets.size === 0) {
      rooms.delete(room.code);
      registry.remove(room.code);
    } else {
      flushOutbox(room);
      reportRoom(room);
    }
  });
});

// The server owns the game state. Clients only send input; this loop steps
// every room and broadcasts the result.
const DT = 1 / CONFIG.tickHz;
setInterval(() => {
  for (const room of rooms.values()) {
    room.game.step(DT);
    flushOutbox(room);
    broadcast(room, room.game.snapshot());
    // Only when the climb moves on, or as a heartbeat so the entry does not expire.
    if (room.game.section !== room.reportedSection || Date.now() - room.reportedAt > HEARTBEAT_MS) reportRoom(room);
    if (room.game.tick % CONFIG.tickHz !== 0) continue; // about once a second
    for (const { guard, kick } of room.guards.values()) {
      const why = guard.idle();
      if (why) kick(why);
    }
  }
}, 1000 / CONFIG.tickHz);

server.listen(PORT, HOST, () => {
  console.log(`Revolve running on port ${PORT}.`);
});
