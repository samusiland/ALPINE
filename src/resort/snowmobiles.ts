import * as pc from 'playcanvas';
import { app } from '../engine';
import { player, CRASH_DURATION } from '../player';
import { showTrick } from '../hud';
import { clockMinutes } from '../dayClock';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { buildRiders, pointOnLine, type Line } from './resortSkiers.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// THE SKI PATROL ON SNOWMOBILES
// By day the patrol gets about the pistes on snowmobiles: up the side
// of a piste fast (the lifts are for skiers), down again more gently,
// now and then stopped at the edge to check something. A tall orange
// flag on a pole behind the seat, as on every snowmobile on a piste, so
// skiers coming over a rise see it. They come and go out of sight;
// ski into one and you fall.
// --------------------------------------------------

const SLEDS = 7;
const SPEED_UP = 9;                 // m/s (about 32 km/h)
const SPEED_DOWN = 6;
const EDGE = 2.5;                   // metres in from the piste's edge
const OUT_OF_SIGHT = 400;           // metres from the camera to come or go
const START = 8 * 60, END = 17 * 60 + 15;
const HALF_WIDTH = 0.65, HALF_LENGTH = 1.6;     // for bumping

const PATROL_RED: RGB = [200, 24, 26];
const BLACK: RGB = [26, 27, 30];
const GREY: RGB = [120, 124, 130];
const ORANGE: RGB = [255, 110, 0];

interface Sled {
    entity: pc.Entity;
    line: Line;
    at: number;                     // metres along the line
    dir: 1 | -1;
    side: 1 | -1;                   // which edge of the piste
    stop: number;                   // seconds stopped (0 = going)
    nextStop: number;               // seconds until the next stop
    x: number; y: number; z: number;
    heading: number;
    out: boolean;
}

export class Snowmobiles {
    private readonly ground: ResortGround;
    private readonly closedAt: (x: number, z: number) => boolean;
    private readonly sleds: Sled[] = [];

    constructor(ground: ResortGround, lines: Line[], closedAt: (x: number, z: number) => boolean) {
        this.ground = ground;
        this.closedAt = closedAt;
        const device = app.graphicsDevice;
        const body = new MeshBuilder();
        buildSnowmobile(body);
        // the patroller: sitting on it, feet on the running boards
        body.append(buildRiders([{ x: 0, y: 0.72, z: -0.35, heading: 0 }], true, 7, PATROL_RED), new pc.Mat4());
        const mesh = body.toMesh(device);
        mesh.incRefCount();
        // the long pistes, spread all over the mountain
        const long = lines.filter(l => l.length > 600).sort((a, b) => (a.minX - a.minZ) - (b.minX - b.minZ));
        for (let i = 0; i < SLEDS && long.length; i++) {
            const line = long[Math.floor((i + 0.3) * long.length / SLEDS) % long.length];
            const entity = new pc.Entity('Patrol snowmobile');
            entity.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, vertexColorMaterial)], castShadows: true });
            entity.enabled = false;
            app.root.addChild(entity);
            this.sleds.push({
                entity, line, at: line.length * ((i * 0.41) % 1), dir: i % 2 ? 1 : -1, side: i % 3 ? 1 : -1,
                stop: 0, nextStop: 30 + i * 17 % 60, x: 0, y: 0, z: 0, heading: 0, out: false
            });
        }
        console.log(`ALPINE: ${this.sleds.length} patrol snowmobiles`);
    }

    update(dt: number, camera: pc.Vec3) {
        dt = Math.min(dt, 0.1);
        const at = clockMinutes();
        const duty = at >= START && at < END;
        for (const sled of this.sleds) {
            // (they only come out or go in where nobody sees it)
            if (duty !== sled.out) {
                if (duty) this.drive(sled, 0);
                if (Math.hypot(sled.x - camera.x, sled.z - camera.z) > OUT_OF_SIGHT) sled.out = duty;
            }
            // (never across your race)
            if (!sled.out || this.closedAt(sled.x, sled.z)) { if (sled.entity.enabled) sled.entity.enabled = false; if (sled.out) this.drive(sled, dt); continue; }
            this.drive(sled, dt);
            if (!sled.entity.enabled) sled.entity.enabled = true;
            this.bump(sled);
        }
    }

    // Along the edge of the piste, up and down, stopping now and then
    private drive(sled: Sled, dt: number) {
        const line = sled.line;
        if (sled.stop > 0) {
            sled.stop -= dt;
        } else {
            sled.nextStop -= dt;
            if (sled.nextStop <= 0) {
                sled.stop = 15 + Math.random() * 35;
                sled.nextStop = 40 + Math.random() * 80;
            }
            const downhill = sled.dir === line.downhill;
            sled.at += sled.dir * (downhill ? SPEED_DOWN : SPEED_UP) * dt;
            if (sled.at <= 0 || sled.at >= line.length) {
                // the end of the piste: round, and back along the other edge
                sled.at = Math.max(0, Math.min(line.length, sled.at));
                sled.dir = sled.dir > 0 ? -1 : 1;
                sled.side = sled.side > 0 ? -1 : 1;
            }
        }
        const p = pointOnLine(line.path, sled.at);
        const offset = sled.side * Math.max(0, p.half - EDGE);
        const x = p.x - p.dirZ * offset, z = p.z + p.dirX * offset;
        const wanted = Math.atan2(p.dirX * sled.dir, p.dirZ * sled.dir) * 180 / Math.PI;
        const turn = ((wanted - sled.heading + 540) % 360) - 180;
        sled.heading += dt > 0 ? Math.sign(turn) * Math.min(Math.abs(turn), 90 * dt) : turn;
        sled.x = x; sled.z = z;
        sled.y = this.ground.surfaceHeight(x, z);
        // on the slope: tipped along and across it
        const h = sled.heading * Math.PI / 180, fx = Math.sin(h), fz = Math.cos(h);
        const g = this.ground;
        const along = (g.surfaceHeight(x + fx * 1.3, z + fz * 1.3) - g.surfaceHeight(x - fx * 1.3, z - fz * 1.3)) / 2.6;
        const across = (g.surfaceHeight(x + fz * 0.6, z - fx * 0.6) - g.surfaceHeight(x - fz * 0.6, z + fx * 0.6)) / 1.2;
        sled.entity.setPosition(x, sled.y + g.drawnLift(x, z), z);
        sled.entity.setEulerAngles(0, sled.heading, 0);
        sled.entity.rotateLocal(-Math.atan(along) * 180 / Math.PI, 0, -Math.atan(across) * 180 / Math.PI);
    }

    // Skiing into one: pushed off it, and (fast) a fall
    private bump(sled: Sled) {
        if (player.riding || (player.airborne && player.y - sled.y > 2)) return;
        const dx = player.x - sled.x, dz = player.z - sled.z;
        if (Math.abs(dx) > 3 || Math.abs(dz) > 3) return;
        const h = sled.heading * Math.PI / 180, fx = Math.sin(h), fz = Math.cos(h);
        const ahead = dx * fx + dz * fz, side = dx * fz - dz * fx;
        if (Math.abs(ahead) > HALF_LENGTH || Math.abs(side) > HALF_WIDTH) return;
        const outAhead = HALF_LENGTH - Math.abs(ahead), outSide = HALF_WIDTH - Math.abs(side);
        if (outAhead < outSide) {
            const push = Math.sign(ahead || 1) * (outAhead + 0.1);
            player.x += fx * push; player.z += fz * push;
        } else {
            const push = Math.sign(side || 1) * (outSide + 0.1);
            player.x += fz * push; player.z -= fx * push;
        }
        if (player.speed > 3 && player.crashTimer <= 0 && !player.onFoot) {
            showTrick('HIT A SNOWMOBILE!');
            player.crashTimer = CRASH_DURATION;
            player.fallCause = 'hit';
            player.speed *= 0.3;
            player.airRotation = 0;
            player.flipRotation = 0;
            player.landedRotation = 0;
        }
    }

    // For tests
    get all(): { x: number; z: number; out: boolean; stop: number }[] {
        return this.sleds.map(s => ({ x: s.x, z: s.z, out: s.out, stop: s.stop }));
    }
}

// A snowmobile, facing +z, standing on the snow at y = 0: two steering
// skis in front, the track under the back, a red hood and windscreen,
// a long seat, and the orange flag on its pole at the back
function buildSnowmobile(m: MeshBuilder) {
    // the skis, curled up at the front, on their spindles
    for (const s of [-1, 1]) {
        const x = s * 0.48;
        m.addLoft([
            { x, y: 0.03, z: 0.35, w: 0.07, d: 0.012 },
            { x, y: 0.03, z: 1.2, w: 0.08, d: 0.012 },
            { x, y: 0.1, z: 1.42, w: 0.07, d: 0.012 },
            { x, y: 0.2, z: 1.5, w: 0.06, d: 0.012 }
        ], { axis: 'z', sides: 6, steps: 2, color: () => BLACK });
        m.addBeam([x, 0.05, 0.85], [s * 0.3, 0.42, 0.75], 0.03, GREY, 6);
    }
    // the track and its tunnel
    m.addRoundedBox([0, 0.2, -0.65], [0.52, 0.32, 1.55], 0.5, BLACK);
    for (let k = 0; k < 9; k++) m.addRoundedBox([0, 0.05, -1.35 + k * 0.17], [0.5, 0.03, 0.05], 0.3, [40, 40, 44]);
    m.addRoundedBox([0, 0.42, -0.7], [0.62, 0.08, 1.6], 0.5, PATROL_RED);       // the tunnel over it
    // running boards
    for (const s of [-1, 1]) m.addRoundedBox([s * 0.36, 0.34, -0.25], [0.18, 0.03, 0.8], 0.4, GREY);
    // the hood: a rounded nose sloping up to the windscreen
    m.addLoft([
        { y: 0.32, z: 0.95, w: 0.32, d: 0.16 },
        { y: 0.5, z: 0.75, w: 0.4, d: 0.32 },
        { y: 0.68, z: 0.45, w: 0.4, d: 0.36 },
        { y: 0.78, z: 0.2, w: 0.36, d: 0.3 }
    ], { sides: 12, steps: 2, color: (along) => along < 0.15 ? [235, 235, 230] : PATROL_RED });
    // headlight
    m.addEllipsoid([0, 0.5, 0.97], [0.12, 0.05, 0.03], { sides: 10, stacks: 5, color: [240, 240, 225] });
    // windscreen (smoky)
    m.addSurface(2, 6, (r, c) => {
        const a = (c / 6 - 0.5) * 1.5;
        return [Math.sin(a) * 0.32, 0.78 + r * 0.14, 0.32 + Math.cos(a) * 0.08 - r * 0.07];
    }, { color: () => [40, 46, 54], facing: [0, 0.3, 1] });
    // handlebars
    m.addBeam([-0.38, 0.92, 0.15], [0.38, 0.92, 0.15], 0.018, BLACK, 6);
    m.addBeam([0, 0.8, 0.25], [0, 0.92, 0.15], 0.025, BLACK, 6);
    // the seat
    m.addRoundedBox([0, 0.62, -0.5], [0.42, 0.16, 1.1], 0.6, BLACK);
    // a rack at the back, and the flag on its pole
    m.addRoundedBox([0, 0.55, -1.35], [0.5, 0.05, 0.35], 0.3, GREY);
    const foot: Vec3Tuple = [0.2, 0.55, -1.45], top: Vec3Tuple = [0.2, 2.75, -1.5];
    m.addBeam(foot, top, 0.012, [230, 230, 230], 5);
    m.addSurface(1, 1, (r, c) => [0.2, 2.75 - r * 0.32, -1.5 - c * 0.45], { color: () => ORANGE, facing: [1, 0, 0] });
    m.addSurface(1, 1, (r, c) => [0.2, 2.75 - r * 0.32, -1.5 - c * 0.45], { color: () => ORANGE, facing: [-1, 0, 0] });
}
