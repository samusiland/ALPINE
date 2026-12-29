import { career, earn, formatTime, registerRating } from './career';
import { seeded } from './dailyChallenges';
import { earnSpin } from './rewardSpins';
import type { Weather } from './settings';

// --------------------------------------------------
// RUN OF THE DAY
// One race course a day, the same for everybody: picked from the date
// (in UTC, so it changes at the same moment all over the world), with
// the same time of day, weather and snow, and everyone on the same
// standard skis, so times can be compared. Medal times to beat, as many
// tries as you like, and a short result to copy that gives nothing away
// (not the course, not your time).
// The racing itself is resort/resortRaces.ts; this file picks the day's
// course and conditions and keeps your result (in its own place in the
// browser's storage: the career save is untouched).
// --------------------------------------------------

export type Medal = 0 | 1 | 2 | 3;              // none, bronze, silver, gold
export const MEDAL_NAMES = ['NO MEDAL', 'BRONZE', 'SILVER', 'GOLD'] as const;
const MEDAL_ICONS = ['⛷️', '🥉', '🥈', '🥇'] as const;
// Each medal's time, against a decent, clean run on standard skis in the
// day's snow: gold takes a good one, a careful, clean one earns bronze
export const MEDAL_PACE: Record<1 | 2 | 3, number> = { 3: 0.97, 2: 1.1, 1: 1.32 };
const REWARD: Record<1 | 2 | 3, [chf: number, rep: number]> = { 1: [100, 60], 2: [100, 60], 3: [200, 120] };

export interface Conditions { minutes: number; weather: Weather; fresh: number }   // (fresh: cm of new snow)

const KEY = 'alpine.runOfTheDay';
interface DaySave { day: string; tries: number; best: number; medal: Medal; sections: Medal[] }

export function dayKey(): string {
    return new Date().toISOString().slice(0, 10);
}

function load(): DaySave {
    const empty: DaySave = { day: dayKey(), tries: 0, best: 0, medal: 0, sections: [] };
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as DaySave | null;
        return saved?.day === empty.day ? { ...empty, ...saved } : empty;
    } catch {
        return empty;
    }
}

// Today's course (out of the races, by id) and its conditions
export function pickToday(ids: string[]): { id: string; conditions: Conditions } {
    const random = seeded(`alpine-run-of-the-day-${dayKey()}`);
    for (let i = 0; i < 5; i++) random();       // (dates differ by one letter: mixed well first)
    const sorted = ids.slice().sort();
    const id = sorted[Math.floor(random() * sorted.length)];
    const r = random();
    const weather: Weather = r < 0.6 ? 'clear' : r < 0.85 ? 'cloudy' : 'snowing';
    const minutes = 9 * 60 + 30 + Math.floor(random() * 9) * 30;        // 9:30 .. 13:30
    const fresh = weather === 'snowing' ? 4 + Math.floor(random() * 6) : Math.floor(random() * 4);
    return { id, conditions: { minutes, weather, fresh } };
}

export function medalFor(time: number, perfect: number): Medal {
    return time <= perfect * MEDAL_PACE[3] ? 3 : time <= perfect * MEDAL_PACE[2] ? 2 : time <= perfect * MEDAL_PACE[1] ? 1 : 0;
}

// Out of the start gate: a try (counted once per run, finished or not)
export function countTry() {
    const s = load();
    s.tries++;
    store(s);
}

// A finished run. `sections`: the medal pace of each part of the course
export function dayFinished(time: number, medal: Medal, sections: Medal[]): { best: boolean; result: DaySave } {
    const s = load();
    const best = !s.best || time < s.best;
    const had = s.medal;
    if (best) { s.best = time; s.sections = sections; }
    s.medal = Math.max(had, medal) as Medal;
    store(s);
    // each medal pays once a day; the gold one gives a reward spin too
    if (medal > had) {
        let chf = 0, rep = 0;
        for (let m = had + 1; m <= medal; m++) { const [c, r] = REWARD[m as 1 | 2 | 3]; chf += c; rep += r; }
        earn(chf, rep, `RUN OF THE DAY · ${MEDAL_NAMES[medal]}`);
        if (medal === 3) earnSpin('GOLD ON THE RUN OF THE DAY');
    }
    return { best, result: s };
}

function store(s: DaySave) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* (private mode: only for now) */ }
}

// ---------- SHARING ----------

export const TODAY_HASH = 'today';

export function shareText(): string {
    const s = load();
    const date = new Date(`${s.day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const squares = s.sections.map(m => ['⬜', '🟧', '🟦', '🟨'][m]).join('');
    const tries = `${s.tries} ${s.tries === 1 ? 'try' : 'tries'}`;
    return [
        `ALPINE · Run of the Day · ${date}`,
        `${MEDAL_ICONS[s.medal]} ${s.medal ? MEDAL_NAMES[s.medal][0] + MEDAL_NAMES[s.medal].slice(1).toLowerCase() : 'Made it down'} in ${tries}${squares ? `  ${squares}` : ''}`,
        `${location.origin}${location.pathname}#${TODAY_HASH}`
    ].join('\n');
}

export async function copyShareText(): Promise<boolean> {
    try { await navigator.clipboard.writeText(shareText()); return true; } catch { return false; }
}

// ---------- ON THE START SCREEN AND THE CAREER PAGE ----------

let courseLabel: () => string = () => '';
export function registerDayCourse(label: () => string) { courseLabel = label; }

// Today's course and how you're doing on it (null: there isn't one)
export function daySummary(): { label: string; status: string; tries: number; done: boolean } | null {
    const label = courseLabel();
    if (!label) return null;
    const s = load();
    const status = s.best ? `${MEDAL_NAMES[s.medal]} · BEST ${formatTime(s.best)} · ${s.tries} ${s.tries === 1 ? 'TRY' : 'TRIES'}`
        : s.tries ? `${s.tries} ${s.tries === 1 ? 'TRY' : 'TRIES'} · NOT FINISHED YET` : 'NOT SKIED YET TODAY';
    return { label, status, tries: s.tries, done: !!s.best };
}

function dayCardHtml(): string {
    const day = daySummary();
    if (!day) return '';
    const { label, status, tries, done } = day;
    return `
        <div class="hub-card">
            <div class="hub-heading">RUN OF THE DAY</div>
            <div class="hub-event">
                <div class="hub-big">${label}</div>
                <div class="hub-small">Same course, snow, weather and skis for everyone. As many tries as you like.</div>
                <div class="hub-small hub-gold">${status}</div>
            </div>
            <button class="hub-go" data-action="day-go">${tries ? 'TRY AGAIN' : 'SKI IT'}</button>
            ${done ? '<button class="hub-share" data-action="day-share">COPY RESULT TO SHARE</button>' : ''}
        </div>`;
}

registerRating(() => {
    const card = dayCardHtml();
    return card && career ? `<div class="menu-section">${card}</div>` : '';
}, 'goals');
