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
    smoothStep,
    distanceOffPiste,
    pisteTracks,
    RUN_START_Z,
    RUN_END_Z
} from './world/heightfield';
import type { PisteTrack } from './world/heightfield';
import type { Difficulty } from './world/maps';
import { distanceFromLiftLine, LIFT_LENGTH, HAS_LIFT } from './world/liftLine';
import { nearSkilift } from './world/skiliftLines';
import { CHALET } from './world/heightfield';
import { activeMap } from './world/maps';

// --------------------------------------------------
// FORESTS AND PISTE MARKERS
//
// Trees use "hardware instancing": the tree model is sent to the graphics
// card once, together with a list of positions, and the card draws every
// copy in one go. That is how we can show tens of thousands of trees.
// --------------------------------------------------

const TREE_SPACING = 6.5;        // average gap between trees in a forest
const FOREST_REACH = 640;        // how far from the main run the forests go (the whole resort)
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
    name?: string;      // what it is, for the crash message (trees have none)
}

const COLLISION_CELL = 10;
const collisionGrid = new Map<string, TreeTrunk[]>();

function cellKey(cellX: number, cellZ: number): string {
    return `${cellX},${cellZ}`;
}

// Other solid things the skier can hit (e.g. chairlift towers)
// Something solid that isn't a tree: `name` is shown when you crash into it
// (e.g. "THE LIFT HUT" gives "HIT THE LIFT HUT!")
export function addObstacle(x: number, z: number, radius: number, name: string) {
    addCollisionTree({ x, z, radius, name });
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

            // Distance from the main run (the middle of the valley), and
            // from the edge of the nearest piste
            const distance = Math.abs(x - pisteCenterX(z));
            const offPiste = distanceOffPiste(x, z);

            // Keep every piste clear
            if (offPiste < 4) continue;

            // Keep a clear corridor under the chairlift, and room for its stations
            const lift = distanceFromLiftLine(x, z);
            if (HAS_LIFT && Math.abs(lift.side) < 11 && lift.along > -40 && lift.along < LIFT_LENGTH + 40) continue;
            if (nearSkilift(x, z, 9)) continue;
            if (Math.hypot(x - CHALET.x - 4, z - CHALET.z) < 40) continue;

            // Forest density varies, leaving natural clearings
            let density = (0.55 + 0.6 * forestNoise.fractal(x * 0.004, z * 0.004, 3)) * activeMap.forestDensity;

            // Thinner right at the piste edge, and further away
            if (offPiste < 14) density *= 0.55;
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
            if (offPiste < 80) {
                addCollisionTree({ x, z, radius: TRUNK_RADIUS * size });
            }
        }
    }

    createTrees(trees);
    const totalTrees = trees.length;

    console.log(`ALPINE: planted ${totalTrees} trees`);
}

// ---------- PISTE MARKERS ----------
// Poles along both edges of every run, coloured by difficulty as on
// European pistes (blue, red, black). Looking downhill, the poles on the
// right have an orange top. Where two pistes meet there's a gap.

const MARKER_SPACING = 25;

// Linear vertex colours (see materials.ts)
export const DIFFICULTY_COLORS: Record<Difficulty, RGB> = {
    blue: [10, 60, 210],
    red: [190, 28, 24],
    black: [14, 14, 16],
    park: [235, 95, 10]
};

function createPisteMarkers() {
    const orange: RGB = [255, 120, 10];
    const builder = new MeshBuilder();

    for (const track of pisteTracks) {
        const color = DIFFICULTY_COLORS[track.difficulty];
        const first = Math.max(track.from, RUN_START_Z) + 10;
        const last = Math.min(track.to, RUN_END_Z);

        for (let z = first; z <= last; z += MARKER_SPACING) {
            // Side pistes: no poles where they still run inside the main run
            if (!track.main && track.apart(z) < 0.25) continue;
            const centerX = track.centerX(z);
            const halfWidth = track.halfWidth(z) + 1.2;

            for (const side of [-1, 1]) {
                const x = centerX + side * halfWidth;
                // Leave a gap where this edge is on another piste or a T-bar track
                if (distanceOffPiste(x, z) < 0.5 || nearSkilift(x, z, 3)) continue;
                const y = surfaceHeight(x, z) - 0.2;

                builder.addCylinder(x, y, z, 0.04, 1.6, 6, color);

                // Right-hand side (x is smaller on the skier's right)
                if (side === -1) {
                    builder.addCylinder(x, y + 1.6, z, 0.045, 0.3, 6, orange);
                }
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

// ---------- SIGNPOSTS AT THE FORKS ----------
// Where a side piste splits off, a signpost stands in the fork between
// the two runs: one board per piste, with its colour, name and an arrow.

const SIGN_COLORS: Record<Difficulty, string> = { blue: '#1f5fd6', red: '#d42a1e', black: '#111', park: '#f07818' };

function drawSign(rows: { track: PisteTrack; arrow: 'left' | 'right' }[]): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128 * rows.length;
    const ctx = canvas.getContext('2d')!;

    rows.forEach((row, i) => {
        const top = i * 128;
        // White board with a dark frame
        ctx.fillStyle = '#2b2b2b';
        ctx.fillRect(0, top, 512, 128);
        ctx.fillStyle = '#f4f4f0';
        ctx.fillRect(6, top + 6, 500, 116);
        // Difficulty colour
        ctx.fillStyle = SIGN_COLORS[row.track.difficulty];
        ctx.fillRect(18, top + 22, 84, 84);
        // Name
        ctx.fillStyle = '#151515';
        ctx.font = 'bold 50px Arial, Helvetica, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(row.track.name.toUpperCase(), 120, top + 66, 300);
        // Arrow
        ctx.beginPath();
        const cx = 460, cy = top + 64, s = row.arrow === 'right' ? 1 : -1;
        ctx.moveTo(cx + s * 34, cy);
        ctx.lineTo(cx - s * 6, cy - 34);
        ctx.lineTo(cx - s * 6, cy - 14);
        ctx.lineTo(cx - s * 34, cy - 14);
        ctx.lineTo(cx - s * 34, cy + 14);
        ctx.lineTo(cx - s * 6, cy + 14);
        ctx.lineTo(cx - s * 6, cy + 34);
        ctx.closePath();
        ctx.fill();
    });

    const texture = new pc.Texture(app.graphicsDevice, {
        width: canvas.width, height: canvas.height, mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR
    });
    texture.setSource(canvas);
    return texture;
}

function createSignposts() {
    for (const track of pisteTracks) {
        // (pistes that start at a lift have no fork)
        const main = track.startsAt;
        if (!main) continue;

        // The fork: the first place where there's a gap between the two runs
        let forkZ = NaN;
        for (let z = track.from; z < track.to; z += 2) {
            const gap = Math.abs(track.centerX(z) - main.centerX(z)) - track.halfWidth(z) - main.halfWidth(z);
            if (gap > 6) { forkZ = z; break; }
        }
        if (Number.isNaN(forkZ)) continue;

        const sideX = track.centerX(forkZ), mainX = main.centerX(forkZ);
        const towardsSide = Math.sign(sideX - mainX);
        const x = (sideX - towardsSide * track.halfWidth(forkZ) + mainX + towardsSide * main.halfWidth(forkZ)) / 2;
        const y = surfaceHeight(x, forkZ);

        // +x is on the left of a skier looking downhill
        const sideArrow = towardsSide > 0 ? 'left' : 'right';
        const mainArrow = towardsSide > 0 ? 'right' : 'left';
        const texture = drawSign([{ track, arrow: sideArrow }, { track: main, arrow: mainArrow }]);

        const post = new MeshBuilder();
        post.addCylinder(x, y - 0.3, forkZ, 0.08, 3.6, 8, [90, 90, 95]);
        const postEntity = new pc.Entity(`Signpost ${track.name}`);
        postEntity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(post.toMesh(app.graphicsDevice), vertexColorMaterial)],
            castShadows: true
        });
        app.root.addChild(postEntity);

        // The boards face up the hill, towards skiers coming down
        const material = new pc.StandardMaterial();
        material.diffuseMap = texture;
        material.useMetalness = true;
        material.metalness = 0;
        material.gloss = 0.3;
        material.cull = pc.CULLFACE_NONE;
        material.update();
        const board = new pc.Entity(`Sign ${track.name}`);
        board.addComponent('render', { type: 'plane', material, castShadows: true });
        board.setPosition(x, y + 2.45, forkZ - 0.1);
        board.setEulerAngles(-90, 180, 0);
        board.rotateLocal(0, 180, 0); // (spin it in its own plane so the text reads upright)
        board.setLocalScale(-2.6, 1, 1.3); // (negative: seen from the front, not mirrored)
        app.root.addChild(board);
    }
}

export function createScenery() {
    createForests();
    createPisteMarkers();
    createSignposts();
}
