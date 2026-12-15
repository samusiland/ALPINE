import type * as pc from 'playcanvas';
import { seededRandom, layeredNoise, makeTexture, heightToNormalMap } from '../snowTextures';

// --------------------------------------------------
// ROCK
// Alpine rock (the Matterhorn is gneiss) is layered and breaks along
// cracks into big, uneven slabs (wider than tall, along the layers), which are broken again by finer
// fractures. This makes a square picture of that (9 m of rock), which
// repeats without seams:
//   - big slabs: the picture is split into cells around scattered points
//     ("Voronoi" cells), with wandering edges; each slab gets its own
//     tilted face and its own shade
//   - finer fractures inside the slabs, the rock's layers (bands across
//     it) and rough grain on top
//   - alpha holds the height, so the terrain shader can let snow settle
//     in the low spots first
// --------------------------------------------------

const SIZE = 512;

export interface RockTextures {
    color: pc.Texture;      // RGB colour (stored bright, squared in the shader), A = height
    normal: pc.Texture;
}

interface Cell { x: number; y: number; tiltX: number; tiltY: number; base: number; tone: number; warm: number }

// Scattered cell points, one per square of a cells x cells grid
function makeCells(cells: number, seed: number): Cell[] {
    const random = seededRandom(seed);
    const list: Cell[] = [];
    for (let i = 0; i < cells * cells; i++) {
        list.push({
            x: (i % cells + 0.05 + random() * 0.9) / cells,
            y: (Math.floor(i / cells) + 0.05 + random() * 0.9) / cells,
            tiltX: (random() - 0.5) * 3,
            tiltY: (random() - 0.5) * 3,
            base: random(),
            tone: random(),
            warm: random()
        });
    }
    return list;
}

// The nearest and second-nearest cell at (u, v), wrapping around
function nearestCells(cells: Cell[], count: number, u: number, v: number) {
    const cu = Math.floor(u * count), cv = Math.floor(v * count);
    let d1 = Infinity, d2 = Infinity, nearest = cells[0], dx1 = 0, dy1 = 0;
    for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
            const ci = (cu + i + count) % count, cj = (cv + j + count) % count;
            const p = cells[cj * count + ci];
            const dx = u - (p.x + (cu + i - ci) / count), dy = v - (p.y + (cv + j - cj) / count);
            const d = Math.hypot(dx, dy);
            if (d < d1) { d2 = d1; d1 = d; nearest = p; dx1 = dx; dy1 = dy; }
            else if (d < d2) d2 = d;
        }
    }
    return { nearest, edge: (d2 - d1) * count, dx: dx1, dy: dy1 };
}

export function createRockTextures(): RockTextures {
    const SLABS = 5, FRACTURES = 13;
    const slabs = makeCells(SLABS, 8117);
    const fractures = makeCells(FRACTURES, 8219);

    const grain = layeredNoise(SIZE, 9001, [24, 64, 128]);
    const rough = layeredNoise(SIZE, 9051, [4, 9, 18]);
    const stain = layeredNoise(SIZE, 9101, [3, 6]);
    const warpA = layeredNoise(SIZE, 9301, [5, 11, 23]);
    const warpB = layeredNoise(SIZE, 9401, [5, 11, 23]);

    const height = new Float32Array(SIZE * SIZE);
    const color = new Uint8ClampedArray(SIZE * SIZE * 4);

    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            const i = y * SIZE + x;
            // wandering crack lines: look the cells up at a wobbled spot
            const u = (x / SIZE + (warpA[i] - 0.5) * 0.12 + 1) % 1;
            const v = (y / SIZE + (warpB[i] - 0.5) * 0.12 + 1) % 1;
            // (the rock is bedded in layers: blocks wider than they are tall)
            const slab = nearestCells(slabs, SLABS, u, (v * 2) % 1);
            const frac = nearestCells(fractures, FRACTURES, (u + 0.37) % 1, (v * 2 + 0.21) % 1);

            const bigCrack = Math.max(0, 1 - slab.edge / 0.035) * (0.5 + rough[i]);
            const fineCrack = Math.max(0, 1 - frac.edge / 0.03) * 0.35 * grain[i];

            // the rock's layers: bands across, bent by the slabs' tilt
            const layers = Math.sin((v + slab.dy * 0.6 + rough[i] * 0.08) * Math.PI * 2 * 9) * 0.5 + 0.5;

            height[i] = slab.nearest.base * 0.6
                + (slab.dx * slab.nearest.tiltX + slab.dy * slab.nearest.tiltY) * 1.2
                + (frac.dx * frac.nearest.tiltX + frac.dy * frac.nearest.tiltY) * 0.25
                + rough[i] * 0.7 + grain[i] * 0.2 + layers * 0.05
                - bigCrack * bigCrack * 0.12 - fineCrack * fineCrack * 0.05;

            // grey gneiss: each slab a little different, some rusty, a
            // faint banding, darker cracks
            const tone = 0.74 + 0.4 * slab.nearest.tone + 0.16 * frac.nearest.tone
                + 0.25 * (grain[i] - 0.5) + 0.2 * (rough[i] - 0.5) + 0.06 * (layers - 0.5);
            const rust = Math.max(0, slab.nearest.warm - 0.7) * 2 + Math.max(0, stain[i] - 0.6) * 1.2;
            const shadow = 1 - bigCrack * 0.07 - fineCrack * 0.04;
            const c = i * 4;
            color[c] = (110 + 22 * rust) * tone * shadow;
            color[c + 1] = (110 + 8 * rust) * tone * shadow;
            color[c + 2] = (112 - 6 * rust) * tone * shadow;
        }
    }

    // height into alpha (0..255 over its own range)
    let low = Infinity, high = -Infinity;
    for (const h of height) { low = Math.min(low, h); high = Math.max(high, h); }
    for (let i = 0; i < height.length; i++) color[i * 4 + 3] = ((height[i] - low) / (high - low)) * 255;

    return {
        color: makeTexture(color, 'Rock Colour'),
        normal: makeTexture(heightToNormalMap(height, 5), 'Rock Normals')
    };
}
