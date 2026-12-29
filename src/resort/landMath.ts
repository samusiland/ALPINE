import { SimplexNoise } from '../world/noise';

// --------------------------------------------------
// THE HEAVY SUMS ABOUT THE LAND
// How the mountains lie in the sun and under the sky, and the pictures of
// every ridge and rock face laid over the terrain (macroMaps.ts). Millions
// of points: while the world loads they are worked out by a helper on
// another processor core (landWorker.ts), so the lifts can be built
// meanwhile. So nothing in here may touch the game or the graphics.
// --------------------------------------------------

export const EROSION_SEED = 2026;

export interface HeightGrid { minX: number; minZ: number; spacing: number; columns: number; rows: number; heights: Float32Array }

export function smoothStep(t: number): number {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
}

// ---------- LIGHT (see terrainLight.ts) ----------

// The result: two values per point of a grid, 0..255
export interface LightMap extends LightBakeArea {
    sun: Uint8Array;
    sky: Uint8Array;
}

export interface LightBakeArea {
    minX: number;
    minZ: number;
    spacing: number;
    columns: number;
    rows: number;
}

const MAX_DISTANCE = 16000;     // metres to look towards the sun

export function bakeTerrainLight(
    area: LightBakeArea,
    heightAt: (x: number, z: number) => number,     // the ground (any point, NaN = nothing there)
    maxHeight: number,                              // the highest summit anywhere
    toSun: { x: number; y: number; z: number }
): LightMap {
    const { minX, minZ, spacing, columns, rows } = area;

    // the heights at the map's own points
    const heights = new Float32Array(columns * rows);
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            const h = heightAt(minX + c * spacing, minZ + r * spacing);
            heights[r * columns + c] = Number.isNaN(h) ? 0 : h;
        }
    }

    // towards the sun: across the map per metre, and up per metre
    const flat = Math.hypot(toSun.x, toSun.z);
    const stepX = toSun.x / flat, stepZ = toSun.z / flat;
    const rise = toSun.y / flat;

    const sunSeen = new Uint8Array(columns * rows);
    const skySeen = new Uint8Array(columns * rows);
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            const i = r * columns + c;
            const x = minX + c * spacing, z = minZ + r * spacing;
            const h0 = heights[i] + 2;
            let seen = 1;
            let t = spacing;
            while (t < MAX_DISTANCE) {
                const ray = h0 + t * rise;
                if (ray > maxHeight) break;                  // above every summit: in the sun
                const ground = heightAt(x + stepX * t, z + stepZ * t);
                if (!Number.isNaN(ground)) {
                    // soft edge: a few metres close by, tens of metres far away
                    const margin = (ray - ground) / (3 + t * 0.012);
                    seen = Math.min(seen, Math.max(0, Math.min(1, 0.5 + margin)));
                    if (seen <= 0) break;
                }
                t += Math.max(spacing * 0.75, t * 0.035);
            }
            sunSeen[i] = Math.round(seen * 255);
        }
    }

    // Sky light: compare each spot with the average height around it at
    // three distances (a quick "summed area table" makes averages cheap)
    const sums = new Float64Array((columns + 1) * (rows + 1));
    for (let r = 0; r < rows; r++) {
        let line = 0;
        for (let c = 0; c < columns; c++) {
            line += heights[r * columns + c];
            sums[(r + 1) * (columns + 1) + c + 1] = sums[r * (columns + 1) + c + 1] + line;
        }
    }
    const average = (c: number, r: number, radius: number) => {
        const c0 = Math.max(0, c - radius), c1 = Math.min(columns, c + radius + 1);
        const r0 = Math.max(0, r - radius), r1 = Math.min(rows, r + radius + 1);
        const W = columns + 1;
        const total = sums[r1 * W + c1] - sums[r0 * W + c1] - sums[r1 * W + c0] + sums[r0 * W + c0];
        return total / ((c1 - c0) * (r1 - r0));
    };
    const radii = [60, 200, 700].map(m => Math.max(1, Math.round(m / spacing)));
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            const i = r * columns + c;
            let hidden = 0;
            for (const radius of radii) {
                // how far below its surroundings, compared with their size
                hidden += Math.max(0, average(c, r, radius) - heights[i]) / (radius * spacing);
            }
            const sky = Math.max(0.3, 1 - hidden * 1.1);
            skySeen[i] = Math.round(sky * 255);
        }
    }

    return { ...area, sun: sunSeen, sky: skySeen };
}

// Sunlight and sky light (0..1) anywhere, blended from the nearest points
export function lightAt(light: LightMap, x: number, z: number): [number, number] {
    const fx = Math.max(0, Math.min(light.columns - 1.001, (x - light.minX) / light.spacing));
    const fz = Math.max(0, Math.min(light.rows - 1.001, (z - light.minZ) / light.spacing));
    const c = Math.floor(fx), r = Math.floor(fz), tx = fx - c, tz = fz - r;
    const i = r * light.columns + c, W = light.columns;
    const blend = (v: Uint8Array) =>
        ((v[i] * (1 - tx) + v[i + 1] * tx) * (1 - tz) + (v[i + W] * (1 - tx) + v[i + W + 1] * tx) * tz) / 255;
    return [blend(light.sun), blend(light.sky)];
}

// Height anywhere on a grid by blending its four nearest points
// (quick, for the bake); NaN outside the grid
export function gridSampler(grid: { minX: number; minZ: number; spacing: number; columns: number; rows: number; heights: Float32Array }) {
    const { minX, minZ, spacing, columns, rows, heights } = grid;
    return (x: number, z: number): number => {
        const fx = (x - minX) / spacing, fz = (z - minZ) / spacing;
        if (fx < 0 || fz < 0 || fx > columns - 1 || fz > rows - 1) return NaN;
        const c = Math.min(columns - 2, Math.floor(fx)), r = Math.min(rows - 2, Math.floor(fz));
        const tx = fx - c, tz = fz - r;
        const i = r * columns + c;
        const top = heights[i] + (heights[i + 1] - heights[i]) * tx;
        const bottom = heights[i + columns] + (heights[i + columns + 1] - heights[i + columns]) * tx;
        return top + (bottom - top) * tz;
    };
}

// ---------- EROSION ----------

// Which way the land slopes at a point, and how steeply
export function gradientAt(g: HeightGrid, x: number, z: number): [number, number] {
    const h = g.heights;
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

// The satellite heights have one point every 10 m, which smooths
// mountains into round blobs. Real slopes are carved by erosion into
// rocky ribs and gullies, and open snowfields roll gently. This adds
// that missing detail: "ridged" noise (sharp crests, rounded
// hollows), strongest on steep ground, none on the groomed pistes
// (`offPiste`: 0 on one .. 1).
export function erosionAt(n: SimplexNoise, g: HeightGrid, x: number, z: number, offPiste: number): number {
    if (offPiste <= 0) return 0;
    const [gx, gz] = gradientAt(g, x, z);
    const steep = smoothStep((Math.hypot(gx, gz) - 0.3) / 0.6);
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

// ---------- THE MOUNTAIN-WIDE PICTURES (see macroMaps.ts) ----------

export interface MacroPixels { normal: Uint8Array; rock: Uint8Array; rockAmounts: Float32Array }

// (`packed`: how groomed or packed the snow is at every height point,
// `groomed`: by the groomers alone, `forest`: how thick the trees are)
function macroPixels(g: HeightGrid, packed: Float32Array, groomed: Float32Array, forest: Float32Array, light: LightMap): MacroPixels {
    const { columns, rows, spacing } = g;
    // the land as the terrain shows it (with its erosion detail)
    const rough = new SimplexNoise(EROSION_SEED);
    const h = new Float32Array(g.heights.length);
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            const i = r * columns + c;
            h[i] = g.heights[i] + erosionAt(rough, g, g.minX + c * spacing, g.minZ + r * spacing, 1 - packed[i]);
        }
    }
    const noise = new SimplexNoise(5150);

    const normalPixels = new Uint8Array(columns * rows * 4);
    const rockPixels = new Uint8Array(columns * rows * 4);
    const rockAmounts = new Float32Array(columns * rows);    // (for the physics: skiing onto rock is a crash)
    const at = (c: number, r: number) => h[Math.min(rows - 1, Math.max(0, r)) * columns + Math.min(columns - 1, Math.max(0, c))];

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            const i = r * columns + c;
            const x = g.minX + c * spacing, z = g.minZ + r * spacing;
            const hx = at(c + 1, r) - at(c - 1, r);
            const hz = at(c, r + 1) - at(c, r - 1);
            let nx = -hx, ny = 2 * spacing, nz = -hz;
            const length = Math.hypot(nx, ny, nz);
            nx /= length; ny /= length; nz /= length;
            normalPixels[i * 4] = Math.round((nx * 0.5 + 0.5) * 255);
            normalPixels[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
            normalPixels[i * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
            const [sun, sky] = lightAt(light, x, z);
            normalPixels[i * 4 + 3] = Math.round(sky * 255);

            // Snow sticks up to about 40-50°: steeper faces show rock,
            // broken into outcrops and bands. Ridges (higher than their
            // surroundings) are blown clear by the wind more often.
            const ridge = Math.max(0, at(c, r) - (at(c - 3, r) + at(c + 3, r) + at(c, r - 3) + at(c, r + 3)) / 4) / 12;
            const blown = Math.min(0.08, ridge * 0.08);
            let rock = 0;
            // (only where it's steep enough for any rock at all: there are
            // millions of points here, and most of them are gentle snow)
            if (ny < 0.73 + 0.075 + blown) {
                const patchiness = noise.fractal(x * 0.004, z * 0.004, 4);
                rock = smoothStep((0.73 + 0.07 * patchiness + blown - ny) / 0.12);
            }
            if (rock > 0) {
                // Snow lies on the ledges: bands that follow the height
                // lines across the faces, broken up by gullies
                const band = Math.sin(at(c, r) * 0.09 + noise.noise(x * 0.008, z * 0.008) * 4);
                rock *= 1 - 0.35 * smoothStep((band - 0.55) / 0.3) * smoothStep((ny - 0.45) / 0.2);
                // never on a groomed piste
                rock *= 1 - groomed[i];
            }
            const darkness = smoothStep((noise.noise(x * 0.012, z * 0.012) + 0.2) / 0.8);
            rockPixels[i * 4] = Math.round(rock * 255);
            rockAmounts[i] = rock;
            rockPixels[i * 4 + 1] = Math.round(darkness * 255);
            rockPixels[i * 4 + 2] = Math.round(forest[i] * 255);
            rockPixels[i * 4 + 3] = Math.round(sun * 255);
        }
    }

    return { normal: normalPixels, rock: rockPixels, rockAmounts };
}

// ---------- ALL OF IT ----------

// Two jobs, each for a helper of its own: the detailed land (its light and
// its pictures) and the wide land around it (light only)
export interface LandJob {
    land: 'near';
    terrain: HeightGrid;
    backdrop: HeightGrid;
    packed: Float32Array;
    groomed: Float32Array;
    forest: Float32Array;
    highest: number;                // the highest summit anywhere
    toSun: { x: number; y: number; z: number };
}
export interface WideJob { land: 'wide'; backdrop: HeightGrid; highest: number; toSun: { x: number; y: number; z: number } }
export interface LandResult { light: LightMap; macro: MacroPixels }

const LIGHT_SPACING = 20;

// The land's height anywhere: the detailed map, and beyond it the wide one
export function heightSampler(terrain: HeightGrid, backdrop: HeightGrid) {
    const detailed = gridSampler(terrain), wide = gridSampler(backdrop);
    return {
        wide,
        heightAt: (x: number, z: number) => {
            const h = detailed(x, z);
            return Number.isNaN(h) ? wide(x, z) : h;
        }
    };
}

export function highestPoint(...grids: HeightGrid[]): number {
    let highest = 0;
    for (const g of grids) for (const h of g.heights) highest = Math.max(highest, h);
    return highest;
}

export function workOutLand(job: LandJob): LandResult {
    const t = job.terrain;
    const light = bakeTerrainLight({
        minX: t.minX, minZ: t.minZ, spacing: LIGHT_SPACING,
        columns: Math.floor((t.columns - 1) * t.spacing / LIGHT_SPACING) + 1,
        rows: Math.floor((t.rows - 1) * t.spacing / LIGHT_SPACING) + 1
    }, heightSampler(t, job.backdrop).heightAt, job.highest, job.toSun);
    return { light, macro: macroPixels(t, job.packed, job.groomed, job.forest, light) };
}

export function workOutWideLand(job: WideJob): LightMap {
    const b = job.backdrop;
    return bakeTerrainLight({
        minX: b.minX, minZ: b.minZ, spacing: b.spacing * 2,
        columns: Math.floor((b.columns - 1) / 2) + 1,
        rows: Math.floor((b.rows - 1) / 2) + 1
    }, gridSampler(b), job.highest, job.toSun);
}
