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
import { surfaceHeight, slopeAlong, pisteTracks } from './world/heightfield';
import {
    skilifts, skiliftPoint, cableHeight,
    TBAR_GAUGE, TBAR_SPEED, TBAR_SPACING, TBAR_BAR_HEIGHT
} from './world/skiliftLines';
import type { Skilift } from './world/skiliftLines';

// --------------------------------------------------
// T-BAR LIFTS (graphics and riding)
//
// Ski to the bottom station and press E: the next bar comes round and
// pulls you up the slope on your skis. At the top you let go and ski
// off. Hold W to speed up, or press E again to skip the ride with a fade.
// (The layout - where the poles and cable go - is in world/skiliftLines.ts)
// --------------------------------------------------

const STEEL: RGB = [128, 134, 132];
const DARK: RGB = [46, 49, 54];
const YELLOW: RGB = [226, 176, 36];
const RUBBER: RGB = [26, 26, 28];
const WOOD: RGB = [120, 84, 54];
const ROOF: RGB = [60, 62, 66];
const SPRING_BOX: RGB = [200, 40, 30];

const BOARDING_DISTANCE = 7;
const LOAD_AT = 6;                  // metres up the line where the bar picks you up
const UNLOAD_BEFORE_TOP = 8;        // let go this far before the top wheel
const FAST_FORWARD = 4;             // holding W speeds the lift up
const FADE_OUT = 0.5, BLACK = 0.4, FADE_IN = 0.7;

// ---------- STATE ----------

interface LiftState {
    lift: Skilift;
    travel: number;                     // how far the cable has moved (metres)
    hangers: number;
    loop: number;                       // cable loop length (up + down)
    boxes: Float32Array; boxBuffer: pc.VertexBuffer;
    ropes: Float32Array; ropeBuffer: pc.VertexBuffer;
    bars: Float32Array; barBuffer: pc.VertexBuffer;
}

const states: LiftState[] = [];
let riding: LiftState | null = null;    // the lift the player is on
let riderHanger = -1;
let waiting = false;
let boardWasPressed = false;
let skipPhase: 'none' | 'out' | 'black' | 'in' = 'none';
let skipTimer = 0;

// ---------- BUILDING ----------

function groundAt(lift: Skilift, distance: number, across: number): number {
    const p = skiliftPoint(lift, distance, across);
    return surfaceHeight(p.x, p.z);
}

function cableAt(lift: Skilift, distance: number, across: number): number {
    // (never closer than 2.6 m to the snow)
    return Math.max(cableHeight(lift, distance, across), groundAt(lift, distance, across) + 2.6);
}

// x of the up and down cables, measured sideways from the pole
const upAcross = (lift: Skilift) => lift.upSide * TBAR_GAUGE / 2;
const downAcross = (lift: Skilift) => -lift.upSide * TBAR_GAUGE / 2;

function buildStructures(b: MeshBuilder, lift: Skilift) {
    const sideways = (p: { x: number; z: number }, across: number): Vec3Tuple => [
        p.x + lift.side.x * across, 0, p.z + lift.side.z * across
    ];

    // Poles: a steel column with a crossarm carrying a few rubber wheels per cable
    for (const distance of lift.poles) {
        const p = skiliftPoint(lift, distance);
        const ground = surfaceHeight(p.x, p.z);
        const top = Math.max(cableAt(lift, distance, upAcross(lift)), cableAt(lift, distance, downAcross(lift))) + 0.35;
        b.addBeam([p.x, ground - 0.4, p.z], [p.x, top + 0.25, p.z], 0.13, STEEL, 10);
        const [ax, , az] = sideways(p, -TBAR_GAUGE / 2 - 0.3);
        const [bx, , bz] = sideways(p, TBAR_GAUGE / 2 + 0.3);
        b.addBeam([ax, top, az], [bx, top, bz], 0.08, STEEL);
        for (const across of [upAcross(lift), downAcross(lift)]) {
            const [cx, , cz] = sideways(p, across);
            const y = cableAt(lift, distance, across);
            for (const along of [-0.35, 0, 0.35]) {
                b.addCylinder(cx + lift.dir.x * along, y + 0.05, cz + lift.dir.z * along, 0.14, 0.06, 10, RUBBER);
            }
            b.addBeam([cx, top, cz], [cx, y + 0.12, cz], 0.03, DARK);
        }
        addObstacle(p.x, p.z, 0.45, 'A LIFT POLE');
    }

    // Stations: a frame holding the big horizontal wheel the cable goes
    // round, and a little wooden hut for the lift attendant
    for (const [distance, wheelOut] of [[0, -1], [lift.length, 1]] as [number, number][]) {
        const wheelY = (cableAt(lift, distance, upAcross(lift)) + cableAt(lift, distance, downAcross(lift))) / 2;
        // wheel
        const w = skiliftPoint(lift, distance + wheelOut * 0.5);
        b.addCylinder(w.x, wheelY - 0.1, w.z, TBAR_GAUGE / 2 + 0.05, 0.2, 24, DARK);
        b.addCylinder(w.x, wheelY + 0.1, w.z, 0.5, 0.3, 12, YELLOW);
        // A-frame legs
        for (const across of [-1.8, 1.8]) {
            const [lx, , lz] = sideways(skiliftPoint(lift, distance + wheelOut * 2.2), across);
            const legGround = surfaceHeight(lx, lz);
            b.addBeam([lx, legGround - 0.4, lz], [w.x, wheelY + 0.35, w.z], 0.14, YELLOW);
        }
        addObstacle(w.x, w.z, 1.2, 'THE LIFT STATION');

        // Hut beside the loading/unloading spot
        const hut = skiliftPoint(lift, distance - wheelOut * 3, -lift.upSide * (TBAR_GAUGE / 2 + 4.5));
        const hutGround = surfaceHeight(hut.x, hut.z);
        b.transform = new pc.Mat4().setTRS(new pc.Vec3(hut.x, hutGround, hut.z), new pc.Quat().setFromEulerAngles(0, lift.heading, 0), pc.Vec3.ONE);
        b.addRoundedBox([0, 1.0, 0], [2.4, 2.4, 2.4], 0.05, WOOD);
        b.addRoundedBox([0, 2.35, 0], [2.9, 0.25, 2.9], 0.1, ROOF);
        b.addRoundedBox([0, 1.45, 1.22], [1.6, 0.8, 0.06], 0.1, [50, 66, 84]);   // window
        b.transform = null;
        addObstacle(hut.x, hut.z, 1.7, 'THE LIFT HUT');
    }
}

function buildCable(b: MeshBuilder, lift: Skilift) {
    const step = 4;
    for (const across of [upAcross(lift), downAcross(lift)]) {
        const path: Vec3Tuple[] = [];
        for (let d = 0; d <= lift.length + 0.01; d += step) {
            const p = skiliftPoint(lift, Math.min(d, lift.length), across);
            path.push([p.x, cableAt(lift, Math.min(d, lift.length), across), p.z]);
        }
        b.addTube(path, 0.025, 5);
    }
}

function instanced(mesh: pc.Mesh, count: number, name: string): { data: Float32Array; buffer: pc.VertexBuffer } {
    const data = new Float32Array(count * 16);
    const buffer = new pc.VertexBuffer(app.graphicsDevice, pc.VertexFormat.getDefaultInstancingFormat(app.graphicsDevice), count, {
        usage: pc.BUFFER_DYNAMIC, data
    });
    const instance = new pc.MeshInstance(mesh, liftMaterial);
    instance.setInstancing(buffer, true);
    instance.cull = false;
    const entity = new pc.Entity(name);
    entity.addComponent('render', { meshInstances: [instance], castShadows: true });
    app.root.addChild(entity);
    return { data, buffer };
}

export function createSkilifts() {
    // The three parts of a hanger: spring box on the cable, the rope
    // (1 m long, stretched to fit), and the T-bar itself
    const box = new MeshBuilder();
    box.addRoundedBox([0, -0.25, 0], [0.16, 0.5, 0.22], 0.3, SPRING_BOX);
    box.addBeam([0, 0, 0], [0, 0.1, 0], 0.05, DARK);
    const rope = new MeshBuilder();
    rope.addBeam([0, 0, 0], [0, -1, 0], 0.012, DARK, 5);
    const bar = new MeshBuilder();
    bar.addBeam([0, 0.45, 0], [0, 0, 0], 0.025, STEEL);
    bar.addBeam([-0.5, 0, 0], [0.5, 0, 0], 0.035, YELLOW);
    for (const end of [-0.5, 0.5]) bar.addEllipsoid([end, 0, 0], [0.04, 0.04, 0.04], { sides: 8, stacks: 4, color: YELLOW });
    const boxMesh = box.toMesh(app.graphicsDevice);
    const ropeMesh = rope.toMesh(app.graphicsDevice);
    const barMesh = bar.toMesh(app.graphicsDevice);

    for (const lift of skilifts) {
        const structures = new MeshBuilder();
        buildStructures(structures, lift);
        const entity = new pc.Entity(`${lift.name} Poles and Stations`);
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(structures.toMesh(app.graphicsDevice), liftMaterial)], castShadows: true });
        app.root.addChild(entity);

        const cable = new MeshBuilder();
        buildCable(cable, lift);
        const cableEntity = new pc.Entity(`${lift.name} Cable`);
        cableEntity.addComponent('render', { meshInstances: [new pc.MeshInstance(cable.toMesh(app.graphicsDevice), ropeMaterial)], castShadows: false });
        app.root.addChild(cableEntity);

        const loop = 2 * lift.length;
        const hangers = Math.floor(loop / TBAR_SPACING);
        const boxes = instanced(boxMesh, hangers, `${lift.name} Spring Boxes`);
        const ropes = instanced(ropeMesh, hangers, `${lift.name} Bar Ropes`);
        const bars = instanced(barMesh, hangers, `${lift.name} Bars`);
        states.push({
            lift, travel: 0, hangers, loop,
            boxes: boxes.data, boxBuffer: boxes.buffer,
            ropes: ropes.data, ropeBuffer: ropes.buffer,
            bars: bars.data, barBuffer: bars.buffer
        });
    }
}

// ---------- HANGER POSITIONS ----------

// Where hanger i is on the loop: distance up the line, and going up or down
function hangerPlace(state: LiftState, i: number): { distance: number; up: boolean } {
    const s = (((state.travel + i * (state.loop / state.hangers)) % state.loop) + state.loop) % state.loop;
    return s < state.lift.length ? { distance: s, up: true } : { distance: state.loop - s, up: false };
}

const matrix = new pc.Mat4();
const position = new pc.Vec3();
const rotation = new pc.Quat();
const scale = new pc.Vec3();

function placeHangers(state: LiftState) {
    const lift = state.lift;
    for (let i = 0; i < state.hangers; i++) {
        const { distance, up } = hangerPlace(state, i);
        const across = up ? upAcross(lift) : downAcross(lift);
        const p = skiliftPoint(lift, distance, across);
        const cableY = cableAt(lift, distance, across);
        const heading = up ? lift.heading : lift.heading + 180;
        rotation.setFromEulerAngles(0, heading, 0);

        // Spring box on the cable
        position.set(p.x, cableY, p.z);
        matrix.setTRS(position, rotation, pc.Vec3.ONE);
        state.boxes.set(matrix.data, i * 16);

        // Going up the bar hangs at thigh height (a little behind the box);
        // coming down it's pulled up short under the box
        const barY = up ? surfaceHeight(p.x, p.z) + TBAR_BAR_HEIGHT : cableY - 1.4;
        // (just behind the skier, who stands on the cable's line)
        const back = up ? -0.3 : 0;
        const bx = p.x + lift.dir.x * back, bz = p.z + lift.dir.z * back;
        const ropeLength = Math.max(0.3, cableY - 0.5 - barY);
        position.set(p.x, cableY - 0.5, p.z);
        scale.set(1, ropeLength, 1);
        matrix.setTRS(position, rotation, scale);
        state.ropes.set(matrix.data, i * 16);

        position.set(bx, barY, bz);
        matrix.setTRS(position, rotation, pc.Vec3.ONE);
        state.bars.set(matrix.data, i * 16);
    }
    state.boxBuffer.setData(state.boxes);
    state.ropeBuffer.setData(state.ropes);
    state.barBuffer.setData(state.bars);
}

// ---------- RIDING ----------

// Where the bottom station's loading spot is
function loadingSpot(lift: Skilift) {
    return skiliftPoint(lift, LOAD_AT, upAcross(lift));
}

function startRide(state: LiftState) {
    riding = state;
    player.towed = state.lift.index;
    player.speed = 0;
    player.carvingLean = 0;
    player.airRotation = 0;
    player.landedRotation = 0;

    // The next bar to come round behind the skier
    let best = -1, bestGap = Infinity;
    for (let i = 0; i < state.hangers; i++) {
        const { distance, up } = hangerPlace(state, i);
        const gap = LOAD_AT - distance;
        if (up && gap >= -1 && gap < bestGap) { best = i; bestGap = gap; }
        if (!up) {
            // still coming round the bottom wheel
            const around = LOAD_AT + distance;
            if (around < bestGap) { best = i; bestGap = around; }
        }
    }
    riderHanger = best;
    waiting = true;
}

function letGo() {
    const lift = riding!.lift;
    riding = null;
    riderHanger = -1;
    player.towed = -1;
    showHint('');

    // Ski off towards the nearest piste below the top station
    const lookZ = lift.top.z + 15;
    let target = player.x, best = Infinity;
    for (const track of pisteTracks) {
        if (lookZ < track.from - 30 || lookZ > track.to) continue;
        const gap = Math.abs(track.centerX(lookZ) - player.x);
        if (gap < best) { best = gap; target = track.centerX(lookZ); }
    }
    const shift = Math.max(-25, Math.min(25, target - player.x)) * 0.6;
    player.x += shift;
    player.z += 4;
    player.y = surfaceHeight(player.x, player.z);
    player.heading = Math.max(-40, Math.min(40, shift * 2));
    player.speed = 3;
    player.airborne = false;
    player.verticalVelocity = 0;
    const h = player.heading * Math.PI / 180;
    player.groundVerticalSpeed = player.speed * slopeAlong(player.x, player.z, Math.sin(h), Math.cos(h));
    showTrick(lift.name.toUpperCase(), 2);
}

function updateSkip(dt: number) {
    if (skipPhase === 'none') return;
    skipTimer += dt;
    if (skipPhase === 'out') {
        setFade(skipTimer / FADE_OUT);
        if (skipTimer >= FADE_OUT) {
            setFade(1);
            if (riding && riderHanger >= 0) {
                // Move the cable on until this bar reaches the top
                const { distance } = hangerPlace(riding, riderHanger);
                riding.travel += Math.max(0, riding.lift.length - UNLOAD_BEFORE_TOP - distance);
                waiting = false;
            }
            skipPhase = 'black';
            skipTimer = 0;
        }
    } else if (skipPhase === 'black') {
        if (skipTimer >= BLACK) { skipPhase = 'in'; skipTimer = 0; snapCamera(); }
    } else {
        setFade(1 - skipTimer / FADE_IN);
        if (skipTimer >= FADE_IN) { setFade(0); skipPhase = 'none'; }
    }
}

// Is the player close enough to a T-bar's loading spot to get on?
function nearestLoading(): LiftState | null {
    for (const state of states) {
        const spot = loadingSpot(state.lift);
        if (Math.hypot(player.x - spot.x, player.z - spot.z) < BOARDING_DISTANCE) return state;
    }
    return null;
}

export function updateSkilifts(dt: number, input: PlayerInput) {
    if (!states.length) return;
    updateSkip(dt);

    // Something else moved the player (restart, piste map): off the lift
    if (riding && player.towed !== riding.lift.index) {
        riding = null;
        riderHanger = -1;
    }

    // Move every cable (holding W on a lift speeds that lift up)
    for (const state of states) {
        const fast = state === riding && !waiting && input.accelerate;
        state.travel += TBAR_SPEED * (fast ? FAST_FORWARD : 1) * dt;
        placeHangers(state);
    }

    const boardPressed = input.board && !boardWasPressed;
    boardWasPressed = input.board;

    if (!riding) {
        if (player.riding || player.onCarpet || player.airborne) return;
        const state = nearestLoading();
        if (!state) return;
        const canBoard = player.crashTimer <= 0 && player.speed < 8 && !player.onFoot;
        if (canBoard) showHint(`PRESS E TO TAKE THE ${state.lift.name.toUpperCase()}`);
        if (canBoard && boardPressed) startRide(state);
        if (!riding) return;
    }

    const state: LiftState = riding!;
    const lift = state.lift;
    const { distance, up } = hangerPlace(state, riderHanger);

    // Waiting at the loading spot for the bar to come round
    if (waiting) {
        const spot = loadingSpot(lift);
        player.x = spot.x;
        player.z = spot.z;
        player.y = surfaceHeight(spot.x, spot.z);
        player.heading = lift.heading;
        player.speed = 0;
        if (!up || distance < LOAD_AT - 0.3) {
            showHint('WAIT FOR THE T-BAR');
            return;
        }
        waiting = false;
        showTrick('HOLD ON', 1.5);
    }

    // Pulled up: stand where the bar is
    const p = skiliftPoint(lift, distance, upAcross(lift));
    player.x = p.x;
    player.z = p.z;
    player.y = surfaceHeight(p.x, p.z);
    player.heading = lift.heading;
    player.speed = TBAR_SPEED * (input.accelerate ? FAST_FORWARD : 1);
    player.airborne = false;

    if (boardPressed && skipPhase === 'none') { skipPhase = 'out'; skipTimer = 0; }
    if (skipPhase !== 'none') showHint('');
    else showHint(input.accelerate ? 'SPEEDING UP THE LIFT' : 'HOLD W TO SPEED UP  ·  PRESS E TO SKIP THE RIDE');

    if (!up || distance >= lift.length - UNLOAD_BEFORE_TOP) letGo();
}

// Where the T-bars are, for the piste map
export function skiliftLines(): { name: string; bottom: { x: number; z: number }; top: { x: number; z: number } }[] {
    return skilifts.map(lift => ({ name: lift.name, bottom: lift.bottom, top: lift.top }));
}

