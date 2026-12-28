import * as pc from 'playcanvas';
import { app, cameraEntity } from './engine';

// --------------------------------------------------
// TREES
// Realistic snowy spruces, drawn in two levels of detail:
//
//  NEAR: a full 3D tree. A trunk, ~18 rings ("whorls") of drooping
//        branches, each branch a "card" with a painted needle texture
//        whose gaps are see-through, a layer of snow lying on top of
//        the branches, and a dense dark core so you can't see the sky
//        through the middle of the tree.
//  FAR:  three crossed pictures of a whole tree. From far away you
//        can't tell the difference, and it is ~200 times cheaper.
//
// Trees are grouped into square "cells" of forest. Every frame each
// cell picks the near or far version depending on its distance from
// the camera.
// --------------------------------------------------

export interface TreePlacement {
    x: number; y: number; z: number;
    size: number;       // overall scale
    stretch: number;    // extra height scale (slim or squat trees)
    angle: number;      // degrees around the trunk
    variant: number;    // which of the tree shapes to use
    // (real resorts) which kind of tree: Norway spruce, slim fir, larch
    // (bare in winter) or Swiss stone pine ("Arve"); overrides `variant`
    species?: 'spruce' | 'fir' | 'larch' | 'pine';
}

const BASE_HEIGHT = 9;          // metres, before scaling
const BASE_RADIUS = 2.6;        // widest branches, before scaling
const CELL_SIZE = 75;           // metres per forest cell
const NEAR_DISTANCE = 70;       // closer than this: full 3D trees
const VARIANTS = 4;             // 3 spruces of different build + 1 slim fir
const KIT_VARIANTS = 6;         // ...+ a bare winter larch + a Swiss stone pine (real resorts)
const LARCH = 4, PINE = 5;

// The shape of each kind of tree
interface TreeShape {
    droopiness: number;   // how much the branches hang (Norway spruce: a lot)
    radius: number;       // widest branches, as a share of BASE_RADIUS
    tiers: number;        // rings of branches from bottom to top
    taper: number;        // crown outline: <1 = full and round, >1 = narrow spire
    curtains: number;     // share of branches with hanging side twigs
    snow: number;         // how much snow lies on the branches
    core?: boolean;       // a dense dark middle (evergreens; not a bare larch)
    leader?: boolean;     // a pointed upright tip (not the round-topped pine)
    trunk?: number;       // trunk thickness at the foot (m)
    tint?: [number, number, number];    // colour of the needles (1 = as painted)
}
const SHAPES: TreeShape[] = [
    { droopiness: 1.0, radius: 1.0, tiers: 19, taper: 0.85, curtains: 0.6, snow: 1.0 },    // full Norway spruce
    { droopiness: 0.85, radius: 0.9, tiers: 17, taper: 1.0, curtains: 0.45, snow: 0.8 },  // average spruce
    { droopiness: 1.1, radius: 1.08, tiers: 16, taper: 0.75, curtains: 0.7, snow: 1.2 },  // old, heavy, snow-laden
    { droopiness: 0.4, radius: 0.62, tiers: 20, taper: 1.35, curtains: 0.1, snow: 0.7 },   // slim subalpine fir
    // European larch in winter: it sheds its needles, so a see-through
    // cone of short grey twiggy branches up a straight reddish trunk
    { droopiness: 0.5, radius: 0.88, tiers: 26, taper: 1.05, curtains: 0, snow: 0.55, core: false, trunk: 0.26 },
    // Swiss stone pine: dense, round-topped, dark blue-green, branches
    // curving upwards, low and bushy (grows right up to the tree line)
    { droopiness: -0.35, radius: 0.95, tiers: 22, taper: 0.5, curtains: 0, snow: 1.1, leader: false, trunk: 0.28, tint: [0.78, 0.9, 1.0] }
];

// ---------- PAINTED TEXTURES ----------

let seed = 9001;
function random(): number {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
}

const ATLAS = 1024;     // texture size in pixels (sharp needles up close)
const HALF = ATLAS / 2;

// A spruce branch seen from above: a stem with side twigs covered in
// short needles, dark inside and fresher green at the tips.
// (x, y) = base of the branch, `angle` = the direction it points.
function paintFrond(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, length: number, scale = 1) {
    const dirX = Math.cos(angle), dirY = Math.sin(angle);
    const sideX = -dirY, sideY = dirX;

    // Main stem
    ctx.strokeStyle = 'rgb(52, 44, 30)';
    ctx.lineWidth = 3 * scale;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dirX * length, y + dirY * length);
    ctx.stroke();

    // Work out the side twigs first, shorter towards the tip
    interface Twig { bx: number; by: number; tx: number; ty: number; length: number; t: number }
    const twigs: Twig[] = [];
    const twigCount = Math.round(28 * Math.max(0.4, length / 480));
    for (let i = 1; i < twigCount; i++) {
        const t = i / twigCount;
        const bx = x + dirX * length * t, by = y + dirY * length * t;
        for (const side of [-1, 1]) {
            const twigLength = length * 0.24 * (1 - 0.75 * t) * (0.75 + random() * 0.45);
            const twigAngle = 0.95 + (random() - 0.5) * 0.3;     // swept forwards
            const tx = dirX * Math.cos(twigAngle) + side * sideX * Math.sin(twigAngle);
            const ty = dirY * Math.cos(twigAngle) + side * sideY * Math.sin(twigAngle);
            twigs.push({ bx, by, tx, ty, length: twigLength, t });
        }
    }

    // A solid body of needles first: a feathery leaf-shaped blob, so the
    // branch stays solid when the texture is shrunk for distant trees
    for (const twig of twigs) {
        ctx.strokeStyle = `rgb(${28 + random() * 8 | 0}, ${52 + random() * 12 | 0}, ${40 + random() * 6 | 0})`;
        ctx.lineWidth = Math.max(2, twig.length * 0.46);
        ctx.beginPath();
        ctx.moveTo(twig.bx, twig.by);
        ctx.lineTo(twig.bx + twig.tx * twig.length * 0.85, twig.by + twig.ty * twig.length * 0.85);
        ctx.stroke();
    }

    for (const twig of twigs) {
        const { bx, by, tx, ty, t } = twig;
        const twigLength = twig.length;

        ctx.strokeStyle = 'rgb(48, 42, 30)';
        ctx.lineWidth = 1.4 * scale;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + tx * twigLength, by + ty * twigLength);
        ctx.stroke();

        // Needles along the twig
        const needleCount = Math.max(4, Math.round(twigLength / (2.2 * scale)));
        for (let n = 0; n < needleCount; n++) {
            const s = n / needleCount;
            const nx = bx + tx * twigLength * s, ny = by + ty * twigLength * s;
            const fresh = s * 0.8 + t * 0.2 + random() * 0.25;      // lighter at the tips
            // Winter spruce needles: dark blue-green, only a little
            // lighter at the tips (not the bright green of a plastic tree)
            const r = 28 + fresh * 26 + random() * 8;
            const g = 56 + fresh * 40 + random() * 12;
            const b = 44 + fresh * 22 + random() * 8;
            ctx.strokeStyle = `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
            ctx.lineWidth = (1.1 + random() * 0.7) * scale;
            const needleLength = (5 + random() * 4) * scale;
            for (const needleSide of [-1, 1]) {
                const a = Math.atan2(ty, tx) + needleSide * (0.6 + random() * 0.5);
                ctx.beginPath();
                ctx.moveTo(nx, ny);
                ctx.lineTo(nx + Math.cos(a) * needleLength, ny + Math.sin(a) * needleLength);
                ctx.stroke();
            }
        }
    }
}

// A bare larch branch in winter: grey-brown twigs, forking, with the
// little knobbly short shoots where next spring's needles will grow
function paintBareBranch(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, length: number, scale = 1) {
    const twig = (x0: number, y0: number, a: number, len: number, width: number, depth: number) => {
        let px = x0, py = y0, heading = a;
        const steps = Math.max(2, Math.round(len / (16 * scale)));
        for (let i = 0; i < steps; i++) {
            const t = i / steps;
            heading += (random() - 0.5) * 0.35;                    // twigs zig-zag a little
            const nx = px + Math.cos(heading) * len / steps, ny = py + Math.sin(heading) * len / steps;
            const v = 78 + random() * 30;
            ctx.strokeStyle = `rgb(${v + 22 | 0}, ${v + 8 | 0}, ${v - 4 | 0})`;
            ctx.lineWidth = Math.max(1, width * (1 - 0.7 * t) * scale);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(nx, ny);
            ctx.stroke();
            // short shoots: small dark knobs along the older twigs
            if (depth < 2 && random() < 0.55) {
                ctx.fillStyle = 'rgb(70, 58, 48)';
                ctx.beginPath();
                ctx.arc(nx + (random() - 0.5) * 4 * scale, ny + (random() - 0.5) * 4 * scale, (1.2 + random() * 1.3) * scale, 0, Math.PI * 2);
                ctx.fill();
            }
            // side twigs fork off both ways, swept forwards; they fork
            // again into fine twiglets, so the crown is a dense grey haze
            if (depth < 3 && i > 0) {
                for (const side of [-1, 1]) {
                    if (random() > [1, 0.85, 0.6][depth]) continue;
                    const share = [0.42, 0.5, 0.55][depth];
                    twig(nx, ny, heading + side * (0.5 + random() * 0.45), len * share * (1 - 0.55 * t) * (0.7 + random() * 0.5),
                        width * 0.55, depth + 1);
                }
            }
            px = nx; py = ny;
        }
    };
    twig(x, y, angle, length, 5, 0);
}

// Larch bark: thick, cracked into reddish-brown plates with grey ridges
function paintLarchBark(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    ctx.fillStyle = 'rgb(96, 66, 52)';
    ctx.fillRect(x, y, w, h);
    for (let i = 0; i < 140; i++) {
        const v = random();
        ctx.fillStyle = v > 0.6 ? `rgb(${120 + v * 30 | 0}, ${112 + v * 26 | 0}, ${104 + v * 20 | 0})` : `rgb(${60 + v * 40 | 0}, ${40 + v * 24 | 0}, ${32 + v * 16 | 0})`;
        ctx.fillRect(x + random() * w, y + random() * h, 1 + random() * 3, 2 + random() * 7);
    }
}

// Clumps of snow lying along a branch
function paintSnow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, length: number, width: number, scale = 1) {
    const dirX = Math.cos(angle), dirY = Math.sin(angle);
    const sideX = -dirY, sideY = dirX;

    // Snow settles in a blanket along the middle of the branch, thinning
    // out towards the tip, with small loose clumps around its edges
    const clump = (cx: number, cy: number, radius: number) => {
        ctx.fillStyle = 'rgb(170, 186, 206)';                      // shaded underside
        ctx.beginPath();
        ctx.ellipse(cx + 1.5 * scale, cy + 2.5 * scale, radius, radius * 0.75, angle, 0, Math.PI * 2);
        ctx.fill();
        const shade = 232 + random() * 20;
        ctx.fillStyle = `rgb(${shade | 0}, ${Math.min(255, shade + 3) | 0}, ${Math.min(255, shade + 9) | 0})`;
        ctx.beginPath();
        ctx.ellipse(cx, cy, radius * 0.92, radius * 0.7, angle, 0, Math.PI * 2);
        ctx.fill();
    };

    // The blanket: many overlapping clumps hugging the stem
    const steps = Math.round(60 * Math.max(0.3, length / 480));
    for (let i = 0; i < steps; i++) {
        const t = (i / steps) * 0.9;
        const blanket = width * 0.32 * (1 - 0.8 * t);
        for (let k = 0; k < 3; k++) {
            const spread = (random() - 0.5) * blanket;
            clump(
                x + dirX * length * t + sideX * spread,
                y + dirY * length * t + sideY * spread,
                (blanket * 0.55 + random() * 4 * scale) * (0.7 + random() * 0.5)
            );
        }
    }

    // Loose clumps on the twigs
    const loose = Math.round(50 * Math.max(0.3, length / 480));
    for (let i = 0; i < loose; i++) {
        const t = random() * 0.85;
        const spread = width * (1 - 0.75 * t) * (random() - 0.5) * 0.85;
        clump(x + dirX * length * t + sideX * spread, y + dirY * length * t + sideY * spread, (2 + random() * 4) * scale);
    }
}

// Rough grey-brown bark
function paintBark(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    ctx.fillStyle = 'rgb(70, 58, 48)';
    ctx.fillRect(x, y, w, h);
    for (let i = 0; i < 160; i++) {
        const v = 40 + random() * 50;
        ctx.fillStyle = `rgb(${v + 10 | 0}, ${v | 0}, ${v - 8 | 0})`;
        ctx.fillRect(x + random() * w, y + random() * h, 1 + random() * 2, 3 + random() * 6);
    }
}

function canvasToTexture(canvas: HTMLCanvasElement, name: string): pc.Texture {
    const ctx = canvas.getContext('2d')!;
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    // Spread the colour of each leaf into the see-through pixels around
    // it, so blurry (far away) versions of the texture don't get dark
    // or white fringes
    const data = new Uint8ClampedArray(pixels);
    const w = canvas.width, h = canvas.height;
    const source = new Uint8ClampedArray(data.length);
    for (let pass = 0; pass < 4; pass++) {
        source.set(data);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const i = (y * w + x) * 4;
                if (source[i + 3] > 0) continue;
                let r = 0, g = 0, b = 0, n = 0;
                // (the four neighbours; written out: this runs for every pixel)
                if (x + 1 < w) { const j = i + 4; if (source[j + 3] !== 0) { r += source[j]; g += source[j + 1]; b += source[j + 2]; n++; } }
                if (x > 0) { const j = i - 4; if (source[j + 3] !== 0) { r += source[j]; g += source[j + 1]; b += source[j + 2]; n++; } }
                if (y + 1 < h) { const j = i + w * 4; if (source[j + 3] !== 0) { r += source[j]; g += source[j + 1]; b += source[j + 2]; n++; } }
                if (y > 0) { const j = i - w * 4; if (source[j + 3] !== 0) { r += source[j]; g += source[j + 1]; b += source[j + 2]; n++; } }
                if (n) { data[i] = r / n; data[i + 1] = g / n; data[i + 2] = b / n; data[i + 3] = 1; }
            }
        }
    }
    // The fringe pixels were only marked (alpha 1) to spread colour; make
    // them fully see-through again
    for (let i = 3; i < data.length; i += 4) if (data[i] === 1) data[i] = 0;

    const texture = new pc.Texture(app.graphicsDevice, {
        name,
        width: canvas.width,
        height: canvas.height,
        format: pc.PIXELFORMAT_SRGBA8,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE,
        addressV: pc.ADDRESS_CLAMP_TO_EDGE,
        anisotropy: 8,
        levels: buildMipmaps(new Uint8Array(data.buffer), canvas.width, canvas.height)
    });
    return texture;
}

// Smaller copies of the texture for far-away trees ("mipmaps").
// Normally thin branches blur into half see-through pixels and then get
// cut away, so distant trees turn into thin sticks. Here each smaller
// copy has its see-through-ness boosted until it covers the same share
// of the picture as the full-size texture, so trees keep their shape.
const ALPHA_CUTOFF = 0.35 * 255;

function coverage(pixels: Uint8Array, scale: number): number {
    let covered = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] * scale > ALPHA_CUTOFF) covered++;
    return covered / (pixels.length / 4);
}

function buildMipmaps(base: Uint8Array, width: number, height: number): Uint8Array[] {
    const levels: Uint8Array[] = [base];
    const target = coverage(base, 1);
    let source = base, w = width, h = height;

    while (w > 1 || h > 1) {
        const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1);
        const averaged = new Uint8Array(nw * nh * 4);
        for (let y = 0; y < nh; y++) {
            for (let x = 0; x < nw; x++) {
                for (let c = 0; c < 4; c++) {
                    let sum = 0;
                    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                        const sx = Math.min(w - 1, x * 2 + dx), sy = Math.min(h - 1, y * 2 + dy);
                        sum += source[(sy * w + sx) * 4 + c];
                    }
                    averaged[(y * nw + x) * 4 + c] = sum / 4;
                }
            }
        }

        // Find how much to boost the alpha to keep the same coverage
        let low = 1, high = 6;
        for (let i = 0; i < 10; i++) {
            const mid = (low + high) / 2;
            if (coverage(averaged, mid) < target) low = mid; else high = mid;
        }
        const boosted = new Uint8Array(averaged);
        for (let i = 3; i < boosted.length; i += 4) boosted[i] = Math.min(255, averaged[i] * high);

        levels.push(boosted);
        source = averaged;      // keep halving the un-boosted version
        w = nw; h = nh;
    }
    return levels;
}

// Layout of the near-tree texture ("atlas"), in pixels:
//   left half:  one branch, base at the bottom, tip at the top
//   right half: the snow lying on that branch
//   top-left / top-right corners: bark, and the dense inner needles
const FROND_BASE_Y = ATLAS - 6;
const FROND_LENGTH = ATLAS - 50;
const BARK_BOX = [2, 2, 40, 40];      // (small: the tips of the branches reach up to y = 44)
const CORE_BOX = [HALF - 42, 2, 40, 40];

function createNearTexture(): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS;
    canvas.height = ATLAS;
    const ctx = canvas.getContext('2d')!;
    ctx.lineCap = 'round';

    paintFrond(ctx, HALF / 2, FROND_BASE_Y, -Math.PI / 2, FROND_LENGTH, 1.3);
    paintSnow(ctx, HALF + HALF / 2, FROND_BASE_Y, -Math.PI / 2, FROND_LENGTH, HALF * 0.55, 1.6);
    paintBark(ctx, BARK_BOX[0], BARK_BOX[1], BARK_BOX[2], BARK_BOX[3]);

    // Dense dark needles for the core of the tree
    ctx.fillStyle = 'rgb(32, 54, 44)';
    ctx.fillRect(CORE_BOX[0], CORE_BOX[1], CORE_BOX[2], CORE_BOX[3]);
    for (let i = 0; i < 500; i++) {
        const v = random();
        ctx.fillStyle = v > 0.92
            ? 'rgb(200, 210, 222)'                                          // a little snow caught inside
            : `rgb(${24 + v * 24 | 0}, ${44 + v * 40 | 0}, ${36 + v * 22 | 0})`;
        ctx.fillRect(CORE_BOX[0] + random() * CORE_BOX[2], CORE_BOX[1] + random() * CORE_BOX[3], 1, 2 + random() * 3);
    }

    return canvasToTexture(canvas, 'Spruce Branches');
}

// A whole snowy spruce, seen from the side, for far-away trees
function createFarTexture(): pc.Texture {
    const width = 256, height = 512;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.lineCap = 'round';

    const centre = width / 2;
    const top = 6, bottom = height - 4;
    const crownBottom = bottom - (height * 1.0) / BASE_HEIGHT;   // crown starts ~1 m up

    paintBark(ctx, centre - 5, crownBottom - 40, 10, bottom - crownBottom + 40);

    // Branches from the bottom up, both sides, drooping
    const tiers = 26;
    for (let i = 0; i < tiers; i++) {
        const t = i / tiers;
        const y = crownBottom - (crownBottom - top) * t;
        const fullReach = (width / 2 - 3) * Math.pow(1 - t, 0.85) + 6;
        for (const side of [-1, 1]) {
            const reach = fullReach * (0.75 + random() * 0.25);
            const droop = 0.22 + 0.2 * random();
            const angle = side > 0 ? droop : Math.PI - droop;
            paintFrond(ctx, centre, y, angle, reach, 0.5);
            paintSnow(ctx, centre, y - 3, angle, reach * 0.95, 20, 0.45);
        }
    }

    return canvasToTexture(canvas, 'Spruce Far');
}

// The bare larch, same layout as the spruce atlas (so the same branch
// cards fit): twigs on the left, the snow lying on them on the right
function createLarchTexture(): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS;
    canvas.height = ATLAS;
    const ctx = canvas.getContext('2d')!;
    ctx.lineCap = 'round';
    paintBareBranch(ctx, HALF / 2, FROND_BASE_Y, -Math.PI / 2, FROND_LENGTH, 1.6);
    // only a thin line of snow can lie on bare twigs
    paintSnow(ctx, HALF + HALF / 2, FROND_BASE_Y, -Math.PI / 2, FROND_LENGTH * 0.8, HALF * 0.22, 1.0);
    paintLarchBark(ctx, BARK_BOX[0], BARK_BOX[1], BARK_BOX[2], BARK_BOX[3]);
    return canvasToTexture(canvas, 'Larch Branches');
}

// A whole bare larch from the side, for far-away trees
function createLarchFarTexture(): pc.Texture {
    const width = 256, height = 512;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.lineCap = 'round';
    const centre = width / 2;
    const top = 4, bottom = height - 4;
    const crownBottom = bottom - height * 1.4 / BASE_HEIGHT;
    paintLarchBark(ctx, centre - 5, top + 20, 10, bottom - top - 20);
    const tiers = 30;
    for (let i = 0; i < tiers; i++) {
        const t = i / tiers;
        const y = crownBottom - (crownBottom - top) * t;
        const fullReach = (width / 2 - 4) * Math.pow(1 - t, 1.0) + 6;
        for (const side of [-1, 1]) {
            const reach = fullReach * (0.7 + random() * 0.3);
            const droop = 0.15 + 0.2 * random();
            const angle = side > 0 ? droop : Math.PI - droop;
            paintBareBranch(ctx, centre, y, angle, reach, 0.6);
            paintSnow(ctx, centre, y - 2, angle, reach * 0.7, 6, 0.3);
        }
    }
    return canvasToTexture(canvas, 'Larch Far');
}

function foliageMaterial(texture: pc.Texture, fill = 0): pc.StandardMaterial {
    const material = new pc.StandardMaterial();
    // Light bounced up from the sunny snow and from the bright sky reaches
    // into the shade of a tree too: without it, the shady side of a dense
    // tree is black. (A little of the needles' own colour, darker inside
    // the tree where the branches are shaded)
    if (fill > 0) {
        material.emissiveMap = texture;
        material.emissive = new pc.Color(fill * 0.85, fill, fill * 0.95);
        material.emissiveVertexColor = true;
    }
    material.useMetalness = true;
    material.metalness = 0;
    material.gloss = 0.18;
    material.diffuseMap = texture;
    material.diffuseVertexColor = true;
    material.opacityMap = texture;
    material.opacityMapChannel = 'a';
    material.alphaTest = 0.35;
    material.alphaToCoverage = true;          // smooth needle edges with anti-aliasing
    material.cull = pc.CULLFACE_NONE;         // branches are seen from above and below
    // (both sides lit alike: light shines through a spray of needles, so
    // a branch seen from below isn't black)
    material.twoSidedLighting = false;
    material.update();
    return material;
}

// ---------- NEAR TREE MODEL ----------

class TreeBuilder {
    positions: number[] = [];
    normals: number[] = [];
    uvs: number[] = [];
    colors: number[] = [];
    indices: number[] = [];

    // colour of the needles/bark (snow is never tinted)
    tint: [number, number, number] = [1, 1, 1];

    vertex(p: pc.Vec3, n: pc.Vec3, u: number, v: number, shade: number, plain = false) {
        this.positions.push(p.x, p.y, p.z);
        this.normals.push(n.x, n.y, n.z);
        this.uvs.push(u, v);
        const t = plain ? [1, 1, 1] : this.tint;
        this.colors.push(
            Math.round(255 * Math.min(1, shade * t[0])),
            Math.round(255 * Math.min(1, shade * t[1])),
            Math.round(255 * Math.min(1, shade * t[2])), 255);
        return this.positions.length / 3 - 1;
    }

    quad(a: number, b: number, c: number, d: number) {
        this.indices.push(a, b, c, a, c, d);
    }

    toMesh(): pc.Mesh {
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(this.positions);
        mesh.setNormals(this.normals);
        mesh.setUvs(0, this.uvs);
        mesh.setColors32(this.colors);
        mesh.setIndices(this.indices);
        mesh.update();
        return mesh;
    }
}

// Texture coordinates of a pixel in the atlas
const atlasU = (x: number) => x / ATLAS;
const atlasV = (y: number) => y / ATLAS;

function buildNearTree(variant: number): pc.Mesh {
    seed = 4242 + variant * 977;
    const b = new TreeBuilder();
    const up = new pc.Vec3(0, 1, 0);

    const shape = SHAPES[variant];
    const droopiness = shape.droopiness;
    const radius = BASE_RADIUS * shape.radius;
    b.tint = shape.tint ?? [1, 1, 1];

    // --- Trunk: a tapering tube with bark ---
    const sides = 7;
    // (it ends inside the topmost little branches: no bare pole sticking out)
    const trunkTop = shape.leader === false ? BASE_HEIGHT * 0.8 : BASE_HEIGHT - 0.2;
    for (let ring = 0; ring <= 1; ring++) {
        const y = ring ? trunkTop : -0.3;
        const r = ring ? 0.03 : shape.trunk ?? 0.2;
        for (let s = 0; s <= sides; s++) {
            const a = (s / sides) * Math.PI * 2;
            const n = new pc.Vec3(Math.cos(a), 0, Math.sin(a));
            b.vertex(new pc.Vec3(n.x * r, y, n.z * r), n,
                atlasU(BARK_BOX[0] + BARK_BOX[2] * s / sides), atlasV(BARK_BOX[1] + BARK_BOX[3] * (1 - ring)), 0.9);
        }
    }
    for (let s = 0; s < sides; s++) b.quad(s, s + sides + 1, s + sides + 2, s + 1);

    // --- Dense dark core (stops the sky showing through the middle) ---
    if (shape.core !== false) {
    const coreStart = b.positions.length / 3;
    const coreBottom = 1.1, coreTop = BASE_HEIGHT * 0.72;
    for (let ring = 0; ring <= 1; ring++) {
        const y = ring ? coreTop : coreBottom;
        const r = ring ? 0.05 : radius * 0.2;
        for (let s = 0; s <= sides; s++) {
            const a = (s / sides) * Math.PI * 2;
            // Lit from above like the branches around it (lit from the
            // side, the shady half turned into a black cone)
            const n = new pc.Vec3(Math.cos(a) * 0.3, 1, Math.sin(a) * 0.3).normalize();
            b.vertex(new pc.Vec3(Math.cos(a) * r, y, Math.sin(a) * r), n,
                atlasU(CORE_BOX[0] + CORE_BOX[2] * s / sides), atlasV(CORE_BOX[1] + CORE_BOX[3] * ring), 0.5);
        }
    }
    for (let s = 0; s < sides; s++) b.quad(coreStart + s, coreStart + s + sides + 1, coreStart + s + sides + 2, coreStart + s + 1);
    }

    // --- Branch whorls ---
    // Real trees are never perfectly regular: the rings are unevenly
    // spaced, branches have different lengths (a ragged outline), now
    // and then one is missing, and short branches fill the gaps between
    // the rings so you can't see through the crown.
    const tiers = shape.tiers;
    const crownBottom = 0.8 + random() * 0.3;
    let azimuth = random() * Math.PI * 2;

    for (let tier = 0; tier < tiers; tier++) {
        const t = (tier + (random() - 0.5) * 0.5) / tiers;
        // (pointed trees carry their branches nearly to the top)
        const ceiling = BASE_HEIGHT - (shape.leader === false ? 1.2 : 0.75);
        const height = crownBottom + (ceiling - crownBottom) * Math.pow(Math.max(0, t), 0.95);
        const reach = radius * Math.pow(Math.max(0, 1 - t), shape.taper) + 0.22;
        const branchCount = 6 + Math.floor(random() * 3) - (t > 0.75 ? 2 : 0);
        const lowerShade = 0.7 + 0.3 * t;         // lower branches get less light

        azimuth += 2.4;     // golden angle: no branch sits right above another
        for (let i = 0; i < branchCount; i++) {
            if (random() < 0.08) continue;        // a broken-off branch
            const angle = azimuth + (i / branchCount) * Math.PI * 2 + (random() - 0.5) * 0.6;
            const length = reach * (0.68 + random() * 0.5);
            const curtain = t < 0.8 && random() < shape.curtains;
            addBranch(b, angle, height + (random() - 0.5) * 0.18, length, droopiness, lowerShade, up,
                shape.snow * (0.45 + random() * 0.75), curtain);
        }

        // Short in-between branches
        if (t < 0.85) {
            const fillHeight = height + (BASE_HEIGHT - 1.2 - crownBottom) / tiers * 0.5;
            for (let i = 0; i < 2; i++) {
                const angle = azimuth + 1.2 + (i / 2) * Math.PI * 2 + (random() - 0.5) * 0.8;
                addBranch(b, angle, fillHeight, reach * (0.45 + random() * 0.25), droopiness * 0.8, lowerShade * 0.9, up,
                    0, false, false);
            }
        }
    }

    // --- Leader: the upright tip of the tree ---
    // (a stone pine has a round top instead: two or three short upright
    // branches in the crown)
    if (shape.leader === false) {
        // a dome of short branches curving up round the top
        const dome = [
            { y: BASE_HEIGHT - 1.1, length: radius * 0.5, count: 7 },
            { y: BASE_HEIGHT - 0.8, length: radius * 0.38, count: 6 },
            { y: BASE_HEIGHT - 0.55, length: radius * 0.26, count: 5 },
            { y: BASE_HEIGHT - 0.35, length: radius * 0.14, count: 4 }
        ];
        for (const tier of dome) {
            azimuth += 2.4;
            for (let i = 0; i < tier.count; i++) {
                const a = azimuth + (i / tier.count) * Math.PI * 2 + (random() - 0.5) * 0.5;
                addBranch(b, a, tier.y, tier.length * (0.8 + random() * 0.4), -0.6, 1, up, shape.snow, false, false);
            }
        }
    }
    // A spruce, fir or larch ends in a short leader: the top shoot with
    // a few small branches round it, getting shorter up to the very top
    // (not a flat card, which looked like a brush stuck on top)
    if (shape.leader !== false) {
        const topTiers = [
            { y: BASE_HEIGHT - 0.65, length: 0.5, count: 6 },
            { y: BASE_HEIGHT - 0.5, length: 0.4, count: 5 },
            { y: BASE_HEIGHT - 0.37, length: 0.3, count: 5 },
            { y: BASE_HEIGHT - 0.25, length: 0.2, count: 4 },
            { y: BASE_HEIGHT - 0.14, length: 0.12, count: 3 }
        ];
        for (const tier of topTiers) {
            azimuth += 2.4;
            for (let i = 0; i < tier.count; i++) {
                const angle = azimuth + (i / tier.count) * Math.PI * 2 + (random() - 0.5) * 0.5;
                // (pointing a little upwards, as young top shoots do)
                addBranch(b, angle, tier.y, tier.length * (0.85 + random() * 0.3), -0.5, 1, up,
                    shape.snow * 0.6, false, false);
            }
        }
    }

    return b.toMesh();
}

// One branch: a gently curved card with the needle texture, and a
// second card just above it carrying the snow
function addBranch(b: TreeBuilder, angle: number, height: number, length: number, droopiness: number, shade: number, up: pc.Vec3,
    snow = 1, curtain = false, detailed = true, base = { x: 0, z: 0 }) {
    const out = new pc.Vec3(Math.cos(angle), 0, Math.sin(angle));
    const across = new pc.Vec3(-out.z, 0, out.x);
    const width = length * 0.68;
    const roll = (random() - 0.5) * 0.4;       // branches aren't perfectly flat
    const upturn = droopiness * 0.1 * length * (0.5 + random());

    // Height of the branch's middle line at d (0 = trunk, 1 = tip):
    // spruce branches dip down, droop more towards the tip, and the very
    // tip turns up a little again
    const dropAt = (d: number) => {
        const along = 0.12 + d * length;
        return droopiness * (0.12 * along + 0.24 * length * d * d) - 0.06 * length * d - upturn * Math.pow(d, 4);
    };

    const layers = snow > 0.15 ? ['needles', 'snow'] as const : ['needles'] as const;
    for (const layer of layers) {
        const lift = layer === 'snow' ? 0.05 : 0;
        const first = b.positions.length / 3;
        // Snow lies on the inner, stiffer part of the branch; less of it
        // reaches the thin tip, and some branches carry more than others
        const layerLength = layer === 'snow' ? length * (0.55 + 0.35 * Math.min(1, snow)) : length;
        const layerWidth = layer === 'snow' ? width * Math.min(1.05, 0.55 + 0.4 * snow) : width;
        // The curve of the needles needs 3 pieces; the snow and the small
        // in-between branches look the same with 2 (fewer triangles)
        const segments = layer === 'needles' && detailed ? 3 : 2;

        for (let s = 0; s <= segments; s++) {
            const d = s / segments;
            const along = 0.12 + d * layerLength;
            const centre = new pc.Vec3(base.x + out.x * along, height - dropAt(d * layerLength / length) + lift, base.z + out.z * along);
            const tilt = roll * layerWidth;
            const v = atlasV(FROND_BASE_Y - FROND_LENGTH * d);
            const uLeft = layer === 'snow' ? atlasU(HALF) : atlasU(0);
            const uRight = layer === 'snow' ? atlasU(ATLAS) : atlasU(HALF);
            // Darker where the branch meets the trunk (inside the tree)
            const vertexShade = layer === 'snow' ? 1 : shade * (0.7 + 0.3 * d);
            // (pointing out of the crown as well as up: the sunny side of
            // the tree is bright, the far side in its own shade, so the
            // crown looks round rather than evenly lit)
            const normal = up.clone().add(new pc.Vec3(out.x * 0.7, 0, out.z * 0.7)).normalize();

            // Cross-section shaped like a roof: the middle of the branch
            // is highest and the side twigs hang down like a curtain
            // (snow on top makes a white ridge you can see from the side)
            const hang = layerWidth * (layer === 'snow' ? 0.18 : 0.28) * (0.4 + 0.6 * d);
            const uMid = (uLeft + uRight) / 2;
            const plain = layer === 'snow';
            b.vertex(new pc.Vec3(centre.x - across.x * layerWidth / 2, centre.y - tilt / 2 - hang, centre.z - across.z * layerWidth / 2), normal, uLeft, v, vertexShade * 0.88, plain);
            b.vertex(new pc.Vec3(centre.x, centre.y, centre.z), normal, uMid, v, vertexShade, plain);
            b.vertex(new pc.Vec3(centre.x + across.x * layerWidth / 2, centre.y + tilt / 2 - hang, centre.z + across.z * layerWidth / 2), normal, uRight, v, vertexShade * 0.88, plain);
        }
        for (let s = 0; s < segments; s++) {
            const i = first + s * 3;
            b.quad(i, i + 1, i + 4, i + 3);
            b.quad(i + 1, i + 2, i + 5, i + 4);
        }
    }

    // Hanging twigs: on Norway spruces the side twigs hang straight down
    // from the branch like a curtain. A card hangs under the outer part
    // of the branch, with the needle texture's tip pointing down.
    if (curtain) {
        const from = 0.3, to = 0.95;
        const depth = length * 0.32 * droopiness;
        const first = b.positions.length / 3;
        const steps = 2;
        for (let s = 0; s <= steps; s++) {
            const d = from + (to - from) * (s / steps);
            const along = 0.12 + d * length;
            const top = new pc.Vec3(base.x + out.x * along, height - dropAt(d) - 0.04, base.z + out.z * along);
            // Swing a little to one side so it isn't a perfectly flat sheet
            const swing = (s - steps / 2) * 0.06;
            const bottom = new pc.Vec3(top.x + across.x * swing, top.y - depth * (0.6 + 0.4 * (s / steps)), top.z + across.z * swing);
            const u = atlasU(HALF * (0.15 + 0.7 * (s / steps)));
            const normal = new pc.Vec3(across.x, 0.3, across.z).normalize();
            b.vertex(top, normal, u, atlasV(FROND_BASE_Y - FROND_LENGTH * 0.35), shade * 0.85);
            b.vertex(bottom, normal, u, atlasV(FROND_BASE_Y - FROND_LENGTH * 0.95), shade * 0.95);
        }
        for (let s = 0; s < steps; s++) {
            const i = first + s * 2;
            b.quad(i, i + 2, i + 3, i + 1);
        }
    }

    // Side sprays: smaller twigs fanning out from each side of a big
    // branch, so its outline is feathery rather than one flat blade
    if (detailed && length > 0.7) {
        for (const side of [-1, 1]) {
            const d0 = 0.28 + random() * 0.2;
            const along0 = 0.12 + d0 * length;
            addBranch(b, angle + side * (0.55 + random() * 0.25), height - dropAt(d0) - 0.03,
                length * (0.36 + random() * 0.14), droopiness * 1.1, shade * 0.92, up, 0, false, false,
                { x: base.x + out.x * along0, z: base.z + out.z * along0 });
        }
    }
}

// ---------- FAR TREE MODEL ----------

// Darker than the painted picture so far trees match the near ones,
// whose insides are shaded by their own branches
const FAR_SHADE = 0.62;
// The fill light in the shade of near trees (see foliageMaterial)
const NEAR_FILL = 0.75;

function buildFarTree(width = 1, tint: [number, number, number] = [1, 1, 1]): pc.Mesh {
    const b = new TreeBuilder();
    b.tint = tint;
    const halfWidth = BASE_RADIUS * 1.05 * width;

    for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI;
        const side = new pc.Vec3(Math.cos(a), 0, Math.sin(a));
        // Normals point mostly up so the far trees are lit like the near
        // ones (a flat card facing sideways would look too dark or bright)
        const n = new pc.Vec3(-side.z * 0.5, 0.85, side.x * 0.5).normalize();
        const first = b.vertex(new pc.Vec3(-side.x * halfWidth, -0.1, -side.z * halfWidth), n, 0, 1, FAR_SHADE);
        b.vertex(new pc.Vec3(side.x * halfWidth, -0.1, side.z * halfWidth), n, 1, 1, FAR_SHADE);
        b.vertex(new pc.Vec3(side.x * halfWidth, BASE_HEIGHT, side.z * halfWidth), n, 1, 0, FAR_SHADE);
        b.vertex(new pc.Vec3(-side.x * halfWidth, BASE_HEIGHT, -side.z * halfWidth), n, 0, 0, FAR_SHADE);
        b.quad(first, first + 1, first + 2, first + 3);
    }
    return b.toMesh();
}

// ---------- FOREST CELLS ----------

interface ForestCell {
    centre: pc.Vec3;
    near: pc.Entity;
    far: pc.Entity;
}

const cells: ForestCell[] = [];

function instanced(mesh: pc.Mesh, material: pc.Material, matrices: number[]): pc.MeshInstance {
    const vertexBuffer = new pc.VertexBuffer(
        app.graphicsDevice,
        pc.VertexFormat.getDefaultInstancingFormat(app.graphicsDevice),
        matrices.length / 16,
        { data: new Float32Array(matrices) }
    );
    const instance = new pc.MeshInstance(mesh, material);
    instance.setInstancing(vertexBuffer, true);
    return instance;
}

// Scenery says spruce (0) or fir (1); spruces are spread over the three
// spruce shapes (picked from the tree's random angle, so it never changes)
function shapeOf(tree: TreePlacement): number {
    if (tree.variant % 2 === 1) return 3;
    return Math.floor((((tree.angle % 360) + 360) % 360) / 120) % 3;
}

export function createTrees(trees: TreePlacement[]) {
    const nearMaterial = foliageMaterial(createNearTexture(), NEAR_FILL);
    const farMaterial = foliageMaterial(createFarTexture());
    const nearMeshes = Array.from({ length: VARIANTS }, (_, v) => buildNearTree(v));
    const farMesh = buildFarTree();

    // Sort the trees into cells
    const groups = new Map<string, TreePlacement[]>();
    for (const tree of trees) {
        const key = `${Math.floor(tree.x / CELL_SIZE)},${Math.floor(tree.z / CELL_SIZE)}`;
        let list = groups.get(key);
        if (!list) groups.set(key, list = []);
        list.push(tree);
    }

    const matrix = new pc.Mat4();
    const position = new pc.Vec3();
    const rotation = new pc.Quat();
    const scale = new pc.Vec3();

    for (const [key, list] of groups) {
        const [cx, cz] = key.split(',').map(Number);
        const perVariant: number[][] = Array.from({ length: VARIANTS }, () => []);
        const all: number[] = [];
        let minY = Infinity, maxY = -Infinity;

        for (const tree of list) {
            position.set(tree.x, tree.y, tree.z);
            rotation.setFromEulerAngles(0, tree.angle, 0);
            scale.set(tree.size, tree.size * tree.stretch, tree.size);
            matrix.setTRS(position, rotation, scale);
            for (let i = 0; i < 16; i++) {
                perVariant[shapeOf(tree)].push(matrix.data[i]);
                all.push(matrix.data[i]);
            }
            minY = Math.min(minY, tree.y);
            maxY = Math.max(maxY, tree.y + BASE_HEIGHT * 2);
        }

        const centre = new pc.Vec3((cx + 0.5) * CELL_SIZE, (minY + maxY) / 2, (cz + 0.5) * CELL_SIZE);
        const box = new pc.BoundingBox(centre, new pc.Vec3(CELL_SIZE / 2 + 6, (maxY - minY) / 2 + 2, CELL_SIZE / 2 + 6));

        const near = new pc.Entity(`Forest ${key} near`);
        near.addComponent('render', {
            meshInstances: perVariant
                .map((matrices, v) => matrices.length ? instanced(nearMeshes[v], nearMaterial, matrices) : null)
                .filter((m): m is pc.MeshInstance => m !== null),
            castShadows: true
        });
        near.render!.customAabb = box;

        const far = new pc.Entity(`Forest ${key} far`);
        far.addComponent('render', {
            meshInstances: [instanced(farMesh, farMaterial, all)],
            castShadows: true
        });
        far.render!.customAabb = box;

        app.root.addChild(near);
        app.root.addChild(far);
        cells.push({ centre, near, far });
    }

    updateTreeDetail();
    app.on('update', updateTreeDetail);
}

// Near cells get the full trees, far cells the cheap pictures
function updateTreeDetail() {
    const camera = cameraEntity.getPosition();
    for (const cell of cells) {
        // Distance to the closest point of the cell (not its centre)
        const dx = Math.max(0, Math.abs(camera.x - cell.centre.x) - CELL_SIZE / 2);
        const dz = Math.max(0, Math.abs(camera.z - cell.centre.z) - CELL_SIZE / 2);
        const isNear = Math.hypot(dx, dz) < NEAR_DISTANCE;
        if (cell.near.enabled !== isNear) {
            cell.near.enabled = isNear;
            cell.far.enabled = !isNear;
        }
    }
}

// ---------- FOR OTHER WORLDS ----------
// The tree models and materials, for worlds that place their own trees
// (a real resort streams its forests in and out as you move)
export interface TreeKit {
    nearMeshes: pc.Mesh[];          // one per tree shape (see shapeOf)
    nearMaterials: pc.Material[];
    farMeshes: pc.Mesh[];           // spruce/fir, larch, stone pine (see farOf)
    farMaterials: pc.Material[];
    materials: pc.StandardMaterial[];       // every material once (near, far)
    farFlags: boolean[];                    // ...and which of them are far pictures
    shapeOf(tree: TreePlacement): number;
    farOf(tree: TreePlacement): number;
    instanced(mesh: pc.Mesh, material: pc.Material, matrices: number[]): pc.MeshInstance;
    variants: number;
    farVariants: number;
    height: number;
}

function kitShapeOf(tree: TreePlacement): number {
    if (tree.species === 'larch') return LARCH;
    if (tree.species === 'pine') return PINE;
    if (tree.species === 'fir') return 3;
    if (tree.species === 'spruce') return Math.floor((((tree.angle % 360) + 360) % 360) / 120) % 3;
    return shapeOf(tree);
}

function kitFarOf(tree: TreePlacement): number {
    return tree.species === 'larch' ? 1 : tree.species === 'pine' ? 2 : 0;
}

export function createTreeKit(): TreeKit {
    const nearMeshes = Array.from({ length: KIT_VARIANTS }, (_, v) => buildNearTree(v));
    const farMeshes = [
        buildFarTree(),
        buildFarTree(0.85),
        buildFarTree(1.2, SHAPES[PINE].tint)
    ];
    // The tree shapes are shared by every patch of forest. PlayCanvas
    // deletes a shape when the last thing using it is destroyed: when all
    // the patches with one kind of tree had been removed (skiing far, a
    // teleport), the next patches drew a deleted shape and every frame
    // failed (the game froze). This keeps one use for ever.
    for (const mesh of [...nearMeshes, ...farMeshes]) mesh.incRefCount();
    const spruce = foliageMaterial(createNearTexture(), NEAR_FILL);
    const larch = foliageMaterial(createLarchTexture(), NEAR_FILL);
    const spruceFar = foliageMaterial(createFarTexture());
    const larchFar = foliageMaterial(createLarchFarTexture());
    return {
        nearMeshes,
        nearMaterials: nearMeshes.map((_, v) => v === LARCH ? larch : spruce),
        farMeshes,
        farMaterials: [spruceFar, larchFar, spruceFar],
        materials: [spruce, larch, spruceFar, larchFar],
        farFlags: [false, false, true, true],
        shapeOf: kitShapeOf,
        farOf: kitFarOf,
        instanced,
        variants: KIT_VARIANTS,
        farVariants: farMeshes.length,
        height: BASE_HEIGHT
    };
}
