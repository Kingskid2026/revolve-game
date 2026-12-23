// Registry of rooms in use, for the home page list. Pure data, no timers: callers pass
// the clock. Entries expire after TTL_MS without an update, so a crashed room cannot
// stay listed. Codes only; no player names are stored.
export const TTL_MS = 120_000;
export const HEARTBEAT_MS = 60_000;
export const MAX_LISTED = 12;

export class RoomRegistry {
  constructor() {
    this.rooms = new Map(); // code -> { code, players, max, section, since, at }
  }

  report(code, { players, max, section }, now = Date.now()) {
    if (!/^[A-Z2-9]{4}$/.test(code)) return;
    if (!players) return this.rooms.delete(code);
    const old = this.rooms.get(code);
    this.rooms.set(code, {
      code,
      players: Math.max(0, Math.min(Number(players) || 0, 99)),
      max: Number(max) || 2,
      section: String(section || '').slice(0, 40),
      since: old?.since ?? now,
      at: now,
    });
  }

  remove(code) {
    this.rooms.delete(code);
  }

  // Newest first, at most MAX_LISTED. Every row has either an open slot or full:true.
  list(now = Date.now()) {
    for (const [code, r] of this.rooms) if (now - r.at > TTL_MS) this.rooms.delete(code);
    return [...this.rooms.values()]
      .sort((a, b) => b.since - a.since)
      .slice(0, MAX_LISTED)
      .map((r) => ({ code: r.code, players: r.players, max: r.max, section: r.section, full: r.players >= r.max }));
  }
}
