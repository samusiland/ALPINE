import type { Point } from './types.ts';
import { SimplexNoise } from '../world/noise';

// --------------------------------------------------
// MOGULS
// Some runs are never groomed and so much skied that the skiers' turns
// pile the snow into bumps: moguls, in staggered rows down the fall line,
// a skier's turn apart (4-6 m), knee to hip high. Zermatt's famous one is
// the Triftji (33), down from Stockhorn. The bumps are part of the snow
// itself (resortGround.ts snowHeight): you ski them, the terrain draws
// them (finer squares there: resortTerrain.ts), the snow looks skied-off
// and packed (terrainMaterial.ts), your legs soak them up (skier.ts) and
// hitting one hard costs speed or throws you off (player.ts).
// --------------------------------------------------

export const MOGUL_RUNS = ['Triftji'];   // the real mogul runs (by their name on the map)

const ROW = 4.6;                 // metres between rows of bumps, down the hill
const SPACING = 5.4;             // metres between bumps in a row (each row shifted half of it)
const HEIGHT = 1.1;              // metres from the bottom of a trough to a crest (the biggest)
const EDGE = 4;                  // metres inside the edge where they start
const ENDS = 40;                 // metres at each end over which they build up
const STEP = 4;                  // metres between the points of the smoothed centre line
const CELL = 32;                 // metres: the lookup grid

const noise = new SimplexNoise(3333);
const smooth = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

export class MogulField {
    readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number;
    private readonly xs: number[] = [];
    private readonly zs: number[] = [];
    private readonly along: number[] = [];
    private readonly length: number;
    private readonly half: number;
    private readonly downhill: boolean;     // true: the line is drawn top to bottom
    private readonly cells = new Map<number, number[]>();
    // (what the last height() found: the 0..1 amount of moguls there, and
    // how much it's part of the run at all: packed, skied snow, even
    // where it's smoothed out for a jump)
    lastAmount = 0;
    lastRun = 0;

    constructor(points: Point[], half: number, heightAt: (x: number, z: number) => number) {
        this.half = half;
        // the centre line, its corners rounded (three rounds of cutting
        // them off), then a point every STEP metres
        let line = points.map(p => [p[0], p[1]] as Point);
        for (let round = 0; round < 3; round++) {
            const next: Point[] = [line[0]];
            for (let i = 0; i < line.length - 1; i++) {
                const [ax, az] = line[i], [bx, bz] = line[i + 1];
                next.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
            }
            next.push(line[line.length - 1]);
            line = next;
        }
        let total = 0;
        const lengths = [0];
        for (let i = 1; i < line.length; i++) lengths.push(total += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
        for (let d = 0, k = 0; d <= total; d += STEP) {
            while (k < line.length - 2 && lengths[k + 1] < d) k++;
            const t = (d - lengths[k]) / Math.max(1e-6, lengths[k + 1] - lengths[k]);
            this.xs.push(line[k][0] + (line[k + 1][0] - line[k][0]) * t);
            this.zs.push(line[k][1] + (line[k + 1][1] - line[k][1]) * t);
            this.along.push(d);
        }
        this.length = this.along[this.along.length - 1];
        const n = this.xs.length;
        this.downhill = heightAt(this.xs[0], this.zs[0]) > heightAt(this.xs[n - 1], this.zs[n - 1]);

        // which pieces of the line are near each grid cell
        const reach = half + 3;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let i = 0; i < n - 1; i++) {
            const x0 = Math.min(this.xs[i], this.xs[i + 1]) - reach, x1 = Math.max(this.xs[i], this.xs[i + 1]) + reach;
            const z0 = Math.min(this.zs[i], this.zs[i + 1]) - reach, z1 = Math.max(this.zs[i], this.zs[i + 1]) + reach;
            minX = Math.min(minX, x0); maxX = Math.max(maxX, x1); minZ = Math.min(minZ, z0); maxZ = Math.max(maxZ, z1);
            for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
                for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
                    const key = cx * 100003 + cz;
                    const list = this.cells.get(key);
                    if (list) list.push(i); else this.cells.set(key, [i]);
                }
            }
        }
        this.minX = minX; this.maxX = maxX; this.minZ = minZ; this.maxZ = maxZ;
    }

    // Where a point is on the run: metres down it from the top, and
    // metres across (+ to your right looking down); null off the run
    locate(x: number, z: number): { down: number; across: number } | null {
        if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return null;
        const list = this.cells.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL));
        if (!list) return null;
        // the nearest piece of the centre line: how far along, how far across
        let best = Infinity, along = 0, across = 0;
        for (const i of list) {
            const ax = this.xs[i], az = this.zs[i];
            const dx = this.xs[i + 1] - ax, dz = this.zs[i + 1] - az;
            const l2 = dx * dx + dz * dz;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
            const ex = x - ax - dx * t, ez = z - az - dz * t;
            const d2 = ex * ex + ez * ez;
            if (d2 < best) {
                best = d2;
                const l = Math.sqrt(l2);
                along = this.along[i] + t * l;
                across = ((x - ax) * -dz + (z - az) * dx) / l;
            }
        }
        return this.downhill ? { down: along, across } : { down: this.length - along, across: -across };
    }

    // The centre line `down` metres down the run, and the way down there
    pointDown(down: number): { x: number; z: number; dirX: number; dirZ: number } {
        const along = Math.max(0, Math.min(this.length, this.downhill ? down : this.length - down));
        const n = this.xs.length;
        const i = Math.min(n - 2, Math.floor(along / STEP));
        const t = Math.min(1, (along - this.along[i]) / STEP);
        const dx = this.xs[i + 1] - this.xs[i], dz = this.zs[i + 1] - this.zs[i], l = Math.hypot(dx, dz) || 1;
        const sign = this.downhill ? 1 : -1;
        return { x: this.xs[i] + dx * t, z: this.zs[i] + dz * t, dirX: dx / l * sign, dirZ: dz / l * sign };
    }

    get runLength(): number { return this.length; }
    get halfWidth(): number { return this.half; }

    // The steepest `length` metres of the run (where it starts, metres
    // down), keeping clear of the ends where the moguls build up
    steepest(length: number, heightAt: (x: number, z: number) => number): number {
        let best = ENDS, bestDrop = -Infinity;
        for (let start = ENDS; start + length <= this.length - ENDS; start += 10) {
            const a = this.pointDown(start), b = this.pointDown(start + length);
            const drop = heightAt(a.x, a.z) - heightAt(b.x, b.z);
            if (drop > bestDrop) { bestDrop = drop; best = start; }
        }
        return best;
    }

    // Smooth snow (no moguls) between `from` and `to` metres down the run,
    // blending back in over `blend` metres: a jump and its landing.
    // (Before the terrain is built.)
    private readonly smoothed: { from: number; to: number; blend: number }[] = [];
    smoothOut(from: number, to: number, blend: number) {
        this.smoothed.push({ from, to, blend });
    }
    private smoothness(down: number): number {
        let k = 0;
        for (const s of this.smoothed) k = Math.max(k, smooth(s.from - s.blend, s.from, down) * (1 - smooth(s.to, s.to + s.blend, down)));
        return k;
    }

    // The bumps' height here (metres, about 0 on average) and, in
    // lastAmount, how much of a mogul field it is (0 outside)
    height(x: number, z: number): number {
        this.lastAmount = 0;
        this.lastRun = 0;
        const where = this.locate(x, z);
        if (!where) return 0;
        const a = where.down, c = where.across;
        const run = (1 - smooth(this.half - EDGE, this.half + 1, Math.abs(c))) * smooth(0, ENDS, a) * smooth(0, ENDS, this.length - a);
        this.lastRun = run;
        const amount = run * (1 - this.smoothness(a));
        if (amount <= 0) return 0;
        this.lastAmount = amount;
        // not a perfect grid: the rows wander a little
        const u = (a + noise.noise(a / 11, c / 11) * 1.3) / ROW;
        const v = (c + noise.noise(a / 11 + 31, c / 11) * 1.3) / SPACING - 0.5 * u;
        // (the downhill side of each bump is steeper: the skis cut it)
        const u2 = u - 0.08 * Math.cos(2 * Math.PI * u);
        const bump = (0.5 + 0.5 * Math.cos(2 * Math.PI * u2)) * (0.5 + 0.5 * Math.cos(2 * Math.PI * v));
        const size = 0.75 + 0.25 * noise.noise(a / 37 + 7, c / 37);
        // (rounded mounds, the troughs between them smooth: no sharp edge
        // anywhere, so each one pushes you up rather than stopping you dead)
        const mound = bump * (2 - bump);
        return HEIGHT * size * amount * (mound - 0.36);
    }
}
