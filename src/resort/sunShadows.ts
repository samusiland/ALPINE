import * as pc from 'playcanvas';
import { app } from '../engine';
import { sunAt, sunDirection } from '../dayClock';
import type { LightBakeArea } from './terrainLight.ts';

// --------------------------------------------------
// MOUNTAIN SHADOWS THAT MOVE WITH THE SUN
// Which places the sun reaches (whole valleys lie in the shadow of the
// peaks, and the shadows swing round through the day) is worked out for
// "keyframes" every 15 minutes of game time. The terrain and the trees
// show a smooth blend between the last keyframe and the next one, so
// the shadows creep across the valleys as the sun moves.
//
// Working out one keyframe takes a few seconds, so the next one is done
// a little at a time in the background (a few milliseconds per frame)
// while the current pair is shown. They're kept in one texture per area:
// red = the keyframe before, green = the one after.
// --------------------------------------------------

export const KEY_MINUTES = 15;                  // game minutes between keyframes
const MAX_DISTANCE = 16000;                     // metres to look towards the sun
const BUDGET_MS = 4;                            // per frame for the next keyframe

export interface SunGrid {
    area: LightBakeArea;
    heightAt: (x: number, z: number) => number; // the ground (NaN = nothing there)
    first: Uint8Array;                          // the keyframe already worked out at the start
}

interface Area {
    grid: SunGrid;
    heights: Float32Array;
    before: Uint8Array;
    after: Uint8Array;
    pixels: Uint8Array;
    texture: pc.Texture;
    // where it is: minX, minZ, 1/width, 1/depth (for the shaders)
    place: [number, number, number, number];
}

export class SunShadows {
    private readonly areas: Area[];
    private readonly highest: number;
    private keyBefore: number;                  // game minutes (clockTotal) of the "before" keyframe
    private afterReady = false;
    private work: Generator<void, void, void> | null = null;
    private workKey = -1;
    private workResult: Uint8Array[] | null = null;

    constructor(grids: SunGrid[], highest: number, startKey: number) {
        this.highest = highest;
        this.keyBefore = startKey;
        this.areas = grids.map(grid => {
            const { minX, minZ, spacing, columns, rows } = grid.area;
            const heights = new Float32Array(columns * rows);
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < columns; c++) {
                    const h = grid.heightAt(minX + c * spacing, minZ + r * spacing);
                    heights[r * columns + c] = Number.isNaN(h) ? 0 : h;
                }
            }
            const pixels = new Uint8Array(columns * rows * 4);
            const texture = new pc.Texture(app.graphicsDevice, {
                name: 'Mountain sunlight', width: columns, height: rows, format: pc.PIXELFORMAT_RGBA8, mipmaps: true,
                addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE,
                minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR
            });
            const place: [number, number, number, number] = [minX - spacing / 2, minZ - spacing / 2, 1 / (columns * spacing), 1 / (rows * spacing)];
            return { grid, heights, before: grid.first.slice(), after: grid.first.slice(), pixels, texture, place };
        });
        this.upload();
    }

    // The texture and its place, for an area's materials (0 terrain, 1 backdrop)
    map(i: number): { texture: pc.Texture; place: [number, number, number, number] } {
        return { texture: this.areas[i].texture, place: this.areas[i].place };
    }

    // Every frame, with the clock (clockTotal): how far between the two
    // keyframes (0..1), working on the next one meanwhile
    update(now: number, jumped = false): number {
        if (jumped) this.restart(Math.floor(now / KEY_MINUTES) * KEY_MINUTES);
        // too far from the pair (the clock jumped): start again here, at once
        if (now < this.keyBefore || now > this.keyBefore + 3 * KEY_MINUTES) {
            this.restart(Math.floor(now / KEY_MINUTES) * KEY_MINUTES);
        }
        // past the "after" keyframe and it's ready: move on to the next pair
        if (now >= this.keyBefore + KEY_MINUTES && this.afterReady) {
            this.keyBefore += KEY_MINUTES;
            for (const a of this.areas) a.before.set(a.after);
            this.afterReady = false;
            this.upload();
        }
        // working out the next one
        const wanted = this.keyBefore + KEY_MINUTES;
        if (!this.afterReady) {
            if (this.workKey !== wanted) {
                this.workKey = wanted;
                this.work = this.bake(wanted);
            }
            const end = performance.now() + BUDGET_MS;
            while (this.work && performance.now() < end) {
                if (this.work.next().done) {
                    this.work = null;
                    this.areas.forEach((a, i) => a.after.set(this.workResult![i]));
                    this.afterReady = true;
                    this.upload();
                }
            }
        }
        return this.afterReady ? Math.max(0, Math.min(1, (now - this.keyBefore) / KEY_MINUTES)) : 0;
    }

    // Everything again for a new time (after skipping ahead): the first
    // keyframe straight away (a short pause), the next in the background
    restart(key: number) {
        this.keyBefore = key;
        const work = this.bake(key);
        while (!work.next().done) { /* all of it now */ }
        this.areas.forEach((a, i) => { a.before.set(this.workResult![i]); a.after.set(a.before); });
        this.afterReady = false;
        this.work = null;
        this.workKey = -1;
        this.upload();
    }

    // One keyframe for every area, a row at a time
    private *bake(key: number): Generator<void, void, void> {
        const result = this.areas.map(a => new Uint8Array(a.heights.length));
        // (a peak 4,000 m up still sees the sun 2° below the horizon:
        // the last of it lights only the summits, the alpenglow)
        const night = sunAt(key % 1440).elevation < -2.2;
        if (!night) {
            const [sx, sy, sz] = sunDirection(key % 1440);
            const flat = Math.hypot(sx, sz) || 1;
            const stepX = sx / flat, stepZ = sz / flat, rise = sy / flat;
            for (let k = 0; k < this.areas.length; k++) {
                const { grid, heights } = this.areas[k];
                const { minX, minZ, spacing, columns, rows } = grid.area;
                const out = result[k];
                for (let r = 0; r < rows; r++) {
                    for (let c = 0; c < columns; c++) {
                        const i = r * columns + c;
                        const x = minX + c * spacing, z = minZ + r * spacing;
                        const h0 = heights[i] + 2;
                        let seen = 1;
                        let t = spacing;
                        while (t < MAX_DISTANCE) {
                            const ray = h0 + t * rise;
                            if (ray > this.highest) break;
                            const ground = grid.heightAt(x + stepX * t, z + stepZ * t);
                            if (!Number.isNaN(ground)) {
                                const margin = (ray - ground) / (3 + t * 0.012);
                                seen = Math.min(seen, Math.max(0, Math.min(1, 0.5 + margin)));
                                if (seen <= 0) break;
                            }
                            t += Math.max(spacing * 0.75, t * 0.035);
                        }
                        out[i] = Math.round(seen * 255);
                    }
                    yield;
                }
            }
        }
        this.workResult = result;
    }

    private upload() {
        for (const a of this.areas) {
            const p = a.pixels;
            for (let i = 0; i < a.before.length; i++) {
                p[i * 4] = a.before[i];
                p[i * 4 + 1] = a.after[i];
            }
            a.texture.lock().set(p);
            a.texture.unlock();
        }
    }
}
