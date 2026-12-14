import type { Way } from './villagePeople.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// FINDING THE WAY THROUGH THE VILLAGE
// The taxi roads as a network: every point where streets meet is a
// crossing, every stretch of street between two crossings is a road
// with a length. To get from A to B a taxi takes the shortest way along
// the roads (Dijkstra's method: spread out from A, always going on from
// the nearest place not yet reached, until everything is reached).
// --------------------------------------------------

const MERGE = 2.5;                  // metres: street points this close are the same crossing
const BACKWARDS = 40;               // metres: the cost of turning a car round

// A place on the roads: on which street, how far along it, and where
export interface RoadSpot { way: number; distance: number; x: number; z: number }

interface Node { x: number; z: number; edges: { to: number; length: number }[]; spot: RoadSpot }

// How far every crossing is from where the search started
export interface Search { cost: Float64Array; previous: Int32Array }

export class RoadGraph {
    readonly nodes: Node[] = [];
    private readonly ways: Way[];
    private readonly nodeOf: number[][] = [];       // for each way, the crossing at each of its points

    constructor(ways: Way[]) {
        this.ways = ways;
        // points that (nearly) coincide become one crossing
        const cells = new Map<string, number[]>();
        const cellOf = (x: number, z: number) => `${Math.floor(x / MERGE)},${Math.floor(z / MERGE)}`;
        ways.forEach((way, w) => {
            const list: number[] = [];
            way.points.forEach(([x, z], i) => {
                let found = -1;
                const cx = Math.floor(x / MERGE), cz = Math.floor(z / MERGE);
                for (let dz = -1; dz <= 1 && found < 0; dz++) {
                    for (let dx = -1; dx <= 1 && found < 0; dx++) {
                        for (const n of cells.get(`${cx + dx},${cz + dz}`) ?? []) {
                            if (Math.hypot(this.nodes[n].x - x, this.nodes[n].z - z) < MERGE) { found = n; break; }
                        }
                    }
                }
                if (found < 0) {
                    found = this.nodes.length;
                    this.nodes.push({ x, z, edges: [], spot: { way: w, distance: way.along[i], x, z } });
                    const key = cellOf(x, z);
                    const cell = cells.get(key);
                    if (cell) cell.push(found); else cells.set(key, [found]);
                }
                list.push(found);
            });
            this.nodeOf.push(list);
            // the roads between them
            for (let i = 1; i < list.length; i++) {
                const a = list[i - 1], b = list[i];
                if (a === b) continue;
                const length = way.along[i] - way.along[i - 1];
                this.nodes[a].edges.push({ to: b, length });
                this.nodes[b].edges.push({ to: a, length });
            }
        });
    }

    // The nearest place on any road (null if none is within `reach` metres)
    nearest(x: number, z: number, reach = Infinity): RoadSpot | null {
        let best: RoadSpot | null = null, bestD = reach;
        this.ways.forEach((way, w) => {
            for (let i = 1; i < way.points.length; i++) {
                const [ax, az] = way.points[i - 1], [bx, bz] = way.points[i];
                const lx = bx - ax, lz = bz - az, l2 = lx * lx + lz * lz || 1;
                const t = Math.max(0, Math.min(1, ((x - ax) * lx + (z - az) * lz) / l2));
                const px = ax + lx * t, pz = az + lz * t;
                const d = Math.hypot(x - px, z - pz);
                if (d < bestD) {
                    bestD = d;
                    best = { way: w, distance: way.along[i - 1] + (way.along[i] - way.along[i - 1]) * t, x: px, z: pz };
                }
            }
        });
        return best;
    }

    // The place `distance` metres along a street
    spotAt(way: number, distance: number): RoadSpot {
        const w = this.ways[way];
        let i = 1;
        while (i < w.along.length - 1 && w.along[i] < distance) i++;
        const t = Math.max(0, Math.min(1, (distance - w.along[i - 1]) / (w.along[i] - w.along[i - 1] || 1)));
        const [ax, az] = w.points[i - 1], [bx, bz] = w.points[i];
        return { way, distance, x: ax + (bx - ax) * t, z: az + (bz - az) * t };
    }

    // Where a place is along its street: on the piece between points i-1 and i
    private piece(spot: { way: number; distance: number }) {
        const way = this.ways[spot.way];
        let i = 1;
        while (i < way.along.length - 1 && way.along[i] < spot.distance) i++;
        return {
            before: this.nodeOf[spot.way][i - 1], toBefore: Math.max(0, spot.distance - way.along[i - 1]),
            after: this.nodeOf[spot.way][i], toAfter: Math.max(0, way.along[i] - spot.distance)
        };
    }

    // How far every crossing is from a place. `forward` (a car going one
    // way along its street): turning round costs extra
    search(from: { way: number; distance: number }, forward?: boolean): Search {
        const count = this.nodes.length;
        const cost = new Float64Array(count).fill(Infinity);
        const previous = new Int32Array(count).fill(-1);
        const done = new Uint8Array(count);
        const p = this.piece(from);
        const heap: [number, number][] = [];
        const push = (node: number, c: number, from: number) => {
            if (c >= cost[node]) return;
            cost[node] = c;
            previous[node] = from;
            heap.push([c, node]);
            // (a heap: the nearest one always on top)
            let i = heap.length - 1;
            while (i > 0) {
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
                let i = 0;
                for (;;) {
                    const l = i * 2 + 1, r = l + 1;
                    let m = i;
                    if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
                    if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
                    if (m === i) break;
                    [heap[m], heap[i]] = [heap[i], heap[m]];
                    i = m;
                }
            }
            return top;
        };
        push(p.before, p.toBefore + (forward === true ? BACKWARDS : 0), -1);
        push(p.after, p.toAfter + (forward === false ? BACKWARDS : 0), -1);
        while (heap.length) {
            const [c, node] = pop();
            if (done[node]) continue;
            done[node] = 1;
            for (const edge of this.nodes[node].edges) push(edge.to, c + edge.length, node);
        }
        return { cost, previous };
    }

    // How far a place is, by road, from where a search started
    costTo(search: Search, spot: { way: number; distance: number }): number {
        const p = this.piece(spot);
        return Math.min(search.cost[p.before] + p.toBefore, search.cost[p.after] + p.toAfter);
    }

    // The way from one place to another, as a line of points along the
    // roads (a Way of its own, that a vehicle can follow)
    route(from: RoadSpot, to: RoadSpot, forward?: boolean): Way | null {
        const points: Point[] = [[from.x, from.z]];
        const fromWay = this.ways[from.way];
        const direct = from.way === to.way ? Math.abs(to.distance - from.distance) : Infinity;
        const search = this.search(from, forward);
        const p = this.piece(to);
        const viaBefore = search.cost[p.before] + p.toBefore, viaAfter = search.cost[p.after] + p.toAfter;
        if (direct <= Math.min(viaBefore, viaAfter)) {
            // along the same street
            const step = to.distance > from.distance ? 1 : -1;
            const way = fromWay;
            for (let i = 0; i < way.along.length; i++) {
                const k = step > 0 ? i : way.along.length - 1 - i;
                const d = way.along[k];
                if ((d - from.distance) * step > 0 && (to.distance - d) * step > 0) points.push(way.points[k]);
            }
        } else {
            if (!Number.isFinite(Math.min(viaBefore, viaAfter))) return null;
            // back from the end to the start, then turned round
            const chain: number[] = [];
            for (let node = viaBefore <= viaAfter ? p.before : p.after; node >= 0; node = search.previous[node]) chain.push(node);
            chain.reverse();
            for (const node of chain) points.push([this.nodes[node].x, this.nodes[node].z]);
        }
        points.push([to.x, to.z]);
        // (no points on top of each other: a car needs a direction)
        const clean: Point[] = [points[0]];
        for (const point of points.slice(1)) {
            const last = clean[clean.length - 1];
            if (Math.hypot(point[0] - last[0], point[1] - last[1]) > 0.3) clean.push(point);
        }
        if (clean.length < 2) clean.push([to.x + 0.31, to.z]);
        const along = [0];
        for (let i = 1; i < clean.length; i++) along.push(along[i - 1] + Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1]));
        return { points: clean, along, length: along[along.length - 1], width: 4.5, busy: 0 };
    }
}
