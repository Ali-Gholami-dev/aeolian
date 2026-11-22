import type { AudioEngine } from '../audio/engine';

const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2', // LinkedIn / social friendly
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm',
];

/** Records the canvas + master audio bus into a downloadable clip (MP4 where the browser supports it). */
export class ClipRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mime = '';

  constructor(private readonly canvas: HTMLCanvasElement, private readonly audio: AudioEngine) {}

  static supported(): boolean {
    return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
  }

  get recording(): boolean {
    return this.rec?.state === 'recording';
  }

  start(): void {
    const stream = this.canvas.captureStream(30);
    if (this.audio.ready) this.audio.recordDestination.stream.getAudioTracks().forEach((t) => stream.addTrack(t.clone()));
    this.mime = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    this.chunks = [];
    this.rec = new MediaRecorder(stream, {
      ...(this.mime ? { mimeType: this.mime } : {}),
      videoBitsPerSecond: 8_000_000,
    });
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start(250);
  }

  stop(): Promise<{ url: string; filename: string }> {
    return new Promise((resolve, reject) => {
      const r = this.rec;
      if (!r) return reject(new Error('Not recording'));
      r.onstop = () => {
        const type = this.mime.split(';')[0] || 'video/webm';
        const blob = new Blob(this.chunks, { type });
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        resolve({ url: URL.createObjectURL(blob), filename: `aeolian-${stamp}.${ext}` });
      };
      r.stop();
      r.stream.getTracks().forEach((t) => t.stop());
    });
  }
}
