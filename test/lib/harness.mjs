// Shared test plumbing: a real server on a random port, a real GPU browser, and a
// latency proxy. Nothing here changes game code. The client is observed by wrapping
// WebSocket and, for correction numbers, by patching main.js as it is served.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const randomPort = () => 20000 + Math.floor(Math.random() * 30000);

// Which browser: CHROME_PATH, or the one `npx playwright-core install chromium-headless-shell` fetched.
const GPU_ARGS = process.platform === 'linux'
  ? ['--no-sandbox', '--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu']
  : ['--ignore-gpu-blocklist', '--enable-gpu'];

export async function startServer(env = {}) {
  const port = randomPort();
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((r) => proc.stdout.once('data', r));
  return { port, proc, stop: () => proc.kill() };
}

// A headless browser that draws on the graphics card.
export const launch = () => chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: GPU_ARGS });

// Captures every state message and exposes it as window.__net. Runs before any page script.
const NET_SPY = () => {
  window.__noLock = true;
  // A hidden tab stops animation frames and blurs. WebSocket messages keep arriving.
  // Headless can't really hide a tab, so this reproduces those two effects.
  const realRaf = window.requestAnimationFrame.bind(window);
  let parked = [];
  window.__setHidden = (on) => {
    window.__hidden = on;
    if (on) window.dispatchEvent(new Event('blur'));
    else {
      const q = parked;
      parked = [];
      for (const cb of q) realRaf(cb);
    }
  };
  window.requestAnimationFrame = (cb) => {
    if (window.__hidden) { parked.push(cb); return 0; }
    return realRaf(cb);
  };
  window.__net = { latest: null, count: 0, events: [], closed: false, errors: [] };
  // Every frame from the first, title screen included: how far the camera gets from the climber.
  // A real jump of the climber (rejoining a climb, a respawn) gets a moment for the camera to catch up.
  window.__camFar = { worst: 0, frames: 0, at: null };
  let last = null;
  let catchUp = 0;
  const watchCamera = () => {
    realRaf(watchCamera);
    const v = window.revolve?.view();
    if (!v?.camera || !v.elapsed) return;
    const c = v.camera.position;
    const p = v.heldPos;
    if (last && Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) > 3) catchUp = 30;
    last = { x: p.x, y: p.y, z: p.z };
    window.__camFar.frames += 1;
    if (catchUp > 0) { catchUp -= 1; return; }
    // A moment's framing pulling back on purpose isn't the camera losing the climber.
    const d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) - (v.cinema?.boom ?? 0);
    if (d > window.__camFar.worst) { window.__camFar.worst = d; window.__camFar.at = [c.x, c.y, c.z, p.x, p.y, p.z]; }
  };
  realRaf(watchCamera);
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    constructor(...a) {
      super(...a);
      window.__socket = this;
      this.addEventListener('message', (e) => {
        try {
          const m = JSON.parse(e.data);
          if (m.t === 'state') {
            window.__net.latest = m;
            window.__net.count += 1;
            for (const ev of m.events ?? []) window.__net.events.push({ ...ev, at: m.time });
          } else if (m.t === 'joined') window.__net.me = m.id;
          else if (m.t === 'error') window.__net.errors.push(m.reason);
        } catch { /* not ours */ }
      });
      this.addEventListener('close', () => { window.__net.closed = true; });
    }
  };
};

// Text patches on the served main.js. They only add recording; they change no behavior.
export function probeMainJs(src) {
  const need = (needle) => { if (!src.includes(needle)) throw new Error(`main.js changed, probe can't find: ${needle}`); };
  const a = 'if (Math.hypot(dx, dy, dz) > 5) {';
  const b = 'view.update(dt, now / 1000, {';
  need(a); need(b);
  return src
    .replace(a, `window.__probe?.onCorrection?.(Math.hypot(dx, dy, dz), dx, dy, dz, pred, pending.length, row);\n    ${a}`)
    .replace(b, `window.__probe?.onFrame?.(pos, smooth, pred, dt, now);\n  ${b}`);
}

const PROBE_INIT = () => {
  const P = {
    corrections: [], frames: [], tag: 'idle',
    onCorrection(mag, dx, dy, dz, pred, pending, row) {
      P.corrections.push({ tag: P.tag, mag, dx, dy, dz, pending, seq: row.seq, t: performance.now(), hook: !!pred.hook, hang: !!pred.hook?.hang, g: pred.grounded, pull: !!pred.pull, ride: !!pred.ride, rd: !!row.m.rd });
    },
    onFrame(pos, smooth, pred, dt, now) {
      P.frames.push({ tag: P.tag, x: pos.x, y: pos.y, z: pos.z, s: Math.hypot(smooth.x, smooth.y, smooth.z), dt, now, px: pred.x, py: pred.y, pz: pred.z });
    },
  };
  window.__probe = P;
};

export async function newClient(browser, baseUrl, { probe = false, viewport = { width: 1366, height: 768 }, name } = {}) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(NET_SPY);
  if (probe) {
    await ctx.addInitScript(PROBE_INIT);
    await ctx.route('**/js/main.js', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: probeMainJs(await res.text()) });
    });
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/assets\/music\//.test(m.location().url)) errors.push(`console: ${m.text()}`); }); // the music is optional
  await page.goto(baseUrl);
  if (name && await page.locator('#name').count()) await page.fill('#name', name);
  return { ctx, page, errors, net: () => page.evaluate(() => window.__net.latest) };
}

export async function createRoom(c) {
  await c.page.click('#create');
  await waitInGame(c);
  return c.page.evaluate(() => document.getElementById('room-code')?.textContent?.trim());
}
// The lobby differs by build: a code box and Join, or a single button once a link has set the code.
export async function joinRoom(c, code) {
  await pressJoin(c, code);
  await waitInGame(c);
}
export async function pressJoin(c, code) {
  const invited = await c.page.evaluate(() => document.getElementById('lobby').classList.contains('has-code'));
  if (invited) return c.page.click('#create');
  await c.page.fill('#code', code);
  await c.page.click('#join');
}
export async function waitInGame(c, timeout = 30000) {
  await c.page.waitForFunction(() => window.__net?.me && window.revolve?.stats()?.players >= 1, null, { polling: 100, timeout });
}

// A TCP proxy that delays every chunk. One-way delay is rtt/2 plus jitter, order is kept
// like real TCP, and a spike stalls everything behind it, which is how Wi-Fi hiccups feel.
export function startLagProxy(targetPort, { rtt = 100, jitter = 0, spikeEvery = 0, spikeMs = 0 } = {}) {
  const port = randomPort();
  const conf = { rtt, jitter, spikeEvery, spikeMs };
  const piper = (from, to) => {
    const queue = []; // strictly first in, first out, so bytes are never reordered
    let lastAt = 0;
    let spikeUntil = 0;
    let timer = null;
    let ended = false;
    const pump = () => {
      timer = null;
      const now = Date.now();
      while (queue.length && queue[0].at <= now) {
        if (!to.destroyed) to.write(queue.shift().chunk);
        else queue.shift();
      }
      if (queue.length) timer = setTimeout(pump, Math.max(1, queue[0].at - now));
      else if (ended) to.destroy();
    };
    from.on('data', (chunk) => {
      const now = Date.now();
      if (conf.spikeEvery && Math.random() < 1 / conf.spikeEvery) spikeUntil = now + conf.spikeMs;
      const j = conf.jitter ? (Math.random() * 2 - 1) * conf.jitter : 0;
      const at = Math.max(now + conf.rtt / 2 + j, lastAt, spikeUntil);
      lastAt = at;
      queue.push({ at, chunk });
      if (!timer) timer = setTimeout(pump, Math.max(0, at - now));
    });
    from.on('close', () => { ended = true; if (!timer) pump(); });
    from.on('error', () => to.destroy());
  };
  const srv = net.createServer((client) => {
    client.setNoDelay(true);
    const upstream = net.connect(targetPort, '127.0.0.1');
    upstream.setNoDelay(true);
    piper(client, upstream);
    piper(upstream, client);
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r({ port, conf, stop: () => srv.close() })));
}

// Simple pass/fail ledger. A failed check doesn't stop the run.
export function ledger(title) {
  const fails = [];
  let n = 0;
  console.log(`\n== ${title}`);
  return {
    check(ok, label, detail = '') {
      n += 1;
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
      if (!ok) fails.push(label);
      return ok;
    },
    note: (s) => console.log(`NOTE  ${s}`),
    // A confirmed bug someone still has to fix. Reported loudly, doesn't fail the suite.
    known(ok, label, detail = '') {
      console.log(`${ok ? 'FIXED' : 'KNOWN'} ${label}${detail ? `  (${detail})` : ''}`);
    },
    done() {
      console.log(`${n - fails.length}/${n} checks passed`);
      if (fails.length) console.log(`FAILED:\n  ${fails.join('\n  ')}`);
      return fails.length ? 1 : 0;
    },
  };
}
