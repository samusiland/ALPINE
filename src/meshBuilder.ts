import * as pc from 'playcanvas';

// --------------------------------------------------
// MESH BUILDER
//
// Combines many simple shapes (cylinders, cones) into ONE mesh with
// vertex colours. The graphics card can then draw the whole thing in a
// single go, which is much faster than hundreds of separate objects.
// --------------------------------------------------

export type RGB = [number, number, number];   // each 0–255
export type Vec3Tuple = [number, number, number];

const WHITE: RGB = [255, 255, 255];

// One cross-section of a tube: centre (x, y, z) and its half-width (w)
// and half-depth (d)
export interface LoftRing {
    x?: number;
    y?: number;
    z?: number;
    w: number;
    d: number;
}

export class MeshBuilder {
    private positions: number[] = [];
    private normals: number[] = [];
    private colors: number[] = [];
    private uvs: number[] = [];
    private indices: number[] = [];

    // Optional placement applied to the smooth shapes below (move/rotate
    // a part without changing the code that builds it). null = none.
    transform: pc.Mat4 | null = null;

    // SKINNING (for clothes that bend with the body)
    // `skin` says which joints ("bones") a point follows and how much:
    // a list of [bone number, weight]. A point at the knee might follow
    // the thigh 50% and the shin 50%, so the fabric bends smoothly
    // instead of breaking at the joint. Set it before adding shapes.
    skin: ((x: number, y: number, z: number) => [number, number][]) | null = null;
    private skinned = false;
    // How shiny the next shapes are (0-255, kept in the colours' alpha: only
    // materials with glossVertexColor look at it), and whether they're smooth
    // (no fabric pattern on them)
    shine = 255;
    plain = false;
    private boneIndices: number[] = [];
    private boneWeights: number[] = [];

    private addVertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: RGB, u = 0, v = 0) {
        this.positions.push(x, y, z);
        this.normals.push(nx, ny, nz);
        this.colors.push(color[0], color[1], color[2], this.shine);
        this.uvs.push(this.plain ? 0 : u, this.plain ? 0 : v);
        this.pushInfluences(this.skin ? this.skin(x, y, z) : [[0, 1]]);
        if (this.skin) this.skinned = true;
        return this.positions.length / 3 - 1;
    }

    // Keeps the 4 strongest bones and makes the weights add up to 1
    private pushInfluences(influences: [number, number][]) {
        const best = influences.filter(([, w]) => w > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 4);
        if (best.length === 0) best.push([influences[0]?.[0] ?? 0, 1]);
        const total = best.reduce((sum, [, w]) => sum + w, 0);
        for (let i = 0; i < 4; i++) {
            this.boneIndices.push(best[i]?.[0] ?? 0);
            this.boneWeights.push(best[i] ? best[i][1] / total : 0);
        }
    }

    // Copies another builder's shapes into this one, moved/turned by
    // `matrix` (build a part in a limb's own space, then place it)
    append(other: MeshBuilder, matrix: pc.Mat4) {
        const first = this.positions.length / 3;
        const point = new pc.Vec3();
        const normal = new pc.Vec3();
        for (let i = 0; i < other.positions.length; i += 3) {
            matrix.transformPoint(point.set(other.positions[i], other.positions[i + 1], other.positions[i + 2]), point);
            matrix.transformVector(normal.set(other.normals[i], other.normals[i + 1], other.normals[i + 2]), normal).normalize();
            this.positions.push(point.x, point.y, point.z);
            this.normals.push(normal.x, normal.y, normal.z);
        }
        this.colors.push(...other.colors);
        this.uvs.push(...other.uvs);
        this.boneIndices.push(...other.boneIndices);
        this.boneWeights.push(...other.boneWeights);
        for (const index of other.indices) this.indices.push(index + first);
        if (other.skinned) this.skinned = true;
    }

    // Colours everything built so far, point by point: `color` gets each
    // point and says its colour (null: as it is)
    paint(color: (x: number, y: number, z: number) => RGB | null) {
        for (let i = 0; i < this.positions.length; i += 3) {
            const c = color(this.positions[i], this.positions[i + 1], this.positions[i + 2]);
            if (!c) continue;
            const k = i / 3 * 4;
            this.colors[k] = c[0]; this.colors[k + 1] = c[1]; this.colors[k + 2] = c[2];
        }
    }

    // The same shapes with the joints moved: a copy in that pose, no longer
    // bending (`bones`: for each joint, from where it was built to where it is)
    posed(bones: pc.Mat4[]): MeshBuilder {
        const out = new MeshBuilder();
        const count = this.positions.length / 3;
        out.positions = new Array(count * 3);
        out.normals = new Array(count * 3);
        for (let v = 0; v < count; v++) {
            const x = this.positions[v * 3], y = this.positions[v * 3 + 1], z = this.positions[v * 3 + 2];
            const a = this.normals[v * 3], b = this.normals[v * 3 + 1], c = this.normals[v * 3 + 2];
            let px = 0, py = 0, pz = 0, nx = 0, ny = 0, nz = 0;
            for (let k = 0; k < 4; k++) {
                const w = this.boneWeights[v * 4 + k];
                if (!w) continue;
                const m = bones[this.boneIndices[v * 4 + k]].data;
                px += w * (m[0] * x + m[4] * y + m[8] * z + m[12]); py += w * (m[1] * x + m[5] * y + m[9] * z + m[13]); pz += w * (m[2] * x + m[6] * y + m[10] * z + m[14]);
                nx += w * (m[0] * a + m[4] * b + m[8] * c); ny += w * (m[1] * a + m[5] * b + m[9] * c); nz += w * (m[2] * a + m[6] * b + m[10] * c);
            }
            const l = Math.hypot(nx, ny, nz) || 1;
            out.positions[v * 3] = px; out.positions[v * 3 + 1] = py; out.positions[v * 3 + 2] = pz;
            out.normals[v * 3] = nx / l; out.normals[v * 3 + 1] = ny / l; out.normals[v * 3 + 2] = nz / l;
            out.boneIndices.push(0, 0, 0, 0);
            out.boneWeights.push(1, 0, 0, 0);
        }
        out.colors = this.colors.slice();
        out.uvs = this.uvs.slice();
        out.indices = this.indices.slice();
        return out;
    }

    // Reshape ("sculpt") everything built so far: `move` gets each point
    // and returns where it should go. Used for fabric folds, muscle shape
    // and bends. Afterwards the surface's facing directions (normals) are
    // worked out again, so the new folds catch light and shadow.
    warp(move: (x: number, y: number, z: number) => Vec3Tuple) {
        for (let i = 0; i < this.positions.length; i += 3) {
            const [x, y, z] = move(this.positions[i], this.positions[i + 1], this.positions[i + 2]);
            this.positions[i] = x;
            this.positions[i + 1] = y;
            this.positions[i + 2] = z;
        }
        this.recomputeNormals();
    }

    // The floor plan of what was built since vertex `first` and reaches
    // higher than `height` (null: nothing does)
    spanAbove(first: number, height: number): { x0: number; z0: number; x1: number; z1: number } | null {
        const span = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
        for (let i = first * 3; i < this.positions.length; i += 3) {
            if (this.positions[i + 1] < height) continue;
            span.x0 = Math.min(span.x0, this.positions[i]); span.x1 = Math.max(span.x1, this.positions[i]);
            span.z0 = Math.min(span.z0, this.positions[i + 2]); span.z1 = Math.max(span.z1, this.positions[i + 2]);
        }
        return span.x0 === Infinity ? null : span;
    }

    private recomputeNormals() {
        const p = this.positions;
        const sums = new Float32Array(p.length);

        // Each triangle adds its facing direction (bigger triangles count more)
        for (let i = 0; i < this.indices.length; i += 3) {
            const a = this.indices[i] * 3, b = this.indices[i + 1] * 3, c = this.indices[i + 2] * 3;
            const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
            const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
            const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
            for (const v of [a, b, c]) { sums[v] += nx; sums[v + 1] += ny; sums[v + 2] += nz; }
        }

        // Points in the same place (the seam where a tube closes) share
        // one direction, so no crease shows there
        const welded = new Map<string, [number, number, number]>();
        const key = (v: number) => `${Math.round(p[v] * 20000)},${Math.round(p[v + 1] * 20000)},${Math.round(p[v + 2] * 20000)}`;
        for (let v = 0; v < p.length; v += 3) {
            const k = key(v);
            const sum = welded.get(k) ?? [0, 0, 0];
            // (line each triangle's direction up with the original, outward one)
            const flip = sums[v] * this.normals[v] + sums[v + 1] * this.normals[v + 1] + sums[v + 2] * this.normals[v + 2] < 0 ? -1 : 1;
            sum[0] += sums[v] * flip; sum[1] += sums[v + 1] * flip; sum[2] += sums[v + 2] * flip;
            welded.set(k, sum);
        }
        for (let v = 0; v < p.length; v += 3) {
            const [x, y, z] = welded.get(key(v))!;
            const length = Math.hypot(x, y, z);
            if (length < 1e-12) continue;
            this.normals[v] = x / length;
            this.normals[v + 1] = y / length;
            this.normals[v + 2] = z / length;
        }
    }

    // A cylinder standing upright, with its base at (x, y, z)
    addCylinder(
        x: number, y: number, z: number,
        radius: number, height: number, sides: number,
        color: RGB, topColor: RGB = color
    ) {
        const first = this.positions.length / 3;

        for (let i = 0; i <= sides; i++) {
            const angle = (i / sides) * Math.PI * 2;
            const nx = Math.cos(angle);
            const nz = Math.sin(angle);

            this.addVertex(x + nx * radius, y, z + nz * radius, nx, 0, nz, color);
            this.addVertex(x + nx * radius, y + height, z + nz * radius, nx, 0, nz, topColor);
        }

        for (let i = 0; i < sides; i++) {
            const a = first + i * 2;
            this.indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
        }

        // Flat top cap
        const centre = this.addVertex(x, y + height, z, 0, 1, 0, topColor);
        const ringStart = this.positions.length / 3;

        for (let i = 0; i <= sides; i++) {
            const angle = (i / sides) * Math.PI * 2;
            this.addVertex(x + Math.cos(angle) * radius, y + height, z + Math.sin(angle) * radius, 0, 1, 0, topColor);
        }

        for (let i = 0; i < sides; i++) {
            this.indices.push(centre, ringStart + i + 1, ringStart + i);
        }
    }

    // A cone pointing up, with its base circle at height y
    addCone(
        x: number, y: number, z: number,
        radius: number, height: number, sides: number,
        baseColor: RGB, tipColor: RGB
    ) {
        const first = this.positions.length / 3;
        const slant = Math.hypot(radius, height);

        for (let i = 0; i <= sides; i++) {
            const angle = (i / sides) * Math.PI * 2;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);

            // Normal leans outwards and upwards (perpendicular to the cone surface)
            const nx = cos * height / slant;
            const ny = radius / slant;
            const nz = sin * height / slant;

            this.addVertex(x + cos * radius, y, z + sin * radius, nx, ny, nz, baseColor);
            this.addVertex(x, y + height, z, nx, ny, nz, tipColor);
        }

        for (let i = 0; i < sides; i++) {
            const a = first + i * 2;
            this.indices.push(a, a + 1, a + 2);
        }

        // Underside, so the cone looks solid from below
        const centre = this.addVertex(x, y, z, 0, -1, 0, baseColor);
        const ringStart = this.positions.length / 3;

        for (let i = 0; i <= sides; i++) {
            const angle = (i / sides) * Math.PI * 2;
            this.addVertex(x + Math.cos(angle) * radius, y, z + Math.sin(angle) * radius, 0, -1, 0, baseColor);
        }

        for (let i = 0; i < sides; i++) {
            this.indices.push(centre, ringStart + i, ringStart + i + 1);
        }
    }

    // ---------- SMOOTH SHAPES (used for the skier) ----------

    // A curved surface made of a grid of points. `point(row, column)` gives
    // each point's position. Normals are worked out from the surface itself,
    // and the triangles are turned so the outside faces outwards.
    addSurface(
        rows: number, columns: number,
        point: (row: number, column: number) => Vec3Tuple,
        options: { wrap?: boolean; color?: (row: number, column: number) => RGB; uv?: (row: number, column: number) => [number, number]; facing?: Vec3Tuple;
            // squares to leave out (the normals stay those of the whole surface)
            skip?: (row: number, column: number) => boolean } = {}
    ) {
        const first = this.positions.length / 3;
        const points: Vec3Tuple[] = [];

        const moved = new pc.Vec3();
        for (let r = 0; r <= rows; r++) {
            for (let c = 0; c <= columns; c++) {
                const p = point(r, c);
                if (this.transform) {
                    this.transform.transformPoint(moved.set(p[0], p[1], p[2]), moved);
                    points.push([moved.x, moved.y, moved.z]);
                } else {
                    points.push(p);
                }
            }
        }

        const index = (r: number, c: number) => r * (columns + 1) + c;
        const normals = points.map(() => [0, 0, 0] as Vec3Tuple);
        const triangles: [number, number, number][] = [];

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < columns; c++) {
                triangles.push([index(r, c), index(r + 1, c), index(r, c + 1)]);
                triangles.push([index(r, c + 1), index(r + 1, c), index(r + 1, c + 1)]);
            }
        }

        // Add up each triangle's facing direction at its corners
        for (const [a, b, c] of triangles) {
            const pa = points[a], pb = points[b], pc2 = points[c];
            const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
            const e2 = [pc2[0] - pa[0], pc2[1] - pa[1], pc2[2] - pa[2]];
            const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            for (const i of [a, b, c]) {
                normals[i][0] += n[0]; normals[i][1] += n[1]; normals[i][2] += n[2];
            }
        }

        // Closed tubes: the first and last column are the same place
        if (options.wrap) {
            for (let r = 0; r <= rows; r++) {
                const a = normals[index(r, 0)], b = normals[index(r, columns)];
                const sum: Vec3Tuple = [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
                normals[index(r, 0)] = sum;
                normals[index(r, columns)] = [...sum];
            }
        }

        // Make sure the normals point away from the middle of the shape
        const centre = [0, 0, 0];
        for (const p of points) { centre[0] += p[0]; centre[1] += p[1]; centre[2] += p[2]; }
        centre[0] /= points.length; centre[1] /= points.length; centre[2] /= points.length;

        let outwards = 0;
        points.forEach((p, i) => {
            outwards += (p[0] - centre[0]) * normals[i][0] + (p[1] - centre[1]) * normals[i][1] + (p[2] - centre[2]) * normals[i][2];
        });
        // Flat pieces (a sign, a belt) have no 'middle' to face away from:
        // `facing` says which way their front side should point instead
        if (options.facing) {
            const f = options.facing;
            outwards = normals.reduce((sum, n) => sum + n[0] * f[0] + n[1] * f[1] + n[2] * f[2], 0);
        }
        const flip = outwards < 0;

        points.forEach((p, i) => {
            const n = normals[i];
            const length = Math.hypot(n[0], n[1], n[2]) || 1;
            const sign = flip ? -1 : 1;
            const r = Math.floor(i / (columns + 1)), c = i % (columns + 1);
            const [u, v] = options.uv ? options.uv(r, c) : [c / columns, r / rows];
            this.addVertex(p[0], p[1], p[2], sign * n[0] / length, sign * n[1] / length, sign * n[2] / length,
                options.color ? options.color(r, c) : WHITE, u, v);
        });

        triangles.forEach(([a, b, c], k) => {
            if (options.skip) {
                const square = k >> 1;
                if (options.skip(Math.floor(square / columns), square % columns)) return;
            }
            if (flip) this.indices.push(first + a, first + c, first + b);
            else this.indices.push(first + a, first + b, first + c);
        });
    }

    // A smooth tube through a list of cross-sections ("rings"), like a
    // sleeve or a leg. Rings are smoothly blended between the ones given.
    //   axis 'y': rings lie flat, the tube runs up/down (limbs, body)
    //   axis 'z': rings stand upright, the tube runs forwards (skis)
    // `power` < 1 makes the cross-section more square (1 = oval).
    // The ends are closed.
    addLoft(
        keys: LoftRing[],
        options: { axis?: 'y' | 'z'; sides?: number; steps?: number; power?: number; color?: (along: number, angle: number) => RGB;
            open?: 'start' | 'end' | 'both';
            // (texture laid flat, a picture printed on top as on a ski: across
            // it from side to side, and down it from the last ring (the top of
            // the picture) to the first)
            flatUv?: boolean } = {}
    ) {
        const axis = options.axis ?? 'y';
        const sides = options.sides ?? 16;
        const steps = options.steps ?? 4;
        const power = options.power ?? 1;

        // Smoothly blend between the given rings (Catmull-Rom curve)
        const rings: Required<LoftRing>[] = [];
        const full = keys.map(k => ({ x: k.x ?? 0, y: k.y ?? 0, z: k.z ?? 0, w: k.w, d: k.d }));

        for (let i = 0; i < full.length - 1; i++) {
            const p0 = full[Math.max(0, i - 1)], p1 = full[i], p2 = full[i + 1], p3 = full[Math.min(full.length - 1, i + 2)];
            for (let s = 0; s < steps; s++) {
                const t = s / steps;
                const blend = (k: keyof LoftRing) => {
                    const a = p0[k], b = p1[k], c = p2[k], d = p3[k];
                    return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
                };
                rings.push({ x: blend('x'), y: blend('y'), z: blend('z'), w: Math.max(0, blend('w')), d: Math.max(0, blend('d')) });
            }
        }
        rings.push(full[full.length - 1]);

        // Close the ends (unless it should stay open, like a sleeve's cuff)
        const first = rings[0], last = rings[rings.length - 1];
        if (options.open !== 'start' && options.open !== 'both') rings.unshift({ ...first, w: 0, d: 0 });
        if (options.open !== 'end' && options.open !== 'both') rings.push({ ...last, w: 0, d: 0 });

        // Distance along the tube, for the fabric texture
        const along = [0];
        for (let i = 1; i < rings.length; i++) {
            const a = rings[i - 1], b = rings[i];
            along.push(along[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) + 0.001);
        }

        const shape = (angle: number) => {
            const c = Math.cos(angle), s = Math.sin(angle);
            return [Math.sign(c) * Math.pow(Math.abs(c), power), Math.sign(s) * Math.pow(Math.abs(s), power)];
        };

        this.addSurface(rings.length - 1, sides, (r, c) => {
            const ring = rings[r];
            const [a, b] = shape((c / sides) * Math.PI * 2);
            return axis === 'y'
                ? [ring.x + a * ring.w, ring.y, ring.z + b * ring.d]
                : [ring.x + a * ring.w, ring.y + b * ring.d, ring.z];
        }, {
            wrap: true,
            color: options.color ? (r, c) => options.color!(r / (rings.length - 1), (c / sides) * Math.PI * 2) : undefined,
            uv: options.flatUv
                ? (r, c) => [0.5 - 0.5 * shape((c / sides) * Math.PI * 2)[0], 1 - along[r] / along[along.length - 1]]
                : (r, c) => [(c / sides) * Math.PI * (rings[r].w + rings[r].d + 0.02), along[r]]
        });
    }

    // An egg shape (or part of one: `from`/`to` are angles from the top,
    // 0 = top, PI = bottom; use to < PI for a helmet-like dome)
    addEllipsoid(
        centre: Vec3Tuple, radius: Vec3Tuple,
        options: { sides?: number; stacks?: number; from?: number; to?: number; color?: RGB } = {}
    ) {
        const sides = options.sides ?? 18;
        const stacks = options.stacks ?? 12;
        const from = options.from ?? 0;
        const to = options.to ?? Math.PI;

        this.addSurface(stacks, sides, (r, c) => {
            const theta = from + (to - from) * (r / stacks);
            const phi = (c / sides) * Math.PI * 2;
            return [
                centre[0] + Math.sin(theta) * Math.cos(phi) * radius[0],
                centre[1] + Math.cos(theta) * radius[1],
                centre[2] + Math.sin(theta) * Math.sin(phi) * radius[2]
            ];
        }, {
            wrap: true,
            color: options.color ? () => options.color! : undefined,
            uv: (r, c) => [(c / sides) * Math.PI * (radius[0] + radius[2]), (r / stacks) * Math.PI * radius[1]]
        });
    }

    // A box with rounded edges
    addRoundedBox(centre: Vec3Tuple, size: Vec3Tuple, bevel = 0.2, color?: RGB) {
        const [cx, cy, cz] = centre;
        const w = size[0] / 2, h = size[1] / 2, d = size[2] / 2;
        const inset = 1 - bevel;

        this.addLoft([
            { x: cx, y: cy - h, z: cz, w: w * inset, d: d * inset },
            { x: cx, y: cy - h * inset, z: cz, w, d },
            { x: cx, y: cy + h * inset, z: cz, w, d },
            { x: cx, y: cy + h, z: cz, w: w * inset, d: d * inset }
        ], { sides: 16, steps: 1, power: 0.3, color: color ? () => color : undefined });
    }

    // A round tube following a path of points (cables, steel pipes).
    // `closed` joins the end back to the start (a loop).
    addTube(path: Vec3Tuple[], radius: number, sides = 8, color?: RGB, closed = false) {
        const points = closed ? [...path, path[0]] : path;
        const count = points.length;
        const frames: { n: Vec3Tuple; b: Vec3Tuple }[] = [];

        for (let i = 0; i < count; i++) {
            const a = points[Math.max(0, i - 1)];
            const b = points[Math.min(count - 1, i + 1)];
            let t: Vec3Tuple = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            if (closed && (i === 0 || i === count - 1)) {
                const before = points[count - 2], after = points[1];
                t = [after[0] - before[0], after[1] - before[1], after[2] - before[2]];
            }
            const tl = Math.hypot(t[0], t[1], t[2]) || 1;
            t = [t[0] / tl, t[1] / tl, t[2] / tl];

            // A sideways direction (never parallel to the tube)
            const helper: Vec3Tuple = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
            let n: Vec3Tuple = [t[1] * helper[2] - t[2] * helper[1], t[2] * helper[0] - t[0] * helper[2], t[0] * helper[1] - t[1] * helper[0]];
            const nl = Math.hypot(n[0], n[1], n[2]) || 1;
            n = [n[0] / nl, n[1] / nl, n[2] / nl];
            const bv: Vec3Tuple = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]];
            frames.push({ n, b: bv });
        }

        this.addSurface(count - 1, sides, (r, c) => {
            const angle = (c / sides) * Math.PI * 2;
            const p = points[r], { n, b } = frames[r];
            const cos = Math.cos(angle) * radius, sin = Math.sin(angle) * radius;
            return [p[0] + n[0] * cos + b[0] * sin, p[1] + n[1] * cos + b[1] * sin, p[2] + n[2] * cos + b[2] * sin];
        }, { wrap: true, color: color ? () => color : undefined });
    }

    // A straight tube between two points
    addBeam(from: Vec3Tuple, to: Vec3Tuple, radius: number, color?: RGB, sides = 8) {
        this.addTube([from, to], radius, sides, color);
    }

    get vertexCount(): number {
        return this.positions.length / 3;
    }

    // The raw lists (for code that moves the points itself every frame)
    get arrays() {
        return { positions: this.positions, normals: this.normals, colors: this.colors, indices: this.indices, bones: this.boneIndices, weights: this.boneWeights };
    }

    // Tangents tell the graphics card which way the texture runs across the
    // surface (needed for bumpy "normal map" textures like fabric)
    private tangents(): Float32Array {
        const count = this.positions.length / 3;
        const sum = new Float32Array(count * 3);
        const P = this.positions, U = this.uvs;

        for (let i = 0; i < this.indices.length; i += 3) {
            const a = this.indices[i], b = this.indices[i + 1], c = this.indices[i + 2];
            const e1 = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]];
            const e2 = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
            const du1 = U[b * 2] - U[a * 2], dv1 = U[b * 2 + 1] - U[a * 2 + 1];
            const du2 = U[c * 2] - U[a * 2], dv2 = U[c * 2 + 1] - U[a * 2 + 1];
            const det = du1 * dv2 - du2 * dv1;
            if (Math.abs(det) < 1e-12) continue;
            const f = 1 / det;
            for (const v of [a, b, c]) {
                for (let k = 0; k < 3; k++) sum[v * 3 + k] += f * (dv2 * e1[k] - dv1 * e2[k]);
            }
        }

        const out = new Float32Array(count * 4);
        for (let v = 0; v < count; v++) {
            const n = [this.normals[v * 3], this.normals[v * 3 + 1], this.normals[v * 3 + 2]];
            let t = [sum[v * 3], sum[v * 3 + 1], sum[v * 3 + 2]];
            // Make the tangent lie flat on the surface
            const dot = t[0] * n[0] + t[1] * n[1] + t[2] * n[2];
            t = [t[0] - n[0] * dot, t[1] - n[1] * dot, t[2] - n[2] * dot];
            let length = Math.hypot(t[0], t[1], t[2]);
            if (length < 1e-8) {
                // No texture direction here: pick any direction along the surface
                t = Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [1, 0, 0];
                length = Math.hypot(t[0], t[1], t[2]) || 1;
            }
            out.set([t[0] / length, t[1] / length, t[2] / length, 1], v * 4);
        }
        return out;
    }

    toMesh(device: pc.GraphicsDevice): pc.Mesh {
        const mesh = new pc.Mesh(device);
        mesh.setPositions(new Float32Array(this.positions));
        mesh.setNormals(new Float32Array(this.normals));
        mesh.setColors32(new Uint8Array(this.colors));
        mesh.setUvs(0, new Float32Array(this.uvs));
        mesh.setVertexStream(pc.SEMANTIC_TANGENT, this.tangents(), 4);
        if (this.skinned) {
            const count = this.positions.length / 3;
            mesh.setVertexStream(pc.SEMANTIC_BLENDINDICES, new Uint8Array(this.boneIndices), 4, count, pc.TYPE_UINT8);
            mesh.setVertexStream(pc.SEMANTIC_BLENDWEIGHT, new Float32Array(this.boneWeights), 4);
        }
        mesh.setIndices(new Uint32Array(this.indices));
        mesh.update();
        return mesh;
    }
}
