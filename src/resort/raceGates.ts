import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { soundSystem, soundOutput } from '../audio';
import { throwSnow } from '../effects/snowSpray';
import type { RGB } from '../meshBuilder';

// --------------------------------------------------
// RACE GATES YOU CAN HIT
// Real slalom and giant slalom poles stand on a spring joint in the
// snow: a racer cuts so close that they knock the pole flat, and it
// swings up again behind them. So here every pole is a thing of its own:
//   - ski into it and it goes down the way you hit it, harder the faster
//     you go; its joint pulls it up again and it wobbles till it stands
//   - the panel between the two poles is cloth: it moves with them,
//     ripples in the wind, and tears off the pole that was knocked away
//     (its fastening opens, as on real ones) and flaps from the other
//   - it costs you a little speed, a clack and some snow
//
// All of them are one mesh, only sent to the graphics card again while
// something moves near you.
// --------------------------------------------------

const HEIGHT = 1.85;                // metres of pole above the snow
const FAT = 0.017;                  // its radius
const REACH = 0.36;                 // metres: this near your middle, it hits you
const STIFF = 62, LOOSE = 3.4;      // the joint's spring and how soon it stops wobbling
const FLAT = 1.5;                   // radians: pressed down to the snow
const SIDES = 7, RINGS = 6;         // points round a pole, and up it
const COLS = 8, ROWS = 4;           // squares of the panel
const NEAR = 90;                    // metres: panels further away don't ripple
const TIP: RGB = [30, 30, 30];

interface Pole {
    x: number; y: number; z: number;        // where it goes into the snow
    leanX: number; leanZ: number;           // how far it leans (radians, along world x and z)
    vx: number; vz: number;                 // ...and how fast that changes
    hit: number;                            // seconds till it can be hit again
}
interface Edge { x: number; y: number; z: number; vx: number; vy: number; vz: number }
interface Flag {
    poles: [Pole, Pole];                    // the inner one, the outer one
    top: number; bottom: number;            // the panel's heights up the pole
    wide: number;
    dirX: number; dirZ: number;             // the way the course goes
    color: RGB;
    loose: -1 | 0 | 1;                      // the pole it has torn off (-1: none)
    corners: [Edge, Edge];                  // that edge, top and bottom, flying free
    first: number;                          // its first point in the mesh
    awake: number;                          // seconds it still needs drawing anew
}

const POLE_POINTS = SIDES * (RINGS + 1);
const PANEL_POINTS = (COLS + 1) * (ROWS + 1);
const POINTS = POLE_POINTS * 2 + PANEL_POINTS * 2;
const ring = Array.from({ length: SIDES }, (_, k) => [Math.cos(k / SIDES * Math.PI * 2), Math.sin(k / SIDES * Math.PI * 2)]);

export interface FlagPlace { a: [number, number, number]; b: [number, number, number]; tall: number; dirX: number; dirZ: number; color: RGB }

export class RaceGates {
    readonly entity = new pc.Entity('Race gates');
    hits = 0;                               // poles you've knocked over this run
    private readonly flags: Flag[] = [];
    private readonly positions: Float32Array;
    private readonly normals: Float32Array;
    private readonly mesh: pc.Mesh;
    private clock = 0;
    private lastX = NaN;
    private lastZ = NaN;

    constructor(places: FlagPlace[], material: pc.Material) {
        const count = places.length * POINTS;
        this.positions = new Float32Array(count * 3);
        this.normals = new Float32Array(count * 3);
        const colors = new Uint8Array(count * 4).fill(255);
        const indices: number[] = [];
        const pole = ([x, y, z]: [number, number, number]): Pole => ({ x, y, z, leanX: 0, leanZ: 0, vx: 0, vz: 0, hit: 0 });
        const edge = (): Edge => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
        places.forEach((p, n) => {
            const first = n * POINTS;
            this.flags.push({
                poles: [pole(p.a), pole(p.b)], top: 1.68, bottom: 1.68 - p.tall, wide: Math.hypot(p.b[0] - p.a[0], p.b[2] - p.a[2]),
                dirX: p.dirX, dirZ: p.dirZ, color: p.color, loose: -1, corners: [edge(), edge()], first, awake: 0
            });
            for (let k = 0; k < POINTS; k++) {
                const top = k < POLE_POINTS * 2 && Math.floor((k % POLE_POINTS) / SIDES) === RINGS;
                colors.set(top ? TIP : p.color.map(deep), (first + k) * 4);
            }
            for (const side of [0, 1]) for (let r = 0; r < RINGS; r++) for (let k = 0; k < SIDES; k++) {
                const a = first + side * POLE_POINTS + r * SIDES + k, b = first + side * POLE_POINTS + r * SIDES + (k + 1) % SIDES;
                indices.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
            }
            for (const face of [0, 1]) for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
                const a = first + POLE_POINTS * 2 + face * PANEL_POINTS + r * (COLS + 1) + c, b = a + 1, d = a + COLS + 1;
                if (face) indices.push(a, b, d, b, d + 1, d); else indices.push(a, d, b, b, d, d + 1);
            }
        });
        for (const f of this.flags) this.shape(f);
        this.mesh = new pc.Mesh(app.graphicsDevice);
        this.mesh.clear(true, false);
        this.mesh.setPositions(this.positions);
        this.mesh.setNormals(this.normals);
        this.mesh.setColors32(colors);
        this.mesh.setIndices(indices);
        this.mesh.update();
        this.entity.addComponent('render', { meshInstances: [new pc.MeshInstance(this.mesh, material)], castShadows: true, receiveShadows: true });
        app.root.addChild(this.entity);
    }

    // Everything upright again (a new run)
    reset() {
        this.hits = 0;
        this.lastX = NaN;
        for (const f of this.flags) {
            for (const p of f.poles) p.leanX = p.leanZ = p.vx = p.vz = p.hit = 0;
            f.loose = -1;
            f.awake = 0.1;
        }
    }

    update(dt: number) {
        if (dt <= 0) return;
        dt = Math.min(dt, 0.05);
        this.clock += dt;
        const x0 = this.lastX, z0 = this.lastZ;
        this.lastX = player.x; this.lastZ = player.z;
        const moved = Math.hypot(player.x - x0, player.z - z0);
        const canHit = moved < 5 && !player.riding && !player.gliding;     // (NaN the first time: false)
        let changed = false;
        for (const f of this.flags) {
            const [a, b] = f.poles, away = Math.hypot(a.x - player.x, a.z - player.z);
            if (canHit && away < 6) this.meet(f, x0, z0, dt);
            if (away > NEAR && f.awake <= 0) continue;
            if (f.awake > 0) {
                f.awake -= dt;
                const steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps;
                for (let k = 0; k < steps; k++) {
                    this.swing(a, h);
                    this.swing(b, h);
                    if (f.loose >= 0) this.flap(f, h);
                }
            }
            this.shape(f);
            changed = true;
        }
        if (!changed) return;
        this.mesh.setPositions(this.positions);
        this.mesh.setNormals(this.normals);
        this.mesh.update(pc.PRIMITIVE_TRIANGLES, false);
    }

    destroy() {
        this.entity.destroy();
    }

    // ---------- HITTING ONE ----------

    // The nearest you came to a pole since the last frame (your way, a
    // straight line), and right through a panel
    private meet(f: Flag, x0: number, z0: number, dt: number) {
        const mx = player.x - x0, mz = player.z - z0, long = mx * mx + mz * mz;
        for (const p of f.poles) p.hit = Math.max(0, p.hit - dt);
        if (long < 1e-8) return;
        const speed = Math.sqrt(long) / dt;
        f.poles.forEach((p, n) => {
            // (where it is at the height of your knees and hips: a pole
            // that's down lies under your skis)
            const bent = Math.hypot(p.leanX, p.leanZ);
            if (p.hit > 0 || bent > 0.9) return;
            if (player.y > p.y + HEIGHT * Math.cos(bent)) return;           // (jumped over it)
            const t = Math.max(0, Math.min(1, ((p.x - x0) * mx + (p.z - z0) * mz) / long));
            const dx = p.x - x0 - mx * t, dz = p.z - z0 - mz * t, d = Math.hypot(dx, dz);
            if (d > REACH) return;
            this.knock(f, n as 0 | 1, mx, mz, dx, dz, d, speed);
        });
        // between the two: into the cloth, taking both poles with you
        const [a, b] = f.poles;
        if (f.loose >= 0 || a.hit > 0 || b.hit > 0) return;
        const ux = b.x - a.x, uz = b.z - a.z, cross = mx * uz - mz * ux;
        if (Math.abs(cross) < 1e-6) return;
        const t = ((a.x - x0) * uz - (a.z - z0) * ux) / cross, u = ((a.x - x0) * mz - (a.z - z0) * mx) / cross;
        if (t < 0 || t > 1 || u < 0 || u > 1 || player.y > a.y + f.top) return;
        this.knock(f, 0, mx, mz, 0, 0, 0, speed * (1 - 0.4 * u));
        this.knock(f, 1, mx, mz, 0, 0, 0, speed * (0.6 + 0.4 * u));
    }

    private knock(f: Flag, n: 0 | 1, mx: number, mz: number, dx: number, dz: number, d: number, speed: number) {
        const p = f.poles[n], l = Math.hypot(mx, mz);
        const full = 1 - 0.55 * d / REACH;                  // (a graze, or full on)
        // down the way you go, and a little out to the side you brush it to
        let wx = mx / l + (d > 0.02 ? dx / d * 0.45 : 0), wz = mz / l + (d > 0.02 ? dz / d * 0.45 : 0);
        const w = Math.hypot(wx, wz) || 1;
        wx /= w; wz /= w;
        const push = Math.min(24, speed * 1.5) * full;
        p.vx += wx * push; p.vz += wz * push;
        p.hit = 0.35;
        f.awake = 9;
        this.hits++;
        if (f.loose < 0 && push > 6) this.tear(f, n);
        // (you feel it: a little speed gone, more if you ran straight into it)
        player.speed *= 1 - 0.035 * full * Math.min(1, speed / 10);
        throwSnow(p.x, p.y + 0.15, p.z, mx / l * speed * 0.35, 1.6, mz / l * speed * 0.35, Math.round(4 + 8 * full));
        clack(Math.min(1, speed / 16) * full);
    }

    // The panel's edge comes off a pole
    private tear(f: Flag, n: 0 | 1) {
        f.loose = n;
        const p = f.poles[n];
        [f.top, f.bottom].forEach((h, k) => {
            const e = f.corners[k];
            const [x, y, z] = along(p, h);
            Object.assign(e, { x, y, z, vx: p.vx * h * 0.6, vy: 1.2, vz: p.vz * h * 0.6 });
        });
    }

    // ---------- HOW THEY MOVE ----------

    private swing(p: Pole, h: number) {
        p.vx += (-STIFF * p.leanX - LOOSE * p.vx) * h;
        p.vz += (-STIFF * p.leanZ - LOOSE * p.vz) * h;
        p.leanX += p.vx * h; p.leanZ += p.vz * h;
        const bent = Math.hypot(p.leanX, p.leanZ);
        if (bent > FLAT) {
            // (down on the snow: it slaps on it and comes back)
            const k = FLAT / bent, nx = p.leanX / bent, nz = p.leanZ / bent, out = p.vx * nx + p.vz * nz;
            p.leanX *= k; p.leanZ *= k;
            if (out > 0) { p.vx -= nx * out * 1.25; p.vz -= nz * out * 1.25; }
        }
    }

    // The torn-off edge: cloth hanging from the other pole, in the wind
    private flap(f: Flag, h: number) {
        const held = f.poles[f.loose ? 0 : 1];
        const top = f.corners[0], tall = f.top - f.bottom;
        [f.top, f.bottom].forEach((up, k) => {
            const e = f.corners[k];
            const wind = 1.1 + Math.sin(this.clock * 2.3 + f.first) + 0.7 * Math.sin(this.clock * 6.1 + k * 1.4 + f.first);
            e.vx += (f.dirX * wind * 2.2 - e.vx * 1.9) * h;
            e.vz += (f.dirZ * wind * 2.2 - e.vz * 1.9) * h;
            e.vy += (-5.5 - e.vy * 1.9) * h;
            const px = e.x, py = e.y, pz = e.z;
            e.x += e.vx * h; e.y += e.vy * h; e.z += e.vz * h;
            const [ax, ay, az] = along(held, up);
            stay(e, ax, ay, az, f.wide);
            // (the cloth keeps its shape: across, and corner to corner)
            const [cx, cy, cz] = along(held, k ? f.top : f.bottom);
            stay(e, cx, cy, cz, Math.hypot(f.wide, tall));
            if (k) { const d = Math.hypot(e.x - top.x, e.y - top.y, e.z - top.z) || 1; const s = tall / d; e.x = top.x + (e.x - top.x) * s; e.y = top.y + (e.y - top.y) * s; e.z = top.z + (e.z - top.z) * s; }
            e.y = Math.max(e.y, held.y + 0.03);
            e.vx = (e.x - px) / h; e.vy = (e.y - py) / h; e.vz = (e.z - pz) / h;
            const v = Math.hypot(e.vx, e.vy, e.vz);
            if (v > 14) { e.vx *= 14 / v; e.vy *= 14 / v; e.vz *= 14 / v; }
        });
        f.awake = Math.max(f.awake, 0.5);           // (it never lies quite still)
    }

    // ---------- DRAWING ONE ----------

    private shape(f: Flag) {
        const P = this.positions, N = this.normals;
        let o = f.first * 3;
        for (const p of f.poles) {
            for (let r = 0; r <= RINGS; r++) {
                // (the last bit is the black tip)
                const h = r === RINGS ? HEIGHT : r === RINGS - 1 ? HEIGHT - 0.1 : (HEIGHT - 0.1) * r / (RINGS - 1);
                const [x, y, z] = along(p, h);
                const flat = Math.min(1, Math.hypot(p.leanX, p.leanZ) / FLAT);
                for (const [c, s] of ring) {
                    P[o] = x + c * FAT; P[o + 1] = y - (r ? 0 : 0.15) + s * FAT * flat; P[o + 2] = z + s * FAT * (1 - flat * 0.5);
                    N[o] = c; N[o + 1] = 0.12 + s * flat * 0.7; N[o + 2] = s;
                    o += 3;
                }
            }
        }
        // the panel: between the poles (or its loose edge), rippling
        const edges = [0, 1].map(n => [f.top, f.bottom].map((h, k) => {
            const e = f.corners[k];
            return f.loose === n ? [e.x, e.y, e.z] : along(f.poles[n], h).slice();
        }));
        const free = f.loose >= 0, start = o;
        for (let r = 0; r <= ROWS; r++) {
            for (let c = 0; c <= COLS; c++) {
                const u = c / COLS, v = r / ROWS, slack = 4 * u * (1 - u);
                const far = free ? (f.loose ? u : 1 - u) : slack;
                const wave = (free ? 0.075 : 0.016) * far * Math.sin(u * 7 - this.clock * (free ? 11 : 7) + f.first + v * 1.5) + (free ? 0.03 : 0.02) * slack * (1 + Math.sin(this.clock * 1.7 + f.first));
                for (let n = 0; n < 3; n++) {
                    const a = edges[0][0][n] + (edges[0][1][n] - edges[0][0][n]) * v, b = edges[1][0][n] + (edges[1][1][n] - edges[1][0][n]) * v;
                    P[o + n] = a + (b - a) * u + (n === 0 ? f.dirX : n === 2 ? f.dirZ : 0) * wave;
                }
                o += 3;
            }
        }
        // (both faces: the same points, a hair apart)
        const row = (COLS + 1) * 3;
        for (let r = 0; r <= ROWS; r++) for (let c = 0; c <= COLS; c++) {
            const k = start + r * row + c * 3;
            const l = c ? k - 3 : k, q = c < COLS ? k + 3 : k, up = r ? k - row : k, down = r < ROWS ? k + row : k;
            const ax = P[q] - P[l], ay = P[q + 1] - P[l + 1], az = P[q + 2] - P[l + 2];
            const bx = P[down] - P[up], by = P[down + 1] - P[up + 1], bz = P[down + 2] - P[up + 2];
            let nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax;
            const s = 1 / (Math.hypot(nx, ny, nz) || 1);
            nx *= s; ny *= s; nz *= s;
            N[k] = nx; N[k + 1] = ny; N[k + 2] = nz;
            const back = k + PANEL_POINTS * 3;
            N[back] = -nx; N[back + 1] = -ny; N[back + 2] = -nz;
            P[back] = P[k] - nx * 0.012; P[back + 1] = P[k + 1] - ny * 0.012; P[back + 2] = P[k + 2] - nz * 0.012;
        }
    }
}

// (a mesh's colours are light itself, not what a paint pot says: strong
// colours would come out pale)
const deep = (c: number) => Math.round(255 * Math.pow(c / 255, 2.2));

// A point `h` metres up a pole, leaning (and bending a little, more at the top)
const spot: [number, number, number][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
let turn = 0;
function along(p: Pole, h: number): [number, number, number] {
    const out = spot[turn = (turn + 1) % 4];
    const lean = Math.hypot(p.leanX, p.leanZ), way = lean || 1;
    const a = lean * (0.86 + 0.14 * h / HEIGHT), s = Math.sin(a) * h;
    out[0] = p.x + p.leanX / way * s; out[1] = p.y + Math.cos(a) * h + 0.02; out[2] = p.z + p.leanZ / way * s;
    return out;
}

// Not further than `most` from a point
function stay(e: Edge, x: number, y: number, z: number, most: number) {
    const dx = e.x - x, dy = e.y - y, dz = e.z - z, d = Math.hypot(dx, dy, dz);
    if (d <= most) return;
    e.x = x + dx / d * most; e.y = y + dy / d * most; e.z = z + dz / d * most;
}

// The plastic pole against your shin guards and gloves
function clack(loud: number) {
    const ctx = soundSystem();
    if (!ctx) return;
    const t = ctx.currentTime, length = 0.16;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate), data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
        const s = i / ctx.sampleRate;
        data[i] = (Math.random() * 2 - 1) * Math.exp(-s * 90) + 0.8 * Math.sin(2 * Math.PI * 410 * s) * Math.exp(-s * 38) + 0.35 * Math.sin(2 * Math.PI * 1130 * s) * Math.exp(-s * 60);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 0.9 + Math.random() * 0.25;
    const gain = ctx.createGain();
    gain.gain.value = 0.1 + 0.28 * loud;
    src.connect(gain).connect(soundOutput());
    src.start(t);
}
