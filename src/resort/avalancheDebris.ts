import * as pc from 'playcanvas';
import { app } from '../engine';
import { DRAWN_SPACING, type ResortGround } from './resortGround.ts';

// --------------------------------------------------
// WHAT AN AVALANCHE LEAVES BEHIND (the slide itself: resortAvalanche.ts)
//
//   - the bed: where the slab has gone, the old snow it slid on, a touch
//     greyer and smoother
//   - the deposit: the snow piled up where it slowed down and stopped,
//     deepest where it ran together in a hollow, with a ragged edge
//   - chunks of the broken slab lying about on it
//   - the crown: a low, soft step where the slab broke away, running
//     down a little way either side
//
// It is all drawn in the mountain's own snow (createDebrisMaterial) and,
// for the bed and the deposit, on the mountain's own triangles, each cut
// in four, just raised by how deep the snow lies on them. So where it
// thins out to nothing it is exactly the snow next to it: no edges.
// (It was one sheet stretched along the streams: where they ran together
// it folded into long, flat, sharp-edged strips.)
// --------------------------------------------------

const S = DRAWN_SPACING / 2;        // metres between the points
const N = 48;                       // squares along each side of a tile (60 m)
const W = N + 1;
const DEEPEST = 3.4;                // metres: the pile never gets much deeper
const SETTLE = 1.3;                 // how quickly it piles up (a second)
const BUDGET = 1.5;                  // ms a frame for drawing it anew while it moves
const LIP = 7;                      // metres back from the crown until the untouched snow is level again
const STEP = 0.9;                   // metres: how gently the crown's step climbs
const CHUNKS = 260;                 // at most, a tile
const REST = 1.2;                   // seconds a tile has been still before the chunks on it are drawn

interface Tile {
    i0: number; j0: number;
    bed: Float32Array;              // (N x N points: the last row and column are the next tile's)
    goal: Float32Array;             // snow left here in the end...
    now: Float32Array;              // ...and so far
    settling: boolean;
    still: number;                  // seconds since anything moved here
    chunked: boolean;
    dirty: number;                  // 2: changed, 1: only a neighbour did (its edge), 0: drawn as it is
    dug: Float32Array;              // metres shovelled out of it
    humps: Float32Array;            // its own bumps (worked out once: see depth; 0 = not yet)
    lumps: Float32Array;
    base: Float32Array | null;      // the mountain's height here, its slopes and colours (W x W)
    slopes: Float32Array | null;
    colors: Uint8Array | null;
    entity: pc.Entity | null;
    mesh: pc.Mesh | null;
}

// A chunk lying on the debris, for standing on: its middle, its
// footprint's radii (turned by c, s) and its top above the snow
// (and where it is in its mesh, so it can be smashed)
export interface Block { x: number; z: number; rx: number; rz: number; c: number; s: number; top: number; from: number; to: number; pile: Pile | null }
interface Pile { mesh: pc.Mesh; positions: Float32Array }

// One point of the fracture line: where, which way the untouched snow is, how high the step
export interface CrownPoint { x: number; z: number; ox: number; oz: number; wall: number }

export class AvalancheDebris {
    private readonly tiles = new Map<number, Tile>();
    private readonly root = new pc.Entity('Avalanche debris');
    private readonly minX: number;
    private readonly minZ: number;
    private readonly ground: ResortGround;
    private readonly material: pc.Material;
    private crown: CrownPoint[] = [];
    private crownBox = { minX: 0, maxX: -1, minZ: 0, maxZ: -1 };
    private crownEntity: pc.Entity | null = null;
    private readonly blocks = new Map<number, Block[]>();       // in 4 m cells
    private box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };

    constructor(ground: ResortGround, material: pc.Material) {
        this.ground = ground;
        this.material = material;
        this.minX = ground.resort.terrain.minX;
        this.minZ = ground.resort.terrain.minZ;
        app.root.addChild(this.root);
    }

    // ---------- THE SNOW IT LEAVES ----------

    // The slab slid over this spot (r: metres either side)
    scour(x: number, z: number, r: number) {
        this.around(x, z, r + 2, (tile, k, px, pz, d) => {
            // (a ragged edge)
            const edge = r - 2.5 + 3 * noise(px / 5, pz / 5);
            const amount = smooth((edge + 1.5 - d) / 3);
            if (amount > tile.bed[k]) { tile.bed[k] = amount; tile.dirty = 2; }
        });
    }

    // Snow stops here (metres deep in the middle, spread about r wide)
    pile(x: number, z: number, amount: number, r: number) {
        this.around(x, z, r * 2.6, (tile, k, _px, _pz, d) => {
            tile.goal[k] += amount * Math.exp(-d * d / (2 * r * r));
            tile.settling = true;
        });
    }

    private around(x: number, z: number, r: number, each: (tile: Tile, k: number, px: number, pz: number, d: number) => void) {
        const i0 = Math.ceil((x - r - this.minX) / S), i1 = Math.floor((x + r - this.minX) / S);
        const j0 = Math.ceil((z - r - this.minZ) / S), j1 = Math.floor((z + r - this.minZ) / S);
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                const px = this.minX + i * S, pz = this.minZ + j * S, d = Math.hypot(px - x, pz - z);
                if (d > r) continue;
                const tile = this.tileAt(i, j);
                each(tile, (j - tile.j0) * N + i - tile.i0, px, pz, d);
            }
        }
        const b = this.box;
        b.minX = Math.min(b.minX, x - r); b.maxX = Math.max(b.maxX, x + r);
        b.minZ = Math.min(b.minZ, z - r); b.maxZ = Math.max(b.maxZ, z + r);
    }

    private tileAt(i: number, j: number): Tile {
        const ti = Math.floor(i / N), tj = Math.floor(j / N), key = ti * 65536 + tj;
        let tile = this.tiles.get(key);
        if (!tile) {
            tile = {
                i0: ti * N, j0: tj * N, bed: new Float32Array(N * N), goal: new Float32Array(N * N), now: new Float32Array(N * N), dug: new Float32Array(N * N),
                settling: false, still: 0, chunked: false, dirty: 0, humps: new Float32Array(N * N), lumps: new Float32Array(N * N), base: null, slopes: null, colors: null, entity: null, mesh: null
            };
            this.tiles.set(key, tile);
        }
        return tile;
    }

    // Every frame while anything still moves (`all`: finish it now)
    update(dt: number, all = false) {
        const k = all ? 1 : 1 - Math.exp(-SETTLE * dt);
        for (const tile of this.tiles.values()) {
            if (!tile.settling) { tile.still += dt; continue; }
            tile.still = 0;
            let left = 0;
            for (let n = 0; n < N * N; n++) {
                const d = tile.goal[n] - tile.now[n];
                if (d <= 0) continue;
                tile.now[n] += d * k;
                left = Math.max(left, d * (1 - k));
            }
            if (left < 0.01) { tile.now.set(tile.goal); tile.settling = false; }
            tile.dirty = 2;
        }
        // (a tile's edge points belong to its neighbours: they're drawn anew together)
        const start = performance.now();
        for (const [key, tile] of [...this.tiles]) {
            if (!tile.dirty) continue;
            if (!all && performance.now() - start > BUDGET) break;
            const changed = tile.dirty === 2;
            tile.dirty = 0;
            this.draw(tile);
            // (to the back of the queue: they take turns)
            this.tiles.delete(key);
            this.tiles.set(key, tile);
            if (!changed) continue;
            for (const near of [key - 1, key - 65536, key - 65537]) {
                const other = this.tiles.get(near);
                if (other && !other.dirty) other.dirty = 1;
            }
        }
    }

    // Is it all still? (Then every tile is drawn once more, so the light
    // runs on evenly from each to the next)
    private finishing = false;
    get settled(): boolean {
        for (const tile of this.tiles.values()) if (tile.dirty || tile.settling || !tile.chunked) return false;
        if (this.finishing) return true;
        this.finishing = true;
        for (const tile of this.tiles.values()) tile.dirty = 1;
        return false;
    }

    private amounts(i: number, j: number): { bed: number; deep: number } {
        const ti = Math.floor(i / N), tj = Math.floor(j / N);
        const tile = this.tiles.get(ti * 65536 + tj);
        if (!tile) return NOTHING;
        const k = (j - tile.j0) * N + i - tile.i0;
        found.bed = tile.bed[k];
        found.deep = tile.now[k];
        return found;
    }

    // How deep the snow lies on a point (metres). Humps and hollows a few
    // metres across, and an edge that comes and goes
    private depth(i: number, j: number): number {
        const tile = this.tiles.get(Math.floor(i / N) * 65536 + Math.floor(j / N));
        if (!tile) return 0;
        const k = (j - tile.j0) * N + i - tile.i0, deep = tile.now[k];
        if (deep < 0.02) return 0;
        if (tile.humps[k] === 0) {
            const x = this.minX + i * S, z = this.minZ + j * S;
            tile.humps[k] = 1e-6 + noise(x / 11, z / 11) * 0.5 + noise(x / 4.7 + 31, z / 4.7) * 0.5;
            tile.lumps[k] = 0.35 * (noise(x / 2.6, z / 2.6 + 17) - 0.5);
        }
        const full = DEEPEST * (1 - Math.exp(-deep / DEEPEST)), humps = tile.humps[k];
        const t = full * (0.4 + 1.15 * humps) - 0.3 * (1 - humps);
        if (t <= 0) return 0;
        return Math.max(0, t + tile.lumps[k] * Math.min(1, t) - tile.dug[k]);
    }

    // ---------- DIGGING ----------
    // A pit dug down to somebody (resort/avalancheRescue.ts): the pile
    // itself gets lower there, and round it lies what was shovelled out,
    // a lumpy rim, lowest where you stand and heaped up where you throw it

    private pit: pc.Entity | null = null;
    private pitMesh: pc.Mesh | null = null;
    private readonly pitLumps = Array.from({ length: 5 }, () => Math.random() * 6.3);

    // `share` 0..1 how far down; `yaw`: which way you stand (radians, from its middle)
    dig(x: number, z: number, share: number, depth: number, yaw: number) {
        const down = Math.min(depth, 1.1) * share;
        this.around(x, z, 2.6, (tile, k, _px, _pz, d) => {
            const dug = down * Math.exp(-d * d / (2 * 0.95 * 0.95));
            if (dug <= tile.dug[k]) return;
            tile.dug[k] = dug;
            tile.dirty = 2;
        });
        this.smash(this.touching(x, z, 1.3));
        for (let n = 0; n < 4; n++) this.update(0);         // (drawn at once)
        const RINGS = 16, SIDES = 40, inner = 0.42 + 0.42 * share, rim = 0.1 + 0.27 * share, reach = inner + 1.2;
        const wave = this.pitLumps;
        const height = (r: number, a: number) => {
            const off = Math.abs(((a - yaw) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
            // (you throw it to your left: seen from the pit's middle, on your right of `yaw`)
            const thrown = Math.exp(-Math.pow((((a - yaw + 1.5) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI) / 0.75, 2));
            const top = rim * (0.12 + 0.88 * smooth((off - 0.45) / 0.8)) * (1 + 0.55 * thrown);
            const rough = 1 + 0.12 * Math.sin(5 * a + wave[0]) + 0.09 * Math.sin(9 * a + wave[1] + r * 5) + 0.13 * Math.sin(r * 11 + wave[2] + 3 * a);
            const ragged = inner * (1 + 0.07 * Math.sin(4 * a + wave[3]) + 0.05 * Math.sin(7 * a + wave[4]));
            if (r < ragged) return -0.03 + (top * rough + 0.05) * Math.pow(smooth((r - ragged * 0.62) / (ragged * 0.38)), 1.4);
            return top * rough * (1 - smooth((r - ragged - 0.14) / (reach - ragged - 0.14)));
        };
        const count = (RINGS + 1) * (SIDES + 1);
        const positions = new Float32Array(count * 3), uv0 = new Float32Array(count * 2), uv1 = new Float32Array(count * 2);
        const tangents = new Float32Array(count * 4), colors = new Uint8Array(count * 4), indices: number[] = [];
        for (let r = 0; r <= RINGS; r++) for (let c = 0; c <= SIDES; c++) {
            const k = r * (SIDES + 1) + c, a = (c % SIDES) / SIDES * Math.PI * 2;
            const out = reach * r / RINGS, px = x + Math.sin(a) * out, pz = z + Math.cos(a) * out;
            const up = height(out, a);
            positions.set([px, this.ground.drawnHeight(px, pz) + this.sheet(px, pz) + up + (out < inner ? 0.035 : 0.03 - 0.1 * (1 - smooth(up / 0.08))), pz], k * 3);
            uv0.set([px / 8, pz / 8], k * 2);
            uv1.set([0.75, 1], k * 2);
            colors.set([255, 255, 255, 0], k * 4);
            if (r < RINGS && c < SIDES) indices.push(k, k + SIDES + 1, k + 1, k + 1, k + SIDES + 1, k + SIDES + 2);
        }
        const normals = new Float32Array(pc.calculateNormals(Array.from(positions), indices));
        // (the seam where it closes)
        for (let r = 0; r <= RINGS; r++) {
            const p = r * (SIDES + 1) * 3, q = p + SIDES * 3;
            for (let n = 0; n < 3; n++) normals[p + n] = normals[q + n] = (normals[p + n] + normals[q + n]) / 2;
        }
        for (let k = 0; k < count; k++) setTangent(tangents, normals, k);
        if (!this.pitMesh) this.pitMesh = new pc.Mesh(app.graphicsDevice);
        fill(this.pitMesh, positions, normals, tangents, uv0, uv1, colors, indices);
        if (this.pit) return;
        this.pit = new pc.Entity('Rescue pit');
        this.pit.addComponent('render', { meshInstances: [new pc.MeshInstance(this.pitMesh, this.material)], castShadows: true, receiveShadows: true });
        this.root.addChild(this.pit);
    }

    // The mountain under a tile: the heights the terrain is drawn with (a
    // point every 2.5 m; between them, halfway along its triangles' sides)
    private survey(tile: Tile) {
        const g = this.ground, half = N / 2 + 3;
        const x0 = this.minX + tile.i0 * S, z0 = this.minZ + tile.j0 * S;
        const h = new Float32Array(half * half);
        for (let b = 0; b < half; b++) for (let a = 0; a < half; a++) h[b * half + a] = g.snowHeight(x0 + (a - 1) * DRAWN_SPACING, z0 + (b - 1) * DRAWN_SPACING, 0.4);
        // (near a piste: groomed snow has another look)
        let groomed = false;
        for (let b = 0; b <= 6 && !groomed; b++) for (let a = 0; a <= 6 && !groomed; a++) groomed = !!g.pisteHit(x0 + a * N * S / 6, z0 + b * N * S / 6);
        const base = tile.base = new Float32Array(W * W), slopes = tile.slopes = new Float32Array(W * W * 2);
        const colors = tile.colors = new Uint8Array(W * W * 4);
        const at = (a: number, b: number) => {
            const k = (b + 1) * half + a + 1;
            return [h[k], (h[k + 1] - h[k - 1]) / (2 * DRAWN_SPACING), (h[k + half] - h[k - half]) / (2 * DRAWN_SPACING)];
        };
        for (let j = 0; j < W; j++) {
            for (let i = 0; i < W; i++) {
                const a = i >> 1, b = j >> 1, oddI = i & 1, oddJ = j & 1, k = j * W + i;
                const p = oddI && oddJ ? at(a + 1, b) : at(a, b);
                const q = oddI && oddJ ? at(a, b + 1) : at(a + oddI, b + oddJ);
                base[k] = (p[0] + q[0]) / 2;
                slopes[k * 2] = (p[1] + q[1]) / 2;
                slopes[k * 2 + 1] = (p[2] + q[2]) / 2;
                const x = x0 + i * S, z = z0 + j * S;
                const hit = groomed ? g.pisteHit(x, z) : null;
                colors[k * 4 + 1] = Math.round(255 * (1 - g.faceSnow(x, z)));
                colors[k * 4 + 2] = Math.round(255 * (1 - g.lakeIce(x, z)));
                colors[k * 4 + 3] = hit?.shape.groomed ? Math.round(255 * hit.coverage) : 0;
            }
        }
    }

    private draw(tile: Tile) {
        if (!tile.base) this.survey(tile);
        const base = tile.base!, slopes = tile.slopes!;
        // (a ring of points round it, for the slopes at its edges)
        const R = W + 2, deep = new Float32Array(R * R);
        for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) deep[j * R + i] = this.depth(tile.i0 + i - 1, tile.j0 + j - 1);
        const positions = new Float32Array(W * W * 3), normals = new Float32Array(W * W * 3), tangents = new Float32Array(W * W * 4);
        const uv0 = new Float32Array(W * W * 2), uv1 = new Float32Array(W * W * 2), colors = new Uint8Array(tile.colors!);
        const covered = new Uint8Array(W * W);
        for (let j = 0; j < W; j++) {
            for (let i = 0; i < W; i++) {
                const k = j * W + i, d = (j + 1) * R + i + 1;
                const x = this.minX + (tile.i0 + i) * S, z = this.minZ + (tile.j0 + j) * S;
                const { bed } = this.amounts(tile.i0 + i, tile.j0 + j);
                const thick = deep[d];
                positions[k * 3] = x; positions[k * 3 + 1] = base[k] + thick + 0.025 * bed; positions[k * 3 + 2] = z;
                setNormal(normals, tangents, k, slopes[k * 2] + (deep[d + 1] - deep[d - 1]) / (2 * S), slopes[k * 2 + 1] + (deep[d + R] - deep[d - R]) / (2 * S));
                uv0[k * 2] = x / 8; uv0[k * 2 + 1] = z / 8;
                // (how broken up it is, how deep it covers the rock: see createDebrisMaterial)
                uv1[k * 2] = smooth(thick / 0.45);
                uv1[k * 2 + 1] = smooth((thick - 0.1) / 0.5);
                colors[k * 4] = Math.round(255 * (1 - bed));
                colors[k * 4 + 3] = Math.round(colors[k * 4 + 3] * (1 - Math.max(bed, uv1[k * 2])));
                covered[k] = bed > 0.004 || thick > 0 ? 1 : 0;
            }
        }
        const indices: number[] = [];
        for (let j = 0; j < N; j++) {
            for (let i = 0; i < N; i++) {
                const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
                if (covered[a] || covered[b] || covered[c]) indices.push(a, c, b);
                if (covered[b] || covered[c] || covered[d]) indices.push(b, c, d);
            }
        }
        if (!indices.length) return;
        if (!tile.mesh) tile.mesh = new pc.Mesh(app.graphicsDevice);
        fill(tile.mesh, positions, normals, tangents, uv0, uv1, colors, indices);
        if (!tile.entity) {
            tile.entity = new pc.Entity('Debris');
            tile.entity.addComponent('render', { meshInstances: [new pc.MeshInstance(tile.mesh, this.material)], castShadows: true, receiveShadows: true });
            this.root.addChild(tile.entity);
        }
    }

    // ---------- THE CROWN ----------
    // A line of points along the fracture: a low, soft step in the snow
    // (the wind and the slide itself have rounded it off), and behind it
    // the untouched snow, running back to the mountain's own

    setCrown(line: CrownPoint[]) {
        this.crown = line;
        const b = this.crownBox = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        for (const p of line) {
            b.minX = Math.min(b.minX, p.x - LIP); b.maxX = Math.max(b.maxX, p.x + LIP);
            b.minZ = Math.min(b.minZ, p.z - LIP); b.maxZ = Math.max(b.maxZ, p.z + LIP);
        }
        this.crownEntity?.render!.meshInstances.forEach(m => m.mesh?.destroy());
        this.crownEntity?.destroy();
        this.crownEntity = null;
        if (line.length < 2) return;
        const g = this.ground, e = 1.2;
        const height = (x: number, z: number) => g.drawnHeight(x, z);
        // (metres behind the line: from the foot of the step, up it, and back)
        const across = [-STEP, -STEP * 0.8, -STEP * 0.6, -STEP * 0.4, -STEP * 0.2, 0, 0.5, 1.5, 3, 5, LIP];
        const rows = across.length;
        const count = line.length * rows;
        const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), tangents = new Float32Array(count * 4);
        const uv0 = new Float32Array(count * 2), uv1 = new Float32Array(count * 2), colors = new Uint8Array(count * 4).fill(255);
        const indices: number[] = [];
        line.forEach((p, n) => {
            for (let r = 0; r < rows; r++) {
                const k = n * rows + r, d = across[r];
                const x = p.x + p.ox * d, z = p.z + p.oz * d;
                const up = lipHeight(p.wall, d);
                // (where it runs out it dips under the ground, so no edge shows)
                positions.set([x, height(x, z) + up - 0.05 * (1 - smooth(up / 0.07)), z], k * 3);
                const rise = (lipHeight(p.wall, d + 0.12) - lipHeight(p.wall, d - 0.12)) / 0.24;
                setNormal(normals, tangents, k, (height(x + e, z) - height(x - e, z)) / (2 * e) + rise * p.ox, (height(x, z + e) - height(x, z - e)) / (2 * e) + rise * p.oz);
                uv0.set([x / 8, z / 8], k * 2);
                uv1.set([0, 1], k * 2);
                colors[k * 4] = 255;
                colors[k * 4 + 3] = 0;
            }
        });
        const a = new pc.Vec3(), b1 = new pc.Vec3(), c = new pc.Vec3();
        const triangle = (i: number, j: number, k: number) => {
            // (wound to face the way its normal does)
            const at = (v: pc.Vec3, n: number) => v.set(positions[n * 3], positions[n * 3 + 1], positions[n * 3 + 2]);
            at(a, i); at(b1, j); at(c, k);
            b1.sub(a); c.sub(a); a.cross(b1, c);
            const facing = a.x * normals[i * 3] + a.y * normals[i * 3 + 1] + a.z * normals[i * 3 + 2];
            if (facing >= 0) indices.push(i, j, k); else indices.push(i, k, j);
        };
        for (let n = 0; n < line.length - 1; n++) {
            for (let r = 0; r < rows - 1; r++) {
                const p = n * rows + r, q = p + rows;
                triangle(p, q, p + 1);
                triangle(p + 1, q, q + 1);
            }
        }
        const mesh = new pc.Mesh(app.graphicsDevice);
        fill(mesh, positions, normals, tangents, uv0, uv1, colors, indices);
        this.crownEntity = new pc.Entity('Avalanche crown');
        this.crownEntity.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, this.material)], castShadows: true, receiveShadows: true });
        this.root.addChild(this.crownEntity);
    }

    // (how high the untouched snow above the crown stands over the drawn mountain)
    lip(x: number, z: number): number {
        const b = this.crownBox;
        if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return 0;
        let best = Infinity, height = 0;
        const line = this.crown;
        for (let n = 0; n < line.length - 1; n++) {
            const p = line[n], q = line[n + 1], sx = q.x - p.x, sz = q.z - p.z;
            const t = Math.max(0, Math.min(1, ((x - p.x) * sx + (z - p.z) * sz) / (sx * sx + sz * sz || 1)));
            const dx = x - p.x - sx * t, dz = z - p.z - sz * t, d = Math.hypot(dx, dz);
            if (d >= best) continue;
            best = d;
            height = lipHeight(p.wall + (q.wall - p.wall) * t, dx * (p.ox + q.ox) + dz * (p.oz + q.oz) >= 0 ? d : -d);
        }
        return best < LIP ? height : 0;
    }

    // ---------- THE CHUNKS ----------
    // Pieces of the broken slab, lying about where the pile is deep and
    // along its edges: mostly small, now and then a big one

    // (one tile at a time, as soon as the snow on it lies still; none
    // right where you are: `clear`)
    addChunks(clear: { x: number; z: number }) {
        for (const tile of this.tiles.values()) {
            if (tile.chunked || tile.settling || tile.dirty || tile.still < REST) continue;
            tile.chunked = true;
            this.chunksOn(tile, clear);
            return;
        }
    }

    private chunksOn(tile: Tile, clear: { x: number; z: number }) {
        const spots: { i: number; j: number }[] = [];
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
            if (tile.now[j * N + i] > 0.3 && this.depth(tile.i0 + i, tile.j0 + j) > 0.12) spots.push({ i: tile.i0 + i, j: tile.j0 + j });
        }
        if (!spots.length) return;
        const count = Math.min(CHUNKS, Math.round(spots.length * 0.22));
        const made: Block[] = [];
        const out: Chunky = { positions: [], colors: [], indices: [], uv1: [] };
        for (let n = 0; n < count; n++) {
            const spot = spots[Math.floor(Math.random() * spots.length)];
            const x = this.minX + (spot.i + Math.random()) * S, z = this.minZ + (spot.j + Math.random()) * S;
            const deep = this.sheet(x, z);
            if (deep < 0.05 || Math.hypot(x - clear.x, z - clear.z) < 4) continue;
            const size = (0.09 + Math.pow(Math.random(), 5) * 0.95) * (0.7 + 0.4 * Math.min(1, deep));
            const block = addChunk(out, x, this.ground.drawnHeight(x, z) + deep, z, size, Math.random() * Math.PI);
            made.push(block);
            const key = cellKey(Math.floor(x / 4), Math.floor(z / 4));
            const list = this.blocks.get(key);
            if (list) list.push(block); else this.blocks.set(key, [block]);
        }
        const total = out.positions.length / 3;
        if (!total) return;
        const positions = new Float32Array(out.positions), normals = new Float32Array(pc.calculateNormals(out.positions, out.indices));
        const tangents = new Float32Array(total * 4), uv0 = new Float32Array(total * 2);
        for (let k = 0; k < total; k++) {
            setTangent(tangents, normals, k);
            uv0[k * 2] = positions[k * 3] / 8; uv0[k * 2 + 1] = positions[k * 3 + 2] / 8;
        }
        const mesh = new pc.Mesh(app.graphicsDevice);
        fill(mesh, positions, normals, tangents, uv0, new Float32Array(out.uv1), new Uint8Array(out.colors), out.indices);
        const pile: Pile = { mesh, positions };
        for (const block of made) block.pile = pile;
        const entity = new pc.Entity('Avalanche chunks');
        // (they throw no shadow: on such small lumps the sun's shadow map
        // is too coarse, it left dark criss-cross lines on them)
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, this.material)], castShadows: false, receiveShadows: true });
        (tile.entity ?? this.root).addChild(entity);
    }

    // ---------- STANDING ON IT ----------

    // The deposit's depth between its points, as it is drawn
    private sheet(x: number, z: number): number {
        const fx = (x - this.minX) / S, fz = (z - this.minZ) / S;
        const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
        const b = this.depth(i + 1, j), c = this.depth(i, j + 1);
        if (u + v <= 1) {
            const a = this.depth(i, j);
            return a + (b - a) * u + (c - a) * v;
        }
        const d = this.depth(i + 1, j + 1);
        return d + (c - d) * (1 - u) + (b - d) * (1 - v);
    }

    // How deep the snow lies here (0 off it), with the chunks and the lip
    // above the crown: you stand on top of them
    thickness(x: number, z: number): number {
        const lip = this.lip(x, z);
        const b = this.box;
        if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return lip;
        return Math.max(lip, this.sheet(x, z) + this.blockHeight(x, z));
    }

    // The same for a pair of skis pointing along (fx, fz): stiff boards lie
    // on the tops of the lumps under them, they don't sink in between
    underSkis(x: number, z: number, fx: number, fz: number): number {
        const here = this.thickness(x, z), pile = this.pileAt(x, z);
        if (pile < 0.05) return here;
        let top = pile;
        for (const d of [-0.75, -0.4, 0.4, 0.75]) top = Math.max(top, this.pileAt(x + fx * d, z + fz * d));
        return here + Math.min(0.3, top - pile) + 0.04 * Math.min(1, pile / 0.3);
    }

    // (a chunk's rounded top, so you ski up and over it rather than into it)
    private blockHeight(x: number, z: number): number {
        if (!this.blocks.size) return 0;
        const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
        let best = 0;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
            const list = this.blocks.get(cellKey(cx + i, cz + j));
            if (!list) continue;
            for (const b of list) {
                if (b.top < 0.12) continue;
                const dx = x - b.x, dz = z - b.z;
                const u = (dx * b.c + dz * b.s) / b.rx, v = (-dx * b.s + dz * b.c) / b.rz;
                const r2 = u * u + v * v;
                if (r2 < 1) best = Math.max(best, b.top * Math.sqrt(1 - r2));
            }
        }
        return best;
    }

    // How deep the deposit is here, without the chunks and the lip
    pileAt(x: number, z: number): number {
        const b = this.box;
        return x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ ? 0 : this.sheet(x, z);
    }

    // The chunks within r of a point
    touching(x: number, z: number, r: number): Block[] {
        const found: Block[] = [];
        if (!this.blocks.size) return found;
        const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
            for (const b of this.blocks.get(cellKey(cx + i, cz + j)) ?? []) {
                if (Math.hypot(x - b.x, z - b.z) < r + Math.max(b.rx, b.rz)) found.push(b);
            }
        }
        return found;
    }

    // Knocked to bits: it's gone
    smash(gone: Block[]) {
        const piles = new Set<Pile>();
        for (const b of gone) {
            const key = cellKey(Math.floor(b.x / 4), Math.floor(b.z / 4)), list = this.blocks.get(key);
            if (list) this.blocks.set(key, list.filter(o => o !== b));
            if (!b.pile) continue;
            // (all its points in one place, under the snow)
            const p = b.pile.positions;
            for (let k = b.from; k < b.to; k++) { p[k * 3] = b.x; p[k * 3 + 1] = p[b.from * 3 + 1]; p[k * 3 + 2] = b.z; }
            piles.add(b.pile);
        }
        for (const pile of piles) {
            pile.mesh.setPositions(pile.positions);
            pile.mesh.update(pc.PRIMITIVE_TRIANGLES, false);
        }
    }

    // Seen from far away the mountain is drawn with fewer points: the
    // debris there is held a little higher, so it isn't inside it. (Each
    // tile by its own distance: near you it lies exactly where you stand)
    lift(camera: pc.Vec3) {
        const raise = (e: pc.Entity, x: number, z: number) => {
            const y = Math.max(0, Math.min(1.5, (Math.hypot(camera.x - x, camera.z - z) - 400) / 700));
            const was = e.getLocalPosition().y;
            if (Math.abs(was - y) > 0.02 || (y === 0 && was > 0)) e.setLocalPosition(0, y, 0);
        };
        for (const t of this.tiles.values()) if (t.entity) raise(t.entity, this.minX + (t.i0 + N / 2) * S, this.minZ + (t.j0 + N / 2) * S);
        const c = this.crownBox;
        if (this.crownEntity) raise(this.crownEntity, (c.minX + c.maxX) / 2, (c.minZ + c.maxZ) / 2);
    }

    destroy() {
        for (const e of this.root.findComponents('render') as pc.RenderComponent[]) e.meshInstances.forEach(m => m.mesh?.destroy());
        this.root.destroy();
        this.tiles.clear();
        this.blocks.clear();
    }
}

const NOTHING = { bed: 0, deep: 0 };
const found = { bed: 0, deep: 0 };

function smooth(t: number): number {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
}

function lipHeight(wall: number, d: number): number {
    return d < 0 ? wall * smooth(1 + d / STEP) : wall * (1 - smooth(d / LIP));
}

function cellKey(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
}

function setNormal(normals: Float32Array, tangents: Float32Array, k: number, slopeX: number, slopeZ: number) {
    const l = Math.hypot(slopeX, 1, slopeZ);
    normals[k * 3] = -slopeX / l; normals[k * 3 + 1] = 1 / l; normals[k * 3 + 2] = -slopeZ / l;
    setTangent(tangents, normals, k);
}

// (along the snow texture's u, world x, as the terrain's: resortTerrain.ts)
function setTangent(tangents: Float32Array, normals: Float32Array, k: number) {
    const nx = normals[k * 3], ny = normals[k * 3 + 1], nz = normals[k * 3 + 2];
    let tx = 1 - nx * nx, ty = -ny * nx, tz = -nz * nx;
    const l = Math.hypot(tx, ty, tz);
    if (l < 0.01) { tx = 0; ty = 0; tz = 1; } else { tx /= l; ty /= l; tz /= l; }
    tangents[k * 4] = tx; tangents[k * 4 + 1] = ty; tangents[k * 4 + 2] = tz;
    tangents[k * 4 + 3] = nx * ty - ny * tx >= 0 ? 1 : -1;
}

function fill(mesh: pc.Mesh, positions: Float32Array, normals: Float32Array, tangents: Float32Array, uv0: Float32Array, uv1: Float32Array, colors: Uint8Array, indices: number[]) {
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setVertexStream(pc.SEMANTIC_TANGENT, tangents, 4);
    mesh.setUvs(0, uv0);
    mesh.setUvs(1, uv1);
    mesh.setColors32(colors);
    mesh.setIndices(indices);
    mesh.update();
}

interface Chunky { positions: number[]; colors: number[]; indices: number[]; uv1: number[] }

// One chunk of hard snow: a block of the slab, its corners broken off as
// it tumbled, lying tilted and half sunk in the pile (y: its surface)
function addChunk(out: Chunky, x: number, y: number, z: number, size: number, turn: number): Block {
    const first = out.positions.length / 3;
    const big = size > 0.35, RINGS = big ? 8 : 5, SIDES = big ? 12 : 8;
    const sx = size * (0.75 + Math.random() * 0.6), sy = size * (0.45 + Math.random() * 0.4), sz = size * (0.6 + Math.random() * 0.5);
    const c = Math.cos(turn), s = Math.sin(turn);
    const tilt = (Math.random() - 0.5) * 1.3, tc = Math.cos(tilt), ts = Math.sin(tilt);
    const seed = [Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3];
    const middle = y - sy * 0.12;
    // (much squarer than a ball)
    const square = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 0.6);
    for (let r = 0; r <= RINGS; r++) {
        const lat = (r / RINGS - 0.5) * Math.PI, cl = Math.cos(lat), sl = Math.sin(lat);
        for (let k = 0; k < SIDES; k++) {
            const lon = k / SIDES * Math.PI * 2, co = Math.cos(lon), so = Math.sin(lon);
            const bump = 1 + 0.16 * Math.sin(2 * lon + seed[0]) * cl + 0.12 * Math.sin(3 * lat + seed[1]) + 0.08 * Math.sin(5 * lon + seed[2]) * cl;
            const px = square(cl) * square(co) * sx * bump, py = square(sl) * sy * bump, pz = square(cl) * square(so) * sz * bump;
            const ty = py * tc - pz * ts, tz = py * ts + pz * tc;
            out.positions.push(x + px * c - tz * s, middle + ty, z + px * s + tz * c);
            out.colors.push(255, 255, 255, 0);
            out.uv1.push(0.3, 1);
        }
    }
    for (let r = 0; r < RINGS; r++) for (let k = 0; k < SIDES; k++) {
        const a = first + r * SIDES + k, b = first + r * SIDES + (k + 1) % SIDES;
        out.indices.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
    }
    return { x, z, rx: sx * 0.85, rz: sz * 0.85, c, s, top: sy * 0.85, from: first, to: out.positions.length / 3, pile: null };
}

// Smooth noise 0..1
export function noise(x: number, z: number): number {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const h = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
    const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
    const a = h(ix, iz), b = h(ix + 1, iz), c = h(ix, iz + 1), d = h(ix + 1, iz + 1);
    return (a + (b - a) * sx) * (1 - sz) + (c + (d - c) * sx) * sz;
}
