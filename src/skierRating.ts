import { career, formatChf, registerRating, saveCareer, spend } from './career';

// --------------------------------------------------
// SKIER RATING
// Like a player card in a football career mode: five attributes from
// 50 (a decent holiday skier) to 99 (World Cup), and an OVERALL rating,
// their average. You train an attribute by doing it (every skill in a
// skill chain, skillChain.ts, gives experience to its attribute), or
// by booking a training session with a coach (CHF): a drill on the
// mountain, graded A to D (resort/training.ts).
//
//   SPEED      a tighter tuck and a cleaner glide
//   CARVING    sharper, faster carved turns that give more speed
//   AIR        quicker spins and flips
//   POWDER     floating through deep snow instead of wading
//   TECHNIQUE  landings: more room for error before it goes wrong
//
// Each makes a real difference you can feel (at 99: a tuck that cuts
// through the air an eighth better, carves that give a quarter more
// speed, a third easier powder, a quarter quicker spins, half as much
// room again on landings): the physics folds it in with your gear
// (equipment.ts), the landings in tricks.ts.
// --------------------------------------------------

export type Attribute = 'speed' | 'carving' | 'air' | 'powder' | 'technique';

export const ATTRIBUTES: { id: Attribute; name: string; short: string; how: string }[] = [
    { id: 'speed', name: 'SPEED', short: 'SPD', how: 'Hold high speed, hit speed traps' },
    { id: 'carving', name: 'CARVING', short: 'CRV', how: 'Link clean carved turns' },
    { id: 'air', name: 'AIR', short: 'AIR', how: 'Jumps, tricks, jump zones' },
    { id: 'powder', name: 'POWDER', short: 'PWD', how: 'Ski fast through deep snow' },
    { id: 'technique', name: 'TECHNIQUE', short: 'TEC', how: 'Clean landings, near misses, rails' }
];

const START = 50;
const TOP = 99;

interface Rating { value: number; xp: number }

function ratings(): Record<Attribute, Rating> {
    const all = (career.rating ??= {}) as Record<Attribute, Rating>;
    for (const a of ATTRIBUTES) all[a.id] ??= { value: START, xp: 0 };
    return all;
}

// Experience needed for the next point (more the better you are)
function need(value: number): number {
    return Math.round(60 + (value - START) * 7 + Math.max(0, value - 80) * 12);
}

export function attributeValue(id: Attribute): number {
    return ratings()[id].value;
}

export function overall(): number {
    const all = ratings();
    return Math.round(ATTRIBUTES.reduce((sum, a) => sum + all[a.id].value, 0) / ATTRIBUTES.length);
}

// 0 at the start .. 1 at the top
function share(id: Attribute): number {
    return Math.max(0, Math.min(1, (attributeValue(id) - START) / (TOP - START)));
}

// ---------- WHAT IT DOES ----------

// Multipliers for the physics (with the gear's: equipment.ts)
export function ratingEffects(): { friction: number; turn: number; carve: number; tuckDrag: number; powder: number } {
    return {
        friction: 1 - 0.05 * share('speed'),
        tuckDrag: 1 - 0.12 * share('speed'),
        turn: 1 + 0.12 * share('carving'),
        carve: 1 + 0.25 * share('carving'),
        powder: 1 - 0.3 * share('powder')
    };
}

// How much faster you spin and flip (AIR)
export function airRotation(): number {
    return 1 + 0.25 * share('air');
}

// How much more a landing can be off before it's sketchy or a crash (TECHNIQUE)
export function landingTolerance(): number {
    return 1 + 0.5 * share('technique');
}

// ---------- TRAINING ----------

let changed: (() => void) | null = null;
let announce: ((title: string, detail: string) => void) | null = null;

// (equipment.ts: work the gear out again; career.ts: a toast)
export function onRatingChange(refresh: () => void, toast: (title: string, detail: string) => void) {
    changed = refresh;
    announce = toast;
}

// Experience for an attribute; true if it went up a point
export function train(id: Attribute, xp: number, quiet = false): boolean {
    const r = ratings()[id];
    if (r.value >= TOP || xp <= 0) return false;
    r.xp += xp;
    let up = 0;
    while (r.value < TOP && r.xp >= need(r.value)) {
        r.xp -= need(r.value);
        r.value++;
        up++;
    }
    if (r.value >= TOP) r.xp = 0;
    if (up) {
        saveCareer();
        changed?.();
        const a = ATTRIBUTES.find(x => x.id === id)!;
        if (!quiet) announce?.(`${a.name} ${r.value} ▲`, `OVERALL ${overall()}`);
    }
    return up > 0;
}

// Whole points straight away (a reward spin's prize)
export function addPoints(id: Attribute, points: number) {
    const r = ratings();
    let left = points;
    while (left-- > 0 && r[id].value < TOP) train(id, need(r[id].value) - r[id].xp, true);
    const a = ATTRIBUTES.find(x => x.id === id)!;
    announce?.(`${a.name} ${r[id].value} ▲`, `OVERALL ${overall()}`);
}

// Which attribute a skill in a chain trains, and how much
export function trainFromSkill(name: string, points: number) {
    const n = name.replace(/ x\d+$/, '');
    if (n === 'SPEED' || n === 'SPEED TRAP') train('speed', points / 20);
    else if (n === 'CARVE') train('carving', points / 8);
    else if (n === 'POWDER') train('powder', points / 8);
    else if (n === 'NEAR MISS') train('technique', points / 12);
    else if (n === 'AIR' || n === 'JUMP ZONE') train('air', points / 12);
    else {
        // tricks, rails and boxes: air, and the landing is technique
        train('air', points / 40);
        train('technique', points / 60);
    }
}

// A session with a coach: it costs more the better you already are
export function coachPrice(id: Attribute): number {
    return 120 + (attributeValue(id) - START) * 30;
}

// ---------- TRAINING SESSIONS (resort/training.ts) ----------

export type Grade = 'A' | 'B' | 'C' | 'D';
const GRADE_SHARE: Record<Grade, number> = { A: 1, B: 0.6, C: 0.3, D: 0.1 };

let trainer: ((id: Attribute) => string) | null = null;
// (the resort's drills: book one for an attribute, '' if it's on, else why not)
export function setTrainer(book: (id: Attribute) => string) {
    trainer = book;
}
export function hasTrainer(): boolean {
    return !!trainer;
}
export function bookTraining(id: Attribute): string {
    return trainer ? trainer(id) : coach(id);
}

// A drill run, graded: an A is worth about a point and a half at first,
// less as you get better (down to half a point); a B, C or D a share of
// that. Returns the rating before and after, and the points earned.
export function trainSession(id: Attribute, grade: Grade): { before: number; after: number; points: number } {
    const before = attributeValue(id);
    if (before >= TOP) return { before, after: before, points: 0 };
    const points = GRADE_SHARE[grade] * Math.max(0.5, 1.6 - (before - START) / 35);
    const r = ratings()[id];
    // (the experience for those points, from where you are now)
    let xp = 0, left = points, v = r.value, have = r.xp;
    while (left > 0 && v < TOP) {
        const step = Math.min(left, 1 - have / need(v));
        xp += step * need(v);
        left -= step;
        have = 0;
        v++;
    }
    train(id, xp);
    return { before, after: attributeValue(id), points };
}

export function coach(id: Attribute): string {
    const r = ratings()[id];
    if (r.value >= TOP) return 'Nothing more a coach can teach you there.';
    const price = coachPrice(id);
    if (!spend(price)) return `A session costs ${formatChf(price)}.`;
    train(id, need(r.value) - r.xp);
    return '';
}

// ---------- THE CAREER PAGE ----------

export function ratingHtml(): string {
    const all = ratings();
    const ovr = overall();
    const tier = ovr >= 90 ? 'WORLD CUP' : ovr >= 80 ? 'EUROPA CUP' : ovr >= 70 ? 'FIS RACER' : ovr >= 60 ? 'CLUB RACER' : 'HOLIDAY SKIER';
    const rows = ATTRIBUTES.map(a => {
        const r = all[a.id];
        const progress = r.value >= TOP ? 100 : Math.round((r.xp / need(r.value)) * 100);
        const colour = r.value >= 85 ? 'gold' : r.value >= 70 ? 'green' : r.value >= 60 ? 'blue' : '';
        return `<div class="rating-row">
            <div class="rating-name">${a.name}<span>${a.how}</span></div>
            <div class="rating-value ${colour}">${r.value}</div>
            <div class="rating-bar"><span style="width:${(r.value - 40) / 0.59}%"></span><i style="width:${progress}%"></i></div>
            ${r.value < TOP ? `<button class="menu-button small" data-action="coach" data-attr="${a.id}">${trainer ? 'TRAIN' : 'COACH'} · ${formatChf(coachPrice(a.id))}</button>` : '<div class="rating-max">MAX</div>'}
        </div>`;
    }).join('');
    return `<div class="menu-section rating-section">
        <div class="menu-heading">SKIER RATING</div>
        <div class="rating-card">
            <div class="rating-ovr">${ovr}<span>OVR</span></div>
            <div class="rating-tier">${tier}</div>
            <div class="rating-mini">${ATTRIBUTES.map(a => `<div><b>${all[a.id].value}</b>${a.short}</div>`).join('')}</div>
        </div>
        ${rows}
        <div class="career-help">You get better by skiing: every skill in a skill chain trains its attribute. ${trainer ? 'TRAIN books a session with a coach: they set up a drill on the mountain near you (carving brushes, a speed tuck between timing lights, a slalom, the Gravity Park jump line, a powder line). Each run is graded A to D, and the better you ski it, the more you improve. Run it again as often as you like.' : 'A coach is quicker, for a price.'} Better ratings ski better: a tighter tuck, sharper carves that give more speed, quicker spins, floating in powder, softer landings.</div>
    </div>`;
}

registerRating(ratingHtml);
