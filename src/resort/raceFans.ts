import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player } from '../player';
import { CrowdSound } from './raceCrowdSound.ts';
import { applyMountainLight } from './terrainMaterial.ts';
import { buildLook, PIVOTS, type Look } from './villagePeople.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// THE FANS AT YOUR RACE
// Only while you race: people packed behind the safety fence in the
// finish area, and little groups along the course. They clap and wave
// as you come; near you they throw their arms up, jump and ring
// cowbells (it's Switzerland), and the finish area roars as you cross.
// --------------------------------------------------

const FINISH_STRETCH = 90;      // metres before the finish lined with fans
const ROW_SPACING = 1.1;        // metres between fans in a row
const GROUP_EVERY = 230;        // metres between the groups along the course
const MAX_FANS = 160;
const EXCITED = 70;             // metres: closer than this to you, they go wild
const MOVES = 260;              // metres: further away than this they stand still (you can't see them move)
const FENCE: RGB = [255, 122, 20];       // the orange safety net
const FENCE_POST: RGB = [40, 40, 44];

interface Fan { x: number; y: number; z: number; heading: number; phase: number; jumper: boolean; bell: boolean; look: Look; first: number; excitement: number }

export class RaceFans {
    private readonly ground: ResortGround;
    private readonly material: pc.StandardMaterial;
    private readonly random = (() => { let s = 4242; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    private fans: Fan[] = [];
    private entity: pc.Entity | null = null;
    private fence: pc.Entity | null = null;
    private mesh: pc.Mesh | null = null;
    private positions = new Float32Array(0);
    private normals = new Float32Array(0);
    private time = 0;
    private readonly crowd = new CrowdSound();
    private finishLine: Point = [0, 0];

    constructor(ground: ResortGround, macro: MacroMaps) {
        this.ground = ground;
        this.material = new pc.StandardMaterial();
        this.material.diffuseVertexColor = true;
        this.material.useMetalness = true;
        this.material.metalness = 0;
        this.material.gloss = 0.25;
        applyMountainLight(this.material, macro);
        this.material.update();
    }

    // Fans out along this race's course (line: the course down the piste,
    // halves: the piste's half-width at each point)
    place(race: { line: Point[]; along: number[]; halves: number[]; length: number }) {
        this.clear();
        const spots: { x: number; z: number; heading: number }[] = [];
        const fence = new MeshBuilder();
        const line = race.line, n = line.length;
        this.finishLine = line[n - 1];
        const pointAt = (d: number) => {
            let i = 1;
            while (i < n - 1 && race.along[i] < d) i++;
            const [ax, az] = line[i - 1], [bx, bz] = line[i];
            const seg = race.along[i] - race.along[i - 1] || 1;
            const t = Math.max(0, Math.min(1, (d - race.along[i - 1]) / seg));
            const l = Math.hypot(bx - ax, bz - az) || 1;
            return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / l, dz: (bz - az) / l, half: race.halves[i] || 10 };
        };

        // the finish area: two rows behind a fence on both sides
        const fenceLine: { [side: number]: [number, number, number][] } = { [-1]: [], [1]: [] };
        for (let d = Math.max(0, race.length - FINISH_STRETCH); d <= race.length + 0.01; d += ROW_SPACING) {
            const p = pointAt(Math.min(d, race.length));
            const rx = -p.dz, rz = p.dx;
            const edge = Math.min(14, Math.max(6, p.half - 0.5));
            for (const side of [-1, 1]) {
                const fx = p.x + rx * side * (edge + 1), fz = p.z + rz * side * (edge + 1);
                fenceLine[side].push([fx, this.ground.drawnHeight(fx, fz), fz]);
                for (const row of [2, 3.1]) {
                    if (this.random() < 0.08) continue;       // (gaps in the crowd)
                    const off = edge + row + (this.random() - 0.5) * 0.3;
                    const x = p.x + rx * side * off + p.dx * (this.random() - 0.5) * 0.4;
                    const z = p.z + rz * side * off + p.dz * (this.random() - 0.5) * 0.4;
                    spots.push({ x, z, heading: Math.atan2(p.x - x, p.z - z) });
                }
            }
        }
        // the fences: posts and an orange net between them
        for (const side of [-1, 1]) {
            const pts = fenceLine[side];
            for (let i = 0; i < pts.length; i++) {
                const [x, y, z] = pts[i];
                if (i % 3 === 0) fence.addBeam([x, y - 0.2, z], [x, y + 1.15, z], 0.025, FENCE_POST, 5);
                if (i > 0) {
                    const [px, py, pz] = pts[i - 1];
                    fence.addSurface(1, 1, (r, c) => {
                        const [qx, qy, qz] = c ? [x, y, z] : [px, py, pz];
                        return [qx, qy + (r ? 0.15 : 1.1), qz];
                    }, { color: () => FENCE, facing: [0, 1, 0] });
                }
            }
        }

        // little groups along the course, on alternate sides
        let side = 1;
        for (let d = GROUP_EVERY * 0.6; d < race.length - FINISH_STRETCH - 40; d += GROUP_EVERY * (0.8 + this.random() * 0.4)) {
            const p = pointAt(d);
            const rx = -p.dz, rz = p.dx;
            const edge = Math.min(20, Math.max(5, p.half)) + 3;
            const count = 4 + Math.floor(this.random() * 5);
            for (let k = 0; k < count; k++) {
                const along = (k - count / 2) * 1.2 + (this.random() - 0.5) * 0.5;
                const off = edge + (k % 2) * 1.1 + this.random() * 0.6;
                const x = p.x + rx * side * off + p.dx * along, z = p.z + rz * side * off + p.dz * along;
                spots.push({ x, z, heading: Math.atan2(p.x - x, p.z - z) });
            }
            side = -side;
        }

        // the figures, all in one shape whose points move every frame
        const chosen = spots.length > MAX_FANS ? spots.filter((_, i) => i % Math.ceil(spots.length / MAX_FANS) === 0) : spots;
        const colors: number[] = [];
        const indices: number[] = [];
        let vertex = 0;
        for (const spot of chosen) {
            const look = buildLook(this.random, this.random() < 0.12, false);
            this.fans.push({
                x: spot.x, z: spot.z, y: this.ground.drawnHeight(spot.x, spot.z) + 0.02,
                heading: spot.heading + (this.random() - 0.5) * 0.5,
                phase: this.random() * Math.PI * 2, jumper: this.random() < 0.4, bell: this.random() < 0.25,
                look, first: vertex, excitement: 0.2
            });
            for (const part of look.parts) {
                colors.push(...part.colors);
                for (const index of part.indices) indices.push(index + vertex);
                vertex += part.positions.length / 3;
            }
        }
        if (!vertex) return;
        this.positions = new Float32Array(vertex * 3);
        this.normals = new Float32Array(vertex * 3);
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.clear(true, false);
        mesh.setPositions(this.positions);
        mesh.setNormals(this.normals);
        mesh.setColors32(new Uint8Array(colors));
        mesh.setIndices(new Uint32Array(indices));
        mesh.update();
        const instance = new pc.MeshInstance(mesh, this.material);
        instance.cull = false;
        this.entity = new pc.Entity('Race fans');
        this.entity.addComponent('render', { meshInstances: [instance], castShadows: true, receiveShadows: true });
        app.root.addChild(this.entity);
        this.mesh = mesh;
        if (fence.vertexCount) {
            const fenceMaterial = this.material.clone();
            fenceMaterial.cull = pc.CULLFACE_NONE;
            fenceMaterial.update();
            this.fence = new pc.Entity('Finish fence');
            this.fence.addComponent('render', { meshInstances: [new pc.MeshInstance(fence.toMesh(app.graphicsDevice), fenceMaterial)], castShadows: false, receiveShadows: true });
            app.root.addChild(this.fence);
        }
        this.crowd.start();
    }

    clear() {
        this.entity?.destroy();
        this.fence?.destroy();
        this.entity = null;
        this.fence = null;
        this.mesh = null;
        this.posed = false;
        this.fans = [];
        this.crowd.stop();
    }

    // finished: the finish area goes wild for a few seconds
    private finishCheer = 0;
    private posed = false;          // (all of them drawn at least once)
    cheerFinish() {
        this.finishCheer = 5;
        this.crowd.roar();
    }

    update(dt: number) {
        if (!this.mesh || dt <= 0) return;
        this.time += dt;
        this.finishCheer = Math.max(0, this.finishCheer - dt);
        let loudness = 0, wild = 0, sx = 0, sz = 0, far = 0, moved = false;
        for (const fan of this.fans) {
            const d = Math.hypot(fan.x - player.x, fan.z - player.z);
            const nearFinish = Math.hypot(fan.x - this.finishLine[0], fan.z - this.finishLine[1]) < FINISH_STRETCH + 20;
            const want = Math.max(d < EXCITED ? 1 - d / EXCITED * 0.4 : 0.2, nearFinish && this.finishCheer > 0 ? 1 : 0);
            fan.excitement += (want - fan.excitement) * Math.min(1, dt * 2);
            const heard = fan.excitement / (1 + (d / 60) ** 2);
            loudness += heard;
            wild += heard * Math.max(0, (fan.excitement - 0.35) / 0.65);
            sx += heard * (fan.x - player.x) / (d || 1);
            sz += heard * (fan.z - player.z) / (d || 1);
            far += heard * d;
            // (posing them all takes 4 ms a frame: only the ones near you,
            // and everyone once when they're put out)
            if (d > MOVES && this.posed) continue;
            this.draw(fan);
            moved = true;
        }
        if (moved) {
            this.posed = true;
            this.mesh.setPositions(this.positions);
            this.mesh.setNormals(this.normals);
            this.mesh.update(pc.PRIMITIVE_TRIANGLES, false);
        }
        // where the crowd is, against which way you face (right of your
        // heading: (-cos h, sin h))
        const h = player.heading * Math.PI / 180;
        const pan = loudness > 0 ? (sx * -Math.cos(h) + sz * Math.sin(h)) / loudness : 0;
        this.crowd.update(dt, { loudness, wild: loudness > 0 ? wild / loudness : 0, pan, distance: loudness > 0 ? far / loudness : 999 });
    }

    // Arms up and waving, jumping, clapping: a fan's pose this frame
    private draw(fan: Fan) {
        const P = this.positions, N = this.normals;
        const t = this.time * 1.0 + fan.phase, e = fan.excitement;
        const wild = Math.max(0, (e - 0.35) / 0.65);
        const jump = fan.jumper ? Math.max(0, Math.sin(t * 6.5)) * 0.16 * wild : 0;
        const s = fan.look.scale;
        const ch = Math.cos(fan.heading), sh = Math.sin(fan.heading);
        // arms (negative = forwards/up): calm, clapping in front; wild,
        // up above the head and waving (a cowbell shaken in one hand)
        const clap = -1.05 - 0.18 * Math.sin(t * 9);
        const upL = -2.7 - 0.3 * Math.sin(t * 5.5), upR = fan.bell ? -2.2 - 0.5 * Math.sin(t * 14) : -2.75 - 0.3 * Math.sin(t * 5.5 + 1.3);
        const armL = clap + (upL - clap) * wild, armR = clap + (upR - clap) * wild;
        let vertex = fan.first;
        for (const part of fan.look.parts) {
            const angle = part.kind === 3 ? armL : part.kind === 4 ? armR : 0;
            // (arms up: out to the side a little too)
            const spread = part.kind === 3 ? 0.25 * wild : part.kind === 4 ? -0.25 * wild : 0;
            const ca = Math.cos(angle), sa = Math.sin(angle), cs = Math.cos(spread), ss = Math.sin(spread);
            const [px, py, pz] = PIVOTS[part.kind];
            const pos = part.positions, nor = part.normals;
            for (let k = 0; k < pos.length; k += 3) {
                // swing round the shoulder (sideways axis), then out (forward axis)
                let lx = pos[k], ly = pos[k + 1] * ca - pos[k + 2] * sa;
                const lz = pos[k + 1] * sa + pos[k + 2] * ca;
                const rx = lx * cs - ly * ss; ly = lx * ss + ly * cs; lx = rx;
                const sx = (lx + px) * s, sy = (ly + py) * s, sz = (lz + pz) * s;
                const o = vertex * 3;
                P[o] = fan.x + sx * ch + sz * sh;
                P[o + 1] = fan.y + jump + sy;
                P[o + 2] = fan.z - sx * sh + sz * ch;
                let nx = nor[k], ny = nor[k + 1] * ca - nor[k + 2] * sa;
                const nz = nor[k + 1] * sa + nor[k + 2] * ca;
                const rnx = nx * cs - ny * ss; ny = nx * ss + ny * cs; nx = rnx;
                N[o] = nx * ch + nz * sh;
                N[o + 1] = ny;
                N[o + 2] = -nx * sh + nz * ch;
                vertex++;
            }
        }
    }
}
