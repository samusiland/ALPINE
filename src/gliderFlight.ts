// --------------------------------------------------
// SPEED FLYING: HOW THE WING FLIES
//
// Speed flying (speed riding on skis) is a real sport: a small, fast
// paraglider wing (about 12-14 m²) flown just above the slope. Jump,
// press G in the air, and the wing inflates above you and carries you.
//
// The numbers are close to a real speed wing:
//   - hands up (trim): about 50 km/h, sinking about 3 m/s (a 4:1 glide)
//   - W, the speed bar: about 70 km/h, steeper (sinks ~5 m/s)
//   - S, both brakes: about 32 km/h, flatter for a moment, then sinks
//   - too slow and the wing stalls: it drops
//   - A/D pull one brake: the wing banks and turns; a steeper bank
//     turns faster but sinks more
// Energy is kept: arriving fast (from a long schuss) and slowing down
// lifts you up a little (a swoop); speeding up costs height. That is
// also how you flare before landing: brake hard just above the snow.
//
// This file only moves numbers; glider.ts draws the wing.
// --------------------------------------------------

import type { player as Player } from './player';

const GRAVITY = 9.81;

const TRIM_SPEED = 14;          // m/s with hands up
const BAR_SPEED = 19.5;         // m/s on the speed bar (W)
const BRAKE_SPEED = 9;          // m/s with both brakes pulled (S)
const STALL_SPEED = 7.5;        // slower than this and the wing drops
const SPEED_RESPONSE = 0.9;     // how quickly the airspeed follows (per second)
const BASE_SINK = 3.0;          // m/s at the best speed...
const BEST_SPEED = 11;          // ...which is a little slower than trim
const SINK_GROWTH = 0.03;       // extra sink for each (m/s)² away from it
const SWING_RESPONSE = 2.5;     // how quickly the sink follows (the pilot hangs on lines)
const ENERGY_KEPT = 0.7;        // share of the speed lost that turns into height
const MAX_BANK = 40;            // degrees
const ROLL_RATE = 70;           // degrees per second
export const OPEN_TIME = 1.1;   // seconds for the wing to fill with air
export const LOWEST_OPENING = 1.2;   // metres above the snow to open the wing

type FlyingPlayer = typeof Player;

// Flight log, shown on landing
export const flight = { time: 0, distance: 0, startY: 0 };

export function openWing(p: FlyingPlayer) {
    p.gliding = true;
    p.wingOpen = 0;
    p.glideBank = 0;
    p.glideBrake = 0;
    p.glideSpeedBar = 0;
    flight.time = 0;
    flight.distance = 0;
    flight.startY = p.y;
}

function smooth(t: number) {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
}

// Turns `angle` towards the nearest whole turn (the wing pulls the pilot
// upright: no spinning or flipping under a wing)
function settle(angle: number, rate: number, dt: number) {
    const target = Math.round(angle / 360) * 360;
    const step = Math.min(Math.abs(target - angle), rate * dt);
    return angle + Math.sign(target - angle) * step;
}

// One small physics step under the wing. `steering` +1 = left;
// speedBar and brake are 0 or 1 (W / S held).
export function glideStep(p: FlyingPlayer, dt: number, steering: number, speedBar: number, brake: number) {
    p.wingOpen = Math.min(1, p.wingOpen + dt / OPEN_TIME);
    const lift = smooth(p.wingOpen);         // 0 = still a bag of cloth, 1 = flying

    // Hands move smoothly (the toggles have travel)
    p.glideSpeedBar += (speedBar - p.glideSpeedBar) * Math.min(1, dt * 3);
    p.glideBrake += (brake - p.glideBrake) * Math.min(1, dt * 4);

    // Bank: the wing rolls towards the brake you pull
    const targetBank = steering * MAX_BANK * lift;
    p.glideBank += Math.max(-ROLL_RATE * dt, Math.min(ROLL_RATE * dt, targetBank - p.glideBank));
    const bank = p.glideBank * Math.PI / 180;

    // Airspeed heads for what the hands ask for (plain air drag until open)
    const wanted = TRIM_SPEED + (BAR_SPEED - TRIM_SPEED) * p.glideSpeedBar - (TRIM_SPEED - BRAKE_SPEED) * p.glideBrake;
    const before = p.speed;
    const drag = 0.002 * before * before * (1 - lift);
    const after = Math.max(0, before + (wanted - before) * Math.min(1, SPEED_RESPONSE * lift * dt) - drag * dt);
    p.speed = after;

    // Energy: slowing down lifts you, speeding up costs height
    const energyClimb = Math.max(-6, Math.min(8, -(before * (after - before) / dt) / GRAVITY * ENERGY_KEPT));

    // How fast the wing sinks at this speed and bank (the polar curve)
    let sink = (BASE_SINK + SINK_GROWTH * (after - BEST_SPEED) ** 2) / Math.pow(Math.cos(bank), 1.5);
    if (after < STALL_SPEED) sink += (STALL_SPEED - after) * 1.4;

    const wantedVertical = -sink + energyClimb;
    p.verticalVelocity += ((wantedVertical - p.verticalVelocity) * SWING_RESPONSE * lift - GRAVITY * (1 - lift)) * dt;

    // A banked wing turns: rate = g·tan(bank) / speed
    if (after > 1) p.heading += GRAVITY * Math.tan(bank) / after * 180 / Math.PI * dt;
    p.heading = ((p.heading % 360) + 540) % 360 - 180;

    // The wing straightens the pilot out of any spin or flip
    p.airRotation = settle(p.airRotation, 400, dt);
    p.flipRotation = settle(p.flipRotation, 400, dt);
    p.airTime += dt;

    flight.time += dt;
    flight.distance += after * dt;
}
