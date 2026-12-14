import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';

// --------------------------------------------------
// THE HELICOPTER
// A light single-engine utility helicopter, the kind that flies
// skiers and rescues in the Alps: a rounded glass-fronted cabin for
// the pilot and five passengers, the engine under a cowling on the
// roof, a slim tail boom with a fin and a small tail rotor, and
// landing skids. White with a dark blue stripe.
//
// Sizes (metres) are those of the real machines: about 10.9 m long
// with a 10.7 m main rotor, 3.3 m to the top of the rotor head.
// Its own axes: +z = forwards (the nose), +y = up, origin = on the
// ground between the skids.
// --------------------------------------------------

const WHITE: RGB = [236, 238, 240];
const STRIPE: RGB = [22, 42, 92];
const GLASS: RGB = [34, 44, 56];
const DARK: RGB = [44, 46, 50];
const METAL: RGB = [150, 154, 160];

export const ROTOR_RADIUS = 5.35;
export const ROTOR_HEIGHT = 3.3;

export interface Helicopter {
    root: pc.Entity;
    body: pc.Entity;            // (tilted when it speeds up and slows down)
    rotor: pc.Entity;
    tailRotor: pc.Entity;
    disc: pc.Entity;            // the blur of the blades at full speed
    discMaterial: pc.StandardMaterial;
}

function cabin(b: MeshBuilder) {
    // The body, from the nose back to where the tail boom starts. The
    // front is glass (the big bubble windscreen and the doors' windows)
    const rings = [
        { z: 2.55, y: 1.2, w: 0.12, d: 0.16 },
        { z: 2.35, y: 1.28, w: 0.55, d: 0.6 },
        { z: 1.8, y: 1.42, w: 0.82, d: 0.86 },
        { z: 0.9, y: 1.5, w: 0.92, d: 0.92 },
        { z: -0.4, y: 1.55, w: 0.9, d: 0.88 },
        { z: -1.5, y: 1.72, w: 0.66, d: 0.66 },
        { z: -2.4, y: 1.95, w: 0.34, d: 0.34 }
    ];
    b.addLoft(rings, {
        axis: 'z', sides: 24, steps: 5,
        color: (along, angle) => {
            const up = Math.sin(angle), side = Math.abs(Math.cos(angle));
            // windscreen: the whole upper front
            if (along < 0.3 && up > -0.25) return GLASS;
            // side windows: the doors (upper half of the sides)
            if (along >= 0.3 && along < 0.62 && up > 0.05 && up < 0.8 && side > 0.45) return GLASS;
            // the stripe along the lower sides
            if (along >= 0.25 && up < -0.15 && up > -0.42) return STRIPE;
            return WHITE;
        }
    });
    // the roof: engine cowling and the exhaust
    b.addRoundedBox([0, 2.48, -0.9], [1.05, 0.55, 2.3], 0.35, WHITE);
    b.addRoundedBox([0, 2.5, -2.05], [0.5, 0.36, 0.5], 0.3, DARK);
    // the rotor mast
    b.addBeam([0, 2.6, -0.25], [0, ROTOR_HEIGHT - 0.1, -0.25], 0.09, METAL);
}

function tail(b: MeshBuilder) {
    b.addLoft([
        { z: -2.3, y: 1.95, w: 0.34, d: 0.34 },
        { z: -4.4, y: 2.05, w: 0.2, d: 0.2 },
        { z: -6.6, y: 2.15, w: 0.13, d: 0.14 }
    ], { axis: 'z', sides: 14, steps: 3, color: () => WHITE });
    // horizontal stabiliser with small fins at its tips
    b.addRoundedBox([0, 2.08, -5.4], [2.0, 0.07, 0.42], 0.4, WHITE);
    for (const side of [-1, 1]) b.addRoundedBox([side * 1.0, 2.2, -5.4], [0.05, 0.36, 0.4], 0.4, STRIPE);
    // the fin, swept back, and a small one underneath
    const fin = new pc.Mat4().setFromEulerAngles(-28, 0, 0);
    fin.setTranslate(0, 2.65, -6.55);
    b.transform = fin;
    b.addRoundedBox([0, 0, 0], [0.08, 1.2, 0.6], 0.4, STRIPE);
    b.transform = null;
    b.addRoundedBox([0, 1.82, -6.6], [0.06, 0.5, 0.4], 0.4, STRIPE);
}

function skids(b: MeshBuilder) {
    for (const side of [-1, 1]) {
        const x = side * 1.12;
        // the skid tube, curling up at the front
        b.addTube([[x, 0.06, -1.7], [x, 0.06, 1.2], [x, 0.12, 1.6], [x, 0.32, 1.85]], 0.05, 8, DARK);
        // the two cross tubes up to the belly
        b.addTube([[x, 0.06, 0.85], [x * 0.85, 0.55, 0.85], [x * 0.45, 0.82, 0.85]], 0.055, 8, DARK);
        b.addTube([[x, 0.06, -0.75], [x * 0.85, 0.55, -0.75], [x * 0.45, 0.9, -0.75]], 0.055, 8, DARK);
        // a step for getting in
        b.addRoundedBox([side * 0.98, 0.42, 0.4], [0.18, 0.04, 0.5], 0.3, DARK);
    }
}

function mainRotor(b: MeshBuilder) {
    b.addCylinder(0, -0.12, 0, 0.22, 0.24, 12, METAL);
    for (let k = 0; k < 3; k++) {
        const m = new pc.Mat4().setFromEulerAngles(0, k * 120, 0);
        b.transform = m;
        // each blade: long and thin, slightly narrower at the tip
        b.addLoft([
            { x: 0, y: 0, z: 0.25, w: 0.12, d: 0.04 },
            { x: 0, y: 0, z: 1.0, w: 0.17, d: 0.035 },
            { x: 0, y: -0.06, z: ROTOR_RADIUS - 0.3, w: 0.16, d: 0.025 },
            { x: 0, y: -0.08, z: ROTOR_RADIUS, w: 0.12, d: 0.02 }
        ], { axis: 'z', sides: 8, steps: 2, power: 0.4, color: along => along > 0.94 ? [210, 60, 40] : DARK });
        b.transform = null;
    }
}

function tailRotorShape(b: MeshBuilder) {
    // two blades turning in the plane of the fin (about the x axis)
    b.addCylinder(0, -0.05, 0, 0.07, 0.1, 8, METAL);
    for (const sign of [-1, 1]) {
        b.addLoft([
            { x: 0, y: 0, z: sign * 0.08, w: 0.025, d: 0.07 },
            { x: 0, y: 0, z: sign * 0.85, w: 0.02, d: 0.06 }
        ], { axis: 'z', sides: 6, steps: 1, power: 0.4, color: () => DARK });
    }
}

export function createHelicopter(macro: MacroMaps): Helicopter {
    const device = app.graphicsDevice;
    const paint = new pc.StandardMaterial();
    paint.diffuseVertexColor = true;
    paint.useMetalness = true;
    paint.metalness = 0.1;
    paint.gloss = 0.72;         // (glossy paint and glass catch the sky)
    applyMountainLight(paint, macro);
    paint.update();

    const make = (name: string, build: (b: MeshBuilder) => void, parent: pc.Entity) => {
        const b = new MeshBuilder();
        build(b);
        const entity = new pc.Entity(name);
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(device), paint)], castShadows: true, receiveShadows: true });
        parent.addChild(entity);
        return entity;
    };

    const root = new pc.Entity('Helicopter');
    const body = new pc.Entity('Helicopter body');
    root.addChild(body);
    make('Helicopter cabin', b => { cabin(b); tail(b); skids(b); }, body);
    const rotor = make('Main rotor', mainRotor, body);
    rotor.setLocalPosition(0, ROTOR_HEIGHT, -0.25);
    const tailRotor = make('Tail rotor', tailRotorShape, body);
    tailRotor.setLocalPosition(0.2, 2.45, -6.75);

    // The spinning blades blur into a faint disc
    const discMaterial = new pc.StandardMaterial();
    discMaterial.diffuse = new pc.Color(0.15, 0.16, 0.18);
    discMaterial.opacity = 0;
    discMaterial.blendType = pc.BLEND_NORMAL;
    discMaterial.depthWrite = false;
    discMaterial.cull = pc.CULLFACE_NONE;
    discMaterial.update();
    const discShape = new MeshBuilder();
    discShape.addSurface(1, 32, (r, c) => {
        const a = c / 32 * Math.PI * 2, radius = r === 0 ? 0.3 : ROTOR_RADIUS;
        return [Math.cos(a) * radius, -0.05, Math.sin(a) * radius];
    }, { wrap: true, facing: [0, 1, 0] });
    const disc = new pc.Entity('Rotor blur');
    disc.addComponent('render', { meshInstances: [new pc.MeshInstance(discShape.toMesh(device), discMaterial)], castShadows: false });
    disc.setLocalPosition(0, ROTOR_HEIGHT, -0.25);
    body.addChild(disc);

    app.root.addChild(root);
    return { root, body, rotor, tailRotor, disc, discMaterial };
}

// Turns the blades: `spin` 0 = stopped .. 1 = full speed (at full speed
// the blades turn faster than the screen can show, so they are drawn
// turning slower, with the blur disc over them)
export function spinRotors(heli: Helicopter, spin: number, dt: number, state: { angle: number; tail: number }) {
    state.angle = (state.angle + spin * 1300 * dt) % 360;
    state.tail = (state.tail + spin * 2900 * dt) % 360;
    heli.rotor.setLocalEulerAngles(0, state.angle, 0);
    heli.tailRotor.setLocalEulerAngles(state.tail, 0, 0);   // (about the x axis: in the plane of the fin)
    const blur = Math.max(0, (spin - 0.6) / 0.4) * 0.22;
    if (Math.abs(heli.discMaterial.opacity - blur) > 0.005) {
        heli.discMaterial.opacity = blur;
        heli.discMaterial.update();
    }
    heli.disc.enabled = blur > 0.005;
}

// The landing pad at the heliport: a concrete circle following the
// ground, a yellow ring and a big white H
export function createHelipad(macro: MacroMaps, x: number, z: number, heading: number, height: (x: number, z: number) => number) {
    const b = new MeshBuilder();
    const RADIUS = 8.5;
    const ringColor = (r: number): RGB => r >= 0.84 && r <= 0.9 ? [230, 190, 40] : [128, 128, 124];
    const h = heading * Math.PI / 180;
    const fx = Math.sin(h), fz = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
    b.addSurface(12, 40, (r, c) => {
        const radius = (r / 12) * RADIUS, a = c / 40 * Math.PI * 2;
        const px = x + Math.cos(a) * radius, pz = z + Math.sin(a) * radius;
        return [px, height(px, pz) + 0.06, pz];
    }, { wrap: true, facing: [0, 1, 0], color: r => ringColor(r / 12) });
    // the H: two uprights and a bar, painted on top
    const paint = (along0: number, along1: number, across0: number, across1: number) => {
        b.addSurface(4, 4, (r, c) => {
            const along = along0 + (along1 - along0) * r / 4, across = across0 + (across1 - across0) * c / 4;
            const px = x + fx * along + rx * across, pz = z + fz * along + rz * across;
            return [px, height(px, pz) + 0.08, pz];
        }, { facing: [0, 1, 0], color: () => [242, 242, 238] });
    };
    paint(-3, 3, -2.2, -1.4);
    paint(-3, 3, 1.4, 2.2);
    paint(-0.4, 0.4, -1.4, 1.4);
    const material = new pc.StandardMaterial();
    material.diffuseVertexColor = true;
    material.useMetalness = true;
    material.metalness = 0;
    material.gloss = 0.25;
    material.depthBias = -2;
    material.slopeDepthBias = -2;
    applyMountainLight(material, macro);
    material.update();
    const entity = new pc.Entity('Helipad');
    entity.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)], castShadows: false, receiveShadows: true });
    app.root.addChild(entity);
}
