import * as pc from 'playcanvas';
import { app } from '../engine';
import type { MacroMaps } from './macroMaps.ts';
import type { LightMap } from './landMath.ts';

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
//
// (the sums themselves: bakeTerrainLight in landMath.ts)
// --------------------------------------------------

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
