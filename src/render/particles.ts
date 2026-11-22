import { CONFIG } from '../config';

/** Structure-of-arrays particle pool: zero allocation per spark. */
export class Particles {
  private readonly n = CONFIG.particles;
  private readonly x = new Float32Array(this.n);
  private readonly y = new Float32Array(this.n);
  private readonly vx = new Float32Array(this.n);
  private readonly vy = new Float32Array(this.n);
  private readonly life = new Float32Array(this.n);
  private readonly max = new Float32Array(this.n);
  private readonly hue = new Float32Array(this.n);
  private cursor = 0;
  reduceMotion = false;

  burst(px: number, py: number, nx: number, ny: number, hue: number, count: number, speed: number): void {
    const c = this.reduceMotion ? Math.ceil(count / 3) : count;
    for (let i = 0; i < c; i++) {
      const k = this.cursor;
      this.cursor = (this.cursor + 1) % this.n;
      // mostly perpendicular to the string, with some spread along it
      const side = Math.random() < 0.5 ? -1 : 1;
      const spread = (Math.random() - 0.5) * 1.4;
      const s = speed * (0.35 + Math.random() * 0.9);
      this.x[k] = px;
      this.y[k] = py;
      this.vx[k] = (nx * side + -ny * spread) * s;
      this.vy[k] = (ny * side + nx * spread) * s;
      this.max[k] = this.life[k] = 0.45 + Math.random() * 0.7;
      this.hue[k] = hue + (Math.random() - 0.5) * 40;
    }
  }

  update(dt: number): void {
    const drag = Math.exp(-2.2 * dt);
    for (let i = 0; i < this.n; i++) {
      if ((this.life[i] as number) <= 0) continue;
      this.life[i] = (this.life[i] as number) - dt;
      this.vx[i] = (this.vx[i] as number) * drag;
      this.vy[i] = (this.vy[i] as number) * drag + 40 * dt; // slight gravity
      this.x[i] = (this.x[i] as number) + (this.vx[i] as number) * dt;
      this.y[i] = (this.y[i] as number) + (this.vy[i] as number) * dt;
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    ctx.lineCap = 'round';
    for (let i = 0; i < this.n; i++) {
      const l = this.life[i] as number;
      if (l <= 0) continue;
      const a = Math.min(1, (l / (this.max[i] as number)) * 1.4);
      const x = this.x[i] as number;
      const y = this.y[i] as number;
      ctx.strokeStyle = `hsla(${this.hue[i]}, 90%, 82%, ${a})`;
      ctx.lineWidth = 1 + a * 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - (this.vx[i] as number) * 0.025, y - (this.vy[i] as number) * 0.025);
      ctx.stroke();
    }
  }
}
