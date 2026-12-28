import * as pc from 'playcanvas';
import { SimplexNoise } from '../world/noise';
import type { ResortGround } from './resortGround.ts';
import { smoothStep } from './resortGround.ts';
import { lightAt, makeMapTexture, type LightMap } from './terrainLight.ts';

// --------------------------------------------------
// MOUNTAIN-WIDE TEXTURES ("macro maps")
//
// Far away, the terrain is drawn with few points (one every 40-160 m),
// which would make the mountains look smooth and blobby. These two
// pictures, one pixel per 10 m height point, are laid over the whole
// terrain so every ridge and gully shows at any distance:
//
//   normal map – which way the ground faces at each spot (for the light)
//   (alpha of both: the sky light and sunlight, from terrainLight.ts)
//   rock map   – red: how much bare rock shows (steep faces where snow
//                can't stick), green: how dark that rock is, blue: forest
//                (far away, where no trees are drawn, the ground is
//                tinted dark there instead)
// --------------------------------------------------

export interface MacroMaps {
    normal: pc.Texture;
    rock: pc.Texture;
    // the area they cover: minX, minZ, 1/width, 1/depth
    area: [number, number, number, number];
    // the sunlight that moves with the time of day (sunShadows.ts)
    sun?: { texture: pc.Texture; place: [number, number, number, number] };
}

export function createMacroMaps(ground: ResortGround, forest: Float32Array, light: LightMap): MacroMaps {
    const g = ground.resort.terrain;
    const { columns, rows, spacing } = g;
    // the land as the terrain shows it (with its erosion detail)
    const h = new Float32Array(g.heights.length);
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
            const i = r * columns + c;
            h[i] = g.heights[i] + ground.erosion(g.minX + c * spacing, g.minZ + r * spacing);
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
                rock *= 1 - ground.groomedAmount(x, z);
            }
            const darkness = smoothStep((noise.noise(x * 0.012, z * 0.012) + 0.2) / 0.8);
            rockPixels[i * 4] = Math.round(rock * 255);
            rockAmounts[i] = rock;
            rockPixels[i * 4 + 1] = Math.round(darkness * 255);
            rockPixels[i * 4 + 2] = Math.round(forest[i] * 255);
            rockPixels[i * 4 + 3] = Math.round(sun * 255);
        }
    }

    ground.setRockMap(rockAmounts);

    const texture = (name: string, pixels: Uint8Array) => makeMapTexture(name, columns, rows, pixels);

    return {
        normal: texture('Macro normal', normalPixels),
        rock: texture('Macro rock', rockPixels),
        area: [g.minX - spacing / 2, g.minZ - spacing / 2, 1 / (columns * spacing), 1 / (rows * spacing)]
    };
}
