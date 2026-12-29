import { career, earn, formatChf, levelOf, placeName, raceName, registerSeason, saveCareer } from '../career';
import { STORY } from './rivalStory.ts';
import { sponsorSeasonEnded } from './sponsors.ts';

// --------------------------------------------------
// THE SEASON
// Like a real racer you ski a season on a circuit, one race after the
// other, collecting World Cup points (100 for a win, 80 for second, 60,
// 50, 45 ... down to 1 for 30th). Everyone in each race scores: you, your
// rival, the whole field. The circuit is the one your level is at:
//
//   ZERMATT CLUB SERIES   levels 1–2
//   SWISS CUP             levels 3–5
//   EUROPA CUP            levels 6–7
//   WORLD CUP             levels 8–10
//
// Its races are its events, raced in order. The next event is always
// open to you (you're entered), even if its level is above yours. Your
// first finish in an event is your result there (a run you don't finish
// doesn't count: try again). After the last event the season is over: the
// top three are paid, the winner takes the crystal globe, and a new season
// starts on the circuit your level is at by then.
// --------------------------------------------------

const POINTS = [100, 80, 60, 50, 45, 40, 36, 32, 29, 26, 24, 22, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
const ME = '__you';

interface Circuit { name: string; from: number; to: number; prize: number; reputation: number }
const CIRCUITS: Circuit[] = [
    { name: 'Zermatt Club Series', from: 1, to: 2, prize: 1200, reputation: 600 },
    { name: 'Swiss Cup', from: 3, to: 5, prize: 3500, reputation: 1600 },
    { name: 'Europa Cup', from: 6, to: 7, prize: 9000, reputation: 3200 },
    { name: 'World Cup', from: 8, to: 99, prize: 25000, reputation: 7000 }
];
const PODIUM = [1, 0.5, 0.3];          // share of the circuit's prize for 1st, 2nd, 3rd overall

// What a race looks like to the season
export interface SeasonRace {
    id: string;
    slot: { title: string; discipline: string; level: number };
    name: string;
    field: { name: string; nation: string; time: number }[];
}

interface SeasonSave {
    number: number;                     // 1, 2, 3...
    circuit: string;
    events: string[];                   // race ids, in order
    results: { place: number; points: number }[];      // yours, event by event
    standings: Record<string, number>;  // points by racer (you: ME)
    nations: Record<string, string>;
}

const DISCIPLINE: Record<string, string> = { slalom: 'Slalom', gs: 'Giant slalom', superg: 'Super-G', downhill: 'Downhill' };

let races: SeasonRace[] = [];

function state(): SeasonSave | null {
    return (career as typeof career & { season?: SeasonSave }).season ?? null;
}

function circuitOf(level: number): Circuit {
    return CIRCUITS.find(c => level >= c.from && level <= c.to) ?? CIRCUITS[0];
}

// The races of this world (the resort calls this once it has chosen them)
export function setSeasonRaces(list: SeasonRace[]) {
    races = list;
    const s = state();
    if (s) {
        renameRacers(s);
        replaceMissing(s);
    }
    // (a saved season whose races aren't here any more: start a new one)
    if (!s || s.events.some(id => !races.some(r => r.id === id))) startSeason();
}

// Racers who have been given another name since the season was saved:
// they keep their points
const RENAMED: Record<string, string> = { 'N. Zurbriggen': 'N. Zurwerra' };

function renameRacers(s: SeasonSave) {
    let changed = false;
    for (const [was, now] of Object.entries(RENAMED)) {
        if (!(was in s.standings)) continue;
        s.standings[now] = (s.standings[now] ?? 0) + s.standings[was];
        s.nations[now] = s.nations[was];
        delete s.standings[was];
        delete s.nations[was];
        changed = true;
    }
    if (changed) saveCareer();
}

// A course the resort no longer races on (it chose a better piste for
// that race since the season was saved): the race of the same discipline
// that took its place in this circuit stands in for it, so the season
// carries on rather than starting again
function replaceMissing(s: SeasonSave) {
    const circuit = circuitNamed(s.circuit);
    let changed = false;
    s.events = s.events.map(id => {
        if (races.some(r => r.id === id)) return id;
        const discipline = id.split('-')[0];
        const stand = races.find(r => r.slot.discipline === discipline && !s.events.includes(r.id) &&
            r.slot.level >= circuit.from && r.slot.level <= circuit.to);
        if (!stand) return id;
        for (const f of stand.field) {
            if (!(f.name in s.standings)) s.standings[f.name] = 0;
            s.nations[f.name] = f.nation;
        }
        changed = true;
        return stand.id;
    });
    if (changed) saveCareer();
}

function startSeason() {
    const old = state();
    const circuit = circuitOf(levelOf(career.reputation).level);
    let events = races.filter(r => r.slot.level >= circuit.from && r.slot.level <= circuit.to);
    // (too few on this mountain: take the nearest others too)
    if (events.length < 4) events = races.slice().sort((a, b) => Math.abs(a.slot.level - circuit.from) - Math.abs(b.slot.level - circuit.from)).slice(0, 5);
    events.sort((a, b) => a.slot.level - b.slot.level);
    const standings: Record<string, number> = { [ME]: 0 };
    const nations: Record<string, string> = {};
    for (const r of events) for (const f of r.field) { standings[f.name] = 0; nations[f.name] = f.nation; }
    (career as typeof career & { season?: SeasonSave }).season = {
        number: (old?.number ?? 0) + 1, circuit: circuit.name, events: events.map(e => e.id), results: [], standings, nations
    };
    saveCareer();
}

function circuitNamed(name: string): Circuit {
    return CIRCUITS.find(c => c.name === name) ?? CIRCUITS[0];
}

// The event to race next (null: none, before the races are known)
export function nextEvent(): { race: SeasonRace; index: number; count: number } | null {
    const s = state();
    if (!s) return null;
    const index = s.results.length;
    const race = races.find(r => r.id === s.events[index]);
    return race ? { race, index, count: s.events.length } : null;
}

export function isNextEvent(raceId: string): boolean {
    return nextEvent()?.race.id === raceId;
}

// Where you are in the standings
function table(s: SeasonSave): { name: string; nation: string; points: number; you: boolean }[] {
    return Object.entries(s.standings)
        .map(([name, points]) => ({ name: name === ME ? raceName() : name, nation: name === ME ? '' : s.nations[name] ?? '', points, you: name === ME }))
        .sort((a, b) => b.points - a.points || (a.you ? -1 : b.you ? 1 : 0));
}

// A race finished: if it's the next event, it counts. Returns a line for
// the results board ('' if it wasn't a season event).
export function seasonResult(raceId: string, board: { name: string; you: boolean }[]): string {
    const s = state();
    const next = nextEvent();
    if (!s || !next || next.race.id !== raceId) return '';
    board.forEach((b, k) => {
        const key = b.you ? ME : b.name;
        if (key in s.standings) s.standings[key] += POINTS[k] ?? 0;
    });
    const place = board.findIndex(b => b.you) + 1;
    const points = POINTS[place - 1] ?? 0;
    s.results.push({ place, points });
    saveCareer();
    const t = table(s);
    const rank = t.findIndex(r => r.you) + 1;
    const leader = t[0];
    const gap = rank === 1 ? (t[1] ? ` · ${leader.points - t[1].points} AHEAD OF ${t[1].name.toUpperCase()}` : '') : ` · ${leader.points - t[rank - 1].points} BEHIND ${leader.name.toUpperCase()}`;
    let line = `${s.circuit.toUpperCase()} · EVENT ${s.results.length} OF ${s.events.length}: +${points} POINTS · ${placeName(rank).toUpperCase()} OVERALL (${t[rank - 1].points})${gap}`;
    if (s.results.length >= s.events.length) line += endSeason(s);
    return line;
}

// The last event is done: the final standings, the prizes, a new season
function endSeason(s: SeasonSave): string {
    const t = table(s);
    const rank = t.findIndex(r => r.you) + 1;
    const circuit = circuitNamed(s.circuit);
    const share = PODIUM[rank - 1] ?? 0;
    let line = `<br>SEASON OVER · YOU FINISH ${placeName(rank).toUpperCase()} OVERALL`;
    sponsorSeasonEnded(rank);
    if (share) {
        const chf = Math.round(circuit.prize * share), rep = Math.round(circuit.reputation * share);
        earn(chf, rep, rank === 1 ? `${s.circuit.toUpperCase()} CHAMPION!` : `${placeName(rank).toUpperCase()} IN THE ${s.circuit.toUpperCase()}`);
        line += rank === 1 ? ` · THE CRYSTAL GLOBE IS YOURS · +${formatChf(chf)}` : ` · +${formatChf(chf)}`;
        if (rank === 1) {
            const c = career as typeof career & { globes?: string[] };
            c.globes = [...(c.globes ?? []), `${s.circuit} (season ${s.number})`];
        }
    } else {
        line += ` · CHAMPION: ${t[0].name.toUpperCase()}`;
    }
    startSeason();
    const n = state()!;
    line += `<br>SEASON ${n.number}: ${n.circuit.toUpperCase()} STARTS NOW`;
    return line;
}

// ---------- THE CAREER PAGE ----------

registerSeason(() => {
    const s = state();
    if (!s) return '';
    const next = s.results.length;
    const events = s.events.map((id, i) => {
        const r = races.find(x => x.id === id);
        if (!r) return '';
        const result = s.results[i];
        const status = result ? `${placeName(result.place).toUpperCase()} · +${result.points}` : i === next ? 'NEXT' : '';
        const go = i === next ? `<button class="race-go" data-action="race-go" data-race="${r.id}">GO</button>` : '';
        return `
            <div class="season-event${result ? ' done' : i === next ? ' next' : ''}">
                <span class="season-event-n">${i + 1}</span>
                <span class="season-event-name">${r.slot.title} · ${DISCIPLINE[r.slot.discipline] ?? r.slot.discipline} · ${r.name}</span>
                <span class="season-event-result">${status}</span>
                ${go}
            </div>`;
    }).join('');
    const t = table(s);
    const rank = t.findIndex(r => r.you);
    const story = STORY.map(r => r.short);
    const shown = t.slice(0, 10);
    if (rank >= 10) shown.push(t[rank]);
    const rows = shown.map(r => {
        const k = t.indexOf(r) + 1;
        return `<div class="board-line${r.you ? ' you' : story.includes(r.name) ? ' rival' : ''}"><span>${k}</span><span>${r.name}</span><span>${r.nation}</span><span>${r.points} PTS</span><span></span></div>`;
    }).join('');
    const globes = (career as typeof career & { globes?: string[] }).globes ?? [];
    return `
        <div class="menu-section">
            <div class="menu-heading">SEASON ${s.number} · ${s.circuit.toUpperCase()}</div>
            <div class="career-help">Race the events in order (GO takes you to the next one: you're entered, whatever its level). Every racer scores World Cup points in each event: 100 for a win, 80, 60, 50, 45... The top three overall are paid at the end, and the winner takes the crystal globe.${globes.length ? ` Crystal globes: ${globes.join(', ')}.` : ''}</div>
            ${events}
            <div class="menu-heading season-standings-heading">STANDINGS</div>
            ${rows}
        </div>`;
});

// ---------- FOR THE CAREER HUB ----------

export function seasonSummary(): {
    number: number; circuit: string; done: number; count: number; rank: number; points: number;
    next: SeasonRace | null; top: { name: string; nation: string; points: number; you: boolean }[];
} | null {
    const s = state();
    if (!s) return null;
    const t = table(s);
    const rank = t.findIndex(r => r.you);
    const next = nextEvent();
    return {
        number: s.number, circuit: s.circuit, done: s.results.length, count: s.events.length,
        rank: rank + 1, points: t[rank]?.points ?? 0, next: next?.race ?? null,
        top: t.slice(0, 5).concat(rank >= 5 ? [t[rank]] : [])
    };
}

export function disciplineName(d: string): string {
    return DISCIPLINE[d] ?? d;
}
