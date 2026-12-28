import { career, earn, formatChf, registerRating, saveCareer } from './career';
import { earnSpin } from './rewardSpins';

// --------------------------------------------------
// DAILY CHALLENGES
// Three new challenges every (real) day, the same all day, new at
// midnight: one speed trap or jump zone to hit with a two-star result,
// one skill chain to bank, and one more (kilometres, tricks, carves,
// near misses or powder). Each pays when done; all three earn a reward
// spin. They're chosen from the date, so a reload doesn't change them.
// --------------------------------------------------

type Kind = 'trap' | 'jump' | 'chain' | 'distance' | 'tricks' | 'carves' | 'nearmiss' | 'powder';

interface Daily {
    id: string;
    kind: Kind;
    title: string;
    detail: string;
    goal: number;
    unit: string;
    chf: number;
    rep: number;
    spot?: string;              // the speed trap or jump zone's id
}

interface DailySave {
    date: string;
    progress: Record<string, number>;
    done: string[];
    metresAtStart: number;
    bonus: boolean;             // the spin for all three has been given
}

// The speed traps and jump zones to pick from (resort/challenges.ts)
export interface DailySpot { id: string; kind: 'speed' | 'jump'; name: string; target: number }
let spots: DailySpot[] = [];
export function setDailySpots(list: DailySpot[]) {
    spots = list;
    today = null;
}

function dateKey(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function seeded(text: string) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    let n = (h >>> 0) % 2147483646 + 1;
    return () => { n = (n * 16807) % 2147483647; return (n - 1) / 2147483646; };
}

// ---------- TODAY'S THREE ----------

let today: { date: string; list: Daily[] } | null = null;

function challenges(): Daily[] {
    const date = dateKey();
    if (today?.date === date) return today.list;
    const random = seeded(`alpine-daily-${date}`);
    const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)];
    const list: Daily[] = [];
    // 1. a speed trap or a jump zone (not the park's little kickers)
    const fair = spots.filter(s => s.kind === 'speed' || !s.id.startsWith('kicker') || s.target >= 15);
    if (fair.length) {
        const s = pick(fair);
        list.push(s.kind === 'speed'
            ? { id: 'trap', kind: 'trap', title: `SPEED TRAP · ${s.name.toUpperCase()}`, detail: `Go through it at ${s.target} km/h or more`, goal: s.target, unit: 'KM/H', chf: 300, rep: 120, spot: s.id }
            : { id: 'jump', kind: 'jump', title: `JUMP ZONE · ${s.name.toUpperCase()}`, detail: `Fly ${s.target} m or more from it`, goal: s.target, unit: 'M', chf: 300, rep: 120, spot: s.id });
    }
    // 2. a skill chain
    const chain = pick([3000, 4000, 5000, 6000, 8000]);
    list.push({ id: 'chain', kind: 'chain', title: `BANK A ${chain.toLocaleString('en-GB')} SKILL CHAIN`, detail: 'Link skills without crashing, then let it bank', goal: chain, unit: 'PTS', chf: 250, rep: 100 });
    // 3. one more
    const extra = pick<() => Daily>([
        () => { const km = pick([8, 10, 15]); return { id: 'distance', kind: 'distance', title: `SKI ${km} KM`, detail: 'Anywhere on the mountain, lifts don\'t count', goal: km, unit: 'KM', chf: 200, rep: 80 }; },
        () => { const n = pick([5, 8]); return { id: 'tricks', kind: 'tricks', title: `LAND ${n} TRICKS`, detail: 'Spins, flips, grabs, rails or boxes', goal: n, unit: '', chf: 200, rep: 80 }; },
        () => { const n = pick([25, 40]); return { id: 'carves', kind: 'carves', title: `${n} CARVED TURNS`, detail: 'Clean, linked carves (they show in your skill chain)', goal: n, unit: '', chf: 200, rep: 80 }; },
        () => { const n = pick([5, 8]); return { id: 'nearmiss', kind: 'nearmiss', title: `${n} NEAR MISSES`, detail: 'Brush past trees or posts, fast, without touching', goal: n, unit: '', chf: 200, rep: 80 }; },
        () => { const n = pick([8, 12]); return { id: 'powder', kind: 'powder', title: `${n} POWDER SKILLS`, detail: 'Fast through deep snow off the piste', goal: n, unit: '', chf: 200, rep: 80 }; }
    ]);
    list.push(extra());
    today = { date, list };
    return list;
}

function save(): DailySave {
    const date = dateKey();
    let s = career.daily;
    if (!s || s.date !== date) {
        s = career.daily = { date, progress: {}, done: [], metresAtStart: career.stats.metres, bonus: false };
        saveCareer();
    }
    return s;
}

// ---------- PROGRESS ----------

function advance(d: Daily, value: number, best: boolean) {
    const s = save();
    if (s.done.includes(d.id)) return;
    const before = s.progress[d.id] ?? 0;
    const now = best ? Math.max(before, value) : before + value;
    if (now === before) return;
    s.progress[d.id] = now;
    if (now >= d.goal) {
        s.done.push(d.id);
        earn(d.chf, d.rep, `DAILY CHALLENGE · ${d.title}`);
        if (!s.bonus && challenges().every(c => s.done.includes(c.id))) {
            s.bonus = true;
            earnSpin('ALL DAILY CHALLENGES');
        }
    }
    saveCareer();
}

// A speed trap or jump zone result (resort/challenges.ts)
export function dailyChallengeResult(id: string, value: number) {
    for (const d of challenges()) if (d.spot === id) advance(d, Math.round(value), true);
}

// A skill chain banked (skillChain.ts)
export function dailyChainBanked(total: number) {
    for (const d of challenges()) if (d.kind === 'chain') advance(d, total, true);
}

// A skill in a chain (skillChain.ts)
export function dailySkill(name: string) {
    const n = name.replace(/ x\d+$/, '');
    const kind: Kind | null = n === 'CARVE' ? 'carves' : n === 'NEAR MISS' ? 'nearmiss' : n === 'POWDER' ? 'powder' : null;
    if (!kind) return;
    for (const d of challenges()) if (d.kind === kind) advance(d, 1, false);
}

// A trick landed, or a rail or box (tricks.ts)
export function dailyTrick() {
    for (const d of challenges()) if (d.kind === 'tricks') advance(d, 1, false);
}

// Every so often: the kilometres skied today (main.ts, via career)
let distanceCheck = 0;
export function updateDaily(dt: number) {
    distanceCheck -= dt;
    if (distanceCheck > 0) return;
    distanceCheck = 2;
    checkWeek();
    const d = challenges().find(c => c.kind === 'distance');
    if (!d) return;
    const s = save();
    const km = Math.floor((career.stats.metres - s.metresAtStart) / 100) / 10;
    advance(d, km, true);
}

// The day's speed trap or jump zone (gold ring on the piste map)
export function dailySpotId(): string | null {
    return challenges().find(d => d.spot)?.spot ?? null;
}

// ---------- THIS WEEK ----------
// One easy goal for the whole week (new on Monday). Miss it and nothing
// happens: next week there's another.

interface Week { week: string; metres: number; tricks: number; jobs: number; done: boolean }   // (the counters when the week began)
const WEEK_KEY = 'alpine.week';
const WEEK_PAY: [chf: number, rep: number] = [500, 200];

function weekKey(): string {
    const d = new Date();
    d.setDate(d.getDate() - (d.getDay() + 6) % 7);          // (back to Monday)
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function week(): Week {
    const key = weekKey(), s = career.stats;
    try {
        const saved = JSON.parse(localStorage.getItem(WEEK_KEY) ?? 'null') as Week | null;
        // (a new career has skied less than when the week began: start again)
        if (saved?.week === key && saved.metres <= s.metres) return saved;
    } catch { /* start this week afresh */ }
    const fresh: Week = { week: key, metres: s.metres, tricks: s.tricks, jobs: s.jobs, done: false };
    storeWeek(fresh);
    return fresh;
}
function storeWeek(w: Week) {
    try { localStorage.setItem(WEEK_KEY, JSON.stringify(w)); } catch { /* private mode */ }
}

export function weeklyGoal(): { title: string; now: number; goal: number; unit: string; done: boolean } {
    const w = week(), s = career.stats;
    const kinds = [
        { title: 'SKI 25 KM THIS WEEK', now: Math.floor((s.metres - w.metres) / 100) / 10, goal: 25, unit: ' KM' },
        { title: 'LAND 15 TRICKS THIS WEEK', now: s.tricks - w.tricks, goal: 15, unit: '' },
        { title: 'DO 3 JOBS THIS WEEK', now: s.jobs - w.jobs, goal: 3, unit: '' }
    ];
    const g = kinds[Math.floor(seeded(`alpine-week-${w.week}`)() * kinds.length)];
    return { ...g, now: Math.max(0, Math.min(g.goal, g.now)), done: w.done };
}

function checkWeek() {
    const g = weeklyGoal();
    if (g.done || g.now < g.goal) return;
    storeWeek({ ...week(), done: true });
    earn(WEEK_PAY[0], WEEK_PAY[1], `THIS WEEK'S GOAL · ${g.title}`);
    earnSpin("THIS WEEK'S GOAL");
}

// ---------- THE CAREER PAGE ----------

function dailyHtml(): string {
    const list = challenges();
    const s = save();
    const done = list.filter(d => s.done.includes(d.id)).length;
    const now = new Date(), midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const hours = Math.floor((midnight.getTime() - now.getTime()) / 3600000);
    const minutes = Math.floor((midnight.getTime() - now.getTime()) / 60000) % 60;
    const rows = list.map(d => {
        const finished = s.done.includes(d.id);
        const value = Math.min(d.goal, s.progress[d.id] ?? 0);
        const shown = d.kind === 'chain' ? value.toLocaleString('en-GB') : String(value);
        const goal = d.kind === 'chain' ? d.goal.toLocaleString('en-GB') : String(d.goal);
        return `<div class="daily-row${finished ? ' done' : ''}">
            <div class="daily-text"><b>${d.title}</b><span>${d.detail}</span></div>
            <div class="daily-reward">${finished ? '✓ DONE' : `${formatChf(d.chf)} · ${d.rep} REP`}</div>
            <div class="daily-bar"><span style="width:${(value / d.goal) * 100}%"></span></div>
            <div class="daily-progress">${shown} / ${goal}${d.unit ? ` ${d.unit}` : ''}</div>
        </div>`;
    }).join('');
    return `<div class="menu-section daily-section">
        <div class="menu-heading">DAILY CHALLENGES <span class="daily-left">${done} OF ${list.length} · NEW IN ${hours} H ${minutes} MIN</span></div>
        ${rows}
        ${weekRow()}
        <div class="career-help">${s.bonus ? 'All three done today: your reward spin is waiting below.' : 'Finish all three today for a reward spin.'} The day's speed trap or jump zone has a gold ring on the piste map.</div>
    </div>`;
}

function weekRow(): string {
    const g = weeklyGoal();
    return `<div class="daily-row${g.done ? ' done' : ''}">
            <div class="daily-text"><b>${g.title}</b><span>No hurry: it runs until Sunday night</span></div>
            <div class="daily-reward">${g.done ? '✓ DONE' : `${formatChf(WEEK_PAY[0])} · ${WEEK_PAY[1]} REP · SPIN`}</div>
            <div class="daily-bar"><span style="width:${(g.done ? 1 : g.now / g.goal) * 100}%"></span></div>
            <div class="daily-progress">${g.done ? g.goal : g.now} / ${g.goal}${g.unit}</div>
        </div>`;
}

registerRating(dailyHtml, 'goals');
