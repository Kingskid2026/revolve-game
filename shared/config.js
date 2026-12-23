// Shared numbers for server and client. Units are meters and seconds.
// Movement is simulated on both sides from these, so change them here only.
export const CONFIG = {
  tickHz: 30,
  maxPlayers: 2,
  botJoinDelay: 0, // a solo player gets a partner right away; a second human replaces it
  player: {
    maxHp: 100,
    halfW: 0.35,
    height: 1.7,
    chest: 1.15,
    speed: 8.5,
    groundAccel: 75,
    airAccel: 38, // plenty to bend a flight you're already on, or steer back to a ledge
    airMax: 9.5,
    gravity: 26,
    terminal: 46,
    jump: 10.6,
    coyote: 0.2,
    jumpBuffer: 0.2,
    stepUp: 0.55,
    snapDown: 0.5, // running downhill or off a curb stays on the ground this far
    reviveTime: 2.5,
    reviveHp: 35, // nobody gets back up fresh
    reviveRange: 3.2,
    pickupRange: 1.5,
    magnetRange: 5,
  },
  harpoon: {
    maxRounds: 5,
    range: 58,
    reel: 60, // pull toward the hook, m/s^2
    maxSpeed: 31,
    perpDamp: 1.6, // how fast sideways drift dies while reeling. Low enough that a line fired on the run swings
    steer: 18, // air control while reeling
    gravityScale: 0.45,
    maxTime: 5,
    hangTime: 15,
    arrive: 1.9,
    arriveSpeed: 13, // how fast you're still going when you reach a fixed point
    brake: 45, // how hard the line eases off on the way in
    grabAt: 1.2, // this close to a ledge's hanging spot, the hands are on it
    vaultReach: 6, // an edge this close below a box top lifts you over it
    edgeSlide: 16, // a hit under a slab slides to an edge this close
    vaultClear: 1.7,
    vaultIn: 6,
    hangJump: 11,
  },
  // Help with the climb, and only the climb: server/assist.js. Nothing here touches an enemy.
  assist: {
    // Where you last stood still this long is where a partner's line up goes. Falls themselves are
    // checkpoint's: nobody is put back in mid-air any more.
    fall: { stoodFor: 0.25 },
    // Out of a fight, rounds come back with no bones, up to this many.
    refill: { every: 3, upTo: 3, clearOf: 25 },
    // How long a section's fight holds its seal, less for each fall and down. A wipe opens it now.
    // A harpoon shot this close to a surface finds it (degrees). The next hook point has a wider pull.
    // meleeFacing widens every strike's arc a little: facing only, never its reach.
    aim: { rays: 6, rings: [1.5, 3], hintCone: 4, meleeFacing: 0.1 },
    // Offer a line up after this long with no progress. A fall counts as this much of the wait.
    // Sooner for someone this far below a human partner. A landed blow holds it off this long.
    rescue: { after: 70, perFall: 8, height: 1.5, apartBy: 24, apartAfter: 25, fightGrace: 10, pull: 0.7 },
    // The word on the win screen: minutes, plus these for each of what went wrong.
    rank: { perDown: 0.5, perFall: 0.1, perRescue: 1, words: [[6.5, 'Stormbreaker'], [9, 'Keeper'], [13, 'Climber']], last: 'Stubborn' },
    seal: { after: 75, perFall: 10, perDown: 15, soonest: 25, forgetAt: 90 },
  },
  // Grabbing an edge. Everything here is measured from the top of the edge.
  ledge: {
    reach: 2.9, // a top this far above your feet is in your hands, from a jump or a fall
    hang: 1.5, // feet this far below the top while hanging
    settle: 0.13, // the moment of catching yourself against the wall
    beat: 0.36, // how long you hang before pulling up
    lowBeat: 0.06, // a low edge barely stops you
    lowRise: 1.25, // an edge lower than this is a quick mantle
    pull: 0.62, // pull-up and over, for a full hang
    lowPull: 0.34,
    over: 0.34, // the last part of the pull that's the step over the edge
    inset: 0.62, // how far in from the edge you finish
    gap: 0.03,
    wish: 0.1, // how much you must be pushing at it, if you aren't already moving into it
    speed: 2, // moving into it this fast is a grab even with no keys held
    leap: 7,
    away: 2,
    regrab: 0.4,
    pullIn: 1.5,
  },
  melee: {
    highUp: 3.5, // an enemy this far above you and this far away counts as out of a blade's reach, for what the game tells you
    // What the playtesters and the tutorial assume about ordinary reach and pace.
    range: 3.8,
    cooldown: 0.34,
    // A click this early still counts, and the chain stays open this long after a hit.
    buffer: 0.27,
    chain: 0.5,
    // Clicking this soon after letting go of the line is still a reel strike.
    reelAfter: 0.35,
    moves: {
      // wind + active + recover is the commitment: seconds that can't be taken back.
      // step: m/s forward for stepT seconds. moveScale: how much your keys still count.
      slash: { id: 1, type: 'slash', wind: 0.067, active: 0.1, recover: 0.167, damage: 20, range: 3.8, arc: 0.15, step: 9, stepT: 0.133, moveScale: 0.45 },
      cross: { id: 2, type: 'slash', wind: 0.1, active: 0.1, recover: 0.2, damage: 27, range: 4.1, arc: 0.05, step: 10.5, stepT: 0.133, moveScale: 0.45 },
      // The finisher: a heavy load, then everything around you goes up, not just what's in front.
      launcher: { id: 3, type: 'launcher', wind: 0.2, active: 0.1, recover: 0.267, damage: 46, range: 4.4, arc: -1, step: 12, stepT: 0.133, moveScale: 0.25, hop: 9.5 },
      // A short hang, then down along your aim. Enemies under you are in reach the whole dive,
      // which lasts until you land, and the landing itself throws what's around you.
      air: { id: 4, type: 'air', wind: 0.1, active: 0.2, recover: 0.2, damage: 34, range: 4.6, arc: -0.15, drift: 5, diveMin: 3, diveMax: 20, hangs: 2, quakeRange: 3.8, quakeDamage: 20 },
      // Swinging into something: the faster you're going, the harder and wider it lands.
      reel: { id: 5, type: 'slam', wind: 0.033, active: 0.2, recover: 0.167, damage: 45, maxDamage: 95, range: 4.6, maxRange: 5.8, arc: -0.1, minSpeed: 10, fullSpeed: 31, plateDamage: 60 },
    },
    // Harpoon slam, when the reel itself arrives at an enemy.
    slamDamage: 60,
    slamBounce: 8,
    slamKeep: 0.35,
    // How each blow throws what it hits, m/s: away, and up. A move's own row wins over its type's.
    // shotFull is a slingshot let go at full stretch: it throws a crawler off its feet.
    knock: { slash: [3, 1.2], cross: [6, 3.2], launcher: [2.5, 12.5], air: [6, -18], quake: [7, 7], slam: [13, 7], shot: [1.5, 1], shotFull: [6, 5] },
    launchedFor: 1,
    launchedGravity: 20,
    launchedRecover: 0.7,
    launchedMult: 1.7, // in the air it can't guard: the launch sets up the kill
    punish: 1.5, // spent after an attack you got out of the way of
  },
  // Bones are harpoon reloads too, so every shot is a choice. They go from a slingshot kept in the
  // cloak: hold to reach in and pull it out (pull), keep holding to stretch the band (stretch), let
  // go to fire. A tap fires as soon as it's out, weakly (tapDamage, tapSpeed), and the next has to
  // wait tapCooldown, where a full stretch waits only cooldown, so tapping never out-fights drawing.
  // A full stretch hits like a good blade blow, from anywhere, and throws what it hits
  // (knock.shotFull). It never hits harder than the old thrown bone did, so killing stays hard. Any
  // shot stops a wind-up and cracks armor; a launcher still hits harder. With nothing fired for stow
  // seconds it goes back in. slack is how far the server lets a draw run ahead of its own clock, or
  // a shot come early by it, for an input that arrived late.
  shot: { bones: 1, damage: 26, tapDamage: 12, launchedMult: 1.5, speed: 62, tapSpeed: 44, radius: 0.4, life: 1, stick: 1.4, cooldown: 0.3, tapCooldown: 0.6, pull: 0.3, stretch: 0.6, stow: 1.6, creakEvery: 4, slack: 0.1, botEvery: 7, botDamage: 7, botRange: 22, botOutOfReach: 3.5 },
  // Time is whole ticks of dash, the last at exit speed. On the ground that's about 7 m: friction
  // takes 2.5 m/s off each tick. The invulnerable part is the first 0.233 s; a dodge that really
  // goes through something hands the dash straight back. edgeDrop: a dash along the ground
  // stops at a fall this deep rather than throw you off it. Jump first to dash across a gap.
  dodge: { speed: 31, time: 0.267, invulnerable: 0.233, cooldown: 0.9, exit: 9, airUses: 1, edgeDrop: 3, wallStop: 0.3 },
  reload: { bonesPerRound: 1, time: 0.5 },
  // The cloak (server/cloak.js). Tap: a flick that dazes what's in front, or, as a blow lands, a
  // deflect that cracks its mask. Hold: the cloak goes stiff as canvas while its cloth lasts.
  // Only blows that warn with a white-gold glint can be caught; red ink means dash.
  // A press is judged against what the player saw: each input says which snapshot was on screen
  // (drawLag behind it, how far the monsters are drawn behind their snapshot), and the server looks
  // back up to rewind seconds. A press seen from early before a blow lands to clean after it is a
  // clean deflect; to late after, it still stops it but takes chip of it. So that a press still on
  // its way can count, every glint blow waits (the player's own lag plus late, up to maxHold)
  // before it lands. Every tap spends tapCost of the cloth and shuts the cloak for lockout; only a
  // deflect gives both back. A press while it's shut does nothing, and keeps it shut mash longer.
  cloak: {
    early: 0.12, clean: 0.08, late: 0.2, chip: 0.2, tapCost: 0.15, lockout: 0.5, mash: 0.35,
    drawLag: 0.06, rewind: 0.4, maxHold: 0.5,
    flick: { range: 3.2, facing: 0.2, daze: 0.45, immune: 2.5, rate: 0.12 },
    deflect: { knock: 7, up: 3, daze: 0.6 },
    cracks: { drone: 2, crawler: 3 }, crackHeal: 8, // deflects to break its mask; with none for crackHeal seconds, one crack heals
    open: 1.4, openRate: 0.25, finisher: 1.6, // a broken mask: slowed right down, and the next blade blow, one only, lands this much harder
    guard: { after: 0.22, facing: 0.2, drain: 0.3, hitCost: 0.014, refill: 0.22, refillAfter: 1, reopen: 0.35, knock: 0.3 },
    // A dash begun, as the player saw it, within `within` seconds of a committed blow reaching them:
    // only that monster slows.
    slow: { rate: 0.3, time: 1.5, within: 0.1 },
    // A downed sibling's lantern-spirit: up from `after` seconds down for `last` seconds. A cloak
    // press within reach, or a blade blow that covers it, brings them back. Then the slow revive.
    spirit: { after: 0.6, rise: 1.2, last: 3.6, height: 2.2, reach: 4.5, size: 0.6, hp: 30 },
  },
  drone: {
    maxHp: 45,
    radius: 0.8,
    speed: 8,
    accel: 18,
    orbit: 4.6,
    hover: 1.7,
    engage: 11, // only wind up from this close
    windup: 0.75,
    aimLock: 0.25, // stops tracking this long before the lunge, so a sidestep works
    lungeSpeed: 16,
    lungeTime: 0.55,
    damage: 11,
    hitRange: 1.5,
    restMin: 1.8,
    restMax: 3.8,
    maxLunging: 2,
    aggro: 42,
    bones: 2,
    knockback: 5.5,
    stagger: 0.55,
    stun: 0.09,
    boneBurst: 7,
  },
  bone: { burstTime: 0.38, homeRange: 70, homeAccel: 90, homeMax: 46, drag: 2.2, gravity: 16 },
  // A slash barely scratches one and won't stop it once it's coming. Launch it and finish it in
  // the air, or dash its pounce and cut it down while it's spent. See reactions and melee.punish.
  crawler: {
    maxHp: 94, // a full chain and one more in the air, or a launch and a dive
    radius: 0.95,
    clear: 0.55, // body height over the surface it walks on
    speed: 10.5,
    stalkSpeed: 7,
    accel: 46,
    ring: 6, // how close it circles before it commits
    engage: 13,
    windup: 0.55,
    aimLock: 0.2, // stops tracking this long before the pounce, so a sidestep works
    pounceSpeed: 20,
    gravity: 30,
    damage: 32,
    hitRange: 1.75,
    knockback: 6,
    restMin: 0.5,
    restMax: 1,
    pounceMin: 0.6,
    pounceMax: 1.8,
    maxPouncing: 3,
    packGap: 0.3, // one goes and the rest follow this far apart, so one dash doesn't answer them all
    pairExtra: 1, // one more in each wave for a second person
    aggro: 48,
    stallTime: 2.4, // not getting closer for this long: it jumps
    // Knocked off the floor it stood on, it dies this far below it, rather than land on the floor
    // below and climb back. From fallShow below, it's drawn curling up as it goes.
    fallDie: 3.5,
    fallShow: 0.9,
    bones: 2, // fewer of them, same bones to climb with as before
    boneBurst: 7,
  },
  // Hack it up link by link, or dash the bite and kill the head while it's spent: the head
  // takes the whole body with it.
  centipede: {
    links: 5,
    spacing: 1.75,
    linkHp: 70,
    headHp: 130,
    radius: 1.25,
    clear: 0.5,
    speed: 7,
    accel: 26,
    rearAt: 9,
    // It comes in surges: this much faster than speed for surgeMin to surgeMax seconds, then all but
    // still (stillSpeed) for stillMin to stillMax. On average a little quicker than speed.
    surge: 1.3,
    surgeMin: 0.7,
    surgeMax: 1.6,
    stillSpeed: 0.1,
    stillMin: 0.14,
    stillMax: 0.42,
    rear: 0.65,
    aimLock: 0.2,
    bite: 0.45,
    biteSpeed: 22,
    biteDamage: 42,
    hitRange: 2.2,
    knockback: 9,
    rest: 1,
    every: 1.8,
    bodyDamage: 14,
    bodyCooldown: 1.2,
    gravity: 30,
    stallTime: 3,
    headArmor: 0.5, // the head takes this much of a blow
    headPunish: 3, // and this many times that once it's spent after a bite
    headKillsBody: true,
    bones: 1,
    headBones: 3,
    boneBurst: 8,
  },
  flyer: {
    maxHp: 60,
    armor: 95,
    radius: 1.5,
    speed: 8,
    accel: 14,
    hoverR: 11,
    hoverUp: 7.5,
    aim: 0.7,
    shootMin: 1.6,
    shootMax: 2.6,
    boltSpeed: 12.5,
    boltDamage: 24,
    boltRadius: 0.75,
    boltLife: 5,
    boltKnock: 9,
    diveNear: 9,
    diveEvery: 4, // dives this often anyway, so nobody without rounds is stuck looking up
    diveWind: 0.65,
    diveLock: 0.22,
    diveSpeed: 27,
    diveDamage: 36,
    knockback: 9,
    hitRange: 2,
    rest: 1.6,
    exposed: 2.3,
    // No line to you: it finds a way round (never through), to somewhere this far out on your open
    // side and this far above you, where it can see you.
    dropR: 7,
    dropUp: 2.2,
    armorMult: { slash: 0.4, launcher: 0.7, air: 1, slam: 1.6, shot: 2.2 }, // a bone or a slam cracks it; a blade only rings
    exposedMult: 1.4,
    bones: 3,
    boneBurst: 8,
  },
  // How a kind takes each blow: damage multiple, stagger time, and for a flyer the shove,
  // since it's heavier than CONFIG.melee.knock assumes. How far blows throw things is knock.
  reactions: {
    crawler: { slash: [0.6, 0.25], launcher: [1, 0], air: [1, 0.3], slam: [1, 0.55], shot: [1, 0.3] },
    centipede: { slash: [0.7, 0], launcher: [1.2, 0.4], air: [1.3, 0.2], slam: [1.2, 0.7], shot: [1, 0.08] },
    flyer: { slash: [1, 0.22, 4], launcher: [1, 0, 3], air: [1, 0.3, 6], slam: [1, 0.6, 9], shot: [1, 0.12, 2] },
  },
  // Each section's fight, in waves. The next wave comes once the last one is dead.
  waves: [
    [{ crawler: 2 }, { crawler: 3 }],
    [{ crawler: 3 }, { crawler: 1, flyer: 1 }],
    [{ centipede: 1 }, { crawler: 1, flyer: 1 }],
    [{ crawler: 2, flyer: 1 }, { flyer: 1 }],
    [],
    [],
  ],
  wavePause: 1.4,
  coil: {
    segments: 64,
    radius: 6.5,
    spacing: 0.105, // radians between segments along the path
    speed: 0.2, // radians per second of path clock
    orbit: 47,
    baseY: 146,
    tailDrop: 70,
    riseDepth: 170,
    riseTime: 6,
    thrashAmp: 2.6,
    neck: 18,
    rearUp: 20,
    rearBack: 12,
    strikeRest: 5.2, // how high the skull's center sits when it lands
    strikeShort: 21, // how far short of the target its base stops, since the skull is long
    capY: 178, // the ceiling while it's alive, so riding its back never hits the seal
    plateHp: 130,
    pairDamage: 0.75,
    plateIndices: [47, 37, 27, 16, 4], // broken in this order, tail to head
    relight: 3,
    damage: 24,
    hitCooldown: 1.4,
    knockback: 14,
    riderGrace: 1.2,
    throwTime: 1.5, // how long the dead Coil's riders take to reach a raft
    breakThrowDelay: 0.5,
    // Standing on its back. You stay on with no key held, until something gets you off.
    ride: {
      walk: 9, // m/s along and around the body
      sideMax: 0.75, // radians either way around the body from the top of its back
      skin: 1.06, // where the feet stand, in body radii
      settle: 0.3, // landing: how long the feet take to come down onto the bones
      skid: 5, // how much of the speed you arrive with carries on as a skid along it
      skidAccel: 16, // how hard the feet bite during the settle
      leapUp: 11, // Space: off its back, this fast away from it
      leapOut: 7, // and this fast toward where you're going or looking
      keepMax: 24, // the body's speed you keep when you come off, at most
      regrab: 0.3, // seconds after coming off before your feet can land on it again
      throwOut: 15, // thrown: flung away from the spire, on top of the body's own speed
      throwUp: 11,
      throwSafe: 1.4, // nothing on the body hurts you for this long after a throw
      throwRegrab: 1.2, // and you can't just land back on it: the harpoon is the way back
      throwRound: 1, // thrown with an empty harpoon, you get this much in it
      knockMin: 4, // a blow that shoves you this hard knocks you off
      knockKeep: 0.6, // how much of the body's speed you keep when knocked off
      boom: 12, // camera distance while riding
      lift: 1.7, // and how much higher it stands
      clear: 1.6, // how far off the bones the camera keeps
      fov: 78, // a little wider than on foot, for the speed
      roll: 0.07, // how far the horizon leans with the body, at most
      restFocus: 4.5, // how fast the camera follows the neck rearing and striking
    },
    // By plates broken: 0, 1, 2, 3, 4.
    rates: [1, 1.15, 1.3, 1.45, 1.6],
    strikeEvery: [0, 9, 8, 7, 5],
    thrashEvery: [18, 15, 13, 12, 11], // seconds with someone on its back before it bucks
    // What it sends after you, by plates broken, and how much it keeps on the rafts.
    summonEvery: [15, 15, 14, 13, 12],
    maxMinions: [2, 2, 3, 3, 3],
    brood: [{ crawler: 2 }, { crawler: 2 }, { crawler: 1, flyer: 1 }, { flyer: 1, crawler: 1 }, { centipede: 1 }],
    broodTime: 1.4,
    broodLinks: 4,
    // Bone shards spat in a fan: slow, wide, and you can see them all the way in.
    volley: { every: [0, 12, 10, 9, 7], reach: 75, wind: 1.6, speed: 15, count: [0, 3, 5, 5, 7], spread: 0.17, damage: 24, radius: 1.15, life: 7, knock: 9 },
    // Ribs fall from above onto marked rings.
    rain: { every: [0, 0, 13, 11, 9], wind: 1.5, radius: 3.4, damage: 32, knock: 8, perPlayer: 3, scatter: 7 },
    doubleStrikeAt: 3,
    strike: { rear: 1.8, lock: 0.85, hit: 0.26, stuck: 2.6, back: 1, radius: 6, damage: 55, knockback: 13, maxAngle: 1.5, slowRate: 0.3 },
    thrashWarn: 1.4,
    cacheEvery: 20,
    // The night runs out. Seconds from when it starts to rise, then wipes. closeShare: the last plate at or
    // under this share of its hp is nearly through, and buys one extend (or one more wipe).
    defeat: { after: 300, warn: 30, wipes: 4, closeShare: 0.35, extend: 30 },
    // The film of its rise. hold: the longest its first attack and the defeat clock wait for it.
    // riseAt: how far into the wait it starts coming up. startBy: a film asked for later than this isn't waited for.
    film: { hold: 60, riseAt: 13, startBy: 3 },
  },
  // The moves that take both of you.
  coop: {
    // Launch and strike. mult and flat are what a partner's blow on something launched is worth.
    strike: {
      mult: 2.5,
      flat: 40,
      popTime: 1, // how long a centipede's link rears up off a launcher
      popHeight: 3,
      kiteReach: 18, // Kite answers a launch from this far
      kiteChance: 0.6, // the first one always
      kiteDelay: 0.3, // a beat, so you see what you did
      kiteBlow: 18,
      kiteLaunchEvery: 11,
      kiteLaunchNear: 9, // it only throws something up if you're this close to it
      kiteLaunchBlow: 12,
      cueRange: 24, // how near your partner must be for the game to mention it
    },
    // Partner pull. upTo: they can't be more than this above you, or the line takes you to them.
    pull: {
      cooldown: 8,
      minDist: 5,
      upTo: 1.5,
      overHead: 3, // a clear line to this far over your head is a way in over an edge
      catchFall: 11, // falling this fast is a catch: no cooldown, from any height
      start: 2, // eases in: the pulled client hears about it a round trip late, so this is what it has to catch up
      accel: 55,
      speed: 27,
      brake: 70,
      exit: 5, // how fast they're still coming when they let go, so they land on your side of the edge
      arrive: 1.1,
      over: 1, // aims this far above your feet, so they come in over the lip
      time: 2.6,
      climb: 13, // against something in the way: up it
      stall: 0.4, // not getting closer for this long: the rope lets go
      grabWithin: 3.2, // an edge any lower than this, against where it's taking you, is only something to go over
      gotYou: 4.5,
      kiteBehind: 9, // Kite hauls you up if you're this far below it
      kiteWait: 2.5, // for this long, standing there
    },
  },
  // Kite is a hand, not a net: a slow revive, a couple per section, a rare catch, and it goes down too.
  bot: { zipSpeed: 19, followDist: 6, attackRange: 3.4, damage: 10, attackEvery: 1.2, plateDps: 11, plateFloor: 0.3, plateReach: 3, huntRange: 9, catchEvery: 22, climbCatchEvery: 14, catchTime: 2.2, catchFall: 15, reviveTime: 3.5, revives: 2, selfRevive: 9, selfHp: 40, decoy: 2 },
  // The climb stays easy: a fall with nothing around costs what it always did, and rounds always
  // come back. What failing costs in a fight: health and bones, never a long way back. Each wipe or bleed-out also
  // takes mercyStep off what hits you until the next section, so nobody is ever walled, and the
  // first two sections hit softer (damageRamp) while you're learning what a warning looks like.
  // Falls: nothing puts you back in mid-air. A fall of fallDrop or more (two floors) lands hard: landBeat
  // seconds flat on the ground, then, if you came down lower than getUpAbove over the lantern, you're
  // back at it with the fall's cost. Higher than that, you get up where you are. Landing more than
  // fallBelow under the lantern sends you back too. Above the clouds there's nothing to land on: a
  // fall that started over cloudTop ends when you sink into them, at cloudKill, unless there's a floor
  // under you no lower than cloudFloor (a tier's roof, a deck): then you land on it like any fall.
  // floorY: out of the world.
  checkpoint: { radius: 7, fallDrop: 24, landBeat: 1.1, getUpAbove: 6, cloudTop: 104, cloudKill: 99, cloudFloor: 56, floorY: -30, fallBelow: 26, fallHpCost: 10, fightFallHpCost: 25, coilFallHpCost: 12, fallBonesKept: 0.5, respawnRounds: 3, teamReviveDelay: 3, teamReviveHp: 50, trickleTime: 2.5, downedTimeout: 8, downedSelfHp: 30, downedBonesDropped: 0.5, mercyStep: 0.15, mercyFloor: 0.55, damageRamp: [0.7, 0.85, 1, 1, 1, 1] },
  regen: { delay: 7, rate: 3, cap: 60 }, // it takes the edge off, and stops well short of full
  hurtGrace: 0.25,
  fx: { burstMaxCover: 0.3 }, // a hit's burst never spans more than this share of the screen's height, each way from its middle
  camera: {
    boom: 5.6,
    rideBoom: 9.5, // pull back on the Coil, so you can see what you're riding
    shoulder: 0.75,
    closeShoulder: 0.55, // squeezed in, the shoulder shrinks with the boom, so you stay in the frame
    pivotUp: 1.55,
    radius: 0.22, // the lens's size against walls: wide enough for the near plane's corners
    skin: 0.3, // how far from a wall the lens stops
    minBoom: 0.6,
    growRate: 5, // how fast the boom comes back out
    orbitRate: 6, // how fast the lens swings to a clear side
    orbitLift: [0.25, 0.5], // tries these lifts of the lens, and one drop, when the straight line back is blocked
    orbitDrop: 0.26,
    orbitSide: 0.45,
    orbitCost: 0.35, // meters of boom a full radian of swing must win back to be worth it
    orbitStick: 0.3, // meters a new side must win by, so the lens doesn't dither
    clearAt: 0.92, // this share of the full boom, straight back, counts as clear
    lookAhead: 0.2, // seconds of falling to see past, so a roof's lip doesn't catch the lens
    cutFovMargin: 4,
    cutPast: 0.12, // how far past a wall behind you the picture starts
    closeFov: 14, // degrees wider when squeezed in, so a tight spot still shows the room
    hideWithin: 0.5, // your own figure only goes away when the lens is really inside it
    sliceR: 17,
    sliceMove: 3,
  },
  adapt: { settle: 1.5, slow: 45, slowAfter: 2, dire: 28, direAfter: 1, direStep: 2, fast: 57, recoverAfter: 8, recoverMax: 120, failWindow: 20, ratioStep: 0.25, lowRatios: [0.85, 0.7] }, // seconds, frames per second and pixel ratios, for lowering quality on weak machines
  // Camera language and moments (public/js/cinema.js). None of it affects the rules.
  cinema: {
    on: { speed: true, clouds: true, coilRise: true, coilDead: true, kill: true, down: true, together: true, lantern: true, reveal: false, lens: true, landing: true }, // each effect turns off here
    maxFov: 18, // degrees the moments may add, all together
    calmFov: 6,
    maxBoom: 4.2, // meters
    maxBars: 0.12, // letterbox, as a share of half the frame's height
    calmSlow: 0.8, // the slowest the picture runs with calm on (?calm, or the OS's reduced motion)
    skipOut: 0.4, // how fast a moment clears when you act
    slowOut: 0.25,
    dangerNear: 15, // an enemy this close and the framing stays out of the way
    gradeBelow: 3, // the always-on grade goes at this adaptive quality; moments still draw
    mouseCancel: 0.03, // radians of the player's own mouse that end a look
    endBars: 0.1,
    speed: {
      from: 9, to: 28, rise: 5, fall: 2.2,
      boom: 1.25, fov: 3,
      bankAt: 24, roll: 0.06, rollRate: 3.2,
      trail: 0.024, sway: 0.5, swayRate: 7,
      stretch: 0.055, lines: 0.85,
      releaseSpeed: 13, releaseFall: -5, releaseEvery: 5, releaseFov: 8, releaseSlow: 0.5, releaseHold: 0.26,
    },
    clouds: {
      from: 96, at: 104, // camera heights: the white closes in, and you're out
      approach: 0.7, flash: 1.25,
      hold: 1.0, out: 2.6, fov: 15, boom: 2.6, bars: 0.085, slow: 0.4, slowFor: 0.95,
      lookFor: 3.2, moon: { x: 300, y: 480, z: -760 },
      caption: 'No one alive has seen it', title: 'The Sky',
    },
    coilRise: { hold: 3.7, out: 1.1, fov: 7, boom: 2.6, bars: 0.1, lookFor: 4.6, lookRate: 2.1 },
    coilDead: { hold: 5, out: 2, fov: 9, boom: 3, bars: 0.11, lookFor: 3.4, lookRate: 2.4, flash: 0.5, flashFade: 1.6, desat: 0.5, desatFor: 2.8, rainFor: 7, rainRate: 70 },
    kill: { hold: 0.28, out: 0.5, fov: -7, slow: 0.32, slowFor: 0.42 },
    down: { desat: 0.82, hold: 0.8, out: 1.1, fov: -5, boom: 1.6, slow: 0.42, slowFor: 0.8 },
    together: { hold: 0.7, out: 0.8, fov: 5, boom: 1.6, lookFor: 1.4, lookRate: 2.4 },
    lantern: { hold: 1.0, out: 1.1, fov: 3, boom: 1.8, bars: 0.05, lookFor: 1.9, lookRate: 2, mateNear: 14, warmFor: 2.6, warmth: 1 },
    reveal: { speed: 1.5, leaveSpeed: 6, after: 0.45, startAt: 0, rise: 16, rays: 10, reach: 9, drop: 16, view: 45, minOpen: 2, in: 1.2, hold: 1.3, out: 1.5, fov: 9, boom: 3.4, lookFor: 2.6, lookRate: 1.5, dropLook: 16, titleFrom: 20 },
    lens: { drops: 0.9, dropsAt: 1, streak: 0.34, streakAt: 0 },
    landing: { from: 7, span: 18, kick: 3.2, spring: 70, damp: 13 },
    grade: {
      // gain r, g, b, lift r, g, b, vignette
      street: [0.985, 1.0, 1.035, 0.0, 0.004, 0.012, 0.26],
      haze: [1.035, 1.0, 0.955, 0.012, 0.005, 0.0, 0.16],
      sky: [0.97, 0.99, 1.05, 0.0, 0.0, 0.014, 0.3],
      lineNight: [0.82, 0.94, 1.0],
      lineHaze: [0.09, 0.05, 0.1],
    },
  },
};
