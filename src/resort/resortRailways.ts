import { inItaly } from './border.ts';
import { railwayHours, isOpen, closedHint } from './liftHours.ts';
import { buyInternational, hasInternational, INTERNATIONAL_PRICE } from '../liftPass';
import { formatChf } from '../career';
import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { liftMaterial, makeMaterial } from '../materials';
import { canvasTexture } from '../liftTextures';
import { addObstacle, findTreeCollision } from '../world/obstacles';
import { addDeck } from '../world/decks';
import { player } from '../player';
import { stowSkis } from '../skier';
import { showHint, showTrick, setFade, setRideControls } from '../hud';
import { snapCamera } from '../camera';
import type { PlayerInput } from '../input';
import type { ResortGround } from './resortGround.ts';
import type { Lift, Point, RailStop } from './types.ts';

// --------------------------------------------------
// THE MOUNTAIN RAILWAYS
//
// Two kinds, both from the real map data:
//   - rack railways (like the Gornergrat railway: Zermatt up to
//     Gornergrat, stopping at Findelbach, Riffelalp, Riffelberg and
//     Rotenboden): a red-and-white two-car train on a metre-gauge track
//     with a rack rail in the middle and overhead wires. Stand on a
//     platform and press E: the train takes you up (or down, from the
//     top), stopping at each station. E gets you off at a station
//     (or skips ahead to the next one), W speeds the ride up.
//   - funiculars (like the Sunnegga funicular, which runs in a tunnel
//     inside the mountain): a station building at each end. Press E at
//     the entrance and you come out at the other end.
//
// The map has the railway as many separate pieces (double track at the
// stations, sidings, the depot); the line is found by joining them all
// up and taking the shortest way from the lowest stop to the highest.
// --------------------------------------------------

const STEP = 4;                     // metres between the track's points
const TRACK_HEIGHT = 0.3;           // rail tops above the snow
const BRIDGE_ABOVE = 5;             // track bed this high over the ground: a bridge
const SKI_UNDER = 3;                // ...and this high: you can ski under it
const CROSSING_LONGEST = 3;         // a piste over at most this many samples (12 m): a level crossing
const UNDERPASS_LONGEST = 25;       // ...up to this many (100 m): the track bridges over the piste
const UNDERPASS_HEIGHT = 6.8;       // rails this high over the piste (5.5 m to ski under)
const RAMP = 11;                    // samples (44 m) to climb up to an underpass bridge
const STOP_CLEAR = 15;              // samples (60 m): near a station skiers cross the track
const GAUGE = 1;                    // metre gauge
const CELL = 400;                   // track drawn in squares of this size

const CAR_LENGTH = 15;
const CAR_GAP = 0.9;
const CARS = 2;
const CAR_WIDTH = 2.65;
const FLOOR = 1.15;                 // the floor inside, above the rails
const RIDER = new pc.Vec3(-0.65, FLOOR, -2.5);   // your seat (local -x = right side)

const TRAIN_SPEED = 8;              // m/s (the real one: about 5)
const FAST_FORWARD = 8;             // holding W
const BRAKING = 0.7;                // m/s² slowing for a station
const DEPART_WAIT = 4;              // seconds after you get on
const STATION_WAIT = 7;             // seconds at each station on the way
const SERVICE_WAIT = 30;            // the other train waits this long at each end
const VISIBLE = 2500;               // trains this far from the camera are not drawn
const STOP_REACH = 45;              // a stop this close to the track is on the line
const BOARD_REACH = 22;             // how close to a platform to get on
const STATION_GROUND = 18;          // metres round a station that are bare ground, not snow
const FUNICULAR_REACH = 16;         // ...to a funicular station's door
const FADE_OUT = 0.45, BLACK = 0.5, FADE_IN = 0.6;
const TUNNEL_BLACK = 2.2;           // the funicular ride, in the dark

const RED: RGB = [178, 26, 32];
const CREAM: RGB = [236, 232, 222];
const DARK: RGB = [44, 46, 50];
const STEEL: RGB = [150, 152, 156];
const RAIL: RGB = [112, 104, 98];
const SLEEPER: RGB = [86, 80, 74];
const BALLAST: RGB = [118, 112, 104];
const CONCRETE: RGB = [170, 168, 162];
const EMBANKMENT: RGB = [104, 98, 90];
const CROSSING: RGB = [58, 58, 60];
const GIRDER: RGB = [92, 98, 104];
const ROOF: RGB = [70, 72, 76];
const SEAT: RGB = [40, 46, 58];
const WOOD: RGB = [118, 80, 52];

// ---------- THE TRACK ----------

class Track {
    readonly xs: Float32Array;
    readonly ys: Float32Array;
    readonly zs: Float32Array;
    readonly length: number;
    readonly snow: Float32Array;            // the ground under the middle of the track
    bridge = new Uint8Array(0);             // per sample: on a bridge
    crossing = new Uint8Array(0);           // per sample: skiers can cross the track here
    boards = new Uint8Array(0);             // per sample: a level crossing's boards
    opening = new Uint8Array(0);            // per sample: a piste passes under the bridge here (no piers)

    constructor(points: Point[], ground: ResortGround) {
        // points every STEP metres along the line
        const along = [0];
        for (let i = 1; i < points.length; i++) {
            along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
        }
        const total = along[along.length - 1];
        const count = Math.max(2, Math.floor(total / STEP) + 1);
        this.length = (count - 1) * STEP;
        this.xs = new Float32Array(count);
        this.zs = new Float32Array(count);
        let piece = 1;
        for (let i = 0; i < count; i++) {
            const d = i * STEP;
            while (piece < points.length - 1 && along[piece] < d) piece++;
            const t = (d - along[piece - 1]) / ((along[piece] - along[piece - 1]) || 1);
            this.xs[i] = points[piece - 1][0] + (points[piece][0] - points[piece - 1][0]) * t;
            this.zs[i] = points[piece - 1][1] + (points[piece][1] - points[piece - 1][1]) * t;
        }
        // the height: the ground evened out (a railway can't follow every
        // bump), but never under the snow
        const snow = this.snow = new Float32Array(count);
        for (let i = 0; i < count; i++) snow[i] = ground.surfaceHeight(this.xs[i], this.zs[i]);
        const even = (values: Float32Array, reach: number) => {
            const out = new Float32Array(values.length);
            for (let i = 0; i < values.length; i++) {
                let sum = 0, n = 0;
                for (let k = Math.max(0, i - reach); k <= Math.min(values.length - 1, i + reach); k++) { sum += values[k]; n++; }
                out[i] = sum / n;
            }
            return out;
        };
        let ys = even(snow, 6);
        for (let i = 0; i < count; i++) ys[i] = Math.max(ys[i], snow[i]);
        ys = even(ys, 2);
        for (let i = 0; i < count; i++) ys[i] = Math.max(ys[i], snow[i]) + TRACK_HEIGHT;
        this.ys = ys;
    }

    // Where pistes meet the track, and where it needs bridges. A piste
    // crosses where its centre line crosses the track; there:
    //   - away from the stations: the track climbs on ramps and bridges
    //     over the piste, so you ski under it (an underpass)
    //   - by a station (no room to climb): a level crossing, rubber boards
    //     level with the rails
    // A piste only running alongside the track, or clipping it, doesn't
    // cross: the track stays solid there (go round to a crossing).
    // High over a dip: a bridge too.
    // `stops`: where the stations are (metres along)
    survey(ground: ResortGround, stops: number[]) {
        const count = this.xs.length;
        this.bridge = new Uint8Array(count);
        this.crossing = new Uint8Array(count);
        this.boards = new Uint8Array(count);
        this.opening = new Uint8Array(count);
        const onPiste = (i: number) => !!ground.pisteHit(this.xs[i], this.zs[i]);
        // stretches on pistes (joined across short gaps)
        const runs: [number, number][] = [];
        for (let i = 0; i < count;) {
            if (!onPiste(i)) { i++; continue; }
            let end = i;
            while (end + 1 < count && onPiste(end + 1)) end++;
            const last = runs[runs.length - 1];
            if (last && i - last[1] <= 6) last[1] = end; else runs.push([i, end]);
            i = end + 1;
        }
        // where the pistes' centre lines cross the track: sample (with a
        // fraction) and how many samples the piste covers each side
        const centreCrossings = this.centreCrossings(ground);
        const spans: { a: number; z: number }[] = [];
        for (const [a, z] of runs) {
            const length = z - a + 1;
            if (length <= CROSSING_LONGEST) {
                spans.push({ a: Math.max(0, a - 1), z: Math.min(count - 1, z + 1) });
                continue;
            }
            const inside = centreCrossings.filter(c => c.at >= a - 3 && c.at <= z + 3);
            if (!inside.length && length <= UNDERPASS_LONGEST) inside.push({ at: (a + z) / 2, reach: length / 2 + 1 });
            for (const c of inside) {
                spans.push({ a: Math.max(0, Math.floor(c.at - c.reach)), z: Math.min(count - 1, Math.ceil(c.at + c.reach)) });
            }
        }
        // (joined where they overlap)
        spans.sort((p, q) => p.a - q.a);
        const joined: { a: number; z: number }[] = [];
        for (const sp of spans) {
            const last = joined[joined.length - 1];
            if (last && sp.a <= last.z + 1) last.z = Math.max(last.z, sp.z); else joined.push({ ...sp });
        }
        const ys = this.ys as Float32Array;
        const ramp = new Uint8Array(count);         // (climbing to an underpass: an embankment, not stilts)
        for (const { a, z } of joined) {
            const length = z - a + 1;
            const nearStop = stops.some(at => at / STEP > a - RAMP - STOP_CLEAR && at / STEP < z + RAMP + STOP_CLEAR);
            const room = a - RAMP >= 0 && z + RAMP < count;
            if (length <= CROSSING_LONGEST + 2 || nearStop || !room) {
                // a level crossing
                for (let k = a; k <= z; k++) this.crossing[k] = this.boards[k] = 1;
                continue;
            }
            // up over the piste on ramps (smoothly: no kinks for the train)
            for (let k = a - RAMP; k <= z + RAMP; k++) {
                ramp[k] = 1;
                const d = k < a ? a - k : k > z ? k - z : 0;
                const t = 1 - d / RAMP;
                const rise = UNDERPASS_HEIGHT * t * t * (3 - 2 * t);
                ys[k] = Math.max(ys[k], this.snow[k] + TRACK_HEIGHT + rise);
            }
            for (let k = a; k <= z; k++) this.opening[k] = 1;
        }
        // (even out the joins, never under the snow)
        const evened = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            let sum = 0, n = 0;
            for (let k = Math.max(0, i - 2); k <= Math.min(count - 1, i + 2); k++) { sum += ys[k]; n++; }
            evened[i] = Math.max(sum / n, this.snow[i] + TRACK_HEIGHT);
        }
        ys.set(evened);
        for (let i = 0; i < count; i++) {
            // an underpass: a short bridge just over the piste, on solid
            // walls; the ramps up to it are embankments
            const over = this.opening[i] || (i > 0 && this.opening[i - 1]) || (i < count - 1 && this.opening[i + 1]);
            if (over || (!ramp[i] && this.ys[i] - TRACK_HEIGHT - this.snow[i] > BRIDGE_ABOVE)) {
                // (and one more each side, so it starts on solid ground)
                const from = over ? i : Math.max(0, i - 1), to = over ? i : Math.min(count - 1, i + 1);
                for (let k = from; k <= to; k++) this.bridge[k] = 1;
            }
        }
    }

    // The pistes' centre lines crossing the track: at which sample, and the
    // piste's half-width there in samples (wider if it crosses at a slant)
    private centreCrossings(ground: ResortGround): { at: number; reach: number }[] {
        const count = this.xs.length;
        const out: { at: number; reach: number }[] = [];
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let i = 0; i < count; i++) {
            minX = Math.min(minX, this.xs[i]); maxX = Math.max(maxX, this.xs[i]);
            minZ = Math.min(minZ, this.zs[i]); maxZ = Math.max(maxZ, this.zs[i]);
        }
        for (const shape of ground.shapes) {
            if (shape.piste.area) continue;
            const p = shape.points;
            for (let k = 1; k < p.length; k++) {
                const [ax, az] = p[k - 1], [bx, bz] = p[k];
                if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX || Math.max(az, bz) < minZ || Math.min(az, bz) > maxZ) continue;
                for (let i = 1; i < count; i++) {
                    const cx = this.xs[i - 1], cz = this.zs[i - 1], dx = this.xs[i], dz = this.zs[i];
                    // two segments crossing: solve a + (b - a) s = c + (d - c) t
                    const ex = bx - ax, ez = bz - az, fx = dx - cx, fz = dz - cz;
                    const den = ex * fz - ez * fx;
                    if (Math.abs(den) < 1e-6) continue;
                    const s = ((cx - ax) * fz - (cz - az) * fx) / den;
                    const t = ((cx - ax) * ez - (cz - az) * ex) / den;
                    if (s < 0 || s > 1 || t < 0 || t > 1) continue;
                    const slant = Math.abs(den) / (Math.hypot(ex, ez) * Math.hypot(fx, fz));       // sin of the angle
                    const half = shape.halves[k] ?? shape.half;
                    const reach = Math.min(3.5, (half + 2) / Math.max(slant, 0.6) / STEP);    // (at most ~30 m clear under the bridge)
                    out.push({ at: i - 1 + t, reach: Math.max(2, reach) });
                }
            }
        }
        return out;
    }

    // You can't ski over the track (except at the crossings), but you can
    // ski under its bridges
    addObstacles() {
        const count = this.xs.length;
        for (let i = 0; i < count; i++) {
            // (under a bridge, high enough: you ski under it; an embankment is solid)
            const high = !!this.bridge[i] && this.ys[i] - TRACK_HEIGHT - this.snow[i] > SKI_UNDER;
            for (const half of [0, 0.5]) {
                if (half && i === count - 1) continue;
                if (this.crossing[i] || (half && this.crossing[i + 1])) continue;
                if (high) continue;
                const x = this.xs[i] + (half ? (this.xs[i + 1] - this.xs[i]) * half : 0);
                const z = this.zs[i] + (half ? (this.zs[i + 1] - this.zs[i]) * half : 0);
                const f = this.frame(i);
                addObstacle(x, z, 1.5, 'THE RAILWAY', [f.dx, f.dz]);
            }
        }
    }

    at(s: number, out: pc.Vec3): pc.Vec3 {
        const f = Math.max(0, Math.min(this.xs.length - 1.0001, s / STEP));
        const i = Math.floor(f), t = f - i;
        return out.set(
            this.xs[i] + (this.xs[i + 1] - this.xs[i]) * t,
            this.ys[i] + (this.ys[i + 1] - this.ys[i]) * t,
            this.zs[i] + (this.zs[i + 1] - this.zs[i]) * t
        );
    }

    // Unit vectors at sample i: along the track and to its left
    frame(i: number): { dx: number; dz: number; lx: number; lz: number } {
        const a = Math.max(0, i - 1), b = Math.min(this.xs.length - 1, i + 1);
        let dx = this.xs[b] - this.xs[a], dz = this.zs[b] - this.zs[a];
        const l = Math.hypot(dx, dz) || 1;
        dx /= l; dz /= l;
        return { dx, dz, lx: dz, lz: -dx };
    }

    // How far along the track the point nearest to (x, z) is, and how far away
    nearest(x: number, z: number): { s: number; distance: number } {
        let best = Infinity, at = 0;
        for (let i = 0; i < this.xs.length; i++) {
            const d = (this.xs[i] - x) ** 2 + (this.zs[i] - z) ** 2;
            if (d < best) { best = d; at = i; }
        }
        return { s: at * STEP, distance: Math.sqrt(best) };
    }
}

interface Stop {
    name: string;
    at: number;             // metres along the track (rack railways)
    side: number;           // the platform's side: +1 left, -1 right of the track
    heading: number;        // (funiculars) the way the station faces, up the line from it
    building: boolean;      // (funiculars) its own building, or a door in a lift's station
    x: number; z: number;   // where you stand to get on
    // (rack railways) the platform you walk up onto to get on, and where
    // you step off the train onto it
    platform?: { tag: string; x: number; y: number; z: number; heading: number };
}

interface Railway {
    name: string;
    kind: 'rack' | 'funicular';
    track: Track | null;    // (none for a funicular in a tunnel)
    stops: Stop[];          // in order up the line
}

// One ride somebody can take: from the first point to the last
export interface TrainRide { name: string; kind: 'rack' | 'funicular'; to: string; points: Point[]; seconds: number }
const RAIL_PACE = 6;                // m/s, about, with the stops on the way

// ---------- FINDING THE LINES IN THE MAP DATA ----------

// The rack railways: every railway piece joined into one network; for
// each part of it with at least two stops, the shortest way from its
// lowest stop to its highest
function findRackLines(lifts: Lift[], railStops: RailStop[], ground: ResortGround): { points: Point[]; bottom: RailStop; top: RailStop }[] {
    const xs: number[] = [], zs: number[] = [];
    const links: number[][] = [];
    const grid = new Map<string, number[]>();
    const JOIN = 10;
    const key = (x: number, z: number) => `${Math.floor(x / JOIN)},${Math.floor(z / JOIN)}`;
    for (const lift of lifts) {
        if (lift.type !== 'railway' || lift.underground) continue;
        let previous = -1;
        for (const [x, z] of lift.points) {
            const id = xs.length;
            xs.push(x); zs.push(z); links.push([]);
            if (previous >= 0) { links[previous].push(id); links[id].push(previous); }
            previous = id;
            const k = key(x, z);
            const list = grid.get(k);
            if (list) list.push(id); else grid.set(k, [id]);
        }
    }
    // pieces that meet (the same point, or nearly) are joined
    for (let id = 0; id < xs.length; id++) {
        const cx = Math.floor(xs[id] / JOIN), cz = Math.floor(zs[id] / JOIN);
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            for (const other of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
                if (other <= id || links[id].includes(other)) continue;
                if (Math.hypot(xs[other] - xs[id], zs[other] - zs[id]) < 6) { links[id].push(other); links[other].push(id); }
            }
        }
    }
    // which connected part each point is in
    const part = new Int32Array(xs.length).fill(-1);
    let parts = 0;
    for (let start = 0; start < xs.length; start++) {
        if (part[start] >= 0) continue;
        const queue = [start];
        part[start] = parts;
        while (queue.length) {
            const id = queue.pop()!;
            for (const next of links[id]) if (part[next] < 0) { part[next] = parts; queue.push(next); }
        }
        parts++;
    }
    const nearestPoint = (x: number, z: number) => {
        let best = -1, bestD = 60;
        for (let id = 0; id < xs.length; id++) {
            const d = Math.hypot(xs[id] - x, zs[id] - z);
            if (d < bestD) { bestD = d; best = id; }
        }
        return best;
    };
    const lines: { points: Point[]; bottom: RailStop; top: RailStop }[] = [];
    for (let p = 0; p < parts; p++) {
        const stops = railStops
            .map(stop => ({ stop, id: nearestPoint(stop.point[0], stop.point[1]) }))
            .filter(s => s.id >= 0 && part[s.id] === p)
            .sort((a, b) => ground.baseHeight(a.stop.point[0], a.stop.point[1]) - ground.baseHeight(b.stop.point[0], b.stop.point[1]));
        if (stops.length < 2) continue;
        const bottom = stops[0], top = stops[stops.length - 1];
        const path = shortestPath(xs, zs, links, bottom.id, top.id);
        if (path.length < 2) continue;
        lines.push({ points: path.map(id => [xs[id], zs[id]] as Point), bottom: bottom.stop, top: top.stop });
    }
    return lines;
}

// Dijkstra's shortest path (the network is small: a simple list will do)
function shortestPath(xs: number[], zs: number[], links: number[][], from: number, to: number): number[] {
    const distance = new Float64Array(xs.length).fill(Infinity);
    const previous = new Int32Array(xs.length).fill(-1);
    const done = new Uint8Array(xs.length);
    const open = new Set<number>([from]);
    distance[from] = 0;
    while (open.size) {
        let id = -1, best = Infinity;
        for (const o of open) if (distance[o] < best) { best = distance[o]; id = o; }
        open.delete(id);
        if (id === to) break;
        done[id] = 1;
        for (const next of links[id]) {
            if (done[next]) continue;
            const d = best + Math.hypot(xs[next] - xs[id], zs[next] - zs[id]);
            if (d < distance[next]) { distance[next] = d; previous[next] = id; open.add(next); }
        }
    }
    if (previous[to] < 0 && from !== to) return [];
    const path = [to];
    while (path[path.length - 1] !== from) path.push(previous[path[path.length - 1]]);
    return path.reverse();
}

// The funiculars: one line each (the map often has both of its tracks)
function findFuniculars(lifts: Lift[]): Lift[] {
    const found: Lift[] = [];
    for (const lift of lifts) {
        if (lift.type !== 'funicular' || lift.points.length < 2) continue;
        const a = lift.points[0], b = lift.points[lift.points.length - 1];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 300) continue;      // (a little lift between two hotels)
        const same = found.some(f => {
            const c = f.points[0], d = f.points[f.points.length - 1];
            const near = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 80;
            return (near(a, c) && near(b, d)) || (near(a, d) && near(b, c));
        });
        if (!same) found.push(lift);
    }
    return found;
}

// ---------- BUILDING ----------

function placed(b: MeshBuilder, x: number, y: number, z: number, heading: number, build: () => void) {
    b.transform = new pc.Mat4().setTRS(new pc.Vec3(x, y, z), new pc.Quat().setFromEulerAngles(0, heading, 0), pc.Vec3.ONE);
    build();
    b.transform = null;
}

// The track over samples [from, to]: ballast, sleepers, two rails and
// the rack rail between them, and the overhead wire on its masts
function buildTrack(b: MeshBuilder, track: Track, from: number, to: number, ground: ResortGround) {
    const rows = to - from;
    if (rows < 1) return;
    const side = (i: number, out: number, up: number): Vec3Tuple => {
        const f = track.frame(i);
        return [track.xs[i] + f.lx * out, track.ys[i] + up, track.zs[i] + f.lz * out];
    };
    // runs of samples that are (or aren't) on a bridge
    const runs = (onBridge: boolean, each: (a: number, b: number) => void) => {
        for (let i = from; i <= to;) {
            if (!!track.bridge[i] !== onBridge) { i++; continue; }
            let end = i;
            while (end + 1 <= to && !!track.bridge[end + 1] === onBridge) end++;
            each(i, end);
            i = end + 1;
        }
    };
    // the embankment: stone banks from the track bed down to the ground on
    // both sides (so it never floats over a dip or a side slope)
    runs(false, (a, z) => {
        const first = Math.max(from, a - 1), last = Math.min(to, z + 1);
        if (last <= first) return;
        for (const way of [-1, 1]) {
            // (in bands across: dark stones by the track, then snow lying
            // on the bank, unevenly, with stones showing through)
            const BANDS = 4;
            const patch = (i: number) => {
                const v = Math.sin(i * 1.7 + way * 3.1) * 0.5 + Math.sin(i * 0.43 + way) * 0.5;
                return v * 0.5 + 0.5;
            };
            b.addSurface(last - first, BANDS, (r, c) => {
                const i = first + r;
                const edge = side(i, way * 1.7, -TRACK_HEIGHT + 0.12);
                if (!c) return edge;
                const f = track.frame(i);
                // (wider the higher it is: a bank slopes at about 35°)
                const groundAtEdge = ground.surfaceHeight(edge[0], edge[2]);
                const drop = Math.max(0, edge[1] - groundAtEdge);
                const out = 1.7 + 0.3 + Math.min(drop, BRIDGE_ABOVE + 1) * 1.4;
                const x = track.xs[i] + f.lx * way * out, z = track.zs[i] + f.lz * way * out;
                const bottom: Vec3Tuple = [x, Math.min(ground.surfaceHeight(x, z), edge[1]) - 0.25, z];
                const t = c / BANDS;
                // (a little rounded: a bank of stones and snow, not a flat board)
                const swell = Math.sin(t * Math.PI) * 0.18;
                return [edge[0] + (bottom[0] - edge[0]) * t, edge[1] + (bottom[1] - edge[1]) * t + swell, edge[2] + (bottom[2] - edge[2]) * t];
            }, {
                color: (r, c) => {
                    const snow = Math.min(1, Math.max(0, (c - 0.6 + patch(first + r) * 1.2) / 1.6));
                    const k = 0.85 + 0.3 * patch(first + r + 7);
                    const stone: RGB = [EMBANKMENT[0] * k, EMBANKMENT[1] * k, EMBANKMENT[2] * k];
                    return [stone[0] + (238 - stone[0]) * snow, stone[1] + (241 - stone[1]) * snow, stone[2] + (246 - stone[2]) * snow];
                },
                facing: [0, 1, 0]
            });
        }
    });
    // the embankment's ends (where the line ends, or meets a bridge):
    // closed with a solid face of stone down to the ground, so it's a
    // whole bank, not two slopes with nothing between them
    const count = track.xs.length;
    const bankFoot = (i: number, way: number): Vec3Tuple => {
        const edge = side(i, way * 1.7, -TRACK_HEIGHT + 0.12);
        const f = track.frame(i);
        const drop = Math.max(0, edge[1] - ground.surfaceHeight(edge[0], edge[2]));
        const out = 2 + Math.min(drop, BRIDGE_ABOVE + 1) * 1.4;
        const x = track.xs[i] + f.lx * way * out, z = track.zs[i] + f.lz * way * out;
        return [x, Math.min(ground.surfaceHeight(x, z), edge[1]) - 0.25, z];
    };
    const endFace = (i: number, forwards: boolean) => {
        const f = track.frame(i);
        const middleTop = side(i, 0, -TRACK_HEIGHT + 0.12);
        const middleFoot: Vec3Tuple = [middleTop[0], ground.surfaceHeight(middleTop[0], middleTop[2]) - 0.4, middleTop[2]];
        const tops = [side(i, 1.7, -TRACK_HEIGHT + 0.12), middleTop, side(i, -1.7, -TRACK_HEIGHT + 0.12)];
        const feet = [bankFoot(i, 1), middleFoot, bankFoot(i, -1)];
        b.addSurface(1, 2, (r, c) => r ? tops[c] : feet[c], {
            color: (r) => r ? EMBANKMENT : [EMBANKMENT[0] * 0.85, EMBANKMENT[1] * 0.85, EMBANKMENT[2] * 0.85],
            facing: forwards ? [f.dx, 0, f.dz] : [-f.dx, 0, -f.dz]
        });
    };
    runs(false, (a, z) => {
        if (a === 0 || track.bridge[a - 1]) endFace(Math.max(from, a - (a > 0 ? 1 : 0)), false);
        if (z === count - 1 || track.bridge[z + 1]) endFace(Math.min(to, z + (z < count - 1 ? 1 : 0)), true);
    });
    // the end of the line: a buffer stop (a steel frame with a red and
    // white beam) just before the track ends
    if (to === count - 1 && !track.bridge[count - 1]) {
        const i = count - 1, f = track.frame(i);
        const at = side(i, 0, 0);
        placed(b, at[0] - f.dx * 1.2, at[1], at[2] - f.dz * 1.2, Math.atan2(f.dx, f.dz) * 180 / Math.PI, () => {
            for (const x of [-0.5, 0.5]) {
                b.addBeam([x, 0, 0.2], [x, 1.05, 0], 0.07, DARK, 6);            // the posts, leaning back
                b.addBeam([x, 0, -1.2], [x, 0.95, -0.1], 0.06, DARK, 6);        // the braces
            }
            for (let k = 0; k < 6; k++) {
                b.addRoundedBox([-1.05 + k * 0.42, 0.95, 0.05], [0.42, 0.32, 0.16], 0.1, k % 2 ? [236, 236, 230] : [196, 30, 30]);
            }
        });
        addObstacle(at[0] - f.dx * 1.2, at[2] - f.dz * 1.2, 1.3, 'THE BUFFER STOP');
    }

    // bridges: two steel girders under the track, concrete piers down to
    // the ground every 12 m, and railings
    runs(true, (a, z) => {
        for (const way of [-1, 1]) {
            const girder: Vec3Tuple[] = [], rail: Vec3Tuple[] = [];
            for (let i = a; i <= z; i++) {
                girder.push(side(i, way * 1.1, -TRACK_HEIGHT - 0.55));
                rail.push(side(i, way * 1.75, 0.85));
                b.addBeam(side(i, way * 1.75, -TRACK_HEIGHT), side(i, way * 1.75, 0.85), 0.03, STEEL, 4);
            }
            b.addTube(girder, 0.42, 4, GIRDER);
            b.addTube(rail, 0.035, 4, STEEL);
        }
        // the deck under the ballast
        b.addSurface(z - a, 1, (r, c) => side(a + r, c ? 1.8 : -1.8, -TRACK_HEIGHT - 0.12), { color: () => CONCRETE });
        // over a piste (an underpass): solid concrete walls at both ends,
        // as wide as the track bed, down into the ground
        const underpass = track.opening.subarray(a, z + 1).some(v => v);
        if (underpass) {
            for (const i of [a, z]) {
                const top = side(i, 0, -TRACK_HEIGHT - 0.1);
                const bottom = ground.surfaceHeight(top[0], top[2]) - 1.5;
                const f = track.frame(i);
                placed(b, top[0], top[1], top[2], Math.atan2(f.dx, f.dz) * 180 / Math.PI, () => {
                    b.addRoundedBox([0, (bottom - top[1]) / 2, 0], [4.6, top[1] - bottom, 1.4], 0.04, CONCRETE);
                    b.addRoundedBox([0, -0.75, 0], [4.9, 0.3, 1.6], 0.1, CONCRETE);             // (a cap where the deck sits)
                });
                for (const out of [-1.6, 0, 1.6]) {
                    const p = side(i, out, 0);
                    addObstacle(p[0], p[2], 0.9, 'THE BRIDGE');
                }
            }
        }
        for (let i = a; i <= z; i++) {
            if ((i - a) % 3 !== 0 && i !== z) continue;
            const top = side(i, 0, -TRACK_HEIGHT - 0.9);
            if (track.opening[i] || underpass) continue;          // (the piste passes under: no piers in its way)
            const bottom = ground.surfaceHeight(top[0], top[2]) - 1;
            b.addBeam([top[0], bottom, top[2]], top, 0.75, CONCRETE, 10);
            addObstacle(top[0], top[2], 0.8, 'THE BRIDGE');
        }
    });
    b.addSurface(rows, 1, (r, c) => side(from + r, c ? 1.7 : -1.7, -TRACK_HEIGHT + 0.12), {
        color: () => BALLAST, facing: [0, 1, 0]
    });
    for (let i = from; i <= to; i++) {
        // sleepers every 2 m (two per sample)
        for (const half of [0, 0.5]) {
            if (half && i === to) continue;
            const f = track.frame(i);
            const x = track.xs[i] + f.dx * STEP * half, z = track.zs[i] + f.dz * STEP * half;
            const y = track.ys[i] + (i < to ? (track.ys[i + 1] - track.ys[i]) * half : 0) - 0.16;
            b.addBeam([x + f.lx * 0.95, y, z + f.lz * 0.95], [x - f.lx * 0.95, y, z - f.lz * 0.95], 0.09, SLEEPER, 4);
        }
    }
    for (const out of [GAUGE / 2, -GAUGE / 2]) {
        const path: Vec3Tuple[] = [];
        for (let i = from; i <= to; i++) path.push(side(i, out, -0.04));
        b.addTube(path, 0.045, 4, RAIL);
    }
    const rack: Vec3Tuple[] = [];
    for (let i = from; i <= to; i++) rack.push(side(i, 0, -0.02));
    b.addTube(rack, 0.06, 4, DARK);
    // level crossings: rubber boards level with the rails, where pistes cross
    for (let i = from; i < to;) {
        if (!track.boards[i]) { i++; continue; }
        let end = i;
        while (end + 1 <= to && track.boards[end + 1]) end++;
        if (end > i) b.addSurface(end - i, 1, (r, c) => side(i + r, c ? 1.4 : -1.4, 0.03), { color: () => CROSSING, facing: [0, 1, 0] });
        i = end + 1;
    }
    // overhead wire, on masts every 48 m on the left
    const wire: Vec3Tuple[] = [];
    for (let i = from; i <= to; i++) wire.push(side(i, 0, 5.4));
    b.addTube(wire, 0.012, 3, DARK);
    for (let i = from; i <= to; i++) {
        if (i % 12 !== 0) continue;
        const foot = side(i, 2.6, -0.6), top = side(i, 2.6, 6.2), arm = side(i, -0.3, 5.9);
        b.addBeam(foot, top, 0.11, STEEL, 6);
        b.addBeam([top[0], top[1] - 0.3, top[2]], arm, 0.05, STEEL, 4);
    }
}

// A platform with a shelter and a blue station sign: a solid concrete
// block (walls all round, down into the ground) with stairs at the back
function buildPlatform(b: MeshBuilder, track: Track, stop: Stop, signs: pc.Entity[], ground: ResortGround) {
    const centre = Math.round(stop.at / STEP);
    const from = Math.max(0, centre - 5), to = Math.min(track.xs.length - 1, centre + 5);
    const side = (i: number, out: number, up: number): Vec3Tuple => {
        const f = track.frame(i);
        return [track.xs[i] + f.lx * out * stop.side, track.ys[i] + up, track.zs[i] + f.lz * out * stop.side];
    };
    const TOP = 0.55, FRONT = 2.0, BACK = 5.6;
    // (the walls go down below the ground wherever it's lower)
    const bottom = (i: number, out: number): Vec3Tuple => {
        const p = side(i, out, TOP);
        return [p[0], Math.min(track.ys[i] - 0.6, ground.drawnHeight(p[0], p[2]) - 0.5), p[2]];
    };
    const f = track.frame(centre);
    const outward: Vec3Tuple = [f.lx * stop.side, 0, f.lz * stop.side];
    const ahead: Vec3Tuple = [f.dx, 0, f.dz];
    const back: Vec3Tuple = [-f.dx, 0, -f.dz];
    // top, the front (to the track), the back, and the two ends
    b.addSurface(to - from, 1, (r, c) => side(from + r, c ? BACK : FRONT, TOP), { color: () => CONCRETE, facing: [0, 1, 0] });
    b.addSurface(to - from, 1, (r, c) => c ? side(from + r, FRONT, TOP) : bottom(from + r, FRONT), { color: () => CONCRETE, facing: [-outward[0], 0, -outward[2]] });
    b.addSurface(to - from, 1, (r, c) => c ? side(from + r, BACK, TOP) : bottom(from + r, BACK), { color: () => CONCRETE, facing: outward });
    for (const [i, facing] of [[from, back], [to, ahead]] as [number, Vec3Tuple][]) {
        b.addSurface(1, 1, (r, c) => {
            const out = r ? BACK : FRONT;
            return c ? side(i, out, TOP) : bottom(i, out);
        }, { color: () => CONCRETE, facing });
    }
    // shelter: posts and a roof in the middle
    const heading = Math.atan2(f.dx, f.dz) * 180 / Math.PI;
    const mid = side(centre, 4.4, 0.55);
    placed(b, mid[0], mid[1], mid[2], heading, () => {
        b.addRoundedBox([0, 2.75, 0], [2.8, 0.22, 9], 0.1, ROOF);
        for (const z of [-4, 0, 4]) b.addRoundedBox([0.9 * stop.side, 1.35, z], [0.14, 2.7, 0.14], 0.2, STEEL);
        b.addRoundedBox([0.9 * stop.side, 0.5, 0], [0.5, 0.45, 6], 0.2, WOOD);       // bench
        b.addRoundedBox([1.1 * stop.side, 0.95, 0], [0.08, 0.6, 6], 0.2, WOOD);
    });
    // the sign: on two posts at the platform's end
    const end = side(Math.max(from, centre - 3), 3.2, 0.55);
    placed(b, end[0], end[1], end[2], heading, () => {
        for (const x of [-0.9, 0.9]) b.addRoundedBox([x, 1.2, 0], [0.08, 2.4, 0.08], 0.2, STEEL);
    });
    signs.push(makeSign(stop.name, end[0], end[1] + 2.25, end[2], heading + 90, 2.2, 0.5));
    // stairs where they're shortest: off the back of the platform, or off
    // either end beside the track
    const pick: { best: { x: number; z: number; top: number; dirX: number; dirZ: number; steps: { along: number; y: number; foot: number }[] } | null } = { best: null };
    const tryStairs = (x: number, z: number, top: number, dirX: number, dirZ: number) => {
        const steps = planStairs(x, z, top, dirX, dirZ, ground);
        if (steps && steps.length >= 2 && (!pick.best || steps.length < pick.best.steps.length)) pick.best = { x, z, top, dirX, dirZ, steps };
    };
    for (let i = from + 1; i < to; i++) {
        if (Math.abs(i - centre) <= 1) continue;            // (not behind the shelter)
        const p = side(i, BACK, TOP), fi = track.frame(i);
        tryStairs(p[0], p[2], p[1], fi.lx * stop.side, fi.lz * stop.side);
    }
    for (const [i, sign] of [[from, -1], [to, 1]]) {
        const p = side(i, (FRONT + BACK) / 2, TOP), fi = track.frame(i);
        tryStairs(p[0], p[2], p[1], fi.dx * sign, fi.dz * sign);
    }
    const stairs = pick.best;
    if (stairs) {
        buildStairs(b, stairs.x, stairs.z, stairs.top, stairs.dirX, stairs.dirZ, stairs.steps);
        // you can walk on it (world/decks.ts): its top, in pieces along the
        // track (a little overlapped: no gaps on a curve)
        const tag = `platform ${stop.name} ${stop.at}`;
        const middle = (FRONT + BACK) / 2 + 0.15, width = (BACK - FRONT) / 2 - 0.15;
        for (let i = from; i < to; i++) {
            const a = side(i, middle, TOP), z = side(i + 1, middle, TOP);
            const dx = (z[0] - a[0]) * 0.06, dz = (z[2] - a[2]) * 0.06;
            addDeck(a[0] - dx, a[2] - dz, a[1], z[0] + dx, z[2] + dz, z[1], width, tag);
        }
        // where you step off the train: on the platform, past the shelter,
        // facing the stairs
        const spot = side(Math.min(to - 1, centre + 2), middle, TOP);
        stop.platform = { tag, x: spot[0], y: spot[1], z: spot[2], heading: Math.atan2(stairs.x - spot[0], stairs.z - spot[2]) * 180 / Math.PI };
    }
    // solid: you can't ski over the platform or through the shelter
    // (circles every 2 m along it, covering 1.9 to 5.7 m out from the track)
    for (let i = from; i <= to; i++) {
        for (const half of [0, 0.5]) {
            if (half && i === to) continue;
            const a = side(i, 3.8, 0), z = half ? side(i + 1, 3.8, 0) : a;
            addObstacle(a[0] + (z[0] - a[0]) * half, a[2] + (z[2] - a[2]) * half, 1.9, 'THE PLATFORM');
        }
    }
}

// Concrete steps down from a platform to the ground, with a handrail
// each side. `x, z`: the top of the stairs, `dirX, dirZ`: the way down
const RISE = 0.17, TREAD = 0.3, STAIR_WIDTH = 2.4, MOST_STEPS = 45;

// The steps from a top edge going one way (null: the ground is never reached)
function planStairs(x: number, z: number, top: number, dirX: number, dirZ: number, ground: ResortGround) {
    const steps: { along: number; y: number; foot: number }[] = [];
    for (let k = 1; k <= MOST_STEPS; k++) {
        const along = TREAD * (k - 0.5);
        const foot = ground.drawnHeight(x + dirX * along, z + dirZ * along);
        const y = top - RISE * k;
        if (y <= foot + 0.05) return steps;
        steps.push({ along, y, foot });
    }
    return null;
}

function buildStairs(b: MeshBuilder, x: number, z: number, top: number, dirX: number, dirZ: number,
    steps: { along: number; y: number; foot: number }[]) {
    const heading = Math.atan2(dirX, dirZ) * 180 / Math.PI;
    // (in the stairs' frame: z down the stairs, y up from the top)
    placed(b, x, top, z, heading, () => {
        for (const step of steps) {
            const low = step.foot - top - 0.4, high = step.y - top;
            b.addRoundedBox([0, (low + high) / 2, step.along], [STAIR_WIDTH, high - low, TREAD + 0.02], 0.02, CONCRETE);
        }
        // handrails: posts at the top and bottom, a rail between
        const last = steps[steps.length - 1];
        const z1 = last.along, y1 = last.y - top;
        for (const side of [-STAIR_WIDTH / 2 + 0.08, STAIR_WIDTH / 2 - 0.08]) {
            b.addBeam([side, 0, 0.05], [side, 0.95, 0.05], 0.035, STEEL, 6);
            b.addBeam([side, y1, z1], [side, y1 + 0.95, z1], 0.035, STEEL, 6);
            b.addBeam([side, 0.95, 0.05], [side, y1 + 0.95, z1], 0.03, STEEL, 6);
        }
    });
    // each step: something to stand on (world/decks.ts)
    for (const step of steps) {
        const near = step.along - TREAD / 2, far = step.along + TREAD / 2;
        addDeck(x + dirX * near, z + dirZ * near, step.y, x + dirX * far, z + dirZ * far, step.y, STAIR_WIDTH / 2);
    }
    // solid when skiing, like the platform
    const length = last(steps).along;
    for (let d = 0.6; d < length + 0.6; d += 1.1) {
        const a = Math.min(d, length);
        addObstacle(x + dirX * a, z + dirZ * a, 1.2, 'THE STAIRS');
    }
}

function last<T>(list: T[]): T {
    return list[list.length - 1];
}

// A station sign standing up at a point, facing `yaw` (degrees)
function makeSign(name: string, x: number, y: number, z: number, yaw: number, width: number, height: number): pc.Entity {
    const sign = new pc.Entity(`${name} sign`);
    sign.addComponent('render', { type: 'plane', castShadows: false });
    const material = new pc.StandardMaterial();
    material.diffuseMap = signTexture(name);
    material.emissiveMap = material.diffuseMap;
    material.emissive = new pc.Color(0.35, 0.35, 0.35);
    material.cull = pc.CULLFACE_NONE;
    material.update();
    sign.render!.meshInstances[0].material = material;
    sign.setPosition(x, y, z);
    // (a plane lies flat: stood up, facing the way asked)
    sign.setEulerAngles(90, yaw, 0);
    sign.setLocalScale(width, 1, height);
    app.root.addChild(sign);
    return sign;
}

// White letters on Swiss railway blue
function signTexture(name: string): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 116;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1d3f8f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 54px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let size = 54;
    while (ctx.measureText(name).width > canvas.width - 50 && size > 20) { size -= 2; ctx.font = `bold ${size}px Arial, Helvetica, sans-serif`; }
    ctx.fillText(name, canvas.width / 2, canvas.height / 2 + 2);
    return canvasTexture(canvas, `${name} sign`, true);
}

// A funicular station: a stone-and-glass building with a door
function buildFunicularStation(b: MeshBuilder, x: number, z: number, heading: number, ground: ResortGround, signs: pc.Entity[], name: string) {
    const y = ground.surfaceHeight(x, z) - 0.4;
    placed(b, x, y, z, heading, () => {
        b.addRoundedBox([0, 2.4, 0], [10, 4.8, 14], 0.05, [150, 144, 136]);           // walls
        b.addRoundedBox([0, 3.4, -7.05], [6, 2.2, 0.2], 0.1, [54, 72, 92]);          // windows over the door
        b.addRoundedBox([0, 1.2, -7.1], [2.6, 2.4, 0.2], 0.1, DARK);                 // the door
        b.addRoundedBox([0, 5.0, 0], [11, 0.45, 15], 0.1, ROOF);                     // flat roof
        b.addRoundedBox([0, 4.25, -7.25], [6.5, 0.9, 0.1], 0.1, [29, 63, 143]);       // sign board
    });
    for (const along of [-4, 0, 4]) {
        const r = heading * Math.PI / 180;
        addObstacle(x + Math.sin(r) * along, z + Math.cos(r) * along, 5.2, 'THE STATION');
    }
    // its name over the door
    const r = heading * Math.PI / 180;
    signs.push(makeSign(name, x - Math.sin(r) * 7.32, y + 4.25, z - Math.cos(r) * 7.32, heading + 180, 6, 0.82));
}

// A funicular's way in at a lift's station: its sign on two posts
function buildEntranceSign(b: MeshBuilder, x: number, z: number, heading: number, ground: ResortGround, signs: pc.Entity[], name: string) {
    const y = ground.surfaceHeight(x, z);
    placed(b, x, y, z, heading, () => {
        for (const side of [-1.6, 1.6]) b.addRoundedBox([side, 1.4, 0], [0.1, 2.8, 0.1], 0.2, STEEL);
    });
    signs.push(makeSign(name, x, y + 2.4, z, heading, 3.3, 0.75));
}

// One car of the train (+z = forward, +x = left), rails at y = 0
function buildCar(frame: MeshBuilder, glass: MeshBuilder, cab: boolean) {
    const L = CAR_LENGTH, W = CAR_WIDTH;
    frame.addRoundedBox([0, 1.0, 0], [W, 1.3, L], 0.08, RED);                      // lower body
    frame.addRoundedBox([0, 1.7, 0], [W + 0.02, 0.12, L - 0.1], 0.2, CREAM);       // stripe
    frame.addRoundedBox([0, 3.0, 0], [W, 0.42, L], 0.15, CREAM);                   // roof
    frame.addRoundedBox([0, 3.25, 0], [W - 0.8, 0.14, L - 2], 0.3, [120, 122, 126]);  // roof equipment
    glass.addRoundedBox([0, 2.27, 0], [W - 0.05, 1.04, L - 0.4], 0.05, [54, 72, 92]);
    // window pillars, front and back walls
    for (let z = -L / 2 + 0.3; z <= L / 2 - 0.3; z += 1.85) {
        for (const x of [-W / 2 + 0.02, W / 2 - 0.02]) frame.addRoundedBox([x, 2.27, z], [0.08, 1.04, 0.16], 0.2, RED);
    }
    for (const z of [-L / 2 + 0.1, L / 2 - 0.1]) {
        frame.addRoundedBox([-W / 2 + 0.35, 2.27, z], [0.7, 1.04, 0.12], 0.2, RED);
        frame.addRoundedBox([W / 2 - 0.35, 2.27, z], [0.7, 1.04, 0.12], 0.2, RED);
    }
    // seats, in pairs either side of the aisle
    for (let z = -L / 2 + 1.8; z < L / 2 - 1.2; z += 1.7) {
        for (const x of [-0.75, 0.75]) {
            frame.addRoundedBox([x, FLOOR + 0.25, z], [0.95, 0.45, 0.5], 0.3, SEAT);
            frame.addRoundedBox([x, FLOOR + 0.7, z - 0.25], [0.95, 0.75, 0.12], 0.3, SEAT);
        }
    }
    // bogies (wheel frames) under each end
    for (const z of [-L / 2 + 2.6, L / 2 - 2.6]) frame.addRoundedBox([0, 0.3, z], [2.0, 0.55, 2.6], 0.2, DARK);
    if (cab) {
        // headlights and the pantograph
        for (const x of [-0.85, 0.85]) frame.addRoundedBox([x, 0.75, L / 2 + 0.02], [0.3, 0.2, 0.06], 0.3, [250, 246, 220]);
        const y = 3.32;
        frame.addBeam([0, y, 2.6], [0, y + 1.1, 1.2], 0.04, DARK, 4);
        frame.addBeam([0, y + 1.1, 1.2], [0, y + 2.0, 2.6], 0.04, DARK, 4);
        frame.addBeam([-0.8, y + 2.0, 2.6], [0.8, y + 2.0, 2.6], 0.05, DARK, 4);
    }
}

// The middle of a funicular station (its door is at the stop's x, z)
function stationCentre(stop: Stop): [number, number] {
    const r = stop.heading * Math.PI / 180;
    return [stop.x + Math.sin(r) * 9.5, stop.z + Math.cos(r) * 9.5];
}

// ---------- THE TRAINS ----------

class Train {
    readonly cars: pc.Entity[] = [];
    private readonly point = new pc.Vec3();
    private readonly back = new pc.Vec3();
    private readonly left = new pc.Vec3();
    private readonly up = new pc.Vec3();
    private readonly forward = new pc.Vec3();
    private readonly matrix = new pc.Mat4();
    private readonly rotation = new pc.Quat();

    constructor(meshes: { front: pc.Mesh; car: pc.Mesh; glass: pc.Mesh }, glassMaterial: pc.Material) {
        for (let k = 0; k < CARS; k++) {
            const car = new pc.Entity(`Train car ${k + 1}`);
            car.addComponent('render', {
                meshInstances: [
                    new pc.MeshInstance(k === 0 ? meshes.front : meshes.car, liftMaterial),
                    new pc.MeshInstance(meshes.glass, glassMaterial)
                ],
                castShadows: true,
                receiveShadows: true
            });
            app.root.addChild(car);
            this.cars.push(car);
        }
    }

    set visible(value: boolean) {
        for (const car of this.cars) if (car.enabled !== value) car.enabled = value;
    }

    // The front of the train at `front` metres along the track, going
    // up the line (direction 1) or down it (-1)
    place(track: Track, front: number, direction: number) {
        for (let k = 0; k < CARS; k++) {
            const centre = front - direction * (k * (CAR_LENGTH + CAR_GAP) + CAR_LENGTH / 2);
            const reach = CAR_LENGTH / 2 - 2.6;
            track.at(centre + direction * reach, this.point);
            track.at(centre - direction * reach, this.back);
            this.forward.sub2(this.point, this.back).normalize();
            this.left.cross(pc.Vec3.UP, this.forward).normalize();
            this.up.cross(this.forward, this.left);
            const m = this.matrix.data;
            m[0] = this.left.x; m[1] = this.left.y; m[2] = this.left.z; m[3] = 0;
            m[4] = this.up.x; m[5] = this.up.y; m[6] = this.up.z; m[7] = 0;
            m[8] = this.forward.x; m[9] = this.forward.y; m[10] = this.forward.z; m[11] = 0;
            m[12] = 0; m[13] = 0; m[14] = 0; m[15] = 1;
            this.rotation.setFromMat4(this.matrix);
            this.point.add(this.back).mulScalar(0.5);
            this.cars[k].setPosition(this.point);
            this.cars[k].setRotation(this.rotation);
        }
    }

    // Where your seat is now (in the last car)
    seat(out: pc.Vec3): pc.Vec3 {
        const car = this.cars[CARS - 1];
        return car.getWorldTransform().transformPoint(RIDER, out);
    }
}

// ---------- THE RAILWAYS ----------

type Phase = 'boarding' | 'moving' | 'station';

export class ResortRailways {
    private readonly ground: ResortGround;
    private readonly railways: Railway[] = [];
    private readonly rackTrains = new Map<Railway, { service: Train; yours: Train }>();
    private readonly signs: pc.Entity[] = [];
    private hint = '';
    private wasPressed = false;
    private clock = Math.random() * 1000;

    // your ride
    private ride: Railway | null = null;
    private front = 0;                  // metres along the track
    private direction = 1;
    private next = 0;                   // the index of the next stop
    private phase: Phase = 'boarding';
    private wait = 0;
    private readonly seatPoint = new pc.Vec3();

    // fading to black (skipping ahead, the funicular's tunnel)
    private fade: 'none' | 'out' | 'black' | 'in' = 'none';
    private fadeTimer = 0;
    private blackFor = BLACK;
    private whenBlack: (() => void) | null = null;

    // `taken`: is a spot part of a lift station or its entrance?
    constructor(ground: ResortGround, taken: (x: number, z: number) => boolean) {
        this.ground = ground;
        const resort = ground.resort;
        const stops = resort.railStops ?? [];
        const device = app.graphicsDevice;
        const cells = new Map<string, MeshBuilder>();
        const cellAt = (x: number, z: number) => {
            const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
            let b = cells.get(key);
            if (!b) { b = new MeshBuilder(); cells.set(key, b); }
            return b;
        };

        // rack railways
        for (const line of findRackLines(resort.lifts, stops, ground)) {
            const track = new Track(line.points, ground);
            const railway: Railway = { name: `${line.top.name.toUpperCase()} RAILWAY`, kind: 'rack', track, stops: [] };
            for (const stop of stops) {
                const near = track.nearest(stop.point[0], stop.point[1]);
                if (near.distance > STOP_REACH) continue;
                if (railway.stops.some(s => Math.abs(s.at - near.s) < 150)) continue;
                // (the ends: the train stops with all its cars on the track)
                const at = Math.max(CARS * (CAR_LENGTH + CAR_GAP), Math.min(track.length - 4, near.s));
                const i = Math.round(at / STEP);
                const f = track.frame(i);
                const across = (stop.point[0] - track.xs[i]) * f.lx + (stop.point[1] - track.zs[i]) * f.lz;
                const side = across >= 0 ? 1 : -1;
                railway.stops.push({ name: stop.name, at, side, heading: 0, building: false, x: track.xs[i] + f.lx * side * 4, z: track.zs[i] + f.lz * side * 4 });
            }
            railway.stops.sort((a, b) => a.at - b.at);
            if (railway.stops.length < 2) continue;
            this.railways.push(railway);
            track.survey(ground, railway.stops.map(stop => stop.at));
            track.addObstacles();
            for (let from = 0; from < track.xs.length - 1; from += 25) {
                const to = Math.min(track.xs.length - 1, from + 25);
                buildTrack(cellAt(track.xs[from], track.zs[from]), track, from, to, ground);
            }
            for (const stop of railway.stops) buildPlatform(cellAt(stop.x, stop.z), track, stop, this.signs, ground);
        }

        // funiculars
        for (const lift of findFuniculars(resort.lifts)) {
            let a = lift.points[0], b = lift.points[lift.points.length - 1];
            if (ground.baseHeight(a[0], a[1]) > ground.baseHeight(b[0], b[1])) [a, b] = [b, a];
            const end = (p: Point, other: Point): Stop => {
                // the stop's real place if the map has it (the entrance can
                // be a little way from where the tunnel starts)
                let best: RailStop | null = null, bestD = 200;
                for (const s of stops) {
                    const d = Math.hypot(s.point[0] - p[0], s.point[1] - p[1]);
                    if (d < bestD) { bestD = d; best = s; }
                }
                const [x, z] = best ? best.point : p;
                const heading = Math.atan2(other[0] - x, other[1] - z) * 180 / Math.PI;
                const r = heading * Math.PI / 180;
                // the door: on the end of the building away from the line
                const door = { x: x - Math.sin(r) * 9.5, z: z - Math.cos(r) * 9.5 };
                if (!taken(x, z) && !taken(door.x, door.z)) {
                    return { name: best?.name ?? '', at: 0, side: 0, heading, building: true, ...door };
                }
                // in the same place as a lift station (as at Sunnegga, where
                // the funicular comes up inside the gondola's building): no
                // building of its own, just a way in at the nearest clear spot
                for (let ring = 6; ring <= 60; ring += 3) {
                    for (let k = 0; k < 24; k++) {
                        const a = k / 24 * Math.PI * 2;
                        const sx = x + Math.cos(a) * ring, sz = z + Math.sin(a) * ring;
                        if (!taken(sx, sz)) return { name: best?.name ?? '', at: 0, side: 0, heading, building: false, x: sx, z: sz };
                    }
                }
                return { name: best?.name ?? '', at: 0, side: 0, heading, building: false, x, z };
            };
            const bottom = end(a, b), top = end(b, a);
            const name = lift.name ? lift.name.toUpperCase() : `${(top.name || 'MOUNTAIN').toUpperCase()} FUNICULAR`;
            bottom.name ||= 'BOTTOM STATION';
            top.name ||= 'TOP STATION';
            const railway: Railway = { name, kind: 'funicular', track: null, stops: [bottom, top] };
            this.railways.push(railway);
            for (const stop of railway.stops) {
                if (stop.building) {
                    const [cx, cz] = stationCentre(stop);
                    buildFunicularStation(cellAt(cx, cz), cx, cz, stop.heading, ground, this.signs, stop.name.toUpperCase());
                } else {
                    buildEntranceSign(cellAt(stop.x, stop.z), stop.x, stop.z, stop.heading, ground, this.signs, railway.name);
                }
            }
            // a funicular out in the open: its track too
            if (!lift.underground) {
                const track = new Track(lift.points, ground);
                track.survey(ground, []);
                track.addObstacles();
                for (let from = 0; from < track.xs.length - 1; from += 25) {
                    const to = Math.min(track.xs.length - 1, from + 25);
                    buildTrack(cellAt(track.xs[from], track.zs[from]), track, from, to, ground);
                }
            }
        }

        for (const builder of cells.values()) {
            const entity = new pc.Entity('Railway square');
            entity.addComponent('render', {
                meshInstances: [new pc.MeshInstance(builder.toMesh(device), liftMaterial)],
                castShadows: true,
                receiveShadows: true
            });
            app.root.addChild(entity);
        }

        // the trains: one in service up and down the line, and yours
        // (it is there whenever you get on)
        const front = new MeshBuilder(), car = new MeshBuilder(), glass = new MeshBuilder();
        buildCar(front, glass, true);
        buildCar(car, new MeshBuilder(), false);      // (the same glass as the first car)
        const meshes = { front: front.toMesh(device), car: car.toMesh(device), glass: glass.toMesh(device) };
        const glassMaterial = makeMaterial(new pc.Color(0.3, 0.38, 0.46), 92);
        glassMaterial.opacity = 0.45;
        glassMaterial.blendType = pc.BLEND_NORMAL;
        glassMaterial.depthWrite = false;
        glassMaterial.update();
        for (const railway of this.railways) {
            if (railway.kind !== 'rack') continue;
            const yours = new Train(meshes, glassMaterial);
            yours.visible = false;
            this.rackTrains.set(railway, { service: new Train(meshes, glassMaterial), yours });
        }
        console.log(`ALPINE: railways: ${this.railways.map(r => `${r.name} (${r.stops.map(s => s.name).join(', ')})`).join('; ') || 'none'}`);
    }

    // Is this spot taken by a funicular station? (the village leaves it clear)
    keepsClear(x: number, z: number): boolean {
        for (const railway of this.railways) {
            if (railway.kind !== 'funicular') continue;
            for (const stop of railway.stops) {
                if (!stop.building) continue;
                const [cx, cz] = stationCentre(stop);
                if (Math.hypot(x - cx, z - cz) < 14) return true;
            }
        }
        return false;
    }

    // At a station (its platform and the ground round it, or round a
    // funicular's building): no snow to ski on
    atStation(x: number, z: number): boolean {
        for (const railway of this.railways) {
            for (const stop of railway.stops) {
                // (a funicular's door in a lift's station: the lift's ground)
                if (railway.kind === 'funicular' && !stop.building) continue;
                const [cx, cz] = railway.kind === 'funicular' ? stationCentre(stop) : [stop.x, stop.z];
                if (Math.abs(x - cx) < STATION_GROUND && Math.abs(z - cz) < STATION_GROUND
                    && Math.hypot(x - cx, z - cz) < STATION_GROUND) return true;
            }
        }
        return false;
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, input: PlayerInput, camera: pc.Vec3) {
        this.clock += dt;
        this.updateFade(dt);
        this.runService(camera);

        const pressed = input.board && !this.wasPressed;
        this.wasPressed = input.board;

        // something else moved you (restart, the piste map): off the train
        if (this.ride && !player.riding) this.leave();

        if (this.ride) {
            this.rideTrain(dt, input, pressed);
            return;
        }
        if (this.fade !== 'none') return;
        this.offerRide(pressed);
    }

    private setHint(text: string) {
        if (text !== this.hint) { this.hint = text; showHint(text); }
    }

    // The train in service: up the line, a wait at the top, back down,
    // a wait at the bottom (only drawn when you could see it)
    private runService(camera: pc.Vec3) {
        for (const [railway, trains] of this.rackTrains) {
            const track = railway.track!;
            const run = track.length / TRAIN_SPEED;
            const cycle = 2 * (run + SERVICE_WAIT);
            const t = this.clock % cycle;
            const length = CARS * (CAR_LENGTH + CAR_GAP);
            let front: number, direction: number;
            if (t < run) { front = length + (track.length - length) * (t / run); direction = 1; }
            else if (t < run + SERVICE_WAIT) { front = track.length; direction = 1; }
            else if (t < 2 * run + SERVICE_WAIT) { front = track.length - length - (track.length - length) * ((t - run - SERVICE_WAIT) / run); direction = -1; }
            else { front = 0; direction = -1; }
            track.at(front, this.seatPoint);
            const near = Math.hypot(this.seatPoint.x - camera.x, this.seatPoint.z - camera.z) < VISIBLE;
            // (hidden while it would be in the same place as yours)
            const clash = this.ride === railway && Math.abs(front - this.front) < 60;
            trains.service.visible = near && !clash;
            if (near && !clash) trains.service.place(track, front, direction);
        }
    }

    // Every ride there is, for finding the way (routeFinder.ts): up from
    // any stop, and down from the top one; a funicular both ways
    rides(): TrainRide[] {
        const rides: TrainRide[] = [];
        for (const { name, kind, track, stops } of this.railways) {
            const ride = (from: Stop, to: Stop) => {
                const points: Point[] = [[from.x, from.z]];
                if (track) {
                    const a = Math.round(from.at / STEP), b = Math.round(to.at / STEP), way = b > a ? 6 : -6;
                    for (let i = a; (b - i) * way > 0; i += way) points.push([track.xs[i], track.zs[i]]);
                }
                points.push([to.x, to.z]);
                rides.push({ name, kind, to: to.name, points, seconds: track ? Math.abs(to.at - from.at) / RAIL_PACE : 5 });
            };
            const last = stops.length - 1;
            stops.forEach((from, i) => {
                if (kind === 'rack') for (let j = i + 1; j <= last; j++) ride(from, stops[j]);
                else if (i === 0) ride(from, stops[last]);
                if (i < last) ride(stops[last], from);
            });
        }
        return rides;
    }

    // Near a platform or a funicular's door: offer a ride (E)
    private offerRide(pressed: boolean) {
        if (player.riding || player.onCarpet || player.towed >= 0 || player.airborne) return;
        let best: { railway: Railway; stop: number } | null = null, bestD = Infinity;
        for (const railway of this.railways) {
            const reach = railway.kind === 'funicular' ? FUNICULAR_REACH : BOARD_REACH;
            railway.stops.forEach((stop, i) => {
                // (standing on its platform: that's the one, wherever on it)
                const d = stop.platform && player.onDeck === stop.platform.tag ? 0 : Math.hypot(player.x - stop.x, player.z - stop.z);
                if (d < reach && d < bestD) { bestD = d; best = { railway, stop: i }; }
            });
        }
        if (!best) { if (this.hint) this.setHint(''); return; }
        const { railway, stop } = best as { railway: Railway; stop: number };
        // a train: you get on from the platform (up its stairs, on foot)
        const platform = railway.stops[stop].platform;
        if (platform && player.onDeck !== platform.tag) {
            this.setHint(player.onFoot
                ? `WALK UP THE STAIRS ONTO THE PLATFORM TO TAKE THE ${railway.name}`
                : `TAKE YOUR SKIS OFF (F) AND WALK UP ONTO THE PLATFORM TO TAKE THE ${railway.name}`);
            return;
        }
        const last = railway.stops.length - 1;
        const to = stop === last ? railway.stops[0] : railway.stops[last];
        const canBoard = player.crashTimer <= 0 && player.speed < 8;
        // closed (the timetable: liftHours.ts)
        const hours = railwayHours(railway.kind);
        if (!isOpen(hours)) {
            this.setHint(closedHint(railway.name, hours));
            return;
        }
        // (a funicular in Italy: on the international pass, as the lifts there)
        const here = railway.stops[stop];
        if (railway.kind === 'funicular' && canBoard && inItaly(here.x, here.z) && !hasInternational()) {
            const problem = pressed ? buyInternational() : 'not yet';
            if (problem === '') showTrick(`INTERNATIONAL PASS · ${formatChf(INTERNATIONAL_PRICE)} · VALID ALL DAY`, 3);
            else {
                if (pressed) showTrick(problem, 3);
                this.setHint(`${railway.name} · IN ITALY: YOUR ZERMATT PASS DOESN'T COVER IT · PRESS E TO BUY THE INTERNATIONAL DAY PASS (${formatChf(INTERNATIONAL_PRICE)})`);
                return;
            }
        }
        this.setHint(canBoard
            ? `PRESS E TO TAKE THE ${railway.name} TO ${to.name.toUpperCase()}`
            : `SLOW DOWN TO TAKE THE ${railway.name}`);
        if (canBoard && pressed) {
            if (railway.kind === 'funicular') this.takeFunicular(railway, stop);
            else this.board(railway, stop);
        }
    }

    // ---------- THE FUNICULAR ----------

    private takeFunicular(railway: Railway, from: number) {
        const to = railway.stops[from === 0 ? railway.stops.length - 1 : 0];
        player.speed = 0;
        this.setHint('');
        this.startFade(TUNNEL_BLACK, () => {
            showHint(`${railway.name}  ·  THROUGH THE MOUNTAIN TO ${to.name.toUpperCase()}`);
            this.hint = '';
            window.setTimeout(() => showHint(''), (TUNNEL_BLACK + FADE_IN) * 1000);
            this.stepOut(to);
        });
    }

    // ---------- THE RACK RAILWAY ----------

    private board(railway: Railway, stop: number) {
        const trains = this.rackTrains.get(railway)!;
        this.ride = railway;
        setRideControls('train', railway.name);
        this.direction = stop === railway.stops.length - 1 ? -1 : 1;
        // the train stands at the platform, your car beside you
        this.front = railway.stops[stop].at + this.direction * (CAR_LENGTH + CAR_GAP);
        this.next = stop + this.direction;
        this.phase = 'boarding';
        this.wait = DEPART_WAIT;
        trains.yours.visible = true;
        trains.yours.place(railway.track!, this.front, this.direction);
        player.riding = true;
        stowSkis(true);             // (skis off: they ride in the rack by the door)
        player.chairWait = 0;
        player.speed = 0;
        player.airborne = false;
        player.airRotation = 0;
        player.landedRotation = 0;
        player.carvingLean = 0;
        this.sit();
        snapCamera();
        showTrick('ALL ABOARD', 2);
    }

    private rideTrain(dt: number, input: PlayerInput, pressed: boolean) {
        const railway = this.ride!;
        const track = railway.track!;
        const trains = this.rackTrains.get(railway)!;
        const stop = railway.stops[this.next];
        const stopName = stop.name.toUpperCase();

        if (this.phase === 'boarding' || this.phase === 'station') {
            this.wait -= dt * (input.accelerate ? FAST_FORWARD : 1);
            if (this.phase === 'station') {
                const here = railway.stops[this.next - this.direction].name.toUpperCase();
                this.setHint(`${here}  ·  PRESS E TO GET OFF HERE  ·  HOLD W TO GO ON`);
                if (pressed) { this.getOff(railway.stops[this.next - this.direction]); return; }
            } else {
                this.setHint(`THE TRAIN LEAVES IN ${Math.max(1, Math.ceil(this.wait))} S  ·  NEXT STOP: ${stopName}`);
            }
            if (this.wait <= 0) this.phase = 'moving';
        } else if (this.fade === 'none') {
            // where the front must be for your car to be at the platform
            const target = stop.at + this.direction * (CAR_LENGTH + CAR_GAP);
            const remaining = (target - this.front) * this.direction;
            const fast = input.accelerate ? FAST_FORWARD : 1;
            const speed = Math.min(TRAIN_SPEED * fast, Math.sqrt(2 * BRAKING * fast * Math.max(0, remaining)) + 0.4);
            this.front += this.direction * Math.min(remaining, speed * dt);
            this.setHint(input.accelerate
                ? `SPEEDING UP  ·  NEXT STOP: ${stopName}`
                : `NEXT STOP: ${stopName}  ·  HOLD W TO SPEED UP  ·  E TO SKIP TO IT`);
            if (pressed) {
                // skip ahead: fade out, arrive, fade in
                this.startFade(BLACK, () => { this.front = target; this.arrive(); });
            } else if (remaining <= 0.01) {
                this.arrive();
            }
        }
        if (!this.ride) return;
        trains.yours.place(track, this.front, this.direction);
        this.sit();
    }

    // At a station: the end of the line, or a wait to let people on and off
    private arrive() {
        const railway = this.ride;
        if (!railway) return;
        const stop = railway.stops[this.next];
        const end = this.next === 0 || this.next === railway.stops.length - 1;
        if (end) { this.getOff(stop); return; }
        showTrick(stop.name.toUpperCase(), 2);
        this.phase = 'station';
        this.wait = STATION_WAIT;
        this.next += this.direction;
    }

    private sit() {
        const trains = this.rackTrains.get(this.ride!)!;
        trains.yours.seat(this.seatPoint);
        player.x = this.seatPoint.x;
        player.y = this.seatPoint.y;
        player.z = this.seatPoint.z;
        player.heading = this.headingAt(this.ride!.track!, this.front - this.direction * CAR_LENGTH);
        player.speed = 0;
    }

    private headingAt(track: Track, s: number): number {
        const i = Math.max(0, Math.min(track.xs.length - 1, Math.round(s / STEP)));
        const f = track.frame(i);
        return Math.atan2(f.dx * this.direction, f.dz * this.direction) * 180 / Math.PI;
    }

    private getOff(stop: Stop) {
        this.leave();
        this.stepOut(stop);
    }

    // Off the train (it stays at the station a moment, then goes)
    private leave() {
        const railway = this.ride;
        if (railway) this.rackTrains.get(railway)!.yours.visible = false;
        this.ride = null;
        player.riding = false;
        stowSkis(false);
        this.setHint('');
    }

    // Out on the snow beside a station, facing down the nearest piste
    private stepOut(stop: Stop) {
        // onto the platform, on foot: walk down its stairs to the snow
        if (stop.platform) {
            const p = stop.platform;
            stowSkis(false);
            player.onFoot = true;
            player.onDeck = p.tag;
            player.walkSpeed = 0;
            player.x = p.x; player.y = p.y; player.z = p.z;
            player.heading = p.heading;
            player.riding = false;
            player.speed = 0;
            player.airborne = false;
            player.verticalVelocity = 0;
            player.crashTimer = 0;
            player.chairWait = 0;
            player.groundVerticalSpeed = 0;
            snapCamera();
            showTrick(`${stop.name.toUpperCase()} · DOWN THE STAIRS, THEN F TO PUT YOUR SKIS ON`, 3);
            return;
        }
        const spot = this.ground.skiSpotNear(stop.x, stop.z);
        const near = Math.hypot(spot.x - stop.x, spot.z - stop.z) < 120;
        player.x = near ? spot.x : stop.x;
        player.z = near ? spot.z : stop.z;
        // (not on the track itself, or in anything else)
        stowSkis(false);
        if (findTreeCollision(player.x, player.z, 0.6)) {
            search: for (let ring = 3; ring <= 40; ring += 3) {
                for (let k = 0; k < 16; k++) {
                    const a = k / 16 * Math.PI * 2;
                    const x = player.x + Math.cos(a) * ring, z = player.z + Math.sin(a) * ring;
                    if (!findTreeCollision(x, z, 0.6)) { player.x = x; player.z = z; break search; }
                }
            }
        }
        player.y = this.ground.surfaceHeight(player.x, player.z);
        player.heading = near ? spot.heading : this.ground.pisteHeading(player.x, player.z);
        player.riding = false;
        player.speed = 0;
        player.airborne = false;
        player.verticalVelocity = 0;
        player.crashTimer = 0;
        player.chairWait = 0;
        player.groundVerticalSpeed = 0;
        snapCamera();
        showTrick(stop.name.toUpperCase(), 2.5);
    }

    // ---------- FADING ----------

    private startFade(black: number, whenBlack: () => void) {
        this.fade = 'out';
        this.fadeTimer = 0;
        this.blackFor = black;
        this.whenBlack = whenBlack;
    }

    private updateFade(dt: number) {
        if (this.fade === 'none') return;
        this.fadeTimer += dt;
        if (this.fade === 'out') {
            setFade(this.fadeTimer / FADE_OUT);
            if (this.fadeTimer >= FADE_OUT) {
                setFade(1);
                this.whenBlack?.();
                this.whenBlack = null;
                this.fade = 'black';
                this.fadeTimer = 0;
            }
        } else if (this.fade === 'black') {
            if (this.fadeTimer >= this.blackFor) { this.fade = 'in'; this.fadeTimer = 0; snapCamera(); }
        } else {
            setFade(1 - this.fadeTimer / FADE_IN);
            if (this.fadeTimer >= FADE_IN) { setFade(0); this.fade = 'none'; }
        }
    }
}
