import type { Difficulty } from '../world/maps';
import { hasInternational } from '../liftPass';
import { inItaly } from './border.ts';
import { isOpen, railwayHours } from './liftHours.ts';
import type { ResortGround } from './resortGround.ts';
import type { LiftLine, ResortLifts } from './resortLifts.ts';
import type { ResortRailways, TrainRide } from './resortRailways.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// FINDING THE WAY ACROSS THE MOUNTAIN
// From anywhere to anywhere, the quickest way by lifts, trains and
// pistes, as a skier would go. The mountain as a network: a spot every
// 25 m down every piste, joined to the next one down (skiing: quick), the
// one above (skating back up: slow), other pistes right beside it, and
// from each lift's bottom station to its top. The quickest way through is
// found by always going on from the spot reached soonest (Dijkstra's
// method, as for the taxis: roadGraph.ts). Off the pistes you go straight
// across, which takes longer, uphill a lot longer.
// --------------------------------------------------

const STEP = 25;                    // metres between spots down a piste
const AREA_STEP = 45;               // ...and in the wide open areas
const BESIDE = 42;                  // spots this close on two pistes: ski across
const GAP = 130;                    // a piste's end to the next piece (gaps in the map)
const TO_LIFT = 170;                // from the piste to a lift's station
const QUEUE_TIME = 45;              // seconds, at a lift
const CLOSED_COST = 1500;           // seconds: a lift that's closed (only if the other ways are far worse)
const PASS_COST = 400;              // ...one you'd need to buy a pass for
const HARDER: Record<Difficulty, number> = { green: 1, blue: 1, red: 1.05, black: 1.25, route: 1.5, park: 1.3, sled: 9 };

export interface Leg {
    kind: 'piste' | 'lift' | 'train' | 'off';
    name: string;
    difficulty: Difficulty | null;  // (a piste)
    line: LiftLine | null;          // (a lift)
    to: string;                     // (a train) the stop to get off at
    points: Point[];
    length: number;
    climb: number;                  // metres higher at its end than at its start
    seconds: number;
}

export interface Route { legs: Leg[] }

interface Link { to: number; seconds: number; kind: 'piste' | 'beside' | 'lift' | 'train'; index: number }

export class RouteFinder {
    private readonly ground: ResortGround;
    private readonly lifts: ResortLifts;
    private readonly x: number[] = [];
    private readonly z: number[] = [];
    private readonly h: number[] = [];
    private readonly shape: number[] = [];          // which piste (-1: a lift station)
    private readonly links: Link[][] = [];
    private readonly rides: TrainRide[];
    private readonly bottoms: { node: number; line: LiftLine }[] = [];

    constructor(ground: ResortGround, lifts: ResortLifts, railways: ResortRailways) {
        this.ground = ground;
        this.lifts = lifts;
        const cells = new Map<string, number[]>();
        const add = (x: number, z: number, shape: number): number => {
            const n = this.x.length;
            this.x.push(x); this.z.push(z); this.h.push(ground.baseHeight(x, z)); this.shape.push(shape);
            this.links.push([]);
            const key = `${Math.floor(x / GAP)},${Math.floor(z / GAP)}`, cell = cells.get(key);
            if (cell) cell.push(n); else cells.set(key, [n]);
            return n;
        };
        const near = (x: number, z: number, reach: number): number[] => {
            const found: number[] = [], r = Math.ceil(reach / GAP), cx = Math.floor(x / GAP), cz = Math.floor(z / GAP);
            for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
                for (const n of cells.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(this.x[n] - x, this.z[n] - z) <= reach) found.push(n);
            }
            return found;
        };

        // the pistes
        const ends: number[] = [];
        ground.shapes.forEach((shape, id) => {
            if (shape.info.difficulty === 'sled') return;
            const harder = HARDER[shape.info.difficulty];
            const join = (a: number, b: number) => {
                this.links[a].push({ to: b, seconds: this.skiing(a, b) * harder, kind: 'piste', index: id });
                this.links[b].push({ to: a, seconds: this.skiing(b, a) * harder, kind: 'piste', index: id });
            };
            if (shape.piste.area) {
                // (a wide area: spots all over it, each joined to its neighbours)
                let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
                for (const [x, z] of shape.points) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
                const grid = new Map<string, number>();
                for (let j = 0; z0 + j * AREA_STEP <= z1; j++) {
                    for (let i = 0; x0 + i * AREA_STEP <= x1; i++) {
                        const x = x0 + i * AREA_STEP, z = z0 + j * AREA_STEP;
                        if (!insideArea(shape.points, x, z)) continue;
                        const n = add(x, z, id);
                        for (const [di, dj] of [[-1, 0], [0, -1], [-1, -1], [1, -1]]) {
                            const other = grid.get(`${i + di},${j + dj}`);
                            if (other !== undefined) join(n, other);
                        }
                        grid.set(`${i},${j}`, n);
                    }
                }
                return;
            }
            const length = shape.along[shape.along.length - 1], count = Math.max(1, Math.round(length / STEP));
            let last = -1;
            for (let k = 0, i = 1; k <= count; k++) {
                const d = length * k / count;
                while (i < shape.along.length - 1 && shape.along[i] < d) i++;
                const t = Math.max(0, Math.min(1, (d - shape.along[i - 1]) / (shape.along[i] - shape.along[i - 1] || 1)));
                const [ax, az] = shape.points[i - 1], [bx, bz] = shape.points[i];
                const n = add(ax + (bx - ax) * t, az + (bz - az) * t, id);
                if (last >= 0) join(last, n);
                if (k === 0 || k === count) ends.push(n);
                last = n;
            }
        });
        // from one piste onto another right beside it
        const pistes = this.x.length;
        for (let n = 0; n < pistes; n++) {
            for (const m of near(this.x[n], this.z[n], BESIDE)) {
                if (this.shape[m] !== this.shape[n]) this.links[n].push({ to: m, seconds: 2 + this.skiing(n, m) * 1.3, kind: 'beside', index: -1 });
            }
        }
        for (const n of ends) {
            for (const m of near(this.x[n], this.z[n], GAP)) {
                if (this.shape[m] === this.shape[n] || Math.hypot(this.x[m] - this.x[n], this.z[m] - this.z[n]) <= BESIDE) continue;
                this.links[n].push({ to: m, seconds: 6 + this.skiing(n, m) * 2, kind: 'beside', index: -1 });
            }
        }

        // the lifts
        const stationLinks = (n: number, leaving: boolean) => {
            for (const m of near(this.x[n], this.z[n], TO_LIFT)) {
                if (m === n) continue;
                const [a, b] = leaving ? [n, m] : [m, n];
                this.links[a].push({ to: b, seconds: 4 + this.skiing(a, b) * 1.6, kind: 'beside', index: -1 });
            }
        };
        const stations: [number, boolean][] = [];
        lifts.all.forEach((line, index) => {
            const from = lifts.queueAt(line), to = lifts.topClear(line);
            const a = add(from.x + from.backX * 6, from.z + from.backZ * 6, -1), b = add(to.x, to.z, -1);
            this.links[a].push({ to: b, seconds: QUEUE_TIME + line.length / line.speed + (line.kind === 'tram' ? 60 : 0), kind: 'lift', index });
            this.bottoms.push({ node: a, line });
            stations.push([a, false], [b, true]);
        });
        this.rides = railways.rides();
        this.rides.forEach((ride, index) => {
            const a = add(ride.points[0][0], ride.points[0][1], -1), b = add(...ride.points[ride.points.length - 1], -1);
            this.links[a].push({ to: b, seconds: QUEUE_TIME * 2 + ride.seconds, kind: 'train', index });
            stations.push([a, false], [b, true]);
        });
        for (const [n, leaving] of stations) stationLinks(n, leaving);
    }

    // For tests
    get size() { return { spots: this.x.length, links: this.links.reduce((sum, l) => sum + l.length, 0) }; }

    // Seconds from one spot to the next on the snow
    private skiing(a: number, b: number): number {
        const long = Math.hypot(this.x[b] - this.x[a], this.z[b] - this.z[a]) || 0.1;
        const drop = this.h[a] - this.h[b];
        if (drop < -0.02 * long) return long / 1.4 - drop * 4;       // (skating, then side-stepping up)
        return long / Math.min(12, 2 + 55 * drop / long);
    }

    // ...straight across open ground, following its ups and downs
    private across(ax: number, az: number, bx: number, bz: number): number {
        const long = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(long / 25)), piece = long / n;
        let seconds = 0, h = this.ground.baseHeight(ax, az);
        for (let i = 1; i <= n; i++) {
            const next = this.ground.baseHeight(ax + (bx - ax) * i / n, az + (bz - az) * i / n), drop = h - next;
            seconds += drop < 0.03 * piece ? piece / 1.4 + Math.max(0, -drop) * 5 : piece / 2.5;
            // (cliffs: find another way)
            if (Math.abs(drop) > piece * 1.1) seconds += 90;
            h = next;
        }
        return seconds;
    }

    // Is this lift (or train) no use now?
    private penalty(link: Link): number {
        if (link.kind === 'lift') {
            const line = this.lifts.all[link.index];
            return (this.lifts.openNow(line) ? 0 : CLOSED_COST) + (inItaly(line.bx, line.bz) && !hasInternational() ? PASS_COST : 0);
        }
        if (link.kind === 'train') {
            const ride = this.rides[link.index];
            const [x, z] = ride.points[0];
            return (isOpen(railwayHours(ride.kind)) ? 0 : CLOSED_COST) + (ride.kind === 'funicular' && inItaly(x, z) && !hasInternational() ? PASS_COST : 0);
        }
        return 0;
    }

    // The best spots to start from (or end at) near a place: on each piste
    // the one that's easiest to get to, and the lift stations
    private around(x: number, z: number, leaving: boolean): { node: number; seconds: number }[] {
        const h = this.ground.baseHeight(x, z);
        const best = new Map<number, { node: number; rough: number }>();
        for (let n = 0; n < this.x.length; n++) {
            const d = Math.hypot(this.x[n] - x, this.z[n] - z);
            if (d > 4000) continue;
            const rough = d + 4 * Math.max(0, leaving ? this.h[n] - h : h - this.h[n]);
            const key = this.shape[n] < 0 ? -1 - n : this.shape[n], was = best.get(key);
            if (!was || rough < was.rough) best.set(key, { node: n, rough });
        }
        return [...best.values()].sort((a, b) => a.rough - b.rough).slice(0, 40).map(({ node }) => ({
            node, seconds: leaving ? this.across(x, z, this.x[node], this.z[node]) : this.across(this.x[node], this.z[node], x, z)
        }));
    }

    find(fromX: number, fromZ: number, toX: number, toZ: number): Route {
        const count = this.x.length;
        const cost = new Float64Array(count).fill(Infinity);
        const came = new Int32Array(count).fill(-1);            // the spot before
        const by: (Link | null)[] = new Array(count).fill(null);
        const done = new Uint8Array(count);
        // (a heap: the spot reached soonest always on top)
        const heap: [number, number][] = [];
        const push = (n: number, c: number) => {
            cost[n] = c;
            heap.push([c, n]);
            for (let i = heap.length - 1; i > 0;) {
                const up = (i - 1) >> 1;
                if (heap[up][0] <= heap[i][0]) break;
                [heap[up], heap[i]] = [heap[i], heap[up]];
                i = up;
            }
        };
        const pop = (): [number, number] => {
            const top = heap[0], last = heap.pop()!;
            if (heap.length) {
                heap[0] = last;
                for (let i = 0; ;) {
                    let m = i;
                    for (const c of [i * 2 + 1, i * 2 + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
                    if (m === i) break;
                    [heap[m], heap[i]] = [heap[i], heap[m]];
                    i = m;
                }
            }
            return top;
        };
        for (const { node, seconds } of this.around(fromX, fromZ, true)) push(node, seconds);
        const goals = new Map(this.around(toX, toZ, false).map(g => [g.node, g.seconds]));
        // straight there, without any piste or lift
        let best = this.across(fromX, fromZ, toX, toZ), goal = -1;
        while (heap.length) {
            const [c, n] = pop();
            if (c >= best) break;
            if (done[n]) continue;
            done[n] = 1;
            const end = goals.get(n);
            if (end !== undefined && c + end < best) { best = c + end; goal = n; }
            for (const link of this.links[n]) {
                const next = c + link.seconds + this.penalty(link);
                if (next >= cost[link.to]) continue;
                came[link.to] = n;
                by[link.to] = link;
                push(link.to, next);
            }
        }
        const chain: number[] = [];
        for (let n = goal; n >= 0; n = came[n]) chain.push(n);
        chain.reverse();
        return { legs: this.legsOf(chain, by, [fromX, fromZ], [toX, toZ]) };
    }

    // The way in legs: one for each piste, lift and train
    private legsOf(chain: number[], by: (Link | null)[], from: Point, to: Point): Leg[] {
        const legs: Leg[] = [];
        const leg = (kind: Leg['kind'], name: string, points: Point[], more: Partial<Leg> = {}) => {
            legs.push({ kind, name, points, difficulty: null, line: null, to: '', length: 0, climb: 0, seconds: 0, ...more });
        };
        const at = (n: number): Point => [this.x[n], this.z[n]];
        const last = () => legs[legs.length - 1];
        const unnamed = new Set<string>();
        leg('off', '', chain.length ? [from, at(chain[0])] : [from, to]);
        for (let i = 1; i < chain.length; i++) {
            const a = chain[i - 1], b = chain[i], link = by[b]!;
            if (link.kind === 'lift') {
                const line = this.lifts.all[link.index];
                const bottom = line.at(line.loadAt, line.gauge / 2), top = line.at(line.length, line.gauge / 2);
                leg('lift', line.name, [at(a), [bottom.x, bottom.z], [top.x, top.z], at(b)], { line });
            } else if (link.kind === 'train') {
                const ride = this.rides[link.index];
                leg('train', ride.name, ride.points, { to: ride.to, seconds: ride.seconds });
            } else if (link.kind === 'piste') {
                const { info, piste } = this.ground.shapes[link.index], name = plainName(info.name);
                if (last().kind !== 'piste' || last().name !== name) leg('piste', name, [at(a)], { difficulty: info.difficulty });
                if (!piste.name && !piste.ref) unnamed.add(name);
                last().points.push(at(b));
            } else {
                // (across to the next piste or lift: still part of this leg,
                // or a short walk from a station)
                if (last().kind === 'lift' || last().kind === 'train') leg('off', '', [at(a)]);
                last().points.push(at(b));
            }
        }
        if (chain.length) {
            const end = at(chain[chain.length - 1]);
            if (Math.hypot(end[0] - to[0], end[1] - to[1]) > 60) leg('off', '', [end, to]);
            else last().points.push(to);
        }
        // little bits (a crossing, a few metres of another piste) are part
        // of the leg next to them
        const walked = (l: Leg) => l.kind === 'piste' || l.kind === 'off';
        const long = (l: Leg) => l.points.reduce((sum, p, i) => i ? sum + Math.hypot(p[0] - l.points[i - 1][0], p[1] - l.points[i - 1][1]) : 0, 0);
        for (let i = 0; i < legs.length; i++) {
            const l = legs[i], next = legs[i + 1], before = legs[i - 1];
            if (!walked(l) || long(l) > (l.kind === 'off' ? 90 : 60)) continue;
            if (next?.kind === 'piste') { next.points.unshift(...l.points); legs.splice(i--, 1); }
            else if (before?.kind === 'piste') { before.points.push(...l.points); legs.splice(i--, 1); }
        }
        // (a short piece without a name between pistes: part of the one you
        // come from, or go to; a short detour off a piste and back onto it:
        // not worth a word)
        for (let i = 0; i < legs.length; i++) {
            const l = legs[i], next = legs[i + 1], before = legs[i - 1];
            if (l.kind !== 'piste' || long(l) > 500) continue;
            const back = before?.kind === 'piste' && next?.kind === 'piste' && before.name === next.name;
            if (!back && !unnamed.has(l.name)) continue;
            if (before?.kind === 'piste') { before.points.push(...l.points); legs.splice(i--, 1); }
            else if (next?.kind === 'piste') { next.points.unshift(...l.points); legs.splice(i--, 1); }
        }
        for (let i = 1; i < legs.length; i++) {
            if (legs[i].kind === 'piste' && legs[i - 1].kind === 'piste' && legs[i].name === legs[i - 1].name) {
                legs[i - 1].points.push(...legs[i].points);
                legs.splice(i--, 1);
            }
        }
        for (const l of legs) {
            const [a, b] = [l.points[0], l.points[l.points.length - 1]];
            l.length = long(l);
            l.climb = this.ground.baseHeight(b[0], b[1]) - this.ground.baseHeight(a[0], a[1]);
            if (l.line) l.seconds = QUEUE_TIME + l.line.length / l.line.speed;
            else if (l.kind === 'train') l.seconds += QUEUE_TIME;
            else if (l.kind === 'off') l.seconds = this.across(a[0], a[1], b[0], b[1]);
            else l.seconds = l.length / 9;
        }
        return legs;
    }
}

// The map writes the same piste as "3", "3.0" and "3 (currently both ways)"
function plainName(name: string): string {
    return name.replace(/\s*\([^)]*\)/g, '').replace(/(\d)\.0+\b/g, '$1').replace(/\s+/g, ' ').trim() || name;
}

function insideArea(points: Point[], x: number, z: number): boolean {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [ax, az] = points[i], [bx, bz] = points[j];
        if (az > z !== bz > z && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
    }
    return inside;
}
