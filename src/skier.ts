import * as pc from 'playcanvas';
import { app } from './engine';
import { player, CRASH_DURATION, SKIS_OFF_SWAP, SKIS_ON_SWAP } from './player';
import { slopeAlong, surfaceHeight, headingFromFallLine, drawnLift, offPisteAmount, mogulAt } from './world/ground';
import { MeshBuilder } from './meshBuilder';
import type { LoftRing, RGB, Vec3Tuple } from './meshBuilder';
import { clothFolds, buildFist, buildPoleStrap } from './skierDetail';
import { pathAngle } from './wingsuitFlight';
import { powderDepth } from './weatherCycle';
import { updateFall, type Rig } from './falls';
import { BONE, bindPositions, buildPants, buildJacket, buildSleeves } from './skierClothes';
import type { BindMeasurements } from './skierClothes';
import {
    jacketMaterial,
    pantsMaterial,
    helmetMaterial,
    goggleMaterial,
    skiMaterial,
    carriedSkiMaterial,
    gloveMaterial,
    poleMaterial,
    detailMaterial,
    skinMaterial,
    gaiterMaterial,
    bootMaterial,
    metalMaterial
} from './materials';

// --------------------------------------------------
// SKIER 3D MODEL AND ANIMATION
//
// The skier is built like a puppet: a tree of JOINTS (ankles, knees,
// hips, spine, neck, shoulders, elbows, wrists). Body parts hang off the
// joints, so rotating a joint moves everything attached to it.
//
//   skier (at the feet; turns, leans, follows the slope)
//    └ lower body (skis, boots, legs)
//        └ upper body (at the hips)
//            └ spine → neck → head
//                    → shoulders → elbows → hands → poles
//
// The body parts are smooth custom shapes ("lofts": tubes built from
// a list of cross-sections), sized like a real adult skier (about 1.78 m).
//
// Each frame we choose a POSE (normal, tuck, air, braking...) and smoothly
// blend the joint angles towards it. The legs are then solved so that
// both skis stay on the snow even when the skier leans into a turn
// (the inside leg bends more, the outside leg stretches), and the hips
// always stay connected to both legs.
//
// Directions in the model: +z forward, +y up, +x the skier's left.
// --------------------------------------------------

export const skier = new pc.Entity('Player Skier');

// ---------- BODY MEASUREMENTS (metres) ----------
const FOOT_SPACING = 0.12;        // each foot's distance from the centre
const ANKLE_HEIGHT = 0.17;        // ankle joint above the snow (inside the boot)
const SHIN_LENGTH = 0.43;
const THIGH_LENGTH = 0.43;
const SHOULDER_HEIGHT = 0.425;    // shoulders above the bottom of the spine
const SHOULDER_WIDTH = 0.185;      // each shoulder's distance from the centre
const NECK_HEIGHT = 0.53;
const UPPER_ARM_LENGTH = 0.29;
const FOREARM_LENGTH = 0.27;
const POLE_LENGTH = 1.2;
const LEG_REACH = (SHIN_LENGTH + THIGH_LENGTH) * 0.995;
// Sitting on a sled (resort/sledRuns.ts builds it round the feet's point)
export const SLED_SEAT = 0.22;      // top of the seat above the snow
const SLED_HIP_Y = SLED_SEAT + 0.1; // the hip joints above the seat
const SLED_FOOT_Z = 0.74;           // the heels on the runners' curved fronts
const SLED_FOOT_Y = 0.07;
export const BUCKET_TOP = 0.36;     // ice fishing: sat on an upturned bucket (resort/iceFishing.ts)
const FISH_HIP_Y = BUCKET_TOP + 0.1;
const FISH_HIP_Z = -0.06;           // (the seat a little behind the feet' line)
const FISH_FOOT_Z = 0.3;            // the boots out in front, flat on the ice
const DRILL_STEP = 0.52;            // drilling: this far towards the hole

// ---------- HELPERS ----------

// A smooth body part attached to a joint. `build` adds shapes to it.
function shape(
    parent: pc.Entity, name: string, material: pc.StandardMaterial,
    build: (builder: MeshBuilder) => void,
    options: { position?: Vec3Tuple; rotation?: Vec3Tuple; shadows?: boolean } = {}
): pc.Entity {
    const builder = new MeshBuilder();
    build(builder);

    const entity = new pc.Entity(name);
    entity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(builder.toMesh(app.graphicsDevice), material)],
        castShadows: options.shadows ?? true
    });
    if (options.position) entity.setLocalPosition(...options.position);
    if (options.rotation) entity.setLocalEulerAngles(...options.rotation);
    parent.addChild(entity);
    return entity;
}

// An invisible pivot point that body parts hang off
function joint(parent: pc.Entity, name: string, position: Vec3Tuple = [0, 0, 0]): pc.Entity {
    const entity = new pc.Entity(name);
    entity.setLocalPosition(...position);
    parent.addChild(entity);
    return entity;
}

// Rings that all share the same centre line (handy for limbs)
function rings(list: [y: number, w: number, d: number, z?: number][]): LoftRing[] {
    return list.map(([y, w, d, z]) => ({ y, w, d, z: z ?? 0 }));
}

// ---------- THE RIG ----------

interface Leg {
    side: number;
    foot: pc.Entity;      // ski and boot; moved up/down to keep the ski on the snow
    ankle: pc.Entity;     // shin hangs off this
    knee: pc.Entity;      // thigh hangs off this
}

interface Arm {
    side: number;
    shoulder: pc.Entity;
    elbow: pc.Entity;
    pole: pc.Entity;
}

let lowerBody: pc.Entity;
let upperBody: pc.Entity;
let spine: pc.Entity;
let pelvis: pc.Entity;
// When leaning forward the pelvis tips too (not just the back): this
// share of the lean happens at the hips, the rest along the spine.
// Keeps the jacket hem over the pants in a deep tuck.
const PELVIS_SHARE = 0.4;
let neck: pc.Entity;
let jacketHem: pc.Entity;     // lifts the back of the long jacket when sitting
let hemLift = 0;
const legs: Leg[] = [];
const arms: Arm[] = [];

// ---------- SKI ----------
// A real ski shape: wide at the tip and tail, narrow under the boot
// ("sidecut"), the tip curving up ("rocker"), a dark base and steel edges.
// The top sheet is white here: its design (colours, pattern, name) is a
// picture printed on it (skiDesign.ts), laid flat from tail to tip.
// This one is 1.70 m long and 75 mm under the boot; each pair is this
// shape stretched to its own length and width (setSkiShape below).
export const SKI_MODEL_LENGTH = 1.705;
export const SKI_MODEL_WAIST = 75;

export function buildSki(builder: MeshBuilder) {
    //   z (forward), half-width, half-thickness, height of the base above the snow
    const profile: [number, number, number, number][] = [
        [-0.78, 0.028, 0.004, 0.032],
        [-0.755, 0.047, 0.005, 0.022],
        [-0.70, 0.052, 0.006, 0.011],
        [-0.55, 0.051, 0.008, 0.003],
        [-0.30, 0.044, 0.010, 0],
        [0, 0.0375, 0.011, 0],
        [0.35, 0.046, 0.010, 0],
        [0.62, 0.058, 0.008, 0.003],
        [0.74, 0.060, 0.007, 0.013],
        [0.84, 0.053, 0.005, 0.038],
        [0.90, 0.036, 0.004, 0.063],
        [0.925, 0.012, 0.003, 0.077]
    ];

    builder.addLoft(
        profile.map(([z, w, d, base]) => ({ z, y: base + d, w, d })),
        {
            axis: 'z', sides: 24, steps: 3, power: 0.18, flatUv: true,
            color: (_along, angle): RGB => {
                const up = Math.sin(angle);
                if (up < -0.35) return [28, 28, 32];          // base
                if (up < 0.35) return [70, 72, 76];           // steel edge and sidewall
                return [255, 255, 255];                       // top sheet (its design)
            }
        }
    );
}

function buildBinding(foot: pc.Entity) {
    shape(foot, 'Binding Plate', detailMaterial, b => b.addRoundedBox([0, 0.028, 0], [0.062, 0.012, 0.34], 0.3), { shadows: false });
    shape(foot, 'Binding', metalMaterial, b => {
        b.addRoundedBox([0, 0.05, 0.19], [0.07, 0.04, 0.07], 0.35);      // toe piece
        b.addRoundedBox([0, 0.052, -0.19], [0.07, 0.045, 0.1], 0.35);    // heel piece
        b.addRoundedBox([0.045, 0.03, -0.08], [0.006, 0.01, 0.08], 0.3); // brake arms
        b.addRoundedBox([-0.045, 0.03, -0.08], [0.006, 0.01, 0.08], 0.3);
    }, { shadows: false });
    shape(foot, 'Heel Lever', detailMaterial, b => b.addRoundedBox([0, 0.078, -0.215], [0.055, 0.018, 0.07], 0.4), { shadows: false });
}

// ---------- LEGS ----------

function buildLeg(side: number) {
    const foot = joint(lowerBody, side > 0 ? 'Left Foot' : 'Right Foot', [side * FOOT_SPACING, 0, 0]);

    shape(foot, 'Ski', skiMaterial, buildSki);
    buildBinding(foot);

    // --- Boot: sole, lower shell and buckles across the instep ---
    shape(foot, 'Boot Sole', detailMaterial, b => b.addRoundedBox([0, 0.046, 0.012], [0.112, 0.022, 0.325], 0.4));
    shape(foot, 'Boot Shell', bootMaterial, b => b.addLoft(rings([
        [0.05, 0.056, 0.158, 0.012],
        [0.09, 0.058, 0.15, 0.012],
        [0.13, 0.058, 0.105, -0.008],
        [0.19, 0.058, 0.086, -0.018]
    ]), { sides: 20, power: 0.75 }));
    shape(foot, 'Boot Buckles', metalMaterial, b => {
        b.addRoundedBox([side * 0.02, 0.128, 0.088], [0.06, 0.012, 0.016], 0.4);
        b.addRoundedBox([side * 0.02, 0.158, 0.066], [0.06, 0.012, 0.016], 0.4);
    }, { shadows: false });

    // --- Ankle: boot cuff, power strap, and the pants leg over the boot ---
    const ankle = joint(foot, 'Ankle', [0, ANKLE_HEIGHT, 0]);

    shape(ankle, 'Boot Cuff', bootMaterial, b => b.addLoft(rings([
        [-0.05, 0.06, 0.085, 0],
        [0.06, 0.061, 0.083, -0.005],
        [0.17, 0.064, 0.082, -0.008],
        [0.20, 0.066, 0.084, -0.008]
    ]), { sides: 20, power: 0.8 }));
    shape(ankle, 'Power Strap', detailMaterial, b => b.addLoft(rings([
        [0.17, 0.068, 0.086, -0.008],
        [0.205, 0.068, 0.086, -0.008]
    ]), { sides: 20, steps: 1, power: 0.8 }), { shadows: false });
    shape(ankle, 'Cuff Buckles', metalMaterial, b => {
        b.addRoundedBox([side * 0.022, 0.04, 0.078], [0.06, 0.012, 0.016], 0.4);
        b.addRoundedBox([side * 0.022, 0.11, 0.076], [0.06, 0.012, 0.016], 0.4);
    }, { shadows: false });

    // --- Knee (positioned at the knee each frame). The pants are one
    // skinned piece of fabric: see buildClothes() ---
    const knee = joint(foot, 'Knee');

    legs.push({ side, foot, ankle, knee });
}

// ---------- ARMS, GLOVES AND POLES ----------

function buildArm(side: number) {
    const shoulder = joint(spine, side > 0 ? 'Left Shoulder' : 'Right Shoulder', [side * SHOULDER_WIDTH, SHOULDER_HEIGHT, 0]);
    const elbow = joint(shoulder, 'Elbow', [0, -UPPER_ARM_LENGTH, 0]);
    // (The sleeves are skinned fabric: see buildClothes())
    // Glove: the gauntlet cuff, mostly hidden under the baggy sleeve.
    // The fist itself is part of the pole (below), so it stays wrapped
    // round the grip.
    const hand = joint(elbow, 'Hand', [0, -FOREARM_LENGTH, 0]);
    shape(hand, 'Glove Cuff', gloveMaterial, b => {
        b.addLoft(rings([
            [0.08, 0.069, 0.067],
            [0.055, 0.066, 0.064],
            [0.025, 0.058, 0.056],
            [0.0, 0.047, 0.047],
            [-0.015, 0.042, 0.043]
        ]), { sides: 24, steps: 6 });
        b.warp(clothFolds([
            { from: 0.0, to: 0.075, period: 0.02, depth: 0.0025, seed: 10.3 + side }
        ], null));
    });
    // Pole: grip, the gloved fist round it, the wrist strap, a tapered
    // shaft, basket and carbide tip
    const pole = joint(hand, 'Pole', [0, -0.04, 0]);
    shape(pole, 'Grip', detailMaterial, b => {
        b.addLoft(rings([
            [0.065, 0.016, 0.016],
            [0.03, 0.0195, 0.0195],
            [-0.06, 0.017, 0.017],
            [-0.11, 0.0145, 0.0145]
        ]), { sides: 14 });
        b.addEllipsoid([0, 0.07, 0], [0.02, 0.008, 0.02], { sides: 12, stacks: 6 });
    }, { shadows: false });
    shape(pole, 'Fist', gloveMaterial, b => buildFist(b, side));
    shape(pole, 'Pole Strap', detailMaterial, b => buildPoleStrap(b, side), { shadows: false });
    shape(pole, 'Shaft', poleMaterial, b => b.addLoft(rings([
        [-0.1, 0.0095, 0.0095],
        [-POLE_LENGTH + 0.02, 0.0055, 0.0055]
    ]), { sides: 10, steps: 1 }));
    shape(pole, 'Basket', detailMaterial, b => b.addEllipsoid([0, -POLE_LENGTH + 0.08, 0], [0.042, 0.007, 0.042], { sides: 14, stacks: 6 }));
    shape(pole, 'Tip', metalMaterial, b => b.addLoft(rings([
        [-POLE_LENGTH + 0.03, 0.006, 0.006],
        [-POLE_LENGTH - 0.015, 0.0015, 0.0015]
    ]), { sides: 8, steps: 1 }), { shadows: false });

    arms.push({ side, shoulder, elbow, pole });
}

// ---------- TORSO ----------

const SPINE_ABOVE_PELVIS = 0.05;

function buildTorso() {
    // The hips tip with the pelvis; the jacket is skinned fabric (below)
    pelvis = joint(upperBody, 'Pelvis');
    spine = joint(pelvis, 'Spine', [0, SPINE_ABOVE_PELVIS, 0]);
    jacketHem = joint(pelvis, 'Jacket Hem');
}

// ---------- BAGGY CLOTHES (skinned) ----------
// The jacket, sleeves and pants are each one piece of fabric that bends
// with several joints at once (see skierClothes.ts). Here we hand the
// graphics card the list of joints ("bones") and where each one was when
// the clothes were built (the "bind pose"); every frame it moves the
// fabric along with the joints.

function buildClothes() {
    const measurements: BindMeasurements = {
        footSpacing: FOOT_SPACING,
        ankleHeight: ANKLE_HEIGHT,
        shinLength: SHIN_LENGTH,
        thighLength: THIGH_LENGTH,
        spineAbovePelvis: SPINE_ABOVE_PELVIS,
        shoulderHeight: SHOULDER_HEIGHT,
        shoulderWidth: SHOULDER_WIDTH,
        upperArmLength: UPPER_ARM_LENGTH
    };

    // Joints in the order of BONE (legs[0] and arms[0] are the left side)
    const bones: pc.Entity[] = [];
    bones[BONE.PELVIS] = pelvis;
    bones[BONE.SPINE] = spine;
    bones[BONE.HEM] = jacketHem;
    bones[BONE.THIGH_L] = legs[0].knee;
    bones[BONE.SHIN_L] = legs[0].ankle;
    bones[BONE.THIGH_R] = legs[1].knee;
    bones[BONE.SHIN_R] = legs[1].ankle;
    bones[BONE.UPPER_L] = arms[0].shoulder;
    bones[BONE.FORE_L] = arms[0].elbow;
    bones[BONE.UPPER_R] = arms[1].shoulder;
    bones[BONE.FORE_R] = arms[1].elbow;

    // In the bind pose no joint is rotated, so "undoing" a joint's bind
    // placement is just moving back by its position
    const inverseBind = bindPositions(measurements).map(([x, y, z]) =>
        new pc.Mat4().setTranslate(-x, -y, -z));
    const skin = new pc.Skin(app.graphicsDevice, inverseBind, bones.map(bone => bone.name));

    // Everything stays within 2 m of the skier's middle: a fixed box
    // saves working it out from the bones every frame
    const bounds = new pc.BoundingBox(new pc.Vec3(0, 1, 0), new pc.Vec3(2, 2, 2));

    const addSkinned = (name: string, builder: MeshBuilder, material: pc.StandardMaterial, shadows = true) => {
        const meshInstance = new pc.MeshInstance(builder.toMesh(app.graphicsDevice), material);
        const entity = new pc.Entity(name);
        entity.addComponent('render', { meshInstances: [meshInstance], castShadows: shadows });
        skier.addChild(entity);
        const skinInstance = new pc.SkinInstance(skin);
        skinInstance.bones = bones;
        meshInstance.skinInstance = skinInstance;
        meshInstance.setCustomAabb(bounds);
    };

    const pants = buildPants(measurements);
    const jacket = buildJacket(measurements);
    const sleeves = buildSleeves(measurements, FOREARM_LENGTH);
    jacket.fabric.append(sleeves.fabric, new pc.Mat4());
    jacket.details.append(sleeves.details, new pc.Mat4());
    pants.details.append(jacket.details, new pc.Mat4());

    addSkinned('Pants', pants.fabric, pantsMaterial);
    addSkinned('Jacket', jacket.fabric, jacketMaterial);
    addSkinned('Clothing Details', pants.details, detailMaterial, false);
}

// ---------- HEAD: helmet, goggles, face ----------

// A curved strip around the head (for goggles and their strap)
function headBand(
    builder: MeshBuilder, fromAngle: number, toAngle: number,
    bottom: number, top: number, radiusX: number, radiusZ: number, bulge = 0
) {
    builder.addSurface(6, 44, (r, c) => {
        const angle = fromAngle + (toAngle - fromAngle) * (c / 44);
        const v = r / 6;
        const grow = 1 + bulge * Math.sin(Math.PI * v) * Math.cos(angle * 0.6);
        return [
            Math.sin(angle) * radiusX * grow,
            bottom + (top - bottom) * v,
            -0.005 + Math.cos(angle) * radiusZ * grow
        ];
    });
}

function buildHead() {
    neck = joint(spine, 'Neck', [0, NECK_HEIGHT, 0]);

    shape(neck, 'Face', skinMaterial, b => b.addEllipsoid([0, 0.13, 0.026], [0.07, 0.094, 0.084], { sides: 24, stacks: 14 }));

    // Neck gaiter pulled up over the chin and mouth, in soft folds
    shape(neck, 'Gaiter', gaiterMaterial, b => {
        b.addLoft(rings([
            [-0.02, 0.066, 0.07, 0.008],
            [0.04, 0.072, 0.08, 0.018],
            [0.07, 0.078, 0.092, 0.026],
            [0.09, 0.08, 0.097, 0.031],
            [0.108, 0.073, 0.091, 0.034]
        ]), { sides: 34, steps: 8 });
        b.warp(clothFolds([
            { from: 0.07, to: 0.1, period: 0.016, depth: 0.0025, seed: 12.5 }
        ], { depth: 0.001, count: 6, seed: 4.4 }, 0, 0.02));
    });

    // Helmet: a slightly long shell covering the head and ears, with a
    // small brim over the goggles, vents on top, a rubber trim round the
    // bottom edge, soft ear pads and an adjuster dial at the back
    const HELMET_CENTRE: Vec3Tuple = [0, 0.148, -0.01];
    const HELMET_RADIUS: Vec3Tuple = [0.122, 0.135, 0.148];
    const HELMET_BOTTOM = 2.0;      // how far down the shell reaches (angle from the top)
    shape(neck, 'Helmet', helmetMaterial, b => {
        b.addEllipsoid(HELMET_CENTRE, HELMET_RADIUS, { sides: 56, stacks: 26, to: HELMET_BOTTOM });
        headBand(b, -0.95, 0.95, 0.168, 0.182, 0.133, 0.16, 0);
    });
    shape(neck, 'Helmet Details', detailMaterial, b => {
        // Vent slots: thin dark strips lying on top of the shell
        const shellTop = (x: number, z: number) => HELMET_CENTRE[1] + HELMET_RADIUS[1] *
            Math.sqrt(Math.max(0, 1 - (x / HELMET_RADIUS[0]) ** 2 - ((z - HELMET_CENTRE[2]) / HELMET_RADIUS[2]) ** 2));
        for (const x of [-0.06, -0.022, 0.022, 0.06]) {
            for (const z of [0.035, -0.055]) {
                b.addEllipsoid([x, shellTop(x, z) - 0.0012, z], [0.0065, 0.0035, 0.028], { sides: 10, stacks: 6 });
            }
        }
        // Rubber trim along the bottom edge of the shell
        const edge: Vec3Tuple[] = [];
        for (let i = 0; i <= 48; i++) {
            const around = (i / 48) * Math.PI * 2;
            edge.push([
                HELMET_CENTRE[0] + Math.sin(HELMET_BOTTOM) * Math.cos(around) * HELMET_RADIUS[0],
                HELMET_CENTRE[1] + Math.cos(HELMET_BOTTOM) * HELMET_RADIUS[1],
                HELMET_CENTRE[2] + Math.sin(HELMET_BOTTOM) * Math.sin(around) * HELMET_RADIUS[2]
            ]);
        }
        b.addTube(edge, 0.0055, 8, undefined, true);
        // Adjuster dial at the back
        b.addEllipsoid([0, 0.098, -0.148], [0.024, 0.02, 0.012], { sides: 14, stacks: 8 });
    }, { shadows: false });
    shape(neck, 'Ear Pads', gaiterMaterial, b => {
        for (const sx of [1, -1]) b.addEllipsoid([sx * 0.104, 0.082, -0.012], [0.022, 0.038, 0.046], { sides: 16, stacks: 10 });
    });

    // Goggles: a big frameless mirror lens, a foam frame and a wide strap
    shape(neck, 'Goggle Frame', detailMaterial, b => headBand(b, -1.32, 1.32, 0.088, 0.172, 0.127, 0.153, 0.025));
    shape(neck, 'Goggle Lens', goggleMaterial, b => headBand(b, -1.2, 1.2, 0.094, 0.166, 0.131, 0.161, 0.035), { shadows: false });
    shape(neck, 'Goggle Strap', detailMaterial, b => headBand(b, 1.25, Math.PI * 2 - 1.25, 0.1, 0.158, 0.126, 0.152), { shadows: false });
}

export function createSkier() {
    app.root.addChild(skier);

    lowerBody = joint(skier, 'Lower Body');
    buildLeg(1);
    buildLeg(-1);

    upperBody = joint(lowerBody, 'Upper Body');
    buildTorso();
    buildHead();

    buildArm(1);
    buildArm(-1);

    buildClothes();
}

// ---------- POSES ----------
// Angles in degrees. ankle/thighBack/spine decide the body shape;
// the arm angles decide where the hands and poles go.

interface Pose {
    ankle: number;          // shin leans forward
    thighBack: number;      // thigh leans back (knees bend = ankle + thighBack)
    spine: number;          // upper body leans forward
    armForward: number;     // arms raised forward
    armOut: number;         // arms away from the body
    elbow: number;          // elbow bend
    poleAngle: number;      // pole tip behind the hand (positive) or in front (negative)
}

const current: Pose = { ankle: 14, thighBack: 20, spine: 22, armForward: 28, armOut: 12, elbow: 50, poleAngle: 22 };

function blendPose(a: Pose, b: Pose, t: number): Pose {
    const out = { ...a };
    for (const key of Object.keys(a) as (keyof Pose)[]) {
        out[key] = a[key] + (b[key] - a[key]) * t;
    }
    return out;
}

let tuckAmount = 0;
let hockeyTwist = 0;
let slopePitch = 0;
let skiPitch = 0;          // slope along the skis themselves (differs in a hockey stop)
let pushCycle = 0;
let poleplantTimer = 0;
let poleplantSide = 1;
let lastSteering = 0;
let fishStand = 0;          // ice fishing: stood close over the drill (0..1)
let fishSit = 0;            // ...sat on the bucket (0..1)

// ---------- TAKING THE SKIS OFF / PUTTING THEM ON ----------
// Off: crouch, hands to the heel bindings, step out, pick the skis up,
// stand with them upright in front, swing them onto the shoulder.
// On: swing them down upright in front, crouch and lay them on the snow,
// step into one binding then the other (a stomp each), stand up.
function smoothStep(t: number) {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
}
function between(t: number, from: number, to: number) {
    return smoothStep((t - from) / (to - from));
}

// How far down (0 standing .. 1 deep crouch)
function gearCrouch(): number {
    const t = player.gearProgress;
    if (player.gearChange === 'off') return between(t, 0, 0.3) * (1 - between(t, SKIS_OFF_SWAP + 0.02, 0.85));
    if (player.gearChange === 'on') return 0.85 * between(t, 0.25, SKIS_ON_SWAP) * (1 - 0.7 * between(t, SKIS_ON_SWAP + 0.05, 0.62)) * (1 - between(t, 0.85, 1));
    return 0;
}

// Where the hands are: 'reach' down to the boots, 'hold' the skis
// upright in front, 'carry' on the shoulder, or 'ski' (normal)
function gearHands(): 'reach' | 'hold' | 'carry' | 'ski' {
    const t = player.gearProgress;
    if (player.gearChange === 'off') return t < SKIS_OFF_SWAP ? 'reach' : t < 0.78 ? 'hold' : 'carry';
    return t < 0.12 ? 'carry' : t < 0.3 ? 'hold' : t < SKIS_ON_SWAP + 0.08 ? 'reach' : 'ski';
}

// How high each foot is lifted (stepping out / stepping into a binding)
function gearFootLift(side: number): number {
    const t = player.gearProgress;
    const bump = (from: number, to: number) => Math.sin(Math.PI * Math.max(0, Math.min(1, (t - from) / (to - from))));
    if (player.gearChange === 'off') return (side < 0 ? bump(0.33, 0.45) : bump(0.43, 0.55)) * 0.05;
    if (player.gearChange === 'on') return (side > 0 ? bump(0.56, 0.7) : bump(0.71, 0.85)) * 0.13;
    return 0;
}

// The carried skis: on the shoulder, or upright in front (held by both
// hands), in the spine's own space
const CARRY_POSITION = new pc.Vec3();
const CARRY_ANGLES = new pc.Vec3();
function carriedPlacement(out: pc.Entity) {
    // (the wingsuit: strapped flat on the back, tips up)
    if (onBack) {
        out.setLocalPosition(0, 0.06, -0.19);
        out.setLocalEulerAngles(-90, 0, 0);
        return;
    }
    const shoulder = [-SHOULDER_WIDTH - 0.03, SHOULDER_HEIGHT + 0.08, -0.05, 24, 0, -8];
    // (upright in the world: undo the forward lean of the back it hangs from)
    const upright = [-0.06, -0.12, 0.36, -88 - current.spine, 0, 0];
    let k = 0;          // 0 on the shoulder .. 1 upright in front
    const t = player.gearProgress;
    if (player.gearChange === 'off') k = 1 - between(t, 0.75, 0.97);
    else if (player.gearChange === 'on') k = between(t, 0.02, 0.28);
    const v = shoulder.map((a, i) => a + (upright[i] - a) * k);
    CARRY_POSITION.set(v[0], v[1], v[2]);
    CARRY_ANGLES.set(v[3], v[4], v[5]);
    out.setLocalPosition(CARRY_POSITION);
    out.setLocalEulerAngles(CARRY_ANGLES.x, CARRY_ANGLES.y, CARRY_ANGLES.z);
}

function chooseTargetPose(steering: number, braking: boolean, hockeyStopping: boolean, dt: number): Pose {
    const speedFactor = Math.min(1, player.speed / 20);

    // Normal athletic skiing stance; a bit lower when going faster
    let pose: Pose = {
        ankle: 14 + 4 * speedFactor,
        thighBack: 18 + 10 * speedFactor,
        spine: 22 + 8 * speedFactor,
        armForward: 33,
        armOut: 14,
        elbow: 55,
        poleAngle: 24
    };

    // Tuck (W at speed): low crouch, hands in front, poles under the arms
    const tuck: Pose = { ankle: 32, thighBack: 62, spine: 64, armForward: 66, armOut: 6, elbow: 100, poleAngle: 80 };
    // (on a T-bar W only speeds the lift up: no tucking or pushing)
    const skiing = player.tucking && !player.airborne && player.towed < 0;
    const wantsTuck = skiing && player.speed > 6 ? 1 : 0;
    tuckAmount += (wantsTuck - tuckAmount) * Math.min(1, dt * 5);
    pose = blendPose(pose, tuck, tuckAmount);

    // Pushing off with both poles (W at low speed)
    if (skiing && player.speed <= 6) {
        pushCycle += dt * Math.PI * 2 * 1.3;
        const swing = Math.sin(pushCycle);
        pose.armForward = 40 + 35 * swing;
        pose.elbow = 40 + 15 * swing;
        pose.poleAngle = 10 + 40 * (1 - swing) / 2;
        pose.spine = 30 + 15 * (1 - swing) / 2;
    }

    if (braking && !hockeyStopping) {
        pose = { ...pose, ankle: 12, thighBack: 15, spine: 15, armOut: 18, elbow: 45 };
    }

    if (hockeyStopping) {
        pose = { ...pose, ankle: 22, thighBack: 36, spine: 25, armOut: 20 };
    }

    // Loading a jump (holding SPACE): the hips go down over the boots, ready
    // to spring. The chest stays up over the knees (out of a tuck it even
    // comes up a little), so there's room for the thighs. (Leaning into a
    // turn there's less far to go down before the hip is in the snow)
    if (!player.airborne && player.jumpCharge > 0) {
        const load = player.jumpCharge * (1 - 0.6 * Math.min(1, Math.abs(player.carvingLean) / 40));
        pose = blendPose(pose, { ankle: 36, thighBack: 76, spine: 42, armForward: 40, armOut: 20, elbow: 58, poleAngle: 55 }, load);
    }

    // In the air: knees pulled up, arms out for balance
    if (player.airborne) {
        pose = { ankle: 22, thighBack: 48, spine: 30, armForward: 25, armOut: 35, elbow: 35, poleAngle: 40 };

        // Flipping: a tight tuck makes the flip fast and controlled
        if (player.flipInput !== 0) {
            pose = { ankle: 40, thighBack: 82, spine: 50, armForward: 60, armOut: 15, elbow: 75, poleAngle: 75 };
        }

        // Grabbing: knees up to the chest so a hand can reach the skis
        if (player.grabbing) {
            pose = { ...pose, ankle: 44, thighBack: 86, spine: 48 };
        }
    }

    // Ski jumping: down the in-run in a low crouch, arms back along the
    // body; in the flight stretched out, leaning far forward over the
    // skis, arms back by the sides (the body is a wing)
    if (player.skiJumper && !player.onFoot) {
        if (player.airborne && player.flipInput === 0 && !player.grabbing) {
            pose = { ankle: 36, thighBack: 2, spine: 14, armForward: -28, armOut: 16, elbow: 4, poleAngle: 0 };
        } else if (!player.airborne && tuckAmount > 0.3) {
            pose = { ankle: 30, thighBack: 72, spine: 72, armForward: -22, armOut: 8, elbow: 8, poleAngle: 0 };
        }
    }

    // Ice fishing: drilling the hole, bent over the auger's handle; then
    // sat on the bucket, leaning towards the hole, the rod in the right
    // hand (the legs and arms: updateSkierModel)
    if (player.fishing) {
        poleplantTimer = 0;
        lastSteering = 0;
        // (the drill sinks into the ice: you bend further down after it)
        if (player.fishing === 'drill') {
            const down = player.fishDrill;
            return { ankle: 12 + 14 * down, thighBack: 20 + 38 * down, spine: 32 + 28 * down, armForward: 52, armOut: 4, elbow: 46, poleAngle: 0 };
        }
        return { ankle: 12, thighBack: 92, spine: 26, armForward: 36, armOut: 8, elbow: 58, poleAngle: 0 };
    }

    // On a sled: sitting up, leaning back a little (more when braking),
    // hands down at the sides holding the seat (the legs: updateSkierModel)
    if (player.sledding) {
        poleplantTimer = 0;
        lastSteering = 0;
        return { ankle: 0, thighBack: 90, spine: braking ? -10 : 2, armForward: 16, armOut: 24, elbow: 22, poleAngle: 0 };
    }

    // Skis coming off or going on: crouching down to the bindings
    if (player.gearChange) {
        poleplantTimer = 0;
        lastSteering = 0;
        const c = gearCrouch();
        return { ankle: 6 + 26 * c, thighBack: 6 + 70 * c, spine: 6 + 52 * c, armForward: 20, armOut: 10, elbow: 30, poleAngle: 10 };
    }

    // On foot: standing up straight in ski boots, a slight lean when
    // jogging (the arms are set one by one below)
    if (player.onFoot && !player.riding && !player.onCarpet) {
        poleplantTimer = 0;
        lastSteering = 0;
        // (jogging: knees bent more to spring, leaning into it)
        const jog = jogAmount();
        // (digging someone out: bending and rising with the shovel)
        if (player.shovel >= 0) {
            const { spine, knees } = player.shovelBody;
            return { ankle: 6 + knees * 0.4, thighBack: 6 + knees, spine, armForward: 50, armOut: 10, elbow: 40, poleAngle: 0 };
        }
        // (climbing steep rock: knees bent, leaning in to the mountain;
        // pressed flat against it when stones come down)
        const k = player.climbing ? (player.pressedToRock ? 1 : player.scramble) : player.onFoot ? player.scramble : 0;
        const press = player.climbing && player.pressedToRock ? 1 : 0;
        return {
            ankle: 6 + 6 * jog + 20 * k, thighBack: 6 + 9 * jog + 34 * k + 10 * press, spine: 5 + 7 * jog + 34 * k + 12 * press,
            armForward: 8, armOut: 9, elbow: 22 + 40 * jog, poleAngle: 0
        };
    }

    // Under the speed-flying wing: hanging in the harness, legs a little
    // bent and together, hands up holding the brake toggles (the arms are
    // set one by one below)
    if (player.gliding) {
        pose = { ankle: 12, thighBack: 30, spine: 6, armForward: 85, armOut: 20, elbow: 40, poleAngle: 0 };
    }

    // The wingsuit: body straight and a little arched, legs straight and
    // apart, arms spread out to the sides (back a little to dive, forward
    // to flare), stretching the fabric wings between them
    if (player.wingsuit) {
        const s = smoothStep(player.suitOpen);
        const p = player.suitPitch;
        const suit: Pose = {
            ankle: 2, thighBack: -4, spine: -10,
            armForward: -12 - 18 * Math.max(0, p) + 22 * Math.max(0, -p),
            armOut: 78 - 14 * Math.max(0, p),
            elbow: 6, poleAngle: 0
        };
        pose = blendPose(pose, suit, s);
    }

    // Landing: the knees absorb the impact
    pose.thighBack += player.landingCompression * 220;
    pose.ankle += player.landingCompression * 80;

    // A crash: losing balance, down on the snow, getting up (see crashState)
    if (player.crashTimer > 0) {
        const c = crashState();
        if (c.phase === 'falling') {
            // knees buckle, arms fly up and out to catch the fall
            const f = c.fall;
            pose = { ankle: 12 + 20 * f, thighBack: 20 + 40 * f, spine: 18 - 26 * f, armForward: 40 + 50 * f, armOut: 40 + 45 * f, elbow: 25, poleAngle: 40 + 30 * f };
        } else if (c.phase === 'down') {
            // on the hip, knees bent, sliding: arms out, poles trailing
            const wobble = Math.sin(performance.now() / 110) * Math.min(1, player.speed / 6) * 10;
            pose = { ankle: 28, thighBack: 58, spine: 22 + wobble * 0.5, armForward: 35 + wobble, armOut: 78 - wobble, elbow: 35, poleAngle: 75 };
        } else {
            // getting up: knees under the body, the uphill hand pushing off
            // the snow, then standing up straight
            const u = c.up;
            const crouch = Math.sin(Math.min(1, u * 1.25) * Math.PI);
            pose = { ankle: 10 + 26 * crouch, thighBack: 12 + 80 * crouch, spine: 12 + 48 * crouch, armForward: 30 - 45 * crouch, armOut: 18 + 22 * crouch, elbow: 15 + 15 * (1 - crouch), poleAngle: 15 + 30 * crouch };
        }
    }

    // Sliding a rail or box: low and balanced, arms out
    if (player.sliding >= 0) {
        poleplantTimer = 0;
        const wobble = Math.sin(performance.now() / 180) * 3;
        return { ankle: 18, thighBack: 38, spine: 22 + wobble, armForward: 30, armOut: 48 + wobble * 2, elbow: 30, poleAngle: 45 };
    }

    // Waiting at the loading line: stand relaxed until the chair is
    // almost there, then sit down as the seat reaches the legs
    if ((player.riding || player.onCarpet) && player.chairWait > 0.35) {
        poleplantTimer = 0;
        lastSteering = 0;
        return { ankle: 9, thighBack: 12, spine: 12, armForward: 24, armOut: 16, elbow: 42, poleAngle: 14 };
    }

    // Sitting on the chairlift: thighs on the seat, lower legs hanging,
    // leaning back against the backrest, hands resting on the poles
    if (player.riding || player.onCarpet) {
        poleplantTimer = 0;
        lastSteering = 0;
        return { ankle: 4, thighBack: 88, spine: -8, armForward: 32, armOut: 12, elbow: 62, poleAngle: -18 };
    }

    // Pole plant: tap the inside pole forward at the start of each turn
    // (a turn starting, or switching sides: the stick and a held key change
    // the steering every moment, but only a new turn plants a pole)
    if (Math.abs(steering) > 0.2 && Math.sign(steering) !== Math.sign(lastSteering) && player.speed > 4 && !player.airborne) {
        poleplantTimer = 0.4;
        poleplantSide = steering > 0 ? 1 : -1;   // turning left: plant the left pole
    }
    if (Math.abs(steering) > 0.2 || steering === 0) lastSteering = steering;
    poleplantTimer = Math.max(0, poleplantTimer - dt);

    return pose;
}

// Smoothly move every joint angle towards the target pose
function approachPose(target: Pose, dt: number) {
    const rate = player.airborne || player.landingCompression > 0 ? 14 : 8;
    const t = Math.min(1, rate * dt);

    for (const key of Object.keys(current) as (keyof Pose)[]) {
        current[key] += (target[key] - current[key]) * t;
    }
}

// ---------- PLACING THE SKIER IN THE WORLD ----------

const yawRotation = new pc.Quat();
const pitchRotation = new pc.Quat();
const rollRotation = new pc.Quat();
const rotation = new pc.Quat();
const legTwist = new pc.Quat();
const legPitch = new pc.Quat();
const legEdge = new pc.Quat();
const legRotation = new pc.Quat();
const flipRotation = new pc.Quat();
const flipOffset = new pc.Vec3();
const BODY_MIDDLE = new pc.Vec3(0, 0.9, 0);
let visualFlip = 0;
let slideStance = 0;
const skiRest = [0, 0];                  // how much higher the snow is under each ski than between them (m)
const MOST_FOLDED = 122;             // degrees: thigh and back together, loading a jump
const MOST_ROLL = 68;               // degrees: the feet follow a lean up to this (further over, one leg gets too short)
const SKI_RESTS = [-0.5, 0, 0.35, 0.7];  // where along a ski that's measured (m ahead of the boot)
let grabAmount = 0;

// Small natural movements
let upperTwist = 0;          // shoulders turned to face down the hill
let headTurn = 0;            // head looks into the turn
let bodyDrop = 0;            // legs absorbing bumps (metres)
let hipLine = NaN;           // (on moguls: the smoothed height the hips follow)
let lastGroundSpeed = 0;
let idleTime = 0;
let flyRoll = 0;             // swinging out under a banked wing
let suitTilt = 0;            // the wingsuit: lying forward (degrees)
let suitBankShown = 0;       // ...banked into a turn
let suitSpread = 0;          // ...arms and legs spread (0..1)
let suitPoles = false;       // (poles hidden while in the wingsuit)
const bankRotation = new pc.Quat();
const tiltRotation = new pc.Quat();
let walkAmount = 0;          // 0 standing .. 1 walking (blends the steps in)
let sledSteer = 0;           // the steering shown on a sled (the inside heel drags)
let walkTwist = 0;           // shoulders turning against the hips with each step

// 0 walking .. 1 jogging (from the speed)
function jogAmount() {
    return player.onFoot ? Math.min(1, Math.max(0, (player.speed - 3.3) / 2.0)) : 0;
}
let powderSink = 0;          // metres the skier sits down in deep powder
let powderFloat = 0;         // 0..1 how much the skis are planing on top of it

// How deep the skis sink into untracked powder (metres): just under the
// surface standing still (the boots stay out), floating up on top as you
// speed up; pressing into a turn sinks them a little and you rise
// between turns (the powder rhythm)
const SINK_STANDING = 0.04;
const SINK_FLOATING = 0;
const SINK_TURNING = 0.02;

// ---------- A CRASH ON A SLED ----------
// (on skis: falls.ts)
// Losing balance (the knees go, arms fly up), falling onto the hip
// (speeding up as you go, a little bounce as you hit the snow), sliding
// and turning on the snow while you're still moving, then getting up:
// knees under you, a push off the snow with the uphill hand, standing.
// Skiers fall to the side: into the turn when on edge, otherwise
// towards the slope above them.
const FALL_TIME = 0.42;             // seconds from losing balance to the snow
const GET_UP_TIME = 0.95;           // seconds to get back up
const FALL_ROLL = 84;               // degrees: lying on the hip
const HIP_LOCAL = new pc.Vec3(0, 0.95, 0);   // where the body tips over (the hips)
const HIP_RESTING = 0.24;           // the hips' height lying on the snow
const hipTurned = new pc.Vec3();

let crashSide = 1;                  // which way: +1 = to the right (roll's sign)
let crashWas = 0;                   // (to see a new crash start)
let crashSpin = 0;                  // degrees the body has turned on the snow
let crashSpinRate = 0;

function crashState(): { phase: 'falling' | 'down' | 'up'; fall: number; up: number; down: number } {
    const t = CRASH_DURATION - player.crashTimer;
    const fall = Math.min(1, t / FALL_TIME);
    const up = Math.max(0, Math.min(1, 1 - player.crashTimer / GET_UP_TIME));
    const phase = fall < 1 ? 'falling' : up > 0 ? 'up' : 'down';
    // (falling speeds up, like anything dropping; getting up eases in and out)
    const dropped = fall * fall;
    const standing = up * up * (3 - 2 * up);
    return { phase, fall, up, down: Math.min(dropped, 1 - standing) };
}

// 0 = standing, 1 = lying in the snow
function crashPose(): number {
    return player.crashTimer > 0 && player.sledding ? crashState().down : 0;
}

// Called every frame: which way a new crash falls, the bounce, the spin
function updateCrash(dt: number): { roll: number; spin: number } {
    if (player.crashTimer > crashWas + 0.05) {
        // a new crash: into the turn, or towards the uphill side
        const h = player.heading * Math.PI / 180;
        const uphillLeft = slopeAlong(player.x, player.z, Math.cos(h), -Math.sin(h)) > 0;
        crashSide = Math.abs(player.carvingLean) > 8 ? Math.sign(player.carvingLean) : uphillLeft ? -1 : 1;
        // (sliding on your side you turn a little, not spin round)
        crashSpinRate = (Math.random() < 0.5 ? -1 : 1) * Math.min(45, player.speed * 3);
    }
    crashWas = player.crashTimer;
    if (player.crashTimer <= 0 || !player.sledding) {
        crashSpin = approach(crashSpin, 0, 6, dt);
        return { roll: 0, spin: crashSpin };
    }
    const c = crashState();
    // the bounce: just after hitting the snow
    const t = CRASH_DURATION - player.crashTimer;
    const sinceHit = t - FALL_TIME;
    const bounce = sinceHit > 0 && sinceHit < 0.35 ? Math.sin(sinceHit / 0.35 * Math.PI) * 9 * Math.exp(-sinceHit * 4) : 0;
    // turning round on the snow while still sliding, slowing with you
    if (c.phase !== 'up') {
        crashSpinRate *= Math.exp(-3.5 * dt);
        crashSpin += crashSpinRate * Math.min(1, player.speed / 4) * dt * c.down;
    } else {
        crashSpin = approach(crashSpin, 0, 3, dt);
    }
    return { roll: crashSide * (FALL_ROLL * c.down - bounce), spin: crashSpin };
}

export function updateSkierPosition() {
    // (raised a little where the drawn snow is higher than the real
    // surface, so the skis never disappear into it)
    skier.setPosition(player.x, player.y + lift(), player.z);
}

// Raised to the drawn snow, near it (high in the air it doesn't matter, and
// following the drawn ground far below made a flying skier shake)
function lift(): number {
    const near = player.airborne ? Math.max(0, 1 - player.heightAboveGround / 3) : 1;
    return near > 0 ? drawnLift(player.x, player.z) * near : 0;
}

function approach(value: number, target: number, rate: number, dt: number): number {
    return value + (target - value) * Math.min(1, rate * dt);
}

// Positions, rotates and animates the skier (called every frame)
export function updateSkierModel(
    dt: number,
    steering: number,
    braking: boolean,
    hockeyStopping: boolean
) {
    const wasFlipped = visualFlip, wasTurned = lastTurned, wasLeaning = player.carvingLean;
    carrySkis(player.onFoot);
    loseSkis(player.swept && player.onFoot);
    // (scrambling up something steep on foot: skis on the back, hands free)
    // (on a sled too)
    backSkis(player.skisOnBack || player.sledding || (player.onFoot && !player.climbing && player.scramble > 0.15));
    if (carried) carriedPlacement(carried);
    const crash = crashPose();
    const fallen = updateCrash(dt);
    const onSnow = !player.airborne && !player.riding;

    // ---------- WHOLE BODY ----------
    // Flips turn the body around its middle (not around the feet).
    // After landing, any small leftover angle settles out smoothly.
    // The wingsuit: lying forward, roughly level along the flight (a
    // little nose-up against the air), banked into turns round the
    // direction of flight
    const suitTarget = player.wingsuit
        ? Math.max(40, Math.min(110, 72 + 0.6 * pathAngle(player) + 10 * player.suitPitch))
        : 0;
    suitTilt = approach(suitTilt, suitTarget, player.wingsuit ? 3 : 5, dt);
    suitBankShown = approach(suitBankShown, player.wingsuit ? -player.suitBank : 0, 5, dt);
    suitSpread = approach(suitSpread, player.wingsuit ? player.suitOpen : 0, 6, dt);
    // (ski jumpers have no poles either)
    // (nor do patrollers towing an akja: their poles go in it)
    if (suitPoles !== (player.wingsuit || player.skiJumper || player.akja)) {
        suitPoles = player.wingsuit || player.skiJumper || player.akja;
        showPoles(!suitPoles);
    }
    if (player.airborne) {
        visualFlip = player.flipRotation + suitTilt;
    } else {
        visualFlip = ((visualFlip % 360) + 540) % 360 - 180;
        visualFlip = approach(visualFlip, 0, 15, dt);
    }
    flipRotation.setFromEulerAngles(visualFlip, 0, 0);
    bankRotation.setFromEulerAngles(0, 0, suitBankShown);
    tiltRotation.mul2(bankRotation, flipRotation);
    yawRotation.setFromEulerAngles(0, player.heading + player.landedRotation + player.airRotation, 0);
    tiltRotation.transformVector(BODY_MIDDLE, flipOffset);
    flipOffset.sub2(BODY_MIDDLE, flipOffset);
    yawRotation.transformVector(flipOffset, flipOffset);

    const powder = onSnow && player.onRock < 0.5 ? offPisteAmount(player.x, player.z) : 0;
    powderFloat = approach(powderFloat, 1 - Math.exp(-player.speed / 6), 2, dt);
    // (touring, the wide skins keep the skis on top of the snow, the tips
    // well clear of its little bumps: you can see where you put them)
    const sinkTarget = player.skinning ? -0.035 : powder * powderDepth() * (SINK_FLOATING + (SINK_STANDING - SINK_FLOATING) * (1 - powderFloat)
        + SINK_TURNING * Math.abs(steering) * powderFloat);
    powderSink = approach(powderSink, sinkTarget, sinkTarget > powderSink ? 3 : 5, dt);

    skier.setPosition(player.x + flipOffset.x, player.y + lift() + flipOffset.y - powderSink, player.z + flipOffset.z);

    // Lean into turns (smoothed so it doesn't snap): as far as the turn
    // pulls you sideways, like a real skier balancing against it (a hard
    // carve at speed puts the hip near the snow). Skidding to a stop you
    // lean less: the skis slide instead of holding you.
    const leanSpeedFactor = Math.min(player.speed / 14, 1.5);
    const forceLean = Math.atan2(player.turnForce, 9.81) * 180 / Math.PI * 0.85;
    const targetLean = player.sliding >= 0 ? 0
        : braking ? -steering * 22 * leanSpeedFactor
        : -Math.max(-48, Math.min(48, forceLean * (1 - 0.5 * player.skid)));

    // Boardslides: the body turns sideways on the rail
    slideStance = approach(slideStance, player.sliding >= 0 ? player.slideStance : 0, 12, dt);
    player.carvingLean += (targetLean - player.carvingLean) * Math.min(1, dt * 5);

    // Riding switch (backwards, after a 180 or 540): the body faces the
    // other way from where it's going. The slope and the lean must be
    // worked out the way the SKIS point, or the tips (uphill) dig into the
    // snow and the body leans out of the turn
    const facingHeading = player.heading + player.landedRotation;
    const lean = Math.cos(player.landedRotation * Math.PI / 180) < 0 ? -player.carvingLean : player.carvingLean;

    // Follow the slope of the snow (front of the skis lower going downhill)
    const headingRadians = facingHeading * Math.PI / 180;
    const slope = slopeAlong(player.x, player.z, Math.sin(headingRadians), Math.cos(headingRadians));
    let targetPitch = player.riding ? 0 : onSnow ? -Math.atan(slope) * 180 / Math.PI : slopePitch * 0.98;
    // (off a jump: the skis come round to lie along the snow you'll land on,
    // whichever way you're facing in a spin)
    const jumping = player.airborne && !player.gliding && !player.wingsuit && !player.skiJumper;
    if (jumping) {
        const a = headingRadians + player.airRotation * Math.PI / 180;
        targetPitch = Math.max(-35, Math.min(35, -Math.atan(slopeAlong(player.x, player.z, Math.sin(a), Math.cos(a))) * 180 / Math.PI));
    }
    slopePitch += (targetPitch - slopePitch) * Math.min(1, dt * (onSnow || player.riding ? 12 : jumping ? 3.5 : 2));

    // (under the wing the body swings out with the bank)
    flyRoll = approach(flyRoll, player.gliding ? -player.glideBank * 0.9 : 0, 4, dt);
    const roll = onSnow ? lean * (1 - crash) + fallen.roll + crashSide * tumbleRoll : flyRoll;

    yawRotation.setFromEulerAngles(0, player.heading + player.landedRotation + player.airRotation + slideStance + fallen.spin, 0);
    pitchRotation.setFromEulerAngles(slopePitch, 0, 0);
    rollRotation.setFromEulerAngles(0, 0, roll);
    rotation.mul2(yawRotation, tiltRotation).mul(pitchRotation).mul(rollRotation);
    skier.setRotation(rotation);

    // Fallen: the body tips over around the hips (not the feet), so the
    // hip comes down onto the snow and the body lies ON the slope, the
    // skis swinging out to the other side
    if (crash > 0) {
        rotation.transformVector(HIP_LOCAL, hipTurned);
        const h = player.heading * Math.PI / 180;
        // (the snow rises or falls under the upper body, lying to that side)
        const sideX = -crashSide * Math.cos(h), sideZ = crashSide * Math.sin(h);
        const rise = Math.max(0, slopeAlong(player.x, player.z, sideX, sideZ)) * 0.75;
        const p = skier.getPosition();
        skier.setPosition(
            p.x - hipTurned.x * crash,
            p.y + (HIP_LOCAL.y - hipTurned.y + (HIP_RESTING - HIP_LOCAL.y) + rise) * crash + 0.35 * Math.abs(Math.sin(tumbleRoll * Math.PI / 180)),
            p.z - hipTurned.z * crash);
    }

    // ---------- POSE ----------
    approachPose(chooseTargetPose(steering, braking, hockeyStopping, dt), dt);

    // Hockey stop: legs swing sideways, upper body keeps facing downhill
    const targetTwist = hockeyStopping ? steering * 55 : 0;
    hockeyTwist += (targetTwist - hockeyTwist) * Math.min(1, dt * 10);

    // The legs' own tilt. When they swing sideways (hockey stop) the skis
    // must lie on the snow in THEIR direction, not the direction of
    // travel, or one end digs in. So: turn the skis flat, then tilt them
    // to the slope along the skis, then tip them onto their edges around
    // their own length.
    const skiRadians = (facingHeading + hockeyTwist) * Math.PI / 180;
    const skiSlope = slopeAlong(player.x, player.z, Math.sin(skiRadians), Math.cos(skiRadians));
    // (floating in powder the tips plane up out of the snow)
    const tipsUp = player.skinning ? 2 : 6 * powder * powderFloat;
    const targetSkiPitch = player.riding ? 0 : onSnow ? -Math.atan(skiSlope) * 180 / Math.PI - tipsUp : skiPitch * 0.98;
    skiPitch += (targetSkiPitch - skiPitch) * Math.min(1, dt * (onSnow || player.riding ? 12 : 2));

    // Angulation: skis tip further onto their edges than the upper body
    const legRoll = onSnow ? lean * 0.35 : 0;
    const edgeAngle = roll + legRoll;
    legTwist.setFromEulerAngles(0, hockeyTwist, 0);
    legPitch.setFromEulerAngles(skiPitch, 0, 0);
    legEdge.setFromEulerAngles(0, 0, edgeAngle);
    // (the whole body is already pitched and rolled: undo that first)
    legRotation.mul2(pitchRotation, rollRotation).invert();
    legRotation.mul(legTwist).mul(legPitch).mul(legEdge);
    lowerBody.setLocalRotation(legRotation);

    // Absorbing bumps: when the ground pushes up, the legs bend a little
    // (ignore missing numbers, e.g. on the very first frame)
    const groundSpeed = Number.isFinite(player.groundVerticalSpeed) ? player.groundVerticalSpeed : 0;
    const groundAcceleration = dt > 0 ? (groundSpeed - lastGroundSpeed) / dt : 0;
    lastGroundSpeed = groundSpeed;
    let dropTarget = onSnow ? Math.max(-0.03, Math.min(0.07, groundAcceleration * 0.006)) : 0;
    // On moguls the legs do the work: the hips glide along a smoother
    // line than the snow, so the knees bend over each crest and stretch
    // into each trough
    const moguls = onSnow ? mogulAt(player.x, player.z) : 0;
    hipLine = Number.isFinite(hipLine) && Math.abs(player.y - hipLine) < 2 ? approach(hipLine, player.y, 5, dt) : player.y;
    if (moguls > 0) dropTarget += (Math.max(-0.14, Math.min(0.34, player.y - hipLine)) - dropTarget) * Math.min(1, moguls * 1.5);
    bodyDrop = approach(bodyDrop, dropTarget, moguls > 0 ? 18 : 8, dt);
    if (!Number.isFinite(bodyDrop)) bodyDrop = 0;

    // ---------- LEGS ----------
    // 1. Where the hips would be with both feet flat (from the pose angles)
    const ankleAngle = current.ankle * Math.PI / 180;
    const thighAngle = current.thighBack * Math.PI / 180;
    const kneeY = ANKLE_HEIGHT + SHIN_LENGTH * Math.cos(ankleAngle);
    const kneeZ = SHIN_LENGTH * Math.sin(ankleAngle);
    let hipY = kneeY + THIGH_LENGTH * Math.cos(thighAngle) - bodyDrop;
    let hipZ = kneeZ - THIGH_LENGTH * Math.sin(thighAngle);

    // 2. Leaning tips the body; move each foot up or down so both skis
    //    stay on the snow (the inside foot comes up, the outside goes down)
    const edgeRoll = onSnow ? (lean + legRoll) * (1 - crash) : 0;
    const edgeTan = Math.tan(Math.max(-MOST_ROLL, Math.min(MOST_ROLL, edgeRoll)) * Math.PI / 180);
    const footLift = legs.map(leg => -leg.side * FOOT_SPACING * edgeTan);

    // Each ski lies on the snow under it: across a slope the uphill leg
    // bends and the downhill one stretches (otherwise that ski would dip
    // into the snow, and the other hang above it)
    const skiing = onSnow && crash === 0 && !player.onFoot && !player.sledding && !player.fishing && player.sliding < 0;
    const legsYaw = (facingHeading + hockeyTwist) * Math.PI / 180, legsX = Math.sin(legsYaw), legsZ = Math.cos(legsYaw);
    const under = player.y + lift(), nose = Math.tan(slopePitch * Math.PI / 180);
    const apart = FOOT_SPACING * Math.hypot(1, edgeTan);        // (leaning, the skis stand further apart)
    legs.forEach((leg, i) => {
        let rest = 0;
        if (skiing) {
            rest = -Infinity;
            for (const along of SKI_RESTS) {
                const x = player.x + legsZ * leg.side * apart + legsX * along;
                const z = player.z - legsX * leg.side * apart + legsZ * along;
                rest = Math.max(rest, surfaceHeight(x, z) + drawnLift(x, z) - (under - nose * along));
            }
            rest = Math.max(-0.12, Math.min(0.16, rest));
        }
        skiRest[i] = approach(skiRest[i], rest, 20, dt);
        footLift[i] += skiRest[i] * Math.hypot(1, edgeTan);
    });

    // Walking: each foot steps forward in turn and lifts while it swings
    walkAmount = approach(walkAmount, (player.onFoot || player.skinning) && !player.riding ? Math.min(1, player.speed / 0.6) : 0, 6, dt);
    // (on skins the skis slide forward on the snow, a long step each,
    // instead of lifting)
    const skins = player.skinning;
    // Jogging is not fast walking: longer strides that land under the
    // body and push off behind, the heel kicking up behind early in the
    // swing, and a bounce (a moment with both feet off the snow), so the
    // body is lowest as each foot lands and highest in between
    const jog = jogAmount();
    const climbK = player.climbing || player.onFoot ? player.scramble : 0;      // (high, short steps up the rock)
    const stepLength = (skins ? Math.min(0.42, 0.2 + player.speed * 0.1) : Math.min(0.34 + 0.03 * jog, 0.12 + player.speed * 0.09)) * walkAmount * (1 - 0.4 * climbK);
    const phase = player.walkCycle * Math.PI * 2;
    const footZ = legs.map(leg => stepLength * Math.sin(phase + (leg.side > 0 ? 0 : Math.PI)) - 0.04 * jog * walkAmount);
    legs.forEach((leg, i) => {
        const swing = phase + (leg.side > 0 ? 0 : Math.PI) + 0.7 * jog;
        footLift[i] += Math.max(0, Math.cos(swing)) * (skins ? 0.012 : 0.09 + 0.13 * jog + 0.16 * climbK) * walkAmount;
        if (player.gearChange) footLift[i] += gearFootLift(leg.side);
    });
    hipY -= jog * walkAmount * 0.03 * (1 - Math.cos(2 * phase)) / 2;     // (lowest as a foot lands in front)

    // On a sled: sitting on the seat, legs out in front, the heels on
    // the runners' fronts; steering, the inside heel drags in the snow
    sledSteer = approach(sledSteer, player.sledding ? steering : 0, 6, dt);
    // Ice fishing: drilling, stood close to the hole, one foot a little in
    // front; then sitting down on the bucket
    fishStand = approach(fishStand, player.fishing === 'drill' ? 1 : 0, 5, dt);
    fishSit = approach(fishSit, player.fishing === 'sit' ? 1 : 0, player.fishing ? 4 : 12, dt);
    if (fishStand > 0.01) {
        hipZ += DRILL_STEP * fishStand;
        legs.forEach((leg, i) => { footZ[i] += (DRILL_STEP + 0.09 * leg.side) * fishStand; });
    }
    if (fishSit > 0.01) {
        hipY += (FISH_HIP_Y - bodyDrop - hipY) * fishSit;
        hipZ += (FISH_HIP_Z - hipZ) * fishSit;
        legs.forEach((_, i) => { footZ[i] += (FISH_FOOT_Z - footZ[i]) * fishSit; footLift[i] *= 1 - fishSit; });
    }
    if (player.sledding) {
        hipY = SLED_HIP_Y - bodyDrop;
        hipZ = 0;
        legs.forEach((leg, i) => {
            const inside = sledSteer * leg.side > 0 ? Math.abs(sledSteer) : 0;
            footZ[i] = SLED_FOOT_Z - 0.24 * inside;
            footLift[i] = SLED_FOOT_Y - 0.09 * inside;
        });
    }
    walkTwist = 7 * jog * walkAmount * Math.sin(phase);

    // 3. If a leg can't reach the hips, the body sinks lower
    footLift.forEach((lift, i) => {
        const ankleY = lift + ANKLE_HEIGHT;
        const reachZ = hipZ - footZ[i];
        const maxHeight = ankleY + Math.sqrt(Math.max(0, LEG_REACH * LEG_REACH - reachZ * reachZ));
        hipY = Math.min(hipY, maxHeight);
    });

    // 4. Solve each leg's knee so the shin and thigh join the foot to the hips
    let highest = 0;                    // (how far the higher thigh is up towards the chest)
    legs.forEach((leg, i) => {
        const ankleY = footLift[i] + ANKLE_HEIGHT;
        const dy = hipY - ankleY;
        const dz = hipZ - footZ[i];          // (the hips, seen from this foot)
        const reach = Math.min(LEG_REACH, Math.hypot(dy, dz));
        const lineAngle = Math.atan2(dz, dy);
        const cosBend = (SHIN_LENGTH * SHIN_LENGTH + reach * reach - THIGH_LENGTH * THIGH_LENGTH) / (2 * SHIN_LENGTH * reach);
        const shinAngle = lineAngle + Math.acos(Math.max(-1, Math.min(1, cosBend)));

        const kneePosY = ankleY + SHIN_LENGTH * Math.cos(shinAngle);
        const kneePosZ = SHIN_LENGTH * Math.sin(shinAngle);
        const thighBack = Math.atan2(kneePosZ - dz, hipY - kneePosY);

        leg.foot.setLocalPosition(leg.side * (FOOT_SPACING + 0.16 * suitSpread), footLift[i], footZ[i]);
        leg.ankle.setLocalEulerAngles(shinAngle * 180 / Math.PI, 0, 0);
        leg.knee.setLocalPosition(0, kneePosY - footLift[i], kneePosZ);
        leg.knee.setLocalEulerAngles(-thighBack * 180 / Math.PI, 0, 0);
        highest = Math.max(highest, thighBack * 180 / Math.PI);
    });
    // (loading a jump the back never bends down into the thighs)
    const loaded = onSnow ? Math.min(1, player.jumpCharge * 2.5) : 0;
    const bend = current.spine + (Math.min(current.spine, Math.max(14, MOST_FOLDED - highest)) - current.spine) * loaded;

    // ---------- UPPER BODY ----------
    // In turns the shoulders keep facing a little down the hill. Only a
    // little, and only when moving properly: standing still or gliding
    // slowly across the slope (like just after getting off the lift) the
    // body stays square over the skis instead of looking bent sideways
    const twistSpeed = Math.min(1, Math.max(0, (player.speed - 4) / 8));
    const twistTarget = onSnow && crash === 0
        ? Math.max(-12, Math.min(12, -headingFromFallLine(player.heading, player.x, player.z) * 0.2)) * twistSpeed
        : 0;
    upperTwist = approach(upperTwist, twistTarget, 4, dt);

    upperBody.setLocalPosition(0, hipY, hipZ);
    // (drilling: the right shoulder turned in behind the crank)
    upperBody.setLocalEulerAngles(0, -hockeyTwist * 0.8 + upperTwist + walkTwist + 24 * fishStand + (player.shovel >= 0 ? player.shovelBody.twist : 0), onSnow ? -lean * 0.55 : 0);

    // Gentle breathing movement when standing still
    idleTime += dt;
    const idle = player.speed < 2 && onSnow ? Math.sin(idleTime * 1.7) * 1.5 : 0;
    pelvis.setLocalEulerAngles(bend * PELVIS_SHARE, 0, 0);
    spine.setLocalEulerAngles(bend * (1 - PELVIS_SHARE) + idle, 0, 0);

    // Sitting on the chair: the back of the long jacket bunches up on the
    // seat instead of hanging down through it
    const sitting = ((player.riding || player.onCarpet) && player.chairWait <= 0.35) || player.sledding;
    hemLift = approach(hemLift, sitting ? 0.19 : 0, 6, dt);
    jacketHem.setLocalPosition(0, hemLift, hemLift * 0.15);

    // Keep the head level and looking ahead, a little into the turn
    headTurn = approach(headTurn, onSnow ? steering * 10 - upperTwist * 0.4 : 0, 4, dt);
    // (lying forward in the wingsuit: the head lifts to look ahead)
    neck.setLocalEulerAngles(-bend * 0.85 - idle * 0.8 - suitTilt * 0.55, headTurn, 0);

    // ---------- ARMS AND POLES ----------
    grabAmount = approach(grabAmount, player.grabbing ? 1 : 0, 14, dt);

    for (const arm of arms) {
        let armForward = current.armForward;
        let poleAngle = current.poleAngle;
        let elbow = current.elbow;
        let armOut = current.armOut + bodyDrop * 120;   // arms out for balance over bumps
        let armSpread = 0;    // a raised arm swung out sideways (an arm pointing forward can't use armOut)

        // Grab: the right hand reaches down to the skis, the left arm out for style
        if (grabAmount > 0.01) {
            const reach = arm.side < 0;
            armForward += ((reach ? 18 : 40) - armForward) * grabAmount;
            armOut += ((reach ? -6 : 55) - armOut) * grabAmount;
            elbow += ((reach ? 8 : 20) - elbow) * grabAmount;
            poleAngle += ((reach ? 95 : 50) - poleAngle) * grabAmount;
        }

        // In a turn the inside hand leads: a little further forward and
        // up, the outside hand stays back and low
        if (onSnow && grabAmount < 0.5) {
            const inside = Math.max(-1, Math.min(1, -lean / 25 * arm.side));
            armForward += 7 * inside;
            armOut += 3 * inside;
        }

        // Pole plant on the inside arm
        if (poleplantTimer > 0 && arm.side === poleplantSide) {
            const plant = Math.sin(Math.PI * (1 - poleplantTimer / 0.4));
            armForward += 18 * plant;
            poleAngle += (-12 - poleAngle) * plant;
        }

        // Skis coming off or going on: hands down at the bindings, then
        // both hands on the skis held upright in front
        const hands = player.gearChange ? gearHands() : '';
        if (hands === 'reach') {
            armForward = 26; armOut = 6; elbow = 18; poleAngle = 30;
        } else if (hands === 'hold') {
            armForward = 38; armOut = 4 - arm.side * 6; elbow = 62; poleAngle = 0;
        } else if (hands === 'carry' && arm.side < 0) {
            armForward = 40; armOut = 2; elbow = 70; poleAngle = 0;
        } else if (hands === 'carry') {
            armForward = 8; elbow = 20;
        } else if (hands === 'ski') {
            // (back to the normal skiing arms)
        } else if (player.skinning && !player.riding) {
            // Skinning: the arms swing with the opposite foot, each pole
            // planted beside the boot and pushed back past the hip
            const swing = Math.sin(player.walkCycle * Math.PI * 2 + (arm.side > 0 ? Math.PI : 0));
            armForward = 14 + 24 * swing * walkAmount;
            elbow = 22 + 10 * walkAmount;
            armOut = 8;
            poleAngle = 18 - 14 * swing * walkAmount;
        } else if ((player.climbing || (player.onFoot && player.scramble > 0.15 && !player.indoors)) && !player.riding) {
            // Climbing (skis on the back, both hands free): on easy ground
            // the arms swing; on steep rock each hand reaches up to the
            // next hold in turn, with the opposite foot, and pulls down
            // past the chest; pressed against the rock: both hands flat
            // on it, up by the head
            const swing = Math.sin(player.walkCycle * Math.PI * 2 + (arm.side > 0 ? Math.PI : 0));
            const reach = 0.5 + 0.5 * swing;          // 1 = reaching up, 0 = pulling down
            const k = player.scramble;
            const walkF = 8 + 22 * swing * walkAmount, walkE = 22 + 10 * walkAmount;
            const rockF = 62 + 58 * reach * Math.max(0.35, walkAmount), rockE = 70 - 50 * reach * Math.max(0.35, walkAmount);
            armForward = walkF + (rockF - walkF) * k;
            elbow = walkE + (rockE - walkE) * k;
            armOut = 9 + 10 * k;
            poleAngle = 0;
            if (player.pressedToRock) { armForward = 105; elbow = 55; armOut = 22; }
        } else if (player.onFoot && !player.riding) {
        // On foot: the right hand holds the skis on the shoulder, the
        // left arm swings with the steps
            // (no skis to hold: put away indoors, or lying in the snow: both arms swing)
            if (arm.side < 0 && !inCabin && !scattered) {
                armForward = 40; armOut = 2; elbow = 70; poleAngle = 0;
            } else {
                const swing = Math.sin(player.walkCycle * Math.PI * 2 + (arm.side < 0 ? 0 : Math.PI));
                // (jogging: the elbow bends to ~90° and the arm pumps further)
                const jog = jogAmount();
                armForward = 8 + (22 + 20 * jog) * swing * walkAmount;
                elbow = 18 + 14 * walkAmount + 58 * jog;
            }
        }

        // Flying: each hand holds a brake toggle. Turning pulls the inside
        // one down, S pulls both, the speed bar lets them right up.
        if (player.gliding) {
            const pull = Math.max(player.glideBrake, Math.max(0, Math.min(1, arm.side * player.glideBank / 40)));
            // (hands wide, up by the lines just above the shoulders,
            // not together in front of the face)
            armForward = 85 + 15 * player.glideSpeedBar + (40 - 85) * pull;
            armOut = 20 - 8 * pull;
            armSpread = 42 - 18 * pull;
            elbow = 40 + 35 * pull;
            poleAngle = 0;
        }

        // Towing the akja: a hand on each handle, down by the hips and
        // a little behind, elbows nearly straight
        if (player.akja && !player.airborne) {
            armForward = -16 + bend * 0.6;
            armOut = 12;
            armSpread = 0;
            elbow = 10;
            poleAngle = 0;
        }

        // Negative pitch raises a hanging arm forwards
        arm.shoulder.setLocalEulerAngles(-armForward, arm.side * armSpread, arm.side * armOut);
        arm.elbow.setLocalEulerAngles(-elbow, 0, 0);

        // Point the pole so its tip ends up `poleAngle` behind vertical
        const poleTilt = poleAngle - bend + armForward + elbow;
        arm.pole.setLocalEulerAngles(poleTilt, 0, -arm.side * armOut * 0.6);
    }

    // Hands holding something: they go exactly where it is. (The right
    // one first: the left may be on something the right one holds.)
    for (const side of [-1, 1]) holdOn(arms.find(a => a.side === side)!, dt);

    // Falling, lying there, getting up again (falls.ts): instead of all this
    const h = player.heading * Math.PI / 180;
    rig ??= {
        skier, lowerBody, upperBody, pelvis, spine, neck, legs, arms, footSpacing: FOOT_SPACING,
        ankleHeight: ANKLE_HEIGHT, shin: SHIN_LENGTH, thigh: THIGH_LENGTH, shoulderHeight: SHOULDER_HEIGHT, neckHeight: NECK_HEIGHT,
        shoulderWidth: SHOULDER_WIDTH, spineUp: SPINE_ABOVE_PELVIS, upperArm: UPPER_ARM_LENGTH, foreArm: FOREARM_LENGTH
    };
    updateFall(dt, rig, {
        flip: wasFlipped, turned: wasTurned, lean: wasLeaning,
        uphillLeft: slopeAlong(player.x, player.z, Math.cos(h), -Math.sin(h)) > 0
    }, player.crashTimer > 0 ? crashState().up : 0, !scattered && !onBack && !player.onFoot);
    lastTurned = player.landedRotation + player.airRotation;
}

let rig: Rig | null = null;
let lastTurned = 0;             // how far round you were turned, last frame (degrees)

// ---------- HANDS ON THINGS ----------
// A hand on a drill's handle or a reel's crank has to be exactly there,
// however it turns: the shoulder and the elbow are worked out from where
// the hand must be, instead of from the pose's angles.

// Says where the thing is (called every frame, just before drawing):
// `point` the middle of the fist, `along` the way the grip runs through
// it (thumb end), `front` where the fingers point (filled in with the
// forearm's own direction; change it for a grip that needs another)
export type Grip = (point: pc.Vec3, along: pc.Vec3, front: pc.Vec3) => void;
interface Hold {
    grip: Grip | null;
    elbow: pc.Vec3;              // which way the elbow points, seen from the body (+x left, y up, +z ahead)
    amount: number;              // 0 = the pose's arm, 1 = holding on
    swap: number;                // 0..1: moving over from the last thing it held
    from: pc.Vec3;
    point: pc.Vec3;
}
const newHold = (): Hold => ({ grip: null, elbow: new pc.Vec3(), amount: 0, swap: 1, from: new pc.Vec3(), point: new pc.Vec3() });
const holds: Record<number, Hold> = { [-1]: newHold(), [1]: newHold() };

// Take hold of something with a hand (side +1 = left), or let go (null)
export function holdWith(side: number, grip: Grip | null, elbow: Vec3Tuple = [side, -1, -0.3]) {
    const hold = holds[side];
    if (grip && hold.grip) { hold.from.copy(hold.point); hold.swap = 0; }
    hold.grip = grip;
    if (grip) hold.elbow.set(...elbow);
}

const REACH_ARM = FOREARM_LENGTH + 0.04;        // from the elbow to the middle of the fist
const holdTo = new pc.Vec3(), holdAcross = new pc.Vec3(), holdSide = new pc.Vec3();
const holdAlong = new pc.Vec3(), holdFront = new pc.Vec3();
const holdPosed = new pc.Quat(), holdTurn = new pc.Quat();
const worldFrame = new pc.Mat4(), armFrame = new pc.Mat4();

// (a turn whose own x, y, z axes point these ways)
function frameOf(m: pc.Mat4, x: pc.Vec3, y: pc.Vec3, z: pc.Vec3) {
    m.set([x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, 0, 0, 0, 1]);
}
const armA = new pc.Vec3(), armP = new pc.Vec3(), armC = new pc.Vec3();

function holdOn(arm: (typeof arms)[number], dt: number) {
    const hold = holds[arm.side];
    hold.amount = Math.max(0, Math.min(1, hold.amount + (hold.grip ? 3.5 : -5) * dt));
    if (!hold.grip) return;         // (let go: the pose's arm again)
    hold.swap = Math.min(1, hold.swap + dt * 2);
    hold.grip(hold.point, holdAlong, holdFront.set(0, 0, 0));
    if (hold.swap < 1) hold.point.lerp(hold.from, hold.point, smoothStep(hold.swap));

    // the triangle: shoulder, elbow, fist
    holdTo.sub2(hold.point, arm.shoulder.getPosition());
    const far = Math.max(0.08, Math.min(UPPER_ARM_LENGTH + REACH_ARM - 0.003, holdTo.length()));
    holdTo.normalize();
    const inside = (UPPER_ARM_LENGTH ** 2 + REACH_ARM ** 2 - far * far) / (2 * UPPER_ARM_LENGTH * REACH_ARM);
    const bend = Math.PI - Math.acos(Math.max(-1, Math.min(1, inside)));
    // that triangle as the arm's own joints see it (bent forward at the elbow)...
    armA.set(0, -(UPPER_ARM_LENGTH + REACH_ARM * Math.cos(bend)), REACH_ARM * Math.sin(bend)).normalize();
    armP.set(0, -armA.z, armA.y);            // (square to it, on the elbow's side)
    if (armP.y * -UPPER_ARM_LENGTH < 0) armP.mulScalar(-1);
    armC.cross(armA, armP);
    frameOf(armFrame, armA, armP, armC);
    // ...and as it must be in the world, the elbow out the way asked
    skier.getWorldTransform().transformVector(hold.elbow, holdAcross);
    holdAcross.sub(holdSide.copy(holdTo).mulScalar(holdAcross.dot(holdTo))).normalize();
    holdSide.cross(holdTo, holdAcross);
    frameOf(worldFrame, holdTo, holdAcross, holdSide);
    worldFrame.mul(armFrame.transpose());
    const k = smoothStep(hold.amount);
    holdPosed.copy(arm.shoulder.getRotation());
    holdTurn.setFromMat4(worldFrame);
    arm.shoulder.setRotation(holdPosed.slerp(holdPosed, holdTurn, k));
    holdPosed.copy(arm.elbow.getLocalRotation());
    holdTurn.setFromEulerAngles(-bend * 180 / Math.PI, 0, 0);
    arm.elbow.setLocalRotation(holdPosed.slerp(holdPosed, holdTurn, k));

    // the fist closed round the grip
    if (holdFront.lengthSq() < 0.01) holdFront.sub2(arm.pole.getPosition(), arm.elbow.getPosition());
    holdAlong.normalize();
    holdFront.sub(holdSide.copy(holdAlong).mulScalar(holdFront.dot(holdAlong))).normalize();
    holdSide.cross(holdAlong, holdFront);
    frameOf(worldFrame, holdSide, holdAlong, holdFront);
    holdPosed.copy(arm.pole.getRotation());
    holdTurn.setFromMat4(worldFrame);
    arm.pole.setRotation(holdPosed.slerp(holdPosed, holdTurn, k));
}

// ---------- SKIS OFF (in a gondola or cable car cabin) ----------
// Nobody sits in a cabin with skis on: they go in the rack on the
// outside. This hides the skis, bindings and poles (the gloved fists stay).
const SKI_PARTS = ['Ski', 'Binding Plate', 'Binding', 'Heel Lever'];
const POLE_PARTS = ['Grip', 'Pole Strap', 'Shaft', 'Basket', 'Tip'];
let skiParts: pc.Entity[] | null = null;
let poleParts: pc.Entity[] | null = null;
let carried: pc.Entity | null = null;
let inCabin = false;           // skis in the cabin's rack
let polesFlying = false;       // poles away under the speed-flying wing
let walking = false;           // skis carried on the shoulder
let onBack = false;            // skis strapped on the back (the wingsuit)

// Shows each thing in exactly one place: skis on the feet, on the
// shoulder, or (in a cabin) nowhere
function showGear() {
    skiParts ??= skier.find(node => SKI_PARTS.includes(node.name)) as pc.Entity[];
    poleParts ??= skier.find(node => POLE_PARTS.includes(node.name)) as pc.Entity[];
    const skisOn = !inCabin && !walking && !onBack && !scattered && !planted;
    for (const part of skiParts) part.enabled = skisOn;
    for (const part of poleParts) part.enabled = skisOn && !polesFlying;
    if (carried) carried.enabled = (walking || onBack) && !inCabin && !scattered && !planted && !lost;
}

// Caught in an avalanche on foot: it tears the skis off your shoulder (the
// rescuers dig them out with you)
let lost = false;
function loseSkis(on: boolean) {
    if (on === lost) return;
    lost = on;
    showGear();
}

// Ice fishing (resort/iceFishing.ts): skis and poles off, stuck upright
// in the snow beside you (drawn there, not on you)
let planted = false;
export function plantGear(on: boolean) {
    if (on === planted) return;
    planted = on;
    showGear();
}

// The joint the right pole hangs from (its tip down its -y): the ice rod
// is held there instead
export function rodJoint(): pc.Entity {
    return arms.find(a => a.side < 0)!.pole;
}

// A yard sale (yardSale.ts): skis and poles torn off, lying on the slope
let scattered = false;
export function scatterGear(on: boolean) {
    if (on === scattered) return;
    scattered = on;
    showGear();
}

// ...and the body cartwheeling down the slope meanwhile (degrees)
let tumbleRoll = 0;
export function setTumble(degrees: number) {
    tumbleRoll = degrees;
}

export function stowSkis(off: boolean) {
    if (off === inCabin) return;
    inCabin = off;
    showGear();
}

// The wingsuit: skis and poles strapped on the back
export function backSkis(on: boolean) {
    if (on === onBack) return;
    onBack = on;
    carried ??= buildCarriedSkis();
    showGear();
}

// On foot (F): the skis and poles go up on the right shoulder
export function carrySkis(on: boolean) {
    if (on === walking) return;
    walking = on;
    carried ??= buildCarriedSkis();
    showGear();
}

// The pair of skis with the poles clipped to them, resting on the right
// shoulder: tips forward and down, tails up behind
function buildCarriedSkis(): pc.Entity {
    const holder = new pc.Entity('Carried Skis');
    holder.setLocalPosition(-SHOULDER_WIDTH - 0.03, SHOULDER_HEIGHT + 0.08, -0.05);
    holder.setLocalEulerAngles(24, 0, -8);
    spine.addChild(holder);
    shape(holder, 'Carried Ski Planks', carriedSkiMaterial, b => {
        for (const side of [-1, 1]) {
            b.addRoundedBox([side * 0.055, 0, 0], [0.095, 0.018, 1.62], 0.3);
            // the tips curl up (here: away from the shoulder)
            b.addRoundedBox([side * 0.055, 0.03, 0.84], [0.09, 0.016, 0.12], 0.4);
        }
    });
    shape(holder, 'Carried Bindings', detailMaterial, b => {
        for (const side of [-1, 1]) b.addRoundedBox([side * 0.055, 0.03, -0.05], [0.07, 0.05, 0.3], 0.3);
    }, { shadows: false });
    shape(holder, 'Carried Poles', poleMaterial, b => {
        for (const side of [-1, 1]) b.addBeam([side * 0.03, -0.03, 0.55], [side * 0.03, -0.03, -0.62], 0.008);
    });
    holder.enabled = false;
    holder.findByName('Carried Ski Planks')?.setLocalScale(Math.min(1.4, skiWaist / SKI_MODEL_WAIST), 1, skiLength / SKI_MODEL_LENGTH);
    return holder;
}

// ---------- EACH PAIR ITS OWN SIZE ----------
// Downhill skis are 2.15 m long and narrow, powder skis short and fat:
// the skis on your feet (and on your shoulder) take the pair's size
let skiLength = SKI_MODEL_LENGTH, skiWaist = SKI_MODEL_WAIST;
export function setSkiShape(length: number, waist: number) {
    skiLength = length;
    skiWaist = waist;
    // (looked up afresh: this can run before the skier is built)
    for (const part of skier.find(node => node.name === 'Ski') as pc.Entity[]) part.setLocalScale(waist / SKI_MODEL_WAIST, 1, length / SKI_MODEL_LENGTH);
    carried?.findByName('Carried Ski Planks')?.setLocalScale(Math.min(1.4, waist / SKI_MODEL_WAIST), 1, length / SKI_MODEL_LENGTH);
}

// Where a ski's track comes out from under it, in the world (side +1 or -1,
// as the legs): just inside its trailing end, where it last touches the snow
// (the very end curves up). `travel`: the way you're going (a unit vector).
// Swung round sideways (a hockey stop) the whole ski scrapes: its middle.
const TAIL_CONTACT = -0.72, TIP_CONTACT = 0.70;     // along the model ski (buildSki)
const skiEnd = new pc.Vec3();
let trackSkis: pc.Entity[] | null = null;
// (`share`: only this much of the way there from under the boot)
export function skiTrackStart(side: number, travelX: number, travelZ: number, out: pc.Vec3, share = 1): pc.Vec3 {
    trackSkis ??= legs.map(leg => skier.find(node => node.name === 'Ski' && node.isDescendantOf(leg.foot))[0] as pc.Entity);
    const world = trackSkis[legs.findIndex(leg => leg.side === side)].getWorldTransform();
    world.getZ(skiEnd);
    const length = Math.hypot(skiEnd.x, skiEnd.z) || 1;
    const along = (skiEnd.x * travelX + skiEnd.z * travelZ) / length;
    const sideways = Math.min(1, Math.sqrt(Math.max(0, 1 - along * along)) / 0.6);
    // (skiing backwards the tips trail)
    skiEnd.set(0, 0, (along < 0 ? TIP_CONTACT : TAIL_CONTACT) * (1 - sideways) * share);
    return world.transformPoint(skiEnd, out);
}

// ---------- SPEED FLYING ----------
// Speed riders fly without poles: hidden while the wing is out
export function showPoles(visible: boolean) {
    if (visible !== polesFlying) return;
    polesFlying = !visible;
    showGear();
}

// Where the wing's risers clip onto the harness (side +1 = left), in the world
const harnessLocal = new pc.Vec3();
export function harnessPoint(side: number, out: pc.Vec3): pc.Vec3 {
    harnessLocal.set(side * 0.2, 0.1, 0.02);
    return pelvis.getWorldTransform().transformPoint(harnessLocal, out);
}

// Where the eyes are (behind the goggles), in the world: the helmet cam (camera.ts)
const eyeLocal = new pc.Vec3(0, 0.14, 0.085);
export function eyePoint(out: pc.Vec3): pc.Vec3 {
    return neck.getWorldTransform().transformPoint(eyeLocal, out);
}

// How a trick has turned the whole body, for the helmet cam: the flip
// (degrees, + forwards), the middle it turns round and where your feet
// would be without it (in the world), and how far the skis point down
export const trickTurn = { flip: 0, middle: new pc.Vec3(), feet: new pc.Vec3(), skisDown: 0 };
export function readTrickTurn() {
    // (lying forward in the wingsuit is no trick)
    const tricking = suitTilt < 1;
    trickTurn.flip = tricking ? visualFlip : 0;
    trickTurn.feet.copy(skier.getPosition());
    if (tricking) trickTurn.feet.sub(flipOffset);
    trickTurn.middle.add2(trickTurn.feet, BODY_MIDDLE);
    trickTurn.skisDown = slopePitch;
    return trickTurn;
}

// ---------- THE HELMET CAM (camera.ts) ----------
// Seen from on top of your helmet, your own body would fill the view, and
// the boots would show empty from above: all of it is hidden then (made
// invisible, not switched off, so the joints still move and whatever hangs
// on them keeps its place). Only the skis and bindings stay: the tips show at the
// bottom of the view (a sled you're on stays too: it isn't part of you)
let bodyHidden: 'no' | 'all' | 'head' = 'no';
const hidden: pc.MeshInstance[] = [];
// (`headOnly`: you're looking down at yourself or off to the side, from your
// real eyes: only the head and helmet round them are hidden)
export function hideBody(hide: boolean, headOnly = false) {
    const how = !hide ? 'no' : headOnly ? 'head' : 'all';
    if (how === bodyHidden || !lowerBody) return;
    bodyHidden = how;
    for (const meshInstance of hidden) meshInstance.visible = true;
    hidden.length = 0;
    if (!hide) return;
    const parts = (headOnly ? neck : lowerBody).find(node => !!(node as pc.Entity).render && !SKI_PARTS.includes(node.name)) as pc.Entity[];
    if (!headOnly) for (const node of skier.children) if (node.name === 'Jacket' || node.name === 'Pants' || node.name === 'Clothing Details') parts.push(node as pc.Entity);
    for (const part of parts) for (const meshInstance of part.render!.meshInstances) {
        if (!meshInstance.visible) continue;
        meshInstance.visible = false;
        hidden.push(meshInstance);
    }
}

// The hip joint (the harness hangs on it)
export function pelvisJoint(): pc.Entity {
    return pelvis;
}

// Where a gloved fist is (the brake toggle sits in it), in the world
export function handPoint(side: number, out: pc.Vec3): pc.Vec3 {
    const arm = arms.find(a => a.side === side)!;
    return out.copy(arm.pole.getPosition());
}

// ---------- THE WINGSUIT'S FABRIC (wingsuit.ts) ----------
// Where the fabric wings are sewn on, in the world: 'wrist', 'shoulder',
// 'hip', 'knee' and 'ankle' (side +1 = left)
const pointLocal = new pc.Vec3();
export function bodyPoint(what: 'wrist' | 'shoulder' | 'hip' | 'knee' | 'ankle', side: number, out: pc.Vec3): pc.Vec3 {
    const arm = arms.find(a => a.side === side)!;
    const leg = legs.find(l => l.side === side)!;
    switch (what) {
        case 'wrist': return out.copy(arm.pole.getPosition());
        case 'shoulder':
            // (the armpit: a little below and inside the shoulder joint)
            pointLocal.set(-side * 0.03, -0.09, 0);
            return arm.shoulder.getWorldTransform().transformPoint(pointLocal, out);
        case 'hip':
            pointLocal.set(side * 0.12, -0.02, 0);
            return pelvis.getWorldTransform().transformPoint(pointLocal, out);
        case 'knee': return out.copy(leg.knee.getPosition());
        default:
            pointLocal.set(0, 0.05, 0);
            return leg.ankle.getWorldTransform().transformPoint(pointLocal, out);
    }
}

// The way the skier's back faces, in the world (the fabric billows that way)
export function backDirection(out: pc.Vec3): pc.Vec3 {
    return skier.getWorldTransform().transformVector(pc.Vec3.BACK, out).normalize();
}
