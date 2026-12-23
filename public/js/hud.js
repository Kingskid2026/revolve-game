// HUD. The server's state is the truth; rounds come from local prediction so the
// count drops the instant you fire.
import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { Minimap } from './minimap.js';

const $ = (id) => document.getElementById(id);
const SKIP_IDLE = 3500; // how long the Skip plaque stays up after the mouse last moved
const BOLT = '<svg viewBox="0 0 15 34" aria-hidden="true"><path class="bolt" d="M7.6 0.8 C9.3 4.2 11.300 7.800 13.200 11.300 C11.900 10.700 10.700 10.100 9.500 9.500 C9.100 15.600 9.700 21.800 9.300 27.800 C10.400 29.300 11.300 31.100 12.200 33 C9.100 33.400 6.200 32.700 2.900 33.200 C3.700 31.200 4.700 29.500 5.700 27.900 C6 21.700 5.300 15.500 5.600 9.300 C4.400 10 3.200 10.500 1.900 11.200 C3.900 7.600 5.600 4.300 7.600 0.8 Z"/></svg>';
const GLYPHS = {
  lantern: '<svg viewBox="0 0 18 18"><path d="M9 1 L14 6 L14 12 L9 17 L4 12 L4 6 Z"/></svg>',
  bone: '<svg viewBox="0 0 26 14"><path d="M4 1.5a3 3 0 0 1 3 2.5h12a3 3 0 1 1 3.4 3 3 3 0 1 1-3.4 3H7a3 3 0 1 1-3.4-3A3 3 0 0 1 4 1.5z"/></svg>',
  drone: '<svg viewBox="0 0 18 18"><path d="M9 3 L16 9 L9 15 L2 9 Z"/></svg>',
  mate: '<svg viewBox="0 0 18 18"><path d="M3 2 L7 6 H11 L15 2 L15 11 L9 17 L3 11 Z"/></svg>',
  hookfar: '<svg viewBox="0 0 22 22"><path d="M11 0.5 L21.500 11 L11 21.500 L0.500 11 Z M11 7.500 L7.500 11 L11 14.500 L14.500 11 Z" fill-rule="evenodd"/></svg>',
  hook: '<svg viewBox="0 0 22 22"><path d="M11 0.5 L21.500 11 L11 21.500 L0.500 11 Z M11 7.500 L7.500 11 L11 14.500 L14.500 11 Z" fill-rule="evenodd"/></svg>',
  plate: '<svg viewBox="0 0 18 18"><path d="M9 1 L16 5 L16 13 L9 17 L2 13 L2 5 Z"/></svg>',
};
const ARROW = '<svg viewBox="0 0 14 14"><path d="M2 2 L12 7 L2 12 L4.500 7 Z"/></svg>';

const v3 = new THREE.Vector3();

export class Hud {
  constructor(code) {
    this.cache = new Map();
    this.flashTimer = 0;
    this.endingTimers = [];
    this.endingShown = false;
    this.markerEls = [];
    this.promptId = null;
    $('room-code').textContent = code;
    this.map = new Minimap($('minimap'));
  }

  // An inscription: brushed on left to right, read, gone.
  // who: the speaker, for their color. small: a passing word, not a line of the story.
  line(text, ms = 5200, { who = '', small = false } = {}) {
    const el = $('line');
    el.dataset.who = who;
    el.classList.toggle('small', small);
    this.writeOn(el, text, ms);
  }

  bigLine(text, ms = 3000, who = '') {
    const el = $('big-line');
    el.dataset.who = who;
    this.writeOn(el, text, ms);
  }

  writeOn(el, text, ms) {
    el.lineAnim?.cancel();
    el.firstChild.textContent = text;
    el.classList.add('on');
    el.lineAnim = el.animate([
      { clipPath: 'inset(-20% 100% -20% -2%)', opacity: 1, offset: 0 },
      { clipPath: 'inset(-20% -2% -20% -2%)', opacity: 1, offset: Math.min(0.2, 620 / ms) },
      { clipPath: 'inset(-20% -2% -20% -2%)', opacity: 1, offset: Math.max(0.5, 1 - 260 / ms) },
      { clipPath: 'inset(-20% -2% -20% -2%)', opacity: 0, offset: 1 },
    ], { duration: ms, easing: 'linear', fill: 'both' });
    el.lineAnim.onfinish = () => el.classList.remove('on');
  }

  clearLine() {
    for (const id of ['line', 'big-line']) {
      $(id).lineAnim?.cancel();
      $(id).classList.remove('on');
    }
  }

  setMoment(on) {
    document.body.classList.toggle('moment', on);
  }

  put(key, value, write) {
    if (this.cache.get(key) === value) return;
    this.cache.set(key, value);
    write(value);
  }

  setObjective(name, hint) {
    // A count ticking down is not a new job; only a new job pulses.
    const job = `${name}|${hint.replace(/\d+/g, '#')}`;
    if (this.cache.get('objJob') !== job) {
      if (this.cache.has('objJob')) this.restart($('objective'), 'pulse');
      this.cache.set('objJob', job);
    }
    this.put('objName', name, () => { $('objective-name').textContent = name; });
    this.put('objHint', hint, () => { $('objective-hint').textContent = hint; });
  }

  // Is a story inscription on the paper right now?
  lineUp() {
    return $('line').classList.contains('on') || $('big-line').classList.contains('on');
  }

  // What was just done, and the one thing to do next.
  nextCue(done, next) {
    $('next-done').textContent = done;
    $('next-do').textContent = `NEXT: ${next}`;
    this.restart($('next-cue'), 'show');
  }

  card(caption, name) {
    $('card-index').textContent = caption;
    $('card-name').textContent = name;
    this.restart($('zone-card'), 'show');
  }

  flash(text) {
    const el = $('flash');
    el.textContent = text;
    this.restart(el, 'show');
  }

  setBanner(text) {
    this.put('banner', text, () => {
      $('banner').textContent = text;
    });
  }

  // One slip of paper at a time. Passing done = true crosses it out before it goes.
  prompt(id, html, done = false) {
    const el = $('prompt');
    if (id === this.promptId && !done) {
      if (html && html !== this.promptHtml) {
        this.promptHtml = html;
        el.firstChild.innerHTML = html;
      }
      return;
    }
    clearTimeout(this.promptTimer);
    if (!id) {
      if (this.promptId) {
        el.classList.remove('in');
        this.restart(el, 'out');
        this.promptTimer = setTimeout(() => { el.replaceChildren(); el.classList.remove('out'); }, done ? 330 : 300);
      }
      this.promptId = null;
      this.promptHtml = null;
      return;
    }
    this.promptId = id;
    this.promptHtml = html;
    el.classList.remove('out');
    const slip = document.createElement('div');
    slip.className = 'slip';
    slip.innerHTML = html;
    el.replaceChildren(slip);
    this.restart(el, 'in');
  }

  setRounds(rounds) {
    const max = CONFIG.harpoon.maxRounds;
    this.put('rounds', rounds, () => {
      const box = $('rounds');
      if (box.childElementCount !== max) {
        box.innerHTML = Array.from({ length: max }, () => `<span>${BOLT}</span>`).join('');
      }
      [...box.children].forEach((s, i) => s.classList.toggle('spent', i >= rounds));
      box.classList.toggle('none', rounds === 0);
    });
    this.lastRounds = rounds;
  }

  setReticle(state) {
    const shown = this.lastRounds === 0 ? 'empty' : state;
    this.put('reticle', shown, () => {
      $('crosshair').className = shown;
    });
  }

  // calm: waiting at a level's start for a film, said lower and quieter (scenes.js has its place).
  setSealed(text, calm = false) {
    this.put('sealed', `${calm}|${text}`, () => {
      const el = $('sealed');
      el.textContent = text;
      el.classList.toggle('hidden', !text);
      el.classList.toggle('calm', calm);
    });
  }

  update(state, meId) {
    const me = state.players.find((p) => p.id === meId);
    if (me) {
      const hp = Math.max(0, me.hp);
      this.put('hp', hp, () => {
        $('hp-fill').style.transform = `scaleX(${hp / CONFIG.player.maxHp})`;
        $('hp-bar').classList.toggle('low', hp < 30);
      });
      this.put('bones', me.bones, () => {
        $('bones-count').textContent = String(me.bones);
      });
      const rounds = this.lastRounds ?? me.m.rounds;
      const canReload = rounds < CONFIG.harpoon.maxRounds && me.bones >= CONFIG.reload.bonesPerRound;
      this.put('reload', `${canReload}${me.reloading}`, () => {
        $('reload-key').classList.toggle('hidden', !canReload && !me.reloading);
        $('reload-key').classList.toggle('busy', me.reloading);
      });
    }

    const others = state.players.filter((p) => p.id !== meId);
    const roster = others.map((p) => `${p.id}:${p.name}:${p.slot}:${p.downed}:${p.hp}`).join('|');
    this.put('roster', roster, () => {
      $('team-list').replaceChildren(...others.map((p) => {
        const row = document.createElement('div');
        row.className = `mate s${p.slot}`;
        const who = document.createElement('div');
        who.className = 'who';
        who.textContent = p.name || 'Friend';
        if (p.downed) {
          const tag = document.createElement('span');
          tag.className = 'tag';
          tag.textContent = 'down';
          who.append(tag);
        }
        const bar = document.createElement('div');
        bar.className = p.hp < 30 ? 'bar low' : 'bar';
        const fill = document.createElement('i');
        fill.style.transform = `scaleX(${Math.max(0, p.hp) / CONFIG.player.maxHp})`;
        bar.append(fill);
        row.append(who, bar);
        return row;
      }));
    });
    this.put('alone', others.some((p) => !p.bot), (friend) => {
      $('invite').classList.toggle('hidden', friend);
    });

    const coil = state.coil;
    // The last half minute: the edges of the picture go, and a line runs down under the plates.
    this.put('storm', (coil?.alive && coil.storm) || 0, (left) => {
      $('boss-storm').classList.toggle('hidden', !left);
      $('storm-edge').style.opacity = left ? String(1 - left / CONFIG.coil.defeat.warn * 0.75) : '0';
      $('boss-storm').firstElementChild.style.transform = `scaleX(${left / CONFIG.coil.defeat.warn})`;
    });
    this.put('bossOn', Boolean(coil?.alive), (on) => $('boss').classList.toggle('hidden', !on));
    if (coil?.alive) {
      this.put('plates', coil.plates.join(','), () => {
        const box = $('boss-plates');
        if (box.childElementCount !== coil.plates.length) {
          box.innerHTML = coil.plates.map(() => '<div class="bar"><i></i></div>').join('');
        }
        coil.plates.forEach((hp, i) => {
          box.children[i].firstChild.style.transform = `scaleX(${hp / CONFIG.coil.plateHp})`;
        });
      });
    }
  }

  // items: [{kind, x, y, z, slot?, near?}]. Things off screen slide to the edge and point.
  markers(items, camera) {
    const box = $('markers');
    const W = window.innerWidth;
    const H = window.innerHeight;
    while (this.markerEls.length < items.length) {
      const el = document.createElement('div');
      el.innerHTML = '<i></i><b></b>';
      box.append(el);
      const arrow = document.createElement('u');
      arrow.className = 'arrow';
      arrow.innerHTML = ARROW;
      el.append(arrow);
      this.markerEls.push({ el, i: el.firstChild, b: el.children[1], arrow, kind: null });
    }
    this.markerEls.forEach((m, idx) => {
      const item = items[idx];
      if (!item) {
        if (m.shown !== false) {
          m.el.style.display = 'none';
          m.shown = false;
        }
        return;
      }
      const cls = `mk ${item.kind}${item.slot !== undefined ? ` s${item.slot}` : ''}`;
      if (m.kind !== cls) {
        m.kind = cls;
        m.el.className = cls;
        m.i.innerHTML = GLYPHS[item.kind];
      }
      const cam = camera.position;
      const dist = Math.hypot(item.x - cam.x, item.y - cam.y, item.z - cam.z);
      v3.set(item.x, item.y, item.z).applyMatrix4(camera.matrixWorldInverse);
      const behind = v3.z > 0;
      v3.applyMatrix4(camera.projectionMatrix);
      let nx = behind ? -v3.x : v3.x;
      let ny = behind ? -v3.y : v3.y;
      const inset = 0.86;
      const off = behind || Math.abs(nx) > inset || Math.abs(ny) > inset;
      if ((item.offOnly && !off) || (item.onOnly && off)) {
        if (m.shown !== false) {
          m.el.style.display = 'none';
          m.shown = false;
        }
        return;
      }
      if (m.shown !== true) {
        m.el.style.display = '';
        m.shown = true;
      }
      if (off) {
        if (behind && Math.abs(nx) + Math.abs(ny) < 0.1) ny = -1;
        const k = 1 / Math.max(Math.abs(nx) / inset, Math.abs(ny) / inset, 1e-3);
        nx *= k;
        ny *= k;
        // Point out from the middle of the screen, toward where it really is.
        m.arrow.style.transform = `rotate(${Math.atan2(-ny, nx).toFixed(3)}rad) translateX(17px)`;
      }
      m.el.classList.toggle('off', off);
      const sx = (nx * 0.5 + 0.5) * W;
      const sy = (-ny * 0.5 + 0.5) * H;
      m.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
      const label = (item.kind === 'lantern' || item.kind === 'hook' || item.kind === 'hookfar') && dist > 9 ? `${Math.round(dist)} m` : '';
      if (m.label !== label) {
        m.label = label;
        m.b.textContent = label;
      }
    });
  }

  minimap(o) {
    this.map.update(o);
  }

  pulse(which) {
    this.restart(which === 'bones' ? $('bones') : $('rounds'), 'pulse');
  }

  hurt() {
    this.restart($('vignette'), 'hurt');
  }

  // The win is a film first (ending.js): this only clears the way for it, and endingPage comes after.
  // A defeat goes straight to its page: a last line, then the title, the time, a way back in.
  // Only the Skip button brings any of it sooner. Keys and stray clicks do nothing.
  ending(seconds, lastLine = '', { defeat = false } = {}) {
    if (this.endingShown) return;
    this.endingShown = true;
    document.body.classList.add('ended');
    document.body.classList.remove('moment');
    this.clearLine();
    // Winning goes straight on to the last move of the game, so it gets only a quick wash of ink
    // over the cut, and doesn't hide the pan. See ending.js.
    const veil = $('veil');
    veil.classList.remove('wipe', 'pull');
    this.restart(veil, defeat ? 'fall' : 'wipe');
    const m = Math.floor(seconds / 60);
    const s = String(seconds % 60).padStart(2, '0');
    $('ending-time').textContent = `${m}:${s}`;
    const end = $('ending');
    $('ending-line').textContent = lastLine;
    end.classList.toggle('defeat', defeat);
    if (defeat) {
      // No last words over this one, so it doesn't keep you as long.
      this.endingBeats([[2000, 's'], [6400, 'r'], [7000, 't'], [8000, 'u'], [8800, 'v']]);
    }
    this.showSkip();
    document.exitPointerLock?.();
  }

  endingBeats(beats) {
    const end = $('ending');
    for (const [ms, cls] of beats) this.endingTimers.push(setTimeout(() => end.classList.add(cls), ms));
    // By the time the way back in is up, there's nothing left to skip.
    this.endingTimers.push(setTimeout(() => this.hideSkip(), beats[beats.length - 1][0]));
  }

  // After the last film: a hard cut to paper. The title, the time and the way back in come up on it.
  endingPage(hurried = false) {
    const end = $('ending');
    this.hideSkip();
    end.classList.add('paper');
    if (hurried) end.classList.add('t', 'u', 'v', 'hurried');
    else this.endingBeats([[500, 't'], [2700, 'u'], [4300, 'v']]);
  }

  // Play again starts the room over for everyone in it, so it can't come up while your partner might
  // still be in the film: story.js says until when. Everything else on the page is up.
  holdAgain(seconds) {
    const end = $('ending');
    if (!this.heldNote) {
      this.heldNote = document.createElement('span');
      this.heldNote.id = 'ending-held';
      $('ending-actions').append(this.heldNote);
    }
    end.classList.add('held');
    $('again').disabled = true;
    this.heldNote.textContent = `Your partner may still be watching. ${Math.max(1, Math.ceil(seconds))}`;
  }

  releaseAgain() {
    $('ending').classList.remove('held');
    $('again').disabled = false;
    this.heldNote?.remove();
    this.heldNote = null;
  }

  // The one way to bring the end on sooner, on either screen. tabindex -1: a key can't press it.
  showSkip() {
    if (!this.skipButton) {
      const style = document.createElement('style');
      style.textContent = `
        #ending-skip { position: absolute; right: 3.2vw; top: 8.5vh; z-index: 2; pointer-events: auto; min-width: 104px; padding: 7px 26px 8px; font-size: 18px; letter-spacing: 0.04em; opacity: 0; transition: opacity 900ms, color 90ms; }
        #ending-skip.in { opacity: 1; transition-duration: 260ms, 90ms; }
        #ending-skip.in.idle:not(:hover) { opacity: 0.07; transition-duration: 1400ms, 90ms; }
        body.ended #line span { text-wrap: balance; }
        body.ended #line[data-who="rook"].on, body.ended #line[data-who="kite"].on { top: 11vh; left: 2.6vw; transform: none; max-width: 36vw; }
        #ending.held #again { opacity: 0; pointer-events: none; }
        #ending-actions { position: relative; }
        #ending-held { position: absolute; left: 0; top: 50%; transform: translateY(-50%); white-space: nowrap; font-size: 19px; color: var(--ink); }
        #ending.paper::before { content: ''; position: fixed; inset: 0; background: linear-gradient(rgba(239, 231, 211, 0.86), rgba(239, 231, 211, 0.86)), var(--paper) url('/ui/dry.webp') 0 0 / 256px 128px; }
        #ending.paper .wordmark::before { content: ''; position: absolute; inset: -0.28em -0.8em -0.3em -0.5em; background: var(--brush) center / 100% 100% no-repeat; }
      `;
      document.head.append(style);
      const b = document.createElement('button');
      b.id = 'ending-skip';
      b.className = 'paper-button';
      b.type = 'button';
      b.tabIndex = -1;
      b.textContent = 'Skip';
      b.onclick = () => {
        if (this.onSkip) this.onSkip();
        else this.endingPageFromDefeat();
      };
      this.skipButton = b;
    }
    $('ending').append(this.skipButton);
    this.skipButton.classList.remove('in', 'idle');
    this.endingTimers.push(setTimeout(() => this.skipButton.classList.add('in'), 500));
    // It's there the moment the mouse moves, and it leaves the picture alone when nobody is reaching
    // for it, so the plaque isn't sitting in the middle of the silence.
    const wake = () => {
      const b = this.skipButton;
      b.classList.remove('idle');
      clearTimeout(this.skipIdle);
      this.skipIdle = setTimeout(() => b.classList.add('idle'), SKIP_IDLE);
    };
    this.skipWake = wake;
    window.addEventListener('mousemove', wake, { passive: true });
    wake();
  }

  hideSkip() {
    this.skipButton?.remove();
    clearTimeout(this.skipIdle);
    if (this.skipWake) window.removeEventListener('mousemove', this.skipWake);
    this.skipWake = null;
  }

  // Skip, on a defeat's page: all of it at once.
  endingPageFromDefeat() {
    this.endingTimers.forEach(clearTimeout);
    this.hideSkip();
    $('ending').classList.add('r', 't', 'u', 'v', 'hurried');
  }

  // What the climb came to, in the server's words. Both players get the same numbers.
  endingStats(s) {
    $('ending-rank').textContent = s.rank;
    const rows = [
      ['Falls', s.falls],
      ['Downs', s.downs],
      [s.kite ? 'Kite saved you' : 'Saves for each other', s.saves],
      ['Kills', s.kills],
      ['Struck together', s.combos ?? 0],
      ['Pulled up', s.pulls ?? 0],
      s.total ? ['Plates broken', `${s.plates} of ${s.total}`] : ['Biggest hit', s.biggest],
    ];
    $('ending-numbers').replaceChildren(...rows.map(([label, value]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = String(value);
      row.append(dt, dd);
      return row;
    }));
    $('ending-stats').classList.remove('hidden');
  }

  resetEnding() {
    $('ending-stats').classList.add('hidden');
    this.endingShown = false;
    this.endingTimers.forEach(clearTimeout);
    this.endingTimers = [];
    this.hideSkip();
    this.releaseAgain();
    document.body.classList.remove('ended');
    $('ending').classList.remove('s', 'r', 't', 'u', 'v', 'hurried', 'defeat', 'paper');
    $('veil').classList.remove('fall', 'wipe');
    // Coming back from display: none would replay whatever was last on screen.
    $('flash').classList.remove('show');
    $('zone-card').classList.remove('show');
  }

  // A quick wash of ink over a cut in where you are.
  wipe(cls = 'wipe') {
    const v = $('veil');
    v.classList.remove('wipe', 'pull');
    this.restart(v, cls);
  }

  restart(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }
}
