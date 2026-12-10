import * as pc from 'playcanvas';
import { app } from './engine';
import { snowMaterial, mountainMaterial } from './materials';
import {
    surfaceHeight,
    pisteCenterX,
    pisteHalfWidth,
    smoothStep
} from './world/heightfield';

// --------------------------------------------------
// TERRAIN MESHES
//
// The mountain is drawn in three layers, from detailed to rough:
//
//   1. PISTE STRIP  – follows the winding piste, a point every ~1 m.
//                     This is where the player skis, so it needs detail.
//   2. MOUNTAIN     – the land around the run, a point every 8 m.
//   3. BACKDROP     – distant peaks, a point every 150 m.
//
// Each layer is pushed slightly down where a more detailed layer covers it,
// so they never poke through each other. Each layer is split into chunks
// so the graphics card can skip the chunks the camera isn't looking at.
// --------------------------------------------------

// Piste strip
const STRIP_START_Z = -200;
const STRIP_END_Z = 3000;
const STRIP_ROW_SPACING = 1;
const STRIP_COLUMNS = 140;
const STRIP_MARGIN = 30;          // how far the strip reaches beyond the piste edge
const STRIP_CHUNK_ROWS = 160;
const SKIRT_DEPTH = 3;            // hidden "curtain" along the strip edges to hide gaps

// Mountain grid
const MOUNTAIN_MIN_X = -1300;
const MOUNTAIN_MAX_X = 1300;
const MOUNTAIN_MIN_Z = -900;
const MOUNTAIN_MAX_Z = 3500;
const MOUNTAIN_SPACING = 8;
const MOUNTAIN_CHUNK_CELLS = 64;

// Backdrop grid
const BACKDROP_SIZE = 9000;
const BACKDROP_SPACING = 150;

// Colours (0–255)
const SNOW_COLOR = [255, 255, 255];
const ROCK_COLOR = [92, 90, 92];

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
function gridToMesh(
    grid: GridData,
    uvAt: (x: number, z: number) => [number, number],
    adjustHeight?: (x: number, y: number, z: number) => number
): pc.Mesh {
    const { columns, rows } = grid;
    const vertexCount = columns * rows;

    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);
    const colors = new Uint8Array(vertexCount * 4);
    const p = grid.positions;

    let v = 0;

    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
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

            const [u, w] = uvAt(x, z);
            uvs[v * 2] = u;
            uvs[v * 2 + 1] = w;

            // Snow can't stick to very steep slopes: show rock there
            const rock = smoothStep((0.8 - ny) / 0.12);
            colors[v * 4] = SNOW_COLOR[0] + (ROCK_COLOR[0] - SNOW_COLOR[0]) * rock;
            colors[v * 4 + 1] = SNOW_COLOR[1] + (ROCK_COLOR[1] - SNOW_COLOR[1]) * rock;
            colors[v * 4 + 2] = SNOW_COLOR[2] + (ROCK_COLOR[2] - SNOW_COLOR[2]) * rock;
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

function createPisteStrip() {
    const totalRows = Math.round((STRIP_END_Z - STRIP_START_Z) / STRIP_ROW_SPACING);

    // Columns 0 and the last one are the hidden skirt
    const columns = STRIP_COLUMNS + 3;

    for (let firstRow = 0; firstRow < totalRows; firstRow += STRIP_CHUNK_ROWS) {
        const rows = Math.min(STRIP_CHUNK_ROWS, totalRows - firstRow) + 1;

        const grid = buildGrid(columns, rows, (column, row, out) => {
            const z = STRIP_START_Z + (firstRow + row) * STRIP_ROW_SPACING;
            const centerX = pisteCenterX(z);
            const halfExtent = pisteHalfWidth(z) + STRIP_MARGIN;

            const across = Math.max(0, Math.min(STRIP_COLUMNS, column - 1));
            const x = centerX - halfExtent + (across / STRIP_COLUMNS) * 2 * halfExtent;

            const isSkirt = column <= 0 || column >= columns - 1;

            out[0] = x;
            out[1] = surfaceHeight(x, z) - (isSkirt ? SKIRT_DEPTH : 0);
            out[2] = z;
        });

        // Texture follows the piste, so groomer lines run down the run
        const mesh = gridToMesh(grid, (x, z) => [(x - pisteCenterX(z)) / 12, z / 12]);

        addTerrainEntity(`Piste Strip ${firstRow}`, mesh, snowMaterial, true);
    }
}

// ---------- 2. MOUNTAIN ----------

// Pushes the mountain layer down where the piste strip covers it
function hideUnderStrip(x: number, y: number, z: number): number {
    if (z < STRIP_START_Z + 4 || z > STRIP_END_Z - 4) return y;

    const distance = Math.abs(x - pisteCenterX(z));
    const coveredUntil = pisteHalfWidth(z) + STRIP_MARGIN - 8;

    return y - 4 * (1 - smoothStep((distance - coveredUntil) / 6));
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

            const mesh = gridToMesh(grid, (x, z) => [x / 24, z / 24], hideUnderStrip);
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
    createPisteStrip();
    createMountain();
    createBackdrop();
}
