import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { player } from '../player';
import { settings } from '../settings';
import { applyMountainLight } from './terrainMaterial.ts';
import { roomAt } from './keepOut.ts';
import { buildNetwork, type OpenWay, type Way } from './villagePeople.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';
import type { Street } from './villageData.ts';

// --------------------------------------------------
// TAXIS AND HORSE CARRIAGES
// Zermatt has no cars. What drives its streets are small boxy electric
// taxis (about 4 m long, 20 km/h at most) and, for the hotels' guests,
// horse-drawn carriages. They drive all over the village, keep to the
// right, follow the real streets, stop when you stand in their way and
// nudge you aside rather than drive through you. Only the ones near you
// are drawn. A taxi can also be hired (see resortTaxis.ts): it then
// follows a route of its own instead of wandering.
// --------------------------------------------------

// How many, for each step of the menu's "Other skiers" slider
const TAXIS = [0, 10, 18, 26, 34, 42, 50];
const CARRIAGES = [0, 2, 4, 6, 8, 10, 12];
const ROAD_KINDS = new Set(['pedestrian', 'living_street', 'residential', 'unclassified', 'service', 'tertiary']);
const NEAR_VILLAGE = 1500;
const VISIBLE = 320;               // metres from the camera: further than this, not drawn (they still drive)
const TAXI_SPEED = 5.2;             // m/s (about 19 km/h)
const CARRIAGE_SPEED = 2.8;         // a horse's steady trot
const WHEEL_RADIUS = 0.3;

function material(gloss: number, macro: MacroMaps): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuseVertexColor = true;
    m.useMetalness = true;
    m.metalness = 0;
    m.gloss = gloss;
    applyMountainLight(m, macro);
    m.update();
    return m;
}

function glow(color: pc.Color): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuseVertexColor = true;
    m.emissive = color;
    m.emissiveIntensity = 1.6;
    m.update();
    return m;
}

function render(entity: pc.Entity, parts: [MeshBuilder, pc.Material][], shadows = true) {
    const instances = parts.filter(([b]) => b.vertexCount > 0).map(([b, m]) => new pc.MeshInstance(b.toMesh(app.graphicsDevice), m));
    entity.addComponent('render', { meshInstances: instances, castShadows: shadows, receiveShadows: true });
}

// A wheel turning about x: tyre, rim and spokes (spokes only if `spokes`)
function buildWheel(radius: number, width: number, tyre: RGB, rim: RGB, spokes: number): MeshBuilder {
    const m = new MeshBuilder();
    const ring: Vec3Tuple[] = [];
    for (let k = 0; k < 20; k++) {
        const a = (k / 20) * Math.PI * 2;
        ring.push([0, Math.cos(a) * radius, Math.sin(a) * radius]);
    }
    if (spokes) {
        // a carriage wheel: thin iron tyre on a wooden rim, wooden spokes, a hub
        m.addTube(ring, 0.03, 6, tyre, true);
        m.addTube(ring.map(([x, y, z]) => [x, y * 0.93, z * 0.93] as Vec3Tuple), 0.025, 6, rim, true);
        for (let k = 0; k < spokes; k++) {
            const a = (k / spokes) * Math.PI * 2;
            m.addBeam([0, 0, 0], [0, Math.cos(a) * radius * 0.92, Math.sin(a) * radius * 0.92], 0.016, rim, 4);
        }
        m.addBeam([-0.07, 0, 0], [0.07, 0, 0], 0.07, rim, 8);
    } else {
        // a small car wheel: a fat tyre and a grey hub cap
        m.addEllipsoid([0, 0, 0], [width / 2, radius, radius], { sides: 18, stacks: 8, color: tyre });
        m.addEllipsoid([0, 0, 0], [width / 2 + 0.012, radius * 0.55, radius * 0.55], { sides: 12, stacks: 6, color: rim });
    }
    return m;
}

// ---------- THE TAXI ----------
// Boxy and tall, white or silver, big windows all round, a roof sign

const TAXI_PAINT: RGB[] = [[236, 236, 232], [200, 202, 204], [240, 238, 230], [60, 64, 70]];
const TAXI_STRIPE: RGB[] = [[30, 80, 160], [190, 30, 35], [40, 120, 70], [230, 160, 20]];

function buildTaxi(paint: RGB, stripe: RGB) {
    const body = new MeshBuilder(), glass = new MeshBuilder(), lights = new MeshBuilder(), tail = new MeshBuilder();
    const dark: RGB = [34, 36, 40];
    // one tall box (a little narrower at the roof), slightly rounded edges
    body.addLoft([
        { y: 0.3, w: 0.69, d: 1.95 },
        { y: 0.34, w: 0.71, d: 1.98 },
        { y: 1.0, w: 0.71, d: 1.98 },
        { y: 1.7, w: 0.68, d: 1.9 },
        { y: 1.82, w: 0.64, d: 1.84 }
    ], { sides: 24, steps: 1, power: 0.12, color: () => paint });
    // a dark skirt round the bottom, bumpers, the stripe
    body.addLoft([{ y: 0.26, w: 0.7, d: 1.97 }, { y: 0.5, w: 0.725, d: 2.0 }], { sides: 24, steps: 1, power: 0.12, color: () => dark });
    for (const s of [-1, 1]) {
        body.addRoundedBox([s * 0.715, 0.86, 0], [0.015, 0.09, 3.8], 0.05, stripe);
        body.addRoundedBox([s * 0.8, 1.3, 1.45], [0.14, 0.12, 0.05], 0.1, dark);            // mirrors
    }
    // flat window panels round the cabin (thin, just outside the body)
    for (const s of [-1, 1]) glass.addRoundedBox([s * 0.712, 1.38, -0.12], [0.012, 0.6, 3.1], 0.05, [26, 34, 46]);
    glass.addRoundedBox([0, 1.36, 1.985], [1.24, 0.62, 0.012], 0.05, [36, 46, 60]);
    glass.addRoundedBox([0, 1.38, -1.985], [1.18, 0.5, 0.012], 0.05, [26, 34, 46]);
    // the roof sign
    lights.addRoundedBox([0, 1.94, 0.75], [0.5, 0.18, 0.24], 0.08, [255, 210, 60]);
    // headlights, tail lights
    for (const s of [-1, 1]) {
        lights.addRoundedBox([s * 0.48, 0.74, 2.0], [0.24, 0.13, 0.015], 0.1, [255, 248, 230]);
        tail.addRoundedBox([s * 0.58, 0.82, -2.0], [0.14, 0.24, 0.015], 0.1, [255, 40, 30]);
    }
    return { body, glass, lights, tail };
}

// ---------- THE HORSE AND CARRIAGE ----------

const COATS: RGB[] = [[96, 58, 34], [120, 72, 40], [40, 30, 26], [214, 208, 198], [150, 120, 90]];
const CARRIAGE_PAINT: RGB[] = [[22, 48, 34], [70, 18, 24], [20, 22, 28], [30, 40, 70]];
const LEG_PIVOTS: Vec3Tuple[] = [[0.19, 1.12, 0.55], [-0.19, 1.12, 0.55], [0.18, 1.15, -0.6], [-0.18, 1.15, -0.6]];
const CARRIAGE_BACK = 3.6;          // metres from the horse's middle to the carriage's middle

function buildHorse(coat: RGB) {
    const m = new MeshBuilder();
    const mane: RGB = coat[0] > 180 ? [190, 185, 175] : [28, 22, 20];
    const leather: RGB = [30, 22, 18];
    // barrel, deep chest in front, rounded rump behind
    m.addEllipsoid([0, 1.38, 0], [0.33, 0.4, 0.8], { sides: 14, stacks: 10, color: coat });
    m.addEllipsoid([0, 1.42, 0.5], [0.3, 0.44, 0.38], { sides: 14, stacks: 8, color: coat });
    m.addEllipsoid([0, 1.46, -0.55], [0.32, 0.4, 0.4], { sides: 14, stacks: 8, color: coat });
    // neck and head (head angled down, as when trotting in harness)
    m.addLoft([
        { y: 1.45, z: 0.6, w: 0.17, d: 0.2 }, { y: 1.75, z: 0.88, w: 0.13, d: 0.15 }, { y: 2.0, z: 1.05, w: 0.11, d: 0.12 }
    ], { sides: 8, steps: 2, color: () => coat });
    m.addBeam([0, 2.02, 1.02], [0, 1.72, 1.48], 0.1, coat, 8);
    m.addEllipsoid([0, 1.7, 1.5], [0.085, 0.09, 0.12], { sides: 8, stacks: 5, color: coat });
    for (const s of [-1, 1]) m.addBeam([s * 0.06, 2.06, 1.04], [s * 0.08, 2.2, 1.0], 0.025, coat, 4);
    // mane and tail
    m.addBeam([0, 1.62, 0.62], [0, 2.1, 1.0], 0.05, mane, 5);
    m.addBeam([0, 1.5, -0.8], [0, 0.85, -0.98], 0.07, mane, 6);
    // harness: collar, a padded saddle with little bells, the bridle
    m.addTube([[0.24, 1.45, 0.62], [0.2, 1.78, 0.72], [0, 1.9, 0.78], [-0.2, 1.78, 0.72], [-0.24, 1.45, 0.62], [0, 1.32, 0.58]], 0.06, 6, leather, true);
    m.addRoundedBox([0, 1.7, -0.05], [0.42, 0.1, 0.42], 0.4, leather);
    for (const s of [-1, 1]) m.addEllipsoid([s * 0.24, 1.62, -0.05], [0.04, 0.04, 0.04], { sides: 6, stacks: 4, color: [210, 170, 60] });
    m.addTube([[0.09, 1.75, 1.38], [0, 1.8, 1.4], [-0.09, 1.75, 1.38], [0, 1.66, 1.4]], 0.015, 4, leather, true);
    // a warm blanket over its back (winter)
    m.addRoundedBox([0, 1.62, -0.5], [0.66, 0.14, 0.62], 0.5, [130, 30, 30]);
    return m;
}

function buildLeg(coat: RGB, front: boolean) {
    const m = new MeshBuilder();
    // (pivot at the top; the hoof on the ground below.) A muscular upper
    // leg, a knobbly knee or hock, a slim lower leg, the fetlock, a hoof
    const knee = front ? 0.05 : -0.1;
    m.addLoft([
        { y: 0.08, z: 0, w: 0.12, d: 0.16 },
        { y: -0.2, z: knee * 0.5, w: 0.1, d: 0.13 },
        { y: -0.48, z: knee, w: 0.065, d: 0.075 },
        { y: -0.55, z: knee, w: 0.06, d: 0.07 },
        { y: -0.9, z: 0, w: 0.045, d: 0.05 },
        { y: -0.98, z: 0.01, w: 0.055, d: 0.06 },
        { y: -1.05, z: 0.03, w: 0.05, d: 0.055 }
    ], { sides: 8, steps: 2, color: () => coat });
    m.addLoft([{ y: -1.05, z: 0.03, w: 0.06, d: 0.07 }, { y: -1.14, z: 0.05, w: 0.07, d: 0.085 }], { sides: 8, steps: 1, color: () => [40, 34, 30] });
    return m;
}

function buildCarriage(paint: RGB) {
    const m = new MeshBuilder();
    const z0 = -CARRIAGE_BACK;
    const trim: RGB = [190, 150, 60], dark: RGB = [26, 24, 22], seat: RGB = [110, 30, 30];
    // the body and its curved front
    m.addRoundedBox([0, 1.05, z0], [1.25, 0.55, 2.2], 0.2, paint);
    m.addRoundedBox([0, 1.33, z0], [1.28, 0.05, 2.24], 0.4, trim);
    // the driver's bench at the front, the passengers' seat behind
    m.addRoundedBox([0, 1.6, z0 + 0.9], [1.1, 0.5, 0.5], 0.3, paint);
    m.addRoundedBox([0, 1.88, z0 + 0.9], [1.0, 0.1, 0.5], 0.4, seat);
    m.addRoundedBox([0, 1.45, z0 - 0.45], [1.15, 0.14, 0.75], 0.4, seat);
    m.addRoundedBox([0, 1.75, z0 - 0.82], [1.15, 0.6, 0.12], 0.4, seat);
    // the folded-back hood (black leather)
    m.addEllipsoid([0, 1.9, z0 - 0.95], [0.62, 0.35, 0.28], { sides: 12, stacks: 6, to: Math.PI * 0.5, color: dark });
    // a tartan blanket on the seat
    m.addRoundedBox([0, 1.54, z0 - 0.3], [1.1, 0.06, 0.5], 0.5, [40, 70, 50]);
    // the two shafts forward to the horse, the axles
    for (const s of [-1, 1]) {
        m.addBeam([s * 0.5, 1.0, z0 + 1.05], [s * 0.36, 1.3, 0.35], 0.035, dark, 5);
        // lanterns at the front corners
        m.addRoundedBox([s * 0.66, 1.75, z0 + 1.15], [0.12, 0.2, 0.12], 0.3, [255, 230, 170]);
    }
    m.addBeam([-0.75, 0.58, z0 + 0.7], [0.75, 0.58, z0 + 0.7], 0.035, dark, 6);
    m.addBeam([-0.8, 0.7, z0 - 0.7], [0.8, 0.7, z0 - 0.7], 0.035, dark, 6);
    // the driver: dark coat, red scarf, a felt hat, the reins to the horse
    const coat: RGB = [30, 32, 38];
    m.addLoft([{ y: 1.85, z: z0 + 0.9, w: 0.2, d: 0.16 }, { y: 2.3, z: z0 + 0.92, w: 0.21, d: 0.15 }, { y: 2.45, z: z0 + 0.93, w: 0.1, d: 0.08 }],
        { sides: 8, steps: 1, color: () => coat });
    m.addBeam([0, 2.43, z0 + 0.94], [0, 2.5, z0 + 0.95], 0.07, [170, 30, 30], 6);
    m.addEllipsoid([0, 2.62, z0 + 0.96], [0.085, 0.1, 0.095], { sides: 8, stacks: 5, color: [220, 175, 145] });
    m.addBeam([0, 2.7, z0 + 0.96], [0, 2.8, z0 + 0.96], 0.11, [50, 40, 32], 10);
    m.addBeam([0, 2.69, z0 + 0.96], [0, 2.71, z0 + 0.96], 0.17, [50, 40, 32], 10);
    for (const s of [-1, 1]) {
        m.addBeam([s * 0.21, 2.3, z0 + 0.92], [s * 0.18, 2.05, z0 + 1.3], 0.05, coat, 5);
        m.addBeam([s * 0.17, 2.03, z0 + 1.33], [s * 0.08, 1.75, 1.38], 0.008, dark, 3);
    }
    return m;
}

// ---------- ONE VEHICLE ----------

export class Vehicle {
    readonly root = new pc.Entity('Village vehicle');
    readonly tilt = new pc.Entity('tilt');
    readonly wheels: { entity: pc.Entity; radius: number }[] = [];
    readonly legs: pc.Entity[] = [];
    way = 0;
    forward = true;
    distance = 0;
    speed = 0;
    blocked = 0;                // seconds stopped behind someone
    heading = 0;
    pitch = 0;
    x = 0; z = 0;
    spin = 0;                   // the wheels' turn
    phase = Math.random() * 6;  // the horse's step
    // hired (a taxi you called)
    route: Way | null = null;   // following this instead of the streets (distance is along it)
    arrived: (() => void) | null = null;
    hired = false;
    passenger = false;          // you're inside
    hold = false;               // standing at the kerb
    wait = 0;                   // seconds before driving on (after dropping you off)
    hurry = 1;                  // the ride sped up (W)
    ghost = 0;                  // seconds not waiting for other vehicles (stuck behind one with you inside)
    readonly kind: 'taxi' | 'carriage';
    readonly cruise: number;
    readonly length: number;
    readonly halfWidth: number;
    readonly front: number;     // metres from the middle to the front

    constructor(kind: 'taxi' | 'carriage') {
        this.kind = kind;
        this.cruise = kind === 'taxi' ? TAXI_SPEED * (0.85 + Math.random() * 0.3) : CARRIAGE_SPEED * (0.9 + Math.random() * 0.2);
        this.length = kind === 'taxi' ? 4 : 6.2;
        this.halfWidth = kind === 'taxi' ? 0.75 : 0.8;
        this.front = kind === 'taxi' ? 2 : 1.6;
        this.root.addChild(this.tilt);
        app.root.addChild(this.root);
    }
}

export class VillageTraffic {
    private readonly ground: ResortGround;
    private readonly middle: Point;
    readonly ways: OpenWay[];
    private readonly ends: Map<string, { way: number; atStart: boolean }[]>;
    private readonly keyOf: (p: Point) => string;
    private readonly cumulative: number[] = [];
    private vehicles: Vehicle[] = [];
    generation = 0;             // goes up when the vehicles are built again (the slider)
    private shownLevel = -1;
    private readonly materials: { paint: pc.StandardMaterial; glass: pc.StandardMaterial; lights: pc.StandardMaterial; tail: pc.StandardMaterial };

    constructor(ground: ResortGround, macro: MacroMaps, streets: Street[], middle: Point) {
        this.ground = ground;
        this.middle = middle;
        const network = buildNetwork(streets, middle, ROAD_KINDS, 3.5, 1.1);
        this.ways = network.ways;
        this.ends = network.ends;
        this.keyOf = network.keyOf;
        let total = 0;
        for (const w of this.ways) this.cumulative.push(total += w.busy);
        this.materials = {
            paint: material(0.55, macro),
            glass: material(0.9, macro),
            lights: glow(new pc.Color(1, 0.95, 0.8)),
            tail: glow(new pc.Color(1, 0.15, 0.1))
        };
    }

    private randomWay(): number {
        const t = Math.random() * this.cumulative[this.cumulative.length - 1];
        let lo = 0, hi = this.cumulative.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (this.cumulative[mid] < t) lo = mid + 1; else hi = mid;
        }
        return lo;
    }

    private rebuild(level: number) {
        this.shownLevel = level;
        this.generation++;
        for (const v of this.vehicles) v.root.destroy();
        this.vehicles = [];
        if (!this.ways.length) return;
        const m = this.materials;
        for (let i = 0; i < TAXIS[level]; i++) {
            const v = new Vehicle('taxi');
            const t = buildTaxi(TAXI_PAINT[i % TAXI_PAINT.length], TAXI_STRIPE[(i * 3) % TAXI_STRIPE.length]);
            render(v.tilt, [[t.body, m.paint], [t.glass, m.glass], [t.lights, m.lights], [t.tail, m.tail]]);
            for (const [x, z] of [[0.62, 1.25], [-0.62, 1.25], [0.62, -1.25], [-0.62, -1.25]]) {
                const wheel = new pc.Entity('wheel');
                render(wheel, [[buildWheel(WHEEL_RADIUS, 0.2, [22, 22, 24], [150, 152, 156], 0), m.paint]]);
                wheel.setLocalPosition(x, WHEEL_RADIUS, z);
                v.tilt.addChild(wheel);
                v.wheels.push({ entity: wheel, radius: WHEEL_RADIUS });
            }
            this.place(v);
            this.vehicles.push(v);
        }
        for (let i = 0; i < CARRIAGES[level]; i++) {
            const v = new Vehicle('carriage');
            const coat = COATS[i % COATS.length];
            render(v.tilt, [[buildHorse(coat), m.paint], [buildCarriage(CARRIAGE_PAINT[i % CARRIAGE_PAINT.length]), m.paint]]);
            LEG_PIVOTS.forEach((p, k) => {
                const leg = new pc.Entity('leg');
                render(leg, [[buildLeg(coat, k < 2), m.paint]]);
                leg.setLocalPosition(p[0], p[1], p[2]);
                v.tilt.addChild(leg);
                v.legs.push(leg);
            });
            const wood: RGB = [120, 80, 45];
            for (const [x, z, r] of [[0.72, -CARRIAGE_BACK + 0.7, 0.45], [-0.72, -CARRIAGE_BACK + 0.7, 0.45], [0.8, -CARRIAGE_BACK - 0.7, 0.62], [-0.8, -CARRIAGE_BACK - 0.7, 0.62]]) {
                const wheel = new pc.Entity('wheel');
                render(wheel, [[buildWheel(r, 0.06, [30, 30, 32], wood, 12), m.paint]]);
                wheel.setLocalPosition(x, r, z);
                v.tilt.addChild(wheel);
                v.wheels.push({ entity: wheel, radius: r });
            }
            this.place(v);
            this.vehicles.push(v);
        }
        if (this.vehicles.length) console.log(`ALPINE: ${TAXIS[level]} electric taxis, ${CARRIAGES[level]} horse carriages`);
    }

    // Start somewhere on a busy road (not on top of another vehicle)
    private place(v: Vehicle) {
        for (let tries = 0; tries < 20; tries++) {
            v.way = this.randomWay();
            v.forward = Math.random() < 0.5;
            v.distance = Math.random() * this.ways[v.way].length;
            this.locate(v, 0);
            if (roomAt(this.ways[v.way], v.distance, 0).open && !this.vehicles.some(o => Math.hypot(o.x - v.x, o.z - v.z) < 15)) break;
        }
        v.speed = v.cruise * 0.5;
    }

    update(dt: number, camera: pc.Vec3) {
        const level = Math.max(0, Math.min(TAXIS.length - 1, Math.round(settings.npcs)));
        if (level !== this.shownLevel) this.rebuild(level);
        const near = Math.hypot(camera.x - this.middle[0], camera.z - this.middle[1]) < NEAR_VILLAGE;
        if (!near) {
            for (const v of this.vehicles) if (v.root.enabled) v.root.enabled = false;
            return;
        }
        if (dt <= 0) return;
        // all of them drive; the ones near you are drawn
        for (const v of this.vehicles) this.drive(v, dt);
        for (const v of this.vehicles) {
            const shown = Math.hypot(v.x - camera.x, v.z - camera.z) < VISIBLE;
            if (v.root.enabled !== shown) v.root.enabled = shown;
            if (shown) this.show(v, dt);
        }
    }

    // The taxis (to hire)
    get taxis(): Vehicle[] {
        return this.vehicles.filter(v => v.kind === 'taxi');
    }

    // Hired: drive along this route, then call `arrived`
    follow(v: Vehicle, route: Way, arrived: () => void) {
        v.route = route;
        v.distance = 0;
        v.forward = true;
        v.arrived = arrived;
        v.hold = false;
        v.blocked = 0;
    }

    // Put it somewhere else on the streets (where nobody sees it happen)
    moveTo(v: Vehicle, way: number, distance: number) {
        v.route = null;
        v.way = way;
        v.distance = distance;
        v.forward = Math.random() < 0.5;
        this.locate(v, 0);
        v.speed = v.cruise * 0.5;
    }

    // Straight to this far along its route (skipping the rest of a ride)
    jumpTo(v: Vehicle, distance: number) {
        v.distance = distance;
        this.locate(v, 0);
    }

    // Free again: back to wandering the streets from here (on, the way
    // it's facing)
    release(v: Vehicle, way: number, distance: number, wait = 0) {
        v.route = null;
        v.arrived = null;
        v.hired = false;
        v.passenger = false;
        v.hold = false;
        v.hurry = 1;
        v.ghost = 0;
        v.wait = wait;
        v.way = way;
        v.distance = Math.max(0, Math.min(this.ways[way].length, distance));
        const w = this.ways[way];
        let i = 1;
        while (i < w.along.length - 1 && w.along[i] < v.distance) i++;
        const dx = w.points[i][0] - w.points[i - 1][0], dz = w.points[i][1] - w.points[i - 1][1];
        v.forward = dx * Math.sin(v.heading) + dz * Math.cos(v.heading) >= 0;
    }

    private drive(v: Vehicle, dt: number) {
        const sin = Math.sin(v.heading), cos = Math.cos(v.heading);
        // Anyone in the way? You (standing or walking), or another vehicle
        // ahead going the same way: slow down and stop behind them
        let clear = Infinity;
        const ahead = (x: number, z: number, width: number) => {
            const dx = x - v.x, dz = z - v.z;
            const f = dx * sin + dz * cos, s = dx * cos - dz * sin;
            if (f > 0 && Math.abs(s) < v.halfWidth + width) clear = Math.min(clear, f - v.front);
        };
        if (!v.passenger) ahead(player.x, player.z, 0.6);
        let byVehicle = false;
        v.ghost = Math.max(0, v.ghost - dt);
        for (const o of this.vehicles) {
            if (o === v || v.ghost > 0) continue;
            const before = clear;
            ahead(o.x, o.z, o.halfWidth);
            if (clear < before) byVehicle = clear < 9;
        }
        const cruise = v.cruise * v.hurry;
        let target = clear < 2 ? 0 : clear < 9 ? cruise * (clear - 2) / 7 : cruise;
        if (v.route) {
            // (slowing down to stop at the end of the route)
            target = Math.min(target, Math.sqrt(2 * 2.5 * Math.max(0, v.route.length - v.distance)) + 0.3);
        }
        if (v.hold || v.wait > 0) target = 0;
        v.wait = Math.max(0, v.wait - dt);
        v.speed += Math.max(-4 * v.hurry * dt, Math.min(1.2 * v.hurry * dt, target - v.speed));
        // (stuck nose to nose with another: turn round after a while; a
        // hired taxi doesn't turn back, it squeezes past)
        v.blocked = v.speed < 0.2 && byVehicle ? v.blocked + dt : 0;
        if (v.blocked > (v.route ? 3 : 5)) {
            if (v.route) v.ghost = 5; else v.forward = !v.forward;
            v.blocked = 0;
        }

        v.distance += (v.forward ? 1 : -1) * v.speed * dt;
        if (v.route) {
            // there (or stopped just short of it: e.g. you're standing in
            // the street where you called it)
            const short = v.route.length - v.distance;
            if (short <= 0 || (short < 10 && v.speed < 0.15 && clear < 9 && v.arrived)) {
                v.distance = Math.min(v.distance, v.route.length);
                v.speed = 0;
                const arrived = v.arrived;
                v.arrived = null;
                arrived?.();
            }
            this.locate(v, dt);
            this.nudge(v);
            return;
        }
        const way = this.ways[v.way];
        // (a building across the street: back the other way)
        const on = v.distance + (v.forward ? 3 : -3);
        if (on > 0 && on < way.length && !roomAt(way, on, 0).open && roomAt(way, v.distance, 0).open) v.forward = !v.forward;
        if (v.distance < 0 || v.distance > way.length) {
            const end = v.distance < 0 ? way.points[0] : way.points[way.points.length - 1];
            const options = (this.ends.get(this.keyOf(end)) ?? []).filter(o => o.way !== v.way);
            if (options.length) {
                const next = options[Math.floor(Math.random() * options.length)];
                v.way = next.way;
                v.forward = next.atStart;
                v.distance = next.atStart ? 0 : this.ways[next.way].length;
            } else {
                v.forward = !v.forward;
                v.distance = Math.max(0, Math.min(way.length, v.distance));
            }
        }
        this.locate(v, dt);
        this.nudge(v);
    }

    // You can't walk through it: nudged out to the side
    private nudge(v: Vehicle) {
        if (v.passenger) return;
        const dx = player.x - v.x, dz = player.z - v.z;
        const f = dx * Math.sin(v.heading) + dz * Math.cos(v.heading), s = dx * Math.cos(v.heading) - dz * Math.sin(v.heading);
        const back = v.length - v.front;
        if (f < v.front + 0.3 && f > -back - 0.3 && Math.abs(s) < v.halfWidth + 0.35 && !player.riding) {
            const push = (v.halfWidth + 0.35) * Math.sign(s || 1) - s;
            player.x += Math.cos(v.heading) * push;
            player.z -= Math.sin(v.heading) * push;
        }
    }

    // Draw it where it is (only the ones near you): on the slope, wheels
    // rolling, the horse trotting
    private show(v: Vehicle, dt: number) {
        const sin = Math.sin(v.heading), cos = Math.cos(v.heading);
        const half = v.kind === 'taxi' ? 1.3 : 2;
        const y = this.ground.drawnHeight(v.x, v.z) + 0.1;
        const rise = (this.ground.drawnHeight(v.x + sin * half, v.z + cos * half) - this.ground.drawnHeight(v.x - sin * half, v.z - cos * half)) / (2 * half);
        v.pitch = -Math.atan(rise) * 180 / Math.PI;
        v.root.setPosition(v.x, y, v.z);
        v.root.setEulerAngles(0, v.heading * 180 / Math.PI, 0);
        v.tilt.setLocalEulerAngles(v.pitch, 0, 0);
        v.spin += v.speed * dt;
        for (const w of v.wheels) w.entity.setLocalEulerAngles((v.spin / w.radius) * 180 / Math.PI, 0, 0);
        if (v.legs.length) {
            v.phase += v.speed * dt / 2.4 * Math.PI * 2;
            const trot = Math.min(1, v.speed / 1.5);
            // a trot: diagonal pairs of legs move together
            v.legs.forEach((leg, k) => {
                const pair = k === 0 || k === 3 ? 0 : Math.PI;
                leg.setLocalEulerAngles(-Math.sin(v.phase + pair) * 28 * trot, 0, 0);
            });
        }
    }

    // Where it is on its road (or route), keeping to the right
    private locate(v: Vehicle, dt: number) {
        const wandering = v.route ? null : this.ways[v.way], way = v.route ?? this.ways[v.way];
        let i = 1;
        while (i < way.along.length - 1 && way.along[i] < v.distance) i++;
        const [ax, az] = way.points[i - 1], [bx, bz] = way.points[i];
        const segment = way.along[i] - way.along[i - 1] || 1;
        const t = Math.max(0, Math.min(1, (v.distance - way.along[i - 1]) / segment));
        const dir = v.forward ? 1 : -1;
        const dx = (bx - ax) / segment * dir, dz = (bz - az) / segment * dir;
        const keep = way.width >= 5 ? 1.1 : 0.35;
        const lane = wandering ? dir * roomAt(wandering, v.distance, keep * dir).side : keep;
        const x = ax + (bx - ax) * t - dz * lane;
        const z = az + (bz - az) * t + dx * lane;
        // turn smoothly onto the new direction (a car can't spin on the spot)
        const heading = Math.atan2(dx, dz);
        const change = ((heading - v.heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
        v.heading += dt > 0 ? change * Math.min(1, dt * 3) : change;
        if (dt > 0) {
            const k = Math.min(1, dt * 5);
            v.x += (x - v.x) * k;
            v.z += (z - v.z) * k;
        } else {
            v.x = x; v.z = z;
        }
    }
}
