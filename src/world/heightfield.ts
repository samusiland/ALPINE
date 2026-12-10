import { SimplexNoise } from './noise';

// --------------------------------------------------
// THE MOUNTAIN'S SHAPE (pure maths, no graphics)
//
// surfaceHeight(x, z) answers "how high is the snow here?" for any point.
// The physics, the terrain mesh, the trees and the effects all use it,
// so everything agrees on where the snow is.
//
// Directions: +z is downhill, x is across the mountain.
//
// The world is built from layers:
//   1. Fall line:  how steep the mountain is going down (park, steeps, flats)
//   2. Piste:      a groomed run that winds down the mountain
//   3. Off-piste:  natural hills and bumps beside the run
//   4. Valley walls and distant peaks further away
//   5. Snowpark jumps near the top
// --------------------------------------------------

const landformNoise = new SimplexNoise(1337);
const bumpNoise = new SimplexNoise(4242);
const peakNoise = new SimplexNoise(9001);

export const RUN_START_Z = -40;
export const PARK_END_Z = 320;      // the snowpark is from the start to here
export const RUN_END_Z = 2900;      // bottom of the run

export function smoothStep(t: number): number {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

// --------------------------------------------------
// 1. FALL LINE: the mountain's profile from top to bottom
// --------------------------------------------------

// Steepness going downhill (0.18 ≈ 10°, 0.42 ≈ 23°)
function fallLineSteepness(z: number): number {
    // The snowpark keeps the 10° slope its jumps were designed for
    const park = 0.176;

    // Below the park: alternating steep pitches and calmer sections
    const mountain =
        0.27 +
        0.10 * Math.sin(z * 0.0045 + 1.3) +
        0.05 * Math.sin(z * 0.013);

    let steepness = lerp(park, mountain, smoothStep((z - PARK_END_Z - 10) / 150));

    // Flatter finish area at the bottom
    steepness = lerp(steepness, 0.06, smoothStep((z - (RUN_END_Z - 100)) / 150));

    // The summit rises steeply behind the start, then levels off
    const summit = 0.6 * smoothStep((-80 - z) / 120) * (1 - smoothStep((-450 - z) / 200));

    return steepness + summit;
}

// Height of the fall line, pre-calculated every half metre for speed
const PROFILE_START = -1500;
const PROFILE_END = 4000;
const PROFILE_STEP = 0.5;
const profileHeights = new Float32Array((PROFILE_END - PROFILE_START) / PROFILE_STEP + 1);

{
    let height = 0;

    for (let i = 0; i < profileHeights.length; i++) {
        const z = PROFILE_START + i * PROFILE_STEP;
        profileHeights[i] = height;
        height -= fallLineSteepness(z + PROFILE_STEP / 2) * PROFILE_STEP;
    }

    // Shift so the old reference point (z = 60) stays at height 0
    const offset = profileHeights[(60 - PROFILE_START) / PROFILE_STEP];

    for (let i = 0; i < profileHeights.length; i++) {
        profileHeights[i] -= offset;
    }
}

function fallLineHeight(z: number): number {
    const position = (z - PROFILE_START) / PROFILE_STEP;
    const last = profileHeights.length - 1;

    if (position <= 0) {
        return profileHeights[0];
    }

    if (position >= last) {
        // Continue past the end of the table with the final steepness
        return profileHeights[last] - (z - PROFILE_END) * fallLineSteepness(PROFILE_END);
    }

    const i = Math.floor(position);
    return lerp(profileHeights[i], profileHeights[i + 1], position - i);
}

// --------------------------------------------------
// 2. THE PISTE
// --------------------------------------------------

// x position of the middle of the piste. Straight through the park, then it winds.
export function pisteCenterX(z: number): number {
    const blend = smoothStep((z - PARK_END_Z) / 250);

    if (blend === 0) return 0;

    const u = z - PARK_END_Z;
    return blend * (85 * Math.sin(u * 0.0032) + 35 * Math.sin(u * 0.0081 + 0.6));
}

// Half the width of the groomed piste
export function pisteHalfWidth(z: number): number {
    const mountain = 30 + 8 * Math.sin(z * 0.006 + 1);
    return lerp(55, mountain, smoothStep((z - PARK_END_Z) / 150));
}

// --------------------------------------------------
// 3 & 4. NATURAL TERRAIN
// --------------------------------------------------

// Big rolling landforms (hundreds of metres across)
function landforms(x: number, z: number): number {
    return landformNoise.fractal(x * 0.0022, z * 0.0022, 4) * 32;
}

// Smaller bumps and hollows (tens of metres)
function bumps(x: number, z: number): number {
    return bumpNoise.fractal(x * 0.015, z * 0.015, 3) * 3;
}

// --------------------------------------------------
// 5. SNOWPARK JUMPS
// Shaped like real snowpark jumps:
//
//     kicker      lip   landing (dug into the slope)        run-out
//   ___/‾‾‾‾‾‾‾‾‾‾\_______                                  ______
//                       ‾‾‾‾‾‾‾‾‾‾‾\____________________/‾‾‾‾
//
// x is measured from the middle of the piste; z positions along the slope.
// Tuned with a simulation so landings are clean at roughly 40–70 km/h.
// --------------------------------------------------

export interface JumpRamp {
    x: number;              // centre of the jump, from the middle of the piste
    lip: number;            // z position of the take-off edge
    height: number;         // how high the lip is above the normal slope
    kickerLength: number;   // length of the ramp up to the lip
    landingDepth: number;   // how far the landing is dug below the normal slope
    landingLength: number;
    runoutLength: number;
    width: number;          // half-width of the jump
}

export const jumpRamps: JumpRamp[] = [
    { x: -25, lip: 26,  height: 1.5, kickerLength: 8,  landingDepth: 3, landingLength: 55, runoutLength: 15, width: 6 },
    { x: 16,  lip: 100, height: 2.0, kickerLength: 11, landingDepth: 3, landingLength: 55, runoutLength: 15, width: 7 },
    { x: -18, lip: 162, height: 3.0, kickerLength: 14, landingDepth: 3, landingLength: 55, runoutLength: 15, width: 8 },
    { x: 27,  lip: 238, height: 2.0, kickerLength: 11, landingDepth: 3, landingLength: 55, runoutLength: 15, width: 9 }
];

// How wide (metres) the gentle edge of a dug-out landing is
const LANDING_SIDE_FADE = 12;

// Height of a jump relative to the normal slope, along its centre line
function rampProfile(ramp: JumpRamp, z: number): number {
    const u = z - ramp.lip;

    if (u < -ramp.kickerLength) return 0;

    if (u < 0) {
        // Kicker: curves upwards, steepest at the lip
        const progress = (u + ramp.kickerLength) / ramp.kickerLength;
        return ramp.height * progress * progress;
    }

    if (u < ramp.landingLength) {
        // Landing: drops from the lip to below the normal slope
        return ramp.height - (ramp.height + ramp.landingDepth) * smoothStep(u / ramp.landingLength);
    }

    // Run-out: curves back up to the normal slope
    const runout = (u - ramp.landingLength) / ramp.runoutLength;
    return -ramp.landingDepth * (1 - smoothStep(runout));
}

function jumpsHeight(offsetX: number, z: number): number {
    if (z > PARK_END_Z) return 0;

    let total = 0;

    for (const ramp of jumpRamps) {
        const distanceFromCentre = Math.abs(offsetX - ramp.x);

        // Quick skip when far away from this jump
        if (distanceFromCentre > ramp.width + LANDING_SIDE_FADE) continue;

        const profile = rampProfile(ramp, z);

        // The kicker has steep sides like a real one.
        // The dug-out landing blends gently into the piste, so its edges
        // don't act like hidden kickers when you ski across them.
        const sideFade = profile >= 0
            ? smoothStep((ramp.width - distanceFromCentre) / 2)
            : smoothStep((ramp.width + LANDING_SIDE_FADE - 2 - distanceFromCentre) / LANDING_SIDE_FADE);

        total += profile * sideFade;
    }

    return total;
}

// --------------------------------------------------
// THE FINAL SNOW HEIGHT
// --------------------------------------------------

const PISTE_EDGE_BLEND = 20;   // metres over which the piste blends into natural terrain

export function surfaceHeight(x: number, z: number): number {
    const centerX = pisteCenterX(z);
    const halfWidth = pisteHalfWidth(z);
    const offsetX = x - centerX;
    const distance = Math.abs(offsetX);

    // Along the piste the natural landforms are softened (groomed),
    // except in the park, which stays perfectly even for the jumps
    const groomedFollow = 0.3 * smoothStep((z - PARK_END_Z - 10) / 150);
    const landformsAtCentre = landforms(centerX, z);
    const bumpsAtCentre = bumps(centerX, z);
    const pisteAlong = groomedFollow * (landformsAtCentre + bumpsAtCentre);

    // Gentle sideways tilt and slightly raised edges, like a real piste
    const tilt = 0.04 * Math.sin(z * 0.0037) * groomedFollow / 0.3;
    const bankDistance = Math.min(distance, halfWidth + PISTE_EDGE_BLEND);
    const edges = 0.0009 * bankDistance * bankDistance + tilt * offsetX;

    let height = pisteAlong + edges;

    // Off the piste: natural terrain takes over
    const offPiste = smoothStep((distance - halfWidth) / PISTE_EDGE_BLEND);

    if (offPiste > 0) {
        let natural =
            pisteAlong +
            (landforms(x, z) - landformsAtCentre) +
            (bumps(x, z) - bumpsAtCentre) +
            edges;

        // The valley sides rise away from the run
        natural += 110 * smoothStep((distance - 70) / 500);

        // Big mountain peaks in the distance
        if (distance > 500) {
            natural += peakNoise.ridged(x * 0.0007, z * 0.0007, 5) * 1100 * smoothStep((distance - 500) / 1600);
        }

        height = lerp(height, natural, offPiste);
    }

    return fallLineHeight(z) + height + jumpsHeight(offsetX, z);
}

// The visible snow (same as the physics surface)
export const groundHeight = surfaceHeight;

// How steep the snow is in a given direction (dirX, dirZ must have length 1).
// Positive = uphill, negative = downhill. 0.18 is roughly a 10° slope.
export function slopeAlong(x: number, z: number, dirX: number, dirZ: number): number {
    const e = 0.25;

    return (
        surfaceHeight(x + dirX * e, z + dirZ * e) -
        surfaceHeight(x - dirX * e, z - dirZ * e)
    ) / (2 * e);
}

// 0 on the groomed piste, 1 in deep off-piste snow
export function offPisteAmount(x: number, z: number): number {
    const distance = Math.abs(x - pisteCenterX(z));
    return smoothStep((distance - pisteHalfWidth(z)) / 8);
}
