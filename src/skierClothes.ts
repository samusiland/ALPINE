import * as pc from 'playcanvas';
import { MeshBuilder } from './meshBuilder';
import type { Vec3Tuple } from './meshBuilder';
import { clothFolds, pushOut, bump, type FoldBand } from './skierDetail';

// --------------------------------------------------
// BAGGY SKI CLOTHES (skinned)
//
// Freeride / park style: a long oversized jacket reaching mid-thigh,
// wide sleeves that bunch up over the gloves, and wide pants that stack
// up in heavy folds over the boots.
//
// Each garment is ONE continuous piece of fabric. Instead of being stuck
// to a single joint, every point of it follows a mix of nearby joints
// ("skinning", the way characters in real games are made):
//   - pants: hips → thigh → shin, blending softly at the hip and knee
//   - jacket: hips → chest, plus a little of the thighs at the front hem
//   - sleeves: chest → upper arm → forearm, blending at shoulder & elbow
// So the fabric bends smoothly at the joints instead of breaking into
// separate tubes.
//
// The clothes are built in the "bind pose": the skier standing straight
// with arms hanging down, in the skier's own coordinates (y = height above
// the snow, +x = the skier's left, +z = forwards). skier.ts tells the
// graphics card where each joint is now, and it moves the fabric along.
// --------------------------------------------------

// Bone numbers (the order of the joints passed to the skin in skier.ts)
export const BONE = {
    PELVIS: 0, SPINE: 1,
    THIGH_L: 2, SHIN_L: 3, THIGH_R: 4, SHIN_R: 5,
    UPPER_L: 6, FORE_L: 7, UPPER_R: 8, FORE_R: 9,
    // An extra joint at the hips that lifts the back of the jacket when
    // sitting on the chairlift (the fabric bunches up on the seat)
    HEM: 10
} as const;

// Where each joint is in the bind pose (no rotations: legs straight,
// arms hanging straight down). Must match the rig in skier.ts.
export interface BindMeasurements {
    footSpacing: number;
    ankleHeight: number;
    shinLength: number;
    thighLength: number;
    spineAbovePelvis: number;
    shoulderHeight: number;
    shoulderWidth: number;
    upperArmLength: number;
}

export function bindPositions(m: BindMeasurements): Vec3Tuple[] {
    const hip = m.ankleHeight + m.shinLength + m.thighLength;
    const spine = hip + m.spineAbovePelvis;
    const shoulder = spine + m.shoulderHeight;
    const positions: Vec3Tuple[] = [];
    positions[BONE.PELVIS] = [0, hip, 0];
    positions[BONE.SPINE] = [0, spine, 0];
    positions[BONE.HEM] = [0, hip, 0];
    for (const side of [1, -1]) {
        const left = side > 0;
        positions[left ? BONE.THIGH_L : BONE.THIGH_R] = [side * m.footSpacing, m.ankleHeight + m.shinLength, 0];
        positions[left ? BONE.SHIN_L : BONE.SHIN_R] = [side * m.footSpacing, m.ankleHeight, 0];
        positions[left ? BONE.UPPER_L : BONE.UPPER_R] = [side * m.shoulderWidth, shoulder, 0];
        positions[left ? BONE.FORE_L : BONE.FORE_R] = [side * m.shoulderWidth, shoulder - m.upperArmLength, 0];
    }
    return positions;
}

// ---------- HELPERS ----------

// 0 below `from`, 1 above `to`, smooth in between (works both ways round)
function smooth(from: number, to: number, value: number): number {
    const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
    return t * t * (3 - 2 * t);
}

type Ring = [y: number, w: number, d: number, z: number];

// A point on a loft's surface at height y, `angle` round it (0 = +x,
// PI/2 = front), before any sculpting. Rings are blended in straight
// lines, close enough to the smooth loft for laying zips and seams.
function ringPoint(list: Ring[], cx: number, y: number, angle: number, power: number): Vec3Tuple {
    let i = 0;
    while (i < list.length - 2 && y > list[i + 1][0]) i++;
    const [y0, w0, d0, z0] = list[i];
    const [y1, w1, d1, z1] = list[i + 1];
    const t = Math.max(0, Math.min(1, (y - y0) / (y1 - y0)));
    const w = w0 + (w1 - w0) * t, d = d0 + (d1 - d0) * t, zc = z0 + (z1 - z0) * t;
    const c = Math.cos(angle), s = Math.sin(angle);
    return [
        cx + Math.sign(c) * Math.pow(Math.abs(c), power) * w,
        y,
        zc + Math.sign(s) * Math.pow(Math.abs(s), power) * d
    ];
}

// Long vertical drape folds whose depth changes with height (a big
// jacket hangs in deeper folds towards its hem)
function drape(cx: number, cz: number, depthAt: (y: number) => number, count: number, seed: number) {
    return (x: number, y: number, z: number): Vec3Tuple => {
        const angle = Math.atan2(z - cz, x - cx);
        const wave = Math.sin(count * angle + 1.3 * Math.sin(y * 4 + seed) + seed)
            + 0.45 * Math.sin((count * 2 + 1) * angle + 2.1 * Math.sin(y * 7 + seed * 1.7));
        return pushOut(x, y, z, cx, cz, depthAt(y) * wave * 0.7);
    };
}

const FRONT = Math.PI / 2;

// ---------- PANTS ----------

// How finely the clothes are made: 1 = yours. The other people's have
// fewer points (resort/figure.ts): coarser folds, and from far away none
interface Fineness { q: number; sides: (n: number) => number; steps: (n: number) => number; folds: (bands: FoldBand[]) => FoldBand[] }
function fineness(q: number): Fineness {
    const wider = q >= 1 ? 1 : Math.min(3, 0.95 / q);
    return {
        q,
        sides: n => q >= 1 ? n : Math.max(7, Math.round(n * Math.sqrt(q) * 0.82)),
        steps: n => q >= 1 ? n : Math.max(1, Math.round(n * q * 0.72)),
        folds: bands => q >= 1 ? bands : q < 0.3 ? [] : bands.map(b => ({ ...b, period: b.period * wider, depth: b.depth * 1.15, from: b.from - 0.01, to: b.to + b.period * (wider - 1) }))
    };
}

export interface Garment {
    fabric: MeshBuilder;     // in the garment's own colour
    details: MeshBuilder;    // zips, seams and pocket flaps (dark)
}

export function buildPants(m: BindMeasurements, q = 1): Garment {
    const fine = fineness(q);
    const knee = m.ankleHeight + m.shinLength;
    const hip = knee + m.thighLength;

    // Which joints a point of the pants follows
    const skin = (x: number, y: number): [number, number][] => {
        const left = x >= 0;
        const thigh = left ? BONE.THIGH_L : BONE.THIGH_R;
        const shin = left ? BONE.SHIN_L : BONE.SHIN_R;
        // The seat and crotch move with the hips, the legs with the legs
        const crotch = (1 - smooth(0.02, 0.09, Math.abs(x))) * smooth(hip - 0.24, hip - 0.1, y);
        const pelvis = Math.max(smooth(hip - 0.17, hip - 0.02, y), crotch);
        // Soft blend across the knee so the fabric bends instead of breaking
        const thighShare = smooth(knee - 0.07, knee + 0.08, y);
        return [
            [BONE.PELVIS, pelvis],
            [thigh, (1 - pelvis) * thighShare],
            [shin, (1 - pelvis) * (1 - thighShare)]
        ];
    };

    const fabric = new MeshBuilder();
    const details = new MeshBuilder();
    fabric.skin = (x, y) => skin(x, y);
    details.skin = (x, y) => skin(x, y);

    // Wide straight legs: roomy at the knee, pooling over the boots, with
    // a dropped seat. Height above the snow, half-width, half-depth, forward.
    const LEG: Ring[] = [
        [0.095, 0.118, 0.134, 0.014],        // hem, sitting on the boot
        [0.15, 0.116, 0.128, 0.012],
        [0.24, 0.109, 0.117, 0.007],
        [0.36, 0.103, 0.108, 0.004],
        [knee - 0.1, 0.1, 0.104, 0.006],
        [knee, 0.101, 0.106, 0.012],
        [knee + 0.12, 0.107, 0.111, 0.008],
        [knee + 0.25, 0.112, 0.114, 0.0],
        [hip - 0.08, 0.106, 0.11, -0.008],
        [hip, 0.098, 0.104, -0.012]        // (stays inside the jacket)
    ];

    for (const side of [1, -1]) {
        const cx = side * m.footSpacing;
        const leg = new MeshBuilder();
        leg.skin = fabric.skin;
        leg.addLoft(LEG.map(([y, w, d, z]) => ({ x: cx, y, w, d, z })), { sides: fine.sides(34), steps: fine.steps(8) });
        const s = side;
        leg.warp((x, y, z) => {
            // A cargo pocket bulging on the outside of the thigh
            const angle = Math.atan2(z, x - cx);
            const outside = bump(((angle - (s > 0 ? 0.15 : Math.PI - 0.15) + Math.PI * 3) % (Math.PI * 2)) - Math.PI, 0.5);
            const pocket = 0.009 * outside * bump(y - (knee + 0.19), 0.07);
            let p = pushOut(x, y, z, cx, 0, pocket);
            // Heavy stacking folds over the boots, creases at the knee
            p = clothFolds(fine.folds([
                { from: 0.1, to: 0.34, period: 0.045, depth: 0.011, seed: 1.3 + s },
                { from: knee - 0.07, to: knee + 0.09, period: 0.04, depth: 0.006, facing: FRONT, spread: 1.0, seed: 2.9 + s },
                { from: knee - 0.02, to: knee + 0.13, period: 0.036, depth: 0.008, facing: -FRONT, spread: 0.9, seed: 4.2 + s }
            ]), null, cx, 0)(...p);
            // Long soft drape all the way down
            const d = drape(cx, 0, () => 0.0045, 5, 0.8 + s)(...p);
            // (with fewer points a fold could reach over into the other leg)
            return q >= 1 ? d : [s * Math.max(0.004, d[0] * s), d[1], d[2]];
        });
        fabric.append(leg, IDENTITY);

        // Cargo pocket flap and a seam down the outside of the leg
        const outsideAngle = s > 0 ? 0.15 : Math.PI - 0.15;
        const flap: Vec3Tuple[] = [];
        for (let i = 0; i <= 6; i++) {
            const a = outsideAngle + (i / 6 - 0.5) * 0.9;
            const p = ringPoint(LEG, cx, knee + 0.27 - 0.01 * Math.sin(Math.PI * i / 6), a, 1);
            flap.push(pushOut(p[0], p[1], p[2], cx, 0, 0.012));
        }
        if (q >= 0.35) details.addTube(flap, 0.004, q >= 1 ? 6 : 4);
        const seam: Vec3Tuple[] = [];
        for (let y = 0.2; y <= hip - 0.05; y += 0.05) {
            const p = ringPoint(LEG, cx, y, outsideAngle + s * 0.25, 1);
            seam.push(pushOut(p[0], p[1], p[2], cx, 0, 0.004));
        }
        if (q >= 1) details.addTube(seam, 0.0022, 5);
    }

    // The seat: one wide piece joining both legs at the hips (hidden
    // under the long jacket most of the time)
    fabric.addLoft([
        { y: hip - 0.2, w: 0.19, d: 0.122, z: -0.008 },
        { y: hip - 0.1, w: 0.21, d: 0.133, z: -0.01 },
        { y: hip + 0.02, w: 0.212, d: 0.136, z: -0.01 },
        { y: hip + 0.11, w: 0.19, d: 0.124, z: -0.008 }
    ], { sides: fine.sides(34), steps: fine.steps(4) });

    return { fabric, details };
}

const IDENTITY = new pc.Mat4();   // (parts are already built in place)

// ---------- JACKET ----------

export function buildJacket(m: BindMeasurements, q = 1): Garment {
    const fine = fineness(q);
    const hip = m.ankleHeight + m.shinLength + m.thighLength;
    const spine = hip + m.spineAbovePelvis;
    const shoulder = spine + m.shoulderHeight;

    const skin = (x: number, y: number, z: number): [number, number][] => {
        // Chest and shoulders follow the spine, the lower jacket the hips
        const chest = smooth(spine + 0.04, spine + 0.24, y);
        // The front of the long hem rests on the thighs: when the knees
        // come up (crouching) the hem is pushed up with them
        const low = 1 - smooth(hip - 0.12, hip + 0.05, y);
        const front = smooth(-0.07, 0.09, z);
        const thighs = 0.75 * low * front;
        const leftShare = smooth(-0.1, 0.1, x);
        // Under the arms the fabric is pulled a little by the arm
        const armpit = 0.35 * smooth(0.14, 0.21, Math.abs(x)) * bump(y - (shoulder - 0.07), 0.06);
        const rest = 1 - thighs - armpit;
        // The lower back of the jacket can be lifted by the hem joint
        const backHem = (1 - smooth(-0.1, 0.05, z)) * (1 - smooth(hip - 0.2, hip - 0.02, y));
        return [
            [BONE.SPINE, rest * chest],
            [BONE.PELVIS, rest * (1 - chest) * (1 - backHem)],
            [BONE.HEM, rest * (1 - chest) * backHem],
            [BONE.THIGH_L, thighs * leftShare],
            [BONE.THIGH_R, thighs * (1 - leftShare)],
            [x >= 0 ? BONE.UPPER_L : BONE.UPPER_R, armpit]
        ];
    };

    // An oversized long jacket: wide A-line hem at mid-thigh, roomy body,
    // dropped shoulders. Height, half-width, half-depth, forward.
    const BODY: Ring[] = [
        [hip - 0.235, 0.248, 0.182, 0.012],       // hem
        [hip - 0.15, 0.238, 0.174, 0.01],
        [hip - 0.04, 0.232, 0.166, 0.004],
        [spine + 0.06, 0.216, 0.153, 0.0],
        [spine + 0.16, 0.212, 0.149, 0.004],
        [spine + 0.27, 0.218, 0.153, 0.012],
        [shoulder - 0.065, 0.222, 0.149, 0.012],
        [shoulder - 0.005, 0.212, 0.138, 0.008],
        [shoulder + 0.05, 0.168, 0.118, 0.004],
        [shoulder + 0.085, 0.108, 0.098, 0.006],
        [shoulder + 0.1, 0.097, 0.094, 0.008]
    ];
    const POWER = 0.9;

    // The front hem is cut a little higher than the back (so it sits on
    // the thighs when crouching), and the whole jacket hangs in deep folds
    const hemY = BODY[0][0];
    const folds = clothFolds(fine.folds([
        { from: hem(0.0), to: hem(0.12), period: 0.06, depth: 0.006, seed: 1.1 },                                 // bunched above the hem
        { from: spine - 0.02, to: spine + 0.12, period: 0.05, depth: 0.005, seed: 2.6 },                           // gathered at the waist
        { from: shoulder - 0.2, to: shoulder - 0.05, period: 0.055, depth: 0.004, facing: 0, spread: 0.55, seed: 3.4 },
        { from: shoulder - 0.2, to: shoulder - 0.05, period: 0.055, depth: 0.004, facing: Math.PI, spread: 0.55, seed: 4.7 }
    ]), null);
    function hem(above: number) { return hemY + above; }
    const hang = drape(0, 0, y => 0.002 + 0.011 * (1 - smooth(hemY, spine + 0.15, y)), 6, 0.6);
    const sculpt = (x: number, y: number, z: number): Vec3Tuple => {
        let p = folds(x, y, z);
        p = hang(...p);
        const frontAmount = Math.max(0, Math.min(1, (p[2] + 0.03) / 0.16));
        const lowAmount = Math.max(0, Math.min(1, (hemY + 0.12 - p[1]) / 0.12));
        return [p[0], p[1] + 0.035 * frontAmount * frontAmount * lowAmount, p[2]];
    };

    const fabric = new MeshBuilder();
    fabric.skin = skin;
    fabric.addLoft(BODY.map(([y, w, d, z]) => ({ y, w, d, z })), { sides: fine.sides(56), steps: fine.steps(8), power: POWER });
    // A thick hem band (the powder skirt's edge shows a little)
    fabric.addLoft([
        { y: hemY - 0.005, w: 0.252, d: 0.186, z: 0.012 },
        { y: hemY + 0.035, w: 0.248, d: 0.183, z: 0.012 }
    ], { sides: fine.sides(56), steps: fine.steps(2), power: POWER });
    // High collar zipped up to the chin (the neck gaiter tucks inside)
    fabric.addLoft([
        { y: shoulder + 0.065, w: 0.1, d: 0.103, z: 0.008 },
        { y: shoulder + 0.12, w: 0.094, d: 0.099, z: 0.013 },
        { y: shoulder + 0.16, w: 0.092, d: 0.097, z: 0.016 },
        { y: shoulder + 0.175, w: 0.09, d: 0.095, z: 0.016 }
    ], { sides: fine.sides(34), steps: fine.steps(4) });
    // A big hood rolled up behind the collar
    fabric.addEllipsoid([0, shoulder + 0.085, -0.11], [0.155, 0.072, 0.085], { sides: fine.sides(30), stacks: fine.sides(12) });
    fabric.warp(sculpt);

    // A point on the sculpted jacket, lifted off the fabric
    const point = (y: number, angle: number, lift: number): Vec3Tuple => {
        const [x, py, z] = sculpt(...ringPoint(BODY, 0, y, angle, POWER));
        return pushOut(x, py, z, 0, 0, lift);
    };
    const line = (points: [number, number][], lift: number, most = 8): Vec3Tuple[] => {
        const steps = fine.steps(most);
        const path: Vec3Tuple[] = [];
        for (let i = 0; i < points.length - 1; i++) {
            for (let s = 0; s < steps; s++) {
                const t = s / steps;
                path.push(point(points[i][0] + (points[i + 1][0] - points[i][0]) * t,
                    points[i][1] + (points[i + 1][1] - points[i][1]) * t, lift));
            }
        }
        const last = points[points.length - 1];
        path.push(point(last[0], last[1], lift));
        return path;
    };

    // (from further away none of this shows)
    if (q < 0.35) {
        const none = new MeshBuilder();
        none.skin = skin;
        return { fabric, details: none };
    }
    const thin = (sides: number) => q >= 1 ? sides : 4;

    // Storm flap over the front zip, and flaps over the big hand pockets
    fabric.addTube(line([[hemY + 0.06, FRONT + 0.06], [shoulder + 0.06, FRONT + 0.06]], 0.003, 18), 0.0065, thin(8));
    for (const s of [1, -1]) {
        fabric.addTube(line([[hip - 0.1, FRONT - s * 0.5], [hip + 0.1, FRONT - s * 1.0]], 0.003), 0.006, thin(8));
    }

    const details = new MeshBuilder();
    details.skin = skin;
    // Front zip up to the collar
    const zip = line([[hemY + 0.06, FRONT], [shoulder + 0.06, FRONT]], 0.0018, 18);
    zip.push([0, shoulder + 0.15, 0.113]);
    details.addTube(zip, 0.0034, thin(6));
    // Hand pocket zips, chest pocket zip
    for (const s of [1, -1]) {
        details.addTube(line([[hip - 0.1, FRONT - s * 0.56], [hip + 0.1, FRONT - s * 1.05]], 0.0015), 0.003, thin(6));
    }
    details.addTube(line([[shoulder - 0.1, FRONT - 0.3], [shoulder - 0.04, FRONT - 0.85]], 0.0015), 0.003, thin(6));
    // Taped seams across the shoulders and down the sides
    const yoke = (a: number) => shoulder - 0.05 + 0.02 * Math.sin(a);
    for (const [from, to] of [[FRONT + 0.14, FRONT + 1.45], [FRONT - 0.14, FRONT - 1.45], [-FRONT - 1.4, -FRONT + 1.4]]) {
        const pts: [number, number][] = [];
        for (let i = 0; i <= 8; i++) {
            const a = from + (to - from) * (i / 8);
            pts.push([yoke(a), a]);
        }
        details.addTube(line(pts, 0.001, 3), 0.0026, thin(5));
    }
    for (const a of [0.06, Math.PI - 0.06]) {
        details.addTube(line([[hemY + 0.05, a], [shoulder - 0.09, a]], 0.001, 12), 0.0026, thin(5));
    }
    // Drawcord toggles hanging at the hem
    for (const s of [1, -1]) {
        const p = point(hemY + 0.02, FRONT - s * 0.35, 0.006);
        details.addEllipsoid([p[0], p[1] - 0.025, p[2]], [0.007, 0.014, 0.007], { sides: 8, stacks: 6 });
    }

    return { fabric, details };
}

// ---------- SLEEVES ----------

export function buildSleeves(m: BindMeasurements, handLength: number, q = 1): Garment {
    const fine = fineness(q);
    const hip = m.ankleHeight + m.shinLength + m.thighLength;
    const shoulder = hip + m.spineAbovePelvis + m.shoulderHeight;
    const elbow = shoulder - m.upperArmLength;
    const wrist = elbow - handLength;

    const fabric = new MeshBuilder();
    const details = new MeshBuilder();

    for (const side of [1, -1]) {
        const left = side > 0;
        const cx = side * m.shoulderWidth;
        const skin = (x: number, y: number): [number, number][] => {
            // The top of the cap stays with the chest, the rest with the arm
            const chest = smooth(shoulder - 0.01, shoulder + 0.06, y) * (0.6 + 0.4 * (1 - smooth(0, 0.06, side * (x - cx))));
            const fore = 1 - smooth(elbow - 0.07, elbow + 0.07, y);
            return [
                [BONE.SPINE, chest],
                [left ? BONE.UPPER_L : BONE.UPPER_R, (1 - chest) * (1 - fore)],
                [left ? BONE.FORE_L : BONE.FORE_R, (1 - chest) * fore]
            ];
        };

        const sleeve = new MeshBuilder();
        sleeve.skin = skin;
        // A wide sleeve from a dropped shoulder, staying roomy right down
        // to the wrist, where it's cinched (velcro cuff) over the glove
        sleeve.addLoft([
            { y: shoulder + 0.06, w: 0.03, d: 0.05, x: cx - side * 0.035 },
            { y: shoulder + 0.035, w: 0.07, d: 0.08, x: cx - side * 0.012 },
            { y: shoulder - 0.02, w: 0.09, d: 0.092, x: cx },
            { y: shoulder - 0.1, w: 0.089, d: 0.088, x: cx },
            { y: elbow + 0.1, w: 0.086, d: 0.085, x: cx },
            { y: elbow, w: 0.084, d: 0.083, x: cx },
            { y: elbow - 0.12, w: 0.083, d: 0.081, x: cx },
            { y: wrist + 0.07, w: 0.082, d: 0.08, x: cx },
            { y: wrist + 0.025, w: 0.074, d: 0.072, x: cx },
            { y: wrist + 0.005, w: 0.056, d: 0.055, x: cx }
        ], { sides: fine.sides(32), steps: fine.steps(8) });
        sleeve.warp((x, y, z) => {
            let p = clothFolds(fine.folds([
                // Fabric stacking up over the glove
                { from: wrist + 0.015, to: wrist + 0.17, period: 0.038, depth: 0.0075, seed: 6.3 + side },
                // Crease inside the elbow
                { from: elbow - 0.08, to: elbow + 0.07, period: 0.034, depth: 0.007, facing: FRONT, spread: 1.0, seed: 7.7 + side },
                // Bunching under the arm
                { from: shoulder - 0.14, to: shoulder - 0.03, period: 0.04, depth: 0.004, facing: side > 0 ? Math.PI : 0, spread: 0.9, seed: 8.1 + side }
            ]), null, cx, 0)(x, y, z);
            p = drape(cx, 0, () => 0.0035, 4, 2.2 + side)(...p);
            return p;
        });
        fabric.append(sleeve, IDENTITY);

        // Velcro cuff tab
        details.skin = skin;
        if (q >= 1) details.addRoundedBox([cx + side * 0.075, wrist + 0.03, 0.02], [0.01, 0.03, 0.04], 0.4);
    }

    return { fabric, details };
}
