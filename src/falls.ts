import * as pc from 'playcanvas';
import { player } from './player';
import { slopeAlong, surfaceHeight, drawnLift, rockDrop } from './world/ground';

// --------------------------------------------------
// FALLS: A RAGDOLL
//
// In a crash nobody plays a film back: the body becomes a doll of 22
// points (hips, knees, ankles, shoulders, elbows, hands, head, the tips
// and tails of the skis, the ends of the poles) that fall by themselves.
// Each has its own weight and its own speed; what joins them is
//   - bones: two points that stay a fixed distance apart
//   - joints that only go so far: knees and elbows bend one way, a leg
//     doesn't swing up through the back, an arm not through the chest
//   - the snow: whatever touches it stops there, rubs along it and is
//     knocked about by its bumps
// So no two falls are the same.
//
// And you're not a sack: a person who falls tenses up. The muscles hold
// the body together (brace: knees and elbows a little bent, the arms near
// you) and stop the limbs swinging (settle), so you go down once, and then
// lie and slide, the arms and legs only giving a little.
//
// The fall starts from exactly how you were that moment. How you lost it
// only says which way you're thrown (over the tips, onto your back, down
// on your side, off a tree); the rest follows by itself. (And no
// cartwheels: people who fall skiing go down, and slide.)
//
// Getting up, the muscles take over again: first the skis (or boots) go
// back under you, then the hips over them, then the rest of you.
//
// An avalanche (player.swept) tumbles you like this too when you were on
// foot; the only fall there is on foot.
// --------------------------------------------------

export type FallKind = 'front' | 'back' | 'side' | 'hit';
export type FallCause = '' | 'landing' | 'hit' | 'rocks' | 'rail' | 'mogul' | 'avalanche';

// The parts of the skier that move (built in skier.ts)
export interface Rig {
    skier: pc.Entity; lowerBody: pc.Entity; upperBody: pc.Entity;
    pelvis: pc.Entity; spine: pc.Entity; neck: pc.Entity;
    legs: { side: number; foot: pc.Entity; ankle: pc.Entity; knee: pc.Entity }[];
    arms: { side: number; shoulder: pc.Entity; elbow: pc.Entity; pole: pc.Entity }[];
    footSpacing: number; ankleHeight: number; shin: number; thigh: number;
    shoulderHeight: number; shoulderWidth: number; neckHeight: number; spineUp: number; upperArm: number; foreArm: number;
}

// For the snow, the sound and the camera
export const fall = {
    active: false,
    kind: 'front' as FallKind,
    impact: 0,                      // this frame the body hits the snow: how hard (0..1.6; 0 = not now)
    down: 0,                        // 0..1 lying in the snow
    touching: false,                // the trunk (hips, belly, chest or head) is on the snow
    x: 0, z: 0,                     // the middle of it
    wide: 0.4,                      // how wide you lie there, across the way you slide (half of it, m)
    big: false                      // a really big one
};

const BIG = 17;                     // m/s: crash this fast and time slows for a moment
const SLOW = 0.42;                  // ...for this long (real seconds)
const HIP = 0.9;                    // the hips, up the body from its origin
const G = 9.81;
const RAD = Math.PI / 180;

export interface Stance { flip: number; turned: number; lean: number; uphillLeft: boolean }

let lastKind: FallKind = 'side';
let shown: Float32Array | null = null;
let clock = 0;                      // seconds since you lost it
let landedAt = -1;                  // ...when the body hit the snow
let rise = 0;                       // 0 lying .. 1 up again
let crashWas = 0;
let startSpeed = 0;

function wrap(a: number): number {
    return ((a + 180) % 360 + 360) % 360 - 180;
}
function ease(t: number): number {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
}
function ground(x: number, z: number): number {
    return surfaceHeight(x, z) + drawnLift(x, z) - rockDrop(x, z);
}

// ---------- A NEW FALL ----------

function choose(stance: Stance): FallKind {
    const cause = player.fallCause;
    if (cause === 'hit') return 'hit';
    // (coming down from a trick: the way round you were)
    if (cause === 'landing') {
        const flip = wrap(stance.flip), turned = Math.abs(wrap(stance.turned));
        if (flip > 25) return 'front';
        if (flip < -25) return 'back';
        if (turned > 45 && turned < 135) return 'side';
        // (backwards: over the tails, or straight onto your back)
        if (turned >= 135) return Math.random() < 0.6 ? 'back' : 'side';
        return pick([['front', 0.5], ['back', 0.5]]);
    }
    if (cause === 'mogul' || cause === 'rocks') return pick([['front', 0.7], ['side', 0.3]]);
    if (cause === 'rail') return pick([['side', 0.65], ['back', 0.35]]);
    // (over on an edge: it lets go)
    if (Math.abs(stance.lean) > 14) return 'side';
    return pick([['front', 0.5], ['side', 0.3], ['back', 0.2]]);
}

// (one of these, but not the same as last time if it can be helped)
function pick(options: [FallKind, number][]): FallKind {
    const others = options.filter(o => o[0] !== lastKind);
    const list = others.length ? others : options;
    let r = Math.random() * list.reduce((sum, o) => sum + o[1], 0);
    for (const [kind, share] of list) if ((r -= share) <= 0) return kind;
    return list[0][0];
}

// ---------- THE DOLL ----------
// Its points: L is the body's left. (W the small of the back, F the
// belly, C the breastbone: they give the hips and the chest a front)

const HIP_L = 0, HIP_R = 1, W = 2, F = 3, SH_L = 4, SH_R = 5, C = 6, HEAD = 7;
const KNEE = 8, ANKLE = 10, TIP = 12, TAIL = 14, ELBOW = 16, HAND = 18, POLE = 20;      // (+0 left, +1 right)
const COUNT = 22;

// how thick the body is there (m), and how easily it's moved (1 / weight)
const THICK = [0.12, 0.12, 0.11, 0.03, 0.095, 0.095, 0.05, 0.14, 0.075, 0.075, 0.075, 0.075, -0.03, -0.03, -0.03, -0.03, 0.055, 0.055, 0.05, 0.05, 0.01, 0.01];
const LIGHT = [0.35, 0.35, 0.3, 0.5, 0.4, 0.4, 0.4, 0.75, 0.7, 0.7, 0.8, 0.8, 1.6, 1.6, 1.6, 1.6, 1.3, 1.3, 1.7, 1.7, 7, 7];

const X = new Float64Array(COUNT * 3), V = new Float64Array(COUNT * 3), OLD = new Float64Array(COUNT * 3);
const START = new Float64Array(COUNT * 3), SNOW = new Float64Array(COUNT), PUSHED = new Float64Array(COUNT);
const GOAL = new Float64Array(COUNT * 3);           // where each would be standing up again

// Two points held between `min` and `max` apart
interface Bone { a: number; b: number; min: number; max: number; firm: number }
let bones: Bone[] = [];
let withSkis = true;

// The points as the joints are now
const v = new pc.Vec3(), v2 = new pc.Vec3();
function read(rig: Rig, into: Float64Array, skis: boolean) {
    const put = (k: number, e: pc.Entity, x: number, y: number, z: number) => {
        e.getWorldTransform().transformPoint(v.set(x, y, z), v2);
        into[k * 3] = v2.x; into[k * 3 + 1] = v2.y; into[k * 3 + 2] = v2.z;
    };
    put(HIP_L, rig.upperBody, rig.footSpacing, 0, 0);
    put(HIP_R, rig.upperBody, -rig.footSpacing, 0, 0);
    put(W, rig.upperBody, 0, rig.spineUp, 0);
    put(F, rig.upperBody, 0, 0.02, 0.12);
    put(SH_L, rig.spine, rig.shoulderWidth, rig.shoulderHeight, 0);
    put(SH_R, rig.spine, -rig.shoulderWidth, rig.shoulderHeight, 0);
    put(C, rig.spine, 0, rig.shoulderHeight - 0.14, 0.13);
    put(HEAD, rig.neck, 0, 0.13, 0.01);
    for (const leg of rig.legs) {
        const o = leg.side > 0 ? 0 : 1;
        put(KNEE + o, leg.knee, 0, 0, 0);
        put(ANKLE + o, leg.foot, 0, rig.ankleHeight, 0);
        put(TIP + o, leg.foot, 0, 0.02, skis ? 0.88 : 0.2);
        put(TAIL + o, leg.foot, 0, 0.02, skis ? -0.72 : -0.13);
    }
    for (const arm of rig.arms) {
        const o = arm.side > 0 ? 0 : 1;
        put(ELBOW + o, arm.elbow, 0, 0, 0);
        put(HAND + o, arm.pole, 0, 0, 0);
        put(POLE + o, arm.pole, 0, -1.1, 0);
    }
}

function assemble(rig: Rig, skis: boolean) {
    withSkis = skis;
    bones = [];
    const rigid = (list: [number, number, number, number][]) => {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
            const p = list[i], q = list[j], d = Math.hypot(p[1] - q[1], p[2] - q[2], p[3] - q[3]);
            bones.push({ a: p[0], b: q[0], min: d, max: d, firm: 1 });
        }
    };
    const range = (a: number, b: number, min: number, max: number, firm = 1) => bones.push({ a, b, min, max, firm });
    const f = rig.footSpacing, s = rig.shoulderWidth, h = rig.shoulderHeight, up = rig.spineUp;
    rigid([[HIP_L, f, 0, 0], [HIP_R, -f, 0, 0], [W, 0, up, 0], [F, 0, 0.02, 0.12]]);
    rigid([[SH_L, s, h, 0], [SH_R, -s, h, 0], [W, 0, 0, 0], [C, 0, h - 0.14, 0.13]]);
    // the back bends and twists, only so far (further forward than back)
    const straight = Math.hypot(s - f, h + up), across = Math.hypot(s + f, h + up);
    for (const [hip, near, far] of [[HIP_L, SH_L, SH_R], [HIP_R, SH_R, SH_L]]) {
        range(hip, near, straight * 0.86, straight * 1.03, 0.5);
        range(hip, far, across * 0.87, across * 1.04, 0.5);
    }
    range(F, C, 0.17, Math.hypot(0.01, h - 0.14 + up - 0.02) * 1.12, 0.5);
    // the head on its neck
    const n = rig.neckHeight + 0.13;
    range(HEAD, W, n * 0.88, n * 1.0, 0.7);
    for (const sh of [SH_L, SH_R]) range(HEAD, sh, 0.21, 0.36, 0.7);
    range(HEAD, C, 0.27, 0.42, 0.7);
    const toe = skis ? 0.88 : 0.2, heel = skis ? 0.72 : 0.13, sole = rig.ankleHeight - 0.02;
    // (a ski boot holds the shin, leaning forward a little; it gives a bit)
    const lean = 13 * RAD, kneeY = sole + rig.shin * Math.cos(lean), kneeZ = rig.shin * Math.sin(lean);
    for (const o of [0, 1]) {
        range(HIP_L + o, KNEE + o, rig.thigh, rig.thigh);
        range(KNEE + o, ANKLE + o, rig.shin, rig.shin);
        range(HIP_L + o, ANKLE + o, 0.33, (rig.thigh + rig.shin) * 0.995);
        const front = Math.hypot(sole, toe), rear = Math.hypot(sole, heel);
        range(ANKLE + o, TIP + o, front, front);
        range(ANKLE + o, TAIL + o, rear, rear);
        range(TIP + o, TAIL + o, toe + heel, toe + heel);
        const kneeTip = Math.hypot(kneeY, toe - kneeZ), kneeTail = Math.hypot(kneeY, heel + kneeZ);
        range(KNEE + o, TIP + o, kneeTip * 0.96, kneeTip * 1.04, 0.6);
        range(KNEE + o, TAIL + o, kneeTail * 0.96, kneeTail * 1.05, 0.6);
        range(SH_L + o, ELBOW + o, rig.upperArm, rig.upperArm);
        range(ELBOW + o, HAND + o, rig.foreArm + 0.04, rig.foreArm + 0.04);
        range(SH_L + o, HAND + o, 0.2, (rig.upperArm + rig.foreArm + 0.04) * 0.99);
        range(HAND + o, POLE + o, 1.1, 1.1);
        // (the thigh against the belly, the hand not through the head)
        range(KNEE + o, C, 0.2, 9, 0.6);
        range(HAND + o, HEAD, 0.21, 9, 0.6);
    }
    // the two legs: side by side, not through each other, no splits
    range(KNEE, KNEE + 1, 0.15, 0.62, 0.6);
    range(ANKLE, ANKLE + 1, 0.17, 0.85, 0.6);
    range(TIP, TIP + 1, 0.12, skis ? 1.25 : 0.9, 0.5);
    range(TAIL, TAIL + 1, 0.12, skis ? 1.25 : 0.9, 0.5);
    // the muscles: softly towards how you hold yourself when you fall
    const brace = (a: number, b: number, d: number, firm: number) => range(a, b, d, d, firm);
    for (const o of [0, 1]) {
        brace(HIP_L + o, ANKLE + o, (rig.thigh + rig.shin) * 0.88, 0.012);
        brace(KNEE + o, C, 0.72, 0.008);
        brace(SH_L + o, HAND + o, (rig.upperArm + rig.foreArm) * 0.8, 0.012);
        brace(HAND + o, C, 0.42, 0.006);
    }
    brace(KNEE, KNEE + 1, 0.27, 0.01);
    brace(TIP, TIP + 1, skis ? 0.4 : 0.26, 0.004);
    brace(TAIL, TAIL + 1, skis ? 0.36 : 0.24, 0.004);
}

// ---------- A NEW FALL: WHICH WAY YOU'RE THROWN ----------

const between = (a: number, b: number) => a + Math.random() * (b - a);

function begin(rig: Rig, stance: Stance, skis: boolean) {
    const kind = lastKind = fall.kind = choose(stance);
    fall.active = true;
    fall.impact = 0;
    clock = 0;
    landedAt = -1;
    rise = 0;
    fresh = true;
    startSpeed = Math.max(player.speed, player.crashSpeed);
    fall.big = startSpeed >= BIG;
    // (from how you were seen last)
    if (shown) mix(shown, 1);
    read(rig, X, skis);
    assemble(rig, skis);

    const h = player.heading * RAD, fx = Math.sin(h), fz = Math.cos(h);
    const climb = slopeAlong(player.x, player.z, fx, fz);
    const side = Math.abs(stance.lean) > 8 ? Math.sign(stance.lean) : stance.uphillLeft ? -1 : 1;
    // the turn it starts with (radians a second), round an axis lying
    // across the way you go (over forwards +) and one along it (over to
    // the right +), and how far it's off that: never twice the same
    const hard = Math.min(1, startSpeed / 20);
    let pitch = 0, roll = 0, turn = between(-1, 1) * (0.4 + 0.5 * hard), hop = 0;
    if (kind === 'front') { pitch = between(2.3, 2.9) + 0.6 * hard; roll = between(-0.8, 0.8); hop = between(0.1, 0.4) + 0.4 * hard; }
    if (kind === 'back') { pitch = -between(2.0, 2.7) - 0.4 * hard; roll = between(-0.8, 0.8); hop = between(0, 0.2) + 0.2 * hard; }
    if (kind === 'side') { roll = side * (between(2.1, 2.7) + 0.5 * hard); pitch = between(-0.5, 0.7); hop = between(0, 0.15); }
    if (kind === 'hit') { pitch = -between(1.8, 2.6); roll = between(-1, 1); hop = between(0.2, 0.6); }
    if (player.fallCause === 'landing') hop *= 0.3;
    const ax = fz * pitch + fx * roll, az = -fx * pitch + fz * roll, ay = turn;
    // (round the boots, that are held by the snow; off a tree, round the middle)
    const px = kind === 'hit' ? player.x : (X[ANKLE * 3] + X[ANKLE * 3 + 3]) / 2, pz = kind === 'hit' ? player.z : (X[ANKLE * 3 + 2] + X[ANKLE * 3 + 5]) / 2;
    const py = kind === 'hit' ? X[W * 3 + 1] : (X[ANKLE * 3 + 1] + X[ANKLE * 3 + 4]) / 2 + (kind === 'back' ? 0.5 : 0.1);
    for (let k = 0; k < COUNT; k++) {
        const rx = X[k * 3] - px, ry = X[k * 3 + 1] - py, rz = X[k * 3 + 2] - pz;
        const limb = k >= KNEE && k < TIP || k >= ELBOW && k < POLE ? 1 : k < HEAD ? 0.2 : 0.4;
        const loose = limb * (0.25 + 0.4 * hard);
        V[k * 3] = fx * player.speed + ay * rz - az * ry + between(-1, 1) * loose;
        V[k * 3 + 1] = climb * player.speed + az * rx - ax * rz + hop + between(-0.6, 1) * loose;
        V[k * 3 + 2] = fz * player.speed + ax * ry - ay * rx + between(-1, 1) * loose;
    }
    // (arms fly up as the feet go from under you)
    for (const o of [0, 1]) V[(HAND + o) * 3 + 1] += between(0.4, 1.4) * (kind === 'back' || kind === 'hit' ? 1.3 : 0.7);
}

// ---------- HOW IT MOVES ----------

function push(k: number, x: number, y: number, z: number, amount: number) {
    X[k * 3] += x * amount; X[k * 3 + 1] += y * amount; X[k * 3 + 2] += z * amount;
}
// Moves a point away from another it hangs on, which goes the other way
// (each by its weight: a joint can't lift or turn the body by itself)
function bend(k: number, on: number, x: number, y: number, z: number, amount: number) {
    const share = amount / (LIGHT[k] + LIGHT[on]);
    push(k, x, y, z, share * LIGHT[k]);
    push(on, x, y, z, -share * LIGHT[on]);
}
function hold(b: Bone) {
    const i = b.a * 3, j = b.b * 3;
    const dx = X[j] - X[i], dy = X[j + 1] - X[i + 1], dz = X[j + 2] - X[i + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    const off = d < b.min ? d - b.min : d > b.max ? d - b.max : 0;
    if (off === 0) return;
    const wa = LIGHT[b.a], wb = LIGHT[b.b], s = off / d * b.firm / (wa + wb);
    X[i] += dx * s * wa; X[i + 1] += dy * s * wa; X[i + 2] += dz * s * wa;
    X[j] -= dx * s * wb; X[j + 1] -= dy * s * wb; X[j + 2] -= dz * s * wb;
}

// The way the hips (or the chest) face: x to the body's left, y up it, z ahead
type Axes = Float64Array;
const hipsAt = new Float64Array(9), chestAt = new Float64Array(9);
function axes(out: Axes, left: number, right: number, ux: number, uy: number, uz: number) {
    let xx = X[left * 3] - X[right * 3], xy = X[left * 3 + 1] - X[right * 3 + 1], xz = X[left * 3 + 2] - X[right * 3 + 2];
    let l = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
    xx /= l; xy /= l; xz /= l;
    let zx = xy * uz - xz * uy, zy = xz * ux - xx * uz, zz = xx * uy - xy * ux;
    l = Math.sqrt(zx * zx + zy * zy + zz * zz) || 1;
    zx /= l; zy /= l; zz /= l;
    out[0] = xx; out[1] = xy; out[2] = xz;
    out[3] = zy * xz - zz * xy; out[4] = zz * xx - zx * xz; out[5] = zx * xy - zy * xx;
    out[6] = zx; out[7] = zy; out[8] = zz;
}
function facing() {
    // (the belly and the breastbone say which way is front)
    const mx = (X[0] + X[3]) / 2, my = (X[1] + X[4]) / 2, mz = (X[2] + X[5]) / 2;
    front(hipsAt, HIP_L, HIP_R, X[F * 3] - mx, X[F * 3 + 1] - my, X[F * 3 + 2] - mz, 0.02, 0.12);
    const sx = (X[SH_L * 3] + X[SH_R * 3]) / 2, sy = (X[SH_L * 3 + 1] + X[SH_R * 3 + 1]) / 2, sz = (X[SH_L * 3 + 2] + X[SH_R * 3 + 2]) / 2;
    axes(chestAt, SH_L, SH_R, sx - X[W * 3], sy - X[W * 3 + 1], sz - X[W * 3 + 2]);
}
// (`dx, dy, dz` leads to a point `up` above and `out` in front)
function front(o: Axes, left: number, right: number, dx: number, dy: number, dz: number, up: number, out: number) {
    let xx = X[left * 3] - X[right * 3], xy = X[left * 3 + 1] - X[right * 3 + 1], xz = X[left * 3 + 2] - X[right * 3 + 2];
    let l = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
    xx /= l; xy /= l; xz /= l;
    // n: square to the left and to that point; it's the body's "up", tipped by up/out
    let nx = dy * xz - dz * xy, ny = dz * xx - dx * xz, nz = dx * xy - dy * xx;
    l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= l; ny /= l; nz /= l;
    // (d without its sideways part)
    const s = dx * xx + dy * xy + dz * xz;
    dx -= s * xx; dy -= s * xy; dz -= s * xz;
    l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l; dy /= l; dz /= l;
    const a = Math.atan2(up, out), c = Math.cos(a), q = Math.sin(a);
    o[0] = xx; o[1] = xy; o[2] = xz;
    o[3] = nx * c + dx * q; o[4] = ny * c + dy * q; o[5] = nz * c + dz * q;
    o[6] = dx * c - nx * q; o[7] = dy * c - ny * q; o[8] = dz * c - nz * q;
}

// Joints only go so far
function limits() {
    const p = hipsAt, c = chestAt;
    for (const o of [0, 1]) {
        const s = o ? -1 : 1, hip = (HIP_L + o) * 3, knee = (KNEE + o) * 3, ankle = (ANKLE + o) * 3, tip = (TIP + o) * 3, tail = (TAIL + o) * 3;
        // the thigh, seen from the hips
        const kx = X[knee] - X[hip], ky = X[knee + 1] - X[hip + 1], kz = X[knee + 2] - X[hip + 2];
        const side = (kx * p[0] + ky * p[1] + kz * p[2]) * s, up = kx * p[3] + ky * p[4] + kz * p[5], ahead = kx * p[6] + ky * p[7] + kz * p[8];
        if (ahead < -0.13) bend(KNEE + o, HIP_L + o, p[6], p[7], p[8], (-0.13 - ahead) * 0.5);
        if (side < -0.09) bend(KNEE + o, HIP_L + o, p[0], p[1], p[2], (-0.09 - side) * s * 0.5);
        if (side > 0.27) bend(KNEE + o, HIP_L + o, p[0], p[1], p[2], (0.27 - side) * s * 0.5);
        if (up > 0.24) bend(KNEE + o, HIP_L + o, p[3], p[4], p[5], (0.24 - up) * 0.5);
        // the knee bends one way: it's ahead of the line from hip to ankle
        let fx = X[tip] - X[tail], fy = X[tip + 1] - X[tail + 1], fz = X[tip + 2] - X[tail + 2];
        let l = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
        fx /= l; fy /= l; fz /= l;
        let lx = X[ankle] - X[hip], ly = X[ankle + 1] - X[hip + 1], lz = X[ankle + 2] - X[hip + 2];
        l = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1;
        lx /= l; ly /= l; lz /= l;
        const along = fx * lx + fy * ly + fz * lz;
        let bx = fx - lx * along, by = fy - ly * along, bz = fz - lz * along;
        l = Math.sqrt(bx * bx + by * by + bz * bz);
        if (l > 0.15) {
            bx /= l; by /= l; bz /= l;
            const bent = kx * bx + ky * by + kz * bz;
            if (bent < 0.02) {
                const k = (0.02 - bent) * 0.3;
                bend(KNEE + o, HIP_L + o, bx, by, bz, k);
                bend(KNEE + o, ANKLE + o, bx, by, bz, k);
            }
        }
        // the toes don't turn sideways to the body (a hip only turns so far)
        const across = fx * p[0] + fy * p[1] + fz * p[2];
        if (Math.abs(across) > 0.55) {
            const k = (Math.abs(across) - 0.55) * Math.sign(across) * (withSkis ? 0.35 : 0.08) * 0.2;
            push(TIP + o, p[0], p[1], p[2], -k);
            push(TAIL + o, p[0], p[1], p[2], k);
        }

        // the arm, seen from the chest: not through it, nor far behind
        const sh = (SH_L + o) * 3, el = (ELBOW + o) * 3, ha = (HAND + o) * 3;
        const ex = X[el] - X[sh], ey = X[el + 1] - X[sh + 1], ez = X[el + 2] - X[sh + 2];
        const back = ex * c[6] + ey * c[7] + ez * c[8], out = (ex * c[0] + ey * c[1] + ez * c[2]) * s, high = ex * c[3] + ey * c[4] + ez * c[5];
        if (back < -0.17) bend(ELBOW + o, SH_L + o, c[6], c[7], c[8], (-0.17 - back) * 0.5);
        const least = high < 0 ? 0.03 : -0.08;
        if (out < least) bend(ELBOW + o, SH_L + o, c[0], c[1], c[2], (least - out) * s * 0.5);
        const hx = X[ha] - X[W * 3], hy = X[ha + 1] - X[W * 3 + 1], hz = X[ha + 2] - X[W * 3 + 2];
        const hu = hx * c[3] + hy * c[4] + hz * c[5];
        if (hu > -0.2 && hu < 0.5) {
            const a = hx * c[0] + hy * c[1] + hz * c[2], b = hx * c[6] + hy * c[7] + hz * c[8], r = Math.hypot(a / 0.25, b / 0.2);
            if (r < 1 && r > 0.05) {
                const k = (1 / r - 1) * 0.5;
                bend(HAND + o, W, c[0], c[1], c[2], a * k);
                bend(HAND + o, W, c[6], c[7], c[8], b * k);
            }
        }
        // the elbow bends one way too: hanging down, it's behind the line
        // from shoulder to hand
        const mx = (X[sh] + X[ha]) / 2 - X[el], my = (X[sh + 1] + X[ha + 1]) / 2 - X[el + 1], mz = (X[sh + 2] + X[ha + 2]) / 2 - X[el + 2];
        const behind = mx * c[6] + my * c[7] + mz * c[8];
        if (high < 0.1 && behind < -0.02) bend(ELBOW + o, SH_L + o, c[6], c[7], c[8], (behind + 0.02) * 0.4);
    }
    // the head stays more or less where a neck lets it
    const tx = X[W * 3] + c[3] * 0.64 + c[6] * 0.03, ty = X[W * 3 + 1] + c[4] * 0.64 + c[7] * 0.03, tz = X[W * 3 + 2] + c[5] * 0.64 + c[8] * 0.03;
    const gx = tx - X[HEAD * 3], gy = ty - X[HEAD * 3 + 1], gz = tz - X[HEAD * 3 + 2], far = Math.sqrt(gx * gx + gy * gy + gz * gz);
    if (far > 0.11) bend(HEAD, C, gx / far, gy / far, gz / far, (far - 0.11) * 0.5);
}

// Nothing in a body makes it go faster by itself: no part gets far ahead
// of the rest, and it doesn't jump up off the snow
const FLING = 7, LEAP = 2.2;
function calmDown(sx: number, sz: number, leap: number) {
    let up = 0, weight = 0;
    for (let k = 0; k < COUNT; k++) {
        const i = k * 3, x = V[i] - sx, y = V[i + 1], z = V[i + 2] - sz, l = Math.sqrt(x * x + y * y + z * z);
        const most = k >= POLE ? FLING * 2 : FLING + Math.abs(Math.min(0, y));
        if (l > most) { const c = most / l; V[i] = sx + x * c; V[i + 1] = y * c; V[i + 2] = sz + z * c; }
        up += V[i + 1] / LIGHT[k]; weight += 1 / LIGHT[k];
    }
    up /= weight;
    const most = leap + Math.max(0, slopeUp);
    if (up > most) for (let k = 0; k < COUNT; k++) V[k * 3 + 1] -= up - most;
}
// The muscles stop the limbs swinging. Whatever moves differently from the
// body as a whole (its slide and its turning together) is brought back to
// that by `stiff` a second; the turning itself dies down by `still`. (It
// takes nothing from the slide, and adds nothing: it only takes away.)
function settle(stiff: number, still: number, h: number) {
    let w = 0, cx = 0, cy = 0, cz = 0, ux = 0, uy = 0, uz = 0;
    for (let k = 0; k < POLE; k++) {
        const g = 1 / LIGHT[k], i = k * 3;
        w += g; cx += X[i] * g; cy += X[i + 1] * g; cz += X[i + 2] * g; ux += V[i] * g; uy += V[i + 1] * g; uz += V[i + 2] * g;
    }
    cx /= w; cy /= w; cz /= w; ux /= w; uy /= w; uz /= w;
    // (how fast it turns as a whole: its spin divided by how spread out it is)
    let lx = 0, ly = 0, lz = 0, xx = 1e-4, yy = 1e-4, zz = 1e-4, xy = 0, xz = 0, yz = 0;
    for (let k = 0; k < POLE; k++) {
        const g = 1 / LIGHT[k], i = k * 3, x = X[i] - cx, y = X[i + 1] - cy, z = X[i + 2] - cz, a = V[i] - ux, b = V[i + 1] - uy, c = V[i + 2] - uz;
        lx += g * (y * c - z * b); ly += g * (z * a - x * c); lz += g * (x * b - y * a);
        xx += g * (y * y + z * z); yy += g * (x * x + z * z); zz += g * (x * x + y * y);
        xy -= g * x * y; xz -= g * x * z; yz -= g * y * z;
    }
    const A = yy * zz - yz * yz, B = xz * yz - xy * zz, C2 = xy * yz - xz * yy, det = xx * A + xy * B + xz * C2;
    if (Math.abs(det) < 1e-9) return;
    const wx = (A * lx + B * ly + C2 * lz) / det;
    const wy = (B * lx + (xx * zz - xz * xz) * ly + (xy * xz - xx * yz) * lz) / det;
    const wz = (C2 * lx + (xy * xz - xx * yz) * ly + (xx * yy - xy * xy) * lz) / det;
    const keep = Math.exp(-stiff * h), turn = Math.exp(-still * h);
    for (let k = 0; k < COUNT; k++) {
        const i = k * 3, x = X[i] - cx, y = X[i + 1] - cy, z = X[i + 2] - cz;
        const rx = wy * z - wz * y, ry = wz * x - wx * z, rz = wx * y - wy * x;
        V[i] = ux + rx * turn + (V[i] - ux - rx) * keep;
        V[i + 1] = uy + ry * turn + (V[i + 1] - uy - ry) * keep;
        V[i + 2] = uz + rz * turn + (V[i + 2] - uz - rz) * keep;
    }
}

let slopeUp = 0;                    // (sliding uphill, m/s: that way up is fine)

const STEP = 1 / 240;
const RISES = [0.26, 0.26, 0.3, 0.3, 0.36, 0.36, 0.36, 0.38, 0.16, 0.16, 0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4];

const sweptAt = [NaN, NaN];         // where an avalanche had you last

function simulate(dt: number) {
    const n = Math.max(1, Math.min(14, Math.ceil(dt / STEP))), h = dt / n;
    // the snow under each point now, and how it slopes
    const sx = slopeAlong(player.x, player.z, 1, 0), sz = slopeAlong(player.x, player.z, 0, 1);
    const l = Math.sqrt(1 + sx * sx + sz * sz), nx = -sx / l, ny = 1 / l, nz = -sz / l;
    for (let k = 0; k < COUNT; k++) {
        // (a point that's in the snow already comes out bit by bit, it isn't
        // shot out)
        SNOW[k] = Math.min(ground(X[k * 3], X[k * 3 + 2]) + THICK[k], X[k * 3 + 1] + 0.5 * dt);
        START[k * 3] = X[k * 3]; START[k * 3 + 2] = X[k * 3 + 2];
    }
    const swept = player.fallCause === 'avalanche', rocks = player.tumbling;
    const bounce = swept || rocks ? 0.2 : 0.04, rub = 0.2;
    const hr = player.heading * RAD, fx = Math.sin(hr), fz = Math.cos(hr);
    const waking = ease(rise / 0.25), limp = 1 - waking;
    const bounced = player.airborne ? Math.max(0, player.y - surfaceHeight(player.x, player.z)) : 0;       // (thrown off the ground: that high is right)
    // (how fast you slide. An avalanche takes you along itself: your own
    // speed is 0, so it's how far you've come since the last frame)
    let gx = fx * player.speed, gz = fz * player.speed;
    if (swept) {
        const mx = (player.x - sweptAt[0]) / dt, mz = (player.z - sweptAt[1]) / dt, fast = Math.hypot(mx, mz);
        if (fast < 60) { gx = mx; gz = mz; }
        sweptAt[0] = player.x; sweptAt[1] = player.z;
    }
    slopeUp = swept ? sx * gx + sz * gz : slopeAlong(player.x, player.z, fx, fz) * player.speed;
    let worst = 0;                                  // (how hard the trunk hits, m/s)

    for (let step = 0; step < n; step++) {
        // you slide on down the hill (player.ts says how fast): the whole
        // body goes along with that
        const hx = (X[0] + X[3]) / 2, hz = (X[2] + X[5]) / 2, vx = (V[0] + V[3]) / 2, vz = (V[2] + V[5]) / 2;
        const back = (n - 1 - step) * h;            // (where you are by then)
        const wantX = player.x - gx * back, wantZ = player.z - gz * back;
        const ax = 70 * (wantX - hx) + 15 * (gx - vx), az = 70 * (wantZ - hz) + 15 * (gz - vz);
        // (the hill drops away under you as you slide, on rocks faster than you
        // fall: nothing of you touching it, you're brought down along it, and
        // never left up in the air. In an avalanche the hips too: you're in it)
        let ay = 0;
        if (waking <= 0 || swept) {
            let above = 9;
            for (let k = 0; k < COUNT; k++) above = Math.min(above, X[k * 3 + 1] - SNOW[k] - sx * (X[k * 3] - START[k * 3]) - sz * (X[k * 3 + 2] - START[k * 3 + 2]));
            if (swept) above = Math.max(above, (X[1] + X[4] - SNOW[0] - SNOW[1]) / 2 - 0.4);
            // (still going over: a little hop is right)
            above -= bounced + (landedAt < 0 && !swept ? 0.12 : 0);
            if (above > 0) ay = Math.min(0, -60 * above + 13 * (slopeUp - (V[1] + V[4]) / 2));
        }
        // (the heavy trunk soon lies still, the limbs swing on)
        const airTrunk = Math.exp(-(landedAt >= 0 ? 2.6 : 0.25) * h), airLimbs = Math.exp(-(landedAt >= 0 ? 0.9 : 0.25) * h);
        for (let k = 0; k < COUNT; k++) {
            const air = k < KNEE ? airTrunk : airLimbs;
            const i = k * 3;
            V[i] += ax * h; V[i + 1] += (ay - G) * h; V[i + 2] += az * h;
            // (tossed about in the moving snow)
            if (swept) {
                const t = clock * 7 + k * 1.7;
                V[i] += 20 * Math.sin(t) * h; V[i + 1] += (9 + 11 * Math.sin(t * 1.31 + 2)) * h; V[i + 2] += 20 * Math.sin(t * 0.83 + 4) * h;
            }
            // (turning and flailing die down; the slide itself doesn't)
            V[i] = gx + (V[i] - gx) * air;
            V[i + 2] = gz + (V[i + 2] - gz) * air;
            if (V[i + 1] > 0) V[i + 1] *= air;
            if (waking > 0) { const calm = Math.exp(-9 * waking * h); V[i] = gx + (V[i] - gx) * calm; V[i + 1] *= calm; V[i + 2] = gz + (V[i + 2] - gz) * calm; }
            OLD[i] = X[i]; OLD[i + 1] = X[i + 1]; OLD[i + 2] = X[i + 2];
            X[i] += V[i] * h; X[i + 1] += V[i + 1] * h; X[i + 2] += V[i + 2] * h;
            PUSHED[k] = 0;
        }
        // hands go out to catch the fall
        if (landedAt < 0 && clock < 0.6) for (const o of [0, 1]) push(HAND + o, fx * 0.7, -1, fz * 0.7, 9 * h * h);
        // getting up: each part to where it is when you stand
        if (waking > 0) {
            for (let k = 0; k < COUNT; k++) {
                const pull = ease((rise - RISES[k]) / 0.42);
                if (pull <= 0) continue;
                const s = 1 - Math.exp(-26 * pull * h), i = k * 3;
                X[i] += (GOAL[i] - gx * back - X[i]) * s; X[i + 1] += (GOAL[i + 1] - X[i + 1]) * s; X[i + 2] += (GOAL[i + 2] - gz * back - X[i + 2]) * s;
            }
        }
        for (let round = 0; round < 2; round++) {
            for (const b of bones) hold(b);
            facing();
            if (limp > 0.05) limits();
            for (let k = 0; k < COUNT; k++) {
                const i = k * 3;
                const deep = (SNOW[k] + sx * (X[i] - START[i]) + sz * (X[i + 2] - START[i + 2]) - X[i + 1]) * ny;
                if (deep <= 0) continue;
                X[i] += nx * deep; X[i + 1] += ny * deep; X[i + 2] += nz * deep;
                PUSHED[k] += deep;
            }
        }
        for (let k = 0; k < COUNT; k++) {
            const i = k * 3;
            const was = V[i] * nx + V[i + 1] * ny + V[i + 2] * nz;
            V[i] = (X[i] - OLD[i]) / h; V[i + 1] = (X[i + 1] - OLD[i + 1]) / h; V[i + 2] = (X[i + 2] - OLD[i + 2]) / h;
            if (!PUSHED[k]) continue;
            if (k < KNEE) worst = Math.max(worst, -was);
            // thrown back a little, rubbed along the snow
            let out = V[i] * nx + V[i + 1] * ny + V[i + 2] * nz;
            let tx = V[i] - nx * out, ty = V[i + 1] - ny * out, tz = V[i + 2] - nz * out;
            out = was < -1 ? -was * bounce : Math.min(out, 0.6);
            const speed = Math.sqrt(tx * tx + ty * ty + tz * tz);
            if (speed > 1e-4) {
                const keep = Math.max(0, speed - rub * Math.min(PUSHED[k] / h, 6)) / speed;
                tx *= keep; ty *= keep; tz *= keep;
            }
            // (and knocked about by the bumps as you slide over them)
            if (player.speed > 2.5 && limp > 0.5 && Math.random() < h * (rocks ? 9 : 3)) out += Math.random() * Math.min(rocks ? 2 : 0.7, player.speed * 0.06) * Math.min(1, LIGHT[k]);
            V[i] = tx + nx * out; V[i + 1] = ty + ny * out; V[i + 2] = tz + nz * out;
        }
        calmDown(gx, gz, landedAt < 0 || swept || rocks || waking > 0 ? LEAP : 0.5);
        // (down: tensed, and the turning is soon over. In the air you turn on)
        if (limp > 0.05) { 
            if (landedAt < 0) settle(6, 0.3, h);
            else {
                // (still up on your knees or skis: you go on over)
                const high = ease(((X[1] + X[4] - SNOW[0] - SNOW[1]) / 2 - 0.1) / 0.2);
                settle(swept ? 5 : 16 + 30 * ease((clock - landedAt) / 0.5) * (1 - high), swept ? 1.5 : (rocks ? 5 : 14) * (1 - high) + 0.8 * high, h);
            }
        }
    }
    if (landedAt < 0 && (worst > 1.2 || clock > 0.8)) {
        const low = Math.min(X[1], X[4], X[SH_L * 3 + 1], X[SH_R * 3 + 1]) - Math.min(SNOW[0], SNOW[1]);
        if (low < 0.25 || clock > 0.8) {
            landedAt = clock;
            fall.impact = Math.min(1.6, 0.35 + startSpeed / 18 + Math.max(0, worst - 2) / 14);
        }
    }
    // (should it ever go wrong: start again from standing)
    for (let i = 0; i < COUNT * 3; i++) if (!Number.isFinite(X[i]) || Math.abs(V[i]) > 90) { X.set(GOAL); V.fill(0); break; }
}

// ---------- PUTTING THE JOINTS THERE ----------

const q = new pc.Quat(), q2 = new pc.Quat(), m = new pc.Mat4();
const ex = new pc.Vec3(), ey = new pc.Vec3(), ez = new pc.Vec3();
// (a turn from the way its y goes, and roughly where its x or its z points)
function turnOf(yx: number, yy: number, yz: number, hint: pc.Vec3, isX: boolean): pc.Quat {
    ey.set(yx, yy, yz).normalize();
    if (isX) { ez.cross(hint, ey).normalize(); ex.cross(ey, ez); } else { ex.cross(ey, hint).normalize(); ez.cross(ex, ey); }
    m.set([ex.x, ex.y, ex.z, 0, ey.x, ey.y, ey.z, 0, ez.x, ez.y, ez.z, 0, 0, 0, 0, 1]);
    return q.setFromMat4(m);
}
const hint = new pc.Vec3();
const at = (k: number, n: number) => X[k * 3 + n];
const way = (a: number, b: number): [number, number, number] => [at(b, 0) - at(a, 0), at(b, 1) - at(a, 1), at(b, 2) - at(a, 2)];

// (which way each thigh was turned last: its sideways axis)
const thighs = [new pc.Vec3(), new pc.Vec3()];
let fresh = true;

// What's drawn: the points without the small shivers of joints working
// against each other (a body has weight: it can't shake that fast)
const SEEN = new Float64Array(COUNT * 3), REAL = new Float64Array(COUNT * 3);
const seenAt = [0, 0, 0];
function steady(dt: number) {
    const moved = [player.x - seenAt[0], player.y - seenAt[1], player.z - seenAt[2]];
    seenAt[0] = player.x; seenAt[1] = player.y; seenAt[2] = player.z;
    if (fresh) { SEEN.set(X); return; }
    const k = 1 - Math.exp(-(landedAt >= 0 && rise < 0.3 ? 20 : 45) * dt);
    for (let i = 0; i < COUNT * 3; i++) { SEEN[i] += moved[i % 3]; SEEN[i] += (X[i] - SEEN[i]) * k; }
}

function setRig(rig: Rig, dt: number) {
    facing();
    const p = hipsAt, c = chestAt;
    turnOf(p[3], p[4], p[5], hint.set(p[0], p[1], p[2]), true);
    rig.skier.setRotation(q);
    rig.skier.setPosition((X[0] + X[3]) / 2 - p[3] * HIP, (X[1] + X[4]) / 2 - p[4] * HIP, (X[2] + X[5]) / 2 - p[5] * HIP);
    rig.lowerBody.setLocalRotation(q2.set(0, 0, 0, 1));
    rig.upperBody.setLocalPosition(0, HIP, 0);
    rig.upperBody.setLocalRotation(q2.set(0, 0, 0, 1));
    rig.pelvis.setLocalRotation(q2.set(0, 0, 0, 1));
    rig.spine.setRotation(turnOf(c[3], c[4], c[5], hint.set(c[0], c[1], c[2]), true));
    const neck = rig.neck.getPosition();
    rig.neck.setRotation(turnOf(at(HEAD, 0) - neck.x - c[6] * 0.01, at(HEAD, 1) - neck.y - c[7] * 0.01, at(HEAD, 2) - neck.z - c[8] * 0.01, hint.set(c[0], c[1], c[2]), true));
    for (const leg of rig.legs) {
        const o = leg.side > 0 ? 0 : 1;
        // the ski: along from tail to tip, its top towards the ankle
        const [zx, zy, zz] = way(TAIL + o, TIP + o);
        ez.set(zx, zy, zz).normalize();
        ey.set(at(ANKLE + o, 0) - at(TAIL + o, 0), at(ANKLE + o, 1) - at(TAIL + o, 1), at(ANKLE + o, 2) - at(TAIL + o, 2));
        // (no ski: the boot stands under the shin)
        ey.sub(ex.copy(ez).mulScalar(ey.dot(ez))).normalize();
        ex.cross(ey, ez);
        hint.copy(ex);
        m.set([ex.x, ex.y, ex.z, 0, ey.x, ey.y, ey.z, 0, ez.x, ez.y, ez.z, 0, 0, 0, 0, 1]);
        leg.foot.setPosition(at(ANKLE + o, 0) - ey.x * rig.ankleHeight, at(ANKLE + o, 1) - ey.y * rig.ankleHeight, at(ANKLE + o, 2) - ey.z * rig.ankleHeight);
        leg.foot.setRotation(q.setFromMat4(m));
        leg.ankle.setRotation(turnOf(...way(ANKLE + o, KNEE + o), hint, true));
        leg.knee.setPosition(at(KNEE + o, 0), at(KNEE + o, 1), at(KNEE + o, 2));
        // the thigh: turned the way the knee bends. (Nearly straight, that
        // could be any way: then it stays as it was, going slowly to
        // halfway between the boot and the hips, and never flips round)
        const [tx, ty, tz] = way(KNEE + o, HIP_L + o), [kx, ky, kz] = way(ANKLE + o, KNEE + o);
        const size = 1 / (rig.thigh * rig.shin);
        let bx = (ty * kz - tz * ky) * size, by = (tz * kx - tx * kz) * size, bz = (tx * ky - ty * kx) * size;
        const sign = bx * hint.x + by * hint.y + bz * hint.z < 0 ? -2.5 : 2.5;
        bx = bx * sign + (hint.x + p[0]) * 0.4; by = by * sign + (hint.y + p[1]) * 0.4; bz = bz * sign + (hint.z + p[2]) * 0.4;
        const was = thighs[o];
        const k = fresh ? 1 : (1 - Math.exp(-12 * dt)) * Math.min(1, Math.hypot(bx, by, bz));
        if (fresh) was.set(bx, by, bz); else was.set(was.x + (bx - was.x) * k, was.y + (by - was.y) * k, was.z + (bz - was.z) * k);
        leg.knee.setRotation(turnOf(tx, ty, tz, was, true));
        was.copy(ex);
    }
    for (const arm of rig.arms) {
        const o = arm.side > 0 ? 0 : 1;
        // (the forearm bends towards the upper arm's front)
        const [ux, uy, uz] = way(ELBOW + o, SH_L + o), [wx, wy, wz] = way(ELBOW + o, HAND + o);
        const lu = Math.hypot(ux, uy, uz), lw = Math.hypot(wx, wy, wz) || 1;
        const cos = Math.max(-1, Math.min(1, -(ux * wx + uy * wy + uz * wz) / (lu * lw || 1)));
        // (nearly straight: its front is the chest's)
        const sure = ease((1 - cos) / 0.04);
        hint.set(wx / lw * sure + c[6] * 0.12 * (1 - sure), wy / lw * sure + c[7] * 0.12 * (1 - sure), wz / lw * sure + c[8] * 0.12 * (1 - sure));
        arm.shoulder.setRotation(turnOf(ux, uy, uz, hint, false));
        arm.elbow.setLocalEulerAngles(-Math.acos(cos) / RAD, 0, 0);
        const [sx, sy, sz] = way(POLE + o, HAND + o);
        arm.pole.setRotation(turnOf(sx, sy, sz, hint.set(c[6], c[7], c[8]), false));
    }
}

// ---------- THE POSE BEFORE, AND BACK TO IT ----------

function parts(rig: Rig): pc.Entity[] {
    return [rig.skier, rig.lowerBody, rig.upperBody, rig.pelvis, rig.spine, rig.neck,
        ...rig.legs.flatMap(l => [l.foot, l.ankle, l.knee]), ...rig.arms.flatMap(a => [a.shoulder, a.elbow, a.pole])];
}
let list: pc.Entity[] = [];

// (the root's place is kept from where you are, so it comes along)
function keep(into: Float32Array) {
    list.forEach((e, i) => {
        const p = e.getLocalPosition(), r = e.getLocalRotation(), o = i * 7;
        into[o] = p.x - (i ? 0 : player.x); into[o + 1] = p.y - (i ? 0 : player.y); into[o + 2] = p.z - (i ? 0 : player.z);
        into[o + 3] = r.x; into[o + 4] = r.y; into[o + 5] = r.z; into[o + 6] = r.w;
    });
}

// Moves every joint towards a kept pose (`amount` 1 = there)
function mix(pose: Float32Array, amount: number, root = true) {
    if (amount <= 0.001) return;
    list.forEach((e, i) => {
        if (!i && !root) return;
        const p = e.getLocalPosition(), o = i * 7;
        const px = pose[o] + (i ? 0 : player.x), py = pose[o + 1] + (i ? 0 : player.y), pz = pose[o + 2] + (i ? 0 : player.z);
        e.setLocalPosition(p.x + (px - p.x) * amount, p.y + (py - p.y) * amount, p.z + (pz - p.z) * amount);
        q2.set(pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6]);
        e.setLocalRotation(q.slerp(e.getLocalRotation(), q2, amount));
    });
}

const usual = new Float32Array(40 * 7);

// Every frame, after the normal pose is set (skier.ts). `up`: getting up, 0..1
export function updateFall(dt: number, rig: Rig, stance: Stance, up: number, skis: boolean) {
    if (!list.length || list[0] !== rig.skier || list[6] !== rig.legs[0].foot) list = parts(rig);
    fall.impact = 0;
    const crashed = player.crashTimer > 0 && !player.sledding && !player.riding && (!player.onFoot || player.swept);
    // (the normal pose leaves the boots' own turn alone: back to straight first)
    for (const leg of rig.legs) leg.foot.setLocalRotation(q2.set(0, 0, 0, 1));
    if (!crashed) {
        crashWas = player.crashTimer;
        if (fall.active) {
            fall.active = false;
            fall.down = 0;
            fall.touching = false;
            player.fallCause = '';
        }
        remember();
        return;
    }

    keep(usual);
    read(rig, GOAL, skis);
    if (!fall.active || player.crashTimer > crashWas + 0.5 && up < 1 && landedAt >= 0 && crashWas < 0.95) begin(rig, stance, skis);
    crashWas = player.crashTimer;
    if (skis !== withSkis) assemble(rig, skis);         // (they've come off)
    // (knocked down again half way up: back down, not all at once)
    rise = up >= rise ? up : Math.max(up, rise - 5 * dt);
    if (dt > 0) {
        clock += dt;
        simulate(dt);
    }
    steady(dt);
    REAL.set(X);
    X.set(SEEN);
    setRig(rig, dt);
    X.set(REAL);
    fresh = false;
    // (the last of it, back into the normal pose)
    mix(usual, ease((rise - 0.62) / 0.38));
    fall.down = landedAt >= 0 ? 1 - ease((rise - 0.3) / 0.7) : 0;
    onTheSnow(dt);
    remember();
}

// Where the body is on the snow, and how wide (what it leaves there:
// effects/fallMarks.ts)
function onTheSnow(dt: number) {
    const h = player.heading * RAD, rx = Math.cos(h), rz = -Math.sin(h);
    let x = 0, z = 0, n = 0, left = 0, right = 0;
    for (const k of [HIP_L, HIP_R, SH_L, SH_R]) { x += X[k * 3] / 4; z += X[k * 3 + 2] / 4; }
    for (let k = 0; k < ELBOW; k++) {
        if (k >= ANKLE) break;                      // (the trunk and the knees)
        const i = k * 3;
        if (X[i + 1] - THICK[k] - ground(X[i], X[i + 2]) > 0.07) continue;
        if (k < KNEE) n++;
        const side = (X[i] - x) * rx + (X[i + 2] - z) * rz;
        left = Math.min(left, side - 0.12); right = Math.max(right, side + 0.12);
    }
    fall.touching = n > 0 && landedAt >= 0 && rise < 0.35;
    fall.x = x + rx * (left + right) / 2;
    fall.z = z + rz * (left + right) / 2;
    const wide = Math.max(0.27, Math.min(0.55, (right - left) / 2));
    fall.wide += (wide - fall.wide) * Math.min(1, 6 * dt);
}

function remember() {
    shown ??= new Float32Array(list.length * 7);
    keep(shown);
}

// ---------- SLOW MOTION ----------
// The moment of a really big one: time runs slower for part of a second
// (never in a race: `allowed`). Returns how fast time goes, 0..1

let slowFor = 0;
let slowSeen = false;
export function fallTime(dt: number, allowed: boolean): number {
    if (!fall.active) { slowSeen = false; slowFor = 0; return 1; }
    if (!slowSeen) {
        slowSeen = true;
        slowFor = fall.big && allowed ? SLOW : 0;
    }
    if (slowFor <= 0) return 1;
    slowFor -= dt;
    // (in quickly, out gently)
    const t = 1 - slowFor / SLOW;
    return 0.38 + 0.62 * ease((t - 0.6) / 0.4);
}
