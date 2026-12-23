// A small map: the tower from above on the left, a height bar on the right. Every lantern is
// a marker (reached ones filled, the next one glowing), you are cyan, your partner orange.
// Drawn about ten times a second onto one small canvas. The chart itself is sketched once, in
// brushed paper-white on the panel's ink; only what moves is drawn after that.
import { LEVEL, TIERS, TIER_H, tierHalf } from '/shared/level.js';

const W = 176;
const H = 140;
const TOP = { cx: 70, cy: 66, r: 60, world: 62 }; // top-down circle: world units out to the edge
const BAR = { x: 150, y: 12, h: 104 };
const TOP_Y = (TIERS - 1) * TIER_H + 6;
const CYAN = '#3ff2ff';
const ORANGE = '#ff9a50';
const LANTERN = '#ffb45c';
const PAPER = '#efe7d3';
const INK = '#0e0d15';

// A line a hand drew: never quite straight, and it goes round twice where it matters.
function sketchPath(g, points, wobble, r, closed = false) {
  g.beginPath();
  const n = points.length;
  const at = (i) => points[i % n];
  const j = () => (r() - 0.5) * wobble;
  g.moveTo(at(0)[0] + j(), at(0)[1] + j());
  const last = closed ? n : n - 1;
  for (let i = 1; i <= last; i++) {
    const [ax, ay] = at(i - 1);
    const [bx, by] = at(i);
    const mx = (ax + bx) / 2 + j() * 1.4;
    const my = (ay + by) / 2 + j() * 1.4;
    g.quadraticCurveTo(mx, my, bx + j(), by + j());
  }
  g.stroke();
}

export class Minimap {
  constructor(box) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.c = document.createElement('canvas');
    this.c.width = W * dpr;
    this.c.height = H * dpr;
    this.c.style.width = `${W}px`;
    this.c.style.height = `${H}px`;
    box.append(this.c);
    this.g = this.c.getContext('2d');
    this.g.scale(dpr, dpr);
    this.t = 0;
    this.chart = this.sketch(dpr);
  }

  // Everything that doesn't move, once.
  sketch(dpr) {
    const c = document.createElement('canvas');
    c.width = W * dpr;
    c.height = H * dpr;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    let seed = 31;
    const r = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    // The street's reach: a dry ring, twice round and not closing on itself.
    for (const [alpha, width, turn] of [[0.42, 1.5, 0.2], [0.2, 2.6, 2.1]]) {
      const ring = [];
      for (let i = 0; i <= 40; i++) {
        const a = turn + (i / 40) * Math.PI * 1.94;
        ring.push([TOP.cx + Math.cos(a) * TOP.r, TOP.cy + Math.sin(a) * TOP.r]);
      }
      g.strokeStyle = `rgba(239,231,211,${alpha})`;
      g.lineWidth = width;
      sketchPath(g, ring, 0.9, r);
    }
    // The spire's base and top.
    for (const [i, alpha, width] of [[0, 0.72, 1.7], [TIERS - 1, 0.86, 1.5]]) {
      const h = tierHalf(i);
      const [x0, y0] = this.px(-h, -h);
      const [x1, y1] = this.px(h, h);
      g.strokeStyle = `rgba(239,231,211,${alpha})`;
      g.lineWidth = width;
      sketchPath(g, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], 1, r, true);
    }
    // The decks: a few strokes of the brush laid across, each one the deck's width.
    for (const d of LEVEL.decks) {
      const [x, y] = this.px(d.x, d.z);
      const s = Math.max(3, (d.half / TOP.world) * TOP.r * 2);
      const rows = Math.max(2, Math.round(s / 2.6));
      g.strokeStyle = `rgba(239,231,211,${0.44 + r() * 0.2})`;
      g.lineWidth = 1.7;
      for (let i = 0; i < rows; i++) {
        const ly = y - s / 2 + ((i + 0.5) / rows) * s;
        sketchPath(g, [[x - s / 2, ly], [x + s / 2, ly - s * 0.08]], 0.8, r);
      }
    }
    // The height bar: one stroke down, thick where it starts.
    g.fillStyle = 'rgba(239,231,211,0.62)';
    g.beginPath();
    g.moveTo(BAR.x - 1.5, BAR.y - 1);
    g.quadraticCurveTo(BAR.x - 0.6, BAR.y + BAR.h * 0.5, BAR.x - 0.7, BAR.y + BAR.h + 1);
    g.lineTo(BAR.x + 0.7, BAR.y + BAR.h + 1);
    g.quadraticCurveTo(BAR.x + 1.2, BAR.y + BAR.h * 0.5, BAR.x + 1.5, BAR.y - 1);
    g.closePath();
    g.fill();
    // And where each level changes hands.
    g.strokeStyle = 'rgba(239,231,211,0.5)';
    g.lineWidth = 1.2;
    for (const y of [52, 104]) {
      const by = this.py(y);
      sketchPath(g, [[BAR.x - 4, by + 0.4], [BAR.x + 4, by - 0.4]], 0.5, r);
    }
    return c;
  }

  px(x, z) {
    return [TOP.cx + (x / TOP.world) * TOP.r, TOP.cy + (z / TOP.world) * TOP.r];
  }

  py(y) {
    return BAR.y + BAR.h - Math.max(0, Math.min(1, y / TOP_Y)) * BAR.h;
  }

  update({ pos, mate, mateSlot, mateDown, section, reached, hooks, slot }) {
    const g = this.g;
    const now = performance.now() / 1000;
    const pulse = 0.5 + 0.5 * Math.sin(now * 5);
    g.clearRect(0, 0, W, H);
    const me = slot ? ORANGE : CYAN;
    const you = slot ? CYAN : ORANGE;

    // Top-down: the street's reach, the spire's base and top, the satellite pagodas; the height bar.
    g.drawImage(this.chart, 0, 0, W, H);

    // The lanterns, on both views.
    LEVEL.sections.forEach((s, i) => {
      const [x, y] = this.px(s.lantern.x, s.lantern.z);
      const by = this.py(s.lantern.y);
      const next = i === section && !reached;
      const done = i < section || (i === section && reached);
      this.lantern(x, y, next, done, pulse, 5);
      this.lantern(BAR.x, by, next, done, pulse, 5);
      if (next) {
        g.strokeStyle = 'rgba(255,180,92,0.5)';
        g.setLineDash([2, 3]);
        g.beginPath();
        g.moveTo(BAR.x - 8, by);
        g.lineTo(BAR.x - 64, by);
        g.stroke();
        g.setLineDash([]);
      }
    });

    // The next hook points on the way, small cyan diamonds.
    g.fillStyle = CYAN;
    g.strokeStyle = INK;
    hooks.forEach((h, i) => {
      const [x, y] = this.px(h.x, h.z);
      this.diamond(x, y, i ? 3 : 4 + pulse, CYAN, true);
    });

    g.lineWidth = 1;
    g.fillStyle = PAPER;
    g.font = "700 11px 'Zen Kaku', system-ui, sans-serif";
    g.textAlign = 'right';
    g.fillText(`${Math.round(Math.max(0, pos.y))} m up`, W - 4, H - 3);
    g.textAlign = 'left';

    // People: partner first, so you sit on top.
    if (mate) {
      const [x, y] = this.px(mate.x, mate.z);
      this.dot(x, y, you, mateDown ? 0.45 : 1);
      this.dot(BAR.x + 7, this.py(mate.y), you, mateDown ? 0.45 : 1, 3);
    }
    const [mx, my] = this.px(pos.x, pos.z);
    this.dot(mx, my, me, 1);
    this.dot(BAR.x - 7, this.py(pos.y), me, 1, 3);
  }

  lantern(x, y, next, done, pulse, r) {
    const g = this.g;
    if (next) {
      g.fillStyle = `rgba(255,180,92,${0.18 + pulse * 0.25})`;
      g.beginPath();
      g.arc(x, y, r + 4 + pulse * 3, 0, Math.PI * 2);
      g.fill();
    }
    this.diamond(x, y, next ? r + 1.5 : r, done || next ? LANTERN : null, false);
  }

  diamond(x, y, r, fill, cyan) {
    const g = this.g;
    g.beginPath();
    g.moveTo(x, y - r);
    g.lineTo(x + r, y);
    g.lineTo(x, y + r);
    g.lineTo(x - r, y);
    g.closePath();
    if (fill) {
      g.fillStyle = fill;
      g.fill();
    }
    g.lineWidth = 1.5;
    g.strokeStyle = fill ? INK : LANTERN;
    if (!fill) {
      g.fillStyle = INK;
      g.fill();
    }
    g.stroke();
    if (!fill) {
      g.strokeStyle = LANTERN;
      g.stroke();
    }
    g.lineWidth = 1;
  }

  dot(x, y, color, alpha, r = 4) {
    const g = this.g;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.strokeStyle = INK;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
    g.fill();
    g.lineWidth = 1;
    g.globalAlpha = 1;
  }
}
