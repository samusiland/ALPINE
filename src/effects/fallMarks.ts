import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { fall } from '../falls';
import { trackMaterial, vertexColorMaterial } from '../materials';
import { groundHeight, drawnLift, noSnowAt, offPisteAmount, rockAt } from '../world/ground';
import { COLUMNS, readSun, stripIndices, writeRow, type Look } from './skiTracks';

// --------------------------------------------------
// WHAT A FALL LEAVES IN THE SNOW
//   - a trough where the body hit the snow and slid down it: as wide as
//     you were lying, shallow on a hard piste, deep in powder, with the
//     snow pushed up along both sides
//   - lumps of snow thrown out as you hit it, and rolled out to the sides
//     as you slid
// Drawn like the ski tracks (skiTracks.ts): shading laid over the snow.
// They stay until so many newer ones have been made. Nothing on rock or
// where there is no snow, and nothing in an avalanche (that leaves its own).
// --------------------------------------------------

const ROWS = 700;                   // rows of the trough kept (about 150 m of sliding)
const SPACING = 0.22;               // metres between them
const NOSE = 0.5;                   // the trough's rounded end, this far ahead of your middle
const LUMPS = 260;                  // lumps of snow kept
const CORNERS = 7;                  // points round a lump (and one on top)

const TROUGH: Look = { halfWidth: 0.4, offset: 0, wall: 24, lip: 20, floor: 0.88, strength: 1, tint: 1 };

const positions = new Float32Array((ROWS * COLUMNS) * 3);
const colors = new Uint8Array((ROWS * COLUMNS) * 4).fill(128);
let mesh: pc.Mesh;
let head = -1;                      // the row under your middle
let lying = false;                  // a trough is being made now
let along = 0;                      // metres of this trough so far
let lastX = 0, lastZ = 0;
let changed = false;

const LUMP_POINTS = CORNERS * 2 + 1;
const lumpAt = new Float32Array(LUMPS * LUMP_POINTS * 3);
const lumpNormals = new Float32Array(LUMPS * LUMP_POINTS * 3);
let lumpMesh: pc.Mesh;
let lumpInstance: pc.MeshInstance | null = null;
let nextLump = 0;
let lumpsChanged = false;
let rolled = 0;                     // metres since the last lump rolled out

export function createFallMarks() {
    const indices = new Uint32Array(ROWS * (COLUMNS - 1) * 6);
    let k = 0;
    for (let row = 0; row < ROWS; row++) k = stripIndices(indices, k, row * COLUMNS, (row + 1) % ROWS * COLUMNS);
    mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(positions);
    mesh.setColors32(colors);
    mesh.setIndices(indices);
    mesh.update();

    const faces: number[] = [];
    for (let lump = 0; lump < LUMPS; lump++) {
        const first = lump * LUMP_POINTS, top = first + CORNERS * 2;
        for (let c = 0; c < CORNERS; c++) {
            const next = (c + 1) % CORNERS, a = first + c, b = first + next, u = a + CORNERS, v = b + CORNERS;
            faces.push(a, u, b, b, u, v, u, top, v);
        }
    }
    lumpMesh = new pc.Mesh(app.graphicsDevice);
    lumpMesh.setPositions(lumpAt);
    lumpMesh.setNormals(lumpNormals);
    lumpMesh.setColors32(new Uint8Array(LUMPS * LUMP_POINTS * 4).fill(255));
    lumpMesh.setIndices(faces);
    lumpMesh.update();

    const trough = new pc.MeshInstance(mesh, trackMaterial);
    lumpInstance = new pc.MeshInstance(lumpMesh, lumpMaterial);
    lumpInstance.cull = trough.cull = false;
    const entity = new pc.Entity('Fall Marks');
    entity.addComponent('render', { meshInstances: [trough, lumpInstance], castShadows: false, receiveShadows: true });
    app.root.addChild(entity);
    app.on('prerender', () => {
        if (changed) {
            changed = false;
            mesh.setPositions(positions);
            mesh.setColors32(colors);
            mesh.update(pc.PRIMITIVE_TRIANGLES, false);
        }
        if (lumpsChanged) {
            lumpsChanged = false;
            lumpMesh.setPositions(lumpAt);
            lumpMesh.setNormals(lumpNormals);
            lumpMesh.update(pc.PRIMITIVE_TRIANGLES, false);
        }
    });
}

// (the world's own snow for the lumps, lit like the mountain round them)
let lumpMaterial: pc.Material = vertexColorMaterial;
export function setLumpMaterial(material: pc.Material) {
    lumpMaterial = material;
    if (lumpInstance) lumpInstance.material = material;
}

function wrap(row: number): number {
    return (row + ROWS) % ROWS;
}

// A row of the trough (`width` 0..1 of how wide it is there, `visible` 0..1)
const look: Look = { ...TROUGH };
function lay(row: number, x: number, z: number, rightX: number, rightZ: number, width: number, visible: number) {
    look.halfWidth = Math.max(0.05, fall.wide * width);
    writeRow(positions, colors, wrap(row) * COLUMNS, x, z, rightX, rightZ, look, visible, along + 40);
}

export function updateFallMarks() {
    const swept = player.fallCause === 'avalanche' || player.swept;
    const x = fall.x, z = fall.z;
    const snow = !noSnowAt(x, z) && rockAt(x, z) < 0.35;
    const down = fall.active && fall.touching && !swept && snow;
    if (fall.active && fall.impact > 0 && !swept && snow) thrown(fall.impact);
    if (!down) { lying = false; return; }

    // which way the body is sliding (stopped: the way it was)
    const moved = Math.hypot(x - lastX, z - lastZ);
    const h = player.heading * Math.PI / 180;
    const forwardX = Math.sin(h), forwardZ = Math.cos(h), rightX = forwardZ, rightZ = -forwardX;
    const powder = offPisteAmount(x, z);
    look.wall = TROUGH.wall * (0.8 + 0.7 * powder);
    look.lip = TROUGH.lip * (0.85 + 0.4 * powder);
    look.floor = 1 - (1 - TROUGH.floor) * (0.8 + 0.9 * powder);
    readSun();

    if (!lying || moved > 6) {
        // a new one: it starts rounded, where the body came down
        lying = true;
        along = 0;
        lastX = x; lastZ = z;
        head = wrap(head + 5);
        lay(head - 2, x - forwardX * NOSE, z - forwardZ * NOSE, rightX, rightZ, 0.2, 0);
        lay(head - 1, x - forwardX * NOSE * 0.7, z - forwardZ * NOSE * 0.7, rightX, rightZ, 0.7, 0.8);
    } else if (moved >= SPACING) {
        lay(head, x, z, rightX, rightZ, 1, 1);
        head = wrap(head + 1);
        along += moved;
        rolled += moved;
        lastX = x; lastZ = z;
        // lumps rolling out to the sides
        const every = 0.5 + 0.5 * Math.random();
        if (rolled > every && player.speed > 2) {
            rolled = 0;
            const side = Math.random() < 0.5 ? -1 : 1, out = fall.wide + 0.05 + Math.random() * Math.random() * 1.1;
            lump(x + rightX * side * out - forwardX * Math.random() * 0.5, z + rightZ * side * out - forwardZ * Math.random() * 0.5, 0.025 + 0.05 * Math.random() * (1 + powder));
        }
    }
    // the end under you now, and its rounded nose ahead
    lay(head, x, z, rightX, rightZ, 1, 1);
    lay(head + 1, x + forwardX * NOSE * 0.7, z + forwardZ * NOSE * 0.7, rightX, rightZ, 0.7, 0.8);
    lay(head + 2, x + forwardX * NOSE, z + forwardZ * NOSE, rightX, rightZ, 0.2, 0);
    // (the ring: the row after the newest lies on it, the next is left plain,
    // so nothing is drawn from here to the oldest one)
    const end = wrap(head + 2) * COLUMNS, after = wrap(head + 3) * COLUMNS, then = wrap(head + 4) * COLUMNS;
    for (let c = 0; c < COLUMNS; c++) {
        for (let n = 0; n < 3; n++) positions[(after + c) * 3 + n] = positions[(end + c) * 3 + n];
        for (const first of [after, then]) colors.fill(128, (first + c) * 4, (first + c) * 4 + 3);
    }
    changed = true;
}

// Hitting the snow: lumps thrown out, most of them on ahead
function thrown(hard: number) {
    const h = player.heading * Math.PI / 180, fx = Math.sin(h), fz = Math.cos(h);
    const powder = offPisteAmount(fall.x, fall.z);
    const count = Math.round(10 + 22 * hard);
    for (let i = 0; i < count; i++) {
        const on = -0.3 + Math.random() * (1 + Math.min(4, player.speed * 0.22)), side = (Math.random() + Math.random() - 1) * (0.7 + on * 0.6);
        lump(fall.x + fx * on + fz * side, fall.z + fz * on - fx * side, (0.02 + 0.06 * Math.random() * Math.random()) * (1 + 0.8 * powder));
    }
}

// One lump of snow: a lopsided, faceted blob half sunk into the snow
function lump(x: number, z: number, size: number) {
    if (noSnowAt(x, z) || rockAt(x, z) > 0.35) return;
    const y = groundHeight(x, z) + drawnLift(x, z);
    const first = nextLump * LUMP_POINTS * 3, turn = Math.random() * 6.28;
    nextLump = (nextLump + 1) % LUMPS;
    const put = (point: number, dx: number, dy: number, dz: number) => {
        const o = first + point * 3, l = Math.hypot(dx, dy + size * 0.2, dz) || 1;
        lumpAt[o] = x + dx; lumpAt[o + 1] = y + dy; lumpAt[o + 2] = z + dz;
        lumpNormals[o] = dx / l; lumpNormals[o + 1] = (dy + size * 0.2) / l; lumpNormals[o + 2] = dz / l;
    };
    for (let c = 0; c < CORNERS; c++) {
        const a = turn + c / CORNERS * Math.PI * 2, r = size * (0.8 + 0.4 * Math.random()), s = size * (0.5 + 0.35 * Math.random());
        // (its foot goes well into the snow, on a slope too)
        put(c, Math.cos(a) * r, -size * 0.6, Math.sin(a) * r);
        put(CORNERS + c, Math.cos(a) * s, size * (0.6 + 0.35 * Math.random()), Math.sin(a) * s);
    }
    put(CORNERS * 2, (Math.random() - 0.5) * size * 0.4, size * 1.05, (Math.random() - 0.5) * size * 0.4);
    lumpsChanged = true;
}
