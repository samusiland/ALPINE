// --------------------------------------------------
// SWISSTOPO SURVEY HEIGHTS
//
// The baker's ground heights come from satellites (Copernicus, 30 m):
// every ridge rounded off, the sharpest summits rebuilt by recipe. In
// Switzerland there's far better: swisstopo's own survey of the ground
// (swissALTI3D, measured from the air, about a metre accurate, free open
// data). This puts it into a baked resort:
//
//   node tools/resort/bake.ts zermatt      (first, if re-baking)
//   node tools/resort/survey.ts zermatt
//
// Every point of the terrain grid inside the survey's coverage (all of
// Switzerland and a little over the border) gets the surveyed height;
// outside it (Italy) the satellite heights stay, blended in over a
// couple of hundred metres so there's no step.
//
// The survey comes in 1 km squares (2 m apart); each square file also
// holds a copy at 4 m, and only that part is downloaded (range reads,
// cached in tools/resort/.cache): plenty for a 10 m terrain grid.
// --------------------------------------------------

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toLonLat } from '../../src/resort/geo.ts';
import { packHeights } from '../../src/resort/terrarium.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const cacheDir = join(here, '.cache');
const USER_AGENT = 'alpine-ski-game-resort-baker/0.1';
const STAC = 'https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items';
const BLEND = 200;                  // metres over which the survey fades into the satellite heights at its edge
const ATTRIBUTION = 'Elevation in Switzerland: swissALTI3D © swisstopo.';

const slug = process.argv[2];
if (!slug) {
    console.log('Usage: node tools/resort/survey.ts <resort>');
    process.exit(1);
}
mkdirSync(cacheDir, { recursive: true });
const outDir = join(root, 'public', 'resorts', slug);
const resortFile = join(outDir, 'resort.json');
const data = JSON.parse(readFileSync(resortFile, 'utf8'));
const grid = data.terrain as { minX: number; minZ: number; spacing: number; columns: number; rows: number; offset: number; scale: number; file: string; source?: string };
if (grid.source === 'swissalti3d') {
    console.log('This resort already has the survey heights: re-bake it first (node tools/resort/bake.ts ' + slug + ').');
    process.exit(1);
}
const origin = data.origin as { lat: number; lon: number };

// ---------- SWISS COORDINATES ----------
// WGS84 longitude/latitude -> Swiss LV95 east/north (swisstopo's
// approximate formulas: about a metre)
function toLV95(lon: number, lat: number): { e: number; n: number } {
    const p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
    return {
        e: 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l,
        n: 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p
    };
}

// ---------- DOWNLOADS (cached) ----------

async function cached(key: string, fetcher: () => Promise<Uint8Array>): Promise<Uint8Array> {
    const file = join(cacheDir, key.replace(/[^a-z0-9.-]/gi, '_'));
    if (existsSync(file)) return new Uint8Array(readFileSync(file));
    const bytes = await fetcher();
    writeFileSync(file, bytes);
    return bytes;
}

async function get(url: string, range?: [number, number]): Promise<Uint8Array> {
    for (let attempt = 0; ; attempt++) {
        try {
            const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
            if (range) headers.Range = `bytes=${range[0]}-${range[0] + range[1] - 1}`;
            const response = await fetch(url, { headers, signal: AbortSignal.timeout(60000) });
            if (response.ok) return new Uint8Array(await response.arrayBuffer());
            if (attempt >= 4) throw new Error(`${url}: HTTP ${response.status}`);
        } catch (error) {
            if (attempt >= 4) throw error;
        }
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
}

// The newest survey of every 1 km square in a box
async function listSquares(west: number, south: number, east: number, north: number): Promise<Map<string, string>> {
    const key = `swissalti3d-list-${west.toFixed(4)}-${south.toFixed(4)}-${east.toFixed(4)}-${north.toFixed(4)}.json`;
    const bytes = await cached(key, async () => {
        const all: { id: string; href: string }[] = [];
        let url: string | null = `${STAC}?bbox=${west},${south},${east},${north}&limit=100`;
        while (url) {
            const page = JSON.parse(new TextDecoder().decode(await get(url)));
            for (const f of page.features) {
                const asset = Object.values(f.assets as Record<string, { href: string }>).find(a => /_2_2056_5728\.tif$/.test(a.href));
                if (asset) all.push({ id: f.id, href: asset.href });
            }
            url = page.links?.find((l: { rel: string; href: string }) => l.rel === 'next')?.href ?? null;
            process.stdout.write(`\r  survey squares listed: ${all.length}`);
        }
        console.log('');
        return new TextEncoder().encode(JSON.stringify(all));
    });
    const list = JSON.parse(new TextDecoder().decode(bytes)) as { id: string; href: string }[];
    // id: swissalti3d_<year>_<E km>-<N km>: keep the newest year of each square
    const newest = new Map<string, { year: number; href: string }>();
    for (const { id, href } of list) {
        const m = /_(\d{4})_(\d{4})-(\d{4})$/.exec(id);
        if (!m) continue;
        const square = `${m[2]}-${m[3]}`, year = Number(m[1]);
        if ((newest.get(square)?.year ?? 0) < year) newest.set(square, { year, href });
    }
    return new Map([...newest].map(([k, v]) => [k, v.href]));
}

// ---------- READING A SQUARE (its 4 m copy) ----------

interface Square { size: number; heights: Float32Array }       // size x size, from the north-west corner

async function readSquare(href: string): Promise<Square | null> {
    const name = href.split('/').pop()!;
    const head = await cached(`swissalti3d-head-${name}`, () => get(href, [0, 65536]));
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const little = head[0] === 0x49;
    const u16 = (o: number) => view.getUint16(o, little), u32 = (o: number) => view.getUint32(o, little);
    // the image directories: the full 2 m picture first, then its smaller copies
    const ifds: Map<number, { type: number; count: number; at: number }>[] = [];
    for (let at = u32(4); at && at < head.length - 2 && ifds.length < 4;) {
        const n = u16(at), tags = new Map<number, { type: number; count: number; at: number }>();
        for (let i = 0; i < n; i++) {
            const e = at + 2 + i * 12;
            tags.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
        }
        ifds.push(tags);
        at = u32(at + 2 + n * 12);
    }
    // (the 4 m copy: the second; the first if there isn't one)
    const tags = ifds[1] ?? ifds[0];
    if (!tags) return null;
    const value = (tag: number, k = 0): number => {
        const t = tags.get(tag)!;
        const size = t.type === 3 ? 2 : 4;
        const inline = t.count * size <= 4;
        const at = inline ? t.at + k * size : u32(t.at) + k * size;
        return t.type === 3 ? u16(at) : u32(at);
    };
    const width = value(256), height = value(257);
    if (value(259) !== 5 || (tags.has(317) && value(317) !== 1)) throw new Error(`${name}: unexpected compression`);
    const tileW = value(322), tileH = value(323);
    const across = Math.ceil(width / tileW), down = Math.ceil(height / tileH);
    const heights = new Float32Array(width * height).fill(NaN);
    for (let ty = 0; ty < down; ty++) for (let tx = 0; tx < across; tx++) {
        const k = ty * across + tx;
        const offset = value(324, k), length = value(325, k);
        if (!length) continue;
        const bytes = await cached(`swissalti3d-${name}-${offset}-${length}`, () => get(href, [offset, length]));
        const raw = lzw(bytes, tileW * tileH * 4);
        const floats = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        for (let y = 0; y < tileH; y++) for (let x = 0; x < tileW; x++) {
            const gx = tx * tileW + x, gy = ty * tileH + y;
            if (gx >= width || gy >= height) continue;
            const v = floats.getFloat32((y * tileW + x) * 4, little);
            heights[gy * width + gx] = v > -1000 && v < 9000 ? v : NaN;      // (no data: -9999)
        }
    }
    if (width !== height) throw new Error(`${name}: not square`);
    return { size: width, heights };
}

// TIFF's LZW (most significant bit first, codes widening one early)
function lzw(input: Uint8Array, expected: number): Uint8Array {
    const out = new Uint8Array(expected);
    let o = 0, bit = 0, width = 9;
    const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), lengths = new Int32Array(4096);
    for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; lengths[i] = 1; }
    let next = 258, old = -1;
    const read = () => {
        let code = 0;
        for (let i = 0; i < width; i++) {
            const byte = input[(bit >> 3)] ?? 0;
            code = (code << 1) | ((byte >> (7 - (bit & 7))) & 1);
            bit++;
        }
        return code;
    };
    const write = (code: number) => {
        const length = lengths[code];
        let at = o + length - 1, c = code;
        while (c >= 0) { if (at < expected) out[at] = suffix[c]; at--; c = prefix[c]; }
        o += length;
    };
    const first = (code: number) => { let c = code; while (prefix[c] >= 0) c = prefix[c]; return suffix[c]; };
    while (bit + width <= input.length * 8) {
        const code = read();
        if (code === 257) break;                  // end
        if (code === 256) {                       // start again
            next = 258; width = 9;
            const c = read();
            if (c === 257) break;
            write(c);
            old = c;
            continue;
        }
        if (code < next) {
            write(code);
            if (old >= 0) { prefix[next] = old; suffix[next] = first(code); lengths[next] = lengths[old] + 1; next++; }
        } else {
            const s = first(old);
            prefix[next] = old; suffix[next] = s; lengths[next] = lengths[old] + 1; next++;
            write(code);
        }
        old = code;
        if (next + 1 >= 1 << width && width < 12) width++;
        if (o >= expected) break;
    }
    return out;
}

// ---------- PUT IT IN ----------

console.log(`Survey heights for ${data.name}`);
const { columns, rows, spacing, minX, minZ } = grid;
const old = new Uint16Array(readFileSync(join(outDir, grid.file)).buffer.slice(0));
if (old.length !== columns * rows) throw new Error('terrain file size does not match');
const heights = new Float32Array(columns * rows);
for (let i = 0; i < heights.length; i++) heights[i] = grid.offset + old[i] * grid.scale;

// which squares: the grid's corners in longitude/latitude
const corners = [[minX, minZ], [minX + (columns - 1) * spacing, minZ], [minX, minZ + (rows - 1) * spacing], [minX + (columns - 1) * spacing, minZ + (rows - 1) * spacing]]
    .map(([x, z]) => toLonLat(origin, x, z));
const west = Math.min(...corners.map(c => c.lon)), east = Math.max(...corners.map(c => c.lon));
const south = Math.min(...corners.map(c => c.lat)), north = Math.max(...corners.map(c => c.lat));
const squares = await listSquares(west, south, east, north);
console.log(`  ${squares.size} squares of survey cover the map`);

const loaded = new Map<string, Square | null>();
let done = 0;
const queue = [...squares.entries()];
await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
        const [key, href] = queue.shift()!;
        try {
            loaded.set(key, await readSquare(href));
        } catch (error) {
            console.log(`\n  ${key}: ${(error as Error).message}`);
            loaded.set(key, null);
        }
        done++;
        if (done % 10 === 0 || done === squares.size) process.stdout.write(`\r  squares read: ${done}/${squares.size}`);
    }
}));
console.log('');

// the survey's height at a point (NaN: not surveyed)
function surveyed(e: number, n: number): number {
    const key = `${Math.floor(e / 1000)}-${Math.floor(n / 1000)}`;
    const sq = loaded.get(key);
    if (!sq) return NaN;
    const step = 1000 / sq.size;
    // pixel centres: from the square's north-west corner
    const fx = (e - Math.floor(e / 1000) * 1000) / step - 0.5;
    const fy = (Math.floor(n / 1000) * 1000 + 1000 - n) / step - 0.5;
    const x0 = Math.max(0, Math.min(sq.size - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(sq.size - 2, Math.floor(fy)));
    const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
    const h = sq.heights, s = sq.size;
    const a = h[y0 * s + x0], b = h[y0 * s + x0 + 1], c = h[(y0 + 1) * s + x0], d = h[(y0 + 1) * s + x0 + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

// each grid point: the average of the survey over its 10 m square (a
// few samples), not just the one under its middle
const survey = new Float32Array(columns * rows).fill(NaN);
const offsets = [-0.3, 0, 0.3].map(k => k * spacing);
for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
        const x = minX + c * spacing, z = minZ + r * spacing;
        let sum = 0, n = 0;
        for (const dx of offsets) for (const dz of offsets) {
            const { lon, lat } = toLonLat(origin, x + dx, z + dz);
            const { e, n: nn } = toLV95(lon, lat);
            const v = surveyed(e, nn);
            if (!Number.isNaN(v)) { sum += v; n++; }
        }
        if (n === 9) survey[r * columns + c] = sum / n;
    }
    if (r % 200 === 0) process.stdout.write(`\r  sampling rows ${r}/${rows}`);
}
console.log('');

// how far each point is inside the surveyed area (metres, up to BLEND)
const inside = new Float32Array(columns * rows);
const far = BLEND / spacing;
for (let i = 0; i < inside.length; i++) inside[i] = Number.isNaN(survey[i]) ? 0 : far;
// (two sweeps: a chamfer distance)
for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
    const i = r * columns + c;
    if (!inside[i]) continue;
    let v = inside[i];
    if (c > 0) v = Math.min(v, inside[i - 1] + 1);
    if (r > 0) v = Math.min(v, inside[i - columns] + 1);
    if (c > 0 && r > 0) v = Math.min(v, inside[i - columns - 1] + 1.414);
    if (c < columns - 1 && r > 0) v = Math.min(v, inside[i - columns + 1] + 1.414);
    inside[i] = v;
}
for (let r = rows - 1; r >= 0; r--) for (let c = columns - 1; c >= 0; c--) {
    const i = r * columns + c;
    if (!inside[i]) continue;
    let v = inside[i];
    if (c < columns - 1) v = Math.min(v, inside[i + 1] + 1);
    if (r < rows - 1) v = Math.min(v, inside[i + columns] + 1);
    if (c < columns - 1 && r < rows - 1) v = Math.min(v, inside[i + columns + 1] + 1.414);
    if (c > 0 && r < rows - 1) v = Math.min(v, inside[i + columns - 1] + 1.414);
    inside[i] = v;
}
let covered = 0, maxChange = 0, sumChange = 0;
for (let i = 0; i < heights.length; i++) {
    if (!inside[i]) continue;
    const t = Math.min(1, inside[i] / far);
    const w = t * t * (3 - 2 * t);
    const before = heights[i];
    heights[i] = before * (1 - w) + survey[i] * w;
    covered++;
    maxChange = Math.max(maxChange, Math.abs(heights[i] - before));
    sumChange += Math.abs(heights[i] - before);
}
console.log(`  ${(covered / heights.length * 100).toFixed(1)}% of the map surveyed; heights changed by ${(sumChange / covered).toFixed(1)} m on average, ${maxChange.toFixed(0)} m at most`);

const packed = packHeights(heights);
writeFileSync(join(outDir, grid.file), new Uint8Array(packed.values.buffer));
grid.offset = packed.offset;
grid.scale = packed.scale;
grid.source = 'swissalti3d';
if (!String(data.attribution).includes('swisstopo')) data.attribution = `${data.attribution} ${ATTRIBUTION}`;
writeFileSync(resortFile, JSON.stringify(data));
console.log(`  written: ${grid.file} (heights ${packed.offset} m and up, ${packed.scale} m steps) and resort.json`);
