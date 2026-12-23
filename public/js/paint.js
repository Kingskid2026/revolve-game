// Hand-painted surfaces, drawn once at load onto small canvases and stacked into one
// array texture. Colors are multipliers on the world's vertex colors, so a single wood
// or plaster reads pastel on one building and ink on the next. Alpha holds ink hatching,
// which the world's shader only lets show in the half-light.
import * as THREE from 'three';

export const SKIN = { NONE: 0, PLASTER: 1, WOOD: 2, TILE: 3, STONE: 4, PAPER: 5, BOARD: 6, GLOSS: 7 };
const SIZE = 256;

let seed = 4711;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const rr = (a, b) => a + (b - a) * rnd();

// Anything drawn near an edge is drawn again on the far side, so every layer tiles.
function tiled(x, draw) {
  for (const dx of [-SIZE, 0, SIZE]) {
    for (const dy of [-SIZE, 0, SIZE]) {
      x.save();
      x.translate(dx, dy);
      draw();
      x.restore();
    }
  }
}

const blot = (x, px, py, r, style) => {
  x.fillStyle = style;
  x.beginPath();
  // A lumpy dab of a loaded brush, not a circle.
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = r * (0.72 + 0.5 * Math.sin(a * 3 + px) * Math.sin(a * 2 + py));
    x[i ? 'lineTo' : 'moveTo'](px + Math.cos(a) * k, py + Math.sin(a) * k);
  }
  x.fill();
};

function plaster(x) {
  x.fillStyle = '#e4dfd8';
  x.fillRect(0, 0, SIZE, SIZE);
  // Broad, overlapping washes, a little warm and a little cool.
  const washes = ['rgba(255,226,214,.34)', 'rgba(206,222,236,.3)', 'rgba(232,214,240,.24)', 'rgba(150,140,140,.16)'];
  for (let i = 0; i < 46; i++) {
    const px = rnd() * SIZE;
    const py = rnd() * SIZE;
    const r = rr(14, 60);
    const c = washes[i % washes.length];
    tiled(x, () => blot(x, px, py, r, c));
  }
  // Rain stains running down from the top of every wall.
  for (let i = 0; i < 22; i++) {
    const px = rnd() * SIZE;
    const w = rr(2, 11);
    const y0 = rnd() * SIZE;
    const len = rr(40, 180);
    const g = x.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, 'rgba(48,46,60,.3)');
    g.addColorStop(1, 'rgba(48,46,60,0)');
    x.fillStyle = g;
    for (const dy of [-SIZE, 0]) x.fillRect(px, y0 + dy, w, len);
  }
  // Fallen patches, with a dry ink edge.
  for (let i = 0; i < 5; i++) {
    const px = rnd() * SIZE;
    const py = rnd() * SIZE;
    const r = rr(7, 16);
    tiled(x, () => {
      blot(x, px, py, r, 'rgba(110,92,88,.62)');
      x.strokeStyle = 'rgba(24,20,30,.55)';
      x.lineWidth = 1;
      x.stroke();
    });
  }
  // Hairline cracks.
  x.strokeStyle = 'rgba(20,18,28,.5)';
  x.lineWidth = 0.8;
  for (let i = 0; i < 9; i++) {
    let px = rnd() * SIZE;
    let py = rnd() * SIZE;
    let a = rnd() * 6.28;
    x.beginPath();
    x.moveTo(px, py);
    for (let k = 0; k < 9; k++) {
      a += rr(-0.8, 0.8);
      px += Math.cos(a) * rr(4, 11);
      py += Math.sin(a) * rr(4, 11);
      x.lineTo(px, py);
    }
    x.stroke();
  }
}

function grain(x, x0, w, tone) {
  x.strokeStyle = `rgba(14,10,14,${tone})`;
  const lines = Math.ceil(w / 2.6);
  for (let i = 0; i < lines; i++) {
    const px = x0 + rnd() * w;
    const ph = rnd() * 6.28;
    const amp = rr(0.4, 2.2);
    x.lineWidth = rr(0.4, 1.3);
    x.beginPath();
    x.moveTo(px + Math.sin(ph) * amp, 0);
    for (let y = 16; y <= SIZE; y += 16) x.lineTo(px + Math.sin(ph + (y / SIZE) * 6.283) * amp, y);
    x.stroke();
  }
}

function wood(x) {
  const planks = 4;
  const w = SIZE / planks;
  for (let i = 0; i < planks; i++) {
    const t = rr(0.74, 1.08);
    x.fillStyle = `rgb(${Math.round(226 * t)},${Math.round(204 * t)},${Math.round(186 * t)})`;
    x.fillRect(i * w, 0, w, SIZE);
    grain(x, i * w, w, 0.34);
    // A knot, with the grain's rings around it.
    if (rnd() < 0.7) {
      const kx = i * w + rr(10, w - 10);
      const ky = rnd() * SIZE;
      x.strokeStyle = 'rgba(14,10,14,.5)';
      for (let r = 2; r < 9; r += 2.3) {
        x.lineWidth = 0.8;
        x.beginPath();
        x.ellipse(kx, ky, r * 0.7, r * 1.5, 0, 0, 6.283);
        x.stroke();
      }
    }
    // Water darkening from one end, the way old timber goes.
    const g = x.createLinearGradient(0, 0, 0, SIZE);
    g.addColorStop(0, 'rgba(20,16,24,0)');
    g.addColorStop(rnd() * 0.5 + 0.3, 'rgba(20,16,24,.05)');
    g.addColorStop(1, 'rgba(20,16,24,0)');
    x.fillStyle = g;
    x.fillRect(i * w, 0, w, SIZE);
    x.fillStyle = 'rgba(8,6,10,.85)';
    x.fillRect(i * w, 0, 2, SIZE);
  }
}

// Horizontal weatherboards, for the walls that aren't plaster.
function board(x) {
  x.save();
  x.translate(SIZE, 0);
  x.rotate(Math.PI / 2);
  wood(x);
  x.restore();
  // Each board's lower lip throws a shadow on the next.
  const rows = 4;
  for (let i = 0; i < rows; i++) {
    const g = x.createLinearGradient(0, (i * SIZE) / rows, 0, (i * SIZE) / rows + 16);
    g.addColorStop(0, 'rgba(8,6,12,.55)');
    g.addColorStop(1, 'rgba(8,6,12,0)');
    x.fillStyle = g;
    x.fillRect(0, (i * SIZE) / rows, SIZE, 16);
  }
}

// Round tiles in overlapping courses: pale crown, ink gutter, moss and repairs.
function tile(x) {
  x.fillStyle = '#b8b4c0';
  x.fillRect(0, 0, SIZE, SIZE);
  const cols = 6;
  const rows = 6;
  const cw = SIZE / cols;
  const rh = SIZE / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = c * cw;
      const py = r * rh;
      const t = rr(0.8, 1.12);
      const g = x.createLinearGradient(px, 0, px + cw, 0);
      g.addColorStop(0, 'rgb(36,32,44)');
      g.addColorStop(0.22, `rgb(${Math.round(170 * t)},${Math.round(168 * t)},${Math.round(182 * t)})`);
      g.addColorStop(0.5, `rgb(${Math.round(244 * t)},${Math.round(240 * t)},${Math.round(236 * t)})`);
      g.addColorStop(0.78, `rgb(${Math.round(150 * t)},${Math.round(148 * t)},${Math.round(166 * t)})`);
      g.addColorStop(1, 'rgb(36,32,44)');
      x.fillStyle = g;
      x.fillRect(px, py, cw, rh);
      // The lip of the course above.
      x.fillStyle = 'rgba(8,6,12,.75)';
      x.beginPath();
      x.ellipse(px + cw / 2, py + 1, cw * 0.5, rh * 0.2, 0, 0, Math.PI);
      x.fill();
      // Moss in the wet ones.
      if (rnd() < 0.2) blot(x, px + cw * rr(0.2, 0.8), py + rh * rr(0.3, 0.9), rr(3, 8), 'rgba(92,132,110,.6)');
      // A patched tile, hand-placed.
      if (rnd() < 0.08) {
        x.fillStyle = 'rgba(214,156,136,.42)';
        x.fillRect(px + 2, py + 2, cw - 4, rh - 3);
      }
    }
  }
}

function stone(x) {
  x.fillStyle = '#cfcbd0';
  x.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 700; i++) {
    x.fillStyle = rnd() < 0.5 ? `rgba(30,28,38,${rr(0.04, 0.2)})` : `rgba(255,250,244,${rr(0.04, 0.22)})`;
    const r = rr(0.5, 2.2);
    x.fillRect(rnd() * SIZE, rnd() * SIZE, r, r);
  }
  for (let i = 0; i < 16; i++) {
    const px = rnd() * SIZE;
    const py = rnd() * SIZE;
    const r = rr(6, 28);
    tiled(x, () => blot(x, px, py, r, i % 3 ? 'rgba(70,74,80,.16)' : 'rgba(96,130,112,.22)'));
  }
  x.strokeStyle = 'rgba(14,12,18,.8)';
  x.lineWidth = 1.6;
  const rows = 3;
  for (let r = 0; r < rows; r++) {
    const y = (r * SIZE) / rows;
    x.beginPath();
    x.moveTo(0, y);
    x.lineTo(SIZE, y);
    x.stroke();
    const n = 2 + (r % 2);
    for (let c = 0; c < n; c++) {
      const px = ((c + (r % 2) * 0.5) * SIZE) / n;
      x.beginPath();
      x.moveTo(px, y);
      x.lineTo(px, y + SIZE / rows);
      x.stroke();
    }
  }
}

// Lit paper over a fine grid of bars. Used on anything glowing from behind.
function paper(x) {
  x.fillStyle = '#f4efe6';
  x.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 26; i++) {
    const px = rnd() * SIZE;
    const py = rnd() * SIZE;
    const r = rr(14, 50);
    tiled(x, () => blot(x, px, py, r, 'rgba(226,200,172,.32)'));
  }
  x.lineWidth = 0.7;
  x.strokeStyle = 'rgba(120,96,80,.3)';
  for (let i = 0; i < 90; i++) {
    const px = rnd() * SIZE;
    const py = rnd() * SIZE;
    const a = rnd() * 6.28;
    x.beginPath();
    x.moveTo(px, py);
    x.lineTo(px + Math.cos(a) * rr(4, 18), py + Math.sin(a) * rr(4, 18));
    x.stroke();
  }
  x.fillStyle = 'rgba(30,18,16,.78)';
  const n = 4;
  for (let i = 0; i < n; i++) {
    x.fillRect((i * SIZE) / n - 2, 0, 4, SIZE);
    x.fillRect(0, (i * SIZE) / n - 2, SIZE, 4);
  }
}

export function makePaint() {
  const painters = [plaster, wood, tile, stone, paper, board];
  const data = new Uint8Array(SIZE * SIZE * 4 * painters.length);
  // Diagonal ink hatching, kept in alpha. Two directions, loose, like a nib.
  const hatch = document.createElement('canvas');
  hatch.width = hatch.height = SIZE;
  const hx = hatch.getContext('2d', { willReadFrequently: true });
  hx.fillStyle = '#fff';
  hx.fillRect(0, 0, SIZE, SIZE);
  hx.strokeStyle = '#000';
  for (let i = 0; i < 26; i++) {
    const off = (i / 26) * SIZE * 2 - SIZE + rr(-2, 2);
    for (const dx of [-SIZE, 0, SIZE]) {
      hx.lineWidth = rr(1, 2.4);
      hx.beginPath();
      hx.moveTo(off + dx, 0);
      hx.lineTo(off + dx + SIZE, SIZE);
      hx.stroke();
    }
  }
  const ha = hx.getImageData(0, 0, SIZE, SIZE).data;
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const x = c.getContext('2d', { willReadFrequently: true });
  painters.forEach((p, layer) => {
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, SIZE, SIZE);
    p(x);
    const px = x.getImageData(0, 0, SIZE, SIZE).data;
    const off = layer * SIZE * SIZE * 4;
    for (let i = 0; i < SIZE * SIZE; i++) {
      data[off + i * 4] = px[i * 4];
      data[off + i * 4 + 1] = px[i * 4 + 1];
      data[off + i * 4 + 2] = px[i * 4 + 2];
      data[off + i * 4 + 3] = ha[i * 4];
    }
  });
  const tex = new THREE.DataArrayTexture(data, SIZE, SIZE, painters.length);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
