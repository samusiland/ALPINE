import type { LiftLine } from './resortLifts.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// WHERE THE GONDOLA AND CABLE CAR STATIONS STAND
// The map has a lift as a line from one point to another. Two things have
// to be worked out before their halls can be built:
//  - lifts that end at the very same point (the parts of the Matterhorn
//    Express at Furi and Schwarzsee): both halls there would be built
//    through each other. Their wheels move a few metres along their own
//    lines until the halls stand side by side, as real ones do.
//  - the door: on whichever side the snow is nearest to the hall's floor
//    and the way is clear, with steps up to it where the snow is lower. A
//    hall high above the snow is entered below its floor, at the snow's
//    height (its stairs are inside).
// --------------------------------------------------

export interface StationDoor {
    along: number;              // metres up the line from the bottom wheel
    side: 1 | -1;               // in the right-hand wall (looking up the line), or the left
    wall: number;               // metres from the line out to that wall
    entry: number;              // how high the doorway starts (metres above the sea)
    below: boolean;             // it's under the hall's floor
    steps: number;              // how far the steps in front of it reach out (0: none)
    snow: number;               // the snow at their foot
}

// How far a lift's two wheels (bottom, top) stand from where the map has
// them: into the line, and to its right
export interface Moves { pulls: [number, number]; asides: [number, number] }
type Rebuild = (i: number, moves: Moves) => LiftLine;
type Size = (line: LiftLine) => { back: number; front: number; width: number };
interface End { i: number; line: LiftLine; top: boolean; movable: boolean }

const APART = 0.8;              // metres kept round each hall (their roofs reach out 0.6)
const PULLS = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const TRAM_ROOM = 3.1;          // from a cable car's rope to the next hall's wall: half a cabin, the roof's edge, a metre
const TOGETHER = 60;            // stations nearer than this are planned together
const STEEPNESS = 0.55;         // of the steps (metres up per metre)
const STEPS_MOST = 9;           // metres
export const UNDER_FLOOR = 3.0;  // metres between a doorway's sill and the floor over it, at least
const RISE_MOST = 3.2;          // how far above its floor a gondola station's door can start

export function planStations(lines: LiftLine[], size: Size, ground: ResortGround, rebuild: Rebuild) {
    const ends: End[] = [];
    lines.forEach((line, i) => {
        if (line.kind === 'tbar' || line.kind === 'platter') return;
        for (const top of [false, true]) ends.push({ i, line, top, movable: line.spec.enclosed });
    });
    moveApart(lines, ends, size, rebuild);
    chooseDoors(lines, size, ground);
}

// A hall's four corners, its wheel moved `pull` metres into the line
function hall({ line, top, movable }: End, size: Size, pull: number): Point[] {
    const { back, front, width } = movable ? size(line) : { back: 5, front: 9, width: line.gauge + 5 };
    const a = top ? line.length - pull : pull, inward = top ? -1 : 1, w = width / 2 + APART / 2;
    return [[-back, -w], [-back, w], [front, w], [front, -w]].map(([along, side], k): Point => {
        const p = line.at(a + inward * (along + (k < 2 ? -APART / 2 : APART / 2)), side);
        return [p.x, p.z];
    });
}

// Do two rectangles overlap? (not if there's a gap between them seen along
// one of their sides)
function overlap(a: Point[], b: Point[]): boolean {
    for (const r of [a, b]) {
        for (const k of [0, 1]) {
            const nx = r[k + 1][0] - r[k][0], nz = r[k + 1][1] - r[k][1];
            const pa = a.map(p => p[0] * nx + p[1] * nz), pb = b.map(p => p[0] * nx + p[1] * nz);
            if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
        }
    }
    return true;
}

function moveApart(lines: LiftLine[], ends: End[], size: Size, rebuild: Rebuild) {
    const wheel = (e: End) => e.line.at(e.top ? e.line.length : 0, 0);
    const near = (a: End, b: End) => { const p = wheel(a), q = wheel(b); return a.i !== b.i && Math.hypot(p.x - q.x, p.z - q.z) < TOGETHER; };
    const moves = new Map<number, Moves>();
    const movesOf = (i: number) => { let m = moves.get(i); if (!m) moves.set(i, m = { pulls: [0, 0], asides: [0, 0] }); return m; };
    const left = new Set(ends);
    for (const first of ends) {
        if (!left.delete(first)) continue;
        // everything round here
        const group = [first];
        for (let k = 0; k < group.length; k++) for (const e of left) if (near(group[k], e)) { group.push(e); left.delete(e); }
        if (group.length < 2 || !group.some(e => e.movable)) continue;
        const halls = group.map(e => (e.movable ? PULLS : [0]).map(pull => hall(e, size, pull)));
        // the moves that keep them all apart with the least moving
        let best = Infinity, choice: number[] = [];
        const chosen: number[] = [];
        const next = (k: number, cost: number) => {
            if (cost >= best) return;
            if (k === group.length) { best = cost; choice = [...chosen]; return; }
            halls[k].forEach((h, n) => {
                let extra = Math.abs(PULLS[n]) * (PULLS[n] < 0 ? 1.5 : 1);
                if (cost + extra >= best) return;
                for (let j = 0; j < k; j++) {
                    if ((group[j].movable || group[k].movable) && near(group[j], group[k]) && overlap(h, halls[j][chosen[j]])) extra += 60;
                }
                chosen[k] = n;
                next(k + 1, cost + extra);
            });
        };
        next(0, 0);
        group.forEach((e, k) => {
            const pull = PULLS[choice[k]];
            if (pull) movesOf(e.i).pulls[e.top ? 1 : 0] = pull;
        });
    }
    for (const [i, m] of moves) lines[i] = rebuild(i, m);

    // a cable car's cabins going by close beside another hall: that hall a
    // little further to the side
    for (const tram of lines) {
        if (tram.kind !== 'tram') continue;
        lines.forEach((line, i) => {
            if (line === tram || !line.spec.enclosed) return;
            for (const top of [false, true]) {
                const { front, width } = size(line), inward = top ? -1 : 1, a = (top ? line.length : 0) + inward * front / 2;
                const p = line.at(a, 0), dx = p.x - tram.bx, dz = p.z - tram.bz;
                const along = dx * tram.dirX + dz * tram.dirZ, out = dx * tram.rightX + dz * tram.rightZ;
                const same = line.dirX * tram.dirX + line.dirZ * tram.dirZ;
                if (along < 0 || along > tram.length || Math.abs(same) < 0.97) continue;
                const more = tram.gauge / 2 + TRAM_ROOM + width / 2 - Math.abs(out);
                if (more > 0 && more < 2) movesOf(i).asides[top ? 1 : 0] = more * Math.sign(out) * Math.sign(same);
            }
        });
    }
    for (const [i, m] of moves) if (m.asides[0] || m.asides[1]) lines[i] = rebuild(i, m);
}

function chooseDoors(lines: LiftLine[], size: Size, ground: ResortGround) {
    const enclosed = lines.filter(l => l.spec.enclosed);
    const halls: { line: LiftLine; top: boolean; at: Point[] }[] = [];
    for (const line of lines) {
        if (line.kind === 'tbar' || line.kind === 'platter') continue;
        for (const top of [false, true]) halls.push({ line, top, at: hall({ i: 0, line, top, movable: line.spec.enclosed }, size, 0) });
    }
    const lanes: Point[][] = [];                    // the ways in and out chosen so far
    for (const line of enclosed) {
        const { front, width } = size(line), wall = width / 2;
        const doors = [false, true].map(top => {
            const inward = top ? -1 : 1, a = top ? line.length : 0;
            const floor = line.ropeY(a) - line.spec.stationHeight;
            let best = Infinity, found: StationDoor | null = null, foundLane: Point[] = [];
            for (const side of [1, -1] as const) {
                for (let from = 4; from <= front - 2.5; from++) {
                    const along = a + inward * from;
                    const snowAt = (out: number, off = 0) => { const p = line.at(along + off, side * (wall + out)); return ground.surfaceHeight(p.x, p.z); };
                    // the doorway starts at the floor, or at the snow where that's higher
                    const highest = Math.max(...[-1.5, 0, 1.5].flatMap(off => [0, 0.6, 1.2].map(out => snowAt(out, off))));
                    const below = floor - highest > UNDER_FLOOR;
                    const entry = below ? highest + 0.03 : Math.max(floor, highest + 0.03);
                    let steps = 0;
                    if (entry - snowAt(0.4) > 0.2) {
                        while (steps < STEPS_MOST && entry - snowAt(steps) > steps * STEEPNESS) steps += 0.2;
                    }
                    // (a slope as steep as the steps: only a landing)
                    const cliff = steps >= STEPS_MOST;
                    if (cliff) steps = 1.2;
                    const snow = snowAt(steps);
                    // how good it is: few steps, not deep in the snow, a level
                    // place in front, nothing in the way
                    const rise = Math.max(0, entry - floor);
                    let bad = steps * 1.2 + rise * 1.5 + Math.abs(from - line.loadAt) * 0.12 + (side < 0 ? 0.6 : 0) + (below ? 1.5 : 0);
                    if (rise > RISE_MOST + (line.kind === 'tram' ? 4 : 0)) bad += 40;
                    if (cliff) bad += 30 + (entry - snow) * 2;
                    const long = top ? 7 : 16;
                    for (let out = 0; out < long; out += 2) {
                        const slope = Math.abs(snowAt(steps + out + 2) - snowAt(steps + out)) / 2;
                        bad += Math.max(0, slope - 0.25) * 4;
                    }
                    const lane = ([[-2.6, 0.9], [-2.6, steps + long], [2.6, steps + long], [2.6, 0.9]] as const).map(([off, out]): Point => {
                        const p = line.at(along + off, side * (wall + out));
                        return [p.x, p.z];
                    });
                    for (const h of halls) if (!(h.line === line && h.top === top) && overlap(lane, h.at)) bad += 60;
                    for (const l of lanes) if (overlap(lane, l)) bad += 25;
                    if (bad < best) { best = bad; found = { along, side, wall, entry, below, steps, snow }; foundLane = lane; }
                }
            }
            lanes.push(foundLane);
            return found!;
        });
        line.doors = [doors[0], doors[1]];
    }
}
