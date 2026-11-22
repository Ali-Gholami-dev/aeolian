import { clamp } from './math';

export interface Scale {
  id: string;
  name: string;
  /** Semitone offsets within one octave. */
  intervals: readonly number[];
}

export const SCALES: readonly Scale[] = [
  { id: 'minorPentatonic', name: 'Minor pentatonic', intervals: [0, 3, 5, 7, 10] },
  { id: 'majorPentatonic', name: 'Major pentatonic', intervals: [0, 2, 4, 7, 9] },
  { id: 'naturalMinor', name: 'Natural minor', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'dorian', name: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'hirajoshi', name: 'Hirajoshi', intervals: [0, 2, 3, 7, 8] },
  { id: 'wholeTone', name: 'Whole tone', intervals: [0, 2, 4, 6, 8, 10] },
];

export const midiToFreq = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/** All MIDI notes of the scale from `rootMidi` upward across `octaves` octaves (inclusive of the top root). */
export function buildLadder(scale: Scale, rootMidi: number, octaves: number): number[] {
  const notes: number[] = [];
  for (let o = 0; o < octaves; o++) for (const i of scale.intervals) notes.push(rootMidi + o * 12 + i);
  notes.push(rootMidi + octaves * 12);
  return notes;
}

/**
 * Map a normalized string length (0 = shortest, 1 = longest) to a ladder index.
 * Longer strings sound lower, as on a real instrument. `hysteresisFrom` keeps the current index
 * until the continuous value moves clearly (>0.65 step) into a neighbouring step, which prevents
 * the pitch from chattering while a pinch is held at a step boundary.
 */
export function lengthToIndex(lengthNorm: number, ladderSize: number, hysteresisFrom?: number): number {
  const x = (1 - clamp(lengthNorm, 0, 1)) * (ladderSize - 1);
  if (hysteresisFrom !== undefined && Math.abs(x - hysteresisFrom) < 0.65) return hysteresisFrom;
  return clamp(Math.round(x), 0, ladderSize - 1);
}
