import { career } from './career';

// --------------------------------------------------
// FIRST STEPS
// A new player isn't shown everything at once. The game grows with how
// far you've skied (career.stats.metres, kept in the save):
//   0  NEW        only the four keys to get going (tuck, brake, turn,
//                 the menu with all the controls); a gentle first run
//                 (Zermatt: Easy Run 6 at Sunnegga, the resort's real
//                 beginners' run), nobody else talking to you yet
//   1  GETTING    jumping, lifts, the piste map and restarting come in,
//      GOING      and your rival says hello
//   2  AT HOME    all the controls, the ski tours, and runs start where
//                 everyone else starts (Zermatt: the top of the Gornergrat)
// Players with a save that has skied more than this are at 2 already, so
// nothing changes for them.
// --------------------------------------------------

export type FirstSteps = 0 | 1 | 2;

const GETTING_GOING = 400;      // metres skied
const AT_HOME = 2000;           // (about one run down Easy Run)

export function firstSteps(): FirstSteps {
    const metres = career.stats?.metres ?? 0;
    return metres >= AT_HOME ? 2 : metres >= GETTING_GOING ? 1 : 0;
}

// What's new at each step (shown when you get there); a world can add
// to it (the resort: where your runs start from now on)
const NEW_AT_STEP: Record<FirstSteps, string> = {
    0: '',
    1: 'NEW CONTROLS: SPACE JUMP · E LIFTS · M PISTE MAP · R RESTART',
    2: 'ALL THE CONTROLS ARE ON SCREEN NOW (AND IN THE MENU)'
};
const notes: Partial<Record<FirstSteps, string>> = {};
export function addStepNote(step: FirstSteps, note: string) {
    notes[step] = note;
}
export function newAtStep(step: FirstSteps): string {
    return NEW_AT_STEP[step] + (notes[step] ? ` · ${notes[step]}` : '');
}

// ---------- A COACH FOR THE FIRST RUNS ----------
// Until you're at home on skis: a word when you leave the piste or go
// faster than you may be ready for (each now and then, not every time)
const OFF_PISTE_AFTER = 1.5;        // seconds off the marked run
const FAST_KMH = 45;
const TIP_EVERY = 25;               // seconds between two of the same tip
let offFor = 0;
let offTipIn = 0;
let fastTipIn = 0;
// (quiet in a race or a contest: the world says when)
let quiet: () => boolean = () => false;
export function setCoachQuiet(when: () => boolean) {
    quiet = when;
}

export function updateFirstSteps(dt: number, state: { skiing: boolean; onPiste: boolean; kmh: number }, say: (text: string) => void) {
    offTipIn -= dt;
    fastTipIn -= dt;
    if (firstSteps() >= 2 || !state.skiing || quiet()) { offFor = 0; return; }
    offFor = state.onPiste || state.kmh < 5 ? 0 : offFor + dt;
    if (offFor > OFF_PISTE_AFTER && offTipIn <= 0) {
        say('OFF THE PISTE · TURN BACK TO THE MARKED RUN (A / D)');
        offTipIn = TIP_EVERY;
    } else if (state.kmh > FAST_KMH && fastTipIn <= 0 && firstSteps() === 0) {
        say('GETTING FAST? HOLD S TO BRAKE · TURNING ACROSS THE SLOPE SLOWS YOU TOO');
        fastTipIn = TIP_EVERY;
    }
}
