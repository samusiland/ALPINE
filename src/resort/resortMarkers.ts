import * as pc from 'playcanvas';
import { app } from '../engine';
import { addObstacle } from '../world/obstacles';
import type { Difficulty } from '../world/maps';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import { halfAt, type ResortGround, type PisteShape } from './resortGround.ts';

// --------------------------------------------------
// PISTE MARKERS (Swiss style)
// In Switzerland every piste is lined with poles about 2 m tall in the
// piste's colour. The poles on the RIGHT side (looking downhill) have an
// orange top, so in fog you always know which side of the piste you're on.
// Ungroomed ski routes have yellow poles.
//
// Here: a pole every 40 m along both edges of every piste, just outside
// the snow the groomers prepare, and down the sides of the wide slopes
// (in the colour of the run that goes down them there). Poles are grouped into 400 m squares and
// only drawn within 1.5 km (they're too thin to see further away).
// You can hit them, like real ones.
// --------------------------------------------------

const SPACING = 40;             // metres between poles along a piste
const OUTSIDE = 1.5;            // metres outside the piste edge
const APART = 16;               // ...a wide slope's: no closer to another pole than this
const SLED_OUTSIDE = 3.5;       // ...a sled run's: past its snow walls (resortGround.ts)
const POLE_HEIGHT = 2.0;
const POLE_RADIUS = 0.028;
const ORANGE_TOP = 0.3;         // metres of orange at the top (right side)
const SIDES = 6;                // the round pole is drawn with 6 sides
const CELL = 400;
const DRAW_DISTANCE = 1500;

type RGB = [number, number, number];
const POLE_COLORS: Record<Difficulty, RGB> = {
    green: [0.1, 0.5, 0.2],
    blue: [0.05, 0.22, 0.75],
    red: [0.78, 0.06, 0.05],
    black: [0.03, 0.03, 0.03],
    park: [0.95, 0.45, 0.05],
    route: [0.98, 0.78, 0.05],
    sled: [0.5, 0.2, 0.68]
};
const ORANGE: RGB = [1.0, 0.38, 0.02];

const NEAR_CAMERA_FADE = `
uniform float material_opacity;
uniform float material_alphaDitherScale;
void getOpacity() {
    dAlpha = smoothstep(2.0, 3.5, distance(vPositionW, view_position));
}
`;

class PoleMesh {
    positions: number[] = [];
    normals: number[] = [];
    colors: number[] = [];
    indices: number[] = [];

    // One round pole from y0 to y1 (a bar of colour), plus a cap on top
    segment(x: number, z: number, y0: number, y1: number, color: RGB, cap: boolean) {
        const first = this.positions.length / 3;
        for (let k = 0; k <= SIDES; k++) {
            const a = (k / SIDES) * Math.PI * 2;
            const nx = Math.cos(a), nz = Math.sin(a);
            for (const y of [y0, y1]) {
                this.positions.push(x + nx * POLE_RADIUS, y, z + nz * POLE_RADIUS);
                this.normals.push(nx, 0, nz);
                this.colors.push(color[0] * 255, color[1] * 255, color[2] * 255, 255);
            }
        }
        for (let k = 0; k < SIDES; k++) {
            const a = first + k * 2;
            this.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
        if (cap) {
            const centre = this.positions.length / 3;
            this.positions.push(x, y1, z);
            this.normals.push(0, 1, 0);
            this.colors.push(color[0] * 255, color[1] * 255, color[2] * 255, 255);
            for (let k = 0; k < SIDES; k++) {
                const a = (k / SIDES) * Math.PI * 2, b = ((k + 1) / SIDES) * Math.PI * 2;
                const i = this.positions.length / 3;
                this.positions.push(x + Math.cos(a) * POLE_RADIUS, y1, z + Math.sin(a) * POLE_RADIUS);
                this.positions.push(x + Math.cos(b) * POLE_RADIUS, y1, z + Math.sin(b) * POLE_RADIUS);
                this.normals.push(0, 1, 0, 0, 1, 0);
                this.colors.push(color[0] * 255, color[1] * 255, color[2] * 255, 255, color[0] * 255, color[1] * 255, color[2] * 255, 255);
                this.indices.push(centre, i + 1, i);
            }
        }
    }

    toMesh(): pc.Mesh {
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(this.positions);
        mesh.setNormals(this.normals);
        mesh.setColors32(this.colors);
        mesh.setIndices(this.indices);
        mesh.update();
        return mesh;
    }
}

export class PisteMarkers {
    private readonly cells: { entity: pc.Entity; x: number; z: number }[] = [];

    constructor(ground: ResortGround, macro: MacroMaps) {
        const material = new pc.StandardMaterial();
        material.useMetalness = true;
        material.metalness = 0;
        material.gloss = 0.55;          // smooth plastic
        material.diffuseVertexColor = true;
        // A pole right next to the camera would fill the screen: those
        // within a few metres of it simply aren't drawn
        material.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('opacityPS', NEAR_CAMERA_FADE);
        material.alphaTest = 0.5;
        applyMountainLight(material, macro);

        const meshes = new Map<string, PoleMesh>();
        const placed = new Map<string, [number, number][]>();
        const square = (x: number, z: number) => `${Math.floor(x / APART)},${Math.floor(z / APART)}`;
        const poleNear = (x: number, z: number) => {
            for (const dx of [-APART, 0, APART]) for (const dz of [-APART, 0, APART]) {
                if (placed.get(square(x + dx, z + dz))?.some(([px, pz]) => Math.hypot(px - x, pz - z) < APART)) return true;
            }
            return false;
        };
        const add = (x: number, z: number, color: RGB, right: boolean) => {
            // not in the middle of another piste, and not in a building
            if (ground.groomedAmount(x, z) > 0.5 && ground.pisteHit(x, z)?.coverage === 1) return;
            if (!ground.hasRoom(x, z)) return;
            const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
            let mesh = meshes.get(key);
            if (!mesh) meshes.set(key, mesh = new PoleMesh());
            const y = ground.surfaceHeight(x, z) - 0.3;     // pushed into the snow
            const top = y + 0.3 + POLE_HEIGHT;
            if (right) {
                mesh.segment(x, z, y, top - ORANGE_TOP, color, false);
                mesh.segment(x, z, top - ORANGE_TOP, top, ORANGE, true);
            } else {
                mesh.segment(x, z, y, top, color, true);
            }
            addObstacle(x, z, 0.12, 'A PISTE POLE');
            const spot = square(x, z), there = placed.get(spot);
            if (there) there.push([x, z]); else placed.set(spot, [[x, z]]);
        };

        for (const shape of ground.shapes) {
            if (shape.piste.area || shape.points.length < 2) continue;
            this.lineShape(ground, shape, add);
        }
        for (const shape of ground.shapes) {
            if (shape.piste.area) this.slopeShape(ground, shape, (x, z, color, right) => { if (!poleNear(x, z)) add(x, z, color, right); });
        }

        console.log(`ALPINE: ${[...placed.values()].reduce((n, list) => n + list.length, 0)} piste poles`);

        for (const [key, mesh] of meshes) {
            const [cx, cz] = key.split(',').map(Number);
            const entity = new pc.Entity('Piste poles');
            entity.addComponent('render', {
                meshInstances: [new pc.MeshInstance(mesh.toMesh(), material)],
                castShadows: true,
                receiveShadows: true
            });
            entity.enabled = false;
            app.root.addChild(entity);
            this.cells.push({ entity, x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL });
        }
    }

    // Poles every SPACING metres along both edges of a piste line
    private lineShape(ground: ResortGround, shape: PisteShape, add: (x: number, z: number, color: RGB, right: boolean) => void) {
        const color = POLE_COLORS[shape.info.difficulty] ?? POLE_COLORS.blue;
        const { points, along } = shape;
        const total = along[along.length - 1];
        // which way is downhill along this piste (start higher than end?)
        const [sx, sz] = points[0], [ex, ez] = points[points.length - 1];
        const downwards = ground.baseHeight(sx, sz) >= ground.baseHeight(ex, ez) ? 1 : -1;

        let segment = 1;
        for (let d = SPACING / 2; d < total; d += SPACING) {
            while (segment < along.length - 1 && along[segment] < d) segment++;
            const [ax, az] = points[segment - 1], [bx, bz] = points[segment];
            const length = along[segment] - along[segment - 1] || 1;
            const t = (d - along[segment - 1]) / length;
            const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
            // facing downhill along the piste, your right is (-dirZ, dirX)
            const dirX = ((bx - ax) / length) * downwards, dirZ = ((bz - az) / length) * downwards;
            const rightX = -dirZ, rightZ = dirX;
            const offset = halfAt(shape, segment, Math.max(0, Math.min(1, t))) + (shape.piste.difficulty === 'sled' ? SLED_OUTSIDE : OUTSIDE);
            add(x + rightX * offset, z + rightZ * offset, color, true);
            add(x - rightX * offset, z - rightZ * offset, color, false);
        }
    }

    // Poles down the sides of a wide slope, each in the colour of the run
    // that goes down it there (not across its top and bottom, where you
    // come in and out)
    private slopeShape(ground: ResortGround, shape: PisteShape, add: (x: number, z: number, color: RGB, right: boolean) => void) {
        const { points } = shape;
        let area = 0;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) area += points[j][0] * points[i][1] - points[i][0] * points[j][1];
        const turn = area > 0 ? 1 : -1;
        let next = SPACING / 2, before = 0;
        for (let i = 0; i < points.length; i++) {
            const [ax, az] = points[i], [bx, bz] = points[(i + 1) % points.length];
            const length = Math.hypot(bx - ax, bz - az);
            for (; next < before + length; next += SPACING) {
                const t = (next - before) / length;
                const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
                const outX = (bz - az) / length * turn, outZ = -(bx - ax) / length * turn;
                const run = ground.runIn(shape, x, z);
                let { dirX, dirZ } = run;
                if (dirX || dirZ) {
                    const [sx, sz] = run.shape.points[0], [ex, ez] = run.shape.points[run.shape.points.length - 1];
                    if (ground.baseHeight(sx, sz) < ground.baseHeight(ex, ez)) { dirX = -dirX; dirZ = -dirZ; }
                } else {
                    const down = ground.downhillHeading(x, z) * Math.PI / 180;
                    dirX = Math.sin(down); dirZ = Math.cos(down);
                }
                if (Math.abs(outX * dirX + outZ * dirZ) > 0.75) continue;
                add(x + outX * OUTSIDE, z + outZ * OUTSIDE, POLE_COLORS[run.shape.info.difficulty] ?? POLE_COLORS.blue, outX * -dirZ + outZ * dirX > 0);
            }
            before += length;
        }
    }

    // Only the squares near the camera are drawn
    update(camera: pc.Vec3) {
        for (const cell of this.cells) {
            cell.entity.enabled = Math.hypot(cell.x - camera.x, cell.z - camera.z) < DRAW_DISTANCE + CELL;
        }
    }
}
