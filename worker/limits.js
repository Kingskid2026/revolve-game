// What one connection, one room and the whole server may use. The hosted Worker (worker/index.js)
// and the local server (server.js) share these numbers.
//
// A page sends about 30 short messages a second (one input of roughly 200 bytes for each game step),
// and nothing at all while its tab is hidden. When Wi-Fi stalls, everything it sent arrives at once.
// So the allowance is twice the normal rate, with room for a stall of about 20 seconds.
export const LIMITS = {
  maxBytes: 4096, // one message, checked before it's parsed
  perSecond: 60,
  burst: 600,
  floodDrops: 1200, // messages over the allowance before the connection is closed
  joinMs: 10_000, // to create or join a room after connecting
  silentMs: 15 * 60_000, // joined, but not a word: a hidden tab, or a connection that died
  awayMs: 30 * 60_000, // joined, but nobody has touched the controls
  socketsPerRoom: 10, // two players, and others knocking (hosted Worker, one object per room)
  waiting: 100, // connections that haven't joined yet (local server, all rooms together)
  maxRooms: 100,
  roomsCacheMs: 3000,
};
export const BUSY = 'Every room is taken right now. Try again in a few minutes.';

// Any limit can be changed from the environment, for tests: REVOLVE_LIMIT_JOINMS=300.
export function readLimits(env = {}) {
  const out = { ...LIMITS };
  for (const key of Object.keys(out)) {
    const v = Number(env[`REVOLVE_LIMIT_${key.toUpperCase()}`]);
    if (v > 0) out[key] = v;
  }
  return out;
}

// Watches one connection. Callers pass the clock.
export class Guard {
  constructor(limits, now = Date.now()) {
    this.limits = limits;
    this.tokens = limits.burst;
    this.drops = 0;
    this.at = now;
    this.heardAt = now;
    this.touchedAt = now;
    this.hands = '';
  }

  // For every message, before it's parsed: 'ok', 'drop' (ignore it), or a reason to close.
  take(data, now = Date.now()) {
    const L = this.limits;
    if ((data?.length ?? data?.byteLength ?? 0) > L.maxBytes) return 'Message too large';
    this.tokens = Math.min(L.burst, this.tokens + ((now - this.at) / 1000) * L.perSecond);
    this.at = now;
    this.heardAt = now;
    if (this.tokens === L.burst) this.drops = 0;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return 'ok';
    }
    this.drops += 1;
    return this.drops > L.floodDrops ? 'Too many messages' : 'drop';
  }

  // An input message. A page left open keeps sending the same one, so only a change counts.
  input(msg, now = Date.now()) {
    const hands = `${msg.mx},${msg.mz},${msg.yaw},${msg.jump},${msg.hook},${msg.guard},${msg.sling}`;
    if (hands !== this.hands || msg.act?.length) this.touchedAt = now;
    this.hands = hands;
  }

  // For a connection in a room, once in a while: a reason to close, or null.
  idle(now = Date.now()) {
    if (now - this.heardAt > this.limits.silentMs) return 'Silent too long';
    if (now - this.touchedAt > this.limits.awayMs) return 'Away too long';
    return null;
  }
}

// How many rooms are open. An entry not refreshed for ttlMs is forgotten, so a crashed room can't
// hold its place.
export class RoomCap {
  constructor(max, ttlMs) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.rooms = new Map(); // code -> last heard from
  }

  reserve(code, now = Date.now()) {
    for (const [c, at] of this.rooms) if (now - at > this.ttlMs) this.rooms.delete(c);
    if (!this.rooms.has(code) && this.rooms.size >= this.max) return false;
    this.rooms.set(code, now);
    return true;
  }

  touch(code, now = Date.now()) {
    this.rooms.set(code, now);
  }

  release(code) {
    this.rooms.delete(code);
  }
}
