// What the moves that take both of you look like, on both screens. No rules live here:
// the server decides, and sends an event for each of them. Hook a voice or a sound on those.
import { CONFIG } from '/shared/config.js';
// Each move's own effects.
import { StrikeFx } from './coop-strike.js';
import { PullFx } from './coop-pull.js';

export const CYAN = 0x3ff2ff;
export const ORANGE = 0xff9a50;

const STAMP_W = 540;
const STAMP_H = 262;

const CSS = `
#coop-layer { position: fixed; inset: 0; overflow: hidden; pointer-events: none; z-index: 6; }
body:not(.playing) #coop-layer, body.ended #coop-layer { display: none; }
.coop-mark { position: absolute; left: 0; top: 0; will-change: transform, opacity; }
.coop-mark b { position: absolute; left: 0; top: 0; white-space: nowrap; font-family: 'Zen Kaku', sans-serif; font-weight: 700; font-style: italic; color: #fff4e0; }
.coop-stamp canvas { position: absolute; left: 0; top: 0; width: ${STAMP_W}px; height: ${STAMP_H}px; transform: translate(-50%, -50%) rotate(-5deg); }
.coop-tag b { transform: translate(-50%, -100%) skewX(-10deg); padding: 5px 20px 6px; font-size: 19px; letter-spacing: 0.05em; background: center / 100% 100% no-repeat var(--coop-tag-art); text-shadow: 0 1px 0 #07060c; }
`;

const easeOut = (k) => 1 - (1 - k) * (1 - k);
const BRUSH_CYAN = '#3ff2ff';
const BRUSH_ORANGE = '#ff9a50';
const BRUSH_INK = '#0a0812';
const BRUSH_CREAM = '#fff0d8';

// Capitals as a calligrapher's strokes: each letter a list of paths in a box 1 wide, 1 tall, y down.
const LETTERS = {
  A: [[[0, 1], [0.5, 0], [1, 1]], [[0.18, 0.66], [0.82, 0.66]]],
  B: [[[0.08, 0], [0.08, 1]], [[0.08, 0], [0.72, 0.03], [0.82, 0.25], [0.62, 0.47], [0.08, 0.5]], [[0.08, 0.5], [0.78, 0.52], [0.92, 0.76], [0.7, 0.98], [0.08, 1]]],
  C: [[[0.92, 0.14], [0.6, 0], [0.2, 0.1], [0.04, 0.5], [0.2, 0.9], [0.6, 1], [0.92, 0.86]]],
  D: [[[0.08, 0], [0.08, 1]], [[0.08, 0], [0.62, 0.04], [0.94, 0.5], [0.62, 0.96], [0.08, 1]]],
  E: [[[0.86, 0], [0.08, 0], [0.08, 1], [0.9, 1]], [[0.08, 0.48], [0.72, 0.48]]],
  F: [[[0.88, 0], [0.08, 0], [0.08, 1]], [[0.08, 0.48], [0.7, 0.48]]],
  G: [[[0.92, 0.14], [0.6, 0], [0.2, 0.1], [0.04, 0.5], [0.2, 0.9], [0.6, 1], [0.92, 0.84], [0.92, 0.54], [0.54, 0.54]]],
  H: [[[0.08, 0], [0.08, 1]], [[0.92, 0], [0.92, 1]], [[0.08, 0.5], [0.92, 0.5]]],
  I: [[[0.5, 0], [0.5, 1]]],
  J: [[[0.76, 0], [0.76, 0.72], [0.56, 1], [0.24, 0.94], [0.1, 0.72]]],
  K: [[[0.08, 0], [0.08, 1]], [[0.9, 0], [0.08, 0.56]], [[0.34, 0.4], [0.94, 1]]],
  L: [[[0.1, 0], [0.1, 1], [0.88, 1]]],
  M: [[[0.02, 1], [0.14, 0], [0.5, 0.72], [0.86, 0], [0.98, 1]]],
  N: [[[0.08, 1], [0.08, 0], [0.92, 1], [0.92, 0]]],
  O: [[[0.5, 0], [0.14, 0.14], [0.02, 0.5], [0.14, 0.86], [0.5, 1], [0.86, 0.86], [0.98, 0.5], [0.86, 0.14], [0.5, 0], [0.3, 0.04]]],
  P: [[[0.08, 0], [0.08, 1]], [[0.08, 0], [0.76, 0.03], [0.88, 0.28], [0.7, 0.54], [0.08, 0.57]]],
  Q: [[[0.5, 0], [0.14, 0.14], [0.02, 0.5], [0.14, 0.86], [0.5, 1], [0.86, 0.86], [0.98, 0.5], [0.86, 0.14], [0.5, 0], [0.3, 0.04]], [[0.6, 0.66], [1, 1.04]]],
  R: [[[0.08, 0], [0.08, 1]], [[0.08, 0], [0.74, 0.03], [0.88, 0.26], [0.68, 0.5], [0.08, 0.54]], [[0.42, 0.52], [0.94, 1]]],
  S: [[[0.88, 0.12], [0.52, 0], [0.14, 0.12], [0.2, 0.38], [0.8, 0.6], [0.88, 0.86], [0.5, 1], [0.1, 0.88]]],
  T: [[[0.02, 0], [0.98, 0]], [[0.5, 0], [0.5, 1]]],
  U: [[[0.08, 0], [0.08, 0.68], [0.28, 0.98], [0.72, 0.98], [0.92, 0.68], [0.92, 0]]],
  V: [[[0, 0], [0.5, 1], [1, 0]]],
  W: [[[0, 0], [0.24, 1], [0.5, 0.3], [0.76, 1], [1, 0]]],
  X: [[[0.04, 0], [0.96, 1]], [[0.96, 0], [0.04, 1]]],
  Y: [[[0.02, 0], [0.5, 0.52], [0.98, 0]], [[0.5, 0.52], [0.5, 1]]],
  Z: [[[0.06, 0], [0.94, 0], [0.06, 1], [0.94, 1]]],
};

// Rounds a path's corners and walks along it in small steps.
function brushPath(points, step) {
  let pts = points;
  for (let r = 0; r < 2 && pts.length > 2; r++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      next.push([a[0] * 0.72 + b[0] * 0.28, a[1] * 0.72 + b[1] * 0.28], [a[0] * 0.28 + b[0] * 0.72, a[1] * 0.28 + b[1] * 0.72]);
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    const nx = -(b[1] - a[1]);
    const ny = b[0] - a[0];
    const l = Math.hypot(nx, ny) || 1;
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, nx / l, ny / l]);
  }
  const last = out[out.length - 1];
  out.push([pts[pts.length - 1][0], pts[pts.length - 1][1], last[2], last[3]]);
  return out;
}

// One stroke of a real brush: its hairs run side by side, each with its own load, and give out
// one by one toward the end of the stroke.
function brushStroke(x, points, width, color, hairs, rnd, dry = 0.3) {
  const path = brushPath(points, 5);
  x.strokeStyle = color;
  x.lineCap = 'round';
  const pts = path.length;
  for (let h = 0; h < hairs; h++) {
    const off = (((h + 0.5) / hairs) * 2 - 1 + (rnd() - 0.5) * 0.14) * width * 0.5;
    const end = Math.max(2, Math.floor(pts * (1 - dry * rnd() * rnd())));
    const start = Math.floor(rnd() * rnd() * Math.min(3, pts * 0.08));
    const wander = (rnd() - 0.5) * 2.4;
    x.lineWidth = (width / hairs) * (1.25 + rnd() * 1.2);
    x.globalAlpha = 0.72 + rnd() * 0.28;
    x.beginPath();
    for (let i = start; i < end; i++) {
      const [px, py, nx, ny] = path[i];
      const w = off + wander * Math.sin(i * 0.2 + h);
      if (i === start) x.moveTo(px + nx * w, py + ny * w);
      else x.lineTo(px + nx * w, py + ny * w);
    }
    x.stroke();
  }
  x.globalAlpha = 1;
}

// A word slammed on the screen, as if with one loaded brush: an ink blast flung out behind it,
// cyan and orange through that, the letters on top, each with its color showing at its edges.
// Drawn once at load into a canvas, because that's what's cheap to throw around in a fight.
function paintWord(word) {
  const K = 1.6; // texels for each pixel it's shown at
  const c = document.createElement('canvas');
  c.width = STAMP_W * K;
  c.height = STAMP_H * K;
  const x = c.getContext('2d');
  x.scale(K, K);
  let seed = 7;
  for (const ch of word) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const cx = STAMP_W / 2;
  const cy = STAMP_H / 2;
  const count = [...word].reduce((n, ch) => n + (ch === ' ' ? 0.55 : ch === 'I' ? 0.5 : 1), 0);
  const H = Math.min(66, ((STAMP_W * 0.76) / count) * 1.22);
  const W = H * 0.68;
  const gap = H * 0.15;
  const skew = -0.17;
  // A T's arms leave room under them, so its neighbours close up.
  const span = (ch) => (ch === ' ' ? W * 0.55 : ch === 'I' ? W * 0.32 : ch === 'T' ? W * 0.86 : W);
  const total = [...word].reduce((n, ch) => n + span(ch) + gap, -gap);
  // The blast. A wide ellipse of spokes, ink under color, then a mass of ink for the word to sit on.
  const ry = H * 1.15;
  const rx = total * 0.56 + H * 0.3;
  const spokes = (n, inner, outer, width, color, hairs) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.3;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const reach = outer * (0.62 + rnd() * 0.5);
      brushStroke(x, [[cx + ca * rx * inner, cy + sa * ry * inner], [cx + ca * rx * reach, cy + sa * ry * reach]], width * (0.7 + rnd() * 0.6), color, hairs, rnd, 0.5);
    }
  };
  spokes(30, 0.34, 1.72, H * 0.3, BRUSH_INK, 7);
  for (let i = 0; i < 9; i++) {
    const y = cy + ((i - 4) / 4) * H * 0.72 + (rnd() - 0.5) * 6;
    const half = (total * 0.56 + H * 0.28) * (1 - (Math.abs(i - 4) / 4) ** 2 * 0.3) * (0.9 + rnd() * 0.14);
    brushStroke(x, [[cx - half, y + (rnd() - 0.5) * 6], [cx + half, y + (rnd() - 0.5) * 6]], H * 0.34, BRUSH_INK, 8, rnd, 0.12);
  }
  spokes(13, 1.0, 1.66, H * 0.15, BRUSH_CYAN, 5);
  spokes(13, 1.0, 1.66, H * 0.15, BRUSH_ORANGE, 5);
  // The letters.
  const strokes = [];
  let at = cx - total / 2;
  for (const ch of word) {
    const shape = LETTERS[ch];
    if (shape) {
      const lean = (rnd() - 0.5) * 0.05;
      const drop = (rnd() - 0.5) * H * 0.06;
      const w = span(ch);
      for (const path of shape) {
        strokes.push(path.map(([u, v]) => {
          const px = at + u * w;
          const py = cy - H / 2 + v * H + drop;
          return [px + (py - cy) * (skew + lean), py + (px - at - w / 2) * lean];
        }));
      }
    }
    at += span(ch) + gap;
  }
  const lw = H * 0.26;
  const shift = (path, dx, dy) => path.map(([a, b]) => [a + dx, b + dy]);
  for (const p of strokes) brushStroke(x, shift(p, 0, 0), lw * 1.75, BRUSH_INK, 7, rnd, 0.04);
  for (const p of strokes) brushStroke(x, shift(p, -H * 0.055, H * 0.012), lw * 1.05, BRUSH_CYAN, 9, rnd, 0.2);
  for (const p of strokes) brushStroke(x, shift(p, H * 0.055, -H * 0.012), lw * 1.05, BRUSH_ORANGE, 9, rnd, 0.2);
  for (const p of strokes) brushStroke(x, p, lw * 0.92, BRUSH_CREAM, 12, rnd, 0.22);
  return c;
}

// The little tag over a partner: a dab of ink with a stroke of each of your colors at its ends.
function paintTag() {
  const c = document.createElement('canvas');
  c.width = 240;
  c.height = 64;
  const x = c.getContext('2d');
  let seed = 99;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 5; i++) brushStroke(x, [[10 + rnd() * 8, 10 + i * 11], [230 - rnd() * 8, 10 + i * 11 + (rnd() - 0.5) * 3]], 18, BRUSH_INK, 7, rnd, 0.06);
  brushStroke(x, [[13, 8], [11, 56]], 11, BRUSH_CYAN, 5, rnd, 0.2);
  brushStroke(x, [[227, 8], [229, 56]], 11, BRUSH_ORANGE, 5, rnd, 0.2);
  return c.toDataURL();
}

export class CoopFx {
  constructor(view) {
    this.view = view;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    // Every word is painted before the climb starts, so nothing paints in the middle of a fight.
    this.art = new Map(['TOGETHER', 'GOT YOU'].map((w) => [w, paintWord(w)]));
    this.layer = document.createElement('div');
    this.layer.id = 'coop-layer';
    this.layer.style.setProperty('--coop-tag-art', `url(${paintTag()})`);
    document.body.appendChild(this.layer);
    this.stamps = [];
    this.moves = [];
    this.moves.push(new StrikeFx(this));
    this.pull = new PullFx(this);
    this.moves.push(this.pull);
  }

  // Where a point in the world is on the screen, or null if it's behind the lens.
  screen(x, y, z) {
    const cam = this.view.camera;
    const v = (this._v ??= cam.position.clone()).set(x, y, z).project(cam);
    if (v.z >= 1) return null;
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
  }

  // A word slammed on at a place in the world. It stays where it hit on the screen.
  stamp(word, x, y, z, size = 1, life = 0.85) {
    const el = document.createElement('div');
    el.className = 'coop-mark coop-stamp';
    let art = this.art.get(word);
    if (!art) { art = paintWord(word); this.art.set(word, art); }
    // The same word twice at once needs a second copy of it.
    if (art.isConnected) {
      const copy = document.createElement('canvas');
      copy.width = art.width;
      copy.height = art.height;
      copy.getContext('2d').drawImage(art, 0, 0);
      art = copy;
    }
    el.appendChild(art);
    this.layer.appendChild(el);
    const at = this.screen(x, y, z) ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.4 };
    const m = 90;
    const sx = Math.max(m + 120, Math.min(window.innerWidth - m - 120, at.x));
    const sy = Math.max(m, Math.min(window.innerHeight - m, at.y));
    this.stamps.push({ el, sx, sy, t: 0, size, life });
  }

  mark(kind, word) {
    const el = document.createElement('div');
    el.className = `coop-mark ${kind}`;
    el.innerHTML = `<b>${word}</b>`;
    this.layer.appendChild(el);
    return el;
  }

  // Keeps a small tag over a point in the world. Hides it when the point is off screen.
  place(el, x, y, z) {
    const at = this.screen(x, y, z);
    el.style.display = at ? '' : 'none';
    if (at) el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    return Boolean(at);
  }

  onEvent(ev) {
    for (const m of this.moves) m.onEvent(ev);
  }

  update(real) {
    for (const s of [...this.stamps]) {
      s.t += real;
      if (s.t >= s.life) {
        s.el.remove();
        this.stamps = this.stamps.filter((o) => o !== s);
        continue;
      }
      // Slammed on in two frames, a small recoil, then gone quickly.
      const inK = Math.min(1, s.t / 0.07);
      const scale = s.size * (1.9 - 0.9 * easeOut(inK) + 0.06 * Math.max(0, 1 - s.t / 0.5));
      const fade = Math.min(1, (s.life - s.t) / 0.16);
      s.el.style.opacity = fade;
      s.el.style.transform = `translate(${s.sx}px, ${s.sy}px) scale(${scale})`;
    }
    for (const m of this.moves) m.update(real);
  }
}

export const COOP = CONFIG.coop;
