export type CameraErrorKind = 'denied' | 'notfound' | 'insecure' | 'unsupported' | 'other';

export class CameraError extends Error {
  constructor(readonly kind: CameraErrorKind, message: string) {
    super(message);
  }
}

export async function startCamera(video: HTMLVideoElement): Promise<void> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraError(
      window.isSecureContext ? 'unsupported' : 'insecure',
      window.isSecureContext ? 'This browser cannot access a camera.' : 'Camera access requires HTTPS.',
    );
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 60 } },
    });
    video.srcObject = stream;
    video.playsInline = true;
    video.muted = true;
    await video.play();
    if (video.readyState < 2) await new Promise<void>((r) => video.addEventListener('loadeddata', () => r(), { once: true }));
  } catch (e) {
    const name = (e as DOMException).name;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new CameraError('denied', 'Camera permission was denied.');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new CameraError('notfound', 'No camera was found.');
    throw new CameraError('other', (e as Error).message || 'Could not start the camera.');
  }
}

export function stopCamera(video: HTMLVideoElement): void {
  const s = video.srcObject as MediaStream | null;
  s?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}
