import * as pc from 'playcanvas';
import { app } from './engine';
import { cameraFrame } from './postEffects';
import { settings, type GraphicsQuality } from './settings';

// --------------------------------------------------
// GRAPHICS QUALITY
// Measured on a MacBook Air M4 at 1280 x 800 (Dec 2026): the graphics chip
// sets the pace, not the game's own work. What costs most:
//   - the soft shadows in corners and under things (ambient occlusion,
//     "SSAO"): it draws the whole scene a second time, ~27 -> 33 fps off
//   - the number of pixels: a quarter of them, 27 -> 39 fps
// (bloom and the sun's shadows cost almost nothing). So the steps are:
//   0  HIGH       everything
//   1  BALANCED   no ambient occlusion
//   2             ...and 85 % of the pixels across (72 % of them)
//   3  FAST       ...and 70 % across (half of them)
// AUTO (the default) starts at the top and watches the frame rate: too
// slow for a few seconds, a step down; plenty to spare for a while, a step
// back up (and if that was too much, it stays down for longer). Far too slow:
// two steps at once. In the menus too: the mountains are drawn behind them.
// --------------------------------------------------

interface Level { ssao: boolean; scale: number }
const LEVELS: Level[] = [
    { ssao: true, scale: 1 },
    { ssao: false, scale: 1 },
    { ssao: false, scale: 0.85 },
    { ssao: false, scale: 0.7 }
];
const FIXED: Record<Exclude<GraphicsQuality, 'auto'>, number> = { high: 0, balanced: 1, fast: 3 };

const WINDOW = 2.5;             // seconds of frames judged together
const TOO_SLOW = 45;            // fps: below this, a step down...
const TOO_SLOW_MENU = 50;       // ...in the menus already below this (nothing to see there but a smooth picture)
const SMOOTH = 57;              // fps: at least this (the screen's 60), room to try a step up
const CRAWLING = 20;            // fps: below this, two steps down
const HITCH = 0.25;             // seconds: a frame this long is a hitch (loading, the tab in the background)...
const HITCHES = 3;              // ...unless this many come in a row: then it really is that slow
const UP_AFTER = 20;            // seconds of smooth frames before trying
const BACK_OFF = 90;            // seconds a step up that failed isn't tried again (doubles each time)

let level = -1;                 // what's shown (-1: nothing applied yet)
let autoLevel = 0;
let baseRatio = 0;              // the device's own pixel ratio, at full quality
let frames = 0, time = 0;
let smoothFor = 0;
let warmUp = 6;                 // (the first seconds: things still loading)
let triedUpAt = -Infinity;      // when the last step up was made
let blockedUntil = 0;           // ...and, if it failed, until when it isn't tried again
let backOff = BACK_OFF;
let clock = 0;
let lastAt = 0;                 // when the last frame was
let longOnes = 0;               // long frames in a row

function apply(next: number) {
    if (next === level) return;
    const was = level >= 0 ? LEVELS[level] : null;
    const want = LEVELS[next];
    level = next;
    const frame = cameraFrame;
    if (frame && was?.ssao !== want.ssao) {
        frame.ssao.type = want.ssao ? pc.SSAOTYPE_LIGHTING : pc.SSAOTYPE_NONE;
        frame.update();
    }
    const device = app.graphicsDevice;
    if (!baseRatio) baseRatio = device.maxPixelRatio || 1;
    if (was?.scale !== want.scale) {
        device.maxPixelRatio = baseRatio * want.scale;
        app.resizeCanvas();
    }
}

// The setting chosen in the menu (or loaded): applied at once
export function applyGraphics() {
    const choice = settings.graphics;
    if (choice === 'auto') apply(autoLevel);
    else apply(FIXED[choice]);
}

// Which step AUTO is on now (for the menu: "AUTO · BALANCED")
export function graphicsLevelName(): string {
    return ['HIGH', 'BALANCED', 'LIGHTER', 'FAST'][Math.max(0, level)];
}

// Every frame, while you play and in the menus
export function updateGraphics(inMenu: boolean) {
    // (timed here: the game's own frame time never says more than 0.1 s)
    const now = performance.now() / 1000;
    const dt = lastAt ? now - lastAt : 0;
    lastAt = now;
    clock += dt;
    if (settings.graphics !== 'auto') return;
    longOnes = dt > HITCH ? longOnes + 1 : 0;
    if (longOnes > 0 && longOnes < HITCHES) return;     // (not counted; the frames around it still are)
    if (warmUp > 0) { warmUp -= dt; return; }
    frames++;
    time += dt;
    if (time < WINDOW) return;
    const fps = frames / time;
    frames = 0;
    time = 0;
    if (fps < (inMenu ? TOO_SLOW_MENU : TOO_SLOW) && autoLevel < LEVELS.length - 1) {
        // (straight after a step up: that was too much, so wait longer next time)
        if (clock - triedUpAt < WINDOW * 3) {
            blockedUntil = clock + backOff;
            backOff *= 2;
        }
        autoLevel = Math.min(LEVELS.length - 1, autoLevel + (fps < CRAWLING ? 2 : 1));
        smoothFor = 0;
        apply(autoLevel);
        return;
    }
    smoothFor = fps >= SMOOTH ? smoothFor + WINDOW : 0;
    if (smoothFor >= UP_AFTER && autoLevel > 0 && clock >= blockedUntil) {
        autoLevel--;
        smoothFor = 0;
        triedUpAt = clock;
        apply(autoLevel);
    }
}
