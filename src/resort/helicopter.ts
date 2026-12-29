import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { settings } from '../settings';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import { rotorWash } from '../effects/snowSpray';

// --------------------------------------------------
// THE HELICOPTER
// A light single-engine utility helicopter, the kind that flies skiers
// and rescues in the Alps:
//   - a rounded, glass-fronted cabin for the pilot and five passengers:
//     a big curved windscreen, windows in the doors, door seams, a
//     slightly flatter belly
//   - the engine and gearbox under a cowling on the roof (air intakes
//     with grilles, the exhaust pointing back and up)
//   - three wide blades on a star-shaped rotor head, with pitch links
//   - a slim tail boom with the tail rotor's drive shaft on top, a
//     horizontal stabiliser with end fins, a swept fin with the tail
//     rotor on its left, and a little tail skid
//   - tall landing skids, curled up at the front, with steps
//   - navigation lights (red on the left, green on the right, white at
//     the tail) and red anti-collision beacons on the roof and belly
//     that flash while the rotor turns
// The glass is its own, darker and glossier, material (it reflects the
// sky). White with a dark blue stripe.
//
// Sizes (metres) are those of the real machines: about 10.9 m long
// with a 10.7 m main rotor, 3.3 m to the top of the rotor head.
// Its own axes: +z = forwards (the nose), +y = up, origin = on the
// ground between the skids. Its left is +x.
// --------------------------------------------------

// The paint: yours to choose (settings.heli, the H page), set before
// the cabin is built (see paintFromSettings)
let WHITE: RGB = [236, 238, 240];
let BELLY: RGB = [204, 208, 212];
let STRIPE: RGB = [22, 42, 92];

function hexRgb(hex: string): RGB {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function paintFromSettings(paint = settings.heli) {
    WHITE = hexRgb(paint.body);
    // (the belly a shade darker than the body)
    BELLY = WHITE.map(c => Math.round(c * 0.86)) as RGB;
    STRIPE = hexRgb(paint.stripe);
}
const INSIDE: RGB = [26, 28, 32];       // (seen through the glass)
const FRAME: RGB = [38, 40, 44];
const DARK: RGB = [44, 46, 50];
const METAL: RGB = [150, 154, 160];
const BLADE: RGB = [52, 54, 58];
const TIP: RGB = [232, 196, 40];
const GRILLE: RGB = [30, 32, 34];

export const ROTOR_RADIUS = 5.35;
export const ROTOR_HEIGHT = 3.3;
const MAST_Z = -0.25;

export interface Helicopter {
    root: pc.Entity;
    body: pc.Entity;            // (tilted when it speeds up and slows down)
    shell: pc.Entity;           // the painted cabin, tail and skids (repaintHelicopter)
    rotor: pc.Entity;
    tailRotor: pc.Entity;
    disc: pc.Entity;            // the blur of the blades at full speed
    discMaterial: pc.StandardMaterial;
    beacon: pc.StandardMaterial;    // the flashing red lights
}

// ---------- THE CABIN'S SHAPE ----------
// Cross-sections from the nose back: z, the middle's height y, half
// width w, half height d. Between them the shape is smoothly blended.
const HULL = [
    { z: 2.78, y: 1.22, w: 0.1, d: 0.12 },
    { z: 2.62, y: 1.27, w: 0.46, d: 0.5 },
    { z: 2.25, y: 1.4, w: 0.76, d: 0.78 },
    { z: 1.6, y: 1.5, w: 0.88, d: 0.9 },
    { z: 0.6, y: 1.55, w: 0.92, d: 0.92 },
    { z: -0.5, y: 1.58, w: 0.9, d: 0.9 },
    { z: -1.35, y: 1.72, w: 0.72, d: 0.72 },
    { z: -2.05, y: 1.92, w: 0.44, d: 0.44 },
    { z: -2.45, y: 2.0, w: 0.3, d: 0.3 }
];
const ROUND = 0.78;             // a rounded square, not a tube

function ringAt(u: number) {
    const f = u * (HULL.length - 1);
    const i = Math.min(HULL.length - 2, Math.floor(f)), t = f - i;
    const p0 = HULL[Math.max(0, i - 1)], p1 = HULL[i], p2 = HULL[i + 1], p3 = HULL[Math.min(HULL.length - 1, i + 2)];
    const blend = (k: 'z' | 'y' | 'w' | 'd') => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t
        + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t * t * t);
    return { z: blend('z'), y: blend('y'), w: Math.max(0.001, blend('w')), d: Math.max(0.001, blend('d')) };
}

// A point on the cabin: u 0 (nose) .. 1 (back), angle round it (0 = left
// side, PI/2 = top), `grow` metres out from the skin
function hull(u: number, angle: number, grow = 0): Vec3Tuple {
    const r = ringAt(u);
    const c = Math.cos(angle), s = Math.sin(angle);
    // (the belly a little flatter than the roof)
    const flat = s < 0 ? 0.88 : 1;
    const x = Math.sign(c) * Math.pow(Math.abs(c), ROUND) * (r.w + grow);
    const y = Math.sign(s) * Math.pow(Math.abs(s), ROUND) * (r.d + grow) * flat;
    return [x, r.y + y, r.z];
}

// Where the glass is: the windscreen wraps the whole upper front and
// comes down low at the chin; the doors' windows behind it
function isGlass(u: number, angle: number): boolean {
    const up = Math.sin(angle), side = Math.abs(Math.cos(angle));
    if (u < 0.27) return up > -0.45 + u * 1.2;                                  // windscreen (chin windows low down)
    if (u >= 0.31 && u < 0.6) return up > 0.02 && up < 0.78 && side > 0.5 && Math.abs(u - 0.455) > 0.012;  // door windows (a post between)
    return false;
}

const U_STEPS = 48, SIDES = 40;

function cabin(b: MeshBuilder, glass: MeshBuilder) {
    // the skin: painted, and dark where the glass covers it
    b.addSurface(U_STEPS, SIDES, (r, c) => hull(r / U_STEPS, c / SIDES * Math.PI * 2), {
        wrap: true,
        color: (r, c) => {
            const u = r / U_STEPS, angle = c / SIDES * Math.PI * 2, up = Math.sin(angle);
            if (isGlass(u, angle)) return INSIDE;
            if (u > 0.28 && up < -0.12 && up > -0.36) return STRIPE;           // the stripe along the lower sides
            if (up < -0.75) return BELLY;
            return WHITE;
        }
    });
    // (closed at the nose and at the back)
    for (const u of [0, 1]) {
        const centre = ringAt(u);
        b.addSurface(1, SIDES, (r, c) => r ? hull(u, c / SIDES * Math.PI * 2) : [0, centre.y, centre.z], { wrap: true, color: () => WHITE });
    }
    // the glass, just over the skin: in little patches where it's glass
    glass.addSurface(U_STEPS, SIDES, (r, c) => hull(r / U_STEPS, c / SIDES * Math.PI * 2, 0.012), {
        wrap: true, skip: (r, c) => !isGlass((r + 0.5) / U_STEPS, (c + 0.5) / SIDES * Math.PI * 2)
    });

    // window frames and door seams: thin dark lines on the skin
    const line = (points: [number, number][], radius = 0.018, color = FRAME) =>
        b.addTube(points.map(([u, a]) => hull(u, a, 0.01)), radius, 5, color);
    const around = (u: number, from: number, to: number) => {
        const pts: [number, number][] = [];
        for (let k = 0; k <= 12; k++) pts.push([u, from + (to - from) * k / 12]);
        return pts;
    };
    const along = (a: number, from: number, to: number) => {
        const pts: [number, number][] = [];
        for (let k = 0; k <= 10; k++) pts.push([from + (to - from) * k / 10, a]);
        return pts;
    };
    for (const left of [true, false]) {
        const side = (a: number) => left ? a : Math.PI - a;
        // the windscreen's back edge (the front door post)
        line(around(0.29, side(Math.asin(-0.1)), side(Math.PI / 2 - 0.05)), 0.03);
        // the door windows' frames and the post between the doors
        line(around(0.31, side(Math.asin(0.02)), side(Math.asin(0.78))));
        line(around(0.6, side(Math.asin(0.02)), side(Math.asin(0.78))));
        line(along(side(Math.asin(0.02)), 0.31, 0.6));
        line(along(side(Math.asin(0.78)), 0.31, 0.6));
        line(around(0.455, side(Math.asin(-0.75)), side(Math.asin(0.78))), 0.022);
        // the back door's edge, and the doors' bottom seam
        line(around(0.64, side(Math.asin(-0.75)), side(Math.asin(0.8))), 0.012);
        line(along(side(Math.asin(-0.75)), 0.31, 0.64), 0.012);
        // door handles
        const h = hull(0.43, side(Math.asin(-0.05)), 0.03);
        b.addRoundedBox(h, [0.04, 0.03, 0.14], 0.4, METAL);
    }
    // the windscreen's middle post (down the front, over the top)
    line(along(Math.PI / 2, 0.02, 0.29), 0.02);

    // ---- the roof: engine cowling, intakes, exhaust ----
    b.addLoft([
        { z: 0.75, y: 2.28, w: 0.05, d: 0.05 },
        { z: 0.45, y: 2.4, w: 0.48, d: 0.24 },
        { z: -0.4, y: 2.48, w: 0.58, d: 0.32 },
        { z: -1.6, y: 2.45, w: 0.55, d: 0.3 },
        { z: -2.35, y: 2.28, w: 0.3, d: 0.18 }
    ], { axis: 'z', sides: 20, steps: 4, power: 0.7, color: () => WHITE });
    for (const side of [-1, 1]) {
        // air intakes on each side of the cowling, with a grille
        b.addRoundedBox([side * 0.56, 2.48, -0.55], [0.06, 0.34, 0.6], 0.3, GRILLE);
        for (let k = 0; k < 5; k++) b.addRoundedBox([side * 0.6, 2.36 + k * 0.06, -0.55], [0.02, 0.015, 0.56], 0.3, METAL);
    }
    // the exhaust: a short pipe pointing back, up and to the right
    b.addTube([[-0.12, 2.5, -1.95], [-0.2, 2.6, -2.3], [-0.28, 2.7, -2.5]], 0.1, 12, DARK);
    b.addTube([[-0.28, 2.7, -2.5], [-0.29, 2.72, -2.54]], 0.085, 12, [20, 20, 22]);
    // the mast fairing and the mast
    b.addCylinder(0, 2.6, MAST_Z, 0.32, 0.3, 16, WHITE);
    b.addBeam([0, 2.85, MAST_Z], [0, ROTOR_HEIGHT - 0.12, MAST_Z], 0.08, METAL, 10);
    // antennas: a whip on the roof, a blade under the belly
    b.addBeam([0.25, 2.55, 0.3], [0.32, 3.05, 0.1], 0.012, DARK, 4);
    b.addRoundedBox([0, 0.68, -0.5], [0.03, 0.22, 0.35], 0.4, DARK);
    // a landing light under the chin
    b.addCylinder(0, 0.78, 2.15, 0.11, 0.05, 12, [240, 238, 226]);
}

function tail(b: MeshBuilder) {
    // the boom
    b.addLoft([
        { z: -2.3, y: 2.0, w: 0.32, d: 0.32 },
        { z: -4.2, y: 2.08, w: 0.2, d: 0.21 },
        { z: -6.4, y: 2.16, w: 0.14, d: 0.15 },
        { z: -6.95, y: 2.2, w: 0.12, d: 0.14 }
    ], { axis: 'z', sides: 16, steps: 4, color: (along, angle) => Math.sin(angle) < -0.3 && Math.sin(angle) > -0.75 && along > 0.1 ? STRIPE : WHITE });
    // the tail rotor's drive shaft cover along the top
    b.addTube([[0, 2.32, -2.4], [0, 2.3, -4.4], [0, 2.33, -6.5]], 0.07, 8, WHITE);
    // horizontal stabiliser with end fins
    b.addRoundedBox([0, 2.1, -5.3], [2.1, 0.05, 0.36], 0.4, WHITE);
    for (const side of [-1, 1]) {
        const m = new pc.Mat4().setFromEulerAngles(-12, 0, 0);
        m.setTranslate(side * 1.05, 2.2, -5.32);
        b.transform = m;
        b.addRoundedBox([0, 0, 0], [0.04, 0.3, 0.28], 0.4, STRIPE);
        b.transform = null;
    }
    // the fin: swept back, tall above the boom and a small one below,
    // with the tail skid under it
    const fin = (y: number, height: number, sweep: number, chord: number) => {
        const m = new pc.Mat4().setFromEulerAngles(sweep, 0, 0);
        m.setTranslate(0, y, -6.6);
        b.transform = m;
        b.addRoundedBox([0, 0, 0], [0.07, height, chord], 0.4, STRIPE);
        b.transform = null;
    };
    fin(2.7, 1.0, -34, 0.5);
    fin(1.85, 0.42, 28, 0.34);
    b.addTube([[0, 1.58, -6.45], [0, 1.4, -6.75], [0, 1.42, -6.95]], 0.025, 6, DARK);
    // the tail rotor's gearbox (on the left of the fin)
    b.addRoundedBox([0.12, 2.35, -6.78], [0.16, 0.2, 0.26], 0.4, METAL);
    // lights: white at the tail, a red beacon on top of the fin
    b.addEllipsoid([0, 2.25, -7.02], [0.05, 0.05, 0.05], { sides: 8, stacks: 6, color: [255, 255, 250] });
}

function skids(b: MeshBuilder) {
    for (const side of [-1, 1]) {
        const x = side * 1.15;
        // the skid tube, curling up at the front, with wear shoes
        b.addTube([[x, 0.06, -1.75], [x, 0.06, 1.25], [x, 0.13, 1.65], [x, 0.36, 1.9], [x, 0.48, 1.88]], 0.05, 10, DARK);
        b.addRoundedBox([x, 0.02, 0.6], [0.06, 0.03, 0.5], 0.4, METAL);
        b.addRoundedBox([x, 0.02, -1.2], [0.06, 0.03, 0.5], 0.4, METAL);
        // the two arched cross tubes up to the belly
        for (const z of [0.9, -0.8]) {
            b.addTube([[x, 0.06, z], [x * 0.96, 0.4, z], [x * 0.82, 0.68, z], [x * 0.55, 0.84, z]], 0.055, 10, DARK);
        }
        // a step for getting in
        b.addRoundedBox([side * 0.98, 0.45, 0.35], [0.22, 0.035, 0.55], 0.3, DARK);
    }
}

function mainRotor(b: MeshBuilder) {
    // the rotor head: a star with an arm to each blade, the pitch links,
    // the swashplate below
    b.addCylinder(0, -0.32, 0, 0.2, 0.08, 16, METAL);
    b.addCylinder(0, -0.14, 0, 0.16, 0.26, 12, DARK);
    for (let k = 0; k < 3; k++) {
        b.transform = new pc.Mat4().setFromEulerAngles(0, k * 120, 0);
        b.addRoundedBox([0, -0.02, 0.32], [0.18, 0.07, 0.5], 0.4, METAL);              // star arm
        b.addBeam([0.12, -0.3, 0.2], [0.12, -0.04, 0.38], 0.018, METAL, 5);           // pitch link
        b.addRoundedBox([0, 0, 0.62], [0.22, 0.1, 0.24], 0.4, DARK);                 // blade sleeve
        // the blade: wide (0.35 m), thin, drooping a little, a yellow tip
        b.addLoft([
            { x: 0, y: 0, z: 0.7, w: 0.15, d: 0.045 },
            { x: 0, y: -0.01, z: 1.2, w: 0.18, d: 0.03 },
            { x: 0, y: -0.05, z: ROTOR_RADIUS - 0.35, w: 0.18, d: 0.022 },
            { x: 0, y: -0.07, z: ROTOR_RADIUS, w: 0.16, d: 0.016 }
        ], { axis: 'z', sides: 10, steps: 3, power: 0.35, color: along => along > 0.93 ? TIP : BLADE });
        b.transform = null;
    }
    // the cap on top
    b.addEllipsoid([0, 0.06, 0], [0.13, 0.08, 0.13], { color: METAL });
}

function tailRotorShape(b: MeshBuilder) {
    // two blades turning in the plane of the fin (about the x axis)
    b.addCylinder(0, -0.05, 0, 0.08, 0.12, 10, METAL);
    for (const sign of [-1, 1]) {
        b.addLoft([
            { x: 0, y: 0, z: sign * 0.1, w: 0.025, d: 0.09 },
            { x: 0, y: 0, z: sign * 0.78, w: 0.018, d: 0.08 },
            { x: 0, y: 0, z: sign * 0.86, w: 0.016, d: 0.07 }
        ], { axis: 'z', sides: 6, steps: 1, power: 0.4, color: (along) => along > 0.85 ? [200, 40, 30] : DARK });
    }
}

// The blur of the turning blades: faint, darker towards the tips (where
// the blades move fastest and sweep the most air), with a few faint
// streaks, and the tips' yellow ring
function discTexture(): pc.Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const c = size / 2;
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = x - c, dy = y - c;
            const r = Math.hypot(dx, dy) / c;
            const a = Math.atan2(dy, dx);
            let alpha = 0, col = [40, 42, 46];
            if (r > 0.12 && r < 1) {
                alpha = 0.15 + 0.55 * r * r;
                alpha *= 0.75 + 0.25 * Math.cos(a * 3);                 // (three faint streaks)
                if (r > 0.94) { col = [200, 170, 50]; alpha *= 0.8; }   // the tips
                alpha *= Math.min(1, (1 - r) * 30);                     // (soft outer edge)
            }
            const k = (y * size + x) * 4;
            image.data[k] = col[0]; image.data[k + 1] = col[1]; image.data[k + 2] = col[2];
            image.data[k + 3] = Math.round(alpha * 255);
        }
    }
    ctx.putImageData(image, 0, 0);
    const texture = new pc.Texture(app.graphicsDevice, { width: size, height: size, format: pc.PIXELFORMAT_RGBA8, mipmaps: true });
    texture.setSource(canvas);
    return texture;
}

// (`colors`: somebody else's machine, not in your paint)
export function createHelicopter(macro: MacroMaps, colors?: { body: string; stripe: string }): Helicopter {
    const device = app.graphicsDevice;
    const paint = new pc.StandardMaterial();
    paint.diffuseVertexColor = true;
    paint.useMetalness = true;
    paint.metalness = 0.12;
    paint.gloss = 0.78;         // (glossy paint catches the sky)
    applyMountainLight(paint, macro);
    paint.update();

    // the glass: dark, very glossy (reflecting the sky), a little see-through
    // (the dark cabin behind it)
    const glassMaterial = new pc.StandardMaterial();
    glassMaterial.diffuse = new pc.Color(0.05, 0.07, 0.09);
    glassMaterial.useMetalness = true;
    glassMaterial.metalness = 0.55;
    glassMaterial.gloss = 0.95;
    glassMaterial.opacity = 0.82;
    glassMaterial.blendType = pc.BLEND_NORMAL;
    glassMaterial.depthWrite = false;
    applyMountainLight(glassMaterial, macro);
    glassMaterial.update();

    const make = (name: string, b: MeshBuilder, material: pc.Material, parent: pc.Entity, shadows = true) => {
        const entity = new pc.Entity(name);
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(device), material)], castShadows: shadows, receiveShadows: true });
        parent.addChild(entity);
        return entity;
    };

    const root = new pc.Entity('Helicopter');
    const body = new pc.Entity('Helicopter body');
    root.addChild(body);
    paintFromSettings(colors);
    const shellShape = new MeshBuilder(), glassShape = new MeshBuilder();
    cabin(shellShape, glassShape);
    tail(shellShape);
    skids(shellShape);
    const shell = make('Helicopter cabin', shellShape, paint, body);
    make('Helicopter glass', glassShape, glassMaterial, body, false);

    const rotorShape = new MeshBuilder();
    mainRotor(rotorShape);
    const rotor = make('Main rotor', rotorShape, paint, body);
    rotor.setLocalPosition(0, ROTOR_HEIGHT, MAST_Z);
    const tailShape = new MeshBuilder();
    tailRotorShape(tailShape);
    const tailRotor = make('Tail rotor', tailShape, paint, body);
    tailRotor.setLocalPosition(0.26, 2.35, -6.82);

    // the lights: steady navigation lights and the flashing red beacons
    const lamp = (color: pc.Color) => {
        const m = new pc.StandardMaterial();
        m.diffuse = new pc.Color(0, 0, 0);
        m.emissive = color;
        m.emissiveIntensity = 2.5;
        m.update();
        return m;
    };
    const lights = (material: pc.Material, spots: Vec3Tuple[], radius: number) => {
        const b = new MeshBuilder();
        for (const spot of spots) b.addEllipsoid(spot, [radius, radius, radius], { sides: 10, stacks: 6 });
        make('Helicopter lights', b, material, body, false);
    };
    lights(lamp(new pc.Color(1, 0.08, 0.05)), [[1.07, 2.13, -5.32]], 0.045);          // left: red
    lights(lamp(new pc.Color(0.1, 1, 0.3)), [[-1.07, 2.13, -5.32]], 0.045);           // right: green
    const beacon = lamp(new pc.Color(1, 0.05, 0.03));
    lights(beacon, [[0, 3.22, -6.95], [0, 0.66, -0.15]], 0.06);

    // The spinning blades blur into a faint disc
    const discMaterial = new pc.StandardMaterial();
    discMaterial.diffuse = new pc.Color(1, 1, 1);
    discMaterial.diffuseMap = discMaterial.opacityMap = discTexture();
    discMaterial.opacityMapChannel = 'a';
    discMaterial.opacity = 0;
    discMaterial.blendType = pc.BLEND_NORMAL;
    discMaterial.depthWrite = false;
    discMaterial.cull = pc.CULLFACE_NONE;
    discMaterial.update();
    const discShape = new MeshBuilder();
    discShape.addSurface(1, 1, (r, c) => [(c ? 1 : -1) * ROTOR_RADIUS, -0.06, (r ? 1 : -1) * ROTOR_RADIUS],
        { facing: [0, 1, 0], uv: (r, c) => [c, r] });
    const disc = new pc.Entity('Rotor blur');
    disc.addComponent('render', { meshInstances: [new pc.MeshInstance(discShape.toMesh(device), discMaterial)], castShadows: false });
    disc.setLocalPosition(0, ROTOR_HEIGHT, MAST_Z);
    body.addChild(disc);


    app.root.addChild(root);
    return { root, body, shell, rotor, tailRotor, disc, discMaterial, beacon };
}

// Turns the blades: `spin` 0 = stopped .. 1 = full speed (at full speed
// the blades turn faster than the screen can show, so they are drawn
// turning slower, with the blur disc over them). The beacons flash while
// it runs; near the ground (`groundBelow` metres) the rotor blows up snow.
// New paint (settings.heli changed): the cabin built again in its colours
export function repaintHelicopter(heli: Helicopter) {
    paintFromSettings();
    const shellShape = new MeshBuilder();
    cabin(shellShape, new MeshBuilder());
    tail(shellShape);
    skids(shellShape);
    const instance = heli.shell.render!.meshInstances[0];
    const old = instance.mesh;
    instance.mesh = shellShape.toMesh(app.graphicsDevice);
    old?.destroy();
}

export function spinRotors(heli: Helicopter, spin: number, dt: number, state: { angle: number; tail: number; time?: number }, groundBelow = Infinity) {
    state.angle = (state.angle + spin * 1300 * dt) % 360;
    state.tail = (state.tail + spin * 2900 * dt) % 360;
    heli.rotor.setLocalEulerAngles(0, state.angle, 0);
    heli.tailRotor.setLocalEulerAngles(state.tail, 0, 0);   // (about the x axis: in the plane of the fin)
    const blur = Math.max(0, (spin - 0.55) / 0.45) * 0.3;
    if (Math.abs(heli.discMaterial.opacity - blur) > 0.005) {
        heli.discMaterial.opacity = blur;
        heli.discMaterial.update();
    }
    heli.disc.enabled = blur > 0.005;
    // (the blur turns slowly, so its streaks shimmer)
    heli.disc.setLocalEulerAngles(0, -state.angle * 0.013, 0);
    // the beacons: a short red flash about once a second
    state.time = (state.time ?? 0) + dt;
    const on = spin > 0.05 && (state.time % 1.1) < 0.12;
    const want = on ? 4 : 0.15;
    if (heli.beacon.emissiveIntensity !== want) {
        heli.beacon.emissiveIntensity = want;
        heli.beacon.update();
    }
    // the rotor wash: snow blown out sideways under it, the closer to the
    // ground and the faster the rotor, the more (effects/snowSpray.ts)
    const strength = spin > 0.6 ? Math.max(0, 1 - groundBelow / 25) * (spin - 0.6) / 0.4 : 0;
    const at = heli.root.getPosition();
    rotorWash(dt, at.x, at.z, strength);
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
    return entity;
}
