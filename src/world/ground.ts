import type { ParkFeature } from './maps';
import type { Difficulty } from './maps';

// --------------------------------------------------
// THE GROUND (whatever world is loaded)
//
// The game can run on two kinds of world:
//   - the classic made-up mountain (world/heightfield.ts)
//   - a real ski resort loaded from map data (resort/)
// The skier, camera, sounds and effects don't care which: they ask
// these functions. The world that is loaded fills them in at start-up
// by calling setGround().
//
// (They are `let` exports: when setGround() replaces one, every file
// that imported it sees the new one.)
// --------------------------------------------------

// What the HUD shows for the piste you're on
export interface PisteInfo {
    name: string;
    difficulty: Difficulty;
    // What the career remembers it by, once discovered: leave out to use
    // the name (a piste with no name or number gets its map id, as many
    // share a label like "Blue piste")
    key?: string;
}

// A park rail/box, placed in the world (classic world only)
export interface GroundFeature extends ParkFeature {
    centerX(z: number): number;
    // A feature that runs its own way (a real resort's park): x and z
    // above are across and along it, from this point in this direction.
    // Leave out: it runs straight down the slope (+z), as on the classic maps.
    frame?: { ox: number; oz: number; dirX: number; dirZ: number };
}

export interface Ground {
    // Height of the snow surface
    surfaceHeight(x: number, z: number): number;
    // Optional: how far to raise the skier MODEL so it is drawn on top of
    // the snow mesh (which can be a little higher than the real surface
    // between its points). Leave out = 0.
    drawnLift?(x: number, z: number): number;
    // Optional: how much lower bare rock is drawn there than the real
    // surface (somebody falling down it lies on what you see). Leave out = 0.
    rockDrop?(x: number, z: number): number;
    // Optional: how much bare rock is at a point (0 = snow, 1 = rock).
    // Skiing onto rock is a crash. Leave out = no rock.
    rockAt?(x: number, z: number): number;
    // Steepness along a direction: positive = going downhill
    slopeAlong(x: number, z: number, dirX: number, dirZ: number): number;
    // 0 = groomed piste, 1 = deep untouched snow
    offPisteAmount(x: number, z: number): number;
    // Optional: how much of a mogul field it is here, 0..1 (resort/moguls.ts)
    mogulAt?(x: number, z: number): number;
    // The piste at a point (null = off piste)
    pisteAt(x: number, z: number): PisteInfo | null;
    // Where a run (and a restart, R) begins (onFoot: skis off, e.g. at
    // your home in the village)
    start(): { x: number; z: number; heading: number; onFoot?: boolean };
    // Keep the skier inside the world
    clampPosition(x: number, z: number): [number, number];
    // True once the skier has skied out of the end of the run
    pastFinish(x: number, z: number, speed: number): boolean;
    // Park rails and boxes
    features: GroundFeature[];
    featureTop(feature: GroundFeature, z: number): number;
    // Which side of a chairlift the up-going chairs are on (camera)
    liftUpSide: number;
    // false: the skier always faces roughly down the hill (+z) – the
    // classic mountain; true: any direction (a real mountain)
    freeHeading: boolean;
    // Shown in the pause menu; also keeps best scores per world
    id: string;
    name: string;
}

const notLoaded = (): never => { throw new Error('the world is not loaded yet'); };

export let surfaceHeight: Ground['surfaceHeight'] = notLoaded;
export let slopeAlong: Ground['slopeAlong'] = notLoaded;
export let drawnLift: (x: number, z: number) => number = () => 0;
export let rockDrop: (x: number, z: number) => number = () => 0;
export let rockAt: (x: number, z: number) => number = () => 0;
export let offPisteAmount: Ground['offPisteAmount'] = notLoaded;
export let mogulAt: (x: number, z: number) => number = () => 0;
export let pisteAt: Ground['pisteAt'] = notLoaded;
export let groundStart: Ground['start'] = notLoaded;
export let clampPosition: Ground['clampPosition'] = notLoaded;
export let pastFinish: Ground['pastFinish'] = notLoaded;
export let parkFeatures: GroundFeature[] = [];
export let featureTop: Ground['featureTop'] = notLoaded;
export let liftUpSide = 1;
export let freeHeading = false;
export let worldId = '';
export let worldName = '';
// Bare ground you can't ski on (a road, a station): what it is, or ''
export let noSnowAt: (x: number, z: number) => string = () => '';

// A resort's park, once it's built (after the ground is registered)
export function setParkFeatures(features: GroundFeature[], top: Ground['featureTop']) {
    parkFeatures = features;
    featureTop = top;
}

export function setNoSnow(fn: (x: number, z: number) => string) {
    noSnowAt = fn;
}

export function setGround(ground: Ground) {
    surfaceHeight = ground.surfaceHeight;
    slopeAlong = ground.slopeAlong;
    drawnLift = ground.drawnLift ?? (() => 0);
    rockDrop = ground.rockDrop ?? (() => 0);
    rockAt = ground.rockAt ?? (() => 0);
    offPisteAmount = ground.offPisteAmount;
    mogulAt = ground.mogulAt ?? (() => 0);
    pisteAt = ground.pisteAt;
    groundStart = ground.start;
    clampPosition = ground.clampPosition;
    pastFinish = ground.pastFinish;
    parkFeatures = ground.features;
    featureTop = ground.featureTop;
    liftUpSide = ground.liftUpSide;
    freeHeading = ground.freeHeading;
    worldId = ground.id;
    worldName = ground.name;
    noSnowAt = () => '';
}

// The direction straight down the slope ("fall line"), in degrees like
// the skier's heading (0 = +z, 90 = +x)
export function fallLineHeading(x: number, z: number): number {
    const downX = surfaceHeight(x - 1, z) - surfaceHeight(x + 1, z);
    const downZ = surfaceHeight(x, z - 1) - surfaceHeight(x, z + 1);
    return Math.atan2(downX, downZ) * 180 / Math.PI;
}

// How far a heading points away from straight downhill: 0 = down the
// fall line, ±90 = across the slope, ±180 = uphill
export function headingFromFallLine(heading: number, x: number, z: number): number {
    const difference = heading - fallLineHeading(x, z);
    return ((difference % 360) + 540) % 360 - 180;
}

// The same as surfaceHeight (older name used by the effects)
export function groundHeight(x: number, z: number): number {
    return surfaceHeight(x, z);
}
