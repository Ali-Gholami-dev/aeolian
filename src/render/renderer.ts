import type { Vec2 } from '../core/math';
import { coverRect, type CoverRect } from '../core/viewport';
import type { TrackedHand } from '../tracking/gestures';
import type { StringVoice } from '../strings/stringVoice';
import type { Particles } from './particles';

const CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];
const TIPS = new Set([4, 8, 12, 16, 20]);
const SEG = 56;

export interface LiveString {
  a: Vec2;
  b: Vec2;
  hue: number;
  /** 0..1 how taut/fast the stretch is, drives electric shimmer. */
  tension: number;
}

export interface FrameState {
  video: HTMLVideoElement | null;
  strings: readonly StringVoice[];
  live: LiveString | null;
  hands: readonly TrackedHand[];
  showHands: boolean;
  particles: Particles;
  time: number;
}

export class Renderer {
  readonly ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  dpr = 1;
  cover: CoverRect = { ox: 0, oy: 0, dw: 1, dh: 1 };
  private vignette: CanvasGradient | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available.');
    this.ctx = ctx;
  }

  resize(videoW = 16, videoH = 9): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.cover = coverRect(videoW, videoH, this.w, this.h);
    const g = this.ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.35, this.w / 2, this.h / 2, Math.hypot(this.w, this.h) * 0.62);
    g.addColorStop(0, 'rgba(3,5,12,0)');
    g.addColorStop(1, 'rgba(3,5,12,0.62)');
    this.vignette = g;
  }

  draw(s: FrameState): void {
    const { ctx, w, h } = this;
    this.drawBackground(s);

    ctx.globalCompositeOperation = 'lighter';
    for (const str of s.strings) this.drawString(str, s.time);
    if (s.live) this.drawLive(s.live, s.time);
    s.particles.draw(ctx);
    ctx.globalCompositeOperation = 'source-over';

    if (s.showHands) for (const hand of s.hands) this.drawHand(hand, s.time);
    void w;
    void h;
  }

  private drawBackground(s: FrameState): void {
    const { ctx, w, h } = this;
    ctx.globalCompositeOperation = 'source-over';
    if (s.video && s.video.readyState >= 2) {
      ctx.save();
      ctx.translate(this.cover.ox + this.cover.dw, this.cover.oy);
      ctx.scale(-1, 1); // mirror: selfie view
      ctx.drawImage(s.video, 0, 0, this.cover.dw, this.cover.dh);
      ctx.restore();
      ctx.fillStyle = 'rgba(4,6,14,0.34)'; // dim the feed so the glow reads
      ctx.fillRect(0, 0, w, h);
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#070a16');
      g.addColorStop(1, '#0d0f24');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // faint staff-like guide lines
      ctx.strokeStyle = 'rgba(140,160,255,0.045)';
      ctx.lineWidth = 1;
      for (let y = h * 0.1; y < h; y += h * 0.09) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
    }
    if (this.vignette) {
      ctx.fillStyle = this.vignette;
      ctx.fillRect(0, 0, w, h);
    }
  }

  private path(str: StringVoice, out: Float32Array): void {
    const { a, b } = str;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG;
      const d = str.displacement(u);
      out[i * 2] = a.x + dx * u + nx * d;
      out[i * 2 + 1] = a.y + dy * u + ny * d;
    }
  }

  private readonly pts = new Float32Array((SEG + 1) * 2);

  private stroke(pts: Float32Array, style: string, width: number): void {
    const { ctx } = this;
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(pts[0] as number, pts[1] as number);
    for (let i = 1; i <= SEG; i++) ctx.lineTo(pts[i * 2] as number, pts[i * 2 + 1] as number);
    ctx.stroke();
  }

  private drawString(str: StringVoice, _t: number): void {
    const { ctx } = this;
    const al = str.alpha;
    if (al <= 0.01) return;
    const e = str.energy;
    const hue = str.hue;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Resting string: a thin white line with ruler ticks, like a measuring scale.
    ctx.strokeStyle = `rgba(255,255,255,${0.62 * al})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(str.a.x, str.a.y);
    ctx.lineTo(str.b.x, str.b.y);
    ctx.stroke();
    this.drawTicks(str, al);

    if (e > 0.012) {
      this.path(str, this.pts);
      this.stroke(this.pts, `hsla(${hue},95%,65%,${0.16 * e * al})`, 18);
      this.stroke(this.pts, `hsla(${hue},95%,75%,${0.42 * e * al})`, 7);
      this.stroke(this.pts, `hsla(${hue},90%,90%,${Math.min(1, 0.55 + e) * al})`, 2);
    }
    this.drawEnd(str.a, hue, al, e);
    this.drawEnd(str.b, hue, al, e);
  }

  private drawTicks(str: StringVoice, al: number): void {
    const { ctx } = this;
    const dx = str.b.x - str.a.x;
    const dy = str.b.y - str.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const n = Math.max(6, Math.round(len / 28));
    ctx.strokeStyle = `rgba(255,255,255,${0.5 * al})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < n; i++) {
      const u = i / n;
      const major = i % 4 === 0;
      const l = major ? 8 : 4.5;
      const x = str.a.x + dx * u;
      const y = str.a.y + dy * u;
      ctx.moveTo(x - nx * l, y - ny * l);
      ctx.lineTo(x + nx * l, y + ny * l);
    }
    ctx.stroke();
  }

  private drawEnd(p: Vec2, hue: number, al: number, e: number): void {
    const { ctx } = this;
    ctx.fillStyle = `hsla(${hue},90%,70%,${(0.12 + 0.35 * e) * al})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,255,255,${0.9 * al})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawLive(l: LiveString, t: number): void {
    const { ctx } = this;
    const dx = l.b.x - l.a.x;
    const dy = l.b.y - l.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const amp = 3 + 10 * l.tension;
    const pts = this.pts;
    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG;
      const env = Math.sin(Math.PI * u);
      const j =
        Math.sin(u * 19 + t * 41) * 0.55 + Math.sin(u * 47 - t * 67) * 0.3 + Math.sin(u * 83 + t * 113) * 0.15;
      const d = j * amp * env;
      pts[i * 2] = l.a.x + dx * u + nx * d;
      pts[i * 2 + 1] = l.a.y + dy * u + ny * d;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    this.stroke(pts, `hsla(${l.hue},100%,60%,0.14)`, 18);
    this.stroke(pts, `hsla(${l.hue},100%,70%,0.4)`, 7);
    this.stroke(pts, 'rgba(255,255,255,0.95)', 2);
    this.drawEnd(l.a, l.hue, 1, 0.8);
    this.drawEnd(l.b, l.hue, 1, 0.8);
  }

  private drawHand(hand: TrackedHand, t: number): void {
    const { ctx } = this;
    const a = hand.stale ? 0.35 : 1;
    ctx.lineCap = 'round';
    ctx.strokeStyle = hand.pinching ? `rgba(255,214,120,${0.75 * a})` : `rgba(120,255,225,${0.55 * a})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const [i, j] of CONNECTIONS) {
      const p = hand.lm[i];
      const q = hand.lm[j];
      if (!p || !q) continue;
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
    hand.lm.forEach((p, i) => {
      const tip = TIPS.has(i);
      ctx.fillStyle = tip ? `rgba(255,255,255,${0.95 * a})` : `rgba(255,255,255,${0.6 * a})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, tip ? 4.2 : 2.4, 0, Math.PI * 2);
      ctx.fill();
    });
    if (hand.pinching) {
      const r = 11 + Math.sin(t * 10) * 1.5;
      ctx.strokeStyle = 'rgba(255,214,120,0.95)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hand.pinchPoint.x, hand.pinchPoint.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}
