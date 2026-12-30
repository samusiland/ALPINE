// --------------------------------------------------
// CAREER
// You are an emerging professional skier. Everything you do on the
// mountain builds your career:
//
//   CHF (Swiss francs)  money: sponsors pay for tricks, for every
//                       kilometre you ski, for discovering the resort,
//                       and a bonus each time you level up. Later you
//                       spend it on equipment and properties.
//   REPUTATION          how well known you are. Enough of it and you
//                       move up a level, from ROOKIE to LEGEND OF ZERMATT.
//
// Discoveries (like the roads in an open-world racing game): the first
// time you ski a piste or ride a lift it's added to your career.
//
// The career is saved in the browser (localStorage) every few seconds,
// so it's still there next time you play.
// --------------------------------------------------

import { NATIONS, flag, nationName } from './nations';
import { isOpen, nextOpening, openingAt, unlocksHtml } from './unlocks';

const SAVE_KEY = 'alpine.career.v1';
const KM_PAY = 30;                   // CHF per kilometre skied
const KM_REPUTATION = 8;

// [reputation needed, title]
// Levels 1-10 open the races, the circuits and the shop; from 11 you're
// at the top of the World Cup, and the field races you harder each level
// (resortRaces.ts ELITE_PACE)
export const LEVELS: [number, string][] = [
    [0, 'Rookie'],
    [800, 'Local Ripper'],
    [2500, 'Club Racer'],
    [5500, 'Regional Talent'],
    [10000, 'National Junior'],
    [17000, 'National Team'],
    [27000, 'Europa Cup'],
    [40000, 'World Cup Rookie'],
    [58000, 'World Cup Regular'],
    [80000, 'World Cup Podium'],
    [110000, 'World Cup Winner'],
    [145000, 'Globe Contender'],
    [185000, 'Crystal Globe Winner'],
    [230000, 'World Champion'],
    [285000, 'Double World Champion'],
    [345000, 'Overall Champion'],
    [415000, 'Hall of Fame'],
    [500000, 'Living Legend'],
    [600000, 'Legend of Zermatt'],
    [750000, 'Greatest of All Time']
];
// The highest level that opens anything (races, circuits): above it, elite levels
export const TOP_RACE_LEVEL = 10;

export interface CareerSave {
    version: 1;
    chf: number;
    reputation: number;
    pistes: string[];               // discovered (by name; with no name, '#' and its map id)
    lifts: string[];
    stats: {
        metres: number;             // skied (not riding lifts)
        topSpeed: number;           // m/s
        tricks: number;             // landed
        bestTrick: number;          // points
        flights: number;            // speed-flying flights
        jobs: number;               // jobs done (see jobs.ts)
        heliRuns?: number;
        heliRescues?: number;       // rescue flights with the winch (see heliRescue.ts)
        bestChain?: number;         // the biggest skill chain banked (see skillChain.ts)          // heli-skiing runs skied to the bottom (see heli.ts)
    };
    owned: { equipment: string[]; properties: string[] };    // (stages 5 and 6)
    races: Record<string, RaceRecord>;                         // by race id
    equipped: Record<string, string>;                          // gear worn: slot -> item id
    wax: { id: string; km: number };                           // the wax on your skis, and how long it lasts
    home: string;                                              // the property you start from ('' = the resort's start)
    restaurants?: string[];                                    // mountain restaurants found (see restaurants.ts)
    profile?: Profile;                                         // who you are (see the YOUR SKIER page)
    matterhorn?: number;                                       // times on top of the Matterhorn (see resort/matterhornClimb.ts)
    tours?: string[];                                          // ski tours done (see resort/skiTours.ts)
    rescues?: number;                                          // buried skiers dug out (see resort/avalancheRescue.ts)
    duels?: Record<string, DuelRecord>;                        // 1v1 duels, by rival's name (see resort/resortRaces.ts)
    internationalPass?: string;
    challenges?: { speed: Record<string, number>; jump: Record<string, number> };
    rating?: Record<string, { value: number; xp: number }>;      // your attributes (see skierRating.ts)
    photos?: Record<string, string>;                           // the photo book: subject → date taken (photoBook.ts)
    homes?: Record<string, import('./homeStyle').HomeLook>;     // how each home is done up (see homeStyle.ts)
    skiDesigns?: Record<string, import('./skiDesign').SkiDesign>;   // your own design for each pair of skis (see skiDesign.ts)
    opened?: string[];                                         // extras you'd done before levels opened them (see unlocks.ts)
    spins?: number;                                            // reward spins waiting (see rewardSpins.ts)
    daily?: { date: string; progress: Record<string, number>; done: string[]; metresAtStart: number; bonus: boolean };   // today's challenges (see dailyChallenges.ts)   // best km/h and metres (see resort/challenges.ts)                                // the day (YYYY-MM-DD) the international extension is for (see liftPass.ts)
}

// Your skier: shown on the career card, the badge and race results
export interface Profile {
    name: string;                   // '' = not chosen yet
    nation: string;                 // three-letter code, e.g. SUI (see nations.ts)
    club: string;                   // ski club or home town (just for show)
}

export function profile(): Profile {
    if (!career.profile) career.profile = { name: '', nation: 'SUI', club: '' };
    return career.profile;
}

// How race boards show you: 'S. MEIER', or YOU before a name is chosen
export function raceName(): string {
    const name = profile().name.trim();
    if (!name) return 'YOU';
    const parts = name.split(/\s+/);
    return (parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name).toUpperCase();
}

// Your head-to-head record against one rival
export interface DuelRecord {
    won: number;
    lost: number;
    beaten: string[];               // races where you've beaten them (the first win there pays a bonus)
}

// A 1v1 duel decided: true if it's the first time you beat them on this course
export function careerDuel(rival: string, raceId: string, won: boolean): boolean {
    const duels = career.duels ?? (career.duels = {});
    const record = duels[rival] ?? (duels[rival] = { won: 0, lost: 0, beaten: [] });
    if (won) record.won++; else record.lost++;
    const first = won && !record.beaten.includes(raceId);
    if (first) record.beaten.push(raceId);
    save();
    return first;
}

// Your best result in one race
export interface RaceRecord {
    best: number;                   // seconds (including penalties)
    place: number;                  // best finishing place (1 = won)
    entries: number;                // times finished
}

function fresh(): CareerSave {
    return {
        version: 1, chf: 250, reputation: 0, pistes: [], lifts: [],
        stats: { metres: 0, topSpeed: 0, tricks: 0, bestTrick: 0, flights: 0, jobs: 0 },
        owned: { equipment: [], properties: [] },
        races: {},
        equipped: {},
        wax: { id: '', km: 0 },
        home: '',
        opened: []
    };
}

// A save from before levels opened the big extras (unlocks.ts): the ones
// you've done already stay open
function doneBefore(saved: Partial<CareerSave>): string[] {
    const kept = (key: string) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };
    const done: [string, unknown][] = [
        ['touring', saved.tours?.length],
        ['wing', saved.stats?.flights],
        ['helicopter', saved.stats?.heliRuns || saved.stats?.heliRescues],
        ['climb', saved.matterhorn],
        ['fishing', kept('alpine-fishing')?.caught],
        ['skijump', kept('alpine.skiJump.best')]
    ];
    return done.filter(d => d[1]).map(d => d[0]);
}

function load(): CareerSave {
    try {
        const text = localStorage.getItem(SAVE_KEY);
        if (text) {
            const saved = JSON.parse(text) as Partial<CareerSave>;
            const base = fresh();
            saved.opened ??= doneBefore(saved);
            // (an older save may lack newer parts: fill them in)
            return { ...base, ...saved, stats: { ...base.stats, ...saved.stats }, owned: { ...base.owned, ...saved.owned }, races: { ...saved.races }, equipped: { ...saved.equipped }, wax: { ...base.wax, ...saved.wax } } as CareerSave;
        }
    } catch {
        // a broken save: start again
    }
    return fresh();
}

export const career: CareerSave = load();

let dirty = false;
export function saveCareer() {
    save();
}
function save() {
    dirty = false;
    try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(career));
    } catch {
        // (storage full or blocked: keep playing)
    }
}
window.addEventListener('beforeunload', () => { if (dirty) save(); });

// ---------- LEVELS ----------

export function levelOf(reputation: number) {
    let index = 0;
    while (index + 1 < LEVELS.length && reputation >= LEVELS[index + 1][0]) index++;
    const [from, title] = LEVELS[index];
    const next = LEVELS[index + 1]?.[0] ?? from;
    return { level: index + 1, title, progress: next > from ? (reputation - from) / (next - from) : 1, next };
}

// Swiss style: CHF 12'500
export function formatChf(amount: number): string {
    return `CHF ${Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '’')}`;
}

// ---------- EARNING ----------

// Money and reputation, with a little message on screen
// (`card`: a kind of news that comes again and again shows one card, kept
// up to date, not a stack of them)
export function earn(chf: number, reputation: number, reason: string, card = '') {
    const before = levelOf(career.reputation).level;
    career.chf += chf;
    career.reputation += reputation;
    dirty = true;
    const shown = card ? toasts?.querySelector<HTMLDivElement>(`[data-card="${card}"]:not(.leaving)`) : null;
    const repShown = reputation + (Number(shown?.dataset.rep) || 0);
    const parts = [chf ? `+${formatChf(chf)}` : '', repShown ? `+${repShown} REP` : ''].filter(Boolean).join('   ');
    const item = toast(reason, parts, false, shown);
    if (card && item) { item.dataset.card = card; item.dataset.rep = String(repShown); }
    const after = levelOf(career.reputation);
    if (after.level > before) {
        // a new sponsor deal comes with every level
        const bonus = after.level * 250;
        career.chf += bonus;
        // ...and a reward spin (rewardSpins.ts)
        career.spins = (career.spins ?? 0) + 1;
        toast(`LEVEL ${after.level}: ${after.title.toUpperCase()}`, `SPONSOR BONUS +${formatChf(bonus)} AND A REWARD SPIN`, true);
        // ...and something new to do (unlocks.ts)
        for (let level = before + 1; level <= after.level; level++) {
            for (const f of openingAt(level)) toast(`NEW: ${f.name.toUpperCase()}`, f.how.toUpperCase(), true, null, 9);
        }
    }
    refreshBadge();
}

// Spending (shops, properties): false if you can't afford it
export function spend(chf: number): boolean {
    if (career.chf < chf) return false;
    career.chf -= chf;
    dirty = true;
    save();
    refreshBadge();
    return true;
}

// A trick landed (points as the trick system gave them)
export function careerTrick(points: number) {
    career.stats.tricks++;
    career.stats.bestTrick = Math.max(career.stats.bestTrick, points);
    earn(Math.max(5, Math.round(points / 25)), Math.max(3, Math.round(points / 16)), 'TRICK');
}

export function careerFlight() {
    career.stats.flights++;
    earn(40, 30, 'FLIGHT');
}

// A race finished: keep the best result and save at once
export function careerRace(id: string, time: number, place: number) {
    const old = career.races[id];
    career.races[id] = {
        best: old ? Math.min(old.best, time) : time,
        place: old ? Math.min(old.place, place) : place,
        entries: (old?.entries ?? 0) + 1
    };
    save();
}

// The races of the world loaded (the resort registers them), for the
// career page: one row each, and how to get to a race's start
export interface RaceRow {
    id: string;
    title: string;                  // e.g. "CLUB RACE"
    name: string;                   // e.g. "Giant slalom · Riffelalp 6"
    detail: string;                 // length, drop, gates
    level: number;                  // career level needed to enter
    board: { name: string; nation: string; time: number }[];     // the other racers' times, fastest first
    // a judged event (the mogul contest): `time` is minus the score
    // (so lower is still better) and it's shown as points
    scored?: boolean;
}
type RaceList = { rows: () => RaceRow[]; go: (id: string) => void };
const raceLists = new Map<string, RaceList>();

// (each kind of event registers its own list: the races, the mogul contest)
export function registerRaces(list: RaceList, kind = 'races') {
    raceLists.set(kind, list);
}

function allRaceRows(): RaceRow[] {
    return [...raceLists.values()].flatMap(l => l.rows());
}

export function goToRace(id: string) {
    for (const list of raceLists.values()) {
        if (list.rows().some(r => r.id === id)) { list.go(id); return; }
    }
}

// A result as the board shows it: a time, or a judged score
export function formatResult(time: number, scored?: boolean): string {
    return scored ? `${(-time).toFixed(1)} PTS` : formatTime(time);
}

// m:ss.hh (a race time)
export function formatTime(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const rest = seconds - minutes * 60;
    return `${minutes}:${rest.toFixed(2).padStart(5, '0')}`;
}

export function placeName(place: number): string {
    const suffix = place % 10 === 1 && place % 100 !== 11 ? 'st' : place % 10 === 2 && place % 100 !== 12 ? 'nd' : place % 10 === 3 && place % 100 !== 13 ? 'rd' : 'th';
    return `${place}${suffix}`;
}

function racesHtml(): string {
    const rows = allRaceRows();
    const won = Object.values(career.races).filter(r => r.place === 1).length;
    if (!rows.length && !won) return '';
    const level = levelOf(career.reputation).level;
    const row = (r: RaceRow) => {
        const record = career.races[r.id];
        const medal = record ? (record.place === 1 ? 'gold' : record.place === 2 ? 'silver' : record.place === 3 ? 'bronze' : '') : '';
        const locked = level < r.level;
        const result = record ? `${placeName(record.place)} · ${formatResult(record.best, r.scored)}` : locked ? `LEVEL ${r.level}` : 'NOT RACED';
        return `
            <div class="race-row${locked ? ' locked' : ''}">
                <div class="race-medal ${medal}"></div>
                <div class="race-text">
                    <div class="race-name">${r.name}</div>
                    <div class="race-detail">${r.detail}</div>
                    ${locked ? '' : leaderboardHtml(r, record)}
                </div>
                <div class="race-result">${result}</div>
                ${locked ? '' : `<button class="race-go" data-action="race-go" data-race="${r.id}">GO</button>`}
            </div>`;
    };
    // each series (club races, regional cups, ...) folds away: open if
    // you can enter any of it
    const series = [...new Set(rows.map(r => r.title))];
    const items = series.map(title => {
        const list = rows.filter(r => r.title === title);
        const open = list.some(r => r.level <= level);
        const medals = list.filter(r => career.races[r.id]?.place === 1).length;
        const status = open ? `${medals} OF ${list.length} WON` : `LEVEL ${Math.min(...list.map(r => r.level))}`;
        return `<details class="race-group"${open ? ' open' : ''}><summary class="race-series">${title} <span>${status}</span></summary>${list.map(row).join('')}</details>`;
    }).join('');
    return `
        <div class="menu-section">
            <div class="menu-heading">RACES${won ? ` <span class="daily-left">${won} WON</span>` : ''}</div>
            <details class="career-more"><summary>HOW RACES WORK</summary><div class="career-help">Race against the clock like a real ski race, with your ghost (your best run) beside you, or press 2 at the start for a 1v1 duel against the racer just above you on the leaderboard. Pass between the poles of every gate: a missed gate costs 5 seconds, and a second missed gate disqualifies you. Win to earn prize money and reputation; higher levels unlock bigger races. Beat your rivals one by one to climb each leaderboard.</div></details>
            ${items}
        </div>
        ${rivalsHtml()}
        ${duelsHtml()}`;
}

// The career hub: the start screen (resort/careerHub.ts registers it;
// none: the game starts straight on the mountain)
let hub: (() => string) | null = null;
export function registerHub(html: () => string) {
    hub = html;
}
export function hubPageHtml(): string | null {
    return hub ? hub() : null;
}

// The season: calendar and standings (resort/season.ts registers it)
let seasonHtml: () => string = () => '';
export function registerSeason(html: () => string) {
    seasonHtml = html;
}

// Sponsors: their offers and contracts (resort/sponsors.ts registers them)
let sponsors: { html: () => string; sign: (id: string) => string } = { html: () => '', sign: () => '' };
export function registerSponsors(s: typeof sponsors) {
    sponsors = s;
}
export function signSponsor(id: string): string {
    return sponsors.sign(id);
}

// A message in the corner (for other modules)
export function notify(title: string, detail: string) {
    toast(title, detail);
}

// Your skier rating and reward spins (skierRating.ts, rewardSpins.ts)
// (`tab`: the career page's tab it goes on)
export type CareerTab = 'overview' | 'goals' | 'races' | 'sponsors' | 'life' | 'fishing';
const ratingSections: { html: () => string; tab: CareerTab }[] = [];
export function registerRating(html: () => string, tab: CareerTab = 'overview') {
    ratingSections.push({ html, tab });
}

// Speed traps and jump zones (resort/challenges.ts registers them)
let challengesHtml: () => string = () => '';
export function registerChallenges(html: () => string) {
    challengesHtml = html;
}

// Your rivals' story (resort/rivalStory.ts registers it)
let rivalsHtml: () => string = () => '';
export function registerRivals(html: () => string) {
    rivalsHtml = html;
}

// One race's leaderboard: the other racers and your best time, folded away
function leaderboardHtml(r: RaceRow, record: RaceRecord | undefined): string {
    const me = raceName();
    const board = [...r.board.map(b => ({ ...b, you: false })), ...(record ? [{ name: me, nation: profile().nation, time: record.best, you: true }] : [])]
        .sort((a, b) => a.time - b.time);
    const rank = record ? board.findIndex(b => b.you) + 1 : 0;
    const head = record ? `LEADERBOARD · YOU ARE ${placeName(rank).toUpperCase()} OF ${board.length}` : `LEADERBOARD · ${board.length} RACERS`;
    const lines = board.map((b, k) => {
        const duel = career.duels?.[b.name];
        const h2h = duel ? `${duel.won}–${duel.lost}` : '';
        return `<div class="board-line${b.you ? ' you' : ''}"><span>${k + 1}</span><span>${escapeHtml(b.name)}</span><span>${b.nation}</span><span>${formatResult(b.time, r.scored)}</span><span>${h2h}</span></div>`;
    }).join('');
    return `<details class="race-leaderboard"><summary>${head}</summary>${lines}</details>`;
}

// Your head-to-head record against every rival you've duelled
function duelsHtml(): string {
    const duels = Object.entries(career.duels ?? {});
    if (!duels.length) return '';
    duels.sort((a, b) => (b[1].won + b[1].lost) - (a[1].won + a[1].lost));
    const won = duels.reduce((n, [, d]) => n + d.won, 0), lost = duels.reduce((n, [, d]) => n + d.lost, 0);
    const lines = duels.map(([name, d]) => `<div class="board-line"><span></span><span>${escapeHtml(name)}</span><span></span><span>${d.won} WON</span><span>${d.lost} LOST</span></div>`).join('');
    return `
        <div class="menu-section">
            <div class="menu-heading">1V1 DUELS · ${won} WON · ${lost} LOST</div>
            ${lines}
        </div>`;
}

// ---------- EVERY FRAME ----------

let skiedSincePay = 0;
let saveTimer = 0;
let lastPiste = '';
let lastLift = '';

export function updateCareer(dt: number, state: { skiing: boolean; speed: number; piste: string; pisteKey: string; lift: string }) {
    if (state.skiing) {
        const metres = state.speed * dt;
        career.stats.metres += metres;
        skiedSincePay += metres;
        // (wax wears off as you ski)
        if (career.wax.km > 0) {
            career.wax.km = Math.max(0, career.wax.km - metres / 1000);
            if (career.wax.km === 0) toast('YOUR WAX HAS WORN OFF', 'GET MORE IN A SPORTS SHOP');
        }
        dirty = true;
        if (skiedSincePay >= 1000) {
            skiedSincePay -= 1000;
            earn(KM_PAY, KM_REPUTATION, `${(career.stats.metres / 1000).toFixed(0)} KM SKIED`);
        }
        // a new personal top speed (worth something above 60 km/h)
        if (state.speed > career.stats.topSpeed + 0.5) {
            const old = career.stats.topSpeed;
            career.stats.topSpeed = state.speed;
            if (state.speed * 3.6 >= 60 && old * 3.6 >= 30) {
                earn(0, 10, `NEW TOP SPEED ${Math.round(state.speed * 3.6)} KM/H`, 'top-speed');
            }
        }
    }
    // discoveries
    const key = state.pisteKey;
    if (key && key !== lastPiste && !career.pistes.includes(key)) {
        career.pistes.push(key);
        // (older saves kept every unnamed piste as "Piste" or "Ski route":
        // the one paid for then is taken to be this one, not paid again)
        const old = key.startsWith('#') ? career.pistes.indexOf(state.piste === 'Ski route' ? 'Ski route' : 'Piste') : -1;
        if (old >= 0) career.pistes.splice(old, 1);
        else earn(25, 40, `NEW PISTE: ${state.piste.toUpperCase()}`);
        dirty = true;
    }
    lastPiste = key;
    if (state.lift && state.lift !== lastLift && !career.lifts.includes(state.lift)) {
        career.lifts.push(state.lift);
        earn(15, 25, `NEW LIFT: ${state.lift.toUpperCase()}`);
    }
    lastLift = state.lift;

    saveTimer += dt;
    if (dirty && saveTimer > 3) {
        saveTimer = 0;
        save();
    }
}

// Start over (the menu asks first)
export function resetCareer() {
    Object.assign(career, fresh());
    skiedSincePay = 0;
    save();
    refreshBadge();
}

// ---------- ON SCREEN ----------
// Top left, under the logo: your money, your level and a bar showing
// how close the next level is. Messages slide in at the right.

let badge: HTMLDivElement | null = null;
let toasts: HTMLDivElement | null = null;

function ensureElements() {
    if (badge) return;
    const hud = document.querySelector('#hud');
    if (!hud) return;
    badge = document.createElement('div');
    badge.className = 'career-badge';
    badge.innerHTML = `
        <div class="career-money"></div>
        <div class="career-rank"></div>
        <div class="career-bar"><span></span></div>`;
    hud.appendChild(badge);
    toasts = document.createElement('div');
    toasts.className = 'career-toasts';
    hud.appendChild(toasts);
}

export function refreshBadge() {
    ensureElements();
    if (!badge) return;
    const level = levelOf(career.reputation);
    badge.querySelector('.career-money')!.textContent = formatChf(career.chf);
    const me = profile();
    const who = me.name.trim() ? `${flag(me.nation)} ${me.name.trim().toUpperCase()} · ` : '';
    badge.querySelector('.career-rank')!.textContent = `${who}LV ${level.level} · ${level.title.toUpperCase()}`;
    (badge.querySelector('.career-bar span') as HTMLSpanElement).style.width = `${Math.round(level.progress * 100)}%`;
}

const leaving = new WeakMap<HTMLDivElement, number[]>();       // (the timers that take a card away)
// `again`: a card still up, to bring up to date instead of adding one
function toast(title: string, detail: string, big = false, again: HTMLDivElement | null = null, seconds = big ? 4.2 : 2.6): HTMLDivElement | null {
    ensureElements();
    if (!toasts) return null;
    if (again) {
        again.children[0].textContent = title;
        again.children[1].textContent = detail;
        for (const timer of leaving.get(again) ?? []) window.clearTimeout(timer);
        leaveLater(again, seconds);
        return again;
    }
    const item = document.createElement('div');
    item.className = big ? 'career-toast big' : 'career-toast';
    const t = document.createElement('div');
    t.className = 'career-toast-title';
    t.textContent = title;
    const d = document.createElement('div');
    d.className = 'career-toast-detail';
    d.textContent = detail;
    item.append(t, d);
    toasts.appendChild(item);
    // (no more than 4 at once)
    while (toasts.children.length > 4) toasts.firstChild!.remove();
    leaveLater(item, seconds);
    return item;
}

function leaveLater(item: HTMLDivElement, seconds: number) {
    leaving.set(item, [
        window.setTimeout(() => item.classList.add('leaving'), seconds * 1000),
        window.setTimeout(() => item.remove(), seconds * 1000 + 600)
    ]);
}

function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

// Name, flag and club at the top of the career card
function whoHtml(): string {
    const me = profile();
    const name = me.name.trim() ? escapeHtml(me.name.trim().toUpperCase()) : 'NAME YOUR SKIER';
    const club = me.club.trim() ? ` · ${escapeHtml(me.club.trim())}` : '';
    return `<div class="career-card-who"><span class="career-flag">${flag(me.nation)}</span> ${name}
        <div class="career-card-nation">${escapeHtml(nationName(me.nation))}${club}</div></div>
        <button class="menu-button small" data-action="profile">EDIT YOUR SKIER</button>`;
}

// The YOUR SKIER page: change your name, nationality and club
export function profilePageHtml(): string {
    const me = profile();
    const options = NATIONS.map(([code, name]) =>
        `<option value="${code}"${code === me.nation ? ' selected' : ''}>${flag(code)} ${escapeHtml(name)} (${code})</option>`).join('');
    return `
        <div class="menu-section">
            <div class="menu-heading">YOUR SKIER</div>
            <label class="profile-field"><span class="menu-label">Name</span>
                <input class="profile-input" data-profile="name" maxlength="24" placeholder="e.g. Sami Meier" value="${escapeHtml(me.name)}"></label>
            <label class="profile-field"><span class="menu-label">Nationality</span>
                <select class="profile-input" data-profile="nation">${options}</select></label>
            <label class="profile-field"><span class="menu-label">Ski club / home town</span>
                <input class="profile-input" data-profile="club" maxlength="28" placeholder="e.g. SC Zermatt" value="${escapeHtml(me.club)}"></label>
            <div class="career-help">Shown on your career card, at the top left, and on race results
            (as <span class="profile-preview">${escapeHtml(raceName())} · ${me.nation}</span>). Saved automatically.</div>
        </div>
        <button class="menu-button" data-action="career">BACK TO CAREER</button>`;
}

// A field on the YOUR SKIER page changed
export function setProfile(field: keyof Profile, value: string) {
    profile()[field] = value.slice(0, 28);
    save();
    refreshBadge();
    const preview = document.querySelector('.profile-preview');
    if (preview) preview.textContent = `${raceName()} · ${profile().nation}`;
}

// The career page in the pause menu, in tabs (menu.ts switches them):
// you and your stats, goals, races, sponsors, and your gear and homes
// (`life`: the gear, lift pass, homes and restaurants sections)
export function careerPageHtml(life = ''): string {
    const level = levelOf(career.reputation);
    const s = career.stats;
    const row = (label: string, value: string) => `<div class="menu-row"><div class="menu-label">${label}</div><div class="career-value">${value}</div></div>`;
    const opening = nextOpening();
    const toNext = level.level < LEVELS.length ? `${Math.max(0, level.next - career.reputation)} REP TO LEVEL ${level.level + 1}` : 'TOP LEVEL';
    const sections = (tab: CareerTab) => ratingSections.filter(r => r.tab === tab).map(r => r.html()).join('');
    const rows = allRaceRows();
    const won = rows.filter(r => career.races[r.id]?.place === 1).length;
    const tabs: [CareerTab, string, string][] = [
        ['overview', 'OVERVIEW', ''],
        ['goals', 'GOALS', ''],
        ['races', 'RACES', rows.length ? `${won}/${rows.length}` : ''],
        ['sponsors', 'SPONSORS', ''],
        ['life', 'GEAR & HOMES', ''],
        // (once there's fishing: unlocks.ts)
        ...(isOpen('fishing') ? [['fishing', 'FISHING', ''] as [CareerTab, string, string]] : [])
    ];
    const panels: Record<CareerTab, string> = {
        overview: `
            ${unlocksHtml()}
            ${sections('overview')}
            <div class="menu-section">
                <div class="menu-heading">STATS</div>
                ${row('Distance skied', `${(s.metres / 1000).toFixed(1)} km`)}
                ${row('Top speed', `${Math.round(s.topSpeed * 3.6)} km/h`)}
                ${row('Pistes discovered', String(career.pistes.length))}
                ${row('Lifts ridden', String(career.lifts.length))}
                ${row('Tricks landed', String(s.tricks))}
                ${row('Best trick', `${s.bestTrick} pts`)}
                ${row('Best skill chain', (s.bestChain ?? 0).toLocaleString('en-GB'))}
                ${row('Speed-flying flights', String(s.flights))}
                ${row('Jobs done', String(s.jobs))}
            </div>
            <div class="menu-section">
                <div class="menu-heading">HOW TO EARN</div>
                <div class="career-help">Win races, land tricks, ski kilometres, and discover pistes and lifts.
                Each level brings a sponsor bonus, better gear in the shops, and new things to do.</div>
                <button class="menu-button danger" data-action="new-career">START A NEW CAREER</button>
            </div>`,
        goals: sections('goals') + challengesHtml(),
        races: seasonHtml() + sections('races') + racesHtml(),
        sponsors: sponsors.html() || '<div class="menu-section"><div class="career-help">No sponsors yet: win races and climb the levels, and offers come in.</div></div>',
        life: life + sections('life'),
        fishing: sections('fishing')      // (fishingLog.ts)
    };
    return `
        <div class="career-card compact">
            <div class="career-card-top">
                <div>${whoHtml()}</div>
                <div class="career-card-money">${formatChf(career.chf)}</div>
            </div>
            <div class="career-card-line"><span class="career-card-title">LEVEL ${level.level} · ${level.title.toUpperCase()}</span><span class="career-card-next">${career.reputation} REP · ${toNext}</span></div>
            <div class="career-bar large"><span style="width:${Math.round(level.progress * 100)}%"></span></div>
            ${opening ? `<div class="career-opening">LEVEL ${opening.level} OPENS: ${opening.names.toUpperCase()}</div>` : ''}
        </div>
        <div class="menu-tabs" data-tabs="career">
            ${tabs.map(([id, label, count]) => `<button data-action="tab" data-tab="${id}">${label}${count ? ` <span>${count}</span>` : ''}</button>`).join('')}
        </div>
        ${tabs.map(([id]) => `<div class="tab-panel" data-tab="${id}">${panels[id] || '<div class="menu-section"><div class="career-help">Nothing here yet.</div></div>'}</div>`).join('')}`;
}

refreshBadge();
