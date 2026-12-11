import * as pc from 'playcanvas';
import { app } from './engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from './meshBuilder';
import { liftMaterial, makeMaterial } from './materials';
import { player } from './player';
import { showHint } from './hud';
import { surfaceHeight } from './world/heightfield';
import { HAS_LIFT, LIFT_DIR, LIFT_SIDE, UP_SIDE, LIFT_HEADING, ROPE_SPEED, linePoint } from './world/liftLine';
import { loadingPoint, boardChair, pickChairFor, chairDistanceToLoad } from './chairlift';

// --------------------------------------------------
// LIFT ACCESS AREA (bottom station)
// How skiers get from the finish area onto a chair, like at a real
// resort:
//   1. orange safety netting forms a funnel from the piste
//   2. you glide through one of the access gates
//   3. a moving carpet (conveyor belt) carries you forward to the
//      loading line, and the next chair scoops you up
//
// Positions are worked out in the station's own directions:
//   along = towards the top of the lift (uphill)
//   out   = sideways, from the lift line towards the piste
// --------------------------------------------------

const CARPET_WIDTH = 1.7;
const CARPET_SPEED = 1.0;           // m/s, about walking pace (when no chair is due)
const CARPET_MAX_SPEED = 2.0;       // the carpet never runs faster than this
const CARPET_HEIGHT = 0.07;         // the belt sits a little above the snow
const NET_HEIGHT = 1.3;
const NET_POST_SPACING = 3;
const GATE_GAP = 1.6;               // how far the gates are from the carpet's middle

const POST: RGB = [40, 42, 46];
const STEEL: RGB = [150, 154, 158];
const YELLOW: RGB = [230, 180, 30];
const SIGN_BLUE: RGB = [24, 70, 150];
const GREEN_LIGHT: RGB = [60, 230, 90];

// The station's directions and the loading point in them
const origin = linePoint(0);
const outward = { x: LIFT_SIDE.x * UP_SIDE, z: LIFT_SIDE.z * UP_SIDE };

function toWorld(along: number, out: number): { x: number; z: number } {
    return {
        x: origin.x + LIFT_DIR.x * along + outward.x * out,
        z: origin.z + LIFT_DIR.z * along + outward.z * out
    };
}

function toStation(x: number, z: number): { along: number; out: number } {
    const dx = x - origin.x, dz = z - origin.z;
    return { along: dx * LIFT_DIR.x + dz * LIFT_DIR.z, out: dx * outward.x + dz * outward.z };
}

// Filled in by createLiftAccess (the loading point is known by then)
let loadAlong = 4, loadOut = 3;
let carpetStart = 0, carpetEnd = 4;
let gateOut = 5;

interface NetSegment { ax: number; az: number; bx: number; bz: number }
const nets: NetSegment[] = [];
let carpetMaterial: pc.StandardMaterial;
let beltOffset = 0;
let beltSpeed = CARPET_SPEED;
let carpetChair = -1;               // the chair this skier is timed to meet

// ---------- PAINTED TEXTURES ----------

function canvasTexture(canvas: HTMLCanvasElement, name: string, srgb: boolean): pc.Texture {
    const texture = new pc.Texture(app.graphicsDevice, {
        name,
        format: srgb ? pc.PIXELFORMAT_SRGBA8 : pc.PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_REPEAT,
        addressV: pc.ADDRESS_REPEAT,
        anisotropy: 8
    });
    texture.setSource(canvas);
    return texture;
}

// Orange diamond-mesh safety net with a solid band along the top
function createNetTexture(): pc.Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.strokeStyle = 'rgb(240, 100, 24)';
    ctx.lineWidth = 5;
    const cell = size / 4;
    for (let i = -4; i <= 8; i++) {
        ctx.beginPath(); ctx.moveTo(i * cell, 0); ctx.lineTo(i * cell + size, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(i * cell, size); ctx.lineTo(i * cell + size, 0); ctx.stroke();
    }
    // Top band and bottom rope
    ctx.fillStyle = 'rgb(240, 100, 24)';
    ctx.fillRect(0, 0, size, 14);
    ctx.fillRect(0, size - 6, size, 6);
    return canvasTexture(canvas, 'Safety Net', true);
}

// Ribbed black rubber for the conveyor belt
function createBeltTexture(): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgb(30, 31, 34)';
    ctx.fillRect(0, 0, 64, 64);
    for (let y = 0; y < 64; y += 8) {
        ctx.fillStyle = 'rgb(62, 64, 68)';
        ctx.fillRect(0, y, 64, 3);
    }
    return canvasTexture(canvas, 'Conveyor Belt', true);
}

// ---------- BUILDING ----------

function worldPoint(along: number, out: number, height: number): Vec3Tuple {
    const p = toWorld(along, out);
    return [p.x, surfaceHeight(p.x, p.z) + height, p.z];
}

// A run of netting from one point to another (station coordinates),
// following the ground, on posts every few metres
function addNet(net: MeshBuilder, posts: MeshBuilder, fromAlong: number, fromOut: number, toAlong: number, toOut: number) {
    const length = Math.hypot(toAlong - fromAlong, toOut - fromOut);
    const columns = Math.max(1, Math.ceil(length / 1.0));

    net.addSurface(1, columns, (row, column) => {
        const t = column / columns;
        return worldPoint(fromAlong + (toAlong - fromAlong) * t, fromOut + (toOut - fromOut) * t, row ? NET_HEIGHT : 0.05);
    }, {
        uv: (row, column) => [(column / columns) * length / 0.8, row ? 0 : 1]
    });

    const postCount = Math.max(1, Math.round(length / NET_POST_SPACING));
    for (let i = 0; i <= postCount; i++) {
        const t = i / postCount;
        const along = fromAlong + (toAlong - fromAlong) * t, out = fromOut + (toOut - fromOut) * t;
        posts.addBeam(worldPoint(along, out, -0.3), worldPoint(along, out, NET_HEIGHT + 0.1), 0.03, POST, 6);
    }

    const a = toWorld(fromAlong, fromOut), b = toWorld(toAlong, toOut);
    nets.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
}

// An access gate post: a grey pillar with a card reader and a green light
function addGatePost(b: MeshBuilder, along: number) {
    const base = toWorld(along, gateOut);
    const y = surfaceHeight(base.x, base.z);
    b.transform = new pc.Mat4().setTRS(new pc.Vec3(base.x, y, base.z), new pc.Quat().setFromEulerAngles(0, LIFT_HEADING, 0), pc.Vec3.ONE);
    // (in this space: +z = along the lift, x = sideways)
    b.addRoundedBox([0, 0.55, 0], [0.32, 1.1, 0.42], 0.15, STEEL);
    b.addRoundedBox([0, 1.12, 0], [0.36, 0.08, 0.46], 0.3, POST);
    b.addRoundedBox([0, 1.0, 0.0], [0.34, 0.16, 0.2], 0.2, POST);           // reader panel
    b.addEllipsoid([0, 1.19, 0.1], [0.05, 0.04, 0.05], { color: GREEN_LIGHT });
    b.transform = null;
}

function buildAccessArea() {
    const solid = new MeshBuilder();
    const net = new MeshBuilder();
    const belt = new MeshBuilder();

    // --- The moving carpet ---
    const half = CARPET_WIDTH / 2;
    belt.addSurface(Math.ceil(carpetEnd - carpetStart), 1, (row, column) => {
        const along = carpetStart + (carpetEnd - carpetStart) * (row / Math.ceil(carpetEnd - carpetStart));
        return worldPoint(along, loadOut + (column ? half : -half), CARPET_HEIGHT);
    }, {
        uv: (row, column) => [column, (row / Math.ceil(carpetEnd - carpetStart)) * (carpetEnd - carpetStart) / 0.5],
        facing: [0, 1, 0]
    });
    // Yellow-edged side frames and a ramp at the start
    for (const side of [-1, 1]) {
        const out = loadOut + side * (half + 0.08);
        solid.addTube([worldPoint(carpetStart - 0.3, out, 0.0), worldPoint(carpetStart, out, CARPET_HEIGHT + 0.02), worldPoint(carpetEnd, out, CARPET_HEIGHT + 0.02)], 0.07, 6, YELLOW);
    }
    solid.addSurface(1, 1, (row, column) => worldPoint(carpetStart - (row ? 0.0 : 0.45), loadOut + (column ? half : -half), row ? CARPET_HEIGHT : 0.0),
        { color: () => STEEL, facing: [0, 1, 0] });

    // --- Access gates between the funnel and the carpet ---
    const gateFrom = carpetStart, gateTo = carpetEnd - 0.4;
    const gatePosts = [gateFrom, (gateFrom + gateTo) / 2, gateTo];
    for (const along of gatePosts) addGatePost(solid, along);

    // A blue "LIFT" sign over the gates, on two tall posts
    const signOut = gateOut + 0.6;
    for (const along of [gateFrom - 0.4, gateTo + 0.4]) {
        solid.addBeam(worldPoint(along, signOut, -0.2), worldPoint(along, signOut, 3.0), 0.05, POST, 8);
    }
    const signA = worldPoint(gateFrom - 0.4, signOut, 2.45), signB = worldPoint(gateTo + 0.4, signOut, 2.45);
    const signDepth = 0.06, signHalfHeight = 0.38;
    solid.addSurface(1, 1, (row, column) => {
        const p = column ? signB : signA;
        return [p[0] + outward.x * signDepth, p[1] + (row ? signHalfHeight : -signHalfHeight), p[2] + outward.z * signDepth];
    }, { color: () => SIGN_BLUE, facing: [outward.x, 0, outward.z] });
    // White stripe so it reads as a sign
    solid.addBeam([signA[0] + outward.x * 0.08, signA[1] - 0.2, signA[2] + outward.z * 0.08],
        [signB[0] + outward.x * 0.08, signB[1] - 0.2, signB[2] + outward.z * 0.08], 0.03, [235, 238, 240], 6);

    // --- Safety netting ---
    // Behind the carpet (stops skiers sliding past the end of the lane)
    addNet(net, solid, gateFrom - 0.4, gateOut, gateFrom - 0.4, loadOut - half - 0.6);
    // The funnel: two nets opening out towards the piste
    const funnelAngle = 38 * Math.PI / 180;
    const upLength = 26, downLength = 18;
    addNet(net, solid, gateTo + 0.4, gateOut,
        gateTo + 0.4 + Math.sin(funnelAngle) * upLength, gateOut + Math.cos(funnelAngle) * upLength);
    addNet(net, solid, gateFrom - 0.4, gateOut,
        gateFrom - 0.4 - Math.sin(funnelAngle) * downLength, gateOut + Math.cos(funnelAngle) * downLength);

    // --- Turn everything into scene objects ---
    const add = (name: string, builder: MeshBuilder, material: pc.Material, shadows = true) => {
        const entity = new pc.Entity(name);
        entity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(builder.toMesh(app.graphicsDevice), material)],
            castShadows: shadows
        });
        app.root.addChild(entity);
    };

    const netMaterial = makeMaterial(new pc.Color(1, 1, 1), 15);
    const netTexture = createNetTexture();
    netMaterial.diffuseMap = netTexture;
    netMaterial.opacityMap = netTexture;
    netMaterial.opacityMapChannel = 'a';
    netMaterial.alphaTest = 0.4;
    netMaterial.alphaToCoverage = true;
    netMaterial.cull = pc.CULLFACE_NONE;
    netMaterial.twoSidedLighting = true;
    netMaterial.update();

    carpetMaterial = makeMaterial(new pc.Color(1, 1, 1), 35);
    carpetMaterial.diffuseMap = createBeltTexture();
    carpetMaterial.update();

    add('Lift Access', solid, liftMaterial);
    add('Lift Netting', net, netMaterial);
    add('Loading Carpet', belt, carpetMaterial, false);
}

export function createLiftAccess() {
    if (!HAS_LIFT) return;

    const load = toStation(loadingPoint.x, loadingPoint.z);
    loadAlong = load.along;
    loadOut = load.out;
    carpetStart = 0.4;                      // just past the bullwheel
    carpetEnd = loadAlong + 0.3;            // ends at the loading line
    gateOut = loadOut + GATE_GAP;

    buildAccessArea();
}

// Where the gates are (for testing)
export function liftGatePoint(extraOut = 0): { x: number; z: number } {
    return toWorld((carpetStart + carpetEnd) / 2, gateOut + extraOut);
}

// ---------- EVERY FRAME ----------

// Nets: skiers slide along them instead of going through
function slideAlongNets() {
    const headingRadians = player.heading * Math.PI / 180;
    let vx = Math.sin(headingRadians) * player.speed;
    let vz = Math.cos(headingRadians) * player.speed;
    let touched = false;

    for (const net of nets) {
        const dx = net.bx - net.ax, dz = net.bz - net.az;
        const length = Math.hypot(dx, dz);
        const t = Math.max(0, Math.min(1, ((player.x - net.ax) * dx + (player.z - net.az) * dz) / (length * length)));
        const cx = net.ax + dx * t, cz = net.az + dz * t;
        const distance = Math.hypot(player.x - cx, player.z - cz);
        if (distance > 0.45 || distance === 0) continue;

        // Push out of the net and cancel the speed going into it
        const nx = (player.x - cx) / distance, nz = (player.z - cz) / distance;
        player.x = cx + nx * 0.45;
        player.z = cz + nz * 0.45;
        const into = vx * nx + vz * nz;
        if (into < 0) {
            vx -= into * nx;
            vz -= into * nz;
            touched = true;
        }
    }

    if (touched) {
        player.speed = Math.hypot(vx, vz) * 0.92;
        if (player.speed > 0.1) player.heading = Math.max(-90, Math.min(90, Math.atan2(vx, vz) * 180 / Math.PI));
        player.y = surfaceHeight(player.x, player.z);
    }
}

function turnTowards(current: number, target: number, rate: number, dt: number): number {
    let difference = ((target - current + 540) % 360) - 180;
    const step = Math.min(Math.abs(difference), rate * dt);
    difference = Math.sign(difference) * step;
    return current + difference;
}

const beltScroll = new pc.Vec2();

export function updateLiftAccess(dt: number) {
    if (!HAS_LIFT) return;

    // The rubber belt keeps rolling towards the chairs (texture scroll)
    beltOffset = (beltOffset - beltSpeed * dt / 0.5) % 1;
    carpetMaterial.diffuseMapOffset = beltScroll.set(0, beltOffset);
    carpetMaterial.update();

    if (player.riding) return;

    if (player.onCarpet) {
        // The belt carries the skier forwards to the loading line,
        // centred on the carpet and facing up the lift
        // Timing, like a real loading carpet: the skier must reach the
        // loading line at the same moment as their chair, so the chair
        // never catches up and passes through them on the way
        const here = toStation(player.x, player.z);
        const remaining = Math.max(0, loadAlong - here.along);
        if (carpetChair < 0 || chairDistanceToLoad(carpetChair) < remaining) {
            carpetChair = pickChairFor(remaining, CARPET_MAX_SPEED);
        }
        const chairSeconds = carpetChair >= 0 ? chairDistanceToLoad(carpetChair) / ROPE_SPEED : Infinity;
        beltSpeed = Number.isFinite(chairSeconds) && chairSeconds > 0.02
            ? Math.min(CARPET_MAX_SPEED, remaining / chairSeconds)
            : CARPET_SPEED;
        player.chairWait = Number.isFinite(chairSeconds) ? chairSeconds : 9;

        const along = here.along + beltSpeed * dt;
        const out = here.out + (loadOut - here.out) * Math.min(1, dt * 3);
        const p = toWorld(along, out);
        player.x = p.x;
        player.z = p.z;
        player.y = surfaceHeight(p.x, p.z) + CARPET_HEIGHT;
        player.heading = turnTowards(player.heading, LIFT_HEADING, 120, dt);
        player.speed = 0;
        showHint('STAND STILL: THE CHAIR WILL PICK YOU UP');

        if (along >= loadAlong - 0.02 || chairSeconds <= 0.02) {
            boardChair(carpetChair);
            carpetChair = -1;
        }
        return;
    }

    if (player.airborne) return;
    slideAlongNets();

    // Gliding through the gates onto the carpet
    const here = toStation(player.x, player.z);
    const onCarpetArea = here.along > carpetStart - 0.2 && here.along < carpetEnd &&
        here.out > loadOut - CARPET_WIDTH / 2 - 0.2 && here.out < gateOut - 0.1;
    if (onCarpetArea && player.crashTimer <= 0) {
        player.onCarpet = true;
        carpetChair = -1;
        player.speed = 0;
        player.carvingLean = 0;
        return;
    }

    // Directions while approaching
    const gate = toWorld((carpetStart + carpetEnd) / 2, gateOut);
    const distance = Math.hypot(player.x - gate.x, player.z - gate.z);
    if (distance < 45 && here.out > gateOut) showHint('SKI THROUGH THE GATES ONTO THE MOVING CARPET');
}
