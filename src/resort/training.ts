import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen } from '../menu';
import { findTreeCollision } from '../world/obstacles';
import { offPisteAmount } from '../world/heightfield';
import { watchTricks, type TrickEvent } from '../tricks';
import { ATTRIBUTES, attributeValue, coachPrice, setTrainer, trainSession, type Attribute, type Grade } from '../skierRating';
import { spend, formatChf } from '../career';
import { showTrick } from '../hud';
import { padInUse } from '../input';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ParkCourse } from './resortPark.ts';
import type { PisteShape, ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// TRAINING SESSIONS
// Book a session with a coach (the SKIER RATING page of your career) and
// they set up a drill for it on the real mountain, near where you are:
//
//   CARVING DRILL   short brushes down a piste, left and right: carve
//                   round the outside of each, the skis on their edges,
//                   no skidding
//   SPEED TUCK      timing lights down a steep straight piste: hold the
//                   tuck, ski it straight, no braking; your speed at the
//                   second light
//   SLALOM DRILL    hinged slalom poles close together: round the outside
//                   of every one, quick clean edge changes (brush them
//                   and they swing down and spring back up)
//   JUMP SESSION    the Gravity Park's jump line: land your tricks clean
//   POWDER LINE     orange flags down an open off-piste slope: keep the
//                   speed up through the deep snow, stay on your feet
//
// Each run is graded A to D, with what went well and what didn't, and
// the grade trains the attribute (skierRating.ts): a great run is worth
// about a point and a half, a sloppy one a little. Run it again as often
// as you like (the first run of a booking is paid for); the drills get
// harder as your rating rises.
// --------------------------------------------------

interface Drill { name: string; what: string }
const DRILLS: Record<Attribute, Drill> = {
    carving: { name: 'CARVING DRILL', what: 'CARVE ROUND THE OUTSIDE OF EACH BRUSH · NO SKIDDING' },
    speed: { name: 'SPEED TUCK', what: 'HOLD THE TUCK BETWEEN THE TIMING LIGHTS · STRAIGHT · NO BRAKING' },
    technique: { name: 'SLALOM DRILL', what: 'ROUND THE OUTSIDE OF EVERY POLE · QUICK CLEAN EDGE CHANGES' },
    air: { name: 'JUMP SESSION', what: 'DOWN THE JUMP LINE · LAND YOUR TRICKS CLEAN' },
    powder: { name: 'POWDER LINE', what: 'DOWN THE FLAGS THROUGH THE DEEP SNOW · KEEP YOUR SPEED UP' }
};

// The piste drills: metres of piste, its least gradient, its least half-width
const PISTE_NEEDS: Partial<Record<Attribute, { length: number; grade: number; half: number }>> = {
    carving: { length: 300, grade: 0.13, half: 9 },
    technique: { length: 260, grade: 0.12, half: 7 },
    speed: { length: 380, grade: 0.17, half: 5 }
};
const STEP = 2;                     // metres between the points of a drill's line
const SEARCH_STEP = 50;             // metres between the starts tried on a piste
const MAX_TRIES = 500;
const POWDER_LENGTH = 280;
const POWDER_TOP = 2950;            // (below the glaciers: no crevasses on a training line)
const KNOCK = 0.8;                  // metres: a pole this close to you is knocked
const IDLE = 15;                    // seconds standing still: the run is over
const OFF_LINE = 45;                // metres from the drill's line: the run is over
const LEAVE = 120;                  // metres away from the drill (after a run): the session is over
const LIGHT_FROM = 40;              // the speed tuck's first light, metres down
const MIN_AIR = 0.6;                // seconds in the air that make a jump (not a bump)

const RED: RGB = [214, 30, 34], BLUE: RGB = [26, 70, 190], ORANGE: RGB = [245, 110, 20];
const DARK: RGB = [34, 36, 40], STEEL: RGB = [150, 154, 160];

type MarkKind = 'stubby' | 'pole' | 'flag';
interface Mark {
    kind: MarkKind;
    along: number; offset: number;  // metres down the line, right of it
    x: number; z: number;
    entity: pc.Entity;
    angle: number; spin: number;    // knocked: how far it's swung down, how fast (degrees)
    ax: number; az: number;         // ...about this axis
    knocked: boolean;
    result: 'ahead' | 'made' | 'missed';
}

interface Course {
    attr: Attribute;
    place: string;                  // the piste's name (or where)
    line: Point[];
    along: number[];
    length: number;
    half: number;                   // the piste's narrowest half-width there
    marks: Mark[];
    root: pc.Entity;
    start: { x: number; z: number; heading: number };
    lights?: [number, number];      // the speed tuck's lights (metres down)
    kickers?: { x: number; z: number; dx: number; dz: number }[];   // the jump session's
}

type State = 'idle' | 'ready' | 'running' | 'result';

export class Training {
    private readonly ground: ResortGround;
    private readonly park: ParkCourse | null;
    private readonly kickerSpots: { x: number; z: number; dx: number; dz: number }[];
    private readonly material: pc.StandardMaterial;
    private readonly meshes = new Map<string, pc.Mesh>();
    private readonly panel: HTMLDivElement;
    private readonly card: HTMLDivElement;
    private course: Course | null = null;
    private state: State = 'idle';
    private keys = { again: false, done: false };
    // the run
    private time = 0;
    private progress = 0;
    private lateral = 0;
    private segment = 1;
    private idle = 0;
    private falls = 0;
    private wasDown = false;
    private segTime = 0; private segSkid = 0; private segBraked = false;
    private clean = 0;
    private measuring = false; private tuckTime = 0; private lightTime = 0; private edgeSum = 0; private braked = false;
    private trap = 0;
    private speedSum = 0; private speedTime = 0;
    private jumps: TrickEvent[] = [];

    constructor(ground: ResortGround, macro: MacroMaps, park: ParkCourse | null, kickerSpots: { x: number; z: number; dx: number; dz: number }[]) {
        this.ground = ground;
        this.park = park;
        this.kickerSpots = kickerSpots;
        this.material = new pc.StandardMaterial();
        this.material.diffuseVertexColor = true;
        this.material.useMetalness = true;
        this.material.metalness = 0;
        this.material.gloss = 0.45;
        applyMountainLight(this.material, macro);
        this.material.update();
        this.buildMeshes();

        const hud = document.querySelector('#hud')!;
        this.panel = document.createElement('div');
        this.panel.className = 'training-panel';
        hud.appendChild(this.panel);
        this.card = document.createElement('div');
        this.card.className = 'training-card';
        hud.appendChild(this.card);
        this.card.addEventListener('mousedown', event => event.preventDefault());
        this.card.addEventListener('click', event => {
            const b = (event.target as HTMLElement).closest<HTMLElement>('[data-training]');
            if (b?.dataset.training === 'again') this.keys.again = true;
            if (b?.dataset.training === 'done') this.keys.done = true;
        });
        window.addEventListener('keydown', event => {
            if (isMenuOpen() || event.repeat || this.state !== 'result') return;
            const k = event.key.toLowerCase();
            if (k === 'enter') this.keys.again = true;
            // (X, or the controller's X: its Shift)
            if (k === 'x' || k === 'shift') this.keys.done = true;
        });
        watchTricks(e => {
            if (this.state === 'running' && this.course?.attr === 'air' && e.kind === 'air' && e.airTime >= MIN_AIR) this.judgeJump(e);
        });
        setTrainer(attr => this.book(attr));
    }

    get active(): boolean {
        return this.state !== 'idle';
    }

    // ---------- BOOKING ----------

    // Something else under way (a race, a contest, a job): no training
    private busy: () => boolean = () => false;
    setBusy(busy: () => boolean) {
        this.busy = busy;
    }

    // Book a session (the career page): '' if it's on, else why not
    book(attr: Attribute): string {
        if (this.busy()) return 'FINISH WHAT YOU\'RE DOING FIRST';
        if (player.riding || player.inHeli || player.inTaxi || player.indoors) return 'GET OFF THE LIFT (OR OUT) FIRST';
        const course = this.setUp(attr);
        if (!course) return attr === 'air' ? 'THE PARK ISN\'T OPEN' : 'NO PLACE FOR THIS DRILL NEARBY';
        const price = coachPrice(attr);
        if (!spend(price)) { this.takeDown(course); return `A SESSION COSTS ${formatChf(price)}`; }
        this.stop();
        this.course = course;
        this.toStart();
        showTrick(`COACH: ${DRILLS[attr].name}${course.place ? ` ON ${course.place.toUpperCase()}` : ''}`, 3);
        return '';
    }

    private toStart() {
        const c = this.course!;
        placePlayer(c.start.x, c.start.z, c.start.heading);
        resetSkiTracks();
        snapCamera();
        for (const m of c.marks) { m.result = 'ahead'; m.angle = 0; m.spin = 0; m.knocked = false; m.entity.setLocalRotation(pc.Quat.IDENTITY); }
        this.state = 'ready';
        this.card.classList.remove('open');
        this.time = 0; this.progress = 0; this.lateral = 0; this.segment = 1; this.idle = 0; this.falls = 0; this.wasDown = false;
        this.segTime = 0; this.segSkid = 0; this.segBraked = false; this.clean = 0;
        this.measuring = false; this.tuckTime = 0; this.lightTime = 0; this.edgeSum = 0; this.braked = false; this.trap = 0;
        this.speedSum = 0; this.speedTime = 0; this.jumps = [];
        this.showPanel();
    }

    // End the session: the course comes down
    stop() {
        if (this.course) this.takeDown(this.course);
        this.course = null;
        this.state = 'idle';
        this.panel.classList.remove('open');
        this.card.classList.remove('open');
    }

    private takeDown(course: Course) {
        course.root.destroy();
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, busy: boolean) {
        const c = this.course;
        if (!c || this.state === 'idle') return;
        if (busy) { this.stop(); return; }
        const gone = player.riding || player.inHeli || player.inTaxi || player.onFoot || player.wingsuit || player.gliding;
        this.locate();
        this.animateMarks(dt);

        if (this.state === 'result') {
            if (this.keys.again) { this.keys.again = false; this.toStart(); return; }
            if (this.keys.done || gone || this.distanceFromCourse() > LEAVE) { this.keys.done = false; this.stop(); }
            return;
        }
        if (gone) { this.stop(); showTrick('TRAINING OVER', 2); return; }

        if (this.state === 'ready') {
            // (the run starts as you push off)
            if (player.speed > 1.5) this.state = 'running';
            else { this.showPanel(); return; }
        }

        // running
        this.time += dt;
        const down = player.crashTimer > 0;
        if (down && !this.wasDown) this.falls++;
        this.wasDown = down;
        this.idle = player.speed < 0.5 ? this.idle + dt : 0;
        if (this.idle > IDLE) { this.result(true, 'YOU STOPPED'); return; }
        if (c.attr !== 'air' && Math.abs(this.lateral) > OFF_LINE + c.half) { this.result(true, 'OFF THE LINE'); return; }

        if (c.attr === 'carving' || c.attr === 'technique' || c.attr === 'powder') this.gates(dt);
        else if (c.attr === 'speed') this.tuck(dt);
        if (!player.airborne) { this.speedSum += player.speed * dt; this.speedTime += dt; }

        const end = c.attr === 'air' ? this.jumpLineEnd() : this.progress >= c.length - 3;
        if (end) this.result(false, '');
        else this.showPanel();
    }

    // Where you are on the drill's line: metres down it, right of it
    private locate() {
        const c = this.course!;
        const line = c.line;
        let best = Infinity, bestI = this.segment, bestT = 0;
        const from = Math.max(1, this.segment - 20), to = Math.min(line.length - 1, this.segment + 40);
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
        const t = bestI === line.length - 1 ? ((player.x - ax) * (bx - ax) + (player.z - az) * (bz - az)) / (l * l) : bestT;
        this.progress = c.along[bestI - 1] + t * l;
        this.lateral = (player.x - ax) * (-(bz - az) / l) + (player.z - az) * ((bx - ax) / l);
    }

    private distanceFromCourse(): number {
        const c = this.course!;
        let best = Infinity;
        for (let i = 0; i < c.line.length; i += 5) best = Math.min(best, Math.hypot(player.x - c.line[i][0], player.z - c.line[i][1]));
        return best;
    }

    // ---------- THE GATED DRILLS (carving, slalom, powder) ----------

    private gates(dt: number) {
        const c = this.course!;
        // how the turn towards the next gate is skied
        if (Math.abs(player.edge) > 0.15 && !player.airborne) { this.segTime += dt; this.segSkid += player.skid * dt; }
        if ((player.skid > 0.95 && player.speed > 2 && !player.airborne) || player.crashTimer > 0) this.segBraked = true;
        for (const m of c.marks) {
            if (m.result !== 'ahead' || this.progress < m.along) continue;
            const side = Math.sign(m.offset) || 1;
            let made: boolean;
            if (m.kind === 'flag') made = Math.abs(this.lateral - m.offset) < 7;
            else {
                // round the outside of it: the pole on the inside of your turn
                const past = (this.lateral - m.offset) * side;
                made = past > -0.5 && past < 10;
            }
            m.result = made ? 'made' : 'missed';
            const skid = this.segTime > 0.2 ? this.segSkid / this.segTime : 0;
            const limit = c.attr === 'carving' ? 0.3 : 0.45;
            if (made && !this.segBraked && skid < limit) this.clean++;
            if (!made) this.flash(m.kind === 'flag' ? 'MISSED A FLAG' : m.kind === 'pole' ? 'MISSED A POLE' : 'MISSED A BRUSH');
            this.segTime = 0; this.segSkid = 0; this.segBraked = false;
        }
    }

    // ---------- THE SPEED TUCK ----------

    private tuck(dt: number) {
        const c = this.course!;
        const [a, b] = c.lights!;
        if (!this.measuring && this.progress >= a && this.trap === 0) { this.measuring = true; this.flash('GO! HOLD THE TUCK'); }
        if (this.measuring) {
            this.lightTime += dt;
            if (player.tucking) this.tuckTime += dt;
            this.edgeSum += Math.abs(player.edge) * dt;
            if ((player.skid > 0.95 && player.speed > 2) || player.crashTimer > 0) this.braked = true;
            if (this.progress >= b) {
                this.measuring = false;
                this.trap = player.speed * 3.6;
                this.flash(`${Math.round(this.trap)} KM/H`);
            }
        }
    }

    // ---------- THE JUMP SESSION ----------

    private judgeJump(e: TrickEvent) {
        // (the trick's own name is on screen: tricks.ts)
        this.jumps.push(e);
    }

    private jumpLineEnd(): boolean {
        const k = this.course!.kickers!;
        const last = k[k.length - 1];
        const past = (player.x - last.x) * last.dx + (player.z - last.z) * last.dz;
        return past > 45 || this.time > 90;
    }

    // ---------- THE RESULT ----------

    private result(failed: boolean, why: string) {
        const c = this.course!;
        this.state = 'result';
        const v = attributeValue(c.attr);
        const harder = Math.max(0, (v - 50) / 49);      // 0 .. 1 as you get better
        let grade: Grade = 'D';
        const lines: string[] = [];
        let tip = '';
        const kmh = this.speedTime > 0 ? this.speedSum / this.speedTime * 3.6 : 0;
        if (c.attr === 'carving' || c.attr === 'technique' || c.attr === 'powder') {
            const n = c.marks.length;
            const made = c.marks.filter(m => m.result === 'made').length;
            const missed = n - made;
            const share = this.clean / Math.max(1, n);
            const noun = c.attr === 'carving' ? 'BRUSHES' : c.attr === 'technique' ? 'POLES' : 'FLAGS';
            lines.push(`${made} / ${n} ${noun}`);
            if (c.attr === 'powder') {
                lines.push(`${Math.round(kmh)} KM/H THROUGH THE POWDER · ${this.falls ? `${this.falls} FALL${this.falls > 1 ? 'S' : ''}` : 'NO FALLS'}`);
                const need = 24 + 10 * harder;
                if (!failed && missed <= 1 && kmh >= need && this.falls === 0) grade = 'A';
                else if (!failed && missed <= 2 && kmh >= need - 8 && this.falls <= 1) grade = 'B';
                else if (!failed && made >= n * 0.5) grade = 'C';
                tip = this.falls ? 'STAY CENTRED: LEAN BACK A LITTLE AND KEEP YOUR SPEED, THE SKIS FLOAT UP' :
                    kmh < need ? `TOO SLOW FOR THE POWDER: POINT THEM DOWN THE HILL MORE (${Math.round(need)} KM/H FOR AN A)` :
                    missed ? 'LOOK AHEAD TO THE NEXT FLAG AND SET YOUR LINE EARLY' : 'BEAUTIFUL LINE. THAT\'S HOW IT\'S DONE.';
            } else {
                const what = c.attr === 'carving' ? 'TURNS CARVED CLEAN' : 'CLEAN EDGE CHANGES';
                lines.push(`${this.clean} / ${n} ${what}`);
                lines.push(`TIME ${this.time.toFixed(2)} S`);
                const cleanA = c.attr === 'carving' ? 0.85 : 0.8, cleanB = c.attr === 'carving' ? 0.65 : 0.6;
                if (!failed && missed <= (c.attr === 'carving' ? 1 : 0) && share >= cleanA) grade = 'A';
                else if (!failed && missed <= (c.attr === 'carving' ? 2 : 1) && share >= cleanB) grade = 'B';
                else if (!failed && made >= n * (c.attr === 'carving' ? 0.6 : 0.7)) grade = 'C';
                tip = missed > 1 ? 'START EACH TURN EARLIER, ABOVE THE GATE, NOT BESIDE IT' :
                    share < cleanA ? (c.attr === 'carving' ? 'YOU SKIDDED: HOLD THE TURN KEY STEADY, DON\'T BRAKE, LET THE EDGES CUT' : 'TOO MUCH SKIDDING BETWEEN THE POLES: SHORTER, QUICKER TURNS') :
                    'CLEAN AND QUICK. TIGHTER LINE NEXT TIME.';
            }
        } else if (c.attr === 'speed') {
            const tuck = this.lightTime > 0 ? this.tuckTime / this.lightTime : 0;
            const edge = this.lightTime > 0 ? this.edgeSum / this.lightTime : 1;
            const best = bestSpeed();
            lines.push(`TUCK HELD ${Math.round(tuck * 100)}%`);
            lines.push(this.trap ? `${Math.round(this.trap)} KM/H AT THE LIGHT${best ? ` · YOUR BEST ${Math.round(Math.max(best, this.trap))}` : ''}` : 'DIDN\'T REACH THE SECOND LIGHT');
            lines.push(this.braked ? 'YOU BRAKED' : 'NO BRAKING');
            if (this.trap) saveBestSpeed(this.trap);
            const tuckA = 0.88 + 0.08 * harder;
            if (!failed && this.trap && tuck >= tuckA && edge < 0.15 && !this.braked) grade = 'A';
            else if (!failed && this.trap && tuck >= tuckA - 0.15 && !this.braked) grade = 'B';
            else if (!failed && this.trap && tuck >= 0.5) grade = 'C';
            tip = this.braked ? 'NO BRAKING IN A SPEED RUN: LET IT RUN' : tuck < tuckA ? 'HOLD W THE WHOLE WAY BETWEEN THE LIGHTS' :
                edge >= 0.15 ? 'SKI IT STRAIGHTER: EVERY TURN COSTS SPEED' : 'TIGHT TUCK, STRAIGHT LINE. FAST!';
        } else {
            const clean = this.jumps.filter(j => j.quality === 'clean');
            const crashed = this.jumps.filter(j => j.quality === 'crash').length;
            const tricks = clean.filter(j => j.halfTurns > 0 || j.flipTurns > 0 || j.grab);
            const score = clean.reduce((s, j) => s + j.halfTurns + j.flipTurns * 2 + (j.grab ? 1 : 0), 0);
            lines.push(`${clean.length} CLEAN LANDING${clean.length === 1 ? '' : 'S'} OF ${this.jumps.length} JUMP${this.jumps.length === 1 ? '' : 'S'}`);
            lines.push(tricks.length ? `${tricks.length} WITH A TRICK · TRICK SCORE ${score}` : 'NO TRICKS LANDED');
            const needA = 3 + Math.round(3 * harder);
            if (clean.length >= 3 && tricks.length >= 2 && crashed === 0 && score >= needA) grade = 'A';
            else if (clean.length >= 2 && crashed <= 1 && tricks.length >= 1) grade = 'B';
            else if (clean.length >= 1) grade = 'C';
            tip = !this.jumps.length ? 'HIT THE KICKERS: STRAIGHT AT THE LIP, SPACE TO SPRING OFF' :
                crashed ? 'LAND IT: STOP THE SPIN IN TIME, SKIS STRAIGHT DOWN THE LANDING' :
                score < needA ? `MORE TRICKS: SPIN (A D) OR GRAB (SHIFT) IN THE AIR (A TRICK SCORE OF ${needA} FOR AN A)` : 'STOMPED. THE JUDGES WOULD LOVE THAT.';
        }
        if (failed) tip = `${why}: ${tip}`;
        const gain = trainSession(c.attr, grade);
        const a = ATTRIBUTES.find(x => x.id === c.attr)!;
        this.card.innerHTML = `<div class="training-kind">${DRILLS[c.attr].name}</div>
            <div class="training-grade grade-${grade}">${grade}</div>
            <div class="training-lines">${lines.map(l => `<div>${l}</div>`).join('')}</div>
            <div class="training-tip">COACH: “${tip}”</div>
            <div class="training-gain">${a.name} ${gain.before}${gain.after > gain.before ? ` → <b>${gain.after}</b>` : ''} · +${Math.round(gain.points * 100)}% OF A POINT</div>
            <div class="training-buttons"><span data-training="again">${padInUse() ? 'B' : 'ENTER'} · AGAIN (FREE)</span><span data-training="done">X · DONE</span></div>`;
        this.card.classList.add('open');
        this.panel.classList.remove('open');
    }

    // ---------- ON SCREEN ----------

    private showPanel() {
        const c = this.course!;
        let live = '';
        if (this.state === 'ready') live = `${DRILLS[c.attr].what}<br>PUSH OFF WHEN YOU'RE READY`;
        else if (c.attr === 'speed') {
            const tuck = this.lightTime > 0 ? Math.round(this.tuckTime / this.lightTime * 100) : 0;
            live = this.measuring ? `TUCK ${tuck}% · ${Math.round(player.speed * 3.6)} KM/H` : this.trap ? `${Math.round(this.trap)} KM/H` : 'TO THE FIRST LIGHT';
        } else if (c.attr === 'air') {
            live = `${this.jumps.filter(j => j.quality === 'clean').length} CLEAN · ${this.jumps.length} JUMPS`;
        } else {
            const done = c.marks.filter(m => m.result !== 'ahead').length;
            const made = c.marks.filter(m => m.result === 'made').length;
            live = `${made} / ${done} MADE · ${c.marks.length - done} TO GO · ${this.time.toFixed(1)} S`;
        }
        const html = `<div class="training-title">${DRILLS[c.attr].name}</div><div class="training-live">${live}</div>`;
        if (this.panel.innerHTML !== html) this.panel.innerHTML = html;
        this.panel.classList.add('open');
    }

    private flash(text: string) {
        showTrick(text, 1.2);
    }

    // ---------- SETTING UP A DRILL ----------

    private setUp(attr: Attribute): Course | null {
        if (attr === 'air') return this.setUpJumps();
        if (attr === 'powder') return this.setUpPowder();
        return this.setUpPiste(attr);
    }

    private setUpPiste(attr: Attribute): Course | null {
        const need = PISTE_NEEDS[attr]!;
        const found = this.findPiste(need.length, need.grade, need.half);
        if (!found) return null;
        const v = attributeValue(attr);
        const harder = Math.max(0, (v - 50) / 49);
        const course = this.newCourse(attr, found.name, found.points, found.half);
        if (attr === 'carving' || attr === 'technique') {
            const spacing = attr === 'carving' ? 26 - 3 * harder : 20 - 3 * harder;
            const offset = attr === 'carving' ? 5 + 2 * harder : 3.2 + 1 * harder;
            let side = 1;
            for (let a = 30; a < course.length - 20; a += spacing) {
                const o = Math.min(offset, found.half - 1.5) * side;
                const p = this.pointAt(course, a);
                const x = p.x + p.rx * o, z = p.z + p.rz * o;
                side = -side;
                if (findTreeCollision(x, z, 1)) continue;
                const color = side > 0 ? 'red' : 'blue';
                course.marks.push(this.mark(course, attr === 'carving' ? 'stubby' : 'pole', `${attr === 'carving' ? 'stubby' : 'pole'}-${color}`, a, o, x, z, 0));
            }
        } else {
            // the timing lights: a post either side of the piste
            const first = LIGHT_FROM, second = course.length - 15;
            course.lights = [first, second];
            for (const a of [first, second]) {
                const p = this.pointAt(course, a);
                for (const s of [-1, 1]) {
                    const o = (found.half - 0.8) * s;
                    const x = p.x + p.rx * o, z = p.z + p.rz * o;
                    this.place(course, 'light', x, z, Math.atan2(p.rx, p.rz) * 180 / Math.PI + (s > 0 ? 180 : 0));
                }
            }
        }
        return course;
    }

    // A piste line below you (yours if it's right for the drill, else the nearest that is)
    private findPiste(length: number, grade: number, half: number): { name: string; points: Point[]; half: number } | null {
        const g = this.ground;
        const tries: { shape: PisteShape; s: number; d: number }[] = [];
        const hit = g.pisteHit(player.x, player.z);
        for (const shape of g.shapes) {
            if (shape.piste.area || !shape.groomed || shape.points.length < 3) continue;
            const kind = shape.info.difficulty;
            if (kind === 'sled' || kind === 'park') continue;
            const o = this.oriented(shape);
            const total = o.along[o.along.length - 1];
            if (total < length) continue;
            if (shape === hit?.shape) {
                const s = o.reversed ? total - hit.along : hit.along;
                if (s <= total - length) tries.push({ shape, s, d: -1 });
            }
            for (let s = 0; s <= total - length; s += SEARCH_STEP) {
                const p = pointOn(o.points, o.along, s);
                tries.push({ shape, s, d: Math.hypot(p[0] - player.x, p[1] - player.z) });
            }
        }
        tries.sort((a, b) => a.d - b.d);
        for (let i = 0; i < Math.min(tries.length, MAX_TRIES); i++) {
            const t = tries[i];
            const o = this.oriented(t.shape);
            const points = resampleCut(o.points, o.along, t.s, length);
            // steep enough, no climbs, wide enough, room to start
            const h0 = g.baseHeight(points[0][0], points[0][1]), h1 = g.baseHeight(points[points.length - 1][0], points[points.length - 1][1]);
            if ((h0 - h1) / length < grade) continue;
            let lowest = Infinity, climb = 0;
            for (const [x, z] of points) { const h = g.baseHeight(x, z); if (h > lowest) climb = Math.max(climb, h - lowest); lowest = Math.min(lowest, h); }
            if (climb > 3) continue;
            let narrow = Infinity;
            for (let k = 1; k < o.along.length; k++) if (o.along[k] > t.s && o.along[k - 1] < t.s + length) narrow = Math.min(narrow, o.halves[k] ?? Infinity);
            if (narrow < half) continue;
            if (!g.hasRoom(points[0][0], points[0][1])) continue;
            return { name: t.shape.info.name ?? '', points, half: narrow };
        }
        return null;
    }

    private readonly orientedCache = new Map<PisteShape, { points: Point[]; along: number[]; halves: number[]; reversed: boolean }>();
    private oriented(shape: PisteShape) {
        let o = this.orientedCache.get(shape);
        if (o) return o;
        const g = this.ground;
        let points = shape.points.slice(), halves = shape.halves.slice();
        const reversed = g.baseHeight(points[0][0], points[0][1]) < g.baseHeight(points[points.length - 1][0], points[points.length - 1][1]);
        if (reversed) { points = points.reverse(); halves = halves.reverse(); }
        const along = [0];
        for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
        o = { points, along, halves, reversed };
        this.orientedCache.set(shape, o);
        return o;
    }

    // The powder line: down the fall line of an open slope off the piste, near you
    private setUpPowder(): Course | null {
        for (let r = 60; r <= 3000; r += 110) {
            for (let k = 0; k < 18; k++) {
                const a = (k / 18 + r * 0.013) * Math.PI * 2;
                const x0 = player.x + Math.cos(a) * r, z0 = player.z + Math.sin(a) * r;
                const line = this.powderLine(x0, z0);
                if (!line) continue;
                const course = this.newCourse('powder', '', line, 8);
                let side = 1;
                for (let d = 30; d < course.length - 15; d += 30) {
                    const p = this.pointAt(course, d);
                    const o = 4 * side;
                    side = -side;
                    const x = p.x + p.rx * o, z = p.z + p.rz * o;
                    course.marks.push(this.mark(course, 'flag', 'flag', d, o, x, z, Math.atan2(p.rx, p.rz) * 180 / Math.PI));
                }
                return course;
            }
        }
        return null;
    }

    private powderLine(x0: number, z0: number): Point[] | null {
        const g = this.ground;
        if (g.baseHeight(x0, z0) > POWDER_TOP || offPisteAmount(x0, z0) < 0.85) return null;
        const points: Point[] = [[x0, z0]];
        let x = x0, z = z0;
        let h = g.downhillHeading(x, z) * Math.PI / 180;
        for (let d = 0; d < POWDER_LENGTH; d += 4) {
            const want = g.downhillHeading(x, z) * Math.PI / 180;
            // (smoothly: a line you can ski, not every little hollow)
            h += Math.atan2(Math.sin(want - h), Math.cos(want - h)) * 0.25;
            const nx = x + Math.sin(h) * 4, nz = z + Math.cos(h) * 4;
            const drop = (g.baseHeight(x, z) - g.baseHeight(nx, nz)) / 4;
            if (drop < 0.22 || drop > 0.6) return null;      // (a training slope: steep enough to float, not a couloir)
            if (offPisteAmount(nx, nz) < 0.8 || g.rockAt(nx, nz) > 0.25 || findTreeCollision(nx, nz, 4)) return null;
            if (g.pisteHit(nx, nz)) return null;
            x = nx; z = nz;
            points.push([x, z]);
        }
        return resampleCut(points, measure(points), 0, POWDER_LENGTH - 4);
    }

    // The jump session: the Gravity Park's jump line, from above its first kicker
    private setUpJumps(): Course | null {
        const p = this.park;
        if (!p || !p.kickers.length) return null;
        const spots = p.kickers.map(i => this.kickerSpots[i]).filter(Boolean);
        const down = (s: { x: number; z: number }) => s.x * p.dx + s.z * p.dz;
        spots.sort((a, b) => down(a) - down(b));
        const first = spots[0];
        const across = (s: { x: number; z: number }) => (s.x - first.x) * first.dz - (s.z - first.z) * first.dx;
        const line = spots.filter(s => Math.abs(across(s)) < 6);
        const sx = first.x - first.dx * 45, sz = first.z - first.dz * 45;
        const last = line[line.length - 1];
        const ex = last.x + last.dx * 50, ez = last.z + last.dz * 50;
        const points = resampleCut([[sx, sz], ...line.map(s => [s.x, s.z] as Point), [ex, ez]], measure([[sx, sz], ...line.map(s => [s.x, s.z] as Point), [ex, ez]]), 0, Infinity);
        const course = this.newCourse('air', 'Gravity Park', points, 10);
        course.kickers = line;
        course.start = { x: sx, z: sz, heading: Math.atan2(first.dx, first.dz) * 180 / Math.PI };
        return course;
    }

    // ---------- BUILDING ----------

    private newCourse(attr: Attribute, place: string, points: Point[], half: number): Course {
        const along = measure(points);
        const root = new pc.Entity(`Training: ${attr}`);
        app.root.addChild(root);
        const [x0, z0] = points[0], [x1, z1] = points[Math.min(3, points.length - 1)];
        return {
            attr, place, line: points, along, length: along[along.length - 1], half, marks: [], root,
            start: { x: x0, z: z0, heading: Math.atan2(x1 - x0, z1 - z0) * 180 / Math.PI }
        };
    }

    // A point of the course's line, with its right there
    private pointAt(c: Course, d: number): { x: number; z: number; rx: number; rz: number } {
        const [x, z] = pointOn(c.line, c.along, d);
        const [x2, z2] = pointOn(c.line, c.along, Math.min(c.length, d + 2));
        const [x1, z1] = pointOn(c.line, c.along, Math.max(0, d - 2));
        const l = Math.hypot(x2 - x1, z2 - z1) || 1;
        return { x, z, rx: -(z2 - z1) / l, rz: (x2 - x1) / l };
    }

    private place(c: Course, mesh: string, x: number, z: number, yaw: number): pc.Entity {
        const e = new pc.Entity('Training mark');
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(this.meshes.get(mesh)!, this.material)], castShadows: true, receiveShadows: true });
        e.setPosition(x, this.ground.surfaceHeight(x, z), z);
        e.setEulerAngles(0, yaw, 0);
        c.root.addChild(e);
        return e;
    }

    private mark(c: Course, kind: MarkKind, mesh: string, along: number, offset: number, x: number, z: number, yaw: number): Mark {
        // (a pivot at the snow, so a knocked pole swings down from its foot)
        const pivot = new pc.Entity('Training pivot');
        pivot.setPosition(x, this.ground.surfaceHeight(x, z), z);
        c.root.addChild(pivot);
        const e = new pc.Entity('Training mark');
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(this.meshes.get(mesh)!, this.material)], castShadows: true, receiveShadows: true });
        e.setLocalEulerAngles(0, yaw, 0);
        pivot.addChild(e);
        return { kind, along, offset, x, z, entity: pivot, angle: 0, spin: 0, ax: 1, az: 0, knocked: false, result: 'ahead' };
    }

    // Brushed past: the pole swings down, away from you, and springs back up
    private animateMarks(dt: number) {
        const c = this.course;
        if (!c || dt <= 0) return;
        const q = new pc.Quat(), axis = new pc.Vec3();
        for (const m of c.marks) {
            const dx = m.x - player.x, dz = m.z - player.z;
            const d = Math.hypot(dx, dz);
            if (d < KNOCK && !m.knocked && player.speed > 3 && !player.airborne) {
                m.knocked = true;
                // (tilting about the axis across your push: the pole goes away from you)
                const ux = dx / (d || 1), uz = dz / (d || 1);
                m.ax = uz; m.az = -ux;
                m.spin = Math.min(m.kind === 'pole' ? 520 : 380, player.speed * 38);
            }
            if (d > 3) m.knocked = false;
            if (m.angle === 0 && m.spin === 0) continue;
            const stiff = m.kind === 'stubby' ? 260 : m.kind === 'flag' ? 120 : 150;
            m.spin += (-stiff * m.angle - 9 * m.spin) * dt;
            m.angle = Math.max(-35, Math.min(80, m.angle + m.spin * dt));
            if (Math.abs(m.angle) < 0.05 && Math.abs(m.spin) < 0.5) { m.angle = 0; m.spin = 0; }
            axis.set(m.ax, 0, m.az);
            q.setFromAxisAngle(axis, m.angle);
            m.entity.setLocalRotation(q);
        }
    }

    private buildMeshes() {
        const add = (name: string, build: (b: MeshBuilder) => void) => {
            const b = new MeshBuilder();
            build(b);
            this.meshes.set(name, b.toMesh(app.graphicsDevice));
        };
        // stubbies: short brushes for drills, a rounded cap
        for (const [name, color] of [['stubby-red', RED], ['stubby-blue', BLUE]] as [string, RGB][]) {
            add(name, b => {
                b.addBeam([0, -0.15, 0], [0, 0.4, 0], 0.028, color, 8);
                b.addEllipsoid([0, 0.41, 0], [0.034, 0.03, 0.034], { color, sides: 10, stacks: 6 });
            });
        }
        // slalom poles: hinged at the snow, a black tip
        for (const [name, color] of [['pole-red', RED], ['pole-blue', BLUE]] as [string, RGB][]) {
            add(name, b => {
                b.addBeam([0, -0.2, 0], [0, 1.75, 0], 0.016, color, 8);
                b.addBeam([0, 1.75, 0], [0, 1.85, 0], 0.016, DARK, 8);
                b.addBeam([0, 0, 0], [0, 0.12, 0], 0.024, DARK, 8);          // (the hinge)
            });
        }
        // orange flags for the powder line
        add('flag', b => {
            b.addBeam([0, -0.3, 0], [0, 1.6, 0], 0.014, ORANGE, 6);
            b.addRoundedBox([0, 1.38, 0.22], [0.012, 0.3, 0.42], 0.004, ORANGE);
        });
        // a timing light on its post
        add('light', b => {
            b.addBeam([0, -0.2, 0], [0, 1.1, 0], 0.025, STEEL, 8);
            b.addRoundedBox([0, 1.18, 0], [0.12, 0.16, 0.1], 0.02, DARK);
            b.addEllipsoid([0, 1.18, 0.05], [0.025, 0.025, 0.012], { color: [220, 30, 30], sides: 10, stacks: 6 });
        });
    }
}

// ---------- LINES ----------

function measure(points: Point[]): number[] {
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    return along;
}

function pointOn(points: Point[], along: number[], d: number): Point {
    if (d <= 0) return points[0];
    for (let i = 1; i < points.length; i++) {
        if (along[i] >= d) {
            const t = (d - along[i - 1]) / ((along[i] - along[i - 1]) || 1);
            return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
        }
    }
    return points[points.length - 1];
}

// The piece of a line from `from` metres, `length` long, a point every STEP metres
function resampleCut(points: Point[], along: number[], from: number, length: number): Point[] {
    const end = Math.min(along[along.length - 1], from + length);
    const out: Point[] = [];
    for (let d = from; d < end; d += STEP) out.push(pointOn(points, along, d));
    out.push(pointOn(points, along, end));
    return out;
}

// ---------- YOUR BEST ----------

const BEST_KEY = 'alpine.training.v1.speed';
function bestSpeed(): number {
    return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
}
function saveBestSpeed(kmh: number) {
    if (kmh > bestSpeed()) localStorage.setItem(BEST_KEY, String(Math.round(kmh * 10) / 10));
}
