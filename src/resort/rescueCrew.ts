import * as pc from 'playcanvas';
import { app } from '../engine';
import { vertexColorMaterial } from '../materials';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { buildPosed, HIP, light, standing, type Dress, type Pose } from './figure.ts';
import { peopleMaterial } from './people.ts';

// --------------------------------------------------
// THE RESCUE CREW AND THEIR KIT
// Air Zermatt's rescuer, the hook and its cable, the rescue bag: for the
// rescue flights you fly (heliRescue.ts) and for the scene after you've
// dug somebody out of an avalanche (rescueScene.ts).
// --------------------------------------------------

export const HANG = 1.95;                       // metres from the hook down to the rescuer's boots
// the bag's corners, where its slings are sewn on (in its own frame)
export const BAG_CORNERS: Vec3Tuple[] = [[-0.27, 0.24, -0.8], [0.27, 0.24, -0.8], [-0.27, 0.24, 0.8], [0.27, 0.24, 0.8]];

const RED: RGB = [186, 24, 28], BLACK: RGB = [30, 31, 35], STEEL: RGB = [150, 154, 160], ORANGE: RGB = [232, 84, 20];

// Red overalls with black shoulders and a reflective band, a white helmet
// with the dark visor down, a medical pack, mountain boots
export const RESCUER: Dress = {
    jacket: RED, pants: RED, cut: 'crew', fit: 0.88, short: 0.7, hat: 'helmet', hatColor: [240, 241, 243], eyes: 'goggles', lens: [26, 30, 38],
    skin: [205, 152, 122], hair: [52, 36, 26], hairCut: 'short', gloves: BLACK, feet: 'shoes', bootColor: BLACK, poles: false, pack: [56, 60, 68]
};
// Somebody hurt, for the calls where you never see their clothes
const PATIENT: Dress = {
    jacket: [40, 88, 160], pants: [34, 38, 48], fit: 0.8, hat: 'helmet', hatColor: [44, 92, 178], eyes: 'bare',
    skin: [212, 164, 136], hair: [92, 62, 38], hairCut: 'short', gloves: BLACK, feet: 'boots', poles: false
};

// On the cable: the right hand up on it, the left on the strap at the
// chest, the legs hanging a little apart
export function hanging(into = standing()): Pose {
    into.hips[1] = HIP - 0.02; into.pelvis[0] = -4; into.chest[0] = 2; into.head[0] = 12;
    into.feet.forEach((f, i) => { const s = i ? -1 : 1; f.x = s * 0.15; f.y = 0.03 + 0.05 * i; f.z = i ? -0.05 : 0.06; f.pitch = 16; f.yaw = s * 9; });
    Object.assign(into.hands[0], { x: 0.05, y: 1.36, z: 0.25, out: 0.8, pole: null });
    Object.assign(into.hands[1], { x: -0.06, y: HANG - 0.14, z: 0.1, out: 0.9, pole: null });
    return into;
}

// On one knee, leaning over somebody lying in front (+z)
export function kneeling(into = standing()): Pose {
    into.hips = [0, 0.5, 0]; into.pelvis = [14, 0, 0]; into.chest = [34, 0, 0]; into.head = [26, 0, 0];
    Object.assign(into.feet[0], { x: 0.12, y: 0.08, z: -0.46, pitch: 74, yaw: 0, roll: 0 });
    Object.assign(into.feet[1], { x: -0.15, y: 0, z: 0.34, pitch: 0, yaw: -8, roll: 0 });
    Object.assign(into.hands[0], { x: 0.17, y: 0.42, z: 0.66, out: 0.5, pole: null });
    Object.assign(into.hands[1], { x: -0.17, y: 0.4, z: 0.64, out: 0.6, pole: null });
    into.hem = 0.06;
    return into;
}

// The rescuer as one still shape
export function buildRescuer(pose: 'hang' | 'kneel'): MeshBuilder {
    const m = buildPosed(RESCUER, pose === 'hang' ? hanging() : kneeling(), 0.5);
    m.plain = true;
    if (pose === 'kneel') return m;
    // the harness over the overalls: a belt, the chest straps, and the
    // strop from its ring up to the hook
    const black = light(BLACK), ring: Vec3Tuple = [0, 1.3, 0.2];
    m.shine = 70;
    for (const s of [1, -1]) {
        m.addTube([[s * 0.13, 1.0, 0.16], [s * 0.07, 1.16, 0.185], ring], 0.013, 6, black);
        m.addTube([ring, [s * 0.08, 1.4, 0.165], [s * 0.125, 1.46, 0.09]], 0.013, 6, black);
    }
    m.shine = 200;
    m.addEllipsoid(ring, [0.03, 0.03, 0.014], { sides: 12, stacks: 6, color: light(STEEL) });
    m.shine = 90;
    m.addBeam(ring, [0, HANG, 0], 0.014, light(ORANGE), 6);
    return m;
}

// The hook: a heavy hook under a round bumper weight
export function buildHook(): MeshBuilder {
    const m = new MeshBuilder();
    m.addEllipsoid([0, 0.14, 0], [0.09, 0.12, 0.09], { sides: 10, stacks: 6, color: [230, 190, 30] });
    m.addBeam([0, 0, 0], [0, -0.14, 0], 0.025, STEEL, 6);
    m.addBeam([0, -0.14, 0], [0.06, -0.2, 0], 0.02, STEEL, 6);
    m.addBeam([0.06, -0.2, 0], [0.05, -0.12, 0], 0.02, STEEL, 6);
    return m;
}

// The rescue bag on its stretcher (lying along z, the head end at +z):
// with somebody in it, strapped up, only their face showing; or empty,
// as the rescuer brings it down, flat and open
export function buildBag(who: Dress | null | undefined = PATIENT): MeshBuilder {
    const m = new MeshBuilder();
    const orange = light(ORANGE), deep = light([190, 60, 14]), black = light(BLACK), steel = light(STEEL);
    m.plain = true;
    // (the stretcher's frame under it, and its rails)
    m.shine = 150;
    m.addRoundedBox([0, 0.03, 0], [0.6, 0.05, 1.96], 0.4, light([70, 74, 80]));
    for (const s of [-1, 1]) m.addBeam([0.29 * s, 0.07, -0.95], [0.29 * s, 0.07, 0.95], 0.018, steel, 6);
    m.shine = 80;
    if (who) {
        // somebody on their back in it, their arms by their side
        const lying = standing();
        lying.chest[0] = 0; lying.head[0] = 8;
        lying.feet.forEach((f, i) => { f.x = i ? -0.09 : 0.09; f.pitch = 30; });
        lying.hands.forEach((h, i) => { h.x = i ? -0.17 : 0.17; h.y = 0.98; h.z = 0.12; });
        const turn = new pc.Mat4().setTRS(new pc.Vec3(0, 0.2, -0.86), new pc.Quat().setFromEulerAngles(-90, 180, 0), pc.Vec3.ONE);
        m.append(buildPosed({ ...who, feet: 'shoes', fit: 0.7, pack: undefined }, lying, 0.5), turn);
        // the bag round them, up to the chin, quilted
        const bag = new MeshBuilder();
        bag.plain = true;
        bag.shine = 80;
        bag.addLoft([
            { y: 0.17, z: -0.97, w: 0.14, d: 0.09 }, { y: 0.19, z: -0.9, w: 0.21, d: 0.14 }, { y: 0.19, z: -0.5, w: 0.245, d: 0.155 }, { y: 0.2, z: 0.0, w: 0.28, d: 0.175 },
            { y: 0.2, z: 0.4, w: 0.29, d: 0.185 }, { y: 0.2, z: 0.56, w: 0.26, d: 0.175 }, { y: 0.21, z: 0.64, w: 0.17, d: 0.14 }
        ], { axis: 'z', sides: 36, steps: 10, power: 0.85, color: (along, a) => Math.abs(Math.cos(a)) < 0.06 && Math.sin(a) > 0 ? black : along > 0.93 ? deep : orange });
        bag.warp((x, y, z) => {
            const puff = 1 + 0.03 * Math.abs(Math.sin((z + 0.97) * 17)) - 0.02;
            return [x * puff, 0.19 + (y - 0.19) * puff, z];
        });
        m.append(bag, new pc.Mat4());
        // (the hood behind the head)
        m.addLoft([{ y: 0.13, z: 0.6, w: 0.24, d: 0.08 }, { y: 0.12, z: 0.8, w: 0.2, d: 0.07 }, { y: 0.12, z: 0.95, w: 0.12, d: 0.05 }], { axis: 'z', sides: 20, steps: 4, color: () => deep });
        for (const [z, w] of [[-0.55, 0.25], [-0.05, 0.285], [0.4, 0.297]]) {
            const strap: Vec3Tuple[] = [];
            for (let k = 0; k <= 12; k++) { const a = Math.PI * k / 12; strap.push([Math.cos(a) * (w + 0.016), 0.17 + Math.sin(a) * (0.13 + w * 0.32), z]); }
            m.addTube(strap, 0.014, 6, black);
        }
    } else {
        // (open, the sides folded down, straps hanging loose)
        m.addRoundedBox([0, 0.08, 0], [0.56, 0.07, 1.86], 0.5, orange);
        for (const s of [-1, 1]) m.addRoundedBox([0.25 * s, 0.12, 0], [0.06, 0.06, 1.8], 0.5, deep);
        for (const u of [-0.55, -0.05, 0.42]) m.addRoundedBox([0.18, 0.12, u], [0.24, 0.02, 0.05], 0.4, black);
    }
    // (the sling loops at the corners)
    m.shine = 200;
    for (const c of BAG_CORNERS) m.addEllipsoid(c, [0.025, 0.025, 0.025], { sides: 6, stacks: 4, color: steel });
    return m;
}

// One of these shapes in the world (`clothes`: made of the same cloth as people)
export function crewEntity(name: string, b: MeshBuilder, clothes = false): pc.Entity {
    const e = new pc.Entity(name);
    e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), clothes ? peopleMaterial : vertexColorMaterial)], castShadows: true, receiveShadows: true });
    return e;
}

// A thin beam (its mesh runs from 0 down to -1 along y) from one point to another
export function beamBetween(e: pc.Entity, from: pc.Vec3, to: pc.Vec3) {
    const dir = new pc.Vec3(to.x - from.x, to.y - from.y, to.z - from.z);
    const length = dir.length();
    if (length < 0.02) { e.enabled = false; return; }
    dir.mulScalar(1 / length);
    const down = new pc.Vec3(0, -1, 0);
    const axis = new pc.Vec3().cross(down, dir);
    const q = new pc.Quat();
    if (axis.length() > 1e-6) q.setFromAxisAngle(axis.normalize(), Math.acos(Math.max(-1, Math.min(1, down.dot(dir)))) * 180 / Math.PI);
    else if (dir.y > 0) q.setFromAxisAngle(pc.Vec3.RIGHT, 180);
    e.setPosition(from);
    e.setRotation(q);
    e.setLocalScale(1, length, 1);
}
