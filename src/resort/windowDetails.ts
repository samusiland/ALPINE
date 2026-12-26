import * as pc from 'playcanvas';
import { app } from '../engine';
import type { FacadeStyle, WindowLayout } from './villageTextures.ts';

// --------------------------------------------------
// THE WINDOWS IN 3D
// The village's walls are pictures; up close a flat window looks
// painted on. So near the camera every painted window gets built over:
//   - its frame, standing out from the wall (the glass behind it then
//     looks set back in the wall, as in a real thick stone or log wall)
//   - the sill under it, sticking out (stone, or wood on the chalets)
//   - shutters folded open either side, slatted (on the hotels)
//   - a window box with fir boughs and a little snow, where painted
// Thousands of houses have tens of thousands of windows, so only those
// near the camera are built, square by square, as you go (and taken
// away again behind you): far off, a few centimetres can't be seen.
// --------------------------------------------------

const CELL = 80;                // metres per square
const NEAR = 190;               // built within this far of the camera
const FAR = 260;                // ...taken away beyond this
const PER_CHECK = 2;            // squares built per check (no stutter)
const CHECK_EVERY = 0.25;       // seconds

type RGB = [number, number, number];

// One window on a wall: where its sill's middle is, the wall's way along
// (tx, tz) and out (nx, nz), its size in metres, and what it's like
export interface WindowSpec {
    x: number; z: number; y: number;        // the bottom of the glass, in the wall's face
    tx: number; tz: number; nx: number; nz: number;
    w: number; h: number;
    facade: FacadeStyle;
    layout: WindowLayout;
}

// The crossed log ends at an old chalet's corner: the logs of the wall
// running (tx, tz) stick out past the corner at (x, z), every other log
// (the other wall's logs fill the rows between)
export interface LogEndsSpec {
    x: number; z: number; y0: number; y1: number;
    tx: number; tz: number; nx: number; nz: number;     // the wall's way along (from its start) and out
    end: boolean;                   // at the wall's end (else its start)
    odd: boolean;
}
const LOG = 0.21, LOG_OUT = 0.24, LOG_THICK = 0.15;
const LOG_END: RGB = [0.33, 0.22, 0.15];

const FRAME: Partial<Record<FacadeStyle, RGB>> = {
    logs: [0.93, 0.92, 0.88], boards: [0.27, 0.19, 0.13], plaster: [0.91, 0.89, 0.85], stone: [0.88, 0.87, 0.84]
};
const SILL: Partial<Record<FacadeStyle, RGB>> = {
    logs: [0.36, 0.25, 0.17], boards: [0.3, 0.21, 0.14], plaster: [0.66, 0.64, 0.6], stone: [0.6, 0.59, 0.56]
};
const SHUTTER: RGB = [0.36, 0.23, 0.14];
const SHUTTER_SLAT: RGB = [0.3, 0.19, 0.11];
const BOX: RGB = [0.28, 0.18, 0.11];
const FIR: RGB = [0.16, 0.27, 0.16];
const SNOW: RGB = [0.95, 0.96, 1];

class Builder {
    positions: number[] = []; normals: number[] = []; colors: number[] = []; uvs: number[] = []; indices: number[] = [];
    quad(a: number[], b: number[], c: number[], d: number[], n: number[], col: RGB) {
        const first = this.positions.length / 3;
        for (const p of [a, b, c, d]) {
            this.positions.push(p[0], p[1], p[2]);
            this.normals.push(n[0], n[1], n[2]);
            this.colors.push(col[0] * 255, col[1] * 255, col[2] * 255, 255);
            this.uvs.push(0.5, 0.5);
        }
        this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
    toMesh(): pc.Mesh {
        const m = new pc.Mesh(app.graphicsDevice);
        m.setPositions(this.positions);
        m.setNormals(this.normals);
        m.setUvs(0, this.uvs);
        m.setColors32(this.colors);
        m.setIndices(this.indices);
        m.update();
        return m;
    }
}

// A block against the wall: `a0..a1` along it, `y0..y1` up, `d0..d1` out
// from it. Its front, ends, top and underside (not the back, on the wall).
function block(b: Builder, w: WindowSpec, a0: number, a1: number, y0: number, y1: number, d0: number, d1: number, col: RGB, faces = 31) {
    const P = (a: number, y: number, d: number) => [w.x + w.tx * a + w.nx * d, w.y + y, w.z + w.tz * a + w.nz * d];
    const n = [w.nx, 0, w.nz], t = [w.tx, 0, w.tz];
    const shade = (k: number): RGB => [col[0] * k, col[1] * k, col[2] * k];
    // (corners counter-clockwise seen from outside)
    if (faces & 1) b.quad(P(a0, y0, d1), P(a1, y0, d1), P(a1, y1, d1), P(a0, y1, d1), n, col);                              // front
    if (faces & 2) b.quad(P(a0, y1, d0), P(a0, y1, d1), P(a1, y1, d1), P(a1, y1, d0), [0, 1, 0], shade(1.05));             // top
    if (faces & 4) b.quad(P(a0, y0, d0), P(a1, y0, d0), P(a1, y0, d1), P(a0, y0, d1), [0, -1, 0], shade(0.7));             // underside
    if (faces & 8) b.quad(P(a1, y0, d1), P(a1, y0, d0), P(a1, y1, d0), P(a1, y1, d1), t, shade(0.85));                     // end (+along)
    if (faces & 16) b.quad(P(a0, y0, d0), P(a0, y0, d1), P(a0, y1, d1), P(a0, y1, d0), [-t[0], 0, -t[2]], shade(0.85));    // end (-along)
    if (faces & 32) b.quad(P(a1, y0, d0), P(a0, y0, d0), P(a0, y1, d0), P(a1, y1, d0), [-n[0], 0, -n[2]], shade(0.6));     // back
}

function buildLogEnds(b: Builder, c: LogEndsSpec) {
    const spec = { x: c.x, z: c.z, y: 0, tx: c.tx, tz: c.tz, nx: c.nx, nz: c.nz } as WindowSpec;
    let row = Math.ceil(c.y0 / LOG);
    if ((row % 2 === 1) !== c.odd) row++;
    for (; (row + 1) * LOG <= c.y1; row += 2) {
        const y = row * LOG;
        // (slightly rounded: lighter on top, the sawn end darker)
        if (c.end) block(b, spec, 0, LOG_OUT, y + 0.01, y + LOG - 0.015, -LOG_THICK, 0.02, LOG_END, 1 | 2 | 4 | 8 | 32);
        else block(b, spec, -LOG_OUT, 0, y + 0.01, y + LOG - 0.015, -LOG_THICK, 0.02, LOG_END, 1 | 2 | 4 | 16 | 32);
    }
}

function buildWindow(b: Builder, w: WindowSpec) {
    const half = w.w / 2, f = 0.075, depth = 0.07;
    const frame = FRAME[w.facade] ?? FRAME.plaster!;
    // the frame: four bars round the glass, standing out of the wall
    block(b, w, -half - f, half + f, w.h, w.h + f, 0, depth, frame);                     // head
    block(b, w, -half - f, -half, 0, w.h, 0, depth, frame, 1 | 8 | 16);                  // left jamb
    block(b, w, half, half + f, 0, w.h, 0, depth, frame, 1 | 8 | 16);                    // right jamb
    block(b, w, -half - f, half + f, -f, 0, 0, depth, frame, 1 | 2 | 8 | 16);            // bottom rail
    // the middle bar between the two casements
    block(b, w, -0.025, 0.025, 0, w.h, 0, depth * 0.6, frame, 1 | 8 | 16);
    // the sill, sticking out, sloping its water off
    block(b, w, -half - f * 1.8, half + f * 1.8, -f - 0.055, -f, 0, 0.15, SILL[w.facade] ?? SILL.plaster!);
    // shutters folded back either side: a frame of boards with slats
    if (w.layout.shutters) {
        for (const side of [-1, 1]) {
            const a0 = side < 0 ? -half - f - 0.02 - half : half + f + 0.02;
            const a1 = a0 + half;
            block(b, w, a0, a1, -f, w.h + f, 0.015, 0.05, SHUTTER);
            for (let y = 0.08; y < w.h - 0.02; y += 0.11) block(b, w, a0 + 0.04, a1 - 0.04, y, y + 0.045, 0.05, 0.066, SHUTTER_SLAT, 1 | 2 | 4);
        }
    }
    // a window box under the sill, fir boughs in it, a little snow
    if (w.layout.box) {
        block(b, w, -half - f, half + f, -f - 0.3, -f - 0.08, 0.02, 0.24, BOX);
        block(b, w, -half - f + 0.03, half + f - 0.03, -f - 0.08, -f + 0.04, 0.04, 0.22, FIR, 1 | 2 | 8 | 16);
        block(b, w, -half * 0.7, half * 0.6, -f + 0.04, -f + 0.065, 0.07, 0.2, SNOW, 1 | 2);
    }
}

export class WindowDetails {
    private readonly cells = new Map<string, (WindowSpec | LogEndsSpec)[]>();
    private readonly built = new Map<string, pc.Entity>();
    private readonly material: pc.Material;
    private wait = 0;
    count = 0;

    constructor(material: pc.Material) {
        this.material = material;
    }

    add(w: WindowSpec | LogEndsSpec) {
        const key = `${Math.floor(w.x / CELL)},${Math.floor(w.z / CELL)}`;
        const list = this.cells.get(key);
        if (list) list.push(w); else this.cells.set(key, [w]);
        this.count++;
    }

    // Every frame: build the squares coming near, take away the far ones
    update(dt: number, camera: pc.Vec3) {
        this.wait -= dt;
        if (this.wait > 0) return;
        this.wait = CHECK_EVERY;
        const cx = camera.x, cz = camera.z;
        for (const [key, entity] of this.built) {
            const [i, j] = key.split(',').map(Number);
            if (Math.hypot((i + 0.5) * CELL - cx, (j + 0.5) * CELL - cz) > FAR) {
                entity.render?.meshInstances.forEach(mi => mi.mesh?.destroy());
                entity.destroy();
                this.built.delete(key);
            }
        }
        // (nearest first)
        const want: [string, number][] = [];
        const r = Math.ceil(NEAR / CELL);
        const ci = Math.floor(cx / CELL), cj = Math.floor(cz / CELL);
        for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
            const key = `${i},${j}`;
            if (this.built.has(key) || !this.cells.has(key)) continue;
            const d = Math.hypot((i + 0.5) * CELL - cx, (j + 0.5) * CELL - cz);
            if (d <= NEAR) want.push([key, d]);
        }
        want.sort((a, b) => a[1] - b[1]);
        for (const [key] of want.slice(0, PER_CHECK)) this.build(key);
    }

    private build(key: string) {
        const b = new Builder();
        for (const w of this.cells.get(key)!) {
            if ('layout' in w) buildWindow(b, w);
            else buildLogEnds(b, w);
        }
        const entity = new pc.Entity('Window details');
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(), this.material)], castShadows: false, receiveShadows: true });
        app.root.addChild(entity);
        this.built.set(key, entity);
    }
}
