/// <reference lib="webworker" />
import { KSBank, type PluckParams } from './karplus';

// Minimal typings for the AudioWorklet global scope (not part of lib.dom).
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

type Msg = ({ t: 'pluck' } & PluckParams) | { t: 'clear' };

class AeolianProcessor extends AudioWorkletProcessor {
  private readonly bank = new KSBank(24);

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<Msg>) => {
      const m = e.data;
      if (m.t === 'pluck') this.bank.pluck(m, sampleRate);
      else this.bank.clear();
    };
  }

  process(_in: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || !out[0] || !out[1]) return true;
    out[0].fill(0);
    out[1].fill(0);
    this.bank.render(out[0], out[1], out[0].length);
    return true;
  }
}

registerProcessor('aeolian-ks', AeolianProcessor);
