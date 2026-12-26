// --------------------------------------------------
// KEYBOARD AND CONTROLLER CONTROLS
// The keyboard, or a game controller (Xbox, PlayStation and the like:
// any pad the browser knows the standard layout of). The controller's
// buttons press the same keys as the keyboard (so every part of the game
// that listens for a key works with it too); its left stick also steers
// by as much as it's pushed: a little for a gentle turn, all the way for
// a hard carve.
// --------------------------------------------------

const keys: Record<string, boolean> = {};

window.addEventListener('keydown', (event) => {
    keys[event.key.toLowerCase()] = true;
    if (!pressingForPad) setPadInUse(false);

    // Stop arrow keys and space from scrolling the page
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(event.key.toLowerCase())) {
        event.preventDefault();
    }
});

window.addEventListener('keyup', (event) => {
    keys[event.key.toLowerCase()] = false;
});

// Forget all held keys (used when the menu opens or closes)
export function clearKeys() {
    for (const key of Object.keys(keys)) {
        keys[key] = false;
    }
}

// Which controls are held down this frame
export interface PlayerInput {
    left: boolean;
    right: boolean;
    accelerate: boolean;
    brake: boolean;
    jump: boolean;
    reset: boolean;
    board: boolean;         // get on the chairlift
    grab: boolean;          // grab the skis in the air
    glide: boolean;         // open (or let go of) the speed-flying wing in the air
    feet: boolean;          // take the skis off (walk) or put them back on
    wingsuit: boolean;      // spread the wingsuit (high in the air) or jump out of the helicopter
    skins: boolean;         // climbing skins on (to walk uphill on the skis) or off
    rocket: boolean;        // light the rocket on your back (B)
    slideLeft: boolean;     // the helicopter sideways (Q, E)
    slideRight: boolean;
    steer: number | null;   // the controller's stick: +1 hard left .. -1 hard right (null: not in use, go by the keys)
}

export function readInput(): PlayerInput {
    // (the stick: pushed far enough it counts as the keys too, for walking,
    // flying the helicopter, flips; forwards and back only when pushed
    // mostly that way, so a hard turn doesn't brake)
    const sx = stick.x, sy = stick.y;
    const upDown = Math.abs(sy) > 0.6 && Math.abs(sy) > Math.abs(sx) * 1.3;
    return {
        left: !!(keys['a'] || keys['arrowleft']) || sx < -STICK_KEY,
        right: !!(keys['d'] || keys['arrowright']) || sx > STICK_KEY,
        accelerate: !!(keys['w'] || keys['arrowup']) || (upDown && sy < 0),
        brake: !!(keys['s'] || keys['arrowdown']) || (upDown && sy > 0),
        steer: stickSteer(),
        jump: !!keys[' '],
        reset: !!keys['r'],
        board: !!keys['e'],
        grab: !!keys['shift'],
        glide: !!keys['g'],
        feet: !!keys['f'],
        wingsuit: !!keys['v'],
        skins: !!keys['k'],
        rocket: !!keys['b'],
        slideLeft: !!keys['q'],
        slideRight: !!keys['e']
    };
}

// ---------- THE CONTROLLER ----------

// Which key each button presses (the standard layout's button numbers)
const PAD_KEYS: Record<number, string> = {
    0: ' ',             // A / cross: jump (hold to load) · climb in the helicopter
    1: 'Enter',         // B / circle: start a race, skip, OK
    2: 'Shift',         // X / square: grab in the air · run · down in the helicopter
    3: 'f',             // Y / triangle: skis off and on
    4: 'q',             // LB: the helicopter sideways
    5: 'e',             // RB: get on a lift, get in, skip · the helicopter sideways
    6: 's',             // LT: brake (in the air: backflip)
    7: 'w',             // RT: tuck, push (in the air: frontflip)
    8: 'm',             // View / Share: the piste map
    9: 'Escape',        // Menu / Options: the menu
    10: 'r',            // pressing the left stick: restart the run
    11: 'c',            // pressing the right stick: the helmet cam (in a replay: the next camera)
    12: 'g',            // d-pad up: the speed-flying wing, the parachute
    13: 'v',            // d-pad down: the wingsuit
    14: 'h',            // d-pad left: your helicopter
    15: 'p'             // d-pad right: photo mode
};
const DEAD_ZONE = 0.14;         // (a resting stick is never quite at 0)
const STICK_KEY = 0.5;          // pushed this far it counts as A / D
const TRIGGER_ON = 0.35;

const stick = { x: 0, y: 0 };
const look = { x: 0, y: 0 };     // the right stick: look around (camera.ts)
const held: Record<number, boolean> = {};
let usingPad = false;
let pressingForPad = false;
const padListeners: ((inUse: boolean) => void)[] = [];

// The right stick (looking around): -1..1 each way, 0 at rest
export function lookStick(): { x: number; y: number } {
    return look;
}

// ---------- THE CONTROLLER IN MENUS ----------
// While a menu is up (menu.ts) the controller moves round it instead:
// the stick or the d-pad moves, A presses, B goes back, LB / RB switch
// tabs. A listener that takes a press (returns true) keeps it from
// pressing its key in the game.
export type PadNav = 'up' | 'down' | 'left' | 'right' | 'select' | 'back' | 'prev' | 'next';
const NAV_BUTTONS: Record<number, PadNav> = { 0: 'select', 1: 'back', 4: 'prev', 5: 'next', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
const NAV_STICK = 0.6;              // the stick pushed this far moves once...
const NAV_REPEAT_FIRST = 0.42;      // ...held, again after this long...
const NAV_REPEAT = 0.14;            // ...and then this often
const navListeners: ((nav: PadNav) => boolean)[] = [];
const taken: Record<number, boolean> = {};
let navStick: PadNav | null = null;
let navWait = 0;
let lastPoll = 0;

export function onPadNav(listener: (nav: PadNav) => boolean) {
    navListeners.push(listener);
}

function nav(n: PadNav): boolean {
    let used = false;
    for (const l of navListeners) if (l(n)) used = true;
    return used;
}

// Is the controller what's being played with (its buttons shown on screen)?
export function padInUse(): boolean {
    return usingPad;
}

// Told when the controller takes over from the keys, or the keys from it
export function onPadChange(listener: (inUse: boolean) => void) {
    padListeners.push(listener);
}

// The stick's steering: none inside the dead zone, then gentle near the
// middle and full at the edge (squared: fine control for small turns)
function stickSteer(): number | null {
    const x = stick.x;
    if (Math.abs(x) < DEAD_ZONE) return Math.abs(stick.y) > DEAD_ZONE ? 0 : null;
    const t = (Math.abs(x) - DEAD_ZONE) / (1 - DEAD_ZONE);
    return -Math.sign(x) * Math.min(1, t * (0.45 + 0.55 * t));
}

function press(key: string, down: boolean) {
    pressingForPad = true;
    window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { key, bubbles: true, cancelable: true }));
    pressingForPad = false;
}

function setPadInUse(on: boolean) {
    if (on === usingPad) return;
    usingPad = on;
    for (const l of padListeners) l(on);
}

// Every frame (even with the menu open): read the controller
function pollPad() {
    requestAnimationFrame(pollPad);
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (const p of pads) if (p && p.connected && p.mapping === 'standard') { pad = p; break; }
    if (!pad) for (const p of pads) if (p && p.connected) { pad = p; break; }
    if (!pad) {
        if (stick.x || stick.y) stick.x = stick.y = 0;
        look.x = look.y = 0;
        for (const b of Object.keys(held)) if (held[+b]) { held[+b] = false; press(PAD_KEYS[+b], false); }
        return;
    }
    const x = pad.axes[0] ?? 0, y = pad.axes[1] ?? 0;
    stick.x = Math.abs(x) < DEAD_ZONE ? 0 : x;
    stick.y = Math.abs(y) < DEAD_ZONE ? 0 : y;
    const lx = pad.axes[2] ?? 0, ly = pad.axes[3] ?? 0;
    look.x = Math.abs(lx) < DEAD_ZONE ? 0 : lx;
    look.y = Math.abs(ly) < DEAD_ZONE ? 0 : ly;
    let active = stick.x !== 0 || stick.y !== 0 || look.x !== 0 || look.y !== 0;
    for (const [b, key] of Object.entries(PAD_KEYS)) {
        const button = pad.buttons[+b];
        if (!button) continue;
        const down = +b === 6 || +b === 7 ? button.value > TRIGGER_ON || (button.pressed && button.value === 0) : button.pressed;
        if (down) active = true;
        if (down !== !!held[+b]) {
            held[+b] = down;
            // (in a menu: a move or a press there, not a key in the game)
            if (down && NAV_BUTTONS[+b] && nav(NAV_BUTTONS[+b])) { taken[+b] = true; continue; }
            if (!down && taken[+b]) { taken[+b] = false; continue; }
            press(key, down);
        }
    }
    // (the stick, in a menu: one move a push, repeating while held)
    const now = performance.now() / 1000, dt = Math.min(0.1, now - lastPoll);
    lastPoll = now;
    const dir: PadNav | null = Math.max(Math.abs(x), Math.abs(y)) < NAV_STICK ? null
        : Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
    if (dir !== navStick) {
        navStick = dir;
        navWait = NAV_REPEAT_FIRST;
        if (dir) nav(dir);
    } else if (dir) {
        navWait -= dt;
        if (navWait <= 0) { navWait = NAV_REPEAT; nav(dir); }
    }
    if (active) setPadInUse(true);
}

window.addEventListener('gamepaddisconnected', () => setPadInUse(false));
requestAnimationFrame(pollPad);
