// The one rule for anything that plays at you, the opening or a scene between levels. A Skip button shows, and clicking it
// is the only thing that skips. While it's up no game key and no stray click reaches the game.
//
// The pointer stays locked, because asking for the lock back afterwards can fail, most of all in
// Firefox. So the mouse moves a drawn cursor here instead of the view, and a click is tested
// against the button by hand. If the lock is lost (Esc, alt-tab) the real cursor is out, and the
// same button takes a real click. Each client has its own: skipping is never sent anywhere.
const CSS = `
#skip-button { position: fixed; right: 3.2vw; bottom: 6vh; transform: translateY(50%); z-index: 40; min-width: 104px; padding: 7px 26px 8px; font-size: 18px; letter-spacing: 0.04em; opacity: 0; transition: opacity 260ms, color 90ms; }
#skip-button.in { opacity: 1; }
#skip-button.hot { color: #fbf6e8; }
#skip-button.hot::before { opacity: 1; }
#skip-cursor { position: fixed; left: 0; top: 0; z-index: 41; width: 26px; height: 30px; pointer-events: none; opacity: 0; transition: opacity 180ms; filter: drop-shadow(0 1px 2px rgba(14, 13, 21, 0.8)); }
#skip-cursor.on { opacity: 1; }
`;

const CURSOR = '<svg viewBox="0 0 26 30" width="26" height="30"><path d="M3 2 L3 24 L9 18.5 L13.4 27.5 L17.6 25.4 L13.2 16.6 L21.5 16.2 Z" fill="#efe7d3" stroke="#0e0d15" stroke-width="2" stroke-linejoin="round"/></svg>';
const SHOW_CURSOR_FOR = 2600; // ms after the mouse last moved
const KEEP_KEYS = new Set(['KeyM', 'Escape', 'Tab']); // the sound, and the browser's own

let styled = false;
function style() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.append(s);
}

// onSkip runs once, from a click on the button. relock is tried on any other click if the pointer
// has got away. Returns { stop(), hide(), ... }: stop() takes the button down and lets everything
// through again, and it's safe to call twice.
export function holdForSkip({ onSkip, relock = null, shown = true } = {}) {
  style();
  const button = document.createElement('button');
  button.id = 'skip-button';
  button.className = 'paper-button';
  button.type = 'button';
  button.tabIndex = -1; // a key must never press it
  button.textContent = 'Skip';
  const cursor = document.createElement('div');
  cursor.id = 'skip-cursor';
  cursor.innerHTML = CURSOR;
  document.body.append(button, cursor);
  if (shown) requestAnimationFrame(() => button.classList.add('in'));

  // It starts a short reach from the button, not on it, so nobody lands on it by accident.
  const at = { x: window.innerWidth * 0.76, y: window.innerHeight * 0.72 };
  let live = true;
  let lastMoved = -1e9;
  let hideTimer = 0;
  const locked = () => Boolean(document.pointerLockElement);
  const onButton = (x, y) => {
    const r = button.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };
  const draw = () => {
    cursor.style.transform = `translate(${at.x}px, ${at.y}px)`;
    cursor.classList.toggle('on', locked() && performance.now() - lastMoved < SHOW_CURSOR_FOR);
    button.classList.toggle('hot', locked() && onButton(at.x, at.y));
  };
  const go = () => {
    if (!live) return;
    stop();
    onSkip?.();
  };

  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || KEEP_KEYS.has(e.code) || /^F\d/.test(e.code)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
  };
  const onMove = (e) => {
    if (!locked()) return;
    e.stopPropagation(); // the view isn't listening right now: this is the cursor's
    at.x = Math.max(0, Math.min(window.innerWidth - 2, at.x + e.movementX));
    at.y = Math.max(0, Math.min(window.innerHeight - 2, at.y + e.movementY));
    lastMoved = performance.now();
    draw();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(draw, SHOW_CURSOR_FOR + 20);
  };
  const onDown = (e) => {
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    if (locked() ? onButton(at.x, at.y) : e.target === button || onButton(e.clientX, e.clientY)) go();
    else if (!locked()) relock?.();
  };
  // Only the button's own click gets through, for anything that presses it without a mouse down.
  const onClick = (e) => {
    if (e.target === button && !locked()) go();
    else { e.stopImmediatePropagation(); e.preventDefault(); }
  };
  const onMenu = (e) => e.preventDefault();
  const onLock = () => draw();

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('contextmenu', onMenu, true);
  document.addEventListener('pointerlockchange', onLock);
  draw();

  function stop() {
    if (!live) return;
    live = false;
    clearTimeout(hideTimer);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('contextmenu', onMenu, true);
    document.removeEventListener('pointerlockchange', onLock);
    button.remove();
    cursor.remove();
  }
  return {
    stop,
    button,
    get live() { return live; },
    // For the film tool, and for looking at it: where the drawn cursor is.
    showCursor(x, y) {
      at.x = x; at.y = y;
      cursor.style.transform = `translate(${x}px, ${y}px)`;
      cursor.classList.add('on');
    },
  };
}
