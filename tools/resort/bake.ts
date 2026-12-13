// --------------------------------------------------
// RESORT BAKER
//
// Downloads a real ski resort and saves it into the game:
//
//   node tools/resort/bake.ts zermatt
//
// It fetches
//   - ground heights (free "Terrarium" elevation tiles)
//   - pistes, lifts, forests, glaciers, lakes, buildings and peaks
//     (OpenStreetMap, through the Overpass API)
// and writes public/resorts/<slug>/ : resort.json + height files, plus
// preview.png, a map picture to check everything lines up.
//
// Downloads are cached in tools/resort/.cache so re-baking is fast.
// --------------------------------------------------

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { decodePng, encodePng } from './png.ts';
import { RESORTS, type Summit, type SummitFace } from './resorts.ts';
import { toLocal, metresPerPixel } from '../../src/resort/geo.ts';
import { sampleHeights, sampleGrid, packHeights, TERRARIUM_URL } from '../../src/resort/terrarium.ts';
import { loadCopernicus } from '../../src/resort/copernicus.ts';
import { SimplexNoise } from '../../src/world/noise.ts';
import { overpassQuery, parseOverpass, railStopQuery, parseRailStops, OVERPASS_SERVERS } from '../../src/resort/osm.ts';
import type { HeightGrid, ResortData, Point, Origin } from '../../src/resort/types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const cacheDir = join(here, '.cache');
// A plain name for the servers' logs (no personal details)
const USER_AGENT = 'alpine-ski-game-resort-baker/0.1';

const slug = process.argv[2];
const resort = RESORTS[slug];
if (!resort) {
    console.log(`Usage: node tools/resort/bake.ts <resort>\nKnown resorts: ${Object.keys(RESORTS).join(', ')}`);
    process.exit(1);
}

mkdirSync(cacheDir, { recursive: true });
const outDir = join(root, 'public', 'resorts', slug);
mkdirSync(outDir, { recursive: true });

const { south, west, north, east } = resort.box;
const origin: Origin = { lat: (south + north) / 2, lon: (west + east) / 2 };

// ---------- DOWNLOADS (cached) ----------

async function cachedFetch(key: string, fetcher: () => Promise<Uint8Array>): Promise<Uint8Array> {
    const file = join(cacheDir, key.replace(/[^a-z0-9.-]/gi, '_'));
    if (existsSync(file)) return new Uint8Array(readFileSync(file));
    const data = await fetcher();
    writeFileSync(file, data);
    return data;
}

async function loadTile(zoom: number, x: number, y: number): Promise<Uint8Array> {
    const png = await cachedFetch(`terrarium-${zoom}-${x}-${y}.png`, async () => {
        for (let attempt = 0; ; attempt++) {
            const response = await fetch(`${TERRARIUM_URL}/${zoom}/${x}/${y}.png`, { headers: { 'User-Agent': USER_AGENT } });
            if (response.ok) return new Uint8Array(await response.arrayBuffer());
            if (attempt >= 3) throw new Error(`height tile ${zoom}/${x}/${y}: HTTP ${response.status}`);
            await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
        }
    });
    return decodePng(png).rgba;
}

// Part of a file on the web (cached)
async function readRange(url: string, offset: number, length: number): Promise<Uint8Array> {
    return cachedFetch(`range-${hash(url)}-${offset}-${length}`, async () => {
        for (let attempt = 0; ; attempt++) {
            const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Range: `bytes=${offset}-${offset + length - 1}` } });
            if (response.ok) return new Uint8Array(await response.arrayBuffer());
            if (attempt >= 3) throw new Error(`${url}: HTTP ${response.status}`);
            await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
        }
    });
}

async function loadOsm(): Promise<{ elements: never[] }> {
    return askOverpass(overpassQuery(resort.box), 'osm');
}

// (the railway stops: their own question, cached on their own)
async function loadRailStops(): Promise<{ elements: never[] }> {
    return askOverpass(railStopQuery(resort.box), 'osm-stops');
}

async function askOverpass(query: string, name: string): Promise<{ elements: never[] }> {
    const bytes = await cachedFetch(`${name}-${slug}-${hash(query)}.json`, async () => {
        for (let round = 0; round < 5; round++) for (const server of OVERPASS_SERVERS) {
            if (round > 0 && server === OVERPASS_SERVERS[0]) {
                console.log(`  all busy: waiting ${20 * round} s before round ${round + 1} ...`);
                await new Promise(r => setTimeout(r, 20000 * round));
            }
            try {
                console.log(`  asking ${server} ...`);
                const response = await fetch(server, {
                    method: 'POST',
                    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: 'data=' + encodeURIComponent(query),
                    signal: AbortSignal.timeout(240000)
                });
                const text = await response.text();
                if (response.ok && text.trimStart().startsWith('{')) return new TextEncoder().encode(text);
                console.log(`  ... failed (HTTP ${response.status}${response.ok ? ': ' + text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120) : ''})`);
            } catch (error) {
                console.log(`  ... failed (${(error as Error).message})`);
            }
        }
        throw new Error('every Overpass server failed: try again in a few minutes');
    });
    return JSON.parse(new TextDecoder().decode(bytes));
}

function hash(text: string): string {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
}

// ---------- HEIGHT GRIDS ----------

async function bakeGrid(name: string, box: { south: number; west: number; north: number; east: number },
    spacing: number, zoom: number): Promise<{ grid: HeightGrid; heights: Float32Array }> {
    const [minX, maxZ] = toLocal(origin, box.west, box.south);
    const [maxX, minZ] = toLocal(origin, box.east, box.north);
    const grid0 = {
        minX: Math.floor(minX / spacing) * spacing,
        minZ: Math.floor(minZ / spacing) * spacing,
        spacing
    };
    const columns = Math.floor((maxX - grid0.minX) / spacing) + 1;
    const rows = Math.floor((maxZ - grid0.minZ) / spacing) + 1;
    console.log(`${name}: ${columns} x ${rows} points, ${spacing} m apart (${zoom === 0 ? 'Copernicus 30 m' : `tiles at ${metresPerPixel(origin.lat, zoom).toFixed(1)} m/pixel`})`);

    let lastShown = 0;
    const progress = (done: number, total: number) => {
        if (done === total || Date.now() - lastShown > 2000) {
            lastShown = Date.now();
            console.log(`  height blocks ${done}/${total}`);
        }
    };
    let heights: Float32Array;
    if (zoom === 0) {
        // Copernicus 30 m satellite heights
        const heightAt = await loadCopernicus(box, readRange, async data => inflateSync(data), progress);
        heights = sampleGrid({ origin, ...grid0, columns, rows }, heightAt);
    } else {
        heights = await sampleHeights({ origin, ...grid0, columns, rows, zoom }, loadTile, progress);
    }
    const packed = packHeights(heights);
    const file = `${name}.bin`;
    writeFileSync(join(outDir, file), new Uint8Array(packed.values.buffer));
    return { grid: { ...grid0, columns, rows, offset: packed.offset, scale: packed.scale, file }, heights };
}

// ---------- PREVIEW PICTURE ----------
// Shaded relief with forests, glaciers, pistes and lifts drawn on top:
// compare it with the official piste map / satellite view.

function preview(data: ResortData, heights: Float32Array) {
    const g = data.terrain;
    const scale = 2;            // grid points per preview pixel
    const width = Math.floor(g.columns / scale), height = Math.floor(g.rows / scale);
    const rgb = new Uint8Array(width * height * 3);
    const h = (c: number, r: number) => heights[Math.min(g.rows - 1, r) * g.columns + Math.min(g.columns - 1, c)];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const c = x * scale, r = y * scale;
            const dx = (h(c + 1, r) - h(Math.max(0, c - 1), r)) / (2 * g.spacing);
            const dz = (h(c, r + 1) - h(c, Math.max(0, r - 1))) / (2 * g.spacing);
            // light from the north-west
            const shade = Math.max(0, Math.min(1, 0.75 - (dx - dz) * 0.6));
            const elevation = Math.min(1, Math.max(0, (h(c, r) - 1500) / 2600));
            const v = 90 + 165 * shade;
            const i = (y * width + x) * 3;
            rgb[i] = v * (0.85 + 0.15 * elevation);
            rgb[i + 1] = v * (0.88 + 0.12 * elevation);
            rgb[i + 2] = v;
        }
    }
    const toPixel = ([x, z]: Point) => [(x - g.minX) / g.spacing / scale, (z - g.minZ) / g.spacing / scale];
    const plot = (px: number, py: number, color: number[], alpha = 1) => {
        const x = Math.round(px), y = Math.round(py);
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        const i = (y * width + x) * 3;
        for (let k = 0; k < 3; k++) rgb[i + k] = rgb[i + k] * (1 - alpha) + color[k] * alpha;
    };
    const drawLine = (points: Point[], color: number[], thick = 0) => {
        for (let i = 1; i < points.length; i++) {
            const [ax, ay] = toPixel(points[i - 1]);
            const [bx, by] = toPixel(points[i]);
            const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1;
            for (let s = 0; s <= steps; s++) {
                const t = s / steps;
                for (let ox = -thick; ox <= thick; ox++)
                    for (let oy = -thick; oy <= thick; oy++) plot(ax + (bx - ax) * t + ox, ay + (by - ay) * t + oy, color);
            }
        }
    };
    const fill = (outline: Point[], color: number[], alpha: number) => {
        const pts = outline.map(toPixel);
        let minY = Infinity, maxY = -Infinity;
        for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
        for (let y = Math.max(0, Math.ceil(minY)); y <= Math.min(height - 1, maxY); y++) {
            const xs: number[] = [];
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const [x1, y1] = pts[i], [x2, y2] = pts[j];
                if ((y1 > y) !== (y2 > y)) xs.push(x1 + (y - y1) / (y2 - y1) * (x2 - x1));
            }
            xs.sort((a, b) => a - b);
            for (let k = 0; k + 1 < xs.length; k += 2)
                for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(width - 1, xs[k + 1]); x++) plot(x, y, color, alpha);
        }
    };
    for (const f of data.forests) fill(f.outer, [40, 90, 45], 0.45);
    for (const f of data.glaciers) fill(f.outer, [200, 235, 255], 0.5);
    for (const f of data.water) fill(f.outer, [40, 110, 200], 0.8);
    for (const b of data.buildings) fill(b.outline, [120, 60, 40], 0.9);
    const colors: Record<string, number[]> = {
        novice: [40, 170, 60], easy: [30, 90, 230], intermediate: [220, 30, 30], advanced: [10, 10, 10],
        expert: [10, 10, 10], freeride: [230, 140, 20], unknown: [160, 60, 200]
    };
    for (const p of data.pistes) {
        if (p.area) fill(p.points, colors[p.difficulty], 0.35);
        else drawLine(p.points, colors[p.difficulty], p.groomed ? 1 : 0);
    }
    for (const l of data.lifts) drawLine(l.points, l.underground ? [120, 120, 120] : [255, 220, 0], 0);
    for (const p of data.peaks) for (let a = 0; a < 6.3; a += 0.4) {
        const [x, y] = toPixel(p.point);
        plot(x + Math.cos(a) * 3, y + Math.sin(a) * 3, [255, 0, 255]);
    }
    writeFileSync(join(outDir, 'preview.png'), encodePng(width, height, rgb));
}

// ---------- BAKE ----------

const round = (p: Point): Point => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];

console.log(`Baking ${resort.name} ...`);
const started = Date.now();

const terrain = await bakeGrid('terrain', resort.box, resort.spacing, resort.zoom);
const backdrop = await bakeGrid('backdrop', resort.backdropBox, resort.backdropSpacing, resort.backdropZoom);

console.log('OpenStreetMap:');
const features = parseOverpass(await loadOsm(), origin);
const railStops = parseRailStops(await loadRailStops(), origin);
fixSummits(terrain.grid, terrain.heights);
// (the heights changed: write them again)
{
    const packed = packHeights(terrain.heights);
    terrain.grid.offset = packed.offset;
    terrain.grid.scale = packed.scale;
    writeFileSync(join(outDir, terrain.grid.file), new Uint8Array(packed.values.buffer));
}

// ---------- SUMMITS ----------
// Satellites can't measure the steepest rock spires well, so the data
// is too low and blurry there. Each named peak from OpenStreetMap (which
// has its real height) is raised back up; summits listed in the recipe
// are rebuilt with their real shape.
function fixSummits(grid: HeightGrid, heights: Float32Array) {
    const rockNoise = new SimplexNoise(4478);
    const at = (c: number, r: number) => heights[r * grid.columns + c];
    const smooth = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

    for (const peak of features.peaks) {
        if (!peak.height) continue;
        const pc = (peak.point[0] - grid.minX) / grid.spacing, pr = (peak.point[1] - grid.minZ) / grid.spacing;
        if (pc < 2 || pr < 2 || pc > grid.columns - 3 || pr > grid.rows - 3) continue;
        // the highest measured point near the summit
        let measured = -Infinity;
        for (let r = Math.round(pr) - 3; r <= Math.round(pr) + 3; r++)
            for (let c = Math.round(pc) - 3; c <= Math.round(pc) + 3; c++)
                if (r >= 0 && c >= 0 && r < grid.rows && c < grid.columns) measured = Math.max(measured, at(c, r));
        const missing = peak.height - measured;
        const recipe = resort.summits?.find(s => s.name === peak.name);
        if (!recipe && missing < 15) continue;

        if (!recipe) {
            // Lift the ground around the summit by a smooth bump: the
            // real ridges and faces keep their shape, just higher
            const radius = Math.max(60, missing * 1.6);
            const reach = Math.ceil(radius * 2 / grid.spacing);
            for (let r = Math.max(0, Math.floor(pr) - reach); r <= Math.min(grid.rows - 1, Math.ceil(pr) + reach); r++) {
                for (let c = Math.max(0, Math.floor(pc) - reach); c <= Math.min(grid.columns - 1, Math.ceil(pc) + reach); c++) {
                    const d = Math.hypot(c - pc, r - pr) * grid.spacing / radius;
                    if (d < 2) heights[r * grid.columns + c] += missing * Math.exp(-d * d * 1.6);
                }
            }
            console.log(`  summit ${peak.name}: ${Math.round(measured)} -> ${peak.height} m`);
            continue;
        }

        if (Array.isArray(recipe.faces)) {
            shapeSummit(grid, heights, peak.height, pc, pr, recipe, recipe.faces);
            console.log(`  summit ${peak.name}: ${Math.round(measured)} -> ${peak.height} m (rebuilt from its faces)`);
            continue;
        }

        // Rebuilt summit: a pyramid of `faces` rock faces
        const rotation = recipe.rotation * Math.PI / 180;
        const sector = (2 * Math.PI) / (recipe.faces as number);
        const reach = Math.ceil(recipe.outer * 1.5 / grid.spacing) + 1;
        for (let r = Math.max(0, Math.floor(pr) - reach); r <= Math.min(grid.rows - 1, Math.ceil(pr) + reach); r++) {
            for (let c = Math.max(0, Math.floor(pc) - reach); c <= Math.min(grid.columns - 1, Math.ceil(pc) + reach); c++) {
                const dx = (c - pc) * grid.spacing, dz = (r - pr) * grid.spacing;
                const distance = Math.hypot(dx, dz);
                // distance from the top measured straight down the nearest
                // face (the ridges are where two faces meet)
                const angle = Math.atan2(dx, -dz) - rotation;     // 0 = north
                const fromFace = ((angle % sector) + sector * 1.5) % sector - sector / 2;
                // (slightly rounded ridges, not knife edges)
                const along = distance * (Math.cos(fromFace) * 0.92 + 0.08);
                if (along > recipe.outer) continue;
                // steeper near the top, easing off lower down
                const drop = recipe.slope * along * (1.25 - 0.35 * smooth(along / recipe.outer));
                // rock: gullies and buttresses running down the faces
                // (broad enough to show on the 10 m grid)
                const gully = rockNoise.ridged(dx * 0.006, dz * 0.006, 3) * 30;
                const shaped = peak.height - drop - gully * smooth(along / 60);
                // fully rebuilt near the top, blending into the real
                // (measured) ground further down
                const weight = 1 - smooth((along - recipe.inner) / (recipe.outer - recipe.inner));
                const i = r * grid.columns + c;
                heights[i] += (shaped - heights[i]) * weight;
            }
        }
        console.log(`  summit ${peak.name}: ${Math.round(measured)} -> ${peak.height} m (rebuilt)`);
    }
}

// A summit built from its real faces: each face is a slope of rock with
// its own direction and steepness, and the height anywhere is the lowest
// of them (so ridges form where two faces meet, as on a real mountain).
// The top is steeper (the horn), leans over a little, and can be a short
// ridge; layered rock makes bands of ledges where snow lies.
function shapeSummit(grid: HeightGrid, heights: Float32Array, top: number, pc: number, pr: number,
    recipe: Summit, faces: SummitFace[]) {
    const smooth = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
    const noise = new SimplexNoise(4478);
    // azimuth (degrees from north, clockwise) -> direction in x (east) / z (south)
    const direction = (azimuth: number) => {
        const a = azimuth * Math.PI / 180;
        return { x: Math.sin(a), z: -Math.cos(a) };
    };
    const normals = faces.map(f => direction(f.azimuth));
    // the summit ridge: from the top to its other end
    const ridgeDir = recipe.summitRidge ? direction(recipe.summitRidge.azimuth) : { x: 0, z: 0 };
    const ridgeLength = recipe.summitRidge?.metres ?? 0;
    // how far out a face starts: it must not cut into the summit ridge
    const offsets = normals.map(n => Math.max(0, (n.x * ridgeDir.x + n.z * ridgeDir.z) * ridgeLength));
    const steepTop = recipe.steepTop ?? 0;
    const lean = recipe.lean ? direction(recipe.lean.azimuth) : { x: 0, z: 0 };
    const leanMetres = recipe.lean?.metres ?? 0;

    // height below the top, at a point (dx, dz) from it
    const drop = (dx: number, dz: number) => {
        let deepest = 0, across = 0;
        faces.forEach((face, i) => {
            const out = Math.max(0, dx * normals[i].x + dz * normals[i].z - offsets[i]);
            // steeper over the top `steepTop` metres (the horn: up to
            // twice as steep at the very top)
            const extra = steepTop > 0 ? 1.0 * steepTop * (1 - Math.exp(-out / steepTop)) : 0;
            const d = face.slope * (out + extra);
            if (d > deepest) { deepest = d; across = out; }
        });
        return { deepest, across };
    };

    const reach = Math.ceil(recipe.outer * 1.6 / grid.spacing) + 1;
    for (let r = Math.max(0, Math.floor(pr) - reach); r <= Math.min(grid.rows - 1, Math.ceil(pr) + reach); r++) {
        for (let c = Math.max(0, Math.floor(pc) - reach); c <= Math.min(grid.columns - 1, Math.ceil(pc) + reach); c++) {
            let dx = (c - pc) * grid.spacing, dz = (r - pr) * grid.spacing;
            // the horn leans over: near the top, the faces are measured
            // from a top moved that way (how near: from a first guess)
            const first = drop(dx, dz).deepest;
            const leaning = leanMetres * (1 - smooth(first / 380));
            dx -= lean.x * leaning; dz -= lean.z * leaning;
            const { deepest, across } = drop(dx, dz);
            if (across > recipe.outer) continue;
            let h = top - deepest;
            // gullies down the faces below the horn (not on the ridges)
            h -= noise.ridged(dx * 0.005, dz * 0.005, 3) * 14 * smooth((across - 120) / 200);
            // shoulders: steps on the ridges
            for (const s of recipe.shoulders ?? []) {
                const d = direction(s.azimuth);
                const along = dx * d.x + dz * d.z, side = dx * d.z - dz * d.x;
                h += s.height * Math.exp(-(((along - s.distance) / s.width) ** 2)) * Math.exp(-((side / (s.width * 0.7)) ** 2));
            }
            // ledges: the layered rock steps, so some bands are less steep
            // (snow sticks there) and others steeper (bare rock); broken
            // up and wavy, not neat stripes
            if (recipe.ledges) {
                const wobble = noise.noise(dx * 0.0025, dz * 0.0025) * 0.9 + noise.noise(dx * 0.011, dz * 0.011) * 0.25;
                const u = (h + 0.06 * dx) / recipe.ledges + wobble;
                const strength = 0.3 * (0.4 + 0.6 * smooth((noise.noise(dx * 0.006 + 40, dz * 0.006) + 0.2) / 0.8));
                h -= strength * recipe.ledges / (2 * Math.PI) * Math.sin(2 * Math.PI * u) * smooth(across / 60);
            }
            const weight = 1 - smooth((across - recipe.inner) / (recipe.outer - recipe.inner));
            const i = r * grid.columns + c;
            heights[i] += (h - heights[i]) * weight;
        }
    }
}

const bounds = (() => {
    const [minX, maxZ] = toLocal(origin, west, south);
    const [maxX, minZ] = toLocal(origin, east, north);
    return { minX, minZ, maxX, maxZ };
})();

const data: ResortData = {
    name: resort.name,
    origin,
    bounds,
    terrain: terrain.grid,
    backdrop: backdrop.grid,
    pistes: features.pistes.map(p => ({ ...p, points: p.points.map(round) })),
    lifts: features.lifts.map(l => ({ ...l, points: l.points.map(round) })),
    stations: features.stations.map(s => ({ ...s, outline: s.outline.map(round), point: round(s.point) })),
    peaks: features.peaks.map(p => ({ ...p, point: round(p.point) })),
    railStops: railStops.map(s => ({ ...s, point: round(s.point) })),
    forests: features.forests.map(f => ({ outer: f.outer.map(round), holes: f.holes.map(h => h.map(round)) })),
    glaciers: features.glaciers.map(f => ({ outer: f.outer.map(round), holes: f.holes.map(h => h.map(round)) })),
    water: features.water.map(f => ({ outer: f.outer.map(round), holes: f.holes.map(h => h.map(round)) })),
    buildings: features.buildings.map(b => ({ ...b, outline: b.outline.map(round) })),
    attribution: 'Map data © OpenStreetMap contributors (ODbL). Elevation: Mapzen Terrarium tiles (SRTM, EU-DEM and others).'
};

writeFileSync(join(outDir, 'resort.json'), JSON.stringify(data));
preview(data, terrain.heights);

console.log(`pistes ${data.pistes.length}, lifts ${data.lifts.length}, stations ${data.stations.length}, railway stops ${railStops.length}, peaks ${data.peaks.length}, ` +
    `forests ${data.forests.length}, glaciers ${data.glaciers.length}, lakes ${data.water.length}, buildings ${data.buildings.length}`);
console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s -> public/resorts/${slug}/`);
