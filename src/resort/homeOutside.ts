import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { settings } from '../settings';
import { ownsProperty } from '../properties';
import { homeLook, shows } from '../homeStyle';
import { findPadNear, setHomePads, type HomePad } from '../heli';
import { findTreeCollision } from '../world/obstacles';
import { applyMountainLight } from './terrainMaterial.ts';
import { glowsAtNight } from './nightLights.ts';
import { createHelipad } from './helicopter.ts';
import { createRoofHelipad } from './roofHelipad.ts';
import { wallTopOf } from './resortVillage.ts';
import type { HomeSite } from './homeInterior.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { StreetIndex } from './villageStreets.ts';

// --------------------------------------------------
// OUTSIDE YOUR HOME
// What you've bought for outside a home (homeStyle.ts), built round the
// real building: festive lights under its eaves (at its real wall
// height), lanterns and a wreath by the door, a ski rack, a snowman, a
// larch hot tub beside the house and your own helipad nearby (your
// helicopter lands there when you call it near home: heli.ts).
// Built again whenever you buy something or put it away.
// --------------------------------------------------

const FIR: RGB = [34, 74, 42];
const IRON: RGB = [34, 34, 36];
const LARCH: RGB = [112, 72, 42];
const SNOW: RGB = [246, 248, 252];

interface Built { entity: pc.Entity; pad: pc.Entity | null }

function hexRgb(hex: string): RGB {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export class HomeOutside {
    private readonly ground: ResortGround;
    private readonly macro: MacroMaps;
    private readonly streets: StreetIndex;
    private readonly sites: HomeSite[];
    private readonly lit: pc.StandardMaterial;
    private readonly glow: pc.StandardMaterial;
    private readonly water: pc.StandardMaterial;
    private readonly built = new Map<string, Built>();
    private readonly padSpots = new Map<string, { x: number; z: number; y: number } | null>();
    private readonly roofPadOf: (site: HomeSite) => HomePad | null;

    constructor(ground: ResortGround, macro: MacroMaps, streets: StreetIndex, sites: HomeSite[], roofPadOf: (site: HomeSite) => HomePad | null) {
        this.roofPadOf = roofPadOf;
        this.ground = ground;
        this.macro = macro;
        this.streets = streets;
        this.sites = sites;
        const lit = new pc.StandardMaterial();
        lit.diffuseVertexColor = true;
        lit.useMetalness = true;
        lit.metalness = 0;
        lit.gloss = 0.3;
        lit.cull = pc.CULLFACE_NONE;            // (the tub is seen from inside too)
        applyMountainLight(lit, macro);
        lit.update();
        this.lit = lit;
        const glow = new pc.StandardMaterial();
        glow.diffuseVertexColor = true;
        glow.emissive = new pc.Color(1, 0.82, 0.55);
        glow.update();
        glowsAtNight(glow, 0.5, 3.2);
        this.glow = glow;
        const water = new pc.StandardMaterial();
        water.diffuse = new pc.Color(0.05, 0.16, 0.18);
        water.useMetalness = true;
        water.metalness = 0.1;
        water.gloss = 0.92;
        applyMountainLight(water, macro);
        water.update();
        this.water = water;
    }

    // Build (again) what's outside every home you own
    refresh(propertyId?: string) {
        for (const site of this.sites) {
            const id = site.property.id;
            if (propertyId && id !== propertyId) continue;
            const old = this.built.get(id);
            if (old) { old.entity.destroy(); old.pad?.destroy(); this.built.delete(id); }
            if (!ownsProperty(id)) continue;
            this.build(site);
        }
        // (your helipads: on the penthouse's roof, or bought for another home)
        const pads: HomePad[] = [];
        for (const site of this.sites) {
            const id = site.property.id;
            if (!ownsProperty(id)) continue;
            const pad = this.roofPadOf(site) ?? (shows(homeLook(id), 'helipad') ? this.padSpots.get(id) : null);
            if (pad) pads.push(pad);
        }
        setHomePads(pads);
    }

    // Open, level ground nearby, off the streets and clear of buildings
    private free(x: number, z: number, radius: number): boolean {
        if (findTreeCollision(x, z, radius)) return false;
        const hit = this.streets.nearest(x, z, 12);
        if (hit && hit.distance < hit.street.width / 2 + radius + 0.3) return false;
        const h = (px: number, pz: number) => this.ground.surfaceHeight(px, pz);
        const tilt = Math.max(Math.abs(h(x + radius, z) - h(x - radius, z)), Math.abs(h(x, z + radius) - h(x, z - radius))) / (2 * radius);
        return tilt < 0.55;        // (chalets stand on hillsides: dug in a little, see placed)
    }

    private build(site: HomeSite) {
        const look = homeLook(site.property.id);
        const height = (x: number, z: number) => this.ground.surfaceHeight(x, z);
        const b = new MeshBuilder(), glowB = new MeshBuilder(), waterB = new MeshBuilder();
        const nx = site.nx, nz = site.nz;             // out of the door wall
        const ax = -nz, az = nx;                       // along it
        // A thing at (x, z) on the ground, its front (+z) turned towards (fx, fz)
        // (on a slope: radius > 0 stands it on the lowest ground under it, dug
        // into the uphill side; radius < 0 on the highest, for a thing on posts)
        const placed = (x: number, z: number, fx: number, fz: number, build: () => void, radius = 0) => {
            let y = height(x, z);
            const r = Math.abs(radius);
            for (let k = 0; r > 0 && k < 8; k++) {
                const a = k / 8 * Math.PI * 2, g = height(x + Math.cos(a) * r, z + Math.sin(a) * r);
                y = radius > 0 ? Math.min(y, g) : Math.max(y, g);
            }
            const m = new pc.Mat4().setTRS(new pc.Vec3(x, y - (radius > 0 ? 0.04 : 0), z), new pc.Quat().setFromEulerAngles(0, Math.atan2(fx, fz) * 180 / Math.PI, 0), pc.Vec3.ONE);
            b.transform = m; glowB.transform = m; waterB.transform = m;
            build();
            b.transform = null; glowB.transform = null; waterB.transform = null;
        };

        // ---- festive lights under the eaves ----
        const top = wallTopOf(site.outline);
        if (shows(look, 'eaves') && top !== undefined) {
            const o = site.outline;
            let area = 0;
            for (let i = 0; i < o.length; i++) { const [x0, z0] = o[i], [x1, z1] = o[(i + 1) % o.length]; area += x0 * z1 - x1 * z0; }
            const turn = area > 0 ? 1 : -1;
            for (let i = 0; i < o.length; i++) {
                const [x0, z0] = o[i], [x1, z1] = o[(i + 1) % o.length];
                const length = Math.hypot(x1 - x0, z1 - z0);
                if (length < 0.6) continue;
                // (outwards: to the right going round anticlockwise)
                const ox = (z1 - z0) / length * turn, oz = -(x1 - x0) / length * turn;
                const hooks = Math.max(1, Math.round(length / 1.4));
                const path: Vec3Tuple[] = [];
                const steps = hooks * 6;
                for (let k = 0; k <= steps; k++) {
                    const t = k / steps, sag = Math.sin((k % 6) / 6 * Math.PI) * 0.12;
                    path.push([x0 + (x1 - x0) * t + ox * 0.22, top - 0.1 - sag, z0 + (z1 - z0) * t + oz * 0.22]);
                }
                b.addTube(path, 0.006, 4, [30, 30, 30]);
                for (let k = 1; k < steps; k += 2) {
                    const [px, py, pz] = path[k];
                    glowB.addEllipsoid([px, py - 0.04, pz], [0.032, 0.045, 0.032], { sides: 6, stacks: 4, color: [255, 222, 160] });
                }
            }
        }

        // ---- by the door ----
        const doorX = site.wallX, doorZ = site.wallZ;
        if (shows(look, 'door')) {
            for (const side of [-1, 1]) {
                placed(doorX + ax * side * 1.0 + nx * 0.35, doorZ + az * side * 1.0 + nz * 0.35, nx, nz, () => lantern(b, glowB));
            }
            // the wreath on the wall above the door
            const ring: Vec3Tuple[] = [];
            const y = height(doorX + nx * 0.3, doorZ + nz * 0.3) + 2.3;
            for (let k = 0; k < 24; k++) {
                const a = k / 24 * Math.PI * 2;
                ring.push([doorX + nx * 0.08 + ax * Math.cos(a) * 0.24, y + Math.sin(a) * 0.24, doorZ + nz * 0.08 + az * Math.cos(a) * 0.24]);
            }
            b.addTube(ring, 0.055, 7, FIR, true);
            b.addRoundedBox([doorX + nx * 0.14, y - 0.24, doorZ + nz * 0.14], [0.16, 0.1, 0.05], 0.4, [180, 20, 24]);
        }
        if (shows(look, 'rack')) {
            placed(doorX - ax * 2.4 + nx * 0.4, doorZ - az * 2.4 + nz * 0.4, nx, nz, () => skiRack(b, hexRgb(settings.outfit.skis)));
        }

        // ---- in front: the snowman ----
        if (shows(look, 'snowman')) {
            const spot = this.spotNear(doorX, doorZ, nx, nz, ax, az, 0.6);
            if (spot) placed(spot.x, spot.z, -ax * Math.sign(spot.side) + nx, -az * Math.sign(spot.side) + nz, () => snowman(b), 0.45);
        }

        // ---- beside the house: the hot tub ----
        if (shows(look, 'hottub')) {
            let spot: { x: number; z: number; fx: number; fz: number } | null = null;
            const o = site.outline;
            let cx = 0, cz = 0;
            for (const [x, z] of o) { cx += x; cz += z; }
            cx /= o.length; cz /= o.length;
            for (let i = 0; i < o.length && !spot; i++) {
                const [x0, z0] = o[i], [x1, z1] = o[(i + 1) % o.length];
                const length = Math.hypot(x1 - x0, z1 - z0);
                if (length < 3) continue;
                let ox = -(z1 - z0) / length, oz = (x1 - x0) / length;
                const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
                if (ox * (mx - cx) + oz * (mz - cz) < 0) { ox = -ox; oz = -oz; }
                if (Math.abs(ox * nx + oz * nz) > 0.9 && ox * nx + oz * nz > 0) continue;    // (not in front of the door)
                for (const out of [2.1, 2.8, 3.6]) {
                    for (const along of [0, 0.3, -0.3]) {
                        const x = mx + (x1 - x0) * along + ox * out, z = mz + (z1 - z0) * along + oz * out;
                        if (this.free(x, z, 1.2)) { spot = { x, z, fx: ox, fz: oz }; break; }
                    }
                    if (spot) break;
                }
            }
            if (spot) placed(spot.x, spot.z, spot.fx, spot.fz, () => hotTub(b, waterB, glowB), -1.5);
        }

        const entity = new pc.Entity(`Outside ${site.property.name}`);
        const add = (m: MeshBuilder, material: pc.Material, shadows: boolean) => {
            if (m.vertexCount === 0) return;
            const child = new pc.Entity();
            child.addComponent('render', { meshInstances: [new pc.MeshInstance(m.toMesh(app.graphicsDevice), material)], castShadows: shadows, receiveShadows: true });
            entity.addChild(child);
        };
        add(b, this.lit, true);
        add(glowB, this.glow, false);
        add(waterB, this.water, false);
        app.root.addChild(entity);

        // ---- your helipad (the spot found once, then kept) ----
        let pad: pc.Entity | null = null;
        const roof = this.roofPadOf(site);
        if (roof) pad = createRoofHelipad(this.macro, roof.x, roof.y, roof.z, roof.roof!.heading);
        else if (shows(look, 'helipad')) {
            const id = site.property.id;
            if (!this.padSpots.has(id) || !this.padSpots.get(id)) {
                const found = findPadNear(doorX + nx * 6, doorZ + nz * 6);
                this.padSpots.set(id, found);
            }
            const spot = this.padSpots.get(id);
            if (spot) {
                pad = createHelipad(this.macro, spot.x, spot.z, Math.atan2(nx, nz) * 180 / Math.PI, height);
            }
        }
        this.built.set(site.property.id, { entity, pad });
    }

    // The nearest free spot in front of the door, a little to one side
    private spotNear(x: number, z: number, nx: number, nz: number, ax: number, az: number, radius: number) {
        const offsets: [number, number][] = [];
        for (let out = 2.5; out <= 10; out += 0.75) for (let side = 1.5; side <= 8; side += 0.75) offsets.push([out, side], [out, -side]);
        offsets.sort((p, q) => Math.hypot(p[0], p[1] * 0.8) - Math.hypot(q[0], q[1] * 0.8));
        for (const [out, side] of offsets) {
            const px = x + nx * out + ax * side, pz = z + nz * out + az * side;
            if (this.free(px, pz, radius)) return { x: px, z: pz, side };
        }
        return null;
    }
}

// ---------- the things (each built facing +z) ----------

function lantern(b: MeshBuilder, glow: MeshBuilder) {
    b.addRoundedBox([0, 0.03, 0], [0.26, 0.06, 0.26], 0.2, IRON);
    for (const x of [-0.11, 0.11]) for (const z of [-0.11, 0.11]) b.addRoundedBox([x, 0.3, z], [0.025, 0.5, 0.025], 0.2, IRON);
    b.addRoundedBox([0, 0.57, 0], [0.28, 0.05, 0.28], 0.2, IRON);
    b.addLoft([{ y: 0.59, w: 0.14, d: 0.14 }, { y: 0.7, w: 0.01, d: 0.01 }], { sides: 4, steps: 1, color: () => IRON });
    b.addRoundedBox([0, 0.14, 0], [0.07, 0.16, 0.07], 0.3, [240, 232, 210]);       // the candle
    glow.addEllipsoid([0, 0.27, 0], [0.04, 0.075, 0.04], { sides: 6, stacks: 4, color: [255, 190, 90] });
}

function skiRack(b: MeshBuilder, color: RGB) {
    // two posts, a top rail with slots, two pairs of skis leaning in it
    for (const x of [-0.7, 0.7]) b.addRoundedBox([x, 0.55, 0], [0.08, 1.1, 0.08], 0.2, LARCH);
    b.addRoundedBox([0, 1.05, 0], [1.5, 0.08, 0.12], 0.2, LARCH);
    b.addRoundedBox([0, 0.25, 0.25], [1.5, 0.06, 0.1], 0.2, LARCH);
    const pairs: [number, RGB][] = [[-0.35, color], [0.3, [40, 40, 44]]];
    for (const [x, c] of pairs) {
        for (const dx of [-0.05, 0.05]) {
            b.addBeam([x + dx, 0.0, 0.32], [x + dx, 1.7, -0.05], 0.035, c, 4);
        }
    }
}

function snowman(b: MeshBuilder) {
    b.addEllipsoid([0, 0.36, 0], [0.42, 0.38, 0.42], { sides: 14, stacks: 10, color: SNOW });
    b.addEllipsoid([0, 0.95, 0], [0.3, 0.28, 0.3], { sides: 14, stacks: 10, color: SNOW });
    b.addEllipsoid([0, 1.38, 0], [0.2, 0.19, 0.2], { sides: 12, stacks: 8, color: SNOW });
    b.addLoft([{ y: 1.38, z: 0.17, w: 0.03, d: 0.03 }, { y: 1.37, z: 0.36, w: 0.003, d: 0.003 }].map(r => ({ ...r, x: 0 })), { axis: 'z', sides: 8, steps: 1, color: () => [230, 110, 20] });
    for (const x of [-0.07, 0.07]) b.addEllipsoid([x, 1.44, 0.18], [0.022, 0.022, 0.015], { sides: 6, stacks: 4, color: [20, 20, 22] });
    for (const y of [0.85, 0.98, 1.1]) b.addEllipsoid([0, y, 0.28 - (y - 0.98) * 0.4], [0.025, 0.025, 0.015], { sides: 6, stacks: 4, color: [20, 20, 22] });
    // the scarf, and stick arms
    const scarf: Vec3Tuple[] = [];
    for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2; scarf.push([Math.cos(a) * 0.21, 1.2, Math.sin(a) * 0.21]); }
    b.addTube(scarf, 0.045, 6, [170, 30, 30], true);
    b.addBeam([0.15, 1.2, 0.18], [0.2, 0.9, 0.3], 0.04, [170, 30, 30], 5);
    for (const side of [-1, 1]) {
        b.addBeam([side * 0.26, 1.02, 0], [side * 0.72, 1.3, 0.05], 0.018, [80, 54, 32], 5);
        b.addBeam([side * 0.6, 1.24, 0.04], [side * 0.7, 1.4, 0.06], 0.012, [80, 54, 32], 4);
    }
}

function hotTub(b: MeshBuilder, water: MeshBuilder, glow: MeshBuilder) {
    // larch staves round a barrel, iron hoops, a step, a little lamp
    const R = 0.95;
    // (one barrel, coloured stave by stave)
    const stave = (_along: number, angle: number): RGB => {
        const k = Math.floor(((angle / (Math.PI * 2)) % 1 + 1) % 1 * 28) % 3;
        const f = 0.88 + k * 0.07;
        return [LARCH[0] * f, LARCH[1] * f, LARCH[2] * f];
    };
    b.addLoft([{ y: 0, w: R, d: R }, { y: 1.0, w: R, d: R }], { sides: 28, steps: 1, color: stave, open: 'end' });
    for (const y of [0.18, 0.82]) {
        const hoop: Vec3Tuple[] = [];
        for (let k = 0; k < 32; k++) { const a = k / 32 * Math.PI * 2; hoop.push([Math.cos(a) * (R + 0.04), y, Math.sin(a) * (R + 0.04)]); }
        b.addTube(hoop, 0.018, 5, IRON, true);
    }
    // the water, a little below the rim, and the bench inside
    water.addEllipsoid([0, 0.82, 0], [R - 0.04, 0.005, R - 0.04], { sides: 24, stacks: 2, color: [255, 255, 255] });
    b.addLoft([{ y: 0.05, w: R - 0.05, d: R - 0.05 }, { y: 0.5, w: R - 0.05, d: R - 0.05 }], { sides: 24, steps: 1, color: () => [96, 64, 38] });
    // the step in front and a lantern on it
    b.addRoundedBox([0, 0.2, R + 0.35], [0.8, 0.4, 0.4], 0.15, LARCH);
    glow.addEllipsoid([0.28, 0.48, R + 0.35], [0.03, 0.05, 0.03], { sides: 6, stacks: 4, color: [255, 200, 120] });
    // the deck it stands on, level, on posts down into the slope
    const DECK: RGB = [92, 60, 36];
    for (let k = 0; k < 9; k++) {
        const z = -1.2 + k * 0.33 + 0.12;
        b.addRoundedBox([0, -0.04, z], [2.6, 0.07, 0.3], 0.15, k % 2 ? DECK : [DECK[0] * 1.08, DECK[1] * 1.08, DECK[2] * 1.08]);
    }
    for (const x of [-1.2, 0, 1.2]) b.addRoundedBox([x, -0.12, 0.25], [0.1, 0.1, 2.9], 0.15, [70, 46, 28]);
    for (const x of [-1.15, 1.15]) for (const z of [-1.15, 1.6]) b.addRoundedBox([x, -1.1, z], [0.12, 2.0, 0.12], 0.15, [70, 46, 28]);
}
