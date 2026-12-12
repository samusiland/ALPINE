// Other people on the mountain (NPCs = "non-player characters").
//
// Two kinds share the pistes with you:
//   • ADULT SKIERS who carve S-turns down a piste on their own
//   • SKI-SCHOOL CLASSES: an instructor in front with a line of kids
//     following exactly in their tracks (a "snake" of little skiers)
//
// They are not physics skiers like the player. Each one follows a real
// piste line from the map data: it moves along the line and swings left and
// right of it to make turns. That is cheap, so many of them can be on the
// mountain at once, and it keeps them on the piste.
//
// Ski into one and it tumbles over: you get points (the combo from the
// trick system counts too, so knocking a whole class over in a row adds up).
// After a few seconds they get back up and carry on.
//
// Only people near you exist: when one is far away, it is moved to a piste
// close to you again ("recycled"), so the mountain always feels busy.

import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { player } from '../player';
import { scoreKnockdown } from '../tricks';
import type { ResortGround, PisteShape } from './resortGround.ts';

const ADULTS = 16;
const CLASSES = 3;
const KIDS_PER_CLASS = 5;
const KID_SCALE = 0.62;
const KID_SPACING = 2.6;          // metres between kids in the snake

const SPAWN_NEAR = 60;            // never appear closer than this (no popping in)
const SPAWN_FAR = 450;
const RECYCLE_DISTANCE = 650;     // further away than this: move near the player again
const VISIBLE_DISTANCE = 600;

const HIT_DISTANCE = 0.95;        // metres between centres that counts as a hit
const HIT_MIN_SPEED = 2.5;        // m/s: slower than this you just bump past
const DOWN_TIME = 3.5;            // seconds lying in the snow
const GET_UP_TIME = 0.7;

const ADULT_POINTS = 100;
const INSTRUCTOR_POINTS = 150;
const KID_POINTS = 50;
const WHOLE_CLASS_BONUS = 300;

// ---------- Piste lines, prepared for following ----------

interface Line {
    shape: PisteShape;
    length: number;
    downhill: 1 | -1;             // +1: the line is drawn top to bottom
    easy: boolean;                // good for a ski school
    minX: number; maxX: number; minZ: number; maxZ: number;
}

interface LinePoint { x: number; z: number; dirX: number; dirZ: number; half: number }

// The point `d` metres along a line, its direction and the piste half-width there
function pointOnLine(shape: PisteShape, d: number): LinePoint {
    const { points, along, halves } = shape;
    const last = along.length - 1;
    d = Math.max(0, Math.min(along[last], d));
    // binary search for the piece that contains d
    let lo = 1, hi = last;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (along[mid] < d) lo = mid + 1; else hi = mid;
    }
    const [ax, az] = points[lo - 1], [bx, bz] = points[lo];
    const piece = along[lo] - along[lo - 1] || 1;
    const t = (d - along[lo - 1]) / piece;
    return {
        x: ax + (bx - ax) * t,
        z: az + (bz - az) * t,
        dirX: (bx - ax) / piece,
        dirZ: (bz - az) / piece,
        half: halves[lo]
    };
}

// ---------- The figures (one mesh per colour scheme) ----------

const JACKETS: RGB[] = [[200, 30, 25], [25, 70, 160], [235, 235, 230], [30, 30, 32], [240, 150, 20], [20, 120, 95], [120, 40, 140], [95, 160, 210]];
const PANTS: RGB[] = [[25, 28, 35], [40, 45, 55], [230, 228, 220], [70, 50, 35], [20, 40, 80]];
const HELMETS: RGB[] = [[20, 20, 22], [235, 235, 235], [200, 30, 25], [30, 60, 120]];
const KID_JACKETS: RGB[] = [[240, 70, 140], [70, 170, 230], [130, 200, 60], [250, 200, 30], [150, 90, 220]];
const BIBS: RGB[] = [[255, 225, 0], [255, 120, 0]];   // the bright vests ski schools give kids
const INSTRUCTOR_JACKET: RGB = [205, 20, 30];          // red, like Swiss ski-school instructors
const SKIN: RGB = [222, 172, 140];
const GLOVE: RGB = [25, 25, 28];
const BOOT: RGB = [45, 48, 55];
const POLE: RGB = [150, 155, 160];
const GOGGLE: RGB = [40, 120, 160];

interface Look { jacket: RGB; pants: RGB; helmet: RGB; skis: RGB; bib?: RGB; poles: boolean }

// A skier in a relaxed skiing stance, feet at (0,0,0), facing +z
function buildFigure(look: Look): MeshBuilder {
    const m = new MeshBuilder();
    for (const s of [-1, 1]) {
        const x = 0.11 * s;
        // ski, boot, shin and thigh
        m.addRoundedBox([x, 0.02, 0.12], [0.09, 0.03, 1.66], 0.3, look.skis);
        m.addRoundedBox([x, 0.16, 0.02], [0.12, 0.28, 0.3], 0.3, BOOT);
        m.addBeam([x, 0.27, 0.04], [x * 1.05, 0.6, 0.2], 0.075, look.pants);
        m.addBeam([x * 1.05, 0.6, 0.2], [x * 1.1, 0.94, -0.04], 0.095, look.pants);
        m.addEllipsoid([x * 1.05, 0.6, 0.2], [0.085, 0.085, 0.085], { sides: 8, stacks: 6, color: look.pants });
        // arm: shoulder → elbow → hand, then the pole
        const shoulder: Vec3Tuple = [0.2 * s, 1.38, 0.05];
        const elbow: Vec3Tuple = [0.27 * s, 1.14, 0.2];
        const hand: Vec3Tuple = [0.25 * s, 1.04, 0.4];
        m.addBeam(shoulder, elbow, 0.065, look.jacket);
        m.addBeam(elbow, hand, 0.055, look.jacket);
        m.addEllipsoid(hand, [0.05, 0.055, 0.06], { sides: 8, stacks: 6, color: GLOVE });
        if (look.poles) m.addBeam(hand, [0.31 * s, 0.08, -0.25], 0.011, POLE, 5);
    }
    // hips, body and shoulders (leaning forward a little)
    m.addEllipsoid([0, 0.97, -0.05], [0.19, 0.12, 0.14], { sides: 12, stacks: 8, color: look.pants });
    m.addBeam([0, 1.0, -0.04], [0, 1.36, 0.06], 0.175, look.jacket, 12);
    m.addEllipsoid([0, 1.38, 0.06], [0.22, 0.1, 0.14], { sides: 12, stacks: 8, color: look.jacket });
    if (look.bib) {
        m.addBeam([0, 1.04, -0.03], [0, 1.34, 0.06], 0.182, look.bib, 12);
    }
    // neck, head, helmet and goggles
    m.addBeam([0, 1.42, 0.08], [0, 1.5, 0.11], 0.06, look.jacket);
    m.addEllipsoid([0, 1.6, 0.12], [0.095, 0.11, 0.1], { sides: 12, stacks: 8, color: SKIN });
    m.addEllipsoid([0, 1.61, 0.11], [0.115, 0.12, 0.12], { sides: 12, stacks: 6, to: Math.PI * 0.55, color: look.helmet });
    m.addRoundedBox([0, 1.6, 0.21], [0.17, 0.055, 0.04], 0.4, GOGGLE);
    return m;
}

function pick<T>(list: T[], random: () => number): T {
    return list[Math.floor(random() * list.length) % list.length];
}

// ---------- One person ----------

type Kind = 'adult' | 'instructor' | 'kid';

class Person {
    readonly root = new pc.Entity('Skier NPC');
    private readonly tilt = new pc.Entity('tilt');     // follows the slope and leans into turns
    private readonly body = new pc.Entity('body');     // spins while tumbling
    x = 0; z = 0; y = 0;
    heading = 0;
    lean = 0;

    // knocked over?
    down = 0;                     // seconds left lying in the snow (0 = skiing)
    standing = 1;                 // 0 = lying, 1 = upright (for getting up smoothly)
    private slideX = 0; private slideZ = 0; private spin = 0; private roll = 0;
    private fallSide = 1;

    readonly kind: Kind;

    constructor(kind: Kind, mesh: pc.Mesh) {
        this.kind = kind;
        this.body.addComponent('render', {
            meshInstances: [new pc.MeshInstance(mesh, vertexColorMaterial)],
            castShadows: true,
            receiveShadows: true
        });
        if (kind === 'kid') this.body.setLocalScale(KID_SCALE, KID_SCALE, KID_SCALE);
        this.tilt.addChild(this.body);
        this.root.addChild(this.tilt);
        this.root.enabled = false;
        app.root.addChild(this.root);
    }

    get points(): number {
        return this.kind === 'kid' ? KID_POINTS : this.kind === 'instructor' ? INSTRUCTOR_POINTS : ADULT_POINTS;
    }

    get label(): string {
        return this.kind === 'kid' ? 'KID DOWN' : this.kind === 'instructor' ? 'INSTRUCTOR DOWN' : 'SKIER DOWN';
    }

    get radius(): number {
        return this.kind === 'kid' ? HIT_DISTANCE * 0.8 : HIT_DISTANCE;
    }

    // Knocked over by something moving at (vx, vz) m/s
    knock(vx: number, vz: number) {
        this.down = DOWN_TIME;
        this.standing = 0;
        this.slideX = vx * 0.7;
        this.slideZ = vz * 0.7;
        const speed = Math.hypot(vx, vz);
        this.spin = (Math.random() < 0.5 ? -1 : 1) * (200 + speed * 25);
        this.roll = 0;
        this.fallSide = Math.random() < 0.5 ? -1 : 1;
    }

    // While down: slide and tumble to a stop. Returns true while still down.
    updateDown(dt: number): boolean {
        if (this.down <= 0) return false;
        this.down -= dt;
        const friction = Math.exp(-2.2 * dt);
        this.slideX *= friction;
        this.slideZ *= friction;
        this.x += this.slideX * dt;
        this.z += this.slideZ * dt;
        this.spin *= Math.exp(-1.6 * dt);
        this.roll += this.spin * dt;
        if (this.down <= 0) this.down = 0;
        return true;
    }

    // Put the model where the person is
    place(ground: ResortGround, dt: number) {
        this.y = ground.surfaceHeight(this.x, this.z);
        const rad = this.heading * Math.PI / 180;
        const fx = Math.sin(rad), fz = Math.cos(rad);
        // slope under the skis: rise per metre ahead → nose down/up
        const rise = (ground.surfaceHeight(this.x + fx * 0.8, this.z + fz * 0.8) - ground.surfaceHeight(this.x - fx * 0.8, this.z - fz * 0.8)) / 1.6;
        this.root.setPosition(this.x, this.y + ground.drawnLift(this.x, this.z), this.z);
        this.root.setEulerAngles(0, this.heading, 0);
        this.tilt.setLocalEulerAngles(-Math.atan(rise) * 180 / Math.PI, 0, this.lean);

        if (this.down > 0 || this.standing < 1) {
            if (this.down <= 0) this.standing = Math.min(1, this.standing + dt / GET_UP_TIME);
            // lying on the side, rolling while still sliding fast
            const lying = 1 - this.standing;
            const scale = this.kind === 'kid' ? KID_SCALE : 1;
            this.body.setLocalEulerAngles(this.roll * lying, 0, 82 * this.fallSide * lying);
            this.body.setLocalPosition(0, 0.15 * scale * lying, 0);
        } else {
            this.body.setLocalEulerAngles(0, 0, 0);
            this.body.setLocalPosition(0, 0, 0);
        }
    }
}

// ---------- Somebody skiing a piste line ----------

class Rider {
    line: Line | null = null;
    at = 0;                       // metres along the line
    speed = 10;                   // m/s along the line
    phase = Math.random() * 6.28; // where in the S-turn
    turnRate = 1;                 // S-turns per ~6 s
    swing = 0.5;                  // how far out to the side (share of the piste half-width)
    stopped = false;

    // Moves along the line and returns the new spot
    step(dt: number, lines: Line[]): { x: number; z: number } | null {
        const line = this.line;
        if (!line) return null;
        if (!this.stopped) {
            this.at += line.downhill * this.speed * dt;
            this.phase += dt * this.turnRate;
        }
        const end = line.downhill > 0 ? line.length : 0;
        if (line.downhill * (this.at - end) >= -2) {
            // end of the piste: carry on onto one that starts here, or stop
            const next = continuation(line, lines);
            if (next) {
                this.line = next;
                this.at = next.downhill > 0 ? 1 : next.length - 1;
            } else {
                this.stopped = true;
            }
        }
        const p = pointOnLine(this.line!.shape, this.at);
        const side = Math.sin(this.phase) * Math.min(p.half * this.swing, 9);
        // right-hand side of the direction of travel
        const sx = -p.dirZ * this.line!.downhill, sz = p.dirX * this.line!.downhill;
        return { x: p.x + sx * side, z: p.z + sz * side };
    }
}

// A piste whose top is where this one ends
function continuation(line: Line, lines: Line[]): Line | null {
    const p = pointOnLine(line.shape, line.downhill > 0 ? line.length : 0);
    let best: Line | null = null, bestD = 30;
    for (const other of lines) {
        if (other === line) continue;
        const start = pointOnLine(other.shape, other.downhill > 0 ? 0 : other.length);
        const d = Math.hypot(start.x - p.x, start.z - p.z);
        if (d < bestD) { bestD = d; best = other; }
    }
    return best;
}

interface Adult { person: Person; rider: Rider }

interface SkiClass {
    instructor: Person;
    rider: Rider;
    kids: Person[];
    trail: { x: number; z: number; d: number }[];   // where the instructor has been
    trailLength: number;
    knocked: Set<Person>;                           // kids down during this "attack"
}

// ---------- Everybody ----------

export class ResortSkiers {
    private readonly lines: Line[] = [];
    private readonly adults: Adult[] = [];
    private readonly classes: SkiClass[] = [];
    private seed = 12345;
    private started = false;      // false until the first update
    private lastX = 0;
    private lastZ = 0;

    private readonly ground: ResortGround;

    constructor(ground: ResortGround) {
        this.ground = ground;
        for (const shape of ground.shapes) {
            if (shape.piste.area || !shape.groomed || shape.points.length < 2) continue;
            const length = shape.along[shape.along.length - 1];
            if (length < 150) continue;
            const [sx, sz] = shape.points[0], [ex, ez] = shape.points[shape.points.length - 1];
            let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
            for (const [x, z] of shape.points) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
            }
            const difficulty = shape.info.difficulty;
            this.lines.push({
                shape, length,
                downhill: ground.baseHeight(sx, sz) >= ground.baseHeight(ex, ez) ? 1 : -1,
                easy: difficulty === 'green' || difficulty === 'blue',
                minX, maxX, minZ, maxZ
            });
        }

        const device = app.graphicsDevice;
        const random = () => this.random();
        // a handful of outfits, shared by many people
        const adultMeshes: pc.Mesh[] = [];
        for (let i = 0; i < 8; i++) {
            adultMeshes.push(buildFigure({
                jacket: JACKETS[i % JACKETS.length], pants: pick(PANTS, random),
                helmet: pick(HELMETS, random), skis: pick(JACKETS, random), poles: true
            }).toMesh(device));
        }
        const kidMeshes: pc.Mesh[] = [];
        for (let i = 0; i < KID_JACKETS.length; i++) {
            kidMeshes.push(buildFigure({
                jacket: KID_JACKETS[i], pants: pick(PANTS, random), helmet: pick(KID_JACKETS, random),
                skis: pick(KID_JACKETS, random), bib: BIBS[i % BIBS.length], poles: false
            }).toMesh(device));
        }
        const instructorMesh = buildFigure({
            jacket: INSTRUCTOR_JACKET, pants: [20, 20, 25], helmet: [20, 20, 22], skis: [230, 230, 230], poles: true
        }).toMesh(device);

        for (let i = 0; i < ADULTS; i++) {
            this.adults.push({ person: new Person('adult', adultMeshes[i % adultMeshes.length]), rider: new Rider() });
        }
        for (let c = 0; c < CLASSES; c++) {
            const kids: Person[] = [];
            for (let k = 0; k < KIDS_PER_CLASS; k++) kids.push(new Person('kid', kidMeshes[(c * 2 + k) % kidMeshes.length]));
            this.classes.push({
                instructor: new Person('instructor', instructorMesh), rider: new Rider(),
                kids, trail: [], trailLength: 0, knocked: new Set()
            });
        }
    }

    private random(): number {
        // small repeatable random numbers (the same outfits every time)
        this.seed = (this.seed * 16807) % 2147483647;
        return (this.seed - 1) / 2147483646;
    }

    // Choose a spot on a piste some distance from the player
    private placeRider(rider: Rider, easyOnly: boolean): boolean {
        const px = player.x, pz = player.z;
        // (only one ski class per piste, if there is a choice)
        const taken = new Set(easyOnly ? this.classes.map(c => c.rider !== rider ? c.rider.line : null) : []);
        let near = this.lines.filter(l =>
            (!easyOnly || l.easy) &&
            px > l.minX - SPAWN_FAR && px < l.maxX + SPAWN_FAR &&
            pz > l.minZ - SPAWN_FAR && pz < l.maxZ + SPAWN_FAR);
        const free = near.filter(l => !taken.has(l));
        if (free.length > 0) near = free;
        // at the start nobody can see them appear, so they may be close
        const closest = this.started ? SPAWN_NEAR : 15;
        for (let attempt = 0; attempt < 25 && near.length > 0; attempt++) {
            const line = near[Math.floor(Math.random() * near.length)];
            const at = Math.random() * line.length;
            // leave room for a few turns before the end
            const left = line.downhill > 0 ? line.length - at : at;
            if (left < 80) continue;
            const p = pointOnLine(line.shape, at);
            const d = Math.hypot(p.x - px, p.z - pz);
            if (d < closest || d > SPAWN_FAR) continue;
            rider.line = line;
            rider.at = at;
            rider.stopped = false;
            return true;
        }
        rider.line = null;
        return false;
    }

    private farFromPlayer(x: number, z: number, distance: number): boolean {
        return Math.hypot(x - player.x, z - player.z) > distance;
    }

    update(dt: number) {
        dt = Math.min(dt, 0.1);
        // after a jump across the map (teleport) it is like starting again
        if (Math.hypot(player.x - this.lastX, player.z - this.lastZ) > 200) this.started = false;
        this.lastX = player.x;
        this.lastZ = player.z;
        for (const adult of this.adults) this.updateAdult(adult, dt);
        for (const group of this.classes) this.updateClass(group, dt);
        this.started = true;
    }

    private updateAdult(adult: Adult, dt: number) {
        const { person, rider } = adult;
        const needsPlace = !rider.line || (this.farFromPlayer(person.x, person.z, RECYCLE_DISTANCE) && person.down <= 0)
            || (rider.stopped && this.farFromPlayer(person.x, person.z, 150));
        if (needsPlace) {
            if (!this.placeRider(rider, false)) { person.root.enabled = false; return; }
            rider.speed = 7 + Math.random() * 8;
            rider.turnRate = 0.7 + Math.random() * 0.7;
            rider.swing = 0.35 + Math.random() * 0.4;
            const p = rider.step(0, this.lines)!;
            person.x = p.x; person.z = p.z;
            person.down = 0; person.standing = 1;
        }

        if (!person.updateDown(dt) && person.standing >= 1) {
            this.ski(person, rider, dt);
        } else if (person.down <= 0 && person.standing < 1) {
            // getting up: back onto the line where they fell
            this.rejoin(rider, person);
        }
        this.finish(person, dt);
    }

    private updateClass(group: SkiClass, dt: number) {
        const { instructor, rider, kids } = group;
        const needsPlace = !rider.line || this.farFromPlayer(instructor.x, instructor.z, RECYCLE_DISTANCE)
            || (rider.stopped && this.farFromPlayer(instructor.x, instructor.z, 150));
        if (needsPlace) {
            if (!this.placeRider(rider, true)) {
                instructor.root.enabled = false;
                for (const kid of kids) kid.root.enabled = false;
                return;
            }
            rider.speed = 4 + Math.random() * 1.5;      // slow, for the kids
            rider.turnRate = 0.9;
            rider.swing = 0.45;
            // lay a trail behind the instructor so the kids start in a line
            group.trail = [];
            group.trailLength = 0;
            const back = new Rider();
            Object.assign(back, { line: rider.line, phase: rider.phase, turnRate: rider.turnRate, swing: rider.swing, speed: rider.speed });
            const behind = (KIDS_PER_CLASS + 1) * KID_SPACING / rider.speed;
            back.at = rider.at - rider.line!.downhill * rider.speed * behind;
            back.phase -= rider.turnRate * behind;
            for (let i = 0; i <= 40; i++) {
                const p = back.step(i === 0 ? 0 : behind / 40, this.lines)!;
                this.addTrail(group, p.x, p.z);
            }
            instructor.x = group.trail[group.trail.length - 1].x;
            instructor.z = group.trail[group.trail.length - 1].z;
            Object.assign(rider, { at: back.at, phase: back.phase, line: back.line, stopped: false });
            instructor.down = 0; instructor.standing = 1;
            for (const kid of kids) { kid.down = 0; kid.standing = 1; }
            group.knocked.clear();
        }

        // The instructor waits while any kid is down (as a real instructor would)
        const kidDown = kids.some(k => k.down > 0 || k.standing < 1);
        if (!instructor.updateDown(dt) && instructor.standing >= 1) {
            if (!kidDown) {
                this.ski(instructor, rider, dt);
                this.addTrail(group, instructor.x, instructor.z);
            }
        } else if (instructor.down <= 0 && instructor.standing < 1) {
            this.rejoin(rider, instructor);
        }
        this.finish(instructor, dt);

        // Kids follow the instructor's trail, one behind the other
        const instructorDown = instructor.down > 0 || instructor.standing < 1;
        kids.forEach((kid, i) => {
            if (!kid.updateDown(dt) && kid.standing >= 1) {
                const spot = this.trailPoint(group, group.trailLength - (i + 1) * KID_SPACING);
                if (spot) {
                    const moved = Math.hypot(spot.x - kid.x, spot.z - kid.z);
                    if (moved > 0.02 && !instructorDown && !kidDown) {
                        const target = Math.atan2(spot.x - kid.x, spot.z - kid.z) * 180 / Math.PI;
                        kid.lean = turnLean(kid.heading, target, dt, moved / dt);
                        kid.heading = target;
                    }
                    if (!instructorDown && !kidDown) { kid.x = spot.x; kid.z = spot.z; }
                }
            } else if (kid.down <= 0 && kid.standing < 1) {
                // back into the line once up again
                const spot = this.trailPoint(group, group.trailLength - (i + 1) * KID_SPACING);
                if (spot) { kid.x += (spot.x - kid.x) * 0.15; kid.z += (spot.z - kid.z) * 0.15; }
            }
            this.finish(kid, dt);
        });
        if (!kids.some(k => k.down > 0)) group.knocked.clear();
    }

    private addTrail(group: SkiClass, x: number, z: number) {
        const last = group.trail[group.trail.length - 1];
        if (last) {
            const step = Math.hypot(x - last.x, z - last.z);
            if (step < 0.25) return;
            group.trailLength += step;
        }
        group.trail.push({ x, z, d: group.trailLength });
        // forget the old part of the trail
        const keep = (KIDS_PER_CLASS + 3) * KID_SPACING;
        while (group.trail.length > 2 && group.trail[1].d < group.trailLength - keep) group.trail.shift();
    }

    private trailPoint(group: SkiClass, d: number): { x: number; z: number } | null {
        const trail = group.trail;
        if (trail.length === 0) return null;
        if (d <= trail[0].d) return trail[0];
        for (let i = 1; i < trail.length; i++) {
            if (trail[i].d >= d) {
                const a = trail[i - 1], b = trail[i];
                const t = (d - a.d) / ((b.d - a.d) || 1);
                return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
            }
        }
        return trail[trail.length - 1];
    }

    // Skiing along the rider's line: move, face the way they go, lean into turns
    private ski(person: Person, rider: Rider, dt: number) {
        const p = rider.step(dt, this.lines);
        if (!p) return;
        const moved = Math.hypot(p.x - person.x, p.z - person.z);
        if (moved > 0.01) {
            const target = Math.atan2(p.x - person.x, p.z - person.z) * 180 / Math.PI;
            person.lean = turnLean(person.heading, target, dt, moved / Math.max(dt, 1e-3));
            person.heading = target;
        } else {
            person.lean *= 0.9;
        }
        person.x = p.x;
        person.z = p.z;
    }

    // After getting up: carry on from the nearest point of the line
    private rejoin(rider: Rider, person: Person) {
        if (!rider.line) return;
        let best = rider.at, bestD = Infinity;
        for (let d = rider.at - 40; d <= rider.at + 40; d += 2) {
            const p = pointOnLine(rider.line.shape, d);
            const dist = Math.hypot(p.x - person.x, p.z - person.z);
            if (dist < bestD) { bestD = dist; best = d; }
        }
        rider.at = best;
        const p = rider.step(0, this.lines);
        if (p) { person.x += (p.x - person.x) * 0.15; person.z += (p.z - person.z) * 0.15; }
    }

    // Show, place and check for a hit by the player
    private finish(person: Person, dt: number) {
        const far = this.farFromPlayer(person.x, person.z, VISIBLE_DISTANCE);
        person.root.enabled = !far;
        if (far) return;
        person.place(this.ground, dt);
        this.checkHit(person);
    }

    private checkHit(person: Person) {
        if (person.down > 0 || person.standing < 1 || player.riding || player.onCarpet || player.towed >= 0) return;
        const dx = person.x - player.x, dz = person.z - player.z;
        if (dx * dx + dz * dz > person.radius * person.radius) return;
        if (Math.abs(player.y - person.y) > 1.6) return;      // jumped over them
        if (player.speed < HIT_MIN_SPEED) return;

        const rad = player.heading * Math.PI / 180;
        const vx = Math.sin(rad) * player.speed, vz = Math.cos(rad) * player.speed;
        person.knock(vx, vz);
        player.speed *= person.kind === 'kid' ? 0.92 : 0.8;   // the bump slows you down
        scoreKnockdown(person.label, person.points);

        // The whole class knocked over in one go: bonus
        if (person.kind === 'kid') {
            const group = this.classes.find(g => g.kids.includes(person));
            if (group) {
                group.knocked.add(person);
                if (group.knocked.size === group.kids.length) {
                    scoreKnockdown('WHOLE CLASS DOWN', WHOLE_CLASS_BONUS);
                    group.knocked.clear();
                }
            }
        }
    }
}

// Lean into a turn: the faster and tighter the turn, the more lean (degrees)
function turnLean(from: number, to: number, dt: number, speed: number): number {
    const change = ((to - from) % 360 + 540) % 360 - 180;     // -180..180
    const turnRate = change / Math.max(dt, 1e-3) * Math.PI / 180;   // rad/s
    const lean = Math.atan(speed * turnRate / 9.81) * 180 / Math.PI;
    // heading increasing = turning towards +x, so lean the top that way
    return Math.max(-35, Math.min(35, -lean));
}
