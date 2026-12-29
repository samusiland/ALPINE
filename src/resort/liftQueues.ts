import * as pc from 'playcanvas';
import { cameraEntity } from '../engine';
import { clockJumps, clockMinutes } from '../dayClock';
import { player } from '../player';
import { settings } from '../settings';
import type { ResortGround } from './resortGround.ts';
import { QUEUE_HURRY, type LiftLine, type ResortLifts } from './resortLifts.ts';
import { LiftPaths, makeWay, pointOnWay, type Way, type WayOff } from './liftPaths.ts';
import { outOfSight, pointOnLine, Rider, ADULT_OUTFITS, OUTFITS, type ResortSkiers, type Person } from './resortSkiers.ts';

// --------------------------------------------------
// THE PEOPLE TAKING THE LIFTS
//
// Near you, everyone who takes a lift does all of it: they ski down a
// piste to it, join the back of the queue, shuffle forward, go through
// the gate, stand where the chair picks them up, sit down and ride away.
// At the top they get up and ski off, down a piste. On a drag lift they
// are pulled up the track on their skis, a gondola's go in and out of the
// station's door. Nobody appears or disappears where you can see it.
//
// The queues are long in the morning when everyone wants to go up at
// once, short at lunchtime, gone once the lift closes.
//
// You queue with them (resortLifts.ts brings you in when you ski into
// the funnel): you take the next place at the back, move up as the front
// row goes, and at the front the gate opens for you.
// --------------------------------------------------

const NEAR = 350;               // m: queues only at lifts this close
const MOST_QUEUES = 3;
const TOP_NEAR = 260;           // m: people get off only at top stations this close
const ROW_GAP = 1.7;            // m between rows
const SIDE_GAP = 1.1;           // m between people in a row
const WALK = 1.5;               // m/s through the gates
const SHUFFLE = 1.8;            // m/s up to the next place
const SINGLY = 130;             // m: chairs further off carry their people as one shape
const TOWED = 200;              // m: people on a drag lift are there this close
const MOST_COMING = 12;         // on their way to one queue
const MOST_LEAVING = 30;        // skiing off from top stations

type Where = [number, number];

// Somebody following a way (to the queue, or off at the top)
interface Mover {
    p: Person;
    way: Way;
    d: number;                  // metres along it
    speed: number;
    keen: number;               // how fast they like to go (0.8 .. 1.2)
    side: number;               // metres to the side of the way
    wait: number;               // seconds before they set off
    line: WayOff | null;        // the piste they're heading for (at the top)
    rider: Rider | null;        // ...and skiing down it
    out: LiftLine | null;       // walking out of this lift's top station
}

interface Boarder { p: Person; seat: number; way: Where[]; step: number }

interface Queue {
    line: LiftLine;
    people: (Person | null)[];  // front to back (null: your place)
    coming: Mover[];
    boarding: Boarder[];        // through the gate, waiting for their chair
    chair: number;              // ...which one (-1: none yet, or going inside)
    wait: number;               // seconds until the front row may go
    patience: number;           // how long the front row waits to fill up
    next: number;               // seconds until the next one sets off for here
    want: number;               // people here at the moment
    mix: number;                // this lift's share of the crowd
    most: number;               // rows at the busiest
    ways: Way[];
    paths: LiftPaths;
    you: { x: number; z: number; heading: number; ahead: number } | null;   // your place now
}

// Riding: on chair (or bar) `i`
interface Riding { line: LiftLine; i: number; p: Person; seat: number; tow: pc.Entity | null }

// How long the queues are at a time of day (0..1)
function rush(at: number): number {
    const h = at / 60;
    if (h < 8.25) return 0;
    if (h < 8.75) return (h - 8.25) * 2;          // the first ones before opening
    if (h < 10.5) return 1;                       // the morning rush
    if (h < 11.5) return 1 - (h - 10.5) * 0.55;
    if (h < 13) return 0.45;
    if (h < 14) return 0.3;                       // after lunch a few more
    if (h < 15.5) return 0.2;
    return 0.05;
}

export class LiftQueues {
    private readonly ground: ResortGround;
    private readonly lifts: ResortLifts;
    private readonly skiers: ResortSkiers;
    private queues: Queue[] = [];
    private riding: Riding[] = [];
    private leaving: Mover[] = [];
    private readonly spare: Person[][] = OUTFITS.map(() => []);     // for each outfit
    private readonly spareTows = new Map<LiftLine['kind'], pc.Entity[]>();
    private readonly offAt = new Map<LiftLine, WayOff[]>();          // the ways off at each top
    private readonly inAt = new Map<LiftLine, { ways: Way[]; paths: LiftPaths }>();
    // (being worked out: see prepare)
    private readonly searchingIn = new Map<LiftLine, { paths: LiftPaths; tries: number }>();
    private readonly searchingOff = new Map<LiftLine, { paths: LiftPaths; tries: number }>();
    private readonly cabins = new Map<LiftLine, boolean[]>();        // is a cable car's cabin in, at the top?
    private checkIn = 0;
    private last = { x: NaN, z: NaN, jumps: 0, npcs: -1 };
    // (holding W in the queue: the lift's wait goes by faster)
    hurry = false;

    constructor(ground: ResortGround, lifts: ResortLifts, skiers: ResortSkiers) {
        this.ground = ground;
        this.lifts = lifts;
        this.skiers = skiers;
        lifts.setQueues(this);
        skiers.setLiftGoers(person => this.takeOver(person));
    }

    // ---------- YOU IN THE QUEUE (resortLifts.ts asks) ----------

    // How many rows are waiting at a lift now (0: nobody, walk straight up)
    rows(line: LiftLine): number {
        const queue = this.queues.find(q => q.line === line);
        return queue ? Math.ceil(queue.people.filter(p => p).length / this.lifts.queueAt(line).abreast) : 0;
    }

    // Take the next place at the back
    join(line: LiftLine): boolean {
        const queue = this.queues.find(q => q.line === line);
        if (!queue || queue.people.length === 0) return false;
        this.leave();
        queue.people.push(null);
        this.yourPlace(queue);
        return true;
    }

    leave() {
        this.hurry = false;
        for (const queue of this.queues) {
            const i = queue.people.indexOf(null);
            if (i >= 0) queue.people.splice(i, 1);
            queue.you = null;
        }
    }

    // Where your place in the queue is now, and how many rows are ahead
    spot(): { x: number; z: number; heading: number; ahead: number } | null {
        for (const queue of this.queues) if (queue.you && queue.people.includes(null)) return queue.you;
        return null;
    }

    taken(line: LiftLine, mover: number): boolean {
        return this.queues.some(q => q.line === line && q.boarding.length > 0 && q.chair === mover);
    }

    // For tests
    get counts() {
        return {
            queues: this.queues.map(q => ({ name: q.line.name, queued: q.people.length, coming: q.coming.length, boarding: q.boarding.length, want: q.want, ways: q.ways.length })),
            riding: this.riding.length, leaving: this.leaving.length
        };
    }

    // ---------- PEOPLE ----------

    private person(outfit = Math.floor(Math.random() * ADULT_OUTFITS)): Person {
        const p = this.spare[outfit].pop() ?? this.skiers.makePerson(outfit);
        p.down = 0;
        p.standing = 1;
        p.sit(false);
        return p;
    }

    private free(p: Person) {
        p.root.enabled = false;
        this.spare[p.outfit].push(p);
    }

    // Somebody has reached the bottom of a piste (resortSkiers.ts): if the
    // queue here has room they join it, and somebody else skis for them
    private takeOver(person: Person): Person | null {
        for (const queue of this.queues) {
            if (person.outfit < 0 || queue.people.length + queue.coming.length >= queue.want + 3 || queue.want === 0) continue;
            const points = queue.paths.from(person.x, person.z);
            if (!points) continue;
            queue.coming.push(this.mover(person, makeWay(points), 0, 5));
            return this.person();
        }
        return null;
    }

    private mover(p: Person, way: Way, d: number, speed: number): Mover {
        return { p, way, d, speed, keen: 0.8 + Math.random() * 0.4, side: (Math.random() - 0.5) * 2, wait: 0, line: null, rider: null, out: null };
    }

    // Along their way: fast down the slopes, slowly up and on the flat,
    // not into the one in front, and coming to a stop at the end
    private follow(m: Mover, others: Mover[], dt: number, stops: boolean) {
        const { way, p } = m, here = pointOnWay(way, m.d);
        const slope = (this.ground.baseHeight(here.x + here.dirX * 3, here.z + here.dirZ * 3) - this.ground.baseHeight(here.x - here.dirX * 3, here.z - here.dirZ * 3)) / 6;
        let want = (slope > 0 ? Math.max(1.3, 3 - slope * 20) : Math.min(8.5, 3 - slope * 28)) * m.keen;
        if (stops) want = Math.min(want, Math.sqrt(1.7 + 1.6 * Math.max(0, way.length - m.d)));
        for (const o of others) {
            if (o !== m && o.way === way && !o.rider && o.d > m.d && o.d < m.d + 1.8 + m.speed * 0.5 && Math.abs(o.side - m.side) < 1.2) want = Math.min(want, o.speed * 0.8);
        }
        m.speed += (want - m.speed) * Math.min(1, dt * (want > m.speed ? 0.8 : 2));
        m.d += m.speed * dt;
        const to = pointOnWay(way, m.d);
        // (lined up at the ends, a little to the side in between)
        const side = m.side * Math.min(1, (way.length - m.d) / 10, m.d / 10);
        p.moveTo(to.x - to.dirZ * side, to.z + to.dirX * side, dt, m.speed);
    }

    // On the snow, or on a station's floor and steps
    private place(p: Person, dt: number, floor: number | null = null) {
        const want = floor === null ? 0 : Math.max(0, floor - this.ground.surfaceHeight(p.x, p.z));
        p.root.enabled = true;
        p.place(this.ground, dt, want);
    }

    // ---------- EVERY FRAME ----------

    update(dt: number) {
        dt = Math.min(dt, 0.1);
        // you've been put down somewhere else, or the clock was set: like
        // arriving anew, everyone's already there
        const jumped = !(Math.hypot(player.x - this.last.x, player.z - this.last.z) < 200);
        const changed = clockJumps() !== this.last.jumps || settings.npcs !== this.last.npcs;
        this.last = { x: player.x, z: player.z, jumps: clockJumps(), npcs: settings.npcs };
        if (changed) this.lifts.forgetLoads();
        if (jumped || changed) this.clear();

        // (the menu's "Other skiers": none means no queues either)
        const crowd = settings.npcs <= 0 ? 0 : Math.min(1, 0.35 + settings.npcs * 0.13);
        this.checkIn -= dt;
        if (this.checkIn <= 0) { this.checkIn = 1; this.chooseQueues(rush(clockMinutes()) * crowd, jumped || changed); }

        this.prepare();

        for (const queue of this.queues) {
            const yours = queue.people.includes(null);
            const hurried = yours && this.hurry ? dt * QUEUE_HURRY : dt;
            this.arrive(queue, hurried);
            this.shuffle(queue, hurried);
            this.goIn(queue, hurried);
        }
        this.ride(dt);
        this.getOff();
        this.skiOff(dt);
    }

    // Everyone away (but your own place in a queue is kept)
    private clear() {
        for (const queue of this.queues) this.close(queue);
        this.queues = [];
        for (const r of this.riding) this.release(r);
        this.riding = [];
        for (const m of this.leaving) this.free(m.p);
        this.leaving = [];
        this.cabins.clear();
        this.checkIn = 0;
    }

    private close(queue: Queue) {
        for (const p of queue.people) if (p) this.free(p);
        for (const m of queue.coming) this.free(m.p);
        for (const b of queue.boarding) this.free(b.p);
        queue.line.held = false;
    }

    // Once a second: which lifts near you have a queue, and how long
    private chooseQueues(busy: number, anew: boolean) {
        const away = (line: LiftLine) => { const q = this.lifts.queueAt(line); return Math.hypot(q.x - player.x, q.z - player.z); };
        // (a lift that has closed: those already queueing still go up)
        this.queues = this.queues.filter(queue => {
            if (away(queue.line) < NEAR + 60 && (this.lifts.openNow(queue.line) || queue.people.length + queue.boarding.length > 0)) return true;
            this.close(queue);
            return false;
        });
        for (const queue of this.queues) {
            const q = this.lifts.queueAt(queue.line);
            queue.want = q.open && queue.ways.length ? Math.round(queue.most * q.abreast * busy * queue.mix) : 0;
        }
        if (busy <= 0) return;
        const near = this.lifts.all
            .filter(line => this.lifts.queueAt(line).open && away(line) < NEAR && !this.queues.some(q => q.line === line))
            .sort((a, b) => away(a) - away(b));
        for (const line of near.slice(0, Math.max(0, MOST_QUEUES - this.queues.length))) {
            // (its ways not known yet: in a moment)
            if (anew || this.inAt.has(line)) this.queues.push(this.open(line, busy, anew));
        }
    }

    // ---------- THE WAYS (liftPaths.ts) ----------

    // Work out the ways to a lift's queue, for this many milliseconds at
    // most: true once they're known. (From the queue's mouth, just past the
    // end of the longest one; shut in there by the next station or a bank:
    // from nearer, then over steeper ground)
    private wayIn(line: LiftLine, ms: number): boolean {
        if (this.inAt.has(line)) return true;
        const q = this.lifts.queueAt(line), most = this.mostRows(line) * ROW_GAP + 5;
        const start = (tries: number) => {
            const back = most * [1, 0.4, 1, 0.4][tries];
            return new LiftPaths(this.ground, this.lifts, q.x + q.backX * back, q.z + q.backZ * back, true, tries > 1);
        };
        const job = this.searchingIn.get(line) ?? { paths: start(0), tries: 0 };
        this.searchingIn.set(line, job);
        if (!job.paths.work(ms)) return false;
        const ways = job.paths.waysIn(this.skiers.pisteLinks);
        if (!ways.length && job.tries < 3) {
            job.paths = start(++job.tries);
            return false;
        }
        this.inAt.set(line, { paths: job.paths, ways });
        this.searchingIn.delete(line);
        return true;
    }

    // ...and the ways off at its top
    private wayOff(line: LiftLine, ms: number): boolean {
        if (this.offAt.has(line)) return true;
        const clear = this.lifts.topClear(line);
        // (shut in there: over steeper ground, then from a bit further out on
        // any side of the station)
        const start = (tries: number) => {
            const turn = tries * Math.PI / 4, out = tries < 2 ? 0 : tries < 10 ? 14 : 26;
            return new LiftPaths(this.ground, this.lifts, clear.x + Math.sin(turn) * out, clear.z + Math.cos(turn) * out, false, tries > 0);
        };
        const job = this.searchingOff.get(line) ?? { paths: start(0), tries: 0 };
        this.searchingOff.set(line, job);
        if (!job.paths.work(ms)) return false;
        const ways = job.paths.waysOff(this.skiers.pisteLinks);
        if (!ways.length && job.tries < 17) {
            job.paths = start(++job.tries);
            return false;
        }
        this.offAt.set(line, ways);
        this.searchingOff.delete(line);
        return true;
    }

    // A little each frame, for the stations you're coming near to
    private prepare() {
        for (const line of this.lifts.all) {
            const top = line.at(line.length, 0);
            if (!this.inAt.has(line) && Math.hypot(line.bx - player.x, line.bz - player.z) < 900) { this.wayIn(line, 1.5); return; }
            if (!this.offAt.has(line) && Math.hypot(top.x - player.x, top.z - player.z) < 900) { this.wayOff(line, 1.5); return; }
        }
    }

    private mostRows(line: LiftLine): number {
        const { abreast } = this.lifts.queueAt(line);
        return abreast === 1 ? 10 : abreast === 2 ? 9 : 7;
    }

    private open(line: LiftLine, busy: number, anew: boolean): Queue {
        const q = this.lifts.queueAt(line);
        const most = this.mostRows(line), mix = 0.6 + Math.random() * 0.4;
        while (!this.wayIn(line, Infinity));
        const known = this.inAt.get(line)!;
        const queue: Queue = {
            line, people: [], coming: [], boarding: [], chair: -1, wait: Math.random() * 3, patience: 0, next: 0,
            want: known.ways.length ? Math.round(most * q.abreast * busy * mix) : 0, mix, most, ways: known.ways, paths: known.paths, you: null
        };
        line.held = true;
        // already queueing when you get here
        const end = q.x + q.backX * 8, endZ = q.z + q.backZ * 8;
        if (anew || outOfSight(this.ground, end, endZ)) {
            for (let i = 0; i < queue.want; i++) {
                const p = this.person(), at = this.placeOf(queue, i);
                p.snap(at.x, at.z, at.heading);
                queue.people.push(p);
            }
            for (const way of queue.ways) {
                if (queue.want < 3) break;
                const p = this.person(), d = way.length * Math.random() * 0.9, at = pointOnWay(way, d);
                p.snap(at.x, at.z, Math.atan2(at.dirX, at.dirZ) * 180 / Math.PI);
                queue.coming.push(this.mover(p, way, d, 4));
            }
        }
        return queue;
    }

    // Place number i in a queue: a little untidy, like real people
    private placeOf(queue: Queue, i: number, p: Person | null = null): { x: number; z: number; heading: number } {
        const q = this.lifts.queueAt(queue.line);
        const row = Math.floor(i / q.abreast), seat = i % q.abreast - (q.abreast - 1) / 2;
        const jitter = p ? Math.sin((p.outfit + 1) * 12.9898 + row * 0.7) * 0.22 : 0;
        const along = row * ROW_GAP + jitter, side = seat * SIDE_GAP + jitter * 0.5;
        return {
            x: q.x + q.backX * along + q.backZ * side, z: q.z + q.backZ * along - q.backX * side,
            heading: Math.atan2(-q.backX, -q.backZ) * 180 / Math.PI + jitter * 50
        };
    }

    // ---------- COMING ----------

    private arrive(queue: Queue, dt: number) {
        queue.next -= dt;
        const here = queue.people.length + queue.coming.length;
        if (queue.next <= 0 && here < queue.want && queue.coming.length < MOST_COMING && queue.ways.length) {
            queue.next = 0.5 + Math.random() * 1.3;
            // from as near as you can't see
            const way = queue.ways[Math.floor(Math.random() * queue.ways.length)];
            for (let back = 45; back < way.length + 30; back += 30) {
                const d = Math.max(0, way.length - back), at = pointOnWay(way, d);
                if (!outOfSight(this.ground, at.x, at.z)) continue;
                if (this.crossesClosed(way, d)) break;
                const p = this.person();
                p.snap(at.x, at.z, Math.atan2(at.dirX, at.dirZ) * 180 / Math.PI);
                queue.coming.push(this.mover(p, way, d, 5));
                break;
            }
        }
        queue.coming = queue.coming.filter(m => {
            // (nobody crosses your race's piste to get to a lift)
            if (this.skiers.closedAt(m.p.x, m.p.z) && m.d < m.way.length - 6) { this.free(m.p); return false; }
            this.follow(m, queue.coming, dt, true);
            this.place(m.p, dt);
            if (m.d < m.way.length - 0.5) return true;
            queue.people.push(m.p);
            return false;
        });
    }

    // Does the rest of a way to the queue go over a piste closed for a race?
    private crossesClosed(way: Way, from: number): boolean {
        for (let d = from; d < way.length - 6; d += 6) {
            const at = pointOnWay(way, d);
            if (this.skiers.closedAt(at.x, at.z)) return true;
        }
        return false;
    }

    // Everyone up to their place
    private shuffle(queue: Queue, dt: number) {
        queue.people.forEach((p, i) => {
            if (!p) return;
            const to = this.placeOf(queue, i, p);
            const gone = this.step(p, to.x, to.z, SHUFFLE, dt);
            if (gone < 0.4) p.stand(to.heading, dt);
            // (standing still they stay as they are)
            if (gone > 0.01 || Math.abs(to.heading - p.heading) % 360 > 1 || !p.root.enabled) this.place(p, dt);
        });
        this.yourPlace(queue);
    }

    private yourPlace(queue: Queue) {
        const i = queue.people.indexOf(null);
        queue.you = i < 0 ? null : { ...this.placeOf(queue, i), ahead: Math.floor(i / this.lifts.queueAt(queue.line).abreast) };
    }

    // A step towards a spot; how far it still is
    private step(p: Person, x: number, z: number, speed: number, dt: number): number {
        const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.01) return d;
        const k = Math.min(1, speed * dt / d);
        p.moveTo(p.x + dx * k, p.z + dz * k, dt, speed);
        return d * (1 - k);
    }

    private readonly doors = new Map<LiftLine, ReturnType<ResortLifts['doorway']>>();
    private floorOf(line: LiftLine, top = false) {
        if (!line.spec.enclosed) return null;
        if (top) return this.lifts.doorway(line, true);
        let door = this.doors.get(line);
        if (!door) this.doors.set(line, door = this.lifts.doorway(line, false));
        return door;
    }

    // ---------- GETTING ON ----------

    private goIn(queue: Queue, dt: number) {
        const { line } = queue;
        queue.wait -= dt;
        if (queue.boarding.length === 0 && queue.wait <= 0 && queue.people.length > 0 && !this.lifts.youLoading(line)) this.frontRow(queue, dt);
        if (queue.boarding.length === 0) return;

        const door = this.floorOf(line);
        // (you got onto the chair they were waiting for: the next one, then)
        if (!door && queue.chair === this.lifts.yours(line)) queue.chair = this.nextChair(line, 1, queue.chair);
        let ready = true;
        for (const b of queue.boarding) {
            const [x, z] = b.way[b.step];
            const left = this.step(b.p, x, z, WALK, dt);
            if (left < 0.12 && b.step < b.way.length - 1) b.step++;
            else if (left < 0.4) b.p.stand(line.heading, dt);
            if (b.step < b.way.length - 1) { ready = false; if (line.kind === 'chair') this.lifts.openGates(line); }
            this.place(b.p, dt, door ? this.lifts.doorHeight(line, false, b.p.x, b.p.z) : null);
        }
        if (door) {
            // into the building
            queue.boarding = queue.boarding.filter(b => {
                if (Math.hypot(b.p.x - door.behind[0], b.p.z - door.behind[1]) > 0.5) return true;
                this.free(b.p);
                return false;
            });
            return;
        }
        // the chair's here: down they sit
        const s = line.moverAt(queue.chair);
        const gone = ((s - line.loadAt) % line.loop + line.loop) % line.loop;
        if (gone > line.loop / 2) return;
        if (!ready && gone < 1) { queue.chair = this.nextChair(line, 2, queue.chair); return; }   // (not there in time)
        for (const { p, seat } of queue.boarding) this.seat(line, queue.chair, p, seat);
        this.lifts.setLoad(line, queue.chair, -1);
        queue.boarding = [];
        queue.chair = -1;
    }

    // The front row goes, if it's there and full enough (yours: with you)
    private frontRow(queue: Queue, dt: number) {
        const { line } = queue, q = this.lifts.queueAt(line);
        const size = line.kind === 'chair' ? Math.min(q.abreast, line.seats) : q.abreast;
        if (queue.people.slice(0, size).includes(null)) {
            // your turn: through the gate (resortLifts.ts takes you on)
            queue.people.splice(queue.people.indexOf(null), 1);
            queue.you = null;
            queue.wait = 2;
            this.hurry = false;
            this.lifts.yourTurn(line);
            return;
        }
        const row: Person[] = [];
        for (let i = 0; i < size && i < queue.people.length; i++) {
            const p = queue.people[i]!, at = this.placeOf(queue, i, p);
            if (Math.hypot(p.x - at.x, p.z - at.z) > 0.6) break;
            row.push(p);
        }
        if (row.length === 0) return;
        // (a moment for the others to catch up)
        queue.patience += dt;
        if (row.length < size && queue.people.length + queue.coming.length > row.length && queue.patience < 4) return;
        queue.patience = 0;

        const door = this.floorOf(line);
        if (door) {
            queue.boarding = row.map((p, i): Boarder => ({ p, seat: 0, step: 0, way: [
                [door.outside[0] + (p.x - door.outside[0]) * 0.4, door.outside[1] + (p.z - door.outside[1]) * 0.4],
                [door.inside[0] + (i ? 0.3 : -0.3) * line.dirX, door.inside[1] + (i ? 0.3 : -0.3) * line.dirZ],
                door.behind
            ] }));
            queue.wait = 3 + Math.random() * 3;
        } else {
            // next to each other in the middle of the chair: whoever is
            // furthest forward sits on the inside, so nobody has to cross
            const first = Math.floor((line.seatList.length - row.length) / 2);
            queue.boarding = row.map((p, i): Boarder => {
                const seat = line.kind === 'chair' ? first + i : 0;
                return { p, seat, step: 0, way: line.kind === 'chair' ? this.lifts.wayToSeat(line, i, seat) : [this.barSpot(line)] };
            });
            const longest = Math.max(...queue.boarding.map(b => {
                let long = 0, x = b.p.x, z = b.p.z;
                for (const [wx, wz] of b.way) { long += Math.hypot(wx - x, wz - z); x = wx; z = wz; }
                return long;
            }));
            queue.chair = this.nextChair(line, longest / WALK + 0.6);
            queue.wait = 0.3;
        }
        queue.people.splice(0, row.length);
    }

    private barSpot(line: LiftLine): Where {
        const p = line.at(line.loadAt, line.gauge / 2);
        return [p.x, p.z];
    }

    // The first chair at least `seconds` away (not yours, and after `after`)
    private nextChair(line: LiftLine, seconds: number, after = -1): number {
        const togo = (i: number) => ((line.loadAt - line.moverAt(i)) % line.loop + line.loop) % line.loop;
        const least = Math.max(seconds * line.speed, after >= 0 && togo(after) < line.loop / 2 ? togo(after) + 0.5 : 0);
        let best = 0, bestAt = Infinity;
        for (let i = 0; i < line.count; i++) {
            const at = togo(i);
            if (at >= least && at < bestAt && i !== this.lifts.yours(line)) { best = i; bestAt = at; }
        }
        return best;
    }

    // ---------- RIDING ----------

    private seat(line: LiftLine, i: number, p: Person, seat: number) {
        let tow: pc.Entity | null = null;
        if (line.kind === 'chair') p.sit(true);
        else {
            tow = this.spareTows.get(line.kind)?.pop() ?? this.lifts.makeTow(line);
            tow.enabled = true;
            line.towing.add(i);
        }
        this.riding.push({ line, i, p, seat, tow });
    }

    private release(r: Riding) {
        this.free(r.p);
        this.dropBar(r);
    }

    private dropBar({ line, i, tow }: Riding) {
        if (!tow) return;
        line.towing.delete(i);
        tow.enabled = false;
        const spare = this.spareTows.get(line.kind);
        if (spare) spare.push(tow); else this.spareTows.set(line.kind, [tow]);
    }

    private ride(dt: number) {
        const camera = cameraEntity.getPosition();
        const far = (x: number, z: number) => Math.hypot(x - camera.x, z - camera.z);
        // drag lifts near you: somebody on the bars that aren't empty
        for (const line of this.lifts.all) {
            if (line.kind !== 'tbar' && line.kind !== 'platter') continue;
            if (Math.hypot(line.midX - camera.x, line.midZ - camera.z) > line.length / 2 + TOWED) continue;
            for (let i = 0; i < line.count; i++) {
                const s = line.moverAt(i);
                if (s > line.length - line.spec.unload || line.towing.has(i) || i === this.lifts.yours(line)) continue;
                if (this.lifts.loadOf(line, i, s) < 0) continue;
                const at = line.at(s, line.gauge / 2);
                if (far(at.x, at.z) > TOWED) continue;
                const p = this.person((i * 5 + line.count) % ADULT_OUTFITS);
                p.snap(at.x, at.z, line.heading);
                this.seat(line, i, p, 0);
            }
        }
        // a chair's people are together: all seen singly, or all as one
        const together = new Map<string, Riding[]>();
        this.riding = this.riding.filter(r => {
            const { line, p, seat, tow } = r, s = line.moverAt(r.i);
            // (past the top: getting off, see getOff; you've taken over the bar)
            const up = s >= line.loadAt - 0.5 && s < line.length + 3;
            if (!up || (tow && r.i === this.lifts.yours(line))) { this.release(r); return false; }
            if (s >= line.length - line.spec.unload) {
                this.lifts.setLoad(line, r.i, -1);
                this.dropBar(r);
                this.offTheLift(line, p, false);
                return false;
            }
            p.root.enabled = true;
            if (tow) {
                const at = line.at(s, line.gauge / 2);
                if (far(at.x, at.z) > TOWED + 20) { this.lifts.setLoad(line, r.i, 0); this.release(r); return false; }
                p.x = at.x; p.z = at.z;
                p.stand(line.heading, dt);
                p.place(this.ground, dt);
                this.lifts.placeTow(line, tow, s, p.y);
                return true;
            }
            const at = this.lifts.seatSpot(line, s, seat, p.outfit);
            p.placeAt(at.x, at.y, at.z, at.heading);
            if (far(at.x, at.z) > SINGLY) {
                const key = `${line.name}/${line.bx}/${r.i}`, list = together.get(key);
                if (list) list.push(r); else together.set(key, [r]);
            }
            return true;
        });
        for (const list of together.values()) {
            const { line, i } = list[0];
            // (the load with nearest to as many people)
            const sizes = line.loadPeople.map(l => Math.abs(l.length - list.length));
            this.lifts.setLoad(line, i, sizes.indexOf(Math.min(...sizes)));
            for (const r of list) this.release(r);
            this.riding = this.riding.filter(r => !list.includes(r));
        }
    }

    // ---------- AT THE TOP ----------

    // The chairs (and cabins) that have just got to a top station near you
    private getOff() {
        for (const line of this.lifts.all) {
            const camera = cameraEntity.getPosition(), top = line.at(line.length, 0);
            if (Math.hypot(top.x - camera.x, top.z - camera.z) > TOP_NEAR) { this.cabins.delete(line); continue; }
            if (line.kind === 'tram') {
                // a cabin comes in: out they walk
                const was = this.cabins.get(line);
                const now = [0, 1].map(c => line.tramUntil(c, line.travel, true) === 0);
                this.cabins.set(line, now);
                if (!was || !this.lifts.openNow(line) || settings.npcs <= 0) continue;
                now.forEach((inNow, c) => {
                    if (!inNow || was[c]) return;
                    const people = 3 + Math.floor(Math.random() * 6 * rush(clockMinutes()));
                    for (let k = 0; k < people; k++) this.offTheLift(line, this.person(), true, 1 + k * (0.9 + Math.random() * 0.5));
                });
                continue;
            }
            if (line.kind !== 'chair' && line.kind !== 'gondola') continue;
            for (let i = 0; i < line.count; i++) {
                const s = line.moverAt(i);
                if (s < line.length - line.spec.unload || s > line.length + 1.5) continue;
                const load = this.lifts.loadOf(line, i, s);
                if (load < 0) continue;
                this.lifts.setLoad(line, i, -1);
                line.loadPeople[load].forEach(({ seat, outfit }, k) => {
                    const p = this.person(outfit);
                    if (line.kind === 'gondola') { this.offTheLift(line, p, true, 0.5 + k * 1.1); return; }
                    const at = this.lifts.seatSpot(line, s, seat, outfit);
                    p.placeAt(at.x, at.y, at.z, at.heading);
                    this.offTheLift(line, p, false);
                });
            }
        }
    }

    // Up and away: from where they are (or the station's door) to the pistes
    private offTheLift(line: LiftLine, p: Person, door: boolean, wait = 0) {
        if (this.leaving.length >= MOST_LEAVING) { this.free(p); return; }
        while (!this.wayOff(line, Infinity));
        const ways = this.offAt.get(line)!;
        p.sit(false);
        const off = ways[Math.floor(Math.random() * ways.length)];
        if (door) {
            const way = this.floorOf(line, true)!;
            p.snap(way.behind[0], way.behind[1], line.heading + 180);
        } else {
            const heading = p.heading;
            p.snap(p.x, p.z, heading);
        }
        const ahead = line.at(line.length - 1.2, line.gauge / 2 + 1.6);
        const points = off ? off.way.points : [[this.lifts.topClear(line).x, this.lifts.topClear(line).z] as Where];
        const out = door ? this.floorOf(line, true)! : null;
        const way = makeWay([[p.x, p.z], ...(out ? [out.inside, out.outside] : line.spec.seated ? [[ahead.x, ahead.z] as Where] : []), ...points], 1);
        this.leaving.push({ ...this.mover(p, way, 0, door ? 1.2 : 2.2), wait, line: off ?? null, out: door ? line : null });
    }

    private skiOff(dt: number) {
        this.leaving = this.leaving.filter(m => {
            const { p } = m;
            if (m.wait > 0) { m.wait -= dt; p.root.enabled = false; return true; }
            if (m.d > 25 && outOfSight(this.ground, p.x, p.z)) { this.free(p); return false; }
            // (nobody skis onto your race's piste)
            if ((m.rider || m.d > 6) && this.skiers.closedAt(p.x, p.z)) { this.free(p); return false; }
            if (m.rider) {
                const to = m.rider.step(dt, this.skiers.pisteLinks);
                if (to) p.moveTo(to.x, to.z, dt, m.rider.stopped ? 0 : m.rider.speed);
                // (up to speed bit by bit)
                m.rider.speed = Math.min(m.speed, m.rider.speed + dt * 1.5);
                m.d += dt;
            } else if (m.d < m.way.length - 0.3) {
                this.follow(m, this.leaving, dt, !m.line?.line);
            } else if (m.line?.line) {
                const rider = m.rider = new Rider(), { line, at } = m.line;
                rider.line = line;
                rider.at = at;
                rider.speed = Math.max(3, m.speed);
                m.speed = 8 + Math.random() * 6;
                rider.turnRate = 0.7 + Math.random() * 0.6;
                rider.swing = 0.35 + Math.random() * 0.35;
                // (the S-turn starts where they are on the piste)
                const mid = pointOnLine(line.path, at);
                const side = ((p.x - mid.x) * -mid.dirZ + (p.z - mid.z) * mid.dirX) * line.downhill;
                rider.phase = Math.asin(Math.max(-1, Math.min(1, side / Math.max(1, Math.min(mid.half * rider.swing, 9)))));
            } else {
                p.stand(p.heading, dt);
            }
            // (out through the station's door and down its steps)
            const height = m.out ? this.lifts.doorHeight(m.out, true, p.x, p.z) : null;
            if (height === null && m.d > 8) m.out = null;
            this.place(p, dt, height);
            return true;
        });
    }
}
