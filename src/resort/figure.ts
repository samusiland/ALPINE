import * as pc from 'playcanvas';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { BONE, bindPositions, buildPants, buildJacket, buildSleeves, type BindMeasurements } from '../skierClothes';
import { buildFist } from '../skierDetail';

// --------------------------------------------------
// PEOPLE
// Everybody else on the mountain and in the village, made as you are:
// the same jacket, trousers and sleeves (skierClothes.ts) with folds that
// bend at the joints, a sculpted head, boots, gloves, skis and poles, all
// in one piece with vertex colours.
//   buildBody(dress, q)   the person, standing straight, arms down.
//                         `q` how finely: 0.6 right beside you, 0.3 a few
//                         metres away, 0.16 far off
//   solve(pose, bones)    where every joint goes for a pose (feet, hips,
//                         back, head and hands: knees and elbows follow)
//   buildPosed(...)       a person in one fixed pose (sitting on a chair,
//                         say), as a shape to put into others
// Moving ones: people.ts.
//
// Facing +z, x to their left, feet at 0, about 1.8 m tall.
// --------------------------------------------------

export const M: BindMeasurements = {
    footSpacing: 0.12, ankleHeight: 0.17, shinLength: 0.43, thighLength: 0.43,
    spineAbovePelvis: 0.05, shoulderHeight: 0.425, shoulderWidth: 0.185, upperArmLength: 0.29
};
const FOREARM = 0.27;
export const HIP = M.ankleHeight + M.shinLength + M.thighLength;
const SPINE = HIP + M.spineAbovePelvis, SHOULDER = SPINE + M.shoulderHeight, NECK = SPINE + 0.53;
const WRIST = SHOULDER - M.upperArmLength - FOREARM;

// More joints than the clothes have: the head, the hands, the feet
export const HEAD = 11, HAND_L = 12, HAND_R = 13, FOOT_L = 14, FOOT_R = 15, BONES = 16;
const BIND: Vec3Tuple[] = bindPositions(M);
BIND[HEAD] = [0, NECK, 0];
BIND[HAND_L] = [M.shoulderWidth, WRIST, 0]; BIND[HAND_R] = [-M.shoulderWidth, WRIST, 0];
BIND[FOOT_L] = [M.footSpacing, 0, 0]; BIND[FOOT_R] = [-M.footSpacing, 0, 0];
export const bindOf = (bone: number) => BIND[bone];

export interface Dress {
    jacket: RGB; pants: RGB;
    trim?: RGB;                     // the jacket's second colour...
    cut?: 'plain' | 'yoke' | 'band' | 'low' | 'vest' | 'race' | 'patrol' | 'crew';      // ...and where it goes
    fit: number;                    // 1 baggy (as yours) .. 0.7 a racing suit
    short?: number;                 // 0 a long jacket .. 1 one to the hips
    coat?: boolean;                 // a winter coat, down to the knees
    hat: 'helmet' | 'beanie' | 'cap' | 'hood' | 'none';
    hatColor: RGB;
    eyes: 'goggles' | 'sunglasses' | 'bare';
    lens?: RGB;
    covered?: boolean;              // a neck gaiter up over the mouth
    scarf?: RGB;
    skin: RGB; hair: RGB;
    hairCut: 'short' | 'long' | 'tail';
    beard?: boolean;
    gloves: RGB | null;             // (null: bare hands)
    feet: 'skis' | 'boots' | 'shoes';       // skis on, ski boots, winter shoes
    bootColor?: RGB; skis?: RGB; skiTrim?: RGB;
    poles: boolean;
    pack?: RGB;                     // a backpack
    carry?: RGB;                    // skis on the right shoulder
}

export const SKINS: RGB[] = [[205, 152, 122], [190, 136, 104], [212, 164, 136], [160, 108, 78], [112, 74, 54], [84, 56, 42]];
export const HAIRS: RGB[] = [[52, 36, 26], [92, 62, 38], [146, 106, 62], [196, 160, 104], [28, 24, 22], [150, 146, 142], [120, 58, 32]];

// A colour as light (a mesh's colours aren't corrected as a paint pot's
// are: they'd come out pale), and never blacker than real black cloth is
export function light(c: RGB, k = 1): RGB {
    return c.map(v => Math.round(Math.min(255, Math.max(4.5, 255 * Math.pow(Math.max(0, v) / 255, 2.2) * k)))) as RGB;
}

// How shiny things are (the colours' alpha)
const CLOTH = 70, PLASTIC = 190, GLASS = 240, SKIN_SHINE = 95, METAL = 200, WOOL = 25;

const smooth = (from: number, to: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - from) / (to - from)));
    return t * t * (3 - 2 * t);
};
const bell = (d: number, w: number) => Math.exp(-(d * d) / (w * w));

// ---------- THE WHOLE PERSON ----------

export function buildBody(d: Dress, q = 0.6): MeshBuilder {
    const all = new MeshBuilder();
    const none = new pc.Mat4();
    const on = (bone: number, build: (m: MeshBuilder) => void) => {
        const m = new MeshBuilder();
        m.skin = () => [[bone, 1]];
        m.plain = true;
        build(m);
        const at = BIND[bone];
        all.append(m, new pc.Mat4().setTranslate(at[0], at[1], at[2]));
    };
    const n = (sides: number, least = 6) => Math.max(least, Math.round(sides * Math.min(1, Math.sqrt(q) * 1.1)));

    // ---------- the clothes ----------
    const garment = (g: { fabric: MeshBuilder; details: MeshBuilder }, move: (x: number, y: number, z: number) => Vec3Tuple, color: (x: number, y: number, z: number) => RGB) => {
        g.fabric.warp(move);
        g.fabric.paint(color);
        setShine(g.fabric, CLOTH);
        all.append(g.fabric, none);
        if (!g.details.vertexCount) return;
        g.details.warp(move);
        g.details.paint((x, y, z) => color(x, y, z).map(v => Math.round(v * 0.3 + 2)) as RGB);
        setShine(g.details, 110);
        all.append(g.details, none);
    };
    const fit = d.fit, legFit = d.fit * (d.feet === 'shoes' ? 0.76 : 0.96);
    const pants = light(d.pants), pantsDark = light(d.pants, 0.6);
    garment(buildPants(M, q), (x, y, z) => {
        const cx = Math.sign(x) * M.footSpacing, k = legFit + (1 - legFit) * smooth(HIP - 0.2, HIP, y) * 0.6;
        // (over shoes the trousers go down to the ground)
        const low = d.feet === 'shoes' ? 0.05 * (1 - smooth(0.1, 0.4, y)) : 0;
        // (the seat well inside the jacket)
        const seat = smooth(HIP - 0.27, HIP - 0.13, y), slim = fit * 0.86;
        return [(cx + (x - cx) * k) * (1 - seat) + x * slim * seat, y - low, z * (k * (1 - seat) + slim * seat)];
    }, (x, y) => d.cut === 'race' && Math.abs(Math.abs(x) - M.footSpacing) > 0.05 && y > 0.3 ? light(d.trim ?? d.pants) : y < 0.17 ? pantsDark : pants);

    const jacket = light(d.jacket), trim = light(d.trim ?? d.jacket), dark = light([30, 30, 34]), reflect = light([214, 218, 206]);
    const body = (sleeve: boolean) => (x: number, y: number, z: number): RGB => {
        switch (d.cut) {
            case 'yoke': return y > SHOULDER - 0.12 + 0.04 * z ? trim : jacket;
            case 'band': return y > SPINE + 0.2 && y < SPINE + 0.29 ? trim : jacket;
            case 'low': return y < SPINE + 0.13 ? trim : jacket;
            case 'vest': return sleeve || y > SHOULDER + 0.02 ? jacket : Math.abs(y - SPINE - 0.17) < 0.025 ? reflect : trim;
            case 'race': return sleeve || y < SPINE + 0.02 ? trim : jacket;
            case 'patrol': {
                if (Math.abs(y - SPINE - 0.06) < 0.022) return reflect;
                // (the white cross on the back)
                const v = y - (SPINE + 0.27);
                if (!sleeve && z < -0.05 && Math.max(Math.abs(x), Math.abs(v)) < 0.1 && Math.min(Math.abs(x), Math.abs(v)) < 0.032) return light([240, 240, 240]);
                return y > SHOULDER - 0.06 ? dark : jacket;
            }
            case 'crew': return Math.abs(y - SPINE - 0.17) < 0.022 ? reflect : y > SHOULDER - 0.1 ? dark : jacket;
            default: return jacket;
        }
    };
    const hem = HIP - 0.235, raise = d.coat ? -0.24 : 0.11 * (d.short ?? 0.4);
    garment(buildJacket(M, q), (x, y, z) => {
        // (a shorter one, or a coat: the part below the waist stretched)
        const below = 1 - smooth(hem, SPINE + 0.1, y);
        const k = fit + (1 - fit) * 0.35 * smooth(SHOULDER - 0.1, SHOULDER, y) - (d.coat ? 0.03 * below : 0);
        return [x * k, y + raise * below * (d.coat ? below : 1), z * (k * 0.97 + (1 - fit) * 0.12)];
    }, body(false));
    garment(buildSleeves(M, FOREARM, q), (x, y, z) => {
        const cx = Math.sign(x) * M.shoulderWidth, k = fit * (d.feet === 'shoes' ? 0.84 : 0.92);
        // (the shoulder running into the jacket, not a ball on top of it)
        const top = smooth(SHOULDER - 0.14, SHOULDER + 0.03, y), side = Math.sign(x);
        return [cx + (x - cx) * k * (1 - 0.16 * top) - side * 0.022 * top, y - 0.018 * top, z * k * (1 - 0.12 * top)];
    }, body(true));

    if (d.pack) all.append(backpack(d.pack, q, n), none);

    if (d.carry) on(BONE.SPINE, m => {
        // (tips forward and a little down, base to base, the bindings on them)
        m.shine = GLASS;
        m.transform = new pc.Mat4().setTRS(new pc.Vec3(-0.17, M.shoulderHeight + 0.1, 0.12), new pc.Quat().setFromEulerAngles(13, 4, 0), pc.Vec3.ONE);
        for (const y of [-0.012, 0.012]) m.addLoft([{ y, z: -0.8, w: 0.03, d: 0.006 }, { y, z: -0.7, w: 0.052, d: 0.009 }, { y, z: 0, w: 0.038, d: 0.0115 }, { y, z: 0.7, w: 0.056, d: 0.009 }, { y: y * 2, z: 0.85, w: 0.04, d: 0.006 }, { y: y * 4, z: 0.92, w: 0.015, d: 0.004 }],
            { axis: 'z', sides: 8, steps: 1, power: 0.35, color: () => light(d.carry!) });
        m.shine = PLASTIC;
        for (const [y, z] of [[0.045, 0.2], [0.045, -0.16], [-0.045, 0.2], [-0.045, -0.16]]) m.addRoundedBox([0, y, z], [0.06, 0.05, 0.08], 0.4, light([40, 42, 48]));
        m.transform = null;
    });

    // ---------- the head ----------
    on(HEAD, m => head(m, d, q, n));

    // ---------- the hands ----------
    for (const side of [1, -1]) {
        on(side > 0 ? HAND_L : HAND_R, m => hand(m, d, side, q, n));
        // (the wrist, or the glove's cuff, belongs to the arm)
        on(side > 0 ? BONE.FORE_L : BONE.FORE_R, m => {
            const c = light(d.gloves ?? d.skin), k = d.gloves ? 1 : 0.62, y = -FOREARM;
            m.shine = d.gloves ? CLOTH : SKIN_SHINE;
            m.addLoft([{ y: y + 0.07, w: 0.05 * k, d: 0.048 * k }, { y: y + 0.02, w: 0.05 * k, d: 0.047 * k }, { y: y - 0.02, w: 0.038 * k, d: 0.036 * k }], { sides: n(16), steps: 1, color: () => c });
        });
    }

    // ---------- the feet ----------
    for (const side of [1, -1]) {
        on(side > 0 ? FOOT_L : FOOT_R, m => foot(m, d, side, q, n));
        if (d.feet === 'shoes') continue;
        // (the boot's cuff moves with the shin)
        on(side > 0 ? BONE.SHIN_L : BONE.SHIN_R, m => {
            const boot = light(d.bootColor ?? [52, 55, 62]);
            m.shine = PLASTIC;
            m.addLoft([{ y: -0.05, w: 0.06, d: 0.085 }, { y: 0.06, w: 0.061, d: 0.083, z: -0.005 }, { y: 0.17, w: 0.064, d: 0.082, z: -0.008 }, { y: 0.2, w: 0.066, d: 0.084, z: -0.008 }],
                { sides: n(18), steps: 1, power: 0.8, color: () => boot });
        });
    }
    return all;
}

function setShine(m: MeshBuilder, shine: number) {
    const { colors } = m.arrays;
    for (let i = 3; i < colors.length; i += 4) colors[i] = shine;
}

function backpack(color: RGB, q: number, n: (s: number, l?: number) => number): MeshBuilder {
    const m = new MeshBuilder();
    m.skin = () => [[BONE.SPINE, 1]];
    m.plain = true;
    m.shine = CLOTH;
    const c = light(color), strap = light([34, 34, 38]);
    m.addLoft([
        { y: SPINE - 0.02, z: -0.23, w: 0.115, d: 0.06 }, { y: SPINE + 0.04, z: -0.245, w: 0.14, d: 0.085 },
        { y: SPINE + 0.28, z: -0.24, w: 0.135, d: 0.08 }, { y: SPINE + 0.42, z: -0.215, w: 0.11, d: 0.055 }, { y: SPINE + 0.45, z: -0.2, w: 0.06, d: 0.03 }
    ], { sides: n(20, 8), steps: q > 0.4 ? 3 : 1, power: 0.7, color: () => c });
    if (q > 0.25) {
        m.addRoundedBox([0, SPINE + 0.12, -0.33], [0.19, 0.16, 0.05], 0.5, light(color, 0.75));
        for (const s of [1, -1]) m.addTube([[s * 0.1, SPINE + 0.36, -0.17], [s * 0.115, SHOULDER + 0.075, -0.02], [s * 0.12, SHOULDER - 0.03, 0.14], [s * 0.135, SPINE + 0.2, 0.165], [s * 0.18, SPINE + 0.08, 0.06]], 0.016, 5, strap);
    }
    return m;
}

// ---------- THE HEAD ----------
// (seen from the neck joint: the chin at 0.03, the eyes at 0.15, the crown at 0.24)

const FACE: Vec3Tuple = [0, 0.135, 0.01], FACE_R: Vec3Tuple = [0.073, 0.108, 0.092];

function head(m: MeshBuilder, d: Dress, q: number, n: (s: number, l?: number) => number) {
    const skin = light(d.skin), hair = light(d.hair);
    const near = q > 0.4;
    m.shine = SKIN_SHINE;
    m.addLoft([{ y: -0.05, w: 0.058, d: 0.062, z: -0.004 }, { y: 0.02, w: 0.052, d: 0.056, z: 0 }, { y: 0.07, w: 0.05, d: 0.056, z: 0.004 }], { sides: n(16), steps: 1, color: () => skin });
    // the face, sculpted out of an egg
    const face = new MeshBuilder();
    face.skin = m.skin;
    face.plain = true;
    face.shine = SKIN_SHINE;
    face.addEllipsoid(FACE, FACE_R, { sides: near ? 60 : n(20, 9), stacks: near ? 46 : n(14, 6), color: skin });
    if (q > 0.25) {
        face.warp((x, y, z) => {
            if (z < 0) return [x, y, z];
            const ax = Math.abs(x);
            // (narrower to the chin, flat cheeks)
            const jaw = 1 - 0.2 * smooth(0.1, 0.035, y);
            let out = 0;
            const bridge = smooth(0.162, 0.146, y) * smooth(0.106, 0.114, y);
            out += (0.008 + 0.017 * smooth(0.156, 0.12, y)) * bell(x, 0.0105 + 0.005 * smooth(0.13, 0.115, y)) * bridge;      // the nose
            out -= 0.012 * bell(ax - 0.031, 0.016) * bell(y - 0.15, 0.0125);                // the eyes lie deep
            out += 0.006 * bell(ax - 0.028, 0.026) * bell(y - 0.169, 0.008);                // the brow
            out += 0.006 * bell(ax - 0.044, 0.02) * bell(y - 0.122, 0.02);                  // the cheekbones
            out += 0.0065 * bell(x, 0.022) * (bell(y - 0.0935, 0.0055) + bell(y - 0.0835, 0.006));    // the lips
            out -= 0.005 * bell(x, 0.02) * bell(y - 0.0885, 0.002);
            out += 0.009 * bell(x, 0.024) * bell(y - 0.055, 0.014);                         // the chin
            return [x * jaw, y, z + out - 0.004 * smooth(0.02, 0.07, ax)];
        });
        face.paint((x, y, z) => {
            if (z < 0.05) return null;
            const ax = Math.abs(x);
            if (Math.abs(y - 0.0885) < 0.0085 * (1 - (ax / 0.024) ** 2)) return light([d.skin[0] * 0.88, d.skin[1] * 0.76, d.skin[2] * 0.74], Math.abs(y - 0.0885) < 0.0016 ? 0.55 : 1);
            if (d.beard && (y < 0.076 || y < 0.108 && (ax > 0.032 || y > 0.099))) return light([0, 1, 2].map(i => d.hair[i] * 0.75 + d.skin[i] * 0.2) as RGB);
            // (red cheeks and nose, out in the cold)
            const cold = Math.max(bell(ax - 0.042, 0.022) * bell(y - 0.115, 0.022), bell(x, 0.014) * bell(y - 0.118, 0.012)) * 0.5;
            return light([d.skin[0], d.skin[1] * (1 - 0.2 * cold), d.skin[2] * (1 - 0.18 * cold)]);
        });
    }
    m.append(face, new pc.Mat4());
    if (near && d.eyes === 'bare') {
        for (const s of [1, -1]) {
            m.shine = GLASS;
            m.addEllipsoid([s * 0.0305, 0.1488, 0.0768], [0.0125, 0.0068, 0.009], { sides: 14, stacks: 10, color: light([186, 178, 170]) });
            m.addEllipsoid([s * 0.0302, 0.1488, 0.0822], [0.0052, 0.0054, 0.0046], { sides: 12, stacks: 8, color: light([58, 44, 34]) });
            // (the upper lid over it)
            m.shine = SKIN_SHINE;
            m.addEllipsoid([s * 0.0305, 0.1532, 0.0772], [0.0148, 0.0066, 0.0098], { sides: 14, stacks: 8, color: light(d.skin, 0.8) });
            m.shine = WOOL;
            // lids and brows
            m.addTube([[s * 0.0185, 0.1496, 0.0845], [s * 0.0305, 0.1518, 0.0872], [s * 0.0435, 0.149, 0.0805]], 0.0011, 4, light(d.hair, 0.4));
            m.addTube([[s * 0.0145, 0.1665, 0.094], [s * 0.029, 0.172, 0.0925], [s * 0.046, 0.1665, 0.079]], 0.0032, 5, hair);
        }
    }
    m.shine = SKIN_SHINE;
    if (d.hat !== 'helmet' && d.hat !== 'hood') for (const s of [1, -1]) m.addEllipsoid([s * 0.076, 0.138, -0.004], [0.011, 0.028, 0.018], { sides: n(10), stacks: n(8, 4), color: light(d.skin, 0.9) });

    // hair: a cap of it, down to the hairline in front, the ears, the neck
    m.shine = 60;
    // (a shell round the head from the crown down to `edge(a)`; a: 0 at the front)
    const shell = (r: Vec3Tuple, edge: (a: number) => number, color: RGB, wave = 0) => {
        const S = near ? 28 : n(18, 8), T = near ? 12 : n(8, 4);
        m.addSurface(T, S, (i, c) => {
            const a = c / S * Math.PI * 2, low = edge(Math.PI - Math.abs(a - Math.PI));
            const top = FACE[1] + 0.006 + r[1], down = Math.acos(Math.max(-1, Math.min(1, (low - FACE[1] - 0.006) / r[1])));
            const t = down * i / T, out = Math.sin(t) * (1 + wave * Math.sin(a * 13) * Math.sin(t));
            return [Math.sin(a) * out * r[0], top - r[1] + Math.cos(t) * r[1], FACE[2] - 0.008 + Math.cos(a) * out * r[2]];
        }, { wrap: true, color: () => color });
    };
    const covered = d.hat === 'helmet' || d.hat === 'hood';
    const line = (front: number, side: number, back: number) => (a: number) => a < 1.35 ? front + (side - front) * smooth(0.65, 1.35, a) : side + (back - side) * smooth(1.35, 2.2, a);
    if (!covered) shell([0.082, 0.106, 0.103], line(0.19, d.hairCut === 'short' ? 0.15 : 0.11, 0.075), hair, near ? 0.012 : 0);
    if (d.hairCut === 'long') {
        // (over the shoulders and down the back)
        m.addLoft([{ y: 0.14, z: -0.045, w: 0.082, d: 0.062 }, { y: 0.05, z: -0.055, w: 0.092, d: 0.058 }, { y: -0.03, z: -0.09, w: 0.1, d: 0.05 }, { y: -0.12, z: -0.128, w: 0.085, d: 0.034 }, { y: -0.16, z: -0.135, w: 0.05, d: 0.02 }],
            { sides: n(18, 8), steps: near ? 3 : 1, color: () => hair });
    } else if (d.hairCut === 'tail') {
        m.addTube([[0, 0.1, -0.1], [0, 0.085, -0.15], [0.008, 0.0, -0.175], [0.012, -0.1, -0.17], [0.01, -0.15, -0.165]], 0.021, n(10), hair);
    }

    // ---------- what's on it ----------
    const hat = light(d.hatColor), black = light([24, 24, 28]);
    if (d.hat === 'helmet') {
        const C: Vec3Tuple = [0, 0.15, -0.008], R: Vec3Tuple = [0.119, 0.131, 0.144];
        m.shine = PLASTIC;
        const second = light(d.hatColor, 0.45);
        m.addSurface(near ? 18 : n(12, 5), near ? 36 : n(24, 9), (i, c) => {
            const t = 2.0 * i / (near ? 18 : n(12, 5)), a = c / (near ? 36 : n(24, 9)) * Math.PI * 2;
            return [C[0] + Math.sin(t) * Math.sin(a) * R[0], C[1] + Math.cos(t) * R[1], C[2] + Math.sin(t) * Math.cos(a) * R[2]];
        }, { wrap: true, color: () => hat });
        if (near) {
            // vents, the rubber edge, the dial at the back
            for (const x of [-0.055, -0.02, 0.02, 0.055]) for (const z of [0.035, -0.055]) {
                const y = C[1] + R[1] * Math.sqrt(1 - (x / R[0]) ** 2 - ((z - C[2]) / R[2]) ** 2);
                m.addEllipsoid([x, y - 0.0012, z], [0.0065, 0.0035, 0.027], { sides: 8, stacks: 5, color: black });
            }
            const edge: Vec3Tuple[] = [];
            for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2; edge.push([Math.sin(2) * Math.cos(a) * R[0], C[1] + Math.cos(2) * R[1], C[2] + Math.sin(2) * Math.sin(a) * R[2]]); }
            edge.push(edge[0]);
            m.addTube(edge, 0.0055, 5, black);
        }
        m.shine = WOOL;
        for (const s of [1, -1]) m.addEllipsoid([s * 0.099, 0.082, -0.01], [0.021, 0.037, 0.045], { sides: n(12), stacks: n(8, 4), color: second });
    } else if (d.hat === 'beanie') {
        m.shine = WOOL;
        shell([0.09, 0.122, 0.111], line(0.176, 0.152, 0.115), hat, near ? 0.018 : 0);
        // (the turned-up edge, and a bobble)
        const S = near ? 24 : n(16, 8), rim: Vec3Tuple[] = [];
        const low = line(0.184, 0.162, 0.126);
        for (let i = 0; i <= S; i++) {
            const a = i / S * Math.PI * 2, y = low(Math.PI - Math.abs(a - Math.PI)), r = Math.sqrt(Math.max(0.05, 1 - ((y - FACE[1] - 0.006) / 0.124) ** 2));
            rim.push([Math.sin(a) * 0.09 * r, y, FACE[2] - 0.008 + Math.cos(a) * 0.111 * r]);
        }
        m.addTube(rim, 0.013, near ? 7 : 5, light(d.hatColor, 0.8));
        m.addEllipsoid([0, 0.272, -0.004], [0.032, 0.03, 0.032], { sides: n(12), stacks: n(8, 4), color: d.trim ? trimOf(d) : hat });
    } else if (d.hat === 'cap') {
        m.shine = CLOTH;
        shell([0.088, 0.113, 0.109], line(0.18, 0.17, 0.155), hat);
        m.addEllipsoid([0, 0.183, 0.115], [0.068, 0.0085, 0.062], { sides: n(18, 8), stacks: 4, color: light(d.hatColor, 0.7) });
    } else if (d.hat === 'hood') {
        m.shine = CLOTH;
        m.plain = false;
        shell([0.108, 0.126, 0.132], line(0.196, 0.075, 0.0), hat, near ? 0.01 : 0);
        m.plain = true;
    }

    // goggles, or sunglasses
    const strip = (from: number, to: number, bottom: number, top: number, rx: number, rz: number, color: RGB, bulge = 0) => {
        const S = near ? 18 : n(12, 6);
        m.addSurface(near ? 3 : 1, S, (r, c) => {
            const a = from + (to - from) * c / S, v = r / (near ? 3 : 1), k = 1 + bulge * Math.sin(Math.PI * v) * Math.cos(a * 0.6);
            return [Math.sin(a) * rx * k, bottom + (top - bottom) * v, -0.005 + Math.cos(a) * rz * k];
        }, { facing: [0, 0, 1], color: () => color });
    };
    if (d.eyes === 'goggles') {
        const helmet = d.hat === 'helmet', out = helmet ? 0 : 0.03;
        m.shine = 60;
        strip(-1.32, 1.32, 0.092, 0.176, 0.126 - out, 0.15 - out * 0.9, black, 0.025);
        const S = near ? 24 : n(14, 7);
        m.addSurface(1, S, (r, c) => { const a = 1.25 + (Math.PI * 2 - 2.5) * c / S; return [Math.sin(a) * (0.124 - out), 0.108 + r * 0.046, -0.005 + Math.cos(a) * (0.151 - out)]; }, { facing: [0, 0, -1], color: () => black });
        m.shine = GLASS;
        strip(-1.18, 1.18, 0.099, 0.169, 0.1295 - out, 0.1575 - out * 0.9, light(d.lens ?? [40, 96, 140]), 0.035);
    } else if (d.eyes === 'sunglasses' && q > 0.2) {
        m.shine = GLASS;
        for (const s of [1, -1]) m.addSurface(3, 6, (r, c) => {
            const a = s * (0.09 + 0.62 * c / 6), v = r / 3;
            return [Math.sin(a) * 0.0885, 0.1325 + v * 0.034 - 0.004 * Math.abs(c / 6 - 0.4), 0.004 + Math.cos(a) * 0.0995 - 0.006 * (1 - v)];
        }, { facing: [0, 0, 1], color: () => black });
        m.shine = PLASTIC;
        m.addTube([[-0.011, 0.159, 0.103], [0, 0.161, 0.106], [0.011, 0.159, 0.103]], 0.0025, 5, black);
        for (const s of [1, -1]) m.addTube([[s * 0.057, 0.158, 0.082], [s * 0.079, 0.157, 0.03], [s * 0.082, 0.152, -0.01]], 0.0028, 4, black);
    }
    if (d.covered) {
        m.shine = WOOL;
        const g = light(d.scarf ?? [44, 48, 58]);
        m.addLoft([{ y: -0.03, w: 0.07, d: 0.075, z: 0.006 }, { y: 0.03, w: 0.071, d: 0.08, z: 0.014 }, { y: 0.065, w: 0.076, d: 0.092, z: 0.02 }, { y: 0.095, w: 0.0785, d: 0.0965, z: 0.02 }, { y: 0.112, w: 0.075, d: 0.093, z: 0.02 }],
            { sides: n(24, 9), steps: near ? 3 : 1, color: () => g });
    } else if (d.scarf) {
        m.shine = WOOL;
        const g = light(d.scarf);
        m.addLoft([{ y: -0.045, w: 0.095, d: 0.1, z: 0.004 }, { y: -0.015, w: 0.112, d: 0.118, z: 0.008 }, { y: 0.03, w: 0.112, d: 0.118, z: 0.01 }, { y: 0.062, w: 0.095, d: 0.102, z: 0.01 }, { y: 0.066, w: 0.07, d: 0.078, z: 0.01 }],
            { sides: n(22, 9), steps: near ? 3 : 1, color: () => g });
    }
}
const trimOf = (d: Dress) => light(d.trim!);

// ---------- HANDS ----------

function hand(m: MeshBuilder, d: Dress, side: number, q: number, n: (s: number, l?: number) => number) {
    const s = side, glove = d.gloves ? light(d.gloves) : light(d.skin);
    m.shine = d.gloves ? CLOTH : SKIN_SHINE;
    if (d.poles) {
        // (a fist round the pole's grip, 4 cm below the wrist)
        const fist = new MeshBuilder();
        fist.skin = m.skin; fist.plain = true; fist.shine = m.shine;
        if (q > 0.45) buildFist(fist, side);
        else {
            fist.addEllipsoid([s * 0.012, -0.016, 0.004], [0.04, 0.052, 0.045], { sides: n(12), stacks: n(8, 4) });
        }
        fist.paint(() => glove);
        m.append(fist, new pc.Mat4().setTranslate(0, -0.04, 0));
        m.shine = METAL;
        const L = -1.18;
        m.addBeam([0, 0.03, 0], [0, -0.14, 0], 0.017, light([30, 30, 34]), n(9, 4));
        m.addBeam([0, -0.14, 0], [0, L, 0], 0.0072, light(d.skiTrim ?? [140, 144, 150]), n(8, 4));
        if (q > 0.2) m.addEllipsoid([0, L + 0.08, 0], [0.042, 0.007, 0.042], { sides: n(12), stacks: 4, color: light([34, 34, 38]) });
        return;
    }
    // relaxed: the palm, the fingers a little curled, the thumb
    m.addEllipsoid([0, -0.045, 0.004], [0.019, 0.05, 0.04], { sides: n(12), stacks: n(8, 4), color: glove });
    if (q < 0.4) { m.addEllipsoid([-s * 0.004, -0.1, 0.012], [0.017, 0.045, 0.034], { sides: n(10), stacks: n(6, 4), color: glove }); return; }
    const fat = d.gloves ? 0.0115 : 0.0085;
    [[0.032, 0.085], [0.012, 0.094], [-0.008, 0.09], [-0.027, 0.074]].forEach(([z, l]) => {
        m.addTube([[0, -0.075, z], [-s * 0.004, -0.075 - l * 0.45, z * 1.02 + 0.004], [-s * 0.02, -0.075 - l * 0.85, z + 0.008], [-s * 0.028, -0.075 - l, z + 0.009]], fat, 7, glove);
        m.addEllipsoid([-s * 0.028, -0.075 - l, z + 0.009], [fat, fat, fat], { sides: 7, stacks: 4, color: glove });
    });
    m.addTube([[-s * 0.004, -0.02, 0.034], [-s * 0.012, -0.05, 0.056], [-s * 0.02, -0.082, 0.06]], fat * 1.15, 7, glove);
    m.addEllipsoid([-s * 0.02, -0.082, 0.06], [fat * 1.15, fat * 1.15, fat * 1.15], { sides: 7, stacks: 4, color: glove });
}

// ---------- FEET ----------

function foot(m: MeshBuilder, d: Dress, side: number, q: number, n: (s: number, l?: number) => number) {
    if (d.feet === 'shoes') {
        const shoe = light(d.bootColor ?? [58, 42, 32]), sole = light([30, 28, 26]);
        m.shine = 80;
        m.addLoft([{ y: 0, z: 0.045, w: 0.047, d: 0.142 }, { y: 0.028, z: 0.045, w: 0.05, d: 0.146 }], { sides: n(18, 8), steps: 1, power: 0.75, color: () => sole });
        m.addLoft([{ y: 0.026, z: 0.045, w: 0.047, d: 0.14 }, { y: 0.06, z: 0.04, w: 0.048, d: 0.13 }, { y: 0.09, z: 0.018, w: 0.046, d: 0.095 }, { y: 0.13, z: -0.006, w: 0.049, d: 0.066 }, { y: 0.24, z: -0.01, w: 0.055, d: 0.064 }],
            { sides: n(18, 8), steps: q > 0.4 ? 3 : 1, power: 0.85, color: () => shoe });
        return;
    }
    const boot = light(d.bootColor ?? [52, 55, 62]), metal = light([150, 154, 160]), black = light([26, 27, 31]);
    m.shine = PLASTIC;
    m.addRoundedBox([0, 0.046, 0.012], [0.108, 0.024, 0.322], 0.4, black);
    m.addLoft([{ y: 0.05, w: 0.056, d: 0.158, z: 0.012 }, { y: 0.09, w: 0.058, d: 0.15, z: 0.012 }, { y: 0.13, w: 0.058, d: 0.105, z: -0.008 }, { y: 0.19, w: 0.058, d: 0.086, z: -0.018 }],
        { sides: n(18, 8), steps: q > 0.4 ? 3 : 1, power: 0.75, color: () => boot });
    if (q > 0.3) {
        m.shine = METAL;
        for (const [y, z] of [[0.128, 0.088], [0.158, 0.066]]) m.addRoundedBox([side * 0.02, y, z], [0.06, 0.012, 0.016], 0.4, metal);
    }
    if (d.feet !== 'skis') return;
    // the ski: waisted, its tip turned up, a coloured top with a second
    // colour towards the ends, steel edges, a dark base
    const top = light(d.skis ?? [200, 40, 40]), second = light(d.skiTrim ?? [236, 236, 236]);
    m.shine = GLASS;
    const S = n(12, 8);
    m.addLoft([
        { y: 0.05, z: -0.76, w: 0.03, d: 0.006 }, { y: 0.032, z: -0.7, w: 0.05, d: 0.008 }, { y: 0.02, z: -0.58, w: 0.053, d: 0.0095 }, { y: 0.02, z: 0.0, w: 0.038, d: 0.0125 },
        { y: 0.02, z: 0.62, w: 0.056, d: 0.0095 }, { y: 0.036, z: 0.78, w: 0.055, d: 0.0075 }, { y: 0.07, z: 0.88, w: 0.04, d: 0.006 }, { y: 0.095, z: 0.925, w: 0.016, d: 0.004 }
    ], { axis: 'z', sides: S, steps: q > 0.4 ? 3 : 1, power: 0.35, color: (along, a) => {
        if (Math.sin(a) < 0.25) return black;
        const w = Math.abs(((along * 9) % 1) - 0.5);
        return along > 0.8 || along < 0.14 || along > 0.66 && w < 0.18 ? second : top;
    } });
    // the binding: a plate, the toe piece, the heel piece with its lever
    m.shine = PLASTIC;
    if (q > 0.25) {
        m.addRoundedBox([0, 0.036, 0], [0.064, 0.012, 0.5], 0.3, black);
        m.addRoundedBox([0, 0.055, 0.205], [0.07, 0.036, 0.075], 0.45, second);
        m.addRoundedBox([0, 0.062, -0.18], [0.062, 0.05, 0.085], 0.45, second);
        m.addRoundedBox([0, 0.094, -0.2], [0.03, 0.012, 0.07], 0.4, black);
    }
}

// ---------- POSES ----------

export interface Foot { x: number; y: number; z: number; pitch: number; yaw: number; roll: number }
export interface Hand { x: number; y: number; z: number; out: number; pole: Vec3Tuple | null }     // `out`: the elbow away from the body (0 behind .. 1 to its side)
export interface Pose {
    hips: Vec3Tuple;
    pelvis: Vec3Tuple;              // degrees: pitch (forward +), yaw (to their left +), roll (over to their right +)
    chest: Vec3Tuple;
    head: Vec3Tuple;
    feet: [Foot, Foot];             // the left one, the right one: the sole's middle
    hands: [Hand, Hand];            // the fist
    hem: number;                    // the back of the jacket pushed up (sitting)
}

export function standing(): Pose {
    return {
        hips: [0, HIP - 0.012, 0], pelvis: [0, 0, 0], chest: [3, 0, 0], head: [0, 0, 0],
        feet: [{ x: 0.12, y: 0, z: 0, pitch: 0, yaw: 5, roll: 0 }, { x: -0.12, y: 0, z: 0, pitch: 0, yaw: -5, roll: 0 }],
        hands: [{ x: 0.25, y: 0.93, z: 0.07, out: 0.35, pole: null }, { x: -0.25, y: 0.93, z: 0.07, out: 0.35, pole: null }],
        hem: 0
    };
}

export function copyPose(a: Pose, into: Pose) {
    for (let n = 0; n < 3; n++) { into.hips[n] = a.hips[n]; into.pelvis[n] = a.pelvis[n]; into.chest[n] = a.chest[n]; into.head[n] = a.head[n]; }
    a.feet.forEach((f, i) => Object.assign(into.feet[i], f));
    a.hands.forEach((h, i) => Object.assign(into.hands[i], h));
    into.hem = a.hem;
}

// Towards another pose
export function blend(p: Pose, to: Pose, k: number) {
    const mix = (a: number, b: number) => a + (b - a) * k;
    for (let n = 0; n < 3; n++) { p.hips[n] = mix(p.hips[n], to.hips[n]); p.pelvis[n] = mix(p.pelvis[n], to.pelvis[n]); p.chest[n] = mix(p.chest[n], to.chest[n]); p.head[n] = mix(p.head[n], to.head[n]); }
    for (const i of [0, 1]) {
        const f = p.feet[i], g = to.feet[i], h = p.hands[i], j = to.hands[i];
        f.x = mix(f.x, g.x); f.y = mix(f.y, g.y); f.z = mix(f.z, g.z); f.pitch = mix(f.pitch, g.pitch); f.yaw = mix(f.yaw, g.yaw); f.roll = mix(f.roll, g.roll);
        h.x = mix(h.x, j.x); h.y = mix(h.y, j.y); h.z = mix(h.z, j.z); h.out = mix(h.out, j.out);
        h.pole = h.pole && j.pole ? [mix(h.pole[0], j.pole[0]), mix(h.pole[1], j.pole[1]), mix(h.pole[2], j.pole[2])] : k > 0.5 ? j.pole : h.pole;
    }
    p.hem = mix(p.hem, to.hem);
}

const RAD = Math.PI / 180;
type V = [number, number, number];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const less = (a: V, b: V): V => { const k = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; return [a[0] - b[0] * k, a[1] - b[1] * k, a[2] - b[2] * k]; };

interface Frame { x: V; y: V; z: V }
// (turned: first rolled, then pitched, then round to the side)
function turned(pitch: number, yaw: number, roll: number): Frame {
    const p = pitch * RAD, w = yaw * RAD, r = roll * RAD;
    const cp = Math.cos(p), sp = Math.sin(p), cw = Math.cos(w), sw = Math.sin(w), cr = Math.cos(r), sr = Math.sin(r);
    const go = (x: number, y: number, z: number): V => {
        const x1 = x * cr - y * sr, y1 = x * sr + y * cr;
        const y2 = y1 * cp - z * sp, z2 = y1 * sp + z * cp;
        return [x1 * cw + z2 * sw, y2, -x1 * sw + z2 * cw];
    };
    return { x: go(1, 0, 0), y: go(0, 1, 0), z: go(0, 0, 1) };
}
const out = (o: V, f: Frame, x: number, y: number, z: number): V => [
    o[0] + f.x[0] * x + f.y[0] * y + f.z[0] * z, o[1] + f.x[1] * x + f.y[1] * y + f.z[1] * z, o[2] + f.x[2] * x + f.y[2] * y + f.z[2] * z];

// Where the middle joint of a limb is (and where its end gets to)
function reach(root: V, end: V, a: number, b: number, bendTo: V): { mid: V; end: V } {
    let d: V = [end[0] - root[0], end[1] - root[1], end[2] - root[2]];
    let l = Math.hypot(d[0], d[1], d[2]) || 1e-6;
    d = [d[0] / l, d[1] / l, d[2] / l];
    l = Math.max(Math.abs(a - b) + 0.02, Math.min(a + b - 0.002, l));
    const along = (a * a - b * b + l * l) / (2 * l), off = Math.sqrt(Math.max(0, a * a - along * along));
    const s = unit(less(bendTo, d));
    return {
        mid: [root[0] + d[0] * along + s[0] * off, root[1] + d[1] * along + s[1] * off, root[2] + d[2] * along + s[2] * off],
        end: [root[0] + d[0] * l, root[1] + d[1] * l, root[2] + d[2] * l]
    };
}
// (a frame from the way its y goes and roughly where its x points)
function framed(y: V, x: V): Frame {
    const u = unit(y), z = unit(cross(x, u));
    return { x: cross(u, z), y: u, z };
}

// `put(bone, place, frame)` is called for every joint
export function solve(p: Pose, put: (bone: number, at: V, f: Frame) => void) {
    const pelvis = turned(p.pelvis[0], p.pelvis[1], p.pelvis[2]), chest = turned(p.chest[0], p.chest[1], p.chest[2]);
    const hips = p.hips as V;
    put(BONE.PELVIS, hips, pelvis);
    const spine = out(hips, pelvis, 0, M.spineAbovePelvis, 0);
    put(BONE.SPINE, spine, chest);
    put(BONE.HEM, out(hips, pelvis, 0, p.hem, p.hem * 0.15), pelvis);
    put(HEAD, out(spine, chest, 0, 0.53, 0), turned(p.head[0], p.head[1], p.head[2]));
    for (const i of [0, 1]) {
        const s = i ? -1 : 1, F = p.feet[i];
        const boot = turned(F.pitch, F.yaw, F.roll);
        const ankle = out([F.x, F.y, F.z], boot, 0, M.ankleHeight, 0), hip = out(hips, pelvis, s * M.footSpacing, 0, 0);
        // (the knee goes where the toes and the hips point)
        const to: V = [boot.z[0] + pelvis.z[0] + pelvis.x[0] * s * 0.12, boot.z[1] + pelvis.z[1] + 0.2, boot.z[2] + pelvis.z[2]];
        const leg = reach(hip, ankle, M.thighLength, M.shinLength, to);
        const side: V = unit([boot.x[0] + pelvis.x[0], boot.x[1] + pelvis.x[1], boot.x[2] + pelvis.x[2]]);
        put(i ? BONE.SHIN_R : BONE.SHIN_L, leg.end, framed([leg.mid[0] - leg.end[0], leg.mid[1] - leg.end[1], leg.mid[2] - leg.end[2]], side));
        put(i ? BONE.THIGH_R : BONE.THIGH_L, leg.mid, framed([hip[0] - leg.mid[0], hip[1] - leg.mid[1], hip[2] - leg.mid[2]], side));
        put(i ? FOOT_R : FOOT_L, out(leg.end, boot, 0, -M.ankleHeight, 0), boot);

        const H = p.hands[i], shoulder = out(spine, chest, s * M.shoulderWidth, M.shoulderHeight, 0);
        const elbowTo: V = [chest.x[0] * s * H.out - chest.z[0] * (1 - H.out) * 0.8, chest.x[1] * s * H.out - chest.z[1] * (1 - H.out) * 0.8 - 0.45, chest.x[2] * s * H.out - chest.z[2] * (1 - H.out) * 0.8];
        const arm = reach(shoulder, [H.x, H.y, H.z], M.upperArmLength, FOREARM + 0.04, elbowTo);
        const upY: V = unit([shoulder[0] - arm.mid[0], shoulder[1] - arm.mid[1], shoulder[2] - arm.mid[2]]);
        const foreY: V = unit([arm.mid[0] - arm.end[0], arm.mid[1] - arm.end[1], arm.mid[2] - arm.end[2]]);
        // (the elbow's hinge: square to both, however little it's bent)
        let hinge = cross(upY, [-foreY[0], -foreY[1], -foreY[2]]);
        const bent = Math.hypot(hinge[0], hinge[1], hinge[2]);
        const side2 = chest.x, k = Math.min(1, bent / 0.25);
        hinge = unit([hinge[0] * k + side2[0] * (1 - k), hinge[1] * k + side2[1] * (1 - k), hinge[2] * k + side2[2] * (1 - k)]);
        put(i ? BONE.UPPER_R : BONE.UPPER_L, shoulder, framed(upY, hinge));
        const fore = framed(foreY, hinge);
        put(i ? BONE.FORE_R : BONE.FORE_L, arm.mid, fore);
        const wrist = out(arm.end, fore, 0, 0.04, 0);
        if (H.pole) {
            // the fist round the pole, wherever that points
            const y = unit([-H.pole[0], -H.pole[1], -H.pole[2]]);
            const ahead = less([-foreY[0] + chest.z[0] * 0.4, -foreY[1] + chest.z[1] * 0.4, -foreY[2] + chest.z[2] * 0.4], y);
            const f = framed(y, cross(y, unit(ahead)));
            put(i ? HAND_R : HAND_L, out(arm.end, f, 0, 0.04, 0), f);
        } else put(i ? HAND_R : HAND_L, wrist, fore);
    }
}

// As matrices, from where each joint was built to where it is
export function bonesOf(p: Pose): pc.Mat4[] {
    const bones = Array.from({ length: BONES }, () => new pc.Mat4());
    solve(p, (bone, at, f) => {
        const b = BIND[bone];
        const o = out(at, f, -b[0], -b[1], -b[2]);
        bones[bone].set([f.x[0], f.x[1], f.x[2], 0, f.y[0], f.y[1], f.y[2], 0, f.z[0], f.z[1], f.z[2], 0, o[0], o[1], o[2], 1]);
    });
    return bones;
}

export function buildPosed(d: Dress, pose: Pose, q: number): MeshBuilder {
    return buildBody(d, q).posed(bonesOf(pose));
}

// ---------- SOME POSES ----------

// Skiing: `lean` how far the body is over in the turn (degrees, + to
// their right), `crouch` 0..1. The body itself is tilted by whoever
// places it; here the legs answer: the inside one bends, the hips go
// into the turn, the shoulders stay level
export function skiing(lean: number, crouch: number, into = standing()): Pose {
    const k = lean / 35, a = Math.abs(k);
    const down = 0.1 + 0.16 * crouch + 0.05 * a;
    into.hips[0] = -0.05 * k; into.hips[1] = HIP - down; into.hips[2] = -0.06 - 0.1 * crouch;
    into.pelvis[0] = 12 + 14 * crouch; into.pelvis[1] = 6 * k; into.pelvis[2] = -4 * k;
    into.chest[0] = 24 + 20 * crouch; into.chest[1] = 9 * k; into.chest[2] = -lean * 0.42;
    into.head[0] = 2; into.head[1] = -7 * k; into.head[2] = -lean * 0.55;
    for (const i of [0, 1]) {
        const s = i ? -1 : 1, f = into.feet[i], h = into.hands[i], inside = -s * k;       // (+: this is the inner leg)
        f.x = s * (0.13 + 0.02 * a); f.z = 0.05 * inside; f.pitch = 0; f.yaw = 0; f.roll = lean * 0.3;
        // (the slope under them, seen from the leaning body)
        f.y = s * 0.13 * Math.tan(Math.max(-30, Math.min(30, lean)) * RAD) * -1;
        h.x = s * (0.33 + 0.03 * a); h.y = 1.0 - down * 0.8 + 0.05 * inside; h.z = 0.37 + 0.06 * inside + 0.05 * crouch; h.out = 0.75;
        h.pole = [s * 0.1, -0.78, -0.62];
    }
    into.hem = 0;
    return into;
}

// Standing on skis: leaning on the poles a little
export function waiting(into = standing()): Pose {
    into.hips[1] = HIP - 0.035; into.hips[2] = -0.01;
    into.pelvis[0] = 5; into.chest[0] = 12;
    for (const i of [0, 1]) {
        const s = i ? -1 : 1, f = into.feet[i], h = into.hands[i];
        f.x = s * 0.13; f.yaw = 0;
        h.x = s * 0.34; h.y = 1.12; h.z = 0.3; h.out = 0.7; h.pole = [s * 0.03, -1, 0.05];
    }
    return into;
}

// Sitting: 'chair' on a chairlift, the feet (and skis) hanging; 'bench'
// at a table or in a cabin, the feet on the floor. The seat is at `SEAT`
export const SEAT = 0.86;
export function sitting(kind: 'chair' | 'bench', hands: 'thighs' | 'table' | 'drink' = 'thighs', into = standing()): Pose {
    const y = SEAT + 0.1;
    into.hips[0] = 0; into.hips[1] = y; into.hips[2] = 0;
    into.pelvis[0] = -8; into.chest[0] = hands === 'table' ? 12 : 2; into.head[0] = 2;
    into.hem = 0.19;
    for (const i of [0, 1]) {
        const s = i ? -1 : 1, f = into.feet[i], h = into.hands[i];
        f.x = s * (kind === 'chair' ? 0.11 : 0.13); f.y = y - (kind === 'chair' ? 0.62 : 0.555); f.z = kind === 'chair' ? 0.42 : 0.44;
        f.pitch = kind === 'chair' ? 6 : 0; f.yaw = kind === 'chair' ? 0 : s * 6; f.roll = 0;
        h.x = s * 0.17; h.y = y + 0.13; h.z = 0.36; h.out = 0.45; h.pole = kind === 'chair' ? [s * 0.05, -0.55, 0.84] : null;
        if (hands === 'table') { h.x = s * 0.15; h.y = y + 0.22; h.z = 0.42; }
        if (hands === 'drink' && i) { h.x = -0.1; h.y = y + 0.42; h.z = 0.3; h.out = 0.8; }
    }
    return into;
}

// Walking: `phase` in radians (once round = two steps), `pace` 0 standing
// .. 1 a normal walk. The foot on the ground goes back as fast as the
// person goes on (STRIDE metres each time round)
export const STRIDE = 1.3;
export function walking(phase: number, pace: number, into = standing()): Pose {
    const a = 0.325 * pace;
    into.hips[0] = 0; into.hips[1] = HIP - 0.012 - 0.03 * pace + 0.018 * pace * Math.cos(phase * 2); into.hips[2] = 0;
    into.pelvis[0] = 2 * pace; into.pelvis[1] = -5 * pace * Math.cos(phase); into.pelvis[2] = 2 * pace * Math.sin(phase);
    into.chest[0] = 3 + 2 * pace; into.chest[1] = 7 * pace * Math.cos(phase); into.chest[2] = 0;
    into.head[0] = 0; into.head[1] = 0; into.head[2] = 0; into.hem = 0;
    for (const i of [0, 1]) {
        const s = i ? -1 : 1, f = into.feet[i], h = into.hands[i];
        const u = ((phase / (Math.PI * 2) + (i ? 0.5 : 0)) % 1 + 1) % 1;
        f.x = s * (0.12 - 0.03 * pace); f.yaw = s * 5; f.roll = 0;
        if (u < 0.5) {
            // on the ground: the heel first, then flat, then up on the toes
            const t = u / 0.5, heel = Math.max(0, (t - 0.7) / 0.3);
            f.z = a * (1 - 2 * t); f.y = 0.05 * heel * pace; f.pitch = pace * (-14 * Math.max(0, 1 - t / 0.2) + 24 * heel);
        } else {
            const t = (u - 0.5) / 0.5, go = t * t * (3 - 2 * t);
            f.z = a * (2 * go - 1); f.y = pace * (0.05 * (1 - t) + 0.085 * Math.sin(Math.PI * t)); f.pitch = pace * (34 * (1 - t) * (1 - t) - 14 * t * t);
        }
        const swing = -Math.cos(phase + (i ? Math.PI : 0)) * pace;
        h.x = s * (0.25 - 0.02 * Math.max(0, swing)); h.y = 0.93 + 0.05 * Math.max(0, swing); h.z = 0.07 + 0.2 * swing; h.out = 0.35; h.pole = null;
    }
    return into;
}

// ...with the skis on the right shoulder (Dress.carry): that hand on them
export function carrying(into: Pose): Pose {
    const h = into.hands[1];
    h.x = -0.2; h.y = 1.4; h.z = 0.36; h.out = 0.7; h.pole = null;
    into.chest[1] *= 0.4; into.head[2] = -3;
    return into;
}

// Watching a race. `wild` 0 clapping .. 1 arms up, waving, jumping
export function cheering(t: number, wild: number, bell: boolean, jumper: boolean, into = standing()): Pose {
    const jump = jumper ? Math.max(0, Math.sin(t * 6.5)) * 0.16 * wild : 0, dip = jumper ? Math.max(0, -Math.sin(t * 6.5)) * 0.09 * wild : 0;
    into.hips[1] = HIP - 0.012 + jump - dip; into.hips[2] = -dip * 0.4;
    into.pelvis[0] = 90 * dip; into.chest[0] = 3 + 110 * dip - 5 * wild; into.chest[2] = 4 * wild * Math.sin(t * 3.2); into.head[0] = -4 * wild;
    const clap = 0.035 + 0.075 * (0.5 + 0.5 * Math.sin(t * 9));
    for (const i of [0, 1]) {
        const s = i ? -1 : 1, f = into.feet[i], h = into.hands[i];
        f.y = jump; f.pitch = jump * 130; f.x = s * 0.13;
        const wave = Math.sin(t * (bell && i ? 14 : 5.5) + i * 1.3);
        h.x = s * (clap * (1 - wild) + (0.3 + 0.08 * wave) * wild);
        h.y = 1.24 * (1 - wild) + ((bell && i ? 1.72 : 1.88) + 0.05 * wave) * wild + jump - dip;
        h.z = 0.36 * (1 - wild) + (0.14 + 0.07 * wave) * wild; h.out = 0.8; h.pole = null;
    }
    return into;
}

// Knocked over (whoever places them lays them on their side): an arm out
// to catch it, the knees up a little, never twice the same (`n`)
export function fallen(n: number, into = standing()): Pose {
    const r = (k: number) => { const x = Math.sin(n * 12.99 + k * 78.2) * 43758.5; return x - Math.floor(x); };
    into.hips[1] = HIP - 0.05; into.pelvis[0] = 10 + 20 * r(1); into.pelvis[1] = 20 * (r(2) - 0.5);
    into.chest[0] = 20 + 25 * r(3); into.chest[1] = 40 * (r(4) - 0.5); into.head[0] = 10 + 15 * r(5); into.head[1] = 30 * (r(6) - 0.5);
    for (const i of [0, 1]) {
        const s = i ? -1 : 1, f = into.feet[i], h = into.hands[i];
        f.x = s * 0.15; f.y = 0.08 + 0.25 * r(7 + i); f.z = 0.05 + 0.35 * r(9 + i) - 0.12; f.pitch = 25 * (r(11 + i) - 0.3); f.yaw = s * 8;
        h.x = s * (0.3 + 0.15 * r(13 + i)); h.y = 1.2 + 0.5 * r(15 + i); h.z = 0.1 + 0.35 * r(17 + i); h.out = 0.7;
        h.pole = h.pole && [s * 0.5, -0.6, -0.6];
    }
    return into;
}
