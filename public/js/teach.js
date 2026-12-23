// Teaching by doing. One short slip at a time, chosen by what's happening right now,
// and it goes away the moment you've done it. There is no tutorial screen.
const key = (k) => `<span class="key">${k}</span>`;
const mouse = (button) => {
  const fill = (b) => (b === button ? '#e0452a' : 'none');
  return `<svg class="mouse" viewBox="0 0 15 22" aria-hidden="true"><path fill="#efe7d3" stroke="#0e0d15" stroke-width="1.4" d="M7.5 1C3.9 1 1 3.9 1 7.5v7C1 18.1 3.9 21 7.5 21S14 18.1 14 14.5v-7C14 3.9 11.1 1 7.5 1z"/><path fill="${fill('l')}" d="M7 2C4.300 2.300 2 4.600 2 7.500V9h5z"/><path fill="${fill('r')}" d="M8 2c2.700.300 5 2.600 5 5.500V9H8z"/><path fill="none" stroke="#0e0d15" stroke-width="1.2" d="M1 9h13M7.500 1v8"/></svg>`;
};
const HARPOON = `Hold ${mouse('r')} right-click or ${key('Shift')} to fire the harpoon`;
const LOST_AFTER = 22; // seconds without getting any closer to where you're going
const CLOSER_BY = 4;
const HIGH_AFTER = 4; // seconds the last enemy has to stay out of reach above you before saying so
const KITE_SHOWN = 4.5;

// What you're doing decides what can be said. "free" is on your feet or in the air, with no line out.
const free = (c) => c.mode === 'ground' || c.mode === 'air';

// Each lesson: when it may show, what it says, and how it gets done.
// Lessons earlier in the list win. A lesson's done flag is set by tick() or by on().
const LESSONS = [
  // Things that can't wait come first.
  {
    // A line up, when you've been stuck a while. Press it or don't. It stays until you get somewhere.
    id: 'rescue',
    repeat: true,
    when: (c) => Boolean(c.rescue) && c.mode !== 'down',
    text: (c) => {
      if (c.rescue === 'partner') return `${key('F')} Your partner has a line for you<span class="sub">They'll haul you up to them.</span>`;
      if (c.withKite) return `${key('F')} Kite can pull you up to the lantern`;
      return `${key('F')} Your partner has a line for you<span class="sub">It goes up to the lantern.</span>`;
    },
  },
  {
    id: 'catch',
    repeat: true,
    when: (c) => c.partnerFalling && c.mode !== 'riding' && c.mode !== 'down' && !c.done.has('catch'),
    text: () => `Your partner is falling. Aim at them and hold ${mouse('r')}<span class="sub">The harpoon catches them.</span>`,
  },
  {
    id: 'revive',
    repeat: true,
    when: (c) => c.mateDown && c.mode !== 'down' && c.mateDist < 80,
    text: (c) => {
      // Their lantern-spirit is up: one flick of the cloak brings them back. Waiting beside them still works.
      if (c.mateSpirit && c.spiritReach) return `${key('V')} Flick their lantern<span class="sub">It brings them straight back.</span>`;
      if (c.mateSpirit) return `Go to their lantern and press ${key('V')}<span class="sub">Or stand next to them to revive.</span>`;
      return c.reviving ? 'Stay close. Reviving.' : 'Your partner is down. Stand next to them to revive.';
    },
  },
  // The cloak. Each shows the first time it's possible, and goes once you've done it.
  {
    id: 'deflect',
    urgent: true,
    when: (c) => free(c) && c.glintNear,
    text: () => `${key('V')} Tap as it strikes<span class="sub">A white-gold glint: the cloak turns it away.</span>`,
  },
  {
    id: 'redInk',
    urgent: true,
    when: (c) => free(c) && c.redNear,
    text: () => `Red ink: ${key('E')} dash through it<span class="sub">The cloak can't stop this one.</span>`,
  },
  {
    id: 'finisher',
    repeat: true,
    when: (c) => free(c) && c.openNear,
    text: () => `Its mask is broken. ${mouse('l')} Finish it`,
  },
  // The Coil trying to get rid of you. These don't wait their turn.
  {
    id: 'buck',
    repeat: true,
    urgent: true,
    when: (c) => c.mode === 'riding' && c.bucking,
    text: () => `It's bucking! ${key('Space')} leap clear, or get thrown`,
  },
  {
    id: 'thrown',
    repeat: true,
    urgent: true,
    when: (c) => c.thrown && c.mode === 'air',
    text: () => `Thrown! Aim at the Coil and hold ${mouse('r')}<span class="sub">Or it's the long way down, back to the lantern.</span>`,
  },
  // Each of these owns the screen for as long as you're doing it.
  {
    id: 'pulled',
    repeat: true,
    when: (c) => c.mode === 'pulled',
    text: (c) => `${c.withKite ? 'Kite has' : 'Your partner has'} you. Hold on<span class="sub">${key('E')} breaks free.</span>`,
  },
  {
    id: 'hauling',
    repeat: true,
    when: (c) => c.mode === 'hauling',
    text: () => 'Reeling them in',
  },
  {
    id: 'ride',
    when: (c) => c.mode === 'riding',
    text: (c) => {
      const off = `<span class="sub">You're on. ${key('Space')} leaps off.</span>`;
      if (!c.plateLit) return `Stay on. The next plate will light.${off}`;
      if (c.plateDist < 6.5) return `${mouse('l')} Click to strike the plate${off}`;
      return `${key('W')}${key('A')}${key('S')}${key('D')} Walk to the glowing plate${off}`;
    },
  },
  {
    id: 'ledge',
    when: (c) => c.mode === 'ledge',
    text: () => `Got the edge. ${key('Space')} hurries the pull-up.`,
  },
  {
    id: 'hang',
    when: (c) => c.mode === 'hanging',
    text: () => `Hanging. Let go to drop, or ${key('Space')} to leap off`,
  },
  {
    id: 'release',
    when: (c) => c.holdingLine && c.mode === 'line',
    text: () => 'Let go any time. You keep your speed.',
  },
  // On your feet or in the air from here down.
  {
    id: 'pullAim',
    when: (c) => free(c) && c.pullAim === 'ready',
    text: () => `Hold ${mouse('r')} to pull them up to you`,
  },
  {
    id: 'pullBehind',
    when: (c) => c.mode === 'ground' && c.mateBehind,
    text: () => `Your partner is far below. Aim at them and hold ${mouse('r')}<span class="sub">The harpoon pulls them up to you.</span>`,
  },
  {
    id: 'together',
    when: (c) => free(c) && c.launchCue,
    text: (c) => (c.launchCue === 'yours'
      ? `It's in the air. ${c.withKite ? 'Kite' : 'Your partner'} can hit it now<span class="sub">A blow from the other one, while it's up, hits far harder.</span>`
      : `${c.withKite ? 'Kite' : 'Your partner'} threw it up. ${mouse('l')} Hit it<span class="sub">A blow from you, while it's up, hits far harder.</span>`),
  },
  {
    id: 'shotFar',
    when: (c) => free(c) && c.nearKind === 'flyer' && c.droneDist < 34 && c.bones > 0 && !c.done.has('shot'),
    text: () => `Hold ${key('Q')} slingshot, for what you can't reach<span class="sub">A full stretch hits hardest. It cracks armor. It spends a bone you could climb with.</span>`,
  },
  {
    // The last one's above you and staying there. Say what answers it, and that waiting works too.
    id: 'highUp',
    repeat: true,
    when: (c) => free(c) && c.highFor > HIGH_AFTER,
    text: (c) => (c.bones > 0
      ? `Hold ${key('Q')} slingshot: aim at it, let go to fire<span class="sub">It's out of reach. Or wait, it will come down.</span>`
      : 'It\'s out of reach. It will come down to you.'),
  },
  {
    id: 'strike',
    when: (c) => free(c) && c.droneDist < 15,
    text: (c) => (c.droneDist > 4.5 ? `Let it come close, then ${mouse('l')} click to strike` : `${mouse('l')} Click to strike`),
  },
  {
    id: 'combo',
    when: (c) => free(c) && c.done.has('hit') && c.droneDist < 7,
    text: () => `Keep clicking ${mouse('l')}<span class="sub">Three hits chain. The third throws it up: click again in the air to finish it.</span>`,
  },
  {
    id: 'shot',
    when: (c) => free(c) && c.bones > 0 && c.droneDist > 6 && c.droneDist < 30 && c.done.has('combo'),
    text: () => `Hold ${key('Q')} slingshot, let go to fire<span class="sub">A tap stops a pounce. Held to a full stretch it hits hard. It spends a bone you could climb with.</span>`,
  },
  {
    id: 'dash',
    when: (c) => free(c) && c.droneDist < 12 && c.done.has('combo'),
    text: () => `${key('E')} dash, when the mark lands on you<span class="sub">Right through it, then cut it down while it's spent.</span>`,
  },
  {
    id: 'guard',
    when: (c) => free(c) && c.droneDist < 12 && (c.done.has('deflect') || c.done.has('flick')),
    text: () => `Hold ${key('V')} to stiffen the cloak<span class="sub">It catches blows from the front while the cloth lasts.</span>`,
  },
  {
    id: 'hint',
    repeat: true,
    when: (c) => c.hintLeft > 0 && free(c),
    text: (c) => c.hintText,
  },
  {
    id: 'move',
    when: (c) => free(c),
    text: () => `${key('W')}${key('A')}${key('S')}${key('D')} walk &nbsp; move the mouse to look`,
  },
  {
    id: 'kite',
    when: (c) => free(c) && c.withKite,
    text: () => `Kite climbs with you<span class="sub">${key('C')} copies a link to bring a friend instead.</span>`,
  },
  {
    id: 'jump',
    when: (c) => free(c),
    text: () => `${key('Space')} jump`,
  },
  {
    id: 'hook',
    when: (c) => free(c) && c.rounds > 0,
    text: (c) => `${HARPOON}<span class="sub">${c.reticle === 'live' ? 'The ring is lit. It will stick there.' : 'Look at a wall or roof until the ring lights up.'}</span>`,
  },
  {
    id: 'bones',
    when: (c) => free(c) && c.boneDist < 60,
    text: () => 'Walk over the bones<span class="sub">They load your harpoon.</span>',
  },
  {
    id: 'reload',
    when: (c) => free(c) && c.bones > 0 && c.rounds < c.maxRounds,
    text: () => `${key('R')} reload<span class="sub">One bone makes one round.</span>`,
  },
  {
    id: 'vault',
    when: (c) => free(c) && c.section === 1 && c.y < 11 && !c.reachedLantern,
    text: () => `Look up at a roof edge, then hold ${mouse('r')}<span class="sub">The harpoon lifts you over.</span>`,
  },
  {
    id: 'roofs',
    when: (c) => c.mode === 'air' && c.section >= 1 && c.y > 8,
    text: () => 'Any roof will hold you. Land on it.',
  },
  {
    id: 'plates',
    when: (c) => free(c) && c.coilAlive,
    text: () => `Harpoon the Coil to land on its back. Then walk to the glowing plates and ${mouse('l')} strike.`,
  },
  // Not lessons so much as reminders: they come back whenever they're true.
  {
    id: 'empty',
    repeat: true,
    when: (c) => free(c) && c.rounds === 0 && c.bones === 0,
    text: () => 'Out of rounds. Kill something for bones.<span class="sub">Stand still on the ground and one comes back.</span>',
  },
  {
    id: 'emptyReload',
    repeat: true,
    when: (c) => free(c) && c.rounds === 0 && c.bones > 0,
    text: () => `Out of rounds. ${key('R')} reload with your bones.`,
  },
  {
    id: 'lost',
    repeat: true,
    when: (c) => free(c) && c.lost,
    text: (c) => (c.reachedLantern
      ? 'Something is still alive up here. Follow the pink mark.'
      : 'Lost? The orange mark points to the lantern. Follow it.'),
  },
];

const MIN_SHOWN = 0.9;
const GAP = 0.55;

export class Teach {
  constructor(hud) {
    this.hud = hud;
    this.done = new Set();
    this.current = null;
    this.shownFor = 0;
    this.gap = 0.7; // a beat before the first slip
    this.walked = 0;
    this.lastPos = null;
    this.tookLine = false;
    this.finishing = null;
    this.bestDist = Infinity;
    this.stuckFor = 0;
    this.lastSection = -1;
    this.comboShown = 0;
  }

  // Things that just happened, from prediction and from the server.
  on(what) {
    if (what === 'jump') this.finish('jump');
    else if (what === 'hook') {
      this.finish('hook');
      this.tookLine = true;
    } else if (what === 'vault' || what === 'grab') this.finish('vault');
    else if (what === 'landed') this.finish('strike');
    else if (what === 'hit') {
      this.finish('strike');
      this.finish('hit');
    } else if (what === 'chain') {
      this.finish('combo');
      this.finish('hit');
    } else if (what === 'shot') {
      this.finish('shot');
      this.finish('shotFar');
    } else if (what === 'dash') this.finish('dash');
    else if (what === 'pickup') this.finish('bones');
    else if (what === 'reload') this.finish('reload');
    else if (what === 'catch') this.finish('catch');
    else if (what === 'pull') {
      this.finish('pullAim');
      this.finish('pullBehind');
    }
    else if (what === 'together') this.finish('together');
    else if (what === 'deflect' || what === 'flick' || what === 'guard' || what === 'finisher' || what === 'perfectDash' || what === 'spirit') this.finish(what);
    else if (what === 'plate') {
      this.finish('plates');
      // Reeling in onto a plate can hit it by luck. Only a hit with the slip up counts as learned.
      if (this.current?.id === 'ride') this.finish('ride');
    }
  }

  finish(id) {
    this.done.add(id);
  }

  // A section's own advice, shown for a while on the way in.
  hint(text, seconds = 7) {
    this.hintText = text;
    this.hintLeft = seconds;
  }

  // Lost means: time passing, and neither any closer nor anything in the way to deal with.
  trackLost(dt, c) {
    if (c.section !== this.lastSection) {
      this.lastSection = c.section;
      this.bestDist = Infinity;
      this.stuckFor = 0;
    }
    const d = c.targetDist;
    if (!Number.isFinite(d) || c.droneDist < 15 || c.coilAlive || c.mode === 'down') {
      this.stuckFor = 0;
      this.bestDist = Number.isFinite(d) ? Math.min(this.bestDist, d) : Infinity;
    } else if (d < this.bestDist - CLOSER_BY) {
      this.bestDist = d;
      this.stuckFor = 0;
    } else {
      this.stuckFor += dt;
    }
    c.lost = this.stuckFor > LOST_AFTER;
    // Reading it and turning around is an answer: give it a while before asking again.
    if (this.stuckFor > LOST_AFTER + 7) {
      this.stuckFor = 0;
      this.bestDist = d;
    }
  }

  tick(dt, c) {
    c.done = this.done;
    this.hintLeft = Math.max(0, (this.hintLeft ?? 0) - dt);
    c.hintLeft = this.hintLeft;
    c.hintText = this.hintText;
    this.trackLost(dt, c);
    if (this.lastPos) {
      const d = Math.hypot(c.x - this.lastPos.x, c.z - this.lastPos.z);
      if (d < 3) this.walked += d;
    }
    this.lastPos = { x: c.x, z: c.z };
    // Hooks on moving things arrive from the server, so look at the result, not the event.
    if (c.hooked && !this.done.has('hook')) this.on('hook');
    if (c.hooked && c.holding) this.tookLine = true;
    if (this.walked > 3) this.done.add('move');
    c.holdingLine = this.tookLine && c.holding;
    if (this.tookLine && !c.holding) {
      this.tookLine = false;
      this.done.add('release');
    }
    if (this.wasHanging && c.mode !== 'hanging') this.done.add('hang');
    this.wasHanging = c.mode === 'hanging';
    if (this.wasLedge && c.mode !== 'ledge') this.done.add('ledge');
    this.wasLedge = c.mode === 'ledge';
    // Landing on a roof is the lesson. A chain tried for a while is learned well enough.
    if (c.mode === 'ground' && c.section >= 1 && c.y > 8) this.done.add('roofs');
    this.highFor = c.lastIsHigh ? (this.highFor ?? 0) + dt : 0;
    c.highFor = this.highFor;
    if (this.current?.id === 'kite') {
      this.kiteShown = (this.kiteShown ?? 0) + dt;
      if (this.kiteShown > KITE_SHOWN) this.done.add('kite');
    }
    if (this.current?.id === 'together') {
      this.togetherShown = (this.togetherShown ?? 0) + dt;
      if (this.togetherShown > 3) this.done.add('together');
    }
    // A warning read for a few seconds is a warning learned.
    if (this.current?.id === 'redInk') {
      this.redShown = (this.redShown ?? 0) + dt;
      if (this.redShown > 2.5) this.done.add('redInk');
    }
    if (this.current?.id === 'deflect') {
      this.deflectShown = (this.deflectShown ?? 0) + dt;
      if (this.deflectShown > 6) this.done.add('deflect');
    }
    if (this.current?.id === 'combo') {
      this.comboShown += dt;
      if (this.comboShown > 7) this.done.add('combo');
    }

    const showing = this.current;
    if (showing) this.shownFor += dt;

    // Done, or no longer true? Cross it out or let it go.
    if (showing) {
      const isDone = this.done.has(showing.id) && !showing.repeat;
      const stale = !showing.when(c);
      // What you're doing changed (you let go of the Coil, say): don't leave a wrong slip up.
      const wrongNow = stale && showing.id !== 'hint' && !free(c) !== Boolean(this.shownBusy);
      if ((isDone || stale) && (this.shownFor >= (isDone ? 0 : MIN_SHOWN) || wrongNow)) {
        this.hud.prompt(null, null, isDone);
        this.current = null;
        this.gap = showing.id === 'hook' ? 0.1 : GAP;
      } else {
        this.hud.prompt(showing.id, showing.text(c));
        const better = this.pick(c);
        if (better && better !== showing && (this.shownFor >= MIN_SHOWN || better.urgent) && LESSONS.indexOf(better) < LESSONS.indexOf(showing)) {
          this.show(better, c);
        }
        return;
      }
    }
    if (this.gap > 0) {
      this.gap -= dt;
      return;
    }
    const next = this.pick(c);
    if (next) this.show(next, c);
  }

  pick(c) {
    for (const l of LESSONS) {
      if (!l.repeat && this.done.has(l.id)) continue;
      if (l.when(c)) return l;
    }
    return null;
  }

  show(lesson, c) {
    this.current = lesson;
    this.shownFor = 0;
    this.shownBusy = !free(c);
    this.hud.prompt(lesson.id, lesson.text(c));
  }

  // The bones marker only needs to be there while you're learning about bones,
  // or when you're short.
  wantsBones(c) {
    return !this.done.has('bones') || c.rounds <= 1;
  }
}
