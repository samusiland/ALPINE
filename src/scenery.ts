import * as pc from 'playcanvas';
import { app } from './engine';
import { vertexColorMaterial } from './materials';
import { MeshBuilder } from './meshBuilder';
import type { RGB } from './meshBuilder';
import { SimplexNoise } from './world/noise';
import {
    surfaceHeight,
    pisteCenterX,
    pisteHalfWidth,
    smoothStep,
    RUN_END_Z
} from './world/heightfield';

// --------------------------------------------------
// FORESTS AND PISTE MARKERS
//
// Trees use "hardware instancing": the tree model is sent to the graphics
// card once, together with a list of positions, and the card draws every
// copy in one go. That is how we can show tens of thousands of trees.
// --------------------------------------------------

const TREE_SPACING = 6.5;        // average gap between trees in a forest
const FOREST_REACH = 380;        // how far from the piste the forests go
const TREELINE_HEIGHT = 120;     // no trees above this height (the summit)
const TREE_CHUNK_LENGTH = 250;   // trees are grouped in 250 m bands
const TRUNK_RADIUS = 0.22;

const forestNoise = new SimplexNoise(777);

// Seeded random numbers, so the forest is the same every time
let randomSeed = 12345;
function random(): number {
    randomSeed = (randomSeed * 1664525 + 1013904223) >>> 0;
    return randomSeed / 4294967296;
}

// ---------- THE TREE MODEL ----------

function buildTreeMesh(): pc.Mesh {
    const builder = new MeshBuilder();

    const bark: RGB = [66, 46, 32];
    const needles: RGB = [20, 50, 34];
    const snowyNeedles: RGB = [120, 142, 136];   // light tips look snow-dusted

    builder.addCylinder(0, 0, 0, TRUNK_RADIUS, 2.2, 6, bark);

    // Stacked cones make the classic alpine spruce shape
    const layers = [
        { y: 1.2, radius: 2.3, height: 3.6 },
        { y: 2.8, radius: 1.85, height: 3.2 },
        { y: 4.3, radius: 1.4, height: 2.9 },
        { y: 5.7, radius: 0.9, height: 2.6 }
    ];

    for (const layer of layers) {
        builder.addCone(0, layer.y, 0, layer.radius, layer.height, 9, needles, snowyNeedles);
    }

    return builder.toMesh(app.graphicsDevice);
}

// ---------- TREE COLLISION ----------
// Trees near the piste are stored in a grid of 10 m cells,
// so we only need to check the few trees close to the skier.

interface TreeTrunk {
    x: number;
    z: number;
    radius: number;
}

const COLLISION_CELL = 10;
const collisionGrid = new Map<string, TreeTrunk[]>();

function cellKey(cellX: number, cellZ: number): string {
    return `${cellX},${cellZ}`;
}

function addCollisionTree(tree: TreeTrunk) {
    const key = cellKey(Math.floor(tree.x / COLLISION_CELL), Math.floor(tree.z / COLLISION_CELL));
    const list = collisionGrid.get(key);

    if (list) list.push(tree);
    else collisionGrid.set(key, [tree]);
}

// Returns the tree the skier is touching, or null
export function findTreeCollision(x: number, z: number, skierRadius: number): TreeTrunk | null {
    const cellX = Math.floor(x / COLLISION_CELL);
    const cellZ = Math.floor(z / COLLISION_CELL);

    for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
            const trees = collisionGrid.get(cellKey(cellX + dx, cellZ + dz));
            if (!trees) continue;

            for (const tree of trees) {
                if (Math.hypot(x - tree.x, z - tree.z) < tree.radius + skierRadius) {
                    return tree;
                }
            }
        }
    }

    return null;
}

// ---------- FORESTS ----------

function steepness(x: number, z: number): number {
    const dx = surfaceHeight(x + 1, z) - surfaceHeight(x - 1, z);
    const dz = surfaceHeight(x, z + 1) - surfaceHeight(x, z - 1);
    return Math.hypot(dx, dz) / 2;
}

function createForests() {
    const treeMesh = buildTreeMesh();
    const chunks = new Map<number, number[]>();   // chunk number -> list of matrices
    const matrix = new pc.Mat4();
    const position = new pc.Vec3();
    const rotation = new pc.Quat();
    const scale = new pc.Vec3();

    for (let row = -260; row < RUN_END_Z + 100; row += TREE_SPACING) {
        const rowCenter = pisteCenterX(row);

        for (let offset = -FOREST_REACH; offset <= FOREST_REACH; offset += TREE_SPACING) {
            // Jitter positions so trees don't stand in neat rows
            const x = rowCenter + offset + (random() - 0.5) * TREE_SPACING * 0.9;
            const z = row + (random() - 0.5) * TREE_SPACING * 0.9;

            const distance = Math.abs(x - pisteCenterX(z));
            const halfWidth = pisteHalfWidth(z);

            // Keep the piste clear
            if (distance < halfWidth + 4) continue;

            // Forest density varies, leaving natural clearings
            let density = 0.55 + 0.6 * forestNoise.fractal(x * 0.004, z * 0.004, 3);

            // Thinner right at the piste edge, and further away
            if (distance < halfWidth + 14) density *= 0.55;
            density *= 1 - 0.7 * smoothStep((distance - 200) / 180);

            if (random() > density) continue;

            const y = surfaceHeight(x, z);

            // No trees above the treeline or on rocky cliffs
            if (y > TREELINE_HEIGHT) continue;
            if (steepness(x, z) > 0.75) continue;

            const size = 0.6 + random() * 0.9;
            const stretch = 0.85 + random() * 0.35;

            position.set(x, y - 0.3, z);
            rotation.setFromEulerAngles(0, random() * 360, 0);
            scale.set(size, size * stretch, size);
            matrix.setTRS(position, rotation, scale);

            const chunk = Math.floor(z / TREE_CHUNK_LENGTH);
            let list = chunks.get(chunk);
            if (!list) {
                list = [];
                chunks.set(chunk, list);
            }
            for (let i = 0; i < 16; i++) list.push(matrix.data[i]);

            // Only trees the skier can realistically reach need collision
            if (distance < halfWidth + 80) {
                addCollisionTree({ x, z, radius: TRUNK_RADIUS * size });
            }
        }
    }

    let totalTrees = 0;

    for (const [chunk, matrices] of chunks) {
        const count = matrices.length / 16;
        totalTrees += count;

        const vertexBuffer = new pc.VertexBuffer(
            app.graphicsDevice,
            pc.VertexFormat.getDefaultInstancingFormat(app.graphicsDevice),
            count,
            { data: new Float32Array(matrices) }
        );

        const meshInstance = new pc.MeshInstance(treeMesh, vertexColorMaterial);
        meshInstance.setInstancing(vertexBuffer, true);

        const entity = new pc.Entity(`Forest ${chunk}`);
        entity.addComponent('render', {
            meshInstances: [meshInstance],
            castShadows: true
        });

        // A box around all the trees in this band, used to skip it when off-screen
        const zCentre = (chunk + 0.5) * TREE_CHUNK_LENGTH;
        const xCentre = pisteCenterX(zCentre);
        entity.render!.customAabb = new pc.BoundingBox(
            new pc.Vec3(xCentre, surfaceHeight(xCentre, zCentre), zCentre),
            new pc.Vec3(FOREST_REACH + 150, 400, TREE_CHUNK_LENGTH / 2 + 20)
        );

        app.root.addChild(entity);
    }

    console.log(`ALPINE: planted ${totalTrees} trees`);
}

// ---------- PISTE MARKERS ----------
// Poles along both edges of the run. Looking downhill, the poles on the
// right have an orange top, as on European pistes.

const MARKER_SPACING = 25;

function createPisteMarkers() {
    const red: RGB = [190, 28, 24];
    const orange: RGB = [255, 120, 10];
    const builder = new MeshBuilder();

    for (let z = -30; z <= RUN_END_Z; z += MARKER_SPACING) {
        const centerX = pisteCenterX(z);
        const halfWidth = pisteHalfWidth(z) + 1.2;

        for (const side of [-1, 1]) {
            const x = centerX + side * halfWidth;
            const y = surfaceHeight(x, z) - 0.2;

            builder.addCylinder(x, y, z, 0.04, 1.6, 6, red);

            // Right-hand side (x is smaller on the skier's right)
            if (side === -1) {
                builder.addCylinder(x, y + 1.6, z, 0.045, 0.3, 6, orange);
            }
        }
    }

    const entity = new pc.Entity('Piste Markers');
    entity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(builder.toMesh(app.graphicsDevice), vertexColorMaterial)],
        castShadows: true
    });

    app.root.addChild(entity);
}

export function createScenery() {
    createForests();
    createPisteMarkers();
}
