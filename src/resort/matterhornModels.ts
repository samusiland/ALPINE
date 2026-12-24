import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';

// --------------------------------------------------
// THE MATTERHORN CLIMB'S MODELS (resort/matterhornClimb.ts plays it)
//   - the mountain guide: helmet with a headlamp, a red guide's jacket,
//     dark trousers, harness, mountaineering boots, a rucksack with the
//     rope coiled on top and an ice axe; legs and arms swing as he walks
//   - the rope between you and him (a sagging line, moved every frame)
//   - the Solvay hut: the little wooden emergency shelter at 4,003 m on
//     the ridge
//   - the fixed ropes on the steep upper ridge, on iron stanchions
//   - the iron summit cross (on the Italian summit, a little west of the
//     Swiss one)
// All in real sizes (metres); a person faces +z with the feet at 0.
// --------------------------------------------------

const JACKET: RGB = [168, 26, 24];
const JACKET_DARK: RGB = [110, 16, 16];
const TROUSERS: RGB = [44, 46, 52];
const BOOTS: RGB = [70, 56, 40];
const SOLE: RGB = [28, 26, 24];
const HELMET: RGB = [236, 236, 230];
const SKIN: RGB = [205, 160, 128];
const PACK: RGB = [36, 52, 78];
const ROPE: RGB = [214, 120, 26];
const HARNESS: RGB = [30, 30, 34];
const STEEL: RGB = [150, 152, 156];
const IRON: RGB = [52, 50, 48];
const WOOD: RGB = [96, 66, 40];
const WOOD_DARK: RGB = [82, 56, 34];
const ROOF: RGB = [118, 122, 126];

const HIP_Y = 0.92, SHOULDER_Y = 1.42, SHOULDER_X = 0.2, HIP_X = 0.095;
const STRIDE = 1.3;             // metres per full walking cycle (short, careful steps)

function material(macro: MacroMaps, gloss = 0.25): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuseVertexColor = true;
    m.useMetalness = true;
    m.metalness = 0;
    m.gloss = gloss;
    applyMountainLight(m, macro);
    m.update();
    return m;
}

function entityFrom(name: string, b: MeshBuilder, mat: pc.Material, parent: pc.Entity, shadows = true): pc.Entity {
    const e = new pc.Entity(name);
    e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), mat)], castShadows: shadows, receiveShadows: true });
    parent.addChild(e);
    return e;
}

// ---------- THE GUIDE ----------

export interface Guide {
    root: pc.Entity;
    legs: pc.Entity[];
    arms: pc.Entity[];
    torso: pc.Entity;
    lamp: pc.Entity;
    walked: number;             // metres walked (for the stride)
}

export function createGuide(macro: MacroMaps): Guide {
    const cloth = material(macro, 0.22);
    const root = new pc.Entity('Mountain guide');
    app.root.addChild(root);

    // body (leans a little with the slope: its own entity)
    const torso = new pc.Entity('Guide torso');
    torso.setLocalPosition(0, HIP_Y, 0);
    root.addChild(torso);
    const t = new MeshBuilder();
    t.addLoft([
        { y: -0.04, w: 0.165, d: 0.115 },
        { y: 0.16, w: 0.155, d: 0.11 },
        { y: 0.36, w: 0.185, d: 0.125 },
        { y: 0.5, w: 0.2, d: 0.12 },
        { y: SHOULDER_Y - HIP_Y + 0.04, w: 0.1, d: 0.08 }
    ], { color: (along) => (along < 0.12 ? JACKET_DARK : JACKET) });
    // harness: waist belt and leg loops
    t.addLoft([{ y: -0.02, w: 0.172, d: 0.122 }, { y: 0.05, w: 0.172, d: 0.122 }], { color: () => HARNESS });
    // collar
    t.addLoft([{ y: 0.52, w: 0.09, d: 0.085 }, { y: 0.62, w: 0.075, d: 0.075 }], { color: () => JACKET_DARK });
    // rucksack, the rope coiled on top, an ice axe down its side
    t.addRoundedBox([0, 0.3, -0.2], [0.3, 0.46, 0.18], 0.06, PACK);
    const coil: Vec3Tuple[] = [];
    for (let i = 0; i < 16; i++) {
        const a = i / 16 * Math.PI * 2;
        coil.push([Math.cos(a) * 0.15, 0.56 + Math.sin(a) * 0.035, -0.2 + Math.sin(a) * 0.09]);
    }
    t.addTube(coil, 0.035, 6, ROPE, true);
    t.addBeam([0.12, 0.05, -0.29], [0.1, 0.62, -0.3], 0.014, STEEL);
    t.addRoundedBox([0.1, 0.64, -0.3], [0.03, 0.03, 0.2], 0.01, STEEL);
    // head, helmet, headlamp
    const neck = SHOULDER_Y - HIP_Y;
    t.addEllipsoid([0, neck + 0.2, 0.01], [0.085, 0.105, 0.095], { color: SKIN });
    t.addEllipsoid([0, neck + 0.25, 0], [0.11, 0.085, 0.12], { color: HELMET, from: 0, to: 0.55 });
    t.addRoundedBox([0, neck + 0.26, 0.115], [0.05, 0.035, 0.03], 0.01, [30, 30, 30]);
    t.addLoft([{ y: neck + 0.23, w: 0.112, d: 0.122 }, { y: neck + 0.245, w: 0.112, d: 0.122 }], { color: () => [30, 30, 30] });
    entityFrom('Guide body', t, cloth, torso);

    // the headlamp's glow (lit at night by the climb)
    const lampMaterial = new pc.StandardMaterial();
    lampMaterial.diffuse = new pc.Color(0, 0, 0);
    lampMaterial.emissive = new pc.Color(1, 0.96, 0.85);
    lampMaterial.emissiveIntensity = 6;
    lampMaterial.useLighting = false;
    lampMaterial.update();
    const lamp = new pc.Entity('Guide headlamp');
    lamp.addComponent('render', { type: 'sphere', material: lampMaterial, castShadows: false });
    lamp.setLocalPosition(0, neck + 0.26, 0.135);
    lamp.setLocalScale(0.035, 0.03, 0.02);
    torso.addChild(lamp);

    // legs: from the hip joint down (they swing about it)
    const legs: pc.Entity[] = [];
    for (const side of [1, -1]) {
        const leg = new pc.Entity('Guide leg');
        leg.setLocalPosition(side * HIP_X, HIP_Y, 0);
        root.addChild(leg);
        const b = new MeshBuilder();
        b.addLoft([
            { y: 0.02, w: 0.088, d: 0.095 },
            { y: -0.22, w: 0.078, d: 0.085 },
            { y: -0.46, w: 0.062, d: 0.07 },
            { y: -0.7, w: 0.055, d: 0.06 },
            { y: -0.8, w: 0.058, d: 0.064 }
        ], { color: () => TROUSERS });
        // gaiter and stiff mountaineering boot
        b.addLoft([{ y: -0.76, w: 0.062, d: 0.07 }, { y: -0.86, w: 0.06, d: 0.07 }], { color: () => BOOTS });
        b.addRoundedBox([0, -0.87, 0.045], [0.11, 0.1, 0.29], 0.04, BOOTS);
        b.addRoundedBox([0, -0.915, 0.045], [0.115, 0.03, 0.3], 0.012, SOLE);
        entityFrom('Guide leg shape', b, cloth, leg);
        legs.push(leg);
    }

    // arms: from the shoulder down
    const arms: pc.Entity[] = [];
    for (const side of [1, -1]) {
        const arm = new pc.Entity('Guide arm');
        arm.setLocalPosition(side * SHOULDER_X, SHOULDER_Y - HIP_Y - 0.02, 0);
        torso.addChild(arm);
        const b = new MeshBuilder();
        b.addLoft([
            { y: 0.03, w: 0.062, d: 0.066 },
            { y: -0.26, w: 0.055, d: 0.058 },
            { y: -0.5, w: 0.045, d: 0.048 },
            { y: -0.54, w: 0.05, d: 0.052 }
        ], { color: (along) => (along > 0.85 ? JACKET_DARK : JACKET) });
        b.addEllipsoid([0, -0.6, 0.01], [0.045, 0.07, 0.04], { color: [24, 24, 26] });
        entityFrom('Guide arm shape', b, cloth, arm);
        arms.push(arm);
    }
    return { root, legs, arms, torso, lamp, walked: 0 };
}

// Stand the guide at a spot facing `heading` (degrees), having walked
// `step` metres since the last frame; `slope` (rise per metre) leans
// him forward going up
export function poseGuide(guide: Guide, x: number, y: number, z: number, heading: number, step: number, slope: number) {
    guide.root.setPosition(x, y, z);
    guide.root.setEulerAngles(0, heading, 0);
    guide.walked += step;
    const moving = Math.min(1, Math.abs(step) * 40);
    const phase = guide.walked / STRIDE * Math.PI * 2;
    const swing = Math.sin(phase) * 26 * moving;
    // (going up steep ground the knees lift more: the legs swing forwards)
    const lift = Math.max(0, Math.min(1, slope)) * 14 * moving;
    guide.legs[0].setLocalEulerAngles(-swing - lift, 0, 0);
    guide.legs[1].setLocalEulerAngles(swing - lift, 0, 0);
    guide.arms[0].setLocalEulerAngles(swing * 0.7 - 8, 0, 4);
    guide.arms[1].setLocalEulerAngles(-swing * 0.7 - 8, 0, -4);
    guide.torso.setLocalEulerAngles(Math.max(0, Math.min(1, slope)) * 22 + 4, 0, Math.sin(phase) * 2 * moving);
}

// ---------- THE ROPE BETWEEN YOU ----------

export interface Rope { pieces: pc.Entity[] }

export function createRope(macro: MacroMaps, pieces = 14): Rope {
    const ropeMaterial = new pc.StandardMaterial();
    ropeMaterial.diffuse = new pc.Color(0.85, 0.42, 0.08);
    ropeMaterial.gloss = 0.3;
    applyMountainLight(ropeMaterial, macro);
    ropeMaterial.update();
    const list: pc.Entity[] = [];
    for (let i = 0; i < pieces; i++) {
        const e = new pc.Entity('Climbing rope');
        e.addComponent('render', { type: 'cylinder', material: ropeMaterial, castShadows: false });
        app.root.addChild(e);
        list.push(e);
    }
    return { pieces: list };
}

const ropeA = new pc.Vec3(), ropeB = new pc.Vec3(), ropeMid = new pc.Vec3();

// The rope from a to b, sagging in the middle
export function hangRope(rope: Rope, a: pc.Vec3, b: pc.Vec3, sag: number) {
    const n = rope.pieces.length;
    const point = (t: number, out: pc.Vec3) => out.set(
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t),
        a.z + (b.z - a.z) * t);
    for (let i = 0; i < n; i++) {
        point(i / n, ropeA);
        point((i + 1) / n, ropeB);
        const piece = rope.pieces[i];
        ropeMid.add2(ropeA, ropeB).mulScalar(0.5);
        piece.setPosition(ropeMid);
        piece.lookAt(ropeB);
        piece.rotateLocal(90, 0, 0);
        piece.setLocalScale(0.011, ropeA.distance(ropeB), 0.011);
    }
}

export function showRope(rope: Rope, on: boolean) {
    for (const p of rope.pieces) p.enabled = on;
}

// ---------- ON THE MOUNTAIN ----------

// The Solvay hut: a small wooden box of a shelter on a stone footing,
// a tin roof, one door, one small window (sleeps a few in an emergency)
// (`footing`: metres its stone footing reaches down, to the lowest ground under it)
export function addSolvayHut(macro: MacroMaps, x: number, y: number, z: number, heading: number, footing = 1) {
    const b = new MeshBuilder();
    const W = 4.2, D = 3.4, H = 2.5;
    b.addRoundedBox([0, 0.2 - (footing + 0.4) / 2, 0], [W + 0.3, footing + 0.4, D + 0.3], 0.04, [58, 55, 52]);   // stone footing (down the slope)
    b.addRoundedBox([0, H / 2 + 0.2, 0], [W, H, D], 0.04, WOOD);
    // planks
    for (let i = -6; i <= 6; i++) b.addRoundedBox([i * W / 13, H / 2 + 0.2, D / 2 + 0.005], [0.02, H - 0.05, 0.02], 0.005, WOOD_DARK);
    // a door and a window on the front
    b.addRoundedBox([-0.9, 1.15, D / 2 + 0.03], [0.8, 1.8, 0.05], 0.02, WOOD_DARK);
    b.addRoundedBox([1.0, 1.65, D / 2 + 0.03], [0.6, 0.5, 0.05], 0.02, [30, 36, 44]);
    // a tin roof, two slopes
    const ridge = H + 0.2 + 0.9;
    for (const side of [-1, 1]) {
        const tilt = new pc.Mat4().setTRS(new pc.Vec3(side * W / 4, (H + 0.2 + ridge) / 2, 0), new pc.Quat().setFromEulerAngles(0, 0, side * -23), pc.Vec3.ONE);
        b.transform = tilt;
        b.addRoundedBox([0, 0, 0], [W / 2 + 0.55, 0.08, D + 0.5], 0.02, ROOF);
        b.transform = null;
    }
    // gable ends
    for (const end of [-1, 1]) {
        b.addRoundedBox([0, H + 0.55, end * (D / 2 - 0.05)], [W * 0.62, 0.7, 0.08], 0.02, WOOD);
    }
    const e = entityFrom('Solvay hut', b, material(macro, 0.2), app.root);
    e.setPosition(x, y, z);
    e.setEulerAngles(0, heading, 0);
}

// Fixed ropes: thick ropes along the ridge, hung between iron stanchions
// drilled into the rock (the steep part above the Shoulder)
export function addFixedRopes(macro: MacroMaps, line: Vec3Tuple[]) {
    if (line.length < 2) return;
    const b = new MeshBuilder();
    for (let i = 0; i < line.length; i++) {
        const [x, y, z] = line[i];
        b.addBeam([x, y - 0.25, z], [x, y + 1.0, z], 0.022, IRON);
        b.addEllipsoid([x, y + 1.0, z], [0.04, 0.04, 0.04], { color: IRON, sides: 8, stacks: 6 });
        if (i === 0) continue;
        const [px, py, pz] = line[i - 1];
        const path: Vec3Tuple[] = [];
        for (let k = 0; k <= 6; k++) {
            const t = k / 6;
            path.push([px + (x - px) * t, py + 0.98 + (y - py) * t - 0.35 * 4 * t * (1 - t), pz + (z - pz) * t]);
        }
        b.addTube(path, 0.016, 6, [196, 150, 60]);
    }
    entityFrom('Fixed ropes', b, material(macro, 0.3), app.root, false);
}

// The iron summit cross (about 3.5 m, of iron bars, with rays in the
// middle where the arms cross)
export function addSummitCross(macro: MacroMaps, x: number, y: number, z: number, heading: number) {
    const b = new MeshBuilder();
    b.addRoundedBox([0, 0.2, 0], [0.5, 0.5, 0.5], 0.08, [90, 86, 80]);       // its footing of stones
    b.addRoundedBox([0, 1.9, 0], [0.09, 3.4, 0.07], 0.015, IRON);
    b.addRoundedBox([0, 2.75, 0], [1.8, 0.09, 0.07], 0.015, IRON);
    for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2;
        b.addBeam([0, 2.75, 0.04], [Math.cos(a) * 0.32, 2.75 + Math.sin(a) * 0.32, 0.04], 0.012, IRON);
    }
    b.addEllipsoid([0, 2.75, 0.05], [0.11, 0.11, 0.04], { color: [70, 66, 60] });
    const e = entityFrom('Summit cross', b, material(macro, 0.45), app.root);
    e.setPosition(x, y, z);
    e.setEulerAngles(0, heading, 0);
}

// ---------- FALLING STONES (rockfall on the ridge) ----------
// Lumpy grey-brown gneiss stones, a few sizes; hidden until they fall
export function createFallingRocks(macro: MacroMaps, count = 6): pc.Entity[] {
    const mat = material(macro, 0.18);
    const rocks: pc.Entity[] = [];
    for (let i = 0; i < count; i++) {
        const b = new MeshBuilder();
        const size = 0.18 + 0.12 * (i % 3);
        // (a few squashed lumps together make one angular stone)
        for (let k = 0; k < 3; k++) {
            const a = (i * 3 + k) * 2.39;
            b.transform = new pc.Mat4().setTRS(
                new pc.Vec3(Math.cos(a) * size * 0.3, Math.sin(a * 1.7) * size * 0.2, Math.sin(a) * size * 0.3),
                new pc.Quat().setFromEulerAngles(a * 40, a * 70, a * 25), pc.Vec3.ONE);
            const tone = 0.85 + 0.15 * Math.sin(a * 3);
            b.addEllipsoid([0, 0, 0], [size * (0.9 + 0.3 * Math.sin(a)), size * 0.7, size * (0.8 + 0.2 * Math.cos(a))], {
                color: [Math.round(104 * tone), Math.round(92 * tone), Math.round(80 * tone)], sides: 5, stacks: 3
            });
        }
        b.transform = null;
        const root = new pc.Entity('Falling Stone');
        app.root.addChild(root);
        entityFrom('Stone', b, mat, root, false);
        root.enabled = false;
        rocks.push(root);
    }
    return rocks;
}

// ---------- HEADLAMPS ----------
// A real head torch: a bright spot where you look, a faint beam in the
// cold air (you see it from behind, as climbers do on the ridge at
// night), the lamp's own glow on the helmet and the light thrown back
// off the rock and snow it shines on

export interface Headlamp {
    root: pc.Entity;            // at the lamp, its -Z the way it shines
    spot: pc.Entity;
    beam: pc.Entity;
    glow: pc.Entity;
    bounce: pc.Entity;
    aim: pc.Vec3;               // where it shines (smoothed: a head turns, not snaps)
    started: boolean;
    power: number;
}

const BEAM_LENGTH = 11;
const LAMP = 1.0;                // the spot's brightness
const BOUNCE = 0.16;             // the light thrown back off the rock

let beamMaterial: pc.StandardMaterial | null = null;
let glowMaterial: pc.StandardMaterial | null = null;

export function createHeadlamp(name: string, power = 1): Headlamp {
    const root = new pc.Entity(name);
    // the spot shines down its -Y: turned to shine along the root's -Z
    const spot = new pc.Entity(`${name} light`);
    spot.addComponent('light', {
        type: 'spot', color: new pc.Color(1, 0.97, 0.92), intensity: LAMP * power, range: 34,
        innerConeAngle: 6, outerConeAngle: 30, falloffMode: pc.LIGHTFALLOFF_INVERSESQUARED, castShadows: false
    });
    spot.setLocalEulerAngles(90, 0, 0);
    root.addChild(spot);

    // the beam: a soft strip of light along the way it shines, brightest
    // down its middle and just in front of the lamp, fading out to the
    // sides and along it, turned about its length to face the camera
    // (so it looks like a glowing shaft of air from anywhere, no edges)
    if (!beamMaterial) {
        beamMaterial = new pc.StandardMaterial();
        beamMaterial.diffuse = new pc.Color(0, 0, 0);
        beamMaterial.specular = new pc.Color(0, 0, 0);
        beamMaterial.emissive = new pc.Color(1, 0.97, 0.9);
        beamMaterial.emissiveVertexColor = true;
        beamMaterial.useLighting = false;
        beamMaterial.useSkybox = false;
        beamMaterial.blendType = pc.BLEND_ADDITIVE;
        beamMaterial.depthWrite = false;
        beamMaterial.cull = pc.CULLFACE_NONE;
        beamMaterial.update();
    }
    const b = new MeshBuilder();
    const ROWS = 16, COLS = 12;
    b.addSurface(ROWS, COLS, (r, c) => {
        const d = (r / ROWS) * BEAM_LENGTH;
        return [(c / COLS * 2 - 1) * (0.05 + d * 0.33), 0, -d];
    }, {
        color: (r, c) => {
            const along = r / ROWS, across = c / COLS * 2 - 1;
            const v = Math.round(34 * Math.pow(1 - along, 1.7) * Math.min(1, along * 10) * Math.exp(-across * across * 4.5) * (1 - across * across));
            return [v, v, v];
        }
    });
    const beam = new pc.Entity(`${name} beam`);
    beam.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), beamMaterial)], castShadows: false, receiveShadows: false });
    root.addChild(beam);

    // the lamp itself, glowing (seen from in front: the guide turned to you)
    if (!glowMaterial) {
        glowMaterial = new pc.StandardMaterial();
        glowMaterial.diffuse = new pc.Color(0, 0, 0);
        glowMaterial.emissive = new pc.Color(1, 0.97, 0.88);
        glowMaterial.emissiveIntensity = 8;
        glowMaterial.useLighting = false;
        glowMaterial.update();
    }
    const glow = new pc.Entity(`${name} glow`);
    glow.addComponent('render', { type: 'sphere', material: glowMaterial, castShadows: false, receiveShadows: false });
    glow.setLocalScale(0.026, 0.022, 0.016);
    root.addChild(glow);

    // the light thrown back off the lit rock (soft, all round)
    const bounce = new pc.Entity(`${name} bounce`);
    bounce.addComponent('light', {
        type: 'omni', color: new pc.Color(0.95, 0.95, 1), intensity: BOUNCE * power, range: 7,
        falloffMode: pc.LIGHTFALLOFF_INVERSESQUARED, castShadows: false
    });
    app.root.addChild(bounce);

    root.enabled = false;
    bounce.enabled = false;
    app.root.addChild(root);
    return { root, spot, beam, glow, bounce, aim: new pc.Vec3(), started: false, power };
}

// The lamp at `from` (the forehead), shining at `at`; `on` 0..1 (how dark it is)
export function aimHeadlamp(lamp: Headlamp, from: pc.Vec3, at: pc.Vec3, on: number, dt: number, beam = true) {
    const lit = on > 0.3;
    lamp.root.enabled = lit;
    lamp.bounce.enabled = lit;
    if (!lit) { lamp.started = false; return; }
    if (!lamp.started) { lamp.aim.copy(at); lamp.started = true; }
    else lamp.aim.lerp(lamp.aim, at, Math.min(1, dt * 6));
    lamp.root.setPosition(from);
    if (lamp.aim.distance(from) > 0.1) lamp.root.lookAt(lamp.aim);
    const k = Math.min(1, on * 1.4);
    lamp.spot.light!.intensity = LAMP * lamp.power * k;
    lamp.beam.enabled = beam;
    if (beam) {
        // (turned about its length, its face to the camera)
        inverse.copy(lamp.root.getWorldTransform()).invert();
        inverse.transformPoint(cameraEntity.getPosition(), local);
        lamp.beam.setLocalEulerAngles(0, 0, Math.atan2(-local.x, local.y) * 180 / Math.PI);
    }
    // (the bounce: a little back from where it lands, towards the lamp)
    lamp.bounce.setPosition(lamp.aim.x + (from.x - lamp.aim.x) * 0.25, lamp.aim.y + 0.6, lamp.aim.z + (from.z - lamp.aim.z) * 0.25);
    lamp.bounce.light!.intensity = BOUNCE * lamp.power * k;
}

const inverse = new pc.Mat4();
const local = new pc.Vec3();

export function hideHeadlamp(lamp: Headlamp) {
    lamp.root.enabled = false;
    lamp.bounce.enabled = false;
    lamp.started = false;
}
