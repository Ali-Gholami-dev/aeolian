# Architecture

Aeolian is a static, framework-free TypeScript app (Vite). There is no backend: everything — computer vision,
audio synthesis, rendering — runs on the client. This document explains the decisions that matter and the
trade-offs behind them.

## Data flow

```mermaid
flowchart LR
  CAM[Webcam<br/>getUserMedia] -->|video frames| MP[MediaPipe Hands<br/>WASM + WebGL]
  MP -->|21 landmarks / hand| GE[GestureEngine<br/>One Euro filter · hand identity<br/>pinch hysteresis]
  GE -->|TrackedHand[]| APP[App<br/>live string · commit · pluck routing]
  PTR[Pointer input<br/>mouse / touch] --> APP
  APP -->|add / processFinger| SS[StringSystem<br/>pitch mapping · crossing detection]
  SS -->|PluckEvent| APP
  APP -->|postMessage| AW[AudioWorklet<br/>Karplus–Strong voices]
  AW --> FX[Reverb · compressor · master]
  FX --> OUT[Speakers]
  FX --> REC[MediaRecorder tap]
  APP --> R[Renderer<br/>Canvas 2D, additive glow]
  SS --> R
  R --> REC
```

Two loops run independently:

* **Tracking loop** – driven by `requestVideoFrameCallback`, i.e. one detection per *new camera frame*. It awaits the
  detector, so a slow device simply drops frames instead of building a backlog.
* **Render loop** – `requestAnimationFrame` at display rate. String physics and particles are integrated here, so
  the visuals stay smooth at 60 fps even when tracking runs at 25–30 fps.

## Key decisions

| Decision | Why | Trade-off |
|---|---|---|
| **MediaPipe Hands, self-hosted** (runtime + WASM + model copied from the npm package at build time) | Zero third-party requests at runtime: no CDN outage, works offline, and the privacy claim ("video never leaves your device") is verifiable in the Network tab. | ~24 MB of static assets (cached after first visit). Uses the legacy *Hands* solution; the abstraction in `handTracker.ts` is the only file that would change when moving to MediaPipe Tasks Vision. |
| **One Euro filter** on every landmark | Raw landmarks jitter by several pixels. A fixed low-pass either leaves jitter or adds lag. The One Euro filter smooths heavily when the hand is slow and lightly when it is fast, which is exactly what a pluck gesture needs. | Two parameters (`minCutoff`, `beta`) to tune per camera; defaults are in `config.ts`. |
| **Pinch hysteresis** (on < 0.27, off > 0.42 of hand size) | A single threshold flickers when the fingers hover at the boundary, creating and destroying strings. Normalising by wrist→middle-MCP distance makes it independent of how far you sit from the camera. | A small dead-zone; the user must open the fingers a little further to release. |
| **Hand identity by nearest-wrist matching + 140 ms grace window** | MediaPipe's left/right labels are unreliable when hands cross, and the detector drops a frame now and then. Stable ids are required to know *which* two hands are pinching and to keep per-finger state. | Greedy matching can swap ids if two wrists cross within one frame at very high speed. |
| **Segment-vs-segment crossing for plucks**, with a re-arm distance | Testing "fingertip within N px of the string" misses fast sweeps between two frames and double-fires on jitter. Intersecting the fingertip's *motion segment* with the string catches every crossing regardless of speed; the finger must then move 18 px away before it can pluck that string again. | Needs the previous position → first frame of a new hand cannot pluck. |
| **Karplus–Strong in an `AudioWorklet`** | Physical modelling gives a genuinely string-like decay and timbre from a ~50-line algorithm with no samples to ship. Running in the audio thread keeps latency independent of the main thread, which is busy with computer vision. | Pitch accuracy needs care (fractional delay) — see below. |
| **Fractional-delay tuning** | Rounding the period to whole samples costs up to about ±19 cents at C6 (the top note), and more above it. A 1st-order allpass supplies the fractional part. | Verified by a unit test (< 1 cent error from 131 Hz to 1760 Hz at 44.1 and 48 kHz, with a check that the tolerance would fail an integer-only delay line). The averaging lowpass is centred at *N − ½* samples, not *N + ½* — an off-by-one the test caught during development. |
| **Pitch from string length, quantised to a scale** (hysteresis again) | Continuous pitch sounds out of tune on a gestural instrument; scale quantisation makes any gesture musical. Longer = lower, as on a real instrument. | Less expressive than continuous pitch; scales are selectable. |
| **Canvas 2D with additive blending** instead of WebGL/three.js | The scene is a few dozen polylines and ≤ 900 particles. Layered strokes with `lighter` compositing give the glow without `shadowBlur` (which is very slow). | Would need WebGL for thousands of strings. |
| **No framework, no runtime dependencies** | The bundle is 28 KB (11 KB gzip) + 2 KB worklet. | Imperative DOM code in `app.ts`; acceptable at this UI size. |

## Modules

```
src/
  app.ts                  orchestration: lifecycle, live-string state machine, routing plucks to audio/visuals
  config.ts               every tunable in one place
  core/                   pure, unit-tested helpers (geometry, One Euro filter, scales, viewport mapping)
  tracking/
    camera.ts             getUserMedia + typed error handling
    handTracker.ts        MediaPipe wrapper (the only file that knows about MediaPipe)
    gestures.ts           smoothing, hand identity, pinch detection
  strings/
    stringVoice.ts        one string: modal vibration model for the visuals
    stringSystem.ts       pitch mapping, eviction, crossing detection, re-arm logic
  audio/
    karplus.ts            DSP (pure TS, shared by the worklet and the tests)
    processor.ts          AudioWorkletProcessor
    engine.ts             AudioContext graph, reverb, metering, record tap
  render/                 Canvas renderer + particle pool (structure-of-arrays, zero per-frame allocation)
  input/pointer.ts        mouse/touch fallback
  ui/recorder.ts          canvas + audio → MP4/WebM clip
tests/                    Vitest: DSP accuracy, filters, geometry, string system, gesture engine
scripts/e2e.mjs           Playwright end-to-end (real Chromium, real audio worklet, fake webcam)
```

## Testing strategy

* **Unit (Vitest, 29 tests)** – everything with logic is a pure module: DSP pitch accuracy by autocorrelation,
  filter behaviour, crossing/re-arm, pinch hysteresis, id stability, grace window.
* **End-to-end (Playwright)** – real Chromium with `--use-file-for-fake-video-capture` feeding recorded video as
  the webcam. It asserts the audio worklet actually produces sound (RMS from an `AnalyserNode`), strings are
  created and plucked, and — through a small `window.__aeolian.inject()` test seam — that synthetic two-hand pinch
  sequences travel through the *real* gesture → app → string → audio pipeline.
* **Not covered** – tracking quality on real GPUs/cameras (see README "Known limitations").

## Failure modes handled

Camera denied / missing / insecure origin → typed errors with actionable text and a mouse/touch fallback ·
WebGL unavailable or model load failure → clear message plus the mouse/touch option · detector dropouts → grace window · tab hidden → tracking
paused · `prefers-reduced-motion` → fewer particles · autoplay policy → audio starts from the user's click.
