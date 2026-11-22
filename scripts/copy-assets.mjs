// Self-host the MediaPipe Hands runtime + model from the npm package, so the deployed app
// makes zero third-party requests (faster, offline-capable, privacy-friendly).
import { cpSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@mediapipe', 'hands');
const dst = join(root, 'public', 'mediapipe', 'hands');
if (!existsSync(src)) throw new Error('Run `npm install` first (@mediapipe/hands missing).');
mkdirSync(dst, { recursive: true });
const skip = new Set(['README.md', 'package.json', 'index.d.ts']);
for (const f of readdirSync(src)) if (!skip.has(f)) cpSync(join(src, f), join(dst, f));
console.log(`[assets] copied MediaPipe Hands runtime -> public/mediapipe/hands`);
