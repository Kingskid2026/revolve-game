// Launch and strike, as both of you see it: a cue on what's been thrown up, then the payoff.
import { CYAN, ORANGE } from './coop.js';
import { CONFIG } from '/shared/config.js';

export class StrikeFx {
  constructor(coop) {
    this.coop = coop;
    this.view = coop.view;
    this.tags = [];
  }

  onEvent(ev) {
    const v = this.view;
    if (ev.type === 'teamLaunch') {
      v.ring(ev.x, ev.y, ev.z, 3.2, CYAN, 0.24);
      v.ring(ev.x, ev.y, ev.z, 2.4, ORANGE, 0.3);
      // Only the one who can answer it gets told to.
      if (ev.by !== v.meId) this.tags.push({ id: ev.target, el: this.coop.mark('coop-tag', 'HIT IT'), t: CONFIG.melee.launchedFor });
    } else if (ev.type === 'teamStrike') {
      for (const tag of this.tags) if (tag.id === ev.target) tag.t = 0;
      this.payoff(ev);
    }
  }

  // Cyan and orange, one splat of paint each, driven through each other around a pale hot
  // middle. A big blow, but it's still marks on a picture: you can see past them.
  // The same on both screens, because it's both of yours.
  payoff(ev) {
    const v = this.view;
    const { x, y, z } = ev;
    v.burst(x - 0.5, y, z - 0.3, 5.2, CYAN, 0.2);
    v.burst(x + 0.5, y + 0.3, z + 0.3, 5.2, ORANGE, 0.2);
    v.spark(x, y, z, 0xfff0d8, 7, 0.22);
    v.ring(x, y, z, 11, CYAN, 0.34);
    v.ring(x, y, z, 8, ORANGE, 0.42);
    v.sprayShards(x, y, z, 22, 26, 0.16, CYAN, 3.2, 0.55);
    v.sprayShards(x, y, z, 22, 26, 0.16, ORANGE, 3.2, 0.55);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      v.shard(x, y, z, Math.sin(a) * 24, (i % 3) * 5 - 5, Math.cos(a) * 24, 0.07, 0.07, 1.4, i % 2 ? CYAN : ORANGE, 3.4, 0.28, 0);
    }
    v.stop(0.17);
    v.glitch = Math.max(v.glitch, 0.34);
    v.kick(0.85);
    this.coop.stamp('TOGETHER', x, y + 1.2, z);
  }

  update(real) {
    const states = this.view.states;
    const last = states[states.length - 1];
    for (const tag of [...this.tags]) {
      tag.t -= real;
      const e = last?.enemies.find((o) => o.id === tag.id);
      if (tag.t <= 0 || !e) {
        tag.el.remove();
        this.tags = this.tags.filter((o) => o !== tag);
        continue;
      }
      this.coop.place(tag.el, e.x, e.y + 1.4, e.z);
    }
  }
}
