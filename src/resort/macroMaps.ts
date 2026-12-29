import * as pc from 'playcanvas';
import type { ResortGround } from './resortGround.ts';
import { makeMapTexture } from './terrainLight.ts';
import type { MacroPixels } from './landMath.ts';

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
// (worked out in landMath.ts)
// --------------------------------------------------

export interface MacroMaps {
    normal: pc.Texture;
    rock: pc.Texture;
    // the area they cover: minX, minZ, 1/width, 1/depth
    area: [number, number, number, number];
    // the sunlight that moves with the time of day (sunShadows.ts)
    sun?: { texture: pc.Texture; place: [number, number, number, number] };
}

export function createMacroMaps(ground: ResortGround, pixels: MacroPixels): MacroMaps {
    const g = ground.resort.terrain;
    const { columns, rows, spacing } = g;
    ground.setRockMap(pixels.rockAmounts);      // (for the physics: skiing onto rock is a crash)

    const texture = (name: string, picture: Uint8Array) => makeMapTexture(name, columns, rows, picture);

    return {
        normal: texture('Macro normal', pixels.normal),
        rock: texture('Macro rock', pixels.rock),
        area: [g.minX - spacing / 2, g.minZ - spacing / 2, 1 / (columns * spacing), 1 / (rows * spacing)]
    };
}
