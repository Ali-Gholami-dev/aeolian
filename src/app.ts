import { CONFIG } from './config';
import { AudioEngine } from './audio/engine';
import { clamp, dist, type Vec2 } from './core/math';
import { SCALES } from './core/scales';
import { makeMapper } from './core/viewport';
import { bindPointer } from './input/pointer';
import { Particles } from './render/particles';
import { Renderer, type LiveString } from './render/renderer';
import { StringSystem, type PluckEvent } from './strings/stringSystem';
import { CameraError, startCamera } from './tracking/camera';
import { GestureEngine, type TrackedHand } from './tracking/gestures';
import { HandTracker } from './tracking/handTracker';
import { ClipRecorder } from './ui/recorder';

export type Mode = 'camera' | 'pointer';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};

export class App {
  private readonly canvas = $<HTMLCanvasElement>('stage');
  private readonly video = $<HTMLVideoElement>('cam');
  private readonly renderer = new Renderer(this.canvas);
  private readonly audio = new AudioEngine();
  private readonly particles = new Particles();
  private readonly system = new StringSystem(SCALES.find((s) => s.id === CONFIG.defaultScale) ?? (SCALES[0] as (typeof SCALES)[number]));
  private readonly gestures = new GestureEngine((p) => p, 16 / 9);
  private tracker: HandTracker | null = null;
  private recorder: ClipRecorder | null = null;

  private mode: Mode = 'pointer';
  private running = false;
  private hands: TrackedHand[] = [];
  private live: LiveString | null = null;
  private liveFrom: 'hands' | 'pointer' | null = null;
  private liveIdx: number | undefined;
  private lastPreview = 0;
  private prevLiveLen = 0;
  private showHands = true;
  private lastFrame = performance.now();
  private lastDetect = performance.now();
  private lastHandSeen = performance.now();
  private firstStringPlaced = false;
  private firstPluck = false;
  private hintTimer = 0;
  private recTimer = 0;

  // pointer interaction state
  private ptrDown: Vec2 | null = null;
  private ptrPrev: Vec2 | null = null;

  // debug stats
  private readonly debug = new URLSearchParams(location.search).has('debug');
  private fps = 0;
  private inferMs = 0;
  private frames = 0;
  private fpsT = performance.now();

  constructor() {
    this.particles.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.bindUi();
    this.onResize();
    window.addEventListener('resize', () => this.onResize());
    bindPointer(this.canvas, {
      down: (p) => this.pointerDown(p),
      move: (p, dt) => this.pointerMove(p, dt),
      up: (p) => this.pointerUp(p),
      cancel: () => {
        this.ptrDown = null;
        this.live = null;
        this.liveFrom = null;
      },
    });
    this.running = true;
    requestAnimationFrame(this.frame);
    // Expose for the e2e script and for debugging in the console.
    (window as unknown as { __aeolian: unknown }).__aeolian = {
      get strings() { return app().system.strings.length; },
      get hands() { return app().hands.length; },
      get pinching() { return app().hands.filter((h) => h.pinching).length; },
      get mode() { return app().mode; },
      get inferMs() { return app().inferMs; },
      get plucks() { return app().pluckCount; },
      level: () => app().audio.level(),
      /** Test seam: feed synthetic (already mirrored, normalized) landmarks through the real pipeline. */
      inject: (raw: Vec2[][]) => app().onDetections(raw),
      size: () => ({ w: app().renderer.w, h: app().renderer.h }),
    };
  }

  pluckCount = 0;

  // ───────────────────────── lifecycle ─────────────────────────

  async start(mode: Mode, onProgress: (msg: string) => void): Promise<void> {
    this.mode = mode;
    onProgress('Starting audio…');
    await this.audio.init();
    this.recorder = ClipRecorder.supported() ? new ClipRecorder(this.canvas, this.audio) : null;
    if (!this.recorder) $('btn-rec').hidden = true;

    if (mode === 'camera') {
      onProgress('Requesting camera…');
      await startCamera(this.video);
      onProgress('Loading hand-tracking model…');
      this.tracker = new HandTracker();
      await this.tracker.init();
      this.onResize();
      void this.trackLoop();
      this.setHint('Pinch thumb + index on both hands, then pull them apart', 0);
    } else {
      this.seedDemo();
      this.setHint('Drag to stretch a string · move across a string to pluck it', 7000);
    }
    $('hud').hidden = false;
    $('status').hidden = false;
    this.updateStatus();
  }

  seedDemo(): void {
    const { w, h } = this.renderer;
    const s = this.system;
    s.setViewport(Math.hypot(w, h));
    const specs: [number, number, number, number][] = [
      [0.18, 0.62, 0.62, 0.28],
      [0.3, 0.34, 0.84, 0.58],
      [0.2, 0.8, 0.5, 0.72],
      [0.55, 0.2, 0.9, 0.22],
    ];
    for (const [x1, y1, x2, y2] of specs) s.add({ x: x1 * w, y: y1 * h }, { x: x2 * w, y: y2 * h });
  }

  // ───────────────────────── tracking ─────────────────────────

  private async trackLoop(): Promise<void> {
    const v = this.video;
    const next = (): Promise<void> =>
      new Promise((r) => {
        if ('requestVideoFrameCallback' in v) (v as HTMLVideoElement).requestVideoFrameCallback(() => r());
        else requestAnimationFrame(() => r());
      });
    while (this.running && this.tracker) {
      await next();
      if (v.readyState < 2 || document.hidden) continue;
      try {
        const r = await this.tracker.detect(v);
        this.inferMs = this.inferMs * 0.9 + r.inferenceMs * 0.1;
        this.onDetections(r.hands);
      } catch (e) {
        console.error('[tracking]', e);
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  onDetections(raw: Vec2[][]): void {
    const now = performance.now();
    const dt = clamp((now - this.lastDetect) / 1000, 1 / 120, 0.2);
    this.lastDetect = now;
    this.hands = this.gestures.update(raw, now);
    for (const id of this.gestures.lost) this.system.releaseFinger(`h${id}`);
    if (this.hands.length) this.lastHandSeen = now;

    this.updateLive(now);

    // Plucking: fingertips of non-pinching hands crossing a string.
    for (const hand of this.hands) {
      if (hand.pinching || hand.stale || !hand.prevTips) continue;
      hand.tips.forEach((tip, i) => {
        const prev = hand.prevTips?.[i];
        if (!prev) return;
        this.onPlucks(this.system.processFinger(`h${hand.id}:${i}`, prev, tip, dt, now));
      });
    }
    this.updateStatus();
    this.updateIdleHint(now);
  }

  /** Two pinching hands define a live string; releasing either commits it. */
  private updateLive(now: number): void {
    const pinching = this.hands.filter((h) => h.pinching).sort((a, b) => a.id - b.id);
    if (pinching.length >= 2) {
      const a = (pinching[0] as TrackedHand).pinchPoint;
      const b = (pinching[1] as TrackedHand).pinchPoint;
      this.setLive(a, b, now, 'hands');
    } else if (this.live && this.liveFrom === 'hands') {
      this.commitLive();
    }
  }

  private setLive(a: Vec2, b: Vec2, now: number, from: 'hands' | 'pointer'): void {
    this.liveFrom = from;
    const len = dist(a, b);
    const speed = Math.abs(len - this.prevLiveLen);
    this.prevLiveLen = len;
    const idx = this.system.noteIndex(a, b, this.liveIdx);
    const tooShort = !this.system.isValidLength(a, b);
    if (idx !== this.liveIdx && !tooShort) {
      this.liveIdx = idx;
      if (now - this.lastPreview > 90) {
        this.lastPreview = now;
        const midi = this.system.midiAt(idx);
        this.audio.pluck({ freq: 440 * Math.pow(2, (midi - 69) / 12), velocity: 0.28, brightness: 0.4, position: 0.5, pan: 0 });
      }
    }
    const pitchNorm = this.liveIdx === undefined ? 0.5 : this.liveIdx / (this.system.ladderSize - 1);
    this.live = { a, b, hue: 175 + 150 * pitchNorm, tension: clamp(speed / 30, 0, 1) };
    if (this.hintTimer === 0 && !this.firstStringPlaced) this.setHint('Release to place the string', 0);
  }

  private commitLive(): void {
    const l = this.live;
    this.live = null;
    this.liveFrom = null;
    this.liveIdx = undefined;
    this.prevLiveLen = 0;
    if (!l) return;
    const s = this.system.add(l.a, l.b);
    if (!s) {
      this.setHint('Pull your hands further apart to make a longer string', 2500);
      return;
    }
    // A release is a pluck at the middle: instant audible + visual confirmation.
    s.pluck(0.5, 0.85, performance.now());
    this.onPlucks([{ string: s, u: 0.5, velocity: 0.85, point: { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 } }]);
    if (!this.firstStringPlaced) {
      this.firstStringPlaced = true;
      this.setHint('Now sweep a finger across the string to pluck it', 0);
    }
  }

  private onPlucks(events: PluckEvent[]): void {
    for (const ev of events) {
      this.pluckCount++;
      const s = ev.string;
      const pan = clamp((ev.point.x / Math.max(1, this.renderer.w)) * 2 - 1, -1, 1) * 0.8;
      this.audio.pluck({
        freq: s.freq,
        velocity: ev.velocity,
        brightness: 0.35 + 0.6 * ev.velocity,
        position: clamp(ev.u, 0.08, 0.92),
        pan,
      });
      const dx = s.b.x - s.a.x;
      const dy = s.b.y - s.a.y;
      const l = Math.hypot(dx, dy) || 1;
      this.particles.burst(ev.point.x, ev.point.y, -dy / l, dx / l, s.hue, Math.round(8 + ev.velocity * 26), 120 + ev.velocity * 300);
      if (!this.firstPluck && this.firstStringPlaced) {
        this.firstPluck = true;
        this.setHint(null);
      }
    }
  }

  // ───────────────────────── pointer mode ─────────────────────────

  private pointerDown(p: Vec2): void {
    this.ptrDown = p;
    this.ptrPrev = p;
    this.live = { a: p, b: p, hue: 200, tension: 0 };
  }

  private pointerMove(p: Vec2, dt: number): void {
    const now = performance.now();
    if (this.ptrDown) {
      this.setLive(this.ptrDown, p, now, 'pointer');
    } else if (this.ptrPrev) {
      this.onPlucks(this.system.processFinger('ptr', this.ptrPrev, p, Math.max(dt, 1 / 240), now));
    }
    if (!this.ptrDown) this.ptrPrev = p;
  }

  private pointerUp(p: Vec2): void {
    if (this.ptrDown) {
      this.setLive(this.ptrDown, p, performance.now(), 'pointer');
      this.commitLive();
    }
    this.ptrDown = null;
    this.ptrPrev = p;
  }

  // ───────────────────────── frame loop ─────────────────────────

  private readonly frame = (ms: number): void => {
    if (!this.running) return;
    const dt = clamp((ms - this.lastFrame) / 1000, 0, 0.05);
    this.lastFrame = ms;
    this.system.update(dt);
    this.particles.update(dt);
    this.renderer.draw({
      video: this.mode === 'camera' ? this.video : null,
      strings: this.system.strings,
      live: this.live,
      hands: this.mode === 'camera' ? this.hands : [],
      showHands: this.showHands,
      particles: this.particles,
      time: ms / 1000,
    });
    this.frames++;
    if (ms - this.fpsT > 1000) {
      this.fps = Math.round((this.frames * 1000) / (ms - this.fpsT));
      this.frames = 0;
      this.fpsT = ms;
      if (this.debug) this.updateStatus();
    }
    requestAnimationFrame(this.frame);
  };

  private onResize(): void {
    const vw = this.video.videoWidth || 16;
    const vh = this.video.videoHeight || 9;
    this.renderer.resize(vw, vh);
    this.system.setViewport(Math.hypot(this.renderer.w, this.renderer.h));
    this.gestures.setMapper(makeMapper(this.renderer.cover), vw / vh);
  }

  // ───────────────────────── UI ─────────────────────────

  private bindUi(): void {
    const scale = $<HTMLSelectElement>('scale');
    for (const s of SCALES) scale.add(new Option(s.name, s.id, s.id === CONFIG.defaultScale, s.id === CONFIG.defaultScale));
    scale.addEventListener('change', () => {
      const s = SCALES.find((x) => x.id === scale.value);
      if (s) this.system.setScale(s);
    });
    $<HTMLInputElement>('volume').addEventListener('input', (e) => this.audio.setVolume(+(e.target as HTMLInputElement).value));
    $<HTMLInputElement>('reverb').addEventListener('input', (e) => this.audio.setReverb(+(e.target as HTMLInputElement).value));
    const handsBtn = $('btn-hands');
    handsBtn.addEventListener('click', () => this.toggleHands());
    $('btn-clear').addEventListener('click', () => this.clear());
    $('btn-rec').addEventListener('click', () => void this.toggleRecording());
    $('btn-help').addEventListener('click', () => this.setHint('Pinch both hands & pull apart → release to place · sweep a finger across a string to pluck · C clears · H hides hands · R records', 9000));
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === 'c') this.clear();
      else if (k === 'h') this.toggleHands();
      else if (k === 'r') void this.toggleRecording();
      else if (k === 'd' && this.mode === 'pointer') this.seedDemo();
    });
  }

  private toggleHands(): void {
    this.showHands = !this.showHands;
    $('btn-hands').setAttribute('aria-pressed', String(this.showHands));
  }

  private clear(): void {
    this.system.clear();
    this.audio.clear();
  }

  private async toggleRecording(): Promise<void> {
    const rec = this.recorder;
    if (!rec) return;
    const btn = $('btn-rec');
    const label = $('rec-label');
    if (!rec.recording) {
      rec.start();
      btn.classList.add('on');
      const t0 = performance.now();
      this.recTimer = window.setInterval(() => {
        const s = Math.floor((performance.now() - t0) / 1000);
        label.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      }, 250);
    } else {
      clearInterval(this.recTimer);
      btn.classList.remove('on');
      label.textContent = 'Rec';
      const { url, filename } = await rec.stop();
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      this.setHint(`Saved ${filename}`, 3500);
    }
  }

  private setHint(text: string | null, ms = 0): void {
    const el = $('hint');
    clearTimeout(this.hintTimer);
    this.hintTimer = 0;
    if (!text) {
      el.hidden = true;
      return;
    }
    el.textContent = text;
    el.hidden = false;
    if (ms > 0) this.hintTimer = window.setTimeout(() => ((el.hidden = true), (this.hintTimer = 0)), ms);
  }

  private updateIdleHint(now: number): void {
    if (this.mode !== 'camera') return;
    const el = $('hint');
    if (!this.hands.length && now - this.lastHandSeen > 4000 && el.hidden) this.setHint('Raise your hands into view of the camera', 0);
    else if (this.hands.length && el.textContent === 'Raise your hands into view of the camera') this.setHint(null);
  }

  private updateStatus(): void {
    const el = $('status');
    const base = this.mode === 'camera' ? `Camera · ${this.hands.length} hand${this.hands.length === 1 ? '' : 's'}` : 'Mouse / touch';
    el.textContent = this.debug ? `${base} · ${this.fps} fps · ${this.inferMs.toFixed(0)} ms` : base;
  }
}

let instance: App | null = null;
const app = (): App => {
  if (!instance) throw new Error('App not created');
  return instance;
};
export function createApp(): App {
  instance = new App();
  return instance;
}
export { CameraError };
