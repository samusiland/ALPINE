import type { HeightGrid, ResortData } from './types.ts';

// --------------------------------------------------
// LOADING A BAKED RESORT
// Reads public/resorts/<name>/ (made by tools/resort/bake.ts).
// --------------------------------------------------

export interface LoadedGrid extends HeightGrid {
    heights: Float32Array;
}

export interface LoadedResort extends Omit<ResortData, 'terrain' | 'backdrop'> {
    slug: string;
    terrain: LoadedGrid;
    backdrop: LoadedGrid;
}

async function fetchOk(url: string): Promise<Response> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response;
}

async function loadGrid(base: string, grid: HeightGrid): Promise<LoadedGrid> {
    const buffer = await (await fetchOk(base + grid.file)).arrayBuffer();
    const values = new Uint16Array(buffer);
    if (values.length !== grid.columns * grid.rows) throw new Error(`${grid.file} has the wrong size`);
    const heights = new Float32Array(values.length);
    for (let i = 0; i < values.length; i++) heights[i] = grid.offset + values[i] * grid.scale;
    return { ...grid, heights };
}

export async function loadResort(slug: string, onProgress: (text: string) => void): Promise<LoadedResort> {
    const base = `${import.meta.env.BASE_URL}resorts/${encodeURIComponent(slug)}/`;
    onProgress('Downloading the resort map');
    const response = await fetch(base + 'resort.json');
    if (!response.ok) throw new Error(`no resort called "${slug}" (make it with: node tools/resort/bake.ts ${slug})`);
    const data = await response.json() as ResortData;
    onProgress(`Downloading the mountains of ${data.name}`);
    const [terrain, backdrop] = await Promise.all([loadGrid(base, data.terrain), loadGrid(base, data.backdrop)]);
    return { ...data, slug, terrain, backdrop };
}

// Smooth (bicubic) height from a grid; NaN outside it
export function gridHeight(grid: LoadedGrid, x: number, z: number): number {
    const fc = (x - grid.minX) / grid.spacing;
    const fr = (z - grid.minZ) / grid.spacing;
    if (fc < 0 || fr < 0 || fc > grid.columns - 1 || fr > grid.rows - 1) return NaN;
    const c = Math.floor(fc), r = Math.floor(fr);
    const tc = fc - c, tr = fr - r;
    const h = grid.heights, cols = grid.columns;
    const maxC = cols - 1, maxR = grid.rows - 1;
    // Catmull-Rom weights
    const w = (t: number, out: number[]) => {
        const t2 = t * t, t3 = t2 * t;
        out[0] = -0.5 * t3 + t2 - 0.5 * t;
        out[1] = 1.5 * t3 - 2.5 * t2 + 1;
        out[2] = -1.5 * t3 + 2 * t2 + 0.5 * t;
        out[3] = 0.5 * t3 - 0.5 * t2;
    };
    w(tc, wc);
    w(tr, wr);
    let sum = 0;
    for (let j = 0; j < 4; j++) {
        const row = Math.min(maxR, Math.max(0, r - 1 + j)) * cols;
        let line = 0;
        for (let i = 0; i < 4; i++) line += wc[i] * h[row + Math.min(maxC, Math.max(0, c - 1 + i))];
        sum += wr[j] * line;
    }
    return sum;
}
const wc = [0, 0, 0, 0], wr = [0, 0, 0, 0];
