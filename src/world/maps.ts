import { megaLandingSlope, MEGA_LANDING_LENGTH, MEGA_LIP_ANGLE } from './megaLanding';

// --------------------------------------------------
// THE SKI RESORT
//
// One big mountain with a network of pistes. The Mountain Run goes down
// the middle; the other pistes branch off it (or off each other) and
// join it again, or end at their own lift, like at a real resort:
//
//   Snowpark      (park)  beside the top of the Mountain Run, own T-bar
//   Panorama      (blue)  a wide cruiser on the right
//   Mega Jump     (park)  one giant jump on the right, own T-bar,
//                         reached from Panorama, run-out to the Mountain Run
//   The Wall      (black) steep moguls on the left
//   Chill Piste   (blue)  long and wide, winding down the far left
//
// Everything else (terrain, physics, trees, lifts, piste map) is built
// from the descriptions here.
// --------------------------------------------------

export type MapId = 'mountain';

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

// Piste difficulty, with the European colours: blue = easy,
// red = intermediate, black = expert. Snowparks are orange.
// (green = beginners; route = a marked but ungroomed ski route, shown
// yellow/orange on real piste maps)
export type Difficulty = 'green' | 'blue' | 'red' | 'black' | 'park' | 'route' | 'sled';

export interface PisteName {
    name: string;
    difficulty: Difficulty;
}

// A piste of the network besides the main run. It leaves another piste
// (`start`) at `from` and joins one (`end`) at `to`. Over `blend` metres
// at each end it peels away from (or merges back into) that piste; in
// between it follows its own line, path(z).
// A piste with start = null begins on its own (at the top of a lift);
// end = null means it ends in its own finish area (at the bottom of a lift).
export interface SidePiste extends PisteName {
    start: string | null;
    end: string | null;
    from: number;
    to: number;
    blend: number;
    // (optional: a different length for merging back at the bottom)
    rejoin?: number;
    path(z: number): number;        // x of its middle, away from the junctions
    halfWidth(z: number): number;
    // How much the groomer evens out the slope, in metres along the
    // piste (0 = follows every roll of the mountain)
    smoothing: number;
    // Height of the bumps on an ungroomed black run (0 = groomed)
    moguls: number;
    // Never flatter than this (0.25 = drops 25 cm per metre), so you
    // never have to push; the piste is dug in or built up where needed
    minSlope: number;
    // Built pistes (snowpark, mega jump) have an exact slope instead of
    // following the mountain: steepness at each metre from `from`.
    // The mountain around them is reshaped over `shoulder` metres.
    profile?: (u: number) => number;
    shoulder?: number;
    // A built piste starts at the height of the snow where it starts;
    // with sitsOnMountain it's instead placed as close to the mountain as
    // possible all along (as much dug in as built up)
    sitsOnMountain?: boolean;
    // Jumps, rails and boxes: their z is measured from `from`, their x
    // from the middle of this piste
    ramps?: JumpRamp[];
    features?: ParkFeature[];
    // Painted lip lines with marker poles (z from `from`, half-width)
    lips?: [number, number][];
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
    // Surface lifts (T-bars) for the short areas: bottom and top station
    skilifts: { name: string; bottom: { x: number; z: number }; top: { x: number; z: number } }[];
    forestDensity: number;  // 1 = normal
    mainPiste: PisteName;
    sidePistes: SidePiste[];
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
// SNOWPARK: four lanes of rails and boxes and a line of kickers on an
// even 10° slope. Positions are measured from the top of the park.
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

// --------------------------------------------------
// MEGA JUMP: a steep in-run into one giant table-top lip, and a
// long landing shaped so every speed lands softly
// (see megaLanding.ts for how the landing is worked out).
// Positions are measured from the top of the in-run.
// --------------------------------------------------

export const MEGA = {
    inrunEnd: 170,          // where the in-run starts curving into the lip
    lip: 214,               // the take-off edge
    inrunSlope: 0.45,       // about 24°
    lipSlope: -Math.tan(MEGA_LIP_ANGLE * Math.PI / 180),   // points slightly upwards
    outrunLength: 80,       // curving from the landing out to the flat
    finish: 520
};

function megaSteepness(u: number): number {
    const m = MEGA;
    // In-run: gets steeper from the start gate
    if (u < m.inrunEnd) return lerp(0.2, m.inrunSlope, smoothStep(u / 60));
    // Curves out of the in-run up to the lip
    if (u < m.lip) return lerp(m.inrunSlope, m.lipSlope, smoothStep((u - m.inrunEnd) / (m.lip - m.inrunEnd)));
    // The landing
    const after = u - m.lip;
    if (after < MEGA_LANDING_LENGTH) return megaLandingSlope(after);
    // Curving out to the gentle run-out
    return lerp(megaLandingSlope(MEGA_LANDING_LENGTH), 0.08, smoothStep((after - MEGA_LANDING_LENGTH) / m.outrunLength));
}

function megaHalfWidth(u: number): number {
    // Narrow in-run and kicker, wide landing
    return lerp(14, 34, smoothStep((u - MEGA.lip) / 40)) + 10 * smoothStep((u - 460) / 60);
}

// --------------------------------------------------
// THE RESORT
// --------------------------------------------------

const MOUNTAIN_PARK_END = 320;      // the gentle top of the Mountain Run

// Where things are (x across the mountain, z down it)
const SNOWPARK = { x: 150, from: -20, leadIn: 30, length: 720, to: 1010 };
const MEGA_SITE = { x: -353, from: 1040 };

const parkStart = SNOWPARK.from + SNOWPARK.leadIn;

const mountain: GameMap = {
    id: 'mountain',
    name: 'Alpine Resort',
    description: 'A whole ski area: five pistes, a snowpark, the Mega Jump, lifts and a chalet.',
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
    ramps: [],
    features: [],
    // The chairlift runs up the left side, outside the snowpark
    lift: { bottom: { x: 155, z: 2960 }, top: { x: 260, z: -60 } },
    skilifts: [
        {
            name: 'Snowpark T-bar',
            bottom: { x: SNOWPARK.x + 60, z: parkStart + SNOWPARK.length - 20 },
            top: { x: SNOWPARK.x + 60, z: parkStart - 25 }
        },
        {
            name: 'Mega Jump T-bar',
            bottom: { x: MEGA_SITE.x - 52, z: MEGA_SITE.from + MEGA.finish - 30 },
            top: { x: MEGA_SITE.x - 52, z: MEGA_SITE.from + 8 }
        }
    ],
    forestDensity: 1,
    mainPiste: { name: 'Mountain Run', difficulty: 'red' },
    sidePistes: [
        {
            // A wide, gentle cruiser: fans out to the right straight from
            // the top station (with the Mountain Run and the Snowpark), sweeps across the open right side of the
            // mountain (the main run swings left, towards the lift) and
            // joins it again when it comes back
            name: 'Panorama',
            difficulty: 'blue',
            start: 'Mountain Run',
            end: 'Mountain Run',
            from: 0,                // right at the top station
            to: 1470,
            blend: 330,             // splits off gently, at a shallow angle
            rejoin: 260,
            path: z => -112 + 24 * Math.sin(z * 0.0052 + 1.0) + 10 * Math.sin(z * 0.013),
            halfWidth: z => 29 + 5 * Math.sin(z * 0.007 + 0.5),
            smoothing: 70,          // pitches evened out: no steep bits
            moguls: 0,
            minSlope: 0.08
        },
        {
            // Narrow, steep and bumpy: drops straight down the fall line on
            // the left while the main run makes its long swing to the right
            name: 'The Wall',
            difficulty: 'black',
            start: 'Mountain Run',
            end: 'Mountain Run',
            from: 1230,
            to: 2470,
            blend: 170,
            path: z => 58 + 9 * Math.sin(z * 0.0049 + 2.2),
            halfWidth: z => 14 + 2.5 * Math.sin(z * 0.011),
            smoothing: 0,           // every roll of the mountain left in
            moguls: 0.32,
            minSlope: 0.15
        },
        {
            // Straight down from where you get off the chairlift, beside the
            // main run: an even 10° slope with four lanes of rails and boxes
            // and a kicker line. It joins the main run again below.
            name: 'Snowpark',
            difficulty: 'park',
            start: null,            // starts in the groomed area at the top of the lift
            end: 'Mountain Run',
            from: SNOWPARK.from,
            to: SNOWPARK.to,
            blend: 0,
            rejoin: 260,
            path: () => SNOWPARK.x,     // dead straight, so the rails are too
            halfWidth: z => 48 + 6 * smoothStep((z - parkStart - SNOWPARK.length + 40) / 60),
            smoothing: 0,
            moguls: 0,
            minSlope: 0,
            // (steeper below the park, to come back down to the main run)
            profile: u => lerp(PARK_SLOPE, 0.24, smoothStep((u - SNOWPARK.leadIn - SNOWPARK.length - 20) / 60)),
            shoulder: 45,
            ramps: [
                parkJump(0, 110, 1.5, 8, 6),
                parkJump(0, 205, 2.0, 11, 7),
                parkJump(0, 300, 2.5, 12, 7),
                parkJump(0, 400, 3.0, 14, 8),
                parkJump(0, 500, 3.0, 14, 9),
                parkJump(0, 600, 2.0, 11, 8),
                ...parkFeatures.map(entryRamp)
            ].map(ramp => ({ ...ramp, lip: ramp.lip + SNOWPARK.leadIn })),
            features: parkFeatures.map(feature => ({ ...feature, z: feature.z + SNOWPARK.leadIn }))
        },
        {
            // Long, wide and smooth: leaves the bottom of the snowpark and
            // winds down the far left of the mountain, beyond the chairlift
            name: 'Chill Piste',
            difficulty: 'blue',
            start: 'Snowpark',
            end: 'Mountain Run',
            from: parkStart + SNOWPARK.length - 60,
            to: 2800,
            blend: 420,
            rejoin: 450,
            path: z => 390 + 45 * Math.sin(z * 0.005) + 20 * Math.sin(z * 0.013 + 1),
            halfWidth: z => 40 + 6 * Math.sin(z * 0.006 + 2),
            smoothing: 120,
            moguls: 0,
            minSlope: 0.08
        },
        {
            // One giant jump in its own bowl on the right of the mountain
            name: 'Mega Jump',
            difficulty: 'park',
            start: null,            // starts at the top of its T-bar
            end: null,              // ...and finishes at the bottom of it
            from: MEGA_SITE.from,
            to: MEGA_SITE.from + MEGA.finish,
            blend: 0,
            path: () => MEGA_SITE.x,    // dead straight (the landing is worked out for that)
            halfWidth: z => megaHalfWidth(z - MEGA_SITE.from),
            smoothing: 0,
            moguls: 0,
            minSlope: 0,
            profile: megaSteepness,
            shoulder: 90,
            sitsOnMountain: true,
            lips: [[MEGA.lip, 11]]
        },
        {
            // Leaves Panorama, runs past the Mega Jump's finish area (and its
            // T-bar) and joins the Mountain Run further down
            name: 'Mega Link',
            difficulty: 'red',
            start: 'Panorama',
            end: 'Mountain Run',
            from: 900,
            to: 2100,
            blend: 600,
            rejoin: 500,
            path: () => MEGA_SITE.x + 63,
            halfWidth: () => 20,
            smoothing: 60,
            moguls: 0,
            minSlope: 0.1
        }
    ]
};

// The resort is the only map
export const activeMap: GameMap = mountain;
