// The Coil's body. A pure function of (segment, path clock, pose), so the server's
// hit tests and the client's drawing agree without sending any geometry. The pose is
// a few numbers the server animates: how far it has risen, the head rearing and
// striking, and a thrash along the body.
import { CONFIG } from './config.js';

const C = CONFIG.coil;

// Thickness along the body: a narrow neck, a huge barrel, a long thin tail.
export function coilRadius(i) {
  const neck = Math.min(1, 0.5 + (i / 9) * 0.5);
  const tail = i <= 30 ? 1 : Math.max(0.18, 1 - ((i - 30) / (C.segments - 30)) * 0.82);
  return C.radius * neck * tail;
}

function base(i, t, out) {
  const a = C.speed * t - i * C.spacing;
  const r = C.orbit + 3 * Math.sin(a * 2 + 1);
  out.x = r * Math.sin(a);
  out.z = r * Math.cos(a);
  // The tail sinks away below the rafts and into the clouds.
  const s = Math.max(0, (i - 38) / (C.segments - 38));
  out.y = C.baseY + 5 * Math.sin(a * 3) + 1.6 * Math.sin(i * 0.35 + t * 1.1) - C.tailDrop * s * s;
  return out;
}

const headBase = {};
export function coilPoint(i, t, out = {}, pose = null) {
  base(i, t, out);
  if (!pose) return out;
  if (pose.rise < 1) {
    // The head comes up out of the clouds first and the body pours up after it.
    const k = Math.max(0, Math.min(1, 1 - (pose.rise * 1.6 - (i / C.segments) * 0.6)));
    out.y -= k * k * C.riseDepth;
  }
  if (pose.thrash > 0) {
    const w = Math.sin(i * 0.8 - t * 14) * pose.thrash;
    out.y += w * C.thrashAmp;
    out.x += (out.x / C.orbit) * w * C.thrashAmp * 0.5;
    out.z += (out.z / C.orbit) * w * C.thrashAmp * 0.5;
  }
  if ((pose.lift > 0 || pose.w > 0) && i < C.neck) {
    // The first segments bend away from the path: up and back to rear, then at the target.
    let f = 1 - i / C.neck;
    f = f * f * (3 - 2 * f);
    base(0, t, headBase);
    const hr = Math.hypot(headBase.x, headBase.z) || 1;
    const lift = pose.lift * (1 - pose.w);
    const back = lift * C.rearBack;
    out.x += f * (lift ? (headBase.x / hr) * back : 0);
    out.z += f * (lift ? (headBase.z / hr) * back : 0);
    out.y += f * lift * C.rearUp;
    if (pose.w > 0) {
      // It stops short, so the long skull's teeth land on the target, not its neck.
      const dx = pose.tx - headBase.x;
      const dz = pose.tz - headBase.z;
      const dl = Math.hypot(dx, dz) || 1;
      const stop = 1 - C.strikeShort / dl;
      out.x += f * pose.w * dx * stop;
      out.y += f * pose.w * (pose.ty + C.strikeRest - headBase.y);
      out.z += f * pose.w * dz * stop;
    }
  }
  return out;
}

// The point on its back where a rider's hook sits, or a plate.
export function coilSurface(i, t, out = {}, pose = null) {
  coilPoint(i, t, out, pose);
  out.y += coilRadius(i) * 1.06;
  return out;
}

// The way the body runs toward the head at segment i, as a unit vector.
const fwd0 = {};
const fwd1 = {};
export function coilForward(i, t, out = {}, pose = null) {
  coilPoint(Math.max(0, i - 0.5), t, fwd0, pose);
  coilPoint(Math.min(C.segments - 1, i + 0.5), t, fwd1, pose);
  const dx = fwd0.x - fwd1.x;
  const dy = fwd0.y - fwd1.y;
  const dz = fwd0.z - fwd1.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  out.x = dx / d;
  out.y = dy / d;
  out.z = dz / d;
  return out;
}

// Where the mouth is: the head's point, carried along the way the skull looks.
const mouth0 = {};
export function coilMouth(t, out = {}, pose = null, ahead = 16) {
  coilPoint(0, t, out, pose);
  coilForward(0.5, t, mouth0, pose);
  out.x += mouth0.x * ahead;
  out.y += mouth0.y * ahead - 1.5;
  out.z += mouth0.z * ahead;
  return out;
}

// Riding: a frame on the body at segment i. f runs toward the head, n away from the body's
// top, and x across it. x is always level, so the back stays the back while the neck rears.
const frameUp = {};
export function coilFrame(i, t, out, pose = null) {
  const f = coilForward(i, t, out.f ?? (out.f = {}), pose);
  const nx = -f.y * f.x;
  const ny = 1 - f.y * f.y;
  const nz = -f.y * f.z;
  const nl = Math.hypot(nx, ny, nz);
  const n = out.n ?? (out.n = {});
  const x = out.x ?? (out.x = {});
  if (nl < 0.05) {
    // Straight up or down: any level way across will do.
    n.x = f.y > 0 ? -1 : 1; n.y = 0; n.z = 0;
    x.x = 0; x.y = 0; x.z = 1;
    return out;
  }
  n.x = nx / nl; n.y = ny / nl; n.z = nz / nl;
  x.x = f.z * n.y - f.y * n.z;
  x.y = f.x * n.z - f.z * n.x;
  x.z = f.y * n.x - f.x * n.y;
  const xl = Math.hypot(x.x, x.y, x.z) || 1;
  x.x /= xl; x.y /= xl; x.z /= xl;
  return out;
}

// Where feet stand: on the skin at segment s, turned a radians around the body from the top.
export function coilBack(s, a, t, out = {}, pose = null) {
  coilPoint(s, t, frameUp, pose);
  const cx = frameUp.x;
  const cy = frameUp.y;
  const cz = frameUp.z;
  const fr = coilFrame(s, t, backFrame, pose);
  const r = coilRadius(s) * C.ride.skin;
  const ca = Math.cos(a) * r;
  const sa = Math.sin(a) * r;
  out.x = cx + fr.n.x * ca + fr.x.x * sa;
  out.y = cy + fr.n.y * ca + fr.x.y * sa;
  out.z = cz + fr.n.z * ca + fr.x.z * sa;
  return out;
}
const backFrame = {};

// How fast that point is really going. Its thrash doesn't count: that's a whip, not travel.
const velA = {};
const velB = {};
export function coilVelocity(s, a, coil, out = {}) {
  const e = 0.05;
  const pose = coil.pose ? { ...coil.pose, thrash: 0 } : null;
  coilBack(s, a, coil.t - e, velA, pose);
  coilBack(s, a, coil.t + e, velB, pose);
  const k = (coil.rate ?? 1) / (2 * e);
  const lim = C.ride.keepMax;
  const clamp = (v) => Math.max(-lim, Math.min(lim, v));
  out.x = clamp((velB.x - velA.x) * k);
  out.y = clamp((velB.y - velA.y) * k);
  out.z = clamp((velB.z - velA.z) * k);
  return out;
}
