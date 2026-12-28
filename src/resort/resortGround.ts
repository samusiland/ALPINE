import type { Lift, Piste, PisteDifficulty, Point } from './types.ts';
import type { LoadedGrid, LoadedResort } from './load.ts';
import { gridHeight } from './load.ts';
import { insidePolygon } from './osm.ts';
import { SimplexNoise } from '../world/noise';
import { setGround } from '../world/ground';
import type { PisteInfo } from '../world/ground';
import type { Difficulty } from '../world/maps';
import { MogulField, MOGUL_RUNS } from './moguls.ts';

// --------------------------------------------------
// THE GROUND OF A REAL RESORT
//
// Heights come from the satellite height map (10 m apart, smoothly
// interpolated in between). On top of that:
//   - pistes are groomed: their snow is smoothed out, like the piste
//     machines do every night
//   - off the pistes the snow has small natural bumps and drifts
//   - the real mogul runs have moguls (moguls.ts)
// Pistes are OpenStreetMap lines (with a typical width) or outlines.
// --------------------------------------------------

// Half the width of a piste drawn as a line on the map, by difficulty
const HALF_WIDTH: Record<PisteDifficulty, number> = {
    novice: 22, easy: 20, intermediate: 18, advanced: 15, expert: 13, freeride: 10, park: 20, sled: 3, unknown: 17
};
const PATH_HALF_WIDTH = 4;        // a path across a steep slope: ~8 m wide
const BENCH_KEEP = 0.2;           // how much of the hillside's sideways tilt a levelled piste keeps...
const TILT_CAP = 1;               // ...softly capped: a piste's sides never end up more than ~1 m below or above its middle
const BENCH_REACH = 12;           // metres past the piste edge the levelling blends out over
const BANK_INSIDE = 2;            // ...starting this far inside the edge (a gentle bank, not a wall)
const OVERLAP_BLEND = 25;         // metres over which overlapping pistes share their level
export const DRAWN_SPACING = 2.5;  // metres between the points of the finest terrain squares
const WIDTH_CHANGE = 15;          // metres over which a piste's width changes at a corner
const CENTRE_STEP = 2;            // metres between the centre-line points bench() averages
const CENTRE_SPREAD = 3;          // metres: each this much further away counts e times less
const CENTRE_REACH = 24;          // metres: points further than this (beyond the nearest) are ignored
const BEND_REACH = 12;           // metres: nearby pieces of a piste line within this count in a bend
const EDGE_FEATHER = 3;
const LAKE_SHORE = 6;             // metres of bank where a frozen lake's level meets the hillside           // metres over which groomed snow fades into powder
const GROOM_SMOOTHING = 2;        // grid cells: how much the groomers even out the snow

const DIFFICULTY_TO_COLOUR: Record<PisteDifficulty, Difficulty> = {
    novice: 'green', easy: 'blue', intermediate: 'red', advanced: 'black', expert: 'black', freeride: 'route', park: 'park', sled: 'sled', unknown: 'blue'
};

// Pieces of a run whose colour on the map isn't the resort's own (by their
// number on the map): the end of E. Noussan 15 (cervinia.it: red)
const RIGHT_COLOUR: Record<number, Difficulty> = { 95751551: 'red' };

// ---------- PISTE SHAPES ----------

export interface PisteShape {
    piste: Piste;
    info: PisteInfo;
    groomed: boolean;
    half: number;               // the widest half-width (lines)
    halves: number[];           // half-width of each piece (index = its end point)
    points: Point[];
    along: number[];            // metres from the start, at each point (lines)
    runs?: PisteShape[];        // (a wide slope drawn as an outline) the runs that go down it
}

// What is at a point: the piste, how much of the snow is groomed there
// (0..1) and where the point is in the piste's own frame
export interface PisteHit {
    shape: PisteShape;
    coverage: number;
    across: number;             // metres from the centre line (+ = right of travel)
    along: number;              // metres down the piste
    dirX: number;               // the piste's direction there
    dirZ: number;
}

const STREET_STEP = 2;          // metres between the points of a street's middle heights
const STREET_LEVEL_EDGE = 1.4;   // level this far past the street's edge (kerbs, snow banks)
const STREET_BANK = 4;           // then a bank this wide back to the hillside
const STREET_CELL = 32;          // metres per square of the street index

// Sled runs are built like small roads (gradeSledRun)
const SLED_STEP = 2;             // metres between the points of a run's profile
const SLED_SMOOTH = 7;           // points either side the profile is first smoothed over (±14 m)
const SLED_MIN_GRADE = 0.075;    // never flatter than this (a Davos sled stalls below ~4%)
const SLED_EASE = [24, 45];      // metres at the top / bottom where the grade eases off (rack, run-out)
const SLED_DESIGN_SPEED = 8.5;   // m/s the bends are banked for (about 30 km/h)
const SLED_MAX_BANK = 0.42;      // steepest bank (rise per metre across, about 23°)
const SLED_WALL = 0.35;          // the snow walls along both edges (m high)...
const SLED_WALL_OUTSIDE = 0.7;   // ...and this much more on the outside of a full bend
const SLED_WALL_WIDTH = 2;       // metres wide (a rounded ridge)
const SLED_BANK = 6;             // then back to the hillside over this many metres
const CELL = 64;                // spatial index cell (metres)
const AREA = 65535;             // index entry for a whole piste outline

// The half-width of a piste line at a point of one piece (t = 0..1 along
// it). Each piece has its own width (narrow where it is a path across a
// steep slope), but the width changes gradually over WIDTH_CHANGE metres
// around a corner: a sudden step would make a step in the snow.
export function halfAt(shape: PisteShape, segment: number, t: number): number {
    const halves = shape.halves, last = shape.points.length - 1;
    const here = halves[segment];
    const length = shape.along[segment] - shape.along[segment - 1];
    const a = t * length, b = length - a;           // metres from each end
    const ramp = Math.min(WIDTH_CHANGE, length / 2);
    let half = here;
    if (segment > 1 && a < ramp) {
        const corner = (halves[segment - 1] + here) / 2;
        half += (corner - here) * (1 - smoothStep(a / ramp));
    }
    if (segment < last && b < ramp) {
        const corner = (halves[segment + 1] + here) / 2;
        half += (corner - here) * (1 - smoothStep(b / ramp));
    }
    return half;
}

export class ResortGround {
    readonly resort: LoadedResort;
    readonly shapes: PisteShape[] = [];
    private centreHeights: Float32Array[] = [];
    // (scratch space for bench(), reused so it makes no garbage)
    private readonly benchShapes = new Map<number, { stamp: number; margin: number; nearest: number; sum: number; middle: number }>();
    private readonly benchPieces = new Float64Array(4 * 512);     // (bench()'s list of nearby pieces)
    private benchStamp = 0;
    // (the village streets, levelled across: see levelStreets)
    private readonly streetLines: { points: Point[]; along: number[]; heights: Float32Array; half: number }[] = [];
    private readonly streetCells = new Map<number, number[]>();
    // (the sled runs, graded: see gradeSledRun)
    private readonly sledLines: { points: Point[]; along: number[]; heights: Float32Array; bank: Float32Array; walls: Float32Array; half: number }[] = [];
    private readonly sledCells = new Map<number, number[]>();
    private readonly index = new Map<number, number[]>();     // cell -> index entries
    private readonly terrain: LoadedGrid;
    private readonly groomedMask: Float32Array;               // per terrain grid point, 0..1
    private readonly noise = new SimplexNoise(2026);
    // where snow lies in the Matterhorn's gullies (grid points, 0..1)
    private faceSnowGrid: { c0: number; r0: number; w: number; rows: number; data: Float32Array } | null = null;
    // the mogul runs (moguls.ts)
    readonly moguls: MogulField[] = [];

    constructor(resort: LoadedResort) {
        this.resort = resort;
        this.terrain = resort.terrain;
        if (this.terrain.source === 'swissalti3d') {
            // swisstopo's survey: the real mountain, ridges and gullies
            // and all (nothing to sharpen or carve); only where snow lies
            this.surveyFaceSnow('Matterhorn');
        } else {
            this.sharpenPeak('Matterhorn');
            this.carvePeak('Matterhorn', 4478);
        }

        const seen = new Set<string>();
        for (const piste of resort.pistes) {
            if (piste.points.length < (piste.area ? 3 : 2)) continue;
            const info: PisteInfo = {
                name: pisteLabel(piste),
                difficulty: RIGHT_COLOUR[Number(piste.id)] ?? DIFFICULTY_TO_COLOUR[piste.difficulty],
                key: piste.name || piste.ref ? undefined : `#${piste.id}`
            };
            const along = [0];
            for (let i = 1; i < piste.points.length; i++) {
                const [ax, az] = piste.points[i - 1], [bx, bz] = piste.points[i];
                along.push(along[i - 1] + Math.hypot(bx - ax, bz - az));
            }
            // (the same run is sometimes on the map twice: as a route and
            // as its pieces)
            const key = `${piste.points.length}:${piste.points[0]}:${piste.points[piste.points.length - 1]}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const halves = piste.area ? [] : this.segmentWidths(piste.points, HALF_WIDTH[piste.difficulty]);
            this.addShape({ piste, info, groomed: piste.groomed, half: Math.max(0, ...halves), halves, points: piste.points, along });
        }

        this.findRuns();

        // How groomed every grid point is, then the groomers' work:
        // blend the snow towards a smoothed version of itself on pistes
        this.groomedMask = new Float32Array(this.terrain.columns * this.terrain.rows);
        this.groom();
        this.measureCentres();
        this.prepareLakes();
        for (const shape of this.shapes) {
            if (!shape.piste.area && MOGUL_RUNS.includes(shape.piste.name)) {
                this.moguls.push(new MogulField(shape.points, shape.half, (x, z) => this.landHeight(x, z)));
            }
        }
    }

    // ---------- WIDE SLOPES ----------
    // Where runs spread out over a whole slope, the map has its outline
    // too, nearly always without a name and in one colour. The runs down
    // it have theirs: anywhere on the slope you're on the one nearest to
    // you (its name, its colour, its poles: resortMarkers.ts, resortMap.ts)
    private findRuns() {
        const lines = this.shapes.filter(s => !s.piste.area && s.groomed && s.piste.difficulty !== 'sled' && s.piste.difficulty !== 'park');
        for (const area of this.shapes) {
            if (!area.piste.area) continue;
            const box = areaBox(area.points);
            area.runs = lines.filter(line => {
                let inside = 0;
                for (let i = 1; i < line.points.length; i++) {
                    const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i];
                    if (Math.max(ax, bx) < box[0] || Math.min(ax, bx) > box[2] || Math.max(az, bz) < box[1] || Math.min(az, bz) > box[3]) continue;
                    const length = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.ceil(length / 8));
                    for (let k = 0; k < steps; k++) {
                        const t = (k + 0.5) / steps;
                        if (insidePolygon([ax + (bx - ax) * t, az + (bz - az) * t], area.points)) inside += length / steps;
                    }
                    if (inside > RUN_ON_SLOPE) return true;
                }
                return false;
            });
        }
    }

    // The run you're on at a spot of a wide slope, and which way it goes
    // there (0, 0: no run down it, the slope itself)
    runIn(area: PisteShape, x: number, z: number): { shape: PisteShape; dirX: number; dirZ: number } {
        let best = area.piste.name ? NAMED_SLOPE : Infinity;
        const run = { shape: area, dirX: 0, dirZ: 0 };
        for (const shape of area.runs ?? []) {
            for (let i = 1; i < shape.points.length; i++) {
                const [ax, az] = shape.points[i - 1], [bx, bz] = shape.points[i];
                const dx = bx - ax, dz = bz - az, length2 = dx * dx + dz * dz;
                if (length2 < 1e-6) continue;
                const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
                const distance = Math.hypot(x - ax - dx * t, z - az - dz * t);
                if (distance >= best) continue;
                best = distance;
                const length = Math.sqrt(length2);
                run.shape = shape; run.dirX = dx / length; run.dirZ = dz / length;
            }
        }
        return run;
    }

    // The moguls' height here (and in lastMogulAmount how much of a
    // mogul field it is, 0..1)
    private lastMogulAmount = 0;
    private lastMogulRun = 0;
    private mogulHeight(x: number, z: number): number {
        this.lastMogulAmount = 0;
        this.lastMogulRun = 0;
        for (const field of this.moguls) {
            const h = field.height(x, z);
            if (field.lastRun > 0) { this.lastMogulAmount = field.lastAmount; this.lastMogulRun = field.lastRun; return h; }
        }
        return 0;
    }

    // How much it's part of a mogul run here, 0..1 (packed, skied snow,
    // even where it's smoothed out for a jump)
    mogulRun(x: number, z: number): number {
        if (!this.moguls.length) return 0;
        this.mogulHeight(x, z);
        return this.lastMogulRun;
    }

    // How much of a mogul field it is here, 0..1
    mogulAmount(x: number, z: number): number {
        if (!this.moguls.length) return 0;
        this.mogulHeight(x, z);
        return this.lastMogulAmount;
    }

    // ---------- FROZEN LAKES ----------
    // The lakes are high up (1,800-3,300 m): all winter they're frozen,
    // under snow. Each one is dead level at its water level, with a short
    // bank where the shore meets the hillside, no drifts on it, the
    // snow wind-packed hard (it skis like a piste); the terrain shows
    // the ice where the wind has swept it bare (vertex blue: see
    // resortTerrain.ts and terrainMaterial.ts). (A lake whose shore
    // climbs a lot, a glacier pond or a stream drawn as water, is left
    // as it is: levelling it would dig a pit.)

    private readonly lakes: { outer: Point[]; holes: Point[][]; level: number; box: [number, number, number, number]; grid: AreaGrid }[] = [];
    private readonly lakeCells = new Map<number, number[]>();

    private prepareLakes() {
        for (const water of this.resort.water ?? []) {
            const outer = water.outer;
            if (outer.length < 3) continue;
            let area = 0;
            for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) area += outer[j][0] * outer[i][1] - outer[i][0] * outer[j][1];
            if (Math.abs(area) / 2 < 200) continue;
            // the water level: the low side of the shore's heights
            const heights: number[] = [];
            for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
                const [ax, az] = outer[j], [bx, bz] = outer[i];
                const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 3));
                for (let k = 0; k < steps; k++) heights.push(this.baseHeight(ax + (bx - ax) * k / steps, az + (bz - az) * k / steps));
            }
            heights.sort((a, b) => a - b);
            const low = heights[Math.floor(heights.length * 0.1)], high = heights[Math.floor(heights.length * 0.9)];
            if (high - low > 12) continue;
            const level = heights[Math.floor(heights.length * 0.2)];
            const box = areaBox(outer);
            const id = this.lakes.length;
            this.lakes.push({ outer, holes: water.holes ?? [], level, box, grid: areaGrid(outer, box, LAKE_SHORE) });
            for (let cz = Math.floor((box[1] - LAKE_SHORE) / CELL); cz <= Math.floor((box[3] + LAKE_SHORE) / CELL); cz++) {
                for (let cx = Math.floor((box[0] - LAKE_SHORE) / CELL); cx <= Math.floor((box[2] + LAKE_SHORE) / CELL); cx++) {
                    const key = this.cellKey(cx, cz);
                    const list = this.lakeCells.get(key);
                    if (list) list.push(id); else this.lakeCells.set(key, [id]);
                }
            }
        }
        if (this.lakes.length) console.log(`ALPINE: ${this.lakes.length} frozen lakes`);
    }

    // Is (x, z) on a lake? `amount` 1 on it, fading to 0 across the bank
    // outside its shore; `inside` how far in from the shore (m, 0 outside)
    private lastLake = { x: NaN, z: NaN, hit: null as { level: number; amount: number; inside: number } | null };
    private lakeHit(x: number, z: number): { level: number; amount: number; inside: number } | null {
        const list = this.lakeCells.get(this.cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
        if (!list) return null;
        // (the snow's height asks twice for the same spot: once for the land, once for the drifts)
        const last = this.lastLake;
        if (x === last.x && z === last.z) return last.hit;
        last.x = x; last.z = z;
        return last.hit = this.findLake(list, x, z);
    }

    private findLake(list: number[], x: number, z: number): { level: number; amount: number; inside: number } | null {
        let best: { level: number; amount: number; inside: number } | null = null;
        for (const id of list) {
            const lake = this.lakes[id];
            const box = lake.box;
            if (x < box[0] - LAKE_SHORE || x > box[2] + LAKE_SHORE || z < box[1] - LAKE_SHORE || z > box[3] + LAKE_SHORE) continue;
            const grid = lake.grid;
            const square = grid.cells[Math.floor((z - grid.minZ) / AREA_CELL) * grid.columns + Math.floor((x - grid.minX) / AREA_CELL)];
            if (square === OUTSIDE) continue;
            let inside: boolean, edge: number;
            if (square === INSIDE && lake.holes.length === 0) { inside = true; edge = LAKE_SHORE + 1; }
            else {
                inside = insidePolygon([x, z], lake.outer) && !lake.holes.some(h => insidePolygon([x, z], h));
                edge = Infinity;
                for (const ring of [lake.outer, ...lake.holes]) {
                    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                        const ax = ring[j][0], az = ring[j][1], bx = ring[i][0], bz = ring[i][1];
                        if (x < Math.min(ax, bx) - edge || x > Math.max(ax, bx) + edge || z < Math.min(az, bz) - edge || z > Math.max(az, bz) + edge) continue;
                        const dx = bx - ax, dz = bz - az;
                        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
                        edge = Math.min(edge, Math.hypot(x - ax - dx * t, z - az - dz * t));
                    }
                }
            }
            const amount = inside ? 1 : 1 - smoothStep(edge / LAKE_SHORE);
            if (amount <= 0) continue;
            if (!best || amount > best.amount) best = { level: lake.level, amount, inside: inside ? edge : 0 };
        }
        return best;
    }

    // How much of a lake's ice shows through here (0..1; for the terrain's look)
    lakeIce(x: number, z: number): number {
        const hit = this.lakes.length ? this.lakeHit(x, z) : null;
        return hit && hit.inside > 0 ? smoothStep(hit.inside / 4) : 0;
    }

    // Out on a frozen lake? How far in from its shore (m) and the ice's
    // height (its water level), or null off the lakes (ice fishing)
    lakeSpot(x: number, z: number): { inside: number; level: number } | null {
        const hit = this.lakes.length ? this.lakeHit(x, z) : null;
        return hit && hit.inside > 0 ? { inside: hit.inside, level: hit.level } : null;
    }

    // How much of the snow here is a lake's (level, hard)
    lakeAmount(x: number, z: number): number {
        return this.lakes.length ? this.lakeHit(x, z)?.amount ?? 0 : 0;
    }

    // The satellite heights (a point every 10 m) round off a sharp peak's
    // knife-edge ridges and its deep faces. Around one famous summit this
    // brings them back: each point is pushed away from the average of
    // its surroundings ("sharpening", as in a photo editor), so ridges
    // stand up sharper and the faces between them fall away steeper.
    private sharpenPeak(name: string) {
        const peak = this.resort.peaks?.find(p => p.name === name);
        if (!peak) return;
        const g = this.terrain, W = g.columns, H = g.rows, h = g.heights;
        const RADIUS = 1700, BLUR = 6, AMOUNT = 1.35;
        const c0 = Math.round((peak.point[0] - g.minX) / g.spacing), r0 = Math.round((peak.point[1] - g.minZ) / g.spacing);
        const reach = Math.ceil(RADIUS / g.spacing) + BLUR * 2;
        const cA = Math.max(0, c0 - reach), cB = Math.min(W - 1, c0 + reach);
        const rA = Math.max(0, r0 - reach), rB = Math.min(H - 1, r0 + reach);
        const w = cB - cA + 1, rows = rB - rA + 1;
        if (w < 3 || rows < 3) return;
        // a soft average (box blur twice)
        let blur = new Float32Array(w * rows);
        for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) blur[r * w + c] = h[(r + rA) * W + c + cA];
        for (let pass = 0; pass < 2; pass++) {
            const tmp = new Float32Array(blur.length);
            for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
                let sum = 0, n = 0;
                for (let k = -BLUR; k <= BLUR; k++) { const cc = c + k; if (cc >= 0 && cc < w) { sum += blur[r * w + cc]; n++; } }
                tmp[r * w + c] = sum / n;
            }
            for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
                let sum = 0, n = 0;
                for (let k = -BLUR; k <= BLUR; k++) { const rr = r + k; if (rr >= 0 && rr < rows) { sum += tmp[rr * w + c]; n++; } }
                blur[r * w + c] = sum / n;
            }
        }
        // (sharpened from a lightly smoothed copy: the satellite data's
        // small noise isn't made bigger, which would speckle the faces)
        const light = new Float32Array(w * rows);
        for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
            let sum = 0, n = 0;
            for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
                const rr = r + j, cc = c + k;
                if (rr >= 0 && rr < rows && cc >= 0 && cc < w) { sum += h[(rr + rA) * W + cc + cA] * (j === 0 && k === 0 ? 2 : 1); n += j === 0 && k === 0 ? 2 : 1; }
            }
            light[r * w + c] = sum / n;
        }
        for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
            const d = Math.hypot(c + cA - c0, r + rA - r0) * g.spacing;
            const strength = AMOUNT * (1 - smoothStep((d - RADIUS * 0.55) / (RADIUS * 0.45)));
            if (strength <= 0) continue;
            const i = (r + rA) * W + c + cA;
            h[i] += (light[r * w + c] - blur[r * w + c]) * strength;
        }
    }

    // The satellite heights are too smooth to show what makes a real
    // rock face: gullies (couloirs) cut down the faces with ribs of rock
    // between them. This carves them into the steep upper faces of one
    // peak (the rock layers' ledges are drawn by the shader), and sets the
    // summit at its real height.
    private carvePeak(name: string, summit: number) {
        const peak = this.resort.peaks?.find(p => p.name === name);
        if (!peak) return;
        const g = this.terrain, W = g.columns, H = g.rows, h = g.heights;
        const RADIUS = 1600;
        const [px, pz] = peak.point;
        const c0 = Math.round((px - g.minX) / g.spacing), r0 = Math.round((pz - g.minZ) / g.spacing);
        const reach = Math.ceil(RADIUS / g.spacing);
        const cA = Math.max(1, c0 - reach), cB = Math.min(W - 2, c0 + reach);
        const rA = Math.max(1, r0 - reach), rB = Math.min(H - 2, r0 + reach);
        if (cB - cA < 3 || rB - rA < 3) return;
        const step01 = (a: number, b: number, v: number) => smoothStep((v - a) / (b - a));
        // The height data puts this summit too high (and sharpening adds
        // more): squeeze the upper part down so the top is at its real
        // height, smoothly, from FROM up (the shape stays the same)
        let top = -Infinity;
        for (let r = rA; r <= rB; r++) for (let c = cA; c <= cB; c++) top = Math.max(top, h[r * W + c]);
        const FROM = 3900;
        if (top > summit) {
            const excess = top - summit;
            for (let r = rA; r <= rB; r++) for (let c = cA; c <= cB; c++) {
                const i = r * W + c;
                if (h[i] > FROM) h[i] -= excess * step01(FROM, top, h[i]);
            }
        }
        const src = h.slice();
        const snowGrid = { c0: cA, r0: rA, w: cB - cA + 1, rows: rB - rA + 1, data: new Float32Array((cB - cA + 1) * (rB - rA + 1)) };
        this.faceSnowGrid = snowGrid;
        // gullies run straight down from the summit: a ridged pattern
        // around the peak, stretched along the way down
        const gullies = (angle: number, d: number) => {
            // (measured as an angle, so each gully keeps its line all the
            // way down, fanning out a little lower down like real ones)
            const across = angle * 700;
            const a = this.noise.noise(across / 140, d / 700);
            const b = this.noise.noise(across / 60 + 40, d / 350 + 17);
            return (Math.abs(a) * 2 - 1) * 0.7 + (Math.abs(b) * 2 - 1) * 0.3;     // -1 in a gully, up to +1 on a rib
        };
        for (let r = rA; r <= rB; r++) for (let c = cA; c <= cB; c++) {
            const x = g.minX + c * g.spacing, z = g.minZ + r * g.spacing;
            const d = Math.hypot(x - px, z - pz);
            if (d > RADIUS) continue;
            const i = r * W + c;
            const here = src[i];
            const gx = (src[i + 1] - src[i - 1]) / (2 * g.spacing), gz = (src[i + W] - src[i - W]) / (2 * g.spacing);
            const slope = Math.hypot(gx, gz);
            const k = step01(0.55, 1.0, slope) * step01(2950, 3350, here) * (1 - step01(RADIUS * 0.6, RADIUS, d));
            let add = 0;
            if (k > 0) {
                // the angle around the peak, wobbling so gullies wander a bit
                const angle = Math.atan2(z - pz, x - px) + this.noise.noise(d / 500, 5.5) * 0.03;
                // blend the pattern across the seam behind the peak (angle = ±pi)
                const w = 0.5 * step01(2.7, Math.PI, Math.abs(angle));
                const other = angle - Math.sign(angle) * 2 * Math.PI;
                const groove = (1 - w) * gullies(angle, d) + w * gullies(other, d);
                // deeper gullies lower down, where they've had more to carve
                add += groove * k * (6 + 6 * step01(100, 900, d));
                // snow collects in the gullies and streaks down them; the
                // shady north face (height rising to the south) holds more
                const north = step01(-0.2, 0.6, gz / (slope || 1));
                const streak = step01(-0.15, -0.65, groove) * (0.75 + 0.25 * this.noise.noise(x / 70, z / 70));
                snowGrid.data[(r - rA) * snowGrid.w + c - cA] = Math.min(1, streak * (0.8 + 0.4 * north) + 0.25 * north * (1 - streak)) * k;
            }
            h[i] = here + add;
        }
    }

    // On the surveyed mountain: snow lies in its real gullies (where the
    // ground is lower than round about), on the less steep ledges, and
    // more on the shady north face; the steepest rock stays bare
    private surveyFaceSnow(name: string) {
        const peak = this.resort.peaks?.find(p => p.name === name);
        if (!peak) return;
        const g = this.terrain, W = g.columns, H = g.rows, h = g.heights;
        const RADIUS = 1800, BLUR = 3;
        const [px, pz] = peak.point;
        const c0 = Math.round((px - g.minX) / g.spacing), r0 = Math.round((pz - g.minZ) / g.spacing);
        const reach = Math.ceil(RADIUS / g.spacing);
        const cA = Math.max(1, c0 - reach), cB = Math.min(W - 2, c0 + reach);
        const rA = Math.max(1, r0 - reach), rB = Math.min(H - 2, r0 + reach);
        const w = cB - cA + 1, rows = rB - rA + 1;
        if (w < 3 || rows < 3) return;
        const step01 = (a: number, b: number, v: number) => smoothStep((v - a) / (b - a));
        // the average round about (a box blur, across then down)
        const across = new Float32Array(w * rows), blur = new Float32Array(w * rows);
        for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
            let sum = 0, n = 0;
            for (let k = -BLUR; k <= BLUR; k++) { const cc = c + k; if (cc >= 0 && cc < w) { sum += h[(r + rA) * W + cc + cA]; n++; } }
            across[r * w + c] = sum / n;
        }
        for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
            let sum = 0, n = 0;
            for (let k = -BLUR; k <= BLUR; k++) { const rr = r + k; if (rr >= 0 && rr < rows) { sum += across[rr * w + c]; n++; } }
            blur[r * w + c] = sum / n;
        }
        const snow = { c0: cA, r0: rA, w, rows, data: new Float32Array(w * rows) };
        for (let r = 0; r < rows; r++) for (let c = 0; c < w; c++) {
            const i = (r + rA) * W + c + cA;
            const x = g.minX + (c + cA) * g.spacing, z = g.minZ + (r + rA) * g.spacing;
            const d = Math.hypot(x - px, z - pz);
            const gx = (h[i + 1] - h[i - 1]) / (2 * g.spacing), gz = (h[i + W] - h[i - W]) / (2 * g.spacing);
            const slope = Math.hypot(gx, gz);
            // only up on the rock faces
            const k = step01(0.55, 0.9, slope) * step01(2900, 3300, h[i]) * (1 - step01(RADIUS * 0.75, RADIUS, d));
            if (k <= 0) continue;
            const hollow = step01(0.5, 6, blur[r * w + c] - h[i]);          // (metres below round about: a gully)
            const ledge = 1 - step01(1.0, 1.9, slope);                       // (steeper than ~60°: bare)
            const north = step01(-0.2, 0.6, gz / (slope || 1));              // (height rising to the south: facing north)
            const mottled = 0.8 + 0.2 * this.noise.noise(x / 60, z / 60);
            snow.data[r * w + c] = Math.min(1, (hollow * 0.85 + ledge * 0.35 + north * 0.25) * mottled) * k;
        }
        this.faceSnowGrid = snow;
    }

    // How much snow lies on a high rock face here, in its gullies (0..1)
    faceSnow(x: number, z: number): number {
        const s = this.faceSnowGrid;
        if (!s) return 0;
        const g = this.terrain;
        const fc = (x - g.minX) / g.spacing - s.c0, fr = (z - g.minZ) / g.spacing - s.r0;
        const c = Math.floor(fc), r = Math.floor(fr);
        if (c < 0 || r < 0 || c >= s.w - 1 || r >= s.rows - 1) return 0;
        const tx = fc - c, tz = fr - r, d = s.data, i = r * s.w + c;
        const top = d[i] + (d[i + 1] - d[i]) * tx, bottom = d[i + s.w] + (d[i + s.w + 1] - d[i + s.w]) * tx;
        return top + (bottom - top) * tz;
    }

    // ---------- SPATIAL INDEX ----------
    // Every piste is filed under the 64 m squares it touches, so a
    // question about one spot only looks at the few pistes nearby.

    private cellKey(cx: number, cz: number): number {
        return (cz + 1000) * 4000 + (cx + 1000);
    }

    // Index entries: shape number * 65536 + segment number (AREA = whole outline)
    private addShape(shape: PisteShape) {
        const id = this.shapes.length;
        this.shapes.push(shape);
        const reach = shape.piste.area ? EDGE_FEATHER : shape.half + Math.max(EDGE_FEATHER, BENCH_REACH) + BEND_REACH;
        const file = (code: number, minX: number, minZ: number, maxX: number, maxZ: number) => {
            for (let cz = Math.floor((minZ - reach) / CELL); cz <= Math.floor((maxZ + reach) / CELL); cz++) {
                for (let cx = Math.floor((minX - reach) / CELL); cx <= Math.floor((maxX + reach) / CELL); cx++) {
                    const key = this.cellKey(cx, cz);
                    const list = this.index.get(key);
                    if (!list) this.index.set(key, [code]);
                    else list.push(code);
                }
            }
        };
        if (shape.piste.area) {
            let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
            for (const [x, z] of shape.points) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
            file(id * 65536 + AREA, minX, minZ, maxX, maxZ);
        } else {
            for (let i = 1; i < shape.points.length; i++) {
                const [ax, az] = shape.points[i - 1], [bx, bz] = shape.points[i];
                file(id * 65536 + i, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
            }
        }
    }

    // The most-covering piste at a point (null if none)
    pisteHit(x: number, z: number): PisteHit | null {
        const list = this.index.get(this.cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
        if (!list) return null;
        let best: PisteHit | null = null;
        let bestMargin = Infinity;      // distance beyond the piste's half-width
        for (const code of list) {
            const id = Math.floor(code / 65536), segment = code - id * 65536;
            const shape = this.shapes[id];
            if (segment === AREA) {
                const hit = this.areaHit(shape, x, z);
                if (hit && (!best || hit.coverage > best.coverage)) { best = hit; bestMargin = -1; }
                continue;
            }
            // distance to this piece of the piste's centre line
            const p = shape.points;
            const ax = p[segment - 1][0], az = p[segment - 1][1];
            const dx = p[segment][0] - ax, dz = p[segment][1] - az;
            const length2 = dx * dx + dz * dz;
            if (length2 < 1e-6) continue;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
            const distance = Math.hypot(x - ax - dx * t, z - az - dz * t);
            const margin = distance - halfAt(shape, segment, t);
            if (margin >= EDGE_FEATHER) continue;
            const coverage = 1 - smoothStep(margin / EDGE_FEATHER);
            if (best && (coverage < best.coverage || (coverage === best.coverage && margin >= bestMargin))) continue;
            const length = Math.sqrt(length2);
            const dirX = dx / length, dirZ = dz / length;
            best = {
                shape, coverage,
                // (+ = to the right when looking along the piste)
                across: (x - ax) * -dirZ + (z - az) * dirX,
                along: shape.along[segment - 1] + t * length,
                dirX, dirZ
            };
            bestMargin = margin;
        }
        return best;
    }

    private areaHit(shape: PisteShape, x: number, z: number): PisteHit | null {
        // (asked for every point of the terrain while grooming: the box
        // round the area answers most of them at once)
        const box = areaBox(shape.points);
        if (x < box[0] - EDGE_FEATHER || x > box[2] + EDGE_FEATHER || z < box[1] - EDGE_FEATHER || z > box[3] + EDGE_FEATHER) return null;
        // (and its squares: one well inside or well outside answers at once)
        const grid = areaGrid(shape.points, box);
        const square = grid.cells[Math.floor((z - grid.minZ) / AREA_CELL) * grid.columns + Math.floor((x - grid.minX) / AREA_CELL)];
        if (square === OUTSIDE) return null;
        const inside = square === INSIDE || (x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3] && insidePolygon([x, z], shape.points));
        let coverage = 1;
        if (!inside) {
            // outside: the distance to the outline, for a soft edge
            // (inside, the snow is all groomed whatever the distance)
            const p = shape.points;
            let edge = Infinity;
            for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
                const ax = p[j][0], az = p[j][1], bx = p[i][0], bz = p[i][1];
                // (a piece of the outline 3 m or more away can't matter)
                if (x < Math.min(ax, bx) - EDGE_FEATHER || x > Math.max(ax, bx) + EDGE_FEATHER
                    || z < Math.min(az, bz) - EDGE_FEATHER || z > Math.max(az, bz) + EDGE_FEATHER) continue;
                const dx = bx - ax, dz = bz - az;
                const length2 = dx * dx + dz * dz || 1;
                const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
                edge = Math.min(edge, Math.hypot(x - ax - dx * t, z - az - dz * t));
            }
            coverage = 1 - smoothStep(edge / EDGE_FEATHER);
        }
        if (coverage <= 0) return null;
        // (areas have no direction: grooming lines follow the fall line,
        // worked out where needed)
        return { shape, coverage, across: x, along: z, dirX: 0, dirZ: 1 };
    }

    // How wide each piece of a piste is. Where a run crosses a steep
    // hillside, it's really a narrow path cut into the slope (a "Skiweg"),
    // not a wide piste: those pieces are made path-wide.
    private segmentWidths(points: Point[], full: number): number[] {
        const halves = [full];
        for (let i = 1; i < points.length; i++) {
            const [ax, az] = points[i - 1], [bx, bz] = points[i];
            const length = Math.hypot(bx - ax, bz - az) || 1;
            const nx = -(bz - az) / length, nz = (bx - ax) / length;
            // the steepest sideways tilt along this piece
            let side = 0;
            for (let t = 0.1; t < 1; t += 0.2) {
                const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
                const h1 = this.baseHeight(x + nx * 12, z + nz * 12), h2 = this.baseHeight(x - nx * 12, z - nz * 12);
                side = Math.max(side, Math.abs(h1 - h2) / 24);
            }
            halves.push(full + (PATH_HALF_WIDTH - full) * smoothStep((side - 0.3) / 0.2));
        }
        return halves;
    }

    // Pistes are levelled across ("benched"), like the bulldozers and
    // groomers do: the snow across a run is brought towards the height of
    // its middle, keeping only a little of the hillside's sideways tilt.
    // Where pistes meet, their levelling is blended, so there's no step.
    private bench(x: number, z: number, h: number): number {
        const list = this.index.get(this.cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
        if (!list) return h;
        // The height of the piste's middle here is a soft average of the
        // ground at the centre-line points near this spot (points every
        // CENTRE_STEP metres; nearer ones count more, fading with distance).
        // Snapping to the nearest point of the line instead leaves a
        // little crest at every corner of the line, enough to throw a
        // fast skier into the air.
        // First the pieces of piste line near here (and, for each piste,
        // how near its nearest piece is); then the centre points, only
        // those that can matter: each 3 m further than the nearest counts
        // e times less, so beyond CENTRE_REACH more they count for nothing
        let pieces = 0;
        const found = this.benchPieces;
        for (const code of list) {
            const id = Math.floor(code / 65536), segment = code - id * 65536;
            if (segment === AREA) continue;
            const shape = this.shapes[id];
            if (!shape.groomed) continue;
            const p = shape.points;
            const ax = p[segment - 1][0], az = p[segment - 1][1];
            const dx = p[segment][0] - ax, dz = p[segment][1] - az;
            const length2 = dx * dx + dz * dz;
            if (length2 < 1e-6) continue;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
            const distance = Math.hypot(x - ax - dx * t, z - az - dz * t);
            // (pieces too far away to matter are skipped, all at the same
            // distance: by the piece's own width, a narrow skiway's centre
            // points (the nearest ones) dropped out while a wide piece's
            // stayed, and the levelling jumped)
            if (distance - shape.half >= BENCH_REACH + BEND_REACH) continue;

            let entry = this.benchShapes.get(id);
            if (!entry || entry.stamp !== this.benchStamp) {
                entry = { stamp: this.benchStamp, margin: Infinity, nearest: Infinity, sum: 0, middle: 0 };
                this.benchShapes.set(id, entry);
            }
            // how far outside the piste this spot is: by the piece it is
            // MOST inside (not simply the nearest piece: where a wide run
            // narrows into a skiway, the nearest piece can flip from wide
            // to narrow in a step, and the levelling with it, leaving a
            // ledge of several metres in the snow that launched skiers)
            entry.margin = Math.min(entry.margin, distance - halfAt(shape, segment, t));
            entry.nearest = Math.min(entry.nearest, distance);
            if (pieces * 4 + 3 >= found.length) break;      // (never more than this many)
            found[pieces * 4] = id;
            found[pieces * 4 + 1] = segment;
            found[pieces * 4 + 2] = t;
            found[pieces * 4 + 3] = distance;
            pieces++;
        }
        for (let n = 0; n < pieces; n++) {
            const id = found[n * 4], segment = found[n * 4 + 1], t = found[n * 4 + 2], distance = found[n * 4 + 3];
            const entry = this.benchShapes.get(id)!;
            const reach = entry.nearest + CENTRE_REACH;
            if (distance > reach) continue;
            const shape = this.shapes[id];
            const p = shape.points;
            const ax = p[segment - 1][0], az = p[segment - 1][1];
            const dx = p[segment][0] - ax, dz = p[segment][1] - az;
            const length = Math.hypot(dx, dz);
            const startAlong = shape.along[segment - 1];
            const heights = this.centreHeights[id];
            // the points on this piece within `reach` of here
            const window = Math.sqrt(reach * reach - distance * distance);
            const from = Math.max(0, Math.ceil((startAlong + t * length - window) / CENTRE_STEP));
            const to = Math.min(heights.length - 1, Math.floor((startAlong + t * length + window) / CENTRE_STEP));
            const farthest = reach * reach;
            for (let k = from; k <= to; k++) {
                const a = k * CENTRE_STEP - startAlong;
                // each point belongs to exactly one piece (the last one gets its end too)
                if (a < 0 || (a >= length && segment < p.length - 1) || a > length + 1e-6) continue;
                const f = a / length;
                const ex = x - ax - dx * f, ez = z - az - dz * f;
                const e2 = ex * ex + ez * ez;
                if (e2 > farthest) continue;
                // (by distance, not distance squared: inside a hairpin,
                // between two arms of the run at different heights, the
                // middle then changes from one arm's height to the
                // other's over several metres, not in a sudden fold)
                const w = Math.exp(-Math.sqrt(e2) / CENTRE_SPREAD);
                entry.sum += w;
                entry.middle += w * heights[k];
            }
        }
        if (pieces === 0) {
            this.benchStamp++;
            return h;
        }

        // Then blend the pistes by how much each covers this spot
        let total = 0, weights = 0, strongest = 0;
        for (const entry of this.benchShapes.values()) {
            if (entry.stamp !== this.benchStamp || entry.sum <= 0) continue;
            const middle = entry.middle / entry.sum;
            const margin = entry.margin;
            // (the levelling reaches a little past the edge, so the
            // hillside meets it in a bank, not a wall)
            if (margin >= BENCH_REACH) continue;
            // how much of the levelling is done here (none past the edge)
            // (nearly all of it up to the edge, so even a narrow skiway
            // is level; then a wide bank down/up to the hillside)
            const weight = 1 - smoothStep((margin + BANK_INSIDE) / (BENCH_REACH + BANK_INSIDE));
            // where pistes overlap, whose level to use: shared over a
            // wide distance, so two pistes at different heights side by
            // side meet in a gentle roll, not a ledge
            const share = smoothStep((BENCH_REACH - margin) / (BENCH_REACH + OVERLAP_BLEND));
            // a little of the hillside's tilt stays (pistes do lean a
            // bit), but on a steep hillside the groomers cut it flatter
            const kept = (h - middle) * BENCH_KEEP;
            total += share * (middle + kept / (1 + Math.abs(kept) / TILT_CAP) - h);
            weights += share;
            strongest = Math.max(strongest, weight);
        }
        this.benchStamp++;
        return weights > 0 ? h + (total / weights) * strongest : h;
    }

    // The ground height at points every CENTRE_STEP metres along each
    // piste line (after grooming), for bench()
    private measureCentres() {
        this.centreHeights = this.shapes.map(shape => {
            if (shape.piste.area) return new Float32Array(0);
            const total = shape.along[shape.along.length - 1];
            const count = Math.floor(total / CENTRE_STEP) + 1;
            const heights = new Float32Array(count);
            let segment = 1;
            for (let k = 0; k < count; k++) {
                const d = k * CENTRE_STEP;
                while (segment < shape.points.length - 1 && shape.along[segment] < d) segment++;
                const [ax, az] = shape.points[segment - 1], [bx, bz] = shape.points[segment];
                const piece = shape.along[segment] - shape.along[segment - 1] || 1;
                const f = Math.max(0, Math.min(1, (d - shape.along[segment - 1]) / piece));
                heights[k] = this.baseHeight(ax + (bx - ax) * f, az + (bz - az) * f);
            }
            return heights;
        });
    }

    // ---------- GROOMING ----------

    private groom() {
        const g = this.terrain;
        const { columns, rows, spacing } = g;
        for (let r = 0; r < rows; r++) {
            const z = g.minZ + r * spacing;
            for (let c = 0; c < columns; c++) {
                const hit = this.pisteHit(g.minX + c * spacing, z);
                if (hit && hit.shape.groomed) this.groomedMask[r * columns + c] = hit.coverage;
            }
        }
        // Smoothed heights (a box blur, twice = close to a soft bell shape)
        const smoothed = new Float32Array(g.heights);
        const temp = new Float32Array(smoothed.length);
        const k = GROOM_SMOOTHING;
        for (let pass = 0; pass < 2; pass++) {
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < columns; c++) {
                    let sum = 0, n = 0;
                    for (let i = -k; i <= k; i++) { const cc = c + i; if (cc >= 0 && cc < columns) { sum += smoothed[r * columns + cc]; n++; } }
                    temp[r * columns + c] = sum / n;
                }
            }
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < columns; c++) {
                    let sum = 0, n = 0;
                    for (let i = -k; i <= k; i++) { const rr = r + i; if (rr >= 0 && rr < rows) { sum += temp[rr * columns + c]; n++; } }
                    smoothed[r * columns + c] = sum / n;
                }
            }
        }
        // (a slightly wider mask, so the smoothing blends in beside the piste)
        for (let i = 0; i < g.heights.length; i++) {
            const m = this.groomedMask[i];
            if (m > 0) g.heights[i] += (smoothed[i] - g.heights[i]) * m;
        }
    }

    // 0..1: how groomed the snow is (bilinear between grid points)
    // How much bare rock shows at a point (0..1), from the same map the
    // terrain is painted with (filled in by createMacroMaps)
    private rockMap: Float32Array | null = null;
    setRockMap(rock: Float32Array) { this.rockMap = rock; }
    rockAt(x: number, z: number): number {
        const map = this.rockMap;
        if (!map) return 0;
        const g = this.terrain;
        const fc = (x - g.minX) / g.spacing, fr = (z - g.minZ) / g.spacing;
        if (fc < 0 || fr < 0 || fc >= g.columns - 1 || fr >= g.rows - 1) return 0;
        const c = Math.floor(fc), r = Math.floor(fr), tc = fc - c, tr = fr - r;
        const i = r * g.columns + c, W = g.columns;
        return (map[i] * (1 - tc) + map[i + 1] * tc) * (1 - tr) + (map[i + W] * (1 - tc) + map[i + W + 1] * tc) * tr;
    }

    // The village: its streets and the ground between its houses are
    // trodden and cleared, not deep powder (no drifts, full walking
    // speed). Only the snow changes, not the shape of the land.
    markVillage(points: Point[], radius: number) {
        const g = this.terrain;
        const reach = Math.ceil(radius / g.spacing);
        for (const [x, z] of points) {
            const pc = (x - g.minX) / g.spacing, pr = (z - g.minZ) / g.spacing;
            for (let r = Math.max(0, Math.floor(pr) - reach); r <= Math.min(g.rows - 1, Math.ceil(pr) + reach); r++) {
                for (let c = Math.max(0, Math.floor(pc) - reach); c <= Math.min(g.columns - 1, Math.ceil(pc) + reach); c++) {
                    const d = Math.hypot(c - pc, r - pr) * g.spacing;
                    const amount = 1 - smoothStep((d - radius * 0.6) / (radius * 0.4));
                    const i = r * g.columns + c;
                    if (amount > this.groomedMask[i]) this.groomedMask[i] = amount;
                }
            }
        }
    }

    // Village streets are level across, like real roads cut into the
    // hillside: the ground under a street is brought to the height of its
    // middle (smoothed along it, so there are no bumps), and beside it
    // the hillside meets the road in a short bank (cut above, fill below).
    // Without this the streets lay on the slope like a painted stripe,
    // leaning sideways. Call before the terrain is built.
    levelStreets(streets: { points: Point[]; width: number }[]) {
        for (const street of streets) {
            const points = street.points;
            if (points.length < 2) continue;
            const along = [0];
            for (let i = 1; i < points.length; i++) {
                along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
            }
            const total = along[along.length - 1];
            if (total < 1) continue;
            // the ground along the middle, every STREET_STEP metres...
            const count = Math.floor(total / STREET_STEP) + 2;
            let heights = new Float32Array(count);
            let segment = 1;
            for (let k = 0; k < count; k++) {
                const d = Math.min(total, k * STREET_STEP);
                while (segment < points.length - 1 && along[segment] < d) segment++;
                const [ax, az] = points[segment - 1], [bx, bz] = points[segment];
                const f = Math.max(0, Math.min(1, (d - along[segment - 1]) / (along[segment] - along[segment - 1] || 1)));
                heights[k] = this.landHeight(ax + (bx - ax) * f, az + (bz - az) * f);
            }
            // ...smoothed along the street (ends kept where they are, so
            // streets that meet are at the same height)
            for (let pass = 0; pass < 3; pass++) {
                const next = new Float32Array(heights);
                for (let k = 1; k < count - 1; k++) {
                    const reach = Math.min(3, k, count - 1 - k);
                    let sum = 0;
                    for (let j = -reach; j <= reach; j++) sum += heights[k + j];
                    next[k] = sum / (2 * reach + 1);
                }
                heights = next;
            }
            const id = this.streetLines.length;
            const half = street.width / 2;
            this.streetLines.push({ points, along, heights, half });
            const reach = half + STREET_LEVEL_EDGE + STREET_BANK;
            for (let i = 1; i < points.length; i++) {
                const [ax, az] = points[i - 1], [bx, bz] = points[i];
                for (let cz = Math.floor((Math.min(az, bz) - reach) / STREET_CELL); cz <= Math.floor((Math.max(az, bz) + reach) / STREET_CELL); cz++) {
                    for (let cx = Math.floor((Math.min(ax, bx) - reach) / STREET_CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / STREET_CELL); cx++) {
                        const key = this.cellKey(cx, cz);
                        const list = this.streetCells.get(key);
                        if (list) list.push(id * 65536 + i); else this.streetCells.set(key, [id * 65536 + i]);
                    }
                }
            }
        }
    }

    private levelStreet(x: number, z: number, h: number): number {
        if (this.streetCells.size === 0) return h;
        const list = this.streetCells.get(this.cellKey(Math.floor(x / STREET_CELL), Math.floor(z / STREET_CELL)));
        if (!list) return h;
        let sum = 0, weights = 0, strongest = 0;
        for (const code of list) {
            const line = this.streetLines[Math.floor(code / 65536)];
            const i = code % 65536;
            const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i];
            const dx = bx - ax, dz = bz - az, length2 = dx * dx + dz * dz;
            if (length2 < 1e-6) continue;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
            const distance = Math.hypot(x - ax - dx * t, z - az - dz * t);
            const outside = distance - line.half - STREET_LEVEL_EDGE;
            if (outside >= STREET_BANK) continue;
            const weight = outside <= 0 ? 1 : 1 - smoothStep(outside / STREET_BANK);
            const d = (line.along[i - 1] + t * Math.sqrt(length2)) / STREET_STEP;
            const k = Math.min(line.heights.length - 2, Math.floor(d)), f = Math.min(1, d - k);
            const middle = line.heights[k] + (line.heights[k + 1] - line.heights[k]) * f;
            // (where streets overlap, the nearer one counts more)
            const share = weight * weight + 1e-4;
            sum += share * middle;
            weights += share;
            strongest = Math.max(strongest, weight);
        }
        return weights > 0 ? h + (sum / weights - h) * strongest : h;
    }

    // A sled run is built like a small mountain road: cut into the
    // hillside and filled where it dips, so it always runs downhill (no
    // flat stretch where a sled stalls; the top and the run-out at the
    // bottom ease off), level across on the straights, banked in the bends
    // (the outside raised, as steep as a sled at about 30 km/h needs), with
    // a rounded snow wall along both edges, higher on the outside of a
    // bend. Call before the terrain is built.
    gradeSledRun(points: Point[], half: number) {
        if (points.length < 2) return;
        const along = [0];
        for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
        const total = along[along.length - 1];
        const count = Math.floor(total / SLED_STEP) + 2;
        // the ground along the middle, and the run's direction, every SLED_STEP metres
        const ground = new Float32Array(count), heading = new Float32Array(count);
        let segment = 1;
        for (let k = 0; k < count; k++) {
            const d = Math.min(total, k * SLED_STEP);
            while (segment < points.length - 1 && along[segment] < d) segment++;
            const [ax, az] = points[segment - 1], [bx, bz] = points[segment];
            const f = Math.max(0, Math.min(1, (d - along[segment - 1]) / (along[segment] - along[segment - 1] || 1)));
            ground[k] = this.landHeight(ax + (bx - ax) * f, az + (bz - az) * f);
            heading[k] = Math.atan2(bx - ax, bz - az);
        }
        const smooth = (values: Float32Array, reach: number, passes: number, keepEnds: boolean): Float32Array => {
            let v: Float32Array = values;
            for (let pass = 0; pass < passes; pass++) {
                const next = new Float32Array(v);
                for (let k = keepEnds ? 1 : 0; k < count - (keepEnds ? 1 : 0); k++) {
                    const r = keepEnds ? Math.min(reach, k, count - 1 - k) : reach;
                    let sum = 0, n = 0;
                    for (let j = -r; j <= r; j++) { const i = k + j; if (i >= 0 && i < count) { sum += v[i]; n++; } }
                    next[k] = sum / n;
                }
                v = next;
            }
            return v;
        };
        // 1. the profile: the ground smoothed along the run (no humps or steps)
        const soft = smooth(ground, SLED_SMOOTH, 3, true);
        // 2. never flatter than the least grade: cut down through what's
        // in the way from the top, fill up what's too low from the bottom,
        // and take the middle of the two (still steep enough everywhere,
        // and as little digging and filling as that needs)
        const least = (k: number) => {
            const d = k * SLED_STEP;
            return SLED_MIN_GRADE * smoothStep(Math.min(d / SLED_EASE[0], (total - d) / SLED_EASE[1]));
        };
        const cut = new Float32Array(soft), fill = new Float32Array(soft);
        for (let k = 1; k < count; k++) cut[k] = Math.min(soft[k], cut[k - 1] - least(k) * SLED_STEP);
        for (let k = count - 2; k >= 0; k--) fill[k] = Math.max(soft[k], fill[k + 1] + least(k + 1) * SLED_STEP);
        let heights: Float32Array = new Float32Array(count);
        for (let k = 0; k < count; k++) heights[k] = (cut[k] + fill[k]) / 2;
        heights = smooth(heights, 2, 2, true);
        // 3. the banking: how sharply the run turns (radians per metre,
        // + = to the left), smoothed so the bank builds up into a bend
        const turning = new Float32Array(count);
        for (let k = 0; k < count; k++) {
            const a = heading[Math.max(0, k - 3)], b = heading[Math.min(count - 1, k + 3)];
            let change = b - a;
            change -= Math.round(change / (2 * Math.PI)) * 2 * Math.PI;
            turning[k] = change / ((Math.min(count - 1, k + 3) - Math.max(0, k - 3)) * SLED_STEP || 1);
        }
        const curve = smooth(turning, 4, 3, false);
        const bank = new Float32Array(count);
        for (let k = 0; k < count; k++) {
            const b = curve[k] * SLED_DESIGN_SPEED * SLED_DESIGN_SPEED / 9.81;
            // (none at the very top and in the run-out at the bottom, where
            // the line's last metres hook round to the rack)
            const ease = smoothStep(Math.min(k * SLED_STEP / 10, (total - k * SLED_STEP - 10) / 20));
            bank[k] = Math.max(-SLED_MAX_BANK, Math.min(SLED_MAX_BANK, b)) * ease;
        }

        // 4. where a ski piste covers the track (near Riffelberg), no snow
        // walls or banking across it: skiers would be thrown by them
        let shared: Float32Array = new Float32Array(count);
        segment = 1;
        for (let k = 0; k < count; k++) {
            const d = Math.min(total, k * SLED_STEP);
            while (segment < points.length - 1 && along[segment] < d) segment++;
            const [ax, az] = points[segment - 1], [bx, bz] = points[segment];
            const l = along[segment] - along[segment - 1] || 1;
            const f = Math.max(0, Math.min(1, (d - along[segment - 1]) / l));
            const x = ax + (bx - ax) * f, z = az + (bz - az) * f;
            const rx = -(bz - az) / l, rz = (bx - ax) / l;
            for (const o of [0, half * 0.7, -half * 0.7]) {
                const hit = this.pisteHit(x + rx * o, z + rz * o);
                if (hit && hit.shape.piste.difficulty !== 'sled') { shared[k] = 1; break; }
            }
        }
        shared = smooth(shared, 5, 2, false);
        const walls = new Float32Array(count);
        for (let k = 0; k < count; k++) {
            const open = 1 - Math.min(1, shared[k] * 2);
            walls[k] = open;
            bank[k] *= open;
        }

        const id = this.sledLines.length;
        this.sledLines.push({ points, along, heights, bank, walls, half });
        const reach = half + SLED_WALL_WIDTH + SLED_BANK;
        for (let i = 1; i < points.length; i++) {
            const [ax, az] = points[i - 1], [bx, bz] = points[i];
            for (let cz = Math.floor((Math.min(az, bz) - reach) / STREET_CELL); cz <= Math.floor((Math.max(az, bz) + reach) / STREET_CELL); cz++) {
                for (let cx = Math.floor((Math.min(ax, bx) - reach) / STREET_CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / STREET_CELL); cx++) {
                    const key = this.cellKey(cx, cz);
                    const list = this.sledCells.get(key);
                    if (list) list.push(id * 65536 + i); else this.sledCells.set(key, [id * 65536 + i]);
                }
            }
        }
        const dug = Math.max(...Array.from(heights, (h, k) => ground[k] - h));
        const filled = Math.max(...Array.from(heights, (h, k) => h - ground[k]));
        const open = walls.reduce((a, w) => a + (w > 0.5 ? 1 : 0), 0) / count;
        console.log(`ALPINE: sled run graded (${Math.round(total)} m, walls on ${Math.round(open * 100)}%, ${(heights[0] - heights[count - 1]).toFixed(0)} m down, cut up to ${dug.toFixed(1)} m, filled up to ${filled.toFixed(1)} m)`);
    }

    // The nearest piece of a sled run's line: which run, how far down
    // it, how far across (+ = right of travel); null if none is near
    private readonly sledSpot = { line: -1, along: 0, across: 0 };
    private sledNear(x: number, z: number): { line: number; along: number; across: number } | null {
        if (this.sledCells.size === 0) return null;
        const list = this.sledCells.get(this.cellKey(Math.floor(x / STREET_CELL), Math.floor(z / STREET_CELL)));
        if (!list) return null;
        let best = Infinity, bestLine = -1, bestAlong = 0, bestAcross = 0;
        for (const code of list) {
            const id = Math.floor(code / 65536), i = code % 65536;
            const line = this.sledLines[id];
            const [ax, az] = line.points[i - 1], [bx, bz] = line.points[i];
            const dx = bx - ax, dz = bz - az, length2 = dx * dx + dz * dz;
            if (length2 < 1e-6) continue;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
            const ex = x - ax - dx * t, ez = z - az - dz * t;
            const distance = Math.hypot(ex, ez);
            if (distance >= best) continue;
            const length = Math.sqrt(length2);
            best = distance;
            bestLine = id;
            bestAlong = line.along[i - 1] + t * length;
            // (the right of (dx, dz) is (-dz, dx))
            bestAcross = (ex * -dz + ez * dx) / length;
        }
        if (bestLine < 0) return null;
        const spot = this.sledSpot;
        spot.line = bestLine; spot.along = bestAlong; spot.across = bestAcross;
        return spot;
    }

    // How packed the snow is by a sled run (1 on the track and its walls,
    // fading over the bank): the groomed-snow map is on a 10 m grid,
    // too coarse for a 6 m track, which came out half powder (drifts on
    // it, and the sled ploughing as if in deep snow)
    private sledPacked(x: number, z: number): number {
        const spot = this.sledNear(x, z);
        if (!spot) return 0;
        const outside = Math.abs(spot.across) - this.sledLines[spot.line].half - SLED_WALL_WIDTH;
        return outside <= 0 ? 1 : 1 - smoothStep(outside / SLED_BANK);
    }

    // How groomed or packed the snow is (the groomers' map, and the sled runs)
    private packed(x: number, z: number): number {
        const groomed = this.groomedAmount(x, z);
        // (moguls: skied hard, packed)
        return groomed >= 1 ? 1 : Math.max(groomed, this.sledPacked(x, z), this.mogulRun(x, z));
    }

    // The sled run's surface here, from the nearest piece of its line
    private sledTrack(x: number, z: number, h: number): number {
        const spot = this.sledNear(x, z);
        if (!spot) return h;
        const bestLine = spot.line, bestAlong = spot.along, bestAcross = spot.across;
        const line = this.sledLines[bestLine];
        const outside = Math.abs(bestAcross) - line.half;
        if (outside >= SLED_WALL_WIDTH + SLED_BANK) return h;
        const d = bestAlong / SLED_STEP;
        const k = Math.min(line.heights.length - 2, Math.floor(d)), f = Math.min(1, d - k);
        const middle = line.heights[k] + (line.heights[k + 1] - line.heights[k]) * f;
        const bank = line.bank[k] + (line.bank[k + 1] - line.bank[k]) * f;
        // (a left bend, bank > 0, raises the right side: the outside)
        const across = Math.max(-line.half - SLED_WALL_WIDTH, Math.min(line.half + SLED_WALL_WIDTH, bestAcross));
        let track = middle + bank * across;
        // the snow walls: a rounded ridge just past each edge
        if (outside > -0.6) {
            const w = Math.max(0, Math.min(1, (outside + 0.6) / (SLED_WALL_WIDTH + 0.6)));
            const ridge = Math.sin(Math.PI * w) ** 2;
            const outer = bank * bestAcross > 0 ? Math.abs(bank) / SLED_MAX_BANK : 0;
            const walls = line.walls[k] + (line.walls[k + 1] - line.walls[k]) * f;
            track += ridge * (SLED_WALL + SLED_WALL_OUTSIDE * outer) * walls;
        }
        if (outside <= SLED_WALL_WIDTH) return track;
        // past the walls, the cut or fill meets the hillside
        const blend = smoothStep((outside - SLED_WALL_WIDTH) / SLED_BANK);
        return track + (h - track) * blend;
    }

    groomedAmount(x: number, z: number): number {
        const g = this.terrain;
        const fc = (x - g.minX) / g.spacing, fr = (z - g.minZ) / g.spacing;
        if (fc < 0 || fr < 0 || fc >= g.columns - 1 || fr >= g.rows - 1) return 0;
        const c = Math.floor(fc), r = Math.floor(fr), tc = fc - c, tr = fr - r;
        const m = this.groomedMask, i = r * g.columns + c;
        return (m[i] * (1 - tc) + m[i + 1] * tc) * (1 - tr) + (m[i + g.columns] * (1 - tc) + m[i + g.columns + 1] * tc) * tr;
    }

    // ---------- HEIGHT ----------

    // The big shape of the land (no small bumps)
    baseHeight(x: number, z: number): number {
        const h = gridHeight(this.terrain, x, z);
        if (!Number.isNaN(h)) return h;
        const far = gridHeight(this.resort.backdrop, x, z);
        return Number.isNaN(far) ? 0 : far;
    }

    // The satellite heights have one point every 10 m, which smooths
    // mountains into round blobs. Real slopes are carved by erosion into
    // rocky ribs and gullies, and open snowfields roll gently. This adds
    // that missing detail: "ridged" noise (sharp crests, rounded
    // hollows), strongest on steep ground, none on the groomed pistes.
    erosion(x: number, z: number): number {
        const offPiste = 1 - this.packed(x, z);
        if (offPiste <= 0) return 0;
        const [gx, gz] = this.gradient(x, z);
        const steep = smoothStep((Math.hypot(gx, gz) - 0.3) / 0.6);
        const n = this.noise;
        // (crests rounded off a little, so they never get steeper than
        // you can push up: sqrt(n² + k) instead of |n|)
        const ridged = (f: number, seed: number) => {
            const v = n.noise(x * f + seed, z * f - seed);
            const crest = 1 - Math.sqrt(v * v + 0.03);
            return crest * crest - 0.4;
        };
        const rolls = n.noise(x / 70 + 300, z / 70) * 1.4 + n.noise(x / 23 - 90, z / 23) * 0.4;
        const ribs = steep > 0 ? steep * (ridged(1 / 95, 11) * 9 + ridged(1 / 38, 57) * 2.6 + ridged(1 / 17, 91) * 0.6) : 0;
        return (rolls + ribs) * offPiste;
    }

    // The land: satellite heights plus erosion (what the terrain shows)
    landHeight(x: number, z: number): number {
        const base = this.baseHeight(x, z);
        const h = this.sledTrack(x, z, this.levelStreet(x, z, this.bench(x, z, base) + this.erosion(x, z)));
        // (a frozen lake: level, its bank blending into the hillside)
        const lake = this.lakes.length ? this.lakeHit(x, z) : null;
        return lake ? h + (lake.level - h) * lake.amount : h;
    }

    // How steep the satellite heights are (rise per metre east, south),
    // smoothly blended between the height points
    private gradient(x: number, z: number): [number, number] {
        const g = this.terrain, h = g.heights;
        const fc = (x - g.minX) / g.spacing, fr = (z - g.minZ) / g.spacing;
        if (fc < 1 || fr < 1 || fc >= g.columns - 2 || fr >= g.rows - 2) return [0, 0];
        const c = Math.floor(fc), r = Math.floor(fr), tc = fc - c, tr = fr - r;
        const W = g.columns, s2 = 2 * g.spacing;
        const gxAt = (i: number) => (h[i + 1] - h[i - 1]) / s2;
        const gzAt = (i: number) => (h[i + W] - h[i - W]) / s2;
        const i = r * W + c;
        const blend = (f: (i: number) => number) =>
            (f(i) * (1 - tc) + f(i + 1) * tc) * (1 - tr) + (f(i + W) * (1 - tc) + f(i + W + 1) * tc) * tr;
        return [blend(gxAt), blend(gzAt)];
    }

    // The snow surface as it is DRAWN up close: the terrain mesh has a
    // point every DRAWN_SPACING metres and flat triangles in between, so
    // small bumps between the points are cut off. (The physics uses the
    // smooth surfaceHeight(): skiing over flat facets would feel like
    // tiny steps. This is only for drawing people on top of the snow.)
    drawnHeight(x: number, z: number): number {
        // (on the moguls the squares nearby are fine enough to show them)
        if (this.moguls.length && this.mogulRun(x, z) > 0) return this.snowHeight(x, z);
        // (and on the kickers and ramps)
        if (this.fineAreas.length && this.inFineArea(x, z)) return this.snowHeight(x, z);
        const g = this.terrain;
        const fx = (x - g.minX) / DRAWN_SPACING, fz = (z - g.minZ) / DRAWN_SPACING;
        const i = Math.floor(fx), j = Math.floor(fz);
        const u = fx - i, v = fz - j;
        const x0 = g.minX + i * DRAWN_SPACING, z0 = g.minZ + j * DRAWN_SPACING;
        const b = this.snowHeight(x0 + DRAWN_SPACING, z0);
        const c = this.snowHeight(x0, z0 + DRAWN_SPACING);
        // (each square is split along the diagonal from b to c, as in resortTerrain.ts)
        if (u + v <= 1) {
            const a = this.snowHeight(x0, z0);
            return a + (b - a) * u + (c - a) * v;
        }
        const d = this.snowHeight(x0 + DRAWN_SPACING, z0 + DRAWN_SPACING);
        return d + (c - d) * (1 - u) + (b - d) * (1 - v);
    }

    // How far to raise a person so their skis are never inside the
    // drawn snow (0 where the drawn snow is lower than the real surface)
    drawnLift(x: number, z: number): number {
        return Math.max(0, this.drawnHeight(x, z) - this.surfaceHeight(x, z));
    }

    // Snow built up on top (a park's kickers): extra height at a point,
    // inside a box (so the rest of the mountain doesn't ask)
    private readonly builtUp: { minX: number; maxX: number; minZ: number; maxZ: number; height: (x: number, z: number) => number }[] = [];

    // (`fine`: something small and sharp, a kicker or a ramp: the terrain
    // draws it with points close together, see resortTerrain.ts)
    addSnow(shape: { minX: number; maxX: number; minZ: number; maxZ: number; height: (x: number, z: number) => number; fine?: boolean }) {
        this.builtUp.push(shape);
        if (shape.fine) this.fineAreas.push(shape);
    }
    readonly fineAreas: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];

    private inFineArea(x: number, z: number): boolean {
        for (const a of this.fineAreas) if (x >= a.minX && x <= a.maxX && z >= a.minZ && z <= a.maxZ) return true;
        return false;
    }

    // (public: the far-away terrain squares draw it too, so a big built
    // hill like the ski jump's doesn't vanish from a distance)
    builtAt(x: number, z: number): number {
        return this.builtUp.length ? this.built(x, z) : 0;
    }

    private built(x: number, z: number): number {
        let h = 0;
        for (const s of this.builtUp) {
            if (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) h += s.height(x, z);
        }
        return h;
    }

    // The snow surface: the land plus natural bumps off the piste
    // Something lying on the snow that you stand on (avalanche debris:
    // resort/resortAvalanche.ts), in metres; null = nothing
    extraHeight: ((x: number, z: number) => number) | null = null;

    // Built structures you ski on that aren't snow (the ski jump's
    // wooden in-run, high on its scaffold): part of the surface you stand
    // on, but not of the drawn terrain (it would pull the mountain up
    // into a thin wall under them). `top` is the deck's height at a
    // point, or -Infinity where it isn't.
    private readonly decks: { minX: number; maxX: number; minZ: number; maxZ: number; top: (x: number, z: number) => number }[] = [];

    addDeck(deck: { minX: number; maxX: number; minZ: number; maxZ: number; top: (x: number, z: number) => number }) {
        this.decks.push(deck);
    }

    deckTop(x: number, z: number): number {
        let top = -Infinity;
        for (const d of this.decks) {
            if (x >= d.minX && x <= d.maxX && z >= d.minZ && z <= d.maxZ) top = Math.max(top, d.top(x, z));
        }
        return top;
    }

    // What you stand on: the snow, or a deck above it
    surfaceHeight(x: number, z: number): number {
        const snow = this.snowHeight(x, z);
        return this.decks.length ? Math.max(snow, this.deckTop(x, z)) : snow;
    }

    // The snow alone (the drawn terrain). (`moguls`: how much of the
    // moguls to include: the far terrain squares, too coarse to show them,
    // leave them out)
    snowHeight(x: number, z: number, moguls = 1): number {
        let base = this.landHeight(x, z) + (this.builtUp.length ? this.built(x, z) : 0) + (this.extraHeight ? this.extraHeight(x, z) : 0);
        if (this.moguls.length && moguls > 0) base += this.mogulHeight(x, z) * moguls;
        // (no drifts on a frozen lake: the wind sweeps it flat)
        const powder = (1 - this.packed(x, z)) * (1 - this.lakeAmount(x, z));
        if (powder <= 0) return base;
        // wind-blown drifts and buried rocks (a few tens of cm)
        const bumps = this.noise.noise(x * 0.11, z * 0.11) * 0.28 + this.noise.noise(x * 0.27 + 40, z * 0.27) * 0.1;
        return base + bumps * powder;
    }

    // ---------- START ----------

    // Where to begin: the top of a lift with a view, facing down a piste
    // Your home (a property you bought): where the game starts, and where
    // "restart run" brings you back to (null: the resort's start)
    home: (() => { x: number; z: number; heading: number; onFoot?: boolean } | null) | null = null;
    // Still new to skiing (firstSteps.ts)? Then a gentle first run, where
    // the resort has one (BEGINNER_SPOTS)
    beginner: (() => boolean) | null = null;

    startPoint(): { x: number; z: number; heading: number; onFoot?: boolean } {
        const home = this.home?.();
        if (home) return home;
        const easy = BEGINNER_SPOTS[this.resort.slug];
        if (easy && this.beginner?.()) {
            // (facing along the run, not just the way it goes right here)
            const spot = this.skiSpotNear(easy.at[0], easy.at[1]);
            return { ...spot, heading: Math.atan2(easy.aim[0] - spot.x, easy.aim[1] - spot.z) * 180 / Math.PI };
        }
        const chosen = START_SPOTS[this.resort.slug];
        if (chosen) return this.skiSpotNear(chosen[0], chosen[1]);
        const lifts = this.resort.lifts.filter(l => !l.underground && l.type !== 'goods' && l.points.length > 1);
        const preferred = lifts.find(l => /rothorn/i.test(l.name) && l.type === 'cable_car') ??
            lifts.sort((a, b) => this.topOf(b)[2] - this.topOf(a)[2])[0];
        const [x, z] = preferred ? this.topOf(preferred) : [0, 0];
        return this.skiSpotNear(x, z);
    }

    // The nearest spot on a groomed piste (within 400 m), facing downhill,
    // with room around it: not in or right next to a building (lift
    // stations stand on the pistes), so you and the camera are outside
    skiSpotNear(x: number, z: number): { x: number; z: number; heading: number } {
        const buildings = this.buildingsNear(x, z, 500);
        let found = false, bx = x, bz = z;
        for (let r = 0; r <= 400 && !found; r += 5) {
            for (let a = 0; a < Math.PI * 2; a += r ? 0.1 : 7) {
                const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
                const hit = this.pisteHit(px, pz);
                if (hit && hit.coverage >= 1 && hit.shape.groomed && clearOf(buildings, px, pz, ROOM_AROUND)) {
                    found = true; bx = px; bz = pz; break;
                }
            }
        }
        return { x: bx, z: bz, heading: this.pisteHeading(bx, bz) };
    }

    // Which way to face: down the piste you're on (whichever way along it
    // goes downhill), or straight downhill off the pistes
    pisteHeading(x: number, z: number): number {
        const hit = this.pisteHit(x, z);
        if (hit && !hit.shape.piste.area) {
            let { dirX, dirZ } = hit;
            if (this.baseHeight(x + dirX * 15, z + dirZ * 15) > this.baseHeight(x - dirX * 15, z - dirZ * 15)) {
                dirX = -dirX; dirZ = -dirZ;
            }
            return Math.atan2(dirX, dirZ) * 180 / Math.PI;
        }
        return this.downhillHeading(x, z);
    }

    // Is this spot clear of buildings? (else: the nearest groomed spot that is)
    hasRoom(x: number, z: number): boolean {
        return clearOf(this.buildingsNear(x, z, ROOM_AROUND + 100), x, z, ROOM_AROUND);
    }

    // Buildings filed under the 100 m squares their outline touches
    private buildingGrid: Map<number, Point[][]> | null = null;

    private buildingsNear(x: number, z: number, radius: number): Point[][] {
        if (!this.buildingGrid) {
            this.buildingGrid = new Map();
            for (const { outline } of this.resort.buildings) {
                const keys = new Set(outline.map(([bx, bz]) => this.cellKey(Math.floor(bx / 100), Math.floor(bz / 100))));
                for (const key of keys) {
                    const list = this.buildingGrid.get(key);
                    if (list) list.push(outline); else this.buildingGrid.set(key, [outline]);
                }
            }
        }
        const found = new Set<Point[]>();
        for (let cz = Math.floor((z - radius) / 100); cz <= Math.floor((z + radius) / 100); cz++) {
            for (let cx = Math.floor((x - radius) / 100); cx <= Math.floor((x + radius) / 100); cx++) {
                for (const outline of this.buildingGrid.get(this.cellKey(cx, cz)) ?? []) found.add(outline);
            }
        }
        return [...found];
    }

    // Which way is straight downhill (degrees, the player's heading)
    downhillHeading(x: number, z: number): number {
        const downX = this.baseHeight(x - 5, z) - this.baseHeight(x + 5, z);
        const downZ = this.baseHeight(x, z - 5) - this.baseHeight(x, z + 5);
        return Math.atan2(downX, downZ) * 180 / Math.PI;
    }

    // [x, z, height] of a lift's top station (whichever end is higher)
    topOf(lift: Lift): [number, number, number] {
        const a = lift.points[0], b = lift.points[lift.points.length - 1];
        const ha = this.baseHeight(a[0], a[1]), hb = this.baseHeight(b[0], b[1]);
        return ha > hb ? [a[0], a[1], ha] : [b[0], b[1], hb];
    }

    // ---------- REGISTER ----------

    register() {
        const b = this.resort.bounds;
        const margin = 60;
        setGround({
            surfaceHeight: (x, z) => this.surfaceHeight(x, z),
            drawnLift: (x, z) => this.drawnLift(x, z),
            rockAt: (x, z) => this.rockAt(x, z),
            slopeAlong: (x, z, dirX, dirZ) =>
                // (rise per metre along the direction: negative = downhill,
                // the same as the classic mountain's slopeAlong)
                this.surfaceHeight(x + dirX * 0.5, z + dirZ * 0.5) - this.surfaceHeight(x - dirX * 0.5, z - dirZ * 0.5),
            // (a frozen lake's snow is wind-packed hard: it skis like a piste)
            offPisteAmount: (x, z) => (1 - this.packed(x, z)) * (1 - this.lakeAmount(x, z)),
            mogulAt: (x, z) => this.mogulAmount(x, z),
            pisteAt: (x, z) => {
                const hit = this.pisteHit(x, z);
                if (!hit || hit.coverage <= 0.5) return null;
                return (hit.shape.piste.area ? this.runIn(hit.shape, x, z).shape : hit.shape).info;
            },
            start: () => this.startPoint(),
            clampPosition: (x, z) => [
                Math.max(b.minX + margin, Math.min(b.maxX - margin, x)),
                Math.max(b.minZ + margin, Math.min(b.maxZ - margin, z))
            ],
            pastFinish: () => false,
            features: [],
            featureTop: () => 0,
            liftUpSide: 1,
            freeHeading: true,
            id: this.resort.slug,
            name: this.resort.name
        });
    }
}

// (wide slopes: findRuns)
const RUN_ON_SLOPE = 25;        // metres of a run on a slope, for it to go down it
const NAMED_SLOPE = 40;         // metres from a run, where a slope with a name of its own begins

// A piste area cut into 16 m squares: each well inside it, well outside
// it (3 m or more from its outline), or near the outline (EDGE: those
// points are worked out exactly)
const AREA_CELL = 16;
const OUTSIDE = 0, INSIDE = 1, EDGE = 2;
interface AreaGrid { minX: number; minZ: number; columns: number; cells: Uint8Array }
const areaGrids = new WeakMap<Point[], AreaGrid>();
function areaGrid(points: Point[], box: [number, number, number, number], feather = EDGE_FEATHER): AreaGrid {
    let grid = feather === EDGE_FEATHER ? areaGrids.get(points) : undefined;
    if (grid) return grid;
    const pad = feather + 1;
    const minX = box[0] - pad, minZ = box[1] - pad;
    const columns = Math.ceil((box[2] + pad - minX) / AREA_CELL) + 1, rows = Math.ceil((box[3] + pad - minZ) / AREA_CELL) + 1;
    const cells = new Uint8Array(columns * rows);
    // the squares the outline passes near (each piece's box, widened)
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [ax, az] = points[j], [bx, bz] = points[i];
        const c0 = Math.floor((Math.min(ax, bx) - pad - minX) / AREA_CELL), c1 = Math.floor((Math.max(ax, bx) + pad - minX) / AREA_CELL);
        const r0 = Math.floor((Math.min(az, bz) - pad - minZ) / AREA_CELL), r1 = Math.floor((Math.max(az, bz) + pad - minZ) / AREA_CELL);
        for (let r = Math.max(0, r0); r <= Math.min(rows - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(columns - 1, c1); c++) cells[r * columns + c] = EDGE;
    }
    // the rest are wholly on one side: their middle says which (one
    // sweep along each row: where it crosses the outline, in and out)
    const crossings: number[] = [];
    for (let r = 0; r < rows; r++) {
        const z = minZ + (r + 0.5) * AREA_CELL;
        crossings.length = 0;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const [xi, zi] = points[i], [xj, zj] = points[j];
            if ((zi > z) !== (zj > z)) crossings.push((xj - xi) * (z - zi) / (zj - zi) + xi);
        }
        crossings.sort((a, b) => a - b);
        let next = 0, inside = false;
        for (let c = 0; c < columns; c++) {
            const x = minX + (c + 0.5) * AREA_CELL;
            while (next < crossings.length && crossings[next] < x) { inside = !inside; next++; }
            const k = r * columns + c;
            if (cells[k] !== EDGE) cells[k] = inside ? INSIDE : OUTSIDE;
        }
    }
    grid = { minX, minZ, columns, cells };
    if (feather === EDGE_FEATHER) areaGrids.set(points, grid);
    return grid;
}

// The box round a piste area's outline (minX, minZ, maxX, maxZ), worked out once
const areaBoxes = new WeakMap<Point[], [number, number, number, number]>();
function areaBox(points: Point[]): [number, number, number, number] {
    let box = areaBoxes.get(points);
    if (!box) {
        box = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, z] of points) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); }
        areaBoxes.set(points, box);
    }
    return box;
}

export function smoothStep(t: number): number {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
}

// "Stafelalp 52", "Kelle", "Piste 7"... and with neither a name nor a
// number on the map, what it is: "Blue piste", "Ski route"
const UNNAMED: Record<Difficulty, string> = {
    green: 'Green piste', blue: 'Blue piste', red: 'Red piste', black: 'Black piste',
    park: 'Park run', route: 'Ski route', sled: 'Sled run'
};
function pisteLabel(piste: Piste): string {
    if (piste.name && piste.ref && !piste.name.includes(piste.ref)) return `${piste.name} ${piste.ref}`;
    if (piste.name) return piste.name;
    if (piste.ref) return `Piste ${piste.ref}`;
    return piste.groomed ? UNNAMED[DIFFICULTY_TO_COLOUR[piste.difficulty]] : 'Ski route';
}

// Hand-picked places to begin, per resort (else: the top of a big lift).
// Zermatt: the top of the Gornergrat railway (3089 m), skiing west
// towards Riffelberg with the Matterhorn straight ahead.
const START_SPOTS: Record<string, Point> = {
    zermatt: [4653, -2177]
};
// ...and for someone new to it, somewhere gentle. Zermatt: Easy Run 6 at
// Sunnegga (2,288 m), the resort's real beginners' run: wide, about 12 %
// on average and 24 % at its steepest (the Gornergrat's 36 starts at
// about 18 % and 29 %), with meadows rather than rocks beside it.
// About 230 m down it, past its first hairpin (from the very top, holding
// W takes you off it within 40 m), facing along its longest straight
// stretch: holding W alone keeps you on it for 300 m and more.
const BEGINNER_SPOTS: Record<string, { at: Point; aim: Point }> = {
    zermatt: { at: [3695, -5814], aim: [3464, -5677] }
};

// Metres of space wanted between you and any building when placed somewhere
const ROOM_AROUND = 18;

function clearOf(outlines: Point[][], x: number, z: number, room: number): boolean {
    for (const outline of outlines) {
        if (insidePolygon([x, z], outline)) return false;
        for (let i = 0; i < outline.length; i++) {
            const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
            const sx = bx - ax, sz = bz - az, lengthSq = sx * sx + sz * sz || 1;
            const t = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / lengthSq));
            if (Math.hypot(x - ax - sx * t, z - az - sz * t) < room) return false;
        }
    }
    return true;
}
