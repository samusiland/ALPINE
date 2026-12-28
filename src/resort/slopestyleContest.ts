import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen } from '../menu';
import { settings } from '../settings';
import { career, careerRace, earn, formatChf, formatTime, levelOf, placeName, raceName, profile, registerRaces, type RaceRow } from '../career';
import { watchTricks, type TrickEvent } from '../tricks';
import { addObstacle } from '../world/obstacles';
import type { GroundFeature } from '../world/ground';
import { applyMountainLight } from './terrainMaterial.ts';
import { DIFFICULTY } from './resortRaces.ts';
import { bannerMaterial } from './mogulContest.ts';
import type { ParkCourse } from './resortPark.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// THE SLOPESTYLE CONTEST IN THE GRAVITY PARK
// Zermatt's real snowpark, on the Theodul glacier below Trockener Steg.
// As in a real slopestyle: one run from the start at the top of the
// park to the finish at the bottom, using whatever of its features you
// like (the jump line's kickers, the rail line's rails and boxes, the
// small line), judged on the whole run out of 100:
//
//   TRICKS   60  your best six features, each up to 10: how big the
//                kicker (or how hard the rail), the trick (spins, flips,
//                grabs; on rails a boardslide, and sliding all of it)
//                and the landing (sketchy: about half; a fall: nothing)
//   VARIETY  20  jumps and rails both, different tricks, more than one line
//   FLOW     20  a run without falls or stops, using the park
//
// The other riders' scores are on the board: beat them for the prize.
// Their level rises with yours (and with the menu's race difficulty).
// --------------------------------------------------

const ID = 'slopestyle-gravity';
const LEVEL = 2;                     // career level needed to enter
const PARK = 'Gravity Park';
const COUNTED = 6;                   // features the judges count (the best)
const FALL = 7;                      // flow points off for each fall
const STALL = 3;                     // ...and for each stop
const PRIZES = [2000, 1200, 800, 400, 400, 400];
const REPUTATION = [500, 320, 220, 120, 120, 120];
const COUNTDOWN = 3;
const LONGEST = 150;                 // seconds: then you're out
const PUSH_OFF = 7;                  // m/s out of the start (the start ramp)
const OUTSIDE = 3;                   // seconds you may be outside the park's markers
const RUN_IN = 4;                    // metres below the lines' top: the start
const FINISH = 40;                   // metres below the last feature's landing: the finish
const TAKEOFF_REACH = 7;             // metres from a kicker's lip: you jumped off it

// (invented riders)
const RIVALS: [string, string][] = [
    ['J. Aufdenblatten', 'SUI'], ['R. Imseng', 'SUI'], ['L. Perren', 'SUI'], ['M. Dahl', 'NOR'], ['O. Strand', 'NOR'],
    ['K. Sato', 'JPN'], ['B. Walsh', 'USA'], ['T. Reid', 'NZL'], ['E. Laine', 'FIN'], ['A. Huber', 'AUT'],
    ['C. Moreau', 'FRA'], ['S. Lindqvist', 'SWE'], ['G. Bianchi', 'ITA'], ['D. Fraser', 'CAN']
];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

// A feature's best score in this run
interface Hit { feature: string; trick: string; kind: string; points: number; line: number }
type State = 'idle' | 'countdown' | 'running' | 'finished';

interface Kicker { name: string; x: number; z: number; dx: number; dz: number; half: number; table: number }

export class SlopestyleContest {
    private readonly ground: ResortGround;
    private readonly park: ParkCourse;
    private readonly kickers: Kicker[];
    private readonly features: GroundFeature[];
    private readonly hud: HTMLDivElement;
    private readonly hint: HTMLDivElement;
    private readonly results: HTMLDivElement;
    private readonly keys = { enter: false, close: false };
    private state: State = 'idle';
    private time = 0;
    // the run so far
    private hits = new Map<string, Hit>();
    private falls = 0;
    private stalls = 0;
    private slow = 0;                    // seconds going too slowly (a stop)
    private wasDown = false;
    private wasAir = false;
    private takeoff = { x: 0, z: 0 };
    private flashTimer = 0;
    private quitting = false;
    private outside = 0;
    private readonly end: number;        // (down: the finish line)

    // `kickers`: every park's kicker spots; `features`: every park's rails and boxes
    constructor(ground: ResortGround, macro: MacroMaps, park: ParkCourse, kickers: Kicker[], features: GroundFeature[]) {
        this.ground = ground;
        this.park = park;
        this.kickers = kickers;
        this.features = features;
        // the finish: a run-out below the lowest feature (the park's strip
        // goes on further, but the lines end there)
        let last = park.from + 100;
        for (const i of park.kickers) {
            const k = kickers[i];
            last = Math.max(last, this.locate(k.x, k.z).down + k.table + 16);
        }
        for (const i of park.features) {
            const o = features[i].frame!;
            last = Math.max(last, this.locate(o.ox, o.oz).down + features[i].length);
        }
        this.end = Math.min(park.to - 4, last + FINISH);
        this.buildVenue(macro);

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
        window.addEventListener('keydown', event => {
            if (isMenuOpen() || event.repeat) return;
            const key = event.key.toLowerCase();
            if (key === 'enter') this.keys.enter = true;
            if (key === 'x') this.keys.close = true;
        });
        this.hud.addEventListener('mousedown', event => event.preventDefault());
        this.hud.addEventListener('click', event => {
            if ((event.target as HTMLElement).closest('.race-quit')) this.quitting = true;
        });
        watchTricks(event => this.judge(event));
        registerRaces({ rows: () => [this.row()], go: () => this.goToStart() }, 'slopestyle');
        console.log(`ALPINE: slopestyle contest in the ${PARK}, ${Math.round(this.end - park.from)} m, ${park.kickers.length} kickers and ${park.features.length} rails and boxes`);
    }

    get active(): boolean {
        return this.state === 'countdown' || this.state === 'running';
    }

    // A point of the park: `down` along its fall line, `across` it
    private point(down: number, across: number): { x: number; z: number } {
        const p = this.park;
        return { x: p.px * across + p.dx * down, z: p.pz * across + p.dz * down };
    }

    private locate(x: number, z: number): { down: number; across: number } {
        const p = this.park;
        return { down: x * p.dx + z * p.dz, across: x * p.px + z * p.pz };
    }

    private get heading(): number {
        return Math.atan2(this.park.dx, this.park.dz) * 180 / Math.PI;
    }

    // ---------- THE FIELD ----------

    private field(): { name: string; nation: string; score: number }[] {
        const level = levelOf(career.reputation).level;
        const k = (DIFFICULTY[settings.raceDifficulty] ?? DIFFICULTY.normal).time;
        let score = Math.min(93, 52 + level * 3.4) * (2 - k);
        let seed = 2003 + level * 6151;
        const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        const names = RIVALS.slice();
        const out: { name: string; nation: string; score: number }[] = [];
        for (let n = 0; n < 9; n++) {
            const [name, nation] = names.splice(Math.floor(random() * names.length), 1)[0];
            out.push({ name, nation, score: Math.round(Math.max(20, Math.min(99, score)) * 10) / 10 });
            score -= 0.8 + random() * 3.2;
        }
        return out;
    }

    private row(): RaceRow {
        return {
            id: ID, title: 'SLOPESTYLE', name: `Slopestyle · ${PARK}`,
            detail: `${Math.round(this.end - this.park.from)} m · ${this.park.kickers.length} kickers, ${this.park.features.length} rails and boxes · judged: tricks 60, variety 20, flow 20`,
            level: LEVEL, scored: true,
            board: this.field().map(f => ({ name: f.name, nation: f.nation, time: -f.score }))
        };
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, busy: boolean) {
        const keys = { ...this.keys };
        this.keys.enter = this.keys.close = false;
        const quit = this.quitting;
        this.quitting = false;
        this.flashTimer -= dt;
        if (this.flashTimer <= 0) this.flash('');

        if (this.state === 'countdown') {
            this.time += dt;
            this.holdAtStart();
            const left = COUNTDOWN - this.time;
            this.setText('.race-countdown', left > 0.5 ? String(Math.ceil(left - 0.5)) : 'DROP IN!');
            if (keys.close || quit) return this.stop('');
            if (left <= 0) {
                this.state = 'running';
                this.time = 0;
                player.speed = PUSH_OFF;
            }
            return;
        }
        if (this.state === 'running') {
            if (keys.close || quit) return this.stop('RUN ABANDONED');
            this.run(dt);
            return;
        }
        if (this.state === 'finished') {
            if (keys.close) { this.results.classList.remove('open'); this.state = 'idle'; return; }
            if (keys.enter) { this.results.classList.remove('open'); this.begin(); return; }
        }

        // at the start: the hint, and ENTER to go
        const start = this.point(this.park.from + RUN_IN, this.park.middle);
        const near = !busy && !player.riding && Math.hypot(player.x - start.x, player.z - start.z) < 16;
        const level = levelOf(career.reputation).level;
        const text = !near ? '' : level < LEVEL
            ? `SLOPESTYLE · ${PARK.toUpperCase()} · REACH LEVEL ${LEVEL} TO ENTER`
            : `SLOPESTYLE · ${PARK.toUpperCase()} · PRESS ENTER TO DROP IN · TO BEAT ${this.field()[0].score.toFixed(1)} PTS`;
        if (this.hint.textContent !== text) this.hint.textContent = text;
        this.hint.classList.toggle('open', !!text);
        if (near && level >= LEVEL && keys.enter && this.state !== 'finished') this.begin();
    }

    // ---------- THE RUN ----------

    goToStart() {
        const p = this.point(this.park.from + RUN_IN - 8, this.park.middle);
        placePlayer(p.x, p.z, this.heading);
        resetSkiTracks();
        snapCamera();
    }

    private begin() {
        this.hint.classList.remove('open');
        this.state = 'countdown';
        this.time = 0;
        this.hits.clear();
        this.falls = 0;
        this.stalls = 0;
        this.slow = 0;
        this.wasDown = false;
        this.wasAir = false;
        this.outside = 0;
        const p = this.point(this.park.from + RUN_IN, this.park.middle);
        placePlayer(p.x, p.z, this.heading);
        resetSkiTracks();
        snapCamera();
        this.results.classList.remove('open');
        this.hud.classList.add('open');
        this.hud.innerHTML = `
            <div class="race-hud-title">SLOPESTYLE · ${PARK.toUpperCase()} · TO BEAT ${this.field()[0].score.toFixed(1)} PTS</div>
            <div class="race-hud-clock">0:00.00</div>
            <div class="race-hud-live"></div>
            <div class="race-hud-gates"></div>
            <div class="race-hud-split"></div>
            <div class="race-countdown"></div>
            <button class="race-quit">QUIT RUN (X)</button>`;
    }

    private holdAtStart() {
        const p = this.point(this.park.from + RUN_IN, this.park.middle);
        player.x = p.x;
        player.z = p.z;
        player.y = this.ground.surfaceHeight(p.x, p.z);
        player.heading = this.heading;
        player.speed = 0;
    }

    private run(dt: number) {
        const park = this.park;
        this.time += dt;
        if (this.time > LONGEST) return this.stop('TOO SLOW');
        const where = this.locate(player.x, player.z);
        // (outside the park's markers: a few seconds to get back in)
        if (Math.abs(where.across - park.middle) > park.half + 2 || where.down < park.from - 10) {
            this.outside += dt;
            if (this.outside > OUTSIDE) return this.stop('OUT OF THE PARK');
            this.flash('BACK INTO THE PARK!', 'bad');
        } else {
            this.outside = 0;
        }
        if (where.down >= this.end) return this.finish();

        // falls and stops
        const isDown = player.crashTimer > 0;
        if (isDown && !this.wasDown) { this.falls++; this.flash(`FALL · −${FALL} FLOW`, 'bad'); }
        this.wasDown = isDown;
        if (!isDown && !player.airborne && player.sliding < 0 && this.time > 3 && player.speed < 2.5) {
            this.slow += dt;
            if (this.slow > 2 && this.slow - dt <= 2) { this.stalls++; this.flash(`STOPPED · −${STALL} FLOW`, 'bad'); }
        } else this.slow = 0;

        // where you took off (to know which kicker a landing was off)
        if (player.airborne && !this.wasAir) this.takeoff = { x: player.x, z: player.z };
        this.wasAir = player.airborne;

        this.setText('.race-hud-clock', formatTime(this.time));
        const counted = this.counted();
        const sum = counted.reduce((s, h) => s + h.points, 0);
        this.setText('.race-hud-gates', `FEATURES ${this.hits.size}   ·   TRICKS ${sum.toFixed(1)} / 60   ·   ${Math.max(0, Math.round(this.end - where.down))} M TO GO`);
        this.setText('.race-countdown', this.time < 0.8 ? 'DROP IN!' : '');
    }

    // The judges see a landing or a slide: which feature, how good
    private judge(e: TrickEvent) {
        if (this.state !== 'running') return;
        let hit: Hit | null = null;
        if (e.kind === 'air') {
            // off one of the park's kickers?
            let best = -1, bestD = TAKEOFF_REACH;
            for (const i of this.park.kickers) {
                const k = this.kickers[i];
                const d = Math.hypot(this.takeoff.x - k.x, this.takeoff.z - k.z);
                if (d < bestD) { bestD = d; best = i; }
            }
            if (best < 0) return;
            const k = this.kickers[best];
            const size = /XL/.test(k.name) ? 5 : /LARGE/.test(k.name) ? 4 : /MEDIUM/.test(k.name) ? 3 : 2;
            const spin = [0, 0.5, 1.5, 2.2, 3][Math.min(4, e.halfTurns)] + Math.max(0, e.halfTurns - 4) * 0.5;
            const flip = e.flipTurns >= 2 ? 4 : e.flipTurns === 1 ? 2.5 : 0;
            const parts: string[] = [];
            if (e.flipTurns) parts.push(e.flipTurns >= 2 ? 'DOUBLE FLIP' : 'FLIP');
            if (e.halfTurns) parts.push(String(e.halfTurns * 180));
            if (e.grab) parts.push('GRAB');
            const trick = parts.length ? parts.join(' ') : 'STRAIGHT AIR';
            const landing = e.quality === 'crash' ? 0 : e.quality === 'sketchy' ? 0.55 : 1;
            const points = Math.min(10, (size + spin + flip + (e.grab ? 1 : 0)) * landing);
            hit = { feature: `kicker ${best}`, trick: `${k.name}: ${trick}`, kind: e.flipTurns ? 'flip' : e.halfTurns ? `spin ${e.halfTurns}` : e.grab ? 'grab' : 'straight', points, line: this.lineOf(k.x, k.z) };
            this.flash(`${k.name} · ${trick}${e.quality === 'clean' ? '' : e.quality === 'sketchy' ? ' (SKETCHY)' : ' · FALL'} · ${points.toFixed(1)}`, points > 0 ? 'good' : 'bad');
        } else {
            const index = player.sliding;
            if (!this.park.features.includes(index)) return;
            const f = this.features[index];
            const name = f.name ?? (f.kind === 'rail' ? 'RAIL' : 'BOX');
            const base = (f.kind === 'rail' ? 3 : 2) + (/KINK|DOWN/.test(name) ? 1 : 0);
            const all = clamp01(e.metres / Math.max(1, f.length));
            const points = Math.min(10, (base + (e.sideways ? 1.5 : 0) + all * 2) * (e.quality === 'clean' ? 1 : 0.4));
            const trick = `${e.sideways ? 'BOARDSLIDE' : '50-50'} ${name}`;
            const o = f.frame!;
            hit = { feature: `rail ${index}`, trick, kind: e.sideways ? 'boardslide' : '50-50', points, line: this.lineOf(o.ox, o.oz) };
            this.flash(`${trick} · ${Math.round(e.metres)} M · ${points.toFixed(1)}`, 'good');
        }
        const before = this.hits.get(hit.feature);
        if (!before || hit.points > before.points) this.hits.set(hit.feature, hit);
    }

    // which of the park's lines (across: lines are 30 m apart)
    private lineOf(x: number, z: number): number {
        return Math.round(this.locate(x, z).across / 30);
    }

    private counted(): Hit[] {
        return [...this.hits.values()].sort((a, b) => b.points - a.points).slice(0, COUNTED);
    }

    // ---------- THE JUDGES ----------

    private finish() {
        const all = [...this.hits.values()].filter(h => h.points > 0);
        const counted = this.counted();
        const tricks = counted.reduce((s, h) => s + h.points, 0);
        const jumps = all.some(h => h.feature.startsWith('kicker'));
        const rails = all.some(h => h.feature.startsWith('rail'));
        const kinds = new Set(all.map(h => h.kind)).size;
        const lines = new Set(all.map(h => h.line)).size;
        const variety = Math.min(20, (jumps ? 4 : 0) + (rails ? 4 : 0) + 2.5 * Math.min(4, kinds) + (lines > 1 ? 2 : 0));
        const flow = Math.max(0, 20 - FALL * this.falls - STALL * this.stalls - Math.max(0, 4 - all.length) * 2.5);
        const total = Math.round((tricks + variety + flow) * 10) / 10;

        const field = this.field();
        const board = [...field.map(f => ({ ...f, you: false })), { name: raceName(), nation: profile().nation, score: total, you: true }]
            .sort((a, b) => b.score - a.score);
        const place = board.findIndex(b => b.you) + 1;
        const before = career.races[ID];
        const repeat = before?.place === 1 ? 0.25 : before ? 0.5 : 1;
        const pay = (DIFFICULTY[settings.raceDifficulty] ?? DIFFICULTY.normal).pay;
        const chf = Math.round((PRIZES[place - 1] ?? 0) * pay * repeat);
        const rep = Math.round((REPUTATION[place - 1] ?? 0) * pay * repeat);
        const best = before ? -before.best : 0;
        careerRace(ID, -total, place);
        if (chf || rep) earn(chf, rep, `SLOPESTYLE · ${placeName(place).toUpperCase()}`);

        this.state = 'finished';
        this.hud.classList.remove('open');
        const rows = board.map((r, k) => `
            <div class="race-board-row${r.you ? ' you' : ''}">
                <span class="race-board-place">${k + 1}</span>
                <span class="race-board-name">${r.name}</span>
                <span class="race-board-nation">${r.nation}</span>
                <span class="race-board-time">${r.score.toFixed(1)}</span>
                <span class="race-board-gap"></span>
            </div>`).join('');
        const features = counted.length ? counted.map(h => `${h.trick} ${h.points.toFixed(1)}`).join('  ·  ') : 'No features scored';
        this.results.innerHTML = `
            <div class="race-results-title">SLOPESTYLE · ${PARK.toUpperCase()}</div>
            <div class="race-results-piste">${formatTime(this.time)} · ${all.length} feature${all.length === 1 ? '' : 's'}${this.falls ? ` · ${this.falls} fall${this.falls > 1 ? 's' : ''}` : ''}</div>
            <div class="race-results-place place-${Math.min(place, 4)}">${place === 1 ? 'WINNER' : placeName(place).toUpperCase()}</div>
            <div class="race-results-time">${total.toFixed(1)} PTS${total > best && before ? '<span> · NEW PERSONAL BEST</span>' : ''}</div>
            <div class="race-results-splits">
                <span class="good">TRICKS ${tricks.toFixed(1)} / 60</span>
                <span class="good">VARIETY ${variety.toFixed(1)} / 20</span>
                <span class="good">FLOW ${flow.toFixed(1)} / 20</span>
            </div>
            <div class="season-line">${features}</div>
            <div class="race-board">${rows}</div>
            <div class="race-results-prize">+${formatChf(chf)}  ·  +${rep} REP${repeat < 1 ? (repeat === 0.25 ? ' (already won: quarter prize)' : ' (repeat: half prize)') : ''}</div>
            <div class="race-results-keys">ENTER GO AGAIN  ·  X CLOSE</div>`;
        this.results.classList.add('open');
    }

    private stop(message: string) {
        this.state = 'idle';
        this.hud.classList.remove('open');
        if (!message) return;
        this.results.innerHTML = `<div class="race-results-place place-4">${message}</div><div class="race-results-keys">SKI BACK UP TO THE START TO TRY AGAIN</div>`;
        this.results.classList.add('open', 'brief');
        window.setTimeout(() => this.results.classList.remove('open', 'brief'), 2600);
    }

    // ---------- ON SCREEN ----------

    private setText(selector: string, text: string) {
        const el = this.hud.querySelector(selector);
        if (el && el.textContent !== text) el.textContent = text;
    }

    private flash(text: string, kind: 'good' | 'bad' = 'good') {
        const el = this.hud.querySelector<HTMLDivElement>('.race-hud-split');
        if (!el) return;
        if (el.textContent === text) return;
        el.textContent = text;
        el.className = `race-hud-split ${kind}`;
        if (text) this.flashTimer = 2.6;
    }

    // ---------- THE VENUE ----------

    // A start banner and a little start hut at the top of the park, the
    // judges' tower by the finish, the finish banner, blue markers down
    // both sides
    private buildVenue(macro: MacroMaps) {
        const g = this.ground, park = this.park;
        const solid = new MeshBuilder(), startText = new MeshBuilder(), finishText = new MeshBuilder();
        const WOOD: RGB = [120, 82, 50], POST: RGB = [70, 72, 78], BLUE: RGB = [26, 70, 190], SCAFFOLD: RGB = [150, 154, 160];
        const yaw = this.heading;
        const half = park.half;

        // a banner across the park on two posts
        const banner = (down: number, w: number, top: number, text: MeshBuilder) => {
            const l = this.point(down, park.middle - w), r = this.point(down, park.middle + w);
            const yl = g.surfaceHeight(l.x, l.z), yr = g.surfaceHeight(r.x, r.z);
            solid.addBeam([l.x, yl - 0.3, l.z], [l.x, yl + top + 0.6, l.z], 0.1, POST, 8);
            solid.addBeam([r.x, yr - 0.3, r.z], [r.x, yr + top + 0.6, r.z], 0.1, POST, 8);
            addObstacle(l.x, l.z, 0.3, 'the banner post');
            addObstacle(r.x, r.z, 0.3, 'the banner post');
            const y = Math.max(yl, yr) + top;
            for (const face of [1, -1]) {
                // (facing up the hill, and down it)
                const nx = -park.dx * face, nz = -park.dz * face;
                text.addSurface(1, 1, (row, col) => {
                    const t = face > 0 ? 1 - col : col;
                    const x = l.x + (r.x - l.x) * (0.015 + t * 0.97), z = l.z + (r.z - l.z) * (0.015 + t * 0.97);
                    return [x + nx * 0.03, y + (row ? 0 : 1.5), z + nz * 0.03];
                }, { uv: (row, col) => [col, row], color: () => [255, 255, 255], facing: [nx, 0, nz] });
            }
        };
        // (the banners over the middle line: the jump line's start and
        // finish; the hut and tower out to the sides)
        const span = 7;
        banner(park.from + RUN_IN + 3, span, 3, startText);
        banner(this.end, span, 3.4, finishText);

        // the start hut, to one side of the start
        const hut = this.point(park.from + RUN_IN - 2, park.middle + span + 4);
        solid.transform = new pc.Mat4().setTRS(new pc.Vec3(hut.x, g.surfaceHeight(hut.x, hut.z), hut.z), new pc.Quat().setFromEulerAngles(0, yaw, 0), pc.Vec3.ONE);
        solid.addRoundedBox([0, 1.3, 0], [3.4, 2.6, 2.4], 0.03, WOOD);
        solid.addRoundedBox([0, 2.75, 0], [4.0, 0.3, 3.0], 0.1, [60, 40, 28]);
        solid.addRoundedBox([0, 2.95, 0], [3.9, 0.12, 2.9], 0.2, [245, 247, 250]);
        solid.addRoundedBox([0, 1.05, 1.21], [1.4, 2.0, 0.04], 0.05, [26, 24, 22]);
        solid.transform = null;
        addObstacle(hut.x, hut.z, 2, 'the start hut');

        // the judges' tower: scaffolding, a deck with a cabin, by the finish
        const tower = this.point(this.end - 14, park.middle - span - 6);
        const ty = g.surfaceHeight(tower.x, tower.z);
        solid.transform = new pc.Mat4().setTRS(new pc.Vec3(tower.x, ty, tower.z), new pc.Quat().setFromEulerAngles(0, yaw + 90, 0), pc.Vec3.ONE);
        for (const [cx, cz] of [[-1.6, -1.4], [1.6, -1.4], [-1.6, 1.4], [1.6, 1.4]]) {
            solid.addBeam([cx, -0.6, cz], [cx, 4.2, cz], 0.05, SCAFFOLD, 6);
        }
        for (const y of [1.4, 2.8]) {
            solid.addBeam([-1.6, y, -1.4], [1.6, y, -1.4], 0.035, SCAFFOLD, 5);
            solid.addBeam([-1.6, y, 1.4], [1.6, y, 1.4], 0.035, SCAFFOLD, 5);
            solid.addBeam([-1.6, y, -1.4], [-1.6, y, 1.4], 0.035, SCAFFOLD, 5);
            solid.addBeam([1.6, y, -1.4], [1.6, y, 1.4], 0.035, SCAFFOLD, 5);
        }
        solid.addBeam([-1.6, 0.2, -1.4], [1.6, 2.8, -1.4], 0.03, SCAFFOLD, 5);
        solid.addBeam([-1.6, 0.2, 1.4], [1.6, 2.8, 1.4], 0.03, SCAFFOLD, 5);
        solid.addRoundedBox([0, 4.25, 0], [3.8, 0.14, 3.4], 0.03, [90, 70, 52]);
        solid.addRoundedBox([0, 5.25, -0.4], [3.4, 1.9, 2.4], 0.03, [232, 234, 238]);
        solid.addRoundedBox([0, 5.45, 0.81], [3.0, 0.8, 0.04], 0.03, [40, 58, 80]);      // (the window, to the park)
        solid.addRoundedBox([0, 6.3, -0.3], [3.9, 0.16, 3.0], 0.05, [196, 30, 36]);
        solid.addRoundedBox([0, 4.75, 1.65], [3.8, 0.9, 0.05], 0.03, [196, 30, 36]);      // (the deck's front board)
        solid.transform = null;
        addObstacle(tower.x, tower.z, 2.6, 'the judges\' tower');

        // the edge markers, both sides, every 16 m
        for (let d = park.from + RUN_IN; d < this.end; d += 16) {
            for (const side of [-1, 1]) {
                const p = this.point(d, park.middle + side * half);
                const y = g.surfaceHeight(p.x, p.z);
                solid.addBeam([p.x, y - 0.2, p.z], [p.x, y + 1.3, p.z], 0.022, BLUE, 5);
                solid.addRoundedBox([p.x + park.dx * 0.18, y + 1.15, p.z + park.dz * 0.18], [0.04, 0.26, 0.34], 0.1, BLUE);
            }
        }

        const lit = new pc.StandardMaterial();
        lit.diffuseVertexColor = true;
        lit.useMetalness = true;
        lit.metalness = 0;
        lit.gloss = 0.3;
        applyMountainLight(lit, macro);
        lit.update();
        const venue = new pc.Entity('Slopestyle contest');
        for (const [b, m] of [[solid, lit], [startText, bannerMaterial('SLOPESTYLE  ·  GRAVITY PARK  ·  START', '#111418', macro)], [finishText, bannerMaterial('ZIEL  ·  FINISH  ·  ARRIVÉE', '#1d3f8f', macro)]] as const) {
            const e = new pc.Entity();
            e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), m)], castShadows: true, receiveShadows: true });
            venue.addChild(e);
        }
        app.root.addChild(venue);
    }
}
