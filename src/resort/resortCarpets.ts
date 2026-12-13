// ---------- MAGIC CARPETS AND THE ROPE TOW ----------
// The beginner lifts from the map data, at the ski-school areas:
//   - MAGIC CARPET: a moving rubber belt up the slope, under a see-through
//     tunnel ("gallery"). Ski onto the bottom end, stand still, get off at
//     the top.
//   - ROPE TOW: a rope running round on small posts at hand height. Ski
//     up to the bottom wheel, hold on, and it pulls you up on your skis.
// Both carry you the same way: you stand still while the lift moves you
// (player.onCarpet), and W hurries it up.

import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { liftMaterial, makeMaterial } from '../materials';
import { createBeltTexture } from '../liftTextures';
import { addObstacle } from '../world/obstacles';
import { slopeAlong } from '../world/ground';
import { player } from '../player';
import { showHint, showTrick, setRideControls } from '../hud';
import type { PlayerInput } from '../input';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';

const STEP = 1;                     // metres between the path's points
const BELT_WIDTH = 0.9;
const BELT_HEIGHT = 0.12;           // belt surface above the snow
const BELT_SPEED = 0.9;             // m/s (real ones: 0.6 to 1.2)
const GALLERY_WIDTH = 1.9;          // the tunnel over the belt
const GALLERY_HEIGHT = 2.4;
const ARCH_SPACING = 2.5;
const ROPE_SPEED = 2.2;             // m/s
const ROPE_HEIGHT = 0.95;           // the rope, at hand height
const ROPE_SIDE = 0.55;             // you ski this far to the right of the rope
const POST_SPACING = 12;
const FAST_FORWARD = 4;             // holding W
const ON_REACH = 2.2;               // ski this close to the bottom end to get on
const HINT_REACH = 14;
const E_REACH = 7;                  // ...or press E this close

const STEEL: RGB = [150, 155, 158];
const DARK: RGB = [46, 49, 54];
const YELLOW: RGB = [226, 176, 36];
const WOOD: RGB = [120, 82, 54];
const ROOF: RGB = [70, 72, 76];
const ROPE: RGB = [40, 40, 42];

type CarpetKind = 'carpet' | 'rope';

// A path along the ground, every STEP metres, with heights on the snow
class Path {
    readonly x: number[] = [];
    readonly z: number[] = [];
    readonly y: number[] = [];
    readonly length: number;

    constructor(points: Point[], ground: ResortGround) {
        let total = 0;
        const lengths = [0];
        for (let i = 1; i < points.length; i++) {
            total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
            lengths.push(total);
        }
        this.length = total;
        const count = Math.max(2, Math.ceil(total / STEP) + 1);
        let piece = 1;
        for (let i = 0; i < count; i++) {
            const s = total * i / (count - 1);
            while (piece < points.length - 1 && lengths[piece] < s) piece++;
            const a = points[piece - 1], b = points[piece];
            const span = lengths[piece] - lengths[piece - 1];
            const t = span > 0 ? (s - lengths[piece - 1]) / span : 0;
            const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
            this.x.push(x); this.z.push(z); this.y.push(ground.surfaceHeight(x, z));
        }
    }

    // The point `s` metres along, `side` metres to the right, and the way it goes
    at(s: number, side = 0): { x: number; y: number; z: number; heading: number; dirX: number; dirZ: number } {
        const last = this.x.length - 1;
        const f = Math.max(0, Math.min(last, s / this.length * last));
        const i = Math.min(last - 1, Math.floor(f)), t = f - i;
        const dx = this.x[i + 1] - this.x[i], dz = this.z[i + 1] - this.z[i];
        const d = Math.hypot(dx, dz) || 1;
        const dirX = dx / d, dirZ = dz / d;
        // (right of the way up: x = -dirZ, z = dirX)
        return {
            x: this.x[i] + dx * t - dirZ * side,
            y: this.y[i] + (this.y[i + 1] - this.y[i]) * t,
            z: this.z[i] + dz * t + dirX * side,
            heading: Math.atan2(dirX, dirZ) * 180 / Math.PI,
            dirX, dirZ
        };
    }

    // How far along, and how far to the right of the path, a spot is
    nearest(x: number, z: number): { s: number; distance: number } {
        let best = 0, bestD = Infinity;
        for (let i = 0; i < this.x.length; i++) {
            const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
            if (d < bestD) { bestD = d; best = i; }
        }
        return { s: best / (this.x.length - 1) * this.length, distance: Math.sqrt(bestD) };
    }
}

interface Carpet {
    name: string;
    kind: CarpetKind;
    path: Path;
}

export class ResortCarpets {
    private readonly carpets: Carpet[] = [];
    private readonly beltMaterial: pc.StandardMaterial;
    private beltOffset = 0;
    private readonly beltScroll = new pc.Vec2();
    private ride: Carpet | null = null;
    private along = 0;
    private hint = '';
    private boardWasPressed = false;

    private readonly ground: ResortGround;

    constructor(ground: ResortGround) {
        this.ground = ground;
        const solid = new MeshBuilder(), belt = new MeshBuilder(), cover = new MeshBuilder();
        // (only those on the detailed terrain)
        const t = ground.resort.terrain;
        const inside = (p: Point) => p[0] > t.minX + 50 && p[1] > t.minZ + 50 &&
            p[0] < t.minX + (t.columns - 1) * t.spacing - 50 && p[1] < t.minZ + (t.rows - 1) * t.spacing - 50;
        for (const lift of ground.resort.lifts) {
            const kind: CarpetKind | null = lift.type === 'magic_carpet' ? 'carpet' : lift.type === 'rope_tow' ? 'rope' : null;
            if (!kind || lift.underground || lift.points.length < 2) continue;
            const start = lift.points[0], end = lift.points[lift.points.length - 1];
            if (!inside(start) || !inside(end)) continue;
            let path = new Path(lift.points, ground);
            if (path.length < 15) continue;
            // (drawn bottom to top: the map sometimes has them the other way round)
            if (path.y[0] > path.y[path.y.length - 1]) path = new Path([...lift.points].reverse(), ground);
            const name = (lift.name || (kind === 'carpet' ? 'Magic carpet' : 'Rope tow')).toUpperCase();
            const carpet: Carpet = { name: kind === 'carpet' && !/carpet|teppich|tappeto/i.test(name) ? `${name} MAGIC CARPET` : name, kind, path };
            this.carpets.push(carpet);
            if (kind === 'carpet') this.buildCarpet(carpet, solid, belt, cover);
            else this.buildRopeTow(carpet, solid);
        }

        const device = app.graphicsDevice;
        const entity = (name: string, b: MeshBuilder, material: pc.Material, shadows: boolean) => {
            if (b.vertexCount === 0) return;
            const e = new pc.Entity(name);
            e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(device), material)], castShadows: shadows });
            app.root.addChild(e);
        };
        this.beltMaterial = makeMaterial(new pc.Color(1, 1, 1), 35);
        this.beltMaterial.diffuseMap = createBeltTexture();
        this.beltMaterial.update();
        const coverMaterial = makeMaterial(new pc.Color(0.75, 0.82, 0.88), 90);
        coverMaterial.opacity = 0.28;
        coverMaterial.blendType = pc.BLEND_NORMAL;
        coverMaterial.depthWrite = false;
        coverMaterial.cull = pc.CULLFACE_NONE;
        coverMaterial.update();
        entity('Magic carpets', solid, liftMaterial, true);
        entity('Magic carpet belts', belt, this.beltMaterial, false);
        entity('Magic carpet galleries', cover, coverMaterial, false);

        const count = (kind: CarpetKind) => this.carpets.filter(c => c.kind === kind).length;
        console.log(`ALPINE: ${count('carpet')} magic carpets, ${count('rope')} rope tow`);
    }

    // For the village: no houses on top of the beginner lifts
    keepsClear(x: number, z: number): boolean {
        for (const carpet of this.carpets) {
            const p = carpet.path;
            if (Math.abs(x - p.x[0]) > p.length + 20 || Math.abs(z - p.z[0]) > p.length + 20) continue;
            if (p.nearest(x, z).distance < 6) return true;
        }
        return false;
    }

    // For tests
    get all(): readonly Carpet[] { return this.carpets; }

    // ---------- BUILDING ----------

    // A point on the ground beside the path, `height` above the snow
    private point(path: Path, s: number, side: number, height: number): Vec3Tuple {
        const p = path.at(s, side);
        return [p.x, this.ground.surfaceHeight(p.x, p.z) + height, p.z];
    }

    // A box lined up with the path at s
    private box(b: MeshBuilder, path: Path, s: number, side: number, height: number, size: Vec3Tuple, color: RGB) {
        const p = path.at(s, side);
        const y = this.ground.surfaceHeight(p.x, p.z) + height;
        b.transform = new pc.Mat4().setTRS(new pc.Vec3(p.x, y, p.z), new pc.Quat().setFromEulerAngles(0, p.heading, 0), pc.Vec3.ONE);
        b.addRoundedBox([0, 0, 0], size, 0.08, color);
        b.transform = null;
    }

    private buildCarpet(carpet: Carpet, solid: MeshBuilder, belt: MeshBuilder, cover: MeshBuilder) {
        const path = carpet.path, L = path.length;
        const rows = Math.max(1, Math.ceil(L / STEP));
        const half = BELT_WIDTH / 2;
        // the rubber belt (its texture scrolls: it moves)
        belt.addSurface(rows, 1, (row, column) => this.point(path, L * row / rows, column ? half : -half, BELT_HEIGHT), {
            uv: (row, column) => [column, L * row / rows / 0.5],
            facing: [0, 1, 0]
        });
        // its frame: low dark sides with yellow edges
        for (const side of [-1, 1]) {
            const edge: Vec3Tuple[] = [], foot: Vec3Tuple[] = [];
            for (let row = 0; row <= rows; row++) {
                edge.push(this.point(path, L * row / rows, side * (half + 0.07), BELT_HEIGHT + 0.02));
                foot.push(this.point(path, L * row / rows, side * (half + 0.12), 0.0));
            }
            solid.addTube(edge, 0.05, 6, YELLOW);
            solid.addTube(foot, 0.07, 4, DARK);
        }
        // steel plates to ski on and off, at both ends
        for (const [s, way] of [[0, -1], [L, 1]] as const) {
            solid.addSurface(1, 1, (row, column) => this.point(path, s + way * (row ? 0.9 : 0), column ? half + 0.1 : -half - 0.1, row ? 0.01 : BELT_HEIGHT),
                { color: () => STEEL, facing: [0, 1, 0] });
        }
        // the motor box and a sign at the top, the control post at the bottom
        this.box(solid, path, L + 1.4, 0, 0.35, [BELT_WIDTH + 0.4, 0.7, 1.4], DARK);
        this.box(solid, path, -1.2, half + 1.0, 0.6, [0.35, 1.2, 0.35], YELLOW);
        this.box(solid, path, -1.2, half + 1.0, 1.25, [0.45, 0.12, 0.45], ROOF);

        // the gallery: steel arches and a see-through cover, open at the ends
        const archHalf = GALLERY_WIDTH / 2;
        const archPoint = (s: number, a: number): Vec3Tuple => {
            // a: 0 = right foot, 1 = left foot, round over the top
            const angle = Math.PI * a;
            const side = Math.cos(angle) * archHalf;
            const height = Math.min(GALLERY_HEIGHT - archHalf, 1.6) + Math.sin(angle) * archHalf;
            return this.point(path, s, side, height);
        };
        const start = 1.5, end = L - 1.5;
        if (end - start > ARCH_SPACING) {
            const arches = Math.round((end - start) / ARCH_SPACING);
            for (let i = 0; i <= arches; i++) {
                const s = start + (end - start) * i / arches;
                const curve: Vec3Tuple[] = [];
                for (let k = 0; k <= 12; k++) curve.push(archPoint(s, k / 12));
                solid.addTube(curve, 0.035, 6, STEEL);
                for (const side of [-1, 1]) {
                    const top = this.point(path, s, side * archHalf, Math.min(GALLERY_HEIGHT - archHalf, 1.6));
                    const bottom = this.point(path, s, side * archHalf, -0.1);
                    solid.addBeam(bottom, top, 0.035, STEEL, 6);
                    const p = path.at(s, side * archHalf);
                    addObstacle(p.x, p.z, 0.2, 'THE MAGIC CARPET');
                }
            }
            const steps = Math.max(1, Math.ceil((end - start) / STEP));
            cover.addSurface(steps, 16, (row, column) => {
                const s = start + (end - start) * row / steps;
                if (column === 0 || column === 16) {
                    // down the walls to the snow
                    const side = column === 0 ? archHalf : -archHalf;
                    return this.point(path, s, side, 0.25);
                }
                return archPoint(s, (column - 1) / 14);
            });
        }
    }

    private buildRopeTow(carpet: Carpet, solid: MeshBuilder) {
        const path = carpet.path, L = path.length;
        // the rope goes up on one side of the posts and back on the other
        const posts = Math.max(1, Math.round(L / POST_SPACING));
        const up: Vec3Tuple[] = [], back: Vec3Tuple[] = [];
        for (let i = 0; i <= posts * 4; i++) {
            const s = L * i / (posts * 4);
            // (it sags a little between the posts)
            const sag = Math.sin(Math.PI * ((i % 4) / 4)) * 0.08;
            up.push(this.point(path, s, 0.12, ROPE_HEIGHT - sag));
            back.push(this.point(path, s, -0.12, ROPE_HEIGHT - sag));
        }
        solid.addTube(up, 0.014, 5, ROPE);
        solid.addTube(back, 0.014, 5, ROPE);
        // the posts, each with its pulleys on a crossbar
        for (let i = 0; i <= posts; i++) {
            const s = L * i / posts;
            solid.addBeam(this.point(path, s, -0.35, -0.3), this.point(path, s, -0.35, ROPE_HEIGHT + 0.25), 0.05, WOOD, 6);
            solid.addBeam(this.point(path, s, -0.35, ROPE_HEIGHT + 0.2), this.point(path, s, 0.2, ROPE_HEIGHT + 0.2), 0.025, STEEL, 6);
            addObstacle(path.at(s, -0.35).x, path.at(s, -0.35).z, 0.15, 'THE ROPE TOW');
        }
        // the wheels at both ends, the motor at the top
        for (const s of [0, L]) {
            const p = path.at(s, 0);
            const y = this.ground.surfaceHeight(p.x, p.z) + ROPE_HEIGHT;
            solid.addCylinder(p.x, y - 0.03, p.z, 0.14, 0.06, 16, DARK);
            solid.addBeam([p.x, y - 1.25, p.z], [p.x, y - 0.03, p.z], 0.05, STEEL, 6);
        }
        this.box(solid, path, L + 1.2, 0, 0.4, [0.9, 0.8, 0.9], YELLOW);
        this.box(solid, path, L + 1.2, 0, 0.85, [1.05, 0.1, 1.05], ROOF);
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, input: PlayerInput) {
        // the belts keep moving
        this.beltOffset = (this.beltOffset - BELT_SPEED * dt / 0.5) % 1;
        this.beltMaterial.diffuseMapOffset = this.beltScroll.set(0, this.beltOffset);
        this.beltMaterial.update();

        const pressed = input.board && !this.boardWasPressed;
        this.boardWasPressed = input.board;

        if (this.ride) {
            // moved off by something else (restart, the piste map)
            if (!player.onCarpet) { this.ride = null; this.setHint(''); return; }
            this.carry(dt, input);
            return;
        }
        if (player.riding || player.onCarpet || player.towed >= 0 || player.airborne) return;

        // near the bottom of one? Ski on, or press E
        let near: Carpet | null = null, nearD = HINT_REACH;
        for (const carpet of this.carpets) {
            const p = carpet.path;
            const d = Math.hypot(player.x - p.x[0], player.z - p.z[0]);
            if (d < nearD) { nearD = d; near = carpet; }
        }
        if (!near) { this.setHint(''); return; }
        if (player.onFoot) { this.setHint(`PUT YOUR SKIS ON (F) FOR THE ${near.name}`); return; }
        const canBoard = player.crashTimer <= 0 && player.speed < 8;
        const what = near.kind === 'carpet' ? 'SKI ONTO THE BELT' : 'SKI UP TO THE ROPE';
        this.setHint(canBoard ? `${near.name}: ${what} OR PRESS E` : `SLOW DOWN FOR THE ${near.name}`);
        if (canBoard && (nearD < ON_REACH || (pressed && nearD < E_REACH))) this.getOn(near);
    }

    private getOn(carpet: Carpet) {
        this.ride = carpet;
        setRideControls('carpet', carpet.kind === 'rope' ? 'ON THE ROPE TOW' : 'ON THE MAGIC CARPET');
        this.along = 0;
        player.onCarpet = true;
        player.chairWait = 9;           // (stand: don't sit down as on a chair's carpet)
        player.speed = 0;
        player.carvingLean = 0;
        player.airRotation = 0;
        player.landedRotation = 0;
        showTrick(carpet.name, 2);
    }

    private carry(dt: number, input: PlayerInput) {
        const carpet = this.ride!;
        const rope = carpet.kind === 'rope';
        const speed = (rope ? ROPE_SPEED : BELT_SPEED) * (input.accelerate ? FAST_FORWARD : 1);
        this.along += speed * dt;
        const p = carpet.path.at(this.along, rope ? ROPE_SIDE : 0);
        // (gliding over from where you got on)
        const pull = Math.min(1, dt * 4);
        player.x += (p.x - player.x) * pull;
        player.z += (p.z - player.z) * pull;
        player.y = this.ground.surfaceHeight(player.x, player.z) + (rope ? 0 : BELT_HEIGHT);
        const turn = ((p.heading - player.heading + 540) % 360) - 180;
        player.heading += Math.sign(turn) * Math.min(Math.abs(turn), 180 * dt);
        player.speed = 0;
        player.chairWait = 9;
        this.setHint(input.accelerate ? 'SPEEDING UP THE LIFT' : `${rope ? 'HOLDING THE ROPE' : 'STAND STILL ON THE BELT'}  ·  HOLD W TO SPEED UP`);
        if (this.along >= carpet.path.length) this.getOff();
    }

    // At the top: off the end, a little way on, and ski away
    private getOff() {
        const carpet = this.ride!;
        this.ride = null;
        const end = carpet.path.at(carpet.path.length, carpet.kind === 'rope' ? ROPE_SIDE + 0.6 : 0);
        player.onCarpet = false;
        player.chairWait = 0;
        player.x = end.x + end.dirX * 2.5;
        player.z = end.z + end.dirZ * 2.5;
        player.y = this.ground.surfaceHeight(player.x, player.z);
        player.heading = end.heading;
        player.speed = 2;
        player.airborne = false;
        player.verticalVelocity = 0;
        player.crashTimer = 0;
        const h = player.heading * Math.PI / 180;
        player.groundVerticalSpeed = player.speed * slopeAlong(player.x, player.z, Math.sin(h), Math.cos(h));
        this.setHint('');
    }

    private setHint(text: string) {
        if (text !== this.hint) { this.hint = text; showHint(text); }
    }
}
