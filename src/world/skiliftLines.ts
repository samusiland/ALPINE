import { surfaceHeight } from './heightfield';
import { activeMap } from './maps';

// --------------------------------------------------
// T-BAR LIFTS: LAYOUT (pure maths, no graphics)
//
// A T-bar (surface lift) pulls skiers up the slope while they stand on
// their skis. A steel cable runs in a loop a few metres above the snow,
// up one side and down the other, held by single poles with a crossarm.
// Hangers clipped to the cable carry a T-shaped bar on a spring-loaded
// rope: on the way up the bar sits behind the skier's thighs, on the way
// down it's pulled up short.
// --------------------------------------------------

export const TBAR_GAUGE = 3.2;             // distance between the up and down cable
export const TBAR_CABLE_HEIGHT = 5.2;      // cable above the snow at a pole
export const TBAR_SPEED = 3;               // metres per second
export const TBAR_SPACING = 14;            // metres of cable between hangers
export const TBAR_BAR_HEIGHT = 0.72;       // the bar behind the skier's thighs
const POLE_SPACING = 70;

export interface Skilift {
    name: string;
    index: number;
    bottom: { x: number; z: number };
    top: { x: number; z: number };
    length: number;
    dir: { x: number; z: number };         // bottom -> top
    side: { x: number; z: number };        // sideways
    upSide: number;                        // which side the skiers are pulled up on (+1 / -1)
    heading: number;                       // degrees (0 = downhill +z) going up
    poles: number[];                       // distances of the poles from the bottom
}

function makeSkilift(definition: typeof activeMap.skilifts[number], index: number): Skilift {
    const { bottom, top } = definition;
    const dx = top.x - bottom.x, dz = top.z - bottom.z;
    const length = Math.hypot(dx, dz);
    const dir = { x: dx / length, z: dz / length };
    const side = { x: -dir.z, z: dir.x };

    const poles: number[] = [];
    const count = Math.max(1, Math.round((length - 30) / POLE_SPACING));
    for (let i = 0; i <= count; i++) poles.push(15 + (length - 30) * (i / count));

    return {
        name: definition.name,
        index,
        bottom, top, length, dir, side,
        // (the skiers go up on the side away from the cable's return)
        upSide: 1,
        heading: Math.atan2(dir.x, dir.z) * 180 / Math.PI,
        poles
    };
}

export const skilifts: Skilift[] = activeMap.skilifts.map(makeSkilift);

// A point `distance` metres up the lift, `across` metres to the side
export function skiliftPoint(lift: Skilift, distance: number, across = 0): { x: number; z: number } {
    return {
        x: lift.bottom.x + lift.dir.x * distance + lift.side.x * across,
        z: lift.bottom.z + lift.dir.z * distance + lift.side.z * across
    };
}

// Where a point is relative to a lift: along it and to the side
export function relativeToSkilift(lift: Skilift, x: number, z: number): { along: number; across: number } {
    const dx = x - lift.bottom.x, dz = z - lift.bottom.z;
    return { along: dx * lift.dir.x + dz * lift.dir.z, across: dx * lift.side.x + dz * lift.side.z };
}

// Is a point near any T-bar line (for keeping trees and poles away)?
export function nearSkilift(x: number, z: number, margin: number): boolean {
    for (const lift of skilifts) {
        const { along, across } = relativeToSkilift(lift, x, z);
        if (along > -20 && along < lift.length + 20 && Math.abs(across) < margin) return true;
    }
    return false;
}

// Height of the cable `distance` up the lift (it sags between the poles)
export function cableHeight(lift: Skilift, distance: number, across: number): number {
    const stops = [0, ...lift.poles, lift.length];
    let i = 0;
    while (i < stops.length - 2 && stops[i + 1] < distance) i++;
    const a = stops[i], b = stops[i + 1];
    const t = Math.max(0, Math.min(1, (distance - a) / Math.max(1, b - a)));
    const pa = skiliftPoint(lift, a, across), pb = skiliftPoint(lift, b, across);
    const ya = surfaceHeight(pa.x, pa.z) + TBAR_CABLE_HEIGHT;
    const yb = surfaceHeight(pb.x, pb.z) + TBAR_CABLE_HEIGHT;
    const sag = 0.00012 * (b - a) * (b - a);
    return ya + (yb - ya) * t - 4 * sag * t * (1 - t);
}
