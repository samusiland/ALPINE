// --------------------------------------------------
// HUD (heads-up display)
// The HTML text drawn on top of the 3D game:
// logo, speedometer, controls, trick name and score.
// --------------------------------------------------

import { padInUse, onPadChange } from './input';
// (the keys named in messages become the controller's buttons)
import './padText';
import { firstSteps, newAtStep, type FirstSteps } from './firstSteps';

const appElement = document.querySelector<HTMLDivElement>('#app');

if (!appElement) {
    throw new Error('Could not find the app element.');
}

appElement.innerHTML = `
    <canvas id="gameCanvas"></canvas>
    <div id="hud">
        <div class="screen-fade" id="fade"></div>
        <div class="logo">ALPINE<span>.</span></div>
        <div class="speed-panel">
            <div class="gauges">
                <div class="clock-gauge" id="clockGauge">
                    <div class="altitude-number" id="clock">9:00</div>
                    <div class="speed-unit">TIME</div>
                </div>
                <div class="altitude-gauge">
                    <div class="altitude-number"><span class="altitude-trend" id="altitudeTrend"></span><span id="altitude">0</span></div>
                    <div class="speed-unit">M ALTITUDE</div>
                </div>
                <div class="speed-gauge" id="speedGauge">
                    <div class="speed-number" id="speed">0</div>
                    <div class="speed-unit">KM/H</div>
                </div>
            </div>
            <div class="piste-name" id="pisteName"></div>
            <div class="snow-state" id="snowState"></div>
        </div>
        <!-- the top middle: a race clock or job (in the slot), the score and
             messages, stacked in one column so they never print over each other -->
        <div class="top-centre">
            <div class="top-slot" id="topSlot"></div>
            <div class="score-display" id="score"></div>
            <div class="trick-display" id="trick"></div>
        </div>
        <div class="hint-display" id="hint"></div>
        <div class="instructions" id="controls"></div>
        <div class="status">MOUNTAIN RUN &nbsp; • &nbsp; PROTOTYPE 01</div>
    </div>
`;

// The canvas the 3D game is drawn into
export const canvas = document.querySelector<HTMLCanvasElement>('#gameCanvas')!;

const speedDisplay = document.querySelector<HTMLDivElement>('#speed')!;
const speedGauge = document.querySelector<HTMLDivElement>('#speedGauge')!;
const clockGauge = document.querySelector<HTMLDivElement>('#clockGauge')!;
const clockDisplay = document.querySelector<HTMLDivElement>('#clock')!;
const altitudeDisplay = document.querySelector<HTMLSpanElement>('#altitude')!;
const altitudeTrend = document.querySelector<HTMLSpanElement>('#altitudeTrend')!;
const pisteNameDisplay = document.querySelector<HTMLDivElement>('#pisteName')!;
const fadeLayer = document.querySelector<HTMLDivElement>('#fade')!;
const trickDisplay = document.querySelector<HTMLDivElement>('#trick')!;
const scoreDisplay = document.querySelector<HTMLDivElement>('#score')!;

// speed is in metres per second; the display shows km/h
// (hidden while riding the lift: the chair's speed isn't skiing speed)
export function showSpeed(speed: number, visible = true) {
    speedGauge.style.visibility = visible ? 'visible' : 'hidden';
    speedDisplay.textContent = Math.round(speed * 3.6).toString();
}

// Altitude in metres above sea level, like a ski watch: shown everywhere
// (it's fun to watch it climb on a lift), with a small arrow while you
// are clearly going up or down.
let smoothedClimb = 0;          // metres per second, smoothed
let lastAltitude: number | null = null;
let shownAltitude = '';
let shownTrend = '';
export function showAltitude(metres: number, dt: number) {
    if (lastAltitude !== null && dt > 0) {
        const climb = (metres - lastAltitude) / dt;
        // A teleport (restart, map click) is not a climb: ignore big jumps
        if (Math.abs(climb) < 200) smoothedClimb += (climb - smoothedClimb) * Math.min(1, dt * 2);
    }
    lastAltitude = metres;

    const text = Math.round(metres).toLocaleString('en-US');
    if (text !== shownAltitude) altitudeDisplay.textContent = shownAltitude = text;
    const trend = smoothedClimb > 0.4 ? '▲' : smoothedClimb < -0.4 ? '▼' : '';
    if (trend !== shownTrend) altitudeTrend.textContent = shownTrend = trend;
}

// The time of day (in the resort: resort/daylight.ts)
let shownClock = '';
export function showClock(text: string) {
    if (text === shownClock) return;
    shownClock = text;
    clockDisplay.textContent = text;
    clockGauge.style.display = text ? 'block' : 'none';
}

// Which piste the skier is on: a coloured dot and the name,
// or OFF-PISTE (null) in the powder between the runs
const PISTE_DOT_COLORS = { green: '#2aa84a', blue: '#2f6fe8', red: '#e0352a', black: '#111', park: '#f28a1e', route: '#f2b21e', sled: '#8a3fb0' };
let shownPiste = '';
// (in the village: the street's name instead)
export function showPiste(piste: { name: string; difficulty: keyof typeof PISTE_DOT_COLORS } | null, street = '') {
    const key = piste ? piste.name : street ? 'STREET ' + street : 'OFF';
    if (key === shownPiste) return;
    shownPiste = key;
    pisteNameDisplay.textContent = '';
    if (piste) {
        const dot = document.createElement('span');
        dot.className = 'piste-dot';
        dot.style.background = PISTE_DOT_COLORS[piste.difficulty];
        pisteNameDisplay.append(dot, piste.name.toUpperCase());
    } else {
        pisteNameDisplay.textContent = street ? street.toUpperCase() : 'OFF-PISTE';
    }
}

// The snow under your skis today (snowConditions.ts): '' hides it
const snowStateDisplay = document.querySelector<HTMLDivElement>('#snowState')!;
let shownSnow = '';
export function showSnow(text: string) {
    if (text === shownSnow) return;
    shownSnow = text;
    snowStateDisplay.textContent = text;
}

// Darkens the whole screen: 0 = normal, 1 = fully black
export function setFade(amount: number) {
    const opacity = Math.max(0, Math.min(1, amount)).toFixed(3);
    if (fadeLayer.style.opacity !== opacity) fadeLayer.style.opacity = opacity;
}

let trickClearTimer: number | undefined;

// Shows a message in the middle of the screen, which disappears after a few seconds
export function showTrick(text: string, seconds: number = 2.5) {
    trickDisplay.textContent = text;

    window.clearTimeout(trickClearTimer);
    trickClearTimer = window.setTimeout(() => {
        trickDisplay.textContent = '';
    }, seconds * 1000);
}

// Is a message up in the middle of the screen? (others wait for it: rivalStory.ts)
export function bannerShowing(): boolean {
    return !!trickDisplay.textContent;
}

const hintDisplay = document.querySelector<HTMLDivElement>('#hint')!;

// A message that stays on screen while it applies (empty text hides it)
export function showHint(text: string) {
    if (hintDisplay.textContent !== text) hintDisplay.textContent = text;
}

export function showScore(runScore: number, bestScore: number) {
    scoreDisplay.textContent = runScore > 0 || bestScore > 0
        ? `SCORE ${runScore}   ·   BEST ${bestScore}`
        : '';
}

// --------------------------------------------------
// CONTROLS (bottom left)
// Only the keys that do something right now: skiing keys while you ski,
// the ride's own keys while a lift, carpet or train carries you.
// --------------------------------------------------

export type RideKind = 'chair' | 'bubble' | 'cabin' | 'tow' | 'carpet' | 'train' | 'lift' | 'taxi' | 'heli' | 'pilot' | 'rental' | 'rescue';

type Control = [key: string, what: string];

const TOUR_CONTROLS: Control[] = [
    ['W / S', 'WALK UPHILL ON YOUR SKINS / STEP BACK'],
    ['A D / ← →', 'TURN (ZIG-ZAG UP STEEP SLOPES)'],
    ['SHIFT', 'HOLD TO PUSH HARDER'],
    ['K', 'SKINS OFF (TO SKI DOWN)'],
    ['F', 'TAKE YOUR SKIS OFF']
];

const SLED_CONTROLS: Control[] = [
    ['A D / ← →', 'STEER (LEAN, DRAG A HEEL)'],
    ['S / ↓', 'BRAKE (BOTH HEELS IN THE SNOW)'],
    ['W / ↑', 'PUSH ALONG WITH YOUR HANDS (SLOW)'],
    ['E', 'GET OFF (WHEN STOPPED)']
];

const CLIMB_CONTROLS: Control[] = [
    ['W', 'CLIMB (FOLLOW YOUR GUIDE)'],
    ['SHIFT', 'HOLD TO CLIMB FASTER'],
    ['ENTER', 'SKIP AHEAD (NEXT LANDMARK)'],
    ['A D', 'LOOK AROUND'],
    ['X', 'TURN BACK']
];

const ALWAYS: Control[] = [
    ['M', 'PISTE MAP'],
    ['J', 'JOBS'],
    ['H', 'YOUR HELICOPTER'],
    ['P', 'PHOTO MODE'],
    ['L', 'REPLAY (THE LAST 40 SECONDS)'],
    ['C', 'HELMET CAM · DRAG: LOOK AROUND'],
    ['R', 'RESTART RUN'],
    ['ESC', 'MENU']
];

const SKI_CONTROLS: Control[] = [
    ['W / ↑', 'TUCK / PUSH'],
    ['S / ↓', 'BRAKE (+ TURN = HOCKEY STOP)'],
    ['A D / ← →', 'TURN'],
    ['SPACE', 'HOLD TO LOAD, RELEASE TO JUMP'],
    ['IN THE AIR:', 'A D SPIN · W FRONTFLIP · S BACKFLIP · SHIFT GRAB'],
    ['G', 'OPEN THE SPEED-FLYING WING (IN THE AIR)'],
    ['V', 'SPREAD THE WINGSUIT (HIGH IN THE AIR, OFF A CLIFF)'],
    ['F', 'TAKE YOUR SKIS OFF AND WALK (WHEN STOPPED)'],
    ['K', 'SKINS ON: SKI TOURING, WALK UPHILL (WHEN STOPPED)'],
    ['E', 'GET ON A LIFT (AT ITS BOTTOM STATION)']
];

const FLY_CONTROLS: Control[] = [
    ['A D / ← →', 'TURN (PULLS ONE BRAKE, BANKS THE WING)'],
    ['W / ↑', 'SPEED BAR: FASTER, SINKS MORE'],
    ['S / ↓', 'BRAKES: SLOWER · FLARE JUST BEFORE LANDING'],
    ['G', 'LET GO OF THE WING']
];

const SUIT_CONTROLS: Control[] = [
    ['A D / ← →', 'BANK AND TURN'],
    ['W / ↑', 'DIVE: STEEPER AND FASTER'],
    ['S / ↓', 'FLARE: PULL UP (COSTS SPEED)'],
    ['G', 'OPEN THE PARACHUTE (YOU CAN\'T LAND WITHOUT IT!)']
];

const WALK_CONTROLS: Control[] = [
    ['W / S', 'WALK FORWARDS / BACK'],
    ['A D / ← →', 'TURN'],
    ['SHIFT', 'HOLD TO RUN'],
    ['F', 'PUT YOUR SKIS ON'],
    ['E', 'TAKE A GONDOLA OR TRAIN (WALK IN)'],
    ['T', 'CALL A TAXI (IN THE VILLAGE)']
];

const SPEED_UP: Control = ['W', 'HOLD TO SPEED UP THE RIDE'];
const SKIP: Control = ['E', 'SKIP TO THE TOP'];

const RIDE_CONTROLS: Record<RideKind, Control[]> = {
    chair: [SPEED_UP, SKIP],
    bubble: [SPEED_UP, ['S', 'CLOSE / OPEN THE BUBBLE'], SKIP],
    cabin: [SPEED_UP, SKIP],
    tow: [SPEED_UP, SKIP],
    carpet: [SPEED_UP],
    train: [SPEED_UP, ['E', 'SKIP TO THE NEXT STOP · GET OFF AT A STATION']],
    lift: [SPEED_UP, SKIP],
    taxi: [['W', 'HOLD TO HURRY'], ['E', 'SKIP TO THE END OF THE RIDE']],
    heli: [['W', 'HOLD TO FLY FASTER'], ['E', 'SKIP TO THE LANDING'], ['G', 'FLY IT YOURSELF']],
    pilot: [
        ['W / S', 'FLY FORWARDS / SLOW DOWN, BACK'],
        ['A D / ← →', 'TURN'],
        ['Q / E', 'SLIDE LEFT / RIGHT (IN THE AIR)'],
        ['SPACE', 'CLIMB (AND LIFT OFF)'],
        ['SHIFT', 'GO DOWN (AND LAND)'],
        ['E', 'GET OUT (LANDED ON LEVEL SNOW)'],
        ['G', 'AUTOPILOT TO THE PIN']
    ],
    rescue: [
        ['W / S', 'FLY FORWARDS / SLOW DOWN, BACK'],
        ['A D / ← →', 'TURN'],
        ['Q / E', 'SLIDE LEFT / RIGHT'],
        ['SPACE', 'CLIMB'],
        ['SHIFT', 'GO DOWN (AND LAND)'],
        ['', 'LET GO: IT HOLDS A HOVER'],
        ['G', 'AUTOPILOT (TO THE PATIENT, TO THE BASE)'],
        ['H', 'CALL OFF THE RESCUE']
    ],
    rental: [
        ['W / S', 'FLY FORWARDS / SLOW DOWN, BACK'],
        ['A D / ← →', 'TURN'],
        ['Q / E', 'SLIDE LEFT / RIGHT (IN THE AIR)'],
        ['SPACE', 'CLIMB (AND LIFT OFF)'],
        ['SHIFT', 'GO DOWN (AND LAND)'],
        ['E', 'GET OUT (LANDED ON LEVEL SNOW)'],
        ['G', 'AUTOPILOT TO YOUR PIN (M: PIN A SPOT), OR HOME'],
        ['V', 'JUMP OUT IN THE WINGSUIT (HIGH UP)']
    ]
};

const RIDE_NAMES: Record<RideKind, string> = {
    chair: 'ON THE CHAIRLIFT', bubble: 'ON THE CHAIRLIFT', cabin: 'IN THE CABIN',
    tow: 'ON THE DRAG LIFT', carpet: 'ON THE MAGIC CARPET', train: 'ON THE TRAIN', lift: 'ON THE LIFT',
    taxi: 'IN A TAXI',
    heli: 'IN THE HELICOPTER',
    pilot: 'FLYING THE HELICOPTER',
    rental: 'YOUR HELICOPTER',
    rescue: 'RESCUE FLIGHT'
};

const controlsDisplay = document.querySelector<HTMLDivElement>('#controls')!;
let rideKind: RideKind = 'lift';
// A new player sees only what gets them going (firstSteps.ts), and the
// rest as they ski more
const FIRST_CONTROLS: Control[] = [
    ['W / ↑', 'TUCK / PUSH'],
    ['S / ↓', 'BRAKE'],
    ['A D / ← →', 'TURN'],
    ['SPACE', 'HOLD, THEN LET GO: JUMP'],
    ['ESC', 'MENU · ALL THE CONTROLS']
];
const GETTING_GOING: Control[] = [
    ['W / ↑', 'TUCK / PUSH'],
    ['S / ↓', 'BRAKE (+ TURN = HOCKEY STOP)'],
    ['A D / ← →', 'TURN'],
    ['SPACE', 'HOLD TO LOAD, RELEASE TO JUMP'],
    ['E', 'GET ON A LIFT (AT ITS BOTTOM STATION)'],
    ['M', 'PISTE MAP'],
    ['R', 'RESTART RUN'],
    ['ESC', 'MENU · ALL THE CONTROLS']
];
let shownStep: FirstSteps | -1 = -1;

let rideTitle = '';
let shownControls = '';

// A lift, carpet or train says what it is when you get on
// (the name is shown above its keys, e.g. the lift's real name)
// The ride you're on (its name), for the career's discoveries
export function rideName(): string {
    // (a taxi isn't a lift to discover)
    return rideKind === 'taxi' || rideKind === 'heli' || rideKind === 'pilot' || rideKind === 'rental' || rideKind === 'rescue' ? '' : rideTitle;
}

export function setRideControls(kind: RideKind, name = '') {
    rideKind = kind;
    rideTitle = name ? name.toUpperCase() : RIDE_NAMES[kind];
}

// Every frame: skiing, flying under the wing, or carried by a ride?
export function showControls(mode: 'ski' | 'fly' | 'suit' | 'walk' | 'ride' | 'climb' | 'tour' | 'sled') {
    const pad = padInUse();
    const step = firstSteps();
    // (a step further: say what's new, and show the keys again; not when
    // the game starts, where you are already wherever you are)
    if (step !== shownStep) {
        if (shownStep !== -1 && step > shownStep) showTrick(newAtStep(step), 6);
        shownStep = step;
    }
    const key = (mode === 'ride' ? `ride ${rideKind} ${rideTitle}` : mode) + (pad ? ' pad' : '') + ` ${step}`;
    if (key === shownControls) return;
    const sameMode = shownControls.replace(/ pad| \d$/g, '') === key.replace(/ pad| \d$/g, '') && shownControls.slice(-1) === key.slice(-1);
    shownControls = key;
    // (something new to do: the keys come back for a while)
    if (!sameMode) controlsShownFor = 0;
    const list = mode === 'ride' ? [...RIDE_CONTROLS[rideKind], ...ALWAYS]
        : mode === 'fly' ? [...FLY_CONTROLS, ...ALWAYS]
        : mode === 'suit' ? [...SUIT_CONTROLS, ...ALWAYS]
        : mode === 'walk' ? [...WALK_CONTROLS, ...ALWAYS]
        : mode === 'climb' ? CLIMB_CONTROLS
        : mode === 'tour' ? [...TOUR_CONTROLS, ...ALWAYS]
        : mode === 'sled' ? [...SLED_CONTROLS, ...ALWAYS]
        : step === 0 ? FIRST_CONTROLS
        : step === 1 ? GETTING_GOING
        : [...SKI_CONTROLS, ...ALWAYS];
    const title = mode === 'ride' ? `<div class="controls-title">${rideTitle || RIDE_NAMES[rideKind]}</div>`
        : mode === 'fly' ? '<div class="controls-title">SPEED FLYING</div>'
        : mode === 'suit' ? '<div class="controls-title">WINGSUIT</div>'
        : mode === 'walk' ? '<div class="controls-title">ON FOOT</div>'
        : mode === 'climb' ? '<div class="controls-title">THE HÖRNLI RIDGE</div>'
        : mode === 'tour' ? '<div class="controls-title">SKI TOURING</div>'
        : mode === 'sled' ? '<div class="controls-title">ON THE SLED</div>' : '';
    controlsDisplay.innerHTML = title + list.map(([k, what]) => pad ? padControl(k, what) : [k, what])
        .map(([k, what]) => `${k} &nbsp; ${what}`).join('<br>');
    // a short fade so the change is noticed, not a jump
    controlsDisplay.classList.remove('controls-change');
    void controlsDisplay.offsetWidth;
    controlsDisplay.classList.add('controls-change');
}

// ---------- THE CONTROLS, WITH A CONTROLLER ----------
// Playing with a controller, the list shows its buttons (input.ts says
// which button presses which key). Keys with no button stay as they are.
const PAD_LABELS: Record<string, string> = {
    'W / ↑': 'RT', 'S / ↓': 'LT', 'W': 'RT', 'S': 'LT',
    'W / S': 'LEFT STICK ↑ ↓', 'A D / ← →': 'LEFT STICK', 'A D': 'LEFT STICK',
    'SPACE': 'A', 'SHIFT': 'X', 'E': 'RB', 'Q / E': 'LB / RB', 'F': 'Y',
    'G': 'D-PAD ↑', 'V': 'D-PAD ↓', 'H': 'D-PAD ←', 'P': 'D-PAD →',
    'M': 'VIEW', 'ESC': 'MENU', 'R': 'L3', 'C': 'R3', 'ENTER': 'B'
};

function padControl(key: string, what: string): [string, string] {
    if (key === 'C') return ['R3', 'HELMET CAM · RIGHT STICK: LOOK AROUND'];
    if (key === 'IN THE AIR:') return [key, 'STICK SPIN · RT FRONTFLIP · LT BACKFLIP · X GRAB'];
    return [PAD_LABELS[key] ?? key, what];
}

// ---------- THE CONTROLS FADE AWAY WHILE YOU SKI ----------
// Shown when there's something new to do (skis on, on a lift, in the
// air under a wing...), they fade out once you're under way, and come
// back whenever you stop for a moment
const CONTROLS_SHOW = 8;            // seconds on screen once you're moving
const CONTROLS_BACK = 1.2;          // stopped this long: they come back
let controlsShownFor = 0;
let stillFor = 0;
let controlsHidden = false;

export function updateControlsFade(dt: number, moving: boolean) {
    controlsShownFor += dt;
    const wasStill = stillFor >= CONTROLS_BACK;
    stillFor = moving ? 0 : stillFor + dt;
    const still = stillFor >= CONTROLS_BACK;
    // (going again after a stop: a few more seconds of them)
    if (wasStill && !still) controlsShownFor = Math.min(controlsShownFor, CONTROLS_SHOW - 4);
    const hide = !still && controlsShownFor > CONTROLS_SHOW;
    if (hide !== controlsHidden) {
        controlsHidden = hide;
        controlsDisplay.classList.toggle('controls-hidden', hide);
    }
}

// A controller takes over (or the keys again): the list changes, and is shown
onPadChange(() => { controlsShownFor = 0; });
window.addEventListener('gamepadconnected', () => showTrick('CONTROLLER CONNECTED · THE LEFT STICK STEERS', 3));
