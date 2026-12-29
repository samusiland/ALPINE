import * as pc from 'playcanvas';
import type { RGB } from '../meshBuilder';
import type { Point } from './types.ts';
import { PAD_CABINET, PAD_HALF, PAD_SOCK } from './roofHelipad.ts';
import {
    bed, bookshelf, chair, coffeeTable, cowbell, b, barCounter, DUVET_A, DUVET_B, fireplace, kitchen, lamp, mirrorPlaces, nightstand, painting, pendant, place,
    block, BEAM, rug, skiRack, sofa, tableWithChairs, woodStove, diningTable
} from './homeParts.ts';
import {
    bathtub, bedsideRug, bootWarmer, bunkBed, chandelier, cheeseShelf, coatRack, cornerBench, desk, fireBowl, firTub, grandPiano, hotTub, kitchenIsland,
    liftPlate, logStack, lounger, parasol, poolTable, saunaBenches, saunaStove, shower, steelKitchen, television, terraceTable, toilet, wardrobe,
    washstand, windowSeat, wineRack
} from './homeFittings.ts';

// --------------------------------------------------
// THE FLOOR PLANS OF YOUR HOMES
// One for each of the eight properties, each laid out to be what its
// description says: how many floors, which rooms, where the doors,
// windows and stairs are, and what stands in every room.
//
// Directions in a plan: x across, z in from the building's front door,
// in metres; heights from the floor of that storey. The rooms' edges are
// the middle of the walls between them. homeInterior.ts builds it.
// --------------------------------------------------

export type WallLook = 'boards' | 'dark' | 'stone' | 'tiles' | 'plaster' | 'sauna' | 'metal';
export type FloorLook = 'boards' | 'tiles' | 'stone' | 'deck' | 'metal' | 'sauna';

export interface RoomSpec {
    name: string;
    level: number;
    x0: number; x1: number; z0: number; z1: number;
    wall?: WallLook;
    floor?: FloorLook;
    outdoor?: boolean;              // a balcony or a terrace
    pad?: boolean;                  // the helipad: its deck and net are always there (roofHelipad.ts)
    tall?: number;                  // open right up to the roof of this storey
    lamps?: [number, number][];
    lampLess?: boolean;             // (the light is there, without a hanging lamp)
    decor?: number;                 // your decorations go here first (1 before 2)
}

// In a wall. `axis`: the way the wall runs; `at`: where it stands
export interface Opening {
    kind: 'door' | 'glassdoor' | 'lift' | 'gap' | 'open' | 'rail' | 'window' | 'glass';
    level: number;
    axis: 'x' | 'z';
    at: number;
    from: number; to: number;
    low: number; high: number;      // (high 'to the roof': ROOF)
}
export const ROOF = 90;

export interface Stair {
    level: number;                  // the storey it goes up from
    x0: number; x1: number; z0: number; z1: number;
    up: '+x' | '-x' | '+z' | '-z';
    look: 'wood' | 'glass' | 'stone';
    hole: boolean;                  // through the floor above (or up to a gallery's edge)
    rails: ('low' | 'high')[];      // its open sides (the low or high x, or z)
}

export interface Level {
    y: number;
    height: number;
    roof?: { axis: 'x' | 'z'; x0: number; x1: number; z0: number; z1: number; eave: number; ridge: number };    // a sloping ceiling right under the roof
    facade: 'stone' | 'larch' | 'white';
}

export interface Fire { level: number; x: number; y: number; z: number; size: number }

export interface HomePlan {
    levels: Level[];
    rooms: RoomSpec[];
    openings: Opening[];
    stairs: Stair[];
    rail: 'wood' | 'glass';
    start: { level: number; x: number; z: number; heading: number };       // where you come in (0: facing in, +z)
    exit: { level: number; x: number; z: number; text: string };
    frontDoor?: { level: number; axis: 'x' | 'z'; at: number; middle: number; inward: 1 | -1 };    // drawn on the wall
    beds: { level: number; x: number; z: number }[];
    fires: Fire[];
    lift?: string;                  // what the lift says
    // How high the lowest floor is: above the highest ground under it, or
    // measured down from the top of the building's walls
    above?: number;
    belowTop?: number;
    margin: { x0: number; x1: number; z0: number; z1: number; top: number };    // how much of the real building round it isn't drawn
    furnish: (level: number, h: number) => void;
    skisOn?: boolean;               // out of the door and onto your skis
    bells?: boolean;                // the church bells wake you
    annex?: { x0: number; x1: number; z0: number; z1: number };      // the rest of the building's top floor, under a flat roof
    ownFrame?: boolean;             // not by the front door: in the building's biggest rectangle, looking at the Matterhorn
}

// ---------- shorthand ----------

const DOOR = 2.05;
const door = (level: number, axis: 'x' | 'z', at: number, middle: number, w = 0.95): Opening => ({ kind: 'door', level, axis, at, from: middle - w / 2, to: middle + w / 2, low: 0, high: DOOR });
const glassDoor = (level: number, axis: 'x' | 'z', at: number, middle: number, w = 1.05, high = DOOR + 0.05): Opening => ({ kind: 'glassdoor', level, axis, at, from: middle - w / 2, to: middle + w / 2, low: 0, high });
const open = (level: number, axis: 'x' | 'z', at: number, from: number, to: number, high = ROOF): Opening => ({ kind: 'open', level, axis, at, from, to, low: 0, high });
const gap = (level: number, axis: 'x' | 'z', at: number, from: number, to: number): Opening => ({ kind: 'gap', level, axis, at, from, to, low: 0, high: ROOF });
const rail = (level: number, axis: 'x' | 'z', at: number, from: number, to: number): Opening => ({ kind: 'rail', level, axis, at, from, to, low: 0, high: ROOF });
const win = (level: number, axis: 'x' | 'z', at: number, middle: number, w = 1.1, low = 0.85, high = 2.05): Opening => ({ kind: 'window', level, axis, at, from: middle - w / 2, to: middle + w / 2, low, high });
const glass = (level: number, axis: 'x' | 'z', at: number, from: number, to: number, panes: number, high: number, low = 0.12): Opening[] =>
    Array.from({ length: panes }, (_, i) => ({ kind: 'glass' as const, level, axis, at, from: from + (to - from) * i / panes + 0.05, to: from + (to - from) * (i + 1) / panes - 0.05, low, high }));

const W = 0.09;                     // (furniture stands this far from the middle of a wall)
const onWall = (x: number, z: number, deg: number, build: () => void) => place(x, z, deg, 0.1, 0.1, build, false);
const loose = (x: number, z: number, deg: number, build: () => void) => place(x, z, deg, 0.1, 0.1, build, false);

// A made bed with a nightstand on one or both sides, its head to the wall
function bedPlace(x: number, z: number, deg: number, width = 1.6, sides: number[] = [-1, 1]) {
    // (x, z: the middle of the head end, on the wall)
    const a = deg * Math.PI / 180, fx = Math.sin(a), fz = Math.cos(a), rx = Math.cos(a), rz = -Math.sin(a);
    place(x + fx * (1.12 + W), z + fz * (1.12 + W), deg, width + 0.1, 2.2, () => bed(width));
    for (const s of sides) place(x + rx * s * (width / 2 + 0.32) + fx * (0.2 + W), z + rz * s * (width / 2 + 0.32) + fz * (0.2 + W), deg, 0.45, 0.4, () => nightstand());
}

// Sofa, rug and low table before a fire or a view. (x, z): the middle of the rug, deg: the way the sofa looks
function sitting(x: number, z: number, deg: number, width: number, gapTo = 1.35) {
    const a = deg * Math.PI / 180, fx = Math.sin(a), fz = Math.cos(a);
    loose(x, z, deg, () => rug(width + 0.9, 2.1));
    place(x, z, deg, 1.15, 0.65, () => coffeeTable());
    place(x - fx * gapTo, z - fz * gapTo, deg, width, 0.95, () => sofa(width));
}

function hangingLamps(level: number, plan: { rooms: RoomSpec[] }, h: (room: RoomSpec, x: number, z: number) => number) {
    for (const r of plan.rooms) {
        if (r.level !== level || r.outdoor || r.lampLess) continue;
        for (const [x, z] of r.lamps ?? []) {
            const top = h(r, x, z);
            loose(x, z, 0, () => pendant(Math.min(top - 0.75, 2.3), top));
        }
    }
}
export { hangingLamps };

// ---------- 1. STUDIO FLAT ----------
// "One room with a sleeping corner, a tiny kitchen and a balcony over
// the street", under the roof: the ceiling slopes down on both sides

function studio(): HomePlan {
    return {
        levels: [{ y: 0, height: 2.4, roof: { axis: 'x', x0: -2.9, x1: 2.9, z0: 0.3, z1: 7.2, eave: 1.55, ridge: 3.0 }, facade: 'larch' }],
        rooms: [
            { name: 'Studio', level: 0, x0: -2.9, x1: 2.9, z0: 0.3, z1: 5.4, lamps: [[0.4, 2.6]], decor: 1 },
            { name: 'Entrance', level: 0, x0: -0.6, x1: 2.9, z0: 5.4, z1: 7.2, lamps: [[0.6, 6.3]], lampLess: true, decor: 2 },
            { name: 'Bathroom', level: 0, x0: -2.9, x1: -0.6, z0: 5.4, z1: 7.2, wall: 'tiles', floor: 'tiles', lamps: [[-1.4, 6.3]], lampLess: true },
            { name: 'Balcony over the street', level: 0, x0: -2.2, x1: 2.2, z0: -1.25, z1: 0.3, outdoor: true, floor: 'deck' }
        ],
        openings: [
            open(0, 'x', 5.4, -0.2, 1.4, 2.2), door(0, 'z', -0.6, 6.55, 0.85),
            glassDoor(0, 'x', 0.3, 0, 1.0), win(0, 'x', 0.3, -1.35, 1.1, 0.75, 1.9), win(0, 'x', 0.3, 1.35, 1.1, 0.75, 1.9)
        ],
        stairs: [], rail: 'wood',
        start: { level: 0, x: 0.6, z: 6.3, heading: 180 },
        exit: { level: 0, x: 0.6, z: 6.7, text: 'ENTER: DOWN THE STAIRS AND OUT' },
        frontDoor: { level: 0, axis: 'x', at: 7.2, middle: 0.6, inward: -1 },
        beds: [{ level: 0, x: -1.7, z: 4.2 }], fires: [],
        belowTop: 2.2, bells: true,
        margin: { x0: 0.6, x1: 0.6, z0: 1.8, z1: 0.6, top: 12 },
        furnish() {
            // the sleeping corner under the slope, a curtain rail round it
            bedPlace(-1.9, 5.4, 180, 1.3, [-1]);
            place(-2.62, 2.35, 90, 1.0, 0.36, () => bookcaseLow());
            // the tiny kitchen under the other slope
            place(2.55, 3.95, -90, 1.9, 0.6, () => kitchenette());
            loose(0.2, 2.5, 0, () => rug(2.0, 1.5));
            place(1.95, 1.4, -90, 1.4, 0.95, () => sofa(1.4));
            place(-1.75, 1.2, 0, 0.8, 1.5, () => tableWithChairs(0.7, 0.7));
            place(2.4, 6.95, 180, 0.8, 0.3, () => coatRackSmall());
            onWall(-0.6 + W, 6.0, 90, () => cowbellAt(1.35));
            onWall(2.05, 5.4 - W, 180, () => painting(0.5, 0.36, 1.25));
            // the bathroom
            place(-1.15, 5.98, 0, 0.36, 0.6, () => toilet());
            place(-2.3, 6.68, 90, 0.85, 0.85, () => shower(0.85));
            place(-2.3, 5.8, 0, 0.6, 0.5, () => washbasin());
            // the balcony: a little table for the morning coffee
            place(1.3, -0.6, 90, 0.6, 1.2, () => bistro());
            place(-1.8, -0.85, 0, 0.5, 0.5, () => firTub(1.1));
        }
    };
}

// ---------- 2. RESTORED STADEL ----------
// A barn: one room up to the rafters, black old larch, a wood stove, and
// a steep stair up to a bed in the hayloft

function stadel(): HomePlan {
    return {
        levels: [
            { y: 0, height: 2.12, facade: 'larch' },
            { y: 2.3, height: 2.4, roof: { axis: 'x', x0: -2.85, x1: 2.85, z0: 0.3, z1: 8.2, eave: 1.25, ridge: 2.75 }, facade: 'larch' }
        ],
        rooms: [
            { name: 'The old barn', level: 0, x0: -2.85, x1: 2.85, z0: 0.3, z1: 4.5, wall: 'dark', tall: 1, lamps: [[-0.6, 2.5]], lampLess: true, decor: 1 },
            { name: 'Kitchen', level: 0, x0: -2.85, x1: 0.9, z0: 4.5, z1: 8.2, wall: 'dark', lamps: [[-1.3, 6.2]], decor: 2 },
            { name: 'Shower room', level: 0, x0: 0.9, x1: 2.85, z0: 4.5, z1: 8.2, wall: 'stone', floor: 'stone', lamps: [[1.9, 6.4]], lampLess: true },
            { name: 'The hayloft', level: 1, x0: -2.85, x1: 2.85, z0: 4.5, z1: 8.2, wall: 'dark', lamps: [[0, 6.4]], lampLess: true }
        ],
        openings: [
            open(0, 'x', 4.5, -2.75, 0.85, 2.12), door(0, 'z', 0.9, 5.2, 0.85),
            win(0, 'z', -2.85, 2.3, 0.9, 0.9, 1.8), win(0, 'z', 2.85, 1.2, 0.8, 0.9, 1.8), win(0, 'z', -2.85, 5.6, 0.7, 1.1, 1.75), win(0, 'z', 2.85, 7.3, 0.5, 1.3, 1.8),
            rail(1, 'x', 4.5, -2.85, 1.85), gap(1, 'x', 4.5, 1.85, 2.75), win(1, 'x', 8.2, 0, 0.9, 0.7, 1.6)
        ],
        stairs: [{ level: 0, x0: 1.85, x1: 2.75, z0: 1.9, z1: 4.5, up: '+z', look: 'wood', hole: false, rails: ['low'] }],
        rail: 'wood',
        start: { level: 0, x: 0, z: 1.0, heading: 0 },
        exit: { level: 0, x: 0, z: 0.8, text: 'ENTER: GO OUTSIDE' },
        frontDoor: { level: 0, axis: 'x', at: 0.3, middle: 0, inward: 1 },
        beds: [{ level: 1, x: -0.6, z: 7.0 }],
        fires: [{ level: 0, x: -2.3, y: 0.32, z: 3.72, size: 0.55 }],
        above: 0.5,
        margin: { x0: 1.2, x1: 1.2, z0: 1.2, z1: 1.2, top: 14 },
        furnish(level) {
            if (level === 0) {
                place(-2.35, 3.72, 90, 0.8, 0.8, () => woodStove(4.4));
                place(-2.55, 2.95, 90, 0.7, 0.4, () => logStack(0.66, 0.8));
                loose(-0.7, 2.7, 0, () => rug(1.7, 1.5));
                place(0.95, 2.75, -90, 1.5, 0.95, () => sofa(1.5));
                place(-2.45, 1.15, 90, 1.0, 0.5, () => skiRack());
                onWall(-1.4, 0.3 + W, 0, () => cowbellAt(1.6));
                onWall(-0.95, 0.3 + W, 0, () => cowbellAt(1.75));
                onWall(1.4, 0.3 + W, 0, () => painting(0.6, 0.42, 1.5));
                // the kitchen under the loft
                place(-1.7, 7.85, 180, 1.9, 0.6, () => kitchen(1.9, 2.1));
                place(-1.95, 5.75, 90, 1.0, 1.5, () => tableWithChairs(0.85, 0.75));
                place(0.45, 7.75, 180, 0.6, 0.5, () => logStack(0.5, 1.1));
                place(2.35, 7.7, -90, 0.85, 0.85, () => shower(0.85));
                place(1.4, 7.85, 180, 0.6, 0.5, () => washbasin());
                place(2.45, 6.4, -90, 0.36, 0.6, () => toilet());
            } else {
                bedPlace(-0.6, 8.2, 180, 1.5, [-1, 1]);
                loose(-0.6, 5.7, 0, () => bedsideRug(1.6, 0.8));
                place(1.9, 7.3, -90, 0.9, 0.45, () => chest());
            }
        }
    };
}

// ---------- 3. VILLAGE CHALET ----------
// "A stone ground floor, dark larch wood above, three bedrooms, a sauna
// in the cellar and a table on the balcony for the evening sun"

function villageChalet(): HomePlan {
    return {
        levels: [
            { y: 0, height: 2.35, facade: 'stone' },
            { y: 2.65, height: 2.5, facade: 'stone' },
            { y: 5.4, height: 2.5, roof: { axis: 'x', x0: -4.8, x1: 4.8, z0: 0.3, z1: 13.6, eave: 2.05, ridge: 3.6 }, facade: 'larch' }
        ],
        rooms: [
            // the cellar
            { name: 'Wine and ski cellar', level: 0, x0: -1.7, x1: 4.8, z0: 0.3, z1: 6.5, wall: 'stone', floor: 'stone', lamps: [[1.6, 3.4]] },
            { name: 'Spa', level: 0, x0: -4.8, x1: 4.8, z0: 6.5, z1: 11.6, wall: 'stone', floor: 'stone', lamps: [[-1.6, 9.2]], lampLess: true },
            { name: 'Sauna', level: 0, x0: 1.7, x1: 4.8, z0: 11.6, z1: 13.6, wall: 'sauna', floor: 'sauna', lamps: [[3.2, 12.4]], lampLess: true },
            // the ground floor
            { name: 'Hall', level: 1, x0: -1.7, x1: 2.4, z0: 0.3, z1: 6.5, wall: 'stone', floor: 'stone', lamps: [[1.0, 2.6]], decor: 3 },
            { name: 'Kitchen', level: 1, x0: -4.8, x1: -1.7, z0: 0.3, z1: 6.5, lamps: [[-3.0, 3.0]] },
            { name: 'Guest toilet', level: 1, x0: 2.4, x1: 4.8, z0: 0.3, z1: 2.6, wall: 'tiles', floor: 'tiles', lamps: [[3.6, 1.5]], lampLess: true },
            { name: 'Boot room', level: 1, x0: 2.4, x1: 4.8, z0: 2.6, z1: 6.5, wall: 'boards', floor: 'stone', lamps: [[3.6, 4.5]], lampLess: true },
            { name: 'Living room', level: 1, x0: -4.8, x1: 4.8, z0: 6.5, z1: 13.6, wall: 'stone', lamps: [[-2.6, 8.6], [2.3, 10.6]], decor: 1 },
            // under the roof
            { name: 'Landing', level: 2, x0: -1.7, x1: 1.2, z0: 0.3, z1: 7.6, wall: 'dark', lamps: [[0.3, 6.3]], lampLess: true, decor: 4 },
            { name: 'Stübli', level: 2, x0: -4.8, x1: -1.7, z0: 0.3, z1: 7.6, wall: 'dark', lamps: [[-3.0, 3.6]], decor: 2 },
            { name: 'First bedroom', level: 2, x0: -4.8, x1: 0, z0: 7.6, z1: 13.6, wall: 'dark', lamps: [[-1.6, 9.4]] },
            { name: 'Second bedroom', level: 2, x0: 0, x1: 4.8, z0: 7.6, z1: 13.6, wall: 'dark', lamps: [[1.6, 9.4]] },
            { name: 'Third bedroom', level: 2, x0: 1.2, x1: 4.8, z0: 2.9, z1: 7.6, wall: 'dark', lamps: [[2.4, 5.0]] },
            { name: 'Bathroom', level: 2, x0: 1.2, x1: 4.8, z0: 0.3, z1: 2.9, wall: 'tiles', floor: 'tiles', lamps: [[2.4, 1.7]], lampLess: true },
            { name: 'Evening sun balcony', level: 2, x0: -6.35, x1: -4.8, z0: 0.6, z1: 7.4, outdoor: true, floor: 'deck' }
        ],
        openings: [
            door(0, 'x', 6.5, 1.0), glassDoor(0, 'x', 11.6, 2.4, 0.8), ...glass(0, 'x', 11.6, 2.9, 4.6, 2, 2.1, 0.5),
            open(1, 'x', 6.5, -3.9, -2.6, 2.15), open(1, 'x', 6.5, -0.4, 1.4, 2.2), door(1, 'z', 2.4, 1.4, 0.85), door(1, 'z', 2.4, 4.6, 0.9),
            win(1, 'x', 0.3, -3.6, 1.0), win(1, 'z', -4.8, 2.0), win(1, 'z', -4.8, 4.6), win(1, 'z', 4.8, 1.5, 0.6, 1.2, 1.95), win(1, 'z', 4.8, 4.5, 0.9),
            win(1, 'z', -4.8, 8.2, 1.2), win(1, 'z', -4.8, 11.6, 1.2), win(1, 'z', 4.8, 8.0, 1.2), win(1, 'z', 4.8, 12.2, 1.2), win(1, 'x', 13.6, -3.4, 1.4), win(1, 'x', 13.6, 3.2, 1.4),
            door(2, 'z', -1.7, 6.6), door(2, 'x', 7.6, -0.95, 0.9), door(2, 'x', 7.6, 0.62, 0.9), door(2, 'z', 1.2, 6.6, 0.9), door(2, 'z', 1.2, 1.0, 0.85),
            glassDoor(2, 'z', -4.8, 4.0, 1.0, 1.93), win(2, 'z', -4.8, 2.0, 1.1, 0.7, 1.75), win(2, 'z', -4.8, 6.1, 1.1, 0.7, 1.75),
            win(2, 'x', 13.6, -1.9, 1.3), win(2, 'x', 13.6, 1.9, 1.3), win(2, 'x', 0.3, 0.4, 0.9), win(2, 'z', 4.8, 5.2, 1.1, 0.7, 1.75), win(2, 'x', 0.3, 2.6, 0.7, 1.2, 1.9)
        ],
        stairs: [
            { level: 0, x0: -1.6, x1: -0.6, z0: 1.45, z1: 5.15, up: '+z', look: 'stone', hole: true, rails: ['high'] },
            { level: 1, x0: -1.6, x1: -0.6, z0: 1.45, z1: 5.15, up: '+z', look: 'wood', hole: true, rails: ['high'] }
        ],
        rail: 'wood',
        start: { level: 1, x: 0.4, z: 1.1, heading: 0 },
        exit: { level: 1, x: 0.4, z: 0.8, text: 'ENTER: GO OUTSIDE' },
        frontDoor: { level: 1, axis: 'x', at: 0.3, middle: 0.4, inward: 1 },
        beds: [{ level: 2, x: -2.4, z: 11.9 }, { level: 2, x: 2.4, z: 11.9 }, { level: 2, x: 3.6, z: 4.2 }],
        fires: [{ level: 1, x: 0.5, y: 0.12, z: 13.0, size: 1 }],
        above: 0.1,
        margin: { x0: 1.85, x1: 1.2, z0: 1.5, z1: 1.4, top: 16 },
        furnish(level, h) {
            if (level === 0) {
                place(4.8 - W - 0.2, 2.2, -90, 2.6, 0.36, () => wineRack(2.6, 1.9));
                place(4.8 - W - 0.2, 4.9, -90, 1.6, 0.4, () => cheeseShelf(1.6));
                place(1.4, 0.3 + W + 0.18, 0, 1.9, 0.36, () => bootWarmer(1.8));
                place(3.4, 0.3 + W + 0.25, 0, 1.4, 0.5, () => skiRack());
                place(1.9, 3.4, 0, 0.9, 0.9, () => tastingTable());
                // the spa
                place(-4.8 + W + 0.95, 7.8, 0, 0.75, 1.9, () => lounger());
                place(-2.7, 7.8, 0, 0.75, 1.9, () => lounger());
                place(-4.8 + W + 0.5, 11.0, 90, 0.95, 0.95, () => shower());
                place(-2.4, 11.6 - W - 0.42, 180, 1.8, 0.85, () => bathtub());
                place(4.8 - W - 0.25, 8.0, -90, 1.2, 0.5, () => washstand(1.2));
                place(4.8 - W - 0.2, 10.1, -90, 1.4, 0.4, () => logStack(1.3, 1.2));
                onWall(-1.7, 6.5 + W, 0, () => painting(1.0, 0.7, 1.2));
                place(3.6, 13.02, 180, 2.2, 1.0, () => saunaBenches(2.2, 1.0));
                place(2.05, 13.1, 180, 0.7, 0.7, () => saunaStove());
            } else if (level === 1) {
                // the kitchen along the outside wall, a table to eat at
                place(-4.8 + W + 0.32, 3.3, 90, 3.4, 0.64, () => kitchen(3.4, h));
                place(-2.55, 2.9, 90, 1.4, 1.2, () => diningBench());
                place(3.7, 0.3 + W + 0.3, 0, 0.4, 0.6, () => toilet());
                place(2.95, 2.6 - W - 0.25, 180, 0.6, 0.5, () => washbasin());
                place(4.8 - W - 0.12, 3.3, -90, 1.2, 0.3, () => coatRack(1.2));
                place(3.5, 6.5 - W - 0.2, 180, 1.45, 0.4, () => skiRack());
                place(1.9, 5.6, -90, 1.0, 0.36, () => bookshelf(h));
                // the living room: open fire, sofas, the long table
                place(0.5, 13.6 - W - 0.33, 180, 2.0, 1.0, () => fireplace(h));
                sitting(0.5, 11.35, 0, 2.3);
                place(2.85, 11.3, -90, 1.0, 0.95, () => sofa(1.0));
                place(-2.75, 8.7, 0, 1.9, 1.9, () => { tableWithChairs(1.8, 0.95); });
                place(-3.6, 12.3, 90, 1.9, 1.9, () => cornerTable());
                place(4.8 - W - 0.18, 10.1, -90, 1.6, 0.4, () => television(1.2));
                onWall(-4.8 + W, 9.9, 90, () => painting(0.9, 0.6, 1.3));
                onWall(-1.6, 6.5 + W, 0, () => cowbellAt(1.5));
            } else {
                // three bedrooms
                bedPlace(-2.4, 13.6, 180, 1.6);
                place(-0.42, 9.6, -90, 1.5, 0.6, () => wardrobe(1.5));
                loose(-2.4, 10.6, 0, () => bedsideRug(1.8, 0.9));
                bedPlace(2.4, 13.6, 180, 1.6);
                place(0.42, 9.6, 90, 1.5, 0.6, () => wardrobe(1.5));
                loose(2.4, 10.6, 0, () => bedsideRug(1.8, 0.9));
                place(3.9, 4.05, 0, 1.05, 2.1, () => bunkBed([DUVET_A, DUVET_B]));
                place(1.75, 3.6, 0, 0.75, 0.45, () => chest(0.75));
                // the Stübli: a corner bench and a table for cards
                place(-3.35, 1.45, 0, 1.9, 1.9, () => cornerTable());
                place(-1.7 - W - 0.18, 4.6, -90, 1.0, 0.36, () => bookshelf(h));
                onWall(-1.7 - W, 3.4, -90, () => cowbellAt(1.6));
                place(3.9, 1.0, 180, 1.8, 0.85, () => bathtub());
                place(2.55, 2.9 - W - 0.25, 180, 1.0, 0.5, () => washstand(1.0));
                place(3.55, 2.5, 180, 0.4, 0.6, () => toilet());
                // the table for the evening sun
                place(-5.6, 2.1, 90, 1.6, 1.75, () => terraceTable(1.5));
                place(-5.95, 6.9, 0, 0.5, 0.5, () => firTub());
                place(-5.65, 5.6, -90, 0.75, 0.75, () => stool());
            }
        }
    };
}

// ---------- 4. SKI-IN SKI-OUT CHALET ----------
// The door opens into the ski room; the living room's window is as wide
// as the wall, with a seat in it: the piste runs right past

function skiChalet(): HomePlan {
    return {
        levels: [
            { y: 0, height: 2.45, facade: 'stone' },
            { y: 2.72, height: 2.5, roof: { axis: 'x', x0: -4.7, x1: 4.7, z0: 0.3, z1: 11.1, eave: 2.05, ridge: 3.4 }, facade: 'larch' }
        ],
        rooms: [
            { name: 'Ski room', level: 0, x0: -1.7, x1: 4.7, z0: 0.3, z1: 3.6, wall: 'boards', floor: 'stone', lamps: [[0.4, 2.0], [3.2, 2.0]] },
            { name: 'Shower room', level: 0, x0: -4.7, x1: -1.7, z0: 0.3, z1: 3.6, wall: 'tiles', floor: 'tiles', lamps: [[-3.2, 2.0]], lampLess: true },
            { name: 'Piste-side living room', level: 0, x0: -4.7, x1: 4.7, z0: 3.6, z1: 11.1, lamps: [[-2.0, 9.4], [1.6, 6.6]], decor: 1 },
            { name: 'Landing', level: 1, x0: -4.7, x1: -1.2, z0: 3.9, z1: 11.1, lamps: [[-2.4, 8.8]], lampLess: true, decor: 2 },
            { name: 'Bathroom', level: 1, x0: -4.7, x1: -1.2, z0: 0.3, z1: 3.9, wall: 'tiles', floor: 'tiles', lamps: [[-2.6, 2.1]], lampLess: true },
            { name: 'Bedroom over the piste', level: 1, x0: -1.2, x1: 4.7, z0: 5.6, z1: 11.1, lamps: [[1.0, 7.6]] },
            { name: 'Bunk room', level: 1, x0: -1.2, x1: 4.7, z0: 0.3, z1: 5.6, lamps: [[1.0, 3.2]] },
            { name: 'Balcony over the piste', level: 1, x0: 4.7, x1: 6.2, z0: 6.0, z1: 10.7, outdoor: true, floor: 'deck' }
        ],
        openings: [
            door(0, 'x', 3.6, 0.6, 1.0), door(0, 'z', -1.7, 2.6, 0.85),
            ...glass(0, 'z', 4.7, 5.0, 10.4, 4, 2.2, 0.5), win(0, 'x', 11.1, 1.9, 1.5), win(0, 'x', 0.3, 2.9, 1.0), win(0, 'z', 4.7, 1.9, 1.0), win(0, 'x', 0.3, -3.2, 0.6, 1.3, 1.95),
            door(1, 'z', -1.2, 8.7), door(1, 'z', -1.2, 4.75, 0.9), door(1, 'x', 3.9, -2.2, 0.85),
            glassDoor(1, 'z', 4.7, 8.35, 1.05, 1.93), ...glass(1, 'z', 4.7, 6.1, 7.7, 1, 1.88, 0.35), ...glass(1, 'z', 4.7, 9.0, 10.6, 1, 1.88, 0.35),
            win(1, 'x', 11.1, 1.6, 1.2), win(1, 'x', 11.1, -2.6, 1.0), win(1, 'x', 0.3, 0.6, 1.1), win(1, 'z', 4.7, 2.8, 1.2, 0.7, 1.75), win(1, 'x', 0.3, -2.4, 0.7, 1.2, 1.9)
        ],
        stairs: [{ level: 0, x0: -4.6, x1: -3.6, z0: 4.8, z1: 8.4, up: '+z', look: 'wood', hole: true, rails: ['high'] }],
        rail: 'wood',
        start: { level: 0, x: 0, z: 1.1, heading: 0 },
        exit: { level: 0, x: 0, z: 0.8, text: 'ENTER: OUT AND INTO YOUR SKIS' },
        frontDoor: { level: 0, axis: 'x', at: 0.3, middle: 0, inward: 1 },
        beds: [{ level: 1, x: 1.6, z: 9.9 }, { level: 1, x: 3.6, z: 1.6 }],
        fires: [{ level: 0, x: -4.12, y: 0.32, z: 9.05, size: 0.6 }],
        above: 0.15, skisOn: true,
        margin: { x0: 1.2, x1: 2.0, z0: 1.4, z1: 1.4, top: 14 },
        furnish(level, h) {
            if (level === 0) {
                // the ski room: racks, warm boots, a bench to tune them on
                place(4.7 - W - 0.2, 0.95, -90, 1.0, 0.45, () => logStack(0.9, 0.9));
                place(1.35, 0.3 + W + 0.2, 0, 1.45, 0.4, () => skiRack());
                place(3.2, 3.6 - W - 0.18, 180, 2.4, 0.36, () => bootWarmer(2.3));
                place(-1.7 + W + 0.12, 1.1, 90, 1.1, 0.3, () => coatRack(1.1));
                place(3.6, 2.0, 90, 0.7, 1.5, () => tuningBench());
                place(-4.7 + W + 0.5, 0.3 + W + 0.5, 90, 0.95, 0.95, () => shower());
                place(-4.7 + W + 0.25, 2.5, 90, 1.0, 0.5, () => washstand(1.0));
                place(-2.2, 0.3 + W + 0.3, 0, 0.4, 0.6, () => toilet());
                // the living room looks out at the piste
                place(4.7 - W - 0.27, 7.7, -90, 4.6, 0.5, () => windowSeat(4.6));
                loose(2.2, 7.6, 90, () => rug(2.6, 2.4));
                place(2.6, 7.6, 90, 1.1, 0.65, () => coffeeTable());
                place(0.7, 7.6, 90, 2.3, 0.95, () => sofa(2.3));
                place(-4.15, 9.05, 90, 0.8, 0.8, () => woodStove(h));
                place(-2.6, 11.1 - W - 0.32, 180, 2.8, 0.64, () => kitchen(2.8, h));
                place(-1.9, 8.5, 90, 1.4, 1.9, () => tableWithChairs(1.3, 0.8));
                onWall(-1.6, 3.6 + W, 0, () => painting(0.9, 0.6, 1.3));
                onWall(3.2, 3.6 + W, 0, () => cowbellAt(1.4));
            } else {
                bedPlace(1.6, 11.1, 180, 1.7);
                place(0.6, 5.6 + W + 0.3, 0, 1.8, 0.6, () => wardrobe(1.8));
                loose(1.6, 8.0, 0, () => bedsideRug(1.9, 0.9));
                // the bunk room: beds for four
                place(3.6, 1.45, 0, 1.05, 2.1, () => bunkBed([DUVET_A, DUVET_B]));
                place(2.1, 1.45, 0, 1.05, 2.1, () => bunkBed([DUVET_A, DUVET_B]));
                place(1.6, 5.6 - W - 0.22, 180, 1.2, 0.45, () => chest(1.2));
                place(-2.6, 0.3 + W + 0.42, 0, 1.8, 0.85, () => bathtub());
                place(-1.2 - W - 0.25, 2.6, -90, 1.2, 0.5, () => washstand(1.2));
                place(-3.4, 3.9 - W - 0.3, 180, 0.4, 0.6, () => toilet());
                place(-1.2 - W - 0.18, 6.8, -90, 1.0, 0.36, () => bookshelf(h));
                place(5.5, 7.0, 90, 0.6, 1.2, () => bistro());
                place(5.5, 10.2, 0, 0.5, 0.5, () => firTub());
            }
        }
    };
}

// ---------- 5. APARTMENT ON BAHNHOFSTRASSE ----------
// Above the shops, twenty metres of windows on the street; a corridor
// through the middle, plastered walls and parquet as in the old hotels

function apartment(): HomePlan {
    return {
        levels: [{ y: 0, height: 3.0, facade: 'white' }],
        rooms: [
            { name: 'Entrance hall', level: 0, x0: -2.4, x1: 2.4, z0: 9.3, z1: 16, wall: 'plaster', floor: 'tiles', lamps: [[0, 11.6]], lampLess: true, decor: 3 },
            { name: 'Corridor', level: 0, x0: -10.4, x1: 10.4, z0: 7.6, z1: 9.3, wall: 'plaster', lamps: [[-6, 8.45], [0, 8.45], [6, 8.45]], decor: 4 },
            { name: 'Salon over Bahnhofstrasse', level: 0, x0: -4.6, x1: 4.6, z0: 0.3, z1: 7.6, wall: 'plaster', lamps: [[0, 3.8]], lampLess: true, decor: 1 },
            { name: 'Dining room', level: 0, x0: 4.6, x1: 10.4, z0: 0.3, z1: 4.4, wall: 'plaster', lamps: [[7.5, 2.3]], decor: 2 },
            { name: 'Kitchen', level: 0, x0: 4.6, x1: 10.4, z0: 4.4, z1: 7.6, wall: 'plaster', floor: 'tiles', lamps: [[7.4, 5.9]] },
            { name: 'Master bedroom', level: 0, x0: -10.4, x1: -4.6, z0: 0.3, z1: 7.6, wall: 'boards', lamps: [[-7.0, 3.6]] },
            { name: 'Bathroom', level: 0, x0: -5.6, x1: -2.4, z0: 9.3, z1: 16, wall: 'tiles', floor: 'tiles', lamps: [[-4.0, 12]], lampLess: true },
            { name: 'Guest bedroom', level: 0, x0: -10.4, x1: -5.6, z0: 9.3, z1: 16, wall: 'boards', lamps: [[-8.0, 12.0]] },
            { name: 'Children\'s room', level: 0, x0: 2.4, x1: 6.4, z0: 9.3, z1: 16, wall: 'boards', lamps: [[4.4, 12.4]] },
            { name: 'Study', level: 0, x0: 6.4, x1: 10.4, z0: 9.3, z1: 16, wall: 'plaster', lamps: [[8.4, 12.4]] },
            { name: 'Balcony over Bahnhofstrasse', level: 0, x0: -4.4, x1: 4.4, z0: -1.3, z1: 0.3, outdoor: true, floor: 'deck' }
        ],
        openings: [
            open(0, 'x', 9.3, -1.6, 1.6, 2.5), open(0, 'x', 7.6, -1.3, 1.3, 2.4), open(0, 'z', 4.6, 1.2, 3.6, 2.4), open(0, 'x', 4.4, 6.2, 8.8, 2.4),
            door(0, 'x', 7.6, 5.3), door(0, 'x', 7.6, -5.4), door(0, 'x', 9.3, -4.0), door(0, 'x', 9.3, -6.6), door(0, 'x', 9.3, 3.2), door(0, 'x', 9.3, 7.2),
            glassDoor(0, 'x', 0.3, -1.3, 1.1, 2.4), glassDoor(0, 'x', 0.3, 1.3, 1.1, 2.4), win(0, 'x', 0.3, -3.3, 1.3, 0.5, 2.4), win(0, 'x', 0.3, 3.3, 1.3, 0.5, 2.4),
            win(0, 'x', 0.3, 6.1, 1.3, 0.5, 2.4), win(0, 'x', 0.3, 8.8, 1.3, 0.5, 2.4), win(0, 'x', 0.3, -6.1, 1.3, 0.5, 2.4), win(0, 'x', 0.3, -8.8, 1.3, 0.5, 2.4),
            win(0, 'z', -10.4, 2.4, 1.3, 0.5, 2.4), win(0, 'x', 16, -8.0, 1.4), win(0, 'x', 16, 4.4, 1.4), win(0, 'x', 16, 8.4, 1.4), win(0, 'x', 16, -4.0, 0.8, 1.3, 2.05)
        ],
        stairs: [], rail: 'wood',
        start: { level: 0, x: 0, z: 14.9, heading: 180 },
        exit: { level: 0, x: 0, z: 15.4, text: 'ENTER: DOWN TO BAHNHOFSTRASSE' },
        frontDoor: { level: 0, axis: 'x', at: 16, middle: 0, inward: -1 },
        beds: [{ level: 0, x: -9.2, z: 5.0 }, { level: 0, x: -9.2, z: 13.4 }, { level: 0, x: 3.4, z: 14.8 }],
        fires: [{ level: 0, x: -4.05, y: 0.12, z: 4.2, size: 1 }],
        above: 3.5,
        margin: { x0: 0.6, x1: 0.6, z0: 2.4, z1: 1.6, top: 0.4 },
        furnish(_level, h) {
            // the salon: a fire, two sofas face to face, the piano by the window
            place(-4.6 + W + 0.33, 4.2, 90, 2.0, 1.0, () => fireplace(h));
            loose(-1.9, 4.2, 90, () => rug(3.4, 2.4));
            place(-1.9, 4.2, 90, 1.15, 0.65, () => coffeeTable());
            place(-0.45, 4.2, -90, 2.3, 0.95, () => sofa(2.3));
            place(-2.2, 6.0, 180, 2.2, 0.95, () => sofa(2.2));
            place(3.3, 5.6, 180, 1.55, 1.9, () => grandPiano());
            loose(0, 3.8, 0, () => chandelier(2.05, h, 0.6));
            onWall(3.0, 7.6 - W, 180, () => painting(1.2, 0.8, 1.3));
            onWall(-4.6 + W, 1.6, 90, () => painting(0.8, 0.7, 1.75));
            // dining for eight, the kitchen behind with an island
            place(7.5, 2.3, 0, 2.6, 2.0, () => longTable(2.6));
            place(7.6, 7.6 - W - 0.32, 180, 3.2, 0.64, () => kitchen(3.2, h));
            place(7.5, 5.75, 0, 2.0, 1.35, () => kitchenIsland(2.0));
            place(10.4 - W - 0.18, 3.1, -90, 1.0, 0.36, () => bookshelf(h));
            // the bedrooms
            bedPlace(-10.4, 5.0, 90, 1.8);
            place(-7.6, 7.6 - W - 0.3, 180, 2.4, 0.6, () => wardrobe(2.4));
            place(-5.5, 3.2, -90, 1.0, 0.95, () => sofa(1.0));
            loose(-7.4, 4.6, 90, () => rug(2.4, 1.8));
            onWall(-4.6 - W, 5.0, -90, () => painting(0.9, 0.6, 1.3));
            bedPlace(-10.4, 13.4, 90, 1.6);
            place(-9.4, 9.3 + W + 0.3, 0, 1.6, 0.6, () => wardrobe(1.6));
            place(-5.6 - W - 0.33, 13.4, -90, 1.4, 0.65, () => desk());
            place(3.05, 14.75, 180, 1.05, 2.1, () => bunkBed([DUVET_A, DUVET_B]));
            place(6.4 - W - 0.3, 11.8, -90, 1.5, 0.6, () => wardrobe(1.5));
            loose(4.4, 12.6, 0, () => rug(1.8, 1.8));
            // the study
            place(9.6, 13.0, -90, 1.4, 0.65, () => desk());
            place(8.75, 13.0, 90, 0.45, 0.45, () => chair());
            for (const z of [10.6, 11.65]) place(6.4 + W + 0.18, z, 90, 1.0, 0.36, () => bookshelf(h));
            place(9.2, 9.3 + W + 0.18, 0, 1.0, 0.36, () => bookshelf(h));
            // the bathroom: a bath under the window, two basins
            place(-4.0, 16 - W - 0.42, 180, 1.8, 0.85, () => bathtub());
            place(-2.4 - W - 0.25, 12.4, -90, 1.6, 0.5, () => washstand(1.6));
            place(-5.6 + W + 0.5, 11.0, 90, 0.95, 0.95, () => shower());
            place(-5.6 + W + 0.3, 12.9, 90, 0.4, 0.6, () => toilet());
            // the hall
            place(2.4 - W - 0.12, 12.6, -90, 1.8, 0.3, () => coatRack(1.8));
            place(-2.4 + W + 0.2, 12.6, 90, 1.45, 0.4, () => skiRack());
            // the balcony
            place(3.2, -0.55, 90, 0.6, 1.2, () => bistro());
            place(-3.9, -0.8, 0, 0.5, 0.5, () => firTub());
            place(-2.6, -0.55, 90, 0.6, 1.2, () => bistro());
        }
    };
}

// ---------- 6. MOUNTAIN RESTAURANT ----------
// The dining room with its bar, a real kitchen, a Fondue-Stübli, the sun
// terrace, and the owner's own rooms upstairs

const RED_CLOTH = () => tableWithChairs(0.85, 0.85, true);

function restaurant(): HomePlan {
    return {
        levels: [
            { y: 0, height: 2.9, facade: 'stone' },
            { y: 3.2, height: 2.4, roof: { axis: 'z', x0: -11.8, x1: 11.8, z0: 0.3, z1: 9.2, eave: 1.6, ridge: 3.3 }, facade: 'larch' }
        ],
        rooms: [
            { name: 'Dining room', level: 0, x0: -11.8, x1: 3.6, z0: 0.3, z1: 9.2, lamps: [[-9.6, 2.3], [-9.6, 6.6], [-6.2, 2.3], [-6.2, 6.6], [-2.8, 6.6]], decor: 1 },
            { name: 'Kitchen', level: 0, x0: 3.6, x1: 11.8, z0: 5.2, z1: 9.2, wall: 'tiles', floor: 'tiles', lamps: [[5.8, 7.0], [9.6, 7.0]], lampLess: true },
            { name: 'Fondue-Stübli', level: 0, x0: 6.6, x1: 11.8, z0: 0.3, z1: 5.2, wall: 'dark', lamps: [[9.4, 2.6]], decor: 2 },
            { name: 'Back stairs', level: 0, x0: 3.6, x1: 6.6, z0: 0.3, z1: 5.2, wall: 'boards', floor: 'stone', lamps: [[5.8, 4.4]], lampLess: true },
            { name: 'The owner\'s sitting room', level: 1, x0: 3.6, x1: 11.8, z0: 0.3, z1: 9.2, lamps: [[8.6, 4.7]], decor: 3 },
            { name: 'The owner\'s bedroom', level: 1, x0: -2.6, x1: 3.6, z0: 0.3, z1: 9.2, lamps: [[0.6, 4.7]] },
            { name: 'Sun terrace', level: 0, x0: -11.8, x1: 3.4, z0: -6.4, z1: 0.3, outdoor: true, floor: 'deck' }
        ],
        openings: [
            door(0, 'z', 3.6, 6.4, 1.0), door(0, 'z', 3.6, 0.85, 0.85), door(0, 'z', 6.6, 4.4, 0.95),
            glassDoor(0, 'x', 0.3, -4.4, 1.2, 2.2), ...glass(0, 'x', 0.3, -11.4, -5.4, 4, 2.4, 0.5), ...glass(0, 'x', 0.3, -3.4, -1.3, 2, 2.4, 0.5),
            ...glass(0, 'z', -11.8, 1.0, 8.6, 5, 2.4, 0.5), ...glass(0, 'x', 9.2, -11.2, -0.8, 7, 2.4, 0.5),
            win(0, 'x', 0.3, 9.4, 1.6), win(0, 'z', 11.8, 2.6, 1.4), win(0, 'z', 11.8, 7.2, 1.2, 1.2, 2.1),
            door(1, 'z', 3.6, 6.6), win(1, 'z', 11.8, 4.7, 2.2, 0.6, 2.2), win(1, 'x', 0.3, 8.6, 1.4, 0.6, 1.45), win(1, 'x', 9.2, 8.6, 1.4, 0.6, 1.45), win(1, 'x', 9.2, 0.5, 1.6, 0.6, 1.45), win(1, 'x', 0.3, 0.5, 1.6, 0.6, 1.45)
        ],
        stairs: [{ level: 0, x0: 3.7, x1: 4.8, z0: 1.6, z1: 4.9, up: '+z', look: 'wood', hole: true, rails: ['high'] }],
        rail: 'wood',
        start: { level: 0, x: 0.8, z: 1.2, heading: 0 },
        exit: { level: 0, x: 0.8, z: 0.9, text: 'ENTER: GO OUTSIDE' },
        frontDoor: { level: 0, axis: 'x', at: 0.3, middle: 0.8, inward: 1 },
        beds: [{ level: 1, x: -1.3, z: 4.7 }],
        fires: [{ level: 1, x: 11.0, y: 0.32, z: 7.4, size: 0.6 }],
        above: 0.1,
        margin: { x0: 1.6, x1: 1.6, z0: 1.6, z1: 7.4, top: 14 },
        furnish(level, h) {
            if (level === 0) {
                for (const x of [-9.6, -6.2]) for (const z of [2.3, 4.45, 6.6]) if (!(x === -6.2 && z === 2.3)) place(x, z, 90, 0.95, 1.7, RED_CLOTH);
                for (const x of [-7.9]) for (const z of [6.9]) place(x, z, 90, 0.95, 1.7, RED_CLOTH);
                place(-2.8, 6.9, 90, 0.95, 1.7, RED_CLOTH);
                place(-0.7, 6.9, 90, 0.95, 1.7, RED_CLOTH);
                // the bar, with its back to the kitchen
                place(1.9, 7.0, -90, 3.6, 1.9, () => barCounter(3.4));
                place(3.6 - W - 0.12, 2.9, -90, 2.4, 0.3, () => coatRack(2.4));
                onWall(3.6 - W, 5.3, -90, () => painting(0.8, 0.7, 1.75));
                onWall(-0.4, 0.3 + W, 0, () => cowbellAt(1.6));
                // the kitchen
                place(7.0, 9.2 - W - 0.37, 180, 5.4, 0.72, () => steelKitchen(5.4, h));
                place(7.6, 6.9, 0, 3.0, 0.8, () => steelTable(3.0));
                place(11.8 - W - 0.2, 5.7, -90, 0.7, 0.4, () => cheeseShelf(0.7));
                // the Fondue-Stübli
                place(10.55, 1.6, -90, 2.0, 2.0, () => cornerTable());
                place(8.0, 1.55, 90, 0.95, 1.7, RED_CLOTH);
                place(11.8 - W - 0.2, 4.2, -90, 1.3, 0.36, () => wineRack(1.3, 1.9));
                onWall(9.0, 5.2 - W, 180, () => painting(1.0, 0.7, 1.4));
                place(6.6 - W - 0.2, 2.6, -90, 1.2, 0.4, () => logStack(1.2, 1.3));
                // the sun terrace
                const colors: RGB[] = [[186, 32, 38], [214, 150, 40], [40, 84, 140]];
                [-10.2, -7.4, -1.6, 1.4].forEach((x, i) => {
                    place(x, -2.0, 90, 1.7, 1.8, () => terraceTable(1.7));
                    if (i % 2 === 0) place(x + 1.4, -3.4, 0, 0.5, 0.5, () => parasol(colors[i % 3]));
                });
                [-9.0, -6.6].forEach(x => place(x, -5.0, 0, 1.7, 1.8, () => terraceTable(1.7)));
                [-3.2, -2.2, -1.2, -0.2].forEach((x, i) => place(x, -5.1, 180, 0.72, 1.9, () => lounger(i % 2 ? [186, 32, 38] : [236, 232, 222])));
                place(2.4, -5.6, 0, 0.5, 0.5, () => firTub(1.6));
                place(-11.3, -5.9, 0, 0.5, 0.5, () => firTub(1.6));
                // (it stands on posts where the ground falls away)
                for (const x of [-11.6, -8, -4.2, -0.4, 3.2]) for (const z of [-6.2, -3.2]) loose(x, z, 0, () => block(-0.1, -7, -0.1, 0.1, -0.05, 0.1, BEAM));
            } else {
                // the owner's rooms under the roof
                sitting(8.9, 4.7, 90, 2.2);
                place(11.05, 7.4, -90, 0.8, 0.8, () => woodStove(1.9));
                place(6.6, 8.35, 180, 1.4, 0.65, () => desk());
                place(5.6, 5.6, 0, 1.0, 1.7, () => tableWithChairs(0.9, 0.8));
                place(3.6 + W + 0.18, 8.0, 90, 1.0, 0.36, () => bookshelf(1.7));
                bedPlace(-2.6, 4.7, 90, 1.7);
                place(1.6, 1.2, 0, 1.6, 0.45, () => chest(1.6));
                place(1.4, 4.4, 0, 0.4, 0.4, () => stool());
                loose(-0.6, 6.4, 90, () => bedsideRug(1.6, 0.9));
                onWall(3.6 - W, 4.6, -90, () => painting(0.9, 0.6, 1.3));
            }
        }
    };
}

// ---------- 7. CHALET WITH MATTERHORN VIEW ----------
// The front is all glass, two storeys high: you come in at the back and
// walk through the house towards the Matterhorn

function matterhornChalet(): HomePlan {
    const rows = [-5.3, -3.2, -1.1, 1.1, 3.2, 5.3];
    const front = (level: number, high: number): Opening[] => rows.slice(0, -1).map((x, i) => ({ kind: 'glass' as const, level, axis: 'x' as const, at: 0.4, from: x + 0.06, to: rows[i + 1] - 0.06, low: 0.1, high }));
    return {
        levels: [
            { y: 0, height: 2.6, facade: 'stone' },
            { y: 2.9, height: 2.7, facade: 'larch' },
            { y: 5.9, height: 2.5, roof: { axis: 'x', x0: -5.4, x1: 5.4, z0: 0.4, z1: 21.4, eave: 1.95, ridge: 3.9 }, facade: 'larch' }
        ],
        rooms: [
            // downstairs: the master bedroom, the spa, beds for the team
            { name: 'Master bedroom', level: 0, x0: -5.4, x1: 5.4, z0: 0.4, z1: 6.6, lamps: [[0, 3.6]] },
            { name: 'Master bathroom', level: 0, x0: -5.4, x1: 2.4, z0: 6.6, z1: 10, wall: 'tiles', floor: 'tiles', lamps: [[-1.4, 8.3]], lampLess: true },
            { name: 'Spa', level: 0, x0: -2.4, x1: 2.4, z0: 10, z1: 14.6, wall: 'stone', floor: 'stone', lamps: [[0, 12.3]], lampLess: true },
            { name: 'Sauna', level: 0, x0: -5.4, x1: -2.4, z0: 10, z1: 14.6, wall: 'sauna', floor: 'sauna', lamps: [[-3.8, 12.3]], lampLess: true },
            { name: 'Team bunk room', level: 0, x0: -5.4, x1: 2.4, z0: 14.6, z1: 21.4, lamps: [[-1.5, 17.4]] },
            { name: 'Lower corridor', level: 0, x0: 2.4, x1: 5.4, z0: 6.6, z1: 21.4, wall: 'boards', floor: 'stone', lamps: [[3.3, 9.4], [3.3, 14]], lampLess: true },
            // the main floor
            { name: 'Matterhorn room', level: 1, x0: -5.4, x1: 5.4, z0: 0.4, z1: 9.6, tall: 2, lamps: [[0, 4.8], [0, 8]], lampLess: true, decor: 1 },
            { name: 'Kitchen and long table', level: 1, x0: -5.4, x1: 5.4, z0: 9.6, z1: 15.1, lamps: [[-2.6, 12.2], [-1.2, 12.2]], decor: 2 },
            { name: 'Entrance hall', level: 1, x0: -2.4, x1: 5.4, z0: 15.1, z1: 21.4, floor: 'stone', lamps: [[1.0, 18.4]], decor: 3 },
            { name: 'Ski room', level: 1, x0: -5.4, x1: -2.4, z0: 15.1, z1: 21.4, floor: 'stone', lamps: [[-3.9, 18.2]], lampLess: true },
            { name: 'Matterhorn terrace', level: 1, x0: -5.4, x1: 5.4, z0: -4.6, z1: 0.4, outdoor: true, floor: 'deck' },
            // up under the roof
            { name: 'Gallery', level: 2, x0: -5.4, x1: 5.4, z0: 9.6, z1: 13.2, lamps: [[0, 11.4]], lampLess: true, decor: 4 },
            { name: 'Upper corridor', level: 2, x0: 2.2, x1: 5.4, z0: 13.2, z1: 21.4, lamps: [[3.0, 15]], lampLess: true },
            { name: 'West bedroom', level: 2, x0: -5.4, x1: 2.2, z0: 13.2, z1: 17.3, lamps: [[-0.6, 15.2]] },
            { name: 'North bedroom', level: 2, x0: -5.4, x1: 2.2, z0: 17.3, z1: 21.4, lamps: [[-0.6, 19.3]] }
        ],
        openings: [
            ...front(0, 2.45), ...front(1, ROOF).filter((_, i) => i !== 2), glassDoor(1, 'x', 0.4, 0, 1.6, 2.4), { kind: 'glass', level: 1, axis: 'x', at: 0.4, from: -1.04, to: 1.04, low: 2.6, high: ROOF },
            door(0, 'x', 6.6, 3.9), door(0, 'z', 2.4, 8.9), door(0, 'z', 2.4, 13.6), door(0, 'z', 2.4, 15.6), door(0, 'x', 6.6, -3.6),
            glassDoor(0, 'z', -2.4, 11.0, 0.8), ...glass(0, 'z', -2.4, 11.6, 14.3, 2, 2.2, 0.4),
            win(0, 'z', -5.4, 17.0, 1.2), win(0, 'z', -5.4, 19.6, 1.2), win(0, 'z', -5.4, 8.3, 0.8, 1.2, 2.0),
            open(1, 'x', 9.6, -5.2, 5.2, 2.7), open(1, 'x', 15.1, -1.6, 1.8, 2.3), door(1, 'z', -2.4, 19.4),
            ...glass(1, 'z', -5.4, 1.2, 8.8, 4, 2.5), ...glass(1, 'z', 5.4, 1.2, 4.4, 2, 2.5), win(1, 'z', -5.4, 11.4, 1.5), win(1, 'z', 5.4, 11.0, 1.4), win(1, 'z', -5.4, 18.2, 1.0),
            rail(2, 'x', 9.6, -5.4, 5.4), open(2, 'x', 13.2, 2.6, 4.0, 2.1), door(2, 'z', 2.2, 14.5, 0.9), door(2, 'z', 2.2, 20.6, 0.9),
            win(2, 'z', -5.4, 15.2, 1.4, 0.7, 1.75), win(2, 'z', -5.4, 19.3, 1.4, 0.7, 1.75), win(2, 'x', 21.4, -1.0, 1.4), win(2, 'z', -5.4, 11.4, 1.4, 0.7, 1.75), win(2, 'z', 5.4, 11.4, 1.4, 0.7, 1.75)
        ],
        stairs: [
            { level: 0, x0: 4.2, x1: 5.3, z0: 16.35, z1: 20.15, up: '-z', look: 'stone', hole: true, rails: ['low'] },
            { level: 1, x0: 4.2, x1: 5.3, z0: 16.35, z1: 20.15, up: '-z', look: 'glass', hole: true, rails: ['low'] }
        ],
        rail: 'glass',
        start: { level: 1, x: 0.4, z: 20.4, heading: 180 },
        exit: { level: 1, x: 0.4, z: 20.8, text: 'ENTER: GO OUTSIDE' },
        frontDoor: { level: 1, axis: 'x', at: 21.4, middle: 0.4, inward: -1 },
        beds: [{ level: 0, x: 0, z: 5.0 }, { level: 2, x: -4.2, z: 15.2 }, { level: 2, x: -4.2, z: 19.3 }, { level: 0, x: -4.6, z: 20 }],
        fires: [{ level: 1, x: 4.75, y: 0.12, z: 6.6, size: 1 }, { level: 1, x: -3.4, y: 0.42, z: -2.2, size: 0.8 }],
        above: 0.2,
        margin: { x0: 1.6, x1: 1.6, z0: 3.4, z1: 1.6, top: 20 },
        furnish(level, h) {
            if (level === 0) {
                bedPlace(0, 6.6, 180, 1.9);
                loose(0, 3.2, 0, () => rug(3.0, 1.8));
                place(-5.4 + W + 0.33, 5.0, 90, 2.0, 0.6, () => wardrobe(2.0));
                place(-3.6, 2.0, 180, 1.0, 0.95, () => sofa(1.0));
                place(3.6, 2.0, 180, 1.0, 0.95, () => sofa(1.0));
                place(-4.0, 10 - W - 0.42, 180, 1.8, 0.85, () => bathtub());
                place(0.4, 6.6 + W + 0.25, 0, 1.7, 0.5, () => washstand(1.7));
                place(-1.6, 10 - W - 0.5, 180, 0.95, 0.95, () => shower());
                place(1.0, 10 - W - 0.3, 180, 0.4, 0.6, () => toilet());
                // the spa: a pool of hot water, loungers, the sauna behind glass
                place(-0.8, 14.6 - W - 0.95, 180, 0.75, 1.9, () => lounger());
                place(0.4, 14.6 - W - 0.95, 180, 0.75, 1.9, () => lounger());
                place(-0.6, 10 + W + 0.5, 0, 0.95, 0.95, () => shower());
                place(1.2, 10 + W + 0.25, 0, 1.2, 0.5, () => washstand(1.2));
                place(-4.75, 12.6, 90, 3.0, 1.1, () => saunaBenches(3.0, 1.1));
                place(-3.0, 13.9, -90, 0.7, 0.7, () => saunaStove());
                // beds for the whole team
                for (const [x, z, deg] of [[-4.75, 15.85, 0], [-4.75, 20.1, 180], [-2.6, 20.1, 180], [-0.5, 20.1, 180]]) place(x, z, deg, 1.05, 2.1, () => bunkBed([DUVET_A, DUVET_B]));
                loose(-1.6, 17.4, 0, () => rug(2.6, 1.8));
                place(1.4, 21.4 - W - 0.3, 180, 1.4, 0.6, () => wardrobe(1.4));
                place(-2.2, 14.6 + W + 0.22, 0, 1.8, 0.45, () => chest(1.8));
                place(5.4 - W - 0.2, 9.4, -90, 2.6, 0.36, () => wineRack(2.6, 2.0));
                place(5.4 - W - 0.2, 12.6, -90, 1.45, 0.4, () => skiRack());
            } else if (level === 1) {
                // the great room: the open fire, the sofas turned to the mountain
                place(5.4 - W - 0.33, 6.6, -90, 2.0, 1.0, () => fireplace(5));
                loose(0, 4.9, 0, () => rug(4.6, 3.2));
                place(0, 4.4, 180, 1.15, 0.65, () => coffeeTable());
                place(-0.1, 6.0, 180, 3.0, 0.95, () => sofa(3.0));
                place(-2.6, 4.5, 90, 1.9, 0.95, () => sofa(1.9));
                place(2.6, 4.5, -90, 1.0, 0.95, () => sofa(1.0));
                loose(0, 4.8, 0, () => chandelier(4.1, 8.6, 0.8));
                place(-4.0, 7.9, 180, 1.55, 1.9, () => grandPiano());
                // the long table, the kitchen and its island
                place(-2.4, 12.2, 90, 3.0, 2.0, () => longTable(3.0));
                place(5.4 - W - 0.32, 13.2, -90, 2.9, 0.64, () => kitchen(2.9, h));
                place(3.0, 12.4, 90, 2.2, 1.35, () => kitchenIsland(2.2));
                place(-3.6, 15.1 - W - 0.18, 180, 1.0, 0.36, () => bookshelf(h));
                onWall(-5.4 + W, 13.6, 90, () => painting(1.0, 0.7, 1.3));
                // the hall and the ski room
                place(-2.4 + W + 0.12, 17.2, 90, 1.5, 0.3, () => coatRack(1.5));
                place(-4.9, 16.4, 90, 1.45, 0.4, () => skiRack());
                place(-3.6, 21.4 - W - 0.18, 180, 2.2, 0.36, () => bootWarmer(2.2));
                place(-4.0, 15.1 + W + 0.2, 0, 1.4, 0.4, () => logStack(1.4, 1.4));
                // the terrace: the hot tub and the fire bowl before the Matterhorn
                place(3.7, -2.4, 180, 2.4, 2.9, () => hotTub(2.2));
                place(-3.4, -2.2, 0, 1.1, 1.1, () => fireBowl());
                place(-1.7, -3.1, 180, 0.72, 1.9, () => lounger());
                place(-0.7, -3.1, 180, 0.72, 1.9, () => lounger());
                place(-4.9, -4.1, 0, 0.5, 0.5, () => firTub(1.5));
                place(-4.9, -0.2, 0, 0.5, 0.5, () => firTub(1.5));
                for (const x of [-5.1, 0, 5.1]) loose(x, -4.4, 0, () => block(-0.12, -9, -0.12, 0.12, -0.05, 0.12, BEAM));
            } else {
                // the gallery: a pool table, over the great room
                place(-1.4, 11.7, 0, 2.5, 1.45, () => poolTable());
                place(4.2, 10.6, 180, 1.0, 0.95, () => sofa(1.0));
                bedPlace(-5.4, 15.2, 90, 1.6);
                place(-0.6, 17.3 - W - 0.3, 180, 1.8, 0.6, () => wardrobe(1.8));
                loose(-2.6, 15.2, 90, () => bedsideRug(1.8, 0.9));
                bedPlace(-5.4, 19.3, 90, 1.6);
                place(-0.6, 17.3 + W + 0.3, 0, 1.8, 0.6, () => wardrobe(1.8));
                place(-1.0, 21.4 - W - 0.33, 180, 1.4, 0.65, () => desk());
                loose(-2.6, 19.3, 90, () => bedsideRug(1.8, 0.9));
            }
        }
    };
}

// ---------- 8. PENTHOUSE ----------
// The whole end of the biggest hotel's top floor, and more on its roof:
// your own lift, the great room, five bedrooms, the library, a cinema
// corner, and the roof terrace with its hot tub over the village

// (the helipad's deck: high enough to stand clear of the hotel's real,
// sloping roof, seen from outside)
const PAD_UP = 7.4;
const PAD_X = -1;                   // (a little to one side: clear of a chimney)

function penthouse(): HomePlan {
    return {
        levels: [
            { y: 0, height: 3.1, facade: 'white' },
            { y: 3.5, height: 2.8, facade: 'larch' },
            { y: PAD_UP, height: 3, facade: 'larch' }
        ],
        rooms: [
            { name: 'Private lift', level: 0, x0: -1.05, x1: 1.05, z0: 0, z1: 2, wall: 'metal', floor: 'metal', lamps: [[0, 1]], lampLess: true },
            { name: 'Lift hall', level: 0, x0: -3.5, x1: 3.5, z0: 2, z1: 10.6, wall: 'boards', floor: 'stone', lamps: [[0, 4], [0, 8]], decor: 3 },
            { name: 'Great room', level: 0, x0: -14, x1: 3.5, z0: 10.6, z1: 20, lamps: [[-9.6, 15.4], [-3, 15]], lampLess: true, decor: 1 },
            { name: 'Dining room', level: 0, x0: 3.5, x1: 14, z0: 12.6, z1: 20, lamps: [[7.4, 16.4], [10, 16.4]], decor: 2 },
            { name: 'Kitchen', level: 0, x0: 3.5, x1: 14, z0: 6.2, z1: 12.6, wall: 'plaster', floor: 'stone', lamps: [[8, 9.6], [9.6, 9.6]] },
            { name: 'West corridor', level: 0, x0: -14, x1: -3.5, z0: 4.6, z1: 6.2, lamps: [[-11, 5.4], [-6.2, 5.4]], lampLess: true },
            { name: 'First guest bedroom', level: 0, x0: -14, x1: -8.6, z0: 0, z1: 4.6, lamps: [[-11, 2.4]] },
            { name: 'West bathroom', level: 0, x0: -8.6, x1: -3.5, z0: 0, z1: 4.6, wall: 'tiles', floor: 'tiles', lamps: [[-6, 2.4]], lampLess: true },
            { name: 'Second guest bedroom', level: 0, x0: -14, x1: -8.6, z0: 6.2, z1: 10.6, lamps: [[-11, 8.3]] },
            { name: 'Library', level: 0, x0: -8.6, x1: -3.5, z0: 6.2, z1: 10.6, wall: 'dark', lamps: [[-6, 8.4]] },
            { name: 'East corridor', level: 0, x0: 3.5, x1: 8.4, z0: 4.6, z1: 6.2, lamps: [[6, 5.4]], lampLess: true },
            { name: 'East bathroom', level: 0, x0: 3.5, x1: 8.4, z0: 0, z1: 4.6, wall: 'tiles', floor: 'tiles', lamps: [[6, 2.4]], lampLess: true },
            { name: 'Third guest bedroom', level: 0, x0: 8.4, x1: 14, z0: 0, z1: 6.2, lamps: [[11, 3.2]] },
            // on the roof
            { name: 'Sky lounge', level: 1, x0: -3.6, x1: 3.6, z0: 4.6, z1: 13, lamps: [[-1.2, 11]], decor: 4 },
            { name: 'Master bedroom', level: 1, x0: -11, x1: -3.6, z0: 6.2, z1: 13, lamps: [[-7, 9]] },
            { name: 'Master bathroom', level: 1, x0: -11, x1: -3.6, z0: 2, z1: 6.2, wall: 'stone', floor: 'stone', lamps: [[-7, 4.2]], lampLess: true },
            { name: 'Fifth bedroom', level: 1, x0: 3.6, x1: 11, z0: 6.2, z1: 13, lamps: [[7, 9]] },
            { name: 'Upper bathroom', level: 1, x0: 3.6, x1: 11, z0: 2, z1: 6.2, wall: 'tiles', floor: 'tiles', lamps: [[7, 4.2]], lampLess: true },
            { name: 'Roof terrace', level: 1, x0: -14, x1: 14, z0: 13, z1: 20.2, outdoor: true, floor: 'deck' },
            // out of the lounge's back door, and up to the helicopter
            { name: 'Helipad stairs', level: 1, x0: -3.6, x1: 3.6, z0: 2, z1: 4.6, outdoor: true, floor: 'deck' },
            { name: 'Helipad', level: 2, x0: PAD_X - PAD_HALF, x1: PAD_X + PAD_HALF, z0: -0.3 - PAD_HALF * 2, z1: -0.3, outdoor: true, pad: true, lamps: [[PAD_X - 5, -6.8], [PAD_X + 5, -6.8]], lampLess: true }
        ],
        openings: [
            { kind: 'lift', level: 0, axis: 'x', at: 2, from: -0.6, to: 0.6, low: 0, high: 2.15 },
            open(0, 'x', 10.6, -2.6, 3.3, 2.7), open(0, 'z', 3.5, 13.4, 19, 2.7), open(0, 'x', 12.6, 6, 12.4, 2.7),
            door(0, 'z', -3.5, 5.4, 1.0), door(0, 'z', 3.5, 5.1, 0.9), door(0, 'x', 6.2, 5.0),
            door(0, 'x', 4.6, -9.4), door(0, 'x', 4.6, -6), door(0, 'x', 6.2, -9.4), door(0, 'x', 6.2, -6), door(0, 'x', 4.6, 6), door(0, 'z', 8.4, 5.4),
            ...glass(0, 'x', 20, -13.6, 3.2, 8, 2.85), ...glass(0, 'x', 20, 3.9, 13.6, 5, 2.85), ...glass(0, 'z', -14, 11, 19.6, 4, 2.85), ...glass(0, 'z', 14, 13, 19.6, 3, 2.85),
            ...glass(0, 'z', -14, 0.6, 4.1, 2, 2.6, 0.5), ...glass(0, 'z', -14, 6.7, 10.1, 2, 2.6, 0.5), ...glass(0, 'z', 14, 0.6, 5.6, 2, 2.6, 0.5), ...glass(0, 'z', 14, 7, 12, 2, 2.4, 1.05),
            // upstairs
            door(1, 'z', -3.6, 11.6), door(1, 'z', 3.6, 11.9), door(1, 'x', 6.2, -5), door(1, 'x', 6.2, 5),
            ...glass(1, 'x', 13, -3.3, -0.9, 2, 2.5), glassDoor(1, 'x', 13, 0, 1.4, 2.4), ...glass(1, 'x', 13, 0.9, 3.3, 2, 2.5),
            ...glass(1, 'x', 13, -10.6, -6.2, 3, 2.5), glassDoor(1, 'x', 13, -5.2, 1.1, 2.4), ...glass(1, 'x', 13, 4.2, 10.6, 4, 2.5),
            ...glass(1, 'x', 4.6, -3.2, 1.4, 3, 2.5, 0.6), glassDoor(1, 'x', 4.6, 2.6, 1.05, 2.4), gap(2, 'x', -0.3, 2, 3.2), ...glass(1, 'z', -11, 6.8, 12.4, 3, 2.5), ...glass(1, 'z', 11, 6.8, 12.4, 3, 2.5), win(1, 'z', -11, 4.1, 1.6, 0.9, 2.3), win(1, 'z', 11, 4.1, 1.2, 1.1, 2.2)
        ],
        stairs: [
            { level: 0, x0: 2.2, x1: 3.4, z0: 5.9, z1: 9.7, up: '-z', look: 'glass', hole: true, rails: ['low'] },
            { level: 1, x0: 2, x1: 3.2, z0: -0.3, z1: 3.7, up: '-z', look: 'glass', hole: false, rails: ['low', 'high'] }
        ],
        rail: 'glass',
        start: { level: 0, x: 0, z: 0.75, heading: 0 },
        exit: { level: 0, x: 0, z: 1.0, text: 'ENTER: TAKE THE LIFT DOWN' },
        beds: [{ level: 0, x: -12.6, z: 2.3 }, { level: 0, x: -12.6, z: 8.4 }, { level: 0, x: 12.6, z: 3.1 }, { level: 1, x: -7.3, z: 7.5 }, { level: 1, x: 7.3, z: 7.5 }],
        fires: [{ level: 0, x: -5.6, y: 0.12, z: 11.25, size: 1 }, { level: 1, x: -8.6, y: 0.42, z: 16.8, size: 1 }],
        lift: 'YOUR PRIVATE LIFT · TO THE TOP FLOOR',
        belowTop: 3.35, ownFrame: true,
        margin: { x0: 2.6, x1: 2.6, z0: 13, z1: 2.8, top: 9 },
        annex: { x0: -12.5, x1: 13.2, z0: -9.4, z1: -0.24 },
        furnish(level, h) {
            if (level === 0) {
                onWall(1.05, 2 + W, 0, () => liftPlate());
                onWall(0, W, 0, () => mirrorPanel());
                loose(0, 5.6, 90, () => rug(4.6, 2.0));
                place(-3.5 + W + 0.12, 3.4, 90, 1.8, 0.3, () => coatRack(1.8));
                place(3.5 - W - 0.2, 3.4, -90, 1.45, 0.4, () => skiRack());
                onWall(-3.5 + W, 8.2, 90, () => painting(1.6, 1.1, 1.1));
                // the great room: the open fire, the cinema, the piano and the glass wall
                place(-5.6, 10.6 + W + 0.33, 0, 2.0, 1.0, () => fireplace(h));
                loose(-5.6, 13.6, 0, () => rug(4.8, 3.0));
                place(-5.6, 13.4, 180, 1.15, 0.65, () => coffeeTable());
                place(-5.6, 15.0, 180, 3.0, 0.95, () => sofa(3.0));
                place(-8.1, 13.4, 90, 1.9, 0.95, () => sofa(1.9));
                place(-3.2, 13.4, -90, 1.0, 0.95, () => sofa(1.0));
                loose(-5.6, 13.6, 0, () => chandelier(2.15, h, 0.7));
                place(-11.6, 10.6 + W + 0.2, 0, 2.4, 0.4, () => television(2.0));
                loose(-11.6, 12.9, 0, () => rug(3.0, 1.8));
                place(-11.6, 13.8, 180, 2.6, 0.95, () => sofa(2.6));
                place(-0.4, 17.4, 180, 1.55, 1.9, () => grandPiano());
                // two chairs at the glass, for looking at the Matterhorn
                place(-11.6, 17.9, 0, 1.0, 0.95, () => sofa(1.0));
                place(-9.6, 17.9, 0, 1.0, 0.95, () => sofa(1.0));
                place(-7.4, 17.7, 0, 2.2, 0.95, () => sofa(2.2));
                // dinner for ten
                place(8.7, 16.4, 0, 4.0, 2.0, () => longTable(4.0));
                place(12.4, 13.3, 0, 1.4, 0.36, () => wineRack(1.4, 2.0));
                place(4.6, 12.6 + W + 0.18, 0, 1.0, 0.36, () => bookshelf(h));
                // the kitchen, with a big island
                place(9.6, 6.2 + W + 0.32, 0, 4.4, 0.64, () => kitchen(4.4, h));
                place(8.8, 9.7, 180, 3.4, 1.35, () => kitchenIsland(3.4));
                place(3.5 + W + 0.2, 10.4, 90, 2.4, 0.36, () => wineRack(2.4, 2.2));
                // the guest bedrooms
                bedPlace(-14, 2.3, 90, 1.7);
                place(-8.6 - W - 0.33, 1.6, -90, 2.2, 0.6, () => wardrobe(2.2));
                bedPlace(-14, 8.4, 90, 1.7);
                place(-8.6 - W - 0.33, 9.0, -90, 2.2, 0.6, () => wardrobe(2.2));
                bedPlace(14, 3.1, -90, 1.8);
                place(8.4 + W + 0.33, 2.4, 90, 2.4, 0.6, () => wardrobe(2.4));
                place(11, W + 0.33, 0, 1.4, 0.65, () => desk());
                // two bathrooms
                place(-6, W + 0.42, 0, 1.8, 0.85, () => bathtub());
                place(-8.6 + W + 0.5, 1.0, 90, 0.95, 0.95, () => shower());
                place(-3.5 - W - 0.25, 2.2, -90, 1.7, 0.5, () => washstand(1.7));
                place(-8.6 + W + 0.3, 3.0, 90, 0.4, 0.6, () => toilet());
                place(6, W + 0.42, 0, 1.8, 0.85, () => bathtub());
                place(8.4 - W - 0.5, 1.0, -90, 0.95, 0.95, () => shower());
                place(3.5 + W + 0.25, 2.2, 90, 1.7, 0.5, () => washstand(1.7));
                place(8.4 - W - 0.3, 3.0, -90, 0.4, 0.6, () => toilet());
                // the library
                for (const x of [-7.9, -6.85, -5.8, -4.75]) place(x, 10.6 - W - 0.18, 180, 1.0, 0.36, () => bookshelf(h));
                place(-4.6, 8.2, -90, 1.0, 0.95, () => sofa(1.0));
                place(-7.7, 8.3, 90, 1.4, 0.65, () => desk());
                loose(-6, 8.3, 0, () => rug(2.2, 1.8));
            } else if (level === 2) {
                // (what stands on the helipad is drawn with it: here only to walk round)
                for (const [x, z] of [PAD_SOCK, PAD_CABINET]) place(PAD_X + x, z - 0.3 - PAD_HALF, 0, x < 0 ? 0.1 : 0.6, x < 0 ? 0.1 : 0.34, () => {});
            } else {
                // the sky lounge: a bar, and the valley through the back window
                place(-3.6 + W + 0.8, 6.3, 90, 2.4, 1.7, () => barCounter(2.2));
                sitting(-1.6, 10.6, 0, 1.9, 1.3);
                // the master suite
                bedPlace(-7.3, 6.2, 0, 2.0);
                loose(-7.3, 9.3, 0, () => rug(3.4, 1.8));
                place(-3.6 - W - 0.33, 8.6, -90, 2.4, 0.6, () => wardrobe(2.4));
                place(-9.6, 11.4, 0, 1.0, 0.95, () => sofa(1.0));
                place(-10.4, 4.1, 90, 1.8, 0.85, () => bathtub());
                place(-7.4, 2 + W + 0.25, 0, 1.9, 0.5, () => washstand(1.9));
                place(-4.3, 2 + W + 0.55, 0, 0.95, 0.95, () => shower());
                place(-9.4, 2 + W + 0.3, 0, 0.4, 0.6, () => toilet());
                // the fifth bedroom
                bedPlace(7.3, 6.2, 0, 1.8);
                loose(7.3, 9.2, 0, () => rug(3.0, 1.8));
                place(3.6 + W + 0.33, 8.6, 90, 2.2, 0.6, () => wardrobe(2.2));
                place(9.6, 11.4, 0, 1.0, 0.95, () => sofa(1.0));
                place(7.4, 2 + W + 0.42, 0, 1.8, 0.85, () => bathtub());
                place(3.6 + W + 0.25, 4.0, 90, 1.4, 0.5, () => washstand(1.4));
                place(10.3, 2 + W + 0.5, 0, 0.95, 0.95, () => shower());
                place(9.0, 2 + W + 0.3, 0, 0.4, 0.6, () => toilet());
                // the roof terrace: the hot tub, the fire bowl, the long table, the sun beds
                place(9.6, 17.4, 0, 2.4, 2.9, () => hotTub(2.4));
                place(-8.6, 16.8, 0, 1.1, 1.1, () => fireBowl());
                place(-10.4, 16.8, 90, 1.9, 0.95, () => sofa(1.9));
                place(-6.8, 16.8, -90, 1.9, 0.95, () => sofa(1.9));
                place(3.4, 16.4, 0, 2.4, 1.8, () => terraceTable(2.4));
                place(5.5, 17.6, 0, 0.5, 0.5, () => parasol([186, 32, 38]));
                for (const x of [-3.6, -2.5, -1.4]) place(x, 18.0, 0, 0.72, 1.9, () => lounger());
                for (const [x, z] of [[-13.5, 13.5], [-13.5, 19.7], [13.5, 13.5], [13.5, 19.7], [-3.8, 13.5], [3.9, 13.5]]) place(x, z, 0, 0.5, 0.5, () => firTub(1.7));
            }
        }
    };
}

// ---------- small pieces only used here ----------

function cowbellAt(y: number) {
    const before = b.transform!;
    b.transform = before.clone().mul(shift(y));
    cowbell();
    b.transform = before;
}
function shift(y: number): pc.Mat4 { return new pc.Mat4().setTranslate(0, y, 0); }

function kitchenette() {
    // (under a sloping ceiling: nothing on the wall above it)
    block(-0.95, 0.08, -0.3, 0.95, 0.88, 0.28, [150, 102, 62]);
    for (let i = 0; i < 3; i++) block(-0.93 + i * 0.63, 0.12, 0.28, -0.35 + i * 0.63, 0.85, 0.295, [160, 110, 68]);
    block(-0.97, 0.88, -0.3, 0.97, 0.92, 0.32, [58, 58, 60]);
    block(-0.8, 0.92, -0.18, -0.3, 0.925, 0.14, [175, 178, 182]);
    block(-0.57, 0.92, -0.25, -0.53, 1.12, -0.21, [175, 178, 182]);
    for (const x of [0.3, 0.62]) b.addEllipsoid([x, 0.925, 0], [0.1, 0.006, 0.1], { sides: 14, stacks: 3, color: [20, 20, 22] });
    b.addLoft([{ x: 0.62, y: 0.93, w: 0.09, d: 0.09 }, { x: 0.62, y: 1.06, w: 0.1, d: 0.1 }], { sides: 14, steps: 1, color: () => [176, 40, 36] });      // a red pot
    for (const x of [-0.12, -0.02, 0.07]) b.addLoft([{ x, z: -0.18, y: 0.92, w: 0.035, d: 0.035 }, { x, z: -0.18, y: 1.01, w: 0.04, d: 0.04 }], { sides: 10, steps: 1, color: () => [236, 232, 222] });
}

function bookcaseLow() {
    block(-0.5, 0, -0.17, 0.5, 0.85, -0.15, [82, 54, 32]);
    for (const x of [-0.5, -0.01, 0.47]) block(x, 0, -0.17, x + 0.03, 0.85, 0.16, [150, 102, 62]);
    for (const y of [0, 0.41, 0.82]) block(-0.5, y, -0.17, 0.5, y + 0.03, 0.17, [150, 102, 62]);
    const colors: RGB[] = [[120, 30, 30], [30, 60, 100], [40, 80, 50], [180, 150, 90], [60, 40, 30]];
    let k = 0;
    for (const y of [0.03, 0.44]) for (const from of [-0.45, 0.05]) for (let x = from; x < from + 0.36; x += 0.05, k++) block(x, y, -0.13, x + 0.042, y + 0.22 + (k * 7 % 5) * 0.02, 0.09, colors[k * 3 % 5]);
    lamp(0.25, 0.85, 0, 0.4);
}

function washbasin() {
    block(-0.28, 0.72, -0.22, 0.28, 0.84, 0.2, [238, 238, 234]);
    block(-0.2, 0.835, -0.12, 0.2, 0.842, 0.14, [206, 208, 208]);
    block(-0.012, 0.84, -0.2, 0.012, 1.0, -0.17, [175, 178, 182]);
    block(-0.06, 0, -0.14, 0.06, 0.72, -0.02, [230, 230, 226]);
    block(-0.24, 1.2, -0.24, 0.24, 1.75, -0.22, [168, 186, 196]);
}

function coatRackSmall() { coatRack(0.8); }

function bistro() {
    b.addLoft([{ y: 0.7, w: 0.3, d: 0.3 }, { y: 0.73, w: 0.3, d: 0.3 }], { sides: 18, steps: 1, color: () => [120, 84, 54] });
    b.addTube([[0, 0, 0], [0, 0.7, 0]], 0.025, 6, [34, 34, 36]);
    b.addLoft([{ y: 0, w: 0.2, d: 0.2 }, { y: 0.03, w: 0.18, d: 0.18 }], { sides: 14, steps: 1, color: () => [34, 34, 36] });
    b.addLoft([{ x: 0.1, z: 0.08, y: 0.73, w: 0.035, d: 0.035 }, { x: 0.1, z: 0.08, y: 0.81, w: 0.04, d: 0.04 }], { sides: 10, steps: 1, color: () => [236, 232, 222] });
    for (const s of [-1, 1]) {
        block(-0.18, 0.42, s * 0.48 - 0.17, 0.18, 0.45, s * 0.48 + 0.17, [128, 92, 60]);
        for (const x of [-0.16, 0.14]) for (const z of [-0.15, 0.13]) block(x, 0, s * 0.48 + z, x + 0.02, 0.42, s * 0.48 + z + 0.02, [34, 34, 36]);
        const zb = s * 0.63;
        block(-0.18, 0.62, zb - 0.012, 0.18, 0.85, zb + 0.012, [128, 92, 60]);
        for (const x of [-0.16, 0.14]) block(x, 0.42, zb - 0.01, x + 0.02, 0.85, zb + 0.01, [34, 34, 36]);
    }
}

function chest(w = 0.9) {
    block(-w / 2, 0.05, -0.22, w / 2, 0.82, 0.2, [150, 102, 62]);
    for (let i = 0; i < 3; i++) {
        block(-w / 2 + 0.02, 0.08 + i * 0.245, 0.2, w / 2 - 0.02, 0.3 + i * 0.245, 0.215, [160, 110, 68]);
        for (const x of [-w / 4, w / 4]) block(x - 0.03, 0.18 + i * 0.245, 0.215, x + 0.03, 0.2 + i * 0.245, 0.235, [34, 34, 36]);
    }
    lamp(-w / 2 + 0.18, 0.82, 0, 0.4);
}

function stool() {
    b.addLoft([{ y: 0.4, w: 0.18, d: 0.18 }, { y: 0.44, w: 0.18, d: 0.18 }], { sides: 16, steps: 1, color: () => [150, 102, 62] });
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2; b.addTube([[Math.cos(a) * 0.17, 0, Math.sin(a) * 0.17], [Math.cos(a) * 0.1, 0.4, Math.sin(a) * 0.1]], 0.018, 6, [112, 74, 42]); }
}

function tastingTable() {
    // an old barrel with glasses on it
    b.addLoft([{ y: 0, w: 0.3, d: 0.3 }, { y: 0.45, w: 0.38, d: 0.38 }, { y: 0.9, w: 0.3, d: 0.3 }], { sides: 20, steps: 3, color: () => [124, 82, 50] });
    for (const y of [0.15, 0.75]) b.addLoft([{ y, w: 0.35, d: 0.35 }, { y: y + 0.05, w: 0.355, d: 0.355 }], { sides: 20, steps: 1, color: () => [34, 34, 36], open: 'both' });
    block(-0.04, 0.9, -0.14, 0.04, 1.16, -0.06, [30, 44, 30]);
    for (const x of [-0.14, 0.14]) b.addLoft([{ x, z: 0.08, y: 0.9, w: 0.03, d: 0.03 }, { x, z: 0.08, y: 0.97, w: 0.006, d: 0.006 }, { x, z: 0.08, y: 1.05, w: 0.035, d: 0.035 }], { sides: 10, steps: 1, color: () => [190, 200, 205] });
}

function tuningBench() {
    block(-0.75, 0.82, -0.3, 0.75, 0.88, 0.3, [150, 102, 62]);
    for (const x of [-0.68, 0.6]) for (const z of [-0.26, 0.18]) block(x, 0, z, x + 0.08, 0.82, z + 0.08, [82, 54, 32]);
    for (const x of [-0.45, 0.45]) block(x - 0.05, 0.88, -0.06, x + 0.05, 1.0, 0.06, [176, 40, 36]);
    block(-0.85, 1.0, -0.045, 0.85, 1.015, 0.045, [47, 111, 232]);               // a ski in the vices
    block(0.05, 0.88, 0.14, 0.2, 0.96, 0.24, [214, 190, 90]);                     // wax and an iron
    block(-0.2, 0.88, 0.12, -0.02, 0.93, 0.24, [175, 178, 182]);
    block(-0.7, 0.3, -0.26, 0.7, 0.33, 0.24, [112, 74, 42]);
}

function diningBench() {
    diningTable(1.3, 0.7);
    for (const x of [-0.35, 0.35]) b.addLoft([{ x, z: 0, y: 0.772, w: 0.1, d: 0.1 }, { x, z: 0, y: 0.785, w: 0.12, d: 0.12 }], { sides: 14, steps: 1, color: () => [236, 236, 232] });
    block(-0.6, 0.42, 0.42, 0.6, 0.46, 0.68, [150, 102, 62]);
    for (const x of [-0.5, 0.44]) block(x, 0, 0.46, x + 0.06, 0.42, 0.64, [82, 54, 32]);
}

function cornerTable() {
    // the corner bench round two sides of a table, a cloth on it
    cornerBench(1.9, 1.9);
    const before = b.transform!;
    b.transform = before.clone().mul(new pc.Mat4().setTranslate(0.25, 0, 0.25));
    diningTable(1.0, 1.0, true);
    b.transform = before;
}

function longTable(l: number) {
    diningTable(l, 1.0);
    const n = Math.floor(l / 0.62);
    const before = b.transform!;
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
        const x = (i - (n - 1) / 2) * l / n;
        const m = new pc.Mat4().setTRS(new pc.Vec3(x, 0, s * 0.72), new pc.Quat().setFromEulerAngles(0, s > 0 ? 180 : 0, 0), pc.Vec3.ONE);
        b.transform = before.clone().mul(m);
        chair();
        b.transform = before;
        b.addLoft([{ x, z: s * 0.3, y: 0.772, w: 0.1, d: 0.1 }, { x, z: s * 0.3, y: 0.785, w: 0.13, d: 0.13 }], { sides: 14, steps: 1, color: () => [238, 238, 234] });
    }
    for (const x of [-l / 4, l / 4]) {                                            // candlesticks
        b.addTube([[x, 0.77, 0], [x, 1.02, 0]], 0.012, 6, [176, 138, 62]);
        b.addTube([[x, 1.02, 0], [x, 1.16, 0]], 0.014, 6, [240, 232, 210]);
    }
}

function steelTable(l: number) {
    block(-l / 2, 0.86, -0.38, l / 2, 0.9, 0.38, [190, 193, 197]);
    block(-l / 2 + 0.05, 0.3, -0.34, l / 2 - 0.05, 0.33, 0.34, [160, 163, 168]);
    for (const x of [-l / 2 + 0.04, l / 2 - 0.09]) for (const z of [-0.34, 0.29]) block(x, 0, z, x + 0.05, 0.86, z + 0.05, [175, 178, 182]);
    block(-0.9, 0.9, -0.2, -0.45, 0.93, 0.12, [196, 156, 104]);                    // a board, potatoes for the rösti
    for (let k = 0; k < 7; k++) b.addEllipsoid([-0.1 + (k % 4) * 0.1, 0.94, -0.1 + Math.floor(k / 4) * 0.12], [0.05, 0.036, 0.04], { sides: 8, stacks: 6, color: [196, 160, 100] });
}

function mirrorPanel() {
    block(-0.7, 0.9, 0, 0.7, 2.1, 0.01, [168, 186, 196]);
    block(-0.9, 0.82, 0.02, 0.9, 0.86, 0.07, [176, 138, 62]);
}

// ---------- which is which ----------

// The same home with left and right swapped (the view is on the other side)
function mirrored(plan: HomePlan): HomePlan {
    const flip = <T extends { x: number }>(p: T): T => ({ ...p, x: -p.x });
    const span = <T extends { x0: number; x1: number }>(p: T): T => ({ ...p, x0: -p.x1, x1: -p.x0 });
    return {
        ...plan,
        levels: plan.levels.map(l => l.roof?.axis === 'x' ? { ...l, roof: span(l.roof) } : l),
        rooms: plan.rooms.map(r => ({ ...span(r), lamps: r.lamps?.map(([x, z]) => [-x, z] as [number, number]) })),
        openings: plan.openings.map(o => o.axis === 'z' ? { ...o, at: -o.at } : { ...o, from: -o.to, to: -o.from }),
        stairs: plan.stairs.map(st => ({
            ...span(st), up: st.up === '+x' ? '-x' : st.up === '-x' ? '+x' : st.up,
            rails: st.up.endsWith('z') ? st.rails.map(q => (q === 'low' ? 'high' : 'low')) : st.rails
        })),
        start: { ...flip(plan.start), heading: -plan.start.heading }, exit: flip(plan.exit),
        frontDoor: plan.frontDoor?.axis === 'x' ? { ...plan.frontDoor, middle: -plan.frontDoor.middle } : plan.frontDoor,
        beds: plan.beds.map(flip), fires: plan.fires.map(flip),
        margin: { ...plan.margin, x0: plan.margin.x1, x1: plan.margin.x0 },
        furnish: (level, h) => { mirrorPlaces(true); plan.furnish(level, h); mirrorPlaces(false); }
    };
}

const PLANS: Record<string, () => HomePlan> = {
    'STUDIO FLAT': studio, 'RESTORED STADEL': stadel, 'VILLAGE CHALET': villageChalet, 'SKI-IN SKI-OUT CHALET': () => mirrored(skiChalet()),
    'APARTMENT ON BAHNHOFSTRASSE': apartment, 'MOUNTAIN RESTAURANT': restaurant, 'CHALET WITH MATTERHORN VIEW': matterhornChalet, 'PENTHOUSE': penthouse
};

export function homePlan(kind: string): HomePlan {
    return (PLANS[kind] ?? studio)();
}

// The living space, m²: every indoor room
export function planArea(kind: string): number {
    return homePlan(kind).rooms.filter(r => !r.outdoor).reduce((sum, r) => sum + (r.x1 - r.x0) * (r.z1 - r.z0), 0);
}

// The biggest rectangle inside an outline, in the direction of one of its
// walls: its middle, that direction, and half its length and width
export function innerRectangle(outline: Point[]): { x: number; z: number; ux: number; uz: number; halfU: number; halfV: number } {
    const within = (x: number, z: number) => {
        let inner = false;
        for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
            const [xi, zi] = outline[i], [xj, zj] = outline[j];
            if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inner = !inner;
        }
        return inner;
    };
    let best = { x: 0, z: 0, ux: 1, uz: 0, halfU: 0, halfV: 0 };
    const tried: [number, number][] = [];
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const l = Math.hypot(bx - ax, bz - az);
        if (l < 8) continue;
        const ux = (bx - ax) / l, uz = (bz - az) / l;
        if (tried.some(([x, z]) => Math.abs(x * ux + z * uz) > 0.999 || Math.abs(x * uz - z * ux) > 0.999)) continue;
        tried.push([ux, uz]);
        const s = outline.map(([x, z]) => x * ux + z * uz), t = outline.map(([x, z]) => -x * uz + z * ux);
        const s0 = Math.min(...s), t0 = Math.min(...t);
        const columns = Math.ceil(Math.max(...s) - s0), rows = Math.ceil(Math.max(...t) - t0);
        const run = new Array<number>(columns).fill(0);
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < columns; c++) {
                const p = s0 + c + 0.5, q = t0 + r + 0.5;
                run[c] = within(p * ux - q * uz, p * uz + q * ux) ? run[c] + 1 : 0;
            }
            for (let c = 0; c < columns; c++) {
                let low = Infinity;
                for (let e = c; e < columns && run[e] > 0; e++) {
                    low = Math.min(low, run[e]);
                    const w = e - c + 1;
                    if (w * low > best.halfU * best.halfV * 4) {
                        const p = s0 + c + w / 2, q = t0 + r + 1 - low / 2;
                        best = { x: p * ux - q * uz, z: p * uz + q * ux, ux, uz, halfU: w / 2, halfV: low / 2 };
                    }
                }
            }
        }
    }
    return best;
}
