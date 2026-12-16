import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player } from '../player';
import { canvasTexture } from '../liftTextures';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// THE SKI PATROL'S GEAR (the jobs themselves: resortJobs.ts)
//   AKJA         the orange rescue sled, waiting at a rescue point at
//                the top of the piste: the patroller clips into its two
//                handles and skis it down to the injured skier, loads
//                them in and takes them down
//   RESCUE POINT the pole with the red sign and white cross
//   CASUALTY     someone hurt on the piste, lying in the snow, their
//                skis stuck upright in a cross above them (the signal
//                every skier knows: help needed here)
//   CLOSURE      a piste closed: a rope across it between two poles,
//                little orange flags, and the sign in the middle
// --------------------------------------------------

const ORANGE: RGB = [226, 74, 24];
const DARK: RGB = [34, 36, 40];
const STEEL: RGB = [170, 174, 180];
const SKI: RGB = [235, 190, 30];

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
// A real one (like the ones the Swiss patrols use): a long orange
// fibreglass shell with a flat bottom and a raised bow, a black rubber
// rim, aluminium grab rails along the sides, two steel runners under it.
// The patroller skis in front, between two rigid aluminium handles
// hinged at the bow, a hand on each: the sled is pulled like a trailer,
// swinging in behind round the turns.

const SLED_LENGTH = 2.3;
const HANDLE_REACH = 1.55;          // metres (level) from your hands to the bow hinges
const HINGE_U = 0.8;                // where along the shell (0 stern .. 1 bow) the handles hinge

const SHELL: RGB = [232, 82, 22];
const RUBBER: RGB = [26, 26, 28];
const ALU: RGB = [190, 194, 200];
const PAD: RGB = [64, 76, 96];
const BAG: RGB = [214, 60, 30];
const STRAP: RGB = [22, 24, 30];
const HELMET: RGB = [236, 236, 238];
const SKIN: RGB = [214, 168, 140];

// The shell's shape along its length u (0 stern .. 1 bow)
function shellWidth(u: number): number {
    const a = Math.abs(2 * u - 1);
    return 0.31 * Math.sqrt(Math.max(0, 1 - Math.pow(a, u > 0.5 ? 3.2 : 9)));
}
function shellBottom(u: number): number {
    return u > 0.68 ? 0.36 * ((u - 0.68) / 0.32) ** 2 : u < 0.06 ? 0.07 * (1 - u / 0.06) ** 2 : 0;
}
function shellRim(u: number): number {
    return 0.31 + (u > 0.75 ? 0.12 * ((u - 0.75) / 0.25) ** 2 : 0);
}
const along = (u: number) => (u - 0.5) * SLED_LENGTH;

function buildShell(b: MeshBuilder) {
    // the hull: cross-sections from the rim down round the flat bottom
    const rows = 28, cols = 16;
    b.addSurface(rows, cols, (r, c) => {
        const u = r / rows, a = Math.PI * c / cols;
        const w = shellWidth(u), bottom = shellBottom(u), rim = shellRim(u);
        const cx = Math.cos(a), sy = Math.sin(a);
        return [Math.sign(cx) * Math.pow(Math.abs(cx), 0.55) * w, rim - (rim - bottom) * Math.pow(sy, 0.3), along(u)];
    }, { color: (_r, c) => (c === 0 || c === cols ? [200, 70, 20] : SHELL) });
    // the rubber rim, all the way round
    const rim: [number, number, number][] = [];
    for (let i = 0; i <= 30; i++) { const u = i / 30; rim.push([shellWidth(u), shellRim(u), along(u)]); }
    for (let i = 30; i >= 0; i--) { const u = i / 30; rim.push([-shellWidth(u), shellRim(u), along(u)]); }
    b.addTube(rim, 0.022, 6, RUBBER, true);
    // the grab rails on their brackets, and the runners under the bottom
    for (const side of [-1, 1]) {
        const rail: [number, number, number][] = [];
        for (let i = 0; i <= 12; i++) {
            const u = 0.14 + 0.62 * i / 12;
            rail.push([side * (shellWidth(u) + 0.05), shellRim(u) - 0.07, along(u)]);
        }
        b.addTube(rail, 0.013, 6, ALU);
        for (const u of [0.14, 0.45, 0.76]) {
            b.addBeam([side * (shellWidth(u) + 0.05), shellRim(u) - 0.07, along(u)], [side * (shellWidth(u) - 0.005), shellRim(u) - 0.07, along(u)], 0.012, ALU, 6);
        }
        const runner: [number, number, number][] = [];
        for (let i = 0; i <= 12; i++) {
            const u = 0.08 + 0.66 * i / 12;
            runner.push([side * 0.12, shellBottom(u) - 0.008, along(u)]);
        }
        b.addTube(runner, 0.011, 6, ALU);
        // the hinge brackets the handles clip into
        const u = HINGE_U;
        b.addRoundedBox([side * (shellWidth(u) + 0.03), shellRim(u) - 0.02, along(u)], [0.06, 0.08, 0.12], 0.3, ALU);
    }
    // the foam pad on the bottom
    b.addRoundedBox([0, 0.045, along(0.42)], [0.4, 0.05, 1.5], 0.4, PAD);
}

// The patient, wrapped up: the vacuum mattress and rescue bag, strapped
// in, the helmeted head at the front (towards you)
function buildPatient(b: MeshBuilder) {
    b.addRoundedBox([0, 0.2, along(0.4)], [0.48, 0.26, 1.62], 0.55, BAG);
    b.addRoundedBox([0, 0.33, along(0.38)], [0.36, 0.08, 1.3], 0.6, [190, 48, 26]);
    for (const u of [0.18, 0.4, 0.6]) {
        b.addRoundedBox([0, 0.345, along(u)], [0.53, 0.03, 0.06], 0.4, STRAP);
        b.addRoundedBox([0, 0.37, along(u)], [0.06, 0.02, 0.07], 0.3, ALU);
    }
    const head = along(0.79);
    b.addEllipsoid([0, 0.27, head], [0.12, 0.13, 0.14], { sides: 14, stacks: 8, color: HELMET });
    b.addEllipsoid([0, 0.3, head - 0.12], [0.085, 0.07, 0.04], { sides: 10, stacks: 6, color: SKIN });
    b.addRoundedBox([0, 0.32, head - 0.14], [0.17, 0.045, 0.02], 0.5, [20, 30, 50]);
}

const hingeLocal = (side: number) => new pc.Vec3(side * (shellWidth(HINGE_U) + 0.03), shellRim(HINGE_U) - 0.02, along(HINGE_U));

export class Akja {
    private readonly ground: ResortGround;
    private readonly sled: pc.Entity;
    private readonly patient: pc.Entity;
    private readonly bars: pc.Entity[] = [];
    private hitched = false;
    // the bow hinge and the stern (the trailer's two ends), on the map
    private bx = 0; private bz = 0;
    private tx = 0; private tz = 0;
    private readonly hands = [new pc.Vec3(), new pc.Vec3()];
    private readonly hinge = new pc.Vec3();
    private readonly dir = new pc.Vec3();
    private readonly q = new pc.Quat();
    private readonly q2 = new pc.Quat();
    private readonly axis = new pc.Vec3();
    private readonly handPoint: (side: number, out: pc.Vec3) => pc.Vec3;

    constructor(ground: ResortGround, handPoint: (side: number, out: pc.Vec3) => pc.Vec3) {
        this.ground = ground;
        this.handPoint = handPoint;
        const shell = new MeshBuilder();
        buildShell(shell);
        this.sled = entity('Akja', shell);
        const patient = new MeshBuilder();
        buildPatient(patient);
        this.patient = new pc.Entity('Akja patient');
        this.patient.addComponent('render', { meshInstances: [new pc.MeshInstance(patient.toMesh(app.graphicsDevice), plain())], castShadows: true, receiveShadows: true });
        this.sled.addChild(this.patient);
        this.patient.enabled = false;
        this.sled.enabled = false;
        // the handles: aluminium tubes with a black grip at your end
        const metal = new pc.StandardMaterial();
        metal.diffuse = new pc.Color(0.72, 0.74, 0.77);
        metal.metalness = 0.7;
        metal.useMetalness = true;
        metal.gloss = 0.65;
        metal.update();
        for (let i = 0; i < 2; i++) {
            const bar = new pc.Entity('Akja handle');
            bar.addComponent('render', { type: 'cylinder', castShadows: true });
            bar.render!.meshInstances[0].material = metal;
            bar.enabled = false;
            app.root.addChild(bar);
            this.bars.push(bar);
        }
        // (moved after the skier has been drawn this frame, so the
        // handles end exactly in the gloves)
        app.on('prerender', () => { if (this.hitched) this.follow(); });
    }

    // Waiting at a rescue point, unhitched, the handles stowed inside
    park(x: number, z: number, heading: number) {
        const h = heading * Math.PI / 180;
        const fx = Math.sin(h), fz = Math.cos(h);
        const hz = along(HINGE_U);
        this.bx = x + fx * hz; this.bz = z + fz * hz;
        this.tx = this.bx - fx * (hz - along(0)); this.tz = this.bz - fz * (hz - along(0));
        this.hitched = false;
        player.akja = false;
        this.sled.enabled = true;
        for (const bar of this.bars) bar.enabled = false;
        this.pose();
    }

    // Clip the handles in: it comes along behind you
    hitch() {
        this.hitched = true;
        player.akja = true;
        this.sled.enabled = true;
        for (const bar of this.bars) bar.enabled = true;
        // (turned round to trail behind you, if it isn't already)
        const h = player.heading * Math.PI / 180;
        const fx = Math.sin(h), fz = Math.cos(h);
        const sx = this.bx - this.tx, sz = this.bz - this.tz;
        if (sx * fx + sz * fz < 0) {
            const l = along(HINGE_U) - along(0);
            this.bx = player.x - fx * HANDLE_REACH; this.bz = player.z - fz * HANDLE_REACH;
            this.tx = this.bx - fx * l; this.tz = this.bz - fz * l;
        }
        this.follow();
    }

    hide() {
        this.hitched = false;
        player.akja = false;
        this.sled.enabled = false;
        this.patient.enabled = false;
        for (const bar of this.bars) bar.enabled = false;
    }

    setPatient(on: boolean) {
        this.patient.enabled = on;
    }

    get attached(): boolean {
        return this.hitched;
    }

    // Its middle and heading (where a patient goes in)
    middle(): { x: number; z: number; heading: number } {
        const l = Math.hypot(this.bx - this.tx, this.bz - this.tz) || 1;
        const fx = (this.bx - this.tx) / l, fz = (this.bz - this.tz) / l;
        const back = along(HINGE_U) - along(0.42);
        return { x: this.bx - fx * back, z: this.bz - fz * back, heading: Math.atan2(fx, fz) * 180 / Math.PI };
    }

    // Pulled along: the hinges stay a handle's length behind your hands,
    // and the stern follows the bow (a trailer, swinging in behind)
    private follow() {
        const [left, right] = this.hands;
        this.handPoint(1, left);
        this.handPoint(-1, right);
        const hx = (left.x + right.x) / 2, hz = (left.z + right.z) / 2;
        let dx = this.bx - hx, dz = this.bz - hz;
        let d = Math.hypot(dx, dz);
        if (d < 1e-3) { const h = player.heading * Math.PI / 180; dx = -Math.sin(h); dz = -Math.cos(h); d = 1; }
        this.bx = hx + dx / d * HANDLE_REACH;
        this.bz = hz + dz / d * HANDLE_REACH;
        const l = along(HINGE_U) - along(0);
        let sx = this.tx - this.bx, sz = this.tz - this.bz;
        const sl = Math.hypot(sx, sz) || 1;
        sx /= sl; sz /= sl;
        this.tx = this.bx + sx * l;
        this.tz = this.bz + sz * l;
        this.pose();
        // the handles: from each hinge to that hand
        const world = this.sled.getWorldTransform();
        this.bars.forEach((bar, i) => {
            const side = i ? -1 : 1;
            world.transformPoint(hingeLocal(side), this.hinge);
            const hand = this.hands[i];
            this.dir.sub2(hand, this.hinge);
            const len = this.dir.length();
            this.dir.mulScalar(1 / (len || 1));
            bar.setPosition((hand.x + this.hinge.x) / 2, (hand.y + this.hinge.y) / 2, (hand.z + this.hinge.z) / 2);
            // (a cylinder stands along +Y: turn +Y onto the handle)
            this.axis.set(this.dir.z, 0, -this.dir.x);
            const angle = Math.acos(Math.max(-1, Math.min(1, this.dir.y))) * 180 / Math.PI;
            if (this.axis.lengthSq() > 1e-8) this.q.setFromAxisAngle(this.axis.normalize(), angle);
            else this.q.set(0, 0, 0, 1);
            bar.setRotation(this.q);
            bar.setLocalScale(0.032, len, 0.032);
        });
    }

    // Sat on the snow: along the slope under it, and tipped with it
    private pose() {
        const g = this.ground;
        const fx0 = this.bx - this.tx, fz0 = this.bz - this.tz;
        const l = Math.hypot(fx0, fz0) || 1;
        const fx = fx0 / l, fz = fz0 / l;
        const back = along(HINGE_U);
        const cx = this.bx - fx * back, cz = this.bz - fz * back;
        const heading = Math.atan2(fx, fz) * 180 / Math.PI;
        const front = g.surfaceHeight(cx + fx * 0.9, cz + fz * 0.9), rear = g.surfaceHeight(cx - fx * 0.9, cz - fz * 0.9);
        const px = fz, pz = -fx;
        const leftH = g.surfaceHeight(cx - px * 0.3, cz - pz * 0.3), rightH = g.surfaceHeight(cx + px * 0.3, cz + pz * 0.3);
        const pitch = -Math.atan2(front - rear, 1.8) * 180 / Math.PI;
        const roll = Math.atan2(rightH - leftH, 0.6) * 180 / Math.PI;
        const y = Math.max(front, rear, g.surfaceHeight(cx, cz)) - 0.02 + g.drawnLift(cx, cz);
        this.q.setFromEulerAngles(0, heading, 0);
        this.q2.setFromEulerAngles(pitch, 0, roll);
        this.sled.setPosition(cx, y, cz);
        this.sled.setRotation(this.q.mul(this.q2));
    }
}

// ---------- A RESCUE POINT ----------
// Where an akja waits: the orange pole with the red sign and white cross

export function rescuePoint(ground: ResortGround, x: number, z: number): pc.Entity {
    const b = new MeshBuilder();
    const y = ground.surfaceHeight(x, z);
    b.addBeam([x, y - 0.4, z], [x, y + 2.2, z], 0.04, ORANGE, 8);
    b.addBeam([x, y + 2.2, z], [x, y + 2.3, z], 0.042, DARK, 8);
    b.addRoundedBox([x, y + 1.95, z], [0.5, 0.5, 0.03], 0.1, [200, 24, 30]);
    b.addRoundedBox([x, y + 1.95, z], [0.34, 0.1, 0.04], 0.1, [245, 245, 245]);
    b.addRoundedBox([x, y + 1.95, z], [0.1, 0.34, 0.04], 0.1, [245, 245, 245]);
    return entity('Rescue point', b);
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
