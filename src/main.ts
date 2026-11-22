import './styles.css';
import { CameraError, createApp, type Mode } from './app';

const app = createApp();
const startEl = document.getElementById('start') as HTMLElement;
const msgEl = document.getElementById('start-msg') as HTMLElement;
const camBtn = document.getElementById('go-camera') as HTMLButtonElement;
const ptrBtn = document.getElementById('go-pointer') as HTMLButtonElement;

function say(text: string, kind: 'error' | 'info' = 'info'): void {
  msgEl.textContent = text;
  msgEl.className = kind === 'error' ? 'msg' : 'msg info';
  msgEl.hidden = false;
}

async function begin(mode: Mode): Promise<void> {
  camBtn.disabled = ptrBtn.disabled = true;
  try {
    await app.start(mode, (m) => say(m));
    startEl.hidden = true;
  } catch (e) {
    console.error(e);
    camBtn.disabled = ptrBtn.disabled = false;
    if (mode === 'camera') {
      const kind = e instanceof CameraError ? e.kind : 'other';
      const why: Record<string, string> = {
        denied: 'Camera permission was denied. Allow it in your browser’s address bar and try again, or use mouse / touch.',
        notfound: 'No camera was found. You can still play with mouse / touch.',
        insecure: 'Camera access needs HTTPS. Serve the page over https:// (or localhost).',
        unsupported: 'This browser can’t access a camera. You can still play with mouse / touch.',
        other: `Couldn’t start hand tracking (${(e as Error).message}). You can still play with mouse / touch.`,
      };
      say(why[kind] ?? why.other ?? 'Something went wrong.', 'error');
    } else {
      say(`Couldn’t start audio: ${(e as Error).message}`, 'error');
    }
  }
}

camBtn.addEventListener('click', () => void begin('camera'));
ptrBtn.addEventListener('click', () => void begin('pointer'));

// Handy for e2e / recruiters: ?autostart=pointer skips the overlay.
const auto = new URLSearchParams(location.search).get('autostart');
if (auto === 'pointer') void begin('pointer');
