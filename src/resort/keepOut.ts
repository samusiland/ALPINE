import { inBuilding } from './houseWalls.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// WAYS THAT KEEP OUT OF BUILDINGS
// The map's pistes and streets run right up to buildings, and some through
// them (a street under an arcade, a piste line drawn over a hut or a lift
// station). People following those lines would walk or ski through the
// walls. So before anybody uses a line it is checked against the real
// walls (houseWalls.ts):
//  - a piste's line bends round what's in its way, and gets narrower
//    beside it, so S-turns stay clear too
//  - a street bends a little too, and knows how much room there is on
//    each side of its middle (none: closed there, people turn round)
// --------------------------------------------------

const PISTE_ROOM = 1.4;         // metres between a skier and a wall
const BEND = 26;                // metres before and after a building the line starts to bend
const WIDEST = 14;              // how far from the middle anybody skis
const SIDESTEP = 30;            // how far round a building a piste's line may go

interface Path { points: Point[]; along: number[]; halves: number[] }

// The way across a line at one of its points (to the right)
function acrossAt(points: Point[], i: number): Point {
    const [ax, az] = points[Math.max(0, i - 1)], [bx, bz] = points[Math.min(points.length - 1, i + 1)], long = Math.hypot(bx - ax, bz - az) || 1;
    return [-(bz - az) / long, (bx - ax) / long];
}

// Bends a line (a point every metre or two) round the buildings on it.
// `room`: metres kept from the walls; `most`: how far aside it may go;
// `ends`: may its two ends move too?
function bend(points: Point[], along: number[], room: number, most: number, before: number, ends: boolean) {
    const n = points.length;
    // (more than once: bending can bring it up against the next building)
    for (let round = 0; round < 3; round++) {
        const shift = new Float32Array(n);
        let any = false, last = 0;
        for (let i = 0; i < n; i++) {
            const [x, z] = points[i];
            if (!inBuilding(x, z, room)) { last *= 0.9; continue; }
            // the nearest free spot to either side (the side it's already
            // going round, unless that's much further)
            const [sx, sz] = acrossAt(points, i);
            let best = 0, bestCost = Infinity;
            for (const way of [1, -1]) {
                for (let out = 0.5; out <= most; out += 0.5) {
                    if (inBuilding(x + sx * out * way, z + sz * out * way, room)) continue;
                    const cost = out + (last * way < -0.3 ? 8 : 0);
                    if (cost < bestCost) { bestCost = cost; best = out * way; }
                    break;
                }
            }
            shift[i] = last = best;
            if (best) any = true;
        }
        if (!any) return;
        const eased = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            if (!shift[i]) continue;
            for (const way of [1, -1]) {
                for (let k = i; k >= 0 && k < n; k += way) {
                    const t = Math.abs(along[k] - along[i]) / before;
                    if (t >= 1) break;
                    let s = shift[i] * (0.5 + 0.5 * Math.cos(Math.PI * t));
                    if (!ends) s *= Math.min(1, along[k] / 4, (along[n - 1] - along[k]) / 4);
                    if (Math.abs(s) > Math.abs(eased[k])) eased[k] = s;
                }
            }
        }
        const sides = points.map((_, i) => acrossAt(points, i));
        for (let i = 0; i < n; i++) points[i] = [points[i][0] + sides[i][0] * eased[i], points[i][1] + sides[i][1] * eased[i]];
        for (let i = 1; i < n; i++) along[i] = along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    }
}

export function roundBuildings(path: Path) {
    const { points, along, halves } = path, n = points.length;
    bend(points, along, PISTE_ROOM, SIDESTEP, BEND, true);
    // how wide it is beside them
    const free = halves.slice();
    for (let i = 0; i < n; i++) {
        const [sx, sz] = acrossAt(points, i), wide = Math.min(halves[i], WIDEST);
        for (let out = 1; out <= wide; out++) {
            const [x, z] = points[i];
            if (inBuilding(x + sx * out, z + sz * out, PISTE_ROOM) || inBuilding(x - sx * out, z - sz * out, PISTE_ROOM)) { free[i] = Math.max(0.3, out - 1); break; }
        }
    }
    for (let i = 0; i < n; i++) {
        if (free[i] === halves[i]) continue;
        // (narrowing a little before, widening a little after)
        for (let k = Math.max(0, i - 12); k <= Math.min(n - 1, i + 12); k++) halves[k] = Math.min(halves[k], free[i] + Math.max(0, Math.abs(k - i) - 2) * 0.7);
    }
}

// ---------- STREETS ----------

const EVERY = 2;                // metres between the checks along a street
const ASIDE = 16;               // how far aside a street may go round a building

// How far somebody can go to the left and right of a street's middle before
// a wall, every EVERY metres along it (-1: a building closes it there)
export interface Room { left: Float32Array; right: Float32Array }

// The nearest spot outside to one in a building (the same for every street
// that ends there, so they still meet)
function outOf([x, z]: Point, room: number): Point {
    if (!inBuilding(x, z, room)) return [x, z];
    for (let out = 1; out <= ASIDE; out += 0.5) {
        for (let k = 0; k < 24; k++) {
            const a = k * Math.PI / 12, px = x + Math.sin(a) * out, pz = z + Math.cos(a) * out;
            if (!inBuilding(px, pz, room)) return [px, pz];
        }
    }
    return [x, z];
}

// A street's line, bent round the buildings on it (the same points if there are none)
export function roundStreet(street: Point[], room: number): Point[] {
    const points: Point[] = [street[0]], along = [0];
    let touching = inBuilding(street[0][0], street[0][1], room);
    for (let i = 1; i < street.length; i++) {
        const [ax, az] = street[i - 1], [bx, bz] = street[i], long = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(long / EVERY));
        for (let k = 1; k <= steps; k++) {
            const x = ax + (bx - ax) * k / steps, z = az + (bz - az) * k / steps;
            points.push([x, z]);
            along.push(along[along.length - 1] + long / steps);
            touching ||= inBuilding(x, z, room);
        }
    }
    if (!touching) return street;
    points[0] = outOf(points[0], room);
    points[points.length - 1] = outOf(points[points.length - 1], room);
    bend(points, along, room, ASIDE, 14, false);
    return points;
}

// How much room there is beside a street, for somebody `half` metres wide to each side
export function roomBeside(points: Point[], along: number[], width: number, half: number): Room {
    const length = along[along.length - 1], count = Math.max(2, Math.ceil(length / EVERY) + 1);
    const left = new Float32Array(count), right = new Float32Array(count), reach = width / 2 + 1;
    let i = 1;
    for (let k = 0; k < count; k++) {
        const d = length * k / (count - 1);
        while (i < along.length - 1 && along[i] < d) i++;
        const [ax, az] = points[i - 1], [bx, bz] = points[i], long = along[i] - along[i - 1] || 1, t = (d - along[i - 1]) / long;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t, sx = -(bz - az) / long, sz = (bx - ax) / long;
        if (inBuilding(x, z, half)) { left[k] = right[k] = -1; continue; }
        const look = (way: number) => {
            let out = 0;
            while (out < reach && !inBuilding(x + sx * way * (out + 0.5), z + sz * way * (out + 0.5), half)) out += 0.5;
            return out;
        };
        left[k] = look(-1);
        right[k] = look(1);
    }
    return { left, right };
}

// Is a street open at `d` metres along it, and the nearest you can be to
// `side` metres right of its middle there
export function roomAt(way: { length: number; room: Room }, d: number, side: number): { open: boolean; side: number } {
    const { left, right } = way.room, at = Math.max(0, Math.min(1, d / way.length)) * (left.length - 1), k = Math.min(left.length - 2, Math.floor(at)), t = at - k;
    const l = left[k] + (left[k + 1] - left[k]) * t, r = right[k] + (right[k + 1] - right[k]) * t;
    return { open: left[k] >= 0 && left[k + 1] >= 0, side: Math.max(-Math.max(0, l), Math.min(Math.max(0, r), side)) };
}
