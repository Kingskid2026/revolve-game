// The climb, as pure data. The server collides against it and the client predicts
// against it and draws it. A colossal pagoda spire stands at the origin, rising
// through three bands: dark street, amber haze, and open sky above the clouds.
const polar = (a, d) => ({ x: d * Math.sin(a), z: d * Math.cos(a) });

export const TIER_H = 12;
export const TIERS = 15;
export const tierHalf = (i) => 26 - i * 1.35;
export const bodyHalf = (i) => tierHalf(i) * 0.6;

// How each kind of curved roof is shaped. The sim collides with exactly this surface and
// public/js/world.js draws it from these same numbers, so the feet stay on the tiles.
// Change a roof's shape here, never in world.js.
export const ROOF = {
  spire: (h) => ({ over: 2.6 + h * 0.08, drop: 1.7, lift: 2.1, rows: 4, corrugate: 0.07, fasciaH: 0.32, skin: 0.3 }),
  deck: { over: 3.2, drop: 1.9, lift: 2.4, rows: 4, corrugate: 0.07, fasciaH: 0.32, skin: 0.3 },
  deckSkirt: { over: 2.5, drop: 1.1, lift: 1.1, rows: 2, corrugate: 0.05, fasciaH: 0.22, skin: 0.3 },
  towerCrown: { over: 2.6, drop: 1.5, lift: 1.9, rows: 2, corrugate: 0.05, fasciaH: 0.32, skin: 0.3 },
  towerEave: { over: 2.2, drop: 1.1, lift: 1.1, rows: 2, corrugate: 0, fasciaH: 0.22, skin: 0.3 },
  pavilion: { over: 2.2, drop: 1.1, lift: 1.3, rows: 2, corrugate: 0.05, fasciaH: 0.32, skin: 0.3 },
  canopy: (reach) => ({ over: reach + 0.9, drop: 0.7, lift: 0.3, rows: 2, corrugate: 0.03, fasciaH: 0.1, skin: 0.05 }),
};

const boxes = [];
// A curved roof: a skirt running out and down from a rectangle's edge. cap means the
// rectangle itself is part of the roof, for the ones with no deck in the middle.
const roofs = [];
const addRoof = (cx, cz, hx, hz, y, s, cap = false) => {
  roofs.push({ cx, cz, hx, hz, y, over: s.over, drop: s.drop, lift: s.lift, rows: s.rows, fascia: s.fasciaH, skin: s.skin, crown: s.corrugate / 2, cap });
};
const add = (kind, cx, cz, hx, hz, minY, maxY, extra = {}) => {
  const b = { kind, minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz, minY, maxY, ...extra };
  boxes.push(b);
  return b;
};

// Deterministic so server and client build the same city.
let seed = 19720503;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

// Street floor and the edge of the map.
add('street', 0, 0, 125, 125, -2, 0);
for (const [cx, cz, hx, hz] of [[0, 125, 125, 2], [0, -125, 125, 2], [125, 0, 2, 125], [-125, 0, 2, 125]]) {
  add('wall', cx, cz, hx, hz, 0, 400, { hidden: true });
}

// The spire: a slab you can stand on at each floor, and a body above it.
for (let i = 0; i < TIERS; i++) {
  const y = i * TIER_H;
  const h = tierHalf(i);
  if (i > 0) {
    add('slab', 0, 0, h, h, y - 1, y, { tier: i });
    addRoof(0, 0, h, h, y - 0.15, ROOF.spire(h));
  }
  if (i < TIERS - 1) add('body', 0, 0, bodyHalf(i), bodyHalf(i), y, y + TIER_H - 1, { tier: i });
}

// Satellite pagodas: narrow towers whose decks carry the route across the gaps.
export const DECKS = [
  { name: 'A', angle: 0.55, dist: 44, y: 57, half: 6.5 },
  { name: 'B', angle: 1.25, dist: 48, y: 65, half: 6 },
  { name: 'C', angle: 2.0, dist: 45, y: 74, half: 6.5 },
  { name: 'D', angle: 3.3, dist: 42, y: 95, half: 6 },
  { name: 'E', angle: 4.1, dist: 45, y: 107, half: 6 },
  // Off the route: a smaller roof that cuts the corner from the spire's fourth roof to C.
  { name: 'F', angle: 1.66, dist: 36, y: 62, half: 4.5 },
];
for (const d of DECKS) {
  const p = polar(d.angle, d.dist);
  d.x = p.x;
  d.z = p.z;
  add('deck', p.x, p.z, d.half, d.half, d.y - 1, d.y);
  const ph = d.half * 0.45;
  add('pillar', p.x, p.z, ph, ph, 0, d.y - 1);
  addRoof(p.x, p.z, d.half, d.half, d.y - 0.15, ROOF.deck);
  // Eaves stepping down the shaft.
  for (let k = 1; k <= 4; k++) {
    const yy = d.y - 1 - k * 11;
    if (yy < 10) break;
    addRoof(p.x, p.z, ph + 0.1, ph + 0.1, yy, ROOF.deckSkirt);
  }
}

// Boss arena: stone rafts around the top of the spire.
export const RAFTS = [];
for (let k = 0; k < 6; k++) {
  const p = polar((k * Math.PI) / 3 + 0.3, 29);
  const y = 141 + (k % 2) * 7;
  RAFTS.push({ x: p.x, y, z: p.z });
  add('raft', p.x, p.z, 5.5, 5.5, y - 1.5, y);
}

// A block of the city with pagoda floors and a little pavilion on top, all of it landable.
// It has its own random stream, so the city's layout doesn't depend on it.
let eaveSeed = 90210;
const eaveRnd = () => {
  eaveSeed = (eaveSeed * 1664525 + 1013904223) >>> 0;
  return eaveSeed / 4294967296;
};
const dressedBlock = (b) => {
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const hx = (b.maxX - b.minX) / 2;
  const hz = (b.maxZ - b.minZ) / 2;
  const H = b.maxY;
  const every = 14 + eaveRnd() * 6;
  b.eaves = [];
  for (let y = every; y < H - 6; y += every) {
    b.eaves.push(y);
    addRoof(cx, cz, hx + 0.1, hz + 0.1, y, ROOF.towerEave);
  }
  addRoof(cx, cz, hx, hz, H - 0.1, ROOF.towerCrown);
  const ch = Math.min(hx, hz) * 0.26;
  b.pavilion = ch;
  add('cap', cx, cz, ch, ch, H + 3.75, H + 4);
  addRoof(cx, cz, ch, ch, H + 4, ROOF.pavilion);
  for (const [ax, az] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) add('post', cx + ax * ch, cz + az * ch, 0.1, 0.1, H, H + 3.75);
};

// The surrounding city: silhouettes in the fog, and things to hook for fun.
const towers = [];
for (let i = 0; i < 64; i++) {
  const a = rnd() * Math.PI * 2;
  const d = 68 + rnd() * 50;
  const hx = 5 + rnd() * 8;
  const hz = 5 + rnd() * 8;
  const p = polar(a, d);
  if (Math.hypot(p.x, p.z - 70) < 18) continue; // keep the start clear
  const h = 22 + rnd() * rnd() * 90;
  towers.push({ x: p.x, z: p.z, hx, hz, h });
  dressedBlock(add('tower', p.x, p.z, hx, hz, 0, h));
}

// The left wall of the opening street. The world dresses these, so they must be solid.
for (const [cx, cz, hx, hz, h] of [[-30, 74, 11, 7, 46], [-28, 60, 9, 6, 62], [-44, 62, 8, 9, 36], [-38, 46, 7, 6, 28]]) {
  dressedBlock(add('mass', cx, cz, hx, hz, 0, h));
}

// Street clutter near the start.
for (const [x, z, hx, hz, h] of [
  [-9, 58, 2.4, 1.4, 1.4], [8, 54, 1.6, 2.6, 1.4], [-13, 46, 1.4, 1.4, 2.8], [12, 42, 2.8, 1.5, 1.4],
  [-5, 36, 1.5, 1.5, 1.2], [15, 34, 1.5, 1.5, 3.2], [-16, 33, 2.5, 1.5, 1.6], [4, 64, 1.4, 1.4, 1],
]) {
  add('stall', x, z, hx, hz, 0, h);
  addRoof(x, z, 0.05, 0.05, h + 2.6, ROOF.canopy(Math.max(hx, hz)), true);
}

const ringPoint = (angle, i, r) => ({ ...polar(angle, r), y: i * TIER_H });

// Each section ends at a lantern, a checkpoint. capY is a ceiling that holds
// until the section is cleared, so a fight can't be skipped.
export const SECTIONS = [
  { name: 'Rainstreet', lantern: { x: 0, y: 0, z: 38 }, capY: 9, drones: 3, spawnAt: { x: 0, y: 3, z: 36 }, caches: [{ x: -6, y: 0, z: 52 }, { x: 7, y: 0, z: 46 }], hint: 'Kill what comes for you. Left-click to strike.' },
  { name: 'The Eaves', lantern: { ...ringPoint(0, 4, 16.5) }, capY: 58, drones: 4, spawnAt: { x: 0, y: 51, z: 18 }, caches: [{ x: -8, y: 24, z: 19 }, { x: 8, y: 36, z: 18 }], hint: 'Hold right-click on a roof edge. It lifts you over.' },
  { name: 'The Crossing', lantern: { ...ringPoint(2.6, 7, 15) }, capY: 93, drones: 5, spawnAt: { x: 7.7, y: 87, z: -13 }, caches: [{ x: DECKS[0].x, y: DECKS[0].y, z: DECKS[0].z }, { x: DECKS[2].x, y: DECKS[2].y, z: DECKS[2].z }], hint: 'Let go mid-swing to keep your speed. Harpoon a falling friend to catch them.' },
  { name: 'Through the Clouds', lantern: { ...ringPoint(4.7, 10, 10.4) }, capY: 129, drones: 0, caches: [{ x: DECKS[3].x, y: DECKS[3].y, z: DECKS[3].z }, { x: DECKS[4].x, y: DECKS[4].y, z: DECKS[4].z }], hint: 'Keep climbing.' },
  { name: 'The Coil', lantern: { ...ringPoint(0, 12, 8) }, capY: 160, drones: 0, boss: true, caches: [{ x: RAFTS[0].x, y: RAFTS[0].y, z: RAFTS[0].z }, { x: RAFTS[3].x, y: RAFTS[3].y, z: RAFTS[3].z }], hint: 'Harpoon the Coil. Ride it. Break the glowing plates.' },
  { name: 'The Summit', lantern: { x: 0, y: (TIERS - 1) * TIER_H, z: 4 }, capY: 1000, drones: 0, summit: true, caches: [], hint: 'Reach the top together.' },
];

// Hook targets a scripted climber follows, in order. Tests use it to prove the
// route can be climbed, and the bot uses the stand points to catch up.
const edge = (i) => ({ x: 0, y: (i * TIER_H) - 0.5, z: tierHalf(i) });
const deckEdge = (d, fx, fz) => {
  const len = Math.hypot(fx - d.x, fz - d.z);
  const ux = (fx - d.x) / len;
  const uz = (fz - d.z) / len;
  // The point on the deck's side facing where we come from.
  const k = d.half / Math.max(Math.abs(ux), Math.abs(uz));
  return { x: d.x + ux * k, y: d.y - 0.5, z: d.z + uz * k };
};
export const ROUTE = [
  { section: 0, stand: { x: 0, y: 0, z: 38 } },
  { section: 1, hook: edge(1), stand: { x: 0, y: 12, z: 23 } },
  { section: 1, hook: edge(2), stand: { x: 0, y: 24, z: 21.5 } },
  { section: 1, hook: edge(3), stand: { x: 0, y: 36, z: 20 } },
  { section: 1, hook: edge(4), stand: { x: 0, y: 48, z: 18.5 } },
  { section: 2, hook: deckEdge(DECKS[0], 0, 20), stand: { x: DECKS[0].x, y: DECKS[0].y, z: DECKS[0].z } },
  { section: 2, hook: deckEdge(DECKS[1], DECKS[0].x, DECKS[0].z), stand: { x: DECKS[1].x, y: DECKS[1].y, z: DECKS[1].z } },
  { section: 2, hook: deckEdge(DECKS[2], DECKS[1].x, DECKS[1].z), stand: { x: DECKS[2].x, y: DECKS[2].y, z: DECKS[2].z } },
  { section: 2, hook: { x: tierHalf(7) * 0.82, y: 83.5, z: -tierHalf(7) }, stand: { ...ringPoint(2.6, 7, 15) } },
  { section: 3, hook: deckEdge(DECKS[3], 7.7, -13), stand: { x: DECKS[3].x, y: DECKS[3].y, z: DECKS[3].z } },
  { section: 3, hook: deckEdge(DECKS[4], DECKS[3].x, DECKS[3].z), stand: { x: DECKS[4].x, y: DECKS[4].y, z: DECKS[4].z } },
  { section: 3, hook: { x: -tierHalf(10), y: 119.5, z: -1 }, stand: { ...ringPoint(4.7, 10, 10.4) } },
  { section: 4, hook: { x: -tierHalf(11), y: 131.5, z: 1 }, stand: { x: -8.8, y: 132, z: 8 } },
  { section: 4, hook: { x: 0, y: 143.5, z: tierHalf(12) }, stand: { ...ringPoint(0, 12, 8) } },
  { section: 5, hook: { x: 0, y: 155.5, z: tierHalf(13) }, stand: { x: 0, y: 156, z: 7.5 } },
  { section: 5, hook: { x: 0, y: 167.5, z: tierHalf(14) }, stand: { x: 0, y: 168, z: 4 } },
];

// Optional ways up. Nothing on the route depends on them.
// A timber stair up the east face of the Eaves: stepped blocks standing just past each
// roof's lip, a jump apart. Climbed with bare hands, it saves every harpoon round.
const STAIR_Z = [-4.2, -1, 2.2];
const stairs = [];
for (let i = 0; i < 4; i++) {
  const next = ROOF.spire(tierHalf(i + 1));
  const lip = tierHalf(i + 1) + next.over;
  const lipTop = (i + 1) * TIER_H - 0.15 - next.drop + next.corrugate / 2;
  // On the street the first step is a jump from the ground. Higher up, from the roof below.
  const start = i === 0 ? 0 : i * TIER_H - 0.15 - ROOF.spire(tierHalf(i)).drop;
  const n = 3;
  const x = lip + 1.4;
  const shelves = [];
  for (let k = 0; k < n; k++) {
    const top = start + ((lipTop - start) * (k + 1)) / (n + 1);
    // Each flight stands clear of the one above it, or that one would be a low ceiling.
    const z = STAIR_Z[k] + (i % 2 ? 10 : 0);
    // Solid to the roof below, so a wall to grab and nothing to run under and fall off behind.
    add('perch', x, z, 1, 1.25, Math.max(0, start - 0.6), top);
    shelves.push({ x, y: top, z });
  }
  stairs.push({ start: { x: lip + 0.9, y: start, z: STAIR_Z[0] - 2.6 + (i % 2 ? 10 : 0) }, shelves, lip: { x: lip - 0.8, y: lipTop, z: shelves[n - 1].z }, section: 1 });
}
export const SHORTCUTS = [
  ...stairs.map((s, i) => ({ name: `Eaves stair ${i + 1}`, kind: 'hands', ...s })),
  { name: 'Crossing cut', kind: 'hooks', section: 2, from: { x: 19, y: 48, z: -1 }, via: 5, to: 2 },
];

export const ZONES = [
  { index: 0, name: 'Neon Shrine', palette: 'darkNeon', minY: -10 },
  { index: 1, name: 'Lantern Steps', palette: 'pastelNeon', minY: 52 },
  { index: 2, name: 'Open Sky', palette: 'skyRelease', minY: 112 },
];
export const zoneAt = (y) => {
  let z = ZONES[0];
  for (const o of ZONES) if (y >= o.minY) z = o;
  return z;
};

export const SPAWN = { x: 0, y: 0, z: 72, yaw: Math.PI };

// ---------- what hangs in the air ----------
// Chains and strings of lanterns. public/js/world.js draws them from these. Nobody stands on them,
// so a player goes through; anything that flies keeps off them (shared/surface.js). Each is a
// sagging curve from a to c, bowed through m (the curve world.js draws), r thick round its middle,
// or a lantern: a ball at a, r round.
// The colossal chains from the spire out past the fog: [reach, rise, sag], the painter's own random
// draws, kept as they came out so the chains are where they've always been.
const BIG_CHAINS = [
  [264.0059641934931, 27.21730598807335, 16.780816258629784],
  [211.62228886038065, 18.625381464138627, 18.317970708943903],
  [247.27925872430205, 17.506753351539373, 12.814667747588828],
  [279.6192626655102, 30.036873077973723, 16.760637453291565],
  [210.50268353894353, 53.10154890269041, 18.90424317563884],
  [204.4137066230178, 25.951058255508542, 12.054230585694313],
  [220.35790739580986, 26.34672414138913, 11.099937048042193],
  [225.24003721773622, 39.91764512471855, 14.981136736925691],
  [233.34793770685792, 21.448472753167152, 15.174241505330428],
];
const hung = [];
const sagCurve = (kind, a, c, sag, r) => {
  hung.push({ kind, a, c, sag, m: [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - sag * 2, (a[2] + c[2]) / 2], r });
};
export const sagPoint = (h, t) => {
  const i = 1 - t;
  return [i * i * h.a[0] + 2 * i * t * h.m[0] + t * t * h.c[0], i * i * h.a[1] + 2 * i * t * h.m[1] + t * t * h.c[1], i * i * h.a[2] + 2 * i * t * h.m[2] + t * t * h.c[2]];
};
BIG_CHAINS.forEach(([reach, rise, sag], i) => {
  const a = (i / 9) * Math.PI * 2 + 0.3;
  const yy = 54 + i * 5;
  const half = bodyHalf(Math.min(Math.floor(yy / TIER_H), 13));
  // Links 1.25 wide, turned 90 degrees each to the next: round, about that across.
  sagCurve('colossal', [Math.sin(a) * half, yy, Math.cos(a) * half], [Math.sin(a + 0.12) * reach, yy + rise, Math.cos(a + 0.12) * reach], sag, 0.66);
});
// From each deck's mast: a string of lanterns to the spire, and a chain and a cable on to the next deck.
// The mast stands at the deck's corner nearest the spire.
for (const d of DECKS) {
  const q = Math.atan2(d.x, d.z);
  d.mast = [d.x - Math.sign(Math.sin(q)) * (d.half - 0.6), d.y + 8.5, d.z - Math.sign(Math.cos(q)) * (d.half - 0.6)];
}
DECKS.forEach((d, i) => {
  const a = d.mast;
  const q = Math.atan2(a[0], a[2]);
  const tier = Math.round(a[1] / TIER_H);
  const half = tierHalf(Math.min(tier, TIERS - 1));
  sagCurve('cable', a, [Math.sin(q) * half, tier * TIER_H, Math.cos(q) * half], 3.6, 0.1);
  const s = hung[hung.length - 1];
  // Six paper lanterns hang a metre under it.
  for (let k = 1; k < 7; k++) {
    const p = sagPoint(s, k / 7);
    hung.push({ kind: 'lantern', a: [p[0], p[1] - 1, p[2]], r: 0.62 });
  }
  const n = DECKS[i + 1]?.mast;
  if (n) {
    sagCurve('chain', [a[0], a[1] - 2, a[2]], [n[0], n[1] - 2, n[2]], 5, 0.24);
    sagCurve('cable', a, n, 6, 0.08);
  }
});
// The huge cloth banners hanging off the spire's eaves into the haze, from the fourth roof to the
// ninth: two on each, 3.2 m wide and 17 m long, out past the eave on alternate sides. Cloth, not a
// wall, but a flyer that went through one would look like it had. Three hanging lines each, so a
// flyer keeps off the whole width of it.
export const BANNERS = [];
const sideOf = (s) => [[0, 1, 1, 0], [1, 0, 0, -1], [0, -1, -1, 0], [-1, 0, 0, 1]][s]; // nx, nz, ux, uz
for (let i = 3; i < 9; i++) {
  const y = i * TIER_H - 2.2;
  const h = tierHalf(i);
  for (let k = 0; k < 2; k++) {
    const [nx, nz, ux, uz] = sideOf((i + k * 2) % 4);
    const al = (k ? 0.45 : -0.42) * h;
    const off = h + 3.2;
    const b = { i, k, x: ux * al + nx * off, y, z: uz * al + nz * off, w: 3.2, h: 17, axis: nz ? 'z' : 'x' };
    BANNERS.push(b);
    const u = b.axis === 'z' ? [1, 0] : [0, 1];
    for (const along of [-1.1, 0, 1.1]) {
      const x = b.x + u[0] * along;
      const z = b.z + u[1] * along;
      hung.push({ kind: 'banner', a: [x, y, z], c: [x, y - b.h, z], sag: 0, m: [x, y - b.h / 2, z], r: 0.5 });
    }
  }
}
export const HUNG = hung;

export const LEVEL = { boxes, roofs, towers, sections: SECTIONS, route: ROUTE, spawn: SPAWN, decks: DECKS, rafts: RAFTS, hung: HUNG, banners: BANNERS };
