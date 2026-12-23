// A shot that just misses still finds the surface it was meant for. This only changes where
// the harpoon goes, never where the camera looks. It runs on the client, and the point it
// picks goes to the server as the aim, so the server and prediction see the same shot.
// At the bottom: the aim view, the lens coming in while the slingshot is drawn.
import { CONFIG } from '/shared/config.js';
import { rayLevel } from '/shared/sim.js';

const A = CONFIG.assist.aim;
const RAD = Math.PI / 180;
const RINGS = A.rings.map((deg) => Math.tan(deg * RAD));

function setAim(view, x, y, z, dx, dy, dz) {
  // Just past the surface, so a ray from the chest instead of the camera still reaches it.
  view.aim.set(x + dx * 0.12, y + dy * 0.12, z + dz * 0.12);
  return true;
}

// Returns true if it moved the aim onto something the harpoon can reach.
export function snapHarpoonAim(view, o, dx, dy, dz, capY) {
  const f = view.focus;
  const range = CONFIG.harpoon.range;
  // The highlighted next hook point wins anything close to it.
  const h = view.hookHint;
  if (h) {
    const hx = h.x - o.x;
    const hy = h.y - o.y;
    const hz = h.z - o.z;
    const hl = Math.hypot(hx, hy, hz) || 1;
    if ((hx * dx + hy * dy + hz * dz) / hl > Math.cos(A.hintCone * RAD) && Math.hypot(h.x - f.x, h.y - f.y, h.z - f.z) <= range) {
      view.aim.set(h.x, h.y, h.z);
      return true;
    }
  }
  if (view.aimLive === 'live') return false;
  // Two vectors across the aim, to walk rings of rays around it.
  const ax = Math.abs(dy) < 0.9 ? 0 : 1;
  const ay = Math.abs(dy) < 0.9 ? 1 : 0;
  let ux = ay * dz;
  let uy = -ax * dz;
  let uz = ax * dy - ay * dx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vx = dy * uz - dz * uy;
  const vy = dz * ux - dx * uz;
  const vz = dx * uy - dy * ux;
  const reach = range + view.boom + 2;
  for (const r of RINGS) {
    let best = null;
    for (let i = 0; i < A.rays; i++) {
      const a = (i / A.rays) * Math.PI * 2;
      const c = Math.cos(a) * r;
      const s = Math.sin(a) * r;
      let rx = dx + ux * c + vx * s;
      let ry = dy + uy * c + vy * s;
      let rz = dz + uz * c + vz * s;
      const l = Math.hypot(rx, ry, rz);
      rx /= l; ry /= l; rz /= l;
      const hit = rayLevel(view.level, o.x, o.y, o.z, rx, ry, rz, reach, capY);
      if (!hit || Math.hypot(hit.x - f.x, hit.y - f.y, hit.z - f.z) > range) continue;
      if (!best || hit.t < best.t) best = { t: hit.t, x: hit.x, y: hit.y, z: hit.z, rx, ry, rz };
    }
    if (best) return setAim(view, best.x, best.y, best.z, best.rx, best.ry, best.rz);
  }
  return false;
}

// ---- the aim view ----
// While you hold the slingshot drawn, the lens comes in over your shoulder and narrows a little,
// like sighting down the band. It moves along its own line of sight, so the crosshair stays on the
// same spot and nothing about where a shot goes changes. Pulled out and held is a little of it; the
// stretch is the rest. It eases back out when you let go. I is what slingshot.js reads from the rules.
const VIEW = { boom: -1.5, fov: -6, held: 0.3, inRate: 7, outRate: 4 };
export function aimView(view, I, real) {
  const want = I.out && I.held ? VIEW.held + (1 - VIEW.held) * I.draw : 0;
  const was = view.aimDraw ?? 0;
  const now = was + (want - was) * (1 - Math.exp(-real * (want > was ? VIEW.inRate : VIEW.outRate)));
  view.aimDraw = now;
  const e = now * now * (3 - 2 * now);
  view.aimBoom = VIEW.boom * e; // read by view.js where it places the lens
  view.aimFov = VIEW.fov * e;
}
