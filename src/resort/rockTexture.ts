import type * as pc from 'playcanvas';
import { seededRandom, layeredNoise, makeTexture, heightToNormalMap } from '../snowTextures';

// --------------------------------------------------
// ROCK
// Alpine rock (the Matterhorn is gneiss) is layered ("foliated") and
// breaks into big, uneven blocks. Weathered, it's knobbly and rough, its
// layers show as thin, uneven ledges, and the cracks between the blocks
// come and go: some edges are open cracks, most are just a change of
// angle and shade. This makes a square picture of that (9 m of rock),
// which repeats without seams:
//   - knobbly relief: sharp-ridged noise ("ridged" noise), warped, with
//     rough and fine grain on top. (No blocks shaping it: tilted or raised
//     blocks always showed as a net of cells, paving or dried mud)
//   - broken cracks: along stretches of the edges of big blocks (cells
//     round scattered points, "Voronoi" cells, with wandering edges),
//     coming and going (a net of fine ones looked like paving too)
//   - the layers: thin ledges at uneven spacing, bent by the rock
//   - the colour: grey, darker in the cracks, rusty stains, varying
//     smoothly (no hard edges)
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
    const BLOCKS = 4;
    const blocks = makeCells(BLOCKS, 8117);

    const grain = layeredNoise(SIZE, 9001, [24, 64, 128]);
    const rough = layeredNoise(SIZE, 9051, [4, 9, 18]);
    const stain = layeredNoise(SIZE, 9101, [3, 6]);
    const warpA = layeredNoise(SIZE, 9301, [3, 7, 15]);
    const warpB = layeredNoise(SIZE, 9401, [3, 7, 15]);
    const knobA = layeredNoise(SIZE, 9501, [6, 13]);
    const knobB = layeredNoise(SIZE, 9601, [16, 34]);
    const crackMask = layeredNoise(SIZE, 9701, [5, 10]);
    const layerWarp = layeredNoise(SIZE, 9801, [2, 5]);

    const height = new Float32Array(SIZE * SIZE);
    const color = new Uint8ClampedArray(SIZE * SIZE * 4);
    // (ridged: sharp crests where the noise crosses its middle)
    const ridged = (n: number) => 1 - Math.abs(n * 2 - 1);

    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            const i = y * SIZE + x;
            // wandering edges: look the cells up at a wobbled spot
            const u = (x / SIZE + (warpA[i] - 0.5) * 0.22 + 1) % 1;
            const v = (y / SIZE + (warpB[i] - 0.5) * 0.22 + 1) % 1;
            // (bedded in layers: blocks wider than they are tall)
            const block = nearestCells(blocks, BLOCKS, u, (v * 2) % 1);

            // cracks: only where the mask lets them through, so they run a
            // way along an edge and stop; narrow, and not very deep
            const open = Math.max(0, (crackMask[i] - 0.6) * 6);
            const crack = Math.max(0, 1 - block.edge / 0.022) * Math.min(1, open);

            // the layers: thin ledges, unevenly spaced (the spacing itself
            // wanders), bent by the rock round them
            const lv = v * 7 + (layerWarp[i] - 0.5) * 3 + block.dy * 1.5;
            const band = lv - Math.floor(lv);
            const ledge = Math.pow(Math.max(0, 1 - Math.abs(band - 0.5) * 2), 6) * (0.4 + crackMask[i]);

            const knobs = ridged(knobA[i]) * 0.55 + ridged(knobB[i]) * 0.3;

            // the relief: knobs and roughness only. (Blocks shaping it, each
            // tilted or raised its own way, always showed as a net of cells,
            // like paving or dried mud, in the low sun: real weathered rock
            // reads as rough, knobbly and layered, its cracks broken)
            height[i] = knobs * 0.65 + rough[i] * 0.55 + grain[i] * 0.2 + ledge * 0.08
                - crack * 0.09;

            // grey gneiss: blocks a little different, lighter on the knobs,
            // darker down the cracks, rusty stains in places, a faint
            // banding along the layers
            const tone = 0.8 + 0.3 * (stain[(i + 104729) % height.length] - 0.5) + 0.1 * (warpA[i] - 0.5)
                + 0.22 * (grain[i] - 0.5) + 0.25 * (knobs - 0.4) + 0.05 * ledge;
            const rust = Math.max(0, stain[i] - 0.58) * 1.6;
            const shadow = 1 - crack * 0.25;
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
        normal: makeTexture(heightToNormalMap(height, 4), 'Rock Normals')
    };
}
