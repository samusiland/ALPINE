import * as pc from 'playcanvas';
import { app } from './engine';
import { snowMaterial, mountainMaterial } from './materials';
import { SimplexNoise } from './world/noise';
import {
    surfaceHeight,
    pisteCenterX,
    pisteHalfWidth,
    smoothStep,
    distanceOffPiste,
    pisteTracks,
    RUN_START_Z,
    RUN_END_Z
} from './world/heightfield';
import type { PisteTrack } from './world/heightfield';

// --------------------------------------------------
// TERRAIN MESHES
//
// The mountain is drawn in three layers, from detailed to rough:
//
//   1. PISTE STRIPS – follow each winding piste, a point every ~1 m.
//                     This is where the player skis, so it needs detail.
//                     (One strip for the main run and one per side piste;
//                     where they overlap at junctions, groomed snow is
//                     drawn on top of powder and the main run on top.)
//   2. MOUNTAIN     – the land around the run, a point every 8 m.
//   3. BACKDROP     – distant peaks, a point every 150 m.
//
// Each layer is pushed slightly down where a more detailed layer covers it,
// so they never poke through each other. Each layer is split into chunks
// so the graphics card can skip the chunks the camera isn't looking at.
// --------------------------------------------------

// Piste strip
const STRIP_START_Z = RUN_START_Z - 160;
const STRIP_END_Z = RUN_END_Z + 400;
const STRIP_ROW_SPACING = 1;
const STRIP_MARGIN = 30;          // how far the strip reaches beyond the piste edge
const GROOMED_EDGE = 2;           // the groomer goes this far past the piste's half-width
const MARGIN_COLUMNS = 20;        // columns of powder on each side
const PISTE_COLUMNS = 110;        // columns of groomed snow
const STRIP_COLUMNS = 2 * MARGIN_COLUMNS + PISTE_COLUMNS;
const STRIP_CHUNK_ROWS = 160;
const SKIRT_DEPTH = 1.2;          // the strip's outer edge slopes down under the mountain layer
const SKIRT_REACH = 6;            // ...over this many metres, following the terrain

// Mountain grid
const MOUNTAIN_MIN_X = -1300;
const MOUNTAIN_MAX_X = 1300;
const MOUNTAIN_SPACING = 8;
// (rounded to whole grid cells)
const MOUNTAIN_MIN_Z = Math.floor((RUN_START_Z - 860) / MOUNTAIN_SPACING) * MOUNTAIN_SPACING;
const MOUNTAIN_MAX_Z = Math.ceil((RUN_END_Z + 600) / MOUNTAIN_SPACING) * MOUNTAIN_SPACING;
const MOUNTAIN_CHUNK_CELLS = 64;

// Backdrop grid
const BACKDROP_SIZE = 9000;
const BACKDROP_SPACING = 60;

// Colours (0–255)
const SNOW_COLOR = [255, 255, 255];
// Vertex colours are "linear" (light intensity), not screen colours:
// 24 here shows on screen like about 84 would, a weathered grey
const ROCK_COLOR = [24, 21, 19];        // weathered limestone/gneiss grey
const DARK_ROCK_COLOR = [10, 9, 9];     // shaded gullies and wet rock

// Breaks the rock up into outcrops and bands instead of a smooth fade
const rockNoise = new SimplexNoise(5150);

// ---------- SHARED HELPERS ----------

// Grid of points, `columns` wide and `rows` tall, plus one extra ring
// around the outside that is only used to work out the lighting (normals).
interface GridData {
    columns: number;
    rows: number;
    positions: Float32Array;   // includes the extra ring
}

function gridIndex(grid: GridData, column: number, row: number): number {
    // column/row can be -1 .. columns/rows (the extra ring)
    return ((row + 1) * (grid.columns + 2) + (column + 1)) * 3;
}

// Fill the grid using a function that gives the world position of each point
function buildGrid(
    columns: number,
    rows: number,
    pointAt: (column: number, row: number, out: number[]) => void
): GridData {
    const positions = new Float32Array((columns + 2) * (rows + 2) * 3);
    const grid: GridData = { columns, rows, positions };
    const point = [0, 0, 0];

    for (let row = -1; row <= rows; row++) {
        for (let column = -1; column <= columns; column++) {
            pointAt(column, row, point);
            const i = gridIndex(grid, column, row);
            positions[i] = point[0];
            positions[i + 1] = point[1];
            positions[i + 2] = point[2];
        }
    }

    return grid;
}

// Builds a renderable mesh from a grid: positions, lighting normals,
// texture coordinates and colours (snow or rock depending on steepness)
//
// firstColumn/lastColumn: build only part of the grid (used to split the
// piste strip into groomed and powder parts that share their edges).
function gridToMesh(
    grid: GridData,
    uvAt: (x: number, z: number) => [number, number],
    adjustHeight?: (x: number, y: number, z: number) => number,
    firstColumn = 0,
    lastColumn = grid.columns - 1
): pc.Mesh {
    const { rows } = grid;
    const columns = lastColumn - firstColumn + 1;
    const vertexCount = columns * rows;

    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const tangents = new Float32Array(vertexCount * 4);
    const uvs = new Float32Array(vertexCount * 2);
    const colors = new Uint8Array(vertexCount * 4);
    const p = grid.positions;

    let v = 0;

    for (let row = 0; row < rows; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
            const i = gridIndex(grid, column, row);
            const left = gridIndex(grid, column - 1, row);
            const right = gridIndex(grid, column + 1, row);
            const up = gridIndex(grid, column, row - 1);
            const down = gridIndex(grid, column, row + 1);

            // Two directions along the surface...
            const ax = p[right] - p[left], ay = p[right + 1] - p[left + 1], az = p[right + 2] - p[left + 2];
            const bx = p[down] - p[up], by = p[down + 1] - p[up + 1], bz = p[down + 2] - p[up + 2];

            // ...and the direction straight out of the surface (cross product)
            let nx = by * az - bz * ay;
            let ny = bz * ax - bx * az;
            let nz = bx * ay - by * ax;
            const length = Math.hypot(nx, ny, nz) || 1;
            const flip = ny < 0 ? -1 : 1;
            nx = nx / length * flip;
            ny = ny / length * flip;
            nz = nz / length * flip;

            const x = p[i], y = p[i + 1], z = p[i + 2];

            positions[v * 3] = x;
            positions[v * 3 + 1] = adjustHeight ? adjustHeight(x, y, z) : y;
            positions[v * 3 + 2] = z;

            normals[v * 3] = nx;
            normals[v * 3 + 1] = ny;
            normals[v * 3 + 2] = nz;

            // Tangent: the "across" direction along the surface. The normal
            // maps need it to know which way the texture's ridges run.
            const along = ax * nx + ay * ny + az * nz;
            let tx = ax - nx * along, ty = ay - ny * along, tz = az - nz * along;
            const tangentLength = Math.hypot(tx, ty, tz) || 1;
            tx /= tangentLength; ty /= tangentLength; tz /= tangentLength;

            // Which way the texture's v direction goes (sign of the bitangent)
            const bitangentDot = (ny * tz - nz * ty) * bx + (nz * tx - nx * tz) * by + (nx * ty - ny * tx) * bz;

            tangents[v * 4] = tx;
            tangents[v * 4 + 1] = ty;
            tangents[v * 4 + 2] = tz;
            tangents[v * 4 + 3] = bitangentDot >= 0 ? 1 : -1;

            const [u, w] = uvAt(x, z);
            uvs[v * 2] = u;
            uvs[v * 2 + 1] = w;

            // Snow can't stick to very steep slopes: show rock there
            // (only well away from the pistes: the banks beside a run stay snowy)
            const distanceFromRun = distanceOffPiste(x, z) + 30;
            // Snow sticks up to about 35-40°; noise moves that limit around so
            // rock appears as outcrops and bands, like a real mountain face
            const patchiness = rockNoise.fractal(x * 0.004, z * 0.004, 4);
            const steepLimit = 0.8 + 0.08 * patchiness;     // patchiness is -1..1
            const rock = smoothStep((steepLimit - ny) / 0.09) * smoothStep((distanceFromRun - 120) / 100);
            const darkness = smoothStep((rockNoise.noise(x * 0.012, z * 0.012) + 0.2) / 0.8);
            for (let channel = 0; channel < 3; channel++) {
                const rockColor = ROCK_COLOR[channel] + (DARK_ROCK_COLOR[channel] - ROCK_COLOR[channel]) * darkness;
                colors[v * 4 + channel] = SNOW_COLOR[channel] + (rockColor - SNOW_COLOR[channel]) * rock;
            }
            colors[v * 4 + 3] = 255;

            v++;
        }
    }

    // Two triangles per grid square
    const indices = new Uint32Array((columns - 1) * (rows - 1) * 6);
    let k = 0;

    for (let row = 0; row < rows - 1; row++) {
        for (let column = 0; column < columns - 1; column++) {
            const a = row * columns + column;
            const b = a + 1;
            const c = a + columns;
            const d = c + 1;

            indices[k++] = a; indices[k++] = c; indices[k++] = b;
            indices[k++] = b; indices[k++] = c; indices[k++] = d;
        }
    }

    const mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setVertexStream(pc.SEMANTIC_TANGENT, tangents, 4);
    mesh.setUvs(0, uvs);
    mesh.setColors32(colors);
    mesh.setIndices(indices);
    mesh.update();

    return mesh;
}

function addTerrainEntity(name: string, mesh: pc.Mesh, material: pc.Material, castShadows: boolean) {
    const entity = new pc.Entity(name);

    entity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(mesh, material)],
        castShadows
    });

    app.root.addChild(entity);
}

// ---------- 1. PISTE STRIP ----------

// Distance from the piste centre for each strip column.
// Columns are packed more tightly on the groomed piste than in the powder.
function stripOffset(across: number, halfWidth: number): number {
    const groomedHalf = halfWidth + GROOMED_EDGE;
    const outer = halfWidth + STRIP_MARGIN;

    if (across <= MARGIN_COLUMNS) {
        return -outer + (across / MARGIN_COLUMNS) * (outer - groomedHalf);
    }

    if (across <= MARGIN_COLUMNS + PISTE_COLUMNS) {
        return -groomedHalf + ((across - MARGIN_COLUMNS) / PISTE_COLUMNS) * 2 * groomedHalf;
    }

    return groomedHalf + ((across - MARGIN_COLUMNS - PISTE_COLUMNS) / MARGIN_COLUMNS) * (outer - groomedHalf);
}

// Side pistes that exist at a given z
const sideTracks = pisteTracks.filter(track => !track.main);

// How far inside the main run's groomed snow a point is (> 0 = inside)
function insideMainGroomed(x: number, z: number): number {
    return pisteHalfWidth(z) + GROOMED_EDGE + 1 - Math.abs(x - pisteCenterX(z));
}

// Is a point covered by the main run's strip (groomed or powder edge)?
function insideMainStrip(x: number, z: number): boolean {
    return z > STRIP_START_Z && z < STRIP_END_Z &&
        Math.abs(x - pisteCenterX(z)) < pisteHalfWidth(z) + STRIP_MARGIN;
}

// Is a point on a side piste's groomed snow?
function onSideGroomed(x: number, z: number): boolean {
    for (const track of sideTracks) {
        if (z < track.from || z > track.to) continue;
        if (Math.abs(x - track.centerX(z)) < track.halfWidth(z) + GROOMED_EDGE + 1) return true;
    }
    return false;
}

// Where strips overlap, the one that should be hidden is lowered a
// few centimetres under the other (so they don't flicker):
//   main run powder edge  under  a side piste's groomed snow
//   side piste groomed    under  the main run's groomed snow
//   side piste powder     under  anything of the main run's strip
const mainPowderAdjust = (x: number, y: number, z: number) => onSideGroomed(x, z) ? y - 0.15 : y;
const sideGroomedAdjust = (x: number, y: number, z: number) => insideMainGroomed(x, z) > 0 ? y - 0.06 : y;
const sidePowderAdjust = (x: number, y: number, z: number) => insideMainStrip(x, z) || onSideGroomed(x, z) ? y - 0.1 : y;

function createPisteStrip(track: PisteTrack, startZ: number, endZ: number,
    groomedAdjust?: (x: number, y: number, z: number) => number,
    powderAdjust?: (x: number, y: number, z: number) => number) {
    const totalRows = Math.round((endZ - startZ) / STRIP_ROW_SPACING);

    // Grid columns: 0 = left skirt, 1..STRIP_COLUMNS+1 = surface, last = right skirt
    const columns = STRIP_COLUMNS + 3;
    const firstGroomed = 1 + MARGIN_COLUMNS;
    const lastGroomed = 1 + MARGIN_COLUMNS + PISTE_COLUMNS;

    for (let firstRow = 0; firstRow < totalRows; firstRow += STRIP_CHUNK_ROWS) {
        const rows = Math.min(STRIP_CHUNK_ROWS, totalRows - firstRow) + 1;

        const grid = buildGrid(columns, rows, (column, row, out) => {
            const z = startZ + (firstRow + row) * STRIP_ROW_SPACING;
            const across = Math.max(0, Math.min(STRIP_COLUMNS, column - 1));
            let x = track.centerX(z) + stripOffset(across, track.halfWidth(z));

            // The outermost columns slope gently down and outwards, following
            // the terrain, so any gap to the mountain layer looks like snow
            const skirtSide = column <= 0 ? -1 : column >= columns - 1 ? 1 : 0;
            x += skirtSide * SKIRT_REACH;

            out[0] = x;
            out[1] = surfaceHeight(x, z) - (skirtSide !== 0 ? SKIRT_DEPTH : 0);
            out[2] = z;
        });

        // Groomed middle: one corduroy texture tile = one 4 m groomer pass,
        // following the piste so the lines run down the run
        const groomed = gridToMesh(
            grid,
            (x, z) => [(x - track.centerX(z)) / 4, z / 4],
            groomedAdjust,
            firstGroomed,
            lastGroomed
        );
        addTerrainEntity(`${track.name} ${firstRow}`, groomed, snowMaterial, true);

        // Powder on each side (including the hidden skirts)
        const powderUv = (x: number, z: number): [number, number] => [x / 8, z / 8];
        const left = gridToMesh(grid, powderUv, powderAdjust, 0, firstGroomed);
        const right = gridToMesh(grid, powderUv, powderAdjust, lastGroomed, columns - 1);
        addTerrainEntity(`${track.name} Edge L ${firstRow}`, left, mountainMaterial, false);
        addTerrainEntity(`${track.name} Edge R ${firstRow}`, right, mountainMaterial, false);
    }
}

function createPisteStrips() {
    const main = pisteTracks[0];
    createPisteStrip(main, STRIP_START_Z, STRIP_END_Z, undefined, sideTracks.length ? mainPowderAdjust : undefined);
    for (const track of sideTracks) {
        // (pistes with their own start or finish area: a bit beyond it too)
        const startZ = track.startsAt ? track.from : track.from - 25;
        const endZ = track.endsAt ? track.to : track.to + 25;
        createPisteStrip(track, startZ, endZ, sideGroomedAdjust, sidePowderAdjust);
    }
}

// ---------- 2. MOUNTAIN ----------

// Pushes the mountain layer down where the piste strip covers it
function hideUnderStrip(x: number, y: number, z: number): number {
    let covered = 0;
    if (z > STRIP_START_Z + 4 && z < STRIP_END_Z - 4) {
        const distance = Math.abs(x - pisteCenterX(z));
        const coveredUntil = pisteHalfWidth(z) + STRIP_MARGIN - 8;
        covered = 1 - smoothStep((distance - coveredUntil) / 6);
    }
    for (const track of sideTracks) {
        const startZ = track.startsAt ? track.from : track.from - 25;
        const endZ = track.endsAt ? track.to : track.to + 25;
        if (z < startZ + 4 || z > endZ - 4) continue;
        const distance = Math.abs(x - track.centerX(z));
        const coveredUntil = track.halfWidth(z) + STRIP_MARGIN - 8;
        covered = Math.max(covered, 1 - smoothStep((distance - coveredUntil) / 6));
    }
    return y - 4 * covered;
}

function createMountain() {
    const cellsX = (MOUNTAIN_MAX_X - MOUNTAIN_MIN_X) / MOUNTAIN_SPACING;
    const cellsZ = (MOUNTAIN_MAX_Z - MOUNTAIN_MIN_Z) / MOUNTAIN_SPACING;

    for (let chunkZ = 0; chunkZ < cellsZ; chunkZ += MOUNTAIN_CHUNK_CELLS) {
        for (let chunkX = 0; chunkX < cellsX; chunkX += MOUNTAIN_CHUNK_CELLS) {
            const columns = Math.min(MOUNTAIN_CHUNK_CELLS, cellsX - chunkX) + 1;
            const rows = Math.min(MOUNTAIN_CHUNK_CELLS, cellsZ - chunkZ) + 1;

            const grid = buildGrid(columns, rows, (column, row, out) => {
                const x = MOUNTAIN_MIN_X + (chunkX + column) * MOUNTAIN_SPACING;
                const z = MOUNTAIN_MIN_Z + (chunkZ + row) * MOUNTAIN_SPACING;
                out[0] = x;
                out[1] = surfaceHeight(x, z);
                out[2] = z;
            });

            const mesh = gridToMesh(grid, (x, z) => [x / 8, z / 8], hideUnderStrip);
            addTerrainEntity(`Mountain ${chunkX}-${chunkZ}`, mesh, mountainMaterial, false);
        }
    }
}

// ---------- 3. BACKDROP ----------

function hideUnderMountain(x: number, y: number, z: number): number {
    const inside =
        x > MOUNTAIN_MIN_X + 50 && x < MOUNTAIN_MAX_X - 50 &&
        z > MOUNTAIN_MIN_Z + 50 && z < MOUNTAIN_MAX_Z - 50;

    return inside ? y - 60 : y;
}

function createBackdrop() {
    const cells = Math.round((2 * BACKDROP_SIZE) / BACKDROP_SPACING);
    const centerZ = (MOUNTAIN_MIN_Z + MOUNTAIN_MAX_Z) / 2;

    const grid = buildGrid(cells + 1, cells + 1, (column, row, out) => {
        const x = -BACKDROP_SIZE + column * BACKDROP_SPACING;
        const z = centerZ - BACKDROP_SIZE + row * BACKDROP_SPACING;
        out[0] = x;
        out[1] = surfaceHeight(x, z);
        out[2] = z;
    });

    const mesh = gridToMesh(grid, (x, z) => [x / 60, z / 60], hideUnderMountain);
    addTerrainEntity('Distant Mountains', mesh, mountainMaterial, false);
}

export function createTerrain() {
    createPisteStrips();
    createMountain();
    createBackdrop();
}
