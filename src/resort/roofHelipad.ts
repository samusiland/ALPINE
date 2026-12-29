import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { applyMountainLight } from './terrainMaterial.ts';
import { glowsAtNight } from './nightLights.ts';
import type { MacroMaps } from './macroMaps.ts';

// --------------------------------------------------
// THE HELIPAD ON THE PENTHOUSE'S ROOF
// A steel deck on legs over the back of the hotel's roof, as on real
// rooftop helipads: a grey, swept deck with a white border, a yellow
// circle and an H; a safety net round it instead of a railing (nothing
// may stick up near the rotor); green lights along its edge after dark;
// a windsock and a red fire cabinet. It stands there for as long as the
// penthouse is yours, seen from the street and from the air too. The
// stairs up to it are part of the home (homePlans.ts).
//
// Its own axes: the deck's middle at (0, 0, 0), its top at y = 0, the
// stairs come up on its +z edge.
// --------------------------------------------------

export const PAD_HALF = 6.5;                    // metres: half the deck's side
export const PAD_SOCK: [number, number] = [-6.05, 6.05];        // the windsock's pole
export const PAD_CABINET: [number, number] = [5.9, 6.1];        // the fire cabinet
const STAIRS: [number, number] = [2.95, 4.25];  // where the stairs come up (the net is open there)
const LEGS_DOWN = 4.1;                          // to the hotel's flat roof

const DECK: RGB = [104, 108, 110];
const STEEL: RGB = [122, 128, 134];
const DARK: RGB = [58, 62, 66];
const WHITE: RGB = [240, 240, 236];
const YELLOW: RGB = [236, 190, 32];
const RED: RGB = [186, 26, 24];
const ORANGE: RGB = [240, 96, 24];

function materials(macro: MacroMaps) {
    const make = (gloss: number, metalness: number) => {
        const m = new pc.StandardMaterial();
        m.diffuseVertexColor = true;
        m.useMetalness = true;
        m.metalness = metalness;
        m.gloss = gloss;
        applyMountainLight(m, macro);
        return m;
    };
    const steel = make(0.35, 0);
    steel.cull = pc.CULLFACE_NONE;              // (the windsock is open at both ends)
    steel.update();
    const paint = make(0.3, 0);
    paint.depthBias = -2;                       // (just over the deck: no flicker from far away)
    paint.slopeDepthBias = -2;
    paint.update();
    const glow = new pc.StandardMaterial();
    glow.diffuseVertexColor = true;
    glow.emissive = new pc.Color(0.03, 0.9, 0.22);
    glow.update();
    glowsAtNight(glow, 0.2, 1.15);
    return { steel, paint, glow };
}
let made: ReturnType<typeof materials> | null = null;

export function createRoofHelipad(macro: MacroMaps, x: number, y: number, z: number, heading: number): pc.Entity {
    made ??= materials(macro);
    const b = new MeshBuilder(), paintB = new MeshBuilder(), glowB = new MeshBuilder();
    const H = PAD_HALF;
    const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: RGB) =>
        b.addRoundedBox([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, z1 - z0], 0.02, color);

    // ---- the deck, in plates ----
    b.addSurface(10, 10, (r, c) => [-H + c * H / 5, 0, -H + r * H / 5], { facing: [0, 1, 0], color: (r, c) => { const s = 1 + ((r * 7 + c * 13) % 5 - 2) * 0.012; return DECK.map(v => v * s) as RGB; } });
    b.addSurface(1, 1, (r, c) => [-H + c * 2 * H, -0.2, -H + r * 2 * H], { facing: [0, -1, 0], color: () => DARK });
    for (const s of [-1, 1]) {
        box(-H - 0.06, -0.3, s * H - 0.06, H + 0.06, 0.03, s * H + 0.06, STEEL);
        box(s * H - 0.06, -0.3, -H - 0.06, s * H + 0.06, 0.03, H + 0.06, STEEL);
    }

    // ---- the beams under it, the legs and their braces ----
    for (const px of [-4.6, 0, 4.6]) box(px - 0.11, -0.52, -H, px + 0.11, -0.2, H, STEEL);
    const front = 4.6, back = -2.4;             // (the legs stand on the roof, the deck reaches out over the street side)
    for (const pz of [front, back]) box(-H, -0.8, pz - 0.12, H, -0.5, pz + 0.12, STEEL);
    for (const px of [-4.6, 0, 4.6]) {
        for (const pz of [front, back]) {
            b.addBeam([px, -LEGS_DOWN, pz], [px, -0.7, pz], 0.11, STEEL, 10);
            box(px - 0.25, -LEGS_DOWN, pz - 0.25, px + 0.25, -LEGS_DOWN + 0.05, pz + 0.25, DARK);
        }
        b.addBeam([px, -3.1, back], [px, -0.4, -H + 0.3], 0.08, STEEL, 8);
        b.addBeam([px, -3.6, back], [px, -0.8, front], 0.045, STEEL, 6);
        b.addBeam([px, -3.6, front], [px, -0.8, back], 0.045, STEEL, 6);
    }
    for (const pz of [front, back]) for (const px of [-4.6, 0]) b.addBeam([px, -3.6, pz], [px + 4.6, -0.8, pz], 0.045, STEEL, 6);

    // ---- the paint ----
    const flat = (x0: number, z0: number, x1: number, z1: number, color: RGB, up = 0.012) =>
        paintB.addSurface(1, 1, (r, c) => [c ? x1 : x0, up, r ? z1 : z0], { facing: [0, 1, 0], color: () => color });
    const e = H - 0.35;
    for (const s of [-1, 1]) { flat(-e, s * e - 0.15, e, s * e + 0.15, WHITE); flat(s * e - 0.15, -e + 0.15, s * e + 0.15, e - 0.15, WHITE); }
    paintB.addSurface(1, 64, (r, c) => { const a = c / 64 * Math.PI * 2, q = r ? 4.6 : 4.1; return [Math.cos(a) * q, 0.012, Math.sin(a) * q]; }, { wrap: true, facing: [0, 1, 0], color: () => YELLOW });
    for (const s of [-1, 1]) flat(s * 1.15 - 0.27, -2, s * 1.15 + 0.27, 2, WHITE);
    flat(-0.88, -0.27, 0.88, 0.27, WHITE);

    // ---- the safety net: arms out from the edge, a rail and the mesh ----
    const OUT = 1.15, UP = 0.12;
    for (let side = 0; side < 4; side++) {
        const at = (along: number, out: number, up: number): Vec3Tuple => side === 0 ? [along, up, H + out] : side === 1 ? [along, up, -H - out] : side === 2 ? [H + out, up, along] : [-H - out, up, along];
        const stretches: [number, number][] = side === 0 ? [[-H, STAIRS[0]], [STAIRS[1], H]] : [[-H, H]];
        for (const [from, to] of stretches) {
            const length = to - from, arms = Math.max(1, Math.round(length / 1.6));
            for (let i = 0; i <= arms; i++) { const s = from + length * i / arms; b.addBeam(at(s, 0, -0.16), at(s, OUT, UP), 0.022, STEEL, 6); }
            b.addBeam(at(from, OUT, UP), at(to, OUT, UP), 0.025, STEEL, 6);
            for (let k = 1; k < 5; k++) { const t = k / 5; b.addBeam(at(from, OUT * t, -0.16 + (UP + 0.16) * t - 0.03), at(to, OUT * t, -0.16 + (UP + 0.16) * t - 0.03), 0.007, DARK, 4); }
            const strings = Math.round(length / 0.23);
            for (let i = 1; i < strings; i++) { const s = from + length * i / strings; b.addBeam(at(s, 0, -0.18), at(s, OUT, UP - 0.02), 0.007, DARK, 4); }
        }
        // the lights along the edge (low domes)
        for (let i = 0; i < 4; i++) {
            const s = -H + 0.12 + (2 * H - 0.24) * (i + (side === 0 || side === 1 ? 0 : 0.5)) / (side === 0 || side === 1 ? 3 : 4);
            const p = at(s, -0.12, 0);
            box(p[0] - 0.07, 0, p[2] - 0.07, p[0] + 0.07, 0.05, p[2] + 0.07, DARK);
            glowB.addEllipsoid([p[0], 0.06, p[2]], [0.055, 0.06, 0.055], { sides: 10, stacks: 6, color: [16, 120, 48] });
        }
    }

    // ---- a low floodlight on each side (their light: homePlans.ts) ----
    for (const s of [-1, 1]) {
        box(s * 6.32 - 0.05, 0, -0.05, s * 6.32 + 0.05, 0.22, 0.05, DARK);
        box(s * 6.32 - 0.07, 0.2, -0.2, s * 6.32 + 0.07, 0.4, 0.2, DARK);
        box(s * 6.32 - s * 0.08 - 0.012, 0.23, -0.17, s * 6.32 - s * 0.08 + 0.012, 0.37, 0.17, WHITE);
    }

    // ---- the windsock, filled by a light wind ----
    const [sx, sz] = PAD_SOCK;
    b.addBeam([sx, 0, sz], [sx, 2.9, sz], 0.035, WHITE, 10);
    for (let k = 0; k < 5; k++) {
        const ring = (t: number) => ({ y: 2.78 - t * t * 0.55, out: 0.08 + t * 1.5, r: 0.17 - t * 0.08 });
        b.addSurface(1, 14, (r, c) => {
            const p = ring((k + r) / 5), a = c / 14 * Math.PI * 2;
            return [sx - p.out * 0.8 + Math.cos(a) * p.r * 0.6, p.y + Math.sin(a) * p.r, sz + p.out * 0.6 + Math.cos(a) * p.r * 0.8];
        }, { wrap: true, color: () => (k % 2 ? WHITE : ORANGE) });
    }

    // ---- the fire cabinet by the stairs ----
    const [cx, cz] = PAD_CABINET;
    box(cx - 0.3, 0.06, cz - 0.17, cx + 0.3, 0.95, cz + 0.17, RED);
    box(cx - 0.26, 0.12, cz - 0.185, cx + 0.26, 0.9, cz - 0.165, [204, 40, 36]);
    box(cx + 0.16, 0.48, cz - 0.21, cx + 0.2, 0.62, cz - 0.18, STEEL);
    box(cx - 0.12, 0.62, cz - 0.192, cx + 0.06, 0.8, cz - 0.183, WHITE);

    const entity = new pc.Entity('Roof helipad');
    const add = (m: MeshBuilder, material: pc.Material, shadows: boolean) => {
        const child = new pc.Entity();
        child.addComponent('render', { meshInstances: [new pc.MeshInstance(m.toMesh(app.graphicsDevice), material)], castShadows: shadows, receiveShadows: true });
        entity.addChild(child);
    };
    add(b, made.steel, true);
    add(paintB, made.paint, false);
    add(glowB, made.glow, false);
    entity.setPosition(x, y, z);
    entity.setEulerAngles(0, heading, 0);
    app.root.addChild(entity);
    return entity;
}
