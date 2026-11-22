/** Central tunables. Everything is expressed relative to the viewport diagonal where possible. */
export const CONFIG = {
  maxStrings: 12,
  /** Minimum string length (fraction of viewport diagonal) to be committed. */
  minLengthFrac: 0.06,
  /** Length (fraction of diagonal) that maps to the lowest note. */
  maxLengthFrac: 0.75,

  /** Pinch = thumb–index distance / hand size. Hysteresis avoids flicker at the threshold. */
  pinchOn: 0.27,
  pinchOff: 0.42,

  /** Hand tracking identity / robustness. */
  handMatchDist: 0.3, // normalized
  handGraceMs: 140,

  /** One Euro filter (normalized coordinates). */
  filter: { minCutoff: 1.4, beta: 9, dCutoff: 1.0 },

  /** Re-arm distance (px) a fingertip must travel from a string before it can pluck it again. */
  rearmPx: 18,

  /** Music. */
  rootMidi: 48, // C3
  octaves: 3,
  defaultScale: 'minorPentatonic',

  particles: 900,
} as const;
