// The client: lobby, networking, prediction for your own player, and the frame loop.
import { CONFIG } from '/shared/config.js';
import { LEVEL } from '/shared/level.js';
import { buildGrid, newMover, placeRider, pullWay, stepMover, unpackMover } from '/shared/sim.js';
import { coilBack, coilForward } from '/shared/coil.js';
import { newCombat, stepCombat, unpackCombat } from '/shared/combat.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { View, KEYS } from './view.js';
import { loadHero } from './climber.js';
import { Teach } from './teach.js';
import { Story, DEFEAT_LINE } from './story.js';
import { startOpening } from './opening.js';
import { audio } from './audio.js';
import { Voice } from './voice.js';
import { Scenes } from './scenes.js';
import { PROTOCOL } from '/shared/protocol.js';

const $ = (id) => document.getElementById(id);
const statusEl = $('status');
const STEP = 1 / CONFIG.tickHz;
buildGrid(LEVEL);

let ws = null;
let me = null;
let view = null;
let hud = null;
let latest = null;
let teach = null;
let story = null;
let scenes = null;
let opening = null;
let settleTime = 1.3;
let sectionShown = -1;
let settle = 0;
let friendHere = false;
let lastRoomLine = '';
let rescueOffer = null; // what the server's offering: a line to the lantern, or to your partner
let lastFrame = 0;
let acc = 0;
let seq = 0;
let pending = [];
let pred = null;
let combat = newCombat(); // the attack machine, predicted just like the mover
const prevPos = { x: 0, y: 0, z: 0 };
const smooth = { x: 0, y: 0, z: 0 };
// The Coil's body is a pure function of its clock, so the client runs the clock itself: one
// smooth time, ahead of the snapshots by what's in flight, so an input lands on the body as
// it'll be when the server reads it. Drawing, the rider's feet and the reel all use it.
const coilClock = { t: null, aim: 0, rate: 1, stepT: 0 };
const riderShown = { s: 0, a: 0 };
const riderAt = {};
let prevRide = null;
let carriedYaw = null;
let lastShown = null;
let wasRiding = false;
let thrownT = 0;
const input = new Input($('game'));
const voice = new Voice();

// ---- lobby ----
function openSocket(first) {
  if (ws) return;
  statusEl.textContent = 'Connecting…';
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const code = first.t === 'join' ? `?code=${encodeURIComponent(first.code)}` : '';
  const sock = new WebSocket(`${scheme}://${location.host}/ws${code}`);
  first = { ...first, v: PROTOCOL }; // the server turns away a page from before the last deploy
  ws = sock;
  sock.onopen = () => {
    statusEl.textContent = '';
    sock.send(JSON.stringify(first));
  };
  sock.onmessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    handle(msg, sock);
  };
  sock.onclose = () => {
    if (me) return;
    if (ws === sock) ws = null;
    statusEl.textContent = statusEl.textContent || 'Could not connect. Try again.';
  };
}

function handle(msg, sock) {
  if (msg.t === 'error') {
    statusEl.textContent = msg.reason || 'Something went wrong.';
    if (!me) {
      sock.close();
      ws = null;
      document.exitPointerLock?.();
      // A dead link shouldn't be a dead end: Play starts a new climb.
      if (invited) {
        setInvited('');
        history.replaceState(null, '', location.pathname);
        statusEl.textContent = msg.stale ? msg.reason : msg.reason === 'That room is full.' ? 'That climb is full.' : 'That climb has ended.';
      }
    }
  } else if (msg.t === 'joined') {
    if (me) return;
    me = msg;
    history.replaceState(null, '', `?code=${msg.code}`); // a refresh keeps the code, as the banner promises
    startGame();
  } else if (msg.t === 'state' && view) {
    onState(msg);
  } else if (msg.t === 'left' && view) {
    view.removePlayer(msg.id);
  }
}

// ---- title: the real world, the real figures, before anyone's connected ----
const TITLE = { x: LEVEL.spawn.x - 1.4, y: LEVEL.spawn.y, z: LEVEL.spawn.z, yaw: LEVEL.spawn.yaw, pitch: -0.3 };
const STILL = { vx: 0, vy: 0, vz: 0, grounded: true, hook: null };
const titleRow = (id, slot, x) => ({ id, slot, name: '', lookUp: true, faceYaw: TITLE.yaw, hp: 100, m: { x, y: TITLE.y, z: TITLE.z, yaw: TITLE.yaw, g: 1, vy: 0, hook: null } });

function startTitle() {
  try {
    view = new View($('game'), { meId: null, colors: [0xf2efe6, 0xffb060], level: LEVEL });
    view.combat.onCue = (kind, p) => audio.cue(kind, p); // the glint and the red ink, heard
  } catch (err) {
    console.error(err);
    statusEl.textContent = 'Revolve needs WebGL, which this browser has turned off.';
    return;
  }
  scenes = new Scenes(view);
  view.scenes = scenes;
  view.localMover = STILL;
  view.pushState({
    section: 0, capY: 9, over: null, lantern: LEVEL.sections[0].lantern, enemies: [], bones: [], coil: null,
    players: [titleRow('title-a', 0, TITLE.x), titleRow('title-b', 1, TITLE.x + 2.8)],
  });
  lastFrame = performance.now();
  requestAnimationFrame(titleFrame);
}

// A frame's timestamp is when that frame began, which can be before a clock reading taken
// during the same frame's long work. Time never runs backward here: every smoothing in the
// view is exponential in dt, so one negative dt flings whatever it is smoothing.
const frameDt = (now) => Math.max(0, Math.min((now - lastFrame) / 1000, 0.1));

function titleFrame(now) {
  if (me) return;
  requestAnimationFrame(titleFrame);
  const dt = frameDt(now);
  lastFrame = now;
  const t = now / 1000;
  view.update(dt, t, {
    pos: TITLE,
    mover: STILL,
    yaw: TITLE.yaw + Math.sin(t * 0.11) * 0.035,
    pitch: TITLE.pitch + Math.sin(t * 0.17) * 0.012,
    over: null,
  });
  audio.frame(dt, { pos: TITLE, pred: STILL, yaw: TITLE.yaw });
}

const lobby = $('lobby');
const params = new URLSearchParams(location.search);
const invitedTo = (params.get('code') || '').trim().toUpperCase();
let invited = false;

function setInvited(code) {
  invited = Boolean(code);
  lobby.classList.toggle('has-code', invited);
  $('invited-code').textContent = code;
  $('create').textContent = invited ? 'Join the climb' : 'Play';
  $('code').value = code;
}

function play() {
  $('create').blur();
  if (view) input.lock(); // inside the click, so the browser allows it
  if (invited) openSocket({ t: 'join', code: $('code').value, name: 'Friend' });
  else openSocket({ t: 'create', name: 'Friend', films: Boolean(scenes?.on) }); // server/films.js
}

function joinTyped() {
  const code = $('code').value.trim().toUpperCase();
  if (code.length < 4) return;
  if (view) input.lock();
  openSocket({ t: 'join', code, name: 'Friend' });
}

// ---- rooms open now ----
// Polled every 15 s, only while the title screen is up and the tab is visible.
// A failure just leaves the list as it was: creating and joining never depend on it.
const ROOMS_EVERY = 15000;
const roomList = $('room-list');
let roomsTimer = null;

function joinRoom(code) {
  if (me || ws) return;
  if (view) input.lock(); // inside the click, so the browser allows it
  statusEl.textContent = '';
  openSocket({ t: 'join', code, name: 'Friend' });
}

function drawRooms(rooms) {
  roomList.replaceChildren();
  if (!rooms.length) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'No rooms open. Start one and send a friend the link.';
    roomList.append(li);
    return;
  }
  for (const r of rooms) {
    const li = document.createElement('li');
    const cell = (cls, text) => {
      const el = document.createElement('span');
      el.className = cls;
      el.textContent = text;
      li.append(el);
    };
    cell('rc', r.code);
    cell('rp', `${r.players}/${r.max}`);
    cell('rs', r.section || 'Rainstreet');
    if (r.full) cell('rfull', 'Full');
    else {
      const b = document.createElement('button');
      b.className = 'paper-button';
      b.textContent = 'Join';
      b.setAttribute('aria-label', `Join room ${r.code}`);
      b.onclick = () => joinRoom(r.code);
      li.append(b);
    }
    roomList.append(li);
  }
}

async function pollRooms() {
  clearTimeout(roomsTimer);
  roomsTimer = null;
  if (me || document.hidden) return; // resumes on visibilitychange
  try {
    const res = await fetch('/rooms', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.rooms) && !me) drawRooms(data.rooms.slice(0, 12));
    }
  } catch {
    // Keep what is shown.
  }
  if (!me && !document.hidden) roomsTimer = setTimeout(pollRooms, ROOMS_EVERY);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !roomsTimer) pollRooms(); });
pollRooms();

if (/^[A-Z2-9]{4}$/.test(invitedTo)) setInvited(invitedTo);
$('create').onclick = play;
$('join').onclick = joinTyped;
$('solo').onclick = () => {
  setInvited('');
  $('code').value = '';
  history.replaceState(null, '', location.pathname);
  statusEl.textContent = '';
};
$('code').addEventListener('input', () => {
  const box = $('code');
  box.value = box.value.toUpperCase().replace(/[^A-Z2-9]/g, '');
  $('join').classList.toggle('on', box.value.length === 4);
  statusEl.textContent = '';
});
$('code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinTyped();
  e.stopPropagation();
});
// Breaking through the clouds goes quiet.
window.addEventListener('revolve-moment', (e) => { if (e.detail === 'clouds') audio.duck(0.8, 2); });
window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !me) play();
});
audio.boot({ keys: KEYS });
loadHero();
startTitle();
document.body.classList.add('ready');

// ---- invite ----
const inviteUrl = () => `${location.origin}${location.pathname}?code=${me.code}`;
async function copyInvite() {
  if (!me) return;
  const url = inviteUrl();
  let ok = false;
  try {
    await navigator.clipboard.writeText(url);
    ok = true;
  } catch {
    // Older path, for browsers or contexts without the clipboard API.
    const box = document.createElement('textarea');
    box.value = url;
    document.body.append(box);
    box.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    box.remove();
  }
  hud?.flash(ok ? 'Invite link copied. Send it to a friend.' : url);
  $('copy-link').textContent = ok ? 'Copied' : 'Copy link';
  setTimeout(() => { $('copy-link').textContent = 'Copy link'; }, 1800);
}
$('copy-link').addEventListener('mousedown', (e) => e.stopPropagation());
$('copy-link').onclick = (e) => {
  e.stopPropagation();
  copyInvite();
};
$('resume-link').addEventListener('mousedown', (e) => e.stopPropagation());
input.onCopy = copyInvite;

// ---- game ----
function startGame() {
  document.body.classList.add('playing');
  lobby.classList.add('leaving');
  setTimeout(() => lobby.classList.add('hidden'), 520);
  view.meId = me.id;
  view.colors = me.colors;
  view.states.length = 0;
  hud = new Hud(me.code);
  view.hudDry = () => hud.pulse('bones');
  teach = new Teach(hud);
  story = new Story({ hud, teach, view, voice });
  voice.attach(hud);
  scenes.attach({
    hud, voice, story, input,
    send: (m) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); },
    music: (on) => { if (on) audio.hushed = false; else audio.hushMusic?.(); }, // a film is rain and wind
  });
  view.cinema.hud = hud;
  $('resume-link').textContent = inviteUrl().replace(/^https?:\/\//, '');
  pred = newMover(TITLE.x, TITLE.y, TITLE.z, TITLE.yaw);
  view.localMover = pred;
  prevPos.x = pred.x; prevPos.y = pred.y; prevPos.z = pred.z;
  input.enabled = true;
  input.looked = false;
  input.yaw = TITLE.yaw;
  input.pitch = TITLE.pitch;
  settle = 0;
  input.lock();
  document.addEventListener('pointerlockchange', showResume);
  beginOpening();
  showResume();
  requestAnimationFrame(frame);
}

// Only for people: automated test runs ask for it by name.
function openingIsOn() {
  return window.__opening ?? !navigator.webdriver;
}

// Once a session.
function wantsOpening() {
  if (!openingIsOn()) return false;
  if (window.__opening) return true;
  try {
    if (sessionStorage.getItem('revolve-opening')) return false;
    sessionStorage.setItem('revolve-opening', '1');
  } catch { /* private window: it may play again on a refresh */ }
  return true;
}

function beginOpening() {
  if (!wantsOpening()) return;
  const sheet = startOpening({
    relock: () => { if (!input.locked && !window.__noLock) input.lock(); },
    // The paper is opening: from here the camera comes down behind the climber.
    onOpen: (skipped) => {
      document.body.classList.remove('opening');
      input.yaw = TITLE.yaw;
      input.pitch = TITLE.pitch;
      input.looked = false;
      settle = 0;
      settleTime = skipped ? 0.9 : 2.1;
      opening = null;
      if (skipped) voice.stopOpening();
      story.releaseStart(skipped);
      showResume();
    },
    onDone: () => {},
    // The film carries its own voices. The paper is read aloud, and stays up until it's done.
    paperVoice: () => voice.opening(),
  });
  if (!sheet) return;
  story.holdStart();
  opening = sheet;
  window.__lastOpening = sheet;
  document.body.classList.add('opening');
}

// "Any key": the keys that do something with what you carry, when they can't.
window.addEventListener('keydown', (e) => {
  if (!me || !latest || e.repeat || opening || latest.over) return;
  const row = myRow(latest);
  if (!row || row.downed) return;
  if (e.code === 'KeyE') teach?.on('dash');
  else if (e.code === 'KeyQ') {
    teach?.on('shot');
    if (row.bones < (CONFIG.shot?.bones ?? 1)) hud?.flash('No bones to fire. Kill something first.');
  } else if (e.code === 'KeyC') teach?.finish('kite');
  else if (e.code === 'KeyR' && row.bones < CONFIG.reload.bonesPerRound && pred.rounds < CONFIG.harpoon.maxRounds) {
    hud?.flash('No bones to load. Kill something first.');
  }
});

// Someone chose Play again: the room starts over and everyone in it comes along.
// Try again is the same, but back to the Coil's lantern rather than the street.
const goAgain = (at) => () => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'again', at }));
  else location.href = location.pathname;
  input.enabled = true;
  input.lock();
  document.activeElement?.blur?.();
};
$('again').onclick = goAgain();
$('retry').onclick = goAgain('coil');

function showResume() {
  const ended = Boolean(latest?.over);
  const paused = !input.locked && !ended && !window.__noLock && !opening;
  $('resume').classList.toggle('hidden', !paused);
  document.body.classList.toggle('paused', paused);
}

function myRow(state) {
  return state?.players.find((p) => p.id === me.id);
}

// Both climbers have started again in the same room, after someone chose Play again.
function resetClimb(msg) {
  const back = msg.section > 0; // Try again: already at the fight, no need to announce it
  hud.resetEnding();
  rescueOffer = null;
  scenes.reset(back);
  story.reset(back);
  cueKey = '';
  cuePending = null;
  audio.reset();
  view.cinema.reset();
  // The rain comes back for the next climb.
  if (view.closeSky) view.closeSky();
  else if (view.look) { view.look.open = 0; view.look.openRate = 0; }
  teach.hint('', 0);
  pending = [];
  pred = newMover(LEVEL.spawn.x, LEVEL.spawn.y, LEVEL.spawn.z, LEVEL.spawn.yaw);
  view.localMover = pred;
  combat = newCombat();
  view.localCombat = combat;
  coilClock.t = null;
  view.coilClock = null;
  prevRide = null;
  prevPos.x = pred.x; prevPos.y = pred.y; prevPos.z = pred.z;
  smooth.x = 0; smooth.y = 0; smooth.z = 0;
  view.endT = 0;
  view.coilFall = 0;
  view.coilLocalT = undefined;
  sectionShown = back ? msg.section : -1;
  input.yaw = back ? Math.atan2(msg.lantern.x, msg.lantern.z) : LEVEL.spawn.yaw;
  input.pitch = 0.18;
  input.looked = true;
  input.enabled = true;
  showResume();
}

function onState(msg) {
  const wasOver = latest?.over;
  latest = msg;
  if (wasOver && !msg.over) resetClimb(msg);
  view.pushState(msg);
  hud.update(msg, me.id);

  const row = myRow(msg);
  if (row) {
    document.body.classList.toggle('slot1', row.slot === 1);
    // Rewind to what the server says, then replay what it hasn't seen yet.
    const before = { x: pred.x, y: pred.y, z: pred.z };
    unpackMover(row.m, pred);
    if (row.atk) unpackCombat(row.atk, combat);
    pending = pending.filter((inp) => inp.seq > row.seq);
    const capY = msg.capY;
    const c = msg.coil;
    if (c?.alive) {
      coilClock.rate = c.rate;
      coilClock.aim = c.t + pending.length * STEP * c.rate;
      if (coilClock.t === null) { coilClock.t = coilClock.aim; coilClock.stepT = coilClock.aim; }
    } else coilClock.t = null;
    if (!row.downed) {
      const n = pending.length;
      const base = coilCtx();
      pending.forEach((inp, k) => {
        if (inp.frozen) return; // sent while the game was paused for a film: the server drops it too
        const coil = base && { ...base, t: base.t - (n - 1 - k) * STEP * base.rate };
        stepMover(pred, stepCombat(combat, pred, inp, null, LEVEL), STEP, LEVEL, { capY, coil });
      });
      // Your feet are on the body we're drawing, whatever clock the server was on.
      if (pred.ride && base) placeRider(pred, base);
    }
    const dx = before.x - pred.x;
    const dy = before.y - pred.y;
    const dz = before.z - pred.z;
    if (Math.hypot(dx, dy, dz) > 5) {
      smooth.x = 0; smooth.y = 0; smooth.z = 0;
      prevPos.x = pred.x; prevPos.y = pred.y; prevPos.z = pred.z;
    } else {
      smooth.x += dx; smooth.y += dy; smooth.z += dz;
    }
  }

  scenes.onEvents(msg.events ?? [], msg);
  for (const ev of msg.events ?? []) onEvent(ev);
  scenes.onState(msg);
  if (msg.section !== sectionShown) {
    sectionShown = msg.section;
    story.section(msg.section, msg.name);
  }
  objectiveCue(msg, msg.events ?? []);
  hud.setObjective(msg.name, objectiveLine(msg));

  const friend = msg.players.some((p) => p.id !== me.id && !p.bot);
  if (friend !== friendHere) {
    if (!opening) hud.flash(friend ? 'Your friend is here.' : 'Your friend left. Kite climbs with you.');
    friendHere = friend;
  }
}

// What to do right now, in as few words as it takes.
function reachedLantern(msg) {
  const here = LEVEL.sections[msg.section]?.lantern;
  const at = msg.lantern;
  return Boolean(here && at && here.x === at.x && here.y === at.y && here.z === at.z);
}

function objectiveLine(msg, ignoreDown = false, noWait = false) {
  const s = LEVEL.sections[msg.section];
  const row = myRow(msg);
  const waiting = noWait ? null : scenes.waitNote(msg, me.id); // a film waits at this level's start for both of you
  if (waiting && !row?.downed) return waiting.text;
  if (row?.downed && !ignoreDown) {
    const mate = msg.players.find((p) => p.id !== me.id);
    if (!mate || mate.downed) return 'Down. Back to the lantern soon';
    return `Wait. ${mate.bot ? mate.name : 'Your partner'} is coming`;
  }
  if (msg.coil?.alive) {
    const left = msg.coil.plates.filter((hp) => hp > 0).length;
    return pred.ride ? `Walk to the glowing plate \u00b7 ${left} left` : 'Harpoon the Coil and get on';
  }
  if (!reachedLantern(msg)) return s?.summit ? 'Climb to the very top' : msg.section > 0 ? 'Climb to the next lantern' : 'Climb to the lantern';
  const live = msg.enemies.filter((e) => !e.extra?.i && !e.stray);
  const n = live.length; // a centipede counts once
  if (n) return n === 1 ? 'Kill the last one' : `Kill what's left: ${n}`;
  return msg.enemies.some((e) => e.stray) ? 'Run for the next lantern' : 'Climb to the next lantern';
}

// "DONE / NEXT" slip for the objective that just changed. One per objective, the same for both
// players, held back (not stacked) while a story line is up.
let cueKey = '';
let cuePending = null;
const CUE_DONE = { sealOpen: 'Seal opened', cleared: 'The way up is open', lantern: 'Lantern lit', coilRise: 'The Coil is rising', plateBroken: 'Plate broken' };
function objectiveCue(msg, events) {
  if (opening) return;
  const rank = ['lantern', 'cleared', 'sealOpen', 'plateBroken', 'coilRise'];
  let best = null;
  for (const ev of events) {
    if (ev.type === 'plateBroken' && ev.left === 0) continue; // the Coil's death has its own scene
    const r = rank.indexOf(ev.type);
    if (r >= 0 && (!best || r > rank.indexOf(best.type))) best = ev;
  }
  if (!best) return;
  const key = `${msg.section}|${best.type}|${best.plate ?? ''}`;
  if (key === cueKey) return;
  cueKey = key;
  // Never the wait for a film: that's said in the corner and the middle, not as a job. scenes.js
  const next = best.type === 'plateBroken' ? 'Walk to the glowing plate' : objectiveLine(msg, true, true).replace(/ \u00b7 \d+ left$/, '');
  cuePending = { done: CUE_DONE[best.type], next, until: performance.now() + 14000 };
}

function cueTick() {
  if (!cuePending) return;
  if (scenes.active) { cuePending.until = performance.now() + 14000; return; }
  if (performance.now() > cuePending.until) { cuePending = null; return; }
  if (story.moment || story.showing || hud.lineUp() || latest?.over || myRow(latest)?.downed) return;
  hud.nextCue(cuePending.done, cuePending.next);
  cuePending = null;
}

// Something's just been thrown in the air near the two of you. It's said once.
let launchCue = 0;
let launchWhose = '';
function launchSeen(ev) {
  const mate = latest?.players.find((p) => p.id !== me.id);
  if (!mate || mate.downed) return;
  const dist = (p) => Math.hypot(p.m.x - ev.x, p.m.y - ev.y, p.m.z - ev.z);
  if (Math.max(dist(mate), dist(myRow(latest))) > CONFIG.coop.strike.cueRange) return;
  launchCue = CONFIG.melee.launchedFor + 0.5;
  launchWhose = ev.by === me.id ? 'yours' : 'theirs';
}

// Your partner, Kite too, was put back at the lantern after a fall. On your screen their body just
// went from where it lay: say where they are. The slip about them being far below was about the
// body, so it goes, and waits while the note is up (2.6 s, #flash in index.html).
let mateBackT = 0;
function mateFellBack(ev) {
  const mate = latest?.players.find((p) => p.id === ev.target);
  if (!mate) return;
  mateBackT = 2.6;
  if (!story.moment) hud.flash(`${mate.slot === 1 ? 'Kite' : 'Rook'} fell. Back at the lantern.`);
}

// What server/assist.js has to say: help with the climb, and the numbers at the end.
function onAssistEvent(ev) {
  if (ev.type === 'fallBack' && ev.target === me.id) { hud.wipe(); if (!story.moment) hud.flash('Back where you stood'); }
  else if (ev.type === 'rescueOffer' && ev.target === me.id) rescueOffer = ev.kind;
  else if (ev.type === 'rescuePull' && ev.target === me.id) { rescueOffer = null; hud.wipe('pull'); view.kick(0.4); }
  else if (ev.type === 'rescueArrive') rescued(ev);
  else if (ev.type === 'winStats') hud.endingStats(ev);
  else if (ev.type === 'sealOpen') hud.bigLine('The way is open. Run.');
  else if (ev.type === 'stormWarn') hud.bigLine(ev.why === 'time' ? 'The storm is closing.' : 'Once more, and the storm holds.');
  else if (ev.type === 'stormWaits') hud.bigLine('Nearly through. The storm waits.');
}

// The cloak, the perfect dash and the spirit: what they teach, and a word the first time.
function cloakTaught(ev) {
  const mine = ev.player === me.id || ev.by === me.id;
  if (!mine) return false;
  if (ev.type === 'deflect') teach.on('deflect');
  else if (ev.type === 'guarded') teach.on('guard');
  else if (ev.type === 'flick') teach.on('flick');
  else if (ev.type === 'finisher') teach.on('finisher');
  else if (ev.type === 'spiritFlick') teach.on('spirit');
  else if (ev.type === 'perfectDash') {
    if (!teach.done.has('perfectDash')) hud.flash('Perfect dash. It runs slow for a moment.');
    teach.on('perfectDash');
  } else return false;
  return true;
}

function onEvent(ev) {
  if ((ev.type === 'thrown' || ev.type === 'knockedOff') && ev.target === me.id && latest?.coil?.alive) thrownT = 2.6;
  if (ev.type === 'hurt' && ev.target === me.id) {
    hud.hurt();
    view.kick(0.5);
  } else if (ev.type === 'pickup' && ev.player === me.id) {
    hud.pulse('bones');
    teach.on('pickup');
  } else if (ev.type === 'reload' && ev.player === me.id) {
    hud.pulse('rounds');
    teach.on('reload');
  } else if (ev.type === 'impact' && ev.player === me.id) teach.on('landed');
  else if (ev.type === 'plateHit') {
    if (ev.by === me.id) teach.on('plate');
  } else if (ev.type === 'hit' && ev.by === me.id) teach.on('hit');
  else if (ev.type === 'swing' && ev.player === me.id && ev.chain >= 3) teach.on('chain');
  else if (ev.type === 'shot' && ev.player === me.id) teach.on('shot');
  else if (ev.type === 'teamLaunch') launchSeen(ev);
  else if (ev.type === 'teamStrike') { if (ev.by === me.id || ev.launcher === me.id) teach.on('together'); launchCue = 0; }
  else if (ev.type === 'lantern') story.lantern(ev.section);
  else if (ev.type === 'cleared') { /* the DONE / NEXT slip says it */ }
  else if (ev.type === 'partnerPull') {
    if (ev.by === me.id) teach.on('pull');
    if (!ev.catch && ev.who === me.id) hud.flash(`${latest?.players.find((p) => p.id === ev.by)?.bot ? 'Kite' : 'Your partner'} has you`);
  } else if (ev.type === 'catch') {
    hud.flash(ev.by === me.id ? 'You caught them' : 'Caught!');
    teach.on('catch');
  } else if (ev.type === 'revived' && ev.target === me.id) hud.flash('Back on your feet');
  else if (cloakTaught(ev)) { /* server/cloak.js: the hints learn from it */ }
  else if (ev.type === 'respawn' && ev.target === me.id) { if (!story.moment) hud.flash(latest?.enemies?.length ? 'You fell, and half your bones with you.' : 'You fell. Back to the lantern.'); }
  else if (ev.type === 'respawn' && ev.fell) mateFellBack(ev);
  else if (ev.type === 'coilRise') { if (!scenes.owns('coilRise')) hud.card('Something is climbing', 'The Coil'); }
  else if (ev.type === 'coilDead') { if (!scenes.owns('coilDead')) story.coilDead(); }
  else if (ev.type === 'teamRestart') hud.flash('Both down. The fight starts over.');
  else if (ev.type === 'bledOut' && ev.target === me.id) hud.flash('Nobody came. Your bones are gone.');
  voice.onEvent(ev, { me: me.id, slot: myRow(latest)?.slot ?? 0, mate: latest?.players.find((p) => p.id !== me.id) });
  onAssistEvent(ev);
  view.onEvent(ev);
  // The rise's film is its own sound, as it's its own card: the game's roar would land on its quiet
  // opening and Kite's line. With no film over it (a Try again doesn't play it twice) it's heard as ever.
  if (ev.type !== 'coilRise' || !scenes.owns('coilRise')) audio.event(ev);
  // The view's own hit-stop would freeze what should be seen falling slowly.
  if (ev.type === 'coilDead') view.stopT = Math.min(view.stopT ?? 0, 0.03);
}

// The line came up tight. Whoever's on the other end hears about it too.
function rescued(ev) {
  const bot = latest?.players.some((p) => p.bot);
  if (ev.target === me.id) hud.flash(bot ? 'Kite hauls you up' : 'Your partner hauls you up');
  else hud.flash('Up they come');
}

function bannerText() {
  if (latest?.over) return '';
  if (!ws || ws.readyState !== WebSocket.OPEN) return 'Connection lost.\nRefresh the page to rejoin.';
  const row = myRow(latest);
  if (row?.downed) {
    const mate = latest.players.find((p) => p.id !== me.id);
    if (!mate) return `You are down.\nUp at the lantern in ${row.bleed}, without your bones.`;
    if (mate.downed) return 'You are both down.\nBack to the lantern in a moment.';
    if (mate.bot && latest?.kite <= 0) return `You are down, and ${mate.name} has nothing left to give.\nUp at the lantern in ${row.bleed}, without your bones.`;
    return `You are down: ${row.bleed}.\n${mate.bot ? mate.name : 'Your partner'} can get you up in time. If not, your bones are gone.`;
  }
  return '';
}

// Will the harpoon stick where you're looking? The view knows about the world, drones
// and the Coil. Your partner counts too: that's how you catch them.
function aimSticks() {
  if (view.aimLive === 'live') return true;
  return Boolean(mateInReticle());
}

function mateInReticle() {
  const mate = latest?.players.find((p) => p.id !== me.id);
  if (!mate) return null;
  const o = view.camPos;
  const cp = Math.cos(input.pitch);
  const dx = Math.sin(input.yaw) * cp;
  const dy = -Math.sin(input.pitch);
  const dz = Math.cos(input.yaw) * cp;
  const px = mate.m.x - o.x;
  const py = mate.m.y + CONFIG.player.chest - o.y;
  const pz = mate.m.z - o.z;
  const along = px * dx + py * dy + pz * dz;
  if (along < 0 || along > CONFIG.harpoon.range + view.boom) return null;
  return Math.hypot(px - dx * along, py - dy * along, pz - dz * along) < 1.2 ? mate : null;
}

// Could the harpoon pull this partner right now? The server has the last word, and asks the
// same things. 'wait' is a pull you could make once the cooldown's done.
function pullState(mate) {
  const C = CONFIG.coop.pull;
  const m = mate?.m;
  if (!m || mate.bot || mate.downed || m.lg || m.pl || m.rd || String(m.hook?.on ?? '').startsWith('coil:')) return null;
  const d = Math.hypot(m.x - pred.x, m.y - pred.y, m.z - pred.z);
  if (d < C.minDist || d > CONFIG.harpoon.range || (m.g && d <= 10)) return null;
  if (!(!m.g && !m.hook && m.vy <= -C.catchFall)) {
    if (!pred.grounded || m.y > pred.y + C.upTo) return null;
    if (myRow(latest)?.pc > 0) return 'wait';
  }
  return pullWay(LEVEL, latest.capY, m, pred) ? 'ready' : null;
}

// Say who the reticle's on, and put the shot right on them.
function aimAtMate(aim) {
  const mate = mateInReticle();
  const state = mate && !pred.hook && !pred.pull ? pullState(mate) : null;
  lastPullAim = state;
  view.coop.pull.setTarget(state ? { x: mate.m.x, y: mate.m.y + 2.3, z: mate.m.z, word: state === 'ready' ? 'PULL' : `PULL IN ${Math.ceil(myRow(latest).pc)}` } : null);
  if (state) aim.set(mate.m.x, mate.m.y + CONFIG.player.chest, mate.m.z);
}
let lastPullAim = null;

// While you're being pulled the camera turns toward whoever has you, until you use the mouse.
let wasPulled = false;
function faceYourPartner(dt) {
  const L = pred.pull;
  if (!L) { wasPulled = false; return; }
  if (!wasPulled) { wasPulled = true; input.looked = false; }
  if (input.looked) return;
  const o = view.camPos;
  const wantYaw = Math.atan2(L.x - o.x, L.z - o.z);
  const wantPitch = -Math.atan2(L.y + 1 - o.y, Math.hypot(L.x - o.x, L.z - o.z));
  const d = Math.atan2(Math.sin(wantYaw - input.yaw), Math.cos(wantYaw - input.yaw));
  const k = 1 - Math.exp(-dt * 4.5);
  input.yaw += d * k;
  input.pitch += (Math.max(-1.1, Math.min(1.1, wantPitch)) - input.pitch) * k;
}

// What the movement code gets to know about the Coil, at the time of the last fixed step.
function coilCtx(t = coilClock.stepT) {
  const c = latest?.coil;
  if (!c?.alive || coilClock.t === null || c.pose.rise < 1) return null;
  return { t, rate: coilClock.rate, pose: view.coilPose };
}

function runCoilClock(dt) {
  if (coilClock.t === null) {
    view.coilClock = null;
    return;
  }
  const step = dt * coilClock.rate;
  coilClock.t += step;
  coilClock.aim += step;
  const err = coilClock.aim - coilClock.t;
  // It slides onto the server's time. Only a jump (a tab that slept) is taken at once.
  if (Math.abs(err) > 1) coilClock.t = coilClock.aim;
  else coilClock.t += err * (1 - Math.exp(-dt * 1.6));
  view.coilClock = coilClock.t;
}

// On its back the view turns with the body, so ahead along it stays ahead while it circles.
// Its rearing and thrashing don't count: only its path, so the mouse is never fought.
function turnWithBody() {
  if (!pred.ride || coilClock.t === null) {
    carriedYaw = null;
    return;
  }
  const f = coilForward(pred.ride.s, coilClock.t, riderAt);
  const yaw = Math.atan2(f.x, f.z);
  if (carriedYaw !== null) {
    const d = yaw - carriedYaw;
    input.yaw += Math.atan2(Math.sin(d), Math.cos(d));
  }
  carriedYaw = yaw;
}

function drawWorld(dt, now, pos) {
  view.update(dt, now / 1000, { pos, mover: pred, yaw: input.yaw, pitch: input.pitch, over: latest?.over });
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = frameDt(now);
  lastFrame = now;

  const capY = latest?.capY ?? Infinity;
  runCoilClock(dt);
  turnWithBody();
  const aim = view.aimPoint(input.yaw, input.pitch, capY);
  if (latest) aimAtMate(aim);

  // Fixed steps: the same size the server uses.
  acc += dt;
  while (acc >= STEP) {
    acc -= STEP;
    prevPos.x = pred.x; prevPos.y = pred.y; prevPos.z = pred.z;
    prevRide = pred.ride ? { s: pred.ride.s, a: pred.ride.a } : null;
    coilClock.stepT = (coilClock.t ?? 0) - acc * coilClock.rate;
    const s = input.sample();
    if (!scenes.active && (s.jump || s.act.length)) view.cinema.acted();
    const row = myRow(latest);
    if (s.act.includes('reload')) audio.reloadPress(pred, row);
    const dead = row?.downed || latest?.over;
    // In a film your hands are off and you stand where you are, still sending. A line you were
    // already on stays held, so nobody's dropped by a film that had to start without them.
    const still = scenes.active;
    const inp = {
      seq: ++seq,
      mx: dead || still ? 0 : s.mx,
      mz: dead || still ? 0 : s.mz,
      // What the server will get, so a dash along a ledge lands on the same side of it.
      yaw: Math.round(input.yaw * 100) / 100,
      ax: Math.round(aim.x * 100) / 100,
      ay: Math.round(aim.y * 100) / 100,
      az: Math.round(aim.z * 100) / 100,
      jump: dead || still ? false : s.jump,
      hook: dead ? false : still ? Boolean(pred.hook) : input.harpoon(s.hook, Boolean(pred.hook), aimSticks()),
      guard: dead || still ? false : s.guard,
      // A draw holds through a film rather than let fly at its first frame.
      sling: dead ? false : still ? combat.sDn > 0 : s.sling,
      act: dead || still ? [] : s.act,
    };
    // The game's paused for a film: the server takes this and drops it, and so does the prediction.
    if (scenes.frozen) inp.frozen = true;
    if (!dead && !inp.frozen) {
      if (view.combat.cloakLocal(inp, pred, row)) audio.fought({ e: 'block' });
    }
    pending.push(inp);
    if (pending.length > 60) pending.shift();
    if (!dead && !inp.frozen) {
      const fought = [];
      const moved = stepCombat(combat, pred, inp, fought, LEVEL);
      for (const e of fought) {
        if (e.e === 'shot') {
          // Bones the server hasn't seen us spend yet still count as spent.
          const spent = pending.reduce((n, q) => n + (q.fired ? CONFIG.shot.bones : 0), 0);
          e.ok = (row?.bones ?? 0) - spent >= CONFIG.shot.bones;
          inp.fired = e.ok;
          view.combat.setBones((row?.bones ?? 0) - spent - (e.ok ? CONFIG.shot.bones : 0));
        }
        view.combat.local(e, aim);
        audio.fought(e, aim);
      }
      const out = [];
      const fallSpeed = pred.vy;
      stepMover(pred, moved, STEP, LEVEL, { capY, out, coil: coilCtx() });
      for (const e of out) {
        view.onLocal(e, pred);
        audio.moved(e, pred, fallSpeed);
        teach.on(e);
      }
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      const round = (v) => Math.round(v * 100) / 100;
      ws.send(JSON.stringify({ t: 'input', seq: inp.seq, mx: inp.mx, mz: inp.mz, yaw: round(inp.yaw), ax: round(inp.ax), ay: round(inp.ay), az: round(inp.az), jump: inp.jump, hook: inp.hook, guard: inp.guard, sling: inp.sling, vt: latest?.tick ?? 0, act: inp.act }));
    }
  }

  const a = acc / STEP;
  const k = Math.exp(-dt * 14);
  smooth.x *= k; smooth.y *= k; smooth.z *= k;
  const pos = {
    x: prevPos.x + (pred.x - prevPos.x) * a,
    y: prevPos.y + (pred.y - prevPos.y) * a,
    z: prevPos.z + (pred.z - prevPos.z) * a,
  };
  // On its back your feet are worked out for the very time the body is being drawn at.
  const R = pred.ride;
  view.riderShown = null;
  if (R && coilClock.t !== null) {
    riderShown.s = prevRide ? prevRide.s + (R.s - prevRide.s) * a : R.s;
    riderShown.a = prevRide ? prevRide.a + (R.a - prevRide.a) * a : R.a;
    view.riderShown = riderShown;
    const pose = view.coilPose;
    coilBack(riderShown.s, riderShown.a, coilClock.t, riderAt, pose);
    const left = R.t < CONFIG.coil.ride.settle ? 1 - R.t / CONFIG.coil.ride.settle : 0;
    const fade = left * left * (3 - 2 * left);
    pos.x = riderAt.x + R.ox * fade;
    pos.y = riderAt.y + R.oy * fade;
    pos.z = riderAt.z + R.oz * fade;
  }
  // Getting on or off the two ways of working it out mustn't show as a jump.
  if (Boolean(R) !== wasRiding && lastShown) {
    const jx = lastShown.x - (pos.x + smooth.x);
    const jy = lastShown.y - (pos.y + smooth.y);
    const jz = lastShown.z - (pos.z + smooth.z);
    if (Math.hypot(jx, jy, jz) < 6) { smooth.x += jx; smooth.y += jy; smooth.z += jz; }
  }
  // It may be a snapshot that told us we landed, so this is the place to notice it.
  if (R && !wasRiding) view.onLocal('rideLand');
  wasRiding = Boolean(R);
  pos.x += smooth.x; pos.y += smooth.y; pos.z += smooth.z;
  lastShown = pos;
  // When the serpent dies, the picture slows down. The rules and your hands don't.
  const shown = story.picture(pos, dt);
  scenes.tick(dt);
  faceYourPartner(dt);
  if (!scenes.active) view.cinema.steer(input, dt);
  view.covered = Boolean(opening?.covering);
  drawWorld(dt * shown.scale, now, shown.pos);
  audio.frame(dt, { pos, pred, yaw: input.yaw, state: latest, me: me.id, quiet: story.showing || story.moment || scenes.active, frozen: scenes.frozen, head: view.enemyView?.head?.position });

  updateHud(dt, pos);
}

// ---- HUD and teaching, once a frame ----
let mapClock = 0;
// Is the reticle on one of the next hook points?
function aimOnHook() {
  const a = view.aim;
  return Boolean(view.hookMarks?.some((h) => Math.hypot(h.x - a.x, h.y - a.y, h.z - a.z) < 1.5));
}

function lantern0() {
  return LEVEL.sections[latest?.section]?.lantern ?? null;
}

// The next places the route says to put a line. On the spire any face will do, so it's the one you're at.
function nextHooks(pos, section, count) {
  const out = [];
  for (const w of LEVEL.route) {
    if (w.section > section) break;
    if (!w.hook || w.stand.y <= pos.y + 1.2) continue;
    const h = w.hook;
    if (Math.min(Math.abs(h.x), Math.abs(h.z)) > 2 || Math.hypot(h.x, h.z) > 27) out.push(h);
    else {
      // Turn it by quarter turns, around the spire, to the face you're on.
      const q = Math.round((Math.atan2(pos.x, pos.z) - Math.atan2(h.x, h.z)) / (Math.PI / 2));
      const c = Math.round(Math.cos(q * Math.PI / 2));
      const n = Math.round(Math.sin(q * Math.PI / 2));
      out.push({ x: h.x * c + h.z * n, y: h.y, z: h.z * c - h.x * n });
    }
    if (out.length >= count) break;
  }
  return out;
}
const nextHook = (pos, section) => nextHooks(pos, section, 1)[0] ?? null;

// What the climber is doing, as far as what to say about it goes. Other lanes add to the
// mover, so anything that looks like a ledge grab counts as one.
function moverMode(m, row) {
  if (row?.downed) return 'down';
  if (m.pull) return 'pulled';
  const h = m.hook;
  if (h?.pulling) return 'hauling';
  if (m.ride) return 'riding';
  if (m.ledge || m.grab || m.ledgeGrab || m.state === 'ledge' || m.state === 'hang' || m.state === 'grab') return 'ledge';
  if (h?.hang) return 'hanging';
  if (h) return 'line';
  return m.grounded ? 'ground' : 'air';
}

function updateHud(dt, pos) {
  launchCue = Math.max(0, launchCue - dt);
  hud.setBanner(bannerText());
  hud.setRounds(pred.rounds);
  view.localCombat = combat;
  if (myRow(latest)) view.combat.setBones(myRow(latest).bones - pending.reduce((n, q) => n + (q.fired ? CONFIG.shot.bones : 0), 0));
  hud.setReticle(aimSticks() ? (aimOnHook() ? 'hook' : 'live') : 'far');
  if (latest?.over === 'win') {
    input.enabled = false;
    hud.ending(latest.time);
    story.ending();
    showResume();
    return;
  }
  if (latest?.over === 'defeat') {
    input.enabled = false;
    if (latest.result && !hud.endingShown) hud.endingStats(latest.result);
    hud.ending(latest.result?.time ?? latest.time, DEFEAT_LINE, { defeat: true });
    story.defeat();
    showResume();
    return;
  }
  if (opening) return; // the paper's up: the game hasn't started talking yet
  if (scenes.active) return; // and in a film it's stopped
  // Tilt down from the title's view of the tower, unless they've taken the mouse.
  if (settle < 1) {
    settle = Math.min(1, settle + dt / settleTime);
    if (!input.looked) {
      const k = settle * settle * (3 - 2 * settle);
      input.pitch = TITLE.pitch + (0.14 - TITLE.pitch) * k;
    }
  }
  if (!latest) return;

  const row = myRow(latest);
  const mate = latest.players.find((p) => p.id !== me.id);
  const near = (o) => Math.hypot(o.x - pos.x, o.y - pos.y, o.z - pos.z);
  let drone = null;
  let droneDist = Infinity;
  for (const e of latest.enemies) {
    const d = near(e);
    if (d < droneDist) { drone = e; droneDist = d; }
  }
  let bone = null;
  let boneDist = Infinity;
  for (const b of latest.bones) {
    const d = near(b);
    if (d < boneDist) { bone = b; boneDist = d; }
  }
  const reached = reachedLantern(latest);
  const litAt = latest.coil?.alive && latest.coil.lit >= 0 ? view.plates?.[latest.coil.lit]?.position : null;
  thrownT = pred.ride || pred.hook ? 0 : Math.max(0, thrownT - dt);
  mateBackT = Math.max(0, mateBackT - dt);
  const mateDist = mate ? near(mate.m) : Infinity;
  const c = {
    mode: moverMode(pred, row),
    grounded: Boolean(pred.grounded),
    nearKind: drone?.kind ?? null,
    enemiesLeft: latest.enemies.length,
    lastIsHigh: Boolean(drone && reached && latest.enemies.filter((e) => !e.extra?.i).length === 1 && drone.y - pos.y > CONFIG.melee.highUp && droneDist > CONFIG.melee.highUp),
    withKite: Boolean(mate?.bot),
    mateDown: Boolean(mate?.downed),
    mateDist,
    reviving: Boolean(mate?.downed && mateDist <= CONFIG.player.reviveRange),
    targetDist: !reached && lantern0() ? near(lantern0()) : droneDist,
    x: pos.x,
    y: pos.y,
    z: pos.z,
    rounds: pred.rounds,
    maxRounds: CONFIG.harpoon.maxRounds,
    bones: row?.bones ?? 0,
    reticle: aimSticks() ? 'live' : 'far',
    holding: input.mouseHook || input.held.has('ShiftLeft') || input.held.has('ShiftRight'),
    hooked: pred.hook,
    droneDist,
    rescue: rescueOffer,
    boneDist,
    section: latest.section,
    reachedLantern: reached,
    coilAlive: Boolean(latest.coil?.alive),
    launchCue: launchCue > 0 ? launchWhose : null,
    pullAim: lastPullAim,
    mateBehind: Boolean(mate && !mate.bot && !mate.downed && mateBackT <= 0 && pred.grounded && mate.m.y < pos.y - CONFIG.coop.pull.kiteBehind && mateDist < CONFIG.harpoon.range && !(row?.pc > 0)),
    plateLit: Boolean(litAt),
    plateDist: litAt ? near(litAt) : Infinity,
    bucking: Boolean(latest.coil?.bk),
    thrown: thrownT > 0,
    partnerFalling: Boolean(mate && !mate.bot && !mate.m.g && !mate.m.hook && mate.m.vy < -14 && near(mate.m) < CONFIG.harpoon.range),
    ...view.combat.teachCues(pos), // glintNear, redNear, openNear, mateSpirit, spiritReach
  };
  if (row?.downed) hud.prompt(null);
  else teach.tick(dt, c);
  voice.tick(c, row?.slot ?? 0);

  // A wall you can't pass yet should say why.
  let sealed = '';
  const waiting = scenes.waitNote(latest, me.id);
  if (waiting?.here) sealed = waiting.text; // calm, under the card's place, while you wait at a level's start
  else if (latest.capY < 1000 && pos.y + 2.5 > latest.capY) {
    sealed = reached ? 'Sealed. Kill what\'s left and the way opens.' : 'Sealed. Reach the lantern first.';
  }
  hud.setSealed(sealed, Boolean(waiting?.here));
  cueTick();

  // The lantern's direction, always. Threats and your partner only when off screen.
  const items = [];
  const lantern = LEVEL.sections[latest.section]?.lantern;
  if (lantern && !reached) items.push({ kind: 'lantern', x: lantern.x, y: lantern.y + 2.4, z: lantern.z });
  // In the fight the burning plate is what you're looking for.
  const plate = latest.coil?.alive && latest.coil.lit >= 0 ? view.plates?.[latest.coil.lit]?.position : null;
  if (plate) items.push({ kind: 'plate', x: plate.x, y: plate.y, z: plate.z });
  // The next hook point, and the harpoon leans toward it. Not while something's on you.
  const hooks = droneDist > 12 && !latest.coil?.alive && row && !row.downed ? nextHooks(pos, latest.section, 3) : [];
  view.hookHint = hooks[0] ?? null;
  view.hookMarks = hooks;
  view.beacon = lantern && !reached ? latest.section : -1;
  hooks.forEach((h, i) => items.push({ kind: i ? 'hookfar' : 'hook', ...h, onOnly: i > 0 }));
  mapClock += dt;
  if (mapClock >= 0.1) {
    mapClock = 0;
    hud.minimap({ pos, mate: mate && mate.m, mateSlot: mate?.slot ?? 1, mateDown: Boolean(mate?.downed), section: latest.section, reached, hooks, slot: row?.slot ?? 0 });
  }
  if (drone) items.push({ kind: 'drone', x: drone.x, y: drone.y, z: drone.z, offOnly: true });
  // On the Coil's back you can lose them against all those bones: always show where they are.
  if (mate) items.push({ kind: 'mate', slot: mate.slot, x: mate.m.x, y: mate.m.y + 1.2, z: mate.m.z, offOnly: !pred.ride });
  if (bone && teach.wantsBones(c) && boneDist > 1.5) items.push({ kind: 'bone', x: bone.x, y: bone.y + 0.6, z: bone.z });
  hud.markers(items, view.camera);
}

// Read-only numbers and a look control, for tests and the console.
window.revolve = {
  view: () => view,
  teach: () => teach,
  story: () => story,
  voice: () => voice,
  scenes: () => scenes,
  mode: () => moverMode(pred, myRow(latest)),
  opening: () => window.__lastOpening ?? null,
  hud: () => hud,
  audio: () => audio,
  stats: () => (view ? { ...view.stats(), yaw: input.yaw, pitch: input.pitch, section: latest?.section, over: latest?.over, x: pred?.x, y: pred?.y, z: pred?.z, rounds: pred?.rounds, pending: pending.length, locked: input.locked } : null),
  look: (yaw, pitch) => { input.yaw = yaw; input.pitch = pitch; },
  hold: (on) => { input.mouseHook = on; },
  dev: (o) => ws?.send(JSON.stringify({ t: 'dev', ...o })),
};
