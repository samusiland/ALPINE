import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';

// --------------------------------------------------
// THE ANIMALS' BODIES (resort/wildlife.ts moves them)
// Built from smooth shapes, in the real animals' sizes (metres) and
// winter coats; each kind's shapes are made once and shared by all of
// them. A four-legged animal is jointed like the real one: the body, the
// neck (it lowers to graze), the head, and each leg in two parts (it
// bends at the knee or hock) so it can walk, trot and gallop.
//   - ALPINE IBEX: stocky, dark brown-grey in winter with a pale belly;
//     the males have long, heavy horns sweeping back in an arc, with
//     knobbly ridges across the front; the females small, thin ones
//   - CHAMOIS: slimmer and longer-legged, nearly black in winter, the face
//     white with a dark stripe from the horns through the eye to the
//     muzzle, short black horns hooked back at the tip, a pale rump
//   - MOUNTAIN HARE: all white in winter, black tips to the ears, long
//     hind feet
//   - ALPINE CHOUGH: a glossy black crow with a yellow bill and red legs;
//     broad wings with "fingered" tips
// Facing +z, standing on y = 0.
// --------------------------------------------------

export type Kind = 'ibex' | 'ibexFemale' | 'chamois';

// (rest angles in degrees, + = the foot forwards; the lower's is to the upper)
export interface Leg { upper: pc.Entity; lower: pc.Entity; front: boolean; side: number; rest: number; restLower: number }
export interface Quadruped {
    root: pc.Entity;
    body: pc.Entity;
    neck: pc.Entity;
    head: pc.Entity;
    legs: Leg[];            // left front, right front, left hind, right hind
    bodyY: number;
    neckRest: number;       // degrees
}

interface Spec {
    length: number;         // the body, rump to chest
    bodyY: number;          // height of the body's middle
    girth: number;          // 1 = an ibex's
    neckLength: number;
    headLength: number;
    back: RGB; flank: RGB; belly: RGB; leg: RGB; face: RGB; muzzle: RGB;
    rump?: RGB;             // a pale patch on the rump (chamois)
    horns: 'ibex' | 'ibexFemale' | 'chamois';
    beard?: boolean;
}

const SPECS: Record<Kind, Spec> = {
    // a big male: 0.9 m at the shoulder, about 100 kg
    ibex: { length: 1.2, bodyY: 0.7, girth: 1.05, neckLength: 0.3, headLength: 0.3,
        back: [62, 52, 42], flank: [78, 67, 55], belly: [168, 156, 138], leg: [44, 37, 30], face: [76, 65, 53], muzzle: [56, 47, 38], horns: 'ibex', beard: true },
    // females: smaller, lighter, a greyer brown
    ibexFemale: { length: 1.0, bodyY: 0.6, girth: 0.82, neckLength: 0.27, headLength: 0.25,
        back: [96, 82, 64], flank: [112, 97, 78], belly: [190, 180, 160], leg: [70, 59, 47], face: [104, 90, 72], muzzle: [78, 66, 52], horns: 'ibexFemale' },
    // 0.78 m at the shoulder, about 40 kg
    chamois: { length: 0.98, bodyY: 0.56, girth: 0.74, neckLength: 0.34, headLength: 0.24,
        back: [40, 32, 27], flank: [50, 40, 33], belly: [92, 78, 64], leg: [30, 25, 21], face: [222, 212, 192], muzzle: [36, 30, 26], rump: [140, 124, 102], horns: 'chamois' }
};

// a little unevenness in a coat colour (no fur is one flat colour)
function mottle(c: RGB, k: number): RGB {
    const n = Math.sin(k * 12.9898) * 43758.5453;
    const v = 0.92 + 0.16 * (n - Math.floor(n));
    return [c[0] * v, c[1] * v, c[2] * v];
}

function mix(a: RGB, b: RGB, t: number): RGB {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function smooth(e0: number, e1: number, x: number) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
}

let furMaterial: pc.StandardMaterial | null = null;
let hornMaterial: pc.StandardMaterial | null = null;

export function animalMaterials(macro: MacroMaps) {
    if (!furMaterial) {
        furMaterial = new pc.StandardMaterial();
        furMaterial.diffuseVertexColor = true;
        furMaterial.vertexColorGamma = true;        // (the colours below are ordinary sRGB ones)
        furMaterial.useMetalness = true;
        furMaterial.metalness = 0;
        furMaterial.gloss = 0.12;         // (fur: matte, no shine)
        applyMountainLight(furMaterial, macro);
        furMaterial.update();
        hornMaterial = new pc.StandardMaterial();
        hornMaterial.diffuseVertexColor = true;
        hornMaterial.vertexColorGamma = true;
        hornMaterial.useMetalness = true;
        hornMaterial.metalness = 0;
        hornMaterial.gloss = 0.42;        // (horn, eyes, bills, hooves: a soft sheen)
        applyMountainLight(hornMaterial, macro);
        hornMaterial.update();
    }
    return { fur: furMaterial, horn: hornMaterial! };
}

interface QuadMeshes {
    body: pc.Mesh; neck: pc.Mesh; head: pc.Mesh; headHard: pc.Mesh;
    upperFront: pc.Mesh; lowerFront: pc.Mesh; upperHind: pc.Mesh; lowerHind: pc.Mesh; hoof: pc.Mesh;
    front: { y: number; z: number; x: number; upper: number; lower: number };
    hind: { y: number; z: number; x: number; upper: number; lower: number };
    neckAt: Vec3Tuple; headAt: Vec3Tuple; neckRest: number;
}

const built = new Map<Kind, QuadMeshes>();

function buildQuadruped(kind: Kind): QuadMeshes {
    const s = SPECS[kind];
    const device = app.graphicsDevice;
    const L = s.length, G = s.girth;
    const W = 0.2 * G, D = 0.24 * G;

    // ---- body (with the tail) ----
    const body = new MeshBuilder();
    const coat = (along: number, angle: number): RGB => {
        const up = Math.sin(angle);             // +1 = the back, -1 = the belly
        let c = up > 0 ? mix(s.flank, s.back, smooth(0.2, 0.9, up)) : mix(s.flank, s.belly, smooth(-0.35, -0.85, up));
        if (s.rump && along < 0.14) c = mix(c, s.rump, smooth(0.14, 0.04, along) * smooth(-0.6, 0.2, up));
        return mottle(c, along * 31 + angle * 7);
    };
    body.addLoft([
        { z: -0.56 * L, y: 0.03, w: 0.3 * W, d: 0.3 * D },
        { z: -0.49 * L, y: 0.04, w: 0.8 * W, d: 0.82 * D },
        { z: -0.3 * L, y: 0.01, w: 0.96 * W, d: 0.95 * D },
        { z: 0, y: -0.02, w: W, d: D },
        { z: 0.27 * L, y: 0.01, w: 0.92 * W, d: 1.02 * D },
        { z: 0.43 * L, y: 0.06, w: 0.74 * W, d: 0.92 * D },
        { z: 0.54 * L, y: 0.07, w: 0.42 * W, d: 0.56 * D }
    ], { axis: 'z', sides: 18, steps: 4, color: coat });
    // a short tail, held down
    body.addLoft([
        { z: -0.55 * L, y: 0.12 * G, w: 0.035 * G, d: 0.03 * G },
        { z: -0.6 * L, y: 0.06 * G, w: 0.03 * G, d: 0.025 * G },
        { z: -0.61 * L, y: 0.0, w: 0.012, d: 0.01 }
    ], { axis: 'z', sides: 8, color: () => mottle(s.rump ? [32, 26, 22] : s.back, 3) });

    // ---- neck: up and forwards from the withers ----
    const n = s.neckLength / 0.3;
    const neck = new MeshBuilder();
    neck.addLoft([
        { z: -0.06, y: -0.06, w: 0.12 * G, d: 0.16 * G },
        { z: 0.06 * n, y: 0.06 * n, w: 0.095 * G, d: 0.13 * G },
        { z: 0.17 * n, y: 0.17 * n, w: 0.07 * G, d: 0.095 * G },
        { z: 0.25 * n, y: 0.25 * n, w: 0.058 * G, d: 0.075 * G }
    ], { axis: 'z', sides: 14, color: (along, angle) => mottle(Math.sin(angle) < -0.3 && kind !== 'chamois' ? mix(s.flank, s.belly, 0.5) : (kind === 'chamois' && Math.sin(angle) < -0.5 && along > 0.6 ? [180, 168, 146] : s.flank), along * 11 + angle) });

    // ---- head: skull to muzzle ----
    const h = s.headLength / 0.26;
    const head = new MeshBuilder();
    const faceColour = (along: number, angle: number): RGB => {
        const side = Math.cos(angle);
        if (kind === 'chamois') {
            // white face, a dark band from the horns through the eye down
            // to the corner of the mouth, dark muzzle
            const band = Math.abs(Math.abs(side) - 0.75) < 0.28 && Math.sin(angle) > -0.6;
            if (along > 0.85) return s.muzzle;
            return band ? [34, 28, 24] : mottle(s.face, along * 5);
        }
        return mottle(mix(s.face, s.muzzle, smooth(0.5, 0.95, along)), along * 9 + angle);
    };
    head.addLoft([
        { z: -0.05 * h, y: 0.02 * h, w: 0.05 * G, d: 0.055 * G },
        { z: 0.0, y: 0.03 * h, w: 0.064 * G, d: 0.07 * G },
        { z: 0.1 * h, y: 0.0, w: 0.052 * G, d: 0.058 * G },
        { z: 0.2 * h, y: -0.03 * h, w: 0.036 * G, d: 0.042 * G },
        { z: 0.255 * h, y: -0.04 * h, w: 0.026 * G, d: 0.03 * G }
    ], { axis: 'z', sides: 14, color: faceColour });
    // ears: small, pointed, out to the sides and back
    for (const side of [-1, 1]) {
        head.transform = new pc.Mat4().setTRS(new pc.Vec3(side * 0.06 * G, 0.07 * h, -0.02 * h), new pc.Quat().setFromEulerAngles(-30, side * 30, side * -50), pc.Vec3.ONE);
        head.addEllipsoid([0, 0.04 * G, 0], [0.02 * G, 0.05 * G, 0.01 * G], { color: kind === 'chamois' ? [200, 190, 170] : s.face, sides: 10, stacks: 6 });
        head.transform = null;
    }
    if (s.beard) head.addEllipsoid([0, -0.07 * h, 0.17 * h], [0.018, 0.045, 0.02], { color: [48, 40, 32], sides: 8, stacks: 6 });

    // the hard bits: eyes, nose, horns
    const hard = new MeshBuilder();
    for (const side of [-1, 1]) {
        hard.addEllipsoid([side * 0.052 * G, 0.035 * h, 0.06 * h], [0.012, 0.012, 0.014], { color: [12, 10, 9], sides: 8, stacks: 6 });
        hard.addEllipsoid([side * 0.012, -0.03 * h, 0.258 * h], [0.009, 0.007, 0.006], { color: [18, 16, 15], sides: 6, stacks: 4 });
    }
    addHorns(hard, s.horns, G, h);

    // ---- legs: upper (to the knee / hock) and lower (to the hoof) ----
    const frontPivot = { x: 0.105 * G, y: s.bodyY - 0.08 * G, z: 0.36 * L };
    const hindPivot = { x: 0.11 * G, y: s.bodyY - 0.02 * G, z: -0.4 * L };
    const frontUpper = frontPivot.y * 0.48, frontLower = frontPivot.y * 0.52;
    // (the hind leg: hip to hock angled back a little, then the cannon
    // straight down to the hoof)
    const hindUpper = hindPivot.y * 0.52 / Math.cos(15 * Math.PI / 180), hindLower = hindPivot.y * 0.48;
    const legColour = (top: RGB) => (along: number, angle: number): RGB => mottle(mix(top, s.leg, smooth(0.1, 0.7, along)), along * 13 + angle * 3);
    const upper = (len: number, thick: number) => {
        const b = new MeshBuilder();
        b.addLoft([
            { y: 0.1 * G, w: 0.075 * G * thick, d: 0.11 * G * thick },
            { y: -0.35 * len, w: 0.06 * G * thick, d: 0.08 * G * thick },
            { y: -0.85 * len, w: 0.036 * G, d: 0.046 * G },
            { y: -1.03 * len, w: 0.032 * G, d: 0.04 * G }
        ], { sides: 12, color: legColour(s.flank) });
        return b.toMesh(device);
    };
    const lower = (len: number) => {
        const b = new MeshBuilder();
        b.addLoft([
            { y: 0.03, w: 0.031 * G, d: 0.04 * G },
            { y: -0.3 * len, w: 0.022 * G, d: 0.027 * G },
            { y: -0.75 * len, w: 0.02 * G, d: 0.024 * G },
            { y: -0.88 * len, w: 0.026 * G, d: 0.03 * G },
            { y: -0.93 * len, w: 0.024 * G, d: 0.028 * G }
        ], { sides: 10, color: legColour(s.leg) });
        return b.toMesh(device);
    };
    // hooves: two dark toes (on the lower leg's end)
    const hoof = new MeshBuilder();
    for (const side of [-1, 1]) hoof.addEllipsoid([side * 0.012 * G, 0.018, 0.012], [0.014 * G, 0.022, 0.026 * G], { color: [26, 22, 20], sides: 8, stacks: 6 });

    return {
        body: body.toMesh(device), neck: neck.toMesh(device), head: head.toMesh(device), headHard: hard.toMesh(device),
        upperFront: upper(frontUpper, 1.0), lowerFront: lower(frontLower),
        upperHind: upper(hindUpper, 1.35), lowerHind: lower(hindLower), hoof: hoof.toMesh(device),
        front: { ...frontPivot, upper: frontUpper, lower: frontLower },
        hind: { ...hindPivot, upper: hindUpper, lower: hindLower },
        neckAt: [0, s.bodyY + 0.08 * G, 0.5 * L],
        headAt: [0, 0.25 * n, 0.25 * n],
        neckRest: kind === 'chamois' ? -4 : 6
    };
}

// Horns. The ibex's: an arc sweeping up and back, thick at the base and
// tapering, with raised knobbly ridges across the front every few cm
function addHorns(b: MeshBuilder, kind: Spec['horns'], G: number, h: number) {
    for (const side of [-1, 1]) {
        if (kind === 'chamois') {
            const path: Vec3Tuple[] = [
                [side * 0.026, 0.07 * h, 0.02 * h], [side * 0.03, 0.13 * h, 0.03 * h], [side * 0.033, 0.19 * h, 0.022 * h],
                [side * 0.033, 0.215 * h, -0.005 * h], [side * 0.031, 0.205 * h, -0.035 * h], [side * 0.029, 0.18 * h, -0.045 * h]
            ];
            for (let i = 1; i < path.length; i++) b.addBeam(path[i - 1], path[i], 0.011 * (1 - i / path.length * 0.6), [20, 18, 16], 8);
            continue;
        }
        const male = kind === 'ibex';
        const length = male ? 0.78 : 0.24;
        const sweep = male ? 2.3 : 1.1;            // radians of arc
        const R = length / sweep;
        const start = male ? 0.2 : 0.35;           // tilted back from upright at the base
        const segments = male ? 18 : 8;
        const base: Vec3Tuple = [side * 0.032 * G, 0.075 * h, 0.0];
        const at = (t: number): Vec3Tuple => {
            const a = start + sweep * t;
            return [base[0] + side * (0.02 + 0.12 * t * t) * (male ? 1 : 0.4),
                base[1] + R * (Math.sin(a) - Math.sin(start)),
                base[2] - R * (Math.cos(start) - Math.cos(a))];
        };
        const thick = (t: number) => (male ? 0.043 : 0.016) * (1 - 0.72 * t);
        const colour = (t: number): RGB => mix([112, 98, 80], [70, 62, 52], t * t);
        let prev = at(0);
        for (let i = 1; i <= segments; i++) {
            const t = i / segments, p = at(t);
            b.addBeam(prev, p, thick(t - 0.5 / segments), colour(t), 10);
            b.addEllipsoid(p, [thick(t), thick(t), thick(t)], { color: colour(t), sides: 10, stacks: 6 });
            // the knobbly ridges on the front (the outside of the curve)
            if (male && t < 0.85) {
                // (the arc's centre is behind: the outside, its front, points
                // along (0, sin a, cos a))
                const a = start + sweep * t;
                const knob: Vec3Tuple = [p[0], p[1] + Math.sin(a) * thick(t) * 0.75, p[2] + Math.cos(a) * thick(t) * 0.75];
                b.addEllipsoid(knob, [thick(t) * 1.2, thick(t) * 0.45, thick(t) * 0.45], { color: mix(colour(t), [150, 136, 112], 0.5), sides: 8, stacks: 5 });
            }
            prev = p;
        }
    }
}

// A four-legged animal: its own copy of the joints, the shared shapes
export function createQuadruped(kind: Kind, macro: MacroMaps, parent: pc.Entity): Quadruped {
    if (!built.has(kind)) built.set(kind, buildQuadruped(kind));
    const m = built.get(kind)!;
    const { fur, horn } = animalMaterials(macro);
    const part = (name: string, mesh: pc.Mesh, mat: pc.Material, to: pc.Entity, shadows = true) => {
        const e = new pc.Entity(name);
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, mat)], castShadows: shadows, receiveShadows: true });
        to.addChild(e);
        return e;
    };
    const root = new pc.Entity(kind === 'chamois' ? 'Chamois' : 'Ibex');
    parent.addChild(root);
    const body = new pc.Entity('Animal body');
    root.addChild(body);
    body.setLocalPosition(0, SPECS[kind].bodyY, 0);
    part('Body', m.body, fur, body);
    const neck = new pc.Entity('Animal neck');
    neck.setLocalPosition(0, m.neckAt[1] - SPECS[kind].bodyY, m.neckAt[2]);
    body.addChild(neck);
    part('Neck', m.neck, fur, neck);
    const head = new pc.Entity('Animal head');
    head.setLocalPosition(m.headAt[0], m.headAt[1], m.headAt[2]);
    head.setLocalEulerAngles(28, 0, 0);
    neck.addChild(head);
    part('Head', m.head, fur, head);
    part('Horns', m.headHard, horn, head);

    const legs: Leg[] = [];
    for (const front of [true, false]) {
        for (const side of [-1, 1]) {
            const p = front ? m.front : m.hind;
            const upper = new pc.Entity('Animal leg');
            upper.setLocalPosition(side * p.x, p.y - SPECS[kind].bodyY, p.z);
            body.addChild(upper);
            part('Leg', front ? m.upperFront : m.upperHind, fur, upper);
            const lower = new pc.Entity('Animal shin');
            lower.setLocalPosition(0, -p.upper, 0);
            upper.addChild(lower);
            part('Shin', front ? m.lowerFront : m.lowerHind, fur, lower);
            const hoof = part('Hoof', m.hoof, horn, lower, false);
            hoof.setLocalPosition(0, -p.lower, 0);
            // (angles: + = the foot forwards)
            const rest = front ? 0 : -15, restLower = front ? 0 : 15;
            legs.push({ upper, lower, front, side, rest, restLower });
        }
    }
    return { root, body, neck, head, legs, bodyY: SPECS[kind].bodyY, neckRest: m.neckRest };
}

// ---------- THE MOUNTAIN HARE ----------

export interface Hare { root: pc.Entity; body: pc.Entity; ears: pc.Entity }

let hareMeshes: { body: pc.Mesh; ears: pc.Mesh; eyes: pc.Mesh } | null = null;

export function createHare(macro: MacroMaps, parent: pc.Entity): Hare {
    const device = app.graphicsDevice;
    if (!hareMeshes) {
        const white: RGB = [238, 238, 234], shade: RGB = [214, 214, 210];
        const b = new MeshBuilder();
        // crouched: the round back, the big haunches, the head held up
        b.addLoft([
            { z: -0.17, y: 0.14, w: 0.04, d: 0.04 },
            { z: -0.12, y: 0.16, w: 0.085, d: 0.1 },
            { z: 0.0, y: 0.17, w: 0.095, d: 0.11 },
            { z: 0.1, y: 0.16, w: 0.075, d: 0.085 },
            { z: 0.15, y: 0.18, w: 0.045, d: 0.06 }
        ], { axis: 'z', sides: 14, color: (along, angle) => mottle(Math.sin(angle) < -0.4 ? shade : white, along * 7 + angle) });
        for (const side of [-1, 1]) {
            b.addEllipsoid([side * 0.062, 0.13, -0.08], [0.05, 0.08, 0.1], { color: white, sides: 14, stacks: 10 });     // haunches
            b.addEllipsoid([side * 0.06, 0.018, -0.02], [0.028, 0.018, 0.1], { color: shade, sides: 10, stacks: 6 });    // long hind feet
            b.addBeam([side * 0.04, 0.12, 0.12], [side * 0.035, 0.015, 0.15], 0.014, white, 8);                         // front legs
        }
        b.addEllipsoid([0, 0.25, 0.17], [0.05, 0.055, 0.07], { color: white, sides: 14, stacks: 8 });                 // head
        b.addEllipsoid([0, 0.235, 0.23], [0.025, 0.028, 0.025], { color: white, sides: 10, stacks: 6 });              // muzzle
        b.addEllipsoid([0, 0.17, -0.18], [0.025, 0.025, 0.02], { color: white, sides: 8, stacks: 6 });                // tail
        const e = new MeshBuilder();
        for (const side of [-1, 1]) {
            e.transform = new pc.Mat4().setTRS(new pc.Vec3(side * 0.022, 0.28, 0.15), new pc.Quat().setFromEulerAngles(-28, side * 8, side * -10), pc.Vec3.ONE);
            e.addEllipsoid([0, 0.07, 0], [0.018, 0.075, 0.008], { color: [236, 232, 228], sides: 10, stacks: 8 });
            e.addEllipsoid([0, 0.135, 0], [0.012, 0.02, 0.0085], { color: [24, 22, 20], sides: 8, stacks: 5 });       // black tips
            e.transform = null;
        }
        const eyes = new MeshBuilder();
        for (const side of [-1, 1]) eyes.addEllipsoid([side * 0.038, 0.265, 0.2], [0.01, 0.012, 0.01], { color: [30, 20, 12], sides: 8, stacks: 5 });
        hareMeshes = { body: b.toMesh(device), ears: e.toMesh(device), eyes: eyes.toMesh(device) };
    }
    const { fur, horn } = animalMaterials(macro);
    const root = new pc.Entity('Mountain hare');
    parent.addChild(root);
    const body = new pc.Entity('Hare body');
    root.addChild(body);
    body.addComponent('render', { meshInstances: [new pc.MeshInstance(hareMeshes.body, fur), new pc.MeshInstance(hareMeshes.eyes, horn)], castShadows: true, receiveShadows: true });
    const ears = new pc.Entity('Hare ears');
    ears.setLocalPosition(0, 0.27, 0.15);
    body.addChild(ears);
    const earShape = new pc.Entity('Hare ear shapes');
    earShape.setLocalPosition(0, -0.27, -0.15);
    earShape.addComponent('render', { meshInstances: [new pc.MeshInstance(hareMeshes.ears, fur)], castShadows: true, receiveShadows: true });
    ears.addChild(earShape);
    return { root, body, ears };
}

// ---------- THE ALPINE CHOUGH ----------

export interface Chough { root: pc.Entity; wings: pc.Entity[]; legs: pc.Entity }

let choughMeshes: { body: pc.Mesh; bill: pc.Mesh; wing: pc.Mesh[]; legs: pc.Mesh } | null = null;

export function createChough(macro: MacroMaps, parent: pc.Entity): Chough {
    const device = app.graphicsDevice;
    if (!choughMeshes) {
        const black: RGB = [16, 16, 20], gloss: RGB = [26, 28, 40];
        const b = new MeshBuilder();
        b.addLoft([
            { z: -0.11, y: 0.0, w: 0.02, d: 0.016 },
            { z: -0.05, y: 0.0, w: 0.048, d: 0.045 },
            { z: 0.04, y: 0.005, w: 0.05, d: 0.048 },
            { z: 0.1, y: 0.015, w: 0.032, d: 0.034 }
        ], { axis: 'z', sides: 12, color: (_, angle) => (Math.sin(angle) > 0.3 ? gloss : black) });
        b.addEllipsoid([0, 0.03, 0.125], [0.028, 0.03, 0.036], { color: black, sides: 12, stacks: 8 });        // head
        // tail: long and square-ended
        b.addLoft([{ z: -0.09, y: 0.0, w: 0.026, d: 0.006 }, { z: -0.2, y: -0.005, w: 0.034, d: 0.004 }, { z: -0.21, y: -0.005, w: 0.03, d: 0.002 }], { axis: 'z', sides: 8, color: () => black });
        const bill = new MeshBuilder();
        bill.addLoft([{ z: 0.15, y: 0.026, w: 0.009, d: 0.009 }, { z: 0.175, y: 0.02, w: 0.006, d: 0.006 }, { z: 0.192, y: 0.01, w: 0.002, d: 0.002 }], { axis: 'z', sides: 8, color: () => [236, 196, 40] });
        for (const side of [-1, 1]) bill.addEllipsoid([side * 0.016, 0.038, 0.142], [0.004, 0.004, 0.004], { color: [10, 8, 6], sides: 6, stacks: 4 });
        // a wing for each side: broad, with the long primary feathers
        // spread like fingers at the tip
        const wing = [-1, 1].map(side => {
            const w = new MeshBuilder();
            w.addEllipsoid([side * 0.09, 0, -0.01], [0.1, 0.008, 0.07], { color: black, sides: 12, stacks: 6 });
            w.addEllipsoid([side * 0.21, 0, -0.015], [0.075, 0.006, 0.058], { color: black, sides: 12, stacks: 6 });
            for (let f = 0; f < 5; f++) {
                w.addEllipsoid([side * (0.3 + f * 0.004), 0, 0.02 - f * 0.024], [0.055, 0.004, 0.011], { color: [12, 12, 16], sides: 8, stacks: 4 });
            }
            return w.toMesh(device);
        });
        const legs = new MeshBuilder();
        for (const side of [-1, 1]) {
            legs.addBeam([side * 0.018, -0.03, 0.0], [side * 0.02, -0.075, 0.005], 0.0045, [200, 40, 34], 6);
            legs.addEllipsoid([side * 0.02, -0.077, 0.02], [0.006, 0.003, 0.02], { color: [190, 36, 30], sides: 6, stacks: 4 });
        }
        choughMeshes = { body: b.toMesh(device), bill: bill.toMesh(device), wing, legs: legs.toMesh(device) };
    }
    const { fur, horn } = animalMaterials(macro);
    const root = new pc.Entity('Alpine chough');
    parent.addChild(root);
    root.addComponent('render', { meshInstances: [new pc.MeshInstance(choughMeshes.body, horn), new pc.MeshInstance(choughMeshes.bill, horn)], castShadows: true, receiveShadows: true });
    const wings = [0, 1].map(i => {
        const e = new pc.Entity('Chough wing');
        e.setLocalPosition(i === 0 ? -0.035 : 0.035, 0.022, 0.02);
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(choughMeshes!.wing[i], fur)], castShadows: true, receiveShadows: true });
        root.addChild(e);
        return e;
    });
    const legs = new pc.Entity('Chough legs');
    legs.addComponent('render', { meshInstances: [new pc.MeshInstance(choughMeshes.legs, horn)], castShadows: false, receiveShadows: true });
    root.addChild(legs);
    return { root, wings, legs };
}
