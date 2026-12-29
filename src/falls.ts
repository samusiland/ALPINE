import * as pc from 'playcanvas';
import { player } from './player';
import { slopeAlong, surfaceHeight, drawnLift } from './world/ground';

// --------------------------------------------------
// FALLS
//
// How the body goes down in a crash. A fall starts from exactly how you
// were that moment (upright, half way round a flip, sideways), and how
// you were decides which it is:
//   - front: over the tips, arms out in front, onto the chest: the heels
//     whip up behind and you slide head first
//   - back: the skis shoot out in front and up, you land on your back
//   - side: the edge lets go and you're down on your hip, one arm
//     stretched along the snow
//   - hit (a tree, a machine): thrown against it, then off it, backwards
//
// The body is not a film played back: the hips fall with real gravity and
// land on whatever snow is there (and hop off it again if you hit it
// fast), and every joint is on a spring, so legs and arms arrive late,
// swing through and are shaken about while you slide. Then you get up
// (the pose for that comes from skier.ts, the body blends into it).
//
// No cartwheels: people who fall skiing go down, and slide.
//
// Angles in degrees, seen from the body: +x its left, y up to the head,
// z in front. Pitch + = forward, onto the face; roll + = onto its right.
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
    shoulderHeight: number; neckHeight: number;
}

// For the snow, the sound and the camera
export const fall = {
    active: false,
    kind: 'front' as FallKind,
    impact: 0,                      // this frame the body hits the snow: how hard (0..1.6; 0 = not now)
    down: 0,                        // 0..1 lying in the snow
    big: false                      // a really big one
};

const LAND_BY = 0.7;                // seconds: down by then, whatever the ground does
const BIG = 17;                     // m/s: crash this fast and time slows for a moment
const SLOW = 0.42;                  // ...for this long (real seconds)
const HIP = 0.9;                    // the hips, up the body from its origin

// ---------- SPRINGS ----------
class Spring {
    x: number;
    v = 0;
    private readonly rate: number;
    private readonly damping: number;
    constructor(x: number, rate: number, damping: number) { this.x = x; this.rate = rate; this.damping = damping; }
    step(target: number, dt: number) {
        this.v += ((target - this.x) * this.rate * this.rate - 2 * this.damping * this.rate * this.v) * dt;
        this.x += this.v * dt;
    }
}

// (names: L left, R right. thigh: raised in front; bend: the knee; open: the leg out to its side;
// reach: the arm raised in front, 180 = straight up past the head; wide: out to its side)
const CHANNELS = [
    'pitch', 'roll', 'log', 'twist', 'spine', 'side', 'nod', 'look',
    'thighL', 'thighR', 'bendL', 'bendR', 'openL', 'openR',
    'reachL', 'reachR', 'wideL', 'wideR', 'elbowL', 'elbowR', 'poleL', 'poleR'
] as const;
type Channel = typeof CHANNELS[number];
type Shape = Record<Channel, number>;

const NEUTRAL: Shape = {
    pitch: 0, roll: 0, log: 0, twist: 0, spine: 15, side: 0, nod: -10, look: 0,
    thighL: 25, thighR: 25, bendL: 40, bendR: 40, openL: 3, openR: 3,
    reachL: 40, reachR: 40, wideL: 15, wideR: 15, elbowL: 35, elbowR: 35, poleL: 15, poleR: 15
};

let springs: Record<Channel, Spring>;
let clock = 0;                      // seconds since you lost it
let landedAt = -1;                  // ...when the body hit the snow
let height = 0;                     // the hips above the snow (m)...
let highest = 0;                    // ...at most, until they come down
let speedUp = 0;                    // ...and how fast they rise
let facing = 0;                     // degrees: how far the body is turned from the way you go
let turning = 0;
let side = 1;                       // which side a sideways fall goes to (+1 = its right)
let weight = 0;                     // 0 the normal pose .. 1 the fall
let fresh = 0;                      // 1 as it starts .. 0: from the pose you were in
let seed = 0;
let startSpeed = 0;
let crashWas = 0;
let lastKind: FallKind = 'side';
let from: Float32Array | null = null;
let shown: Float32Array | null = null;
let shownYaw = 0;
const normal = new pc.Vec3(0, 1, 0);

export interface Stance { flip: number; turned: number; lean: number; uphillLeft: boolean }

function wrap(a: number): number {
    return ((a + 180) % 360 + 360) % 360 - 180;
}
function ease(t: number): number {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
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

function begin(rig: Rig, stance: Stance) {
    const kind = lastKind = fall.kind = choose(stance);
    fall.active = true;
    fall.impact = 0;
    clock = 0;
    landedAt = -1;
    weight = 0;
    fresh = 1;
    seed = Math.random() * 100;
    startSpeed = Math.max(player.speed, player.crashSpeed);
    fall.big = startSpeed >= BIG;
    side = Math.abs(stance.lean) > 8 ? Math.sign(stance.lean) : stance.uphillLeft ? -1 : 1;
    from = shown ? shown.slice() : null;
    // (from where the hips are now, and as you were turned)
    const hips = rig.upperBody.getPosition();
    height = Math.max(0.3, Math.min(1.6, hips.y - ground(player.x, player.z)));
    highest = height + 0.12;
    facing = wrap(shownYaw - player.heading);
    // (the way you go: turned nearly backwards, "forward" is over the tails)
    const backwards = Math.cos(facing * Math.PI / 180) < 0;
    turning = (Math.random() < 0.5 ? -1 : 1) * (15 + Math.min(45, startSpeed * 2.4)) * (kind === 'side' ? 1.2 : 0.6);
    speedUp = kind === 'front' ? 0.4 + Math.min(1.2, startSpeed * 0.05) : kind === 'back' ? 0.3 + Math.min(0.5, startSpeed * 0.03) : 0;

    springs = {} as Record<Channel, Spring>;
    const start: Shape = { ...NEUTRAL, pitch: Math.max(-150, Math.min(150, wrap(stance.flip))), roll: stance.lean };
    for (const c of CHANNELS) {
        // (the trunk is heavy and slow, the limbs are quick and swing on)
        const trunk = c === 'pitch' || c === 'roll' || c === 'log';
        springs[c] = new Spring(start[c], trunk ? 7.5 : c.startsWith('pole') ? 10 : c.startsWith('bend') || c.startsWith('elbow') ? 12 : 10, trunk ? 0.75 : 0.42);
    }
    // (thrown over by your own speed)
    const push = Math.min(260, 60 + startSpeed * 9);
    if (kind === 'front') springs.pitch.v = push * (backwards ? 0.5 : 1);
    if (kind === 'back') springs.pitch.v = -push * 0.7;
    if (kind === 'side') springs.roll.v = side * push * 0.6;
    if (kind === 'hit') { springs.pitch.v = 120; springs.nod.v = 260; springs.reachL.v = springs.reachR.v = 500; }
}

// ---------- THE SHAPE OF THE BODY ----------
// Where every joint wants to be, now

function shape(skis: boolean): Shape {
    const s: Shape = { ...NEUTRAL };
    const down = landedAt >= 0, since = down ? clock - landedAt : 0;
    const settle = down ? ease(since / 1.1) : 0;              // (the slide is over: going limp)
    const uneven = Math.sin(seed * 7);                         // (never the two sides alike)
    switch (fall.kind) {
        case 'front': {
            // over the tips, arms flung out ahead...
            s.pitch = 88;
            s.spine = down ? -14 + 10 * settle : -10;
            s.nod = down ? -38 + 22 * settle : -28;
            s.look = down ? 24 * uneven * settle : 0;
            s.reachL = (down ? 158 : 150) + 14 * uneven; s.reachR = (down ? 158 : 150) - 14 * uneven;
            s.wideL = -16 - 10 * uneven; s.wideR = -16 + 10 * uneven;
            s.elbowL = down ? 26 + 30 * settle : 16; s.elbowR = down ? 40 + 22 * settle : 20;
            // ...the heels up behind (skis on: they stay up, off the snow)
            s.thighL = -9; s.thighR = -5;
            const bend = down ? (skis ? 98 - 12 * settle : 72 - 50 * settle) : skis ? 62 : 45;
            s.bendL = bend + 9 * uneven; s.bendR = bend - 9 * uneven;
            s.openL = 9 + 5 * uneven; s.openR = 9 - 5 * uneven;
            s.poleL = s.poleR = 8;
            break;
        }
        case 'back': {
            s.pitch = -84;
            s.spine = down ? 16 - 8 * settle : 30;
            s.nod = down ? 24 - 26 * settle : 30;             // (chin in)
            s.look = down ? 30 * uneven * settle : 0;
            // the legs fly up in front, then come down
            const kick = down ? Math.exp(-since * 1.6) : 1;
            s.thighL = 50 + 42 * kick + 8 * uneven; s.thighR = 50 + 36 * kick - 8 * uneven;
            s.bendL = (skis ? 58 : 46) - 24 * kick; s.bendR = (skis ? 66 : 54) - 24 * kick;
            s.openL = 9 + 5 * uneven; s.openR = 9 - 5 * uneven;
            s.reachL = 70 - 42 * settle; s.reachR = 82 - 40 * settle;
            s.wideL = 66 + 8 * uneven; s.wideR = 66 - 8 * uneven;
            s.elbowL = 22 + 16 * settle; s.elbowR = 30 + 10 * settle;
            s.poleL = s.poleR = -14;
            break;
        }
        case 'side': {
            // down on the hip, stretched out: the lower arm along the snow,
            // the upper one up in the air
            const low = side > 0 ? 'R' : 'L', high = side > 0 ? 'L' : 'R';
            s.roll = side * 84;
            s.log = -side * (down ? 14 : 4);
            s.spine = down ? 10 : 20;
            s.side = -side * (down ? 10 : -12);
            s.nod = -14;
            s[`reach${low}`] = 148; s[`wide${low}`] = 6; s[`elbow${low}`] = 14 + 22 * settle;
            s[`reach${high}`] = down ? 52 : 70; s[`wide${high}`] = down ? 58 - 34 * settle : 72; s[`elbow${high}`] = 24 + 30 * settle;
            s[`thigh${low}`] = 26 + 14 * settle; s[`bend${low}`] = 34 + 26 * settle;
            s[`thigh${high}`] = 44 + 10 * settle; s[`bend${high}`] = 52 + 20 * settle; s[`open${high}`] = 13 - 6 * settle; s[`open${low}`] = 0;
            s.poleL = s.poleR = 12;
            break;
        }
        case 'hit': {
            if (clock < 0.16) {
                // flung round it
                s.pitch = 14; s.spine = 34; s.nod = 26;
                s.reachL = s.reachR = 96; s.wideL = s.wideR = 26; s.elbowL = s.elbowR = 26;
                s.thighL = 34; s.thighR = 18; s.bendL = 60; s.bendR = 34;
            } else {
                // and off it, onto the back, arms wide, all limp
                s.pitch = -84;
                s.log = 12 * uneven;
                s.spine = down ? 6 : 14; s.nod = down ? -4 - 8 * settle : 22; s.look = 36 * uneven * settle;
                s.thighL = down ? 40 : 62; s.thighR = down ? 58 : 70; s.bendL = down ? 52 : 46; s.bendR = down ? 82 : 50;
                s.openL = 12; s.openR = 10;
                s.reachL = 40; s.reachR = 78 - 30 * settle; s.wideL = 74; s.wideR = 62; s.elbowL = 20; s.elbowR = 48;
                s.poleL = s.poleR = -14;
            }
            break;
        }
    }
    // (you shake about as you slide; on rocks you're thrown about)
    const rough = player.fallCause === 'avalanche' ? 1.7 : player.tumbling ? 1.6 : 1;
    const speed = player.fallCause === 'avalanche' ? 14 : player.speed;
    const shake = down ? Math.min(1, speed / 11) * rough : 0.25;
    const w = (n: number, rate: number) => Math.sin(clock * rate + seed * n) * 0.65 + Math.sin(clock * rate * 1.73 + seed * n * 2.3) * 0.35;
    s.reachL += 26 * shake * w(1, 11); s.reachR += 26 * shake * w(2, 12.3);
    s.wideL += 16 * shake * w(3, 9.7); s.wideR += 16 * shake * w(4, 10.9);
    s.elbowL += 18 * shake * w(5, 13); s.elbowR += 18 * shake * w(6, 12);
    s.bendL += 24 * shake * w(7, 10.4); s.bendR += 24 * shake * w(8, 11.6);
    s.thighL += 11 * shake * w(9, 9.1); s.thighR += 11 * shake * w(10, 8.3);
    s.openL += 7 * shake * w(11, 7.9); s.openR += 7 * shake * w(12, 8.8);
    s.spine += 7 * shake * w(13, 8.6); s.nod += 12 * shake * w(14, 10);
    s.log += (rough > 1 ? 26 : 9) * shake * w(15, 5.2);
    s.roll += (rough > 1 ? 14 : 4) * shake * w(16, 6.3);
    // (knees and elbows only bend one way)
    s.bendL = Math.max(4, s.bendL); s.bendR = Math.max(4, s.bendR);
    s.elbowL = Math.max(3, s.elbowL); s.elbowR = Math.max(3, s.elbowR);
    return s;
}

// ---------- PUTTING THE JOINTS THERE ----------

const align = new pc.Quat(), yawQ = new pc.Quat(), tilt = new pc.Quat(), rollQ = new pc.Quat(), pitchQ = new pc.Quat(), logQ = new pc.Quat();
const q = new pc.Quat(), q2 = new pc.Quat(), v = new pc.Vec3(), v2 = new pc.Vec3();
const UP = new pc.Vec3(0, 1, 0);
const RAD = Math.PI / 180;

function ground(x: number, z: number): number {
    return surfaceHeight(x, z) + drawnLift(x, z);
}

function setShape(rig: Rig, dt: number) {
    const x = (c: Channel) => springs[c].x;
    // the slope under you
    const nx = -slopeAlong(player.x, player.z, 1, 0), nz = -slopeAlong(player.x, player.z, 0, 1);
    v.set(nx, 1, nz).normalize();
    normal.lerp(normal, v, clock <= dt ? 1 : Math.min(1, 12 * dt)).normalize();
    align.setFromDirections(UP, normal);
    yawQ.setFromEulerAngles(0, player.heading + facing, 0);
    rollQ.setFromEulerAngles(0, 0, x('roll'));
    pitchQ.setFromEulerAngles(x('pitch'), 0, 0);
    logQ.setFromEulerAngles(0, x('log'), 0);
    tilt.mul2(rollQ, pitchQ).mul(logQ);
    q.mul2(align, yawQ).mul(tilt);
    rig.skier.setRotation(q);
    q.transformVector(v.set(0, HIP, 0), v2);
    rig.skier.setPosition(player.x - v2.x, ground(player.x, player.z) + height - v2.y, player.z - v2.z);
    rig.lowerBody.setLocalRotation(q2.set(0, 0, 0, 1));
    rig.upperBody.setLocalPosition(0, HIP, 0);
    rig.upperBody.setLocalEulerAngles(0, x('twist'), x('side'));
    rig.pelvis.setLocalEulerAngles(x('spine') * 0.35, 0, 0);
    rig.spine.setLocalEulerAngles(x('spine') * 0.65, 0, 0);
    rig.neck.setLocalEulerAngles(x('nod'), x('look'), 0);

    for (const leg of rig.legs) {
        const L = leg.side > 0 ? 'L' : 'R';
        const t = x(`thigh${L}`) * RAD, s = t - Math.max(2, x(`bend${L}`)) * RAD, a = 12 * RAD;
        // knee, ankle and sole, down the leg from the hip (y, z)
        const kneeY = -rig.thigh * Math.cos(t), kneeZ = rig.thigh * Math.sin(t);
        const ankleY = kneeY - rig.shin * Math.cos(s), ankleZ = kneeZ + rig.shin * Math.sin(s);
        const boot = -s - a;
        const footY = ankleY - rig.ankleHeight * Math.cos(boot), footZ = ankleZ - rig.ankleHeight * Math.sin(boot);
        const open = leg.side * Math.max(-4, x(`open${L}`));
        q.setFromEulerAngles(0, 0, open);
        q.transformVector(v.set(0, footY, footZ), v2);
        leg.foot.setLocalPosition(leg.side * rig.footSpacing + v2.x, HIP + v2.y, v2.z);
        leg.foot.setLocalRotation(q.mul(q2.setFromEulerAngles(boot / RAD, 0, 0)));
        leg.ankle.setLocalEulerAngles(a / RAD, 0, 0);
        leg.knee.setLocalPosition(0, rig.ankleHeight + rig.shin * Math.cos(a), rig.shin * Math.sin(a));
        leg.knee.setLocalEulerAngles((-t - boot) / RAD, 0, 0);
    }
    for (const arm of rig.arms) {
        const L = arm.side > 0 ? 'L' : 'R';
        const reach = x(`reach${L}`), wide = x(`wide${L}`), elbow = Math.max(2, x(`elbow${L}`));
        arm.shoulder.setLocalEulerAngles(-reach, 0, arm.side * wide);
        arm.elbow.setLocalEulerAngles(-elbow, 0, 0);
        arm.pole.setLocalEulerAngles(x(`pole${L}`) - x('spine') + reach + elbow, 0, -arm.side * wide * 0.6);
    }
}

// How far the body is into the snow (m; less than 0: above it). Its hard
// parts, each as thick as it is
function depthInSnow(rig: Rig, skis: boolean): number {
    let deepest = -Infinity;
    const test = (entity: pc.Entity, x: number, y: number, z: number, thick: number) => {
        entity.getWorldTransform().transformPoint(v.set(x, y, z), v2);
        deepest = Math.max(deepest, ground(v2.x, v2.z) + thick - v2.y);
    };
    test(rig.upperBody, 0, 0, 0, 0.15);
    test(rig.spine, 0, rig.shoulderHeight * 0.75, 0, 0.16);
    test(rig.spine, 0.19, rig.shoulderHeight, 0, 0.09);
    test(rig.spine, -0.19, rig.shoulderHeight, 0, 0.09);
    test(rig.neck, 0, 0.13, 0.01, 0.14);
    for (const leg of rig.legs) {
        test(leg.knee, 0, 0, 0, 0.075);
        test(leg.foot, 0, 0, -0.1, 0.02);
        test(leg.foot, 0, 0.16, 0.02, 0.06);
        if (skis) {
            test(leg.foot, 0, 0.02, 0.85, 0);
            test(leg.foot, 0, 0.02, -0.7, 0);
        }
    }
    return deepest;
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
function mix(pose: Float32Array, amount: number) {
    if (amount <= 0.001) return;
    list.forEach((e, i) => {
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
    const crashed = player.crashTimer > 0 && !player.sledding && !player.riding && !player.onFoot;
    if (crashed && (!fall.active || player.crashTimer > crashWas + 0.5 && up < 1 && landedAt >= 0 && crashWas < 0.95)) begin(rig, stance);
    crashWas = player.crashTimer;
    // (the normal pose leaves the boots' own turn alone: back to straight first)
    for (const leg of rig.legs) leg.foot.setLocalRotation(q2.set(0, 0, 0, 1));
    if (!crashed) {
        if (fall.active) {
            fall.active = false;
            fall.down = 0;
            player.fallCause = '';
        }
        remember();
        return;
    }

    keep(usual);
    if (dt > 0) {
        clock += dt;
        const target = shape(skis);
        const steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps;
        for (let k = 0; k < steps; k++) for (const c of CHANNELS) springs[c].step(target[c], h);
        // turning a little on the snow, slower and slower
        const sliding = Math.min(1, player.speed / 4);
        turning *= Math.exp(-(landedAt >= 0 ? 2.2 : 0.6) * dt);
        facing += turning * sliding * dt;
        // the hips fall
        speedUp -= 9.81 * dt;
        height += speedUp * dt;
    }
    setShape(rig, dt);
    // ...onto the snow
    const deep = depthInSnow(rig, skis);
    if (deep > 0) {
        // (tripping, the skis may dig in: they don't lift you off the ground)
        height = landedAt < 0 ? Math.max(height, Math.min(height + deep, highest)) : height + deep;
        const lying = Math.max(Math.abs(springs.pitch.x), Math.abs(springs.roll.x)) > 55;
        if (landedAt < 0 && (lying && height < 0.75 || clock > LAND_BY)) hitSnow();
        // (thrown up again a little, if you hit it fast; on rocks again and again)
        const bounce = player.tumbling || player.fallCause === 'avalanche' ? 0.5 : 0.24;
        speedUp = speedUp < -1.4 ? -speedUp * bounce : Math.max(speedUp, 0);
        if (landedAt >= 0 && dt > 0 && player.speed > 6 && Math.random() < dt * (player.tumbling ? 5 : 1.6)) speedUp += 0.5 + Math.min(1, player.speed / 20);
        setShape(rig, 0);
    }

    // from how you were, into the fall; and out of it as you get up
    fresh = Math.max(0, fresh - dt / 0.16);
    if (from) mix(from, ease(fresh));
    const target = 1 - ease(up);
    weight += (target - weight) * (up > 0 ? Math.min(1, 14 * dt) : 1);
    mix(usual, 1 - weight);
    // (half way up, nothing goes through the snow either)
    if (up > 0 && weight > 0.02) {
        const left = depthInSnow(rig, skis && weight < 0.5);
        if (left > 0) rig.skier.translate(0, left * Math.min(1, weight * 3), 0);
    }
    fall.down = landedAt >= 0 ? weight : 0;
    remember();
}

function hitSnow() {
    landedAt = clock;
    fall.impact = Math.min(1.6, 0.35 + startSpeed / 18 + Math.max(0, -speedUp) / 14);
    // everything not yet down swings on
    const kick = 260 * fall.impact;
    if (fall.kind === 'front') { springs.bendL.v += kick * 1.5; springs.bendR.v += kick * 1.2; springs.nod.v -= kick * 0.5; springs.spine.v -= kick * 0.5; }
    if (fall.kind === 'back') { springs.thighL.v += kick; springs.thighR.v += kick * 0.8; springs.reachL.v += kick * 0.7; springs.reachR.v += kick * 0.7; springs.nod.v += kick * 0.4; }
    if (fall.kind === 'side') { springs[side > 0 ? 'openL' : 'openR'].v += kick * 0.7; springs[side > 0 ? 'reachL' : 'reachR'].v += kick; springs.side.v += side * kick * 0.3; }
    if (fall.kind === 'hit') { springs.reachL.v -= kick * 0.5; springs.reachR.v += kick * 0.5; springs.bendR.v += kick * 0.5; }
}

function remember() {
    shown ??= new Float32Array(list.length * 7);
    keep(shown);
    if (!fall.active) shownYaw = player.heading + player.landedRotation + player.airRotation;
    else shownYaw = player.heading + facing;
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
