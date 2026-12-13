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

export interface FacadeTextures {
    diffuse: Record<FacadeStyle, pc.Texture>;
    glow: pc.Texture;                 // the shop windows' light (black elsewhere)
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

// Rubble stone: irregular grey-brown stones in pale mortar
function paintStone(ctx: CanvasRenderingContext2D, width: number, random: () => number) {
    ctx.fillStyle = rgb(170, 164, 150);
    ctx.fillRect(0, 0, width, TILE);
    let y = 0;
    while (y < TILE) {
        const rowH = 14 + random() * 16;
        let x = -random() * 20;
        while (x < width) {
            const w = 18 + random() * 34;
            const g = 85 + random() * 60;
            const tint = random();
            ctx.fillStyle = rgb(g + tint * 15, g + tint * 8, g - tint * 6);
            ctx.beginPath();
            const r = 3 + random() * 4;
            ctx.roundRect(x + 2, y + 2, w - 3, rowH - 3, r);
            ctx.fill();
            // lit top edge, shadowed bottom edge
            ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
            ctx.fillRect(x + 4, y + 2, w - 8, 2);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
            ctx.fillRect(x + 4, y + rowH - 3, w - 8, 2);
            x += w;
        }
        y += rowH;
    }
}

// ---------- WINDOWS AND DOORS ----------

// Glass: the sky reflected at the top, darker room behind, sometimes a
// curtain or a lamp inside
function paintGlass(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, random: () => number) {
    const glass = ctx.createLinearGradient(x, y, x + w * 0.3, y + h);
    glass.addColorStop(0, rgb(120, 140, 165));
    glass.addColorStop(0.45, rgb(52, 62, 78));
    glass.addColorStop(1, rgb(22, 24, 30));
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
    paintGlass(ctx, x + f * 0.4, y + f * 0.4, pw - f * 0.8, ph - f * 0.8, random);
    // glazing bars: the two casements and their panes
    ctx.fillStyle = frame;
    ctx.fillRect(cx - f * 0.6, y, f * 1.2, ph);
    const panes = options.panes ?? 3;
    for (let k = 1; k < panes; k++) ctx.fillRect(x, y + (ph * k) / panes - f * 0.3, pw, f * 0.6);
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

// A door (bottom of the storey), wood with a small window
function paintDoor(ctx: CanvasRenderingContext2D, cx: number, w: number, color: number[], random: () => number) {
    const pw = w * M, ph = 2.1 * MV;
    const x = cx - pw / 2, y = TILE - ph;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(x - 6, y - 6, pw + 12, ph + 6);
    ctx.fillStyle = rgb(color[0], color[1], color[2]);
    ctx.fillRect(x, y, pw, ph);
    // panels
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 6, y + ph * 0.45, pw - 12, ph * 0.5);
    paintGlass(ctx, x + 8, y + 10, pw - 16, ph * 0.3, random);
    // handle
    ctx.fillStyle = rgb(200, 190, 160);
    ctx.fillRect(x + pw - 12, y + ph * 0.55, 5, 3);
}

// ---------- THE PICTURES ----------

function logsFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    paintLogs(ctx, c.width, [92, 62, 42], random);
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
    const frame = rgb(70, 48, 32);
    paintWindow(ctx, TILE * 0.5, 0.8, 1.1, 1.35, frame, random, { panes: 2 });
    // a glazed balcony door
    paintWindow(ctx, TILE * 1.5, 0.05, 0.95, 2.15, frame, random, { panes: 3 });
    paintWindow(ctx, TILE * 2.5, 0.8, 1.1, 1.35, frame, random, { panes: 2, box: true });
    paintWindow(ctx, TILE * 3.5, 0.9, 0.7, 1.1, frame, random, { panes: 2 });
    return c;
}

function plasterFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    paintPlaster(ctx, c.width, random);
    const frame = rgb(96, 64, 40);
    const shutters = rgb(104, 70, 44);
    paintWindow(ctx, TILE * 0.5, 0.8, 0.8, 1.35, frame, random, { shutters });
    paintWindow(ctx, TILE * 1.5, 0.8, 0.8, 1.35, frame, random, { shutters, box: true });
    paintWindow(ctx, TILE * 2.5, 0.8, 0.8, 1.35, frame, random, { shutters });
    paintWindow(ctx, TILE * 3.5, 0.05, 0.9, 2.15, frame, random, {});
    return c;
}

function stoneFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    paintStone(ctx, c.width, random);
    const frame = rgb(225, 222, 214);
    paintWindow(ctx, TILE * 0.5, 1.0, 0.55, 0.8, frame, random, { panes: 2 });
    paintDoor(ctx, TILE * 2.5, 1.0, [86, 56, 34], random);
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
// (only the windows glow, so they look lit even in the shade)
function shopFacade(random: () => number) {
    const { c, ctx } = canvas(TILE * FACADE_BAYS, TILE);
    const glow = canvas(TILE * FACADE_BAYS, TILE);
    paintStone(ctx, c.width, random);
    glow.ctx.fillStyle = 'black';
    glow.ctx.fillRect(0, 0, c.width, TILE);
    for (let bay = 0; bay < FACADE_BAYS; bay++) {
        const x0 = bay * TILE + 0.28 * M, x1 = (bay + 1) * TILE - 0.28 * M;
        const top = TILE - 2.45 * MV, bottom = TILE - 0.3 * MV;
        const w = x1 - x0, h = bottom - top;
        // dark frame
        ctx.fillStyle = rgb(38, 32, 28);
        ctx.fillRect(x0 - 5, top - 5, w + 10, h + 10 + 0.3 * MV);
        // the room inside: warm light, shelves and goods
        const inside = ctx.createLinearGradient(0, top, 0, bottom);
        inside.addColorStop(0, rgb(255, 222, 170));
        inside.addColorStop(1, rgb(190, 130, 80));
        ctx.fillStyle = inside;
        ctx.fillRect(x0, top, w, h);
        for (let shelf = 0; shelf < 3; shelf++) {
            const sy = top + h * (0.3 + shelf * 0.25);
            ctx.fillStyle = rgb(110, 75, 50);
            ctx.fillRect(x0, sy, w, 3);
            for (let k = 0; k < 9; k++) {
                const hue = random();
                ctx.fillStyle = hue < 0.3 ? rgb(40, 60, 120) : hue < 0.5 ? rgb(180, 40, 40) : hue < 0.7 ? rgb(230, 230, 225) : rgb(60, 55, 50);
                const gw = 6 + random() * 12, gh = 8 + random() * 16;
                ctx.fillRect(x0 + random() * (w - gw), sy - gh, gw, gh);
            }
        }
        // a door in one bay, else a display on a stand
        if (bay === 1) {
            ctx.fillStyle = rgb(38, 32, 28);
            ctx.fillRect(x0 + w * 0.3, top, 6, h);
            ctx.fillRect(x0 + w * 0.7, top, 6, h);
            ctx.fillStyle = rgb(210, 200, 180);
            ctx.fillRect(x0 + w * 0.62, top + h * 0.55, 3, 18);
        } else {
            ctx.fillStyle = rgb(38, 32, 28);
            ctx.fillRect(x0 + w / 2 - 2, top, 4, h);
        }
        // reflections on the glass
        ctx.fillStyle = 'rgba(200, 220, 255, 0.18)';
        ctx.beginPath();
        ctx.moveTo(x0 + w * 0.1, top);
        ctx.lineTo(x0 + w * 0.3, top);
        ctx.lineTo(x0 + w * 0.05, bottom);
        ctx.lineTo(x0, bottom);
        ctx.closePath();
        ctx.fill();
        // the glow: just the glass
        glow.ctx.fillStyle = rgb(255, 196, 130);
        glow.ctx.fillRect(x0, top, w, h);
    }
    return { c, glow: glow.c };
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

export function createFacadeTextures(): FacadeTextures {
    const random = seeded(77);
    const shop = shopFacade(random);
    return {
        diffuse: {
            logs: toTexture(logsFacade(random), 'Wall logs'),
            boards: toTexture(boardsFacade(random), 'Wall boards'),
            plaster: toTexture(plasterFacade(random), 'Wall plaster'),
            stone: toTexture(stoneFacade(random), 'Wall stone'),
            shop: toTexture(shop.c, 'Wall shop'),
            barn: toTexture(barnFacade(random), 'Wall barn'),
            church: toTexture(churchFacade(random), 'Wall church')
        },
        glow: toTexture(shop.glow, 'Shop light')
    };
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
export function createStreetTexture(): pc.Texture {
    const random = seeded(5);
    const size = 512;
    const { c, ctx } = canvas(size, size);
    ctx.fillStyle = rgb(206, 210, 216);
    ctx.fillRect(0, 0, size, size);
    for (let k = 0; k < 9000; k++) {
        const v = random();
        ctx.fillStyle = v < 0.45 ? `rgba(110, 105, 100, ${0.05 + random() * 0.08})` : v < 0.9 ? `rgba(255, 255, 255, ${0.15 + random() * 0.2})` : `rgba(70, 60, 50, ${0.2 + random() * 0.2})`;
        const s = v < 0.9 ? 2 + random() * 6 : 1 + random() * 1.5;
        ctx.fillRect(random() * size, random() * size, s, s);
    }
    // footprints: little dark ovals in every direction
    for (let k = 0; k < 260; k++) {
        const x = random() * size, y = random() * size, a = random() * Math.PI;
        ctx.fillStyle = `rgba(120, 125, 135, ${0.12 + random() * 0.12})`;
        ctx.beginPath();
        ctx.ellipse(x, y, 6, 3, a, 0, Math.PI * 2);
        ctx.fill();
    }
    return toTexture(c, 'Street snow');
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

// A road: across the picture = across the road (kerb to kerb), down it
// = 8 m along the road. Dark damp asphalt, the tyre tracks of the
// electric taxis worn darker, a crust of dirty snow along both edges and
// a patchy strip of packed snow down the middle, grit, and now and then
// a drain cover.
export function createRoadTexture(): pc.Texture {
    const random = seeded(12);
    const w = 512, h = 1024;
    const { c, ctx } = canvas(w, h);
    // asphalt
    ctx.fillStyle = rgb(112, 113, 116);
    ctx.fillRect(0, 0, w, h);
    for (let k = 0; k < 26000; k++) {
        const v = random();
        ctx.fillStyle = v < 0.5 ? `rgba(40, 40, 44, ${0.25 + random() * 0.3})` : `rgba(170, 170, 170, ${0.12 + random() * 0.2})`;
        ctx.fillRect(random() * w, random() * h, 1 + random() * 2, 1 + random() * 2);
    }
    // damp patches (darker, shinier-looking)
    for (let k = 0; k < 14; k++) {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        g.addColorStop(0, 'rgba(30, 32, 36, 0.35)');
        g.addColorStop(1, 'rgba(30, 32, 36, 0)');
        ctx.save();
        ctx.translate(random() * w, random() * h);
        ctx.scale(40 + random() * 90, 60 + random() * 160);
        ctx.fillStyle = g;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
    }
    // tyre tracks: two worn darker lanes each way
    for (const x of [0.22, 0.38, 0.62, 0.78]) {
        const grad = ctx.createLinearGradient(w * (x - 0.06), 0, w * (x + 0.06), 0);
        grad.addColorStop(0, 'rgba(25, 26, 30, 0)');
        grad.addColorStop(0.5, 'rgba(25, 26, 30, 0.3)');
        grad.addColorStop(1, 'rgba(25, 26, 30, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(w * (x - 0.06), 0, w * 0.12, h);
    }
    // packed snow: a ragged crust along both edges, a broken strip in the middle
    const crust = (x0: number, x1: number, density: number) => {
        for (let k = 0; k < 900 * density; k++) {
            const x = x0 + (x1 - x0) * Math.pow(random(), 1.6);
            const y = random() * h;
            const tone = 205 + random() * 40;
            ctx.fillStyle = `rgba(${tone}, ${tone + 2}, ${tone + 6}, ${0.55 + random() * 0.4})`;
            ctx.beginPath();
            ctx.ellipse(x, y, 3 + random() * 9, 4 + random() * 16, 0, 0, Math.PI * 2);
            ctx.fill();
        }
    };
    crust(0, w * 0.16, 1.4);
    crust(w, w * 0.84, 1.4);
    for (let k = 0; k < 500; k++) {
        const y = random() * h;
        if (Math.sin(y / h * Math.PI * 6) < -0.2) continue;       // (broken up along its length)
        const tone = 190 + random() * 45;
        ctx.fillStyle = `rgba(${tone}, ${tone}, ${tone + 5}, ${0.35 + random() * 0.4})`;
        ctx.beginPath();
        ctx.ellipse(w / 2 + (random() - 0.5) * w * 0.12, y, 3 + random() * 7, 4 + random() * 12, 0, 0, Math.PI * 2);
        ctx.fill();
    }
    // grit thrown on the ice (brown specks)
    for (let k = 0; k < 2500; k++) {
        ctx.fillStyle = `rgba(${110 + random() * 40}, ${80 + random() * 30}, ${55 + random() * 20}, 0.6)`;
        ctx.fillRect(random() * w, random() * h, 1.5, 1.5);
    }
    // a drain cover near one edge
    const dy = h * 0.4;
    ctx.fillStyle = rgb(48, 48, 50);
    ctx.fillRect(w * 0.08, dy, w * 0.09, h * 0.035);
    ctx.fillStyle = rgb(28, 28, 30);
    for (let k = 0; k < 6; k++) ctx.fillRect(w * 0.085, dy + 4 + k * 5.5, w * 0.08, 2);
    return toTexture(c, 'Road');
}
