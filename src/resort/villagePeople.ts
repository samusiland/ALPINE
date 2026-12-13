import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player } from '../player';
import { settings } from '../settings';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';
import type { Street } from './villageData.ts';

// --------------------------------------------------
// PEOPLE IN THE VILLAGE
// Walkers on the streets: tourists in winter coats and hats, some with
// their skis on the shoulder on the way to the lifts, children. Each
// one follows a real street; where streets meet they pick another one,
// sometimes they stop to look in a shop window, and they step aside
// for you.
//
// There can be a lot of them, so they are drawn as ONE shape: every
// frame each person's legs and arms are swung and the points of the
// whole crowd are worked out together (one draw for everybody).
// --------------------------------------------------

// How many, for each step of the menu's "Other skiers" slider
const CROWDS = [0, 25, 50, 80, 120, 160, 200];
const WALK_KINDS = new Set(['pedestrian', 'living_street', 'residential', 'unclassified', 'service', 'footway', 'steps']);
const NEAR_VILLAGE = 1400;          // metres: further than this from the village, nobody is drawn
const RECYCLE = 240;               // metres from the camera: further than this, they come back near you
const JOIN = 3;                     // metres: street ends this close are joined
const STRIDE = 1.45;                // metres per full walking cycle (two steps)

// ---------- THE FIGURES ----------

const COATS: RGB[] = [[28, 32, 44], [20, 20, 22], [150, 28, 30], [176, 140, 98], [60, 70, 50], [230, 230, 226], [40, 70, 120], [110, 60, 40], [200, 120, 30]];
const TROUSERS: RGB[] = [[30, 34, 48], [22, 22, 24], [60, 55, 50], [190, 175, 150], [40, 45, 60]];
const HATS: RGB[] = [[180, 30, 35], [30, 30, 32], [235, 232, 225], [40, 80, 150], [120, 100, 80], [220, 170, 40]];
const SKIS: RGB[] = [[230, 180, 20], [30, 30, 32], [200, 40, 40], [240, 240, 240], [40, 110, 200]];
const SKINS: RGB[] = [[232, 190, 160], [214, 166, 130], [170, 120, 90], [120, 84, 60]];
const BOOTS: RGB = [36, 30, 26];
const GLOVES: RGB = [30, 30, 32];

type PartKind = 0 | 1 | 2 | 3 | 4;           // body, left leg, right leg, left arm, right arm
const HIP_Y = 0.92, SHOULDER_Y = 1.42;
const PIVOTS: [number, number, number][] = [[0, 0, 0], [0.1, HIP_Y, 0], [-0.1, HIP_Y, 0], [0.21, SHOULDER_Y, 0], [-0.21, SHOULDER_Y, 0]];

interface Part { kind: PartKind; positions: number[]; normals: number[]; colors: number[]; indices: number[] }
interface Look { parts: Part[]; vertices: number; skis: boolean; scale: number }

function pick<T>(list: T[], random: () => number): T {
    return list[Math.floor(random() * list.length) % list.length];
}

function buildLook(random: () => number, kid: boolean): Look {
    const coat = pick(COATS, random), trousers = pick(TROUSERS, random), skin = pick(SKINS, random);
    const longCoat = !kid && random() < 0.35;
    const skis = !kid && random() < 0.3;
    const hat = random() < 0.75 ? pick(HATS, random) : null;
    const parts: Part[] = [];
    const finish = (m: MeshBuilder, kind: PartKind) => {
        const a = m.arrays;
        // (points relative to the part's pivot, so it can swing round it)
        const [px, py, pz] = PIVOTS[kind];
        const positions = a.positions.slice();
        for (let i = 0; i < positions.length; i += 3) { positions[i] -= px; positions[i + 1] -= py; positions[i + 2] -= pz; }
        parts.push({ kind, positions, normals: a.normals.slice(), colors: a.colors.slice(), indices: a.indices.slice() });
    };

    // the body: hips, a coat (sometimes long), scarf, head and hat
    const body = new MeshBuilder();
    body.addEllipsoid([0, 0.95, 0], [0.16, 0.1, 0.11], { sides: 8, stacks: 4, color: trousers });
    body.addLoft([
        { y: longCoat ? 0.55 : 0.86, w: longCoat ? 0.21 : 0.19, d: longCoat ? 0.16 : 0.14 },
        { y: 1.1, w: 0.19, d: 0.135 },
        { y: 1.36, w: 0.22, d: 0.14 },
        { y: 1.47, w: 0.11, d: 0.09 }
    ], { sides: 8, steps: 1, color: () => coat });
    body.addBeam([0, 1.45, 0.01], [0, 1.53, 0.02], 0.075, hat ?? coat, 6);
    body.addEllipsoid([0, 1.63, 0.02], [0.085, 0.105, 0.095], { sides: 8, stacks: 5, color: skin });
    if (hat) body.addEllipsoid([0, 1.66, 0.01], [0.095, 0.085, 0.1], { sides: 8, stacks: 3, to: Math.PI * 0.5, color: hat });
    else body.addEllipsoid([0, 1.665, -0.005], [0.09, 0.075, 0.098], { sides: 8, stacks: 3, to: Math.PI * 0.55, color: pick([[40, 28, 20], [90, 60, 30], [200, 170, 110], [20, 18, 16]], random) });
    if (skis) {
        // skis on the right shoulder, tips forward and a little down
        const skiColor = pick(SKIS, random);
        const m = new pc.Mat4().setTRS(new pc.Vec3(-0.17, 1.52, 0.15), new pc.Quat().setFromEulerAngles(12, 0, 0), pc.Vec3.ONE);
        body.transform = m;
        body.addRoundedBox([0.035, 0, 0], [0.065, 0.02, 1.7], 0.3, skiColor);
        body.addRoundedBox([-0.035, 0, 0], [0.065, 0.02, 1.7], 0.3, skiColor);
        body.transform = null;
    }
    finish(body, 0);

    // legs: thigh, shin, a winter boot
    for (const kind of [1, 2] as PartKind[]) {
        const x = PIVOTS[kind][0];
        const leg = new MeshBuilder();
        leg.addBeam([x, HIP_Y, 0], [x, 0.48, 0.02], 0.068, trousers, 6);
        leg.addBeam([x, 0.48, 0.02], [x, 0.1, 0], 0.055, trousers, 6);
        leg.addRoundedBox([x, 0.06, 0.04], [0.1, 0.12, 0.26], 0.35, BOOTS);
        finish(leg, kind);
    }
    // arms: sleeve and a glove
    for (const kind of [3, 4] as PartKind[]) {
        const x = PIVOTS[kind][0];
        const arm = new MeshBuilder();
        arm.addBeam([x, SHOULDER_Y, 0], [x * 1.08, 1.12, 0.01], 0.058, coat, 6);
        arm.addBeam([x * 1.08, 1.12, 0.01], [x * 1.08, 0.88, 0.05], 0.048, coat, 6);
        arm.addEllipsoid([x * 1.08, 0.84, 0.06], [0.04, 0.05, 0.045], { sides: 6, stacks: 3, color: GLOVES });
        finish(arm, kind);
    }
    const vertices = parts.reduce((n, p) => n + p.positions.length / 3, 0);
    return { parts, vertices, skis, scale: kid ? 0.66 + random() * 0.1 : 0.94 + random() * 0.12 };
}

// ---------- THE STREETS AS A NETWORK ----------

export interface Way { points: Point[]; along: number[]; length: number; width: number; busy: number }

// (also used by the taxis and carriages, with their own kinds of street)
export function buildNetwork(streets: Street[], middle: Point, kinds = WALK_KINDS, minWidth = 0) {
    const ways: Way[] = [];
    for (const s of streets) {
        if (!kinds.has(s.kind) || s.width < minWidth || s.points.length < 2) continue;
        const along = [0];
        for (let i = 1; i < s.points.length; i++) {
            along.push(along[i - 1] + Math.hypot(s.points[i][0] - s.points[i - 1][0], s.points[i][1] - s.points[i - 1][1]));
        }
        const length = along[along.length - 1];
        if (length < 3) continue;
        const [mx, mz] = s.points[Math.floor(s.points.length / 2)];
        // busier: the pedestrian streets, and nearer the middle of the village
        const centre = Math.max(0.15, 1 - Math.hypot(mx - middle[0], mz - middle[1]) / 900);
        const busy = length * centre * (s.kind === 'pedestrian' ? 4 : 1) * (s.name === 'Bahnhofstrasse' ? 3 : 1);
        ways.push({ points: s.points, along, length, width: s.width, busy });
    }
    // which ways meet at each end
    const ends = new Map<string, { way: number; atStart: boolean }[]>();
    const keyOf = ([x, z]: Point) => `${Math.round(x / JOIN)},${Math.round(z / JOIN)}`;
    ways.forEach((w, i) => {
        for (const atStart of [true, false]) {
            const p = atStart ? w.points[0] : w.points[w.points.length - 1];
            const key = keyOf(p);
            const list = ends.get(key);
            if (list) list.push({ way: i, atStart }); else ends.set(key, [{ way: i, atStart }]);
        }
    });
    // (a street can also meet another in its middle: OSM splits them there,
    // so its ends are enough)
    return { ways, ends, keyOf };
}


// ---------- KEEPING THEM NEAR YOU ----------
// The village is big: spread over all of it, you would hardly meet
// anyone. So whoever wanders far from you comes back on a street near
// you, at a spot you can't see (behind you, or far enough away).

export class NearbyWays {
    private list: number[] = [];
    private cumulative: number[] = [];
    private cx = Infinity;
    private cz = Infinity;
    private readonly ways: Way[];
    private readonly reach: number;

    constructor(ways: Way[], reach: number) {
        this.ways = ways;
        this.reach = reach;
    }

    // Which streets come within reach of (x, z) (worked out again every 25 m)
    refresh(x: number, z: number) {
        if (Math.hypot(x - this.cx, z - this.cz) < 25) return;
        this.cx = x; this.cz = z;
        this.list = [];
        this.cumulative = [];
        let total = 0;
        this.ways.forEach((w, i) => {
            if (w.points.some(([px, pz]) => Math.hypot(px - x, pz - z) < this.reach)) {
                this.list.push(i);
                this.cumulative.push(total += w.busy + w.length * 0.3);
            }
        });
    }

    // A spot on a nearby street between min and max metres from the
    // camera that you can't see: { way, distance } or null
    spot(random: () => number, camera: { x: number; z: number }, lookX: number, lookZ: number,
        min: number, max: number, hidden: number): { way: number; distance: number } | null {
        if (!this.list.length) return null;
        const total = this.cumulative[this.cumulative.length - 1];
        for (let tries = 0; tries < 8; tries++) {
            const t = random() * total;
            let lo = 0, hi = this.cumulative.length - 1;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (this.cumulative[mid] < t) lo = mid + 1; else hi = mid;
            }
            const way = this.ways[this.list[lo]];
            const distance = random() * way.length;
            let i = 1;
            while (i < way.along.length - 1 && way.along[i] < distance) i++;
            const k = (distance - way.along[i - 1]) / (way.along[i] - way.along[i - 1] || 1);
            const x = way.points[i - 1][0] + (way.points[i][0] - way.points[i - 1][0]) * k;
            const z = way.points[i - 1][1] + (way.points[i][1] - way.points[i - 1][1]) * k;
            const dx = x - camera.x, dz = z - camera.z, d = Math.hypot(dx, dz);
            if (d < min || d > max) continue;
            // (behind the camera, or far enough that you won't see it appear)
            if (d < hidden && dx * lookX + dz * lookZ > 0) continue;
            return { way: this.list[lo], distance };
        }
        return null;
    }
}

// ---------- ONE WALKER ----------

class Walker {
    look: Look;
    way = 0;
    forward = true;
    distance = 0;
    side = 0;               // metres right of the centre line
    speed = 1.3;
    pace = 0;               // current speed (eases in and out)
    pause = 0;              // seconds standing still
    phase = Math.random() * Math.PI * 2;
    x = 0; z = 0; heading = 0;
    dodge = 0;              // stepping aside for the player

    constructor(look: Look) {
        this.look = look;
    }
}

export class VillagePeople {
    private readonly ground: ResortGround;
    private readonly middle: Point;
    private readonly ways: Way[];
    private readonly ends: Map<string, { way: number; atStart: boolean }[]>;
    private readonly keyOf: (p: Point) => string;
    private readonly cumulative: number[] = [];
    private readonly nearby: NearbyWays;
    private walkers: Walker[] = [];
    private shownLevel = -1;
    private entity: pc.Entity | null = null;
    private mesh: pc.Mesh | null = null;
    private positions = new Float32Array(0);
    private normals = new Float32Array(0);
    private readonly material: pc.StandardMaterial;
    private readonly random = (() => { let s = 99; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

    constructor(ground: ResortGround, macro: MacroMaps, streets: Street[], middle: Point) {
        this.ground = ground;
        this.middle = middle;
        const network = buildNetwork(streets, middle);
        this.ways = network.ways;
        this.ends = network.ends;
        this.keyOf = network.keyOf;
        let total = 0;
        for (const w of this.ways) this.cumulative.push(total += w.busy);
        this.nearby = new NearbyWays(this.ways, RECYCLE);

        this.material = new pc.StandardMaterial();
        this.material.diffuseVertexColor = true;
        this.material.useMetalness = true;
        this.material.metalness = 0;
        this.material.gloss = 0.25;
        applyMountainLight(this.material, macro);
        this.material.update();
    }

    // A busy street at random (busier ones more often)
    private randomWay(): number {
        const total = this.cumulative[this.cumulative.length - 1];
        const t = this.random() * total;
        let lo = 0, hi = this.cumulative.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (this.cumulative[mid] < t) lo = mid + 1; else hi = mid;
        }
        return lo;
    }

    // Build the crowd for the slider's level (a new shape for everybody)
    private rebuild(level: number) {
        this.shownLevel = level;
        this.entity?.destroy();
        this.entity = null;
        this.mesh = null;
        this.walkers = [];
        const count = this.ways.length ? CROWDS[level] : 0;
        if (!count) return;
        const colors: number[] = [];
        const indices: number[] = [];
        let vertex = 0;
        for (let i = 0; i < count; i++) {
            const look = buildLook(this.random, this.random() < 0.15);
            const w = new Walker(look);
            w.way = this.randomWay();
            w.forward = this.random() < 0.5;
            w.distance = this.random() * this.ways[w.way].length;
            w.side = (this.random() - 0.5) * Math.max(0, this.ways[w.way].width - 1);
            w.speed = look.scale < 0.8 ? 1.1 + this.random() * 0.3 : 1.15 + this.random() * 0.4;
            this.walkers.push(w);
            for (const part of look.parts) {
                colors.push(...part.colors);
                for (const index of part.indices) indices.push(index + vertex);
                vertex += part.positions.length / 3;
            }
        }
        this.positions = new Float32Array(vertex * 3);
        this.normals = new Float32Array(vertex * 3);
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.clear(true, false);          // the points move every frame
        mesh.setPositions(this.positions);
        mesh.setNormals(this.normals);
        mesh.setColors32(new Uint8Array(colors));
        mesh.setIndices(new Uint32Array(indices));
        mesh.update();
        const instance = new pc.MeshInstance(mesh, this.material);
        instance.cull = false;            // (they move about: always draw them)
        this.entity = new pc.Entity('Village people');
        this.entity.addComponent('render', { meshInstances: [instance], castShadows: true, receiveShadows: true });
        app.root.addChild(this.entity);
        this.mesh = mesh;
        console.log(`ALPINE: ${count} people in the village (${vertex} points)`);
    }

    update(dt: number, camera: pc.Vec3) {
        const level = Math.max(0, Math.min(CROWDS.length - 1, Math.round(settings.npcs)));
        if (level !== this.shownLevel) this.rebuild(level);
        if (!this.entity || !this.mesh) return;
        const near = Math.hypot(camera.x - this.middle[0], camera.z - this.middle[1]) < NEAR_VILLAGE;
        this.entity.enabled = near;
        if (!near || dt <= 0) return;

        // whoever is far away comes back near you (a few each frame)
        this.nearby.refresh(camera.x, camera.z);
        const lx = player.x - camera.x, lz = player.z - camera.z, ll = Math.hypot(lx, lz) || 1;
        let moved = 0;
        for (const w of this.walkers) {
            if (moved >= 6 || Math.hypot(w.x - camera.x, w.z - camera.z) < RECYCLE) continue;
            const spot = this.nearby.spot(this.random, camera, lx / ll, lz / ll, 25, RECYCLE - 30, 110);
            if (!spot) continue;
            w.way = spot.way;
            w.distance = spot.distance;
            w.forward = this.random() < 0.5;
            w.side = (this.random() - 0.5) * Math.max(0, this.ways[w.way].width - 1);
            w.pause = 0;
            moved++;
        }
        let vertex = 0;
        for (const w of this.walkers) {
            this.move(w, dt);
            vertex = this.draw(w, vertex);
        }
        this.mesh.setPositions(this.positions);
        this.mesh.setNormals(this.normals);
        this.mesh.update(pc.PRIMITIVE_TRIANGLES, false);
    }

    // Walk along the street; at its end, carry on along another
    private move(w: Walker, dt: number) {
        const way = this.ways[w.way];
        if (w.pause > 0) {
            w.pause -= dt;
        } else if (this.random() < dt / 40) {
            // stop for a while (a shop window, a chat, a photo)
            w.pause = 2 + this.random() * 5;
        }
        const target = w.pause > 0 ? 0 : w.speed;
        w.pace += (target - w.pace) * Math.min(1, dt * 3);
        w.distance += (w.forward ? 1 : -1) * w.pace * dt;
        w.phase += w.pace * dt / STRIDE * Math.PI * 2;

        if (w.distance < 0 || w.distance > way.length) {
            const end = w.distance < 0 ? way.points[0] : way.points[way.points.length - 1];
            const options = (this.ends.get(this.keyOf(end)) ?? []).filter(o => o.way !== w.way);
            if (options.length && this.random() < 0.9) {
                const next = options[Math.floor(this.random() * options.length)];
                w.way = next.way;
                w.forward = next.atStart;
                w.distance = next.atStart ? 0 : this.ways[next.way].length;
                w.side = Math.max(-1, Math.min(1, w.side / Math.max(0.5, way.width / 2))) * Math.max(0, this.ways[next.way].width / 2 - 0.5);
            } else {
                // a dead end: turn round
                w.forward = !w.forward;
                w.distance = Math.max(0, Math.min(way.length, w.distance));
            }
        }

        // where that is on the street
        const now = this.ways[w.way];
        let i = 1;
        while (i < now.along.length - 1 && now.along[i] < w.distance) i++;
        const [ax, az] = now.points[i - 1], [bx, bz] = now.points[i];
        const segment = now.along[i] - now.along[i - 1] || 1;
        const t = Math.max(0, Math.min(1, (w.distance - now.along[i - 1]) / segment));
        const dx = (bx - ax) / segment, dz = (bz - az) / segment;
        const dir = w.forward ? 1 : -1;
        // (each walks on their right, as people do)
        const rightX = -dz * dir, rightZ = dx * dir;
        let x = ax + (bx - ax) * t + rightX * w.side;
        let z = az + (bz - az) * t + rightZ * w.side;
        // step aside for the player
        const px = player.x - x, pz = player.z - z, d = Math.hypot(px, pz);
        const wantDodge = d < 2.2 ? (px * rightX + pz * rightZ > 0 ? -1 : 1) * (2.2 - d) * 0.8 : 0;
        w.dodge += (wantDodge - w.dodge) * Math.min(1, dt * 4);
        x += rightX * w.dodge;
        z += rightZ * w.dodge;
        w.x = x; w.z = z;
        const heading = Math.atan2(dx * dir, dz * dir);
        const change = ((heading - w.heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
        w.heading += change * Math.min(1, dt * 6);
    }

    // Swing the legs and arms and place everything (returns the next point number)
    private draw(w: Walker, first: number): number {
        const P = this.positions, N = this.normals;
        const walking = Math.min(1, w.pace / 0.8);
        const swing = Math.sin(w.phase) * walking;
        const bob = Math.abs(Math.cos(w.phase)) * 0.025 * walking;
        const y0 = this.ground.drawnHeight(w.x, w.z) + 0.05 + bob * w.look.scale;
        const s = w.look.scale;
        const ch = Math.cos(w.heading), sh = Math.sin(w.heading);
        let vertex = first;
        for (const part of w.look.parts) {
            // the swing of this part (forward = negative)
            let angle = 0;
            if (part.kind === 1) angle = -0.45 * swing;
            else if (part.kind === 2) angle = 0.45 * swing;
            else if (part.kind === 3) angle = 0.35 * swing;
            else if (part.kind === 4) angle = w.look.skis ? -1.25 : -0.35 * swing;
            const ca = Math.cos(angle), sa = Math.sin(angle);
            const [px, py, pz] = PIVOTS[part.kind];
            const pos = part.positions, nor = part.normals;
            for (let k = 0; k < pos.length; k += 3) {
                // swing round the pivot (about the sideways axis)
                const ly = pos[k + 1], lz = pos[k + 2];
                const sx = (pos[k] + px) * s;
                const sy = (ly * ca - lz * sa + py) * s;
                const sz = (ly * sa + lz * ca + pz) * s;
                // turn to face the way they walk, then put in place
                const o = vertex * 3;
                P[o] = w.x + sx * ch + sz * sh;
                P[o + 1] = y0 + sy;
                P[o + 2] = w.z - sx * sh + sz * ch;
                const ny = nor[k + 1] * ca - nor[k + 2] * sa, nz = nor[k + 1] * sa + nor[k + 2] * ca;
                N[o] = nor[k] * ch + nz * sh;
                N[o + 1] = ny;
                N[o + 2] = -nor[k] * sh + nz * ch;
                vertex++;
            }
        }
        return vertex;
    }
}
