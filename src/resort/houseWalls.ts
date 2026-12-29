import { setWallFinder, type TreeTrunk } from '../world/obstacles';
import { setCameraWalls } from '../camera';
import type { Point } from './types.ts';

// --------------------------------------------------
// THE HOUSES' WALLS
// Where each house of the village really stands: its outline on the map,
// how high its walls go and the shape of its roof (resortVillage.ts puts
// them in as it builds the houses). For:
//  - you: no walking or skiing through a wall. (The circles that keep
//    lamps, people and cars clear of a house leave its corners open.)
//  - the camera: it never goes into a house.
// Both for the same reason: a house's walls are only drawn from outside,
// so from inside you'd look straight out through them.
// --------------------------------------------------

export interface House {
    outline: Point[];
    wallTop: number;            // metres above the sea
    eaves: number;              // how far the roof reaches out over the walls (m)
    slope: number;              // how steep the roof is (metres down per metre out)
    // a pitched roof: its middle, the way across it and how far to its
    // edge there (without: a flat roof, sloping only at its eaves)
    ridge?: { cx: number; cz: number; vx: number; vz: number; halfWidth: number };
}

interface Filed { house: House; x0: number; z0: number; x1: number; z1: number }

const CELL = 24;                // metres
const cells = new Map<number, Filed[]>();
const cellOf = (x: number, z: number) => (Math.floor(x / CELL) + 5000) * 10000 + Math.floor(z / CELL) + 5000;
const AROUND = 1.6;             // each house is filed under the squares this far round it
const ROOF_THICK = 0.46;        // boards, slabs and the snow on them (m)

export function addHouse(house: House) {
    const filed: Filed = { house, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
    for (const [x, z] of house.outline) {
        filed.x0 = Math.min(filed.x0, x - AROUND); filed.x1 = Math.max(filed.x1, x + AROUND);
        filed.z0 = Math.min(filed.z0, z - AROUND); filed.z1 = Math.max(filed.z1, z + AROUND);
    }
    for (let cx = Math.floor(filed.x0 / CELL); cx <= Math.floor(filed.x1 / CELL); cx++) {
        for (let cz = Math.floor(filed.z0 / CELL); cz <= Math.floor(filed.z1 / CELL); cz++) {
            const key = cellOf((cx + 0.5) * CELL, (cz + 0.5) * CELL);
            const list = cells.get(key);
            if (list) list.push(filed); else cells.set(key, [filed]);
        }
    }
}

// The wall nearest to a point: where on it, which way is out, and how
// far you are outside it (below 0: inside the house)
interface Wall { x: number; z: number; nx: number; nz: number; outside: number }

function nearestWall(outline: Point[], x: number, z: number, blocked?: (x: number, z: number) => boolean): Wall | null {
    let inside = false, best = Infinity, area = 0;
    let bx = 0, bz = 0, ex = 0, ez = 0;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
        const [ax, az] = outline[j], [cx, cz] = outline[i];
        const sx = cx - ax, sz = cz - az;
        area += ax * cz - cx * az;
        if ((az > z) !== (cz > z) && x < sx * (z - az) / sz + ax) inside = !inside;
        const lengthSq = sx * sx + sz * sz;
        if (lengthSq < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / lengthSq));
        const px = ax + sx * t, pz = az + sz * t, d = Math.hypot(x - px, z - pz);
        if (d >= best) continue;
        const length = Math.sqrt(lengthSq);
        // (a wall with a house on both sides of it isn't a way out)
        if (blocked && blocked(px + sz / length * 0.5, pz - sx / length * 0.5) && blocked(px - sz / length * 0.5, pz + sx / length * 0.5)) continue;
        best = d; bx = px; bz = pz;
        ex = sz / length; ez = -sx / length;
    }
    if (best === Infinity) return null;
    // (straight out from the wall; round a corner, out from the corner)
    const turn = area > 0 ? 1 : -1;
    let nx = ex * turn, nz = ez * turn;
    if (best > 0.01) {
        const way = inside ? -1 : 1;
        nx = (x - bx) / best * way; nz = (z - bz) / best * way;
    }
    return { x: bx, z: bz, nx, nz, outside: inside ? -best : best };
}

// ---------- EVERYBODY ELSE ----------
// (people, taxis: they're on ways that are kept out of buildings from the
// start, see keepOut.ts)

// Buildings that aren't houses (the lifts' stations): you may go in, by
// their doors, but nobody's way leads through them
const solids: { outline: Point[]; x0: number; z0: number; x1: number; z1: number }[] = [];
export function addSolid(outline: Point[]) {
    const xs = outline.map(p => p[0]), zs = outline.map(p => p[1]);
    solids.push({ outline, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
}

// Is a spot in a building, or nearer than `room` metres to one? (room: up to 1.6)
export function inBuilding(x: number, z: number, room: number): boolean {
    for (const f of housesAt(x, z)) if (inBox(f, x, z) && nearestWall(f.house.outline, x, z)!.outside < room) return true;
    for (const s of solids) {
        if (x > s.x0 - room && x < s.x1 + room && z > s.z0 - room && z < s.z1 + room && nearestWall(s.outline, x, z)!.outside < room) return true;
    }
    return false;
}

const housesAt = (x: number, z: number) => cells.get(cellOf(x, z)) ?? [];
const inBox = (f: Filed, x: number, z: number) => x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1;

// ---------- YOU ----------
// The wall you're touching (or have gone through: out of it again; in a
// row of houses not out of one into the next)
setWallFinder((x, z, radius): TreeTrunk | null => {
    for (const f of housesAt(x, z)) {
        if (!inBox(f, x, z)) continue;
        let wall = nearestWall(f.house.outline, x, z)!;
        if (!wall || wall.outside >= radius) continue;
        if (wall.outside < 0) {
            wall = nearestWall(f.house.outline, x, z, (px, pz) => housesAt(px, pz).some(other =>
                inBox(other, px, pz) && nearestWall(other.house.outline, px, pz)!.outside < 0)) ?? wall;
        }
        return { x: wall.x, z: wall.z, radius: 0, name: 'house', out: [wall.nx, wall.nz] };
    }
    return null;
});

// ---------- THE CAMERA ----------
const CLEAR = 0.3;              // metres it keeps from a wall
const STEP = 0.2;               // how finely its way is checked (m)

// The top of the roof above a point (`outside`: metres outside the walls)
function roofTop(house: House, x: number, z: number, outside: number): number {
    const r = house.ridge;
    const down = r ? Math.abs((x - r.cx) * r.vx + (z - r.cz) * r.vz) - r.halfWidth : Math.max(0, outside);
    return house.wallTop - down * house.slope + ROOF_THICK;
}

function inHouse(house: House, x: number, y: number, z: number): boolean {
    const outside = nearestWall(house.outline, x, z)!.outside;
    if (outside >= Math.max(CLEAR, house.eaves)) return false;
    const top = roofTop(house, x, z, outside);
    if (y > top + CLEAR) return false;
    return outside < CLEAR || y > top - ROOF_THICK - CLEAR;     // (beside the wall: only the eaves above you)
}

// How much of the way from a to b (0..1) is clear of houses
function clearWay(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const near = new Set<Filed>();
    for (let k = 0; k <= 4; k++) for (const f of housesAt(ax + (bx - ax) * k / 4, az + (bz - az) * k / 4)) near.add(f);
    if (!near.size) return 1;
    const solid = (t: number) => {
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
        for (const f of near) if (inBox(f, x, z) && inHouse(f.house, x, y, z)) return true;
        return false;
    };
    if (solid(0)) return 1;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay, bz - az) / STEP));
    for (let i = 1; i <= steps; i++) {
        if (!solid(i / steps)) continue;
        let clear = (i - 1) / steps, hit = i / steps;
        for (let k = 0; k < 5; k++) { const middle = (clear + hit) / 2; if (solid(middle)) hit = middle; else clear = middle; }
        return clear;
    }
    return 1;
}

setCameraWalls(clearWay, (x, z) => housesAt(x, z).some(f => inBox(f, x, z)));
