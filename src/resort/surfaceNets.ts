// --------------------------------------------------
// SMOOTH SHAPES INTO MESHES
// For things carved out of ice and snow (the Glacier Palace, the
// igloos): the shape is a "field", a number at every point, below 0 in
// the air and above 0 in the ice or snow. "Surface nets" turns it into
// one seamless mesh: a point in every grid cube the surface passes
// through, joined into squares across every grid edge it crosses.
// --------------------------------------------------

export type Field = (x: number, y: number, z: number) => number;
export type Colour = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => [number, number, number];

export interface SurfaceData {
    positions: number[];
    normals: number[];      // out of the solid, into the air
    colors: number[];       // RGBA 0-255
    indices: number[];
}

// Repeatable smooth noise, about -1..1
function hash(x: number, y: number, z: number): number {
    let h = (x * 374761393 + y * 668265263 + z * 1274126177) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) & 0xffff) / 0xffff;
}
export function noise(x: number, y: number, z: number): number {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = x - ix, fy = y - iy, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
        l(l(hash(ix, iy, iz), hash(ix + 1, iy, iz), ux), l(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), ux), uy),
        l(l(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), ux), l(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), ux), uy),
        uz) * 2 - 1;
}

// The smaller of two, blended over k (shapes melt into each other)
export function smin(a: number, b: number, k: number): number {
    const h = Math.max(0, Math.min(1, 0.5 + 0.5 * (b - a) / k));
    return b + (a - b) * h - k * h * (1 - h);
}

// The mesh of a field within a box (min, max corners), on a grid of `cell` metres
export function buildSurface(field: Field, min: [number, number, number], max: [number, number, number], cell: number, colour: Colour): SurfaceData {
    const [ox, oy, oz] = min;
    const nx = Math.ceil((max[0] - min[0]) / cell) + 1;
    const ny = Math.ceil((max[1] - min[1]) / cell) + 1;
    const nz = Math.ceil((max[2] - min[2]) / cell) + 1;
    const at = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
    const values = new Float32Array(nx * ny * nz);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        values[at(i, j, k)] = field(ox + i * cell, oy + j * cell, oz + k * cell);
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
        const px = ox + (i + sx / n) * cell, py = oy + (j + sy / n) * cell, pz = oz + (k + sz / n) * cell;
        // its normal: out of the solid, into the air
        const e = cell / 2;
        let gx = field(px - e, py, pz) - field(px + e, py, pz);
        let gy = field(px, py - e, pz) - field(px, py + e, pz);
        let gz = field(px, py, pz - e) - field(px, py, pz + e);
        const gl = Math.hypot(gx, gy, gz) || 1;
        gx /= gl; gy /= gl; gz /= gl;
        vertexOf[cellAt(i, j, k)] = positions.length / 3;
        positions.push(px, py, pz);
        normals.push(gx, gy, gz);
        const c = colour(px, py, pz, gx, gy, gz);
        colors.push(c[0], c[1], c[2], 255);
    }
    const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
        if (a < 0 || b < 0 || c < 0 || d < 0) return;
        if (flip) indices.push(a, c, b, a, d, c);
        else indices.push(a, b, c, a, c, d);
    };
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
        const here = values[at(i, j, k)] < 0;
        if (here !== (values[at(i + 1, j, k)] < 0)) {
            quad(vertexOf[cellAt(i, j - 1, k - 1)], vertexOf[cellAt(i, j, k - 1)], vertexOf[cellAt(i, j, k)], vertexOf[cellAt(i, j - 1, k)], here);
        }
        if (here !== (values[at(i, j + 1, k)] < 0)) {
            quad(vertexOf[cellAt(i - 1, j, k - 1)], vertexOf[cellAt(i - 1, j, k)], vertexOf[cellAt(i, j, k)], vertexOf[cellAt(i, j, k - 1)], here);
        }
        if (here !== (values[at(i, j, k + 1)] < 0)) {
            quad(vertexOf[cellAt(i - 1, j - 1, k)], vertexOf[cellAt(i, j - 1, k)], vertexOf[cellAt(i, j, k)], vertexOf[cellAt(i - 1, j, k)], here);
        }
    }
    return { positions, normals, colors, indices };
}
