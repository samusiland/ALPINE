import * as pc from 'playcanvas';
import { app, sun } from './engine';
import { SimplexNoise } from './world/noise';

// --------------------------------------------------
// SKY AND ENVIRONMENT LIGHT
// Paints a realistic mountain sky into a "cubemap" (six square
// pictures forming a box around the world) and uses it for:
//   1. the background you see,
//   2. the soft light that comes from the whole sky (blue in the
//      shadows, bright bounce light off the snow below),
//   3. reflections on shiny things (helmet, goggles, skis, rails).
// Colours are "HDR": the sun can be many times brighter than white,
// like in real life. The camera's tone mapping squeezes them into
// what a screen can show, like a real camera does.
// --------------------------------------------------

const FACE_SIZE = 128;             // lighting (blurred anyway)
const BACKGROUND_SIZE = 256;       // the sky you see
const CLOUDY_BACKGROUND_SIZE = 512; // sharper, so cloud edges don't look blocky

export type RGB = [number, number, number];

// Everything that makes one kind of sky (the weather picks one)
export interface SkyLook {
    zenith: RGB;           // colour straight up
    horizon: RGB;          // colour along the horizon (matches the haze)
    ground: RGB;           // light bouncing up off the snow below
    horizonSharpness: number;  // higher = the pale band at the horizon is thinner
    sunGlow: number;       // 0 = sun hidden (overcast), 1 = clear
    clouds: number;        // 0 = none, 1 = half the sky covered
    cloudLit: RGB;         // sunlit cloud tops
    cloudShade: RGB;       // the grey undersides of thick clouds
    overcast: number;      // 0..1: a solid grey layer with soft texture
    stars?: number;        // 0..1: stars at night (see daylight.ts)
    glow?: RGB;            // the colour round the sun (warmer when it's low)
    sunset?: number;       // 0..1: a sunset's (or sunrise's) colours round the horizon (see daylight.ts)
}

// Altitude air is thin and clean: a deep blue overhead, paler and
// slightly warm towards the horizon
export const CLEAR_SKY: SkyLook = {
    zenith: [0.05, 0.15, 0.48],
    horizon: [0.50, 0.64, 0.84],
    ground: [0.62, 0.66, 0.72],
    horizonSharpness: 5,
    sunGlow: 1,
    clouds: 0,
    cloudLit: [1.5, 1.46, 1.4],
    cloudShade: [0.52, 0.57, 0.66],
    overcast: 0
};

// How much of the light in the shade comes from the sunlit mountains round about
const BOUNCE_LIGHT = 0.45;
const SUN_GLOW: RGB = [1.0, 0.90, 0.72];
const cloudNoise = new SimplexNoise(7311);
const cloudDetail = new SimplexNoise(9157);

function smooth(t: number): number {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
}

function mix(a: RGB, b: RGB, t: number): RGB {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function skyRadiance(dx: number, dy: number, dz: number, sunDir: pc.Vec3, withSunDisc: boolean, look: SkyLook): RGB {
    const cosSun = dx * sunDir.x + dy * sunDir.y + dz * sunDir.z;

    if (dy < 0) {
        // Below the horizon: light reflected from the snow-covered valley
        return mix(look.horizon, look.ground, Math.min(1, -dy * 4));
    }

    // Gradient: the sky is thickest (palest) along the horizon
    const horizonAmount = Math.pow(1 - dy, look.horizonSharpness);
    let [r, g, b] = mix(look.zenith, look.horizon, horizonAmount);

    // A sunset (or sunrise): on the sun's side a band of orange-red along
    // the horizon, turning yellow above it; on the far side, the Earth's
    // own shadow, a blue-grey band, with the pink "belt of Venus" above
    if (look.sunset && look.sunset > 0) {
        const flat = Math.hypot(sunDir.x, sunDir.z) || 1, across = Math.hypot(dx, dz) || 1;
        const towards = (dx * sunDir.x + dz * sunDir.z) / (flat * across);
        const bright = look.horizon[0] * 0.2 + look.horizon[1] * 0.7 + look.horizon[2] * 0.1;
        const sunSide = Math.pow(Math.max(0, towards * 0.5 + 0.5), 3);
        const farSide = Math.pow(Math.max(0, -towards), 1.3);
        // (high enough to show over the mountains round Zermatt)
        const band = look.sunset * sunSide * Math.pow(1 - dy, 6);
        [r, g, b] = mix([r, g, b], [bright * 2.3, bright * 0.75, bright * 0.28], Math.min(1, band * 0.95));
        const above = look.sunset * sunSide * Math.pow(1 - dy, 2.2) * (1 - Math.pow(1 - dy, 6));
        [r, g, b] = mix([r, g, b], [bright * 1.9, bright * 1.3, bright * 0.55], Math.min(1, above * 0.6));
        const belt = look.sunset * farSide * Math.exp(-(((dy - 0.13) / 0.08) ** 2));
        [r, g, b] = mix([r, g, b], [bright * 1.35, bright * 0.75, bright * 0.95], Math.min(1, belt * 0.85));
        const shadow = look.sunset * farSide * (1 - smooth(dy / 0.06));
        [r, g, b] = mix([r, g, b], [bright * 0.5, bright * 0.58, bright * 0.8], Math.min(1, shadow * 0.55));
    }

    // Glow around the sun (scattering in the air): a wide soft halo
    // and a tight bright one
    const around = Math.max(0, cosSun);
    const glow = look.sunGlow * (0.16 * Math.pow(around, 8) + 0.7 * Math.pow(around, 90) + (withSunDisc ? 5 * Math.pow(around, 900) : 0))
        + (look.sunset ?? 0) * 0.35 * Math.pow(around, 3);     // (at sunset the whole western sky glows)
    const glowColor = look.glow ?? SUN_GLOW;
    r += glowColor[0] * glow;
    g += glowColor[1] * glow;
    b += glowColor[2] * glow;

    // The sun itself (only in the background, the lighting gets it
    // from the sun light instead, so it isn't counted twice)
    if (withSunDisc && look.sunGlow > 0.5 && cosSun > 0.99985 && sunDir.y > -0.01) {
        r += 60 * glowColor[0]; g += 56 * glowColor[1]; b += 48 * glowColor[2];
    }

    // Stars: tiny points scattered over the sky, fading towards the haze
    // at the horizon (only in the background)
    if (withSunDisc && look.stars && dy > 0.04) {
        const cx = Math.floor(dx * 300), cy = Math.floor(dy * 300), cz = Math.floor(dz * 300);
        const hash = Math.sin(cx * 127.1 + cy * 311.7 + cz * 74.7) * 43758.5453;
        const h = hash - Math.floor(hash);
        if (h > 0.998) {
            const bright = (h - 0.998) / 0.002;
            const star = look.stars * (0.05 + bright * bright * bright * 0.8) * smooth((dy - 0.04) / 0.25) * (1 - look.overcast) * (1 - look.clouds * 0.7);
            r += star * 0.9; g += star * 0.95; b += star;
        }
    }

    // Clouds: noise painted onto a flat layer high above. Seen towards
    // the horizon the layer is far away, so clouds get smaller and fade
    // into the haze.
    const layer = 1 / (dy + 0.1);
    const u = dx * layer, v = dz * layer;
    const towardsHorizon = smooth((0.25 - dy) / 0.25);

    if (look.clouds > 0) {
        const n = cloudNoise.fractal(u * 0.9, v * 0.9, 5) + 0.35 * cloudDetail.fractal(u * 4, v * 4, 3);
        const density = smooth((n - (0.4 - look.clouds * 0.6)) / 0.5) * (1 - towardsHorizon * 0.6);
        if (density > 0) {
            // Thick middles are grey underneath; thin edges near the
            // sun light up ("silver lining")
            let cloud = mix(look.cloudLit, look.cloudShade, Math.pow(density, 1.6) * 0.75);
            const lining = (1 - density) * Math.pow(around, 20) * 3;
            cloud = [cloud[0] + lining, cloud[1] + lining * 0.95, cloud[2] + lining * 0.85];
            // (at sunset, lit from below: fiery on the sun's side, pink overhead)
            if (look.sunset) {
                const fire = look.sunset * (0.35 + 0.65 * Math.pow(around, 2)) * (1 - density * 0.5);
                const bright = look.horizon[1];
                cloud = mix(cloud, [bright * 2.4, bright * 1.05, bright * 0.62], Math.min(1, fire * 0.75));
            }
            cloud = mix(cloud, look.horizon, towardsHorizon * 0.7);
            [r, g, b] = mix([r, g, b], cloud, Math.min(1, density * 1.4));
        }
    }

    if (look.overcast > 0) {
        // A solid cloud layer: softly mottled, a bit brighter overhead
        const n = cloudNoise.fractal(u * 0.5, v * 0.5, 4) * (1 - towardsHorizon);
        const shade = 1 + n * 0.12;
        const base = mix(look.horizon, look.zenith, Math.min(1, dy * 1.5));
        [r, g, b] = mix([r, g, b], [base[0] * shade, base[1] * shade, base[2] * shade], look.overcast);
    }

    return [r, g, b];
}

// Direction of a pixel on one face of the cube (standard cubemap layout)
function faceDirection(face: number, u: number, v: number): [number, number, number] {
    switch (face) {
        case 0: return [1, -v, -u];    // +x
        case 1: return [-1, -v, u];    // -x
        case 2: return [u, 1, v];      // +y (up)
        case 3: return [u, -1, -v];    // -y (down)
        case 4: return [u, -v, 1];     // +z
        default: return [-u, -v, -1];  // -z
    }
}

// Float to 16-bit "half" float, the format the GPU stores HDR colours in
const floatView = new Float32Array(1);
const intView = new Uint32Array(floatView.buffer);
function toHalf(value: number): number {
    floatView[0] = value;
    const x = intView[0];
    const sign = (x >> 16) & 0x8000;
    let exponent = ((x >> 23) & 0xff) - 127 + 15;
    const mantissa = x & 0x7fffff;
    if (exponent <= 0) return sign;
    if (exponent >= 31) return sign | 0x7c00;
    return sign | (exponent << 10) | (mantissa >> 13);
}

function buildCubemap(sunDir: pc.Vec3, withSunDisc: boolean, look: SkyLook, size: number): pc.Texture {
    const faces: Uint16Array[] = [];

    for (let face = 0; face < 6; face++) {
        const pixels = new Uint16Array(size * size * 4);
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const u = ((x + 0.5) / size) * 2 - 1;
                const v = ((y + 0.5) / size) * 2 - 1;
                const [fx, fy, fz] = faceDirection(face, u, v);
                const length = Math.hypot(fx, fy, fz);
                let [r, g, b] = skyRadiance(fx / length, fy / length, fz / length, sunDir, withSunDisc, look);
                if (!withSunDisc && fy > 0) {
                    // (lighting only) In the mountains, shade isn't lit by
                    // the deep blue overhead alone: sunlit peaks and
                    // snowfields all round bounce a lot of pale light in,
                    // so shaded snow is a soft blue-grey, not navy
                    const bounce = BOUNCE_LIGHT * (1 - (fy / length) * 0.5);
                    r += (look.horizon[0] * 1.15 - r) * bounce;
                    g += (look.horizon[1] * 1.1 - g) * bounce;
                    b += (look.horizon[2] - b) * bounce;
                }
                const i = (y * size + x) * 4;
                pixels[i] = toHalf(r);
                pixels[i + 1] = toHalf(g);
                pixels[i + 2] = toHalf(b);
                pixels[i + 3] = toHalf(1);
            }
        }
        faces.push(pixels);
    }

    return new pc.Texture(app.graphicsDevice, {
        name: withSunDisc ? 'Sky' : 'Sky Lighting',
        cubemap: true,
        width: size,
        height: size,
        format: pc.PIXELFORMAT_RGBA16F,
        mipmaps: false,
        minFilter: pc.FILTER_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE,
        addressV: pc.ADDRESS_CLAMP_TO_EDGE,
        levels: [faces]
    });
}

// ---------- PAINTING IT BIT BY BIT ----------
// As the sun moves the sky is painted again, a few rows at a time over
// many frames (all at once would make the game stutter), then swapped in.

export class SkyPainter {
    private work: Generator<void, void, void> | null = null;
    private result: { background: Uint16Array[]; lighting: Uint16Array[]; size: number } | null = null;

    get busy(): boolean { return this.work !== null; }

    start(look: SkyLook, sunDir: pc.Vec3) {
        this.work = this.paint(look, sunDir.clone());
    }

    // Paint for up to `budget` milliseconds; true when a new sky went in
    step(budget: number): boolean {
        if (!this.work) return false;
        const end = performance.now() + budget;
        while (performance.now() < end) {
            if (this.work.next().done) {
                this.work = null;
                this.swapIn();
                return true;
            }
        }
        return false;
    }

    private *paint(look: SkyLook, sunDir: pc.Vec3): Generator<void, void, void> {
        const size = look.clouds > 0 ? CLOUDY_BACKGROUND_SIZE : BACKGROUND_SIZE;
        const background: Uint16Array[] = [], lighting: Uint16Array[] = [];
        for (const [list, faceSize, disc] of [[background, size, true], [lighting, FACE_SIZE, false]] as [Uint16Array[], number, boolean][]) {
            for (let face = 0; face < 6; face++) {
                const pixels = new Uint16Array(faceSize * faceSize * 4);
                for (let y = 0; y < faceSize; y++) {
                    paintRow(pixels, face, y, faceSize, sunDir, disc, look);
                    yield;
                }
                list.push(pixels);
            }
        }
        this.result = { background, lighting, size };
    }

    private swapIn() {
        const r = this.result!;
        this.result = null;
        installSky(cubemap(r.background, r.size, 'Sky'), cubemap(r.lighting, FACE_SIZE, 'Sky Lighting'));
    }
}

function paintRow(pixels: Uint16Array, face: number, y: number, size: number, sunDir: pc.Vec3, withSunDisc: boolean, look: SkyLook) {
    for (let x = 0; x < size; x++) {
        const u = ((x + 0.5) / size) * 2 - 1;
        const v = ((y + 0.5) / size) * 2 - 1;
        const [fx, fy, fz] = faceDirection(face, u, v);
        const length = Math.hypot(fx, fy, fz);
        let [r, g, b] = skyRadiance(fx / length, fy / length, fz / length, sunDir, withSunDisc, look);
        if (!withSunDisc && fy > 0) {
            // (the same bounce light as buildCubemap)
            const bounce = BOUNCE_LIGHT * (1 - (fy / length) * 0.5);
            r += (look.horizon[0] * 1.15 - r) * bounce;
            g += (look.horizon[1] * 1.1 - g) * bounce;
            b += (look.horizon[2] - b) * bounce;
        }
        const i = (y * size + x) * 4;
        pixels[i] = toHalf(r);
        pixels[i + 1] = toHalf(g);
        pixels[i + 2] = toHalf(b);
        pixels[i + 3] = toHalf(1);
    }
}

function cubemap(faces: Uint16Array[], size: number, name: string): pc.Texture {
    return new pc.Texture(app.graphicsDevice, {
        name, cubemap: true, width: size, height: size,
        format: pc.PIXELFORMAT_RGBA16F, mipmaps: false,
        minFilter: pc.FILTER_LINEAR, magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE,
        levels: [faces]
    });
}

// The new sky as the background, and its light (the old ones are thrown away)
function installSky(background: pc.Texture, lighting: pc.Texture) {
    const oldSkybox = app.scene.skybox;
    const oldAtlas = app.scene.envAtlas;
    app.scene.skybox = background;
    app.scene.skyboxMip = 0;
    const source = pc.EnvLighting.generateLightingSource(lighting);
    app.scene.envAtlas = pc.EnvLighting.generateAtlas(source);
    source.destroy();
    lighting.destroy();
    oldSkybox?.destroy();
    oldAtlas?.destroy();
}

// Paints the sky (called again whenever the weather changes)
export function setSky(look: SkyLook) {
    // The sun light shines down its own -Y axis, so the sun is up +Y
    const sunDir = sun.up.clone().normalize();

    // Background (the old one is thrown away)
    const oldSkybox = app.scene.skybox;
    const oldAtlas = app.scene.envAtlas;
    app.scene.skybox = buildCubemap(sunDir, true, look, look.clouds > 0 ? CLOUDY_BACKGROUND_SIZE : BACKGROUND_SIZE);
    app.scene.skyboxMip = 0;

    // Light from the whole sky: blurred versions of the sky for rough
    // and shiny surfaces, packed into one texture ("atlas")
    const lighting = buildCubemap(sunDir, false, look, FACE_SIZE);
    const source = pc.EnvLighting.generateLightingSource(lighting);
    app.scene.envAtlas = pc.EnvLighting.generateAtlas(source);
    source.destroy();
    lighting.destroy();

    oldSkybox?.destroy();
    oldAtlas?.destroy();
}
