import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { canvasTexture } from '../liftTextures';
import { player, setIndoorWalk } from '../player';
import type { PlayerInput } from '../input';
import { setIndoorView, snapCamera } from '../camera';
import { stowSkis } from '../skier';
import { showTrick, setFade } from '../hud';
import { isMenuOpen } from '../menu';
import { setSnowfallHidden } from '../effects/snowfall';
import type { ResortGround } from './resortGround.ts';
import type { ResortLifts } from './resortLifts.ts';

// --------------------------------------------------
// THE GLACIER PALACE
// Zermatt's real ice cave at the Matterhorn Glacier Paradise: tunnels
// and halls cut into the glacier about 15 m under the Breithorn plateau,
// reached from the Klein Matterhorn top station. Here: a portal beside
// the cable car's top station; press ENTER there and you go down into
// it (a short fade). Inside it's always below freezing: an entrance
// tunnel, a domed hall with an ice Matterhorn in the middle, and three
// side chambers with an ibex, an eagle and two marmots carved in ice.
// The walls are one seamless surface of glacier ice (from a smooth
// shape: see build), with the glacier's layers and white bubbly patches
// in the blue, lit by lamps set in the floor. ENTER at the door to go
// back up.
// --------------------------------------------------

const DEPTH = 15;                   // m of ice over the floor (at its shallowest)
const WALK = 1.4;                   // m/s
const TURN = 120;                   // degrees a second
const FADE = 0.35;                  // seconds to black and back
const CELL = 0.4;                   // m: the ice surface's grid
const PORTAL_REACH = 6;             // m from the portal to go in
const EYE = 1.75;

// Where it is: under the glacier plateau south of the summit (the
// cable car's top station is on the north side of the peak)
const PLATEAU = { x: 561, z: 3025 };

// ---------- the shape of the cave ----------
// Tunnels (between two points, arched) and chambers (domes), blended
// smoothly into one space. Local metres: x east, z south from the door,
// y up from the floor.
type Tube = { a: [number, number]; b: [number, number]; r: number };
type Room = { c: Vec3Tuple; r: Vec3Tuple };
const TUBES: Tube[] = [
    { a: [0, -0.2], b: [0, 22], r: 1.45 },          // the entrance tunnel
    { a: [-6, 36], b: [-18, 43], r: 1.35 },         // to the ibex
    { a: [6, 28], b: [17, 23], r: 1.35 },           // to the eagle...
    { a: [17, 23], b: [23, 29], r: 1.35 },
    { a: [1, 40], b: [2, 53], r: 1.3 }              // to the marmots
];
const ROOMS: Room[] = [
    { c: [0, 0.2, 32], r: [9, 4.8, 10] },           // the hall
    { c: [-22, 0.2, 46], r: [5, 3.8, 5] },
    { c: [25, 0.2, 35], r: [5.5, 4, 6] },
    { c: [2, 0.2, 57.5], r: [4.5, 3.5, 4.5] }
];
const TUBE_MIDDLE = 1.1, TUBE_TALL = 1.15;          // (a tunnel's arch: its middle's height, how much taller than wide)

// The sculptures: where, what, and how far you keep from them
const SCULPTURES = [
    { x: 0, z: 32, name: 'THE MATTERHORN', radius: 1.6 },
    { x: -22.5, z: 46.5, name: 'AN IBEX', radius: 1.2 },
    { x: 25.5, z: 35.5, name: 'A GOLDEN EAGLE', radius: 1.2 },
    { x: 2, z: 58.5, name: 'TWO MARMOTS', radius: 1.1 }
];

// The lamps set in the floor along the walls (and under the sculptures)
type Lamp = { p: Vec3Tuple; i: number; tint: Vec3Tuple };
const COOL: Vec3Tuple = [0.86, 0.95, 1.0];
const WARM: Vec3Tuple = [1.0, 0.86, 0.66];
const LAMPS: Lamp[] = [
    { p: [0, 2.3, -0.6], i: 0.8, tint: WARM },      // over the door
    ...[3, 9, 15, 20].map((z, k): Lamp => ({ p: [k % 2 ? 1.0 : -1.0, 0.15, z], i: 1.0, tint: COOL })),
    ...[0, 1, 2, 3, 4, 5].map((k): Lamp => {
        const a = k / 6 * Math.PI * 2 + 0.5;
        return { p: [Math.sin(a) * 7.6, 0.15, 32 + Math.cos(a) * 8.4], i: 1.5, tint: COOL };
    }),
    { p: [0, 0.1, 30.2], i: 1.3, tint: WARM },      // the Matterhorn's own light
    { p: [-21, 0.15, 43.5], i: 1.4, tint: COOL },
    { p: [-24, 0.15, 48.5], i: 1.0, tint: WARM },
    { p: [23, 0.15, 32], i: 1.4, tint: COOL },
    { p: [27.5, 0.15, 38], i: 1.0, tint: WARM },
    { p: [0.5, 0.15, 56], i: 1.3, tint: COOL },
    { p: [3.5, 0.15, 60], i: 0.9, tint: WARM },
    { p: [-4.5, 0.15, 39], i: 1.0, tint: COOL },
    { p: [12, 0.15, 25.8], i: 1.0, tint: COOL },
    { p: [1.5, 0.15, 47], i: 1.0, tint: COOL }
];

// ---------- smooth noise (for the ice's irregular walls and its look) ----------
function hash(x: number, y: number, z: number): number {
    let h = (x * 374761393 + y * 668265263 + z * 1274126177) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) & 0xffff) / 0xffff;
}
function noise(x: number, y: number, z: number): number {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = x - ix, fy = y - iy, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
        l(l(hash(ix, iy, iz), hash(ix + 1, iy, iz), ux), l(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), ux), uy),
        l(l(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), ux), l(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), ux), uy),
        uz) * 2 - 1;
}

function smin(a: number, b: number, k: number): number {
    const h = Math.max(0, Math.min(1, 0.5 + 0.5 * (b - a) / k));
    return b + (a - b) * h - k * h * (1 - h);
}

// < 0 in the cave's air, > 0 in the ice (about metres)
function shapeField(x: number, y: number, z: number): number {
    let f = 1e6;                     // (not Infinity: blending with it gives NaN)
    for (const t of TUBES) {
        const dx = t.b[0] - t.a[0], dz = t.b[1] - t.a[1];
        const s = Math.max(0, Math.min(1, ((x - t.a[0]) * dx + (z - t.a[1]) * dz) / (dx * dx + dz * dz)));
        const ex = x - t.a[0] - dx * s, ez = z - t.a[1] - dz * s;
        const ey = (y - TUBE_MIDDLE) / TUBE_TALL;
        f = smin(f, Math.sqrt(ex * ex + ez * ez + ey * ey) - t.r, 1.2);
    }
    for (const r of ROOMS) {
        const qx = (x - r.c[0]) / r.r[0], qy = (y - r.c[1]) / r.r[1], qz = (z - r.c[2]) / r.r[2];
        const smallest = Math.min(r.r[0], r.r[1], r.r[2]);
        f = smin(f, (Math.sqrt(qx * qx + qy * qy + qz * qz) - 1) * smallest, 1.2);
    }
    // the ice isn't smooth: melted and scalloped, bulging here and there
    f += 0.22 * noise(x * 0.55, y * 0.55, z * 0.55) + 0.07 * noise(x * 1.9 + 7, y * 1.9, z * 1.9);
    return f;
}

// ...and the floor: flat (trodden, with grit on it), meeting the walls in
// a rounded hollow (a sharp crease came out as a sawtooth on the grid)
const FLOOR_ROUND = 0.6;
function field(x: number, y: number, z: number): number {
    return -smin(-shapeField(x, y, z), y, FLOOR_ROUND);
}

// ---------- the colours: glacier ice lit by the lamps ----------
function light(x: number, y: number, z: number, nx: number, ny: number, nz: number): Vec3Tuple {
    let r = 0.07, g = 0.09, b = 0.13;                // (the ice glows faintly: light carried through it)
    for (const l of LAMPS) {
        const dx = l.p[0] - x, dy = l.p[1] - y, dz = l.p[2] - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const d = Math.sqrt(d2) || 1;
        const facing = Math.max(0, (dx * nx + dy * ny + dz * nz) / d * 0.65 + 0.35);
        const k = 0.42 * l.i * facing / (1 + d2 / 16);
        r += k * l.tint[0]; g += k * l.tint[1]; b += k * l.tint[2];
    }
    return [r, g, b];
}

function iceColour(x: number, y: number, z: number, nx: number, ny: number, nz: number, sculpture = false): RGB {
    let albedo: Vec3Tuple;
    if (!sculpture && ny > 0.75 && y < 0.25) {
        // the floor: trodden ice and grit, a little uneven in colour
        const v = 0.92 + 0.08 * noise(x * 1.3, 0, z * 1.3);
        albedo = [0.62 * v, 0.7 * v, 0.8 * v];
    } else if (sculpture) {
        const v = 0.5 + 0.5 * noise(x * 3, y * 3, z * 3);
        albedo = [0.68 + 0.12 * v, 0.84 + 0.08 * v, 1.0];
    } else {
        // the walls: blue ice with white, bubbly patches...
        const white = Math.max(0, Math.min(1, 0.5 + 1.4 * noise(x * 0.35 + 11, y * 0.6, z * 0.35)));
        albedo = [0.2 + 0.66 * white, 0.48 + 0.45 * white, 0.82 + 0.16 * white];
        // ...and the glacier's layers: each winter's snow, with a thin line of dust between
        const layer = 0.5 + 0.5 * Math.sin((y + 0.5 * noise(x * 0.12, 3, z * 0.12)) * 2.4);
        const dust = 1 - 0.22 * layer ** 10;
        albedo = [albedo[0] * dust, albedo[1] * dust, albedo[2] * dust * 1.02];
    }
    const l = light(x, y, z, nx, ny, nz);
    if (sculpture) {
        // (a sculpture is lit mostly from one side, high up, so its shape reads)
        const key = Math.max(0, nx * 0.45 + ny * 0.7 + nz * -0.55);
        const k = 0.6 + 0.8 * key;
        l[0] *= k; l[1] *= k; l[2] *= k;
    }
    return [
        Math.min(255, 255 * albedo[0] * l[0]),
        Math.min(255, 255 * albedo[1] * l[1]),
        Math.min(255, 255 * albedo[2] * l[2])
    ];
}

// ---------- the ice surface ("surface nets"): a point in every grid
// cube the surface passes through, joined into squares across every
// grid edge it crosses ----------
function buildCave(): { positions: number[]; normals: number[]; colors: number[]; indices: number[] } {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = 0;
    for (const t of TUBES) {
        x0 = Math.min(x0, t.a[0] - t.r, t.b[0] - t.r); x1 = Math.max(x1, t.a[0] + t.r, t.b[0] + t.r);
        z0 = Math.min(z0, t.a[1] - t.r, t.b[1] - t.r); z1 = Math.max(z1, t.a[1] + t.r, t.b[1] + t.r);
        y1 = Math.max(y1, TUBE_MIDDLE + t.r * TUBE_TALL);
    }
    for (const r of ROOMS) {
        x0 = Math.min(x0, r.c[0] - r.r[0]); x1 = Math.max(x1, r.c[0] + r.r[0]);
        z0 = Math.min(z0, r.c[2] - r.r[2]); z1 = Math.max(z1, r.c[2] + r.r[2]);
        y1 = Math.max(y1, r.c[1] + r.r[1]);
    }
    const margin = 1.6;
    const ox = x0 - margin, oy = -0.6, oz = z0 - margin;
    const nx = Math.ceil((x1 - x0 + 2 * margin) / CELL) + 1;
    const ny = Math.ceil((y1 + margin + 0.6) / CELL) + 1;
    const nz = Math.ceil((z1 - z0 + 2 * margin) / CELL) + 1;
    const at = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
    const values = new Float32Array(nx * ny * nz);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        values[at(i, j, k)] = field(ox + i * CELL, oy + j * CELL, oz + k * CELL);
    }

    const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [];
    const cellAt = (i: number, j: number, k: number) => (k * (ny - 1) + j) * (nx - 1) + i;
    const vertexOf = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
    const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const v = new Float32Array(8);
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        let inside = 0;
        for (let c = 0; c < 8; c++) {
            v[c] = values[at(i + corners[c][0], j + corners[c][1], k + corners[c][2])];
            if (v[c] < 0) inside++;
        }
        if (inside === 0 || inside === 8) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (const [a, b] of edges) {
            if ((v[a] < 0) === (v[b] < 0)) continue;
            const t = v[a] / (v[a] - v[b]);
            sx += corners[a][0] + (corners[b][0] - corners[a][0]) * t;
            sy += corners[a][1] + (corners[b][1] - corners[a][1]) * t;
            sz += corners[a][2] + (corners[b][2] - corners[a][2]) * t;
            n++;
        }
        const px = ox + (i + sx / n) * CELL, py = oy + (j + sy / n) * CELL, pz = oz + (k + sz / n) * CELL;
        // its normal: out of the ice, into the air
        const e = 0.2;
        let gx = field(px - e, py, pz) - field(px + e, py, pz);
        let gy = field(px, py - e, pz) - field(px, py + e, pz);
        let gz = field(px, py, pz - e) - field(px, py, pz + e);
        const gl = Math.hypot(gx, gy, gz) || 1;
        gx /= gl; gy /= gl; gz /= gl;
        vertexOf[cellAt(i, j, k)] = positions.length / 3;
        positions.push(px, py, pz);
        normals.push(gx, gy, gz);
        const c = iceColour(px, py, pz, gx, gy, gz);
        colors.push(c[0], c[1], c[2], 255);
    }
    const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
        if (a < 0 || b < 0 || c < 0 || d < 0) return;
        if (flip) indices.push(a, c, b, a, d, c);
        else indices.push(a, b, c, a, c, d);
    };
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
        const here = values[at(i, j, k)] < 0;
        if (i < nx - 1 && here !== (values[at(i + 1, j, k)] < 0)) {
            quad(vertexOf[cellAt(i, j - 1, k - 1)], vertexOf[cellAt(i, j, k - 1)], vertexOf[cellAt(i, j, k)], vertexOf[cellAt(i, j - 1, k)], here);
        }
        if (j < ny - 1 && here !== (values[at(i, j + 1, k)] < 0)) {
            quad(vertexOf[cellAt(i - 1, j, k - 1)], vertexOf[cellAt(i - 1, j, k)], vertexOf[cellAt(i, j, k)], vertexOf[cellAt(i, j, k - 1)], here);
        }
        if (k < nz - 1 && here !== (values[at(i, j, k + 1)] < 0)) {
            quad(vertexOf[cellAt(i - 1, j - 1, k)], vertexOf[cellAt(i, j - 1, k)], vertexOf[cellAt(i, j, k)], vertexOf[cellAt(i - 1, j, k)], here);
        }
    }
    return { positions, normals, colors, indices };
}

// ---------- the sculptures (clear ice, on blocks of ice) ----------
function buildSculptures(m: MeshBuilder) {
    const ICE: RGB = [220, 235, 250];
    const plinth = (x: number, z: number, w: number, d: number, h: number) => m.addRoundedBox([x, h / 2, z], [w, h, d], 0.06, ICE);

    // The Matterhorn: four ridges, its summit leaning east with the famous hook
    {
        const [x, z] = [SCULPTURES[0].x, SCULPTURES[0].z];
        plinth(x, z, 2.4, 2.4, 0.55);
        // (the north face steep, the east face's ridge leaning in, the
        // summit pushed east and hooked back over the top)
        const rings = [];
        for (let k = 0; k <= 10; k++) {
            const t = k / 10;
            const w = 1.05 * (1 - t) ** 1.1 + 0.02;
            const lean = 0.42 * t ** 1.6 - (t > 0.82 ? 0.25 * (t - 0.82) / 0.18 : 0);
            rings.push({ x: x + lean, y: 0.55 + 2.4 * t, z: z + 0.12 * t, w: w * (t > 0.82 ? 1.25 : 1), d: w * 0.82 });
        }
        m.addLoft(rings, { axis: 'y', sides: 4, steps: 1, power: 1, color: () => ICE });
        // the Hörnli ridge's shoulder and the Zmutt nose
        m.addEllipsoid([x - 0.35, 1.25, z + 0.3], [0.32, 0.25, 0.28], { sides: 6, stacks: 4, color: ICE });
        m.addEllipsoid([x + 0.4, 1.0, z - 0.35], [0.3, 0.22, 0.26], { sides: 6, stacks: 4, color: ICE });
    }

    // An ibex: a stocky body, a short neck, the great ridged horns sweeping back
    {
        const [x, z] = [SCULPTURES[1].x, SCULPTURES[1].z];
        plinth(x, z, 1.7, 0.9, 0.45);
        const y = 0.45;
        m.addEllipsoid([x, y + 0.82, z], [0.58, 0.3, 0.27], { sides: 12, stacks: 8, color: ICE });
        for (const [lx, lz] of [[0.38, 0.13], [0.38, -0.13], [-0.36, 0.13], [-0.36, -0.13]]) {
            m.addTube([[x + lx, y + 0.75, z + lz], [x + lx * 1.02, y + 0.4, z + lz], [x + lx, y + 0.02, z + lz]], 0.055, 6, ICE);
        }
        m.addTube([[x + 0.45, y + 0.95, z], [x + 0.62, y + 1.18, z], [x + 0.72, y + 1.3, z]], 0.13, 8, ICE);
        m.addEllipsoid([x + 0.82, y + 1.3, z], [0.17, 0.11, 0.09], { sides: 8, stacks: 6, color: ICE });
        m.addTube([[x + 0.8, y + 1.17, z], [x + 0.86, y + 1.1, z]], 0.05, 6, ICE);         // the beard
        for (const side of [1, -1]) {
            const horn: Vec3Tuple[] = [];
            for (let k = 0; k <= 8; k++) {
                const a = k / 8 * 2.3;
                horn.push([x + 0.74 - 0.42 * Math.sin(a), y + 1.38 + 0.38 * Math.sin(a * 0.75) - 0.12 * (k / 8) ** 2, z + side * (0.05 + 0.05 * k / 8)]);
            }
            m.addTube(horn.slice(0, 5), 0.045, 6, ICE);
            m.addTube(horn.slice(4), 0.032, 6, ICE);
        }
        m.addTube([[x - 0.56, y + 0.9, z], [x - 0.66, y + 0.96, z]], 0.04, 5, ICE);        // the tail
    }

    // A golden eagle landing: wings up and spread, talons forward
    {
        const [x, z] = [SCULPTURES[2].x, SCULPTURES[2].z];
        plinth(x, z, 1.1, 1.1, 0.7);
        const y = 0.7;
        m.addEllipsoid([x, y + 0.55, z], [0.17, 0.34, 0.2], { sides: 10, stacks: 8, color: ICE });
        m.addEllipsoid([x, y + 0.98, z + 0.05], [0.1, 0.11, 0.11], { sides: 8, stacks: 6, color: ICE });
        m.addTube([[x, y + 0.98, z + 0.14], [x, y + 0.94, z + 0.24], [x, y + 0.88, z + 0.26]], 0.03, 5, ICE);   // the hooked beak
        for (const side of [1, -1]) {
            // each wing: a curved feathered blade, out and up
            const span: Vec3Tuple[] = [];
            for (let k = 0; k <= 6; k++) {
                const t = k / 6;
                span.push([x + side * (0.12 + 0.95 * t), y + 0.78 + 0.55 * t - 0.25 * t * t, z - 0.05 - 0.1 * t]);
            }
            for (let f = 0; f < 5; f++) {
                const drop = f * 0.07;
                m.addTube(span.slice(0, 7 - Math.floor(f / 2)).map(([px, py, pz]) => [px, py - drop - 0.02 * f, pz - 0.05 * f] as Vec3Tuple), 0.05 - f * 0.006, 6, ICE);
            }
            m.addTube([[x + side * 0.08, y + 0.25, z + 0.05], [x + side * 0.1, y + 0.08, z + 0.16]], 0.04, 6, ICE);   // the legs
        }
        m.addEllipsoid([x, y + 0.24, z - 0.2], [0.14, 0.05, 0.2], { sides: 8, stacks: 4, color: ICE });            // the tail fan
    }

    // Two marmots on a rock, one up on its hind legs keeping watch
    {
        const [x, z] = [SCULPTURES[3].x, SCULPTURES[3].z];
        m.addEllipsoid([x, 0.25, z], [0.9, 0.38, 0.7], { sides: 10, stacks: 6, color: ICE });
        // the lookout
        m.addEllipsoid([x - 0.25, 0.85, z], [0.17, 0.3, 0.15], { sides: 10, stacks: 8, color: ICE });
        m.addEllipsoid([x - 0.25, 1.22, z + 0.03], [0.11, 0.1, 0.11], { sides: 8, stacks: 6, color: ICE });
        m.addTube([[x - 0.32, 0.96, z + 0.12], [x - 0.34, 0.86, z + 0.18]], 0.035, 5, ICE);
        m.addTube([[x - 0.18, 0.96, z + 0.12], [x - 0.16, 0.86, z + 0.18]], 0.035, 5, ICE);
        // the other, on all fours, nose down
        m.addEllipsoid([x + 0.35, 0.72, z + 0.1], [0.3, 0.15, 0.15], { sides: 10, stacks: 6, color: ICE });
        m.addEllipsoid([x + 0.66, 0.7, z + 0.12], [0.1, 0.09, 0.09], { sides: 8, stacks: 6, color: ICE });
        m.addTube([[x + 0.06, 0.74, z + 0.1], [x - 0.08, 0.7, z + 0.1]], 0.04, 5, ICE);
    }
}

// ---------- the portal outside: a door in the station's wall, a sign ----------
function signTexture(): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024; canvas.height = 300;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
    g.addColorStop(0, '#1d5f9e'); g.addColorStop(1, '#123f6d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(14, 14, canvas.width - 28, 5);
    ctx.fillRect(14, canvas.height - 19, canvas.width - 28, 5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 104px Arial, Helvetica, sans-serif';
    ctx.fillText('GLACIER PALACE', canvas.width / 2, 112);
    ctx.font = 'bold 50px Arial, Helvetica, sans-serif';
    ctx.fillText('GLETSCHER-PALAST  ·  15 M UNDER THE ICE', canvas.width / 2, 214);
    return canvasTexture(canvas, 'Glacier Palace sign', true);
}

const DOOR: RGB = [92, 62, 38];
const STEEL: RGB = [150, 152, 156];

// ---------- the palace ----------
export class GlacierPalace {
    private readonly ground: ResortGround;
    private readonly portal: { x: number; z: number; outX: number; outZ: number } | null = null;
    private origin = { x: PLATEAU.x, y: 0, z: PLATEAU.z };
    private cave: pc.Entity | null = null;          // (built the first time you go in)
    private lights: pc.Entity[] = [];
    private inside = false;
    private wasOnFoot = true;
    private readonly hint: HTMLDivElement;
    private shown = '';
    private enterPressed = false;
    private fading: { t: number; then: () => void; back: boolean } | null = null;
    private readonly iceMaterial: pc.StandardMaterial;

    constructor(ground: ResortGround, lifts: ResortLifts) {
        this.ground = ground;
        const exit = ground.resort.slug === 'zermatt' ? lifts.topExit(/MATTERHORN GLACIER PARADISE/) : null;
        if (exit) {
            // a door in the station's side wall, a few metres back down the
            // line from where you step out (the way down to the palace is
            // from inside the station, as at the real one)
            const x = exit.x - exit.dirX * 6 - exit.rightX * 2.9, z = exit.z - exit.dirZ * 6 - exit.rightZ * 2.9;
            this.portal = { x, z, outX: exit.rightX, outZ: exit.rightZ };
            this.buildPortal();
        }
        // the floor: DEPTH under the lowest point of the plateau over the cave
        let lowest = Infinity;
        for (let dz = -6; dz <= 66; dz += 4) for (let dx = -30; dx <= 34; dx += 4) {
            lowest = Math.min(lowest, ground.surfaceHeight(PLATEAU.x + dx, PLATEAU.z + dz));
        }
        this.origin.y = lowest - DEPTH - 5;     // (the hall's roof about 5 m up)

        const ice = new pc.StandardMaterial();
        ice.useLighting = false;
        ice.diffuse = new pc.Color(0, 0, 0);
        ice.emissive = new pc.Color(1, 1, 1);
        ice.emissiveVertexColor = true;
        ice.useFog = false;
        ice.cull = pc.CULLFACE_NONE;
        ice.update();
        this.iceMaterial = ice;

        this.hint = document.createElement('div');
        this.hint.className = 'race-hint property-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.repeat || isMenuOpen()) return;
            if (event.key === 'Enter') this.enterPressed = true;
        });
        if (this.portal) console.log(`ALPINE: the Glacier Palace, its floor ${Math.round(lowest - this.origin.y)} m under the plateau`);
    }

    get isInside(): boolean {
        return this.inside;
    }

    private buildPortal() {
        const p = this.portal!;
        const g = this.ground;
        const fx = p.outX, fz = p.outZ;                 // out of the doorway
        const rx = -fz, rz = fx;                         // across it
        const y = g.surfaceHeight(p.x, p.z);
        const w = (across: number, up: number, out: number): Vec3Tuple => [p.x + rx * across + fx * out, y + up, p.z + rz * across + fz * out];
        const b = new MeshBuilder();
        // the doorway's frame: steel, round a dark recess in the wall
        b.addRoundedBox(w(0, 1.15, 0.02), [1.9, 2.5, 0.12], 0.03, [40, 44, 50]);
        for (const side of [-1, 1]) b.addBeam(w(side * 0.92, 0, 0.12), w(side * 0.92, 2.4, 0.12), 0.06, STEEL, 6);
        b.addBeam(w(-0.95, 2.4, 0.12), w(0.95, 2.4, 0.12), 0.06, STEEL, 6);
        // the door: planks, steel bands, a handle
        const door = (across: number, up: number): Vec3Tuple => w(across, up, 0.14);
        for (let k = 0; k < 6; k++) b.addBeam(door(-0.65 + k * 0.26, 0), door(-0.65 + k * 0.26, 2.3), 0.12, k % 2 ? DOOR : [104, 72, 44], 4);
        for (const up of [0.45, 1.75]) b.addBeam(door(-0.78, up), door(0.78, up), 0.035, STEEL, 6);
        b.addBeam(door(0.5, 1.05), door(0.5, 1.2), 0.025, STEEL, 6);
        const m = new pc.StandardMaterial();
        m.diffuseVertexColor = true;
        m.useMetalness = true;
        m.metalness = 0;
        m.gloss = 0.3;
        m.update();
        const e = new pc.Entity('Glacier Palace portal');
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), m)], castShadows: true, receiveShadows: true });
        app.root.addChild(e);

        // the sign over it
        const sign = new pc.StandardMaterial();
        sign.diffuseMap = signTexture();
        sign.cull = pc.CULLFACE_NONE;
        sign.update();
        const board = new pc.Entity('Glacier Palace sign');
        board.addComponent('render', { type: 'plane', castShadows: true });
        board.render!.meshInstances[0].material = sign;
        const at = w(0, 3.0, 0.08);
        board.setPosition(at[0], at[1], at[2]);
        // (a plane lies flat: stood up, facing out)
        board.setEulerAngles(90, Math.atan2(fx, fz) * 180 / Math.PI, 0);
        board.setLocalScale(2.6, 1, 0.76);
        app.root.addChild(board);
    }

    // ---------- going in and out ----------
    private world(x: number, z: number): { x: number; z: number } {
        return { x: this.origin.x + x, z: this.origin.z + z };
    }

    private local(): { x: number; z: number } {
        return { x: player.x - this.origin.x, z: player.z - this.origin.z };
    }

    private build() {
        const started = performance.now();
        const data = buildCave();
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(new Float32Array(data.positions));
        mesh.setNormals(new Float32Array(data.normals));
        mesh.setColors32(new Uint8Array(data.colors));
        mesh.setIndices(new Uint32Array(data.indices));
        mesh.update();
        const sculptures = new MeshBuilder();
        buildSculptures(sculptures);
        // (the sculptures lit by the same lamps)
        const s = sculptures.arrays;
        for (let i = 0; i < s.positions.length / 3; i++) {
            const c = iceColour(s.positions[i * 3], s.positions[i * 3 + 1], s.positions[i * 3 + 2], s.normals[i * 3], s.normals[i * 3 + 1], s.normals[i * 3 + 2], true);
            s.colors[i * 4] = c[0]; s.colors[i * 4 + 1] = c[1]; s.colors[i * 4 + 2] = c[2];
        }
        // the door at the end of the entrance tunnel (the way back up)
        const door = new MeshBuilder();
        for (let k = 0; k < 4; k++) door.addBeam([-0.39 + k * 0.26, 0, -0.95], [-0.39 + k * 0.26, 2.1, -0.95], 0.13, k % 2 ? DOOR : [104, 72, 44], 4);
        for (const up of [0.4, 1.7]) door.addBeam([-0.52, up, -0.88], [0.52, up, -0.88], 0.03, STEEL, 6);
        const d = door.arrays;
        for (let i = 0; i < d.positions.length / 3; i++) {
            const l = light(d.positions[i * 3], d.positions[i * 3 + 1], d.positions[i * 3 + 2], d.normals[i * 3], d.normals[i * 3 + 1], d.normals[i * 3 + 2]);
            for (let c = 0; c < 3; c++) d.colors[i * 4 + c] = Math.min(255, d.colors[i * 4 + c] * l[c] * 0.8);
        }
        const cave = new pc.Entity('Glacier Palace');
        cave.addComponent('render', {
            meshInstances: [
                new pc.MeshInstance(mesh, this.iceMaterial),
                new pc.MeshInstance(sculptures.toMesh(app.graphicsDevice), this.iceMaterial),
                new pc.MeshInstance(door.toMesh(app.graphicsDevice), this.iceMaterial)
            ],
            castShadows: false, receiveShadows: false
        });
        cave.setPosition(this.origin.x, this.origin.y, this.origin.z);
        cave.enabled = false;
        app.root.addChild(cave);
        this.cave = cave;
        // (and real lights, a few, for you: the cave itself is lit already)
        for (const [x, z] of [[0, 10], [0, 30], [-21, 45], [24, 34], [2, 57]]) {
            const l = new pc.Entity('Glacier Palace light');
            l.addComponent('light', { type: 'omni', color: new pc.Color(0.8, 0.9, 1), intensity: 1.2, range: 14, castShadows: false });
            const p = this.world(x, z);
            l.setPosition(p.x, this.origin.y + 2.4, p.z);
            l.enabled = false;
            app.root.addChild(l);
            this.lights.push(l);
        }
        console.log(`ALPINE: Glacier Palace built in ${Math.round(performance.now() - started)} ms (${data.positions.length / 3} points)`);
    }

    private goIn() {
        if (!this.cave) this.build();
        this.cave!.enabled = true;
        for (const l of this.lights) l.enabled = true;
        this.wasOnFoot = player.onFoot;
        const start = this.world(0, 1.2);
        Object.assign(player, {
            x: start.x, z: start.z, y: this.origin.y, speed: 0, walkSpeed: 0, airborne: false, verticalVelocity: 0,
            heading: 0, onFoot: true, skinning: false, landedRotation: 0, carvingLean: 0
        });
        stowSkis(true);
        setIndoorWalk((dt, input) => this.walk(dt, input));
        setIndoorView((position, target) => this.view(position, target));
        setSnowfallHidden(true);
        snapCamera();
        this.inside = true;
        showTrick('GLACIER PALACE  ·  15 M UNDER THE ICE', 3);
    }

    private goOut(toPortal: boolean) {
        this.inside = false;
        if (this.cave) this.cave.enabled = false;
        for (const l of this.lights) l.enabled = false;
        setIndoorWalk(null);
        setIndoorView(null);
        setSnowfallHidden(false);
        stowSkis(false);
        this.showHint('');
        if (toPortal && this.portal) {
            const p = this.portal;
            const x = p.x + p.outX * 2.9, z = p.z + p.outZ * 2.9;
            Object.assign(player, {
                x, z, y: this.ground.surfaceHeight(x, z), heading: Math.atan2(p.outX, p.outZ) * 180 / Math.PI,
                speed: 0, walkSpeed: 0, onFoot: this.wasOnFoot
            });
            snapCamera();
        }
    }

    // ---------- moving about inside ----------
    private walkable(x: number, z: number): boolean {
        if (field(x, 1.0, z) > -0.35) return false;
        for (const s of SCULPTURES) if (Math.hypot(x - s.x, z - s.z) < s.radius + 0.3) return false;
        return true;
    }

    private walk(dt: number, input: PlayerInput) {
        const turning = (input.left ? 1 : 0) - (input.right ? 1 : 0);
        player.heading += turning * TURN * dt;
        player.heading = ((player.heading % 360) + 540) % 360 - 180;
        const forward = (input.accelerate ? 1 : 0) - (input.brake ? 0.6 : 0);
        player.walkSpeed += (forward * WALK - player.walkSpeed) * Math.min(1, dt * 7);
        const h = player.heading * Math.PI / 180;
        const here = this.local();
        const mx = Math.sin(h) * player.walkSpeed * dt, mz = Math.cos(h) * player.walkSpeed * dt;
        // (along the wall if straight on is ice)
        let to = { x: here.x + mx, z: here.z + mz };
        if (!this.walkable(to.x, to.z)) {
            if (this.walkable(here.x + mx, here.z)) to = { x: here.x + mx, z: here.z };
            else if (this.walkable(here.x, here.z + mz)) to = { x: here.x, z: here.z + mz };
            else to = here;
        }
        const p = this.world(to.x, to.z);
        player.x = p.x; player.z = p.z; player.y = this.origin.y;
        player.groundVerticalSpeed = 0;
        player.speed = Math.abs(player.walkSpeed);
        player.walkCycle += player.walkSpeed * dt / 1.35;
    }

    // The camera: behind you, but never through the ice
    private view(position: pc.Vec3, target: pc.Vec3): boolean {
        if (!this.inside) return false;
        const h = player.heading * Math.PI / 180;
        const fx = Math.sin(h), fz = Math.cos(h);
        const me = this.local();
        let back = 0.3;
        while (back < 2.3 && field(me.x - fx * (back + 0.1), EYE, me.z - fz * (back + 0.1)) < -0.25) back += 0.1;
        const p = this.world(me.x - fx * back, me.z - fz * back);
        position.set(p.x, this.origin.y + EYE, p.z);
        target.set(player.x + fx * 1.8, this.origin.y + 1.15, player.z + fz * 1.8);
        return true;
    }

    // ---------- each frame ----------
    update(dt: number, busy: boolean) {
        const pressed = this.enterPressed;
        this.enterPressed = false;
        if (this.fading) {
            const f = this.fading;
            f.t += dt;
            if (!f.back) {
                setFade(Math.min(1, f.t / FADE));
                if (f.t >= FADE) { f.then(); f.back = true; f.t = 0; }
            } else {
                setFade(Math.max(0, 1 - f.t / FADE));
                if (f.t >= FADE) { setFade(0); this.fading = null; }
            }
            return;
        }

        if (this.inside) {
            const me = this.local();
            // taken somewhere else (a restart, a taxi, the map): tidy up
            if (Math.abs(me.x) > 60 || me.z < -20 || me.z > 90 || Math.abs(player.y - this.origin.y) > 3) {
                this.goOut(false);
                return;
            }
            // (the same light at any hour: the camera's exposure follows the
            // daylight outside, and would brighten the cave at night)
            const brightness = 0.72 / Math.max(0.2, app.scene.exposure);
            if (Math.abs(brightness - this.iceMaterial.emissiveIntensity) > 0.01) {
                this.iceMaterial.emissiveIntensity = brightness;
                this.iceMaterial.update();
            }
            const atDoor = me.z < 2.8 && Math.abs(me.x) < 1.5;
            const near = SCULPTURES.find(s => Math.hypot(me.x - s.x, me.z - s.z) < s.radius + 2.2);
            this.showHint(atDoor ? 'ENTER: BACK UP TO THE STATION'
                : near ? `ICE SCULPTURE: ${near.name}`
                : 'GLACIER PALACE  ·  ALWAYS BELOW FREEZING');
            if (pressed && atDoor) this.fading = { t: 0, then: () => this.goOut(true), back: false };
            return;
        }

        // outside: by the portal?
        const p = this.portal;
        if (!p || busy || player.riding || player.airborne || player.gliding || player.wingsuit || player.sledding
            || player.indoors || player.climbing || player.crashTimer > 0 || player.speed > 3
            || Math.hypot(player.x - p.x, player.z - p.z) > PORTAL_REACH) {
            this.showHint('');
            return;
        }
        this.showHint('ENTER: THE GLACIER PALACE (15 M UNDER THE ICE)');
        if (pressed) this.fading = { t: 0, then: () => this.goIn(), back: false };
    }

    private showHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }
}
