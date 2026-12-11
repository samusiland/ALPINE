import type { MeshBuilder, Vec3Tuple } from './meshBuilder';

// --------------------------------------------------
// SKIER DETAILS
// The fine shapes that make the skier look real: fabric folds sculpted
// into the clothes, and the gloved hands wrapped around the poles.
// (skier.ts builds the body and moves it; this file only makes shapes.)
//
// Angles around a body part follow the tube builder: 0 = towards +x
// (the skier's left), PI/2 = towards +z (the front).
// --------------------------------------------------

const TAU = Math.PI * 2;

// 1 in the middle, fading smoothly to 0 at `width` away
export function bump(distance: number, width: number): number {
    return Math.exp(-(distance * distance) / (width * width));
}

// 1 between `from` and `to`, fading out softly over `soft` at both ends
export function between(t: number, from: number, to: number, soft: number): number {
    const a = Math.max(0, Math.min(1, (t - from) / soft + 0.5));
    const b = Math.max(0, Math.min(1, (to - t) / soft + 0.5));
    return a * a * (3 - 2 * a) * b * b * (3 - 2 * b);
}

// Shortest difference between two angles
function angleDifference(a: number, b: number): number {
    return ((a - b + Math.PI * 3) % TAU) - Math.PI;
}

// An irregular wobble around a tube, so folds never run perfectly straight
function wobble(angle: number, seed: number): number {
    return Math.sin(angle * 2 + seed) * 0.6 + Math.sin(angle * 5 + seed * 2.3) * 0.28 + Math.sin(angle * 9 + seed * 0.7) * 0.12;
}

// Cross-section of a fold: a soft rounded ridge with a shallower crease
function foldShape(phase: number): number {
    const s = Math.sin(phase * TAU);
    return s > 0 ? s * s : s * 0.4;
}

// Moves a point straight out from (or into, if negative) a vertical
// axis through (cx, cz)
export function pushOut(x: number, y: number, z: number, cx: number, cz: number, amount: number): Vec3Tuple {
    const dx = x - cx, dz = z - cz;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) return [x, y, z];
    return [x + (dx / length) * amount, y, z + (dz / length) * amount];
}

// A band of fabric bunching up (behind a bent knee, at an elbow, where
// pants stack on the boots...)
export interface FoldBand {
    from: number;           // height range of the folds
    to: number;
    period: number;         // distance between folds
    depth: number;          // how far the folds stand out (metres)
    facing?: number;        // folds strongest on this side (angle), all round if left out
    spread?: number;        // how far round from `facing` they reach (radians)
    seed: number;
}

// Long soft wrinkles running along a tube (fabric hanging/draping)
export interface Drape {
    depth: number;
    count: number;          // wrinkles around the tube
    seed: number;
}

// A sculpting function for tube-shaped clothing standing along y
export function clothFolds(bands: FoldBand[], drape: Drape | null, cx = 0, cz = 0) {
    return (x: number, y: number, z: number): Vec3Tuple => {
        const angle = Math.atan2(z - cz, x - cx);
        let out = 0;

        for (const band of bands) {
            const inside = between(y, band.from, band.to, band.period);
            if (inside <= 0) continue;
            const side = band.facing === undefined ? 1 : bump(angleDifference(angle, band.facing), band.spread ?? 1.2);
            const strength = 0.55 + 0.45 * Math.sin(angle * 3 + band.seed);
            const phase = (y - band.from) / band.period + 0.35 * wobble(angle, band.seed);
            out += band.depth * inside * side * strength * foldShape(phase);
        }

        if (drape) {
            const along = 0.5 + 0.5 * Math.sin(y * 5 + drape.seed * 1.3);
            out += drape.depth * along * Math.sin(drape.count * angle + 1.7 * Math.sin(y * 9 + drape.seed) + drape.seed);
        }

        return pushOut(x, y, z, cx, cz, out);
    };
}

// ---------- GLOVES ----------
// The hand holds the pole like a hammer: the grip lies in the palm,
// four fingers curl round the front of it and the thumb wraps over the
// inside. Built around the pole's grip (the grip runs along y), so the
// fist turns with the pole.
//   side: +1 left hand, -1 right hand (outwards is +side along x)

export function buildFist(b: MeshBuilder, side: number) {
    const s = side;

    // Back of the hand and palm: a padded mass on the outside of the grip
    b.addEllipsoid([s * 0.024, -0.018, -0.004], [0.031, 0.052, 0.045], { sides: 18, stacks: 12 });
    // Padded knuckle guard on the back of the hand
    b.addEllipsoid([s * 0.045, -0.012, 0.012], [0.011, 0.04, 0.026], { sides: 12, stacks: 8 });

    // Four fingers, index on top, little finger smallest and lowest
    const fingers = [
        { y: 0.014, radius: 0.0118, reach: 1.0 },
        { y: -0.008, radius: 0.0122, reach: 1.0 },
        { y: -0.03, radius: 0.0118, reach: 0.96 },
        { y: -0.05, radius: 0.0104, reach: 0.88 }
    ];
    for (const finger of fingers) {
        const r = finger.reach;
        const path: Vec3Tuple[] = [
            [s * 0.03, finger.y + 0.002, 0.024],               // knuckle
            [s * 0.012, finger.y, 0.035 * r],                  // first bend, in front of the grip
            [-s * 0.012, finger.y - 0.001, 0.03 * r],
            [-s * 0.028, finger.y - 0.002, 0.012 * r],         // round the inside of the grip
            [-s * 0.029, finger.y - 0.003, -0.006 * r]         // fingertip, back towards the palm
        ];
        b.addTube(path, finger.radius, 10);
        b.addEllipsoid(path[path.length - 1], [finger.radius, finger.radius, finger.radius], { sides: 10, stacks: 6 });
    }

    // Thumb: from the palm, over the inside of the grip, resting on the
    // index and middle fingers
    const thumb: Vec3Tuple[] = [
        [s * 0.012, 0.012, -0.03],
        [-s * 0.012, 0.022, -0.028],
        [-s * 0.034, 0.018, -0.008],
        [-s * 0.033, 0.008, 0.012]
    ];
    b.addTube(thumb, 0.0128, 10);
    b.addEllipsoid(thumb[thumb.length - 1], [0.0128, 0.0128, 0.0128], { sides: 10, stacks: 6 });

    // The wrist, joining the fist to the glove's cuff
    b.addEllipsoid([s * 0.006, 0.042, -0.004], [0.04, 0.034, 0.042], { sides: 16, stacks: 10 });
}

// The pole strap: out of the top of the grip, snug round the back of
// the wrist (over the glove) and back into the grip
export function buildPoleStrap(b: MeshBuilder, side: number) {
    const s = side;
    const path: Vec3Tuple[] = [[0, 0.066, 0.01], [s * 0.012, 0.074, 0.04]];
    for (let i = 0; i <= 8; i++) {
        // half way round the outside of the wrist, front to back
        const angle = Math.PI / 2 - s * (i / 8) * Math.PI;
        path.push([Math.cos(angle) * 0.058, 0.078 + Math.sin((i / 8) * Math.PI) * 0.006, Math.sin(angle) * 0.056]);
    }
    path.push([s * 0.012, 0.074, -0.04], [0, 0.066, -0.01]);
    b.addTube(path, 0.0035, 6);
}
