import { settings } from '../settings';
import { megaLandingSlope, MEGA_LANDING_LENGTH, MEGA_LIP_ANGLE } from './megaLanding';

// --------------------------------------------------
// MAPS
//
// Every map is described by a few shape functions and lists:
//   steepness(z)  how steep the slope is going downhill (0.18 ≈ 10°;
//                 negative = uphill)
//   centerX(z)    where the middle of the piste is (it can wind)
//   halfWidth(z)  half the width of the groomed piste
//   relief(z)     0 = perfectly smooth groomed snow, 1 = natural rolls
//   ramps         snowpark jumps
//   features      rails and boxes (Snowpark map)
//   lift          chairlift stations, or null for no lift
//
// The terrain, physics, trees and lift are all built from these, so a
// new map only needs a new entry here.
// --------------------------------------------------

export type MapId = 'mountain' | 'chill' | 'park' | 'mega';

// A snowpark jump: kicker, lip, a dug-out landing, run-out
export interface JumpRamp {
    x: number;              // centre of the jump, from the middle of the piste
    lip: number;            // z position of the take-off edge
    height: number;         // how high the lip is above the normal slope
    kickerLength: number;   // length of the ramp up to the lip
    landingDepth: number;   // how far the landing is dug below the normal slope
    landingLength: number;
    runoutLength: number;
    width: number;          // half-width of the jump
    entryOnly?: boolean;    // just a small ramp up onto a rail or box (no landing)
}

// A rail or box to slide along. It runs straight down the slope and
// follows the snow, `height` above it.
export interface ParkFeature {
    kind: 'rail' | 'box';
    x: number;              // from the middle of the piste
    z: number;              // where it starts
    length: number;
    height: number;         // top above the snow
    width: number;          // full width of the sliding surface
    // Shape along its length: [fraction 0..1, height above the snow].
    // Leave out for a flat feature at `height` the whole way.
    profile?: [number, number][];
    name?: string;          // e.g. 'KINKED RAIL' (used in the trick name)
}

export interface GameMap {
    id: MapId;
    name: string;
    description: string;
    runStartZ: number;
    runEndZ: number;        // the finish line
    steepness(z: number): number;
    centerX(z: number): number;
    halfWidth(z: number): number;
    relief(z: number): number;
    ramps: JumpRamp[];
    features: ParkFeature[];
    lift: { bottom: { x: number; z: number }; top: { x: number; z: number } } | null;
    forestDensity: number;  // 1 = normal
}

function smoothStep(t: number): number {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

// A flat finish area that rises a little at the very end, so skiers
// stop near the chairlift
function withFinish(steepness: number, z: number, finishZ: number): number {
    steepness = lerp(steepness, 0.03, smoothStep((z - (finishZ - 100)) / 150));
    return lerp(steepness, -0.08, smoothStep((z - (finishZ + 90)) / 60));
}

// A jump designed and tested for a 10° slope (see the Mountain park)
function parkJump(x: number, lip: number, height: number, kickerLength: number, width: number): JumpRamp {
    return { x, lip, height, kickerLength, landingDepth: 3, landingLength: 55, runoutLength: 15, width };
}

const PARK_SLOPE = 0.176;   // 10°, the slope the jumps were designed for

// --------------------------------------------------
// 1. MOUNTAIN RUN: a long winding run with a small park at the top
// --------------------------------------------------

const MOUNTAIN_PARK_END = 320;

const mountain: GameMap = {
    id: 'mountain',
    name: 'Mountain Run',
    description: 'A 3 km run down the mountain: park jumps at the top, steep pitches, a chairlift back up.',
    runStartZ: -40,
    runEndZ: 2900,
    steepness(z) {
        const mountainSlope = 0.27 + 0.10 * Math.sin(z * 0.0045 + 1.3) + 0.05 * Math.sin(z * 0.013);
        const steepness = lerp(PARK_SLOPE, mountainSlope, smoothStep((z - MOUNTAIN_PARK_END - 10) / 150));
        return withFinish(steepness, z, 2900);
    },
    centerX(z) {
        const blend = smoothStep((z - MOUNTAIN_PARK_END) / 250);
        if (blend === 0) return 0;
        const u = z - MOUNTAIN_PARK_END;
        return blend * (85 * Math.sin(u * 0.0032) + 35 * Math.sin(u * 0.0081 + 0.6));
    },
    halfWidth(z) {
        const mountainWidth = 30 + 8 * Math.sin(z * 0.006 + 1);
        const width = lerp(55, mountainWidth, smoothStep((z - MOUNTAIN_PARK_END) / 150));
        return width + 30 * smoothStep((z - 2880) / 100);   // finish area opens out
    },
    relief(z) {
        return smoothStep((z - MOUNTAIN_PARK_END - 10) / 150);
    },
    ramps: [
        parkJump(-25, 26, 1.5, 8, 6),
        parkJump(16, 100, 2.0, 11, 7),
        parkJump(-18, 162, 3.0, 14, 8),
        parkJump(27, 238, 2.0, 11, 9)
    ],
    features: [],
    lift: { bottom: { x: 155, z: 2960 }, top: { x: 72, z: -70 } },
    forestDensity: 1
};

// --------------------------------------------------
// 2. CHILL PISTE: wide, gentle and long, for cruising
// --------------------------------------------------

const chill: GameMap = {
    id: 'chill',
    name: 'Chill Piste',
    description: 'A wide, gentle cruiser through the forest. Perfect for carving and enjoying the view.',
    runStartZ: 0,
    runEndZ: 1800,
    steepness(z) {
        const slope = 0.15 + 0.04 * Math.sin(z * 0.006 + 0.4) + 0.02 * Math.sin(z * 0.017);
        return withFinish(lerp(0.12, slope, smoothStep(z / 120)), z, 1800);
    },
    centerX(z) {
        const blend = smoothStep(z / 200);
        return blend * (55 * Math.sin(z * 0.0026) + 18 * Math.sin(z * 0.0071 + 1.1));
    },
    halfWidth(z) {
        return 48 + 10 * Math.sin(z * 0.004 + 2) + 25 * smoothStep((z - 1780) / 100);
    },
    relief() {
        return 0.45;
    },
    ramps: [],
    features: [],
    lift: { bottom: { x: 108, z: 1860 }, top: { x: 75, z: -40 } },
    forestDensity: 1.15
};

// --------------------------------------------------
// 3. SNOWPARK: three lines of features on an even 10° slope
//    left:   boxes        middle: jumps        right: rails
// --------------------------------------------------

// Real park features come in a few classic shapes. Each is a height
// profile above the snow: [fraction along it, height].
type Shape = 'flat' | 'down' | 'flatdown' | 'kink' | 'rainbow';

function shapeProfile(shape: Shape, height: number): [number, number][] {
    const low = 0.4;   // how high the end of a down feature is
    switch (shape) {
        case 'flat': return [[0, height], [1, height]];
        case 'down': return [[0, height], [1, low]];
        case 'flatdown': return [[0, height], [0.4, height], [1, low]];
        case 'kink': return [[0, height], [0.3, height], [0.65, low + 0.1], [1, low + 0.1]];
        case 'rainbow': {
            // an arch: starts low, rises in the middle, ends low
            const points: [number, number][] = [];
            for (let i = 0; i <= 10; i++) points.push([i / 10, height + 0.7 * Math.sin((Math.PI * i) / 10)]);
            return points;
        }
    }
}

const SHAPE_NAMES: Record<Shape, string> = {
    flat: '', down: 'DOWN', flatdown: 'FLAT-DOWN', kink: 'KINKED', rainbow: 'RAINBOW'
};

interface Jib { kind: 'rail' | 'box'; shape: Shape; length: number; height: number; width?: number }

const rail = (shape: Shape, length: number, height: number): Jib => ({ kind: 'rail', shape, length, height });
const box = (shape: Shape, length: number, height: number, width: number): Jib => ({ kind: 'box', shape, length, height, width });

const JIB_GAP = 14;        // metres of snow between one feature and the next ramp
const PARK_JIBS_END = 680;

// Fills one lane of the park with features, one after another,
// repeating the pattern until the lane is full
function jibLane(x: number, firstZ: number, pattern: Jib[]): ParkFeature[] {
    const features: ParkFeature[] = [];
    let z = firstZ;
    for (let i = 0; z < PARK_JIBS_END; i++) {
        const jib = pattern[i % pattern.length];
        features.push(makeFeature(jib, x, z));
        const next = pattern[(i + 1) % pattern.length];
        z += jib.length + JIB_GAP + entryLength(next.height);
    }
    return features;
}

function makeFeature(jib: Jib, x: number, z: number): ParkFeature {
    const shapeName = SHAPE_NAMES[jib.shape];
    return {
        kind: jib.kind,
        x, z,
        length: jib.length,
        height: jib.height,
        width: jib.kind === 'rail' ? 0.1 : jib.width ?? 1,
        profile: shapeProfile(jib.shape, jib.height),
        name: `${shapeName ? shapeName + ' ' : ''}${jib.kind === 'rail' ? 'RAIL' : 'BOX'}`
    };
}

function entryLength(height: number): number {
    return 3 + 4 * height;
}

// Four lanes: big boxes on the far left, mixed in the middle lanes,
// rails on the right. The kicker line runs down the middle.
const parkFeatures: ParkFeature[] = [
    ...jibLane(-35, 45, [
        box('flat', 14, 0.5, 1.5), box('down', 14, 0.9, 1.2), box('rainbow', 14, 0.4, 1.3),
        box('flatdown', 18, 0.9, 1.2), box('flat', 20, 0.6, 1.8), box('kink', 20, 0.9, 1.2)
    ]),
    ...jibLane(-22, 70, [
        rail('flat', 10, 0.6), box('flat', 14, 0.7, 1.0), rail('down', 14, 1.0),
        box('rainbow', 14, 0.4, 1.1), rail('kink', 18, 1.0), box('flatdown', 16, 0.9, 1.2)
    ]),
    ...jibLane(22, 55, [
        rail('flat', 12, 0.7), rail('rainbow', 14, 0.4), rail('down', 14, 1.0),
        box('down', 14, 0.8, 1.0), rail('flatdown', 18, 1.0), rail('kink', 22, 1.1)
    ]),
    ...jibLane(35, 80, [
        box('flat', 14, 0.6, 1.4), rail('flat', 16, 0.8), box('kink', 18, 0.9, 1.3),
        rail('rainbow', 16, 0.4), box('rainbow', 16, 0.4, 1.5), rail('flatdown', 22, 1.1)
    ]),
    // A finishing jib line in the middle, after the last kicker
    makeFeature(box('flat', 16, 0.6, 1.8), -7, 690),
    makeFeature(rail('down', 16, 1.0), 7, 690)
];

// Every rail and box gets a small snow ramp leading up onto it
function entryRamp(feature: ParkFeature): JumpRamp {
    return {
        x: feature.x,
        lip: feature.z,
        height: feature.height,
        kickerLength: entryLength(feature.height),
        landingDepth: 0,
        landingLength: 0,
        runoutLength: 0,
        width: feature.width / 2 + 2.5,   // wide enough to show up on the 1 m snow grid
        entryOnly: true
    };
}

const park: GameMap = {
    id: 'park',
    name: 'Snowpark',
    description: 'Packed with rails and boxes: down, kinked, flat-down and rainbow. Six kickers down the middle.',
    runStartZ: 0,
    runEndZ: 780,
    steepness(z) {
        return withFinish(lerp(0.12, PARK_SLOPE, smoothStep(z / 40)), z, 780);
    },
    centerX() {
        return 0;
    },
    halfWidth(z) {
        return 48 + 20 * smoothStep((z - 760) / 100);
    },
    relief() {
        return 0;
    },
    ramps: [
        parkJump(0, 110, 1.5, 8, 6),
        parkJump(0, 205, 2.0, 11, 7),
        parkJump(0, 300, 2.5, 12, 7),
        parkJump(0, 400, 3.0, 14, 8),
        parkJump(0, 500, 3.0, 14, 9),
        parkJump(0, 600, 2.0, 11, 8),
        ...parkFeatures.map(entryRamp)
    ],
    features: parkFeatures,
    lift: { bottom: { x: 95, z: 840 }, top: { x: 66, z: -40 } },
    forestDensity: 0.8
};

// --------------------------------------------------
// 4. MEGA JUMP: a steep in-run into one giant table-top lip, and a
//    long landing shaped so every speed lands softly
//    (see megaLanding.ts for how the landing is worked out)
// --------------------------------------------------

export const MEGA = {
    inrunEnd: 170,          // where the in-run starts curving into the lip
    lip: 214,               // the take-off edge
    inrunSlope: 0.45,       // about 24°
    lipSlope: -Math.tan(MEGA_LIP_ANGLE * Math.PI / 180),   // points slightly upwards
    outrunLength: 80,       // curving from the landing out to the flat
    finish: 520
};

const mega: GameMap = {
    id: 'mega',
    name: 'Mega Jump',
    description: 'One giant jump. Tuck the in-run, launch, and stack flips, spins and grabs.',
    runStartZ: 0,
    runEndZ: MEGA.finish,
    steepness(z) {
        const m = MEGA;
        // In-run: gets steeper from the start gate
        if (z < m.inrunEnd) return lerp(0.2, m.inrunSlope, smoothStep(z / 60));
        // Curves out of the in-run up to the lip
        if (z < m.lip) return lerp(m.inrunSlope, m.lipSlope, smoothStep((z - m.inrunEnd) / (m.lip - m.inrunEnd)));
        // The landing
        const after = z - m.lip;
        if (after < MEGA_LANDING_LENGTH) return megaLandingSlope(after);
        // Curving out to the flat run-out
        const out = lerp(megaLandingSlope(MEGA_LANDING_LENGTH), 0.08, smoothStep((after - MEGA_LANDING_LENGTH) / m.outrunLength));
        return withFinish(out, z, m.finish);
    },
    centerX() {
        return 0;
    },
    halfWidth(z) {
        // Narrow in-run and kicker, wide landing
        return lerp(14, 34, smoothStep((z - MEGA.lip) / 40)) + 10 * smoothStep((z - 460) / 60);
    },
    relief() {
        return 0;
    },
    ramps: [],
    features: [],
    lift: null,
    forestDensity: 0.9
};

export const MAPS: GameMap[] = [mountain, chill, park, mega];

// The map chosen in the menu (changing it restarts the game).
// A link like ?map=park opens a map directly.
const linkedMap = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('map') : null;
export const activeMap: GameMap = MAPS.find(map => map.id === (linkedMap ?? settings.map)) ?? mountain;
