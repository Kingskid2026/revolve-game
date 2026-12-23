// Preload for filming: `node --import ./test/lib/slow-server.mjs server.js`, with REVOLVE_SLOW=N.
// The game's tick timer runs N times slower, so a real client can be photographed in slow motion.
const slow = Number(process.env.REVOLVE_SLOW) || 1;
const real = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...a) => real(fn, ms * slow, ...a);
