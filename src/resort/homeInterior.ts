import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder } from '../meshBuilder';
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
import { homeLook, onHomeChanged, shows } from '../homeStyle';
import { setSnowfallIndoors } from '../effects/snowfall';
import { wallTopOf } from './resortVillage.ts';
import * as parts from './homeParts.ts';
import { block, place, rect, random, shade, vary, BEAM, BRONZE, DARK_WOOD, GOLD, IRON, OAK, SILVER, STEEL, STONE, type Footprint } from './homeParts.ts';
import { hangingLamps, homePlan, innerRectangle, ROOF, type HomePlan, type Level, type Opening, type RoomSpec, type Stair } from './homePlans.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// INSIDE YOUR HOME
//
// Press ENTER at the door of a home you own and you walk in. Each home
// has its own floor plan (homePlans.ts): rooms with walls between them,
// doors that swing open as you walk up to them, stairs you climb to the
// next floor, balconies and terraces you can step out onto. It's built
// where the real building stands, so its windows look out at the real
// village and mountains: the building's own walls aren't drawn while
// you're inside.
//
// Inside: W/S walk (SHIFT: faster), A/D turn, ENTER at the front door
// (or in the lift) to go out, E by a bed to sleep until morning, O for
// the property's page.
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

const WALK = 1.8;                   // m/s
const STRIDE = 3.2;                 // m/s with SHIFT: some of these homes are big
const TURN = 130;                   // degrees a second
const BODY = 0.3;                   // m: your width (to walls and furniture)
const CAMERA_BACK = 2.1;            // m: the camera behind you
const CAMERA_GAP = 0.22;            // m: it keeps this far from walls and tall furniture
const FADE = 0.3;                   // seconds to black and back

type Vec3Tuple = [number, number, number];
type Span = [number, number];

const PLASTER: [number, number, number] = [218, 210, 196];
const TILE: [number, number, number] = [200, 200, 194];
const SAUNA_WOOD: [number, number, number] = [206, 170, 122];
const LARCH_DARK: [number, number, number] = [76, 47, 29];
const FACADE_LARCH: [number, number, number] = [98, 62, 38];
const FRAME_WHITE: [number, number, number] = [236, 232, 224];
const FRAME_DARK: [number, number, number] = [62, 58, 54];
const SNOW: [number, number, number] = [240, 243, 249];
const DECKING: [number, number, number] = [122, 88, 58];

const THICK = 0.09;                 // m: half an inside wall
const OUTER = 0.24;                 // m: how far an outside wall goes out
const RAIL = 0.95;                  // m: a railing's height
const PASSABLE = ['door', 'glassdoor', 'lift', 'gap', 'open'];

// A stretch, less some others
function minus(from: Span, cuts: Span[]): Span[] {
    let left: Span[] = [from];
    for (const [c0, c1] of cuts) {
        left = left.flatMap(([a, z]): Span[] => c1 <= a || c0 >= z ? [[a, z]] : [[a, c0], [c1, z]]);
    }
    return left.filter(([a, z]) => z - a > 0.02);
}

// A rectangle, less some others (as smaller rectangles)
function lessHoles(r: Footprint, holes: Footprint[]): Footprint[] {
    let left = [r];
    for (const h of holes) {
        left = left.flatMap(p => {
            const x0 = Math.max(p.x0, h.x0), x1 = Math.min(p.x1, h.x1), z0 = Math.max(p.z0, h.z0), z1 = Math.min(p.z1, h.z1);
            if (x1 - x0 < 0.01 || z1 - z0 < 0.01) return [p];
            return [
                { x0: p.x0, x1: p.x1, z0: p.z0, z1: z0 }, { x0: p.x0, x1: p.x1, z0: z1, z1: p.z1 },
                { x0: p.x0, x1: x0, z0, z1 }, { x0: x1, x1: p.x1, z0, z1 }
            ].filter(q => q.x1 - q.x0 > 0.01 && q.z1 - q.z0 > 0.01);
        });
    }
    return left;
}

// One of a room's four walls: the way it runs, where, from and to, and
// which way is into the room
interface Side { axis: 'x' | 'z'; at: number; a: number; b: number; n: 1 | -1 }
const sidesOf = (r: Footprint): Side[] => [
    { axis: 'x', at: r.z0, a: r.x0, b: r.x1, n: 1 }, { axis: 'x', at: r.z1, a: r.x0, b: r.x1, n: -1 },
    { axis: 'z', at: r.x0, a: r.z0, b: r.z1, n: 1 }, { axis: 'z', at: r.x1, a: r.z0, b: r.z1, n: -1 }
];
const sameLine = (p: { axis: string; at: number }, q: { axis: string; at: number }) => p.axis === q.axis && Math.abs(p.at - q.at) < 0.02;

// ---------- a stair: how far up it you are, and how far across ----------
const stairRun = (st: Stair) => st.up.endsWith('z') ? st.z1 - st.z0 : st.x1 - st.x0;
const stairWidth = (st: Stair) => st.up.endsWith('z') ? st.x1 - st.x0 : st.z1 - st.z0;
function onStair(st: Stair, x: number, z: number): { s: number; q: number } {
    const cx = (st.x0 + st.x1) / 2, cz = (st.z0 + st.z1) / 2;
    switch (st.up) {
        case '+z': return { s: z - st.z0, q: x - cx };
        case '-z': return { s: st.z1 - z, q: x - cx };
        case '+x': return { s: x - st.x0, q: z - cz };
        default: return { s: st.x1 - x, q: z - cz };
    }
}
function offStair(st: Stair, s: number, q: number): { x: number; z: number } {
    const cx = (st.x0 + st.x1) / 2, cz = (st.z0 + st.z1) / 2;
    switch (st.up) {
        case '+z': return { x: cx + q, z: st.z0 + s };
        case '-z': return { x: cx + q, z: st.z1 - s };
        case '+x': return { x: st.x0 + s, z: cz + q };
        default: return { x: st.x1 - s, z: cz + q };
    }
}
const stairWay = (st: Stair): [number, number] => st.up === '+z' ? [0, 1] : st.up === '-z' ? [0, -1] : st.up === '+x' ? [1, 0] : [-1, 0];

// ---------- the home you're in ----------

interface Leaf { entity: pc.Entity; base: number; sign: number; slide: number; x: number; z: number }
interface HomeDoor { opening: Opening; x: number; z: number; leaves: Leaf[]; open: number; way: number }
interface Lamp { entity: pc.Entity; room: number; bright: number; lit: number; fire: boolean }

interface Home {
    site: HomeSite;
    plan: HomePlan;
    entity: pc.Entity;
    ox: number; oz: number; base: number;       // where the plan's (0, 0) is, and its lowest floor's height
    rx: number; rz: number;                     // across
    fx: number; fz: number;                     // in from the door
    solids: Footprint[][];                      // on each floor: walls and furniture
    talls: Footprint[][];                       // ...and what's in the camera's way
    doors: HomeDoor[];
    lamps: Lamp[];
    fires: { entity: pc.Entity; size: number }[];
    near: Set<number>[];                        // for each room: the rooms whose lamps you see from it
    level: number;                              // the floor you're on
    stair: Stair | null;                        // ...or the stair
    at: number;                                 // the room (its number in the plan)
    lift: { way: 'up' | 'still' | 'down'; t: number };
    wasOnFoot: boolean;
    photos: { material: pc.StandardMaterial; texture: pc.Texture | null; gone: boolean }[];
}

interface Keep { x: number; z: number; heading: number; level: number; stair: Stair | null; wasOnFoot: boolean }

function hexToRgb(hex: string): [number, number, number] {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// The height of a storey's ceiling over a spot (it slopes under a roof)
function ceilingOf(level: Level, x: number, z: number): number {
    const roof = level.roof;
    if (!roof) return level.y + level.height;
    const [p, a, c] = roof.axis === 'x' ? [x, roof.x0, roof.x1] : [z, roof.z0, roof.z1];
    const t = Math.max(0, Math.min(1, Math.min(p - a, c - p) / ((c - a) / 2)));
    return level.y + roof.eave + (roof.ridge - roof.eave) * t;
}

// ---------- building the walls, floors, roofs and stairs ----------

class Shell {
    readonly plan: HomePlan;
    readonly indoor: RoomSpec[];

    constructor(plan: HomePlan) {
        this.plan = plan;
        this.indoor = plan.rooms.filter(r => !r.outdoor);
    }

    ceiling(r: RoomSpec, x: number, z: number): number {
        return ceilingOf(this.plan.levels[r.tall ?? r.level], x, z);
    }

    holes(level: number): Footprint[] {
        return this.plan.stairs.filter(st => st.hole && st.level + 1 === level);
    }

    // The openings in one wall of a room (a room open to the roof: also
    // those of the floors above that look into it)
    openings(r: RoomSpec, side: Side): Opening[] {
        return this.plan.openings.filter(o => sameLine(o, side) && o.level >= r.level && o.level <= (r.tall ?? r.level) && o.to > side.a && o.from < side.b);
    }

    build() {
        for (const r of this.plan.rooms) {
            if (r.pad) continue;
            this.floor(r);
            if (r.outdoor) { this.terraceEdge(r); continue; }
            this.ceilingBoards(r);
            for (const side of sidesOf(r)) this.wall(r, side);
            this.outside(r);
        }
        for (const o of this.plan.openings) this.frame(o);
        for (const st of this.plan.stairs) this.stair(st);
        this.roofs();
        if (this.plan.annex) this.annex(this.plan.annex);
        if (this.plan.frontDoor) this.frontDoor(this.plan.frontDoor);
    }

    // ---- floors ----
    private floor(r: RoomSpec) {
        const y = this.plan.levels[r.level].y;
        const b = parts.b;
        for (const p of lessHoles(r, this.holes(r.level))) {
            const w = p.x1 - p.x0, d = p.z1 - p.z0;
            if (r.floor === 'tiles' || r.floor === 'stone') {
                const step = r.floor === 'tiles' ? 0.4 : 0.62, tone = r.floor === 'tiles' ? TILE : shade(STONE, 0.92);
                rect(b, [p.x0, y - 0.003, p.z0], [w, 0, 0], [0, 0, d], [0, 1, 0], shade(tone, 0.7));
                for (let x = p.x0; x < p.x1 - 0.01; x += step) for (let z = p.z0; z < p.z1 - 0.01; z += step) {
                    rect(b, [x, y, z], [Math.min(step, p.x1 - x) - 0.008, 0, 0], [0, 0, Math.min(step, p.z1 - z) - 0.008], [0, 1, 0], vary(tone, r.floor === 'tiles' ? 0.03 : 0.1));
                }
                continue;
            }
            if (r.floor === 'metal') { rect(b, [p.x0, y, p.z0], [w, 0, 0], [0, 0, d], [0, 1, 0], [74, 72, 70]); continue; }
            const tone = r.floor === 'deck' ? DECKING : r.floor === 'sauna' ? SAUNA_WOOD : parts.FLOOR;
            const board = r.floor === 'deck' ? 0.14 : 0.19, slit = r.floor === 'deck' ? 0.012 : 0.004;
            for (let x = p.x0; x < p.x1 - 0.01; x += board) {
                const x1 = Math.min(p.x1, x + board);
                for (let z = p.z0 - random() * 1.5; z < p.z1;) {
                    const length = 1.4 + random() * 1.2;
                    const z0 = Math.max(p.z0, z), z1 = Math.min(p.z1, z + length);
                    z += length;
                    if (z1 - z0 >= 0.05) rect(b, [x, y, z0], [x1 - x - slit, 0, 0], [0, 0, z1 - z0 - 0.004], [0, 1, 0], vary(tone, 0.06));
                }
            }
            rect(b, [p.x0, y - 0.004, p.z0], [w, 0, 0], [0, 0, d], [0, 1, 0], shade(tone, 0.5));      // (the gaps between boards)
        }
        if (r.outdoor) block(r.x0, y - 0.25, r.z0, r.x1, y - 0.01, r.z1, shade(FACADE_LARCH, 0.8), b, 't');
    }

    // ---- ceilings ----
    private ceilingBoards(r: RoomSpec) {
        const b = parts.b, level = this.plan.levels[r.tall ?? r.level];
        const plain = r.wall === 'plaster' || r.wall === 'tiles' || r.wall === 'metal';
        const tone = plain ? PLASTER : r.wall === 'dark' ? shade(LARCH_DARK, 1.25) : r.wall === 'sauna' ? SAUNA_WOOD : parts.WALL;
        const step = plain ? 0.8 : 0.16;
        const holes = r.tall === undefined ? this.holes(r.level + 1) : [];
        const alongZ = level.roof?.axis !== 'z';         // the boards run along the ridge
        for (const p of lessHoles(r, holes)) {
            const [a, c] = alongZ ? [p.x0, p.x1] : [p.z0, p.z1];
            const marks = new Set<number>([a, c]);
            for (let s = a + step; s < c; s += step) marks.add(s);
            if (level.roof) { const mid = alongZ ? (level.roof.x0 + level.roof.x1) / 2 : (level.roof.z0 + level.roof.z1) / 2; if (mid > a && mid < c) marks.add(mid); }
            const list = [...marks].sort((q, w) => q - w);
            for (let i = 0; i < list.length - 1; i++) {
                const [s0, s1] = [list[i], list[i + 1]], color = vary(tone, plain ? 0.01 : 0.07);
                const at = (s: number, e: boolean): Vec3Tuple => alongZ ? [s, ceilingOf(level, s, p.z0), e ? p.z1 : p.z0] : [e ? p.x1 : p.x0, ceilingOf(level, p.x0, s), s];
                b.addSurface(1, 1, (row, col) => at(col ? s1 : s0, !!row), { color: () => color, facing: [0, -1, 0] });
            }
        }
        // the edges of the stairwell
        for (const h of holes) {
            const y0 = level.y + level.height, y1 = this.plan.levels[r.level + 1].y;
            if (h.x0 < r.x0 - 0.01 || h.x1 > r.x1 + 0.01 || h.z0 < r.z0 - 0.01 || h.z1 > r.z1 + 0.01) continue;
            for (const s of sidesOf(h)) {
                if (s.axis === 'x') rect(b, [s.a, y0, s.at], [s.b - s.a, 0, 0], [0, y1 - y0, 0], [0, 0, s.n], BEAM);
                else rect(b, [s.at, y0, s.a], [0, 0, s.b - s.a], [0, y1 - y0, 0], [s.n, 0, 0], BEAM);
            }
        }
        if (plain || r.wall === 'sauna') return;
        // beams, or the rafters of the roof
        const [a, c] = alongZ ? [r.z0, r.z1] : [r.x0, r.x1];
        const count = Math.max(1, Math.round((c - a) / 1.7));
        for (let i = 0; i < count; i++) {
            const s = a + (c - a) * (i + 0.5) / count;
            if (level.roof) {
                const roof = level.roof;
                const [from, to, mid] = alongZ ? [r.x0, r.x1, (roof.x0 + roof.x1) / 2] : [r.z0, r.z1, (roof.z0 + roof.z1) / 2];
                const stops = [from + 0.05, ...(mid > from && mid < to ? [mid] : []), to - 0.05];
                for (let k = 0; k < stops.length - 1; k++) {
                    const point = (p: number): Vec3Tuple => alongZ ? [p, ceilingOf(level, p, s) - 0.05, s] : [s, ceilingOf(level, s, p) - 0.05, p];
                    b.addBeam(point(stops[k]), point(stops[k + 1]), 0.085, BEAM, 4);
                }
                continue;
            }
            const y = level.y + level.height;
            for (const [p0, p1] of minus([r.x0, r.x1], holes.filter(h => s > h.z0 - 0.1 && s < h.z1 + 0.1).map(h => [h.x0, h.x1] as Span))) block(p0, y - 0.17, s - 0.08, p1, y, s + 0.08, BEAM);
        }
    }

    // ---- one face of a wall ----
    // `off`: how far from the wall's middle; `n`: the way it faces
    private face(line: { axis: 'x' | 'z'; at: number }, off: number, n: number, a: number, c: number, look: string, low: number, top: (s: number) => number, openings: Opening[]) {
        const b = parts.b;
        const point = (s: number, y: number, more = 0): Vec3Tuple => line.axis === 'x' ? [s, y, line.at + off + n * more] : [line.at + off + n * more, y, s];
        const front: Vec3Tuple = line.axis === 'x' ? [0, 0, n] : [n, 0, 0];
        const quad = (s0: number, s1: number, l0: number, l1: number, h0: number, h1: number, color: [number, number, number], more = 0) => {
            if (h0 - l0 < 0.003 && h1 - l1 < 0.003) return;
            b.addSurface(1, 1, (r, k) => point(k ? s1 : s0, r ? Math.max(k ? h1 : h0, k ? l1 : l0) : k ? l1 : l0, more), { color: () => color, facing: front });
        };
        const step = look === 'boards' || look === 'dark' || look === 'larch' ? 0.15 : look === 'tiles' ? 0.3 : look === 'sauna' ? 0.6 : look === 'metal' ? 0.52 : 0.9;
        const edges = new Set<number>([a, c]);
        for (let s = a + step; s < c; s += step) edges.add(s);
        for (const o of openings) for (const e of [o.from, o.to]) if (e > a && e < c) edges.add(e);
        const list = [...edges].sort((p, q) => p - q);
        const levels = this.plan.levels;
        for (let i = 0; i < list.length - 1; i++) {
            const s0 = list[i], s1 = list[i + 1], mid = (s0 + s1) / 2;
            if (s1 - s0 < 0.004) continue;
            const here = openings.filter(o => mid > o.from && mid < o.to).map(o => {
                const y = levels[o.level].y, toRoof = o.high === ROOF;
                const up = (s: number) => toRoof ? (o.kind === 'glass' ? top(s) - 0.22 : 999) : y + o.high;
                return { low: y + o.low, up };
            }).sort((p, q) => p.low - q.low);
            // the pieces of wall under, between and over the openings
            const spans: [(s: number) => number, (s: number) => number][] = [];
            let from: (s: number) => number = () => low;
            for (const g of here) {
                if (g.low > from(mid) + 0.004) { const f = from; spans.push([f, () => g.low]); }
                if (g.up(mid) > from(mid)) from = g.up;
            }
            if (from(mid) < top(mid)) spans.push([from, top]);
            const wood = look === 'dark' ? LARCH_DARK : look === 'larch' ? FACADE_LARCH : parts.WALL;
            for (const [l, h] of spans) {
                const h0 = Math.min(h(s0), top(s0)), h1 = Math.min(h(s1), top(s1));
                if (look === 'tiles' || look === 'sauna') {
                    const rows = look === 'tiles' ? 0.3 : 0.11, tone = look === 'tiles' ? TILE : SAUNA_WOOD;
                    quad(s0, s1, l(s0), l(s1), h0, h1, shade(tone, 0.72), -0.02);
                    for (let y = Math.floor(l(mid) / rows) * rows; y < Math.max(h0, h1); y += rows) {
                        const y0 = Math.max(y, l(mid)), y1 = y + rows - 0.006;
                        if (Math.min(h0, h1) > y0) quad(s0 + (look === 'tiles' ? 0.003 : 0), s1 - (look === 'tiles' ? 0.003 : 0), y0, y0, Math.min(y1, h0), Math.min(y1, h1), vary(tone, 0.03));
                    }
                } else if (look === 'stone') {
                    quad(s0, s1, l(s0), l(s1), h0, h1, shade(STONE, 0.62));
                } else {
                    const tone = look === 'plaster' || look === 'white' ? PLASTER : look === 'metal' ? STEEL : wood;
                    quad(s0, s1, l(s0), l(s1), h0, h1, vary(tone, look === 'plaster' || look === 'white' ? 0.008 : look === 'metal' ? 0.04 : 0.07));
                }
            }
        }
        if (look !== 'stone') return;
        // rubble stones, in rows, clear of the openings
        for (let y = low; y < Math.max(top(a), top((a + c) / 2), top(c)) - 0.04;) {
            const rowH = 0.15 + random() * 0.09;
            for (let s = a - random() * 0.2; s < c;) {
                const w = 0.2 + random() * 0.26;
                const s0 = Math.max(a, s), s1 = Math.min(c, s + w);
                s += w;
                if (s1 - s0 < 0.05) continue;
                const y1 = Math.min(y + rowH, top(s0), top(s1));
                if (y1 - y < 0.05) continue;
                if (openings.some(o => s1 > o.from - 0.06 && s0 < o.to + 0.06 && y1 > levels[o.level].y + o.low - 0.06 && (o.high === ROOF || y < levels[o.level].y + o.high + 0.07))) continue;
                quad(s0 + 0.008, s1 - 0.008, y + 0.008, y + 0.008, y1 - 0.008, y1 - 0.008, vary(STONE, 0.16), 0.01 + random() * 0.012);
            }
            y += rowH;
        }
    }

    // ---- a room's wall, from inside ----
    private wall(r: RoomSpec, side: Side) {
        const openings = this.openings(r, side);
        const y = this.plan.levels[r.level].y;
        const look = r.wall ?? 'boards';
        const top = (s: number) => side.axis === 'x' ? this.ceiling(r, s, side.at) : this.ceiling(r, side.at, s);
        this.face(side, side.n * THICK, side.n, side.a + THICK, side.b - THICK, look, y, top, openings);
        if (look === 'tiles' || look === 'stone' || look === 'metal' || look === 'sauna') return;
        const doors = openings.filter(o => o.level === r.level && o.low < 0.2 && (PASSABLE.includes(o.kind) || o.kind === 'rail')).map(o => [o.from - 0.08, o.to + 0.08] as Span);
        for (const [p, q] of minus([side.a + THICK, side.b - THICK], doors)) this.bar(side, p, q, y, y + 0.1, side.n * THICK, side.n * (THICK + 0.02), look === 'plaster' ? FRAME_WHITE : BEAM);
    }

    // A straight piece along a wall
    private bar(line: { axis: 'x' | 'z'; at: number }, s0: number, s1: number, y0: number, y1: number, o0: number, o1: number, color: [number, number, number], m = parts.b) {
        const lo = line.at + Math.min(o0, o1), hi = line.at + Math.max(o0, o1);
        if (line.axis === 'x') block(s0, y0, lo, s1, y1, hi, color, m); else block(lo, y0, s0, hi, y1, s1, color, m);
    }

    // ---- the house from outside (seen from its balconies) ----
    private outside(r: RoomSpec) {
        const level = this.plan.levels[r.level], under = this.plan.levels[r.level - 1];
        const low = under ? Math.min(level.y - 0.02, under.y + under.height + 0.03) : level.y - 0.8;     // (down to the ceiling below)
        for (const side of sidesOf(r)) {
            const others = this.indoor.filter(q => q !== r && q.level <= r.level && (q.tall ?? q.level) >= r.level).flatMap(q => sidesOf(q).filter(s => sameLine(s, side)).map(s => [s.a, s.b] as Span));
            const top = (s: number) => (side.axis === 'x' ? this.ceiling(r, s, side.at) : this.ceiling(r, side.at, s)) + 0.12;
            for (const [a, c] of minus([side.a, side.b], others)) {
                this.face(side, -side.n * OUTER, -side.n, a === side.a ? a - OUTER : a, c === side.b ? c + OUTER : c, level.facade, low, top, this.openings(r, side));
            }
        }
    }

    // Outside or inside? how thick the wall is round an opening
    private thickness(o: Opening): [number, number] {
        const mid = (o.from + o.to) / 2;
        const sides = this.indoor.filter(r => o.level >= r.level && o.level <= (r.tall ?? r.level)).flatMap(r => sidesOf(r)).filter(s => sameLine(s, o) && mid > s.a && mid < s.b);
        const plus = sides.some(s => s.n > 0), minusSide = sides.some(s => s.n < 0);
        return [minusSide ? -THICK - 0.012 : -OUTER - 0.02, plus ? THICK + 0.012 : OUTER + 0.02];
    }

    // ---- what's in an opening: a frame, glass, a railing ----
    private frame(o: Opening) {
        const y = this.plan.levels[o.level].y, [lo, hi] = this.thickness(o);
        if (o.kind === 'gap') return;
        if (o.kind === 'rail') {
            // the edge of the floor, and the railing on it
            this.bar(o, o.from, o.to, y - 0.32, y + 0.02, -0.07, 0.07, BEAM);
            this.railing(o.axis, o.at, o.from, o.to, y);
            return;
        }
        const y0 = y + o.low;
        const color = o.kind === 'window' ? FRAME_WHITE : o.kind === 'glass' || o.kind === 'glassdoor' ? FRAME_DARK : o.kind === 'lift' ? STEEL : DARK_WOOD;
        const t = o.kind === 'glass' ? 0.05 : 0.07;
        if (o.high === ROOF) {
            if (o.kind !== 'glass') return;
            // glass right up under the slope of the roof
            const room = this.indoor.find(r => o.level >= r.level && o.level <= (r.tall ?? r.level) && sidesOf(r).some(s => sameLine(s, o) && o.from >= s.a - 0.01 && o.to <= s.b + 0.01));
            if (!room) return;
            const up = (s: number) => (o.axis === 'x' ? this.ceiling(room, s, o.at) : this.ceiling(room, o.at, s)) - 0.22;
            this.bar(o, o.from - t, o.from, y0, up(o.from), lo, hi, color);
            this.bar(o, o.to, o.to + t, y0, up(o.to), lo, hi, color);
            this.bar(o, o.from - t, o.to + t, y0 - t, y0, lo, hi, color);
            const at = (s: number, yy: number, off = 0): Vec3Tuple => o.axis === 'x' ? [s, yy, o.at + off] : [o.at + off, yy, s];
            parts.b.addSurface(1, 1, (r, c) => at(c ? o.to : o.from, up(c ? o.to : o.from), r ? hi : lo), { color: () => color, facing: [0, -1, 0] });
            for (const s of [lo, hi]) parts.b.addSurface(1, 1, (r, c) => at(c ? o.to : o.from, up(c ? o.to : o.from) + (r ? 0.07 : -0.03), s), { color: () => color, facing: o.axis === 'x' ? [0, 0, s] : [s, 0, 0] });
            parts.glassB.addSurface(1, 1, (r, c) => at(c ? o.to : o.from, r ? up(c ? o.to : o.from) : y0), { color: () => [255, 255, 255], facing: o.axis === 'x' ? [0, 0, 1] : [1, 0, 0] });
            const cross = y + 2.6;
            if (o.low < 1 && up((o.from + o.to) / 2) > cross + 0.5) this.bar(o, o.from, o.to, cross - 0.04, cross + 0.04, -0.05, 0.05, color);
            return;
        }
        const y1 = y + o.high;
        this.bar(o, o.from - t, o.from, y0, y1 + t, lo, hi, color);
        this.bar(o, o.to, o.to + t, y0, y1 + t, lo, hi, color);
        this.bar(o, o.from - t, o.to + t, y1, y1 + t, lo, hi, color);
        if (o.kind !== 'window' && o.kind !== 'glass') return;
        this.bar(o, o.from - t, o.to + t, y0 - 0.05, y0, lo - (lo < -0.15 ? 0.04 : 0.06), hi + (hi > 0.15 ? 0.04 : 0.06), color);          // the sill
        this.bar(o, o.from, o.to, y0, y1, -0.004, 0.004, [255, 255, 255], parts.glassB);
        if (o.kind === 'window') {
            const mid = (o.from + o.to) / 2;
            this.bar(o, mid - 0.022, mid + 0.022, y0, y1, -0.03, 0.03, color);
            if (o.high - o.low > 0.8) this.bar(o, o.from, o.to, y1 - 0.36, y1 - 0.33, -0.025, 0.025, color);
        }
    }

    // A railing along a line: turned wood, or glass with a steel rail
    private railing(axis: 'x' | 'z', at: number, from: number, to: number, y: number) {
        const line = { axis, at }, length = to - from;
        if (length < 0.1) return;
        if (this.plan.rail === 'glass') {
            this.bar(line, from + 0.02, to - 0.02, y + 0.06, y + RAIL - 0.06, -0.006, 0.006, [255, 255, 255], parts.glassB);
            this.bar(line, from, to, y + RAIL - 0.05, y + RAIL, -0.025, 0.025, STEEL);
            const n = Math.max(1, Math.round(length / 1.6));
            for (let i = 0; i <= n; i++) { const s = from + length * i / n; this.bar(line, s - 0.02, s + 0.02, y, y + RAIL - 0.05, -0.02, 0.02, STEEL); }
            return;
        }
        this.bar(line, from, to, y + RAIL - 0.07, y + RAIL, -0.05, 0.05, OAK);
        this.bar(line, from, to, y + 0.1, y + 0.16, -0.03, 0.03, OAK);
        const n = Math.max(1, Math.round(length / 1.5));
        for (let i = 0; i <= n; i++) { const s = from + 0.04 + (length - 0.08) * i / n; this.bar(line, s - 0.04, s + 0.04, y, y + RAIL + 0.04, -0.04, 0.04, BEAM); }
        const m = Math.round(length / 0.13);
        for (let i = 1; i < m; i++) { const s = from + length * i / m; this.bar(line, s - 0.014, s + 0.014, y + 0.16, y + RAIL - 0.07, -0.014, 0.014, OAK); }
    }

    // The open sides of a balcony or terrace (less a way through)
    openEdges(r: RoomSpec): { side: Side; spans: Span[] }[] {
        return sidesOf(r).map(side => ({
            side, spans: minus([side.a, side.b], [
                ...this.plan.rooms.filter(q => q !== r && q.level === r.level).flatMap(q => sidesOf(q).filter(s => sameLine(s, side)).map(s => [s.a, s.b] as Span)),
                ...this.plan.openings.filter(o => o.kind === 'gap' && o.level === r.level && sameLine(o, side)).map(o => [o.from, o.to] as Span)
            ])
        }));
    }
    private terraceEdge(r: RoomSpec) {
        for (const { side, spans } of this.openEdges(r)) for (const [a, c] of spans) this.railing(side.axis, side.at + side.n * 0.07, a, c, this.plan.levels[r.level].y);
    }

    // ---- stairs ----
    private stair(st: Stair) {
        const lower = this.plan.levels[st.level], upper = this.plan.levels[st.level + 1];
        const rise = upper.y - lower.y, run = stairRun(st), w = stairWidth(st) / 2;
        const steps = Math.round(rise / 0.18);
        const degrees = st.up === '+z' ? 0 : st.up === '-z' ? 180 : st.up === '+x' ? 90 : -90;
        const foot = offStair(st, 0, 0);
        const flip = degrees === 180 || degrees === 90 ? 1 : -1;            // (which side of it is the low one)
        parts.onLevel(st.level, lower.y);
        place(foot.x, foot.z, degrees, 1, 1, () => {
            const b = parts.b;
            const wood = st.look === 'stone' ? shade(STONE, 0.95) : st.look === 'glass' ? shade(parts.FLOOR, 1.05) : OAK;
            for (let i = 0; i < steps; i++) {
                const y = (i + 1) * rise / steps, z0 = i * run / steps, z1 = (i + 1) * run / steps;
                if (st.look === 'glass') block(-w + 0.04, y - 0.07, z0 - 0.02, w - 0.04, y, z1 + 0.03, vary(wood, 0.04));
                else if (st.look === 'stone') block(-w, y - rise / steps - 0.12, z0, w, y, z1 + 0.001, vary(wood, 0.07));
                else {
                    block(-w, y - 0.04, z0 - 0.02, w, y, z1, vary(wood, 0.05));
                    block(-w, y - rise / steps, z0, w, y - 0.04, z0 + 0.02, shade(wood, 0.8));
                }
            }
            if (st.look !== 'stone') {
                const beam = st.look === 'glass' ? FRAME_DARK : BEAM;
                for (const x of st.look === 'glass' ? [-0.12, 0.08] : [-w, w - 0.04]) {
                    for (const [o, n] of [[0, -1], [0.04, 1]]) rect(b, [x + o, -0.24 + (st.look === 'glass' ? 0 : 0.12), 0], [0, rise, run], [0, 0.24, 0], [n, 0, 0], beam);
                    rect(b, [x, -0.24 + (st.look === 'glass' ? 0 : 0.12), 0], [0.04, 0, 0], [0, rise, run], [0, -1, 0.7], beam);
                    if (st.look !== 'glass') rect(b, [x, 0.12, 0], [0.04, 0, 0], [0, rise, run], [0, 1, -0.7], beam);
                }
            }
            // the handrail on its open sides
            for (const which of st.rails) {
                const x = (which === 'low' ? flip : -flip) * (w - 0.03);
                if (this.plan.rail === 'glass' && st.look !== 'stone') {
                    rect(parts.glassB, [x, 0.12, 0], [0, rise, run], [0, 0.8, 0], [1, 0, 0], [255, 255, 255]);
                    b.addBeam([x, 0.96, 0], [x, rise + 0.96, run], 0.028, STEEL, 8);
                } else {
                    b.addBeam([x, 0.95, 0], [x, rise + 0.95, run], 0.035, OAK, 6);
                    const n = Math.round(run / 0.24);
                    for (let i = 0; i <= n; i++) { const t = i / n; block(x - 0.015, t * rise, t * run - 0.015, x + 0.015, t * rise + 0.95, t * run + 0.015, i % n === 0 ? BEAM : OAK); }
                }
            }
        }, false);
        // the railing round the hole on the floor above
        if (!st.hole) return;
        const y = upper.y, zWay = st.up.endsWith('z');
        for (const which of st.rails) {
            if (zWay) this.railing('z', which === 'low' ? st.x0 : st.x1, st.z0, st.z1, y); else this.railing('x', which === 'low' ? st.z0 : st.z1, st.x0, st.x1, y);
        }
        const start = st.up === '+z' ? st.z0 : st.up === '-z' ? st.z1 : st.up === '+x' ? st.x0 : st.x1;
        if (!this.plan.stairs.some(q => q !== st && q.level === st.level + 1 && Math.abs(q.x0 - st.x0) + Math.abs(q.z0 - st.z0) < 0.1)) {
            this.railing(zWay ? 'x' : 'z', start, zWay ? st.x0 : st.z0, zWay ? st.x1 : st.z1, y);
        }
    }

    // ---- roofs (seen from balconies and terraces) ----
    private roofs() {
        const b = parts.b;
        for (const [i, level] of this.plan.levels.entries()) {
            const roof = level.roof;
            if (roof) {
                const out = 0.75, along = 0.6, alongZ = roof.axis === 'x';
                const [a, c] = alongZ ? [roof.x0, roof.x1] : [roof.z0, roof.z1];
                const [e0, e1] = alongZ ? [roof.z0 - along, roof.z1 + along] : [roof.x0 - along, roof.x1 + along];
                const mid = (a + c) / 2, pitch = (roof.ridge - roof.eave) / (mid - a);
                for (const s of [-1, 1]) {
                    // (cut short over a balcony, or it hangs in front of your eyes)
                    const line = { axis: alongZ ? 'z' : 'x', at: s < 0 ? a : c };
                    const balcony = this.plan.rooms.some(r => r.outdoor && r.level === i && sidesOf(r).some(q => sameLine(q, line)));
                    const reach = balcony ? 0.3 : out, edge = s < 0 ? a - reach : c + reach;
                    const at = (p: number, e: number, up: number): Vec3Tuple => {
                        const y = level.y + roof.ridge - Math.abs(p - mid) * pitch + up;
                        return alongZ ? [p, y, e] : [e, y, p];
                    };
                    for (const [up, color, way] of [[0.1, FACADE_LARCH, -1], [0.52, SNOW, 1]] as [number, [number, number, number], number][]) {
                        b.addSurface(1, 6, (r, k) => at(r ? edge : mid, e0 + (e1 - e0) * k / 6, up), { color: () => color, facing: [0, way, 0] });
                    }
                    b.addSurface(1, 1, (r, k) => at(edge, k ? e1 : e0, r ? 0.52 : 0.1), { color: r => (r ? SNOW : [120, 110, 100]), facing: alongZ ? [s, 0, 0] : [0, 0, s] });
                    for (const e of [e0, e1]) b.addSurface(1, 1, (r, k) => at(k ? edge : mid, e, r ? 0.52 : 0.1), { color: r => (r ? SNOW : [120, 110, 100]), facing: alongZ ? [0, 0, e === e0 ? -1 : 1] : [e === e0 ? -1 : 1, 0, 0] });
                }
                continue;
            }
            // flat: snow on every part of it that no room stands on
            const here = this.indoor.filter(r => r.level === i && r.tall === undefined), above = this.plan.rooms.filter(r => (r.level === i + 1 || (r.tall ?? r.level) >= i + 1 && r.level <= i) && !r.pad);
            const y = level.y + level.height;
            if (!here.length) continue;
            for (const r of here) {
                const x = r.x0, eaves = sidesOf(r).map(side => above.length ? 0 : minus([side.a, side.b], here.filter(q => q !== r).flatMap(q => sidesOf(q).filter(s => sameLine(s, side)).map(s => [s.a, s.b] as Span))).length === 1 ? 0.55 : 0);
                const whole = { x0: x - eaves[2], x1: r.x1 + eaves[3], z0: r.z0 - eaves[0], z1: r.z1 + eaves[1] };
                for (const p of lessHoles(whole, above)) {
                    block(p.x0, y + 0.05, p.z0, p.x1, y + 0.14, p.z1, FACADE_LARCH, b, 't');
                    block(p.x0, y + 0.14, p.z0, p.x1, y + 0.34, p.z1, SNOW, b, 'b');
                }
            }
        }
    }

    // ---- the rest of the building's top floor: white walls and a flat, snowy roof ----
    private annex(a: Footprint) {
        const top = this.plan.levels[0].height;
        block(a.x0, -0.8, a.z0, a.x1, top + 0.05, a.z1, PLASTER, parts.b, 'tb');
        block(a.x0 - 0.5, top + 0.05, a.z0 - 0.5, a.x1 + 0.5, top + 0.14, a.z1, FACADE_LARCH, parts.b, 't');
        block(a.x0 - 0.5, top + 0.14, a.z0 - 0.5, a.x1 + 0.5, top + 0.34, a.z1, SNOW, parts.b, 'b');
        // (a ledge with snow on it, over the edge of the real walls below)
        block(a.x0 - 1.3, -0.2, a.z0 - 1.5, a.x1 + 1.2, 0, a.z1, SNOW);
    }

    // ---- the front door, on the inside of its wall ----
    private frontDoor(d: NonNullable<HomePlan['frontDoor']>) {
        const y = this.plan.levels[d.level].y, line = { axis: d.axis, at: d.at }, n = d.inward;
        const bar = (s0: number, s1: number, y0: number, y1: number, o0: number, o1: number, color: [number, number, number]) => this.bar(line, d.middle + s0, d.middle + s1, y + y0, y + y1, n * (THICK + o0), n * (THICK + o1), color);
        bar(-0.6, -0.5, 0, 2.18, -0.02, 0.06, DARK_WOOD);
        bar(0.5, 0.6, 0, 2.18, -0.02, 0.06, DARK_WOOD);
        bar(-0.6, 0.6, 2.08, 2.18, -0.02, 0.06, DARK_WOOD);
        for (let k = 0; k < 6; k++) bar(-0.5 + k / 6 + 0.004, -0.5 + (k + 1) / 6 - 0.004, 0, 2.08, 0, 0.03, vary([120, 78, 44], 0.06));
        for (const yy of [0.35, 1.65]) bar(-0.46, 0.46, yy, yy + 0.12, 0.03, 0.05, [104, 66, 36]);
        bar(0.36, 0.4, 0.98, 1.12, 0.03, 0.04, IRON);
        bar(0.28, 0.4, 1.05, 1.07, 0.08, 0.1, IRON);
        parts.onLevel(d.level, y);
        const mat = n * (THICK + 0.45);
        place(d.axis === 'x' ? d.middle : d.at + mat, d.axis === 'x' ? d.at + mat : d.middle, d.axis === 'x' ? 0 : 90, 1, 1, () => block(-0.45, 0, -0.28, 0.45, 0.015, 0.28, [64, 54, 44]), false);
    }
}

export class HomeInterior {
    private readonly surfaceHeight: (x: number, z: number) => number;
    private readonly matterhorn: Point | null;
    private room: Home | null = null;
    private readonly woodMaterial: pc.StandardMaterial;
    private readonly glassMaterial: pc.StandardMaterial;
    private readonly glowMaterial: pc.StandardMaterial;
    private readonly fireMaterial: pc.StandardMaterial;
    private readonly waterMaterial: pc.StandardMaterial;
    private readonly hint: HTMLDivElement;
    private shown = '';
    private keys = { enter: false, e: false, o: false };
    private fading: { t: number; then: () => void; back: boolean } | null = null;
    private time = 0;
    // the helicopter standing on your roof: circles to walk round (resortHeli.ts)
    private helicopter: () => { x: number; z: number; r: number }[] = () => [];

    constructor(surfaceHeight: (x: number, z: number) => number, matterhorn: Point | null = null) {
        this.surfaceHeight = surfaceHeight;
        this.matterhorn = matterhorn;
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
        glass.specular = new pc.Color(0.3, 0.3, 0.3);       // (more, and every lamp shines in it like a sun)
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

        const water = new pc.StandardMaterial();
        water.diffuseVertexColor = true;
        water.specular = new pc.Color(0.8, 0.8, 0.8);
        water.gloss = 0.9;
        water.blendType = pc.BLEND_NORMAL;
        water.opacity = 0.72;
        water.depthWrite = false;
        water.update();
        this.waterMaterial = water;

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

    // ---------- the helipad on the roof ----------
    // Where a home's rooftop helipad is: its middle, its deck's height and
    // the way the home faces. null: it has none
    padOf(site: HomeSite): { x: number; z: number; y: number; heading: number } | null {
        const plan = homePlan(site.property.kind), pad = plan.rooms.find(r => r.pad);
        if (!pad) return null;
        const f = this.frame(site, plan), x = (pad.x0 + pad.x1) / 2, z = (pad.z0 + pad.z1) / 2;
        return {
            x: f.ox + f.fz * x + f.fx * z, z: f.oz - f.fx * x + f.fz * z,
            y: this.baseOf(site, plan, f) + plan.levels[pad.level].y, heading: Math.atan2(f.fx, f.fz) * 180 / Math.PI
        };
    }

    setHelicopter(circles: () => { x: number; z: number; r: number }[]) {
        this.helicopter = circles;
    }

    // Standing on your own helipad?
    get onPad(): boolean {
        const r = this.room;
        return !!r && !r.stair && !!r.plan.rooms[r.at]?.pad;
    }

    // Out of the helicopter and onto your roof, at (x, z)
    enterFromPad(site: HomeSite, x: number, z: number, heading: number, first: () => void): boolean {
        if (this.room || this.fading) return false;
        this.fade(() => { first(); this.build(site, null, { x, z, heading }); });
        return true;
    }

    // Into the helicopter (from the roof, or any home): the home is put away
    leave(then: () => void): boolean {
        if (!this.room || this.fading) return false;
        this.fade(() => { this.close(false); then(); });
        return true;
    }

    private fade(then: () => void) {
        this.fading = { t: 0, then, back: false };
    }

    // Where a home's floor plan goes: from its front door inwards, or (the
    // penthouse) in the end of the building's biggest rectangle that looks
    // at the Matterhorn
    private frame(site: HomeSite, plan: HomePlan): { ox: number; oz: number; fx: number; fz: number } {
        if (!plan.ownFrame) return { ox: site.wallX, oz: site.wallZ, fx: -site.nx, fz: -site.nz };
        const r = innerRectangle(site.outline);
        const longU = r.halfU >= r.halfV;
        let fx = longU ? r.ux : -r.uz, fz = longU ? r.uz : r.ux;
        const target = this.matterhorn ?? [r.x, r.z + 1000];
        if (fx * (target[0] - r.x) + fz * (target[1] - r.z) < 0) { fx = -fx; fz = -fz; }
        const deep = Math.max(...plan.rooms.map(q => q.z1)) + 1.1;
        const half = Math.max(r.halfU, r.halfV);
        return { ox: r.x + fx * (half - deep), oz: r.z + fz * (half - deep), fx, fz };
    }

    // How high its lowest floor is: over the highest ground under it, or
    // down from the eaves
    private baseOf(site: HomeSite, plan: HomePlan, f: { ox: number; oz: number; fx: number; fz: number }): number {
        const top = wallTopOf(site.outline);
        if (plan.belowTop !== undefined && top !== undefined) return top - plan.belowTop;
        let ground = -Infinity;
        for (const r of plan.rooms) {
            if (r.level !== 0) continue;
            for (let x = r.x0; x <= r.x1 + 0.9; x += 1) for (let z = r.z0; z <= r.z1 + 0.9; z += 1) {
                const px = Math.min(x, r.x1), pz = Math.min(z, r.z1);
                ground = Math.max(ground, this.surfaceHeight(f.ox + f.fz * px + f.fx * pz, f.oz - f.fx * px + f.fz * pz));
            }
        }
        return ground + (plan.above ?? 6);
    }

    // ---------- building it ----------
    // (`roof`: you come in from the helipad, there, instead of by the door)
    private build(site: HomeSite, keep: Keep | null = null, roof: { x: number; z: number; heading: number } | null = null) {
        const plan = homePlan(site.property.kind);
        const { ox, oz, fx, fz } = this.frame(site, plan);
        const rx = fz, rz = -fx;
        const world = (x: number, z: number) => ({ x: ox + rx * x + fx * z, z: oz + rz * x + fz * z });

        const base = this.baseOf(site, plan, { ox, oz, fx, fz });

        const look = homeLook(site.property.id);
        const floors = parts.startParts(look, Math.abs(Math.round(site.wallX * 13 + site.wallZ * 7)) % 100000 + 7, plan.levels.length);
        const shell = new Shell(plan);
        for (const [i, level] of plan.levels.entries()) {
            parts.onLevel(i, level.y);
            plan.furnish(i, level.height);
            hangingLamps(i, plan, (r, x, z) => shell.ceiling(r, x, z) - level.y);
        }
        shell.build();
        const outsideLamps = this.wallLamps(plan);
        const framed = this.decorate(plan, shell, look, floors);

        // ---- into the world ----
        const entity = new pc.Entity('Home Interior');
        const add = (m: MeshBuilder, material: pc.Material, shadows: boolean, to = entity) => {
            if (m.vertexCount === 0) return;
            const child = new pc.Entity();
            child.addComponent('render', { meshInstances: [new pc.MeshInstance(m.toMesh(app.graphicsDevice), material)], castShadows: shadows, receiveShadows: true });
            to.addChild(child);
        };
        add(parts.b, this.woodMaterial, true);
        add(parts.glassB, this.glassMaterial, false);
        add(parts.glowB, this.glowMaterial, false);
        add(parts.waterB, this.waterMaterial, false);
        entity.setPosition(ox, base, oz);
        entity.setEulerAngles(0, Math.atan2(fx, fz) * 180 / Math.PI, 0);
        app.root.addChild(entity);
        const doors = this.hangDoors(plan, entity, add);
        const photos = this.hangPhotos(framed, entity);

        // ---- the walls and furniture to walk round, floor by floor ----
        const solids = floors.map(f => f.solids), talls = floors.map(f => f.talls);
        for (const r of plan.rooms) {
            const strip = (side: Side, a: number, c: number): Footprint => side.axis === 'x'
                ? { x0: a, x1: c, z0: side.at - THICK, z1: side.at + THICK } : { x0: side.at - THICK, x1: side.at + THICK, z0: a, z1: c };
            if (r.outdoor) {
                for (const { side, spans } of shell.openEdges(r)) for (const [a, c] of spans) {
                    solids[r.level].push(strip(side, a, c));
                    talls[r.level].push(strip(side, a, c));
                }
                continue;
            }
            for (const side of sidesOf(r)) {
                const ways = plan.openings.filter(o => o.level === r.level && sameLine(o, side) && PASSABLE.includes(o.kind)).map(o => [o.from, o.to] as Span);
                for (const [a, c] of minus([side.a, side.b], ways)) solids[r.level].push(strip(side, a, c));
                const seen = plan.openings.filter(o => o.level === r.level && sameLine(o, side) && o.kind === 'rail').map(o => [o.from, o.to] as Span);
                for (const [a, c] of minus([side.a, side.b], [...ways, ...seen])) talls[r.level].push(strip(side, a, c));
            }
        }
        for (const st of plan.stairs) {
            const f = { x0: st.x0, x1: st.x1, z0: st.z0, z1: st.z1 };
            solids[st.level].push(f);
            solids[st.level + 1].push(f);
            // (the camera can't go under its high half)
            const half = offStair(st, stairRun(st) / 2, 0), end = offStair(st, stairRun(st), 0), w = stairWidth(st) / 2;
            talls[st.level].push(st.up.endsWith('z') ? { x0: st.x0, x1: st.x1, z0: Math.min(half.z, end.z), z1: Math.max(half.z, end.z) } : { x0: Math.min(half.x, end.x), x1: Math.max(half.x, end.x), z0: half.z - w, z1: half.z + w });
        }

        const lamps: Lamp[] = [];
        const lightAt = (x: number, y: number, z: number, color: pc.Color, range: number) => {
            const light = new pc.Entity('Home Lamp');
            light.addComponent('light', { type: 'omni', color, intensity: 0, range, castShadows: false });
            light.setLocalPosition(x, y, z);
            entity.addChild(light);
            return light;
        };
        plan.rooms.forEach((r, i) => {
            const y = plan.levels[r.level].y, list = r.lamps ?? [];
            const size = Math.max(r.x1 - r.x0, r.z1 - r.z0);
            for (const [x, z] of list) {
                const up = Math.min(shell.ceiling(r, x, z) - y - 0.4, r.lampLess ? 2.8 : 2.1);
                lamps.push({ entity: lightAt(x, y + up, z, new pc.Color(1, 0.82, 0.62), Math.max(4.5, Math.min(11, size * (list.length > 1 ? 0.75 : 1)))), room: i, bright: 0.85 / Math.sqrt(Math.max(1, list.length * 0.7)), lit: 0, fire: false });
            }
        });
        for (const l of outsideLamps) lamps.push({ entity: lightAt(l.x, l.y, l.z, new pc.Color(1, 0.78, 0.5), 7), room: l.room, bright: 0.7, lit: 0, fire: false });
        const fires: Home['fires'] = [];
        for (const f of plan.fires) {
            const flames = new MeshBuilder();
            for (let k = 0; k < 7; k++) {
                const x = (random() - 0.5) * 0.5, z = (random() - 0.5) * 0.3, h = 0.2 + random() * 0.3;
                flames.addLoft([{ x, y: 0, z, w: 0.07, d: 0.05 }, { x, y: h * 0.4, z, w: 0.05, d: 0.04 }, { x: x + 0.02, y: h, z, w: 0.004, d: 0.004 }], { sides: 8, steps: 2, color: () => [255, 255, 255] });
            }
            const y = plan.levels[f.level].y + f.y;
            const fire = new pc.Entity('Home Fire');
            fire.addComponent('render', { meshInstances: [new pc.MeshInstance(flames.toMesh(app.graphicsDevice), this.fireMaterial)], castShadows: false });
            fire.setLocalPosition(f.x, y, f.z);
            entity.addChild(fire);
            fires.push({ entity: fire, size: f.size });
            const inRoom = plan.rooms.findIndex(r => r.level === f.level && f.x > r.x0 && f.x < r.x1 && f.z > r.z0 && f.z < r.z1);
            lamps.push({ entity: lightAt(f.x, y + 0.45, f.z, new pc.Color(1, 0.5, 0.18), 5.5), room: inRoom, bright: plan.rooms[inRoom]?.outdoor ? 0.8 : 1.4, lit: 0, fire: true });
        }

        this.room = {
            site, plan, entity, ox, oz, base, rx, rz, fx, fz, solids, talls, doors, lamps, fires,
            near: this.neighbours(plan), level: keep?.level ?? (roof ? plan.rooms.find(r => r.pad)!.level : plan.start.level), stair: keep?.stair ?? null, at: -1,
            lift: { way: plan.lift && !keep && !roof ? 'up' : 'still', t: 0 },
            wasOnFoot: keep ? keep.wasOnFoot : !!roof || player.onFoot, photos
        };

        // the real building's walls and roof out of the way (HOME_CUT_CHUNK)
        {
            const rooms = plan.rooms.filter(r => !r.outdoor);
            const x0 = Math.min(...rooms.map(r => r.x0)) - plan.margin.x0, x1 = Math.max(...rooms.map(r => r.x1)) + plan.margin.x1;
            const z0 = Math.min(...rooms.map(r => r.z0)) - plan.margin.z0, z1 = Math.max(...rooms.map(r => r.z1)) + plan.margin.z1;
            const c = world((x0 + x1) / 2, (z0 + z1) / 2), last = plan.levels[plan.levels.length - 1];
            setHomeCut([c.x, c.z, rx, rz], [(x1 - x0) / 2, (z1 - z0) / 2, base - 0.15, base + last.y + last.height + plan.margin.top]);
        }

        if (keep) {
            // (built again round you: you stay where you were)
            Object.assign(player, { x: keep.x, z: keep.z, heading: keep.heading, speed: 0, walkSpeed: 0 });
            this.settle(0);
            return;
        }
        const start = roof ?? world(plan.start.x, plan.start.z);
        Object.assign(player, {
            x: start.x, z: start.z, y: base + plan.levels[this.room.level].y, speed: 0, walkSpeed: 0, airborne: false, verticalVelocity: 0,
            heading: ((roof ? roof.heading : Math.atan2(fx, fz) * 180 / Math.PI + plan.start.heading) % 360 + 540) % 360 - 180, onFoot: true, skinning: false, landedRotation: 0, carvingLean: 0
        });
        stowSkis(true);
        setIndoorWalk((dt, input) => this.walk(dt, input));
        setIndoorView((position, target) => this.view(position, target));
        this.settle(1);
        snapCamera();
        if (!roof) showTrick(site.property.name.toUpperCase(), 2);
    }

    // Lamps on the house wall by each balcony and terrace, between its
    // windows and doors (a long terrace has two or three)
    private wallLamps(plan: HomePlan): { x: number; y: number; z: number; room: number }[] {
        const lamps: { x: number; y: number; z: number; room: number }[] = [];
        plan.rooms.forEach((r, room) => {
            if (!r.outdoor) return;
            const y = plan.levels[r.level].y;
            for (const side of sidesOf(r)) {
                const walls = plan.rooms.filter(q => !q.outdoor && q.level === r.level).flatMap(q => sidesOf(q).filter(s => sameLine(s, side)).map(s => [Math.max(s.a, side.a), Math.min(s.b, side.b)] as Span)).filter(([a, c]) => c - a > 0.4);
                if (!walls.length) continue;
                const from = Math.min(...walls.map(w => w[0])), to = Math.max(...walls.map(w => w[1]));
                const count = Math.max(1, Math.min(3, Math.round((to - from) / 6)));
                for (let i = 0; i < count; i++) {
                    const want = from + (to - from) * (i + 0.5) / count;
                    const spots = Array.from({ length: 81 }, (_, k) => want + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.06)
                        .filter(s => walls.some(([a, c]) => s > a + 0.12 && s < c - 0.12) && !plan.openings.some(o => o.level === r.level && sameLine(o, side) && s > o.from - 0.13 && s < o.to + 0.13));
                    // (glass from end to end: over it instead)
                    const s = spots[0] ?? want, up = y + (spots.length ? 1.85 : 2.62);
                    const n = side.n, face = side.at + n * OUTER;
                    const box = (w: number, y0: number, y1: number, o0: number, o1: number, color: [number, number, number], m = parts.b) => {
                        const lo = face + Math.min(n * o0, n * o1), hi = face + Math.max(n * o0, n * o1);
                        if (side.axis === 'x') block(s - w, up + y0, lo, s + w, up + y1, hi, color, m); else block(lo, up + y0, s - w, hi, up + y1, s + w, color, m);
                    };
                    box(0.05, -0.12, 0.14, 0, 0.03, IRON);
                    box(0.06, 0.1, 0.13, 0.03, 0.17, IRON);
                    box(0.045, -0.08, 0.1, 0.055, 0.145, [255, 214, 150], parts.glowB);
                    const at = side.at + n * (OUTER + 0.4);
                    lamps.push({ x: side.axis === 'x' ? s : at, y: up, z: side.axis === 'x' ? at : s, room });
                }
            }
        });
        return lamps;
    }

    // The rooms you can see (some of) from each room: through a doorway,
    // an open side, over a railing, up or down the stairs
    private neighbours(plan: HomePlan): Set<number>[] {
        const wide: [number, number][] = [], doors: [number, number][] = [];
        for (const o of plan.openings) {
            if (!PASSABLE.includes(o.kind) && o.kind !== 'rail') continue;
            const mid = (o.from + o.to) / 2;
            const both = plan.rooms.map((r, i) => ({ r, i })).filter(({ r }) => o.level >= r.level && o.level <= (r.tall ?? r.level) && sidesOf(r).some(s => sameLine(s, o) && mid > s.a && mid < s.b)).map(q => q.i);
            for (const a of both) for (const c of both) if (a !== c) (o.kind === 'door' || o.kind === 'glassdoor' || o.kind === 'lift' ? doors : wide).push([a, c]);
        }
        for (const st of plan.stairs) {
            const p = offStair(st, -0.4, 0), q = offStair(st, stairRun(st) + 0.4, 0);
            const a = this.roomAt(plan, st.level, p.x, p.z), c = this.roomAt(plan, st.level + 1, q.x, q.z);
            if (a >= 0 && c >= 0) wide.push([a, c], [c, a]);
        }
        return plan.rooms.map((_, i) => {
            const spread = (from: Set<number>) => { for (let grown = true; grown;) { grown = false; for (const [a, c] of wide) if (from.has(a) && !from.has(c)) { from.add(c); grown = true; } } return from; };
            const here = spread(new Set([i]));
            for (const [a, c] of doors) if (here.has(a)) here.add(c);
            return here;
        });
    }

    private roomAt(plan: HomePlan, level: number, x: number, z: number): number {
        return plan.rooms.findIndex(r => r.level === level && x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);
    }

    // ---- the doors: each hangs on its hinge and swings away from you ----
    private hangDoors(plan: HomePlan, entity: pc.Entity, add: (m: MeshBuilder, material: pc.Material, shadows: boolean, to?: pc.Entity) => void): HomeDoor[] {
        const doors: HomeDoor[] = [];
        for (const o of plan.openings) {
            if (o.kind !== 'door' && o.kind !== 'glassdoor' && o.kind !== 'lift') continue;
            const y = plan.levels[o.level].y, whole = o.to - o.from, two = o.kind === 'lift' || whole > 1.3;
            const w = (two ? whole / 2 : whole) - 0.008, h = o.high - 0.012;
            const leaves: Leaf[] = [];
            for (const end of two ? [0, 1] : [0]) {
                const wood = new MeshBuilder(), pane = new MeshBuilder();
                if (o.kind === 'door') {
                    const tone: [number, number, number] = [142, 96, 58];
                    for (let k = 0; k < 5; k++) block(w * k / 5 + 0.002, 0.008, -0.02, w * (k + 1) / 5 - 0.002, h, 0.02, vary(tone, 0.06), wood);
                    for (const yy of [0.18, 1.0, h - 0.24]) block(0.02, yy, -0.032, w - 0.02, yy + 0.11, 0.032, shade(tone, 0.86), wood);
                } else if (o.kind === 'glassdoor') {
                    for (const [x0, x1, y0, y1] of [[0, 0.08, 0.008, h], [w - 0.08, w, 0.008, h], [0.08, w - 0.08, 0.008, 0.2], [0.08, w - 0.08, h - 0.09, h]]) block(x0, y0, -0.025, x1, y1, 0.025, FRAME_DARK, wood);
                    block(0.08, 0.2, -0.004, w - 0.08, h - 0.09, 0.004, [255, 255, 255], pane);
                } else {
                    block(0, 0.008, -0.02, w + 0.006, h, 0.02, [150, 146, 138], wood);
                    block(w - 0.03, 0.3, 0.02, w - 0.02, h - 0.3, 0.024, [96, 92, 86], wood);
                }
                if (o.kind !== 'lift') for (const s of [-1, 1]) {          // the handle
                    block(w - 0.1, 0.98, s * 0.025 - 0.008, w - 0.05, 1.14, s * 0.025 + 0.008 + s * 0.01, IRON, wood);
                    block(w - 0.17, 1.05, s * 0.07 - 0.009, w - 0.06, 1.07, s * 0.07 + 0.009, IRON, wood);
                    block(w - 0.08, 1.05, Math.min(0, s * 0.07), w - 0.062, 1.07, Math.max(0, s * 0.07), IRON, wood);
                }
                const leaf = new pc.Entity('Home Door');
                add(wood, this.woodMaterial, true, leaf);
                add(pane, this.glassMaterial, false, leaf);
                const s = end ? o.to - 0.004 : o.from + 0.004;
                const [x, z] = o.axis === 'x' ? [s, o.at] : [o.at, s];
                leaf.setLocalPosition(x, y, z);
                const base = (o.axis === 'x' ? 0 : -90) + (end ? 180 : 0);
                leaf.setLocalEulerAngles(0, base, 0);
                entity.addChild(leaf);
                leaves.push({ entity: leaf, base, sign: end ? -1 : 1, slide: w * 0.94, x, z });
            }
            const mid = (o.from + o.to) / 2;
            doors.push({ opening: o, x: o.axis === 'x' ? mid : o.at, z: o.axis === 'x' ? o.at : mid, leaves, open: 0, way: 1 });
        }
        return doors;
    }

    private moveDoors(r: Home, me: { x: number; z: number }, dt: number) {
        for (const d of r.doors) {
            const o = d.opening;
            const same = r.stair ? r.stair.level === o.level || r.stair.level + 1 === o.level : r.level === o.level;
            const away = Math.hypot(me.x - d.x, me.z - d.z), wide = (o.to - o.from) / 2;
            const shut = o.kind === 'lift' && r.lift.way !== 'still';
            const want = same && !shut && away < (d.open > 0.02 ? 2.5 : 1.0 + wide) ? 1 : 0;
            if (want && d.open < 0.02) d.way = (o.axis === 'x' ? me.z < d.z : me.x < d.x) ? 1 : -1;      // (away from you)
            const before = d.open;
            d.open += Math.sign(want - d.open) * Math.min(Math.abs(want - d.open), dt * 2.6);
            if (d.open === before) continue;
            const eased = d.open * d.open * (3 - 2 * d.open);
            for (const leaf of d.leaves) {
                if (o.kind === 'lift') {
                    // (slides aside, into the wall)
                    const by = -leaf.sign * leaf.slide * eased;
                    leaf.entity.setLocalPosition(leaf.x + (o.axis === 'x' ? by : 0), leaf.entity.getLocalPosition().y, leaf.z + (o.axis === 'z' ? by : 0));
                } else {
                    const swing = 96 * eased * d.way * leaf.sign * (o.axis === 'x' ? -1 : 1);
                    leaf.entity.setLocalEulerAngles(0, leaf.base + swing, 0);
                }
            }
        }
    }

    // ---------- your decorations (homeStyle.ts) ----------
    // Each goes to the first free spot in the home's living rooms: against
    // a wall, clear of doors, windows, stairs and the furniture
    private decorate(plan: HomePlan, shell: Shell, look: ReturnType<typeof homeLook>, floors: { solids: Footprint[] }[]) {
        const rooms = plan.rooms.filter(r => r.decor).sort((a, c) => a.decor! - c.decor!);
        const used: { level: number; axis: string; at: number; a: number; b: number }[] = [];
        const taken = (r: RoomSpec, f: Footprint, room = 0.1) => floors[r.level].solids.some(s => f.x1 > s.x0 - room && f.x0 < s.x1 + room && f.z1 > s.z0 - room && f.z0 < s.z1 + room)
            || plan.stairs.some(st => (st.level === r.level || st.level + 1 === r.level) && f.x1 > st.x0 - 0.9 && f.x0 < st.x1 + 0.9 && f.z1 > st.z0 - 0.9 && f.z0 < st.z1 + 0.9)
            || plan.openings.some(o => {
                if (o.level !== r.level || !PASSABLE.includes(o.kind)) return false;
                const [x0, x1, z0, z1] = o.axis === 'x' ? [o.from, o.to, o.at - 1.1, o.at + 1.1] : [o.at - 1.1, o.at + 1.1, o.from, o.to];
                return f.x1 > x0 - 0.1 && f.x0 < x1 + 0.1 && f.z1 > z0 && f.z0 < z1;
            }) || (plan.exit.level === r.level && Math.hypot((f.x0 + f.x1) / 2 - plan.exit.x, (f.z0 + f.z1) / 2 - plan.exit.z) < 1.4);
        const onFloor = (w: number, d: number, tall: number, build: (ceiling: number) => void) => {
            for (const r of rooms) {
                const y = plan.levels[r.level].y, g = THICK + 0.06;
                const spots: { x: number; z: number; deg: number; corner: number }[] = [];
                const corner = (x: number, z: number) => Math.min(...[r.x0, r.x1].flatMap(cx => [r.z0, r.z1].map(cz => Math.hypot(x - cx, z - cz))));
                for (let t = 0; t <= 1.001; t += 0.05) {
                    const x = r.x0 + w / 2 + g + (r.x1 - r.x0 - w - g * 2) * t, z = r.z0 + d / 2 + g + (r.z1 - r.z0 - d - g * 2) * t;
                    for (const [sx, sz, deg] of [[x, r.z1 - d / 2 - g, 180], [x, r.z0 + d / 2 + g, 0], [r.x0 + d / 2 + g, z, 90], [r.x1 - d / 2 - g, z, -90]]) spots.push({ x: sx, z: sz, deg, corner: corner(sx, sz) });
                }
                spots.sort((p, q) => p.corner - q.corner);
                for (const s of spots) {
                    const across = Math.abs(s.deg) === 90, hw = (across ? d : w) / 2, hd = (across ? w : d) / 2;
                    const f = { x0: s.x - hw, x1: s.x + hw, z0: s.z - hd, z1: s.z + hd };
                    const room = Math.min(shell.ceiling(r, f.x0, s.z), shell.ceiling(r, f.x1, s.z), shell.ceiling(r, s.x, f.z0), shell.ceiling(r, s.x, f.z1)) - y;
                    if (room < tall || taken(r, f)) continue;
                    parts.onLevel(r.level, y);
                    place(s.x, s.z, s.deg, w, d, () => build(room));
                    return;
                }
            }
        };
        const onWall = (w: number, build: () => void) => {
            for (const r of rooms) for (const side of sidesOf(r)) for (let k = 0; k < 15; k++) {
                const t = 0.5 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.06;      // (from the middle outwards)
                const c = side.a + (side.b - side.a) * t, a0 = c - w / 2 - 0.12, a1 = c + w / 2 + 0.12;
                if (a0 < side.a + THICK || a1 > side.b - THICK) continue;
                if (shell.openings(r, side).some(o => a1 > o.from - 0.1 && a0 < o.to + 0.1)) continue;
                if (used.some(u => u.level === r.level && sameLine(u, side) && a1 > u.a && a0 < u.b)) continue;
                const high = side.axis === 'x' ? Math.min(shell.ceiling(r, a0, side.at), shell.ceiling(r, a1, side.at)) : Math.min(shell.ceiling(r, side.at, a0), shell.ceiling(r, side.at, a1));
                if (high - plan.levels[r.level].y < 2.25) continue;
                const n = side.n, near = side.at + n * THICK, deep = side.at + n * 0.5;
                const f = side.axis === 'x' ? { x0: a0, x1: a1, z0: Math.min(near, deep), z1: Math.max(near, deep) } : { x0: Math.min(near, deep), x1: Math.max(near, deep), z0: a0, z1: a1 };
                if (taken(r, f, 0)) continue;
                used.push({ level: r.level, axis: side.axis, at: side.at, a: a0, b: a1 });
                parts.onLevel(r.level, plan.levels[r.level].y);
                const deg = side.axis === 'x' ? (n > 0 ? 0 : 180) : n > 0 ? 90 : -90, at = side.at + n * (THICK + 0.01);
                place(side.axis === 'x' ? c : at, side.axis === 'x' ? at : c, deg, w, 0.1, build, false);
                return;
            }
        };
        const framed: { m: pc.Mat4; x: number; y: number; w: number; h: number; picture: string }[] = [];
        if (shows(look, 'trophies')) {
            const cups: [number, number, number][] = [];
            for (const want of [1, 2, 3]) for (const r of Object.values(career.races)) if (r.place === want) cups.push(want === 1 ? GOLD : want === 2 ? SILVER : BRONZE);
            onWall(1.3, () => parts.trophyShelf(cups));
        }
        if (shows(look, 'photos')) {
            const pictures = photoThumbs().slice(0, 6);
            const width = pictures.length >= 3 ? 1.7 : pictures.length * 0.54 + 0.2;
            if (pictures.length) onWall(width, () => {
                // (where the frames are: for the pictures, added after)
                const m = parts.b.transform!.clone();
                for (const [i, f] of parts.photoFrames(pictures.length).entries()) framed.push({ m, x: f.x, y: f.y, w: f.w, h: f.h, picture: pictures[i].picture });
            });
        }
        if (shows(look, 'skis')) onWall(0.95, () => parts.skiWall(hexToRgb(settings.outfit.skis)));
        if (shows(look, 'tree')) onFloor(1.1, 1.1, 1.9, room => parts.christmasTree(room));
        if (shows(look, 'telescope')) onFloor(0.7, 0.8, 1.5, () => parts.telescope());
        if (shows(look, 'plants')) { onFloor(0.4, 0.4, 1.3, () => parts.plant(true)); onFloor(0.35, 0.35, 1, () => parts.plant(false)); }
        if (shows(look, 'lanterns')) { onFloor(0.25, 0.25, 0.6, () => parts.lantern()); onFloor(0.25, 0.25, 0.6, () => parts.lantern()); }
        return framed;
    }

    // Your photos in their frames (each its own picture, loaded from the
    // photo book): a flat card in front of the frame's mount
    private hangPhotos(framed: { m: pc.Mat4; x: number; y: number; w: number; h: number; picture: string }[], entity: pc.Entity) {
        const photos: Home['photos'] = [];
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
            const entry: Home['photos'][number] = { material, texture: null, gone: false };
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
        return photos;
    }

    // ---------- moving about ----------
    private local(x: number, z: number): { x: number; z: number } {
        const r = this.room!;
        const dx = x - r.ox, dz = z - r.oz;
        return { x: dx * r.rx + dz * r.rz, z: dx * r.fx + dz * r.fz };
    }

    private walk(dt: number, input: PlayerInput) {
        const r = this.room;
        if (!r) return;
        const turning = (input.left ? 1 : 0) - (input.right ? 1 : 0);
        player.heading += turning * TURN * dt;
        player.heading = ((player.heading % 360) + 540) % 360 - 180;
        const forward = (input.accelerate ? 1 : 0) - (input.brake ? 0.6 : 0);
        const pace = (input.grab && forward > 0 ? STRIDE : WALK) * (r.stair ? 0.8 : 1);
        player.walkSpeed += (forward * pace - player.walkSpeed) * Math.min(1, dt * 7);
        const h = player.heading * Math.PI / 180;
        // (in small steps: never through a wall, even on a slow computer)
        const far = player.walkSpeed * dt, steps = Math.max(1, Math.ceil(Math.abs(far) / 0.08));
        const dx = Math.sin(h) * far / steps, dz = Math.cos(h) * far / steps;
        const go = { x: dx * r.rx + dz * r.rz, z: dx * r.fx + dz * r.fz };
        const here = this.local(player.x, player.z);
        for (let i = 0; i < steps; i++) this.step(r, here, go);
        player.x = r.ox + r.rx * here.x + r.fx * here.z;
        player.z = r.oz + r.rz * here.x + r.fz * here.z;
        this.settle(dt);
        player.groundVerticalSpeed = 0;
        player.speed = Math.abs(player.walkSpeed);
        player.walkCycle += player.walkSpeed * dt / 1.35;
    }

    private step(r: Home, here: { x: number; z: number }, go: { x: number; z: number }) {
        here.x += go.x; here.z += go.z;
        // on a stair: along it, between its sides
        const stepOn = (st: Stair) => {
            const p = onStair(st, here.x, here.z), [wx, wz] = stairWay(st), along = go.x * wx + go.z * wz, run = stairRun(st);
            if (Math.abs(p.q) > stairWidth(st) / 2 - 0.02) return false;
            return r.level === st.level ? along > 0 && p.s > -BODY - 0.03 && p.s < 0.5 : r.level === st.level + 1 && along < 0 && p.s < run + BODY + 0.03 && p.s > run - 0.5;
        };
        r.stair ??= r.plan.stairs.find(stepOn) ?? null;
        if (r.stair) {
            const st = r.stair, p = onStair(st, here.x, here.z), most = Math.max(0.05, stairWidth(st) / 2 - BODY + 0.06);
            const q = Math.max(-most, Math.min(most, p.q));
            const back = offStair(st, p.s, p.q + Math.sign(q - p.q) * Math.min(Math.abs(q - p.q), 0.04));
            here.x = back.x; here.z = back.z;
            if (p.s < -BODY - 0.05) { r.level = st.level; r.stair = null; }
            else if (p.s > stairRun(st) + BODY + 0.05) { r.level = st.level + 1; r.stair = null; }
            else return;
        }
        // the walls and the furniture: step back out of them
        const shut = r.doors.filter(d => d.opening.kind === 'lift' && d.opening.level === r.level && d.open < 0.7).map(d => ({ x0: d.opening.from, x1: d.opening.to, z0: d.opening.at - THICK, z1: d.opening.at + THICK }));
        for (let pass = 0; pass < 2; pass++) for (const s of shut.length ? [...r.solids[r.level], ...shut] : r.solids[r.level]) {
            if (here.x > s.x0 - BODY && here.x < s.x1 + BODY && here.z > s.z0 - BODY && here.z < s.z1 + BODY) {
                const out = [here.x - (s.x0 - BODY), (s.x1 + BODY) - here.x, here.z - (s.z0 - BODY), (s.z1 + BODY) - here.z];
                const least = out.indexOf(Math.min(...out));
                if (least === 0) here.x = s.x0 - BODY;
                else if (least === 1) here.x = s.x1 + BODY;
                else if (least === 2) here.z = s.z0 - BODY;
                else here.z = s.z1 + BODY;
            }
        }
        // (and the helicopter, when you're up there with it)
        if (r.plan.rooms.some(q => q.pad && q.level === r.level)) for (const c of this.helicopter()) {
            const p = this.local(c.x, c.z), dx = here.x - p.x, dz = here.z - p.z, d = Math.hypot(dx, dz) || 1, least = c.r + BODY;
            if (d < least) { here.x = p.x + dx / d * least; here.z = p.z + dz / d * least; }
        }
    }

    // Your height, the room you're in, the lamps that are on
    private settle(dt: number) {
        const r = this.room!;
        const me = this.local(player.x, player.z), levels = r.plan.levels;
        let y = levels[r.level].y, on = r.level;
        if (r.stair) {
            const low = levels[r.stair.level].y, high = levels[r.stair.level + 1].y;
            const t = Math.max(0, Math.min(1, onStair(r.stair, me.x, me.z).s / stairRun(r.stair)));
            y = low + (high - low) * t;
            on = r.stair.level + (t > 0.5 ? 1 : 0);
        }
        player.y = r.base + y;
        const at = this.roomAt(r.plan, on, me.x, me.z);
        if (at >= 0 && at !== r.at) {
            r.at = at;
            // (out on a balcony the snow falls on you)
            setSnowfallIndoors(!r.plan.rooms[at].outdoor);
        }
        const seen = r.near[r.at];
        for (const l of r.lamps) {
            const want = !seen || l.room < 0 || seen.has(l.room) ? 1 : 0;
            l.lit += (want - l.lit) * (dt >= 1 ? 1 : Math.min(1, dt * 5));
            if (!l.fire) l.entity.light!.intensity = l.bright * l.lit;
            l.entity.enabled = l.lit > 0.02;
        }
    }

    // The camera: close behind you, clear of the walls and the tall
    // furniture. No room behind you (your back to a wall): it comes in
    // until it looks out of your own eyes (camera.ts hides your body then)
    private view(position: pc.Vec3, target: pc.Vec3): boolean {
        const r = this.room;
        if (!r) return false;
        const h = player.heading * Math.PI / 180;
        const sin = Math.sin(h), cos = Math.cos(h);
        const me = this.local(player.x, player.z);
        let level = r.level, climb = 0;
        if (r.stair) {
            const [wx, wz] = stairWay(r.stair), levels = r.plan.levels;
            const way = (sin * r.rx + cos * r.rz) * wx + (sin * r.fx + cos * r.fz) * wz;
            climb = way * (levels[r.stair.level + 1].y - levels[r.stair.level].y) / stairRun(r.stair);
            level = r.stair.level + (onStair(r.stair, me.x, me.z).s / stairRun(r.stair) > 0.5 ? 1 : 0);
        }
        const shut = r.doors.filter(d => d.opening.level === level && d.open < 0.4).map(d => d.opening.axis === 'x'
            ? { x0: d.opening.from, x1: d.opening.to, z0: d.opening.at - 0.03, z1: d.opening.at + 0.03 } : { x0: d.opening.at - 0.03, x1: d.opening.at + 0.03, z0: d.opening.from, z1: d.opening.to });
        const blocked = r.stair ? r.talls[level].filter(s => !(s.x0 >= r.stair!.x0 - 0.01 && s.x1 <= r.stair!.x1 + 0.01 && s.z0 >= r.stair!.z0 - 0.01 && s.z1 <= r.stair!.z1 + 0.01)) : r.talls[level];
        const heli = r.plan.rooms[r.at]?.pad ? this.helicopter().map(c => ({ ...this.local(c.x, c.z), r: c.r })) : [];
        const free = (p: { x: number; z: number }) => {
            if (heli.some(c => Math.hypot(p.x - c.x, p.z - c.z) < c.r + CAMERA_GAP)) return false;
            for (const list of [blocked, shut]) for (const s of list) if (p.x > s.x0 - CAMERA_GAP && p.x < s.x1 + CAMERA_GAP && p.z > s.z0 - CAMERA_GAP && p.z < s.z1 + CAMERA_GAP) return false;
            return true;
        };
        let back = 0;
        while (back < CAMERA_BACK && free(this.local(player.x - sin * (back + 0.05), player.z - cos * (back + 0.05)))) back += 0.05;
        const behind = Math.max(0, Math.min(1, (back - 0.5) / 0.6));        // 0: your own eyes, 1: behind you
        const from = back * behind - 0.1 * (1 - behind), to = 1.6 + 1.4 * (1 - behind);
        // (under the slope of a roof: below it, where the camera is)
        const eye = this.local(player.x - sin * from, player.z - cos * from);
        const spec = r.plan.rooms[this.roomAt(r.plan, level, eye.x, eye.z)] ?? r.plan.rooms[r.at];
        const roof = !spec || spec.outdoor ? Infinity : r.base + ceilingOf(r.plan.levels[spec.tall ?? spec.level], eye.x, eye.z);
        position.set(player.x - sin * from, Math.min(player.y + 1.68 + 0.17 * behind, Math.max(roof - 0.28, player.y + 1.15)), player.z - cos * from);
        target.set(player.x + sin * to, player.y + 1.2 + 0.2 * (1 - behind) + climb * 0.9, player.z + cos * to);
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
        if (!r.plan.rooms.some(q => me.x > q.x0 - 2 && me.x < q.x1 + 2 && me.z > q.z0 - 2 && me.z < q.z1 + 2)) {
            this.close(false);
            return;
        }

        this.moveDoors(r, me, dt);
        // the fires flicker
        const t = this.time;
        const flicker = 0.85 + 0.15 * Math.sin(t * 13) * Math.sin(t * 7.3 + 1) + 0.08 * Math.random();
        for (const f of r.fires) f.entity.setLocalScale(f.size, f.size * flicker, f.size);
        for (const l of r.lamps) if (l.fire) l.entity.light!.intensity = l.bright * l.lit * flicker;

        // your own lift: a short ride, then its doors slide open
        if (r.lift.way !== 'still') {
            r.lift.t += dt;
            if (r.lift.way === 'up') {
                this.showHint(r.plan.lift!);
                if (r.lift.t > 2.6) r.lift = { way: 'still', t: 0 };
            } else {
                this.showHint('GOING DOWN');
                if (r.lift.t > 1.1 && !this.fading) this.fade(() => this.close(true));
            }
            return;
        }
        if (this.fading) return;

        const { exit, beds } = r.plan;
        const atDoor = !r.stair && r.level === exit.level && Math.hypot(me.x - exit.x, me.z - exit.z) < (r.plan.lift ? 0.95 : 1.15);
        const atBed = !r.stair && beds.some(bed => bed.level === r.level && Math.hypot(me.x - bed.x, me.z - bed.z) < 1.9);
        const here = r.plan.rooms[r.at]?.name ?? r.site.property.name;
        // (up by the helicopter, its own hint is there)
        this.showHint(this.onPad ? '' : atDoor ? exit.text : atBed ? `${here.toUpperCase()} · E: SLEEP UNTIL MORNING` : `${here.toUpperCase()} · O: ITS PAGE`);

        if (keys.enter && atDoor) {
            if (r.plan.lift) r.lift = { way: 'down', t: 0 };
            else this.fade(() => this.close(true));
        } else if (keys.e && atBed) this.fade(() => {
            const now = clockMinutes();
            // (the studio: a moment before eight, so the church bells wake you)
            setClock(8 * 60 - (r.plan.bells ? 0.2 : 0));
            const good = now > 20 * 60 || now < 6 * 60 ? 'GOOD NIGHT ... GOOD MORNING! 8:00' : 'A LONG NAP ... GOOD MORNING! 8:00';
            showTrick(r.plan.bells ? `${good}\nTHE CHURCH BELLS WAKE YOU` : good, 3);
        });
        else if (keys.o) openProperty(r.site.property.id);
    }

    private showHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }

    private teardown(r: Home) {
        r.entity.destroy();                 // (with its doors, lamps and fires)
        for (const p of r.photos) { p.gone = true; p.material.destroy(); p.texture?.destroy(); }
        this.room = null;
    }

    // Its look changed (homeStyle.ts): built again round you
    private refresh(propertyId: string) {
        const r = this.room;
        if (!r || r.site.property.id !== propertyId) return;
        const keep = { x: player.x, z: player.z, heading: player.heading, level: r.level, stair: r.stair, wasOnFoot: r.wasOnFoot };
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
                x: p.x, z: p.z, y: this.surfaceHeight(p.x, p.z), heading: p.heading + 180, speed: 0, walkSpeed: 0,
                onFoot: r.plan.skisOn ? false : r.wasOnFoot
            });
            snapCamera();
        }
    }
}
