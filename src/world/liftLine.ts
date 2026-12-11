import {
    surfaceHeight,
    smoothStep,
    distanceOffPiste,
    LIFT_BOTTOM,
    LIFT_TOP
} from './heightfield';

// --------------------------------------------------
// CHAIRLIFT LAYOUT (pure maths, no graphics)
//
// The lift is a straight line from the bottom station (in the finish
// area) to the top station (beside the snowpark). A steel rope runs in
// a loop: up one side, round a big wheel ("bullwheel") at the top,
// down the other side and round the bullwheel at the bottom.
//
// Towers hold the rope up. Their heights are chosen so the chairs
// (with a skier's dangling skis) always clear the snow, and they are
// never placed on the piste. Between towers the rope sags a little.
// --------------------------------------------------

export const GAUGE = 5.2;                 // distance between the up and down rope
export const HANGER_LENGTH = 2.4;         // from the rope down to the seat
export const STATION_ROPE_HEIGHT = 2.95;  // rope above the snow in a station (seat at knee height)
export const ROPE_SPEED = 5;              // metres per second (a modern lift)
const STATION_SHEAVE = 12;                // the rope stays level this far out of each station
const TOWER_SPACING = 110;
const MIN_TOWER_HEIGHT = 9;
const MAX_TOWER_HEIGHT = 24;
export const SHEAVE_LIFT = 0.35;                // rope sits this far above the tower's crossarm
const CLEARANCE = 6.5;                    // rope height above the snow between towers
const SAG = 0.00007;                      // rope sag per metre² of span

// ---------- THE LINE ----------

// Maps without a chairlift get a short dummy line far away, which is
// never built (HAS_LIFT = false)
export const HAS_LIFT = LIFT_BOTTOM !== null && LIFT_TOP !== null;
const BOTTOM = LIFT_BOTTOM ?? { x: 20000, z: 100 };
const TOP = LIFT_TOP ?? { x: 20000, z: 0 };

const lineX = TOP.x - BOTTOM.x;
const lineZ = TOP.z - BOTTOM.z;
export const LIFT_LENGTH = Math.hypot(lineX, lineZ);

// Direction from the bottom to the top, and sideways (+x side of the line)
export const LIFT_DIR = { x: lineX / LIFT_LENGTH, z: lineZ / LIFT_LENGTH };
export const LIFT_SIDE = { x: -LIFT_DIR.z, z: LIFT_DIR.x };

// The chairs go up on the side closest to the piste
export const UP_SIDE = LIFT_SIDE.x > 0 ? -1 : 1;

// Heading (degrees, 0 = downhill +z) of the line going up
export const LIFT_HEADING = Math.atan2(LIFT_DIR.x, LIFT_DIR.z) * 180 / Math.PI;

// A point on the line, `distance` metres from the bottom station,
// `side` metres to the side
export function linePoint(distance: number, side = 0): { x: number; z: number } {
    return {
        x: BOTTOM.x + LIFT_DIR.x * distance + LIFT_SIDE.x * side,
        z: BOTTOM.z + LIFT_DIR.z * distance + LIFT_SIDE.z * side
    };
}

// How far a point is from the lift line (sideways), and along it
export function distanceFromLiftLine(x: number, z: number): { side: number; along: number } {
    const dx = x - BOTTOM.x;
    const dz = z - BOTTOM.z;
    const along = dx * LIFT_DIR.x + dz * LIFT_DIR.z;
    const side = dx * LIFT_SIDE.x + dz * LIFT_SIDE.z;
    return { side, along };
}

function onPiste(x: number, z: number, margin: number): boolean {
    return distanceOffPiste(x, z) < margin;
}

// ---------- ROPE SUPPORTS (stations and towers) ----------

export interface Support {
    distance: number;       // along the line from the bottom station
    ground: number;         // snow height there
    ropeHeight: number;     // rope height above the snow
    isTower: boolean;
}

function planSupports(): Support[] {
    const supports: Support[] = [];
    const add = (distance: number, isTower: boolean) => {
        const p = linePoint(distance);
        supports.push({ distance, ground: surfaceHeight(p.x, p.z), ropeHeight: isTower ? MIN_TOWER_HEIGHT + SHEAVE_LIFT : STATION_ROPE_HEIGHT, isTower });
    };

    // Both stations: the bullwheel and a level stretch of rope for getting on/off
    add(0, false);
    add(STATION_SHEAVE, false);

    // Towers spread evenly in between, moved a little if one would stand on the piste
    const first = 40;
    const last = LIFT_LENGTH - 40;
    const count = Math.ceil((last - first) / TOWER_SPACING);

    for (let i = 0; i <= count; i++) {
        let distance = first + (last - first) * (i / count);

        for (const shift of [0, 6, -6, 12, -12, 18, -18, 25, -25, 32, -32, 40, -40, 48, -48, 56, -56, 64, -64, 72, -72, 80, -80]) {
            const p = linePoint(distance + shift);
            const sideA = linePoint(distance + shift, GAUGE);
            const sideB = linePoint(distance + shift, -GAUGE);
            if (!onPiste(p.x, p.z, 6) && !onPiste(sideA.x, sideA.z, 3) && !onPiste(sideB.x, sideB.z, 3)) {
                distance += shift;
                break;
            }
        }
        add(distance, true);
    }

    add(LIFT_LENGTH - STATION_SHEAVE, false);
    add(LIFT_LENGTH, false);

    // Raise towers until the rope clears the snow along every span
    for (let pass = 0; pass < 40; pass++) {
        let changed = false;

        for (let i = 0; i < supports.length - 1; i++) {
            const a = supports[i], b = supports[i + 1];

            for (let k = 1; k < 30; k++) {
                const t = k / 30;
                const distance = a.distance + (b.distance - a.distance) * t;
                const p = linePoint(distance);
                const rope = ropeHeightBetween(a, b, t);

                // Near the stations the chairs come down to the snow on purpose
                const fromStation = Math.min(distance, LIFT_LENGTH - distance);
                const needed = CLEARANCE * smoothStep((fromStation - STATION_SHEAVE) / 30);
                const shortBy = needed - (rope - surfaceHeight(p.x, p.z));

                if (shortBy > 0.05) {
                    for (const [support, weight] of [[a, 1 - t], [b, t]] as [Support, number][]) {
                        if (support.isTower && support.ropeHeight < MAX_TOWER_HEIGHT) {
                            support.ropeHeight = Math.min(MAX_TOWER_HEIGHT, support.ropeHeight + shortBy * (0.3 + weight) + 0.1);
                            changed = true;
                        }
                    }
                }
            }
        }

        if (!changed) break;
    }

    return supports;
}

// Rope height (world y) a fraction t of the way from support a to b, with sag
function ropeHeightBetween(a: Support, b: Support, t: number): number {
    const span = b.distance - a.distance;
    const sag = SAG * span * span;
    return (a.ground + a.ropeHeight) * (1 - t) + (b.ground + b.ropeHeight) * t - 4 * sag * t * (1 - t);
}

export const supports = planSupports();

// ---------- THE ROPE LOOP ----------
// The path every chair follows, stored as evenly spaced points
// (every half metre) so a chair's position can be looked up quickly.

const SAMPLE_SPACING = 0.5;

function buildLoopPath(): { path: [number, number, number][]; upCount: number } {
    const path: [number, number, number][] = [];
    const wheelRadius = GAUGE / 2;

    // One side of the loop, from the bottom to the top (sign = which side)
    const side = (sign: number) => {
        const points: [number, number, number][] = [];
        for (let i = 0; i < supports.length - 1; i++) {
            const a = supports[i], b = supports[i + 1];
            const steps = Math.max(1, Math.ceil((b.distance - a.distance) / 2));
            for (let k = 0; k < steps; k++) {
                const t = k / steps;
                const p = linePoint(a.distance + (b.distance - a.distance) * t, sign * wheelRadius);
                points.push([p.x, ropeHeightBetween(a, b, t), p.z]);
            }
        }
        const end = supports[supports.length - 1];
        const p = linePoint(end.distance, sign * wheelRadius);
        points.push([p.x, end.ground + end.ropeHeight, p.z]);
        return points;
    };

    // Half a turn round a bullwheel
    const wheel = (distance: number, ground: number, fromSign: number, beyond: number) => {
        const points: [number, number, number][] = [];
        for (let k = 1; k < 24; k++) {
            const angle = (k / 24) * Math.PI;
            const across = fromSign * wheelRadius * Math.cos(angle);
            const along = beyond * wheelRadius * Math.sin(angle);
            const p = linePoint(distance + along, across);
            points.push([p.x, ground + STATION_ROPE_HEIGHT, p.z]);
        }
        return points;
    };

    const bottom = supports[0];
    const top = supports[supports.length - 1];

    path.push(...side(UP_SIDE));                                  // up
    const upCount = path.length;
    path.push(...wheel(top.distance, top.ground, UP_SIDE, 1));    // round the top wheel
    path.push(...side(-UP_SIDE).reverse());                       // down
    path.push(...wheel(bottom.distance, bottom.ground, -UP_SIDE, -1)); // round the bottom wheel

    return { path, upCount };
}

const loop = buildLoopPath();
export const ropePath = loop.path;

const samples = (() => {
    // Total length of the loop
    const cumulative = [0];
    for (let i = 1; i <= ropePath.length; i++) {
        const a = ropePath[i - 1], b = ropePath[i % ropePath.length];
        cumulative.push(cumulative[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
    }
    const length = cumulative[cumulative.length - 1];
    const count = Math.floor(length / SAMPLE_SPACING);
    const x = new Float32Array(count), y = new Float32Array(count), z = new Float32Array(count);
    const heading = new Float32Array(count);

    let segment = 0;
    for (let i = 0; i < count; i++) {
        const s = i * SAMPLE_SPACING;
        while (cumulative[segment + 1] < s) segment++;
        const a = ropePath[segment], b = ropePath[(segment + 1) % ropePath.length];
        const t = (s - cumulative[segment]) / Math.max(1e-6, cumulative[segment + 1] - cumulative[segment]);
        x[i] = a[0] + (b[0] - a[0]) * t;
        y[i] = a[1] + (b[1] - a[1]) * t;
        z[i] = a[2] + (b[2] - a[2]) * t;
        heading[i] = Math.atan2(b[0] - a[0], b[2] - a[2]) * 180 / Math.PI;
    }

    return { length: count * SAMPLE_SPACING, count, x, y, z, heading };
})();

export const LOOP_LENGTH = samples.length;

// Length of the up side, from the bottom bullwheel to the top one
const upSideLength = (() => {
    let total = 0;
    for (let i = 1; i < loop.upCount; i++) {
        const a = ropePath[i - 1], b = ropePath[i];
        total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    }
    return total;
})();

// Where skiers get on (just out of the bottom station) and off (at the top)
export const LOAD_POSITION = 4;
export const UNLOAD_POSITION = upSideLength - 5;

export interface RopePoint {
    x: number;
    y: number;
    z: number;
    heading: number;        // direction of travel (degrees, 0 = +z)
}

// Position on the rope loop, `s` metres from the bottom station's loading side
export function ropePointAt(s: number, out: RopePoint): RopePoint {
    const wrapped = ((s % samples.length) + samples.length) % samples.length;
    const position = wrapped / SAMPLE_SPACING;
    const i = Math.floor(position) % samples.count;
    const j = (i + 1) % samples.count;
    const t = position - Math.floor(position);

    out.x = samples.x[i] + (samples.x[j] - samples.x[i]) * t;
    out.y = samples.y[i] + (samples.y[j] - samples.y[i]) * t;
    out.z = samples.z[i] + (samples.z[j] - samples.z[i]) * t;

    let turn = samples.heading[j] - samples.heading[i];
    turn = ((turn + 540) % 360) - 180;
    out.heading = samples.heading[i] + turn * t;
    return out;
}
