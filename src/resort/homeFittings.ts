import type { RGB, Vec3Tuple } from '../meshBuilder';
import {
    b, block, BEAM, BRASS, checks, COUNTER, DARK_WOOD, glassB, glowB, IRON, LINEN, OAK, PINE, random, rect, SOFA, STEEL, STONE,
    shade, vary, waterB, WOOL, lamp
} from './homeParts.ts';

// --------------------------------------------------
// MORE FOR THE BIGGER HOMES
// Bathrooms, saunas, bunk beds, wardrobes, a grand piano, a pool table,
// a professional kitchen, and what stands on balconies and terraces.
// Like homeParts.ts: each piece is built facing +z, its back at -z.
// --------------------------------------------------

const WHITE: RGB = [238, 238, 234];
const BLACK: RGB = [20, 20, 22];
const MIRROR: RGB = [168, 186, 196];
const ASPEN: RGB = [214, 182, 136];           // the pale wood of a sauna
const DECK: RGB = [128, 92, 60];
const SNOW: RGB = [244, 247, 252];
const WATER: RGB = [70, 150, 165];
const BAIZE: RGB = [28, 96, 62];

// ---------- bathroom ----------

export function bathtub() {
    b.addRoundedBox([0, 0.3, 0], [1.75, 0.6, 0.8], 0.35, WHITE);
    waterB.addRoundedBox([0, 0.575, 0], [1.5, 0.06, 0.58], 0.4, WATER);
    block(-0.02, 0.6, -0.36, 0.02, 0.86, -0.32, STEEL);
    block(-0.02, 0.83, -0.34, 0.02, 0.86, -0.18, STEEL);
    block(0.55, 0.6, -0.42, 0.85, 0.63, -0.2, ASPEN);                         // a folded towel on the rim
    block(0.57, 0.63, -0.4, 0.83, 0.7, -0.22, LINEN);
}

// A washstand with its mirror and a light over it (`w` metres wide)
export function washstand(w = 0.9) {
    const h = w / 2;
    block(-h, 0.25, -0.25, h, 0.8, 0.2, OAK);
    block(-h + 0.01, 0.51, 0.2, h - 0.01, 0.52, 0.205, DARK_WOOD);
    block(-h - 0.01, 0.8, -0.25, h + 0.01, 0.84, 0.24, STONE);
    for (const x of w > 1.3 ? [-w / 4, w / 4] : [0]) {
        b.addRoundedBox([x, 0.88, 0], [0.44, 0.1, 0.34], 0.4, WHITE);
        block(x - 0.012, 0.84, -0.2, x + 0.012, 1.02, -0.176, STEEL);
        block(x - 0.012, 1.0, -0.2, x + 0.012, 1.02, -0.06, STEEL);
    }
    block(-h, 1.15, -0.25, h, 1.95, -0.23, DARK_WOOD);
    block(-h + 0.03, 1.18, -0.23, h - 0.03, 1.92, -0.226, MIRROR);
    block(-h + 0.1, 2.0, -0.25, h - 0.1, 2.04, -0.19, [255, 236, 200], glowB);
}

export function toilet() {
    block(-0.2, 0.75, -0.3, 0.2, 1.05, -0.2, WHITE);
    b.addRoundedBox([0, 0.32, 0.02], [0.36, 0.22, 0.52], 0.45, WHITE);
    b.addRoundedBox([0, 0.44, 0.02], [0.37, 0.04, 0.52], 0.4, shade(WHITE, 0.96));
}

export function shower(w = 0.95) {
    const h = w / 2;
    block(-h, 0, -h, h, 0.05, h, [206, 206, 202]);
    block(-h, 0.05, h - 0.02, h - 0.36, 2.0, h, [255, 255, 255], glassB);
    block(-h, 2.0, h - 0.03, h, 2.03, h, STEEL);
    block(-0.012, 0.9, -h + 0.01, 0.012, 2.1, -h + 0.035, STEEL);
    block(-0.012, 2.08, -h + 0.02, 0.012, 2.1, -h + 0.35, STEEL);
    b.addEllipsoid([0, 2.06, -h + 0.35], [0.12, 0.012, 0.12], { sides: 14, stacks: 4, color: STEEL });
}

// ---------- the sauna and the spa ----------

export function saunaBenches(l: number, d: number) {
    const h = l / 2, back = -d / 2;
    for (const [y, z0, z1] of [[0.45, back + 0.6, back + 1.15], [0.9, back, back + 0.62]]) {
        for (let z = z0; z < z1 - 0.05; z += 0.11) block(-h, y - 0.04, z, h, y, z + 0.09, vary(ASPEN, 0.05));
        block(-h, y - 0.13, z1 - 0.05, h, y - 0.04, z1 - 0.02, shade(ASPEN, 0.85));
        for (const x of [-h, h - 0.06]) block(x, 0, z0, x + 0.06, y - 0.04, z1, shade(ASPEN, 0.8));
    }
    for (const y of [1.15, 1.35, 1.55]) block(-h, y, back, h, y + 0.09, back + 0.025, vary(ASPEN, 0.05));   // back rests
    b.addRoundedBox([-h + 0.35, 0.94, back + 0.3], [0.4, 0.07, 0.5], 0.3, WHITE);  // a towel
}

export function saunaStove() {
    block(-0.24, 0.1, -0.22, 0.24, 0.75, 0.22, IRON);
    for (let i = 0; i < 26; i++) {
        const r = 0.05 + random() * 0.03;
        b.addEllipsoid([(random() - 0.5) * 0.38, 0.78 + random() * 0.09, (random() - 0.5) * 0.34], [r, r * 0.8, r], { sides: 7, stacks: 5, color: vary(STONE, 0.2) });
    }
    block(-0.16, 0.3, 0.22, 0.16, 0.44, 0.226, [255, 120, 40], glowB);
    // a wooden rail round it, and the bucket and ladle
    for (const y of [0.35, 0.6]) for (const s of [-1, 1]) block(s > 0 ? 0.3 : -0.34, y, -0.26, s > 0 ? 0.34 : -0.3, y + 0.06, 0.34, ASPEN);
    for (const y of [0.35, 0.6]) block(-0.34, y, 0.3, 0.34, y + 0.06, 0.34, ASPEN);
}

// A bed to lie down on after the sauna, or out in the sun
export function lounger(cover: RGB = LINEN) {
    for (const x of [-0.3, 0.26]) block(x, 0, -0.85, x + 0.04, 0.3, -0.81, DARK_WOOD), block(x, 0, 0.8, x + 0.04, 0.3, 0.84, DARK_WOOD);
    block(-0.33, 0.28, -0.9, 0.33, 0.33, 0.9, DECK);
    rect(b, [-0.3, 0.4, -0.2], [0.6, 0, 0], [0, 0, 1.06], [0, 1, 0], cover);
    block(-0.3, 0.33, -0.2, 0.3, 0.4, 0.86, cover, b, 't');
    // (the back half raised)
    rect(b, [-0.3, 0.4, -0.2], [0.6, 0, 0], [0, 0.42, -0.58], [0, 1, 1], cover);
    rect(b, [-0.3, 0.33, -0.2], [0.6, 0, 0], [0, 0.42, -0.58], [0, -1, -1], DECK);
    b.addRoundedBox([0, 0.77, -0.68], [0.42, 0.12, 0.2], 0.5, WOOL);
}

export function hotTub(w = 2.2) {
    const h = w / 2;
    const n = Math.round(w / 0.14);
    for (let i = 0; i < n; i++) {
        const x = -h + i * w / n, tone = vary([112, 72, 42], 0.1);
        for (const s of [-1, 1]) {
            block(x + 0.004, 0, s * h - 0.03, x + w / n - 0.004, 0.86, s * h + 0.03, tone);
            block(s * h - 0.03, 0, x + 0.004, s * h + 0.03, 0.86, x + w / n - 0.004, tone);
        }
    }
    for (const s of [-1, 1]) {                                                 // the rim
        block(-h - 0.05, 0.86, s > 0 ? h - 0.22 : -h - 0.05, h + 0.05, 0.92, s > 0 ? h + 0.05 : -h + 0.22, [70, 72, 76]);
        block(s > 0 ? h - 0.22 : -h - 0.05, 0.86, -h + 0.22, s > 0 ? h + 0.05 : -h + 0.22, 0.92, h - 0.22, [70, 72, 76]);
    }
    block(-h + 0.2, 0.3, -h + 0.2, h - 0.2, 0.32, h - 0.2, [150, 200, 210]);
    rect(waterB, [-h + 0.2, 0.8, -h + 0.2], [w - 0.4, 0, 0], [0, 0, w - 0.4], [0, 1, 0], WATER);
    for (const s of [-1, 1]) b.addRoundedBox([s * w * 0.2, 0.96, -h + 0.12], [0.34, 0.08, 0.16], 0.5, [40, 42, 46]);
    for (const [x, z] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) block(x * (h - 0.22) - 0.05, 0.6, z * (h - 0.22) - 0.05, x * (h - 0.22) + 0.05, 0.66, z * (h - 0.22) + 0.05, [190, 235, 255], glowB);
    block(-0.5, 0, h + 0.04, 0.5, 0.3, h + 0.42, [104, 68, 40]);               // the step
}

// ---------- sleeping and dressing ----------

export function wardrobe(w: number) {
    const h = w / 2, n = Math.max(2, Math.round(w / 0.5));
    block(-h, 0.06, -0.3, h, 2.15, 0.27, OAK);
    block(-h + 0.03, 0, -0.28, h - 0.03, 0.06, 0.22, DARK_WOOD);
    for (let i = 0; i < n; i++) {
        const x0 = -h + w * i / n + 0.01, x1 = -h + w * (i + 1) / n - 0.01;
        block(x0, 0.09, 0.27, x1, 2.12, 0.29, vary(OAK, 0.05));
        const hx = i % 2 ? x0 + 0.05 : x1 - 0.05;
        block(hx - 0.01, 1.0, 0.29, hx + 0.01, 1.2, 0.315, IRON);
    }
}

// Two beds one over the other, the ladder at the foot
export function bunkBed(duvet: [RGB, RGB]) {
    const w = 0.47;
    for (const x of [-w - 0.05, w]) for (const z of [-1.03, 0.98]) block(x, 0, z, x + 0.06, 1.75, z + 0.06, OAK);
    for (const y of [0.25, 1.2]) {
        block(-w, y, -1.0, w, y + 0.08, 1.0, OAK);
        block(-w + 0.02, y + 0.08, -0.97, w - 0.02, y + 0.22, 0.97, LINEN);
        checks([-w, y + 0.26, -0.45], [w * 2, 0, 0], [0, 0, 1.4], [0, 1, 0], 7, 5, duvet[0], duvet[1]);
        for (const s of [-1, 1]) checks([s * w, y + 0.12, -0.45], [0, 0, 1.4], [0, 0.14, 0], [s, 0, 0], 1, 7, duvet[1], duvet[0]);
        checks([-w, y + 0.12, 0.95], [w * 2, 0, 0], [0, 0.14, 0], [0, 0, 1], 1, 5, duvet[1], duvet[0]);
        b.addRoundedBox([0, y + 0.29, -0.74], [0.62, 0.13, 0.36], 0.5, LINEN);
        block(-w - 0.05, y, -1.06, w + 0.05, y + 0.5, -1.02, shade(OAK, 0.92));
    }
    for (const s of [-1, 1]) block(s > 0 ? w : -w - 0.04, 1.42, -0.9, s > 0 ? w + 0.04 : -w, 1.5, s > 0 ? 0.35 : 0.9, OAK);   // rails
    for (const z of [0.5, 0.86]) block(w + 0.03, 0, z, w + 0.07, 1.6, z + 0.04, DARK_WOOD);
    for (let y = 0.3; y < 1.5; y += 0.28) block(w + 0.03, y, 0.5, w + 0.07, y + 0.035, 0.9, DARK_WOOD);
}

export function desk() {
    block(-0.7, 0.72, -0.32, 0.7, 0.76, 0.32, OAK);
    block(0.28, 0.1, -0.28, 0.68, 0.72, 0.28, shade(OAK, 0.94));
    for (const z of [-0.29, 0.24]) block(-0.67, 0, z, -0.62, 0.72, z + 0.05, DARK_WOOD);
    for (const y of [0.3, 0.5]) block(0.42, y, 0.28, 0.54, y + 0.02, 0.3, STEEL);
    lamp(-0.5, 0.76, -0.12, 0.42);
    block(-0.2, 0.76, -0.1, 0.2, 0.775, 0.2, [60, 62, 66]);                    // a laptop, open
    rect(b, [-0.2, 0.775, -0.1], [0.4, 0, 0], [0, 0.24, -0.08], [0, 0.3, 1], [120, 150, 190]);
    rect(b, [-0.2, 0.775, -0.104], [0.4, 0, 0], [0, 0.24, -0.08], [0, 0, -1], [60, 62, 66]);
}

// ---------- the living rooms ----------

export function television(w: number) {
    const h = w / 2;
    block(-h - 0.2, 0.12, -0.2, h + 0.2, 0.5, 0.2, OAK);
    for (let i = 1; i < 4; i++) block(-h - 0.2 + (w + 0.4) * i / 4 - 0.004, 0.14, 0.2, -h - 0.2 + (w + 0.4) * i / 4 + 0.004, 0.48, 0.203, DARK_WOOD);
    block(-h, 0.75, -0.19, h, 0.75 + w * 0.56, -0.15, BLACK);
    rect(b, [-h + 0.02, 0.77, -0.148], [w - 0.04, 0, 0], [0, w * 0.56 - 0.04, 0], [0, 0, 1], [34, 38, 48]);
}

export function grandPiano() {
    const outline: [number, number][] = [[-0.75, 0.75], [0.75, 0.75], [0.75, 0.1], [0.62, -0.35], [0.35, -0.75], [-0.05, -0.95], [-0.45, -0.95], [-0.72, -0.75], [-0.75, -0.3]];
    // (fans of triangles: drawn as quads folded flat from the middle)
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [cx, cz] = outline[(i + 1) % outline.length];
        for (const [y, up] of [[0.98, 1], [0.66, -1]]) b.addSurface(1, 1, (r, c) => r === 0 ? [0, y, 0] : c === 0 ? [ax, y, az] : [cx, y, cz], { color: () => BLACK, facing: [0, up, 0] });
    }
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [cx, cz] = outline[(i + 1) % outline.length];
        rect(b, [ax, 0.66, az], [cx - ax, 0, cz - az], [0, 0.32, 0], [(ax + cx) / 2, 0, (az + cz) / 2 + 0.1], [44, 44, 48]);
    }
    block(-0.68, 0.68, 0.72, 0.68, 0.75, 0.95, BLACK);                          // the keys
    block(-0.62, 0.75, 0.77, 0.62, 0.765, 0.94, WHITE);
    for (let i = 0; i < 34; i++) if (![2, 6].includes(i % 7)) block(-0.6 + i * 0.036, 0.765, 0.77, -0.582 + i * 0.036, 0.775, 0.86, BLACK);
    rect(b, [-0.3, 0.98, 0.45], [0.6, 0, 0], [0, 0.26, -0.1], [0, 0.3, 1], [60, 58, 56]);   // the music stand
    rect(b, [-0.14, 1.0, 0.452], [0.28, 0, 0], [0, 0.2, -0.077], [0, 0.3, 1], WHITE);
    for (const [x, z] of [[-0.65, 0.55], [0.65, 0.55], [-0.2, -0.75]]) b.addTube([[x, 0, z], [x, 0.66, z]], 0.045, 8, BLACK);
    b.addRoundedBox([0, 0.5, 1.4], [0.75, 0.1, 0.36], 0.3, BLACK);               // the stool
    for (const x of [-0.3, 0.3]) block(x - 0.02, 0, 1.38, x + 0.02, 0.46, 1.42, BLACK);
}

export function poolTable() {
    block(-1.2, 0.62, -0.68, 1.2, 0.8, 0.68, DARK_WOOD);
    block(-1.08, 0.8, -0.56, 1.08, 0.805, 0.56, BAIZE);
    for (const s of [-1, 1]) {
        block(-1.2, 0.8, s > 0 ? 0.56 : -0.68, 1.2, 0.86, s > 0 ? 0.68 : -0.56, shade(DARK_WOOD, 1.2));
        block(s > 0 ? 1.08 : -1.2, 0.8, -0.56, s > 0 ? 1.2 : -1.08, 0.86, 0.56, shade(DARK_WOOD, 1.2));
        for (const x of [-1.0, 1.0]) block(x - 0.07, 0, s * 0.52 - 0.07, x + 0.07, 0.62, s * 0.52 + 0.07, DARK_WOOD);
        for (const x of [-1.06, 0, 1.06]) b.addEllipsoid([x, 0.865, s * 0.55], [0.055, 0.004, 0.055], { sides: 10, stacks: 3, color: BLACK });
    }
    const balls: RGB[] = [[210, 170, 40], [40, 70, 160], [180, 40, 36], [90, 50, 120], [220, 110, 40], [40, 110, 60], [110, 40, 40], [24, 24, 26]];
    balls.forEach((c, i) => {
        const row = i < 1 ? 0 : i < 3 ? 1 : i < 6 ? 2 : 3, first = [0, 1, 3, 6][row];
        b.addEllipsoid([0.45 + row * 0.052, 0.832, (i - first - row / 2) * 0.06], [0.028, 0.028, 0.028], { sides: 8, stacks: 6, color: c });
    });
    b.addEllipsoid([-0.6, 0.832, 0.05], [0.028, 0.028, 0.028], { sides: 8, stacks: 6, color: WHITE });
    b.addTube([[-1.0, 0.84, -0.3], [0.2, 0.86, -0.42]], 0.011, 6, [200, 160, 100]);
}

// A bench built in under a window, with cushions
export function windowSeat(l: number) {
    const h = l / 2;
    block(-h, 0, -0.25, h, 0.38, 0.25, OAK);
    b.addRoundedBox([0, 0.42, 0], [l - 0.04, 0.1, 0.5], 0.3, SOFA);
    for (const [x, c] of [[-h + 0.3, WOOL], [h - 0.3, LINEN], [h - 0.65, WOOL]] as [number, RGB][]) b.addRoundedBox([x, 0.6, -0.12], [0.36, 0.32, 0.12], 0.5, c);
}

// The corner bench of every Swiss Stube, along the back and the left
export function cornerBench(w: number, d: number) {
    const x0 = -w / 2, z0 = -d / 2;
    block(x0, 0, z0, x0 + w, 0.42, z0 + 0.42, PINE);
    block(x0, 0, z0 + 0.42, x0 + 0.42, 0.42, z0 + d, PINE);
    b.addRoundedBox([0, 0.45, z0 + 0.23], [w - 0.04, 0.07, 0.4], 0.3, SOFA);
    b.addRoundedBox([x0 + 0.23, 0.45, z0 + 0.42 + (d - 0.42) / 2], [0.4, 0.07, d - 0.46], 0.3, SOFA);
    block(x0, 0.42, z0, x0 + w, 1.0, z0 + 0.04, shade(PINE, 0.92));
    block(x0, 0.42, z0 + 0.04, x0 + 0.04, 1.0, z0 + d, shade(PINE, 0.92));
}

export function kitchenIsland(l: number) {
    const h = l / 2;
    block(-h + 0.05, 0.08, -0.4, h - 0.05, 0.88, 0.2, OAK);
    block(-h, 0.88, -0.48, h, 0.93, 0.48, COUNTER);
    block(-h + 0.3, 0.93, -0.3, -h + 0.95, 0.94, 0.1, BLACK);                    // a hob
    b.addRoundedBox([h - 0.5, 0.99, 0], [0.34, 0.1, 0.34], 0.5, [180, 150, 110]);    // a bowl of fruit
    for (const [x, z, c] of [[-0.05, 0, [180, 40, 30]], [0.06, 0.05, [210, 150, 40]], [0.02, -0.07, [110, 150, 50]]] as [number, number, RGB][]) b.addEllipsoid([h - 0.5 + x, 1.06, z], [0.045, 0.045, 0.045], { sides: 8, stacks: 6, color: c });
    for (let x = -h + 0.45; x < h - 0.3; x += 0.65) {
        b.addRoundedBox([x, 0.68, 0.7], [0.36, 0.07, 0.34], 0.4, SOFA);
        block(x - 0.025, 0.02, 0.675, x + 0.025, 0.65, 0.725, IRON);
        block(x - 0.18, 0, 0.55, x + 0.18, 0.025, 0.85, IRON);
    }
}

export function wineRack(w: number, h = 2.0) {
    block(-w / 2, 0, -0.18, w / 2, h, -0.15, DARK_WOOD);
    for (const x of [-w / 2, w / 2 - 0.03]) block(x, 0, -0.18, x + 0.03, h, 0.15, OAK);
    for (let y = 0.05; y < h - 0.1; y += 0.16) {
        block(-w / 2, y, -0.15, w / 2, y + 0.015, 0.13, OAK);
        for (let x = -w / 2 + 0.09; x < w / 2 - 0.05; x += 0.115) {
            if (random() < 0.12) continue;
            const c: RGB = random() < 0.6 ? [30, 44, 30] : random() < 0.5 ? [70, 20, 26] : [150, 150, 90];
            b.addTube([[x, y + 0.055, -0.12], [x, y + 0.055, 0.08]], 0.036, 7, c);
            b.addTube([[x, y + 0.055, 0.08], [x, y + 0.055, 0.16]], 0.014, 6, random() < 0.5 ? [130, 30, 30] : [190, 160, 70]);
        }
    }
}

// A ring of candle lights hanging on chains
export function chandelier(y: number, top: number, r = 0.55) {
    const ring: Vec3Tuple[] = [];
    for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2; ring.push([Math.cos(a) * r, y, Math.sin(a) * r]); }
    b.addTube(ring, 0.022, 6, IRON, true);
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2; b.addTube([[Math.cos(a) * r, y, Math.sin(a) * r], [0, Math.min(top, y + 0.9), 0]], 0.008, 4, IRON); }
    if (top > y + 0.9) b.addTube([[0, y + 0.88, 0], [0, top, 0]], 0.01, 4, IRON);
    for (let k = 0; k < 8; k++) {
        const a = k / 8 * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
        b.addTube([[x, y, z], [x, y + 0.1, z]], 0.018, 6, [240, 232, 210]);
        glowB.addEllipsoid([x, y + 0.15, z], [0.022, 0.05, 0.022], { sides: 6, stacks: 5, color: [255, 214, 150] });
    }
}

// Coats on hooks, a shelf of helmets over them
export function coatRack(w: number) {
    block(-w / 2, 1.6, -0.02, w / 2, 1.72, 0.01, DARK_WOOD);
    block(-w / 2, 1.85, -0.02, w / 2, 1.88, 0.26, OAK);
    const coats: RGB[] = [[176, 40, 36], [40, 60, 96], [64, 84, 60], [220, 180, 60], [90, 90, 96]];
    let i = 0;
    for (let x = -w / 2 + 0.2; x < w / 2 - 0.1; x += 0.3, i++) {
        b.addLoft([{ x, z: 0.1, y: 0.75, w: 0.15, d: 0.07 }, { x, z: 0.1, y: 1.3, w: 0.16, d: 0.075 }, { x, z: 0.08, y: 1.55, w: 0.13, d: 0.05 }, { x, z: 0.05, y: 1.66, w: 0.03, d: 0.03 }], { sides: 10, steps: 2, color: () => coats[i % coats.length] });
        if (i % 2 === 0) b.addEllipsoid([x + 0.1, 1.97, 0.12], [0.12, 0.1, 0.13], { sides: 10, stacks: 8, color: coats[(i + 2) % coats.length] });
    }
}

// Steel pipes with warm air for the boots, a pair on each
export function bootWarmer(w: number) {
    block(-w / 2, 0, -0.16, w / 2, 0.16, 0.16, [70, 72, 76]);
    const colors: RGB[] = [[30, 30, 34], [190, 40, 36], [220, 220, 224], [40, 70, 140]];
    let i = 0;
    for (let x = -w / 2 + 0.14; x < w / 2 - 0.05; x += 0.2, i++) for (const [y, z] of [[0.42, -0.06], [0.85, -0.12]]) {
        b.addTube([[x, 0.16, z], [x, y, z]], 0.018, 6, STEEL);
        const c = colors[Math.floor(i / 2) % 4];
        b.addRoundedBox([x, y + 0.06, z + 0.02], [0.13, 0.3, 0.17], 0.3, c);
        b.addRoundedBox([x, y + 0.18, z + 0.1], [0.12, 0.13, 0.3], 0.35, c);
    }
}

// ---------- the restaurant ----------

export function steelKitchen(l: number, height: number) {
    const h = l / 2;
    block(-h, 0.12, -0.35, h, 0.88, 0.32, STEEL);
    block(-h, 0.88, -0.35, h, 0.92, 0.36, shade(STEEL, 1.1));
    rect(b, [-h, 0.92, -0.349], [l, 0, 0], [0, 0.75, 0], [0, 0, 1], (r, c) => ((r + c) % 2 ? [226, 226, 222] : [214, 214, 210]), 6, Math.round(l / 0.12));
    for (let x = -h + 0.02; x < h - 0.3; x += 0.62) {
        block(x, 0.16, 0.32, Math.min(h, x + 0.58), 0.84, 0.335, shade(STEEL, 0.94));
        block(x + 0.08, 0.76, 0.335, x + 0.5, 0.78, 0.37, shade(STEEL, 1.15));
    }
    block(-h + 0.2, 0.92, -0.25, -h + 1.5, 0.935, 0.28, BLACK);                   // the stove, pots on it
    for (const [x, z, r, t] of [[-h + 0.45, 0, 0.15, 0.24], [-h + 0.85, 0.05, 0.12, 0.14], [-h + 1.25, -0.05, 0.16, 0.3]]) {
        b.addLoft([{ x, z, y: 0.935, w: r, d: r }, { x, z, y: 0.935 + t, w: r, d: r }], { sides: 16, steps: 1, color: () => shade(STEEL, 0.9) });
    }
    block(-h + 0.05, 1.85, -0.35, -h + 1.65, 2.2, 0.35, STEEL);                   // the hood
    block(-h + 0.5, 2.2, -0.3, -h + 1.2, height, 0.1, shade(STEEL, 0.9));
    block(-h + 1.8, 1.55, -0.35, h, 1.58, -0.05, STEEL);                          // plates on a shelf
    for (let x = -h + 2; x < h - 0.1; x += 0.3) b.addLoft([{ x, z: -0.2, y: 1.58, w: 0.12, d: 0.12 }, { x, z: -0.2, y: 1.58 + 0.06 + random() * 0.14, w: 0.12, d: 0.12 }], { sides: 14, steps: 1, color: () => WHITE });
}

// ---------- outside: balconies and terraces ----------

export function parasol(color: RGB) {
    b.addTube([[0, 0, 0], [0, 2.5, 0]], 0.028, 7, [180, 150, 110]);
    b.addLoft([{ y: 2.1, w: 1.45, d: 1.45 }, { y: 2.55, w: 0.05, d: 0.05 }], { sides: 8, steps: 1, color: (_a, angle) => (Math.floor(angle / (Math.PI / 4) + 0.5) % 2 ? color : [236, 232, 222]), open: 'both' });
    b.addRoundedBox([0, 0.05, 0], [0.5, 0.1, 0.5], 0.2, STONE);
}

export function terraceTable(l = 1.6) {
    const h = l / 2;
    for (let k = 0; k < 5; k++) block(-h, 0.71, -0.4 + k * 0.162, h, 0.75, -0.25 + k * 0.162, vary(DECK, 0.06));
    for (const x of [-h + 0.15, h - 0.2]) block(x, 0, -0.32, x + 0.05, 0.71, 0.32, shade(DECK, 0.7));
    for (const s of [-1, 1]) {
        block(-h, 0.41, s * 0.72 - 0.15, h, 0.45, s * 0.72 + 0.15, vary(DECK, 0.06));
        for (const x of [-h + 0.15, h - 0.2]) block(x, 0, s * 0.72 - 0.12, x + 0.05, 0.41, s * 0.72 + 0.12, shade(DECK, 0.7));
    }
    for (const [x, z] of [[-0.35, 0.18], [0.3, -0.2]]) b.addLoft([{ x, z, y: 0.75, w: 0.035, d: 0.035 }, { x, z, y: 0.86, w: 0.042, d: 0.042 }], { sides: 10, steps: 1, color: () => [236, 232, 222] });
}

export function fireBowl() {
    b.addLoft([{ y: 0, w: 0.42, d: 0.42 }, { y: 0.42, w: 0.55, d: 0.55 }, { y: 0.45, w: 0.55, d: 0.55 }, { y: 0.4, w: 0.42, d: 0.42 }], { sides: 24, steps: 2, color: () => [74, 74, 78] });
    b.addEllipsoid([0, 0.39, 0], [0.43, 0.02, 0.43], { sides: 20, stacks: 3, color: [40, 30, 26] });
    for (let k = 0; k < 5; k++) { const a = k * 1.3; b.addTube([[Math.cos(a) * 0.28, 0.42, Math.sin(a) * 0.28], [-Math.cos(a) * 0.1, 0.52, -Math.sin(a) * 0.1]], 0.04, 6, [80, 54, 34]); }
}

// A little fir in a square tub, snow on its branches
export function firTub(h = 1.3) {
    block(-0.24, 0, -0.24, 0.24, 0.42, 0.24, [60, 60, 64]);
    for (let i = 0; i < 4; i++) {
        const y = 0.42 + (h - 0.42) * i / 4.4, r = 0.36 * (1 - i / 4.8);
        b.addLoft([{ y, w: r, d: r }, { y: y + 0.34, w: 0.03, d: 0.03 }], { sides: 9, steps: 1, color: () => vary([36, 74, 44], 0.12) });
        b.addLoft([{ y: y + 0.12, w: r * 0.7, d: r * 0.7 }, { y: y + 0.355, w: 0.03, d: 0.03 }], { sides: 7, steps: 1, color: () => SNOW });
    }
}

export function logStack(w: number, h: number) {
    block(-w / 2, 0, -0.18, w / 2, 0.04, 0.18, DARK_WOOD);
    for (let y = 0.1; y < h; y += 0.12) for (let x = -w / 2 + 0.07; x < w / 2 - 0.03; x += 0.13) {
        b.addTube([[x + random() * 0.02, y, -0.17], [x + random() * 0.02, y, 0.15 + random() * 0.04]], 0.055, 7, vary([134, 98, 62], 0.15));
    }
}

// The brass plate beside the lift, its button lit
export function liftPlate() {
    block(-0.05, 1.0, 0, 0.05, 1.28, 0.012, BRASS);
    b.addEllipsoid([0, 1.18, 0.014], [0.018, 0.018, 0.006], { sides: 10, stacks: 4, color: [60, 60, 64] });
    glowB.addEllipsoid([0, 1.09, 0.014], [0.018, 0.018, 0.006], { sides: 10, stacks: 4, color: [255, 230, 180] });
}

// Shelves along a cellar wall: cheese wheels and jars
export function cheeseShelf(w: number) {
    for (const x of [-w / 2, w / 2 - 0.05]) for (const z of [-0.2, 0.15]) block(x, 0, z, x + 0.05, 1.7, z + 0.05, BEAM);
    for (const y of [0.3, 0.75, 1.2, 1.65]) {
        block(-w / 2, y, -0.2, w / 2, y + 0.035, 0.2, OAK);
        if (y > 1.5) break;
        for (let x = -w / 2 + 0.2; x < w / 2 - 0.12; x += 0.33) b.addLoft([{ x, y: y + 0.035, w: 0.14, d: 0.14 }, { x, y: y + 0.13, w: 0.14, d: 0.14 }], { sides: 16, steps: 1, color: () => vary([206, 160, 84], 0.1) });
    }
}

export function bedsideRug(w: number, d: number) {
    b.addRoundedBox([0, 0.015, 0], [w, 0.03, d], 0.4, [236, 230, 216]);
}
