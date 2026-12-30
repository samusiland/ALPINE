import { showTrick, showScore } from './hud';
import { careerTrick } from './career';
import { playTrickChime } from './audio';
import { worldId } from './world/ground';
import { chainSkill } from './skillChain';
import { landingTolerance } from './skierRating';
import { gear } from './equipment';
import { dailyTrick } from './dailyChallenges';

// --------------------------------------------------
// TRICKS, LANDINGS AND SCORING
//
// judgeLanding() is called once when the skier touches down after a jump.
// It checks the landing (how hard, how straight) and scores the trick:
//   spins (A/D), flips (W front / S back), grabs (SHIFT) and air time.
//
// Clean tricks landed quickly one after another build a COMBO, which
// multiplies the points. Rails and boxes score through scoreSlide().
// Each map remembers your best run score.
// --------------------------------------------------

export type LandingQuality = 'clean' | 'sketchy' | 'crash';

export interface AirTrick {
    spin: number;           // degrees turned left/right
    flip: number;           // degrees flipped (+ front, - back)
    grabTime: number;       // seconds spent grabbing
    stillGrabbing: boolean; // still holding the grab when landing
    airTime: number;        // seconds in the air
}

// How hard the skier hits the snow (m/s straight into the slope).
// Landing on the downslope of a jump gives a small number;
// overshooting onto flat snow gives a big one.
// (however big the jump, a hard landing doesn't throw you: you absorb
// it, sketchy, and lose some speed; only landing a spin or flip wrong
// crashes)
const SKETCHY_IMPACT = 10;

// How far (degrees) a spin can be from a whole 180 before it goes wrong
const SKETCHY_SPIN_ERROR = 25;
const CRASH_SPIN_ERROR = 50;

// ...and a flip from a whole turn (feet must be under you)
const SKETCHY_FLIP_ERROR = 35;
const CRASH_FLIP_ERROR = 70;

// Something watching the tricks (the slopestyle judges): told of every
// landing off a jump and every rail or box slid
export interface TrickEvent {
    kind: 'air' | 'slide';
    quality: LandingQuality;
    halfTurns: number;          // spin, in half-turns (air)
    flipTurns: number;          // flips (air)
    grab: boolean;              // grabbed at least 0.3 s (air)
    airTime: number;            // seconds (air)
    metres: number;             // slid (slide)
    sideways: boolean;          // a boardslide (slide)
    name: string;
}
const trickWatchers: ((event: TrickEvent) => void)[] = [];
export function watchTricks(watcher: (event: TrickEvent) => void) {
    trickWatchers.push(watcher);
}
function tell(event: TrickEvent) {
    for (const w of trickWatchers) w(event);
}

const COMBO_WINDOW = 4;     // seconds to land the next trick to keep a combo going
const MAX_MULTIPLIER = 4;

let runScore = 0;
let comboCount = 0;
let lastTrickTime = -100;

// Best score, kept per world (read once the world is loaded)
const bestKey = () => `alpine.best.${worldId}`;
let bestScore = -1;
function best(): number {
    if (bestScore < 0) bestScore = Number(localStorage.getItem(bestKey()) ?? 0) || 0;
    return bestScore;
}

function now(): number {
    return performance.now() / 1000;
}

function spinScore(halfTurns: number): number {
    if (halfTurns === 0) return 0;
    if (halfTurns === 1) return 100;
    if (halfTurns === 2) return 250;
    if (halfTurns === 3) return 450;
    if (halfTurns === 4) return 700;
    return 700 + (halfTurns - 4) * 200;
}

function flipScore(turns: number): number {
    if (turns === 0) return 0;
    if (turns === 1) return 400;
    if (turns === 2) return 1000;
    if (turns === 3) return 1800;
    return 1800 + (turns - 3) * 900;
}

function flipName(turns: number, front: boolean): string {
    const kind = front ? 'FRONTFLIP' : 'BACKFLIP';
    if (turns === 1) return kind;
    if (turns === 2) return `DOUBLE ${kind}`;
    if (turns === 3) return `TRIPLE ${kind}`;
    return `${turns}x ${kind}`;
}

function grabName(spinning: boolean, flipping: boolean): string {
    if (flipping) return 'JAPAN GRAB';
    if (spinning) return 'SAFETY GRAB';
    return 'MUTE GRAB';
}

function refreshScore() {
    showScore(runScore, best());
}

// Adds points to the run, with the combo multiplier. Returns the text to show.
function award(name: string, points: number, sketchy: boolean): string {
    const time = now();
    comboCount = time - lastTrickTime < COMBO_WINDOW ? comboCount + 1 : 1;
    lastTrickTime = time;

    const multiplier = Math.min(MAX_MULTIPLIER, 1 + (comboCount - 1) * 0.5);
    let total = Math.round(points * multiplier);
    if (sketchy) total = Math.round(total / 2);

    runScore += total;
    refreshScore();
    chainSkill(name, total);
    playTrickChime(sketchy);

    const combo = multiplier > 1 ? `   COMBO x${multiplier}` : '';
    const suffix = sketchy ? '  (SKETCHY)' : '';
    return `${name}  +${total}${combo}${suffix}`;
}

export function judgeLanding(trick: AirTrick, impact: number): LandingQuality {
    const spin = Math.abs(trick.spin);
    const halfTurns = Math.round(spin / 180);
    const spinError = Math.abs(spin - halfTurns * 180);

    const flip = Math.abs(trick.flip);
    const flipTurns = Math.round(flip / 360);
    const flipError = Math.abs(flip - flipTurns * 360);

    let quality: LandingQuality = 'clean';
    const k = landingTolerance() * gear.landing;      // (your TECHNIQUE rating: skierRating.ts; park skis forgive more)

    if (spinError > CRASH_SPIN_ERROR * k || flipError > CRASH_FLIP_ERROR * k) {
        quality = 'crash';
    } else if (spinError > SKETCHY_SPIN_ERROR * k || flipError > SKETCHY_FLIP_ERROR * k || impact > SKETCHY_IMPACT * k || trick.stillGrabbing) {
        quality = 'sketchy';
    }

    tell({ kind: 'air', quality, halfTurns, flipTurns, grab: trick.grabTime >= 0.3, airTime: trick.airTime, metres: 0, sideways: false, name: '' });

    if (quality === 'crash') {
        comboCount = 0;
        showTrick(flipError > CRASH_FLIP_ERROR * k ? 'CRASHED! (LAND ON YOUR FEET)' : 'CRASHED!');
        return quality;
    }

    // Name and score the trick
    const parts: string[] = [];
    let points = 0;

    if (flipTurns > 0) {
        parts.push(flipName(flipTurns, trick.flip > 0));
        points += flipScore(flipTurns);
    }
    if (halfTurns > 0) {
        parts.push(flipTurns > 0 ? `${halfTurns * 180}` : `${halfTurns * 180}° SPIN`);
        points += spinScore(halfTurns);
    }
    if (trick.grabTime >= 0.3) {
        parts.push(`+ ${grabName(halfTurns > 0, flipTurns > 0)}`);
        points += trick.grabTime >= 1 ? 250 : 150;
    }

    if (points > 0) {
        // Bonus for big air
        points += Math.round(Math.max(0, trick.airTime - 1) * 60);
        showTrick(award(parts.join(' '), points, quality === 'sketchy'));
        dailyTrick();
        careerTrick(quality === 'sketchy' ? points / 2 : points);
    } else if (quality === 'sketchy') {
        showTrick(impact > SKETCHY_IMPACT * 1.5 ? 'HARD LANDING!' : 'SKETCHY LANDING');
    }

    return quality;
}

// Rails and boxes (called when a slide ends)
export function scoreSlide(name: string, metres: number, clean: boolean) {
    const points = 100 + Math.round(metres * 25);
    tell({ kind: 'slide', quality: clean ? 'clean' : 'sketchy', halfTurns: 0, flipTurns: 0, grab: false, airTime: 0, metres, sideways: name.startsWith('BOARDSLIDE'), name });
    showTrick(award(`${name} ${Math.round(metres)} M`, points, !clean));
    dailyTrick();
    careerTrick(clean ? points : points / 2);
}

// Knocking over another skier (the NPCs on the resort map)
// (`says`: what they shout at you, shown instead of the skill's name)
export function scoreKnockdown(name: string, points: number, says = '') {
    const text = award(name, points, false);
    showTrick(says ? says + text.slice(name.length) : text, says ? 2.6 : undefined);
}

// Called when a run ends (restart or finish): remember the best score
export function endRun() {
    if (runScore > best()) {
        bestScore = runScore;
        localStorage.setItem(bestKey(), String(bestScore));
        if (runScore > 0) showTrick(`NEW BEST: ${runScore}`, 3);
    }
    runScore = 0;
    comboCount = 0;
    refreshScore();
}
