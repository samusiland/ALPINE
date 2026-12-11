import * as pc from 'playcanvas';
import { app } from './engine';
import { vertexColorMaterial } from './materials';
import { createTrees, type TreePlacement } from './trees';
import { MeshBuilder } from './meshBuilder';
import type { RGB } from './meshBuilder';
import { SimplexNoise } from './world/noise';
import {
    surfaceHeight,
    pisteCenterX,
    pisteHalfWidth,
    smoothStep,
    RUN_START_Z,
    RUN_END_Z
} from './world/heightfield';
import { distanceFromLiftLine, LIFT_LENGTH, HAS_LIFT } from './world/liftLine';
import { activeMap } from './world/maps';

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
const TRUNK_RADIUS = 0.22;

const forestNoise = new SimplexNoise(777);

// Seeded random numbers, so the forest is the same every time
let randomSeed = 12345;
function random(): number {
    randomSeed = (randomSeed * 1664525 + 1013904223) >>> 0;
    return randomSeed / 4294967296;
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

// Other solid things the skier can hit (e.g. chairlift towers)
export function addObstacle(x: number, z: number, radius: number) {
    addCollisionTree({ x, z, radius });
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
    const trees: TreePlacement[] = [];

    for (let row = RUN_START_Z - 220; row < RUN_END_Z + 100; row += TREE_SPACING) {
        const rowCenter = pisteCenterX(row);

        for (let offset = -FOREST_REACH; offset <= FOREST_REACH; offset += TREE_SPACING) {
            // Jitter positions so trees don't stand in neat rows
            const x = rowCenter + offset + (random() - 0.5) * TREE_SPACING * 0.9;
            const z = row + (random() - 0.5) * TREE_SPACING * 0.9;

            const distance = Math.abs(x - pisteCenterX(z));
            const halfWidth = pisteHalfWidth(z);

            // Keep the piste clear
            if (distance < halfWidth + 4) continue;

            // Keep a clear corridor under the chairlift, and room for its stations
            const lift = distanceFromLiftLine(x, z);
            if (HAS_LIFT && Math.abs(lift.side) < 11 && lift.along > -40 && lift.along < LIFT_LENGTH + 40) continue;

            // Forest density varies, leaving natural clearings
            let density = (0.55 + 0.6 * forestNoise.fractal(x * 0.004, z * 0.004, 3)) * activeMap.forestDensity;

            // Thinner right at the piste edge, and further away
            if (distance < halfWidth + 14) density *= 0.55;
            density *= 1 - 0.7 * smoothStep((distance - 200) / 180);

            if (random() > density) continue;

            const y = surfaceHeight(x, z);

            // No trees above the treeline or on rocky cliffs
            if (y > TREELINE_HEIGHT) continue;
            if (steepness(x, z) > 0.75) continue;

            // Natural mix of ages: mostly mature trees, some young ones
            // and the odd giant
            const age = random();
            const size = age < 0.15 ? 0.3 + random() * 0.3 : age > 0.93 ? 1.4 + random() * 0.3 : 0.7 + random() * 0.65;
            const stretch = 0.85 + random() * 0.35;

            trees.push({ x, y: y - 0.2, z, size, stretch, angle: random() * 360, variant: random() < 0.7 ? 0 : 1 });

            // Only trees the skier can realistically reach need collision
            if (distance < halfWidth + 80) {
                addCollisionTree({ x, z, radius: TRUNK_RADIUS * size });
            }
        }
    }

    createTrees(trees);
    const totalTrees = trees.length;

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

    for (let z = RUN_START_Z + 10; z <= RUN_END_Z; z += MARKER_SPACING) {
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
