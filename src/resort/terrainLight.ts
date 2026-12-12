import * as pc from 'playcanvas';
import { app } from '../engine';
import type { MacroMaps } from './macroMaps.ts';

// --------------------------------------------------
// MOUNTAIN SHADOWS AND SKY LIGHT ("light map")
//
// The game's normal shadows only reach a few hundred metres. But in the
// real Alps whole valleys lie in the shadow of the peaks, and deep
// gullies get less light from the sky than open ridges. Both depend only
// on the mountains and the sun, so they are worked out once, when the
// resort loads, and stored in the spare (alpha) channel of the
// mountain-wide textures (macroMaps.ts):
//
//   sun   – sunlight: for each spot, walk towards the sun; if a mountain
//           is in the way it's in shadow. The edge is made soft the
//           further away the mountain is (the sun is a disc, not a point).
//   sky   – sky light: how open the spot is. Hollows, gullies and valley
//           floors see less of the sky than ridges and summits.
// --------------------------------------------------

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
    toSun: pc.Vec3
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

// For ground without macro maps (the distant backdrop): textures that
// only carry the light (sky in the normal map's alpha, sun in the rock
// map's alpha), the same places the terrain's macro maps carry it
export function lightOnlyMaps(light: LightMap): MacroMaps {
    const { columns, rows, spacing } = light;
    const normal = new Uint8Array(columns * rows * 4);
    const rock = new Uint8Array(columns * rows * 4);
    for (let i = 0; i < columns * rows; i++) {
        normal[i * 4] = 128; normal[i * 4 + 1] = 255; normal[i * 4 + 2] = 128; normal[i * 4 + 3] = light.sky[i];
        rock[i * 4 + 3] = light.sun[i];
    }
    return {
        normal: makeMapTexture('Backdrop light (sky)', columns, rows, normal),
        rock: makeMapTexture('Backdrop light (sun)', columns, rows, rock),
        area: [light.minX - spacing / 2, light.minZ - spacing / 2, 1 / (columns * spacing), 1 / (rows * spacing)]
    };
}

export function makeMapTexture(name: string, width: number, height: number, pixels: Uint8Array): pc.Texture {
    const texture = new pc.Texture(app.graphicsDevice, {
        name, width, height, format: pc.PIXELFORMAT_RGBA8, mipmaps: true,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, anisotropy: 8
    });
    texture.lock().set(pixels);
    texture.unlock();
    return texture;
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
