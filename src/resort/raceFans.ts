import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player } from '../player';
import { CrowdSound } from './raceCrowdSound.ts';
import { applyMountainLight } from './terrainMaterial.ts';
import { cheering, standing, type Dress } from './figure.ts';
import { Body, flipbook } from './people.ts';
import { someone } from './villagePeople.ts';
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
const SEEN = 420;               // metres from the camera: further away than this they aren't drawn
const FENCE: RGB = [255, 122, 20];       // the orange safety net
const FENCE_POST: RGB = [40, 40, 44];

interface Fan { x: number; y: number; z: number; phase: number; jumper: boolean; bell: boolean; body: Body; calm: pc.Mesh[]; wild: pc.Mesh[]; excitement: number }

export class RaceFans {
    private readonly ground: ResortGround;
    private readonly material: pc.StandardMaterial;
    private readonly random = (() => { let s = 4242; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    private fans: Fan[] = [];
    private fence: pc.Entity | null = null;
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

        // the people
        const chosen = spots.length > MAX_FANS ? spots.filter((_, i) => i % Math.ceil(spots.length / MAX_FANS) === 0) : spots;
        for (const spot of chosen) {
            const kid = this.random() < 0.12, dress = withoutSkis(someone(this.random, kid));
            const scale = kid ? 0.66 + this.random() * 0.1 : 0.94 + this.random() * 0.1;
            const calm = flipbook(dress, 'clap', 4, at => cheering(at * Math.PI * 2 / 9, 0, false, false));
            const wild = flipbook(dress, 'cheer', 6, at => cheering(at * Math.PI * 2 / 6.5, 1, false, true));
            const body = new Body(dress, { name: 'clap0of4', pose: standing });
            const heading = spot.heading + (this.random() - 0.5) * 0.5, y = this.ground.drawnHeight(spot.x, spot.z) + 0.02;
            body.entity.setPosition(spot.x, y, spot.z);
            body.entity.setEulerAngles(0, heading * 180 / Math.PI, 0);
            body.entity.setLocalScale(scale, scale, scale);
            app.root.addChild(body.entity);
            this.fans.push({
                x: spot.x, z: spot.z, y, body, calm, wild,
                phase: this.random() * Math.PI * 2, jumper: this.random() < 0.4, bell: this.random() < 0.25, excitement: 0.2
            });
        }
        if (!this.fans.length) return;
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
        for (const fan of this.fans) { fan.body.free(); fan.body.entity.destroy(); }
        this.fence?.destroy();
        this.fence = null;
        this.fans = [];
        this.crowd.stop();
    }

    // finished: the finish area goes wild for a few seconds
    private finishCheer = 0;
    cheerFinish() {
        this.finishCheer = 5;
        this.crowd.roar();
    }

    update(dt: number) {
        if (!this.fans.length || dt <= 0) return;
        this.time += dt;
        this.finishCheer = Math.max(0, this.finishCheer - dt);
        let loudness = 0, wild = 0, sx = 0, sz = 0, far = 0;
        const camera = cameraEntity.getPosition();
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
            this.draw(fan, camera);
        }
        // where the crowd is, against which way you face (right of your
        // heading: (-cos h, sin h))
        const h = player.heading * Math.PI / 180;
        const pan = loudness > 0 ? (sx * -Math.cos(h) + sz * Math.sin(h)) / loudness : 0;
        this.crowd.update(dt, { loudness, wild: loudness > 0 ? wild / loudness : 0, pan, distance: loudness > 0 ? far / loudness : 999 });
    }

    // Arms up and waving, jumping, clapping: a fan's pose this frame
    private draw(fan: Fan, camera: pc.Vec3) {
        const d = Math.hypot(fan.x - camera.x, fan.y - camera.y, fan.z - camera.z), { body } = fan;
        body.entity.enabled = d < SEEN;
        if (d >= SEEN) return;
        const t = this.time + fan.phase, wild = Math.max(0, (fan.excitement - 0.35) / 0.65);
        if (body.detail(d)) {
            cheering(t, wild, fan.bell, fan.jumper, body.pose);
            body.show();
        } else {
            const pages = wild > 0.4 ? fan.wild : fan.calm, round = t * (wild > 0.4 ? 6.5 : 9) / (Math.PI * 2);
            body.turnTo(pages[Math.floor((round - Math.floor(round)) * pages.length) % pages.length]);
        }
    }
}

// (nobody holds their skis while they clap)
const bare = new Map<Dress, Dress>();
function withoutSkis(d: Dress): Dress {
    if (!d.carry) return d;
    if (!bare.has(d)) bare.set(d, { ...d, carry: undefined });
    return bare.get(d)!;
}
