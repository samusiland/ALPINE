import * as pc from 'playcanvas';
import { app } from './engine';
import { player } from './player';
import { MeshBuilder, type LoftRing } from './meshBuilder';
import { clothFolds, buildFist, buildPoleStrap } from './skierDetail';
import { jacketMaterial, gloveMaterial, poleMaterial, detailMaterial } from './materials';

// --------------------------------------------------
// YOUR ARMS IN THE HELMET CAM (camera.ts)
// What a real helmet camera shows of you: the gloves on the poles and
// the ends of your sleeves, down in the corners of the picture. They
// move as you ski: together in front in a tuck, out for balance in the
// air, the inside hand forward to plant the pole as a turn starts, one
// low and one high as you lean over, and never quite still at speed.
// Under the wing they're up on the brake toggles, and pull down with
// your turns. (Your real arms are hidden then: seen from your own eyes
// a crouched skier's arms are mostly out of the picture.)
// --------------------------------------------------

interface ViewArm {
    side: number;                   // +1 left, -1 right
    root: pc.Entity;                // at the middle of the fist, +z along the forearm
    fist: pc.Entity;                // the fist (its grip along y)
    pole: pc.Entity;
    toggle: pc.Entity;
    upper: pc.Entity;               // from the elbow back to the shoulder
    at: pc.Vec3;                    // where it is now, seen from the eyes (right, up, ahead)
    aim: pc.Vec3;                   // ...and the pole's tilt: back, out; the forearm's lift (degrees)
}

let holder: pc.Entity | null = null;
const arms: ViewArm[] = [];

function part(parent: pc.Entity, material: pc.StandardMaterial, build: (b: MeshBuilder) => void): pc.Entity {
    const b = new MeshBuilder();
    build(b);
    const e = new pc.Entity('Helmet view arm');
    e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)], castShadows: false });
    parent.addChild(e);
    return e;
}

const loft = (list: [y: number, r: number][]): LoftRing[] => list.map(([y, r]) => ({ y, w: r, d: r * 0.97 }));

function build() {
    holder = new pc.Entity('Helmet view');
    app.root.addChild(holder);
    for (const side of [1, -1]) {
        const root = new pc.Entity('Helmet view hand');
        holder.addChild(root);
        // the forearm: back from the fist (built along y, laid along -z)
        const forearm = new pc.Entity('Helmet view forearm');
        forearm.setLocalEulerAngles(-90, 0, 0);
        root.addChild(forearm);
        part(forearm, gloveMaterial, b => {
            b.addLoft(loft([[0.02, 0.04], [0.05, 0.046], [0.08, 0.056], [0.12, 0.062], [0.14, 0.063]]), { sides: 24, steps: 6 });
            b.warp(clothFolds([{ from: 0.06, to: 0.13, period: 0.02, depth: 0.0025, seed: 3.3 + side }], null));
        });
        part(forearm, jacketMaterial, b => {
            b.addLoft(loft([[0.105, 0.052], [0.11, 0.066], [0.14, 0.069], [0.24, 0.07], [0.31, 0.07]]), { sides: 32, steps: 14 });
            b.addEllipsoid([0, ELBOW, 0], [0.071, 0.071, 0.071], { sides: 32, stacks: 14 });
            b.warp(clothFolds([
                { from: 0.13, to: 0.22, period: 0.03, depth: 0.005, seed: 5.1 + side },
                { from: 0.22, to: 0.36, period: 0.05, depth: 0.006, seed: 8.7 + side }
            ], { depth: 0.002, count: 5, seed: 2.2 }, 0, 0.02));
        });
        const fist = new pc.Entity('Helmet view fist');
        root.addChild(fist);
        part(fist, gloveMaterial, b => buildFist(b, side));
        const pole = new pc.Entity('Helmet view pole');
        fist.addChild(pole);
        part(pole, detailMaterial, b => {
            b.addLoft([[0.065, 0.016], [0.03, 0.0195], [-0.06, 0.017], [-0.11, 0.0145]].map(([y, r]) => ({ y, w: r, d: r })), { sides: 14 });
            b.addEllipsoid([0, 0.07, 0], [0.02, 0.008, 0.02], { sides: 12, stacks: 6 });
            buildPoleStrap(b, side);
            b.addEllipsoid([0, -1.12, 0], [0.042, 0.007, 0.042], { sides: 14, stacks: 6 });
        });
        part(pole, poleMaterial, b => b.addLoft([[-0.1, 0.0095], [-1.2, 0.0055]].map(([y, r]) => ({ y, w: r, d: r })), { sides: 10, steps: 1 }));
        // the brake toggle: a loop round the hand, its line going up
        const toggle = new pc.Entity('Helmet view toggle');
        fist.addChild(toggle);
        part(toggle, detailMaterial, b => {
            b.addBeam([0, -0.06, 0], [0, 0.06, 0], 0.011, undefined, 10);
            b.addTube([[0, 0.06, 0], [side * 0.05, 0.1, 0], [0, 0.17, 0], [0, 0.06, 0]], 0.004, 6);
            b.addTube([[0, 0.17, 0], [0, 3.4, -0.5]], 0.0022, 5);
        });
        // (built 1 m long along y, then stretched to the arm's length)
        const upper = new pc.Entity('Helmet view upper arm');
        holder.addChild(upper);
        part(upper, jacketMaterial, b => {
            b.addLoft(loft([[0, 0.069], [0.3, 0.073], [0.7, 0.078], [1, 0.08]]), { sides: 32, steps: 12 });
        });
        arms.push({ side, root, fist, pole, toggle, upper, at: new pc.Vec3(-side * 0.4, -0.7, 0.6), aim: new pc.Vec3(40, 6, 20) });
    }
}

// The pole and the forearm both start at the fist: with the pole swung back
// by `back` degrees (90 = along the forearm), how far it must be turned
// aside so its shaft stays out of the sleeve (40° apart), also on the way
// from one position to the next
const APART = Math.cos(40 * Math.PI / 180);
function poleYaw(back: number): number {
    const along = Math.sin(back * Math.PI / 180);
    const usual = 16 + 6 * Math.max(0, Math.min(1, (back - 90) / 35));
    return along > APART ? Math.max(usual, Math.acos(APART / along) * 180 / Math.PI) : usual;
}

const ELBOW = 0.31;                 // from the fist to the elbow (m)
const want = new pc.Vec3(), aim = new pc.Vec3();
const elbow = new pc.Vec3(), toShoulder = new pc.Vec3(), armTurn = new pc.Quat();
let clock = 0;
let plant = 0;                      // the pole plant: 1 = just started
let plantSide = 1;
let lastTurn = 0;

// Every frame: `show` 0..1, at your eyes, turned the way your body goes
export function updateHelmetView(dt: number, show: number, eye: pc.Vec3, turn: pc.Quat, steering: number) {
    const flying = player.gliding;
    const carrying = player.onFoot || player.sledding || player.skiJumper || player.akja || player.wingsuit || !!player.fishing || !!player.gearChange || player.digging;
    const visible = show > 0.5 && !carrying;
    if (!visible) {
        if (holder) holder.enabled = false;
        return;
    }
    if (!holder) build();
    if (!holder!.enabled) for (const arm of arms) arm.at.set(-arm.side * 0.4, -0.75, 0.55);     // (they come up into the picture)
    holder!.enabled = true;
    holder!.setPosition(eye);
    holder!.setRotation(turn);

    clock += dt;
    const speed = Math.min(1, player.speed / 28);
    const steer = Math.abs(steering) > 0.3 ? Math.sign(steering) : 0;
    if (steer && steer !== lastTurn && !player.airborne && player.speed > 4 && !player.tucking) { plant = 1; plantSide = steer; }
    if (steer) lastTurn = steer;
    plant = Math.max(0, plant - dt / 0.45);
    const lean = Math.max(-1, Math.min(1, player.carvingLean / 30));        // (+ = leaning right)
    const squash = Math.min(1, player.landingCompression * 3);

    for (const arm of arms) {
        const s = arm.side;
        const out = -s;                                                      // (its side of the picture: + right)
        if (flying) {
            const pull = Math.max(player.glideBrake, Math.max(0, Math.min(1, s * player.glideBank / 40)));
            want.set(out * (0.4 - 0.05 * pull), 0.06 + 0.06 * player.glideSpeedBar - 0.36 * pull, 0.62 - 0.05 * pull);
            aim.set(4, 4, 52 - 34 * pull);
        } else if (player.airborne && player.grabbing) {
            // (a grab: the right hand reaches down to the ski, the left out for style)
            if (s < 0) { want.set(out * 0.24, -0.6, 0.6); aim.set(80, 4, -35); }
            else { want.set(out * 0.6, -0.16, 0.66); aim.set(34, 34, 12); }
        } else if (player.airborne && player.flipInput !== 0) {
            // (tucked up tight to turn over fast)
            want.set(out * 0.3, -0.4, 0.58);
            aim.set(38, 8, 10);
        } else if (player.airborne) {
            want.set(out * 0.56, -0.27 + 0.03 * Math.sin(clock * 5 + s), 0.72);
            aim.set(28, 20, 18);
        } else if (player.tucking && player.speed > 5) {
            // (elbows down, the poles back over them and under the armpits)
            want.set(out * 0.15, -0.33, 0.62);
            aim.set(78, 4, 52);
        } else {
            const inside = Math.max(0, lean * out), outside = Math.max(0, -lean * out);
            want.set(out * (0.42 + 0.06 * outside), -0.41 - 0.06 * inside + 0.05 * outside, 0.74 + 0.05 * inside);
            aim.set(40, 8, 8);
            // (the pole comes forward, touches the snow and is left behind)
            if (plant > 0 && s === plantSide) {
                const k = Math.sin(Math.PI * plant);
                want.y += 0.05 * k; want.z += 0.13 * k;
                aim.x -= 40 * k;
            }
        }
        // (shaken by the snow, dropped by a landing)
        const shake = player.airborne || flying ? 0.3 : 1;
        want.x += 0.004 * speed * shake * Math.sin(clock * 23 + s * 2);
        want.y += (0.007 * Math.sin(clock * 17 + s) + 0.005 * Math.sin(clock * 29)) * speed * shake - 0.1 * squash;
        const k = 1 - Math.exp(-9 * dt);
        arm.at.lerp(arm.at, want, k);
        arm.aim.lerp(arm.aim, aim, k);
        arm.pole.enabled = !flying;
        arm.toggle.enabled = flying;

        // (seen from the eyes +x is left: the picture's right is -x)
        arm.root.setLocalPosition(-arm.at.x, arm.at.y, arm.at.z);
        // the forearm: up to the fist from an elbow lower, further out and behind
        arm.root.setLocalEulerAngles(-arm.aim.z, -s * 16, 0);
        // the fist: its grip upright, the pole's tip swung back and out
        arm.fist.setLocalEulerAngles(arm.aim.z + arm.aim.x, s * poleYaw(arm.aim.z + arm.aim.x), s * arm.aim.y);
        // the upper arm, from there back to the shoulder just under your chin
        arm.root.getLocalRotation().transformVector(elbow.set(0, 0, -ELBOW), elbow);
        elbow.add(arm.root.getLocalPosition());
        toShoulder.set(s * 0.24, -0.3, -0.2).sub(elbow);
        const length = toShoulder.length();
        arm.upper.setLocalPosition(elbow);
        arm.upper.setLocalRotation(armTurn.setFromDirections(pc.Vec3.UP, toShoulder.normalize()));
        arm.upper.setLocalScale(1, length, 1);
    }
}
