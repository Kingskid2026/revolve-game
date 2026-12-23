// Collects everything the browser needs into dist/ for Cloudflare.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const copy = (from, to) => cpSync(join(ROOT, from), join(DIST, to), { recursive: true });

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST);
copy('public', '.');
copy('shared', 'shared');
mkdirSync(join(DIST, 'vendor/three'), { recursive: true });
copy('node_modules/three/build/three.module.js', 'vendor/three/three.module.js');
copy('node_modules/three/build/three.core.js', 'vendor/three/three.core.js');
for (const dir of ['postprocessing', 'shaders', 'utils']) copy(`node_modules/three/examples/jsm/${dir}`, `vendor/three-addons/${dir}`);
copy('node_modules/three/examples/jsm/loaders/GLTFLoader.js', 'vendor/three-addons/loaders/GLTFLoader.js'); // only needed once a hero.glb exists
if (existsSync(join(ROOT, 'assets'))) copy('assets', 'assets');
console.log('Built dist/');
