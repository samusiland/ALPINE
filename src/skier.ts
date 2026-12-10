import * as pc from 'playcanvas';
import { app } from './engine';
import { player, CRASH_DURATION } from './player';
import { createChildPrimitive } from './primitives';
import {
    jacketMaterial,
    pantsMaterial,
    helmetMaterial,
    goggleMaterial,
    detailMaterial,
    skiMaterial,
    trunkMaterial
} from './materials';

// --------------------------------------------------
// SKIER 3D MODEL AND ANIMATION
// --------------------------------------------------

export const skier = new pc.Entity('Player Skier');

interface SkierParts {
    torso: pc.Entity;
    head: pc.Entity;
    legs: pc.Entity;
    leftArm: pc.Entity;
    rightArm: pc.Entity;
    boots: pc.Entity[];
    skis: pc.Entity[];
}

let parts: SkierParts;

function createArm(side: number, name: string): pc.Entity {
    const arm = new pc.Entity(name);
    skier.addChild(arm);
    arm.setLocalPosition(side * 0.42, 0.55, 0);

    // Jacket sleeve
    createChildPrimitive(arm, 'Jacket Sleeve', 'box',
        new pc.Vec3(0, -0.25, 0.12), new pc.Vec3(0.19, 0.55, 0.2), jacketMaterial);

    // Glove
    createChildPrimitive(arm, 'Glove', 'sphere',
        new pc.Vec3(0, -0.55, 0.2), new pc.Vec3(0.16, 0.16, 0.16), skiMaterial);

    // Ski pole
    const pole = createChildPrimitive(arm, 'Ski Pole', 'cylinder',
        new pc.Vec3(0, -0.85, 0.35), new pc.Vec3(0.035, 0.85, 0.035), skiMaterial);
    pole.setLocalEulerAngles(12, 0, side * 12);

    return arm;
}

export function createSkier() {
    app.root.addChild(skier);

    const torso = createChildPrimitive(skier, 'Torso', 'box',
        new pc.Vec3(0, 0.35, 0), new pc.Vec3(0.65, 1.0, 0.4), jacketMaterial);

    const head = createChildPrimitive(skier, 'Helmet and Head', 'sphere',
        new pc.Vec3(0, 1.05, 0), new pc.Vec3(0.4, 0.4, 0.4), helmetMaterial);

    createChildPrimitive(skier, 'Ski Goggles', 'box',
        new pc.Vec3(0, 1.08, 0.19), new pc.Vec3(0.34, 0.12, 0.08), goggleMaterial);

    // Helmet side details
    for (const side of [-1, 1]) {
        createChildPrimitive(skier, 'Helmet Detail', 'box',
            new pc.Vec3(side * 0.19, 1.08, 0), new pc.Vec3(0.035, 0.16, 0.18), detailMaterial);
    }

    createChildPrimitive(skier, 'Jacket Zipper', 'box',
        new pc.Vec3(0, 0.42, 0.205), new pc.Vec3(0.025, 0.55, 0.015), detailMaterial);

    const legs = createChildPrimitive(skier, 'Ski Pants', 'box',
        new pc.Vec3(0, -0.35, 0), new pc.Vec3(0.48, 0.55, 0.35), pantsMaterial);

    const boots: pc.Entity[] = [];
    const skis: pc.Entity[] = [];

    for (const x of [-0.22, 0.22]) {
        boots.push(createChildPrimitive(skier, 'Ski Boot', 'box',
            new pc.Vec3(x, -0.68, 0.15), new pc.Vec3(0.22, 0.3, 0.4), skiMaterial));

        createChildPrimitive(skier, 'Ski Binding', 'box',
            new pc.Vec3(x, -0.79, 0.2), new pc.Vec3(0.16, 0.12, 0.3), trunkMaterial);
    }

    const leftArm = createArm(-1, 'Left Arm');
    const rightArm = createArm(1, 'Right Arm');

    for (const x of [-0.22, 0.22]) {
        skis.push(createChildPrimitive(skier, 'Ski', 'box',
            new pc.Vec3(x, -0.85, 0.2), new pc.Vec3(0.13, 0.09, 2.1), skiMaterial));
    }

    parts = { torso, head, legs, leftArm, rightArm, boots, skis };
}

// How far the body is lowered/rotated for tuck and crash poses (smoothed, 0..1)
let tuckAmount = 0;

// Places the skier at the physics position
export function updateSkierPosition() {
    skier.setPosition(player.x, player.y + 0.9 - player.landingCompression, player.z);
}

// 0 = standing, 1 = lying in the snow (falls quickly, gets up at the end)
function crashPose(): number {
    if (player.crashTimer <= 0) return 0;

    const timeSinceCrash = CRASH_DURATION - player.crashTimer;
    const falling = Math.min(1, timeSinceCrash / 0.25);
    const gettingUp = Math.min(1, player.crashTimer / 0.4);

    return Math.min(falling, gettingUp);
}

// Positions, rotates and animates the skier model (called every frame).
// Speeds are in m/s.
export function updateSkierModel(
    dt: number,
    steering: number,
    braking: boolean,
    hockeyStopping: boolean
) {
    const speed = player.speed;
    const crash = crashPose();

    tuckAmount += ((player.tucking ? 1 : 0) - tuckAmount) * Math.min(1, dt * 6);

    skier.setPosition(
        player.x,
        player.y + 0.9 - player.landingCompression - tuckAmount * 0.12 - crash * 0.55,
        player.z
    );

    // Dynamic carving lean, smoothed so it doesn't snap
    const leanSpeedFactor = Math.min(speed / 14, 1.5);
    const targetLean = -steering * 22 * leanSpeedFactor;
    const leanSmoothness = Math.min(1, dt * 5);

    player.carvingLean += (targetLean - player.carvingLean) * leanSmoothness;

    // Fall onto the side away from the turn when crashing
    const roll = player.airborne ? 0 : player.carvingLean + crash * 80;

    skier.setEulerAngles(
        0,
        player.heading + player.landedRotation + player.airRotation,
        roll
    );

    const { torso, head, legs, leftArm, rightArm, boots, skis } = parts;

    // Upper body leans into turns, head stays more upright
    torso.setLocalEulerAngles(0, 0, player.carvingLean * 0.8);
    head.setLocalEulerAngles(0, 0, player.carvingLean * 0.15);

    // Legs bend with speed, and more in a tuck
    legs.setLocalEulerAngles(Math.min(speed * 0.875, 15) + tuckAmount * 10, 0, 0);

    // Skis angle during carving, and swing sideways in a hockey stop
    const skiAngle = -steering * Math.min(speed, 12);
    const hockeyStopAngle = hockeyStopping ? steering * 55 : 0;
    const finalSkiAngle = skiAngle + hockeyStopAngle;

    // Slightly lift ski tips while braking
    const skiTipLift = braking ? -8 : 0;

    // Dynamic ski lift while braking
    const skiLift = hockeyStopping ? 0.20 : braking ? 0.10 : 0;

    skis[0].setLocalEulerAngles(skiTipLift, finalSkiAngle, 0);
    skis[1].setLocalEulerAngles(skiTipLift, finalSkiAngle, 0);
    skis[0].setLocalPosition(-0.22, -0.85 + skiLift, 0.2);
    skis[1].setLocalPosition(0.22, -0.85 + skiLift, 0.2);

    // Arms: swing with turns, reach forward in a tuck
    const armSwing = steering * 12;
    const armForward = Math.min(speed * 0.625, 12) + tuckAmount * 40;

    leftArm.setLocalEulerAngles(armForward, 0, -15 - armSwing);
    rightArm.setLocalEulerAngles(armForward, 0, 15 - armSwing);

    // Small boot movement during carving
    const bootTilt = steering * Math.min(speed * 0.3, 5);

    for (const boot of boots) {
        boot.setLocalEulerAngles(bootTilt, 0, 0);
    }
}
