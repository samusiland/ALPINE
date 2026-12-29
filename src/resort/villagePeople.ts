import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player } from '../player';
import { settings } from '../settings';
import { applyMountainLight } from './terrainMaterial.ts';
import { roomAt, roomBeside, roundStreet, type Room } from './keepOut.ts';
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
// They live all over the village (hundreds of them), but only the
// nearest are drawn, as ONE shape: every frame each of those people's
// legs and arms are swung and the points of the whole crowd are worked
// out together (one draw for everybody). The others still walk about,
// unseen, so whichever street you turn into, there are people on it.
// --------------------------------------------------

// How many, for each step of the menu's "Other skiers" slider: everybody
// in the village, and how many of the nearest of them are drawn
const CROWDS = [0, 150, 320, 500, 700, 900, 1100];
const DRAWN = [0, 40, 70, 100, 140, 180, 220];
const WALK_KINDS = new Set(['pedestrian', 'living_street', 'residential', 'unclassified', 'service', 'footway', 'steps']);
const NEAR_VILLAGE = 1400;          // metres: further than this from the village, nobody is drawn
const DRAW_RANGE = 260;             // metres from the camera: further than this, nobody is drawn
const SORT_EVERY = 0.5;             // seconds between working out who is nearest
const NETWORK_REACH = 1500;         // metres from the village's middle: streets further out are left out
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

export type PartKind = 0 | 1 | 2 | 3 | 4;           // body, left leg, right leg, left arm, right arm
const HIP_Y = 0.92, SHOULDER_Y = 1.42;
export const PIVOTS: [number, number, number][] = [[0, 0, 0], [0.1, HIP_Y, 0], [-0.1, HIP_Y, 0], [0.21, SHOULDER_Y, 0], [-0.21, SHOULDER_Y, 0]];

export interface Part { kind: PartKind; positions: number[]; normals: number[]; colors: number[]; indices: number[] }
export interface Look { parts: Part[]; vertices: number; skis: boolean; scale: number }

function pick<T>(list: T[], random: () => number): T {
    return list[Math.floor(random() * list.length) % list.length];
}

export function buildLook(random: () => number, kid: boolean, carrySkis = true): Look {
    const coat = pick(COATS, random), trousers = pick(TROUSERS, random), skin = pick(SKINS, random);
    const longCoat = !kid && random() < 0.35;
    const skis = carrySkis && !kid && random() < 0.3;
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
// ...and one people wander along (keepOut.ts)
export interface OpenWay extends Way { room: Room }

// (also used by the taxis and carriages, with their own kinds of street.
// `half`: half as wide as what goes along them, plus a little: how near a
// wall they get)
export function buildNetwork(streets: Street[], middle: Point, kinds = WALK_KINDS, minWidth = 0, half = 0.45) {
    const ways: OpenWay[] = [];
    for (const s of streets) {
        if (!kinds.has(s.kind) || s.width < minWidth || s.points.length < 2) continue;
        // (only this village: not the far side of the mountain)
        if (!s.points.some(([x, z]) => Math.hypot(x - middle[0], z - middle[1]) < NETWORK_REACH)) continue;
        const points = roundStreet(s.points, half);
        const along = [0];
        for (let i = 1; i < points.length; i++) {
            along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
        }
        const length = along[along.length - 1];
        if (length < 3) continue;
        const [mx, mz] = s.points[Math.floor(s.points.length / 2)];
        // busier: the pedestrian streets, and nearer the middle of the village
        const centre = Math.max(0.15, 1 - Math.hypot(mx - middle[0], mz - middle[1]) / 900);
        const busy = length * centre * (s.kind === 'pedestrian' ? 4 : 1) * (s.name === 'Bahnhofstrasse' ? 3 : 1);
        ways.push({ points, along, length, width: s.width, busy, room: roomBeside(points, along, s.width, half) });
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


// ---------- ONE WALKER ----------

class Walker {
    slot = -1;              // which of the drawn figures is this person (-1: not drawn)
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
}

export class VillagePeople {
    private readonly ground: ResortGround;
    private readonly middle: Point;
    private readonly ways: OpenWay[];
    private readonly ends: Map<string, { way: number; atStart: boolean }[]>;
    private readonly keyOf: (p: Point) => string;
    private readonly cumulative: number[] = [];
    private walkers: Walker[] = [];
    private looks: Look[] = [];             // the drawn figures
    private owners: (Walker | null)[] = []; // who each of them is right now
    private starts: number[] = [];          // each figure's first point in the shape
    private sortClock = 0;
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

    private putSomewhere(w: Walker) {
        for (let k = 0; k < 8; k++) {
            w.way = this.randomWay();
            w.distance = this.random() * this.ways[w.way].length;
            if (roomAt(this.ways[w.way], w.distance, 0).open) break;
        }
    }

    // Build the crowd for the slider's level: everybody somewhere in the
    // village, and a new shape for the figures that are drawn
    private rebuild(level: number) {
        this.shownLevel = level;
        this.entity?.destroy();
        this.entity = null;
        this.mesh = null;
        this.walkers = [];
        this.looks = [];
        this.owners = [];
        this.starts = [];
        this.sortClock = 0;
        const count = this.ways.length ? CROWDS[level] : 0;
        if (!count) return;
        for (let i = 0; i < count; i++) {
            const w = new Walker();
            w.forward = this.random() < 0.5;
            this.putSomewhere(w);
            w.side = (this.random() - 0.5) * Math.max(0, this.ways[w.way].width - 1);
            w.speed = 1.1 + this.random() * 0.45;
            this.walkers.push(w);
        }
        const colors: number[] = [];
        const indices: number[] = [];
        let vertex = 0;
        for (let i = 0; i < DRAWN[level]; i++) {
            const look = buildLook(this.random, this.random() < 0.15);
            this.looks.push(look);
            this.owners.push(null);
            this.starts.push(vertex);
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
        console.log(`ALPINE: ${count} people in the village, the nearest ${DRAWN[level]} drawn (${vertex} points)`);
    }

    // The nearest people get the drawn figures (whoever walks out of
    // range gives theirs up: far away, where you can't see it happen)
    private assign(camera: pc.Vec3) {
        const near: { w: Walker; d: number }[] = [];
        for (const w of this.walkers) {
            const d = Math.hypot(w.x - camera.x, w.z - camera.z);
            if (d < DRAW_RANGE) near.push({ w, d });
        }
        near.sort((a, b) => a.d - b.d);
        const wanted = new Set(near.slice(0, this.looks.length).map(n => n.w));
        const free: number[] = [];
        this.owners.forEach((owner, slot) => {
            if (owner && wanted.has(owner)) return;
            if (owner) owner.slot = -1;
            this.owners[slot] = null;
            this.hide(slot);
            free.push(slot);
        });
        for (const { w } of near) {
            if (!free.length) break;
            if (w.slot >= 0 || !wanted.has(w)) continue;
            w.slot = free.pop()!;
            this.owners[w.slot] = w;
        }
    }

    // A figure nobody is using: all its points in one spot (nothing to see)
    private hide(slot: number) {
        const from = this.starts[slot] * 3, to = (slot + 1 < this.starts.length ? this.starts[slot + 1] : this.positions.length / 3) * 3;
        this.positions.fill(0, from, to);
        this.normals.fill(0, from, to);
    }

    update(dt: number, camera: pc.Vec3) {
        const level = Math.max(0, Math.min(CROWDS.length - 1, Math.round(settings.npcs)));
        if (level !== this.shownLevel) this.rebuild(level);
        if (!this.entity || !this.mesh) return;
        const near = Math.hypot(camera.x - this.middle[0], camera.z - this.middle[1]) < NEAR_VILLAGE;
        this.entity.enabled = near;
        if (!near || dt <= 0) return;

        // everybody walks; the nearest are drawn
        this.sortClock -= dt;
        if (this.sortClock <= 0) {
            this.sortClock = SORT_EVERY;
            this.assign(camera);
        }
        for (const w of this.walkers) this.move(w, dt);
        this.owners.forEach((w, slot) => {
            if (w) this.draw(w, this.looks[slot], this.starts[slot]);
        });
        this.mesh.setPositions(this.positions);
        this.mesh.setNormals(this.normals);
        this.mesh.update(pc.PRIMITIVE_TRIANGLES, false);
    }

    // Walk along the street; at its end, carry on along another
    private move(w: Walker, dt: number) {
        // (come out of a street that's closed right there: somewhere else)
        if (!roomAt(this.ways[w.way], w.distance, 0).open) this.putSomewhere(w);
        const way = this.ways[w.way];
        if (w.pause > 0) {
            w.pause -= dt;
        } else if (this.random() < dt / 40) {
            // stop for a while (a shop window, a chat, a photo)
            w.pause = 2 + this.random() * 5;
        }
        const target = w.pause > 0 ? 0 : w.speed;
        w.pace += (target - w.pace) * Math.min(1, dt * 3);
        const on = w.distance + (w.forward ? 1 : -1) * w.pace * dt;
        // (a building across the street: back the other way)
        if (on > 0 && on < way.length && !roomAt(way, on, 0).open && roomAt(way, w.distance, 0).open) w.forward = !w.forward;
        else w.distance = on;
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
        // (not through the walls beside it)
        const beside = (side: number) => dir * roomAt(now, w.distance, side * dir).side;
        const side = beside(w.side);
        let x = ax + (bx - ax) * t + rightX * side;
        let z = az + (bz - az) * t + rightZ * side;
        // step aside for the player
        const px = player.x - x, pz = player.z - z, d = Math.hypot(px, pz);
        const wantDodge = d < 2.2 ? (px * rightX + pz * rightZ > 0 ? -1 : 1) * (2.2 - d) * 0.8 : 0;
        w.dodge += (wantDodge - w.dodge) * Math.min(1, dt * 4);
        const dodged = beside(side + w.dodge) - side;
        x += rightX * dodged;
        z += rightZ * dodged;
        w.x = x; w.z = z;
        const heading = Math.atan2(dx * dir, dz * dir);
        const change = ((heading - w.heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
        w.heading += change * Math.min(1, dt * 6);
    }

    // Swing the legs and arms and place everything
    private draw(w: Walker, look: Look, first: number) {
        const P = this.positions, N = this.normals;
        const walking = Math.min(1, w.pace / 0.8);
        const swing = Math.sin(w.phase) * walking;
        const bob = Math.abs(Math.cos(w.phase)) * 0.025 * walking;
        const y0 = this.ground.drawnHeight(w.x, w.z) + 0.05 + bob * look.scale;
        const s = look.scale;
        const ch = Math.cos(w.heading), sh = Math.sin(w.heading);
        let vertex = first;
        for (const part of look.parts) {
            // the swing of this part (forward = negative)
            let angle = 0;
            if (part.kind === 1) angle = -0.45 * swing;
            else if (part.kind === 2) angle = 0.45 * swing;
            else if (part.kind === 3) angle = 0.35 * swing;
            else if (part.kind === 4) angle = look.skis ? -1.25 : -0.35 * swing;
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
    }
}
