import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen } from '../menu';
import { settings, type RaceDifficulty } from '../settings';
import { career, careerDuel, careerRace, earn, profile, raceName, formatChf, formatTime, levelOf, placeName, registerRaces, TOP_RACE_LEVEL, type RaceRow } from '../career';
import { addObstacle, findTreeCollision, removeObstacle, type TreeTrunk } from '../world/obstacles';
import { RaceFans } from './raceFans.ts';
import { prepareCrowd } from './raceCrowdSound.ts';
import { RivalRacer, Ghost, GhostRecorder } from './raceOpponents.ts';
import { RacePodium } from './racePodium.ts';
import { markReplay, startRaceReplay } from '../replay';
import { sponsorRace, updateSponsors } from './sponsors.ts';
import { setSeasonRaces, isNextEvent, nextEvent, seasonResult } from './season.ts';
import { STORY, met, placeStoryRival, updateStory, afterRace, afterGrudge, type StoryRival } from './rivalStory.ts';
import { applyMountainLight } from './terrainMaterial.ts';
import { trackMaterial } from '../materials';
import type { Difficulty } from '../world/maps';
import type { MacroMaps } from './macroMaps.ts';
import type { PisteShape, ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';
import { offerChallenge, hideOffer, challengeTarget, type Challenge } from '../challengeLink';
import { showTrick } from '../hud';
import { pickToday, medalFor, countTry, dayFinished, registerDayCourse, dayKey, copyShareText, shareText, MEDAL_NAMES, MEDAL_PACE, type Conditions, type Medal } from '../runOfTheDay';
import { decentRun, slowSnowFactor } from './raceReference.ts';
import { asIfHeldAt, holdClock, clockHeld } from '../dayClock';
import { asIfWeather, holdWeather } from '../weatherCycle';
import { slowSnowAlong } from '../snowConditions';
import { useStandardGear } from '../equipment';

// --------------------------------------------------
// RACES
// Real ski races on the resort's real pistes. As in a real race you
// start alone, against the clock: the other racers' times are on the
// board, and you have to beat them.
//
//   SLALOM         the tightest: short gates close together, quick turns
//   GIANT SLALOM   gates close together, left and right: turn, turn, turn
//   SUPER-G        gates further apart, faster, longer turns
//   DOWNHILL       the fastest: wide gates far apart, tuck and let it run
//
// At each race's start stands a little start house with a START banner,
// and at the bottom a finish arch. Ski up to the start and press ENTER.
// The course's gates are put up for your run. Pass between the two
// flags of every gate: a missed gate costs 5 seconds, and a second one
// disqualifies you.
//
// Bigger races open up as your career level rises (club race, regional
// cup, Swiss cup, FIS race, Swiss championships, Europa Cup, World Cup),
// with more prize money and faster rivals.
//
// Two ways to race (at the start):
//   ENTER / 1   RACE THE FIELD: against the clock, with your GHOST (your
//               best run on this course) skiing beside you
//   2           1V1 DUEL: the rival just above you on this race's
//               leaderboard skis the course with you, at the same time.
//               Beat them and you climb the board (and your head-to-head
//               record against them grows).
//   3           GRUDGE MATCH (at a story rival's own race, see
//               rivalStory.ts): you against them, for a big purse
// A race you've won stays up: race it again for a better time, or duel.
// --------------------------------------------------

type Discipline = 'slalom' | 'gs' | 'superg' | 'downhill';

const DISCIPLINE_NAMES: Record<Discipline, string> = { slalom: 'Slalom', gs: 'Giant slalom', superg: 'Super-G', downhill: 'Downhill' };

// How each discipline's course is set: metres to the first gate, metres
// between gates, how far left/right of the line they go, how wide they are
// (`measured`: a clean run by a good racer, against the simple model
// below; measured on real runs through the gates in the game)
// Each gate stands well out to its side of the line, the next one out to
// the other side, with a gap between them in the middle: you can't ski
// straight through, you turn round every one. (`measured` allows for
// the longer, curving line through them.)
const COURSE: Record<Discipline, { first: number; spacing: number; offset: number; width: number; speedCap: number; drag: number; measured: number }> = {
    // (slalom: further apart than a real one's 10-13 m, which the game's turns can't follow)
    slalom: { first: 25, spacing: 26, offset: 4, width: 5.5, speedCap: 15, drag: 0.0018, measured: 1.45 },
    gs: { first: 35, spacing: 36, offset: 6.5, width: 6, speedCap: 19, drag: 0.0016, measured: 1.31 },
    superg: { first: 50, spacing: 62, offset: 8, width: 7, speedCap: 26, drag: 0.0012, measured: 1.11 },
    downhill: { first: 70, spacing: 125, offset: 7, width: 9, speedCap: 34, drag: 0.0009, measured: 0.98 }
};
const GAP = 3;                      // metres: at least this gap in the middle, between a left and a right gate

const REPLAY_AFTER = 1.3;           // seconds after the finish before the TV replay
const MISSED_GATE = 5;              // seconds added for each gate missed
const DISQUALIFIED = 2;             // ...and this many missed: disqualified (as in a real race, where one is enough)
const FASTER = 0.94;                // the rivals: this much faster than the slots' paces say (made harder)
// From Normal up, the winner's time is set from a decent, clean run on each
// course, measured in the game (raceReference.ts): just slower than that in
// the first races, so a clean run wins narrowly, and faster in the big ones,
// which take better gear from the shops. By the race's level, 1 to 10.
// Never slower than the old times, though.
// (Easy keeps the old times: a perfect run by the simple model, times `pace`.)
const MARGIN = [1.03, 1.02, 0.99, 0.98, 0.96, 0.93, 0.91, 0.88, 0.87, 0.86];
// Slalom has its own: skiing it well takes practice, and a careful, clean run
// takes about a quarter longer than a decent one. In the small races the
// field is as mixed as in a real club race (`SLALOM_SPREAD`: times the usual
// gaps between the racers), so the careful run ends up in the middle of it;
// up the levels they get faster and closer together.
const SLALOM_MARGIN = [1.1, 1.08, 1.06, 1.03, 1, 0.96, 0.92, 0.88, 0.87, 0.86];
const SLALOM_SPREAD = [4.5, 4.2, 3.8, 3.2, 2.6, 2.2, 1.8, 1.4, 1, 1];
const START_REACH = 14;             // metres: this close to a start you can enter
const OFF_COURSE = 70;              // metres from the line: out of the race
const IDLE_LIMIT = 25;              // seconds standing still: out of the race
const COUNTDOWN = 3.5;              // seconds from ENTER to GO
const RETRY_COUNTDOWN = 0.6;        // ...and starting again with R: straight back into it
const DAY_LEVEL = 6;                // the Run of the Day: from the races up to this level
const START_CLEAR = 40;             // metres below the start with nothing to hit near the line
const START_ROOM = 3;               // ...within this many metres of it (a lift tower, a tree, a hut)
// The least average gradient (drop per metre) for each kind of race
const MIN_GRADE: Record<Discipline, number> = { slalom: 0.08, gs: 0.08, superg: 0.13, downhill: 0.12 };
// No flat (or uphill) run-up to the start: it moves down the line until
// the first metres fall properly, the next 20 m at least 6% and the next
// 80 m at least 10% (moving no more than FLAT_MAX of the course)
const FLAT_CHECKS: [number, number][] = [[20, 0.06], [80, 0.1]];
const FLAT_MAX = 0.3;
// From level 11 (elite) the World Cup field is this much faster per level
export const ELITE_PACE = 0.006;
const ELITE_FROM = 8;               // ...in the World Cup races (this level and up)
// A race you've raced before: this share of its reputation (times the difficulty's ×)
const REPEAT_REP = 0.15;
// Live splits: timing points down the course (as on TV), and the gap
// under the clock (you against the leader, or your rival in a duel)
const SPLITS: Record<Discipline, number> = { slalom: 3, gs: 3, superg: 4, downhill: 4 };
const SPLIT_SHOWN = 4;              // seconds a split stays on screen
const LIVE_FROM = 30;               // metres down before the live gap shows (the start is too noisy)
const SPLITS_KEY = 'alpine.splits.v1.';     // your best run's split times on each course
// The racing line: blue dye on the snow (as on a real race course),
// through each gate close to its inner pole
const DYE_STEP = 1;               // metres between its points
const DYE_HALF = 0.13;              // half its width (soft edges to twice that)
const DYE_BEFORE = 14;              // metres of it above each gate (at most)
const DYE_AFTER = 5;                // ...and below it
const DYE_LIFT = 0.035;             // above the snow (no flickering)
const DYE: RGB = [70, 94, 128];     // how it tints the snow (128: not at all): blue
const DUEL_PRIZE = 0.3;             // a first duel win over a rival on a course: this share of the race's prize and reputation
const DUEL_REPEAT = 0.08;           // ...beating them there again
const RIVAL_SPREAD = 0.008;         // the rival's time from run to run (about ±0.8%)
const RIVAL_FALLS = 0.05;           // the chance they go down

type Mode = 'field' | 'duel' | 'grudge';

// The menu's race difficulty: how fast the other racers are (their times
// times `time`), and how much more (or less) the prizes pay
export const DIFFICULTY: Record<RaceDifficulty, { time: number; pay: number; label: string }> = {
    easy: { time: 1.06, pay: 0.75, label: 'Easy' },
    normal: { time: 1, pay: 1, label: 'Normal' },
    hard: { time: 0.95, pay: 1.25, label: 'Hard' },
    pro: { time: 0.91, pay: 1.5, label: 'Pro' },
    legend: { time: 0.87, pay: 2, label: 'Legend' }
};

// The races: one slot each, filled with the best piste for it
interface Slot { title: string; discipline: Discipline; levels: Difficulty[]; minLength: number; maxLength: number; level: number; pace: number; prize: number; reputation: number }
// (`pace`: the winner's time against a good clean run on rental gear;
// the big races are only won with better gear from the shops)
const SLOTS: Slot[] = [
    { title: 'CLUB RACE', discipline: 'gs', levels: ['blue'], minLength: 550, maxLength: 1100, level: 1, pace: 1.25, prize: 150, reputation: 120 },
    { title: 'CLUB RACE', discipline: 'gs', levels: ['blue', 'red'], minLength: 550, maxLength: 1200, level: 1, pace: 1.22, prize: 180, reputation: 140 },
    { title: 'REGIONAL CUP', discipline: 'superg', levels: ['blue', 'red'], minLength: 900, maxLength: 1800, level: 2, pace: 1.16, prize: 350, reputation: 260 },
    { title: 'REGIONAL CUP', discipline: 'gs', levels: ['red'], minLength: 600, maxLength: 1300, level: 3, pace: 1.13, prize: 450, reputation: 340 },
    { title: 'FIS RACE', discipline: 'superg', levels: ['red', 'black'], minLength: 1100, maxLength: 2200, level: 4, pace: 1.09, prize: 800, reputation: 550 },
    { title: 'FIS RACE', discipline: 'downhill', levels: ['red', 'blue'], minLength: 1500, maxLength: 3000, level: 5, pace: 1.06, prize: 1100, reputation: 750 },
    { title: 'EUROPA CUP', discipline: 'gs', levels: ['black', 'red'], minLength: 650, maxLength: 1400, level: 6, pace: 1.0, prize: 1800, reputation: 1100 },
    { title: 'EUROPA CUP', discipline: 'superg', levels: ['black', 'red'], minLength: 1200, maxLength: 2600, level: 7, pace: 0.97, prize: 2600, reputation: 1500 },
    { title: 'WORLD CUP', discipline: 'gs', levels: ['black', 'red'], minLength: 700, maxLength: 1500, level: 8, pace: 0.94, prize: 5000, reputation: 2400 },
    { title: 'WORLD CUP', discipline: 'downhill', levels: ['black', 'red'], minLength: 2000, maxLength: 4000, level: 9, pace: 0.91, prize: 8000, reputation: 3500 },
    // (more, added later: after the first ten, so those keep their pistes)
    { title: 'CLUB RACE', discipline: 'slalom', levels: ['blue'], minLength: 350, maxLength: 750, level: 1, pace: 1.28, prize: 120, reputation: 100 },
    { title: 'CLUB RACE', discipline: 'superg', levels: ['blue'], minLength: 800, maxLength: 1500, level: 1, pace: 1.24, prize: 160, reputation: 130 },
    { title: 'CLUB CHAMPIONSHIP', discipline: 'gs', levels: ['blue', 'red'], minLength: 600, maxLength: 1200, level: 2, pace: 1.2, prize: 260, reputation: 200 },
    { title: 'REGIONAL CUP', discipline: 'slalom', levels: ['red', 'blue'], minLength: 400, maxLength: 850, level: 2, pace: 1.18, prize: 300, reputation: 230 },
    { title: 'REGIONAL CUP', discipline: 'downhill', levels: ['red', 'blue'], minLength: 1400, maxLength: 2600, level: 3, pace: 1.14, prize: 500, reputation: 380 },
    { title: 'SWISS CUP', discipline: 'gs', levels: ['red'], minLength: 650, maxLength: 1300, level: 4, pace: 1.1, prize: 700, reputation: 480 },
    { title: 'SWISS CUP', discipline: 'slalom', levels: ['red', 'black'], minLength: 450, maxLength: 900, level: 4, pace: 1.1, prize: 650, reputation: 460 },
    { title: 'FIS RACE', discipline: 'gs', levels: ['red', 'black'], minLength: 700, maxLength: 1400, level: 5, pace: 1.06, prize: 950, reputation: 650 },
    { title: 'SWISS CHAMPIONSHIPS', discipline: 'superg', levels: ['red', 'black'], minLength: 1200, maxLength: 2400, level: 6, pace: 1.02, prize: 1500, reputation: 950 },
    { title: 'SWISS CHAMPIONSHIPS', discipline: 'downhill', levels: ['red', 'black'], minLength: 1800, maxLength: 3500, level: 6, pace: 1.01, prize: 1700, reputation: 1050 },
    { title: 'EUROPA CUP', discipline: 'slalom', levels: ['black', 'red'], minLength: 450, maxLength: 950, level: 7, pace: 0.98, prize: 2200, reputation: 1300 },
    { title: 'EUROPA CUP', discipline: 'downhill', levels: ['black', 'red'], minLength: 2000, maxLength: 3800, level: 8, pace: 0.96, prize: 3000, reputation: 1700 },
    { title: 'WORLD CUP', discipline: 'slalom', levels: ['black', 'red'], minLength: 500, maxLength: 1000, level: 8, pace: 0.95, prize: 4500, reputation: 2200 },
    { title: 'WORLD CUP', discipline: 'superg', levels: ['black', 'red'], minLength: 1500, maxLength: 3000, level: 9, pace: 0.93, prize: 6500, reputation: 3000 },
    { title: 'WORLD CUP FINAL', discipline: 'gs', levels: ['black', 'red'], minLength: 700, maxLength: 1500, level: 10, pace: 0.9, prize: 10000, reputation: 4500 }
];
// Prize money and reputation by finishing place (share of the slot's)
const PLACE_SHARE = [1, 0.6, 0.4, 0.25, 0.2, 0.15, 0.12, 0.1, 0.08, 0.06];

// The other racers (made up), with their country
const RIVALS: [string, string][] = [
    ['L. Brunner', 'SUI'], ['M. Aebischer', 'SUI'], ['N. Zurbriggen', 'SUI'], ['J. Imboden', 'SUI'], ['S. Perren', 'SUI'],
    ['F. Hofer', 'AUT'], ['T. Gruber', 'AUT'], ['K. Steiner', 'AUT'], ['P. Moretti', 'ITA'], ['A. Colombo', 'ITA'],
    ['L. Durand', 'FRA'], ['Th. Garnier', 'FRA'], ['E. Lindqvist', 'SWE'], ['O. Haugen', 'NOR'], ['H. Solberg', 'NOR'],
    ['B. Weiss', 'GER'], ['C. McAllister', 'CAN'], ['R. Novak', 'SLO'], ['D. Kowalski', 'POL'], ['J. Walker', 'USA']
];
const FIELD = 9;                    // rivals in each race

interface Gate {
    along: number;                  // metres down the course
    offset: number;                 // metres right of the line
    width: number;                  // between the inner poles
    red: boolean;
    x: number; z: number;           // the gate's middle
    rx: number; rz: number;         // the course's right there
    result: 'ahead' | 'passed' | 'missed';
}

interface Race {
    id: string;
    slot: Slot;
    name: string;                   // the piste's name
    line: Point[];
    along: number[];
    halves: number[];               // the piste's half-width at each point
    length: number;
    drop: number;
    start: { x: number; z: number; heading: number };
    gates: Gate[];
    ideal: number[];                // a perfect run's time at each point of the line
    field: { name: string; nation: string; time: number; base: number }[];   // the rivals, fastest first (`base`: their time on Normal)
    venue: pc.Entity;
    banners: pc.Entity;             // the START banner, the finish arch, the timing board: only up for your run
    posts: { x: number; z: number; radius: number; name: string }[];    // (their posts, solid while up)
    solidPosts: TreeTrunk[];
    course: pc.Entity | null;       // the gates, put up for your run
    dye: pc.Entity | null;          // the racing line, put up with them
    house: TreeTrunk | null;        // (the start house, solid)
}

const CLOSED_MARGIN = 25;          // metres beside the piste that are kept clear while you race

type State = 'idle' | 'countdown' | 'running' | 'finished';

export class ResortRaces {
    readonly races: Race[] = [];
    private readonly ground: ResortGround;
    private readonly plain: pc.StandardMaterial;
    private readonly banners = new Map<string, pc.StandardMaterial>();
    private readonly fans: RaceFans;
    private state: State = 'idle';
    private race: Race | null = null;
    private time = 0;               // seconds since GO (or of the countdown)
    private penalty = 0;
    private progress = 0;           // metres down the course
    private lateral = 0;            // metres right of the line
    private segment = 1;            // the line's piece you're on
    private idle = 0;
    private nextGate = 0;
    private finishTime = 0;
    private keys = { enter: false, duel: false, grudge: false, close: false, restart: false };
    private quitting = false;           // the QUIT button was clicked
    private readonly hud: HTMLDivElement;
    private readonly hint: HTMLDivElement;
    private readonly results: HTMLDivElement;
    private readonly podium: RacePodium;
    private replayIn = 0;               // seconds after the finish before the TV replay
    private afterReplay: (() => void) | null = null;    // then: the podium or the results board
    private splitTimer = 0;
    private lastHint = '';
    private retry: Race | null = null;     // the race just lost: R tries it again
    private retryTimer = 0;
    private retryMode: Mode = 'field';
    private mode: Mode = 'field';
    private readonly rival: RivalRacer;
    private readonly ghost: Ghost;
    private readonly recorder = new GhostRecorder();
    private ghostTime = 0;              // your ghost's time on this course (0: no ghost)
    private friend: Challenge | null = null;    // a friend's run to beat (a challenge link: challengeLink.ts)
    private splitAt: number[] = [];     // metres down the course of each timing point
    private nextSplit = 0;
    private splitLog: { time: number; diff: number; rank: number; best: number | null }[] = [];
    private bestSplits: number[] | null = null;     // your best run's times there
    private splitBoxTimer = 0;
    private lastLive = '';

    constructor(ground: ResortGround, macro: MacroMaps) {
        this.ground = ground;
        this.plain = new pc.StandardMaterial();
        this.plain.diffuseVertexColor = true;
        this.plain.useMetalness = true;
        this.plain.metalness = 0;
        this.plain.gloss = 0.35;
        applyMountainLight(this.plain, macro);
        this.plain.update();
        for (const text of ['START', 'FINISH']) this.banners.set(text, bannerMaterial(text, macro));
        this.fans = new RaceFans(ground, macro);

        this.chooseRaces();
        this.applyDifficulty();
        const won = this.races.filter(r => career.races[r.id]?.place === 1);
        for (const race of this.races) this.buildVenue(race);
        setSeasonRaces(this.races);
        this.rival = new RivalRacer(ground);
        this.ghost = new Ghost(ground);

        // On screen: the clock (top), messages (bottom), the results board
        const hudRoot = document.querySelector('#hud')!;
        this.hud = document.createElement('div');
        this.hud.className = 'race-hud';
        (document.querySelector('#topSlot') ?? hudRoot).appendChild(this.hud);     // (in the top column: hud.ts)
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint';
        hudRoot.appendChild(this.hint);
        this.results = document.createElement('div');
        this.results.className = 'race-results';
        hudRoot.appendChild(this.results);
        this.podium = new RacePodium(ground, macro, hudRoot);

        window.addEventListener('keydown', event => {
            if (isMenuOpen() || event.repeat) return;
            const key = event.key.toLowerCase();
            if (key === 'enter' || key === '1') this.keys.enter = true;
            if (key === '2') this.keys.duel = true;
            if (key === '3') this.keys.grudge = true;
            if (key === 'x') this.keys.close = true;
            if (key === 'r') this.keys.restart = true;
        });

        // QUIT: leave the race (the button, or X)
        // (no keyboard focus on it: SPACE must not press it again)
        this.hud.addEventListener('mousedown', event => event.preventDefault());
        this.hud.addEventListener('click', event => {
            if ((event.target as HTMLElement).closest('.race-quit')) this.quitting = true;
        });

        this.results.addEventListener('click', event => {
            const share = (event.target as HTMLElement).closest<HTMLElement>('[data-share]');
            if (share) void this.shareDay(share);
        });
        registerDayCourse(() => {
            const day = this.today();
            return day ? `${DISCIPLINE_NAMES[day.race.slot.discipline].toUpperCase()} · ${escapeText(day.race.name.toUpperCase())}` : '';
        });

        registerRaces({
            rows: () => this.races.map(r => this.row(r)),
            go: id => {
                const race = this.races.find(r => r.id === id);
                if (race) this.goToStart(race);
            }
        });
        console.log(`ALPINE: ${this.races.length} races (${won.length} won): ${this.races.map(r => `${r.slot.title} ${DISCIPLINE_NAMES[r.slot.discipline]} on ${r.name} (${Math.round(r.length)} m, ideal ${r.ideal[r.ideal.length - 1].toFixed(1)} s)`).join('; ')}`);
    }

    // The rivals' times for the menu's difficulty
    private difficulty: RaceDifficulty | '' = '';
    private eliteLevel = 0;
    private applyDifficulty() {
        const level = levelOf(career.reputation).level;
        if (settings.raceDifficulty === this.difficulty && level === this.eliteLevel) return;
        this.difficulty = settings.raceDifficulty;
        this.eliteLevel = level;
        const k = (DIFFICULTY[this.difficulty] ?? DIFFICULTY.normal).time;
        // (at the elite levels the World Cup field raises its game against you)
        const elite = 1 - ELITE_PACE * Math.max(0, level - TOP_RACE_LEVEL);
        for (const race of this.races) {
            const e = race.slot.level >= ELITE_FROM ? elite : 1;
            const perfect = race.ideal[race.ideal.length - 1];
            const slalom = race.slot.discipline === 'slalom', easy = this.difficulty === 'easy', first = race.field[0].base;
            const at = Math.min(MARGIN.length, race.slot.level) - 1;
            const closer = easy ? 1 : Math.min(1, decentRun(race.id, race.slot.discipline) * perfect * (slalom ? SLALOM_MARGIN : MARGIN)[at] / first);
            const spread = slalom && !easy ? SLALOM_SPREAD[at] : 1;
            for (const f of race.field) f.time = (first + (f.base - first) * spread) * k * e * closer;
        }
    }

    // For the career page and the piste map
    row(r: Race): RaceRow {
        return {
            id: r.id,
            title: r.slot.title,
            name: `${DISCIPLINE_NAMES[r.slot.discipline]} · ${r.name}`,
            detail: `${(r.length / 1000).toFixed(1)} km · ${Math.round(r.drop)} m drop · ${r.gates.length} gates · win ${formatChf(r.slot.prize)}`,
            level: r.slot.level,
            board: r.field
        };
    }

    // ---------- THE RUN OF THE DAY (runOfTheDay.ts) ----------
    // The day's course as a race of its own: the medals are its field, so
    // the splits and the live gap are against gold

    private day: { key: string; race: Race; from: Race; slower: number; conditions: Conditions } | null = null;

    private today(): NonNullable<ResortRaces['day']> | null {
        if (this.day?.key === dayKey()) return this.day;
        if (this.day && this.race === this.day.race) return this.day;       // (midnight during a run: finish it first)
        const list = this.races.filter(r => r.slot.level <= DAY_LEVEL);
        if (!list.length) return null;
        const pick = pickToday(list.map(r => r.id));
        const from = list.find(r => r.id === pick.id)!;
        const slower = this.daySnow(from, pick.conditions);
        const perfect = this.reference(from) * slower;
        const field = ([3, 2, 1] as const).map(m => ({ name: MEDAL_NAMES[m], nation: '', time: perfect * MEDAL_PACE[m], base: perfect * MEDAL_PACE[m] }));
        const key = dayKey();
        // (only the day's own ghost and splits are kept: yesterday's go)
        try {
            for (const k of Object.keys(localStorage)) if (k.includes('day-2') && k.startsWith('alpine.') && !k.includes(`day-${key}`)) localStorage.removeItem(k);
        } catch { /* no storage */ }
        this.day = { key, from, slower, conditions: pick.conditions, race: { ...from, id: `day-${key}`, field, gates: from.gates.map(g => ({ ...g })), solidPosts: [], course: null, dye: null } };
        return this.day;
    }

    // A decent, clean run on this course, in seconds
    private reference(race: Race): number {
        const day = race === this.day?.race ? this.day : null;
        return decentRun(day?.from.id ?? race.id, race.slot.discipline) * race.ideal[race.ideal.length - 1] * (day?.slower ?? 1);
    }

    // How much longer that run takes in the day's snow (1 = no longer).
    // Worked out from the day's own conditions, to whole percents, so the
    // medal times are the same for everyone
    private daySnow(race: Race, c: Conditions): number {
        const slowness = asIfHeldAt(c.minutes, () => asIfWeather(c, () => slowSnowAlong(race.line)));
        return Math.round(slowSnowFactor(race.slot.discipline, slowness) * 100) / 100;
    }

    private isDay(race: Race | null): boolean {
        return !!race && race === this.day?.race;
    }

    startRunOfTheDay(): boolean {
        const day = this.today();
        if (!day) return false;
        this.abandon('');
        this.begin(day.race, 'field');
        return true;
    }

    // The day's light, weather, snow and standard skis, while you race it
    private holdDay(on: boolean) {
        const c = this.day?.conditions;
        if (on && c) {
            if (clockHeld()) return;
            holdClock(c.minutes);
            holdWeather(c);
            useStandardGear(true);
        } else if (clockHeld()) {
            holdClock(null);
            holdWeather(null);
            useStandardGear(false);
        }
    }

    private finishDay(race: Race, time: number) {
        const perfect = this.reference(race);
        const medal = medalFor(time, perfect);
        // each part of the course (between the splits) on its own: whose pace?
        const sections = this.sections(race, time).map(s => medalFor(s.yours, s.ideal * perfect));
        const { best, result } = dayFinished(time, medal, sections);
        const missed = race.gates.filter(g => g.result === 'missed').length;
        if (!missed) this.recorder.saveIfBest(race.id, time);
        const next = medal < 3 ? race.field[2 - medal] : null;
        const board = race.field.map(f => `<div class="race-board-row"><span class="race-board-place"></span><span class="race-board-name">${f.name}</span><span class="race-board-nation"></span><span class="race-board-time">${formatTime(f.time)}</span><span class="race-board-gap">${time <= f.time ? '✓' : `+${(time - f.time).toFixed(2)}`}</span></div>`).join('');
        this.results.innerHTML = `
            <div class="race-results-title">RUN OF THE DAY · ${DISCIPLINE_NAMES[race.slot.discipline].toUpperCase()}</div>
            <div class="race-results-piste">${race.name}</div>
            <div class="race-results-place place-${medal ? 4 - medal : 4}">${medal ? MEDAL_NAMES[medal] : 'NO MEDAL YET'}</div>
            <div class="race-results-time">${formatTime(time)}${missed ? `<span> incl. ${missed} missed gate${missed > 1 ? 's' : ''} (+${(missed * MISSED_GATE).toFixed(2)})</span>` : ''}${best && result.tries > 1 ? '<span> · YOUR BEST TODAY</span>' : ''}</div>
            ${this.closeLines(race, time, next ? `${(time - next.time).toFixed(2)} S FROM ${next.name}` : 'GOLD: CAN YOUR FRIENDS DO IT?')}
            <div class="race-board">${board}</div>
            <div class="race-results-prize">TRY ${result.tries} TODAY · BEST ${formatTime(result.best)}</div>
            <button class="race-share" data-share>COPY RESULT TO SHARE</button>
            <div class="race-results-keys">R TRY AGAIN  ·  X CLOSE</div>`;
        this.hud.classList.remove('open');
        this.results.classList.add('open');
    }

    private async shareDay(button: HTMLElement) {
        if (await copyShareText()) { button.textContent = 'COPIED · PASTE IT ANYWHERE'; return; }
        // (the browser won't copy: shown to copy by hand)
        const box = document.createElement('textarea');
        box.className = 'race-share-text';
        box.readOnly = true;
        box.value = shareText();
        button.replaceWith(box);
        box.focus();
        box.select();
    }

    // ---------- HOW CLOSE, AND WHERE ----------

    // Each part of the course between two timing points: your time for it,
    // and how much of a perfect run it is (0..1)
    private sections(race: Race, total: number): { yours: number; ideal: number }[] {
        const marks = [...this.splitLog.map((s, k) => ({ at: this.splitAt[k], time: s.time })), { at: race.length, time: total }];
        let time = 0, share = 0;
        return marks.map(m => {
            const to = this.idealShare(race, Math.min(m.at, race.length));
            const part = { yours: m.time - time, ideal: to - share };
            time = m.time;
            share = to;
            return part;
        });
    }

    // Two lines for the results: the gap to the next one up, and the part
    // of the course where the most time went (against the winner's pace)
    private closeLines(race: Race, time: number, gap: string): string {
        const lead = race.field[0].time;
        const lost = this.sections(race, time).map((s, k) => ({ k, by: s.yours - s.ideal * lead }));
        const worst = lost.slice().sort((a, b) => b.by - a.by)[0];
        const where = ['THE TOP', 'THE MIDDLE', 'THE BOTTOM'][lost.length < 3 ? (worst?.k ? 2 : 0) : worst.k === 0 ? 0 : worst.k === lost.length - 1 ? 2 : 1];
        const line = worst && worst.by > 0.05 ? `MOST TIME LOST: ${where} OF THE COURSE (PART ${worst.k + 1} OF ${lost.length}, +${worst.by.toFixed(2)} S)` : '';
        return `<div class="race-close">${gap ? `<b>${gap}</b>` : ''}${line ? `<span>${line}</span>` : ''}</div>`;
    }

    // A challenge link: straight to its start, their time (and ghost) to beat
    acceptChallenge(c: Challenge): boolean {
        const race = this.races.find(r => r.id === c.id);
        if (!race) return false;
        this.friend = c;
        this.goToStart(race);
        showTrick(`BEAT ${c.name.toUpperCase()}: ${challengeTarget(c, formatTime)} · ENTER TO START`, 8);
        return true;
    }

    // Put you at a race's start (from the map or the career page)
    goToStart(race: Race) {
        this.abandon('');
        placePlayer(race.start.x, race.start.z, race.start.heading);
        resetSkiTracks();
        snapCamera();
    }

    // ---------- CHOOSING THE COURSES ----------

    private chooseRaces() {
        const g = this.ground;
        // every groomed piste line, running downhill, without climbs
        const candidates: { shape: PisteShape; line: Point[]; along: number[]; halves: number[]; length: number }[] = [];
        for (const shape of g.shapes) {
            if (shape.piste.area || !shape.groomed || shape.points.length < 3 || shape.info.difficulty === 'sled') continue;
            let line = shape.points.slice(), halves = shape.halves.slice();
            const total = shape.along[shape.along.length - 1];
            if (total < 500) continue;
            if (g.baseHeight(line[0][0], line[0][1]) < g.baseHeight(line[line.length - 1][0], line[line.length - 1][1])) {
                line = line.reverse();
                halves = halves.reverse();
            }
            const along = [0];
            for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
            candidates.push({ shape, line, along, halves, length: total });
        }
        const used = new Set<PisteShape>();
        const starts: Point[] = [];
        SLOTS.forEach((slot, index) => {
            let best: { score: number; c: typeof candidates[number]; cut: number } | null = null;
            for (const pass of [0, 1]) {
                for (const c of candidates) {
                    if (used.has(c.shape) || c.length < slot.minLength) continue;
                    // (first the right colour of piste; else any)
                    if (pass === 0 && !slot.levels.includes(c.shape.info.difficulty)) continue;
                    if (pass === 1 && (c.shape.info.difficulty === 'green' || c.shape.info.difficulty === 'park')) continue;
                    if (starts.some(([x, z]) => Math.hypot(x - c.line[0][0], z - c.line[0][1]) < 250)) continue;
                    const cut = Math.min(c.length, slot.maxLength);
                    const course = cutLine(c.line, c.along, cut);
                    // no climbs (you'd have to skate up them)
                    let climb = 0, worst = 0, lowest = Infinity;
                    for (const [x, z] of course) {
                        const h = g.baseHeight(x, z);
                        if (h > lowest) worst = Math.max(worst, h - lowest);
                        lowest = Math.min(lowest, h);
                        climb = worst;
                    }
                    if (climb > 6) continue;
                    const drop = g.baseHeight(course[0][0], course[0][1]) - g.baseHeight(course[course.length - 1][0], course[course.length - 1][1]);
                    // (speed races need a steep enough piste: on a gentle one you're
                    // poling along at 25 km/h)
                    if (drop / cut < MIN_GRADE[slot.discipline]) continue;
                    // GS courses need width for their turns
                    const narrow = Math.min(...c.halves.slice(1));
                    if (slot.discipline !== 'downhill' && narrow < 7) continue;
                    if (!g.hasRoom(course[0][0], course[0][1])) continue;
                    const score = drop * (slot.discipline === 'gs' ? 1 + Math.min(1, drop / cut) : 1) + (c.shape.info.name ? 60 : 0);
                    if (!best || score > best.score) best = { score, c, cut };
                }
                if (best) break;
            }
            if (!best) return;
            used.add(best.c.shape);
            const race = this.makeRace(slot, index, best.c, best.cut);
            starts.push(race.line[0]);
            this.races.push(race);
        });
    }

    private makeRace(slot: Slot, index: number, c: { shape: PisteShape; line: Point[]; along: number[]; halves: number[] }, cut: number): Race {
        const g = this.ground;
        const fine = resample(cutLine(c.line, c.along, cut), 2);
        // The start: where the piste's line begins on the map may be right
        // on a lift tower or among trees. Moved down the line until the
        // first metres of the course are clear.
        const blocked = (i: number) => {
            for (let j = i; j < fine.points.length && fine.along[j] - fine.along[i] < START_CLEAR; j++) {
                if (findTreeCollision(fine.points[j][0], fine.points[j][1], START_ROOM)) return true;
            }
            return false;
        };
        let first = 0;
        while (first < fine.points.length - 1 && fine.along[first] < fine.along[fine.along.length - 1] * 0.25 && blocked(first)) first++;
        if (first > 0) {
            fine.points = fine.points.slice(first);
            fine.along = fine.along.slice(first).map(a => a - fine.along[first]);
        }
        // No flat run-up: start where the slope does (on a gentle first
        // stretch you'd only be skating), if the course stays long enough
        const falls = (i: number) => FLAT_CHECKS.every(([look, grade]) => {
            const j = fine.along.findIndex(a => a >= fine.along[i] + look);
            if (j < 0) return true;
            return g.baseHeight(fine.points[i][0], fine.points[i][1]) - g.baseHeight(fine.points[j][0], fine.points[j][1]) >= grade * (fine.along[j] - fine.along[i]);
        });
        const total = fine.along[fine.along.length - 1];
        let flat = 0;
        if (!falls(0)) {
            while (flat < fine.points.length - 1 && fine.along[flat] < total * FLAT_MAX && total - fine.along[flat] > slot.minLength &&
                (!falls(flat) || blocked(flat))) flat++;
        }
        // (it ends up on a stretch that's blocked or too short: keep the start as it was)
        if (flat > 0 && falls(flat) && !blocked(flat)) {
            fine.points = fine.points.slice(flat);
            fine.along = fine.along.slice(flat).map(a => a - fine.along[flat]);
        }
        // (and it finishes before anything standing on the line, a lift
        // station say, if the course is still long enough)
        const hit = fine.points.findIndex(([x, z]) => !!findTreeCollision(x, z, 1.5));
        if (hit > 0) {
            const end = fine.along[hit] - START_CLEAR;
            let last = fine.along.findIndex(a => a > end);
            if (last < 0) last = fine.along.length;
            if (end > Math.min(slot.minLength, 400)) {
                fine.points = fine.points.slice(0, last);
                fine.along = fine.along.slice(0, last);
            }
        }
        const line = fine.points, along = fine.along;
        const halves = line.map(([x, z]) => halfAt(c.line, c.halves, x, z));
        const length = along[along.length - 1];
        const drop = g.baseHeight(line[0][0], line[0][1]) - g.baseHeight(line[line.length - 1][0], line[line.length - 1][1]);
        const random = seeded(c.shape.piste.id + index * 7919);

        // the gates
        const set = COURSE[slot.discipline];
        const gates: Gate[] = [];
        let side = random() < 0.5 ? 1 : -1;
        for (let d = set.first; d < length - 30; d += set.spacing * (0.88 + random() * 0.24)) {
            const p = pointAt(line, along, d);
            const half = halfAt(c.line, c.halves, p.x, p.z);
            // (on a narrow piste the gates get narrower, not closer to
            // the middle: the gap between left and right stays)
            const room = Math.max(GAP / 2 + 3, half - 2);           // from the line to the outer pole
            const width = Math.min(set.width, room - GAP / 2);
            const out = set.offset * (0.8 + random() * 0.3);       // (not all in a row)
            const offset = side * Math.max(GAP / 2 + width / 2, Math.min(out, room - width / 2));
            gates.push({
                along: d, offset, width, red: slot.discipline === 'downhill' || gates.length % 2 === 0,
                x: p.x + p.rx * offset, z: p.z + p.rz * offset, rx: p.rx, rz: p.rz, result: 'ahead'
            });
            side = -side;
        }

        // A perfect run: gravity down the slope, snow friction, air
        // resistance, and no faster than the turns allow
        const ideal = [0];
        let v = 4;
        for (let i = 1; i < line.length; i++) {
            const ds = along[i] - along[i - 1];
            const fall = g.baseHeight(line[i - 1][0], line[i - 1][1]) - g.baseHeight(line[i][0], line[i][1]);
            const slope = Math.hypot(ds, fall) || 1;
            const a = 9.81 * fall / slope - 0.045 * 9.81 * ds / slope - set.drag * v * v;
            // (how sharply the line bends here)
            const a0 = line[Math.max(0, i - 6)], a1 = line[i], a2 = line[Math.min(line.length - 1, i + 6)];
            const bend = Math.abs(angleBetween(a1[0] - a0[0], a1[1] - a0[1], a2[0] - a1[0], a2[1] - a1[1]));
            const radius = bend > 0.01 ? 12 / bend : Infinity;
            const cap = Math.min(set.speedCap, Math.sqrt(9 * radius));
            const next = Math.sqrt(Math.max(16, v * v + 2 * a * ds));
            const nv = Math.min(cap, next);
            ideal.push(ideal[i - 1] + set.measured * 2 * ds / (v + nv));
            v = nv;
        }
        // The rivals: the winner's pace for this level of race, the rest behind
        const winner = ideal[ideal.length - 1] * slot.pace * FASTER;
        const names = RIVALS.slice();
        const field: Race['field'] = [];
        let t = winner;
        for (let k = 0; k < FIELD; k++) {
            const [name, nation] = names.splice(Math.floor(random() * names.length), 1)[0];
            field.push({ name, nation, time: t, base: t });
            // (a tight field: the podium is close behind the winner)
            t += (0.05 + random() * 0.55) * winner / 60;
        }
        // (the rival of this stage of your career is in it: see rivalStory.ts)
        placeStoryRival(field, slot.level, RIVALS);

        const start = { x: line[0][0], z: line[0][1], heading: Math.atan2(line[Math.min(8, line.length - 1)][0] - line[0][0], line[Math.min(8, line.length - 1)][1] - line[0][1]) * 180 / Math.PI };
        const venue = new pc.Entity('Race venue');
        app.root.addChild(venue);
        const banners = new pc.Entity('Race banners');
        banners.enabled = false;
        venue.addChild(banners);
        return {
            id: `${slot.discipline}-${c.shape.piste.id}`,
            slot, name: c.shape.info.name || c.shape.piste.ref || 'Piste',
            line, along, halves, length, drop, start, gates, ideal, field, venue, banners, posts: [], solidPosts: [], course: null, dye: null, house: null
        };
    }

    // ---------- THE START HOUSE, THE FINISH ARCH, THE GATES ----------

    private buildVenue(race: Race) {
        const g = this.ground;
        const solid = new MeshBuilder();
        const dressing = new MeshBuilder();      // (only up while you race)
        const start = new MeshBuilder();
        const finish = new MeshBuilder();
        const at = (i: number) => {
            const j = Math.min(race.line.length - 2, Math.max(0, i));
            const [ax, az] = race.line[j], [bx, bz] = race.line[j + 1];
            const l = Math.hypot(bx - ax, bz - az) || 1;
            return { x: race.line[Math.max(0, Math.min(race.line.length - 1, i))][0], z: race.line[Math.max(0, Math.min(race.line.length - 1, i))][1], dx: (bx - ax) / l, dz: (bz - az) / l };
        };
        const WOOD: RGB = [120, 82, 50], ROOF: RGB = [60, 62, 66], POST: RGB = [40, 40, 44], TIMING: RGB = [30, 32, 36];

        // the start house: a little wooden hut beside the start (not
        // behind it: the camera is there)
        const s = at(0);
        const rx = -s.dz, rz = s.dx;
        const half = Math.min(6, (race.halves[0] || 6) - 0.5);
        // (on whichever side has room for it)
        const houseAt = (side: number) => ({ x: s.x + rx * (half + 3.5) * side - s.dx * 1.5, z: s.z + rz * (half + 3.5) * side - s.dz * 1.5 });
        let spot = houseAt(1);
        if (findTreeCollision(spot.x, spot.z, 2.6) && !findTreeCollision(houseAt(-1).x, houseAt(-1).z, 2.6)) spot = houseAt(-1);
        const hx = spot.x, hz = spot.z, hy = g.surfaceHeight(hx, hz);
        const yaw = Math.atan2(s.dx, s.dz) * 180 / Math.PI;
        solid.transform = new pc.Mat4().setTRS(new pc.Vec3(hx, hy, hz), new pc.Quat().setFromEulerAngles(0, yaw, 0), pc.Vec3.ONE);
        solid.addRoundedBox([0, 1.3, 0], [4.2, 2.6, 2.6], 0.03, WOOD);
        solid.addRoundedBox([0, 2.75, 0], [4.8, 0.3, 3.2], 0.1, ROOF);
        solid.addRoundedBox([0, 2.95, 0], [4.7, 0.12, 3.1], 0.2, [245, 247, 250]);
        // the opening you start from, and the timing wand across it
        solid.addRoundedBox([0, 1.05, 1.31], [1.6, 2.0, 0.04], 0.05, [26, 24, 22]);
        solid.addBeam([-0.8, 0.45, 1.5], [0.8, 0.45, 1.5], 0.025, [230, 40, 40], 6);
        solid.transform = null;
        race.house = addObstacle(hx, hz, 2.2, 'the start house');
        // the START banner on two posts, across the start
        const bannerPosts = (b: MeshBuilder, cx: number, cz: number, ux: number, uz: number, w: number, top: number, text: MeshBuilder) => {
            const yl = g.surfaceHeight(cx - ux * w, cz - uz * w), yr = g.surfaceHeight(cx + ux * w, cz + uz * w);
            b.addBeam([cx - ux * w, yl - 0.3, cz - uz * w], [cx - ux * w, yl + top + 0.6, cz - uz * w], 0.09, POST, 8);
            b.addBeam([cx + ux * w, yr - 0.3, cz + uz * w], [cx + ux * w, yr + top + 0.6, cz + uz * w], 0.09, POST, 8);
            const y = Math.max(yl, yr) + top;
            // the banner, both sides
            for (const face of [1, -1]) {
                const nx = -uz * face, nz = ux * face;
                const ox = nx * 0.03, oz = nz * 0.03;
                text.addSurface(1, 1, (r, c) => {
                    const t = face > 0 ? c : 1 - c;
                    return [cx + ux * w * (2 * t - 1) * 0.97 + ox, y + (r ? 0 : 0.9), cz + uz * w * (2 * t - 1) * 0.97 + oz];
                }, { uv: (r, c) => [c, r], color: () => [255, 255, 255], facing: [nx, 0, nz] });
            }
            race.posts.push({ x: cx - ux * w, z: cz - uz * w, radius: 0.3, name: 'the banner post' });
            race.posts.push({ x: cx + ux * w, z: cz + uz * w, radius: 0.3, name: 'the banner post' });
        };
        bannerPosts(dressing, s.x + s.dx * 3, s.z + s.dz * 3, rx, rz, half, 2.6, start);

        // the finish arch across the piste, and the timing board beside it
        const n = race.line.length - 1;
        const f = at(n - 1);
        const fx = race.line[n][0], fz = race.line[n][1];
        const fhalf = Math.min(14, Math.max(6, (race.halves[n] || 10) - 0.5));
        bannerPosts(dressing, fx, fz, -f.dz, f.dx, fhalf, 3.6, finish);
        const bx = fx + (-f.dz) * (fhalf + 2.5) + f.dx * 3, bz = fz + f.dx * (fhalf + 2.5) + f.dz * 3;
        const by = g.surfaceHeight(bx, bz);
        dressing.transform = new pc.Mat4().setTRS(new pc.Vec3(bx, by, bz), new pc.Quat().setFromEulerAngles(0, yaw + 180, 0), pc.Vec3.ONE);
        dressing.addBeam([0, -0.3, 0], [0, 2.2, 0], 0.08, POST, 6);
        dressing.addRoundedBox([0, 2.9, 0], [2.6, 1.4, 0.25], 0.05, TIMING);
        dressing.transform = null;

        for (const [builder, material, parent] of [[solid, this.plain, race.venue], [dressing, this.plain, race.banners], [start, this.banners.get('START')!, race.banners], [finish, this.banners.get('FINISH')!, race.banners]] as const) {
            if (!builder.vertexCount) continue;
            const e = new pc.Entity('race piece');
            e.addComponent('render', { meshInstances: [new pc.MeshInstance(builder.toMesh(app.graphicsDevice), material)], castShadows: true, receiveShadows: true });
            parent.addChild(e);
        }
    }

    // The gates: each two flags (an inner and an outer pole with a panel
    // between them) either side of where you pass
    private putUpCourse(race: Race) {
        if (race.course) return;
        const g = this.ground;
        const m = new MeshBuilder();
        const RED: RGB = [214, 30, 34], BLUE: RGB = [26, 70, 190], POLE_TIP: RGB = [30, 30, 30];
        const big = race.slot.discipline !== 'gs';
        for (const gate of race.gates) {
            const color = gate.red ? RED : BLUE;
            for (const side of [-1, 1]) {
                const inner = gate.width / 2 * side, outer = inner + (big ? 1.0 : 0.75) * side;
                const p = (off: number): Vec3Tuple => {
                    const x = gate.x + gate.rx * off, z = gate.z + gate.rz * off;
                    return [x, g.surfaceHeight(x, z), z];
                };
                const a = p(inner), b = p(outer);
                for (const [x, y, z] of [a, b]) {
                    m.addBeam([x, y - 0.2, z], [x, y + 1.75, z], 0.016, color, 6);
                    m.addBeam([x, y + 1.75, z], [x, y + 1.85, z], 0.016, POLE_TIP, 6);
                }
                // the panel, stretched between the two poles
                const top = Math.min(a[1], b[1]) + 1.65, bottom = top - (big ? 0.8 : 0.6);
                for (const face of [1, -1]) {
                    m.addSurface(1, 1, (r, c) => {
                        const q = face > 0 ? (c ? b : a) : (c ? a : b);
                        const ahead = 0.02 * face;     // (the two sides a hair apart)
                        return [q[0] + dirX(gate) * ahead, r ? bottom : top, q[2] + dirZ(gate) * ahead];
                    }, { color: () => color, facing: [dirX(gate) * face, 0, dirZ(gate) * face] });
                }
            }
        }
        race.course = new pc.Entity('Race course');
        race.course.addComponent('render', { meshInstances: [new pc.MeshInstance(m.toMesh(app.graphicsDevice), this.plain)], castShadows: true, receiveShadows: true });
        app.root.addChild(race.course);
        race.dye = this.buildDye(race);
        race.dye.enabled = settings.racingLine;
    }

    // The racing line: how far right of the course's line it runs at each
    // point. Through every gate a little inside its inner pole (the turn's
    // apex), curving smoothly from one gate to the next.
    private racingLine(race: Race): { along: number; lateral: number }[] {
        const knots = [{ along: 0, lateral: 0 }];
        for (const gate of race.gates) {
            const side = Math.sign(gate.offset) || 1;
            const margin = Math.min(gate.width / 2 - 0.4, Math.max(1, gate.width * 0.2));
            knots.push({ along: gate.along, lateral: side * (Math.abs(gate.offset) - gate.width / 2 + margin) });
        }
        knots.push({ along: race.length, lateral: 0 });
        const out: { along: number; lateral: number }[] = [];
        let k = 1;
        for (let d = 0; d <= race.length; d += DYE_STEP) {
            while (k < knots.length - 1 && knots[k].along < d) k++;
            const a = knots[k - 1], b = knots[k];
            const t = Math.max(0, Math.min(1, (d - a.along) / (b.along - a.along || 1)));
            // (level at each apex, swinging across in between)
            out.push({ along: d, lateral: a.lateral + (b.lateral - a.lateral) * (1 - Math.cos(t * Math.PI)) / 2 });
        }
        return out;
    }

    private buildDye(race: Race): pc.Entity {
        const g = this.ground;
        const path = this.racingLine(race);
        const centre = path.map(({ along, lateral }) => {
            const p = pointAt(race.line, race.along, along);
            return [p.x + p.rx * lateral, p.z + p.rz * lateral] as Point;
        });
        // across it: soft edge, the line, the line, soft edge. (Drawn like
        // the ski tracks: it tints the snow under it, which keeps its own
        // light and shade; 128 leaves the snow as it is.)
        const across = [-2 * DYE_HALF, -DYE_HALF, DYE_HALF, 2 * DYE_HALF];
        const strength = [0, 1, 1, 0];
        // As on a real course: not one line all the way down, only a short
        // arc at each gate, leading into the turn and round its inner pole
        const sprayed = path.map(({ along }) => {
            let w = 0;
            race.gates.forEach((gate, k) => {
                const before = gate.along - (k ? race.gates[k - 1].along : 0);
                const after = (k < race.gates.length - 1 ? race.gates[k + 1].along : race.length) - gate.along;
                const from = gate.along - Math.min(DYE_BEFORE, before * 0.4), to = gate.along + Math.min(DYE_AFTER, after * 0.2);
                if (along <= from || along >= to) return;
                // (fading in and out at its ends, where the spray runs thin)
                const fadeIn = Math.min(1, (along - from) / 4), fadeOut = Math.min(1, (to - along) / 2.5);
                w = Math.max(w, Math.min(fadeIn, fadeOut) ** 0.7);
            });
            return w;
        });
        const positions: number[] = [], colors: number[] = [], indices: number[] = [];
        for (let i = 0; i < centre.length; i++) {
            const [ax, az] = centre[Math.max(0, i - 1)], [bx, bz] = centre[Math.min(centre.length - 1, i + 1)];
            const l = Math.hypot(bx - ax, bz - az) || 1;
            const rx = -(bz - az) / l, rz = (bx - ax) / l;
            // (sprayed by hand: a little patchy along its length)
            const patchy = 0.75 + 0.25 * Math.sin(i * 0.9) * Math.sin(i * 0.37 + 1.3);
            for (let k = 0; k < across.length; k++) {
                const x = centre[i][0] + rx * across[k], z = centre[i][1] + rz * across[k];
                positions.push(x, g.surfaceHeight(x, z) + g.drawnLift(x, z) + DYE_LIFT, z);
                const a = strength[k] * patchy * sprayed[i];
                colors.push(Math.round(128 - (128 - DYE[0]) * a), Math.round(128 - (128 - DYE[1]) * a), Math.round(128 - (128 - DYE[2]) * a), 255);
            }
            if (i && (sprayed[i - 1] > 0 || sprayed[i] > 0)) {
                const a = (i - 1) * across.length, b = i * across.length;
                for (let k = 0; k < across.length - 1; k++) indices.push(a + k, a + k + 1, b + k, a + k + 1, b + k + 1, b + k);   // (facing up)
            }
        }
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(positions);
        mesh.setColors32(colors);
        mesh.setIndices(indices);
        mesh.update();
        const entity = new pc.Entity('Racing line');
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, trackMaterial)], castShadows: false, receiveShadows: false });
        app.root.addChild(entity);
        return entity;
    }

    private takeDownCourse(race: Race | null) {
        if (!race) return;
        this.showBanners(race, false);
        this.fans.clear();
        race.dye?.destroy();
        race.dye = null;
        if (!race.course) return;
        race.course.destroy();
        race.course = null;
    }

    // The START banner, the finish arch and the timing board: only up for
    // your own run (so no other race's arch stands across your course)
    private showBanners(race: Race, on: boolean) {
        race.banners.enabled = on;
        for (const post of race.solidPosts) removeObstacle(post);
        race.solidPosts = on ? race.posts.map(p => addObstacle(p.x, p.z, p.radius, p.name)) : [];
    }

    // ---------- EVERY FRAME ----------

    update(dt: number) {
        const keys = this.keys;
        this.keys = { enter: false, duel: false, grudge: false, close: false, restart: false };
        const race = this.race;
        this.fans.update(dt);
        this.applyDifficulty();
        if (race?.dye) race.dye.enabled = settings.racingLine;
        updateStory(dt, this.active);
        updateSponsors();

        if (this.state === 'idle') {
            this.updateHint(keys.enter, keys.duel, keys.grudge);
        } else {
            this.setHint('');
        }

        // quitting the race (X or the QUIT button): you stay where you are
        const quit = this.quitting;
        this.quitting = false;
        if (race && this.active && (quit || keys.close)) {
            this.abandon('RACE ABANDONED');
            this.retryTimer = 0;
            return;
        }

        if (race && keys.restart && this.state !== 'idle') {
            this.begin(race, this.mode, true);
            return;
        }
        // (just out of a race: R starts it again)
        this.retryTimer -= dt;
        // (out of the Run of the Day, and not starting it again: your own time and weather)
        if (this.state === 'idle' && this.retryTimer <= 0) this.holdDay(false);
        if (this.state === 'idle' && keys.restart && this.retry && this.retryTimer > 0) {
            this.begin(this.retry, this.retryMode, true);
            return;
        }

        if (this.state === 'countdown' && race) {
            this.time += dt;
            // held still in the start house
            player.x = race.start.x;
            player.z = race.start.z;
            player.y = this.ground.surfaceHeight(race.start.x, race.start.z);
            player.heading = race.start.heading;
            player.speed = 0;
            const left = COUNTDOWN - this.time;
            this.showCountdown(left > 0.5 ? String(Math.ceil(left - 0.5)) : 'GO!');
            if (this.rival.racing) this.rival.update(0, dt);
            this.ghost.update(0, dt);
            if (left <= 0) {
                this.state = 'running';
                this.time = 0;
                player.speed = 4;           // (the push out of the start)
                if (this.isDay(race)) countTry();
                this.recorder.reset();
            }
            this.showClock(0);
            return;
        }

        if (this.state === 'running' && race) {
            this.time += dt;
            this.splitTimer -= dt;
            this.splitBoxTimer -= dt;
            if (this.rival.racing) this.rival.update(this.time, dt);
            this.ghost.update(this.time, dt);
            this.recorder.add(this.time, player.x, player.y, player.z, player.heading, player.carvingLean);
            // out of the race?
            if (player.riding || player.onCarpet || player.towed >= 0 || player.onFoot || player.gliding || player.wingsuit) return this.abandon('RACE ABANDONED');
            const before = this.progress, lateralBefore = this.lateral;
            this.track(race);
            if (Math.abs(this.lateral) > OFF_COURSE + (race.halves[this.segment] ?? 0)) return this.abandon('OFF COURSE: DID NOT FINISH');
            if (this.progress < before - 60) return this.abandon('WRONG WAY: DID NOT FINISH');
            this.idle = player.speed < 0.5 ? this.idle + dt : 0;
            if (this.idle > IDLE_LIMIT) return this.abandon('STOPPED: DID NOT FINISH');

            // gates passed this frame
            while (this.nextGate < race.gates.length && this.progress >= race.gates[this.nextGate].along) {
                const gate = race.gates[this.nextGate];
                const t = this.progress > before ? (gate.along - before) / (this.progress - before) : 1;
                const lateral = lateralBefore + (this.lateral - lateralBefore) * t;
                const through = Math.abs(lateral - gate.offset) <= gate.width / 2 + 0.3;
                gate.result = through ? 'passed' : 'missed';
                this.nextGate++;
                if (!through) {
                    this.penalty += MISSED_GATE;
                    const missed = race.gates.filter(g => g.result === 'missed').length;
                    if (missed >= DISQUALIFIED) return this.abandon(`${missed} GATES MISSED: DISQUALIFIED`);
                    this.flash(`MISSED GATE  +${MISSED_GATE.toFixed(2)}  (${missed} OF ${DISQUALIFIED - 1} ALLOWED)`, 'bad');
                } else if (this.mode !== 'field' && this.rival.crashed && !this.rivalOutShown) {
                    this.rivalOutShown = true;
                    this.flash(`${this.rival.name.toUpperCase()} IS OUT`, 'good');
                }
            }
            // timing points passed this frame
            while (this.nextSplit < this.splitAt.length && this.progress >= this.splitAt[this.nextSplit]) {
                const at = this.splitAt[this.nextSplit];
                const t = this.progress > before ? (at - before) / (this.progress - before) : 1;
                this.split(race, at, this.time - dt * (1 - t) + this.penalty);
                this.nextSplit++;
            }
            this.showLive(race);
            // the finish line
            if (this.progress >= race.length) {
                const t = this.progress > before ? (race.length - before) / (this.progress - before) : 1;
                this.finish(race, this.time - dt * (1 - t) + this.penalty);
                return;
            }
            this.showClock(this.time + this.penalty);
            return;
        }

        if (this.state === 'finished' && race) {
            this.time += dt;
            if (this.rival.racing) this.rival.update(this.time, dt);
            // a moment after the finish: the TV replay (ENTER or X: none)
            if (this.afterReplay) {
                this.replayIn -= dt;
                const after = this.afterReplay;
                if (keys.enter || keys.close) { this.afterReplay = null; after(); return; }
                if (this.replayIn <= 0) {
                    this.afterReplay = null;
                    if (!startRaceReplay(`${race.slot.title} · ${DISCIPLINE_NAMES[race.slot.discipline]}`.toUpperCase(), after)) after();
                }
                return;
            }
            // on the podium (ENTER or X skips to the results)
            if (this.podium.active) {
                this.podium.update(dt);
                if (keys.enter || keys.close) this.podium.skip();
                return;
            }
            if (keys.enter) return this.begin(race, 'field');
            if (keys.duel && !this.isDay(race)) return this.begin(race, 'duel');
            if (keys.grudge && this.grudgeRival(race)) return this.begin(race, 'grudge');
            const far = Math.hypot(player.x - race.line[race.line.length - 1][0], player.z - race.line[race.line.length - 1][1]) > 250;
            if (keys.close || far) this.close();
        }
    }

    // Near a start: say so (ENTER starts the race)
    private updateHint(enter: boolean, duel: boolean, grudge: boolean) {
        if (player.riding || player.onCarpet || player.towed >= 0 || player.gliding || player.airborne) return this.setHint('');
        let near: Race | null = null, best = START_REACH;
        for (const race of this.races) {
            const d = Math.hypot(player.x - race.start.x, player.z - race.start.z);
            if (d < best) { best = d; near = race; }
        }
        if (!near) return this.setHint('');
        prepareCrowd();
        const level = levelOf(career.reputation).level;
        const label = `${near.slot.title} · ${DISCIPLINE_NAMES[near.slot.discipline].toUpperCase()} · ${near.name.toUpperCase()}${isNextEvent(near.id) ? ` · SEASON EVENT ${nextEvent()!.index + 1} OF ${nextEvent()!.count}` : ''}`;
        // (the season's next event is open to you, whatever its level)
        const event = nextEvent();
        const seasonEvent = event && event.race.id === near.id;
        // (a friend's challenge: open to you whatever its level, for the time only)
        const challenged = this.friend?.id === near.id;
        if (level < near.slot.level && !seasonEvent && !challenged) return this.setHint(`${label}\nREACH LEVEL ${near.slot.level} TO ENTER`);
        if (player.onFoot) return this.setHint(`${label}\nPUT YOUR SKIS ON (F) TO RACE`);
        const record = career.races[near.id];
        const best_ = record ? `   ·   YOUR BEST ${formatTime(record.best)} (${placeName(record.place)})` : '';
        const rival = this.opponent(near);
        const story = this.grudgeRival(near);
        const grudge_ = story ? `\n3  GRUDGE MATCH VS ${story.name.toUpperCase()}` : '';
        const friend_ = challenged && this.friend ? `   ·   ${this.friend.name.toUpperCase()}: ${formatTime(this.friend.score)}` : '';
        this.setHint(`${label}   ·   TO BEAT: ${formatTime(near.field[0].time)}${friend_}${best_}\nENTER  RACE THE FIELD   ·   2  1V1 DUEL VS ${rival.name.toUpperCase()} (${rival.nation})${grudge_}`);
        if (enter) this.begin(near, 'field');
        else if (duel) this.begin(near, 'duel');
        else if (grudge && story) this.begin(near, 'grudge');
    }

    private setHint(text: string) {
        if (text === this.lastHint) return;
        this.lastHint = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }

    // ---------- THE RUN ----------

    // Your opponent in a duel: the racer just above you on this race's
    // board (the slowest, before you've a time; the winner, once you're top)
    private opponent(race: Race): Race['field'][number] {
        const best = career.races[race.id]?.best ?? Infinity;
        const above = race.field.filter(r => r.time < best);
        return above.length ? above[above.length - 1] : race.field[0];
    }

    // The story rival whose own race this is (once you've met them)
    private grudgeRival(race: Race): StoryRival | null {
        const r = STORY.find(s => s.grudge.title === race.slot.title && s.grudge.discipline === race.slot.discipline);
        return r && met(r) && race.field.some(f => f.name === r.short) ? r : null;
    }

    private rivalOutShown = false;

    // Who you're timed against at a point: the leader (racing the field)
    // or your rival (a duel); null: no one (your rival went down)
    private referenceAt(race: Race, along: number): number | null {
        if (this.mode === 'field') return this.leaderAt(race, along);
        return this.rival.crashed ? null : this.rival.timeAt(along);
    }

    // A timing point: your time there against the leader, your place
    // there, and against your best run
    private split(race: Race, along: number, time: number) {
        const n = this.splitLog.length;
        const ref = this.referenceAt(race, along);
        const share = this.idealShare(race, along);
        const rank = 1 + race.field.filter(r => r.time * share < time).length;
        const best = this.bestSplits?.[n] ?? null;
        this.splitLog.push({ time, diff: ref === null ? 0 : time - ref, rank, best });
        const box = this.hud.querySelector<HTMLDivElement>('.race-hud-splitbox');
        if (!box) return;
        const sign = (d: number) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;
        const who = this.isDay(race) ? 'GOLD' : this.mode === 'field' ? 'LEADER' : this.rival.name.toUpperCase();
        const gap = ref === null ? `<span class="split-gap good">${who} IS OUT</span>` : `<span class="split-gap ${time < ref ? 'good' : 'bad'}">${sign(time - ref)}</span><span class="split-who">VS ${who}</span>`;
        const place = this.isDay(race) ? `<span class="split-rank">${rank > 3 ? 'NO MEDAL' : MEDAL_NAMES[(4 - rank) as Medal]} PACE</span>` : this.mode === 'field' ? `<span class="split-rank">${placeName(rank).toUpperCase()}</span>` : '';
        const pb = best !== null ? `<div class="split-pb ${time < best ? 'good' : 'bad'}">YOUR BEST ${sign(time - best)}</div>` : '';
        if (ref !== null) markReplay(`SPLIT ${n + 1}  ·  ${formatTime(time)}  ·  ${sign(time - ref)}${this.mode === 'field' ? `  ·  ${placeName(rank).toUpperCase()}` : ''}`, time < ref);
        box.innerHTML = `<div class="split-head">SPLIT ${n + 1} OF ${this.splitAt.length}  ·  ${formatTime(time)}</div><div class="split-main">${gap}${place}</div>${pb}`;
        box.classList.add('open');
        this.splitBoxTimer = SPLIT_SHOWN;
    }

    // The gap under the clock, as you ski
    private showLive(race: Race) {
        const el = this.hud.querySelector<HTMLDivElement>('.race-hud-live');
        if (!el) return;
        const ref = this.progress > LIVE_FROM ? this.referenceAt(race, Math.min(this.progress, race.length)) : null;
        let text = '', kind = '';
        if (ref !== null) {
            const d = this.time + this.penalty - ref;
            text = `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}  ${this.isDay(race) ? 'GOLD' : this.mode === 'field' ? 'LEADER' : this.rival.name.toUpperCase()}`;
            kind = d < 0 ? 'good' : 'bad';
        }
        if (text === this.lastLive) return;
        this.lastLive = text;
        el.textContent = text;
        el.className = `race-hud-live ${kind}`;
    }

    private begin(race: Race, mode: Mode, again = false) {
        this.podium.stop();
        this.holdDay(this.isDay(race));
        this.afterReplay = null;
        if (this.race && this.race !== race) this.takeDownCourse(this.race);
        this.race = race;
        this.mode = mode;
        this.rival.stop();
        this.ghost.stop();
        this.ghostTime = 0;
        if (mode === 'duel') {
            const r = this.opponent(race);
            // (their run today: a little faster or slower than their best,
            // and now and then they go down)
            const spread = (Math.random() + Math.random() + Math.random() - 1.5) * 2 * RIVAL_SPREAD;
            const falls = Math.random() < RIVAL_FALLS;
            this.rival.start(race, r.name, r.nation, r.time * (1 + spread), falls ? race.length * (0.25 + Math.random() * 0.6) : Infinity);
        } else if (mode === 'grudge') {
            // (at their own race they bring their best: no mistakes)
            const r = this.grudgeRival(race)!;
            const entry = race.field.find(f => f.name === r.short)!;
            this.rival.start(race, r.short, r.nation, entry.time * 0.997, Infinity);
        } else if (this.friend?.id === race.id) {
            // (racing a friend's challenge: their ghost, if the link had room for it)
            if (this.friend.ghost) this.ghost.startWith({ time: this.friend.score, when: '', samples: this.friend.ghost });
            this.ghostTime = this.friend.score;
        } else if (this.ghost.start(race.id)) {
            this.ghostTime = this.ghost.time;
        }
        hideOffer();
        this.putUpCourse(race);
        this.showBanners(race, true);
        this.fans.place(race);
        for (const gate of race.gates) gate.result = 'ahead';
        placePlayer(race.start.x, race.start.z, race.start.heading);
        resetSkiTracks();
        snapCamera();
        this.state = 'countdown';
        this.time = again ? COUNTDOWN - RETRY_COUNTDOWN : 0;
        this.penalty = 0;
        this.progress = 0;
        this.lateral = 0;
        this.segment = 1;
        this.idle = 0;
        this.nextGate = 0;
        const splits = SPLITS[race.slot.discipline];
        this.splitAt = Array.from({ length: splits }, (_, k) => race.length * (k + 1) / (splits + 1));
        this.nextSplit = 0;
        this.splitLog = [];
        this.bestSplits = loadSplits(race.id);
        this.splitBoxTimer = 0;
        this.lastLive = '';
        this.rivalOutShown = false;
        this.results.classList.remove('open');
        this.hud.classList.add('open');
        this.hud.innerHTML = `
            <div class="race-hud-title">${this.isDay(race) ? 'RUN OF THE DAY' : race.slot.title} · ${DISCIPLINE_NAMES[race.slot.discipline].toUpperCase()}${mode === 'grudge' ? ` · GRUDGE MATCH VS ${this.rival.name.toUpperCase()} (${this.rival.nation})` : mode === 'duel' ? ` · 1V1 VS ${this.rival.name.toUpperCase()} (${this.rival.nation})` : this.friend?.id === race.id ? ` · BEAT ${escapeText(this.friend.name.toUpperCase())} ${formatTime(this.friend.score)}` : this.ghostTime ? ` · YOUR GHOST ${formatTime(this.ghostTime)}` : ''}</div>
            <div class="race-hud-clock">0:00.00</div>
            <div class="race-hud-live"></div>
            <div class="race-hud-gates"></div>
            <div class="race-hud-splitbox"></div>
            <div class="race-hud-split"></div>
            <div class="race-countdown"></div>
            <button class="race-quit">QUIT RACE (X)</button>`;
    }

    private abandon(message: string) {
        if (this.state === 'idle') return;
        this.podium.stop();
        this.afterReplay = null;
        if (message) this.flashBig(message);
        // (out of a duel by your own mistake: they win it; quitting doesn't count)
        if (this.mode !== 'field' && this.race && this.state === 'running' && message && message !== 'RACE ABANDONED') {
            careerDuel(this.rival.name, this.race.id, false);
            const story = this.mode === 'grudge' ? this.grudgeRival(this.race) : null;
            if (story) afterGrudge(story, false);
        }
        this.rival.stop();
        this.ghost.stop();
        this.retryMode = this.mode;
        this.retry = this.race;
        this.retryTimer = message ? 15 : 0;
        this.takeDownCourse(this.race);
        this.state = 'idle';
        this.race = null;
        this.hud.classList.remove('open');
        this.results.classList.remove('open');
    }

    private close() {
        hideOffer();
        this.podium.stop();
        this.afterReplay = null;
        this.takeDownCourse(this.race);
        this.rival.stop();
        this.ghost.stop();
        this.state = 'idle';
        this.race = null;
        this.results.classList.remove('open');
        this.hud.classList.remove('open');
    }

    // Where you are along the course: the nearest point of the line
    // (searched near where you were)
    private track(race: Race) {
        const line = race.line;
        let best = Infinity, bestI = this.segment, bestT = 0;
        const from = Math.max(1, this.segment - 15), to = Math.min(line.length - 1, this.segment + 40);
        for (let i = from; i <= to; i++) {
            const [ax, az] = line[i - 1], [bx, bz] = line[i];
            const sx = bx - ax, sz = bz - az, l2 = sx * sx + sz * sz || 1;
            const t = Math.max(0, Math.min(1, ((player.x - ax) * sx + (player.z - az) * sz) / l2));
            const d = Math.hypot(player.x - ax - sx * t, player.z - az - sz * t);
            if (d < best) { best = d; bestI = i; bestT = t; }
        }
        this.segment = bestI;
        const [ax, az] = line[bestI - 1], [bx, bz] = line[bestI];
        const l = Math.hypot(bx - ax, bz - az) || 1;
        // (past the end: carry on along the last piece, so the finish is crossed)
        const t = bestI === line.length - 1 ? ((player.x - ax) * (bx - ax) + (player.z - az) * (bz - az)) / (l * l) : bestT;
        this.progress = race.along[bestI - 1] + t * l;
        const rx = -(bz - az) / l, rz = (bx - ax) / l;
        this.lateral = (player.x - ax) * rx + (player.z - az) * rz;
    }

    // The winner's time at a point of the course (in step with a perfect run)
    private leaderAt(race: Race, along: number): number {
        return this.idealShare(race, along) * race.field[0].time;
    }

    // How much of a perfect run's time is spent getting this far
    private idealShare(race: Race, along: number): number {
        let i = 1;
        while (i < race.along.length - 1 && race.along[i] < along) i++;
        const t = (along - race.along[i - 1]) / (race.along[i] - race.along[i - 1] || 1);
        const ideal = race.ideal[i - 1] + (race.ideal[i] - race.ideal[i - 1]) * t;
        return ideal / race.ideal[race.ideal.length - 1];
    }

    private finish(race: Race, time: number) {
        this.state = 'finished';
        this.fans.cheerFinish();
        this.finishTime = time;
        if (this.isDay(race)) return this.finishDay(race, time);
        const board = [...race.field.map(r => ({ ...r, you: false })), { name: raceName(), nation: profile().nation, time, you: true }]
            .sort((a, b) => a.time - b.time);
        const place = board.findIndex(r => r.you) + 1;
        const first = !career.races[race.id];
        const wonBefore = career.races[race.id]?.place === 1;
        const beatBest = !first && time < career.races[race.id].best;
        careerRace(race.id, time, place);
        // prize money and reputation (a repeat pays half; once you've won
        // it, only a better time is left to race for)
        const share = PLACE_SHARE[place - 1] ?? 0;
        const repeat = first ? 1 : wonBefore ? 0 : 0.5;
        // (reputation: a repeat still counts a little, more on the harder settings)
        const repeatRep = first ? 1 : REPEAT_REP;
        const pay = (DIFFICULTY[settings.raceDifficulty] ?? DIFFICULTY.normal).pay;
        // (a friend's challenge above your level: raced for the time only)
        const forTimeOnly = this.friend?.id === race.id && levelOf(career.reputation).level < race.slot.level && nextEvent()?.race.id !== race.id;
        let chf = forTimeOnly ? 0 : Math.round(race.slot.prize * share * repeat * pay);
        let rep = forTimeOnly ? 0 : Math.round(race.slot.reputation * share * repeatRep * pay) + 10;
        if (!forTimeOnly) earn(chf, rep, place === 1 ? 'RACE WON!' : `${placeName(place).toUpperCase()} PLACE`);

        // the duel: who was faster?
        let duel = '';
        let duelWon = false;
        if (this.mode !== 'field') {
            const rival = this.rival;
            const won = rival.crashed || time < rival.time;
            duelWon = won;
            const firstWin = careerDuel(rival.name, race.id, won);
            const record = career.duels![rival.name];
            const gap = rival.crashed ? '' : ` ${won ? '−' : '+'}${Math.abs(time - rival.time).toFixed(2)}`;
            const story = this.mode === 'grudge' ? this.grudgeRival(race) : null;
            // (the grudge match: the first win settles the rivalry, and pays like winning the race)
            const settledNow = story ? afterGrudge(story, won) : false;
            let bonus = '';
            if (won) {
                const k = settledNow ? 1 : firstWin ? DUEL_PRIZE : DUEL_REPEAT;
                const dChf = Math.round(race.slot.prize * k * pay), dRep = Math.round(race.slot.reputation * k * pay);
                earn(dChf, dRep, `${story ? 'GRUDGE MATCH' : 'DUEL'} WON VS ${rival.name.toUpperCase()}`);
                chf += dChf; rep += dRep;
                bonus = settledNow ? ' · RIVALRY SETTLED' : firstWin ? ' · FIRST WIN OVER THEM HERE' : '';
            }
            const what = story ? 'GRUDGE MATCH' : 'DUEL';
            duel = `
            <div class="duel-result ${won ? 'won' : 'lost'}">
                <div class="duel-title">${won ? `YOU WIN THE ${what}` : `${what} LOST`}</div>
                <div class="duel-line">${raceName()} ${formatTime(time)}  vs  ${rival.name.toUpperCase()} ${rival.crashed ? 'DID NOT FINISH' : formatTime(rival.time)}${gap}${bonus}</div>
                <div class="duel-line">HEAD TO HEAD VS ${rival.name.toUpperCase()}: ${record.won} WON · ${record.lost} LOST</div>
            </div>`;
        }
        if (this.mode === 'field') afterRace(board);
        sponsorRace(place, race.slot.discipline, duelWon);
        const season = seasonResult(race.id, board);
        // your ghost: kept if this was your best run here
        const missedAny = race.gates.some(g => g.result === 'missed');
        const ghostSaved = !missedAny && this.recorder.saveIfBest(race.id, time);
        // a friend's challenge: how you did against them; and send yours on
        const friend = this.friend?.id === race.id && this.mode === 'field' ? this.friend : null;
        const friendLine = friend ? `<div class="duel-result ${time < friend.score ? 'won' : 'lost'}"><div class="duel-title">${time < friend.score ? `YOU BEAT ${escapeText(friend.name.toUpperCase())}` : `${escapeText(friend.name.toUpperCase())} WAS FASTER`}</div><div class="duel-line">${formatTime(time)} vs ${formatTime(friend.score)} · ${time < friend.score ? '−' : '+'}${Math.abs(time - friend.score).toFixed(2)}${forTimeOnly ? ' · ABOVE YOUR LEVEL: NO PRIZE' : ''}</div></div>` : '';
        // (the button comes up with the results board, not over the replay)
        const mine = missedAny ? null : this.recorder.recorded;
        const showBoard = () => {
            this.results.classList.add('open');
            offerChallenge({ kind: 'race', id: race.id, name: '', score: time, ghost: mine }, 30);
        };
        if (this.splitLog.length === this.splitAt.length) saveSplitsIfBest(race.id, time, this.splitLog.map(s => s.time));
        const sign = (d: number) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;
        const winnerGap = time - (this.mode === 'field' ? race.field[0].time : this.rival.crashed ? time : this.rival.time);
        const splitLine = this.splitLog.length ? `
            <div class="race-results-splits">${this.splitLog.map((s, k) => `<span class="${s.diff < 0 ? 'good' : 'bad'}">SPLIT ${k + 1} ${sign(s.diff)}${this.mode === 'field' ? ` (${placeName(s.rank).toUpperCase()})` : ''}</span>`).join('')}<span class="${winnerGap < 0 ? 'good' : 'bad'}">FINISH ${sign(winnerGap)}</span></div>` : '';

        const missed = race.gates.filter(g => g.result === 'missed').length;
        // so close: the gap to the next one up (and to the podium)
        const above = place > 1 ? board[place - 2] : null;
        const podiumGap = place > 4 ? ` · ${(time - board[2].time).toFixed(2)} S FROM THE PODIUM` : '';
        const closeLine = this.closeLines(race, time, above ? `${(time - above.time).toFixed(2)} S BEHIND ${above.name.toUpperCase()} IN ${placeName(place - 1).toUpperCase()}${podiumGap}` : '');
        const winner = board[0].time;
        const rows = board.map((r, k) => `
            <div class="race-board-row${r.you ? ' you' : ''}">
                <span class="race-board-place">${k + 1}</span>
                <span class="race-board-name">${r.name}</span>
                <span class="race-board-nation">${r.nation}</span>
                <span class="race-board-time">${formatTime(r.time)}</span>
                <span class="race-board-gap">${k ? `+${(r.time - winner).toFixed(2)}` : ''}</span>
            </div>`).join('');
        this.results.innerHTML = `
            <div class="race-results-title">${race.slot.title} · ${DISCIPLINE_NAMES[race.slot.discipline].toUpperCase()}</div>
            <div class="race-results-piste">${race.name}</div>
            <div class="race-results-place place-${Math.min(place, 4)}">${place === 1 ? 'WINNER' : placeName(place).toUpperCase()}</div>
            <div class="race-results-time">${formatTime(time)}${missed ? `<span> incl. ${missed} missed gate${missed > 1 ? 's' : ''} (+${(missed * MISSED_GATE).toFixed(2)})</span>` : ''}${beatBest ? '<span> · NEW PERSONAL BEST</span>' : ''}${ghostSaved ? '<span> · GHOST SAVED</span>' : ''}</div>${splitLine}${duel}${friendLine}${closeLine}
            ${season ? `<div class="season-line">${season}</div>` : ''}
            <div class="race-board">${rows}</div>
            <div class="race-results-prize">+${formatChf(chf)}  ·  +${rep} REP${pay !== 1 ? `  ·  ${DIFFICULTY[settings.raceDifficulty].label.toUpperCase()}: PRIZES ×${pay}` : ''}${repeat === 0 ? ' (already won: racing for time)' : repeat < 1 ? ' (repeat: half prize)' : ''}</div>
            <div class="race-results-keys">R RACE AGAIN  ·  Y CHALLENGE A FRIEND  ·  2 DUEL VS ${this.opponent(race).name.toUpperCase()}${this.grudgeRival(race) ? '  ·  3 GRUDGE MATCH' : ''}  ·  X CLOSE</div>`;
        this.hud.classList.remove('open');
        // for the replay: the finish
        markReplay(`FINISH  ·  ${formatTime(time)}  ·  ${place === 1 ? 'IN THE LEAD' : placeName(place).toUpperCase()}`, place === 1, true);
        // in the top three of the field: up on the podium first, then the board
        const after = (wait?: number) => {
            if (this.mode === 'field' && place <= 3) {
                const n = race.line.length - 1;
                const [ax, az] = race.line[n - 1], [bx, bz] = race.line[n];
                const l = Math.hypot(bx - ax, bz - az) || 1;
                this.podium.start({ x: bx, z: bz, dx: (bx - ax) / l, dz: (bz - az) / l }, board.slice(0, 3),
                    `${race.slot.title} · ${DISCIPLINE_NAMES[race.slot.discipline]}`.toUpperCase(),
                    () => this.fans.cheerFinish(), showBoard, wait);
            } else {
                showBoard();
            }
        };
        // first, a moment later, the TV replay of your run
        if (settings.raceReplay) {
            this.replayIn = REPLAY_AFTER;
            this.afterReplay = () => after(0.4);
        } else {
            after();
        }
    }

    // ---------- ON SCREEN ----------

    private showClock(seconds: number) {
        const race = this.race;
        if (!race) return;
        const clock = this.hud.querySelector('.race-hud-clock');
        if (clock) clock.textContent = formatTime(seconds);
        const gates = this.hud.querySelector('.race-hud-gates');
        if (gates) gates.textContent = `GATE ${Math.min(this.nextGate + 1, race.gates.length)} / ${race.gates.length}   ·   ${this.isDay(race) ? 'GOLD' : 'TO BEAT'} ${formatTime(race.field[0].time)}`;
        if (this.splitTimer <= 0) {
            const split = this.hud.querySelector<HTMLDivElement>('.race-hud-split');
            if (split && split.textContent) split.textContent = '';
        }
        if (this.splitBoxTimer <= 0) this.hud.querySelector('.race-hud-splitbox.open')?.classList.remove('open');
        if (this.state === 'running') this.showCountdown(this.time < 0.8 ? 'GO!' : '');
    }

    private showCountdown(text: string) {
        const el = this.hud.querySelector('.race-countdown');
        if (el && el.textContent !== text) el.textContent = text;
    }

    private flash(text: string, kind: 'good' | 'bad') {
        const split = this.hud.querySelector<HTMLDivElement>('.race-hud-split');
        if (!split) return;
        split.textContent = text;
        split.className = `race-hud-split ${kind}`;
        this.splitTimer = 2.2;
    }

    private flashBig(text: string) {
        this.results.innerHTML = `<div class="race-results-place place-4">${text}</div><div class="race-results-keys">PRESS R TO TRY AGAIN</div>`;
        this.results.classList.add('open', 'brief');
        window.setTimeout(() => {
            if (this.state !== 'finished') this.results.classList.remove('open');
            this.results.classList.remove('brief');
        }, 2600);
    }

    // For the piste map
    mapRaces() {
        const level = levelOf(career.reputation).level;
        return this.races.map(r => ({
            race: r, row: this.row(r), locked: level < r.slot.level, record: career.races[r.id] ?? null
        }));
    }

    // During your race the piste is closed: is this spot on the course
    // (the piste between its edges, with a margin)?
    onClosedCourse(x: number, z: number): boolean {
        const race = this.race;
        if (!race || !this.active) return false;
        const box = this.courseBox;
        if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) return false;
        const line = race.line;
        for (let i = 1; i < line.length; i++) {
            const [ax, az] = line[i - 1], [bx, bz] = line[i];
            const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
            const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
            if (d < race.halves[i] + CLOSED_MARGIN) return true;
        }
        return false;
    }

    private get courseBox() {
        const race = this.race!;
        if (this.boxFor !== race) {
            this.boxFor = race;
            const xs = race.line.map(p => p[0]), zs = race.line.map(p => p[1]);
            const m = Math.max(...race.halves) + CLOSED_MARGIN;
            this.box = { minX: Math.min(...xs) - m, maxX: Math.max(...xs) + m, minZ: Math.min(...zs) - m, maxZ: Math.max(...zs) + m };
        }
        return this.box;
    }
    private boxFor: Race | null = null;
    private box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };

    get active(): boolean {
        return this.state === 'countdown' || this.state === 'running';
    }

    get lastTime(): number {
        return this.finishTime;
    }
}

export type { Race };

// ---------- HELPERS ----------

// Your best run's split times on a course (kept beside its ghost)
function loadSplits(raceId: string): number[] | null {
    try {
        const saved = JSON.parse(localStorage.getItem(SPLITS_KEY + raceId) ?? 'null') as { time: number; splits: number[] } | null;
        return saved && Array.isArray(saved.splits) ? saved.splits : null;
    } catch {
        return null;
    }
}

function saveSplitsIfBest(raceId: string, time: number, splits: number[]) {
    try {
        const saved = JSON.parse(localStorage.getItem(SPLITS_KEY + raceId) ?? 'null') as { time: number } | null;
        if (saved && saved.time <= time) return;
        localStorage.setItem(SPLITS_KEY + raceId, JSON.stringify({ time, splits }));
    } catch {
        // (storage full or broken: no splits kept)
    }
}

function dirX(gate: Gate) { return gate.rz; }       // (the course's direction from its right)
function dirZ(gate: Gate) { return -gate.rx; }

function seeded(seed: number) {
    let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function angleBetween(ax: number, az: number, bx: number, bz: number): number {
    return Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
}

// The first `length` metres of a line
function cutLine(line: Point[], along: number[], length: number): Point[] {
    const out: Point[] = [line[0]];
    for (let i = 1; i < line.length; i++) {
        if (along[i] >= length) {
            const t = (length - along[i - 1]) / (along[i] - along[i - 1] || 1);
            out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]);
            return out;
        }
        out.push(line[i]);
    }
    return out;
}

// A line as points every `step` metres, smoothed a little (no sharp kinks)
function resample(line: Point[], step: number): { points: Point[]; along: number[] } {
    const raw: Point[] = [];
    for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1], [bx, bz] = line[i];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
        for (let k = i === 1 ? 0 : 1; k <= n; k++) raw.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
    }
    // (a moving average over ±8 m, ends kept)
    const R = 4;
    const points = raw.map((p, i) => {
        if (i < R || i >= raw.length - R) return p;
        let x = 0, z = 0;
        for (let k = -R; k <= R; k++) { x += raw[i + k][0]; z += raw[i + k][1]; }
        return [x / (2 * R + 1), z / (2 * R + 1)] as Point;
    });
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    return { points, along };
}

// The point `d` metres along, with the line's right there
function pointAt(line: Point[], along: number[], d: number) {
    let i = 1;
    while (i < along.length - 1 && along[i] < d) i++;
    const [ax, az] = line[i - 1], [bx, bz] = line[i];
    const l = Math.hypot(bx - ax, bz - az) || 1;
    const t = Math.max(0, Math.min(1, (d - along[i - 1]) / l));
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, rx: -(bz - az) / l, rz: (bx - ax) / l };
}

// The piste's half-width near a point (from the nearest piece of its line)
function halfAt(line: Point[], halves: number[], x: number, z: number): number {
    let best = Infinity, half = halves[1] ?? 10;
    for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1], [bx, bz] = line[i];
        const sx = bx - ax, sz = bz - az, l2 = sx * sx + sz * sz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / l2));
        const d = Math.hypot(x - ax - sx * t, z - az - sz * t);
        if (d < best) { best = d; half = halves[i] ?? half; }
    }
    return half;
}

// A banner's picture: the word in white on red, with thin white edges
function bannerMaterial(text: string, macro: MacroMaps): pc.StandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = text === 'START' ? '#c8161d' : '#1d3f8f';
    ctx.fillRect(0, 0, 1024, 128);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 8, 1024, 5);
    ctx.fillRect(0, 115, 1024, 5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const words = text === 'START' ? 'START  ·  DÉPART  ·  PARTENZA' : 'ZIEL  ·  FINISH  ·  ARRIVÉE';
    // (as big as fits, with a margin at both ends)
    let size = 76;
    do {
        ctx.font = `bold ${size}px Arial, Helvetica, sans-serif`;
        size -= 2;
    } while (ctx.measureText(words).width > 900 && size > 30);
    ctx.fillText(words, 512, 68);
    const texture = new pc.Texture(app.graphicsDevice, { width: 1024, height: 128, mipmaps: true, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE });
    texture.setSource(canvas);
    const m = new pc.StandardMaterial();
    m.diffuseMap = texture;
    m.diffuseVertexColor = true;
    m.useMetalness = true;
    m.metalness = 0;
    m.gloss = 0.3;
    m.cull = pc.CULLFACE_NONE;
    applyMountainLight(m, macro);
    m.update();
    return m;
}

// A name from outside (a challenge link) inside HTML: as plain text
function escapeText(text: string): string {
    return text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
