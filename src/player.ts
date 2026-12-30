import {
    surfaceHeight,
    slopeAlong,
    offPisteAmount,
    groundStart,
    clampPosition,
    pastFinish as skiedPastFinish,
    parkFeatures,
    featureTop,
    freeHeading,
    headingFromFallLine,
    fallLineHeading,
    rockAt,
    noSnowAt,
    mogulAt
} from './world/ground';
import type { GroundFeature } from './world/ground';
import type { FallCause } from './falls';
import { findCollision, findTreeCollision, pushOut, type TreeTrunk } from './world/obstacles';
import { standAt } from './world/decks';
import { judgeLanding, endRun, scoreSlide } from './tricks';
import { airRotation } from './skierRating';
import { showTrick } from './hud';
import type { PlayerInput } from './input';
import { glideStep, openWing, flight, LOWEST_OPENING } from './gliderFlight';
import { wingsuitStep, spreadWingsuit, suitFlight, LOWEST_SPREAD } from './wingsuitFlight';
import { careerFlight } from './career';
import { isOpen, lockedText } from './unlocks';
import { gear, waxFriction } from './equipment';
import { energy } from './restaurants';
import { powderDepth } from './weatherCycle';
import { snowHere } from './snowConditions';
import { setSnowfallIndoors } from './effects/snowfall';

// --------------------------------------------------
// PLAYER MOVEMENT PHYSICS
//
// All distances are in metres, speeds in metres per second (m/s).
// 1 m/s = 3.6 km/h.
//
// On the snow, the skier is pushed by gravity down the slope and slowed by
// snow friction, air resistance, carving and braking.
// In the air, the skier flies on a real curve (a parabola) until touching
// down, and the landing is judged by how hard and how straight it was.
// --------------------------------------------------

// ---------- TUNING VALUES ----------
const GRAVITY = 9.81;
const SNOW_FRICTION = 0.045;      // how sticky the groomed snow is (0 = ice)
const BARE_FRICTION = 0.6;        // skis on a road or a station's floor: they scrape to a stop
// Deep off-piste powder: slow, you sink in and it holds you back hard;
// fast, the skis float up and plane over it (much less drag)
const DEEP_SNOW_FRICTION_SLOW = 0.13;
const DEEP_SNOW_FRICTION_FAST = 0.045;
const POWDER_FLOAT_SPEED = 6;     // m/s: about this fast and you start to float
const POWDER_PLOUGH = 0.0015;     // the skis shove snow aside: resistance growing with speed²
const POWDER_TURNING = 0.75;      // turns are slower, smoother "surfy" arcs in powder
const AIR_DRAG_UPRIGHT = 0.0020;  // air resistance standing up
const AIR_DRAG_TUCK = 0.0009;     // air resistance in a tuck (W)
const PUSH_ACCELERATION = 3.0;    // skating/poling push at low speed (W)
const PUSH_MAX_SPEED = 6;         // pushing only helps below this speed
const SNOWPLOUGH_BRAKE = 3.5;     // S on its own
const HOCKEY_STOP_BRAKE = 9.0;    // S + turn
const CRASH_BRAKE = 6.5;          // sliding on your side after a crash (a body drags more than skis)
const GETTING_UP = 0.95;          // the last seconds of a crash: getting up (skier.ts GET_UP_TIME)...
const UP_BELOW = 2.5;             // ...which waits till you've slid to (nearly) a stop, m/s
const DOWN_LONGEST = 3;           // ...but never more than this many seconds longer
const CARVE_SPEED_LOSS = 0.03;    // skidding across the hill scrubs off speed
const CARVE_PUMP = 0.5;           // m/s² gained while carving a clean turn
const CARVE_LINK_BOOST = 1.0;     // m/s burst for linking one carve into the next
const CARVE_FULL_TIME = 0.7;      // seconds of carving for the full burst
const CARVE_MIN_TIME = 0.25;      // shorter wiggles don't count
const CARVE_GRACE = 0.45;         // seconds you can go straight between linked turns
const CARVE_MAX_HEADING = 60;     // beyond this the skis skid instead of carve
// Turning (see 'Steering' in physicsStep)
const EDGE_IN = 4.5;              // tipping the skis on edge takes ~0.2 s
const EDGE_OUT = 7;               // ...and flattening them is quicker
const SIDECUT_RADIUS = 11;        // m: the arc a ski on full edge carves by itself
const EDGE_GRIP = 20;             // m/s² of sideways pull the edges hold on groomed snow (~2 g, like a racer)
const PIVOT_RATE = 95;            // °/s: twisting the skis round when slow
const SKID_SCRUB = 0.06;          // skidding sideways scrubs off speed
const SKID_DRIFT = 0.07;          // ...and slides you out of the turn
const POP_MIN = 2.5;              // upward speed from a quick tap of SPACE
const POP_MAX = 5.0;              // ...and from a fully loaded jump
const POP_CHARGE_TIME = 0.7;      // seconds of holding SPACE for a full load
const LATE_POP = 0.15;            // releasing this soon after leaving a kicker still pops
const MAX_CLIMB = 1.2;           // steepest the snow can rise under the skis (rise per metre, ~50°)
const TAKEOFF_THRESHOLD = 0.002;  // metres the ground must fall away (per step) to leave it
const POWDER_ABSORB = 0.02;       // ...deep soft snow swallows small rolls: you stay in it
// Moguls (resort/moguls.ts): every bump that pushes you up costs speed
// (your legs soak it up), and too hard a push at once throws you off
const MOGUL_DRAG = 0.12;          // m/s of speed lost per m/s the snow pushes you up
const MOGUL_REACH = 0.03;         // metres a step the legs reach down into a trough before you fly
const MOGUL_BUCK = 16;            // m/s of push within about 0.15 s that throws you off
let mogulPush = 0;
const MAX_HEADING = 90;           // degrees left/right of straight downhill
const SPIN_RATE = 360;            // degrees per second while spinning in the air
const SPIN_WINDUP = 0.3;          // seconds in the air before reaching full spin speed
const FLIP_RATE = 380;            // degrees per second while flipping (W/S in the air)
const ROTATION_COMMIT = 0.2;      // seconds after takeoff the way you spin/flip can still be chosen
const ROTATION_OPEN = 1.2;        // how fast a rotation slows, keys let go (opening up)...
const ROTATION_CHECK = 2.6;       // ...and checking it with the other key
const AIR_SETTLE_MIN = 90;        // deg/s: slowest the skier straightens out after letting go of A/D or W/S
const SKIER_RADIUS = 0.35;        // for bumping into trees

// On a sled (a wooden Davos sled: ash runners shod with steel)
const SLED_FRICTION = 0.035;      // on the packed sled run (steel on packed snow)
const SLED_DEEP_FRICTION = 0.22;  // ...in deep snow off it: it ploughs in and slows hard
const SLED_DRAG = 0.0045;         // sitting up in the wind
const SLED_TURN = 0.95;           // rad/s: leaning and dragging a heel
const SLED_TURN_SLOW = 0.3;       // ...a share of it when (nearly) stopped: shuffling round
const SLED_HEEL_DRAG = 0.04;      // the dragging heel slows you a little (per m/s)
const SLED_BRAKE = 4.5;           // both heels dug in (S)
const SLED_PUSH = 2.8;            // pushing along with the hands (W; enough to get out of deep snow)...
const SLED_PUSH_MAX = 2.5;        // ...only when slow
const SLED_SIDE_TURN = 1.6;       // rad/s at most: the runners won't slide sideways, so a
                                  // sideways tilt (a banked bend, the snow walls) turns you
export const CRASH_DURATION = 2.3; // seconds from falling to standing again after a crash

// Where a rail/box is across the slope at a given z
function featureX(feature: GroundFeature, z: number): number {
    return feature.centerX(z) + feature.x;
}

// A point in a feature's own frame: [across, along]. (Classic features
// run down the slope, +z: their frame is the world's.)
function toFeature(feature: GroundFeature, x: number, z: number): [number, number] {
    const f = feature.frame;
    if (!f) return [x, z];
    const dx = x - f.ox, dz = z - f.oz;
    return [dx * f.dirZ - dz * f.dirX, dx * f.dirX + dz * f.dirZ];
}

function fromFeature(feature: GroundFeature, across: number, along: number): [number, number] {
    const f = feature.frame;
    if (!f) return [across, along];
    return [f.ox + f.dirX * along + f.dirZ * across, f.oz + f.dirZ * along - f.dirX * across];
}

// The way a feature runs (degrees, like the skier's heading)
function featureHeading(feature: GroundFeature): number {
    return feature.frame ? Math.atan2(feature.frame.dirX, feature.frame.dirZ) * 180 / Math.PI : 0;
}

// Physics runs in small fixed steps so it behaves the same at any frame rate
const PHYSICS_STEP = 1 / 120;

// ---------- PLAYER STATE ----------
// Everything we know about the skier right now.
// Other files (camera, tracks, spray, model) read from this.
export const player = {
    // (resetPlayer() puts the skier at the start once the world is loaded)
    x: 0,
    z: 0,
    y: 0,                     // height of the skier's feet
    speed: 0,                 // m/s along the snow, in the heading direction
    heading: 0,               // degrees, 0 = straight downhill

    airborne: false,
    airTime: 0,               // seconds since leaving the snow
    verticalVelocity: 0,      // m/s upwards while in the air
    groundVerticalSpeed: 0,   // how fast the snow under us rises/falls (m/s)
    heightAboveGround: 0,

    airRotation: 0,           // spin during the current jump
    landedRotation: 0,        // spin kept from earlier jumps (e.g. riding switch)

    flipRotation: 0,          // front (+) or back (-) flip during the current jump
    grabbing: false,          // holding a grab (SHIFT) right now
    grabTime: 0,              // seconds spent grabbing during this jump
    flipInput: 0,             // +1 front flip key held, -1 back flip key held
    jumpCharge: 0,            // 0..1 how loaded the jump is (holding SPACE)

    sliding: -1,              // which rail/box we are sliding on (-1 = none)
    slideStance: 0,           // 0 = skis along the rail, 90 = sideways
    slideDistance: 0,

    carvingLean: 0,
    edge: 0,                  // how far the skis are tipped on edge: -1 hard right .. +1 hard left
    skid: 0,                  // 0 a clean carve .. 1 the skis sliding sideways
    turnForce: 0,             // sideways pull of the turn, m/s² (+ = turning left)
    carveDirection: 0,        // -1/+1 the way the current carve turns (0 = none)
    carveTime: 0,             // seconds the current carve has been held
    carveGrace: 0,            // seconds since letting go of the turn
    landingCompression: 0,
    tucking: false,
    crashTimer: 0,            // > 0 while lying in the snow after a crash
    fallCause: '' as FallCause,   // what threw you (falls.ts: how you go down)
    crashSpeed: 0,            // how fast you were going just before it (m/s)
    rubble: 0,                // on avalanche debris, 0..1 (resort/resortAvalanche.ts)
    smashed: [] as { x: number; y: number; z: number; size: number }[],     // chunks of it you just burst (for the snow thrown up)
    onRock: 0,                // how rocky it is under the skis (0 snow .. 1 bare rock; 0 in the air)
    swept: false,             // carried off or buried by an avalanche (resort/resortAvalanche.ts)
    tumbling: false,          // crashed on rocks: falling down them until there is snow
    riding: false,            // sitting on the chairlift
    inTaxi: false,            // riding in a taxi (riding is true too)
    inHeli: false,            // flying in the helicopter (riding and inTaxi are true too)
    onCarpet: false,          // standing on the lift's moving carpet
    queued: false,            // in the queue for a chairlift, or going through its gate (the lift moves you)
    hall: 0,                  // riding, inside a lift station's hall (0..1): the camera stays in it...
    hallAside: 0,             // ...this far to your side (metres; + is away from the lift)
    chairWait: 0,             // seconds until the chair arrives (waiting at the loading line)
    towed: -1,                // which T-bar is pulling the skier up (-1 = none)

    // Speed flying (G in the air; see gliderFlight.ts)
    gliding: false,           // flying under the wing
    wingOpen: 0,              // 0 = just pulled out .. 1 = fully inflated
    glideBank: 0,             // degrees the wing is banked (+ = turning left)
    glideBrake: 0,            // 0..1 both brakes pulled (S)
    glideSpeedBar: 0,         // 0..1 speed bar pushed (W)

    // The wingsuit (V high in the air; see wingsuitFlight.ts)
    wingsuit: false,          // flying in the wingsuit
    suitOpen: 0,              // 0 = arms in .. 1 = fully spread
    suitBank: 0,              // degrees banked (+ = turning left)
    suitPitch: 0,             // -1 flare (S) .. +1 dive (W)
    skisOnBack: false,        // skis strapped on the back (from the wingsuit until you land)

    // On foot (F: skis off, carried on the shoulder)
    onFoot: false,
    onDeck: '' as string,       // standing on a platform or stairs (world/decks.ts): which
    walkSpeed: 0,             // m/s forwards (negative = stepping back)
    walkCycle: 0,             // steps taken (for the walking animation)
    climbing: false,          // led up a mountain on foot (resort/matterhornClimb.ts)
    scramble: 0,              // 0 walking .. 1 climbing hand over hand (steep rock, while climbing)
    pressedToRock: false,     // stopped and pressed against the rock (rockfall)
    digging: false,           // digging someone out of avalanche debris (resort/avalancheRescue.ts)
    shovel: -1,               // the shovel in your hands: how far through a scoop, 0..1 (-1: put away; resort/shovel.ts)
    shovelBody: { spine: 0, twist: 0, knees: 0 },   // ...and how the body moves with it (degrees)
    gearScattered: false,     // a yard sale: skis and poles lying around the slope (yardSale.ts)
    indoors: false,           // inside your home (resort/homeInterior.ts)
    skiJumper: false,         // on the ski jump: no poles, a jumper's crouch and flight (resort/skiJump.ts)
    akja: false,              // towing the patrol's rescue sled: a hand on each handle, no poles (resort/skiPatrol.ts)
    sledding: false,          // sitting on a sled, skis on the back (resort/sledRuns.ts)
    fishing: '' as '' | 'drill' | 'sit',    // ice fishing (resort/iceFishing.ts): drilling the hole, or sat on the bucket
    fishDrill: 0,             // ...how far through the ice the drill is (0..1)
    inCrevasse: false,        // fallen into a crevasse, until the rescue (resort/crevasses.ts moves you)
    rocketBurn: 0,            // seconds of the rocket's burn left (B; see rocket.ts for how it looks)
    rocketFlight: false,      // up on the rocket, until you land
    rocketUsed: false,        // fired this flight (it's refuelled when you land)
    skinning: false,          // climbing skins on the skis: walking uphill on them (K)
    gearChange: '' as '' | 'off' | 'on',    // taking the skis off / putting them on right now
    gearProgress: 0           // 0..1 through that (the skier stands still meanwhile)
};

// Extra information produced this frame for the animation/effects
export interface PlayerFrame {
    steering: number;          // +1 left, -1 right, 0 straight
    braking: boolean;
    hockeyStopping: boolean;
    landedThisFrame: boolean;
    resetThisFrame: boolean;
}

let jumpWasPressed = false;
let resetWasPressed = false;
let glideWasPressed = false;
let suitWasPressed = false;
let pullWarned = false;
const PULL_WARNING = 120;           // metres above the ground: open the parachute!
let feetWasPressed = false;

// ---------- ON FOOT ----------
// Ski boots are not made for walking: slow, careful steps. Running
// (SHIFT) is a clumsy jog. Deep snow and uphill slow you down, and
// slopes steeper than about 37° are too steep to climb.
const WALK_SPEED = 2.7;          // m/s: a fast walk (10 km/h)
const RUN_SPEED = 5.8;           // ...and a run (SHIFT, 21 km/h)
const BACK_SPEED = 1.4;
const WALK_TURN = 150;            // degrees per second
const MAX_WALK_SLOPE = 0.75;      // rise per metre (~37°)
// Metres per full step cycle (left + right): longer steps when jogging,
// so the steps don't just get faster (~1.7 steps a second walking,
// ~2.7 jogging, like real people)
function strideLength(speed: number) {
    return 1.1 + 0.38 * speed;
}
const WALKER_RADIUS = 0.3;

// Ski touring (K: climbing skins on): the skins grip, so you can walk
// straight up a slope on the skis, sliding them forward a step at a
// time. Steeper than about 35° the skins slip: you zig-zag up across
// the slope instead, as real ski tourers do. Downhill they brake.
// The rocket (B): a short boost straight up, 1.25 s of thrust (about
// 120 m; press again in the air for another). On the way up you're
// streamlined; falling you're a skydiver (about 200 km/h at most)
const ROCKET_THRUST = 45;         // m/s² (about 4.6 g)
const ROCKET_BURN = 1.25;         // seconds
const FALL_DRAG = 9.81 / (55 * 55);
const RISE_DRAG = FALL_DRAG * 0.25;
let rocketWasPressed = false;
let rocketTop = 0;                // the highest you got above the snow this flight

const SKIN_SPEED = 2.0;           // m/s on the flat (a brisk touring pace, sped up)
const SKIN_PUSH = 3.0;            // pushing hard (SHIFT)
const MAX_SKIN_SLOPE = 0.85;      // rise per metre (~40°)
let skinSteepWarned = 0;

// Taking the skis off / putting them on takes a moment (seconds), and the
// skis change places part-way through (see the animation in skier.ts)
const SKIS_OFF_TIME = 1.8;
const SKIS_ON_TIME = 2.0;
export const SKIS_OFF_SWAP = 0.55;     // share of the way: stepped out, skis picked up
export const SKIS_ON_SWAP = 0.5;       // ...skis set down on the snow, stepping in

// Something else can lead the way on foot (the Matterhorn's guided
// climb: resort/matterhornClimb.ts): it moves the walker instead of the
// keys doing it. null = walk freely
let walkLeader: ((dt: number, input: PlayerInput) => void) | null = null;
// Inside a home (resort/homeInterior.ts): its own walking, within the room
let indoorWalk: ((dt: number, input: PlayerInput) => void) | null = null;
export function setIndoorWalk(walk: ((dt: number, input: PlayerInput) => void) | null) {
    indoorWalk = walk;
    player.indoors = !!walk;
    // (no snow falling indoors)
    setSnowfallIndoors(!!walk);
}

export function setWalkLeader(leader: ((dt: number, input: PlayerInput) => void) | null) {
    walkLeader = leader;
    player.climbing = !!leader;
}

function walkStep(dt: number, input: PlayerInput) {
    // (indoors the floor is flat: no scrambling)
    if (indoorWalk) { player.scramble = 0; indoorWalk(dt, input); return; }
    if (walkLeader) { walkLeader(dt, input); return; }
    const turn = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    player.heading += turn * WALK_TURN * dt;
    player.heading = ((player.heading % 360) + 540) % 360 - 180;

    const forward = (input.accelerate ? 1 : 0) - (input.brake ? 1 : 0);
    const skins = player.skinning;
    let target = skins
        ? (forward > 0 ? (input.grab ? SKIN_PUSH : SKIN_SPEED) * gear.climb : forward < 0 ? -BACK_SPEED * 0.6 : 0)
        : (forward > 0 ? (input.grab ? RUN_SPEED : WALK_SPEED) : forward < 0 ? -BACK_SPEED : 0);
    // wading through powder (not in the village: its lanes are trodden
    // down; on skis you stay on top of it, nearly)
    const nearHouse = findTreeCollision(player.x, player.z, 12)?.name === 'house';
    if (!nearHouse) target *= 1 - (skins ? 0.12 : 0.45) * offPisteAmount(player.x, player.z);
    target *= 1 + 0.15 * energy();          // (fed at a mountain restaurant: a quicker walk)

    const h = player.heading * Math.PI / 180;
    const dirX = Math.sin(h) * Math.sign(target || 1), dirZ = Math.cos(h) * Math.sign(target || 1);
    // (on skins: the hill's slope over a few metres, not every little bump)
    const slope = skins
        ? (surfaceHeight(player.x + dirX * 2, player.z + dirZ * 2) - surfaceHeight(player.x - dirX * 2, player.z - dirZ * 2)) / 4
        : slopeAlong(player.x, player.z, dirX, dirZ);
    if (skins) {
        // the skins grip up to ~35°; steeper, they slip: zig-zag
        if (slope > 0) target *= Math.max(0, 1 - Math.pow(slope / MAX_SKIN_SLOPE, 4));
        if (slope > MAX_SKIN_SLOPE * 0.95 && forward > 0) {
            skinSteepWarned -= dt;
            if (skinSteepWarned <= 0) { showTrick('TOO STEEP FOR THE SKINS: ZIG-ZAG UP ACROSS THE SLOPE', 2); skinSteepWarned = 3; }
        }
        // going down with skins on: they brake, a slow glide
        if (slope < 0 && forward > 0) target *= 1 + Math.min(0.6, -slope * 1.5);
    } else if (slope > 0) {
        // Uphill on foot: a bit slower as it steepens; from ~25° you lean
        // in and scramble up on hands and feet (slower, but you get up);
        // only past ~50° is it too steep
        const scramble = Math.max(0, Math.min(1, (slope - 0.45) / 0.35));
        player.scramble += (scramble - player.scramble) * Math.min(1, dt * 3);
        target *= 1 - 0.3 * Math.min(1, slope / MAX_WALK_SLOPE);
        target *= 1 - 0.3 * player.scramble;
        if (slope > 1.0) target *= Math.max(0, 1 - (slope - 1.0) / 0.25);
        if (input.grab) target *= 1 - 0.5 * player.scramble;      // (no running up on all fours)
    }
    if (!skins && slope <= 0.45) player.scramble += (0 - player.scramble) * Math.min(1, dt * 3);
    if (skins) player.scramble = 0;

    player.walkSpeed += (target - player.walkSpeed) * Math.min(1, dt * 6);
    let x = player.x + Math.sin(h) * player.walkSpeed * dt;
    let z = player.z + Math.cos(h) * player.walkSpeed * dt;

    // Bump into trees, walls and posts (no crash: you just stop at them)
    // (not platforms and stairs: you climb them, world/decks.ts)
    // (a few times: out of one thing may be into the next)
    for (let k = 0; k < 3; k++) {
        const hit = findCollision(x, z, WALKER_RADIUS, climbable);
        if (!hit) break;
        ({ x, z } = pushOut(hit, x, z, WALKER_RADIUS));
    }
    [x, z] = clampPosition(x, z);
    let stand = standAt(x, z, surfaceHeight(x, z), player.y, !!player.onDeck);
    if (stand.blocked) {
        // a wall or a drop: stay put (or slide along it, if one way is free)
        const alongX = standAt(x, player.z, surfaceHeight(x, player.z), player.y, !!player.onDeck);
        const alongZ = standAt(player.x, z, surfaceHeight(player.x, z), player.y, !!player.onDeck);
        if (!alongX.blocked) { z = player.z; stand = alongX; }
        else if (!alongZ.blocked) { x = player.x; stand = alongZ; }
        else { x = player.x; z = player.z; stand = standAt(x, z, surfaceHeight(x, z), player.y, !!player.onDeck); player.walkSpeed = 0; }
    }
    player.onDeck = stand.deck ? stand.deck.tag ?? 'deck' : '';
    const y = stand.y;
    player.groundVerticalSpeed = dt > 0 ? (y - player.y) / dt : 0;
    player.x = x; player.z = z; player.y = y;
    player.speed = Math.abs(player.walkSpeed);
    player.walkCycle += player.walkSpeed * dt / (skins ? 1.5 + 0.2 * Math.abs(player.walkSpeed) : strideLength(Math.abs(player.walkSpeed)));
}

const climbable = (t: TreeTrunk) => t.name === 'THE PLATFORM' || t.name === 'THE STAIRS';

function clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, value));
}

// Put the skier somewhere else, standing still (used by the piste map),
// skis on (or off: onFoot)
export function placePlayer(x: number, z: number, heading: number, onFoot = false) {
    resetPlayer();
    player.onFoot = onFoot;
    player.onDeck = '';
    player.x = x;
    player.z = z;
    player.y = surfaceHeight(x, z);
    player.heading = heading;
}

// You chose to start again (R, or RESTART RUN in the menu): told to those
// that must not count what was going on (an unbanked skill chain is
// dropped, not paid). Not when the run ends by itself past the finish.
// (an event on the window, not a list here: the modules that listen load
// before this one has finished loading)
// (and the name written out in each: a constant wouldn't be ready either)
export function onRestartRun(listener: () => void) {
    window.addEventListener('alpine-restart-run', listener);
}
export function restartRun() {
    window.dispatchEvent(new Event('alpine-restart-run'));
    resetPlayer();
}

export function resetPlayer() {
    const start = groundStart();
    player.x = start.x;
    player.z = start.z;
    player.y = surfaceHeight(start.x, start.z);
    player.speed = 0;
    player.heading = start.heading;
    player.airborne = false;
    player.airTime = 0;
    player.verticalVelocity = 0;
    player.groundVerticalSpeed = 0;
    player.heightAboveGround = 0;
    player.rocketBurn = 0;
    player.rocketFlight = false;
    player.rocketUsed = false;
    player.gearScattered = false;
    player.airRotation = 0;
    player.landedRotation = 0;
    player.carvingLean = 0;
    player.edge = 0;
    player.skid = 0;
    player.turnForce = 0;
    player.carveDirection = 0;
    player.carveTime = 0;
    player.landingCompression = 0;
    player.crashTimer = 0;
    player.rubble = 0;
    player.onRock = 0;
    player.swept = false;
    player.tumbling = false;
    tumbleTime = 0;
    player.riding = false;
    player.onDeck = '';
    player.inTaxi = false;
    player.inHeli = false;
    player.onCarpet = false;
    player.queued = false;
    player.chairWait = 0;
    player.towed = -1;
    player.flipRotation = 0;
    player.grabbing = false;
    player.grabTime = 0;
    player.jumpCharge = 0;
    player.sliding = -1;
    player.slideStance = 0;
    player.gliding = false;
    player.wingOpen = 0;
    player.glideBank = 0;
    player.wingsuit = false;
    player.suitOpen = 0;
    player.suitBank = 0;
    player.suitPitch = 0;
    player.skisOnBack = false;
    player.sledding = false;
    player.inCrevasse = false;
    player.skinning = false;
    player.onFoot = !!start.onFoot;
    player.walkSpeed = 0;
    player.gearChange = '';
    player.gearProgress = 0;
    endRun();
}

// W / S in the wingsuit this frame
let suitDive = 0;
let suitFlare = 0;

// W / S under the wing this frame
let glideSpeedBar = 0;
let glideBrake = 0;

// Flip keys held down since before take-off (ignored until released)
let frontFlipLocked = false;
let backFlipLocked = false;
let skinsWasPressed = false;

// ---------- LANDING ----------
function land(groundY: number, frame: PlayerFrame) {
    // Touching down under the wing: a flight, not a trick (no air-time
    // bonus); the wing collapses behind you (glider.ts)
    const wasFlying = player.gliding;
    // In the wingsuit, without the parachute: nobody lands that
    const inSuit = player.wingsuit;
    if (inSuit) {
        player.wingsuit = false;
        player.suitBank = 0;
        player.airTime = 0;
        showTrick('NO PARACHUTE!', 2.5);
    }
    if (wasFlying) {
        player.gliding = false;
        player.airTime = 0;
        player.glideBank = 0;
    }

    const headingRadians = player.heading * Math.PI / 180;
    const slope = slopeAlong(player.x, player.z, Math.sin(headingRadians), Math.cos(headingRadians));
    const slopeLength = Math.sqrt(1 + slope * slope);

    // Split the flying velocity into "into the slope" (impact)
    // and "along the slope" (speed we keep)
    const impact = (player.speed * slope - player.verticalVelocity) / slopeLength;
    const speedAlongSlope = (player.speed + player.verticalVelocity * slope) / (1 + slope * slope);

    // Deep powder cushions a landing (like landing on a mattress);
    // the hard groomed piste does not
    const cushion = 1 - 0.35 * offPisteAmount(player.x, player.z);

    // (a sled over a bump: no trick to score; only a very hard landing throws you off)
    const quality = inSuit ? 'crash' : player.sledding ? (impact * cushion > 9 ? 'crash' : 'clean') : judgeLanding({
        spin: player.airRotation,
        flip: player.flipRotation,
        grabTime: player.grabTime,
        stillGrabbing: player.grabbing,
        airTime: player.airTime
    }, impact * cushion);

    player.y = groundY;
    player.airborne = false;
    player.verticalVelocity = 0;
    if (player.rocketFlight) showTrick(`ROCKET FLIGHT · ${Math.round(rocketTop)} M UP`, 3);
    player.rocketFlight = false;
    player.rocketBurn = 0;
    player.rocketUsed = false;          // (refuelled)
    player.speed = Math.max(0, speedAlongSlope);
    player.groundVerticalSpeed = player.speed * slope;
    player.landingCompression = Math.min(0.35, 0.04 + Math.max(0, impact) * 0.025);

    // Keep whole half-turns (landing backwards = riding switch)
    player.landedRotation += player.airRotation;
    player.landedRotation = Math.round(player.landedRotation / 180) * 180;
    player.airRotation = 0;
    player.flipRotation = 0;
    player.grabTime = 0;
    player.grabbing = false;

    if (quality === 'crash') {
        player.crashTimer = CRASH_DURATION;
        player.fallCause = 'landing';
        player.speed *= 0.4;
        player.landedRotation = 0;
    } else if (quality === 'sketchy') {
        player.speed *= 0.75;
    }
    // Skis on the back (the wingsuit, then the parachute): you land on
    // your feet, running out the last of the speed; F puts the skis on.
    // (a crash: they were torn off the back, and you lie on the snow with
    // them, as after any fall)
    let onFeet = false;
    if (player.skisOnBack) {
        player.skisOnBack = false;
        if (quality !== 'crash') {
            player.onFoot = true;
            player.walkSpeed = Math.min(player.speed, 4);
            player.speed = player.walkSpeed;
            player.landedRotation = 0;
            onFeet = true;
        }
    }
    if (wasFlying && quality !== 'crash' && flight.time > 1.5) {
        const dropped = Math.max(0, flight.startY - groundY);
        showTrick(`FLIGHT  ${Math.round(flight.distance)} M  ·  ${flight.time.toFixed(1)} S  ·  ${Math.round(dropped)} M DOWN`, 3.5);
        if (flight.distance > 100) careerFlight();
    }
    if (onFeet) showTrick('LANDED ON YOUR FEET · F TO PUT YOUR SKIS ON', 3.5);

    frame.landedThisFrame = true;
}

// ---------- ROCKS ----------
// Bare rock (steep faces where the snow can't stick): skis can't hold on
// it. Ski onto it and you fall, and keep tumbling down the steepest way
// until you reach snow again; only there can you get up.
const ROCK_CRASH = 0.55;            // how rocky (0..1) counts as rock
const ROCK_SNOW = 0.4;              // ...and below this it's snow again
const ROCK_GRACE = 1.0;             // seconds after getting up (to ski away)
const TUMBLE_SPEED = 3;             // falling down the rocks at least this fast (m/s)
const TUMBLE_LONGEST = 10;          // (stuck in a rocky hollow: get up anyway)
let rockGrace = 0;
let tumbleTime = 0;

function hitRocks(dt: number) {
    const rock = player.airborne ? 0 : rockAt(player.x, player.z);
    player.onRock = rock;
    if (player.crashTimer > 0) {
        rockGrace = ROCK_GRACE;
        // (bouncing down a steep face leaves the ground: what counts is
        // the rock under you)
        const under = rockAt(player.x, player.z);
        // (any crash that slides onto rock becomes a fall down it too)
        if (!player.tumbling && under >= ROCK_CRASH && tumbleTime < TUMBLE_LONGEST) player.tumbling = true;
        if (player.tumbling) tumble(dt, under);
        return;
    }
    rockGrace = Math.max(0, rockGrace - dt);
    tumbleTime = 0;
    if (player.airborne || rockGrace > 0 || player.speed < 1 || rock < ROCK_CRASH) return;
    showTrick('ON THE ROCKS!');
    player.crashTimer = CRASH_DURATION;
    player.fallCause = 'rocks';
    player.tumbling = true;
    tumbleTime = 0;
    player.speed = Math.max(TUMBLE_SPEED, player.speed * 0.5);
    player.airRotation = 0;
    player.flipRotation = 0;
    player.landedRotation = 0;
}

// Falling down the rocks: turned to the fall line, never stopping on
// them, and you only come to rest (and get up) once on snow
function tumble(dt: number, rock: number) {
    tumbleTime += dt;
    if (rock < ROCK_SNOW || tumbleTime > TUMBLE_LONGEST) {
        player.tumbling = false;
        return;
    }
    player.crashTimer = Math.max(player.crashTimer, 0.9);
    const turn = headingFromFallLine(player.heading, player.x, player.z);
    player.heading -= Math.sign(turn) * Math.min(Math.abs(turn), 160 * dt);
    player.speed = Math.max(player.speed, TUMBLE_SPEED);
}

// ---------- TREES ----------
function hitTrees() {
    // Trees are about 8 m tall: high jumps fly over them
    if (player.airborne && player.y - surfaceHeight(player.x, player.z) > 6) return;

    const tree = findCollision(player.x, player.z, SKIER_RADIUS);
    if (!tree) return;

    // Push the skier back out of the trunk (a tiny gap so we are clearly
    // outside next frame; straight out sideways from a railway track)
    const out = pushOut(tree, player.x, player.z, SKIER_RADIUS);
    const normalX = out.nx, normalZ = out.nz;
    player.x = out.x;
    player.z = out.z;
    // (out of one thing may be into the next)
    for (let k = 0; k < 2; k++) {
        const next = findCollision(player.x, player.z, SKIER_RADIUS);
        if (!next) break;
        ({ x: player.x, z: player.z } = pushOut(next, player.x, player.z, SKIER_RADIUS));
    }

    const hardHit = player.speed > 4 && player.crashTimer <= 0;
    if (hardHit) {
        showTrick(`HIT ${tree.name ?? 'A TREE'}!`);
        player.crashTimer = CRASH_DURATION;
        player.fallCause = 'hit';
        player.airRotation = 0;
        player.flipRotation = 0;
        player.landedRotation = 0;
    }

    // Only stop the part of the movement that goes INTO the trunk and turn
    // the skis to slide along its side. (Setting the speed to 0 but still
    // facing the tree made gravity push us straight back in every frame:
    // stuck, only able to turn.)
    // After a crash the skier gets up with the skis pointing downhill
    // (the steepest way down the slope), so it's easy to ski away
    const h = player.heading * Math.PI / 180;
    let dirX = Math.sin(h);
    let dirZ = Math.cos(h);
    if (hardHit) {
        const downX = surfaceHeight(player.x - 1, player.z) - surfaceHeight(player.x + 1, player.z);
        const downZ = surfaceHeight(player.x, player.z - 1) - surfaceHeight(player.x, player.z + 1);
        const steep = Math.hypot(downX, downZ);
        if (steep > 0.01) { dirX = downX / steep; dirZ = downZ / steep; }
        // (but not facing back into it, e.g. a track across the slope:
        // along it instead, the downhill way)
        const back = dirX * normalX + dirZ * normalZ;
        if (back < 0.15) {
            // along it (the way that goes down more), a little away from it
            let ax = -normalZ, az = normalX;
            // (judged over 10 m each way: right beside it, the bank can mislead)
            const ahead = surfaceHeight(player.x + ax * 10, player.z + az * 10);
            const behind = surfaceHeight(player.x - ax * 10, player.z - az * 10);
            if (behind < ahead) { ax = -ax; az = -az; }
            // (straight along it: turned away, on a steep side slope, you'd be
            // skating uphill and couldn't move)
            dirX = ax + 0.02 * normalX;
            dirZ = az + 0.02 * normalZ;
            const l = Math.hypot(dirX, dirZ) || 1;
            dirX /= l; dirZ /= l;
        }
        player.heading = Math.atan2(dirX, dirZ) * 180 / Math.PI;
    }
    const into = dirX * normalX + dirZ * normalZ;
    if (into >= 0) {            // already moving away from the tree
        if (hardHit) player.speed = 0;
        return;
    }

    dirX -= into * normalX;
    dirZ -= into * normalZ;
    let along = Math.hypot(dirX, dirZ);
    if (along < 0.2) {
        // Head-on: pick the side of the trunk that goes downhill
        const side = normalX >= 0 ? 1 : -1;
        dirX = -normalZ * side;
        dirZ = normalX * side;
        const fall = fallLineHeading(player.x, player.z) * Math.PI / 180;
        if (dirX * Math.sin(fall) + dirZ * Math.cos(fall) < 0) { dirX = -dirX; dirZ = -dirZ; }
        along = 1;
    } else {
        dirX /= along;
        dirZ /= along;
    }
    player.heading = Math.atan2(dirX, dirZ) * 180 / Math.PI;
    player.speed = hardHit ? 0 : player.speed * along;
}

// ---------- RAILS AND BOXES ----------
// Land on one from above (from its snow ramp or with a jump) to slide
// along it. Skis must point along it, or sideways for a boardslide.
// Hitting one from the side or below is a crash.

const RAIL_FRICTION = 0.05;
const BOX_FRICTION = 0.07;

function slideName(): string {
    const feature = parkFeatures[player.sliding];
    const sideways = player.slideStance !== 0;
    const name = feature.name ?? (feature.kind === 'rail' ? 'RAIL' : 'BOX');
    return sideways ? `BOARDSLIDE ${name}` : `50-50 ${name}`;
}

function startSlide(index: number, top: number) {
    // How the skier arrives: skis must be along the rail or across it
    const stance = ((Math.abs(player.airRotation + player.landedRotation) % 180) + 180) % 180;
    const along = Math.min(stance, 180 - stance) < 35;
    const across = Math.abs(stance - 90) < 35;
    const flipOk = Math.abs(player.flipRotation) % 360 < 40 || Math.abs(player.flipRotation) % 360 > 320;

    const feature = parkFeatures[index];
    const off = ((player.heading - featureHeading(feature)) % 360 + 540) % 360 - 180;
    if ((!along && !across) || !flipOk || Math.abs(off) > 45) {
        bail('BAILED!');
        return;
    }

    player.sliding = index;
    player.slideStance = across ? 90 : 0;
    player.slideDistance = 0;
    player.airborne = false;
    player.y = top;
    player.heading = featureHeading(feature);
    player.airRotation = 0;
    player.flipRotation = 0;
    player.landedRotation = Math.round(player.landedRotation / 180) * 180;
    player.grabbing = false;
    player.grabTime = 0;
}

function endSlide(pop: number) {
    const clean = player.slideDistance > 0.5;
    scoreSlide(slideName(), player.slideDistance, clean);

    player.sliding = -1;
    player.airborne = true;
    player.airTime = 0;
    player.verticalVelocity = player.groundVerticalSpeed + pop;
}

function bail(message: string) {
    showTrick(message);
    player.crashTimer = CRASH_DURATION;
    player.fallCause = 'rail';
    player.speed *= 0.3;
    player.airRotation = 0;
    player.flipRotation = 0;
    player.landedRotation = 0;
    player.sliding = -1;
}

let heldDown = 0;                 // seconds a crash has been held down, still sliding

// While sliding: gravity along the feature, a little friction
function slideStep(dt: number) {
    const feature = parkFeatures[player.sliding];
    let along = toFeature(feature, player.x, player.z)[1];
    const slope = (featureTop(feature, along + 0.5) - featureTop(feature, along - 0.5));
    const slopeLength = Math.sqrt(1 + slope * slope);
    const friction = feature.kind === 'rail' ? RAIL_FRICTION : BOX_FRICTION;

    let acceleration = -GRAVITY * slope / slopeLength - friction * GRAVITY / slopeLength;
    acceleration -= AIR_DRAG_UPRIGHT * player.speed * player.speed;
    player.speed = Math.max(0, player.speed + acceleration * dt);

    along += player.speed * dt;
    player.slideDistance += player.speed * dt;
    [player.x, player.z] = fromFeature(feature, featureX(feature, along), along);
    const top = featureTop(feature, along);
    player.groundVerticalSpeed = (top - player.y) / dt;
    player.y = top;

    // Off the end (or too slow to stay on)
    if (along > feature.z + feature.length || player.speed < 0.5) {
        endSlide(0);
    }
}

// Coming in to a rail or box: on its snow ramp (or in the air just
// before it), lined up roughly, you're eased onto its line, as a rider
// steers the last metres onto a rail
const LINE_UP = 4.5;              // metres before it
const LINE_UP_WIDTH = 1.6;        // metres either side of its line
const LINE_UP_ANGLE = 40;         // degrees off its way
const LINE_UP_SPEED = 1.4;        // m/s sideways at most

// Is the skier touching a rail or box this step?
function checkFeatures(dt: number) {
    for (let i = 0; i < parkFeatures.length; i++) {
        const feature = parkFeatures[i];
        const [across, along] = toFeature(feature, player.x, player.z);
        if (along >= feature.z - LINE_UP && along < feature.z + 0.5 && player.speed > 2) {
            const dx = across - featureX(feature, feature.z);
            const off = ((player.heading - featureHeading(feature)) % 360 + 540) % 360 - 180;
            if (Math.abs(dx) < LINE_UP_WIDTH && Math.abs(off) < LINE_UP_ANGLE) {
                const move = Math.sign(dx) * Math.min(Math.abs(dx), LINE_UP_SPEED * dt);
                [player.x, player.z] = fromFeature(feature, across - move, along);
                // (and the skis turned a little more along it, not while spinning)
                if (!player.airborne) player.heading -= off * Math.min(1, dt * 2.5);
            }
        }
        if (along < feature.z || along > feature.z + feature.length) continue;

        const dx = across - featureX(feature, along);
        const reach = feature.width / 2 + (feature.kind === 'rail' ? 0.55 : 0.45);      // skis are wider than a rail
        if (Math.abs(dx) > reach) continue;

        const top = featureTop(feature, along);
        // (coming down onto it from a little above counts too)
        const fromAbove = player.y >= top - 0.3 && player.y <= top + (player.airborne ? 0.35 : 0.1);

        if (fromAbove && (!player.airborne || player.verticalVelocity <= 0.5)) {
            startSlide(i, top);
            return;
        }

        if (player.y < top - 0.25 && player.speed > 3 && player.crashTimer <= 0) {
            // Ran into its side: knocked out of the way
            [player.x, player.z] = fromFeature(feature, featureX(feature, along) + Math.sign(dx || 1) * (reach + 0.05), along);
            bail(feature.kind === 'rail' ? 'HIT THE RAIL!' : 'HIT THE BOX!');
            return;
        }
    }
}

// Linking turns: carve one way, then straight into a carve the other
// way, and the skier gets a burst of speed out of the turn
function updateCarveLink(dt: number, direction: number) {
    if (direction === 0) {
        player.carveGrace += dt;
        if (player.carveGrace > CARVE_GRACE) { player.carveDirection = 0; player.carveTime = 0; }
        return;
    }

    if (direction === player.carveDirection) {
        player.carveTime += dt;
    } else {
        if (player.carveDirection !== 0 && player.carveTime >= CARVE_MIN_TIME) {
            player.speed += CARVE_LINK_BOOST * Math.min(1, player.carveTime / CARVE_FULL_TIME);
        }
        player.carveDirection = direction;
        player.carveTime = 0;
    }
    player.carveGrace = 0;
}

// One rotation in the air (the spin, or the flip). Start it whenever you
// like; its direction is then fixed for the rest of the jump (as with
// real angular momentum: you can't turn it back the other way). Holding
// the key keeps it at full speed; letting go or pressing the other key
// slows it, but it carries on round to the next half turn / whole flip.
// Once it has stopped there you can start another, the same way round.
// (Just off the lip the way is still free to choose: a turn you were
// carving on the snow doesn't force a spin.)
class AirRotation {
    private rate = 0;                 // degrees a second (+ or -): 0 = not turning
    private way = 0;                  // the direction of this jump's rotation (0 = none yet)
    private readonly unit: number;    // degrees it settles on (a half turn, a whole flip)
    private readonly slowest: number; // degrees a second it never slows below, carrying round
    constructor(unit: number, slowest: number) {
        this.unit = unit;
        this.slowest = slowest;
    }

    reset() {
        this.rate = 0;
        this.way = 0;
    }

    step(angle: number, input: number, full: number, airTime: number, dt: number): number {
        if (airTime < ROTATION_COMMIT) {
            // just off the lip: either way, or none
            this.way = input;
            this.rate = input * full;
            return input !== 0 ? angle + this.rate * dt : settleRotation(angle, this.unit, full || 1, dt);
        }
        if (this.rate === 0) {
            // not turning: start one (only the way this jump's rotation goes)
            if (input !== 0 && (this.way === 0 || input === this.way)) {
                this.way = input;
                this.rate = input * Math.max(full, this.slowest);
                return angle + this.rate * dt;
            }
            return settleRotation(angle, this.unit, Math.max(full, 1), dt);
        }
        const way = Math.sign(this.rate);
        if (input === way) {
            // still pulling it round: full speed
            this.rate = way * Math.max(Math.abs(this.rate), full);
            return angle + this.rate * dt;
        }
        // let go (or checking it the other way): opening up slows the
        // rotation, but it carries on round to the next half turn / flip
        const slowing = input === -way ? ROTATION_CHECK : ROTATION_OPEN;
        const speed = Math.max(this.slowest, Math.abs(this.rate) * Math.exp(-slowing * dt));
        this.rate = way * speed;
        const next = way > 0 ? Math.ceil(angle / this.unit - 1e-6) * this.unit : Math.floor(angle / this.unit + 1e-6) * this.unit;
        const left = next - angle;
        if (Math.abs(left) <= speed * dt) {
            this.rate = 0;
            return next;
        }
        return angle + this.rate * dt;
    }
}
const spin = { yaw: new AirRotation(180, 150), flip: new AirRotation(360, 170), reset() { this.yaw.reset(); this.flip.reset(); } };

// ---------- TURNING ----------
// The controller's stick turns as much as it's pushed. A key builds the
// turn up while it's held, the way you roll your knees over onto the
// edges: a tap gives a gentle turn, holding it the full carve; let go and
// the turn eases off. In the air a turn key spins you, all or nothing.
const KEY_TURN_START = 0.4;         // a tap
const KEY_TURN_BUILD = 1.7;         // ...then up to the full turn in about a third of a second
const KEY_TURN_RELEASE = 6;         // let go: straight again in about a sixth of a second
const AIR_SPIN_STICK = 0.35;        // the stick pushed this far spins you in the air
let keySteer = 0;

function steeringFrom(input: PlayerInput, dt: number): number {
    if (player.airborne) {
        keySteer = 0;
        if (input.steer !== null) return Math.abs(input.steer) > AIR_SPIN_STICK ? Math.sign(input.steer) : 0;
        return (input.left ? 1 : 0) - (input.right ? 1 : 0);
    }
    if (input.steer !== null) {
        keySteer = input.steer;
        return input.steer;
    }
    const want = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    if (want === 0) {
        keySteer -= Math.sign(keySteer) * Math.min(Math.abs(keySteer), KEY_TURN_RELEASE * dt);
    } else {
        // (a new turn, or the other way: start from a gentle one)
        if (Math.sign(keySteer) !== want) keySteer = want * KEY_TURN_START;
        keySteer = want * Math.min(1, Math.max(KEY_TURN_START, Math.abs(keySteer)) + KEY_TURN_BUILD * dt);
    }
    return keySteer;
}

function settleRotation(angle: number, unit: number, maxRate: number, dt: number): number {
    const target = Math.round(angle / unit) * unit;
    const error = target - angle;
    const step = Math.min(Math.abs(error), Math.min(maxRate, AIR_SETTLE_MIN + Math.abs(error) * 5) * dt);
    return angle + Math.sign(error) * step;
}

// ---------- TOP SPEED ----------
// Nothing holds you back up to 140 km/h; above that it gets harder and
// harder to go any faster, and 150 is as fast as it goes
const SPEED_EASES = 140 / 3.6;
const SPEED_TOP = 150 / 3.6;
function limitSpeed(next: number): number {
    const gain = next - player.speed;
    if (gain > 0 && next > SPEED_EASES) {
        const from = Math.max(player.speed, SPEED_EASES);
        next = from + (next - from) * Math.max(0, (SPEED_TOP - from) / (SPEED_TOP - SPEED_EASES));
    }
    return clamp(next, 0, SPEED_TOP);
}

// ---------- ONE SMALL PHYSICS STEP ----------
let bareWarned = false;          // (the 'no snow' warning is shown once on the way in)

// On the sled: gravity, the runners' friction, the wind; you steer by
// leaning and dragging the inside heel (which slows you a little), brake
// with both heels dug in, and push along with your hands when slow
function sledStep(dt: number, steering: number, braking: boolean, crashed: boolean) {
    const h = player.heading * Math.PI / 180;
    const slope = slopeAlong(player.x, player.z, Math.sin(h), Math.cos(h));
    const slopeLength = Math.sqrt(1 + slope * slope);
    let acceleration = -GRAVITY * slope / slopeLength;
    const friction = SLED_FRICTION + SLED_DEEP_FRICTION * offPisteAmount(player.x, player.z);
    acceleration -= friction * GRAVITY / slopeLength;
    if (noSnowAt(player.x, player.z)) acceleration -= BARE_FRICTION * GRAVITY;
    acceleration -= SLED_DRAG * player.speed * player.speed;
    acceleration -= SLED_HEEL_DRAG * Math.abs(steering) * player.speed;
    if (braking) acceleration -= SLED_BRAKE * Math.min(1, 0.3 + player.speed / 2);
    if (player.tucking && player.speed < SLED_PUSH_MAX) acceleration += SLED_PUSH;
    if (crashed) acceleration -= CRASH_BRAKE;
    player.speed = limitSpeed(player.speed + acceleration * dt);

    let turnRate = crashed ? 0 : steering * SLED_TURN * Math.max(SLED_TURN_SLOW, Math.min(1, player.speed / 4)) * (braking ? 1.4 : 1);
    // The runners grip sideways: gravity's pull across a tilt (towards the
    // low side) bends your path instead of sliding you, so a banked bend
    // carries you round and the snow walls turn you back onto the track.
    // (the right of heading h: x = -cos h, z = sin h; rising to the right
    // pulls you left, and heading increases to the left)
    if (!crashed && player.speed > 0.5) {
        const side = slopeAlong(player.x, player.z, -Math.cos(h), Math.sin(h));
        const pull = GRAVITY * side / Math.sqrt(1 + side * side) / Math.max(player.speed, 2.5);
        turnRate += Math.max(-SLED_SIDE_TURN, Math.min(SLED_SIDE_TURN, pull));
    }
    player.heading += turnRate * 180 / Math.PI * dt;
    player.heading = ((player.heading % 360) + 540) % 360 - 180;
    player.edge = 0;
    player.skid = 0;
    player.carveDirection = 0;
    // (the body leans into the turn as far as it pulls you sideways)
    player.turnForce = turnRate * player.speed * 0.6;
}

function physicsStep(dt: number, frame: PlayerFrame) {
    if (player.sliding >= 0) {
        slideStep(dt);
        return;
    }

    const crashed = player.crashTimer > 0;
    const steering = frame.steering;
    if (player.airborne) {
        // (off the snow the skis are flat again: a new turn starts on landing)
        player.edge = 0;
        player.skid = 0;
        player.turnForce = 0;
    }

    if (!player.airborne && player.sledding) {
        sledStep(dt, steering, frame.braking, crashed);
    } else if (!player.airborne) {
        // --- Forces along the direction of travel ---
        const headingRadians = player.heading * Math.PI / 180;
        const slope = slopeAlong(player.x, player.z, Math.sin(headingRadians), Math.cos(headingRadians));
        const slopeLength = Math.sqrt(1 + slope * slope);

        // Gravity pulls you down the slope, snow friction holds you back
        let acceleration = -GRAVITY * slope / slopeLength;
        // the snow today: corduroy, ice, slush... (snowConditions.ts);
        // a frozen crust carries you over the powder
        const snow = snowHere(player.x, player.z);
        const powder = offPisteAmount(player.x, player.z) * (1 - 0.6 * snow.crust);
        // (after fresh snow the powder is deeper: you need more speed to float, it ploughs harder)
        const depth = powderDepth();
        const sinking = Math.exp(-player.speed / (POWDER_FLOAT_SPEED * Math.sqrt(depth)));   // 1 standing .. 0 flying along
        // (your skis' base and wax make the groomed snow faster; deep snow is deep snow)
        const friction = SNOW_FRICTION * gear.friction * waxFriction() * snow.friction + powder * gear.powder * (DEEP_SNOW_FRICTION_FAST + (DEEP_SNOW_FRICTION_SLOW - DEEP_SNOW_FRICTION_FAST) * sinking);
        acceleration -= friction * GRAVITY / slopeLength;
        // (no snow on a road or at a station: the skis grind to a halt)
        if (noSnowAt(player.x, player.z)) acceleration -= BARE_FRICTION * GRAVITY;

        // Push off with the poles when slow
        if (player.tucking && player.speed < PUSH_MAX_SPEED) {
            acceleration += PUSH_ACCELERATION * gear.push * (1 + 0.3 * energy());     // (fed at a mountain restaurant: stronger)
        }

        // Air resistance grows with speed squared
        const airDrag = player.tucking ? AIR_DRAG_TUCK * gear.tuckDrag : AIR_DRAG_UPRIGHT * gear.uprightDrag;
        acceleration -= (airDrag + POWDER_PLOUGH * depth * powder + snow.drag) * player.speed * player.speed;

        // Avalanche debris: hard lumps, they shake the speed out of you
        if (player.rubble > 0) acceleration -= player.rubble * (0.8 + 0.022 * player.speed * player.speed) * Math.min(1, player.speed / 2);

        // --- Steering ---
        // A real ski turns because it is tipped on its edge: its curved
        // side (the "sidecut") bends it into an arc. Tipping it takes a
        // moment, so turns build up and come out smoothly. A carved arc
        // turns faster the faster you go (speed / radius) until the
        // sideways pull is more than the edges can hold: then the skis
        // break loose and skid, which scrubs off speed and slides you out
        // of the turn. Slow, you just twist the skis round (pivot).
        // (fast, a good skier tips the skis only as far as the edges hold:
        // holding a turn key gives a clean carve at the limit, not a skid;
        // S with a turn breaks them loose on purpose)
        const v = Math.max(player.speed, 0.5);
        const radius = SIDECUT_RADIUS / gear.turn;
        const grip = EDGE_GRIP * (0.75 + 0.2 * gear.carve) * (1 - 0.45 * powder) * snow.grip;
        const holdEdge = Math.min(1, 1.12 * grip * radius / (v * v));
        const wantEdge = crashed ? 0 : steering * (frame.braking ? 1 : holdEdge);
        const edgeRate = Math.abs(wantEdge) > Math.abs(player.edge) && Math.sign(wantEdge) !== -Math.sign(player.edge) ? EDGE_IN : EDGE_OUT;
        player.edge += clamp(wantEdge - player.edge, -edgeRate * dt, edgeRate * dt);
        const edge = Math.abs(player.edge);
        const carveRate = edge * v / radius;                         // rad/s the skis' shape wants
        const holdRate = grip / v;                                   // ...as much as the edges can hold
        const pivotRate = edge * PIVOT_RATE * Math.PI / 180 * gear.turn / (1 + player.speed / 9) * (frame.braking ? 1.6 : 1);
        const carvedRate = Math.min(carveRate, holdRate);
        let turnRate = Math.max(carvedRate, pivotRate);
        // how much of it is the skis sliding instead of cutting
        let skid = carveRate > holdRate ? 1 - holdRate / carveRate : 0;
        if (pivotRate > carvedRate) skid = Math.max(skid, 1 - carvedRate / pivotRate);
        if (frame.braking) skid = 1;
        turnRate *= 1 - (1 - POWDER_TURNING) * powder;               // surfy arcs in deep snow
        player.skid = edge > 0.05 ? skid : 0;
        player.turnForce = Math.sign(player.edge) * turnRate * player.speed;

        // Carving: a clean turn (skis on edge, not braking, roughly
        // downhill) pumps speed; skidding sideways scrubs it off
        const carving = steering !== 0 && edge > 0.1 && player.skid < 0.35 && !frame.braking && !crashed
            && Math.abs(headingFromFallLine(player.heading, player.x, player.z)) < CARVE_MAX_HEADING && player.speed > 4;
        if (carving) acceleration += CARVE_PUMP * gear.carve * (1 - player.skid);
        else acceleration -= CARVE_SPEED_LOSS * Math.abs(steering) * player.speed;
        acceleration -= SKID_SCRUB * player.skid * Math.min(1, edge * 2) * player.speed;
        updateCarveLink(dt, carving ? Math.sign(steering) : 0);

        if (frame.braking) {
            acceleration -= frame.hockeyStopping ? HOCKEY_STOP_BRAKE : SNOWPLOUGH_BRAKE;
        }

        if (crashed) {
            acceleration -= CRASH_BRAKE;
        }

        player.speed = limitSpeed(player.speed + acceleration * dt);

        player.heading += Math.sign(player.edge) * turnRate * 180 / Math.PI * dt;
        // (the classic mountain keeps you facing down the hill; on a real
        // one you can face anywhere: gravity slows you going uphill)
        player.heading = freeHeading
            ? ((player.heading % 360) + 540) % 360 - 180
            : clamp(player.heading, -MAX_HEADING, MAX_HEADING);
    } else if (player.wingsuit) {
        // In the wingsuit (wingsuitFlight.ts); a tree ends the flight
        if (crashed) player.wingsuit = false;
        else wingsuitStep(player, dt, steering, suitDive, suitFlare);
    } else if (player.gliding) {
        // Under the wing (gliderFlight.ts). A crash (a tree) tears you
        // out of the flight: the wing collapses and you fall.
        if (crashed) player.gliding = false;
        else glideStep(player, dt, steering, glideSpeedBar, glideBrake);
    } else {
        // In the air there is only air resistance
        const airDrag = player.tucking ? AIR_DRAG_TUCK * gear.tuckDrag : AIR_DRAG_UPRIGHT * gear.uprightDrag;
        player.speed = Math.max(0, player.speed - airDrag * player.speed * player.speed * dt);

        // A/D spin the skier. The spin winds up gradually, so a small
        // accidental hop while turning doesn't become a wild spin.
        player.airTime += dt;
        player.carveDirection = 0;   // a jump breaks the chain of linked turns

        if (!crashed && !player.sledding) {
            // Real rotation: what you set going as you leave the snow keeps
            // going (angular momentum). You can pull in to keep it fast or
            // open up to slow it, but never turn it back the other way.
            if (player.airTime <= dt) spin.reset();
            const windup = Math.min(1, player.airTime / SPIN_WINDUP);
            const skill = airRotation() * gear.air;     // (your AIR rating: skierRating.ts; park skis spin faster)
            player.airRotation = spin.yaw.step(player.airRotation, steering, SPIN_RATE * windup * skill, player.airTime, dt);
            player.flipRotation = spin.flip.step(player.flipRotation, player.flipInput, FLIP_RATE * windup * skill, player.airTime, dt);

            // SHIFT grabs the skis
            if (player.grabbing) player.grabTime += dt;
        }
    }

    // --- Move across the mountain ---
    const headingRadians = player.heading * Math.PI / 180;
    const sin = Math.sin(headingRadians);
    const cos = Math.cos(headingRadians);

    player.x += sin * player.speed * dt;
    player.z += cos * player.speed * dt;

    // Sideways slide when braking and turning
    if (!player.airborne && frame.braking && steering !== 0) {
        const slideSpeed = steering * player.speed * 0.0875;

        player.x += cos * slideSpeed * dt;
        player.z -= sin * slideSpeed * dt;
    } else if (!player.airborne && player.skid > 0) {
        // skidding skis slide out of the turn
        const drift = -Math.sign(player.edge) * player.skid * Math.min(1, Math.abs(player.edge) * 2) * player.speed * SKID_DRIFT;
        player.x += cos * drift * dt;
        player.z -= sin * drift * dt;
    }

    [player.x, player.z] = clampPosition(player.x, player.z);

    hitTrees();
    hitRocks(dt);

    // --- Up and down ---
    const groundY = surfaceHeight(player.x, player.z);

    if (!player.airborne) {
        // Where would we be if we just kept going in a straight line?
        const predictedY = player.y + player.groundVerticalSpeed * dt - 0.5 * GRAVITY * dt * dt;

        // (deep snow swallows small rolls; on moguls the legs stretch
        // down into each trough, keeping the skis on the snow)
        const takeoff = TAKEOFF_THRESHOLD + POWDER_ABSORB * offPisteAmount(player.x, player.z) + MOGUL_REACH * mogulAt(player.x, player.z);
        if (predictedY > groundY + takeoff && player.speed > 3) {
            // The snow dropped away faster than gravity can pull us down:
            // we are flying! (This is what happens at the lip of a jump.)
            player.airborne = true;
            player.airTime = 0;
            player.verticalVelocity = player.groundVerticalSpeed - GRAVITY * dt;
            player.y = predictedY;
        } else {
            // how fast the snow under the skis rises, measured over this
            // step, but never faster than skiing up a very steep slope
            // could make it: being pushed out of a tree, a wall or a net
            // moves you sideways in one jump, and that height difference
            // must not count as the ground rising at 50 m/s (it would
            // throw you into the air at that speed)
            const limit = player.speed * MAX_CLIMB + 2;
            const rising = clamp((groundY - player.y) / dt, -limit, limit);
            // (on moguls: each bump's face pushes you up and slows you;
            // hit them too fast and one throws you off)
            const moguls = player.onFoot ? 0 : mogulAt(player.x, player.z);
            if (moguls > 0.05 && dt > 0) {
                const push = Math.max(0, rising - player.groundVerticalSpeed) * moguls;
                player.speed = Math.max(0, player.speed - push * MOGUL_DRAG);
                mogulPush = mogulPush * Math.exp(-dt / 0.15) + push;
                if (mogulPush > MOGUL_BUCK && player.crashTimer <= 0) {
                    showTrick('BUCKED OFF BY A MOGUL!');
                    player.crashTimer = CRASH_DURATION;
                    player.fallCause = 'mogul';
                    player.speed *= 0.35;
                    player.airRotation = 0;
                    player.flipRotation = 0;
                    player.landedRotation = 0;
                    mogulPush = 0;
                }
            } else {
                mogulPush = 0;
            }
            player.groundVerticalSpeed = rising;
            player.y = groundY;
        }
    } else {
        if (!player.gliding && !player.wingsuit) {
            player.verticalVelocity -= GRAVITY * dt;
            // the rocket: straight up (your direction over the snow doesn't change)
            if (player.rocketBurn > 0) {
                player.verticalVelocity += ROCKET_THRUST * dt;
                player.rocketBurn = Math.max(0, player.rocketBurn - dt);
            }
            if (player.rocketFlight) {
                const v = player.verticalVelocity;
                player.verticalVelocity -= (v > 0 ? RISE_DRAG : FALL_DRAG) * v * Math.abs(v) * dt;
                rocketTop = Math.max(rocketTop, player.y - groundY);
            }
        } else {
            player.rocketBurn = 0;          // (the wing or the wingsuit out: the rocket stops)
        }
        player.y += player.verticalVelocity * dt;

        if (player.y <= groundY) {
            land(groundY, frame);
        }
    }

    if (parkFeatures.length > 0 && !crashed) checkFeatures(dt);
}

// ---------- CALLED ONCE PER FRAME ----------
export function updatePlayer(dt: number, input: PlayerInput): PlayerFrame {
    if (player.crashTimer <= 0) player.crashSpeed = player.speed;
    const frame: PlayerFrame = {
        steering: 0,
        braking: false,
        hockeyStopping: false,
        landedThisFrame: false,
        resetThisFrame: false
    };

    // Restart the run (R key, or skiing right past the finish area)
    const resetPressed = input.reset && !resetWasPressed;
    resetWasPressed = input.reset;

    const pastFinish = skiedPastFinish(player.x, player.z, player.speed);

    if (resetPressed || pastFinish) {
        if (!resetPressed) showTrick('END OF RUN');
        if (resetPressed) restartRun();
        else resetPlayer();
        frame.resetThisFrame = true;
    }

    // On a lift (or the chairlift's loading carpet) the lift moves the
    // skier, not the physics
    if (player.riding || player.onCarpet || player.queued || player.towed >= 0 || player.inCrevasse) return frame;

    const crashed = player.crashTimer > 0;

    // On a sled: none of the skis' keys (E gets off when you've stopped:
    // resort/sledRuns.ts)
    if (player.sledding) {
        const tried = (input.feet && !feetWasPressed) || (input.skins && !skinsWasPressed) || (input.glide && !glideWasPressed)
            || (input.wingsuit && !suitWasPressed) || (input.rocket && !rocketWasPressed);
        if (tried) showTrick('ON THE SLED: STOP, THEN E TO GET OFF', 1.4);
        input = { ...input, feet: false, skins: false, glide: false, wingsuit: false, rocket: false, jump: false };
    }

    // F: skis off to walk, or back on (an animation: stand still meanwhile)
    const feetPressed = input.feet && !feetWasPressed;
    feetWasPressed = input.feet;
    if (player.gearChange) {
        const off = player.gearChange === 'off';
        const before = player.gearProgress;
        player.gearProgress = Math.min(1, before + dt / (off ? SKIS_OFF_TIME : SKIS_ON_TIME));
        const swap = off ? SKIS_OFF_SWAP : SKIS_ON_SWAP;
        if (before < swap && player.gearProgress >= swap) {
            player.onFoot = off;
            player.walkSpeed = 0;
        }
        if (player.gearProgress >= 1) {
            player.gearChange = '';
            player.gearProgress = 0;
            showTrick(off ? 'SKIS OFF' : 'SKIS ON', 1.2);
        }
        player.speed = 0;
        player.walkSpeed = 0;
        return frame;
    }
    // No snow (a road, a station): the skis come off once you've stopped
    const bare = !player.airborne && player.sliding < 0 ? noSnowAt(player.x, player.z) : '';
    if (bare && !player.onFoot && !crashed && !player.gliding) {
        if (player.speed < 3) {
            player.gearChange = 'off';
            player.gearProgress = 0;
            player.speed = 0;
            showTrick(`NO SNOW ON ${bare}: SKIS OFF`, 1.6);
            return frame;
        }
        if (!bareWarned) showTrick(`NO SNOW ON ${bare}`, 1.2);
    }
    bareWarned = !!bare;
    if (feetPressed && player.indoors) {
        showTrick('GO OUTSIDE FIRST (ENTER AT THE DOOR)', 1.4);
    } else if (feetPressed && player.gearScattered) {
        // after a yard sale: back into your skis (yardSale.ts tidies up)
        if (player.onFoot && !crashed) {
            player.gearScattered = false;
            player.gearChange = 'on';
            player.gearProgress = 0;
            player.speed = 0;
            showTrick('BACK INTO YOUR SKIS', 1.4);
        }
    } else if (feetPressed && player.onFoot && player.onDeck) {
        showTrick('WALK DOWN THE STAIRS FIRST: NO SKIING ON THE PLATFORM', 1.6);
    } else if (feetPressed && player.onFoot && bare) {
        showTrick(`NO SNOW ON ${bare}: WALK TO THE SNOW`, 1.4);
    } else if (feetPressed && !crashed && !player.airborne && player.sliding < 0) {
        if (player.onFoot) {
            player.gearChange = 'on';
            player.gearProgress = 0;
            player.speed = 0;
        } else if (player.speed < 3) {
            player.gearChange = 'off';
            player.gearProgress = 0;
            player.speed = 0;
            player.heading += player.landedRotation;       // (riding switch: turn round to face the way you look)
            player.landedRotation = 0;
            player.carvingLean = 0;
            player.jumpCharge = 0;
            return frame;
        } else {
            showTrick('STOP FIRST TO TAKE YOUR SKIS OFF', 1.4);
        }
    }
    // K: climbing skins on (ski touring: walk uphill on the skis) or off
    // B: the rocket on your back. Endless fuel: press again for another
    // burn, even in the air; not on a lift, on foot, under the wing or in the wingsuit
    const rocketPressed = input.rocket && !rocketWasPressed;
    rocketWasPressed = input.rocket;
    if (rocketPressed && !crashed && !player.indoors) {
        if (player.onFoot || player.skinning || player.climbing) showTrick('PUT YOUR SKIS ON FIRST (F)', 1.4);
        else if (player.gliding || player.wingsuit || player.sliding >= 0) { /* (not now) */ }
        else {
            // (never runs out: every press is a fresh burn, in the air too)
            if (!player.rocketFlight) rocketTop = 0;
            player.rocketUsed = true;
            player.rocketFlight = true;
            player.rocketBurn = ROCKET_BURN;
            if (!player.airborne) {
                player.airborne = true;
                player.airTime = 0;
                player.verticalVelocity = Math.max(2, player.groundVerticalSpeed);
                player.y += 0.05;
            }
            showTrick('ROCKET!', 1.5);
        }
    }

    const skinsPressed = input.skins && !skinsWasPressed;
    skinsWasPressed = input.skins;
    if (skinsPressed && !crashed && !player.indoors) {
        if (!isOpen('touring')) showTrick(lockedText('touring'), 1.8);
        else if (player.onFoot) showTrick('PUT YOUR SKIS ON FIRST (F), THEN THE SKINS (K)', 1.6);
        else if (player.airborne || player.gliding || player.wingsuit || player.sliding >= 0) { /* (not in the air) */ }
        else if (player.skinning) {
            player.skinning = false;
            player.walkSpeed = 0;
            player.speed = 0;
            showTrick('SKINS OFF  ·  READY TO SKI DOWN', 1.8);
        } else if (player.speed < 3) {
            player.skinning = true;
            player.walkSpeed = 0;
            player.speed = 0;
            player.heading += player.landedRotation;
            player.landedRotation = 0;
            player.carvingLean = 0;
            player.jumpCharge = 0;
            showTrick('SKINS ON  ·  HOLD W TO WALK UPHILL ON YOUR SKIS', 2.2);
        } else showTrick('STOP FIRST TO PUT THE SKINS ON', 1.4);
    }
    if (player.skinning && (player.airborne || player.onFoot || player.gliding || player.wingsuit)) player.skinning = false;

    if (player.onFoot || player.skinning) {
        walkStep(dt, input);
        player.crashTimer = Math.max(0, player.crashTimer - dt);
        return frame;
    }

    if (!crashed) frame.steering = steeringFrom(input, dt);
    else keySteer = 0;

    // In the air W and S flip; on the snow they tuck/push and brake
    frame.braking = input.brake && !crashed && !player.airborne;
    frame.hockeyStopping =
        frame.braking && player.speed > 2 && Math.abs(frame.steering) > 0.15;
    player.tucking = input.accelerate && !crashed && !player.airborne;
    // A flip key only counts if it was pressed in the air: W or S still
    // held from the snow (tucking, pushing through powder, braking) must
    // be let go first, or every pop would turn into an accidental flip
    if (!player.airborne) {
        frontFlipLocked = input.accelerate;
        backFlipLocked = input.brake;
    }
    if (!input.accelerate) frontFlipLocked = false;
    if (!input.brake) backFlipLocked = false;
    const front = input.accelerate && !frontFlipLocked;
    const back = input.brake && !backFlipLocked;
    player.flipInput = player.airborne && !crashed ? (front ? 1 : 0) - (back ? 1 : 0) : 0;
    player.grabbing = player.airborne && !crashed && input.grab;
    // (on a sled: S brakes, W pushes; no hockey stops, flips or grabs)
    if (player.sledding) {
        frame.hockeyStopping = false;
        player.flipInput = 0;
        player.grabbing = false;
    }

    // G: open the wing in the air (or let go of it)
    const glidePressed = input.glide && !glideWasPressed;
    glideWasPressed = input.glide;
    if (glidePressed && !crashed) {
        const above = player.airborne ? player.y - surfaceHeight(player.x, player.z) : 0;
        if (player.wingsuit) {
            // the parachute: out of the wingsuit flight, under a canopy
            // (gliderFlight.ts flies it, glider.ts draws it)
            player.wingsuit = false;
            openWing(player);
            const dropped = Math.max(0, suitFlight.startY - player.y);
            showTrick(`PARACHUTE OUT  ·  WINGSUIT ${(suitFlight.distance / 1000).toFixed(1)} KM  ·  ${suitFlight.time.toFixed(0)} S  ·  ${Math.round(dropped)} M DOWN  ·  TOP ${Math.round(suitFlight.top * 3.6)} KM/H`, 4);
        } else if (player.gliding) {
            player.gliding = false;
            showTrick('WING RELEASED', 1.5);
        } else if (!isOpen('wing')) {
            showTrick(lockedText('wing'), 1.8);
        } else if (player.airborne && player.sliding < 0 && above >= LOWEST_OPENING) {
            openWing(player);
            showTrick('WING OUT', 1.2);
        } else if (player.sliding < 0) {
            showTrick(player.airborne ? 'TOO LOW FOR THE WING' : 'JUMP FIRST, THEN G', 1.2);
        }
    }
    // V: spread the wingsuit (high in the air: off a cliff, out of the helicopter)
    const suitPressed = input.wingsuit && !suitWasPressed;
    suitWasPressed = input.wingsuit;
    if (suitPressed && !crashed && !player.gliding && !player.wingsuit && player.sliding < 0) {
        const above = player.airborne ? player.y - surfaceHeight(player.x, player.z) : 0;
        if (!isOpen('wingsuit')) {
            showTrick(lockedText('wingsuit'), 1.8);
        } else if (player.airborne && above >= LOWEST_SPREAD) {
            spreadWingsuit(player);
            showTrick('WINGSUIT  ·  G FOR THE PARACHUTE', 2);
        } else {
            showTrick(player.airborne ? 'TOO LOW FOR THE WINGSUIT' : 'JUMP OFF A CLIFF (OR OUT OF THE HELICOPTER), THEN V', 1.6);
        }
    }
    suitDive = player.wingsuit && input.accelerate ? 1 : 0;
    suitFlare = player.wingsuit && input.brake ? 1 : 0;
    if (player.wingsuit) {
        player.flipInput = 0;
        player.grabbing = false;
    }

    // Under the wing W and S are the speed bar and the brakes, A D steer:
    // no flips or grabs
    glideSpeedBar = player.gliding && input.accelerate ? 1 : 0;
    glideBrake = player.gliding && input.brake ? 1 : 0;
    if (player.gliding) {
        player.flipInput = 0;
        player.grabbing = false;
    }

    // Loaded jump: hold SPACE to crouch and load up, release to pop.
    // The longer you hold, the higher you go. Releasing right as you
    // leave a kicker adds extra pop off the lip.
    const jumpReleased = !input.jump && jumpWasPressed;
    jumpWasPressed = input.jump;

    if (input.jump && !crashed && !player.sledding) {
        player.jumpCharge = Math.min(1, player.jumpCharge + dt / POP_CHARGE_TIME);
    }

    if (jumpReleased && !player.sledding) {
        const pop = POP_MIN + (POP_MAX - POP_MIN) * player.jumpCharge;

        if (player.sliding >= 0) {
            endSlide(pop * 0.8);   // pop off the rail
        } else if (!player.airborne && !crashed && player.speed > 1) {
            player.airborne = true;
            player.airTime = 0;
            player.verticalVelocity = player.groundVerticalSpeed + pop;
        } else if (player.airborne && player.airTime < LATE_POP && !crashed) {
            player.verticalVelocity += pop * 0.7;
        }
        player.jumpCharge = 0;
    }

    if (crashed) player.jumpCharge = 0;

    // Run the physics in small steps
    const steps = Math.max(1, Math.ceil(dt / PHYSICS_STEP));
    const stepDt = dt / steps;

    for (let i = 0; i < steps; i++) {
        physicsStep(stepDt, frame);
    }

    player.heightAboveGround = player.airborne
        ? player.y - surfaceHeight(player.x, player.z)
        : 0;

    // In the wingsuit close to the ground: time for the parachute
    if (player.wingsuit && player.suitOpen >= 1 && player.heightAboveGround < PULL_WARNING) {
        if (!pullWarned) showTrick('PULL! G FOR THE PARACHUTE', 1.5);
        pullWarned = true;
    } else if (!player.wingsuit || player.heightAboveGround > PULL_WARNING * 1.5) {
        pullWarned = false;
    }

    // (still sliding on the snow: you stay down till you've stopped; nobody
    // stands up at 50 km/h)
    if (player.crashTimer > 0 && player.crashTimer - dt < GETTING_UP && player.crashTimer >= GETTING_UP
        && player.speed > UP_BELOW && heldDown < DOWN_LONGEST && !player.sledding) {
        heldDown += dt;
    } else {
        player.crashTimer = Math.max(0, player.crashTimer - dt);
        if (player.crashTimer <= 0) heldDown = 0;
    }
    player.landingCompression = Math.max(0, player.landingCompression - dt * 0.8);

    return frame;
}
