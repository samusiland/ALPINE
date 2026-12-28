// --------------------------------------------------
// 2D SIMPLEX NOISE
//
// "Noise" is a smooth random-looking pattern. Adding several layers of it
// (big gentle hills + smaller bumps + tiny details) creates natural-looking
// terrain. The same seed always gives the same mountain.
// --------------------------------------------------

// Small seeded random number generator
function mulberry32(seed: number) {
    return () => {
        seed |= 0;
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const GRADIENTS = [
    [1, 1], [-1, 1], [1, -1], [-1, -1],
    [1, 0], [-1, 0], [0, 1], [0, -1]
];

// (the same as flat lists of numbers: this runs millions of times while
// the world loads, and looking a number up is quicker than a pair)
const GRADIENT_X = new Float64Array(GRADIENTS.map(g => g[0]));
const GRADIENT_Y = new Float64Array(GRADIENTS.map(g => g[1]));

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const G2_TWICE = 2 * G2;

export class SimplexNoise {
    private perm = new Uint8Array(512);

    constructor(seed: number) {
        const random = mulberry32(seed);
        const p = new Uint8Array(256);

        for (let i = 0; i < 256; i++) p[i] = i;

        for (let i = 255; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [p[i], p[j]] = [p[j], p[i]];
        }

        for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
    }

    // Returns a smooth value between about -1 and 1
    noise(x: number, y: number): number {
        const perm = this.perm;
        const s = (x + y) * F2;
        const i = Math.floor(x + s);
        const j = Math.floor(y + s);
        const t = (i + j) * G2;
        const x0 = x - (i - t);
        const y0 = y - (j - t);

        const i1 = x0 > y0 ? 1 : 0;
        const j1 = x0 > y0 ? 0 : 1;

        const x1 = x0 - i1 + G2;
        const y1 = y0 - j1 + G2;
        const x2 = x0 - 1 + G2_TWICE;
        const y2 = y0 - 1 + G2_TWICE;

        const ii = i & 255;
        const jj = j & 255;

        let n = 0;

        let t0 = 0.5 - x0 * x0 - y0 * y0;
        if (t0 > 0) {
            const g = perm[ii + perm[jj]] & 7;
            t0 *= t0;
            n += t0 * t0 * (GRADIENT_X[g] * x0 + GRADIENT_Y[g] * y0);
        }

        let t1 = 0.5 - x1 * x1 - y1 * y1;
        if (t1 > 0) {
            const g = perm[ii + i1 + perm[jj + j1]] & 7;
            t1 *= t1;
            n += t1 * t1 * (GRADIENT_X[g] * x1 + GRADIENT_Y[g] * y1);
        }

        let t2 = 0.5 - x2 * x2 - y2 * y2;
        if (t2 > 0) {
            const g = perm[ii + 1 + perm[jj + 1]] & 7;
            t2 *= t2;
            n += t2 * t2 * (GRADIENT_X[g] * x2 + GRADIENT_Y[g] * y2);
        }

        return 70 * n;
    }

    // Several layers of noise added together ("fractal" noise).
    // Each layer is twice as detailed and half as strong.
    fractal(x: number, y: number, octaves: number): number {
        let sum = 0;
        let amplitude = 1;
        let frequency = 1;
        let total = 0;

        for (let i = 0; i < octaves; i++) {
            sum += this.noise(x * frequency, y * frequency) * amplitude;
            total += amplitude;
            amplitude *= 0.5;
            frequency *= 2.03;
        }

        return sum / total;
    }

    // Sharp mountain ridges: 0 in valleys, 1 on ridge tops
    ridged(x: number, y: number, octaves: number): number {
        let sum = 0;
        let amplitude = 1;
        let frequency = 1;
        let total = 0;

        for (let i = 0; i < octaves; i++) {
            const n = 1 - Math.abs(this.noise(x * frequency, y * frequency));
            sum += n * n * amplitude;
            total += amplitude;
            amplitude *= 0.5;
            frequency *= 2.1;
        }

        return sum / total;
    }
}
