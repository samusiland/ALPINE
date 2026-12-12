import { SimplexNoise } from './noise';
import { activeMap } from './maps';
import type { JumpRamp, ParkFeature, PisteName, SidePiste } from './maps';
export type { ParkFeature } from './maps';
import { setGround } from './ground';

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
//   6. Side pistes: more runs that branch off the main run (a piste
//      network), cut into the mountain like real groomed runs
//
// The shape of each layer comes from the chosen map (world/maps.ts).
// --------------------------------------------------

export type { JumpRamp } from './maps';

const landformNoise = new SimplexNoise(1337);
const bumpNoise = new SimplexNoise(4242);
const peakNoise = new SimplexNoise(9001);
const mogulNoise = new SimplexNoise(7771);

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

// A jump placed on a piste: its x is measured from that piste's middle
export interface PlacedRamp extends JumpRamp {
    centerX(z: number): number;
}

const mainRamps: PlacedRamp[] = activeMap.ramps.map(ramp => ({ ...ramp, centerX: (z: number) => pisteCenterX(z) }));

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

function jumpsHeight(ramps: JumpRamp[], offsetX: number, z: number): number {
    let total = 0;

    for (const ramp of ramps) {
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
    // (the edges of the run itself: the wide flat areas round the lift
    // stations don't keep rising)
    const tilt = 0.04 * Math.sin(z * 0.0037) * relief;
    const bankDistance = Math.min(distance, activeMap.halfWidth(z) + PISTE_EDGE_BLEND);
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

    return fallLineHeight(z) + height + (mainRamps.length ? jumpsHeight(mainRamps, offsetX, z) : 0);
}

// --------------------------------------------------
// 6. SIDE PISTES (the piste network)
//
// A side piste leaves the main run, follows its own line and joins the
// main run again. Like a real piste it's cut into the mountain:
//   - along its line the snow height comes from the natural mountain,
//     with the rolls evened out by the groomer (a black run keeps them,
//     plus moguls)
//   - across, it's flat with slightly raised edges
//   - at its edges it blends back into the natural terrain
// Its height along the middle is worked out once at the start, every
// half metre, so it costs almost nothing while playing.
// --------------------------------------------------

// One piste of the network (the main run or a side piste)
export interface PisteTrack extends PisteName {
    main: boolean;
    from: number;               // z where it starts / leaves another piste
    to: number;                 // z where it ends / joins another piste
    centerX(z: number): number;
    halfWidth(z: number): number;
    // 0 where it runs together with another piste (at the junctions),
    // 1 where it's fully separate
    apart(z: number): number;
    startsAt: PisteTrack | null;    // the piste it leaves (null: starts at a lift)
    endsAt: PisteTrack | null;      // the piste it joins (null: own finish area)
}

const SIDE_STEP = 0.5;              // metres between the pre-worked-out points
const SIDE_EDGE_BLEND = 16;         // metres over which a side piste blends into the terrain

const mainTrack: PisteTrack = {
    main: true,
    name: activeMap.mainPiste.name,
    difficulty: activeMap.mainPiste.difficulty,
    from: RUN_START_Z,
    to: RUN_END_Z,
    centerX: pisteCenterX,
    halfWidth: pisteHalfWidth,
    apart: () => 1,
    startsAt: null,
    endsAt: null
};

class SideTrack implements PisteTrack {
    main = false;
    name: string;
    difficulty: PisteName['difficulty'];
    from: number;
    to: number;
    moguls: number;
    edgeBlend: number;
    startsAt: PisteTrack | null;
    endsAt: PisteTrack | null;
    ramps: PlacedRamp[];
    private piste: SidePiste;
    private centres: Float32Array;
    private heights: Float32Array;
    earthworks = 0; // deepest cut or fill (m), for testing

    constructor(piste: SidePiste, findTrack: (name: string) => PisteTrack) {
        this.piste = piste;
        this.name = piste.name;
        this.difficulty = piste.difficulty;
        this.from = piste.from;
        this.to = piste.to;
        this.moguls = piste.moguls;
        this.edgeBlend = piste.shoulder ?? SIDE_EDGE_BLEND;
        this.startsAt = piste.start ? findTrack(piste.start) : null;
        this.endsAt = piste.end ? findTrack(piste.end) : null;
        this.ramps = (piste.ramps ?? []).map(ramp => ({
            ...ramp,
            lip: ramp.lip + piste.from,
            centerX: (z: number) => this.centerX(z)
        }));

        const count = Math.ceil((piste.to - piste.from) / SIDE_STEP) + 1;
        this.centres = new Float32Array(count);
        const raw = new Float32Array(count);
        const zAt = (i: number) => piste.from + i * SIDE_STEP;

        for (let i = 0; i < count; i++) {
            const z = zAt(i);
            const centre = this.lineAt(z);
            this.centres[i] = centre;
            // The snow height under its middle line (the pistes built so far
            // included, so at the junctions it meets them exactly). Groomed
            // runs lose most of the small bumps.
            const groomedBumps = piste.moguls > 0 ? 0 : 0.7 * bumps(centre, z) * this.apart(z);
            raw[i] = surfaceHeight(centre, z) - groomedBumps;
        }

        this.heights = new Float32Array(count);

        if (piste.profile) {
            // A built piste: exactly the designed slope. It starts at the
            // height of the snow where it starts, or sits as close to the
            // mountain as possible (as much dug in as built up).
            const designed = new Float32Array(count);
            for (let i = 1; i < count; i++) {
                designed[i] = designed[i - 1] - piste.profile((i - 0.5) * SIDE_STEP) * SIDE_STEP;
            }
            let offset = raw[0];
            if (piste.sitsOnMountain) {
                let low = Infinity, high = -Infinity;
                for (let i = 0; i < count; i++) {
                    low = Math.min(low, raw[i] - designed[i]);
                    high = Math.max(high, raw[i] - designed[i]);
                }
                offset = (low + high) / 2;
            }
            for (let i = 0; i < count; i++) this.heights[i] = lerp(raw[i], designed[i] + offset, this.apart(zAt(i)));
        } else {
            // The groomer evens out the pitches: average over `smoothing`
            // metres (a running sum makes this quick)
            const radius = Math.round(piste.smoothing / SIDE_STEP);
            const sums = new Float64Array(count + 1);
            for (let i = 0; i < count; i++) sums[i + 1] = sums[i] + raw[i];
            for (let i = 0; i < count; i++) {
                const a = Math.max(0, i - radius), b = Math.min(count - 1, i + radius);
                const average = (sums[b + 1] - sums[a]) / (b - a + 1);
                // (no smoothing at the junctions, so it meets the other piste)
                this.heights[i] = lerp(raw[i], average, this.apart(zAt(i)));
            }

            // Minimum steepness: dig through the humps going down (cut) and
            // build up the dips going up (fill), then use half of each, like
            // a bulldozer moving snow from the humps into the dips. (Only
            // right at the junctions does it stay exactly on the other piste.)
            const drop = piste.minSlope * SIDE_STEP;
            const cut = Float32Array.from(this.heights);
            for (let i = 1; i < count; i++) cut[i] = Math.min(cut[i], cut[i - 1] - drop);
            const fill = Float32Array.from(this.heights);
            for (let i = count - 2; i >= 0; i--) fill[i] = Math.max(fill[i], fill[i + 1] + drop);
            for (let i = 0; i < count; i++) {
                const z = zAt(i);
                const junction = (this.startsAt ? smoothStep((z - piste.from) / 40) : 1) * (this.endsAt ? smoothStep((piste.to - z) / 40) : 1);
                this.heights[i] = lerp(this.heights[i], (cut[i] + fill[i]) / 2, junction);
            }
        }

        for (let i = 0; i < count; i++) this.earthworks = Math.max(this.earthworks, Math.abs(this.heights[i] - raw[i]));
    }

    // How far it has split off from the piste it starts on, and from the one it joins
    private leaving(z: number): number {
        return this.startsAt ? smoothStep((z - this.piste.from) / this.piste.blend) : 1;
    }

    private joining(z: number): number {
        return this.endsAt ? smoothStep((this.piste.to - z) / (this.piste.rejoin ?? this.piste.blend)) : 1;
    }

    apart(z: number): number {
        return this.leaving(z) * this.joining(z);
    }

    // Its middle line: its own path, pulled onto the other pistes at the junctions
    private lineAt(z: number): number {
        let x = this.piste.path(z);
        if (this.startsAt) x = lerp(this.startsAt.centerX(z), x, this.leaving(z));
        if (this.endsAt) x = lerp(this.endsAt.centerX(z), x, this.joining(z));
        return x;
    }

    private sample(values: Float32Array, z: number): number {
        const position = Math.max(0, Math.min(values.length - 1.001, (z - this.from) / SIDE_STEP));
        const i = Math.floor(position);
        return lerp(values[i], values[i + 1], position - i);
    }

    centerX(z: number): number {
        return this.sample(this.centres, z);
    }

    halfWidth(z: number): number {
        return this.piste.halfWidth(Math.max(this.from, Math.min(this.to, z)));
    }

    heightAt(z: number): number {
        return this.sample(this.heights, z);
    }

    // How far beyond its own start or finish area a point is (0 inside)
    beyondEnds(z: number): number {
        if (!this.startsAt && z < this.from) return this.from - z;
        if (!this.endsAt && z > this.to) return z - this.to;
        return 0;
    }

    // Is z on (or by the free ends of) this piste?
    covers(z: number, reach: number): boolean {
        const before = this.startsAt ? 0 : reach;
        const after = this.endsAt ? 0 : reach;
        return z >= this.from - before && z <= this.to + after;
    }
}

// Built one after another: each piste can start from or join the ones before it
const sideTracks: SideTrack[] = [];
const findTrack = (name: string): PisteTrack => {
    const track = name === mainTrack.name ? mainTrack : sideTracks.find(t => t.name === name);
    if (!track) throw new Error(`Piste "${name}" must come before the pistes that use it`);
    return track;
};

// Every piste on the map, the main run first
export const pisteTracks: PisteTrack[] = [mainTrack];

// How much a point is outside the groomed snow of the pistes before
// piste number `count` (0 = on one of them, 1 = clear of them all)
function outsideEarlierPistes(x: number, z: number, count: number): number {
    let outside = smoothStep((Math.abs(x - pisteCenterX(z)) - pisteHalfWidth(z)) / 10);
    for (let i = 0; i < count && outside > 0; i++) {
        const track = sideTracks[i];
        if (z < track.from || z > track.to) continue;
        outside = Math.min(outside, smoothStep((Math.abs(x - track.centerX(z)) - track.halfWidth(z)) / 10));
    }
    return outside;
}

// Cuts the side pistes into the mountain (each one over the ones before it)
function sidePistesHeight(x: number, z: number, height: number): number {
    for (let index = 0; index < sideTracks.length; index++) {
        const track = sideTracks[index];
        if (!track.covers(z, track.edgeBlend)) continue;
        const centre = track.centerX(z);
        const halfWidth = track.halfWidth(z);
        const distance = Math.abs(x - centre);
        if (distance >= halfWidth + track.edgeBlend) continue;

        // Where it runs together with a piste made before it (at a junction,
        // or where they pass close by), that piste's snow wins
        const outsideOthers = outsideEarlierPistes(x, z, index);
        if (outsideOthers <= 0) continue;

        // Flat across with slightly raised edges, like the main run
        const bank = Math.min(distance, halfWidth + SIDE_EDGE_BLEND);
        let piste = track.heightAt(z) + 0.0009 * bank * bank;

        // Moguls on an ungroomed black run (a staggered field of bumps
        // about 5 m apart, fading out at its edges and the junctions)
        if (track.moguls > 0) {
            const field = mogulNoise.noise(x * 0.2 + z * 0.05, z * 0.17);
            piste += track.moguls * field * track.apart(z) * (1 - smoothStep((distance - halfWidth + 4) / 4));
        }

        // Its jumps
        if (track.ramps.length) piste += jumpsHeight(track.ramps, x - centre, z);

        // Blends into the mountain beside it (and beyond its own start or finish)
        const outside = Math.hypot(Math.max(0, distance - halfWidth), track.beyondEnds(z));
        const inside = 1 - smoothStep(outside / track.edgeBlend);
        height = lerp(height, piste, inside * outsideOthers);
    }
    return height;
}

// How far (metres) a point is outside the nearest piste's edge
// (negative = on a piste)
export function distanceOffPiste(x: number, z: number): number {
    let nearest = Math.abs(x - pisteCenterX(z)) - pisteHalfWidth(z);
    for (const track of sideTracks) {
        if (z < track.from || z > track.to) continue;
        nearest = Math.min(nearest, Math.abs(x - track.centerX(z)) - track.halfWidth(z));
    }
    return nearest;
}

// Which piste a point is on (null = off-piste). Where a piste splits
// off another, you're on it once it has properly split off.
export function pisteAt(x: number, z: number): PisteTrack | null {
    const onIt = (track: SideTrack) =>
        z >= track.from && z <= track.to && Math.abs(x - track.centerX(z)) <= track.halfWidth(z);
    for (let i = sideTracks.length - 1; i >= 0; i--) {
        if (onIt(sideTracks[i]) && sideTracks[i].apart(z) > 0.5) return sideTracks[i];
    }
    if (Math.abs(x - pisteCenterX(z)) <= pisteHalfWidth(z) + 2) return mainTrack;
    // (still running together with another piste: that one)
    for (let i = sideTracks.length - 1; i >= 0; i--) {
        const track = sideTracks[i];
        if (!onIt(track)) continue;
        const nearStart = z - track.from < track.to - z;
        return (nearStart ? track.startsAt : track.endsAt) ?? track;
    }
    return null;
}

// The chalet: in the finish area at the bottom, on the other side from
// the chairlift, its front (and sun terrace) facing the piste
const CHALET_Z = RUN_END_Z + 30;
export const CHALET = {
    x: pisteEdges(CHALET_Z)[0] - 24,
    z: CHALET_Z,
    y: 0,               // the flattened ground (set below)
    heading: 90         // degrees: its front faces +x, towards the piste
};

// Flat ground for the chairlift stations and the chalet, blending into
// the slope around them
const STATION_PADS = [
    ...(activeMap.lift ? [activeMap.lift.bottom, activeMap.lift.top] : []).map(station => ({
        ...station,
        inner: 16,          // completely flat within this radius
        outer: 34,          // back to the normal slope at this radius
        height: NaN         // worked out the first time it's needed
    })),
    // (centred a little in front of the house, to take in the terrace)
    { x: CHALET.x + 4.5, z: CHALET.z, inner: 17, outer: 34, height: NaN }
];
CHALET.y = naturalSurfaceHeight(CHALET.x + 4.5, CHALET.z);

export function surfaceHeight(x: number, z: number): number {
    let height = sidePistesHeight(x, z, naturalSurfaceHeight(x, z));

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

// Build the piste network now that surfaceHeight exists
for (const piste of activeMap.sidePistes) {
    const track = new SideTrack(piste, findTrack);
    sideTracks.push(track);
    pisteTracks.push(track);
}

// Every jump in the resort (the main run's and the side pistes')
export const jumpRamps: PlacedRamp[] = [...mainRamps, ...sideTracks.flatMap(track => track.ramps)];

// Painted lips without a kicker (the Mega Jump): where and how wide
export const lipLines = sideTracks.flatMap(track =>
    (activeMap.sidePistes.find(p => p.name === track.name)?.lips ?? []).map(([u, halfWidth]) => ({
        lip: track.from + u, halfWidth, centerX: (z: number) => track.centerX(z)
    })));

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
    return smoothStep(distanceOffPiste(x, z) / 8);
}

// --------------------------------------------------
// RAILS AND BOXES (Snowpark map)
// They run straight down the slope, a fixed height above the snow.
// --------------------------------------------------

// A rail or box placed on a piste: x from that piste's middle, z in the world
export interface PlacedFeature extends ParkFeature {
    centerX(z: number): number;
}

export const parkFeatures: PlacedFeature[] = [
    ...activeMap.features.map(feature => ({ ...feature, centerX: (z: number) => pisteCenterX(z) })),
    ...sideTracks.flatMap(track => {
        const piste = activeMap.sidePistes.find(p => p.name === track.name)!;
        return (piste.features ?? []).map(feature => ({
            ...feature,
            z: feature.z + piste.from,
            centerX: (z: number) => track.centerX(z)
        }));
    })
];

// x position of a feature at a given z
export function featureX(feature: PlacedFeature, z: number): number {
    return feature.centerX(z) + feature.x;
}

// Height of the feature's sliding surface at a given z
export function featureTop(feature: PlacedFeature, z: number): number {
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

// ---------- REGISTER AS THE GAME'S GROUND ----------
// (the skier, camera and effects read the ground through world/ground.ts)
const WORLD_HALF_WIDTH = 700;     // how far from the main run you can go (the whole resort)
// which side of the chairlift the up-going chairs are on
const liftGoesUp = activeMap.lift ? activeMap.lift.top.z < activeMap.lift.bottom.z : true;
setGround({
    surfaceHeight,
    slopeAlong,
    offPisteAmount,
    pisteAt,
    start: () => ({ x: pisteCenterX(RUN_START_Z), z: RUN_START_Z, heading: 0 }),
    clampPosition: (x, z) => {
        const centerX = pisteCenterX(z);
        return [Math.max(centerX - WORLD_HALF_WIDTH, Math.min(centerX + WORLD_HALF_WIDTH, x)), z];
    },
    // (maps with a chairlift have a finish area to stop in; the others
    // restart once you are through the finish)
    pastFinish: (_x, z, speed) => activeMap.lift
        ? z > RUN_END_Z + 350
        : z > RUN_END_Z && (speed < 4 || z > RUN_END_Z + 150),
    features: parkFeatures,
    featureTop,
    liftUpSide: liftGoesUp ? -1 : 1,
    freeHeading: false,
    id: activeMap.id,
    name: activeMap.name
});
