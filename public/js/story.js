// All the game's words about its world, and the moments they belong to. The lantern lines are
// what earlier keepers cut into each lantern on the way up. Nothing here changes the rules.

import { lineText, OPENING } from './voice-lines.js';

// One sheet of paper. The words are the opening voiceover's (voice-lines.js), a stanza to a
// spoken line, broken into short brushed lines.
const breakLine = (sentence) => {
  const w = sentence.split(' ');
  if (w.length <= 7) return [sentence];
  const cut = Math.ceil(w.length / 2);
  return [w.slice(0, cut).join(' '), w.slice(cut).join(' ')];
};
export const OPENING_TEXT = OPENING.map((id) => lineText(id).split(/(?<=[.!?])\s+/).flatMap(breakLine));

export const DEFEAT_LINE = 'The storm holds.\nNot tonight.';

// How to play a section, once its line has been read. Only what the slips don't already teach.
const SECTION_ADVICE = {
  2: 'Let go mid-swing and you keep your speed.',
};

const LINE_TIME = 5200;
const LINE_GAP = 350;
const SLOW_TIME = 2.1;
const SLOWEST = 0.2;
const BELL_DUCK = 1.6; // seconds of less music, from a moment before the bell

export class Story {
  constructor({ hud, teach, view, voice = null }) {
    this.hud = hud;
    this.teach = teach;
    this.view = view;
    this.voice = voice;
    this.timers = [];
    this.queue = [];
    this.textUp = false;
    this.startHeld = false;
    this.startWaiting = false;
    this.endingSaid = false;
    this.slowLeft = 0;
    this.moment = false;
    this.seenLantern = false;
    this.spoken = new Set();
    this.pendingSection = null;
    this.sectionsHeld = [];
    this.filmHeld = false;
    this.shown = null;
  }

  // Anything on screen or being said: the sound underneath can duck for it.
  get showing() {
    return this.textUp || Boolean(this.voice?.busy);
  }

  after(ms, fn) {
    const id = setTimeout(fn, ms);
    this.timers.push(id);
    return id;
  }

  // Other words wait until nobody is speaking, so two sentences are never on screen at once.
  whenQuiet(fn, tries = 60) {
    const go = () => {
      if (this.voice?.busy && tries-- > 0) this.after(300, go);
      else fn();
    };
    this.after(600, go);
  }

  // One line at a time. If the climb outruns them, the oldest waiting line goes unread.
  say(text) {
    if (!text || this.spoken.has(text)) return;
    this.spoken.add(text);
    this.queue.push(text);
    if (this.queue.length > 2) this.queue.shift();
    this.next();
  }

  next() {
    if (this.textUp || this.moment) return;
    const text = this.queue.shift();
    if (!text) return;
    this.textUp = true;
    this.hud.line(text, LINE_TIME);
    this.after(LINE_TIME + LINE_GAP, () => {
      this.textUp = false;
      this.next();
    });
  }

  // A new section came up. During the serpent's death it waits its turn.
  section(i, name) {
    if (this.moment) {
      this.pendingSection = { i, name };
      return;
    }
    if (this.filmHeld) {
      this.sectionsHeld.push({ i, name });
      return;
    }
    if (i > 0) this.hud.card('', name);
    if (i === 0 && this.startHeld) this.startWaiting = true;
    else this.voice?.scene(`enter:${i}`);
    const advice = SECTION_ADVICE[i];
    if (advice) this.whenQuiet(() => this.teach.hint(advice, 5));
  }

  lantern(section) {
    if (!this.seenLantern) {
      this.seenLantern = true;
      this.whenQuiet(() => this.hud.flash('Lantern lit. If you fall, you come back here.'));
    }
    this.voice?.scene(`lantern:${section}`);
  }

  // The opening is up: the first words wait for it.
  holdStart() {
    this.startHeld = true;
  }

  releaseStart(skipped) {
    this.startHeld = false;
    if (!this.startWaiting) return;
    this.startWaiting = false;
    this.after(skipped ? 1400 : 2600, () => {
      if (!this.moment) this.voice?.scene('enter:0');
    });
  }

  // The last film: the painting keeps the time (ending.js), and says what's due.
  ending() {
    if (this.endingSaid) return;
    this.endingSaid = true;
    const painting = this.view.painting;
    if (!painting) return;
    const sound = () => this.voice?.engine();
    const wonAt = performance.now();
    painting.speaking = () => Boolean(this.voice?.busy);
    painting.onCue = (c) => {
      if (c.line) this.voice?.now(c.line);
      else if (c.cue === 'cut') this.voice?.clear(); // no word from the climb runs over the painting
      else if (c.cue === 'duck') sound()?.duckMusic?.(BELL_DUCK);
      else if (c.cue === 'bell') sound()?.play?.('bell', { gain: 1, wet: 0.9 });
      else if (c.cue === 'hush') sound()?.hushMusic?.();
      else if (c.cue === 'bed') sound()?.quietBed?.();
      else if (c.cue === 'thread') sound()?.threadOfWind?.();
      else if (c.cue === 'end') {
        this.hud.endingPage(Boolean(c.skipped));
        this.holdAgain(wonAt + painting.secondsLong((id) => this.voice?.lengthOf(id) ?? 0) * 1000);
      }
    };
    this.hud.onSkip = () => {
      this.voice?.clear();
      painting.skip();
    };
  }

  // Play again takes the whole room with it. Nothing tells this laptop when the other one's film
  // has finished, and no message is sent for it, so Play again waits until it must have, if the
  // partner is a person. A partner who leaves lets it go.
  holdAgain(until) {
    const person = () => {
      const row = this.view.states?.[this.view.states.length - 1];
      return row?.players?.some((p) => p.id !== this.view.meId && !p.bot);
    };
    const check = () => {
      const left = (until - performance.now()) / 1000;
      if (left <= 0 || !person()) {
        this.hud.releaseAgain();
        return;
      }
      this.hud.holdAgain(left);
      this.after(250, check);
    };
    check();
  }

  // The storm held. Nothing is left to say over it.
  defeat() {
    if (this.endingSaid) return;
    this.endingSaid = true;
    this.queue.length = 0;
    this.voice?.clear();
  }

  // A film is coming or playing: a new section's card and first words wait for it.
  holdForFilm() {
    this.filmHeld = true;
  }

  releaseFromFilm() {
    this.filmHeld = false;
    for (const s of this.sectionsHeld.splice(0)) this.section(s.i, s.name);
  }

  // ---- the serpent dies ----
  // filmed: a film (scenes.js) has its lines and its length, and calls endMoment when it's over.
  coilDead(filmed = false) {
    if (this.moment) return;
    this.moment = true;
    this.queue.length = 0;
    this.hud.setMoment(true);
    this.hud.clearLine();
    this.slowLeft = SLOW_TIME;
    this.view.openSky?.();
    this.voice?.clear();
    if (filmed) return;
    // Each line is captioned by the voice, for exactly as long as it is spoken.
    const first = this.voice?.lengthOf('cd1') ?? 3;
    this.after(1050, () => this.voice?.now('cd1', { big: true }));
    this.after(1050 + first * 1000 + 350, () => this.voice?.now('cd2', { big: true }));
    this.after(1050 + first * 1000 + 350 + (this.voice?.lengthOf('cd2') ?? 4) * 1000 + 450, () => this.endMoment());
  }

  endMoment() {
    if (!this.moment) return;
    this.moment = false;
    this.hud.setMoment(false);
    const s = this.pendingSection;
    this.pendingSection = null;
    if (s) this.section(s.i, s.name);
    this.next();
  }

  // How fast the picture runs right now. Prediction and the server don't slow down: the picture
  // lags behind them for a moment, then catches up.
  timeScale(dt) {
    if (this.slowLeft <= 0) return 1;
    this.slowLeft -= dt;
    const k = Math.max(0, 1 - this.slowLeft / SLOW_TIME);
    return SLOWEST + (1 - SLOWEST) * k * k * k;
  }

  // Keep the picture a little behind the real position while time is slow.
  picture(pos, dt) {
    const scale = this.timeScale(dt);
    if (scale >= 1) {
      this.shown = null;
      return { pos, scale };
    }
    this.shown ??= { x: pos.x, y: pos.y, z: pos.z };
    const k = 1 - Math.exp(-dt * (0.8 + 16 * scale * scale));
    this.shown.x += (pos.x - this.shown.x) * k;
    this.shown.y += (pos.y - this.shown.y) * k;
    this.shown.z += (pos.z - this.shown.z) * k;
    return { pos: this.shown, scale };
  }

  // Someone chose Play again. The world's words start over; what you've learned doesn't.
  // keepWords: Try again. They've heard all this tonight already.
  reset(keepWords = false) {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.queue.length = 0;
    this.textUp = false;
    this.endingSaid = false;
    this.voice?.reset(keepWords);
    this.moment = false;
    this.slowLeft = 0;
    this.shown = null;
    this.pendingSection = null;
    this.sectionsHeld = [];
    this.filmHeld = false;
    this.hud.onSkip = null;
    if (!keepWords) this.spoken.clear();
    this.hud.setMoment(false);
    this.hud.clearLine();
  }
}
