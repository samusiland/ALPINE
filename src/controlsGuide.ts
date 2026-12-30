// --------------------------------------------------
// THE CONTROLS (the menu's CONTROLS tab)
// A drawn keyboard with the keys the game uses coloured by what they're
// for, and a drawn controller with every button labelled. The menu shows
// the one you're playing with (input.ts says which), and either on request.
// --------------------------------------------------

import { FEATURES, isOpen, type Feature } from './unlocks';

type Group = 'ski' | 'mountain' | 'game';

// What each key does (keys not listed are drawn plain)
const KEYS: Record<string, { group: Group; what: string }> = {
    W: { group: 'ski', what: 'Tuck, push · in the air: frontflip' },
    S: { group: 'ski', what: 'Brake (+ turn: hockey stop) · in the air: backflip' },
    A: { group: 'ski', what: 'Turn left · in the air: spin' },
    D: { group: 'ski', what: 'Turn right · in the air: spin' },
    SPACE: { group: 'ski', what: 'Hold to load, let go to jump' },
    SHIFT: { group: 'ski', what: 'Grab in the air · run on foot' },
    E: { group: 'mountain', what: 'Get on a lift, get in · skip a ride' },
    Q: { group: 'mountain', what: 'Helicopter: slide left (E: right)' },
    F: { group: 'mountain', what: 'Skis off and on' },
    G: { group: 'mountain', what: 'Speed-flying wing, parachute · heli autopilot' },
    V: { group: 'mountain', what: 'Wingsuit (high up, off a cliff)' },
    K: { group: 'mountain', what: 'Climbing skins (ski touring)' },
    T: { group: 'mountain', what: 'Call a taxi (in the village)' },
    H: { group: 'mountain', what: 'Your helicopter' },
    ENTER: { group: 'game', what: 'Start a race · skip · again' },
    1: { group: 'game', what: 'Race the field (at a race start)' },
    2: { group: 'game', what: '1v1 duel (at a race start)' },
    3: { group: 'game', what: 'Grudge match (at a rival\'s race)' },
    X: { group: 'game', what: 'Quit a race · done' },
    R: { group: 'game', what: 'Restart the run' },
    C: { group: 'game', what: 'Helmet cam' },
    M: { group: 'game', what: 'Piste map · right-click there: pin a spot, or remove your pin' },
    J: { group: 'game', what: 'Jobs' },
    P: { group: 'game', what: 'Photo mode' },
    L: { group: 'game', what: 'Replay (the last 40 seconds)' },
    ESC: { group: 'game', what: 'Menu' }
};

// (not open yet: which level it comes with)
const OPENS: Record<string, Feature> = { G: 'wing', V: 'wingsuit', K: 'touring', H: 'helicopter' };
function later(key: string): string {
    const feature = OPENS[key];
    return feature && !isOpen(feature) ? ` <span class="kb-later">LEVEL ${FEATURES[feature].level}</span>` : '';
}

const GROUP_NAMES: Record<Group, string> = { ski: 'SKIING', mountain: 'ON THE MOUNTAIN', game: 'THE GAME' };

// The keyboard's rows ([label, width in keys])
const ROWS: [string, number][][] = [
    [['ESC', 1.3], ['1', 1], ['2', 1], ['3', 1], ['4', 1], ['5', 1], ['6', 1], ['7', 1], ['8', 1], ['9', 1], ['0', 1]],
    [['TAB', 1.5], ['Q', 1], ['W', 1], ['E', 1], ['R', 1], ['T', 1], ['Y', 1], ['U', 1], ['I', 1], ['O', 1], ['P', 1]],
    [['CAPS', 1.8], ['A', 1], ['S', 1], ['D', 1], ['F', 1], ['G', 1], ['H', 1], ['J', 1], ['K', 1], ['L', 1], ['ENTER', 1.7]],
    [['SHIFT', 2.3], ['Z', 1], ['X', 1], ['C', 1], ['V', 1], ['B', 1], ['N', 1], ['M', 1], ['↑', 1]],
    [['', 3.3], ['SPACE', 5.4], ['←', 1], ['↓', 1], ['→', 1]]
];
// (the arrow keys do what W A S D do)
const ARROWS: Record<string, string> = { '↑': 'W', '↓': 'S', '←': 'A', '→': 'D' };

function keyboardHtml(): string {
    const rows = ROWS.map(row => `<div class="kb-row">${row.map(([label, w]) => {
        const info = KEYS[ARROWS[label] ?? label];
        const cls = !label ? 'kb-key kb-gap' : info ? `kb-key kb-${info.group}` : 'kb-key';
        return `<div class="${cls}" style="flex:${w}">${label}</div>`;
    }).join('')}</div>`).join('');
    const groups = (Object.keys(GROUP_NAMES) as Group[]).map(g => `<div class="kb-group">
        <div class="kb-group-name kb-${g}-text">${GROUP_NAMES[g]}</div>
        ${Object.entries(KEYS).filter(([, v]) => v.group === g).map(([k, v]) => `<div class="kb-line"><span class="kb-cap kb-${g}">${k}</span>${v.what}${later(k)}</div>`).join('')}
    </div>`).join('');
    return `<div class="kb">${rows}</div>
        <div class="kb-note">The arrow keys work like W A S D. Drag the mouse to look around.</div>
        <div class="kb-groups">${groups}</div>`;
}

// ---------- THE CONTROLLER ----------

// A label beside the drawing: its text (one or two lines), the point on the
// controller its line goes to, and which side it's on
interface Callout { text: string[]; x: number; y: number; side: 'left' | 'right'; at: number }    // text: the button, then what it does (a line or two)

const CALLOUTS: Callout[] = [
    { text: ['LT', 'BRAKE · BACKFLIP'], x: 196, y: 70, side: 'left', at: 26 },
    { text: ['LB', 'HELI LEFT · TAB ←'], x: 190, y: 92, side: 'left', at: 72 },
    { text: ['LEFT STICK', 'STEER', 'PRESS: RESTART'], x: 196, y: 140, side: 'left', at: 118 },
    { text: ['VIEW', 'PISTE MAP'], x: 247, y: 136, side: 'left', at: 178 },
    { text: ['D-PAD', '↑ WING · ↓ WINGSUIT', '← HELI · → PHOTO'], x: 232, y: 186, side: 'left', at: 224 },
    { text: ['RT', 'TUCK · FRONTFLIP'], x: 324, y: 70, side: 'right', at: 26 },
    { text: ['RB', 'LIFT · HELI RIGHT'], x: 330, y: 92, side: 'right', at: 66 },
    { text: ['Y', 'SKIS OFF / ON'], x: 352, y: 118, side: 'right', at: 104 },
    { text: ['B', 'ENTER · BACK'], x: 374, y: 140, side: 'right', at: 140 },
    { text: ['X', 'GRAB · RUN'], x: 330, y: 140, side: 'right', at: 176 },
    { text: ['A', 'JUMP · SELECT'], x: 352, y: 162, side: 'right', at: 212 },
    { text: ['RIGHT STICK', 'LOOK AROUND', 'PRESS: HELMET CAM'], x: 300, y: 196, side: 'right', at: 250 },
    { text: ['MENU', 'PAUSE MENU'], x: 273, y: 136, side: 'right', at: 300 }
];

// (the drawing is made at 520 x 300 and shown smaller, in the middle)
const W = 600, H = 330, SCALE = 0.98;
const px = (x: number) => W / 2 + (x - 260) * SCALE;
const py = (y: number) => H / 2 + 8 + (y - 170) * SCALE;

function controllerHtml(): string {
    const lines = CALLOUTS.map(c => {
        const edge = c.side === 'left' ? 160 : W - 160;
        const tx = c.side === 'left' ? 154 : W - 154;
        const anchor = c.side === 'left' ? 'end' : 'start';
        const line = c.text[0] ? `<polyline points="${tx + (c.side === 'left' ? 3 : -3)},${c.at - 4} ${edge},${c.at - 4} ${px(c.x)},${py(c.y)}" class="pad-line"/><circle cx="${px(c.x)}" cy="${py(c.y)}" r="2.2" class="pad-dot"/>` : '';
        const text = `<text x="${tx}" y="${c.at - 8}" text-anchor="${anchor}" class="pad-key">${c.text[0]}</text>`
            + c.text.slice(1).map((t, i) => `<text x="${tx}" y="${c.at + 6 + i * 14}" text-anchor="${anchor}" class="pad-what">${t}</text>`).join('');
        return line + text;
    }).join('');
    // the controller (a generic pad: grips, two sticks, d-pad, four face buttons)
    const body = `
        <path class="pad-trigger" d="M178 78 q2 -14 18 -14 h12 q12 0 14 14 z"/>
        <path class="pad-trigger" d="M298 78 q2 -14 14 -14 h12 q16 0 18 14 z"/>
        <path class="pad-bumper" d="M170 96 q8 -12 30 -12 h26 q8 0 8 8 v6 z"/>
        <path class="pad-bumper" d="M286 98 v-6 q0 -8 8 -8 h26 q22 0 30 12 z"/>
        <path class="pad-body" d="M178 100 C200 92 230 96 260 96 C290 96 320 92 342 100 C372 112 392 170 400 222 C406 262 380 276 360 258 C344 244 332 226 312 220 L208 220 C188 226 176 244 160 258 C140 276 114 262 120 222 C128 170 148 112 178 100 Z"/>
        <circle class="pad-well" cx="196" cy="140" r="21"/><circle class="pad-stick" cx="196" cy="140" r="14"/>
        <circle class="pad-well" cx="300" cy="196" r="21"/><circle class="pad-stick" cx="300" cy="196" r="14"/>
        <path class="pad-dpad" d="M226 172 h12 v8 h8 v12 h-8 v8 h-12 v-8 h-8 v-12 h8 z"/>
        <circle class="pad-small" cx="247" cy="136" r="5"/><circle class="pad-small" cx="273" cy="136" r="5"/>
        <circle class="pad-face pad-y" cx="352" cy="118" r="10"/><text x="352" y="122" class="pad-letter">Y</text>
        <circle class="pad-face pad-x" cx="330" cy="140" r="10"/><text x="330" y="144" class="pad-letter">X</text>
        <circle class="pad-face pad-b" cx="374" cy="140" r="10"/><text x="374" y="144" class="pad-letter">B</text>
        <circle class="pad-face pad-a" cx="352" cy="162" r="10"/><text x="352" y="166" class="pad-letter">A</text>`;
    return `<svg class="pad-drawing" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><g transform="translate(${W / 2} ${H / 2 + 8}) scale(${SCALE}) translate(-260 -170)">${body}</g>${lines}</svg>
        <div class="kb-note">In menus: the stick moves the highlight, A selects, B goes back, LB / RB switch tabs, left / right move a slider. Keys without a button (J jobs, K skins, T taxi) are on the keyboard.</div>`;
}

export function controlsHtml(view: 'keys' | 'pad'): string {
    return view === 'pad' ? controllerHtml() : keyboardHtml();
}
