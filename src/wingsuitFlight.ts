// --------------------------------------------------
// THE WINGSUIT: HOW IT FLIES
//
// A wingsuit has fabric wings between the arms and the body and between
// the legs. Spread out, the whole body becomes a (not very good) wing:
// you fly face down at about 150 km/h, sinking about 17 m/s, roughly
// 2.5 metres forwards for every metre down. No wingsuit can land: you
// open a parachute (G) and land under it.
//
// The physics is a real glider's, in the vertical plane of flight:
//   lift   pushes at right angles to the way you're moving
//   drag   pushes back against it
//   both grow with the square of the speed, so a slow wingsuit has
//   hardly any lift and drops until it has picked up speed again (that's
//   why it takes a big drop to get going after jumping off a cliff).
//
//   W   arms a little back: a steeper dive, faster (over 200 km/h)
//   S   flare: arms forward, more lift: trades speed for a short climb,
//       then slower and flatter until the speed runs out
//   A D bank: part of the lift pulls you round (and you sink more)
//
// This file only moves numbers; skier.ts poses the body and draws the
// fabric wings, gliderFlight.ts flies the parachute.
// --------------------------------------------------

import type { player as Player } from './player';

const GRAVITY = 9.81;

// Per metre of speed²: tuned so the steady glide is ~45 m/s at ~2.5:1
const LIFT = 0.0045;
const DRAG = 0.0018;
const BODY_DRAG = 0.0032;       // falling belly-down before the suit is spread (~200 km/h at most)
const DIVE_LIFT = 0.55, DIVE_DRAG = 0.85;    // W
const FLARE_LIFT = 1.45, FLARE_DRAG = 1.5;   // S
const MAX_BANK = 50;            // degrees
const ROLL_RATE = 90;           // degrees per second
const PITCH_RESPONSE = 2.5;     // how quickly the body follows W / S
export const SPREAD_TIME = 1.2; // seconds to spread the arms and legs
export const LOWEST_SPREAD = 20;     // metres above the snow to spread the suit

type FlyingPlayer = typeof Player;

// Flight log, shown when the parachute opens
export const suitFlight = { time: 0, distance: 0, startY: 0, top: 0 };

export function spreadWingsuit(p: FlyingPlayer) {
    p.wingsuit = true;
    p.skisOnBack = true;        // (no skiing in a wingsuit: they go on the back)
    p.suitOpen = 0;
    p.suitBank = 0;
    p.suitPitch = 0;
    suitFlight.time = 0;
    suitFlight.distance = 0;
    suitFlight.startY = p.y;
    suitFlight.top = p.speed;
}

// The angle (degrees) the flight path points below the horizon
export function pathAngle(p: FlyingPlayer): number {
    return Math.atan2(-p.verticalVelocity, Math.max(0.1, p.speed)) * 180 / Math.PI;
}

// One physics step. `steering` +1 = left; dive and flare are 0 or 1 (W / S)
export function wingsuitStep(p: FlyingPlayer, dt: number, steering: number, dive: number, flare: number) {
    p.suitOpen = Math.min(1, p.suitOpen + dt / SPREAD_TIME);
    const spread = p.suitOpen * p.suitOpen * (3 - 2 * p.suitOpen);

    // The body follows the keys smoothly (-1 flare .. +1 dive)
    p.suitPitch += ((dive - flare) - p.suitPitch) * Math.min(1, PITCH_RESPONSE * dt);
    const pitch = p.suitPitch;

    // Bank towards the key held
    const targetBank = steering * MAX_BANK * spread;
    p.suitBank += Math.max(-ROLL_RATE * dt, Math.min(ROLL_RATE * dt, targetBank - p.suitBank));
    const bank = p.suitBank * Math.PI / 180;

    // How the suit works now: the dive and flare change its lift and drag
    const liftShape = pitch > 0 ? 1 + (DIVE_LIFT - 1) * pitch : 1 + (FLARE_LIFT - 1) * -pitch;
    const dragShape = pitch > 0 ? 1 + (DIVE_DRAG - 1) * pitch : 1 + (FLARE_DRAG - 1) * -pitch;
    const k = LIFT * liftShape * spread;
    const d = DRAG * dragShape * spread + BODY_DRAG * (1 - spread);

    // In the plane of flight: along the speed (u) and at right angles, upwards (n)
    let forward = Math.max(0.1, p.speed);
    let up = p.verticalVelocity;
    const speed = Math.hypot(forward, up);
    const ux = forward / speed, uy = up / speed;
    const nx = -uy, ny = ux;
    const lift = k * speed * speed;
    const drag = d * speed * speed;
    const level = lift * Math.cos(bank);
    forward += (-drag * ux + level * nx) * dt;
    up += (-drag * uy + level * ny - GRAVITY) * dt;
    p.speed = Math.max(0.1, forward);
    p.verticalVelocity = up;

    // A banked wing turns: the sideways part of the lift
    if (p.speed > 2) p.heading += lift * Math.sin(bank) / p.speed * 180 / Math.PI * dt;
    p.heading = ((p.heading % 360) + 540) % 360 - 180;

    // (no spins or flips in a wingsuit)
    p.airRotation = 0;
    p.flipRotation = 0;
    p.airTime += dt;

    suitFlight.time += dt;
    suitFlight.distance += p.speed * dt;
    suitFlight.top = Math.max(suitFlight.top, Math.hypot(p.speed, p.verticalVelocity));
}
