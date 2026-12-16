import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player } from '../player';
import { canvasTexture } from '../liftTextures';
import type { Person } from './resortSkiers.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// THE SKI PATROL'S GEAR (the jobs themselves: resortJobs.ts)
//   AKJA         the orange rescue sled: a boat-shaped shell the injured
//                skier lies in, wrapped up, towed by the patroller
//                skiing in front between its two long handles
//   CASUALTY     someone hurt on the piste, lying in the snow, their
//                skis stuck upright in a cross above them (the signal
//                every skier knows: help needed here)
//   CLOSURE      a piste closed: a rope across it between two poles,
//                little orange flags, and the sign in the middle
// --------------------------------------------------

const ORANGE: RGB = [226, 74, 24];
const DARK: RGB = [34, 36, 40];
const STEEL: RGB = [170, 174, 180];
const BLANKET: RGB = [196, 40, 36];
const SKI: RGB = [235, 190, 30];

const SLED_BEHIND = 3.1;            // metres from you to the sled's middle

function material(): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuseVertexColor = true;
    m.useMetalness = true;
    m.metalness = 0;
    m.gloss = 0.45;
    m.cull = pc.CULLFACE_NONE;
    m.update();
    return m;
}
let shared: pc.StandardMaterial | null = null;
const plain = () => shared ?? (shared = material());

function entity(name: string, b: MeshBuilder, mat = plain()): pc.Entity {
    const e = new pc.Entity(name);
    e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), mat)], castShadows: true, receiveShadows: true });
    app.root.addChild(e);
    return e;
}

// ---------- THE AKJA ----------

export class Akja {
    private readonly ground: ResortGround;
    private readonly sled: pc.Entity;
    private readonly bars: pc.Entity[] = [];
    private x = 0; private z = 0; private heading = 0;
    private readonly yaw = new pc.Quat();
    private readonly tilt = new pc.Quat();
    private readonly up = new pc.Vec3();

    constructor(ground: ResortGround) {
        this.ground = ground;
        const b = new MeshBuilder();
        // the shell: a long open boat, its bow (forwards, +z) curving up
        const rows = 16, cols = 12, length = 2.5;
        b.addSurface(rows, cols, (r, c) => {
            const u = r / rows, a = Math.PI * c / cols;
            const w = 0.36 * Math.pow(Math.sin(Math.PI * Math.min(0.98, Math.max(0.02, u))), 0.35);
            const d = 0.3 * Math.pow(Math.sin(Math.PI * Math.min(0.98, Math.max(0.02, u))), 0.25);
            const bow = 0.28 * Math.max(0, (u - 0.78) / 0.22) ** 2;
            return [Math.cos(a) * w, 0.32 - Math.sin(a) * d + bow, (u - 0.5) * length];
        }, { color: () => ORANGE });
        // its rim, and the wrapped-up patient's blanket and head
        const rim: [number, number, number][] = [];
        for (let i = 0; i <= 24; i++) {
            const u = i / 24, w = 0.36 * Math.pow(Math.sin(Math.PI * Math.min(0.98, Math.max(0.02, u))), 0.35);
            rim.push([w, 0.33 + 0.28 * Math.max(0, (u - 0.78) / 0.22) ** 2, (u - 0.5) * length]);
        }
        b.addTube(rim, 0.025, 6, DARK);
        b.addTube(rim.map(([x, y, z]) => [-x, y, z]), 0.025, 6, DARK);
        b.addRoundedBox([0, 0.3, -0.15], [0.5, 0.26, 1.7], 0.5, BLANKET);
        b.addEllipsoid([0, 0.34, 0.82], [0.12, 0.12, 0.13], { sides: 10, stacks: 6, color: [60, 60, 66] });
        // the straps over the blanket
        for (const z of [-0.6, 0, 0.5]) b.addRoundedBox([0, 0.44, z], [0.56, 0.03, 0.07], 0.3, DARK);
        this.sled = entity('Akja', b);
        this.sled.enabled = false;
        // the two long handles, from the bow to your hands
        for (let i = 0; i < 2; i++) {
            const bar = new pc.Entity('Akja handle');
            bar.addComponent('render', { type: 'cylinder', castShadows: true });
            const m = new pc.StandardMaterial();
            m.diffuse = new pc.Color(0.67, 0.68, 0.7);
            m.metalness = 0.6;
            m.useMetalness = true;
            m.gloss = 0.6;
            m.update();
            bar.render!.meshInstances[0].material = m;
            bar.enabled = false;
            app.root.addChild(bar);
            this.bars.push(bar);
        }
    }

    // Loaded: the sled appears behind you (the patient is wrapped up in it)
    attach(patient: Person | null) {
        if (patient) patient.root.enabled = false;
        const h = player.heading * Math.PI / 180;
        this.x = player.x - Math.sin(h) * SLED_BEHIND;
        this.z = player.z - Math.cos(h) * SLED_BEHIND;
        this.heading = player.heading;
        this.sled.enabled = true;
        for (const bar of this.bars) bar.enabled = true;
        this.update();
    }

    detach() {
        this.sled.enabled = false;
        for (const bar of this.bars) bar.enabled = false;
    }

    get attached(): boolean {
        return this.sled.enabled;
    }

    // Every frame: it follows you, sliding along where you went
    update() {
        if (!this.sled.enabled) return;
        const dx = player.x - this.x, dz = player.z - this.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.01) {
            // (pulled along the handles: always SLED_BEHIND metres behind)
            this.x = player.x - dx / d * SLED_BEHIND;
            this.z = player.z - dz / d * SLED_BEHIND;
            this.heading = Math.atan2(dx, dz) * 180 / Math.PI;
        }
        const g = this.ground;
        const h = this.heading * Math.PI / 180, fx = Math.sin(h), fz = Math.cos(h);
        const y = g.surfaceHeight(this.x, this.z) + g.drawnLift(this.x, this.z);
        const front = g.surfaceHeight(this.x + fx, this.z + fz), back = g.surfaceHeight(this.x - fx, this.z - fz);
        const pitch = -Math.atan2(front - back, 2) * 180 / Math.PI;
        this.yaw.setFromEulerAngles(0, this.heading, 0);
        this.tilt.setFromEulerAngles(pitch, 0, 0);
        this.sled.setPosition(this.x, y, this.z);
        this.sled.setRotation(this.yaw.mul(this.tilt));
        // the handles: from the bow's corners to your hands
        const px = Math.cos(h), pz = -Math.sin(h);
        this.bars.forEach((bar, i) => {
            const side = i ? 1 : -1;
            const ax = this.x + fx * 1.15 + px * side * 0.3, az = this.z + fz * 1.15 + pz * side * 0.3;
            const ay = g.surfaceHeight(ax, az) + 0.45;
            const bx = player.x - fx * 0.15 + px * side * 0.32, bz = player.z - fz * 0.15 + pz * side * 0.32;
            const by = player.y + 0.85;
            const len = Math.hypot(bx - ax, by - ay, bz - az);
            bar.setPosition((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
            this.up.set(bx - ax, by - ay, bz - az).normalize();
            // (a cylinder stands along +Y: turn +Y onto the handle)
            const axis = new pc.Vec3(this.up.z, 0, -this.up.x);
            const angle = Math.acos(Math.max(-1, Math.min(1, this.up.y))) * 180 / Math.PI;
            const q = new pc.Quat();
            if (axis.lengthSq() > 1e-8) q.setFromAxisAngle(axis.normalize(), angle);
            bar.setRotation(q);
            bar.setLocalScale(0.035, len, 0.035);
        });
    }
}

// ---------- THE CASUALTY'S CROSSED SKIS ----------

export function crossedSkis(ground: ResortGround, x: number, z: number, heading: number): pc.Entity {
    const b = new MeshBuilder();
    // two skis stuck tail-down in the snow, crossed in an X, facing up the hill
    for (const side of [-1, 1]) {
        const lean = side * 0.42;
        const top: [number, number, number] = [Math.sin(lean) * 1.55, 1.45, 0];
        b.addBeam([-top[0] * 0.18, -0.25, 0], top, 0.045, SKI, 4);
        b.addBeam([-top[0] * 0.18, -0.25, 0.03], [top[0], top[1], 0.03], 0.02, DARK, 4);
    }
    const e = entity('Crossed skis', b);
    e.setPosition(x, ground.surfaceHeight(x, z), z);
    e.setEulerAngles(0, heading, 0);
    return e;
}

// ---------- A CLOSED PISTE ----------

let signMaterial: pc.StandardMaterial | null = null;
function sign(): pc.StandardMaterial {
    if (signMaterial) return signMaterial;
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f07a1c';
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#141414';
    ctx.fillRect(10, 10, 492, 236);
    ctx.fillStyle = '#f07a1c';
    ctx.fillRect(22, 22, 468, 212);
    ctx.fillStyle = '#141414';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // (each line shrunk to fit inside the border)
    const line = (text: string, size: number, y: number) => {
        ctx.font = `bold ${size}px Arial, Helvetica, sans-serif`;
        const w = ctx.measureText(text).width;
        if (w > 420) ctx.font = `bold ${Math.floor(size * 420 / w)}px Arial, Helvetica, sans-serif`;
        ctx.fillText(text, 256, y);
    };
    line('PISTE GESPERRT', 64, 92);
    line('CLOSED · FERMÉE · CHIUSA', 40, 172);
    const m = new pc.StandardMaterial();
    m.diffuseMap = canvasTexture(canvas, 'Piste closed', true);
    m.gloss = 0.3;
    m.update();
    signMaterial = m;
    return m;
}

// A rope across the piste at (x, z), the piste running (dirX, dirZ),
// `half` metres wide each side; the sign faces up the piste
export function closureAt(ground: ResortGround, x: number, z: number, dirX: number, dirZ: number, half: number): pc.Entity {
    const root = new pc.Entity('Piste closure');
    app.root.addChild(root);
    const b = new MeshBuilder();
    const px = dirZ, pz = -dirX;
    const width = Math.min(half + 1, 30);
    const pole = (t: number) => {
        const qx = x + px * t, qz = z + pz * t, y = ground.surfaceHeight(qx, qz);
        b.addBeam([qx, y - 0.3, qz], [qx, y + 1.3, qz], 0.03, ORANGE, 6);
        b.addBeam([qx, y + 1.3, qz], [qx, y + 1.45, qz], 0.032, DARK, 6);
        return [qx, y + 1.1, qz] as [number, number, number];
    };
    // poles every ~8 m, the rope sagging between them, flags along it
    const count = Math.max(2, Math.round(width * 2 / 8) + 1);
    const tops = Array.from({ length: count }, (_, i) => pole(-width + i * width * 2 / (count - 1)));
    for (let i = 1; i < tops.length; i++) {
        const [ax, ay, az] = tops[i - 1], [bx, by, bz] = tops[i];
        const rope: [number, number, number][] = [];
        for (let k = 0; k <= 8; k++) {
            const t = k / 8;
            rope.push([ax + (bx - ax) * t, ay + (by - ay) * t - Math.sin(Math.PI * t) * 0.22, az + (bz - az) * t]);
        }
        b.addTube(rope, 0.012, 4, DARK);
        for (let k = 1; k < 8; k += 2) {
            const [fx, fy, fz] = rope[k];
            b.addSurface(1, 1, (r, c) => [fx + px * c * 0.22, fy - 0.03 - (r ? 0 : 0.16) - c * 0.05, fz + pz * c * 0.22], { color: () => ORANGE, facing: [dirX, 0, dirZ] });
        }
    }
    root.addChild(entity('Closure rope', b));
    // the sign, on two posts in the middle, facing anyone coming down
    const sy = ground.surfaceHeight(x, z);
    const posts = new MeshBuilder();
    for (const side of [-1, 1]) posts.addBeam([x + px * side * 0.75, sy - 0.3, z + pz * side * 0.75], [x + px * side * 0.75, sy + 1.9, z + pz * side * 0.75], 0.035, STEEL, 6);
    root.addChild(entity('Closure posts', posts));
    // (printed on both sides: a plane lies flat, stood up across the piste)
    const yaw = Math.atan2(dirX, dirZ) * 180 / Math.PI;
    for (const back of [0, 1]) {
        const board = new pc.Entity('Closure sign');
        board.addComponent('render', { type: 'plane', castShadows: !back });
        board.render!.meshInstances[0].material = sign();
        const o = back ? 0.03 : -0.03;
        board.setPosition(x + dirX * o, sy + 1.45, z + dirZ * o);
        board.setEulerAngles(90, yaw + (back ? 0 : 180), 0);
        board.setLocalScale(1.6, 1, 0.8);
        root.addChild(board);
    }
    return root;
}
