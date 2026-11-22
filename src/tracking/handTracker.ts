import type { Vec2 } from '../core/math';

/** Minimal typings for the legacy MediaPipe Hands solution (loaded as a classic script from /mediapipe/hands). */
interface HandsResults {
  multiHandLandmarks?: { x: number; y: number; z: number }[][];
}
interface HandsInstance {
  setOptions(o: Record<string, unknown>): void;
  onResults(cb: (r: HandsResults) => void): void;
  initialize(): Promise<void>;
  send(input: { image: HTMLVideoElement }): Promise<void>;
  close(): Promise<void>;
}
declare global {
  interface Window {
    Hands?: new (cfg: { locateFile: (f: string) => string }) => HandsInstance;
  }
}

const BASE = `${import.meta.env.BASE_URL}mediapipe/hands/`;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}

export interface DetectResult {
  /** Mirrored (selfie-view) normalized landmarks per hand. */
  hands: Vec2[][];
  inferenceMs: number;
}

/**
 * Thin wrapper around MediaPipe Hands. Everything (runtime, WASM, model) is served from our own origin,
 * so video frames never leave the device and the app has no third-party runtime dependency.
 */
export class HandTracker {
  private hands!: HandsInstance;
  private latest: Vec2[][] = [];

  async init(): Promise<void> {
    if (!window.Hands) await loadScript(`${BASE}hands.js`);
    if (!window.Hands) throw new Error('MediaPipe Hands failed to initialise.');
    this.hands = new window.Hands({ locateFile: (f) => `${BASE}${f}` });
    this.hands.setOptions({
      maxNumHands: 2,
      modelComplexity: 1,
      minDetectionConfidence: 0.6,
      minTrackingConfidence: 0.5,
      selfieMode: false,
    });
    this.hands.onResults((r) => {
      this.latest = (r.multiHandLandmarks ?? []).map((hand) => hand.map((p) => ({ x: 1 - p.x, y: p.y })));
    });
    await this.hands.initialize();
  }

  async detect(video: HTMLVideoElement): Promise<DetectResult> {
    const t0 = performance.now();
    this.latest = [];
    await this.hands.send({ image: video });
    return { hands: this.latest, inferenceMs: performance.now() - t0 };
  }

  async dispose(): Promise<void> {
    await this.hands?.close();
  }
}
