import { SimplexNoise } from './noise';
import { activeMap } from './maps';
import type { JumpRamp, ParkFeature } from './maps';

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
//   1. Fall line:  how steep the mountain is going down
//   2. Piste:      a groomed run (it can wind)
//   3. Off-piste:  natural hills and bumps beside the run
//   4. Valley walls and distant peaks further away
//   5. Snowpark jumps
//
// The shape of each layer comes from the chosen map (world/maps.ts).
// --------------------------------------------------

export type { JumpRamp } from './maps';

const landformNoise = new SimplexNoise(1337);
const bumpNoise = new SimplexNoise(4242);
const peakNoise = new SimplexNoise(9001);

export const RUN_START_Z = activeMap.runStartZ;
export const RUN_END_Z = activeMap.runEndZ;      // the finish line

// Chairlift stations (null on maps without a lift)
export const LIFT_BOTTOM = activeMap.lift?.bottom ?? null;
export const LIFT_TOP = activeMap.lift?.top ?? null;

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
    // The summit rises steeply behind the start, then levels off
    const behindStart = RUN_START_Z - 40;
    const summit = 0.6 * smoothStep((behindStart - z) / 120) * (1 - smoothStep((behindStart - 370 - z) / 200));

    return activeMap.steepness(z) + summit;
}

// Height of the fall line, pre-calculated every half metre for speed
const PROFILE_START = RUN_START_Z - 1460;
const PROFILE_END = RUN_END_Z + 1100;
const PROFILE_STEP = 0.5;
const profileHeights = new Float32Array(Math.round((PROFILE_END - PROFILE_START) / PROFILE_STEP) + 1);

{
    let height = 0;

    for (let i = 0; i < profileHeights.length; i++) {
        const z = PROFILE_START + i * PROFILE_STEP;
        profileHeights[i] = height;
        height -= fallLineSteepness(z + PROFILE_STEP / 2) * PROFILE_STEP;
    }

    // Shift so the snow 100 m below the start is at height 0
    const offset = profileHeights[Math.round((RUN_START_Z + 100 - PROFILE_START) / PROFILE_STEP)];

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

// Near the bottom chairlift station the groomed piste widens to take in
// the station, its loading area and the netted access lane, so skiers
// get there on groomed snow instead of deep powder between the trees
const LIFT_AREA_REACH = 20;        // groomed this far either side of the station
const LIFT_AREA_LEAD_IN = 120;     // the piste starts widening this far before it
// At the top station the same: a groomed area round the station where
// skiers get off, joining the top of the piste (no trees in the way)
const TOP_AREA_BEHIND = 30;        // groomed this far behind (uphill of) the station
const TOP_AREA_LEAD_OUT = 90;      // ...and merging back into the piste this far below it

function pisteEdges(z: number): [number, number] {
    const centre = activeMap.centerX(z);
    const half = activeMap.halfWidth(z);
    let left = centre - half, right = centre + half;

    if (LIFT_BOTTOM) {
        const blend = smoothStep((z - (LIFT_BOTTOM.z - LIFT_AREA_LEAD_IN)) / (LIFT_AREA_LEAD_IN * 0.75));
        if (blend > 0) {
            left = lerp(left, Math.min(left, LIFT_BOTTOM.x - LIFT_AREA_REACH), blend);
            right = lerp(right, Math.max(right, LIFT_BOTTOM.x + LIFT_AREA_REACH), blend);
        }
    }
    if (LIFT_TOP) {
        const below = smoothStep((LIFT_TOP.z + TOP_AREA_LEAD_OUT - z) / (TOP_AREA_LEAD_OUT * 0.6));
        const behind = smoothStep((z - (LIFT_TOP.z - TOP_AREA_BEHIND)) / 15);
        const blend = Math.min(below, behind);
        if (blend > 0) {
            if (LIFT_TOP.x > centre) right = lerp(right, Math.max(right, LIFT_TOP.x + LIFT_AREA_REACH), blend);
            else left = lerp(left, Math.min(left, LIFT_TOP.x - LIFT_AREA_REACH), blend);
        }
    }
    return [left, right];
}

// x position of the middle of the piste
export function pisteCenterX(z: number): number {
    const [left, right] = pisteEdges(z);
    return (left + right) / 2;
}

// Half the width of the groomed piste
export function pisteHalfWidth(z: number): number {
    const [left, right] = pisteEdges(z);
    return (right - left) / 2;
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
// Small "entry" ramps lead up onto rails and boxes.
// --------------------------------------------------

export const jumpRamps: JumpRamp[] = activeMap.ramps;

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

    // Entry ramps end where the rail or box starts
    if (ramp.entryOnly) return 0;

    if (u < ramp.landingLength) {
        // Landing: drops from the lip to below the normal slope
        return ramp.height - (ramp.height + ramp.landingDepth) * smoothStep(u / ramp.landingLength);
    }

    // Run-out: curves back up to the normal slope
    const runout = (u - ramp.landingLength) / ramp.runoutLength;
    return -ramp.landingDepth * (1 - smoothStep(runout));
}

function jumpsHeight(offsetX: number, z: number): number {
    let total = 0;

    for (const ramp of jumpRamps) {
        // Quick skip when before or after this jump
        if (z < ramp.lip - ramp.kickerLength || z > ramp.lip + ramp.landingLength + ramp.runoutLength) continue;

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

function naturalSurfaceHeight(x: number, z: number): number {
    const centerX = pisteCenterX(z);
    const halfWidth = pisteHalfWidth(z);
    const offsetX = x - centerX;
    const distance = Math.abs(offsetX);

    // Along the piste the natural landforms are softened (groomed);
    // parks and jumps stay perfectly even
    const relief = activeMap.relief(z);
    const groomedFollow = 0.3 * relief;
    const landformsAtCentre = landforms(centerX, z);
    const bumpsAtCentre = bumps(centerX, z);
    const pisteAlong = groomedFollow * (landformsAtCentre + bumpsAtCentre);

    // Gentle sideways tilt and slightly raised edges, like a real piste
    const tilt = 0.04 * Math.sin(z * 0.0037) * relief;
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
            natural += peakNoise.ridged(x * 0.0007, z * 0.0007, 7) * 1100 * smoothStep((distance - 500) / 1600);
        }

        height = lerp(height, natural, offPiste);
    }

    return fallLineHeight(z) + height + jumpsHeight(offsetX, z);
}

// Flat ground for the chairlift stations, blending into the slope around them
const STATION_PADS = (activeMap.lift ? [activeMap.lift.bottom, activeMap.lift.top] : []).map(station => ({
    ...station,
    inner: 16,          // completely flat within this radius
    outer: 34,          // back to the normal slope at this radius
    height: NaN         // worked out the first time it's needed
}));

export function surfaceHeight(x: number, z: number): number {
    let height = naturalSurfaceHeight(x, z);

    for (const pad of STATION_PADS) {
        if (Math.abs(z - pad.z) >= pad.outer || Math.abs(x - pad.x) >= pad.outer) continue;
        const distance = Math.hypot(x - pad.x, z - pad.z);
        if (distance >= pad.outer) continue;

        if (Number.isNaN(pad.height)) pad.height = naturalSurfaceHeight(pad.x, pad.z);
        const flat = 1 - smoothStep((distance - pad.inner) / (pad.outer - pad.inner));
        height = lerp(height, pad.height, flat);
    }

    return height;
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

// --------------------------------------------------
// RAILS AND BOXES (Snowpark map)
// They run straight down the slope, a fixed height above the snow.
// --------------------------------------------------

export type { ParkFeature } from './maps';
export const parkFeatures = activeMap.features;

// x position of a feature at a given z
export function featureX(feature: ParkFeature, z: number): number {
    return pisteCenterX(z) + feature.x;
}

// Height of the feature's sliding surface at a given z
export function featureTop(feature: ParkFeature, z: number): number {
    // Measured on the plain slope (just past the snow ramp leading onto it)
    const x = featureX(feature, z);
    const zOnSlope = Math.max(z, feature.z + 0.01);
    return surfaceHeight(x, zOnSlope) + featureHeight(feature, z);
}

// How high the feature stands above the snow at a given z (its shape)
export function featureHeight(feature: ParkFeature, z: number): number {
    const profile = feature.profile;
    if (!profile) return feature.height;
    const t = Math.min(1, Math.max(0, (z - feature.z) / feature.length));
    for (let i = 1; i < profile.length; i++) {
        const [t1, h1] = profile[i];
        if (t <= t1) {
            const [t0, h0] = profile[i - 1];
            return h0 + (h1 - h0) * ((t - t0) / (t1 - t0 || 1));
        }
    }
    return profile[profile.length - 1][1];
}
