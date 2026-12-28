import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen } from '../menu';
import { settings } from '../settings';
import { career, careerRace, earn, formatChf, formatTime, levelOf, placeName, raceName, profile, registerRaces, type RaceRow } from '../career';
import { addObstacle } from '../world/obstacles';
import { applyMountainLight } from './terrainMaterial.ts';
import { DIFFICULTY } from './resortRaces.ts';
import type { MogulField } from './moguls.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// THE MOGUL CONTEST ON THE TRIFTJI
// A judged event, set up the way real mogul contests are: the steepest
// 240 m of the Triftji's moguls, two air jumps on the way down (the
// moguls smoothed out before and after each, for the take-off and the
// landing), a start hut at the top and a finish arch at the bottom.
// Ski up to the start and press ENTER. You're scored out of 100:
//
//   TURNS  60   turn after turn down the moguls: enough of them, in an
//               even rhythm, staying in the fall line (not traversing);
//               every fall costs 12
//   AIR    20   each jump up to 10: a clean landing 4, a 360 +3 (720
//               +5), a flip +5, a grab +1; land it badly and it's 0
//   SPEED  20   your time down the course
//
// The other skiers' scores are on the board: beat them for the prize.
// Their level rises with yours (and with the menu's race difficulty).
// --------------------------------------------------

const ID = 'moguls-triftji';
const LEVEL = 2;                     // career level needed to enter
const COURSE = 240;                  // metres of course
const JUMPS = [75, 175];             // metres down the course: the jumps' lips
const KICK_HEIGHT = 1.1;             // metres: the jump's lip above the snow
const KICK_RAMP = 4.5;               // metres of ramp up to it
const KICK_HALF = 2.2;               // metres: half its width
const TURN_EVERY = 9;                // metres of course per turn the judges want (at least)
const FALL = 12;                     // points off the turns for each fall
const PRIZES = [1500, 900, 600, 300, 300, 300];
const REPUTATION = [450, 300, 200, 100, 100, 100];
const COUNTDOWN = 3;
const LONGEST = 120;                 // seconds: then you're out
const PUSH_OFF = 4;                  // m/s out of the start gate
const OUTSIDE = 3;                   // seconds you may be outside the markers

// (invented skiers)
const RIVALS: [string, string][] = [
    ['N. Kalbermatten', 'SUI'], ['L. Furrer', 'SUI'], ['M. Gsponer', 'SUI'], ['É. Tremblay', 'CAN'], ['S. Gagnon', 'CAN'],
    ['K. Ito', 'JPN'], ['Y. Mori', 'JPN'], ['T. Jensen', 'NOR'], ['A. Berglund', 'SWE'], ['P. Novotný', 'CZE'],
    ['J. Carter', 'USA'], ['C. Lambert', 'FRA'], ['F. Moser', 'AUT'], ['D. Kuzmin', 'KAZ']
];

export interface MogulCourse {
    field: MogulField;
    start: number;                   // metres down the run
    end: number;
    jumps: number[];                 // (metres down the run)
}

const smooth = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

// The course, set into the snow (before the terrain is built): the
// moguls smoothed out round the jumps, and the jumps themselves
export function setUpMogulCourse(ground: ResortGround): MogulCourse | null {
    const field = ground.moguls[0];
    if (!field || field.runLength < COURSE + 100) return null;
    const start = field.steepest(COURSE, (x, z) => ground.landHeight(x, z));
    const jumps = JUMPS.map(d => start + d);
    // (a smooth start ramp to push off from, into the moguls)
    field.smoothOut(start - 12, start + 6, 6);
    for (const lip of jumps) {
        field.smoothOut(lip - 8, lip + 8, 3);
        const p = field.pointDown(lip);
        const reach = KICK_RAMP + KICK_HALF + 2;
        ground.addSnow({
            fine: true,
            minX: p.x - reach, maxX: p.x + reach, minZ: p.z - reach, maxZ: p.z + reach,
            height: (x, z) => {
                const a = (x - p.x) * p.dirX + (z - p.z) * p.dirZ;
                const c = (x - p.x) * -p.dirZ + (z - p.z) * p.dirX;
                if (a < -KICK_RAMP || a > 0.9 || Math.abs(c) > KICK_HALF + 1) return 0;
                const side = 1 - smooth(KICK_HALF, KICK_HALF + 1, Math.abs(c));
                const up = a <= 0 ? Math.pow((a + KICK_RAMP) / KICK_RAMP, 1.6) : Math.pow(1 - a / 0.9, 2);
                return KICK_HEIGHT * up * side;
            }
        });
    }
    console.log(`ALPINE: mogul contest on the Triftji, ${COURSE} m from ${Math.round(start)} m down the run, jumps at ${JUMPS.join(' and ')} m`);
    return { field, start, end: start + COURSE, jumps };
}

interface Air { done: boolean; points: number; name: string }
type State = 'idle' | 'countdown' | 'running' | 'finished';

export class MogulContest {
    private readonly ground: ResortGround;
    private readonly course: MogulCourse;
    private readonly hud: HTMLDivElement;
    private readonly hint: HTMLDivElement;
    private readonly results: HTMLDivElement;
    private readonly keys = { enter: false, close: false };
    private state: State = 'idle';
    private time = 0;
    // the run so far
    private turns: number[] = [];
    private side = 0;
    private deviation = 0;
    private falls = 0;
    private wasDown = false;
    private airs: Air[] = [];
    private inAir = -1;                  // the jump you're flying off (-1: none)
    private spin = 0; private flip = 0; private grab = 0;
    private landing = -1;                // seconds since landing a jump (checking it was clean)
    private flashTimer = 0;
    private quitting = false;
    private outside = 0;                 // seconds outside the course's markers

    constructor(ground: ResortGround, macro: MacroMaps, course: MogulCourse) {
        this.ground = ground;
        this.course = course;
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
        registerRaces({ rows: () => [this.row()], go: () => this.goToStart() }, 'moguls');
    }

    get active(): boolean {
        return this.state === 'countdown' || this.state === 'running';
    }

    // ---------- THE FIELD ----------

    // The other skiers' scores (best first), for your level and the menu's difficulty
    private field(): { name: string; nation: string; score: number }[] {
        const level = levelOf(career.reputation).level;
        const k = (DIFFICULTY[settings.raceDifficulty] ?? DIFFICULTY.normal).time;
        let score = Math.min(94, 56 + level * 3.2) * (2 - k);
        // (the same field each time at a level: a seeded shuffle)
        let seed = 1009 + level * 7919;
        const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        const names = RIVALS.slice();
        const out: { name: string; nation: string; score: number }[] = [];
        for (let n = 0; n < 9; n++) {
            const [name, nation] = names.splice(Math.floor(random() * names.length), 1)[0];
            out.push({ name, nation, score: Math.round(Math.max(20, Math.min(99, score)) * 10) / 10 });
            score -= 0.6 + random() * 2.8;
        }
        return out;
    }

    private row(): RaceRow {
        return {
            id: ID, title: 'MOGUL CONTEST', name: 'Moguls · Triftji (33)',
            detail: `${COURSE} m of moguls, 2 air jumps · judged: turns 60, air 20, speed 20`,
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
            this.setText('.race-countdown', left > 0.5 ? String(Math.ceil(left - 0.5)) : 'GO!');
            if (keys.close || quit) return this.stop('');
            if (left <= 0) {
                this.state = 'running';
                this.time = 0;
                // (pushing out of the start gate)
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
        const start = this.course.field.pointDown(this.course.start);
        const near = !busy && !player.riding && Math.hypot(player.x - start.x, player.z - start.z) < 14;
        const level = levelOf(career.reputation).level;
        const text = !near ? '' : level < LEVEL
            ? `MOGUL CONTEST · TRIFTJI · REACH LEVEL ${LEVEL} TO ENTER`
            : `MOGUL CONTEST · TRIFTJI · PRESS ENTER TO START · TO BEAT ${this.field()[0].score.toFixed(1)} PTS`;
        if (this.hint.textContent !== text) this.hint.textContent = text;
        this.hint.classList.toggle('open', !!text);
        if (near && level >= LEVEL && keys.enter && this.state !== 'finished') this.begin();
    }

    // ---------- THE RUN ----------

    goToStart() {
        const p = this.course.field.pointDown(this.course.start - 6);
        placePlayer(p.x, p.z, Math.atan2(p.dirX, p.dirZ) * 180 / Math.PI);
        resetSkiTracks();
        snapCamera();
    }

    private begin() {
        this.hint.classList.remove('open');
        this.state = 'countdown';
        this.time = 0;
        this.turns = [];
        this.side = 0;
        this.deviation = 0;
        this.falls = 0;
        this.wasDown = false;
        this.airs = this.course.jumps.map(() => ({ done: false, points: 0, name: '' }));
        this.inAir = -1;
        this.landing = -1;
        this.outside = 0;
        const p = this.course.field.pointDown(this.course.start);
        placePlayer(p.x, p.z, Math.atan2(p.dirX, p.dirZ) * 180 / Math.PI);
        resetSkiTracks();
        snapCamera();
        this.results.classList.remove('open');
        this.hud.classList.add('open');
        this.hud.innerHTML = `
            <div class="race-hud-title">MOGUL CONTEST · TRIFTJI · TO BEAT ${this.field()[0].score.toFixed(1)} PTS</div>
            <div class="race-hud-clock">0:00.00</div>
            <div class="race-hud-live"></div>
            <div class="race-hud-gates"></div>
            <div class="race-hud-split"></div>
            <div class="race-countdown"></div>
            <button class="race-quit">QUIT RUN (X)</button>`;
    }

    // Held still in the start hut
    private holdAtStart() {
        const p = this.course.field.pointDown(this.course.start);
        player.x = p.x;
        player.z = p.z;
        player.y = this.ground.surfaceHeight(p.x, p.z);
        player.heading = Math.atan2(p.dirX, p.dirZ) * 180 / Math.PI;
        player.speed = 0;
    }

    private run(dt: number) {
        const c = this.course;
        this.time += dt;
        const where = c.field.locate(player.x, player.z);
        if (this.time > LONGEST) return this.stop('TOO SLOW');
        // (outside the markers: a few seconds to get back in)
        if (!where || Math.abs(where.across) > c.field.halfWidth + 1) {
            this.outside += dt;
            if (this.outside > OUTSIDE) return this.stop('OFF THE COURSE');
            this.flash('BACK ON THE COURSE!', 'bad');
            if (!where) return;
        } else {
            this.outside = 0;
        }
        const down = where.down;
        if (down >= c.end) return this.finish();

        // turning: across the fall line one way, then the other
        const p = c.field.pointDown(down);
        const fallLine = Math.atan2(p.dirX, p.dirZ) * 180 / Math.PI;
        const off = ((player.heading - fallLine) % 360 + 540) % 360 - 180;
        this.deviation += Math.min(1, Math.abs(Math.sin(off * Math.PI / 180))) * dt;
        // (only while skiing: not wiggling on the spot)
        const side = player.speed < 2 ? 0 : off > 7 ? 1 : off < -7 ? -1 : 0;
        if (side && side !== this.side) {
            if (this.side) this.turns.push(down);
            this.side = side;
        }

        // falls
        const isDown = player.crashTimer > 0;
        if (isDown && !this.wasDown) { this.falls++; this.flash(`FALL · −${FALL}`, 'bad'); }
        this.wasDown = isDown;

        // the jumps
        c.jumps.forEach((lip, j) => {
            const air = this.airs[j];
            if (air.done || this.inAir >= 0) return;
            if (player.airborne && down > lip - 3 && down < lip + 6) {
                this.inAir = j;
                this.spin = 0; this.flip = 0; this.grab = 0;
            } else if (down > lip + 8) {
                air.done = true;
                air.name = 'NO AIR';
                this.flash(`JUMP ${j + 1} · NO AIR · 0`, 'bad');
            }
        });
        if (this.inAir >= 0) {
            if (player.airborne) {
                this.spin = Math.max(this.spin, Math.abs(player.airRotation));
                this.flip = Math.max(this.flip, Math.abs(player.flipRotation));
                this.grab = Math.max(this.grab, player.grabTime);
            } else {
                // landed: clean if you're still up a moment later
                if (this.landing < 0) this.landing = 0;
                this.landing += dt;
                if (isDown || this.landing > 0.6) this.scoreAir(this.inAir, !isDown);
            }
        }

        this.setText('.race-hud-clock', formatTime(this.time));
        const airs = this.airs.map((a, j) => `AIR ${j + 1} ${a.done ? a.points.toFixed(1) : '–'}`).join('   ');
        this.setText('.race-hud-gates', `TURNS ${this.turns.length}   ·   ${airs}   ·   ${Math.max(0, Math.round(c.end - down))} M TO GO`);
        this.setText('.race-countdown', this.time < 0.8 ? 'GO!' : '');
    }

    private scoreAir(j: number, clean: boolean) {
        const air = this.airs[j];
        air.done = true;
        this.inAir = -1;
        this.landing = -1;
        if (!clean) { air.points = 0; air.name = 'LANDING FALL'; this.flash(`JUMP ${j + 1} · LANDING FALL · 0`, 'bad'); return; }
        const spins = Math.round(this.spin / 180) * 180;
        const parts: string[] = [];
        let points = 4;
        if (spins >= 720) { points += 5; parts.push(`${spins}`); } else if (spins >= 360) { points += 3; parts.push('360'); }
        if (this.flip >= 300) { points += 5; parts.push('FLIP'); }
        if (this.grab >= 0.3) { points += 1; parts.push('GRAB'); }
        air.points = Math.min(10, points);
        air.name = parts.length ? parts.join(' · ') : 'STRAIGHT AIR';
        this.flash(`JUMP ${j + 1} · ${air.name} · ${air.points.toFixed(1)}`, 'good');
    }

    // ---------- THE JUDGES ----------

    private finish() {
        const c = this.course;
        // any jump not flown (skied round it)
        this.airs.forEach(a => { if (!a.done) { a.done = true; a.name = 'NO AIR'; } });
        const skied = c.end - c.start;
        const count = clamp01(this.turns.length / (skied / TURN_EVERY));
        const gaps = this.turns.slice(1).map((d, k) => d - this.turns[k]);
        let rhythm = 0;
        if (gaps.length >= 3) {
            const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length;
            const spread = Math.sqrt(gaps.reduce((s, g) => s + (g - mean) ** 2, 0) / gaps.length);
            rhythm = clamp01(1 - spread / mean / 0.6);
        }
        const fallLine = clamp01(1 - (this.deviation / Math.max(1, this.time) - 0.25) / 0.45);
        const turns = Math.max(0, 60 * (0.4 * count + 0.3 * rhythm + 0.3 * fallLine) - FALL * this.falls);
        const air = this.airs.reduce((s, a) => s + a.points, 0);
        const speed = 20 * clamp01((skied / this.time - 4.5) / (10.5 - 4.5));
        const total = Math.round((turns + air + speed) * 10) / 10;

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
        if (chf || rep) earn(chf, rep, `MOGUL CONTEST · ${placeName(place).toUpperCase()}`);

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
        const airs = this.airs.map((a, j) => `JUMP ${j + 1}: ${a.name} ${a.points.toFixed(1)}`).join('  ·  ');
        this.results.innerHTML = `
            <div class="race-results-title">MOGUL CONTEST · TRIFTJI</div>
            <div class="race-results-piste">${formatTime(this.time)} · ${this.turns.length} turns${this.falls ? ` · ${this.falls} fall${this.falls > 1 ? 's' : ''}` : ''}</div>
            <div class="race-results-place place-${Math.min(place, 4)}">${place === 1 ? 'WINNER' : placeName(place).toUpperCase()}</div>
            <div class="race-results-time">${total.toFixed(1)} PTS${total > best && before ? '<span> · NEW PERSONAL BEST</span>' : ''}</div>
            <div class="race-results-splits">
                <span class="good">TURNS ${turns.toFixed(1)} / 60</span>
                <span class="good">AIR ${air.toFixed(1)} / 20</span>
                <span class="good">SPEED ${speed.toFixed(1)} / 20</span>
            </div>
            <div class="season-line">${airs}</div>
            <div class="race-board">${rows}</div>
            <div class="race-results-prize">+${formatChf(chf)}  ·  +${rep} REP${repeat < 1 ? (repeat === 0.25 ? ' (already won: quarter prize)' : ' (repeat: half prize)') : ''}</div>
            <div class="race-results-keys">ENTER GO AGAIN  ·  X CLOSE</div>`;
        this.results.classList.add('open');
    }

    private stop(message: string) {
        this.state = 'idle';
        this.inAir = -1;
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
        if (text) this.flashTimer = 2.4;
    }

    // ---------- THE VENUE ----------

    // A start hut and banner at the top, blue markers down both edges,
    // red flags either side of each jump, the finish arch at the bottom
    private buildVenue(macro: MacroMaps) {
        const g = this.ground, c = this.course, f = c.field;
        const solid = new MeshBuilder(), startText = new MeshBuilder(), finishText = new MeshBuilder();
        const WOOD: RGB = [120, 82, 50], POST: RGB = [70, 72, 78], BLUE: RGB = [26, 70, 190], RED: RGB = [214, 30, 34];
        const half = Math.max(5, f.halfWidth - 1);

        // the start hut, beside the course
        const s = f.pointDown(c.start);
        const rx = -s.dirZ, rz = s.dirX;
        const hx = s.x + rx * (half + 3.5) - s.dirX * 1.5, hz = s.z + rz * (half + 3.5) - s.dirZ * 1.5;
        const yaw = Math.atan2(s.dirX, s.dirZ) * 180 / Math.PI;
        solid.transform = new pc.Mat4().setTRS(new pc.Vec3(hx, g.surfaceHeight(hx, hz), hz), new pc.Quat().setFromEulerAngles(0, yaw, 0), pc.Vec3.ONE);
        solid.addRoundedBox([0, 1.3, 0], [3.4, 2.6, 2.4], 0.03, WOOD);
        solid.addRoundedBox([0, 2.75, 0], [4.0, 0.3, 3.0], 0.1, [60, 40, 28]);
        solid.addRoundedBox([0, 2.95, 0], [3.9, 0.12, 2.9], 0.2, [245, 247, 250]);
        solid.addRoundedBox([0, 1.05, 1.21], [1.4, 2.0, 0.04], 0.05, [26, 24, 22]);
        solid.transform = null;
        addObstacle(hx, hz, 2, 'the start hut');

        // a banner on two posts across the course
        const banner = (down: number, w: number, top: number, text: MeshBuilder) => {
            const p = f.pointDown(down);
            const ux = -p.dirZ, uz = p.dirX;
            const yl = g.surfaceHeight(p.x - ux * w, p.z - uz * w), yr = g.surfaceHeight(p.x + ux * w, p.z + uz * w);
            solid.addBeam([p.x - ux * w, yl - 0.3, p.z - uz * w], [p.x - ux * w, yl + top + 0.6, p.z - uz * w], 0.09, POST, 8);
            solid.addBeam([p.x + ux * w, yr - 0.3, p.z + uz * w], [p.x + ux * w, yr + top + 0.6, p.z + uz * w], 0.09, POST, 8);
            addObstacle(p.x - ux * w, p.z - uz * w, 0.3, 'the banner post');
            addObstacle(p.x + ux * w, p.z + uz * w, 0.3, 'the banner post');
            const y = Math.max(yl, yr) + top;
            for (const face of [1, -1]) {
                const nx = -uz * face, nz = ux * face;
                text.addSurface(1, 1, (r, col) => {
                    const t = face > 0 ? col : 1 - col;
                    return [p.x + ux * w * (2 * t - 1) * 0.97 + nx * 0.03, y + (r ? 0 : 0.9), p.z + uz * w * (2 * t - 1) * 0.97 + nz * 0.03];
                }, { uv: (r, col) => [col, r], color: () => [255, 255, 255], facing: [nx, 0, nz] });
            }
        };
        banner(c.start + 2, half + 1, 2.6, startText);
        banner(c.end, half + 1, 3.2, finishText);

        // the edge markers, both sides, every 12 m
        for (let d = c.start + 6; d < c.end; d += 12) {
            const p = f.pointDown(d);
            for (const side of [-1, 1]) {
                const x = p.x - p.dirZ * half * side, z = p.z + p.dirX * half * side, y = g.surfaceHeight(x, z);
                solid.addBeam([x, y - 0.2, z], [x, y + 1.3, z], 0.022, BLUE, 5);
                solid.addRoundedBox([x + p.dirX * 0.18, y + 1.15, z + p.dirZ * 0.18], [0.04, 0.26, 0.34], 0.1, BLUE);
            }
        }
        // red flags either side of each jump's lip
        for (const lip of c.jumps) {
            const p = f.pointDown(lip);
            for (const side of [-1, 1]) {
                const x = p.x - p.dirZ * (KICK_HALF + 1.6) * side, z = p.z + p.dirX * (KICK_HALF + 1.6) * side, y = g.surfaceHeight(x, z);
                solid.addBeam([x, y - 0.2, z], [x, y + 1.6, z], 0.025, POST, 5);
                solid.addRoundedBox([x, y + 1.35, z], [0.05, 0.4, 0.5], 0.1, RED);
            }
        }

        const lit = new pc.StandardMaterial();
        lit.diffuseVertexColor = true;
        lit.useMetalness = true;
        lit.metalness = 0;
        lit.gloss = 0.3;
        applyMountainLight(lit, macro);
        lit.update();
        const venue = new pc.Entity('Mogul contest');
        for (const [b, m] of [[solid, lit], [startText, bannerMaterial('MOGULS  ·  TRIFTJI  ·  START', '#c8161d', macro)], [finishText, bannerMaterial('ZIEL  ·  FINISH  ·  ARRIVÉE', '#1d3f8f', macro)]] as const) {
            const e = new pc.Entity();
            e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), m)], castShadows: true, receiveShadows: true });
            venue.addChild(e);
        }
        app.root.addChild(venue);
    }
}

// A banner's picture: white words on a colour, with thin white edges
export function bannerMaterial(words: string, colour: string, macro: MacroMaps): pc.StandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 1024, 128);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 8, 1024, 5);
    ctx.fillRect(0, 115, 1024, 5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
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
