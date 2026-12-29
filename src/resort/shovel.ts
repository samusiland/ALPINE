import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type Vec3Tuple } from '../meshBuilder';
import { holdWith, plantGear, skier } from '../skier';
import { player } from '../player';
import { vertexColorMaterial } from '../materials';

// --------------------------------------------------
// THE AVALANCHE SHOVEL
// A short aluminium shovel, as everybody carries in their backpack off
// the pistes. Both hands hold it (the right one the grip on top, the
// left one low on the shaft) and go where it goes (skier.ts holdWith).
// One scoop, `player.shovel` running from 0 to 1:
//   lift it - stab the blade in - lever the block loose - heave it up
//   - throw it to the left - and back
// --------------------------------------------------

const LENGTH = 0.98;                // metres from the blade's tip to the grip
const LOW_HAND = 0.47;              // ...and to the left hand
export const SCOOP = 1.55;          // seconds a scoop takes
export const THROW_AT = 0.76;       // when in the scoop the snow leaves the blade

// Where the blade's tip is (seen from the feet: +x left, y up, +z ahead),
// which way the shaft goes from there, which way the blade's hollow faces,
// and the body with it: leaning forward, turned to the left, knees bent
interface Key { t: number; tip: Vec3Tuple; shaft: Vec3Tuple; face: Vec3Tuple; spine: number; twist: number; knees: number }
const KEYS: Key[] = [
    { t: 0, tip: [0.02, 0.12, 0.92], shaft: [-0.1, 0.8, -0.6], face: [0, 1, 0], spine: 30, twist: 0, knees: 16 },
    { t: 0.14, tip: [0, 0.44, 0.98], shaft: [-0.12, 0.72, -0.68], face: [0, 1, 0], spine: 24, twist: -10, knees: 12 },
    { t: 0.28, tip: [0, -0.2, 1.0], shaft: [-0.08, 0.82, -0.56], face: [0, 1, 0], spine: 50, twist: -4, knees: 34 },
    { t: 0.34, tip: [0, -0.22, 1.01], shaft: [-0.08, 0.8, -0.6], face: [0, 1, 0], spine: 52, twist: -4, knees: 38 },
    { t: 0.46, tip: [0, -0.1, 1.02], shaft: [-0.1, 0.52, -0.85], face: [0, 1, 0], spine: 54, twist: 0, knees: 44 },
    { t: 0.62, tip: [0.28, 0.42, 0.98], shaft: [-0.34, 0.3, -0.89], face: [0, 1, 0], spine: 36, twist: 14, knees: 24 },
    { t: 0.76, tip: [0.92, 0.82, 0.62], shaft: [-0.82, 0.02, -0.57], face: [0.45, 0.9, 0], spine: 24, twist: 34, knees: 10 },
    { t: 0.85, tip: [1.04, 0.72, 0.42], shaft: [-0.9, 0.1, -0.42], face: [0.95, 0.1, 0], spine: 25, twist: 38, knees: 10 },
    { t: 1, tip: [0.02, 0.12, 0.92], shaft: [-0.1, 0.8, -0.6], face: [0, 1, 0], spine: 30, twist: 0, knees: 16 }
];

const now: Key = { t: 0, tip: [0, 0, 0], shaft: [0, 1, 0], face: [0, 1, 0], spine: 0, twist: 0, knees: 0 };
function keyAt(phase: number): Key {
    let i = 0;
    while (i < KEYS.length - 2 && phase > KEYS[i + 1].t) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const u = Math.max(0, Math.min(1, (phase - a.t) / (b.t - a.t))), k = u * u * (3 - 2 * u);
    const mix = (p: number, q: number) => p + (q - p) * k;
    for (const n of [0, 1, 2]) {
        now.tip[n] = mix(a.tip[n], b.tip[n]);
        now.shaft[n] = mix(a.shaft[n], b.shaft[n]);
        now.face[n] = mix(a.face[n], b.face[n]);
    }
    now.spine = mix(a.spine, b.spine);
    now.twist = mix(a.twist, b.twist);
    now.knees = mix(a.knees, b.knees);
    return now;
}

let shovel: pc.Entity | null = null;
let load: pc.Entity | null = null;      // the block of snow on the blade
let out = false;

function build() {
    const m = new MeshBuilder();
    const METAL: [number, number, number] = [214, 92, 24], SHAFT: [number, number, number] = [176, 180, 186], BLACK: [number, number, number] = [28, 28, 32];
    // the blade: a curved plate, its sides turned up, pointed at the tip
    const COLS = 8, ROWS = 8;
    for (const back of [false, true]) {
        m.addSurface(ROWS, COLS, (r, c) => {
            const v = r / ROWS, u = c / COLS * 2 - 1;
            const wide = 0.118 * (0.72 + 0.28 * Math.min(1, v * 3)) * (v > 0.85 ? 1 - (v - 0.85) * 1.6 : 1);
            const y = 0.29 * v + 0.028 * u * u * (1 - v);
            return [u * wide, y, 0.034 * u * u + 0.03 * v * v - (back ? 0.004 : 0)];
        }, { facing: [0, 0, back ? -1 : 1], color: () => METAL });
    }
    // the socket, the shaft and the D-shaped grip
    m.addBeam([0, 0.2, 0.012], [0, 0.4, 0.03], 0.019, METAL, 10);
    m.addBeam([0, 0.36, 0.03], [0, LENGTH - 0.09, 0.03], 0.0145, SHAFT, 10);
    for (const s of [-1, 1]) m.addBeam([0, LENGTH - 0.1, 0.03], [s * 0.052, LENGTH, 0.03], 0.012, BLACK, 8);
    m.addBeam([-0.06, LENGTH, 0.03], [0.06, LENGTH, 0.03], 0.015, BLACK, 10);
    const mesh = (b: MeshBuilder, name: string) => {
        const e = new pc.Entity(name);
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), vertexColorMaterial)], castShadows: true, receiveShadows: true });
        return e;
    };
    shovel = mesh(m, 'Avalanche shovel');
    const snow = new MeshBuilder();
    for (let i = 0; i < 11; i++) {
        const a = i * 2.4, r = 0.075 * Math.sqrt(i / 11), size = 0.05 + 0.03 * ((i * 7) % 5) / 5, shade = 232 + (i * 5) % 14;
        snow.addRoundedBox([Math.cos(a) * r, 0.14 + Math.sin(a) * r * 1.3, 0.05 + 0.03 * ((i * 3) % 4) / 4 + 0.02 * (1 - r / 0.075)],
            [size * 1.4, size * 1.2, size], 0.45, [shade - 5, shade, Math.min(255, shade + 6)]);
    }
    load = mesh(snow, 'Snow on the shovel');
    shovel.addChild(load);
    skier.addChild(shovel);
}

const up = new pc.Vec3(), face = new pc.Vec3(), side = new pc.Vec3(), frame = new pc.Mat4(), turn = new pc.Quat();

// Take the shovel out (skis and poles stood in the snow), or put it away
export function takeShovel(on: boolean) {
    if (on === out) return;
    out = on;
    if (!shovel) build();
    shovel!.enabled = on;
    plantGear(on);
    if (!on) {
        player.shovel = -1;
        holdWith(1, null);
        holdWith(-1, null);
        return;
    }
    const e = shovel!;
    holdWith(-1, (point, along, front) => {
        const m = e.getWorldTransform();
        m.transformPoint(point.set(0, LENGTH, 0.03), point);
        m.transformVector(along.set(-1, 0, 0), along);
        m.transformVector(front.set(0, -0.3, 1), front);
    }, [-1, -0.5, -0.5]);
    holdWith(1, (point, along, front) => {
        const m = e.getWorldTransform();
        m.transformPoint(point.set(0, LOW_HAND, 0.03), point);
        m.transformVector(along.set(0, 1, 0), along);
        m.transformVector(front.set(-0.6, 0, 1), front);
    }, [1, -0.6, -0.4]);
}

// Every frame while it's out: where in the scoop (0..1)
export function moveShovel(phase: number) {
    if (!shovel || !out) return;
    player.shovel = phase;
    const k = keyAt(phase);
    player.shovelBody.spine = k.spine; player.shovelBody.twist = k.twist; player.shovelBody.knees = k.knees;
    up.set(...k.shaft).normalize();
    face.set(...k.face);
    face.sub(side.copy(up).mulScalar(face.dot(up))).normalize();
    side.cross(up, face);
    frame.set([side.x, side.y, side.z, 0, up.x, up.y, up.z, 0, face.x, face.y, face.z, 0, 0, 0, 0, 1]);
    shovel.setLocalPosition(k.tip[0], k.tip[1], k.tip[2]);
    shovel.setLocalRotation(turn.setFromMat4(frame));
    load!.enabled = phase > 0.4 && phase < THROW_AT + 0.02;
}

// Where the blade is now (the snow flies from there)
export function bladeAt(point: pc.Vec3): pc.Vec3 {
    return shovel!.getWorldTransform().transformPoint(point.set(0, 0.14, 0.05), point);
}
