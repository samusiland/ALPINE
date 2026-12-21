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
// the snow the groomers prepare. Poles are grouped into 400 m squares and
// only drawn within 1.5 km (they're too thin to see further away).
// You can hit them, like real ones.
// --------------------------------------------------

const SPACING = 40;             // metres between poles along a piste
const OUTSIDE = 1.5;            // metres outside the piste edge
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
        };

        for (const shape of ground.shapes) {
            if (shape.piste.area || shape.points.length < 2) continue;
            this.lineShape(ground, shape, add);
        }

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

    // Only the squares near the camera are drawn
    update(camera: pc.Vec3) {
        for (const cell of this.cells) {
            cell.entity.enabled = Math.hypot(cell.x - camera.x, cell.z - camera.z) < DRAW_DISTANCE + CELL;
        }
    }
}
