// The dressing of the whole climb: what makes every wall, deck, stair and railing feel
// lived in, the way the first square does. Nothing here collides. It only draws, in layers
// that switch off by camera height, so only the part of the city you're near costs anything.
// Everything hugs a wall, sits at a deck's rim, or hangs overhead, clear of the player's path.
import * as THREE from 'three';

let seed = 40417;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const rr = (a, b) => a + (b - a) * rnd();
const pick = (a) => a[Math.floor(rnd() * a.length)];

// One character per floor of the spire, bottom to top.
const THEMES = [
  { name: 'street', lower: ['shop', 'pipes', 'door', 'notice', 'shop'], upper: ['window', 'vent', 'blade'], hue: 0xffa040, wall: 0x3a2a28, cloth: 0x28504e, neon: [0x2bf5ff, 0xff2bb0] },
  { name: 'pipe row', lower: ['pipes', 'vent', 'pipes', 'shrine', 'door'], upper: ['pipes', 'blade', 'window', 'vent'], hue: 0x48e0f0, wall: 0x2a3a48, cloth: 0x1e4a58, neon: [0x2bf5ff, 0xff2bb0], lanterns: 0xffa848, lanternEvery: 0, mains: true, paper: 0x62b8a0 },
  { name: 'lodging row', lower: ['screen', 'door', 'notice', 'screen', 'shop'], upper: ['window', 'window', 'scroll', 'laundry'], hue: 0xffb060, wall: 0x4a3238, cloth: 0x5a2e44, neon: [0xff2bb0, 0xffb24a], laundry: true, lanterns: 0xffa040, lanternEvery: 3, moreLaundry: 6 },
  { name: 'temple quarter', lower: ['ofuda', 'shrine', 'ofuda', 'votive', 'scroll'], upper: ['scroll', 'moon', 'ofuda'], hue: 0xff6a38, wall: 0x6a1a12, cloth: 0x7a2016, neon: [0xff4030, 0xffb24a], rope: true, lanterns: 0xff5a30 },
  { name: 'lantern steps', lower: ['votive', 'notice', 'votive', 'shelf', 'door'], upper: ['votive', 'window', 'scroll'], hue: 0xffa040, wall: 0x54302a, cloth: 0x6a3a30, neon: [0xffb24a, 0xff2bb0], lanterns: 0xe04a20, dense: true },
  { name: 'market gallery', lower: ['shelf', 'shop', 'shelf', 'shop', 'notice'], upper: ['window', 'laundry', 'scroll'], hue: 0xffa850, wall: 0x4a3a30, cloth: 0x6a3a30, neon: [0x2bf5ff, 0xffb24a], market: true, lanterns: 0xffa040 },
  { name: 'paper row', lower: ['screen', 'moon', 'screen', 'scroll', 'notice'], upper: ['moon', 'window', 'scroll'], hue: 0xffd090, wall: 0x5a4438, cloth: 0xd8a8a0, neon: [0xff2bb0, 0x2bf5ff], lanterns: 0xffd0a0 },
  { name: 'cable yard', lower: ['pipes', 'shrine', 'vent', 'pipes', 'door'], upper: ['pipes', 'blade', 'vent'], hue: 0x60e8e0, wall: 0x303840, cloth: 0x28504e, neon: [0x2bf5ff, 0xff2bb0], lanterns: 0xffa040 },
  { name: 'high temple', lower: ['ofuda', 'scroll', 'moon', 'votive'], upper: ['scroll', 'moon'], hue: 0xfff0d0, wall: 0x7a6a5c, cloth: 0xc8b8a0, neon: [0xffb24a, 0xffe0b0], rope: true, lanterns: 0xfff0c8 },
];

// The lone lamps of the back streets: which pole of the ring round the spire, what color, how big.
const BACK_LAMPS = [[5, 0xffb24a, 0.8], [7, 0xff4fa0, 0.6], [9, 0x38e0e8, 0.8], [11, 0xffb24a, 0.9], [13, 0xff4fa0, 0.7]];

export function dressCity(level, kit, steamAt) {
  const { Batch, sideFrame, C, scale3, mix3, PAL, NEON, NOREN, STRIPES, BOARDS, SKIN, chochin, glyph, blade, cable, banner, toro, torii, tierHalf, bodyHalf, ROOF, litBays, loneLamp } = kit;
  // What's left out still draws its random numbers here, so nothing else in the city moves.
  const NOWHERE = new Batch(true);
  const GLOSS = 7;
  const layer = (name, lo, hi) => ({ name, lo, hi, solid: new Batch(), props: new Batch(), glow: new Batch(true), swing: new Batch(true) });
  const layers = {
    low: layer('tiers 0-2', -20, 66),
    mid: layer('tiers 3-4', 12, 92),
    cross: layer('tiers 5-7 and decks', 30, 114),
    high: layer('tier 8 and deck D', 62, 128),
    city: layer('towers and shafts', -20, 110),
  };

  // Lanterns, checkpoints and caches stay in the open: no prop near them.
  const keepClear = [];
  for (const s of level.sections) {
    keepClear.push(s.lantern);
    for (const c of s.caches) keepClear.push(c);
  }
  for (const r of level.route) if (r.stand) keepClear.push(r.stand);
  const clear = (x, y, z, r = 2.6) => !keepClear.some((p) => Math.abs(p.y - y) < 5 && Math.hypot(p.x - x, p.z - z) < r);

  const INK = PAL.ink;
  const TIMBER = PAL.timber;
  const TLIT = PAL.timberLit;
  const lacquer = (hex, k = 1) => C(hex, k);

  const makeFrame = (cx, cz, hx, hz, s) => {
    const f = sideFrame(s, hx, hz);
    const at = (al, y, out) => [cx + f.ux * al + f.nx * (f.D + out), y, cz + f.uz * al + f.nz * (f.D + out)];
    const u = [f.ux, 0, f.uz];
    return {
      ...f, at, u,
      box(b, al, y, out, w, h, d, c0, c1 = c0) {
        const p = at(al, y, out);
        b.box(p[0], y, p[2], f.ux ? w : d, h, f.uz ? w : d, c0, c1);
      },
      panel(b, al0, y0, out, w, h, c0, c1 = c0) {
        b.panel(at(al0, y0, out), u, w, h, c0, c1);
      },
    };
  };

  // A figure behind paper, head and shoulders, moving a little.
  const silhouette = (S, f, al, y, out, sc = 1) => {
    const c = C(0x1a0a08);
    S.swing.sway(y + 6, 0.012, rnd() * 6.28);
    const p = (a, h) => f.at(al + a * sc, y + h * sc, out);
    S.swing.quad(p(-0.42, 0), p(0.42, 0), p(0.3, 1.2), p(-0.3, 1.2), c);
    S.swing.quad(p(-0.3, 1.2), p(0.3, 1.2), p(0.1, 1.42), p(-0.1, 1.42), c);
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * 6.283;
      const a1 = ((i + 1) / n) * 6.283;
      S.swing.tri(p(0, 1.62), p(Math.sin(a0) * 0.2, 1.62 + Math.cos(a0) * 0.22), p(Math.sin(a1) * 0.2, 1.62 + Math.cos(a1) * 0.22), c);
    }
    S.swing.still();
  };

  // A lit paper opening with a lattice over it.
  let paperOf = null; // a floor's own paper, if it isn't the usual warm
  const paperPane = (S, f, al, y, w, h, warm, { figure = false, ribsX = 3, ribsY = 3, out = 0.06 } = {}) => {
    const c0 = C(paperOf ?? warm, rr(0.7, 1.1));
    S.glow.skin = SKIN.PAPER;
    f.panel(S.glow, al - w / 2, y, out, w, h, c0, scale3(c0, 0.62));
    S.glow.skin = SKIN.NONE;
    if (figure) silhouette(S, f, al + rr(-w, w) * 0.2, y, out + 0.015, Math.min(1, h / 2.2));
    S.solid.skin = SKIN.WOOD;
    for (let k = 0; k <= ribsX; k++) f.box(S.solid, al - w / 2 + (k * w) / ribsX, y + h / 2, out + 0.03, k % ribsX ? 0.05 : 0.11, h, 0.06, TIMBER);
    for (let k = 0; k <= ribsY; k++) f.box(S.solid, al, y + (k * h) / ribsY, out + 0.03, w, k % ribsY ? 0.05 : 0.11, 0.06, TIMBER);
    S.solid.skin = SKIN.NONE;
  };

  // A sloped cloth or tile canopy running along a wall.
  const stripes = (b, f, al, w, y0, y1, out1, stripe, bands = 6, out0 = 0.05) => {
    for (let j = 0; j < bands; j++) {
      const a0 = al - w / 2 + (j * w) / bands;
      const a1 = a0 + w / bands;
      const c = j % 2 ? stripe[0] : stripe[1];
      const lip = scale3(c, 0.7);
      b.quad(f.at(a0, y0, out0), f.at(a1, y0, out0), f.at(a1, y1, out1), f.at(a0, y1, out1), c, c, scale3(c, 1.1), scale3(c, 1.1));
      b.quad(f.at(a0, y1, out1), f.at(a1, y1, out1), f.at(a1, y1 - 0.22, out1), f.at(a0, y1 - 0.22, out1), lip);
      // Seen from below too.
      b.quad(f.at(a1, y0 - 0.01, out0), f.at(a0, y0 - 0.01, out0), f.at(a0, y1 - 0.01, out1), f.at(a1, y1 - 0.01, out1), scale3(c, 0.45));
    }
  };

  const crate = (b, x, y, z, s, ry = rnd() * 0.5) => {
    b.skin = SKIN.WOOD;
    b.box(x, y + s / 2, z, s, s, s, C(0x7a5a44), C(0xa88870), ry);
    b.skin = SKIN.NONE;
  };
  const jar = (b, x, y, z, s, hex) => {
    const c = C(hex);
    const d = scale3(c, 0.55);
    b.lathe(x, y, z, [[0.14 * s, 0, d], [0.26 * s, 0.14 * s, c], [0.28 * s, 0.32 * s, c], [0.16 * s, 0.52 * s, d], [0.12 * s, 0.6 * s, INK], [0, 0.61 * s, INK]], 5);
  };
  // Things strung up to sell: dried fish, gourds, cloth bundles, bunches of paper charms.
  const hangingGood = (W, x, y, z, kind) => {
    W.sway(y + 0.5, 0.06, rnd() * 6.28);
    W.beam([x, y + 0.5, z], [x, y, z], 0.025, 0.025, INK);
    if (kind === 0) {
      const c = C(0x6a5a50);
      W.lathe(x, y - 0.32, z, [[0, -0.2, scale3(c, 0.5)], [0.09, 0, c], [0.11, 0.14, c], [0.05, 0.3, c], [0.1, 0.34, INK], [0, 0.36, INK]], 4);
    } else if (kind === 1) {
      const c = C(0x9a6a2c);
      const d = scale3(c, 0.55);
      W.lathe(x, y - 0.5, z, [[0, 0, d], [0.17, 0.1, c], [0.17, 0.25, c], [0.07, 0.34, d], [0.1, 0.42, c], [0.03, 0.5, d]], 6);
    } else if (kind === 2) {
      const c = scale3(pick(NOREN), 0.8);
      W.box(x, y - 0.25, z, 0.3, 0.46, 0.22, scale3(c, 0.6), c);
    } else {
      const c = C(0xc8b8a0, 0.5);
      for (let i = 0; i < 3; i++) W.box(x + (i - 1) * 0.07, y - 0.22 - i * 0.04, z, 0.05, 0.42, 0.02, c);
    }
    W.still();
  };

  // Something drying on a line: sleeves and a body, so it reads as clothes and not a card.
  const garment = (W, x, y, z, u, c) => {
    const d = scale3(c, 0.62);
    W.sway(y, 0.05, rnd() * 6.28);
    const o = (a, h) => [x + u[0] * a, y - h, z + u[2] * a];
    W.quad(o(-0.62, 0.34), o(0.62, 0.34), o(0.62, 0), o(-0.62, 0), d, d, c, c);
    W.quad(o(-0.3, 1.12), o(0.3, 1.12), o(0.3, 0.3), o(-0.3, 0.3), d, d, c, c);
    W.quad(o(-0.05, 0.9), o(0.05, 0.9), o(0.05, 0.05), o(-0.05, 0.05), scale3(c, 0.4));
    W.still();
  };

  // ---- what fills one bay of a wall ----
  const BAY = {
    shop(S, f, al, bw, y, th) {
      const w = bw * 0.74;
      paperPane(S, f, al, y + 0.1, w, 2.45, 0xff8a34, { figure: rnd() < 0.5, ribsX: 4, ribsY: 2 });
      const cloth = pick(NOREN);
      const strips = 4;
      const nw = (w * 0.86) / strips;
      for (let j = 0; j < strips; j++) {
        S.swing.sway(y + 2.95, 0.014, rnd() * 6.28);
        f.panel(S.swing, al - w * 0.43 + j * nw + 0.02, y + 1.95, 0.16, nw - 0.04, 0.92, scale3(cloth, 0.65), cloth);
        S.swing.still();
      }
      stripes(S.props, f, al, bw * 0.92, y + 3.02, y + 2.62, 1.1, pick(STRIPES));
      // Painted signboard.
      const bh = 0.56;
      f.box(S.solid, al, y + 3.32, 0.06, w + 0.14, bh + 0.12, 0.08, INK);
      S.solid.skin = SKIN.WOOD;
      f.panel(S.solid, al - w / 2, y + 3.32 - bh / 2, 0.11, w, bh, pick(BOARDS));
      S.solid.skin = SKIN.NONE;
      const n = Math.floor(w / 0.56);
      for (let j = 0; j < n; j++) glyph(S.solid, f.at(al - w / 2 + 0.1 + j * 0.56, y + 3.1, 0.125), f.u, 0.42, C(0x12101a));
      chochin(S.swing, ...f.at(al + w * 0.5, y + 2.1, 0.9), 0.24, 0xffa040, { drop: 0.12, k: 0.03, n: 6 });
    },
    door(S, f, al, bw, y) {
      f.box(S.solid, al, y + 1.25, 0.07, 1.7, 2.5, 0.1, INK);
      S.solid.skin = SKIN.BOARD;
      f.panel(S.solid, al - 0.7, y + 0.05, 0.13, 1.4, 2.3, C(0x5a3a2a), C(0x3a2620));
      S.solid.skin = SKIN.NONE;
      for (let k = 0; k < 3; k++) f.box(S.solid, al, y + 0.5 + k * 0.8, 0.15, 1.4, 0.07, 0.03, INK);
      f.box(S.props, al, y + 0.06, 0.45, 2, 0.12, 0.7, C(0x47454e), C(0x6a6874));
      chochin(S.swing, ...f.at(al - 1.1, y + 2.25, 0.3), 0.22, 0xff5a40, { drop: 0.1, k: 0.02, n: 6 });
      chochin(S.swing, ...f.at(al + 1.1, y + 2.25, 0.3), 0.22, 0xffa040, { drop: 0.1, k: 0.02, n: 6 });
    },
    pipes(S, f, al, bw, y, th) {
      S.solid.skin = GLOSS;
      const metal = pick([C(0x46525e), C(0x5a4a44), C(0x3c5660)]);
      for (let k = 0; k < 3; k++) {
        const a = al - 0.75 + k * 0.72 + rr(-0.1, 0.1);
        const r = rr(0.08, 0.16);
        f.box(S.solid, a, y + th / 2, 0.18, r * 2, th, r * 2, scale3(metal, 0.7), metal);
        for (let j = y + 1.1; j < y + th; j += rr(1.4, 2.2)) f.box(S.solid, a, j, 0.2, r * 2 + 0.1, 0.08, r * 2 + 0.05, INK);
      }
      f.box(S.solid, al, y + 2.3, 0.2, bw * 0.7, 0.14, 0.14, metal);
      S.solid.skin = SKIN.NONE;
      // A junction box with a lit gauge.
      f.box(S.solid, al + 0.4, y + 1.5, 0.22, 0.8, 1, 0.3, C(0x2c323a), C(0x4c525e));
      S.glow.auxV = [0.5, rnd() * 50];
      f.panel(S.glow, al + 0.15, y + 1.72, 0.38, 0.22, 0.14, C(0x2bf5ff, 2.2));
      f.panel(S.glow, al + 0.5, y + 1.72, 0.38, 0.12, 0.14, C(0xff4030, 2));
      S.glow.auxV = [0, 0];
      const foot = f.at(al - 0.4, y + 0.1, 0.5);
      if (rnd() < 0.4) steamAt.push([foot[0], foot[1], foot[2], 0.7]);
    },
    vent(S, f, al, bw, y) {
      const w = 1.3;
      f.box(S.solid, al, y + 2, 0.14, w, 1, 0.24, C(0x2a2e36), C(0x4c525e));
      for (let j = 0; j < 5; j++) f.box(S.solid, al, y + 1.6 + j * 0.2, 0.27, w * 0.9, 0.05, 0.05, C(0x12141a));
      S.glow.auxV = [0.08, rnd() * 50];
      f.panel(S.glow, al - w * 0.42, y + 1.56, 0.25, w * 0.84, 0.88, C(0xff8040, 0.35));
      S.glow.auxV = [0, 0];
      // A loom of cable under it, with stains.
      for (let k = 0; k < 3; k++) cable(S.solid, f.at(al - bw * 0.48, y + 1.2 - k * 0.14, 0.1), f.at(al + bw * 0.48, y + 1.2 - k * 0.1, 0.1), 0.12 + k * 0.05, 0.035, 6);
      f.box(S.solid, al - 0.8, y + 0.55, 0.15, 0.5, 1.1, 0.26, C(0x34383e), C(0x4a4e56));
    },
    notice(S, f, al, bw, y) {
      f.box(S.solid, al, y + 1.7, 0.06, bw * 0.78, 1.9, 0.08, TIMBER, TLIT);
      for (let k = 0; k < 9; k++) {
        const w = rr(0.34, 0.62);
        const h = rr(0.4, 0.74);
        const a = al + rr(-bw * 0.3, bw * 0.3) - w / 2;
        const py = y + rr(0.9, 2.1);
        const pc = scale3(pick(BOARDS), rr(0.72, 1));
        f.panel(S.solid, a, py, 0.11 + k * 0.002, w, h, pc);
        glyph(S.solid, f.at(a + w * 0.2, py + h * 0.28, 0.115 + k * 0.002), f.u, w * 0.55, C(0x14101a));
      }
      f.box(S.solid, al, y + 2.75, 0.32, bw * 0.84, 0.08, 0.5, TIMBER);
      S.glow.box(...f.at(al, y + 2.68, 0.36), f.ux ? bw * 0.5 : 0.06, 0.05, f.uz ? bw * 0.5 : 0.06, C(0xffd090, 1.8));
    },
    ofuda(S, f, al, bw, y, th, T) {
      const paper = T.name === 'high temple' ? C(0xe8e0d0) : C(0xd8c8a8);
      const rows = 4;
      for (let r = 0; r < rows; r++) {
        const n = 6 + Math.floor(rnd() * 3);
        for (let k = 0; k < n; k++) {
          const w = 0.2;
          const h = rr(0.5, 0.74);
          const a = al - bw * 0.42 + (k / n) * bw * 0.84 + rr(-0.03, 0.03);
          const py = y + 0.75 + r * 0.82 + rr(-0.06, 0.06);
          const t = rr(0.55, 1.05);
          f.panel(S.solid, a, py, 0.05 + rnd() * 0.01, w, h, scale3(paper, t));
          if (rnd() < 0.7) glyph(S.solid, f.at(a + 0.03, py + 0.12, 0.066), f.u, 0.14, C(0x7a1810));
        }
      }
      // A rope over the whole patch.
      cable(S.solid, f.at(al - bw * 0.46, y + 4.1, 0.1), f.at(al + bw * 0.46, y + 4.1, 0.1), 0.18, 0.1, 7, null, C(0xb09870));
    },
    votive(S, f, al, bw, y, th, T) {
      const rows = 5;
      const n = 6;
      for (let r = 0; r < rows; r++) {
        const py = y + 0.7 + r * 0.56;
        f.box(S.solid, al, py - 0.06, 0.14, bw * 0.84, 0.05, 0.3, TIMBER, TLIT);
        for (let k = 0; k < n; k++) {
          if (rnd() < 0.2) continue;
          const a = al - bw * 0.36 + (k * bw * 0.72) / (n - 1);
          S.glow.auxV = [0.18, rnd() * 50];
          S.glow.box(...f.at(a, py + 0.14, 0.18), 0.2, 0.26, 0.2, C(T.hue, rr(1, 1.9)), C(T.hue, rr(0.5, 0.9)));
          S.glow.auxV = [0, 0];
          f.box(S.solid, a, py + 0.3, 0.18, 0.26, 0.04, 0.26, INK);
        }
      }
    },
    shrine(S, f, al, bw, y, th, T) {
      const w = 1.7;
      const h = 2.6;
      f.box(S.solid, al, y + 1.5, 0.08, w + 0.3, h + 0.3, 0.12, INK);
      const hue = T.neon[Math.floor(rnd() * T.neon.length)];
      // The niche, with a lit back wall and a gate cut out of it.
      S.glow.auxV = [0.12, rnd() * 50];
      f.panel(S.glow, al - w / 2, y + 0.3, 0.15, w, h, C(hue, 0.5), C(hue, 0.18));
      const bright = C(hue, 3.2);
      const fr = 0.06;
      f.panel(S.glow, al - w / 2, y + 0.3, 0.17, w, fr, bright);
      f.panel(S.glow, al - w / 2, y + 0.3 + h - fr, 0.17, w, fr, bright);
      f.panel(S.glow, al - w / 2, y + 0.3, 0.17, fr, h, bright);
      f.panel(S.glow, al + w / 2 - fr, y + 0.3, 0.17, fr, h, bright);
      glyph(S.glow, f.at(al - 0.45, y + 1.5, 0.19), f.u, 0.9, bright);
      S.glow.auxV = [0, 0];
      const dark = C(0x100608);
      f.panel(S.solid, al - 0.5, y + 0.3, 0.2, 0.1, 1.1, dark);
      f.panel(S.solid, al + 0.4, y + 0.3, 0.2, 0.1, 1.1, dark);
      f.panel(S.solid, al - 0.65, y + 1.3, 0.2, 1.3, 0.1, dark);
      f.box(S.solid, al, y + 0.24, 0.32, w + 0.3, 0.1, 0.5, C(0x47454e), C(0x6a6874));
      jar(S.solid, ...[f.at(al - 0.42, 0, 0.36)].map((p) => p[0]), y + 0.3, f.at(al - 0.42, 0, 0.36)[2], 0.5, 0x8c5a30);
      jar(S.solid, f.at(al + 0.42, 0, 0.36)[0], y + 0.3, f.at(al + 0.42, 0, 0.36)[2], 0.5, 0x8c5a30);
      const foot = f.at(al, y + 0.4, 0.4);
      steamAt.push([foot[0], foot[1], foot[2], 0.4]);
    },
    screen(S, f, al, bw, y, th, T) {
      paperPane(S, f, al - bw * 0.21, y + 0.12, bw * 0.4, 3.3, T.hue, { figure: rnd() < 0.5, ribsX: 3, ribsY: 5 });
      paperPane(S, f, al + bw * 0.21, y + 0.12, bw * 0.4, 3.3, T.hue, { figure: rnd() < 0.25, ribsX: 3, ribsY: 5 });
    },
    moon(S, f, al, bw, y, th, T) {
      const r = bw * 0.33;
      const cy = y + 1.9;
      const c = C(T.hue, rr(0.8, 1.1));
      const n = 14;
      S.glow.skin = SKIN.PAPER;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * 6.283;
        const a1 = ((i + 1) / n) * 6.283;
        S.glow.tri(f.at(al, cy, 0.06), f.at(al + Math.sin(a0) * r, cy + Math.cos(a0) * r, 0.06), f.at(al + Math.sin(a1) * r, cy + Math.cos(a1) * r, 0.06), c, scale3(c, 0.7), scale3(c, 0.7));
      }
      S.glow.skin = SKIN.NONE;
      S.solid.skin = SKIN.WOOD;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * 6.283;
        const a1 = ((i + 1) / n) * 6.283;
        S.solid.beam(f.at(al + Math.sin(a0) * r, cy + Math.cos(a0) * r, 0.1), f.at(al + Math.sin(a1) * r, cy + Math.cos(a1) * r, 0.1), 0.14, 0.1, TLIT);
      }
      for (let k = -1; k <= 1; k++) {
        const hh = r * Math.sqrt(1 - (k * 0.5) ** 2);
        f.box(S.solid, al + k * r * 0.5, cy, 0.08, 0.04, hh * 2, 0.04, TIMBER);
        f.box(S.solid, al, cy + k * r * 0.5, 0.08, hh * 2, 0.04, 0.04, TIMBER);
      }
      S.solid.skin = SKIN.NONE;
    },
    scroll(S, f, al, bw, y, th, T) {
      const p = f.at(al, y + 3.7, 0.12);
      const c = C(T.cloth, 1);
      f.box(S.solid, al, y + 3.72, 0.12, bw * 0.46, 0.08, 0.08, INK);
      banner(S.swing, p[0], y + 3.7, p[2], bw * 0.38, 3, f.ux ? 'z' : 'x', c, rnd() * 6, 0.006);
      S.swing.sway(y + 3.7, 0.006, rnd() * 6);
      const g = 0.72;
      for (let k = 0; k < 3; k++) glyph(S.swing, f.at(al - g / 2, y + 2.75 - k * 0.9, 0.14), f.u, g, scale3(c, k === 0 ? 2.6 : 2));
      S.swing.still();
    },
    shelf(S, f, al, bw, y) {
      for (let r = 0; r < 3; r++) {
        const py = y + 0.55 + r * 0.72;
        f.box(S.solid, al, py, 0.24, bw * 0.84, 0.06, 0.44, TLIT);
        const n = 5;
        for (let k = 0; k < n; k++) {
          const a = al - bw * 0.36 + (k * bw * 0.72) / (n - 1) + rr(-0.06, 0.06);
          const q = f.at(a, py + 0.03, 0.25);
          if (rnd() < 0.55) jar(S.solid, q[0], q[1], q[2], rr(0.4, 0.75), pick([0x8c5a30, 0x4c6a70, 0x90786c, 0x70466c]));
          else S.solid.box(q[0], q[1] + 0.14, q[2], 0.3, 0.28, 0.3, pick(BOARDS).map((v) => v * 0.55));
        }
      }
      for (const a of [-1, 1]) f.box(S.solid, al + a * bw * 0.42, y + 1.05, 0.24, 0.07, 2.1, 0.44, TIMBER);
      f.box(S.solid, al, y + 2.7, 0.48, bw * 0.84, 0.05, 0.05, TIMBER);
      for (let k = 0; k < 5; k++) {
        const q = f.at(al - bw * 0.36 + (k * bw * 0.72) / 4, y + 2.1, 0.5);
        hangingGood(S.swing, q[0], q[1], q[2], k % 3);
      }
    },
    // Short items for under a tall lit window.
    crates(S, f, al, bw, y) {
      const q = f.at(al - 0.5, y, 0.5);
      crate(S.props, q[0], y, q[2], 0.75);
      crate(S.props, q[0] + rr(-0.1, 0.1), y + 0.75, q[2] + rr(-0.1, 0.1), 0.5);
      const j = f.at(al + 0.6, y, 0.42);
      jar(S.props, j[0], y, j[2], 1.1, 0x70466c);
    },
  };
  const UPPER = {
    window(S, f, al, bw, y, T) {
      const w = bw * 0.5;
      const h = 1.9;
      paperPane(S, f, al, y, w, h, 0xffa050, { figure: rnd() < 0.55, ribsX: 3, ribsY: 3 });
      f.box(S.solid, al, y - 0.1, 0.22, w + 0.5, 0.1, 0.42, TLIT, TIMBER);
      for (let k = 0; k < 3; k++) {
        const q = f.at(al - w / 2 + k * w * 0.5, y, 0.26);
        jar(S.solid, q[0], y - 0.05, q[2], 0.4, 0x5a6a50);
      }
    },
    vent(S, f, al, bw, y) {
      f.box(S.solid, al, y + 0.6, 0.14, 1.1, 0.8, 0.24, C(0x2a2e36), C(0x4c525e));
      for (let j = 0; j < 4; j++) f.box(S.solid, al, y + 0.32 + j * 0.2, 0.27, 1, 0.05, 0.05, C(0x12141a));
    },
    pipes(S, f, al, bw, y) {
      S.solid.skin = GLOSS;
      f.box(S.solid, al - 0.3, y + 1.4, 0.15, 0.2, 3.6, 0.2, C(0x46525e));
      f.box(S.solid, al + 0.3, y + 1.4, 0.15, 0.12, 3.6, 0.12, C(0x5a4a44));
      S.solid.skin = SKIN.NONE;
    },
    scroll(S, f, al, bw, y, T) {
      const p = f.at(al, y + 3, 0.12);
      banner(S.swing, p[0], y + 3, p[2], bw * 0.32, 2.6, f.ux ? 'z' : 'x', C(T.cloth, 0.9), rnd() * 6, 0.006);
    },
    moon(S, f, al, bw, y, T) { BAY.moon(S, f, al, bw * 0.7, y - 0.7, 0, T); },
    ofuda(S, f, al, bw, y, T) { BAY.ofuda(S, f, al, bw, y - 0.7, 0, T); },
    votive(S, f, al, bw, y, T) { BAY.votive(S, f, al, bw, y - 0.6, 0, T); },
    laundry(S, f, al, bw, y, T) {
      UPPER.window(S, f, al, bw, y, T);
      f.box(S.solid, al, y - 0.3, 0.5, bw * 0.8, 0.05, 0.05, INK);
      for (let k = 0; k < 4; k++) {
        const q = f.at(al - bw * 0.34 + k * bw * 0.22, y - 0.3, 0.52);
        garment(S.swing, q[0], y - 0.3, q[2], f.u, scale3(pick(STRIPES)[k % 2], rr(0.32, 0.55)));
      }
    },
    blade(S, f, al, bw, y, T) {
      const q = f.at(al, y, 0.7);
      blade(S.solid, S.glow, q[0], y - 0.4, q[2], 1, 3.6, f.ux ? 'x' : 'z', pick(T.neon), null);
      f.box(S.solid, al, y + 0.5, 0.35, 0.08, 0.08, 0.7, INK);
      f.box(S.solid, al, y + 2.6, 0.35, 0.08, 0.08, 0.7, INK);
    },
  };

  // ---- a lit, hand-dressed floor of the spire ----
  const dressTier = (i, S) => {
    const T = THEMES[Math.min(i, THEMES.length - 1)];
    const y = i * 12;
    const bh = bodyHalf(i);
    const h = i > 0 ? tierHalf(i) : tierHalf(0);
    const tierTop = y + 11;
    paperOf = T.paper ?? null;
    for (let s = 0; s < 4; s++) {
      const f = makeFrame(0, 0, bh, bh, s);
      const bays = Math.max(2, Math.round((2 * f.L) / 3.4));
      const bw = (2 * f.L) / bays;
      const wallLit = litBays.get(`${i}:${s}`) ?? new Set();
      // A beam at head height and a pent roof break the tall wall into two floors.
      const beamY = y + 4.25;
      f.box(S.solid, 0, beamY, 0.12, 2 * f.L, 0.3, 0.2, TIMBER, TLIT);
      if (T.mains) {
        // The mains: three long runs of copper at eye height, gone pale with age, and one great black
        // main under the ceiling where other floors hang their lanterns. No random numbers here.
        const oxide = C(0xa8e8cc);
        const oxideD = C(0x4c9c88);
        for (const [yy, out, t] of [[y + 2.25, 0.5, 0.24], [y + 2.7, 0.42, 0.32], [y + 3.2, 0.34, 0.2]]) {
          f.box(S.solid, 0, yy, out, 2 * f.L, t, t, oxideD, oxide);
          for (let k = -f.L + 1.7; k < f.L; k += 3.4) f.box(S.solid, k, yy, out, 0.14, t + 0.12, t + 0.12, INK);
        }
        const over = h - bh;
        f.box(S.solid, 0, tierTop - 1.6, over * 0.55, 2 * (f.L + over * 0.55), 0.62, 0.62, INK, TIMBER);
        for (let k = -f.L; k < f.L; k += 5.1) f.box(S.solid, k, tierTop - 1.1, over * 0.55, 0.12, 1, 0.12, INK);
      }
      const pent = T.name === 'high temple' ? C(0x8c8a9c) : pick([C(0x4a4a64), C(0x3f6462), C(0x62485e)]);
      const peaks = bays * 3;
      for (let k = 0; k < peaks; k++) {
        const a0 = -f.L + (k * 2 * f.L) / peaks;
        const a1 = a0 + (2 * f.L) / peaks;
        const tone = rr(0.85, 1.2);
        S.props.skin = SKIN.TILE;
        S.props.quad(f.at(a0, beamY + 1.1, 0.14), f.at(a1, beamY + 1.1, 0.14), f.at(a1, beamY + 0.36, 1.25), f.at(a0, beamY + 0.36, 1.25), scale3(pent, tone * 0.8), scale3(pent, tone * 0.8), scale3(pent, tone * 1.2), scale3(pent, tone * 1.2));
        S.props.skin = SKIN.WOOD;
        S.props.quad(f.at(a0, beamY + 0.36, 1.25), f.at(a1, beamY + 0.36, 1.25), f.at(a1, beamY + 0.14, 1.25), f.at(a0, beamY + 0.14, 1.25), PAL.fascia);
        S.props.quad(f.at(a1, beamY + 1.08, 0.14), f.at(a0, beamY + 1.08, 0.14), f.at(a0, beamY + 0.14, 1.25), f.at(a1, beamY + 0.14, 1.25), PAL.underLit);
        S.props.skin = SKIN.NONE;
      }
      // Skip the giant gate on the street's own face.
      for (let k = 0; k < bays; k++) {
        const al = -f.L + (k + 0.5) * bw;
        if (i === 0 && s === 0 && Math.abs(al) < 7) continue;
        const q = f.at(al, y + 1, 1);
        const open = clear(q[0], y, q[2], 1.6);
        // Ground floor of the wall.
        let kind = wallLit.has(k) ? pick(['crates', 'shelf', 'door']) : T.lower[(k + s * 2 + i) % T.lower.length];
        if (!open && kind !== 'door') kind = 'notice';
        BAY[kind](S, f, al, bw, y, 4.2, T);
        // Upper floor, when the bay isn't already a tall window.
        if (!wallLit.has(k)) UPPER[pick(T.upper)](S, f, al, bw, y + 6.05, T);
        // A dado and a stone footing run everywhere.
        S.solid.skin = SKIN.STONE;
        f.box(S.solid, al, y + 0.12, 0.09, bw, 0.24, 0.14, C(0x47454e), C(0x6a6874));
        S.solid.skin = SKIN.NONE;
      }
      // A cable loom along the top of the wall on iron brackets.
      for (let k = 0; k < 2; k++) cable(S.solid, f.at(-f.L, tierTop - 1.5 - k * 0.2, 0.2), f.at(f.L, tierTop - 1.5 - k * 0.2, 0.2), 0.5, 0.05, 10);

      if (i === 0) continue;
      // ---- the walkway in front of this wall ----
      const g = makeFrame(0, 0, h, h, s);
      const width = h - bh;
      // Mats and drains on the boards.
      const mats = Math.floor((2 * f.L) / 4);
      for (let k = 0; k < mats; k++) {
        if (rnd() < 0.3) continue;
        const a = -f.L + (k + 0.5) * ((2 * f.L) / mats);
        const out = rr(0.9, 1.6);
        const c = scale3(pick(STRIPES)[rnd() < 0.5 ? 0 : 1], rr(0.3, 0.5));
        f.panelFlat = null;
        const p0 = f.at(a - 1.2, y + 0.03, out);
        const p1 = f.at(a + 1.2, y + 0.03, out);
        const p2 = f.at(a + 1.2, y + 0.03, out + 1.1);
        const p3 = f.at(a - 1.2, y + 0.03, out + 1.1);
        S.props.skin = SKIN.PAPER;
        S.props.quad(p0, p1, p2, p3, c);
        S.props.skin = SKIN.NONE;
      }
      // Clutter hugging the wall.
      const clutter = T.market ? 16 : 9;
      for (let k = 0; k < clutter; k++) {
        const a = rr(-f.L, f.L);
        const q = f.at(a, y, rr(0.35, 0.8));
        if (!clear(q[0], y, q[2])) continue;
        const r = rnd();
        if (r < 0.35) jar(S.props, q[0], y, q[2], rr(0.7, 1.3), pick([0x8c5a30, 0x4c6a70, 0x70466c]));
        else if (r < 0.65) crate(S.props, q[0], y, q[2], rr(0.5, 0.8));
        else if (r < 0.85) {
          // A potted shrub: cut-paper leaves, a bit of green against all this timber.
          jar(S.props, q[0], y, q[2], 0.9, 0x5a4438);
          const leaf = C(0x2f5a48);
          for (let j = 0; j < 7; j++) {
            const ang = rnd() * 6.283;
            const u = 0.15 + rnd() * 0.3;
            S.props.tri([q[0], y + 0.5, q[2]], [q[0] + Math.sin(ang) * u + 0.1, y + 0.5 + rr(0.3, 0.8), q[2] + Math.cos(ang) * u], [q[0] + Math.sin(ang) * u - 0.1, y + 0.5 + rr(0.3, 0.8), q[2] + Math.cos(ang) * u], scale3(leaf, 0.6), leaf, leaf);
            S.props.tri([q[0] + Math.sin(ang) * u + 0.1, y + 0.9, q[2] + Math.cos(ang) * u], [q[0], y + 0.5, q[2]], [q[0] + Math.sin(ang) * u - 0.1, y + 0.9, q[2] + Math.cos(ang) * u], leaf, scale3(leaf, 0.6), leaf);
          }
        } else {
          // A stool and a kettle.
          S.props.skin = SKIN.WOOD;
          S.props.box(q[0], y + 0.34, q[2], 0.5, 0.06, 0.5, TLIT);
          for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) S.props.box(q[0] + dx * 0.2, y + 0.16, q[2] + dz * 0.2, 0.05, 0.32, 0.05, TIMBER);
          S.props.skin = SKIN.NONE;
        }
      }
      // ---- a proper railing, open where you come up over the edge ----
      S.props.skin = GLOSS;
      const rail = lacquer(T.name === 'high temple' ? 0xa89888 : 0x8e2418);
      const dark = scale3(rail, 0.55);
      const rl = g.L - 0.1;
      const postStep = 2.1;
      const gaps = [[-2.8, 2.8]];
      // Openings at the top of the Eaves stair.
      if (s === 1 && i <= 4) for (const z of [-4.2, -1, 2.2, 5.8, 9, 12.2]) gaps.push([-z - 2.2, -z + 2.2]);
      const inGap = (a) => gaps.some(([p, q]) => a > p && a < q);
      const count = Math.round((2 * rl) / postStep);
      let last = null;
      for (let k = 0; k <= count; k++) {
        const a = -rl + (k * 2 * rl) / count;
        if (inGap(a)) { last = null; continue; }
        const q0 = g.at(a, y, -0.32);
        S.props.box(q0[0], y + 0.5, q0[2], 0.13, 1, 0.13, dark, rail);
        S.props.box(q0[0], y + 1.05, q0[2], 0.18, 0.1, 0.18, C(0xb8901c));
        if (k % 5 === 2) {
          S.glow.auxV = [0.2, rnd() * 50];
          S.glow.box(q0[0], y + 1.22, q0[2], 0.16, 0.2, 0.16, C(T.hue, 0.8), C(T.hue, 0.4));
          S.glow.auxV = [0, 0];
          S.props.box(q0[0], y + 1.4, q0[2], 0.3, 0.05, 0.3, INK);
        }
        if (last !== null) {
          const a0 = last;
          const top0 = g.at(a0, y + 0.96, -0.32);
          const top1 = g.at(a, y + 0.96, -0.32);
          S.props.beam(top0, top1, 0.09, 0.08, rail);
          S.props.beam(g.at(a0, y + 0.48, -0.32), g.at(a, y + 0.48, -0.32), 0.05, 0.05, dark);
          S.props.beam(g.at((a0 + a) / 2, y + 0.48, -0.32), g.at((a0 + a) / 2, y + 0.96, -0.32), 0.04, 0.04, dark);
          S.props.beam(g.at(a0, y + 0.48, -0.32), g.at((a0 + a) / 2, y + 0.96, -0.32), 0.03, 0.03, dark);
          S.props.beam(g.at(a, y + 0.48, -0.32), g.at((a0 + a) / 2, y + 0.96, -0.32), 0.03, 0.03, dark);
        }
        last = a;
      }
      S.props.skin = SKIN.NONE;

      // ---- a coffered ceiling over the walkway: painted panels between dark ribs ----
      {
        const ceil = tierTop - 0.32;
        const reach = Math.max(2, width - 1.5);
        const rows = 3;
        const cols = Math.max(4, Math.round((2 * f.L) / 2.5));
        const paint = C(T.ceiling ?? T.cloth, 1.15);
        const edge = C(T.hue, 0.09);
        S.solid.skin = SKIN.BOARD;
        for (let r = 0; r < rows; r++) {
          const o0 = 0.15 + (r * reach) / rows;
          const o1 = 0.15 + ((r + 1) * reach) / rows;
          for (let k = 0; k < cols; k++) {
            const a0 = -f.L + (k * 2 * f.L) / cols;
            const a1 = a0 + (2 * f.L) / cols;
            const t = rr(0.7, 1.25);
            const c = (r + k) % 3 === 0 ? edge : scale3(paint, t);
            // Wound to face down.
            S.solid.quad(f.at(a0 + 0.1, ceil, o1 - 0.1), f.at(a1 - 0.1, ceil, o1 - 0.1), f.at(a1 - 0.1, ceil, o0 + 0.1), f.at(a0 + 0.1, ceil, o0 + 0.1), c);
          }
          f.box(S.solid, 0, ceil - 0.1, o0, 2 * f.L, 0.22, 0.16, TIMBER, TLIT);
        }
        for (let k = 0; k <= cols; k++) {
          const a = -f.L + (k * 2 * f.L) / cols;
          S.solid.beam(f.at(a, ceil - 0.1, 0.1), f.at(a, ceil - 0.1, reach + 0.15), 0.16, 0.2, TIMBER, TLIT);
        }
        S.solid.skin = SKIN.NONE;
      }

      // ---- overhead: a string of lanterns down the walkway, and what's hung across it ----
      const midOut = width * 0.5;
      const lampY = y + 7 + (s % 2) * 0.6;
      const stepAlong = T.dense ? 2.6 : 3.8;
      // lanternEvery: 0 leaves the string bare, n keeps every nth. A floor is not always a floor of lanterns.
      const keepLantern = T.lanternEvery === undefined ? null : (k) => T.lanternEvery > 0 && k % T.lanternEvery === 0;
      const strings = cableLantern(S, f.at(-f.L - midOut, lampY, midOut), f.at(f.L + midOut, lampY, midOut), 1, T.lanterns ?? T.hue, stepAlong, T.dense ? 0.34 : 0.3, 6, keepLantern);
      void strings;
      // Long drops from the ceiling joists.
      for (let k = 0; k < 4; k++) {
        const a = rr(-f.L, f.L);
        const q = f.at(a, tierTop - 0.8, rr(1.4, width - 1.2));
        const drops = T.lanternEvery === undefined ? S.swing : NOWHERE;
        drops.sway(tierTop - 0.8, 0.012, rnd() * 6);
        drops.beam([q[0], tierTop - 0.8, q[2]], [q[0], tierTop - 3.2, q[2]], 0.03, 0.03, INK);
        drops.still();
        chochin(drops, q[0], tierTop - 3.6, q[2], 0.4, T.lanterns ?? T.hue, { drop: 0, k: 0.012, n: 6 });
      }
      if (T.laundry || T.market) {
        // Lines from the pent roof to the rail posts, with cloth or goods on them.
        for (let k = 0; k < 5; k++) {
          const a = rr(-f.L * 0.9, f.L * 0.9);
          const p0 = f.at(a, beamY + 0.9, 0.8);
          const p1 = g.at(a, beamY + 0.2, -0.3);
          cable(S.solid, p0, p1, 0.2, 0.025, 5);
          const len = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
          const n = Math.floor(len / 0.95);
          for (let j = 1; j < n; j++) {
            const t = j / n;
            const x = p0[0] + (p1[0] - p0[0]) * t;
            const z = p0[2] + (p1[2] - p0[2]) * t;
            const yy = p0[1] + (p1[1] - p0[1]) * t - 0.2;
            if (T.market) { hangingGood(S.swing, x, yy - 0.5, z, j % 4); continue; }
            garment(S.swing, x, yy, z, [Math.abs(f.nz), 0, Math.abs(f.nx)], scale3(pick(STRIPES)[j % 2], rr(0.32, 0.55) * (T.moreLaundry ? 0.36 : 1)));
          }
        }
      }
      if (T.moreLaundry) {
        // More lines across the walkway, so what hangs in the view here is washing. These draw their
        // own random numbers and hand them back, so nothing else in the city moves.
        const s0 = seed;
        for (let k = 0; k < T.moreLaundry; k++) {
          const a = -f.L * 0.92 + ((k + 0.5) * 2 * f.L * 0.92) / T.moreLaundry;
          if (Math.abs(a) < 4.5) continue; // the way up stays clear
          const p0 = f.at(a, beamY + 0.9, 0.8);
          const p1 = g.at(a, beamY + 0.2, -0.3);
          cable(S.solid, p0, p1, 0.2, 0.025, 5);
          const len = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
          const n = Math.floor(len / 0.95);
          for (let j = 1; j < n; j++) {
            const t = j / n;
            garment(S.swing, p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t - 0.2, p0[2] + (p1[2] - p0[2]) * t, [Math.abs(f.nz), 0, Math.abs(f.nx)], scale3(pick(STRIPES)[j % 2], rr(0.12, 0.2)));
          }
        }
        seed = s0;
      }
      if (T.rope) {
        // A sacred rope along the wall, with paper falling from it.
        const paper = C(0xc8c0b0, 0.5);
        cable(S.solid, f.at(-f.L, y + 3.75, 0.3), f.at(f.L, y + 3.75, 0.3), 0.3, 0.2, 18, (pt) => {
          const n = Math.floor(f.L * 1.1);
          for (let j = 1; j < n; j++) {
            const q = pt(j / n);
            S.swing.sway(q[1], 0.03, j);
            let yy = q[1] - 0.1;
            for (let z2 = 0; z2 < 3; z2++) {
              const off = (z2 % 2 ? 0.07 : 0);
              S.swing.panel([q[0] + (f.nz ? off : 0) + f.nx * 0.12, yy - 0.2, q[2] + (f.nx ? off : 0) + f.nz * 0.12], f.u, 0.14, 0.2, paper);
              yy -= 0.2;
            }
            S.swing.still();
          }
        }, C(0xb09870));
      }
      // Steam from drains along the wall, and a grate for it.
      for (let k = 0; k < 2; k++) {
        const q = f.at(rr(-f.L * 0.9, f.L * 0.9), y + 0.04, 0.6);
        if (!clear(q[0], y, q[2])) continue;
        for (let j = -2; j <= 2; j++) S.solid.box(q[0] + j * 0.14 * Math.abs(f.nz), y + 0.03, q[2] + j * 0.14 * Math.abs(f.nx), f.nz ? 0.04 : 0.6, 0.04, f.nx ? 0.04 : 0.6, INK);
        steamAt.push([q[0], y, q[2], 0.5]);
      }
    }
    paperOf = null;
  };

  // A wire with lanterns along it, spaced by distance.
  const cableLantern = (S, a, c, sag, hue, every, r = 0.28, n = 6, keep = null) => {
    const m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - sag * 2, (a[2] + c[2]) / 2];
    const pt = (t) => {
      const i = 1 - t;
      return [i * i * a[0] + 2 * i * t * m[0] + t * t * c[0], i * i * a[1] + 2 * i * t * m[1] + t * t * c[1], i * i * a[2] + 2 * i * t * m[2] + t * t * c[2]];
    };
    const len = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const steps = Math.max(4, Math.round(len / 2));
    let prev = a;
    for (let i = 1; i <= steps; i++) {
      const p = pt(i / steps);
      S.solid.beam(prev, p, 0.04, 0.04, INK);
      prev = p;
    }
    const count = Math.max(2, Math.round(len / every));
    for (let k = 1; k < count; k++) {
      const p = pt(k / count);
      chochin(keep && !keep(k) ? NOWHERE : S.swing, p[0], p[1] - 0.55, p[2], r, (k * 7) % 5 === 0 ? 0xff4d38 : hue, { drop: 0.2, k: 0.04, n: Math.min(n, 5) });
    }
  };

  // ---- the blocks of the Eaves stair: timber cribs with planks, braces and a lamp ----
  const dressPerches = (S) => {
    let i = 0;
    for (const b of level.boxes.filter((o) => o.kind === 'perch')) {
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      const hx = (b.maxX - b.minX) / 2;
      const hz = (b.maxZ - b.minZ) / 2;
      const H = b.maxY - b.minY;
      const palette = [0x6a4a38, 0x5a4250, 0x48565a, 0x6a5a40][i % 4];
      for (let s = 0; s < 4; s++) {
        const f = makeFrame(cx, cz, hx, hz, s);
        // Planks, running up, each a slightly different tone.
        const n = Math.max(3, Math.round((2 * f.L) / 0.46));
        S.solid.skin = SKIN.WOOD;
        for (let k = 0; k < n; k++) {
          const a = -f.L + (k * 2 * f.L) / n;
          const t = rr(0.8, 1.25);
          f.panel(S.solid, a + 0.015, b.minY, 0.025, (2 * f.L) / n - 0.03, H - 0.02, C(palette, t * 0.72), C(palette, t * 1.05));
        }
        // A heavy band and cross-braces every couple of metres.
        const courses = Math.max(1, Math.round(H / 2.3));
        for (let c = 0; c <= courses; c++) {
          const y = b.minY + (c * H) / courses - (c === courses ? 0.12 : 0);
          f.box(S.solid, 0, y, 0.09, 2 * f.L + 0.16, 0.16, 0.1, TIMBER, TLIT);
          if (c < courses) {
            const y1 = b.minY + ((c + 1) * H) / courses - 0.1;
            S.solid.beam(f.at(-f.L, y, 0.1), f.at(f.L, y1, 0.1), 0.1, 0.08, TLIT);
            S.solid.beam(f.at(f.L, y, 0.1), f.at(-f.L, y1, 0.1), 0.1, 0.08, TIMBER);
          }
        }
        S.solid.skin = SKIN.NONE;
        for (const a of [-1, 1]) f.box(S.solid, a * f.L, b.minY + H / 2, 0.08, 0.16, H, 0.16, INK);
        // Iron straps at the corners.
        S.solid.skin = GLOSS;
        for (let c = 0; c < courses; c++) f.box(S.solid, f.L - 0.2, b.minY + ((c + 0.5) * H) / courses, 0.12, 0.3, 0.12, 0.04, C(0x46525e));
        S.solid.skin = SKIN.NONE;
      }
      // A lit paper charm on the face you climb from, and a lantern on a short arm.
      const face = makeFrame(cx, cz, hx, hz, 1);
      const top = b.maxY;
      face.box(S.solid, 0.1, top - 0.45, 0.32, 0.08, 0.08, 0.6, INK);
      const lp = face.at(0.1, top - 1, 0.62);
      chochin(S.swing, lp[0], lp[1], lp[2], 0.26, i % 3 ? 0xffa040 : 0xff5030, { drop: 0.16, k: 0.03, n: 7 });
      if (H > 3) {
        S.glow.auxV = [0.2, rnd() * 50];
        const gq = face.at(-0.32, top - 2.3, 0.13);
        S.glow.panel(gq, face.u, 0.66, 1.3, C(i % 2 ? NEON.cyan : NEON.magenta, 0.22), C(i % 2 ? NEON.cyan : NEON.magenta, 0.3));
        glyph(S.glow, face.at(-0.25, top - 2, 0.14), face.u, 0.52, C(i % 2 ? NEON.cyan : NEON.magenta, 3));
        S.glow.auxV = [0, 0];
      }
      i += 1;
    }
  };

  // ---- decks: each its own place, dressed around the rim, centre left open for the fight ----
  const lifted = (b, y, fn) => {
    const n0 = b.p.length;
    fn();
    for (let i = n0 + 1; i < b.p.length; i += 3) b.p[i] += y;
  };

  const marketStall = (S, f, al, y, w) => {
    const back = -1.1;
    S.props.skin = SKIN.WOOD;
    f.box(S.props, al, y + 0.45, back, w, 0.9, 0.7, C(0x5a4034), C(0x8a6a54));
    f.box(S.props, al, y + 0.92, back, w + 0.12, 0.06, 0.82, C(0x9a7a60));
    for (const a of [-1, 1]) {
      f.box(S.props, al + a * (w / 2), y + 1.6, -0.75, 0.09, 3.2, 0.09, INK);
      f.box(S.props, al + a * (w / 2), y + 1.4, -2.05, 0.09, 2.8, 0.09, INK);
    }
    S.props.skin = SKIN.NONE;
    // The canopy leans out past the rim, so the deck itself stays open.
    stripes(S.props, f, al, w + 0.4, y + 3.2, y + 3.45, -2.2, pick(STRIPES), 7, 0.3);
    const n = Math.floor(w / 0.42);
    for (let k = 0; k < n; k++) {
      const q = f.at(al - w / 2 + (k + 0.5) * (w / n), y + 2.15, -0.95);
      hangingGood(S.swing, q[0], q[1], q[2], k % 3);
    }
    for (let k = 0; k < Math.floor(w * 1.6); k++) {
      const q = f.at(al - w / 2 + rnd() * w, y + 0.95, back);
      if (rnd() < 0.5) jar(S.props, q[0], q[1], q[2], rr(0.4, 0.7), pick([0x8c5a30, 0x4c6a70, 0x90786c]));
      else S.props.box(q[0], q[1] + 0.1, q[2], 0.26, 0.2, 0.26, pick(BOARDS).map((v) => v * 0.55), pick(BOARDS).map((v) => v * 0.7));
    }
    // A warm strip under the canopy, the light of the stall.
    S.glow.box(...f.at(al, y + 3.0, -1.1), f.ux ? w * 0.8 : 0.07, 0.06, f.uz ? w * 0.8 : 0.07, C(0xffc080, 2.6));
    const lq = f.at(al + w / 2 - 0.2, y + 2.3, -0.7);
    chochin(S.swing, lq[0], lq[1], lq[2], 0.28, 0xff5a40, { drop: 0.3, k: 0.03, n: 7 });
  };

  const dressDeck = (d, kind, S, avoid) => {
    const y = d.y;
    const sides = [0, 1, 2, 3];
    const open = (s) => {
      const f = sideFrame(s, 1, 1);
      return !avoid.some((o) => {
        const l = Math.hypot(o.x - d.x, o.z - d.z) || 1;
        return ((o.x - d.x) * f.nx + (o.z - d.z) * f.nz) / l > 0.55;
      });
    };
    const free = sides.filter(open);
    const F = (s) => makeFrame(d.x, d.z, d.half, d.half, s);
    // A proper rail with posts, all round, gap in the middle of each side and the route's side.
    for (const s of sides) {
      const f = F(s);
      const full = free.includes(s);
      S.props.skin = GLOSS;
      const rail = kind === 'temple' ? C(0xa89888) : C(0x8e2418);
      const dark = scale3(rail, 0.55);
      const n = Math.round((2 * f.L) / 1.9);
      let last = null;
      for (let k = 0; k <= n; k++) {
        const a = -f.L + 0.1 + (k * (2 * f.L - 0.2)) / n;
        if (Math.abs(a) < (full ? 2.4 : f.L * 0.62)) { last = null; continue; }
        const q = f.at(a, y, -0.3);
        S.props.box(q[0], y + 0.5, q[2], 0.13, 1, 0.13, dark, rail);
        S.props.box(q[0], y + 1.04, q[2], 0.18, 0.09, 0.18, C(0xb8901c));
        if (last !== null) {
          S.props.beam(f.at(last, y + 0.96, -0.3), f.at(a, y + 0.96, -0.3), 0.09, 0.08, rail);
          S.props.beam(f.at(last, y + 0.5, -0.3), f.at(a, y + 0.5, -0.3), 0.05, 0.05, dark);
          S.props.beam(f.at((last + a) / 2, y + 0.5, -0.3), f.at((last + a) / 2, y + 0.96, -0.3), 0.04, 0.04, dark);
        }
        last = a;
      }
      S.props.skin = SKIN.NONE;
    }
    // Corner lanterns everywhere.
    for (const [ax, az] of [[-1, 1], [1, -1]]) {
      const x = d.x + ax * (d.half - 0.8);
      const z = d.z + az * (d.half - 0.8);
      if (clear(x, y, z, 1.5)) toro(S.props, S.glow, x, z, 0.8, y);
    }
    // Wires overhead, so the deck has a ceiling of lights.
    const m = d.mast;
    for (const [ax, az] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const end = [d.x + ax * (d.half + 0.4), y + 5.2, d.z + az * (d.half + 0.4)];
      cableLantern(S, [m[0], m[1] - 1.2, m[2]], end, 0.3, kind === 'temple' ? 0xfff0c8 : 0xffa848, 2.8, 0.26);
    }
    const main = free[0] ?? 0;
    const alt = free[1] ?? (main + 2) % 4;
    if (kind === 'market') {
      marketStall(S, F(main), -2.9, y, 3.6);
      marketStall(S, F(main), 2.1, y, 3.2);
      marketStall(S, F(alt), -1.8, y, 4.2);
      const f = F(alt);
      for (let k = 0; k < 7; k++) {
        const q = f.at(rr(1.2, 5), y, rr(-1.6, -0.9));
        if (rnd() < 0.5) crate(S.props, q[0], y, q[2], rr(0.5, 0.85));
        else jar(S.props, q[0], y, q[2], rr(0.9, 1.5), pick([0x8c5a30, 0x4c6a70]));
      }
    } else if (kind === 'shrine') {
      // A small gate, a neon niche behind it, offerings, and smoke.
      const f = F(main);
      const q = f.at(0, y, -1.55);
      const ry = Math.atan2(f.ux, f.uz) - Math.PI / 2;
      lifted(S.props, y, () => torii(S.props, q[0], q[2], 3.6, 3.7, { ry }));
      const back = f.at(0, y, -0.55);
      S.props.box(back[0], y + 0.25, back[2], f.ux ? 2.6 : 0.8, 0.5, f.uz ? 2.6 : 0.8, C(0x47454e), C(0x6a6874));
      S.props.box(back[0], y + 1.55, back[2], f.ux ? 1.5 : 0.7, 2.1, f.uz ? 1.5 : 0.7, INK);
      S.glow.auxV = [0.12, rnd() * 50];
      const hue = NEON.magenta;
      f.panel(S.glow, -0.6, y + 0.7, -0.92, 1.2, 1.9, C(hue, 0.5), C(hue, 0.2));
      const br = C(hue, 3.2);
      f.panel(S.glow, -0.6, y + 0.7, -0.93, 1.2, 0.05, br);
      f.panel(S.glow, -0.6, y + 2.55, -0.93, 1.2, 0.05, br);
      f.panel(S.glow, -0.6, y + 0.7, -0.93, 0.05, 1.9, br);
      f.panel(S.glow, 0.55, y + 0.7, -0.93, 0.05, 1.9, br);
      glyph(S.glow, f.at(-0.42, y + 1.2, -0.94), f.u, 0.84, br);
      S.glow.auxV = [0, 0];
      steamAt.push([q[0], y + 0.1, q[2], 0.5]);
      // A rack of votive boards.
      const g = F(alt);
      for (let r = 0; r < 2; r++) {
        g.box(S.props, -2, y + 0.75 + r * 0.62, -0.9, 3.6, 0.05, 0.05, TIMBER);
        for (let k = 0; k < 9; k++) {
          const a = -3.6 + k * 0.41;
          const py = y + 0.32 + r * 0.62;
          const c = scale3(pick(BOARDS), rr(0.55, 0.9));
          g.panel(S.props, a, py, -0.88, 0.32, 0.42, c);
          glyph(S.props, g.at(a + 0.06, py + 0.08, -0.87), g.u, 0.2, C(0x7a1810));
        }
      }
      for (const a of [-3.9, -0.1]) g.box(S.props, a, y + 0.75, -0.9, 0.08, 1.5, 0.08, TIMBER);
      chochin(S.swing, ...g.at(-2, y + 2.2, -0.9), 0.34, 0xff5030, { drop: 0.5, k: 0.03 });
    } else if (kind === 'yard') {
      // Transformers, cable drums, a pipe run, and laundry somebody hung on the poles anyway.
      const f = F(main);
      for (const a of [-3.4, -1.6]) {
        const q = f.at(a, y, -1.1);
        S.props.skin = GLOSS;
        S.props.box(q[0], y + 0.75, q[2], 1.2, 1.5, 0.9, C(0x2c323a), C(0x4c5660));
        S.props.skin = SKIN.NONE;
        for (let k = 0; k < 4; k++) S.props.box(q[0], y + 0.3 + k * 0.28, q[2], 1.3, 0.05, 1, INK);
        S.glow.auxV = [0.5, rnd() * 50];
        S.glow.box(q[0], y + 1.34, q[2], 0.2, 0.08, 0.98, C(NEON.cyan, 2.6));
        S.glow.auxV = [0, 0];
      }
      const dq = f.at(2.5, y, -1.2);
      S.props.lathe(dq[0], y, dq[2], [[0.72, 0, TIMBER], [0.72, 0.1, TLIT], [0.34, 0.1, INK], [0.46, 0.42, C(0x20222a)], [0.34, 0.76, INK], [0.72, 0.76, TLIT], [0.72, 0.86, TIMBER], [0, 0.87, TIMBER]], 10);
      S.props.skin = GLOSS;
      for (const out of [-0.6, -0.85]) f.box(S.props, 0, y + 0.3 + out * -0.25, out, 2 * f.L - 1, 0.16, 0.16, C(0x46525e));
      S.props.skin = SKIN.NONE;
      const v = f.at(0.8, y + 0.4, -0.7);
      steamAt.push([v[0], v[1], v[2], 0.7]);
      const g = F(alt);
      const a0 = g.at(-4, y + 3.5, -0.6);
      const a1 = g.at(3, y + 3.5, -0.6);
      for (const a of [a0, a1]) S.props.box(a[0], y + 1.75, a[2], 0.1, 3.5, 0.1, INK);
      S.solid.beam(a0, a1, 0.03, 0.03, INK);
      for (let k = 1; k < 8; k++) {
        const t = k / 8;
        const x = a0[0] + (a1[0] - a0[0]) * t;
        const z = a0[2] + (a1[2] - a0[2]) * t;
        garment(S.swing, x, y + 3.5, z, g.u, scale3(pick(STRIPES)[k % 2], rr(0.36, 0.55)));
      }
      const bq = g.at(4.5, y, -0.5);
      blade(S.props, S.glow, bq[0], y + 1.2, bq[2], 0.9, 3, g.ux ? 'z' : 'x', NEON.cyan, null, { pole: false });
      S.props.box(bq[0], y + 2, bq[2], 0.1, 4, 0.1, INK);
    } else if (kind === 'teahouse') {
      const f = F(main);
      paperPane({ ...S, solid: S.props }, f, -1.1, y + 0.1, 1.6, 2.1, 0xffb070, { figure: true, out: -0.7 });
      paperPane({ ...S, solid: S.props }, f, 0.9, y + 0.1, 1.6, 2.1, 0xffb070, { figure: false, out: -0.7 });
      stripes(S.props, f, -0.1, 4.2, y + 2.75, y + 3.1, -1.9, pick(STRIPES), 6, -0.5);
      const g = F(alt);
      g.box(S.props, 0, y + 0.42, -1, 2.4, 0.08, 0.5, TLIT);
      for (const a of [-1, 1]) g.box(S.props, a, y + 0.2, -1, 0.1, 0.4, 0.42, TIMBER);
      const q = f.at(2.6, y, -0.9);
      S.props.lathe(q[0], y, q[2], [[0.4, 0, INK], [0.3, 0.5, C(0x3a3a48)], [0.42, 0.56, C(0x47454e)], [0.34, 0.62, INK]], 8);
      S.glow.box(q[0], y + 0.28, q[2], 0.42, 0.14, 0.42, C(0xff5a20, 2));
      steamAt.push([q[0], y + 0.6, q[2], 0.45]);
    } else if (kind === 'temple') {
      // Pale banners on poles and a bell in a frame, close under the cloud.
      for (const s of free.length ? free : [main]) {
        const f = F(s);
        for (const a of [-4, 4]) {
          const q = f.at(a, y, -0.6);
          S.props.box(q[0], y + 3, q[2], 0.1, 6, 0.1, TLIT, C(0xb8901c));
          S.props.box(q[0] + f.ux * 0.45, y + 5.9, q[2] + f.uz * 0.45, f.ux ? 1 : 0.05, 0.05, f.uz ? 1 : 0.05, TIMBER);
          banner(S.swing, q[0] + f.ux * 0.45, y + 5.85, q[2] + f.uz * 0.45, 0.8, 4, f.ux ? 'z' : 'x', C(0x140c0a), rnd() * 6, 0.01);
        }
      }
      const f = F(main);
      const q = f.at(0, y, -1.05);
      for (const a of [-1, 1]) f.box(S.props, a * 1.05, y + 1.5, -1.05, 0.16, 3, 0.16, PAL.lacquer, PAL.lacquerDark);
      f.box(S.props, 0, y + 3, -1.05, 2.8, 0.2, 0.22, PAL.lacquer);
      S.props.skin = GLOSS;
      S.props.lathe(q[0], y + 1.1, q[2], [[0.58, 0, C(0x3a3c30)], [0.5, 0.2, C(0x585a44)], [0.46, 1, C(0x4a4c3c)], [0.26, 1.42, C(0x3a3c30)], [0, 1.55, C(0x3a3c30)]], 12);
      S.props.skin = SKIN.NONE;
      // Prayer flags on the wires.
      const g = F(alt);
      for (let k = 0; k < 14; k++) {
        const a = -5 + (k * 10) / 13;
        const c = scale3(pick(STRIPES)[k % 2], 0.5);
        const pq = g.at(a, y + 4 - Math.abs(a) * -0.04, -0.2);
        S.swing.sway(y + 4, 0.02, k);
        S.swing.panel([pq[0], pq[1] - 0.5, pq[2]], g.u, 0.44, 0.5, c);
        S.swing.still();
      }
      g.box(S.props, 0, y + 4, -0.2, 10.5, 0.03, 0.03, INK);
    }
    // Under the deck: lamps between the brackets, lighting the underside.
    for (const s of sides) {
      const f = F(s);
      for (let k = -1; k <= 1; k += 2) {
        const q = f.at(k * f.L * 0.5, y - 2.4, -2.5);
        chochin(S.swing, q[0], q[1], q[2], 0.34, 0xffa040, { drop: 0.5, k: 0.02, n: 7 });
      }
    }
  };

  // ---- deck shafts: pipes, signs, windows and small balconies all the way down ----
  const dressShaft = (d, S) => {
    const ph = d.half * 0.45;
    for (let s = 0; s < 4; s++) {
      const f = makeFrame(d.x, d.z, ph, ph, s);
      S.solid.skin = GLOSS;
      f.box(S.solid, -f.L * 0.7, d.y * 0.46, 0.14, 0.2, d.y * 0.9, 0.2, C(0x46525e), C(0x5a6670));
      f.box(S.solid, f.L * 0.55, d.y * 0.46, 0.1, 0.12, d.y * 0.9, 0.12, C(0x5a4a44));
      S.solid.skin = SKIN.NONE;
      for (let y = 6; y < d.y - 4; y += rr(7, 12)) {
        const r = rnd();
        const al = rr(-f.L * 0.6, f.L * 0.6);
        if (r < 0.35) paperPane(S, f, al, y, 1.2, 1.4, 0xffa050, { figure: rnd() < 0.5, ribsX: 2, ribsY: 2, out: 0.1 });
        else if (r < 0.55) {
          f.box(S.solid, al, y, 0.42, 1.8, 0.08, 0.84, TLIT);
          f.box(S.solid, al, y + 0.45, 0.82, 1.8, 0.05, 0.05, TIMBER);
          for (let k = -2; k <= 2; k++) f.box(S.solid, al + k * 0.4, y + 0.22, 0.82, 0.04, 0.44, 0.04, TIMBER);
          const q = f.at(al - 0.4, y, 0.86);
          garment(S.swing, q[0], y + 0.42, q[2], f.u, scale3(pick(STRIPES)[0], 0.42));
        } else if (r < 0.75 && y < 75) {
          const q = f.at(al, y, 0.6);
          blade(S.solid, S.glow, q[0], y, q[2], 0.85, 2.6 + rnd() * 2, f.ux ? 'x' : 'z', pick([NEON.cyan, NEON.magenta, NEON.amber]), null);
        } else {
          f.box(S.solid, al, y, 0.14, 0.9, 0.7, 0.24, C(0x2a2e36), C(0x4c525e));
          for (let j = 0; j < 3; j++) f.box(S.solid, al, y - 0.2 + j * 0.2, 0.27, 0.8, 0.05, 0.05, C(0x12141a));
        }
      }
    }
  };

  // ---- towers: enough on each that no wall is bare, and something on every roof ----
  const dressTower = (b, S) => {
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const hx = (b.maxX - b.minX) / 2;
    const hz = (b.maxZ - b.minZ) / 2;
    const H = b.maxY;
    for (let s = 0; s < 4; s++) {
      const f = makeFrame(cx, cz, hx, hz, s);
      S.solid.skin = GLOSS;
      const top = Math.min(H - 2, 10 + rnd() * 34);
      f.box(S.solid, rr(-f.L, f.L) * 0.8, top / 2, 0.14, 0.18, top, 0.18, C(0x46525e), C(0x5a6670));
      S.solid.skin = SKIN.NONE;
      // The walls you pass close by on the climb get a lot more than the ones far out.
      const rich = level.decks.some((d) => d.y < 100 && Math.hypot(d.x - cx, d.z - cz) < 42) || Math.hypot(cx, cz) < 62;
      const n = rich ? Math.min(18, Math.floor(H / 3)) : Math.min(5, Math.floor(H / 9));
      if (rich) {
        // Pent roofs and cable runs breaking up the wall, and a long cloth down it.
        const pc = pick([C(0x4a4a64), C(0x3f6462), C(0x62485e)]);
        for (let y = 8 + rnd() * 3; y < H - 4; y += rr(7.5, 11)) {
          const a0 = rr(-f.L, 0) * 0.8;
          const a1 = rr(0, f.L) * 0.8;
          S.props.skin = SKIN.TILE;
          S.props.quad(f.at(a0, y + 0.7, 0.1), f.at(a1, y + 0.7, 0.1), f.at(a1, y, 1), f.at(a0, y, 1), scale3(pc, 0.8), scale3(pc, 0.8), scale3(pc, 1.2), scale3(pc, 1.2));
          S.props.skin = SKIN.WOOD;
          S.props.quad(f.at(a0, y, 1), f.at(a1, y, 1), f.at(a1, y - 0.18, 1), f.at(a0, y - 0.18, 1), PAL.fascia);
          S.props.quad(f.at(a1, y + 0.68, 0.1), f.at(a0, y + 0.68, 0.1), f.at(a0, y - 0.18, 1), f.at(a1, y - 0.18, 1), PAL.underLit);
          S.props.skin = SKIN.NONE;
          if (rnd() < 0.6) cable(S.solid, f.at(-f.L, y - 1.3, 0.12), f.at(f.L, y - 1.1, 0.12), 0.4, 0.05, 8);
        }
        if (H > 24 && rnd() < 0.7) {
          const y = H - 3 - rnd() * (H - 22);
          const q = f.at(rr(-f.L, f.L) * 0.7, y, 0.18);
          const c = C(pick([0x7c2820, 0x44386a, 0x28504e, 0x6a3a30]), 0.8);
          banner(S.swing, q[0], y, q[2], 1.5, 10, f.ux ? 'z' : 'x', c, rnd() * 6, 0.005);
          S.swing.sway(y, 0.005, rnd() * 6);
          for (let k = 0; k < 4; k++) glyph(S.swing, f.at(0, 0, 0).map((v, ix) => (ix === 1 ? y - 2.2 - k * 2 : q[ix] - f.u[ix] * 0.55 + (ix === 0 ? f.nx : f.nz) * 0.03)), f.u, 1.1, scale3(c, 2.6));
          S.swing.still();
        }
      }
      for (let k = 0; k < n; k++) {
        const y = rich ? 4 + (k + rnd() * 0.7) * ((H - 7) / n) : 5 + rnd() * Math.min(H - 8, 60);
        const al = rr(-f.L, f.L) * 0.8;
        const r = rnd();
        if (rich && r > 0.86 && y < 80) {
          const q = f.at(al, y, 0.6);
          blade(S.solid, S.glow, q[0], y, q[2], 0.9, 2.8 + rnd() * 2, f.ux ? 'x' : 'z', pick([NEON.cyan, NEON.magenta, NEON.amber]), null);
        } else if (r < 0.35) {
          // A lit window with someone in it.
          paperPane(S, f, al, y, 1.3, 1.5, 0xffa050, { figure: rnd() < 0.6, ribsX: 2, ribsY: 2, out: 0.1 });
        } else if (r < 0.65) {
          // A balcony a good deal too small to stand on.
          f.box(S.solid, al, y, 0.36, 1.6, 0.07, 0.7, TLIT);
          f.box(S.solid, al, y + 0.4, 0.68, 1.6, 0.05, 0.05, TIMBER);
          const q = f.at(al - 0.3, y, 0.72);
          garment(S.swing, q[0], y + 0.37, q[2], f.u, scale3(pick(STRIPES)[0], 0.42));
        } else {
          f.box(S.solid, al, y, 0.14, 0.9, 0.7, 0.24, C(0x2a2e36), C(0x4c525e));
          for (let j = 0; j < 3; j++) f.box(S.solid, al, y - 0.2 + j * 0.2, 0.27, 0.8, 0.05, 0.05, C(0x12141a));
        }
      }
    }
    // The roof: a water tank, a few boxes, a little shrine light, a mast with a red lamp.
    const r = rnd();
    const rx = cx + rr(-hx, hx) * 0.55;
    const rz = cz + rr(-hz, hz) * 0.55;
    if (hx > 5 && hz > 5 && Math.abs(rx - cx) > 2) {
      if (r < 0.4) {
        S.props.skin = SKIN.WOOD;
        S.props.lathe(rx, H + 1.5, rz, [[0.8, 0, TIMBER], [0.8, 1.4, TLIT], [0.4, 1.9, TIMBER], [0, 2, TIMBER]], 8);
        for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) S.props.box(rx + dx * 0.55, H + 0.75, rz + dz * 0.55, 0.1, 1.5, 0.1, INK);
        S.props.skin = SKIN.NONE;
      } else if (r < 0.75) {
        crate(S.props, rx, H, rz, 0.9);
        crate(S.props, rx + 1.1, H, rz + 0.2, 0.7);
        S.props.box(rx - 1.1, H + 0.4, rz, 0.9, 0.8, 0.7, C(0x2a2e36), C(0x4c525e));
      } else {
        toro(S.props, S.glow, rx, rz, 0.8, H);
      }
    }
    // A lamp under the little pavilion, so its roof isn't a black hole from below.
    if (hx > 5 && hz > 5) chochin(S.swing, cx, H + 2.6, cz, 0.36, pick([0xffa040, 0xff5a30, 0xffc070]), { drop: 0.5, k: 0.02, n: 6 });
    S.glow.auxV = [0.7, rnd() * 50];
    S.glow.box(cx + hx * 0.7, H + 3.2, cz - hz * 0.7, 0.24, 0.24, 0.24, C(0xff3020, 3));
    S.glow.auxV = [0, 0];
    S.solid.box(cx + hx * 0.7, H + 1.5, cz - hz * 0.7, 0.07, 3.2, 0.07, INK);
  };

  // ---- build ----
  for (let i = 0; i <= 2; i++) dressTier(i, layers.low);
  for (let i = 3; i <= 4; i++) dressTier(i, layers.mid);
  for (let i = 5; i <= 7; i++) dressTier(i, layers.cross);
  dressTier(8, layers.high);
  dressPerches(layers.low);

  // The streets round the back of the spire: poles, wires and lanterns, so no side is dark.
  {
    const S = layers.low;
    const poles = [];
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * 6.283 + 0.17;
      const r = 36 + (k % 3) * 3;
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      if (z > 24 && Math.abs(x) < 20) continue; // the first square has its own
      const H = 9 + (k % 4);
      S.props.box(x, H / 2, z, 0.26, H, 0.26, C(0x13121a), INK);
      S.props.box(x, H - 0.8, z, 2.6, 0.12, 0.12, INK);
      const hue = [NEON.cyan, NEON.magenta, NEON.amber][k % 3];
      if (k % 2) blade(S.solid, S.glow, x + 0.7, 2.8, z, 0.9, 3.6, 'z', hue, null);
      poles.push([x, H - 1.2, z]);
    }
    poles.forEach((p, k) => {
      const q = poles[(k + 1) % poles.length];
      // Behind the spire the wires stay and the strings of lamps go: the back streets are lit by lamps far apart.
      const behind = p[2] < 8 && q[2] < 8;
      if (Math.hypot(p[0] - q[0], p[2] - q[2]) < 22) cableLantern(S, p, q, 0.9, k % 3 ? 0xffa848 : 0xff5a30, 2.6, 0.26, 6, behind ? () => false : null);
    });
    for (const [k, color, r] of BACK_LAMPS) {
      const a = (k / 18) * 6.283 + 0.17;
      const R = 36 + (k % 3) * 3;
      const H = 9 + (k % 4);
      loneLamp(Math.sin(a) * R, H - 2.6, Math.cos(a) * R, r, color, 15, 0.8);
    }
  }

  const D = Object.fromEntries(level.decks.map((d) => [d.name, d]));
  const onRoute = { A: [{ x: 0, z: 20 }, D.B], B: [D.A, D.C], C: [D.B, { x: 7.7, z: -13 }], D: [{ x: 7.7, z: -13 }, D.E], F: [{ x: 19, z: -1 }, D.C] };
  dressDeck(D.A, 'market', layers.cross, onRoute.A);
  dressDeck(D.B, 'shrine', layers.cross, onRoute.B);
  dressDeck(D.C, 'yard', layers.cross, onRoute.C);
  dressDeck(D.F, 'teahouse', layers.cross, onRoute.F);
  dressDeck(D.D, 'temple', layers.high, onRoute.D);
  for (const d of level.decks) if (d.name !== 'E') dressShaft(d, layers.city);

  const blocks = level.boxes.filter((b) => b.kind === 'tower' || b.kind === 'mass');
  for (const b of blocks) dressTower(b, layers.city);

  // Lantern strings between the buildings, so the view outward has layers.
  const hub = blocks.filter((b) => b.maxY > 24);
  for (let i = 0; i < 34; i++) {
    const a = pick(hub);
    let c = pick(hub);
    for (let t = 0; t < 8 && (c === a || Math.hypot(c.minX - a.minX, c.minZ - a.minZ) > 40); t++) c = pick(hub);
    if (c === a) continue;
    const dist = Math.hypot(c.minX - a.minX, c.minZ - a.minZ);
    if (dist > 45) continue;
    const y0 = rr(14, Math.min(a.maxY, c.maxY) - 4);
    const face = (b, o) => [(b.minX + b.maxX) / 2 + Math.sign(o[0] - (b.minX + b.maxX) / 2) * (b.maxX - b.minX) * 0.5, y0, (b.minZ + b.maxZ) / 2 + Math.sign(o[1] - (b.minZ + b.maxZ) / 2) * (b.maxZ - b.minZ) * 0.5];
    const p0 = face(a, [c.minX, c.minZ]);
    const p1 = face(c, [a.minX, a.minZ]);
    // None of these low over the back streets, where lamps stand alone.
    cableLantern(layers.city, p0, p1, 1.4, pick([0xffa040, 0xff5a30, 0xffc070]), 3.6, 0.3, 5, p0[2] < 8 && p1[2] < 8 && y0 < 34 ? () => false : null);
  }

  return Object.values(layers);
}

// Water running off every eave below the clouds: a curtain of drips past the rail, each one
// picking up the color of the nearest light on its way down. One draw call, all in the shader.
export function makeDrips(level, U) {
  const pts = [];
  const lip = (cx, cz, hx, hz, y, step) => {
    for (const [ax, az, len, ux, uz] of [[-hx, hz, 2 * hx, 1, 0], [hx, hz, 2 * hz, 0, -1], [hx, -hz, 2 * hx, -1, 0], [-hx, -hz, 2 * hz, 0, 1]]) {
      const n = Math.floor(len / step);
      for (let k = 0; k < n; k++) {
        const t = (k + rnd() * 0.8) * step;
        pts.push(cx + ax + ux * t, y, cz + az + uz * t, rnd());
      }
    }
  };
  for (let i = 1; i <= 8; i++) {
    const h = 26 - i * 1.35;
    const over = 2.6 + h * 0.08;
    lip(0, 0, h + over - 0.1, h + over - 0.1, i * 12 - 1.9, 0.5);
  }
  for (const d of level.decks) if (d.y < 100) lip(d.x, d.z, d.half + 3.1, d.half + 3.1, d.y - 2, 0.55);
  const n = pts.length / 4;
  const pos = new Float32Array(n * 3);
  const aS = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos.set([pts[i * 4], pts[i * 4 + 1], pts[i * 4 + 2]], i * 3);
    aS[i] = pts[i * 4 + 3];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aS', new THREE.BufferAttribute(aS, 1));
  // A drip is one small dab of whatever light it's falling through.
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: U.time, uGlow: U.glow, uRainK: U.rainK, uFog: U.fogColor },
    vertexShader: `
      attribute float aS;uniform float uTime,uRainK;uniform highp sampler3D uGlow;uniform vec3 uFog;varying vec3 vC;varying float vA;
      void main(){
        float a=fract(uTime*(.34+aS*.3)+aS*17.);
        vec3 p=position;
        p.y-=a*a*11.;
        vec3 gl=texture(uGlow,vec3(p.xz/250.+.5,clamp(p.y/112.,0.,1.))).rgb;
        vC=min(uFog*.8+.14+gl*3.,vec3(.8));
        vA=(.3+.35*aS)*smoothstep(0.,.05,a)*(1.-a)*(.45+.55*uRainK);
        vec4 mv=viewMatrix*vec4(p,1.);
        gl_PointSize=clamp(90./max(-mv.z,1.),1.5,5.);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: 'varying vec3 vC;varying float vA;void main(){vec2 p=gl_PointCoord-.5;float w=.3-.3*p.y-p.y*p.y*.8;if(abs(p.x)>w*.9)discard;gl_FragColor=vec4(vC*(.8+.5*(p.x+p.y)),vA);}',
  }));
  m.frustumCulled = false;
  return m;
}

// Tiny windows of the middle distance: thousands of points, one draw call, twinkling
// through the air so the view outward always has something alive in it.
export function makeTwinkles(U) {
  const N = 2600;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 4);
  const hues = [new THREE.Color(0xffb060), new THREE.Color(0xffd8a0), new THREE.Color(0x48e8f0), new THREE.Color(0xff50c0), new THREE.Color(0xff7040)];
  for (let i = 0; i < N; i++) {
    const a = rnd() * 6.283;
    const d = 125 + rnd() * 240;
    pos.set([Math.sin(a) * d, 2 + rnd() * rnd() * 110, Math.cos(a) * d], i * 3);
    const c = hues[rnd() < 0.72 ? Math.floor(rnd() * 2) : 2 + Math.floor(rnd() * 3)];
    col.set([c.r, c.g, c.b, rnd() * 6.283], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aC', new THREE.BufferAttribute(col, 4));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: U.time, uPx: { value: 1 }, uFog: U.fogColor, uFar: U.fogFar },
    vertexShader: `
      attribute vec4 aC;uniform float uTime,uPx,uFar;varying vec3 vC;varying float vA;
      void main(){
        vec4 mv=viewMatrix*vec4(position,1.);
        float d=-mv.z;
        vC=aC.rgb;
        float tw=.72+.28*sin(uTime*(.3+fract(aC.a)*.9)+aC.a*9.);
        vA=tw*(1.-smoothstep(uFar*.9,uFar*2.2,d));
        gl_PointSize=clamp(520.*uPx/max(d,1.),1.5,4.5);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: 'varying vec3 vC;varying float vA;void main(){vec2 p=gl_PointCoord-.5;if(abs(p.x)>.34)discard;gl_FragColor=vec4(vC*1.15,vA);}',
  }));
  m.frustumCulled = false;
  return m;
}
