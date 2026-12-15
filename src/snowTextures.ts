import * as pc from 'playcanvas';
import { app } from './engine';

// --------------------------------------------------
// SNOW TEXTURES
//
// Each snow surface gets two textures:
//   - a colour texture (what colour the snow is)
//   - a NORMAL MAP: tells the lighting which way every tiny bit of the
//     surface faces. That's what makes groomer ridges catch the sunlight
//     on one side and fall into shadow on the other, without needing
//     millions of real triangles.
//
// Textures are "tileable": the right edge matches the left edge, so they
// can repeat across the mountain without visible seams.
// --------------------------------------------------

const TEXTURE_SIZE = 512;

// Seeded random numbers, so textures are the same every time
export function seededRandom(seed: number) {
    return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

// Smooth random pattern that wraps around at the edges.
// `cells` = how many blobs across the texture.
export function tileableNoise(size: number, cells: number, seed: number): Float32Array {
    const random = seededRandom(seed);
    const grid = new Float32Array(cells * cells);
    for (let i = 0; i < grid.length; i++) grid[i] = random();

    const out = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const gx = (x / size) * cells;
            const gy = (y / size) * cells;
            const x0 = Math.floor(gx), y0 = Math.floor(gy);
            const fx = gx - x0, fy = gy - y0;
            const sx = fx * fx * (3 - 2 * fx);
            const sy = fy * fy * (3 - 2 * fy);

            const x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
            const a = grid[y0 * cells + x0], b = grid[y0 * cells + x1];
            const c = grid[y1 * cells + x0], d = grid[y1 * cells + x1];

            out[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
        }
    }

    return out;
}

// Several noise layers added together (big blobs + small detail), range 0..1
export function layeredNoise(size: number, seed: number, cellSizes: number[]): Float32Array {
    const out = new Float32Array(size * size);
    let total = 0;

    cellSizes.forEach((cells, layer) => {
        const weight = 1 / (layer + 1);
        const noise = tileableNoise(size, cells, seed + layer * 101);
        for (let i = 0; i < out.length; i++) out[i] += noise[i] * weight;
        total += weight;
    });

    for (let i = 0; i < out.length; i++) out[i] /= total;
    return out;
}

export function makeTexture(pixels: Uint8ClampedArray, name: string): pc.Texture {
    const texture = new pc.Texture(app.graphicsDevice, {
        name,
        width: TEXTURE_SIZE,
        height: TEXTURE_SIZE,
        format: pc.PIXELFORMAT_RGBA8,
        mipmaps: true,
        addressU: pc.ADDRESS_REPEAT,
        addressV: pc.ADDRESS_REPEAT,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        anisotropy: 16
    });

    const canvas = document.createElement('canvas');
    canvas.width = TEXTURE_SIZE;
    canvas.height = TEXTURE_SIZE;
    canvas.getContext('2d')!.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, TEXTURE_SIZE, TEXTURE_SIZE), 0, 0);
    texture.setSource(canvas);

    return texture;
}

// Turns a height pattern into a normal map.
// `strength` = how deep the bumps look.
export function heightToNormalMap(height: Float32Array, strength: number): Uint8ClampedArray {
    const size = TEXTURE_SIZE;
    const pixels = new Uint8ClampedArray(size * size * 4);

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const left = height[y * size + ((x - 1 + size) % size)];
            const right = height[y * size + ((x + 1) % size)];
            const up = height[((y - 1 + size) % size) * size + x];
            const down = height[((y + 1) % size) * size + x];

            let nx = (left - right) * strength;
            let ny = (up - down) * strength;
            let nz = 1;
            const length = Math.hypot(nx, ny, nz);
            nx /= length; ny /= length; nz /= length;

            const i = (y * size + x) * 4;
            pixels[i] = (nx * 0.5 + 0.5) * 255;
            pixels[i + 1] = (ny * 0.5 + 0.5) * 255;
            pixels[i + 2] = (nz * 0.5 + 0.5) * 255;
            pixels[i + 3] = 255;
        }
    }

    return pixels;
}

export interface SnowTextureSet {
    color: pc.Texture;
    normal: pc.Texture;
    gloss: pc.Texture;      // where the snow sparkles
    colorSparkle?: pc.Texture;  // (powder) the colour, with the sparkle in its alpha
}

// --------------------------------------------------
// SNOW SPARKLE
// Snow is made of tiny ice crystals. A few of them are tilted just
// right to mirror the sun straight into your eye, and flash as you
// move. We pick scattered pixels, tilt them randomly and make them
// mirror-smooth; the rest of the snow stays matte.
// --------------------------------------------------

const SPARKLE_CHANCE = 1 / 260;

function isSparkle(random: () => number): boolean {
    return random() < SPARKLE_CHANCE;
}

function addSparkleNormals(pixels: Uint8ClampedArray, seed: number): Uint8ClampedArray {
    const random = seededRandom(seed);
    for (let i = 0; i < pixels.length; i += 4) {
        if (!isSparkle(random)) continue;
        const nx = (random() - 0.5) * 1.2, ny = (random() - 0.5) * 1.2;
        const length = Math.hypot(nx, ny, 1);
        pixels[i] = (nx / length * 0.5 + 0.5) * 255;
        pixels[i + 1] = (ny / length * 0.5 + 0.5) * 255;
        pixels[i + 2] = (1 / length * 0.5 + 0.5) * 255;
    }
    return pixels;
}

// Same random sequence as addSparkleNormals, so the same pixels shine
function sparkleGloss(seed: number, matte: number): Uint8ClampedArray {
    const random = seededRandom(seed);
    const pixels = new Uint8ClampedArray(TEXTURE_SIZE * TEXTURE_SIZE * 4);
    for (let i = 0; i < pixels.length; i += 4) {
        const sparkle = isSparkle(random);
        if (sparkle) { random(); random(); }        // the two tilt numbers
        const value = sparkle ? 255 : matte * 255;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
        pixels[i + 3] = 255;
    }
    return pixels;
}

// --------------------------------------------------
// GROOMED PISTE ("corduroy")
// One texture = one 4 m wide pass of a snow groomer.
// Ridges run straight downhill (along the texture's v direction).
// --------------------------------------------------
export function createCorduroyTextures(): SnowTextureSet {
    const size = TEXTURE_SIZE;
    const RIDGES_PER_PASS = 128;     // ridges across one 4 m groomer pass (about 3 cm apart)

    const patches = layeredNoise(size, 7, [3, 7]);
    const grain = layeredNoise(size, 99, [96, 192]);

    const height = new Float32Array(size * size);
    const color = new Uint8ClampedArray(size * size * 4);

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const i = y * size + x;

            // Perfectly straight, evenly spaced ridges running downhill
            const phase = (x / size) * RIDGES_PER_PASS * Math.PI * 2;

            // Rounded ridge tops with narrower grooves between them
            const ridge = Math.pow(0.5 + 0.5 * Math.cos(phase), 0.7);

            // Faint line where two groomer passes overlap (at the texture edge)
            const distanceToSeam = Math.min(x, size - x);
            const seam = Math.exp(-(distanceToSeam * distanceToSeam) / 30);

            height[i] = ridge * (1 - seam * 0.5) + seam * 0.35 + (grain[i] - 0.5) * 0.06;

            // Colour: clean bright snow, slightly darker in the grooves
            const shade =
                0.96 +
                0.012 * (patches[i] - 0.5) +
                0.03 * (ridge - 0.5) -
                0.012 * seam;

            const c = i * 4;
            color[c] = 236 * shade;
            color[c + 1] = 242 * shade;
            color[c + 2] = 250 * shade;
            color[c + 3] = 255;
        }
    }

    const normals = heightToNormalMap(height, 1.6);
    return {
        color: makeTexture(color, 'Corduroy Colour'),
        normal: makeTexture(addSparkleNormals(normals, 501), 'Corduroy Normals'),
        gloss: makeTexture(sparkleGloss(501, 0.3), 'Corduroy Sparkle')
    };
}

// --------------------------------------------------
// UNTOUCHED POWDER (off-piste)
// Soft wind ripples and gentle lumps, no groomer lines.
// --------------------------------------------------
export function createPowderTextures(): SnowTextureSet {
    const size = TEXTURE_SIZE;

    const lumps = layeredNoise(size, 211, [3, 7, 15]);
    const grain = layeredNoise(size, 307, [48, 96]);
    const rippleWarp = layeredNoise(size, 401, [4, 8]);

    const height = new Float32Array(size * size);
    const color = new Uint8ClampedArray(size * size * 4);

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const i = y * size + x;

            // Wind ripples: soft waves, bent by the noise so they look natural
            const ripplePhase = ((y + rippleWarp[i] * 60) / size) * 22 * Math.PI * 2;
            const ripples = 0.5 + 0.5 * Math.sin(ripplePhase);

            height[i] = lumps[i] * 1.2 + ripples * 0.25 + grain[i] * 0.2;

            const shade = 0.95 + 0.04 * (lumps[i] - 0.5) + 0.02 * (grain[i] - 0.5);

            const c = i * 4;
            color[c] = 238 * shade;
            color[c + 1] = 244 * shade;
            color[c + 2] = 251 * shade;
            color[c + 3] = 255;
        }
    }

    const normals = heightToNormalMap(height, 1.6);
    const sparkle = sparkleGloss(502, 0.25);
    // (the mountain's ground shader has only so many texture slots: there
    // the colour and the sparkle share one texture)
    const both = new Uint8Array(color);
    for (let i = 3; i < both.length; i += 4) both[i] = sparkle[i - 1];
    const colorSparkle = new pc.Texture(app.graphicsDevice, {
        name: 'Powder Colour + Sparkle', width: size, height: size, format: pc.PIXELFORMAT_RGBA8, mipmaps: true,
        addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, anisotropy: 16
    });
    colorSparkle.lock().set(both);
    colorSparkle.unlock();
    return {
        color: makeTexture(color, 'Powder Colour'),
        normal: makeTexture(addSparkleNormals(normals, 502), 'Powder Normals'),
        gloss: makeTexture(sparkle, 'Powder Sparkle'),
        colorSparkle
    };
}

// --------------------------------------------------
// FABRIC (ski jacket, pants, gloves)
// A fine woven texture with soft creases, so the clothes look like
// fabric instead of shiny plastic. Only a normal map: the colour comes
// from the outfit settings.
// --------------------------------------------------

export function createFabricNormalMap(): pc.Texture {
    const size = TEXTURE_SIZE;
    const threads = 96;
    const creases = layeredNoise(size, 77, [4, 9]);
    const fuzz = tileableNoise(size, 128, 78);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const u = (x / size) * threads;
            const v = (y / size) * threads;
            const warp = 0.5 + 0.5 * Math.cos(u * Math.PI * 2);
            const weft = 0.5 + 0.5 * Math.cos(v * Math.PI * 2);
            // Threads go over and under each other in a checkerboard
            const over = (Math.floor(u) + Math.floor(v)) % 2 === 0;
            const weave = over ? warp * 0.7 + weft * 0.3 : weft * 0.7 + warp * 0.3;

            const i = y * size + x;
            height[i] = weave * 0.25 + creases[i] * 6 + fuzz[i] * 0.15;
        }
    }

    return makeTexture(heightToNormalMap(height, 1.2), 'Fabric Normal');
}

// --------------------------------------------------
// Large soft folds and wrinkles in clothing. On arms and legs the
// texture's v direction runs along the limb, so the folds wrap around
// it like real fabric bunching up at the elbows and knees.
// --------------------------------------------------

export function createGarmentFoldMap(): pc.Texture {
    // Real ski clothes: mostly smooth fabric with soft, rounded wrinkles
    // that run ALONG the arms, legs and body (the texture's v direction)
    // and fade in and out, plus a few gentle diagonal pulls and faint
    // crinkles. No sharp creases.
    const size = TEXTURE_SIZE;
    const warpA = layeredNoise(size, 311, [2, 5]);
    const warpB = layeredNoise(size, 312, [3, 6]);
    const maskA = layeredNoise(size, 313, [2, 4]);
    const maskB = layeredNoise(size, 315, [2, 3]);
    const crinkle = layeredNoise(size, 314, [24, 48]);
    const height = new Float32Array(size * size);

    const soft = (phase: number) => {
        const s = 0.5 + 0.5 * Math.sin(phase * Math.PI * 2);
        return s * s * (3 - 2 * s);
    };

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const i = y * size + x;
            const u = x / size, v = y / size;
            // Long wrinkles along the tube, each a few tens of cm long
            const along = soft(6 * u + 1.4 * warpA[i]) * Math.max(0, maskA[i] * 2.2 - 0.9);
            // Gentle diagonal pulls (where fabric is stretched over a bend)
            const diagonal = soft(3 * u + 2 * v + 1.1 * warpB[i]) * Math.max(0, maskB[i] * 2 - 1.05);
            height[i] = along * 1.0 + diagonal * 0.6 + crinkle[i] * 0.12;
        }
    }

    return makeTexture(heightToNormalMap(height, 3.2), 'Garment Folds');
}

// --------------------------------------------------
// WIND-PACKED SNOW (real resorts, off-piste)
// Mountain snow away from the pistes is shaped by the wind into soft
// lumps and low, irregular drifts. Unlike the classic powder there are
// no evenly spaced ripples (seen from afar those turn into stripes).
// Only a normal map: the colour comes from the powder texture.
// --------------------------------------------------

export function createWindSnowNormalMap(): pc.Texture {
    const size = TEXTURE_SIZE;
    const lumps = layeredNoise(size, 613, [2, 5, 11]);
    const drifts = layeredNoise(size, 719, [4, 9]);
    const grain = layeredNoise(size, 823, [64, 128]);
    const height = new Float32Array(size * size);
    for (let i = 0; i < height.length; i++) {
        // drifts: soft crests where the noise crosses its middle
        const crest = 1 - Math.abs(drifts[i] - 0.5) * 2;
        height[i] = lumps[i] * 1.4 + Math.pow(crest, 3) * 0.35 + grain[i] * 0.08;
    }
    return makeTexture(heightToNormalMap(height, 2.2), 'Wind Snow Normals');
}
