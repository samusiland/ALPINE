import { findTreeCollision } from '../world/obstacles';
import { inBuilding } from './houseWalls.ts';
import type { ResortGround } from './resortGround.ts';
import type { ResortLifts } from './resortLifts.ts';
import { pointOnLine, type Line } from './resortSkiers.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// THE WAYS TO AND FROM A LIFT
// How people on skis get from the pistes to a lift's queue, and from its
// top station onto a piste: round the station, the netting, houses and
// trees, and not up steep slopes. The ground round the lift is cut into
// small squares, and from the lift the search spreads out from square to
// square, always going on from the nearest one, until it has reached
// everything (Dijkstra's method, as for the taxis: roadGraph.ts).
// --------------------------------------------------

const SQUARE = 4;                   // metres
const REACH = 130;                  // metres round the lift
const SIDE = Math.ceil(REACH / SQUARE) * 2 + 1;
const UPSTREAM = 340;               // how far back up the piste an arrival's way goes
const STEP = 2;                     // metres between a way's points

// A way to follow, a point every couple of metres
export interface Way { points: Point[]; along: number[]; length: number }

// ...and at a lift's top, the piste it leads onto
export interface WayOff { way: Way; line: Line | null; at: number }

export function makeWay(raw: Point[], smooth = 3): Way {
    const points: Point[] = [raw[0]];
    for (let i = 1; i < raw.length; i++) {
        const [ax, az] = raw[i - 1], [bx, bz] = raw[i], long = Math.hypot(bx - ax, bz - az);
        const n = Math.max(1, Math.round(long / STEP));
        for (let k = 1; k <= n; k++) if (long > 0.05) points.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
    }
    if (points.length < 2) points.push([points[0][0] + 0.1, points[0][1]]);
    // (round the corners off; the ends stay put)
    const round = points.map((_, i): Point => {
        const reach = Math.min(smooth, i, points.length - 1 - i);
        let x = 0, z = 0;
        for (let k = i - reach; k <= i + reach; k++) { x += points[k][0]; z += points[k][1]; }
        x /= 2 * reach + 1; z /= 2 * reach + 1;
        // (but no corner cut through a building)
        return inBuilding(x, z, 1.2) ? points[i] : [x, z];
    });
    const along = [0];
    for (let i = 1; i < round.length; i++) along.push(along[i - 1] + Math.hypot(round[i][0] - round[i - 1][0], round[i][1] - round[i - 1][1]));
    return { points: round, along, length: along[along.length - 1] };
}

export function pointOnWay(way: Way, d: number): { x: number; z: number; dirX: number; dirZ: number } {
    const { points, along } = way, last = along.length - 1;
    d = Math.max(0, Math.min(way.length, d));
    let lo = 1, hi = last;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (along[mid] < d) lo = mid + 1; else hi = mid; }
    const [ax, az] = points[lo - 1], [bx, bz] = points[lo], piece = along[lo] - along[lo - 1] || 1, t = (d - along[lo - 1]) / piece;
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dirX: (bx - ax) / piece, dirZ: (bz - az) / piece };
}

export class LiftPaths {
    private readonly cost = new Float32Array(SIDE * SIDE).fill(Infinity);
    private readonly next = new Int32Array(SIDE * SIDE).fill(-1);       // the square before it, towards the lift
    private readonly x0: number;
    private readonly z0: number;

    // (x, z): the queue's mouth (`arriving`), or where you ski off at the top.
    // `steep`: steep banks will do too (for stations shut in by them, as at Furi)
    private readonly x: number;
    private readonly z: number;
    private readonly spread: Generator<void, void>;
    private finished = false;

    constructor(ground: ResortGround, lifts: ResortLifts, x: number, z: number, arriving: boolean, steep = false) {
        this.x = x;
        this.z = z;
        const mid = (SIDE - 1) / 2;
        this.x0 = x - mid * SQUARE;
        this.z0 = z - mid * SQUARE;
        this.spread = this.search(ground, lifts, arriving, steep);
    }

    // Search for this many milliseconds; true once it's finished. (All at
    // once takes up to 0.1 s, a hiccup you'd feel: liftQueues.ts does it bit
    // by bit while you're still on your way to the lift)
    work(ms = Infinity): boolean {
        const until = performance.now() + ms;
        while (!this.finished && performance.now() < until) this.finished = !!this.spread.next().done;
        return this.finished;
    }

    private *search(ground: ResortGround, lifts: ResortLifts, arriving: boolean, steep: boolean): Generator<void, void> {
        const mid = (SIDE - 1) / 2;
        const height = new Float32Array(SIDE * SIDE).fill(NaN);
        const shut = new Int8Array(SIDE * SIDE).fill(-1);
        const at = (n: number): [number, number] => [this.x0 + n % SIDE * SQUARE, this.z0 + Math.floor(n / SIDE) * SQUARE];
        const h = (n: number) => { if (Number.isNaN(height[n])) height[n] = ground.baseHeight(...at(n)); return height[n]; };
        const blocked = (n: number) => {
            if (shut[n] < 0) { const [px, pz] = at(n); shut[n] = lifts.inTheWay(px, pz) || findTreeCollision(px, pz, 1.6) || inBuilding(px, pz, 1.6) ? 1 : 0; }
            return shut[n] === 1;
        };
        const start = mid * SIDE + mid;
        this.cost[start] = 0;
        // (squares waiting to be looked at, by their cost in metres)
        const waiting: number[][] = [[start]];
        const done = new Uint8Array(SIDE * SIDE);
        let looked = 0;
        for (let c = 0; c < waiting.length; c++) {
            for (const n of waiting[c] ?? []) {
                if (done[n]) continue;
                done[n] = 1;
                if (++looked % 12 === 0) yield;
                const i = n % SIDE, j = Math.floor(n / SIDE);
                for (let dj = -1; dj <= 1; dj++) {
                    for (let di = -1; di <= 1; di++) {
                        if ((!di && !dj) || i + di < 0 || j + dj < 0 || i + di >= SIDE || j + dj >= SIDE) continue;
                        const m = n + dj * SIDE + di;
                        if (done[m] || blocked(m)) continue;
                        const long = Math.hypot(di, dj) * SQUARE;
                        // how steeply up you'd go here (the way people ski: towards
                        // the lift if arriving, away from it at the top)
                        const climb = (arriving ? h(n) - h(m) : h(m) - h(n)) / long;
                        if (climb > (steep ? 0.7 : 0.3) || climb < (steep ? -1.2 : -0.75)) continue;
                        const [px, pz] = at(m);
                        const cost = this.cost[n] + long * (1 + 9 * Math.max(0, climb)) * (ground.groomedAmount(px, pz) > 0.5 ? 1 : 1.4);
                        if (cost >= this.cost[m]) continue;
                        this.cost[m] = cost;
                        this.next[m] = n;
                        (waiting[Math.ceil(cost)] ??= []).push(m);
                    }
                }
            }
        }
    }

    private squareAt(x: number, z: number): number {
        const i = Math.round((x - this.x0) / SQUARE), j = Math.round((z - this.z0) / SQUARE);
        return i < 0 || j < 0 || i >= SIDE || j >= SIDE ? -1 : j * SIDE + i;
    }

    // The way from a spot to the lift (null: there's none)
    from(x: number, z: number): Point[] | null {
        let n = this.squareAt(x, z);
        if (n < 0 || !Number.isFinite(this.cost[n])) return null;
        const points: Point[] = [[x, z]];
        for (n = this.next[n]; n >= 0; n = this.next[n]) points.push([this.x0 + n % SIDE * SQUARE, this.z0 + Math.floor(n / SIDE) * SQUARE]);
        points.push([this.x, this.z]);
        return points;
    }

    // The nearest good spots on the pistes round here: at most one a piste
    private joins(lines: Line[], good: (line: Line, at: number) => boolean): { line: Line; at: number; cost: number }[] {
        const found: { line: Line; at: number; cost: number }[] = [];
        for (const line of lines) {
            if (this.x < line.minX - REACH || this.x > line.maxX + REACH || this.z < line.minZ - REACH || this.z > line.maxZ + REACH) continue;
            let best = { line, at: 0, cost: Infinity };
            for (let at = 0; at <= line.length; at += 6) {
                const p = pointOnLine(line.path, at), n = this.squareAt(p.x, p.z);
                if (n >= 0 && this.cost[n] < best.cost && good(line, at)) best = { line, at, cost: this.cost[n] };
            }
            if (Number.isFinite(best.cost)) found.push(best);
        }
        found.sort((a, b) => a.cost - b.cost);
        return found.filter(f => f.cost < found[0].cost + 70).slice(0, 3);
    }

    // Down the pistes to the lift: a few ways, each starting far up a piste
    waysIn(lines: Line[]): Way[] {
        const ways = this.joins(lines, (line, at) => (line.downhill > 0 ? at : line.length - at) > 90).map(({ line, at }) => {
            const points: Point[] = [];
            const back = Math.min(UPSTREAM, line.downhill > 0 ? at : line.length - at);
            // (in S-turns, ending as they leave the piste)
            const phase = line.length % 6;
            for (let d = back; d > 0; d -= 3) {
                const p = pointOnLine(line.path, at - line.downhill * d);
                const side = Math.sin(phase + d / 9) * Math.min(p.half * 0.5, 5) * Math.min(1, d / 40);
                points.push([p.x - p.dirZ * side, p.z + p.dirX * side]);
            }
            const p = pointOnLine(line.path, at);
            return makeWay([...points, ...this.from(p.x, p.z)!]);
        });
        return ways.length ? ways : this.farOff().map(p => makeWay(this.from(p[0], p[1])!));
    }

    // Off at the top and onto the pistes
    waysOff(lines: Line[]): WayOff[] {
        const ways = this.joins(lines, (line, at) => (line.downhill > 0 ? line.length - at : at) > 150)
            .map(({ line, at }): WayOff => {
                const p = pointOnLine(line.path, at);
                return { way: makeWay(this.from(p.x, p.z)!.reverse()), line, at };
            });
        return ways.length ? ways : this.farOff().map((p): WayOff => ({ way: makeWay(this.from(p[0], p[1])!.reverse()), line: null, at: 0 }));
    }

    // (no piste here: the easiest places to get to a good way off)
    private farOff(): Point[] {
        const best: { p: Point; cost: number }[] = [];
        for (let k = 0; k < 12; k++) {
            const a = k * Math.PI / 6;
            const p: Point = [this.x + Math.sin(a) * (REACH - 12), this.z + Math.cos(a) * (REACH - 12)];
            const n = this.squareAt(p[0], p[1]);
            if (n >= 0 && Number.isFinite(this.cost[n])) best.push({ p, cost: this.cost[n] });
        }
        return best.sort((a, b) => a.cost - b.cost).slice(0, 3).map(b => b.p);
    }
}
