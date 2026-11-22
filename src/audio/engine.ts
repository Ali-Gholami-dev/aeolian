import processorUrl from './processor.ts?worker&url';
import type { PluckParams } from './karplus';

/** Generates a stereo exponentially-decaying noise impulse response (cheap, good-sounding room tail). */
function makeImpulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      lp += 0.35 * (Math.random() * 2 - 1 - lp); // darken the tail
      d[i] = lp * Math.pow(1 - t, decay);
    }
  }
  return ir;
}

export class AudioEngine {
  ctx!: AudioContext;
  private node!: AudioWorkletNode;
  private master!: GainNode;
  private wet!: GainNode;
  /** Tap for the clip recorder. */
  recordDestination!: MediaStreamAudioDestinationNode;
  ready = false;
  private analyser!: AnalyserNode;
  private levelBuf = new Float32Array(512);

  /** Must be called from a user gesture (autoplay policy). */
  async init(): Promise<void> {
    if (this.ready) return;
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule(processorUrl);
    this.node = new AudioWorkletNode(this.ctx, 'aeolian-ks', { numberOfInputs: 0, outputChannelCount: [2] });

    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    const dry = this.ctx.createGain();
    dry.gain.value = 1;
    this.wet = this.ctx.createGain();
    this.wet.gain.value = 0.32;
    const reverb = this.ctx.createConvolver();
    reverb.buffer = makeImpulse(this.ctx, 2.4, 3.2);
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;

    this.node.connect(dry).connect(comp);
    this.node.connect(reverb).connect(this.wet).connect(comp);
    comp.connect(this.master).connect(this.ctx.destination);
    this.recordDestination = this.ctx.createMediaStreamDestination();
    this.master.connect(this.recordDestination);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.master.connect(this.analyser);

    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.ready = true;
  }

  pluck(p: PluckParams): void {
    if (!this.ready) return;
    this.node.port.postMessage({ t: 'pluck', ...p });
  }

  clear(): void {
    if (this.ready) this.node.port.postMessage({ t: 'clear' });
  }

  /** Current output RMS (0..1) — used by the e2e test to prove sound is actually produced. */
  level(): number {
    if (!this.ready) return 0;
    this.analyser.getFloatTimeDomainData(this.levelBuf);
    let s = 0;
    for (const v of this.levelBuf) s += v * v;
    return Math.sqrt(s / this.levelBuf.length);
  }

  setVolume(v: number): void {
    if (this.ready) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  setReverb(v: number): void {
    if (this.ready) this.wet.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }
}
