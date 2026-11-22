import type { Vec2 } from '../core/math';

export interface PointerHandlers {
  down(p: Vec2): void;
  move(p: Vec2, dtSec: number): void;
  up(p: Vec2): void;
  cancel(): void;
}

/** Mouse / touch / pen input. Lets the instrument work with no camera at all (and on phones). */
export function bindPointer(canvas: HTMLCanvasElement, h: PointerHandlers): () => void {
  let activeId: number | null = null;
  let lastT = performance.now();
  const pos = (e: PointerEvent): Vec2 => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: PointerEvent): void => {
    if (activeId !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    activeId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    h.down(pos(e));
  };
  const onMove = (e: PointerEvent): void => {
    if (activeId !== null && e.pointerId !== activeId) return;
    const now = performance.now();
    const dt = (now - lastT) / 1000;
    lastT = now;
    // coalesced events give smooth, fast sweeps even at low frame rates
    const evs = e.getCoalescedEvents?.() ?? [];
    if (evs.length > 1) {
      const step = dt / evs.length;
      for (const ce of evs) h.move(pos(ce), step);
    } else h.move(pos(e), dt);
  };
  const onUp = (e: PointerEvent): void => {
    if (e.pointerId !== activeId) return;
    activeId = null;
    h.up(pos(e));
  };
  const onCancel = (e: PointerEvent): void => {
    if (e.pointerId !== activeId) return;
    activeId = null;
    h.cancel();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  return () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onCancel);
  };
}
