import * as pc from 'playcanvas';
import { app } from '../engine';
import { createTreeKit } from '../trees';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { TreeKit, TreePlacement } from '../trees';
import { setTrunkFinder } from '../world/obstacles';
import type { TreeTrunk } from '../world/obstacles';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// REAL FORESTS
//
// OpenStreetMap knows where the forests are (outlines). They are painted
// into a "forest density" map (one value per 10 m), with clearings cut
// out where the real world has them: pistes, lift lines, buildings,
// lakes and cliffs too steep for trees.
//
// Trees are then planted in 100 m squares around the camera and removed
// again behind it (a real resort has hundreds of thousands of trees:
// far too many to keep all at once). Further away than that, the
// terrain itself is tinted dark where the forest is (see macroMaps.ts).
// --------------------------------------------------

const CELL = 100;                   // metres per forest square
const TREE_SPACING = 6.5;           // average gap between trees
const DRAW_DISTANCE = 2600;         // trees further than this: only the terrain tint
const NEAR_DISTANCE = 90;           // closer than this: full 3D trees
const SHADOW_DISTANCE = 450;        // trees closer than this cast shadows
const BUILD_BUDGET_MS = 4;
const GROUP = 4;                    // far away, 4 x 4 squares (400 m) are drawn as one...
const GROUP_FROM = 700;             // ...when the whole group is further than this
const TRUNK_RADIUS = 0.3;
const HOUSE_GAP = 2;               // m: no tree closer to a wall than this
const LIFT_CLEARING = 11;           // metres cleared each side of a lift line
const PISTE_CLEARING = 6;           // extra metres beyond a piste's edge

interface ForestCell {
    trees: TreePlacement[];
    far: pc.Entity | null;
    near: pc.Entity | null;
    shadows: boolean;
    empty: boolean;             // no trees here
}

export class ResortForest {
    readonly density: Float32Array;     // per terrain grid point, 0..1
    private readonly ground: ResortGround;
    private kit: TreeKit | null = null;
    private readonly cells = new Map<number, ForestCell>();
    // far groups of squares, drawn as one (see update)
    private readonly groups = new Map<number, { entity: pc.Entity | null; empty: boolean }>();
    private readonly root = new pc.Entity('Forests');

    private houses: Map<number, Point[][]> | null = null;      // the buildings' outlines, by 50 m square

    constructor(ground: ResortGround) {
        this.ground = ground;
        this.density = this.paintDensity();
        app.root.addChild(this.root);
        setTrunkFinder((x, z, radius) => this.trunkAt(x, z, radius));
    }

    // ---------- WHERE THE FOREST IS ----------

    private paintDensity(): Float32Array {
        const ground = this.ground;
        const g = ground.resort.terrain;
        const { columns, rows, spacing } = g;
        const density = new Float32Array(columns * rows);

        // Fill an outline into the grid (row by row: where does each row
        // of grid points cross the outline?)
        const fill = (outline: Point[], value: number) => {
            let minZ = Infinity, maxZ = -Infinity;
            for (const p of outline) { minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
            const r0 = Math.max(0, Math.ceil((minZ - g.minZ) / spacing));
            const r1 = Math.min(rows - 1, Math.floor((maxZ - g.minZ) / spacing));
            for (let r = r0; r <= r1; r++) {
                const z = g.minZ + r * spacing;
                const xs: number[] = [];
                for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
                    const [x1, z1] = outline[i], [x2, z2] = outline[j];
                    if ((z1 > z) !== (z2 > z)) xs.push(x1 + (z - z1) / (z2 - z1) * (x2 - x1));
                }
                xs.sort((a, b) => a - b);
                for (let k = 0; k + 1 < xs.length; k += 2) {
                    const c0 = Math.max(0, Math.ceil((xs[k] - g.minX) / spacing));
                    const c1 = Math.min(columns - 1, Math.floor((xs[k + 1] - g.minX) / spacing));
                    for (let c = c0; c <= c1; c++) density[r * columns + c] = value;
                }
            }
        };
        for (const forest of ground.resort.forests) {
            fill(forest.outer, 1);
            for (const hole of forest.holes) fill(hole, 0);
        }
        for (const lake of ground.resort.water) fill(lake.outer, 0);
        for (const building of ground.resort.buildings) fill(building.outline, 0);

        // Clearings: lift lines...
        const clear = (a: Point, b: Point, radius: number) => {
            const reach = Math.ceil(radius / spacing) + 1;
            const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
            for (let d = 0; d <= length; d += spacing / 2) {
                const t = length ? d / length : 0;
                const cx = Math.round((a[0] + (b[0] - a[0]) * t - g.minX) / spacing);
                const cz = Math.round((a[1] + (b[1] - a[1]) * t - g.minZ) / spacing);
                for (let r = cz - reach; r <= cz + reach; r++) {
                    for (let c = cx - reach; c <= cx + reach; c++) {
                        if (r < 0 || c < 0 || r >= rows || c >= columns) continue;
                        const px = g.minX + c * spacing, pz = g.minZ + r * spacing;
                        if (distanceToSegment(px, pz, a, b) < radius) density[r * columns + c] = 0;
                    }
                }
            }
        };
        for (const lift of ground.resort.lifts) {
            if (lift.underground) continue;
            for (let i = 1; i < lift.points.length; i++) clear(lift.points[i - 1], lift.points[i], LIFT_CLEARING);
        }

        // ...pistes (and ski routes), and faces too steep for trees
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < columns; c++) {
                const i = r * columns + c;
                if (density[i] === 0) continue;
                const x = g.minX + c * spacing, z = g.minZ + r * spacing;
                if (ground.pisteHit(x, z) || ground.pisteHit(x + PISTE_CLEARING, z) || ground.pisteHit(x - PISTE_CLEARING, z) ||
                    ground.pisteHit(x, z + PISTE_CLEARING) || ground.pisteHit(x, z - PISTE_CLEARING)) {
                    density[i] = 0;
                    continue;
                }
                const h = g.heights;
                const hx = (h[i + (c < columns - 1 ? 1 : 0)] - h[i - (c > 0 ? 1 : 0)]) / (2 * spacing);
                const hz = (h[i + (r < rows - 1 ? columns : 0)] - h[i - (r > 0 ? columns : 0)]) / (2 * spacing);
                const steepness = Math.hypot(hx, hz);
                if (steepness > 1.1) density[i] = 0;                       // > ~48°: cliffs
                else if (steepness > 0.8) density[i] *= (1.1 - steepness) / 0.3;
            }
        }
        return density;
    }

    densityAt(x: number, z: number): number {
        const g = this.ground.resort.terrain;
        const fc = (x - g.minX) / g.spacing, fr = (z - g.minZ) / g.spacing;
        if (fc < 0 || fr < 0 || fc >= g.columns - 1 || fr >= g.rows - 1) return 0;
        const c = Math.floor(fc), r = Math.floor(fr), tc = fc - c, tr = fr - r;
        const d = this.density, i = r * g.columns + c;
        return (d[i] * (1 - tc) + d[i + 1] * tc) * (1 - tr) + (d[i + g.columns] * (1 - tc) + d[i + g.columns + 1] * tc) * tr;
    }

    // ---------- PLANTING ----------
    // The same square always gets the same trees (its own random numbers)

    private key(cx: number, cz: number): number {
        return (cz + 10000) * 20000 + (cx + 10000);
    }

    private plant(cx: number, cz: number): TreePlacement[] {
        let seed = (cx * 73856093) ^ (cz * 19349663) ^ 0x5bd1e995;
        const random = () => {
            seed = (seed + 0x6d2b79f5) | 0;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const trees: TreePlacement[] = [];
        const steps = Math.round(CELL / TREE_SPACING);
        for (let j = 0; j < steps; j++) {
            for (let i = 0; i < steps; i++) {
                const x = cx * CELL + (i + 0.15 + random() * 0.7) * TREE_SPACING;
                const z = cz * CELL + (j + 0.15 + random() * 0.7) * TREE_SPACING;
                const density = this.densityAt(x, z);
                const keep = random();
                // Real forests grow in clumps with glades between them
                const clumped = density * (0.25 + 1.05 * clumpiness(x, z));
                if (density <= 0.05 || keep > clumped * 0.85) continue;
                const y = this.ground.surfaceHeight(x, z);
                // near the tree line the trees get smaller and sparser
                const altitude = Math.max(0, Math.min(1, (y - 1900) / 450));
                if (keep > clumped * 0.85 * (1 - altitude * 0.45)) continue;

                // Which tree, by altitude (as around Zermatt): spruces in
                // the valley, larches on the middle slopes, Swiss stone
                // pines up to the tree line
                const spruceShare = Math.max(0, Math.min(0.8, (2100 - y) / 450));
                const pineShare = Math.max(0, Math.min(0.6, (y - 1850) / 420));
                const pick = random();
                const species: TreePlacement['species'] = pick < spruceShare
                    ? (random() < 0.1 ? 'fir' : 'spruce')
                    : pick < spruceShare + pineShare ? 'pine' : 'larch';

                // Young and old trees side by side
                const age = random();
                let size = age < 0.18 ? 0.3 + random() * 0.3 : 0.7 + random() * 0.75;
                size *= 1 - altitude * 0.3;
                let stretch = 0.9 + random() * 0.35;
                if (species === 'larch') stretch = 1.05 + random() * 0.3;           // tall and slender
                if (species === 'pine') { stretch = 0.62 + random() * 0.25; size *= 0.95; }   // low and bushy
                const angle = random() * 360;
                // (never up through a house, or against its wall)
                if (this.byHouse(x, z)) continue;
                trees.push({
                    x, z, y: y - 0.3,
                    size,
                    stretch,
                    angle,
                    variant: 0,
                    species
                });
            }
        }
        return trees;
    }

    // Inside a building, or within HOUSE_GAP of its walls? (The map above
    // is too coarse for that: a house can fit between its points)
    private byHouse(x: number, z: number): boolean {
        if (!this.houses) {
            this.houses = new Map();
            for (const { outline } of this.ground.resort.buildings) {
                const xs = outline.map(p => p[0]), zs = outline.map(p => p[1]);
                const c1 = Math.floor((Math.max(...xs) + HOUSE_GAP) / 50), r1 = Math.floor((Math.max(...zs) + HOUSE_GAP) / 50);
                for (let c = Math.floor((Math.min(...xs) - HOUSE_GAP) / 50); c <= c1; c++) {
                    for (let r = Math.floor((Math.min(...zs) - HOUSE_GAP) / 50); r <= r1; r++) {
                        const k = this.key(c, r), list = this.houses.get(k);
                        if (list) list.push(outline); else this.houses.set(k, [outline]);
                    }
                }
            }
        }
        for (const outline of this.houses.get(this.key(Math.floor(x / 50), Math.floor(z / 50))) ?? []) {
            let inside = false;
            for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
                const [x1, z1] = outline[i], [x2, z2] = outline[j];
                if (distanceToSegment(x, z, outline[i], outline[j]) < HOUSE_GAP) return true;
                if ((z1 > z) !== (z2 > z) && x < (x2 - x1) * (z - z1) / (z2 - z1) + x1) inside = !inside;
            }
            if (inside) return true;
        }
        return false;
    }

    private cell(cx: number, cz: number): ForestCell {
        const key = this.key(cx, cz);
        let cell = this.cells.get(key);
        if (!cell) {
            const trees = this.plant(cx, cz);
            cell = { trees, far: null, near: null, shadows: false, empty: trees.length === 0 };
            this.cells.set(key, cell);
        }
        return cell;
    }

    // ---------- TREES TO BUMP INTO ----------

    private trunkAt(x: number, z: number, radius: number): TreeTrunk | null {
        if (this.densityAt(x, z) <= 0 && this.densityAt(x + 4, z) <= 0 && this.densityAt(x - 4, z) <= 0) return null;
        const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
        for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
                const ox = x - (cx + dx) * CELL, oz = z - (cz + dz) * CELL;
                if (ox < -4 || oz < -4 || ox > CELL + 4 || oz > CELL + 4) continue;
                for (const tree of this.cell(cx + dx, cz + dz).trees) {
                    const trunk = TRUNK_RADIUS * tree.size;
                    if (Math.hypot(x - tree.x, z - tree.z) < trunk + radius) return { x: tree.x, z: tree.z, radius: trunk };
                }
            }
        }
        return null;
    }

    // ---------- EVERY FRAME ----------

    // Trees share the mountains' shadows (see terrainMaterial.ts)
    // (the trees' shapes and pictures, ahead of time)
    growTrees() {
        this.kit ??= createTreeKit();
    }

    useMountainLight(macro: MacroMaps) {
        const kit = this.kit ??= createTreeKit();
        kit.materials.forEach((material, i) => applyMountainLight(material, macro, kit.farFlags[i]));
    }

    update(camera: pc.Vec3) {
        const kit = this.kit ??= createTreeKit();
        const reach = Math.ceil(DRAW_DISTANCE / CELL);
        const ccx = Math.floor(camera.x / CELL), ccz = Math.floor(camera.z / CELL);
        const distanceTo = (cx: number, cz: number) => {
            const dx = Math.max(cx * CELL - camera.x, 0, camera.x - (cx + 1) * CELL);
            const dz = Math.max(cz * CELL - camera.z, 0, camera.z - (cz + 1) * CELL);
            return Math.hypot(dx, dz);
        };

        // Far away, a group of 4 x 4 squares is drawn as one: one draw per
        // kind of tree instead of sixteen. (Drawing every 100 m square on
        // its own, ~2000 draws a frame from the village, was what made the
        // game slow.) The squares close by are drawn one by one as before
        // (full trees close up, shadows).
        const span = CELL * GROUP;
        const groupDistance = (gx: number, gz: number) => {
            const dx = Math.max(gx * span - camera.x, 0, camera.x - (gx + 1) * span);
            const dz = Math.max(gz * span - camera.z, 0, camera.z - (gz + 1) * span);
            return Math.hypot(dx, dz);
        };
        const grouped = (cx: number, cz: number) =>
            groupDistance(Math.floor(cx / GROUP), Math.floor(cz / GROUP)) > GROUP_FROM;
        const start = performance.now();
        const greach = Math.ceil(DRAW_DISTANCE / span) + 1;
        const gcx = Math.floor(camera.x / span), gcz = Math.floor(camera.z / span);
        const groupsWanted: [number, number, number][] = [];
        for (let gz = gcz - greach; gz <= gcz + greach; gz++) {
            for (let gx = gcx - greach; gx <= gcx + greach; gx++) {
                const distance = groupDistance(gx, gz);
                if (distance <= GROUP_FROM || distance > DRAW_DISTANCE) continue;
                const group = this.groups.get(this.key(gx, gz));
                if (!group) groupsWanted.push([distance, gx, gz]);
            }
        }
        groupsWanted.sort((a, b) => a[0] - b[0]);
        for (const [, gx, gz] of groupsWanted) {
            if (performance.now() - start > BUILD_BUDGET_MS / 2) break;
            const trees: TreePlacement[] = [];
            for (let cz = gz * GROUP; cz < (gz + 1) * GROUP; cz++) {
                for (let cx = gx * GROUP; cx < (gx + 1) * GROUP; cx++) {
                    const cell = this.cell(cx, cz);
                    for (const tree of cell.trees) trees.push(tree);
                }
            }
            const entity = trees.length ? this.entity(trees, kit, false, false) : null;
            this.groups.set(this.key(gx, gz), { entity, empty: !entity });
            // the group's own squares aren't needed now
            for (let cz = gz * GROUP; cz < (gz + 1) * GROUP; cz++) {
                for (let cx = gx * GROUP; cx < (gx + 1) * GROUP; cx++) {
                    const cell = this.cells.get(this.key(cx, cz))!;
                    cell.far?.destroy(); cell.far = null;
                    cell.near?.destroy(); cell.near = null;
                }
            }
        }
        const groupReady = (cx: number, cz: number) => {
            const group = this.groups.get(this.key(Math.floor(cx / GROUP), Math.floor(cz / GROUP)));
            return group !== undefined;
        };

        // Squares that need building, closest first
        const wanted: [number, number, number][] = [];
        for (let cz = ccz - reach; cz <= ccz + reach; cz++) {
            for (let cx = ccx - reach; cx <= ccx + reach; cx++) {
                const distance = distanceTo(cx, cz);
                if (distance > DRAW_DISTANCE) continue;
                // (drawn by its group; until that's built, by itself)
                if (grouped(cx, cz) && groupReady(cx, cz)) continue;
                const existing = this.cells.get(this.key(cx, cz));
                if (existing?.empty) continue;
                const needsNear = distance < NEAR_DISTANCE;
                const needsShadows = distance < SHADOW_DISTANCE;
                if (existing && existing.far && (!needsNear || existing.near) && existing.shadows === needsShadows) {
                    if (existing.near) existing.near.enabled = needsNear;
                    if (existing.far) existing.far.enabled = !needsNear || !existing.near;
                    continue;
                }
                wanted.push([distance, cx, cz]);
            }
        }
        wanted.sort((a, b) => a[0] - b[0]);
        for (const [distance, cx, cz] of wanted) {
            if (performance.now() - start > BUILD_BUDGET_MS) break;
            const cell = this.cell(cx, cz);
            if (cell.empty) continue;
            const shadows = distance < SHADOW_DISTANCE;
            if (!cell.far || cell.shadows !== shadows) {
                cell.far?.destroy();
                cell.far = this.entity(cell.trees, kit, false, shadows);
                cell.shadows = shadows;
            }
            if (distance < NEAR_DISTANCE && !cell.near) cell.near = this.entity(cell.trees, kit, true, true);
            if (cell.near) cell.near.enabled = distance < NEAR_DISTANCE;
            cell.far.enabled = !(distance < NEAR_DISTANCE && cell.near);
        }

        // A group that's come close: thrown away once its squares are
        // drawn one by one again (and when far behind)
        for (const [key, group] of this.groups) {
            const gx = (key % 20000) - 10000, gz = Math.floor(key / 20000) - 10000;
            const distance = groupDistance(gx, gz);
            if (distance > DRAW_DISTANCE + 300) {
                group.entity?.destroy();
                this.groups.delete(key);
            } else if (distance <= GROUP_FROM) {
                let ready = true;
                for (let cz = gz * GROUP; cz < (gz + 1) * GROUP && ready; cz++) {
                    for (let cx = gx * GROUP; cx < (gx + 1) * GROUP && ready; cx++) {
                        if (distanceTo(cx, cz) > DRAW_DISTANCE) continue;
                        const cell = this.cells.get(this.key(cx, cz));
                        if (!cell || (!cell.empty && !cell.far)) ready = false;
                    }
                }
                if (ready) {
                    group.entity?.destroy();
                    this.groups.delete(key);
                }
            }
        }

        // Remove squares far behind
        for (const [key, cell] of this.cells) {
            const cx = (key % 20000) - 10000, cz = Math.floor(key / 20000) - 10000;
            const distance = distanceTo(cx, cz);
            if (distance > DRAW_DISTANCE + 300) {
                cell.far?.destroy();
                cell.near?.destroy();
                this.cells.delete(key);
            } else if (cell.near && distance > NEAR_DISTANCE * 2) {
                cell.near.destroy();
                cell.near = null;
                if (cell.far) cell.far.enabled = true;
            }
        }
    }

    private entity(trees: TreePlacement[], kit: TreeKit, near: boolean, shadows: boolean): pc.Entity {
        const matrix = new pc.Mat4(), position = new pc.Vec3(), rotation = new pc.Quat(), scale = new pc.Vec3();
        const perShape: number[][] = Array.from({ length: kit.variants }, () => []);
        const perFar: number[][] = Array.from({ length: kit.farVariants }, () => []);
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (const tree of trees) {
            position.set(tree.x, tree.y, tree.z);
            rotation.setFromEulerAngles(0, tree.angle, 0);
            scale.set(tree.size, tree.size * tree.stretch, tree.size);
            matrix.setTRS(position, rotation, scale);
            const list = near ? perShape[kit.shapeOf(tree)] : perFar[kit.farOf(tree)];
            for (let i = 0; i < 16; i++) list.push(matrix.data[i]);
            minX = Math.min(minX, tree.x); maxX = Math.max(maxX, tree.x);
            minZ = Math.min(minZ, tree.z); maxZ = Math.max(maxZ, tree.z);
            minY = Math.min(minY, tree.y); maxY = Math.max(maxY, tree.y + kit.height * 2);
        }
        const entity = new pc.Entity('Forest square');
        entity.addComponent('render', {
            meshInstances: near
                ? perShape.map((m, v) => m.length ? kit.instanced(kit.nearMeshes[v], kit.nearMaterials[v], m) : null)
                    .filter((m): m is pc.MeshInstance => m !== null)
                : perFar.map((m, v) => m.length ? kit.instanced(kit.farMeshes[v], kit.farMaterials[v], m) : null)
                    .filter((m): m is pc.MeshInstance => m !== null),
            castShadows: shadows
        });
        entity.render!.customAabb = new pc.BoundingBox(
            new pc.Vec3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2),
            new pc.Vec3((maxX - minX) / 2 + 6, (maxY - minY) / 2 + 2, (maxZ - minZ) / 2 + 6)
        );
        this.root.addChild(entity);
        return entity;
    }
}

// 0..1 smooth patchiness (two sizes of blotches, the same everywhere
// every time): high in the clumps, low in the glades between them
function clumpiness(x: number, z: number): number {
    const a = Math.sin(x * 0.021 + Math.sin(z * 0.017) * 1.8) * Math.sin(z * 0.019 + Math.sin(x * 0.013) * 1.6);
    const b = Math.sin(x * 0.067 + z * 0.031) * Math.sin(z * 0.071 - x * 0.027);
    return Math.max(0, Math.min(1, 0.5 + 0.55 * a + 0.25 * b));
}

function distanceToSegment(x: number, z: number, a: Point, b: Point): number {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const length2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / length2));
    return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}
