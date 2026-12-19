import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { groundHeight, drawnLift, offPisteAmount } from '../world/ground';
import { showTrick, setFade } from '../hud';
import { snapCamera } from '../camera';
import { playWhumpf } from '../audio';
import { spend, formatChf } from '../career';
import type { Point, Polygon } from './types.ts';
import type { ResortGround } from './resortGround.ts';
import type { MacroMaps } from './macroMaps.ts';
import { applyMountainLight } from './terrainMaterial.ts';

// --------------------------------------------------
// CREVASSES
// Where a glacier flows over steeper ground it stretches and cracks
// across: crevasses, in fields of a few side by side, across the fall
// line. They're only off the pistes (the pistes on the glaciers are
// checked and marked by the patrol, and kept well away from them).
//
//   OPEN     a slot in the snow, a metre or three wide, lens-shaped,
//            with an overhanging snow lip, white firn walls turning to
//            blue ice and dark blue-black far down. From far away a dark
//            line across the glacier.
//   HIDDEN   bridged over by the winter's snow: only a faint sag shows.
//            Fast, you're across before the bridge goes ("CRACK!");
//            slow, on foot or on a sled, it gives way under you.
//
// Fall into one and you're wedged in, metres down, until Air Zermatt's
// helicopter crew winch you out (you pay your share of the rescue) and
// set you down above the field.
//
// The holes: the terrain's shader leaves out the snow inside the nearest
// crevasses (alpha test, so the shadows and the depth pass see the hole
// too), and their walls, built under the snow, show through.
// --------------------------------------------------

const GRID_STEP = 70;               // metres between the places a field may start
const FIELD_CHANCE = 0.3;
const MIN_SLOPE = 0.18, MAX_SLOPE = 0.75;   // rise per metre where the ice cracks
const PISTE_CLEAR = 45;             // metres a crevasse keeps from any piste
const LIFT_CLEAR = 60;              // ...from a lift line
const PEAK_CLEAR = 150;             // ...from a summit (the tours' tops)
const MAX_CREVASSES = 260;
const OPEN_SHARE = 0.45;
const NEAR = 24;                    // holes cut at once (the nearest fields)
const NEAR_DISTANCE = 120;          // m: only where the terrain is drawn in full detail (further, a dark line)
const BRIDGE_SPEED = 7;             // m/s: faster than this, a snow bridge holds
const INSIDE = 0.75;                // a share of the width that counts as in (grazing the lip is fine)
const RESCUE_COST = 250;            // CHF: your share of the helicopter rescue

interface Crevasse {
    x: number; z: number;           // the middle
    dx: number; dz: number;         // along it (across the fall line)
    hl: number; hw: number;         // half length, widest half width
    seed: number;
    depth: number;
    open: boolean;                  // false: bridged with snow
    field: number;
}

interface Field {
    crevasses: Crevasse[];
    x: number; z: number;           // the middle (for "nearest")
    safe: { x: number; z: number; heading: number };   // above it: where a rescue sets you down
    decal: pc.Entity | null;        // the far view of its open slots
    walls: pc.Entity | null;        // (only shown with its holes)
}

// The half width at `a` metres along (0 beyond the ends): a lens, its
// edges wavy. (The same sum is in the terrain's shader below.)
function widthAt(c: Crevasse, a: number): number {
    const t = a / c.hl;
    if (t <= -1 || t >= 1) return 0;
    return c.hw * Math.sqrt(1 - t * t) * (1 + 0.22 * Math.sin(a * 0.35 + c.seed) + 0.12 * Math.sin(a * 1.1 + c.seed * 2.3));
}

// The terrain shader's part: no snow inside the nearest open crevasses
const HOLES = `
uniform vec4 crevA[${NEAR}];        // middle x, z; along x, z
uniform vec4 crevB[${NEAR}];        // half length, half width, seed
uniform float crevCount;
uniform vec4 crevArea;              // x, z, radius² round them all
float crevasseHole(vec2 p) {
    vec2 o = p - crevArea.xy;
    if (dot(o, o) > crevArea.z) return 0.0;
    for (int i = 0; i < ${NEAR}; i++) {
        if (float(i) >= crevCount) break;
        vec2 d = p - crevA[i].xy;
        float a = dot(d, crevA[i].zw);
        float hl = crevB[i].x;
        if (abs(a) >= hl) continue;
        float t = a / hl;
        float s = crevB[i].z;
        float w = crevB[i].y * sqrt(1.0 - t * t) * (1.0 + 0.22 * sin(a * 0.35 + s) + 0.12 * sin(a * 1.1 + s * 2.3));
        if (abs(d.x * crevA[i].w - d.y * crevA[i].z) < w) return 1.0;
    }
    return 0.0;
}
void getOpacity() {
    dAlpha = 1.0 - crevasseHole(vPositionW.xz);
}
`;

// The walls' rings, from the lip down: [depth share, width share, colour]
// (the lip overhangs, it widens under it, then closes to a dark crack;
// the walls are in the mountains' shade with the snow around them, and
// see only a strip of the sky: useMountainLight)
const RINGS: [number, number, RGB][] = [
    [0, 1.0, [236, 241, 248]],
    [0.016, 0.93, [196, 220, 248]],
    [0.055, 1.12, [130, 186, 240]],
    [0.18, 0.95, [70, 150, 220]],
    [0.4, 0.6, [30, 92, 160]],
    [0.72, 0.24, [10, 36, 76]],
    [1, 0.02, [3, 9, 18]]
];

// Repeatable random numbers
function random(seed: number) {
    let t = seed >>> 0;
    return () => {
        t += 0x6D2B79F5;
        let r = Math.imul(t ^ (t >>> 15), t | 1);
        r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}

function inside(p: Point, polygon: Point[]): boolean {
    let c = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, zi] = polygon[i], [xj, zj] = polygon[j];
        if ((zi > p[1]) !== (zj > p[1]) && p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi) c = !c;
    }
    return c;
}

function onGlacier(p: Point, g: Polygon): boolean {
    return inside(p, g.outer) && !g.holes.some(h => inside(p, h));
}

function segmentDistance(px: number, pz: number, [ax, az]: Point, [bx, bz]: Point): number {
    const vx = bx - ax, vz = bz - az;
    const l2 = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / l2));
    return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}

export class Crevasses {
    private readonly ground: ResortGround;
    private readonly fields: Field[] = [];
    private readonly all: Crevasse[] = [];
    private readonly cells = new Map<number, Crevasse[]>();
    private terrain: pc.StandardMaterial | null = null;
    private readonly a = new Float32Array(NEAR * 4);
    private readonly b = new Float32Array(NEAR * 4);
    private nearKey = '';
    private nearTimer = 0;
    private dirty = true;
    private readonly wallMaterial: pc.StandardMaterial;
    private readonly decalMaterial: pc.StandardMaterial;
    private readonly sagMaterial: pc.StandardMaterial;
    private crossing: Crevasse | null = null;      // a bridge you're on (fast: it held)
    private fall: { c: Crevasse; field: Field; t: number; y0: number; drop: number; rescued: boolean } | null = null;

    constructor(ground: ResortGround) {
        this.ground = ground;
        this.wallMaterial = new pc.StandardMaterial();
        this.wallMaterial.diffuseVertexColor = true;
        this.wallMaterial.useMetalness = true;
        this.wallMaterial.metalness = 0;
        this.wallMaterial.gloss = 0.62;
        this.wallMaterial.cull = pc.CULLFACE_NONE;
        this.wallMaterial.twoSidedLighting = true;
        this.wallMaterial.update();
        // the far view: a dark line, unlit, in the haze
        this.decalMaterial = new pc.StandardMaterial();
        this.decalMaterial.useLighting = false;
        this.decalMaterial.diffuse = new pc.Color(0, 0, 0);
        this.decalMaterial.emissive = new pc.Color(1, 1, 1);
        this.decalMaterial.emissiveVertexColor = true;
        this.decalMaterial.update();

        // (a bridged crevasse's sag is lit like the snow around it, a touch darker)
        this.sagMaterial = new pc.StandardMaterial();
        this.sagMaterial.diffuseVertexColor = true;
        this.sagMaterial.useMetalness = true;
        this.sagMaterial.metalness = 0;
        this.sagMaterial.gloss = 0.3;
        this.sagMaterial.update();

        this.place();
        for (const field of this.fields) this.build(field);
        console.log(`ALPINE: ${this.all.length} crevasses in ${this.fields.length} fields (${this.all.filter(c => c.open).length} open)`);
    }

    // ---------- WHERE ----------

    private place() {
        const g = this.ground;
        const resort = g.resort;
        const rand = random(4478);
        const liftLines = resort.lifts.filter(l => l.points.length >= 2);
        const clear = (x: number, z: number) => {
            // well off the pistes (offPisteAmount is 1 only well clear of one)
            for (let k = 0; k < 8; k++) {
                const an = k * Math.PI / 4;
                if (offPisteAmount(x + Math.cos(an) * PISTE_CLEAR, z + Math.sin(an) * PISTE_CLEAR) < 0.99) return false;
            }
            if (offPisteAmount(x, z) < 0.99) return false;
            for (const lift of liftLines) {
                for (let i = 1; i < lift.points.length; i++) if (segmentDistance(x, z, lift.points[i - 1], lift.points[i]) < LIFT_CLEAR) return false;
            }
            for (const peak of resort.peaks) if (Math.hypot(x - peak.point[0], z - peak.point[1]) < PEAK_CLEAR) return false;
            return true;
        };
        for (const glacier of resort.glaciers ?? []) {
            if (glacier.outer.length < 3) continue;
            let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
            for (const [x, z] of glacier.outer) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
            }
            for (let gz = minZ; gz < maxZ; gz += GRID_STEP) {
                for (let gx = minX; gx < maxX; gx += GRID_STEP) {
                    if (this.all.length >= MAX_CREVASSES) return;
                    if (rand() > FIELD_CHANCE) continue;
                    const x = gx + rand() * GRID_STEP, z = gz + rand() * GRID_STEP;
                    if (!onGlacier([x, z], glacier)) continue;
                    // the slope: steep enough to crack, not a cliff
                    const sx = (g.baseHeight(x + 4, z) - g.baseHeight(x - 4, z)) / 8;
                    const sz = (g.baseHeight(x, z + 4) - g.baseHeight(x, z - 4)) / 8;
                    const slope = Math.hypot(sx, sz);
                    if (slope < MIN_SLOPE || slope > MAX_SLOPE) continue;
                    if (!clear(x, z)) continue;
                    this.addField(glacier, x, z, -sx / slope, -sz / slope, rand, clear);
                }
            }
        }
    }

    // A field of crevasses one below the other, each across the fall line
    private addField(glacier: Polygon, x: number, z: number, fx: number, fz: number, rand: () => number, clear: (x: number, z: number) => boolean) {
        const count = 3 + Math.floor(rand() * 4);
        const spacing = 9 + rand() * 8;
        const field: Field = { crevasses: [], x, z, safe: { x: 0, z: 0, heading: 0 }, decal: null, walls: null };
        for (let k = 0; k < count; k++) {
            const off = (k - (count - 1) / 2) * spacing;
            const side = (rand() - 0.5) * 10;
            const cx = x + fx * off - fz * side, cz = z + fz * off + fx * side;
            // across the fall line, give or take 10°
            const turn = (rand() - 0.5) * 0.35;
            const ax = -fz * Math.cos(turn) - fx * Math.sin(turn), az = fx * Math.cos(turn) - fz * Math.sin(turn);
            const c: Crevasse = {
                x: cx, z: cz, dx: ax, dz: az,
                hl: 10 + rand() * 22, hw: 0.5 + rand() * 1.0, seed: rand() * 100,
                depth: 14 + rand() * 12, open: rand() < OPEN_SHARE, field: this.fields.length
            };
            const ends: Point[] = [[cx, cz], [cx + ax * c.hl, cz + az * c.hl], [cx - ax * c.hl, cz - az * c.hl]];
            if (!ends.every(p => onGlacier(p, glacier) && clear(p[0], p[1]))) continue;
            field.crevasses.push(c);
        }
        if (!field.crevasses.length) return;
        // the rescue's landing spot: above the field, facing back across the slope
        const up = (count / 2) * spacing + 25;
        field.safe = { x: x - fx * up, z: z - fz * up, heading: Math.atan2(fx, fz) * 180 / Math.PI };
        this.fields.push(field);
        for (const c of field.crevasses) {
            this.all.push(c);
            // (in each 64 m cell it reaches)
            const r = c.hl + 3;
            for (let cz = Math.floor((c.z - r) / 64); cz <= Math.floor((c.z + r) / 64); cz++) {
                for (let cx = Math.floor((c.x - r) / 64); cx <= Math.floor((c.x + r) / 64); cx++) {
                    const key = cz * 100003 + cx;
                    const list = this.cells.get(key);
                    if (list) list.push(c); else this.cells.set(key, [c]);
                }
            }
        }
    }

    // ---------- HOW IT LOOKS ----------

    private surface(x: number, z: number): number {
        return groundHeight(x, z) + drawnLift(x, z);
    }

    private build(field: Field) {
        const walls = new MeshBuilder();
        for (const c of field.crevasses) {
            const steps = Math.max(8, Math.ceil(2 * c.hl / 1.2));
            const along = (i: number) => -c.hl + 2 * c.hl * i / steps;
            for (const side of [1, -1]) {
                walls.addSurface(steps, RINGS.length - 1, (i, r) => {
                    const a = along(i);
                    const w = widthAt(c, a) * RINGS[r][1] * 1.02;
                    const px = c.x + c.dx * a + c.dz * w * side, pz = c.z + c.dz * a - c.dx * w * side;
                    // (the lip at the snow's surface where the hole's edge is)
                    const top = this.surface(c.x + c.dx * a + c.dz * widthAt(c, a) * side, c.z + c.dz * a - c.dx * widthAt(c, a) * side);
                    return [px, top - RINGS[r][0] * c.depth, pz];
                }, { color: (_i, r) => RINGS[r][2] });
            }
        }
        const w = new pc.Entity('Crevasse walls');
        w.addComponent('render', { meshInstances: [new pc.MeshInstance(walls.toMesh(app.graphicsDevice), this.wallMaterial)], castShadows: false, receiveShadows: true });
        w.enabled = false;
        app.root.addChild(w);
        field.walls = w;
    }

    // The terrain: leave the snow out inside the nearest open crevasses
    // The walls share the mountains' shadows with the snow around them
    // (no sunlit walls in a shaded valley), and see only a strip of sky
    // from down in the crack: half the sky's light
    useMountainLight(macro: MacroMaps) {
        const m = this.wallMaterial;
        m.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('aoPS', 'void getAO() { dAo = 0.5; }');
        m.aoVertexColor = true;          // (switches the "ao" step on)
        applyMountainLight(m, macro);
    }

    enableHoles(material: pc.StandardMaterial) {
        this.terrain = material;
        const chunks = material.getShaderChunks(pc.SHADERLANGUAGE_GLSL);
        chunks.set('opacityPS', HOLES);
        material.alphaTest = 0.5;
        material.setParameter('crevCount', 0);
        material.setParameter('crevArea', [0, 0, -1, 0]);
        material.update();
        this.dirty = true;
    }

    // Which fields are near enough for real holes (the rest: dark lines)
    private updateNear(camera: pc.Vec3) {
        const order = this.fields
            .map((f, i) => ({ i, d: Math.hypot(f.x - camera.x, f.z - camera.z) }))
            .filter(f => f.d < NEAR_DISTANCE + 40)
            .sort((p, q) => p.d - q.d);
        const chosen: Crevasse[] = [];
        const nearFields = new Set<number>();
        for (const { i } of order) {
            const open = this.fields[i].crevasses.filter(c => c.open);
            if (chosen.length + open.length > NEAR) break;
            chosen.push(...open);
            nearFields.add(i);
        }
        const key = [...nearFields].join(',') + '|' + chosen.length;
        if (key === this.nearKey && !this.dirty) return;
        this.nearKey = key;
        this.dirty = false;
        // (far fields: dark lines; near ones: real holes, and the sags of the bridged ones)
        this.rebuildDecals(nearFields);
        this.fields.forEach((f, i) => { if (f.walls) f.walls.enabled = nearFields.has(i); });
        if (!this.terrain) return;
        this.a.fill(0); this.b.fill(0);
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        chosen.forEach((c, k) => {
            this.a.set([c.x, c.z, c.dx, c.dz], k * 4);
            this.b.set([c.hl, c.hw, c.seed, 0], k * 4);
            minX = Math.min(minX, c.x - c.hl); maxX = Math.max(maxX, c.x + c.hl);
            minZ = Math.min(minZ, c.z - c.hl); maxZ = Math.max(maxZ, c.z + c.hl);
        });
        this.terrain.setParameter('crevA[0]', this.a);
        this.terrain.setParameter('crevB[0]', this.b);
        this.terrain.setParameter('crevCount', chosen.length);
        if (chosen.length) {
            const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
            const r = Math.hypot(maxX - minX, maxZ - minZ) / 2 + 4;
            this.terrain.setParameter('crevArea', [cx, cz, r * r, 0]);
        } else this.terrain.setParameter('crevArea', [0, 0, -1, 0]);
    }

    // A near field's lines: only its still-bridged crevasses' sags (its
    // open slots are holes now). Far fields: all of it.
    private readonly built = new Map<number, boolean>();      // field -> built as near
    private rebuildDecals(near: Set<number>) {
        this.fields.forEach((f, i) => {
            const isNear = near.has(i);
            if (this.built.get(i) === isNear && !this.changed.has(i)) return;
            this.built.set(i, isNear);
            this.changed.delete(i);
            if (f.decal) { f.decal.destroy(); f.decal = null; }
            const lines = new MeshBuilder(), sags = new MeshBuilder();
            for (const c of f.crevasses) {
                if (c.open && isNear) continue;
                const steps = Math.max(8, Math.ceil(2 * c.hl / 1.2));
                const k0 = c.open ? 0.85 : 1.6;
                (c.open ? lines : sags).addSurface(steps, 2, (s, k) => {
                    const a = -c.hl + 2 * c.hl * s / steps;
                    const w = widthAt(c, a) * k0 * (k - 1);
                    const px = c.x + c.dx * a + c.dz * w, pz = c.z + c.dz * a - c.dx * w;
                    return [px, this.surface(px, pz) + (c.open ? 0.05 : 0.04), pz];
                }, { color: (_s, k) => c.open ? (k === 1 ? [4, 12, 22] : [26, 46, 66]) : (k === 1 ? [196, 204, 218] : [222, 228, 238]), facing: [0, 1, 0] });
            }
            if (!lines.vertexCount && !sags.vertexCount) return;
            const meshInstances: pc.MeshInstance[] = [];
            if (lines.vertexCount) meshInstances.push(new pc.MeshInstance(lines.toMesh(app.graphicsDevice), this.decalMaterial));
            if (sags.vertexCount) meshInstances.push(new pc.MeshInstance(sags.toMesh(app.graphicsDevice), this.sagMaterial));
            const d = new pc.Entity('Crevasse lines');
            d.addComponent('render', { meshInstances, castShadows: false, receiveShadows: true });
            app.root.addChild(d);
            f.decal = d;
        });
    }
    private readonly changed = new Set<number>();

    // ---------- FALLING IN ----------

    // The crevasse under a point, and how far along/across it the point is
    private under(x: number, z: number): { c: Crevasse; a: number; across: number } | null {
        const list = this.cells.get(Math.floor(z / 64) * 100003 + Math.floor(x / 64));
        if (!list) return null;
        for (const c of list) {
            const dx = x - c.x, dz = z - c.z;
            const a = dx * c.dx + dz * c.dz;
            if (Math.abs(a) >= c.hl) continue;
            const across = dx * c.dz - dz * c.dx;
            if (Math.abs(across) < widthAt(c, a) * INSIDE) return { c, a, across };
        }
        return null;
    }

    update(dt: number, camera: pc.Vec3) {
        this.nearTimer -= dt;
        if (this.nearTimer <= 0 || this.dirty) {
            this.nearTimer = 0.3;
            this.updateNear(camera);
        }

        if (this.fall) { this.falling(dt); return; }

        const busy = player.airborne || player.riding || player.onCarpet || player.queued || player.towed >= 0 || player.gliding
            || player.wingsuit || player.indoors || player.climbing || player.crashTimer > 0 && player.tumbling;
        if (busy) { this.crossing = null; return; }
        const hit = this.under(player.x, player.z);
        if (!hit) { this.crossing = null; return; }
        const c = hit.c;
        if (c.open) { this.fallIn(c, hit.a); return; }
        if (this.crossing === c) return;
        // a snow bridge: slow (or on foot, or on a sled) it gives way
        if (player.onFoot || player.sledding || player.speed < BRIDGE_SPEED) {
            c.open = true;
            this.changed.add(c.field);
            this.dirty = true;
            this.fallIn(c, hit.a);
        } else {
            this.crossing = c;
            playWhumpf();
            showTrick('CRACK! A HIDDEN CREVASSE · THE SNOW BRIDGE HELD', 2.5);
        }
    }

    private fallIn(c: Crevasse, a: number) {
        const field = this.fields[c.field];
        playWhumpf();
        showTrick('CREVASSE!', 2.5);
        // wedged where it narrows, part way down
        const drop = c.depth * (0.32 + 0.1 * Math.random());
        player.x = c.x + c.dx * a;
        player.z = c.z + c.dz * a;
        player.speed = 0;
        player.airborne = true;
        player.verticalVelocity = 0;
        player.inCrevasse = true;
        this.fall = { c, field, t: 0, y0: player.y, drop, rescued: false };
    }

    private falling(dt: number) {
        const f = this.fall!;
        f.t += dt;
        // down, until wedged
        player.y = f.y0 - Math.min(f.drop, 4.9 * f.t * f.t);
        player.airborne = true;
        if (f.t > 2.6 && f.t < 3.6) setFade((f.t - 2.6) / 0.8);
        if (f.t >= 3.6 && !f.rescued) {
            f.rescued = true;
            setFade(1);
            const paid = spend(RESCUE_COST);
            placePlayer(f.field.safe.x, f.field.safe.z, f.field.safe.heading);
            snapCamera();
            showTrick(paid
                ? `WINCHED OUT BY AIR ZERMATT  ·  YOUR SHARE ${formatChf(RESCUE_COST)}  ·  STAY ON THE MARKED PISTES ON THE GLACIER`
                : 'WINCHED OUT BY AIR ZERMATT  ·  YOUR INSURANCE PAYS  ·  STAY ON THE MARKED PISTES ON THE GLACIER', 5);
        }
        if (f.rescued) {
            const fade = 1 - (f.t - 3.6) / 1.0;
            setFade(fade);
            if (fade <= 0) { setFade(0); this.fall = null; }
        }
    }
}
