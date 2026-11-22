// End-to-end check in real Chromium. Usage:
//   npm run build && FAKE_VIDEO=/path/clip.mjpeg SHOTS=./shots node scripts/e2e.mjs
// Requires `playwright` (npm i -D playwright && npx playwright install chromium).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.env.SHOTS ?? './e2e-shots';
const FAKE_VIDEO = process.env.FAKE_VIDEO;
mkdirSync(SHOTS, { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));
const URL = 'http://localhost:4173/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
  if (!ok) failures++;
};

const hand = (cx, cy, gap) => {
  const lm = Array.from({ length: 21 }, () => ({ x: cx, y: cy }));
  lm[0] = { x: cx, y: cy + 0.1 };
  lm[9] = { x: cx, y: cy - 0.1 };
  lm[4] = { x: cx - gap / 2, y: cy - 0.15 };
  lm[8] = { x: cx + gap / 2, y: cy - 0.15 };
  return lm;
};

const gpuArgs = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];

try {
  // ───────────── 1. Pointer mode + synthetic-hand pipeline ─────────────
  {
    const browser = await chromium.launch({ args: gpuArgs });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(URL + '?autostart=pointer&debug');
    await page.waitForFunction(() => window.__aeolian?.mode === 'pointer' && window.__aeolian.strings >= 4, null, { timeout: 15000 });
    check('pointer mode boots, audio worklet loads, demo strings seeded', true);

    const n0 = await page.evaluate(() => window.__aeolian.strings);
    await page.mouse.move(300, 560);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(300 + i * 45, 560 - i * 6);
    await page.mouse.up();
    await sleep(100);
    check('drag creates a string', (await page.evaluate(() => window.__aeolian.strings)) === n0 + 1);

    const p0 = await page.evaluate(() => window.__aeolian.plucks);
    await page.mouse.move(520, 60);
    for (let i = 0; i <= 14; i++) await page.mouse.move(520, 60 + i * 45);
    await sleep(120);
    const p1 = await page.evaluate(() => window.__aeolian.plucks);
    check('mouse sweep plucks strings', p1 > p0, `${p1 - p0} plucks`);
    let peak = 0;
    for (let i = 0; i < 10; i++) { peak = Math.max(peak, await page.evaluate(() => window.__aeolian.level())); await sleep(40); }
    check('audio output is non-silent after a pluck', peak > 0.003, `peak RMS ${peak.toFixed(4)}`);
    await page.screenshot({ path: `${SHOTS}/pointer.png` });

    // synthetic two-hand pinch → release → sweep, through the real gesture + app pipeline
    const n1 = await page.evaluate(() => window.__aeolian.strings);
    const feed = async (hands, frames = 1) => { for (let i = 0; i < frames; i++) { await page.evaluate((h) => window.__aeolian.inject(h), hands); await sleep(33); } };
    await feed([hand(0.3, 0.5, 0.12), hand(0.7, 0.5, 0.12)], 3);
    await feed([hand(0.3, 0.5, 0.015), hand(0.7, 0.5, 0.015)], 8);
    check('two pinching hands detected', (await page.evaluate(() => window.__aeolian.pinching)) === 2);
    await feed([hand(0.2, 0.5, 0.015), hand(0.8, 0.5, 0.015)], 6);
    await page.screenshot({ path: `${SHOTS}/live-string.png` });
    await feed([hand(0.2, 0.5, 0.2), hand(0.8, 0.5, 0.2)], 4);
    check('releasing a pinch commits the string', (await page.evaluate(() => window.__aeolian.strings)) === n1 + 1);
    const q0 = await page.evaluate(() => window.__aeolian.plucks);
    for (let k = 0; k <= 10; k++) await feed([hand(0.5, 0.65 - k * 0.03, 0.2)], 1);
    const q1 = await page.evaluate(() => window.__aeolian.plucks);
    check('a fingertip sweep across the placed string plucks it', q1 > q0, `${q1 - q0} plucks`);
    check('no page errors', errors.length === 0, errors.join(' | ').slice(0, 300));
    await browser.close();
  }

  // ───────────── 2. Real camera → MediaPipe (user's video as fake webcam) ─────────────
  if (FAKE_VIDEO) {
    const browser = await chromium.launch({
      args: [...gpuArgs, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${FAKE_VIDEO}`],
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, permissions: ['camera'] });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(URL + '?debug');
    const t0 = Date.now();
    await page.click('#go-camera');
    await page.waitForFunction(() => window.__aeolian?.mode === 'camera' && document.getElementById('start').hidden, null, { timeout: 120000 }).catch(() => {});
    const started = await page.evaluate(() => window.__aeolian.mode === 'camera');
    check('camera + model load, overlay dismissed', started, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    let maxHands = 0, shot = false, infer = [];
    if (started) {
      // grab the canvas in the very frame a hand is tracked, so overlay alignment can be inspected
      const dataUrl = await page.evaluate(async () => {
        const raf = () => new Promise((r) => requestAnimationFrame(r));
        const t0 = performance.now();
        while (window.__aeolian.hands < 1 && performance.now() - t0 < 90000) await raf();
        await raf(); await raf();
        return document.getElementById('stage').toDataURL('image/png');
      });
      (await import('node:fs')).writeFileSync(`${SHOTS}/camera-hands.png`, Buffer.from(dataUrl.split(',')[1], 'base64'));
      shot = true;
    }
    for (let i = 0; i < 160 && started; i++) {
      const s = await page.evaluate(() => ({ h: window.__aeolian.hands, ms: window.__aeolian.inferMs }));
      maxHands = Math.max(maxHands, s.h);
      if (s.ms > 0) infer.push(s.ms);
      if (s.h >= 1 && !shot && i > 4) { shot = true; await page.screenshot({ path: `${SHOTS}/camera-hands.png` }); }
      await sleep(250);
    }
    if (!shot) await page.screenshot({ path: `${SHOTS}/camera-last.png` });
    const avg = infer.length ? infer.reduce((a, b) => a + b, 0) / infer.length : 0;
    check('MediaPipe detects hands in the video feed', maxHands >= 1, `max ${maxHands} hand(s); mean inference ${avg.toFixed(0)} ms (software GL, no GPU)`);
    check('no page errors (camera)', errors.length === 0, errors.join(' | ').slice(0, 300));
    await browser.close();
  }
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll e2e checks passed');
process.exit(failures ? 1 : 0);
