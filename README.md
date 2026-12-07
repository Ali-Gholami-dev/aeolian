# Aeolian — a hand-tracked air harp

Stretch glowing strings between your fingers and pluck them. Computer vision, physical-modelling synthesis and a
real-time renderer, running entirely in the browser — **no backend, no uploads, no runtime dependencies**.

<p align="center"><img src="docs/demo.gif" alt="Demo of Aeolian: strings are drawn and plucked, glowing and ringing" width="560"></p>

**[Live demo →](https://YOUR-DEPLOYMENT-URL)** · [Architecture](docs/ARCHITECTURE.md) · Built by [Aliore](https://aliore.dev)

## How to play

| Gesture | Result |
|---|---|
| **Pinch** thumb + index on *both* hands and pull apart | A live string stretches between your hands. **Longer = lower note**, snapped to the selected scale. |
| **Release** a pinch | The string is placed, rings, and stays. |
| **Sweep** a finger across a string | Plucks it. Faster sweep = louder and brighter; where you cross sets the timbre. |

No camera? Use the **mouse / touch** mode: drag to stretch a string, move across one to pluck it.
Shortcuts: `C` clear · `H` hide hands · `R` record a clip (MP4 where supported) · `?` help.
Add `?debug` to the URL for an fps / inference-time readout.

## Why it is interesting (engineering)

* **Real-time CV pipeline** — MediaPipe Hands → One Euro filtering → debounced pinch detection with hysteresis →
  stable hand identity with a dropout grace window.
* **Physical-modelling audio** — extended Karplus–Strong voices with a fractional-delay allpass, pluck-position
  comb filtering and velocity-dependent brightness, running in an `AudioWorklet` (24-voice polyphony, voice
  stealing). Pitch accuracy is unit-tested: < 1 cent from 131 Hz to 1.76 kHz at 44.1 and 48 kHz
  (see [Tuning accuracy](#tuning-accuracy)).
* **Robust pluck detection** — segment-vs-segment crossing of the fingertip's motion path (catches fast sweeps that
  point-distance tests miss) plus a re-arm distance so tracker jitter cannot machine-gun a string.
* **Privacy by construction** — the MediaPipe runtime, WASM and model are *self-hosted*; the app makes no third-party
  requests, which you can verify in the Network tab.
* **Tiny** — 28 KB JS (11 KB gzip) + a 2 KB worklet; the only large asset is the cached hand model.
* **Tested** — 45 unit tests plus a Playwright end-to-end run in real Chromium (real audio worklet, a video file as
  fake webcam, synthetic two-hand pinch sequences through the real pipeline).

Design rationale and trade-offs for every choice are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tuning accuracy

A plain integer delay line quantises the period to whole samples, which puts high notes audibly out of tune.
Aeolian keeps the integer part in the delay line, accounts for the two-point averager's half-sample delay, and
uses a first-order allpass for the fractional remainder. Measured at 48 kHz with a windowed-DFT peak search
(the same estimator as `tests/karplus.test.ts`):

| Note | Hz | Period (samples) | Integer-only delay (cents) | Aeolian (cents) |
|---|---|---|---|---|
| C3 | 130.8 | 366.94 | -0.3 | +0.00 |
| C4 | 261.6 | 183.47 | +4.4 | -0.00 |
| C5 | 523.3 | 91.73 | -5.0 | +0.00 |
| G5 | 784.0 | 61.23 | +6.4 | -0.01 |
| C6 (top note) | 1046.5 | 45.87 | -5.0 | +0.07 |
| A6 (above range) | 1760.0 | 27.27 | +17.4 | -0.10 |

The "integer-only" column is what rounding the period to the nearest sample would cost; it is computed, not a
second implementation. The test suite asserts < 1 cent at both 44.1 and 48 kHz across 131 Hz–1.76 kHz, and
includes a check that this tolerance is tight enough to fail an integer-only delay line. Above roughly 2 kHz the
allpass's phase delay drifts from its design value and the error grows (0.7 cents at 2.1 kHz); that is outside
the instrument's range (top note C6).

## Run it

```bash
npm install
npm run dev          # http://localhost:5173 (camera works on localhost)
npm test             # unit tests
npm run build        # type-check + production build → dist/
npm run preview
```

`npm run dev|build` first copies the MediaPipe runtime and model from `node_modules` into `public/mediapipe/`
(see `scripts/copy-assets.mjs`; the folder is git-ignored).

End-to-end (optional): `npm i -D playwright && npx playwright install chromium`, then
`FAKE_VIDEO=/path/to/clip.mjpeg npm run build && npm run test:e2e`.

## Deploy

Static hosting only; **HTTPS is required for camera access** (all hosts below provide it).

* **Vercel** — import the repo; `vercel.json` sets build, headers and caching. Set `VITE_SITE_URL` to your final URL
  (needed so LinkedIn/Twitter show the preview image).
* **Netlify** — import the repo; `netlify.toml` is included.
* **GitHub Pages** — Settings → Pages → Source: *GitHub Actions*; `.github/workflows/pages.yml` deploys on push.
  Add a repository variable `SITE_URL`.

## Known limitations (honest list)

* Tracking quality and latency depend on the device GPU, camera frame rate and lighting. Expect roughly one
  camera-frame of latency plus inference time; measure yours with `?debug` and keep the numbers in this README.
  The 1.1 s/frame observed in headless CI is software WebGL emulation, not representative of real hardware.
* Hand detection is weakest with fast motion blur, dim light, or when both hands overlap.
* Two simultaneous pinches are required to create a string (deliberate: avoids accidental strings). A one-handed
  mode is on the roadmap.
* Uses the legacy MediaPipe *Hands* solution; migrating to MediaPipe Tasks Vision only touches `handTracker.ts`.
* Mobile browsers work but have not been tested across devices.

## Roadmap

1. Move tracking into a Web Worker with `OffscreenCanvas` (keeps the main thread free on low-end laptops).
2. One-handed creation mode and a hand-gesture "clear".
3. MIDI output (Web MIDI) so the strings can drive any synth.
4. Calibrated latency measurement (camera → sound) with a published number.

## Credits & licence

MIT — see [LICENSE](LICENSE). Hand tracking by [MediaPipe](https://github.com/google-ai-edge/mediapipe)
(Apache-2.0). Karplus–Strong: K. Karplus & A. Strong (1983); extensions: D. Jaffe & J. O. Smith (1983).
One Euro filter: G. Casiez, N. Roussel, D. Vogel (CHI 2012).
