import * as pc from 'playcanvas';
import { app, cameraEntity } from './engine';
import { surfaceHeight } from './world/ground';
import { player } from './player';
import { isMenuOpen } from './menu';
import { showTrick } from './hud';

// --------------------------------------------------
// PHOTO MODE (P)
// The game stops where it is (the skier frozen mid-turn or mid-air) and
// the camera is yours: fly it about, look round, zoom, hide everything on
// the screen, and save the picture as a PNG.
//   W A S D   fly        SPACE / Q   up / down       SHIFT   faster
//   ← → ↑ ↓ or drag the mouse: look round            wheel   zoom
//   H   hide / show the screen's text                ENTER   save the picture
//   P   back to the game
// The camera stays within reach of the skier (FAR) and above the snow.
// --------------------------------------------------

const FLY = 7;              // m/s
const FLY_FAST = 30;        // ...holding SHIFT
const TURN = 70;            // degrees a second (arrow keys)
const DRAG_TURN = 0.18;     // degrees per pixel (mouse)
const FAR = 400;            // m from the skier at most
const ABOVE_SNOW = 0.4;     // m

let active = false;
let blocked: () => boolean = () => false;
const held = new Set<string>();
const position = new pc.Vec3();
let yaw = 0, pitch = 0, fov = 60;
let screenHidden = false;
let dragging = false;
let lastX = 0, lastY = 0;

const panel = document.createElement('div');
panel.className = 'race-hint';
panel.style.cssText = 'display:none; top:auto; bottom:24px; line-height:1.7; text-align:center; color:#fff; background:rgba(16,22,32,0.72); z-index:20;';
panel.innerHTML = 'PHOTO MODE<br><span style="font-weight:400; font-size:0.85em">'
    + 'W A S D FLY · SPACE / Q UP, DOWN · SHIFT FAST · ARROWS OR DRAG: LOOK · WHEEL: ZOOM<br>'
    + 'H HIDE THE SCREEN · ENTER SAVE THE PICTURE · P BACK TO THE GAME</span>';
document.body.appendChild(panel);
// (the photo book's line: what's in the picture now)
const bookLine = document.createElement('div');
bookLine.className = 'photo-book-line';
panel.prepend(bookLine);

// The photo book (photoBook.ts): `live` says what's in the picture now,
// `snap` judges the picture as it's taken and keeps what it needs of it
interface PhotoJudge { live: () => string; snap: () => ((canvas: HTMLCanvasElement) => void) | null }
let judge: PhotoJudge | null = null;
let liveWait = 0;
export function setPhotoJudge(j: PhotoJudge) {
    judge = j;
}

export function isPhotoMode(): boolean {
    return active;
}

// (something that needs P for itself: the avalanche rescue's probe)
export function setPhotoBlocked(test: () => boolean) {
    blocked = test;
}

function setScreen(hidden: boolean) {
    screenHidden = hidden;
    const hud = document.querySelector<HTMLElement>('#hud');
    // (opacity, not visibility: some of its parts set their own visibility)
    if (hud) hud.style.opacity = hidden ? '0' : '';
    panel.style.display = active && !hidden ? 'block' : 'none';
}

function start() {
    active = true;
    held.clear();
    position.copy(cameraEntity.getPosition());
    const f = cameraEntity.forward;
    // (the camera looks along its -z: yaw 0 looks north, -z)
    yaw = Math.atan2(-f.x, -f.z) * 180 / Math.PI;
    pitch = Math.asin(Math.max(-1, Math.min(1, f.y))) * 180 / Math.PI;
    fov = cameraEntity.camera!.fov;
    liveWait = 0;
    setScreen(false);
}

function stop() {
    active = false;
    held.clear();
    dragging = false;
    setScreen(false);
    panel.style.display = 'none';
}

// The picture: the canvas just after it's drawn (it's cleared after that)
function savePicture() {
    const keep = judge?.snap() ?? null;
    app.once('frameend', () => {
        keep?.(app.graphicsDevice.canvas as HTMLCanvasElement);
        app.graphicsDevice.canvas.toBlob(blob => {
            if (!blob) return;
            const now = new Date();
            const two = (n: number) => String(n).padStart(2, '0');
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `alpine-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.png`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 5000);
        }, 'image/png');
    });
    if (!screenHidden) showTrick('PICTURE SAVED', 1.2);
}

// (caught before the game's own keys: while it's on, H, M, ENTER... are
// photo mode's, not heli-skiing's, the map's or a door's; ESC still opens
// the menu)
window.addEventListener('keydown', event => {
    const k = event.key.toLowerCase();
    if (k === 'p' && !event.repeat && !isMenuOpen()) {
        if (active) { stop(); event.stopImmediatePropagation(); }
        else if (!blocked() && !player.indoors) { start(); event.stopImmediatePropagation(); }
        return;
    }
    if (!active || k === 'escape') return;
    event.stopImmediatePropagation();
    if (k.startsWith('arrow') || k === ' ') event.preventDefault();
    held.add(k);
    if (event.repeat) return;
    if (k === 'h') setScreen(!screenHidden);
    else if (k === 'enter') savePicture();
}, true);
window.addEventListener('keyup', event => held.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => held.clear());

const canvas = app.graphicsDevice.canvas;
canvas.addEventListener('pointerdown', event => {
    if (!active) return;
    dragging = true;
    lastX = event.clientX; lastY = event.clientY;
});
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointermove', event => {
    if (!active || !dragging) return;
    yaw -= (event.clientX - lastX) * DRAG_TURN;
    pitch -= (event.clientY - lastY) * DRAG_TURN;
    lastX = event.clientX; lastY = event.clientY;
});
canvas.addEventListener('wheel', event => {
    if (!active) return;
    event.preventDefault();
    fov = Math.max(12, Math.min(90, fov * Math.exp(event.deltaY * 0.001)));
}, { passive: false });

// Every frame while it's on (the game itself is stopped)
export function updatePhotoMode(dt: number) {
    const key = (k: string) => held.has(k) ? 1 : 0;
    yaw += (key('arrowleft') - key('arrowright')) * TURN * dt;
    pitch += (key('arrowup') - key('arrowdown')) * TURN * 0.7 * dt;
    pitch = Math.max(-88, Math.min(88, pitch));

    const speed = held.has('shift') ? FLY_FAST : FLY;
    const h = yaw * Math.PI / 180;
    const fx = -Math.sin(h), fz = -Math.cos(h);         // ahead (level)
    const rx = Math.cos(h), rz = -Math.sin(h);          // to the right
    const ahead = key('w') - key('s'), side = key('d') - key('a'), up = key(' ') - key('q');
    position.x += (fx * ahead + rx * side) * speed * dt;
    position.z += (fz * ahead + rz * side) * speed * dt;
    position.y += up * speed * dt;

    // within reach of the skier, above the snow
    const dx = position.x - player.x, dz = position.z - player.z;
    const out = Math.hypot(dx, dz);
    if (out > FAR) { position.x = player.x + dx / out * FAR; position.z = player.z + dz / out * FAR; }
    position.y = Math.max(surfaceHeight(position.x, position.z) + ABOVE_SNOW, Math.min(player.y + FAR, position.y));

    cameraEntity.setPosition(position);
    cameraEntity.setEulerAngles(pitch, yaw, 0);
    cameraEntity.camera!.fov = fov;

    liveWait -= dt;
    if (judge && liveWait <= 0) {
        liveWait = 0.25;
        bookLine.innerHTML = judge.live();
    }
}
