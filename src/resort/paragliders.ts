import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { clockMinutes } from '../dayClock';
import { weatherAt } from '../weatherCycle';
import { buildRiders } from './resortSkiers.ts';
import { peopleMaterial } from './people.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// TANDEM PARAGLIDERS
// A familiar sight over Zermatt on a fine day: tandem paragliders (a
// pilot with a passenger in front, both on skis: in winter they take
// off on skis from the top of the ski area) drifting down over the
// valley. They launch from the high stations (Rothorn, Gornergrat,
// Riffelberg...), glide down towards the village, circle away the
// height they have left over it and land in an open field at its edge.
// Only by day and in decent weather; a few in the air at once.
// --------------------------------------------------

const IN_THE_AIR = 4;               // gliders at once
const AIRSPEED = 10;                // m/s
const SINK = 1.3;                   // m/s gliding
const SPIRAL_SINK = 3.2;            // m/s circling down
const SPIRAL_RATE = 22;             // degrees a second
const CLEARANCE = 45;               // metres kept over the ground on the way
const PEOPLE_WITHIN = 500;          // metres: the people under the wing drawn this close
const START_MINUTES = 9.5 * 60, END_MINUTES = 16.5 * 60;

const SPAN_ANGLE = 0.95;            // radians from the middle to a tip
const ARC_RADIUS = 7.2;
const LINES = 7.4;                  // metres from the people up to the middle of the wing
const CHORD = 2.9;
const CELLS = 36;
const SCHEMES: [RGB, RGB, RGB][] = [
    [[230, 40, 40], [245, 245, 245], [30, 30, 40]],         // red and white
    [[30, 110, 210], [250, 200, 30], [20, 30, 60]],         // blue and yellow
    [[120, 200, 40], [40, 40, 45], [240, 240, 240]]         // green and black
];

interface Glider {
    root: pc.Entity;
    people: pc.Entity;
    x: number; y: number; z: number;
    heading: number;                // degrees (0 = +z)
    bank: number;
    weave: number;                  // phase of the gentle S-turns
    spiral: boolean;
    landed: number;                 // seconds on the ground (-1 flying)
}

export class Paragliders {
    private readonly ground: ResortGround;
    private readonly launches: { name: string; x: number; z: number }[];
    private readonly field: { x: number; z: number };
    private readonly wings: pc.Mesh[] = [];
    private readonly pairs: pc.Mesh[] = [];
    private readonly gliders: Glider[] = [];
    private nextIn = 0;
    private started = false;

    constructor(ground: ResortGround, launches: { name: string; x: number; z: number }[], middle: [number, number]) {
        this.ground = ground;
        this.launches = launches;
        this.field = this.findField(middle);
        const device = app.graphicsDevice;
        SCHEMES.forEach(s => this.wings.push(buildWing(s).toMesh(device)));
        for (let i = 0; i < 3; i++) {
            // the passenger in front, the pilot behind and a little higher
            this.pairs.push(buildRiders([
                { x: 0, y: 0, z: 0.5, heading: 0 },
                { x: 0, y: 0.18, z: -0.35, heading: 0 }
            ], false, 40 + i).toMesh(device));
        }
        // (shared by all the gliders: one landing and being removed must
        // not destroy them)
        for (const mesh of [...this.wings, ...this.pairs]) mesh.incRefCount();
        console.log(`ALPINE: paragliders: ${launches.length} launch sites (${launches.map(l => l.name).join(', ')}), landing at ${Math.round(this.field.x)}, ${Math.round(this.field.z)}`);
    }

    // An open, fairly flat field at the edge of the village, clear of the
    // houses (the nearest such to its middle)
    private findField(middle: [number, number]): { x: number; z: number } {
        const houses = this.ground.resort.buildings.map(b => b.outline);
        // (within `clear` metres of a building's walls, or inside it)
        const nearHouse = (x: number, z: number, clear: number) => houses.some(o => {
            let inside = false, d = Infinity;
            for (let i = 0, j = o.length - 1; i < o.length; j = i++) {
                const [ax, az] = o[j], [bx, bz] = o[i];
                if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
                const ex = bx - ax, ez = bz - az, len2 = ex * ex + ez * ez || 1;
                const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / len2));
                d = Math.min(d, Math.hypot(ax + ex * t - x, az + ez * t - z));
            }
            return inside || d < clear;
        });
        let best = { x: middle[0], z: middle[1] }, bestScore = Infinity;
        const valley = this.ground.surfaceHeight(middle[0], middle[1]);
        // (outwards from the middle: once the best found is nearer than this
        // ring, nothing further out can beat it)
        for (let r = 150; r <= 2500 && r < bestScore; r += 50) {
            for (let k = 0; k < 36; k++) {
                const a = k / 36 * Math.PI * 2;
                const x = middle[0] + Math.cos(a) * r, z = middle[1] + Math.sin(a) * r;
                const h = this.ground.surfaceHeight(x, z);
                // (down in the valley, by the village)
                if (h > valley + 60) continue;
                if (nearHouse(x, z, 50)) continue;
                let steep = 0;
                for (const [dx, dz] of [[30, 0], [-30, 0], [0, 30], [0, -30]]) steep = Math.max(steep, Math.abs(this.ground.surfaceHeight(x + dx, z + dz) - h));
                if (steep > 4) continue;
                const score = r + steep * 60;
                if (score < bestScore) { bestScore = score; best = { x, z }; }
            }
        }
        return best;
    }

    private flyingWeather(): boolean {
        const at = clockMinutes();
        const w = weatherAt();
        return at > START_MINUTES && at < END_MINUTES && (w === 'clear' || w === 'cloudy');
    }

    update(dt: number, camera: pc.Vec3) {
        dt = Math.min(dt, 0.1);
        if (!this.launches.length) return;
        const fine = this.flyingWeather();
        // (at the start some are already on their way)
        if (!this.started) {
            this.started = true;
            if (fine) for (let i = 0; i < IN_THE_AIR - 1; i++) {
                const g = this.launch();
                for (let t = 0, steps = 200 + i * 700; t < steps && g.landed < 0; t++) this.fly(g, 0.5);
            }
        }
        this.nextIn -= dt;
        if (fine && this.nextIn <= 0 && this.gliders.length < IN_THE_AIR) {
            this.launch();
            this.nextIn = 40 + Math.random() * 80;
        }
        for (const g of [...this.gliders]) {
            if (g.landed >= 0) {
                g.landed += dt;
                if (g.landed > 4) this.remove(g);
                continue;
            }
            this.fly(g, dt);
            this.show(g, camera);
        }
    }

    private launch(): Glider {
        const site = this.launches[Math.floor(Math.random() * this.launches.length)];
        const root = new pc.Entity('Tandem paraglider');
        const v = this.gliders.length + Math.floor(Math.random() * 3);
        const wing = new pc.Entity('wing');
        wing.addComponent('render', { meshInstances: [new pc.MeshInstance(this.wings[v % this.wings.length], vertexColorMaterial)], castShadows: true });
        root.addChild(wing);
        const people = new pc.Entity('pilot and passenger');
        people.addComponent('render', { meshInstances: [new pc.MeshInstance(this.pairs[v % this.pairs.length], peopleMaterial)], castShadows: true });
        root.addChild(people);
        app.root.addChild(root);
        // (just off the slope, a little out from the station)
        const heading = Math.atan2(this.field.x - site.x, this.field.z - site.z) * 180 / Math.PI;
        const a = heading * Math.PI / 180;
        const x = site.x + Math.sin(a) * 60, z = site.z + Math.cos(a) * 60;
        const g: Glider = {
            root, people, x, z, y: this.ground.surfaceHeight(x, z) + 25, heading, bank: 0,
            weave: Math.random() * 6, spiral: false, landed: -1
        };
        this.gliders.push(g);
        return g;
    }

    private remove(g: Glider) {
        g.root.destroy();
        this.gliders.splice(this.gliders.indexOf(g), 1);
    }

    private fly(g: Glider, dt: number) {
        const ground = this.ground.surfaceHeight(g.x, g.z);
        const fieldY = this.ground.surfaceHeight(this.field.x, this.field.z);
        const dx = this.field.x - g.x, dz = this.field.z - g.z;
        const far = Math.hypot(dx, dz);
        // height to spare: more than gliding there needs
        const spare = g.y - fieldY - far / 7 - 40;
        // (circling down over the field, where the ground is low: not
        // over a slope on the way, which would hold them up)
        if (!g.spiral && spare > 100 && far < 350) g.spiral = true;
        if (g.spiral && (spare < 30 || far > 500 || g.y - ground < 70)) g.spiral = false;
        let rate: number;
        let sink = SINK;
        if (g.spiral) {
            rate = SPIRAL_RATE;
            sink = SPIRAL_SINK;
        } else {
            // towards the field, swinging gently left and right
            g.weave += dt * 0.3;
            const want = Math.atan2(dx, dz) * 180 / Math.PI + (far > 200 ? Math.sin(g.weave) * 25 : 0);
            const off = ((want - g.heading) % 360 + 540) % 360 - 180;
            rate = Math.max(-12, Math.min(12, off * 0.6));
        }
        g.heading += rate * dt;
        const a = g.heading * Math.PI / 180;
        g.x += Math.sin(a) * AIRSPEED * dt;
        g.z += Math.cos(a) * AIRSPEED * dt;
        // (circling, the circles drift over the field)
        if (g.spiral && far > 30) {
            g.x += dx / far * 2.5 * dt;
            g.z += dz / far * 2.5 * dt;
        }
        // (over the field: down to land)
        if (far < 60 && !g.spiral) sink = Math.max(SINK, (g.y - fieldY) / 6);
        g.y -= sink * dt;
        // (on the way: kept clear of the slopes: there's lift over them)
        const under = this.ground.surfaceHeight(g.x, g.z);
        if (far > 150 && g.y < under + CLEARANCE) g.y += (under + CLEARANCE - g.y) * Math.min(1, dt * 0.8);
        if (g.y < Math.max(ground, under) + 1.2) {
            g.y = under + 1.2;
            g.landed = 0;
        }
        // leaning into the turn
        const bank = Math.atan(AIRSPEED * rate * Math.PI / 180 / 9.81) * 180 / Math.PI;
        g.bank += (bank - g.bank) * Math.min(1, dt * 2);
    }

    private show(g: Glider, camera: pc.Vec3) {
        g.root.setPosition(g.x, g.y, g.z);
        g.root.setEulerAngles(0, g.heading, 0);
        // (the whole thing swings round the wing, banking: roll about the line)
        g.root.rotateLocal(0, 0, -g.bank);
        g.people.enabled = Math.hypot(g.x - camera.x, g.y - camera.y, g.z - camera.z) < PEOPLE_WITHIN;
    }

    // For tests
    get flying(): { x: number; y: number; z: number; spiral: boolean }[] {
        return this.gliders.map(g => ({ x: g.x, y: g.y, z: g.z, spiral: g.spiral }));
    }
    get landing(): { x: number; z: number } {
        return this.field;
    }
}

// The wing: an arch of cells (local: x across, y up, z the way it flies),
// its middle LINES metres above the people, with the lines down to them
function buildWing([main, second, tips]: [RGB, RGB, RGB]): MeshBuilder {
    const m = new MeshBuilder();
    const SPAN = 64, ROUND = 14;
    // a point on the wing: s -1..1 across, u 0 (nose) .. 1 (tail), up = top or underside
    const point = (s: number, u: number, top: boolean): Vec3Tuple => {
        const theta = s * SPAN_ANGLE;
        const chord = CHORD * (1 - 0.42 * s * s);
        // airfoil half-thickness (a rounded nose, thin towards the tail)
        const t = chord * 0.14 * (1.48 * Math.sqrt(u) - 0.63 * u - 1.76 * u * u + 1.42 * u ** 3 - 0.51 * u ** 4);
        const off = top ? t : -t * 0.35;
        const r = ARC_RADIUS + off;
        const z = chord * (0.3 - u);
        // (the top puffs up between the ribs)
        const puff = top ? Math.abs(Math.sin(s * CELLS * Math.PI / 2)) * 0.03 * chord * Math.sin(u * Math.PI) : 0;
        return [Math.sin(theta) * (r + puff), LINES - ARC_RADIUS + Math.cos(theta) * (r + puff), z];
    };
    const colour = (s: number): RGB => {
        const cell = Math.floor((s + 1) / 2 * CELLS);
        if (cell < 4 || cell >= CELLS - 4) return tips;
        return Math.floor(cell / 4) % 2 ? second : main;
    };
    m.addSurface(SPAN, ROUND, (r, c) => point(r / SPAN * 2 - 1, c / ROUND, true), { color: r => colour(r / SPAN * 2 - 1), facing: [0, 1, 0] });
    m.addSurface(SPAN, ROUND, (r, c) => point(r / SPAN * 2 - 1, c / ROUND, false),
        { color: r => { const k = colour(r / SPAN * 2 - 1); return [k[0] * 0.8, k[1] * 0.8, k[2] * 0.8]; }, facing: [0, -1, 0] });
    // the lines: from the risers at the people's shoulders up to the
    // underside, fanning out across the span (thin: a few pixels away)
    const line: RGB = [60, 60, 66];
    for (const side of [-1, 1]) {
        const riser: Vec3Tuple = [side * 0.25, 1.25, 0.1];
        for (let k = 1; k <= 6; k++) {
            const s = side * k / 6.5;
            for (const u of [0.15, 0.55]) {
                const p = point(s, u, false);
                m.addBeam(riser, p, 0.008, line, 3);
            }
        }
    }
    return m;
}
