import { buildSurface, noise, smin, type Colour, type SurfaceData } from './surfaceNets.ts';

// --------------------------------------------------
// ICE SCULPTURES (for the Glacier Palace)
// Each one carved from a single block, as an ice sculptor does it: its
// shape is one smooth solid (distances to ellipsoids, tapered limbs and
// slabs, melted into each other), meshed seamlessly by surfaceNets.ts,
// with chisel marks on its surfaces and darker hollows where the light
// can't reach.
//
// Shapes are written in the sculpture's own frame: u forward (where it
// faces), y up from the floor, w to its left. Distances: < 0 inside.
// --------------------------------------------------

type V3 = [number, number, number];

function ellipsoid(u: number, y: number, w: number, c: V3, r: V3): number {
    const px = (u - c[0]) / r[0], py = (y - c[1]) / r[1], pz = (w - c[2]) / r[2];
    const k0 = Math.sqrt(px * px + py * py + pz * pz);
    const qx = px / r[0], qy = py / r[1], qz = pz / r[2];
    const k1 = Math.sqrt(qx * qx + qy * qy + qz * qz);
    return k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(r[0], r[1], r[2]);
}

// A limb: a chain of points, tapering from one radius to the next
function limb(u: number, y: number, w: number, points: V3[], radii: number[]): number {
    let best = 1e6;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
        const l2 = dx * dx + dy * dy + dz * dz || 1e-9;
        const t = Math.max(0, Math.min(1, ((u - a[0]) * dx + (y - a[1]) * dy + (w - a[2]) * dz) / l2));
        const ex = u - a[0] - dx * t, ey = y - a[1] - dy * t, ez = w - a[2] - dz * t;
        const d = Math.sqrt(ex * ex + ey * ey + ez * ez) - (radii[i - 1] + (radii[i] - radii[i - 1]) * t);
        if (d < best) best = d;
    }
    return best;
}

function roundBox(u: number, y: number, w: number, c: V3, half: V3, r: number): number {
    const qx = Math.abs(u - c[0]) - half[0] + r, qy = Math.abs(y - c[1]) - half[1] + r, qz = Math.abs(w - c[2]) - half[2] + r;
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
    return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

// (the union of two, melted together over k)
const join = (a: number, b: number, k: number) => smin(a, b, k);

// A rough-hewn rock to stand on: rounded, then chipped
function rock(u: number, y: number, w: number, base: number): number {
    return base + 0.035 * noise(u * 5 + 7, y * 5, w * 5) + 0.015 * noise(u * 13, y * 13 + 3, w * 13);
}

// ---------- THE MATTERHORN ----------
// Not drawn by eye: a scaled copy of the real mountain, from swisstopo's
// survey of it (swissALTI3D 2024, © swisstopo: public/resorts/zermatt/
// matterhorn.bin, 3 km square round the summit, a height every 10 m),
// seen from Zermatt. Its surface is that grid itself (one point a
// centimetre on the statue, every 10 m of mountain), the gullies
// shaded. Heights stretched a little, as sculptors do, so it reads. On
// a round block of ice.
const MH_BASE = 0.5;               // the block's top
const MH_RADIUS = 1.6;             // m: how far the mountain reaches on the block
const MH_TALL = 1.6;               // m: the summit above the block (true proportions, 1.15× taller)
const MH_REAL_RADIUS = 1500;       // m of real mountain each way from the summit
const MH_REAL_DROP = 1300;         // m below the summit that meet the block

// The real mountain's heights on a grid across the statue: metres above the block
// (to: the statue's forward, u, as a real direction: east, south)
export interface Relief { n: number; heights: Float32Array; to: [number, number] }
let relief: Relief | null = null;

export function matterhornRelief(height: (x: number, z: number) => number, summit: { x: number; z: number }, toward: { x: number; z: number }): Relief {
    // (the true top: the highest point near where the map puts it)
    let top = { x: summit.x, z: summit.z, h: -Infinity };
    for (let dz = -250; dz <= 250; dz += 10) for (let dx = -250; dx <= 250; dx += 10) {
        const h = height(summit.x + dx, summit.z + dz);
        if (h > top.h) top = { x: summit.x + dx, z: summit.z + dz, h };
    }
    const l = Math.hypot(toward.x - top.x, toward.z - top.z) || 1;
    const fx = (toward.x - top.x) / l, fz = (toward.z - top.z) / l;
    const n = 301, heights = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        // (u forward, to Zermatt; w to the statue's left: turned like it, never mirrored)
        const u = (i / (n - 1) * 2 - 1) * MH_REAL_RADIUS, w = (j / (n - 1) * 2 - 1) * MH_REAL_RADIUS;
        const h = height(top.x + u * fx - w * fz, top.z + u * fz + w * fx);
        heights[j * n + i] = Math.max(0, (h - (top.h - MH_REAL_DROP)) / MH_REAL_DROP) * MH_TALL;
    }
    return { n, heights, to: [fx, fz] };
}

// (the block; the mountain on it is its own mesh: mountainMesh)
function matterhorn(u: number, y: number, w: number): number {
    const r = Math.hypot(u, w);
    const bx = r - 1.68, by = Math.abs(y - 0.25) - 0.25;
    return Math.min(Math.max(bx, by), 0) + Math.hypot(Math.max(bx + 0.05, 0), Math.max(by + 0.05, 0)) - 0.05;
}

// The mountain: the survey's grid as a surface, in the statue's frame
// (u, w), turned and moved into place by `place`
function mountainMesh(out: SurfaceData, place: (u: number, y: number, w: number) => [number, number, number],
    turn: (nu: number, nw: number) => [number, number], colour: Colour) {
    if (!relief) return;
    const { n, heights } = relief;
    const step = 2 * MH_RADIUS / (n - 1);
    const at = (i: number, j: number) => heights[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))];
    // (the height on the statue: fading into the block at its edge; past
    // the edge just under the block's top, out of sight)
    const y = (i: number, j: number) => {
        const u = -MH_RADIUS + i * step, w = -MH_RADIUS + j * step;
        const r = Math.hypot(u, w);
        if (r > MH_RADIUS) return MH_BASE - 0.006;
        return MH_BASE + at(i, j) * Math.min(1, (MH_RADIUS - r) / 0.2);
    };
    const index = new Int32Array(n * n).fill(-1);
    const base = out.positions.length / 3;
    let count = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const u = -MH_RADIUS + i * step, w = -MH_RADIUS + j * step;
        if (Math.hypot(u, w) > MH_RADIUS + 2 * step) continue;
        const h = y(i, j);
        // the slope (for its normal: over a few points, so the 10 m steps
        // don't streak) and how hollow it is here (a gully)
        const du = (y(i + 2, j) - y(i - 2, j) + 0.5 * (y(i + 2, j + 1) - y(i - 2, j + 1) + y(i + 2, j - 1) - y(i - 2, j - 1))) / (8 * step);
        const dw = (y(i, j + 2) - y(i, j - 2) + 0.5 * (y(i + 1, j + 2) - y(i + 1, j - 2) + y(i - 1, j + 2) - y(i - 1, j - 2))) / (8 * step);
        const hollow = (y(i + 1, j) + y(i - 1, j) + y(i, j + 1) + y(i, j - 1) - 4 * h) / (step * step);
        let nu = -du, ny = 1, nw = -dw;
        const l = Math.hypot(nu, ny, nw); nu /= l; ny /= l; nw /= l;
        const [px, py, pz] = place(u, h, w);
        const [nx, nz] = turn(nu, nw);
        const c = colour(px, py, pz, nx, ny, nz);
        // As the real one: rock where it's steep (here clear, bluer ice),
        // snow where it lies (frosted white); lit by a morning sun from
        // the real east, the north face in shadow, as seen from Zermatt
        const [fx, fz] = relief.to;
        const ex = nu * fx - nw * fz, ez = nu * fz + nw * fx;      // (the normal, the real way round: east, south)
        const sun = Math.max(0, ex * 0.72 + ny * 0.55 + ez * 0.42);
        const snow = Math.max(0, Math.min(1, (ny - 0.55) / 0.2)) * Math.max(0.4, Math.min(1, 1 - 0.002 * Math.max(0, -hollow)));
        const lightK = 0.42 + 0.85 * sun;
        const albedo: [number, number, number] = [0.58 + 0.42 * snow, 0.7 + 0.3 * snow, 0.86 + 0.14 * snow];
        const k = lightK * Math.max(0.6, Math.min(1.08, 1 - 0.0035 * hollow));
        out.positions.push(px, py, pz);
        out.normals.push(nx, ny, nz);
        out.colors.push(Math.min(255, c[0] * k * albedo[0]), Math.min(255, c[1] * k * albedo[1]), Math.min(255, c[2] * k * albedo[2]), 255);
        index[j * n + i] = base + count++;
    }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
        const a = index[j * n + i], b = index[j * n + i + 1], c = index[(j + 1) * n + i + 1], d = index[(j + 1) * n + i];
        if (a < 0 || b < 0 || c < 0 || d < 0) continue;
        out.indices.push(a, c, b, a, d, c);
    }
}

// ---------- AN IBEX ----------
// A big male on a rock, front hooves up on a ledge, side-on: the deep
// chest and the great ridged horns sweeping back over his neck
const IB = 0.44;     // the rock's top
function ibex(u: number, y: number, w: number): number {
    // the rock, with a ledge for the front hooves
    let d = rock(u, y, w, roundBox(u, y, w, [0, 0.22, 0], [0.86, 0.22, 0.4], 0.12));
    d = Math.min(d, rock(u, y, w, roundBox(u, y, w, [0.36, IB + 0.07, 0], [0.22, 0.07, 0.3], 0.05)));
    const B = IB;
    // the body: chest, barrel, rump
    let body = ellipsoid(u, y, w, [0, B + 0.8, 0], [0.48, 0.24, 0.2]);
    body = join(body, ellipsoid(u, y, w, [0.28, B + 0.8, 0], [0.26, 0.28, 0.21]), 0.1);
    body = join(body, ellipsoid(u, y, w, [-0.32, B + 0.82, 0], [0.24, 0.24, 0.19]), 0.1);
    // the neck, thick, and the head, the muzzle down
    body = join(body, limb(u, y, w, [[0.36, B + 0.9, 0], [0.52, B + 1.1, 0]], [0.16, 0.105]), 0.08);
    body = join(body, limb(u, y, w, [[0.55, B + 1.16, 0], [0.75, B + 1.06, 0]], [0.09, 0.052]), 0.05);
    body = join(body, limb(u, y, w, [[0.69, B + 1.02, 0], [0.72, B + 0.93, 0]], [0.03, 0.01]), 0.02);     // the beard
    for (const s of [1, -1]) {
        body = join(body, ellipsoid(u, y, w, [0.52, B + 1.22, s * 0.085], [0.05, 0.022, 0.02]), 0.02);      // the ears
        body = join(body, ellipsoid(u, y, w, [0.64, B + 1.14, s * 0.06], [0.02, 0.016, 0.012]), 0.01);     // the eyes
    }
    // the legs: the front ones up on the ledge, the hind ones bent at the hock
    for (const s of [1, -1]) {
        const z = s * 0.1;
        body = join(body, limb(u, y, w, [[0.3, B + 0.66, z], [0.34, B + 0.4, z], [0.33, B + 0.17, z]], [0.085, 0.042, 0.032]), 0.05);
        body = join(body, ellipsoid(u, y, w, [0.345, B + 0.165, z], [0.042, 0.028, 0.034]), 0.015);
        body = join(body, limb(u, y, w, [[-0.32, B + 0.7, z], [-0.42, B + 0.4, z], [-0.37, B + 0.04, z]], [0.11, 0.042, 0.032]), 0.05);
        body = join(body, ellipsoid(u, y, w, [-0.355, B + 0.03, z], [0.042, 0.028, 0.034]), 0.015);
    }
    body = join(body, limb(u, y, w, [[-0.52, B + 0.92, 0], [-0.6, B + 0.86, 0]], [0.04, 0.018]), 0.03);   // the tail
    // the horns: up from the brow, then curving back, knobbed along the front
    // (worked out only near the head: anywhere else they can't be nearest)
    const nearHorns = u > -0.05 && u < 0.85 && y > B + 1.0 && y < B + 1.85 && Math.abs(w) < 0.35;
    for (const s of nearHorns ? [1, -1] : []) {
        const pts: V3[] = [], radii: number[] = [];
        for (let k = 0; k <= 26; k++) {
            const t = k / 26, a = t * 1.8;
            pts.push([0.57 - 0.38 * (1 - Math.cos(a)), B + 1.22 + 0.38 * Math.sin(a), s * (0.045 + 0.08 * t)]);
            radii.push(0.044 * (1 - t) + 0.012 + (k % 2 ? 0.006 * (1 - t) : 0));
        }
        body = join(body, limb(u, y, w, pts, radii), 0.015);
    }
    // (the coat: rough, chiselled strokes)
    body += 0.006 * noise(u * 30, y * 30, w * 30);
    return join(d, body, 0.03);
}

// ---------- A GOLDEN EAGLE ----------
// Landing on a rock, facing you: wings raised in a V and spread, the
// long fingered primaries splayed, tail fanned, talons reaching forward
const EA = 0.64;
function wing(u: number, y: number, w: number, side: number): number {
    // the wing's plane: along its span (out, up, a little back) and its chord (back, down)
    const S: V3 = [-0.03, EA + 0.7, side * 0.12];
    let sx = -0.22, sy = 0.62, sz = side * 0.75;
    const sl = Math.hypot(sx, sy, sz); sx /= sl; sy /= sl; sz /= sl;
    let cx = -1, cy = -0.25, cz = 0;
    const dot = cx * sx + cy * sy + cz * sz;
    cx -= dot * sx; cy -= dot * sy; cz -= dot * sz;
    const cl = Math.hypot(cx, cy, cz); cx /= cl; cy /= cl; cz /= cl;
    const nx = sy * cz - sz * cy, ny = sz * cx - sx * cz, nz = sx * cy - sy * cx;
    const dx = u - S[0], dy = y - S[1], dz = w - S[2];
    const a = dx * sx + dy * sy + dz * sz, b = dx * cx + dy * cy + dz * cz, n = dx * nx + dy * ny + dz * nz;
    const L = 0.78;
    const f = Math.max(0, Math.min(1, a / L));
    // the arm's leading edge bows forward; the trailing edge is scalloped (the feathers)
    const lead = -0.05 * Math.sin(Math.PI * f);
    const chord = (0.36 * Math.sqrt(Math.max(0, 1 - f ** 3)) + 0.04) * (1 - 0.07 * Math.abs(Math.sin(a * 48)));
    const flat = Math.max(-a, a - L, lead - b, b - chord);
    const thick = 0.035 * (1 - f) + 0.01 + 0.025 * Math.max(0, 1 - (b - lead) / 0.09);
    let d = Math.max(flat, Math.abs(n) - thick);
    // the primaries: six long fingers, splayed
    const base = L * 0.82;
    for (let k = 0; k < 6; k++) {
        const t = k / 5;
        const at = base - 0.06 * t;
        const along = 0.36 - 0.12 * t;
        const spread = 0.25 + 1.0 * t;
        const p0: V3 = [S[0] + sx * at + cx * (0.02 + 0.07 * t), S[1] + sy * at + cy * (0.02 + 0.07 * t), S[2] + sz * at + cz * (0.02 + 0.07 * t)];
        const ex = sx + cx * spread, ey = sy + cy * spread, ez = sz + cz * spread, el = Math.hypot(ex, ey, ez);
        const p1: V3 = [p0[0] + ex / el * along, p0[1] + ey / el * along, p0[2] + ez / el * along];
        // (each finger curls up a little at the tip)
        const p2: V3 = [p1[0] + nx * 0.03 * side + ex / el * 0.05, p1[1] + ny * 0.03 * side + ey / el * 0.05, p1[2] + nz * 0.03 * side + ez / el * 0.05];
        d = Math.min(d, limb(u, y, w, [p0, p1, p2], [0.026, 0.016, 0.006]));
    }
    return d;
}

function eagle(u: number, y: number, w: number): number {
    let d = rock(u, y, w, roundBox(u, y, w, [0, 0.32, 0], [0.42, 0.32, 0.42], 0.12));
    const T = EA;
    let bird = ellipsoid(u, y, w, [0, T + 0.46, 0], [0.19, 0.3, 0.17]);
    bird = join(bird, ellipsoid(u, y, w, [0.06, T + 0.52, 0], [0.16, 0.22, 0.15]), 0.08);               // the breast
    bird = join(bird, limb(u, y, w, [[0.02, T + 0.68, 0], [0.06, T + 0.8, 0]], [0.1, 0.085]), 0.06);      // the neck
    bird = join(bird, ellipsoid(u, y, w, [0.08, T + 0.86, 0], [0.1, 0.09, 0.083]), 0.05);                // the head
    bird = join(bird, limb(u, y, w, [[0.15, T + 0.88, 0], [0.22, T + 0.865, 0], [0.245, T + 0.81, 0]], [0.034, 0.02, 0.007]), 0.02);  // the hooked beak
    for (const s of [1, -1]) {
        bird = join(bird, ellipsoid(u, y, w, [0.13, T + 0.9, s * 0.045], [0.04, 0.014, 0.025]), 0.015);    // the brows
        // the feathered legs, the talons reaching forward for the rock
        bird = join(bird, limb(u, y, w, [[0, T + 0.3, s * 0.07], [0.06, T + 0.1, s * 0.08]], [0.07, 0.042]), 0.05);
        for (const k of [-1, 0, 1]) {
            bird = join(bird, limb(u, y, w, [[0.07, T + 0.07, s * 0.08], [0.13, T + 0.05, s * 0.08 + k * 0.035], [0.16, T + 0.005, s * 0.08 + k * 0.045]], [0.022, 0.016, 0.007]), 0.015);
        }
        bird = join(bird, limb(u, y, w, [[0.04, T + 0.07, s * 0.08], [-0.03, T + 0.01, s * 0.08]], [0.02, 0.007]), 0.015);
        // (each wing worked out only round it)
        if (u > -0.9 && u < 0.35 && y > T + 0.3 && y < T + 1.7 && w * s > -0.1 && w * s < 1.2) bird = join(bird, wing(u, y, w, s), 0.05);
    }
    // the tail, fanned and down
    const tail = Math.max(ellipsoid(u, y, w, [-0.2, T + 0.22, 0], [0.24, 0.24, 0.17]), Math.abs((u + 0.2) * 0.55 + (y - T - 0.22) * 0.83) - 0.018);
    bird = join(bird, tail, 0.04);
    bird += 0.005 * noise(u * 34, y * 34, w * 34);
    return join(d, bird, 0.02);
}

// ---------- TWO MARMOTS ----------
// On a mound of rock: one up on its hind legs keeping watch, paws at its
// chest; the other on all fours, nose down
const MA = 0.44;
function marmots(u: number, y: number, w: number): number {
    let d = rock(u, y, w, ellipsoid(u, y, w, [0, 0.16, 0], [0.86, 0.33, 0.64]));
    const Y = MA;
    // the lookout
    const L = -0.25;
    let a = ellipsoid(u, y, w, [0, Y + 0.17, L], [0.17, 0.17, 0.18]);
    a = join(a, ellipsoid(u, y, w, [0.01, Y + 0.37, L], [0.13, 0.22, 0.14]), 0.08);
    a = join(a, ellipsoid(u, y, w, [0.03, Y + 0.63, L], [0.1, 0.085, 0.095]), 0.05);
    a = join(a, ellipsoid(u, y, w, [0.11, Y + 0.6, L], [0.05, 0.045, 0.045]), 0.03);
    for (const s of [1, -1]) {
        a = join(a, ellipsoid(u, y, w, [0, Y + 0.7, L + s * 0.07], [0.025, 0.025, 0.018]), 0.015);
        a = join(a, limb(u, y, w, [[0.08, Y + 0.43, L + s * 0.06], [0.13, Y + 0.37, L + s * 0.05], [0.13, Y + 0.32, L + s * 0.045]], [0.04, 0.03, 0.022]), 0.03);
        a = join(a, ellipsoid(u, y, w, [0.08, Y + 0.025, L + s * 0.09], [0.08, 0.025, 0.04]), 0.04);
    }
    a = join(a, limb(u, y, w, [[-0.15, Y + 0.08, L], [-0.3, Y + 0.03, L + 0.03], [-0.42, Y + 0.01, L + 0.07]], [0.045, 0.04, 0.028]), 0.04);
    // the other, nose down
    const R = 0.3;
    let b = limb(u, y, w, [[-0.2, Y + 0.15, R], [0.06, Y + 0.17, R]], [0.15, 0.14]);
    b = join(b, ellipsoid(u, y, w, [0.21, Y + 0.12, R], [0.1, 0.08, 0.085]), 0.05);
    b = join(b, ellipsoid(u, y, w, [0.29, Y + 0.08, R], [0.05, 0.04, 0.04]), 0.03);
    for (const s of [1, -1]) {
        b = join(b, ellipsoid(u, y, w, [0.17, Y + 0.19, R + s * 0.065], [0.022, 0.022, 0.016]), 0.012);
        b = join(b, limb(u, y, w, [[0.06, Y + 0.08, R + s * 0.08], [0.09, Y + 0.0, R + s * 0.085]], [0.04, 0.03]), 0.03);
        b = join(b, limb(u, y, w, [[-0.18, Y + 0.08, R + s * 0.09], [-0.15, Y + 0.0, R + s * 0.095]], [0.05, 0.032]), 0.03);
    }
    b = join(b, limb(u, y, w, [[-0.33, Y + 0.14, R], [-0.45, Y + 0.08, R - 0.05], [-0.55, Y + 0.04, R - 0.12]], [0.045, 0.04, 0.03]), 0.04);
    const fur = 0.006 * noise(u * 32, y * 32, w * 32);
    return join(d, Math.min(a, b) + fur, 0.03);
}

// The sculptures, in the order of the palace's list; each with how far it
// reaches (u, w either way) and how tall it is
interface Carving { shape: (u: number, y: number, w: number) => number; reach: number; tall: number; cell: number }
const CARVINGS: Carving[] = [
    { shape: matterhorn, reach: 1.76, tall: MH_BASE + 0.1, cell: 0.035 },
    { shape: ibex, reach: 1.0, tall: 2.15, cell: 0.03 },
    { shape: eagle, reach: 1.0, tall: 1.95, cell: 0.026 },
    { shape: marmots, reach: 0.95, tall: 1.35, cell: 0.024 }
];

export interface SculptureSpot { x: number; z: number; facing: number }   // facing: radians, 0 = +x

// All the sculptures as one mesh, in the palace's frame (colour: how the
// palace lights ice there)
export function carveSculptures(spots: SculptureSpot[], colour: Colour, mountain?: Relief): SurfaceData {
    relief = mountain ?? null;
    const all: SurfaceData = { positions: [], normals: [], colors: [], indices: [] };
    spots.forEach((spot, i) => {
        const carving = CARVINGS[i];
        if (!carving) return;
        const cos = Math.cos(spot.facing), sin = Math.sin(spot.facing);
        const sd = (x: number, y: number, z: number) => {
            const dx = x - spot.x, dz = z - spot.z;
            return carving.shape(dx * cos + dz * sin, y, -dx * sin + dz * cos);
        };
        const r = carving.reach;
        // (first a rough pass on a coarse grid: far from the surface that
        // is all the mesher needs; only near it is the shape worked out
        // in full: five times quicker)
        const C = 0.07, x0 = spot.x - r - C, y0 = -0.05 - C, z0 = spot.z - r - C;
        const nx = Math.ceil((2 * r + 2 * C) / C) + 1, ny = Math.ceil((carving.tall + 0.05 + 2 * C) / C) + 1, nz = nx;
        const coarse = new Float32Array(nx * ny * nz);
        for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) coarse[(k * ny + j) * nx + i] = sd(x0 + i * C, y0 + j * C, z0 + k * C);
        const field = (x: number, y: number, z: number) => {
            const fx = Math.max(0, Math.min(nx - 1.001, (x - x0) / C)), fy = Math.max(0, Math.min(ny - 1.001, (y - y0) / C)), fz = Math.max(0, Math.min(nz - 1.001, (z - z0) / C));
            const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz), tx = fx - i, ty = fy - j, tz = fz - k;
            const at = (a: number, b: number, c: number) => coarse[((k + c) * ny + j + b) * nx + i + a];
            const rough = ((at(0, 0, 0) * (1 - tx) + at(1, 0, 0) * tx) * (1 - ty) + (at(0, 1, 0) * (1 - tx) + at(1, 1, 0) * tx) * ty) * (1 - tz)
                + ((at(0, 0, 1) * (1 - tx) + at(1, 0, 1) * tx) * (1 - ty) + (at(0, 1, 1) * (1 - tx) + at(1, 1, 1) * tx) * ty) * tz;
            return -(Math.abs(rough) > 2.2 * C ? rough : sd(x, y, z));
        };
        const data = buildSurface(field, [spot.x - r, -0.05, spot.z - r], [spot.x + r, carving.tall, spot.z + r], carving.cell,
            (x, y, z, nx, ny, nz) => {
                const c = colour(x, y, z, nx, ny, nz);
                // the hollows: darker where the ice closes round (a step out
                // from the surface is still near the ice)
                const e = 0.07;
                const open = Math.max(0, Math.min(1, sd(x + nx * e, y + ny * e, z + nz * e) / e));
                const k = 0.5 + 0.5 * open;
                return [c[0] * k, c[1] * k, c[2] * k];
            });
        const offset = all.positions.length / 3;
        // (one by one: spreading 100,000 numbers into push() overflows the stack)
        for (const v of data.positions) all.positions.push(v);
        for (const v of data.normals) all.normals.push(v);
        for (const v of data.colors) all.colors.push(v);
        for (const index of data.indices) all.indices.push(index + offset);
        // (the Matterhorn's mountain, on its block)
        if (carving.shape === matterhorn) {
            mountainMesh(all, (u, y, w) => [spot.x + u * cos - w * sin, y, spot.z + u * sin + w * cos],
                (nu, nw) => [nu * cos - nw * sin, nu * sin + nw * cos], colour);
        }
    });
    return all;
}
