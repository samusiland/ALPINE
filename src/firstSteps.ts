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
//   2  AT HOME    runs start where everyone else starts (Zermatt: the top
//                 of the Gornergrat). From here on new things open with
//                 your career level (unlocks.ts)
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
    1: 'NEW · SPACE JUMP · E LIFTS · M MAP · R RESTART',
    2: 'YOU\'VE FOUND YOUR FEET'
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

// ---------- THE FIRST MINUTE ----------
// A few seconds into your first run: try a jump. The first one you land
// pays a little and gives a reward spin. At the end of the first run
// (AT_HOME metres) the career is offered: races, jobs, better skis.
const JUMP_TIP_AFTER = 7;           // seconds of skiing
const JUMP_TIP_EVERY = 18;
const MIN_AIR = 0.3;                // seconds in the air that count as a jump
const JUMPED_KEY = 'alpine.firstJump';
let skiedFor = 0;
let jumpTipIn = 0;
let airFor = 0;
let wasStep: FirstSteps | -1 = -1;
let jumped = (() => { try { return !!localStorage.getItem(JUMPED_KEY); } catch { return false; } })();

export interface FirstStepEvents {
    firstJump(): void;              // landed your first jump
    firstRun(): void;               // skied your first run's worth (the career is offered)
}

export function updateFirstMinute(dt: number, state: { skiing: boolean; airborne: boolean; landed: boolean; crashed: boolean }, say: (text: string) => void, events: FirstStepEvents) {
    const step = firstSteps();
    if (wasStep !== -1 && wasStep < 2 && step === 2 && !quiet()) events.firstRun();
    wasStep = step;
    if (jumped || step >= 2) return;
    if (state.airborne) airFor += dt;
    if (state.landed) {
        if (airFor >= MIN_AIR && !state.crashed) {
            jumped = true;
            try { localStorage.setItem(JUMPED_KEY, '1'); } catch { /* private mode */ }
            events.firstJump();
        }
        airFor = 0;
    }
    if (!state.airborne && !state.landed) airFor = 0;
    if (!state.skiing || quiet()) return;
    skiedFor += dt;
    jumpTipIn -= dt;
    if (skiedFor > JUMP_TIP_AFTER && jumpTipIn <= 0) {
        say('TRY A JUMP: HOLD SPACE, THEN LET GO');
        jumpTipIn = JUMP_TIP_EVERY;
    }
}

// ---------- THE WELCOME ----------
// A brand-new player sees this instead of the career hub: one click (or
// ENTER) and you're skiing. The career comes after the first run.
let welcome: HTMLDivElement | null = null;

export function welcomeShowing(): boolean {
    return !!welcome;
}

export function showWelcome(onStart: () => void) {
    const el = welcome = document.createElement('div');
    el.className = 'welcome';
    // (nothing else on screen yet: style.css hides the HUD)
    document.body.classList.add('welcoming');
    el.innerHTML = `<div class="welcome-title">ALPINE<span>.</span></div>
    <div class="welcome-card">
        <div class="welcome-line">YOUR FIRST RUN: A GENTLE BLUE PISTE TO GET THE FEEL OF IT</div>
        <div class="welcome-keys"><span><b>W</b> TUCK</span><span><b>A D</b> TURN</span><span><b>S</b> BRAKE</span><span><b>SPACE</b> JUMP</span></div>
        <button class="welcome-go">START SKIING ›</button>
        <div class="welcome-small">ENTER TO START · ESC FOR THE MENU LATER</div>
    </div>`;
    const go = () => {
        if (!welcome) return;
        welcome.remove();
        welcome = null;
        document.body.classList.remove('welcoming');
        window.removeEventListener('keydown', onKey, true);
        onStart();
    };
    const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); go(); }
        else if (event.key === 'Escape') event.stopPropagation();       // (the menu waits until you're skiing)
    };
    el.querySelector('.welcome-go')!.addEventListener('click', go);
    window.addEventListener('keydown', onKey, true);
    document.body.appendChild(el);
    (el.querySelector('.welcome-go') as HTMLButtonElement).focus();
}

// After the first run: the career, offered (not forced)
// (`busy`: something else to read on the screen: it waits its turn)
export function offerCareer(open: () => void, busy: () => boolean) {
    if (busy()) { window.setTimeout(() => offerCareer(open, busy), 1500); return; }
    const el = document.createElement('div');
    el.className = 'career-offer';
    el.innerHTML = `<div class="career-offer-title">NICE FIRST RUN!</div>
        <div class="career-offer-line">Your career is waiting: races against rivals, jobs on the mountain, better skis from the shops.</div>
        <div class="career-offer-buttons"><button class="career-offer-open">OPEN THE CAREER HUB</button><button class="career-offer-later">KEEP SKIING</button></div>`;
    const close = () => el.remove();
    el.querySelector('.career-offer-open')!.addEventListener('click', () => { close(); open(); });
    el.querySelector('.career-offer-later')!.addEventListener('click', close);
    window.setTimeout(close, 20000);
    (document.querySelector('#hud') ?? document.body).appendChild(el);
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
        say('GETTING FAST? HOLD S TO BRAKE');
        fastTipIn = TIP_EVERY;
    }
}
