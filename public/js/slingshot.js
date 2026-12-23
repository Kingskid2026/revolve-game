// The slingshot from outside the figure. Each frame it reads what every fox's slingshot is doing from
// the rules (your own predicted machine, your partner's from the server, see shared/combat.js),
// hands it to the figure to draw on its next update, and paints the glow on a loaded bone: in the
// sibling's color, bigger and hotter the further the band is drawn, and pulsing at a full stretch.
// Your partner's draw is heard here too, where they stand: yours is heard from your own clicks.
// The figure itself (the reach into the cloak, the pull-out, the band, the cloak's flare) is in
// climber.js. The aim view while you draw is aim.js, the stretch round the crosshair combat.js, and
// so is the bone in flight.
import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { SLING, newCombat, unpackCombat } from '/shared/combat.js';
import { MARK, asPaint } from './paint-fx.js';
import { aimView } from './aim.js';
import { audio } from './audio.js';

const KITE_OUT = 1.3; // Kite's shots come with no draw to watch: hers is out this long after each one
// The glow sits at the cheek, so the hood can be in front of it. From any lens further off than a close
// look it's drawn toward that lens, along the line to it, so it stays on the pouch on the screen and
// the same size, but no head is in front of it: GLOW_TOWARD a metre past GLOW_NEAR, up to GLOW_MAX.
// Close up (a film's lens) it stays at the cheek, off the mask. It's never smaller than GLOW_MIN
// radians across, and a painted halo of its color is round it, HALO times bigger, so a partner
// across the street still sees a draw. Your own draw is also the ring round the crosshair (combat.js).
const GLOW_NEAR = 2.5;
const GLOW_TOWARD = 0.5;
const GLOW_MAX = 0.75;
const GLOW_MIN = 0.06;
const HALO = 1.6;
const HALO_FROM = [3, 4.5]; // metres off where the halo starts to show, and where it's all there
const tmpV = new THREE.Vector3();

export class Slingshot {
  // colorOf(slot): the sibling's color, from combat.js, so there's one rule for it.
  constructor(view, colorOf) {
    this.view = view;
    this.colorOf = colorOf;
    this.seen = new Map(); // player id -> what we keep for them
    this.col = new THREE.Color();
    this.t = 0;
  }

  entry(id) {
    let e = this.seen.get(id);
    if (!e) {
      e = {
        c: newCombat(),
        I: { out: false, held: false, draw: 0, loaded: false, aim: null },
        aim: new THREE.Vector3(),
        glow: this.view.marks.world.take(),
        halo: this.view.marks.world.take(),
        roll: Math.random() * 6.28,
        kiteT: 0,
        full: false,
        was: [0, 0, 0], // the partner's machine last frame, for what to hear: sPull, sHold, sOut
        heard: false,
      };
      this.seen.set(id, e);
    }
    return e;
  }

  // A shot from someone the rules don't show drawing (Kite): out it comes, for a moment.
  onShot(id, hasDraw) {
    if (!hasDraw) this.entry(id).kiteT = KITE_OUT;
  }

  // Each frame, after the figures have been placed.
  update(real) {
    const v = this.view;
    this.t += real;
    const W = v.marks.world;
    for (const [id, a] of v.players) {
      const fig = a.climber;
      if (!fig || !('slingIn' in fig)) continue; // a GLB figure has no slingshot to draw
      const e = this.entry(id);
      const I = e.I;
      if (id === v.meId && v.localCombat) {
        read(I, v.localCombat, v.combat.bones ?? 0);
        I.aim = v.aim;
      } else if (a.data?.atk) {
        const c = unpackCombat(a.data.atk, e.c);
        read(I, c, a.data.bones ?? 0);
        // Where they're aiming comes with them while they draw (sa); otherwise straight ahead of
        // them, at chest height.
        const p = a.group.position;
        const sa = a.data.sa;
        if (sa) I.aim = e.aim.set(sa[0], sa[1], sa[2]);
        else {
          const f = fig.face ?? 0;
          I.aim = e.aim.set(p.x + Math.sin(f) * 20, p.y + 1.15, p.z + Math.cos(f) * 20);
        }
        this.hear(e, c, a.group.visible ? p : null);
      } else {
        e.kiteT = Math.max(0, e.kiteT - real);
        I.out = e.kiteT > 0;
        I.held = false;
        I.draw = 0;
        I.loaded = false;
        I.aim = null;
      }
      fig.slingIn = I;

      // The glow on the loaded bone. A full stretch says so once with a fleck of light, then pulses.
      const g = a.group.visible ? fig.slingGlow : 0;
      const k = fig.slingDraw;
      const full = I.draw >= 1 && g > 0.5;
      asPaint(this.col.set(this.colorOf(a.data?.slot ?? 0)));
      if (full && !e.full) v.spark(fig.slingAmmo.x, fig.slingAmmo.y, fig.slingAmmo.z, this.colorOf(a.data?.slot ?? 0), 1.1, 0.12);
      e.full = full;
      if (g > 0.01) {
        const pulse = full ? 0.5 + 0.5 * Math.sin(this.t * 21) : 0;
        const at = fig.slingAmmo;
        const to = tmpV.copy(v.camera.position).sub(at);
        const d = Math.max(to.length(), 1e-3);
        const push = Math.min(GLOW_MAX, Math.max(0, d - GLOW_NEAR) * GLOW_TOWARD);
        const far = Math.min(1, Math.max(0, (d - HALO_FROM[0]) / (HALO_FROM[1] - HALO_FROM[0])));
        const size = Math.max((0.14 + 0.3 * k + 0.06 * pulse) * g, d * GLOW_MIN * (0.7 + 0.3 * k + 0.15 * pulse) * Math.min(1, g * 1.5)) * (1 - push / d);
        const alpha = Math.min(1, 0.42 + 0.62 * k) * g;
        to.multiplyScalar(push / d).add(at);
        // Its own color all the way: only a touch of the pale of wet paint, so it never goes white.
        W.put(e.glow, to.x, to.y, to.z, size, this.col, alpha, MARK.FLARE, this.t * 1.6 + e.roll, (1 - k) * 0.3, 0.12 + 0.4 * k + 0.2 * pulse);
        if (k > 0.02 && far > 0) W.put(e.halo, to.x, to.y, to.z, size * (HALO + 0.25 * pulse), this.col, Math.min(1, 0.25 + 0.55 * k + 0.2 * pulse) * g * far, MARK.LAMP, e.roll - this.t * 0.7, 0.12, 0);
        else W.off(e.halo);
      } else {
        W.off(e.glow);
        W.off(e.halo);
      }
      if (id === v.meId) aimView(v, I, real);
    }
    for (const [id, e] of this.seen) {
      if (v.players.has(id)) continue;
      W.give(e.glow);
      W.give(e.halo);
      this.seen.delete(id);
    }
  }

  // The partner's creak, full stretch, reach and tuck, from how their machine moved since last frame.
  // Snapshots can skip steps, so every creak step passed is looked for. place: null when unseen.
  hear(e, c, place) {
    const w = e.was;
    const [pull, hold, out] = w;
    const first = !e.heard;
    w[0] = c.sPull; w[1] = c.sHold; w[2] = c.sOut;
    e.heard = true;
    if (first || !place) return;
    const at = { x: place.x, y: place.y + 1, z: place.z };
    if (c.sPull > pull) audio.partnerSling('reach', 0, at);
    if (c.sHold > hold) {
      if (hold < SLING.STRETCH_T && c.sHold >= SLING.STRETCH_T) audio.partnerSling('full', 1, at);
      else {
        for (let n = hold + 1; n <= c.sHold; n++) {
          if (n % CONFIG.shot.creakEvery === 1) { audio.partnerSling('creak', n / SLING.STRETCH_T, at); break; }
        }
      }
    }
    if (out > 0 && c.sOut === 0 && c.sPull === 0) audio.partnerSling('stow', 0, at);
  }
}

// What the rules' machine says, as the figure wants it. A draw spoilt by a swing isn't held.
function read(I, c, bones) {
  I.out = c.sOut > 0 || c.sPull > 0 || c.sDn > 0 || c.sQ > 0;
  I.held = c.sDn === 1;
  I.draw = Math.min(1, c.sHold / SLING.STRETCH_T);
  I.loaded = bones > 0 && c.shotCd === 0 && c.sPull === 0;
}
