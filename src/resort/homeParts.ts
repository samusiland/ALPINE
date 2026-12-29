import * as pc from 'playcanvas';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { styleChoice, type HomeLook } from '../homeStyle';

// --------------------------------------------------
// WHAT A HOME IS MADE OF
// The furniture and fittings of your homes, each a function that builds
// one piece: sofas, beds, kitchens, fireplaces, saunas, hot tubs...
// homePlans.ts says which stands where in each home; homeInterior.ts
// builds the walls and stairs round them and lets you walk about.
// --------------------------------------------------

// ---------- colours ----------
export const PINE: RGB = [200, 150, 96];
export const OAK: RGB = [150, 102, 62];
export const BEAM: RGB = [112, 74, 42];
export const DARK_WOOD: RGB = [82, 54, 32];
export const STONE: RGB = [128, 124, 118];
export const IRON: RGB = [34, 34, 36];
export const LINEN: RGB = [236, 233, 226];
export const CHECK_RED: RGB = [182, 30, 36];
export const FABRIC: RGB = [88, 46, 38];
export const WOOL: RGB = [150, 38, 34];
export const COUNTER: RGB = [58, 58, 60];
export const GOLD: RGB = [212, 172, 58];
export const SILVER: RGB = [196, 198, 204];
export const BRONZE: RGB = [172, 108, 60];
export const BRASS: RGB = [176, 138, 62];
export const TERRACOTTA: RGB = [168, 86, 52];
export const LEAF: RGB = [52, 96, 44];
export const FIR: RGB = [30, 70, 40];

// The look you chose for this home (homeStyle.ts), set before it's built
export let WALL: RGB = PINE, FLOOR: RGB = OAK, SOFA: RGB = FABRIC, RUG: RGB = WOOL;
export let DUVET_A: RGB = CHECK_RED, DUVET_B: RGB = LINEN;
export const STEEL: RGB = [175, 178, 182];

// ---------- building blocks ----------
// (all in the room's own directions: x across, y up, z in from the door;
// `place` moves and turns a piece of furniture into position)

export let b: MeshBuilder;          // the room's wood, stone and cloth
export let glassB: MeshBuilder;     // window panes
export let glowB: MeshBuilder;      // lamp bulbs and shades lit from inside
export let waterB: MeshBuilder;     // the water in a hot tub or a bath
let turn = new pc.Mat4();           // the current piece's placement (rotation only, for 'facing')
let seed = 1;

export function random(): number {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
}

export function shade(c: RGB, f: number): RGB {
    return [Math.min(255, c[0] * f), Math.min(255, c[1] * f), Math.min(255, c[2] * f)];
}

export function vary(c: RGB, amount = 0.08): RGB {
    return shade(c, 1 + (random() - 0.5) * 2 * amount);
}

const tmp = new pc.Vec3();
export function facing(x: number, y: number, z: number): Vec3Tuple {
    turn.transformVector(tmp.set(x, y, z), tmp);
    return [tmp.x, tmp.y, tmp.z];
}

// A flat rectangle: from corner `o` along `u` and `v`, its front towards `f`
export function rect(m: MeshBuilder, o: Vec3Tuple, u: Vec3Tuple, v: Vec3Tuple, f: Vec3Tuple, color: RGB | ((r: number, c: number) => RGB), rows = 1, columns = 1) {
    m.addSurface(rows, columns, (r, c) => [
        o[0] + u[0] * c / columns + v[0] * r / rows,
        o[1] + u[1] * c / columns + v[1] * r / rows,
        o[2] + u[2] * c / columns + v[2] * r / rows
    ], { color: typeof color === 'function' ? color : () => color, facing: facing(f[0], f[1], f[2]) });
}

// A box with sharp edges, from corner (x0, y0, z0) to (x1, y1, z1)
export function block(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: RGB, m = b, open = '') {
    const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0;
    if (!open.includes('t')) rect(m, [x0, y1, z0], [sx, 0, 0], [0, 0, sz], [0, 1, 0], shade(color, 1.04));
    if (!open.includes('b')) rect(m, [x0, y0, z0], [sx, 0, 0], [0, 0, sz], [0, -1, 0], shade(color, 0.8));
    if (!open.includes('f')) rect(m, [x0, y0, z1], [sx, 0, 0], [0, sy, 0], [0, 0, 1], color);
    if (!open.includes('k')) rect(m, [x0, y0, z0], [sx, 0, 0], [0, sy, 0], [0, 0, -1], shade(color, 0.92));
    if (!open.includes('r')) rect(m, [x1, y0, z0], [0, 0, sz], [0, sy, 0], [1, 0, 0], shade(color, 0.96));
    if (!open.includes('l')) rect(m, [x0, y0, z0], [0, 0, sz], [0, sy, 0], [-1, 0, 0], shade(color, 0.96));
}

// Checked cloth: square by square, so the squares have sharp edges
export function checks(o: Vec3Tuple, u: Vec3Tuple, v: Vec3Tuple, f: Vec3Tuple, rows: number, columns: number, one: RGB, two: RGB) {
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
        const at = (k: number) => o[k] + u[k] * c / columns + v[k] * r / rows;
        rect(b, [at(0), at(1), at(2)], [u[0] / columns, u[1] / columns, u[2] / columns], [v[0] / rows, v[1] / rows, v[2] / rows], f, (r + c) % 2 ? two : one);
    }
}

// Furniture footprints, to walk round (in room directions)
export interface Footprint { x0: number; z0: number; x1: number; z1: number }
export let solids: Footprint[] = [];
export let talls: Footprint[] = [];  // (the parts that reach the camera's height: a chimney, bookshelves)
let floorY = 0;                     // the floor the furniture stands on (a home can have several)
let mirror = false;                 // (a floor plan laid out the other way round: left and right swapped)
export function mirrorPlaces(on: boolean) { mirror = on; }
const TALL = 1.6;                   // m

// Build a piece at (x, z) turned `degrees` (its front, +z, turns with it),
// and remember its footprint (w × d) to walk round
export function place(x: number, z: number, degrees: number, w: number, d: number, build: () => void, solid = true) {
    if (mirror) { x = -x; degrees = -degrees; }
    const before = b.transform, beforeTurn = turn;
    const m = new pc.Mat4().setTRS(new pc.Vec3(x, floorY, z), new pc.Quat().setFromEulerAngles(0, degrees, 0), pc.Vec3.ONE);
    turn = new pc.Mat4().setTRS(pc.Vec3.ZERO, new pc.Quat().setFromEulerAngles(0, degrees, 0), pc.Vec3.ONE);
    for (const each of [b, glassB, glowB, waterB]) each.transform = m;
    const first = b.vertexCount;
    build();
    for (const each of [b, glassB, glowB, waterB]) each.transform = before;
    turn = beforeTurn;
    if (solid) {
        const across = Math.abs(Math.round(degrees / 90)) % 2 === 1;
        const hw = (across ? d : w) / 2, hd = (across ? w : d) / 2;
        solids.push({ x0: x - hw, z0: z - hd, x1: x + hw, z1: z + hd });
        const tall = b.spanAbove(first, floorY + TALL);
        if (tall) talls.push(tall);
    }
}

// ---------- furniture (each built facing +z, its back at -z) ----------

export function fireplace(height: number) {
    // rubble stone, a dark firebox, an oak mantel, the chimney breast to the ceiling
    const stones = (x0: number, y0: number, x1: number, y1: number, z: number) => {
        for (let y = y0; y < y1 - 0.05; y += 0.16 + random() * 0.06) {
            const rowH = Math.min(0.2, y1 - y);
            for (let x = x0 + random() * 0.1; x < x1 - 0.05; x += 0.2 + random() * 0.14) {
                const w = Math.min(0.32, x1 - x) - 0.02;
                block(x, y + 0.01, z, x + w, y + rowH - 0.01, z + 0.015 + random() * 0.02, vary(STONE, 0.14));
            }
        }
    };
    block(-0.85, 0, -0.32, 0.85, 1.1, 0.3, shade(STONE, 0.7));
    stones(-0.85, 0, -0.45, 1.1, 0.3);
    stones(0.45, 0, 0.85, 1.1, 0.3);
    stones(-0.45, 0.72, 0.45, 1.1, 0.3);
    block(-0.42, 0.02, 0.0, 0.42, 0.7, 0.31, [18, 16, 15], b, 'f');           // the firebox (sooty)
    block(-1.0, 0, 0.3, 1.0, 0.07, 0.75, shade(STONE, 0.85));                 // hearth slab
    block(-0.95, 1.1, -0.3, 0.95, 1.22, 0.36, BEAM);                         // mantel
    block(-0.55, 1.22, -0.32, 0.55, height, 0.22, shade(STONE, 0.7));
    stones(-0.55, 1.22, 0.55, height, 0.22);
    // logs on the fire, more stacked beside it
    for (const [x, y] of [[-0.12, 0.08], [0.12, 0.08], [0, 0.17]]) block(x - 0.05, y, 0.02, x + 0.05, y + 0.09, 0.26, [92, 62, 38]);
    for (let i = 0; i < 9; i++) {
        const row = Math.floor(i / 3), col = i % 3;
        block(0.98 + col * 0.1, 0.07 + row * 0.1, 0.35, 1.07 + col * 0.1, 0.16 + row * 0.1, 0.72, vary([120, 82, 50], 0.15));
    }
}

export function woodStove(height = 2.3) {
    block(-0.3, 0.12, -0.25, 0.3, 0.85, 0.25, IRON);
    for (const x of [-0.25, 0.22]) for (const z of [-0.2, 0.17]) block(x, 0, z, x + 0.03, 0.12, z + 0.03, IRON);
    block(-0.18, 0.3, 0.25, 0.18, 0.62, 0.26, [40, 18, 10]);                  // the glass door, glowing
    block(-0.07, 0.85, -0.07, 0.07, height, 0.07, IRON);                      // flue pipe
    block(-0.7, 0, -0.4, 0.7, 0.03, 0.6, shade(STONE, 0.85));                 // stone plate under it
}

export function sofa(width: number) {
    const w = width / 2;
    block(-w, 0.08, -0.45, w, 0.42, 0.45, SOFA);
    block(-w, 0.42, -0.45, w, 0.9, -0.22, shade(SOFA, 0.95));
    for (const side of [-1, 1]) block(side > 0 ? w - 0.2 : -w, 0.08, -0.45, side > 0 ? w : -w + 0.2, 0.66, 0.45, shade(SOFA, 0.9));
    const n = Math.max(2, Math.round((width - 0.4) / 0.62));
    const cw = (width - 0.4) / n;
    for (let i = 0; i < n; i++) {
        const x = -w + 0.2 + cw * (i + 0.5);
        b.addRoundedBox([x, 0.49, 0.03], [cw - 0.03, 0.14, 0.82], 0.35, vary(SOFA, 0.05));
        b.addRoundedBox([x, 0.66, -0.25], [cw - 0.05, 0.42, 0.16], 0.4, vary(SOFA, 0.05));
    }
    b.addRoundedBox([w - 0.38, 0.62, -0.12], [0.36, 0.34, 0.12], 0.5, WOOL);   // a cushion
    for (const x of [-w + 0.05, w - 0.08]) for (const z of [-0.4, 0.37]) block(x, 0, z, x + 0.03, 0.08, z + 0.03, DARK_WOOD);
}

export function rug(w: number, d: number) {
    block(-w / 2, 0, -d / 2, w / 2, 0.012, d / 2, RUG);
    const inset = 0.12;
    for (const [x0, z0, x1, z1] of [[-w / 2 + inset, -d / 2 + inset, w / 2 - inset, -d / 2 + inset + 0.05], [-w / 2 + inset, d / 2 - inset - 0.05, w / 2 - inset, d / 2 - inset],
        [-w / 2 + inset, -d / 2 + inset, -w / 2 + inset + 0.05, d / 2 - inset], [w / 2 - inset - 0.05, -d / 2 + inset, w / 2 - inset, d / 2 - inset]]) {
        block(x0, 0.012, z0, x1, 0.014, z1, [228, 214, 190]);
    }
}

export function coffeeTable() {
    block(-0.55, 0.38, -0.3, 0.55, 0.43, 0.3, OAK);
    for (const x of [-0.5, 0.46]) for (const z of [-0.26, 0.22]) block(x, 0, z, x + 0.04, 0.38, z + 0.04, DARK_WOOD);
    block(-0.15, 0.43, -0.1, 0.12, 0.47, 0.12, [60, 90, 120]);                // a book
}

export function bed(width: number) {
    const w = width / 2;
    block(-w - 0.05, 0, -1.08, w + 0.05, 0.3, 1.05, OAK);                     // frame
    block(-w - 0.05, 0, -1.12, w + 0.05, 1.05, -1.04, shade(OAK, 0.92));      // headboard
    for (let x = -w + 0.1; x < w - 0.05; x += 0.22) block(x, 0.35, -1.04, x + 0.08, 0.95, -1.02, shade(OAK, 0.8));
    block(-w, 0.3, -1.02, w, 0.5, 1.0, LINEN);                                // mattress
    // the duvet: red-and-white check, hanging over the sides a little
    const across = Math.round(width * 4.5);
    checks([-w - 0.03, 0.562, -0.4], [width + 0.06, 0, 0], [0, 0, 1.43], [0, 1, 0], 7, across, DUVET_A, DUVET_B);
    checks([-w - 0.03, 0.3, 1.032], [width + 0.06, 0, 0], [0, 0.262, 0], [0, 0, 1], 1, across, DUVET_B, DUVET_A);
    for (const side of [-1, 1]) checks([side * (w + 0.032), 0.3, -0.4], [0, 0, 1.43], [0, 0.262, 0], [side, 0, 0], 1, 7, DUVET_B, DUVET_A);
    block(-w - 0.03, 0.5, -0.4, w + 0.03, 0.56, 1.03, LINEN);
    // pillows
    const n = width > 1.2 ? 2 : 1;
    for (let i = 0; i < n; i++) b.addRoundedBox([n === 1 ? 0 : (i ? 1 : -1) * w / 2, 0.6, -0.78], [n === 1 ? width - 0.2 : w - 0.1, 0.16, 0.42], 0.5, LINEN);
}

export function nightstand() {
    block(-0.22, 0, -0.2, 0.22, 0.5, 0.2, OAK);
    block(-0.2, 0.32, 0.2, 0.2, 0.33, 0.205, DARK_WOOD);
    lamp(0, 0.5, 0, 0.45);
}

// A small table lamp: a wooden foot and a linen shade lit from inside
export function lamp(x: number, y: number, z: number, height: number) {
    block(x - 0.06, y, z - 0.06, x + 0.06, y + 0.03, z + 0.06, DARK_WOOD);
    block(x - 0.012, y + 0.03, z - 0.012, x + 0.012, y + height * 0.6, z + 0.012, DARK_WOOD);
    glowB.addLoft([
        { x, y: y + height * 0.55, z, w: 0.14, d: 0.14 },
        { x, y: y + height, z, w: 0.09, d: 0.09 }
    ], { sides: 14, steps: 1, color: () => [255, 226, 170] });
}

export function kitchen(length: number, height: number) {
    const l = length / 2;
    // the fridge at one end, cupboards and the worktop along the rest
    block(l - 0.62, 0, -0.3, l, 1.85, 0.3, [232, 232, 228]);
    block(l - 0.57, 0.95, 0.3, l - 0.55, 1.6, 0.31, STEEL);
    const run = length - 0.64;
    const doors = Math.max(1, Math.round(run / 0.6));
    block(-l, 0.1, -0.3, -l + run, 0.88, 0.28, OAK);
    block(-l, 0, -0.26, -l + run, 0.1, 0.24, DARK_WOOD);
    for (let i = 0; i < doors; i++) {
        const x0 = -l + run * i / doors + 0.015, x1 = -l + run * (i + 1) / doors - 0.015;
        block(x0, 0.13, 0.28, x1, 0.85, 0.295, vary(OAK, 0.05));
        block((x0 + x1) / 2 - 0.06, 0.74, 0.295, (x0 + x1) / 2 + 0.06, 0.76, 0.31, STEEL);
    }
    block(-l - 0.02, 0.88, -0.3, -l + run + 0.02, 0.92, 0.32, COUNTER);       // worktop
    block(-l + 0.2, 0.92, -0.2, -l + 0.75, 0.925, 0.15, STEEL);               // sink
    block(-l + 0.45, 0.92, -0.27, -l + 0.49, 1.15, -0.23, STEEL);             // tap
    if (run > 1.4) {
        block(-l + run - 0.75, 0.92, -0.2, -l + run - 0.15, 0.93, 0.2, [20, 20, 22]);   // hob
        for (const x of [-0.12, 0.12]) for (const z of [-0.09, 0.09]) block(-l + run - 0.45 + x - 0.07, 0.93, z - 0.07, -l + run - 0.45 + x + 0.07, 0.932, z + 0.07, [45, 45, 48]);
    }
    // a tiled splashback and the wall cupboards
    rect(b, [-l, 0.92, -0.299], [run, 0, 0], [0, 0.5, 0], [0, 0, 1], (r, c) => ((r + c) % 2 ? [226, 222, 212] : [214, 208, 196]), 4, Math.round(run / 0.12));
    const top = Math.min(height - 0.05, 2.2);
    block(-l, 1.45, -0.3, -l + run, top, 0.05, OAK);
    for (let i = 0; i < doors; i++) {
        const x0 = -l + run * i / doors + 0.015, x1 = -l + run * (i + 1) / doors - 0.015;
        block(x0, 1.48, 0.05, x1, top - 0.03, 0.065, vary(OAK, 0.05));
    }
}

export function chair() {
    block(-0.21, 0.44, -0.2, 0.21, 0.48, 0.21, OAK);
    for (const x of [-0.19, 0.16]) for (const z of [-0.18, 0.18]) block(x, 0, z, x + 0.03, 0.44, z + 0.03, DARK_WOOD);
    // the backrest: a board with a heart cut out (here: two boards and a gap)
    block(-0.2, 0.48, -0.21, -0.04, 0.95, -0.18, OAK);
    block(0.04, 0.48, -0.21, 0.2, 0.95, -0.18, OAK);
    block(-0.04, 0.48, -0.21, 0.04, 0.62, -0.18, OAK);
    block(-0.04, 0.8, -0.21, 0.04, 0.95, -0.18, OAK);
}

export function diningTable(w: number, d: number, cloth = false) {
    const hw = w / 2, hd = d / 2;
    block(-hw, 0.72, -hd, hw, 0.77, hd, OAK);
    if (cloth) checks([-hw - 0.03, 0.774, -hd - 0.03], [w + 0.06, 0, 0], [0, 0, d + 0.06], [0, 1, 0], Math.round(d * 8), Math.round(w * 8), CHECK_RED, LINEN);
    for (const x of [-hw + 0.06, hw - 0.1]) for (const z of [-hd + 0.06, hd - 0.1]) block(x, 0, z, x + 0.05, 0.72, z + 0.05, DARK_WOOD);
}

export function tableWithChairs(w: number, d: number, cloth = false) {
    diningTable(w, d, cloth);
    const n = w > 1.2 ? 2 : 1;
    for (let i = 0; i < n; i++) {
        const x = n === 1 ? 0 : (i ? 1 : -1) * w / 4;
        for (const side of [-1, 1]) {
            const before = b.transform, beforeTurn = turn;
            const m = new pc.Mat4().setTRS(new pc.Vec3(x, 0, side * (d / 2 + 0.28)), new pc.Quat().setFromEulerAngles(0, side > 0 ? 180 : 0, 0), pc.Vec3.ONE);
            b.transform = before ? new pc.Mat4().mul2(before, m) : m;
            turn = new pc.Mat4().mul2(beforeTurn, new pc.Mat4().setTRS(pc.Vec3.ZERO, new pc.Quat().setFromEulerAngles(0, side > 0 ? 180 : 0, 0), pc.Vec3.ONE));
            chair();
            b.transform = before; turn = beforeTurn;
        }
    }
}

export function bookshelf(height: number) {
    const h = Math.min(height - 0.1, 2.0);
    block(-0.5, 0, -0.16, 0.5, h, -0.14, DARK_WOOD);
    for (const x of [-0.5, 0.47]) block(x, 0, -0.16, x + 0.03, h, 0.16, OAK);
    const shelves = 5;
    for (let s = 0; s <= shelves; s++) {
        const y = s * (h - 0.03) / shelves;
        block(-0.47, y, -0.14, 0.47, y + 0.03, 0.16, OAK);
        if (s === shelves) break;
        // books, leaning a little now and then
        for (let x = -0.46; x < 0.42;) {
            const t = 0.025 + random() * 0.035, bh = 0.2 + random() * 0.12;
            if (random() < 0.08) { x += 0.06; continue; }
            const colors: RGB[] = [[120, 30, 30], [30, 60, 100], [40, 80, 50], [180, 150, 90], [60, 40, 30], [200, 190, 170], [90, 30, 70]];
            block(x, y + 0.03, -0.12, x + t, y + 0.03 + bh, 0.1, vary(colors[Math.floor(random() * colors.length)], 0.1));
            x += t + 0.003;
        }
    }
}

// Your skis and poles in a rack by the door, a bench and boots
export function skiRack() {
    block(-0.7, 0, -0.18, 0.7, 0.45, 0.12, OAK);                              // bench
    for (const [x, c] of [[-0.45, [240, 184, 20]], [-0.3, [240, 184, 20]], [0.3, [47, 111, 232]], [0.45, [47, 111, 232]]] as [number, RGB][]) {
        block(x - 0.045, 0.45, -0.17, x + 0.045, 2.0, -0.15, c);              // skis on end against the wall
        block(x - 0.045, 1.95, -0.17, x + 0.045, 2.1, -0.13, c);              // (their tips)
    }
    block(-0.7, 1.55, -0.2, 0.7, 1.6, -0.12, DARK_WOOD);                      // a rail with hooks
    for (const x of [-0.15, 0.15]) block(x - 0.09, 0.45, -0.05, x + 0.09, 0.75, 0.15, [30, 30, 34]);   // boots
}

export function painting(w: number, h: number, y = 0) {
    block(-w / 2 - 0.04, y - 0.04, 0, w / 2 + 0.04, y + h + 0.04, 0.03, DARK_WOOD);
    // a painted peak: the sky, a snowy pyramid with its shadowed side, woods below
    const rows = 26, columns = 34;
    const ridge = (x: number) => 0.92 - Math.abs(x - 0.56) * (x < 0.56 ? 1.35 : 1.75) + Math.sin(x * 31) * 0.018 + Math.sin(x * 67) * 0.01;
    const hills = (x: number) => 0.42 - Math.abs(x - 0.15) * 0.3 + Math.sin(x * 11) * 0.04;
    rect(b, [-w / 2, y, 0.037], [w, 0, 0], [0, h, 0], [0, 0, 1], (r, c) => {
        const up = r / rows, x = c / columns;
        if (up < 0.2 + Math.sin(x * 40) * 0.025 + Math.sin(x * 9) * 0.03) return [38, 58, 42];
        if (up < hills(x)) return x < 0.4 ? [226, 230, 236] : [200, 208, 220];
        if (up < ridge(x)) return x < 0.56 + (0.92 - up) * 0.12 ? [238, 236, 228] : [136, 142, 158];
        return [128 + up * 50, 168 + up * 34, 208 + up * 14];
    }, rows, columns);
}

export function cowbell() {
    block(-0.04, 0.3, -0.02, 0.04, 0.55, 0.0, [150, 40, 40]);                 // embroidered strap
    b.addLoft([
        { y: 0, w: 0.11, d: 0.08 }, { y: 0.12, w: 0.1, d: 0.07 }, { y: 0.24, w: 0.07, d: 0.05 }, { y: 0.3, w: 0.04, d: 0.03 }
    ].map(r => ({ ...r, z: 0.06 })), { sides: 14, steps: 2, color: () => [176, 140, 60] });
}

// (`top`: the ceiling its cord hangs from)
export function pendant(y: number, top = y + 1.2) {
    block(-0.006, y + 0.35, -0.006, 0.006, top, 0.006, IRON);
    glowB.addLoft([
        { y: y, w: 0.24, d: 0.24 }, { y: y + 0.18, w: 0.16, d: 0.16 }, { y: y + 0.36, w: 0.05, d: 0.05 }
    ], { sides: 18, steps: 2, color: () => [255, 210, 150] });
}

export function barCounter(length: number) {
    const l = length / 2;
    block(-l, 0, -0.3, l, 1.05, 0.25, OAK);
    block(-l - 0.05, 1.05, -0.35, l + 0.05, 1.1, 0.35, DARK_WOOD);
    for (let x = -l + 0.3; x < l; x += 0.45) {
        // tall stools in front
        block(x - 0.17, 0.72, 0.55, x + 0.17, 0.77, 0.85, OAK);
        block(x - 0.03, 0, 0.67, x + 0.03, 0.72, 0.73, IRON);
    }
    // bottles on a shelf behind
    block(-l, 1.4, -0.75, l, 1.44, -0.55, DARK_WOOD);
    for (let x = -l + 0.1; x < l - 0.05; x += 0.11) {
        const colors: RGB[] = [[40, 90, 40], [120, 60, 20], [200, 200, 190], [80, 20, 20]];
        block(x - 0.03, 1.44, -0.68, x + 0.03, 1.72 + random() * 0.08, -0.62, colors[Math.floor(random() * colors.length)], glassB);
    }
    // the beer taps
    for (const x of [-0.3, 0, 0.3]) block(x - 0.02, 1.1, -0.1, x + 0.02, 1.4, -0.06, STEEL);
}

// ---------- decorations (homeStyle.ts) ----------

export function christmasTree(height: number) {
    const h = Math.min(2.1, height - 0.25);
    block(-0.22, 0, -0.22, 0.22, 0.28, 0.22, [150, 30, 30]);                  // a red pot
    block(-0.04, 0.28, -0.04, 0.04, 0.45, 0.04, DARK_WOOD);
    // tiers of branches, narrower towards the top
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
        const y0 = 0.4 + (h - 0.55) * i / tiers, y1 = y0 + (h - 0.4) / tiers * 1.5;
        const r = 0.55 * (1 - i / (tiers + 0.6));
        b.addLoft([{ y: y0, w: r, d: r }, { y: y0 + (y1 - y0) * 0.35, w: r * 0.8, d: r * 0.8 }, { y: y1, w: 0.02, d: 0.02 }],
            { sides: 12, steps: 2, color: () => vary(FIR, 0.12) });
    }
    // baubles, straw stars and little lights round it
    for (let k = 0; k < 26; k++) {
        const t = random(), a = random() * Math.PI * 2;
        const y = 0.5 + t * (h - 0.75), r = 0.5 * (1 - t * 0.85) + 0.02;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (k % 3 === 2) glowB.addEllipsoid([x, y, z], [0.018, 0.018, 0.018], { sides: 6, stacks: 4, color: [255, 214, 150] });
        else b.addEllipsoid([x, y, z], [0.035, 0.035, 0.035], { sides: 8, stacks: 6, color: k % 3 ? [176, 20, 24] : GOLD });
    }
    glowB.addEllipsoid([0, h + 0.02, 0], [0.06, 0.06, 0.02], { sides: 8, stacks: 4, color: [255, 220, 120] });   // the star
}

export function plant(tall: boolean) {
    b.addLoft([{ y: 0, w: 0.12, d: 0.12 }, { y: 0.3, w: 0.16, d: 0.16 }], { sides: 14, steps: 1, color: () => TERRACOTTA, open: 'end' });
    block(-0.14, 0.27, -0.14, 0.14, 0.29, 0.14, [60, 44, 32]);                // soil
    const leaves = tall ? 9 : 7;
    for (let k = 0; k < leaves; k++) {
        const a = k / leaves * Math.PI * 2 + random(), lean = 0.1 + random() * (tall ? 0.2 : 0.16);
        const top = (tall ? 0.95 : 0.6) + random() * 0.25;
        b.addTube([[0, 0.28, 0], [Math.cos(a) * lean * 0.5, top * 0.7, Math.sin(a) * lean * 0.5], [Math.cos(a) * lean, top, Math.sin(a) * lean]], 0.035, 5, vary(LEAF, 0.15));
    }
}

// A wall shelf of cups (gold, silver, bronze): built against the wall, facing +z
export function trophyShelf(cups: RGB[]) {
    for (const y of [1.2, 1.62]) {
        block(-0.6, y - 0.03, 0, 0.6, y, 0.24, DARK_WOOD);
        for (const x of [-0.5, 0.5]) block(x - 0.015, y - 0.12, 0, x + 0.015, y - 0.03, 0.2, IRON);   // brackets
    }
    cups.slice(0, 12).forEach((c, i) => {
        const x = -0.47 + (i % 6) * 0.188, y = i < 6 ? 1.2 : 1.62, big = c === GOLD ? 1.15 : 1;
        block(x - 0.04, y, 0.08, x + 0.04, y + 0.035, 0.16, [40, 32, 26]);    // the plinth
        b.addLoft([
            { x, z: 0.12, y: y + 0.035, w: 0.028 * big, d: 0.028 * big }, { x, z: 0.12, y: y + 0.09 * big, w: 0.008, d: 0.008 },
            { x, z: 0.12, y: y + 0.12 * big, w: 0.03 * big, d: 0.03 * big }, { x, z: 0.12, y: y + 0.2 * big, w: 0.048 * big, d: 0.048 * big }
        ], { sides: 12, steps: 2, color: () => c, open: 'end' });
    });
}

export function photoFrames(count: number): { x: number; y: number; w: number; h: number }[] {
    const spots: { x: number; y: number; w: number; h: number }[] = [];
    const across = Math.min(3, count), rows = count > 3 ? 2 : 1;
    for (let i = 0; i < Math.min(6, count); i++) {
        const col = i % across, row = Math.floor(i / across);
        const w = 0.42, h = 0.24;
        const x = (col - (across - 1) / 2) * 0.54, y = 1.55 - (rows - 1) * 0.18 + row * 0.36;
        block(x - w / 2 - 0.03, y - h / 2 - 0.03, 0, x + w / 2 + 0.03, y + h / 2 + 0.03, 0.025, DARK_WOOD);
        block(x - w / 2 - 0.012, y - h / 2 - 0.012, 0.025, x + w / 2 + 0.012, y + h / 2 + 0.012, 0.03, [236, 232, 224]);    // the mount
        spots.push({ x, y, w, h });
    }
    return spots;
}

export function telescope() {
    const top: Vec3Tuple = [0, 1.15, 0];
    for (let k = 0; k < 3; k++) {
        const a = k / 3 * Math.PI * 2;
        b.addTube([[Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32], top], 0.014, 5, DARK_WOOD);
    }
    // the brass tube, pointing up and out of the window (+z)
    b.addLoft([
        { y: 1.12, z: -0.35, w: 0.035, d: 0.035 }, { y: 1.2, z: 0, w: 0.042, d: 0.042 }, { y: 1.3, z: 0.4, w: 0.055, d: 0.055 }
    ], { sides: 14, steps: 2, color: () => BRASS });
    block(-0.025, 1.12, -0.03, 0.025, 1.18, 0.03, IRON);
}

// Skis on the wall, standing on their tails in a bracket: built facing +z
export function skiWall(color: RGB) {
    const pairs: [number, RGB][] = [[-0.2, color], [0.2, [150, 100, 60]]];    // yours, and an old wooden pair
    for (const [x, c] of pairs) {
        for (const dx of [-0.05, 0.05]) {
            block(x + dx - 0.04, 0.35, 0.02, x + dx + 0.04, 2.0, 0.035, c);
            block(x + dx - 0.04, 1.95, 0.035, x + dx + 0.04, 2.08, 0.06, c);    // the tips, turned up
        }
    }
    block(-0.45, 0.85, 0, 0.45, 0.9, 0.07, DARK_WOOD);                        // brackets
    block(-0.45, 1.6, 0, 0.45, 1.65, 0.07, DARK_WOOD);
}

export function lantern() {
    const h = 0.42;
    block(-0.1, 0, -0.1, 0.1, 0.03, 0.1, IRON);
    block(-0.1, h - 0.03, -0.1, 0.1, h, 0.1, IRON);
    for (const x of [-0.1, 0.085]) for (const z of [-0.1, 0.085]) block(x, 0.03, z, x + 0.015, h - 0.03, z + 0.015, IRON);
    b.addLoft([{ y: h, w: 0.1, d: 0.1 }, { y: h + 0.08, w: 0.01, d: 0.01 }], { sides: 4, steps: 1, color: () => IRON });
    block(-0.09, 0.03, -0.09, 0.09, h - 0.03, 0.09, [255, 255, 255], glassB);
    block(-0.03, 0.03, -0.03, 0.03, 0.16, 0.03, [240, 232, 210]);             // the candle
    glowB.addEllipsoid([0, 0.2, 0], [0.018, 0.035, 0.018], { sides: 6, stacks: 4, color: [255, 190, 90] });
}

// ---------- starting a home, and going from floor to floor ----------

const byLevel: { solids: Footprint[]; talls: Footprint[] }[] = [];

// Empty hands: a new home, in the look you chose for it
export function startParts(look: HomeLook, from: number, levels: number) {
    seed = from;
    WALL = styleChoice(look, 'walls').color;
    FLOOR = styleChoice(look, 'floor').color;
    SOFA = styleChoice(look, 'fabric').color;
    RUG = styleChoice(look, 'rug').color;
    const duvet = styleChoice(look, 'duvet');
    DUVET_A = duvet.color; DUVET_B = duvet.second ?? duvet.color;
    b = new MeshBuilder(); glassB = new MeshBuilder(); glowB = new MeshBuilder(); waterB = new MeshBuilder();
    turn = new pc.Mat4();
    byLevel.length = 0;
    for (let i = 0; i < levels; i++) byLevel.push({ solids: [], talls: [] });
    return byLevel.slice();
}

// Furniture from here on stands on this floor
export function onLevel(level: number, y: number) {
    floorY = y;
    solids = byLevel[level].solids;
    talls = byLevel[level].talls;
}
