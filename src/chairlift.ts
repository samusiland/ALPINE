import * as pc from 'playcanvas';
import { app } from './engine';
import { MeshBuilder } from './meshBuilder';
import type { RGB, Vec3Tuple } from './meshBuilder';
import { liftMaterial, ropeMaterial } from './materials';
import { addObstacle } from './scenery';
import { player } from './player';
import { showTrick, showHint, setFade } from './hud';
import { snapCamera } from './camera';
import type { PlayerInput } from './input';
import { surfaceHeight, slopeAlong, pisteCenterX, RUN_START_Z, RUN_END_Z, LIFT_BOTTOM } from './world/heightfield';
import {
    GAUGE,
    HANGER_LENGTH,
    STATION_ROPE_HEIGHT,
    ROPE_SPEED,
    SHEAVE_LIFT,
    LIFT_HEADING,
    LIFT_LENGTH,
    UP_SIDE,
    LOOP_LENGTH,
    LOAD_POSITION,
    UNLOAD_POSITION,
    supports,
    ropePath,
    HAS_LIFT,
    linePoint,
    ropePointAt
} from './world/liftLine';
import type { RopePoint } from './world/liftLine';

// --------------------------------------------------
// CHAIRLIFT
//
// A four-seat chairlift from the finish area back up to the top:
//   - two stations, each with a big bullwheel the rope turns around,
//     a machine housing and an operator's hut
//   - steel towers with crossarms and rows of rope wheels ("sheaves")
//   - one steel rope loop, sagging between the towers
//   - a few hundred chairs going round the loop
//
// Ride it: ski to the bottom station and press E. Hold W to speed up
// the ride. At the top you are dropped off next to the snowpark.
// (The layout maths is in world/liftLine.ts.)
// --------------------------------------------------

const CHAIR_SPACING = 24;           // metres of rope between chairs
const FAST_FORWARD = 10;            // ride speed-up while holding W

// Skipping the ride: fade to black, jump to the top, fade back in
const FADE_OUT_SECONDS = 0.6;
const BLACK_SECONDS = 0.5;          // stay black while the skier stands up
const FADE_IN_SECONDS = 0.8;
let skipPhase: 'none' | 'out' | 'black' | 'in' = 'none';
let skipTimer = 0;
const BOARDING_DISTANCE = 8;        // how close to the loading point you must be
const ROPE_RADIUS = 0.045;

// Colours
const STEEL: RGB = [128, 134, 132];
const DARK: RGB = [46, 49, 54];
const RUBBER: RGB = [26, 26, 28];
const CONCRETE: RGB = [168, 166, 160];
const YELLOW: RGB = [226, 176, 36];
const RED: RGB = [176, 34, 28];
const SEAT: RGB = [40, 46, 58];
const WOOD: RGB = [140, 98, 64];
const GLASS: RGB = [54, 72, 92];
const ROOF: RGB = [60, 62, 66];

// The chairs hang on the outside of the rope, away from the towers
// (+x in the chair's own space is always the outside of the loop)
const OUTSIDE = -UP_SIDE;
const CHAIR_CENTRE = OUTSIDE * 0.35;
const SEAT_TOP = -HANGER_LENGTH + 0.045;

// Where the player's feet go when sitting on a chair (in the chair's space)
const RIDER_POSITION = new pc.Vec3(CHAIR_CENTRE + 0.275, SEAT_TOP + 0.09 - 0.614, -0.2 + 0.4);

// ---------- BUILDING HELPERS ----------

// Place the next shapes at a position, turned to a heading (degrees)
function placeAt(builder: MeshBuilder, x: number, y: number, z: number, heading: number, tilt = 0) {
    builder.transform = new pc.Mat4().setTRS(
        new pc.Vec3(x, y, z),
        new pc.Quat().setFromEulerAngles(tilt, heading, 0),
        pc.Vec3.ONE
    );
}

function addEntity(name: string, mesh: pc.Mesh, material: pc.Material, castShadows = true): pc.Entity {
    const entity = new pc.Entity(name);
    entity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(mesh, material)],
        castShadows
    });
    app.root.addChild(entity);
    return entity;
}

function solidColor(color: RGB) {
    return () => color;
}

// A ring of rope wheels under the rope
function addSheaves(b: MeshBuilder, x: number, ropeY: number, length: number, count: number, centreZ = 0) {
    b.addRoundedBox([x, ropeY - 0.3, centreZ], [0.12, 0.12, length], 0.3, DARK);
    for (let i = 0; i < count; i++) {
        const z = centreZ - length / 2 + 0.2 + (length - 0.4) * (i / Math.max(1, count - 1));
        b.addEllipsoid([x, ropeY - 0.17, z], [0.05, 0.17, 0.17], { sides: 12, stacks: 8, color: RUBBER });
    }
}

// ---------- TOWERS ----------

function buildTowers(b: MeshBuilder) {
    for (const support of supports) {
        if (!support.isTower) continue;

        const p = linePoint(support.distance);
        const top = support.ropeHeight - SHEAVE_LIFT;   // crossarm height above the snow
        const half = GAUGE / 2;

        placeAt(b, p.x, support.ground, p.z, LIFT_HEADING);

        // Concrete footing and a tapered steel column
        b.addRoundedBox([0, 0.1, 0], [1.9, 0.7, 1.9], 0.15, CONCRETE);
        b.addLoft([
            { y: -0.2, w: 0.5, d: 0.5 },
            { y: top * 0.5, w: 0.43, d: 0.43 },
            { y: top - 0.1, w: 0.36, d: 0.36 }
        ], { sides: 14, steps: 2, color: solidColor(STEEL) });

        // Crossarm between the two ropes, with a head plate on the column
        b.addRoundedBox([0, top - 0.35, 0], [0.95, 0.6, 0.7], 0.2, STEEL);
        b.addRoundedBox([0, top, 0], [GAUGE, 0.4, 0.45], 0.2, STEEL);

        // Rope wheels on each side
        addSheaves(b, half, top + SHEAVE_LIFT, 2.4, 4);
        addSheaves(b, -half, top + SHEAVE_LIFT, 2.4, 4);

        // Maintenance ladder up the column
        const ladderTop = top - 0.6;
        b.addBeam([-0.2, 1.0, 0.58], [-0.2, ladderTop, 0.46], 0.022, DARK, 6);
        b.addBeam([0.2, 1.0, 0.58], [0.2, ladderTop, 0.46], 0.022, DARK, 6);
        for (let y = 1.3; y < ladderTop; y += 0.4) {
            const z = 0.58 - 0.12 * ((y - 1) / Math.max(1, ladderTop - 1));
            b.addBeam([-0.2, y, z], [0.2, y, z], 0.014, DARK, 5);
        }

        // Skiers can crash into the towers
        addObstacle(p.x, p.z, 0.7, 'A LIFT TOWER');
    }

    b.transform = null;
}

// ---------- STATIONS ----------
// Built in the station's own space: the bullwheel at the origin,
// +z pointing out of the station along the line, +x = the hut side.

function buildStation(b: MeshBuilder, distance: number, heading: number, hutSide: number) {
    const centre = linePoint(distance);
    const ground = surfaceHeight(centre.x, centre.z);
    const ropeY = STATION_ROPE_HEIGHT;
    const radius = GAUGE / 2;

    placeAt(b, centre.x, ground, centre.z, heading);

    // Bullwheel on a central column
    b.addRoundedBox([0, 0.15, 0], [2.2, 0.5, 2.2], 0.2, CONCRETE);
    b.addLoft([
        { y: 0, w: 0.55, d: 0.55 },
        { y: ropeY - 0.25, w: 0.45, d: 0.45 }
    ], { sides: 14, steps: 1, color: solidColor(STEEL) });

    const rim: Vec3Tuple[] = [];
    for (let i = 0; i < 40; i++) {
        const angle = (i / 40) * Math.PI * 2;
        rim.push([Math.cos(angle) * radius, ropeY - 0.05, Math.sin(angle) * radius]);
    }
    b.addTube(rim, 0.1, 8, YELLOW, true);
    for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        b.addBeam([0, ropeY - 0.05, 0], [Math.cos(angle) * radius, ropeY - 0.05, Math.sin(angle) * radius], 0.06, STEEL, 6);
    }
    b.addEllipsoid([0, ropeY - 0.05, 0], [0.55, 0.25, 0.55], { color: DARK });

    // Machine housing over the bullwheel (red, with a dark roof)
    b.addBeam([0, ropeY, 0], [0, ropeY + 0.9, 0], 0.2, DARK);
    b.addRoundedBox([0, ropeY + 1.55, -0.4], [GAUGE + 1.4, 1.3, GAUGE + 2.2], 0.18, RED);
    b.addRoundedBox([0, ropeY + 2.27, -0.4], [GAUGE + 1.7, 0.16, GAUGE + 2.5], 0.3, ROOF);
    b.addRoundedBox([0, ropeY + 1.55, GAUGE / 2 + 0.72], [GAUGE + 1.0, 0.5, 0.06], 0.3, [235, 235, 230]);  // name board

    // Rope wheels at the end of the station keep the rope level for getting on/off
    const sheaveZ = 12;
    b.addRoundedBox([0, 0.15, sheaveZ], [1.2, 0.4, 1.2], 0.2, CONCRETE);
    b.addBeam([0, 0, sheaveZ], [0, ropeY - 0.5, sheaveZ], 0.18, STEEL);
    b.addRoundedBox([0, ropeY - 0.5, sheaveZ], [GAUGE - 0.2, 0.25, 0.35], 0.25, STEEL);
    addSheaves(b, radius, ropeY, 1.8, 3, sheaveZ);
    addSheaves(b, -radius, ropeY, 1.8, 3, sheaveZ);

    // Operator's hut beside the station
    const hutX = hutSide * 6.6;
    b.addRoundedBox([hutX, 1.3, 5], [2.6, 2.6, 3.2], 0.05, WOOD);
    b.addRoundedBox([hutX, 1.75, 5], [2.66, 0.75, 2.5], 0.1, GLASS);       // windows all round
    b.addRoundedBox([hutX - hutSide * 1.31, 1.0, 5.9], [0.06, 2.0, 0.9], 0.1, DARK);  // door
    b.addRoundedBox([hutX, 2.75, 5], [3.3, 0.3, 3.9], 0.2, ROOF);

    // Skiers can crash into the column and the hut
    const column = linePoint(distance);
    addObstacle(column.x, column.z, 0.8, 'THE LIFT STATION');
    const hut = new pc.Vec3();
    b.transform!.transformPoint(new pc.Vec3(hutX, 0, 5), hut);
    addObstacle(hut.x, hut.z, 1.9, 'THE LIFT HUT');
    const sheavePost = new pc.Vec3();
    b.transform!.transformPoint(new pc.Vec3(0, 0, sheaveZ), sheavePost);
    addObstacle(sheavePost.x, sheavePost.z, 0.5, 'THE LIFT STATION');

    b.transform = null;
}

// ---------- CHAIRS ----------
// Built around the rope grip: +z = direction of travel, +x = outside.

function buildChair(b: MeshBuilder) {
    const cx = CHAIR_CENTRE;
    const width = 2.2;

    // Grip on the rope and the hanger arm
    b.addRoundedBox([0, 0.06, 0], [0.16, 0.22, 0.55], 0.3, DARK);
    b.addTube([[0, 0, 0], [cx, -0.3, 0], [cx, -1.45, 0], [cx, -1.75, -0.42]], 0.045, 8, STEEL);

    // Frame: a bar across the back and one down each side
    b.addBeam([cx - width / 2, -1.75, -0.42], [cx + width / 2, -1.75, -0.42], 0.035, STEEL);
    for (const end of [-1, 1]) {
        const x = cx + end * width / 2;
        b.addTube([[x, -1.75, -0.42], [x, -2.42, -0.36], [x, -2.42, 0.3]], 0.03, 6, STEEL);
        // Safety bar (raised) and armrest
        b.addBeam([x, -1.75, -0.42], [x, -1.25, -0.02], 0.028, STEEL, 6);
        b.addBeam([x, -2.1, -0.36], [x, -2.1, 0.22], 0.03, DARK, 6);
    }
    b.addBeam([cx - width / 2, -1.25, -0.02], [cx + width / 2, -1.25, -0.02], 0.028, STEEL, 6);

    // Padded seat
    b.addRoundedBox([cx, -HANGER_LENGTH, -0.02], [width - 0.04, 0.09, 0.56], 0.35, SEAT);

    // Padded backrest, tilted back, with a red shell behind it
    b.transform = new pc.Mat4().setTRS(new pc.Vec3(cx, -2.06, -0.39), new pc.Quat().setFromEulerAngles(-12, 0, 0), pc.Vec3.ONE);
    b.addRoundedBox([0, 0, 0], [width - 0.04, 0.6, 0.07], 0.35, SEAT);
    b.addRoundedBox([0, 0.02, -0.05], [width, 0.66, 0.03], 0.3, RED);
    b.transform = null;
}

// ---------- STATE ----------

let chairInstances: Float32Array;
let chairBuffer: pc.VertexBuffer;
let chairCount = 0;
let ropeTravel = 0;                 // how far the rope has moved since the start (metres)

let riderChair = -1;                // which chair the player sits on (-1 = none)
let waitingForChair = false;        // standing at the loading line, chair on its way
let rideDistance = 0;               // metres ridden since the chair picked the player up
let boardWasPressed = false;
let finishShown = false;
export const loadingPoint = new pc.Vec3(); // where to stand to get on

// Where chair number `i` is on the rope loop right now
function chairOnLoop(i: number): number {
    return ((i * CHAIR_SPACING + ropeTravel) % LOOP_LENGTH + LOOP_LENGTH) % LOOP_LENGTH;
}

// Signed distance a chair still has to travel to reach the loading line
// (negative = still coming, positive = already past it)
function pastLoadingLine(i: number): number {
    const d = chairOnLoop(i) - LOAD_POSITION;
    return ((d + LOOP_LENGTH * 1.5) % LOOP_LENGTH) - LOOP_LENGTH / 2;
}

// Metres chair `i` still has to travel to reach the loading line
// (negative once it has gone past)
export function chairDistanceToLoad(i: number): number {
    return -pastLoadingLine(i);
}

// The moving carpet uses this to time a skier's arrival: the first
// chair that is still BEHIND the skier (so it won't pass through them)
// and that the carpet can match without going faster than `maxSpeed`.
export function pickChairFor(skierDistance: number, maxSpeed: number): number {
    let best = -1, bestDistance = Infinity;
    for (let i = 0; i < chairCount; i++) {
        const distance = chairDistanceToLoad(i);
        const seconds = distance / ROPE_SPEED;
        if (distance > skierDistance + 0.5 && skierDistance / seconds <= maxSpeed && distance < bestDistance) {
            best = i;
            bestDistance = distance;
        }
    }
    return best;
}

// Get on: wait at the loading line for the chair to arrive (`chair`
// if the carpet already chose one, otherwise the next one coming).
// The player rides one of the real chairs on the rope, so all chairs
// always move together (also when the ride is sped up).
export function boardChair(chair = -1) {
    player.riding = true;
    player.onCarpet = false;
    player.speed = 0;
    player.carvingLean = 0;
    player.airRotation = 0;
    player.landedRotation = 0;

    // The next chair to come round. A chair that is only just past the
    // line (less than 1.5 m) still counts: it scoops the skier up.
    let best = chair, bestGap = Infinity;
    if (best < 0 || chairDistanceToLoad(best) < -1.5) {
        best = -1;
        for (let i = 0; i < chairCount; i++) {
            const gap = chairDistanceToLoad(i);
            if (gap >= -1.5 && gap < bestGap) { best = i; bestGap = gap; }
        }
    }
    riderChair = best;
    waitingForChair = true;
    rideDistance = 0;
}

// ---------- CREATE ----------

export function createChairlift() {
    if (!HAS_LIFT) return;

    // Towers and both stations: one mesh, one draw call
    const structures = new MeshBuilder();
    buildTowers(structures);
    buildStation(structures, 0, LIFT_HEADING, UP_SIDE);
    buildStation(structures, LIFT_LENGTH, LIFT_HEADING + 180, -UP_SIDE);
    addEntity('Chairlift Towers and Stations', structures.toMesh(app.graphicsDevice), liftMaterial);

    // The rope loop
    const rope = new MeshBuilder();
    rope.addTube(ropePath, ROPE_RADIUS, 6, undefined, true);
    const ropeEntity = addEntity('Chairlift Rope', rope.toMesh(app.graphicsDevice), ropeMaterial, false);
    ropeEntity.render!.meshInstances[0].cull = false;

    // Chairs: one mesh, drawn many times ("instancing")
    const chairBuilder = new MeshBuilder();
    buildChair(chairBuilder);
    const chairMesh = chairBuilder.toMesh(app.graphicsDevice);

    chairCount = Math.floor(LOOP_LENGTH / CHAIR_SPACING);
    chairInstances = new Float32Array(chairCount * 16);
    chairBuffer = new pc.VertexBuffer(
        app.graphicsDevice,
        pc.VertexFormat.getDefaultInstancingFormat(app.graphicsDevice),
        chairCount,
        { usage: pc.BUFFER_DYNAMIC, data: chairInstances }
    );

    const chairInstance = new pc.MeshInstance(chairMesh, liftMaterial);
    chairInstance.setInstancing(chairBuffer, true);
    chairInstance.cull = false;

    const chairs = new pc.Entity('Chairlift Chairs');
    chairs.addComponent('render', { meshInstances: [chairInstance], castShadows: true });
    app.root.addChild(chairs);

    // Where to stand to get on: under the seat at the loading point
    const rope0: RopePoint = { x: 0, y: 0, z: 0, heading: 0 };
    ropePointAt(LOAD_POSITION, rope0);
    chairTransform(rope0, chairMatrix);
    chairMatrix.transformPoint(RIDER_POSITION, loadingPoint);
}

// ---------- EVERY FRAME ----------

const ropePoint: RopePoint = { x: 0, y: 0, z: 0, heading: 0 };
const chairMatrix = new pc.Mat4();
const chairRotation = new pc.Quat();
const chairPosition = new pc.Vec3();
const riderPosition = new pc.Vec3();

function chairTransform(point: RopePoint, out: pc.Mat4): pc.Mat4 {
    chairPosition.set(point.x, point.y, point.z);
    chairRotation.setFromEulerAngles(0, point.heading, 0);
    return out.setTRS(chairPosition, chairRotation, pc.Vec3.ONE);
}

// Looking down the run, which side of the finish the lift is on
const liftSide = LIFT_BOTTOM && LIFT_BOTTOM.x > pisteCenterX(RUN_END_Z) ? 'LEFT' : 'RIGHT';

export function updateChairlift(dt: number, input: PlayerInput) {
    if (!HAS_LIFT) return;
    updateSkipFade(dt);

    // ---- Move the whole rope (all chairs together) ----
    // Holding W while sitting on a chair speeds up the entire lift
    const ropeSpeed = ROPE_SPEED * (player.riding && !waitingForChair && input.accelerate ? FAST_FORWARD : 1);
    const step = ropeSpeed * dt;
    ropeTravel += step;
    for (let i = 0; i < chairCount; i++) {
        ropePointAt(chairOnLoop(i), ropePoint);
        chairInstances.set(chairTransform(ropePoint, chairMatrix).data, i * 16);
    }
    chairBuffer.setData(chairInstances);

    // ---- Getting on ----
    const boardPressed = input.board && !boardWasPressed;
    boardWasPressed = input.board;

    if (!player.riding) {
        const distance = Math.hypot(player.x - loadingPoint.x, player.z - loadingPoint.z);
        const canBoard = distance < BOARDING_DISTANCE && !player.airborne && !player.onFoot && player.crashTimer <= 0 && player.speed < 8;

        if (canBoard && boardPressed) boardChair();

        // Messages in the finish area
        if (player.z > RUN_END_Z && !finishShown) {
            finishShown = true;
            showTrick('FINISH! TAKE THE CHAIRLIFT BACK UP', 3.5);
        }
        if (player.z < RUN_END_Z - 200) finishShown = false;

        if (canBoard) showHint('PRESS E TO RIDE THE CHAIRLIFT');
        else if (player.z > RUN_END_Z - 60) showHint(`CHAIRLIFT: ${liftSide} OF THE FINISH AREA`);
        else showHint('');

        if (!player.riding) return;
    }

    // ---- Waiting at the loading line for the chair ----
    if (riderChair < 0) { player.riding = false; return; }
    if (waitingForChair) {
        player.speed = 0;
        // (the skier uses this to sit down just as the seat arrives)
        player.chairWait = Math.max(0, -pastLoadingLine(riderChair) / ROPE_SPEED);
        if (pastLoadingLine(riderChair) < 0) {
            showHint('WAIT FOR THE NEXT CHAIR');
            return;
        }
        waitingForChair = false;
        player.chairWait = 0;
        showTrick('ENJOY THE RIDE', 2);
    }

    // ---- Riding ----
    rideDistance += step;
    if (boardPressed && skipPhase === 'none') {
        skipPhase = 'out';
        skipTimer = 0;
    }
    if (skipPhase !== 'none') showHint('');
    else showHint(input.accelerate ? 'SPEEDING UP THE LIFT' : 'HOLD W TO SPEED UP  ·  PRESS E TO SKIP THE RIDE');

    ropePointAt(chairOnLoop(riderChair), ropePoint);
    chairTransform(ropePoint, chairMatrix);
    chairMatrix.transformPoint(RIDER_POSITION, riderPosition);
    player.x = riderPosition.x;
    player.y = riderPosition.y;
    player.z = riderPosition.z;
    player.heading = ropePoint.heading;
    player.speed = ropeSpeed;

    // ---- Getting off at the top ----
    if (LOAD_POSITION + rideDistance >= UNLOAD_POSITION) {
        unload();
    }
}

// The fade for skipping the ride. Once the screen is black the rest
// of the ride happens instantly and the player gets off at the top.
function updateSkipFade(dt: number) {
    if (skipPhase === 'none') return;
    skipTimer += dt;

    if (skipPhase === 'out') {
        setFade(skipTimer / FADE_OUT_SECONDS);
        if (skipTimer >= FADE_OUT_SECONDS) {
            setFade(1);
            if (player.riding) skipToTop();
            skipPhase = 'black';
            skipTimer = 0;
        }
    } else if (skipPhase === 'black') {
        if (skipTimer >= BLACK_SECONDS) {
            skipPhase = 'in';
            skipTimer = 0;
            snapCamera();
        }
    } else {
        setFade(1 - skipTimer / FADE_IN_SECONDS);
        if (skipTimer >= FADE_IN_SECONDS) {
            setFade(0);
            skipPhase = 'none';
        }
    }
}

// Moves the whole rope forward by the rest of the ride (nobody sees it:
// the screen is black) and gets the player off at the top station
function skipToTop() {
    const remaining = Math.max(0, UNLOAD_POSITION - LOAD_POSITION - rideDistance);
    ropeTravel += remaining;
    rideDistance += remaining;
    for (let i = 0; i < chairCount; i++) {
        ropePointAt(chairOnLoop(i), ropePoint);
        chairInstances.set(chairTransform(ropePoint, chairMatrix).data, i * 16);
    }
    chairBuffer.setData(chairInstances);
    // Put the player on their chair at its new place, then get off
    ropePointAt(chairOnLoop(riderChair), ropePoint);
    chairTransform(ropePoint, chairMatrix);
    chairMatrix.transformPoint(RIDER_POSITION, riderPosition);
    player.x = riderPosition.x;
    player.y = riderPosition.y;
    player.z = riderPosition.z;
    player.heading = ropePoint.heading;
    unload();
}

function unload() {
    player.riding = false;
    riderChair = -1;
    showHint('');

    // Step off to the side, out of the station, facing towards the run
    const travel = ropePoint.heading * Math.PI / 180;
    const outsideX = Math.cos(travel) * OUTSIDE;
    const outsideZ = -Math.sin(travel) * OUTSIDE;
    player.x += outsideX * 6;
    player.z += outsideZ * 6;
    player.y = surfaceHeight(player.x, player.z);

    const towardsRun = Math.atan2(pisteCenterX(RUN_START_Z + 50) - player.x, RUN_START_Z + 50 - player.z) * 180 / Math.PI;
    player.heading = Math.max(-75, Math.min(75, towardsRun));
    player.speed = 5;
    player.airborne = false;
    player.verticalVelocity = 0;
    player.crashTimer = 0;

    const h = player.heading * Math.PI / 180;
    player.groundVerticalSpeed = player.speed * slopeAlong(player.x, player.z, Math.sin(h), Math.cos(h));

    showTrick('TOP OF THE MOUNTAIN', 2.5);
}
