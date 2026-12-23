// A long fall hitting the bottom, as both of you see it. The server sends `hardLand` when someone
// comes down two floors or more (shared/sim.js holds their keys off for checkpoint.landBeat while
// they lie there). What it throws up is the floor's own paint, in a ring and a few curls of dust
// that hang a moment, and a column of dust going up off it: a thud you can read from a long way
// off, from above, and over whatever is in between.
import * as THREE from 'three';
import { levelFloor } from './fox-paint.js';

const dust = new THREE.Color();
const pale = new THREE.Color();

export function hardLandFx(view, ev, mine) {
  const { x, y, z } = ev;
  // The harder the fall, the bigger the mark. A fall from the Steps to the street is the most.
  const k = Math.min(1, Math.max(0.45, (ev.drop ?? 24) / 60));
  dust.copy(levelFloor(y + 0.5));
  pale.copy(dust).lerp(new THREE.Color(0xf2efe6), 0.45);
  view.ring(x, y + 0.1, z, 5 + 5 * k, dust, 0.5, true);
  view.ring(x, y + 0.14, z, 2.5 + 3 * k, pale, 0.3, true);
  // Curls of dust out to the sides, low, so the one who hit the ground still shows in the middle.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.random() * 0.5;
    const r = 1.4 + Math.random() * 0.8;
    view.puff(x + Math.sin(a) * r, y + 0.25 + Math.random() * 0.2, z + Math.cos(a) * r, 1.4 + 1.1 * k, i % 2 ? dust : pale, 0.55 + 0.3 * k);
  }
  view.sprayShards(x, y + 0.25, z, Math.round(14 + 14 * k), 8 + 6 * k, 0.17, dust, 1.2, 0.6);
  view.sprayShards(x, y + 0.3, z, 6, 6, 0.12, pale, 1.4, 0.45);
  // A column of dust going up off the spot, 3 to 5 m: what you see of it from a roof, from an
  // angle, or over a canopy. Long strokes that rise and slow, a few curls hung up the column,
  // and a pale ring stood up in it at head height that faces whoever is looking.
  for (let i = 0; i < 12; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.25 + Math.random() * 0.7;
    const up = 5.5 + Math.random() * 3.5 * (0.6 + k * 0.4);
    const len = 0.32 + Math.random() * 0.3;
    view.shard(x + Math.sin(a) * r, y + 0.3 + Math.random() * 0.6, z + Math.cos(a) * r, Math.sin(a) * 0.9, up, Math.cos(a) * 0.9, 0.06, 0.06, len, i % 3 ? dust : pale, i % 3 ? 1.15 : 1.5, 0.85 + Math.random() * 0.45, 4.5);
  }
  for (let i = 0; i < 3; i++) {
    const h = 1.4 + i * (1.1 + 0.5 * k);
    view.puff(x + (Math.random() - 0.5) * 0.6, y + h, z + (Math.random() - 0.5) * 0.6, 1.2 + 0.5 * i + 0.6 * k, i === 1 ? pale : dust, 0.75 + 0.2 * i);
  }
  view.ring(x, y + 1.6, z, 2.4 + 1.6 * k, pale, 0.42, false);
  if (mine) {
    view.kick(0.7 + 0.3 * k);
    view.stop(0.05);
  } else {
    // A partner's thud still reaches you, if you're anywhere near.
    const c = view.camera.position;
    const d = Math.hypot(x - c.x, y - c.y, z - c.z);
    if (d < 40) view.kick(0.25 * (1 - d / 40));
  }
}
