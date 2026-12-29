import * as pc from 'playcanvas';
import { app } from '../engine';
import { DRAWN_SPACING, type ResortGround } from './resortGround.ts';
import { createTerrainMaterial } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { RockTextures } from './rockTexture.ts';

// --------------------------------------------------
// DRAWING A WHOLE REAL MOUNTAIN
//
// The resort is ~20 x 20 km: far too big to draw in full detail. So it
// is cut into squares ("nodes") of different sizes, like a map that is
// sharper where you look closely:
//
//   - the whole area is covered by big 5 km squares with a point
//     every 160 m
//   - a square close to the camera is replaced by 4 smaller ones
//     (half the size, twice the detail), and so on...
//   - ...down to 160 m squares with a point every 2.5 m right
//     around the skier
//   - (on a mogul run two steps further, to 40 m squares with a point
//     every 62 cm: moguls are only ~5 m apart, see moguls.ts)
//
// Every square has 65 x 65 points, so near or far each costs the same.
// (It was 33 x 33: the same detail, but four times as many squares,
// and every square drawn is a draw call: up to ~550 a frame for the
// ground alone. Squares twice as big, split at half the distance in
// their own sizes, keep each detail out to the same metres.)
// Squares are (re)built as the camera moves, a few per frame. Where a
// small square meets a big one, a little "skirt" hangs down from the
// edges so no cracks show between them.
// --------------------------------------------------

const POINTS = 65;                  // points along each side of a square
const ROOT_SIZE = 5120;             // biggest squares (metres)
const LEAF_SIZE = DRAWN_SPACING * (POINTS - 1);   // smallest squares: 160 m (2.5 m between points)
const SPLIT_DISTANCE = 1.3;         // split a square when the camera is closer than this x its size
const BUILD_BUDGET_MS = 7;          // time per frame spent building squares (a square is made in small steps:
                                    // whole, one took up to 30 ms and the picture stuttered)
const GENTLE_BUDGET_MS = 3.5;
const KEEP_UNUSED = 100;            // extra built squares kept for when the camera comes back (each 4x the old ones)
const UNUSED_FRAMES = 120;          // a square must be unused this many frames before it is thrown away

interface TerrainNode {
    x0: number;
    z0: number;
    size: number;
    children: TerrainNode[] | null;
    entity: pc.Entity | null;
    lastUsed: number;
    queued: boolean;
    height: number;                 // rough height of its middle (for distances)
}

export class ResortTerrain {
    private readonly ground: ResortGround;
    readonly material: pc.StandardMaterial;
    private readonly roots: TerrainNode[] = [];
    private readonly built = new Set<TerrainNode>();
    private readonly queue: TerrainNode[] = [];
    private making: { node: TerrainNode; steps: Generator<void, void, void> } | null = null;    // the square being built now
    private readonly root = new pc.Entity('Resort terrain');
    private frame = 0;
    private readonly shown = new Set<TerrainNode>();   // squares to draw this frame
    private inUse = 0;              // built squares used this frame
    // The Matterhorn is looked at from everywhere: its squares keep their
    // detail from much farther away, so its ridges and gullies stay sharp
    private readonly focus: { x: number; z: number; radius: number } | null;

    constructor(ground: ResortGround, macro: MacroMaps, rock: RockTextures) {
        this.ground = ground;
        this.material = createTerrainMaterial(macro, rock);
        app.root.addChild(this.root);
        const peak = ground.resort.peaks?.find(p => p.name === 'Matterhorn');
        this.focus = peak ? { x: peak.point[0], z: peak.point[1], radius: 2200 } : null;
        const g = ground.resort.terrain;
        const width = (g.columns - 1) * g.spacing, depth = (g.rows - 1) * g.spacing;
        for (let z = 0; z < depth; z += ROOT_SIZE) {
            for (let x = 0; x < width; x += ROOT_SIZE) {
                const node = this.makeNode(g.minX + x, g.minZ + z, ROOT_SIZE);
                this.roots.push(node);
                for (const _ of this.build(node)) { /* all of it now: the big squares are always ready */ }
            }
        }
    }

    // The area the terrain covers (the backdrop is hidden underneath it):
    // exactly as far as the detailed map goes. (The big squares reach up to
    // 780 m further south and east. Drawn there, they had no rock, snow or
    // light of their own: the map's last row was smeared down the
    // mountains. So their points stop at the edge, see build.)
    get extent() {
        const g = this.ground.resort.terrain;
        return { minX: g.minX, minZ: g.minZ, maxX: g.minX + (g.columns - 1) * g.spacing, maxZ: g.minZ + (g.rows - 1) * g.spacing };
    }

    private makeNode(x0: number, z0: number, size: number): TerrainNode {
        return {
            x0, z0, size, children: null, entity: null, lastUsed: 0, queued: false,
            height: this.ground.baseHeight(x0 + size / 2, z0 + size / 2)
        };
    }

    // ---------- EVERY FRAME ----------

    // (still squares to build for this view?)
    get busy(): boolean {
        return this.making !== null || this.queue.length > 0;
    }

    // (`gently`: behind a menu, where nobody is skiing towards the missing
    // squares, a smooth picture matters more than having them soon)
    update(camera: pc.Vec3, gently = false) {
        const budget = gently ? GENTLE_BUDGET_MS : BUILD_BUDGET_MS;
        this.frame++;
        this.shown.clear();
        for (const root of this.roots) this.visit(root, camera);
        // Show and hide squares. (Only those that change: switching an
        // entity on or off is slow, and doing it for all ~700 squares
        // every frame cost several milliseconds.)
        this.inUse = 0;
        for (const node of this.built) {
            if (node.lastUsed === this.frame) this.inUse++;
            const show = this.shown.has(node);
            if (node.entity && node.entity.enabled !== show) node.entity.enabled = show;
        }

        // Build the most needed squares first (closest to the camera)
        this.queue.sort((a, b) => this.distance(a, camera) / a.size - this.distance(b, camera) / b.size);
        const start = performance.now();
        while ((this.making || this.queue.length) && performance.now() - start < budget) {
            if (!this.making) {
                const node = this.queue.shift()!;
                if (node.entity) { node.queued = false; continue; }
                this.making = { node, steps: this.build(node) };        // (still marked queued: it's on its way)
            }
            if (this.making.steps.next().done) {
                this.making.node.queued = false;
                this.making = null;
            }
        }
        // (only the 64 most needed stay in the queue; the rest are
        // un-marked, so they are queued again when still needed.
        // Leaving them marked meant they were never built, and the rough
        // big square stayed there under the skier)
        for (let i = 64; i < this.queue.length; i++) this.queue[i].queued = false;
        this.queue.length = Math.min(this.queue.length, 64);

        // Forget squares not needed for a while
        // (only squares not drawn for a while: throwing away squares that
        // are still in use made the game rebuild them over and over)
        if (this.built.size > this.inUse + KEEP_UNUSED + 200) {
            const old = [...this.built]
                .filter(n => n.size < ROOT_SIZE && n.lastUsed < this.frame - UNUSED_FRAMES)
                .sort((a, b) => a.lastUsed - b.lastUsed);
            for (const node of old.slice(0, this.built.size - this.inUse - KEEP_UNUSED)) {
                if (node.entity || node.children) this.unbuild(node);
            }
        }
    }

    // How far the camera is from a square (0 inside it), counting height
    private distance(node: TerrainNode, camera: pc.Vec3): number {
        const dx = Math.max(node.x0 - camera.x, 0, camera.x - (node.x0 + node.size));
        const dz = Math.max(node.z0 - camera.z, 0, camera.z - (node.z0 + node.size));
        const dy = Math.max(0, Math.abs(camera.y - node.height) - node.size * 0.3);
        const distance = Math.hypot(dx, dz, dy);
        const f = this.focus;
        if (f) {
            const fx = Math.max(node.x0 - f.x, 0, f.x - (node.x0 + node.size));
            const fz = Math.max(node.z0 - f.z, 0, f.z - (node.z0 + node.size));
            // (as if 6x closer: its surveyed ridges and gullies, a point every
            // 10 m from 5 km away, 20 m from Gornergrat)
            if (Math.hypot(fx, fz) < f.radius) return distance / 6;
        }
        return distance;
    }

    private visit(node: TerrainNode, camera: pc.Vec3) {
        node.lastUsed = this.frame;
        const wantsDetail = node.size > this.leafSize(node) && this.distance(node, camera) < node.size * SPLIT_DISTANCE;
        if (wantsDetail) {
            if (!node.children) {
                const half = node.size / 2;
                node.children = [
                    this.makeNode(node.x0, node.z0, half), this.makeNode(node.x0 + half, node.z0, half),
                    this.makeNode(node.x0, node.z0 + half, half), this.makeNode(node.x0 + half, node.z0 + half, half)
                ];
            }
            // Only switch to the smaller squares once all four are ready
            if (node.children.every(child => child.entity)) {
                for (const child of node.children) this.visit(child, camera);
                return;
            }
            for (const child of node.children) {
                child.lastUsed = this.frame;
                if (!child.entity && !child.queued) { child.queued = true; this.queue.push(child); }
            }
        }
        if (node.entity) this.shown.add(node);
        else if (!node.queued) { node.queued = true; this.queue.push(node); }
    }

    // The smallest a square gets here (smaller on the moguls, smaller
    // still on a park's kickers and ramps: a point every 31 cm, so a
    // kicker's lip is a sharp edge of the snow itself)
    private leafSize(node: TerrainNode): number {
        const over = (f: { minX: number; maxX: number; minZ: number; maxZ: number }) =>
            node.x0 < f.maxX && node.x0 + node.size > f.minX && node.z0 < f.maxZ && node.z0 + node.size > f.minZ;
        if (this.ground.fineAreas.some(over)) return LEAF_SIZE / 8;
        if (this.ground.moguls.some(over)) return LEAF_SIZE / 4;
        return LEAF_SIZE;
    }

    private onMoguls(node: TerrainNode): boolean {
        return this.ground.moguls.some(f => node.x0 < f.maxX && node.x0 + node.size > f.minX && node.z0 < f.maxZ && node.z0 + node.size > f.minZ);
    }

    private unbuild(node: TerrainNode) {
        if (node.children) for (const child of node.children) this.unbuild(child);
        node.children = null;
        // (half built and no longer wanted: dropped)
        if (this.making?.node === node) { this.making = null; node.queued = false; }
        if (node.entity) {
            node.entity.render!.meshInstances.forEach(m => m.mesh?.destroy());
            node.entity.destroy();
            node.entity = null;
        }
        this.built.delete(node);
    }

    // ---------- BUILDING ONE SQUARE ----------

    // (a few rows of points at a time)
    private *build(node: TerrainNode): Generator<void, void, void> {
        const ground = this.ground;
        const n = POINTS;
        const spacing = node.size / (n - 1);
        // Small bumps only where points are close enough to show them
        const detailed = spacing <= 5;
        // (moguls only where the points are close enough to draw them
        // round; a little of them on the 2.5 m squares, none further out)
        const moguls = spacing <= 0.7 ? 1 : spacing <= 1.3 ? 0.8 : spacing <= 2.6 ? 0.4 : 0;
        const heightAt = detailed
            ? (x: number, z: number) => ground.snowHeight(x, z, moguls)
            : (x: number, z: number) => ground.landHeight(x, z) + ground.builtAt(x, z);

        // Heights with a ring of extra points around (for the lighting)
        // (no point past the edge of the map: those there all stop on it)
        const ring = n + 2;
        const heights = new Float32Array(ring * ring);
        const { maxX, maxZ } = this.extent;
        const xAt = (i: number) => Math.min(maxX - 0.01, node.x0 + i * spacing);
        const zAt = (j: number) => Math.min(maxZ - 0.01, node.z0 + j * spacing);
        for (let j = 0; j < ring; j++) {
            for (let i = 0; i < ring; i++) {
                heights[j * ring + i] = heightAt(xAt(i - 1), zAt(j - 1));
            }
            if (j % 4 === 3) yield;
        }

        const skirt = (n - 1) * 4;
        const count = n * n + skirt;
        const positions = new Float32Array(count * 3);
        const normals = new Float32Array(count * 3);
        const tangents = new Float32Array(count * 4);
        const uv0 = new Float32Array(count * 2);
        const uv1 = new Float32Array(count * 2);
        const colors = new Uint8Array(count * 4);

        for (let j = 0; j < n; j++) {
            for (let i = 0; i < n; i++) {
                const v = j * n + i;
                const x = xAt(i), z = zAt(j);
                const y = heights[(j + 1) * ring + i + 1];
                positions[v * 3] = x; positions[v * 3 + 1] = y; positions[v * 3 + 2] = z;

                // Normal from the neighbours' heights
                const hx = heights[(j + 1) * ring + i + 2] - heights[(j + 1) * ring + i];
                const hz = heights[(j + 2) * ring + i + 1] - heights[j * ring + i + 1];
                const wx = Math.max(0.01, xAt(i + 1) - xAt(i - 1)), wz = Math.max(0.01, zAt(j + 1) - zAt(j - 1));
                let nx = -hx / wx, ny = 1, nz = -hz / wz;
                const length = Math.hypot(nx, ny, nz);
                nx /= length; ny /= length; nz /= length;
                normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz;

                // Groomed? (only checked where the squares are fine enough
                // to show a piste's edge; further away the mask is used)
                let groomed = 0, u1 = x / 4, w1 = z / 4, tx = 1, tz = 0;
                if (spacing <= 10) {
                    const hit = ground.pisteHit(x, z);
                    if (hit && hit.shape.groomed) {
                        groomed = hit.coverage;
                        if (!hit.shape.piste.area) {
                            // the corduroy lines run down the piste
                            u1 = hit.across / 4;
                            w1 = hit.along / 4;
                            tx = -hit.dirZ; tz = hit.dirX;
                        }
                    }
                } else {
                    groomed = ground.groomedAmount(x, z);
                }
                // (a mogul field: skied-off packed snow, marked in red: see terrainMaterial.ts)
                const mogul = spacing <= 10 ? ground.mogulRun(x, z) : 0;
                groomed = Math.max(groomed, mogul);
                uv0[v * 2] = x / 8; uv0[v * 2 + 1] = z / 8;
                uv1[v * 2] = u1; uv1[v * 2 + 1] = w1;

                // Tangent: along the texture's u direction, flat on the surface
                const along = tx * nx + tz * nz;
                let ttx = tx - nx * along, tty = -ny * along, ttz = tz - nz * along;
                const tl = Math.hypot(ttx, tty, ttz) || 1;
                ttx /= tl; tty /= tl; ttz /= tl;
                tangents[v * 4] = ttx; tangents[v * 4 + 1] = tty; tangents[v * 4 + 2] = ttz;
                // (the texture's v direction is "down the piste" / +z)
                const bx = ny * ttz - nz * tty, bz = nx * tty - ny * ttx;
                const vx = tx === 1 ? 0 : -tz, vz = tx === 1 ? 1 : tx;
                tangents[v * 4 + 3] = bx * vx + bz * vz >= 0 ? 1 : -1;

                // (rock comes from the macro rock map; red: less = moguls; green: less = snow
                // streaks in the gullies of a high rock face)
                // (blue: less = a frozen lake's ice, see terrainMaterial.ts)
                colors[v * 4] = Math.round(255 * (1 - mogul));
                colors[v * 4 + 2] = Math.round(255 * (1 - ground.lakeIce(x, z)));
                colors[v * 4 + 1] = Math.round(255 * (1 - ground.faceSnow(x, z)));
                colors[v * 4 + 3] = Math.round(groomed * 255);
            }
            if (j % 8 === 7) yield;
        }

        // Skirt: a copy of the edge points, hanging down
        const edge: number[] = [];
        for (let i = 0; i < n - 1; i++) edge.push(i);                       // top, left to right
        for (let j = 0; j < n - 1; j++) edge.push(j * n + n - 1);           // right, top to bottom
        for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);         // bottom, right to left
        for (let j = n - 1; j > 0; j--) edge.push(j * n);                   // left, bottom to top
        const drop = spacing * 0.8 + 1;
        edge.forEach((source, k) => {
            const v = n * n + k;
            positions.copyWithin(v * 3, source * 3, source * 3 + 3);
            positions[v * 3 + 1] -= drop;
            normals.copyWithin(v * 3, source * 3, source * 3 + 3);
            tangents.copyWithin(v * 4, source * 4, source * 4 + 4);
            uv0.copyWithin(v * 2, source * 2, source * 2 + 2);
            uv1.copyWithin(v * 2, source * 2, source * 2 + 2);
            colors.copyWithin(v * 4, source * 4, source * 4 + 4);
        });

        const indices = new Uint16Array(((n - 1) * (n - 1) + skirt) * 6);
        let k = 0;
        for (let j = 0; j < n - 1; j++) {
            for (let i = 0; i < n - 1; i++) {
                const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
                // (split each square along the diagonal that suits the slope)
                indices[k++] = a; indices[k++] = c; indices[k++] = b;
                indices[k++] = b; indices[k++] = c; indices[k++] = d;
            }
        }
        for (let e = 0; e < skirt; e++) {
            const top0 = edge[e], top1 = edge[(e + 1) % skirt];
            const low0 = n * n + e, low1 = n * n + (e + 1) % skirt;
            // (wound so they face outwards)
            indices[k++] = top0; indices[k++] = top1; indices[k++] = low0;
            indices[k++] = top1; indices[k++] = low1; indices[k++] = low0;
        }

        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(positions);
        mesh.setNormals(normals);
        mesh.setVertexStream(pc.SEMANTIC_TANGENT, tangents, 4);
        mesh.setUvs(0, uv0);
        mesh.setUvs(1, uv1);
        mesh.setColors32(colors);
        mesh.setIndices(indices);
        mesh.update();

        const entity = new pc.Entity('Terrain square');
        const instance = new pc.MeshInstance(mesh, this.material);
        entity.addComponent('render', {
            meshInstances: [instance],
            // only nearby ground casts shadows (on the skier, trees...):
            // the smallest squares, which already cover the sun's shadow
            // reach (~400 m). (Bigger squares casting too cost hundreds
            // of draws a frame for nothing; the mountains' own big
            // shadows are drawn separately, see sunShadows.ts)
            // (but not the mogul runs: the sun's shadow map is far too
            // coarse for metre-high bumps, they'd shade themselves in
            // jagged streaks; their shape still shades them)
            castShadows: spacing <= DRAWN_SPACING && !this.onMoguls(node),
            receiveShadows: true
        });
        entity.enabled = false;
        this.root.addChild(entity);
        node.entity = entity;
        this.built.add(node);
    }
}
