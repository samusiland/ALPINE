import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { soundSystem, soundOutput } from '../audio';
import { clockMinutes } from '../dayClock';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import { createQuadruped, createHare, createChough, type Kind, type Quadruped, type Hare, type Chough } from './animalModels.ts';

// --------------------------------------------------
// WILDLIFE (the animals' bodies: animalModels.ts)
// The animals you really meet around Zermatt in winter, where they live:
//   - ALPINE IBEX in herds on the rocky slopes around the Riffelhorn and
//     Gornergrat, Hohtälli and the Rote Nase: big males and females with
//     their young. They're calm: they keep grazing (digging for grass
//     under the snow) and watch you, and only walk off if you come close
//   - CHAMOIS in small groups lower down, on steep slopes at the edge of
//     the forest. Shy: at a distance they stand and stare, then one
//     whistles the alarm and they gallop away uphill
//   - MOUNTAIN HARES at the forest edges, white in winter: they sit very
//     still and bolt in zig-zags if you come too close
//   - ALPINE CHOUGHS around the mountain restaurants: flocks circle and
//     play in the wind above them and land near people to beg for scraps,
//     flying off when you come too close
// (No marmots: they hibernate from October to April.)
// Only the animals near you are drawn and moved.
// --------------------------------------------------

const DRAWN = 700;          // metres from the camera: herds further away are hidden
const ANIMATED = 250;       // metres: closer than this, the legs move (further, they glide)

interface Habit {
    alert: number;          // metres: it stops and watches you
    flee: number;           // metres: it runs
    walk: number;           // m/s
    run: number;
    turn: number;           // degrees per second
    steepest: number;       // rise per metre it will go up
    strideWalk: number;     // metres per full walking cycle
    strideRun: number;
}

const HABITS: Record<Kind, Habit> = {
    ibex: { alert: 45, flee: 14, walk: 0.7, run: 5.5, turn: 90, steepest: 2.5, strideWalk: 1.2, strideRun: 2.6 },
    ibexFemale: { alert: 50, flee: 16, walk: 0.7, run: 6, turn: 100, steepest: 2.5, strideWalk: 1.1, strideRun: 2.4 },
    chamois: { alert: 120, flee: 70, walk: 0.8, run: 11, turn: 140, steepest: 2.0, strideWalk: 1.1, strideRun: 3.2 }
};

type State = 'graze' | 'walk' | 'look' | 'flee';

interface Animal {
    kind: Kind;
    rig: Quadruped;
    habit: Habit;
    herd: Herd;
    x: number; z: number; y: number;
    heading: number;            // degrees
    speed: number;
    state: State;
    timer: number;
    goalX: number; goalZ: number;
    phase: number;              // the gait cycle
    neck: number;               // degrees down (grazing) .. up
    pitch: number;              // degrees, the body along the slope
    scale: number;
}

interface Herd { x: number; z: number; radius: number; animals: Animal[]; shown: boolean; alarmed: number }

interface HareState { rig: Hare; x: number; z: number; y: number; heading: number; hop: number; fleeing: number; timer: number; home: [number, number]; shown: boolean }

interface Bird {
    rig: Chough;
    flock: Flock;
    x: number; y: number; z: number;
    heading: number;            // degrees
    bank: number;
    angle: number;              // around the flock's circle
    radius: number;
    height: number;             // above the circle's centre
    flap: number;
    state: 'fly' | 'land' | 'perched';
    landX: number; landZ: number;
    timer: number;
    hop: number;
}

interface Flock { x: number; z: number; y: number; birds: Bird[]; shown: boolean }

function rand(seed: number) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function angleTo(from: number, to: number) {
    return ((to - from + 540) % 360) - 180;
}

export class Wildlife {
    private readonly ground: ResortGround;
    private readonly root = new pc.Entity('Wildlife');
    private readonly herds: Herd[] = [];
    private readonly hares: HareState[] = [];
    private readonly flocks: Flock[] = [];
    private readonly forest: (x: number, z: number) => number;
    private time = 0;
    private readonly random = rand(4478);
    private readonly cameraRight = new pc.Vec3();

    constructor(ground: ResortGround, macro: MacroMaps, forest: (x: number, z: number) => number, places: { name: string; x: number; z: number }[]) {
        this.ground = ground;
        this.forest = forest;
        app.root.addChild(this.root);
        this.settle = this.settling(macro, places);
    }

    // Puts the animals out on the mountain, a herd at a time (all at once
    // the game stood still for a fifth of a second): run by resortGame.ts
    readonly settle: Generator<void>;

    private *settling(macro: MacroMaps, places: { name: string; x: number; z: number }[]): Generator<void> {
        const ground = this.ground;
        const r = this.random;
        const resort = ground.resort;
        const named = (re: RegExp) => [
            ...(resort.peaks ?? []).filter(p => re.test(p.name)).map(p => p.point),
            ...(resort.railStops ?? []).filter(p => re.test(p.name)).map(p => p.point)
        ];

        // ---- ibex: the rocky slopes around the Riffelhorn, Gornergrat,
        // Hohtälli and the Rote Nase
        const ibexAnchors = [...named(/^riffelhorn$/i), ...named(/^gornergrat$/i), ...named(/^hohtälli$/i), ...named(/^rote nase$/i)];
        for (const [ax, az] of ibexAnchors) {
            yield;
            const spot = this.findSpot(ax, az, 900, 2550, 3300, 0.25, 0.75, 70, 0, 1);
            if (!spot) continue;
            const count = 4 + Math.floor(r() * 5);
            const herd = this.addHerd(spot[0], spot[1], 45);
            for (let i = 0; i < count; i++) {
                const male = i < 2 + Math.floor(r() * 2);
                this.addAnimal(herd, male ? 'ibex' : 'ibexFemale', macro, male ? 0.92 + r() * 0.12 : (i === count - 1 ? 0.62 : 0.9 + r() * 0.1));
            }
        }

        // ---- chamois: steep slopes at the forest's upper edge, near the
        // high hamlets and restaurants (Findeln, Riffelalp, Furi, Sunnegga...)
        const forestPlaces = places.filter(p => {
            const y = ground.surfaceHeight(p.x, p.z);
            return y > 1850 && y < 2450;
        });
        const chamoisSpots: [number, number][] = [];
        for (let tries = 0; tries < forestPlaces.length * 3 && chamoisSpots.length < 6; tries++) {
            const p = forestPlaces[Math.floor(r() * forestPlaces.length)];
            if (!p) break;
            yield;
            const spot = this.findSpot(p.x, p.z, 1100, 2000, 2700, 0.4, 0.85, 90, 0.02, 0.6);
            if (!spot || chamoisSpots.some(([x, z]) => Math.hypot(x - spot[0], z - spot[1]) < 900)) continue;
            chamoisSpots.push(spot);
            const herd = this.addHerd(spot[0], spot[1], 35);
            const count = 2 + Math.floor(r() * 4);
            for (let i = 0; i < count; i++) this.addAnimal(herd, 'chamois', macro, i === count - 1 && count > 3 ? 0.72 : 0.9 + r() * 0.12);
        }

        // ---- mountain hares: the forest edges, gentler ground
        const hareSpots: [number, number][] = [];
        for (let tries = 0; tries < 60 && hareSpots.length < 10; tries++) {
            const p = forestPlaces[Math.floor(r() * forestPlaces.length)];
            if (!p) break;
            yield;
            const spot = this.findSpot(p.x, p.z, 900, 1800, 2500, 0, 0.6, 30, 0.04, 0.8);
            if (!spot || hareSpots.some(([x, z]) => Math.hypot(x - spot[0], z - spot[1]) < 300)) continue;
            hareSpots.push(spot);
            const rig = createHare(macro, this.root);
            rig.root.enabled = false;
            this.hares.push({ rig, x: spot[0], z: spot[1], y: 0, heading: r() * 360, hop: 0, fleeing: 0, timer: 0, home: spot, shown: false });
        }

        // ---- choughs: around the mountain restaurants and stations high up
        // (the highest first; a flock every 1.5 km or so, ten at most)
        const high = places.filter(p => ground.surfaceHeight(p.x, p.z) > 2300)
            .sort((a, b) => ground.surfaceHeight(b.x, b.z) - ground.surfaceHeight(a.x, a.z));
        const flockSpots: { x: number; z: number }[] = [];
        for (const p of high) {
            if (flockSpots.length >= 10 || flockSpots.some(f => Math.hypot(f.x - p.x, f.z - p.z) < 1500)) continue;
            flockSpots.push(p);
            yield;
            const flock: Flock = { x: p.x, z: p.z, y: ground.surfaceHeight(p.x, p.z), birds: [], shown: false };
            const count = 6 + Math.floor(r() * 7);
            for (let i = 0; i < count; i++) {
                const rig = createChough(macro, this.root);
                rig.root.enabled = false;
                flock.birds.push({
                    rig, flock, x: p.x, y: flock.y + 30, z: p.z, heading: 0, bank: 0,
                    angle: r() * Math.PI * 2, radius: 25 + r() * 45, height: 18 + r() * 40, flap: r() * 10,
                    state: 'fly', landX: 0, landZ: 0, timer: 5 + r() * 30, hop: 0
                });
            }
            this.flocks.push(flock);
        }
        const animals = this.herds.reduce((n, h) => n + h.animals.length, 0);
        console.log(`ALPINE: wildlife: ${animals} ibex and chamois in ${this.herds.length} herds, ${this.hares.length} hares, ${this.flocks.reduce((n, f) => n + f.birds.length, 0)} choughs`);
    }

    // A spot near (x, z) the animal likes: its height band, its slope,
    // away from the pistes and lifts, the forest as it wants it
    private findSpot(x: number, z: number, reach: number, low: number, highest: number, minSlope: number, maxSlope: number,
        pisteGap: number, minForest: number, maxForest: number): [number, number] | null {
        const r = this.random;
        let best: [number, number] | null = null, bestScore = -Infinity;
        for (let i = 0; i < 160; i++) {
            const a = r() * Math.PI * 2, d = Math.sqrt(r()) * reach;
            const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
            const y = this.ground.surfaceHeight(px, pz);
            if (y < low || y > highest) continue;
            const slope = this.slope(px, pz);
            if (slope < minSlope || slope > maxSlope) continue;
            const f = this.forest(px, pz);
            if (f < minForest || f > maxForest) continue;
            let clear = true;
            for (const [ox, oz] of [[0, 0], [pisteGap, 0], [-pisteGap, 0], [0, pisteGap], [0, -pisteGap]]) {
                if (this.ground.pisteHit(px + ox, pz + oz)) { clear = false; break; }
            }
            if (!clear) continue;
            const score = -Math.abs(slope - (minSlope + maxSlope) / 2) + r() * 0.3;
            if (score > bestScore) { bestScore = score; best = [px, pz]; }
        }
        return best;
    }

    private slope(x: number, z: number) {
        const h = (a: number, b: number) => this.ground.surfaceHeight(a, b);
        return Math.hypot(h(x + 4, z) - h(x - 4, z), h(x, z + 4) - h(x, z - 4)) / 8;
    }

    private addHerd(x: number, z: number, radius: number): Herd {
        const herd: Herd = { x, z, radius, animals: [], shown: false, alarmed: 0 };
        this.herds.push(herd);
        return herd;
    }

    private addAnimal(herd: Herd, kind: Kind, macro: MacroMaps, scale: number) {
        const r = this.random;
        const rig = createQuadruped(kind, macro, this.root);
        rig.root.setLocalScale(scale, scale, scale);
        rig.root.enabled = false;
        const a = r() * Math.PI * 2, d = Math.sqrt(r()) * herd.radius;
        const x = herd.x + Math.cos(a) * d, z = herd.z + Math.sin(a) * d;
        herd.animals.push({
            kind, rig, habit: HABITS[kind], herd, x, z, y: this.ground.surfaceHeight(x, z),
            heading: r() * 360, speed: 0, state: 'graze', timer: r() * 8, goalX: x, goalZ: z,
            phase: r(), neck: 0, pitch: 0, scale
        });
    }

    // ---------- EACH FRAME ----------

    // The animals drawn now, for the photo book (photoSpots.ts): where they
    // are and about how big (metres)
    photoTargets(): { kind: 'ibex' | 'ibexFemale' | 'chamois' | 'hare' | 'chough'; x: number; y: number; z: number; size: number }[] {
        const out: ReturnType<Wildlife['photoTargets']> = [];
        for (const herd of this.herds) {
            if (!herd.shown) continue;
            for (const a of herd.animals) out.push({ kind: a.kind, x: a.x, y: a.y + 0.6 * a.scale, z: a.z, size: (a.kind === 'chamois' ? 0.9 : 1.1) * a.scale });
        }
        for (const h of this.hares) if (h.shown) out.push({ kind: 'hare', x: h.x, y: h.y + 0.2, z: h.z, size: 0.45 });
        for (const f of this.flocks) {
            if (!f.shown) continue;
            for (const b of f.birds) out.push({ kind: 'chough', x: b.x, y: b.y + 0.15, z: b.z, size: 0.6 });
        }
        return out;
    }

    update(dt: number, camera: pc.Entity) {
        this.time += dt;
        const cam = camera.getPosition();
        this.cameraRight.copy(camera.right);
        // (people about: you, walking or skiing)
        const px = player.x, pz = player.z;
        for (const herd of this.herds) {
            const shown = Math.hypot(herd.x - cam.x, herd.z - cam.z) < DRAWN + herd.radius;
            if (shown !== herd.shown) {
                herd.shown = shown;
                for (const a of herd.animals) a.rig.root.enabled = shown;
            }
            if (!shown) continue;
            herd.alarmed = Math.max(0, herd.alarmed - dt);
            for (const a of herd.animals) this.moveAnimal(a, dt, px, pz, cam);
        }
        for (const hare of this.hares) this.moveHare(hare, dt, px, pz, cam);
        for (const flock of this.flocks) {
            const shown = Math.hypot(flock.x - cam.x, flock.z - cam.z) < DRAWN + 200;
            if (shown !== flock.shown) {
                flock.shown = shown;
                for (const b of flock.birds) b.rig.root.enabled = shown;
            }
            if (!shown) continue;
            for (const b of flock.birds) this.moveBird(b, dt, px, pz, cam);
        }
    }

    // ---- ibex and chamois ----
    private moveAnimal(a: Animal, dt: number, px: number, pz: number, cam: pc.Vec3) {
        const h = a.habit, herd = a.herd;
        const toPlayer = Math.hypot(px - a.x, pz - a.z);
        // (a fast skier coming at it is frightening from further away)
        const fright = player.speed > 8 ? 1.6 : 1;
        a.timer -= dt;

        if (toPlayer < h.flee * fright || (herd.alarmed > 0 && a.state !== 'flee' && toPlayer < h.alert * 1.3)) {
            if (a.state !== 'flee') {
                a.state = 'flee';
                a.timer = 4 + this.random() * 3;
                if (a.kind === 'chamois' && herd.alarmed <= 0) this.whistle(a.x, a.y, a.z, cam);
                herd.alarmed = 3;
                // away from you, and uphill (to the rocks: safety)
                const away = Math.atan2(a.x - px, a.z - pz);
                const [gx, gz] = this.gradient(a.x, a.z);
                const up = Math.atan2(gx, gz);
                const dir = away + angleTo(away * 180 / Math.PI, up * 180 / Math.PI) * Math.PI / 180 * 0.35;
                const run = 30 + h.flee * 1.5;
                a.goalX = a.x + Math.sin(dir) * run;
                a.goalZ = a.z + Math.cos(dir) * run;
            }
        } else if (a.state === 'flee') {
            if (a.timer <= 0) { a.state = 'look'; a.timer = 5 + this.random() * 6; }
        } else if (toPlayer < h.alert * fright) {
            if (a.state !== 'look') { a.state = 'look'; a.timer = 4 + this.random() * 4; }
            if (a.timer <= 0) a.timer = 2;          // (keeps watching while you're there)
        } else if (a.timer <= 0) {
            // graze a while, then a few steps to a new spot in the herd
            const r = this.random();
            if (a.state === 'graze' && r < 0.55) {
                a.state = 'walk';
                const ang = this.random() * Math.PI * 2, d = Math.sqrt(this.random()) * herd.radius;
                // (back towards the herd if it wandered off)
                const hx = herd.x + Math.cos(ang) * d, hz = herd.z + Math.sin(ang) * d;
                a.goalX = Math.hypot(a.x - herd.x, a.z - herd.z) > herd.radius ? hx : a.x + (hx - a.x) * 0.4;
                a.goalZ = Math.hypot(a.x - herd.x, a.z - herd.z) > herd.radius ? hz : a.z + (hz - a.z) * 0.4;
                a.timer = 12;
            } else {
                a.state = r < 0.8 ? 'graze' : 'look';
                a.timer = 5 + this.random() * 12;
            }
        }

        // where to go, how fast
        let want = 0, face = a.heading;
        if (a.state === 'walk' || a.state === 'flee') {
            const dx = a.goalX - a.x, dz = a.goalZ - a.z, d = Math.hypot(dx, dz);
            if (d < 1.5) {
                if (a.state === 'walk') { a.state = 'graze'; a.timer = 4 + this.random() * 10; }
                else a.timer = Math.min(a.timer, 0.3);
            } else {
                face = Math.atan2(dx, dz) * 180 / Math.PI;
                want = a.state === 'flee' ? h.run : h.walk;
            }
        } else if (a.state === 'look') {
            face = Math.atan2(px - a.x, pz - a.z) * 180 / Math.PI;
        } else if (a.state === 'graze' && Math.sin(this.time * 0.7 + a.phase * 20) > 0.92) {
            want = 0.25;         // (a step or two, nose in the snow)
        }
        // only turn the whole body slowly when standing (a look turns the head first)
        const turn = angleTo(a.heading, face);
        const turnRate = h.turn * (a.state === 'look' ? 0.35 : 1);
        a.heading += Math.max(-turnRate * dt, Math.min(turnRate * dt, turn));
        a.speed += (want - a.speed) * Math.min(1, dt * (want > a.speed ? 2.5 : 4));

        // too steep ahead (cliffs): turn along the slope instead
        const rad = a.heading * Math.PI / 180;
        const ahead = this.ground.surfaceHeight(a.x + Math.sin(rad) * 2, a.z + Math.cos(rad) * 2);
        const here = this.ground.surfaceHeight(a.x, a.z);
        if (Math.abs(ahead - here) / 2 > h.steepest && a.speed > 0.2) a.heading += 90 * dt * 2;
        a.x += Math.sin(rad) * a.speed * dt;
        a.z += Math.cos(rad) * a.speed * dt;
        a.y = this.ground.surfaceHeight(a.x, a.z);

        // the body along the slope (front and back legs on the ground)
        const len = 0.5 * a.scale;
        const front = this.ground.surfaceHeight(a.x + Math.sin(rad) * len, a.z + Math.cos(rad) * len);
        const back = this.ground.surfaceHeight(a.x - Math.sin(rad) * len, a.z - Math.cos(rad) * len);
        // (a real one keeps its body fairly level on a steep slope, legs
        // reaching further down on the low side)
        const pitch = Math.max(-22, Math.min(22, Math.atan2(front - back, len * 2) * 180 / Math.PI * 0.7));
        a.pitch += (pitch - a.pitch) * Math.min(1, dt * 6);

        // neck: down grazing, up looking (higher when alarmed)
        const neckWant = a.state === 'graze' ? 62 : a.state === 'look' ? -14 : a.state === 'flee' ? 6 : 18;
        a.neck += (neckWant - a.neck) * Math.min(1, dt * 2.5);

        const rig = a.rig;
        rig.root.setPosition(a.x, a.y, a.z);
        rig.root.setEulerAngles(0, a.heading, 0);
        // (a little lower on a slope: the legs reach down to it)
        rig.body.setLocalEulerAngles(-a.pitch, 0, 0);
        let headYaw = 0;
        if (a.state === 'look') headYaw = Math.max(-70, Math.min(70, angleTo(a.heading, Math.atan2(px - a.x, pz - a.z) * 180 / Math.PI)));
        rig.neck.setLocalEulerAngles(rig.neckRest + a.neck * 0.75, headYaw * 0.6, 0);
        rig.head.setLocalEulerAngles(28 + a.neck * 0.3, headYaw * 0.4, 0);

        // legs: walk (each foot in turn) or gallop (the hind pair, then
        // the front pair, with the back flexing)
        const near = Math.hypot(a.x - cam.x, a.z - cam.z) < ANIMATED;
        const running = a.speed > 2.5;
        const stride = (running ? h.strideRun : h.strideWalk) * a.scale;
        a.phase = (a.phase + a.speed * dt / stride) % 1;
        if (!near && a.speed < 0.1) return;
        const amount = Math.min(1, a.speed / 0.4);
        const order = running ? [0.55, 0.62, 0, 0.08] : [0.25, 0.75, 0, 0.5];     // LF, RF, LH, RH
        const swing = running ? 42 : 22;
        rig.legs.forEach((leg, i) => {
            const p = (a.phase + order[i]) * Math.PI * 2;
            const s = Math.sin(p);
            const lift = Math.max(0, Math.cos(p));         // (the foot off the ground: the leg folds)
            // (+ = the foot forwards; turning about x the other way)
            const upper = leg.rest + s * swing * amount * (leg.front ? 1 : 0.85);
            // the knee (front) folds the foot back as it lifts; the hock
            // (hind) brings it forwards
            const lower = leg.restLower + (leg.front ? -1 : 0.6) * lift * (running ? 70 : 40) * amount;
            leg.upper.setLocalEulerAngles(-upper, 0, 0);
            leg.lower.setLocalEulerAngles(-lower, 0, 0);
        });
        if (running) {
            const bound = Math.sin(a.phase * Math.PI * 4);
            rig.body.setLocalPosition(0, rig.bodyY + Math.abs(bound) * 0.06, 0);
            rig.body.setLocalEulerAngles(-a.pitch + bound * 4, 0, 0);
        } else {
            rig.body.setLocalPosition(0, rig.bodyY + Math.sin(a.phase * Math.PI * 4) * 0.01 * amount, 0);
        }
    }

    private gradient(x: number, z: number): [number, number] {
        const h = (a: number, b: number) => this.ground.surfaceHeight(a, b);
        return [(h(x + 5, z) - h(x - 5, z)) / 10, (h(x, z + 5) - h(x, z - 5)) / 10];
    }

    // ---- hares ----
    private moveHare(hare: HareState, dt: number, px: number, pz: number, cam: pc.Vec3) {
        const shown = Math.hypot(hare.x - cam.x, hare.z - cam.z) < 350;
        if (shown !== hare.shown) { hare.shown = shown; hare.rig.root.enabled = shown; }
        if (!shown) return;
        const d = Math.hypot(px - hare.x, pz - hare.z);
        if (d < (player.speed > 6 ? 22 : 12) && hare.fleeing <= 0) { hare.fleeing = 3 + this.random() * 2; hare.timer = 0; }
        const rig = hare.rig;
        if (hare.fleeing > 0) {
            hare.fleeing -= dt;
            // zig-zags away from you
            hare.timer -= dt;
            if (hare.timer <= 0) {
                const away = Math.atan2(hare.x - px, hare.z - pz) * 180 / Math.PI;
                hare.heading = away + (this.random() - 0.5) * 80;
                hare.timer = 0.5 + this.random() * 0.5;
            }
            const rad = hare.heading * Math.PI / 180;
            hare.x += Math.sin(rad) * 9 * dt;
            hare.z += Math.cos(rad) * 9 * dt;
            hare.hop = (hare.hop + dt * 3.2) % 1;
        } else {
            // sits still; now and then a hop or two, back towards home
            hare.hop = hare.hop > 0 ? Math.min(1, hare.hop + dt * 2.5) % 1 : 0;
            if (hare.hop === 0 && this.random() < dt * 0.08) {
                hare.hop = 0.001;
                const [hx, hz] = hare.home;
                hare.heading = Math.hypot(hx - hare.x, hz - hare.z) > 30 ? Math.atan2(hx - hare.x, hz - hare.z) * 180 / Math.PI : hare.heading + (this.random() - 0.5) * 120;
            }
            if (hare.hop > 0) {
                const rad = hare.heading * Math.PI / 180;
                hare.x += Math.sin(rad) * 2.2 * dt;
                hare.z += Math.cos(rad) * 2.2 * dt;
            }
        }
        hare.y = this.ground.surfaceHeight(hare.x, hare.z);
        const up = hare.hop > 0 ? Math.sin(hare.hop * Math.PI) * (hare.fleeing > 0 ? 0.35 : 0.15) : 0;
        rig.root.setPosition(hare.x, hare.y + up, hare.z);
        rig.root.setEulerAngles(0, hare.heading, 0);
        // stretched out mid-hop, nose up at the take-off, down at the landing
        rig.body.setLocalEulerAngles(hare.hop > 0 ? Math.cos(hare.hop * Math.PI) * -18 : 0, 0, 0);
        rig.body.setLocalScale(1, 1, hare.hop > 0 ? 1 + Math.sin(hare.hop * Math.PI) * 0.35 : 1);
        // ears: up and twitching when sitting, laid back when running
        const twitch = Math.sin(this.time * 7 + hare.home[0]) > 0.97 ? 10 : 0;
        rig.ears.setLocalEulerAngles(hare.fleeing > 0 ? -45 : -5 + twitch, 0, 0);
    }

    // ---- choughs ----
    private moveBird(b: Bird, dt: number, px: number, pz: number, cam: pc.Vec3) {
        const f = b.flock;
        b.timer -= dt;
        const d = Math.hypot(px - b.x, pz - b.z);
        // people at the restaurant (you, standing still on the terrace)
        // bring them down; only in daylight
        const minutes = clockMinutes();
        const day = minutes > 8 * 60 && minutes < 17 * 60 + 30;
        const visitor = Math.hypot(px - f.x, pz - f.z) < 40 && player.speed < 1.5;
        let flap = 0;

        if (b.state === 'fly') {
            // circling and playing in the wind over the restaurant
            const speed = 11;
            b.angle += speed / b.radius * dt;
            b.height += Math.sin(this.time * 0.3 + b.radius) * dt * 2;
            b.height = Math.max(12, Math.min(70, b.height));
            const tx = f.x + Math.cos(b.angle) * b.radius, tz = f.z + Math.sin(b.angle) * b.radius;
            const ty = Math.max(f.y, this.ground.surfaceHeight(tx, tz)) + b.height;
            this.steerTo(b, tx, ty, tz, speed, dt);
            flap = Math.sin(this.time * 2 + b.radius) > 0.6 ? 1 : 0;      // (mostly gliding, a few beats now and then)
            if (day && b.timer <= 0 && (visitor || this.random() < 0.3)) {
                b.state = 'land';
                const a = this.random() * Math.PI * 2, r = visitor ? 3 + this.random() * 5 : 6 + this.random() * 14;
                b.landX = (visitor ? px : f.x) + Math.cos(a) * r;
                b.landZ = (visitor ? pz : f.z) + Math.sin(a) * r;
            } else if (b.timer <= 0) b.timer = 10 + this.random() * 20;
        } else if (b.state === 'land') {
            const gy = this.ground.surfaceHeight(b.landX, b.landZ);
            const dx = b.landX - b.x, dz = b.landZ - b.z, dist = Math.hypot(dx, dz);
            this.steerTo(b, b.landX, gy + Math.min(dist * 0.5, 30) + 0.08, b.landZ, Math.max(3, Math.min(11, dist * 0.6)), dt);
            flap = dist < 6 ? 1 : 0.3;
            if (dist < 0.6 && Math.abs(b.y - gy - 0.08) < 0.8) {
                b.state = 'perched';
                b.y = gy + 0.08;
                b.timer = 8 + this.random() * 25;
                b.bank = 0;
            }
        } else {
            // on the ground: hops about, looks around; off when you come
            // too close (or when it's had enough)
            b.y = this.ground.surfaceHeight(b.x, b.z) + 0.08;
            if (b.hop > 0) {
                b.hop = Math.min(1, b.hop + dt * 4);
                const rad = b.heading * Math.PI / 180;
                b.x += Math.sin(rad) * 0.9 * dt; b.z += Math.cos(rad) * 0.9 * dt;
                b.y += Math.sin(b.hop * Math.PI) * 0.08;
                if (b.hop >= 1) b.hop = 0;
            } else if (this.random() < dt * 0.6) {
                b.hop = 0.001;
                b.heading += (this.random() - 0.5) * 140;
            }
            if (d < 2.2 || b.timer <= 0 || !day) {
                b.state = 'fly';
                b.timer = 15 + this.random() * 30;
                b.height = 15 + this.random() * 30;
                b.angle = Math.atan2(b.z - f.z, b.x - f.x);
                if (d < 2.2) this.call(b.x, b.y, b.z, cam);
            }
        }
        if (b.state !== 'perched' && this.random() < dt * 0.05 && d < 150) this.call(b.x, b.y, b.z, cam);

        // the body and the wings
        const rig = b.rig;
        rig.root.setPosition(b.x, b.y, b.z);
        rig.root.setEulerAngles(0, b.heading, b.state === 'perched' ? 0 : -b.bank);
        rig.legs.enabled = b.state !== 'fly';
        const near = Math.hypot(b.x - cam.x, b.z - cam.z) < ANIMATED;
        if (b.state === 'perched') {
            // folded along the back
            rig.wings[0].setLocalEulerAngles(0, 78, -8);
            rig.wings[1].setLocalEulerAngles(0, -78, 8);
        } else if (near || flap > 0) {
            b.flap += dt * (flap > 0 ? 11 : 0);
            const beat = flap > 0 ? Math.sin(b.flap) * 38 * flap : 6;         // (gliding: wings held slightly up)
            rig.wings[0].setLocalEulerAngles(0, 0, -beat);
            rig.wings[1].setLocalEulerAngles(0, 0, beat);
        }
    }

    // Fly towards a point: turn (banking into the turn) and climb or sink
    private steerTo(b: Bird, x: number, y: number, z: number, speed: number, dt: number) {
        const want = Math.atan2(x - b.x, z - b.z) * 180 / Math.PI;
        const turn = angleTo(b.heading, want);
        const rate = Math.max(-160, Math.min(160, turn * 2.5));
        b.heading += rate * dt;
        b.bank += (Math.max(-45, Math.min(45, rate * 0.4)) - b.bank) * Math.min(1, dt * 3);
        const rad = b.heading * Math.PI / 180;
        b.x += Math.sin(rad) * speed * dt;
        b.z += Math.cos(rad) * speed * dt;
        b.y += Math.max(-6, Math.min(6, (y - b.y) * 1.5)) * dt;
        // never into the slope
        b.y = Math.max(b.y, this.ground.surfaceHeight(b.x, b.z) + 0.08);
    }

    // ---------- SOUNDS ----------

    // where a sound is: how loud and from which side
    private place(x: number, y: number, z: number, cam: pc.Vec3, loud: number, reach: number) {
        const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
        const d = Math.hypot(dx, dy, dz);
        const volume = loud / (1 + (d / reach) ** 2);
        const pan = d > 0.1 ? (dx * this.cameraRight.x + dz * this.cameraRight.z) / d : 0;
        return { volume, pan, delay: d / 340 };
    }

    // a chamois' alarm: a sharp, hissing whistle through the nose
    private whistle(x: number, y: number, z: number, cam: pc.Vec3) {
        const ctx = soundSystem();
        if (!ctx) return;
        const { volume, pan, delay } = this.place(x, y, z, cam, 0.16, 70);
        if (volume < 0.003) return;
        const t = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(2300, t);
        osc.frequency.exponentialRampToValueAtTime(1900, t + 0.55);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(volume, t + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        osc.connect(gain).connect(panner).connect(soundOutput());
        osc.start(t);
        osc.stop(t + 0.65);
    }

    // a chough's call: a high, rolling "chrrreee"
    private call(x: number, y: number, z: number, cam: pc.Vec3) {
        const ctx = soundSystem();
        if (!ctx) return;
        const { volume, pan, delay } = this.place(x, y, z, cam, 0.05, 25);
        if (volume < 0.002) return;
        const t = ctx.currentTime + delay;
        const length = 0.22 + Math.random() * 0.12;
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        const base = 2500 + Math.random() * 500;
        osc.frequency.setValueAtTime(base * 0.85, t);
        osc.frequency.linearRampToValueAtTime(base * 1.12, t + length * 0.6);
        osc.frequency.linearRampToValueAtTime(base, t + length);
        // (the roll: the loudness trembles quickly)
        const trem = ctx.createOscillator();
        trem.frequency.value = 38;
        const tremDepth = ctx.createGain();
        tremDepth.gain.value = 0.5;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = base * 1.1;
        filter.Q.value = 4;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(volume, t + 0.02);
        gain.gain.linearRampToValueAtTime(volume * 0.7, t + length * 0.7);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
        trem.connect(tremDepth).connect(gain.gain);
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        osc.connect(filter).connect(gain).connect(panner).connect(soundOutput());
        osc.start(t); trem.start(t);
        osc.stop(t + length + 0.05); trem.stop(t + length + 0.05);
    }
}
