import * as pc from 'playcanvas';
import { app } from '../engine';

// --------------------------------------------------
// THE VILLAGE'S WALL PICTURES
// Each picture is a strip of FACADE_BAYS pieces of wall, each one bay
// (about 3 m) wide and one storey (2.9 m) tall, painted once when the
// game starts. Buildings repeat them along their walls, each starting
// at a different bay, so the windows don't line up the same everywhere.
//
// The styles follow Zermatt's own building rules and photos:
//   logs     – the old Valais chalet: dark sun-burnt larch logs, small
//              portrait windows with white frames
//   boards   – newer chalets and apartment houses: lighter larch boards,
//              bigger windows and balcony doors
//   plaster  – hotels: off-white render, windows with larch shutters
//   stone    – the ground floor: rubble stone, small deep windows, doors
//   shop     – shop fronts: big lit windows, a door, stone pillars
//   barn     – the "Stadel" (old barns on stilts): black weathered logs
// --------------------------------------------------

export const FACADE_BAYS = 4;
const TILE = 256;                     // pixels per bay (and per storey)

export type FacadeStyle = 'logs' | 'boards' | 'plaster' | 'stone' | 'shop' | 'barn' | 'church';

// Where each picture's windows are, bay by bay (as painted below), so
// the village can build their frames, sills and shutters in 3D over
// them (windowDetails.ts). Metres: `w` across (for a 3 m bay), `sill`
// and `h` up from the floor of the storey.
export interface WindowLayout { sill: number; w: number; h: number; shutters?: boolean; box?: boolean }
export const WINDOW_LAYOUTS: Partial<Record<FacadeStyle, (WindowLayout | null)[]>> = {
    logs: [{ sill: 0.85, w: 0.66, h: 1.0, box: true }, { sill: 0.85, w: 0.66, h: 1.0 }, null, { sill: 0.85, w: 0.66, h: 1.0, box: true }],
    boards: [{ sill: 0.8, w: 1.1, h: 1.35 }, { sill: 0.8, w: 1.1, h: 1.35 }, { sill: 0.8, w: 1.1, h: 1.35, box: true }, { sill: 0.9, w: 0.7, h: 1.1 }],
    plaster: [{ sill: 0.85, w: 0.8, h: 1.35, shutters: true, box: true }, { sill: 0.7, w: 0.85, h: 1.55, shutters: true }, { sill: 0.85, w: 0.8, h: 1.35, shutters: true }, { sill: 0.75, w: 1.25, h: 1.45 }],
    stone: [{ sill: 1.0, w: 0.55, h: 0.8 }, null, { sill: 1.0, w: 0.55, h: 0.8 }, { sill: 1.0, w: 0.55, h: 0.8 }]
};

export interface FacadeTextures {
    diffuse: Record<FacadeStyle, pc.Texture>;
    normal: Record<FacadeStyle, pc.Texture>;      // the wall's relief (stones, logs, deep windows)
    gloss: Record<FacadeStyle, pc.Texture>;       // shiny glass, matte walls
    glow: pc.Texture;                 // the shop windows' light (black elsewhere)
    lit: Record<FacadeStyle, pc.Texture>;         // windows lit from inside at night (black elsewhere)
}

// Same picture every time the game starts
function seeded(seed: number) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function canvas(width: number, height: number) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return { c, ctx: c.getContext('2d')! };
}

function toTexture(source: HTMLCanvasElement, name: string): pc.Texture {
    const texture = new pc.Texture(app.graphicsDevice, {
        name, width: source.width, height: source.height, format: pc.PIXELFORMAT_RGBA8, mipmaps: true,
        addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, anisotropy: 8
    });
    texture.setSource(source);
    return texture;
}

const rgb = (r: number, g: number, b: number, a = 1) => `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${a})`;

// While a wall picture is painted, two more are painted alongside it:
//   relief – how far each spot stands out (light = out, dark = in), for
//            the parts where the colour alone would get it wrong (pale
//            mortar is sunk between darker stones; glass is set back)
//   shine  – how glossy it is: glass reflects the sky, walls are matte
// Elsewhere the relief comes from the brightness of the picture itself.
let relief: CanvasRenderingContext2D | null = null;
let shine: CanvasRenderingContext2D | null = null;
// ...and at night, which windows are lit from inside (about half: the
// rest are empty rooms or have the shutters closed). Its own random
// numbers, so the wall pictures stay the same.
let lit: CanvasRenderingContext2D | null = null;
const litRandom = seeded(991);
const GLASS_SHINE = 'rgb(235, 235, 235)';
const M = TILE / 3;                    // pixels per metre (across)
const MV = TILE / 2.9;                 // pixels per metre (up)

// ---------- WALL MATERIALS ----------

// Horizontal logs: each one rounded (lit on top, a dark gap under it),
// with grain, cracks and the odd knot
function paintLogs(ctx: CanvasRenderingContext2D, width: number, base: number[], random: () => number, logHeight = 0.21) {
    const h = logHeight * MV;
    for (let y = 0; y < TILE; y += h) {
        const shade = 0.85 + random() * 0.3;
        const grad = ctx.createLinearGradient(0, y, 0, y + h);
        grad.addColorStop(0, rgb(base[0] * shade * 1.25, base[1] * shade * 1.25, base[2] * shade * 1.2));
        grad.addColorStop(0.45, rgb(base[0] * shade, base[1] * shade, base[2] * shade));
        grad.addColorStop(0.9, rgb(base[0] * shade * 0.6, base[1] * shade * 0.58, base[2] * shade * 0.55));
        grad.addColorStop(1, rgb(base[0] * 0.25, base[1] * 0.22, base[2] * 0.2));
        ctx.fillStyle = grad;
        ctx.fillRect(0, y, width, h);
        // grain: long thin streaks
        for (let k = 0; k < width / 9; k++) {
            const gy = y + 2 + random() * (h - 5);
            const gx = random() * width;
            ctx.strokeStyle = random() < 0.5 ? 'rgba(0, 0, 0, 0.18)' : 'rgba(255, 230, 200, 0.08)';
            ctx.lineWidth = 0.8 + random();
            ctx.beginPath();
            ctx.moveTo(gx, gy);
            ctx.lineTo(gx + 20 + random() * 70, gy + (random() - 0.5) * 1.5);
            ctx.stroke();
        }
        // a crack or a knot now and then
        if (random() < 0.5) {
            ctx.fillStyle = 'rgba(15, 8, 4, 0.5)';
            ctx.fillRect(random() * width, y + h * 0.4, 25 + random() * 40, 1.5);
        }
        if (random() < 0.4) {
            ctx.fillStyle = 'rgba(30, 16, 8, 0.55)';
            ctx.beginPath();
            ctx.ellipse(random() * width, y + h * 0.5, 3 + random() * 3, 2 + random() * 1.5, 0, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

// Boards: smooth larch boards (horizontal), lighter and newer
function paintBoards(ctx: CanvasRenderingContext2D, width: number, base: number[], random: () => number) {
    const h = 0.14 * MV;
    for (let y = 0; y < TILE; y += h) {
        const shade = 0.9 + random() * 0.2;
        ctx.fillStyle = rgb(base[0] * shade, base[1] * shade, base[2] * shade);
        ctx.fillRect(0, y, width, h);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.fillRect(0, y + h - 1.5, width, 1.5);
        ctx.fillStyle = 'rgba(255, 240, 220, 0.12)';
        ctx.fillRect(0, y, width, 1);
        for (let k = 0; k < width / 14; k++) {
            ctx.strokeStyle = random() < 0.5 ? 'rgba(60, 30, 10, 0.15)' : 'rgba(255, 220, 180, 0.08)';
            ctx.lineWidth = 0.7;
            const gy = y + 2 + random() * (h - 4), gx = random() * width;
            ctx.beginPath();
            ctx.moveTo(gx, gy);
            ctx.lineTo(gx + 30 + random() * 60, gy);
            ctx.stroke();
        }
        // board ends
        if (random() < 0.5) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
            ctx.fillRect(random() * width, y, 1.5, h);
        }
    }
    // sun-darkened near the top (under the eaves) – a soft gradient
    const sun = ctx.createLinearGradient(0, 0, 0, TILE);
    sun.addColorStop(0, 'rgba(40, 20, 10, 0.12)');
    sun.addColorStop(1, 'rgba(40, 20, 10, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, width, TILE);
}

// Render: off-white, slightly rough, with faint stains
function paintPlaster(ctx: CanvasRenderingContext2D, width: number, random: () => number) {
    ctx.fillStyle = rgb(236, 230, 216);
    ctx.fillRect(0, 0, width, TILE);
    for (let k = 0; k < width * 3; k++) {
        const v = random();
        ctx.fillStyle = v < 0.5 ? `rgba(120, 110, 95, ${0.05 + random() * 0.06})` : `rgba(255, 255, 250, ${0.08 + random() * 0.08})`;
        ctx.fillRect(random() * width, random() * TILE, 1 + random() * 3, 1 + random() * 3);
    }
    // a floor band (the slab edge) at the bottom of each storey
    ctx.fillStyle = 'rgba(150, 140, 120, 0.25)';
    ctx.fillRect(0, TILE - 7, width, 7);
}

// Rubble stone: Zermatt's grey gneiss and greenish schist, laid in
// rough courses with pale lime mortar between
function paintStone(ctx: CanvasRenderingContext2D, width: number, random: () => number) {
    ctx.fillStyle = rgb(168, 162, 150);
    ctx.fillRect(0, 0, width, TILE);
    // (the mortar is sunk between the stones)
    if (relief) { relief.fillStyle = rgb(40, 40, 40); relief.fillRect(0, 0, width, TILE); }
    for (let k = 0; k < width * 2; k++) {
        ctx.fillStyle = `rgba(90, 85, 75, ${0.1 + random() * 0.15})`;
        ctx.fillRect(random() * width, random() * TILE, 1 + random() * 2, 1 + random() * 2);
    }
    let y = -random() * 6;
    while (y < TILE) {
        const rowH = 9 + random() * 12;
        let x = -random() * 20;
        while (x < width) {
            const w = 12 + random() * 26;
            // each stone a little different: grey, brownish or greenish
            const g = 82 + random() * 70;
            const kind = random();
            const [r, gg, b] = kind < 0.6 ? [g, g * 0.99, g * 0.96] : kind < 0.85 ? [g * 1.06, g * 0.99, g * 0.9] : [g * 0.96, g * 0.99, g * 0.94];
            // an irregular outline: a polygon with wobbly corners
            const inset = 1.5;
            const h = rowH * (0.75 + random() * 0.3);
            const top = y + (rowH - h) / 2;
            const pts: [number, number][] = [
                [x + inset + random() * 3, top + random() * 2],
                [x + w * (0.3 + random() * 0.4), top - random() * 1.5],
                [x + w - inset - random() * 3, top + random() * 2.5],
                [x + w - inset + random() * 1.5, top + h * (0.4 + random() * 0.3)],
                [x + w - inset - random() * 3, top + h - random() * 2],
                [x + w * (0.3 + random() * 0.4), top + h + random() * 1.5],
                [x + inset + random() * 3, top + h - random() * 2.5],
                [x + inset - random() * 1.5, top + h * (0.4 + random() * 0.3)]
            ];
            const path = new Path2D();
            pts.forEach(([px, py], i) => i ? path.lineTo(px, py) : path.moveTo(px, py));
            path.closePath();
            const grad = ctx.createLinearGradient(0, top, 0, top + h);
            grad.addColorStop(0, rgb(r * 1.12, gg * 1.12, b * 1.12));
            grad.addColorStop(0.6, rgb(r, gg, b));
            grad.addColorStop(1, rgb(r * 0.78, gg * 0.78, b * 0.78));
            ctx.fillStyle = grad;
            ctx.fill(path);
            // grain and speckles in the stone
            ctx.save();
            ctx.clip(path);
            for (let k = 0; k < w * h / 18; k++) {
                ctx.fillStyle = random() < 0.5 ? `rgba(0, 0, 0, ${0.06 + random() * 0.1})` : `rgba(255, 255, 255, ${0.04 + random() * 0.08})`;
                ctx.fillRect(x + random() * w, top + random() * h, 1 + random() * 2, 1);
            }
            ctx.restore();
            if (relief) {
                // (rounded: highest in the middle of the stone)
                const bump = relief.createRadialGradient(x + w / 2, top + h / 2, 1, x + w / 2, top + h / 2, Math.max(w, h) * 0.6);
                bump.addColorStop(0, rgb(235, 235, 235));
                bump.addColorStop(1, rgb(150, 150, 150));
                relief.fillStyle = bump;
                relief.fill(path);
            }
            x += w;
        }
        y += rowH;
    }
}

// Weather on a wall: faint blotches, darker low down where the snow and
// rain splash, and pale streaks under the eaves
function weather(ctx: CanvasRenderingContext2D, width: number, random: () => number, amount: number) {
    for (let k = 0; k < width / 12; k++) {
        const dark = random() < 0.6;
        ctx.fillStyle = dark ? `rgba(40, 32, 25, ${0.04 * amount})` : `rgba(255, 250, 240, ${0.04 * amount})`;
        ctx.beginPath();
        ctx.ellipse(random() * width, random() * TILE, 10 + random() * 40, 6 + random() * 25, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    const splash = ctx.createLinearGradient(0, TILE * 0.75, 0, TILE);
    splash.addColorStop(0, 'rgba(30, 25, 20, 0)');
    splash.addColorStop(1, `rgba(30, 25, 20, ${0.12 * amount})`);
    ctx.fillStyle = splash;
    ctx.fillRect(0, TILE * 0.75, width, TILE * 0.25);
}

// ---------- WINDOWS AND DOORS ----------

// A window lit from inside at night: warm lamplight, brighter towards
// the lamp, often behind a thin curtain (some rooms are dark)
function paintLitWindow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    if (litRandom() < 0.45) return;
    const k = 0.55 + litRandom() * 0.45;                 // how bright
    const warm = litRandom();
    const r = 255 * k, g = (170 + warm * 50) * k, b = (95 + warm * 55) * k;
    const lamp = ctx.createRadialGradient(x + w * (0.3 + litRandom() * 0.4), y + h * 0.65, 1, x + w / 2, y + h / 2, Math.max(w, h) * 0.8);
    lamp.addColorStop(0, rgb(r, g, b));
    lamp.addColorStop(1, rgb(r * 0.45, g * 0.4, b * 0.35));
    ctx.fillStyle = lamp;
    ctx.fillRect(x, y, w, h);
    // a curtain: soft folds
    if (litRandom() < 0.5) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
        for (let fx = x + 3; fx < x + w; fx += 7) ctx.fillRect(fx, y, 3, h);
    }
}

// Glass: the sky reflected at the top, darker room behind, sometimes a
// curtain or a lamp inside
function paintGlass(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, random: () => number) {
    if (relief) { relief.fillStyle = rgb(10, 10, 10); relief.fillRect(x, y, w, h); }
    if (shine) { shine.fillStyle = GLASS_SHINE; shine.fillRect(x, y, w, h); }
    if (lit) paintLitWindow(lit, x, y, w, h);
    // (darker than before: the real sky is reflected in it now)
    const glass = ctx.createLinearGradient(x, y, x + w * 0.3, y + h);
    glass.addColorStop(0, rgb(70, 82, 98));
    glass.addColorStop(0.45, rgb(34, 40, 50));
    glass.addColorStop(1, rgb(16, 18, 22));
    ctx.fillStyle = glass;
    ctx.fillRect(x, y, w, h);
    if (random() < 0.5) {
        // curtains drawn to the sides
        ctx.fillStyle = random() < 0.5 ? 'rgba(235, 225, 205, 0.55)' : 'rgba(170, 60, 50, 0.45)';
        ctx.fillRect(x, y, w * 0.18, h);
        ctx.fillRect(x + w * 0.82, y, w * 0.18, h);
    }
    // a streak of reflection
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.moveTo(x + w * 0.15, y);
    ctx.lineTo(x + w * 0.35, y);
    ctx.lineTo(x + w * 0.05, y + h * 0.6);
    ctx.lineTo(x, y + h * 0.6);
    ctx.closePath();
    ctx.fill();
}

// A window with its frame and glazing bars. `w`, `h` in metres; the
// centre `cx` in pixels, the bottom `sill` in metres above the floor.
function paintWindow(ctx: CanvasRenderingContext2D, cx: number, sill: number, w: number, h: number, frame: string, random: () => number,
    options: { shutters?: string; box?: boolean; panes?: number } = {}) {
    const pw = w * M, ph = h * MV;
    const x = cx - pw / 2, y = TILE - (sill + h) * MV;
    const f = 0.07 * M;
    // the deep reveal (shadow) round the window
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(x - f * 1.4, y - f * 1.4, pw + f * 2.8, ph + f * 2.8);
    ctx.fillStyle = frame;
    ctx.fillRect(x - f, y - f, pw + f * 2, ph + f * 2);
    if (relief) {
        relief.fillStyle = rgb(60, 60, 60);
        relief.fillRect(x - f * 1.4, y - f * 1.4, pw + f * 2.8, ph + f * 2.8);
        relief.fillStyle = rgb(110, 110, 110);
        relief.fillRect(x - f, y - f, pw + f * 2, ph + f * 2);
    }
    paintGlass(ctx, x + f * 0.4, y + f * 0.4, pw - f * 0.8, ph - f * 0.8, random);
    // glazing bars: the two casements and their panes
    ctx.fillStyle = frame;
    ctx.fillRect(cx - f * 0.6, y, f * 1.2, ph);
    const panes = options.panes ?? 3;
    for (let k = 1; k < panes; k++) ctx.fillRect(x, y + (ph * k) / panes - f * 0.3, pw, f * 0.6);
    if (relief) {
        relief.fillStyle = rgb(90, 90, 90);
        relief.fillRect(cx - f * 0.6, y, f * 1.2, ph);
        for (let k = 1; k < panes; k++) relief.fillRect(x, y + (ph * k) / panes - f * 0.3, pw, f * 0.6);
    }
    if (shine) {
        shine.fillStyle = rgb(60, 60, 60);
        shine.fillRect(cx - f * 0.6, y, f * 1.2, ph);
        for (let k = 1; k < panes; k++) shine.fillRect(x, y + (ph * k) / panes - f * 0.3, pw, f * 0.6);
    }
    // a faint rain streak under the sill
    const streak = ctx.createLinearGradient(0, y + ph + f * 2, 0, y + ph + f * 2 + 0.7 * MV);
    streak.addColorStop(0, 'rgba(40, 34, 28, 0.12)');
    streak.addColorStop(1, 'rgba(40, 34, 28, 0)');
    ctx.fillStyle = streak;
    ctx.fillRect(x + pw * 0.1, y + ph + f * 2, pw * 0.8, 0.7 * MV);
    // sill: a lit top edge
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fillRect(x - f * 1.6, y + ph + f, pw + f * 3.2, f * 0.6);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillRect(x - f * 1.6, y + ph + f * 1.6, pw + f * 3.2, f * 0.8);
    // shutters, open either side: larch slats
    if (options.shutters) {
        for (const side of [-1, 1]) {
            const sx = side < 0 ? x - f - pw / 2 - 4 : x + pw + f + 4;
            ctx.fillStyle = options.shutters;
            ctx.fillRect(sx, y - f, pw / 2, ph + f * 2);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
            for (let sy = y; sy < y + ph; sy += 7) ctx.fillRect(sx + 3, sy, pw / 2 - 6, 2);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
            ctx.fillRect(side < 0 ? sx : sx + pw / 2 - 2, y - f, 2, ph + f * 2);
        }
    }
    // a wooden flower box under the window, with fir boughs for winter
    if (options.box) {
        const by = y + ph + f * 2.4;
        ctx.fillStyle = rgb(70, 45, 28);
        ctx.fillRect(x - f, by, pw + f * 2, 0.18 * MV);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
        ctx.fillRect(x - f, by + 0.15 * MV, pw + f * 2, 0.03 * MV);
        for (let k = 0; k < 14; k++) {
            ctx.fillStyle = random() < 0.5 ? rgb(34, 58, 36) : rgb(48, 74, 44);
            ctx.beginPath();
            ctx.ellipse(x + random() * pw, by - 2 + random() * 3, 5 + random() * 5, 3 + random() * 2, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        // a little snow on the boughs
        ctx.fillStyle = 'rgba(245, 248, 255, 0.85)';
        for (let k = 0; k < 6; k++) ctx.fillRect(x + random() * pw, by - 4, 6 + random() * 8, 2);
    }
}

// ---------- THE PICTURES ----------

function logsFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    paintLogs(ctx, c.width, [92, 62, 42], random);
    weather(ctx, c.width, random, 1);
    // a small window in most bays (old chalets have few, small windows)
    const frame = rgb(238, 234, 226);
    paintWindow(ctx, TILE * 0.5, 0.85, 0.66, 1.0, frame, random, { box: true });
    paintWindow(ctx, TILE * 1.5, 0.85, 0.66, 1.0, frame, random, {});
    // (bay 3: plain logs)
    paintWindow(ctx, TILE * 3.5, 0.85, 0.66, 1.0, frame, random, { box: true });
    return c;
}

function boardsFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    paintBoards(ctx, c.width, [158, 108, 70], random);
    weather(ctx, c.width, random, 0.8);
    const frame = rgb(70, 48, 32);
    paintWindow(ctx, TILE * 0.5, 0.8, 1.1, 1.35, frame, random, { panes: 2 });
    paintWindow(ctx, TILE * 1.5, 0.8, 1.1, 1.35, frame, random, { panes: 2 });
    paintWindow(ctx, TILE * 2.5, 0.8, 1.1, 1.35, frame, random, { panes: 2, box: true });
    paintWindow(ctx, TILE * 3.5, 0.9, 0.7, 1.1, frame, random, { panes: 2 });
    return c;
}

// Hotels and big houses in render. As in the village: grey stone
// surrounds painted round the windows, dark larch shutters folded back,
// fir boughs in some window boxes, and a slab band at each floor.
function plasterFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    paintPlaster(ctx, c.width, random);
    weather(ctx, c.width, random, 0.7);
    const frame = rgb(232, 228, 218);
    const shutters = rgb(92, 60, 36);
    const surround = (cx: number, sill: number, w: number, h: number) => {
        const pw = w * M, ph = h * MV, b = 0.16 * M;
        const x = cx - pw / 2, y = TILE - (sill + h) * MV;
        ctx.fillStyle = rgb(176, 170, 158);
        ctx.fillRect(x - b - 0.07 * M, y - b - 0.07 * M, pw + 2 * b + 0.14 * M, ph + 2 * b + 0.07 * M);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
        ctx.fillRect(x - b - 0.07 * M, y - b - 0.07 * M, pw + 2 * b + 0.14 * M, 3);
        if (relief) { relief.fillStyle = rgb(150, 150, 150); relief.fillRect(x - b - 0.07 * M, y - b - 0.07 * M, pw + 2 * b + 0.14 * M, ph + 2 * b + 0.07 * M); }
    };
    // bay 0: a window with shutters and a box of fir boughs
    surround(TILE * 0.5, 0.85, 0.8, 1.35);
    paintWindow(ctx, TILE * 0.5, 0.85, 0.8, 1.35, frame, random, { shutters, box: true });
    // bay 1: a taller window with shutters
    surround(TILE * 1.5, 0.7, 0.85, 1.55);
    paintWindow(ctx, TILE * 1.5, 0.7, 0.85, 1.55, frame, random, { shutters, panes: 4 });
    // bay 2: a window with shutters
    surround(TILE * 2.5, 0.85, 0.8, 1.35);
    paintWindow(ctx, TILE * 2.5, 0.85, 0.8, 1.35, frame, random, { shutters });
    // bay 3: a wide window without shutters (a newer room)
    surround(TILE * 3.5, 0.75, 1.25, 1.45);
    paintWindow(ctx, TILE * 3.5, 0.75, 1.25, 1.45, frame, random, { panes: 2, box: random() < 0.5 });
    // the floor band: a projecting slab edge with its shadow under it
    ctx.fillStyle = rgb(200, 192, 176);
    ctx.fillRect(0, TILE - 9, c.width, 9);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
    ctx.fillRect(0, 0, c.width, 4);
    if (relief) { relief.fillStyle = rgb(170, 170, 170); relief.fillRect(0, TILE - 9, c.width, 9); }
    return c;
}

function stoneFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    paintStone(ctx, c.width, random);
    weather(ctx, c.width, random, 1.2);
    const frame = rgb(225, 222, 214);
    paintWindow(ctx, TILE * 0.5, 1.0, 0.55, 0.8, frame, random, { panes: 2 });
    // (the front door is built on its own, once per house: resortVillage.ts)
    paintWindow(ctx, TILE * 2.5, 1.0, 0.55, 0.8, frame, random, { panes: 2 });
    paintWindow(ctx, TILE * 3.5, 1.0, 0.55, 0.8, frame, random, { panes: 2 });
    return c;
}

function barnFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    // older, heavier logs, nearly black from centuries of sun
    paintLogs(ctx, c.width, [60, 42, 30], random, 0.26);
    // the crossed log ends at a corner (one bay in four)
    for (let y = 0; y < TILE; y += 0.26 * MV) {
        ctx.fillStyle = rgb(78, 58, 40);
        ctx.fillRect(TILE * 2 - 10, y + 2, 20, 0.26 * MV - 4);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
        ctx.fillRect(TILE * 2 + 8, y + 2, 2, 0.26 * MV - 4);
    }
    // a small hatch
    ctx.fillStyle = rgb(40, 28, 20);
    ctx.fillRect(TILE * 3.35, TILE - 1.6 * MV, 0.6 * M, 0.7 * MV);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.strokeRect(TILE * 3.35, TILE - 1.6 * MV, 0.6 * M, 0.7 * MV);
    return c;
}

// Shop fronts. Two pictures: what you see, and the light from inside
// (only the glass glows, so the windows look lit even in the shade).
// As on Zermatt's Bahnhofstrasse: a dark fascia board along the top (the
// shop's sign goes there), display windows in bronze frames on a stone
// sill, a glass door, and a stone pier between one shop and the next.
// Inside: a room lit by ceiling spots, with what the shop sells: jackets
// on a rail, a wall of skis, boots on shelves, a mannequin.
function shopFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    const glow = canvas(TILE * FACADE_BAYS, TILE);
    paintStone(ctx, c.width, random);
    glow.ctx.fillStyle = 'black';
    glow.ctx.fillRect(0, 0, c.width, TILE);
    const FRAME = rgb(46, 40, 34);
    const fasciaTop = TILE - 2.75 * MV, fasciaBottom = TILE - 2.42 * MV;
    const sill = TILE - 0.42 * MV;
    for (let bay = 0; bay < FACADE_BAYS; bay++) {
        const pier = bay === 3;                         // (between two shops)
        const door = bay === 1;
        const x0 = bay * TILE + (pier ? 0.75 : 0.12) * M, x1 = (bay + 1) * TILE - (pier ? 0.75 : 0.12) * M;
        const top = fasciaBottom + 4, bottom = door ? TILE - 0.05 * MV : sill;
        // the fascia board (dark painted wood, a lighter moulding)
        if (!pier) {
            ctx.fillStyle = rgb(40, 36, 32);
            ctx.fillRect(bay * TILE, fasciaTop, TILE, fasciaBottom - fasciaTop);
            ctx.fillStyle = rgb(92, 80, 66);
            ctx.fillRect(bay * TILE, fasciaTop, TILE, 3);
            ctx.fillRect(bay * TILE, fasciaBottom - 2, TILE, 2);
        }
        // the frame
        ctx.fillStyle = FRAME;
        ctx.fillRect(x0 - 6, top - 4, x1 - x0 + 12, bottom - top + 8);
        // the stone sill under a window
        if (!door) {
            ctx.fillStyle = rgb(150, 146, 138);
            ctx.fillRect(x0 - 8, sill + 4, x1 - x0 + 16, 6);
        }
        // the panes: a door and a side light, or a big window with a transom
        const panes: [number, number, number, number][] = [];
        if (door) {
            const dw = 1.0 * M;
            panes.push([x0, top, x1 - dw - 6, sill]);           // (the side window, on the sill)
            panes.push([x1 - dw, top + 0.32 * MV, x1, bottom]);  // (the door, to the floor)
            panes.push([x1 - dw, top, x1, top + 0.32 * MV - 5]); // (the light over it)
        } else {
            const transom = top + (bottom - top) * 0.22;
            const mid = pier ? -1 : (x0 + x1) / 2;
            if (mid > 0) {
                panes.push([x0, transom, mid - 3, bottom], [mid + 3, transom, x1, bottom]);
                panes.push([x0, top, mid - 3, transom - 5], [mid + 3, top, x1, transom - 5]);
            } else {
                panes.push([x0, transom, x1, bottom], [x0, top, x1, transom - 5]);
            }
        }
        // the room behind the glass, then the glass itself
        const roomTop = top, roomBottom = bottom, w = x1 - x0, h = roomBottom - roomTop;
        const room = canvas(Math.ceil(w), Math.ceil(h));
        paintShopRoom(room.ctx, w, h, bay, random);
        for (const [a, b, c2, d] of panes) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(a, b, c2 - a, d - b);
            ctx.clip();
            ctx.drawImage(room.c, x0, roomTop);
            // the sky and the street reflected, faintly, at the top of the glass
            const sky = ctx.createLinearGradient(0, b, 0, d);
            sky.addColorStop(0, 'rgba(190, 210, 235, 0.28)');
            sky.addColorStop(0.35, 'rgba(190, 210, 235, 0.06)');
            sky.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = sky;
            ctx.fillRect(a, b, c2 - a, d - b);
            ctx.fillStyle = 'rgba(230, 240, 255, 0.10)';
            ctx.beginPath();
            ctx.moveTo(a + (c2 - a) * 0.15, b);
            ctx.lineTo(a + (c2 - a) * 0.32, b);
            ctx.lineTo(a + (c2 - a) * 0.12, d);
            ctx.lineTo(a, d);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
            // the light from inside: brighter up by the spots, dimmer by the floor
            const g = glow.ctx.createLinearGradient(0, b, 0, d);
            g.addColorStop(0, rgb(205, 160, 105));
            g.addColorStop(1, rgb(115, 82, 52));
            glow.ctx.fillStyle = g;
            glow.ctx.fillRect(a, b, c2 - a, d - b);
            if (relief) { relief.fillStyle = rgb(20, 20, 20); relief.fillRect(a, b, c2 - a, d - b); }
            if (shine) { shine.fillStyle = GLASS_SHINE; shine.fillRect(a, b, c2 - a, d - b); }
            if (lit) { lit.fillStyle = rgb(235, 185, 125); lit.fillRect(a, b, c2 - a, d - b); }
        }
        // the door's handle: a long brass bar
        if (door) {
            ctx.fillStyle = rgb(196, 160, 92);
            ctx.fillRect(x1 - 1.0 * M + 10, top + 0.32 * MV + h * 0.25, 4, h * 0.3);
        }
        if (relief) {
            relief.fillStyle = rgb(120, 120, 120);
            for (const [a, b, c2, d] of panes) relief.strokeRect(a - 2, b - 2, c2 - a + 4, d - b + 4);
        }
    }
    return { c, glow: glow.c };
}

// What's in a shop window (w x h pixels): a lit room, with goods
function paintShopRoom(ctx: CanvasRenderingContext2D, w: number, h: number, bay: number, random: () => number) {
    // walls, ceiling and floor
    const wall = ctx.createLinearGradient(0, 0, 0, h);
    wall.addColorStop(0, rgb(236, 220, 196));
    wall.addColorStop(0.75, rgb(196, 168, 132));
    wall.addColorStop(1, rgb(120, 96, 72));
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = rgb(250, 240, 222);
    ctx.fillRect(0, 0, w, h * 0.08);
    // ceiling spots
    for (let k = 0; k < 3; k++) {
        const x = w * (0.2 + 0.3 * k);
        const spot = ctx.createRadialGradient(x, h * 0.06, 0, x, h * 0.06, w * 0.14);
        spot.addColorStop(0, 'rgba(255, 252, 235, 0.95)');
        spot.addColorStop(1, 'rgba(255, 240, 210, 0)');
        ctx.fillStyle = spot;
        ctx.fillRect(x - w * 0.14, 0, w * 0.28, h * 0.25);
    }
    // a wooden floor
    ctx.fillStyle = rgb(110, 78, 50);
    ctx.fillRect(0, h * 0.9, w, h * 0.1);
    const JACKETS = [[180, 30, 34], [24, 40, 80], [30, 30, 32], [235, 235, 230], [220, 170, 30], [40, 110, 90], [120, 30, 60]];
    const pick = () => { const [r, g, b] = JACKETS[Math.floor(random() * JACKETS.length)]; return rgb(r, g, b); };
    const what = bay % 3;
    if (what === 0) {
        // jackets on a rail
        const railY = h * 0.3;
        ctx.fillStyle = rgb(160, 160, 160);
        ctx.fillRect(w * 0.05, railY, w * 0.9, 3);
        for (let x = w * 0.08; x < w * 0.9; x += w * (0.07 + random() * 0.03)) {
            const jw = w * 0.08, jh = h * (0.28 + random() * 0.08);
            ctx.fillStyle = pick();
            ctx.beginPath();
            ctx.moveTo(x, railY + 6);
            ctx.lineTo(x + jw, railY + 6);
            ctx.lineTo(x + jw * 0.95, railY + 6 + jh);
            ctx.lineTo(x + jw * 0.05, railY + 6 + jh);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
            ctx.fillRect(x + jw * 0.48, railY + 8, 2, jh - 4);
        }
        // and a mannequin in front, in a ski suit
        const mx = w * (0.55 + random() * 0.25), my = h * 0.42;
        ctx.fillStyle = rgb(225, 215, 200);
        ctx.beginPath(); ctx.arc(mx, my, w * 0.035, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = pick();
        ctx.fillRect(mx - w * 0.06, my + w * 0.035, w * 0.12, h * 0.2);
        ctx.fillStyle = rgb(30, 32, 40);
        ctx.fillRect(mx - w * 0.05, my + w * 0.035 + h * 0.2, w * 0.1, h * 0.22);
    } else if (what === 1) {
        // a wall of skis, standing in rows
        for (let x = w * 0.06; x < w * 0.94; x += w * 0.045) {
            ctx.fillStyle = pick();
            const sh = h * (0.52 + random() * 0.1);
            ctx.fillRect(x, h * 0.88 - sh, w * 0.028, sh);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
            ctx.fillRect(x + w * 0.008, h * 0.88 - sh + 6, 2, sh * 0.6);
        }
    } else {
        // shelves of boots, helmets and boxes
        for (let shelf = 0; shelf < 3; shelf++) {
            const sy = h * (0.35 + shelf * 0.2);
            ctx.fillStyle = rgb(120, 86, 56);
            ctx.fillRect(w * 0.04, sy, w * 0.92, 4);
            for (let x = w * 0.06; x < w * 0.9; x += w * (0.09 + random() * 0.05)) {
                const bw = w * 0.06, bh = h * (0.07 + random() * 0.06);
                ctx.fillStyle = pick();
                if (random() < 0.5) {
                    ctx.beginPath();
                    ctx.arc(x + bw / 2, sy - bh / 2, bw / 2, Math.PI, 0);
                    ctx.lineTo(x + bw, sy);
                    ctx.lineTo(x, sy);
                    ctx.closePath();
                    ctx.fill();
                } else {
                    ctx.fillRect(x, sy - bh, bw, bh);
                }
            }
        }
    }
    // the far corners darker (it's a room, not a picture)
    const shade = ctx.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.2, w / 2, h * 0.45, Math.max(w, h) * 0.8);
    shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
    shade.addColorStop(1, 'rgba(30, 18, 8, 0.45)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
}

// The church: white render between grey pilasters, one tall round-topped
// window per bay with small leaded panes. (Unlike the others, a piece is
// the WHOLE height of the wall, not one storey.)
function churchFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    paintPlaster(ctx, c.width, random);
    for (let bay = 0; bay < FACADE_BAYS; bay++) {
        const x0 = bay * TILE;
        // pilasters at the bay's edges, a grey plinth along the bottom
        ctx.fillStyle = rgb(168, 166, 160);
        ctx.fillRect(x0, 0, TILE * 0.07, TILE);
        ctx.fillRect(x0 + TILE * 0.93, 0, TILE * 0.07, TILE);
        ctx.fillRect(x0, TILE * 0.92, TILE, TILE * 0.08);
        ctx.fillRect(x0, 0, TILE, TILE * 0.04);
        // the window
        const w = TILE * 0.32, cx = x0 + TILE / 2, top = TILE * 0.22, bottom = TILE * 0.72;
        ctx.fillStyle = rgb(150, 148, 140);
        ctx.beginPath();
        ctx.moveTo(cx - w / 2 - 6, bottom + 6);
        ctx.lineTo(cx - w / 2 - 6, top + w / 2);
        ctx.arc(cx, top + w / 2, w / 2 + 6, Math.PI, 0);
        ctx.lineTo(cx + w / 2 + 6, bottom + 6);
        ctx.closePath();
        ctx.fill();
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx - w / 2, bottom);
        ctx.lineTo(cx - w / 2, top + w / 2);
        ctx.arc(cx, top + w / 2, w / 2, Math.PI, 0);
        ctx.lineTo(cx + w / 2, bottom);
        ctx.closePath();
        ctx.clip();
        // leaded glass: small panes, muted colours
        for (let py = top; py < bottom; py += 9) {
            for (let px = cx - w / 2; px < cx + w / 2; px += 9) {
                const k = random();
                ctx.fillStyle = k < 0.15 ? rgb(120, 60, 60) : k < 0.3 ? rgb(70, 90, 130) : k < 0.4 ? rgb(150, 130, 70) : rgb(70 + random() * 30, 80 + random() * 30, 95 + random() * 30);
                ctx.fillRect(px, py, 8, 8);
            }
        }
        ctx.restore();
    }
    return c;
}

// How deep the relief looks, per style
const RELIEF: Record<FacadeStyle, number> = { logs: 3, boards: 1.6, plaster: 1.2, stone: 4, shop: 2.5, barn: 3.5, church: 1.5 };
// How glossy the wall itself is (0..255)
const WALL_SHINE: Record<FacadeStyle, number> = { logs: 30, boards: 45, plaster: 40, stone: 35, shop: 45, barn: 20, church: 40 };

export function createFacadeTextures(): FacadeTextures {
    const random = seeded(77);
    const diffuse = {} as Record<FacadeStyle, pc.Texture>;
    const normal = {} as Record<FacadeStyle, pc.Texture>;
    const gloss = {} as Record<FacadeStyle, pc.Texture>;
    const litTextures = {} as Record<FacadeStyle, pc.Texture>;
    let glow: pc.Texture | null = null;
    const painters: [FacadeStyle, () => HTMLCanvasElement][] = [
        ['shop', () => { const shop = shopFacade(random); glow = toTexture(shop.glow, 'Shop light'); return shop.c; }],
        ['logs', () => logsFacade(random)],
        ['boards', () => boardsFacade(random)],
        ['plaster', () => plasterFacade(random)],
        ['stone', () => stoneFacade(random)],
        ['barn', () => barnFacade(random)],
        ['church', () => churchFacade(random)]
    ];
    for (const [style, paint] of painters) {
        const r = canvas(TILE * FACADE_BAYS, TILE), g = canvas(TILE * FACADE_BAYS, TILE), l = canvas(TILE * FACADE_BAYS, TILE);
        l.ctx.fillStyle = 'black';
        l.ctx.fillRect(0, 0, l.c.width, TILE);
        // (no lights in barns and haylofts)
        lit = style === 'barn' || style === 'church' ? null : l.ctx;
        g.ctx.fillStyle = rgb(WALL_SHINE[style], WALL_SHINE[style], WALL_SHINE[style]);
        g.ctx.fillRect(0, 0, g.c.width, TILE);
        relief = r.ctx;
        shine = g.ctx;
        const picture = paint();
        relief = shine = lit = null;
        litTextures[style] = toTexture(l.c, `Wall ${style} lit`);
        diffuse[style] = toTexture(picture, `Wall ${style}`);
        normal[style] = toNormalTexture(picture, r.c, RELIEF[style], `Wall ${style} relief`);
        gloss[style] = toTexture(g.c, `Wall ${style} gloss`);
    }
    return { diffuse, normal, gloss, glow: glow!, lit: litTextures };
}

// The relief as a normal map: where the relief picture was painted it
// is used, elsewhere the brightness of the wall picture (lit tops of
// logs stand out, dark gaps sink in), softened a little
function toNormalTexture(picture: HTMLCanvasElement, reliefCanvas: HTMLCanvasElement, strength: number, name: string): pc.Texture {
    const width = picture.width, height = picture.height;
    const colour = picture.getContext('2d')!.getImageData(0, 0, width, height).data;
    const painted = reliefCanvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const raw = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
        const a = painted[i * 4 + 3] / 255;
        const lum = (colour[i * 4] * 0.3 + colour[i * 4 + 1] * 0.55 + colour[i * 4 + 2] * 0.15) / 255;
        raw[i] = painted[i * 4] / 255 * a + lum * (1 - a);
    }
    // (a small blur: soft edges look like rounded stone and wood)
    // (across first, then up and down: a third of the adding up)
    const rowSums = new Float32Array(raw.length), h = new Float32Array(raw.length);
    for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) rowSums[row + x] = raw[row + (x ? x - 1 : width - 1)] + raw[row + x] + raw[row + (x < width - 1 ? x + 1 : 0)];
    }
    for (let y = 0; y < height; y++) {
        const row = y * width, above = Math.max(0, y - 1) * width, below = Math.min(height - 1, y + 1) * width;
        for (let x = 0; x < width; x++) h[row + x] = (rowSums[above + x] + rowSums[row + x] + rowSums[below + x]) / 9;
    }
    const out = canvas(width, height);
    const image = out.ctx.createImageData(width, height);
    const px = image.data;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const left = h[y * width + (x - 1 + width) % width], right = h[y * width + (x + 1) % width];
            const up = h[((y - 1 + height) % height) * width + x], down = h[((y + 1) % height) * width + x];
            let nx = (left - right) * strength, ny = (down - up) * strength, nz = 1;
            const length = Math.hypot(nx, ny, nz);
            nx /= length; ny /= length; nz /= length;
            const i = (y * width + x) * 4;
            px[i] = (nx * 0.5 + 0.5) * 255;
            px[i + 1] = (ny * 0.5 + 0.5) * 255;
            px[i + 2] = (nz * 0.5 + 0.5) * 255;
            px[i + 3] = 255;
        }
    }
    out.ctx.putImageData(image, 0, 0);
    return toTexture(out.c, name);
}

// ---------- SIGNS ----------
// Every shop's, restaurant's and hotel's name, painted on one big
// picture (an "atlas"): each name gets a row. A sign uses its row.

export const MAX_SIGNS = 160;
const SIGN_W = 512, SIGN_H = 48;

export interface SignAtlas {
    texture: pc.Texture;
    glow: pc.Texture;
    // the part of the picture with this sign: [u0, v0, u1, v1] and its
    // shape (width / height) so it isn't stretched
    rows: { uv: [number, number, number, number]; aspect: number }[];
}

export type SignLook = 'shop' | 'hotel' | 'food' | 'sports';

export function createSignAtlas(signs: { text: string; look: SignLook }[]): SignAtlas {
    const count = Math.min(MAX_SIGNS, signs.length);
    const columns = 4;
    const rowsNeeded = Math.ceil(count / columns);
    const { c, ctx } = canvas(SIGN_W * columns, Math.max(SIGN_H, rowsNeeded * SIGN_H));
    const glow = canvas(c.width, c.height);
    glow.ctx.fillStyle = 'black';
    glow.ctx.fillRect(0, 0, c.width, c.height);
    const rows: SignAtlas['rows'] = [];
    for (let i = 0; i < count; i++) {
        const { text, look } = signs[i];
        const x = (i % columns) * SIGN_W, y = Math.floor(i / columns) * SIGN_H;
        // the board: dark larch (shops, restaurants), cream (hotels),
        // deep red (sports)
        const board = look === 'hotel' ? rgb(236, 226, 200) : look === 'sports' ? rgb(140, 24, 28) : look === 'food' ? rgb(46, 30, 20) : rgb(30, 36, 44);
        const ink = look === 'hotel' ? rgb(90, 50, 30) : rgb(238, 214, 150);
        const font = look === 'hotel' || look === 'food' ? 'Georgia, "Times New Roman", serif' : '"Helvetica Neue", Arial, sans-serif';
        ctx.font = `${look === 'sports' ? 'bold ' : ''}29px ${font}`;
        const label = look === 'hotel' && !/hotel/i.test(text) ? text.toUpperCase() : text;
        const textW = Math.min(SIGN_W - 36, ctx.measureText(label).width);
        const w = textW + 36;
        ctx.fillStyle = board;
        ctx.fillRect(x, y + 3, w, SIGN_H - 6);
        ctx.strokeStyle = look === 'hotel' ? rgb(150, 120, 80) : rgb(170, 140, 90);
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 4, y + 7, w - 8, SIGN_H - 14);
        ctx.fillStyle = ink;
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + 18, y + SIGN_H / 2 + 2, SIGN_W - 36);
        // the letters glow a little (lit signs)
        glow.ctx.fillStyle = look === 'hotel' ? 'rgb(40, 30, 20)' : 'rgb(120, 100, 60)';
        glow.ctx.font = ctx.font;
        glow.ctx.textBaseline = 'middle';
        glow.ctx.fillText(label, x + 18, y + SIGN_H / 2 + 2, SIGN_W - 36);
        rows.push({
            uv: [x / c.width, y / c.height, (x + w) / c.width, (y + SIGN_H) / c.height],
            aspect: w / SIGN_H
        });
    }
    const texture = toTexture(c, 'Signs');
    texture.addressU = texture.addressV = pc.ADDRESS_CLAMP_TO_EDGE;
    const glowTexture = toTexture(glow.c, 'Signs light');
    glowTexture.addressU = glowTexture.addressV = pc.ADDRESS_CLAMP_TO_EDGE;
    return { texture, glow: glowTexture, rows };
}

// Packed snow on the streets: trodden, a little grey, with ruts, grit
// and footprints (world-aligned, so where streets overlap they match)
export function createStreetTexture(): StreetTextures {
    const S = 512;                               // (3 m: about 6 mm per pixel)
    const random = seeded(5);
    const big = wrapNoise(S, S, 3, 3, 201), mid = wrapNoise(S, S, 10, 10, 202);
    const fine = wrapNoise(S, S, 40, 40, 203), grain = wrapNoise(S, S, 160, 160, 204);
    const height = new Float32Array(S * S);
    for (let i = 0; i < height.length; i++) height[i] = mid[i] * 0.2 + fine[i] * 0.35 + grain[i] * 0.45;
    // footprints, every way (paths run every way over the picture): a
    // boot sole's dent with its heel, the tread lines in it, overlapping
    const press = new Float32Array(S * S);
    for (let k = 0; k < 140; k++) {
        const cx = random() * S, cy = random() * S, a = random() * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a), depth = 0.5 + random() * 0.5;
        for (let dy = -26; dy <= 26; dy++) for (let dx = -26; dx <= 26; dx++) {
            // (along the foot: 30 cm = 50 px; across: 11 cm = 18 px)
            const along = (dx * ca + dy * sa) / 25, across = (-dx * sa + dy * ca) / 9;
            // (wider at the ball of the foot, a waist before the heel)
            const width = along > 0 ? 1 : along < -0.55 ? 0.85 : 0.7;
            const d = along * along + (across / width) ** 2;
            if (d >= 1) continue;
            const x = ((Math.round(cx + dx) % S) + S) % S, y = ((Math.round(cy + dy) % S) + S) % S;
            const tread = 0.85 + 0.15 * Math.sign(Math.sin(along * 22));
            const dent = Math.min(1, (1 - d) * 4) * depth * tread;
            press[y * S + x] = Math.max(press[y * S + x], dent);
        }
    }
    const color = new Uint8ClampedArray(S * S * 4);
    for (let i = 0; i < S * S; i++) {
        height[i] -= press[i] * 0.5;
        // packed snow: bright, a little grey where trodden most (big
        // patches), a faint warm dirt, the dents a touch darker and icier
        const trodden = big[i] * 0.6 + mid[i] * 0.4;
        let v = 228 - trodden * 26 - press[i] * 14 + (grain[i] - 0.5) * 16;
        let r = v, g = v + 1, b = v + 4;
        const dirt = Math.max(0, trodden - 0.55) * 1.6;
        r -= dirt * 18; g -= dirt * 24; b -= dirt * 34;
        if (random() < 0.002) { r -= 60; g -= 75; b -= 90; }       // (grit)
        color[i * 4] = r; color[i * 4 + 1] = g; color[i * 4 + 2] = b; color[i * 4 + 3] = 255;
    }
    const normal = new Uint8ClampedArray(S * S * 4);
    const STRENGTH = 2.5;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const l = height[y * S + (x - 1 + S) % S], r = height[y * S + (x + 1) % S];
        const up = height[((y - 1 + S) % S) * S + x], dn = height[((y + 1) % S) * S + x];
        let nx = (l - r) * STRENGTH, ny = (up - dn) * STRENGTH, nz = 1;
        const len = Math.hypot(nx, ny, nz);
        nx /= len; ny /= len; nz /= len;
        const i = (y * S + x) * 4;
        normal[i] = (nx * 0.5 + 0.5) * 255; normal[i + 1] = (ny * 0.5 + 0.5) * 255; normal[i + 2] = (nz * 0.5 + 0.5) * 255; normal[i + 3] = 255;
    }
    const picture = (pixels: Uint8ClampedArray, name: string) => {
        const { c, ctx } = canvas(S, S);
        ctx.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, S, S), 0, 0);
        return toTexture(c, name);
    };
    return { color: picture(color, 'Street snow'), normal: picture(normal, 'Street snow bumps') };
}

export interface StreetTextures { color: pc.Texture; normal: pc.Texture }

// Ploughed snow piled along the streets: clumpy (lumps the plough broke
// off and threw up), grainy between them. 2 m across, wrapping; a bump
// map only (the colour comes from the street: whiter on top, greyer at
// the foot by the road).
export function createBankNormalMap(): pc.Texture {
    const S = 256;
    const random = seeded(77);
    const mid = wrapNoise(S, S, 8, 8, 301), fine = wrapNoise(S, S, 32, 32, 302), grain = wrapNoise(S, S, 128, 128, 303);
    const height = new Float32Array(S * S);
    for (let i = 0; i < height.length; i++) height[i] = mid[i] * 0.35 + fine[i] * 0.3 + grain[i] * 0.35;
    // clumps: rounded lumps of all sizes, the big ones fewer
    for (let k = 0; k < 160; k++) {
        const cx = random() * S, cy = random() * S, r = 4 + Math.pow(random(), 2.2) * 22, h = 0.25 + random() * 0.35;
        const R = Math.ceil(r);
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
            const d = (dx * dx + dy * dy) / (r * r);
            if (d >= 1) continue;
            const x = ((Math.round(cx + dx) % S) + S) % S, y = ((Math.round(cy + dy) % S) + S) % S;
            const bump = h * Math.sqrt(1 - d);
            height[y * S + x] = Math.max(height[y * S + x], mid[y * S + x] * 0.35 + bump);
        }
    }
    const normal = new Uint8ClampedArray(S * S * 4);
    const STRENGTH = 3;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const l = height[y * S + (x - 1 + S) % S], r = height[y * S + (x + 1) % S];
        const up = height[((y - 1 + S) % S) * S + x], dn = height[((y + 1) % S) * S + x];
        let nx = (l - r) * STRENGTH, ny = (up - dn) * STRENGTH, nz = 1;
        const len = Math.hypot(nx, ny, nz);
        nx /= len; ny /= len; nz /= len;
        const i = (y * S + x) * 4;
        normal[i] = (nx * 0.5 + 0.5) * 255; normal[i + 1] = (ny * 0.5 + 0.5) * 255; normal[i + 2] = (nz * 0.5 + 0.5) * 255; normal[i + 3] = 255;
    }
    const { c, ctx } = canvas(S, S);
    ctx.putImageData(new ImageData(normal as Uint8ClampedArray<ArrayBuffer>, S, S), 0, 0);
    return toTexture(c, 'Snow bank bumps');
}

// Balcony railings: vertical larch boards with gaps between them and the
// traditional cut-out shapes, 1 m wide x 1 m tall (the gaps see-through)
export function createRailingTexture(): pc.Texture {
    const random = seeded(31);
    const size = 128;
    const { c, ctx } = canvas(size, size);
    ctx.clearRect(0, 0, size, size);
    const board = size / 8;
    for (let k = 0; k < 8; k++) {
        const x = k * board;
        const shade = 0.85 + random() * 0.25;
        ctx.fillStyle = rgb(110 * shade, 74 * shade, 48 * shade);
        ctx.fillRect(x + 1.5, 0, board - 3, size);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
        ctx.fillRect(x + board - 4, 0, 2, size);
        // cut-outs: alternate a diamond and a little heart shape
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        const cx = x + board / 2, cy = size * 0.55;
        if (k % 2 === 0) {
            ctx.moveTo(cx, cy - 9); ctx.lineTo(cx + 4.5, cy); ctx.lineTo(cx, cy + 9); ctx.lineTo(cx - 4.5, cy);
        } else {
            ctx.arc(cx - 2.2, cy - 2, 2.6, 0, Math.PI * 2);
            ctx.arc(cx + 2.2, cy - 2, 2.6, 0, Math.PI * 2);
            ctx.moveTo(cx - 4.6, cy - 1); ctx.lineTo(cx, cy + 6); ctx.lineTo(cx + 4.6, cy - 1);
        }
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
    }
    // top and bottom rails
    ctx.fillStyle = rgb(84, 56, 36);
    ctx.fillRect(0, 0, size, 10);
    ctx.fillRect(0, size - 12, size, 12);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.fillRect(0, 0, size, 2);
    return toTexture(c, 'Balcony railing');
}

// A road in a car-free village in winter: across the picture = across
// the road (kerb to kerb), down it = ROAD_REPEAT metres along it. Packed,
// slightly dirty snow, worn into two ruts by the electric taxis, the wet
// dark asphalt showing through the ruts here and there with brown slush
// round it, looser whiter snow along the kerbs and grit scattered over it.
// Painted pixel by pixel from smooth noise (no shapes stamped on), with
// its own bumps (normal map) and shine (wet patches shine, snow doesn't).
export const ROAD_REPEAT = 32;

export interface RoadTextures { color: pc.Texture; normal: pc.Texture; gloss: pc.Texture }

// Smooth noise that wraps on both edges: `cx` x `cy` blobs over w x h
function wrapNoise(w: number, h: number, cx: number, cy: number, seed: number): Float32Array {
    const random = seeded(seed);
    const grid = new Float32Array(cx * cy).map(() => random());
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        const gy = (y / h) * cy, y0 = Math.floor(gy), fy = gy - y0, sy = fy * fy * (3 - 2 * fy), y1 = (y0 + 1) % cy;
        for (let x = 0; x < w; x++) {
            const gx = (x / w) * cx, x0 = Math.floor(gx), fx = gx - x0, sx = fx * fx * (3 - 2 * fx), x1 = (x0 + 1) % cx;
            const a = grid[y0 * cx + x0], b = grid[y0 * cx + x1], c = grid[y1 * cx + x0], d = grid[y1 * cx + x1];
            out[y * w + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
        }
    }
    return out;
}

export function createRoadTextures(): RoadTextures {
    const W = 256, H = 2048;                     // (about 2 cm per pixel across a 5 m road, 1.6 cm along)
    const random = seeded(12);
    // (fractal noise: big patches, medium blotches, fine grain)
    const big = wrapNoise(W, H, 3, 12, 101), mid = wrapNoise(W, H, 12, 96, 102);
    const fine = wrapNoise(W, H, 48, 384, 103), grain = wrapNoise(W, H, 128, 1024, 104);
    const wander = wrapNoise(W, H, 1, 8, 105);   // (how the ruts weave a little)
    const height = new Float32Array(W * H);
    const color = new Uint8ClampedArray(W * H * 4), gloss = new Uint8ClampedArray(W * H * 4);
    const smooth = (a: number, b: number, t: number) => { const x = Math.max(0, Math.min(1, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
    const mixc = (p: number[], q: number[], t: number) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];

    const PACKED = [198, 197, 194], DIRTY = [168, 160, 150], CLEAN = [232, 235, 240];
    const ASPHALT = [84, 84, 86], SLUSH = [128, 117, 104], RUT = [176, 174, 171];
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = y * W + x, u = x / W;
            const n = big[i] * 0.5 + mid[i] * 0.3 + fine[i] * 0.2;
            // the two ruts (where the wheels run), weaving a little
            const shift = (wander[i] - 0.5) * 0.06;
            const rut = Math.max(...[0.3, 0.7].map(c => 1 - smooth(0.035, 0.1, Math.abs(u - c - shift))));
            // along the kerbs: loose, cleaner snow pushed aside
            const edge = 1 - smooth(0.02, 0.08, Math.min(u, 1 - u));
            // packed snow, dirtier where it's trodden (blotchy)
            let c = mixc(PACKED, DIRTY, smooth(0.45, 0.8, mid[i] * 0.6 + big[i] * 0.4) * 0.7);
            c = mixc(c, RUT, rut * 0.8);
            // the asphalt showing through in the ruts (and a little elsewhere), slush round it
            const bare = 0.85 * smooth(0.5, 0.64, n * (0.55 + rut * 0.6) + fine[i] * 0.08 - edge * 0.4);
            const slush = smooth(0.44, 0.54, n * (0.55 + rut * 0.6) + fine[i] * 0.08 - edge * 0.4) - bare;
            c = mixc(c, SLUSH, slush * 0.6);
            c = mixc(c, ASPHALT, bare);
            c = mixc(c, CLEAN, edge * (0.3 + 0.3 * fine[i]));
            // fine grain everywhere, grit specks (brown) on the snow
            const g = (grain[i] - 0.5) * 22;
            let r = c[0] + g, gg = c[1] + g, b = c[2] + g;
            if (random() < 0.005 * (1 - bare) * (1 - edge * 0.8)) {
                const t = 0.2 + random() * 0.3;
                r = r * (1 - t) + 105 * t; gg = gg * (1 - t) + 78 * t; b = b * (1 - t) + 55 * t;
            }
            color[i * 4] = r; color[i * 4 + 1] = gg; color[i * 4 + 2] = b; color[i * 4 + 3] = 255;
            // bumps: lumpy snow, ruts pressed down, the asphalt flat and lowest, the kerb snow heaped
            height[i] = (mid[i] * 0.15 + fine[i] * 0.4 + grain[i] * 0.45) * (1 - bare * 0.85) - rut * 0.2 - bare * 0.15 + edge * (0.15 + fine[i] * 0.3);
            // shine: wet asphalt glossy, slush a bit, snow matte (compacted ruts a touch shinier)
            const sh = 255 * Math.min(1, 0.22 + rut * 0.12 + slush * 0.25 + bare * 0.4 - edge * 0.1);
            gloss[i * 4] = gloss[i * 4 + 1] = gloss[i * 4 + 2] = sh; gloss[i * 4 + 3] = 255;
        }
    }
    // a few footprints across it (soft dents, mostly away from the ruts)
    for (let k = 0; k < 90; k++) {
        const cx = random() * W, cy = random() * H, a = random() * Math.PI;
        const ca = Math.cos(a), sa = Math.sin(a);
        for (let dy = -10; dy <= 10; dy++) for (let dx = -10; dx <= 10; dx++) {
            const px = Math.round(cx + dx), py = ((Math.round(cy + dy) % H) + H) % H;
            if (px < 0 || px >= W) continue;
            // (the picture is stretched: a pixel is ~2 cm across, ~1.6 cm along)
            const lx = (dx * ca + dy * 0.8 * sa) / 6, ly = (-dx * sa + dy * 0.8 * ca) / 3;
            const d = lx * lx + ly * ly;
            if (d < 1) height[py * W + px] -= 0.12 * (1 - d);
        }
    }

    // the normal map (wrapping round both edges)
    const normal = new Uint8ClampedArray(W * H * 4);
    const STRENGTH = 3.5;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const l = height[y * W + (x - 1 + W) % W], r = height[y * W + (x + 1) % W];
        const up = height[((y - 1 + H) % H) * W + x], dn = height[((y + 1) % H) * W + x];
        let nx = (l - r) * STRENGTH, ny = (up - dn) * STRENGTH * 0.8, nz = 1;
        const len = Math.hypot(nx, ny, nz);
        nx /= len; ny /= len; nz /= len;
        const i = (y * W + x) * 4;
        normal[i] = (nx * 0.5 + 0.5) * 255; normal[i + 1] = (ny * 0.5 + 0.5) * 255; normal[i + 2] = (nz * 0.5 + 0.5) * 255; normal[i + 3] = 255;
    }
    const picture = (pixels: Uint8ClampedArray, name: string) => {
        const { c, ctx } = canvas(W, H);
        ctx.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, W, H), 0, 0);
        return toTexture(c, name);
    };
    return { color: picture(color, 'Road'), normal: picture(normal, 'Road bumps'), gloss: picture(gloss, 'Road shine') };
}

// The village squares: granite setts (about 10 x 10 cm cobbles) laid in
// fan-free straight rows, grey and brown-grey, a little snow and grit
// packed in the joints, darker where feet keep them wet. 512 px = 4 m.
export function createPavingTexture(): pc.Texture {
    const S = 512, SETT = S / 40;               // (40 setts across 4 m)
    const { c, ctx } = canvas(S, S);
    const random = seeded(4242);
    // the joints: grey grit with old snow in them
    ctx.fillStyle = rgb(150, 150, 152);
    ctx.fillRect(0, 0, S, S);
    for (let row = 0; row < 40; row++) {
        const shift = (row % 2) * SETT * 0.5;
        for (let col = -1; col < 41; col++) {
            const x = col * SETT + shift + (random() - 0.5) * 1.5, y = row * SETT + (random() - 0.5) * 1.5;
            const w = SETT * (0.82 + random() * 0.12), h = SETT * (0.82 + random() * 0.12);
            const tone = 70 + random() * 45, warm = random() * 10;
            ctx.fillStyle = rgb(tone + warm, tone + warm * 0.6, tone);
            ctx.beginPath();
            ctx.roundRect(x + 1, y + 1, w, h, 2.5);
            ctx.fill();
            // a worn, lit top edge
            ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
            ctx.fillRect(x + 2, y + 1.5, w - 2, 1.5);
        }
    }
    // patches of packed snow and damp, trodden-dark stone
    for (let k = 0; k < 26; k++) {
        const x = random() * S, y = random() * S, r = 14 + random() * 40;
        const snow = random() < 0.55;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, snow ? 'rgba(232, 236, 242, 0.55)' : 'rgba(20, 20, 24, 0.28)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g;
        for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
            ctx.save();
            ctx.translate(ox, oy);
            ctx.fillRect(x - r, y - r, r * 2, r * 2);
            ctx.restore();
        }
    }
    return toTexture(c, 'Paving');
}
