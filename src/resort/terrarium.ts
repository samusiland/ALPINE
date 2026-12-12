import type { Origin } from './types.ts';
import { toLonLat, worldPixel } from './geo.ts';

// --------------------------------------------------
// REAL GROUND HEIGHTS
//
// Height data comes as "Terrarium" map tiles: ordinary PNG pictures
// where each pixel's colour IS a height:
//     height (m) = red * 256 + green + blue / 256 - 32768
// They are free, cover the whole world, and need no account.
// --------------------------------------------------

export const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

// RGBA pixels of one 256x256 tile
export type TileLoader = (zoom: number, x: number, y: number) => Promise<Uint8Array>;

export interface GridRequest {
    origin: Origin;
    minX: number;
    minZ: number;
    spacing: number;
    columns: number;
    rows: number;
    zoom: number;
}

// Samples heights on a regular grid of game-map points
export async function sampleHeights(request: GridRequest, loadTile: TileLoader,
    progress?: (done: number, total: number) => void): Promise<Float32Array> {
    const { origin, minX, minZ, spacing, columns, rows, zoom } = request;

    // Which tiles are needed: the corners of the area (plus a pixel or two
    // for the smooth sampling below)
    const corners = [
        toLonLat(origin, minX, minZ),
        toLonLat(origin, minX + (columns - 1) * spacing, minZ + (rows - 1) * spacing)
    ];
    const a = worldPixel(corners[0].lon, corners[0].lat, zoom);
    const b = worldPixel(corners[1].lon, corners[1].lat, zoom);
    const firstTileX = Math.floor((Math.min(a.px, b.px) - 3) / 256);
    const lastTileX = Math.floor((Math.max(a.px, b.px) + 3) / 256);
    const firstTileY = Math.floor((Math.min(a.py, b.py) - 3) / 256);
    const lastTileY = Math.floor((Math.max(a.py, b.py) + 3) / 256);

    const tilesWide = lastTileX - firstTileX + 1;
    const tilesHigh = lastTileY - firstTileY + 1;
    const width = tilesWide * 256;
    const height = tilesHigh * 256;

    // Stitch the tiles into one big picture of heights
    const mosaic = new Float32Array(width * height);
    const total = tilesWide * tilesHigh;
    let done = 0;
    const jobs: Promise<void>[] = [];
    for (let ty = firstTileY; ty <= lastTileY; ty++) {
        for (let tx = firstTileX; tx <= lastTileX; tx++) {
            jobs.push(loadTile(zoom, tx, ty).then(rgba => {
                const offsetX = (tx - firstTileX) * 256;
                const offsetY = (ty - firstTileY) * 256;
                for (let y = 0; y < 256; y++) {
                    for (let x = 0; x < 256; x++) {
                        const i = (y * 256 + x) * 4;
                        mosaic[(offsetY + y) * width + offsetX + x] =
                            rgba[i] * 256 + rgba[i + 1] + rgba[i + 2] / 256 - 32768;
                    }
                }
                progress?.(++done, total);
            }));
        }
    }
    await Promise.all(jobs);

    // Smooth (bicubic) sampling: slopes come out even, without the
    // creases simple straight-line blending leaves between pixels
    const at = (x: number, y: number) =>
        mosaic[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))];
    const cubic = (p0: number, p1: number, p2: number, p3: number, t: number) =>
        p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));

    const heights = new Float32Array(columns * rows);
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            const { lon, lat } = toLonLat(origin, minX + column * spacing, minZ + row * spacing);
            const p = worldPixel(lon, lat, zoom);
            // (pixel centres are at +0.5)
            const fx = p.px - firstTileX * 256 - 0.5;
            const fy = p.py - firstTileY * 256 - 0.5;
            const ix = Math.floor(fx), iy = Math.floor(fy);
            const tx = fx - ix, ty = fy - iy;
            const rowsOf4 = [-1, 0, 1, 2].map(dy =>
                cubic(at(ix - 1, iy + dy), at(ix, iy + dy), at(ix + 1, iy + dy), at(ix + 2, iy + dy), tx));
            heights[row * columns + column] = cubic(rowsOf4[0], rowsOf4[1], rowsOf4[2], rowsOf4[3], ty);
        }
    }
    return heights;
}

// Packs heights into whole numbers (half the size of floats)
export function packHeights(heights: Float32Array): { values: Uint16Array; offset: number; scale: number } {
    let min = Infinity, max = -Infinity;
    for (const h of heights) { if (h < min) min = h; if (h > max) max = h; }
    const offset = Math.floor(min) - 1;
    // the finest step that still fits the whole range (at least 1 cm)
    const scale = Math.max(0.01, Math.ceil((max + 1 - offset) / 65535 * 1000) / 1000);
    const values = new Uint16Array(heights.length);
    for (let i = 0; i < heights.length; i++) {
        values[i] = Math.max(0, Math.min(65535, Math.round((heights[i] - offset) / scale)));
    }
    return { values, offset, scale };
}

// Samples any height source (longitude, latitude -> metres) on a grid
export function sampleGrid(request: Omit<GridRequest, 'zoom'>, heightAt: (lon: number, lat: number) => number): Float32Array {
    const { origin, minX, minZ, spacing, columns, rows } = request;
    const heights = new Float32Array(columns * rows);
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            const { lon, lat } = toLonLat(origin, minX + column * spacing, minZ + row * spacing);
            heights[row * columns + column] = heightAt(lon, lat);
        }
    }
    return heights;
}

