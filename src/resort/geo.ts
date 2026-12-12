import type { Origin, Point } from './types.ts';

// --------------------------------------------------
// FROM THE ROUND EARTH TO A FLAT GAME MAP
//
// Over a few tens of kilometres the Earth is flat enough: one degree of
// latitude is always ~111 km, one degree of longitude gets shorter
// towards the poles (by cos(latitude)).
// --------------------------------------------------

const EARTH_RADIUS = 6371008.8;
const DEG = Math.PI / 180;

// Longitude/latitude -> metres east (x) and south (z) of the origin
export function toLocal(origin: Origin, lon: number, lat: number): Point {
    const x = (lon - origin.lon) * DEG * EARTH_RADIUS * Math.cos(origin.lat * DEG);
    const z = -(lat - origin.lat) * DEG * EARTH_RADIUS;
    return [x, z];
}

export function toLonLat(origin: Origin, x: number, z: number): { lon: number; lat: number } {
    return {
        lon: origin.lon + x / (EARTH_RADIUS * Math.cos(origin.lat * DEG)) / DEG,
        lat: origin.lat - z / EARTH_RADIUS / DEG
    };
}

// ---------- MAP TILES ----------
// Web maps cut the world into 256x256 pixel squares ("tiles"). At zoom z
// the whole world is 2^z tiles wide. These give the position on that
// grid, in pixels, of a longitude/latitude (Web Mercator).

export function worldPixel(lon: number, lat: number, zoom: number): { px: number; py: number } {
    const size = 256 * 2 ** zoom;
    const sin = Math.sin(lat * DEG);
    return {
        px: (lon + 180) / 360 * size,
        py: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size
    };
}

// Metres covered by one pixel at a latitude and zoom
export function metresPerPixel(lat: number, zoom: number): number {
    return 2 * Math.PI * EARTH_RADIUS * Math.cos(lat * DEG) / (256 * 2 ** zoom);
}
