import { app } from './engine';
import { canvas } from './hud';

// --------------------------------------------------
// SAVE A CLIP
// Films a stretch of the replay (replay.ts) into a video file: every
// frame of the game is copied onto a 1280 x 720 picture with a small
// ALPINE logo, your speed, and the trick or time in it, and the browser's
// MediaRecorder turns that into a video, saved to your downloads. No
// sound, and nothing is sent anywhere.
// --------------------------------------------------

const WIDTH = 1280, HEIGHT = 720;
const TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export interface ClipFrame { speed: number; label: string }     // (km/h; '' = nothing to say)

function videoType(): string {
    return TYPES.find(t => MediaRecorder.isTypeSupported(t)) ?? '';
}

export function clipsSupported(): boolean {
    return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function' && !!videoType();
}

export interface Clip { stop(): void; cancel(): void }

// Starts filming; `frame` says what to write on each picture. `done` gets
// the file's name (null: it didn't work).
export function filmClip(frame: () => ClipFrame, done: (name: string | null) => void): Clip | null {
    if (!clipsSupported()) return null;
    const picture = document.createElement('canvas');
    picture.width = WIDTH;
    picture.height = HEIGHT;
    const ctx = picture.getContext('2d');
    if (!ctx) return null;
    const type = videoType();
    let recorder: MediaRecorder;
    try {
        recorder = new MediaRecorder(picture.captureStream(30), { mimeType: type, videoBitsPerSecond: 8_000_000 });
    } catch {
        return null;
    }
    const parts: Blob[] = [];
    let cancelled = false;
    recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
    recorder.onerror = () => { cancelled = true; app.off('frameend', draw); done(null); };
    recorder.onstop = () => {
        app.off('frameend', draw);
        if (cancelled) return;
        const blob = new Blob(parts, { type: type.split(';')[0] });
        if (!blob.size) { done(null); return; }
        const name = `alpine-clip.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = name;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        done(name);
    };
    // (right after the game has drawn: its picture is only there until then)
    function draw() {
        const scale = Math.max(WIDTH / canvas.width, HEIGHT / canvas.height);
        const w = canvas.width * scale, h = canvas.height * scale;
        ctx!.drawImage(canvas, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
        write(ctx!, frame());
    }
    app.on('frameend', draw);
    recorder.start();
    return {
        stop: () => { if (recorder.state !== 'inactive') recorder.stop(); },
        cancel: () => { cancelled = true; app.off('frameend', draw); if (recorder.state !== 'inactive') recorder.stop(); }
    };
}

function write(ctx: CanvasRenderingContext2D, f: ClipFrame) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 8;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#fff';
    ctx.font = '900 30px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ALPINE', 36, HEIGHT - 36);
    const w = ctx.measureText('ALPINE').width;
    ctx.fillStyle = '#f5bd35';
    ctx.fillText('.', 36 + w, HEIGHT - 36);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'right';
    ctx.font = '900 44px Arial, Helvetica, sans-serif';
    ctx.fillText(`${Math.round(f.speed)}`, WIDTH - 100, HEIGHT - 36);
    ctx.font = '700 18px Arial, Helvetica, sans-serif';
    ctx.fillText('KM/H', WIDTH - 36, HEIGHT - 36);
    if (f.label) {
        ctx.textAlign = 'center';
        ctx.font = '900 38px Arial, Helvetica, sans-serif';
        ctx.fillText(f.label, WIDTH / 2, 84, WIDTH - 120);
    }
    ctx.restore();
}
