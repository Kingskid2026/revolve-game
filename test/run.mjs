// Runs every test that needs no browser, side by side: npm test
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TESTS = ['route', 'rooms', 'rooms-list', 'limits', 'edge-cases', 'film-rules', 'sim-run 12', 'cloak-rules', 'server-rules', 'fall-rules'];
const ROOT = fileURLToPath(new URL('..', import.meta.url));

const results = await Promise.all(TESTS.map((line) => new Promise((done) => {
  const [name, ...args] = line.split(' ');
  const proc = spawn(process.execPath, [`test/${name}.mjs`, ...args], { cwd: ROOT });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  proc.on('close', (code) => {
    console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${name}`);
    done({ name, code, out });
  });
})));
const failed = results.filter((r) => r.code !== 0);
for (const f of failed) console.log(`\n==== ${f.name}\n${f.out.slice(-4000)}`);
process.exit(failed.length ? 1 : 0);
