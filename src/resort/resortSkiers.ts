// Other people on the mountain (NPCs = "non-player characters").
//
// Two kinds share the pistes with you:
//   • ADULT SKIERS who carve S-turns down a piste on their own
//   • SKI-SCHOOL CLASSES: an instructor in front with a line of kids
//     following exactly in their tracks (a "snake" of little skiers)
//
// They are not physics skiers like the player. Each one follows a real
// piste line from the map data: it moves along the line and swings left and
// right of it to make turns. That is cheap, so many of them can be on the
// mountain at once, and it keeps them on the piste.
//
// Ski into one and it tumbles over: you get points (the combo from the
// trick system counts too, so knocking a whole class over in a row adds up).
// After a few seconds they get back up and carry on.
//
// Only people near you exist: when one is far away, it is moved to a piste
// close to you again ("recycled"), so the mountain always feels busy.

import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { player } from '../player';
import { settings } from '../settings';
import { scoreKnockdown } from '../tricks';
import { showTrick } from '../hud';
import { firstSteps } from '../firstSteps';
import { roundBuildings } from './keepOut.ts';
import type { ResortGround, PisteShape } from './resortGround.ts';
import type { Point } from './types.ts';

// How many, for each step of the menu's "Other skiers" slider
const CROWDS = [
    { adults: 0, classes: 0 },        // none
    { adults: 10, classes: 1 },       // few
    { adults: 28, classes: 3 },       // normal
    { adults: 60, classes: 5 },       // many
    { adults: 110, classes: 8 },      // lots
    { adults: 180, classes: 12 },     // crowded
    { adults: 260, classes: 16 }      // peak season (February holidays)
];
const KIDS_PER_CLASS = 5;
const KID_SCALE = 0.62;
const KID_SPACING = 2.6;          // metres between kids in the snake

const SPAWN_NEAR = 60;            // never appear closer than this (no popping in)
const SPAWN_FAR = 450;
const RECYCLE_DISTANCE = 650;     // further away than this: move near the player again
const VISIBLE_DISTANCE = 600;

const FIRST_RUN_CLEAR = 180;      // ...and on your very first metres nobody is closer than this
const HIT_DISTANCE = 0.95;        // metres between centres that counts as a hit
const HIT_MIN_SPEED = 2.5;        // m/s: slower than this you just bump past
const DOWN_TIME = 3.5;            // seconds lying in the snow
const GET_UP_TIME = 0.7;

const ADULT_POINTS = 100;
const INSTRUCTOR_POINTS = 150;
const KID_POINTS = 50;
const WHOLE_CLASS_BONUS = 300;

// Smooth movement: how quickly heading, lean and tilt follow (per second)
const TURN_SMOOTHING = 7;
const LEAN_SMOOTHING = 4;
const PITCH_SMOOTHING = 6;
const CATCH_UP = 6;               // m/s faster than skiing, to glide over to a new spot
const SHORT_PIECE = 15;           // shorter bits of piste are ignored (only joins between pistes)
const JOIN_GAP = 30;              // a piste whose top is this close carries on from the end
const MAP_GAP = 130;              // a gap in the map data (one piste in pieces) skiers cross
const REST_TIME = 6;              // seconds standing at the bottom before leaving (when unseen)

// ---------- Piste lines, prepared for following ----------

// A piste's centre line, smoothed: the map draws it as straight pieces
// with sharp corners, and following those made people jump sideways at
// every corner. Points every PATH_STEP metres, each the average of its
// neighbours, and the piste's width evened out the same way.
interface Path { points: Point[]; along: number[]; halves: number[] }
const PATH_STEP = 2;
const PATH_SMOOTHING = 7;         // points each side in the average (14 m)

function smoothPath(points: Point[], along: number[], halves: number[]): Path {
    const length = along[along.length - 1];
    const count = Math.max(2, Math.ceil(length / PATH_STEP) + 1);
    const raw: { x: number; z: number; half: number }[] = [];
    const piecewise: Path = { points, along, halves };
    for (let i = 0; i < count; i++) {
        const p = pointOnLine(piecewise, length * i / (count - 1));
        raw.push({ x: p.x, z: p.z, half: p.half });
    }
    const out: Path = { points: [], along: [], halves: [] };
    for (let i = 0; i < count; i++) {
        // (the window shrinks towards the ends, so the ends stay put)
        const reach = Math.min(PATH_SMOOTHING, i, count - 1 - i);
        let x = 0, z = 0, half = 0, n = 0;
        for (let k = i - reach; k <= i + reach; k++) { x += raw[k].x; z += raw[k].z; n++; }
        const wide = Math.min(PATH_SMOOTHING, Math.max(i, count - 1 - i));
        let m = 0;
        for (let k = Math.max(0, i - wide); k <= Math.min(count - 1, i + wide); k++) { half += raw[k].half; m++; }
        out.points.push([x / n, z / n]);
        out.halves.push(half / m);
        out.along.push(i === 0 ? 0 : out.along[i - 1] + Math.hypot(x / n - out.points[i - 1][0], z / n - out.points[i - 1][1]));
    }
    return out;
}

export interface Line {
    shape: PisteShape;            // the piste (its name, difficulty)
    path: Path;
    length: number;
    downhill: 1 | -1;             // +1: the line is drawn top to bottom
    topHeight: number;            // ground height at its top and bottom (metres)
    bottomHeight: number;
    easy: boolean;                // good for a ski school
    minX: number; maxX: number; minZ: number; maxZ: number;
}

interface LinePoint { x: number; z: number; dirX: number; dirZ: number; half: number }

// The point `d` metres along a line, its direction and the piste half-width there
export function pointOnLine(path: Path, d: number): LinePoint {
    const { points, along, halves } = path;
    const last = along.length - 1;
    d = Math.max(0, Math.min(along[last], d));
    // binary search for the piece that contains d
    let lo = 1, hi = last;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (along[mid] < d) lo = mid + 1; else hi = mid;
    }
    const [ax, az] = points[lo - 1], [bx, bz] = points[lo];
    const piece = along[lo] - along[lo - 1] || 1;
    const t = (d - along[lo - 1]) / piece;
    return {
        x: ax + (bx - ax) * t,
        z: az + (bz - az) * t,
        dirX: (bx - ax) / piece,
        dirZ: (bz - az) / piece,
        half: halves[lo]
    };
}

// ---------- The figures (one mesh per colour scheme) ----------

const JACKETS: RGB[] = [[200, 30, 25], [25, 70, 160], [235, 235, 230], [30, 30, 32], [240, 150, 20], [20, 120, 95], [120, 40, 140], [95, 160, 210]];
const PANTS: RGB[] = [[25, 28, 35], [40, 45, 55], [230, 228, 220], [70, 50, 35], [20, 40, 80]];
const HELMETS: RGB[] = [[20, 20, 22], [235, 235, 235], [200, 30, 25], [30, 60, 120]];
const KID_JACKETS: RGB[] = [[240, 70, 140], [70, 170, 230], [130, 200, 60], [250, 200, 30], [150, 90, 220]];
const BIBS: RGB[] = [[255, 225, 0], [255, 120, 0]];   // the bright vests ski schools give kids
const INSTRUCTOR_JACKET: RGB = [205, 20, 30];          // red, like Swiss ski-school instructors
const SKIN: RGB = [222, 172, 140];
const GLOVE: RGB = [25, 25, 28];
const BOOT: RGB = [45, 48, 55];
const POLE: RGB = [150, 155, 160];
const GOGGLE: RGB = [40, 120, 160];

export interface Look {
    jacket: RGB; pants: RGB; helmet: RGB; skis: RGB; bib?: RGB; poles: boolean;
    // sitting on a chairlift (skis on) or in a gondola cabin (skis in the rack outside)
    seated?: 'chair' | 'cabin';
}

// A smooth, tapering limb from one joint to the next: built standing up
// along y, then turned and moved into place. `radius` is the size at
// each end; `bulge` swells the middle a little (a calf, baggy trousers)
export function limb(m: MeshBuilder, from: Vec3Tuple, to: Vec3Tuple, radius: [number, number], color: RGB, bulge = 1.08, sides = 10) {
    const dir = new pc.Vec3(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const length = dir.length();
    if (length < 1e-4) return;
    dir.mulScalar(1 / length);
    const up = pc.Vec3.UP;
    const axis = new pc.Vec3().cross(up, dir);
    const turn = new pc.Quat();
    if (axis.lengthSq() < 1e-8) turn.setFromEulerAngles(dir.y < 0 ? 180 : 0, 0, 0);
    else turn.setFromAxisAngle(axis.normalize(), Math.acos(Math.max(-1, Math.min(1, up.dot(dir)))) * 180 / Math.PI);
    m.transform = new pc.Mat4().setTRS(new pc.Vec3(from[0], from[1], from[2]), turn, pc.Vec3.ONE);
    const [r0, r1] = radius, mid = (r0 + r1) / 2 * bulge;
    m.addLoft([
        { y: 0, w: r0, d: r0 },
        { y: length * 0.45, w: mid, d: mid },
        { y: length, w: r1, d: r1 }
    ], { sides, steps: 2, color: () => color, open: 'both' });
    m.transform = null;
}

// A skier in a relaxed skiing stance, feet at (0,0,0), facing +z:
// smooth shapes (tapered legs in baggy ski trousers, a padded jacket,
// a helmet with wrap-around goggles), not blocks
export function buildFigure(look: Look): MeshBuilder {
    const m = new MeshBuilder();
    const darker = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
    for (const s of [-1, 1]) {
        const x = 0.11 * s;
        // (sitting: the feet hang down in front of the seat, under the knees)
        const sit = look.seated;
        const ankle: Vec3Tuple = sit ? [x, 0.52, 0.5] : [x, 0.3, 0.1];
        const skis = sit !== 'cabin';
        if (sit) m.transform = new pc.Mat4().setTranslate(0, ankle[1] - 0.3, ankle[2] - 0.1);
        // the ski: narrow in the middle, wider at the tip and tail, the
        // tip curling up, a dark base under a coloured top
        if (skis) m.addLoft([
            { x, y: 0.035, z: -0.74, w: 0.045, d: 0.01 },
            { x, y: 0.02, z: -0.6, w: 0.05, d: 0.012 },
            { x, y: 0.02, z: 0.1, w: 0.036, d: 0.013 },
            { x, y: 0.02, z: 0.72, w: 0.052, d: 0.011 },
            { x, y: 0.05, z: 0.86, w: 0.044, d: 0.009 },
            { x, y: 0.09, z: 0.9, w: 0.03, d: 0.007 }
        ], { axis: 'z', sides: 10, steps: 3, power: 0.35, color: (_a, angle) => Math.sin(angle) > 0 ? look.skis : [30, 30, 32] });
        // binding
        if (skis) m.addRoundedBox([x, 0.05, 0.02], [0.07, 0.04, 0.42], 0.4, [70, 72, 78]);
        // the boot: a hard shell, the cuff leaning forward
        m.addLoft([
            { x, y: 0.05, z: 0.03, w: 0.058, d: 0.155 },
            { x, y: 0.12, z: 0.04, w: 0.064, d: 0.145 },
            { x, y: 0.22, z: 0.06, w: 0.066, d: 0.1 },
            { x, y: 0.33, z: 0.1, w: 0.068, d: 0.085 }
        ], { sides: 12, steps: 2, power: 0.7, color: () => BOOT });
        // buckles
        for (const y of [0.16, 0.26]) m.addRoundedBox([x + 0.06 * s, y, 0.08], [0.012, 0.02, 0.06], 0.5, POLE);
        m.transform = null;
        // shin and thigh in baggy trousers, a rounded knee between them
        // (sitting: the thighs level on the seat)
        const knee: Vec3Tuple = sit ? [x * 1.05, 0.99, 0.42] : [x * 1.05, 0.6, 0.22];
        const hip: Vec3Tuple = [x * 1.15, 0.95, -0.03];
        limb(m, ankle, knee, [0.072, 0.074], look.pants, 1.1);
        limb(m, knee, hip, [0.078, 0.098], look.pants, 1.1);
        m.addEllipsoid(knee, [0.08, 0.082, 0.085], { sides: 10, stacks: 7, color: look.pants });
        // the arm: a padded sleeve to the elbow and the wrist, a cuff, the glove
        const shoulder: Vec3Tuple = [0.19 * s, 1.36, 0.06];
        const elbow: Vec3Tuple = [0.27 * s, 1.14, 0.2];
        // (sitting: the hands resting on the thighs)
        const wrist: Vec3Tuple = sit ? [0.22 * s, 1.13, 0.36] : [0.25 * s, 1.05, 0.37];
        const hand: Vec3Tuple = sit ? [0.2 * s, 1.11, 0.43] : [0.25 * s, 1.02, 0.43];
        limb(m, shoulder, elbow, [0.066, 0.056], look.jacket, 1.1);
        limb(m, elbow, wrist, [0.056, 0.046], look.jacket, 1.05);
        m.addEllipsoid(shoulder, [0.07, 0.07, 0.07], { sides: 10, stacks: 7, color: look.jacket });
        m.addEllipsoid(elbow, [0.058, 0.058, 0.058], { sides: 8, stacks: 6, color: look.jacket });
        m.addEllipsoid(hand, [0.045, 0.055, 0.065], { sides: 10, stacks: 7, color: GLOVE });
        if (look.poles) {
            // grip, shaft and a small basket near the tip
            const tip: Vec3Tuple = [0.31 * s, 0.04, -0.28];
            limb(m, [hand[0], hand[1] + 0.06, hand[2] + 0.02], [hand[0], hand[1] - 0.08, hand[2]], [0.018, 0.016], GLOVE, 1, 6);
            m.addBeam(hand, tip, 0.009, POLE, 5);
            const bx = hand[0] + (tip[0] - hand[0]) * 0.92, by = hand[1] + (tip[1] - hand[1]) * 0.92, bz = hand[2] + (tip[2] - hand[2]) * 0.92;
            m.addEllipsoid([bx, by, bz], [0.04, 0.008, 0.04], { sides: 8, stacks: 3, color: [30, 30, 30] });
        }
    }
    // hips and the jacket: a padded body leaning forward, its hem
    // flaring a little over the trousers, a high collar
    m.addEllipsoid([0, 0.96, -0.05], [0.18, 0.12, 0.14], { sides: 12, stacks: 8, color: look.pants });
    const body = look.bib ?? look.jacket;
    m.addLoft([
        { y: 0.95, z: -0.05, w: 0.19, d: 0.145 },
        { y: 1.02, z: -0.03, w: 0.185, d: 0.14 },
        { y: 1.15, z: 0.0, w: 0.175, d: 0.13 },
        { y: 1.28, z: 0.04, w: 0.195, d: 0.135 },
        { y: 1.38, z: 0.06, w: 0.2, d: 0.12 },
        { y: 1.44, z: 0.08, w: 0.11, d: 0.085 }
    ], { sides: 16, steps: 3, color: (along, angle) => {
        // the bib is a vest: the sleeves' colour shows at the top
        if (look.bib && along > 0.8) return look.jacket;
        // a darker zip down the front
        return Math.abs(Math.cos(angle)) < 0.08 && Math.sin(angle) > 0 ? darker(body, 0.6) : body;
    } });
    // the collar / neck gaiter
    m.addLoft([
        { y: 1.43, z: 0.09, w: 0.075, d: 0.07 },
        { y: 1.53, z: 0.11, w: 0.07, d: 0.068 }
    ], { sides: 12, steps: 1, color: () => darker(look.jacket, 0.75), open: 'both' });
    // head: face (mostly hidden), helmet with a little peak at the back,
    // big wrap-around goggles with their strap
    m.addEllipsoid([0, 1.61, 0.12], [0.09, 0.105, 0.1], { sides: 12, stacks: 8, color: SKIN });
    m.addEllipsoid([0, 1.625, 0.105], [0.118, 0.122, 0.128], { sides: 16, stacks: 8, to: Math.PI * 0.56, color: look.helmet });
    // (the lens: a curved band round the front of the helmet; the strap round the back)
    m.addSurface(1, 12, (r, c) => {
        const a = (-75 + 150 * c / 12) * Math.PI / 180;
        return [Math.sin(a) * 0.128, 1.565 + r * 0.072, 0.115 + Math.cos(a) * 0.128];
    }, { facing: [0, 0, 1], color: () => GOGGLE });
    const strap: Vec3Tuple[] = [];
    for (let k = 0; k <= 10; k++) {
        const a = (75 + 210 * k / 10) * Math.PI / 180;
        strap.push([Math.sin(a) * 0.124, 1.6, 0.115 + Math.cos(a) * 0.124]);
    }
    m.addTube(strap, 0.014, 5, [25, 25, 28]);
    return m;
}

// People sitting in a chair or a cabin, as one shape: `seats` are where
// each one sits (the seat surface under them) and which way they face
// (degrees, 0 = +z). Different clothes for each, picked by `seed`.
export function buildRiders(seats: { x: number; y: number; z: number; heading: number }[], cabin: boolean, seed: number, jacket?: RGB): MeshBuilder {
    const all = new MeshBuilder();
    let n = seed * 7 + 3;
    const random = () => { n = (n * 16807) % 2147483647; return (n - 1) / 2147483646; };
    const matrix = new pc.Mat4(), rotation = new pc.Quat();
    for (const seat of seats) {
        const kid = !jacket && random() < 0.15;
        const figure = buildFigure({
            jacket: jacket ?? (kid ? pick(KID_JACKETS, random) : pick(JACKETS, random)), pants: pick(PANTS, random),
            helmet: pick(HELMETS, random), skis: pick(JACKETS, random), poles: false, seated: cabin ? 'cabin' : 'chair'
        });
        // (the figure's seat is 0.86 m up: its bottom on the seat)
        const scale = kid ? KID_SCALE : 1;
        rotation.setFromEulerAngles(0, seat.heading, 0);
        matrix.setTRS(new pc.Vec3(seat.x, seat.y - 0.86 * scale, seat.z), rotation, new pc.Vec3(scale, scale, scale));
        all.append(figure, matrix);
    }
    return all;
}

function pick<T>(list: T[], random: () => number): T {
    return list[Math.floor(random() * list.length) % list.length];
}

// ---------- Who wears what ----------
// A handful of outfits, shared by many people: 8 for adults, then one for
// each colour of kid. Somebody keeps the same clothes on the piste, in a
// lift queue, sitting on the chair and skiing off at the top.

export const ADULT_OUTFITS = 8;
interface Outfit { look: Look; kid: boolean }
export const OUTFITS: Outfit[] = (() => {
    let seed = 12345;
    // (small repeatable random numbers: the same outfits every time)
    const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const list: Outfit[] = [];
    for (let i = 0; i < ADULT_OUTFITS; i++) {
        list.push({ kid: false, look: {
            jacket: JACKETS[i % JACKETS.length], pants: pick(PANTS, random),
            helmet: pick(HELMETS, random), skis: pick(JACKETS, random), poles: true
        } });
    }
    for (let i = 0; i < KID_JACKETS.length; i++) {
        list.push({ kid: true, look: {
            jacket: KID_JACKETS[i], pants: pick(PANTS, random), helmet: pick(KID_JACKETS, random),
            skis: pick(KID_JACKETS, random), bib: BIBS[i % BIBS.length], poles: false
        } });
    }
    return list;
})();

export interface Seat { x: number; y: number; z: number; heading: number }

// Where a seated figure's own middle goes, so its bottom is on the seat
// (0.86 m up in the figure)
export function seatedY(seat: Seat, outfit: number): number {
    return seat.y - 0.86 * (OUTFITS[outfit].kid ? KID_SCALE : 1);
}

// People in known outfits sitting in a chair or a cabin, as one shape
export function buildSeated(seats: Seat[], outfits: number[], cabin: boolean): MeshBuilder {
    const all = new MeshBuilder();
    seats.forEach((seat, i) => {
        const { look, kid } = OUTFITS[outfits[i]];
        const scale = kid ? KID_SCALE : 1;
        const figure = buildFigure({ ...look, poles: false, seated: cabin ? 'cabin' : 'chair' });
        all.append(figure, new pc.Mat4().setTRS(new pc.Vec3(seat.x, seatedY(seat, outfits[i]), seat.z),
            new pc.Quat().setFromEulerAngles(0, seat.heading, 0), new pc.Vec3(scale, scale, scale)));
    });
    return all;
}

// ---------- Appearing and disappearing ----------
// People only come and go where you can't see it: far away, behind the
// camera, or behind a hill.

const FAR_AWAY = 200;             // m: further than this a person is a dot
const CLOSE_BY = 25;              // m: nearer than this never, you may turn round
export function outOfSight(ground: ResortGround, x: number, z: number, y = ground.baseHeight(x, z)): boolean {
    const camera = cameraEntity.getPosition(), forward = cameraEntity.forward;
    const dx = x - camera.x, dy = y + 1 - camera.y, dz = z - camera.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > FAR_AWAY) return true;
    if (d < CLOSE_BY || Math.hypot(x - player.x, z - player.z) < CLOSE_BY) return false;
    // (outside the picture, with some to spare)
    if ((dx * forward.x + dy * forward.y + dz * forward.z) / d < 0.45) return true;
    // (a hill in between)
    for (let t = 0.1; t < 0.95; t += 0.1) {
        if (ground.baseHeight(camera.x + dx * t, camera.z + dz * t) > camera.y + dy * t + 2.5) return true;
    }
    return false;
}

// ---------- One person ----------

type Kind = 'adult' | 'instructor' | 'kid';

export class Person {
    readonly root = new pc.Entity('Skier NPC');
    private readonly tilt = new pc.Entity('tilt');     // follows the slope and leans into turns
    private readonly body = new pc.Entity('body');     // spins while tumbling
    x = 0; z = 0; y = 0;
    heading = 0;
    lean = 0;
    private pitch = 0;
    private turnRate = 0;             // degrees per second, smoothed
    private pace = 0;                 // metres per second, smoothed

    // knocked over?
    down = 0;                     // seconds left lying in the snow (0 = skiing)
    standing = 1;                 // 0 = lying, 1 = upright (for getting up smoothly)
    private slideX = 0; private slideZ = 0; private spin = 0; private roll = 0;
    private fallSide = 1;

    readonly kind: Kind;
    outfit = -1;                      // which of OUTFITS (-1: something else)
    private readonly instance: pc.MeshInstance;

    // Another shape: sitting on a chair, or standing again
    wear(mesh: pc.Mesh) {
        if (this.instance.mesh !== mesh) this.instance.mesh = mesh;
    }

    // Standing still, turning slowly to face `heading`
    stand(heading: number, dt: number) {
        const turn = ((heading - this.heading) % 360 + 540) % 360 - 180;
        this.heading += turn * (1 - Math.exp(-3 * dt));
        this.pace = 0; this.turnRate = 0;
        this.lean *= Math.exp(-LEAN_SMOOTHING * dt);
    }

    // Sitting on something that moves: exactly there, not on the snow
    placeAt(x: number, y: number, z: number, heading: number) {
        this.x = x; this.y = y; this.z = z;
        this.heading = heading;
        this.lean = 0; this.turnRate = 0; this.pace = 0; this.pitch = NaN;
        this.root.setPosition(x, y, z);
        this.root.setEulerAngles(0, heading, 0);
        this.tilt.setLocalEulerAngles(0, 0, 0);
        this.body.setLocalEulerAngles(0, 0, 0);
        this.body.setLocalPosition(0, 0, 0);
    }

    // Gone (the menu asked for fewer people). The figure's mesh is shared,
    // so it must stay (see the constructor of ResortSkiers)
    remove() {
        this.root.destroy();
    }

    constructor(kind: Kind, mesh: pc.Mesh) {
        this.kind = kind;
        this.instance = new pc.MeshInstance(mesh, vertexColorMaterial);
        this.body.addComponent('render', {
            meshInstances: [this.instance],
            castShadows: true,
            receiveShadows: true
        });
        if (kind === 'kid') this.body.setLocalScale(KID_SCALE, KID_SCALE, KID_SCALE);
        this.tilt.addChild(this.body);
        this.root.addChild(this.tilt);
        this.root.enabled = false;
        app.root.addChild(this.root);
    }

    // Put down somewhere new (no gliding over), facing `heading`
    snap(x: number, z: number, heading: number) {
        this.x = x; this.z = z;
        this.heading = heading;
        this.lean = 0; this.turnRate = 0; this.pace = 0;
        this.pitch = NaN;
    }

    // Ski towards where the line says to be. Normally that is a step
    // ahead; if it is suddenly far (carrying on onto the next piste) glide
    // over instead of jumping. The heading turns smoothly towards the way
    // they go, and they lean into the turn as hard as their speed and the
    // tightness of the turn say.
    moveTo(tx: number, tz: number, dt: number, speed: number) {
        const dx = tx - this.x, dz = tz - this.z;
        const gap = Math.hypot(dx, dz);
        const most = (speed + CATCH_UP) * dt;
        const share = gap > most ? most / gap : 1;
        const moved = gap * share;
        this.x += dx * share;
        this.z += dz * share;
        const k = 1 - Math.exp(-LEAN_SMOOTHING * dt);
        this.pace += (moved / Math.max(dt, 1e-3) - this.pace) * k;
        let rate = 0;
        if (moved > 0.005) {
            const target = Math.atan2(dx, dz) * 180 / Math.PI;
            const change = ((target - this.heading) % 360 + 540) % 360 - 180;
            const turn = change * (1 - Math.exp(-TURN_SMOOTHING * dt));
            this.heading += turn;
            rate = turn / Math.max(dt, 1e-3);
        }
        this.turnRate += (rate - this.turnRate) * k;
        // heading increasing = turning towards +x: lean the top that way
        const lean = Math.atan(this.pace * this.turnRate * Math.PI / 180 / 9.81) * 180 / Math.PI;
        this.lean = Math.max(-35, Math.min(35, -lean));
    }

    get points(): number {
        return this.kind === 'kid' ? KID_POINTS : this.kind === 'instructor' ? INSTRUCTOR_POINTS : ADULT_POINTS;
    }

    get label(): string {
        return this.kind === 'kid' ? 'KID DOWN' : this.kind === 'instructor' ? 'INSTRUCTOR DOWN' : 'SKIER DOWN';
    }

    get radius(): number {
        return this.kind === 'kid' ? HIT_DISTANCE * 0.8 : HIT_DISTANCE;
    }

    // Knocked over by something moving at (vx, vz) m/s
    knock(vx: number, vz: number) {
        this.down = DOWN_TIME;
        this.standing = 0;
        this.slideX = vx * 0.7;
        this.slideZ = vz * 0.7;
        const speed = Math.hypot(vx, vz);
        this.spin = (Math.random() < 0.5 ? -1 : 1) * (200 + speed * 25);
        this.roll = 0;
        this.fallSide = Math.random() < 0.5 ? -1 : 1;
    }

    // While down: slide and tumble to a stop. Returns true while still down.
    updateDown(dt: number): boolean {
        if (this.down <= 0) return false;
        this.down -= dt;
        const friction = Math.exp(-2.2 * dt);
        this.slideX *= friction;
        this.slideZ *= friction;
        this.x += this.slideX * dt;
        this.z += this.slideZ * dt;
        this.spin *= Math.exp(-1.6 * dt);
        this.roll += this.spin * dt;
        if (this.down <= 0) this.down = 0;
        return true;
    }

    // Put the model where the person is
    // (`raised`: standing this far above the snow, on a station's floor)
    place(ground: ResortGround, dt: number, raised = 0) {
        this.y = ground.surfaceHeight(this.x, this.z) + raised;
        const rad = this.heading * Math.PI / 180;
        const fx = Math.sin(rad), fz = Math.cos(rad);
        // slope under the skis: rise per metre ahead → nose down/up
        const rise = (ground.surfaceHeight(this.x + fx * 0.8, this.z + fz * 0.8) - ground.surfaceHeight(this.x - fx * 0.8, this.z - fz * 0.8)) / 1.6;
        const pitch = raised > 0.15 ? 0 : -Math.atan(rise) * 180 / Math.PI;      // (level on a floor)
        this.pitch = Number.isNaN(this.pitch) ? pitch : this.pitch + (pitch - this.pitch) * (1 - Math.exp(-PITCH_SMOOTHING * dt));
        this.root.setPosition(this.x, this.y + ground.drawnLift(this.x, this.z), this.z);
        this.root.setEulerAngles(0, this.heading, 0);
        this.tilt.setLocalEulerAngles(this.pitch, 0, this.lean);

        if (this.down > 0 || this.standing < 1) {
            if (this.down <= 0) this.standing = Math.min(1, this.standing + dt / GET_UP_TIME);
            // lying on the side, rolling while still sliding fast
            const lying = 1 - this.standing;
            const scale = this.kind === 'kid' ? KID_SCALE : 1;
            this.body.setLocalEulerAngles(this.roll * lying, 0, 82 * this.fallSide * lying);
            this.body.setLocalPosition(0, 0.15 * scale * lying, 0);
        } else {
            this.body.setLocalEulerAngles(0, 0, 0);
            this.body.setLocalPosition(0, 0, 0);
        }
    }
}

// ---------- Somebody skiing a piste line ----------

export class Rider {
    line: Line | null = null;
    at = 0;                       // metres along the line
    speed = 10;                   // m/s along the line
    phase = Math.random() * 6.28; // where in the S-turn
    turnRate = 1;                 // S-turns per ~6 s
    swing = 0.5;                  // how far out to the side (share of the piste half-width)
    stopped = false;
    stoppedFor = 0;               // seconds standing at the bottom
    // now and then: pull over to the side of the piste and stop for a
    // while (to wait for friends, look at the view, fix a boot)
    pauses = true;
    pauseIn = 20 + Math.random() * 60;   // seconds of skiing until the next stop
    pausing = 0;                  // seconds of standing left
    pauseBlend = 0;               // 0 skiing .. 1 standing at the side
    pauseSide = 1;                // which side

    // Moves along the line and returns the new spot
    step(dt: number, lines: Line[]): { x: number; z: number } | null {
        const line = this.line;
        if (!line) return null;
        if (!this.stopped) {
            if (this.pausing > 0) {
                this.pausing -= dt;
                this.pauseBlend = Math.min(1, this.pauseBlend + dt * 0.45);
            } else {
                this.pauseBlend = Math.max(0, this.pauseBlend - dt * 0.6);
                if (this.pauses) this.pauseIn -= dt;
                if (this.pauseIn <= 0) {
                    this.pauseIn = 40 + Math.random() * 90;
                    this.pausing = 6 + Math.random() * 14;
                    this.pauseSide = Math.random() < 0.5 ? -1 : 1;
                }
            }
            // (slowing down into the stop, curving over to the side)
            const going = 1 - this.pauseBlend * this.pauseBlend * (3 - 2 * this.pauseBlend);
            this.at += line.downhill * this.speed * dt * going;
            this.phase += dt * this.turnRate * going;
        } else {
            this.stoppedFor += dt;
        }
        const end = line.downhill > 0 ? line.length : 0;
        if (!this.stopped && line.downhill * (this.at - end) >= -2) {
            // end of the piste: carry on down the piste that goes on from
            // here, or stop
            const next = continuation(line, lines);
            if (next) {
                this.line = next.line;
                this.at = next.at;
            } else {
                this.stopped = true;
                this.stoppedFor = 0;
            }
        }
        const p = pointOnLine(this.line!.path, this.at);
        const turns = Math.sin(this.phase) * Math.min(p.half * this.swing, 9);
        const edge = this.pauseSide * Math.min(p.half * 0.8, 14);
        const b = this.pauseBlend * this.pauseBlend * (3 - 2 * this.pauseBlend);
        const side = turns + (edge - turns) * b;
        // right-hand side of the direction of travel
        const sx = -p.dirZ * this.line!.downhill, sz = p.dirX * this.line!.downhill;
        return { x: p.x + sx * side, z: p.z + sz * side };
    }
}

// Where to carry on at the end of a piste:
//   • a piste whose top is right here
//   • a piste this one runs into partway down (pistes join from the side)
//   • the next piece of the same piste across a gap in the map data
//     (real pistes are often drawn in several pieces that don't quite meet)
function continuation(line: Line, lines: Line[]): { line: Line; at: number } | null {
    const p = pointOnLine(line.path, line.downhill > 0 ? line.length : 0);
    let best: { line: Line; at: number } | null = null, bestScore = Infinity;
    for (const other of lines) {
        if (other === line) continue;
        const topAt = other.downhill > 0 ? 0 : other.length;
        const top = pointOnLine(other.path, topAt);
        const d = Math.hypot(top.x - p.x, top.z - p.z);
        const onFrom = { line: other, at: topAt + other.downhill };
        if (d < JOIN_GAP) {
            if (d < bestScore) { bestScore = d; best = onFrom; }
        } else if (d < MAP_GAP && other.topHeight <= line.bottomHeight + 5) {
            // (only downhill, and second choice: a real join is better)
            const sameName = !!line.shape.info.name && other.shape.info.name === line.shape.info.name;
            const score = d + (sameName ? 20 : 60);
            if (score < bestScore) { bestScore = score; best = onFrom; }
        }
        // running into the side of another piste
        if (p.x < other.minX - JOIN_GAP || p.x > other.maxX + JOIN_GAP ||
            p.z < other.minZ - JOIN_GAP || p.z > other.maxZ + JOIN_GAP) continue;
        const { points, along } = other.path;
        for (let i = 0; i < points.length; i++) {
            const side = Math.hypot(points[i][0] - p.x, points[i][1] - p.z);
            if (side >= JOIN_GAP) continue;
            const left = other.downhill > 0 ? other.length - along[i] : along[i];
            if (left < 40) continue;
            const score = side + 5;
            if (score < bestScore) { bestScore = score; best = { line: other, at: along[i] }; }
        }
    }
    return best;
}

interface Adult { person: Person; rider: Rider; finished: boolean }

interface SkiClass {
    instructor: Person;
    rider: Rider;
    kids: Person[];
    trail: { x: number; z: number; d: number }[];   // where the instructor has been
    trailLength: number;
    knocked: Set<Person>;                           // kids down during this "attack"
}

// ---------- Everybody ----------

export class ResortSkiers {
    private readonly lines: Line[] = [];        // pistes people ski down
    private readonly links: Line[] = [];        // ...and the short pieces between them
    private readonly adults: Adult[] = [];
    private readonly classes: SkiClass[] = [];
    private started = false;      // false until the first update
    private lastX = 0;
    private lastZ = 0;

    private readonly ground: ResortGround;
    // the figures' meshes, shared by many people
    private readonly adultMeshes: pc.Mesh[] = [];
    private readonly kidMeshes: pc.Mesh[] = [];
    private readonly instructorMesh: pc.Mesh;
    private slider = -1;
    private crowd = -1;               // the crowd (adults, classes) the people were made for

    constructor(ground: ResortGround) {
        this.ground = ground;
        for (const shape of ground.shapes) {
            if (shape.piste.area || !shape.groomed || shape.points.length < 2) continue;
            if (shape.info.difficulty === 'sled') continue;        // (no skiing on the sled run)
            const length = shape.along[shape.along.length - 1];
            if (length < SHORT_PIECE) continue;
            const [sx, sz] = shape.points[0], [ex, ez] = shape.points[shape.points.length - 1];
            let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
            for (const [x, z] of shape.points) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
            }
            const difficulty = shape.info.difficulty;
            const path = smoothPath(shape.points, shape.along, shape.halves);
            roundBuildings(path);
            const startHeight = ground.baseHeight(sx, sz), endHeight = ground.baseHeight(ex, ez);
            const line: Line = {
                shape, path, length: path.along[path.along.length - 1],
                downhill: startHeight >= endHeight ? 1 : -1,
                topHeight: Math.max(startHeight, endHeight), bottomHeight: Math.min(startHeight, endHeight),
                easy: difficulty === 'green' || difficulty === 'blue',
                minX, maxX, minZ, maxZ
            };
            // (short pieces only join pistes together: nobody starts on one)
            this.links.push(line);
            if (length >= 150) this.lines.push(line);
        }

        const device = app.graphicsDevice;
        // (shared by many people: see OUTFITS)
        const { adultMeshes, kidMeshes } = this;
        for (const { look, kid } of OUTFITS) (kid ? kidMeshes : adultMeshes).push(buildFigure(look).toMesh(device));
        this.instructorMesh = buildFigure({
            jacket: INSTRUCTOR_JACKET, pants: [20, 20, 25], helmet: [20, 20, 22], skis: [230, 230, 230], poles: true
        }).toMesh(device);
        // (people come and go with the menu's slider: removing one must not
        // destroy the mesh the others still use)
        for (const mesh of [...adultMeshes, ...kidMeshes, this.instructorMesh]) mesh.incRefCount();
        this.fitCrowd();
    }

    // As many people as the menu's "Other skiers" slider asks for
    private fitCrowd() {
        const step = Math.max(0, Math.min(CROWDS.length - 1, Math.round(settings.npcs)));
        const full = CROWDS[step];
        // (fewer early and late, and nobody at night: see liftHours.ts)
        const want = { adults: Math.round(full.adults * this.dayCrowd), classes: Math.round(full.classes * this.dayClasses) };
        // (too many: they go one by one, while you aren't looking; all at
        // once if you've just changed the menu's slider)
        const now = this.slider !== step;
        this.slider = step;
        for (let i = this.adults.length - 1; i >= 0 && this.adults.length > want.adults; i--) {
            const { person } = this.adults[i];
            if (!now && person.root.enabled && !outOfSight(this.ground, person.x, person.z)) continue;
            person.remove();
            this.adults.splice(i, 1);
        }
        const key = want.adults * 1000 + want.classes;
        if (key === this.crowd) return;
        this.crowd = key;
        while (this.adults.length < want.adults) {
            this.adults.push({ person: this.makeAdult(this.adults.length), rider: new Rider(), finished: false });
        }
        while (this.classes.length > want.classes) {
            const group = this.classes.pop()!;
            group.instructor.remove();
            for (const kid of group.kids) kid.remove();
        }
        while (this.classes.length < want.classes) {
            const c = this.classes.length;
            const kids: Person[] = [];
            for (let k = 0; k < KIDS_PER_CLASS; k++) kids.push(new Person('kid', this.kidMeshes[(c * 2 + k) % this.kidMeshes.length]));
            this.classes.push({
                instructor: new Person('instructor', this.instructorMesh), rider: new Rider(),
                kids, trail: [], trailLength: 0, knocked: new Set()
            });
        }
    }

    // The groomed pistes' lines (also used by the jobs: see resortJobs.ts)
    get pisteLines(): Line[] {
        return this.lines;
    }

    // Someone waiting in a lift queue (liftQueues.ts)
    makeAdult(i: number): Person {
        const person = new Person('adult', this.adultMeshes[i % this.adultMeshes.length]);
        person.outfit = i % this.adultMeshes.length;
        return person;
    }

    // Somebody in one of the OUTFITS, and that outfit's shape standing and
    // sitting (a chairlift's riders: liftQueues.ts)
    makePerson(outfit: number): Person {
        if (!OUTFITS[outfit].kid) return this.makeAdult(outfit);
        const person = this.makeKid(outfit - ADULT_OUTFITS);
        person.outfit = outfit;
        return person;
    }

    standing(outfit: number): pc.Mesh {
        return OUTFITS[outfit].kid ? this.kidMeshes[outfit - ADULT_OUTFITS] : this.adultMeshes[outfit];
    }

    private readonly seatedMeshes: pc.Mesh[] = [];
    seated(outfit: number): pc.Mesh {
        if (!this.seatedMeshes[outfit]) {
            const mesh = buildFigure({ ...OUTFITS[outfit].look, poles: false, seated: 'chair' }).toMesh(app.graphicsDevice);
            mesh.incRefCount();
            this.seatedMeshes[outfit] = mesh;
        }
        return this.seatedMeshes[outfit];
    }

    // Somebody has skied to the bottom of a piste: does a lift want them?
    // Then they go there (liftQueues.ts), and somebody else comes in their
    // place, on another piste
    private toLift: ((person: Person) => Person | null) | null = null;
    setLiftGoers(toLift: (person: Person) => Person | null) {
        this.toLift = toLift;
    }

    // The pistes people ski, the short pieces between them too
    get pisteLinks(): Line[] {
        return this.links;
    }

    // A ski-school kid of your own (for the ski-school job)
    makeKid(i: number): Person {
        return new Person('kid', this.kidMeshes[i % this.kidMeshes.length]);
    }

    // For tests
    get people(): Person[] {
        return [...this.adults.map(a => a.person), ...this.classes.flatMap(g => [g.instructor, ...g.kids])];
    }

    // Choose a spot on a piste some distance from the player
    // During your race its piste is closed (see ResortRaces.onClosedCourse):
    // nobody skis there, and anyone on it goes elsewhere
    private closed: ((x: number, z: number) => boolean) | null = null;
    // how many of the crowd are out now (0..1; the ski school only in its hours)
    private dayCrowd = 1;
    private dayClasses = 1;
    setTimeOfDay(crowd: number, classes: number) {
        this.dayCrowd = crowd;
        this.dayClasses = classes;
    }
    setClosed(closed: ((x: number, z: number) => boolean) | null) {
        this.closed = closed;
    }

    private placeRider(rider: Rider, easyOnly: boolean): boolean {
        const px = player.x, pz = player.z;
        // (only one ski class per piste, if there is a choice)
        const taken = new Set(easyOnly ? this.classes.map(c => c.rider !== rider ? c.rider.line : null) : []);
        let near = this.lines.filter(l =>
            (!easyOnly || l.easy) &&
            px > l.minX - SPAWN_FAR && px < l.maxX + SPAWN_FAR &&
            pz > l.minZ - SPAWN_FAR && pz < l.maxZ + SPAWN_FAR);
        const free = near.filter(l => !taken.has(l));
        if (free.length > 0) near = free;
        // at the start nobody can see them appear, so they may be close
        // (a new player's first metres: the piste to themselves)
        const closest = firstSteps() === 0 ? FIRST_RUN_CLEAR : this.started ? SPAWN_NEAR : 15;
        for (let attempt = 0; attempt < 25 && near.length > 0; attempt++) {
            const line = near[Math.floor(Math.random() * near.length)];
            const at = Math.random() * line.length;
            // leave room for a few turns before the end
            const left = line.downhill > 0 ? line.length - at : at;
            if (left < 80) continue;
            const p = pointOnLine(line.path, at);
            const d = Math.hypot(p.x - px, p.z - pz);
            if (d < closest || d > SPAWN_FAR) continue;
            if (this.closed?.(p.x, p.z)) continue;
            if (this.started && !outOfSight(this.ground, p.x, p.z)) continue;
            rider.line = line;
            rider.at = at;
            rider.stopped = false;
            rider.stoppedFor = 0;
            rider.pausing = 0;
            rider.pauseBlend = 0;
            return true;
        }
        rider.line = null;
        return false;
    }

    // At the bottom of a piste that doesn't go on: after a short rest they
    // leave (they go somewhere else when you aren't looking), so people
    // never pile up there
    private restedAtBottom(rider: Rider, person: Person): boolean {
        if (!rider.stopped) return false;
        if (this.farFromPlayer(person.x, person.z, 250)) return true;
        return rider.stoppedFor >= REST_TIME && outOfSight(this.ground, person.x, person.z);
    }

    private farFromPlayer(x: number, z: number, distance: number): boolean {
        return Math.hypot(x - player.x, z - player.z) > distance;
    }

    update(dt: number) {
        dt = Math.min(dt, 0.1);
        this.fitCrowd();
        // after a jump across the map (teleport) it is like starting again
        if (Math.hypot(player.x - this.lastX, player.z - this.lastZ) > 200) this.started = false;
        this.lastX = player.x;
        this.lastZ = player.z;
        for (const adult of this.adults) this.updateAdult(adult, dt);
        for (const group of this.classes) this.updateClass(group, dt);
        this.started = true;
    }

    private updateAdult(adult: Adult, dt: number) {
        const { rider } = adult;
        // (at the bottom: into the lift's queue, if there is one here)
        if (rider.stopped && rider.line && !adult.finished && adult.person.down <= 0 && adult.person.standing >= 1) {
            adult.finished = true;
            const other = this.toLift?.(adult.person);
            if (other) {
                adult.person = other;
                other.root.enabled = false;
                rider.line = null;
            }
        }
        const { person } = adult;
        const needsPlace = !rider.line || (this.farFromPlayer(person.x, person.z, RECYCLE_DISTANCE) && person.down <= 0)
            || this.restedAtBottom(rider, person) || !!this.closed?.(person.x, person.z);
        if (needsPlace) {
            if (!this.placeRider(rider, false)) { person.root.enabled = false; return; }
            rider.speed = 7 + Math.random() * 8;
            rider.turnRate = 0.7 + Math.random() * 0.7;
            rider.swing = 0.35 + Math.random() * 0.4;
            const p = rider.step(0, this.links)!;
            person.snap(p.x, p.z, this.lineHeading(rider));
            person.down = 0; person.standing = 1;
            adult.finished = false;
        }

        if (!person.updateDown(dt) && person.standing >= 1) {
            this.ski(person, rider, dt);
        } else if (person.down <= 0 && person.standing < 1) {
            // getting up: back onto the line where they fell
            this.rejoin(rider, person);
        }
        this.finish(person, dt);
    }

    private updateClass(group: SkiClass, dt: number) {
        const { instructor, rider, kids } = group;
        const needsPlace = !rider.line || this.farFromPlayer(instructor.x, instructor.z, RECYCLE_DISTANCE)
            || this.restedAtBottom(rider, instructor)
            || (!!this.closed && (this.closed(instructor.x, instructor.z) || kids.some(k => this.closed!(k.x, k.z))));
        if (needsPlace) {
            if (!this.placeRider(rider, true)) {
                instructor.root.enabled = false;
                for (const kid of kids) kid.root.enabled = false;
                return;
            }
            rider.speed = 4 + Math.random() * 1.5;      // slow, for the kids
            rider.turnRate = 0.9;
            rider.swing = 0.45;
            // lay a trail behind the instructor so the kids start in a line
            group.trail = [];
            group.trailLength = 0;
            const back = new Rider();
            back.pauses = false;
            Object.assign(back, { line: rider.line, phase: rider.phase, turnRate: rider.turnRate, swing: rider.swing, speed: rider.speed });
            const behind = (KIDS_PER_CLASS + 1) * KID_SPACING / rider.speed;
            back.at = rider.at - rider.line!.downhill * rider.speed * behind;
            back.phase -= rider.turnRate * behind;
            for (let i = 0; i <= 40; i++) {
                const p = back.step(i === 0 ? 0 : behind / 40, this.links)!;
                this.addTrail(group, p.x, p.z);
            }
            const end = group.trail[group.trail.length - 1];
            instructor.snap(end.x, end.z, this.lineHeading(rider));
            Object.assign(rider, { at: back.at, phase: back.phase, line: back.line, stopped: false });
            instructor.down = 0; instructor.standing = 1;
            kids.forEach((kid, i) => {
                const spot = this.trailPoint(group, group.trailLength - (i + 1) * KID_SPACING)!;
                kid.snap(spot.x, spot.z, this.lineHeading(rider));
                kid.down = 0; kid.standing = 1;
            });
            group.knocked.clear();
        }

        // The instructor waits while any kid is down (as a real instructor would)
        const kidDown = kids.some(k => k.down > 0 || k.standing < 1);
        if (!instructor.updateDown(dt) && instructor.standing >= 1) {
            if (!kidDown) {
                this.ski(instructor, rider, dt);
                this.addTrail(group, instructor.x, instructor.z);
            }
        } else if (instructor.down <= 0 && instructor.standing < 1) {
            this.rejoin(rider, instructor);
        }
        this.finish(instructor, dt);

        // Kids follow the instructor's trail, one behind the other
        const instructorDown = instructor.down > 0 || instructor.standing < 1;
        kids.forEach((kid, i) => {
            if (!kid.updateDown(dt) && kid.standing >= 1) {
                const spot = this.trailPoint(group, group.trailLength - (i + 1) * KID_SPACING);
                if (spot && !instructorDown && !kidDown) kid.moveTo(spot.x, spot.z, dt, rider.speed);
            } else if (kid.down <= 0 && kid.standing < 1) {
                // back into the line once up again
                const spot = this.trailPoint(group, group.trailLength - (i + 1) * KID_SPACING);
                if (spot) { kid.x += (spot.x - kid.x) * 0.15; kid.z += (spot.z - kid.z) * 0.15; }
            }
            this.finish(kid, dt);
        });
        if (!kids.some(k => k.down > 0)) group.knocked.clear();
    }

    private addTrail(group: SkiClass, x: number, z: number) {
        const last = group.trail[group.trail.length - 1];
        if (last) {
            const step = Math.hypot(x - last.x, z - last.z);
            if (step < 0.25) return;
            group.trailLength += step;
        }
        group.trail.push({ x, z, d: group.trailLength });
        // forget the old part of the trail
        const keep = (KIDS_PER_CLASS + 3) * KID_SPACING;
        while (group.trail.length > 2 && group.trail[1].d < group.trailLength - keep) group.trail.shift();
    }

    private trailPoint(group: SkiClass, d: number): { x: number; z: number } | null {
        const trail = group.trail;
        if (trail.length === 0) return null;
        if (d <= trail[0].d) return trail[0];
        for (let i = 1; i < trail.length; i++) {
            if (trail[i].d >= d) {
                const a = trail[i - 1], b = trail[i];
                const t = (d - a.d) / ((b.d - a.d) || 1);
                return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
            }
        }
        return trail[trail.length - 1];
    }

    // Skiing along the rider's line: move, face the way they go, lean into turns
    private ski(person: Person, rider: Rider, dt: number) {
        const p = rider.step(dt, this.links);
        if (!p) return;
        person.moveTo(p.x, p.z, dt, rider.stopped ? 0 : rider.speed);
    }

    // Which way the line goes down at the rider's spot (degrees)
    private lineHeading(rider: Rider): number {
        const line = rider.line!;
        const p = pointOnLine(line.path, rider.at);
        return Math.atan2(p.dirX * line.downhill, p.dirZ * line.downhill) * 180 / Math.PI;
    }

    // After getting up: carry on from the nearest point of the line
    private rejoin(rider: Rider, person: Person) {
        if (!rider.line) return;
        let best = rider.at, bestD = Infinity;
        for (let d = rider.at - 40; d <= rider.at + 40; d += 2) {
            const p = pointOnLine(rider.line.path, d);
            const dist = Math.hypot(p.x - person.x, p.z - person.z);
            if (dist < bestD) { bestD = dist; best = d; }
        }
        rider.at = best;
        const p = rider.step(0, this.links);
        if (p) { person.x += (p.x - person.x) * 0.15; person.z += (p.z - person.z) * 0.15; }
    }

    // Show, place and check for a hit by the player
    private finish(person: Person, dt: number) {
        const far = this.farFromPlayer(person.x, person.z, VISIBLE_DISTANCE);
        person.root.enabled = !far;
        if (far) return;
        person.place(this.ground, dt);
        this.checkHit(person);
    }

    private checkHit(person: Person) {
        if (person.down > 0 || person.standing < 1 || player.riding || player.onCarpet || player.towed >= 0) return;
        const dx = person.x - player.x, dz = person.z - player.z;
        if (dx * dx + dz * dz > person.radius * person.radius) return;
        if (Math.abs(player.y - person.y) > 1.6) return;      // jumped over them
        if (player.speed < HIT_MIN_SPEED || player.onFoot) return;

        const rad = player.heading * Math.PI / 180;
        const vx = Math.sin(rad) * player.speed, vz = Math.cos(rad) * player.speed;
        person.knock(vx, vz);
        player.speed *= person.kind === 'kid' ? 0.92 : 0.8;   // the bump slows you down
        // (on the first run: nothing to be proud of)
        if (firstSteps() < 2) {
            showTrick('CAREFUL! GIVE THE OTHERS PLENTY OF ROOM', 2.5);
            return;
        }
        scoreKnockdown(person.label, person.points);

        // The whole class knocked over in one go: bonus
        if (person.kind === 'kid') {
            const group = this.classes.find(g => g.kids.includes(person));
            if (group) {
                group.knocked.add(person);
                if (group.knocked.size === group.kids.length) {
                    scoreKnockdown('WHOLE CLASS DOWN', WHOLE_CLASS_BONUS);
                    group.knocked.clear();
                }
            }
        }
    }
}
