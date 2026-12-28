import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { player, setIndoorWalk } from '../player';
import type { PlayerInput } from '../input';
import { setIndoorView, snapCamera } from '../camera';
import { stowSkis } from '../skier';
import { showTrick, setFade } from '../hud';
import { setClock, clockMinutes } from '../dayClock';
import { isMenuOpen, openProperty } from '../menu';
import type { Property } from '../properties';
import { career } from '../career';
import { settings } from '../settings';
import { photoThumbs } from '../photoBook';
import { homeLook, onHomeChanged, shows, styleChoice } from '../homeStyle';
import type { Point } from './types.ts';

// --------------------------------------------------
// INSIDE YOUR HOME
//
// Press ENTER at the door of a home you own and you walk in. The room is
// built inside the real building's walls (as big as its outline allows),
// so its windows look out at the real village and mountains: the
// building's own walls are only drawn from outside, so from in here you
// see straight through them.
//
// A Swiss home: walls and ceiling of arolla pine ("Arve"), an oak floor,
// beams, a stone fireplace with a fire (or a wood stove in a small one),
// a sofa and a rug, a bed with the red-and-white checked duvet, a
// kitchen, a dining table, a bookshelf and a rack for your skis. A
// mountain restaurant has its tables and a bar instead.
//
// Inside: W/S walk, A/D turn, ENTER at the door to go out, E by the bed
// to sleep until morning, O for the property's page.
// --------------------------------------------------

// While you're inside, your own building's walls (between your floor and
// ceiling) aren't drawn, so the windows look out at the real view. The
// village's materials use this in place of their usual 'alpha test' step
// (resortVillage.ts); the box comes from setHomeCut below.
export const HOME_CUT_CHUNK = `
uniform float alpha_ref;
uniform vec4 homeCutA;      // centre x, z; the box's 'across' direction x, z
uniform vec4 homeCutB;      // half across, half in, lowest, highest (half across 0: off)
void alphaTest(float a) {
    if (a < alpha_ref) discard;
    if (homeCutB.x > 0.0) {
        vec2 d = vPositionW.xz - homeCutA.xy;
        float across = dot(d, homeCutA.zw);
        float deep = dot(d, vec2(-homeCutA.w, homeCutA.z));
        if (abs(across) < homeCutB.x && abs(deep) < homeCutB.y && vPositionW.y > homeCutB.z && vPositionW.y < homeCutB.w) discard;
    }
}
`;

function setHomeCut(a: number[], b: number[]) {
    const scope = app.graphicsDevice.scope;
    scope.resolve('homeCutA').setValue(a);
    scope.resolve('homeCutB').setValue(b);
}
setHomeCut([0, 0, 1, 0], [0, 0, 0, 0]);

export interface HomeSite {
    property: Property;
    outline: Point[];
    levels: number;
    wallX: number; wallZ: number;   // the middle of the wall with the door
    nx: number; nz: number;         // that wall's outward direction
}

const WALK = 1.5;                   // m/s
const TURN = 130;                   // degrees a second
const BODY = 0.3;                   // m: your width (to walls and furniture)
const CAMERA_BACK = 2.1;            // m: the camera behind you
const CAMERA_GAP = 0.22;            // m: it keeps this far from walls and tall furniture
const FADE = 0.3;                   // seconds to black and back

// ---------- colours ----------
const PINE: RGB = [200, 150, 96];
const OAK: RGB = [150, 102, 62];
const BEAM: RGB = [112, 74, 42];
const DARK_WOOD: RGB = [82, 54, 32];
const STONE: RGB = [128, 124, 118];
const IRON: RGB = [34, 34, 36];
const LINEN: RGB = [236, 233, 226];
const CHECK_RED: RGB = [182, 30, 36];
const FABRIC: RGB = [88, 46, 38];
const WOOL: RGB = [150, 38, 34];
const COUNTER: RGB = [58, 58, 60];
const GOLD: RGB = [212, 172, 58];
const SILVER: RGB = [196, 198, 204];
const BRONZE: RGB = [172, 108, 60];
const BRASS: RGB = [176, 138, 62];
const TERRACOTTA: RGB = [168, 86, 52];
const LEAF: RGB = [52, 96, 44];
const FIR: RGB = [30, 70, 40];

// The look you chose for this home (homeStyle.ts), set before it's built
let WALL: RGB = PINE, FLOOR: RGB = OAK, SOFA: RGB = FABRIC, RUG: RGB = WOOL;
let DUVET_A: RGB = CHECK_RED, DUVET_B: RGB = LINEN;
const STEEL: RGB = [175, 178, 182];

// ---------- building blocks ----------
// (all in the room's own directions: x across, y up, z in from the door;
// `place` moves and turns a piece of furniture into position)

let b: MeshBuilder;                 // the room's wood, stone and cloth
let glassB: MeshBuilder;            // window panes
let glowB: MeshBuilder;             // lamp bulbs and shades lit from inside
let turn = new pc.Mat4();           // the current piece's placement (rotation only, for 'facing')
let seed = 1;

function random(): number {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
}

function shade(c: RGB, f: number): RGB {
    return [Math.min(255, c[0] * f), Math.min(255, c[1] * f), Math.min(255, c[2] * f)];
}

function vary(c: RGB, amount = 0.08): RGB {
    return shade(c, 1 + (random() - 0.5) * 2 * amount);
}

const tmp = new pc.Vec3();
function facing(x: number, y: number, z: number): Vec3Tuple {
    turn.transformVector(tmp.set(x, y, z), tmp);
    return [tmp.x, tmp.y, tmp.z];
}

// A flat rectangle: from corner `o` along `u` and `v`, its front towards `f`
function rect(m: MeshBuilder, o: Vec3Tuple, u: Vec3Tuple, v: Vec3Tuple, f: Vec3Tuple, color: RGB | ((r: number, c: number) => RGB), rows = 1, columns = 1) {
    m.addSurface(rows, columns, (r, c) => [
        o[0] + u[0] * c / columns + v[0] * r / rows,
        o[1] + u[1] * c / columns + v[1] * r / rows,
        o[2] + u[2] * c / columns + v[2] * r / rows
    ], { color: typeof color === 'function' ? color : () => color, facing: facing(f[0], f[1], f[2]) });
}

// A box with sharp edges, from corner (x0, y0, z0) to (x1, y1, z1)
function block(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: RGB, m = b, open = '') {
    const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0;
    if (!open.includes('t')) rect(m, [x0, y1, z0], [sx, 0, 0], [0, 0, sz], [0, 1, 0], shade(color, 1.04));
    if (!open.includes('b')) rect(m, [x0, y0, z0], [sx, 0, 0], [0, 0, sz], [0, -1, 0], shade(color, 0.8));
    if (!open.includes('f')) rect(m, [x0, y0, z1], [sx, 0, 0], [0, sy, 0], [0, 0, 1], color);
    if (!open.includes('k')) rect(m, [x0, y0, z0], [sx, 0, 0], [0, sy, 0], [0, 0, -1], shade(color, 0.92));
    if (!open.includes('r')) rect(m, [x1, y0, z0], [0, 0, sz], [0, sy, 0], [1, 0, 0], shade(color, 0.96));
    if (!open.includes('l')) rect(m, [x0, y0, z0], [0, 0, sz], [0, sy, 0], [-1, 0, 0], shade(color, 0.96));
}

// Furniture footprints, to walk round (in room directions)
interface Footprint { x0: number; z0: number; x1: number; z1: number }
let solids: Footprint[] = [];
let talls: Footprint[] = [];        // (the parts that reach the camera's height: a chimney, bookshelves)
const TALL = 1.6;                   // m

// Build a piece at (x, z) turned `degrees` (its front, +z, turns with it),
// and remember its footprint (w × d) to walk round
function place(x: number, z: number, degrees: number, w: number, d: number, build: () => void, solid = true) {
    const before = b.transform, beforeTurn = turn;
    const m = new pc.Mat4().setTRS(new pc.Vec3(x, 0, z), new pc.Quat().setFromEulerAngles(0, degrees, 0), pc.Vec3.ONE);
    turn = new pc.Mat4().setTRS(pc.Vec3.ZERO, new pc.Quat().setFromEulerAngles(0, degrees, 0), pc.Vec3.ONE);
    b.transform = m; glassB.transform = m; glowB.transform = m;
    const first = b.vertexCount;
    build();
    b.transform = before; glassB.transform = before; glowB.transform = before;
    turn = beforeTurn;
    if (solid) {
        const across = Math.abs(Math.round(degrees / 90)) % 2 === 1;
        const hw = (across ? d : w) / 2, hd = (across ? w : d) / 2;
        solids.push({ x0: x - hw, z0: z - hd, x1: x + hw, z1: z + hd });
        const tall = b.spanAbove(first, TALL);
        if (tall) talls.push(tall);
    }
}

// ---------- furniture (each built facing +z, its back at -z) ----------

function fireplace(height: number) {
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

function woodStove() {
    block(-0.3, 0.12, -0.25, 0.3, 0.85, 0.25, IRON);
    for (const x of [-0.25, 0.22]) for (const z of [-0.2, 0.17]) block(x, 0, z, x + 0.03, 0.12, z + 0.03, IRON);
    block(-0.18, 0.3, 0.25, 0.18, 0.62, 0.26, [40, 18, 10]);                  // the glass door, glowing
    block(-0.07, 0.85, -0.07, 0.07, 2.3, 0.07, IRON);                         // flue pipe
    block(-0.7, 0, -0.4, 0.7, 0.03, 0.6, shade(STONE, 0.85));                 // stone plate under it
}

function sofa(width: number) {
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

function rug(w: number, d: number) {
    block(-w / 2, 0, -d / 2, w / 2, 0.012, d / 2, RUG);
    const inset = 0.12;
    for (const [x0, z0, x1, z1] of [[-w / 2 + inset, -d / 2 + inset, w / 2 - inset, -d / 2 + inset + 0.05], [-w / 2 + inset, d / 2 - inset - 0.05, w / 2 - inset, d / 2 - inset],
        [-w / 2 + inset, -d / 2 + inset, -w / 2 + inset + 0.05, d / 2 - inset], [w / 2 - inset - 0.05, -d / 2 + inset, w / 2 - inset, d / 2 - inset]]) {
        block(x0, 0.012, z0, x1, 0.014, z1, [228, 214, 190]);
    }
}

function coffeeTable() {
    block(-0.55, 0.38, -0.3, 0.55, 0.43, 0.3, OAK);
    for (const x of [-0.5, 0.46]) for (const z of [-0.26, 0.22]) block(x, 0, z, x + 0.04, 0.38, z + 0.04, DARK_WOOD);
    block(-0.15, 0.43, -0.1, 0.12, 0.47, 0.12, [60, 90, 120]);                // a book
}

function bed(width: number) {
    const w = width / 2;
    block(-w - 0.05, 0, -1.08, w + 0.05, 0.3, 1.05, OAK);                     // frame
    block(-w - 0.05, 0, -1.12, w + 0.05, 1.05, -1.04, shade(OAK, 0.92));      // headboard
    for (let x = -w + 0.1; x < w - 0.05; x += 0.22) block(x, 0.35, -1.04, x + 0.08, 0.95, -1.02, shade(OAK, 0.8));
    block(-w, 0.3, -1.02, w, 0.5, 1.0, LINEN);                                // mattress
    // the duvet: red-and-white check, hanging over the sides a little
    const check = (r: number, c: number) => ((Math.floor(r / 2) + Math.floor(c / 2)) % 2 === 0 ? DUVET_A : DUVET_B);
    rect(b, [-w - 0.03, 0.56, -0.4], [width + 0.06, 0, 0], [0, 0, 1.43], [0, 1, 0], check, 14, Math.round(width * 9));
    rect(b, [-w - 0.03, 0.3, 1.03], [width + 0.06, 0, 0], [0, 0.26, 0], [0, 0, 1], check, 2, Math.round(width * 9));
    for (const side of [-1, 1]) rect(b, [side * (w + 0.03), 0.3, -0.4], [0, 0, 1.43], [0, 0.26, 0], [side, 0, 0], check, 2, 14);
    block(-w - 0.03, 0.5, -0.4, w + 0.03, 0.56, 1.03, LINEN);
    // pillows
    const n = width > 1.2 ? 2 : 1;
    for (let i = 0; i < n; i++) b.addRoundedBox([n === 1 ? 0 : (i ? 1 : -1) * w / 2, 0.6, -0.78], [n === 1 ? width - 0.2 : w - 0.1, 0.16, 0.42], 0.5, LINEN);
}

function nightstand() {
    block(-0.22, 0, -0.2, 0.22, 0.5, 0.2, OAK);
    block(-0.2, 0.32, 0.2, 0.2, 0.33, 0.205, DARK_WOOD);
    lamp(0, 0.5, 0, 0.45);
}

// A small table lamp: a wooden foot and a linen shade lit from inside
function lamp(x: number, y: number, z: number, height: number) {
    block(x - 0.06, y, z - 0.06, x + 0.06, y + 0.03, z + 0.06, DARK_WOOD);
    block(x - 0.012, y + 0.03, z - 0.012, x + 0.012, y + height * 0.6, z + 0.012, DARK_WOOD);
    glowB.addLoft([
        { x, y: y + height * 0.55, z, w: 0.14, d: 0.14 },
        { x, y: y + height, z, w: 0.09, d: 0.09 }
    ], { sides: 14, steps: 1, color: () => [255, 226, 170] });
}

function kitchen(length: number, height: number) {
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

function chair() {
    block(-0.21, 0.44, -0.2, 0.21, 0.48, 0.21, OAK);
    for (const x of [-0.19, 0.16]) for (const z of [-0.18, 0.18]) block(x, 0, z, x + 0.03, 0.44, z + 0.03, DARK_WOOD);
    // the backrest: a board with a heart cut out (here: two boards and a gap)
    block(-0.2, 0.48, -0.21, -0.04, 0.95, -0.18, OAK);
    block(0.04, 0.48, -0.21, 0.2, 0.95, -0.18, OAK);
    block(-0.04, 0.48, -0.21, 0.04, 0.62, -0.18, OAK);
    block(-0.04, 0.8, -0.21, 0.04, 0.95, -0.18, OAK);
}

function diningTable(w: number, d: number, cloth = false) {
    const hw = w / 2, hd = d / 2;
    block(-hw, 0.72, -hd, hw, 0.77, hd, OAK);
    if (cloth) rect(b, [-hw - 0.03, 0.772, -hd - 0.03], [w + 0.06, 0, 0], [0, 0, d + 0.06], [0, 1, 0],
        (r, c) => ((r + c) % 2 ? CHECK_RED : LINEN), Math.round(d * 8), Math.round(w * 8));
    for (const x of [-hw + 0.06, hw - 0.1]) for (const z of [-hd + 0.06, hd - 0.1]) block(x, 0, z, x + 0.05, 0.72, z + 0.05, DARK_WOOD);
}

function tableWithChairs(w: number, d: number, cloth = false) {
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

function bookshelf(height: number) {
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
function skiRack() {
    block(-0.7, 0, -0.18, 0.7, 0.45, 0.12, OAK);                              // bench
    for (const [x, c] of [[-0.45, [240, 184, 20]], [-0.3, [240, 184, 20]], [0.3, [47, 111, 232]], [0.45, [47, 111, 232]]] as [number, RGB][]) {
        block(x - 0.045, 0.45, -0.17, x + 0.045, 2.0, -0.15, c);              // skis on end against the wall
        block(x - 0.045, 1.95, -0.17, x + 0.045, 2.1, -0.13, c);              // (their tips)
    }
    block(-0.7, 1.55, -0.2, 0.7, 1.6, -0.12, DARK_WOOD);                      // a rail with hooks
    for (const x of [-0.15, 0.15]) block(x - 0.09, 0.45, -0.05, x + 0.09, 0.75, 0.15, [30, 30, 34]);   // boots
}

function painting(w: number, h: number) {
    block(-w / 2 - 0.04, -0.04, 0, w / 2 + 0.04, h + 0.04, 0.03, DARK_WOOD);
    // a little picture of a peak: sky, a white pyramid, dark woods below
    rect(b, [-w / 2, 0, 0.031], [w, 0, 0], [0, h, 0], [0, 0, 1], (r, c) => {
        const y = r / 8, x = Math.abs(c / 10 - 0.55);
        if (y < 0.3) return [40, 60, 40];
        if (y < 0.95 - x * 1.6) return y > 0.75 - x ? [245, 245, 240] : [150, 140, 130];
        return [120 + y * 60, 160 + y * 50, 210];
    }, 8, 10);
}

function cowbell() {
    block(-0.04, 0.3, -0.02, 0.04, 0.55, 0.0, [150, 40, 40]);                 // embroidered strap
    b.addLoft([
        { y: 0, w: 0.11, d: 0.08 }, { y: 0.12, w: 0.1, d: 0.07 }, { y: 0.24, w: 0.07, d: 0.05 }, { y: 0.3, w: 0.04, d: 0.03 }
    ].map(r => ({ ...r, z: 0.06 })), { sides: 14, steps: 2, color: () => [176, 140, 60] });
}

function pendant(y: number) {
    block(-0.006, y + 0.35, -0.006, 0.006, y + 1.2, 0.006, IRON);
    glowB.addLoft([
        { y: y, w: 0.24, d: 0.24 }, { y: y + 0.18, w: 0.16, d: 0.16 }, { y: y + 0.36, w: 0.05, d: 0.05 }
    ], { sides: 18, steps: 2, color: () => [255, 210, 150] });
}

function barCounter(length: number) {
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

function christmasTree(height: number) {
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

function plant(tall: boolean) {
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
function trophyShelf(cups: RGB[]) {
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

function photoFrames(count: number): { x: number; y: number; w: number; h: number }[] {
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

function telescope() {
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
function skiWall(color: RGB) {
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

function lantern() {
    const h = 0.42;
    block(-0.1, 0, -0.1, 0.1, 0.03, 0.1, IRON);
    block(-0.1, h - 0.03, -0.1, 0.1, h, 0.1, IRON);
    for (const x of [-0.1, 0.085]) for (const z of [-0.1, 0.085]) block(x, 0.03, z, x + 0.015, h - 0.03, z + 0.015, IRON);
    b.addLoft([{ y: h, w: 0.1, d: 0.1 }, { y: h + 0.08, w: 0.01, d: 0.01 }], { sides: 4, steps: 1, color: () => IRON });
    block(-0.09, 0.03, -0.09, 0.09, h - 0.03, 0.09, [255, 255, 255], glassB);
    block(-0.03, 0.03, -0.03, 0.03, 0.16, 0.03, [240, 232, 210]);             // the candle
    glowB.addEllipsoid([0, 0.2, 0], [0.018, 0.035, 0.018], { sides: 6, stacks: 4, color: [255, 190, 90] });
}

// ---------- the room ----------

interface Room {
    site: HomeSite;
    entity: pc.Entity;
    lights: pc.Entity[];
    fire: pc.Entity | null;
    fireLight: pc.Entity | null;
    ox: number; oz: number;         // the room's origin: the middle of the door wall, inside
    floor: number;
    rx: number; rz: number;         // across
    fx: number; fz: number;         // in from the door
    left: number; right: number; depth: number; height: number;
    solids: Footprint[];
    talls: Footprint[];
    bed: { x: number; z: number } | null;
    wasOnFoot: boolean;
    photos: { material: pc.StandardMaterial; texture: pc.Texture | null; gone: boolean }[];
}

function hexToRgb(hex: string): RGB {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function inside(outline: Point[], x: number, z: number): boolean {
    let inner = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
        const [xi, zi] = outline[i], [xj, zj] = outline[j];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inner = !inner;
    }
    return inner;
}

export class HomeInterior {
    private readonly surfaceHeight: (x: number, z: number) => number;
    private room: Room | null = null;
    private readonly woodMaterial: pc.StandardMaterial;
    private readonly glassMaterial: pc.StandardMaterial;
    private readonly glowMaterial: pc.StandardMaterial;
    private readonly fireMaterial: pc.StandardMaterial;
    private readonly hint: HTMLDivElement;
    private shown = '';
    private keys = { enter: false, e: false, o: false };
    private fading: { t: number; then: () => void; back: boolean } | null = null;
    private time = 0;

    constructor(surfaceHeight: (x: number, z: number) => number) {
        this.surfaceHeight = surfaceHeight;
        const wood = new pc.StandardMaterial();
        wood.diffuseVertexColor = true;
        wood.specular = new pc.Color(0.12, 0.11, 0.1);
        wood.gloss = 0.35;
        wood.cull = pc.CULLFACE_NONE;        // (walls drawn from one side still cast shadows)
        wood.update();
        this.woodMaterial = wood;
        const glass = new pc.StandardMaterial();
        glass.diffuse = new pc.Color(0.05, 0.06, 0.07);
        glass.diffuseVertexColor = false;
        glass.specular = new pc.Color(0.9, 0.9, 0.9);
        glass.gloss = 0.92;
        glass.blendType = pc.BLEND_NORMAL;
        glass.opacity = 0.18;
        glass.depthWrite = false;
        glass.cull = pc.CULLFACE_NONE;
        glass.update();
        this.glassMaterial = glass;
        const glow = new pc.StandardMaterial();
        glow.diffuseVertexColor = true;
        glow.emissive = new pc.Color(1, 0.8, 0.55);
        glow.emissiveIntensity = 1.6;
        glow.cull = pc.CULLFACE_NONE;
        glow.update();
        this.glowMaterial = glow;
        const fire = new pc.StandardMaterial();
        fire.diffuse = new pc.Color(0, 0, 0);
        fire.emissive = new pc.Color(1, 0.5, 0.12);
        fire.emissiveIntensity = 3;
        fire.blendType = pc.BLEND_ADDITIVE;
        fire.depthWrite = false;
        fire.cull = pc.CULLFACE_NONE;
        fire.useLighting = false;
        fire.update();
        this.fireMaterial = fire;

        onHomeChanged(id => this.refresh(id));
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint property-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.repeat || isMenuOpen() || !this.room) return;
            const k = event.key.toLowerCase();
            if (k === 'enter') this.keys.enter = true;
            else if (k === 'e') this.keys.e = true;
            else if (k === 'o') this.keys.o = true;
        });
    }

    get inside(): boolean {
        return !!this.room;
    }

    // Walk in (a short fade to black and back)
    enter(site: HomeSite) {
        if (this.room || this.fading) return;
        this.fade(() => this.build(site));
    }

    private fade(then: () => void) {
        this.fading = { t: 0, then, back: false };
    }

    // ---------- building the room inside the real walls ----------
    private build(site: HomeSite, keep: { x: number; z: number; heading: number; wasOnFoot: boolean } | null = null) {
        const fx = -site.nx, fz = -site.nz;           // in from the door
        const rx = fz, rz = -fx;                       // across (to the right, facing in)
        const ox = site.wallX + fx * 0.7, oz = site.wallZ + fz * 0.7;
        const world = (x: number, z: number): Point => [ox + rx * x + fx * z, oz + rz * x + fz * z];
        const fits = (left: number, right: number, depth: number) => {
            const m = 0.35;
            const edge = (ax: number, az: number, bx: number, bz: number) => {
                const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
                for (let i = 0; i <= n; i++) {
                    const [x, z] = world(ax + (bx - ax) * i / n, az + (bz - az) * i / n);
                    if (!inside(site.outline, x, z)) return false;
                }
                return true;
            };
            return edge(-left - m, -m * 0.2, right + m, -m * 0.2) && edge(-left - m, depth + m, right + m, depth + m)
                && edge(-left - m, 0, -left - m, depth + m) && edge(right + m, 0, right + m, depth + m);
        };
        // as big as the building allows (within reason)
        let left = 1, right = 1, depth = 2;
        const kind = site.property.kind;
        const big = kind === 'MOUNTAIN RESTAURANT' || kind === 'PENTHOUSE' || kind === 'CHALET WITH MATTERHORN VIEW';
        const most = big ? 8 : 5.5, deepest = big ? 13 : 9;
        for (let grown = true; grown;) {
            grown = false;
            if (depth < deepest && fits(left, right, depth + 0.25)) { depth += 0.25; grown = true; }
            if (left < most && fits(left + 0.25, right, depth)) { left += 0.25; grown = true; }
            if (right < most && fits(left, right + 0.25, depth)) { right += 0.25; grown = true; }
        }
        // (a tiny or awkward building: a small room anyway)
        left = Math.max(left, 1.7); right = Math.max(right, 1.7); depth = Math.max(depth, 3.6);

        // the floor: above the ground everywhere in the room (on a slope
        // the uphill side decides); a flat high up for the top floors
        let floor = -Infinity;
        for (let x = -left; x <= right; x += 1) for (let z = 0; z <= depth; z += 1) {
            const [wx, wz] = world(x, z);
            floor = Math.max(floor, this.surfaceHeight(wx, wz));
        }
        floor += 0.06;
        if (kind === 'PENTHOUSE') floor += Math.max(2, (site.levels || 5) - 1) * 3.1;
        else if (kind === 'APARTMENT ON BAHNHOFSTRASSE') floor += 3.2;
        const height = kind === 'PENTHOUSE' || kind === 'MOUNTAIN RESTAURANT' ? 3.0 : kind === 'CHALET WITH MATTERHORN VIEW' ? 2.8 : 2.5;

        seed = Math.abs(Math.round(site.wallX * 13 + site.wallZ * 7)) % 100000 + 7;
        // the look you chose (homeStyle.ts)
        const look = homeLook(site.property.id);
        WALL = styleChoice(look, 'walls').color;
        FLOOR = styleChoice(look, 'floor').color;
        SOFA = styleChoice(look, 'fabric').color;
        RUG = styleChoice(look, 'rug').color;
        const duvet = styleChoice(look, 'duvet');
        DUVET_A = duvet.color; DUVET_B = duvet.second ?? duvet.color;
        b = new MeshBuilder(); glassB = new MeshBuilder(); glowB = new MeshBuilder();
        turn = new pc.Mat4();
        solids = [];
        talls = [];
        const W = left + right;
        const restaurant = kind === 'MOUNTAIN RESTAURANT';
        const panorama = kind === 'PENTHOUSE' || kind === 'CHALET WITH MATTERHORN VIEW';

        // ---- furniture ----
        // (where it stands against a wall, the windows leave it room)
        const reserved: Record<'back' | 'left' | 'right' | 'front', [number, number][]> = { back: [], left: [], right: [], front: [[-0.8, 0.8]] };
        let bedSpot: { x: number; z: number } | null = null;
        let fireAt: { x: number; z: number; stove: boolean } | null = null;
        const lightsAt: { x: number; z: number; y: number }[] = [];
        if (restaurant) {
            const barLength = Math.min(5, depth - 3);
            if (barLength > 2) {
                place(right - 0.6, 1.8 + barLength / 2, -90, barLength + 0.4, 1.6, () => barCounter(barLength));
                reserved.right.push([1.4, 2.2 + barLength]);
            }
            for (let z = 2.4; z < depth - 0.9; z += 2.3) {
                for (let x = -left + 1.2; x < right - (barLength > 2 ? 2.4 : 1); x += 2.2) {
                    if (Math.abs(x) < 1 && z < 3) continue;
                    place(x, z, 0, 0.9, 1.6, () => tableWithChairs(0.8, 0.8, true));
                    lightsAt.push({ x, z, y: height - 0.9 });
                }
            }
            place(-left + 0.06, depth / 2, 90, 0.1, 0.1, () => { b.transform!.mul(new pc.Mat4().setTranslate(0, 1.4, 0)); painting(0.9, 0.6); }, false);
        } else {
            const roomy = W >= 4.6 && depth >= 4.6;
            // the fire against the back wall, the sofa and rug before it
            const fireX = roomy ? Math.min(right - 1.1, Math.max(-left + 1.2, right - W * 0.32)) : right - 0.6;
            if (roomy) {
                place(fireX, depth - 0.33, 180, 2.0, 1.0, () => fireplace(height));
                reserved.back.push([fireX - 1.1, fireX + 1.1]);
                fireAt = { x: fireX, z: depth - 0.55, stove: false };
                if (depth >= 5.4) {
                    place(fireX, depth - 2.15, 0, 1.2, 0.7, () => coffeeTable());
                    place(fireX, depth - 2.1, 0, 2.6, 1.9, () => rug(2.6, 1.9), false);
                    place(fireX, depth - 3.35, 0, Math.min(2.2, W * 0.45) + 0.1, 0.95, () => sofa(Math.min(2.2, W * 0.45)));
                    lightsAt.push({ x: fireX, z: depth - 2.2, y: height - 0.75 });
                }
            } else {
                place(fireX, depth - 0.5, 180, 0.8, 0.8, () => woodStove());
                reserved.back.push([fireX - 0.6, fireX + 0.6]);
                fireAt = { x: fireX, z: depth - 0.45, stove: true };
            }
            // the bed: back corner, head against the back wall
            const bedWidth = W >= 4.2 ? 1.6 : 1.2;
            if (fireX - 1.1 > -left + bedWidth + 0.35 || !roomy) {
                const bx = -left + bedWidth / 2 + 0.12;
                place(bx, depth - 1.17, 180, bedWidth + 0.1, 2.2, () => bed(bedWidth));
                place(bx + bedWidth / 2 + 0.3, depth - 0.25, 180, 0.45, 0.4, () => nightstand());
                reserved.back.push([-left, bx + bedWidth / 2 + 0.55]);
                bedSpot = { x: bx, z: depth - 1.2 };
            }
            // the kitchen along the right wall, near the door
            const kitchenLength = Math.min(3.2, depth - (roomy ? 4.6 : 2.6));
            if (kitchenLength >= 1.6) {
                place(right - 0.31, 1.0 + kitchenLength / 2, -90, kitchenLength, 0.64, () => kitchen(kitchenLength, height));
                reserved.right.push([0.9, 1.1 + kitchenLength]);
            }
            // the dining table in the middle on the left
            const tableZ = Math.min(depth * 0.42, depth - 3.4);
            if (W >= 4 && tableZ > 1.6) {
                const tx = -left + Math.max(1.1, W * 0.28);
                place(tx, tableZ, 90, 1.5, 1.9, () => tableWithChairs(1.4, 0.85));
                lightsAt.push({ x: tx, z: tableZ, y: height - 0.85 });
            } else if (tableZ > 1.4) {
                place(-left + 0.6, tableZ, 90, 0.8, 1.4, () => tableWithChairs(0.75, 0.7));
            }
            // a bookshelf on the left wall near the door
            if (depth > 4) {
                place(-left + 0.17, 1.4, 90, 1.0, 0.34, () => bookshelf(height));
                reserved.left.push([0.8, 2.0]);
            }
            // skis by the door
            const rackX = left >= 2.3 ? -1.6 : right >= 2.3 ? 1.6 : 0;
            if (rackX) {
                place(rackX, 0.2, 0, 1.45, 0.4, () => skiRack());
                reserved.front.push([rackX - 0.8, rackX + 0.8]);
            }
            // things on the walls
            place(right - 0.02, depth * 0.55 + (kitchenLength >= 1.6 ? 0.8 : 0), -90, 0.1, 0.1, () => { b.transform!.mul(new pc.Mat4().setTranslate(0, 1.35, 0)); painting(0.7, 0.5); }, false);
            if (left > 1.2) place(-left + 0.02, depth - 2.6, 90, 0.1, 0.1, () => { b.transform!.mul(new pc.Mat4().setTranslate(0, 1.45, 0)); cowbell(); }, false);
        }
        // ---- your decorations (homeStyle.ts) ----
        // On the floor: the first free spot along the walls (corners first),
        // clear of the furniture and the way in
        const clear = (x0: number, z0: number, x1: number, z1: number) =>
            x0 > -left + 0.04 && x1 < right - 0.04 && z0 > 0.04 && z1 < depth - 0.04 &&
            !(x1 > -1.0 && x0 < 1.0 && z0 < 1.5) &&
            !solids.some(f => x1 > f.x0 - 0.12 && x0 < f.x1 + 0.12 && z1 > f.z0 - 0.12 && z0 < f.z1 + 0.12);
        const onFloor = (w: number, d: number, build: () => void) => {
            const spots: { x: number; z: number; deg: number; corner: number }[] = [];
            const corner = (x: number, z: number) => Math.min(Math.hypot(x + left, z), Math.hypot(x - right, z), Math.hypot(x + left, z - depth), Math.hypot(x - right, z - depth));
            for (let t = 0; t <= 1.001; t += 0.05) {
                const x = -left + w / 2 + 0.08 + (W - w - 0.16) * t, z = d / 2 + 0.08 + (depth - d - 0.16) * t;
                spots.push({ x, z: depth - d / 2 - 0.08, deg: 180, corner: corner(x, depth) });
                spots.push({ x, z: d / 2 + 0.08, deg: 0, corner: corner(x, 0) });
                spots.push({ x: -left + d / 2 + 0.08, z, deg: 90, corner: corner(-left, z) });
                spots.push({ x: right - d / 2 - 0.08, z, deg: -90, corner: corner(right, z) });
            }
            spots.sort((p, q) => p.corner - q.corner);
            for (const sp of spots) {
                const across = Math.abs(sp.deg) === 90;
                const hw = (across ? d : w) / 2, hd = (across ? w : d) / 2;
                if (!clear(sp.x - hw, sp.z - hd, sp.x + hw, sp.z + hd)) continue;
                place(sp.x, sp.z, sp.deg, w, d, build);
                return true;
            }
            return false;
        };
        // On a wall: a stretch of the left, right or back wall that nothing
        // else uses (the windows then keep out of its way)
        const onWall = (w: number, build: () => void): boolean => {
            const sides: { name: 'left' | 'right' | 'back'; length: number }[] = [{ name: 'back', length: W }, { name: 'left', length: depth }, { name: 'right', length: depth }];
            for (const side of sides) {
                for (let t = 0.5, k = 0; k < 12; k++, t += (k % 2 ? 1 : -1) * k * 0.04) {
                    // (from the middle outwards)
                    const c = side.name === 'back' ? -left + W * t : depth * t;
                    const a0 = c - w / 2 - 0.15, a1 = c + w / 2 + 0.15;
                    const low = side.name === 'back' ? -left : 1.2, high = side.name === 'back' ? right : depth;
                    if (a0 < low + 0.1 || a1 > high - 0.1) continue;
                    if (reserved[side.name].some(([r0, r1]) => a1 > r0 && a0 < r1)) continue;
                    reserved[side.name].push([a0, a1]);
                    if (side.name === 'back') place(c, depth - 0.02, 180, w, 0.1, build, false);
                    else if (side.name === 'left') place(-left + 0.02, c, 90, w, 0.1, build, false);
                    else place(right - 0.02, c, -90, w, 0.1, build, false);
                    return true;
                }
            }
            return false;
        };
        const framed: { m: pc.Mat4; x: number; y: number; w: number; h: number; picture: string }[] = [];
        if (shows(look, 'trophies')) {
            const cups: RGB[] = [];
            for (const want of [1, 2, 3]) for (const r of Object.values(career.races)) if (r.place === want) cups.push(want === 1 ? GOLD : want === 2 ? SILVER : BRONZE);
            onWall(1.3, () => trophyShelf(cups));
        }
        if (shows(look, 'photos')) {
            const pictures = photoThumbs().slice(0, 6);
            const width = pictures.length >= 3 ? 1.7 : pictures.length * 0.54 + 0.2;
            if (pictures.length) onWall(width, () => {
                // (where the frames are, in the room: for the pictures, added after)
                const m = b.transform!.clone();
                for (const [i, f] of photoFrames(pictures.length).entries()) framed.push({ m, x: f.x, y: f.y, w: f.w, h: f.h, picture: pictures[i].picture });
            });
        }
        if (shows(look, 'skis')) onWall(0.95, () => skiWall(hexToRgb(settings.outfit.skis)));
        if (shows(look, 'tree')) onFloor(1.1, 1.1, () => christmasTree(height));
        if (shows(look, 'telescope')) onFloor(0.7, 0.8, () => telescope());
        if (shows(look, 'plants')) { onFloor(0.4, 0.4, () => plant(true)); onFloor(0.35, 0.35, () => plant(false)); }
        if (shows(look, 'lanterns')) { onFloor(0.25, 0.25, () => lantern()); onFloor(0.25, 0.25, () => lantern()); }

        if (lightsAt.length === 0) lightsAt.push({ x: (right - left) / 2, z: depth / 2, y: height - 0.7 });
        for (const l of lightsAt.slice(0, restaurant ? 8 : 4)) place(l.x, l.z, 0, 0.1, 0.1, () => pendant(l.y), false);

        // ---- floor, ceiling, beams, walls ----
        for (let x = -left, i = 0; x < right - 0.01; x += 0.19, i++) {
            const x1 = Math.min(right, x + 0.19);
            for (let z = -(random() * 1.5); z < depth;) {
                const length = 1.4 + random() * 1.2;
                const z0 = Math.max(0, z), z1 = Math.min(depth, z + length);
                z += length;
                if (z1 - z0 < 0.05) continue;
                rect(b, [x, 0, z0], [x1 - x - 0.004, 0, 0], [0, 0, z1 - z0 - 0.004], [0, 1, 0], vary(FLOOR, 0.06));
            }
        }
        rect(b, [-left, -0.002, 0], [W, 0, 0], [0, 0, depth], [0, 1, 0], shade(FLOOR, 0.55));   // (the gaps between boards)
        for (let z = 0, i = 0; z < depth - 0.01; z += 0.16, i++) {
            rect(b, [-left, height, z], [W, 0, 0], [0, 0, Math.min(0.155, depth - z)], [0, -1, 0], vary(WALL, 0.07));
        }
        for (let z = 1.2; z < depth - 0.4; z += 1.7) block(-left, height - 0.2, z - 0.08, right, height, z + 0.08, BEAM);

        // walls: vertical pine boards, windows (picture windows in the
        // big ones), the door in the front wall
        const windowLow = panorama ? 0.35 : 0.85, windowHigh = panorama ? height - 0.3 : Math.min(2.05, height - 0.35);
        const walls: { name: 'front' | 'back' | 'left' | 'right'; ax: number; az: number; tx: number; tz: number; length: number }[] = [
            { name: 'front', ax: -left, az: 0, tx: 1, tz: 0, length: W },
            { name: 'back', ax: right, az: depth, tx: -1, tz: 0, length: W },
            { name: 'left', ax: -left, az: depth, tx: 0, tz: -1, length: depth },
            { name: 'right', ax: right, az: 0, tx: 0, tz: 1, length: depth }
        ];
        for (const wall of walls) {
            // where along the wall (in room x or z) a window may go
            const pos = (s: number) => wall.tx !== 0 ? wall.ax + wall.tx * s : wall.az + wall.tz * s;
            const blocked = (s0: number, s1: number) => reserved[wall.name].some(([a, c]) => {
                const p0 = Math.min(pos(s0), pos(s1)), p1 = Math.max(pos(s0), pos(s1));
                return p1 > a && p0 < c;
            });
            const openings: [number, number, number, number][] = [];
            const width = panorama && wall.name !== 'front' ? 1.6 : 1.1;
            const count = Math.floor((wall.length - 0.6) / (width + 1.2));
            for (let i = 0; i < count; i++) {
                const s = (wall.length / count) * (i + 0.5);
                if (blocked(s - width / 2, s + width / 2)) continue;
                openings.push([s - width / 2, s + width / 2, windowLow, windowHigh]);
            }
            let doorS = -1;
            if (wall.name === 'front') {
                doorS = left;
                openings.push([doorS - 0.5, doorS + 0.5, 0, 2.08]);
            }
            const nx = -wall.tz, nz = wall.tx;       // into the room
            const at = (s: number, y: number, out = 0): Vec3Tuple => [wall.ax + wall.tx * s + nx * out, y, wall.az + wall.tz * s + nz * out];
            const edges = new Set<number>([0, wall.length]);
            for (let s = 0.15; s < wall.length; s += 0.15) edges.add(Math.round(s * 1000) / 1000);
            for (const o of openings) { edges.add(o[0]); edges.add(o[1]); }
            const list = [...edges].filter(s => s >= 0 && s <= wall.length).sort((p, q) => p - q);
            for (let i = 0; i < list.length - 1; i++) {
                const s0 = list[i], s1 = list[i + 1];
                if (s1 - s0 < 0.005) continue;
                const mid = (s0 + s1) / 2;
                let gaps = openings.filter(o => mid > o[0] && mid < o[1]).map(o => [o[2], o[3]]);
                const spans: [number, number][] = [];
                let y = 0;
                gaps = gaps.sort((p, q) => p[0] - q[0]);
                for (const [g0, g1] of gaps) { if (g0 > y) spans.push([y, g0]); y = Math.max(y, g1); }
                if (y < height) spans.push([y, height]);
                const tone = vary(WALL, 0.07);
                for (const [y0, y1] of spans) {
                    rect(b, at(s0, y0), [wall.tx * (s1 - s0), 0, wall.tz * (s1 - s0)], [0, y1 - y0, 0], [nx, 0, nz],
                        (_r, c) => (c === 0 ? shade(tone, 0.8) : tone));
                }
            }
            // skirting along the bottom
            const skirt = (a: number, c: number) => {
                if (c - a < 0.05) return;
                const p = at(a, 0), q = at(c, 0.1, 0.025);
                block(Math.min(p[0], q[0]), 0, Math.min(p[2], q[2]), Math.max(p[0], q[0]), 0.1, Math.max(p[2], q[2]), BEAM);
            };
            if (doorS >= 0) { skirt(0, doorS - 0.55); skirt(doorS + 0.55, wall.length); } else skirt(0, wall.length);
            // frames, sills, mullions and glass
            for (const [s0, s1, y0, y1] of openings) {
                const isDoor = y0 === 0;
                const frame = (a: number, c: number, ya: number, yc: number, depthIn: number) => {
                    const p = at(a, ya, -0.06), q = at(c, yc, depthIn);
                    block(Math.min(p[0], q[0]), ya, Math.min(p[2], q[2]), Math.max(p[0], q[0]), yc, Math.max(p[2], q[2]), isDoor ? DARK_WOOD : [236, 232, 224]);
                };
                frame(s0 - 0.07, s0, y0, y1 + 0.07, 0.05);
                frame(s1, s1 + 0.07, y0, y1 + 0.07, 0.05);
                frame(s0 - 0.07, s1 + 0.07, y1, y1 + 0.07, 0.05);
                if (isDoor) {
                    // the door itself: larch boards, a cross brace, a black iron handle
                    const p = at(s0, 0, -0.04), q = at(s1, y1, -0.0);
                    block(Math.min(p[0], q[0]), 0, Math.min(p[2], q[2]), Math.max(p[0], q[0]), y1, Math.max(p[2], q[2]), [120, 78, 44]);
                    for (let k = 1; k < 6; k++) {
                        const a = at(s0 + (s1 - s0) * k / 6 - 0.004, 0.02, 0.001), c = at(s0 + (s1 - s0) * k / 6 + 0.004, y1 - 0.02, 0.004);
                        block(Math.min(a[0], c[0]), 0.02, Math.min(a[2], c[2]), Math.max(a[0], c[0]), y1 - 0.02, Math.max(a[2], c[2]), [84, 52, 28]);
                    }
                    for (const yy of [0.35, 1.7]) {
                        const a = at(s0 + 0.04, yy, 0.0), c = at(s1 - 0.04, yy + 0.12, 0.025);
                        block(Math.min(a[0], c[0]), yy, Math.min(a[2], c[2]), Math.max(a[0], c[0]), yy + 0.12, Math.max(a[2], c[2]), [110, 70, 38]);
                    }
                    const h0 = at(s1 - 0.12, 1.0, 0.0), h1 = at(s1 - 0.08, 1.06, 0.07);
                    block(Math.min(h0[0], h1[0]), 1.0, Math.min(h0[2], h1[2]), Math.max(h0[0], h1[0]), 1.06, Math.max(h0[2], h1[2]), IRON);
                    continue;
                }
                frame(s0 - 0.1, s1 + 0.1, y0 - 0.05, y0, 0.2);                      // the sill
                frame((s0 + s1) / 2 - 0.025, (s0 + s1) / 2 + 0.025, y0, y1, 0.04);   // mullion
                if (!panorama) frame(s0, s1, (y0 + y1) / 2 + 0.2, (y0 + y1) / 2 + 0.24, 0.04);
                const g = at(s0, y0, -0.03);
                rect(glassB, g, [wall.tx * (s1 - s0), 0, wall.tz * (s1 - s0)], [0, y1 - y0, 0], [nx, 0, nz], [255, 255, 255]);
            }
        }

        // ---- into the world ----
        const entity = new pc.Entity('Home Interior');
        const add = (m: MeshBuilder, material: pc.Material, shadows: boolean) => {
            if (m.vertexCount === 0) return;
            const child = new pc.Entity();
            child.addComponent('render', { meshInstances: [new pc.MeshInstance(m.toMesh(app.graphicsDevice), material)], castShadows: shadows, receiveShadows: true });
            entity.addChild(child);
        };
        add(b, this.woodMaterial, true);
        add(glassB, this.glassMaterial, false);
        add(glowB, this.glowMaterial, false);
        entity.setPosition(ox, floor, oz);
        entity.setEulerAngles(0, Math.atan2(fx, fz) * 180 / Math.PI, 0);
        app.root.addChild(entity);

        // your photos in their frames (each its own picture, loaded from the photo book):
        // a flat card in front of the frame's mount, the picture put on once it's loaded
        const photos: { material: pc.StandardMaterial; texture: pc.Texture | null; gone: boolean }[] = [];
        for (const f of framed) {
            const card = new MeshBuilder();
            // (clearly in front of the mount: a millimetre apart, the two flicker at a distance)
            const corner = (r: number, c: number): Vec3Tuple => {
                const p = f.m.transformPoint(new pc.Vec3(f.x - f.w / 2 + c * f.w, f.y - f.h / 2 + r * f.h, 0.045));
                return [p.x, p.y, p.z];
            };
            const n = f.m.transformVector(new pc.Vec3(0, 0, 1));
            // (a picture's first row is its top)
            card.addSurface(1, 1, corner, { uv: (r, c) => [c, 1 - r], facing: [n.x, n.y, n.z] });
            const material = new pc.StandardMaterial();
            material.diffuse = new pc.Color(0.88, 0.87, 0.84);
            material.gloss = 0.5;
            material.update();
            const child = new pc.Entity('Home photo');
            child.addComponent('render', { meshInstances: [new pc.MeshInstance(card.toMesh(app.graphicsDevice), material)], castShadows: false });
            entity.addChild(child);
            const entry: { material: pc.StandardMaterial; texture: pc.Texture | null; gone: boolean } = { material, texture: null, gone: false };
            const image = new Image();
            image.onload = () => {
                if (entry.gone) return;
                const texture = new pc.Texture(app.graphicsDevice, { width: image.width, height: image.height, format: pc.PIXELFORMAT_RGBA8, mipmaps: true, name: 'Home photo' });
                texture.setSource(image);
                entry.texture = texture;
                material.diffuseMap = texture;
                material.diffuse = new pc.Color(1, 1, 1);
                material.update();
            };
            image.src = f.picture;
            photos.push(entry);
        }

        // warm lamps (and the fire)
        const lights: pc.Entity[] = [];
        const toWorld = (x: number, z: number) => ({ x: ox + rx * x + fx * z, z: oz + rz * x + fz * z });
        for (const l of lightsAt.slice(0, 3)) {
            const light = new pc.Entity('Home Lamp');
            light.addComponent('light', { type: 'omni', color: new pc.Color(1, 0.8, 0.58), intensity: 1.1, range: Math.max(W, depth) * 0.9, castShadows: false });
            const p = toWorld(l.x, l.z);
            light.setPosition(p.x, floor + l.y - 0.15, p.z);
            app.root.addChild(light);
            lights.push(light);
        }
        let fireEntity: pc.Entity | null = null, fireLight: pc.Entity | null = null;
        if (fireAt) {
            const flames = new MeshBuilder();
            for (let k = 0; k < (fireAt.stove ? 3 : 7); k++) {
                const x = (random() - 0.5) * (fireAt.stove ? 0.2 : 0.5), z = (random() - 0.5) * 0.15;
                const h = 0.2 + random() * 0.3;
                flames.addLoft([{ x, y: 0, z, w: 0.07, d: 0.05 }, { x, y: h * 0.4, z, w: 0.05, d: 0.04 }, { x: x + 0.02, y: h, z, w: 0.004, d: 0.004 }],
                    { sides: 8, steps: 2, color: () => [255, 255, 255] });
            }
            fireEntity = new pc.Entity('Home Fire');
            fireEntity.addComponent('render', { meshInstances: [new pc.MeshInstance(flames.toMesh(app.graphicsDevice), this.fireMaterial)], castShadows: false });
            const p = toWorld(fireAt.x, fireAt.z + (fireAt.stove ? 0.05 : -0.1));
            fireEntity.setPosition(p.x, floor + (fireAt.stove ? 0.32 : 0.12), p.z);
            if (fireAt.stove) fireEntity.setLocalScale(0.6, 0.6, 0.6);
            app.root.addChild(fireEntity);
            fireLight = new pc.Entity('Fire Glow');
            fireLight.addComponent('light', { type: 'omni', color: new pc.Color(1, 0.5, 0.18), intensity: 1.5, range: 5, castShadows: false });
            const q = toWorld(fireAt.x, fireAt.z - 0.6);
            fireLight.setPosition(q.x, floor + 0.5, q.z);
            app.root.addChild(fireLight);
        }

        const solidsHere = solids;
        this.room = {
            site, entity, lights, fire: fireEntity, fireLight,
            ox, oz, floor, rx, rz, fx, fz, left, right, depth, height,
            solids: solidsHere, talls, bed: bedSpot, wasOnFoot: keep ? keep.wasOnFoot : player.onFoot, photos
        };

        // your building's own walls out of the way (see HOME_CUT_CHUNK):
        // a box round its whole outline, from the floor to the ceiling
        {
            let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
            for (const [px, pz] of site.outline) {
                const dx = px - ox, dz = pz - oz;
                const lx = dx * rx + dz * rz, lz = dx * fx + dz * fz;
                x0 = Math.min(x0, lx); x1 = Math.max(x1, lx); z0 = Math.min(z0, lz); z1 = Math.max(z1, lz);
            }
            const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
            const c = toWorld(cx, cz);
            setHomeCut([c.x, c.z, rx, rz], [(x1 - x0) / 2 + 0.4, (z1 - z0) / 2 + 0.4, floor - 0.15, floor + height + 0.35]);
        }

        if (keep) {
            // (built again round you: you stay where you were)
            Object.assign(player, { x: keep.x, z: keep.z, y: floor, heading: keep.heading, speed: 0, walkSpeed: 0 });
            return;
        }
        // you: just inside the door, facing in, on foot, skis put away
        const start = toWorld(0, 0.9);
        Object.assign(player, {
            x: start.x, z: start.z, y: floor, speed: 0, walkSpeed: 0, airborne: false, verticalVelocity: 0,
            heading: Math.atan2(fx, fz) * 180 / Math.PI, onFoot: true, skinning: false, landedRotation: 0, carvingLean: 0
        });
        stowSkis(true);
        setIndoorWalk((dt, input) => this.walk(dt, input));
        setIndoorView((position, target) => this.view(position, target));
        snapCamera();
        showTrick(site.property.name.toUpperCase(), 2);
    }

    // ---------- moving about ----------
    private local(x: number, z: number): { x: number; z: number } {
        const r = this.room!;
        const dx = x - r.ox, dz = z - r.oz;
        return { x: dx * r.rx + dz * r.rz, z: dx * r.fx + dz * r.fz };
    }

    private world(x: number, z: number): { x: number; z: number } {
        const r = this.room!;
        return { x: r.ox + r.rx * x + r.fx * z, z: r.oz + r.rz * x + r.fz * z };
    }

    private walk(dt: number, input: PlayerInput) {
        const r = this.room;
        if (!r) return;
        const turning = (input.left ? 1 : 0) - (input.right ? 1 : 0);
        player.heading += turning * TURN * dt;
        player.heading = ((player.heading % 360) + 540) % 360 - 180;
        const forward = (input.accelerate ? 1 : 0) - (input.brake ? 0.6 : 0);
        player.walkSpeed += (forward * WALK - player.walkSpeed) * Math.min(1, dt * 7);
        const h = player.heading * Math.PI / 180;
        const here = this.local(player.x + Math.sin(h) * player.walkSpeed * dt, player.z + Math.cos(h) * player.walkSpeed * dt);
        // the walls
        here.x = Math.max(-r.left + BODY, Math.min(r.right - BODY, here.x));
        here.z = Math.max(BODY, Math.min(r.depth - BODY, here.z));
        // the furniture: step back out of it
        for (const s of r.solids) {
            if (here.x > s.x0 - BODY && here.x < s.x1 + BODY && here.z > s.z0 - BODY && here.z < s.z1 + BODY) {
                const out = [here.x - (s.x0 - BODY), (s.x1 + BODY) - here.x, here.z - (s.z0 - BODY), (s.z1 + BODY) - here.z];
                const least = out.indexOf(Math.min(...out));
                if (least === 0) here.x = s.x0 - BODY;
                else if (least === 1) here.x = s.x1 + BODY;
                else if (least === 2) here.z = s.z0 - BODY;
                else here.z = s.z1 + BODY;
            }
        }
        const p = this.world(here.x, here.z);
        player.x = p.x; player.z = p.z; player.y = r.floor;
        player.groundVerticalSpeed = 0;
        player.speed = Math.abs(player.walkSpeed);
        player.walkCycle += player.walkSpeed * dt / 1.35;
    }

    // The camera: close behind you, clear of the walls and the tall
    // furniture. No room behind you (your back to a wall): it comes in
    // until it looks out of your own eyes (camera.ts hides your body then)
    private view(position: pc.Vec3, target: pc.Vec3): boolean {
        const r = this.room;
        if (!r) return false;
        const h = player.heading * Math.PI / 180;
        const sin = Math.sin(h), cos = Math.cos(h);
        const free = (p: { x: number; z: number }) =>
            p.x > -r.left + CAMERA_GAP && p.x < r.right - CAMERA_GAP && p.z > CAMERA_GAP && p.z < r.depth - CAMERA_GAP
            && !r.talls.some(s => p.x > s.x0 - CAMERA_GAP && p.x < s.x1 + CAMERA_GAP && p.z > s.z0 - CAMERA_GAP && p.z < s.z1 + CAMERA_GAP);
        let back = 0;
        while (back < CAMERA_BACK && free(this.local(player.x - sin * (back + 0.05), player.z - cos * (back + 0.05)))) back += 0.05;
        const behind = Math.max(0, Math.min(1, (back - 0.5) / 0.6));        // 0: your own eyes, 1: behind you
        const from = back * behind - 0.1 * (1 - behind), to = 1.6 + 1.4 * (1 - behind);
        position.set(player.x - sin * from, r.floor + Math.min(1.68 + 0.17 * behind, r.height - 0.35), player.z - cos * from);
        target.set(player.x + sin * to, r.floor + 1.2 + 0.2 * (1 - behind), player.z + cos * to);
        return true;
    }

    // ---------- each frame ----------
    update(dt: number) {
        this.time += dt;
        if (this.fading) {
            const f = this.fading;
            f.t += dt;
            if (!f.back) {
                setFade(f.t / FADE);
                if (f.t >= FADE) { f.then(); f.back = true; f.t = 0; }
            } else {
                setFade(1 - f.t / FADE);
                if (f.t >= FADE) { setFade(0); this.fading = null; }
            }
        }
        const r = this.room;
        const keys = this.keys;
        this.keys = { enter: false, e: false, o: false };
        if (!r) { this.showHint(''); return; }

        // taken somewhere else (a restart, a taxi, the map): tidy up
        const me = this.local(player.x, player.z);
        if (me.x < -r.left - 2 || me.x > r.right + 2 || me.z < -2 || me.z > r.depth + 2) {
            this.close(false);
            return;
        }

        // the fire flickers
        if (r.fire && r.fireLight) {
            const t = this.time;
            const flicker = 0.85 + 0.15 * Math.sin(t * 13) * Math.sin(t * 7.3 + 1) + 0.08 * Math.random();
            r.fire.setLocalScale(1, flicker, 1);
            r.fireLight.light!.intensity = 1.4 * flicker;
        }
        if (this.fading) return;

        const atDoor = me.z < 1.6 && Math.abs(me.x) < 1.1;
        const atBed = r.bed && Math.hypot(me.x - r.bed.x, me.z - r.bed.z) < 1.9;
        this.showHint(atDoor ? 'ENTER: GO OUTSIDE' : atBed ? 'E: SLEEP UNTIL MORNING' : `${r.site.property.name.toUpperCase()} · O: ITS PAGE`);

        if (keys.enter && atDoor) this.fade(() => this.close(true));
        else if (keys.e && atBed) this.fade(() => {
            const now = clockMinutes();
            setClock(8 * 60);
            showTrick(now > 20 * 60 || now < 6 * 60 ? 'GOOD NIGHT ... GOOD MORNING! 8:00' : 'A LONG NAP ... GOOD MORNING! 8:00', 3);
        });
        else if (keys.o) openProperty(r.site.property.id);
    }

    private showHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }

    private teardown(r: Room) {
        r.entity.destroy();
        for (const l of r.lights) l.destroy();
        r.fire?.destroy();
        r.fireLight?.destroy();
        for (const p of r.photos) { p.gone = true; p.material.destroy(); p.texture?.destroy(); }
        this.room = null;
    }

    // Its look changed (homeStyle.ts): built again round you
    private refresh(propertyId: string) {
        const r = this.room;
        if (!r || r.site.property.id !== propertyId) return;
        const keep = { x: player.x, z: player.z, heading: player.heading, wasOnFoot: r.wasOnFoot };
        this.teardown(r);
        this.build(r.site, keep);
    }

    // Out of the door (or just tidying up after being taken elsewhere)
    private close(outside: boolean) {
        const r = this.room;
        if (!r) return;
        this.teardown(r);
        setHomeCut([0, 0, 1, 0], [0, 0, 0, 0]);
        setIndoorWalk(null);
        setIndoorView(null);
        stowSkis(false);
        this.showHint('');
        if (outside) {
            const p = r.site.property;
            Object.assign(player, {
                x: p.x, z: p.z, y: this.surfaceHeight(p.x, p.z), heading: p.heading + 180, speed: 0, walkSpeed: 0, onFoot: r.wasOnFoot
            });
            snapCamera();
        }
    }
}
