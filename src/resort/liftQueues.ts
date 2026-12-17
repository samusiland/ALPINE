import { clockMinutes } from '../dayClock';
import { player } from '../player';
import { settings } from '../settings';
import type { ResortGround } from './resortGround.ts';
import type { ResortLifts } from './resortLifts.ts';
import type { ResortSkiers, Person } from './resortSkiers.ts';

// --------------------------------------------------
// LIFT QUEUES
//
// People waiting at the bottom of the lifts near you, in rows facing the
// way in, shuffling forward a row each time a chair (or a cabin, or a
// bar) takes the front ones. Long in the morning when everyone wants to
// go up at once, short at lunchtime, gone once the lift closes.
//
// At a chairlift you queue with them (resortLifts.ts brings you in when
// you ski into the funnel): you take the next place at the back, move up
// a row each time the front row goes, and when your row is at the front
// and the chair comes, the gate opens for you.
// --------------------------------------------------

const NEAR = 350;               // m: queues only at lifts this close
const MOST_QUEUES = 3;
const ROW_GAP = 1.7;            // m between rows
const SIDE_GAP = 1.1;           // m between people in a row
const STEP_TIME = 0.9;          // seconds to shuffle forward one row

interface Queue {
    line: object;               // the lift
    people: (Person | null)[];  // front to back, in rows (null: your place)
    rows: number;               // how many rows now
    wait: number;               // seconds until the front row goes
    shift: number;              // 0..1 through shuffling forward a row
    every: number;              // seconds between rows leaving
    mix: number;                // this lift's share of the crowd
    most: number;               // rows at the busiest
    fresh: Set<Person>;         // just joined at the back: put straight there
    you: { x: number; z: number; heading: number; ahead: number } | null;   // your place now
}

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
    private spare: Person[] = [];
    private made = 0;
    private checkIn = 0;
    // (holding W in the queue: the lift's wait goes by faster)
    hurry = false;

    constructor(ground: ResortGround, lifts: ResortLifts, skiers: ResortSkiers) {
        this.ground = ground;
        this.lifts = lifts;
        this.skiers = skiers;
        lifts.setQueues(this);
    }

    // ---------- YOU IN THE QUEUE (resortLifts.ts asks) ----------

    // How many rows are waiting at a lift now (0: nobody, walk straight up)
    rows(line: object): number {
        const queue = this.queues.find(q => q.line === line);
        return queue ? Math.ceil(queue.people.filter(p => p).length / this.lifts.queueAt(line as Parameters<ResortLifts['queueAt']>[0]).abreast) : 0;
    }

    // Take the next place at the back
    join(line: object): boolean {
        const queue = this.queues.find(q => q.line === line);
        if (!queue || queue.people.length === 0) return false;
        this.leave();
        queue.people.push(null);
        return true;
    }

    leave() {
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

    private person(): Person {
        return this.spare.pop() ?? this.skiers.makeAdult(this.made++ * 3 + 1);
    }

    private release(queue: Queue) {
        for (const p of queue.people) {
            if (!p) continue;
            p.root.enabled = false;
            this.spare.push(p);
        }
        queue.people = [];
        queue.you = null;
    }

    update(dt: number) {
        dt = Math.min(dt, 0.1);
        // (the menu's "Other skiers": none means no queues either)
        const crowd = settings.npcs <= 0 ? 0 : Math.min(1, 0.35 + settings.npcs * 0.13);
        const busy = rush(clockMinutes()) * crowd;

        // every few seconds: which lifts near you have a queue
        this.checkIn -= dt;
        if (this.checkIn <= 0) {
            this.checkIn = 2;
            const near = this.lifts.all
                .map(line => ({ line, q: this.lifts.queueAt(line) }))
                .filter(({ q }) => q.open && Math.hypot(q.x - player.x, q.z - player.z) < NEAR)
                .sort((a, b) => Math.hypot(a.q.x - player.x, a.q.z - player.z) - Math.hypot(b.q.x - player.x, b.q.z - player.z))
                .slice(0, busy > 0 ? MOST_QUEUES : 0);
            for (const queue of this.queues) {
                if (!near.some(n => n.line === queue.line)) this.release(queue);
            }
            this.queues = this.queues.filter(q => q.people.length > 0 || near.some(n => n.line === q.line));
            for (const { line, q } of near) {
                const queue = this.queues.find(x => x.line === line);
                if (queue) {
                    queue.rows = Math.round(queue.most * busy * queue.mix);
                    continue;
                }
                const most = q.abreast === 1 ? 10 : q.abreast === 2 ? 9 : 7;
                const mix = 0.6 + Math.random() * 0.4;
                this.queues.push({
                    line, people: [], rows: Math.round(most * busy * mix), most, mix,
                    wait: Math.random() * 3, shift: 0, fresh: new Set(), you: null,
                    every: q.abreast === 3 ? 5 : q.abreast === 2 ? 7 : 4
                });
            }
        }

        for (const queue of this.queues) this.updateQueue(queue, dt);
    }

    private updateQueue(queue: Queue, dt: number) {
        const line = queue.line as Parameters<ResortLifts['queueAt']>[0];
        const q = this.lifts.queueAt(line);
        const wanted = queue.rows * q.abreast;
        const youIn = queue.people.includes(null);
        let count = queue.people.length - (youIn ? 1 : 0);
        while (count < wanted) {
            const p = this.person();
            p.down = 0; p.standing = 1;
            queue.people.push(p);
            queue.fresh.add(p);
            count++;
        }
        // (fewer now: the last ones go, never you)
        for (let i = queue.people.length - 1; i >= 0 && count > wanted; i--) {
            const p = queue.people[i];
            if (!p) continue;
            queue.people.splice(i, 1);
            p.root.enabled = false;
            this.spare.push(p);
            count--;
        }
        if (queue.people.length === 0) { queue.you = null; return; }

        // the front row goes up the lift, everyone shuffles forward, and
        // somebody new joins at the back
        const pace = youIn && this.hurry ? 4 : 1;
        queue.wait -= dt * pace;
        if (queue.wait <= 0 && queue.shift === 0) {
            queue.shift = 0.0001;
            // (through the gates: they open for the front row)
            if (queue.people.slice(0, q.abreast).some(p => p)) this.lifts.openGates(line);
        }
        if (queue.shift > 0) {
            queue.shift += dt * Math.min(2, pace) / STEP_TIME;
            if (queue.shift >= 1) {
                queue.shift = 0;
                queue.wait = queue.every * (0.8 + Math.random() * 0.4);
                const front = queue.people.splice(0, q.abreast);
                // your turn: through the gate (resortLifts.ts takes you on)
                const yours = front.indexOf(null);
                if (yours >= 0) {
                    front.splice(yours, 1);
                    queue.you = null;
                    this.lifts.yourTurn(line);
                }
                queue.people.push(...front);
                // (the new ones at the back: a fresh place, standing still)
                for (const p of front) if (p) queue.fresh.add(p);
            }
        }

        // places: rows back from the front, the front row (the one
        // leaving) moving in and out of sight
        const heading = Math.atan2(-q.backX, -q.backZ) * 180 / Math.PI;
        const sideX = q.backZ, sideZ = -q.backX;
        const ease = queue.shift * queue.shift * (3 - 2 * queue.shift);
        queue.people.forEach((p, i) => {
            const row = Math.floor(i / q.abreast);
            const seat = i % q.abreast - (q.abreast - 1) / 2;
            if (!p) {
                // your place: lined up straight in your row (the lane to your gate)
                const along = (row - (row === 0 ? ease : 0)) * ROW_GAP;
                queue.you = {
                    x: q.x + q.backX * along + sideX * seat * SIDE_GAP,
                    z: q.z + q.backZ * along + sideZ * seat * SIDE_GAP,
                    heading, ahead: row
                };
                return;
            }
            // a little untidy, like real people (fixed per person)
            const jitter = Math.sin(i * 12.9898 + queue.rows) * 0.25;
            const along = (row - ease) * ROW_GAP + jitter;
            const x = q.x + q.backX * along + sideX * (seat * SIDE_GAP + jitter * 0.6);
            const z = q.z + q.backZ * along + sideZ * (seat * SIDE_GAP + jitter * 0.6);
            if (queue.fresh.delete(p)) {
                p.snap(x, z, heading + jitter * 40);
            } else {
                p.x = x; p.z = z;
                p.heading += (heading + jitter * 40 - p.heading) * Math.min(1, dt * 3);
            }
            // the front row going in: fades away on the way through
            p.root.enabled = !(row === 0 && ease > 0.7);
            p.place(this.ground, dt);
        });
    }
}
