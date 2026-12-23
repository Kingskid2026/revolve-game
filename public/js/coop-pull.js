// Partner pull, as both of you see it: who can be pulled, the rope, and being caught.
import { CYAN, ORANGE } from './coop.js';

export class PullFx {
  constructor(coop) {
    this.coop = coop;
    this.view = coop.view;
    this.tag = coop.mark('coop-tag', 'PULL');
    this.tagWord = this.tag.firstChild;
    this.tag.style.display = 'none';
    this.sparkT = 0;
  }

  // main.js says who the reticle is on: {x, y, z, word}, or null.
  setTarget(t) {
    this.target = t;
    if (!t) { this.tag.style.display = 'none'; return; }
    if (this.tagWord.textContent !== t.word) this.tagWord.textContent = t.word;
  }

  onEvent(ev) {
    const v = this.view;
    if (ev.type === 'partnerPull') {
      v.ring(ev.x, ev.y + 1.1, ev.z, 4.5, CYAN, 0.26);
      v.ring(ev.x, ev.y + 1.1, ev.z, 3.2, ORANGE, 0.34);
      v.sprayShards(ev.x, ev.y + 1.1, ev.z, 10, 12, 0.08, ORANGE, 2.8, 0.3);
      v.sprayShards(ev.x, ev.y + 1.1, ev.z, 10, 12, 0.08, CYAN, 2.8, 0.3);
      if (ev.who === v.meId) {
        // The rope goes taut on you: that's the moment.
        v.stop(0.06);
        v.kick(0.6);
        v.glitch = Math.max(v.glitch, 0.28);
      } else if (ev.by === v.meId) {
        v.kick(0.3);
      }
    } else if (ev.type === 'partnerPullEnd' && ev.arrived) {
      v.burst(ev.x, ev.y + 1.1, ev.z, 1.8, CYAN, 0.1);
      v.burst(ev.x, ev.y + 1.1, ev.z, 1.5, ORANGE, 0.12);
      v.ring(ev.x, ev.y + 0.1, ev.z, 6, 0xfff4e4, 0.26, true);
      v.puff(ev.x, ev.y + 0.4, ev.z, 2.6, 0xb8b0c0, 0.4);
      if (ev.who === v.meId) v.kick(0.5);
      else if (ev.by === v.meId) v.kick(0.2);
      if (ev.who === v.meId || ev.by === v.meId) this.coop.stamp('GOT YOU', ev.x, ev.y + 2.2, ev.z, 0.72, 0.7);
    }
  }

  update(real) {
    if (this.target) this.coop.place(this.tag, this.target.x, this.target.y, this.target.z);
    // Sparks running along a rope under load.
    this.sparkT -= real;
    if (this.sparkT > 0) return;
    this.sparkT = 0.035;
    const v = this.view;
    for (const a of v.players.values()) {
      if (!a.rope.visible || !a.hauling) continue;
      const k = Math.random();
      const p = a.rope.position;
      const len = a.rope.scale.y;
      const up = (this._up ??= p.clone()).set(0, 1, 0).applyQuaternion(a.rope.quaternion);
      const s = (k - 0.5) * len;
      v.shard(p.x + up.x * s, p.y + up.y * s, p.z + up.z * s, up.x * -9, up.y * -9, up.z * -9, 0.05, 0.05, 0.5, k > 0.5 ? CYAN : ORANGE, 3, 0.2, 0);
    }
  }
}
