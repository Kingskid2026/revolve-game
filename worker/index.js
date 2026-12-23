// Cloudflare entry point. Static files come from Workers assets (dist/).
// /ws upgrades to a WebSocket owned by one Durable Object per room code.
import { Game, SLOT_COLORS } from '../server/game.js';
import { CONFIG } from '../shared/config.js';
import { RoomRegistry, HEARTBEAT_MS, TTL_MS } from '../shared/registry.js';
import { STALE, sameProtocol } from '../shared/protocol.js';
import { BUSY, Guard, RoomCap, readLimits } from './limits.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1

function makeCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

// The last room list, kept for a few seconds so a crowd on the title screen is one question to the lobby.
let roomList = null; // { text, at }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/rooms') {
      // The "lobby" is one more RoomDO that only holds the registry. No new migration.
      const { roomsCacheMs } = readLimits(env);
      try {
        if (!roomList || Date.now() - roomList.at >= roomsCacheMs) {
          const res = await env.ROOMS.getByName('lobby').fetch(new Request(new URL('/_list', url)));
          roomList = { text: await res.text(), at: Date.now() };
        }
        return new Response(roomList.text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${Math.ceil(roomsCacheMs / 1000)}` } });
      } catch {
        return Response.json({ rooms: [] }, { headers: { 'Cache-Control': 'no-store' } });
      }
    }
    if (url.pathname !== '/ws') return env.ASSETS.fetch(request);
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const code = (url.searchParams.get('code') || makeCode()).trim().toUpperCase();
    if (!/^[A-Z2-9]{4}$/.test(code)) {
      // Still upgrade through a throwaway room name so the client hears the reason.
      url.searchParams.set('code', 'XXXX');
      return env.ROOMS.getByName('XXXX').fetch(new Request(url, request));
    }
    url.searchParams.set('code', code);
    return env.ROOMS.getByName(code).fetch(new Request(url, request));
  },
};

// One room. The tick runs only while someone is connected.
export class RoomDO {
  constructor(state, env) {
    this.state = state;
    this.game = null;
    this.code = null;
    this.sockets = new Map(); // id -> WebSocket
    this.timer = null;
    this.registry = null; // only on the "lobby" object
    this.cap = null; // the same
    this.env = env;
    this.limits = readLimits(env);
    this.open = 0; // connections, joined or not
    this.opening = false; // a create is waiting on the lobby
    this.guards = new Map(); // id -> { guard, kick } for everyone in the room
  }

  // Asks the lobby for a place among the open rooms. If it can't be reached in time, the answer is yes:
  // the limit is there for a flood, not to stop a climb.
  async reserve() {
    let timer = null;
    const late = new Promise((r) => { timer = setTimeout(() => r(null), 2000); });
    try {
      const ask = this.env.ROOMS.getByName('lobby').fetch(new Request('https://lobby/_reserve', { method: 'POST', body: JSON.stringify({ code: this.code }) }));
      ask.catch(() => {}); // it may still fail after we stopped waiting
      const res = await Promise.race([ask, late]);
      return res?.status !== 503;
    } catch {
      return true;
    } finally {
      clearTimeout(timer);
    }
  }

  // Tells the lobby how this room stands. Never throws and is never awaited by the game.
  report(gone = false) {
    try {
      const lobby = this.env?.ROOMS?.getByName('lobby');
      if (!lobby || !this.code) return;
      const body = gone || !this.game
        ? { code: this.code, players: 0 }
        : { code: this.code, players: this.game.humans().length, max: CONFIG.maxPlayers, section: this.game.sectionDef().name };
      this.reportedSection = this.game?.section;
      this.reportedAt = Date.now();
      lobby.fetch(new Request('https://lobby/_report', { method: 'POST', body: JSON.stringify(body) })).catch(() => {});
    } catch {
      // Ignore.
    }
  }

  async lobbyFetch(url, request) {
    this.registry ??= new RoomRegistry();
    this.cap ??= new RoomCap(this.limits.maxRooms, TTL_MS);
    if (url.pathname === '/_reserve') {
      const { code } = await request.json();
      return new Response(null, { status: this.cap.reserve(String(code)) ? 204 : 503 });
    }
    if (url.pathname === '/_report') {
      try {
        const b = await request.json();
        this.registry.report(String(b.code), b);
        if (b.players) this.cap.touch(String(b.code));
        else this.cap.release(String(b.code));
      } catch {
        // Ignore bad reports.
      }
      return new Response('ok');
    }
    return Response.json({ rooms: this.registry.list() });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/_list' || url.pathname === '/_report' || url.pathname === '/_reserve') return this.lobbyFetch(url, request);
    if (this.open >= this.limits.socketsPerRoom) return new Response('Too many connections to this room', { status: 503 });
    this.code = new URL(request.url).searchParams.get('code');
    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    this.handle(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  send(ws, msg) {
    try {
      ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } catch {
      // The socket is closing. Its close event removes the player.
    }
  }

  broadcast(msg) {
    const text = JSON.stringify(msg);
    for (const ws of this.sockets.values()) this.send(ws, text);
  }

  flush() {
    for (const msg of this.game.outbox.splice(0)) this.broadcast(msg);
  }

  handle(ws) {
    const id = crypto.randomUUID().slice(0, 8);
    const guard = new Guard(this.limits);
    let inRoom = false;
    let gone = false;
    this.open += 1;
    const kick = (reason) => {
      try {
        ws.close(1008, reason);
      } catch {
        // Already closing.
      }
      leave(); // a dead connection may never send its close event
    };
    const joinTimer = setTimeout(() => kick('Join timeout'), this.limits.joinMs);

    ws.addEventListener('message', async (event) => {
      if (gone) return;
      const verdict = guard.take(event.data);
      if (verdict === 'drop') return;
      if (verdict !== 'ok') return kick(verdict);
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.t === 'create' || msg.t === 'join') {
        if (inRoom) return;
        // A page from before the last deploy: it has to reload first. shared/protocol.js
        if (!sameProtocol(msg)) return this.send(ws, { t: 'error', reason: STALE, stale: true });
        if (msg.t === 'create') {
          if (this.game || this.opening) return this.send(ws, { t: 'error', reason: 'Try again: that code was just taken.' });
          this.opening = true;
          const room = await this.reserve();
          this.opening = false;
          if (!room) return this.send(ws, { t: 'error', reason: BUSY });
          if (gone) return this.report(true); // they left while we asked
          this.game = new Game({ seed: Math.floor(Math.random() * 2 ** 31), films: msg.films === true }); // server/films.js
        } else {
          if (!this.game) return this.send(ws, { t: 'error', reason: 'No room with that code.' });
          if (this.game.humans().length >= CONFIG.maxPlayers) return this.send(ws, { t: 'error', reason: 'That room is full.' });
        }
        inRoom = true;
        clearTimeout(joinTimer);
        this.guards.set(id, { guard, kick });
        const name = String(msg.name || 'Player').trim().slice(0, 12) || 'Player';
        const player = this.game.addHuman(id, name);
        this.sockets.set(id, ws);
        this.send(ws, { t: 'joined', code: this.code, id, slot: player.slot, colors: SLOT_COLORS });
        this.flush();
        this.report();
        this.startTick();
        return;
      }
      if (msg.t === 'input' && inRoom) {
        guard.input(msg);
        this.game.setInput(id, msg);
      }
      if (msg.t === 'again' && inRoom && this.game.over) this.game = this.game.again(msg.at);
      if (msg.t === 'film' && inRoom) this.game.film(id, msg);
    });

    const leave = () => {
      if (gone) return;
      gone = true;
      this.open -= 1;
      clearTimeout(joinTimer);
      if (!inRoom) return;
      inRoom = false;
      this.guards.delete(id);
      this.sockets.delete(id);
      this.game.removePlayer(id);
      if (this.sockets.size === 0) {
        clearInterval(this.timer);
        this.timer = null;
        this.report(true);
        this.game = null;
      } else {
        this.flush();
        this.report();
      }
    };
    ws.addEventListener('close', leave);
    ws.addEventListener('error', leave);
  }

  // About once a second. Kicking the last one out ends the game, so this comes last in a tick.
  kickIdle() {
    for (const { guard, kick } of [...this.guards.values()]) {
      const why = guard.idle();
      if (why) kick(why);
    }
  }

  startTick() {
    if (this.timer) return;
    const dt = 1 / CONFIG.tickHz;
    this.timer = setInterval(() => {
      if (!this.game) return;
      this.game.step(dt);
      this.flush();
      this.broadcast(this.game.snapshot());
      if (this.game.section !== this.reportedSection || Date.now() - this.reportedAt > HEARTBEAT_MS) this.report();
      if (this.game.tick % CONFIG.tickHz === 0) this.kickIdle();
    }, 1000 / CONFIG.tickHz);
  }
}
