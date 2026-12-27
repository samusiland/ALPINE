// ---------- THE KEYS IN MESSAGES, WITH A CONTROLLER ----------
// The game's messages name keyboard keys ("PRESS E TO SKIP THE RIDE",
// "HOLD W TO HURRY", "ENTER: GO OUTSIDE", "CLIMB (SPACE)"). Playing with a
// controller, they name its buttons instead ("PRESS RB TO SKIP THE RIDE").
// It's done here, on the page itself, for every message at once: each bit
// of text that appears is translated, and put back as it was when the keys
// take over again. (Which button presses which key: PAD_KEYS in input.ts.)
// Keys with no button (T, J, K, the numbers) stay as they are.

import { padInUse, onPadChange } from './input';

// the key as the messages spell it → the controller's button
const BUTTON: Record<string, string> = {
    SPACE: 'A', ENTER: 'B', SHIFT: 'X', F: 'Y', Q: 'LB', E: 'RB', S: 'LT', W: 'RT',
    M: 'VIEW', ESC: 'MENU', R: 'L3', C: 'R3',
    G: 'D-PAD ↑', V: 'D-PAD ↓', H: 'D-PAD ←', P: 'D-PAD →'
};
const KEY = 'SPACE|ENTER|SHIFT|ESC|[FQESWMRCGVHP]';
// (a key is a word of its own: not part of a word, not "4 M TO GO")
const NOT_BEFORE = "(?<![\\w'’.\\-])(?<!\\d )";
const NOT_AFTER = "(?![\\w'’\\-])";
const swap = (k: string) => BUTTON[k] ?? k;

const RULES: [RegExp, (...m: string[]) => string][] = [
    // keys that go together: the stick
    // (photo mode: the triggers fly it on and back, A and LB up and down)
    [/\bW A S D FLY\b/g, () => 'RT / LT FLY'],
    [/\bSPACE \/ Q\b/g, () => 'A / LB'],
    [/\bA D\b(?= SPIN| LOOK|\))/g, () => 'LEFT STICK'],
    [/\bA \/ D\b/g, () => 'LEFT STICK'],
    [/\bW \/ S\b/g, () => 'RT / LT'],
    [/\bQ \/ E\b/g, () => 'LB / RB'],
    [/\bTHE TURN KEY\b/g, () => 'THE STICK'],
    // "PRESS E", "HOLD SPACE", "press ENTER", "OR E"
    [new RegExp(`(\\b(?:PRESS|press|Press|HOLD|hold|Hold|TAP|tap|Tap|OR|or) )(${KEY})${NOT_AFTER}`, 'g'), (_, before, k) => before + swap(k)],
    // "E TO SKIP", "SPACE TO SPRING OFF"
    [new RegExp(`${NOT_BEFORE}(${KEY}) (?=TO [A-Z])`, 'g'), (_, k) => swap(k) + ' '],
    // "ENTER: GO OUTSIDE", "C: …"
    [new RegExp(`${NOT_BEFORE}(${KEY}):(?= )`, 'g'), (_, k) => swap(k) + ':'],
    // "(SPACE)", "(ENTER AT THE DOOR)"
    [new RegExp(`\\((${KEY})(?=[) ])`, 'g'), (_, k) => '(' + swap(k)],
    // lists of keys: "H HIDE THE SCREEN · F FOCUS · ENTER SAVE THE PICTURE"
    [new RegExp(`(^|· |\\n)(${KEY}) (?=[A-Z]{2})`, 'g'), (_, before, k) => before + swap(k) + ' ']
];

export function padText(text: string): string {
    // (a quick look first: most text on the screen names no key)
    if (!/[A-Z]/.test(text)) return text;
    for (const [rule, to] of RULES) text = text.replace(rule, to as (...m: string[]) => string);
    return text;
}

// In the pause menu, B goes back and A presses (the footer's ESC / ENTER)
function menuText(text: string): string {
    return text.replace(/\bESC\b/g, 'B').replace(/\bENTER\b/g, 'A');
}

// ---------- ON THE PAGE ----------
// Every bit of text keeps what it said with the keys, so it can go back
const original = new WeakMap<Text, { keys: string; shown: string }>();
// (these already show the right thing: the controls list draws the
// buttons itself, the controls page shows the keyboard on purpose, and
// the HUD's units: the M in M ALTITUDE is metres, not the map key)
const LEAVE = '#controls, .controls-guide, .speed-unit, script, style, textarea, input, [data-keys]';

function fix(node: Text, pad: boolean) {
    const was = original.get(node);
    if (!pad && !was) return;
    const now = node.data;
    // (the game changed it since: that's what it says with the keys now)
    const keys = was && now === was.shown ? was.keys : now;
    const parent = node.parentElement;
    if (!parent || parent.closest(LEAVE)) return;
    let want = keys;
    if (pad) want = parent.closest('.menu-footer') ? menuText(keys) : padText(keys);
    if (want !== keys) original.set(node, { keys, shown: want });
    else original.delete(node);
    if (want !== now) node.data = want;
}

function fixAll(root: Node, pad: boolean) {
    if (root.nodeType === Node.TEXT_NODE) { fix(root as Text, pad); return; }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) fix(n as Text, pad);
}

const watcher = new MutationObserver(changes => {
    const pad = padInUse();
    for (const change of changes) {
        if (change.type === 'characterData') fix(change.target as Text, pad);
        else change.addedNodes.forEach(n => fixAll(n, pad));
    }
});
watcher.observe(document.body, { subtree: true, childList: true, characterData: true });

// the controller takes over, or the keys again: every message changes
onPadChange(() => fixAll(document.body, padInUse()));
