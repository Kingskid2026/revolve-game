// The brother and sister, out loud. One voice at a time: story lines wait their turn and beat
// reactions, reactions go stale fast and are dropped rather than played late. Each client plays
// this on its own from events it already gets; nothing here touches the server or the network.
// If a file is missing or the browser won't play, captions still run and nothing else happens.
import { LINES, SCENES, OPENING } from './voice-lines.js';

const BASE = '/assets/voice/';
const BY_ID = new Map(LINES.map((l) => [l.id, l]));
const BY_TRIGGER = {};
for (const l of LINES) {
  if (!l.trigger) continue;
  ((BY_TRIGGER[l.trigger] ??= {})[l.who] ??= []).push(l.id);
}
const MUTE_KEY = 'revolve-muted';
const STORY = 2;
const REACT = 1;
const LINE_GAP = 0.32; // seconds between lines of a scene
const STALE = 1.4; // a reaction not started by then is dropped
const REST = 7; // seconds of quiet between a voice ending and the next reaction
const COOLDOWN = { bigHit: 34, heavyHit: 26, downed: 12, rookDown: 12, revive: 8, catch: 10, fall: 18, bones: 70, dragon: 0, thrown: 18, plate: 4 };
const WAITS = new Set(['downed', 'rookDown', 'revive']); // a person going down: these wait for a speaker, the rest are stale first
const GAIN = 1;

const wordsTime = (text) => Math.max(1.3, text.split(/\s+/).length * 0.4 + 0.5);

export class Voice {
  constructor() {
    this.hud = null;
    this.index = null;
    this.bytes = new Map();
    this.buffers = new Map();
    this.loading = new Map();
    this.queue = [];
    this.current = null;
    this.gestured = false;
    this.ownMuted = false;
    this.ctx = null;
    this.gain = null;
    this.spoken = new Set();
    this.lastByTrigger = {};
    this.triggerAt = {};
    this.restUntil = 0;
    this.seen = { dragon: false, hadBones: false };
    this.timers = [];
    this.parking = false; // a film has this: exchanges wait for it, and none is dropped
    this.parked = [];
    this.filmJob = null;
    this.filmSaid = new Set();
    this.stats = { played: 0, silent: 0, dropped: 0, failed: 0, loaded: 0, lastId: null, log: [] };
    try {
      this.ownMuted = localStorage.getItem(MUTE_KEY) === '1';
    } catch { /* a private window: it just won't be remembered */ }
    this.onGesture = () => {
      this.gestured = true;
      this.wake();
    };
    for (const type of ['pointerdown', 'mousedown', 'click', 'keydown', 'touchend']) {
      window.addEventListener(type, this.onGesture, { capture: true, passive: true });
    }
    // When the sound engine is in the build it owns M and voices follow it. Until then, voices do.
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement) return;
      queueMicrotask(() => {
        if (this.engine()) return;
        this.ownMuted = !this.ownMuted;
        try {
          localStorage.setItem(MUTE_KEY, this.ownMuted ? '1' : '0');
        } catch { /* see above */ }
        this.applyGain();
      });
    });
    this.loadIndex();
  }

  engine() {
    try {
      return window.revolve?.audio?.() ?? null;
    } catch {
      return null;
    }
  }

  get muted() {
    const a = this.engine();
    return a ? Boolean(a.muted) : this.ownMuted;
  }

  // Busy while anyone's speaking: other things can duck for it.
  get busy() {
    return Boolean(this.current) || Boolean(this.filmJob) || this.queue.some((q) => q.priority === STORY);
  }

  attach(hud) {
    this.hud = hud;
    this.preload();
  }

  // ---- files ----
  async loadIndex() {
    try {
      const r = await fetch(`${BASE}index.json`);
      if (!r.ok) throw new Error(String(r.status));
      this.index = await r.json();
      this.preload();
    } catch {
      this.index = {};
    }
  }

  // Quietly, one file at a time, once the game is up: story lines first, then reactions.
  preload() {
    if (this.preloading || !this.index || !this.hud) return;
    this.preloading = true;
    // Last, whatever else has a file: the films' own lines, so they start on their cue.
    const order = [...new Set([...OPENING, ...Object.values(SCENES).flat(), ...LINES.filter((l) => l.trigger).map((l) => l.id), ...Object.keys(this.index)])];
    const next = () => {
      const id = order.shift();
      if (!id) return;
      if (!this.index[id]) { next(); return; }
      this.fetchLine(id).finally(() => setTimeout(next, 120));
    };
    setTimeout(next, 800);
  }

  fetchLine(id) {
    if (this.bytes.has(id) || this.buffers.has(id)) return Promise.resolve();
    if (this.loading.has(id)) return this.loading.get(id);
    const p = (async () => {
      try {
        const r = await fetch(`${BASE}${id}.mp3`);
        if (!r.ok) throw new Error(String(r.status));
        this.bytes.set(id, await r.arrayBuffer());
        this.stats.loaded += 1;
      } catch {
        this.stats.failed += 1;
      } finally {
        this.loading.delete(id);
      }
    })();
    this.loading.set(id, p);
    return p;
  }

  // Decoded only when needed, in the browser's own decoding thread.
  async decode(id) {
    if (this.buffers.has(id)) return this.buffers.get(id);
    if (!this.index?.[id]) return null;
    await this.fetchLine(id);
    const bytes = this.bytes.get(id);
    if (!bytes) return null;
    const ctx = this.context();
    if (!ctx) return null;
    try {
      const buf = await ctx.decodeAudioData(bytes);
      this.buffers.set(id, buf);
      this.bytes.delete(id);
      return buf;
    } catch {
      this.bytes.delete(id);
      this.stats.failed += 1;
      return null;
    }
  }

  // ---- the output ----
  // The sound engine's context if there is one, otherwise our own. Only ever after a gesture.
  context() {
    if (!this.gestured && !window.__voiceAnyway) return null;
    const shared = this.engine()?.ctx ?? null;
    if (shared && this.ctx !== shared) {
      this.ctx = shared;
      this.gain = null;
    }
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx || window.__noAudio) return null;
      try {
        this.ctx = new Ctx({ latencyHint: 'interactive' });
      } catch {
        return null;
      }
    }
    if (!this.gain) {
      this.gain = this.ctx.createGain();
      this.gain.connect(this.ctx.destination);
      this.applyGain();
    }
    return this.ctx;
  }

  wake() {
    const ctx = this.context();
    if (ctx && ctx.state !== 'running' && !this.muted) ctx.resume?.();
  }

  applyGain() {
    if (!this.gain) return;
    this.gain.gain.value = this.muted ? 0 : GAIN;
  }

  // ---- what to say ----
  // A moment in the story. The whole exchange goes in the queue, once per climb.
  scene(key) {
    const ids = SCENES[key];
    if (!ids || this.spoken.has(key)) return Boolean(ids);
    this.spoken.add(key);
    if (this.parking) {
      for (const id of ids) this.parked.push({ id, priority: STORY, scene: key, at: performance.now() / 1000, keep: true });
      return true;
    }
    // If the climb outruns them, the oldest waiting exchange goes unsaid. What a film held back
    // is not the climb outrunning anything, so that stays.
    const waiting = new Set(this.queue.filter((q) => q.priority === STORY && !q.keep).map((q) => q.scene));
    if (waiting.size >= 2) {
      const oldest = this.queue.find((q) => q.priority === STORY && !q.keep)?.scene;
      this.queue = this.queue.filter((q) => q.scene !== oldest);
      this.stats.dropped += 1;
    }
    const now = performance.now() / 1000;
    this.queue = this.queue.filter((q) => q.priority === STORY); // reactions yield
    for (const id of ids) this.queue.push({ id, priority: STORY, scene: key, at: now });
    this.onSpeaking?.(ids, key);
    if (this.current?.priority === REACT) this.stopCurrent();
    this.pump();
    return true;
  }

  // The serpent's death: everything waiting goes unsaid.
  clear() {
    this.queue = [];
    this.parked = [];
    this.stopCurrent();
  }

  // One line now, for the moments that keep their own time.
  now(id, { big = false } = {}) {
    this.clear();
    this.start({ id, priority: STORY, scene: 'moment', at: performance.now() / 1000, big });
  }

  // How long a line is spoken, in seconds.
  lengthOf(id) {
    return this.buffers.get(id)?.duration ?? this.index?.[id] ?? wordsTime(BY_ID.get(id)?.text ?? '');
  }

  // How long these lines take, by the data every client has rather than by what this one has loaded
  // or how far it's got, so two clients come to the same answer.
  plannedLength(ids) {
    return ids.reduce((sum, id) => sum + (this.index?.[id] ?? wordsTime(BY_ID.get(id)?.text ?? '')) + LINE_GAP, 0);
  }

  // ---- films ----
  // Lines only a film says. A line with no recording in index.json is a caption, on screen for as
  // long as it takes to read. Add the .mp3 and its length to index.json and it's spoken, with no other change.
  addLines(lines) {
    for (const [id, l] of Object.entries(lines)) if (!BY_ID.has(id)) BY_ID.set(id, { id, set: 'film', ...l });
  }

  // A film is coming. From now on what the game asks to say waits for it. Whatever's already
  // queued carries on, because a film only begins once it's over.
  park() {
    this.parking = true;
  }

  // The film begins. If it couldn't wait, a line in progress is put back to be said afterwards.
  filmBegin() {
    this.parking = true;
    this.filmSaid.clear();
    const waiting = this.queue.filter((q) => q.priority === STORY);
    const job = this.current;
    if (job) {
      this.stopCurrent();
      if (job.priority === STORY) waiting.unshift({ id: job.id, priority: STORY, scene: job.scene, at: job.at });
    }
    for (const q of waiting) q.keep = true;
    this.parked = [...waiting, ...this.parked];
    this.queue = [];
  }

  // A film's own line. It has nothing to do with the queue, so nothing is pushed out of it.
  async filmSay(id, { big = false } = {}) {
    const line = BY_ID.get(id);
    if (!line) return;
    this.filmSaid.add(id);
    this.filmHush();
    const job = {};
    this.filmJob = job;
    let buf = null;
    try {
      buf = this.index?.[id] ? await Promise.race([this.decode(id), new Promise((res) => setTimeout(() => res(null), 900))]) : null;
    } catch { /* a missing voice is only a missing voice */ }
    if (this.filmJob !== job) return;
    const ctx = buf ? this.context() : null;
    const audible = Boolean(ctx && ctx.state === 'running' && !this.muted);
    const dur = buf ? buf.duration : this.lengthOf(id);
    if (audible) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gain);
      src.start();
      job.src = src;
      this.stats.played += 1;
    } else {
      this.stats.silent += 1;
    }
    this.stats.lastId = id;
    if (window.__voiceLog) this.stats.log.push({ id, who: line.who, audible, film: true, t: Math.round(performance.now()) });
    const ms = Math.max(900, dur * 1000 + 260);
    if (big) this.hud?.bigLine(line.text, ms, line.who);
    else this.hud?.line(line.text, ms, { who: line.who });
    job.timer = setTimeout(() => { if (this.filmJob === job) this.filmJob = null; }, dur * 1000);
  }

  filmHush() {
    const job = this.filmJob;
    if (!job) return;
    this.filmJob = null;
    clearTimeout(job.timer);
    try {
      job.src?.stop();
    } catch { /* already over */ }
  }

  // The film is over, however it ended. What it held back comes out in order, less what it said
  // itself: a line the film took over from one of the game's exchanges isn't said twice.
  filmEnd() {
    this.filmHush();
    this.parking = false;
    const back = this.parked.filter((q) => !this.filmSaid.has(q.id));
    this.parked = [];
    this.filmSaid.clear();
    this.queue = [...this.queue, ...back];
    this.pump();
    if (back.length) this.onSpeaking?.(back.map((q) => q.id), 'back');
  }

  // Is a line of the story being said, or waiting to be?
  get storyBusy() {
    return this.current?.priority === STORY || this.queue.some((q) => q.priority === STORY);
  }

  react(trigger, who) {
    if (this.parking) return;
    // Only what we have a voice for: a passing word isn't worth saying silently.
    const list = BY_TRIGGER[trigger]?.[who]?.filter((id) => !this.index || this.index[id]);
    if (!list?.length) return;
    const now = performance.now() / 1000;
    const wait = COOLDOWN[trigger] ?? 15;
    if (now - (this.triggerAt[trigger] ?? -1e9) < wait) return;
    if (this.queue.length || this.current || now < this.restUntil) {
      // A speaker is busy: this one's stale before they finish. Only a person going down waits.
      if (!WAITS.has(trigger)) {
        this.stats.dropped += 1;
        return;
      }
      if (this.queue.some((q) => q.priority === STORY) || this.current?.priority === STORY) {
        this.stats.dropped += 1;
        return;
      }
    }
    this.triggerAt[trigger] = now;
    const last = this.lastByTrigger[`${trigger}:${who}`];
    const options = list.length > 1 ? list.filter((id) => id !== last) : list;
    const id = options[Math.floor(Math.random() * options.length)];
    this.lastByTrigger[`${trigger}:${who}`] = id;
    this.queue = this.queue.filter((q) => q.priority === STORY);
    this.queue.push({ id, priority: REACT, at: now });
    this.pump();
  }

  pump() {
    if (this.current) return;
    while (this.queue.length) {
      const job = this.queue.shift();
      if (job.priority === REACT && performance.now() / 1000 - job.at > STALE) {
        this.stats.dropped += 1;
        continue;
      }
      this.start(job);
      return;
    }
  }

  async start(job) {
    const line = BY_ID.get(job.id);
    if (!line) { this.pump(); return; }
    this.current = job;
    let buf = null;
    try {
      // Silent for a slow file: words on time matter more than sound late.
      buf = await Promise.race([this.decode(job.id), new Promise((res) => setTimeout(() => res(null), job.priority === STORY ? 900 : 500))]);
    } catch { /* a missing voice is only a missing voice */ }
    if (this.current !== job) return;
    if (job.priority === REACT && performance.now() / 1000 - job.at > STALE) {
      this.current = null;
      this.stats.dropped += 1;
      this.pump();
      return;
    }
    const ctx = buf ? this.context() : null;
    const audible = Boolean(ctx && ctx.state === 'running' && !this.muted);
    const dur = buf ? buf.duration : (this.index?.[job.id] ?? wordsTime(line.text));
    if (audible) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gain);
      src.start();
      job.src = src;
      this.stats.played += 1;
    } else {
      this.stats.silent += 1;
    }
    this.stats.lastId = job.id;
    if (window.__voiceLog) this.stats.log.push({ id: job.id, who: line.who, audible, t: Math.round(performance.now()) });
    if (!line.nocap) {
      // Exactly the words spoken, for as long as they are spoken (the last 260 ms is the fade).
      const ms = Math.max(900, dur * 1000 + 260);
      if (job.big) this.hud?.bigLine(line.text, ms, line.who);
      else this.hud?.line(line.text, ms, { who: line.who, small: job.priority === REACT });
      job.captioned = true;
    }
    job.timer = setTimeout(() => this.finish(job), (dur + (job.priority === STORY ? LINE_GAP : 0.1)) * 1000);
  }

  finish(job) {
    if (this.current !== job) return;
    this.current = null;
    this.restUntil = performance.now() / 1000 + REST;
    this.pump();
  }

  stopCurrent() {
    const job = this.current;
    if (!job) return;
    clearTimeout(job.timer);
    this.current = null;
    if (job.captioned) this.hud?.clearLine();
    try {
      job.src?.stop();
    } catch { /* already over */ }
  }

  // ---- the opening, for the paper (the film carries its own) ----
  async opening() {
    if (!this.index) await this.loadIndex();
    this.stopOpening();
    const run = { off: false };
    this.openingRun = run;
    // Fetch before the first word, and start them all on the audio clock so they hold time.
    const buffers = await Promise.all(OPENING.map((id) => this.decode(id).catch(() => null)));
    if (run.off) return null;
    const ctx = this.context();
    if (!ctx || this.muted || ctx.state !== 'running' || buffers.some((b) => !b)) return null;
    let t = ctx.currentTime + 0.25;
    run.srcs = [];
    for (const buf of buffers) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gain);
      src.start(t);
      run.srcs.push(src);
      t += buf.duration + 0.55;
    }
    this.stats.played += buffers.length;
    return t - ctx.currentTime;
  }

  stopOpening() {
    const run = this.openingRun;
    if (!run) return;
    run.off = true;
    for (const s of run.srcs ?? []) {
      try { s.stop(); } catch { /* already over */ }
    }
    this.openingRun = null;
  }

  // ---- events: the player's own character reacts; alone, Kite speaks for herself ----
  onEvent(ev, { me, slot, mate }) {
    const own = slot === 1 ? 'kite' : 'rook';
    const botKite = Boolean(mate?.bot);
    const isMate = (id) => Boolean(mate && id === mate.id);
    switch (ev.type) {
      case 'hit':
        if ((ev.slam || ev.power >= 1) && ev.by === me) this.react('bigHit', own);
        break;
      case 'hurt':
        if (ev.target === me && ev.amount >= 10) this.react('heavyHit', own);
        break;
      case 'downed':
        if (ev.target === me) {
          this.react('downed', own);
          if (botKite) this.kiteCalls();
        } else if (isMate(ev.target)) {
          if (botKite) this.react('downed', 'kite');
          else if (own === 'kite') this.react('rookDown', 'kite');
        }
        break;
      case 'revived':
        if (ev.target === me) this.imDown = false;
        if (isMate(ev.target)) this.react('revive', own);
        else if (ev.target === me && botKite) this.react('revive', 'kite');
        break;
      case 'catch':
        if (ev.by === me) this.react('catch', own);
        else if (ev.who === me && botKite) this.react('catch', 'kite');
        break;
      case 'respawn':
        if (ev.target === me) {
          this.imDown = false;
          this.react('fall', own);
        }
        break;
      case 'thrown':
        if (ev.target === me) this.react('thrown', own);
        break;
      case 'plateHit':
        if (ev.broken) this.plateBy = ev.by;
        break;
      case 'plateBroken':
        if (ev.left === 1) this.after(500, () => this.scene('lastPlate'));
        else if (ev.left > 1) this.react('plate', botKite && isMate(this.plateBy) ? 'kite' : own);
        break;
      case 'coilRise':
        this.scene('coilRise');
        break;
      default:
    }
  }

  // Playing alone, you're Rook and she's right there: once he's said his, she calls to him.
  kiteCalls() {
    this.imDown = true;
    const saying = this.current?.priority === REACT ? this.lengthOf(this.current.id) + 0.25 : 0;
    this.after(saying * 1000, () => {
      if (this.imDown) this.react('rookDown', 'kite');
    });
  }

  // Once a frame, for what no event says.
  tick(c, slot) {
    const own = slot === 1 ? 'kite' : 'rook';
    if (c.mode === 'riding' && !this.seen.dragon) {
      this.seen.dragon = true;
      this.react('dragon', own);
    }
    if (c.bones > 0) this.seen.hadBones = true;
    if (this.seen.hadBones && c.bones === 0 && c.rounds <= 1) {
      this.seen.hadBones = false;
      this.react('bones', own);
    }
  }

  after(ms, fn) {
    this.timers.push(setTimeout(fn, ms));
  }

  // Someone chose Play again: the words start over.
  reset(keepWords = false) {
    this.stopCurrent();
    this.stopOpening();
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.queue = [];
    this.parked = [];
    this.parking = false;
    this.filmHush();
    this.filmSaid.clear();
    if (!keepWords) this.spoken.clear();
    this.seen = { dragon: false, hadBones: false };
    this.triggerAt = {};
    this.restUntil = 0;
  }
}
