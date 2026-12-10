import {
    surfaceHeight,
    slopeAlong,
    offPisteAmount,
    pisteCenterX,
    RUN_START_Z,
    RUN_END_Z
} from './world/heightfield';
import { findTreeCollision } from './scenery';
import { judgeLanding } from './tricks';
import { showTrick } from './hud';
import type { PlayerInput } from './input';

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
const DEEP_SNOW_FRICTION = 0.08;  // extra drag in deep off-piste snow
const AIR_DRAG_UPRIGHT = 0.0020;  // air resistance standing up
const AIR_DRAG_TUCK = 0.0009;     // air resistance in a tuck (W)
const PUSH_ACCELERATION = 3.0;    // skating/poling push at low speed (W)
const PUSH_MAX_SPEED = 6;         // pushing only helps below this speed
const SNOWPLOUGH_BRAKE = 3.5;     // S on its own
const HOCKEY_STOP_BRAKE = 9.0;    // S + turn
const CRASH_BRAKE = 5.0;          // sliding on your side after a crash
const CARVE_SPEED_LOSS = 0.03;    // turning scrubs off a little speed
const OLLIE_POP = 4.5;            // upward speed added by SPACE
const TAKEOFF_THRESHOLD = 0.002;  // metres the ground must fall away (per step) to leave it
const MAX_SPEED_KMH = 100;        // top speed (change this to make the game faster/slower)
const MAX_SPEED = MAX_SPEED_KMH / 3.6;   // the same in metres per second
const MAX_HEADING = 90;           // degrees left/right of straight downhill
const SPIN_RATE = 360;            // degrees per second while spinning in the air
const SPIN_WINDUP = 0.3;          // seconds in the air before reaching full spin speed
const WORLD_HALF_WIDTH = 360;     // how far from the piste you can go
const SKIER_RADIUS = 0.35;        // for bumping into trees
export const CRASH_DURATION = 1.8; // seconds on the ground after a crash

const START_X = 0;
const START_Z = RUN_START_Z;

// Physics runs in small fixed steps so it behaves the same at any frame rate
const PHYSICS_STEP = 1 / 120;

// ---------- PLAYER STATE ----------
// Everything we know about the skier right now.
// Other files (camera, tracks, spray, model) read from this.
export const player = {
    x: START_X,
    z: START_Z,
    y: surfaceHeight(START_X, START_Z), // height of the skier's feet
    speed: 0,                 // m/s along the snow, in the heading direction
    heading: 0,               // degrees, 0 = straight downhill

    airborne: false,
    airTime: 0,               // seconds since leaving the snow
    verticalVelocity: 0,      // m/s upwards while in the air
    groundVerticalSpeed: 0,   // how fast the snow under us rises/falls (m/s)
    heightAboveGround: 0,

    airRotation: 0,           // spin during the current jump
    landedRotation: 0,        // spin kept from earlier jumps (e.g. riding switch)

    carvingLean: 0,
    landingCompression: 0,
    tucking: false,
    crashTimer: 0             // > 0 while lying in the snow after a crash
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

function clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, value));
}

export function resetPlayer() {
    player.x = START_X;
    player.z = START_Z;
    player.y = surfaceHeight(START_X, START_Z);
    player.speed = 0;
    player.heading = 0;
    player.airborne = false;
    player.airTime = 0;
    player.verticalVelocity = 0;
    player.groundVerticalSpeed = 0;
    player.heightAboveGround = 0;
    player.airRotation = 0;
    player.landedRotation = 0;
    player.carvingLean = 0;
    player.landingCompression = 0;
    player.crashTimer = 0;
}

// ---------- LANDING ----------
function land(groundY: number, frame: PlayerFrame) {
    const headingRadians = player.heading * Math.PI / 180;
    const slope = slopeAlong(player.x, player.z, Math.sin(headingRadians), Math.cos(headingRadians));
    const slopeLength = Math.sqrt(1 + slope * slope);

    // Split the flying velocity into "into the slope" (impact)
    // and "along the slope" (speed we keep)
    const impact = (player.speed * slope - player.verticalVelocity) / slopeLength;
    const speedAlongSlope = (player.speed + player.verticalVelocity * slope) / (1 + slope * slope);

    const quality = judgeLanding(player.airRotation, impact);

    player.y = groundY;
    player.airborne = false;
    player.verticalVelocity = 0;
    player.speed = Math.max(0, speedAlongSlope);
    player.groundVerticalSpeed = player.speed * slope;
    player.landingCompression = Math.min(0.35, 0.04 + Math.max(0, impact) * 0.025);

    // Keep whole half-turns (landing backwards = riding switch)
    player.landedRotation += player.airRotation;
    player.landedRotation = Math.round(player.landedRotation / 180) * 180;
    player.airRotation = 0;

    if (quality === 'crash') {
        player.crashTimer = CRASH_DURATION;
        player.speed *= 0.4;
        player.landedRotation = 0;
    } else if (quality === 'sketchy') {
        player.speed *= 0.75;
    }

    frame.landedThisFrame = true;
}

// ---------- TREES ----------
function hitTrees() {
    // Trees are about 8 m tall: high jumps fly over them
    if (player.airborne && player.y - surfaceHeight(player.x, player.z) > 6) return;

    const tree = findTreeCollision(player.x, player.z, SKIER_RADIUS);
    if (!tree) return;

    // Push the skier back out of the trunk
    const dx = player.x - tree.x;
    const dz = player.z - tree.z;
    const distance = Math.hypot(dx, dz) || 0.001;
    const minimumDistance = tree.radius + SKIER_RADIUS;

    player.x = tree.x + (dx / distance) * minimumDistance;
    player.z = tree.z + (dz / distance) * minimumDistance;

    if (player.speed > 4 && player.crashTimer <= 0) {
        showTrick('HIT A TREE!');
        player.crashTimer = CRASH_DURATION;
        player.airRotation = 0;
        player.landedRotation = 0;
    }

    player.speed = 0;
}

// ---------- ONE SMALL PHYSICS STEP ----------
function physicsStep(dt: number, frame: PlayerFrame) {
    const crashed = player.crashTimer > 0;
    const steering = frame.steering;

    if (!player.airborne) {
        // --- Forces along the direction of travel ---
        const headingRadians = player.heading * Math.PI / 180;
        const slope = slopeAlong(player.x, player.z, Math.sin(headingRadians), Math.cos(headingRadians));
        const slopeLength = Math.sqrt(1 + slope * slope);

        // Gravity pulls you down the slope, snow friction holds you back
        let acceleration = -GRAVITY * slope / slopeLength;
        const friction = SNOW_FRICTION + DEEP_SNOW_FRICTION * offPisteAmount(player.x, player.z);
        acceleration -= friction * GRAVITY / slopeLength;

        // Push off with the poles when slow
        if (player.tucking && player.speed < PUSH_MAX_SPEED) {
            acceleration += PUSH_ACCELERATION;
        }

        // Air resistance grows with speed squared
        const airDrag = player.tucking ? AIR_DRAG_TUCK : AIR_DRAG_UPRIGHT;
        acceleration -= airDrag * player.speed * player.speed;

        // Turning costs a little speed
        acceleration -= CARVE_SPEED_LOSS * Math.abs(steering) * player.speed;

        if (frame.braking) {
            acceleration -= frame.hockeyStopping ? HOCKEY_STOP_BRAKE : SNOWPLOUGH_BRAKE;
        }

        if (crashed) {
            acceleration -= CRASH_BRAKE;
        }

        player.speed = clamp(player.speed + acceleration * dt, 0, MAX_SPEED);

        // --- Steering: tighter turns when slow, wider when fast ---
        const turnRate = (frame.braking ? 1.6 : 1) * 95 / (1 + player.speed / 25);

        player.heading += steering * turnRate * dt;
        player.heading = clamp(player.heading, -MAX_HEADING, MAX_HEADING);
    } else {
        // In the air there is only air resistance
        const airDrag = player.tucking ? AIR_DRAG_TUCK : AIR_DRAG_UPRIGHT;
        player.speed = Math.max(0, player.speed - airDrag * player.speed * player.speed * dt);

        // A/D spin the skier. The spin winds up gradually, so a small
        // accidental hop while turning doesn't become a wild spin.
        player.airTime += dt;

        if (!crashed) {
            const windup = Math.min(1, player.airTime / SPIN_WINDUP);
            player.airRotation += steering * SPIN_RATE * windup * dt;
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
    }

    const centerX = pisteCenterX(player.z);
    player.x = clamp(player.x, centerX - WORLD_HALF_WIDTH, centerX + WORLD_HALF_WIDTH);

    hitTrees();

    // --- Up and down ---
    const groundY = surfaceHeight(player.x, player.z);

    if (!player.airborne) {
        // Where would we be if we just kept going in a straight line?
        const predictedY = player.y + player.groundVerticalSpeed * dt - 0.5 * GRAVITY * dt * dt;

        if (predictedY > groundY + TAKEOFF_THRESHOLD && player.speed > 3) {
            // The snow dropped away faster than gravity can pull us down:
            // we are flying! (This is what happens at the lip of a jump.)
            player.airborne = true;
            player.airTime = 0;
            player.verticalVelocity = player.groundVerticalSpeed - GRAVITY * dt;
            player.y = predictedY;
        } else {
            player.groundVerticalSpeed = (groundY - player.y) / dt;
            player.y = groundY;
        }
    } else {
        player.verticalVelocity -= GRAVITY * dt;
        player.y += player.verticalVelocity * dt;

        if (player.y <= groundY) {
            land(groundY, frame);
        }
    }
}

// ---------- CALLED ONCE PER FRAME ----------
export function updatePlayer(dt: number, input: PlayerInput): PlayerFrame {
    const frame: PlayerFrame = {
        steering: 0,
        braking: false,
        hockeyStopping: false,
        landedThisFrame: false,
        resetThisFrame: false
    };

    // Restart the run (R key, or reaching the end of the slope)
    const resetPressed = input.reset && !resetWasPressed;
    resetWasPressed = input.reset;

    if (resetPressed || player.z > RUN_END_Z) {
        if (!resetPressed) showTrick('END OF RUN');
        resetPlayer();
        frame.resetThisFrame = true;
    }

    const crashed = player.crashTimer > 0;

    if (!crashed) {
        if (input.left) frame.steering += 1;
        if (input.right) frame.steering -= 1;
    }

    frame.braking = input.brake && !crashed;
    frame.hockeyStopping =
        frame.braking && !player.airborne && player.speed > 2 && frame.steering !== 0;
    player.tucking = input.accelerate && !crashed;

    // Jump (only once per key press, not while holding SPACE)
    const jumpPressed = input.jump && !jumpWasPressed;
    jumpWasPressed = input.jump;

    if (jumpPressed && !player.airborne && !crashed && player.speed > 2) {
        player.airborne = true;
        player.airTime = 0;
        player.verticalVelocity = player.groundVerticalSpeed + OLLIE_POP;
    }

    // Run the physics in small steps
    const steps = Math.max(1, Math.ceil(dt / PHYSICS_STEP));
    const stepDt = dt / steps;

    for (let i = 0; i < steps; i++) {
        physicsStep(stepDt, frame);
    }

    player.heightAboveGround = player.airborne
        ? player.y - surfaceHeight(player.x, player.z)
        : 0;

    player.crashTimer = Math.max(0, player.crashTimer - dt);
    player.landingCompression = Math.max(0, player.landingCompression - dt * 0.8);

    return frame;
}
