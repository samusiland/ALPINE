import * as pc from 'playcanvas';
import { app } from './engine';
import { MeshBuilder } from './meshBuilder';
import type { RGB, Vec3Tuple } from './meshBuilder';
import { vertexColorMaterial } from './materials';
import { addObstacle } from './scenery';
import { CHALET } from './world/heightfield';

// --------------------------------------------------
// THE CHALET at the bottom of the mountain
//
// A traditional alpine mountain restaurant: a stone base, a plastered
// ground floor, a dark timber upper floor with a balcony and shutters,
// and a wide roof covered in snow. In front: a sun terrace with tables
// and parasols, and ski racks full of skis and poles.
//
// It's built in its own coordinates (x along the front, z towards the
// piste, y up from the flattened ground) and then placed in the world.
// --------------------------------------------------

const STONE: RGB = [112, 110, 104];
const PLASTER: RGB = [214, 208, 196];
const TIMBER: RGB = [88, 56, 36];
const DARK_TIMBER: RGB = [56, 36, 24];
const DECK: RGB = [120, 84, 56];
const GLASS: RGB = [34, 46, 60];
const FRAME: RGB = [236, 232, 222];
const SHUTTER: RGB = [140, 34, 28];
const ROOF: RGB = [64, 58, 54];
const SNOW: RGB = [246, 248, 252];
const STEEL: RGB = [150, 154, 160];
const UMBRELLA: RGB = [190, 36, 30];

const WIDTH = 16;           // along the front
const DEPTH = 11;
const WALL_TOP = 6.9;       // where the roof starts
const PITCH = 26;           // roof angle (degrees)
const OVERHANG = 1.6;

const RIDGE = WALL_TOP + (DEPTH / 2) * Math.tan(PITCH * Math.PI / 180);

// A box, optionally tilted forwards/backwards (degrees about x)
function box(b: MeshBuilder, centre: Vec3Tuple, size: Vec3Tuple, color: RGB, tiltX = 0, tiltZ = 0) {
    if (tiltX === 0 && tiltZ === 0) {
        b.addRoundedBox(centre, size, 0.04, color);
        return;
    }
    const part = new MeshBuilder();
    part.addRoundedBox([0, 0, 0], size, 0.04, color);
    b.append(part, new pc.Mat4().setTRS(new pc.Vec3(...centre), new pc.Quat().setFromEulerAngles(tiltX, 0, tiltZ), pc.Vec3.ONE));
}

function buildHouse(b: MeshBuilder) {
    const halfW = WIDTH / 2, halfD = DEPTH / 2;

    // Stone base, plastered ground floor, timber upper floor
    box(b, [0, 0.3, 0], [WIDTH + 0.4, 1.6, DEPTH + 0.4], STONE);
    box(b, [0, 2.6, 0], [WIDTH, 3.0, DEPTH], PLASTER);
    box(b, [0, 5.45, 0], [WIDTH + 0.2, 2.9, DEPTH + 0.2], TIMBER);
    // The log joints of the timber walls
    for (let y = 4.25; y < 6.8; y += 0.36) {
        for (const z of [-halfD - 0.11, halfD + 0.11]) box(b, [0, y, z], [WIDTH + 0.22, 0.05, 0.04], DARK_TIMBER);
        for (const x of [-halfW - 0.11, halfW + 0.11]) box(b, [x, y, 0], [0.04, 0.05, DEPTH + 0.22], DARK_TIMBER);
    }
    // Corner posts sticking out a little, like crossed logs
    for (const x of [-halfW - 0.1, halfW + 0.1]) for (const z of [-halfD - 0.1, halfD + 0.1]) {
        box(b, [x, 5.45, z], [0.35, 2.9, 0.35], DARK_TIMBER);
    }

    // Gable ends (the triangles under the roof)
    for (const side of [-1, 1]) {
        const x = side * (halfW + 0.1);
        b.addSurface(1, 1, (r, c) => r === 0
            ? [x, WALL_TOP, (c === 0 ? -1 : 1) * (halfD + 0.1)]
            : [x, RIDGE - 0.05, 0], { color: () => TIMBER, facing: [side, 0, 0] });
    }

    // Roof: two slabs meeting at the ridge, with a thick layer of snow
    const slope = (halfD + OVERHANG) / Math.cos(PITCH * Math.PI / 180);
    const tan = Math.tan(PITCH * Math.PI / 180);
    for (const side of [-1, 1]) {
        const along = (halfD + OVERHANG) / 2;
        const y = RIDGE - along * tan;
        box(b, [0, y + 0.18, side * along], [WIDTH + 2 * OVERHANG, 0.36, slope], ROOF, side * PITCH);
        box(b, [0, y + 0.5, side * along * 0.98], [WIDTH + 2 * OVERHANG - 0.4, 0.34, slope * 0.97], SNOW, side * PITCH);
        // fascia board along the eaves
        const eaveY = RIDGE - (halfD + OVERHANG) * tan;
        box(b, [0, eaveY + 0.05, side * (halfD + OVERHANG)], [WIDTH + 2 * OVERHANG, 0.5, 0.12], DARK_TIMBER);
    }
    box(b, [0, RIDGE + 0.62, 0], [WIDTH + 2 * OVERHANG - 0.4, 0.3, 0.6], SNOW);

    // Chimney with a snow cap
    box(b, [4.5, RIDGE + 0.2, -2.2], [1.1, 3.6, 1.1], STONE);
    box(b, [4.5, RIDGE + 2.05, -2.2], [1.3, 0.25, 1.3], SNOW);

    // Front: big windows and a door downstairs, shuttered windows upstairs
    const front = halfD + 0.03;
    for (const x of [-6, -3.2, 3.2, 6]) {
        box(b, [x, 2.55, front], [1.9, 1.7, 0.12], FRAME);
        box(b, [x, 2.55, front + 0.04], [1.65, 1.45, 0.1], GLASS);
        box(b, [x, 2.55, front + 0.09], [0.08, 1.45, 0.05], FRAME);
    }
    box(b, [0, 2.2, front], [1.7, 2.6, 0.14], FRAME);
    box(b, [0, 2.15, front + 0.05], [1.4, 2.4, 0.12], DARK_TIMBER);
    box(b, [0.45, 2.1, front + 0.13], [0.06, 0.25, 0.06], STEEL);
    for (const x of [-5.5, -1.9, 1.9, 5.5]) {
        box(b, [x, 5.5, front + 0.1], [1.0, 1.25, 0.1], GLASS);
        box(b, [x, 5.5, front + 0.12], [1.15, 1.4, 0.06], FRAME);
        box(b, [x, 5.5, front + 0.15], [1.0, 1.25, 0.06], GLASS);
        for (const s of [-1, 1]) box(b, [x + s * 0.85, 5.5, front + 0.14], [0.5, 1.35, 0.06], SHUTTER);
    }
    // Side and back windows
    for (const side of [-1, 1]) {
        for (const z of [-2.6, 2.6]) {
            box(b, [side * (halfW + 0.03), 2.55, z], [0.12, 1.5, 1.6], FRAME);
            box(b, [side * (halfW + 0.07), 2.55, z], [0.1, 1.3, 1.4], GLASS);
            box(b, [side * (halfW + 0.14), 5.5, z], [0.1, 1.2, 1.0], GLASS);
            for (const s of [-1, 1]) box(b, [side * (halfW + 0.16), 5.5, z + s * 0.8], [0.06, 1.3, 0.5], SHUTTER);
        }
    }

    // Balcony along the front of the upper floor
    const balconyZ = halfD + 0.9;
    box(b, [0, 4.05, balconyZ], [13, 0.2, 1.7], DECK);
    box(b, [0, 5.1, halfD + 1.7], [13, 0.12, 0.12], DARK_TIMBER);
    box(b, [0, 4.5, halfD + 1.7], [13, 0.08, 0.08], DARK_TIMBER);
    for (let x = -6.4; x <= 6.41; x += 0.32) box(b, [x, 4.6, halfD + 1.7], [0.09, 0.95, 0.06], TIMBER);
    for (const s of [-1, 1]) box(b, [s * 6.45, 4.6, balconyZ], [0.1, 1.0, 1.7], DARK_TIMBER);
    for (const x of [-5, 0, 5]) box(b, [x, 3.6, balconyZ], [0.2, 0.7, 0.2], DARK_TIMBER, 45);
}

function buildTerrace(b: MeshBuilder) {
    const start = DEPTH / 2;
    // Wooden deck in front of the house
    box(b, [0, 0.12, start + 3.6], [WIDTH, 0.3, 7.2], DECK);
    // Tables with benches and parasols
    for (const [x, z] of [[-5.2, start + 2.2], [0, start + 4.6], [5.2, start + 2.2], [-3, start + 5.6], [3.2, start + 5.6]]) {
        box(b, [x, 0.95, z], [1.9, 0.08, 0.8], DECK);
        for (const s of [-1, 1]) {
            box(b, [x + s * 0.8, 0.6, z], [0.08, 0.7, 0.7], DARK_TIMBER);
            box(b, [x, 0.6, z + s * 0.75], [1.9, 0.06, 0.32], DECK);
        }
        b.addBeam([x, 0.3, z], [x, 2.6, z], 0.035, STEEL);
        b.addCone(x, 2.2, z, 1.5, 0.55, 12, UMBRELLA, UMBRELLA);
    }
}

// A rack of skis leaning on a rail, with poles beside them
function buildSkiRack(b: MeshBuilder, centreX: number, z: number, length: number, seed: number) {
    const colors: RGB[] = [[230, 190, 30], [200, 40, 34], [30, 90, 200], [240, 240, 240], [20, 20, 22], [40, 160, 90], [240, 110, 20], [150, 40, 160]];
    const half = length / 2;
    for (const s of [-1, 1]) b.addBeam([centreX + s * half, 0, z], [centreX + s * half, 1.25, z], 0.05, STEEL);
    b.addBeam([centreX - half - 0.05, 1.2, z], [centreX + half + 0.05, 1.2, z], 0.04, STEEL);
    b.addBeam([centreX - half, 0.35, z - 0.35], [centreX + half, 0.35, z - 0.35], 0.03, STEEL);

    let random = seed;
    const next = () => { random = (random * 9301 + 49297) % 233280; return random / 233280; };
    for (let x = centreX - half + 0.3; x < centreX + half - 0.2; x += 0.42) {
        if (next() < 0.2) continue;                 // an empty slot
        const color = colors[Math.floor(next() * colors.length)];
        const lean = 14 + next() * 6;
        for (const offset of [-0.06, 0.06]) {
            // tail on the snow in front of the rack, tip leaning on the rail
            box(b, [x + offset, 0.85, z + 0.22], [0.085, 1.72, 0.025], color, -lean);
        }
        // the poles, leaning a bit more
        if (next() < 0.7) {
            for (const offset of [0.13, 0.17]) {
                b.addBeam([x + offset, 0, z + 0.55], [x + offset + 0.02, 1.25, z - 0.02], 0.012, [30, 30, 34]);
            }
        }
    }
}

export function createChalet() {
    const local = new MeshBuilder();
    buildHouse(local);
    buildTerrace(local);
    const rackZ = DEPTH / 2 + 8.6;
    buildSkiRack(local, -4.2, rackZ, 6, 7);
    buildSkiRack(local, 4.2, rackZ, 6, 13);

    const placement = new pc.Mat4().setTRS(
        new pc.Vec3(CHALET.x, CHALET.y, CHALET.z),
        new pc.Quat().setFromEulerAngles(0, CHALET.heading, 0),
        pc.Vec3.ONE
    );
    const world = new MeshBuilder();
    world.append(local, placement);

    const entity = new pc.Entity('Chalet');
    entity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(world.toMesh(app.graphicsDevice), vertexColorMaterial)],
        castShadows: true
    });
    app.root.addChild(entity);

    // Solid walls and racks: a ring of collision circles
    const solid = (x: number, z: number, radius: number, name = 'THE CHALET') => {
        const p = placement.transformPoint(new pc.Vec3(x, 0, z));
        addObstacle(p.x, p.z, radius, name);
    };
    for (let x = -WIDTH / 2; x <= WIDTH / 2; x += 2) {
        solid(x, -DEPTH / 2, 1.1);
        solid(x, DEPTH / 2, 1.1);
    }
    for (let z = -DEPTH / 2; z <= DEPTH / 2; z += 2) {
        solid(-WIDTH / 2, z, 1.1);
        solid(WIDTH / 2, z, 1.1);
    }
    for (const x of [-4.2, 4.2]) for (let dx = -3; dx <= 3; dx += 1) solid(x + dx, rackZ, 0.45, 'THE SKI RACK');
}
