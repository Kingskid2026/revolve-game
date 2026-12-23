// Laptop controls: pointer-locked mouse look, WASD, Space, hold right-click or
// Shift to reel the harpoon, click or J to strike, hold Q to draw the slingshot and let go
// to fire, E to dash, R to reload, C to copy the invite. V is the cloak: tap to flick or
// deflect, hold to guard.
const MOVE = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  right: ['KeyD', 'ArrowRight'],
  left: ['KeyA', 'ArrowLeft'],
};
const GAME_KEYS = new Set([...Object.values(MOVE).flat(), 'Space', 'ShiftLeft', 'ShiftRight', 'KeyJ', 'KeyR', 'KeyQ', 'KeyE', 'KeyF', 'KeyV']);
const SENS = 0.0023;
const PITCH_LIMIT = 1.35;

export class Input {
  constructor(surface) {
    this.surface = surface;
    this.enabled = false;
    this.held = new Set();
    this.mouseHook = false;
    this.pending = new Set();
    this.yaw = Math.PI;
    this.pitch = 0.18;
    this.looked = false; // has the player moved the mouse in this climb?
    this.onCopy = null;
    this.ctrlHook = false;
    this.hookArmed = false;
    this.hookWasDown = false;

    window.addEventListener('keydown', (e) => {
      if (!this.enabled || e.target instanceof HTMLInputElement) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!e.repeat && e.code === 'KeyC') this.onCopy?.();
      // Behind the "click to play" screen, the keyboard does nothing to the game.
      if (!this.locked && !window.__noLock) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      this.held.add(e.code);
      if (!e.repeat && e.code === 'KeyJ') this.pending.add('attack');
      if (!e.repeat && e.code === 'KeyR') this.pending.add('reload');
      if (!e.repeat && e.code === 'KeyQ') this.pending.add('shot');
      if (!e.repeat && e.code === 'KeyE') this.pending.add('dodge');
      if (!e.repeat && e.code === 'KeyF') this.pending.add('rescue');
      if (!e.repeat && e.code === 'KeyV') this.pending.add('block');
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.release());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      if (e.movementX || e.movementY) this.looked = true;
      this.yaw -= e.movementX * SENS;
      this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + e.movementY * SENS));
    });
    surface.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      if (!this.locked && !window.__noLock) {
        this.lock();
        return;
      }
      // Control-click is how a Mac trackpad says right-click.
      if (e.button === 2 || (e.button === 0 && e.ctrlKey)) {
        this.mouseHook = true;
        this.ctrlHook = e.button === 0;
      } else if (e.button === 0) this.pending.add('attack');
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2 || (e.button === 0 && this.ctrlHook)) {
        this.mouseHook = false;
        this.ctrlHook = false;
      }
    });
    // Losing the lock (Esc, alt-tab) must not leave a key or the harpoon stuck down.
    document.addEventListener('pointerlockchange', () => {
      if (!this.locked) this.release();
    });
    window.addEventListener('contextmenu', (e) => {
      if (this.enabled) e.preventDefault();
    });
  }

  get locked() {
    return document.pointerLockElement === this.surface;
  }

  release() {
    this.held.clear();
    this.mouseHook = false;
    this.ctrlHook = false;
  }

  // Browsers refuse a new lock for about a second after Esc. The click that asked
  // still counts as the user's gesture for a while, so keep trying until it lands.
  lock() {
    clearTimeout(this.retry);
    const started = performance.now();
    const attempt = () => {
      if (this.locked) return;
      let p;
      try {
        p = this.surface.requestPointerLock?.();
      } catch {
        p = null;
      }
      const again = () => {
        if (!this.locked && performance.now() - started < 2200) this.retry = setTimeout(attempt, 180);
      };
      if (p?.then) p.catch(again);
      else this.retry = setTimeout(() => { if (!this.locked) again(); }, 180);
    };
    attempt();
  }

  // Is the harpoon button down, and may it fire this step? Pressing while aimed at
  // nothing doesn't waste the press: it waits, and fires once the aim finds something.
  // After it has fired, the button is passed through as it is.
  harpoon(raw, hooked, canStick) {
    const pressed = raw && !this.hookWasDown;
    this.hookWasDown = raw;
    if (!raw) {
      this.hookArmed = false;
      return false;
    }
    if (pressed) this.hookArmed = true;
    if (hooked) this.hookArmed = false;
    return !this.hookArmed || canStick;
  }

  sample() {
    const held = (codes) => codes.some((c) => this.held.has(c));
    const acts = [...this.pending];
    this.pending.clear();
    return {
      mx: (held(MOVE.forward) ? 1 : 0) - (held(MOVE.back) ? 1 : 0),
      mz: (held(MOVE.right) ? 1 : 0) - (held(MOVE.left) ? 1 : 0),
      jump: this.held.has('Space'),
      hook: this.mouseHook || this.held.has('ShiftLeft') || this.held.has('ShiftRight'),
      guard: this.held.has('KeyV'),
      sling: this.held.has('KeyQ'), // a press shorter than a step still arrives, as the 'shot' act
      act: acts,
    };
  }
}
