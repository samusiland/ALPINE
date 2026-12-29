import * as pc from 'playcanvas';
import { app } from '../engine';
import type { LoadedGrid } from './load.ts';
import { smoothStep } from './resortGround.ts';
import { createTerrainMaterial } from './terrainMaterial.ts';
import { lightOnlyMaps } from './terrainLight.ts';
import type { LightMap } from './landMath.ts';
import type { RockTextures } from './rockTexture.ts';
import type { MacroMaps } from './macroMaps.ts';

// --------------------------------------------------
// THE HORIZON
// The real mountains all around the resort (tens of km), drawn coarsely
// from the wide, low-detail height map. Where the detailed terrain
// covers the same ground, the backdrop is pushed down out of sight.
// --------------------------------------------------

const STEP = 2;             // use every 2nd point of the backdrop grid (120 m)
const CHUNK = 64;           // points per chunk side (so unseen chunks are skipped)

export function createBackdrop(grid: LoadedGrid, covered: { minX: number; minZ: number; maxX: number; maxZ: number }, light: LightMap, rock: RockTextures, sun?: MacroMaps['sun']) {
    const material = createTerrainMaterial({ ...lightOnlyMaps(light), sun }, rock, 0);
    const columns = Math.floor((grid.columns - 1) / STEP) + 1;
    const rows = Math.floor((grid.rows - 1) / STEP) + 1;
    const spacing = grid.spacing * STEP;
    const heightAt = (c: number, r: number) =>
        grid.heights[Math.min(grid.rows - 1, r * STEP) * grid.columns + Math.min(grid.columns - 1, c * STEP)];

    const root = new pc.Entity('Backdrop');
    app.root.addChild(root);

    for (let r0 = 0; r0 < rows - 1; r0 += CHUNK) {
        for (let c0 = 0; c0 < columns - 1; c0 += CHUNK) {
            const nc = Math.min(CHUNK, columns - 1 - c0) + 1, nr = Math.min(CHUNK, rows - 1 - r0) + 1;
            const positions = new Float32Array(nc * nr * 3);
            const normals = new Float32Array(nc * nr * 3);
            const uvs = new Float32Array(nc * nr * 2);
            const colors = new Uint8Array(nc * nr * 4);
            let allHidden = true;
            for (let j = 0; j < nr; j++) {
                for (let i = 0; i < nc; i++) {
                    const c = c0 + i, r = r0 + j, v = j * nc + i;
                    const x = grid.minX + c * spacing, z = grid.minZ + r * spacing;
                    // inside the detailed terrain: sink out of sight
                    const inside = Math.min(x - covered.minX, covered.maxX - x, z - covered.minZ, covered.maxZ - z);
                    const sink = smoothStep(inside / 300) * 250;
                    if (sink < 249) allHidden = false;
                    positions[v * 3] = x;
                    positions[v * 3 + 1] = heightAt(c, r) - sink;
                    positions[v * 3 + 2] = z;
                    const hx = heightAt(c + 1, r) - heightAt(Math.max(0, c - 1), r);
                    const hz = heightAt(c, r + 1) - heightAt(c, Math.max(0, r - 1));
                    const nx = -hx, ny = 2 * spacing, nz = -hz, l = Math.hypot(nx, ny, nz);
                    normals[v * 3] = nx / l; normals[v * 3 + 1] = ny / l; normals[v * 3 + 2] = nz / l;
                    uvs[v * 2] = x / 60; uvs[v * 2 + 1] = z / 60;
                    // steep faces are rock (the material reads less red as more rock)
                    const rockAmount = smoothStep((0.8 - ny / l) / 0.1);
                    colors[v * 4] = 255 * (1 - rockAmount); colors[v * 4 + 1] = 255; colors[v * 4 + 2] = 255; colors[v * 4 + 3] = 0;
                }
            }
            if (allHidden) continue;
            const indices = new Uint32Array((nc - 1) * (nr - 1) * 6);
            let k = 0;
            for (let j = 0; j < nr - 1; j++) {
                for (let i = 0; i < nc - 1; i++) {
                    const a = j * nc + i, b = a + 1, c = a + nc, d = c + 1;
                    indices[k++] = a; indices[k++] = c; indices[k++] = b;
                    indices[k++] = b; indices[k++] = c; indices[k++] = d;
                }
            }
            const mesh = new pc.Mesh(app.graphicsDevice);
            mesh.setPositions(positions);
            mesh.setNormals(normals);
            mesh.setUvs(0, uvs);
            mesh.setUvs(1, uvs);
            mesh.setColors32(colors);
            mesh.setIndices(indices);
            mesh.update();
            const entity = new pc.Entity('Backdrop chunk');
            entity.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, material)], castShadows: false });
            root.addChild(entity);
        }
    }
}
